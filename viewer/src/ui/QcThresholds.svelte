<script lang="ts">
  // Quality thresholds on the map overlay, one row: a toggle and a limit per
  // criterion the source has a map for, and the coverage that is left.
  import type { MetaboliteMap } from "../ingest/map";
  import { readNiftiBuffer } from "../ingest/nifti";
  import ToggleButton from "./ToggleButton.svelte";
  import {
    criterionMaps,
    cutNifti,
    cutOverlayName,
    fmtCoverage,
    limitsKey,
    mapGrid,
    qcCut,
    QC_CRITERIA,
    readCriteria,
    type QcCriterion,
    type QcCriterionRead,
    type QcCut,
    type CutOverlay,
    type QcThresholds,
  } from "./qcThreshold";
  import type { QcMapRead, QcMapSet } from "./voxelQc";

  let {
    set,
    map,
    read,
    thresholds = $bindable(),
    oncut,
  }: {
    set: QcMapSet;
    map: MetaboliteMap;
    read: ((name: string) => Promise<QcMapRead>) | null;
    thresholds: QcThresholds;
    oncut: (cut: CutOverlay | null) => void;
  } = $props();

  const maps = $derived(criterionMaps(set, map.name));
  // The uncertainty criterion is named after the map it reads: CRLB, or SD where the source has no CRLB.
  const unc = $derived(maps.crlb?.quantity === "sd" ? "SD" : "CRLB");
  const LABELS = $derived<Record<QcCriterion, string>>({ crlb: `${unc} ≤`, snr: "SNR ≥", linewidth: "Linewidth ≤" });
  const TITLES = $derived<Record<QcCriterion, string>>({
    crlb: `Hide the voxels whose ${unc} of this metabolite is above the limit, or undefined. In percent where the map is known to be; otherwise in the map's stored units, as the QC table shows them.`,
    snr: "Hide the voxels whose SNR is below the limit, or undefined",
    linewidth: "Hide the voxels whose linewidth is above the limit, or undefined",
  });
  let criteria = $state.raw<Partial<Record<QcCriterion, QcCriterionRead>> | null>(null);
  let notes = $state<string[]>([]);
  let shown = $state.raw<QcCut | null>(null);
  let error = $state<string | null>(null);

  $effect(() => {
    const m = maps;
    const r = read;
    criteria = null;
    notes = [];
    if (!r) return;
    let alive = true;
    void readCriteria(m, r).then((res) => {
      if (!alive) return;
      criteria = res.criteria;
      notes = res.notes;
    });
    return () => {
      alive = false;
    };
  });

  let mapBuffer: { of: File; buf: Promise<ArrayBuffer> } | null = null;
  function bufferOf(file: File): Promise<ArrayBuffer> {
    if (mapBuffer?.of !== file) mapBuffer = { of: file, buf: readNiftiBuffer(file) };
    return mapBuffer.buf;
  }

  // Cut the map whenever a limit, the map or its criteria change; shortly
  // delayed, so typing a limit cuts once it rests.
  $effect(() => {
    const m = map;
    const c = criteria;
    const limits = QC_CRITERIA.flatMap((k) => {
      const t = thresholds[k];
      const r = c?.[k];
      return t.on && r && Number.isFinite(t.value) ? [{ criterion: k, read: r, limit: t.value }] : [];
    });
    error = null;
    if (limits.length === 0) {
      shown = null;
      oncut(null);
      return;
    }
    let alive = true;
    const timer = setTimeout(async () => {
      try {
        const buf = await bufferOf(m.niftiFile);
        const grid = mapGrid(buf, m.name);
        const cut = qcCut(grid.data, grid.dims, grid.affine, limits);
        const niftiFile = new File([cutNifti(buf, cut.state)], `${m.name.replace(/[/]/g, "_")}_qc.nii`);
        if (!alive) return;
        shown = cut;
        oncut({ of: m.name, name: cutOverlayName(m.name, limitsKey(limits)), niftiFile, cut, ...grid });
      } catch (e: unknown) {
        if (!alive) return;
        shown = null;
        error = `The map could not be cut: ${e instanceof Error ? e.message : String(e)}`;
        oncut(null);
      }
    }, 150);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  });
</script>

<div class="qc-thresholds">
  {#each QC_CRITERIA as k}
    {#if maps[k]}
      {@const usable = criteria?.[k] !== undefined}
      <span class="qc-limit">
        <ToggleButton
          active={thresholds[k].on}
          aria-pressed={thresholds[k].on}
          disabled={!usable}
          onclick={() => (thresholds[k].on = !thresholds[k].on)}
          title={TITLES[k]}
        >
          {LABELS[k]}
        </ToggleButton>
        <input
          type="number"
          min="0"
          step={k === "linewidth" && criteria?.[k]?.unit !== "Hz" ? 0.01 : 1}
          bind:value={thresholds[k].value}
          disabled={!usable}
          aria-label={`${LABELS[k]} limit`}
        />
        {criteria?.[k]?.unit ?? ""}
      </span>
    {/if}
  {/each}
  {#if shown}
    <span class="coverage" title="Voxels the thresholds keep, of the voxels the map holds a value for">
      kept {fmtCoverage(shown)}
    </span>
  {/if}
  {#each notes as note}<span class="muted">{note}</span>{/each}
  {#if error}<span class="err">⚠ {error}</span>{/if}
</div>

<style>
  .qc-thresholds {
    flex-basis: 100%;
    display: flex;
    flex-wrap: wrap;
    gap: 0.25rem 0.75rem;
    align-items: center;
    font-size: 0.85rem;
    color: #aaa;
  }
  .qc-limit {
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
  }
  input {
    width: 4.5rem;
  }
  .coverage {
    color: #ccc;
    font-variant-numeric: tabular-nums;
  }
  .muted {
    color: #777;
    font-size: 0.78rem;
  }
  .err {
    color: #f77;
  }
</style>
