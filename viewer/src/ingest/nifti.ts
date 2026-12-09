// NIfTI-1 (and NIfTI-2 headers): reading plain or gzipped files, the header, scalar volumes, and
// writing the volumes the viewer builds in memory for NiiVue.

import { multiplyAffine } from "./affine";
import { timedRead } from "./loadTrace";

export const NIFTI_HEADER_BYTES = 352;

/** Datatypes the viewer writes: code and bits per voxel. */
export const NIFTI_FLOAT32 = { code: 16, bits: 32 } as const;
export const NIFTI_INT16 = { code: 4, bits: 16 } as const;
export const NIFTI_COMPLEX64 = 32;
/** complex64 and complex128. */
export const COMPLEX_DATATYPES = new Set([32, 1792]);

export interface Nifti1Header {
  dims: number[]; // [ndim, d1..d7]
  datatype: number;
  bitpix: number;
  voxOffset: number;
  /** 4x4 row-major voxel->world (RAS) affine, as NiiVue draws the file (see drawnAffine). */
  affine: Float64Array;
  little: boolean;
}

export function isGzip(bytes: Uint8Array): boolean {
  return bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
}

/**
 * A NIfTI file's bytes, inflated when gzipped. The pipeline writes gzipped
 * NIfTI; DecompressionStream is native in the browser, so this costs no
 * dependency. Detected by magic bytes, since a `.nii` that is really gzipped
 * is common enough.
 */
export function readNiftiBuffer(file: File): Promise<ArrayBuffer> {
  return timedRead(
    "nifti",
    file.size,
    () => inflateNifti(file),
    (b) => b.byteLength,
  );
}

async function inflateNifti(file: File): Promise<ArrayBuffer> {
  const buf = await file.arrayBuffer();
  if (!isGzip(new Uint8Array(buf, 0, Math.min(2, buf.byteLength)))) return buf;
  const stream = new Blob([buf]).stream().pipeThrough(new DecompressionStream("gzip"));
  return await new Response(stream).arrayBuffer();
}

/** The first `n` bytes of a NIfTI file, inflated when gzipped; fewer when the
 *  file holds fewer. A gzipped file is inflated only as far as needed. */
async function leadingBytes(file: File, n: number): Promise<ArrayBuffer> {
  if (!isGzip(new Uint8Array(await file.slice(0, 2).arrayBuffer()))) return file.slice(0, n).arrayBuffer();
  // The stream ends mid-member, so the reader reports a truncation error after
  // the chunks we want; take what arrived.
  const reader = file
    .slice(0, Math.max(256 * 1024, n))
    .stream()
    .pipeThrough(new DecompressionStream("gzip"))
    .getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (total < n) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      chunks.push(value);
      total += value.length;
    }
  } catch {
    // truncated member, expected
  } finally {
    reader.cancel().catch(() => {});
  }
  return concat(chunks).slice(0, Math.min(total, n));
}

/** The header and its extensions only: the bytes before vox_offset, inflating
 *  just the leading slice of a gzipped file. A full-grid companion is hundreds
 *  of MB, and inflating it whole to read a 1 kB header fails once the cube
 *  itself holds the memory. */
export async function readNiftiHeadBuffer(file: File): Promise<ArrayBuffer> {
  const head = await leadingBytes(file, NIFTI2_HEADER_BYTES);
  if (head.byteLength < NIFTI_HEADER_BYTES) return head;
  const h = parseNiftiHeader(head);
  const voxOffset = h.voxOffset || h.extensionOffset + 4;
  return voxOffset > head.byteLength ? leadingBytes(file, voxOffset) : head.slice(0, voxOffset);
}

/** Bytes that hold a NIfTI-2 header and its extension flag. */
const NIFTI2_HEADER_BYTES = 544;

/** The grid NiiVue draws a NIfTI-1 or NIfTI-2 header on: the affine it draws
 *  with and the spatial dimensions. */
