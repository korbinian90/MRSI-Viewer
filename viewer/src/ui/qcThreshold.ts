// Quality thresholds that hide voxels from the map overlay: a voxel whose CRLB
// is above a limit, SNR below one or linewidth above one is left out, so the
// map shows what a quality cut keeps and the coverage says how much.

import { applyAffine, invertAffine4, nearestVoxel, type Vec3 } from "../ingest/affine";
import type { FieldMap } from "../ingest/b0Display";
import { firstScalarVolume, parseNifti1Header, scalarValues, voxelCount, withFloat32Data } from "../ingest/nifti";
import { sampleOnGrid } from "../ingest/spectralMask";
import { padCount } from "./format";
import { qcUnit, type QcMapRead, type QcMapSet, type QcQuantity } from "./voxelQc";

export type QcCriterion = "crlb" | "snr" | "linewidth";
export const QC_CRITERIA: readonly QcCriterion[] = ["crlb", "snr", "linewidth"];

export interface QcLimit {
  on: boolean;
  value: number;
}
export type QcThresholds = Record<QcCriterion, QcLimit>;

/** All off, at limits commonly used for 1H MRSI. */
export function defaultQcThresholds(): QcThresholds {
  return { crlb: { on: false, value: 20 }, snr: { on: false, value: 3 }, linewidth: { on: false, value: 0.1 } };
}

/** Whether `value`, in the units the table shows, passes `limit`: CRLB and
 *  linewidth at most the limit, SNR at least. A missing value never passes. */
export function passesLimit(criterion: QcCriterion, value: number, limit: number): boolean {
  if (!Number.isFinite(value)) return false;
  return criterion === "snr" ? value >= limit : value <= limit;
}

/** A limit that is on, with a value to cut at. */
export interface ActiveLimit {
  criterion: QcCriterion;
  limit: number;
}

/** The limits that are on and hold a number. */
export function activeLimits(t: QcThresholds): ActiveLimit[] {
  return QC_CRITERIA.flatMap((c) =>
    t[c].on && Number.isFinite(t[c].value) ? [{ criterion: c, limit: t[c].value }] : [],
  );
}

/** The map each criterion of the shown map reads, and its quantity. */
export type QcCriterionMaps = Partial<
  Record<QcCriterion, { name: string; quantity: QcQuantity | "snr" | "linewidth" }>
>;

/**
 * The maps the thresholds of map `shown` read: the CRLB of its metabolite (its
 * SD where the source has no CRLB), and the source's SNR and linewidth maps.
 * A map of no metabolite (B0, tCho/tNAA) has no CRLB to cut on.
 */
export function criterionMaps(set: QcMapSet, shown: string): QcCriterionMaps {
  const out: QcCriterionMaps = {};
  const met = set.metabolites.find((m) => Object.values(m.maps).includes(shown));
  const uncertainty = met?.maps.crlb ? "crlb" : met?.maps.sd ? "sd" : null;
  if (met && uncertainty) out.crlb = { name: met.maps[uncertainty]!, quantity: uncertainty };
  if (set.snr) out.snr = { name: set.snr, quantity: "snr" };
  if (set.linewidth) out.linewidth = { name: set.linewidth, quantity: "linewidth" };
  return out;
}

/** A criterion's map, read, with how its stored values convert to the shown ones. */
export interface QcCriterionRead {
  name: string;
  field: FieldMap;
  per: number;
  unit: string;
}

/**
 * Each criterion's map read and its units; an uncertainty of unknown units is
 * cut in its stored units. A map that cannot be read is left out, and `notes`
 * says why.
 */
