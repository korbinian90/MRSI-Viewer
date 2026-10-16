// Minimal NIfTI-1 writing for volumes the viewer builds in memory and hands to NiiVue.

export const NIFTI_HEADER_BYTES = 352;

/** Datatypes the viewer writes: code and bits per voxel. */
export const NIFTI_FLOAT32 = { code: 16, bits: 32 } as const;
export const NIFTI_INT16 = { code: 4, bits: 16 } as const;

/**
 * Write the header of a volume of `dims` (x fastest) with `affine` (row-major,
 * voxel -> world RAS mm) as its sform, the data starting at byte 352.
 */
export function writeNiftiHeader(
  dv: DataView,
  dims: number[],
  affine: Float64Array,
  type: { code: number; bits: number },
  slope = 1,
): void {
  dv.setInt32(0, 348, true); // sizeof_hdr
  dv.setInt16(40, dims.length, true); // dim[0]
  for (let i = 0; i < 7; i++) dv.setInt16(42 + i * 2, dims[i] ?? 1, true);
  dv.setInt16(70, type.code, true); // datatype
  dv.setInt16(72, type.bits, true); // bitpix
  dv.setFloat32(76, 1, true); // pixdim[0], qfac
  for (let c = 0; c < 3; c++) {
    const mm = Math.hypot(affine[c], affine[4 + c], affine[8 + c]) || 1;
    dv.setFloat32(80 + c * 4, mm, true); // pixdim[1..3]
  }
  dv.setFloat32(92, 1, true); // pixdim[4]
  dv.setFloat32(108, NIFTI_HEADER_BYTES, true); // vox_offset
  dv.setFloat32(112, slope, true); // scl_slope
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
