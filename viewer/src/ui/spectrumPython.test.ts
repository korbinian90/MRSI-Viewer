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

/** The keyword arguments of a line's entry in LINE_STYLES, as written. */
function style(py: string, label: string): Record<string, string> {
  const line = py.split("\n").find((l) => l.startsWith(`    ${JSON.stringify(label)}: dict(color=`))!;
  const args = line.slice(line.indexOf("dict(") + 5, line.lastIndexOf(")"));
  return Object.fromEntries([...args.matchAll(/(\w+)=(\([^)]*\)|"[^"]*"|[^,]+)/g)].map((m) => [m[1], m[2]]));
}

describe("renderSpectrumPython", () => {
  it("writes only the points inside the ppm window, and nan for gaps", () => {
    const py = renderSpectrumPython({ ...base, traces: [trace("s", "Spectrum", [9, 8, NaN, 6, 5])] });
    expect(list(py, "PPM = np.array(")).toEqual([4, 3, 2]);
    expect(list(py, '"Spectrum": np.array(')).toEqual([8, NaN, 6]);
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
    expect(list(py, "PPM = np.array(")).toEqual([4, NaN, 2]);
    const y = list(py, '"Spectrum": np.array(');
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
    const fit = style(py, 'Fit "PHIVE"');
    const spectrum = style(py, "Spectrum");
    expect(fit.color).toBe('"#eeeeee"');
    expect(Number(fit.linewidth)).toBe(1.125);
    expect(fit.dashes).toBe("(4.5, 2.25)");
    expect(Number(fit.zorder)).toBe(3);
    expect(spectrum.dashes).toBe("None");
    expect(Number(spectrum.zorder)).toBe(2);
    // The data keeps legend order.
    expect(py.indexOf('"Fit \\"PHIVE\\"": np.array(')).toBeLessThan(py.indexOf('"Spectrum": np.array('));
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

  it("keeps the data apart from the look, with the files each line was read from", () => {
    const py = renderSpectrumPython({
      ...base,
      voxel: { x: 1, y: 2, z: 3 },
      traces: [
        { ...trace("Spectra", "Spectrum", [1, 2, 3, 4, 5]), scale: 2.5 },
        trace("residual:Fit", "Residual", [1, 1, 1, 1, 1], 2),
        trace("Spectra_b", "Spectrum", [5, 4, 3, 2, 1]),
        trace("Spectra_c", "Spectrum (2)", [5, 4, 3, 2, 1]),
        trace("constructor", "Other", [1, 1, 1, 1, 1]),
      ],
      provenance: {
        files: { Spectra: ["study/Spectra/a.dcm", "study/Spectra/b.dcm"] },
        notes: { "residual:Fit": "the fit subtracted" },
        part: "real",
        phaseDeg: 90,
        b0Display: true,
        repetition: 2,
      },
    });
    expect(py.indexOf("LINE_STYLES = {")).toBeLessThan(py.indexOf("def load_data():"));
    expect(py.indexOf("def load_data():")).toBeLessThan(py.indexOf("LINES = {"));
    expect(py).toContain('files=["study/Spectra/a.dcm", "study/Spectra/b.dcm"],');
    expect(py).toContain("scale=2.5,");
    expect(py).toContain("files=[],  # none recorded");
    expect(py).toContain('note="the fit subtracted",');
    expect(py).toContain("VOXEL = (1, 2, 3)");
    expect(py).toContain("REPETITION = 2");
    expect(py).toContain('PART = "real"');
    expect(py).toContain("B0_DISPLAY = True");
    expect(py).toContain("PHASE_DEG = 90");
    // A repeated label gets a number, so the dicts keep every line.
    expect(list(py, '"Spectrum (2)": np.array(')).toEqual([4, 3, 2]);
    expect(style(py, "Spectrum (2)").zorder).toBeDefined();
    expect(py).toContain('"Spectrum (2) (2)": np.array(');
    // A trace key that names an inherited property records nothing.
    expect(py).not.toContain("undefined");
  });
});
