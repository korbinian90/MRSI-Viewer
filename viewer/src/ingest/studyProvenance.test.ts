import { describe, it, expect } from "vitest";
import type { ClassifiedFile, ClassifiedStudy, FileCategory } from "./classify";
import { ascii, bytes, el, elLong, fileFromBytes, part10 } from "./dicomFixture";
import { studyProvenance } from "./studyProvenance";

function study(over: Partial<ClassifiedStudy>): ClassifiedStudy {
  return {
    anatomicals: new Map(),
    maps: new Map(),
    spectra: new Map(),
    b0Reference: [],
    gridSidecars: new Map(),
    niftiMrs: new Map(),
    lcmodelCoords: [],
    lcmodelTables: [],
    lcmodelParams: null,
    metaJson: null,
    ignored: 0,
    ...over,
  };
}

const cf = (file: File, category: FileCategory): ClassifiedFile => ({ file, category });
const nifti = (name: string, category: FileCategory) => [cf(new File([], `${name}.nii.gz`), category)] as const;

/** A DICOM carrying only ImageComments. */
function dicom(name: string, comments: string): File {
  const dataset = bytes(
    el(0x0008, 0x0016, "UI", ascii("1.2.840.10008.5.1.4.1.1.4.2\0")),
    el(0x0020, 0x4000, "LT", ascii(comments)),
    elLong(0x5600, 0x0020, "OF", new Array(16).fill(0)),
  );
  return fileFromBytes(`${name}.dcm`, part10(dataset));
}

describe("studyProvenance", () => {
  it("takes the suppression from meta.json before the series names", async () => {
    const meta = { settings: { walrus: true, walrus_model: "v2" }, SoftwareVersions: "1.4" };
    const g = study({
      spectra: new Map([
        ["Spectra_walrus", [...nifti("Spectra_walrus", "spectra-nifti")]],
        ["Spectra", [...nifti("Spectra", "spectra-nifti")]],
      ]),
      metaJson: cf(new File([JSON.stringify(meta)], "meta.json"), "meta-json"),
    });
    const rec = await studyProvenance(g, "walrus", null, []);
    expect(rec.source).toBe("meta.json");
    expect(rec.flags.waterLipidRemoval).toBe("WALRUS model v2");
    expect(rec.flags.pipelineVersion).toBe("1.4");
  });

  it("reads only the names of the variant and fitter shown", async () => {
    const g = study({
      spectra: new Map([
        ["Spectra_L2", [...nifti("Spectra_L2", "spectra-nifti")]],
        ["Spectra_walrus", [...nifti("Spectra_walrus", "spectra-nifti")]],
      ]),
      maps: new Map([
        ["NAA_walrus_spreg", [...nifti("NAA_walrus_spreg", "map-nifti")]],
        ["NAA_L2_phive", [...nifti("NAA_L2_phive", "map-nifti")]],
        ["NAA_L2_spreg", [...nifti("NAA_L2_spreg", "map-nifti")]],
      ]),
    });
    const rec = await studyProvenance(g, "L2", "phive", []);
    expect(rec.source).toBe("name");
    expect(rec.flags.waterLipidRemoval).toBe("L2");
    expect(rec.flags.fitter).toBe("dlfit");
  });

  it("takes the pipeline version from a map of the variant, not the scanner's spectra comment", async () => {
    const g = study({
      spectra: new Map([["Spectra_walrus", [cf(dicom("spectra", "scanner reconstruction"), "spectroscopy-dicom")]]]),
      maps: new Map([
        ["NAA_L2", [cf(dicom("naa_l2", "pipeline | Deep-CRT-MRSI-9.9"), "map-dicom")]],
        ["NAA_walrus", [cf(dicom("naa_walrus", "pipeline | Deep-CRT-MRSI-1.2"), "map-dicom")]],
      ]),
    });
    const rec = await studyProvenance(g, "walrus", null, []);
    expect(rec.source).toBe("dicom");
    expect(rec.flags.pipelineVersion).toBe("Deep-CRT-MRSI 1.2");
  });

  it("falls back to the first spectra series when the variant has none", async () => {
    const meta = { settings: { b0_corrected: true } };
    const g = study({
      spectra: new Map([["Spectra_L2", [...nifti("Spectra_L2", "spectra-nifti")]]]),
      metaJson: cf(new File([JSON.stringify(meta)], "meta.json"), "meta-json"),
    });
    const rec = await studyProvenance(g, "walrus", null, []);
    expect(rec.flags.b0Corrected).toBe(true);
  });

  it("ignores a meta.json that does not parse", async () => {
    const g = study({
      spectra: new Map([["Spectra", [...nifti("Spectra", "spectra-nifti")]]]),
      metaJson: cf(new File(["{not json"], "meta.json"), "meta-json"),
    });
    const rec = await studyProvenance(g, "raw", null, []);
    expect(rec.source).toBe("name");
    expect(rec.flags.waterLipidRemoval).toBe("none");
  });
});
