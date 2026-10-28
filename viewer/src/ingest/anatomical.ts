// Load anatomical references (T1, MPRAGE, PrescanImage, PatrefImage, musical)
// by imageToNifti, taking the magnitude of a complex NIfTI (the pipeline writes
// the PrescanImage complex), which NiiVue cannot read.

import type { Vec3 } from "./affine";
import type { ImageGeometry } from "./halfVoxel";
import { imageToNifti } from "./imageNifti";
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
  geometry?: ImageGeometry;
}

export async function loadAnatomical(
  files: File[],
  name: string,
  spectraCentre: Vec3 | null = null,
): Promise<AnatomicalVolume> {
  const image = await imageToNifti(files, name, spectraCentre);
  if (!image.given) return { name, niftiFile: image.file, geometry: image.geometry };
  // What this reader cannot parse (NIfTI-2, say) goes to NiiVue as it is.
  let datatype: number;
  try {
    datatype = parseNifti1Header(await readNiftiHeadBuffer(image.file)).datatype;
  } catch {
    return { name, niftiFile: image.file };
  }
  if (!COMPLEX_DATATYPES.has(datatype)) return { name, niftiFile: image.file };
  const magnitude = complexToMagnitude(await readNiftiBuffer(image.file));
  return { name, niftiFile: new File([magnitude!], `${name}.nii`) };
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
