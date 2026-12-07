// The file of a map on screen, read once for the panels that summarise it
// (ROI statistics, profiles); `shownMapField` takes the volume shown from it.

import { readNiftiBuffer } from "../ingest/nifti";

const read = new WeakMap<File, Promise<ArrayBuffer>>();

/** The bytes of map `file`; a failed read is tried again next time. */
export function mapBuffer(file: File): Promise<ArrayBuffer> {
  let hit = read.get(file);
  if (!hit) {
    hit = readNiftiBuffer(file);
    hit.catch(() => read.delete(file));
    read.set(file, hit);
  }
  return hit;
}
