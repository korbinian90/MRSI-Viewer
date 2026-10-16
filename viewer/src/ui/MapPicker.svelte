<script lang="ts">
  // Dropdown for selecting which metabolite map to overlay on the anatomical.
  // Names sorted naturally; the special value "(none)" clears the overlay.
  // The labels are computed by the parent (App.svelte), filtered down to the
  // currently-selected suppression variant, with the variant suffix stripped.

  let {
    names = [],
    displayNames = new Map(),
    selected = $bindable(null),
    opacity = $bindable(0.5),
    overlayShown = undefined,
    label = "Map",
  }: {
    names: string[];
    /** Optional mapping from canonical name -> short display label. */
    displayNames?: Map<string, string>;
    selected: string | null;
    opacity: number;
    /** Whether an overlay is on screen; defaults to whether a map is selected. */
    overlayShown?: boolean;
    label?: string;
  } = $props();

  const NONE = "(none)";

  function display(name: string): string {
    return displayNames.get(name) ?? name;
  }

  function onChange(e: Event) {
    const v = (e.target as HTMLSelectElement).value;
    selected = v === NONE ? null : v;
  }
</script>

<div class="map-picker">
  <label class="map">
    {label}
    <select onchange={onChange} value={selected ?? NONE}>
      <option value={NONE}>{NONE}</option>
      {#each names as name}
        <option value={name}>{display(name)}</option>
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
      disabled={!(overlayShown ?? selected !== null)}
    />
    <span class="value">{opacity.toFixed(2)}</span>
  </label>
</div>

<style>
  .map-picker {
    display: flex;
    gap: 0.75rem;
    align-items: center;
    flex-wrap: wrap;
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
    /* Short labels (NAA, NAA_CRLB, NAA_tCr) fit comfortably in 8 rem; the
     * select expands to the longest entry naturally. */
    min-width: 7rem;
    max-width: 14rem;
  }
  input[type="range"] {
    width: 6.5rem;
  }
  .value {
    font-variant-numeric: tabular-nums;
    color: #ccc;
    min-width: 2.5rem;
  }
</style>
