// @vitest-environment node
import { describe, it, expect } from "vitest";
import { loadDmi, readNiftiMrsHeader, type DmiSidecar } from "./dmi";
import { parseNifti1Header } from "./nifti";
import { mmToCube } from "./spectra";
import { voxelSpectrum } from "./spectra";

// Build a tiny complex64 NIfTI-1 in memory: dims [X,Y,Z,T], data in NIfTI
// column-major (X fastest, T slowest), interleaved re/im float32.
function makeComplexNifti(
  X: number,
  Y: number,
  Z: number,
  T: number,
  fill: (x: number, y: number, z: number, t: number) => [number, number],
  srow?: number[][],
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
    for (let r = 0; r < 3; r++)
      for (let c = 0; c < 4; c++) dv.setFloat32(280 + r * 16 + c * 4, srow[r][c], true);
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
  return new File([buf], "reco.nii");
}

const META: DmiSidecar = {
  spectralWidthHz: 250,
  spectrometerFrequencyMhz: 18.9,
  referencePpm: 4.8,
  imagSign: 1,
};

describe("dmi loader", () => {
  it("parses a complex NIfTI header", async () => {
    const f = makeComplexNifti(2, 2, 2, 3, () => [0, 0]);
    const h = parseNifti1Header(await f.arrayBuffer());
    expect(h.datatype).toBe(32);
    expect(h.dims.slice(0, 5)).toEqual([4, 2, 2, 2, 3]);
  });

  it("zero-fills T to a power of two and reorders per voxel", async () => {
    // Only voxel (1,0,1) carries a signal: FID = [1, 2, 3] (real).
    const nii = makeComplexNifti(2, 2, 2, 3, (x, y, z, t) =>
      x === 1 && y === 0 && z === 1 ? [t + 1, 0] : [0, 0],
    );
    const { cube, baseImage } = await loadDmi(nii, META, "DMI");
    expect(cube.shape).toEqual([2, 2, 2, 4]); // 3 -> next pow2 4
    expect(cube.spectralWidthHz).toBe(250);
    expect(cube.referencePpm).toBe(4.8);

    // voxelSpectrum reads T=4 samples for (1,0,1); the imaginary part is 0 so
    // before the FFT re = [1,2,3,0]. After FFT the DC bin (sum) is 6.
    const sp = await voxelSpectrum(cube, 1, 0, 1);
    // Sum of the real spectrum equals T * fid[0] for a real DC-heavy signal;
    // simplest invariant: the transform preserved energy (non-zero somewhere).
    const power = sp.real.reduce((a, v) => a + v * v, 0) + sp.imag.reduce((a, v) => a + v * v, 0);
    expect(power).toBeGreaterThan(0);

    // Base image: 3D float32, dims match, and the signal voxel's total is
    // |1|+|2|+|3| = 6 while empty voxels are 0.
    const bh = parseNifti1Header(await baseImage.arrayBuffer());
    expect(bh.dims.slice(0, 4)).toEqual([3, 2, 2, 2]);
    expect(bh.datatype).toBe(16);
    const data = new Float32Array(await baseImage.arrayBuffer(), 352);
    expect(data[(1 * 2 + 0) * 2 + 1]).toBeCloseTo(6, 4); // voxel (1,0,1) at (z*Y+y)*X+x
    expect(data[0]).toBe(0); // voxel (0,0,0) empty
  });
});

describe("gzipped NIfTI (.nii.gz)", () => {
  /** gzip a buffer with the platform's own CompressionStream. */
  async function gzip(buf: ArrayBuffer): Promise<ArrayBuffer> {
    const cs = new CompressionStream("gzip");
    const stream = new Blob([buf]).stream().pipeThrough(cs);
    return await new Response(stream).arrayBuffer();
  }

  it("loads a gzipped complex cube the same as the uncompressed one", async () => {
    // The pipeline writes .nii.gz, so this is the only shape the offline
    // pipeline ever produces. Parsing the raw bytes yields "bad sizeof_hdr".
    const plain = makeComplexNifti(2, 2, 2, 3, (x, y, z, t) =>
      x === 1 && y === 0 && z === 1 ? [t + 1, 0] : [0, 0],
    );
    const gz = new File([await gzip(await plain.arrayBuffer())], "Spectra.nii.gz");

    const { cube } = await loadDmi(gz, META, "Spectra");

    expect(cube.shape).toEqual([2, 2, 2, 4]);
    expect(cube.spectralWidthHz).toBe(250);
  });
});

