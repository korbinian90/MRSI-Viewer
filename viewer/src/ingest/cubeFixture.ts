// Synthetic spectroscopy cubes for tests: complex float32 samples laid out as
// the DICOM path stores them.

import type { SpectraCube } from "./spectra";

export const AFFINE = new Float64Array([-2, 0, 0, 10, 0, 3, 0, -20, 0, 0, 4, 30, 0, 0, 0, 1]);

/** A cube with no samples: 1 x 1 x 1 voxel of 8 points, 800 Hz wide at 100 MHz
 *  around 4.7 ppm, ppm falling with the index, on `AFFINE`; `over` replaces
 *  any field. */
export function testCube(over: Partial<SpectraCube> = {}): SpectraCube {
  const shape = over.shape ?? [1, 1, 1, 8];
  return {
    name: "Spectra",
    shape,
    grid: { signal_length: shape[3], dwelltime_ns: 1e9 / 800, interval_a: 0, interval_b: shape[3] },
    spectrometerFrequencyMhz: 100,
    referencePpm: 4.7,
    spectralWidthHz: 800,
    isTimeDomain: false,
    ppmIncreasesWithIndex: false,
    imagSign: 1,
    voxelToRasMm: AFFINE,
    rasMmToVoxel: null,
    file: new File([], "cube.dcm"),
    dataOffset: 0,
    ...over,
  };
}

/**
 * A cube stored as the DICOM path stores it, voxel spectra contiguous in
 * [Z, Y, X, T] order, interleaved complex float32. Sample (re, im) of voxel
 * (x, y, z) at point t is `value(x, y, z, t)`.
 */
export function storedCube(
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
  const base = testCube({ shape, isTimeDomain: opts.timeDomain ?? false });
  if (opts.perSliceFiles) {
    const files = Array.from({ length: Z }, (_, z) => new File([pad, slab(z)], `s${z}.ima`));
    return { ...base, file: files[0], dataOffset: pad.length, files, dataOffsets: files.map(() => pad.length) };
  }
  const parts: BlobPart[] = [pad];
  for (let z = 0; z < Z; z++) parts.push(slab(z));
  return { ...base, file: new File(parts, "cube.dcm"), dataOffset: pad.length };
}
