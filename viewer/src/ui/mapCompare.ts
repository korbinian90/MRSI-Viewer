// Side-by-side comparison of one metabolite from two map sources: which
// sources and maps pair up, whether two maps sit on one grid, the window both
// share, and where a crosshair placed in one view goes in the other.

import { applyAffine, invertAffine4, multiplyAffine, type Vec3 } from "../ingest/affine";
import { sameMatrix } from "../ingest/gridAgreement";
import type { Grid } from "../ingest/mrsiFrame";
import { entryForLabel } from "../ingest/variants";
import { EVERY_SOURCE, pickerEntries, type MapSource } from "./mapSources";

/** The sources the second view can show: every map source but the shown one;
 *  none while the shown source is not a map source (the spectra). */
export function compareChoices(sources: readonly MapSource[], shown: string | null): MapSource[] {
  if (!sources.some((s) => s.key === shown)) return [];
  return sources.filter((s) => s.key !== shown);
}

/** The source to compare with: the chosen one while it is offered, else none. */
export function compareSourceOf(choices: readonly MapSource[], chosen: string | null): MapSource | null {
  return choices.find((s) => s.key === chosen) ?? null;
}

/** The map of the other source that pairs with the selected one, or why there is none. */
export type ComparedMap = { name: string; label: string; reason?: undefined } | { name: null; reason: string };

/**
 * The map of source `other` with the label of the selected map (labelled as the
 * map picker labels it). A measured map is the same in every source, so it has
 * nothing to compare with.
 */
export function comparedMap(
  names: string[],
  sourceOf: ReadonlyMap<string, string>,
  selected: string | null,
  selectedLabel: string | null,
  other: MapSource,
): ComparedMap {
  if (selected === null || selectedLabel === null) return { name: null, reason: "Choose a map to compare." };
  if (sourceOf.get(selected) === EVERY_SOURCE)
    return { name: null, reason: `${selectedLabel} is measured, the same in every source.` };
  const entries = pickerEntries(names, sourceOf, other.key).filter((e) => sourceOf.get(e.name) === other.key);
  const match = entryForLabel(entries, selectedLabel);
  return match
    ? { name: match.name, label: match.label }
    : { name: null, reason: `${other.label} has no ${selectedLabel} map.` };
}

/** Voxel positions of two grids on one grid agree to this fraction of a voxel. */
export const GRID_TOLERANCE_VOXELS = 0.05;

/**
 * Whether grid `b` has the voxels of grid `a`: each of its voxel centres is one
 * of `a`'s, in any axis order or direction (a converter may reorder or flip axes).
 */
export function sameGrid(a: Grid, b: Grid, tol = GRID_TOLERANCE_VOXELS): boolean {
  if (!sameMatrix(a.dims, b.dims)) return false;
  const inv = invertAffine4(a.affine);
  if (!inv) return false;
  // Voxel index of b to voxel index of a: a signed permutation that keeps the box.
  const m = multiplyAffine(inv, b.affine);
  const axisOf: number[] = [];
  for (let c = 0; c < 3; c++) {
    const col = [m[c], m[4 + c], m[8 + c]];
    const r = col.findIndex((v) => Math.abs(Math.abs(v) - 1) <= tol);
    if (r < 0 || axisOf.includes(r) || col.some((v, i) => i !== r && Math.abs(v) > tol)) return false;
    if (b.dims[c] !== a.dims[r]) return false;
    axisOf.push(r);
  }
  for (let corner = 0; corner < 8; corner++) {
    const idx = [0, 1, 2].map((c) => ((corner >> c) & 1 ? b.dims[c] - 1 : 0));
    const p = applyAffine(m, idx);
    if (!p.every((v, r) => Math.min(Math.abs(v), Math.abs(v - (a.dims[r] - 1))) <= tol)) return false;
  }
  return true;
}

/** A map's value range, the window it opens with, and the median of its non-zero voxels. */
export interface WindowStats {
  range: [number, number];
  auto: [number, number];
  median: number | null;
}

/** The window range and opening window two compared maps share, so a colour
 *  means one value in both: the span of both. Without `b`, `a`'s own. */
export function sharedWindow(
  a: WindowStats,
  b: WindowStats | null,
): { range: [number, number]; auto: [number, number] } {
  if (!b) return { range: a.range, auto: a.auto };
  return {
    range: [Math.min(a.range[0], b.range[0]), Math.max(a.range[1], b.range[1])],
    auto: [Math.min(a.auto[0], b.auto[0]), Math.max(a.auto[1], b.auto[1])],
  };
}

/** Medians further apart than this factor suggest maps in other units. */
export const UNIT_DOUBT = 5;

/** How many times `b`'s median is `a`'s when they sit so far apart that one
 *  window cannot suit both, else null. */
export function scaleMismatch(a: number | null, b: number | null): number | null {
  if (a === null || b === null || !(a > 0) || !(b > 0)) return null;
  const f = b / a;
  return f > UNIT_DOUBT || f < 1 / UNIT_DOUBT ? f : null;
}

/** World points closer than this, in mm, are one crosshair position. */
export const SAME_POINT_MM = 1e-4;

export function samePoint(a: readonly number[] | null, b: readonly number[] | null): boolean {
  return a !== null && b !== null && a.every((v, i) => Math.abs(v - b[i]) <= SAME_POINT_MM);
}

/**
 * Where a view puts its crosshair for world point `mm`, as the scene fraction
 * NiiVue takes: the point moved by the view's `display` transform first (world
 * mm to the mm shown), then through the view's own `mm2scene`. Null when the
 * point lies outside the view's scene.
 */
export function crosshairFraction<T extends ArrayLike<number>>(
  mm: readonly number[],
  display: Float64Array | null,
  mm2scene: (p: Vec3) => T,
): T | null {
  const f = mm2scene(display ? applyAffine(display, mm) : [mm[0], mm[1], mm[2]]);
  return Array.from(f).every((v) => Number.isFinite(v) && v >= 0 && v <= 1) ? f : null;
}

/** A map's window control: the range it spans, the window it opens with, the window set. */
export interface MapWindow {
  range: [number, number];
  auto: [number, number];
  window: [number, number];
}

/** Whether compared maps share the window now, and the window the selected map had before. */
export interface CompareWindowState {
  shared: boolean;
  saved: { study: unknown; name: string; window: MapWindow } | null;
}

export const NO_SHARED_WINDOW: CompareWindowState = { shared: false, saved: null };

/**
 * The window of the selected map `a` (of `study`) as a comparison with `b`
 * starts, goes on or ends, given the `current` window; null leaves it as it is.
 * The window set before a comparison comes back when it ends, while the same
 * map of the same study is selected; another map gets its own opening window.
 */
export function compareWindowStep(
  state: CompareWindowState,
  study: unknown,
  a: WindowStats & { name: string },
  b: WindowStats | null,
  current: MapWindow,
): { state: CompareWindowState; window: MapWindow | null } {
  if (b) {
    const w = sharedWindow(a, b);
    const saved = state.shared ? state.saved : { study, name: a.name, window: current };
    return { state: { shared: true, saved }, window: { ...w, window: w.auto } };
  }
  if (!state.shared) return { state, window: null };
  const s = state.saved;
  const window =
    s && s.study === study && s.name === a.name ? s.window : { range: a.range, auto: a.auto, window: a.auto };
  return { state: NO_SHARED_WINDOW, window };
}
