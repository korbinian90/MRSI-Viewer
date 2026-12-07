import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { complexToMagnitude, isAllZeroNifti, loadAnatomical } from "./anatomical";
import { parseNifti1Header } from "./nifti";
import floatSlices from "./fixtures/minc/float_slices.mnc?inline";
import { loadMap } from "./map";

// The converter needs a Worker; the stand-in names its output after its input count.
vi.mock("./dcm2niix_custom", () => ({
  runDcm2niix: async (files: File[]) => [new File([], `${files.length}-converted.nii`)],
}));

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
    const out = complexToMagnitude(
      complexNifti(
        [
          [3, 4],
          [-6, 8],
          [0, 0],
        ],
        little,
      ),
    )!;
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
  it("reads gzipped volumes", async () => {
    const gz = async (f: File) =>
      new File([await new Response(f.stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer()], "x.nii.gz");
    expect(await isAllZeroNifti(await gz(float32([0, 0, 0])))).toBe(true);
    expect(await isAllZeroNifti(await gz(float32([0, 0, 1])))).toBe(false);
  });
});

describe("loadAnatomical", () => {
  it("hands a NIfTI it cannot parse, such as NIfTI-2, to NiiVue unchanged", async () => {
    const buf = new ArrayBuffer(560);
    new DataView(buf).setInt32(0, 540, true);
    const f = new File([buf], "t1.nii");
    expect((await loadAnatomical([f], "t1")).niftiFile).toBe(f);
  });
});

describe("loadAnatomical (MINC)", () => {
  const fixture = Uint8Array.from(atob(floatSlices.split(",")[1]), (c) => c.charCodeAt(0));
  const mnc = (bytes = fixture) => new File([bytes], "NAA_amp_map.mnc");

  it("converts a MINC base image to the volume loadMap makes of it", async () => {
    const base = await loadAnatomical([mnc()], "NAA");
    expect(base.niftiFile.name).toBe("NAA_amp_map.nii");
    const buf = await base.niftiFile.arrayBuffer();
    expect(parseNifti1Header(buf).dims.slice(1, 4)).toEqual([3, 2, 4]);
    const map = await loadMap([mnc()], "NAA");
    expect(new Uint8Array(buf)).toEqual(new Uint8Array(await map.niftiFile.arrayBuffer()));
  });

  it("takes the NIfTI copy when the series holds both", async () => {
    const nii = new File([new ArrayBuffer(352)], "NAA_amp_map.nii");
    expect((await loadAnatomical([mnc(), nii], "NAA")).niftiFile).toBe(nii);
  });

  it("converts the DICOM series beside a MINC file it cannot read", async () => {
    const dicom = new File([new Uint8Array(4)], "IM0001.dcm");
    const base = await loadAnatomical([mnc(fixture.slice(0, 1000)), dicom], "NAA");
    expect(base.niftiFile.name).toBe("1-converted.nii");
  });

  it("marks a converted DICOM series unconfirmed without a spectra grid to check it against", async () => {
    const dicom = new File([new Uint8Array(4)], "IM0001.dcm");
    expect((await loadMap([dicom], "NAA")).geometry).toBe("unconfirmed");
    expect((await loadAnatomical([dicom], "NAA", [0, 0, 0])).geometry).toBeUndefined();
  });

  it("names a MINC file it cannot read", async () => {
    await expect(loadAnatomical([mnc(fixture.slice(0, 1000))], "NAA")).rejects.toThrow(
      "NAA_amp_map.mnc is not a readable MINC file",
    );
  });

  describe("in the default build, without the MINC loader", () => {
    beforeEach(() => vi.stubGlobal("__MINC__", false));
    afterEach(() => vi.unstubAllGlobals());

    it("converts the DICOM series beside a MINC file", async () => {
      const dicom = new File([new Uint8Array(4)], "IM0001.dcm");
      const base = await loadAnatomical([mnc(), dicom], "NAA");
      expect(base.niftiFile.name).toBe("1-converted.nii");
    });

    it("names a MINC file it does not read", async () => {
      await expect(loadAnatomical([mnc()], "NAA")).rejects.toThrow("NAA_amp_map.mnc: MINC files are not supported");
    });
  });
});
