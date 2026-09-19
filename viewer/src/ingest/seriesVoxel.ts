// Which voxel of a second series shows the same place as the voxel picked on
// the spectrum series.
//
// The spectrum panel reads the fit, baseline, compare and calibration series
// at the voxel picked on the spectrum series. Series of one acquisition share
// its grid, so the index carries over. A series on another grid must be
// looked up by position through its own geometry, or not shown: an index
// reused across grids reads a different voxel and still looks plausible.

import { anatomicalVoxelToCube, mmToCube, mmToCubeViaGrid, type GridGeometry, type SpectraCube } from "./spectra";

export type Vec3 = [number, number, number];

export type SeriesVoxel =
  /** `note` is null when the series shares the spectrum's grid. */
  | { ok: true; index: Vec3; note: string | null }
  | { ok: false; note: string };

export function spatialShape(cube: SpectraCube): Vec3 {
  return [cube.shape[0], cube.shape[1], cube.shape[2]];
}

export function formatShape(shape: readonly number[]): string {
  return shape.join("×");
}

export function sameShape(a: readonly number[], b: readonly number[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

function apply(m: Float64Array, p: readonly number[]): Vec3 {
  return [
    m[0] * p[0] + m[1] * p[1] + m[2] * p[2] + m[3],
    m[4] * p[0] + m[5] * p[1] + m[6] * p[2] + m[7],
    m[8] * p[0] + m[9] * p[1] + m[10] * p[2] + m[11],
  ];
}

/** The voxel of `other` whose centre holds the centre of `index` in `primary`,
 *  or null when either lacks geometry or the point lies outside `other`. */
function byPosition(primary: SpectraCube, index: Vec3, other: SpectraCube): Vec3 | null {
  if (!primary.voxelToRasMm || !other.rasMmToVoxel) return null;
  const v = apply(other.rasMmToVoxel, apply(primary.voxelToRasMm, index));
  // "+ 0" turns a -0 from rounding a small negative into 0.
  const out = v.map((x) => Math.round(x) + 0) as Vec3;
  const shape = spatialShape(other);
  return out.every((x, i) => x >= 0 && x < shape[i]) ? out : null;
}

const fmtIndex = (i: Vec3) => `(${i.join(", ")})`;

/**
 * The voxel of `other` to read for voxel `index` of `primary`.
 *
 * Same spatial shape and, where both carry geometry, the same place: the index
 * is reused. Otherwise the voxel is found by position through each series' own
 * geometry and the result carries a note saying so; without geometry, or when
 * the position lies outside `other`, the series is refused with a note naming
 * both shapes.
 */
export function voxelInSeries(primary: SpectraCube, index: Vec3, other: SpectraCube): SeriesVoxel {
  if (other === primary) return { ok: true, index, note: null };
  const a = spatialShape(primary);
  const b = spatialShape(other);
  const shapesMatch = sameShape(a, b);
  const mapped = byPosition(primary, index, other);

  if (shapesMatch && (!primary.voxelToRasMm || !other.rasMmToVoxel)) {
    return { ok: true, index, note: null };
  }
  if (shapesMatch && mapped && sameShape(mapped, index)) {
    return { ok: true, index, note: null };
  }

  const grids = shapesMatch
    ? `${other.name} (${formatShape(b)}) covers a different region than ${primary.name}`
    : `${other.name} is on a ${formatShape(b)} grid, ${primary.name} on ${formatShape(a)}`;
  if (mapped) {
    return {
      ok: true,
      index: mapped,
      note: `${grids}: showing its voxel ${fmtIndex(mapped)}, found by position, for ${primary.name} voxel ${fmtIndex(index)}.`,
    };
  }
  if (primary.voxelToRasMm && other.rasMmToVoxel) {
    return {
      ok: false,
      note: `${grids}: not shown, voxel ${fmtIndex(index)} lies outside ${other.name}.`,
    };
  }
  return {
    ok: false,
    note: `${grids}: not shown, the same voxel cannot be found without geometry for both series.`,
  };
}

/** A companion grid can map picks onto `cube` only when it has the cube's shape. */
export function gridMatchesCube(grid: GridGeometry, cube: SpectraCube): boolean {
  return sameShape(grid.dims, spatialShape(cube));
}

/** The note for a companion grid that does not match the spectrum cube. `via`
 *  says how the voxel was found instead. */
export function gridMismatchNote(
  grid: GridGeometry,
  gridName: string,
  cube: SpectraCube,
  via: "geometry" | "scaling" | "none",
): string {
  const head =
    `${gridName} is on a ${formatShape(grid.dims)} grid, ${cube.name} on ` +
    `${formatShape(spatialShape(cube))}`;
  if (via === "geometry") return `${head}: the voxel is found through ${cube.name}'s own geometry instead.`;
  if (via === "scaling") {
    return `${head}, and ${cube.name} carries no geometry: the voxel is estimated by scaling the pick to its grid.`;
  }
  return `${head}: the pick lies outside ${cube.name}.`;
}

/** A pick on the base image: world mm, and the voxel of the base image it hit. */
export interface Pick {
  mm: Vec3;
  voxel: Vec3;
  dims: Vec3;
}

/**
 * The voxel of `cube` a pick shows, and how it was found. Through the reference
 * image's grid when that is the cube's grid, else through the cube's own geometry;
 * only a cube without any geometry is reached by scaling the base image's voxel
 * onto its grid. `index` is null when the pick lies outside the cube.
 */
export function pickedCubeVoxel(
  grid: GridGeometry | null,
  cube: SpectraCube,
  pick: Pick,
): { index: Vec3 | null; notes: string[] } {
  const outside = [`The pick lies outside ${cube.name}.`];
  if (grid && gridMatchesCube(grid, cube)) {
    const index = mmToCubeViaGrid(grid, cube, pick.mm);
    return { index, notes: index ? [] : outside };
  }
  if (cube.rasMmToVoxel) {
    const index = mmToCube(cube, pick.mm);
    if (grid) return { index, notes: [gridMismatchNote(grid, "The reference image", cube, index ? "geometry" : "none")] };
    return { index, notes: index ? [] : outside };
  }
  const index = anatomicalVoxelToCube(pick.voxel, pick.dims, cube);
  const notes = grid ? [gridMismatchNote(grid, "The reference image", cube, "scaling")] : [];
  return { index, notes };
}
