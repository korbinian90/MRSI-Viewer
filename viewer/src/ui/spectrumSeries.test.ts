import { describe, it, expect } from "vitest";
import { defaultSelection, referenceSeries, selectionFor, spectrumCatalog } from "./spectrumSeries";

const FITTERS = { phive: "PHIVE", spreg: "SpatialRegu" } as const;

// A Part1 run with both deep fitters (a 7T layout).
const PART1 = [
  "Spectra",
  "Spectra_walrus",
  "Spectra_window_walrus_phive",
  "Fits_walrus_phive",
  "Baselines_walrus_phive",
  "Spectra_window_walrus_spreg",
  "Fits_walrus_spreg",
  "Baselines_walrus_spreg",
];

describe("spectrumCatalog", () => {
  const cat = spectrumCatalog(PART1, FITTERS);
  const by = (key: string) => cat.find((s) => s.key === key)!;

  it("lists the spectra first, the suppressed one as the main spectrum, then each fitter's series", () => {
    expect(cat.map((s) => s.key)).toEqual([
      "Spectra_walrus",
      "Spectra",
      "Spectra_window_walrus_phive",
      "Fits_walrus_phive",
      "Baselines_walrus_phive",
      "residual:Fits_walrus_phive",
      "Spectra_window_walrus_spreg",
      "Fits_walrus_spreg",
      "Baselines_walrus_spreg",
      "residual:Fits_walrus_spreg",
    ]);
  });

  it("names each series by its suppression and fitter", () => {
    expect([by("Spectra_walrus").group, by("Spectra_walrus").short]).toEqual(["Spectra", "WALRUS"]);
    expect([by("Baselines_walrus_spreg").group, by("Baselines_walrus_spreg").short]).toEqual([
      "SpatialRegu",
      "Baseline",
    ]);
    expect(by("Spectra_walrus").label).toBe("Spectrum (WALRUS)");
    expect(by("Spectra").label).toBe("Spectrum (raw)");
    expect(by("Fits_walrus_spreg").label).toBe("Fit (SpatialRegu)");
    expect(by("Spectra_window_walrus_phive").label).toBe("Fitted window (PHIVE)");
    expect(by("residual:Fits_walrus_phive").label).toBe("Residual (PHIVE)");
  });

  it("gives every series its own colour and each kind its own line style", () => {
    const dark = cat.filter((s) => s.kind !== "residual").map((s) => s.colour[0]);
    expect(new Set(dark).size).toBe(dark.length);
    expect(by("Spectra_walrus").colour).toEqual(["#eeeeee", "#000000"]);
    expect(by("Baselines_walrus_phive").dash).toEqual([6, 4]);
    expect(by("Fits_walrus_phive").dash).toBeNull();
    expect(by("residual:Fits_walrus_phive").dash).toEqual([2, 3]);
  });

  it("keeps a fitter's colours when the study holds fewer of the other series", () => {
    const fewer = spectrumCatalog(
      ["Spectra_walrus", "Fits_walrus_phive", "Baselines_walrus_phive", "Fits_walrus_spreg"],
      FITTERS,
    );
    expect(fewer.find((s) => s.key === "Fits_walrus_phive")!.colour).toEqual(by("Fits_walrus_phive").colour);
  });

  it("takes a residual from the fitted window, else from the full spectrum of its suppression", () => {
    expect(by("residual:Fits_walrus_phive").input).toBe("Spectra_window_walrus_phive");
    const noWindow = spectrumCatalog(["Spectra_walrus", "Fits_walrus", "Baselines_walrus"], FITTERS);
    expect(noWindow.find((s) => s.kind === "residual")!.input).toBe("Spectra_walrus");
    expect(noWindow.find((s) => s.kind === "fit")!.label).toBe("Fit");
    expect(by("Fits_walrus_phive").full).toBe("Spectra_walrus");
  });

  it("names the suppression of fits when fits of two suppressions are loaded", () => {
    const two = spectrumCatalog(["Spectra_walrus", "Spectra_L2", "Fits_walrus", "Fits_L2"], FITTERS);
    expect(two.filter((s) => s.kind === "fit").map((s) => s.label)).toEqual(["Fit (WALRUS)", "Fit (L2)"]);
  });

  it("puts the denoised DMI series first and keeps unknown names as they are", () => {
    expect(spectrumCatalog(["Spectra", "Spectra_tmppca"], FITTERS).map((s) => s.label)).toEqual([
      "Spectrum (denoised)",
      "Spectrum (raw)",
    ]);
    expect(spectrumCatalog(["reco_deuterium"], FITTERS).map((s) => [s.label, s.kind])).toEqual([
      ["reco_deuterium", "spectrum"],
    ]);
  });
});

describe("selection", () => {
  const cat = spectrumCatalog(PART1, FITTERS);

  it("starts with the main spectrum and the first fitter's fit and baseline", () => {
    expect([...defaultSelection(cat)]).toEqual(["Spectra_walrus", "Fits_walrus_phive", "Baselines_walrus_phive"]);
    expect([...defaultSelection(spectrumCatalog(["Spectra"], FITTERS))]).toEqual(["Spectra"]);
    expect(defaultSelection([]).size).toBe(0);
  });

  it("keeps what is remembered where the study has it, else starts from the default", () => {
    expect([...selectionFor(cat, new Set(["Spectra", "Fits_walrus_spreg", "Fits_L2"]))]).toEqual([
      "Spectra",
      "Fits_walrus_spreg",
    ]);
    expect([...selectionFor(cat, new Set(["Fits_L2"]))]).toEqual([...defaultSelection(cat)]);
    expect([...selectionFor(cat, null)]).toEqual([...defaultSelection(cat)]);
  });

  it("takes the axis from the first checked spectrum, else from a fitter's series", () => {
    expect(referenceSeries(cat, new Set(["Fits_walrus_phive", "Spectra"]))!.key).toBe("Spectra");
    expect(referenceSeries(cat, new Set(["Baselines_walrus_spreg", "Fits_walrus_spreg"]))!.key).toBe(
      "Fits_walrus_spreg",
    );
    expect(referenceSeries(cat, new Set(["residual:Fits_walrus_phive"]))!.cube).toBe("Fits_walrus_phive");
    expect(referenceSeries(cat, new Set())).toBeNull();
  });
});
