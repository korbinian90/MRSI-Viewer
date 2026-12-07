// A study put together from parts: files added to a loaded study. Several
// series names depend on the rest of the study (a Part1 run's fitters and
// Parameters.mat, a suppression branch named only on its spectra), so an
// addition classifies the whole study again, and the result is the study one
// load of all the files would have given.

import { classify, type ClassifiedFile } from "./classify";

/** The folder a file was chosen in, "" for a loose file. */
function parentFolder(file: File): string {
  const parts = (file.webkitRelativePath || "").split("/");
  return parts.length > 1 ? parts[parts.length - 2] : "";
}

const identity = (f: File) => `${f.name}|${f.size}|${f.lastModified}`;

/** Whether `b` is the file `a` chosen again, from another selection: the same name,
 *  size and time, in a folder of the same name unless one of them came loose. */
export function sameFile(a: File, b: File): boolean {
  if (a === b) return true;
  if (identity(a) !== identity(b)) return false;
  const fa = parentFolder(a);
  const fb = parentFolder(b);
  return fa === fb || fa === "" || fb === "";
}

export interface StudyAddition {
  /** Every file of the study, the added ones last. Unread files stay: what a file
   *  is can depend on files added later (Part1's processed spectra on Parameters.mat). */
  files: ClassifiedFile[];
  /** The added files the study did not hold yet and that are readable. */
  incoming: ClassifiedFile[];
  /** Added files the study already held, or that came twice in the addition. */
  duplicates: number;
}

/** The study `existing` with the files `added`, all classified together. */
export async function addToStudy(existing: ClassifiedFile[], added: File[]): Promise<StudyAddition> {
  const held = new Map<string, File[]>();
  const hold = (f: File) => held.set(identity(f), [...(held.get(identity(f)) ?? []), f]);
  existing.forEach((cf) => hold(cf.file));
  // A file is also dropped twice when a folder and its subfolder are dropped together.
  const fresh = added.filter((f) => {
    if ((held.get(identity(f)) ?? []).some((h) => sameFile(h, f))) return false;
    hold(f);
    return true;
  });
  const all = await classify([...existing.map((cf) => cf.file), ...fresh]);
  return {
    files: all,
    incoming: all.slice(existing.length).filter((cf) => cf.category !== "ignored"),
    duplicates: added.length - fresh.length,
  };
}

/** The folders and loose files a selection was made of, for the status line. */
export function selectionLabel(files: File[]): string {
  const roots = new Set(files.map((f) => (f.webkitRelativePath || "").split("/").slice(0, -1)[0] || "(files)"));
  return [...roots].join(" + ");
}
