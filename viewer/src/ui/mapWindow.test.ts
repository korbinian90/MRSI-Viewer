import { describe, expect, it } from "vitest";
import { autoMapWindow, fixedMapWindow, ratioMetabolite } from "./mapWindow";

describe("ratioMetabolite", () => {
  it("reads the metabolite of DICOM and NIfTI ratio names", () => {
    expect(ratioMetabolite("tNAA/tCr_walrus")).toBe("tNAA");
    expect(ratioMetabolite("NAA_tCr_walrus")).toBe("NAA");
    expect(ratioMetabolite("csi_fid_SampleCrt_GABA+/tCr_L2_phive (DICOM)")).toBe("GABA+");
    expect(ratioMetabolite("NAA_walrus")).toBeNull();
    expect(ratioMetabolite("tCr_walrus")).toBeNull();
  });
});

describe("fixedMapWindow", () => {
  it("gives a ratio map its window in the units it is stored in", () => {
    // NAA/tCr top 2.9, so the expected median is 1.45.
    expect(fixedMapWindow("NAA/tCr_walrus", 140, 7)).toEqual([0, 290]);
    expect(fixedMapWindow("NAA_tCr_walrus", 1262, 3)).toEqual([0, 2900]);
    expect(fixedMapWindow("NAA_tCr", 1.3, null)).toEqual([0, 2.9]);
  });

  it("takes the format's units for a low ratio, the median's for another producer", () => {
    // NAA/tCr 0.4 throughout: 400 in NIfTI thousandths, 40 in DICOM percent.
    expect(fixedMapWindow("NAA_tCr_walrus", 400, 3, "nifti")).toEqual([0, 2900]);
    expect(fixedMapWindow("NAA/tCr_walrus", 40, 3, "dicom")).toEqual([0, 290]);
    // A DICOM map in thousandths sits ten times above percent.
    expect(fixedMapWindow("NAA/tCr_walrus", 1400, 3, "dicom")).toEqual([0, 2900]);
    expect(fixedMapWindow("NAA_tCr", 1.3, null, "minc")).toEqual([0, 2.9]);
  });

  it("gives the B0 map its window by field strength", () => {
    expect(fixedMapWindow("B0map_Hz", null, 2.89)).toEqual([-60, 60]);
    expect(fixedMapWindow("csi_B0map_Hz (DICOM)", null, 6.98)).toEqual([-80, 80]);
    expect(fixedMapWindow("B0map_Hz", null, 9.4)).toBeNull();
    expect(fixedMapWindow("B0map_Hz", null, null)).toBeNull();
  });

  it("has none for other maps or an empty ratio map", () => {
    expect(fixedMapWindow("NAA_walrus", 1000, 7)).toBeNull();
    expect(fixedMapWindow("Lac/tCr_walrus", 100, 7)).toBeNull();
    expect(fixedMapWindow("NAA/tCr_walrus", null, 7)).toBeNull();
  });
});

describe("autoMapWindow", () => {
  it("starts an uncertainty map at 0 and stops at three medians", () => {
    // NAA_sd: a high p98 from failed fits at the edge.
    expect(autoMapWindow("NAA_sd_walrus", [50, 4976], 72, 3)).toEqual([0, 216]);
    expect(autoMapWindow("NAA_crlb_walrus_phive", [2, 30], 15, 7)).toEqual([0, 30]);
  });

  it("prefers the fixed window, else keeps the robust range", () => {
    expect(autoMapWindow("NAA_tCr_walrus", [200, 2400], 1385, 3)).toEqual([0, 2900]);
    expect(autoMapWindow("NAA_walrus", [0.3, 224], 167, 3)).toEqual([0.3, 224]);
  });
});
