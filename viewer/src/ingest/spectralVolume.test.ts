// @vitest-environment node
import { describe, it, expect } from "vitest";
import { parseNifti1Header } from "./dmi";
import { ppmAxis, voxelSpectrum, type SpectraCube } from "./spectra";
import {
  buildSpectralVolume,
  defaultSpectralPpm,
  frameToPpm,
  frameToSlider,
  frameWindow,
  framesInPpmRange,
  ppmToFrame,
  sliderToFrame,
  spectralVolumeBytes,
  SpectralVolumeCancelled,
} from "./spectralVolume";

/** Axis-only cube for the ppm / frame helpers: step 1 ppm, half 4, ref 4.7. */
function axisCube(partial: Partial<SpectraCube> = {}): SpectraCube {
  return {
    shape: [1, 1, 1, 8],
    spectralWidthHz: 800,
    spectrometerFrequencyMhz: 100,
    referencePpm: 4.7,
    ppmIncreasesWithIndex: false,
    ...partial,
  } as unknown as SpectraCube;
}

const AFFINE = new Float64Array([-2, 0, 0, 10, 0, 3, 0, -20, 0, 0, 4, 30, 0, 0, 0, 1]);

/**
 * A cube stored as the DICOM path stores it, voxel spectra contiguous in
 * [Z, Y, X, T] order, interleaved complex float32. Sample (re, im) of voxel
 * (x, y, z) at point t is `value(x, y, z, t)`.
 */
function storedCube(
  shape: [number, number, number, number],
  value: (x: number, y: number, z: number, t: number) => [number, number],
  opts: { timeDomain?: boolean; perSliceFiles?: boolean; dataOffset?: number } = {},
): SpectraCube {
  const [X, Y, Z, T] = shape;
  const slab = (z: number) => {
    const out = new Float32Array(X * Y * T * 2);
    for (let y = 0; y < Y; y++)
      for (let x = 0; x < X; x++)
        for (let t = 0; t < T; t++) {
          const [re, im] = value(x, y, z, t);
          out[((y * X + x) * T + t) * 2] = re;
          out[((y * X + x) * T + t) * 2 + 1] = im;
        }
    return out;
  };
  const pad = new Uint8Array(opts.dataOffset ?? 0);
  const base = {
    name: "Spectra",
    shape,
    grid: { signal_length: T, dwelltime_ns: 1e9 / 800, interval_a: 0, interval_b: T },
    spectrometerFrequencyMhz: 100,
    referencePpm: 4.7,
    spectralWidthHz: 800,
    isTimeDomain: opts.timeDomain ?? false,
    ppmIncreasesWithIndex: false,
    imagSign: 1 as const,
    voxelToRasMm: AFFINE,
    rasMmToVoxel: null,
  };
  if (opts.perSliceFiles) {
    const files = Array.from({ length: Z }, (_, z) => new File([pad, slab(z)], `s${z}.ima`));
    return { ...base, file: files[0], dataOffset: pad.length, files, dataOffsets: files.map(() => pad.length) };
  }
  const parts: BlobPart[] = [pad];
  for (let z = 0; z < Z; z++) parts.push(slab(z));
  return { ...base, file: new File(parts, "cube.dcm"), dataOffset: pad.length };
}

/** The 4D NIfTI's data as frame-major float32, after its header. */
async function volumeData(file: File): Promise<{ hdr: ReturnType<typeof parseNifti1Header>; data: Float32Array }> {
  const buf = await file.arrayBuffer();
  const hdr = parseNifti1Header(buf);
  return { hdr, data: new Float32Array(buf, hdr.voxOffset) };
}

