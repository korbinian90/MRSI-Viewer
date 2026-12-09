// Synthetic NIfTI-MRS files for tests, NIfTI-1 or NIfTI-2, and the
// pipeline's two ways of writing one spectral series.

import { assignRelativePath } from "./dropFiles";
import { fftInPlace } from "./fft";
import { makeComplexNifti } from "./niftiFixture";

export interface MrsFileSpec {
  version: 1 | 2;
  /** [X, Y, Z, T, ...higher]. */
  dims: number[];
  dwellS: number;
  header: Record<string, unknown>;
  /** Interleaved re/im, column-major with X fastest and T after Z. */
  data: Float32Array;
  path: string;
  /** Byte order of header, extension and data; little-endian by default. */
  littleEndian?: boolean;
}

/** Voxel size of every fixture, wide enough that the legacy loader keeps
 *  the affine instead of replacing a placeholder one. */
const VOXEL_MM = 20;
const SROW = [0, 1, 2].map((r) => [0, 1, 2, 3].map((c) => (c === r ? VOXEL_MM : 0)));

/** A NIfTI-MRS file with a code-44 extension; sform = VOXEL_MM on the diagonal. */
export function niftiMrsFile(s: MrsFileSpec): File {
  const payload = new TextEncoder().encode(JSON.stringify(s.header));
  const esize = Math.ceil((8 + payload.length) / 16) * 16;
  const hdr = s.version === 1 ? 348 : 540;
  const voxOffset = hdr + 4 + esize;
  const buf = new ArrayBuffer(voxOffset + s.data.byteLength);
  const dv = new DataView(buf);
  const le = s.littleEndian ?? true;
  dv.setInt32(0, hdr, le);
  const dims = [s.dims.length, ...s.dims, ...Array(7 - s.dims.length).fill(1)];
  const name = new TextEncoder().encode("mrs_v0_11");
  if (s.version === 1) {
    dims.forEach((d, i) => dv.setInt16(40 + i * 2, d, le));
    dv.setInt16(70, 32, le);
    dv.setInt16(72, 64, le);
    [1, 1, 1, 1, s.dwellS].forEach((p, i) => dv.setFloat32(76 + i * 4, p, le));
    dv.setFloat32(108, voxOffset, le);
    dv.setInt16(254, 1, le);
    for (let r = 0; r < 3; r++) dv.setFloat32(280 + r * 16 + r * 4, VOXEL_MM, le);
    new Uint8Array(buf, 328, name.length).set(name);
  } else {
    new Uint8Array(buf, 4, 8).set([0x6e, 0x2b, 0x32, 0, 0x0d, 0x0a, 0x1a, 0x0a]);
    dv.setInt16(12, 32, le);
    dv.setInt16(14, 64, le);
    dims.forEach((d, i) => dv.setBigInt64(16 + i * 8, BigInt(d), le));
    [1, 1, 1, 1, s.dwellS].forEach((p, i) => dv.setFloat64(104 + i * 8, p, le));
    dv.setBigInt64(168, BigInt(voxOffset), le);
    dv.setInt32(344, 1, le);
    dv.setInt32(348, 1, le);
    for (let r = 0; r < 3; r++) dv.setFloat64(400 + r * 32 + r * 8, VOXEL_MM, le);
    new Uint8Array(buf, 508, name.length).set(name);
  }
  dv.setUint8(hdr, 1);
  dv.setInt32(hdr + 4, esize, le);
  dv.setInt32(hdr + 8, 44, le);
  new Uint8Array(buf, hdr + 12, payload.length).set(payload);
  s.data.forEach((v, i) => dv.setFloat32(voxOffset + i * 4, v, le));
  return assignRelativePath(new File([buf], s.path.split("/").pop()!), s.path);
}

/** Where a pipeline series sits: bins [a, b) of an n-point grid. */
export interface SeriesGrid {
  n: number;
  a: number;
  b: number;
  dwellS: number;
  sfMhz: number;
}

/** A pipeline spectrum per voxel: `spec(v, i)` is bin a + i of voxel v. */
export type VoxelSpectra = (voxel: number, i: number) => [number, number];

function sampled(X: number, n: number, spec: VoxelSpectra): Float64Array[][] {
  return Array.from({ length: X }, (_, v) => {
    const re = new Float64Array(n);
    const im = new Float64Array(n);
    for (let i = 0; i < n; i++) [re[i], im[i]] = spec(v, i);
    return [re, im];
  });
}

/** The legacy files of a series: the frequency-domain `<name>.nii` on X x 1 x 1 voxels and its `.grid.json`. */
export function legacySeries(dir: string, name: string, X: number, g: SeriesGrid, spec: VoxelSpectra): File[] {
  const s = sampled(X, g.b - g.a, spec);
  const nii = assignRelativePath(
    makeComplexNifti(X, 1, 1, g.b - g.a, (x, _y, _z, t) => [s[x][0][t], s[x][1][t]], SROW, `${name}.nii`),
    `${dir}/${name}.nii`,
  );
  const grid = {
    signal_length: g.n,
    dwelltime_ns: Math.round(g.dwellS * 1e9),
    interval_a: g.a,
    interval_b: g.b,
  };
  return [nii, assignRelativePath(new File([JSON.stringify(grid)], `${name}.grid.json`), `${dir}/${name}.grid.json`)];
}

/** The same series as the pipeline writes it in NIfTI-MRS: the band FID
 *  conj(ifft(ifftshift(spectrum))) at the dwell n * dwell / (b - a), RxOffset
 *  at the band's centre bin. */
export function mrsSeries(
  dir: string,
  name: string,
  X: number,
  g: SeriesGrid,
  spec: VoxelSpectra,
  version: 1 | 2 = 2,
): File {
  const nw = g.b - g.a;
  const data = new Float32Array(X * nw * 2);
  sampled(X, nw, spec).forEach(([re, im], x) => {
    const r = new Float64Array(nw);
    const i = new Float64Array(nw);
    // ifftshift: bin floor(nw / 2) to index 0.
    for (let k = 0; k < nw; k++) {
      r[k] = re[(k + (nw >> 1)) % nw];
      i[k] = im[(k + (nw >> 1)) % nw];
    }
    fftInPlace(r, i, 1);
    for (let t = 0; t < nw; t++) {
      data[(x + X * t) * 2] = r[t] / nw;
      data[(x + X * t) * 2 + 1] = -i[t] / nw;
    }
  });
  const rx = (g.a + (nw >> 1) - (g.n >> 1)) / (g.n * g.dwellS * g.sfMhz);
  return niftiMrsFile({
    version,
    dims: [X, 1, 1, nw],
    dwellS: (g.dwellS * g.n) / nw,
    header: {
      SpectrometerFrequency: [g.sfMhz],
      ResonantNucleus: ["1H"],
      SpecFreqChemShift: 4.7,
      SpectralWidth: nw / (g.dwellS * g.n),
      ...(rx ? { RxOffset: rx } : {}),
    },
    data,
    path: `${dir}/${name}.mrs.nii.gz`,
  });
}
