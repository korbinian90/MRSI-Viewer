// Timing of study loads, for a plain-text report a tester can send when a
// large study loads slowly. Holds no file names, paths or image data: only
// counts, sizes and times. Steps and reads land in the latest load's trace.

export type LoadSource = "picker" | "drop" | "add" | "debug";

type Totals = { bytes: number; inflated: number; ms: number };
type Read = Totals & { kind: string };
type Kind = Totals & { n: number; failed: number };
interface Trace {
  head: string[];
  t0: number;
  steps: string[];
  marks: Map<string, number>;
  kinds: Map<string, Kind>;
  slowest: Read[];
}

const KEEP = 5;
const traces: Trace[] = [];
let pickerClick: number | null = null;
const now = () => performance.now();
const current = (): Trace | undefined => traces[traces.length - 1];

function size(b: number): string {
  if (b >= 1024 ** 3) return `${(b / 1024 ** 3).toFixed(2)} GB`;
  if (b >= 1024 ** 2) return `${(b / 1024 ** 2).toFixed(1)} MB`;
  return b >= 1024 ? `${(b / 1024).toFixed(1)} kB` : `${b} B`;
}
const ms = (x: number) => `${Math.round(x)} ms`;
const sized = (bytes: number, inflated: number) =>
  size(bytes) + (inflated !== bytes ? ` (${size(inflated)} inflated)` : "");

/** The folder dialog opens: the change event that delivers its files ends the listing. */
export function notePickerClick(): void {
  pickerClick = now();
}

/** Start the trace of a load or an addition whose files just arrived. */
export function beginLoad(source: LoadSource, files: File[], listing?: { label: string; ms: number }): void {
  const t0 = now();
  if (!listing && pickerClick !== null && (source === "picker" || source === "add")) {
    listing = { label: "folder dialog open to files delivered, includes time in the dialog", ms: t0 - pickerClick };
  }
  pickerClick = null;
  const head = [``, `Load (${source}), ${(t0 / 1000).toFixed(1)} s after page open`];
  if (listing) head.push(`  Listing: ${ms(listing.ms)} (${listing.label})`);
  head.push(...inventory(files));
  traces.push({ head, t0, steps: [], marks: new Map(), kinds: new Map(), slowest: [] });
  if (traces.length > KEEP) traces.shift();
}

export function traceCount(): number {
  return traces.length;
}

/** Run `fn` and record its wall time; `cancelled` marks a step whose study or pick was replaced. */
export async function span<T>(
  label: string,
  fn: () => T | Promise<T>,
  cancelled?: () => boolean,
  detail?: { files: number; bytes: number },
): Promise<T> {
  const t = current();
  const start = now();
  const record = (ok: boolean) => {
    const status = cancelled?.() ? "  cancelled" : ok ? "" : "  failed";
    const of = detail ? `  (${detail.files} files, ${size(detail.bytes)})` : "";
    t?.steps.push(`    ${label.padEnd(18)} +${ms(start - t.t0).padEnd(10)} ${ms(now() - start)}${of}${status}`);
  };
  try {
    const out = await fn();
    record(true);
    return out;
  } catch (e) {
    record(false);
    throw e;
  }
}

/** Each function of `fns` timed as a span named by its key. */
export function spanAll<T extends object>(fns: T, cancelled?: () => boolean): T {
  const out: Record<string, unknown> = {};
  for (const [k, f] of Object.entries(fns)) {
    out[k] = typeof f === "function" ? (...a: unknown[]) => span(k, () => f(...a), cancelled) : f;
  }
  return out as T;
}

/** The first time `label` happens in the latest load. */
export function mark(label: string): void {
  const t = current();
  if (t && !t.marks.has(label)) t.marks.set(label, now() - t.t0);
}

/** A whole-file read or conversion: `bytes` read, `inflated` after decompression. */
export function noteRead(kind: string, bytes: number, time: number, inflated = bytes, failed = false): void {
  const t = current();
  if (!t) return;
  const k = t.kinds.get(kind) ?? { n: 0, failed: 0, bytes: 0, inflated: 0, ms: 0 };
  k.n++;
  k.failed += failed ? 1 : 0;
  k.bytes += bytes;
  k.inflated += inflated;
  k.ms += time;
  t.kinds.set(kind, k);
  if (t.slowest.length < 5 || time > t.slowest[4].ms) {
    t.slowest = [...t.slowest, { kind, bytes, inflated, ms: time }].sort((a, b) => b.ms - a.ms).slice(0, 5);
  }
}

