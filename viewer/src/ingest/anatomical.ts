// Load anatomical references (T1, MPRAGE, PrescanImage, PatrefImage, musical).
//
// DICOM path: convert in-browser to NIfTI via the @niivue/nv-ext-dcm2niix
// extension (wraps the dcm2niix WASM build).
// NIfTI path: pass the file through directly, or its magnitude when it is
// complex (the pipeline writes the PrescanImage complex), which NiiVue cannot read.

import { runDcm2niix } from "./dcm2niix_custom";
import { parseNifti1Header, readNiftiBuffer, readNiftiHeadBuffer } from "./dmi";

const COMPLEX_DATATYPES = new Set([32, 1792]);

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
    const head = parseNifti1Header(await readNiftiHeadBuffer(niftiAlready));
    if (!COMPLEX_DATATYPES.has(head.datatype)) return { name, niftiFile: niftiAlready };
    const magnitude = complexToMagnitude(await readNiftiBuffer(niftiAlready));
    return { name, niftiFile: new File([magnitude!], `${name}.nii`) };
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

/**
 * A complex NIfTI-1 volume (complex64 or complex128) as a float32 magnitude
 * volume with the same header and geometry, or null for any other datatype.
 */
export function complexToMagnitude(buf: ArrayBuffer): ArrayBuffer | null {
  const h = parseNifti1Header(buf);
  if (!COMPLEX_DATATYPES.has(h.datatype)) return null;
  const nd = Math.max(1, Math.min(7, h.dims[0]));
  let n = 1;
  for (let i = 1; i <= nd; i++) n *= Math.max(1, h.dims[i]);
  const out = new ArrayBuffer(352 + n * 4);
  new Uint8Array(out).set(new Uint8Array(buf, 0, 348));
  const dst = new DataView(out);
  const src = new DataView(buf);
  const le = h.little;
  dst.setInt16(70, 16, le);
  dst.setInt16(72, 32, le);
  dst.setFloat32(108, 352, le);
  const off = h.voxOffset || 352;
  const wide = h.datatype === 1792;
  for (let i = 0; i < n; i++) {
    const re = wide ? src.getFloat64(off + 16 * i, le) : src.getFloat32(off + 8 * i, le);
    const im = wide ? src.getFloat64(off + 16 * i + 8, le) : src.getFloat32(off + 8 * i + 4, le);
    dst.setFloat32(352 + 4 * i, Math.hypot(re, im), le);
  }
  return out;
}

/** Whether a NIfTI volume holds only zeros. False for anything unreadable. */
export async function isAllZeroNifti(file: File): Promise<boolean> {
  if (!file.name.endsWith(".nii") && !file.name.endsWith(".nii.gz")) return false;
  try {
    const buf = await readNiftiBuffer(file);
    const h = parseNifti1Header(buf);
    const bytes = new Uint8Array(buf, h.voxOffset || 352);
    return bytes.every((b) => b === 0);
  } catch {
    return false;
  }
}
