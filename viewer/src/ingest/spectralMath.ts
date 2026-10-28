// Pure spectral maths shared by the spectrum panel. Kept out of the component
// so the test runner can reach it: every display defect this viewer has shipped
// lived in this logic while it was inline in App.svelte.

import { ppmAxis, ppmAxisParams, type SpectraCube } from "./spectra";

/** Re{(re + i*im) * e^(i*theta)}, or the magnitude when mode is "abs". */
export function rotatedProjection(
  re: Float32Array | null,
  im: Float32Array | null,
  mode: "real" | "imag" | "abs",
  theta: number,
): Float32Array | null {
  if (!re || !im) return null;
  const n = re.length;
  const out = new Float32Array(n);
  if (mode === "abs") {
    for (let i = 0; i < n; i++) out[i] = Math.hypot(re[i], im[i]);
    return out;
  }
  // "real" and "imag" are the same projection; the buttons differ only in the
  // phase they preset, so the dial stays the one source of the angle.
  const c = Math.cos(theta);
  const s = Math.sin(theta);
  for (let i = 0; i < n; i++) out[i] = re[i] * c - im[i] * s;
  return out;
}

/** Ppm extent `[hi, lo]` of the samples above the noise floor, or null when the
 *  trace is empty, all-zero, or the extent is too small to be useful. */
export function activePpmRange(
  ax: Float32Array,
  probe: Float32Array | null,
): [number, number] | null {
  if (!probe || probe.length === 0) return null;
  let maxAbs = 0;
  for (let i = 0; i < probe.length; i++) {
    const a = Math.abs(probe[i]);
    if (a > maxAbs) maxAbs = a;
  }
  if (maxAbs === 0) return null;

  // 1e-6 of peak: only the exact zeros the FIRE pipeline writes outside the
  // model window / VOI fall below this, so real noise is kept and only genuine
  // zero padding is trimmed. Three consecutive samples guard against a spike.
  const threshold = maxAbs * 1e-6;
  const live = (i: number) =>
    Math.abs(probe[i]) > threshold &&
    Math.abs(probe[i + 1]) > threshold &&
    Math.abs(probe[i + 2]) > threshold;

  let s = 0;
  while (s < probe.length - 2 && !live(s)) s++;
  if (s >= probe.length - 2) return null;
  let e = probe.length - 1;
  while (e > s + 2 && !live(e - 2)) e--;

  const hi = Math.max(ax[s], ax[e]);
  const lo = Math.min(ax[s], ax[e]);
  if (!Number.isFinite(hi) || !Number.isFinite(lo) || hi - lo < 0.1) return null;
  return [hi, lo];
}

type Complex = { real: Float32Array; imag: Float32Array };

/** Share of a voxel's peak that separates a fitted window from what lies
 *  outside it: there a stored window holds zeros or float round-off (below
 *  1e-7 of the peak), inside even a fitted voxel's smallest sample stays above
 *  1e-4 of it. */
const WINDOW_FLOOR = 1e-5;

/** Index range `[first, last]` of the samples a fitted window holds at one
 *  voxel, or null when it holds none or a non-finite one. */
export function windowSupport(v: Complex): [number, number] | null {
  const mag = (i: number) => Math.hypot(v.real[i], v.imag[i]);
  let peak = 0;
  for (let i = 0; i < v.real.length; i++) {
    const h = mag(i);
    if (!Number.isFinite(h)) return null;
    if (h > peak) peak = h;
  }
  if (!(peak > 0)) return null;
  const floor = peak * WINDOW_FLOOR;
  let a = 0;
  while (mag(a) <= floor) a++;
  let b = v.real.length - 1;
  while (mag(b) <= floor) b--;
  return [a, b];
}

/**
 * The factor that puts a fitted window onto the scale of the full spectrum it
 * was cut from, at one voxel: the ratio of their magnitude integrals over the
 * ppm span the window covers. Each sample stands for its bin, and a sample of
 * the full spectrum counts with the part of its bin inside that span, so on a
 * shared grid exactly the window's own samples are compared, and on a finer
 * one (a window zero-filled to a longer grid) the two spans still match. Null
 * when the window is empty at this voxel or the spectrum holds no signal there.
 */
export function windowScaleAt(full: Complex, fullCube: SpectraCube, win: Complex, winCube: SpectraCube): number | null {
  const s = windowSupport(win);
  if (!s) return null;
  const axW = ppmAxis(winCube);
  const stepW = ppmAxisParams(winCube).step;
  let b = 0;
  for (let i = s[0]; i <= s[1]; i++) b += Math.hypot(win.real[i], win.imag[i]);
  b *= stepW;
  const hi = Math.max(axW[s[0]], axW[s[1]]) + stepW / 2;
  const lo = Math.min(axW[s[0]], axW[s[1]]) - stepW / 2;

  const axF = ppmAxis(fullCube);
  const stepF = ppmAxisParams(fullCube).step;
  let a = 0;
  for (let i = 0; i < axF.length; i++) {
    const overlap = Math.min(axF[i] + stepF / 2, hi) - Math.max(axF[i] - stepF / 2, lo);
    // Bins of a shared grid only touch the span's edges; float32 rounding of
    // the axis must not count a sliver of the neighbour.
    if (overlap > stepF * 1e-3) a += Math.hypot(full.real[i], full.imag[i]) * overlap;
  }
  return a > 0 && b > 0 && Number.isFinite(a) ? a / b : null;
}
