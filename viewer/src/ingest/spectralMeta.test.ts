import { describe, it, expect } from "vitest";
import { readJson, spectralMetaFrom } from "./spectralMeta";

const GRID_7T = { signal_length: 558, dwelltime_ns: 360000, interval_a: 107, interval_b: 244 };
const META_7T = { SpectrometerFrequency: [297.223001] };

describe("spectralMetaFrom", () => {
  it("reads the 7T sidecar and meta into a 1H axis", () => {
    const d = spectralMetaFrom(GRID_7T, META_7T, "Fits_walinet");
    expect(d.spectralWidthHz).toBeCloseTo(1e9 / 360000, 6);
    expect(d.spectrometerFrequencyMhz).toBeCloseTo(297.223001, 6);
    expect(d.signalLength).toBe(558);
    expect(d.intervalA).toBe(107);
    expect(d.intervalB).toBe(244);
    expect(d.referencePpm).toBe(4.7);
    expect(d.isTimeDomain).toBe(false);
    expect(d.ppmIncreasesWithIndex).toBe(true);
  });

  it("leaves a 1H study on the 1H axis when meta carries no 2H keys", () => {
    const d = spectralMetaFrom(GRID_7T, { SpectrometerFrequency: [297.223001], PatientName: "x" }, "Spectra");
    expect(d.referencePpm).toBe(4.7);
    expect(d.spectrometerFrequencyMhz).toBeCloseTo(297.223001, 6);
    expect(d.fovMm).toBeUndefined();
  });

  it("puts a 31P study without a reference on PCr", () => {
    const d = spectralMetaFrom(GRID_7T, { larmor_frequency_hz: 49888344, nucleus: "31P" }, "Spectra");
    expect(d).toMatchObject({ nucleus: "31P", referencePpm: 0, assumedReference: true });
  });

  it("lets a 2H study override every axis field", () => {
    const d = spectralMetaFrom(
      null,
      {
        SW_Hz: 5000,
        larmor_MHz: 45.6,
        central_voxel_peak_ppm: 4.8,
        isTimeDomain: true,
        ppmIncreasesWithIndex: false,
        imagSign: -1,
        fovMm: 220,
      },
      "DMI",
    );
    expect(d.spectralWidthHz).toBe(5000);
    expect(d.spectrometerFrequencyMhz).toBe(45.6);
    expect(d.referencePpm).toBe(4.8);
    expect(d.isTimeDomain).toBe(true);
    expect(d.ppmIncreasesWithIndex).toBe(false);
    expect(d.imagSign).toBe(-1);
    expect(d.fovMm).toBe(220);
  });

  it("falls back to larmor_frequency_hz and to meta's dwelltime", () => {
    const d = spectralMetaFrom(null, { larmor_frequency_hz: 297223001, dwelltime_ns: 360000 }, "Spectra");
    expect(d.spectrometerFrequencyMhz).toBeCloseTo(297.223001, 6);
    expect(d.spectralWidthHz).toBeCloseTo(1e9 / 360000, 6);
  });

  it("prefers the sidecar dwelltime over meta's", () => {
    const d = spectralMetaFrom({ dwelltime_ns: 360000 }, { ...META_7T, dwelltime_ns: 999999 }, "Spectra");
    expect(d.spectralWidthHz).toBeCloseTo(1e9 / 360000, 6);
  });

  it("throws, naming the series, rather than guessing an axis", () => {
    expect(() => spectralMetaFrom(GRID_7T, null, "Fits_walinet")).toThrow(/Fits_walinet/);
    expect(() => spectralMetaFrom(null, META_7T, "Spectra")).toThrow(/no spectral axis/);
  });

  it("tolerates absent, null and wrongly typed documents", () => {
    const d = spectralMetaFrom({ dwelltime_ns: 360000, signal_length: "558", interval_a: null }, META_7T, "Spectra");
    expect(d.signalLength).toBeUndefined();
    expect(d.intervalA).toBeUndefined();
    expect(d.spectralWidthHz).toBeCloseTo(1e9 / 360000, 6);
  });

  it("carries a partial window through, which ppmAxisParams then ignores", () => {
    // interval_b missing: loadDmi defaults it to the array length, so the span
    // no longer equals the slice and the offset is dropped, placing the window
    // at the wrong ppm. Real pipeline sidecars always write all four fields.
    const d = spectralMetaFrom({ dwelltime_ns: 360000, signal_length: 558, interval_a: 107 }, META_7T, "Fits");
    expect(d.signalLength).toBe(558);
    expect(d.intervalA).toBe(107);
    expect(d.intervalB).toBeUndefined();
  });
});

describe("readJson", () => {
  it("parses a JSON file and gives null for one that does not parse", async () => {
    expect(await readJson(new File(['{"a": [1, 2]}'], "meta.json"))).toEqual({ a: [1, 2] });
    expect(await readJson(new File(["{a: 1"], "meta.json"))).toBeNull();
    expect(await readJson(new File([], "meta.json"))).toBeNull();
  });
});
