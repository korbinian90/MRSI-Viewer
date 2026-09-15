// @vitest-environment node
import { describe, it, expect } from "vitest";
import { chooseSpectralSource, loadLcmodelStudy } from "./lcmodelStudy";
import { writeMatFile } from "./matfileFixture";
import { ppmAxis, voxelSpectrum } from "./spectra";

/** Numbers as LCModel writes them: ten per line, wrapping. */
function block(values: number[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < values.length; i += 10) {
    out.push("  " + values.slice(i, i + 10).map((v) => v.toExponential(5)).join(" "));
  }
  return out;
}

const PPM_START = 4.2;
const PPM_STEP = 0.1;

interface CoordOptions {
  /** Bins in the uniform grid the axis is written on. */
  bins?: number;
  /** Inclusive bin range PPMGAP excised, which a real file's axis skips. */
  omit?: [number, number];
  /** Emit the trailing table of input changes (PPMST/PPMEND/HZPPPM/DELTAT). */
  footer?: boolean;
  /** Sample values, by position in the file. Constant `k` by default. */
  values?: (i: number) => number;
}

/** The ppm values a file carries: the uniform grid minus the excised bins,
 *  written to six decimals as LCModel does. */
function ppmValues(o: CoordOptions): number[] {
  const bins = o.bins ?? 4;
  const out: number[] = [];
  for (let k = 0; k < bins; k++) {
    if (o.omit && k >= o.omit[0] && k <= o.omit[1]) continue;
    out.push(Number((PPM_START - k * PPM_STEP).toFixed(6)));
  }
  return out;
}

/** A minimal but structurally faithful .coord whose curves identify the voxel:
 *  data = k, fit = 10k, background = 100k. */
function coordFile(name: string, k: number, o: CoordOptions = {}): File {
  const axis = ppmValues(o);
  const ny = axis.length;
  const bins = o.bins ?? 4;
  const value = o.values ?? (() => k);
  const lines = [
    " LCModel (Version 6.3-1R) Copyright: S.W. Provencher.",
    ` ${name}`,
    "   2 lines in following concentration table = NCONC+1",
    "    Conc.  %SD   /Cr    Metabolite",
    " 1.22E-05  85%   0.000 NAA",
    "   1 lines in following misc. output table",
    "  FWHM = 0.056 ppm    S/N =   3",
    ` ${ny} points on ppm-axis = NY`,
    ...block(axis),
    ` ${ny} phased data points follow`,
    ...block(axis.map((_, i) => value(i))),
    ` ${ny} points of the fit to the data follow`,
    ...block(axis.map((_, i) => 10 * value(i))),
    ` ${ny} background values follow`,
    ...block(axis.map((_, i) => 100 * value(i))),
    "   2 lines in following diagnostic table:",
    "   1 info      STARTV 13",
  ];
  if (o.footer) {
    lines.push(
      "   6 lines in following table of input changes:",
      ` PPMEND = ${Number((PPM_START - (bins - 1) * PPM_STEP).toFixed(6))}`,
      ` PPMST = ${PPM_START}`,
      " HZPPPM=1.000000e+02, DELTAT=1.000000e-03, NUNFIL",
      "   =840",
    );
  }
  lines.push("");
  return new File([lines.join("\n")], `${name}.coord`);
}

/** A Parameters.mat carrying just the Par.CSI fields the geometry comes from. */
function parametersFile(
  n: [number, number, number],
  fov: [number, number, number],
): File {
  const bytes = writeMatFile({
    Par: {
      CSI: {
        nFreqEnc: n[0],
        nPhasEnc: n[1],
        nPartEnc: n[2],
        FoV_Read: fov[0],
        FoV_Phase: fov[1],
        FoV_Partition: fov[2],
      },
    },
  });
  return new File([bytes], "Parameters.mat");
}

