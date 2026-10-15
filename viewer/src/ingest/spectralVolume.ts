// The spectroscopy cube as a 4D volume with the spectral axis as frames, for
// the spectral-point view: NiiVue shows one frame, the image of every voxel at
// one point of the spectrum.
//
// A cube is stored with each voxel's spectrum contiguous, so one frame cannot be
// read without reading the whole cube. It is read once, slab by slab, into a
// frame-major float32 array of one component (magnitude, or the real part at
// the plot's phase), then handed to NiiVue as a NIfTI with the cube's geometry.

import { decodeVoxelSpectrum, ppmAxisParams, type SpectraCube } from "./spectra";

export type SpectralComponent = "abs" | "real" | "imag";

/** Frames `[first, end)` of the cube's spectral axis. */
export type FrameRange = [number, number];

/** Spectral index nearest to `ppm`, clamped to the cube's axis. */
export function ppmToFrame(cube: SpectraCube, ppm: number): number {
  const T = cube.shape[3];
  const { ref, step, half, offset, dir } = ppmAxisParams(cube);
  // Inverse of ppmAxis: ppm[k] = ref + dir * (offset + k - half) * step.
  const k = Math.round((dir * (ppm - ref)) / step + half - offset);
  return Math.min(T - 1, Math.max(0, Number.isFinite(k) ? k : 0));
}

export function frameToPpm(cube: SpectraCube, k: number): number {
  const { ref, step, half, offset, dir } = ppmAxisParams(cube);
  return ref + dir * (offset + k - half) * step;
}

/** The frames whose ppm lies within `[hi, lo]`; at least the one nearest to it. */
export function framesInPpmRange(cube: SpectraCube, [hi, lo]: [number, number]): FrameRange {
  const a = ppmToFrame(cube, Math.max(hi, lo));
  const b = ppmToFrame(cube, Math.min(hi, lo));
  return [Math.min(a, b), Math.max(a, b) + 1];
}

/**
 * Which frames to hold when at most `maxFrames` fit: all of them when they
 * fit, else `preferred` (the ppm range on screen) when it fits, else
 * `maxFrames` frames around `centre`.
 */
export function frameWindow(
  T: number,
  maxFrames: number,
  preferred: FrameRange | null,
  centre: number,
): FrameRange {
  const n = Math.max(1, Math.floor(maxFrames));
  if (T <= n) return [0, T];
  if (preferred && preferred[1] - preferred[0] <= n) return preferred;
  const first = Math.min(T - n, Math.max(0, Math.round(centre) - (n >> 1)));
  return [first, first + n];
}

/** Whether the spectral index rises as ppm falls, i.e. left to right on the plot. */
function indexFollowsPlot(cube: SpectraCube): boolean {
  return ppmAxisParams(cube).dir === -1;
}

/** Frame for a slider position, the slider running high to low ppm as the plot does. */
export function sliderToFrame(cube: SpectraCube, [first, end]: FrameRange, pos: number): number {
  const p = Math.min(end - first - 1, Math.max(0, Math.round(pos)));
  return indexFollowsPlot(cube) ? first + p : end - 1 - p;
}

export function frameToSlider(cube: SpectraCube, [first, end]: FrameRange, k: number): number {
  const c = Math.min(end - 1, Math.max(first, k));
  return indexFollowsPlot(cube) ? c - first : end - 1 - c;
}

/**
 * The ppm to start the view at: the strongest point of the spectrum on screen
 * within the plotted range, else the middle of that range, else the reference.
 */
export function defaultSpectralPpm(
  cube: SpectraCube,
  ppm: Float32Array | null,
  magnitude: Float32Array | null,
  range: [number, number] | undefined,
): number {
  const hi = range ? Math.max(range[0], range[1]) : Infinity;
  const lo = range ? Math.min(range[0], range[1]) : -Infinity;
  if (ppm && magnitude && ppm.length === magnitude.length) {
    let best = -1;
    let at = NaN;
    for (let i = 0; i < ppm.length; i++) {
      if (ppm[i] > hi || ppm[i] < lo || !(magnitude[i] > best)) continue;
      best = magnitude[i];
      at = ppm[i];
    }
    if (best > 0) return at;
  }
  if (range) return (hi + lo) / 2;
  return cube.referencePpm;
}

export interface SpectralVolume {
  /** NIfTI-1 float32, X x Y x Z x frames, with the cube's geometry. */
  file: File;
  frames: FrameRange;
  cube: SpectraCube;
  component: SpectralComponent;
  /** Zero-order phase (radians) of a real or imaginary component. */
  phase: number;
}

