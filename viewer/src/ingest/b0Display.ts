// Optional B0 correction of the displayed spectra with the study's own field map.
//
// The pipeline corrects its FID with exp(-i 2π B0 t), B0 in Hz per voxel and t
// from the dwell time. Here the
// same modulation is applied to the time-domain form of the displayed spectrum,
// which is exact; shifting the spectrum by interpolation would not be. Series
// stored as the pipeline's FID (DICOM, NIfTI-MRS) take exp(-i 2π B0 t), the
// plain NIfTI spectrum, the transform of the conjugate FID, takes
// exp(+i 2π B0 t). Both move every peak by +B0 / f0 ppm.

import { fftInPlace } from "./fft";
import { firstScalarVolume, parseNifti1Header } from "./nifti";
import { parseProcessingHistory } from "./processingHistory";
import { applyAffine, invertAffine4, type Vec3 } from "./affine";
import { cubeToWorldAffine, type GridGeometry, type SpectraCube } from "./spectra";
import { canonicalSpectraName, stripFitter, variantOf } from "./variants";

type Complex = { real: Float32Array; imag: Float32Array };

/** The field map the pipeline writes, `B0map_Hz`, under any protocol prefix.
 *  Not `B0_landmark_Hz`, which is a fitter's own estimate. */
export function isB0MapName(name: string): boolean {
  return /(?:^|[_/])B0map_Hz$/.test(name);
}

export interface FieldMap {
  name: string;
  dims: Vec3;
  /** Hz per voxel, x fastest. NaN where the map holds no value. */
  hz: Float32Array;
  /** World RAS mm -> voxel index, from the NIfTI header. */
  rasMmToVoxel: Float64Array | null;
}

/** A B0 map as NIfTI: float Hz from the offline pipeline, or the DICOM's
 *  stored Hz + 2048 with the -2048 intercept that dcm2niix carries into
 *  scl_inter. The first volume of a 4D file. */
export function fieldMapFromNifti(buf: ArrayBuffer, name: string): FieldMap {
  const { dims, data } = firstScalarVolume(buf, name);
  return { name, dims, hz: data, rasMmToVoxel: invertAffine4(parseNifti1Header(buf).affine) };
}

/** World position of a spectrum voxel's centre, through the same geometry the
 *  pick used: the reference image grid when it is the cube's, else the cube's
 *  own affine. */
export function voxelCentreMm(
  cube: SpectraCube,
  grid: GridGeometry | null,
  index: Vec3,
): Vec3 | null {
  const fwd = cubeToWorldAffine(cube, grid);
  return fwd ? applyAffine(fwd, index) : null;
}

// A voxel centre of the same grid lands on an integer index up to rounding.
// Further off, the map is on another grid and the nearest voxel is a guess.
const MAX_OFF_GRID = 0.25;

export type FieldAt = { ok: true; hz: number; index: Vec3 } | { ok: false; note: string };

/** The field map value at a world position, or why there is none. */
export function fieldAtMm(map: FieldMap, mm: Vec3 | null): FieldAt {
  if (!mm || !map.rasMmToVoxel) {
    return { ok: false, note: `${map.name} cannot be placed on the spectrum grid without geometry for both.` };
  }
  const f = applyAffine(map.rasMmToVoxel, mm);
  const index = f.map((v) => Math.round(v) + 0) as Vec3;
  const off = Math.max(...f.map((v, i) => Math.abs(v - index[i])));
  if (off > MAX_OFF_GRID) {
    return {
      ok: false,
      note: `${map.name} is not on the spectrum grid (${off.toFixed(2)} voxel off), so no voxel of it belongs to this spectrum.`,
    };
  }
  const [X, Y, Z] = map.dims;
  const [x, y, z] = index;
  if (x < 0 || x >= X || y < 0 || y >= Y || z < 0 || z >= Z) {
    return { ok: false, note: `This voxel lies outside ${map.name}.` };
  }
  const hz = map.hz[(z * Y + y) * X + x];
  if (!Number.isFinite(hz)) return { ok: false, note: `${map.name} holds no value at voxel (${index.join(", ")}).` };
  return { ok: true, hz, index };
}

export interface SeriesB0 {
  /** Null when neither the record nor the name tells. */
  corrected: boolean | null;
  /** "record": the series' own processing record says; "name": the naming contract does. */
  basis: "record" | "name";
}

/**
 * Whether a series already carries the B0 correction.
 *
 * The series' own record decides: a B0 step in its DICOM
 * ImageProcessingHistory, or the ProcessingApplied list of its NIfTI-MRS
 * companion, where a list without a "B0 correction" step means none was
 * applied. Without a record the naming contract does: the plain `Spectra`
 * series is the scanner's reconstruction without B0 correction, while the
 * suppressed series and everything a fitter produced come from corrected FIDs. Studies from before that contract wrote a corrected
 * `Spectra`; their records say so.
 */
