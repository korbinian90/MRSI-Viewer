import { describe, it, expect } from "vitest";
import { fieldAtMm } from "./b0Display";
import { B0_REFERENCE, fieldMapFromB0Reference, isB0ReferenceName, peakSearch, signalImage } from "./b0Reference";
import { AFFINE, storedCube } from "./cubeFixture";
import { parseNifti1Header } from "./nifti";
import type { SpectraCube } from "./spectra";

type Line = [amplitude: number, hz: number, phase: number, decayPerS: number];

/** The autocorrelation of a two-channel reference scan with water at `hz`,
 *  Hann-tapered below 16 points. */
function autocorrelation(points: number, dwellS: number, hz: number): [number, number][] {
  const channels: Line[][] = [
    [
      [3, hz, 0.4, 20],
      [0.5, hz - 190, 1.1, 40],
    ],
    [[2, hz + 4, -1.3, 25]],
  ];
  const r = Array.from({ length: points }, (): [number, number] => [0, 0]);
  for (const lines of channels) {
    const y = Array.from({ length: points }, (_, k) => {
      const w = points < 16 ? 0.5 * (1 - Math.cos((2 * Math.PI * (k + 1)) / (points + 1))) : 1;
      let [re, im] = [0, 0];
      for (const [a, f, p, d] of lines) {
        const size = w * a * Math.exp(-d * k * dwellS);
        re += size * Math.cos(p + 2 * Math.PI * f * k * dwellS);
        im += size * Math.sin(p + 2 * Math.PI * f * k * dwellS);
      }
      return [re, im];
    });
    for (let d = 0; d < points; d++) {
      for (let k = 0; k + d < points; k++) {
        const [a, b] = [y[k + d], y[k]];
        r[d][0] += a[0] * b[0] + a[1] * b[1];
        r[d][1] += a[1] * b[0] - a[0] * b[1];
      }
    }
  }
  return r;
}

// B0 in Hz that the pipeline's _peak_B0 finds in the FIDs of autocorrelation().
const SCANS = [
  {
    scan: "7T",
    points: 22,
    dwellUs: 360,
    larmorHz: 297.223152e6,
    b0: [
      [37.3, 38.11853537443111],
      [-121.6, -120.78110122127924],
      [900, 445],
    ],
  },
  {
    scan: "3T",
    points: 7,
    dwellUs: 1060,
    larmorHz: 123.231706e6,
    b0: [
      [37.3, 42.53949652777778],
      [-121.6, -116.36061658706035],
      [900, -38.15542585386943],
    ],
  },
];

describe("peakSearch", () => {
  it.each(SCANS)("finds the B0 of the pipeline, $scan", ({ points, dwellUs, larmorHz, b0 }) => {
    const search = peakSearch(points, dwellUs * 1e-6, larmorHz);
    for (const [hz, expected] of b0) {
      const fid = Float32Array.from(autocorrelation(points, dwellUs * 1e-6, hz).flat());
      // The pipeline adds up in single precision.
      expect(Math.abs(search(fid, 0) - expected)).toBeLessThan(0.02);
    }
  });

  it("ignores zeros at the end of the FID", () => {
    const fid = autocorrelation(7, 1060e-6, 37.3).flat();
    const padded = [...fid, ...new Array(18).fill(0)];
    expect(peakSearch(16, 1060e-6, 123e6)(padded, 0)).toBeCloseTo(peakSearch(7, 1060e-6, 123e6)(fid, 0), 6);
  });

  it("has no value without signal, and needs two points and a window", () => {
    expect(peakSearch(4, 1e-3, 123e6)(new Float32Array(8), 0)).toBeNaN();
    expect(() => peakSearch(1, 1e-3, 123e6)).toThrow();
    expect(() => peakSearch(4, 1e-3, 0)).toThrow();
  });
});

