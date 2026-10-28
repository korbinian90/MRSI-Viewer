// The repetitions of a dynamic study (DMI): the files of one spectra series
// split into one group per repetition, in acquisition order. Online, each
// repetition is one Enhanced MR Spectroscopy object; offline, one `rep_<n>`
// folder of the run.

import { parseDicomHead } from "./dicomHead";

export interface Repetitions {
  /** The files of each repetition, in acquisition order. */
  groups: File[][];
  /** Seconds since the first repetition; null when the files carry no time. */
  times: (number | null)[];
  /** Why the order is a guess, when it is. */
  warning?: string;
}

const ENHANCED_MRS = "1.2.840.10008.5.1.4.1.1.4.2";

/** The `<n>` of a `rep_<n>` folder on the file's path, or null. */
export function repetitionFolder(file: File): number | null {
  const m = /(?:^|\/)rep_(\d+)\//i.exec(file.webkitRelativePath || file.name);
  return m ? Number(m[1]) : null;
}

/** The files of one `rep_<n>` folder when they span several, else all of them. */
export function filesOfRepetition(files: File[], rep: number): File[] {
  const folders = [...new Set(files.map(repetitionFolder))].filter((n) => n !== null).sort((a, b) => a - b);
  if (folders.length < 2) return files;
  const want = folders[Math.min(rep, folders.length - 1)];
  return files.filter((f) => repetitionFolder(f) === want);
}

/** Each series' cube of repetition `k`, its last one when it has fewer. */
export function atRepetition<T>(reps: Map<string, T[]>, k: number): Map<string, T> {
  return new Map([...reps].map(([name, r]) => [name, r[Math.min(k, r.length - 1)]]));
}

/** Seconds of a DICOM DT, or of a DA plus a TM; NaN when absent or malformed. */
export function dicomSeconds(dt?: string, da?: string, tm?: string): number {
  const s = (dt?.trim() || (da && tm ? `${da.trim()}${tm.trim()}` : "")).replace(/[+-]\d{4}$/, "");
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2}(?:\.\d+)?)/.exec(s);
  if (!m) return NaN;
  const [, y, mo, d, h, mi, sec] = m;
  return Date.UTC(+y, +mo - 1, +d, +h, +mi) / 1000 + parseFloat(sec);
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
  const one: Repetitions = { groups: [files], times: [null] };
  const folders = files.map(repetitionFolder);
  const numbers = [...new Set(folders)].filter((n) => n !== null).sort((a, b) => a - b);
  if (numbers.length > 1) {
    return {
      groups: numbers.map((n) => files.filter((_, i) => folders[i] === n)),
      times: numbers.map(() => null),
    };
  }
  if (files.length < 2) return one;

  const heads = await Promise.all(files.map((f) => parseDicomHead(f, 64 * 1024)));
  if (!heads.every((ds) => ds?.string("x00080016")?.trim() === ENHANCED_MRS)) return one;
  const acq = heads.map((ds) => parseInt(ds!.string("x00200012") ?? "", 10));
  const acquired = heads.map((ds) => dicomSeconds(ds!.string("x0008002a"), ds!.string("x00080022"), ds!.string("x00080032")));
  const content = heads.map((ds) => dicomSeconds(undefined, ds!.string("x00080023"), ds!.string("x00080033")));
  // The scanner reconstruction writes one AcquisitionDateTime for all repetitions of the
  // spectra; only their ContentTime differs.
  const time = distinct(acquired) ? acquired : distinct(content) ? content : null;
  const key = distinct(acq) ? acq : time;
  const order = files.map((_, i) => i);
  if (key) order.sort((a, b) => key[a] - key[b]);
  return {
    groups: order.map((i) => [files[i]]),
    times: order.map((i) => (time ? time[i] - time[order[0]] : null)),
    warning: key
      ? undefined
      : `The ${files.length} repetitions carry no distinct AcquisitionNumber or time; they are shown in file order.`,
  };
}
