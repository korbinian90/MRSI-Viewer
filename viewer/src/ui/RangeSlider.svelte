<script lang="ts">
  // Two-handle intensity window. Native <input type="range"> has no two-handle
  // form, so two are stacked: the inputs ignore pointer events and only their
  // thumbs take them, which leaves both handles draggable over one track.

  let {
    min = 0,
    max = 1,
    step = 0.01,
    lo = $bindable(0),
    hi = $bindable(1),
    disabled = false,
    label = "Window",
    onreset = undefined,
  }: {
    min?: number;
    max?: number;
    step?: number;
    lo?: number;
    hi?: number;
    disabled?: boolean;
    label?: string;
    onreset?: () => void;
  } = $props();

  const pct = (v: number) =>
    max > min ? Math.min(100, Math.max(0, ((v - min) / (max - min)) * 100)) : 0;

  function setLo(v: number) {
    lo = Math.min(v, hi);
  }
  function setHi(v: number) {
    hi = Math.max(v, lo);
  }

  /** Enough decimals to tell neighbouring steps apart. */
  const fmt = (v: number) => {
    const d = Math.max(0, Math.min(4, 2 - Math.floor(Math.log10(Math.abs(step) || 1))));
    return v.toFixed(d);
  };
</script>

<div class="range2" class:disabled>
  <span class="label">{label}</span>
  <div class="rail">
    <div class="track"></div>
    <div class="fill" style="left:{pct(lo)}%; right:{100 - pct(hi)}%"></div>
    <input
      type="range"
      {min}
      {max}
      {step}
      {disabled}
      value={lo}
      aria-label="{label} minimum"
      oninput={(e) => setLo(e.currentTarget.valueAsNumber)}
    />
    <input
      type="range"
      {min}
      {max}
      {step}
      {disabled}
      value={hi}
      aria-label="{label} maximum"
      oninput={(e) => setHi(e.currentTarget.valueAsNumber)}
    />
  </div>
  <span class="value">{fmt(lo)} – {fmt(hi)}</span>
  {#if onreset}
    <button type="button" class="reset" {disabled} onclick={onreset} title="Reset to the full data range">↺</button>
  {/if}
</div>

<style>
  .range2 {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    font-size: 0.8rem;
    color: var(--fg-dim, #aaa);
  }
  .range2.disabled {
    opacity: 0.45;
  }
  .label {
    white-space: nowrap;
  }
  .rail {
    position: relative;
    width: 9rem;
    height: 1.1rem;
    flex: 0 0 auto;
  }
  .track,
  .fill {
    position: absolute;
    top: 50%;
    height: 3px;
    transform: translateY(-50%);
    border-radius: 2px;
    pointer-events: none;
  }
  .track {
    left: 0;
    right: 0;
    background: var(--track, #444);
  }
  .fill {
    background: var(--accent, #4a9eff);
  }
  .rail input[type="range"] {
    position: absolute;
    inset: 0;
    width: 100%;
    margin: 0;
    background: none;
    appearance: none;
    -webkit-appearance: none;
    pointer-events: none;
  }
  .rail input[type="range"]::-webkit-slider-thumb {
    pointer-events: auto;
    appearance: none;
    -webkit-appearance: none;
    width: 12px;
    height: 12px;
    border-radius: 50%;
    background: var(--accent, #4a9eff);
    border: 2px solid var(--bg, #1a1a1a);
    cursor: ew-resize;
  }
  .rail input[type="range"]::-moz-range-thumb {
    pointer-events: auto;
    width: 12px;
    height: 12px;
    border: 2px solid var(--bg, #1a1a1a);
    border-radius: 50%;
    background: var(--accent, #4a9eff);
    cursor: ew-resize;
  }
  .rail input[type="range"]::-moz-range-track {
    background: none;
  }
  .value {
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    min-width: 6.5rem;
  }
  .reset {
    background: none;
    border: 1px solid var(--track, #444);
    border-radius: 3px;
    color: inherit;
    cursor: pointer;
    line-height: 1;
    padding: 0.15rem 0.35rem;
  }
  .reset:hover:not(:disabled) {
    border-color: var(--accent, #4a9eff);
  }
</style>
