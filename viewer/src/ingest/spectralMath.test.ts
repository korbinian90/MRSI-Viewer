import { describe, it, expect } from "vitest";
import { ppmAxis, type SpectraCube } from "./spectra";
import { activePpmRange, ppmWindowMagIntegral, rotatedProjection } from "./spectralMath";

const SW = 1e9 / 360000;
const F0 = 297.223001;
const FIT_WINDOW: [number, number] = [4.1, 1.8];

function cube(
  T: number,
  grid: { signal_length: number; interval_a: number; interval_b: number },
  up = true,
): SpectraCube {
  return {
    name: "t",
    shape: [1, 1, 1, T],
    grid: { ...grid, dwelltime_ns: 360000 },
    spectrometerFrequencyMhz: F0,
    referencePpm: 4.7,
    spectralWidthHz: SW,
    isTimeDomain: false,
    ppmIncreasesWithIndex: up,
    imagSign: 1,
    voxelToRasMm: null,
    rasMmToVoxel: null,
    file: new File([], "t"),
    dataOffset: 0,
  } as SpectraCube;
}

/** Two Lorentzians sampled on the cube's own ppm axis. */
function sampled(c: SpectraCube): { real: Float32Array; imag: Float32Array } {
  const ax = ppmAxis(c);
  const real = new Float32Array(ax.length);
  for (let i = 0; i < ax.length; i++) {
    real[i] =
      1 / (1 + ((ax[i] - 2.01) / 0.05) ** 2) + 0.6 / (1 + ((ax[i] - 3.03) / 0.05) ** 2);
  }
  return { real, imag: new Float32Array(ax.length) };
}

describe("ppmWindowMagIntegral", () => {
  const full = cube(840, { signal_length: 840, interval_a: 0, interval_b: 840 });
  const win = cube(137, { signal_length: 558, interval_a: 107, interval_b: 244 });

  it("integrates the same spectrum alike on the full and windowed grids", () => {
    const a = ppmWindowMagIntegral(sampled(full), full, FIT_WINDOW);
    const b = ppmWindowMagIntegral(sampled(win), win, FIT_WINDOW);
    // Taking the bin width from shape[3] made this ratio 558/137 = 4.07, which
    // the cross-grid calibration then applied to the fit as a real difference.
    expect(b / a).toBeCloseTo(1, 1);
  });

  it("stays finite when the window is wider than the series", () => {
    // FIT_WINDOW is 4.1..1.8; the windowed series only spans 1.82..4.10, so
    // converting the window edges to indices runs off both ends of the array.
    const v = ppmWindowMagIntegral(sampled(win), win, FIT_WINDOW);
    expect(Number.isFinite(v)).toBe(true);
    expect(v).toBeGreaterThan(0);
  });

  it("is independent of the axis direction", () => {
    const down = cube(840, { signal_length: 840, interval_a: 0, interval_b: 840 }, false);
    const up = cube(840, { signal_length: 840, interval_a: 0, interval_b: 840 }, true);
    expect(ppmWindowMagIntegral(sampled(down), down, FIT_WINDOW)).toBeCloseTo(
      ppmWindowMagIntegral(sampled(up), up, FIT_WINDOW),
      6,
    );
  });

  it("accepts the window in either order", () => {
    const a = ppmWindowMagIntegral(sampled(full), full, [4.1, 1.8]);
    const b = ppmWindowMagIntegral(sampled(full), full, [1.8, 4.1]);
    expect(a).toBeCloseTo(b, 9);
  });
});

describe("activePpmRange", () => {
  const ax = new Float32Array(100);
  for (let i = 0; i < 100; i++) ax[i] = 9 - i * 0.09;

  it("trims exact-zero padding and keeps the live extent", () => {
    const p = new Float32Array(100);
    for (let i = 20; i < 80; i++) p[i] = Math.sin(i) + 2;
    const r = activePpmRange(ax, p);
    expect(r).not.toBeNull();
    expect(r![0]).toBeCloseTo(ax[20], 5);
    expect(r![1]).toBeCloseTo(ax[79], 5);
  });

  it("returns null for empty, all-zero, and too-narrow traces", () => {
    expect(activePpmRange(ax, null)).toBeNull();
    expect(activePpmRange(ax, new Float32Array(0))).toBeNull();
    expect(activePpmRange(ax, new Float32Array(100))).toBeNull();
    // Live extent below the 0.1 ppm floor: 4 samples at 0.01 ppm spacing.
    const fine = new Float32Array(100);
    for (let i = 0; i < 100; i++) fine[i] = 4 - i * 0.01;
    const narrow = new Float32Array(100);
    for (let i = 50; i < 54; i++) narrow[i] = 1;
    expect(activePpmRange(fine, narrow)).toBeNull();
  });
});

describe("rotatedProjection", () => {
  const re = Float32Array.from([1, 0, -1]);
  const im = Float32Array.from([0, 2, 0]);

  it("returns the magnitude for abs and the projection otherwise", () => {
    expect(Array.from(rotatedProjection(re, im, "abs", 0)!)).toEqual([1, 2, 1]);
    expect(Array.from(rotatedProjection(re, im, "real", 0)!)).toEqual([1, 0, -1]);
    const q = rotatedProjection(re, im, "real", Math.PI / 2)!;
    expect(q[1]).toBeCloseTo(-2, 5);
  });

  it("returns null when either part is missing", () => {
    expect(rotatedProjection(null, im, "abs", 0)).toBeNull();
    expect(rotatedProjection(re, null, "abs", 0)).toBeNull();
  });
});
