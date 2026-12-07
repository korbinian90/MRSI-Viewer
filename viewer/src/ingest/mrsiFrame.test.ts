import { describe, it, expect } from "vitest";
import {
  frameGrid,
  int16Nifti,
  readScalarNifti,
  resample,
  resliceToMrsiFrame,
  sameAxes,
  unrotation,
  type Grid,
} from "./mrsiFrame";
import { applyAffine, invertAffine4, multiplyAffine } from "./affine";

const affine = (rows: number[][]) => new Float64Array([...rows.flat(), 0, 0, 0, 1]);
const apply = (m: Float64Array, p: number[]) =>
  [0, 1, 2].map((r) => m[r * 4] * p[0] + m[r * 4 + 1] * p[1] + m[r * 4 + 2] * p[2] + m[r * 4 + 3]);

/** 3 mm MRSI grid, axis aligned with x flipped, 8 x 6 x 3 voxels. */
const MRSI: Grid = {
  affine: affine([
    [-3, 0, 0, 12],
    [0, 3, 0, -9],
    [0, 0, 4, -4],
  ]),
  dims: [8, 6, 3],
};

/** 1 mm base image tilted 10 degrees about x, 20 x 22 x 16 voxels. */
const t = (10 * Math.PI) / 180;
const BASE: Grid = {
  affine: affine([
    [1, 0, 0, -10],
    [0, Math.cos(t), -Math.sin(t), -11],
    [0, Math.sin(t), Math.cos(t), -8],
  ]),
  dims: [20, 22, 16],
};

describe("sameAxes", () => {
  it("accepts permuted and flipped axes and rejects a tilt", () => {
    expect(
      sameAxes(
        MRSI.affine,
        affine([
          [0, 2, 0, 0],
          [5, 0, 0, 0],
          [0, 0, -1, 0],
        ]),
      ),
    ).toBe(true);
    expect(sameAxes(BASE.affine, MRSI.affine)).toBe(false);
  });
  it("rejects a tilt of half a degree", () => {
    const r = (0.5 * Math.PI) / 180;
    expect(
      sameAxes(
        affine([
          [1, 0, 0, 0],
          [0, Math.cos(r), -Math.sin(r), 0],
          [0, Math.sin(r), Math.cos(r), 0],
        ]),
        MRSI.affine,
      ),
    ).toBe(false);
  });
});

describe("frameGrid", () => {
  const g = frameGrid(MRSI, BASE);
  const inv = invertAffine4(MRSI.affine)!;
  const toMrsi = (p: number[]) => apply(inv, apply(g.affine, p));

  it("runs along the MRSI axes, splitting each MRSI voxel near the base image's 1 mm", () => {
    expect(sameAxes(g.affine, MRSI.affine)).toBe(true);
    expect(Array.from(g.affine.slice(0, 3))).toEqual([-1, 0, 0]);
    expect(g.affine[10]).toBeCloseTo(4 / 5, 12);
  });

  it("puts each MRSI voxel centre on a grid voxel centre and each grid slice in one MRSI slice", () => {
    const p = apply(invertAffine4(g.affine)!, apply(MRSI.affine, [2, 3, 1]));
    for (const v of p) expect(Math.abs(v - Math.round(v))).toBeLessThan(1e-9);
    for (const k of [0, 5, g.dims[2] - 1]) {
      const ks = [
        [0, 0],
        [g.dims[0] - 1, 0],
        [0, g.dims[1] - 1],
        [7, 9],
      ].map(([i, j]) => toMrsi([i, j, k])[2]);
      for (const v of ks) expect(v).toBeCloseTo(ks[0], 9);
    }
  });

  it("covers the base image and the MRSI grid", () => {
    for (const grid of [BASE, MRSI]) {
      for (let c = 0; c < 8; c++) {
        const corner = [0, 1, 2].map((i) => ((c >> i) & 1 ? grid.dims[i] - 0.5 : -0.5));
        const p = apply(invertAffine4(g.affine)!, apply(grid.affine, corner));
        p.forEach((v, i) => {
          expect(v).toBeGreaterThanOrEqual(-0.5 - 1e-9);
          expect(v).toBeLessThanOrEqual(g.dims[i] - 0.5 + 1e-9);
        });
      }
    }
  });

  it("does not split an MRSI voxel finer than the base image's voxels", () => {
    const fine: Grid = {
      affine: affine([
        [0.4, 0, 0, 0],
        [0, 0.4, 0, 0],
        [0, 0, 0.4, 0],
      ]),
      dims: [4, 4, 4],
    };
    const f = frameGrid(fine, BASE);
    for (const c of [0, 1, 2]) expect(Math.hypot(f.affine[c], f.affine[4 + c], f.affine[8 + c])).toBeCloseTo(0.4, 12);
  });

  it("splits coarser to stay under the voxel limit", () => {
    const small = frameGrid(MRSI, BASE, 2000);
    expect(small.dims[0] * small.dims[1] * small.dims[2]).toBeLessThanOrEqual(2000);
    expect(sameAxes(small.affine, MRSI.affine)).toBe(true);
  });
});

