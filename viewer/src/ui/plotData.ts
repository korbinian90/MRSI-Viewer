/** One line of the spectrum plot: its values on the plot's ppm axis and how it is drawn. */
export interface PlotTrace {
  key: string;
  label: string;
  data: Float32Array;
  /** Stroke for the dark and the light theme. */
  colour: readonly [dark: string, light: string];
  /** Dash pattern in px, null for a solid line. */
  dash: readonly number[] | null;
  /** Multiplier on the base line width. */
  width: number;
  /** Drawing layer: higher layers are drawn over lower ones. */
  layer: number;
  /** The factor `data` carries over the stored series: amplitude calibration times peak gain. */
  scale?: number;
}

/** The traces in drawing order: by layer, keeping the given order within one. */
export function drawOrder<T extends { layer: number }>(traces: T[]): T[] {
  return traces
    .map((t, i) => [t, i] as const)
    .sort((a, b) => a[0].layer - b[0].layer || a[1] - b[1])
    .map(([t]) => t);
}

/** Orient one voxel's traces into uPlot columns: the ppm axis, then one column per trace.
 *
 * uPlot needs x ascending whatever the axis direction; the plot's inverted x
 * scale is what shows MRS high-to-low. The ppm axis arrives descending from the
 * DICOM path and ascending from the NIfTI one, so the order is decided
 * from the data rather than assumed.
 */
export function dataArrays(
  ppm: Float32Array,
  traces: (Float32Array | undefined)[],
): [number[], ...(number | null)[][]] {
  const n = ppm.length;
  const flip = n > 1 && ppm[0] > ppm[n - 1];
  const src = (i: number) => (flip ? n - 1 - i : i);

  const x = new Array<number>(n);
  for (let i = 0; i < n; i++) x[i] = ppm[src(i)];

  // Non-finite samples (NaN where a narrower overlay was resampled onto a wider
  // axis) become null so uPlot draws a gap and the autoscale ignores them.
  const col = (a: Float32Array | undefined): (number | null)[] => {
    const out = new Array<number | null>(n).fill(null);
    if (!a) return out;
    for (let i = 0; i < n; i++) {
      const v = a[src(i)];
      out[i] = Number.isFinite(v) ? v : null;
    }
    return out;
  };

  return [x, ...traces.map(col)];
}

/** A drag selection in CSS px of the plotting area, as uPlot reports it. */
export interface DragBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * What a drag selected: the ppm section as [hi, lo] when it spanned part of
 * the x axis, the signal range as [lo, hi] when it spanned part of the y axis.
 * A sideways drag spans the full height and an up-or-down drag the full width,
 * so that axis is left alone. Drags under `minPx` are clicks.
 */
export function dragRanges(
  box: DragBox,
  plotWidth: number,
  plotHeight: number,
  xAt: (px: number) => number,
  yAt: (px: number) => number,
  minPx = 8,
): { ppm: [number, number] | null; signal: [number, number] | null } {
  const alongX = box.width >= minPx && !(box.left <= 0.5 && box.width >= plotWidth - 1);
  const alongY = box.height >= minPx && !(box.top <= 0.5 && box.height >= plotHeight - 1);
  const span = (a: number, b: number): [number, number] | null =>
    Number.isFinite(a) && Number.isFinite(b) && a !== b ? [Math.min(a, b), Math.max(a, b)] : null;
  const x = alongX ? span(xAt(box.left), xAt(box.left + box.width)) : null;
  return {
    ppm: x ? [x[1], x[0]] : null,
    signal: alongY ? span(yAt(box.top), yAt(box.top + box.height)) : null,
  };
}
