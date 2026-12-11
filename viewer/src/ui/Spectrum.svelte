<script lang="ts">
  import { dataArrays, dragRanges, drawOrder, type PlotTrace } from "./plotData";
  import { downloadBlob } from "./download";
  import { dragBandPx, type BandGrip } from "./bandDrag";
  import { formatSignal, PLOT_COLOURS, scaledDash, strokeOf, type PeakMarker } from "./plotStyle";
  // uPlot-backed spectrum panel. Renders raw / fit / baseline / residual
  // traces against a ppm axis. Inverted x-axis per MRS convention (high to low).
  import { onMount } from "svelte";
  import uPlot, { type Options } from "uplot";
  import "uplot/dist/uPlot.min.css";
  import { renderSpectrumPython, type SpectrumProvenance } from "./spectrumPython";
  import { printablePage, renderSpectrumSvg, type SvgInput } from "./spectrumSvg";

  let {
    ppm = null,
    traces = [],
    voxel = null,
    region = null,
    ppmRange = [4.2, 0.5] as [number, number],
    yRange = null,
    theme = "dark",
    title = "",
    showLegend = true,
    study = null,
    refs = [],
    showZeroLine = true,
    lineWidth = 1,
    fontSize = 11,
    pngScale = 2,
    onPpmSelect = undefined,
    onYSelect = undefined,
    markerPpm = null,
    onPpmClick = undefined,
    onPpmStep = undefined,
    bandPpm = null,
    bandMode = false,
    provenance,
    onPpmBand = undefined,
  }: {
    ppm: Float32Array | null;
    /** The lines to draw, in legend order, each on the `ppm` axis. */
    traces: PlotTrace[];
    voxel: { x: number; y: number; z: number } | null;
    /** What the spectrum is the mean of, shown and exported in place of the voxel. */
    region?: string | null;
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
    /** The study on screen: a legend held for an empty plot belongs to it alone. */
    study?: unknown;
    /** Vertical reference lines at these peaks; none when empty. */
    refs?: readonly PeakMarker[];
    /** Draw a horizontal y = 0 reference line. */
    showZeroLine?: boolean;
    /** Multiplier on the base series stroke widths. */
    lineWidth?: number;
    /** Axis-label / tick / legend font size in px. */
    fontSize?: number;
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
    /** Arrow keys on the focused plot: step the point one sample left or right. */
    onPpmStep?: (side: "left" | "right") => void;
    /** ppm band [hi, lo] shaded on screen (not in exports), or null. */
    bandPpm?: [number, number] | null;
    /** Called with the [hi, lo] band of a Shift-drag sideways, which then does not zoom. */
    onPpmBand?: (band: [number, number]) => void;
    /** A plain drag chooses the band and Shift-drag zooms, rather than the other way round. */
    bandMode?: boolean;
    /** Where the shown data came from, recorded in the Python export; asked on export. */
    provenance?: () => SpectrumProvenance | undefined;
  } = $props();

  /** The traces that fit the axis, in drawing order. */
  function drawnTraces(): PlotTrace[] {
    return drawOrder(traces.filter((t) => ppm && t.data.length === ppm.length));
  }

  let container: HTMLDivElement;
  let plot: uPlot | null = null;
  /** Whether the plot holds real traces rather than the empty frame. Plain,
   *  not $state: it is bookkeeping for the effect below, not something to track. */
  let showingData = false;

  function buildOptions(width: number, height: number, drawn: PlotTrace[]): Options {
    const t = theme;
    const axisStroke = PLOT_COLOURS[t].axis;
    const gridStroke = PLOT_COLOURS[t].grid;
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
          range: () => [Math.min(ppmRange[0], ppmRange[1]), Math.max(ppmRange[0], ppmRange[1])],
        },
        y: {
          auto: yRange == null,
          // Stable-axis mode: caller-supplied fixed range (no padding,
          // already includes whatever margin the caller wants). Otherwise
          // auto-scale with 10% padding when data is present; tidy [-1, 1]
          // fallback for the empty placeholder.
          range:
            yRange != null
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
        ...drawn.map((tr) => ({
          label: tr.label,
          stroke: strokeOf(tr, t),
          width: tr.width * lineWidth,
          dash: scaledDash(tr, lineWidth),
          scale: "y",
          value: formatLegendVal,
        })),
      ],
      legend: { show: false },
      padding: [12, 8, 8, 8],
      hooks: {
        draw: [(u: uPlot) => drawAnnotations(u, t), (u: uPlot) => placeMarker(u), (u: uPlot) => placeBand(u)],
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

  /** The band's pixels while one of its edges or its middle is being dragged. */
  let bandDragPx: [number, number] | null = null;
  /** Shift held: the band's middle lets presses through, so Shift-drag on it zooms as
   *  anywhere else (uPlot only takes mouse events aimed at its own overlay). */
  let shiftHeld = $state(false);
  /** Ends a band drag without emitting it, when its plot is replaced or removed. */
  let cancelBandDrag: (() => void) | null = null;

  /** Shade the band of `bandPpm` in the live plot, like the marker a DOM element.
   *  Its edges can be dragged to resize it, and in band mode its middle to move it. */
  function placeBand(u: uPlot): void {
    if (u !== plot) return;
    let el = u.over.querySelector<HTMLDivElement>(".ppm-band");
    const w = u.over.clientWidth;
    const a = bandPpm ? u.valToPos(bandPpm[0], "x") : NaN;
    const b = bandPpm ? u.valToPos(bandPpm[1], "x") : NaN;
    const [left, right] = bandDragPx ?? [Math.max(0, Math.min(a, b)), Math.min(w, Math.max(a, b))];
    if (!bandPpm || !(right >= left)) {
      el?.remove();
      return;
    }
    if (!el) {
      el = document.createElement("div");
      el.className = "ppm-band";
      for (const side of ["left", "right"]) {
        const edge = document.createElement("div");
        edge.className = `band-edge ${side}`;
        edge.dataset.grip = side;
        el.appendChild(edge);
      }
      el.addEventListener("pointerdown", (e) => e.stopPropagation());
      el.addEventListener("mousedown", (e) => grabBand(u, e));
      u.over.appendChild(el);
    }
    el.classList.toggle("movable", !!bandMode && !!onPpmBand);
    el.style.left = `${left}px`;
    el.style.width = `${Math.max(1, right - left)}px`;
  }

  /** Drag an edge or the middle of the band; the new band goes out when the button is released. */
  function grabBand(u: uPlot, e: MouseEvent): void {
    const grip = ((e.target as HTMLElement).dataset.grip ?? "body") as BandGrip;
    if (e.button !== 0 || !onPpmBand || !bandPpm || (grip === "body" && !bandMode)) return;
    // The band's own drag, not uPlot's zoom selection under it.
    e.stopPropagation();
    e.preventDefault();
    pressAt = null;
    const a = u.valToPos(bandPpm[0], "x");
    const b = u.valToPos(bandPpm[1], "x");
    const start: [number, number] = [Math.min(a, b), Math.max(a, b)];
    const x0 = e.clientX;
    const move = (m: MouseEvent) => {
      bandDragPx = dragBandPx(start, grip, m.clientX - x0, u.over.clientWidth);
      placeBand(u);
    };
    const stop = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
      bandDragPx = null;
      cancelBandDrag = null;
    };
    const up = () => {
      const px = bandDragPx;
      stop();
      if (!px || u !== plot) return;
      const ends = px.map((v) => u.posToVal(v, "x"));
      if (ends.every(Number.isFinite) && ends[0] !== ends[1]) onPpmBand?.([Math.max(...ends), Math.min(...ends)]);
      placeBand(u);
    };
    cancelBandDrag?.();
    cancelBandDrag = stop;
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  }

  /** Pointer position where the last press began, to tell a click from a drag. */
  let pressAt: [number, number] | null = null;
  /** Whether Shift was held when the last press began: the drag then chooses a band. */
  let bandDrag = false;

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
    if (bandDrag && onPpmBand) {
      if (x) onPpmBand(x);
      return;
    }
    if (x) onPpmSelect?.(x);
    if (signal) onYSelect?.(signal);
  }

  /** Canvas-side draw hook: optional zero-line and metabolite reference
   *  lines. Runs after uPlot finishes painting the axes + series so the
   *  annotations sit on top without affecting the y-scale autofit. */
  function drawAnnotations(u: uPlot, t: "dark" | "light"): void {
    const ctx = u.ctx;
    if (!ctx) return;
    const { ref: refColor, zero: zeroColor, refLabel: labelColor } = PLOT_COLOURS[t];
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

    if (refs.length > 0) {
      const refFs = Math.max(9, fontSize - 1);
      ctx.strokeStyle = refColor;
      ctx.fillStyle = labelColor;
      ctx.lineWidth = 0.75;
      ctx.setLineDash([2, 2]);
      ctx.font = `${refFs}px system-ui, sans-serif`;
      // Alternate two label rows so close neighbours (Glx/GABA+, mIns/Tau)
      // stay readable. Works because the refs list is sorted by ppm.
      let col = 0;
      for (const ref of refs) {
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

  function formatLegendVal(_u: uPlot, v: number | null | undefined): string {
    return v == null ? "—" : formatSignal(v);
  }

  /** Two-point placeholder so the empty plot still draws axes + grid, with
   *  no traces — the y.range fallback in buildOptions gives a neutral
   *  [-1, 1] view until real data arrives. */
  function placeholderData(): uPlot.AlignedData {
    const lo = Math.min(ppmRange[0], ppmRange[1]);
    const hi = Math.max(ppmRange[0], ppmRange[1]);
    return [[lo, hi]] as unknown as uPlot.AlignedData;
  }

  function buildPlot(data: uPlot.AlignedData, drawn: PlotTrace[]) {
    cancelBandDrag?.();
    plot?.destroy();
    const { clientWidth, clientHeight } = container;
    plot = new uPlot(buildOptions(clientWidth || 600, clientHeight || 300, drawn), data, container);
    // The first draw ran inside the constructor, before `plot` was set.
    placeMarker(plot);
    placeBand(plot);
  }

  $effect(() => {
    void markerPpm;
    if (plot) placeMarker(plot);
  });

  $effect(() => {
    void bandPpm;
    void bandMode;
    if (plot) placeBand(plot);
  });

  /** Legend entries, in the given order: the traces drawn. */
  const legendSeries = $derived(traces.filter((t) => ppm && t.data.length === ppm.length));
  const actualShowLegend = $derived(showLegend && legendSeries.length > 1);
  // While no spectrum is drawn (a pick outside the grid) the last legend keeps its
  // room, hidden, so the plot does not grow and shrink as the pick moves.
  let lastLegend = $state.raw<{ study: unknown; traces: PlotTrace[] } | null>(null);
  $effect(() => {
    if (legendSeries.length > 0) lastLegend = { study, traces: legendSeries };
  });
  const heldTraces = $derived(lastLegend && lastLegend.study === study ? lastLegend.traces : []);
  const legendHeld = $derived(legendSeries.length === 0 && showLegend && heldTraces.length > 1);

  /** A legend swatch: the trace's colour and dash as a CSS background. */
  function swatch(t: PlotTrace): string {
    const c = strokeOf(t, theme);
    if (!t.dash) return `background:${c}`;
    const [on, off] = t.dash;
    return `background:repeating-linear-gradient(90deg, ${c} 0 ${on}px, transparent ${on}px ${on + off}px)`;
  }

  let menuOpen = $state(false);

  function baseFilename(): string {
    const v = region ? "_roi" : voxel ? `_x${voxel.x}_y${voxel.y}_z${voxel.z}` : "";
    return `spectrum${v}`;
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
      if (src) downloadCanvas(src);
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
    const drawn = drawnTraces();
    const tmpOpts = buildOptions(baseW * scale, baseH * scale, drawn);
    const tmp = new uPlot(
      tmpOpts,
      dataArrays(
        ppm,
        drawn.map((t) => t.data),
      ) as unknown as uPlot.AlignedData,
      off,
    );
    const src = off.querySelector("canvas") as HTMLCanvasElement | null;
    const dispose = () => {
      tmp.destroy();
      off.remove();
    };
    if (src) downloadCanvas(src, dispose);
    else dispose();
  }

  /** Download `src` as a PNG on the theme background (uPlot's canvas is
   *  transparent), then call `done`. */
  function downloadCanvas(src: HTMLCanvasElement, done: () => void = () => {}): void {
    const out = document.createElement("canvas");
    out.width = src.width;
    out.height = src.height;
    const ctx = out.getContext("2d");
    if (!ctx) return done();
    ctx.fillStyle = PLOT_COLOURS[theme].bg;
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.drawImage(src, 0, 0);
    out.toBlob((b) => {
      if (b) downloadBlob(b, `${baseFilename()}.png`);
      done();
    }, "image/png");
  }

  /** The plot as on screen, for the vector and script exports. */
  function exportInput(): SvgInput | null {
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
    return {
      ppm,
      traces: legendSeries,
      ppmRange,
      yRange: [yLo, yHi],
      voxel: region ? null : voxel,
      theme,
      title: title.trim() ? title : (region ?? ""),
      showLegend: actualShowLegend,
      refs,
      showZeroLine,
      lineWidth,
      fontSize,
    };
  }

  function buildSvg(): string | null {
    const input = exportInput();
    return input ? renderSpectrumSvg(input) : null;
  }

  function savePython(): void {
    const input = exportInput();
    if (!input) return;
    const filename = `${baseFilename()}.py`;
    downloadBlob(
      renderSpectrumPython({ ...input, filename, version: __APP_VERSION__, provenance: provenance?.() }),
      filename,
      "text/x-python",
    );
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
    win.document.write(printablePage(svg, baseFilename()));
    win.document.close();
  }

  function onSave(format: "png" | "svg" | "pdf" | "py"): void {
    menuOpen = false;
    if (format === "png") savePng();
    else if (format === "svg") saveSvg();
    else if (format === "py") savePython();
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
    buildPlot(placeholderData(), []);
    return () => {
      ro.disconnect();
      cancelBandDrag?.();
      plot?.destroy();
      plot = null;
    };
  });

  $effect(() => {
    // Force the effect to subscribe to every figure option that's read
    // inside buildOptions / drawAnnotations via closure — Svelte 5 only
    // tracks state read directly inside the effect body.
    void ppmRange[0];
    void ppmRange[1];
    void (yRange && yRange[0] + yRange[1]);
    void theme;
    void refs;
    void showZeroLine;
    void lineWidth;
    void fontSize;
    void traces;
    const drawn = drawnTraces();
    if (!ppm || drawn.length === 0) {
      // No real data. If the plot still shows the last voxel's traces (a new
      // study, or one without spectra), swap it for the empty frame once;
      // otherwise the placeholder is already up and is left alone.
      if (showingData) {
        buildPlot(placeholderData(), []);
        showingData = false;
      }
      return;
    }
    // Real data — rebuild with the actual traces. We always rebuild rather
    // than setData because uPlot's y-axis can get stuck in `u-off` state
    // when transitioning from all-null traces.
    buildPlot(
      dataArrays(
        ppm,
        drawn.map((t) => t.data),
      ) as unknown as uPlot.AlignedData,
      drawn,
    );
    showingData = true;
  });
</script>

<div class="spectrum" class:light={theme === "light"}>
  <div class="header">
    <span class="label">Spectrum</span>
    {#if title && title.trim()}
      <span class="title">{title}</span>
    {:else if region}
      <span class="voxel">{region}</span>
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
        title="Download the current spectrum as PNG / SVG / PDF, or as a Python script that draws it"
      >
        SAVE ▾
      </button>
      {#if menuOpen}
        <div class="save-menu" role="menu">
          <button type="button" role="menuitem" onclick={() => onSave("png")}>
            PNG <span class="meta">{pngScale}× DPI</span>
          </button>
          <button type="button" role="menuitem" onclick={() => onSave("svg")}>
            SVG <span class="meta">vector</span>
          </button>
          <button type="button" role="menuitem" onclick={() => onSave("pdf")}>
            PDF <span class="meta">via print</span>
          </button>
          <button type="button" role="menuitem" onclick={() => onSave("py")}>
            Python <span class="meta">matplotlib</span>
          </button>
        </div>
      {/if}
    </div>
  </div>
  {#if actualShowLegend || legendHeld}
    <div class="custom-legend" class:held={legendHeld} aria-hidden={legendHeld}>
      {#each legendHeld ? heldTraces : legendSeries as s (s.key)}
        <span class="legend-item">
          <span class="legend-marker" style={swatch(s)}></span>
          <span class="legend-label">{s.label}</span>
        </span>
      {/each}
    </div>
  {/if}
  <!-- With a point to pick, the plot takes focus on a click and steps it with the arrow keys. -->
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions, a11y_no_noninteractive_tabindex -->
  <div
    bind:this={container}
    class="plot"
    class:picking={!!onPpmClick || (bandMode && !!onPpmBand)}
    class:shift-held={shiftHeld}
    tabindex={onPpmStep ? 0 : undefined}
    onkeydown={(e) => {
      if (!onPpmStep || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
      e.preventDefault();
      onPpmStep(e.key === "ArrowLeft" ? "left" : "right");
    }}
    ondblclick={() => {
      onPpmSelect?.(null);
      onYSelect?.(null);
    }}
    onpointerdown={(e) => {
      pressAt = [e.clientX, e.clientY];
      bandDrag = bandMode ? !e.shiftKey : e.shiftKey;
    }}
    onclick={onPlotClick}
    title={(onPpmClick ? "Click to show the image at that ppm; the arrow keys then step one point. " : "") +
      (onPpmBand && bandMode
        ? "Drag sideways to show the area of that band as the image; drag its edges to resize it, its middle to move it. Shift-drag zooms; double-click resets the zoom."
        : (onPpmBand
            ? "Shift-drag sideways to show the area of that band as the image; drag its edges to resize it. "
            : "") +
          "Drag sideways to zoom the ppm range, up or down to zoom the signal axis; double-click to reset both.")}
  ></div>
</div>

<!-- Close the menu when the user clicks anywhere else. Svelte 5 lets us
     attach this with a class:checked-style binding; using onclick on the
     wrapping div keeps the handler scope tight. -->
<svelte:window
  onkeydown={(e) => (shiftHeld = e.shiftKey)}
  onkeyup={(e) => (shiftHeld = e.shiftKey)}
  onblur={() => (shiftHeld = false)}
  onclick={(e) => {
    if (!menuOpen) return;
    const target = e.target as HTMLElement | null;
    if (target && target.closest(".save-wrap")) return;
    menuOpen = false;
  }}
/>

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
  .spectrum.light .label {
    color: #222;
  }
  .spectrum.light .voxel {
    color: #1f77b4;
  }
  .spectrum.light .hint {
    color: #777;
  }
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
  .label {
    color: #ccc;
    font-weight: 600;
  }
  .voxel {
    color: #6bd;
    font-family: ui-monospace, monospace;
  }
  .title {
    color: #eee;
    font-weight: 600;
  }
  .spectrum.light .title {
    color: #111;
  }
  .hint {
    color: #666;
  }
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
  .save:hover:not(:disabled) {
    color: #fff;
    border-color: #555;
  }
  .save:disabled {
    opacity: 0.4;
    cursor: default;
  }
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
  .save-menu button:hover {
    background: #2d2d2d;
    color: #fff;
  }
  .save-menu .meta {
    color: #777;
    font-size: 0.7rem;
  }
  .spectrum.light .save-menu {
    background: #fff;
    border-color: #bbb;
    box-shadow: 0 6px 14px rgba(0, 0, 0, 0.18);
  }
  .spectrum.light .save-menu button {
    color: #222;
  }
  .spectrum.light .save-menu button:hover {
    background: #eee;
    color: #000;
  }
  .spectrum.light .save-menu .meta {
    color: #888;
  }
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
  .plot :global(.ppm-band) {
    position: absolute;
    top: 0;
    bottom: 0;
    background: rgba(255, 79, 216, 0.14);
    border-left: 1px solid rgba(255, 79, 216, 0.6);
    border-right: 1px solid rgba(255, 79, 216, 0.6);
    pointer-events: none;
  }
  .plot :global(.ppm-band.movable) {
    pointer-events: auto;
    cursor: grab;
  }
  .plot.shift-held :global(.ppm-band.movable) {
    pointer-events: none;
  }
  .plot :global(.band-edge) {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 9px;
    pointer-events: auto;
    cursor: ew-resize;
  }
  .plot :global(.band-edge.left) {
    left: -5px;
  }
  .plot :global(.band-edge.right) {
    right: -5px;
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
    /* MATCH PEAKS gains change with the voxel; equal digit widths keep the wrap. */
    font-variant-numeric: tabular-nums;
    display: flex;
    justify-content: center;
    flex-wrap: wrap;
    gap: 1.25rem;
    padding: 0.5rem 0.5rem 0.25rem 0.5rem;
    background: transparent;
    font-size: 0.8rem;
    user-select: none;
  }
  .custom-legend.held {
    visibility: hidden;
  }
  .legend-item {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    color: #eee;
    font: inherit;
    padding: 0.2rem 0.5rem;
  }
  /* A short line in the trace's colour and dash, so identity is not colour alone. */
  .legend-marker {
    width: 22px;
    height: 3px;
    display: inline-block;
  }
  .spectrum.light .legend-item {
    color: #222;
  }
</style>
