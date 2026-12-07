// A map's values along one axis of the spectra grid: through a voxel, or the
// mean of each slice across the axis within a region of interest.

import { applyAffine, nearestVoxel, type Vec3 } from "./affine";
import type { FieldMap } from "./b0Display";
import type { Grid } from "./mrsiFrame";
import { mapValueAt } from "./roi";

export type Axis = 0 | 1 | 2;

const WORLD = ["R", "A", "S"] as const;
const OPPOSITE = { R: "L", A: "P", S: "I" } as const;

/** A grid axis as the world sees it: the unit vector turned towards +R, +A or
 *  +S, whichever it runs along most, and that direction's name. */
export function axisDirection(affine: Float64Array, axis: Axis): { unit: Vec3; toward: (typeof WORLD)[number] } {
  const col: Vec3 = [affine[axis], affine[4 + axis], affine[8 + axis]];
  const len = Math.hypot(...col) || 1;
  const main = col.map(Math.abs).indexOf(Math.max(...col.map(Math.abs)));
  const sign = col[main] < 0 ? -1 : 1;
  return { unit: col.map((v) => (sign * v) / len + 0) as Vec3, toward: WORLD[main] };
}

/** "x (L-R)": the grid axis and the world direction it runs towards. */
export function axisName(affine: Float64Array, axis: Axis): string {
  const { toward } = axisDirection(affine, axis);
  return `${"xyz"[axis]} (${OPPOSITE[toward]}-${toward})`;
}

export interface Profile {
  axis: Axis;
  /** Voxel centres along the axis, in mm towards the axis' world direction. */
  positions: number[];
  /** The map's values; NaN where it has none. */
  values: number[];
}

function positionsAlong(grid: Grid, axis: Axis, through: Vec3): number[] {
  const { unit } = axisDirection(grid.affine, axis);
  return Array.from({ length: grid.dims[axis] }, (_, i) => {
    const v: Vec3 = [...through];
    v[axis] = i;
    const mm = applyAffine(grid.affine, v);
    return mm[0] * unit[0] + mm[1] * unit[1] + mm[2] * unit[2];
  });
}

/** The grid voxel holding world point `mm`, or null outside the grid. */
export function gridVoxelAt(grid: Grid, inv: Float64Array, mm: readonly number[]): Vec3 | null {
  return nearestVoxel(applyAffine(inv, mm), grid.dims);
}

/** The map along `axis` through grid voxel `through`. */
export function lineProfile(map: FieldMap, grid: Grid, through: Vec3, axis: Axis): Profile {
  const values = Array.from({ length: grid.dims[axis] }, (_, i) => {
    const v: Vec3 = [...through];
    v[axis] = i;
    return mapValueAt(map, grid.affine, v);
  });
  return { axis, positions: positionsAlong(grid, axis, through), values };
}

/**
 * The mean of the map over the ROI voxels `members` in each slice across
 * `axis`; NaN for a slice without a member that has a value. Positions are
 * taken through the ROI's centre voxel, which for an oblique grid places
 * each slice where the ROI crosses it.
 */
export function roiProfile(map: FieldMap, grid: Grid, members: Vec3[], axis: Axis): Profile {
  const n = grid.dims[axis];
  const sum = new Array<number>(n).fill(0);
  const count = new Array<number>(n).fill(0);
  const centre: Vec3 = [0, 0, 0];
  for (const v of members) {
    for (let a = 0; a < 3; a++) centre[a] += v[a] / members.length;
    const value = mapValueAt(map, grid.affine, v);
    if (!Number.isFinite(value)) continue;
    sum[v[axis]] += value;
    count[v[axis]]++;
  }
  return {
    axis,
    positions: positionsAlong(grid, axis, centre),
    values: sum.map((s, i) => (count[i] > 0 ? s / count[i] : NaN)),
  };
}

/** The profile as CSV: index along the axis, position in mm and value; empty where there is none. */
export function profileCsv(profile: Profile, positionLabel: string, valueLabel: string): string {
  const quote = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  const rows = profile.positions.map((p, i) => {
    const v = profile.values[i];
    return [i, p.toFixed(3), Number.isFinite(v) ? v.toPrecision(6) : ""].join(",");
  });
  return [["index", quote(positionLabel), quote(valueLabel)].join(","), ...rows].join("\n") + "\n";
}
