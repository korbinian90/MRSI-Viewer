import { describe, it, expect } from "vitest";
import {
  buildProvenance,
  fromDicom,
  fromMetaJson,
  fromNames,
  fromNiftiMrs,
  hasProvenance,
  parseIsmrmrdMeta,
  versionFromImageComments,
  type DicomProvenanceFields,
  type NiftiMrsProvenance,
} from "./provenance";

// Fixtures follow what the pipeline writes: the ecode-44 header of a
// Spectra.mrs.nii.gz, the study meta.json of the same run, and the tags of a
// FIRE-produced DICOM as read back with pydicom.

const ECODE44: NiftiMrsProvenance = {
  conversionMethod: "deepMRSI",
  processingApplied: [
    { Time: "2026-09-11T10:05:18+00:00", Program: "deepMRSI", Version: "0.1", Method: "Coil combination", Details: "MUSICAL (mrs_utils.coil_combine)" },
    { Time: "2026-09-11T10:05:18+00:00", Program: "deepMRSI", Version: "0.1", Method: "B0 correction", Details: "applied by the caller before this pipeline" },
    { Time: "2026-09-11T10:05:18+00:00", Program: "deepMRSI", Version: "0.1", Method: "Spectral fitting", Details: "gpufit, 7T basis set" },
    { Time: "2026-09-11T10:05:18+00:00", Program: "deepMRSI", Version: "0.1", Method: "Brain masking", Details: "external mask" },
  ],
};

const META_JSON = {
  deep_crt_mrsi_version: "0.1",
  walinet_applied: false,
  lipidSuppression_beta: 0.0,
  ConversionMethod: "deepMRSI",
  SoftwareVersions: "0.1",
  OriginalFile: ["example_csi.dat"],
  ProcessingApplied: ECODE44.processingApplied,
  settings: {
    route: "offline",
    fitting_requested: "gpufit",
    fitting_resolved: "gpufit",
    gpufit_basis: "7T",
    walinet: false,
    walinet_model: "7T_Final",
    b0_correction: true,
    b0_corrected: true,
    lipidSuppression_beta: 0.0,
  },
};

/** A map DICOM: the scanner reconstruction forwards the pipeline's ImageComments. */
const DICOM_MAP: DicomProvenanceFields = {
  seriesDescription: "2d_all_off_NAA_walinet",
  imageType: ["ORIGINAL", "PRIMARY", "M", "NONE"],
  imageComments: "MRSI pipeline (not for clinical use) | Deep-CRT-MRSI-1.4",
  softwareVersions: "syngo MR XA60",
  processingHistory: ["ICE", "FIRE", "WALINET"],
  pipelineImageComments: "MRSI pipeline (not for clinical use) | Deep-CRT-MRSI-1.4",
  sequenceDescriptionAdditional: "NAA_walinet",
};

/** A spectra DICOM: the scanner reconstruction replaced ImageComments with its own string. */
const DICOM_SPECTRA: DicomProvenanceFields = {
  seriesDescription: "2d_all_off_Spectra",
  imageType: ["ORIGINAL", "PRIMARY", "SPECTROSCOPY", "NONE"],
  imageComments: "DEEP_CRT_MRSI dev | git local | recon + FIRE",
  processingHistory: ["ICE", "FIRE"],
  pipelineImageComments: "MRSI pipeline (not for clinical use) | Deep-CRT-MRSI-dev",
  sequenceDescriptionAdditional: "Spectra",
};

const ISMRMRD_XML = `<?xml version="1.0"?>
<ismrmrdMeta>
\t<meta>
\t\t<name>DataRole</name>
\t\t<value>Quantitative</value>
\t</meta>
\t<meta>
\t\t<name>ImageComments</name>
\t\t<value>MRSI pipeline (not for clinical use) | Deep-CRT-MRSI-dev</value>
\t</meta>
\t<meta>
\t\t<name>ImageProcessingHistory</name>
\t\t<value>ICE</value>
\t\t<value>FIRE</value>
\t\t<value>WALINET</value>
\t</meta>
\t<meta>
\t\t<name>SequenceDescriptionAdditional</name>
\t\t<value>NAA_walinet</value>
\t</meta>
</ismrmrdMeta>
`;

