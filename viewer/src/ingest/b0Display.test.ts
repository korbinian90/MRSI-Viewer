import { describe, it, expect } from "vitest";
import {
  b0ShiftPpm,
  fieldAtMm,
  fieldMapFromNifti,
  isB0MapName,
  seriesB0,
  shiftSpectrum,
  unshiftableReason,
  voxelCentreMm,
  voxelOffsetsPpm,
  type FieldMap,
} from "./b0Display";
import { float32NiftiFile } from "./nifti";
import { invertAffine4 } from "./affine";
import { ppmAxis, type SpectraCube } from "./spectra";

const DWELL_NS = 360000;
const SW = 1e9 / DWELL_NS;
const F0 = 297.223001;

function cube(T: number, up: boolean, grid?: Partial<SpectraCube["grid"]>): SpectraCube {
  return {
    name: "Spectra",
    shape: [1, 1, 1, T],
    grid: { signal_length: T, dwelltime_ns: DWELL_NS, interval_a: 0, interval_b: T, ...grid },
    spectrometerFrequencyMhz: F0,
    referencePpm: 4.7,
    spectralWidthHz: SW,
    isTimeDomain: !up,
    ppmIncreasesWithIndex: up,
    imagSign: 1,
    voxelToRasMm: null,
    rasMmToVoxel: null,
    file: new File([], "t"),
    dataOffset: 0,
  } as SpectraCube;
}

type C = { re: number[]; im: number[] };

// numpy conventions, written out independently of the module under test.
function fft(x: C): C {
  const n = x.re.length;
  const re: number[] = [];
  const im: number[] = [];
  for (let k = 0; k < n; k++) {
    let sr = 0;
    let si = 0;
    for (let m = 0; m < n; m++) {
      const a = (-2 * Math.PI * k * m) / n;
      sr += x.re[m] * Math.cos(a) - x.im[m] * Math.sin(a);
      si += x.re[m] * Math.sin(a) + x.im[m] * Math.cos(a);
    }
    re.push(sr);
    im.push(si);
  }
  return { re, im };
}
const roll = (a: number[], k: number) => a.map((_, i) => a[(((i - k) % a.length) + a.length) % a.length]);
const fftshift = (x: C): C => ({ re: roll(x.re, x.re.length >> 1), im: roll(x.im, x.im.length >> 1) });
const conj = (x: C): C => ({ re: x.re, im: x.im.map((v) => -v) });
const asF32 = (x: C) => ({ real: Float32Array.from(x.re), imag: Float32Array.from(x.im) });

/** A two-peak FID as the pipeline holds it, `acquired` samples zero-filled to `n`. */
function fid(acquired: number, n: number): C {
  const re: number[] = [];
  const im: number[] = [];
  const dt = DWELL_NS / 1e9;
  for (let i = 0; i < n; i++) {
    let r = 0;
    let s = 0;
    if (i < acquired) {
      for (const [hz, amp] of [
        [-400.7, 1],
        [311.2, 0.6],
      ]) {
        const decay = amp * Math.exp(-i / 20);
        r += decay * Math.cos(2 * Math.PI * hz * i * dt);
        s += decay * Math.sin(2 * Math.PI * hz * i * dt);
      }
    }
    re.push(r);
    im.push(s);
  }
  return { re, im };
}

/** The pipeline's B0 correction: fid * exp(-1j * 2 * pi * B0 * t). */
function pipelineCorrect(x: C, b0: number): C {
  const dt = DWELL_NS / 1e9;
  return {
    re: x.re.map((r, i) => r * Math.cos(-2 * Math.PI * b0 * i * dt) - x.im[i] * Math.sin(-2 * Math.PI * b0 * i * dt)),
    im: x.re.map((r, i) => r * Math.sin(-2 * Math.PI * b0 * i * dt) + x.im[i] * Math.cos(-2 * Math.PI * b0 * i * dt)),
  };
}

