// The image of the spectral view as a NIfTI file to save.

import {
  drawnAffine,
  float32At,
  float32NiftiFile,
  NIFTI_FLOAT32,
  parseNifti1Header,
  readNiftiBuffer,
  spatialDims,
} from "../ingest/nifti";

const DESCRIP_OFFSET = 148;
const DESCRIP_BYTES = 80;

/** `buf` with `text` as its header description, cut to the field's 79 ASCII characters. */
function withDescrip(buf: ArrayBuffer, text: string): ArrayBuffer {
  const bytes = new Uint8Array(buf, DESCRIP_OFFSET, DESCRIP_BYTES);
  bytes.fill(0);
  const ascii = text.replace(/[^\x20-\x7e]/g, "?").slice(0, DESCRIP_BYTES - 1);
  for (let i = 0; i < ascii.length; i++) bytes[i] = ascii.charCodeAt(i);
  return buf;
}

/** A file name for `label`: letters, digits, dots, plus and minus, runs of anything else as "_". */
export function spectralExportName(label: string): string {
  return `${label.replace(/[^A-Za-z0-9.+-]+/g, "_").replace(/^_+|_+$/g, "") || "spectral_image"}.nii`;
}

/**
 * The image on screen as a 3D NIfTI: volume `frame` of the spectral-point file,
 * or, with `frame` null, the band image as it is. Geometry and values are those
 * shown; `descrip` goes into the header.
 */
export async function spectralNifti(file: File, frame: number | null, descrip: string): Promise<ArrayBuffer> {
  const buf = await readNiftiBuffer(file);
  const h = parseNifti1Header(buf);
  if (frame === null) return withDescrip(buf.slice(0), descrip);
  const dims = spatialDims(h);
  const n = dims[0] * dims[1] * dims[2];
  const frames = Math.max(1, h.dims[4] ?? 1);
  if (h.datatype !== NIFTI_FLOAT32.code) throw new Error(`spectral image of datatype ${h.datatype}, not float32`);
  if (!Number.isInteger(frame) || frame < 0 || frame >= frames) throw new Error(`frame ${frame} of ${frames}`);
  const data = float32At(buf, h.voxOffset + frame * n * 4, n, h.little);
  const out = await float32NiftiFile(data, dims, drawnAffine(buf), "frame").arrayBuffer();
  return withDescrip(out, descrip);
}
