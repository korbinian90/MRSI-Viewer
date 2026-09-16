import { describe, it, expect } from "vitest";
import {
  basisWords,
  currentStepNames,
  describeStep,
  parseProcessingHistory,
  type HistoryStep,
  type ParsedHistory,
} from "./processingHistory";

// Token lists as the pipeline writes them into ImageProcessingHistory; the
// grammar and its reasons follow the pipeline's own provenance tests.

const V = "version:Deep-CRT-MRSI-dev";
const B0 = "B0:iMUSICAL,applied,-3.0Hz";
const W7 = "WALRUS:7T_Final@a1b2c3d4,297.2MHz";

const MAP_7T_SPREG = ["ICE", "FIRE", B0, W7, "L2:off", "fit:SpatialRegu,basis=7T@297.22MHz,unc=sd", V];
const MAP_7T_PHIVE = ["ICE", "FIRE", B0, W7, "L2:off", "fit:PHIVE,basis=alt-7T@297.22MHz,unc=crlb", V];
const MAP_3T = [
  "ICE",
  "FIRE",
  "B0:iMUSICAL,applied,-8.0Hz",
  "WALRUS:3T_Final@a1b2c3d4,123.2MHz",
  "L2:off",
  "fit:SpatialRegu,basis=3T@123.232MHz,unc=sd,PHIVE-no-basis-at-field",
  "version:Deep-CRT-MRSI-2026-09-16 main 5d6e7f8",
];
const SPECTRA_RAW = ["ICE", "FIRE", B0, "WALRUS:off,branch", "L2:off", "fit:off,unfitted-series", V];

function parse(tokens: string[]): ParsedHistory {
  const h = parseProcessingHistory(tokens);
  expect(h).not.toBeNull();
  return h!;
}

function step(tokens: string[], key: string): HistoryStep {
  const s = parse(tokens).steps.find((x) => x.key === key);
  expect(s, `no ${key} step`).toBeDefined();
  return s!;
}

const words = (token: string) => describeStep(parse(["ICE", "FIRE", token, V]).steps[0]);

