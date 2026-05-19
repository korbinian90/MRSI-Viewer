// Classify files in a dropped folder into the categories below.
//
// Stub. Real implementation will:
//   - Distinguish DICOM (read first 132 bytes, check `DICM` magic at offset 128)
//     from NIfTI (read first 4 bytes, check `sizeof_hdr == 348` little-endian or
//     gzip magic `1F 8B` for .nii.gz).
//   - For DICOM, read the SOP class UID and series description to bucket as
//     {anatomical | map | spectroscopy}.
//   - For NIfTI, classify by filename.
//   - Detect `meta.json` and `*.grid.json` sidecars.

export type FileCategory =
  | "anatomical-dicom"
  | "map-dicom"
  | "spectroscopy-dicom"
  | "anatomical-nifti"
  | "map-nifti"
  | "spectra-nifti"
  | "grid-sidecar"
  | "meta-json"
  | "ignored";

export interface ClassifiedFile {
  file: File;
  category: FileCategory;
  // For DICOMs once parsed:
  sopClassUid?: string;
  seriesDescription?: string;
  // For NIfTIs:
  arrayName?: string; // e.g. "NAA_walinet", "Spectra_walinet", "prescan_hom"
}

export function classify(_files: File[]): ClassifiedFile[] {
  throw new Error("classify(): not implemented");
}
