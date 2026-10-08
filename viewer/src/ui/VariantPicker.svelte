<script lang="ts" generics="T extends string">
  // Segmented control for selecting the spectrum-suppression variant, or with
  // `label` and `labels` any other choice among the loaded series (the fitter).
  // The list of available options is computed by the parent from the set of
  // loaded spectroscopy cubes (Spectra / Spectra_walrus / Spectra_L2, and the
  // matching Fits_/Baselines_/Spectra_window_*), or from the maps of a study
  // without spectra. A study with a single option has nothing to switch, so the
  // control stays hidden.

  import { VARIANT_LABELS } from "../ingest/variants";

  let {
    available = [],
    selected = $bindable(),
    label = "Suppression",
    labels = VARIANT_LABELS as Record<string, string>,
  }: {
    available: T[];
    selected: T;
    label?: string;
    labels?: Record<string, string>;
  } = $props();

  function pick(v: T) {
    selected = v;
  }
</script>

{#if available.length !== 1}
  <div class="variant-picker">
    <span class="label">{label}</span>
    <div class="segmented" role="radiogroup" aria-label={label}>
      {#each available as v}
        <button
          type="button"
          role="radio"
          aria-checked={selected === v}
          class:active={selected === v}
          onclick={() => pick(v)}
        >
          {labels[v] ?? v}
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
