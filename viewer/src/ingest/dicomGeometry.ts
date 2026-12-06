// Voxel -> world (RAS mm) affines of DICOM grids, from ImagePositionPatient,
// ImageOrientationPatient, PixelSpacing and SliceThickness. DICOM is LPS
// (C.7.6.2.1.1): IOP[0..3] runs along a row (column index), IOP[3..6] along a
// column (row index), PixelSpacing is [row spacing, column spacing]. The cube
// indexes columns as X, rows as Y, slices as Z.

import type { DataSet } from "dicom-parser";
import { invertAffine4, type Vec3 } from "./affine";

export interface GridAffine {
  fwd: Float64Array;
  inv: Float64Array;
}

/** A DS (decimal string) value split at `\`, finite numbers only. */
export function parseDS(s: string | undefined | null): number[] {
  if (!s) return [];
  return s
    .split("\\")
    .map((v) => parseFloat(v.trim()))
    .filter((v) => Number.isFinite(v));
}

/** A DS element of `ds`, or null when absent or empty. */
export function readDS(ds: DataSet | undefined | null, tag: string): number[] | null {
  const v = parseDS(ds?.string(tag));
  return v.length > 0 ? v : null;
}

/** The plane a classic slice states: position and orientation (LPS), pixel
 *  spacing [row, column] and slice thickness; empty or NaN where absent. */
export function sliceGeometry(ds: DataSet | undefined | null): {
  ipp: number[];
  iop: number[];
  ps: number[];
  st: number;
} {
  return {
    ipp: parseDS(ds?.string("x00200032")),
    iop: parseDS(ds?.string("x00200037")),
    ps: parseDS(ds?.string("x00280030")),
    st: parseDS(ds?.string("x00180050"))[0] ?? NaN,
  };
}

function sliceNormal(iop: readonly number[]): Vec3 {
  return [iop[1] * iop[5] - iop[2] * iop[4], iop[2] * iop[3] - iop[0] * iop[5], iop[0] * iop[4] - iop[1] * iop[3]];
}

/** `items` ordered along the slice normal of `iop` by their position. */
export function sortAlongNormal<T>(items: T[], iop: readonly number[], ipp: (t: T) => readonly number[]): T[] {
  const n = sliceNormal(iop);
  const along = (t: T) => {
    const p = ipp(t);
    return p[0] * n[0] + p[1] * n[1] + p[2] * n[2];
  };
  return [...items].sort((a, b) => along(a) - along(b));
}

/**
 * The affine of a grid of `zCount` slices whose first slice sits at `ippFirst`
 * and last at `ippLast` (null for one position). The slice step is their
 * difference; when the slices share a position (multi-frame exports that repeat
 * the volume corner) or there is one, it is the normal times the slice
 * thickness, 1 mm when unknown. `fovEdge`: the stored position is the in-plane
 * edge of the field of view, half a voxel before the first voxel's centre, as
 * classic Siemens spectroscopy stores it (spec2nii and dcm2niix shift it the
 * same way). Null for a degenerate orientation.
 */
export function gridAffine(
  iop: readonly number[],
  pixelSpacing: readonly number[],
  ippFirst: readonly number[],
  ippLast: readonly number[] | null,
  zCount: number,
  sliceThickness: number,
  fovEdge = false,
): GridAffine | null {
  const st = Number.isFinite(sliceThickness) ? sliceThickness : 1;
  let zStep = sliceNormal(iop).map((v) => v * st) as Vec3;
  if (ippLast && zCount > 1) {
    const step = [0, 1, 2].map((i) => (ippLast[i] - ippFirst[i]) / (zCount - 1)) as Vec3;
    // A step below a tenth of the thickness is the shared-position case.
    if (Math.hypot(...step) > 0.1 * Math.abs(st)) zStep = step;
  }
  const xStep = [0, 1, 2].map((i) => iop[i] * pixelSpacing[1]);
  const yStep = [0, 1, 2].map((i) => iop[3 + i] * pixelSpacing[0]);
  const origin = [0, 1, 2].map((i) => ippFirst[i] + (fovEdge ? 0.5 * (xStep[i] + yStep[i]) : 0));
  // LPS -> RAS: the x and y rows change sign.
  const fwd = new Float64Array(16);
  fwd[15] = 1;
  for (let r = 0; r < 3; r++) {
    const sign = r < 2 ? -1 : 1;
    fwd[r * 4] = sign * xStep[r];
    fwd[r * 4 + 1] = sign * yStep[r];
    fwd[r * 4 + 2] = sign * zStep[r];
    fwd[r * 4 + 3] = sign * origin[r];
  }
  const inv = invertAffine4(fwd);
  return inv ? { fwd, inv } : null;
}

/**
 * The affine of a multi-frame object (Enhanced MR Image or Spectroscopy) from
 * its functional groups. PixelMeasures and PlaneOrientation are usually shared
 * but sit per frame in the XA Enhanced MR Image export (PatrefImage,
 * PrescanImage); PlanePosition is per frame.
 */
export function multiFrameAffine(ds: DataSet, zCount: number): GridAffine | null {
  const shared = ds.elements["x52009229"]?.items?.[0]?.dataSet;
  const frames = ds.elements["x52009230"]?.items ?? [];
  if (!shared || frames.length === 0) return null;
  const group = (tag: string) =>
    shared.elements[tag]?.items?.[0]?.dataSet ?? frames[0].dataSet?.elements[tag]?.items?.[0]?.dataSet;
  const ps = readDS(group("x00289110"), "x00280030");
  const st = readDS(group("x00289110"), "x00180050")?.[0];
  const iop = readDS(group("x00209116"), "x00200037");
  const ippOf = (k: number) => readDS(frames[k]?.dataSet?.elements["x00209113"]?.items?.[0]?.dataSet, "x00200032");
  const ipp0 = ippOf(0);
  if (!ps || ps.length < 2 || st == null || !iop || iop.length < 6 || !ipp0 || ipp0.length < 3) return null;
  const ippLast = zCount > 1 && frames.length >= zCount ? ippOf(zCount - 1) : null;
  return gridAffine(iop, ps, ipp0, ippLast && ippLast.length >= 3 ? ippLast : null, zCount, st);
}
