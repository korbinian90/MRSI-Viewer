import { describe, it, expect } from "vitest";
import {
  classify,
  group,
  groupFilesByStudy,
  commonPrefix,
  stripPrefix,
  crossCheckStudy,
  type ClassifiedFile,
} from "./classify";

/** Build a File carrying a webkitRelativePath (read-only native prop). */
function makeFile(name: string, relPath?: string): File {
  const f = new File([], name);
  Object.defineProperty(f, "webkitRelativePath", {
    value: relPath ?? name,
    configurable: true,
  });
  return f;
}

describe("classify (name-based fast path)", () => {
  it("classifies MRSpectroscopy DICOMs to the short array vocabulary", async () => {
    const [r] = await classify([
      makeFile("MRSpectroscopy_csi_fid_v1_Spectra_walinet_00001.dcm"),
    ]);
    expect(r.category).toBe("spectroscopy-dicom");
    expect(r.arrayName).toBe("Spectra_walinet");
  });

  it("classifies windowed spectra DICOMs", async () => {
    const [r] = await classify([
      makeFile("MRSpectroscopy_proto_Spectra_window_L2_00007.dcm"),
    ]);
    expect(r.category).toBe("spectroscopy-dicom");
    expect(r.arrayName).toBe("Spectra_window_L2");
  });

  it("splits EnhancedMRImage into map vs anatomical by name token", async () => {
    const [map, anat] = await classify([
      makeFile("EnhancedMRImage_proto_NAA_CRLB_00001.dcm"),
      makeFile("EnhancedMRImage_proto_PatrefImage_00002.dcm"),
    ]);
    expect(map.category).toBe("map-dicom");
    expect(map.arrayName).toBe("proto_NAA_CRLB");
    expect(anat.category).toBe("anatomical-dicom");
    expect(anat.arrayName).toBe("proto_PatrefImage");
  });

  it("classifies NIfTI by stem", async () => {
    const res = await classify([
      makeFile("Spectra_walinet.nii.gz"),
      makeFile("PatrefImage.nii"),
      makeFile("NAA_amplitude.nii.gz"),
    ]);
    expect(res.map((r) => r.category)).toEqual([
      "spectra-nifti",
      "anatomical-nifti",
      "map-nifti",
    ]);
    expect(res[0].arrayName).toBe("Spectra_walinet");
  });

  it("recognizes sidecars and ignores junk", async () => {
    const res = await classify([
      makeFile("meta.json"),
      makeFile("Spectra_walinet.grid.json"),
      makeFile("scan.icehead"),
    ]);
    expect(res[0].category).toBe("meta-json");
    expect(res[1].category).toBe("grid-sidecar");
    expect(res[1].arrayName).toBe("Spectra_walinet");
    expect(res[2].category).toBe("ignored");
  });
});

describe("commonPrefix / stripPrefix", () => {
  it("finds the token-aware common prefix", () => {
    expect(commonPrefix(["a_b_c", "a_b_d"])).toBe("a_b_");
    expect(commonPrefix(["x", "y"])).toBe("");
    expect(commonPrefix([])).toBe("");
  });
  it("strips a present prefix only", () => {
    expect(stripPrefix("a_b_c", "a_b_")).toBe("c");
    expect(stripPrefix("zzz", "a_b_")).toBe("zzz");
  });
});

describe("group", () => {
  it("buckets classified files by category", () => {
    const cfs: ClassifiedFile[] = [
      { file: makeFile("a"), category: "anatomical-nifti", arrayName: "T1" },
      { file: makeFile("b"), category: "map-nifti", arrayName: "NAA" },
      { file: makeFile("c"), category: "spectra-nifti", arrayName: "Spectra" },
      { file: makeFile("c2"), category: "spectra-nifti", arrayName: "Spectra" },
      { file: makeFile("d"), category: "grid-sidecar", arrayName: "Spectra" },
      { file: makeFile("meta.json"), category: "meta-json" },
      { file: makeFile("x"), category: "ignored" },
    ];
    const g = group(cfs);
    expect(g.anatomicals.size).toBe(1);
    expect(g.maps.size).toBe(1);
    expect(g.spectra.get("Spectra")?.length).toBe(2);
    expect(g.gridSidecars.has("Spectra")).toBe(true);
    expect(g.metaJson).not.toBeNull();
    expect(g.ignored).toBe(1);
  });
});

describe("groupFilesByStudy", () => {
  it("groups by StudyInstanceUID when present", () => {
    const cfs: ClassifiedFile[] = [
      { file: makeFile("a.dcm"), category: "spectroscopy-dicom", studyInstanceUid: "1.2.3" },
      { file: makeFile("b.dcm"), category: "map-dicom", studyInstanceUid: "1.2.3" },
      { file: makeFile("c.dcm"), category: "map-dicom", studyInstanceUid: "9.9.9" },
    ];
    const pkgs = groupFilesByStudy(cfs);
    expect(pkgs.length).toBe(2);
    expect(pkgs.find((p) => p.id === "1.2.3")?.files.length).toBe(2);
  });

  it("falls back to directory grouping without a UID", () => {
    const cfs: ClassifiedFile[] = [
      { file: makeFile("f1.dcm", "patientA/series/f1.dcm"), category: "map-dicom" },
      { file: makeFile("f2.dcm", "patientA/series/f2.dcm"), category: "map-dicom" },
    ];
    const pkgs = groupFilesByStudy(cfs);
    expect(pkgs.length).toBe(1);
    expect(pkgs[0].files.length).toBe(2);
  });
});

describe("crossCheckStudy", () => {
  const dcm = (uid?: string, patientName?: string): ClassifiedFile => ({
    file: makeFile("x.dcm"),
    category: "map-dicom",
    studyInstanceUid: uid,
    patientName,
  });

  it("matches on overlapping StudyInstanceUID", () => {
    const r = crossCheckStudy([dcm("1.2.3")], [dcm("1.2.3")]);
    expect(r.verdict).toBe("match");
  });

  it("flags a mismatch on disjoint UIDs", () => {
    const r = crossCheckStudy([dcm("1.2.3")], [dcm("4.5.6")]);
    expect(r.verdict).toBe("mismatch");
    expect(r.reason).toContain("1.2.3");
    expect(r.reason).toContain("4.5.6");
  });

  it("is unverifiable when one side lacks a UID (DICOM + NIfTI)", () => {
    const nifti: ClassifiedFile = { file: makeFile("Spectra.nii"), category: "spectra-nifti" };
    const r = crossCheckStudy([dcm("1.2.3")], [nifti]);
    expect(r.verdict).toBe("unverifiable");
  });

  it("downgrades to mismatch on differing PatientName without UIDs", () => {
    const r = crossCheckStudy(
      [dcm(undefined, "DOE^JANE")],
      [dcm(undefined, "ROE^RICH")],
    );
    expect(r.verdict).toBe("mismatch");
  });
});
