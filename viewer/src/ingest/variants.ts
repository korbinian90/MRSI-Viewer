// Lipid-suppression variants and fitters of a study's spectroscopy series.
//
// The standard acquisition runs WALINET, so the WALINET series are the normal
// case and the unsuppressed ones the comparison, not the other way round.
//
// Series names follow `<name>[_walinet|_L2][_phive|_spreg]`. The fitter token
// only appears when one acquisition was fitted by both fitters, and only on
// what a fitter produced (Fits, Baselines, Spectra_window, maps); the full
// Spectra series is shared.

export type Variant = "walinet" | "L2" | "raw";

/** Canonical order, which is also the default preference. */
export const VARIANT_ORDER: readonly Variant[] = ["walinet", "L2", "raw"];

export const VARIANT_LABELS: Record<Variant, string> = {
  walinet: "WALINET",
  L2: "L2",
  raw: "no suppression",
};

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

/** The variant a series name belongs to (Spectra_walinet, Fits_L2_spreg, Spectra). */
export function variantOf(name: string): Variant {
  const n = stripFitter(name);
  if (n.endsWith("_walinet")) return "walinet";
  if (n.endsWith("_L2")) return "L2";
  return "raw";
}

/** Variants present among the loaded series, in canonical order. */
export function availableVariants(names: Iterable<string>): Variant[] {
  const present = new Set<Variant>();
  for (const n of names) present.add(variantOf(n));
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

/** WALINET when present, then L2, then the unsuppressed series. */
export function pickPreferredVariant(available: Variant[]): Variant {
  return VARIANT_ORDER.find((v) => available.includes(v)) ?? "raw";
}

/**
 * The name of `base` (Spectra, Fits, ...) for a variant and fitter: the
 * fitter-specific series when the study has one, else the shared one.
 */
export function seriesKey(
  names: { has(name: string): boolean },
  base: string,
  variant: Variant,
  fitter: Fitter | null,
): string {
  const name = variant === "raw" ? base : `${base}_${variant}`;
  if (fitter && names.has(`${name}_${fitter}`)) return `${name}_${fitter}`;
  return name;
}
