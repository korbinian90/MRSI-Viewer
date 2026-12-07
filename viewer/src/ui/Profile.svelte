<script lang="ts">
  // The map on screen along one axis of the spectra grid: through the
  // crosshair voxel, or as the mean of each slice within the ROI.
  import { onMount } from "svelte";
  import uPlot from "uplot";
  import "uplot/dist/uPlot.min.css";
  import { invertAffine4, type Vec3 } from "../ingest/affine";
  import type { Grid } from "../ingest/mrsiFrame";
  import { shownMapField } from "../ingest/roi";
  import { axisName, gridVoxelAt, lineProfile, profileCsv, roiProfile, type Axis } from "../ingest/profile";
  import { downloadBlob } from "./download";
  import { mapBuffer } from "./mapField";
  import { PLOT_COLOURS, type Theme } from "./plotStyle";
  import { SLOT } from "./spectrumSeries";

  let {
    axis,
    grid,
    map,
    crosshairMm,
    members = null,
    theme = "dark",
  }: {
    axis: Axis;
    grid: Grid;
    /** The map on screen and its volume shown (a 4D base image shows the repetition). */
    map: { label: string; niftiFile: File; frame: number };
    /** The crosshair in world mm; null before a pick. */
    crosshairMm: readonly number[] | null;
    /** The ROI voxels on the grid; the profile is then the ROI's mean per slice. */
    members?: Vec3[] | null;
    theme?: Theme;
  } = $props();

  const HEIGHT = 150;
  let container: HTMLDivElement;
  let plot: uPlot | null = null;

  let file = $state.raw<{ of: File; buf: ArrayBuffer } | null>(null);
  let error = $state<string | null>(null);
  $effect(() => {
    const m = map;
    if (file?.of === m.niftiFile) return;
    let cancelled = false;
    error = null;
    mapBuffer(m.niftiFile)
      .then((buf) => {
        if (!cancelled) file = { of: m.niftiFile, buf };
      })
      .catch((e: unknown) => {
        if (!cancelled) error = `${m.label} could not be read: ${e instanceof Error ? e.message : String(e)}`;
      });
    return () => {
      cancelled = true;
    };
  });
  const field = $derived.by(() => {
    if (file?.of !== map.niftiFile) return null;
    try {
      return shownMapField(file.buf, map.label, map.frame);
    } catch (e: unknown) {
      console.warn(`[profile] ${map.label} not read:`, e);
      return null;
    }
  });

  const through = $derived.by((): Vec3 | null => {
    const inv = invertAffine4(grid.affine);
    return inv && crosshairMm ? gridVoxelAt(grid, inv, crosshairMm) : null;
  });
  const inRoi = $derived(!!members && members.length > 0);
  const profile = $derived.by(() => {
    if (!field) return null;
    if (inRoi) return roiProfile(field, grid, members!, axis);
    return through ? lineProfile(field, grid, through, axis) : null;
  });
  const name = $derived(axisName(grid.affine, axis));
  const xLabel = $derived(`${name}, mm`);
  const heading = $derived(
    inRoi
      ? `${map.label} along ${name}, ROI mean per slice`
      : through
        ? `${map.label} along ${name} through voxel (${through.join(", ")})`
        : `${map.label} along ${name}: click a voxel on the brain`,
  );

  function draw(): void {
    plot?.destroy();
    plot = null;
    if (!container || !profile) return;
    const axisStyle = {
      stroke: PLOT_COLOURS[theme].axis,
      grid: { stroke: PLOT_COLOURS[theme].grid },
      ticks: { stroke: PLOT_COLOURS[theme].grid },
    };
    // uPlot needs x ascending; the axis may run against the world direction.
    const order = profile.positions.map((_, i) => i).sort((a, b) => profile.positions[a] - profile.positions[b]);
    const x = order.map((i) => profile.positions[i]);
    const y = order.map((i) => (Number.isFinite(profile.values[i]) ? profile.values[i] : null));
    const mark = !inRoi && through ? profile.positions[through[axis]] : null;
    plot = new uPlot(
      {
        width: container.clientWidth || 600,
        height: HEIGHT,
        scales: { x: { time: false } },
        axes: [
          { ...axisStyle, label: xLabel },
          { ...axisStyle, size: 60 },
        ],
        series: [
          { label: "mm" },
          { label: map.label, stroke: SLOT[0][theme === "light" ? 1 : 0], width: 1.5, points: { size: 5 } },
        ],
        hooks: {
          draw: [
            (u: uPlot) => {
              const xv = mark === null ? NaN : u.valToPos(mark, "x", true);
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
      [x, y],
      container,
    );
  }

  $effect(() => {
    void profile;
    void theme;
    draw();
  });

  onMount(() => {
    const ro = new ResizeObserver(() => plot?.setSize({ width: container.clientWidth, height: HEIGHT }));
    ro.observe(container);
    return () => {
      ro.disconnect();
      plot?.destroy();
    };
  });

  function saveCsv(): void {
    if (!profile) return;
    const where = inRoi ? "roi" : through ? `x${through[0]}_y${through[1]}_z${through[2]}` : "";
    downloadBlob(
      profileCsv(profile, xLabel, map.label),
      `profile_${map.label}_${"xyz"[axis]}_${where}.csv`.replace(/[^\w.+-]+/g, "_"),
      "text/csv",
    );
  }
</script>

<div class="profile">
  <div class="head">
    <span class="title">Profile · {heading}</span>
    <button
      type="button"
      onclick={saveCsv}
      disabled={!profile}
      title="The profile as CSV: index, position in mm, value"
    >
      CSV
    </button>
  </div>
  {#if error}<p class="err">{error}</p>{/if}
  <div bind:this={container}></div>
</div>

<style>
  .profile {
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
    color: #bbb;
  }
  button {
    background: #222;
    color: #bbb;
    border: 1px solid #333;
    border-radius: 4px;
    font: inherit;
    font-size: 0.72rem;
    padding: 0.2rem 0.5rem;
    cursor: pointer;
  }
  button:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }
  .err {
    color: #f77;
    margin: 0.25rem 0;
  }
</style>
