import { describe, expect, it } from "vitest";
import { ppmAxis, type SpectraCube } from "./spectra";
import { studyWindowScale } from "./windowScale";

const SW = 1e9 / 360000;

type Shape = [number, number, number];
const scaled = (s: number) => new Float64Array([s, 0, 0, 0, 0, s, 0, 0, 0, 0, s, 0, 0, 0, 0, 1]);

function cube(
  name: string,
  T: number,
  grid: { signal_length: number; interval_a: number; interval_b: number },
  shape: Shape = [6, 5, 4],
  voxelMm: number | null = null,
): SpectraCube {
  return {
    name,
    shape: [...shape, T],
    grid: { ...grid, dwelltime_ns: 360000 },
    spectrometerFrequencyMhz: 297.223,
    referencePpm: 4.7,
    spectralWidthHz: SW,
    isTimeDomain: false,
    ppmIncreasesWithIndex: false,
    imagSign: 1,
    voxelToRasMm: voxelMm === null ? null : scaled(voxelMm),
    rasMmToVoxel: voxelMm === null ? null : scaled(1 / voxelMm),
    file: new File([], name),
    dataOffset: 0,
  } as SpectraCube;
}

const FULL_GRID = { signal_length: 840, interval_a: 0, interval_b: 840 };
const WINDOW_GRID = { signal_length: 840, interval_a: 300, interval_b: 507 };
const full = cube("Spectra_walrus", 840, FULL_GRID);
const window = cube("Spectra_window_walrus", 207, WINDOW_GRID);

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

/** Reads the full spectrum, or its window slice times `k`; where `fitted` says
 *  no, the window holds `skipped` (zeros, or the round-off of a scanner export). */
function reader(k: number, fitted: (x: number, y: number, z: number) => boolean, skipped = 0) {
  return async (c: SpectraCube, x: number, y: number, z: number) => {
    if (c.shape[3] === 840) return spectrum(c, x, y, z);
    if (!fitted(x, y, z)) return { real: new Float32Array(207).fill(skipped), imag: new Float32Array(207) };
    const f = spectrum(full, x, y, z);
    return { real: f.real.slice(300, 507).map((v) => v * k), imag: f.imag.slice(300, 507).map((v) => v * k) };
  };
}

describe("studyWindowScale", () => {
  it("finds the window's factor from its fitted voxels", async () => {
    const k = await studyWindowScale(
      full,
      window,
      reader(1 / Math.sqrt(840), (x) => x > 1),
    );
    // The window holds the spectrum divided by sqrt(N), so it is scaled back up by that.
    expect(k! / Math.sqrt(840)).toBeCloseTo(1, 6);
  });

  it("is null when the fitter left every voxel empty", async () => {
    expect(
      await studyWindowScale(
        full,
        window,
        reader(1, () => false),
      ),
    ).toBeNull();
  });

  it.each([
    [[64, 64, 8], (x: number, y: number) => x >= 16 && x < 44 && y >= 16 && y < 44],
    [[64, 64, 16], (x: number, y: number) => x >= 24 && x <= 38 && y >= 16 && y <= 41],
    [[32, 32, 32], (x: number, y: number, z: number) => x >= 8 && x < 24 && y >= 8 && y < 24 && z >= 8 && z < 24],
  ] as [Shape, (x: number, y: number, z: number) => boolean][])(
    "finds a central fitted region on a %j grid",
    async (shape, fitted) => {
      // A stride through the flat index samples only a few columns or diagonal
      // planes of such grids and misses the region.
      const f = cube("Spectra_walrus", 840, FULL_GRID, shape);
      const w = cube("Spectra_window_walrus", 207, WINDOW_GRID, shape);
      expect(await studyWindowScale(f, w, reader(0.5, fitted))).toBeCloseTo(2, 6);
    },
  );

  it.each([0, 1e-9])("finds a small fitted region with its denser lattice (skipped voxels %s)", async (skipped) => {
    const shape: Shape = [64, 64, 16];
    const f = cube("Spectra_walrus", 840, FULL_GRID, shape);
    const w = cube("Spectra_window_walrus", 207, WINDOW_GRID, shape);
    const fitted = (x: number, y: number, z: number) => x >= 30 && x < 34 && y >= 30 && y < 34 && z >= 6 && z < 10;
    expect(await studyWindowScale(f, w, reader(0.5, fitted, skipped))).toBeCloseTo(2, 6);
  });

  it("reads a small empty cube once", async () => {
    let reads = 0;
    const read = reader(1, () => false);
    const k = await studyWindowScale(full, window, (c, x, y, z) => {
      reads++;
      return read(c, x, y, z);
    });
    expect(k).toBeNull();
    expect(reads).toBe(6 * 5 * 4);
  });

  it.each([NaN, Infinity])("ignores voxels holding %s", async (bad) => {
    const read = reader(0.5, () => true);
    const k = await studyWindowScale(full, window, async (c, x, y, z) => {
      const v = await read(c, x, y, z);
      if (c === window && x === 3) v.real[100] = bad;
      if (c === window && x === 4) v.real.fill(bad);
      return v;
    });
    expect(k).toBeCloseTo(2, 6);
  });

  it("compares voxels of two series with geometry when they share the grid", async () => {
    const f = cube("Spectra_walrus", 840, FULL_GRID, [6, 5, 4], 10);
    const w = cube("Spectra_window_walrus", 207, WINDOW_GRID, [6, 5, 4], 10);
    expect(
      await studyWindowScale(
        f,
        w,
        reader(0.5, () => true),
      ),
    ).toBeCloseTo(2, 6);
  });

  it("is null when the full series lies on another grid", async () => {
    // Found by position, a voxel of the coarser grid holds a different volume.
    const f = cube("Spectra_walrus", 840, FULL_GRID, [3, 3, 2], 20);
    const w = cube("Spectra_window_walrus", 207, WINDOW_GRID, [6, 5, 4], 10);
    expect(
      await studyWindowScale(
        f,
        w,
        reader(0.5, () => true),
      ),
    ).toBeNull();
  });

  it("is null when the window's voxels are not in the full series", async () => {
    const other = { ...full, shape: [3, 3, 3, 840] as [number, number, number, number] };
    expect(
      await studyWindowScale(
        other,
        window,
        reader(1, () => true),
      ),
    ).toBeNull();
  });
});
