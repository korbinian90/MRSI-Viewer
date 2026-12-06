// Read the provenance tags of a FIRE-produced DICOM (map or spectra series).
//
// The standard tags are ImageType (0008,0008), SeriesDescription (0008,103E),
// ImageComments (0020,4000) and SoftwareVersions (0018,1020). ImageComments is
// where the pipeline puts its version; the scanner forwards it for maps but replaces
// it on spectra series with its own string. The pipeline's copy survives in
// the ISMRMRD meta XML stored in the Siemens SDI private block of
// each per-frame functional group, together with ImageProcessingHistory and
// SequenceDescriptionAdditional, so that block is read as well.

import { firstFrameSdiXml, parseDicomHead } from "./dicomHead";
import { parseIsmrmrdMeta } from "./dicomHead";
import type { DicomProvenanceFields } from "./provenance";

// The functional groups precede the pixel or spectroscopy data, and a slice of
// this size holds them for a multi-frame series of any practical frame count.
const HEAD_BYTES = 4 * 1024 * 1024;

/** Null when the file is not a parseable DICOM. */
export async function readDicomProvenance(file: File): Promise<DicomProvenanceFields | null> {
  const ds = await parseDicomHead(file, HEAD_BYTES);
  if (!ds) return null;
  const out: DicomProvenanceFields = {};
  const imageType = ds.string("x00080008");
  if (imageType) out.imageType = imageType.split("\\").map((t) => t.trim());
  out.seriesDescription = ds.string("x0008103e")?.trim() || undefined;
  out.imageComments = ds.string("x00204000")?.trim() || undefined;
  out.softwareVersions = ds.string("x00181020")?.trim() || undefined;

  const xml = firstFrameSdiXml(ds);
  if (xml) {
    const meta = parseIsmrmrdMeta(xml);
    out.processingHistory = meta.get("ImageProcessingHistory");
    out.pipelineImageComments = meta.get("ImageComments")?.[0];
    out.sequenceDescriptionAdditional = meta.get("SequenceDescriptionAdditional")?.[0];
  }
  return out;
}

// A spectra DICOM header read costs a few MB, and the panel asks again
// whenever the map or the checked series change.
const cache = new WeakMap<File, Promise<DicomProvenanceFields | null>>();

/** readDicomProvenance once per file; null for no file, a NIfTI file or a failed read. */
export function cachedDicomProvenance(file: File | null | undefined): Promise<DicomProvenanceFields | null> {
  if (!file || file.name.endsWith(".nii") || file.name.endsWith(".nii.gz")) return Promise.resolve(null);
  let hit = cache.get(file);
  if (!hit) {
    hit = readDicomProvenance(file).catch(() => null);
    cache.set(file, hit);
  }
  return hit;
}
