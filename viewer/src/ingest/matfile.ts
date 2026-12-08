// Minimal MATLAB level-5 MAT-file reader.
//
// Enough of the container to pull named scalars out of a study's
// Parameters.mat: numeric and char arrays, nested structs and cells, with the
// whole payload optionally zlib-compressed (which is what MATLAB writes by
// default, and what DecompressionStream("deflate") undoes).
//
// Level 7.3 files are HDF5, not this format at all, so they are refused by
// their version word rather than mis-parsed into plausible numbers.
//
// Reference: MathWorks "MAT-File Format", chapter 1, Level 5.

import { timedRead } from "./loadTrace";

/** One MATLAB array. `unsupported` keeps a class we can skip over intact,
 *  since its bytes still have to be stepped past to reach its siblings. */
export type MatValue =
  | { kind: "numeric"; dims: number[]; values: Float64Array }
  | { kind: "char"; dims: number[]; value: string }
  /** One map per element of the struct array, in column-major order. */
  | { kind: "struct"; dims: number[]; elements: Map<string, MatValue>[] }
  | { kind: "cell"; dims: number[]; elements: MatValue[] }
  | { kind: "unsupported"; dims: number[]; className: number };

/** Read every top-level variable of a MAT-file, keyed by its name. */
export function readMatFile(blob: Blob): Promise<Map<string, MatValue>> {
  return timedRead("mat", blob.size, () => parseMatFile(blob));
}

async function parseMatFile(blob: Blob): Promise<Map<string, MatValue>> {
  const buf = await blob.arrayBuffer();
  if (buf.byteLength < HEADER_BYTES + 8) {
    throw new Error("mat: too short to be a MAT-file");
  }
  const dv = new DataView(buf);
  const little = readEndian(dv);
  const version = dv.getUint16(124, little);
  if (version !== LEVEL_5_VERSION) {
    throw new Error(
      `mat: unsupported MAT-file version 0x${version.toString(16).padStart(4, "0")} ` +
        `(level 7.3 is an HDF5 container, not this format)`,
    );
  }

  const out = new Map<string, MatValue>();
  let pos = HEADER_BYTES;
  while (pos + 8 <= buf.byteLength) {
    const el = readTag(dv, pos, little);
    if (el.type === MI_COMPRESSED) {
      const inner = await inflate(buf.slice(el.start, el.start + el.length));
      readVariables(new DataView(inner), 0, inner.byteLength, little, out);
      // A compressed element carries its exact length and no padding.
      pos = el.start + el.length;
    } else {
      readVariables(dv, pos, el.next, little, out);
      pos = el.next;
    }
  }
  return out;
}

/**
 * A single finite number at a dotted path, e.g. `Par.CSI.nFreqEnc`.
 *
 * Null whenever the path is absent, is not a 1x1 numeric array, or holds a
 * non-finite value: a caller that cannot get the number it asked for must say
 * so rather than carry on with a default.
 */
export function matScalar(vars: Map<string, MatValue>, path: string): number | null {
  const v = matPath(vars, path);
  if (!v || v.kind !== "numeric" || v.values.length !== 1) return null;
  return Number.isFinite(v.values[0]) ? v.values[0] : null;
}

/** The value at a dotted path, walking the first element of each struct. */
export function matPath(vars: Map<string, MatValue>, path: string): MatValue | null {
  const parts = path.split(".");
  let cur = vars.get(parts[0]) ?? null;
  for (let i = 1; i < parts.length && cur; i++) {
    if (cur.kind !== "struct" || cur.elements.length === 0) return null;
    cur = cur.elements[0].get(parts[i]) ?? null;
  }
  return cur;
}

const HEADER_BYTES = 128;
const LEVEL_5_VERSION = 0x0100;

const MI_INT8 = 1;
const MI_UINT8 = 2;
const MI_INT16 = 3;
const MI_UINT16 = 4;
const MI_INT32 = 5;
const MI_UINT32 = 6;
const MI_SINGLE = 7;
const MI_DOUBLE = 9;
const MI_INT64 = 12;
const MI_UINT64 = 13;
const MI_MATRIX = 14;
const MI_COMPRESSED = 15;
const MI_UTF8 = 16;
const MI_UTF16 = 17;
const MI_UTF32 = 18;

const MX_CELL = 1;
const MX_STRUCT = 2;
const MX_OBJECT = 3;
const MX_CHAR = 4;

const BYTES_PER: Record<number, number> = {
  [MI_INT8]: 1,
  [MI_UINT8]: 1,
  [MI_UTF8]: 1,
  [MI_INT16]: 2,
  [MI_UINT16]: 2,
  [MI_UTF16]: 2,
  [MI_INT32]: 4,
  [MI_UINT32]: 4,
  [MI_UTF32]: 4,
  [MI_SINGLE]: 4,
  [MI_DOUBLE]: 8,
  [MI_INT64]: 8,
  [MI_UINT64]: 8,
};

/** A tag plus where its payload starts and where the next element begins. */
interface Element {
  type: number;
  start: number;
  length: number;
  next: number;
}

function readEndian(dv: DataView): boolean {
  // The two-character endian indicator reads as "IM" in the file's own order.
  const marker = dv.getUint16(126, true);
  if (marker === 0x4d49) return true;
  if (marker === 0x494d) return false;
  throw new Error("mat: not a MAT-file (no endian indicator)");
}

/** Read one data-element tag. Elements up to 4 bytes use the small format,
 *  which packs the length into the top half of the first word. */
