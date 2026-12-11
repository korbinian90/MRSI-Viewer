import { describe, expect, it } from "vitest";
import { group, type ClassifiedFile } from "./classify";
import type { SpectraCube } from "./spectra";
import { seriesFilePaths } from "./sourcePaths";

const file = (path: string) => {
  const f = new File([], path.split("/").pop()!);
  Object.defineProperty(f, "webkitRelativePath", { value: path });
  return f;
};

const spectra = (files: File[]): ClassifiedFile[] =>
  files.map((f) => ({ file: f, category: "spectroscopy-dicom", arrayName: "Spectra" }) as ClassifiedFile);

const cube = (name: string, f: File, files?: File[]) => ({ name, file: f, files }) as unknown as SpectraCube;

describe("seriesFilePaths", () => {
  const a = file("study/Spectra/a.dcm");
  const b = file("study/Spectra/b.dcm");
  const study = { ...group([]), spectra: new Map([["Spectra", spectra([a, b])]]) };

  it("takes the cube's own study files", () => {
    expect(seriesFilePaths(study, "Spectra_ch2", cube("Spectra_ch2", b), null)).toEqual(["study/Spectra/b.dcm"]);
    expect(seriesFilePaths(study, "Spectra", cube("Spectra", a, [a, b]), null)).toEqual([
      "study/Spectra/a.dcm",
      "study/Spectra/b.dcm",
    ]);
  });

  it("takes the files a cube in memory records", () => {
    const mrs = file("study/Spectra.mrs.nii.gz");
    const memory = { ...cube("Spectra", new File([], "Spectra.f32")), sources: [mrs] };
    expect(seriesFilePaths(study, "Spectra", memory, null)).toEqual(["study/Spectra.mrs.nii.gz"]);
  });

  it("falls back to the files of the series, or of the series a channel belongs to", () => {
    const memory = new File([], "Spectra.f32");
    expect(seriesFilePaths(study, "Spectra", cube("Spectra", memory), null)).toHaveLength(2);
    expect(seriesFilePaths(study, "Spectra_ch1", undefined, null)).toHaveLength(2);
    expect(seriesFilePaths(study, "LCModel_fit", cube("LCModel_fit", memory), null)).toEqual([]);
  });

  it("keeps the files of the shown repetition folder", () => {
    const r1 = file("study/rep_1/Spectra.nii.gz");
    const r2 = file("study/rep_2/Spectra.nii.gz");
    const reps = { ...group([]), niftiMrs: new Map([["Spectra", spectra([r1, r2])]]) };
    expect(seriesFilePaths(reps, "Spectra", undefined, 2)).toEqual(["study/rep_2/Spectra.nii.gz"]);
  });
});
