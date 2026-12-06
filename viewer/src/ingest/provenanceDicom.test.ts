import { describe, it, expect } from "vitest";
import { cachedDicomProvenance, readDicomProvenance } from "./provenanceDicom";
import { ascii, bytes, el, elLong, fileFromBytes, part10, sq1, sqItem } from "./dicomFixture";

// The layout FIRE-produced files have: standard tags at top level, and in each
// per-frame functional group a Siemens SDI private block whose (0021,xx84)
// holds the ISMRMRD meta XML.
const XML =
  '<?xml version="1.0"?>\n<ismrmrdMeta>\n' +
  "\t<meta>\n\t\t<name>ImageComments</name>\n\t\t<value>MRSI pipeline (not for clinical use) | Deep-CRT-MRSI-dev</value>\n\t</meta>\n" +
  "\t<meta>\n\t\t<name>ImageProcessingHistory</name>\n\t\t<value>ICE</value>\n\t\t<value>FIRE</value>\n\t\t<value>WALINET</value>\n\t</meta>\n" +
  "\t<meta>\n\t\t<name>SequenceDescriptionAdditional</name>\n\t\t<value>Spectra_walinet</value>\n\t</meta>\n" +
  "</ismrmrdMeta>\n";

function fireFile(opts: { imageComments: string; withXml: boolean }): File {
  const sdi = opts.withXml
    ? bytes(
        el(0x0021, 0x0011, "LO", ascii("SIEMENS MR SDI 02")), // private creator, block 0x11
        sq1(0x0021, 0x11fe, elLong(0x0021, 0x1184, "UT", ascii(XML))),
      )
    : [];
  const perFrame = elLong(0x5200, 0x9230, "SQ", sqItem(sdi));
  const dataset = bytes(
    el(0x0008, 0x0008, "CS", ascii("ORIGINAL\\PRIMARY\\SPECTROSCOPY\\NONE")),
    el(0x0008, 0x0016, "UI", ascii("1.2.840.10008.5.1.4.1.1.4.2\0")),
    el(0x0008, 0x103e, "LO", ascii("2d_all_off_Spectra_walinet")),
    el(0x0018, 0x1020, "LO", ascii("syngo MR XA60")),
    el(0x0020, 0x4000, "LT", ascii(opts.imageComments)),
    perFrame,
    elLong(0x5600, 0x0020, "OF", new Array(16).fill(0)),
  );
  return fileFromBytes("MRSpectroscopy_2d_all_off_Spectra_walinet_00041.dcm", part10(dataset));
}

describe("readDicomProvenance", () => {
  it("reads the standard tags and the pipeline meta from the SDI block", async () => {
    const f = fireFile({
      imageComments: "DEEP_CRT_MRSI dev | git local | recon + FIRE",
      withXml: true,
    });
    const r = await readDicomProvenance(f);
    expect(r).toEqual({
      imageType: ["ORIGINAL", "PRIMARY", "SPECTROSCOPY", "NONE"],
      seriesDescription: "2d_all_off_Spectra_walinet",
      imageComments: "DEEP_CRT_MRSI dev | git local | recon + FIRE",
      softwareVersions: "syngo MR XA60",
      processingHistory: ["ICE", "FIRE", "WALINET"],
      pipelineImageComments: "MRSI pipeline (not for clinical use) | Deep-CRT-MRSI-dev",
      sequenceDescriptionAdditional: "Spectra_walinet",
    });
  });

  it("leaves the meta fields unset when the SDI block is missing", async () => {
    const r = await readDicomProvenance(fireFile({ imageComments: "x", withXml: false }));
    expect(r?.imageComments).toBe("x");
    expect(r?.processingHistory).toBeUndefined();
    expect(r?.pipelineImageComments).toBeUndefined();
  });

  it("returns null for a file that is not DICOM", async () => {
    const r = await readDicomProvenance(fileFromBytes("notes.txt", Uint8Array.from(ascii("hello"))));
    expect(r).toBeNull();
  });
});

describe("cachedDicomProvenance", () => {
  it("reads a file once and gives the same answer again", async () => {
    const f = fireFile({ imageComments: "recon + FIRE", withXml: false });
    const first = cachedDicomProvenance(f);
    expect(cachedDicomProvenance(f)).toBe(first);
    expect((await first)?.imageComments).toBe("recon + FIRE");
  });

  it("gives null without a file, for a NIfTI file and for a file that is not DICOM", async () => {
    expect(await cachedDicomProvenance(null)).toBeNull();
    expect(await cachedDicomProvenance(new File([new Uint8Array(400)], "Spectra.nii.gz"))).toBeNull();
    expect(await cachedDicomProvenance(new File([new Uint8Array(400)], "notes.dcm"))).toBeNull();
  });
});
