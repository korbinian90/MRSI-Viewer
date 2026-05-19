// Load spectra / fits / baselines from MRSpectroscopy DICOMs (SOP class
// 1.2.840.10008.5.1.4.1.1.4.2) as written by a FIRE pipeline running a
// CRT-MRSI sequence.
//
// Empirical reference: hand-inspected scanner exports.
// FIRE-exported files use the standard XA Enhanced MR Spectroscopy layout:
// the spec2nii path is `process_siemens_csi_xa` (no site-specific branch).
//
// Lazy I/O: the (5600,0020) SpectroscopyData blob is 1-3 GB per cube — we
// never read it into a typed array. Instead we parse just the header (a few
// MB), remember the byte offset of the data block, and read one voxel's
// 8 KB slab on demand via File.slice().

import dicomParser, { type DataSet } from "dicom-parser";

/** Spectral-axis metadata of a `*.grid.json` sidecar. */
export interface SpectralGrid {
  /** Full FID length the model uses (windowed series reference the parent). */
  signal_length: number;
  /** Sample dwell time in nanoseconds. */
  dwelltime_ns: number;
  /** Half-open `[a, b)` window into the parent FID. */
  interval_a: number;
  interval_b: number;
}

export interface SpectraCube {
  /** Series name without per-instance number, e.g. "Spectra_walinet". */
  name: string;
  /** Public shape `[X, Y, Z, T]`. On-disk stride is `[Z, Y, X, T]`. */
  shape: [number, number, number, number];
  grid: SpectralGrid;
  spectrometerFrequencyMhz: number;
  referencePpm: number;
  spectralWidthHz: number;
  /** True if the DICOM declared `SignalDomainColumns = "TIME"` (FID). */
  isTimeDomain: boolean;
  /**
   * 4x4 row-major affine: voxel index (X, Y, Z, 1) -> world mm (RAS, 1).
   * Null if the DICOM didn't carry usable geometry.
   */
  voxelToRasMm: Float64Array | null;
  /** Inverse of voxelToRasMm — world RAS mm -> voxel index. */
  rasMmToVoxel: Float64Array | null;
  /**
   * Lazy data source. The browser keeps the File reference alive without
   * resident memory cost; voxelSpectrum() reads `T*8` bytes at the right
   * offset on demand.
   */
  file: File;
  /** Byte offset of the (5600,0020) value in the file. */
  dataOffset: number;
}

const SOP_MR_SPECTROSCOPY = "1.2.840.10008.5.1.4.1.1.4.2";

/**
 * Read only the header of a MRSpectroscopy DICOM and return a metadata-only
 * cube handle. The actual ~1 GB spectroscopy data is never loaded — we just
 * remember where it lives in the file so voxelSpectrum() can read 8 KB at
 * a time.
 *
 * Memory cost: a few KB per cube (metadata + parsed per-frame items),
 * down from 1-3 GB previously.
 */
