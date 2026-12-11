// The spectrum plot as a standalone Python script: the data on screen and the
// look of the SVG export, drawn with matplotlib. The look comes first, then a
// load_data() that returns the plotted data, which sits at the end of the script
// with the study files each line was read from. Only the points inside the ppm
// window are written.

import { drawOrder } from "./plotData";
import { PLOT_COLOURS, scaledDash, strokeOf } from "./plotStyle";
import type { SvgInput } from "./spectrumSvg";

/** Browser px to matplotlib points (72 pt per inch at 96 px per inch). */
const PT = 0.75;

/** A Python literal of a JS string. */
function pyString(s: string): string {
  return JSON.stringify(s);
}

/** A number as a Python literal that reads back the same; nan where not finite. */
function pyFloat(v: number): string {
  return Number.isFinite(v) ? String(v) : "nan";
}

/** A float32 sample as the shortest Python literal that reads back to the same float32. */
function pyFloat32(v: number): string {
  if (!Number.isFinite(v)) return "nan";
  for (let digits = 6; digits < 9; digits++) {
    const s = String(Number(v.toPrecision(digits)));
    if (Math.fround(Number(s)) === v) return s;
  }
  return String(Number(v.toPrecision(9)));
}

/** Float32 values as a wrapped Python list, ten per line. */
function pyList(values: ArrayLike<number>, indent: string): string {
  const rows: string[] = [];
  for (let i = 0; i < values.length; i += 10) {
    rows.push(Array.from({ length: Math.min(10, values.length - i) }, (_, k) => pyFloat32(values[i + k])).join(", "));
  }
  return rows.length ? `[\n${rows.map((r) => `${indent}    ${r},`).join("\n")}\n${indent}]` : "[]";
}

/** Where the plotted data came from, for the record next to it. */
export interface SpectrumProvenance {
  /** Per trace key: the study files, relative to the folder that holds the study folder. */
  files: Record<string, string[]>;
  /** Per trace key: how the line derives from its files, where reading them is not enough. */
  notes?: Record<string, string>;
  /** The part of the complex spectrum shown: the real part after the phase, or the magnitude. */
  part: "real" | "abs";
  /** Zero-order phase applied before taking the real part, degrees. */
  phaseDeg: number;
  /** The display B0 correction was on. */
  b0Display: boolean;
  /** The repetition shown, as the study numbers it; null for one. */
  repetition: number | null;
}

export interface PythonInput extends SvgInput {
  /** File name of the script; the PNG it writes takes the same stem. */
  filename: string;
  /** Viewer version, for the header. */
  version?: string;
  provenance?: SpectrumProvenance;
}

/** Labels made unique, so they can key the data and style dicts. */
function uniqueLabels(labels: string[]): string[] {
  const used = new Set<string>();
  return labels.map((l) => {
    let u = l;
    for (let n = 2; used.has(u); n++) u = `${l} (${n})`;
    used.add(u);
    return u;
  });
}

/** An own entry of a record keyed by trace key, so a key like "constructor" finds nothing inherited. */
const own = <T>(r: Record<string, T> | undefined, key: string): T | undefined =>
  r && Object.hasOwn(r, key) ? r[key] : undefined;

