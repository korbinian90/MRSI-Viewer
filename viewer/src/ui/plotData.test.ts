import { describe, it, expect } from "vitest";
import { dataArrays, dragRanges, drawOrder } from "./plotData";

const ascending = (a: number[]) => a.every((v, i) => i === 0 || v >= a[i - 1]);

describe("dataArrays", () => {
  const spectrum = Float32Array.from([10, 20, 30, 40]);

  it("reverses a descending ppm axis (DICOM)", () => {
    const ppm = Float32Array.from([4, 3, 2, 1]);
    const [x, spec] = dataArrays(ppm, [spectrum]);
    expect(x).toEqual([1, 2, 3, 4]);
    expect(spec).toEqual([40, 30, 20, 10]);
  });

  it("leaves an ascending ppm axis alone (pipeline NIfTI)", () => {
    const ppm = Float32Array.from([1, 2, 3, 4]);
    const [x, spec] = dataArrays(ppm, [spectrum]);
    expect(x).toEqual([1, 2, 3, 4]);
    expect(spec).toEqual([10, 20, 30, 40]);
  });

  it("yields ascending x either way, which is uPlot's requirement", () => {
    for (const ppm of [Float32Array.from([4, 3, 2, 1]), Float32Array.from([1, 2, 3, 4])]) {
      expect(ascending(dataArrays(ppm, [spectrum])[0])).toBe(true);
    }
  });

  it("keeps each sample paired with its own ppm", () => {
    // The peak at 2 ppm must stay at 2 ppm under either input order.
    const peak = Float32Array.from([0, 9, 0, 0]);
    const down = dataArrays(Float32Array.from([4, 2, 1, 0]), [peak]);
    const up = dataArrays(Float32Array.from([0, 1, 2, 4]), [Float32Array.from([0, 0, 9, 0])]);
    expect(down[0][down[1].indexOf(9)]).toBe(2);
    expect(up[0][up[1].indexOf(9)]).toBe(2);
  });

  it("turns non-finite samples into gaps", () => {
    const withNaN = Float32Array.from([1, NaN, 3, NaN]);
    const [, spec] = dataArrays(Float32Array.from([1, 2, 3, 4]), [withNaN]);
    expect(spec).toEqual([1, null, 3, null]);
  });

  it("emits one column per trace, all null for an absent one", () => {
    const ppm = Float32Array.from([1, 2, 3, 4]);
    const cols = dataArrays(ppm, [undefined, spectrum]);
    expect(cols).toHaveLength(3);
    expect(cols[1]).toEqual([null, null, null, null]);
    expect(cols[2]).toEqual([10, 20, 30, 40]);
  });
});

describe("drawOrder", () => {
  it("draws by layer and keeps the given order within a layer", () => {
    const t = (key: string, layer: number) => ({ key, layer });
    expect(drawOrder([t("main", 1), t("other", 0), t("fit", 2), t("raw", 0)]).map((x) => x.key)).toEqual([
      "other",
      "raw",
      "main",
      "fit",
    ]);
  });
});

describe("dragRanges", () => {
  // 100 x 50 px plot: x shows ppm 5 at the left to 0 at the right, y shows 10 at the top to -10 at the bottom.
  const xAt = (px: number) => 5 - px / 20;
  const yAt = (px: number) => 10 - (px * 20) / 50;
  const W = 100;
  const H = 50;

  it("takes a sideways drag as a ppm section only", () => {
    expect(dragRanges({ left: 20, top: 0, width: 40, height: H }, W, H, xAt, yAt)).toEqual({
      ppm: [4, 2],
      signal: null,
    });
  });
  it("takes an up-or-down drag as a signal range only", () => {
    expect(dragRanges({ left: 0, top: 10, width: W, height: 20 }, W, H, xAt, yAt)).toEqual({
      ppm: null,
      signal: [-2, 6],
    });
  });
  it("takes a diagonal box as both", () => {
    expect(dragRanges({ left: 20, top: 10, width: 40, height: 20 }, W, H, xAt, yAt)).toEqual({
      ppm: [4, 2],
      signal: [-2, 6],
    });
  });
  it("ignores a click", () => {
    expect(dragRanges({ left: 20, top: 0, width: 3, height: H }, W, H, xAt, yAt)).toEqual({ ppm: null, signal: null });
  });
});
