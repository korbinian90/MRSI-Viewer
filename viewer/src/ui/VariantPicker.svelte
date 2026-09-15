<script lang="ts">
  // Segmented control for selecting the spectrum-suppression variant.
  // The list of available variants is computed by the parent from the
  // set of loaded spectroscopy cubes (Spectra / Spectra_walinet / Spectra_L2,
  // and the matching Fits_/Baselines_/Spectra_window_*). A study with a
  // single variant has nothing to switch, so the control stays hidden.

  import { VARIANT_LABELS, type Variant } from "../ingest/variants";

  export type { Variant };

  let {
    available = [],
    selected = $bindable("walinet"),
  }: {
    available: Variant[];
    selected: Variant;
  } = $props();

  function pick(v: Variant) {
    selected = v;
  }
</script>

{#if available.length !== 1}
  <div class="variant-picker">
    <span class="label">Suppression</span>
    <div class="segmented" role="radiogroup" aria-label="Suppression variant">
      {#each available as v}
        <button
          type="button"
          role="radio"
          aria-checked={selected === v}
          class:active={selected === v}
          onclick={() => pick(v)}
        >
          {VARIANT_LABELS[v]}
        </button>
      {/each}
    </div>
    {#if available.length === 0}
      <span class="hint">no spectroscopy loaded</span>
    {/if}
  </div>
{/if}

<style>
  .variant-picker {
    display: flex;
    gap: 0.5rem;
    align-items: center;
    font-size: 0.85rem;
  }
  .label {
    color: #aaa;
  }
  .segmented {
    display: inline-flex;
    border: 1px solid #333;
    border-radius: 6px;
    overflow: hidden;
    background: #222;
  }
  .segmented button {
    padding: 0.25rem 0.7rem;
    border: 0;
    background: transparent;
    color: #ccc;
    font: inherit;
    cursor: pointer;
    border-right: 1px solid #333;
  }
  .segmented button:last-child {
    border-right: 0;
  }
  .segmented button:hover {
    background: #2a2a2a;
  }
  .segmented button.active {
    background: #335;
    color: #fff;
  }
  .hint {
    color: #666;
  }
</style>
