// Explicit-VR little-endian DICOM writing for test fixtures, just enough for
// the loaders.

export function bytes(...parts: number[][]): number[] {
  return ([] as number[]).concat(...parts);
}
export function u16(v: number): number[] {
  return [v & 0xff, (v >> 8) & 0xff];
}
export function u32(v: number): number[] {
  return [v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, (v >> 24) & 0xff];
}
export function ascii(s: string): number[] {
  // DICOM string values must have even length.
  const padded = s.length % 2 === 0 ? s : s + " ";
  return [...padded].map((c) => c.charCodeAt(0));
}
/** Short-form element: tag, VR, 16-bit length. */
export function el(group: number, elem: number, vr: string, value: number[]): number[] {
  return bytes(u16(group), u16(elem), ascii(vr), u16(value.length), value);
}
/** Long-form element (SQ and friends): tag, VR, 2 reserved, 32-bit length. */
export function elLong(group: number, elem: number, vr: string, value: number[]): number[] {
  return bytes(u16(group), u16(elem), ascii(vr), [0, 0], u32(value.length), value);
}
export function sqItem(value: number[]): number[] {
  return bytes(u16(0xfffe), u16(0xe000), u32(value.length), value);
}
/** A sequence holding exactly one item. */
export function sq1(group: number, elem: number, inner: number[]): number[] {
  return elLong(group, elem, "SQ", sqItem(inner));
}

/** Part 10 file: preamble, "DICM", a minimal meta group, then `dataset`. */
export function part10(dataset: number[]): Uint8Array {
  const ts = "1.2.840.10008.1.2.1\0"; // Explicit VR Little Endian
  const tsEl = el(0x0002, 0x0010, "UI", ascii(ts));
  const meta = bytes(el(0x0002, 0x0000, "UL", u32(tsEl.length)), tsEl);
  return Uint8Array.from(bytes(new Array(128).fill(0), ascii("DICM"), meta, dataset));
}

/** A File the loaders can slice. jsdom's Blob.slice() has no arrayBuffer(),
 *  so the File is backed structurally. */
export function fileFromBytes(name: string, all: Uint8Array): File {
  return {
    name,
    size: all.length,
    slice: (start: number, end: number) => ({
      arrayBuffer: async () => all.slice(start, end).buffer,
    }),
  } as unknown as File;
}
