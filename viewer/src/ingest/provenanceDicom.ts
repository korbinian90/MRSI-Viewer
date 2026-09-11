// Read the provenance tags of a FIRE-produced DICOM (map or spectra series).
//
// The standard tags are ImageType (0008,0008), SeriesDescription (0008,103E),
// ImageComments (0020,4000) and SoftwareVersions (0018,1020). ImageComments is
// where the pipeline puts its version; the scanner forwards it for maps but replaces
// it on spectra series with its own string. The pipeline's copy survives in
// the ISMRMRD meta XML stored in the Siemens SDI private block of
// each per-frame functional group, together with ImageProcessingHistory and
// SequenceDescriptionAdditional, so that block is read as well.

import dicomParser, { type DataSet } from "dicom-parser";
import { extractSdiXml } from "./spectra";
import { parseIsmrmrdMeta, type DicomProvenanceFields } from "./provenance";

// The functional groups precede the pixel or spectroscopy data, and a slice of
// this size holds them for a multi-frame series of any practical frame count.
const HEAD_BYTES = 4 * 1024 * 1024;

/** Null when the file is not a parseable DICOM. */
export async function readDicomProvenance(file: File): Promise<DicomProvenanceFields | null> {
  const head = new Uint8Array(await file.slice(0, Math.min(file.size, HEAD_BYTES)).arrayBuffer());
  let ds: DataSet;
  try {
    ds = dicomParser.parseDicom(head, { untilTag: "x56000020" });
  } catch (e: unknown) {
    const maybe = (e as { dataSet?: DataSet }).dataSet;
    if (!maybe) return null;
    ds = maybe;
  }
  const out: DicomProvenanceFields = {};
  const imageType = ds.string("x00080008");
  if (imageType) out.imageType = imageType.split("\\").map((t) => t.trim());
  out.seriesDescription = ds.string("x0008103e")?.trim() || undefined;
  out.imageComments = ds.string("x00204000")?.trim() || undefined;
  out.softwareVersions = ds.string("x00181020")?.trim() || undefined;

  const xml = extractSdiXml(ds.elements["x52009230"]?.items?.[0]?.dataSet);
  if (xml) {
    const meta = parseIsmrmrdMeta(xml);
    out.processingHistory = meta.get("ImageProcessingHistory");
    out.pipelineImageComments = meta.get("ImageComments")?.[0];
    out.sequenceDescriptionAdditional = meta.get("SequenceDescriptionAdditional")?.[0];
  }
  return out;
}
