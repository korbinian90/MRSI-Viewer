import { describe, expect, it } from "vitest";
import { ppmAxis, type SpectraCube } from "./spectra";
import { studyWindowScale } from "./windowScale";

const SW = 1e9 / 360000;

function cube(name: string, T: number, grid: { signal_length: number; interval_a: number; interval_b: number }): SpectraCube {
  return {
    name,
    shape: [6, 5, 4, T],
    grid: { ...grid, dwelltime_ns: 360000 },
    spectrometerFrequencyMhz: 297.223,
    referencePpm: 4.7,
    spectralWidthHz: SW,
    isTimeDomain: false,
    ppmIncreasesWithIndex: false,
    imagSign: 1,
    voxelToRasMm: null,
    rasMmToVoxel: null,
    file: new File([], name),
    dataOffset: 0,
  } as SpectraCube;
}

const full = cube("Spectra_walrus", 840, { signal_length: 840, interval_a: 0, interval_b: 840 });
const window = cube("Spectra_window_walrus", 207, { signal_length: 840, interval_a: 300, interval_b: 507 });

/** A voxel's spectrum: a peak whose height and noise vary over the cube, so a
 *  per-voxel factor would vary while the study's must not. */
function spectrum(c: SpectraCube, x: number, y: number, z: number) {
  const ax = ppmAxis(c);
  const amp = 1 + x + 2 * y + 3 * z;
  const real = new Float32Array(ax.length);
  const imag = new Float32Array(ax.length);
  for (let i = 0; i < ax.length; i++) {
    real[i] = amp / (1 + ((ax[i] - 2.01) / 0.05) ** 2) + 0.01 * Math.sin(37 * i + x * 5 + y * 3);
    imag[i] = 0.01 * Math.cos(29 * i + z * 7);
  }
  return { real, imag };
}

/** Reads the full spectrum, or its window slice times `k`, empty where `fitted` says no. */
function reader(k: number, fitted: (x: number, y: number, z: number) => boolean) {
  return async (c: SpectraCube, x: number, y: number, z: number) => {
    if (c === full) return spectrum(full, x, y, z);
    if (!fitted(x, y, z)) return { real: new Float32Array(207), imag: new Float32Array(207) };
    const f = spectrum(full, x, y, z);
    return { real: f.real.slice(300, 507).map((v) => v * k), imag: f.imag.slice(300, 507).map((v) => v * k) };
  };
}

describe("studyWindowScale", () => {
  it("finds the window's factor from its fitted voxels", async () => {
    const k = await studyWindowScale(full, window, reader(1 / Math.sqrt(840), (x) => x > 1));
    // The window holds the spectrum divided by sqrt(N), so it is scaled back up by that.
    expect(k! / Math.sqrt(840)).toBeCloseTo(1, 6);
  });

  it("is null when the fitter left every voxel empty", async () => {
    expect(await studyWindowScale(full, window, reader(1, () => false))).toBeNull();
  });

  it("is null when the window's voxels are not in the full series", async () => {
    const other = { ...full, shape: [3, 3, 3, 840] as [number, number, number, number] };
    expect(await studyWindowScale(other, window, reader(1, () => true))).toBeNull();
  });
});
