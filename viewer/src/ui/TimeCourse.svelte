<script lang="ts">
  // The 2H peak integrals of the picked voxel across the repetitions of a DMI study.
  import { onMount } from "svelte";
  import uPlot from "uplot";
  import "uplot/dist/uPlot.min.css";
  import { DEUTERIUM_PEAKS } from "../ingest/nucleus";
  import {
    NORMALISATIONS,
    normalised,
    PEAK_HALF_WIDTH_PPM,
    timeCourseCsv,
    type Normalisation,
  } from "../ingest/timeCourse";
  import { downloadBlob } from "./download";
  import { PLOT_COLOURS, type Theme } from "./plotStyle";
  import { SLOT } from "./spectrumSeries";

  let {
    times,
    values,
    label,
    voxel,
    repetition = 0,
    theme = "dark",
  }: {
    /** Seconds since the first repetition, or null without acquisition times. */
    times: (number | null)[];
    /** `values[rep][peak]`, as measured. */
    values: number[][];
    /** The series integrated. */
    label: string;
    voxel: { x: number; y: number; z: number } | null;
    /** The repetition on screen, marked on the plot. */
    repetition?: number;
    theme?: Theme;
  } = $props();

  let mode = $state<Normalisation>("absolute");
  let container: HTMLDivElement;
  let plot: uPlot | null = null;

  const timed = $derived(times.every((t) => t !== null));
  const x = $derived(timed ? times.map((t) => t! / 60) : times.map((_, i) => i + 1));
  const shown = $derived(normalised(values, mode));

  function draw(): void {
    plot?.destroy();
    plot = null;
    if (!container) return;
    const axis = {
      stroke: PLOT_COLOURS[theme].axis,
      grid: { stroke: PLOT_COLOURS[theme].grid },
      ticks: { stroke: PLOT_COLOURS[theme].grid },
    };
    const rep = repetition;
    plot = new uPlot(
      {
        width: container.clientWidth || 600,
        height: 170,
        scales: { x: { time: false } },
        axes: [
          // Repetitions are whole numbers.
          {
            ...axis,
            label: timed ? "minutes since repetition 1" : "repetition",
            ...(timed ? {} : { incrs: [1, 2, 5, 10, 20, 50] }),
          },
          { ...axis, size: 60 },
        ],
        series: [
          { label: timed ? "min" : "repetition" },
          ...DEUTERIUM_PEAKS.map((p, i) => ({
            label: p.label,
            stroke: SLOT[i][theme === "light" ? 1 : 0],
            width: 1.5,
            points: { size: 5 },
          })),
        ],
        hooks: {
          draw: [
            (u: uPlot) => {
              const xv = u.valToPos(x[rep] ?? NaN, "x", true);
              if (!Number.isFinite(xv)) return;
              const ctx = u.ctx;
              ctx.save();
              ctx.strokeStyle = PLOT_COLOURS[theme].ref;
              ctx.setLineDash([3, 3]);
              ctx.beginPath();
              ctx.moveTo(xv, u.bbox.top);
              ctx.lineTo(xv, u.bbox.top + u.bbox.height);
              ctx.stroke();
              ctx.restore();
            },
          ],
        },
      },
      [x, ...DEUTERIUM_PEAKS.map((_, p) => shown.map((row) => row[p]))],
      container,
    );
  }

  $effect(() => {
    void shown;
    void x;
    void repetition;
    void theme;
    draw();
  });

  onMount(() => {
    const ro = new ResizeObserver(() => plot?.setSize({ width: container.clientWidth, height: 170 }));
    ro.observe(container);
    return () => {
      ro.disconnect();
      plot?.destroy();
    };
  });

  function saveCsv(): void {
    const v = voxel ? `_x${voxel.x}_y${voxel.y}_z${voxel.z}` : "";
    downloadBlob(timeCourseCsv(times, values), `timecourse${v}.csv`, "text/csv");
  }
</script>

<div class="time-course">
  <div class="head">
    <span class="title">
      Time course · {label} · |·| integral ±{PEAK_HALF_WIDTH_PPM} ppm{voxel
        ? ` · voxel (${voxel.x}, ${voxel.y}, ${voxel.z})`
        : ""}
    </span>
    <select bind:value={mode} aria-label="Normalisation">
      {#each Object.entries(NORMALISATIONS) as [key, text]}
        <option value={key}>{text}</option>
      {/each}
    </select>
    <button type="button" onclick={saveCsv} title="The integrals as measured, one row per repetition.">CSV</button>
  </div>
  <div bind:this={container}></div>
</div>

<style>
  .time-course {
    margin-top: 0.5rem;
  }
  .head {
    display: flex;
    gap: 0.5rem;
    align-items: center;
    font-size: 0.8rem;
    margin-bottom: 0.25rem;
  }
  .title {
    flex: 1;
    min-width: 0;
    color: #bbb;
    /* One line whatever the voxel, so the plot below keeps its place. */
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    font-variant-numeric: tabular-nums;
  }
  select,
  button {
    background: #222;
    color: #bbb;
    border: 1px solid #333;
    border-radius: 4px;
    font: inherit;
    font-size: 0.72rem;
    padding: 0.2rem 0.5rem;
  }
  button {
    cursor: pointer;
  }
</style>
