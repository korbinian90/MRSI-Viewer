<script lang="ts">
  // The region of interest: a NIfTI mask chosen or dropped on the image, its
  // label, the coverage a spectra voxel needs to belong to it, and what the
  // region holds (voxel count, mean +- SD of the map on screen). Reports the
  // member voxels and the outline to draw; the parent reads the mean spectrum.
  import { untrack } from "svelte";
  import type { Vec3 } from "../ingest/affine";
  import type { Grid } from "../ingest/mrsiFrame";
  import { readNiftiBuffer } from "../ingest/nifti";
  import {
    regionNiftiFile,
    regionVoxels,
    roiCoverage,
    roiMapStats,
    roiMaskFromNifti,
    roiMembers,
    shownMapField,
    type RoiMask,
  } from "../ingest/roi";
  import { fmtMapValue } from "./format";
  import ToggleButton from "./ToggleButton.svelte";

  export interface RoiRegion {
    members: Vec3[];
    /** The region on the mask's grid, for the outline. */
    display: { name: string; niftiFile: File };
  }

  let {
    study,
    grid,
    map,
    average = $bindable(),
    progress,
    oncancel,
    onregion,
  }: {
    /** The loaded study; a new one drops the ROI. */
    study: unknown;
    /** The spectra grid picks are mapped through; null without one. */
    grid: Grid | null;
    /** The map on screen, whose values the ROI summarises, and its volume shown. */
    map: { label: string; niftiFile: File; frame: number } | null;
    /** Show the ROI's mean spectrum rather than the crosshair voxel's. */
    average: boolean;
    /** Voxels read of the mean spectrum, while it is read. */
    progress: [number, number] | null;
    oncancel: () => void;
    onregion: (region: RoiRegion | null) => void;
  } = $props();

  let input: HTMLInputElement | undefined = $state();
  let mask = $state.raw<RoiMask | null>(null);
  let label = $state<number | null>(null);
  /** Coverage in percent a spectra voxel needs to count. */
  let threshold = $state(50);
  let error = $state<string | null>(null);
  let loads = 0;

  /** Read `file` as the ROI mask. */
  export async function load(file: File): Promise<void> {
    const mine = ++loads;
    error = null;
    try {
      const m = roiMaskFromNifti(await readNiftiBuffer(file), file.name);
      if (mine !== loads) return;
      mask = m;
      label = m.labels.length > 1 ? m.labels[0] : null;
      average = true;
    } catch (e: unknown) {
      if (mine !== loads) return;
      error = `ROI ${file.name} could not be read: ${e instanceof Error ? e.message : String(e)}`;
    }
  }

  function clear(): void {
    loads++;
    mask = null;
    label = null;
    error = null;
    average = false;
  }

  $effect(() => {
    void study;
    untrack(clear);
  });

  const region = $derived(mask ? regionVoxels(mask, label) : null);
  const coverage = $derived(mask && region && grid ? roiCoverage(mask, region, grid) : null);
  const members = $derived(
    coverage && grid ? roiMembers(coverage, grid.dims, Math.min(100, Math.max(1, threshold || 50)) / 100) : [],
  );
  let shown = 0;
  const display = $derived(
    mask && region ? { name: `ROI ${++shown}`, niftiFile: regionNiftiFile(mask, region, "roi") } : null,
  );

  $effect(() => {
    onregion(display ? { members, display } : null);
  });

  /** The file of the map on screen, read for the statistics. */
  let mapBuf = $state.raw<{ of: File; buf: ArrayBuffer } | null>(null);
  $effect(() => {
    const m = map;
    if (!m || !mask || mapBuf?.of === m.niftiFile) return;
    let cancelled = false;
    readNiftiBuffer(m.niftiFile)
      .then((buf) => {
        if (!cancelled) mapBuf = { of: m.niftiFile, buf };
      })
      .catch((e: unknown) => console.warn(`[roi] ${m.label} not read for the ROI statistics:`, e));
    return () => {
      cancelled = true;
    };
  });
  const stats = $derived.by(() => {
    if (!map || !grid || mapBuf?.of !== map.niftiFile || members.length === 0) return null;
    try {
      return roiMapStats(shownMapField(mapBuf.buf, map.label, map.frame), grid.affine, members);
    } catch (e: unknown) {
      console.warn(`[roi] ${map.label} not read for the ROI statistics:`, e);
      return null;
    }
  });

  function onPick(e: Event): void {
    const el = e.currentTarget as HTMLInputElement;
    const file = el.files?.[0];
    el.value = "";
    if (file) void load(file);
  }