function maxDiff(a: { real: Float32Array; imag: Float32Array }, b: C): number {
  let d = 0;
  for (let i = 0; i < b.re.length; i++) {
    d = Math.max(d, Math.hypot(a.real[i] - b.re[i], a.imag[i] - b.im[i]));
  }
  return d;
}

describe("isB0MapName", () => {
  it("finds the pipeline's field map under any prefix", () => {
    expect(isB0MapName("B0map_Hz")).toBe(true);
    expect(isB0MapName("csi_fid_SampleCrt_Prev1_02Test15_WatSupp_B0map_Hz")).toBe(true);
  });
  it("does not take a fitter's landmark estimate or other maps", () => {
    expect(isB0MapName("B0_landmark_Hz")).toBe(false);
    expect(isB0MapName("B0_landmark_Hz_walrus")).toBe(false);
    expect(isB0MapName("NAA_walrus")).toBe(false);
  });
});

describe("shiftSpectrum", () => {
  const B0 = 37.3; // not a whole bin at any length used here

  // [acquired, stored length]: a power of two with zero-fill, and a length
  // that is not one, both as the scanner reconstruction pads a whole FID.
  for (const [acquired, n] of [
    [48, 64],
    [40, 60],
  ]) {
    it(`matches the pipeline's correction of a NIfTI spectrum, ${acquired} points in ${n}`, () => {
      // Written as fftshift(fft(conj(fid))): ppm rises with the index.
      const f = fid(acquired, n);
      const stored = fftshift(fft(conj(f)));
      const expected = fftshift(fft(conj(pipelineCorrect(f, B0))));
      const out = shiftSpectrum(asF32(stored), cube(n, true), B0);
      expect(maxDiff(out, expected)).toBeLessThan(1e-4);
    });

    it(`matches the pipeline's correction of a stored FID, ${acquired} points in ${n}`, () => {
      // DICOM and NIfTI-MRS hold the FID; the viewer shows fftshift(fft(fid)).
      const f = fid(acquired, n);
      const shown = fftshift(fft(f));
      const expected = fftshift(fft(pipelineCorrect(f, B0)));
      const out = shiftSpectrum(asF32(shown), cube(n, false), B0);
      expect(maxDiff(out, expected)).toBeLessThan(1e-4);
    });
  }

  it("moves a peak by +B0 / f0 ppm on either axis direction", () => {
    const n = 64;
    const bins = 3;
    const hz = (bins * SW) / n;
    for (const up of [true, false]) {
      const c = cube(n, up);
      const real = new Float32Array(n);
      real[20] = 1;
      const out = shiftSpectrum({ real, imag: new Float32Array(n) }, c, hz);
      const mag = Array.from(out.real, (r, i) => Math.hypot(r, out.imag[i]));
      const peak = mag.indexOf(Math.max(...mag));
      const ax = ppmAxis(c);
      expect(ax[peak] - ax[20]).toBeCloseTo(b0ShiftPpm(hz, c), 6);
      expect(b0ShiftPpm(hz, c)).toBeGreaterThan(0);
    }
  });

  it("leaves the spectrum unchanged for a zero field", () => {
    const f = fftshift(fft(fid(48, 64)));
    expect(maxDiff(shiftSpectrum(asF32(f), cube(64, false), 0), f)).toBeLessThan(1e-5);
  });
});

describe("unshiftableReason", () => {
  it("accepts a full spectrum, padded or not", () => {
    expect(unshiftableReason(cube(1024, false))).toBeNull();
  });
  it("refuses a model-window slice of a longer grid", () => {
    expect(unshiftableReason(cube(137, true, { signal_length: 558, interval_a: 106, interval_b: 243 }))).toMatch(
      /slice of a 558-point grid/,
    );
  });
});

