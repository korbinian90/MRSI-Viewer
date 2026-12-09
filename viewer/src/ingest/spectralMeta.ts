import type { DmiSidecar } from "./dmi";
import { defaultReferencePpm, parseNucleus } from "./nucleus";

type Json = Record<string, unknown>;

const num = (v: unknown): number | undefined => (typeof v === "number" ? v : undefined);

/** A JSON file's content, or null when it does not parse. */
export async function readJson(f: File): Promise<unknown> {
  try {
    return JSON.parse(await f.text());
  } catch {
    return null;
  }
}

/** Merge a `<series>.grid.json` and a study `meta.json` into a spectral axis.
 *
 * The defaults describe 1H frequency-domain series as the pipeline writes them.
 * A 2H study overrides them through its own keys; a 1H study carries none of
 * those, which is what keeps it off the deuterium axis.
 *
 * Throws when neither document determines the axis. Guessing a spectral width
 * or a carrier frequency rescales every ppm position without any visible sign.
 */
export function spectralMetaFrom(grid: unknown, meta: unknown, seriesName: string): DmiSidecar {
  const d = spectralMetaFields(grid, meta);
  if (!Number.isFinite(d.spectralWidthHz) || !Number.isFinite(d.spectrometerFrequencyMhz)) {
    throw new Error(
      `${seriesName}: no spectral axis. Need a ${seriesName}.grid.json with ` +
        `dwelltime_ns and a meta.json with SpectrometerFrequency, or explicit ` +
        `SW_Hz / larmor_MHz for a non-1H study.`,
    );
  }
  return d;
}

/** What the two documents say, with NaN for an axis they leave open: for a series
 *  whose NIfTI-MRS companion carries the axis itself. */
export function spectralMetaFields(grid: unknown, meta: unknown): DmiSidecar {
  const d: DmiSidecar = {
    spectralWidthHz: NaN,
    spectrometerFrequencyMhz: NaN,
    referencePpm: 4.7,
    isTimeDomain: false,
    // The pipeline writes fftshift(fft(conj(fid))). Conjugating before the
    // transform mirrors the frequency axis, and that is what the scanner expects, so
    // the reader compensates rather than the pipeline changing.
    ppmIncreasesWithIndex: true,
    imagSign: 1,
  };

  const g = (grid ?? {}) as Json;
  const dwell = num(g.dwelltime_ns);
  if (dwell !== undefined && dwell > 0) d.spectralWidthHz = 1e9 / dwell;
  // A model-window series is a slice of a longer grid. Without these the slice
  // is spread over the full bandwidth and its ppm positions are meaningless.
  const sl = num(g.signal_length);
  const ia = num(g.interval_a);
  const ib = num(g.interval_b);
  if (sl !== undefined) d.signalLength = sl;
  if (ia !== undefined) d.intervalA = ia;
  if (ib !== undefined) d.intervalB = ib;

  const m = (meta ?? {}) as Json;
  const freq = Array.isArray(m.SpectrometerFrequency) ? num(m.SpectrometerFrequency[0]) : undefined;
  const larmorHz = num(m.larmor_frequency_hz);
  if (freq !== undefined) d.spectrometerFrequencyMhz = freq;
  else if (larmorHz !== undefined) d.spectrometerFrequencyMhz = larmorHz / 1e6;

  const metaDwell = num(m.dwelltime_ns);
  if (!Number.isFinite(d.spectralWidthHz) && metaDwell !== undefined) {
    d.spectralWidthHz = 1e9 / metaDwell;
  }

  const swHz = num(m.SW_Hz);
  const sw = num(m.spectralWidthHz);
  const larmorMhz = num(m.larmor_MHz);
  const f0 = num(m.spectrometerFrequencyMhz);
  const peakPpm = num(m.central_voxel_peak_ppm);
  const refPpm = num(m.referencePpm);
  const fov = num(m.fovMm);
  if (swHz !== undefined) d.spectralWidthHz = swHz;
  if (sw !== undefined) d.spectralWidthHz = sw;
  if (larmorMhz !== undefined) d.spectrometerFrequencyMhz = larmorMhz;
  if (f0 !== undefined) d.spectrometerFrequencyMhz = f0;
  if (peakPpm !== undefined) d.referencePpm = peakPpm;
  if (refPpm !== undefined) d.referencePpm = refPpm;
  if (typeof m.isTimeDomain === "boolean") d.isTimeDomain = m.isTimeDomain;
  if (typeof m.ppmIncreasesWithIndex === "boolean") {
    d.ppmIncreasesWithIndex = m.ppmIncreasesWithIndex;
  }
  if (m.imagSign === 1 || m.imagSign === -1) d.imagSign = m.imagSign;
  if (fov !== undefined) d.fovMm = fov;
  const nucleus = parseNucleus(m.nucleus ?? m.ResonantNucleus);
  if (nucleus) d.nucleus = nucleus;
  if (nucleus && nucleus !== "1H" && peakPpm === undefined && refPpm === undefined) {
    d.referencePpm = defaultReferencePpm(nucleus);
    d.assumedReference = true;
  }
  return d;
}
