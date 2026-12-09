<script lang="ts">
  // The spectrum series to plot, behind one button: the button shows the
  // checked series' line styles, the panel lists every series by group.
  import { padCount } from "./format";
  import type { SeriesItem } from "./spectrumSeries";

  let {
    catalog,
    checked,
    ontoggle,
    onreset,
  }: {
    catalog: SeriesItem[];
    checked: ReadonlySet<string>;
    ontoggle: (key: string) => void;
    /** Back to the study's default selection. */
    onreset: () => void;
  } = $props();

  let open = $state(false);
  let root: HTMLDivElement;
  let button: HTMLButtonElement;

  const groups = $derived.by(() => {
    const out: { title: string; items: SeriesItem[] }[] = [];
    for (const s of catalog) {
      const g = out.find((x) => x.title === s.group);
      if (g) g.items.push(s);
      else out.push({ title: s.group, items: [s] });
    }
    return out;
  });
  const on = $derived(catalog.filter((s) => checked.has(s.key)));
  /** Swatches the button shows at most; it keeps room for as many as the catalog
   *  can fill, so checking a series does not change its width. */
  const SWATCHES = 6;
  const room = $derived(Math.min(catalog.length, SWATCHES));

  /** A line swatch: the series' colour and dash on the dark UI. */
  function swatch(s: SeriesItem): string {
    const c = s.colour[0];
    if (!s.dash) return `background:${c}`;
    const [a, b] = s.dash;
    return `background:repeating-linear-gradient(90deg, ${c} 0 ${a}px, transparent ${a}px ${a + b}px)`;
  }

  function close(focus = false): void {
    open = false;
    if (focus) button?.focus();
  }

  $effect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!root.contains(e.target as Node)) close();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") close(true);
    };
    window.addEventListener("pointerdown", away);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("pointerdown", away);
      window.removeEventListener("keydown", key);
    };
  });
</script>

<div class="series-menu" bind:this={root}>
  <button
    type="button"
    class="series-button"
    class:open
    bind:this={button}
    aria-haspopup="true"
    aria-expanded={open}
    onclick={() => (open = !open)}
    title={on.map((s) => s.label).join(", ") || "No series plotted"}
  >
    <span class="lbl">Series</span>
    <span class="swatches" aria-hidden="true" style="min-width: {room * 18 + (room - 1) * 3}px">
      {#each on.slice(0, SWATCHES) as s (s.key)}
        <span class="swatch" style={swatch(s)}></span>
      {/each}
    </span>
    {#if catalog.length > SWATCHES}
      <span class="more" class:empty={on.length <= SWATCHES} aria-hidden={on.length <= SWATCHES}>
        +{padCount(Math.max(0, on.length - SWATCHES), catalog.length - SWATCHES)}
      </span>
    {/if}
    <span class="count">{padCount(on.length, catalog.length)}/{catalog.length}</span>
    <span class="caret" aria-hidden="true">▾</span>
  </button>
  {#if open}
    <div class="panel" role="group" aria-label="Spectrum series">
      {#each groups as g (g.title)}
        <div class="group">
          <div class="title">{g.title}</div>
          {#each g.items as s (s.key)}
            <label class="item" title={s.kind === "residual" ? `${s.input} minus ${s.cube}` : s.cube}>
              <input type="checkbox" checked={checked.has(s.key)} onchange={() => ontoggle(s.key)} />
              <span class="swatch" style={swatch(s)}></span>
              {s.short}
            </label>
          {/each}
        </div>
      {/each}
      <div class="foot">
        <button type="button" class="link" onclick={onreset}>Default</button>
      </div>
    </div>
  {/if}
</div>

<style>
  .series-menu {
    position: relative;
    display: inline-block;
  }
  .series-button {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    background: #222;
    color: #ccc;
    border: 1px solid #333;
    border-radius: 4px;
    padding: 0.3rem 0.6rem;
    font: inherit;
    font-size: 0.85rem;
    cursor: pointer;
  }
  .series-button:hover,
  .series-button.open {
    border-color: #5a86c2;
    color: #fff;
  }
  .series-button:focus-visible {
    outline: 1px solid #5a86c2;
    outline-offset: 1px;
  }
  .swatches {
    display: inline-flex;
    align-items: center;
    gap: 3px;
  }
  .swatch {
    display: inline-block;
    width: 18px;
    height: 3px;
    flex: none;
  }
  .more,
  .count {
    color: #888;
    font-size: 0.75rem;
    font-variant-numeric: tabular-nums;
  }
  .more.empty {
    visibility: hidden;
  }
  .caret {
    color: #888;
    font-size: 0.7rem;
  }
  .panel {
    position: absolute;
    top: calc(100% + 4px);
    left: 0;
    z-index: 30;
    display: flex;
    flex-wrap: wrap;
    gap: 0.75rem 1.25rem;
    min-width: 16rem;
    max-width: min(36rem, 90vw);
    padding: 0.75rem 0.9rem 0.5rem;
    background: #1e1e1e;
    border: 1px solid #3a3a3a;
    border-radius: 8px;
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.5);
    color: #ddd;
    font-size: 0.85rem;
  }
  .group {
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
    min-width: 9rem;
  }
  .title {
    color: #888;
    font-size: 0.7rem;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    margin-bottom: 0.15rem;
  }
  .item {
    display: flex;
    align-items: center;
    gap: 0.45rem;
    padding: 0.15rem 0.25rem;
    border-radius: 4px;
    cursor: pointer;
    user-select: none;
    white-space: nowrap;
  }
  .item:hover {
    background: #2a2a2a;
  }
  .item input {
    margin: 0;
  }
  .foot {
    flex-basis: 100%;
    display: flex;
    justify-content: flex-end;
    border-top: 1px solid #2c2c2c;
    padding-top: 0.4rem;
  }
  .link {
    background: none;
    border: none;
    color: #8fb3e6;
    font: inherit;
    font-size: 0.8rem;
    cursor: pointer;
    padding: 0.1rem 0.25rem;
  }
  .link:hover {
    color: #c3d8f5;
  }
</style>