export function seriesB0(name: string, history?: string[] | null, processingApplied?: unknown): SeriesB0 {
  const b0 = parseProcessingHistory(history)?.steps.find((s) => s.key === "B0");
  if (b0?.state === "applied" || b0?.state === "unparsed") return { corrected: true, basis: "record" };
  if (b0?.state === "off") return { corrected: false, basis: "record" };
  const methods = Array.isArray(processingApplied)
    ? processingApplied
        .map((s) => (s && typeof s === "object" ? (s as { Method?: unknown }).Method : undefined))
        .filter((m): m is string => typeof m === "string")
    : [];
  if (methods.length > 0) {
    return { corrected: methods.some((m) => m.trim().toLowerCase() === "b0 correction"), basis: "record" };
  }
  const n = stripFitter(canonicalSpectraName(name));
  if (n === "Spectra") return { corrected: false, basis: "name" };
  if (variantOf(name) !== "raw" || /^(Spectra_window|Fits|Baselines)(_|$)/.test(n)) {
    return { corrected: true, basis: "name" };
  }
  return { corrected: null, basis: "name" };
}

/** Whether a cube holds a model-window slice of a longer grid rather than a full spectrum. */
export function isWindowSlice(cube: SpectraCube): boolean {
  const T = cube.shape[3];
  const g = cube.grid;
  const parent = g && g.signal_length > 0 ? g.signal_length : T;
  return parent !== T || (!!g && g.interval_a !== 0);
}

/** Why a cube's spectrum cannot be shifted in time domain, or null when it can.
 *  A model-window series holds a slice of a longer grid, so it has no FID of
 *  its own to modulate. */
export function unshiftableReason(cube: SpectraCube): string | null {
  const g = cube.grid;
  if (isWindowSlice(cube)) {
    const parent = g && g.signal_length > 0 ? g.signal_length : cube.shape[3];
    return `${cube.name} is a slice of a ${parent}-point grid, not a full spectrum.`;
  }
  if (!(cube.spectralWidthHz > 0) || !(cube.spectrometerFrequencyMhz > 0)) {
    return `${cube.name} has no spectral width or spectrometer frequency.`;
  }
  if (g && !(g.dwelltime_ns > 0)) {
    return `${cube.name} has no spectrometer frequency recorded, so its bandwidth in Hz is unknown.`;
  }
  return null;
}

/** The ppm distance a field value moves every peak. */
export function b0ShiftPpm(hz: number, cube: SpectraCube): number {
  return hz / cube.spectrometerFrequencyMhz;
}

/**
 * The spectrum as it reads after correcting its FID for `hz`: inverse
 * transform, modulate by exp(±i 2π hz n dwell), transform back. Zero-filled
 * samples stay zero, so a padded FID is corrected as exactly as an unpadded
 * one. Content moved past either end of the band re-enters at the other, as a
 * frequency shift of a sampled FID does.
 */
export function shiftSpectrum(v: Complex, cube: SpectraCube, hz: number): Complex {
  const n = v.real.length;
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  // ifftshift: the carrier bin back to index 0.
  const h = n >> 1;
  for (let i = 0; i < n; i++) {
    const s = (i + h) % n;
    re[i] = v.real[s];
    im[i] = v.imag[s];
  }
  fftInPlace(re, im, +1);
  const sign = cube.ppmIncreasesWithIndex ? 1 : -1;
  const step = (2 * Math.PI * sign * hz) / cube.spectralWidthHz;
  for (let i = 0; i < n; i++) {
    const c = Math.cos(step * i);
    const s = Math.sin(step * i);
    const r = (re[i] * c - im[i] * s) / n;
    im[i] = (re[i] * s + im[i] * c) / n;
    re[i] = r;
  }
  fftInPlace(re, im, -1);
  const real = new Float32Array(n);
  const imag = new Float32Array(n);
  // fftshift: the carrier bin to index n/2.
  for (let i = 0; i < n; i++) {
    const d = (i + h) % n;
    real[d] = re[i];
    imag[d] = im[i];
  }
  return { real, imag };
}

/**
 * Per voxel of `cube`, x fastest: how far (ppm) its peaks sit from where they
 * belong, -B0 / f0 from the field map at the voxel's centre. Voxels the map
 * gives no value for get 0, and are counted in `missing`. Null when the cube
 * has no geometry to place the map with.
 */
export function voxelOffsetsPpm(
  cube: SpectraCube,
  grid: GridGeometry | null,
  map: FieldMap,
): { offset: Float32Array; missing: number } | null {
  const fwd = cubeToWorldAffine(cube, grid);
  if (!fwd) return null;
  const [X, Y, Z] = cube.shape;
  const offset = new Float32Array(X * Y * Z);
  let missing = 0;
  for (let z = 0; z < Z; z++)
    for (let y = 0; y < Y; y++)
      for (let x = 0; x < X; x++) {
        const f = fieldAtMm(map, applyAffine(fwd, [x, y, z]));
        if (f.ok) offset[(z * Y + y) * X + x] = -b0ShiftPpm(f.hz, cube);
        else missing++;
      }
  return { offset, missing };
}
