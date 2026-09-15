import { describe, it, expect } from "vitest";
import {
  availableFitters,
  availableVariants,
  fitterOf,
  pickPreferredVariant,
  seriesKey,
  variantOf,
  VARIANT_LABELS,
} from "./variants";

describe("variantOf", () => {
  it("reads the suffix of a series name", () => {
    expect(variantOf("Spectra_walinet")).toBe("walinet");
    expect(variantOf("Fits_L2")).toBe("L2");
    expect(variantOf("Spectra_window")).toBe("raw");
    expect(variantOf("Spectra")).toBe("raw");
  });

  it("looks past a fitter token", () => {
    expect(variantOf("Fits_walinet_phive")).toBe("walinet");
    expect(variantOf("Spectra_window_walinet_spreg")).toBe("walinet");
    expect(variantOf("Baselines_spreg")).toBe("raw");
  });
});

describe("fitters", () => {
  // The series of a 7T acquisition fitted by both fitters.
  const BOTH = [
    "Spectra",
    "Spectra_walinet",
    "Spectra_window_walinet_phive",
    "Fits_walinet_phive",
    "Baselines_walinet_phive",
    "Spectra_window_walinet_spreg",
    "Fits_walinet_spreg",
    "Baselines_walinet_spreg",
  ];

  it("reads the fitter token, if any", () => {
    expect(fitterOf("Fits_walinet_phive")).toBe("phive");
    expect(fitterOf("NAA_sd_walinet_spreg")).toBe("spreg");
    expect(fitterOf("Fits_walinet")).toBeNull();
  });

  it("lists the fitters present, PHIVE first", () => {
    expect(availableFitters(BOTH)).toEqual(["phive", "spreg"]);
    expect(availableFitters(["Spectra_walinet", "Fits_walinet"])).toEqual([]);
  });

  it("resolves a series to the active fitter's copy, else the shared one", () => {
    const names = new Set(BOTH);
    expect(seriesKey(names, "Fits", "walinet", "spreg")).toBe("Fits_walinet_spreg");
    expect(seriesKey(names, "Spectra", "walinet", "spreg")).toBe("Spectra_walinet");
    expect(seriesKey(names, "Spectra", "raw", "phive")).toBe("Spectra");
    expect(seriesKey(new Set(["Fits_walinet"]), "Fits", "walinet", null)).toBe("Fits_walinet");
  });
});

describe("availableVariants", () => {
  it("lists each present variant once, in canonical order", () => {
    expect(
      availableVariants(["Baselines", "Spectra_walinet", "Spectra", "Fits_walinet", "Spectra_L2"]),
    ).toEqual(["walinet", "L2", "raw"]);
  });

  it("is a single entry for a study with one variant", () => {
    expect(availableVariants(["Spectra_walinet", "Fits_walinet"])).toEqual(["walinet"]);
    expect(availableVariants([])).toEqual([]);
  });
});

describe("pickPreferredVariant", () => {
  it("prefers WALINET, then L2, then the unsuppressed series", () => {
    expect(pickPreferredVariant(["raw", "walinet", "L2"])).toBe("walinet");
    expect(pickPreferredVariant(["raw", "L2"])).toBe("L2");
    expect(pickPreferredVariant(["raw"])).toBe("raw");
    expect(pickPreferredVariant([])).toBe("raw");
  });
});

describe("VARIANT_LABELS", () => {
  it("names the unsuppressed variant by what it is", () => {
    expect(VARIANT_LABELS.raw).toBe("no suppression");
    expect(VARIANT_LABELS.walinet).toBe("WALINET");
  });
});
