import { describe, it, expect } from "vitest";
import {
  availableFitters,
  availableVariants,
  canonicalSpectraName,
  compareSeriesKey,
  entryForLabel,
  fitterOf,
  fullSpectrumKey,
  pickPreferredVariant,
  seriesKey,
  stripDicomTwin,
  stripVariant,
  studyVariants,
  variantIn,
  variantOf,
  VARIANT_LABELS,
} from "./variants";

// Current builds write `_walrus`; builds before the rename wrote `_walinet`.
describe.each(["walrus", "walinet"])("names with _%s", (w) => {
  describe("variantOf", () => {
    it("reads the suffix of a series name", () => {
      expect(variantOf(`Spectra_${w}`)).toBe("walrus");
      expect(variantOf("Fits_L2")).toBe("L2");
      expect(variantOf("Spectra_window")).toBe("raw");
      expect(variantOf("Spectra")).toBe("raw");
    });

    it("looks past a fitter token", () => {
      expect(variantOf(`Fits_${w}_phive`)).toBe("walrus");
      expect(variantOf(`Spectra_window_${w}_spreg`)).toBe("walrus");
      expect(variantOf("Baselines_spreg")).toBe("raw");
    });
  });

  describe("variantIn and stripVariant", () => {
    it("find and drop the suffix anywhere in a map name", () => {
      expect(variantIn(`NAA_${w}_crlb`)).toBe("walrus");
      expect(variantIn(`NAA_crlb_${w}_phive`)).toBe("walrus");
      expect(variantIn("NAA_crlb_L2")).toBe("L2");
      expect(variantIn("NAA_crlb")).toBe("raw");
      expect(stripVariant(`csi_NAA_crlb_${w}_phive`)).toBe("csi_NAA_crlb_phive");
      expect(stripVariant("NAA_L2")).toBe("NAA");
    });
  });

  describe("fitters", () => {
    // The series of a 7T acquisition fitted by both fitters.
    const BOTH = [
      "Spectra",
      `Spectra_${w}`,
      `Spectra_window_${w}_phive`,
      `Fits_${w}_phive`,
      `Baselines_${w}_phive`,
      `Spectra_window_${w}_spreg`,
      `Fits_${w}_spreg`,
      `Baselines_${w}_spreg`,
    ];

    it("reads the fitter token, if any", () => {
      expect(fitterOf(`Fits_${w}_phive`)).toBe("phive");
      expect(fitterOf(`NAA_sd_${w}_spreg`)).toBe("spreg");
      expect(fitterOf(`Fits_${w}`)).toBeNull();
    });

    it("lists the fitters present, PHIVE first", () => {
      expect(availableFitters(BOTH)).toEqual(["phive", "spreg"]);
      expect(availableFitters([`Spectra_${w}`, `Fits_${w}`])).toEqual([]);
    });

    it("resolves a series to the active fitter's copy, else the shared one", () => {
      const names = new Set(BOTH);
      expect(seriesKey(names, "Fits", "walrus", "spreg")).toBe(`Fits_${w}_spreg`);
      expect(seriesKey(names, "Spectra", "walrus", "spreg")).toBe(`Spectra_${w}`);
      expect(seriesKey(names, "Spectra", "raw", "phive")).toBe("Spectra");
      expect(seriesKey(new Set([`Fits_${w}`]), "Fits", "walrus", null)).toBe(`Fits_${w}`);
    });
  });

  describe("availableVariants", () => {
    it("lists each present variant once, in canonical order", () => {
      expect(availableVariants(["Baselines", `Spectra_${w}`, "Spectra", `Fits_${w}`, "Spectra_L2"])).toEqual([
        "walrus",
        "L2",
        "raw",
      ]);
    });

    it("is a single entry for a study with one variant", () => {
      expect(availableVariants([`Spectra_${w}`, `Fits_${w}`])).toEqual(["walrus"]);
      expect(availableVariants([])).toEqual([]);
    });
  });
});

describe("studyVariants", () => {
  const MAPS = ["NAA", "NAA_sd", "NAA_walrus", "NAA_sd_walrus", "B0map_Hz"];

  it("offers the variants of the maps when a study has no spectra", () => {
    expect(studyVariants([], MAPS)).toEqual(["walrus", "raw"]);
    expect(studyVariants([], ["NAA_L2_spreg", "NAA_crlb_L2_spreg"])).toEqual(["L2"]);
  });

  it("does not count a measured map as an unsuppressed one", () => {
    expect(studyVariants([], ["NAA_walrus", "B0map_Hz"])).toEqual(["walrus"]);
    expect(studyVariants([], ["B0map_Hz"])).toEqual([]);
  });

  it("follows the spectra when there are any", () => {
    expect(studyVariants(["Spectra_walrus", "Fits_walrus"], MAPS)).toEqual(["walrus"]);
  });
});

