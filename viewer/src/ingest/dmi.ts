// Deuterium metabolic imaging (DMI, 2H MRSI) ingest.
//
// The reconstruction (reconstruct_dmi.jl -> MRSI.jl) writes a COMPLEX64 NIfTI
// cube [X, Y, Z, T] plus a small JSON sidecar with the spectral metadata that
// NIfTI can't carry (spectral width, 2H Larmor frequency, HDO reference). DMI
// cubes are tiny (a 18x18x17x66 cube is ~3 MB), so unlike the 1H DICOM path we
// just load the whole thing, reorder it into the viewer's per-voxel-contiguous
// layout, and hand back a normal SpectraCube plus a 3D "total signal" volume
// for the brain view to click on (2H has no separate anatomical).

import { invertAffine4, type SpectraCube } from "./spectra";
import type { NiftiMrsProvenance } from "./provenance";

/** Metadata the complex NIfTI can't carry — emitted by reconstruct_dmi.jl. */
export interface DmiSidecar {
  spectralWidthHz: number;
  spectrometerFrequencyMhz: number;
  /** ppm of the carrier / dominant water (HDO) line, e.g. 4.8 for 2H. */
  referencePpm: number;
  /** True if the cube is a time-domain FID (needs FFT). Default true. */
  isTimeDomain?: boolean;
  /** Imaginary-part sign for the FFT (see SpectraCube.imagSign). Default +1. */
  imagSign?: 1 | -1;
  /** Parent grid this series is a slice of, from `<series>.grid.json`. Absent
   *  for a cube that is its own parent. */
  signalLength?: number;
  intervalA?: number;
  intervalB?: number;
  /** See SpectraCube.ppmIncreasesWithIndex. Default false (DICOM convention). */
  ppmIncreasesWithIndex?: boolean;
  /** Total field of view in mm across the largest matrix dimension. The Julia
   *  reco writes a 1 mm placeholder affine (no real geometry), which makes the
   *  NiiVue crosshair a whole voxel thick and the display mm-less. Given the FOV
   *  we rebuild a centred isotropic affine. Defaults to a plausible whole-head
   *  2H FOV when absent. */
  fovMm?: number;
}

interface Nifti1Header {
  dims: number[]; // [ndim, d1..d7]
  datatype: number;
  bitpix: number;
  voxOffset: number;
  /** 4x4 row-major voxel->world (RAS) affine: the sform, else the qform, else a scale fallback. */
  affine: Float64Array;
  little: boolean;
}

const DT_FLOAT32 = 16;
const DT_COMPLEX64 = 32; // 2 x float32

/** Parse a NIfTI-1 (.nii, uncompressed) header. */
/** Read a NIfTI file, transparently decompressing `.nii.gz`.
 *
 * The pipeline writes gzipped NIfTI, which is the only shape its offline
 * pipeline produces; parsing those bytes directly fails on the gzip magic with
 * "bad sizeof_hdr". DecompressionStream is native in Edge and Chrome, so this
 * costs no dependency and keeps the viewer a single self-contained file.
 *
 * Detection is by magic bytes rather than extension: a `.nii` that is really
 * gzipped is common enough, and the check is two bytes.
 */
export async function readNiftiBuffer(file: File): Promise<ArrayBuffer> {
  const buf = await file.arrayBuffer();
  const head = new Uint8Array(buf, 0, Math.min(2, buf.byteLength));
  if (head.length < 2 || head[0] !== 0x1f || head[1] !== 0x8b) return buf;
  const stream = new Blob([buf])
    .stream()
    .pipeThrough(new DecompressionStream("gzip"));
  return await new Response(stream).arrayBuffer();
}

/** The header and its extensions only: the bytes before vox_offset, inflating
 *  just the leading slice of a gzipped file. A full-grid companion is hundreds
 *  of MB, and inflating it whole to read a 1 kB header fails once the cube
 *  itself holds the memory. */