describe("parseProcessingHistory, current format", () => {
  it("reads a 7T SpatialRegu map step by step, in order", () => {
    const h = parse(MAP_7T_SPREG);
    expect(h.format).toBe("detailed");
    expect(h.origin).toEqual(["ICE", "FIRE"]);
    expect(h.version).toBe("Deep-CRT-MRSI-dev");
    expect(h.steps.map((s) => s.key)).toEqual(["B0", "WALRUS", "L2", "fit"]);
    expect(h.steps.map((s) => s.state)).toEqual(["applied", "applied", "off", "applied"]);
    expect(h.steps[0].b0).toEqual({ source: "iMUSICAL", state: "applied", medianHz: -3 });
    expect(h.steps[1].walrus).toEqual({ model: "7T_Final", checkpoint: "a1b2c3d4", field: "297.2MHz" });
    expect(h.steps[2].reason).toBeUndefined();
    expect(h.steps[3].fit).toEqual({
      fitter: "SpatialRegu",
      basis: "7T@297.22MHz",
      uncertainty: ["sd"],
      notes: [],
    });
  });

  it("reads the PHIVE map of the same run", () => {
    expect(step(MAP_7T_PHIVE, "fit").fit).toEqual({
      fitter: "PHIVE",
      basis: "alt-7T@297.22MHz",
      uncertainty: ["crlb"],
      notes: [],
    });
  });

  it("reads a 3T map with the dropped fitter as a note", () => {
    const h = parse(MAP_3T);
    expect(h.steps[1].walrus).toEqual({ model: "3T_Final", checkpoint: "a1b2c3d4", field: "123.2MHz" });
    expect(h.steps[3].fit).toEqual({
      fitter: "SpatialRegu",
      basis: "3T@123.232MHz",
      uncertainty: ["sd"],
      notes: ["PHIVE-no-basis-at-field"],
    });
    expect(h.version).toBe("Deep-CRT-MRSI-2026-09-16 main 5d6e7f8");
  });

  it("keeps the absent steps of an unfitted spectra series with their reasons", () => {
    const h = parse(SPECTRA_RAW);
    expect(h.steps.map((s) => [s.key, s.state, s.reason])).toEqual([
      ["B0", "applied", undefined],
      ["WALRUS", "off", "branch"],
      ["L2", "off", undefined],
      ["fit", "off", "unfitted-series"],
    ]);
  });

  it("keeps the L2 branch order, suppression ahead of B0", () => {
    const h = parse(["ICE", "FIRE", "L2:0.1", B0, "WALRUS:off,branch", "fit:SpatialRegu,basis=7T@297.22MHz,unc=sd", V]);
    expect(h.steps.map((s) => s.key)).toEqual(["L2", "B0", "WALRUS", "fit"]);
    expect(h.steps[0]).toMatchObject({ state: "applied", l2Beta: 0.1 });
  });

  it("reads reference images and the measured B0 map as having no steps", () => {
    const patref = parse(["ICE", "FIRE", "steps:none,reference-image", V]);
    expect(patref.steps).toEqual([
      { key: "steps", token: "steps:none,reference-image", state: "none", reason: "reference-image" },
    ]);
    expect(patref.version).toBe("Deep-CRT-MRSI-dev");
    expect(step(["ICE", "FIRE", "steps:none,measured-map", V], "steps").reason).toBe("measured-map");
  });

  it.each([
    ["WALRUS:off,protocol", "WALRUS", "protocol"],
    ["WALRUS:off,config", "WALRUS", "config"],
    ["WALRUS:off,request", "WALRUS", "request"],
    ["WALRUS:off,branch", "WALRUS", "branch"],
    ["L2:off,branch", "L2", "branch"],
    ["L2:off,already-combined", "L2", "already-combined"],
    ["fit:off,protocol", "fit", "protocol"],
    ["fit:off,config", "fit", "config"],
    ["fit:off,unfitted-series", "fit", "unfitted-series"],
  ])("reads %s as off for %s", (token, key, reason) => {
    expect(step(["ICE", "FIRE", token, V], key)).toMatchObject({ state: "off", reason });
  });

  it("reads the B0 outcomes", () => {
    expect(step(["B0:none,not-applied-no-reference"], "B0")).toMatchObject({
      state: "off",
      reason: "no-reference",
      b0: { source: "none", state: "not-applied-no-reference" },
    });
    expect(step(["B0:iMUSICAL,not-applied-disabled,12.0Hz"], "B0")).toMatchObject({
      state: "off",
      reason: "disabled",
      b0: { source: "iMUSICAL", medianHz: 12 },
    });
    expect(step(["B0:caller,applied"], "B0")).toMatchObject({
      state: "applied",
      b0: { source: "caller", state: "applied" },
    });
    expect(step(["B0:caller,applied"], "B0").b0?.medianHz).toBeUndefined();
  });

  it.each(["B0", "WALRUS", "L2", "fit"])("reads %s:unknown,not-recorded as unknown", (key) => {
    expect(step([`${key}:unknown,not-recorded`], key)).toMatchObject({ state: "unknown", reason: "not-recorded" });
  });

  it("reads both uncertainty kinds, an unrecorded basis and an unknown field", () => {
    expect(step(["fit:SpatialRegu,basis=unknown,unc=sd+crlb"], "fit").fit).toEqual({
      fitter: "SpatialRegu",
      basis: "unknown",
      uncertainty: ["sd", "crlb"],
      notes: [],
    });
    expect(step(["WALRUS:7T_Final@unknown,unknown"], "WALRUS").walrus).toEqual({
      model: "7T_Final",
      checkpoint: "unknown",
      field: "unknown",
    });
  });

  it("keeps an unknown key and an unparseable value as written", () => {
    const h = parse(["ICE", "FIRE", "denoise:pca,rank=5", "L2:strong", V]);
    expect(h.format).toBe("detailed");
    expect(h.steps).toEqual([
      { key: "denoise", token: "denoise:pca,rank=5", state: "unparsed" },
      { key: "L2", token: "L2:strong", state: "unparsed" },
    ]);
  });

  it("takes everything after the first colon as the version", () => {
    expect(parse(["ICE", "FIRE", "version:build:12:30"]).version).toBe("build:12:30");
  });
});

