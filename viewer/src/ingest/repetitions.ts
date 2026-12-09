// The repetitions of a dynamic study (DMI): the files of one spectra series
// split into one group per repetition, in acquisition order. Online, each
// repetition is one Enhanced MR Spectroscopy object; offline, one `rep_<n>`
// folder of the run.

import type { DataSet } from "dicom-parser";
import { parseDicomHead } from "./dicomHead";

export interface Repetitions {
  /** The files of each repetition, in acquisition order. */
  groups: File[][];
  /** Each group's `rep_<n>` folder, AcquisitionNumber or place in acquisition
   *  order from 1; null for files of no repetition. */
  keys: (number | null)[];
  /** Seconds since the first repetition; null when the files carry no time. */
  times: (number | null)[];
  /** Why the order is a guess, when it is. */
  warning?: string;
  /** Set when the objects are the receive channels of one acquisition, not
   *  repetitions: their files, in channel order. `groups` then holds one
   *  repetition with every file. */
  channels?: File[][];
}

const ENHANCED_MRS = "1.2.840.10008.5.1.4.1.1.4.2";

/** The `<n>` of a `rep_<n>` folder on the file's path, or null. */
export function repetitionFolder(file: File): number | null {
  const m = /(?:^|\/)rep_(\d+)\//i.exec(file.webkitRelativePath || file.name);
  return m ? Number(m[1]) : null;
}

/** The files of folder `rep_<key>` when they span several folders, else all
 *  of them. Without such a folder, those of the lowest one. */
export function filesOfRepetition(files: File[], key: number | null): File[] {
  const folders = [...new Set(files.map(repetitionFolder))].filter((n) => n !== null).sort((a, b) => a - b);
  if (folders.length < 2) return files;
  const want = folders.includes(key!) ? key : folders[0];
  return files.filter((f) => repetitionFolder(f) === want);
}

/** The study's repetitions: every key any series has, in order; [null] for a
 *  study without repetitions. */
export function studyRepetitions(series: Iterable<(number | null)[]>): (number | null)[] {
  const keys = new Set<number>();
  for (const k of series) for (const n of k) if (n !== null) keys.add(n);
  return keys.size ? [...keys].sort((a, b) => a - b) : [null];
}

/** A series' items on the study's repetitions: one without repetitions at every
 *  one, one that lacks a repetition undefined there. */
export function onRepetitions<T>(study: (number | null)[], keys: (number | null)[], items: T[]): (T | undefined)[] {
  if (keys.length === 1 && keys[0] === null) return study.map(() => items[0]);
  return study.map((k) => items[keys.indexOf(k)]);
}

/** Each series' cube of repetition `k`, without the series that lack it. */
export function atRepetition<T>(reps: Map<string, (T | undefined)[]>, k: number): Map<string, T> {
  return new Map([...reps].flatMap(([name, r]) => (r[k] === undefined ? [] : [[name, r[k]] as [string, T]])));
}

/** Seconds of a DICOM DT, or of a DA plus a TM; NaN when absent or malformed. */
export function dicomSeconds(dt?: string, da?: string, tm?: string): number {
  const s = (dt?.trim() || (da && tm ? `${da.trim()}${tm.trim()}` : "")).replace(/[+-]\d{4}$/, "");
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2}(?:\.\d+)?)/.exec(s);
  if (!m) return NaN;
  const [, y, mo, d, h, mi, sec] = m;
  return Date.UTC(+y, +mo - 1, +d, +h, +mi) / 1000 + parseFloat(sec);
}

/** The elements a multi-element receive coil lists in the shared functional groups; 0 for none. */
function coilElements(ds: DataSet): number {
  const coil = ds.elements["x52009229"]?.items?.[0]?.dataSet?.elements["x00189042"]?.items?.[0]?.dataSet;
  return coil?.elements["x00189045"]?.items?.length ?? 0;
}

const distinct = (v: number[]) => v.every(Number.isFinite) && new Set(v).size === v.length;

/**
 * The repetitions of a spectra series. Offline `rep_<n>` folders order by
 * `<n>`. Several Enhanced MR Spectroscopy objects order by AcquisitionNumber
 * when it differs between them, else by acquisition or content time, else by
 * listing order with a warning. Anything else, a classic one-file-per-slice
 * series included, is one repetition.
 */
export async function splitRepetitions(files: File[]): Promise<Repetitions> {
  const one: Repetitions = { groups: [files], keys: [repetitionFolder(files[0])], times: [null] };
  const folders = files.map(repetitionFolder);
  const numbers = [...new Set(folders)].filter((n) => n !== null).sort((a, b) => a - b);
  if (numbers.length > 1) {
    return {
      groups: numbers.map((n) => files.filter((_, i) => folders[i] === n)),
      keys: numbers,
      times: numbers.map(() => null),
    };
  }
  if (files.length < 2) return one;

  const heads = await Promise.all(files.map((f) => parseDicomHead(f, 64 * 1024)));
  if (!heads.every((ds) => ds?.string("x00080016")?.trim() === ENHANCED_MRS)) return one;
  const acq = heads.map((ds) => parseInt(ds!.string("x00200012") ?? "", 10));
  const acquired = heads.map((ds) =>
    dicomSeconds(ds!.string("x0008002a"), ds!.string("x00080022"), ds!.string("x00080032")),
  );
  const content = heads.map((ds) => dicomSeconds(undefined, ds!.string("x00080023"), ds!.string("x00080033")));
  // One object per element of the receive coil, all of one recorded acquisition and time: channels.
  const same = (v: number[]) => v.every(Number.isFinite) && new Set(v).size === 1;
  if (same(acq) && same(acquired) && same(content) && heads.every((ds) => coilElements(ds!) === files.length)) {
    const instance = heads.map((ds) => parseInt(ds!.string("x00200013") ?? "", 10));
    const order = files.map((_, i) => i);
    order.sort((a, b) =>
      distinct(instance)
        ? instance[a] - instance[b]
        : files[a].name.localeCompare(files[b].name, undefined, { numeric: true }),
    );
    return { ...one, channels: order.map((i) => [files[i]]) };
  }
  // The scanner reconstruction writes one AcquisitionDateTime for all repetitions of the
  // spectra; only their ContentTime differs.
  const time = distinct(acquired) ? acquired : distinct(content) ? content : null;
  const key = distinct(acq) ? acq : time;
  const order = files.map((_, i) => i);
  if (key) order.sort((a, b) => key[a] - key[b]);
  return {
    groups: order.map((i) => [files[i]]),
    // AcquisitionNumbers pair the repetitions of several series; places only
    // when no series misses one.
    keys: order.map((i, k) => (distinct(acq) ? acq[i] : k + 1)),
    times: order.map((i) => (time ? time[i] - time[order[0]] : null)),
    warning: key
      ? undefined
      : `The ${files.length} repetitions carry no distinct AcquisitionNumber or time; they are shown in file order.`,
  };
}
