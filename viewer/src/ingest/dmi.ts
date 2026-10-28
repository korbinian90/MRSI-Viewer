// Deuterium metabolic imaging (DMI, 2H MRSI) ingest.
//
// The reconstruction (reconstruct_dmi.jl -> MRSI.jl) writes a COMPLEX64 NIfTI
// cube [X, Y, Z, T] plus a small JSON sidecar with the spectral metadata that
// NIfTI can't carry (spectral width, 2H Larmor frequency, HDO reference). DMI
// cubes are tiny (a 18x18x17x66 cube is ~3 MB), so unlike the 1H DICOM path we
// just load the whole thing, reorder it into the viewer's per-voxel-contiguous
// layout, and hand back a normal SpectraCube plus a 3D "total signal" volume
// for the brain view to click on (2H has no separate anatomical).

import { centredAffine, invertAffine4 } from "./affine";
import {
  float32At,
  float32NiftiFile,
  NIFTI_COMPLEX64,
  NIFTI_HEADER_BYTES,
  parseNifti1Header,
  readNiftiBuffer,
  readNiftiHeadBuffer,
  type Nifti1Header,
} from "./nifti";
import type { SpectraCube } from "./spectra";
import { parseNucleus, type Nucleus } from "./nucleus";
import type { NiftiMrsProvenance } from "./provenance";

/** Metadata the complex NIfTI can't carry — emitted by reconstruct_dmi.jl. */
export interface DmiSidecar {
  spectralWidthHz: number;
  spectrometerFrequencyMhz: number;
  /** ppm of the carrier / dominant water (HDO) line, e.g. 4.8 for 2H. */
  referencePpm: number;
  /** See SpectraCube.assumedReference. */
  assumedReference?: boolean;
  /** The nucleus measured; absent means 1H. */
  nucleus?: Nucleus;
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

/** Read the whole complex64 cube as interleaved [re, im] float32 in NIfTI
 *  (column-major, X fastest, T slowest) order. */
function readComplexCube(buf: ArrayBuffer, h: Nifti1Header): Float32Array {
  if (h.datatype !== NIFTI_COMPLEX64) {
    throw new Error(`dmi: expected complex64 NIfTI (datatype 32), got ${h.datatype}`);
  }
  const [, X, Y, Z, T] = h.dims;
  return float32At(buf, h.voxOffset || NIFTI_HEADER_BYTES, X * Y * Z * (T || 1) * 2, h.little);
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
  nucleus?: Nucleus;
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
          nucleus: parseNucleus(j.ResonantNucleus),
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
      : centredAffine([X, Y, Z], Array(3).fill((meta.fovMm ?? 220) / Math.max(X, Y, Z)), [
          Math.sign(h.affine[0]) || -1,
          Math.sign(h.affine[5]) || 1,
          Math.sign(h.affine[10]) || 1,
        ]);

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
    assumedReference: meta.assumedReference,
    nucleus: meta.nucleus,
    spectralWidthHz: meta.spectralWidthHz,
    isTimeDomain: meta.isTimeDomain ?? true,
    ppmIncreasesWithIndex: meta.ppmIncreasesWithIndex ?? false,
    imagSign,
    voxelToRasMm: aff,
    rasMmToVoxel: invertAffine4(aff),
    file: new File([reordered.buffer], `${name}.f32`),
    dataOffset: 0,
  };

  const baseImage = float32NiftiFile(total, [X, Y, Z], aff, `${name}_signal`);
  return { cube, baseImage, baseName: `${name}_signal` };
}