export function niftiGrid(buf: ArrayBuffer): { affine: Float64Array; dims: [number, number, number] } {
  const dv = new DataView(buf);
  const { l, little, drawn } = drawnForm(dv);
  const dim = (i: number) =>
    l === NIFTI1_FORMS ? dv.getInt16(40 + i * 2, little) : Number(dv.getBigInt64(16 + i * 8, little));
  return { affine: drawn, dims: spatialDims({ dims: Array.from({ length: 8 }, (_, i) => dim(i)) }) };
}

/** The grid of a NIfTI-1 or NIfTI-2 file, from its header alone. */
export async function readNiftiGrid(file: File): Promise<{ affine: Float64Array; dims: [number, number, number] }> {
  return niftiGrid(await leadingBytes(file, NIFTI2_HEADER_BYTES));
}

function concat(chunks: Uint8Array[]): ArrayBuffer {
  const out = new Uint8Array(new ArrayBuffer(chunks.reduce((n, c) => n + c.length, 0)));
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out.buffer;
}

/** Where a NIfTI-1 and a NIfTI-2 header keep their geometry: float and code
 *  sizes, pixdim, the qform and sform codes, quatern_b..qoffset_z, srow_x. */
interface FormLayout {
  float: 4 | 8;
  code: 2 | 4;
  pixdim: number;
  qcode: number;
  scode: number;
  quatern: number;
  srow: number;
}
const NIFTI1_FORMS: FormLayout = { float: 4, code: 2, pixdim: 76, qcode: 252, scode: 254, quatern: 256, srow: 280 };
const NIFTI2_FORMS: FormLayout = { float: 8, code: 4, pixdim: 104, qcode: 344, scode: 348, quatern: 352, srow: 400 };

/** A header's form codes and its three affines: sform, qform and the voxel sizes alone. */
function headerForms(dv: DataView, l: FormLayout, little: boolean) {
  const f = (o: number) => (l.float === 4 ? dv.getFloat32(o, little) : dv.getFloat64(o, little));
  const code = (o: number) => (l.code === 2 ? dv.getInt16(o, little) : dv.getInt32(o, little));
  const pixdim = (i: number) => f(l.pixdim + i * l.float);
  const blank = () => {
    const a = new Float64Array(16);
    a[15] = 1;
    return a;
  };
  return {
    qcode: code(l.qcode),
    scode: code(l.scode),
    sform(): Float64Array {
      const a = blank();
      for (let i = 0; i < 12; i++) a[i] = f(l.srow + i * l.float);
      return a;
    },
    qform(): Float64Array {
      // A rotation as quaternion (b, c, d), the voxel sizes and the offsets.
      const q = (i: number) => f(l.quatern + i * l.float);
      let [b, c, d] = [q(0), q(1), q(2)];
      let a = 1 - (b * b + c * c + d * d);
      if (a < 1e-7) {
        // A half turn: (b, c, d) is the whole unit quaternion.
        const norm = Math.hypot(b, c, d);
        [a, b, c, d] = [0, b / norm, c / norm, d / norm];
      } else {
        a = Math.sqrt(a);
      }
      const rot = [
        a * a + b * b - c * c - d * d,
        2 * (b * c - a * d),
        2 * (b * d + a * c),
        2 * (b * c + a * d),
        a * a + c * c - b * b - d * d,
        2 * (c * d - a * b),
        2 * (b * d - a * c),
        2 * (c * d + a * b),
        a * a + d * d - b * b - c * c,
      ];
      // A qfac of -1 mirrors the third voxel axis.
      const size = [pixdim(1), pixdim(2), pixdim(3) * (pixdim(0) < 0 ? -1 : 1)];
      const out = blank();
      for (let r = 0; r < 3; r++) {
        for (let col = 0; col < 3; col++) out[r * 4 + col] = rot[r * 3 + col] * size[col];
        out[r * 4 + 3] = q(3 + r);
      }
      return out;
    },
    scale(): Float64Array {
      const out = blank();
      for (let i = 0; i < 3; i++) out[i * 4 + i] = pixdim(i + 1) || 1;
      return out;
    },
  };
}

