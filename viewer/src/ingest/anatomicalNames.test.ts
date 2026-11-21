import { describe, expect, it } from "vitest";
import { anatomicalLabel, firstMap, preferredAnatomical, spectraGridAnatomical } from "./anatomicalNames";
import { group, type ClassifiedFile } from "./classify";

const cf = (name: string, category: ClassifiedFile["category"]): ClassifiedFile => ({
  file: new File([], `${name}.dcm`),
  category,
  arrayName: name,
});

const study = group([
  cf("proto_PatrefImage", "anatomical-dicom"),
  cf("proto_PrescanImage_hom", "anatomical-dicom"),
  cf("proto_PrescanImage", "anatomical-dicom"),
  cf("proto_NAA", "map-dicom"),
]);

describe("anatomicalNames", () => {
  it("opens the preferred base image that is not empty", () => {
    expect(preferredAnatomical(study, new Set())?.[0]).toBe("proto_PrescanImage_hom");
    expect(preferredAnatomical(study, new Set(["proto_PrescanImage_hom"]))?.[0]).toBe("proto_PrescanImage");
  });

  it("opens an MP2RAGE on its UNI image, after the pipeline's own images", () => {
    const mp2rage = [cf("INV2", "anatomical-dicom"), cf("UNI_Images", "anatomical-dicom")];
    expect(preferredAnatomical(group(mp2rage), new Set())?.[0]).toBe("UNI_Images");
    const withPatref = group([...mp2rage, cf("proto_PatrefImage", "anatomical-dicom")]);
    expect(preferredAnatomical(withPatref, new Set())?.[0]).toBe("proto_PatrefImage");
  });

  it("maps picks through the PatrefImage, never the PrescanImage", () => {
    expect(spectraGridAnatomical(study)?.[1][0].file.name).toBe("proto_PatrefImage.dcm");
    expect(spectraGridAnatomical(group([cf("proto_PrescanImage", "anatomical-dicom")]))).toBeNull();
  });

  it("never maps picks through an image of another scan", () => {
    const g = group([
      { ...cf("Spectra", "spectroscopy-dicom"), protocolName: "csi" },
      { ...cf("patref", "map-dicom"), protocolName: "other" },
    ]);
    expect([...g.anatomicals.keys()]).toEqual(["patref"]);
    expect(spectraGridAnatomical(g)).toBeNull();
  });

  it("falls back to the first map and labels by the recognisable tail", () => {
    expect(firstMap(study)?.[0]).toBe("proto_NAA");
    expect(anatomicalLabel("csi_fid_SampleCrt_PrescanImage_hom")).toBe("PrescanImage_hom");
    expect(anatomicalLabel("T1w")).toBe("T1w");
  });
});
