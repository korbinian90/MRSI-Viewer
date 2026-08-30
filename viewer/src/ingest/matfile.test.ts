// @vitest-environment node
import { describe, it, expect } from "vitest";
import { readMatFile, matScalar, matPath } from "./matfile";
import { writeMatFile, writeCompressedMatFile } from "./matfileFixture";

/** A Part1 Parameters.mat, cut down to the fields the viewer reads plus enough
 *  neighbours to prove the reader steps over what it does not understand. */
const PARAMETERS = {
  Par: {
    Flags: { mask_flag: 1, T1w_flag: 1 },
    Settings: {
      mask_method: "bet,-f 0.65 -g 0.1",
      InterpolateCSIResolution: [16, 16, 5],
    },
    CSI: {
      Dwelltimes: 360000,
      LarmorFreq: 297221816,
      nFreqEnc: 16,
      nPhasEnc: 16,
      nPartEnc: 5,
      FoV_Phase: 220,
      FoV_Read: 220,
      FoV_Partition: 120,
      StepSlice: 24,
      Nucleus: '"1H"',
      PatName: "NoName",
    },
  },
};

describe("readMatFile", () => {
  it("reads nested structs, numbers and char arrays", async () => {
    const vars = await readMatFile(new Blob([writeMatFile(PARAMETERS)]));
    expect([...vars.keys()]).toEqual(["Par"]);
    expect(matScalar(vars, "Par.CSI.nFreqEnc")).toBe(16);
    expect(matScalar(vars, "Par.CSI.nPartEnc")).toBe(5);
    expect(matScalar(vars, "Par.CSI.FoV_Partition")).toBe(120);
    expect(matScalar(vars, "Par.Flags.mask_flag")).toBe(1);
    expect(matPath(vars, "Par.CSI.PatName")).toEqual({
      kind: "char",
      dims: [1, 6],
      value: "NoName",
    });
  });

  it("reads the same file compressed, as MATLAB writes it", async () => {
    const vars = await readMatFile(new Blob([await writeCompressedMatFile(PARAMETERS)]));
    expect(matScalar(vars, "Par.CSI.nFreqEnc")).toBe(16);
    expect(matScalar(vars, "Par.CSI.FoV_Read")).toBe(220);
    expect(matScalar(vars, "Par.CSI.LarmorFreq")).toBe(297221816);
  });

  it("keeps a non-scalar field non-scalar", async () => {
    const vars = await readMatFile(new Blob([writeMatFile(PARAMETERS)]));
    // A 1x3 is not a scalar: returning its first element would silently answer
    // a different question than the caller asked.
    expect(matScalar(vars, "Par.Settings.InterpolateCSIResolution")).toBeNull();
    expect(matPath(vars, "Par.Settings.InterpolateCSIResolution")).toMatchObject({
      kind: "numeric",
      dims: [1, 3],
    });
  });

  it("returns null for a path that is absent or not a number", async () => {
    const vars = await readMatFile(new Blob([writeMatFile(PARAMETERS)]));
    expect(matScalar(vars, "Par.CSI.nope")).toBeNull();
    expect(matScalar(vars, "Nope.CSI.nFreqEnc")).toBeNull();
    expect(matScalar(vars, "Par.CSI.PatName")).toBeNull();
    // Walking through a leaf rather than a struct is not an error either.
    expect(matScalar(vars, "Par.CSI.nFreqEnc.deeper")).toBeNull();
  });

  it("refuses a level 7.3 file rather than reading it as level 5", async () => {
    const bytes = writeMatFile({ x: 1 });
    new DataView(bytes.buffer).setUint16(124, 0x0200, true);
    await expect(readMatFile(new Blob([bytes]))).rejects.toThrow(/version 0x0200/);
  });

  it("refuses bytes with no endian indicator", async () => {
    const bytes = writeMatFile({ x: 1 });
    bytes[126] = 0;
    bytes[127] = 0;
    await expect(readMatFile(new Blob([bytes]))).rejects.toThrow(/endian indicator/);
  });
});
