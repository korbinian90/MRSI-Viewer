// The study files a shown series was read from, as paths a script can open.

import { recordSeries } from "./channels";
import type { ClassifiedStudy } from "./classify";
import { filesOfRepetition } from "./repetitions";
import type { SpectraCube } from "./spectra";

/** The paths of the files series `name` was read from, relative to the folder
 *  that holds the study folder: the files the cube records, or its own where they are study files,
 *  else those the study lists for the series, of repetition `rep` when they sit
 *  in `rep_<n>` folders. Empty for a series read from no file of its own. */
export function seriesFilePaths(
  study: ClassifiedStudy,
  name: string,
  cube: SpectraCube | undefined,
  rep: number | null,
): string[] {
  const inputs = [study.spectra, study.niftiMrs];
  const known = new Set(inputs.flatMap((m) => [...m.values()].flat().map((cf) => cf.file)));
  let files = cube?.sources ?? (cube ? (cube.files ?? [cube.file]).filter((f) => known.has(f)) : []);
  if (files.length === 0) {
    const record = recordSeries(name, inputs);
    files = filesOfRepetition(
      (study.spectra.get(record) ?? study.niftiMrs.get(record) ?? []).map((cf) => cf.file),
      rep,
    );
  }
  return files.map((f) => f.webkitRelativePath || f.name);
}
