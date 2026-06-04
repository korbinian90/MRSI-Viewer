import { describe, it, expect } from "vitest";
import {
  ppmAxis,
  resampleOntoPpm,
  mmToCube,
  anatomicalVoxelToCube,
  type SpectraCube,
} from "./spectra";

/** Minimal SpectraCube literal for the pure ppm / geometry helpers. */
function cube(partial: Partial<SpectraCube>): SpectraCube {
  return partial as unknown as SpectraCube;
}

// step = sw / (T * f0) = 400 / (4 * 100) = 1 ppm/point; half = 2; ref = 4.7
const C = cube({
  shape: [1, 1, 1, 4],
  spectralWidthHz: 400,
  spectrometerFrequencyMhz: 100,
  referencePpm: 4.7,
});

describe("ppmAxis", () => {
  it("runs high->low about the reference", () => {
    const ax = Array.from(ppmAxis(C));
    expect(ax[0]).toBeCloseTo(6.7, 6);
    expect(ax[1]).toBeCloseTo(5.7, 6);
    expect(ax[2]).toBeCloseTo(4.7, 6);
    expect(ax[3]).toBeCloseTo(3.7, 6);
  });
});

describe("resampleOntoPpm", () => {
  it("is identity (within Float32 rounding) when axes match", () => {
    const ax = ppmAxis(C);
    const src = { real: Float32Array.from([1, 2, 3, 4]), imag: Float32Array.from([5, 6, 7, 8]) };
    const out = resampleOntoPpm(src, C, ax);
    // ax is Float32, so re-inverting it lands a hair off integer indices — the
    // linear interpolation reproduces the samples to ~1e-5, not bit-exact.
    [1, 2, 3, 4].forEach((v, i) => expect(out.real[i]).toBeCloseTo(v, 4));
    [5, 6, 7, 8].forEach((v, i) => expect(out.imag[i]).toBeCloseTo(v, 4));
  });

  it("emits NaN for target points outside the source range", () => {
    const src = { real: Float32Array.from([1, 2, 3, 4]), imag: Float32Array.from([0, 0, 0, 0]) };
    const out = resampleOntoPpm(src, C, Float32Array.from([100]));
    expect(Number.isNaN(out.real[0])).toBe(true);
  });
});

describe("mmToCube", () => {
  const identity = Float64Array.from([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  const geomCube = cube({ shape: [4, 4, 4, 8], rasMmToVoxel: identity });

  it("rounds mm to the nearest in-range voxel", () => {
    expect(mmToCube(geomCube, [1, 2, 3])).toEqual([1, 2, 3]);
  });
  it("returns null outside the cube", () => {
    expect(mmToCube(geomCube, [10, 0, 0])).toBeNull();
  });
  it("returns null without an affine", () => {
    expect(mmToCube(cube({ shape: [4, 4, 4, 8], rasMmToVoxel: null }), [0, 0, 0])).toBeNull();
  });
});

describe("anatomicalVoxelToCube", () => {
  const geomCube = cube({ shape: [4, 4, 4, 8] });
  it("flips X/Y to match the affine-based mapping", () => {
    expect(anatomicalVoxelToCube([0, 0, 0], [4, 4, 4], geomCube)).toEqual([3, 3, 0]);
  });
  it("returns null for degenerate dims", () => {
    expect(anatomicalVoxelToCube([0, 0, 0], [0, 4, 4], geomCube)).toBeNull();
  });
});
