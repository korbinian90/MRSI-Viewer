// One scale factor per study and fitter for a fitted window. A window is cut
// from its suppression's full spectrum and differs from it only by the fitter's
// FFT normalisation (1/sqrt(N) for SpatialRegu, none for PHIVE) and at most a
// finer sampling, so the factor is the same in every voxel. Measuring it per
// voxel would let noise and sampling move the window against the spectrum.

import type { GridGeometry, SpectraCube } from "./spectra";
import type { Vec3 } from "./affine";
import { spatialShape, voxelInSeries } from "./seriesVoxel";
import { windowScaleAt } from "./spectralMath";

type Complex = { real: Float32Array; imag: Float32Array };
export type VoxelReader = (cube: SpectraCube, x: number, y: number, z: number) => Promise<Complex>;

/** Voxels of the window read to find fitted ones, on a lattice over the cube;
 *  a second, denser lattice when the first misses a small fitted region. */
const CANDIDATES = [512, 4096];
/** Fitted voxels whose factors are combined. */
const SAMPLE = 64;
/** A voxel counts as fitted when its window peaks above this share of the
 *  highest peak among the candidates; the voxels a fitter skipped hold zeros
 *  or float round-off. */
const FITTED = 1e-3;
/** Factors a fitted window can have: its fitter's FFT normalisation keeps it
 *  within two orders of magnitude of its spectrum. A voxel whose window holds
 *  only float round-off gives one near 1e8 or beyond. */
const PLAUSIBLE: [number, number] = [1e-4, 1e4];

/** A voxel's largest magnitude; 0 for one holding a non-finite sample, which
 *  no factor is taken from. */
function peakOf(v: Complex): number {
  let m = 0;
  for (let i = 0; i < v.real.length; i++) {
    const h = Math.hypot(v.real[i], v.imag[i]);
    if (!Number.isFinite(h)) return 0;
    if (h > m) m = h;
  }
  return m;
}

/** Up to `budget` voxels on an even lattice over a cube of `shape`, each at the
 *  centre of its cell. Unlike a stride through the flat index, a lattice
 *  cannot fall into a few columns or diagonal planes of the grid. */
function lattice([X, Y, Z]: Vec3, budget: number): Vec3[] {
  const n = [X, Y, Z];
  while (n[0] * n[1] * n[2] > budget) {
    const d = n.indexOf(Math.max(...n));
    n[d] = Math.ceil(n[d] / 2);
  }
  const at: Vec3[] = [];
  for (let k = 0; k < n[2]; k++)
    for (let j = 0; j < n[1]; j++)
      for (let i = 0; i < n[0]; i++) {
        at.push([
          Math.floor(((i + 0.5) * X) / n[0]),
          Math.floor(((j + 0.5) * Y) / n[1]),
          Math.floor(((k + 0.5) * Z) / n[2]),
        ]);
      }
  return at;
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
 * compared with `full` at the same place, found as picks find it (see
 * voxelInSeries).
 */
export async function studyWindowScale(
  full: SpectraCube,
  window: SpectraCube,
  read: VoxelReader,
  grid: GridGeometry | null = null,
): Promise<number | null> {
  const shape = spatialShape(window);
  for (const budget of CANDIDATES) {
    const at = lattice(shape, budget);
    const wins = await Promise.all(at.map((p) => read(window, ...p)));
    const peaks = wins.map(peakOf);
    const top = peaks.reduce((a, b) => Math.max(a, b), 0);

    const fitted = top > 0 ? peaks.flatMap((p, i) => (p > FITTED * top ? [i] : [])) : [];
    const every = Math.max(1, fitted.length / SAMPLE);
    const chosen: number[] = [];
    for (let k = 0; k < fitted.length && chosen.length < SAMPLE; k += every) chosen.push(fitted[Math.floor(k)]);

    const factors = await Promise.all(
      chosen.map(async (i) => {
        // A voxel found by position on another grid holds a different volume.
        const r = voxelInSeries(window, at[i], full, grid);
        if (!r.ok || r.note) return null;
        return windowScaleAt(await read(full, ...r.index), full, wins[i], window);
      }),
    );
    const k = median(factors.filter((f): f is number => f !== null && f > PLAUSIBLE[0] && f < PLAUSIBLE[1]));
    if (k !== null) return k;
    // A lattice that held every voxel leaves nothing for a denser one.
    if (at.length === shape[0] * shape[1] * shape[2]) break;
  }
  return null;
}