describe("frequency-domain cubes", () => {
  it("does not zero-pad a spectrum, which would stretch the ppm axis", async () => {
    // The pipeline writes Spectra*.nii.gz already transformed. Padding 3 -> 4
    // here would spread the same peaks over a wider apparent bandwidth.
    const nii = makeComplexNifti(2, 2, 2, 3, () => [1, 0]);
    const { cube } = await loadDmi(nii, { ...META, isTimeDomain: false }, "Spectra");
    expect(cube.shape).toEqual([2, 2, 2, 3]);
    expect(cube.isTimeDomain).toBe(false);
  });

  it("still pads a time-domain FID so the radix-2 FFT can run", async () => {
    const nii = makeComplexNifti(2, 2, 2, 3, () => [1, 0]);
    const { cube } = await loadDmi(nii, { ...META, isTimeDomain: true }, "DMI");
    expect(cube.shape).toEqual([2, 2, 2, 4]);
  });

  it("rescales a sidecar grid onto the padded length", async () => {
    // The sidecar describes the unpadded grid. Zero-filling interpolates by
    // Tpad/T, so the grid must move with it or ppmAxis uses the wrong centre.
    const nii = makeComplexNifti(2, 2, 2, 3, () => [1, 0]);
    const { cube } = await loadDmi(
      nii,
      { ...META, isTimeDomain: true, signalLength: 3, intervalA: 0, intervalB: 3 },
      "DMI",
    );
    expect(cube.shape[3]).toBe(4);
    expect(cube.grid).toMatchObject({ signal_length: 4, interval_a: 0, interval_b: 4 });
  });
});

describe("voxel picking must land on the voxel that is drawn", () => {
  // A 64x64x1 grid at 3.4375 mm whose affine
  // is a transpose (voxel X -> world A, voxel Y -> world R), not a diagonal.
  const SROW = [
    [0, 3.4375, 0, -110.5],
    [3.4375, 0, 0, -120.25],
    [0, 0, 111, -5.5],
  ];
  const mmOf = (x: number, y: number): [number, number, number] => [
    SROW[0][1] * y + SROW[0][3],
    SROW[1][0] * x + SROW[1][3],
    SROW[2][3],
  ];

  it("keeps a real affine so world mm round-trips to the same voxel", async () => {
    const nii = makeComplexNifti(64, 64, 1, 2, () => [1, 0], SROW);
    const { cube } = await loadDmi(nii, { ...META, isTimeDomain: false }, "Spectra");
    // Substituting a diagonal affine mirrored X: (12,37) read back as (51,37).
    expect(mmToCube(cube, mmOf(12, 37))).toEqual([12, 37, 0]);
    expect(mmToCube(cube, mmOf(51, 33))).toEqual([51, 33, 0]);
    for (const [x, y] of [[0, 0], [63, 0], [0, 63], [63, 63], [24, 24]]) {
      expect(mmToCube(cube, mmOf(x, y))?.map((v) => v + 0)).toEqual([x, y, 0]);
    }
  });

  it("still rebuilds the DMI 1 mm placeholder affine", async () => {
    const nii = makeComplexNifti(18, 18, 17, 4, () => [1, 0]);
    const { cube } = await loadDmi(nii, META, "DMI");
    const a = cube.voxelToRasMm!;
    // 220 mm across 18 voxels, not the 1 mm the file claims.
    expect(Math.abs(a[0])).toBeCloseTo(220 / 18, 6);
  });
});

describe("geometry of a NIfTI without an sform", () => {
  /** A header with qform_code 1 and the given pixdim[0..3], quaternion (b, c, d) and offsets. */
  function qformHeader(pixdim: number[], quatern: number[], qoffset: number[], srow?: number[][]): ArrayBuffer {
    const buf = new ArrayBuffer(352);
    const dv = new DataView(buf);
    dv.setInt32(0, 348, true);
    [3, 2, 2, 2].forEach((v, i) => dv.setInt16(40 + 2 * i, v, true));
    dv.setInt16(70, 16, true);
    pixdim.forEach((v, i) => dv.setFloat32(76 + 4 * i, v, true));
    dv.setFloat32(108, 352, true);
    dv.setInt16(252, 1, true);
    quatern.forEach((v, i) => dv.setFloat32(256 + 4 * i, v, true));
    qoffset.forEach((v, i) => dv.setFloat32(268 + 4 * i, v, true));
    if (srow) {
      dv.setInt16(254, 1, true);
      srow.flat().forEach((v, i) => dv.setFloat32(280 + 4 * i, v, true));
    }
    return buf;
  }
  const rows = (a: Float64Array) => [0, 1, 2].map((r) => Array.from(a.slice(r * 4, r * 4 + 4)));

  // The fields nibabel 5.4 writes for a qform-only file, and the affine it reads back.
  const OBLIQUE = {
    pixdim: [1, 4.4, 4.4, 4.5],
    quatern: [-0.05, -0.3, 0.95],
    qoffset: [100.5, 110.25, -4.5],
    affine: [
      [-4.334, -0.459142, -0.618419, 100.5],
      [0.723142, -3.564, -2.53318, 110.25],
      [-0.231324, -2.539113, 3.6675, -4.5],
    ],
  };
  const CASES = [
    ["an oblique grid", OBLIQUE],
    [
      "a left-handed grid, qfac -1",
      {
        pixdim: [-1, 4.4, 4.4, 4.5],
        quatern: [-0.95, 0.05, -0.02],
        qoffset: [100.5, 110.25, -4.5],
        affine: [
          [4.37448, -0.363867, -0.309407, 100.5],
          [-0.472133, -3.54552, -2.620733, 110.25],
          [0.031869, -2.580095, 3.645, -4.5],
        ],
      },
    ],
    [
      "a half turn, where the quaternion has no real part",
      {
        pixdim: [1, 2, 3, 4],
        quatern: [0, 0, 1],
        qoffset: [10, 20, -30],
        affine: [
          [-2, 0, 0, 10],
          [0, -3, 0, 20],
          [0, 0, 4, -30],
        ],
      },
    ],
  ] as const;

  it.each(CASES)("reads the qform of %s as nibabel does", (_, c) => {
    const got = rows(parseNifti1Header(qformHeader([...c.pixdim], [...c.quatern], [...c.qoffset])).affine);
    got.flat().forEach((v, i) => expect(v).toBeCloseTo(c.affine.flat()[i], 4));
  });

  it("takes the sform when the file has both", () => {
    const srow = [
      [0, 3.4375, 0, -110.5],
      [3.4375, 0, 0, -120.25],
      [0, 0, 111, -5.5],
    ];
    const h = parseNifti1Header(qformHeader(OBLIQUE.pixdim, OBLIQUE.quatern, OBLIQUE.qoffset, srow));
    rows(h.affine)
      .flat()
      .forEach((v, i) => expect(v).toBeCloseTo(srow.flat()[i], 3));
  });
});