export async function loadSpectraCube(file: File, name?: string): Promise<SpectraCube> {
  // 16 MB is enough for any FIRE-pipeline header we've seen (even with 35
  // per-frame items, headers are <100 KB). The buffer is released as soon
  // as this function returns.
  const HEAD_BYTES = Math.min(file.size, 16 * 1024 * 1024);
  const head = new Uint8Array(await file.slice(0, HEAD_BYTES).arrayBuffer());

  // Parse stops AT (5600,0020) — we don't need the giant data block parsed,
  // we just need everything before it (shape tags, per-frame geometry,
  // SDI private XML for the Window* quartet).
  let ds: DataSet;
  try {
    ds = dicomParser.parseDicom(head, { untilTag: "x56000020" });
  } catch (e: unknown) {
    // parseDicom can throw when it encounters data it can't fully parse,
    // but typically still populates ds via the thrown object.
    const maybe = (e as { dataSet?: DataSet }).dataSet;
    if (!maybe) throw e;
    ds = maybe;
  }

  const sopClass = ds.string("x00080016") ?? "";
  if (sopClass !== SOP_MR_SPECTROSCOPY) {
    throw new Error(
      `loadSpectraCube(${file.name}): SOP class ${sopClass} is not MRSpectroscopy`,
    );
  }

  const X = ds.uint16("x00280011");
  const Y = ds.uint16("x00280010");
  const Zstr = ds.string("x00280008");
  const T = ds.uint32("x00289002");
  if (X == null || Y == null || Zstr == null || T == null) {
    throw new Error(`loadSpectraCube(${file.name}): missing shape tags`);
  }
  const Z = parseInt(Zstr, 10);

  const spectralWidthHz = ds.double("x00189052") ?? NaN;
  const spectrometerFrequencyMhz = ds.double("x00189098") ?? NaN;
  const referencePpm = ds.double("x00189053") ?? 4.7;
  const signalDomain = (ds.string("x00289003") ?? "").trim().toUpperCase();
  const isTimeDomain = signalDomain === "TIME";

  // ---- Locate (5600,0020) SpectroscopyData -------------------------------
  // dicom-parser doesn't fully populate the element when untilTag stops at
  // it, so we scan for the tag bytes in the header buffer.
  //   group 0x5600 LE = 00 56,  element 0x0020 LE = 20 00,  VR "OF" = 4F 46
  // The data starts 12 bytes after the start of the tag (tag 4 + VR 2 +
  // reserved 2 + length 4).
  const dataOffset = findSpectroscopyDataOffset(head);
  if (dataOffset < 0) {
    throw new Error(
      `loadSpectraCube(${file.name}): could not locate (5600,0020) within first ${HEAD_BYTES} bytes`,
    );
  }
  const expectedBytes = X * Y * Z * T * 8;
  if (dataOffset + expectedBytes > file.size) {
    throw new Error(
      `loadSpectraCube(${file.name}): SpectroscopyData would overflow file ` +
        `(${dataOffset} + ${expectedBytes} > ${file.size})`,
    );
  }

  // ---- Window* metadata (FIRE-injected per-frame XML, best-effort) -------
  const grid = readWindowMeta(ds) ?? {
    signal_length: T,
    dwelltime_ns: Math.round(1e9 / spectralWidthHz),
    interval_a: 0,
    interval_b: T,
  };

  const aff = readVoxelToRasAffine(ds, Z);

  return {
    name: name ?? deriveName(ds, file.name),
    shape: [X, Y, Z, T],
    grid,
    spectrometerFrequencyMhz,
    referencePpm,
    spectralWidthHz,
    isTimeDomain,
    voxelToRasMm: aff?.fwd ?? null,
    rasMmToVoxel: aff?.inv ?? null,
    file,
    dataOffset,
  };
}

/** Flat-byte-offset (within SpectroscopyData) for voxel (x, y, z, 0). */
function voxelByteOffset(
  shape: [number, number, number, number],
  x: number,
  y: number,
  z: number,
): number {
  const [X, Y, , T] = shape;
  return (((z * Y + y) * X + x) * T) * 8;
}

/**
 * Pull one voxel's spectrum, transformed for display.
 *
 * Reads exactly `T * 8` bytes from disk (~8 KB for T=1024) starting at the
 * voxel's byte offset within (5600,0020). Then unpacks with the XA conj
 * convention (`complex = real - 1j*imag`) and FFTs in place if the cube is
 * time-domain.
 *
 * We deliberately do NOT fftshift — the WindowIntervalA/IntervalB metadata
 * the FIRE pipeline carries is in *unshifted* FFT coordinates, where
 * index 0 = DC = water carrier. With the XA conj convention, positive bin
 * indices map to lower ppm via `ppm = ref - k*(sw/N)/f0`.
 *
 * Returns the full T samples so the caller can show a wide ppm range
 * (e.g. for `Spectra`) or let the model window (`Fits` / `Baselines`,
 * zero outside `[interval_a, interval_b)`) speak for itself. The matching
 * ppm axis is built by {@link ppmAxis} below.
 */