describe("stripDicomTwin", () => {
  it("drops the mark of a DICOM series listed beside its NIfTI, and nothing else", () => {
    expect(stripDicomTwin("NAA_crlb_walrus_phive (DICOM)")).toBe("NAA_crlb_walrus_phive");
    expect(stripDicomTwin("PrescanImage")).toBe("PrescanImage");
    expect(stripDicomTwin("NAA (DICOM)_walrus")).toBe("NAA (DICOM)_walrus");
  });
});

describe("entryForLabel", () => {
  const entries = [
    { name: "NAA_walrus", label: "NAA" },
    { name: "Glu_walrus", label: "Glu" },
    { name: "Glu_walrus (DICOM)", label: "Glu (DICOM)" },
  ];

  it("keeps the entry of the same label", () => {
    expect(entryForLabel(entries, "Glu (DICOM)")?.name).toBe("Glu_walrus (DICOM)");
    expect(entryForLabel(entries, "Glu")?.name).toBe("Glu_walrus");
  });

  it("falls back to the entry that differs only by the DICOM mark", () => {
    expect(entryForLabel(entries, "NAA (DICOM)")?.name).toBe("NAA_walrus");
    expect(entryForLabel([{ name: "NAA (DICOM)", label: "NAA (DICOM)" }], "NAA")?.name).toBe("NAA (DICOM)");
    expect(entryForLabel(entries, "Cr")).toBeUndefined();
  });
});

describe("seriesKey", () => {
  it("names a series the study does not hold by the current suffix", () => {
    expect(seriesKey(new Set(["Spectra"]), "Fits", "walrus", "phive")).toBe("Fits_walrus");
    expect(seriesKey(new Set(), "Spectra", "L2", null)).toBe("Spectra_L2");
  });
});

describe("pickPreferredVariant", () => {
  it("prefers WALRUS, then L2, then the unsuppressed series", () => {
    expect(pickPreferredVariant(["raw", "walrus", "L2"])).toBe("walrus");
    expect(pickPreferredVariant(["raw", "L2"])).toBe("L2");
    expect(pickPreferredVariant(["raw"])).toBe("raw");
    expect(pickPreferredVariant([])).toBe("raw");
  });
});

describe("VARIANT_LABELS", () => {
  it("names the unsuppressed variant by what it is", () => {
    expect(VARIANT_LABELS.raw).toBe("no suppression");
    expect(VARIANT_LABELS.walrus).toBe("WALRUS");
  });
});

describe("canonicalSpectraName", () => {
  it("spells the spectra series token Spectra whatever its case", () => {
    expect(canonicalSpectraName("spectra")).toBe("Spectra");
    expect(canonicalSpectraName("csi_fid_v1_spectra")).toBe("csi_fid_v1_Spectra");
    expect(canonicalSpectraName("proto_SPECTRA")).toBe("proto_Spectra");
    expect(canonicalSpectraName("spectra_window_walrus_spreg")).toBe("Spectra_window_walrus_spreg");
    expect(canonicalSpectraName("spectra_L2")).toBe("Spectra_L2");
  });

  it("leaves names outside the spectra vocabulary alone", () => {
    for (const n of ["Spectra_walrus", "Spectra_window", "Spectra_tmppca", "spectra_tmppca", "Fits_walrus", "NAA", "MRSpectra"]) {
      expect(canonicalSpectraName(n)).toBe(n);
    }
    // The suffixes are not matched case-insensitively.
    expect(canonicalSpectraName("spectra_WALRUS")).toBe("spectra_WALRUS");
    expect(canonicalSpectraName("spectra_Window")).toBe("spectra_Window");
  });
});

describe("the spectrum a study opens with, and its compare trace", () => {
  it("opens the denoised DMI series and compares it with the raw Spectra", () => {
    const dmi = new Set(["Spectra", "Spectra_tmppca"]);
    expect(fullSpectrumKey(dmi, "raw", null)).toBe("Spectra_tmppca");
    expect(compareSeriesKey(dmi, "raw")).toEqual({ name: "Spectra", label: "raw" });
    // Without the raw series there is nothing to compare with.
    expect(compareSeriesKey(new Set(["Spectra_tmppca"]), "raw")).toBeNull();
  });

  it("keeps the behaviour of studies without Spectra_tmppca", () => {
    const names = new Set(["Spectra", "Spectra_walrus", "Spectra_window_walrus"]);
    expect(fullSpectrumKey(names, "walrus", null)).toBe("Spectra_walrus");
    expect(fullSpectrumKey(names, "raw", null)).toBe("Spectra");
    expect(compareSeriesKey(names, "walrus")).toEqual({ name: "Spectra", label: "raw" });
    expect(compareSeriesKey(names, "raw")).toEqual({ name: "Spectra_walrus", label: "walrus" });
    expect(compareSeriesKey(new Set(["Spectra", "Spectra_walinet"]), "raw")).toEqual({
      name: "Spectra_walinet",
      label: "walrus",
    });
    expect(compareSeriesKey(new Set(["Spectra"]), "raw")).toBeNull();
  });

  it("does not take a lower-case or differently named denoised series for it", () => {
    expect(fullSpectrumKey(new Set(["Spectra", "spectra_tmppca"]), "raw", null)).toBe("Spectra");
  });
});
