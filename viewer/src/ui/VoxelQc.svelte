<script lang="ts">
  // The quality values of the picked voxel side by side: per metabolite its
  // amplitude, ratio, CRLB and SD, and the voxel's SNR and linewidth. In the
  // ROI mode the mean and SD of each over the ROI, cut at the thresholds.
  import type { Vec3 } from "../ingest/affine";
  import type { LcmodelVoxelQuality } from "../ingest/lcmodelStudy";
  import { fmtMapValue, padCount } from "./format";
  import type { ActiveLimit } from "./qcThreshold";
  import { LCMODEL_CRITERIA, mapCriterionSource, roiQcTable } from "./roiQc";
  import {
    columnUnit,
    lcmodelQcTable,
    QC_HEADINGS,
    readQcTables,
    type QcMapRead,
    type QcMapSet,
    type QcTable,
    type QcValue,
  } from "./voxelQc";

  let {
    set,
    sourceLabel,
    read,
    mm,
    lcmodel,
    roi = null,
    limits = [],
  }: {
    set: QcMapSet;
    sourceLabel: string | null;
    read: ((name: string) => Promise<QcMapRead>) | null;
    mm: Vec3 | null;
    /** The voxel's LCModel table in a study of .coord files (null: none at this
     *  voxel); undefined in a study of maps. */
    lcmodel: LcmodelVoxelQuality | null | undefined;
    /** In the ROI mode, the centres of the ROI voxels in world mm and, in a
     *  study of .coord files, their LCModel tables. */
    roi?: { mm: Vec3[]; lcmodel?: (LcmodelVoxelQuality | null)[] } | null;
    /** The thresholds that are on; they cut the ROI's rows. */
    limits?: readonly ActiveLimit[];
  } = $props();

  /** The voxel tables read last, with the maps and the position(s) they were read for. */
  let read_ = $state.raw<{ set: QcMapSet; at: Vec3 | Vec3[]; roi: boolean; tables: QcTable[] } | null>(null);
  const at = $derived(roi ? roi.mm : mm);
  // While a new voxel or ROI is read, the last table of the same source stays,
  // dimmed, so the panel keeps its height and the page does not scroll away.
  const voxels = $derived.by((): { roi: boolean; tables: (QcTable | null)[] } | null => {
    if (lcmodel !== undefined) {
      if (roi?.lcmodel) return { roi: true, tables: roi.lcmodel.map((q) => q && lcmodelQcTable(q)) };
      return lcmodel ? { roi: false, tables: [lcmodelQcTable(lcmodel)] } : null;
    }
    return at && read_ && read_.set === set ? read_ : null;
  });
  const table = $derived(
    voxels?.roi
      ? roiQcTable(voxels.tables, lcmodel !== undefined ? LCMODEL_CRITERIA : mapCriterionSource(set), limits)
      : (voxels?.tables[0] ?? null),
  );
  const stale = $derived(lcmodel === undefined && table !== null && read_?.at !== at);
  let progress = $state<[number, number] | null>(null);

  $effect(() => {
    if (lcmodel !== undefined) {
      progress = null;
      return;
    }
    const s = set;
    const r = read;
    const region = roi;
    const where = at;
    if (!r || !where) {
      progress = null;
      return;
    }
    let alive = true;
    void readQcTables(
      s,
      region ? region.mm : [mm!],
      r,
      (done, total) => {
        if (alive) progress = done < total ? [done, total] : null;
      },
      () => alive,
    ).then((tables) => {
      if (alive) read_ = { set: s, at: where, roi: region !== null, tables };
    });
    return () => {
      alive = false;
    };
  });

  const fmt = (v: QcValue | null, shared: string | null): string =>
    v === null
      ? ""
      : `${fmtMapValue(v.value)}${v.sd !== undefined && Number.isFinite(v.sd) ? ` ± ${fmtMapValue(v.sd)}` : ""}${shared === null && v.unit ? ` ${v.unit}` : ""}`;
  const units = $derived(table ? new Map(table.columns.map((q) => [q, columnUnit(table!, q)])) : new Map());
</script>

<div class="voxel-qc" class:stale>
  <div class="qc-head">
    <span>
      {roi ? "Quality in the ROI, mean ± SD" : "Quality at the voxel"}{sourceLabel ? `, ${sourceLabel}` : ""}
    </span>
    {#if table?.region}
      <span
        title="ROI voxels the SNR and linewidth limits keep, of those any metabolite has a value at. A row's n also leaves out the voxels its own CRLB (or SD) fails, and those it has no value at."
      >
        {limits.length > 0
          ? `${table.region.kept} of ${table.region.withData} ROI voxels`
          : `${table.region.withData} ROI voxels with a value`}
      </span>
    {/if}
    {#if table?.snr}<span>SNR <code>{fmt(table.snr, null)}</code></span>{/if}
    {#if table?.linewidth}<span>Linewidth <code>{fmt(table.linewidth, null)}</code></span>{/if}
    {#if progress}<span class="muted">reading maps {padCount(progress[0], progress[1])}/{progress[1]}</span>{/if}
  </div>
  {#if !roi && !mm}
    <span class="muted">Click the image to choose a voxel.</span>
  {:else if !roi && lcmodel === null}
    <span class="muted">LCModel fitted no voxel here.</span>
  {:else if table && table.rows.length > 0}
    <table class:region={!!table.region}>
      <thead>
        <tr>
          <th></th>
          {#each table.columns as q}
            <th>{table.headings[q] ?? QC_HEADINGS[q]}{units.get(q) ? ` (${units.get(q)})` : ""}</th>
          {/each}
          {#if table.region}<th title="The ROI voxels the row averages">n</th>{/if}
        </tr>
      </thead>
      <tbody>
        {#each table.rows as row}
          <tr>
            <th>{row.met}</th>
            {#each table.columns as q}
              <td>{fmt(row.values[q], units.get(q) ?? null)}</td>
            {/each}
            {#if table.region}<td class="n">{row.n}</td>{/if}
          </tr>
        {/each}
      </tbody>
    </table>
  {:else if roi && voxels && !table}
    <span class="muted">No voxel of the ROI holds a value.</span>
  {/if}
  {#if table && table.errors.length > 0}
    <span class="err" title={table.errors.join("\n")}>⚠ {table.errors.length} map(s) could not be read</span>
  {/if}
</div>

<style>
  .voxel-qc {
    flex-basis: 100%;
    font-size: 0.8rem;
    color: #aaa;
  }
  .qc-head {
    display: flex;
    flex-wrap: wrap;
    gap: 0.25rem 0.9rem;
    margin-bottom: 0.2rem;
    font-variant-numeric: tabular-nums;
  }
  code {
    color: #eee;
  }
  table {
    border-collapse: collapse;
    font-variant-numeric: tabular-nums;
  }
  th,
  td {
    padding: 0.05rem 0.6rem 0.05rem 0;
    text-align: right;
    white-space: nowrap;
  }
  thead th {
    color: #888;
    font-weight: normal;
  }
  tbody th {
    text-align: left;
    font-weight: normal;
    color: #ccc;
  }
  td {
    color: #eee;
    /* Fits the widest value fmtMapValue gives, so columns keep their width between voxels. */
    min-width: 10ch;
  }
  .region td {
    /* Mean ± SD at the widest fmtMapValue gives each. */
    min-width: 22ch;
  }
  .region td.n {
    min-width: 3ch;
  }
  .stale table,
  .stale code {
    opacity: 0.45;
  }
  .muted {
    color: #777;
  }
  .err {
    color: #f77;
  }
</style>
