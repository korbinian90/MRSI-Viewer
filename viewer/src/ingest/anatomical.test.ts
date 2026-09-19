import { describe, expect, it } from "vitest";
import { complexToMagnitude, isAllZeroNifti } from "./anatomical";
import { parseNifti1Header } from "./dmi";

/** A complex64 NIfTI-1 volume of the given (re, im) pairs, with scaling and window set. */
function complexNifti(pairs: [number, number][], little = true): ArrayBuffer {
  const buf = new ArrayBuffer(352 + pairs.length * 8);
  const dv = new DataView(buf);
  dv.setInt32(0, 348, little);
  [3, pairs.length, 1, 1].forEach((v, i) => dv.setInt16(40 + 2 * i, v, little));
  dv.setInt16(70, 32, little);
  dv.setInt16(72, 64, little);
  dv.setFloat32(108, 352, little);
  dv.setFloat32(112, 0.5, little);
  dv.setFloat32(116, 3, little);
  dv.setFloat32(124, -7, little);
  dv.setFloat32(128, 7, little);
  pairs.forEach(([re, im], i) => {
    dv.setFloat32(352 + 8 * i, re, little);
    dv.setFloat32(352 + 8 * i + 4, im, little);
  });
  return buf;
}

describe("complexToMagnitude", () => {
  it.each([true, false])("writes the float32 magnitude with neutral scaling (little endian %s)", (little) => {
    const out = complexToMagnitude(complexNifti([[3, 4], [-6, 8], [0, 0]], little))!;
    const h = parseNifti1Header(out);
    expect([h.datatype, h.bitpix, h.voxOffset, h.little]).toEqual([16, 32, 352, little]);
    const dv = new DataView(out);
    expect([0, 1, 2].map((i) => dv.getFloat32(352 + 4 * i, little))).toEqual([5, 10, 0]);
    expect([112, 116, 124, 128].map((o) => dv.getFloat32(o, little))).toEqual([1, 0, 0, 0]);
  });

  it("leaves other datatypes alone", () => {
    const buf = complexNifti([[1, 1]]);
    new DataView(buf).setInt16(70, 16, true);
    expect(complexToMagnitude(buf)).toBeNull();
  });
});

describe("isAllZeroNifti", () => {
  const float32 = (values: number[]) => {
    const buf = new ArrayBuffer(352 + values.length * 4);
    const dv = new DataView(buf);
    dv.setInt32(0, 348, true);
    [3, values.length, 1, 1].forEach((v, i) => dv.setInt16(40 + 2 * i, v, true));
    dv.setInt16(70, 16, true);
    dv.setFloat32(108, 352, true);
    values.forEach((v, i) => dv.setFloat32(352 + 4 * i, v, true));
    return new File([buf], "x.nii");
  };
  it("tells an empty volume from one with data", async () => {
    expect(await isAllZeroNifti(float32([0, 0, 0]))).toBe(true);
    expect(await isAllZeroNifti(float32([0, 2, 0]))).toBe(false);
  });
  it("does not read files above the size bound", async () => {
    expect(await isAllZeroNifti(float32([0, 0, 0]), 10)).toBe(false);
  });
});
