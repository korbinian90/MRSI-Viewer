// Lipid-suppression variants of a study's spectroscopy series.
//
// The standard acquisition runs WALINET, so the WALINET series are the normal
// case and the unsuppressed ones the comparison, not the other way round.

export type Variant = "walinet" | "L2" | "raw";

/** Canonical order, which is also the default preference. */
export const VARIANT_ORDER: readonly Variant[] = ["walinet", "L2", "raw"];

export const VARIANT_LABELS: Record<Variant, string> = {
  walinet: "WALINET",
  L2: "L2",
  raw: "no suppression",
};

/** The variant a series name belongs to (Spectra_walinet, Fits_L2, Spectra). */
export function variantOf(name: string): Variant {
  if (name.endsWith("_walinet")) return "walinet";
  if (name.endsWith("_L2")) return "L2";
  return "raw";
}

/** Variants present among the loaded series, in canonical order. */
export function availableVariants(names: Iterable<string>): Variant[] {
  const present = new Set<Variant>();
  for (const n of names) present.add(variantOf(n));
  return VARIANT_ORDER.filter((v) => present.has(v));
}

/** WALINET when present, then L2, then the unsuppressed series. */
export function pickPreferredVariant(available: Variant[]): Variant {
  return VARIANT_ORDER.find((v) => available.includes(v)) ?? "raw";
}
