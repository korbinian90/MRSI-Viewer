import { describe, expect, it } from "vitest";
import { channelOf, channelParent, channelSeriesName, combineChannels, combineFids, recordSeries } from "./channels";
import { storedCube } from "./cubeFixture";
import { ascii, bytes, el, elLong, fileFromBytes, part10, sq1, sqItem } from "./dicomFixture";
import { DISPLAY_PPM, defaultReferencePpm, fieldStrengthT, parseNucleus } from "./nucleus";
import { splitRepetitions } from "./repetitions";
import { voxelSpectrum } from "./spectra";
import { peakMarkers } from "../ui/plotStyle";

/** The head of an Enhanced MR Spectroscopy object whose receive coil lists `elements` elements. */
function channelObject(name: string, time: string, elements: number): File {
  const coil = elLong(
    0x0018,
    0x9045,
    "SQ",
    bytes(...Array.from({ length: elements }, (_, i) => sqItem(el(0x0018, 0x9047, "SH", ascii(`P${i + 1}`))))),
  );
  return fileFromBytes(
    name,
    part10(
      bytes(
        el(0x0008, 0x0016, "UI", ascii("1.2.840.10008.5.1.4.1.1.4.2")),
        el(0x0008, 0x002a, "DT", ascii("20261203104651.2175")),
        el(0x0008, 0x0023, "DA", ascii("20261203")),
        el(0x0008, 0x0033, "TM", ascii(time)),
        el(0x0020, 0x0012, "IS", ascii("1 ")),
        sq1(0x5200, 0x9229, sq1(0x0018, 0x9042, coil)),
      ),
    ),
  );
}

describe("31P", () => {
  it("reads the nucleus, puts PCr at 0 ppm and marks the 31P peaks", () => {
    expect(parseNucleus("31P")).toBe("31P");
    expect(parseNucleus(["31p"])).toBe("31P");
    expect(defaultReferencePpm("31P")).toBe(0);
    expect(defaultReferencePpm(undefined)).toBe(4.7);
    expect(fieldStrengthT(49.888344, "31P")).toBeCloseTo(2.895, 3);
    expect(DISPLAY_PPM["31P"]).toEqual([10, -20]);
    expect(DISPLAY_PPM["1H"]).toBeUndefined();
    const marks = peakMarkers("31P");
    expect(marks.find((m) => m.label === "PCr")?.ppm).toBe(0);
    expect(marks.map((m) => m.label)).not.toContain("NAA");
  });
});

describe("channel series names", () => {
  it("puts the channel after the series base, before suppression and fitter", () => {
    expect(channelSeriesName("Spectra", 3)).toBe("Spectra_ch3");
    expect(channelSeriesName("Spectra_walrus", 1)).toBe("Spectra_ch1_walrus");
    expect(channelOf("Spectra_ch1_walrus")).toBe(1);
    expect(channelOf("Spectra_ch12")).toBe(12);
    expect(channelOf("Spectra_walrus")).toBeNull();
    expect(channelOf("svs_ch0")).toBeNull();
    expect(channelParent("Spectra_ch1_walrus")).toBe("Spectra_walrus");
    expect(channelParent("svs_ch0")).toBe("svs_ch0");
    // A series loaded under a channel-like name keeps its own records.
    expect(recordSeries("Spectra_ch1", [new Set(["Spectra"])])).toBe("Spectra");
    expect(recordSeries("Spectra_ch1", [new Set(["Spectra_ch1"])])).toBe("Spectra_ch1");
  });
});

