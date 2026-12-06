<script lang="ts">
  // The controls of the spectrum plot: the series shown, and how they are drawn
  // (in developer mode the component, phase and a fixed y-axis).
  import type { Nucleus } from "../ingest/nucleus";
  import type { SpectralComponent } from "../ingest/spectralVolume";
  import PhaseDial from "./PhaseDial.svelte";
  import { peakMarkers } from "./plotStyle";
  import SeriesMenu from "./SeriesMenu.svelte";
  import type { SeriesItem } from "./spectrumSeries";
  import ToggleButton from "./ToggleButton.svelte";

  let {
    catalog,
    checked,
    ontoggle,
    onreset,
    devMode,
    displayMode,
    onmode,
    phase = $bindable(),
    stableAxis = $bindable(),
    onunzoom,
    showLegend = $bindable(),
    showRefs = $bindable(),
    showZeroLine = $bindable(),
    nucleus,
  }: {
    catalog: SeriesItem[];
    checked: Set<string>;
    ontoggle: (key: string) => void;
    onreset: () => void;
    devMode: boolean;
    displayMode: SpectralComponent;
    onmode: (mode: SpectralComponent) => void;
    /** Zero-order phase, radians. */
    phase: number;
    stableAxis: boolean;
    /** Drop the signal range dragged on the plot. */
    onunzoom: () => void;
    showLegend: boolean;
    showRefs: boolean;
    showZeroLine: boolean;
    nucleus: Nucleus;
  } = $props();
</script>

{#if catalog.length > 1}
  <SeriesMenu {catalog} {checked} {ontoggle} {onreset} />
{/if}
{#if devMode}
  <div class="mode-group" role="group" aria-label="Spectrum display mode">
    <span class="lbl">Display</span>
    {#each ["abs", "real", "imag"] as const as m}
      <ToggleButton
        active={displayMode === m}
        onclick={() => onmode(m)}
        title={m === "abs"
          ? "Absolute value |·| (magnitude)"
          : m === "real"
            ? "Re{· · e^iθ}"
            : "Im{·} (= Re at θ + π/2)"}
      >
        {m.toUpperCase()}
      </ToggleButton>
    {/each}
  </div>
  <PhaseDial bind:angle={phase} disabled={displayMode === "abs"} oninteraction={() => (stableAxis = true)} />
  <ToggleButton
    active={stableAxis}
    aria-pressed={stableAxis}
    onclick={() => {
      stableAxis = !stableAxis;
      onunzoom();
    }}
    title="Fix y-axis to [-max(|·|), +max(|·|)] over the visible ppm range: phase-invariant, so the axis doesn't jump while rotating phase."
  >
    STABLE-AXIS
  </ToggleButton>
{/if}
<ToggleButton
  active={showLegend}
  aria-pressed={showLegend}
  onclick={() => (showLegend = !showLegend)}
  title="Show / hide the in-plot legend."
>
  LEGEND
</ToggleButton>
<ToggleButton
  active={showRefs}
  aria-pressed={showRefs}
  onclick={() => (showRefs = !showRefs)}
  title={`Vertical reference lines at ${peakMarkers(nucleus)
    .map((m) => `${m.label} ${m.ppm}`)
    .join(", ")} ppm.`}
>
  REFS
</ToggleButton>
{#if devMode}
  <ToggleButton
    active={showZeroLine}
    aria-pressed={showZeroLine}
    onclick={() => (showZeroLine = !showZeroLine)}
    title="Horizontal line at y = 0 — useful when stable-axis is on."
  >
    ZERO
  </ToggleButton>
{/if}

<style>
  .mode-group {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    color: #aaa;
    font-size: 0.85rem;
  }
  .mode-group .lbl {
    margin-right: 0.25rem;
  }
</style>