describe("fieldMapFromB0Reference", () => {
  const { points, larmorHz } = SCANS[1];
  const FIELD = [37.3, -121.6];
  const reference = (perSliceFiles: boolean): SpectraCube => ({
    ...storedCube(
      [2, 3, 2, points],
      // Water at another frequency in one voxel, none in another.
      (x, y, z, t) =>
        x === 0 && y === 0 && z === 0
          ? [0, 0]
          : autocorrelation(points, 1060e-6, FIELD[x === 1 && y === 2 && z === 1 ? 1 : 0])[t],
      { timeDomain: true, perSliceFiles, dataOffset: 12 },
    ),
    name: B0_REFERENCE,
    spectralWidthHz: 943.396,
    spectrometerFrequencyMhz: larmorHz / 1e6,
  });
  // The header of Spectra keeps the dwell time unrounded.
  const spectra = { name: "Spectra", spectralWidthHz: 940.026 } as SpectraCube;

  it.each([true, false])("gives the field at the voxels of the series (one file per slice: %s)", async (perSlice) => {
    const map = await fieldMapFromB0Reference(reference(perSlice), spectra, null);
    const at = (x: number, y: number, z: number) => {
      const mm = [AFFINE[0] * x + AFFINE[3], AFFINE[5] * y + AFFINE[7], AFFINE[10] * z + AFFINE[11]] as const;
      const field = fieldAtMm(map, [...mm]);
      return field.ok ? field.hz : NaN;
    };
    expect(map.dims).toEqual([2, 3, 2]);
    expect(map.hz[0]).toBeNaN();
    expect(at(1, 2, 1)).toBeCloseTo(-116.36, 1);
    expect(at(0, 2, 1)).toBeCloseTo(42.54, 1);
    expect(at(1, 2, 0)).toBeCloseTo(42.54, 1);
  });

  it("refuses another dwell time than that of the spectra, or none", async () => {
    const other = { ...spectra, spectralWidthHz: 1000 };
    await expect(fieldMapFromB0Reference(reference(false), other, null)).rejects.toThrow("dwell time");
    await expect(fieldMapFromB0Reference(reference(false), undefined, null)).rejects.toThrow("Spectra");
  });

  it("stops when the result is not needed any more", async () => {
    await expect(fieldMapFromB0Reference(reference(false), spectra, null, () => true)).rejects.toThrow("stopped");
  });
});

describe("signalImage", () => {
  const cube = (opts: { timeDomain: boolean }) =>
    storedCube(
      [2, 3, 2, 4],
      (x, y, z, t) => (t === 0 ? [3 * (1 + x + 2 * y + 6 * z), 4 * (1 + x + 2 * y + 6 * z)] : [1e6, 0]),
      opts,
    );
  const data = async (c: SpectraCube) => {
    const buf = await (await signalImage(c))!.arrayBuffer();
    return Array.from(new Float32Array(buf, parseNifti1Header(buf).voxOffset));
  };

  it("is the size of the first point, x fastest", async () => {
    expect(await data(cube({ timeDomain: true }))).toEqual(Array.from({ length: 12 }, (_, i) => 5 * (i + 1)));
  });

  it("takes the root of B0Reference, whose first point is a power", async () => {
    const image = await data({ ...cube({ timeDomain: true }), name: B0_REFERENCE });
    expect(image[3]).toBeCloseTo(Math.sqrt(20), 5);
  });

  it("needs an FID and its geometry", async () => {
    expect(await signalImage(cube({ timeDomain: false }))).toBeNull();
    expect(await signalImage({ ...cube({ timeDomain: true }), voxelToRasMm: null })).toBeNull();
  });
});

it("recognises the series name under a protocol prefix only", () => {
  expect(["B0Reference", "csi_fid_B0Reference"].map(isB0ReferenceName)).toEqual([true, true]);
  expect(["B0map_Hz", "B0Reference_old", "xB0Reference"].map(isB0ReferenceName)).toEqual([false, false, false]);
});
