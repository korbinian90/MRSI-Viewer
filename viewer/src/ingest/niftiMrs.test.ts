import { describe, expect, it } from "vitest";
import { classify, group } from "./classify";
import { assignRelativePath } from "./dropFiles";
import { parentGrid, readNiftiMrsHeader, type NiftiMrsHeader } from "./niftiMrs";
import { legacySeries, mrsSeries, niftiMrsFile, type SeriesGrid, type VoxelSpectra } from "./niftiMrsFixture";
import { ppmAxis, resampleOntoPpm, voxelSpectrum, type SpectraCube } from "./spectra";
import { loadSeriesCubes } from "./studyCubes";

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
      ProcessingApplied: [{ Program: "deepMRSI", Version: "0.1", Method: "Coil combination", Details: "MUSICAL" }],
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

// A 3T-like grid: 840 points, the fit window bins [300, 571) of it.
const SF = 123.25;
const DWELL = 1 / 3386.25;
const FULL: SeriesGrid = { n: 840, a: 0, b: 840, dwellS: DWELL, sfMhz: SF };
const BAND: SeriesGrid = { ...FULL, a: 300, b: 571 };
const X = 3;
const step = 1 / (FULL.n * DWELL * SF);
/** ppm of full-grid bin j, ppm rising with the index as the pipeline writes it. */
const binPpm = (j: number) => 4.7 + (j - (FULL.n >> 1)) * step;

/** A Lorentzian line per voxel at NAA, Cr and Cho, scaled by the voxel. */
const lines = (j: number, v: number): [number, number] => {
  let re = 0;
  let im = 0;
  for (const [ppm, amp] of [
    [2.01, 3],
    [3.03, 2],
    [3.2, 1.5],
  ]) {
    const d = (binPpm(j) - ppm) / 0.03;
    re += (amp * (v + 1)) / (1 + d * d);
    im += (amp * (v + 1) * d) / (1 + d * d);
  }
  return [re, im];
};
const spectrum: VoxelSpectra = (v, i) => lines(i, v);
const fit: VoxelSpectra = (v, i) => lines(BAND.a + i, v).map((x) => 0.9 * x) as [number, number];
const baseline: VoxelSpectra = (v, i) => [0.1 * v + 0.001 * i, 0];

const meta = (dir: string) =>
  assignRelativePath(new File([JSON.stringify({ SpectrometerFrequency: [SF] })], "meta.json"), `${dir}/meta.json`);

function legacyFolder(dir: string): File[] {
  return [
    ...legacySeries(dir, "Spectra", X, FULL, spectrum),
    ...legacySeries(dir, "Fits", X, BAND, fit),
    ...legacySeries(dir, "Baselines", X, BAND, baseline),
    meta(dir),
  ];
}

function mrsFolder(dir: string, version: 1 | 2 = 2): File[] {
  return [
    mrsSeries(dir, "Spectra", X, FULL, spectrum, version),
    mrsSeries(dir, "Fits", X, BAND, fit, version),
    mrsSeries(dir, "Baselines", X, BAND, baseline, version),
    meta(dir),
    assignRelativePath(new File(["<!doctype html>"], "mrsi-viewer-v0.16.0.html"), `${dir}/mrsi-viewer-v0.16.0.html`),
  ];
}

async function cubesOf(files: File[]): Promise<Map<string, SpectraCube>> {
  const { reps, warnings } = await loadSeriesCubes(group(await classify(files)));
  expect(warnings).toEqual([]);
  return new Map([...reps].map(([k, v]) => [k, v[0]!]));
}

/** A series' spectrum at voxel v on the Spectra axis, as the plot draws it. */
async function onSpectraAxis(cubes: Map<string, SpectraCube>, name: string, v: number) {
  const axis = ppmAxis(cubes.get("Spectra")!);
  return resampleOntoPpm(await voxelSpectrum(cubes.get(name)!, v, 0, 0), cubes.get(name)!, axis);
}

function expectSame(a: Float32Array, b: Float32Array, tol: number) {
  expect(a.length).toBe(b.length);
  for (let i = 0; i < a.length; i++) {
    if (Number.isNaN(b[i])) expect(a[i]).toBeNaN();
    else expect(Math.abs(a[i] - b[i])).toBeLessThan(tol);
  }
}

