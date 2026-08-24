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
