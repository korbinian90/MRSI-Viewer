import { describe, it, expect } from "vitest";
import {
  ppmAxis,
  ppmAxisParams,
  resampleOntoPpm,
  voxelSpectrum,
  type SpectraCube,
} from "./spectra";

// Typical 7T acquisition constants: dwelltime 360000 ns, 297.223001 MHz,
// water at 4.7 ppm.
const SW = 1e9 / 360000;
const F0 = 297.223001;
const REF = 4.7;

function complexFile(re: Float32Array, im: Float32Array): File {
  const buf = new ArrayBuffer(re.length * 8);
  const dv = new DataView(buf);
  for (let i = 0; i < re.length; i++) {
    dv.setFloat32(i * 8, re[i], true);
    dv.setFloat32(i * 8 + 4, im[i], true);
  }
  return {
    name: "voxel.f32",
    size: buf.byteLength,
    slice: (start: number, end: number) => ({
      arrayBuffer: async () => buf.slice(start, end),
    }),
  } as unknown as File;
}

function cubeOf(
  re: Float32Array,
  im: Float32Array,
  o: {
    signal_length?: number;
    interval_a?: number;
    interval_b?: number;
    isTimeDomain?: boolean;
    ppmIncreasesWithIndex?: boolean;
  } = {},
): SpectraCube {
  const T = re.length;
  return {
    name: "t",
    shape: [1, 1, 1, T],
    grid: {
      signal_length: o.signal_length ?? T,
      dwelltime_ns: 360000,
      interval_a: o.interval_a ?? 0,
      interval_b: o.interval_b ?? T,
    },
    spectrometerFrequencyMhz: F0,
    referencePpm: REF,
    spectralWidthHz: SW,
    isTimeDomain: o.isTimeDomain ?? false,
    ppmIncreasesWithIndex: o.ppmIncreasesWithIndex ?? false,
    imagSign: 1,
    voxelToRasMm: null,
    rasMmToVoxel: null,
    file: complexFile(re, im),
    dataOffset: 0,
  } as SpectraCube;
}

/** fid[n] = exp(2i*pi*k0*n/T): a single frequency landing exactly on bin k0. */
function tone(T: number, k0: number, conjugate = false): [Float32Array, Float32Array] {
  const re = new Float32Array(T);
  const im = new Float32Array(T);
  for (let n = 0; n < T; n++) {
    const a = (2 * Math.PI * k0 * n) / T;
    re[n] = Math.cos(a);
    im[n] = (conjugate ? -1 : 1) * Math.sin(a);
  }
  return [re, im];
}

function peakPpm(mag: Float32Array, ax: Float32Array): number {
  let best = -Infinity;
  let at = 0;
  for (let i = 0; i < mag.length; i++) {
    if (Number.isFinite(mag[i]) && mag[i] > best) {
      best = mag[i];
      at = i;
    }
  }
  return ax[at];
}

function magnitude(s: { real: Float32Array; imag: Float32Array }): Float32Array {
  const out = new Float32Array(s.real.length);
  for (let i = 0; i < out.length; i++) out[i] = Math.hypot(s.real[i], s.imag[i]);
  return out;
}

describe("storage conventions agree on physical frequency", () => {
  const T = 1024;
  const k0 = 295;
  const expected = REF - (k0 * SW) / (T * F0);

  it("places one tone at the same ppm whether stored as a FID or as a mirrored spectrum", async () => {
    const [re, im] = tone(T, k0);
    const asFid = cubeOf(re, im, { isTimeDomain: true, ppmIncreasesWithIndex: false });
    const fromFid = await voxelSpectrum(asFid, 0, 0, 0);

    // The pipeline stores fftshift(fft(conj(fid))), read back with ppm rising.
    const [cre, cim] = tone(T, k0, true);
    const stored = await voxelSpectrum(
      cubeOf(cre, cim, { isTimeDomain: true, ppmIncreasesWithIndex: false }),
      0,
      0,
      0,
    );
    const asSpectrum = cubeOf(stored.real, stored.imag, { ppmIncreasesWithIndex: true });

    const viaFid = peakPpm(magnitude(fromFid), ppmAxis(asFid));
    const viaStored = peakPpm(magnitude(await voxelSpectrum(asSpectrum, 0, 0, 0)), ppmAxis(asSpectrum));

    expect(viaFid).toBeCloseTo(expected, 3);
    expect(viaStored).toBeCloseTo(expected, 3);
    expect(viaStored).toBeCloseTo(viaFid, 6);
  });

  it("mirrors about the carrier when the direction flag is wrong", () => {
    const [re, im] = tone(T, k0);
    const up = ppmAxis(cubeOf(re, im, { ppmIncreasesWithIndex: true }));
    const down = ppmAxis(cubeOf(re, im, { ppmIncreasesWithIndex: false }));
    for (let i = 0; i < T; i++) expect(up[i] + down[i]).toBeCloseTo(2 * REF, 4);
  });
});

describe("zero-filling does not move peaks", () => {
  it("keeps span = SW/f0 whatever the parent length", () => {
    for (const parent of [558, 840, 1024, 2048]) {
      const p = ppmAxisParams(cubeOf(new Float32Array(8), new Float32Array(8), { signal_length: parent }));
      expect(p.step * parent).toBeCloseTo(SW / F0, 9);
    }
  });
});

