export type Traces = {
  spectrum?: Float32Array;
  compare?: Float32Array;
  fit?: Float32Array;
  baseline?: Float32Array;
  residual?: Float32Array;
};

export type PlotColumns = [
  number[],
  (number | null)[],
  (number | null)[],
  (number | null)[],
  (number | null)[],
  (number | null)[],
];

/** Orient one voxel's traces into uPlot columns.
 *
 * uPlot needs x ascending whatever the axis direction; the plot's inverted x
 * scale is what shows MRS high-to-low. The ppm axis arrives descending from the
 * DICOM path and ascending from the NIfTI one, so the order is decided
 * from the data rather than assumed.
 *
 * Column order must match the series list in buildOptions.
 */
export function dataArrays(ppm: Float32Array, t: Traces): PlotColumns {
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

  return [x, col(t.compare), col(t.spectrum), col(t.fit), col(t.baseline), col(t.residual)];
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