describe("fromNiftiMrs", () => {
  it("keeps the steps in order with program, version and details", () => {
    const r = fromNiftiMrs(ECODE44);
    expect(r.steps.map((s) => s.method)).toEqual([
      "Coil combination",
      "B0 correction",
      "Spectral fitting",
      "Brain masking",
    ]);
    expect(r.steps[0]).toMatchObject({ program: "deepMRSI", version: "0.1" });
    expect(r.steps[2].details).toBe("gpufit, 7T basis set");
  });

  it("derives the flags the step list states", () => {
    const { flags } = fromNiftiMrs(ECODE44);
    expect(flags.b0Corrected).toBe(true);
    expect(flags.fitter).toBe("gpufit");
    expect(flags.basis).toBe("7T");
    expect(flags.pipelineVersion).toBe("deepMRSI 0.1");
    // No suppression step in the list: the header does not say either way.
    expect(flags.waterLipidRemoval).toBeUndefined();
  });

  it("reads a WALINET step as the water and lipid removal", () => {
    const { flags } = fromNiftiMrs({
      processingApplied: [
        { Method: "Water and lipid removal", Details: "WALINET model 7T_Final" },
      ],
    });
    expect(flags.waterLipidRemoval).toBe("WALINET model 7T_Final");
  });
});

describe("fromMetaJson", () => {
  it("takes the flags from the resolved settings", () => {
    const { flags, steps } = fromMetaJson(META_JSON);
    expect(steps).toHaveLength(4);
    expect(flags).toEqual({
      b0Corrected: true,
      waterLipidRemoval: "none",
      fitter: "gpufit",
      basis: "7T",
      pipelineVersion: "deepMRSI 0.1",
      sourceFile: "example_csi.dat",
      gitState: undefined,
    });
  });

  it("names the WALINET model and the L2 beta", () => {
    expect(
      fromMetaJson({ settings: { walinet: true, walinet_model: "7T_Final" } }).flags
        .waterLipidRemoval,
    ).toBe("WALINET model 7T_Final");
    expect(
      fromMetaJson({ settings: { walinet: false, lipidSuppression_beta: 1e-5 } }).flags
        .waterLipidRemoval,
    ).toBe("L2, beta=0.00001");
  });

  it("says nothing for a document without provenance keys", () => {
    const { flags, steps } = fromMetaJson({ SpectrometerFrequency: [297.22] });
    expect(steps).toEqual([]);
    expect(Object.values(flags).every((v) => v === undefined)).toBe(true);
  });
});

describe("parseIsmrmrdMeta", () => {
  it("returns every name with all its values", () => {
    const m = parseIsmrmrdMeta(ISMRMRD_XML);
    expect(m.get("ImageProcessingHistory")).toEqual(["ICE", "FIRE", "WALINET"]);
    expect(m.get("SequenceDescriptionAdditional")).toEqual(["NAA_walinet"]);
    expect(m.get("ImageComments")).toEqual([
      "MRSI pipeline (not for clinical use) | Deep-CRT-MRSI-dev",
    ]);
  });
});

describe("versionFromImageComments", () => {
  it("extracts the Deep-CRT-MRSI version token", () => {
    expect(versionFromImageComments(DICOM_MAP.imageComments)).toBe("Deep-CRT-MRSI 1.4");
    expect(versionFromImageComments("Deep-CRT-MRSI-dev")).toBe("Deep-CRT-MRSI dev");
    expect(versionFromImageComments(DICOM_SPECTRA.imageComments)).toBeUndefined();
  });
});

describe("fromDicom", () => {
  it("turns the processing history into steps and reads the version", () => {
    const r = fromDicom(DICOM_MAP);
    expect(r.steps.map((s) => s.method)).toEqual(["ICE", "FIRE", "WALINET"]);
    expect(r.flags.waterLipidRemoval).toBe("WALINET");
    expect(r.flags.pipelineVersion).toBe("Deep-CRT-MRSI 1.4");
    expect(r.flags.b0Corrected).toBeUndefined();
    expect(r.flags.fitter).toBeUndefined();
  });

  it("falls back to the pipeline's copy when the reconstruction overwrote ImageComments", () => {
    const r = fromDicom(DICOM_SPECTRA);
    expect(r.flags.pipelineVersion).toBe("Deep-CRT-MRSI dev");
    expect(r.flags.waterLipidRemoval).toBe("none");
  });

  it("reads the version off the history list of older builds", () => {
    const r = fromDicom({ processingHistory: ["ICE", "FIRE", "Deep-CRT-MRSI-dev"] });
    expect(r.flags.pipelineVersion).toBe("Deep-CRT-MRSI dev");
  });
});