describe("splitRepetitions with receive channels", () => {
  it("takes one object per coil element, all of one time, as channels in file order", async () => {
    const files = [10, 2, 1].map((n) => channelObject(`Spectra_${n}.dcm`, "104651.2175", 3));
    const r = await splitRepetitions(files);
    expect(r.channels).toEqual([[files[2]], [files[1]], [files[0]]]);
    expect(r.groups).toEqual([files]);
    expect(r.keys).toEqual([null]);
  });

  it("keeps objects of different times as repetitions", async () => {
    const files = [channelObject("a.dcm", "090000", 2), channelObject("b.dcm", "090100", 2)];
    const r = await splitRepetitions(files);
    expect(r.channels).toBeUndefined();
    expect(r.groups).toEqual([[files[0]], [files[1]]]);
  });

  it("keeps objects without a recorded time as repetitions", async () => {
    const files = [channelObject("a.dcm", "", 2), channelObject("b.dcm", "", 2)];
    expect((await splitRepetitions(files)).channels).toBeUndefined();
  });

  it("keeps the file-order warning when the count is not the coil's", async () => {
    const r = await splitRepetitions([channelObject("a.dcm", "090000", 8), channelObject("b.dcm", "090000", 8)]);
    expect(r.channels).toBeUndefined();
    expect(r.warning).toMatch(/file order/);
  });
});

describe("combineFids", () => {
  it("aligns the channels' phases, weights them by signal and keeps one channel's noise", () => {
    const T = 16;
    const fid = (amp: number, phase: number) => {
      const s = new Float32Array(2 * T);
      for (let t = 0; t < T; t++) {
        const a = phase + 0.3 * t;
        s[2 * t] = amp * Math.exp(-t / 50) * Math.cos(a);
        s[2 * t + 1] = amp * Math.exp(-t / 50) * Math.sin(a);
      }
      return s;
    };
    const out = new Float32Array(2 * T);
    combineFids([fid(1, 0.4), fid(2, -1.9)], T, out);
    // conj(w) aligns both at the phase of their first points' mean; amplitude sqrt(1 + 4).
    const ref = fid(Math.sqrt(5), 0);
    let mean = [0, 0];
    for (let t = 0; t < 8; t++) mean = [mean[0] + ref[2 * t], mean[1] + ref[2 * t + 1]];
    const turn = -Math.atan2(mean[1], mean[0]);
    for (let t = 0; t < T; t++) {
      const [a, b] = [ref[2 * t], ref[2 * t + 1]];
      expect(out[2 * t]).toBeCloseTo(a * Math.cos(turn) - b * Math.sin(turn), 4);
      expect(out[2 * t + 1]).toBeCloseTo(a * Math.sin(turn) + b * Math.cos(turn), 4);
    }
  });

  it("leaves a voxel without signal at zero", () => {
    const out = new Float32Array(8).fill(7);
    combineFids([new Float32Array(8), new Float32Array(8)], 4, out);
    expect([...out]).toEqual(new Array(8).fill(0));
  });
});

describe("combineChannels", () => {
  it("combines FID cubes slice by slice into one in-memory cube", async () => {
    const shape: [number, number, number, number] = [2, 1, 2, 8];
    const amp = [1, 3];
    const channels = amp.map((a) =>
      storedCube(shape, (x, _y, z, t) => [a * (1 + x + 2 * z) * Math.exp(-t / 4), 0], {
        timeDomain: true,
        perSliceFiles: a === 3,
        dataOffset: 12,
      }),
    );
    const { cube } = await combineChannels(channels, "Spectra");
    expect(cube).toMatchObject({ name: "Spectra", dataOffset: 0, files: undefined, isTimeDomain: true });
    // It records the files of every channel it was combined from.
    expect(cube.sources).toEqual([channels[0].file, ...channels[1].files!]);
    const c = await voxelSpectrum(cube, 1, 0, 1);
    const one = await voxelSpectrum(channels[0], 1, 0, 1);
    c.real.forEach((v, i) => expect(v).toBeCloseTo(Math.sqrt(10) * one.real[i], 3));
  });

  it("refuses channels stored as spectra", async () => {
    const c = storedCube([1, 1, 1, 4], () => [1, 0]);
    await expect(combineChannels([c, c], "Spectra")).rejects.toThrow(/stored as spectra/);
  });
});