/** Time `fn` as a read of `kind`; `inflatedOf` gives the decompressed size. */
export async function timedRead<T>(
  kind: string,
  bytes: number,
  fn: () => Promise<T>,
  inflatedOf?: (r: T) => number,
): Promise<T> {
  const start = now();
  try {
    const out = await fn();
    noteRead(kind, bytes, now() - start, inflatedOf ? inflatedOf(out) : bytes);
    return out;
  } catch (e) {
    noteRead(kind, bytes, now() - start, bytes, true);
    throw e;
  }
}

function extOf(name: string): string {
  const n = name.toLowerCase();
  if (n.endsWith(".nii.gz")) return ".nii.gz";
  const e = /\.([a-z0-9]{1,8})$/.exec(n)?.[1];
  // DICOM files often carry no extension, or a UID whose last part is numeric.
  if (!e || e === "dcm" || /^\d+$/.test(e)) return ".dcm/none";
  return ["nii", "ima", "mat", "json"].includes(e) ? `.${e}` : "other";
}

/** File count, sizes by extension, the largest sizes and the folder depth; no names. */
export function inventory(files: File[]): string[] {
  const by = new Map<string, { n: number; bytes: number }>();
  let total = 0;
  let depth = 0;
  for (const f of files) {
    const k = extOf(f.name);
    const e = by.get(k) ?? { n: 0, bytes: 0 };
    by.set(k, e);
    e.n++;
    e.bytes += f.size;
    total += f.size;
    depth = Math.max(depth, (f.webkitRelativePath || "").split("/").length - 1);
  }
  const largest = files.map((f) => f.size).sort((a, b) => b - a);
  return [
    `  Files: ${files.length}, ${size(total)}, max folder depth ${depth}`,
    ...[...by]
      .sort((a, b) => b[1].bytes - a[1].bytes)
      .map(([e, v]) => `    ${e.padEnd(10)} ${String(v.n).padStart(7)} files  ${size(v.bytes)}`),
    `    largest: ${largest.slice(0, 5).map(size).join(", ")}`,
  ];
}

function environment(): string[] {
  const nav = (typeof navigator === "object" ? navigator : {}) as Navigator & { deviceMemory?: number };
  const mem = (performance as Performance & { memory?: { usedJSHeapSize: number; jsHeapSizeLimit: number } }).memory;
  return [
    `Page: ${typeof location === "object" ? location.protocol : "unknown"}`,
    `Browser: ${nav.userAgent ?? "unknown"}`,
    `CPU threads: ${nav.hardwareConcurrency ?? "unknown"}, device memory: ${nav.deviceMemory ? `${nav.deviceMemory} GB` : "unknown"}`,
    `JS heap now: ${mem ? `${size(mem.usedJSHeapSize)} used of ${size(mem.jsHeapSizeLimit)}` : "unknown"}`,
  ];
}

function formatTrace(t: Trace): string[] {
  const out = [...t.head, `  Steps (start after files arrived, wall time):`, ...t.steps];
  for (const [label, at] of t.marks) out.push(`  ${label}: +${ms(at)}`);
  out.push(`  Whole-file reads (summed; parallel reads overlap):${t.kinds.size ? "" : " none"}`);
  for (const [kind, k] of t.kinds) {
    const failed = k.failed ? `, ${k.failed} failed` : "";
    out.push(`    ${kind.padEnd(12)} ${k.n} x, ${sized(k.bytes, k.inflated)}, ${ms(k.ms)}${failed}`);
  }
  if (t.slowest.length) out.push(`  Slowest reads:`);
  return out.concat(t.slowest.map((r) => `    ${r.kind} ${sized(r.bytes, r.inflated)}: ${ms(r.ms)}`));
}

/** The plain-text report of the kept loads, oldest first. */
export function formatLoadReport(version: string): string {
  return [`Load report, viewer ${version}`, ...environment(), ...traces.flatMap(formatTrace)].join("\n") + "\n";
}

/** Forget every trace (tests). */
export function resetLoadTraces(): void {
  traces.length = 0;
  pickerClick = null;
}
