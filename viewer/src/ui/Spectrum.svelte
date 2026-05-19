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
  }: {
    ppm: Float32Array | null;
    traces: { spectrum?: Float32Array; fit?: Float32Array; baseline?: Float32Array; residual?: Float32Array };
    voxel: { x: number; y: number; z: number } | null;
    ppmRange?: [number, number]; // [hi, lo] — inverted per MRS convention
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
        y: { auto: true },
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

  onMount(() => {
    const ro = new ResizeObserver(() => {
      if (!plot || !container) return;
      const { clientWidth, clientHeight } = container;
      plot.setSize({ width: clientWidth, height: clientHeight });
    });
    ro.observe(container);
    return () => {
      ro.disconnect();
      plot?.destroy();
      plot = null;
    };
  });

  $effect(() => {
    if (!ppm) {
      plot?.destroy();
      plot = null;
      return;
    }
    // Only render once we actually have at least one trace — otherwise uPlot
    // creates the y-axis with all-null data and freezes it as `u-off`, even
    // after we feed real numbers in via setData.
    const haveAnyTrace = !!(traces.spectrum ?? traces.fit ?? traces.baseline ?? traces.residual);
    if (!haveAnyTrace) return;
    // Force the effect to subscribe to ppmRange — buildOptions reads it via
    // closure but Svelte 5 only tracks state read directly inside the effect.
    void ppmRange[0]; void ppmRange[1];
    const data = dataArrays(ppm, traces);
    // Always rebuild for now — cheap with our small grids and avoids subtle
    // setData/axis-state bugs.
    plot?.destroy();
    const { clientWidth, clientHeight } = container;
    plot = new uPlot(
      buildOptions(clientWidth || 600, clientHeight || 300),
      data as unknown as uPlot.AlignedData,
      container,
    );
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
  {#if !ppm}
    <div class="empty">No spectra loaded yet.</div>
  {/if}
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
  .empty {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    color: #555;
    pointer-events: none;
  }
  :global(.uplot .u-legend) {
    color: #bbb !important;
    background: transparent !important;
  }
  :global(.uplot .u-legend .u-marker) {
    border-radius: 2px;
  }
</style>
