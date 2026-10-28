// Load anatomical references (T1, MPRAGE, PrescanImage, PatrefImage, musical).
//
// DICOM path: convert in-browser to NIfTI with the dcm2niix WASM build of
// @niivue/dcm2niix (dcm2niix_custom.ts).
// NIfTI path: pass the file through directly, or its magnitude when it is
// complex (the pipeline writes the PrescanImage complex), which NiiVue cannot read.
// MINC path: convert as a MINC map is converted (a Part2 map offered as base).

import { runDcm2niix } from "./dcm2niix_custom";
import { mincToNifti } from "./map";
import {
  COMPLEX_DATATYPES,
  float32At,
  isGzip,
  NIFTI_HEADER_BYTES,
  parseNifti1Header,
  readNiftiBuffer,
  readNiftiHeadBuffer,
  voxelCount,
  withFloat32Data,
} from "./nifti";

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
    // What this reader cannot parse (NIfTI-2, say) goes to NiiVue as it is.
    let datatype: number;
    try {
      datatype = parseNifti1Header(await readNiftiHeadBuffer(niftiAlready)).datatype;
    } catch {
      return { name, niftiFile: niftiAlready };
    }
    if (!COMPLEX_DATATYPES.has(datatype)) return { name, niftiFile: niftiAlready };
    const magnitude = complexToMagnitude(await readNiftiBuffer(niftiAlready));
    return { name, niftiFile: new File([magnitude!], `${name}.nii`) };
  }

  const minc = files.find((f) => f.name.endsWith(".mnc"));
  const others = files.filter((f) => !f.name.endsWith(".mnc"));
  if (minc) {
    try {
      return { name, niftiFile: await mincToNifti(minc) };
    } catch (error) {
      // An unreadable MINC file must not hide a DICOM series beside it.
      if (others.length === 0) throw error;
    }
  }

  // Otherwise, treat the file list as a DICOM series.
  const out = await runDcm2niix(others);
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
  const n = voxelCount(h);
  const off = h.voxOffset || NIFTI_HEADER_BYTES;
  const mag = new Float32Array(n);
  if (h.datatype === 1792) {
    const dv = new DataView(buf);
    for (let i = 0; i < n; i++) {
      mag[i] = Math.hypot(dv.getFloat64(off + 16 * i, h.little), dv.getFloat64(off + 16 * i + 8, h.little));
    }
  } else {
    const c = float32At(buf, off, 2 * n, h.little);
    for (let i = 0; i < n; i++) mag[i] = Math.hypot(c[2 * i], c[2 * i + 1]);
  }
  return withFloat32Data(buf, h, mag);
}

/** Whether a NIfTI volume holds only zeros. Streams the (inflated) file and
 *  stops at the first non-zero data byte, so a volume with data costs a few
 *  chunks. False for anything unreadable, and beyond 64 MB inflated. */
export async function isAllZeroNifti(file: File): Promise<boolean> {
  if (!file.name.endsWith(".nii") && !file.name.endsWith(".nii.gz")) return false;
  try {
    const voxOffset = parseNifti1Header(await readNiftiHeadBuffer(file)).voxOffset || NIFTI_HEADER_BYTES;
    const gzipped = isGzip(new Uint8Array(await file.slice(0, 2).arrayBuffer()));
    const stream = gzipped ? file.stream().pipeThrough(new DecompressionStream("gzip")) : file.stream();
    const reader = stream.getReader();
    let seen = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return seen >= voxOffset;
      // An all-zero volume is read to the end, so the scan stops at a budget.
      if (seen > 64 * 1024 * 1024) {
        await reader.cancel();
        return false;
      }
      const skip = Math.max(0, voxOffset - seen);
      seen += value.length;
      for (let i = skip; i < value.length; i++) {
        if (value[i] !== 0) {
          await reader.cancel();
          return false;
        }
      }
    }
  } catch {
    return false;
  }
}