export async function readCriteria(
  maps: QcCriterionMaps,
  read: (name: string) => Promise<QcMapRead>,
): Promise<{ criteria: Partial<Record<QcCriterion, QcCriterionRead>>; notes: string[] }> {
  const criteria: Partial<Record<QcCriterion, QcCriterionRead>> = {};
  const notes: string[] = [];
  for (const c of QC_CRITERIA) {
    const m = maps[c];
    if (!m) continue;
    try {
      const r = await read(m.name);
      const { per, unit } = qcUnit(m.quantity, m.name, r);
      criteria[c] = { name: m.name, field: r.field, per, unit };
    } catch (e: unknown) {
      notes.push(`${m.name} could not be read: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return { criteria, notes };
}

/** Voxel states of a map under the thresholds. */
export const NO_DATA = 0;
export const KEPT = 1;
export const EXCLUDED = 2;

export interface QcCut {
  /** NO_DATA, KEPT or EXCLUDED per voxel of the map's first volume, x fastest. */
  state: Uint8Array;
  kept: number;
  /** Voxels holding a finite, non-zero value, the ones the pipeline fitted. */
  withData: number;
}

/**
 * Which voxels of a map (first volume `data` on a `dims` grid with voxel ->
 * world `affine`) pass every limit. Each criterion map is read at the voxel
 * nearest to each voxel centre, as the spectral mask reads its map, so it may sit
 * on another grid of the same place.
 */
export function qcCut(
  data: ArrayLike<number>,
  dims: Vec3,
  affine: Float64Array,
  limits: { criterion: QcCriterion; read: QcCriterionRead; limit: number }[],
): QcCut {
  const n = dims[0] * dims[1] * dims[2];
  const samples = limits.map((l) => sampleOnGrid(l.read.field, affine, dims));
  const state = new Uint8Array(n);
  let kept = 0;
  let withData = 0;
  for (let i = 0; i < n; i++) {
    const v = data[i];
    if (!(Number.isFinite(v) && v !== 0)) continue;
    withData++;
    // A zero is the pipeline's "not fitted", as in storedValueAt: no value, which fails.
    const pass = limits.every(
      (l, k) => samples[k][i] !== 0 && passesLimit(l.criterion, samples[k][i] / l.read.per, l.limit),
    );
    state[i] = pass ? KEPT : EXCLUDED;
    if (pass) kept++;
  }
  return { state, kept, withData };
}

/** A map cut at the thresholds, as an overlay, with the grid it was cut on. */
export interface CutOverlay {
  /** The map that was cut. */
  of: string;
  name: string;
  niftiFile: File;
  cut: QcCut;
  dims: Vec3;
  affine: Float64Array;
}

/** The first volume of NIfTI map `buf`, its grid and its voxel -> world affine. */
export function mapGrid(buf: ArrayBuffer, name: string): { data: Float32Array; dims: Vec3; affine: Float64Array } {
  const { dims, data } = firstScalarVolume(buf, name);
  return { data, dims, affine: parseNifti1Header(buf).affine };
}

/** NIfTI map `buf` with its excluded voxels set to NaN, which NiiVue draws
 *  transparent, in every frame. */
export function cutNifti(buf: ArrayBuffer, state: Uint8Array): ArrayBuffer {
  const h = parseNifti1Header(buf);
  const data = scalarValues(buf, h, voxelCount(h));
  if (!data) throw new Error("the map's NIfTI datatype is not a scalar one");
  for (let i = 0; i < data.length; i++) if (state[i % state.length] === EXCLUDED) data[i] = NaN;
  return withFloat32Data(buf, h, data);
}

/** The state of the voxel nearest to world `mm` on the grid the cut was made on. */
export function cutStateAt(c: Pick<CutOverlay, "cut" | "dims" | "affine">, mm: Vec3): number {
  const inv = invertAffine4(c.affine);
  const at = inv && nearestVoxel(applyAffine(inv, mm), c.dims);
  return at ? c.cut.state[(at[2] * c.dims[1] + at[1]) * c.dims[0] + at[0]] : NO_DATA;
}

/** The voxels of `members` (grid voxels, voxel -> world `gridAffine`) the cut
 *  keeps, and how many hold a value, by the cut voxel nearest each centre. */
export function cutMembers(
  members: readonly Vec3[],
  gridAffine: Float64Array,
  c: Pick<CutOverlay, "cut" | "dims" | "affine">,
): { kept: Vec3[]; withData: number } {
  const kept: Vec3[] = [];
  let withData = 0;
  for (const v of members) {
    const state = cutStateAt(c, applyAffine(gridAffine, v));
    if (state !== NO_DATA) withData++;
    if (state === KEPT) kept.push(v);
  }
  return { kept, withData };
}

/** "38 of 52 voxels pass QC". */
export function fmtPass(c: { kept: Vec3[]; withData: number }): string {
  return `${c.kept.length} of ${c.withData} voxels pass QC`;
}

/** Volume `field` of the map that was cut, NaN wherever the cut keeps no value,
 *  named as such; null when it is not on the grid the cut was made on. */
export function keptField(field: FieldMap, cut: QcCut): FieldMap | null {
  if (field.hz.length !== cut.state.length) return null;
  const hz = field.hz.map((v, i) => (cut.state[i] === KEPT ? v : NaN));
  return { ...field, name: `${field.name} passing QC`, hz };
}

/** A key of the active limits, which names the cut overlay: "crlb<=20,snr>=3". */
export function limitsKey(limits: { criterion: QcCriterion; limit: number }[]): string {
  return limits.map((l) => `${l.criterion}${l.criterion === "snr" ? ">=" : "<="}${l.limit}`).join(",");
}

const CUT_MARK = " #qc ";

/** The overlay name of map `name` cut at `key`; BrainView reloads on a new name. */
export function cutOverlayName(name: string, key: string): string {
  return `${name}${CUT_MARK}${key}`;
}

/** The map an overlay name shows, cut or not. */
export function uncutName<T extends string | null>(name: T): T {
  if (name === null) return name;
  const at = name.indexOf(CUT_MARK);
  return (at < 0 ? name : name.slice(0, at)) as T;
}

/**
 * Whether the overlay `name` that reported its range keeps the window of map
 * `windowOf`: it shows that map, and the overlay shown before it was another
 * cut (or the uncut view) of the same map. Follows what was shown, not what
 * reported, since a cut that hides every voxel reports no range.
 */
export function cutKeepsWindow(name: string, windowOf: string | null, before: string | null): boolean {
  const map = uncutName(name);
  return windowOf === map && before !== null && before !== name && uncutName(before) === map;
}

/** "812 of 1024 voxels (79 %)", the counts padded to keep their width as the limits change. */
export function fmtCoverage(cut: QcCut): string {
  const pct = cut.withData > 0 ? Math.round((100 * cut.kept) / cut.withData) : 0;
  return `${padCount(cut.kept, cut.withData)} of ${cut.withData} voxels (${padCount(pct, 100)} %)`;
}