export async function readNiftiHeadBuffer(file: File): Promise<ArrayBuffer> {
  const magic = new Uint8Array(await file.slice(0, 2).arrayBuffer());
  const gzipped = magic.length === 2 && magic[0] === 0x1f && magic[1] === 0x8b;
  if (!gzipped) {
    const head = await file.slice(0, 352).arrayBuffer();
    if (head.byteLength < 352) return head;
    const voxOffset = parseNifti1Header(head).voxOffset || 352;
    return file.slice(0, Math.max(352, voxOffset)).arrayBuffer();
  }
  // The stream ends mid-member, so the reader reports a truncation error after
  // the chunks we want; take what arrived.
  const reader = file
    .slice(0, 256 * 1024)
    .stream()
    .pipeThrough(new DecompressionStream("gzip"))
    .getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let want = 352;
  try {
    while (total < want) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      chunks.push(value);
      total += value.length;
      if (want === 352 && total >= 352) {
        want = Math.max(352, parseNifti1Header(concat(chunks)).voxOffset || 352);
      }
    }
  } catch {
    // truncated member, expected
  } finally {
    reader.cancel().catch(() => {});
  }
  return concat(chunks).slice(0, Math.min(total, want));
}

function concat(chunks: Uint8Array[]): ArrayBuffer {
  const out = new Uint8Array(new ArrayBuffer(chunks.reduce((n, c) => n + c.length, 0)));
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out.buffer;
}

export function parseNifti1Header(buf: ArrayBuffer): Nifti1Header {
  const dv = new DataView(buf);
  // sizeof_hdr is 348; if it doesn't read as 348 either endianness is swapped.
  let little = true;
  let sizeof = dv.getInt32(0, true);
  if (sizeof !== 348) {
    sizeof = dv.getInt32(0, false);
    if (sizeof !== 348) throw new Error("dmi: not a NIfTI-1 file (bad sizeof_hdr)");
    little = false;
  }
  const i16 = (o: number) => dv.getInt16(o, little);
  const f32 = (o: number) => dv.getFloat32(o, little);
  const dims: number[] = [];
  for (let i = 0; i < 8; i++) dims.push(i16(40 + i * 2));
  const datatype = i16(70);
  const bitpix = i16(72);
  const voxOffset = f32(108);
  // srow_x/y/z at 280/296/312 (4 floats each) give the voxel->world affine.
  const affine = new Float64Array(16);
  affine[15] = 1;
  const sformCode = i16(254);
  if (sformCode > 0) {
    for (let r = 0; r < 3; r++)
      for (let c = 0; c < 4; c++) affine[r * 4 + c] = f32(280 + r * 16 + c * 4);
  } else if (i16(252) > 0) {
    // Without an sform the qform holds it: a rotation as quaternion (b, c, d at
    // 256), the voxel sizes (pixdim[1..3] at 80) and the offsets (at 268).
    let [b, c, d] = [f32(256), f32(260), f32(264)];
    let a = 1 - (b * b + c * c + d * d);
    if (a < 1e-7) {
      // A half turn: (b, c, d) is the whole unit quaternion.
      const norm = Math.hypot(b, c, d);
      [a, b, c, d] = [0, b / norm, c / norm, d / norm];
    } else {
      a = Math.sqrt(a);
    }
    const rot = [
      a * a + b * b - c * c - d * d, 2 * (b * c - a * d), 2 * (b * d + a * c),
      2 * (b * c + a * d), a * a + c * c - b * b - d * d, 2 * (c * d - a * b),
      2 * (b * d - a * c), 2 * (c * d + a * b), a * a + d * d - b * b - c * c,
    ];
    // pixdim[0] (qfac) of -1 mirrors the third voxel axis.
    const size = [f32(80), f32(84), f32(88) * (f32(76) < 0 ? -1 : 1)];
    for (let r = 0; r < 3; r++) {
      for (let col = 0; col < 3; col++) affine[r * 4 + col] = rot[r * 3 + col] * size[col];
      affine[r * 4 + 3] = f32(268 + r * 4);
    }
  } else {
    // Fall back to a pixdim scale (pixdim[1..3] at 80).
    for (let i = 0; i < 3; i++) affine[i * 4 + i] = f32(80 + (i + 1) * 4) || 1;
  }
  return { dims, datatype, bitpix, voxOffset, affine, little };
}

