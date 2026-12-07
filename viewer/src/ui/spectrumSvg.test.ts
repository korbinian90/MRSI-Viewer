import { describe, expect, it } from "vitest";
import type { PlotTrace } from "./plotData";
import { printablePage, renderSpectrumSvg, type SvgInput } from "./spectrumSvg";

const trace = (label: string, data: number[], over: Partial<PlotTrace> = {}): PlotTrace => ({
  key: label,
  label,
  data: Float32Array.from(data),
  colour: ["#111111", "#eeeeee"],
  dash: null,
  width: 1.5,
  layer: 0,
  ...over,
});

const base: SvgInput = {
  ppm: Float32Array.from([5, 4, 3, 2, 1]),
  traces: [],
  ppmRange: [4.5, 1.5],
  yRange: [-2, 10],
};

/** The subpaths of every <path>, in drawing order, as [x, y] points. */
function paths(svg: string): [number, number][][][] {
  return [...svg.matchAll(/<path d="([^"]*)"/g)].map((m) =>
    m[1]
      .split("M")
      .filter(Boolean)
      .map((sub) => sub.split("L").map((p) => p.trim().split(" ").map(Number) as [number, number])),
  );
}

/** The attribute values of every element `tag` carrying `attr`. */
const attrs = (svg: string, tag: string, attr: string) =>
  [...svg.matchAll(new RegExp(`<${tag}\\b[^>]*\\b${attr}="([^"]*)"`, "g"))].map((m) => m[1]);

describe("renderSpectrumSvg", () => {
  it("draws high ppm on the left and only the points inside the ppm window", () => {
    const svg = renderSpectrumSvg({ ...base, traces: [trace("Spectrum", [9, 8, 7, 6, 5])] });
    const [[points]] = paths(svg);
    // ppm 4, 3, 2 lie inside [1.5, 4.5].
    expect(points).toHaveLength(3);
    expect(points[0][0]).toBeLessThan(points[1][0]);
    expect(points[1][0]).toBeLessThan(points[2][0]);
    // Larger signal is higher up, a smaller y in SVG.
    expect(points[0][1]).toBeLessThan(points[2][1]);
    expect(points[1][0] - points[0][0]).toBeCloseTo(points[2][0] - points[1][0], 1);
  });

  it("breaks the line at a missing sample", () => {
    const svg = renderSpectrumSvg({ ...base, ppmRange: [5, 1], traces: [trace("Spectrum", [1, 2, NaN, 4, 5])] });
    expect(paths(svg)[0].map((sub) => sub.length)).toEqual([2, 2]);
  });

  it("draws lines by layer and leaves out traces of another length", () => {
    const svg = renderSpectrumSvg({
      ...base,
      traces: [
        trace("Fit", [1, 1, 1, 1, 1], { colour: ["#ff0000", "#ff0000"], layer: 2 }),
        trace("Spectrum", [2, 2, 2, 2, 2], { colour: ["#00ff00", "#00ff00"], layer: 0 }),
        trace("Other grid", [1, 2, 3]),
      ],
    });
    expect(attrs(svg, "path", "stroke")).toEqual(["#00ff00", "#ff0000"]);
  });

  it("shows the legend for two or more lines, in legend order, with escaped labels", () => {
    const two = [trace("Fit <PHIVE>", [1, 1, 1, 1, 1]), trace("Spectrum", [2, 2, 2, 2, 2])];
    const svg = renderSpectrumSvg({ ...base, traces: two });
    const texts = [...svg.matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map((m) => m[1]);
    const fit = texts.indexOf("Fit &lt;PHIVE&gt;");
    expect(fit).toBeGreaterThanOrEqual(0);
    expect(fit).toBeLessThan(texts.indexOf("Spectrum"));
    expect(renderSpectrumSvg({ ...base, traces: two, showLegend: false })).not.toContain("Fit &lt;PHIVE&gt;");
    expect(renderSpectrumSvg({ ...base, traces: [two[1]] })).not.toContain(">Spectrum<");
  });

  it("draws reference lines inside the window only", () => {
    const svg = renderSpectrumSvg({
      ...base,
      refs: [
        { ppm: 3.03, label: "tCr" },
        { ppm: 4.7, label: "HDO" },
      ],
    });
    expect(svg).toContain(">tCr<");
    expect(svg).not.toContain(">HDO<");
  });

  it("draws the zero line only when zero is in the y range", () => {
    const zeroLines = (s: string) => s.match(/stroke-dasharray="4 3"/g)?.length ?? 0;
    expect(zeroLines(renderSpectrumSvg(base))).toBe(1);
    expect(zeroLines(renderSpectrumSvg({ ...base, yRange: [1, 10] }))).toBe(0);
    expect(zeroLines(renderSpectrumSvg({ ...base, showZeroLine: false }))).toBe(0);
  });

  it("titles by the given title, else by the voxel", () => {
    expect(renderSpectrumSvg({ ...base, voxel: { x: 1, y: 2, z: 3 } })).toContain(">voxel (1, 2, 3)<");
    expect(renderSpectrumSvg({ ...base, voxel: { x: 1, y: 2, z: 3 }, title: "NAA & Cr" })).toContain(">NAA &amp; Cr<");
  });

  it("uses the theme's background", () => {
    const bg = (s: string) => attrs(s, "rect", "fill")[0];
    expect(bg(renderSpectrumSvg({ ...base, theme: "light" }))).not.toBe(
      bg(renderSpectrumSvg({ ...base, theme: "dark" })),
    );
  });
});

describe("printablePage", () => {
  it("holds the plot, an escaped title and the print call", () => {
    const page = printablePage("<svg></svg>", "spectrum <x1>");
    expect(page).toContain("<body><svg></svg>");
    expect(page).toContain("<title>spectrum &lt;x1&gt;</title>");
    expect(page).toContain("window.print()");
    expect(page).toContain("</script>");
  });
});
