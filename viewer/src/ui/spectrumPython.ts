// The spectrum plot as a standalone Python script: the data on screen and the
// look of the SVG export, drawn with matplotlib. Only the points inside the
// ppm window are written.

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

export interface PythonInput extends SvgInput {
  /** File name of the script; the PNG it writes takes the same stem. */
  filename: string;
  /** Viewer version, for the header. */
  version?: string;
}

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
  const layer = new Map(drawOrder(drawn).map((s, i) => [s, i + 2]));

  const traces = drawn.map((s) => {
    const w = s.width * lwMul;
    const dash = scaledDash(s, w);
    return [
      "    dict(",
      `        label=${pyString(s.label)},`,
      `        color=${pyString(strokeOf(s, theme))},`,
      `        linewidth=${pyFloat32(w * PT)},`,
      `        dashes=${dash ? `(${dash.map((v) => pyFloat32(v * PT)).join(", ")})` : "None"},`,
      `        zorder=${layer.get(s)},`,
      `        y=${pyList(pick(s.data), "        ")},`,
      "    ),",
    ].join("\n");
  });

  const refs = (input.refs ?? []).filter((r) => r.ppm >= xLo && r.ppm <= xHi);
  const titleText = input.title?.trim()
    ? input.title
    : input.voxel
      ? `voxel (${input.voxel.x}, ${input.voxel.y}, ${input.voxel.z})`
      : "";
  const stem = input.filename.replace(/\.py$/, "");

  return `#!/usr/bin/env python3
"""${stem}: a spectrum exported from VoxelSpectrum${input.version ? ` ${input.version}` : ""}.

Needs numpy and matplotlib. \`python ${stem}.py\` shows the plot;
\`python ${stem}.py out.png\` (or .svg, .pdf) writes it instead.
"""
import sys

import matplotlib
import numpy as np

if len(sys.argv) > 1:
    matplotlib.use("Agg")
import matplotlib.pyplot as plt

nan = float("nan")

TITLE = ${pyString(titleText)}
PPM_RANGE = (${pyFloat(xHi)}, ${pyFloat(xLo)})  # high to low, as MRS plots run
Y_RANGE = (${pyFloat(yLo)}, ${pyFloat(yHi)})
SHOW_LEGEND = ${input.showLegend !== false && drawn.length > 1 ? "True" : "False"}
SHOW_ZERO_LINE = ${input.showZeroLine !== false ? "True" : "False"}
REFS = [${refs.map((r) => `(${pyFloat32(r.ppm)}, ${pyString(r.label)})`).join(", ")}]
COLOURS = dict(bg=${pyString(p.bg)}, axis=${pyString(p.axis)}, grid=${pyString(p.grid)}, text=${pyString(p.text)}, zero=${pyString(p.zero)}, ref=${pyString(p.ref)}, ref_label=${pyString(p.refLabel)})
FONT_SIZE = ${pyFloat32(fs * PT)}

ppm = np.array(${pyList(pick(input.ppm), "")})

# In legend order; zorder is the drawing order.
traces = [
${traces.join("\n")}
]

plt.rcParams["lines.scale_dashes"] = False
plt.rcParams["text.parse_math"] = False  # labels are plain text: "$" is a dollar sign
fig, ax = plt.subplots(figsize=(${pyFloat32(width / 96)}, ${pyFloat32(height / 96)}), dpi=96)
fig.patch.set_facecolor(COLOURS["bg"])
ax.set_facecolor(COLOURS["bg"])
lines = []
for t in traces:
    line, = ax.plot(ppm, np.array(t["y"]), color=t["color"], linewidth=t["linewidth"],
                    zorder=t["zorder"], label=t["label"])
    if t["dashes"]:
        line.set_dashes(t["dashes"])
    lines.append(line)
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
    legend = ax.legend(lines, [t["label"] for t in traces], loc="upper right", fontsize=FONT_SIZE, facecolor=COLOURS["bg"], edgecolor=COLOURS["axis"])
    legend.set_zorder(len(traces) + 2)
    for text in legend.get_texts():
        text.set_color(COLOURS["text"])
fig.tight_layout()

if len(sys.argv) > 1:
    fig.savefig(sys.argv[1], facecolor=fig.get_facecolor())
else:
    plt.show()
`;
}
