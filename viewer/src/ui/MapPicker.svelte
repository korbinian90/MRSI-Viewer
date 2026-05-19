<script lang="ts">
  // Dropdown for selecting which metabolite map to overlay on the anatomical.
  // Names sorted naturally; the special value "(none)" clears the overlay.
  import type { MapVariant } from "../ingest/map";

  let {
    names = [],
    displayNames = new Map(),
    selected = $bindable(null),
    opacity = $bindable(0.5),
  }: {
    names: string[];
    /** Optional mapping from canonical name -> display label. */
    displayNames?: Map<string, string>;
    selected: string | null;
    opacity: number;
  } = $props();

  const NONE = "(none)";

  const sortedNames = $derived([...names].sort((a, b) => a.localeCompare(b)));

  function display(name: string): string {
    return displayNames.get(name) ?? name;
  }

  function onChange(e: Event) {
    const v = (e.target as HTMLSelectElement).value;
    selected = v === NONE ? null : v;
  }

  function inferVariant(name: string): MapVariant {
    if (name.endsWith("_crlb")) return "crlb";
    if (name.endsWith("_tCr") || name.includes("_tCr_")) return "tCr";
    if (name.includes("_walinet")) return "walinet";
    if (name.includes("_L2")) return "L2";
    return "raw";
  }

  function variantBadge(name: string): string {
    const v = inferVariant(name);
    return v === "raw" ? "" : ` [${v}]`;
  }
</script>

<div class="map-picker">
  <label>
    Map overlay
    <select onchange={onChange} value={selected ?? NONE}>
      <option value={NONE}>{NONE}</option>
      {#each sortedNames as name}
        <option value={name}>{display(name)}{variantBadge(name)}</option>
      {/each}
    </select>
  </label>
  <label class="opacity">
    Opacity
    <input
      type="range"
      min="0"
      max="1"
      step="0.05"
      bind:value={opacity}
      disabled={selected === null}
    />
    <span class="value">{opacity.toFixed(2)}</span>
  </label>
</div>

<style>
  .map-picker {
    display: flex;
    gap: 1rem;
    align-items: center;
    flex-wrap: wrap;
    padding: 0.5rem 0.75rem;
    background: #1a1a1a;
    border-radius: 6px;
    margin-bottom: 0.5rem;
    font-size: 0.85rem;
  }
  label {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    color: #aaa;
  }
  select {
    background: #222;
    color: #eee;
    border: 1px solid #333;
    border-radius: 4px;
    padding: 0.25rem 0.5rem;
    font: inherit;
    min-width: 18rem;
  }
  input[type="range"] {
    width: 8rem;
  }
  .value {
    font-variant-numeric: tabular-nums;
    color: #ccc;
    min-width: 2.5rem;
  }
</style>
