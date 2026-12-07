// Row-major 4x4 affines [M | t; 0 0 0 1] between voxel index and world RAS mm.

export type Vec3 = [number, number, number];

/** `m` applied to the point `p`. */
export function applyAffine(m: Float64Array, p: readonly number[]): Vec3 {
  return [
    m[0] * p[0] + m[1] * p[1] + m[2] * p[2] + m[3],
    m[4] * p[0] + m[5] * p[1] + m[6] * p[2] + m[7],
    m[8] * p[0] + m[9] * p[1] + m[10] * p[2] + m[11],
  ];
}

/** The affine `a · b`: `b` first, then `a`. */
export function multiplyAffine(a: Float64Array, b: Float64Array): Float64Array {
  const out = new Float64Array(16);
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      out[r * 4 + c] = a[r * 4] * b[c] + a[r * 4 + 1] * b[4 + c] + a[r * 4 + 2] * b[8 + c] + a[r * 4 + 3] * b[12 + c];
    }
  }
  return out;
}

/** The inverse affine, or null when M is singular. */
export function invertAffine4(m: Float64Array): Float64Array | null {
  const a = m[0],
    b = m[1],
    c = m[2];
  const d = m[4],
    e = m[5],
    f = m[6];
  const g = m[8],
    h = m[9],
    i = m[10];
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) return null;
  const inv = 1 / det;
  const A = (e * i - f * h) * inv;
  const B = -(b * i - c * h) * inv;
  const C = (b * f - c * e) * inv;
  const D = -(d * i - f * g) * inv;
  const E = (a * i - c * g) * inv;
  const F = -(a * f - c * d) * inv;
  const G = (d * h - e * g) * inv;
  const H = -(a * h - b * g) * inv;
  const I = (a * e - b * d) * inv;
  const tx = m[3],
    ty = m[7],
    tz = m[11];
  return new Float64Array([
    A,
    B,
    C,
    -(A * tx + B * ty + C * tz),
    D,
    E,
    F,
    -(D * tx + E * ty + F * tz),
    G,
    H,
    I,
    -(G * tx + H * ty + I * tz),
    0,
    0,
    0,
    1,
  ]);
}

/** The voxel of a `dims` grid nearest to the index-space point `p`, or null
 *  when it lies outside the grid. */
export function nearestVoxel(p: readonly number[], dims: readonly number[]): Vec3 | null {
  // "+ 0" turns a -0 from rounding a small negative into 0.
  const v = p.map((x) => Math.round(x) + 0) as Vec3;
  return v.every((x, i) => x >= 0 && x < dims[i]) ? v : null;
}

/** An axis-aligned affine centred on the world origin: voxel size `voxelMm`
 *  along each axis, which runs towards -R, +A, +S by default. */
export function centredAffine(
  dims: readonly number[],
  voxelMm: readonly number[],
  signs: Vec3 = [-1, 1, 1],
): Float64Array {
  const a = new Float64Array(16);
  a[15] = 1;
  for (let i = 0; i < 3; i++) {
    a[i * 4 + i] = signs[i] * voxelMm[i];
    a[i * 4 + 3] = (-signs[i] * voxelMm[i] * (dims[i] - 1)) / 2;
  }
  return a;
}
