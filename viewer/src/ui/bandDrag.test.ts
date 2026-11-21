import { describe, it, expect } from "vitest";
import { dragBandPx } from "./bandDrag";

describe("dragBandPx", () => {
  it("moves one edge and keeps the other", () => {
    expect(dragBandPx([100, 200], "left", -30, 500)).toEqual([70, 200]);
    expect(dragBandPx([100, 200], "right", 40, 500)).toEqual([100, 240]);
  });

  it("swaps the edges when one is dragged past the other", () => {
    expect(dragBandPx([100, 200], "left", 150, 500)).toEqual([200, 250]);
  });

  it("keeps edges within the plot", () => {
    expect(dragBandPx([100, 200], "left", -500, 500)).toEqual([0, 200]);
    expect(dragBandPx([100, 200], "right", 900, 500)).toEqual([100, 500]);
  });

  it("moves the body whole and stops it at the plot's ends", () => {
    expect(dragBandPx([100, 200], "body", 50, 500)).toEqual([150, 250]);
    expect(dragBandPx([100, 200], "body", 400, 500)).toEqual([400, 500]);
    expect(dragBandPx([100, 200], "body", -400, 500)).toEqual([0, 100]);
  });

  it("moves a band past one end of the plot only back in, and one wider than the plot not at all", () => {
    expect(dragBandPx([-100, 300], "body", 50, 500)).toEqual([-50, 350]);
    expect(dragBandPx([-100, 300], "body", -50, 500)).toEqual([-100, 300]);
    expect(dragBandPx([-100, 600], "body", 10, 500)).toEqual([-100, 600]);
    expect(dragBandPx([-100, 600], "body", -10, 500)).toEqual([-100, 600]);
  });
});
