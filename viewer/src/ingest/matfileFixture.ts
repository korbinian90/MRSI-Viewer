// Level-5 MAT-file writer, for tests only - nothing in the app imports it.
//
// The reader in matfile.ts is the thing under test, so its fixtures have to
// come from an independent encoder rather than from a round-trip through the
// reader's own assumptions. It emits what MATLAB emits: long tags for the
// bulk, the small-data format for anything four bytes or under, every element
// padded to eight.

/** Bytes backed by a plain ArrayBuffer, which is what Blob and File accept. */
type Bytes = Uint8Array<ArrayBuffer>;

export type FixtureValue =
  | number
  | number[]
  | string
  | { [field: string]: FixtureValue };

/** Serialise named variables as an uncompressed level-5 MAT-file. */
export function writeMatFile(vars: Record<string, FixtureValue>): Bytes {
  const body = concat(Object.entries(vars).map(([name, v]) => matrix(name, v)));
  return concat([header(), body]);
}

/** The same file with its payload in a single miCOMPRESSED element, which is
 *  what MATLAB writes by default. */
export async function writeCompressedMatFile(
  vars: Record<string, FixtureValue>,
): Promise<Bytes> {
  const body = concat(Object.entries(vars).map(([name, v]) => matrix(name, v)));
  const stream = new Blob([body])
    .stream()
    .pipeThrough(new CompressionStream("deflate"));
  const packed = new Uint8Array(await new Response(stream).arrayBuffer());
  // A compressed element carries its exact length and is not padded.
  const tagged = new Uint8Array(8 + packed.length);
  const dv = new DataView(tagged.buffer);
  dv.setUint32(0, MI_COMPRESSED, true);
  dv.setUint32(4, packed.length, true);
  tagged.set(packed, 8);
  return concat([header(), tagged]);
}

const MI_INT8 = 1;
const MI_UINT16 = 4;
const MI_INT32 = 5;
const MI_UINT32 = 6;
const MI_DOUBLE = 9;
const MI_MATRIX = 14;
const MI_COMPRESSED = 15;

const MX_STRUCT = 2;
const MX_CHAR = 4;
const MX_DOUBLE = 6;

function header(): Bytes {
  const h = new Uint8Array(128);
  const text = "MATLAB 5.0 MAT-file, written by matfileFixture.ts";
  for (let i = 0; i < 116; i++) h[i] = i < text.length ? text.charCodeAt(i) : 0x20;
  new DataView(h.buffer).setUint16(124, 0x0100, true);
  h[126] = 0x49; // "I"
  h[127] = 0x4d; // "M"
  return h;
}

function matrix(name: string, v: FixtureValue): Bytes {
  let className: number;
  let dims: number[];
  let body: Uint8Array[];
  if (typeof v === "number" || Array.isArray(v)) {
    const values = typeof v === "number" ? [v] : v;
    className = MX_DOUBLE;
    dims = [1, values.length];
    body = [element(MI_DOUBLE, doubles(values))];
  } else if (typeof v === "string") {
    className = MX_CHAR;
    dims = [1, v.length];
    body = [element(MI_UINT16, uint16s([...v].map((c) => c.charCodeAt(0))))];
  } else {
    const fields = Object.keys(v);
    const width = Math.max(1, ...fields.map((f) => f.length + 1));
    className = MX_STRUCT;
    dims = [1, 1];
    body = [
      element(MI_INT32, int32s([width])),
      element(MI_INT8, fieldNames(fields, width)),
      ...fields.map((f) => matrix("", v[f])),
    ];
  }
  const flags = new Uint8Array(8);
  new DataView(flags.buffer).setUint32(0, className, true);
  return element(
    MI_MATRIX,
    concat([
      element(MI_UINT32, flags),
      element(MI_INT32, int32s(dims)),
      element(MI_INT8, ascii(name)),
      ...body,
    ]),
  );
}

function element(type: number, payload: Uint8Array): Bytes {
  if (payload.length > 0 && payload.length <= 4) {
    const out = new Uint8Array(8);
    const dv = new DataView(out.buffer);
    dv.setUint16(0, type, true);
    dv.setUint16(2, payload.length, true);
    out.set(payload, 4);
    return out;
  }
  const out = new Uint8Array(8 + ((payload.length + 7) & ~7));
  const dv = new DataView(out.buffer);
  dv.setUint32(0, type, true);
  dv.setUint32(4, payload.length, true);
  out.set(payload, 8);
  return out;
}

function fieldNames(fields: string[], width: number): Bytes {
  const out = new Uint8Array(fields.length * width);
  fields.forEach((f, i) => out.set(ascii(f), i * width));
  return out;
}

function ascii(s: string): Bytes {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

function doubles(values: number[]): Bytes {
  const out = new Uint8Array(values.length * 8);
  const dv = new DataView(out.buffer);
  values.forEach((v, i) => dv.setFloat64(i * 8, v, true));
  return out;
}

function int32s(values: number[]): Bytes {
  const out = new Uint8Array(values.length * 4);
  const dv = new DataView(out.buffer);
  values.forEach((v, i) => dv.setInt32(i * 4, v, true));
  return out;
}

function uint16s(values: number[]): Bytes {
  const out = new Uint8Array(values.length * 2);
  const dv = new DataView(out.buffer);
  values.forEach((v, i) => dv.setUint16(i * 2, v, true));
  return out;
}

function concat(parts: Uint8Array[]): Bytes {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