describe("a pipeline folder in NIfTI-MRS", () => {
  it("shows spectra, fits and baselines as the same folder in the legacy format does", async () => {
    const legacy = await cubesOf(legacyFolder("legacy"));
    for (const version of [1, 2] as const) {
      const mrs = await cubesOf(mrsFolder(`mrs${version}`, version));
      expect([...mrs.keys()].sort()).toEqual(["Baselines", "Fits", "Spectra"]);
      for (const name of ["Spectra", "Fits", "Baselines"]) {
        const [l, m] = [legacy.get(name)!, mrs.get(name)!];
        expect(m.shape).toEqual(l.shape);
        expect({ ...m.grid, dwelltime_ns: 0 }).toEqual({ ...l.grid, dwelltime_ns: 0 });
        // The .grid.json holds the dwell in whole ns.
        expect(m.grid!.dwelltime_ns).toBeCloseTo(l.grid!.dwelltime_ns, 0);
        expectSame(ppmAxis(m), ppmAxis(l), 1e-5);
        for (let v = 0; v < X; v++) {
          const [a, b] = [await onSpectraAxis(mrs, name, v), await onSpectraAxis(legacy, name, v)];
          expectSame(a.real, b.real, 1e-4 * (v + 1) * 3);
          expectSame(a.imag, b.imag, 1e-4 * (v + 1) * 3);
        }
      }
    }
  });

  it("puts the peaks on their ppm", async () => {
    const mrs = await cubesOf(mrsFolder("mrs"));
    const fits = mrs.get("Fits")!;
    const { real } = await voxelSpectrum(fits, 0, 0, 0);
    const axis = ppmAxis(fits);
    let top = 0;
    real.forEach((r, k) => (r > real[top] ? (top = k) : 0));
    expect(Math.abs(axis[top] - 2.01)).toBeLessThan(step);
  });

  it("prefers NIfTI-MRS over the frequency-domain series beside it", async () => {
    const both = [...legacyFolder("both"), ...mrsFolder("both").filter((f) => f.name.includes(".mrs."))];
    const cubes = await cubesOf(both);
    // The legacy cube is the stored file; the NIfTI-MRS one is transformed in memory.
    expect(cubes.get("Fits")!.file.name).toBe("Fits.f32");
    expectSame(ppmAxis(cubes.get("Fits")!), ppmAxis((await cubesOf(legacyFolder("l2"))).get("Fits")!), 1e-5);
  });

  it("loads a repetition written only as NIfTI-MRS beside one in the legacy format", async () => {
    const { reps, keys } = await loadSeriesCubes(
      group(await classify([...legacyFolder("run/rep_1"), ...mrsFolder("run/rep_2")])),
    );
    expect(keys).toEqual([1, 2]);
    const [legacy, mrs] = reps.get("Fits")!;
    expectSame(ppmAxis(mrs!), ppmAxis(legacy!), 1e-5);
    const [a, b] = [await voxelSpectrum(mrs!, 1, 0, 0), await voxelSpectrum(legacy!, 1, 0, 0)];
    expectSame(a.real, b.real, 1e-4);
  });

  it("ignores the copy of the viewer page in the run folder", async () => {
    const files = await classify(mrsFolder("run"));
    expect(files.find((cf) => cf.file.name.endsWith(".html"))?.category).toBe("ignored");
    const g = group(files);
    expect([...g.spectra.keys()].sort()).toEqual(["Baselines", "Fits", "Spectra"]);
  });
});

