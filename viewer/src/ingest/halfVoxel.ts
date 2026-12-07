// Image DICOMs of some older reconstruction builds sit half a voxel off the
// spectra along both in-plane axes. The offset is measured per series against
// the study's own spectroscopy grid, never inferred from a version string.

import { applyAffine, invertAffine4, type Vec3 } from "./affine";
import { loadGridGeometry, type GridGeometry, type SpectraCube } from "./spectra";

/** "corrected": moved half a voxel onto the spectra grid. "unconfirmed": the
 *  study holds no spectroscopy grid to check the image position against. */
export type ImageGeometry = "corrected" | "unconfirmed";

/** How far from exactly half a voxel an offset may be, in voxels. */
const TOLERANCE = 0.05;

/** World position (RAS mm) of the centre of a `dims` grid. */
export function gridCentre(fwd: Float64Array, dims: readonly number[]): Vec3 {
  return applyAffine(
    fwd,
    [0, 1, 2].map((i) => ((dims[i] || 1) - 1) / 2),
  );
}

/** The centre of the study's spectroscopy grid, from the first cube that
 *  carries a position, or null. */
export function spectraCentre(cubes: Iterable<SpectraCube>): Vec3 | null {
  for (const c of cubes) if (c.voxelToRasMm) return gridCentre(c.voxelToRasMm, c.shape);
  return null;
}

/**
 * The world shift (RAS mm) that puts an image grid's centre onto `centre`
 * when it lies half a voxel (of its own size) off along both in-plane axes,
 * else null. The through-plane offset is not looked at.
 */
export function halfVoxelShift(fwd: Float64Array, dims: readonly number[], centre: Vec3): Vec3 | null {
  const c = gridCentre(fwd, dims);
  const delta = [c[0] - centre[0], c[1] - centre[1], c[2] - centre[2]];
  const shift: Vec3 = [0, 0, 0];
  for (const axis of [0, 1]) {
    const step = [fwd[axis], fwd[4 + axis], fwd[8 + axis]];
    const dot = (v: number[]) => v[0] * step[0] + v[1] * step[1] + v[2] * step[2];
    const voxels = dot(delta) / dot(step);
    if (!(Math.abs(Math.abs(voxels) - 0.5) <= TOLERANCE)) return null;
    for (let r = 0; r < 3; r++) shift[r] -= Math.sign(voxels) * 0.5 * step[r];
  }
  return shift;
}

/** The half-voxel shift of a native image grid, or null. */
function gridShift(grid: GridGeometry | null, centre: Vec3): Vec3 | null {
  const fwd = grid && invertAffine4(grid.inv);
  return fwd ? halfVoxelShift(fwd, grid!.dims, centre) : null;
}

/** The pick grid moved onto the spectra grid when it sits half a voxel off. */
export function alignGrid(grid: GridGeometry, centre: Vec3 | null): { grid: GridGeometry; geometry?: ImageGeometry } {
  if (!centre) return { grid, geometry: "unconfirmed" };
  const shift = gridShift(grid, centre);
  if (!shift) return { grid };
  // The world point p now sits where p - shift sat.
  const inv = Float64Array.from(grid.inv);
  for (let r = 0; r < 3; r++)
    inv[r * 4 + 3] -= inv[r * 4] * shift[0] + inv[r * 4 + 1] * shift[1] + inv[r * 4 + 2] * shift[2];
  return { grid: { ...grid, inv }, geometry: "corrected" };
}

/** The world shift that moves an image DICOM series onto the spectra grid,
 *  measured on its native geometry: a converter may reorder the axes. */
export async function imageShift(
  files: File[],
  centre: Vec3 | null,
): Promise<{ shift?: Vec3; geometry?: ImageGeometry }> {
  if (!centre) return { geometry: "unconfirmed" };
  const shift = gridShift(await loadGridGeometry(files).catch(() => null), centre);
  return shift ? { shift, geometry: "corrected" } : {};
}
