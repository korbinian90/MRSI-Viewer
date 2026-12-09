import { describe, expect, it } from "vitest";
import { drawnAffine, NIFTI_FLOAT32, NIFTI_HEADER_BYTES, parseNifti1Header, writeNiftiHeader } from "../ingest/nifti";
import { spectralExportName, spectralNifti } from "./spectralExport";

const AFFINE = new Float64Array([0, -2, 0, 10, 3, 0, 0, -20, 0, 0, 4, 30, 0, 0, 0, 1]);

/** A float32 NIfTI of `dims`, voxel i of volume k holding 100 k + i. */
function niftiFile(dims: number[]): File {
  const n = dims.reduce((a, b) => a * b, 1);
  const buf = new ArrayBuffer(NIFTI_HEADER_BYTES + n * 4);
  writeNiftiHeader(new DataView(buf), dims, AFFINE, NIFTI_FLOAT32);
  const per = dims[0] * dims[1] * dims[2];
  new Float32Array(buf, NIFTI_HEADER_BYTES, n).set(
    Array.from({ length: n }, (_, j) => 100 * Math.floor(j / per) + (j % per)),
  );
  return new File([buf], "spectral.nii");
}

const descrip = (buf: ArrayBuffer) => new TextDecoder().decode(new Uint8Array(buf, 148, 80)).replace(/\0+$/, "");

describe("spectralNifti", () => {
  it("writes the frame on screen as a 3D image on the spectral grid", async () => {
    const out = await spectralNifti(niftiFile([2, 3, 2, 4]), 2, "Spectra at 2.010 ppm");
    const h = parseNifti1Header(out);
    expect(h.dims.slice(0, 5)).toEqual([3, 2, 3, 2, 1]);
    expect(Array.from(drawnAffine(out))).toEqual(Array.from(AFFINE));
    expect(Array.from(new Float32Array(out, h.voxOffset, 12))).toEqual(Array.from({ length: 12 }, (_, i) => 200 + i));
    expect(descrip(out)).toBe("Spectra at 2.010 ppm");
  });

  it("keeps a band image as it is, with the description", async () => {
    const out = await spectralNifti(niftiFile([2, 2, 1]), null, "NAA band");
    expect(parseNifti1Header(out).dims.slice(0, 4)).toEqual([3, 2, 2, 1]);
    expect(Array.from(new Float32Array(out, NIFTI_HEADER_BYTES, 4))).toEqual([0, 1, 2, 3]);
    expect(descrip(out)).toBe("NAA band");
  });

  it("cuts the description to the header field and refuses a frame outside the file", async () => {
    const out = await spectralNifti(niftiFile([1, 1, 1, 2]), 1, "x".repeat(100) + "é");
    expect(descrip(out)).toBe("x".repeat(79));
    await expect(spectralNifti(niftiFile([1, 1, 1, 2]), 2, "")).rejects.toThrow("frame 2 of 2");
  });
});

describe("spectralExportName", () => {
  it("keeps the label readable in a file name", () => {
    expect(spectralExportName("Spectra_walrus (magnitude) 3.030 ppm")).toBe("Spectra_walrus_magnitude_3.030_ppm.nii");
    expect(spectralExportName("Spectra 2.90 to 3.10 ppm area (log)")).toBe("Spectra_2.90_to_3.10_ppm_area_log.nii");
    expect(spectralExportName("()")).toBe("spectral_image.nii");
  });
});
