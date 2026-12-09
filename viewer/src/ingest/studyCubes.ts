// A study's spectroscopy series loaded into cubes: every repetition of each
// series (DICOM, NIfTI through loadDmi, Part1 spectral maps), or the curves of
// a Part1 / LCModel folder reassembled into Spectra / Fits / Baselines.

import type { AnatomicalVolume } from "./anatomical";
import { B0_REFERENCE } from "./b0Reference";
import type { ClassifiedStudy } from "./classify";
import { loadDmi, readNiftiMrsHeader, type DmiSidecar } from "./dmi";
import { loadLcmodelStudy, type LcmodelStudyLoad } from "./lcmodelStudy";
import { loadSpecMap } from "./part1Layout";
import { onRepetitions, repetitionFolder, splitRepetitions, studyRepetitions } from "./repetitions";
import { loadSpectraCube, type SpectraCube } from "./spectra";
import { readJson, spectralMetaFields, spectralMetaFrom } from "./spectralMeta";

/** Every spectroscopy series of a scanner DICOM folder or a NIfTI bundle
 *  (schema Form A / Form B). A complex NIfTI cube (2H DMI) goes through
 *  loadDmi, which also yields a collapsed 3D base image; DICOM series go
 *  through loadSpectraCube. */
export async function loadSeriesCubes(g: ClassifiedStudy): Promise<{
  reps: Map<string, (SpectraCube | undefined)[]>;
  keys: (number | null)[];
  times: (number | null)[];
  warnings: string[];
  bases: (AnatomicalVolume | undefined)[];
}> {
  type Series = {
    name: string;
    cubes: SpectraCube[];
    keys: (number | null)[];
    times: (number | null)[];
    bases: (AnatomicalVolume | undefined)[];
  };
  const warnings: string[] = [];
  const grid = (c: SpectraCube) => `${c.shape}|${Array.from(c.voxelToRasMm ?? [], (v) => v.toFixed(3))}`;
  // Part1's spectral maps inflate to hundreds of MB each, so they load one at a time.
  let specMapTurn: Promise<unknown> = Promise.resolve();
  const results = await Promise.all(
    [...g.spectra.entries(), ...(g.b0Reference.length > 0 ? [[B0_REFERENCE, g.b0Reference] as const] : [])].map(
      async ([name, files]): Promise<Series | null> => {
        try {
          // Part1's spectral maps: a real and an imaginary file with the ppm axis in the header.
          const real = files.find((cf) => cf.specmapPart === "real");
          if (real) {
            const imag = files.find((cf) => cf.specmapPart === "imag")?.file ?? null;
            const turn = specMapTurn.then(() => loadSpecMap(real.file, imag, name, real.larmorHz ?? null));
            specMapTurn = turn.catch(() => undefined);
            return { name, cubes: [await turn], keys: [null], times: [null], bases: [] };
          }
          const split = await splitRepetitions(files.map((cf) => cf.file));
          const loads = await Promise.all(split.groups.map((group) => loadRepetition(g, name, group)));
          if (split.warning) warnings.push(`${name}: ${split.warning}`);
          const cubes = loads.map((l) => l.cube);
          // The time course reads every repetition at one voxel index.
          if (cubes.some((c) => grid(c) !== grid(cubes[0]))) {
            warnings.push(`${name}: the repetitions differ in grid; only the first is shown.`);
            return {
              name,
              cubes: [cubes[0]],
              keys: [split.keys[0]],
              times: [split.times[0]],
              bases: [loads[0].base],
            };
          }
          const bases = loads.map(({ base }, i) =>
            base && loads.length > 1 ? { ...base, name: `${base.name} #${split.keys[i]}` } : base,
          );
          return { name, cubes, keys: split.keys, times: split.times, bases };
        } catch (e: unknown) {
          console.warn(`spectra load failed for ${name}:`, e);
          return null;
        }
      },
    ),
  );
  const series = results.filter((r) => r !== null);
  const keys = studyRepetitions(series.map((s) => s.keys));
  const longest = series.reduce<Series | null>((a, s) => (!a || s.cubes.length > a.cubes.length ? s : a), null);
  const withBase = series.find((s) => s.bases.some((b) => b));
  return {
    reps: new Map(series.map((s) => [s.name, onRepetitions(keys, s.keys, s.cubes)])),
    keys,
    times: longest ? onRepetitions(keys, longest.keys, longest.times).map((t) => t ?? null) : [null],
    warnings,
    bases: withBase ? onRepetitions(keys, withBase.keys, withBase.bases) : [],
  };
}

