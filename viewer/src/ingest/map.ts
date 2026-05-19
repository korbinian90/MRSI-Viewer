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

import { runDcm2niix } from "@niivue/nv-ext-dcm2niix";

export type MapVariant = "raw" | "walinet" | "L2" | "crlb" | "tCr";

export interface MetaboliteMap {
  /** Full array name as stored on disk, e.g. "NAA_walinet_crlb". */
  name: string;
  /** Display label, e.g. "NAA · walinet · CRLB". */
  label: string;
  variant: MapVariant;
  /** NIfTI File ready for NiiVue.loadVolumes as an overlay layer. */
  niftiFile: File;
}

export async function loadMap(files: File[], name: string): Promise<MetaboliteMap> {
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
  return { name, label: formatLabel(name), variant, niftiFile };
}

function inferVariant(name: string): MapVariant {
  if (name.endsWith("_crlb")) return "crlb";
  if (name.endsWith("_tCr") || name.includes("_tCr_")) return "tCr";
  if (name.includes("_walinet")) return "walinet";
  if (name.includes("_L2")) return "L2";
  return "raw";
}

function formatLabel(name: string): string {
  // "NAA_walinet_crlb" -> "NAA · walinet · CRLB"
  return name
    .split("_")
    .map((part) => (part === "crlb" ? "CRLB" : part === "tCr" ? "/tCr" : part))
    .join(" · ")
    .replace(" · /tCr", " / tCr");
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
