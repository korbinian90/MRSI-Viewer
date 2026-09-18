// Optional B0 correction of the displayed spectra with the study's own field map.
//
// The pipeline corrects its FID with exp(-i 2π B0 t), B0 in Hz per voxel and t
// from the dwell time. Here the
// same modulation is applied to the time-domain form of the displayed spectrum,
// which is exact; shifting the spectrum by interpolation would not be. Series
// stored as the pipeline's FID (DICOM, NIfTI-MRS) take exp(-i 2π B0 t), the
// plain NIfTI spectrum, the transform of the conjugate FID, takes
// exp(+i 2π B0 t). Both move every peak by +B0 / f0 ppm.

import { parseNifti1Header } from "./dmi";
import { NIFTI_READERS } from "./map";
import { parseProcessingHistory } from "./processingHistory";
import { invertAffine4, type GridGeometry, type SpectraCube } from "./spectra";
import { canonicalSpectraName, stripFitter, variantOf } from "./variants";

type Vec3 = [number, number, number];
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
  const h = parseNifti1Header(buf);
  const reader = NIFTI_READERS[h.datatype];
  if (!reader) throw new Error(`${name}: NIfTI datatype ${h.datatype} is not a scalar map`);
  const [bytes, read] = reader;
  const dims: Vec3 = [1, 2, 3].map((i) => (h.dims[0] >= i ? Math.max(1, h.dims[i]) : 1)) as Vec3;
  const n = dims[0] * dims[1] * dims[2];
  const off = h.voxOffset || 352;
  if (off + n * bytes > buf.byteLength) throw new Error(`${name}: NIfTI data is truncated`);
  const dv = new DataView(buf);
  const slopeRaw = dv.getFloat32(112, h.little);
  const slope = Number.isFinite(slopeRaw) && slopeRaw !== 0 ? slopeRaw : 1;
  const interRaw = dv.getFloat32(116, h.little);
  const inter = Number.isFinite(interRaw) ? interRaw : 0;
  const hz = new Float32Array(n);
  for (let i = 0; i < n; i++) hz[i] = read(dv, off + i * bytes, h.little) * slope + inter;
  return { name, dims, hz, rasMmToVoxel: invertAffine4(h.affine) };
}

function apply(m: Float64Array, p: readonly number[]): Vec3 {
  return [
    m[0] * p[0] + m[1] * p[1] + m[2] * p[2] + m[3],
    m[4] * p[0] + m[5] * p[1] + m[6] * p[2] + m[7],
    m[8] * p[0] + m[9] * p[1] + m[10] * p[2] + m[11],
  ];
}

/** World position of a spectrum voxel's centre, through the same geometry the
 *  pick used: the reference image grid when it is the cube's, else the cube's
 *  own affine. */
export function voxelCentreMm(
  cube: SpectraCube,
  grid: GridGeometry | null,
  index: Vec3,
): Vec3 | null {
  const [X, Y, Z] = cube.shape;
  if (grid && grid.dims[0] === X && grid.dims[1] === Y && grid.dims[2] === Z) {
    const fwd = invertAffine4(grid.inv);
    if (fwd) return apply(fwd, index);
  }
  return cube.voxelToRasMm ? apply(cube.voxelToRasMm, index) : null;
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
  const f = apply(map.rasMmToVoxel, mm);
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
  transform(re, im, +1);
  const sign = cube.ppmIncreasesWithIndex ? 1 : -1;
  const step = (2 * Math.PI * sign * hz) / cube.spectralWidthHz;
  for (let i = 0; i < n; i++) {
    const c = Math.cos(step * i);
    const s = Math.sin(step * i);
    const r = (re[i] * c - im[i] * s) / n;
    im[i] = (re[i] * s + im[i] * c) / n;
    re[i] = r;
  }
  transform(re, im, -1);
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

/** Unnormalised discrete Fourier transform in place, kernel exp(sign i 2π k m / n):
 *  sign -1 is numpy's fft, +1 its ifft without the 1/n. */
function transform(re: Float64Array, im: Float64Array, sign: 1 | -1): void {
  const n = re.length;
  if (n < 2) return;
  if ((n & (n - 1)) !== 0) {
    const r0 = Float64Array.from(re);
    const i0 = Float64Array.from(im);
    for (let k = 0; k < n; k++) {
      let sr = 0;
      let si = 0;
      for (let m = 0; m < n; m++) {
        const a = (sign * 2 * Math.PI * k * m) / n;
        const c = Math.cos(a);
        const s = Math.sin(a);
        sr += r0[m] * c - i0[m] * s;
        si += r0[m] * s + i0[m] * c;
      }
      re[k] = sr;
      im[k] = si;
    }
    return;
  }
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const a = (sign * 2 * Math.PI) / len;
    const wr = Math.cos(a);
    const wi = Math.sin(a);
    const half = len >> 1;
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < half; k++) {
        const p = i + k;
        const q = p + half;
        const tr = re[q] * cr - im[q] * ci;
        const ti = re[q] * ci + im[q] * cr;
        re[q] = re[p] - tr;
        im[q] = im[p] - ti;
        re[p] += tr;
        im[p] += ti;
        const nr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = nr;
      }
    }
  }
}
