// The nucleus a study's spectra were measured on. It sets the ppm reference,
// the peak markers, and which controls the spectrum panel offers.

export type Nucleus = "1H" | "2H" | "31P";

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

/** The peaks of a 31P study relative to PCr, high to low ppm. Pi moves with pH. */
export const PHOSPHORUS_PEAKS: readonly { ppm: number; label: string }[] = [
  { ppm: 6.8, label: "PE" },
  { ppm: 6.2, label: "PC" },
  { ppm: 4.9, label: "Pi" },
  { ppm: 3.5, label: "GPE" },
  { ppm: 2.9, label: "GPC" },
  { ppm: 0, label: "PCr" },
  { ppm: -2.5, label: "γ-ATP" },
  { ppm: -7.6, label: "α-ATP" },
  { ppm: -16.2, label: "β-ATP" },
];

/** Where the ppm axis puts the carrier of a series that records no reference:
 *  water (HDO for 2H), PCr for 31P. */
export const CARRIER_REFERENCE: Record<Nucleus, { ppm: number; label: string }> = {
  "1H": { ppm: 4.7, label: "water" },
  "2H": { ppm: HDO_PPM, label: "HDO" },
  "31P": { ppm: 0, label: "PCr" },
};

/** The carrier ppm of a series of `nucleus` that records no reference; 1H when unknown. */
export function defaultReferencePpm(nucleus: Nucleus | undefined): number {
  return CARRIER_REFERENCE[nucleus ?? "1H"].ppm;
}

/** The ppm window the plot opens on, [high, low], where the full axis is too wide to read. */
export const DISPLAY_PPM: Partial<Record<Nucleus, [number, number]>> = { "31P": [10, -20] };

/** "1H", "2H" or "31P" from a DICOM ResonantNucleus, a NIfTI-MRS ResonantNucleus
 *  (an array) or a meta.json `nucleus`; undefined for anything else. */
export function parseNucleus(v: unknown): Nucleus | undefined {
  const s = Array.isArray(v) ? v[0] : v;
  if (typeof s !== "string") return undefined;
  const t = s.trim().toUpperCase();
  return t === "1H" || t === "2H" || t === "31P" ? t : undefined;
}

/** The study's nucleus: the first a spectra cube records, 1H when none does. */
export function studyNucleus(cubes: Iterable<{ nucleus?: Nucleus }>): Nucleus {
  for (const c of cubes) if (c.nucleus) return c.nucleus;
  return "1H";
}

/** Larmor frequency per field in MHz/T. */
export const GYROMAGNETIC_MHZ_PER_T: Record<Nucleus, number> = { "1H": 42.577, "2H": 6.536, "31P": 17.235 };

/** Field strength in T of a study measured at `frequencyMhz`; null when unknown. */
export function fieldStrengthT(frequencyMhz: number, nucleus: Nucleus): number | null {
  return frequencyMhz > 0 ? frequencyMhz / GYROMAGNETIC_MHZ_PER_T[nucleus] : null;
}