describe("resample", () => {
  it("reproduces a linear image exactly inside the base image and is zero outside", () => {
    const f = (mm: number[]) => 2 * mm[0] - 3 * mm[1] + 0.5 * mm[2] + 7;
    const [X, Y, Z] = BASE.dims;
    const data = new Float32Array(X * Y * Z);
    for (let z = 0; z < Z; z++)
      for (let y = 0; y < Y; y++)
        for (let x = 0; x < X; x++) data[(z * Y + y) * X + x] = f(apply(BASE.affine, [x, y, z]));
    const g = frameGrid(MRSI, BASE);
    const out = resample(data, BASE, g);
    const toBase = invertAffine4(BASE.affine)!;
    let inside = 0;
    let outside = 0;
    for (let k = 0; k < g.dims[2]; k += 3) {
      for (let j = 0; j < g.dims[1]; j += 2) {
        for (let i = 0; i < g.dims[0]; i += 2) {
          const mm = apply(g.affine, [i, j, k]);
          const v = apply(toBase, mm);
          const value = out[(k * g.dims[1] + j) * g.dims[0] + i];
          if (v.every((c, n) => c >= 0 && c <= BASE.dims[n] - 1)) {
            expect(value).toBeCloseTo(f(mm), 2);
            inside++;
          } else if (v.some((c, n) => c < -0.5 || c > BASE.dims[n] - 0.5)) {
            expect(value).toBe(0);
            outside++;
          }
        }
      }
    }
    expect(inside).toBeGreaterThan(100);
    expect(outside).toBeGreaterThan(100);
  });
});

describe("int16Nifti", () => {
  it("round-trips through the NIfTI reader within one quantisation step", async () => {
    const data = Float32Array.from({ length: 8 * 6 * 3 }, (_, i) => Math.sin(i) * 1000);
    const back = await readScalarNifti(int16Nifti(data, MRSI, "t.nii"));
    expect(back.grid.dims).toEqual([8, 6, 3]);
    expect(Array.from(back.grid.affine)).toEqual(Array.from(MRSI.affine));
    const step = 1000 / 32767;
    data.forEach((v, i) => expect(Math.abs(back.data[i] - v)).toBeLessThanOrEqual(step));
  });
});

describe("unrotation", () => {
  const det = (m: Float64Array) =>
    m[0] * (m[5] * m[10] - m[6] * m[9]) - m[1] * (m[4] * m[10] - m[6] * m[8]) + m[2] * (m[4] * m[9] - m[5] * m[8]);
  /** A 10 x 12 x 4 MRSI grid of 3 x 3 x 5 mm with x towards -R, tilted `deg` about x. */
  const tilted = (deg: number): Grid => {
    const a = (deg * Math.PI) / 180;
    return {
      affine: affine([
        [-3, 0, 0, 20],
        [0, 3 * Math.cos(a), -5 * Math.sin(a), -15],
        [0, 3 * Math.sin(a), 5 * Math.cos(a), 10],
      ]),
      dims: [10, 12, 4],
    };
  };

  it("turns a tilted grid onto the nearest world axes about its centre, without mirroring", () => {
    const grid = tilted(20);
    const r = unrotation(grid)!;
    const shown = multiplyAffine(r, grid.affine);
    // Each voxel axis along its nearest world axis and direction, sizes kept.
    const straight = affine([
      [-3, 0, 0, 0],
      [0, 3, 0, 0],
      [0, 0, 5, 0],
    ]);
    [0, 1, 2, 4, 5, 6, 8, 9, 10].forEach((i) => expect(shown[i]).toBeCloseTo(straight[i], 9));
    expect(det(r)).toBeCloseTo(1, 9);
    const centre = [4.5, 5.5, 1.5];
    applyAffine(shown, centre).forEach((v, i) => expect(v).toBeCloseTo(applyAffine(grid.affine, centre)[i], 9));
  });

  it("leaves a grid on the world axes as it is", () => {
    const r = unrotation(MRSI)!;
    Array.from(r).forEach((v, i) => expect(v).toBeCloseTo([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1][i], 12));
  });

  it("takes the other axis past 45 degrees, still a rotation", () => {
    const grid = tilted(60);
    const shown = multiplyAffine(unrotation(grid)!, grid.affine);
    // The voxel y axis now runs along world z, the voxel z axis along -y.
    expect(shown[9]).toBeCloseTo(3, 9);
    expect(shown[6]).toBeCloseTo(-5, 9);
    expect(det(unrotation(grid)!)).toBeCloseTo(1, 9);
  });

  it("only turns a sheared grid, keeping distances", () => {
    const r = unrotation({
      affine: affine([
        [2, 1, 0, 0],
        [0, 2, 0, 0],
        [0, 0, 2, 0],
      ]),
      dims: [4, 4, 4],
    })!;
    const a = applyAffine(r, [10, -3, 7]);
    const b = applyAffine(r, [-2, 5, 1]);
    expect(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])).toBeCloseTo(Math.hypot(12, -8, 6), 9);
    expect(det(r)).toBeCloseTo(1, 9);
  });

  it("is null for a grid without invertible geometry", () => {
    expect(
      unrotation({
        affine: affine([
          [2, 0, 0, 0],
          [0, 0, 0, 0],
          [0, 0, 2, 0],
        ]),
        dims: [4, 4, 4],
      }),
    ).toBeNull();
  });
});

describe("resliceToMrsiFrame", () => {
  it("keeps every volume of a 4D base image", async () => {
    const n = BASE.dims[0] * BASE.dims[1] * BASE.dims[2];
    const data = Float32Array.from({ length: 2 * n }, (_, i) => (i < n ? 100 : 300));
    const file = int16Nifti(data, BASE, "b.nii", 2);
    expect((await readScalarNifti((await resliceToMrsiFrame(file, MRSI, "b"))!)).frames).toBe(1);
    const back = await readScalarNifti((await resliceToMrsiFrame(file, MRSI, "b", () => true, true))!, true);
    expect(back.frames).toBe(2);
    const m = back.data.length / 2;
    // Inside the base image each volume keeps its own value.
    expect(Math.max(...back.data.subarray(0, m))).toBeCloseTo(100, 0);
    expect(Math.max(...back.data.subarray(m))).toBeCloseTo(300, 0);
  });
});
