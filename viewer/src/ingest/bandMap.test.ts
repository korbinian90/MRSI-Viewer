import { describe, it, expect } from "vitest";
import { parseNifti1Header } from "./nifti";
import { b0ShiftPpm, shiftSpectrum } from "./b0Display";
import { voxelSpectrum } from "./spectra";
import { AFFINE, storedCube } from "./cubeFixture";
import { bandArea, bandPoints, buildBandMap } from "./bandMap";

// The fixture's axis: 64 points over 800 Hz at 100 MHz, 4.7 ppm at point 32,
// ppm falling with the index: ppm[k] = 4.7 - (k - 32) * 0.125.
const T = 64;
const STEP = 0.125;
const pointOf = (ppm: number) => 32 + (4.7 - ppm) / STEP;

async function mapData(file: File): Promise<{ dims: number[]; data: Float32Array }> {
  const buf = await file.arrayBuffer();
  const hdr = parseNifti1Header(buf);
  return { dims: hdr.dims, data: new Float32Array(buf, hdr.voxOffset) };
}

describe("bandPoints", () => {
  const cube = storedCube([1, 1, 1, T], () => [0, 0]);

  it("takes the points whose ppm lies in the band, in either order of its ends", () => {
    // 2.3 .. 2.1 ppm are points 51.2 .. 52.8: point 52 alone.
    expect(bandPoints(cube, [2.3, 2.1])).toEqual([52, 53]);
    expect(bandPoints(cube, [2.1, 2.3])).toEqual([52, 53]);
    // Ends on points count: 4.7 .. 4.2 ppm are points 32 .. 36.
    expect(bandPoints(cube, [4.7, 4.2])).toEqual([32, 37]);
  });

  it("takes the nearest point for a band between two points, and cuts to the axis", () => {
    expect(bandPoints(cube, [2.26, 2.24])).toEqual([52, 53]);
    expect(bandPoints(cube, [20, 8.0])).toEqual([0, 6]);
    expect(bandPoints(cube, [-10, -20])).toBeNull();
    // A narrow band just past either end of the axis (8.7 .. -3.175 ppm) reads nothing.
    expect(bandPoints(cube, [8.72, 8.71])).toBeNull();
    expect(bandPoints(cube, [-3.2, -3.21])).toBeNull();
    expect(bandPoints(cube, [8.7, 8.69])).toEqual([0, 1]);
    expect(bandPoints(cube, [NaN, 1])).toBeNull();
  });
});

describe("bandArea", () => {
  const re = Float32Array.from({ length: 8 }, (_, k) => 1 + k);
  const im = new Float32Array(8);

  it("sums the component over the band times the point spacing", () => {
    expect(bandArea(re, im, [2, 5], "real", 0, false, 0.5)).toBeCloseTo((3 + 4 + 5) * 0.5, 6);
    // Phase pi turns the real part over; magnitude does not care.
    expect(bandArea(re, im, [2, 5], "real", Math.PI, false, 0.5)).toBeCloseTo(-(3 + 4 + 5) * 0.5, 5);
    expect(
      bandArea(
        re,
        Float32Array.from(re, (v) => -v),
        [0, 1],
        "abs",
        0,
        false,
        1,
      ),
    ).toBeCloseTo(Math.SQRT2, 6);
  });

  it("removes the straight line through the band's ends", () => {
    // A ramp is its own baseline.
    expect(bandArea(re, im, [1, 7], "real", 0, true, 1)).toBeCloseTo(0, 5);
    // A peak of 10 on a ramp keeps its 10.
    const peaked = Float32Array.from(re);
    peaked[4] += 10;
    expect(bandArea(peaked, im, [1, 7], "real", 0, true, 1)).toBeCloseTo(10, 5);
    // One point is its own baseline, as two points are: no contrast from the point count alone.
    expect(bandArea(re, im, [3, 4], "real", 0, true, 1)).toBe(0);
    expect(bandArea(re, im, [3, 5], "real", 0, true, 1)).toBe(0);
  });
});

