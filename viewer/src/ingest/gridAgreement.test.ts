import { describe, expect, it } from "vitest";
import { centredAffine, type Vec3 } from "./affine";
import { centreOffsetVoxels, insideFraction, mapAgreementWarning } from "./gridAgreement";
import type { Grid } from "./mrsiFrame";

const dims: Vec3 = [64, 64, 31];
const spectra: Grid = { affine: centredAffine(dims, [3.4, 3.4, 4]), dims };

/** The spectra grid moved by `shift` voxels. */
function shifted(shift: Vec3, g: Grid = spectra): Grid {
  const a = new Float64Array(g.affine);
  for (let r = 0; r < 3; r++) a[r * 4 + 3] += a[r * 4] * shift[0] + a[r * 4 + 1] * shift[1] + a[r * 4 + 2] * shift[2];
  return { affine: a, dims: g.dims };
}

/** A map of `g` that is non-zero inside a centred box of half-size `half` voxels. */
function boxMap(g: Grid, half: Vec3): Float32Array {
  const [X, Y, Z] = g.dims;
  const d = new Float32Array(X * Y * Z);
  for (let z = 0, i = 0; z < Z; z++)
    for (let y = 0; y < Y; y++)
      for (let x = 0; x < X; x++, i++) {
        const p = [x, y, z].map((v, k) => Math.abs(v - (g.dims[k] - 1) / 2));
        if (p.every((v, k) => v <= half[k])) d[i] = 1;
      }
  return d;
}

describe("centreOffsetVoxels", () => {
  it("measures a shift in spectra voxels", () => {
    const off = centreOffsetVoxels(spectra, shifted([0, 0, 15]))!;
    expect(off.map((v) => +v.toFixed(6))).toEqual([0, 0, 15]);
  });

  it("is zero for the same voxels with an axis reversed", () => {
    const a = new Float64Array(spectra.affine);
    // Voxel z' = Z-1-z: the slice column negated, the origin at the last slice.
    for (let r = 0; r < 3; r++) {
      a[r * 4 + 3] += a[r * 4 + 2] * (dims[2] - 1);
      a[r * 4 + 2] = -a[r * 4 + 2];
    }
    const off = centreOffsetVoxels(spectra, { affine: a, dims })!;
    expect(off.every((v) => Math.abs(v) < 1e-9)).toBe(true);
  });
});

describe("mapAgreementWarning", () => {
  it("passes a map on the spectra's voxels and one half a voxel off", () => {
    expect(mapAgreementWarning("Spectra", spectra, "Glu", spectra)).toBeNull();
    expect(mapAgreementWarning("Spectra", spectra, "Glu", shifted([0.5, 0.5, 0.5]))).toBeNull();
  });

  it("warns for a map many slices off the spectra, naming the axis and distance", () => {
    const w = mapAgreementWarning("Spectra_walinet", spectra, "Glu", shifted([0, 0, 15]));
    expect(w).toContain(
      "Glu and Spectra_walinet share a matrix but are offset by 60 mm along the slice axis (15.0 voxels)",
    );
    expect(mapAgreementWarning("Spectra", spectra, "Glu", shifted([-2, 0, 0]))).toContain("column axis");
  });

  it("compares matrices in any axis order", () => {
    const perm: Grid = { affine: spectra.affine, dims: [64, 31, 64] };
    expect(mapAgreementWarning("Spectra", spectra, "Glu", perm)).not.toBeNull();
  });

  it("checks a map on another matrix by the share of its voxels inside the spectra", () => {
    const mDims: Vec3 = [32, 32, 16];
    const coarse: Grid = { affine: centredAffine(mDims, [6.8, 6.8, 8]), dims: mDims };
    const data = boxMap(coarse, [10, 10, 5]);
    expect(insideFraction(spectra, coarse, data)).toBe(1);
    expect(mapAgreementWarning("Spectra", spectra, "Glu", coarse, data)).toBeNull();
    const off = shifted([0, 0, 12], coarse);
    expect(insideFraction(spectra, off, data)!).toBeLessThan(0.8);
    expect(mapAgreementWarning("Spectra", spectra, "Glu", off, data)).toMatch(/^Only \d+ % of Glu lies inside Spectra/);
  });

  it("skips maps much finer than the spectra and maps without values", () => {
    const fDims: Vec3 = [256, 256, 176];
    const fine: Grid = shifted([0, 0, 100], { affine: centredAffine(fDims, [1, 1, 1]), dims: fDims });
    expect(mapAgreementWarning("Spectra", spectra, "UNI", fine, new Float32Array(256 * 256 * 176).fill(1))).toBeNull();
    const mDims: Vec3 = [32, 32, 16];
    const coarse = shifted([0, 0, 12], { affine: centredAffine(mDims, [6.8, 6.8, 8]), dims: mDims });
    expect(mapAgreementWarning("Spectra", spectra, "Glu", coarse)).toBeNull();
    expect(mapAgreementWarning("Spectra", spectra, "Glu", coarse, new Float32Array(32 * 32 * 16))).toBeNull();
  });
});
