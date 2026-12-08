import { describe, it, expect, vi } from "vitest";
import { favouriteColormaps, inferVariant, loadMap, maskUndefined, resolveColormap, selectedMapValue } from "./map";
import { float32NiftiFile, parseNifti1Header, readNiftiBuffer, scalarValues, voxelCount } from "./nifti";
// A synthetic MINC 2 file (see fixtures/minc/README.md).
import floatSlices from "./fixtures/minc/float_slices.mnc?inline";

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

describe("resolveColormap", () => {
  it("returns NiiVue's own spelling", () => {
    expect(resolveColormap("actc", ["gray", "Actc", "Hsv"])).toBe("Actc");
    expect(resolveColormap("actc", ["gray"])).toBe("actc");
  });
});

describe("inferVariant", () => {
  // Current builds write _walrus; builds before the rename wrote _walinet.
  it.each(["walrus", "walinet"])("reads the quantity marker ahead of the _%s and fitter tokens", (w) => {
    expect(inferVariant(`NAA_crlb_${w}`)).toBe("crlb");
    expect(inferVariant(`NAA_crlb_${w}_phive`)).toBe("crlb");
    expect(inferVariant(`NAA_sd_${w}_spreg`)).toBe("sd");
    expect(inferVariant("tNAA_sd")).toBe("sd");
    expect(inferVariant(`NAA/tCr_${w}_phive`)).toBe("tCr");
    expect(inferVariant(`proto_tCho/tNAA_${w}_phive`)).toBe("tNAA");
    expect(inferVariant(`tCho_tNAA_${w}`)).toBe("tNAA");
    expect(inferVariant(`proto_tNAA_${w}`)).toBe("walrus");
    expect(inferVariant(`NAA_${w}_spreg`)).toBe("walrus");
    expect(inferVariant("NAA_L2")).toBe("L2");
    expect(inferVariant("GSH")).toBe("raw");
  });

  it("reads a DICOM series listed beside its NIfTI like the NIfTI", () => {
    expect(inferVariant("NAA_crlb (DICOM)")).toBe("crlb");
    expect(inferVariant("NAA_sd_walrus_spreg (DICOM)")).toBe("sd");
    expect(inferVariant("NAA_walrus_phive (DICOM)")).toBe("walrus");
    expect(inferVariant("tCho/tNAA (DICOM)")).toBe("tNAA");
  });
});

describe("maskUndefined", () => {
  // 16383 * 0.610328 is the pipeline's 9999 after 16-bit scaling.
  const SLOPE = 0.610328;

  it("turns the undefined marker into NaN and keeps the other voxels scaled", () => {
    const out = maskUndefined(int16Nifti([0, 100, 16383, 200], SLOPE), false)!;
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
    const out = maskUndefined(int16Nifti([14894, 10], 0.671361), false)!;
    expect(new Float32Array(out, 352, 2)[0]).toBeNaN();
  });

  it("leaves a map without the marker alone", () => {
    expect(maskUndefined(int16Nifti([0, 100, 9872], SLOPE), true)).toBeNull();
  });

  it("masks the percent marker of a PHIVE CRLB map", () => {
    // Stored 14894 at slope 0.0671361 is 999.93; 300 is 20.1 %.
    const out = maskUndefined(int16Nifti([14894, 300, 0], 0.0671361), true)!;
    const v = new Float32Array(out, 352, 3);
    expect(v[0]).toBeNaN();
    expect(v[1]).toBeCloseTo(300 * 0.0671361, 3);
    expect(v[2]).toBe(0);
  });

  it("masks LCModel's 999 %SD", () => {
    const out = maskUndefined(int16Nifti([999, 640, 12], 1), true)!;
    expect(Array.from(new Float32Array(out, 352, 3)).map(Number.isNaN)).toEqual([true, false, false]);
  });

  it("keeps a map in absolute units that only passes 999 on its way up", () => {
    expect(maskUndefined(int16Nifti([999, 4000, 12], 1), true)).toBeNull();
  });

  it("keeps a NIfTI map in thousandths whose maximum is 1000", () => {
    expect(maskUndefined(int16Nifti([0, 72, 640, 1000], 1), false)).toBeNull();
  });
});

