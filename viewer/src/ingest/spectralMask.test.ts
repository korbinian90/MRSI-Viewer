import { describe, it, expect } from "vitest";
import type { FieldMap } from "./b0Display";
import { invertAffine4 } from "./spectra";
import { maskFromMap, maskMapName } from "./spectralMask";

const IDENTITY = new Float64Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

function scalarMap(dims: [number, number, number], affine: Float64Array, value: (i: number, j: number, k: number) => number): FieldMap {
  const [X, Y, Z] = dims;
  const hz = new Float32Array(X * Y * Z);
  for (let k = 0; k < Z; k++) for (let j = 0; j < Y; j++) for (let i = 0; i < X; i++) hz[(k * Y + j) * X + i] = value(i, j, k);
  return { name: "NAA", dims, hz, rasMmToVoxel: invertAffine4(affine) };
}

describe("maskFromMap", () => {
  it("keeps the voxels where the map is finite and non-zero, on a shared grid", () => {
    const map = scalarMap([3, 2, 1], IDENTITY, (i, j) => (i === 0 ? 0 : j === 1 && i === 2 ? NaN : 5));
    const { mask, inside } = maskFromMap(map, IDENTITY, [3, 2, 1]);
    expect([...mask]).toEqual([0, 1, 1, 0, 1, 0]);
    expect(inside).toBe(3);
  });

  it("samples a finer map at the voxel centres and leaves voxels outside it out", () => {
    // Map at 1 mm over x 0..5; cube at 2 mm over x 0, 2, 4, 6 (the last outside the map).
    const map = scalarMap([6, 1, 1], IDENTITY, (i) => (i >= 2 ? 1 : 0));
    const cube = new Float64Array([2, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    expect([...maskFromMap(map, cube, [4, 1, 1]).mask]).toEqual([0, 1, 1, 0]);
  });
});

describe("maskMapName", () => {
  const label = (n: string) => n.split("_")[0];

  it("takes NAA from the first source with an amplitude map", () => {
    const sources = [
      { key: "a", names: ["NAA_sd_walrus_phive", "NAA_crlb_walrus_phive", "NAA_tCr_walrus_phive"] },
      { key: "b", names: ["Cr_walrus_spreg", "NAA_walrus_spreg", "B0map_Hz"] },
    ];
    expect(maskMapName(sources, label)).toBe("NAA_walrus_spreg");
  });

  it("falls back to total creatine, then to the first amplitude map", () => {
    expect(maskMapName([{ key: "a", names: ["Glu_walrus", "Cr+PCr_walrus"] }], label)).toBe("Cr+PCr_walrus");
    expect(maskMapName([{ key: "a", names: ["Glu_walrus", "Asp_walrus"] }], label)).toBe("Asp_walrus");
    expect(maskMapName([{ key: "a", names: ["B0map_Hz"] }], label)).toBeNull();
  });
});
