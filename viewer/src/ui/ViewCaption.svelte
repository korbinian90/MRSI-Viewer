<script lang="ts">
  // The caption on an image view of a map comparison: its source, its map and
  // the map's value at the crosshair.
  let {
    source,
    label = null,
    value = null,
  }: { source: string; label?: string | null; value?: string | null } = $props();
</script>

<p class="view-caption" title="The source and map of this view, and its value at the crosshair">
  {source}{#if label}: {label}{/if}
  {#if value !== null}<code>{value}</code>{/if}
</p>

<style>
  .view-caption {
    position: absolute;
    top: 0.6rem;
    left: 0.6rem;
    margin: 0;
    padding: 0.15rem 0.45rem;
    border-radius: 4px;
    background: rgba(20, 20, 24, 0.8);
    color: #cfcfd6;
    font-size: 0.8rem;
    pointer-events: none;
  }
  .view-caption code {
    color: #fff;
    font-variant-numeric: tabular-nums;
    margin-left: 0.3rem;
  }
</style>