export function parseNifti1Header(buf: ArrayBuffer): Nifti1Header {
  const dv = new DataView(buf);
  // sizeof_hdr is 348; if it doesn't read as 348 either endianness is swapped.
  let little = true;
  if (dv.getInt32(0, true) !== 348) {
    if (dv.getInt32(0, false) !== 348) throw new Error("not a NIfTI-1 file (bad sizeof_hdr)");
    little = false;
  }
  const i16 = (o: number) => dv.getInt16(o, little);
  const f32 = (o: number) => dv.getFloat32(o, little);
  const dims: number[] = [];
  for (let i = 0; i < 8; i++) dims.push(i16(40 + i * 2));
  const affine = drawnForm(dv).drawn;
  return { dims, datatype: i16(70), bitpix: i16(72), voxOffset: f32(108), affine, little };
}

/** A NIfTI-1 or NIfTI-2 header, with what a NIfTI-MRS reader needs beyond
 *  {@link Nifti1Header}. */
export interface NiftiHeader extends Nifti1Header {
  version: 1 | 2;
  /** pixdim[0..7]; pixdim[4] is the dwell time of a NIfTI-MRS file. */
  pixdim: number[];
  intentName: string;
  /** Byte of the extension flag; the extensions follow 4 bytes later. */
  extensionOffset: number;
}

const NIFTI2_SIZE = 540;

export function parseNiftiHeader(buf: ArrayBuffer): NiftiHeader {
  const dv = new DataView(buf);
  const size = (le: boolean) => (buf.byteLength >= 4 ? dv.getInt32(0, le) : 0);
  if (size(true) === 348 || size(false) === 348) {
    const h = parseNifti1Header(buf);
    const pixdim = Array.from({ length: 8 }, (_, i) => dv.getFloat32(76 + i * 4, h.little));
    return { ...h, version: 1, pixdim, intentName: ascii(buf, 328, 16), extensionOffset: 348 };
  }
  const little = size(true) === NIFTI2_SIZE;
  if (!little && size(false) !== NIFTI2_SIZE) throw new Error("not a NIfTI file (bad sizeof_hdr)");
  if (buf.byteLength < NIFTI2_SIZE) throw new Error("NIfTI-2 header truncated");
  const i64 = (o: number) => Number(dv.getBigInt64(o, little));
  const dims = Array.from({ length: 8 }, (_, i) => i64(16 + i * 8));
  const pixdim = Array.from({ length: 8 }, (_, i) => dv.getFloat64(104 + i * 8, little));
  const forms = headerForms(dv, NIFTI2_FORMS, little);
  const affine = forms.scode > 0 ? forms.sform() : forms.qcode > 0 ? forms.qform() : forms.scale();
  return {
    dims,
    datatype: dv.getInt16(12, little),
    bitpix: dv.getInt16(14, little),
    voxOffset: i64(168),
    affine,
    little,
    version: 2,
    pixdim,
    intentName: ascii(buf, 508, 16),
    extensionOffset: NIFTI2_SIZE,
  };
}

/** A NUL-terminated ASCII field. */
function ascii(buf: ArrayBuffer, off: number, len: number): string {
  const bytes = new Uint8Array(buf, off, Math.max(0, Math.min(len, buf.byteLength - off)));
  const end = bytes.indexOf(0);
  return String.fromCharCode(...(end < 0 ? bytes : bytes.subarray(0, end)));
}

/** Voxels of the whole volume, every dimension the header declares. */
export function voxelCount(h: Nifti1Header): number {
  let n = 1;
  for (let i = 1; i <= Math.max(1, Math.min(7, h.dims[0])); i++) n *= Math.max(1, h.dims[i]);
  return n;
}

