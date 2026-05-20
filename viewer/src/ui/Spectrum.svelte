<script lang="ts">
  // uPlot-backed spectrum panel. Renders raw / fit / baseline / residual
  // traces against a ppm axis. Inverted x-axis per MRS convention (high to low).
  import { onMount } from "svelte";
  import uPlot, { type Options } from "uplot";
  import "uplot/dist/uPlot.min.css";

  let {
    ppm = null,
    traces = {},
    voxel = null,
    ppmRange = [4.2, 0.5] as [number, number],
    yRange = null,
  }: {
    ppm: Float32Array | null;
    traces: { spectrum?: Float32Array; fit?: Float32Array; baseline?: Float32Array; residual?: Float32Array };
    voxel: { x: number; y: number; z: number } | null;
    ppmRange?: [number, number]; // [hi, lo] — inverted per MRS convention
    /** Fixed y-axis range. When non-null, overrides the data-driven autoscale
     *  — used by the "stable-axis" toggle to keep the axis from moving while
     *  phase / voxel changes. */
    yRange?: [number, number] | null;
  } = $props();

  let container: HTMLDivElement;
  let plot: uPlot | null = null;

  const COLORS = {
    spectrum: "#eeeeee",
    fit:      "#4cc9f0",
    baseline: "#f9844a",
    residual: "#888888",
  };

  function buildOptions(width: number, height: number): Options {
    return {
      width,
      height,
      cursor: { drag: { x: true, y: false } },
      // ppm data is reversed to ascending in dataArrays() (uPlot requirement).
      // To get the standard MRS orientation (high ppm on the LEFT), we flip
      // the visual direction with scales.x.dir = -1. The displayed range is
      // [ppmRange.lo, ppmRange.hi] in ascending form; dir does the flip.
      scales: {
        x: {
          time: false,
          auto: false,
          dir: -1,
          range: () => [
            Math.min(ppmRange[0], ppmRange[1]),
            Math.max(ppmRange[0], ppmRange[1]),
          ],
        },
        y: {
          auto: yRange == null,
          // Stable-axis mode: caller-supplied fixed range (no padding,
          // already includes whatever margin the caller wants). Otherwise
          // auto-scale with 10% padding when data is present; tidy [-1, 1]
          // fallback for the empty placeholder.
          range: yRange != null
            ? () => [yRange[0], yRange[1]]
            : (_u, dataMin, dataMax) => {
                if (dataMin == null || dataMax == null) return [-1, 1];
                if (dataMin === dataMax) {
                  const d = Math.abs(dataMin) || 1;
                  return [dataMin - d, dataMax + d];
                }
                const pad = (dataMax - dataMin) * 0.1;
                return [dataMin - pad, dataMax + pad];
              },
        },
      },
      axes: [
        {
          stroke: "#999",
          grid: { stroke: "#222", width: 1 },
          values: (_u, splits) => splits.map((v) => v.toFixed(1)),
          label: "Chemical shift (ppm)",
          labelSize: 24,
        },
        {
          stroke: "#999",
          grid: { stroke: "#222", width: 1 },
          values: (_u, splits) => splits.map(formatSignal),
          label: "Signal (a.u.)",
          labelSize: 44,
          size: 60,
        },
      ],
      series: [
        { label: "ppm", value: (_u, v) => (v == null ? "—" : v.toFixed(3)) },
        { label: "spectrum", stroke: COLORS.spectrum, width: 1, scale: "y", value: formatLegendVal },
        { label: "fit",      stroke: COLORS.fit,      width: 1.25, scale: "y", value: formatLegendVal },
        { label: "baseline", stroke: COLORS.baseline, width: 1, scale: "y", value: formatLegendVal },
        { label: "residual", stroke: COLORS.residual, width: 0.75, scale: "y", value: formatLegendVal },
      ],
      legend: { show: true, live: true },
      padding: [12, 8, 8, 8],
    };
  }

  function formatSignal(v: number | null | undefined): string {
    if (v == null) return "—";
    const a = Math.abs(v);
    if (a === 0) return "0";
    if (a < 1e-3 || a >= 1e4) return v.toExponential(1);
    return v.toPrecision(3);
  }

  function formatLegendVal(_u: uPlot, v: number | null | undefined): string {
    return v == null ? "—" : formatSignal(v);
  }

  function dataArrays(
    ppmArr: Float32Array,
    t: typeof traces,
  ): [number[], (number | null)[], (number | null)[], (number | null)[], (number | null)[]] {
    // uPlot requires monotonically-ascending x. MRS data come in
    // ppm-descending so we reverse both x and every y series here.
    const n = ppmArr.length;
    const x = new Array<number>(n);
    for (let i = 0; i < n; i++) x[i] = ppmArr[n - 1 - i];
    const rev = (a: Float32Array | undefined): (number | null)[] => {
      if (!a) return new Array<number | null>(n).fill(null);
      const out = new Array<number | null>(n);
      for (let i = 0; i < n; i++) out[i] = a[n - 1 - i];
      return out;
    };
    return [x, rev(t.spectrum), rev(t.fit), rev(t.baseline), rev(t.residual)];
  }

  /** Two-point placeholder so the empty plot still draws axes + grid. All
   *  traces are null — the y.range fallback in buildOptions gives a neutral
   *  [-1, 1] view until real data arrives. */
  function placeholderData(): uPlot.AlignedData {
    const lo = Math.min(ppmRange[0], ppmRange[1]);
    const hi = Math.max(ppmRange[0], ppmRange[1]);
    return [
      [lo, hi],
      [null, null],
      [null, null],
      [null, null],
      [null, null],
    ] as unknown as uPlot.AlignedData;
  }

  function buildPlot(data: uPlot.AlignedData) {
    plot?.destroy();
    const { clientWidth, clientHeight } = container;
    plot = new uPlot(
      buildOptions(clientWidth || 600, clientHeight || 300),
      data,
      container,
    );
  }

  onMount(() => {
    const ro = new ResizeObserver(() => {
      if (!plot || !container) return;
      const { clientWidth, clientHeight } = container;
      plot.setSize({ width: clientWidth, height: clientHeight });
    });
    ro.observe(container);
    // Mount an empty plot so the panel shows an axis frame from the start
    // (matches how NiiVue mounts a blank canvas before any volume loads).
    buildPlot(placeholderData());
    return () => {
      ro.disconnect();
      plot?.destroy();
      plot = null;
    };
  });

  $effect(() => {
    // Force the effect to subscribe to ppmRange + yRange — buildOptions reads
    // them via closure but Svelte 5 only tracks state read directly inside
    // the effect.
    void ppmRange[0]; void ppmRange[1];
    void (yRange && (yRange[0] + yRange[1]));
    const haveAnyTrace = !!(traces.spectrum ?? traces.fit ?? traces.baseline ?? traces.residual);
    if (!ppm || !haveAnyTrace) {
      // No real data — keep showing the placeholder axis frame.
      // (We don't rebuild here on every ppmRange change while empty — it'd
      // be wasted work and the placeholder ppm spans the full default range
      // anyway.)
      return;
    }
    // Real data — rebuild with the actual traces. We always rebuild rather
    // than setData because uPlot's y-axis can get stuck in `u-off` state
    // when transitioning from all-null traces.
    buildPlot(dataArrays(ppm, traces) as unknown as uPlot.AlignedData);
  });
</script>

<div class="spectrum">
  <div class="header">
    <span class="label">Spectrum</span>
    {#if voxel}
      <span class="voxel">voxel ({voxel.x}, {voxel.y}, {voxel.z})</span>
    {:else}
      <span class="hint">click a voxel on the brain</span>
    {/if}
  </div>
  <div bind:this={container} class="plot"></div>
</div>

<style>
  .spectrum {
    display: flex;
    flex-direction: column;
    height: 100%;
    background: #1a1a1a;
    border-radius: 8px;
    padding: 0.5rem;
    position: relative;
    overflow: hidden;
  }
  .header {
    flex: 0 0 auto;
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    padding: 0 0.5rem 0.25rem;
    font-size: 0.85rem;
  }
  .label { color: #ccc; font-weight: 600; }
  .voxel { color: #6bd; font-family: ui-monospace, monospace; }
  .hint  { color: #666; }
  .plot {
    flex: 1 1 0;
    min-height: 0;
    width: 100%;
    overflow: hidden;
    position: relative;
  }
  :global(.uplot .u-legend) {
    color: #bbb !important;
    background: transparent !important;
  }
  :global(.uplot .u-legend .u-marker) {
    border-radius: 2px;
  }
</style>
