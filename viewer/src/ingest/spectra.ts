// Load spectra / fits / baselines from MRSpectroscopy DICOMs (SOP class
// 1.2.840.10008.5.1.4.1.1.4.2) as written by a FIRE pipeline running a
// CRT-MRSI sequence.
//
// Empirical reference: hand-inspected scanner exports.
// FIRE-exported files use the standard XA Enhanced MR Spectroscopy layout:
// the spec2nii path is `process_siemens_csi_xa` (no site-specific branch).

import dicomParser, { type DataSet, type Element } from "dicom-parser";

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
  /** Public shape `[X, Y, Z, T]`. Data is stored in source order `[Z, Y, X, T]`. */
  shape: [number, number, number, number];
  real: Float32Array;
  imag: Float32Array;
  grid: SpectralGrid;
  spectrometerFrequencyMhz: number;
  referencePpm: number;
  spectralWidthHz: number;
  /** True if the DICOM declared `SignalDomainColumns = "TIME"` (FID). */
  isTimeDomain: boolean;
}

const SOP_MR_SPECTROSCOPY = "1.2.840.10008.5.1.4.1.1.4.2";

export async function loadSpectraCube(file: File, name?: string): Promise<SpectraCube> {
  const buf = new Uint8Array(await file.arrayBuffer());
  const ds = dicomParser.parseDicom(buf);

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

  // ---- complex data (5600,0020) OF, little-endian, interleaved real/imag --
  const sd: Element | undefined = ds.elements["x56000020"];
  if (!sd) {
    throw new Error(`loadSpectraCube(${file.name}): missing (5600,0020) SpectroscopyData`);
  }
  const expectedComplex = X * Y * Z * T;
  const expectedBytes = expectedComplex * 8;
  if (sd.length !== expectedBytes) {
    throw new Error(
      `loadSpectraCube(${file.name}): SpectroscopyData is ${sd.length} bytes, ` +
        `expected ${expectedBytes} for shape (${X},${Y},${Z},${T})`,
    );
  }
  const dv = new DataView(buf.buffer, buf.byteOffset + sd.dataOffset, sd.length);
  const real = new Float32Array(expectedComplex);
  const imag = new Float32Array(expectedComplex);
  for (let i = 0; i < expectedComplex; i++) {
    real[i] =  dv.getFloat32(i * 8,     true);
    // XA spec2nii convention: complex = real - 1j*imag (sign-flip imag).
    imag[i] = -dv.getFloat32(i * 8 + 4, true);
  }

  // ---- Window* metadata (FIRE-injected per-frame XML, best-effort) --------
  const grid = readWindowMeta(ds) ?? {
    signal_length: T,
    dwelltime_ns: Math.round(1e9 / spectralWidthHz),
    interval_a: 0,
    interval_b: T,
  };

  return {
    name: name ?? deriveName(ds, file.name),
    shape: [X, Y, Z, T],
    real,
    imag,
    grid,
    spectrometerFrequencyMhz,
    referencePpm,
    spectralWidthHz,
    isTimeDomain,
  };
}

/** Flat-index into source storage `[Z][Y][X][T]` for public coords `(x, y, z, t)`. */
function flatIndex(
  shape: [number, number, number, number],
  x: number,
  y: number,
  z: number,
  t: number,
): number {
  const [X, Y, , T] = shape;
  return ((z * Y + y) * X + x) * T + t;
}

/**
 * Pull one voxel's complex spectrum, respecting the cube's window.
 * For windowed series (Spectra_window / Fits / Baselines) only the
 * `[interval_a, interval_b)` slab is returned — that's where the model
 * actually has values; everything else is zero-padding from the parent
 * FID dimension.
 */
export function voxelSpectrum(
  cube: SpectraCube,
  x: number,
  y: number,
  z: number,
): { real: Float32Array; imag: Float32Array } {
  const [X, Y, Z, T] = cube.shape;
  if (x < 0 || x >= X || y < 0 || y >= Y || z < 0 || z >= Z) {
    throw new RangeError(`voxelSpectrum: (${x},${y},${z}) outside ${X}×${Y}×${Z}`);
  }
  const a = Math.max(0, cube.grid.interval_a);
  const b = Math.min(T, cube.grid.interval_b);
  const base = flatIndex(cube.shape, x, y, z, 0);
  return {
    real: cube.real.subarray(base + a, base + b),
    imag: cube.imag.subarray(base + a, base + b),
  };
}

/** Build the ppm axis for a cube (uses its window if grid metadata says so). */
export function ppmAxis(cube: SpectraCube): Float32Array {
  const n = cube.grid.interval_b - cube.grid.interval_a;
  const sw = cube.spectralWidthHz;
  const f0 = cube.spectrometerFrequencyMhz;
  const ref = cube.referencePpm;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const freqHz = -sw / 2 + (i / n) * sw;
    out[i] = ref - freqHz / f0;
  }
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

// --- Voxel-coordinate mapping --------------------------------------------

/**
 * Map an anatomical-grid voxel coordinate (from a NiiVue pick) to the
 * matching spectra-cube voxel index by proportional scaling.
 *
 * v1 simplification: assumes the spectra cube and anatomical reference
 * share the same FOV (true for the FIRE pipeline's PatrefImage/PrescanImage
 * pairing). For overlaying on an externally-loaded T1/MPRAGE we will need
 * proper affine inversion via the per-frame ImagePositionPatient +
 * ImageOrientationPatient + PixelSpacing + SliceThickness — landing next.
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