describe("loadLcmodelStudy", () => {
  it("reassembles the coords into Spectra / Fits / Baselines cubes", async () => {
    const load = await loadLcmodelStudy([
      coordFile("NoName_x07_y06_z02", 1),
      coordFile("NoName_x08_y07_z03", 2),
    ]);
    expect([...load.cubes.keys()]).toEqual(["Spectra", "Fits", "Baselines"]);
    expect(load.files).toBe(2);
    expect(load.voxels).toBe(2);
    expect(load.skipped).toEqual([]);
    // LCModel counts from 1, so the index grid runs 1..max on each axis.
    for (const cube of load.cubes.values()) {
      expect(cube.shape).toEqual([8, 7, 3, 4]);
    }
  });

  it("puts each voxel's curves at its own index, real-valued", async () => {
    const load = await loadLcmodelStudy([
      coordFile("NoName_x07_y06_z02", 1),
      coordFile("NoName_x08_y07_z03", 2),
    ]);
    const spectra = load.cubes.get("Spectra")!;
    const fits = load.cubes.get("Fits")!;
    const baselines = load.cubes.get("Baselines")!;

    const s = await voxelSpectrum(spectra, 6, 5, 1); // = x07_y06_z02
    expect(Array.from(s.real)).toEqual([1, 1, 1, 1]);
    expect(Array.from(s.imag)).toEqual([0, 0, 0, 0]);
    expect(Array.from((await voxelSpectrum(fits, 7, 6, 2)).real)).toEqual([20, 20, 20, 20]);
    expect(Array.from((await voxelSpectrum(baselines, 7, 6, 2)).real)).toEqual(
      [200, 200, 200, 200],
    );
    // A voxel LCModel did not fit reads as absent, not as a flat zero line
    // indistinguishable from a fitted voxel with no signal.
    expect(Array.from((await voxelSpectrum(spectra, 0, 0, 0)).real)).toEqual([
      NaN, NaN, NaN, NaN,
    ]);
  });

  it("reproduces the file's own ppm axis on every series", async () => {
    const load = await loadLcmodelStudy([
      coordFile("NoName_x07_y06_z02", 1, { bins: 12 }),
    ]);
    for (const cube of load.cubes.values()) {
      const ax = ppmAxis(cube);
      expect(ax.length).toBe(12);
      for (let k = 0; k < 12; k++) {
        expect(ax[k]).toBeCloseTo(PPM_START - k * PPM_STEP, 5);
      }
    }
  });

  it("places a gapped axis on the grid it came from, not on a line through its ends", async () => {
    // PPMGAP excises bins 8..12 of a 20-bin grid, so the file holds 15 values
    // that step uniformly except across the gap. Reading the step from the two
    // endpoints instead spreads them over the whole range and moves every peak
    // below the gap.
    const opts: CoordOptions = {
      bins: 20,
      omit: [8, 12],
      footer: true,
      values: (i) => i + 1,
    };
    const load = await loadLcmodelStudy([coordFile("NoName_x02_y03_z01", 1, opts)]);
    const spectra = load.cubes.get("Spectra")!;
    expect(spectra.shape[3]).toBe(20);

    const ax = ppmAxis(spectra);
    const s = await voxelSpectrum(spectra, 1, 2, 0);
    const written = ppmValues(opts);
    // Every sample reads back at the ppm the file gave it.
    for (let i = 0; i < written.length; i++) {
      const bin = ax.findIndex((p) => Math.abs(p - written[i]) < PPM_STEP / 4);
      expect(bin, `sample ${i} at ${written[i]} ppm`).toBeGreaterThanOrEqual(0);
      expect(s.real[bin]).toBe(i + 1);
    }
    // The first sample past the gap is the one an affine axis misplaces. It is
    // written at 2.9 ppm and belongs in bin 13; stitching the gap shut spreads
    // the 15 values over 4.2..2.3 and would draw it at 3.11 instead.
    expect(written[8]).toBeCloseTo(2.9, 6);
    expect(ax[13]).toBeCloseTo(2.9, 5);
    expect(s.real[13]).toBe(9);
  });

  it("reads the step past a gap that opens after the first value", async () => {
    const opts: CoordOptions = { bins: 20, omit: [1, 5], footer: true, values: (i) => i + 1 };
    const load = await loadLcmodelStudy([coordFile("NoName_x02_y03_z01", 1, opts)]);
    expect(load.skipped).toEqual([]);
    const s = await voxelSpectrum(load.cubes.get("Spectra")!, 1, 2, 0);
    expect(s.real[0]).toBe(1);
    expect(s.real[6]).toBe(2);
  });

  it("skips a voxel whose indices are not 1-based", async () => {
    const load = await loadLcmodelStudy([
      coordFile("NoName_x02_y03_z01", 1),
      coordFile("NoName_x00_y03_z01", 2),
    ]);
    expect(load.voxels).toBe(1);
    expect(load.skipped.length).toBe(1);
    expect(load.skipped[0]).toContain("not a 1-based index");
  });

  it("leaves the excised band empty instead of joining across it", async () => {
    const load = await loadLcmodelStudy([
      coordFile("NoName_x02_y03_z01", 1, { bins: 20, omit: [8, 12], footer: true }),
    ]);
    const s = await voxelSpectrum(load.cubes.get("Spectra")!, 1, 2, 0);
    for (let k = 8; k <= 12; k++) {
      expect(s.real[k], `excised bin ${k}`).toBeNaN();
      expect(s.imag[k], `excised bin ${k}`).toBeNaN();
    }
    expect(s.real[7]).toBe(1);
    expect(s.real[13]).toBe(1);
  });

  it("takes the real spectrometer frequency from HZPPPM", async () => {
    const load = await loadLcmodelStudy([
      coordFile("NoName_x02_y03_z01", 1, { bins: 20, footer: true }),
    ]);
    const cube = load.cubes.get("Spectra")!;
    expect(cube.spectrometerFrequencyMhz).toBe(100);
    // The width is the reconstructed range at that frequency: 20 bins x 0.1 ppm.
    expect(cube.spectralWidthHz).toBeCloseTo(200, 6);
  });

  it("skips an unplaceable or off-axis voxel and keeps the rest", async () => {
    const nameless = new File([await coordFile("NoName", 3).text()], "spectrum.coord");
    const load = await loadLcmodelStudy([
      coordFile("NoName_x07_y06_z02", 1),
      nameless,
      coordFile("NoName_x08_y07_z03", 2, { bins: 8 }),
    ]);
    expect(load.files).toBe(3);
    expect(load.voxels).toBe(1);
    expect(load.skipped).toEqual([
      "spectrum.coord: no _x_y_z voxel indices",
      "NoName_x08_y07_z03.coord: ppm axis differs from NoName_x07_y06_z02",
    ]);
  });

  it("skips a second file for the same voxel instead of overwriting it", async () => {
    const dup = new File([await coordFile("NoName_x07_y06_z02", 9).text()], "rerun.coord");
    const load = await loadLcmodelStudy([coordFile("NoName_x07_y06_z02", 1), dup]);
    expect(load.files).toBe(2);
    expect(load.voxels).toBe(1);
    expect(load.skipped).toEqual([
      "rerun.coord: voxel x7 y6 z2 already loaded from NoName_x07_y06_z02.coord",
    ]);
    // The first file stays and the second neither replaces nor blends into it.
    const s = await voxelSpectrum(load.cubes.get("Spectra")!, 6, 5, 1);
    expect(Array.from(s.real)).toEqual([1, 1, 1, 1]);
  });

  it("takes the grid and the voxel size from Parameters.mat", async () => {
    const load = await loadLcmodelStudy(
      [coordFile("NoName_x07_y06_z02", 1), coordFile("NoName_x08_y07_z03", 2)],
      parametersFile([16, 16, 5], [220, 220, 120]),
    );
    expect(load.geometry.dims).toEqual([16, 16, 5]);
    expect(load.geometry.voxelMm).toEqual([13.75, 13.75, 24]);
    expect(load.geometry.source).toBe("Parameters.mat");
    expect(load.notes).toEqual([]);
    for (const cube of load.cubes.values()) {
      expect(cube.shape).toEqual([16, 16, 5, 4]);
      // The affine carries those mm, so the crosshair reads real distances.
      expect(cube.voxelToRasMm![0]).toBeCloseTo(-13.75, 6);
      expect(cube.voxelToRasMm![10]).toBeCloseTo(24, 6);
    }
    // The voxel still lands on its own 1-based index inside the bigger grid.
    const s = await voxelSpectrum(load.cubes.get("Spectra")!, 6, 5, 1);
    expect(Array.from(s.real)).toEqual([1, 1, 1, 1]);
  });

  it("says the voxel size is unknown when no Parameters.mat is given", async () => {
    const load = await loadLcmodelStudy([coordFile("NoName_x07_y06_z02", 1)]);
    expect(load.geometry.voxelMm).toBeNull();
    expect(load.geometry.source).toBe("voxel indices");
    expect(load.notes).toEqual([
      "no Parameters.mat: grid taken from the voxel indices, voxel size unknown",
    ]);
  });

  it("falls back to the index grid when Parameters.mat contradicts the coords", async () => {
    const load = await loadLcmodelStudy(
      [coordFile("NoName_x07_y06_z02", 1)],
      parametersFile([4, 4, 2], [220, 220, 120]),
    );
    expect(load.geometry.voxelMm).toBeNull();
    expect(load.geometry.dims).toEqual([7, 6, 2]);
    expect(load.notes[0]).toMatch(/declares a 4x4x2 grid but a \.coord names voxel x7/);
  });

  it("keeps the voxels when Parameters.mat is unreadable", async () => {
    const load = await loadLcmodelStudy(
      [coordFile("NoName_x07_y06_z02", 1)],
      new File(["not a MAT-file"], "Parameters.mat"),
    );
    expect(load.voxels).toBe(1);
    expect(load.geometry.voxelMm).toBeNull();
    expect(load.notes[0]).toMatch(/Parameters\.mat: mat: too short/);
  });

  it("refuses a folder with no usable coord at all", async () => {
    const junk = new File(["not a coord file"], "NoName_x07_y06_z02.coord");
    await expect(loadLcmodelStudy([junk])).rejects.toThrow(/no usable \.coord files/);
  });
});

describe("chooseSpectralSource", () => {
  it("prefers the series cubes when any of them loaded", () => {
    expect(chooseSpectralSource(3, 0)).toBe("series");
    // A folder holding BOTH layouts: Part1's CoordFiles sit under the same
    // spectra/ directory a NIfTI bundle uses, so both are classified. Reaching
    // for the LCModel branch here is what discarded the real series.
    expect(chooseSpectralSource(3, 44)).toBe("series");
  });

  it("uses the LCModel fits only when no series loaded", () => {
    expect(chooseSpectralSource(0, 44)).toBe("lcmodel");
    expect(chooseSpectralSource(0, 0)).toBe("none");
  });
});
