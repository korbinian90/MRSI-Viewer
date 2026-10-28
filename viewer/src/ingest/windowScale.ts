// One scale factor per study and fitter for a fitted window. A window is cut
// from its suppression's full spectrum and differs from it only by the fitter's
// FFT normalisation (1/sqrt(N) for SpatialRegu, none for PHIVE) and at most a
// finer sampling, so the factor is the same in every voxel. Measuring it per
// voxel would let noise and sampling move the window against the spectrum.

import type { SpectraCube } from "./spectra";
import { spatialShape, voxelInSeries, type Vec3 } from "./seriesVoxel";
import { windowScaleAt } from "./spectralMath";

type Complex = { real: Float32Array; imag: Float32Array };
export type VoxelReader = (cube: SpectraCube, x: number, y: number, z: number) => Promise<Complex>;

/** Voxels of the window read to find fitted ones, spread evenly over the cube. */
const CANDIDATES = 512;
/** Fitted voxels whose factors are combined. */
const SAMPLE = 64;
/** A voxel counts as fitted when its window peaks above this share of the
 *  highest peak among the candidates; the voxels a fitter skipped hold zeros
 *  or float round-off. */
const FITTED = 1e-3;

function peakOf(v: Complex): number {
  let m = 0;
  for (let i = 0; i < v.real.length; i++) m = Math.max(m, Math.hypot(v.real[i], v.imag[i]));
  return m;
}

function median(xs: number[]): number | null {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/**
 * The factor that puts `window`, and with it its fitter's fit, baseline and
 * residual, onto the scale of `full`: the median of {@link windowScaleAt} over
 * a sample of fitted voxels. Null when no fitted voxel of the window can be
 * compared with `full` at the same place.
 */
export async function studyWindowScale(
  full: SpectraCube,
  window: SpectraCube,
  read: VoxelReader,
): Promise<number | null> {
  const [X, Y, Z] = spatialShape(window);
  const n = X * Y * Z;
  const stride = Math.max(1, Math.floor(n / CANDIDATES));
  const at: Vec3[] = [];
  for (let i = Math.floor(stride / 2); i < n; i += stride) {
    at.push([i % X, Math.floor(i / X) % Y, Math.floor(i / (X * Y))]);
  }
  const wins = await Promise.all(at.map((p) => read(window, ...p)));
  const peaks = wins.map(peakOf);
  const top = peaks.reduce((a, b) => Math.max(a, b), 0);
  if (!(top > 0)) return null;

  const fitted = peaks.flatMap((p, i) => (p > FITTED * top ? [i] : []));
  const every = Math.max(1, fitted.length / SAMPLE);
  const chosen: number[] = [];
  for (let k = 0; k < fitted.length && chosen.length < SAMPLE; k += every) chosen.push(fitted[Math.floor(k)]);

  const factors = await Promise.all(
    chosen.map(async (i) => {
      const r = voxelInSeries(window, at[i], full);
      if (!r.ok) return null;
      return windowScaleAt(await read(full, ...r.index), full, wins[i], window);
    }),
  );
  return median(factors.filter((k): k is number => k !== null && Number.isFinite(k)));
}