describe("seriesB0", () => {
  it("follows the series' own B0 step", () => {
    expect(seriesB0("Spectra", ["ICE", "FIRE", "B0:iMUSICAL,applied,-3.0Hz", "WALRUS:off,branch"])).toEqual({
      corrected: true,
      basis: "record",
    });
    expect(seriesB0("Spectra_walrus", ["ICE", "FIRE", "B0:iMUSICAL,not-applied-disabled"])).toEqual({
      corrected: false,
      basis: "record",
    });
    // The bare token of the builds before the detailed record.
    expect(seriesB0("Spectra", ["ICE", "FIRE", "B0:iMUSICAL"]).corrected).toBe(true);
  });

  it("follows the NIfTI-MRS companion's processing list", () => {
    const steps = [{ Method: "Coil combination" }, { Method: "B0 correction" }];
    expect(seriesB0("Spectra", null, steps)).toEqual({ corrected: true, basis: "record" });
    expect(seriesB0("Spectra_walrus", null, [{ Method: "Coil combination" }])).toEqual({
      corrected: false,
      basis: "record",
    });
    expect(seriesB0("Spectra", null, [])).toEqual({ corrected: false, basis: "name" });
  });

  it("takes the plain Spectra series as the uncorrected scanner reconstruction without a record", () => {
    expect(seriesB0("Spectra")).toEqual({ corrected: false, basis: "name" });
    expect(seriesB0("Spectra", ["ICE"])).toEqual({ corrected: false, basis: "name" });
    expect(seriesB0("spectra")).toEqual({ corrected: false, basis: "name" });
  });

  it("takes suppressed and fitted series as corrected", () => {
    for (const n of [
      "Spectra_walrus",
      "Spectra_walinet",
      "Spectra_L2",
      "Spectra_window",
      "Fits_walrus_phive",
      "Baselines",
    ]) {
      expect(seriesB0(n)).toEqual({ corrected: true, basis: "name" });
    }
  });

  it("does not decide for a series outside the naming contract", () => {
    expect(seriesB0("dmi_recon").corrected).toBeNull();
    expect(seriesB0("Spectra_tmppca").corrected).toBeNull();
    expect(seriesB0("spectra_window").corrected).toBe(true);
  });
});

// A 4x3x2 map on a 2 mm axial grid, origin at voxel (0, 0, 0).
const AFFINE = new Float64Array([2, 0, 0, -10, 0, 2, 0, 20, 0, 0, 2, 30, 0, 0, 0, 1]);
const DIMS: [number, number, number] = [4, 3, 2];

/** An int16 NIfTI as dcm2niix writes the B0 map DICOM: Hz + 2048, intercept -2048. */
function storedB0Nifti(hz: number[]): ArrayBuffer {
  const buf = new ArrayBuffer(352 + hz.length * 2);
  const dv = new DataView(buf);
  dv.setInt32(0, 348, true);
  [3, ...DIMS, 1, 1, 1, 1].forEach((d, i) => dv.setInt16(40 + i * 2, d, true));
  dv.setInt16(70, 4, true);
  dv.setInt16(72, 16, true);
  dv.setFloat32(108, 352, true);
  dv.setFloat32(112, 1, true);
  dv.setFloat32(116, -2048, true);
  dv.setInt16(254, 1, true);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) dv.setFloat32(280 + r * 16 + c * 4, AFFINE[r * 4 + c], true);
  hz.forEach((v, i) => dv.setInt16(352 + i * 2, v + 2048, true));
  return buf;
}

describe("fieldMapFromNifti", () => {
  const hz = Array.from({ length: 24 }, (_, i) => i * 10 - 100);

  it("reads the scanner map in Hz through its intercept", () => {
    const map = fieldMapFromNifti(storedB0Nifti(hz), "B0map_Hz");
    expect(map.dims).toEqual(DIMS);
    expect(Array.from(map.hz)).toEqual(hz);
  });

  it("reads the offline float map as written", async () => {
    const file = float32NiftiFile(Float32Array.from(hz), DIMS, AFFINE, "B0map_Hz");
    const map = fieldMapFromNifti(await file.arrayBuffer(), "B0map_Hz");
    expect(Array.from(map.hz)).toEqual(hz);
    expect(map.rasMmToVoxel).not.toBeNull();
  });
});

