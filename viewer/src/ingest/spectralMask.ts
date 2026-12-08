// The fit mask for the spectral-point image, read off a fitted map: the
// pipeline writes its maps zero (or NaN) outside the voxels it fitted.

import { applyAffine, nearestVoxel, type Vec3 } from "./affine";
import type { FieldMap } from "./b0Display";
import { choNaaRatio, isMeasuredMap, stripDicomTwin } from "./variants";
import { concentrationUnit } from "./waterScaling";

/** A map label that marks an uncertainty or ratio rather than an amplitude. */
const NOT_AMPLITUDE = /_(SD|CRLB|tCr)$/i;
/** The metabolites whose maps cover the fitted voxels most reliably, in order. */
const PREFERRED = [/^NAA\+NAAG$/i, /^t?NAA$/i, /^(Cr\+PCr|t?Cr)$/i];

/**
 * The map to take the mask from: an amplitude map of the first source in
 * `sources` that has one, NAA (or total NAA, else total creatine) when it is
 * there. `labelOf` gives a map's label as the map picker shows it (see
 * mapLabels). Measured maps never qualify, nor concentration maps, whose zeros
 * also mark voxels the water reference left undefined. Null when no map does.
 */
export function maskMapName(
  sources: { key: string; names: string[] }[],
  labelOf: (name: string) => string,
): string | null {
  const label = (n: string) => stripDicomTwin(labelOf(n));
  for (const { names } of sources) {
    const amp = names
      .filter((n) => !isMeasuredMap(n) && !choNaaRatio(n) && !concentrationUnit(n) && !NOT_AMPLITUDE.test(label(n)))
      .sort();
    if (amp.length === 0) continue;
    for (const re of PREFERRED) {
      const hit = amp.find((n) => re.test(label(n)));
      if (hit) return hit;
    }
    return amp[0];
  }
  return null;
}

/**
 * The value of `map` at each voxel of a `dims` grid (voxel -> world `affine`):
 * the map's voxel nearest to the voxel centre, NaN where none is. In the grid's
 * order, x fastest.
 */
export function sampleOnGrid(map: FieldMap, affine: Float64Array, dims: Vec3): Float32Array {
  const inv = map.rasMmToVoxel;
  if (!inv) throw new Error(`${map.name} carries no geometry to place it on the spectra`);
  const [X, Y, Z] = dims;
  const [mx, my] = map.dims;
  const out = new Float32Array(X * Y * Z).fill(NaN);
  for (let z = 0; z < Z; z++)
    for (let y = 0; y < Y; y++)
      for (let x = 0; x < X; x++) {
        const at = nearestVoxel(applyAffine(inv, applyAffine(affine, [x, y, z])), map.dims);
        if (!at) continue;
        const [i, j, k] = at;
        out[(z * Y + y) * X + x] = map.hz[(k * my + j) * mx + i];
      }
  return out;
}

/**
 * The voxels of a `dims` grid (voxel -> world `affine`) inside the mask:
 * where the map's nearest voxel to the voxel centre holds a finite, non-zero
 * value. In the cube's order, x fastest; `inside` counts them.
 */
export function maskFromMap(map: FieldMap, affine: Float64Array, dims: Vec3): { mask: Uint8Array; inside: number } {
  const values = sampleOnGrid(map, affine, dims);
  const mask = new Uint8Array(values.length);
  let inside = 0;
  for (let i = 0; i < values.length; i++) {
    if (Number.isFinite(values[i]) && values[i] !== 0) {
      mask[i] = 1;
      inside++;
    }
  }
  return { mask, inside };
}