export async function voxelSpectrum(
  cube: SpectraCube,
  x: number,
  y: number,
  z: number,
): Promise<{ real: Float32Array; imag: Float32Array }> {
  const [X, Y, Z, T] = cube.shape;
  if (x < 0 || x >= X || y < 0 || y >= Y || z < 0 || z >= Z) {
    throw new RangeError(`voxelSpectrum: (${x},${y},${z}) outside ${X}×${Y}×${Z}`);
  }
  const start = cube.dataOffset + voxelByteOffset(cube.shape, x, y, z);
  const end = start + T * 8;
  const ab = await cube.file.slice(start, end).arrayBuffer();
  const dv = new DataView(ab);
  const re = new Float32Array(T);
  const im = new Float32Array(T);
  for (let i = 0; i < T; i++) {
    re[i] =  dv.getFloat32(i * 8,     true);
    // XA spec2nii convention: complex = real - 1j*imag (sign-flip imag).
    im[i] = -dv.getFloat32(i * 8 + 4, true);
  }
  if (cube.isTimeDomain) {
    fft1dInPlace(re, im);
  }
  return { real: re, imag: im };
}

// --- 1D FFT (radix-2 Cooley-Tukey, in-place) -----------------------------

/** Forward FFT of one complex vector, in-place. Length must be a power of 2. */
function fft1dInPlace(re: Float32Array, im: Float32Array): void {
  const n = re.length;
  if ((n & (n - 1)) !== 0) {
    throw new Error(`fft1dInPlace: length ${n} is not a power of 2`);
  }

  // Bit-reversal permutation.
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i]; re[i] = re[j]; re[j] = tr;
      const ti = im[i]; im[i] = im[j]; im[j] = ti;
    }
  }

  // Butterflies.
  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1;
    const angleStep = -2 * Math.PI / size;
    for (let start = 0; start < n; start += size) {
      for (let k = 0; k < half; k++) {
        const angle = angleStep * k;
        const wr = Math.cos(angle);
        const wi = Math.sin(angle);
        const li = start + k;
        const ti = start + k + half;
        const tr = wr * re[ti] - wi * im[ti];
        const tj = wr * im[ti] + wi * re[ti];
        re[ti] = re[li] - tr;
        im[ti] = im[li] - tj;
        re[li] = re[li] + tr;
        im[li] = im[li] + tj;
      }
    }
  }
}


/**
 * Build the ppm axis for the *full* FFT output (length T = DataPointColumns).
 *
 * In unshifted-FFT coordinates with the XA conj convention used at parse
 * time, frequency bin k corresponds to a chemical shift of
 *   ppm[k] = ref - k * (sw / T) / f0
 * (positive k -> lower ppm; k=0 is DC = water carrier ≈ 4.7 ppm).
 */
export function ppmAxis(cube: SpectraCube): Float32Array {
  const [, , , T] = cube.shape;
  const sw = cube.spectralWidthHz;
  const f0 = cube.spectrometerFrequencyMhz;
  const ref = cube.referencePpm;
  const step = sw / (T * f0);
  const out = new Float32Array(T);
  for (let k = 0; k < T; k++) out[k] = ref - k * step;
  return out;
}

// --- Helpers --------------------------------------------------------------

function deriveName(ds: DataSet, fname: string): string {
  const sd = ds.string("x0008103e");
  if (sd && sd.length > 0) {
    const m = sd.match(/(Spectra(?:_window)?|Fits|Baselines)(?:_walinet|_L2)?$/);
    if (m) return m[0];
    return sd;
  }
  return fname
    .replace(/^MRSpectroscopy_[^_]+(?:_[^_]+)*?_/, "")
    .replace(/_\d+\.dcm$/i, "");
}

/**
 * Scan a buffer for the (5600,0020) "OF" tag header and return the byte
 * offset of the value. -1 if not found.
 *
 * Encoded little-endian Explicit VR: `00 56 20 00 4F 46 <2 reserved> <4 length>`.
 * The value starts 12 bytes after the start of the tag.
 *
 * We scan from byte 4096 onward (well past the DICOM Part 10 preamble +
 * meta header) and prefer the FIRST match. False positives from per-frame
 * XML are vanishingly unlikely — the SDI XML is ASCII-only and won't
 * contain the byte sequence `00 56 20 00 4F 46`.
 */
