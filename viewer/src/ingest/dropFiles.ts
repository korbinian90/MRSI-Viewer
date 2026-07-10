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
  readEntries(
    onSuccess: (entries: EntryLike[]) => void,
    onError?: (e: unknown) => void,
  ): void;
}
interface DirEntryLike {
  isFile?: boolean;
  isDirectory?: boolean;
  fullPath: string;
  createReader(): DirReaderLike;
}
type EntryLike = FileEntryLike | DirEntryLike;

function isDir(entry: EntryLike): entry is DirEntryLike {
  return (
    entry.isDirectory === true ||
    typeof (entry as DirEntryLike).createReader === "function"
  );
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
export async function collectFilesFromEntries(
  entries: EntryLike[],
): Promise<File[]> {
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
