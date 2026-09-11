import { describe, it, expect } from "vitest";
import { availableVariants, pickPreferredVariant, variantOf, VARIANT_LABELS } from "./variants";

describe("variantOf", () => {
  it("reads the suffix of a series name", () => {
    expect(variantOf("Spectra_walinet")).toBe("walinet");
    expect(variantOf("Fits_L2")).toBe("L2");
    expect(variantOf("Spectra_window")).toBe("raw");
    expect(variantOf("Spectra")).toBe("raw");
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
