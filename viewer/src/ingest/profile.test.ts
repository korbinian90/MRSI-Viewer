import { describe, expect, it } from "vitest";
import { invertAffine4, type Vec3 } from "./affine";
import type { FieldMap } from "./b0Display";
import { NIFTI_FLOAT32, NIFTI_HEADER_BYTES, writeNiftiHeader } from "./nifti";
import { shownMapField } from "./roi";
import { axisDirection, axisName, gridVoxelAt, lineProfile, profileCsv, roiProfile } from "./profile";

/** 4 x 3 x 2 voxels of 2 x 3 x 5 mm, x running towards the left. */
const GRID = {
  affine: new Float64Array([-2, 0, 0, 10, 0, 3, 0, -3, 0, 0, 5, 20, 0, 0, 0, 1]),
  dims: [4, 3, 2] as Vec3,
};

/** A map on the grid holding 100 x + 10 y + z, NaN at (1, 1, 0). */
const MAP: FieldMap = {
  name: "NAA",
  dims: GRID.dims,
  hz: Float32Array.from({ length: 24 }, (_, n) => {
    const [x, y, z] = [n % 4, Math.floor(n / 4) % 3, Math.floor(n / 12)];
    return x === 1 && y === 1 && z === 0 ? NaN : 100 * x + 10 * y + z;
  }),
  rasMmToVoxel: invertAffine4(GRID.affine),
};

describe("axisDirection", () => {
  it("names the world direction each grid axis runs towards", () => {
    expect(axisDirection(GRID.affine, 0)).toEqual({ unit: [1, 0, 0], toward: "R" });
    expect(axisName(GRID.affine, 0)).toBe("x (L-R)");
    expect(axisName(GRID.affine, 1)).toBe("y (P-A)");
    expect(axisName(GRID.affine, 2)).toBe("z (I-S)");
  });

  it("takes the main direction of an oblique axis", () => {
    const c = Math.cos(0.3);
    const s = Math.sin(0.3);
    const oblique = new Float64Array([2 * c, 0, 0, 0, 2 * s, 3, 0, 0, 0, 0, 5, 0, 0, 0, 0, 1]);
    const d = axisDirection(oblique, 0);
    expect(d.toward).toBe("R");
    expect(d.unit[0]).toBeCloseTo(c);
    expect(d.unit[1]).toBeCloseTo(s);
  });
});

describe("lineProfile", () => {
  it("reads the map along each axis through the voxel, NaN where it has none", () => {
    const x = lineProfile(MAP, GRID, [0, 1, 0], 0);
    expect(x.values).toEqual([10, NaN, 210, 310]);
    // x runs towards L, so R positions fall with the index.
    expect(x.positions).toEqual([10, 8, 6, 4]);
    expect(lineProfile(MAP, GRID, [2, 0, 1], 1).values).toEqual([201, 211, 221]);
    const z = lineProfile(MAP, GRID, [3, 2, 0], 2);
    expect(z.values).toEqual([320, 321]);
    expect(z.positions).toEqual([20, 25]);
  });

  it("finds the voxel of a world point", () => {
    expect(gridVoxelAt(GRID, invertAffine4(GRID.affine)!, [6, 3, 25])).toEqual([2, 2, 1]);
    expect(gridVoxelAt(GRID, invertAffine4(GRID.affine)!, [60, 3, 25])).toBeNull();
  });
});

describe("roiProfile", () => {
  it("takes the mean of each slice within the ROI", () => {
    const members: Vec3[] = [
      [1, 0, 0],
      [1, 1, 0],
      [1, 2, 0],
      [2, 0, 1],
      [2, 2, 1],
    ];
    const p = roiProfile(MAP, GRID, members, 0);
    // Slice x = 1 leaves out its NaN voxel; slices 0 and 3 hold no member.
    expect(p.values).toEqual([NaN, 110, 211, NaN]);
    expect(p.positions).toEqual([10, 8, 6, 4]);
    expect(roiProfile(MAP, GRID, members, 2).values).toEqual([110, 211]);
  });
});

describe("profileCsv", () => {
  it("writes one row per voxel, empty where the map has no value", () => {
    const csv = profileCsv(lineProfile(MAP, GRID, [0, 1, 0], 0), "x (L-R) mm", "NAA, mM");
    expect(csv).toBe('index,x (L-R) mm,"NAA, mM"\n0,10.000,10.0000\n1,8.000,\n2,6.000,210.000\n3,4.000,310.000\n');
  });
});

describe("profile of a 4D map", () => {
  it("follows the volume shown", () => {
    const n = 24;
    const out = new ArrayBuffer(NIFTI_HEADER_BYTES + 2 * n * 4);
    writeNiftiHeader(new DataView(out), [4, 3, 2, 2], GRID.affine, NIFTI_FLOAT32);
    new Float32Array(out, NIFTI_HEADER_BYTES).set(Array.from({ length: 2 * n }, (_, i) => (i < n ? 1 : 2) * (i % 4)));
    expect(lineProfile(shownMapField(out, "NAA", 0), GRID, [0, 0, 0], 0).values).toEqual([0, 1, 2, 3]);
    expect(lineProfile(shownMapField(out, "NAA", 1), GRID, [0, 0, 0], 0).values).toEqual([0, 2, 4, 6]);
  });
});
