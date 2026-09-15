import { describe, it, expect } from "vitest";
import { applyBound, parseBound } from "./rangeInput";

describe("parseBound", () => {
  it("reads plain, negative, decimal-comma and exponent numbers", () => {
    expect(parseBound("94.5")).toBe(94.5);
    expect(parseBound(" -317 ")).toBe(-317);
    expect(parseBound("0,25")).toBe(0.25);
    expect(parseBound("1e3")).toBe(1000);
  });

  it("rejects what is not a number", () => {
    expect(parseBound("")).toBeNull();
    expect(parseBound("abc")).toBeNull();
    expect(parseBound("1..2")).toBeNull();
  });
});

describe("applyBound", () => {
  it("moves only the typed bound", () => {
    expect(applyBound("lo", 10, 0, 100)).toEqual([10, 100]);
    expect(applyBound("hi", 50, 0, 100)).toEqual([0, 50]);
  });

  it("stops a bound at the other one", () => {
    expect(applyBound("lo", 150, 0, 100)).toEqual([100, 100]);
    expect(applyBound("hi", -5, 0, 100)).toEqual([0, 0]);
  });

  it("allows a window wider than the data", () => {
    expect(applyBound("hi", 5000, 0, 100)).toEqual([0, 5000]);
    expect(applyBound("lo", -20, 0, 100)).toEqual([-20, 100]);
  });
});
