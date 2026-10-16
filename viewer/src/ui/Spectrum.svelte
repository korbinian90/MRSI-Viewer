<script lang="ts">
  import { dataArrays, dragRanges } from "./plotData";
  // uPlot-backed spectrum panel. Renders raw / fit / baseline / residual
  // traces against a ppm axis. Inverted x-axis per MRS convention (high to low).
  import { onMount } from "svelte";
  import uPlot, { type Options } from "uplot";
  import "uplot/dist/uPlot.min.css";
  import { renderSpectrumSvg } from "./spectrumSvg";

  let {
    ppm = null,
    traces = {},
    voxel = null,
    ppmRange = [4.2, 0.5] as [number, number],
    yRange = null,
    theme = "dark",
    title = "",
    showLegend = true,
    showRefs = false,
    showZeroLine = true,
    lineWidth = 1,
    fontSize = 11,
    traceVis = $bindable({ spectrum: true, compare: true, fit: true, baseline: true, residual: false }),
    compareLabel = "compare",
    pngScale = 2,
    onPpmSelect = undefined,
    onYSelect = undefined,
    markerPpm = null,
    onPpmClick = undefined,
  }: {
    ppm: Float32Array | null;
    traces: { spectrum?: Float32Array; compare?: Float32Array; fit?: Float32Array; baseline?: Float32Array; residual?: Float32Array };
    voxel: { x: number; y: number; z: number } | null;
    ppmRange?: [number, number]; // [hi, lo] — inverted per MRS convention
    /** Fixed y-axis range. When non-null, overrides the data-driven autoscale
     *  — used by the "stable-axis" toggle to keep the axis from moving while
     *  phase / voxel changes. */
    yRange?: [number, number] | null;
    /** "dark" matches the viewer UI; "light" swaps to a white-background,
     *  print-friendly palette suitable for figure export. */
    theme?: "dark" | "light";
    /** Plot title (overrides the default "voxel (x,y,z)" header). */
    title?: string;
    /** Show the in-plot legend swatches. */
    showLegend?: boolean;
    /** Draw vertical reference lines at common 1H metabolite ppm shifts. */
    showRefs?: boolean;
    /** Draw a horizontal y = 0 reference line. */
    showZeroLine?: boolean;
    /** Multiplier on the base series stroke widths. */
    lineWidth?: number;
    /** Axis-label / tick / legend font size in px. */
    fontSize?: number;
    /** Per-trace visibility flags. Series hidden here are skipped both on
     *  screen and in every export (PNG, SVG, PDF). */
    traceVis?: { spectrum: boolean; compare: boolean; fit: boolean; baseline: boolean; residual: boolean };
    /** Legend label for the compare trace (e.g. "raw" when the primary is
     *  walrus). */
    compareLabel?: string;
    /** Multiplier on the PNG export canvas size for high-DPI output. */
    pngScale?: number;
    /** Called when the user drag-selects a ppm section (with its [hi, lo]
     *  range) or double-clicks the plot (with null = clear the section). */
    onPpmSelect?: (range: [number, number] | null) => void;
    /** Called when the user drags up or down across the plot (with its
     *  [lo, hi] signal range) or double-clicks it (with null). */
    onYSelect?: (range: [number, number] | null) => void;
    /** ppm marked by a vertical line on screen (not in exports), or null. */
    markerPpm?: number | null;
    /** Called with the ppm under the pointer on a click (not a drag). */
    onPpmClick?: (ppm: number) => void;
  } = $props();

  /** Reference shifts for the metabolites the pipeline actually
   *  fits (Govindaraju 2000 multiplet centres). GABA+ is marked at its
   *  2.28 ppm resonance — the 3.01 ppm one is buried under tCr. Sorted
   *  high → low ppm so adjacent labels can stagger onto two rows.
   *  Keep in sync with spectrumSvg.ts. */
  const METABOLITE_REFS = [
    { ppm: 3.56, label: "mIns" },
    { ppm: 3.42, label: "Tau" },
    { ppm: 3.20, label: "tCho" },
    { ppm: 3.03, label: "tCr" },
    { ppm: 2.35, label: "Glx" },
    { ppm: 2.28, label: "GABA+" },
    { ppm: 2.01, label: "tNAA" },
  ];

  /** Filtered traces — only the ones the user wants visible. Mutates a fresh
   *  object so uPlot reactivity stays clean. */
  function visibleTraces(): typeof traces {
    return {
      spectrum: traceVis.spectrum ? traces.spectrum : undefined,
      compare:  traceVis.compare  ? traces.compare  : undefined,
      fit:      traceVis.fit      ? traces.fit      : undefined,
      baseline: traceVis.baseline ? traces.baseline : undefined,
      residual: traceVis.residual ? traces.residual : undefined,
    };
  }

  let container: HTMLDivElement;
  let plot: uPlot | null = null;
  /** Whether the plot holds real traces rather than the empty frame. Plain,
   *  not $state: it is bookkeeping for the effect below, not something to track. */
  let showingData = false;

  /** Two palettes: dark matches the rest of the viewer UI, light is tuned
   *  for paper figures (high contrast on white, common publication colours).
   *  Each entry is `[dark, light]`. */
  const PALETTE = {
    spectrum: ["#eeeeee", "#000000"],
    compare:  ["#80ed99", "#2ca02c"],
    fit:      ["#4cc9f0", "#1f77b4"],
    baseline: ["#f9844a", "#d62728"],
    residual: ["#888888", "#7f7f7f"],
  } as const;

  function colour(key: keyof typeof PALETTE, t: "dark" | "light"): string {
    return PALETTE[key][t === "light" ? 1 : 0];
  }

  function buildOptions(width: number, height: number): Options {
    const t = theme;
    const axisStroke = t === "light" ? "#222" : "#999";
    const gridStroke = t === "light" ? "#dddddd" : "#222";
    return {
      width,
      height,
      // A drag mostly sideways selects ppm, mostly up or down selects signal,
      // diagonal beyond 30 px both. The caller sets the scales.
      cursor: { drag: { x: true, y: true, uni: 30, setScale: false } },
      // ppm data is reversed to ascending in dataArrays() (uPlot requirement).
      // To get the standard MRS orientation (high ppm on the LEFT), we flip
      // the visual direction with scales.x.dir = -1. The displayed range is
      // [ppmRange.lo, ppmRange.hi] in ascending form; dir does the flip.
      scales: {
        x: {
          time: false,
          auto: false,
          dir: -1,
          range: () => [
            Math.min(ppmRange[0], ppmRange[1]),
            Math.max(ppmRange[0], ppmRange[1]),
          ],
        },
        y: {
          auto: yRange == null,
          // Stable-axis mode: caller-supplied fixed range (no padding,
          // already includes whatever margin the caller wants). Otherwise
          // auto-scale with 10% padding when data is present; tidy [-1, 1]
          // fallback for the empty placeholder.
          range: yRange != null
            ? () => [yRange[0], yRange[1]]
            : (_u, dataMin, dataMax) => {
                if (dataMin == null || dataMax == null) return [-1, 1];
                if (dataMin === dataMax) {
                  const d = Math.abs(dataMin) || 1;
                  return [dataMin - d, dataMax + d];
                }
                const pad = (dataMax - dataMin) * 0.1;
                return [dataMin - pad, dataMax + pad];
              },
        },
      },
      axes: [
        {
          stroke: axisStroke,
          grid: { stroke: gridStroke, width: 1 },
          values: (_u, splits) => splits.map((v) => v.toFixed(1)),
          label: "Chemical shift (ppm)",
          labelSize: Math.round(fontSize * 2),
          font: `${fontSize}px system-ui, sans-serif`,
          labelFont: `${fontSize + 1}px system-ui, sans-serif`,
        },
        {
          stroke: axisStroke,
          grid: { stroke: gridStroke, width: 1 },
          values: (_u, splits) => splits.map(formatSignal),
          label: "Signal (a.u.)",
          labelSize: Math.round(fontSize * 3.5),
          size: 60,
          font: `${fontSize}px system-ui, sans-serif`,
          labelFont: `${fontSize + 1}px system-ui, sans-serif`,
        },
      ],
      series: [
        { label: "ppm", value: (_u, v) => (v == null ? "—" : v.toFixed(3)) },
        // compare first so the primary spectrum paints on top of it.
        { label: compareLabel, stroke: colour("compare", t), width: 1.0 * lineWidth, scale: "y", value: formatLegendVal, show: traceVis.compare },
        { label: "spectrum", stroke: colour("spectrum", t), width: 1.25 * lineWidth, scale: "y", value: formatLegendVal, show: traceVis.spectrum },
        { label: "fit",      stroke: colour("fit", t),      width: 1.25 * lineWidth, scale: "y", value: formatLegendVal, show: traceVis.fit },
        { label: "baseline", stroke: colour("baseline", t), width: 1.0  * lineWidth, scale: "y", value: formatLegendVal, show: traceVis.baseline },
        { label: "residual", stroke: colour("residual", t), width: 0.75 * lineWidth, scale: "y", value: formatLegendVal, show: traceVis.residual },
      ],
      legend: { show: false },
      padding: [12, 8, 8, 8],
      hooks: {
        draw: [(u: uPlot) => drawAnnotations(u, t), (u: uPlot) => placeMarker(u)],
        setSelect: [(u: uPlot) => emitSelection(u)],
      },
    };
  }

  /** Position the marker line of `markerPpm` in the live plot. A DOM element
   *  over the canvas, so PNG, SVG and PDF exports never carry it. */
  function placeMarker(u: uPlot): void {
    if (u !== plot) return;
    let el = u.over.querySelector<HTMLDivElement>(".ppm-marker");
    if (markerPpm == null || !Number.isFinite(markerPpm)) {
      el?.remove();
      return;
    }
    const x = u.valToPos(markerPpm, "x");
    if (!(x >= 0 && x <= u.over.clientWidth)) {
      el?.remove();
      return;
    }
    if (!el) {
      el = document.createElement("div");
      el.className = "ppm-marker";
      u.over.appendChild(el);
    }
    el.style.left = `${x}px`;
    el.dataset.ppm = markerPpm.toFixed(3);
  }

  /** Pointer position where the last press began, to tell a click from a drag. */
  let pressAt: [number, number] | null = null;

  function onPlotClick(e: MouseEvent): void {
    const startedAt = pressAt;
    pressAt = null;
    if (!onPpmClick || !plot || startedAt === null) return;
    if (Math.abs(e.clientX - startedAt[0]) > 3 || Math.abs(e.clientY - startedAt[1]) > 3) return;
    const r = plot.over.getBoundingClientRect();
    const x = e.clientX - r.left;
    if (x < 0 || x > r.width || e.clientY < r.top || e.clientY > r.bottom) return;
    const v = plot.posToVal(x, "x");
    if (Number.isFinite(v)) onPpmClick(v);
  }

  /** Drag-to-select: report the ppm section and the signal range the drag
   *  spanned, and clear the visual selection (the caller re-renders with the
   *  new window). */
  function emitSelection(u: uPlot): void {
    const { ppm: x, signal } = dragRanges(
      u.select,
      u.over.clientWidth,
      u.over.clientHeight,
      (px) => u.posToVal(px, "x"),
      (px) => u.posToVal(px, "y"),
    );
    if (!x && !signal) return;
    u.setSelect({ left: 0, top: 0, width: 0, height: 0 }, false);
    if (x) onPpmSelect?.(x);
    if (signal) onYSelect?.(signal);
  }

  /** Canvas-side draw hook: optional zero-line and metabolite reference
   *  lines. Runs after uPlot finishes painting the axes + series so the
   *  annotations sit on top without affecting the y-scale autofit. */
  function drawAnnotations(u: uPlot, t: "dark" | "light"): void {
    const ctx = u.ctx;
    if (!ctx) return;
    const refColor = t === "light" ? "#888" : "#555";
    const zeroColor = t === "light" ? "#aaa" : "#666";
    const labelColor = t === "light" ? "#444" : "#aaa";
    const plotLeft = u.bbox.left;
    const plotTop = u.bbox.top;
    const plotW = u.bbox.width;
    const plotH = u.bbox.height;
    ctx.save();
    ctx.beginPath();
    ctx.rect(plotLeft, plotTop, plotW, plotH);
    ctx.clip();

    if (showZeroLine) {
      const y0 = u.valToPos(0, "y", true);
      if (Number.isFinite(y0) && y0 >= plotTop && y0 <= plotTop + plotH) {
        ctx.strokeStyle = zeroColor;
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(plotLeft, y0);
        ctx.lineTo(plotLeft + plotW, y0);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }

    if (showRefs) {
      const refFs = Math.max(9, fontSize - 1);
      ctx.strokeStyle = refColor;
      ctx.fillStyle = labelColor;
      ctx.lineWidth = 0.75;
      ctx.setLineDash([2, 2]);
      ctx.font = `${refFs}px system-ui, sans-serif`;
      // Alternate two label rows so close neighbours (Glx/GABA+, mIns/Tau)
      // stay readable. Works because the refs list is sorted by ppm.
      let col = 0;
      for (const ref of METABOLITE_REFS) {
        const xv = u.valToPos(ref.ppm, "x", true);
        if (xv < plotLeft || xv > plotLeft + plotW) continue;
        ctx.beginPath();
        ctx.moveTo(xv, plotTop);
        ctx.lineTo(xv, plotTop + plotH);
        ctx.stroke();
        ctx.fillText(ref.label, xv + 3, plotTop + 12 + (col++ % 2) * (refFs + 3));
      }
      ctx.setLineDash([]);
    }

    ctx.restore();
  }

  function formatSignal(v: number | null | undefined): string {
    if (v == null) return "—";
    const a = Math.abs(v);
    if (a === 0) return "0";
    if (a < 1e-3 || a >= 1e4) return v.toExponential(1);
    return v.toPrecision(3);
  }

  function formatLegendVal(_u: uPlot, v: number | null | undefined): string {
    return v == null ? "—" : formatSignal(v);
  }


  /** Two-point placeholder so the empty plot still draws axes + grid. All
   *  traces are null — the y.range fallback in buildOptions gives a neutral
   *  [-1, 1] view until real data arrives. */
  function placeholderData(): uPlot.AlignedData {
    const lo = Math.min(ppmRange[0], ppmRange[1]);
    const hi = Math.max(ppmRange[0], ppmRange[1]);
    return [
      [lo, hi],
      [null, null],
      [null, null],
      [null, null],
      [null, null],
      [null, null],
    ] as unknown as uPlot.AlignedData;
  }

  function buildPlot(data: uPlot.AlignedData) {
    plot?.destroy();
    const { clientWidth, clientHeight } = container;
    plot = new uPlot(
      buildOptions(clientWidth || 600, clientHeight || 300),
      data,
      container,
    );
    // The first draw ran inside the constructor, before `plot` was set.
    placeMarker(plot);
  }

  $effect(() => {
    void markerPpm;
    if (plot) placeMarker(plot);
  });

  const legendSeries = $derived.by(() => {
    const list: { key: keyof typeof traceVis; label: string; color: string }[] = [];
    if (traces.spectrum) {
      list.push({ key: "spectrum", label: "Spectrum", color: colour("spectrum", theme) });
    }
    if (traces.compare) {
      list.push({ key: "compare", label: compareLabel, color: colour("compare", theme) });
    }
    if (traces.fit) {
      list.push({ key: "fit", label: "Fit", color: colour("fit", theme) });
    }
    if (traces.baseline) {
      list.push({ key: "baseline", label: "Baseline", color: colour("baseline", theme) });
    }
    if (traces.residual) {
      list.push({ key: "residual", label: "Residual", color: colour("residual", theme) });
    }
    return list;
  });

  const hasMultipleTraces = $derived(legendSeries.length > 1);
  const actualShowLegend = $derived(showLegend && hasMultipleTraces);

  function toggleSeries(key: keyof typeof traceVis) {
    traceVis[key] = !traceVis[key];
  }

  let menuOpen = $state(false);

  function baseFilename(): string {
    const v = voxel ? `_x${voxel.x}_y${voxel.y}_z${voxel.z}` : "";
    return `spectrum${v}`;
  }

  function downloadBlob(data: Blob | string, filename: string, mime?: string): void {
    const blob = typeof data === "string"
      ? new Blob([data], { type: mime ?? "text/plain" })
      : data;
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  /** Snapshot the uPlot canvas as a PNG. Composites onto a solid theme
   *  background (uPlot's canvas is transparent), and optionally upscales
   *  by `pngScale` for high-DPI exports. To stay sharp we rebuild the plot
   *  into a temporary container at scaled dimensions, capture, then
   *  rebuild at the live size. */
  function savePng(): void {
    if (!ppm || !container) return;
    const baseW = container.clientWidth || 600;
    const baseH = container.clientHeight || 300;
    const scale = Math.max(1, Math.min(8, pngScale));

    if (scale === 1) {
      // Cheap path: copy the live canvas as-is.
      const src = container.querySelector("canvas") as HTMLCanvasElement | null;
      if (!src) return;
      const out = document.createElement("canvas");
      out.width = src.width;
      out.height = src.height;
      const ctx = out.getContext("2d");
      if (!ctx) return;
      ctx.fillStyle = theme === "light" ? "#ffffff" : "#1a1a1a";
      ctx.fillRect(0, 0, out.width, out.height);
      ctx.drawImage(src, 0, 0);
      out.toBlob((b) => { if (b) downloadBlob(b, `${baseFilename()}.png`); }, "image/png");
      return;
    }

    // High-DPI path: render a one-shot uPlot off-screen at scaled size,
    // grab its canvas, dispose. Keeps the on-screen plot untouched.
    const off = document.createElement("div");
    off.style.position = "fixed";
    off.style.left = "-99999px";
    off.style.top = "-99999px";
    off.style.width = `${baseW * scale}px`;
    off.style.height = `${baseH * scale}px`;
    document.body.appendChild(off);
    const vis = visibleTraces();
    const tmpOpts = buildOptions(baseW * scale, baseH * scale);
    const tmp = new uPlot(tmpOpts, dataArrays(ppm, vis) as unknown as uPlot.AlignedData, off);
    const src = off.querySelector("canvas") as HTMLCanvasElement | null;
    if (!src) {
      tmp.destroy();
      off.remove();
      return;
    }
    const out = document.createElement("canvas");
    out.width = src.width;
    out.height = src.height;
    const ctx = out.getContext("2d");
    if (!ctx) {
      tmp.destroy();
      off.remove();
      return;
    }
    ctx.fillStyle = theme === "light" ? "#ffffff" : "#1a1a1a";
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.drawImage(src, 0, 0);
    out.toBlob((b) => {
      if (b) downloadBlob(b, `${baseFilename()}.png`);
      tmp.destroy();
      off.remove();
    }, "image/png");
  }

  function buildSvg(): string | null {
    if (!ppm) return null;
    // Mirror what's currently showing on screen: same ppm window, same y
    // window (auto-fitted if no fixed yRange), same theme.
    let yLo = -1;
    let yHi = 1;
    if (yRange) {
      [yLo, yHi] = yRange;
    } else if (plot) {
      // Borrow the live y scale uPlot is using so the SVG matches.
      const s = plot.scales.y;
      if (s && Number.isFinite(s.min!) && Number.isFinite(s.max!)) {
        yLo = s.min as number;
        yHi = s.max as number;
      }
    }
    const vis = visibleTraces();
    return renderSpectrumSvg({
      ppm,
      spectrum: vis.spectrum,
      compare: vis.compare,
      compareLabel,
      fit: vis.fit,
      baseline: vis.baseline,
      residual: vis.residual,
      ppmRange,
      yRange: [yLo, yHi],
      voxel,
      theme,
      title,
      showLegend: actualShowLegend,
      showRefs,
      showZeroLine,
      lineWidth,
      fontSize,
    });
  }

  function saveSvg(): void {
    const svg = buildSvg();
    if (!svg) return;
    downloadBlob(svg, `${baseFilename()}.svg`, "image/svg+xml");
  }

  /** Open a print-friendly window containing the rendered SVG and trigger
   *  the browser's print dialog so the user can "Save as PDF". Zero new
   *  deps and stays fully vector through the print pipeline. */
  function savePdf(): void {
    const svg = buildSvg();
    if (!svg) return;
    const win = window.open("", "_blank");
    if (!win) {
      // Popup blocked — fall back to SVG download.
      saveSvg();
      return;
    }
    const fname = baseFilename();
    win.document.write(`<!DOCTYPE html>
<html><head><title>${fname}</title>
<style>
  @page { size: auto; margin: 12mm; }
  html, body { margin: 0; padding: 0; background: ${theme === "light" ? "#fff" : "#fff"}; }
  body { display: flex; align-items: center; justify-content: center; min-height: 100vh; }
  svg { max-width: 100%; height: auto; }
  @media print { body { display: block; } svg { width: 100%; height: auto; } }
</style></head>
<body>${svg}
<script>window.addEventListener('load', () => setTimeout(() => window.print(), 50));<\/script>
</body></html>`);
    win.document.close();
  }

  function onSave(format: "png" | "svg" | "pdf"): void {
    menuOpen = false;
    if (format === "png") savePng();
    else if (format === "svg") saveSvg();
    else savePdf();
  }

  onMount(() => {
    const ro = new ResizeObserver(() => {
      if (!plot || !container) return;
      const { clientWidth, clientHeight } = container;
      plot.setSize({ width: clientWidth, height: clientHeight });
    });
    ro.observe(container);
    // Mount an empty plot so the panel shows an axis frame from the start
    // (matches how NiiVue mounts a blank canvas before any volume loads).
    buildPlot(placeholderData());
    return () => {
      ro.disconnect();
      plot?.destroy();
      plot = null;
    };
  });

  $effect(() => {
    // Force the effect to subscribe to every figure option that's read
    // inside buildOptions / drawAnnotations via closure — Svelte 5 only
    // tracks state read directly inside the effect body.
    void ppmRange[0]; void ppmRange[1];
    void (yRange && (yRange[0] + yRange[1]));
    void theme;
    void showRefs; void showZeroLine;
    void lineWidth; void fontSize;
    void traceVis.spectrum; void traceVis.compare; void traceVis.fit; void traceVis.baseline; void traceVis.residual;
    void compareLabel;
    const vis = visibleTraces();
    const haveAnyTrace = !!(vis.spectrum ?? vis.compare ?? vis.fit ?? vis.baseline ?? vis.residual);
    if (!ppm || !haveAnyTrace) {
      // No real data. If the plot still shows the last voxel's traces (a new
      // study, or one without spectra), swap it for the empty frame once;
      // otherwise the placeholder is already up and is left alone.
      if (showingData) {
        buildPlot(placeholderData());
        showingData = false;
      }
      return;
    }
    // Real data — rebuild with the actual traces. We always rebuild rather
    // than setData because uPlot's y-axis can get stuck in `u-off` state
    // when transitioning from all-null traces.
    buildPlot(dataArrays(ppm, vis) as unknown as uPlot.AlignedData);
    showingData = true;
  });
</script>

<div class="spectrum" class:light={theme === "light"}>
  <div class="header">
    <span class="label">Spectrum</span>
    {#if title && title.trim()}
      <span class="title">{title}</span>
    {:else if voxel}
      <span class="voxel">voxel ({voxel.x}, {voxel.y}, {voxel.z})</span>
    {:else}
      <span class="hint">click a voxel on the brain</span>
    {/if}
    <div class="save-wrap">
      <button
        type="button"
        class="save"
        onclick={() => (menuOpen = !menuOpen)}
        disabled={!ppm}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        title="Download the current spectrum as PNG / SVG / PDF"
      >SAVE ▾</button>
      {#if menuOpen}
        <div class="save-menu" role="menu">
          <button type="button" role="menuitem" onclick={() => onSave("png")}>
            PNG <span class="meta">{pngScale}× DPI</span>
          </button>
          <button type="button" role="menuitem" onclick={() => onSave("svg")}>SVG <span class="meta">vector</span></button>
          <button type="button" role="menuitem" onclick={() => onSave("pdf")}>PDF <span class="meta">via print</span></button>
        </div>
      {/if}
    </div>
  </div>
  {#if actualShowLegend}
    <div class="custom-legend">
      {#each legendSeries as s}
        <button
          type="button"
          class="legend-item"
          class:off={!traceVis[s.key]}
          onclick={() => toggleSeries(s.key)}
          title={`Toggle ${s.label} visibility`}
        >
          <span class="legend-marker" style="background-color: {s.color}"></span>
          <span class="legend-label">{s.label}</span>
        </button>
      {/each}
    </div>
  {/if}
  <!-- The point slider beside the image is the keyboard path to a click's ppm. -->
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div
    bind:this={container}
    class="plot"
    class:picking={!!onPpmClick}
    ondblclick={() => {
      onPpmSelect?.(null);
      onYSelect?.(null);
    }}
    onpointerdown={(e) => (pressAt = [e.clientX, e.clientY])}
    onclick={onPlotClick}
    title={(onPpmClick ? "Click to show the image at that ppm. " : "") +
      "Drag sideways to zoom the ppm range, up or down to zoom the signal axis; double-click to reset both."}
  ></div>
</div>

<!-- Close the menu when the user clicks anywhere else. Svelte 5 lets us
     attach this with a class:checked-style binding; using onclick on the
     wrapping div keeps the handler scope tight. -->
<svelte:window onclick={(e) => {
  if (!menuOpen) return;
  const target = e.target as HTMLElement | null;
  if (target && target.closest('.save-wrap')) return;
  menuOpen = false;
}} />

<style>
  .spectrum {
    display: flex;
    flex-direction: column;
    height: 100%;
    background: #1a1a1a;
    border-radius: 8px;
    padding: 0.5rem;
    position: relative;
    overflow: hidden;
  }
  /* Light theme: white panel for paper-figure export. Mirrors the
   * palette switch in Spectrum.svelte so what you see is what saves. */
  .spectrum.light {
    background: #ffffff;
    color: #222;
  }
  .spectrum.light .label { color: #222; }
  .spectrum.light .voxel { color: #1f77b4; }
  .spectrum.light .hint  { color: #777; }
  .spectrum.light .save {
    background: #fff;
    border-color: #bbb;
    color: #222;
  }
  .spectrum.light .save:hover:not(:disabled) {
    border-color: #555;
    color: #000;
  }
  /* (Removed old light-theme legend overrides) */
  .spectrum.light :global(.uplot .u-title),
  .spectrum.light :global(.uplot .u-label) {
    color: #222 !important;
  }
  .header {
    flex: 0 0 auto;
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    padding: 0 0.5rem 0.25rem;
    font-size: 0.85rem;
    gap: 0.5rem;
  }
  .label { color: #ccc; font-weight: 600; }
  .voxel { color: #6bd; font-family: ui-monospace, monospace; }
  .title { color: #eee; font-weight: 600; }
  .spectrum.light .title { color: #111; }
  .hint  { color: #666; }
  .save-wrap {
    margin-left: auto;
    position: relative;
  }
  .save {
    background: #222;
    color: #bbb;
    border: 1px solid #333;
    border-radius: 4px;
    font: inherit;
    font-size: 0.72rem;
    line-height: 1.1;
    padding: 0.2rem 0.55rem;
    cursor: pointer;
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }
  .save:hover:not(:disabled) { color: #fff; border-color: #555; }
  .save:disabled { opacity: 0.4; cursor: default; }
  /* Dropdown menu — absolutely positioned under the SAVE button. Pinned
   * to the right so it doesn't escape the panel on narrow layouts. */
  .save-menu {
    position: absolute;
    top: calc(100% + 4px);
    right: 0;
    z-index: 10;
    min-width: 9rem;
    background: #1f1f1f;
    border: 1px solid #333;
    border-radius: 4px;
    padding: 0.25rem;
    display: flex;
    flex-direction: column;
    gap: 1px;
    box-shadow: 0 6px 14px rgba(0, 0, 0, 0.4);
  }
  .save-menu button {
    background: transparent;
    color: #ddd;
    border: 0;
    padding: 0.35rem 0.6rem;
    border-radius: 3px;
    text-align: left;
    font: inherit;
    font-size: 0.78rem;
    cursor: pointer;
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 0.5rem;
  }
  .save-menu button:hover { background: #2d2d2d; color: #fff; }
  .save-menu .meta { color: #777; font-size: 0.7rem; }
  .spectrum.light .save-menu {
    background: #fff;
    border-color: #bbb;
    box-shadow: 0 6px 14px rgba(0, 0, 0, 0.18);
  }
  .spectrum.light .save-menu button { color: #222; }
  .spectrum.light .save-menu button:hover { background: #eee; color: #000; }
  .spectrum.light .save-menu .meta { color: #888; }
  .plot {
    flex: 1 1 0;
    min-height: 0;
    width: 100%;
    overflow: hidden;
    position: relative;
  }
  .plot.picking :global(.u-over) {
    cursor: crosshair;
  }
  .plot :global(.ppm-marker) {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 0;
    border-left: 1px solid #ff4fd8;
    pointer-events: none;
  }
  .plot :global(.ppm-marker)::after {
    content: attr(data-ppm) " ppm";
    position: absolute;
    top: 2px;
    left: 4px;
    font-size: 0.7rem;
    color: #ff4fd8;
    white-space: nowrap;
  }
  .custom-legend {
    display: flex;
    justify-content: center;
    flex-wrap: wrap;
    gap: 1.25rem;
    padding: 0.5rem 0.5rem 0.25rem 0.5rem;
    background: transparent;
    font-size: 0.8rem;
    user-select: none;
  }
  .legend-item {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    background: transparent;
    border: none;
    color: #eee;
    cursor: pointer;
    font: inherit;
    padding: 0.2rem 0.5rem;
    border-radius: 4px;
    transition: background 0.15s ease, opacity 0.15s ease;
  }
  .legend-item:hover {
    background: rgba(255, 255, 255, 0.08);
  }
  .legend-item.off {
    opacity: 0.35;
  }
  .legend-marker {
    width: 12px;
    height: 12px;
    border-radius: 2px;
    display: inline-block;
  }
  .spectrum.light .legend-item {
    color: #222;
  }
  .spectrum.light .legend-item:hover {
    background: rgba(0, 0, 0, 0.05);
  }
</style>