/** Read the whole complex64 cube as interleaved [re, im] float32 in NIfTI
 *  (column-major, X fastest, T slowest) order. */
function readComplexCube(buf: ArrayBuffer, h: Nifti1Header): Float32Array {
  if (h.datatype !== DT_COMPLEX64) {
    throw new Error(`dmi: expected complex64 NIfTI (datatype 32), got ${h.datatype}`);
  }
  const [, X, Y, Z, T] = h.dims;
  const n = X * Y * Z * (T || 1);
  const off = h.voxOffset || 352;
  if (h.little) {
    // Zero-copy view of the interleaved re/im float32 pairs.
    return new Float32Array(buf, off, n * 2);
  }
  const out = new Float32Array(n * 2);
  const dv = new DataView(buf);
  for (let i = 0; i < n * 2; i++) out[i] = dv.getFloat32(off + i * 4, false);
  return out;
}

function nextPow2(n: number): number {
  let p = 1;
  while (p < n) p <<= 1;
  return p;
}

const PLACEHOLDER_FOV_MM = 50;

/** Largest field of view the affine spans, in mm. */
function affineSpanMm(a: Float64Array, dims: [number, number, number]): number {
  let span = 0;
  for (let c = 0; c < 3; c++) {
    const s = Math.hypot(a[c], a[4 + c], a[8 + c]) * dims[c];
    if (s > span) span = s;
  }
  return span;
}

/** Centred isotropic voxel->world (RAS) affine: `fovMm` across the largest
 *  matrix dimension, orientation signs from `orient` (the source affine's
 *  diagonal), volume centred on the origin. */
function centredAffine(
  X: number,
  Y: number,
  Z: number,
  fovMm: number,
  orient: Float64Array,
): Float64Array {
  const vox = fovMm / Math.max(X, Y, Z);
  const dims = [X, Y, Z];
  const signs = [
    Math.sign(orient[0]) || -1,
    Math.sign(orient[5]) || 1,
    Math.sign(orient[10]) || 1,
  ];
  const a = new Float64Array(16);
  a[15] = 1;
  for (let i = 0; i < 3; i++) {
    a[i * 4 + i] = signs[i] * vox;
    a[i * 4 + 3] = (-signs[i] * vox * (dims[i] - 1)) / 2; // centre on origin
  }
  return a;
}

export interface DmiLoad {
  cube: SpectraCube;
  /** Synthesized 3D "total signal" NIfTI for the brain view (base image). */
  baseImage: File;
  baseName: string;
}

/**
 * Build a SpectraCube + a 3D base image from a complex NIfTI DMI cube.
 * `niftiFile` is the reco_deuterium.nii; `meta` comes from its JSON sidecar.
 */
/** Spectral metadata carried inside a NIfTI-MRS file (extension code 44).
 *
 *  Self-describing, so a reader needs no sidecar and no knowledge of how the
 *  producer oriented its spectrum: the file holds the time-domain FID and the
 *  standard transform yields the standard descending ppm axis.
 */
export interface NiftiMrsHeader extends NiftiMrsProvenance {
  spectrometerFrequencyMhz: number;
  dwelltimeNs: number;
}