export const NIFTI_READERS: Record<number, [bytes: number, read: (dv: DataView, o: number, le: boolean) => number]> = {
  2: [1, (dv, o) => dv.getUint8(o)],
  4: [2, (dv, o, le) => dv.getInt16(o, le)],
  8: [4, (dv, o, le) => dv.getInt32(o, le)],
  16: [4, (dv, o, le) => dv.getFloat32(o, le)],
  64: [8, (dv, o, le) => dv.getFloat64(o, le)],
  256: [1, (dv, o) => dv.getInt8(o)],
  512: [2, (dv, o, le) => dv.getUint16(o, le)],
  768: [4, (dv, o, le) => dv.getUint32(o, le)],
};

/** The first `n` voxels of a scalar volume as float32 with scl_slope and
 *  scl_inter applied. Null for a datatype that is not a plain scalar one or
 *  data shorter than `n` voxels. */
export function scalarValues(buf: ArrayBuffer, h: Nifti1Header, n: number): Float32Array | null {
  const reader = NIFTI_READERS[h.datatype];
  if (!reader) return null;
  const [bytes, read] = reader;
  const off = h.voxOffset || NIFTI_HEADER_BYTES;
  if (off + n * bytes > buf.byteLength) return null;
  const dv = new DataView(buf);
  const slopeRaw = dv.getFloat32(112, h.little);
  const slope = Number.isFinite(slopeRaw) && slopeRaw !== 0 ? slopeRaw : 1;
  const interRaw = dv.getFloat32(116, h.little);
  const inter = Number.isFinite(interRaw) ? interRaw : 0;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = read(dv, off + i * bytes, h.little) * slope + inter;
  return out;
}

/** The spatial dimensions [X, Y, Z] of the first volume. */
export function spatialDims(h: Pick<Nifti1Header, "dims">): [number, number, number] {
  return [1, 2, 3].map((i) => (h.dims[0] >= i ? Math.max(1, h.dims[i]) : 1)) as [number, number, number];
}

/** `n` float32 values from byte `off`: a view when the bytes allow, else a copy. */
export function float32At(buf: ArrayBuffer, off: number, n: number, little: boolean): Float32Array {
  if (little) return off % 4 === 0 ? new Float32Array(buf, off, n) : new Float32Array(buf.slice(off, off + n * 4));
  const dv = new DataView(buf);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = dv.getFloat32(off + i * 4, false);
  return out;
}

/** `buf`'s header and extensions over float32 `data`, scaling and display
 *  window reset: they described the source data. */
export function withFloat32Data(buf: ArrayBuffer, h: Nifti1Header, data: Float32Array): ArrayBuffer {
  const off = h.voxOffset || NIFTI_HEADER_BYTES;
  const out = new ArrayBuffer(off + data.length * 4);
  new Uint8Array(out).set(new Uint8Array(buf, 0, off));
  const dv = new DataView(out);
  const le = h.little;
  dv.setInt16(70, NIFTI_FLOAT32.code, le);
  dv.setInt16(72, NIFTI_FLOAT32.bits, le);
  dv.setFloat32(112, 1, le); // scl_slope
  dv.setFloat32(116, 0, le); // scl_inter
  dv.setFloat32(124, 0, le); // cal_max
  dv.setFloat32(128, 0, le); // cal_min
  if (le && off % 4 === 0) new Float32Array(out, off, data.length).set(data);
  else for (let i = 0; i < data.length; i++) dv.setFloat32(off + i * 4, data[i], le);
  return out;
}

/** A copy of `buf` moved by `shift` world mm: the qform and sform offsets. */
export function shiftNifti(buf: ArrayBuffer, h: Nifti1Header, shift: readonly number[]): ArrayBuffer {
  const out = buf.slice(0);
  const dv = new DataView(out);
  for (let r = 0; r < 3; r++) {
    // qoffset at 268, the srow translations at 292, 308 and 324.
    for (const o of [268 + r * 4, 292 + r * 16]) dv.setFloat32(o, dv.getFloat32(o, h.little) + shift[r], h.little);
  }
  return out;
}

