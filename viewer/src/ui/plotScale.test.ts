import { describe, expect, it } from "vitest";
import { gainOf, peakGains, shownPpmRange, symmetricYRange, type VoxelTrace } from "./plotScale";
import type { SeriesItem } from "./spectrumSeries";

const PPM = Float32Array.from([4, 3, 2, 1]);

function item(key: string, kind: SeriesItem["kind"], extra: Partial<SeriesItem> = {}): SeriesItem {
  return {
    key,
    kind,
    variant: "walrus",
    fitter: null,
    label: key,
    group: "",
    short: key,
    cube: key,
    colour: ["#000", "#000"],
    dash: null,
    width: 1,
    ...extra,
  };
}

function trace(it: SeriesItem, re: number[], calibration = 1, fit?: number[]): VoxelTrace {
  const z = new Float32Array(re.length);
  return {
    item: it,
    re: Float32Array.from(re),
    im: z,
    calibration,
    ...(fit ? { fitRe: Float32Array.from(fit), fitIm: z } : {}),
  };
}

describe("shownPpmRange", () => {
  it("takes the manual bounds in either order, else the window, else the auto range", () => {
    expect(shownPpmRange(1, 3, [4.1, 1.8], [5, 0])).toEqual([3, 1]);
    expect(shownPpmRange(2, 2, [4.1, 1.8], [5, 0])).toEqual([4.1, 1.8]);
    expect(shownPpmRange(null, 2, null, [5, 0])).toEqual([5, 0]);
    expect(shownPpmRange(NaN, 2, null, null)).toBeUndefined();
  });
});

describe("peakGains", () => {
  const main = trace(item("Spectra", "spectrum"), [1, 8, 2, 0]);
  const other = trace(item("Spectra_window", "window"), [0, 4, 4, 0], 0.5);

  it("scales each spectrum and window to the first one's peak within the range", () => {
    const g = peakGains(PPM, [main, other], [3.5, 1.5]);
    expect(g.get("Spectra")).toBe(1);
    expect(g.get("Spectra_window")).toBe(4);
  });

  it("falls back to the whole axis when the range holds nothing of one of them", () => {
    expect(peakGains(PPM, [main, other], [1.2, 0.8]).get("Spectra_window")).toBe(4);
  });
});

describe("gainOf", () => {
  const win = item("Spectra_window", "window");
  const fit = item("Fits", "fit", { full: "Spectra" });
  const gains = new Map([
    ["Spectra", 1],
    ["Spectra_window", 3],
  ]);

  it("gives a fit the gain of its window, else of its full spectrum", () => {
    expect(gainOf(gains, fit, [win, fit])).toBe(3);
    expect(gainOf(new Map([["Spectra", 2]]), fit, [fit])).toBe(2);
    expect(gainOf(new Map(), fit, [fit])).toBe(1);
  });
});

describe("symmetricYRange", () => {
  it("spans the largest magnitude, a residual taken as data minus fit", () => {
    const res = trace(item("residual:Fits", "residual"), [0, 10, 0, 0], 2, [0, 7, 0, 0]);
    const spec = trace(item("Spectra", "spectrum"), [0, NaN, 5, 0]);
    expect(symmetricYRange(PPM, [res, spec], () => 1, [3.5, 1.5])).toEqual([-6, 6]);
  });

  it("is null with nothing to scale to", () => {
    expect(symmetricYRange(PPM, [trace(item("Spectra", "spectrum"), [0, 0, 0, 0])], () => 1, undefined)).toBeNull();
  });
});
