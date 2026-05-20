// Vector SVG renderer for the spectrum panel. uPlot is canvas-only, so we
// re-render the same data ourselves whenever the user wants a journal-quality
// export. Mirrors the on-screen plot's axis convention (ppm decreasing from
// left to right per MRS convention) and colour palette.

export type Trace = Float32Array | null | undefined;

export interface SvgInput {
  ppm: Float32Array;
  spectrum?: Trace;
  fit?: Trace;
  baseline?: Trace;
  residual?: Trace;
  ppmRange: [number, number]; // [hi, lo]
  yRange: [number, number];
  voxel?: { x: number; y: number; z: number } | null;
  theme?: "dark" | "light";
  width?: number;
  height?: number;
  title?: string;
}

const PALETTE = {
  dark: {
    bg: "#1a1a1a",
    axis: "#999",
    grid: "#222",
    text: "#ccc",
    spectrum: "#eeeeee",
    fit: "#4cc9f0",
    baseline: "#f9844a",
    residual: "#888888",
  },
  light: {
    bg: "#ffffff",
    axis: "#222",
    grid: "#dddddd",
    text: "#222",
    spectrum: "#000000",
    fit: "#1f77b4",
    baseline: "#d62728",
    residual: "#7f7f7f",
  },
};

const SERIES: Array<{ key: keyof Omit<SvgInput, "ppm" | "ppmRange" | "yRange" | "voxel" | "theme" | "width" | "height" | "title">; label: string; width: number }> = [
  { key: "spectrum", label: "spectrum", width: 1.25 },
  { key: "fit",      label: "fit",      width: 1.25 },
  { key: "baseline", label: "baseline", width: 1.0 },
  { key: "residual", label: "residual", width: 0.75 },
];

/** Round-half-away-from-zero with a sensible default precision so SVG paths
 *  stay short while preserving sub-pixel anti-aliasing. */
function r(n: number): string {
  return Number.isFinite(n) ? n.toFixed(2) : "0";
}

/** Pretty tick formatter — matches the on-screen plot's helper. */
function formatSignal(v: number): string {
  const a = Math.abs(v);
  if (a === 0) return "0";
  if (a < 1e-3 || a >= 1e4) return v.toExponential(1);
  return v.toPrecision(3);
}

/** "Nice" tick spacing — picks 1 / 2 / 5 × 10^k intervals targeting ~6 ticks. */
function niceTicks(min: number, max: number, target = 6): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max) || min === max) return [min];
  const span = Math.abs(max - min);
  const raw = span / target;
  const pow = Math.pow(10, Math.floor(Math.log10(raw)));
  const norm = raw / pow;
  let step: number;
  if (norm >= 5) step = 5 * pow;
  else if (norm >= 2) step = 2 * pow;
  else step = pow;
  const lo = Math.min(min, max);
  const hi = Math.max(min, max);
  const first = Math.ceil(lo / step) * step;
  const out: number[] = [];
  for (let v = first; v <= hi + step * 1e-9; v += step) {
    // Avoid -0 from FP noise.
    out.push(Math.abs(v) < step * 1e-9 ? 0 : v);
  }
  return out;
}

