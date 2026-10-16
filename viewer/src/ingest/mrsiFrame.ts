// The base image resliced onto the MRSI grid's axes.
//
// NiiVue cuts its 2D slices along the voxel axes of the base image. A base image
// tilted against the MRSI grid (a T1 or magnitude image planned on other axes)
// therefore shows every map and spectral overlay rotated. Resampled onto a fine
// grid that shares the MRSI axes, the base image makes NiiVue cut along the
// MRSI grid instead: each slice lies inside one MRSI slice, and the maps show
// as the unrotated voxel blocks they are.

import { parseNifti1Header, readNiftiBuffer } from "./dmi";
import { NIFTI_HEADER_BYTES, NIFTI_INT16, writeNiftiHeader } from "./niftiWrite";
import { NIFTI_READERS } from "./map";
import { invertAffine4 } from "./spectra";

type Vec3 = [number, number, number];

/** A voxel grid: voxel -> world RAS mm (row-major 4x4) and its dimensions. */
export interface Grid {
  affine: Float64Array;
  dims: Vec3;
}

function column(a: Float64Array, c: number): Vec3 {
  return [a[c], a[4 + c], a[8 + c]];
}

function apply(m: Float64Array, p: readonly number[]): Vec3 {
  return [
    m[0] * p[0] + m[1] * p[1] + m[2] * p[2] + m[3],
    m[4] * p[0] + m[5] * p[1] + m[6] * p[2] + m[7],
    m[8] * p[0] + m[9] * p[1] + m[10] * p[2] + m[11],
  ];
}

const norm = (v: Vec3) => Math.hypot(v[0], v[1], v[2]);

/** Whether every voxel axis of `a` runs along one of `b`'s (either direction). */
export function sameAxes(a: Float64Array, b: Float64Array, tolerance = 1e-6): boolean {
  for (let c = 0; c < 3; c++) {
    const u = column(a, c);
    const nu = norm(u);
    let found = false;
    for (let d = 0; d < 3 && !found; d++) {
      const v = column(b, d);
      const dot = (u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / (nu * norm(v));
      found = Math.abs(Math.abs(dot) - 1) < tolerance;
    }
    if (!found) return false;
  }
  return true;
}

/** The odd integer nearest to `x`, at least 1. */
export function nearestOdd(x: number): number {
  return Math.max(1, 2 * Math.round((x - 1) / 2) + 1);
}

/**
 * A grid on the axes of `mrsi` that covers both `mrsi` and `base`. Each MRSI
 * voxel splits into an odd number of grid voxels per axis, chosen so the grid
 * voxel comes close to the base image's finest voxel, which keeps an MRSI
 * voxel's edges on grid voxel edges and its centre on a grid voxel centre. The
 * split is made coarser until the grid holds at most `maxVoxels`.
 */
export function frameGrid(mrsi: Grid, base: Grid, maxVoxels = 32e6): Grid {
  const inv = invertAffine4(mrsi.affine);
  if (!inv) throw new Error("the MRSI grid has no invertible geometry");
  const lo: Vec3 = [Infinity, Infinity, Infinity];
  const hi: Vec3 = [-Infinity, -Infinity, -Infinity];
  const extend = (p: Vec3) => {
    for (let i = 0; i < 3; i++) {
      lo[i] = Math.min(lo[i], p[i]);
      hi[i] = Math.max(hi[i], p[i]);
    }
  };
  for (let k = 0; k < 8; k++) {
    const corner = (dims: Vec3) => [0, 1, 2].map((i) => ((k >> i) & 1 ? dims[i] - 0.5 : -0.5));
    extend(corner(mrsi.dims) as Vec3);
    extend(apply(inv, apply(base.affine, corner(base.dims))));
  }
  const finest = Math.min(...[0, 1, 2].map((c) => norm(column(base.affine, c))));
  const split = [0, 1, 2].map((c) => nearestOdd(norm(column(mrsi.affine, c)) / finest)) as Vec3;
  for (;;) {
    // Grid voxel p along an axis sits at MRSI index (first + p + 0.5) / split - 0.5.
    const first = split.map((f, i) => Math.floor((lo[i] + 0.5) * f)) as Vec3;
    const dims = split.map((f, i) => Math.ceil((hi[i] + 0.5) * f) - first[i]) as Vec3;
    if (dims[0] * dims[1] * dims[2] <= maxVoxels || split.every((f) => f === 1)) {
      const affine = new Float64Array(16);
      affine[15] = 1;
      const origin = apply(mrsi.affine, split.map((f, i) => (first[i] + 0.5) / f - 0.5));
      for (let r = 0; r < 3; r++) {
        for (let c = 0; c < 3; c++) affine[r * 4 + c] = mrsi.affine[r * 4 + c] / split[c];
        affine[r * 4 + 3] = origin[r];
      }
      return { affine, dims };
    }
    const widest = split.indexOf(Math.max(...split));
    split[widest] = Math.max(1, split[widest] - 2);
  }
}

/**
 * Sample `data` (x fastest, on `from`) at the voxel centres of `to`, trilinear,
 * zero outside `from`.
 */
export function resample(data: Float32Array, from: Grid, to: Grid): Float32Array {
  const inv = invertAffine4(from.affine);
  if (!inv) throw new Error("the base image has no invertible geometry");
  // to-voxel -> from-voxel, stepped incrementally below.
  const m = new Float64Array(16);
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += inv[r * 4 + k] * to.affine[k * 4 + c];
      m[r * 4 + c] = s;
    }
  }
  const [X, Y, Z] = from.dims;
  const [nx, ny, nz] = to.dims;
  const out = new Float32Array(nx * ny * nz);
  const at = (x: number, y: number, z: number) =>
    data[(Math.min(Z - 1, Math.max(0, z)) * Y + Math.min(Y - 1, Math.max(0, y))) * X + Math.min(X - 1, Math.max(0, x))];
  let o = 0;
  for (let k = 0; k < nz; k++) {
    for (let j = 0; j < ny; j++) {
      let u = m[1] * j + m[2] * k + m[3];
      let v = m[5] * j + m[6] * k + m[7];
      let w = m[9] * j + m[10] * k + m[11];
      for (let i = 0; i < nx; i++, o++, u += m[0], v += m[4], w += m[8]) {
        if (u < -0.5 || v < -0.5 || w < -0.5 || u > X - 0.5 || v > Y - 0.5 || w > Z - 0.5) continue;
        const x0 = Math.floor(u);
        const y0 = Math.floor(v);
        const z0 = Math.floor(w);
        const fx = u - x0;
        const fy = v - y0;
        const fz = w - z0;
        if (x0 >= 0 && y0 >= 0 && z0 >= 0 && x0 + 1 < X && y0 + 1 < Y && z0 + 1 < Z) {
          // Inside: the eight neighbours without clamping.
          const p = (z0 * Y + y0) * X + x0;
          const q = p + X * Y;
          const c00 = data[p] + (data[p + 1] - data[p]) * fx;
          const c10 = data[p + X] + (data[p + X + 1] - data[p + X]) * fx;
          const c01 = data[q] + (data[q + 1] - data[q]) * fx;
          const c11 = data[q + X] + (data[q + X + 1] - data[q + X]) * fx;
          const c0 = c00 + (c10 - c00) * fy;
          out[o] = c0 + (c01 + (c11 - c01) * fy - c0) * fz;
          continue;
        }
        const c00 = at(x0, y0, z0) * (1 - fx) + at(x0 + 1, y0, z0) * fx;
        const c10 = at(x0, y0 + 1, z0) * (1 - fx) + at(x0 + 1, y0 + 1, z0) * fx;
        const c01 = at(x0, y0, z0 + 1) * (1 - fx) + at(x0 + 1, y0, z0 + 1) * fx;
        const c11 = at(x0, y0 + 1, z0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1, z0 + 1) * fx;
        out[o] = (c00 * (1 - fy) + c10 * fy) * (1 - fz) + (c01 * (1 - fy) + c11 * fy) * fz;
      }
    }
  }
  return out;
}