function findSpectroscopyDataOffset(buf: Uint8Array): number {
  const start = 4096;
  const end = buf.length - 12;
  for (let i = start; i < end; i++) {
    if (
      buf[i] === 0x00 &&
      buf[i + 1] === 0x56 &&
      buf[i + 2] === 0x20 &&
      buf[i + 3] === 0x00 &&
      buf[i + 4] === 0x4f &&
      buf[i + 5] === 0x46
    ) {
      return i + 12;
    }
  }
  return -1;
}

/**
 * Walk the per-frame functional groups sequence for the Siemens private
 * ISMRMRD-meta block injected by FIRE. Returns the Window* quartet if
 * found, null otherwise.
 *
 * Layout:
 *   (5200,9230) PerFrameFunctionalGroupsSequence -> item[0]
 *     -> private creator (0021,0010..00FF) LO = "SIEMENS MR SDI 02"   (byte B)
 *     -> (0021,BBFE) SQ -> item[0]
 *       -> (0021,BB84) UT = XML with <name>Window*</name><value>...</value>
 */
function readWindowMeta(ds: DataSet): SpectralGrid | null {
  const pfg = ds.elements["x52009230"];
  if (!pfg?.items || pfg.items.length === 0) return null;

  const xml = extractSdiXml(pfg.items[0].dataSet);
  if (!xml) return null;

  const grab = (key: string): number | null => {
    const m = xml.match(
      new RegExp(`<name>${key}</name>\\s*<value>([^<]+)</value>`),
    );
    return m ? Number(m[1]) : null;
  };
  const sl = grab("WindowSignalLength");
  const dw = grab("WindowDwellTimeNs");
  const a = grab("WindowIntervalA");
  const b = grab("WindowIntervalB");
  if (sl == null || dw == null || a == null || b == null) return null;
  return { signal_length: sl, dwelltime_ns: dw, interval_a: a, interval_b: b };
}

function extractSdiXml(inner: DataSet | undefined): string | null {
  if (!inner) return null;
  let creatorByte: number | null = null;
  for (const tag in inner.elements) {
    if (!tag.startsWith("x0021")) continue;
    const lo = parseInt(tag.slice(5), 16);
    if (lo < 0x10 || lo > 0xff) continue;
    if (inner.string(tag) === "SIEMENS MR SDI 02") {
      creatorByte = lo;
      break;
    }
  }
  if (creatorByte == null) return null;

  const hex = (n: number) => n.toString(16).padStart(4, "0");
  const seqTag = `x0021${hex(creatorByte * 0x100 + 0xfe)}`;
  const xmlTag = `x0021${hex(creatorByte * 0x100 + 0x84)}`;
  const seq = inner.elements[seqTag];
  if (!seq?.items || seq.items.length === 0) return null;
  const child = seq.items[0].dataSet;
  if (!child) return null;
  const xmlEl = child.elements[xmlTag];
  if (!xmlEl) return null;
  const bytes = child.byteArray.subarray(
    xmlEl.dataOffset,
    xmlEl.dataOffset + xmlEl.length,
  );
  try {
    return new TextDecoder("utf-8").decode(bytes);
  } catch {
    return null;
  }
}

// --- Geometry: DICOM IPP/IOP/PixelSpacing/SliceThickness -> 4x4 affine ---

/** Parse a DICOM DS (decimal string) value, possibly multi-valued via `\`. */
function readDS(ds: DataSet | undefined, tag: string): number[] | null {
  if (!ds) return null;
  const s = ds.string(tag);
  if (s == null) return null;
  const out = s
    .split("\\")
    .map((v) => parseFloat(v.trim()))
    .filter((v) => Number.isFinite(v));
  return out.length > 0 ? out : null;
}

