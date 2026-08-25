// Load metabolite maps from EnhancedMRImage DICOMs (or *.nii.gz NIfTIs).
//
// We re-use the @niivue/nv-ext-dcm2niix path that already worked for the
// anatomicals: hand the file(s) to dcm2niix, get NIfTI File(s) back, then
// pass the result to NiiVue.loadVolumes as an overlay layer.
//
// Variant detection (informational — viewer can colour-cue these):
//   *_crlb  -> uncertainty map (Cramér-Rao lower bound)
//   *_tCr   -> ratio to total creatine
//   *_walinet -> WALINET water/lipid suppression
//   *_L2    -> L2 lipid suppression
//   (no suffix) -> raw amplitude

import { runDcm2niix } from "./dcm2niix_custom";

export type MapVariant = "raw" | "walinet" | "L2" | "crlb" | "tCr";

export interface MetaboliteMap {
  /** Full array name as stored on disk, e.g.
   *  "csi_fid_SampleCrt_proto_NAA_walinet_crlb". Used as the
   *  identity key (BrainView's reload-detection compares names) and as
   *  the lookup back into the study's map manifest. */
  name: string;
  /** Short human-friendly label without the sequence prefix or variant
   *  suffix, e.g. "NAA_CRLB". This is what NiiVue and any other UI
   *  should display. Caller-provided when available; otherwise derived
   *  from `name`. */
  label: string;
  variant: MapVariant;
  /** NIfTI File ready for NiiVue.loadVolumes as an overlay layer. */
  niftiFile: File;
}

export async function loadMap(
  files: File[],
  name: string,
  displayLabel?: string,
): Promise<MetaboliteMap> {
  if (files.length === 0) {
    throw new Error(`loadMap(${name}): no files provided`);
  }

  const niftiAlready = files.find(
    (f) => f.name.endsWith(".nii") || f.name.endsWith(".nii.gz"),
  );

  let niftiFile: File;
  if (niftiAlready) {
    niftiFile = niftiAlready;
  } else {
    const out = await runDcm2niix(files);
    if (out.length === 0) {
      throw new Error(`loadMap(${name}): dcm2niix produced no NIfTI output`);
    }
    niftiFile = out[0];
  }

  const variant = inferVariant(name);
  return {
    name,
    label: displayLabel ?? fallbackLabel(name),
    variant,
    niftiFile,
  };
}

function inferVariant(name: string): MapVariant {
  if (name.endsWith("_crlb")) return "crlb";
  if (name.endsWith("_tCr") || name.includes("_tCr_")) return "tCr";
  if (name.includes("_walinet")) return "walinet";
  if (name.includes("_L2")) return "L2";
  return "raw";
}

/** Last-resort label derivation when the caller didn't pass one in. Takes
 *  the last 1-3 underscore tokens of the array name (the metabolite +
 *  optional qualifier) and prettifies CRLB. */
function fallbackLabel(name: string): string {
  const parts = name.split("_");
  // Drop the suppression variant suffix if it's the last token.
  let tail = parts.slice();
  if (tail.length > 1 && (tail[tail.length - 1] === "walinet" || tail[tail.length - 1] === "L2")) {
    tail = tail.slice(0, -1);
  }
  // Take last up-to-3 tokens for the label (metabolite + qualifier).
  const short = tail.slice(-3).join("_");
  return short.replace(/_crlb/i, "_CRLB");
}

/** Suggest a NiiVue colormap for a given map variant. */
export function suggestColormap(variant: MapVariant): string {
  switch (variant) {
    case "crlb":
      return "winter";  // cool palette for uncertainty
    case "tCr":
      return "viridis"; // perceptually uniform for ratios
    case "L2":
    case "walinet":
    case "raw":
    default:
      return "warm";    // hot-style for amplitudes
  }
}

/** Colormaps offered before the full NiiVue list, in this order. */
export const FAVOURITE_COLORMAPS = ["actc", "hsv", "jet", "nih", "turbo", "x_rain"];

/** The favourites a given NiiVue build actually provides, in favourite order.
 *  Names are matched case-insensitively and returned as NiiVue spells them. */
export function favouriteColormaps(all: string[]): string[] {
  const byLower = new Map(all.map((n) => [n.toLowerCase(), n]));
  return FAVOURITE_COLORMAPS.map((f) => byLower.get(f)).filter(
    (n): n is string => n !== undefined,
  );
}
