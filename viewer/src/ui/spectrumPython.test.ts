import { describe, expect, it } from "vitest";
import type { PlotTrace } from "./plotData";
import { renderSpectrumPython } from "./spectrumPython";

const trace = (key: string, label: string, data: number[], layer = 0, dash: number[] | null = null): PlotTrace => ({
  key,
  label,
  data: Float32Array.from(data),
  colour: ["#111111", "#eeeeee"],
  dash,
  width: 1.5,
  layer,
});

const base = {
  ppm: Float32Array.from([5, 4, 3, 2, 1]),
  ppmRange: [4, 2] as [number, number],
  yRange: [-1, 10] as [number, number],
  filename: "spectrum_x1_y2_z3.py",
};

describe("renderSpectrumPython", () => {
  it("writes only the points inside the ppm window, and nan for gaps", () => {
    const py = renderSpectrumPython({ ...base, traces: [trace("s", "Spectrum", [9, 8, NaN, 6, 5])] });
    expect(py).toMatch(/ppm = np\.array\(\[\n    4, 3, 2,\n\]\)/);
    expect(py).toContain("y=[\n            8, nan, 6,\n        ],");
    expect(py).toContain("PPM_RANGE = (4, 2)");
    expect(py).toContain("Y_RANGE = (-1, 10)");
  });

  it("writes values that read back to the same float32, and breaks lines at a missing ppm", () => {
    const v = Math.fround(10.00001049041748);
    const py = renderSpectrumPython({
      ...base,
      ppm: Float32Array.from([4, NaN, 2]),
      yRange: [1, 1.00000001],
      traces: [trace("s", "Spectrum", [v, 0, 9])],
    });
    expect(py).toMatch(/ppm = np\.array\(\[\n    4, nan, 2,\n\]\)/);
    const y = py.match(/y=\[\n {12}([^,]+), nan, 9,/)![1];
    expect(Math.fround(Number(y))).toBe(v);
    expect(py).toContain("Y_RANGE = (1, 1.00000001)");
  });

  it("keeps legend order, draws by layer and scales dashes to points", () => {
    const py = renderSpectrumPython({
      ...base,
      theme: "light",
      traces: [trace("a", 'Fit "PHIVE"', [1, 1, 1, 1, 1], 2, [4, 2]), trace("b", "Spectrum", [2, 2, 2, 2, 2], 0)],
    });
    expect(py.indexOf('label="Fit \\"PHIVE\\""')).toBeLessThan(py.indexOf('label="Spectrum"'));
    expect(py).toMatch(
      /label="Fit \\"PHIVE\\"",\n {8}color="#eeeeee",\n {8}linewidth=1\.125,\n {8}dashes=\(4\.5, 2\.25\),\n {8}zorder=3,/,
    );
    expect(py).toMatch(/label="Spectrum",[\s\S]*?dashes=None,\n {8}zorder=2,/);
    expect(py).toContain("SHOW_LEGEND = True");
  });

  it("titles by voxel, lists the references in the window and drops the legend for one line", () => {
    const py = renderSpectrumPython({
      ...base,
      voxel: { x: 1, y: 2, z: 3 },
      refs: [
        { ppm: 3.03, label: "tCr" },
        { ppm: 4.7, label: "HDO" },
      ],
      traces: [trace("s", "Spectrum", [1, 2, 3, 4, 5])],
    });
    expect(py).toContain('TITLE = "voxel (1, 2, 3)"');
    expect(py).toContain('REFS = [(3.03, "tCr")]');
    expect(py).toContain("SHOW_LEGEND = False");
    expect(py).toContain("python spectrum_x1_y2_z3.py out.png");
    expect(py).toContain("spectrum_x1_y2_z3: a spectrum exported from VoxelSpectrum.");
  });
});