/** Build a row-major 4x4 voxel->RAS-mm affine from a Spectroscopy DICOM. */
function readVoxelToRasAffine(
  ds: DataSet,
  zCount: number,
): { fwd: Float64Array; inv: Float64Array } | null {
  try {
    const sfg = ds.elements["x52009229"]?.items?.[0]?.dataSet;
    const pfg = ds.elements["x52009230"];
    if (!sfg || !pfg?.items || pfg.items.length === 0) return null;
    const pfgItems = pfg.items;

    const pixelMeasures = sfg.elements["x00289110"]?.items?.[0]?.dataSet;
    const ps = readDS(pixelMeasures, "x00280030");
    const st = readDS(pixelMeasures, "x00180050")?.[0];
    if (!ps || ps.length < 2 || st == null) return null;

    // PlaneOrientationSequence is usually shared but can be per-frame.
    let planeOrient = sfg.elements["x00209116"]?.items?.[0]?.dataSet;
    if (!planeOrient) {
      planeOrient = pfgItems[0].dataSet?.elements["x00209116"]?.items?.[0]?.dataSet;
    }
    const iop = readDS(planeOrient, "x00200037");
    if (!iop || iop.length < 6) return null;

    // PlanePositionSequence is per-frame.
    const readIppFor = (k: number) =>
      readDS(
        pfgItems[k].dataSet?.elements["x00209113"]?.items?.[0]?.dataSet,
        "x00200032",
      );
    const ipp0 = readIppFor(0);
    if (!ipp0 || ipp0.length < 3) return null;

    // Slice step. Many Siemens multi-frame DICOMs put the same IPP on every
    // frame (the volume corner, not per-slice positions), so the empirical
    // (IPP_last - IPP_first)/(Z-1) is the zero vector. Use empirical only
    // when it's a non-degenerate step; otherwise fall back to the IOP
    // cross-product scaled by SliceThickness.
    let zStep: [number, number, number] = crossProductStep(iop, st);
    if (zCount > 1 && pfgItems.length >= zCount) {
      const ippLast = readIppFor(zCount - 1);
      if (ippLast && ippLast.length >= 3) {
        const dx = (ippLast[0] - ipp0[0]) / (zCount - 1);
        const dy = (ippLast[1] - ipp0[1]) / (zCount - 1);
        const dz = (ippLast[2] - ipp0[2]) / (zCount - 1);
        const stepMag = Math.hypot(dx, dy, dz);
        // Only trust the empirical step if it's at least ~10% of SliceThickness.
        // Otherwise it's the "all frames share an IPP" pathology.
        if (stepMag > 0.1 * Math.abs(st)) {
          zStep = [dx, dy, dz];
        }
      }
    }

    // DICOM convention (C.7.6.2.1.1):
    //   - IOP[0..3] = direction cosine for the first row (column index increases)
    //   - IOP[3..6] = direction cosine for the first column (row index increases)
    //   - PixelSpacing = [row spacing, column spacing]
    //   - position_LPS(col, row, slice) = IPP0 + col*IOP[0..3]*PS[1] + row*IOP[3..6]*PS[0] + slice*zStep
    // Our cube indexes columns as X, rows as Y, slices as Z.
    const xStep = [iop[0] * ps[1], iop[1] * ps[1], iop[2] * ps[1]];
    const yStep = [iop[3] * ps[0], iop[4] * ps[0], iop[5] * ps[0]];

    // Row-major 4x4: voxel(X, Y, Z, 1) -> LPS(x, y, z, 1)
    const lps = new Float64Array([
      xStep[0], yStep[0], zStep[0], ipp0[0],
      xStep[1], yStep[1], zStep[1], ipp0[1],
      xStep[2], yStep[2], zStep[2], ipp0[2],
      0, 0, 0, 1,
    ]);

    // LPS -> RAS: negate the first two rows.
    const fwd = new Float64Array(lps);
    for (let j = 0; j < 4; j++) {
      fwd[0 * 4 + j] = -lps[0 * 4 + j];
      fwd[1 * 4 + j] = -lps[1 * 4 + j];
    }
    const inv = invertAffine4(fwd);
    if (!inv) return null;
    return { fwd, inv };
  } catch {
    return null;
  }
}

