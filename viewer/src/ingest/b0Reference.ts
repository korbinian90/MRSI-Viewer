// What the B0Reference series of an ICE export gives: the field map the
// pipeline computes, and, like the spectra, an image for an export without any.
//
// B0Reference holds per voxel the autocorrelation R[d] of the reference scan,
// summed over the channels, as an FID with the sign convention of `Spectra`. Its
// transform is the channel-summed power spectrum whose peak the pipeline takes
// as B0. A taper is part of R already.

import { invertAffine4 } from "./affine";
import type { FieldMap } from "./b0Display";
import { float32NiftiFile } from "./nifti";
import { cubeToWorldAffine, voxelLocation, type GridGeometry, type SpectraCube } from "./spectra";

/** The series name, also the key of its cubes. */
export const B0_REFERENCE = "B0Reference";

/** The B0Reference series, under any protocol prefix. */
export function isB0ReferenceName(name: string): boolean {
  return /(?:^|[_/])B0Reference$/.test(name);
}

// As in the pipeline: half width of the search window, and its grid.
const WINDOW_PPM = 1.5;
const STEP_HZ = 1;
// The pipeline rounds the dwell time to the gradient raster; the header of
// `Spectra` can hold it unrounded.
const DWELL_RASTER_US = 10;

/** The dwell time of a full spectrum in us, as the pipeline rounds it. */
export function pipelineDwellUs(cube: SpectraCube): number {
  return Math.round(1e6 / cube.spectralWidthHz / DWELL_RASTER_US) * DWELL_RASTER_US;
}

/** The water-peak search for an FID of `points` autocorrelation values. The
 *  returned function takes them as interleaved re/im from `at` on, and gives
 *  B0 in Hz, NaN for a voxel without signal. */
export function peakSearch(
  points: number,
  dwellS: number,
  larmorHz: number,
): (fid: ArrayLike<number>, at: number) => number {
  // Beyond the Nyquist frequency the spectrum repeats.
  const side = Math.floor(Math.min(WINDOW_PPM * 1e-6 * larmorHz, 0.5 / dwellS) / STEP_HZ);
  if (!(points >= 2) || !(side >= 1)) throw new Error("too few points or too narrow a search window");
  const n = 2 * side + 1;
  // P(f) = 2 Re sum_d R[d] exp(-2 pi i f d dwell) - R[0]
  const cos = new Float64Array(n * points);
  const sin = new Float64Array(n * points);
  for (let k = 0; k < n; k++) {
    for (let d = 0; d < points; d++) {
      const a = 2 * Math.PI * (k - side) * STEP_HZ * d * dwellS;
      const w = d === 0 ? 1 : 2;
      cos[k * points + d] = w * Math.cos(a);
      sin[k * points + d] = w * Math.sin(a);
    }
  }
  const power = new Float64Array(n);
  return (fid, at) => {
    // Zeros at the end, from a zero-filled FID, add nothing but time.
    let used = points;
    while (used > 0 && fid[at + 2 * used - 2] === 0 && fid[at + 2 * used - 1] === 0) used--;
    let peak = 0;
    for (let k = 0; k < n; k++) {
      let p = 0;
      for (let d = 0, t = k * points; d < used; d++, t++) {
        p += fid[at + 2 * d] * cos[t] + fid[at + 2 * d + 1] * sin[t];
      }
      power[k] = p;
      if (p > power[peak]) peak = k;
    }
    if (!(power[peak] > 0)) return NaN;
    let offset = 0;
    if (peak > 0 && peak < n - 1) {
      const [l, m, r] = [power[peak - 1], power[peak], power[peak + 1]];
      const curvature = l - 2 * m + r;
      if (Math.abs(curvature) > 1e-30) offset = Math.min(1, Math.max(-1, (0.5 * (l - r)) / curvature));
    }
    return (peak - side + offset) * STEP_HZ;
  };
}

/** Calls `visit` with each slice's samples, interleaved re/im, one slice in
 *  memory at a time. Throws once `stop` says that the result is not needed. */
async function eachSlice(
  cube: SpectraCube,
  stop: () => boolean,
  visit: (fid: Float32Array, z: number) => void,
): Promise<void> {
  const [X, Y, Z, T] = cube.shape;
  for (let z = 0; z < Z; z++) {
    if (stop()) throw new Error("stopped");
    const { file, start } = voxelLocation(cube, 0, 0, z);
    const dv = new DataView(await file.slice(start, start + X * Y * T * 8).arrayBuffer());
    if (dv.byteLength < X * Y * T * 8) throw new Error(`slice ${z} of ${cube.name} is cut short`);
    const fid = new Float32Array(X * Y * T * 2);
    for (let i = 0; i < fid.length; i++) {
      fid[i] = dv.getFloat32(i * 4, true) * (i % 2 === 1 ? cube.imagSign : 1);
    }
    visit(fid, z);
    // Lets the page draw between slices.
    await new Promise((r) => setTimeout(r, 0));
  }
}

/** The field map of a B0Reference cube. `spectra` is the series it corrects,
 *  whose dwell time has to be the same. */
export async function fieldMapFromB0Reference(
  ref: SpectraCube,
  spectra: SpectraCube | undefined,
  grid: GridGeometry | null,
  stop: () => boolean = () => false,
): Promise<FieldMap> {
  if (!spectra) throw new Error("the study has no Spectra series to take the dwell time from");
  if (!ref.isTimeDomain) throw new Error("it is not stored as an FID");
  const dwell = pipelineDwellUs(spectra);
  if (!(dwell > 0) || pipelineDwellUs(ref) !== dwell) {
    throw new Error(`its dwell time (${pipelineDwellUs(ref)} us) is not that of ${spectra.name} (${dwell} us)`);
  }
  const [X, Y, Z, T] = ref.shape;
  const search = peakSearch(T, dwell * 1e-6, ref.spectrometerFrequencyMhz * 1e6);
  const hz = new Float32Array(X * Y * Z);
  await eachSlice(ref, stop, (fid, z) => {
    for (let v = 0; v < X * Y; v++) hz[z * X * Y + v] = search(fid, v * T * 2);
  });
  const affine = cubeToWorldAffine(ref, grid);
  return { name: ref.name, dims: [X, Y, Z], hz, rasMmToVoxel: affine && invertAffine4(affine) };
}

/** An image of the signal, the size of every voxel's first FID point, for a
 *  study without any image. Null when the cube is no FID or has no geometry. */
export async function signalImage(
  cube: SpectraCube,
  stop: () => boolean = () => false,
): Promise<File | null> {
  const [X, Y, Z, T] = cube.shape;
  if (!cube.isTimeDomain || !cube.voxelToRasMm) return null;
  // The first point of an autocorrelation is a power.
  const root = cube.name === B0_REFERENCE;
  const image = new Float32Array(X * Y * Z);
  await eachSlice(cube, stop, (fid, z) => {
    for (let v = 0; v < X * Y; v++) {
      const size = Math.hypot(fid[v * T * 2], fid[v * T * 2 + 1]);
      image[z * X * Y + v] = root ? Math.sqrt(size) : size;
    }
  });
  return float32NiftiFile(image, [X, Y, Z], cube.voxelToRasMm, `${cube.name}_signal`);
}
