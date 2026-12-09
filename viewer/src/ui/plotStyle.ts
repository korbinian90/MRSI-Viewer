// The look of the spectrum plot, shared by the canvas (Spectrum.svelte) and
// the SVG export (spectrumSvg.ts).

import { DEUTERIUM_PEAKS, PHOSPHORUS_PEAKS, type Nucleus } from "../ingest/nucleus";
import type { PlotTrace } from "./plotData";

export type Theme = "dark" | "light";

export interface PeakMarker {
  ppm: number;
  label: string;
}

/** Reference shifts for the metabolites the pipeline fits
 *  (Govindaraju 2000 multiplet centres). GABA+ is marked at its 2.28 ppm
 *  resonance; the 3.01 ppm one is buried under tCr. Sorted high to low ppm so
 *  adjacent labels can stagger onto two rows. */
export const METABOLITE_REFS: readonly PeakMarker[] = [
  { ppm: 3.56, label: "mIns" },
  { ppm: 3.42, label: "Tau" },
  { ppm: 3.2, label: "tCho" },
  { ppm: 3.03, label: "tCr" },
  { ppm: 2.35, label: "Glx" },
  { ppm: 2.28, label: "GABA+" },
  { ppm: 2.01, label: "tNAA" },
];

/** The reference lines REFS draws for a study of `nucleus`. */
export function peakMarkers(nucleus: Nucleus): readonly PeakMarker[] {
  return nucleus === "2H" ? DEUTERIUM_PEAKS : nucleus === "31P" ? PHOSPHORUS_PEAKS : METABOLITE_REFS;
}

export const PLOT_COLOURS: Record<
  Theme,
  { bg: string; axis: string; grid: string; text: string; zero: string; ref: string; refLabel: string }
> = {
  dark: { bg: "#1a1a1a", axis: "#999", grid: "#222", text: "#ccc", zero: "#666", ref: "#555", refLabel: "#aaa" },
  light: { bg: "#ffffff", axis: "#222", grid: "#dddddd", text: "#222", zero: "#aaa", ref: "#888", refLabel: "#444" },
};

export const strokeOf = (t: PlotTrace, theme: Theme): string => t.colour[theme === "light" ? 1 : 0];

/** A trace's dash pattern for lines `width` times the base width: dashes grow
 *  with thicker lines and never shrink. */
export const scaledDash = (t: PlotTrace, width: number): number[] | undefined =>
  t.dash?.map((v) => v * Math.max(1, width));

/** An axis or legend value: three significant digits, exponential when tiny or huge. */
export function formatSignal(v: number | null | undefined): string {
  if (v == null) return "—";
  const a = Math.abs(v);
  if (a === 0) return "0";
  if (a < 1e-3 || a >= 1e4) return v.toExponential(1);
  return v.toPrecision(3);
}