function crossProductStep(iop: number[], st: number): [number, number, number] {
  const r = [iop[0], iop[1], iop[2]];
  const c = [iop[3], iop[4], iop[5]];
  const n = [
    r[1] * c[2] - r[2] * c[1],
    r[2] * c[0] - r[0] * c[2],
    r[0] * c[1] - r[1] * c[0],
  ];
  return [n[0] * st, n[1] * st, n[2] * st];
}

/** Invert a row-major affine 4x4 with [M | t; 0 0 0 1] structure. */
function invertAffine4(m: Float64Array): Float64Array | null {
  const a = m[0], b = m[1], c = m[2];
  const d = m[4], e = m[5], f = m[6];
  const g = m[8], h = m[9], i = m[10];
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) return null;
  const inv = 1 / det;
  const A =  (e * i - f * h) * inv;
  const B = -(b * i - c * h) * inv;
  const C =  (b * f - c * e) * inv;
  const D = -(d * i - f * g) * inv;
  const E =  (a * i - c * g) * inv;
  const F = -(a * f - c * d) * inv;
  const G =  (d * h - e * g) * inv;
  const H = -(a * h - b * g) * inv;
  const I =  (a * e - b * d) * inv;
  const tx = m[3], ty = m[7], tz = m[11];
  return new Float64Array([
    A, B, C, -(A * tx + B * ty + C * tz),
    D, E, F, -(D * tx + E * ty + F * tz),
    G, H, I, -(G * tx + H * ty + I * tz),
    0, 0, 0, 1,
  ]);
}

function applyAffine(m: Float64Array, p: [number, number, number]): [number, number, number] {
  return [
    m[0] * p[0] + m[1] * p[1] + m[2] * p[2] + m[3],
    m[4] * p[0] + m[5] * p[1] + m[6] * p[2] + m[7],
    m[8] * p[0] + m[9] * p[1] + m[10] * p[2] + m[11],
  ];
}

// --- Voxel-coordinate mapping --------------------------------------------

/**
 * Map world RAS mm (from a NiiVue pick) into the cube's voxel grid using
 * its own DICOM-derived affine. Returns null if either the affine is
 * missing or the point lies outside the cube.
 */
export function mmToCube(
  cube: SpectraCube,
  mm_ras: [number, number, number],
): [number, number, number] | null {
  if (!cube.rasMmToVoxel) return null;
  const v = applyAffine(cube.rasMmToVoxel, mm_ras);
  const [X, Y, Z] = cube.shape;
  const ix = Math.round(v[0]);
  const iy = Math.round(v[1]);
  const iz = Math.round(v[2]);
  if (ix < 0 || ix >= X || iy < 0 || iy >= Y || iz < 0 || iz >= Z) return null;
  return [ix, iy, iz];
}

/**
 * Map an anatomical-grid voxel coordinate (from a NiiVue pick) to the
 * matching spectra-cube voxel index by proportional scaling.
 *
 * Fallback used when the cube's own affine is missing. Assumes the spectra
 * cube and anatomical reference share the same FOV (true for the FIRE
 * pipeline's PatrefImage/PrescanImage pairing).
 */
export function anatomicalVoxelToCube(
  anatomicalVoxel: [number, number, number],
  anatomicalDims: [number, number, number],
  cube: SpectraCube,
): [number, number, number] | null {
  const [ax, ay, az] = anatomicalVoxel;
  const [adx, ady, adz] = anatomicalDims;
  const [cx, cy, cz] = cube.shape;
  if (adx <= 0 || ady <= 0 || adz <= 0) return null;
  return [
    Math.min(cx - 1, Math.max(0, Math.floor((ax + 0.5) * cx / adx))),
    Math.min(cy - 1, Math.max(0, Math.floor((ay + 0.5) * cy / ady))),
    Math.min(cz - 1, Math.max(0, Math.floor((az + 0.5) * cz / adz))),
  ];
}