describe("fromNames", () => {
  it("reads the suppression and fitter tokens", () => {
    expect(fromNames(["Spectra", "Spectra_walinet", "NAA_crlb_walinet"]).flags).toEqual({
      waterLipidRemoval: "WALINET",
    });
    expect(fromNames(["Spectra_L2", "NAA_L2"]).flags.waterLipidRemoval).toBe("L2");
    expect(fromNames(["NAA_sd_walinet_spreg"]).flags.fitter).toBe("gpufit");
    expect(fromNames(["NAA/tCr_walinet_phive"]).flags.fitter).toBe("dlfit");
  });

  it("takes an SD map for gpufit, which alone writes one", () => {
    expect(fromNames(["NAA_walinet", "NAA_sd_walinet"]).flags.fitter).toBe("gpufit");
    expect(fromNames(["NAA_walinet", "NAA_crlb_walinet"]).flags.fitter).toBeUndefined();
  });

  it("reports no suppression when no name carries a suffix", () => {
    expect(fromNames(["Spectra", "NAA", "NAA_crlb"]).flags.waterLipidRemoval).toBe("none");
    expect(fromNames([]).flags).toEqual({});
  });
});

describe("buildProvenance", () => {
  it("merges with nifti-mrs > meta.json > dicom > name", () => {
    const rec = buildProvenance({
      niftiMrs: { processingApplied: [{ Method: "Water and lipid removal", Details: "WALINET model X" }] },
      metaJson: META_JSON,
      dicom: DICOM_MAP,
      names: ["Spectra_L2"],
    });
    expect(rec.source).toBe("nifti-mrs");
    // The header's own step list wins over the (longer) meta.json list.
    expect(rec.steps.map((s) => s.method)).toEqual(["Water and lipid removal"]);
    expect(rec.flags.waterLipidRemoval).toBe("WALINET model X");
    // Gaps the header left are filled from meta.json, not from the DICOM.
    expect(rec.flags.pipelineVersion).toBe("deepMRSI 0.1");
    expect(rec.flags.b0Corrected).toBe(true);
    expect(rec.notRecorded).toEqual(["git state"]);
  });

  it("does not give the unsuppressed series the run's WALINET setting", () => {
    // meta.json describes the run, which also produced the WALINET series.
    const run = { ...META_JSON, settings: { ...META_JSON.settings, walinet: true } };
    const raw = buildProvenance({ metaJson: run, names: ["Spectra"], variant: "raw" });
    expect(raw.flags.waterLipidRemoval).toBe("none");
    const shown = buildProvenance({ metaJson: run, names: ["Spectra_walinet"], variant: "walinet" });
    expect(shown.flags.waterLipidRemoval).toBe("WALINET model 7T_Final");
  });

  it("lists what a DICOM study cannot say", () => {
    const rec = buildProvenance({ dicom: DICOM_MAP, names: ["Spectra_walinet", "NAA_walinet"] });
    expect(rec.source).toBe("dicom");
    expect(rec.flags).toEqual({ waterLipidRemoval: "WALINET", pipelineVersion: "Deep-CRT-MRSI 1.4" });
    expect(rec.notRecorded).toEqual([
      "B0 correction",
      "fitter",
      "basis set",
      "source file",
      "git state",
    ]);
  });

  it("uses the names when nothing else is there", () => {
    const rec = buildProvenance({ names: ["Spectra", "NAA"] });
    expect(rec.source).toBe("name");
    expect(rec.steps).toEqual([]);
    expect(rec.flags).toEqual({ waterLipidRemoval: "none" });
    expect(hasProvenance(rec)).toBe(true);
  });

  it("is empty for an empty study", () => {
    const rec = buildProvenance({});
    expect(hasProvenance(rec)).toBe(false);
    expect(rec.notRecorded).toHaveLength(7);
  });
});
