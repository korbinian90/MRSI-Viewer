// Units of the water-referenced concentration maps a Part1 run's deep fitters
// write beside their amplitudes, and the run's record of how they were scaled:
//
//   <run>/maps/Orig_<Fitter>/<met>_iu_map.nii.gz   water-scaled institutional units
//   <run>/maps/Orig_<Fitter>/<met>_mM_map.nii.gz   mmol/kg tissue water (molal), not mmol/L
//   <run>/maps/WaterReference/water_scaling.json   `unit`, `correction.{unit,method,formula}`
//
// The NIfTI header names no unit; the file-name suffix does, and it lives on in
// the series name (`NAA_mM_walrus_spreg`). A zero voxel of either map is
// undefined: no fit, or outside the valid mask.

import { stripDicomTwin, stripFitter, stripVariant } from "./variants";

export type ConcentrationKind = "iu" | "mM";

export interface ConcentrationUnit {
  kind: ConcentrationKind;
  /** What the unit is short for, in the words a reader of the map needs. */
  quantity: string;
  /** The unit as the page shows it after a value. */
  unit: string;
  /** How the map was scaled, when the run records nothing. */
  method: string;
}

export const CONCENTRATION_UNITS: Record<ConcentrationKind, ConcentrationUnit> = {
  iu: {
    kind: "iu",
    quantity: "water-scaled institutional units",
    unit: "i.u.",
    method: "Water-scaled institutional units, no relaxation or tissue correction",
  },
  mM: {
    kind: "mM",
    quantity: "mmol/kg tissue water (molal)",
    unit: "mmol/kg",
    method: "Water-referenced, relaxation and tissue-water corrected, mmol/kg tissue water",
  },
};

/** The last token of the stem, in a file stem (`NAA_mM_map`) or a series name without its variant and fitter. */
const CONCENTRATION_SUFFIX = /^.+_(iu|mM)(?:_map)?$/;

/** The unit of a water-referenced concentration map, by its name; null for any other map. */
export function concentrationUnit(name: string | null | undefined): ConcentrationUnit | null {
  const m = name ? stripVariant(stripFitter(stripDicomTwin(name))).match(CONCENTRATION_SUFFIX) : null;
  return m ? CONCENTRATION_UNITS[m[1] as ConcentrationKind] : null;
}

/** A map label with its trailing `_iu` or `_mM` token as the unit: "NAA_mM" reads "NAA (mmol/kg)". */
export function concentrationLabel(label: string): string {
  return label.replace(
    /^(.+?)_(iu|mM)(?:_map)?$/,
    (_, head: string, k: ConcentrationKind) => `${head} (${CONCENTRATION_UNITS[k].unit})`,
  );
}

/** The label without the unit concentrationLabel gave it. */
export function stripConcentrationLabel(label: string): string {
  return label.replace(/ \((?:i\.u\.|mmol\/kg)\)$/, "");
}

const WATER_SCALING_PATH = /(?:^|\/)maps\/WaterReference\/water_scaling\.json$/;

/** Whether a file is a run's water_scaling.json. */
export function isWaterScalingPath(relPath: string): boolean {
  return WATER_SCALING_PATH.test(relPath);
}

/** What water_scaling.json says; null fields where it says nothing usable. */
export interface WaterScaling {
  /** The institutional units' definition. */
  unit: string | null;
  correctionUnit: string | null;
  method: string | null;
  formula: string | null;
}

/** The fields of a parsed water_scaling.json, null when it is no JSON object. */
export function parseWaterScaling(json: unknown): WaterScaling | null {
  if (!isObject(json)) return null;
  const correction = isObject(json.correction) ? json.correction : {};
  return {
    unit: text(json.unit),
    correctionUnit: text(correction.unit),
    method: text(correction.method),
    formula: text(correction.formula),
  };
}

/** How a concentration map was scaled. */
export interface ConcentrationProvenance {
  map: string;
  unit: string;
  method: string;
  formula: string | null;
  /** The run's water_scaling.json said it; otherwise the default of the map's kind. */
  recorded: boolean;
}

/** How map `name` was scaled, from the run's record or else the default of its
 *  kind; null for a map that is no concentration map. */
export function concentrationProvenance(name: string, scaling: WaterScaling | null): ConcentrationProvenance | null {
  const c = concentrationUnit(name);
  if (!c) return null;
  if (c.kind === "iu") {
    return { map: name, unit: scaling?.unit ?? c.quantity, method: c.method, formula: null, recorded: !!scaling?.unit };
  }
  return {
    map: name,
    unit: scaling?.correctionUnit ?? c.quantity,
    method: scaling?.method ?? c.method,
    formula: scaling?.formula ?? null,
    recorded: !!scaling?.method,
  };
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function text(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : null;
}
