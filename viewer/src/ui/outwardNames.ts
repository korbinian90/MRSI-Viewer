// Outward names of the pipeline's components. The records the pipeline writes
// (meta.json, NIfTI-MRS headers, series names) use the internal names; the
// provenance panel shows the outward name first and the internal one in
// parentheses. This table is the one place to change a name.

import type { ProcessingStep } from "../ingest/provenance";
import { FITTERS } from "../ingest/variants";

/** Internal token -> outward name. */
export const OUTWARD_NAMES: Record<string, string> = {
  ...Object.fromEntries(Object.values(FITTERS).map((f) => [f.internal, f.outward])),
  MUSICAL: "iMUSICAL",
};

/** NIfTI-MRS Method -> outward name of the component that performs it. */
export const OUTWARD_METHODS: Record<string, string> = {
  "Coil combination": "iMUSICAL",
  "B0 correction": "iMUSICAL",
  "Water and lipid removal": "WALRUS",
};

/** "gpufit" -> "SpatialRegu (gpufit)"; anything unknown passes through. */
export function outwardName(internal: string): string {
  const outward = OUTWARD_NAMES[internal];
  return outward ? `${outward} (${internal})` : internal;
}

const TOKEN_RE = new RegExp(`\\b(${Object.keys(OUTWARD_NAMES).join("|")})\\b`, "g");

/** Replace every internal token in a free-text detail by its outward form. */
export function outwardText(text: string): string {
  return text.replace(TOKEN_RE, (t) => outwardName(t));
}

export interface StepDisplay {
  method: string;
  program?: string;
  details?: string;
}

/** A step as the panel shows it: the outward name of the component leads the
 *  details, and internal tokens inside the details get their outward form. */
export function stepDisplay(s: ProcessingStep): StepDisplay {
  const program = [s.program, s.version].filter(Boolean).join(" ") || undefined;
  const component = OUTWARD_METHODS[s.method];
  let details = s.details;
  if (component) {
    details = details && !details.includes(component) ? `${component}: ${details}` : (details ?? component);
  } else if (details) {
    details = outwardText(details);
  }
  return { method: s.method, program, details };
}