function readTag(dv: DataView, pos: number, little: boolean): Element {
  const w0 = dv.getUint32(pos, little);
  const packed = (w0 >>> 16) & 0xffff;
  if (packed !== 0) {
    return { type: w0 & 0xffff, start: pos + 4, length: packed, next: pos + 8 };
  }
  const length = dv.getUint32(pos + 4, little);
  return { type: w0, start: pos + 8, length, next: pos + 8 + ceil8(length) };
}

const ceil8 = (n: number): number => (n + 7) & ~7;

/** Read the miMATRIX elements in `[pos, end)` into `out`. */
function readVariables(dv: DataView, pos: number, end: number, little: boolean, out: Map<string, MatValue>): void {
  while (pos + 8 <= end) {
    const el = readTag(dv, pos, little);
    if (el.type !== MI_MATRIX) break;
    const { name, value } = readMatrix(dv, el, little);
    if (name) out.set(name, value);
    pos = el.next;
  }
}

function readMatrix(dv: DataView, el: Element, little: boolean): { name: string; value: MatValue } {
  const end = el.start + el.length;
  let p = el.start;

  const flagsEl = readTag(dv, p, little);
  const className = readNumbers(dv, flagsEl, little)[0] & 0xff;
  p = flagsEl.next;
  const dimsEl = readTag(dv, p, little);
  const dims = Array.from(readNumbers(dv, dimsEl, little));
  p = dimsEl.next;
  const nameEl = readTag(dv, p, little);
  const name = readText(dv, nameEl, little);
  p = nameEl.next;

  const numel = dims.reduce((a, b) => a * b, 1);
  switch (className) {
    case MX_STRUCT: {
      const lenEl = readTag(dv, p, little);
      const fieldLen = readNumbers(dv, lenEl, little)[0];
      p = lenEl.next;
      const namesEl = readTag(dv, p, little);
      const fields = readFieldNames(dv, namesEl, fieldLen);
      p = namesEl.next;
      const elements: Map<string, MatValue>[] = [];
      for (let i = 0; i < numel; i++) {
        const m = new Map<string, MatValue>();
        for (const f of fields) {
          if (p + 8 > end) break;
          const sub = readTag(dv, p, little);
          m.set(f, readMatrix(dv, sub, little).value);
          p = sub.next;
        }
        elements.push(m);
      }
      return { name, value: { kind: "struct", dims, elements } };
    }
    case MX_CELL: {
      const elements: MatValue[] = [];
      for (let i = 0; i < numel && p + 8 <= end; i++) {
        const sub = readTag(dv, p, little);
        elements.push(readMatrix(dv, sub, little).value);
        p = sub.next;
      }
      return { name, value: { kind: "cell", dims, elements } };
    }
    case MX_CHAR: {
      const prEl = readTag(dv, p, little);
      return { name, value: { kind: "char", dims, value: readText(dv, prEl, little) } };
    }
    case MX_OBJECT:
      return { name, value: { kind: "unsupported", dims, className } };
    default: {
      const prEl = readTag(dv, p, little);
      if (!BYTES_PER[prEl.type]) {
        return { name, value: { kind: "unsupported", dims, className } };
      }
      return {
        name,
        value: { kind: "numeric", dims, values: readNumbers(dv, prEl, little) },
      };
    }
  }
}

/** Field names are a flat run of fixed-width, NUL-padded strings. */
function readFieldNames(dv: DataView, el: Element, width: number): string[] {
  if (!(width > 0)) return [];
  const out: string[] = [];
  for (let i = 0; i + width <= el.length; i += width) {
    let s = "";
    for (let k = 0; k < width; k++) {
      const c = dv.getUint8(el.start + i + k);
      if (c === 0) break;
      s += String.fromCharCode(c);
    }
    out.push(s);
  }
  return out;
}

function readNumbers(dv: DataView, el: Element, little: boolean): Float64Array {
  const size = BYTES_PER[el.type];
  if (!size) throw new Error(`mat: data type ${el.type} is not numeric`);
  const n = Math.floor(el.length / size);
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const o = el.start + i * size;
    switch (el.type) {
      case MI_INT8:
        out[i] = dv.getInt8(o);
        break;
      case MI_UINT8:
      case MI_UTF8:
        out[i] = dv.getUint8(o);
        break;
      case MI_INT16:
        out[i] = dv.getInt16(o, little);
        break;
      case MI_UINT16:
      case MI_UTF16:
        out[i] = dv.getUint16(o, little);
        break;
      case MI_INT32:
        out[i] = dv.getInt32(o, little);
        break;
      case MI_UINT32:
      case MI_UTF32:
        out[i] = dv.getUint32(o, little);
        break;
      case MI_SINGLE:
        out[i] = dv.getFloat32(o, little);
        break;
      case MI_DOUBLE:
        out[i] = dv.getFloat64(o, little);
        break;
      case MI_INT64:
        out[i] = Number(dv.getBigInt64(o, little));
        break;
      default:
        out[i] = Number(dv.getBigUint64(o, little));
        break;
    }
  }
  return out;
}

function readText(dv: DataView, el: Element, little: boolean): string {
  if (el.type === MI_UTF8) {
    const bytes = new Uint8Array(dv.buffer, dv.byteOffset + el.start, el.length);
    return new TextDecoder().decode(bytes);
  }
  let s = "";
  for (const c of readNumbers(dv, el, little)) s += String.fromCharCode(c);
  return s;
}

async function inflate(data: ArrayBuffer): Promise<ArrayBuffer> {
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate"));
  return await new Response(stream).arrayBuffer();
}