describe("parseProcessingHistory, WALRUS under its former name WALINET", () => {
  const renamed = (tokens: string[]) => tokens.map((t) => t.replace(/^WALRUS:/, "WALINET:"));

  it("reads a WALINET step as WALRUS and keeps the token as written", () => {
    const h = parse(renamed(MAP_7T_SPREG));
    expect(h.steps[1]).toEqual({
      key: "WALRUS",
      token: "WALINET:7T_Final@a1b2c3d4,297.2MHz",
      state: "applied",
      walrus: { model: "7T_Final", checkpoint: "a1b2c3d4", field: "297.2MHz" },
    });
    expect(h.steps.map((s) => s.key)).toEqual(parse(MAP_7T_SPREG).steps.map((s) => s.key));
  });

  it.each(["off,protocol", "off,branch", "unknown,not-recorded", "7T_Final@unknown,unknown"])(
    "describes WALINET:%s as the same WALRUS token",
    (value) => {
      expect(words(`WALINET:${value}`)).toEqual(words(`WALRUS:${value}`));
    },
  );

  it("describes the model under the current name", () => {
    expect(words("WALINET:7T_Final@a1b2c3d4,297.2MHz").text).toBe(
      "WALRUS model 7T_Final, weights a1b2c3d4, at 297.2 MHz",
    );
  });
});

describe("parseProcessingHistory, older builds", () => {
  it.each(["WALRUS", "WALINET"])("reads ICE, FIRE, %s and the bare version token", (name) => {
    const h = parse(["ICE", "FIRE", name, "Deep-CRT-MRSI-2026-09-14 main 1a2b3c4"]);
    expect(h.format).toBe("legacy");
    expect(h.origin).toEqual(["ICE", "FIRE"]);
    expect(h.version).toBe("Deep-CRT-MRSI-2026-09-14 main 1a2b3c4");
    expect(h.steps).toEqual([{ key: "WALRUS", token: name, state: "applied", walrus: {} }]);
  });

  it("reads a spectra series that carries only ICE and FIRE", () => {
    const h = parse(["ICE", "FIRE"]);
    expect(h).toMatchObject({ format: "legacy", origin: ["ICE", "FIRE"], steps: [] });
    expect(h.version).toBeUndefined();
  });

  it("reads L2 and passes an unknown bare token through", () => {
    const h = parse(["ICE", "FIRE", "L2", "none", "MYSTERY"]);
    expect(h.steps.map((s) => [s.key, s.state])).toEqual([
      ["L2", "applied"],
      ["MYSTERY", "unparsed"],
    ]);
  });

  it("returns null for a missing or empty list", () => {
    expect(parseProcessingHistory(undefined)).toBeNull();
    expect(parseProcessingHistory([])).toBeNull();
    expect(parseProcessingHistory(["", "  "])).toBeNull();
  });
});

