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

/** The numbers of the first list after `key`, Python's `nan` as NaN; throws on
 *  anything Python would not read as a number. */
function list(src: string, key: string): number[] {
  const open = src.indexOf("[", src.indexOf(key));
  return src
    .slice(open + 1, src.indexOf("]", open))
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean)
    .map((v) => {
      if (v === "nan") return NaN;
      if (!/^-?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(v)) throw new Error(`not a Python number: ${v}`);
      return Number(v);
    });
}

/** The entries of the `traces` list, in the order written. */
function traceBlocks(py: string): string[] {
  return py.split(/\bdict\(\s*\n/).slice(1);
}

/** The value of keyword argument `name` in a trace entry, as written. */
function arg(block: string, name: string): string | undefined {
  return block.match(new RegExp(`^\\s*${name}=(.*?),?$`, "m"))?.[1];
}

describe("renderSpectrumPython", () => {
  it("writes only the points inside the ppm window, and nan for gaps", () => {
    const py = renderSpectrumPython({ ...base, traces: [trace("s", "Spectrum", [9, 8, NaN, 6, 5])] });
    expect(list(py, "ppm = np.array(")).toEqual([4, 3, 2]);
    expect(list(traceBlocks(py)[0], "y=")).toEqual([8, NaN, 6]);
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
    expect(list(py, "ppm = np.array(")).toEqual([4, NaN, 2]);
    const y = list(traceBlocks(py)[0], "y=");
    expect(y.slice(1)).toEqual([NaN, 9]);
    expect(Math.fround(y[0])).toBe(v);
    expect(py).toContain("Y_RANGE = (1, 1.00000001)");
  });

  it("keeps legend order, draws by layer and scales dashes to points", () => {
    const py = renderSpectrumPython({
      ...base,
      theme: "light",
      traces: [trace("a", 'Fit "PHIVE"', [1, 1, 1, 1, 1], 2, [4, 2]), trace("b", "Spectrum", [2, 2, 2, 2, 2], 0)],
    });
    const [fit, spectrum] = traceBlocks(py);
    expect(arg(fit, "label")).toBe('"Fit \\"PHIVE\\""');
    expect(arg(fit, "color")).toBe('"#eeeeee"');
    expect(Number(arg(fit, "linewidth"))).toBe(1.125);
    expect(arg(fit, "dashes")).toBe("(4.5, 2.25)");
    expect(Number(arg(fit, "zorder"))).toBe(3);
    expect(arg(spectrum, "label")).toBe('"Spectrum"');
    expect(arg(spectrum, "dashes")).toBe("None");
    expect(Number(arg(spectrum, "zorder"))).toBe(2);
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
    expect(py).toContain("VoxelSpectrum");
  });
});
