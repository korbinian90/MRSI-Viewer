// The base image resliced onto the MRSI grid's axes.
//
// NiiVue cuts its 2D slices along the voxel axes of the base image. A base image
// tilted against the MRSI grid (a T1 or magnitude image planned on other axes)
// therefore shows every map and spectral overlay rotated. Resampled onto a fine
// grid that shares the MRSI axes, the base image makes NiiVue cut along the
// MRSI grid instead: each slice lies inside one MRSI slice, and the maps show
// as the unrotated voxel blocks they are.

import {
  firstScalarVolume,
  NIFTI_HEADER_BYTES,
  NIFTI_INT16,
  parseNifti1Header,
  readNiftiBuffer,
  scalarValues,
  spatialDims,
  writeNiftiHeader,
} from "./nifti";
import { applyAffine, invertAffine4, type Vec3 } from "./affine";

/** A voxel grid: voxel -> world RAS mm (row-major 4x4) and its dimensions. */
export interface Grid {
  affine: Float64Array;
  dims: Vec3;
}

function column(a: Float64Array, c: number): Vec3 {
  return [a[c], a[4 + c], a[8 + c]];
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

const det3 = (m: number[]) =>
  m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]);
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/**
 * The world rotation, about the MRSI grid's centre, that turns the grid onto
 * the world axes nearest to its own: applied to every image alike, it shows the
 * MRSI slab unrotated. Each voxel axis goes to the world axis and direction
 * closest to it, never mirrored; a sheared grid keeps its shear. Null for a
 * grid without invertible geometry.
 */
export function unrotation(mrsi: Grid): Float64Array | null {
  if (!invertAffine4(mrsi.affine)) return null;
  const handed = Math.sign(det3([0, 1, 2, 4, 5, 6, 8, 9, 10].map((i) => mrsi.affine[i])));
  // The grid's own orthonormal axes, of its handedness.
  const scaled = (v: Vec3, k: number) => v.map((x) => x * k) as Vec3;
  const u0 = scaled(column(mrsi.affine, 0), 1 / norm(column(mrsi.affine, 0)));
  const c1 = column(mrsi.affine, 1);
  const r1 = c1.map((x, i) => x - dot(c1, u0) * u0[i]) as Vec3;
  const u1 = scaled(r1, 1 / norm(r1));
  const unit = [u0, u1, scaled(cross(u0, u1), handed)];
  // The signed axis permutation closest to them, of the same handedness.
  let best: { axis: number[]; sign: number[]; score: number } | null = null;
  for (const axis of [
    [0, 1, 2],
    [0, 2, 1],
    [1, 0, 2],
    [1, 2, 0],
    [2, 0, 1],
    [2, 1, 0],
  ]) {
    for (let flips = 0; flips < 8; flips++) {
      const sign = [0, 1, 2].map((c) => ((flips >> c) & 1 ? -1 : 1));
      const p = [0, 0, 0, 0, 0, 0, 0, 0, 0];
      axis.forEach((r, c) => (p[r * 3 + c] = sign[c]));
      if (Math.sign(det3(p)) !== handed) continue;
      const score = axis.reduce((s, r, c) => s + sign[c] * unit[c][r], 0);
      if (!best || score > best.score) best = { axis, sign, score };
    }
  }
  // Rotation: each unit axis to its signed world axis.
  const out = new Float64Array(16);
  out[15] = 1;
  best!.axis.forEach((r, c) => {
    for (let k = 0; k < 3; k++) out[r * 4 + k] += best!.sign[c] * unit[c][k];
  });
  const centre = applyAffine(
    mrsi.affine,
    mrsi.dims.map((n) => (n - 1) / 2),
  );
  const turned = applyAffine(out, centre);
  for (let r = 0; r < 3; r++) out[r * 4 + 3] = centre[r] - turned[r];
  return out;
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
    extend(applyAffine(inv, applyAffine(base.affine, corner(base.dims))));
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
      const origin = applyAffine(
        mrsi.affine,
        split.map((f, i) => (first[i] + 0.5) / f - 0.5),
      );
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

/** A scalar NIfTI as float32 with its scaling applied, its grid and its
 *  volumes: the first, or with `allFrames` all of a 4D image. */
export async function readScalarNifti(
  file: File,
  allFrames = false,
): Promise<{ data: Float32Array; grid: Grid; frames: number }> {
  const buf = await readNiftiBuffer(file);
  const h = parseNifti1Header(buf);
  const grid = { affine: h.affine, dims: spatialDims(h) };
  const frames = allFrames && h.dims[0] >= 4 ? Math.max(1, h.dims[4]) : 1;
  const all = frames > 1 ? scalarValues(buf, h, grid.dims[0] * grid.dims[1] * grid.dims[2] * frames) : null;
  return all ? { data: all, grid, frames } : { data: firstScalarVolume(buf, file.name).data, grid, frames: 1 };
}

/** Volumes as an int16 NIfTI scaled to their largest magnitude: half the bytes of float32. */
export function int16Nifti(data: Float32Array, grid: Grid, name: string, frames = 1): File {
  let max = 0;
  for (let i = 0; i < data.length; i++) {
    const a = Math.abs(data[i]);
    if (a > max && Number.isFinite(a)) max = a;
  }
  const slope = max > 0 ? max / 32767 : 1;
  const out = new ArrayBuffer(NIFTI_HEADER_BYTES + data.length * 2);
  writeNiftiHeader(
    new DataView(out),
    frames > 1 ? [...grid.dims, frames] : [...grid.dims],
    grid.affine,
    NIFTI_INT16,
    slope,
  );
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

// Resliced voxels of all volumes of a 4D base image at most.
const MAX_FRAMED_VOXELS = 2 ** 26;

/**
 * The base image `file` resliced onto the axes of `mrsi`, or null when it
 * already runs along them and NiiVue cuts it along the MRSI grid as it is.
 * Its first volume, or with `allFrames` every one; null too when they would
 * not fit, so the image is shown on its own axes with all of them.
 * `wanted` is checked once the file is read, before the resampling.
 */
export async function resliceToMrsiFrame(
  file: File,
  mrsi: Grid,
  name: string,
  wanted: () => boolean = () => true,
  allFrames = false,
): Promise<File | null> {
  const { data, grid, frames } = await readScalarNifti(file, allFrames);
  if (!wanted()) throw new ResliceCancelled();
  if (sameAxes(grid.affine, mrsi.affine)) return null;
  const frame = frameGrid(mrsi, grid);
  const n = grid.dims[0] * grid.dims[1] * grid.dims[2];
  const m = frame.dims[0] * frame.dims[1] * frame.dims[2];
  if (frames > 1 && m * frames > MAX_FRAMED_VOXELS) return null;
  const out = new Float32Array(m * frames);
  for (let t = 0; t < frames; t++) out.set(resample(data.subarray(t * n, (t + 1) * n), grid, frame), t * m);
  return int16Nifti(out, frame, `${name}_mrsi_frame.nii`, frames);
}
