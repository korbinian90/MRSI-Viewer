import { describe, it, expect } from "vitest";
import { EVERY_SOURCE, mapLabels, mapSources } from "./mapSources";

const FITTERS = { phive: "PHIVE", spreg: "SpatialRegu" } as const;

describe("mapSources", () => {
  it("takes a Part1 run's map folders as the sources, LCModel after the deep fitters", () => {
    const { sources, sourceOf } = mapSources(
      [
        { name: "NAA_walrus_lcmodel_clip", folder: "QualityAndOutlier_Clip" },
        { name: "NAA_walrus_spreg", folder: "Orig_SpatialRegu" },
        { name: "NAA_walrus_phive", folder: "Orig_PHIVE" },
        { name: "NAA_walrus_lcmodel", folder: "Orig" },
        { name: "B0map_Hz" },
      ],
      FITTERS,
    );
    expect(sources.map((s) => s.label)).toEqual([
      "PHIVE",
      "SpatialRegu",
      "LCModel",
      "LCModel, quality and outlier clipped",
    ]);
    expect(sourceOf.get("NAA_walrus_lcmodel_clip")).toBe("folder:QualityAndOutlier_Clip");
    expect(sourceOf.get("B0map_Hz")).toBe(EVERY_SOURCE);
  });

  it("puts a map from outside a run's map folders under other maps, unless its name says whose it is", () => {
    const { sources, sourceOf } = mapSources(
      [
        { name: "NAA_walrus_phive", folder: "Orig_PHIVE" },
        { name: "NAA_walrus_spreg", folder: "Orig_SpatialRegu" },
        { name: "NAA_walrus_phive (DICOM)" },
        { name: "NAA_walrus_spreg (DICOM)" },
        { name: "NAA_Cr_ratio" },
      ],
      FITTERS,
    );
    expect(sources.map((s) => s.label)).toEqual([
      "PHIVE",
      "SpatialRegu",
      "WALRUS, PHIVE",
      "WALRUS, SpatialRegu",
      "Other maps",
    ]);
    expect(sourceOf.get("NAA_Cr_ratio")).toBe("other");
    expect(sourceOf.get("NAA_walrus_phive (DICOM)")).not.toBe(sourceOf.get("NAA_walrus_spreg (DICOM)"));
  });

  it("takes the suppression and fitter in the names as the sources of one-folder outputs", () => {
    const { sources, sourceOf } = mapSources(
      [
        { name: "proto_NAA" },
        { name: "proto_NAA_walrus_spreg" },
        { name: "proto_NAA_walrus_phive" },
        { name: "proto_NAA_crlb_walrus_phive (DICOM)" },
        { name: "proto_NAA_L2" },
      ],
      FITTERS,
    );
    expect(sources.map((s) => s.label)).toEqual(["WALRUS, PHIVE", "WALRUS, SpatialRegu", "L2", "no suppression"]);
    expect(sourceOf.get("proto_NAA_crlb_walrus_phive (DICOM)")).toBe(sourceOf.get("proto_NAA_walrus_phive"));
  });
});

describe("mapLabels", () => {
  it("drops the shared protocol prefix, the suppression and the fitter, and keeps the markers", () => {
    const labels = mapLabels([
      "csi_fid_proto_NAA_walrus_phive",
      "csi_fid_proto_NAA_crlb_walrus_phive",
      "csi_fid_proto_NAA_sd_walrus_phive (DICOM)",
      "csi_fid_proto_Glu_tCr_walrus_phive",
    ]).map((e) => e.label);
    expect(labels).toEqual(["Glu_tCr", "NAA", "NAA_CRLB", "NAA_SD (DICOM)"]);
  });

  it("drops the prefix the whole study shares, also from a source with one map", () => {
    const study = ["proto_NAA_walrus_phive", "proto_Cr_walrus_phive", "proto_NAA_L2", "B0map_Hz", "B0map_Hz (DICOM)"];
    const fitted = study.filter((n) => !n.startsWith("B0map"));
    expect(mapLabels(["proto_NAA_L2", "B0map_Hz", "B0map_Hz (DICOM)"], [fitted]).map((e) => e.label)).toEqual([
      "B0map_Hz",
      "B0map_Hz (DICOM)",
      "NAA",
    ]);
  });

  it("falls back to the source's own prefix when the study's maps share none", () => {
    const source = ["proto_NAA_walrus_phive", "proto_Cr_walrus_phive"];
    expect(mapLabels(source, [[...source, "NAA_tCr"], source]).map((e) => e.label)).toEqual(["Cr", "NAA"]);
  });

  it("keeps both names of tCho/tNAA, also when every map starts with tCho", () => {
    expect(mapLabels(["proto_tCho/tNAA_walrus", "proto_tNAA_walrus"]).map((e) => e.label)).toEqual([
      "tCho/tNAA",
      "tNAA",
    ]);
    const labels = mapLabels(["tCho_tNAA_walrus_phive", "tCho_crlb_walrus_phive"]);
    expect(labels.find((e) => e.name.startsWith("tCho_tNAA"))?.label).toBe("tCho_tNAA");
    expect(mapLabels(["tCho_tNAA_walrus", "tCho_tNAA_walrus (DICOM)", "tCho_tCr"]).map((e) => e.label)).toContain(
      "tCho_tNAA (DICOM)",
    );
  });

  it("names Part2's LCModel maps by metabolite alone", () => {
    expect(mapLabels(["Cr+PCr_walrus_lcmodel_clip", "Cr+PCr_sd_walrus_lcmodel_clip"]).map((e) => e.label)).toEqual([
      "Cr+PCr",
      "Cr+PCr_SD",
    ]);
  });
});