describe("ppmToFrame", () => {
  it("inverts ppmAxis for a falling axis", () => {
    const c = axisCube();
    const ax = ppmAxis(c);
    for (let k = 0; k < 8; k++) {
      expect(ppmToFrame(c, ax[k])).toBe(k);
      expect(frameToPpm(c, k)).toBeCloseTo(ax[k], 6);
    }
    // ppm[k] = 4.7 - (k - 4): k 2 is 6.7, the nearest to 6.6.
    expect(ppmToFrame(c, 6.6)).toBe(2);
  });

  it("inverts ppmAxis for a rising axis and a window slice of a longer grid", () => {
    const c = axisCube({
      ppmIncreasesWithIndex: true,
      grid: { signal_length: 16, dwelltime_ns: 0, interval_a: 5, interval_b: 13 },
      spectralWidthHz: 1600,
    });
    const ax = ppmAxis(c);
    for (let k = 0; k < 8; k++) expect(ppmToFrame(c, ax[k])).toBe(k);
  });

  it("clamps to the axis", () => {
    const c = axisCube();
    expect(ppmToFrame(c, 100)).toBe(0);
    expect(ppmToFrame(c, -100)).toBe(7);
    expect(ppmToFrame(c, NaN)).toBe(0);
  });
});

describe("framesInPpmRange", () => {
  it("takes the frames within the range, in either order of its ends", () => {
    const c = axisCube(); // ppm 8.7 .. 1.7, one per point
    expect(framesInPpmRange(c, [5.7, 3.7])).toEqual([3, 6]);
    expect(framesInPpmRange(c, [3.7, 5.7])).toEqual([3, 6]);
  });
});

describe("frameWindow", () => {
  it("holds every frame when they fit", () => {
    expect(frameWindow(100, 100, [10, 20], 50)).toEqual([0, 100]);
  });
  it("holds the preferred range when it fits", () => {
    expect(frameWindow(100, 30, [10, 20], 50)).toEqual([10, 20]);
  });
  it("centres on the selection otherwise, inside the axis", () => {
    expect(frameWindow(100, 30, [0, 50], 50)).toEqual([35, 65]);
    expect(frameWindow(100, 30, null, 3)).toEqual([0, 30]);
    expect(frameWindow(100, 30, null, 98)).toEqual([70, 100]);
    expect(frameWindow(100, 0.5, null, 40)).toEqual([40, 41]);
  });
});

describe("slider positions", () => {
  it("run high to low ppm, as the plot does, on both axis directions", () => {
    for (const rising of [false, true]) {
      const c = axisCube({ ppmIncreasesWithIndex: rising });
      const frames: [number, number] = [2, 6];
      const ppms = [0, 1, 2, 3].map((p) => frameToPpm(c, sliderToFrame(c, frames, p)));
      expect(ppms[0]).toBeGreaterThan(ppms[3]);
      for (let p = 0; p < 4; p++) expect(frameToSlider(c, frames, sliderToFrame(c, frames, p))).toBe(p);
    }
  });
  it("clamp to the frames held", () => {
    const c = axisCube();
    expect(sliderToFrame(c, [2, 6], 99)).toBe(5);
    expect(frameToSlider(c, [2, 6], 0)).toBe(0);
  });
});

describe("defaultSpectralPpm", () => {
  const c = axisCube();
  const ppm = new Float32Array([5, 4, 3, 2]);
  const mag = new Float32Array([9, 1, 5, 2]);
  it("takes the strongest point within the plotted range", () => {
    expect(defaultSpectralPpm(c, ppm, mag, undefined)).toBe(5);
    expect(defaultSpectralPpm(c, ppm, mag, [4.1, 1.8])).toBe(3);
  });
  it("falls back to the middle of the range, then the reference", () => {
    expect(defaultSpectralPpm(c, null, null, [4, 2])).toBe(3);
    expect(defaultSpectralPpm(c, ppm, new Float32Array(4), undefined)).toBe(4.7);
  });
});

