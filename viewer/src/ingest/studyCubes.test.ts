import { describe, it, expect, vi } from "vitest";
import { B0_REFERENCE } from "./b0Reference";
import { assignRelativePath } from "./dropFiles";
import { coordFile } from "./lcmodelFixture";
import { makeComplexNifti } from "./niftiFixture";
import { voxelSpectrum } from "./spectra";
import { loadLcmodelCubes, loadSeriesCubes, spectralMetaForSeries } from "./studyCubes";
import { classified, testStudy } from "./studyFixture";

const json = (name: string, value: unknown) => new File([JSON.stringify(value)], name);
const GRID = { dwelltime_ns: 1e6 };
const META = { SpectrometerFrequency: [100], isTimeDomain: false };

/** A frequency-domain cube of 2 x 1 x 1 voxels and 4 points whose samples read `k`, at `path`. */
function cubeAt(path: string, k: number, X = 2): File {
  const f = makeComplexNifti(X, 1, 1, 4, () => [k, 0], undefined, path.split("/").pop());
  return assignRelativePath(f, path);
}

const sidecar = (name: string) => classified(json(`${name}.grid.json`, GRID), "grid-sidecar");
const metaJson = classified(json("meta.json", META), "meta-json");

describe("spectralMetaForSeries", () => {
  it("merges the series' grid sidecar with the study meta.json", async () => {
    const g = testStudy({ gridSidecars: new Map([["Spectra", sidecar("Spectra")]]), metaJson });
    const d = await spectralMetaForSeries(g, "Spectra");
    expect(d.spectralWidthHz).toBeCloseTo(1000);
    expect(d.spectrometerFrequencyMhz).toBeCloseTo(100);
    expect(d.isTimeDomain).toBe(false);
  });

  it("rejects a series whose axis nothing determines", async () => {
    await expect(spectralMetaForSeries(testStudy({ metaJson }), "Spectra")).rejects.toThrow(/no spectral axis/);
  });
});

describe("loadSeriesCubes", () => {
  it("loads each rep_<n> folder as one repetition, with its own base image", async () => {
    const g = testStudy({
      spectra: new Map([
        [
          "Spectra",
          [
            classified(cubeAt("run/rep_2/Spectra.nii", 2), "spectra-nifti"),
            classified(cubeAt("run/rep_1/Spectra.nii", 1), "spectra-nifti"),
          ],
        ],
      ]),
      gridSidecars: new Map([["Spectra", sidecar("Spectra")]]),
      metaJson,
    });
    const { reps, keys, times, warnings, bases } = await loadSeriesCubes(g);
    expect(keys).toEqual([1, 2]);
    expect(times).toEqual([null, null]);
    expect(warnings).toEqual([]);
    const cubes = reps.get("Spectra")!;
    expect(cubes).toHaveLength(2);
    expect((await voxelSpectrum(cubes[0]!, 0, 0, 0)).real[0]).toBeCloseTo(1);
    expect((await voxelSpectrum(cubes[1]!, 0, 0, 0)).real[0]).toBeCloseTo(2);
    expect(bases.map((b) => b?.name)).toEqual(["Spectra_signal #1", "Spectra_signal #2"]);
  });

  it("keeps only the first repetition when the repetitions differ in grid", async () => {
    const g = testStudy({
      spectra: new Map([
        [
          "Spectra",
          [
            classified(cubeAt("run/rep_1/Spectra.nii", 1), "spectra-nifti"),
            classified(cubeAt("run/rep_2/Spectra.nii", 2, 3), "spectra-nifti"),
          ],
        ],
      ]),
      gridSidecars: new Map([["Spectra", sidecar("Spectra")]]),
      metaJson,
    });
    const { reps, keys, warnings, bases } = await loadSeriesCubes(g);
    expect(keys).toEqual([1]);
    expect(reps.get("Spectra")).toHaveLength(1);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/^Spectra: /);
    expect(bases.map((b) => b?.name)).toEqual(["Spectra_signal"]);
  });

  it("leaves out a series that fails to load and keeps the others", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const g = testStudy({
      spectra: new Map([
        ["Spectra", [classified(cubeAt("run/Spectra.nii", 1), "spectra-nifti")]],
        ["Fits", [classified(cubeAt("run/Fits.nii", 1), "spectra-nifti")]],
      ]),
      gridSidecars: new Map([["Spectra", sidecar("Spectra")]]),
      metaJson,
    });
    const { reps, keys } = await loadSeriesCubes(g);
    warn.mockRestore();
    expect([...reps.keys()]).toEqual(["Spectra"]);
    expect(keys).toEqual([null]);
  });

  it("loads the B0Reference series alongside the spectra", async () => {
    const g = testStudy({
      spectra: new Map([["Spectra", [classified(cubeAt("run/Spectra.nii", 1), "spectra-nifti")]]]),
      b0Reference: [classified(cubeAt("run/B0Reference.nii", 5), "spectra-nifti")],
      gridSidecars: new Map([
        ["Spectra", sidecar("Spectra")],
        [B0_REFERENCE, sidecar(B0_REFERENCE)],
      ]),
      metaJson,
    });
    const { reps } = await loadSeriesCubes(g);
    expect([...reps.keys()]).toEqual(["Spectra", B0_REFERENCE]);
    expect((await voxelSpectrum(reps.get(B0_REFERENCE)![0]!, 0, 0, 0)).real[0]).toBeCloseTo(5);
  });

  it("gives no repetitions and no series for a study without spectra", async () => {
    const { reps, keys, times, bases } = await loadSeriesCubes(testStudy());
    expect(reps.size).toBe(0);
    expect(keys).toEqual([null]);
    expect(times).toEqual([null]);
    expect(bases).toEqual([]);
  });
});

describe("loadLcmodelCubes", () => {
  it("reassembles the .coord files into the panel's cubes and a base image", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const g = testStudy({
      lcmodelCoords: [
        classified(coordFile("NoName_x01_y01_z01", 1), "lcmodel-coord"),
        classified(coordFile("NoName_x02_y01_z01", 2), "lcmodel-coord"),
      ],
    });
    const { cubes, base, lcmodel } = await loadLcmodelCubes(g);
    info.mockRestore();
    expect([...cubes.keys()]).toEqual(["Spectra", "Fits", "Baselines"]);
    expect(lcmodel.voxels).toBe(2);
    expect(base.name).toBe(lcmodel.baseName);
    expect(base.niftiFile).toBe(lcmodel.baseImage);
  });
});
