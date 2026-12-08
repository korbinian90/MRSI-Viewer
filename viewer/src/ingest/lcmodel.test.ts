import { describe, it, expect } from "vitest";
import { coordQuality, parseCoord, parseVoxelName } from "./lcmodel";

interface Overrides {
  /** Emit only this many background values, leaving the block short. */
  backgroundCount?: number;
  /** Leave the background section out entirely. */
  dropBackground?: boolean;
  /** Replace the concentration rows with these; the header count follows. */
  concentrationRows?: string[];
  /** Append the trailing table of input changes, wrapped as LCModel wraps it. */
  footer?: boolean;
}

/** Numbers as LCModel writes them: ten per line, wrapping. */
function block(values: number[]): string[] {
  const lines: string[] = [];
  for (let i = 0; i < values.length; i += 10) {
    lines.push(
      "  " +
        values
          .slice(i, i + 10)
          .map((v) => v.toExponential(5).padStart(13))
          .join(" "),
    );
  }
  return lines;
}

function series(ny: number, f: (i: number) => number): number[] {
  return Array.from({ length: ny }, (_, i) => f(i));
}

/** A structurally faithful .coord with an arbitrary NY, ending in the
 *  diagnostic table that closes a real file. */
function makeCoord(ny: number, over: Overrides = {}, name = "NoName_x07_y07_z03"): string {
  const conc = over.concentrationRows ?? [" 1.22E-05  85%   0.000 Glc", "    0.000 999%   0.500 NAA"];
  const lines = [
    " LCModel (Version 6.3-1R) Copyright: S.W. Provencher.",
    ` ${name}`,
    `   ${conc.length + 1} lines in following concentration table = NCONC+1`,
    "    Conc.  %SD   /Cr    Metabolite",
    ...conc,
    "   2 lines in following misc. output table",
    "  FWHM = 0.056 ppm    S/N =   3",
    "  Data shift =-0.139 ppm",
    ` ${ny} points on ppm-axis = NY`,
    ...block(series(ny, (i) => 4.2 - i * 0.1)),
    " NY phased data points follow",
    ...block(series(ny, (i) => i + 1)),
    " NY points of the fit to the data follow",
    ...block(series(ny, (i) => -(i + 1))),
  ];
  if (!over.dropBackground) {
    lines.push(" NY background values follow");
    lines.push(...block(series(over.backgroundCount ?? ny, (i) => 0.001 * (i + 1))));
  }
  lines.push(
    " Glc      Conc. = 1.22E-05",
    ...block(series(ny, (i) => 10 * (i + 1))),
    "   2 lines in following diagnostic table:",
    "   1 info      STARTV 13",
    "   1 info      STARTV 24",
  );
  if (over.footer) {
    // LCModel hard-wraps this table, continuing a long value on the next line.
    lines.push(
      "  43 lines in following table of input changes:",
      " PPMGAP(2,1)=1.15                                                         ",
      " PPMGAP(1,1)=1.75                                                         ",
      " PPMEND = 0.2                                                             ",
      " PPMST = 4.2                                                              ",
      " HZPPPM=2.972218e+02, DELTAT=3.600000e-04, NUNFIL                         ",
      "   =840                                                                   ",
    );
  }
  return lines.join("\n");
}

