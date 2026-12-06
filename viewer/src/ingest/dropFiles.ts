// Build File[] from a drag-and-drop DataTransfer, with folder support.
//
// The folder <input webkitdirectory> populates each File's `webkitRelativePath`
// with "<topFolder>/sub/file.ext". classify.ts (getStudyDir /
// classifyDicomByHeader) parses that path to group files into studies. A
// drag-and-drop gives us FileSystemEntry objects instead, whose `fullPath` we
// mirror onto each File's `webkitRelativePath` so the rest of the ingest
// pipeline stays unchanged.

/**
 * `webkitRelativePath` is a read-only native property, so we set it per-instance
 * with `Object.defineProperty`. The leading slash from `fullPath` is stripped so
 * the value matches the `webkitdirectory` convention ("<topFolder>/sub/file").
 */
export function assignRelativePath(file: File, path: string): File {
  const rel = path.replace(/^\/+/, "");
  try {
    Object.defineProperty(file, "webkitRelativePath", {
      value: rel,
      configurable: true,
      enumerable: true,
    });
  } catch {
    // Some engines refuse to redefine the prop; the File is still usable, it
    // just won't carry its folder path (classify falls back to bare name).
  }
  return file;
}

// Minimal structural types so the walker can be unit-tested with fakes — no real
// DOM required. They intentionally mirror the lib.dom FileSystem* entries.
interface FileEntryLike {
  isFile?: boolean;
  isDirectory?: boolean;
  fullPath: string;
  file(onSuccess: (f: File) => void, onError?: (e: unknown) => void): void;
}
interface DirReaderLike {
  readEntries(onSuccess: (entries: EntryLike[]) => void, onError?: (e: unknown) => void): void;
}
interface DirEntryLike {
  isFile?: boolean;
  isDirectory?: boolean;
  fullPath: string;
  createReader(): DirReaderLike;
}
type EntryLike = FileEntryLike | DirEntryLike;

function isDir(entry: EntryLike): entry is DirEntryLike {
  return entry.isDirectory === true || typeof (entry as DirEntryLike).createReader === "function";
}

function entryFile(entry: FileEntryLike): Promise<File> {
  return new Promise((resolve, reject) => entry.file(resolve, reject));
}

function readBatch(reader: DirReaderLike): Promise<EntryLike[]> {
  return new Promise((resolve, reject) => reader.readEntries(resolve, reject));
}

/**
 * Recursively flatten FileSystem entries into File[], assigning each File a
 * `webkitRelativePath` mirrored from its entry `fullPath`. Pure over the
 * structural entry interface above, so tests can drive it with fakes.
 */
export async function collectFilesFromEntries(entries: EntryLike[]): Promise<File[]> {
  const out: File[] = [];
  for (const entry of entries) {
    if (isDir(entry)) {
      const reader = entry.createReader();
      // Fully DRAIN this directory's reader before recursing into any child.
      // readEntries yields the directory's children in batches (at most ~100
      // per call) and must be called repeatedly until it returns []. Crucially,
      // a Chromium DirectoryReader can be silently invalidated if reads on
      // *other* readers (i.e. a recursive descent into an already-returned
      // child dir) are interleaved before it is drained — after which it
      // returns [] early, dropping the siblings it had not yet yielded. On a
      // deep study folder that quietly loses whole series (e.g. the anatomical
      // and spectra folders, which sort last). So collect every batch first,
      // with no intervening reads, then recurse over the complete child list.
      const children: EntryLike[] = [];
      for (;;) {
        const batch = await readBatch(reader);
        if (batch.length === 0) break;
        children.push(...batch);
      }
      out.push(...(await collectFilesFromEntries(children)));
    } else {
      const fe = entry as FileEntryLike;
      const file = await entryFile(fe);
      assignRelativePath(file, fe.fullPath || file.name);
      out.push(file);
    }
  }
  return out;
}

interface DataTransferItemLike {
  kind: string;
  webkitGetAsEntry?: () => EntryLike | null;
  getAsEntry?: () => EntryLike | null;
}

/**
 * Extract File[] from a drop's DataTransfer. Dropped folders are walked
 * recursively via the Chromium entry API (`webkitGetAsEntry`). Falls back to the
 * flat `DataTransfer.files` list (path = bare name) when entries are unavailable.
 *
 * Entries are captured synchronously up front (DataTransferItems become invalid
 * once the drop event handler returns); only the recursive read is awaited.
 */
export async function filesFromDataTransfer(dt: DataTransfer): Promise<File[]> {
  const entries: EntryLike[] = [];
  const items = dt.items;
  if (items) {
    for (let i = 0; i < items.length; i++) {
      const item = items[i] as unknown as DataTransferItemLike;
      if (item.kind !== "file") continue;
      const getAsEntry = item.webkitGetAsEntry ?? item.getAsEntry;
      const entry = getAsEntry ? getAsEntry.call(item) : null;
      if (entry) entries.push(entry);
    }
  }
  if (entries.length > 0) {
    return collectFilesFromEntries(entries);
  }
  // Fallback: flat file list, path = bare name (folder structure unavailable).
  return Array.from(dt.files ?? []).map((f) => assignRelativePath(f, f.name));
}

/** What a drop on the dropzone does: replace the loaded study, or add to it. */
export type DropSide = "replace" | "add";

/** The half of the dropzone at `x`: the left replaces, the right adds. */
export function dropSideAt(x: number, box: { left: number; width: number }): DropSide {
  return x < box.left + box.width / 2 ? "replace" : "add";
}

/** Whether (x, y) lies outside the box; dragleave also fires when the pointer
 *  crosses onto a child element, which is still inside. */
export function outsideBox(
  x: number,
  y: number,
  box: { left: number; right: number; top: number; bottom: number },
): boolean {
  return x < box.left || x >= box.right || y < box.top || y >= box.bottom;
}

const pickerButton = (side: DropSide) => (side === "add" ? "+ Add to study" : "Choose a study folder");

// Chromium treats file:// as a unique origin and blocks the directory-read API
// (webkitGetAsEntry / readEntries): depending on the version it throws an
// EncodingError or yields no files, so a dropped folder cannot be read there.
// The picker buttons and drops of single files are unaffected.
const fileProtocolHint = (side: DropSide) =>
  `Folder drag-and-drop is blocked on a file:// page — Chrome won't let a ` +
  `local page read a dropped folder. Use the "${pickerButton(side)}" button (it works here), ` +
  `or serve the app over http (in viewer/: \`npm run preview\`) to drag folders.`;

/** The message for a drop whose folder could not be read. */
export function dropReadError(side: DropSide, fileProtocol: boolean, err: unknown): string {
  return fileProtocol
    ? fileProtocolHint(side)
    : `Drop failed reading the folder: ${err instanceof Error ? err.message : String(err)}`;
}

/** The message for a drop that gave no files: `itemCount` items of `types` were dropped. */
export function emptyDropError(side: DropSide, fileProtocol: boolean, itemCount: number, types: string): string {
  return fileProtocol && itemCount > 0
    ? fileProtocolHint(side)
    : `Drop saw ${itemCount} item(s) [types: ${types}] but extracted 0 files. Use the "${pickerButton(side)}" button instead.`;
}
