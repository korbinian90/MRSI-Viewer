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

/** A File holding `all`. */
export function fileFromBytes(name: string, all: Uint8Array): File {
  return new File([all as BlobPart], name);
}

/** One slice of a classic MR Image object. `ipp` and `iop` are DICOM LPS,
 *  `spacing` is [row, column] in mm. */
export function classicImageSlice(o: {
  ipp: number[];
  iop?: number[];
  spacing: [number, number];
  thickness: number;
  rows: number;
  cols: number;
  name?: string;
}): File {
  const dataset = bytes(
    el(0x0008, 0x0016, "UI", ascii("1.2.840.10008.5.1.4.1.1.4\0")),
    el(0x0018, 0x0050, "DS", ascii(String(o.thickness))),
    el(0x0020, 0x0032, "DS", ascii(o.ipp.join("\\"))),
    el(0x0020, 0x0037, "DS", ascii((o.iop ?? [1, 0, 0, 0, 1, 0]).join("\\"))),
    el(0x0028, 0x0010, "US", u16(o.rows)),
    el(0x0028, 0x0011, "US", u16(o.cols)),
    el(0x0028, 0x0030, "DS", ascii(o.spacing.join("\\"))),
  );
  return fileFromBytes(o.name ?? `image_${o.ipp[2]}.IMA`, part10(dataset));
}
