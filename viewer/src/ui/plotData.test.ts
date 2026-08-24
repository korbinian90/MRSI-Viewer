import { describe, it, expect } from "vitest";
import { dataArrays } from "./plotData";

const ascending = (a: number[]) => a.every((v, i) => i === 0 || v >= a[i - 1]);

describe("dataArrays", () => {
  const spectrum = Float32Array.from([10, 20, 30, 40]);

  it("reverses a descending ppm axis (DICOM)", () => {
    const ppm = Float32Array.from([4, 3, 2, 1]);
    const [x, , spec] = dataArrays(ppm, { spectrum });
    expect(x).toEqual([1, 2, 3, 4]);
    expect(spec).toEqual([40, 30, 20, 10]);
  });

  it("leaves an ascending ppm axis alone (pipeline NIfTI)", () => {
    const ppm = Float32Array.from([1, 2, 3, 4]);
    const [x, , spec] = dataArrays(ppm, { spectrum });
    expect(x).toEqual([1, 2, 3, 4]);
    expect(spec).toEqual([10, 20, 30, 40]);
  });

  it("yields ascending x either way, which is uPlot's requirement", () => {
    for (const ppm of [Float32Array.from([4, 3, 2, 1]), Float32Array.from([1, 2, 3, 4])]) {
      expect(ascending(dataArrays(ppm, { spectrum })[0])).toBe(true);
    }
  });

  it("keeps each sample paired with its own ppm", () => {
    // The peak at 2 ppm must stay at 2 ppm under either input order.
    const peak = Float32Array.from([0, 9, 0, 0]);
    const down = dataArrays(Float32Array.from([4, 2, 1, 0]), { spectrum: peak });
    const up = dataArrays(Float32Array.from([0, 1, 2, 4]), { spectrum: Float32Array.from([0, 0, 9, 0]) });
    expect(down[0][down[2].indexOf(9)]).toBe(2);
    expect(up[0][up[2].indexOf(9)]).toBe(2);
  });

  it("turns non-finite samples into gaps", () => {
    const withNaN = Float32Array.from([1, NaN, 3, NaN]);
    const [, , spec] = dataArrays(Float32Array.from([1, 2, 3, 4]), { spectrum: withNaN });
    expect(spec).toEqual([1, null, 3, null]);
  });

  it("emits all-null columns for absent traces, in buildOptions order", () => {
    const ppm = Float32Array.from([1, 2, 3, 4]);
    const cols = dataArrays(ppm, { fit: spectrum });
    expect(cols).toHaveLength(6);
    expect(cols[1]).toEqual([null, null, null, null]); // compare
    expect(cols[2]).toEqual([null, null, null, null]); // spectrum
    expect(cols[3]).toEqual([10, 20, 30, 40]); // fit
  });
});
