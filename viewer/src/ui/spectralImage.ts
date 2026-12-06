// The image the map side shows from the spectra: a series read at a window of
// spectral points, or the area of a ppm band, each with its overlay label.

import type { FieldMap } from "../ingest/b0Display";
import { voxelOffsetsPpm } from "../ingest/b0Display";
import { buildBandMap, type PpmBand } from "../ingest/bandMap";
import type { GridGeometry, SpectraCube } from "../ingest/spectra";
import { rotatedProjection } from "../ingest/spectralMath";
import {
  buildSpectralVolume,
  defaultSpectralPpm,
  framesInPpmRange,
  frameWindow,
  ppmToFrame,
  spectralVolumeBytes,
  type FrameRange,
  type SpectralComponent,
  type SpectralVolume,
} from "../ingest/spectralVolume";
import { fmtBand } from "./format";
import type { VoxelTrace } from "./plotScale";

/** Largest frame volume the spectral-point view holds. NiiVue keeps its own
 *  copy of the file's data, so the page holds about twice this. */
export const SPECTRAL_VOLUME_BUDGET = 512 * 1024 ** 2;

/** What a read of the whole cube reports, and how it learns it is no longer wanted. */
export interface CubeRead {
  /** Fraction of the cube read so far. */
  onProgress: (fraction: number) => void;
  /** Checked between slabs; true abandons the read. */
  cancelled: () => boolean;
}

const componentLabel = (component: SpectralComponent, phase: number) =>
  component === "abs" ? "magnitude" : `real, ${Math.round((phase * 180) / Math.PI)} deg`;

/** The ppm a series is first shown at: its strongest point at the picked voxel
 *  within the plotted range, as defaultSpectralPpm chooses it. */
export function startPpm(
  cube: SpectraCube,
  traces: VoxelTrace[],
  ppm: Float32Array | null,
  shown: [number, number] | undefined,
): number {
  const t = traces.find((v) => v.item.kind !== "residual" && v.item.cube === cube.name);
  const mag = t ? rotatedProjection(t.re, t.im, "abs", 0) : null;
  return defaultSpectralPpm(cube, ppm, mag, shown);
}

/** The frames to read around `at`: all of them when the budget holds them,
 *  else those of the plotted range `shown`, else as many as fit around `at`. */
export function pointFrames(
  cube: SpectraCube,
  at: number,
  shown: [number, number] | undefined,
  budget = SPECTRAL_VOLUME_BUDGET,
): FrameRange {
  const maxFrames = Math.floor(budget / spectralVolumeBytes(cube, 1));
  return frameWindow(cube.shape[3], maxFrames, shown ? framesInPpmRange(cube, shown) : null, ppmToFrame(cube, at));
}

/** The cube read at `frames` as a volume, and its overlay label. */
export async function readPointImage(
  cube: SpectraCube,
  o: {
    affine: Float64Array;
    frames: FrameRange;
    component: SpectralComponent;
    phase: number;
    mask: Uint8Array | undefined;
  } & CubeRead,
): Promise<{ volume: SpectralVolume; label: string }> {
  const volume = await buildSpectralVolume(cube, {
    affine: o.affine,
    frames: o.frames,
    component: o.component,
    phase: o.phase,
    onProgress: o.onProgress,
    cancelled: o.cancelled,
    mask: o.mask,
  });
  return { volume, label: `${cube.name} (${componentLabel(o.component, o.phase)}${o.mask ? ", masked" : ""})` };
}

/**
 * Where a band is read in each voxel of `cube` while the display B0 correction
 * is on: shifted by `field` in a series not B0-corrected yet (`corrected` false),
 * else where it is; notes say which.
 */
export function bandShift(
  cube: SpectraCube,
  corrected: boolean | null,
  geometry: GridGeometry | null,
  field: FieldMap,
): { offsetPpm?: Float32Array; notes: string[] } {
  if (corrected !== false) {
    return {
      notes: [
        corrected
          ? `${cube.name} is B0-corrected already, so the band stays where it is.`
          : `Whether ${cube.name} is B0-corrected is not recorded, so the band stays where it is.`,
      ],
    };
  }
  const offsets = voxelOffsetsPpm(cube, geometry, field);
  if (!offsets) {
    return { notes: [`${cube.name} has no geometry to place ${field.name} with, so the band stays where it is.`] };
  }
  const notes = [`The band follows ${field.name} per voxel.`];
  if (offsets.missing > 0) notes.push(`${offsets.missing} voxels without a value there keep the band where it is.`);
  return { offsetPpm: offsets.offset, notes };
}

/** The band area of every voxel as an image, its overlay label, and what the
 *  shift notes and the read say about it. */
export async function readBandImage(
  cube: SpectraCube,
  o: {
    affine: Float64Array;
    band: PpmBand;
    component: SpectralComponent;
    phase: number;
    baseline: boolean;
    log: boolean;
    mask: Uint8Array | undefined;
    shift: { offsetPpm?: Float32Array; notes: string[] };
  } & CubeRead,
): Promise<{ file: File; label: string; note: string | null }> {
  const map = await buildBandMap(cube, {
    affine: o.affine,
    band: o.band,
    component: o.component,
    phase: o.phase,
    baseline: o.baseline,
    offsetPpm: o.shift.offsetPpm,
    log: o.log,
    mask: o.mask,
    onProgress: o.onProgress,
    cancelled: o.cancelled,
  });
  const notes = [...o.shift.notes];
  if (map.offAxis > 0) notes.push(`${map.offAxis} voxels whose band lies off the spectral axis read empty.`);
  const extras = [
    componentLabel(o.component, o.phase),
    o.baseline ? "baseline removed" : "",
    o.log ? "log10" : "",
    o.mask ? "masked" : "",
  ];
  return {
    file: map.file,
    label: `${cube.name} ${fmtBand(o.band)} area (${extras.filter(Boolean).join(", ")})`,
    note: notes.length ? notes.join(" ") : null,
  };
}