describe("buildSpectralVolume", () => {
  const shape: [number, number, number, number] = [3, 2, 2, 8];
  const value = (x: number, y: number, z: number, t: number): [number, number] => [
    x + 10 * y + 100 * z + 1000 * t,
    -(t + 1) * (x + 1),
  ];

  for (const perSliceFiles of [false, true]) {
    it(`holds voxelSpectrum's value at every voxel and frame (${perSliceFiles ? "one file per slice" : "one file"})`, async () => {
      const cube = storedCube(shape, value, { perSliceFiles, dataOffset: 12 });
      const phase = 0.3;
      for (const component of ["abs", "real"] as const) {
        const vol = await buildSpectralVolume(cube, { affine: AFFINE, frames: [2, 7], component, phase });
        const { hdr, data } = await volumeData(vol.file);
        expect(hdr.dims.slice(0, 5)).toEqual([4, 3, 2, 2, 5]);
        const nVox = 3 * 2 * 2;
        for (let z = 0; z < 2; z++)
          for (let y = 0; y < 2; y++)
            for (let x = 0; x < 3; x++) {
              const s = await voxelSpectrum(cube, x, y, z);
              for (let k = 2; k < 7; k++) {
                const want =
                  component === "abs"
                    ? Math.hypot(s.real[k], s.imag[k])
                    : s.real[k] * Math.cos(phase) - s.imag[k] * Math.sin(phase);
                expect(data[(k - 2) * nVox + (z * 2 + y) * 3 + x]).toBeCloseTo(want, 2);
              }
            }
      }
    });
  }

  it("transforms a time-domain cube as voxelSpectrum does", async () => {
    // One complex exponential per voxel, a different frequency in each.
    const cube = storedCube(
      [2, 1, 1, 8],
      (x, _y, _z, t) => [Math.cos((2 * Math.PI * (x + 1) * t) / 8), Math.sin((2 * Math.PI * (x + 1) * t) / 8)],
      { timeDomain: true },
    );
    const vol = await buildSpectralVolume(cube, { affine: AFFINE, frames: [0, 8], component: "abs", phase: 0 });
    const { data } = await volumeData(vol.file);
    for (let x = 0; x < 2; x++) {
      const s = await voxelSpectrum(cube, x, 0, 0);
      const peak = s.real.reduce((best, _v, k) => (Math.hypot(s.real[k], s.imag[k]) > Math.hypot(s.real[best], s.imag[best]) ? k : best), 0);
      const frames = Array.from({ length: 8 }, (_, k) => data[k * 2 + x]);
      expect(frames.indexOf(Math.max(...frames))).toBe(peak);
      expect(frames[peak]).toBeCloseTo(8, 4);
    }
  });

  it("writes the cube's geometry as the sform", async () => {
    const cube = storedCube(shape, value);
    const vol = await buildSpectralVolume(cube, { affine: AFFINE, frames: [0, 1], component: "abs", phase: 0 });
    const { hdr } = await volumeData(vol.file);
    expect(Array.from(hdr.affine)).toEqual(Array.from(AFFINE));
    expect(spectralVolumeBytes(cube, 1)).toBe(3 * 2 * 2 * 4);
  });

  it("reports progress per slice and stops when cancelled", async () => {
    const cube = storedCube(shape, value);
    const seen: number[] = [];
    await buildSpectralVolume(cube, {
      affine: AFFINE,
      frames: [0, 8],
      component: "abs",
      phase: 0,
      onProgress: (f) => seen.push(f),
    });
    expect(seen).toEqual([0.5, 1]);
    await expect(
      buildSpectralVolume(cube, { affine: AFFINE, frames: [0, 8], component: "abs", phase: 0, cancelled: () => true }),
    ).rejects.toBeInstanceOf(SpectralVolumeCancelled);
  });

  it("reads NaN outside the mask and the cube's values inside it", async () => {
    const cube = storedCube(shape, value);
    const mask = new Uint8Array(12);
    mask[(1 * 2 + 1) * 3 + 2] = 1; // voxel (2, 1, 1)
    const vol = await buildSpectralVolume(cube, { affine: AFFINE, frames: [0, 8], component: "real", phase: 0, mask });
    const { data } = await volumeData(vol.file);
    const s = await voxelSpectrum(cube, 2, 1, 1);
    for (let k = 0; k < 8; k++) {
      expect(data[k * 12 + 11]).toBeCloseTo(s.real[k], 2);
      expect(Number.isNaN(data[k * 12])).toBe(true);
    }
    expect(data.filter((v) => !Number.isNaN(v)).length).toBe(8);
  });

  it("refuses frames outside the axis", async () => {
    const cube = storedCube(shape, value);
    await expect(
      buildSpectralVolume(cube, { affine: AFFINE, frames: [4, 9], component: "abs", phase: 0 }),
    ).rejects.toThrow(RangeError);
  });
});