describe("parseCoord", () => {
  it("parses a well-formed file", () => {
    const c = parseCoord(makeCoord(4));

    expect(c.voxelName).toBe("NoName_x07_y07_z03");
    expect(c.voxel).toEqual({ x: 7, y: 7, z: 3 });
    expect(c.ny).toBe(4);

    expect(c.ppm.length).toBe(4);
    expect(c.ppm[0]).toBeCloseTo(4.2, 6);
    expect(c.ppm[3]).toBeCloseTo(3.9, 6);
    expect(Array.from(c.data)).toEqual([1, 2, 3, 4]);
    expect(Array.from(c.fit)).toEqual([-1, -2, -3, -4]);
    expect(c.baseline[3]).toBeCloseTo(0.004, 9);

    expect(c.concentrations).toEqual([
      { name: "Glc", conc: 1.22e-5, sdPercent: 85, ratio: 0 },
      { name: "NAA", conc: 0, sdPercent: 999, ratio: 0.5 },
    ]);
    expect(c.misc).toEqual(["FWHM = 0.056 ppm    S/N =   3", "Data shift =-0.139 ppm"]);

    // The diagnostic table that follows must not be read as a curve.
    expect(c.metabolites.length).toBe(1);
    expect(c.metabolites[0].name).toBe("Glc");
    expect(c.metabolites[0].conc).toBe(1.22e-5);
    expect(Array.from(c.metabolites[0].values)).toEqual([10, 20, 30, 40]);
  });

  it("takes NY from the header instead of assuming a length", () => {
    // 12 wraps onto a second line, so this also covers reading by token count.
    const c = parseCoord(makeCoord(12));
    expect(c.ny).toBe(12);
    for (const a of [c.ppm, c.data, c.fit, c.baseline, c.metabolites[0].values]) {
      expect(a.length).toBe(12);
    }
    expect(c.data[11]).toBe(12);
    expect(c.metabolites[0].values[11]).toBe(120);
  });

  it("refuses a truncated block instead of plotting a short spectrum", () => {
    expect(() => parseCoord(makeCoord(4, { backgroundCount: 2 }))).toThrow(
      /background is truncated \(expected 4 values, found 2\)/,
    );
  });

  it("reads the control parameters out of the wrapped footer", () => {
    const c = parseCoord(makeCoord(4, { footer: true }));
    expect(c.footer).toEqual({
      spectrometerFrequencyMhz: 297.2218,
      acquisitionDwellS: 3.6e-4,
      ppmStart: 4.2,
      ppmEnd: 0.2,
    });
  });

  it("reports nothing when the file carries no footer", () => {
    expect(parseCoord(makeCoord(4)).footer).toEqual({
      spectrometerFrequencyMhz: null,
      acquisitionDwellS: null,
      ppmStart: null,
      ppmEnd: null,
    });
  });

  it("keeps the curves when a concentration row is malformed", () => {
    // LCModel writes ******** when a concentration overflows its field width
    // and drops the /Cr column when there is no creatine to divide by. Neither
    // says anything about the curves, so neither may cost the voxel its
    // spectrum.
    const c = parseCoord(
      makeCoord(4, {
        concentrationRows: [" ******** 85%   0.000 Glc", "    0.000 999% NAA", " nonsense"],
      }),
    );
    expect(Array.from(c.data)).toEqual([1, 2, 3, 4]);
    expect(c.metabolites[0].name).toBe("Glc");

    expect(c.concentrations[0].name).toBe("Glc");
    expect(c.concentrations[0].conc).toBeNaN();
    expect(c.concentrations[0].sdPercent).toBe(85);
    expect(c.concentrations[1]).toEqual({
      name: "NAA",
      conc: 0,
      sdPercent: 999,
      ratio: NaN,
    });
    expect(c.concentrationWarnings).toEqual(['unreadable concentration row "nonsense"']);
  });

  it("names the section a file is missing", () => {
    expect(() => parseCoord(makeCoord(4, { dropBackground: true }))).toThrow(
      /missing the "NY background values follow" section/,
    );
    expect(() => parseCoord("not a coord file\nat all\nreally\n")).toThrow(/missing the "concentration table" section/);
  });
});

describe("parseVoxelName", () => {
  it("reads the 1-based indices LCModel writes", () => {
    expect(parseVoxelName("NoName_x07_y07_z03")).toEqual({ x: 7, y: 7, z: 3 });
    expect(parseVoxelName("CoordFiles/NoName_x12_y03_z01.coord")).toEqual({
      x: 12,
      y: 3,
      z: 1,
    });
  });

  it("returns null for a name without indices", () => {
    expect(parseVoxelName("water_ref.coord")).toBeNull();
  });
});

describe("coordQuality", () => {
  it("reads FWHM in ppm and S/N from the misc table", () => {
    expect(coordQuality(["FWHM = 0.056 ppm    S/N =   3", "Data shift =-0.139 ppm"])).toEqual({
      fwhmPpm: 0.056,
      snr: 3,
    });
  });

  it("gives null for a value the table does not carry", () => {
    expect(coordQuality(["Data shift =-0.139 ppm"])).toEqual({ fwhmPpm: null, snr: null });
    expect(coordQuality(["FWHM = ***** ppm    S/N =  12"])).toEqual({ fwhmPpm: null, snr: 12 });
  });
});