export function renderSpectrumSvg(input: SvgInput): string {
  const width = input.width ?? 900;
  const height = input.height ?? 540;
  const t = input.theme ?? "dark";
  const p = PALETTE[t];

  const margin = { top: 36, right: 16, bottom: 56, left: 76 };
  const plotW = width - margin.left - margin.right;
  const plotH = height - margin.top - margin.bottom;

  const xLo = Math.min(input.ppmRange[0], input.ppmRange[1]);
  const xHi = Math.max(input.ppmRange[0], input.ppmRange[1]);
  const [yLo, yHi] = input.yRange[0] <= input.yRange[1]
    ? input.yRange
    : [input.yRange[1], input.yRange[0]];

  // x runs high → low (MRS convention): higher ppm on the left.
  const xPx = (ppm: number): number =>
    margin.left + (plotW * (xHi - ppm)) / (xHi - xLo);
  const yPx = (y: number): number =>
    margin.top + (plotH * (yHi - y)) / (yHi - yLo);

  // ----- traces ----------------------------------------------------------
  const ppm = input.ppm;
  const nPts = ppm.length;

  const tracePaths: string[] = [];
  for (const s of SERIES) {
    const data = input[s.key] as Trace;
    if (!data || data.length !== nPts) continue;
    let d = "";
    let started = false;
    for (let i = 0; i < nPts; i++) {
      const x = ppm[i];
      const y = data[i];
      if (!Number.isFinite(x) || !Number.isFinite(y)) {
        started = false;
        continue;
      }
      // Only emit segments that fall inside the visible ppm window —
      // keeps the file size down without changing the picture.
      if (x < xLo || x > xHi) {
        started = false;
        continue;
      }
      const cmd = started ? "L" : "M";
      d += `${cmd}${r(xPx(x))} ${r(yPx(y))}`;
      started = true;
    }
    if (d) {
      tracePaths.push(
        `<path d="${d}" fill="none" stroke="${p[s.key as keyof typeof p]}" stroke-width="${s.width}" stroke-linejoin="round" stroke-linecap="round"/>`,
      );
    }
  }

  // ----- gridlines + axis ticks -----------------------------------------
  const xTicks = niceTicks(xLo, xHi, 7);
  const yTicks = niceTicks(yLo, yHi, 6);

  const gridLines: string[] = [];
  for (const xv of xTicks) {
    const x = xPx(xv);
    gridLines.push(
      `<line x1="${r(x)}" y1="${r(margin.top)}" x2="${r(x)}" y2="${r(margin.top + plotH)}" stroke="${p.grid}" stroke-width="0.5"/>`,
    );
  }
  for (const yv of yTicks) {
    const y = yPx(yv);
    gridLines.push(
      `<line x1="${r(margin.left)}" y1="${r(y)}" x2="${r(margin.left + plotW)}" y2="${r(y)}" stroke="${p.grid}" stroke-width="0.5"/>`,
    );
  }

  const tickLabels: string[] = [];
  for (const xv of xTicks) {
    const x = xPx(xv);
    tickLabels.push(
      `<text x="${r(x)}" y="${r(margin.top + plotH + 16)}" font-size="11" fill="${p.text}" text-anchor="middle" font-family="system-ui, sans-serif">${xv.toFixed(1)}</text>`,
    );
  }
  for (const yv of yTicks) {
    const y = yPx(yv);
    tickLabels.push(
      `<text x="${r(margin.left - 8)}" y="${r(y + 4)}" font-size="11" fill="${p.text}" text-anchor="end" font-family="system-ui, sans-serif">${formatSignal(yv)}</text>`,
    );
  }

  // ----- axis frame -----------------------------------------------------
  const frame = `<rect x="${r(margin.left)}" y="${r(margin.top)}" width="${r(plotW)}" height="${r(plotH)}" fill="none" stroke="${p.axis}" stroke-width="1"/>`;

  // ----- axis labels ----------------------------------------------------
  const xLabel = `<text x="${r(margin.left + plotW / 2)}" y="${r(height - 12)}" font-size="13" fill="${p.text}" text-anchor="middle" font-family="system-ui, sans-serif">Chemical shift (ppm)</text>`;
  const yLabel = `<text x="${r(18)}" y="${r(margin.top + plotH / 2)}" font-size="13" fill="${p.text}" text-anchor="middle" font-family="system-ui, sans-serif" transform="rotate(-90 18 ${r(margin.top + plotH / 2)})">Signal (a.u.)</text>`;

  // ----- title ----------------------------------------------------------
  const titleText = input.title ?? (input.voxel ? `voxel (${input.voxel.x}, ${input.voxel.y}, ${input.voxel.z})` : "");
  const titleEl = titleText
    ? `<text x="${r(margin.left)}" y="${r(margin.top - 14)}" font-size="13" fill="${p.text}" font-family="system-ui, sans-serif" font-weight="600">${titleText}</text>`
    : "";

  // ----- legend (inside plot, top-right) --------------------------------
  const drawnSeries = SERIES.filter((s) => {
    const d = input[s.key] as Trace;
    return d && d.length === nPts;
  });
  const lgX = margin.left + plotW - 12;
  const lgYTop = margin.top + 10;
  const rowH = 16;
  const legendW = 96;
  const lgItems: string[] = [];
  if (drawnSeries.length > 0) {
    lgItems.push(
      `<rect x="${r(lgX - legendW)}" y="${r(lgYTop - 4)}" width="${r(legendW)}" height="${r(rowH * drawnSeries.length + 8)}" fill="${p.bg}" stroke="${p.axis}" stroke-width="0.5" opacity="0.92"/>`,
    );
    drawnSeries.forEach((s, i) => {
      const y = lgYTop + i * rowH + 8;
      const swX = lgX - legendW + 8;
      lgItems.push(
        `<line x1="${r(swX)}" y1="${r(y)}" x2="${r(swX + 18)}" y2="${r(y)}" stroke="${p[s.key as keyof typeof p]}" stroke-width="${s.width + 1}"/>`,
      );
      lgItems.push(
        `<text x="${r(swX + 24)}" y="${r(y + 4)}" font-size="11" fill="${p.text}" font-family="system-ui, sans-serif">${s.label}</text>`,
      );
    });
  }

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">
  <rect x="0" y="0" width="${width}" height="${height}" fill="${p.bg}"/>
  ${gridLines.join("\n  ")}
  ${tracePaths.join("\n  ")}
  ${frame}
  ${tickLabels.join("\n  ")}
  ${xLabel}
  ${yLabel}
  ${titleEl}
  ${lgItems.join("\n  ")}
</svg>`;
}
