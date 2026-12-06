// Whether a metabolite map sits where the spectra are picked. The pipeline writes both on
// one MRSI grid, so a map far off the pick grid points to misplaced geometry, e.g. in the
// spectroscopy header of an older export.

import { applyAffine, invertAffine4, multiplyAffine, type Vec3 } from "./affine";
import type { Grid } from "./mrsiFrame";

/** Offsets up to this many spectra voxels pass: the half-voxel shift of images from an
 *  older reconstruction build is corrected elsewhere and must not warn. */
export const MAX_OFFSET_VOXELS = 1;
/** Below this share of a map's voxels inside the spectra grid, the two do not agree. */
export const MIN_INSIDE_FRACTION = 0.8;

const AXES = ["column", "row", "slice"] as const;

/** Voxel size along each grid axis, in mm. */
export function voxelSizesMm(affine: Float64Array): Vec3 {
  return [0, 1, 2].map((c) => Math.hypot(affine[c], affine[4 + c], affine[8 + c])) as Vec3;
}

function centre(g: Grid): Vec3 {
  return g.dims.map((d) => (d - 1) / 2) as Vec3;
}

/** Where the centre of `map` lies relative to the centre of `spectra`, in spectra voxels
 *  along each spectra axis; null when the spectra affine has no inverse. */
export function centreOffsetVoxels(spectra: Grid, map: Grid): Vec3 | null {
  const inv = invertAffine4(spectra.affine);
  if (!inv) return null;
  const p = applyAffine(inv, applyAffine(map.affine, centre(map)));
  const c = centre(spectra);
  return p.map((v, i) => v - c[i]) as Vec3;
}

/** Share of the map's non-zero voxels that fall inside the spectra grid; null without any. */
export function insideFraction(spectra: Grid, map: Grid, data: Float32Array): number | null {
  const inv = invertAffine4(spectra.affine);
  if (!inv) return null;
  // Map voxel index straight to spectra voxel index.
  const m = multiplyAffine(inv, map.affine);
  const [X, Y, Z] = map.dims;
  const [sx, sy, sz] = spectra.dims;
  let n = 0;
  let inside = 0;
  for (let z = 0, i = 0; z < Z; z++)
    for (let y = 0; y < Y; y++)
      for (let x = 0; x < X; x++, i++) {
        const v = data[i];
        if (!v || !Number.isFinite(v)) continue;
        n++;
        const a = m[0] * x + m[1] * y + m[2] * z + m[3];
        const b = m[4] * x + m[5] * y + m[6] * z + m[7];
        const c = m[8] * x + m[9] * y + m[10] * z + m[11];
        if (a >= -0.5 && a < sx - 0.5 && b >= -0.5 && b < sy - 0.5 && c >= -0.5 && c < sz - 0.5) inside++;
      }
  return n > 0 ? inside / n : null;
}

/** Whether two grids have one matrix, in any axis order (a converter may reorder axes). */
export function sameMatrix(a: Vec3, b: Vec3): boolean {
  const s = (d: Vec3) => [...d].sort((p, q) => p - q).join(",");
  return s(a) === s(b);
}

/**
 * A warning when `map` and the spectra do not sit on the same voxels, else null.
 *
 * A map with the spectra's matrix must share their centre within {@link MAX_OFFSET_VOXELS}. Any other map, given its
 * values, must lie mostly inside the spectra grid; maps much finer than the spectra are
 * skipped, since an image of the whole head reaches past the MRSI FOV.
 */
export function mapAgreementWarning(
  spectraName: string,
  spectra: Grid,
  mapLabel: string,
  map: Grid,
  data?: Float32Array | null,
): string | null {
  if (sameMatrix(spectra.dims, map.dims)) {
    const off = centreOffsetVoxels(spectra, map);
    if (!off) return null;
    const size = voxelSizesMm(spectra.affine);
    const far = off
      .map((v, i) => ({ v, i }))
      .filter(({ v }) => Math.abs(v) > MAX_OFFSET_VOXELS)
      .map(
        ({ v, i }) =>
          `${Math.abs(v * size[i]).toFixed(0)} mm along the ${AXES[i]} axis (${Math.abs(v).toFixed(1)} voxels)`,
      );
    if (far.length === 0) return null;
    return (
      `${mapLabel} and ${spectraName} share a matrix but are offset by ${far.join(" and ")}: ` +
      "a pick may show the spectrum of another place. The geometry of one of them is likely wrong (an older export?)."
    );
  }
  if (!data) return null;
  const vol = (g: Grid) => voxelSizesMm(g.affine).reduce((p, s) => p * s, 1);
  if (vol(map) < vol(spectra) / 2) return null;
  const f = insideFraction(spectra, map, data);
  if (f === null || f >= MIN_INSIDE_FRACTION) return null;
  return (
    `Only ${Math.round(f * 100)} % of ${mapLabel} lies inside ${spectraName}: ` +
    "a pick may show the spectrum of another place, or none. The geometry of one of them is likely wrong (an older export?)."
  );
}
