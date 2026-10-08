// Lipid-suppression variants and fitters of a study's spectroscopy series.
//
// The standard acquisition runs WALRUS, so the WALRUS series are the normal
// case and the unsuppressed ones the comparison, not the other way round.
//
// Series names follow `<name>[_walrus|_L2][_phive|_spreg]`. WALRUS was named
// WALINET before, and series of those builds carry `_walinet`; both suffixes
// are the WALRUS variant. The fitter token only appears when one acquisition
// was fitted by both fitters, and only on what a fitter produced (Fits,
// Baselines, Spectra_window, maps); the full Spectra series is shared.

export type Variant = "walrus" | "L2" | "raw";

/** Canonical order, which is also the default preference. */
export const VARIANT_ORDER: readonly Variant[] = ["walrus", "L2", "raw"];

export const VARIANT_LABELS: Record<Variant, string> = {
  walrus: "WALRUS",
  L2: "L2",
  raw: "no suppression",
};

/** The name tokens of each suppressed variant, current name first. */
export const VARIANT_TOKENS: Record<Exclude<Variant, "raw">, readonly string[]> = {
  walrus: ["walrus", "walinet"],
  L2: ["L2"],
};

const SUPPRESSED = Object.keys(VARIANT_TOKENS) as Exclude<Variant, "raw">[];

/** Regex alternation of every suppression suffix: `_walrus|_walinet|_L2`. */
export const VARIANT_SUFFIX_PATTERN = SUPPRESSED.flatMap((v) => VARIANT_TOKENS[v].map((t) => `_${t}`)).join("|");

export type Fitter = "phive" | "spreg";

/** Canonical order, which is also the default preference. */
export const FITTER_ORDER: readonly Fitter[] = ["phive", "spreg"];

/** The pipeline's internal name for each fitter token. */
export const FITTER_INTERNAL: Record<Fitter, string> = {
  phive: "dlfit",
  spreg: "gpufit",
};

const FITTER_SUFFIX = /_(phive|spreg)$/;

/** The fitter token a series name carries, or null when it has none. */
export function fitterOf(name: string): Fitter | null {
  const m = name.match(FITTER_SUFFIX);
  return m ? (m[1] as Fitter) : null;
}

/** The series name without its fitter token. */
export function stripFitter(name: string): string {
  return name.replace(FITTER_SUFFIX, "");
}

/** The variant a series name belongs to (Spectra_walrus, Fits_L2_spreg, Spectra). */
export function variantOf(name: string): Variant {
  const n = stripFitter(name);
  return SUPPRESSED.find((v) => VARIANT_TOKENS[v].some((t) => n.endsWith(`_${t}`))) ?? "raw";
}

/** The variant whose suffix a map name holds anywhere, not only at the end
 *  ("NAA_walrus_crlb" as well as "NAA_crlb_walrus"). */
export function variantIn(name: string): Variant {
  return SUPPRESSED.find((v) => VARIANT_TOKENS[v].some((t) => name.includes(`_${t}`))) ?? "raw";
}

const VARIANT_SUFFIX_ALL = new RegExp(VARIANT_SUFFIX_PATTERN, "g");

// "spectra" in any letter case: reconstruction-only outputs of older builds name the raw
// series "<protocol>_spectra". Only this word; the suffixes keep their spelling.
const SPECTRA_WORD = [..."spectra"].map((c) => `[${c.toUpperCase()}${c}]`).join("");
const SPECTRA_SERIES = new RegExp(
  `(^|_)${SPECTRA_WORD}(?=(?:_window)?(?:${VARIANT_SUFFIX_PATTERN})?(?:_phive|_spreg)?$)`,
);

/** The name with a trailing spectra series token spelled `Spectra`
 *  (`proto_spectra` -> `proto_Spectra`, `spectra_window_walrus` ->
 *  `Spectra_window_walrus`). Other names, `Spectra_tmppca` among them, are
 *  returned as they are. */
export function canonicalSpectraName(name: string): string {
  return name.replace(SPECTRA_SERIES, "$1Spectra");
}

/** The name without its suppression suffix. */
export function stripVariant(name: string): string {
  return name.replace(VARIANT_SUFFIX_ALL, "");
}