/** The header's forms and the affine NiiVue draws it with. For NIfTI-1 that is
 *  the qform when its code is the higher, else the sform, else the voxel sizes;
 *  for NIfTI-2 always the sform. */
function drawnForm(dv: DataView) {
  const little = [348, 540].includes(dv.getInt32(0, true));
  const size = dv.getInt32(0, little);
  if (size !== 348 && size !== 540) throw new Error("not a NIfTI file (bad sizeof_hdr)");
  const l = size === 348 ? NIFTI1_FORMS : NIFTI2_FORMS;
  const forms = headerForms(dv, l, little);
  const drawn =
    l === NIFTI2_FORMS || (forms.scode > 0 && forms.scode >= forms.qcode)
      ? forms.sform()
      : forms.qcode > 0
        ? forms.qform()
        : forms.scale();
  return { l, little, forms, drawn };
}

/** The voxel-to-world affine NiiVue draws a NIfTI-1 or NIfTI-2 header with. */
export function drawnAffine(buf: ArrayBuffer): Float64Array {
  return drawnForm(new DataView(buf)).drawn;
}

/**
 * A NIfTI-1 or NIfTI-2 `buf` moved by the world transform `m`: the affine NiiVue
 * draws it with becomes `m · affine`, written as the sform. The qform is dropped,
 * so every reader takes the sform.
 */
export function transformNifti(buf: ArrayBuffer, m: Float64Array): ArrayBuffer {
  const out = buf.slice(0);
  const dv = new DataView(out);
  const { l, little, forms, drawn } = drawnForm(dv);
  const affine = multiplyAffine(m, drawn);
  for (let i = 0; i < 12; i++) {
    if (l.float === 4) dv.setFloat32(l.srow + i * 4, affine[i], little);
    else dv.setFloat64(l.srow + i * 8, affine[i], little);
  }
  const setCode = (o: number, v: number) => (l.code === 2 ? dv.setInt16(o, v, little) : dv.setInt32(o, v, little));
  setCode(l.scode, Math.max(1, forms.qcode, forms.scode));
  setCode(l.qcode, 0);
  return out;
}

/** `file` moved by the world transform `m`, as an uncompressed NIfTI file. */
export async function transformNiftiFile(file: File, m: Float64Array): Promise<File> {
  return new File([transformNifti(await readNiftiBuffer(file), m)], file.name.replace(/\.gz$/i, ""));
}

/** `file` moved by `shift` world mm, as an uncompressed NIfTI file. */
export async function shiftNiftiFile(file: File, shift: readonly number[]): Promise<File> {
  const buf = await readNiftiBuffer(file);
  return new File([shiftNifti(buf, parseNifti1Header(buf), shift)], file.name.replace(/\.gz$/i, ""));
}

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
  // Column norms, not the diagonal: a rotated or transposed affine has zeros
  // on the diagonal.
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

/** A float32 3D volume, x fastest, as a NIfTI file named `<name>.nii`. */
export function float32NiftiFile(
  data: Float32Array,
  dims: [number, number, number],
  affine: Float64Array,
  name: string,
): File {
  const out = new ArrayBuffer(NIFTI_HEADER_BYTES + data.length * 4);
  writeNiftiHeader(new DataView(out), dims, affine, NIFTI_FLOAT32);
  new Float32Array(out, NIFTI_HEADER_BYTES).set(data);
  return new File([out], `${name}.nii`);
}

/** The first volume of a scalar NIfTI as float32 with its scaling applied. */
export function firstScalarVolume(
  buf: ArrayBuffer,
  name: string,
): { dims: [number, number, number]; data: Float32Array } {
  const h = parseNifti1Header(buf);
  const dims = spatialDims(h);
  const data = scalarValues(buf, h, dims[0] * dims[1] * dims[2]);
  if (data) return { dims, data };
  throw new Error(
    NIFTI_READERS[h.datatype]
      ? `${name}: NIfTI data is truncated`
      : `${name}: NIfTI datatype ${h.datatype} is not a scalar image`,
  );
}