/** The first volume of a scalar NIfTI as float32 with its scaling applied, and its grid. */
export async function readScalarNifti(file: File): Promise<{ data: Float32Array; grid: Grid }> {
  const buf = await readNiftiBuffer(file);
  const h = parseNifti1Header(buf);
  const reader = NIFTI_READERS[h.datatype];
  if (!reader) throw new Error(`${file.name}: NIfTI datatype ${h.datatype} is not a scalar image`);
  const [bytes, read] = reader;
  const dims = [1, 2, 3].map((i) => (h.dims[0] >= i ? Math.max(1, h.dims[i]) : 1)) as Vec3;
  const n = dims[0] * dims[1] * dims[2];
  const off = h.voxOffset || NIFTI_HEADER_BYTES;
  if (off + n * bytes > buf.byteLength) throw new Error(`${file.name}: NIfTI data is truncated`);
  const dv = new DataView(buf);
  const slopeRaw = dv.getFloat32(112, h.little);
  const slope = Number.isFinite(slopeRaw) && slopeRaw !== 0 ? slopeRaw : 1;
  const interRaw = dv.getFloat32(116, h.little);
  const inter = Number.isFinite(interRaw) ? interRaw : 0;
  const data = new Float32Array(n);
  for (let i = 0; i < n; i++) data[i] = read(dv, off + i * bytes, h.little) * slope + inter;
  return { data, grid: { affine: h.affine, dims } };
}

/** A volume as an int16 NIfTI scaled to its largest magnitude: half the bytes of float32. */
export function int16Nifti(data: Float32Array, grid: Grid, name: string): File {
  let max = 0;
  for (let i = 0; i < data.length; i++) {
    const a = Math.abs(data[i]);
    if (a > max && Number.isFinite(a)) max = a;
  }
  const slope = max > 0 ? max / 32767 : 1;
  const out = new ArrayBuffer(NIFTI_HEADER_BYTES + data.length * 2);
  writeNiftiHeader(new DataView(out), [...grid.dims], grid.affine, NIFTI_INT16, slope);
  const q = new Int16Array(out, NIFTI_HEADER_BYTES);
  for (let i = 0; i < data.length; i++) q[i] = Number.isFinite(data[i]) ? Math.round(data[i] / slope) : 0;
  return new File([out], name);
}

/** Thrown when the caller no longer wants a reslice. */
export class ResliceCancelled extends Error {
  constructor() {
    super("reslice was cancelled");
  }
}

/**
 * The base image `file` resliced onto the axes of `mrsi`, or null when it
 * already runs along them and NiiVue cuts it along the MRSI grid as it is.
 * `wanted` is checked once the file is read, before the resampling.
 */
export async function resliceToMrsiFrame(
  file: File,
  mrsi: Grid,
  name: string,
  wanted: () => boolean = () => true,
): Promise<File | null> {
  const { data, grid } = await readScalarNifti(file);
  if (!wanted()) throw new ResliceCancelled();
  if (sameAxes(grid.affine, mrsi.affine)) return null;
  const frame = frameGrid(mrsi, grid);
  return int16Nifti(resample(data, grid, frame), frame, `${name}_mrsi_frame.nii`);
}
