import { describe, it, expect } from "vitest";
import {
  fmtBand,
  fmtBandValue,
  fmtGain,
  fmtMapReading,
  fmtMapValue,
  fmtMm,
  fmtRepetition,
  padCount,
  fmtSpectralValue,
  sizeLabel,
  summarise,
} from "./format";

describe("summarise", () => {
  it("lists up to three lines in full", () => {
    expect(summarise(["a", "b", "c"])).toBe("a; b; c");
    expect(summarise([])).toBe("");
  });

  it("counts the lines past the limit", () => {
    expect(summarise(["a", "b", "c", "d", "e"])).toBe("a; b; c; +2 more");
    expect(summarise(["a", "b", "c"], 1)).toBe("a; +2 more");
  });
});

describe("fmtMm", () => {
  it("rounds each size to two decimals and drops trailing zeros", () => {
    expect(fmtMm([13.751, 13.75, 24])).toBe("13.75 × 13.75 × 24");
    expect(fmtMm([2.0049])).toBe("2");
  });
});

describe("fmtMapValue", () => {
  it("shows a dash before a pick and names an undefined voxel", () => {
    expect(fmtMapValue(null)).toBe("-");
    expect(fmtMapValue(NaN)).toBe("undefined");
  });

  it("keeps five significant digits in the plain range", () => {
    expect(fmtMapValue(0)).toBe("0");
    expect(fmtMapValue(1.234567)).toBe("1.2346");
    expect(fmtMapValue(-42)).toBe("-42");
    expect(fmtMapValue(99999)).toBe("99999");
  });

  it("switches to exponential for very large and very small values", () => {
    expect(fmtMapValue(123456)).toBe("1.235e+5");
    expect(fmtMapValue(0.0001234)).toBe("1.234e-4");
    expect(fmtMapValue(-0.0005)).toBe("-5.000e-4");
  });
});

describe("fmtSpectralValue", () => {
  it("reads a NaN of the masked image as outside the mask", () => {
    expect(fmtSpectralValue(NaN, true)).toBe("outside the mask");
    expect(fmtSpectralValue(NaN, false)).toBe("undefined");
  });

  it("formats other values as a map value", () => {
    expect(fmtSpectralValue(null, true)).toBe("-");
    expect(fmtSpectralValue(2.5, true)).toBe("2.5");
  });
});

describe("fmtBandValue", () => {
  it("shows a linear area as it is", () => {
    expect(fmtBandValue(12.5, false, false)).toBe("12.5");
  });

  it("shows a log area back in linear terms with its log", () => {
    expect(fmtBandValue(2, true, false)).toBe("100 (log10 2.00)");
  });

  it("formats missing and masked-out values as the spectral image does", () => {
    expect(fmtBandValue(null, true, true)).toBe("-");
    expect(fmtBandValue(NaN, true, true)).toBe("outside the mask");
    expect(fmtBandValue(NaN, true, false)).toBe("undefined");
  });
});

describe("fmtGain", () => {
  it("gives two significant digits near 1", () => {
    expect(fmtGain(1.234)).toBe("1.2");
    expect(fmtGain(0.05)).toBe("0.050");
    expect(fmtGain(99)).toBe("99");
  });

  it("goes exponential from 100 and below 0.01", () => {
    expect(fmtGain(100)).toBe("1.0e+2");
    expect(fmtGain(0.005)).toBe("5.0e-3");
  });
});

describe("fmtBand", () => {
  it("names a band from its high to its low end", () => {
    expect(fmtBand([3.3, 2.9])).toBe("3.30 to 2.90 ppm");
  });
});

describe("sizeLabel", () => {
  it("gives whole MB below 1 GB, at least 1", () => {
    expect(sizeLabel(10)).toBe("1 MB");
    expect(sizeLabel(300 * 1024 ** 2)).toBe("300 MB");
  });

  it("gives GB with one decimal from 1 GB", () => {
    expect(sizeLabel(1024 ** 3)).toBe("1.0 GB");
    expect(sizeLabel(2.5 * 1024 ** 3)).toBe("2.5 GB");
  });
});

describe("fmtRepetition", () => {
  it("counts from 1 and adds the time when known", () => {
    expect(fmtRepetition(2, 8, 834)).toBe("Repetition 3/8 · 13:54");
    expect(fmtRepetition(0, 8, 5)).toBe("Repetition 1/8 · 0:05");
  });

  it("leaves the time out when unknown", () => {
    expect(fmtRepetition(0, 1, null)).toBe("Repetition 1/1");
    expect(fmtRepetition(0, 1, undefined)).toBe("Repetition 1/1");
  });

  it("pads the number and the minutes to the widest of the series", () => {
    expect(fmtRepetition(2, 12, 300, 900)).toBe("Repetition  3/12 ·  5:00");
    expect(fmtRepetition(11, 12, 900, 900)).toBe("Repetition 12/12 · 15:00");
    expect(fmtRepetition(2, 12, 300, 900).length).toBe(fmtRepetition(11, 12, 900, 900).length);
  });
});

describe("padCount", () => {
  it("pads with figure spaces to the digits of the widest", () => {
    expect(padCount(3, 40)).toBe(" 3");
    expect(padCount(12, 40)).toBe("12");
    expect(padCount(7, 100)).toBe("  7");
    expect(padCount(5, 5)).toBe("5");
  });

  it("leaves a number wider than the widest as it is", () => {
    expect(padCount(123, 9)).toBe("123");
  });
});

describe("fmtMapReading", () => {
  it("adds the unit of a concentration map and reads its zero as undefined", () => {
    expect(fmtMapReading(8.25, "NAA_mM_walrus_spreg")).toBe("8.25 mmol/kg");
    expect(fmtMapReading(12.5, "NAA_iu_walrus")).toBe("12.5 i.u.");
    expect(fmtMapReading(0, "NAA_mM_walrus")).toBe("undefined");
    expect(fmtMapReading(0, "NAA_iu_walrus")).toBe("undefined");
    expect(fmtMapReading(NaN, "NAA_mM_walrus")).toBe("undefined");
    expect(fmtMapReading(null, "NAA_mM_walrus")).toBe("-");
  });

  it("leaves other maps, and their zeros, as they were", () => {
    expect(fmtMapReading(0, "NAA_walrus")).toBe("0");
    expect(fmtMapReading(0, "Water_amp_map")).toBe("0");
    expect(fmtMapReading(3, null)).toBe("3");
  });
});
