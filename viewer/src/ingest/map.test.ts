import { describe, it, expect } from "vitest";
import { favouriteColormaps, inferVariant, maskValue, suggestColormap, UNCERTAINTY_UNDEFINED } from "./map";
import { parseNifti1Header } from "./dmi";

/** An int16 NIfTI-1 volume as dcm2niix writes a scaled map. */
function int16Nifti(raw: number[], slope: number): ArrayBuffer {
  const buf = new ArrayBuffer(352 + raw.length * 2);
  const dv = new DataView(buf);
  dv.setInt32(0, 348, true);
  dv.setInt16(40, 3, true);
  dv.setInt16(42, raw.length, true);
  dv.setInt16(44, 1, true);
  dv.setInt16(46, 1, true);
  dv.setInt16(70, 4, true);
  dv.setInt16(72, 16, true);
  dv.setFloat32(108, 352, true);
  dv.setFloat32(112, slope, true);
  raw.forEach((v, i) => dv.setInt16(352 + i * 2, v, true));
  return buf;
}

describe("suggestColormap", () => {
  it("maps each variant to its palette", () => {
    expect(suggestColormap("crlb")).toBe("winter");
    expect(suggestColormap("tCr")).toBe("viridis");
    expect(suggestColormap("walinet")).toBe("warm");
    expect(suggestColormap("L2")).toBe("warm");
    expect(suggestColormap("raw")).toBe("warm");
  });
});

describe("inferVariant", () => {
  it("reads the quantity marker ahead of the suppression and fitter tokens", () => {
    expect(inferVariant("NAA_crlb_walinet")).toBe("crlb");
    expect(inferVariant("NAA_crlb_walinet_phive")).toBe("crlb");
    expect(inferVariant("NAA_sd_walinet_spreg")).toBe("sd");
    expect(inferVariant("tNAA_sd")).toBe("sd");
    expect(inferVariant("NAA/tCr_walinet_phive")).toBe("tCr");
    expect(inferVariant("NAA_walinet_spreg")).toBe("walinet");
    expect(inferVariant("GSH")).toBe("raw");
  });

  it("gives an SD map the uncertainty palette", () => {
    expect(suggestColormap("sd")).toBe("winter");
  });
});

describe("maskValue", () => {
  // 16383 * 0.610328 is the pipeline's 9999 after 16-bit scaling.
  const SLOPE = 0.610328;

  it("turns the undefined marker into NaN and keeps the other voxels scaled", () => {
    const out = maskValue(int16Nifti([0, 100, 16383, 200], SLOPE), UNCERTAINTY_UNDEFINED)!;
    const h = parseNifti1Header(out);
    expect(h.datatype).toBe(16);
    const v = new Float32Array(out, 352, 4);
    expect(v[0]).toBe(0);
    expect(v[1]).toBeCloseTo(100 * SLOPE, 3);
    expect(v[2]).toBeNaN();
    expect(v[3]).toBeCloseTo(200 * SLOPE, 3);
    expect(new DataView(out).getFloat32(112, true)).toBe(1);
  });

  it("recognises the marker when scaling reads it back above 9999", () => {
    // Stored 14894 at slope 0.671361 is 9999.25.
    const out = maskValue(int16Nifti([14894, 10], 0.671361), UNCERTAINTY_UNDEFINED)!;
    expect(new Float32Array(out, 352, 2)[0]).toBeNaN();
  });

  it("leaves a map without the marker alone", () => {
    expect(maskValue(int16Nifti([0, 100, 9872], SLOPE), UNCERTAINTY_UNDEFINED)).toBeNull();
  });
});

describe("favouriteColormaps", () => {
  it("keeps favourite order and NiiVue's own spelling", () => {
    expect(favouriteColormaps(["Turbo", "gray", "JET", "actc", "hot"])).toEqual([
      "actc",
      "JET",
      "Turbo",
    ]);
  });

  it("drops favourites the build does not provide", () => {
    expect(favouriteColormaps(["gray", "hot"])).toEqual([]);
  });
});