describe("buildBandMap", () => {
  it("finds a peak at the ppm it sits at, not mirrored", async () => {
    // A peak at 2.2 ppm in voxel 0; a reversed axis would put it at 7.2 ppm.
    const k = pointOf(2.2);
    expect(k).toBe(52);
    const cube = storedCube([2, 1, 1, T], (x, _y, _z, t) => [x === 0 && t === k ? 8 : 0, 0]);
    const at = async (band: [number, number]) =>
      (
        await mapData(
          (await buildBandMap(cube, { affine: AFFINE, band, component: "real", phase: 0, baseline: false })).file,
        )
      ).data;
    const naa = await at([2.3, 2.1]);
    expect(naa[0]).toBeCloseTo(8 * STEP, 6);
    expect(naa[1]).toBe(0);
    expect((await at([7.3, 7.1]))[0]).toBe(0);
  });

  it("finds a peak at its ppm when ppm rises with the index, as the pipeline's NIfTI stores it", async () => {
    // ppm[k] = 4.7 + (k - 32) * 0.125: 2.2 ppm is point 12, its mirror 7.2 ppm point 52.
    const k = 32 - (4.7 - 2.2) / STEP;
    expect(k).toBe(12);
    const cube = { ...storedCube([1, 1, 1, T], (_x, _y, _z, t) => [t === k ? 8 : 0, 0]), ppmIncreasesWithIndex: true };
    expect(bandPoints(cube, [2.3, 2.1])).toEqual([12, 13]);
    const at = async (band: [number, number]) =>
      (
        await mapData(
          (await buildBandMap(cube, { affine: AFFINE, band, component: "real", phase: 0, baseline: false })).file,
        )
      ).data[0];
    expect(await at([2.3, 2.1])).toBeCloseTo(8 * STEP, 6);
    expect(await at([7.3, 7.1])).toBe(0);
  });

  it("writes a 3D map with the cube's geometry, and honours mask and log", async () => {
    const cube = storedCube([3, 2, 2, T], (x, y, z) => [x + 10 * y + 100 * z - 1, 0]);
    const mask = Uint8Array.from({ length: 12 }, (_, i) => (i === 5 ? 0 : 1));
    const { file, offAxis } = await buildBandMap(cube, {
      affine: AFFINE,
      band: [4.7, 4.2],
      component: "real",
      phase: 0,
      baseline: false,
      log: true,
      mask,
    });
    const { dims, data } = await mapData(file);
    expect(dims.slice(1, 4)).toEqual([3, 2, 2]);
    expect(dims[0]).toBe(3);
    expect(Array.from(parseNifti1Header(await file.arrayBuffer()).affine)).toEqual(Array.from(AFFINE));
    expect(offAxis).toBe(0);
    // Voxel (x, y, z) at index x + 3y + 6z holds a constant x + 10y + 100z - 1 over 5 points.
    expect(data[0]).toBeNaN(); // area -0.625: no log
    expect(data[1]).toBeNaN(); // area 0
    expect(data[2]).toBeCloseTo(Math.log10(1 * 5 * STEP), 5);
    expect(data[5]).toBeNaN(); // masked
    expect(data[11]).toBeCloseTo(Math.log10((2 + 10 + 100 - 1) * 5 * STEP), 5);
  });

  it.each([false, true])(
    "reads each voxel's band where B0 put it, as the display correction would (ppm rising: %s)",
    async (rising) => {
      // Voxel 0 sits 50 Hz (0.5 ppm, four points) low; its peak belongs at 2.7 ppm.
      const hz = 50;
      const k = rising ? 64 - pointOf(2.2) : pointOf(2.2);
      const cube = {
        ...storedCube([2, 1, 1, T], (_x, _y, _z, t) => [t === k ? 8 : 0, t === k ? -3 : 0]),
        ppmIncreasesWithIndex: rising,
      };
      const off = -b0ShiftPpm(hz, cube);
      expect(off).toBeCloseTo(-0.5, 9);
      const { file, offAxis } = await buildBandMap(cube, {
        affine: AFFINE,
        band: [2.8, 2.6],
        component: "abs",
        phase: 0,
        baseline: false,
        offsetPpm: Float32Array.from([off, 0]),
      });
      const { data } = await mapData(file);
      expect(offAxis).toBe(0);

      // The display correction moves the peak to 2.7 ppm, inside the fixed band.
      const corrected = shiftSpectrum(await voxelSpectrum(cube, 0, 0, 0), cube, hz);
      const fixed = bandPoints(cube, [2.8, 2.6])!;
      expect(fixed).toEqual(rising ? [16, 17] : [48, 49]);
      const want = bandArea(corrected.real, corrected.imag, fixed, "abs", 0, false, STEP);
      expect(want).toBeCloseTo(Math.hypot(8, 3) * STEP, 4);
      expect(data[0]).toBeCloseTo(want, 4);
      // Voxel 1 without an offset reads its band where it stands, and misses the peak.
      expect(data[1]).toBe(0);
    },
  );

  it("counts the voxels whose band the offset moves off the axis", async () => {
    const cube = storedCube([2, 1, 1, T], () => [1, 0]);
    const offsetPpm = Float32Array.from([-10, 0]);
    const r = await buildBandMap(cube, {
      affine: AFFINE,
      band: [1, 0.8],
      component: "real",
      phase: 0,
      baseline: false,
      offsetPpm,
    });
    const { data } = await mapData(r.file);
    expect(r.offAxis).toBe(1);
    expect(data[0]).toBeNaN();
    expect(data[1]).toBeCloseTo(2 * STEP, 6);
  });
});
