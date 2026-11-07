// Load metabolite maps from EnhancedMRImage DICOMs (or *.nii.gz NIfTIs, or MINC).
//
// DICOM maps take the dcm2niix path of the anatomicals (dcm2niix_custom.ts):
// hand the file(s) to dcm2niix, get NIfTI File(s) back, then pass the result
// to NiiVue.loadVolumes as an overlay layer.
//
// Variant detection (uncertainty maps get their undefined marker masked), on the
// pipeline's grammar <met>[/tCr|_crlb|_sd][_walrus|_L2][_phive|_spreg]:
//   _crlb   -> uncertainty map (Cramér-Rao lower bound)
//   _sd     -> uncertainty map (posterior standard deviation)
//   /tCr    -> ratio to total creatine
//   _walrus -> WALRUS water/lipid suppression (_walinet in older builds)
//   _L2     -> L2 lipid suppression
//   (no suffix) -> raw amplitude

import { mnc2nii } from "@niivue/minc-loader";
import { runDcm2niix } from "./dcm2niix_custom";
import { parseNifti1Header, readNiftiBuffer, scalarValues, voxelCount, withFloat32Data } from "./nifti";
import { stripDicomTwin, stripFitter, variantIn, VARIANT_TOKENS } from "./variants";

export type MapVariant = "raw" | "walrus" | "L2" | "crlb" | "sd" | "tCr";

/** What the pipeline writes into an uncertainty map where the estimate is
 *  undefined, since the DICOM pixel data has no NaN. */
export const UNCERTAINTY_UNDEFINED = 9999;

export interface MetaboliteMap {
  /** Full array name as stored on disk, e.g.
   *  "csi_fid_SampleCrt_proto_NAA_walrus_crlb". Used as the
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

/** A value at the crosshair and the name of the map on screen it was read from. */
export interface MapReading {
  map: string | null;
  value: number | null;
}

/**
 * The value to show for the selected map: the reading's when it was read from
 * that map, else null. While a map loads, or when it cannot be displayed, the
 * map on screen is another one.
 */
export function selectedMapValue(reading: MapReading | null, selected: string | null): number | null {
  return reading !== null && selected !== null && reading.map === selected ? reading.value : null;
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

  const minc = files.find((f) => f.name.endsWith(".mnc"));

  let niftiFile: File;
  if (niftiAlready) {
    niftiFile = niftiAlready;
  } else if (minc) {
    niftiFile = await mincToNifti(minc);
  } else {
    const out = await runDcm2niix(files);
    if (out.length === 0) {
      throw new Error(`loadMap(${name}): dcm2niix produced no NIfTI output`);
    }
    niftiFile = out[0];
  }

  const variant = inferVariant(name);
  if (variant === "crlb" || variant === "sd") {
    const masked = maskValue(await readNiftiBuffer(niftiFile), UNCERTAINTY_UNDEFINED);
    if (masked) niftiFile = new File([masked], `${name.replace(/[\/]/g, "_")}.nii`);
  }
  return {
    name,
    label: displayLabel ?? fallbackLabel(name),
    variant,
    niftiFile,
  };
}

/** A MINC 1 or MINC 2 volume as an uncompressed NIfTI-1 File, by NiiVue's MINC loader. */
export async function mincToNifti(file: File): Promise<File> {
  let nifti: BlobPart;
  try {
    nifti = await mnc2nii(await file.arrayBuffer());
  } catch (e) {
    // The loader's own errors on a damaged file name no file and no format.
    throw new Error(`${file.name} is not a readable MINC file (${e instanceof Error ? e.message : String(e)})`);
  }
  return new File([nifti], file.name.replace(/\.mnc$/, ".nii"));
}

export function inferVariant(name: string): MapVariant {
  const n = stripFitter(stripDicomTwin(name));
  if (/_crlb(?:_|$)/.test(n)) return "crlb";
  if (/_sd(?:_|$)/.test(n)) return "sd";
  if (/\/tCr(?:_|$)/.test(n) || n.endsWith("_tCr") || n.includes("_tCr_")) return "tCr";
  return variantIn(n);
}

/**
 * A float32 copy of an uncompressed NIfTI-1 volume with every voxel whose
 * scaled value is `value` set to NaN, which NiiVue draws transparent and leaves
 * out of the intensity range. Null when no voxel holds the value, or the
 * datatype is not a plain scalar one.
 */
export function maskValue(buf: ArrayBuffer, value: number): ArrayBuffer | null {
  const h = parseNifti1Header(buf);
  const data = scalarValues(buf, h, voxelCount(h));
  if (!data) return null;
  let hits = 0;
  for (let i = 0; i < data.length; i++) {
    // The marker is scaled into 16 bits with the rest of the map, so it comes
    // back within a quantisation step (9999.25 is seen), not exactly. It is
    // also the map's maximum, so everything from just below it is the marker.
    if (data[i] >= value - 0.5) {
      data[i] = NaN;
      hits++;
    }
  }
  return hits === 0 ? null : withFloat32Data(buf, h, data);
}

/** Last-resort label derivation when the caller didn't pass one in. Takes
 *  the last 1-3 underscore tokens of the array name (the metabolite +
 *  optional qualifier) and prettifies CRLB. */
function fallbackLabel(name: string): string {
  const parts = name.split("_");
  // Drop the suppression variant suffix if it's the last token.
  let tail = parts.slice();
  const suffixes: readonly string[] = Object.values(VARIANT_TOKENS).flat();
  if (tail.length > 1 && suffixes.includes(tail[tail.length - 1])) {
    tail = tail.slice(0, -1);
  }
  // Take last up-to-3 tokens for the label (metabolite + qualifier).
  const short = tail.slice(-3).join("_");
  return short.replace(/_crlb/i, "_CRLB").replace(/_sd(?=_|$)/, "_SD");
}

/** Colormap a map overlay starts with. */
export const DEFAULT_MAP_COLORMAP = "actc";

/** `name` as NiiVue spells it ("Actc" for "actc"), or `name` when absent. */
export function resolveColormap(name: string, all: string[]): string {
  return all.find((n) => n.toLowerCase() === name.toLowerCase()) ?? name;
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
