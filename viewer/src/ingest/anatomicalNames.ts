// Which image series of a study the viewer shows as base image, and which one
// carries the spectra's acquisition grid, by series name.

import { isAllZeroNifti } from "./anatomical";
import type { ClassifiedFile, ClassifiedStudy } from "./classify";

type Series = [name: string, files: ClassifiedFile[]];

/** Base images in order of preference; the first one present wins. */
const PREFERRED_BASE = ["PrescanImage_hom", "PrescanImage", "PatrefImage", "musical", "prescan", "UNI"];
/** Images on the MRSI acquisition grid: small, and empty when the pipeline had nothing to write. */
const GRID_IMAGE = /(^|_)(PrescanImage(_hom|_bet)?|PatrefImage|musical|prescan)$/;
/** Images that share the spectra cubes' voxels. The PrescanImage shares the
 *  field of view but not the voxel grid, so it is not one of them. */
const SPECTRA_GRID = ["patrefimage", "musical", "patref"];
/** Name tails the base-image dropdown shows instead of the whole series name. */
const LABEL_TAILS = [
  "PrescanImage_hom",
  "PrescanImage_bet",
  "PrescanImage",
  "PatrefImage",
  "musical",
  "MPRAGE",
  "mprage",
  "prescan",
];

/** The base image to open with: the preferred one present, else the first
 *  series, leaving out the series in `empty`. */
export function preferredAnatomical(g: ClassifiedStudy, empty: Set<string>): Series | null {
  const usable = [...g.anatomicals.entries()].filter(([k]) => !empty.has(k));
  for (const name of PREFERRED_BASE) {
    const hit = usable.find(([k]) => k.includes(name));
    if (hit) return hit;
  }
  return usable[0] ?? null;
}

/** The first base-image series, empty or not: the last resort. */
export function firstAnatomical(g: ClassifiedStudy): Series | null {
  return g.anatomicals.entries().next().value ?? null;
}

/** The first map: a displayable image when the study carries no anatomical. */
export function firstMap(g: ClassifiedStudy): Series | null {
  return g.maps.entries().next().value ?? null;
}

/** The acquisition-grid images that hold only zeros. They are small; the
 *  anatomy proper is not read. */
export async function emptyGridAnatomicals(g: ClassifiedStudy): Promise<Set<string>> {
  const names = [...g.anatomicals.entries()].filter(([k, v]) => GRID_IMAGE.test(k) && v.length === 1);
  const empty = await Promise.all(names.map(([, v]) => isAllZeroNifti(v[0].file)));
  return new Set(names.filter((_, i) => empty[i]).map(([k]) => k));
}

/** The image series that shares the spectra cubes' voxels, or null. */
export function spectraGridAnatomical(g: ClassifiedStudy): Series | null {
  for (const name of SPECTRA_GRID) {
    for (const series of g.anatomicals.entries()) {
      if (series[0].toLowerCase().includes(name) && !series[1].some((cf) => cf.otherScan)) return series;
    }
  }
  return null;
}

/** A series name shortened to its recognisable tail (PrescanImage_hom,
 *  PatrefImage, MPRAGE, ...), else the whole name. */
export function anatomicalLabel(name: string): string {
  for (const tail of LABEL_TAILS) {
    const i = name.indexOf(tail);
    if (i >= 0) return name.slice(i);
  }
  return name;
}