export async function readNiftiMrsHeader(
  file: File,
): Promise<NiftiMrsHeader | null> {
  try {
    const buf = await readNiftiHeadBuffer(file);
    const h = parseNifti1Header(buf);
    const dv = new DataView(buf);
    // Extensions start at byte 348; a 4-byte marker then [size, code, payload].
    if (buf.byteLength < 352 || dv.getUint8(348) === 0) return null;
    let off = 352;
    while (off + 8 <= h.voxOffset && off + 8 <= buf.byteLength) {
      const esize = dv.getInt32(off, true);
      const ecode = dv.getInt32(off + 4, true);
      if (esize <= 0) break;
      if (ecode === 44) {
        const bytes = new Uint8Array(buf, off + 8, Math.min(esize - 8, buf.byteLength - off - 8));
        const j = JSON.parse(new TextDecoder().decode(bytes).replace(/\u0000+$/, ""));
        const f = Array.isArray(j.SpectrometerFrequency) ? j.SpectrometerFrequency[0] : NaN;
        // pixdim[] is 8 float32 from byte 76, so pixdim[4] (the dwell time in
        // seconds, per the standard) sits at 76 + 4*4.
        const dwell = dv.getFloat32(92, h.little);
        if (!Number.isFinite(f) || !Number.isFinite(dwell) || dwell <= 0) return null;
        return {
          spectrometerFrequencyMhz: f,
          dwelltimeNs: dwell * 1e9,
          processingApplied: Array.isArray(j.ProcessingApplied) ? j.ProcessingApplied : undefined,
          conversionMethod: typeof j.ConversionMethod === "string" ? j.ConversionMethod : undefined,
          softwareVersions: typeof j.SoftwareVersions === "string" ? j.SoftwareVersions : undefined,
          originalFile: Array.isArray(j.OriginalFile) ? j.OriginalFile : undefined,
        };
      }
      off += esize;
    }
    return null;
  } catch {
    return null;
  }
}

export async function loadDmi(
  niftiFile: File,
  meta: DmiSidecar,
  name = "DMI",
): Promise<DmiLoad> {
  const buf = await readNiftiBuffer(niftiFile);
  const h = parseNifti1Header(buf);
  if (h.dims[0] < 4) throw new Error(`dmi: expected a 4D+ cube, got ${h.dims[0]}D`);
  const [, X, Y, Z, T] = h.dims;
  const src = readComplexCube(buf, h); // interleaved re/im, column-major, T slowest

  const imagSign = meta.imagSign ?? 1;

  // voxelSpectrum's FFT is radix-2, so a time-domain FID is zero-filled to the
  // next power of two (66 -> 128). Zero-filling is standard MRS practice and
  // also interpolates the display; the spectral width (and thus the ppm span)
  // is unchanged, only the sampling gets finer.
  //
  // Frequency-domain data must NOT be padded. There is no FFT to satisfy, and
  // appending zeros to a spectrum stretches it across a wider apparent
  // bandwidth, putting every peak at the wrong ppm.
  const timeDomain = meta.isTimeDomain ?? true;
  const Tpad = timeDomain ? nextPow2(T) : T;

  // Reorder column-major [X,Y,Z,T] -> viewer stride [Z,Y,X,T] with T contiguous
  // per voxel (zero-filled to Tpad), and collapse to per-voxel total signal for
  // the base image. Float32Array starts zeroed, so the pad region is 0.
  const reordered = new Float32Array(X * Y * Z * Tpad * 2);
  const total = new Float32Array(X * Y * Z); // [Z,Y,X] to match the NIfTI we synthesize
  for (let z = 0; z < Z; z++) {
    for (let y = 0; y < Y; y++) {
      for (let x = 0; x < X; x++) {
        const vox = (z * Y + y) * X + x;
        let acc = 0;
        for (let t = 0; t < T; t++) {
          const s = (x + X * (y + Y * (z + Z * t))) * 2; // source complex index
          const d = (vox * Tpad + t) * 2; // dest complex index (T contiguous)
          const re = src[s];
          const im = src[s + 1];
          reordered[d] = re;
          reordered[d + 1] = im;
          acc += Math.hypot(re, im);
        }
        total[vox] = acc;
      }
    }
  }

  // A study with real geometry must keep its own affine: the crosshair is mapped
  // to a voxel through it, and substituting a diagonal one silently mirrors or
  // transposes the axes, so the plotted voxel is not the one under the cursor.
  // Only the DMI reco's 1 mm placeholder (~18 mm FOV) is rebuilt.
  const aff =
    affineSpanMm(h.affine, [X, Y, Z]) >= PLACEHOLDER_FOV_MM
      ? h.affine
      : centredAffine(X, Y, Z, meta.fovMm ?? 220, h.affine);

  const cube: SpectraCube = {
    name,
    shape: [X, Y, Z, Tpad],
    // Prefer the study's own grid. Falling back to the padded length makes the
    // cube its own parent, which is right only for a full-grid series.
    //
    // The sidecar describes the UNPADDED grid, but zero-filling interpolates the
    // spectrum by exactly Tpad/T, so every index moves with it. Carrying the
    // unpadded grid over padded samples gives ppmAxis the wrong step and centre:
    // an 840-point FID padded to 1024 then puts water at 3.7 ppm instead of 4.7.
    grid: {
      signal_length: Math.round((meta.signalLength ?? T) * (Tpad / T)),
      dwelltime_ns: 1e9 / meta.spectralWidthHz,
      interval_a: Math.round((meta.intervalA ?? 0) * (Tpad / T)),
      interval_b: Math.round((meta.intervalB ?? T) * (Tpad / T)),
    },
    spectrometerFrequencyMhz: meta.spectrometerFrequencyMhz,
    referencePpm: meta.referencePpm,
    spectralWidthHz: meta.spectralWidthHz,
    isTimeDomain: meta.isTimeDomain ?? true,
    ppmIncreasesWithIndex: meta.ppmIncreasesWithIndex ?? false,
    imagSign,
    voxelToRasMm: aff,
    rasMmToVoxel: invertAffine4(aff),
    file: new File([reordered.buffer], `${name}.f32`),
    dataOffset: 0,
  };

  const baseImage = buildNifti3dFloat32(total, [X, Y, Z], aff, `${name}_signal`);
  return { cube, baseImage, baseName: `${name}_signal` };
}

