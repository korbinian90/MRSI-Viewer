// Reading the head of a DICOM file: the Part 10 magic, a parse of the leading
// bytes, and the Siemens SDI private block that carries the ISMRMRD meta XML
// FIRE attaches to every frame.

import dicomParser, { type DataSet } from "dicom-parser";
import { timedRead } from "./loadTrace";

export function isDicom(header: Uint8Array): boolean {
  if (header.length < 132) return false;
  return (
    header[128] === 0x44 && // 'D'
    header[129] === 0x49 && // 'I'
    header[130] === 0x43 && // 'C'
    header[131] === 0x4d // 'M'
  );
}

/** Parse the leading `maxBytes` of a file. A cut inside the data set yields
 *  the elements parsed before it. Null when the bytes are not readable DICOM. */
export async function parseDicomHead(file: File, maxBytes: number): Promise<DataSet | null> {
  let head: Uint8Array;
  try {
    const n = Math.min(file.size, maxBytes);
    head = new Uint8Array(await timedRead("dicom head", n, () => file.slice(0, n).arrayBuffer()));
  } catch {
    return null;
  }
  return isDicom(head) ? parseDicomBytes(head) : null;
}

/** Parse DICOM bytes, up to `untilTag` when given. A cut inside the data set
 *  yields the elements parsed before it; null when nothing could be parsed. */
export function parseDicomBytes(bytes: Uint8Array, untilTag?: string): DataSet | null {
  try {
    return dicomParser.parseDicom(bytes, untilTag ? { untilTag } : undefined);
  } catch (e: unknown) {
    return (e as { dataSet?: DataSet }).dataSet ?? null;
  }
}

/**
 * The ISMRMRD MetaAttributes XML FIRE attaches to a frame, from the Siemens
 * SDI private block of one per-frame functional group item.
 *
 * Layout:
 *   (5200,9230) PerFrameFunctionalGroupsSequence -> item
 *     -> private creator (0021,0010..00FF) LO = "SIEMENS MR SDI 02"   (byte B)
 *     -> (0021,BBFE) SQ -> item[0]
 *       -> (0021,BB84) UT = XML with <name>...</name><value>...</value>
 */
export function extractSdiXml(inner: DataSet | undefined): string | null {
  if (!inner) return null;
  let creatorByte: number | null = null;
  for (const tag in inner.elements) {
    if (!tag.startsWith("x0021")) continue;
    const lo = parseInt(tag.slice(5), 16);
    if (lo < 0x10 || lo > 0xff) continue;
    if (inner.string(tag) === "SIEMENS MR SDI 02") {
      creatorByte = lo;
      break;
    }
  }
  if (creatorByte == null) return null;

  const hex = (n: number) => n.toString(16).padStart(4, "0");
  const seqTag = `x0021${hex(creatorByte * 0x100 + 0xfe)}`;
  const xmlTag = `x0021${hex(creatorByte * 0x100 + 0x84)}`;
  const seq = inner.elements[seqTag];
  if (!seq?.items || seq.items.length === 0) return null;
  const child = seq.items[0].dataSet;
  if (!child) return null;
  const xmlEl = child.elements[xmlTag];
  if (!xmlEl) return null;
  const bytes = child.byteArray.subarray(xmlEl.dataOffset, xmlEl.dataOffset + xmlEl.length);
  try {
    return new TextDecoder("utf-8").decode(bytes);
  } catch {
    return null;
  }
}

/** The SDI XML of the first frame of a multi-frame object, or null. */
export function firstFrameSdiXml(ds: DataSet): string | null {
  return extractSdiXml(ds.elements["x52009230"]?.items?.[0]?.dataSet);
}

/** Parse the ISMRMRD MetaAttributes XML FIRE attaches to each image:
 *  `<meta><name>K</name><value>v1</value><value>v2</value></meta>...`. */
export function parseIsmrmrdMeta(xml: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const metaRe = /<meta>([\s\S]*?)<\/meta>/g;
  for (const m of xml.matchAll(metaRe)) {
    const name = m[1].match(/<name>([^<]*)<\/name>/)?.[1]?.trim();
    if (!name) continue;
    const values = [...m[1].matchAll(/<value>([^<]*)<\/value>/g)].map((v) => v[1].trim());
    out.set(name, values);
  }
  return out;
}
