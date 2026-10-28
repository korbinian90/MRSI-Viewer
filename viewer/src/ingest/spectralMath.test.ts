import { describe, it, expect } from "vitest";
import { ppmAxis, type SpectraCube } from "./spectra";
import { activePpmRange, rotatedProjection, windowScaleAt, windowSupport } from "./spectralMath";

const SW = 1e9 / 360000;
const F0 = 297.223001;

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

/** The same two Lorentzians on `c`'s axis, times `k`, zero outside `[lo, hi]` ppm
 *  except for float round-off. */
function windowed(c: SpectraCube, k: number, lo = -Infinity, hi = Infinity) {
  const ax = ppmAxis(c);
  const v = sampled(c);
  for (let i = 0; i < ax.length; i++) v.real[i] = ax[i] >= lo && ax[i] <= hi ? v.real[i] * k : 1e-9 * k;
  return v;
}

describe("windowSupport", () => {
  it("finds the window among zeros and round-off", () => {
    const c = cube(1024, { signal_length: 1024, interval_a: 0, interval_b: 1024 }, false);
    const ax = ppmAxis(c);
    const [a, b] = windowSupport(windowed(c, 1, 1.8159, 4.1068))!;
    expect(ax[a]).toBeCloseTo(4.1067, 3);
    expect(ax[b]).toBeCloseTo(1.8159, 3);
    expect(b - a + 1).toBe(252);
  });

  it("is null for an empty window", () => {
    expect(windowSupport({ real: new Float32Array(8), imag: new Float32Array(8) })).toBeNull();
  });

  it.each([NaN, Infinity])("is null for a window holding %s", (bad) => {
    const v = { real: new Float32Array([0, 1, 2, 1, 0]), imag: new Float32Array(5) };
    v.real[3] = bad;
    expect(windowSupport(v)).toBeNull();
  });
});

describe("windowScaleAt", () => {
  const full = cube(840, { signal_length: 840, interval_a: 0, interval_b: 840 });

  it("recovers the factor exactly on a shared grid", () => {
    // SpatialRegu: a slice of the full grid, divided by sqrt(N).
    const win = cube(207, { signal_length: 840, interval_a: 300, interval_b: 507 });
    const k = windowScaleAt(sampled(full), full, windowed(win, 1 / Math.sqrt(840)), win)!;
    expect(k / Math.sqrt(840)).toBeCloseTo(1, 6);
  });

  it("counts only the window's span in a full-length window cube", () => {
    // Scanner DICOM: the window is stored on the whole grid and is near zero outside
    // its span, while the full spectrum carries on there.
    const c = cube(1024, { signal_length: 1024, interval_a: 0, interval_b: 1024 }, false);
    const k = windowScaleAt(sampled(c), c, windowed(c, 1, 1.8159, 4.1068), c)!;
    expect(k).toBeCloseTo(1, 6);
  });

  it("matches the spans on a finer grid", () => {
    // PHIVE in Part1: the window is zero-filled from 840 to 1024 points.
    const fine = cube(1024, { signal_length: 1024, interval_a: 0, interval_b: 1024 });
    const k = windowScaleAt(sampled(full), full, windowed(fine, 1, 1.8159, 4.1068), fine)!;
    expect(k).toBeCloseTo(1, 2);
  });

  it("is independent of the axis direction", () => {
    const down = cube(840, { signal_length: 840, interval_a: 0, interval_b: 840 }, false);
    const winDown = cube(207, { signal_length: 840, interval_a: 300, interval_b: 507 }, false);
    expect(windowScaleAt(sampled(down), down, windowed(winDown, 0.5), winDown)).toBeCloseTo(2, 6);
  });

  it("is null for an empty window", () => {
    const win = cube(207, { signal_length: 840, interval_a: 300, interval_b: 507 });
    const empty = { real: new Float32Array(207), imag: new Float32Array(207) };
    expect(windowScaleAt(sampled(full), full, empty, win)).toBeNull();
  });

  it("takes only the spectrum's samples within the window's span", () => {
    const win = cube(207, { signal_length: 840, interval_a: 300, interval_b: 507 });
    const inside = sampled(full);
    inside.real[400] = Infinity;
    expect(windowScaleAt(inside, full, windowed(win, 0.5), win)).toBeNull();
    const outside = sampled(full);
    outside.real[100] = NaN;
    expect(windowScaleAt(outside, full, windowed(win, 0.5), win)).toBeCloseTo(2, 6);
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
