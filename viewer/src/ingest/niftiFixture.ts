// Synthetic NIfTI files for tests.

// Build a tiny complex64 NIfTI-1 in memory: dims [X,Y,Z,T], data in NIfTI
// column-major (X fastest, T slowest), interleaved re/im float32.
export function makeComplexNifti(
  X: number,
  Y: number,
  Z: number,
  T: number,
  fill: (x: number, y: number, z: number, t: number) => [number, number],
  srow?: number[][],
  name = "reco.nii",
): File {
  const HDR = 352;
  const n = X * Y * Z * T;
  const buf = new ArrayBuffer(HDR + n * 8);
  const dv = new DataView(buf);
  dv.setInt32(0, 348, true);
  dv.setInt16(40, 4, true); // ndim
  dv.setInt16(42, X, true);
  dv.setInt16(44, Y, true);
  dv.setInt16(46, Z, true);
  dv.setInt16(48, T, true);
  dv.setInt16(70, 32, true); // datatype complex64
  dv.setInt16(72, 64, true); // bitpix
  dv.setFloat32(108, HDR, true); // vox_offset
  dv.setInt16(254, 1, true); // sform_code
  if (srow) {
    for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) dv.setFloat32(280 + r * 16 + c * 4, srow[r][c], true);
  } else {
    dv.setFloat32(280, 1, true); // srow_x diag
    dv.setFloat32(296 + 4, 1, true); // srow_y diag
    dv.setFloat32(312 + 8, 1, true); // srow_z diag
  }
  const f = new Float32Array(buf, HDR);
  for (let t = 0; t < T; t++)
    for (let z = 0; z < Z; z++)
      for (let y = 0; y < Y; y++)
        for (let x = 0; x < X; x++) {
          const idx = (x + X * (y + Y * (z + Z * t))) * 2;
          const [re, im] = fill(x, y, z, t);
          f[idx] = re;
          f[idx + 1] = im;
        }
  return new File([buf], name);
}