/** Synthesize a minimal NIfTI-1 (.nii) File from a 3D float32 volume in
 *  [Z,Y,X]-slowest order (NIfTI column-major X-fastest), for NiiVue. */
export function buildNifti3dFloat32(
  data: Float32Array, // indexed (z*Y+y)*X+x
  [X, Y, Z]: [number, number, number],
  affine: Float64Array,
  descrip: string,
): File {
  const HDR = 352;
  const out = new ArrayBuffer(HDR + data.length * 4);
  const dv = new DataView(out);
  dv.setInt32(0, 348, true); // sizeof_hdr
  dv.setInt16(40, 3, true); // dim[0] = 3
  dv.setInt16(42, X, true);
  dv.setInt16(44, Y, true);
  dv.setInt16(46, Z, true);
  dv.setInt16(48, 1, true);
  dv.setInt16(50, 1, true);
  dv.setInt16(52, 1, true);
  dv.setInt16(54, 1, true);
  dv.setInt16(70, DT_FLOAT32, true); // datatype float32
  dv.setInt16(72, 32, true); // bitpix
  dv.setFloat32(76, 0, true); // slice_start
  dv.setFloat32(80, 1, true); // pixdim[0]
  // Column norms, not the diagonal: a rotated or transposed affine has zeros on
  // the diagonal and would report a 1 mm voxel.
  for (let c = 0; c < 3; c++) {
    const mm = Math.hypot(affine[c], affine[4 + c], affine[8 + c]) || 1;
    dv.setFloat32(84 + c * 4, mm, true); // pixdim[1..3]
  }
  dv.setFloat32(108, HDR, true); // vox_offset
  dv.setFloat32(112, 1, true); // scl_slope
  // sform: copy the source affine so the base image and cube share geometry.
  dv.setInt16(254, 1, true); // sform_code = SCANNER_ANAT
  for (let r = 0; r < 3; r++)
    for (let c = 0; c < 4; c++) dv.setFloat32(280 + r * 16 + c * 4, affine[r * 4 + c], true);
  // magic "n+1\0"
  dv.setUint8(344, 0x6e);
  dv.setUint8(345, 0x2b);
  dv.setUint8(346, 0x31);
  dv.setUint8(347, 0x00);
  // data: NIfTI is X-fastest; our `data` is already (z*Y+y)*X+x = X-fastest.
  new Float32Array(out, HDR).set(data);
  void descrip;
  return new File([out], `${descrip}.nii`);
}

