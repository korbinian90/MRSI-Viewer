import { describe, expect, it } from "vitest";
import { nextWindow } from "./overlayWindow";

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