describe("model-window overlays", () => {
  // Fits_walinet.grid.json from the reference run: a 137-point slice of a
  // 558-point grid starting at 107, which is 1.82..4.10 ppm.
  const WINDOW = { signal_length: 558, interval_a: 107, interval_b: 244 };
  const full = cubeOf(new Float32Array(840), new Float32Array(840), {
    signal_length: 840,
    ppmIncreasesWithIndex: true,
  });

  it("spans exactly the fitted window", () => {
    const ax = ppmAxis(cubeOf(new Float32Array(137), new Float32Array(137), { ...WINDOW, ppmIncreasesWithIndex: true }));
    expect(ax[0]).toBeCloseTo(1.82, 2);
    expect(ax[136]).toBeCloseTo(4.1, 2);
  });

  it("resamples a fitted peak onto the spectrum's ppm and reads NaN outside", () => {
    const re = new Float32Array(137);
    re[11] = 1;
    const win = cubeOf(re, new Float32Array(137), { ...WINDOW, ppmIncreasesWithIndex: true });
    const ax = ppmAxis(full);
    const r = resampleOntoPpm({ real: re, imag: new Float32Array(137) }, win, ax);

    expect(peakPpm(r.real, ax)).toBeCloseTo(2.0, 1);
    let finite = 0;
    for (let j = 0; j < ax.length; j++) {
      if (ax[j] < 1.75 || ax[j] > 4.2) expect(Number.isNaN(r.real[j])).toBe(true);
      if (Number.isFinite(r.real[j])) finite++;
    }
    expect(finite).toBeGreaterThan(100);
    expect(finite).toBeLessThan(ax.length);
  });

  it("round-trips a full-grid series through resampling unchanged", () => {
    const re = new Float32Array(840);
    for (let i = 0; i < 840; i++) re[i] = Math.sin(i / 7);
    const ax = ppmAxis(full);
    const r = resampleOntoPpm({ real: re, imag: new Float32Array(840) }, full, ax);
    for (let i = 1; i < 839; i++) expect(r.real[i]).toBeCloseTo(re[i], 4);
  });
});

describe("the resampling inverse matches ppmAxis exactly", () => {
  // Both routes must round-trip: scanner DICOM series descend and carry their
  // own WindowIntervalA/B, pipeline NIfTI series ascend.
  type Grid = { signal_length: number; interval_a: number; interval_b: number };
  const cases: [string, number, Grid, boolean][] = [
    ["DICOM full", 840, { signal_length: 840, interval_a: 0, interval_b: 840 }, false],
    ["DICOM window", 137, { signal_length: 558, interval_a: 107, interval_b: 244 }, false],
    ["NIfTI full", 840, { signal_length: 840, interval_a: 0, interval_b: 840 }, true],
    ["NIfTI window", 137, { signal_length: 558, interval_a: 107, interval_b: 244 }, true],
  ];

  for (const [label, T, grid, up] of cases) {
    it(`is identity on its own axis: ${label}`, () => {
      const re = new Float32Array(T);
      const im = new Float32Array(T);
      for (let i = 0; i < T; i++) {
        re[i] = Math.sin(i / 5);
        im[i] = Math.cos(i / 9);
      }
      const c = cubeOf(re, im, { ...grid, ppmIncreasesWithIndex: up });
      const ax = ppmAxis(c);
      const r = resampleOntoPpm({ real: re, imag: im }, c, ax);
      for (let i = 1; i < T - 1; i++) {
        expect(r.real[i]).toBeCloseTo(re[i], 3);
        expect(r.imag[i]).toBeCloseTo(im[i], 3);
      }
    });
  }
});

describe("scanner DICOM route is unchanged", () => {
  // Real scanner exports carry no WindowSignalLength/IntervalA/IntervalB in their
  // SDI XML, so readWindowMeta yields null and every cube is its own parent;
  // the fit ships full length with zeros outside the model window. Under those
  // grids the shared inverse must reduce to the plain full-length inverse.
  it("reduces to the full-length inverse on an unwindowed descending cube", () => {
    const T = 1024;
    const re = new Float32Array(T);
    const im = new Float32Array(T);
    for (let i = 0; i < T; i++) {
      re[i] = Math.sin(i / 11);
      im[i] = Math.cos(i / 13);
    }
    const c = cubeOf(re, im, { ppmIncreasesWithIndex: false });
    const step = SW / (T * F0);
    const half = T >> 1;

    const target = new Float32Array(300);
    for (let j = 0; j < target.length; j++) target[j] = 1.5 + j * 0.01;

    const got = resampleOntoPpm({ real: re, imag: im }, c, target);
    for (let j = 0; j < target.length; j++) {
      const kf = half + (REF - target[j]) / step;
      const k0 = Math.floor(kf);
      if (k0 < 0 || k0 > T - 1) {
        expect(Number.isNaN(got.real[j])).toBe(true);
        continue;
      }
      const w = kf - k0;
      const want = k0 === T - 1 ? re[k0] : re[k0] * (1 - w) + re[k0 + 1] * w;
      expect(got.real[j]).toBeCloseTo(want, 5);
    }
  });
});
