// Load anatomical references (T1, MPRAGE, PrescanImage, PatrefImage, musical).
//
// DICOM path: convert in-browser to NIfTI via the @niivue/nv-ext-dcm2niix
// extension (wraps the dcm2niix WASM build).
// NIfTI path: pass the file through directly.

import { runDcm2niix } from "@niivue/nv-ext-dcm2niix";

export interface AnatomicalVolume {
  name: string;
  /** File ready to hand to NiiVue's `loadVolumes` (NIfTI .nii or .nii.gz). */
  niftiFile: File;
}

export async function loadAnatomical(
  files: File[],
  name: string,
): Promise<AnatomicalVolume> {
  if (files.length === 0) {
    throw new Error(`loadAnatomical(${name}): no files provided`);
  }

  // If the input is already NIfTI, return it directly.
  const niftiAlready = files.find(
    (f) => f.name.endsWith(".nii") || f.name.endsWith(".nii.gz"),
  );
  if (niftiAlready) {
    return { name, niftiFile: niftiAlready };
  }

  // Otherwise, treat the file list as a DICOM series.
  const out = await runDcm2niix(files);
  if (out.length === 0) {
    throw new Error(`loadAnatomical(${name}): dcm2niix produced no NIfTI output`);
  }
  // dcm2niix may emit multiple NIfTI files for multi-series input; for a
  // single-series anatomical we take the first.
  return { name, niftiFile: out[0] };
}
