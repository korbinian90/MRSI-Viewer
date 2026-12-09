import { describe, expect, it } from "vitest";
import {
  concentrationLabel,
  concentrationProvenance,
  concentrationUnit,
  isWaterScalingPath,
  parseWaterScaling,
  stripConcentrationLabel,
} from "./waterScaling";

describe("concentrationUnit", () => {
  it("reads the unit from the file suffix and from the series name", () => {
    expect(concentrationUnit("NAA_iu_map")?.unit).toBe("i.u.");
    expect(concentrationUnit("NAA_mM_map")?.unit).toBe("mmol/kg");
    expect(concentrationUnit("NAA_iu_walrus_spreg")?.kind).toBe("iu");
    expect(concentrationUnit("Glu_mM_L2_phive")?.kind).toBe("mM");
    expect(concentrationUnit("tCho_mM")?.kind).toBe("mM");
  });

  it("never says mM, which reads as mmol/L", () => {
    const c = concentrationUnit("NAA_mM_walrus")!;
    expect([c.unit, c.quantity, c.method].join(" ")).not.toMatch(/\bmM\b|mmol\/L/);
  });

  it("leaves every other map alone, the water reference's included", () => {
    for (const name of [
      "NAA",
      "NAA_walrus_spreg",
      "NAA_sd_walrus",
      "NAA_tCr",
      "Water_amp_map",
      "Water_fwhm_Hz_map",
      "GM_fraction_map",
      "B1_relative_map",
      "molal_valid_map",
      "molal_factor_tNAA_map",
      "iu",
      "mM_map",
    ]) {
      expect(concentrationUnit(name), name).toBeNull();
    }
    expect(concentrationUnit(null)).toBeNull();
    // Only the token right after the metabolite, at the end of the name.
    for (const name of ["csi_50_mM_B0map_Hz", "scale_mM_valid_map", "water_iu_factor_map", "NAA_mM_sd_walrus"]) {
      expect(concentrationUnit(name), name).toBeNull();
    }
    expect(concentrationUnit("csi_50_mM_NAA_crlb_walrus")).toBeNull();
    expect(concentrationUnit("NAA_mM_walrus_spreg (DICOM)")?.kind).toBe("mM");
  });
});

describe("concentration labels", () => {
  it("spells the unit out and strips it again", () => {
    expect(concentrationLabel("NAA_mM")).toBe("NAA (mmol/kg)");
    expect(concentrationLabel("NAA_iu")).toBe("NAA (i.u.)");
    expect(concentrationLabel("NAA_CRLB")).toBe("NAA_CRLB");
    expect(concentrationLabel("NAA_mM_map")).toBe("NAA (mmol/kg)");
    expect(concentrationLabel("scale_mM_valid_map")).toBe("scale_mM_valid_map");
    expect(stripConcentrationLabel("NAA (mmol/kg)")).toBe("NAA");
    expect(stripConcentrationLabel("NAA (i.u.)")).toBe("NAA");
  });
});

describe("water_scaling.json", () => {
  it("is found only as a run's maps/WaterReference/water_scaling.json", () => {
    expect(isWaterScalingPath("sub/run/maps/WaterReference/water_scaling.json")).toBe(true);
    expect(isWaterScalingPath("maps/WaterReference/water_scaling.json")).toBe(true);
    expect(isWaterScalingPath("sub/run/water_scaling.json")).toBe(false);
    expect(isWaterScalingPath("sub/run/maps/WaterReference/meta.json")).toBe(false);
  });

  it("parses the units and the correction", () => {
    const s = parseWaterScaling({
      unit: "institutional units",
      correction: { unit: "mmol/kg tissue water (molal)", method: "synthetic method", formula: "c = f * S" },
    });
    expect(s).toEqual({
      unit: "institutional units",
      correctionUnit: "mmol/kg tissue water (molal)",
      method: "synthetic method",
      formula: "c = f * S",
    });
  });

  it("leaves out missing or malformed fields", () => {
    expect(parseWaterScaling(null)).toBeNull();
    expect(parseWaterScaling([1, 2])).toBeNull();
    expect(parseWaterScaling("text")).toBeNull();
    expect(parseWaterScaling({})).toEqual({ unit: null, correctionUnit: null, method: null, formula: null });
    expect(parseWaterScaling({ unit: 3, correction: "none" })).toEqual({
      unit: null,
      correctionUnit: null,
      method: null,
      formula: null,
    });
    expect(parseWaterScaling({ correction: { method: "  ", formula: ["x"] } })?.method).toBeNull();
  });
});

describe("concentrationProvenance", () => {
  const scaling = parseWaterScaling({
    unit: "i.u. definition",
    correction: { unit: "molal unit", method: "recorded method", formula: "c = f * S" },
  });

  it("takes the run's record", () => {
    expect(concentrationProvenance("NAA_mM_walrus", scaling)).toEqual({
      map: "NAA_mM_walrus",
      unit: "molal unit",
      method: "recorded method",
      formula: "c = f * S",
      recorded: true,
    });
    const iu = concentrationProvenance("NAA_iu_walrus", scaling)!;
    expect([iu.unit, iu.formula, iu.recorded]).toEqual(["i.u. definition", null, true]);
    expect(iu.method).toMatch(/no relaxation or tissue correction/);
  });

  it("says what each kind is without the record", () => {
    const mM = concentrationProvenance("NAA_mM", null)!;
    expect(mM.recorded).toBe(false);
    expect(mM.unit).toBe("mmol/kg tissue water (molal)");
    expect(mM.method).toMatch(/relaxation and tissue-water corrected/);
    expect(concentrationProvenance("NAA_iu", null)?.method).toMatch(/^Water-scaled institutional units/);
    expect(concentrationProvenance("NAA", scaling)).toBeNull();
  });
});