describe("favouriteColormaps", () => {
  it("keeps favourite order and NiiVue's own spelling", () => {
    expect(favouriteColormaps(["Turbo", "gray", "JET", "actc", "hot"])).toEqual(["actc", "JET", "Turbo"]);
  });

  it("drops favourites the build does not provide", () => {
    expect(favouriteColormaps(["gray", "hot"])).toEqual([]);
  });
});

describe("selectedMapValue", () => {
  it("shows a value only for the map it was read from", () => {
    const reading = { map: "NAA_walrus", value: 4.2 };
    expect(selectedMapValue(reading, "NAA_walrus")).toBe(4.2);
    expect(selectedMapValue(reading, "Glu_walrus")).toBeNull();
    expect(selectedMapValue({ map: "NAA_sd_walrus", value: NaN }, "NAA_sd_walrus")).toBeNaN();
  });

  it("shows nothing without a selection or a map on screen", () => {
    expect(selectedMapValue({ map: "NAA_walrus", value: 4.2 }, null)).toBeNull();
    expect(selectedMapValue({ map: null, value: 4.2 }, null)).toBeNull();
    expect(selectedMapValue({ map: null, value: null }, "NAA_walrus")).toBeNull();
    expect(selectedMapValue(null, "NAA_walrus")).toBeNull();
  });
});

describe("loadMap (NIfTI uncertainty)", () => {
  const IDENTITY = new Float64Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  const values = async (m: { niftiFile: File }) => {
    const buf = await readNiftiBuffer(m.niftiFile);
    const h = parseNifti1Header(buf);
    return Array.from(scalarValues(buf, h, voxelCount(h))!);
  };
  const file = () => float32NiftiFile(Float32Array.from([4, 999, 12]), [3, 1, 1], IDENTITY, "NAA_sd_map");

  it("masks LCModel's percent marker in a map stored in percent, as a Part1 run's", async () => {
    expect(await values(await loadMap([file()], "NAA_sd_walrus", null, undefined, true))).toEqual([4, NaN, 12]);
  });

  it("keeps 999 in a NIfTI map of thousandths, whose marker is 9999", async () => {
    expect(await values(await loadMap([file()], "NAA_sd_walrus"))).toEqual([4, 999, 12]);
  });
});

describe("loadMap (MINC)", () => {
  const bytes = Uint8Array.from(atob(floatSlices.split(",")[1]), (c) => c.charCodeAt(0));

  it("converts a MINC 2 map to NIfTI, voxels and geometry as stored", async () => {
    const map = await loadMap([new File([bytes], "NAA_amp_map.mnc")], "NAA");
    expect(map.niftiFile.name).toBe("NAA_amp_map.nii");
    expect(map.source).toBe("minc");
    const buf = await map.niftiFile.arrayBuffer();
    const h = parseNifti1Header(buf);
    expect(h.dims.slice(1, 4)).toEqual([3, 2, 4]);
    expect(h.datatype).toBe(16);
    const data = new Float32Array(buf, h.voxOffset, 24);
    for (let z = 0; z < 4; z++)
      for (let y = 0; y < 2; y++)
        for (let x = 0; x < 3; x++) expect(data[(z * 2 + y) * 3 + x]).toBe(2 * (0.25 * (x + 10 * y + 100 * z) - 5));
    const c = Math.cos((20 * Math.PI) / 180);
    const s = Math.sin((20 * Math.PI) / 180);
    const want = [1.25, 0, 0, -20, 0, 2 * c, 2.5 * s, 15 * c - 40 * s, 0, 2 * s, -2.5 * c, 15 * s + 40 * c];
    want.forEach((v, i) => expect(h.affine[i]).toBeCloseTo(v, 4));
  });

  it("names a MINC map it does not read in the default build", async () => {
    vi.stubGlobal("__MINC__", false);
    try {
      await expect(loadMap([new File([bytes], "NAA_amp_map.mnc")], "NAA")).rejects.toThrow(
        "NAA_amp_map.mnc: MINC files are not supported",
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