export function renderSpectrumPython(input: PythonInput): string {
  const width = input.width ?? 900;
  const height = input.height ?? 540;
  const theme = input.theme ?? "dark";
  const p = PLOT_COLOURS[theme];
  const fs = input.fontSize ?? 11;
  const lwMul = input.lineWidth ?? 1;
  const xLo = Math.min(input.ppmRange[0], input.ppmRange[1]);
  const xHi = Math.max(input.ppmRange[0], input.ppmRange[1]);
  const [yLo, yHi] = input.yRange[0] <= input.yRange[1] ? input.yRange : [input.yRange[1], input.yRange[0]];
  const prov = input.provenance;

  // The points in the window; -1 marks a gap, so lines break where the SVG breaks them.
  const n = input.ppm.length;
  const keep: number[] = [];
  for (let i = 0; i < n; i++) {
    const x = input.ppm[i];
    if (!(Number.isFinite(x) && x >= xLo && x <= xHi)) continue;
    if (keep.length && keep[keep.length - 1] !== i - 1) keep.push(-1);
    keep.push(i);
  }
  const pick = (a: ArrayLike<number>) => keep.map((i) => (i < 0 ? NaN : a[i]));
  const drawn = input.traces.filter((s) => s.data.length === n);
  const labels = uniqueLabels(drawn.map((s) => s.label));
  const layer = new Map(drawOrder(drawn).map((s, i) => [s, i + 2]));

  const styles = drawn.map((s, i) => {
    const w = s.width * lwMul;
    const dash = scaledDash(s, w);
    const dashes = dash ? `(${dash.map((v) => pyFloat32(v * PT)).join(", ")})` : "None";
    return `    ${pyString(labels[i])}: dict(color=${pyString(strokeOf(s, theme))}, linewidth=${pyFloat32(w * PT)}, dashes=${dashes}, zorder=${layer.get(s)}),`;
  });
  const sources = drawn.map((s, i) => {
    const files = own(prov?.files, s.key) ?? [];
    const note = own(prov?.notes, s.key);
    return [
      `    ${pyString(labels[i])}: dict(`,
      `        files=[${files.map(pyString).join(", ")}],${files.length ? "" : "  # none recorded"}`,
      `        scale=${pyFloat(s.scale ?? 1)},`,
      ...(note ? [`        note=${pyString(note)},`] : []),
      "    ),",
    ].join("\n");
  });
  const lines = drawn.map((s, i) => `    ${pyString(labels[i])}: np.array(${pyList(pick(s.data), "    ")}),`);

  const refs = (input.refs ?? []).filter((r) => r.ppm >= xLo && r.ppm <= xHi);
  const titleText = input.title?.trim()
    ? input.title
    : input.voxel
      ? `voxel (${input.voxel.x}, ${input.voxel.y}, ${input.voxel.z})`
      : "";
  const stem = input.filename.replace(/\.py$/, "");
  const voxel = input.voxel ? `(${input.voxel.x}, ${input.voxel.y}, ${input.voxel.z})` : "None";

  return `#!/usr/bin/env python3
"""${stem}: a spectrum exported from VoxelSpectrum${input.version ? ` ${input.version}` : ""}.

Needs numpy and matplotlib. \`python ${stem}.py\` shows the plot;
\`python ${stem}.py out.png\` (or .svg, .pdf) writes it instead.

The look of the plot comes first. load_data() returns what is plotted: the
data as the viewer showed it, written at the end of this script with the study
files each line was read from. Replace its body to plot from those files.
"""
import sys
from pathlib import Path

import matplotlib
import numpy as np

if len(sys.argv) > 1:
    matplotlib.use("Agg")
import matplotlib.pyplot as plt

nan = float("nan")

# Look ------------------------------------------------------------------------

TITLE = ${pyString(titleText)}
PPM_RANGE = (${pyFloat(xHi)}, ${pyFloat(xLo)})  # high to low, as MRS plots run
Y_RANGE = (${pyFloat(yLo)}, ${pyFloat(yHi)})
FIGSIZE = (${pyFloat32(width / 96)}, ${pyFloat32(height / 96)})  # inches
FONT_SIZE = ${pyFloat32(fs * PT)}
SHOW_LEGEND = ${input.showLegend !== false && drawn.length > 1 ? "True" : "False"}
SHOW_ZERO_LINE = ${input.showZeroLine !== false ? "True" : "False"}
REFS = [${refs.map((r) => `(${pyFloat32(r.ppm)}, ${pyString(r.label)})`).join(", ")}]
COLOURS = dict(bg=${pyString(p.bg)}, axis=${pyString(p.axis)}, grid=${pyString(p.grid)}, text=${pyString(p.text)}, zero=${pyString(p.zero)}, ref=${pyString(p.ref)}, ref_label=${pyString(p.refLabel)})
# Per line label; zorder is the drawing order. A label not listed is drawn in matplotlib's colours.
LINE_STYLES = {
${styles.join("\n")}
}

# Data ------------------------------------------------------------------------

# The folder that holds the study folder: the paths in SOURCES are relative to it.
STUDY_ROOT = Path(__file__).resolve().parent


def load_data():
    """The ppm axis and the lines on it, a dict of arrays by label in legend order.

    nan breaks a line. This returns the data as the viewer showed it (see the
    end of the script); to plot from the study, read SOURCES here instead.
    """
    return PPM, LINES


# Plot ------------------------------------------------------------------------


def plot(ppm, lines):
    plt.rcParams["lines.scale_dashes"] = False
    plt.rcParams["text.parse_math"] = False  # labels are plain text: "$" is a dollar sign
    fig, ax = plt.subplots(figsize=FIGSIZE, dpi=96)
    fig.patch.set_facecolor(COLOURS["bg"])
    ax.set_facecolor(COLOURS["bg"])
    handles = []
    for i, (label, y) in enumerate(lines.items()):
        style = LINE_STYLES.get(label, {})
        line, = ax.plot(ppm, np.asarray(y), color=style.get("color"), linewidth=style.get("linewidth", 1.0),
                        zorder=style.get("zorder", len(lines) + 2 + i), label=label)
        if style.get("dashes"):
            line.set_dashes(style["dashes"])
        handles.append(line)
    ax.set_xlim(*PPM_RANGE)
    ax.set_ylim(*Y_RANGE)
    ax.grid(True, color=COLOURS["grid"], linewidth=0.4)
    ax.set_axisbelow(True)
    if SHOW_ZERO_LINE and Y_RANGE[0] <= 0 <= Y_RANGE[1]:
        ax.axhline(0, color=COLOURS["zero"], linewidth=0.75, dashes=(3, 2.25), zorder=1)
    for i, (x, label) in enumerate(REFS):
        ax.axvline(x, color=COLOURS["ref"], linewidth=0.5, dashes=(1.5, 1.5), zorder=1)
        ax.annotate(label, (x, 1), xycoords=("data", "axes fraction"), xytext=(2, -FONT_SIZE * (1.2 + 1.3 * (i % 2))),
                    textcoords="offset points", color=COLOURS["ref_label"], fontsize=FONT_SIZE * 0.9)
    for spine in ax.spines.values():
        spine.set_color(COLOURS["axis"])
    ax.tick_params(colors=COLOURS["text"], labelsize=FONT_SIZE)
    ax.set_xlabel("Chemical shift (ppm)", color=COLOURS["text"], fontsize=FONT_SIZE + 0.75)
    ax.set_ylabel("Signal (a.u.)", color=COLOURS["text"], fontsize=FONT_SIZE + 0.75)
    if TITLE:
        ax.set_title(TITLE, loc="left", color=COLOURS["text"], fontsize=FONT_SIZE + 1.5, fontweight="semibold")
    if SHOW_LEGEND:
        legend = ax.legend(handles, list(lines), loc="upper right", fontsize=FONT_SIZE,
                           facecolor=COLOURS["bg"], edgecolor=COLOURS["axis"])
        legend.set_zorder(2 * len(lines) + 2)
        for text in legend.get_texts():
            text.set_color(COLOURS["text"])
    fig.tight_layout()
    return fig


def main():
    fig = plot(*load_data())
    if len(sys.argv) > 1:
        fig.savefig(sys.argv[1], facecolor=fig.get_facecolor())
    else:
        plt.show()


# Data as the viewer showed it ------------------------------------------------

# Each line is its series at VOXEL (the spectra voxel; None for a region mean)
# of REPETITION: phased by PHASE_DEG (zero order) and its real part taken, or
# its magnitude for PART "abs", then times its scale. B0_DISPLAY: spectra the
# pipeline did not B0-correct were shifted by the study's B0 map.
VOXEL = ${voxel}
REPETITION = ${prov?.repetition ?? "None"}
PART = ${pyString(prov?.part ?? "real")}
PHASE_DEG = ${pyFloat(prov?.phaseDeg ?? 0)}
B0_DISPLAY = ${prov?.b0Display ? "True" : "False"}
SOURCES = {
${sources.join("\n")}
}

PPM = np.array(${pyList(pick(input.ppm), "")})

LINES = {
${lines.join("\n")}
}

if __name__ == "__main__":
    main()
`;
}