/** One repetition of a spectra series: a NIfTI cube through loadDmi, which
 *  also yields a collapsed 3D base image, or DICOM through loadSpectraCube. */
export async function loadRepetition(
  g: ClassifiedStudy,
  sname: string,
  files: File[],
): Promise<{ cube: SpectraCube; base?: AnatomicalVolume }> {
  const first = files[0];
  if (first.name.endsWith(".nii") || first.name.endsWith(".nii.gz")) {
    // Prefer the NIfTI-MRS companion when the study ships one. It
    // carries the FID plus its own spectral axis, so the standard
    // transform gives the standard descending ppm axis and nothing
    // has to know how the producer oriented its spectrum. The sidecars
    // then only add what the companion lacks, and may be missing.
    const folder = repetitionFolder(first);
    const mrs = g.niftiMrs.get(sname)?.find((cf) => repetitionFolder(cf.file) === folder)?.file;
    const h = mrs ? await readNiftiMrsHeader(mrs) : null;
    let meta = await spectralMetaForSeries(g, sname, !h);
    let source = first;
    if (mrs && h) {
      source = mrs;
      meta = {
        ...meta,
        spectralWidthHz: 1e9 / h.dwelltimeNs,
        spectrometerFrequencyMhz: h.spectrometerFrequencyMhz,
        isTimeDomain: true,
        ppmIncreasesWithIndex: false,
        nucleus: h.nucleus ?? meta.nucleus,
      };
      console.info(`[spectra] ${sname}: using NIfTI-MRS companion`);
    }
    const { cube, baseImage, baseName } = await loadDmi(source, meta, sname);
    return { cube, base: { name: baseName, niftiFile: baseImage } };
  }
  return { cube: await loadSpectraCube(files, sname) };
}

/** A Part1 / LCModel folder (schema Form C) has one .coord per fitted voxel
 *  and no series files at all, so the curves are reassembled into the same
 *  Spectra / Fits / Baselines cubes the panel reads. Its grid comes from
 *  Parameters.mat; it ships no readable anatomical (MINC), hence the
 *  synthesized base image. */
export async function loadLcmodelCubes(
  g: ClassifiedStudy,
): Promise<{ cubes: Map<string, SpectraCube>; base: AnatomicalVolume; lcmodel: LcmodelStudyLoad }> {
  const lc = await loadLcmodelStudy(
    g.lcmodelCoords.map((cf) => cf.file),
    g.lcmodelParams?.file ?? null,
  );
  console.info("[lcmodel] loaded", {
    files: lc.files,
    voxels: lc.voxels,
    geometry: lc.geometry,
  });
  for (const line of lc.notes) console.warn(`[lcmodel] ${line}`);
  for (const line of lc.skipped) console.warn(`[lcmodel] skipped ${line}`);
  return { cubes: lc.cubes, base: { name: lc.baseName, niftiFile: lc.baseImage }, lcmodel: lc };
}

/** DMI spectral metadata from the study's JSON sidecar (reconstruct_dmi.jl's
 *  reco_deuterium.json, or result_summary-style keys), falling back to 2H
 *  defaults. NIfTI can't carry spectral width / Larmor frequency / reference,
 *  so the reconstruction writes them alongside. */
export async function spectralMetaForSeries(
  g: ClassifiedStudy,
  seriesName: string,
  needAxis = true,
): Promise<DmiSidecar> {
  const sidecar = g.gridSidecars.get(seriesName);
  const grid = sidecar ? await readJson(sidecar.file) : null;
  const meta = g.metaJson ? await readJson(g.metaJson.file) : null;
  return needAxis ? spectralMetaFrom(grid, meta, seriesName) : spectralMetaFields(grid, meta);
}
