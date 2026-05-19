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
  let lastN = 0;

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
      // ppm axis runs high -> low; uPlot supports descending via auto-range,
      // but we force the scale via scales.x.range.
      scales: {
        x: {
          time: false,
          auto: false,
          range: () => [ppmRange[0], ppmRange[1]],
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
          label: "Signal (a.u.)",
          labelSize: 28,
        },
      ],
      series: [
        { label: "ppm", value: (_u, v) => (v == null ? "—" : v.toFixed(3)) },
        { label: "spectrum", stroke: COLORS.spectrum, width: 1, scale: "y" },
        { label: "fit",      stroke: COLORS.fit,      width: 1.25, scale: "y" },
        { label: "baseline", stroke: COLORS.baseline, width: 1, scale: "y" },
        { label: "residual", stroke: COLORS.residual, width: 0.75, scale: "y" },
      ],
      legend: { show: true, live: true },
      padding: [12, 8, 8, 8],
    };
  }

  function dataArrays(
    ppmArr: Float32Array,
    t: typeof traces,
  ): [number[], (number | null)[], (number | null)[], (number | null)[], (number | null)[]] {
    const x = Array.from(ppmArr);
    const n = ppmArr.length;
    const blank = new Array<number | null>(n).fill(null);
    return [
      x,
      t.spectrum ? Array.from(t.spectrum) : blank,
      t.fit      ? Array.from(t.fit)      : blank,
      t.baseline ? Array.from(t.baseline) : blank,
      t.residual ? Array.from(t.residual) : blank,
    ];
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
    const data = dataArrays(ppm, traces);
    if (!plot || ppm.length !== lastN) {
      plot?.destroy();
      const { clientWidth, clientHeight } = container;
      plot = new uPlot(
        buildOptions(clientWidth || 600, clientHeight || 300),
        data as unknown as uPlot.AlignedData,
        container,
      );
      lastN = ppm.length;
    } else {
      plot.setData(data as unknown as uPlot.AlignedData);
    }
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
    min-height: 400px;
    background: #1a1a1a;
    border-radius: 8px;
    padding: 0.5rem;
    position: relative;
  }
  .header {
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
    flex: 1;
    min-height: 0;
    width: 100%;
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
