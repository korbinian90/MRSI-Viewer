import { describe, expect, it } from "vitest";
import { autoMapWindow, fixedMapWindow, RATIO_WINDOW_TOP, ratioMetabolite } from "./mapWindow";

describe("ratioMetabolite", () => {
  it("reads the metabolite of DICOM and NIfTI ratio names", () => {
    expect(ratioMetabolite("tNAA/tCr_walrus")).toBe("tNAA");
    expect(ratioMetabolite("NAA_tCr_walrus")).toBe("NAA");
    expect(ratioMetabolite("csi_fid_SampleCrt_GABA+/tCr_L2_phive (DICOM)")).toBe("GABA+");
    expect(ratioMetabolite("NAA_walrus")).toBeNull();
    expect(ratioMetabolite("tCr_walrus")).toBeNull();
    expect(ratioMetabolite("tCho/tNAA_walrus")).toBeNull();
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
    expect(fixedMapWindow("NAA_tCr", 1.3, null)).toEqual([0, 2.9]);
  });

  it("opens tCho/tNAA on 0 to 1 at every field strength, whatever its name carries", () => {
    for (const suffix of ["", "_walrus", "_L2", "_walrus_phive", "_walrus_spreg", "_spreg", "_walrus_phive (DICOM)"]) {
      for (const prefix of ["", "csi_fid_proto_"]) {
        for (const fieldT of [null, 2.89, 6.98]) {
          expect(fixedMapWindow(`${prefix}tCho/tNAA${suffix}`, 19, fieldT, "dicom")).toEqual([0, 100]);
          expect(fixedMapWindow(`${prefix}tCho_tNAA${suffix}`, 190, fieldT, "nifti")).toEqual([0, 1000]);
        }
      }
    }
    expect(fixedMapWindow("tCho_tNAA", 0.19, 3)).toEqual([0, 1]);
  });

  it("checks the units of tCho/tNAA against its own expected median, not half the window", () => {
    // 0.05 and 0.09 lie more than five times below half the window.
    for (const ratio of [0.05, 0.09, 0.19, 0.5, 0.9]) {
      expect(fixedMapWindow("tCho/tNAA_walrus", ratio * 100, 3, "dicom")).toEqual([0, 100]);
      expect(fixedMapWindow("tCho_tNAA_walrus", ratio * 1000, 3, "nifti")).toEqual([0, 1000]);
    }
    // Units other than the format's. Half the window would miss the first.
    expect(fixedMapWindow("tCho/tNAA_walrus", 190, 3, "dicom")).toEqual([0, 1000]);
    expect(fixedMapWindow("tCho_tNAA_walrus", 19, 3, "nifti")).toEqual([0, 100]);
    expect(fixedMapWindow("tCho_tNAA_walrus", 0.19, 3, "nifti")).toEqual([0, 1]);
  });

  it("keeps the X/tCr windows and their unit check at half the window", () => {
    for (const [met, top] of Object.entries(RATIO_WINDOW_TOP)) {
      const median = top / 2;
      for (const far of [1 / 4.9, 1, 4.9]) {
        expect(fixedMapWindow(`${met}/tCr_walrus`, median * 100 * far, 3, "dicom")).toEqual([0, top * 100]);
        expect(fixedMapWindow(`${met}_tCr_walrus`, median * 1000 * far, 7, "nifti")).toEqual([0, top * 1000]);
      }
      expect(fixedMapWindow(`${met}/tCr_walrus`, median * 1000, 3, "dicom")).toEqual([0, top * 1000]);
    }
  });

  it("gives the uncertainty of a ratio map the uncertainty window, not the ratio's", () => {
    expect(autoMapWindow("tCho_tNAA_crlb_walrus", [0, 10000], 50, 3, "nifti")).toEqual([0, 150]);
    expect(autoMapWindow("NAA_tCr_sd_walrus", [0, 10000], 50, 3, "nifti")).toEqual([0, 150]);
  });

  it("has no tCho/tNAA window for the amplitudes or another ratio to tNAA", () => {
    for (const name of ["tCho_walrus", "tNAA_walrus", "proto_tNAA", "Glx_tNAA", "Cho/NAA"]) {
      expect(fixedMapWindow(name, 190, 3, "nifti")).toBeNull();
    }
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
  it("opens a concentration map at its robust range", () => {
    expect(autoMapWindow("NAA_mM_walrus_spreg", [6, 14], 10, 7, "nifti")).toEqual([6, 14]);
    expect(autoMapWindow("NAA_iu_walrus_spreg", [6, 14], 10, 7, "nifti")).toEqual([6, 14]);
  });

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
