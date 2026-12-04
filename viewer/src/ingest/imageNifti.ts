// An image series (NIfTI or DICOM) as a NIfTI-1 file NiiVue can load.
// DICOM goes through the dcm2niix WASM build of @niivue/dcm2niix
// (dcm2niix_custom.ts) and is then checked against the spectra grid.

import type { Vec3 } from "./affine";
import { runDcm2niix } from "./dcm2niix_custom";
import { imageShift, type ImageGeometry } from "./halfVoxel";
import { shiftNiftiFile } from "./nifti";

/** The format a series was stored in. */
export type ImageSource = "nifti" | "dicom";

export interface ImageNifti {
  file: File;
  source: ImageSource;
  /** True when the series already was NIfTI and `file` is that file. */
  given: boolean;
  geometry?: ImageGeometry;
}

/**
 * The series' NIfTI file: the one it holds, else its DICOM files converted and
 * checked against `spectraCentre`, the centre of the study's spectroscopy grid
 * (null when there is none). MINC files are not read.
 */
export async function imageToNifti(files: File[], name: string, spectraCentre: Vec3 | null): Promise<ImageNifti> {
  if (files.length === 0) throw new Error(`${name}: no files provided`);
  const nifti = files.find((f) => /\.nii(\.gz)?$/.test(f.name));
  if (nifti) return { file: nifti, source: "nifti", given: true };

  const others = files.filter((f) => !f.name.endsWith(".mnc"));
  if (others.length === 0) {
    throw new Error(`${files[0].name}: MINC files are not supported; load the map as NIfTI or DICOM`);
  }

  const out = await runDcm2niix(others);
  if (out.length === 0) throw new Error(`${name}: dcm2niix produced no NIfTI output`);
  // A multi-series input gives several files; the series is the first.
  const { shift, geometry } = await imageShift(others, spectraCentre);
  return { file: shift ? await shiftNiftiFile(out[0], shift) : out[0], source: "dicom", given: false, geometry };
}