describe("describeStep", () => {
  it("names the B0 source, state and median", () => {
    expect(words(B0)).toEqual({
      label: "B0 correction",
      text: "applied, field map from iMUSICAL, median -3.0 Hz",
      absent: false,
    });
    expect(words("B0:caller,applied").text).toBe("applied before this pipeline");
    expect(words("B0:caller,applied,1.5Hz").text).toBe("applied before this pipeline, measured median 1.5 Hz");
    expect(words("B0:iMUSICAL,not-applied-disabled,12.0Hz")).toEqual({
      label: "B0 correction",
      text: "not applied, correction switched off, field map measured by iMUSICAL, median 12.0 Hz",
      absent: true,
    });
    expect(words("B0:none,not-applied-no-reference").text).toBe(
      "not applied, no reference scan to measure the field from",
    );
  });

  it("names the WALRUS model, weights and field", () => {
    expect(words(W7)).toEqual({
      label: "Water and lipid removal",
      text: "WALRUS model 7T_Final, weights a1b2c3d4, at 297.2 MHz",
      absent: false,
    });
    expect(words("WALRUS:7T_Final@unknown,unknown").text).toBe(
      "WALRUS model 7T_Final, weights not identified, field not recorded",
    );
  });

  it("says why WALRUS did not run", () => {
    expect(words("WALRUS:off,protocol").text).toBe("not applied, not requested by the scan protocol");
    expect(words("WALRUS:off,config").text).toBe("not applied, not enabled in the pipeline configuration");
    expect(words("WALRUS:off,request").text).toBe("not applied, switched off by request");
    expect(words("WALRUS:off,branch")).toEqual({
      label: "Water and lipid removal",
      text: "not applied, this series comes from another branch of the run",
      absent: true,
    });
  });

  it("names lipid suppression and why it did not run", () => {
    expect(words("L2:0.1")).toEqual({ label: "Lipid suppression (L2)", text: "applied, beta 0.1", absent: false });
    expect(words("L2:off").text).toBe("not applied, not requested");
    expect(words("L2:off,branch").text).toBe("not applied, this series comes from another branch of the run");
    expect(words("L2:off,already-combined").text).toBe(
      "not applied, skipped, the input was already coil-combined",
    );
  });

  it("names the fitter, basis and uncertainty kind", () => {
    expect(words("fit:SpatialRegu,basis=7T@297.22MHz,unc=sd")).toEqual({
      label: "Spectral fitting",
      text: "SpatialRegu, basis 7T at 297.22 MHz, uncertainty posterior SD",
      absent: false,
    });
    expect(words("fit:PHIVE,basis=alt-7T@297.22MHz,unc=crlb").text).toBe(
      "PHIVE, basis alt-7T at 297.22 MHz, uncertainty CRLB",
    );
    expect(words("fit:SpatialRegu,basis=3T@123.232MHz,unc=sd,PHIVE-no-basis-at-field").text).toBe(
      "SpatialRegu, basis 3T at 123.232 MHz, uncertainty posterior SD; " +
        "PHIVE was requested too, but has no basis set at this field",
    );
    expect(words("fit:SpatialRegu,basis=unknown,unc=sd+crlb").text).toBe(
      "SpatialRegu, basis not recorded, uncertainty posterior SD and CRLB",
    );
  });

  it("says why no fit ran", () => {
    expect(words("fit:off,protocol").text).toBe("not applied, fitting is switched off in the scan protocol");
    expect(words("fit:off,config").text).toBe("not applied, fitting is switched off in the pipeline configuration");
    expect(words("fit:off,unfitted-series")).toEqual({
      label: "Spectral fitting",
      text: "not applied, this is a spectrum before fitting, no fitter produced it",
      absent: true,
    });
  });

  it("explains series without steps and unrecorded steps", () => {
    expect(words("steps:none,reference-image")).toEqual({
      label: "Processing",
      text: "none: a reference image, the spectral steps do not apply",
      absent: true,
    });
    expect(words("steps:none,measured-map").text).toBe("none: a measured field map, the spectral steps do not apply");
    expect(words("fit:unknown,not-recorded")).toEqual({
      label: "Spectral fitting",
      text: "not recorded by the pipeline",
      absent: true,
    });
  });

  it("shows an unknown key and an unknown reason as written", () => {
    expect(words("denoise:pca,rank=5")).toEqual({ label: "denoise", text: "pca,rank=5", absent: false });
    expect(words("WALRUS:off,disk-full").text).toBe("not applied, disk-full");
  });
});

describe("currentStepNames", () => {
  it("replaces the former name as a whole word only", () => {
    expect(currentStepNames("WALINET model 7T_Final, checkpoint a1b2c3d4")).toBe(
      "WALRUS model 7T_Final, checkpoint a1b2c3d4",
    );
    expect(currentStepNames("WALINET")).toBe("WALRUS");
    expect(currentStepNames("WALRUS model WALINET_7T")).toBe("WALRUS model WALINET_7T");
    expect(currentStepNames("water and lipid removal")).toBe("water and lipid removal");
  });
});

describe("basisWords", () => {
  it("splits the basis name from its field", () => {
    expect(basisWords("7T@297.22MHz")).toBe("basis 7T at 297.22 MHz");
    expect(basisWords("custom")).toBe("basis custom");
    expect(basisWords("unknown")).toBe("basis not recorded");
    expect(basisWords(undefined)).toBe("basis not recorded");
  });
});
