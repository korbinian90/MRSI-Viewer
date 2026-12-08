// Timing of study loads, for a plain-text report a tester can send when a
// large study loads slowly. Holds no file names, paths or image data: only
// counts, sizes and times. Spans and reads land in the latest load's trace.

export type LoadSource = "picker" | "drop" | "add" | "debug";

interface Span {
  label: string;
  start: number;
  ms: number;
  status: "ok" | "cancelled" | "failed";
}
interface Read {
  kind: string;
  bytes: number;
  inflated: number;
  ms: number;
}
interface Trace {
  source: LoadSource;
  t0: number;
  listing: { label: string; ms: number } | null;
  inventory: string[];
  spans: Span[];
  marks: Map<string, number>;
  reads: Read[];
}

const KEEP = 5;
const traces: Trace[] = [];
let pickerClick: number | null = null;
const now = () => performance.now();
const current = (): Trace | undefined => traces[traces.length - 1];

/** The folder dialog opens: the change event that delivers its files ends the listing. */
export function notePickerClick(): void {
  pickerClick = now();
}

/** Start the trace of a load or an addition whose files just arrived. */
export function beginLoad(source: LoadSource, files: File[], listing?: { label: string; ms: number }): void {
  const t0 = now();
  if (!listing && pickerClick !== null && (source === "picker" || source === "add")) {
    listing = {
      label: "folder dialog open to files delivered, includes time the user spent in the dialog",
      ms: t0 - pickerClick,
    };
  }
  pickerClick = null;
  traces.push({
    source,
    t0,
    listing: listing ?? null,
    inventory: inventory(files),
    spans: [],
    marks: new Map(),
    reads: [],
  });
  if (traces.length > KEEP) traces.shift();
}

export function traceCount(): number {
  return traces.length;
}

/** Run `fn` and record its wall time; `cancelled` marks a step whose study or pick was replaced. */
export async function span<T>(label: string, fn: () => T | Promise<T>, cancelled?: () => boolean): Promise<T> {
  const t = current();
  const start = now();
  const record = (status: Span["status"]) => t?.spans.push({ label, start: start - t.t0, ms: now() - start, status });
  try {
    const out = await fn();
    record(cancelled?.() ? "cancelled" : "ok");
    return out;
  } catch (e) {
    record(cancelled?.() ? "cancelled" : "failed");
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
export function noteRead(kind: string, bytes: number, ms: number, inflated = bytes): void {
  current()?.reads.push({ kind, bytes, inflated, ms });
}

/** Time `fn` as a read of `kind`; `inflatedOf` gives the decompressed size. */
export async function timedRead<T>(
  kind: string,
  bytes: number,
  fn: () => Promise<T>,
  inflatedOf?: (r: T) => number,
): Promise<T> {
  const start = now();
  const out = await fn();
  noteRead(kind, bytes, now() - start, inflatedOf ? inflatedOf(out) : bytes);
  return out;
}

function extOf(name: string): string {
  const n = name.toLowerCase();
  if (n.endsWith(".nii.gz")) return ".nii.gz";
  const e = /\.([a-z0-9]{1,8})$/.exec(n)?.[1];
  // DICOM files often carry no extension, or a UID whose last part is numeric.
  if (!e || e === "dcm" || /^\d+$/.test(e)) return ".dcm/none";
  return ["nii", "ima", "mat", "json"].includes(e) ? `.${e}` : "other";
}

function size(b: number): string {
  if (b >= 1024 ** 3) return `${(b / 1024 ** 3).toFixed(2)} GB`;
  if (b >= 1024 ** 2) return `${(b / 1024 ** 2).toFixed(1)} MB`;
  return b >= 1024 ? `${(b / 1024).toFixed(1)} kB` : `${b} B`;
}
const ms = (x: number) => `${Math.round(x)} ms`;
const sized = (bytes: number, inflated: number) =>
  size(bytes) + (inflated !== bytes ? ` (${size(inflated)} inflated)` : "");

/** File count, sizes by extension, the largest sizes and the folder depth; no names. */
export function inventory(files: File[]): string[] {
  const by = new Map<string, { n: number; bytes: number }>();
  let total = 0;
  let depth = 0;
  for (const f of files) {
    const k = extOf(f.name);
    const e = by.get(k) ?? { n: 0, bytes: 0 };
    e.n++;
    e.bytes += f.size;
    by.set(k, e);
    total += f.size;
    depth = Math.max(depth, (f.webkitRelativePath || "").split("/").length - 1);
  }
  const largest = files
    .map((f) => f.size)
    .sort((a, b) => b - a)
    .slice(0, 5);
  return [
    `  Files: ${files.length}, ${size(total)}, max folder depth ${depth}`,
    ...[...by]
      .sort((a, b) => b[1].bytes - a[1].bytes)
      .map(([e, v]) => `    ${e.padEnd(10)} ${String(v.n).padStart(7)} files  ${size(v.bytes)}`),
    `    largest: ${largest.map(size).join(", ")}`,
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

function formatTrace(t: Trace, i: number): string[] {
  const out = [``, `Load ${i + 1} (${t.source}), ${(t.t0 / 1000).toFixed(1)} s after page open`];
  if (t.listing) out.push(`  Listing: ${ms(t.listing.ms)} (${t.listing.label})`);
  out.push(...t.inventory, `  Steps (start after files arrived, wall time):`);
  for (const s of t.spans) {
    out.push(
      `    ${s.label.padEnd(18)} +${ms(s.start).padEnd(10)} ${ms(s.ms)}${s.status === "ok" ? "" : `  ${s.status}`}`,
    );
  }
  for (const [label, at] of t.marks) out.push(`  ${label}: +${ms(at)}`);
  const kinds = new Map<string, Read[]>();
  for (const r of t.reads) kinds.set(r.kind, [...(kinds.get(r.kind) ?? []), r]);
  out.push(`  Whole-file reads (summed; parallel reads overlap):${t.reads.length ? "" : " none"}`);
  for (const [kind, rs] of kinds) {
    const sum = (f: (r: Read) => number) => rs.reduce((n, r) => n + f(r), 0);
    out.push(
      `    ${kind.padEnd(12)} ${rs.length} x, ${sized(
        sum((r) => r.bytes),
        sum((r) => r.inflated),
      )}, ${ms(sum((r) => r.ms))}`,
    );
  }
  const slow = [...t.reads].sort((a, b) => b.ms - a.ms).slice(0, 5);
  if (slow.length)
    out.push(`  Slowest reads:`, ...slow.map((r) => `    ${r.kind} ${sized(r.bytes, r.inflated)}: ${ms(r.ms)}`));
  return out;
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
