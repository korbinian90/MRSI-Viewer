// Peak integrals of one voxel across the repetitions of a dynamic (DMI) study.

import { DEUTERIUM_PEAKS } from "./nucleus";

/** Half width of each peak's integration window. At 7T a 2H point is about
 *  0.065 ppm, so a window holds about 8 points; at 3T about 5. */
export const PEAK_HALF_WIDTH_PPM = 0.25;

export type Normalisation = "absolute" | "hdo" | "first";

export const NORMALISATIONS: Record<Normalisation, string> = {
  absolute: "Absolute",
  hdo: "Relative to HDO",
  first: "Relative to repetition 1",
};

/** The integral of |spectrum| over ppm within +-`half` of each peak; phase
 *  does not enter. */
export function peakIntegrals(
  ppm: ArrayLike<number>,
  re: ArrayLike<number>,
  im: ArrayLike<number>,
  peaks: readonly { ppm: number }[] = DEUTERIUM_PEAKS,
  half = PEAK_HALF_WIDTH_PPM,
): number[] {
  const step = ppm.length > 1 ? Math.abs(ppm[1] - ppm[0]) : 1;
  return peaks.map((p) => {
    let sum = 0;
    for (let i = 0; i < ppm.length; i++) {
      if (Math.abs(ppm[i] - p.ppm) <= half) sum += Math.hypot(re[i], im[i]);
    }
    return sum * step;
  });
}

/** `values[rep][peak]` as shown: as measured, divided by the repetition's
 *  first peak (HDO), or by the peak's value in the first repetition. Null
 *  where that is undefined, a gap in the plot. */
export function normalised(values: number[][], mode: Normalisation): (number | null)[][] {
  return values.map((row) =>
    row.map((v, p) => {
      const q = mode === "absolute" ? v : v / (mode === "hdo" ? row[0] : values[0][p]);
      return Number.isFinite(q) ? q : null;
    }),
  );
}

/** The time course as CSV: repetition, minutes since the first, one column per peak. */
export function timeCourseCsv(
  times: (number | null)[],
  values: number[][],
  peaks: readonly { label: string }[] = DEUTERIUM_PEAKS,
): string {
  const rows = values.map((row, r) => {
    const t = times[r];
    return [
      r + 1,
      t === null ? "" : (t / 60).toFixed(3),
      ...row.map((v) => (Number.isFinite(v) ? v.toPrecision(6) : "")),
    ].join(",");
  });
  return [["repetition", "time_min", ...peaks.map((p) => p.label)].join(","), ...rows].join("\n") + "\n";
}
