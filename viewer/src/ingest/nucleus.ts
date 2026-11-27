// The nucleus a study's spectra were measured on. It sets the ppm reference,
// the peak markers, and which controls the spectrum panel offers.

export type Nucleus = "1H" | "2H";

/** HDO, deuterated water, sits where water does in 1H. */
export const HDO_PPM = 4.7;

/** The peaks of a 2H (DMI) study, high to low ppm: water, glucose C6,6',
 *  glutamate + glutamine C4 and lactate C3. */
export const DEUTERIUM_PEAKS: readonly { ppm: number; label: string }[] = [
  { ppm: HDO_PPM, label: "HDO" },
  { ppm: 3.8, label: "Glc" },
  { ppm: 2.4, label: "Glx" },
  { ppm: 1.3, label: "Lac" },
];

/** "1H" or "2H" from a DICOM ResonantNucleus, a NIfTI-MRS ResonantNucleus
 *  (an array) or a meta.json `nucleus`; undefined for anything else. */
export function parseNucleus(v: unknown): Nucleus | undefined {
  const s = Array.isArray(v) ? v[0] : v;
  if (typeof s !== "string") return undefined;
  const t = s.trim().toUpperCase();
  return t === "1H" || t === "2H" ? t : undefined;
}

/** The study's nucleus: the first a spectra cube records, 1H when none does. */
export function studyNucleus(cubes: Iterable<{ nucleus?: Nucleus }>): Nucleus {
  for (const c of cubes) if (c.nucleus) return c.nucleus;
  return "1H";
}

/** Larmor frequency per field in MHz/T. */
export const GYROMAGNETIC_MHZ_PER_T: Record<Nucleus, number> = { "1H": 42.577, "2H": 6.536 };

/** Field strength in T of a study measured at `frequencyMhz`; null when unknown. */
export function fieldStrengthT(frequencyMhz: number, nucleus: Nucleus): number | null {
  return frequencyMhz > 0 ? frequencyMhz / GYROMAGNETIC_MHZ_PER_T[nucleus] : null;
}
