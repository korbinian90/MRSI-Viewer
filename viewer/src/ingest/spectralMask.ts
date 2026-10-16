// The fit mask for the spectral-point image, read off a fitted map: the
// pipeline writes its maps zero (or NaN) outside the voxels it fitted.

import type { FieldMap } from "./b0Display";
import { isMeasuredMap, stripDicomTwin } from "./variants";

type Vec3 = [number, number, number];

/** A map label that marks an uncertainty or ratio rather than an amplitude. */
const NOT_AMPLITUDE = /_(SD|CRLB|tCr)$/i;
/** The metabolites whose maps cover the fitted voxels most reliably, in order. */
const PREFERRED = [/^NAA\+NAAG$/i, /^t?NAA$/i, /^(Cr\+PCr|t?Cr)$/i];

/**
 * The map to take the mask from: an amplitude map of the first source in
 * `sources` that has one, NAA (or total NAA, else total creatine) when it is
 * there. `labelOf` gives a map's label as the map picker shows it (see
 * mapLabels). Measured maps never qualify. Null when no map does.
 */
export function maskMapName(
  sources: { key: string; names: string[] }[],
  labelOf: (name: string) => string,
): string | null {
  const label = (n: string) => stripDicomTwin(labelOf(n));
  for (const { names } of sources) {
    const amp = names.filter((n) => !isMeasuredMap(n) && !NOT_AMPLITUDE.test(label(n))).sort();
    if (amp.length === 0) continue;
    for (const re of PREFERRED) {
      const hit = amp.find((n) => re.test(label(n)));
      if (hit) return hit;
    }
    return amp[0];
  }
  return null;
}

function apply(m: Float64Array, p: readonly number[]): Vec3 {
  return [
    m[0] * p[0] + m[1] * p[1] + m[2] * p[2] + m[3],
    m[4] * p[0] + m[5] * p[1] + m[6] * p[2] + m[7],
    m[8] * p[0] + m[9] * p[1] + m[10] * p[2] + m[11],
  ];
}

/**
 * The voxels of a `dims` grid (voxel -> world `affine`) inside the mask:
 * where the map's nearest voxel to the voxel centre holds a finite, non-zero
 * value. In the cube's order, x fastest; `inside` counts them.
 */
export function maskFromMap(map: FieldMap, affine: Float64Array, dims: Vec3): { mask: Uint8Array; inside: number } {
  const inv = map.rasMmToVoxel;
  if (!inv) throw new Error(`${map.name} carries no geometry to place it on the spectra`);
  const [X, Y, Z] = dims;
  const [mx, my, mz] = map.dims;
  const mask = new Uint8Array(X * Y * Z);
  let inside = 0;
  for (let z = 0; z < Z; z++)
    for (let y = 0; y < Y; y++)
      for (let x = 0; x < X; x++) {
        const [i, j, k] = apply(inv, apply(affine, [x, y, z])).map(Math.round);
        if (i < 0 || j < 0 || k < 0 || i >= mx || j >= my || k >= mz) continue;
        const v = map.hz[(k * my + j) * mx + i];
        if (Number.isFinite(v) && v !== 0) {
          mask[(z * Y + y) * X + x] = 1;
          inside++;
        }
      }
  return { mask, inside };
}