export interface SpectralVolumeOptions {
  /** Voxel -> world (RAS mm), as picks map onto the cube. */
  affine: Float64Array;
  frames: FrameRange;
  component: SpectralComponent;
  phase: number;
  /** Fraction of the cube read so far, after every slab. */
  onProgress?: (fraction: number) => void;
  /** Checked between slabs; true abandons the read. */
  cancelled?: () => boolean;
}

/** Thrown when `cancelled` stopped a read. */
export class SpectralVolumeCancelled extends Error {
  constructor() {
    super("spectral volume read was cancelled");
  }
}

/** Bytes the frame-major volume of `frames` takes, without the header. */
export function spectralVolumeBytes(cube: SpectraCube, frames: number): number {
  const [X, Y, Z] = cube.shape;
  return X * Y * Z * frames * 4;
}

const HEADER_BYTES = 352;

/**
 * Read the whole cube and return the requested frames of one component as a 4D
 * NIfTI. Real and imaginary parts are Re{s e^(i phase)} with the plot's phase,
 * as the plot draws them (the imaginary button presets phase pi/2).
 */
export async function buildSpectralVolume(
  cube: SpectraCube,
  opts: SpectralVolumeOptions,
): Promise<SpectralVolume> {
  const [X, Y, Z, T] = cube.shape;
  const [first, end] = opts.frames;
  if (!(first >= 0 && end <= T && end > first)) {
    throw new RangeError(`frames [${first}, ${end}) outside the ${T} points of ${cube.name}`);
  }
  const nF = end - first;
  const nVox = X * Y * Z;
  const out = new ArrayBuffer(HEADER_BYTES + nVox * nF * 4);
  writeHeader(new DataView(out), [X, Y, Z, nF], opts.affine);
  const data = new Float32Array(out, HEADER_BYTES);

  const abs = opts.component === "abs";
  const c = Math.cos(opts.phase);
  const s = Math.sin(opts.phase);
  const re = new Float32Array(T);
  const im = new Float32Array(T);
  const slabBytes = X * Y * T * 8;
  for (let z = 0; z < Z; z++) {
    if (opts.cancelled?.()) throw new SpectralVolumeCancelled();
    const file = cube.files && cube.dataOffsets ? cube.files[z] : cube.file;
    const start =
      cube.files && cube.dataOffsets ? cube.dataOffsets[z] : cube.dataOffset + z * slabBytes;
    const dv = new DataView(await file.slice(start, start + slabBytes).arrayBuffer());
    if (dv.byteLength < slabBytes) {
      throw new Error(`${cube.name}: slice ${z} holds ${dv.byteLength} of ${slabBytes} bytes`);
    }
    for (let v = 0; v < X * Y; v++) {
      decodeVoxelSpectrum(cube, dv, v * T * 8, re, im);
      const at = z * X * Y + v;
      for (let k = first; k < end; k++) {
        data[(k - first) * nVox + at] = abs ? Math.sqrt(re[k] * re[k] + im[k] * im[k]) : re[k] * c - im[k] * s;
      }
    }
    opts.onProgress?.((z + 1) / Z);
  }
  return {
    file: new File([out], `${cube.name}_spectral.nii`),
    frames: [first, end],
    cube,
    component: opts.component,
    phase: abs ? 0 : opts.phase,
  };
}

/** NIfTI-1 header of a float32 volume with `affine` as its sform. */
function writeHeader(dv: DataView, dims: number[], affine: Float64Array): void {
  dv.setInt32(0, 348, true); // sizeof_hdr
  dv.setInt16(40, dims.length, true); // dim[0]
  for (let i = 0; i < 7; i++) dv.setInt16(42 + i * 2, dims[i] ?? 1, true);
  dv.setInt16(70, 16, true); // datatype float32
  dv.setInt16(72, 32, true); // bitpix
  dv.setFloat32(76, 1, true); // pixdim[0], qfac
  for (let c = 0; c < 3; c++) {
    const mm = Math.hypot(affine[c], affine[4 + c], affine[8 + c]) || 1;
    dv.setFloat32(80 + c * 4, mm, true); // pixdim[1..3]
  }
  dv.setFloat32(92, 1, true); // pixdim[4], one frame per spectral point
  dv.setFloat32(108, HEADER_BYTES, true); // vox_offset
  dv.setFloat32(112, 1, true); // scl_slope
  dv.setUint8(123, 2); // xyzt_units: mm
  dv.setInt16(254, 1, true); // sform_code, scanner
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 4; c++) dv.setFloat32(280 + r * 16 + c * 4, affine[r * 4 + c], true);
  }
  // magic "n+1\0"
  dv.setUint8(344, 0x6e);
  dv.setUint8(345, 0x2b);
  dv.setUint8(346, 0x31);
}