describe("readNiftiMrsHeader", () => {
  async function gzip(buf: ArrayBuffer): Promise<ArrayBuffer> {
    const stream = new Blob([buf]).stream().pipeThrough(new CompressionStream("gzip"));
    return await new Response(stream).arrayBuffer();
  }

  /** A NIfTI-MRS file: an ecode-44 extension before `dataBytes` of payload. */
  function niftiMrs(dataBytes: number): ArrayBuffer {
    const json = JSON.stringify({
      SpectrometerFrequency: [297.22],
      ResonantNucleus: ["1H"],
      ConversionMethod: "deepMRSI",
      ProcessingApplied: [
        { Program: "deepMRSI", Version: "0.1", Method: "Coil combination", Details: "MUSICAL" },
      ],
    });
    const payload = new TextEncoder().encode(json);
    const esize = Math.ceil((8 + payload.length) / 16) * 16;
    const voxOffset = 352 + esize;
    const buf = new ArrayBuffer(voxOffset + dataBytes);
    const dv = new DataView(buf);
    dv.setInt32(0, 348, true);
    dv.setInt16(40, 4, true);
    dv.setInt16(42, 2, true);
    dv.setInt16(44, 2, true);
    dv.setInt16(46, 1, true);
    dv.setInt16(48, 4, true);
    dv.setInt16(70, 32, true);
    dv.setInt16(72, 64, true);
    dv.setFloat32(92, 360e-6, true); // pixdim[4] = dwell time
    dv.setFloat32(108, voxOffset, true);
    dv.setUint8(348, 1); // extension present
    dv.setInt32(352, esize, true);
    dv.setInt32(356, 44, true);
    new Uint8Array(buf, 360, payload.length).set(payload);
    return buf;
  }

  it("reads the ecode-44 provenance from a gzipped file", async () => {
    const gz = new File([await gzip(niftiMrs(1024))], "Spectra.mrs.nii.gz");
    const h = await readNiftiMrsHeader(gz);
    expect(h?.spectrometerFrequencyMhz).toBe(297.22);
    expect(h?.dwelltimeNs).toBeCloseTo(360000, 0);
    expect(h?.conversionMethod).toBe("deepMRSI");
    expect(h?.processingApplied?.[0]).toMatchObject({ Method: "Coil combination", Version: "0.1" });
  });

  it("does not inflate the cube to read the header", async () => {
    // A full-grid companion is hundreds of MB; a second full inflate while the
    // cube holds the memory fails, and provenance then silently falls back.
    const big = new File([await gzip(niftiMrs(8 * 1024 * 1024))], "Spectra.mrs.nii.gz");
    let maxEnd = 0;
    const watched = new Proxy(big, {
      get(target, prop, receiver) {
        if (prop === "slice") {
          return (start: number, end: number) => {
            maxEnd = Math.max(maxEnd, end);
            return target.slice(start, end);
          };
        }
        const v = Reflect.get(target, prop, receiver);
        return typeof v === "function" ? v.bind(target) : v;
      },
    });
    const h = await readNiftiMrsHeader(watched);
    expect(h?.processingApplied).toHaveLength(1);
    expect(maxEnd).toBeLessThanOrEqual(256 * 1024);
  });
});

describe("degenerate geometry is rejected, not silently accepted", () => {
  it("leaves rasMmToVoxel null when the affine is singular", async () => {
    // A zero third row: the old local inverter returned the identity here, so
    // world mm were read straight off as voxel indices instead of falling back.
    const singular = [
      [0, 3.4375, 0, -110.5],
      [3.4375, 0, 0, -120.25],
      [0, 0, 0, -5.5],
    ];
    const nii = makeComplexNifti(64, 64, 1, 2, () => [1, 0], singular);
    const { cube } = await loadDmi(nii, { ...META, isTimeDomain: false }, "Spectra");
    expect(cube.rasMmToVoxel).toBeNull();
    expect(mmToCube(cube, [0, 0, 0])).toBeNull();
  });
});
