import { describe, expect, it } from "vitest";
import { applyAffine, centredAffine, invertAffine4, nearestVoxel } from "./affine";

describe("affine", () => {
  const oblique = new Float64Array([
    -2.9, 0.4, 0.1, 90,
    0.3, 3.1, -0.2, -110,
    0.05, 0.2, 4.4, -40,
    0, 0, 0, 1,
  ]);

  it("inverts an affine so a point maps back to itself", () => {
    const inv = invertAffine4(oblique)!;
    const back = applyAffine(inv, applyAffine(oblique, [3, 7, 2]));
    back.forEach((v, i) => expect(v).toBeCloseTo([3, 7, 2][i], 10));
  });

  it("refuses a singular affine", () => {
    expect(invertAffine4(new Float64Array([1, 0, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]))).toBeNull();
  });

  it("finds the nearest voxel inside the grid and none outside", () => {
    expect(nearestVoxel([1.4, 0.6, -0.4], [4, 4, 1])).toEqual([1, 1, 0]);
    expect(Object.is(nearestVoxel([-0.2, 0, 0], [4, 4, 1])![0], 0)).toBe(true);
    expect(nearestVoxel([3.6, 0, 0], [4, 4, 1])).toBeNull();
    expect(nearestVoxel([0, 0, -0.6], [4, 4, 1])).toBeNull();
  });

  it("centres an axis-aligned grid on the world origin", () => {
    const a = centredAffine([4, 3, 1], [2, 2, 5]);
    applyAffine(a, [1.5, 1, 0]).forEach((v) => expect(v).toBeCloseTo(0, 12));
    expect(applyAffine(a, [0, 0, 0])).toEqual([3, -2, 0]);
  });
});
