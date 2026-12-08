<script lang="ts">
  // The quality values of the picked voxel side by side: per metabolite its
  // amplitude, ratio, CRLB and SD, and the voxel's SNR and linewidth.
  import type { Vec3 } from "../ingest/affine";
  import type { LcmodelVoxelQuality } from "../ingest/lcmodelStudy";
  import { fmtMapValue } from "./format";
  import {
    columnUnit,
    lcmodelQcTable,
    QC_HEADINGS,
    readQcTable,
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
  }: {
    set: QcMapSet;
    sourceLabel: string | null;
    read: ((name: string) => Promise<QcMapRead>) | null;
    mm: Vec3 | null;
    /** The voxel's LCModel table in a study of .coord files (null: none at this
     *  voxel); undefined in a study of maps. */
    lcmodel: LcmodelVoxelQuality | null | undefined;
  } = $props();

  /** The table read last, with the maps and the position it was read for. */
  let read_ = $state.raw<{ set: QcMapSet; mm: Vec3; table: QcTable } | null>(null);
  // While a new voxel is read, the last table of the same source stays, dimmed,
  // so the panel keeps its height and the page does not scroll away.
  const table = $derived(
    lcmodel !== undefined
      ? lcmodel
        ? lcmodelQcTable(lcmodel)
        : null
      : read_ && read_.set === set
        ? read_.table
        : null,
  );
  const stale = $derived(lcmodel === undefined && table !== null && read_?.mm !== mm);
  let progress = $state<[number, number] | null>(null);

  $effect(() => {
    if (lcmodel !== undefined) {
      progress = null;
      return;
    }
    const s = set;
    const r = read;
    const at = mm;
    if (!r || !at) {
      progress = null;
      return;
    }
    let alive = true;
    void readQcTable(
      s,
      at,
      r,
      (done, total) => {
        if (alive) progress = done < total ? [done, total] : null;
      },
      () => alive,
    ).then((t) => {
      if (alive) read_ = { set: s, mm: at, table: t };
    });
    return () => {
      alive = false;
    };
  });

  const fmt = (v: QcValue | null, shared: string | null): string =>
    v === null ? "" : `${fmtMapValue(v.value)}${shared === null && v.unit ? ` ${v.unit}` : ""}`;
  const units = $derived(table ? new Map(table.columns.map((q) => [q, columnUnit(table!, q)])) : new Map());
</script>

<div class="voxel-qc" class:stale>
  <div class="qc-head">
    <span>Quality at the voxel{sourceLabel ? `, ${sourceLabel}` : ""}</span>
    {#if table?.snr}<span>SNR <code>{fmt(table.snr, null)}</code></span>{/if}
    {#if table?.linewidth}<span>Linewidth <code>{fmt(table.linewidth, null)}</code></span>{/if}
    {#if progress}<span class="muted">reading maps {progress[0]}/{progress[1]}</span>{/if}
  </div>
  {#if !mm}
    <span class="muted">Click the image to choose a voxel.</span>
  {:else if lcmodel === null}
    <span class="muted">LCModel fitted no voxel here.</span>
  {:else if table && table.rows.length > 0}
    <table>
      <thead>
        <tr>
          <th></th>
          {#each table.columns as q}
            <th>{table.headings[q] ?? QC_HEADINGS[q]}{units.get(q) ? ` (${units.get(q)})` : ""}</th>
          {/each}
        </tr>
      </thead>
      <tbody>
        {#each table.rows as row}
          <tr>
            <th>{row.met}</th>
            {#each table.columns as q}
              <td>{fmt(row.values[q], units.get(q) ?? null)}</td>
            {/each}
          </tr>
        {/each}
      </tbody>
    </table>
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
