import { describe, expect, it } from "vitest";
import { frameStats, nextWindow } from "./overlayWindow";

const robustRange = (...a: Parameters<typeof frameStats>) => frameStats(...a).robust;

describe("nextWindow", () => {
  it("starts from the robust range when automatic", () => {
    expect(nextWindow([0, 10], [1, 8], null)).toEqual({ range: [0, 10], window: [1, 8] });
  });

  it("keeps the window and widens the range to hold it", () => {
    expect(nextWindow([0, 10], [1, 8], [-2, 4])).toEqual({ range: [-2, 10], window: [-2, 4] });
    expect(nextWindow([0, 1], [0.1, 0.9], [2, 50])).toEqual({ range: [0, 50], window: [2, 50] });
  });

  it("falls back to automatic for an empty kept window", () => {
    expect(nextWindow([0, 10], [1, 8], [3, 3])).toEqual({ range: [0, 10], window: [1, 8] });
  });
});

describe("frameStats robust range", () => {
  it("ignores a few huge values that would swallow a histogram", () => {
    const img = new Float32Array(1000);
    for (let i = 0; i < 1000; i++) img[i] = 1000 + i;
    for (let i = 0; i < 10; i++) img[i] = 7.4e9;
    const [lo, hi] = robustRange(img, 0, img.length)!;
    expect(lo).toBeGreaterThan(1000);
    expect(hi).toBeLessThan(2000);
  });

  it("skips zeros and NaN, reads one frame and applies the scaling", () => {
    const img = new Float32Array([5, 5, 0, NaN, 1, 2, 3, 4]);
    expect(robustRange(img, 2, 8, 2, 1)).toEqual([3, 7]);
  });

  it("is null for a flat or empty frame", () => {
    expect(robustRange(new Float32Array([0, 0, 3, 3]), 0, 4)).toBeNull();
    expect(robustRange(new Float32Array([0, NaN]), 0, 2)).toBeNull();
  });
});

describe("frameStats", () => {
  it("reports the median of the non-zero voxels", () => {
    expect(frameStats(new Float32Array([0, 0, 0, 1, 2, 30]), 0, 6).median).toBe(2);
    expect(frameStats(new Float32Array([0, NaN]), 0, 2)).toEqual({ robust: null, median: null });
  });
});