describe("NIfTI-MRS from other tools", () => {
  /** A single-voxel FID of one line at `offsetHz` from the carrier, as spec2nii stores it. */
  function svs(
    points: number,
    dwellS: number,
    offsetHz: number,
    header: Record<string, unknown>,
    extraDims: number[] = [],
    form: { version?: 1 | 2; littleEndian?: boolean } = {},
  ) {
    const copies = extraDims.reduce((p, d) => p * d, 1);
    const data = new Float32Array(points * copies * 2);
    for (let c = 0; c < copies; c++) {
      for (let t = 0; t < points; t++) {
        // conj convention: fftshift(fft(conj(fid))) peaks at +offsetHz.
        const a = -2 * Math.PI * offsetHz * t * dwellS;
        const e = Math.exp(-t * dwellS * 20) * (c + 1);
        data[(c * points + t) * 2] = e * Math.cos(a);
        data[(c * points + t) * 2 + 1] = e * Math.sin(a);
      }
    }
    return niftiMrsFile({
      version: form.version ?? 2,
      littleEndian: form.littleEndian,
      dims: [1, 1, 1, points, ...extraDims],
      dwellS,
      header,
      data,
      path: "svs/svs.mrs.nii.gz",
    });
  }

  it("reads a NIfTI-2 file without RxOffset on its own axis", async () => {
    const sf = 297.2;
    const file = svs(1024, 1 / 4000, -2.7 * sf, {
      SpectrometerFrequency: [sf],
      ResonantNucleus: ["1H"],
      SpecFreqChemShift: 4.65,
    });
    const cube = (await cubesOf([file])).get("svs")!;
    expect(cube.shape).toEqual([1, 1, 1, 1024]);
    const { real } = await voxelSpectrum(cube, 0, 0, 0);
    const axis = ppmAxis(cube);
    let top = 0;
    real.forEach((r, k) => (r > real[top] ? (top = k) : 0));
    expect(Math.abs(axis[top] - (4.65 - 2.7))).toBeLessThan(4000 / 1024 / sf);
    expect(axis[512]).toBeCloseTo(4.65, 6);
  });

  it("reads big-endian NIfTI-1 and NIfTI-2", async () => {
    const header = { SpectrometerFrequency: [123.2], SpecFreqChemShift: 4.7 };
    const spectrumOf = async (file: File) => {
      const cube = (await cubesOf([file])).get("svs")!;
      return { axis: ppmAxis(cube), ...(await voxelSpectrum(cube, 0, 0, 0)) };
    };
    const little = await spectrumOf(svs(300, 1 / 2000, 150, header));
    for (const version of [1, 2] as const) {
      const big = await spectrumOf(svs(300, 1 / 2000, 150, header, [], { version, littleEndian: false }));
      expectSame(big.axis, little.axis, 1e-5);
      expectSame(big.real, little.real, 1e-4);
      expectSame(big.imag, little.imag, 1e-4);
    }
  });

  it("loads the receive channels of dim_5 DIM_COIL as series and shows them combined", async () => {
    const file = svs(
      256,
      1 / 2000,
      0,
      { SpectrometerFrequency: [49.9], ResonantNucleus: ["31P"], dim_5: "DIM_COIL" },
      [4],
    );
    const { reps, warnings } = await loadSeriesCubes(group(await classify([file])));
    expect(warnings).toEqual([]);
    expect([...reps.keys()]).toEqual(["svs", "svs_ch1", "svs_ch2", "svs_ch3", "svs_ch4"]);
    const peak = async (name: string) => Math.max(...(await voxelSpectrum(reps.get(name)![0]!, 0, 0, 0)).real);
    // Channel c has amplitude c: weighted by signal, the sum is sqrt(1 + 4 + 9 + 16) times channel 1.
    expect((await peak("svs")) / (await peak("svs_ch1"))).toBeCloseTo(Math.sqrt(30), 4);
    expect((await peak("svs_ch3")) / (await peak("svs_ch1"))).toBeCloseTo(3, 4);
    const cube = reps.get("svs")![0]!;
    expect(cube.nucleus).toBe("31P");
    // No SpecFreqChemShift: the carrier is PCr.
    expect(cube.assumedReference).toBe(true);
    expect(ppmAxis(cube)[128]).toBeCloseTo(0, 6);
  });

  it("takes the first spectrum of a file with dynamics and warns", async () => {
    const file = svs(256, 1 / 2000, 0, { SpectrometerFrequency: [123.2], dim_5: "DIM_DYN" }, [4]);
    const { reps, warnings } = await loadSeriesCubes(group(await classify([file])));
    expect(warnings[0]).toMatch(/4 spectra per voxel/);
    const { real } = await voxelSpectrum(reps.get("svs")![0]!, 0, 0, 0);
    expect(Math.max(...real)).toBeGreaterThan(0);
    // Coil 1 has unit amplitude: its peak is the sum of the decay, not four times it.
    expect(Math.max(...real)).toBeLessThan(110);
  });

  it("puts a file without SpecFreqChemShift on the nucleus's water line", async () => {
    const file = svs(64, 1 / 1000, 0, { SpectrometerFrequency: [123.2] });
    const h = await readNiftiMrsHeader(file);
    expect(h).toMatchObject({ carrierPpm: 4.7, assumedCarrier: true, rxOffsetPpm: 0, points: 64 });
  });
});

describe("parentGrid", () => {
  const head = (points: number, dwellS: number, rx = 0, carrier = 4.7): NiftiMrsHeader => ({
    spectrometerFrequencyMhz: SF,
    dwelltimeNs: dwellS * 1e9,
    points,
    carrierPpm: carrier,
    assumedCarrier: false,
    rxOffsetPpm: rx,
  });
  const nw = BAND.b - BAND.a;
  const band = head(nw, (DWELL * 840) / nw, (BAND.a + (nw >> 1) - 420) * step);

  it("places a band on the full grid of its folder", () => {
    expect(parentGrid(band, [head(840, DWELL), band])).toEqual({
      signalLength: 840,
      intervalA: 300,
      dwelltimeNs: DWELL * 1e9,
      centrePpm: 4.7,
    });
  });

  it("keeps a band on its own grid when the folder has no grid it fits on", () => {
    const g = parentGrid(band, [band, head(840, DWELL / 2), head(840, DWELL, 0, 4.8)]);
    expect(g).toMatchObject({ signalLength: nw, intervalA: 0 });
    expect(g.centrePpm).toBeCloseTo(4.7 + band.rxOffsetPpm, 12);
  });
});
