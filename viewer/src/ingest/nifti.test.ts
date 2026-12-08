import { describe, expect, it } from "vitest";
import { classify } from "./classify";
import {
  drawnAffine,
  float32NiftiFile,
  NIFTI_HEADER_BYTES,
  niftiGrid,
  parseNifti1Header,
  readNiftiGrid,
  readNiftiHeadBuffer,
  shiftNifti,
  transformNifti,
  writeNiftiHeader,
} from "./nifti";
import { multiplyAffine } from "./affine";

const AFFINE = new Float64Array([0, -3, 0, 40, 2, 0, 0, -50, 0, 0, 4, -20, 0, 0, 0, 1]);

async function gzip(bytes: ArrayBuffer): Promise<ArrayBuffer> {
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream("gzip"));
  return new Response(stream).arrayBuffer();
}

describe("NIfTI-1 header", () => {
  it("writes the voxel sizes into pixdim[1..3] and the affine into the sform", async () => {
    const file = float32NiftiFile(Float32Array.from([1, 2, 3, 4, 5, 6]), [1, 2, 3], AFFINE, "vol");
    const buf = await file.arrayBuffer();
    const dv = new DataView(buf);
    expect([80, 84, 88].map((o) => dv.getFloat32(o, true))).toEqual([2, 3, 4]);
    const h = parseNifti1Header(buf);
    expect(h.dims.slice(0, 4)).toEqual([3, 1, 2, 3]);
    expect(Array.from(h.affine)).toEqual(Array.from(AFFINE));
    expect(Array.from(new Float32Array(buf, NIFTI_HEADER_BYTES))).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it("scales by pixdim[1..3] without an sform or a qform", () => {
    const buf = new ArrayBuffer(NIFTI_HEADER_BYTES);
    const dv = new DataView(buf);
    writeNiftiHeader(dv, [2, 2, 2], AFFINE, { code: 16, bits: 32 });
    dv.setInt16(254, 0, true); // no sform
    expect(Array.from(parseNifti1Header(buf).affine)).toEqual([2, 0, 0, 0, 0, 3, 0, 0, 0, 0, 4, 0, 0, 0, 0, 1]);
  });

  it("reads the header and its extensions from the start of a gzipped file", async () => {
    const buf = new ArrayBuffer(NIFTI_HEADER_BYTES + 32 + 4000);
    const dv = new DataView(buf);
    writeNiftiHeader(dv, [10, 10, 10], AFFINE, { code: 32, bits: 64 });
    dv.setFloat32(108, NIFTI_HEADER_BYTES + 32, true);
    dv.setUint8(348, 1);
    const head = await readNiftiHeadBuffer(new File([await gzip(buf)], "x.nii.gz"));
    expect(head.byteLength).toBe(NIFTI_HEADER_BYTES + 32);
    expect(parseNifti1Header(head).datatype).toBe(32);
  });

  it("files a gzipped complex NIfTI of any name as spectra", async () => {
    const buf = new ArrayBuffer(NIFTI_HEADER_BYTES + 64);
    writeNiftiHeader(new DataView(buf), [2, 2, 1, 2], AFFINE, { code: 32, bits: 64 });
    const [r] = await classify([new File([await gzip(buf)], "reco_deuterium.nii.gz")]);
    expect(r.category).toBe("spectra-nifti");
  });
});

describe("drawnAffine", () => {
  it("takes the qform when its code is the higher, else the sform", async () => {
    const buf = await float32NiftiFile(new Float32Array(8), [2, 2, 2], AFFINE, "v").arrayBuffer();
    const dv = new DataView(buf);
    dv.setFloat32(268, 100, true); // qoffset_x
    dv.setInt16(252, 1, true); // qform_code equal to the sform's
    expect(Array.from(drawnAffine(buf))).toEqual(Array.from(AFFINE));
    dv.setInt16(252, 2, true);
    expect(Array.from(drawnAffine(buf))).toEqual([2, 0, 0, 100, 0, 3, 0, 0, 0, 0, 4, 0, 0, 0, 0, 1]);
  });
});

describe("transformNifti", () => {
  it("writes m . affine as the sform and drops the qform", async () => {
    const buf = await float32NiftiFile(new Float32Array(8), [2, 2, 2], AFFINE, "v").arrayBuffer();
    const dv = new DataView(buf);
    dv.setInt16(252, 1, true); // a qform the transform would leave behind
    dv.setInt16(254, 0, true); // and no sform yet
    const m = new Float64Array([0, -1, 0, 5, 1, 0, 0, -2, 0, 0, 1, 3, 0, 0, 0, 1]);
    const out = transformNifti(buf, m);
    const h = parseNifti1Header(out);
    expect(new DataView(out).getInt16(252, true)).toBe(0);
    expect(Array.from(h.affine)).toEqual(Array.from(multiplyAffine(m, parseNifti1Header(buf).affine)));
    expect(new Float32Array(out, NIFTI_HEADER_BYTES)).toEqual(new Float32Array(buf, NIFTI_HEADER_BYTES));
  });

  it("moves the form NiiVue draws: the qform when its code is the higher", async () => {
    const buf = await float32NiftiFile(new Float32Array(8), [2, 2, 2], AFFINE, "v").arrayBuffer();
    const dv = new DataView(buf);
    dv.setInt16(252, 2, true); // qform_code above the sform's 1
    dv.setFloat32(268, 100, true); // qoffset_x
    const h = parseNifti1Header(
      transformNifti(buf, new Float64Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])),
    );
    // The qform: no rotation, the voxel sizes, the offset.
    expect(Array.from(h.affine)).toEqual([2, 0, 0, 100, 0, 3, 0, 0, 0, 0, 4, 0, 0, 0, 0, 1]);
  });

  it("writes the sform of a NIfTI-2 header in doubles, from its sform whatever the codes", () => {
    const buf = new ArrayBuffer(544);
    const dv = new DataView(buf);
    dv.setInt32(0, 540, true);
    dv.setInt32(344, 2, true); // qform_code above the sform's, which NiiVue ignores for NIfTI-2
    dv.setFloat64(376, 100, true); // qoffset_x
    dv.setInt32(348, 1, true); // sform_code
    [1, 0, 0, 5, 0, 1, 0, 6, 0, 0, 1, 7].forEach((v, i) => dv.setFloat64(400 + i * 8, v, true));
    const m = new Float64Array([0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    const out = new DataView(transformNifti(buf, m));
    expect(Array.from({ length: 12 }, (_, i) => out.getFloat64(400 + i * 8, true))).toEqual([
      0, -1, 0, -6, 1, 0, 0, 5, 0, 0, 1, 7,
    ]);
    expect([out.getInt32(344, true), out.getInt32(348, true)]).toEqual([0, 2]);
  });
});

describe("niftiGrid", () => {
  /** A NIfTI-2 header of a 5x6x7 grid with the sform `srow`, and four bytes of data. */
  function nifti2(srow: number[]): ArrayBuffer {
    const buf = new ArrayBuffer(548);
    const dv = new DataView(buf);
    dv.setInt32(0, 540, true);
    [3, 5, 6, 7, 1, 1, 1, 1].forEach((d, i) => dv.setBigInt64(16 + i * 8, BigInt(d), true));
    dv.setInt32(348, 1, true); // sform_code
    srow.forEach((v, i) => dv.setFloat64(400 + i * 8, v, true));
    return buf;
  }
  const SROW = [-2, 0, 0, 10, 0, 2, 0, -20, 0, 0, 3, 5];

  it("reads the grid of a NIfTI-2 header", () => {
    const g = niftiGrid(nifti2(SROW));
    expect(g.dims).toEqual([5, 6, 7]);
    expect(Array.from(g.affine)).toEqual([...SROW, 0, 0, 0, 1]);
  });

  it("reads the grid of a NIfTI-1 header as NiiVue draws it", async () => {
    const buf = await float32NiftiFile(new Float32Array(24), [2, 3, 4], AFFINE, "v").arrayBuffer();
    const g = niftiGrid(buf);
    expect(g.dims).toEqual([2, 3, 4]);
    expect(Array.from(g.affine)).toEqual(Array.from(drawnAffine(buf)));
  });

  it("reads the grid from the start of a plain or gzipped NIfTI-2 file", async () => {
    const buf = nifti2(SROW);
    for (const file of [new File([buf], "m.nii"), new File([await gzip(buf)], "m.nii.gz")]) {
      const g = await readNiftiGrid(file);
      expect(g.dims).toEqual([5, 6, 7]);
      expect(Array.from(g.affine)).toEqual([...SROW, 0, 0, 0, 1]);
    }
  });
});

describe("shiftNifti", () => {
  it("moves the sform and the qform offsets", async () => {
    const buf = await float32NiftiFile(new Float32Array(8), [2, 2, 2], AFFINE, "v").arrayBuffer();
    new DataView(buf).setFloat32(268, 5, true);
    const out = new DataView(shiftNifti(buf, parseNifti1Header(buf), [1, -2, 0.5]));
    expect([292, 308, 324].map((o) => out.getFloat32(o, true))).toEqual([41, -52, -19.5]);
    expect([268, 272, 276].map((o) => out.getFloat32(o, true))).toEqual([6, -2, 0.5]);
  });
});