describe("fieldAtMm", () => {
  const values = Float32Array.from({ length: 24 }, (_, i) => i);
  values[23] = NaN;
  const map: FieldMap = { name: "B0map_Hz", dims: DIMS, hz: values, rasMmToVoxel: invertAffine4(AFFINE) };

  it("reads the voxel whose centre is at the position", () => {
    // Voxel (1, 2, 1): index (1 * 3 + 2) * 4 + 1 = 21.
    expect(fieldAtMm(map, [-8, 24, 32])).toEqual({ ok: true, hz: 21, index: [1, 2, 1] });
  });

  it("refuses a position between voxels rather than take a neighbour", () => {
    const r = fieldAtMm(map, [-9, 24, 32]);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.note).toMatch(/0\.50 voxel off/);
  });

  it("refuses outside the map, without geometry, and where the map holds no value", () => {
    expect(fieldAtMm(map, [-20, 24, 32]).ok).toBe(false);
    expect(fieldAtMm(map, null).ok).toBe(false);
    expect(fieldAtMm({ ...map, rasMmToVoxel: null }, [-8, 24, 32]).ok).toBe(false);
    const r = fieldAtMm(map, [-4, 24, 32]);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.note).toMatch(/holds no value/);
  });
});

describe("voxelCentreMm", () => {
  const spectra = { ...cube(64, false), shape: [4, 3, 2, 64], voxelToRasMm: new Float64Array(AFFINE) } as SpectraCube;
  const shifted = new Float64Array(AFFINE);
  shifted[3] = -11;

  it("uses the reference image grid when it is the cube's", () => {
    const grid = { inv: invertAffine4(shifted)!, dims: DIMS };
    expect(voxelCentreMm(spectra, grid, [1, 0, 0])).toEqual([-9, 20, 30]);
  });

  it("falls back to the cube's own affine for another grid or none", () => {
    const other = { inv: invertAffine4(shifted)!, dims: [8, 6, 2] as [number, number, number] };
    expect(voxelCentreMm(spectra, other, [1, 0, 0])).toEqual([-8, 20, 30]);
    expect(voxelCentreMm(spectra, null, [1, 0, 0])).toEqual([-8, 20, 30]);
    expect(voxelCentreMm({ ...spectra, voxelToRasMm: null }, null, [1, 0, 0])).toBeNull();
  });
});

describe("voxelOffsetsPpm", () => {
  const spectra = { ...cube(64, false), shape: [4, 3, 2, 64], voxelToRasMm: new Float64Array(AFFINE) } as SpectraCube;
  const hz = Float32Array.from({ length: 24 }, (_, i) => i * 10);
  hz[7] = NaN;
  const map: FieldMap = { name: "B0map_Hz", dims: DIMS, hz, rasMmToVoxel: invertAffine4(AFFINE) };

  it("gives each voxel -B0 / f0 from the map at its centre, and 0 where the map has none", () => {
    const r = voxelOffsetsPpm(spectra, null, map)!;
    expect(r.missing).toBe(1);
    expect(r.offset[5]).toBeCloseTo(-b0ShiftPpm(50, spectra), 6);
    expect(r.offset[23]).toBeCloseTo(-230 / F0, 5);
    expect(r.offset[7]).toBe(0);
  });

  it("counts every voxel missing when the map is on another grid, and needs geometry", () => {
    const off = new Float64Array(AFFINE);
    off[3] += 1;
    const r = voxelOffsetsPpm(spectra, null, { ...map, rasMmToVoxel: invertAffine4(off) })!;
    expect(r.missing).toBe(24);
    expect(voxelOffsetsPpm({ ...spectra, voxelToRasMm: null }, null, map)).toBeNull();
  });
});