/** Marks the DICOM series of an image or map the study also holds as NIfTI. */
export const DICOM_TWIN = " (DICOM)";

/** The series name without that mark. */
export function stripDicomTwin(name: string): string {
  return name.endsWith(DICOM_TWIN) ? name.slice(0, -DICOM_TWIN.length) : name;
}

/** The entry to keep selected for a remembered label: the one with that label,
 *  else the one that differs from it only by the DICOM mark. */
export function entryForLabel<T extends { label: string }>(entries: T[], label: string): T | undefined {
  return (
    entries.find((e) => e.label === label) ??
    entries.find((e) => stripDicomTwin(e.label) === stripDicomTwin(label))
  );
}

/** Variants present among the loaded series, in canonical order. */
export function availableVariants(names: Iterable<string>): Variant[] {
  const present = new Set<Variant>();
  for (const n of names) present.add(variantOf(n));
  return VARIANT_ORDER.filter((v) => present.has(v));
}

/** A measured map (B0map_Hz) is the same whichever suppression is shown. */
export function isMeasuredMap(name: string): boolean {
  return name.includes("B0map");
}

/** Variants a study can be switched between, in canonical order: those of its
 *  loaded spectra, or those its maps name when it has no spectra. */
export function studyVariants(cubes: Iterable<string>, maps: Iterable<string>): Variant[] {
  const fromCubes = availableVariants(cubes);
  if (fromCubes.length > 0) return fromCubes;
  const present = new Set<Variant>();
  for (const n of maps) if (!isMeasuredMap(n)) present.add(variantIn(n));
  return VARIANT_ORDER.filter((v) => present.has(v));
}

/** Fitters present among the loaded series, in canonical order. */
export function availableFitters(names: Iterable<string>): Fitter[] {
  const present = new Set<Fitter>();
  for (const n of names) {
    const f = fitterOf(n);
    if (f) present.add(f);
  }
  return FITTER_ORDER.filter((f) => present.has(f));
}

/** WALRUS when present, then L2, then the unsuppressed series. */
export function pickPreferredVariant(available: Variant[]): Variant {
  return VARIANT_ORDER.find((v) => available.includes(v)) ?? "raw";
}

/**
 * The name of `base` (Spectra, Fits, ...) for a variant and fitter: the
 * fitter-specific series when the study has one, else the shared one. A study
 * holds its WALRUS series under whichever suffix its build wrote; when it has
 * neither, the current name is returned.
 */
export function seriesKey(
  names: { has(name: string): boolean },
  base: string,
  variant: Variant,
  fitter: Fitter | null,
): string {
  const candidates = variant === "raw" ? [base] : VARIANT_TOKENS[variant].map((t) => `${base}_${t}`);
  for (const name of candidates) {
    if (fitter && names.has(`${name}_${fitter}`)) return `${name}_${fitter}`;
    if (names.has(name)) return name;
  }
  return candidates[0];
}

/** The denoised DMI spectra, the main DMI output beside the scanner's raw `Spectra`. */
export const DENOISED_SPECTRA = "Spectra_tmppca";

/** The full-range spectrum series the panel opens for a variant: the denoised
 *  DMI series when the study has one, `Spectra` of that variant otherwise. */
export function fullSpectrumKey(
  names: { has(name: string): boolean },
  variant: Variant,
  fitter: Fitter | null,
): string {
  if (variant === "raw" && names.has(DENOISED_SPECTRA)) return DENOISED_SPECTRA;
  return seriesKey(names, "Spectra", variant, fitter);
}

/**
 * The other full-range spectrum for the COMPARE overlay, with its legend
 * label: the raw `Spectra` beside the denoised DMI series or a suppressed
 * variant, the first suppressed series beside the raw one. Null when there is
 * none.
 */
export function compareSeriesKey(
  names: { has(name: string): boolean },
  variant: Variant,
): { name: string; label: string } | null {
  const raw = { name: "Spectra", label: "raw" };
  if (variant !== "raw") return names.has(raw.name) ? raw : null;
  if (names.has(DENOISED_SPECTRA) && names.has(raw.name)) return raw;
  for (const v of ["walrus", "L2"] as const) {
    const name = seriesKey(names, "Spectra", v, null);
    if (names.has(name)) return { name, label: v };
  }
  return null;
}