</script>

<div class="roi" class:full={mask || error}>
  <ToggleButton
    onclick={() => input?.click()}
    title="Load a region of interest: a NIfTI mask (.nii or .nii.gz) on any grid, binary or a label image, e.g. drawn on an anatomical image or a segmentation. Or drop the file on the image."
  >
    ROI...
  </ToggleButton>
  <input class="hidden" bind:this={input} type="file" accept=".nii,.gz" onchange={onPick} />
  {#if mask}
    <span class="name" title={mask.name}>{mask.name}</span>
    {#if mask.labels.length > 1}
      <label class="pick" title="The label of the image that is the region">
        Label
        <select bind:value={label}>
          <option value={null}>any non-zero</option>
          {#each mask.labels as l}
            <option value={l}>{l}</option>
          {/each}
        </select>
      </label>
    {/if}
    <label
      class="pick"
      title="The part of a spectra voxel's volume the region has to cover for the voxel to count, in percent"
    >
      Coverage
      <input class="pct" type="number" min="1" max="100" step="5" bind:value={threshold} />
      %
    </label>
    {#if !grid}
      <span class="err">No spectra grid to place the ROI on.</span>
    {:else}
      <span class="count">{members.length} voxel{members.length === 1 ? "" : "s"} in</span>
      {#if map && stats}
        <span class="count" title="Mean and sample SD of {map.label} over the ROI voxels with a value">
          {map.label}: <code class="value">{fmtMapValue(stats.mean)}</code> ±
          <code class="value">{fmtMapValue(stats.sd)}</code>
          {#if stats.n < members.length}(n = {stats.n}){/if}
        </span>
      {/if}
      <ToggleButton
        active={average}
        aria-pressed={average}
        disabled={members.length === 0}
        onclick={() => (average = !average)}
        title="Show the mean spectrum of the ROI voxels instead of the crosshair voxel (O toggles)"
      >
        ROI SPECTRUM
      </ToggleButton>
      <!-- Keeps its room while idle, so reading the ROI does not rewrap the row. -->
      <span class="reading" class:idle={!progress} aria-hidden={!progress}>
        <span class="info">
          Reading the ROI:
          <span class="done" style="min-width: {String(members.length).length}ch">{progress?.[0] ?? 0}</span>
          / {progress?.[1] ?? members.length} voxels
        </span>
        <ToggleButton onclick={oncancel} disabled={!progress} title="Stop reading and show the crosshair voxel again">
          CANCEL
        </ToggleButton>
      </span>
    {/if}
    <ToggleButton onclick={clear} title="Remove the ROI">✕</ToggleButton>
  {/if}
  {#if error}<span class="err">{error}</span>{/if}
</div>

<style>
  .roi {
    display: contents;
  }
  .roi.full {
    display: flex;
    flex-basis: 100%;
    flex-wrap: wrap;
    gap: 0.25rem 0.75rem;
    align-items: center;
    font-size: 0.85rem;
    color: #aaa;
  }
  .hidden {
    display: none;
  }
  .name {
    max-width: 14rem;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: #ddd;
  }
  .pick {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
  }
  .pick select,
  .pct {
    background: #222;
    color: #eee;
    border: 1px solid #333;
    border-radius: 4px;
    padding: 0.15rem 0.3rem;
    font: inherit;
  }
  .pct {
    width: 3.5rem;
  }
  .count {
    font-variant-numeric: tabular-nums;
  }
  .count code {
    color: #eee;
  }
  /* Fits the widest value fmtMapValue gives, so the row keeps its wrap between maps and ROIs. */
  .value {
    display: inline-block;
    min-width: 10ch;
  }
  .reading {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    font-variant-numeric: tabular-nums;
  }
  .reading.idle {
    visibility: hidden;
  }
  .done {
    display: inline-block;
    text-align: right;
  }
  .info {
    color: #6bd;
  }
  .err {
    color: #f77;
  }
</style>
