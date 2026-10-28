import { describe, expect, it } from "vitest";
import { ascii, bytes, el, fileFromBytes, part10 } from "./dicomFixture";
import { parseNucleus, studyNucleus } from "./nucleus";
import { dicomSeconds, filesOfRepetition, repetitionFolder, splitRepetitions } from "./repetitions";
import { normalised, peakIntegrals, timeCourseCsv } from "./timeCourse";

/** The head of an Enhanced MR Spectroscopy object: SOP class, content time
 *  and acquisition number. */
function mrs(name: string, acq: number, time: string, sop = "1.2.840.10008.5.1.4.1.1.4.2"): File {
  return fileFromBytes(
    name,
    part10(
      bytes(
        el(0x0008, 0x0016, "UI", ascii(sop)),
        // One acquisition time for every repetition, as the scanner reconstruction writes it.
        el(0x0008, 0x002a, "DT", ascii("20261026090600.105")),
        el(0x0008, 0x0023, "DA", ascii("20261026")),
        el(0x0008, 0x0033, "TM", ascii(time)),
        el(0x0020, 0x0012, "IS", ascii(String(acq))),
      ),
    ),
  );
}

function inFolder(path: string): File {
  const f = new File([], path.split("/").pop()!);
  Object.defineProperty(f, "webkitRelativePath", { value: path });
  return f;
}

describe("parseNucleus", () => {
  it("reads DICOM, NIfTI-MRS and meta.json spellings", () => {
    expect(parseNucleus("2H")).toBe("2H");
    expect(parseNucleus(["1H"])).toBe("1H");
    expect(parseNucleus(" 2h ")).toBe("2H");
    expect(parseNucleus("13C")).toBeUndefined();
    expect(studyNucleus([{ nucleus: "2H" }, {}])).toBe("2H");
    expect(studyNucleus([{}])).toBe("1H");
  });
});

describe("splitRepetitions", () => {
  it("orders Enhanced MRS objects by content time when they share one AcquisitionNumber", async () => {
    const a = mrs("a.dcm", 1, "091338");
    const b = mrs("b.dcm", 1, "090600");
    const c = mrs("c.dcm", 1, "090656.9");
    const r = await splitRepetitions([a, b, c]);
    expect(r.groups).toEqual([[b], [c], [a]]);
    r.times.forEach((t, i) => expect(t).toBeCloseTo([0, 56.9, 458][i], 6));
    expect(r.warning).toBeUndefined();
  });

  it("orders by a distinct AcquisitionNumber first", async () => {
    const a = mrs("a.dcm", 2, "090000");
    const b = mrs("b.dcm", 1, "090500");
    expect((await splitRepetitions([a, b])).groups).toEqual([[b], [a]]);
  });

  it("keeps the listing order with a warning when nothing tells the objects apart", async () => {
    const a = mrs("a.dcm", 1, "090000");
    const b = mrs("b.dcm", 1, "090000");
    const r = await splitRepetitions([a, b]);
    expect(r.groups).toEqual([[a], [b]]);
    expect(r.warning).toMatch(/file order/);
  });

  it("keeps a classic series and a single object as one repetition", async () => {
    const a = mrs("a.ima", 1, "090000", "1.3.12.2.1107.5.9.1");
    const b = mrs("b.ima", 1, "090100", "1.3.12.2.1107.5.9.1");
    expect((await splitRepetitions([a, b])).groups).toEqual([[a, b]]);
    expect((await splitRepetitions([a])).groups).toEqual([[a]]);
  });

  it("groups offline rep_<n> folders by n", async () => {
    const r10 = inFolder("run/rep_10/Spectra.nii.gz");
    const r2 = inFolder("run/rep_2/Spectra.nii.gz");
    const r1 = inFolder("run/rep_1/Spectra.nii.gz");
    expect(repetitionFolder(r10)).toBe(10);
    expect((await splitRepetitions([r10, r2, r1])).groups).toEqual([[r1], [r2], [r10]]);
    expect(filesOfRepetition([r10, r2, r1], 1)).toEqual([r2]);
    expect(filesOfRepetition([r1], 3)).toEqual([r1]);
  });
});

describe("dicomSeconds", () => {
  it("reads a DT, or a DA with a TM", () => {
    expect(dicomSeconds("20261026090600.5") - dicomSeconds(undefined, "20261026", "090559")).toBeCloseTo(1.5, 6);
    expect(dicomSeconds("20261026090600+0100")).toBe(dicomSeconds(undefined, "20261026", "090600"));
    expect(dicomSeconds(undefined, "20261026", undefined)).toBeNaN();
  });
});

describe("time course", () => {
  const ppm = Float32Array.from([5, 4.8, 4.6, 4.4, 3.9, 3.8, 3.7, 2.4, 1.3]);
  const re = Float32Array.from([0, 3, 0, 0, 0, 2, 0, 1, 0]);
  const im = Float32Array.from([0, 4, 0, 0, 0, 0, 0, 0, 0]);

  it("integrates |spectrum| within a quarter ppm of each peak", () => {
    // Step 0.2 ppm; HDO holds 4.8 and 4.6 (|5| + 0), Glc 3.9..3.7 (2), Glx 1, Lac 0.
    peakIntegrals(ppm, re, im).forEach((v, i) => expect(v).toBeCloseTo([1, 0.4, 0.2, 0][i], 5));
  });

  it("normalises to HDO or to the first repetition, and writes CSV", () => {
    const v = [[2, 1, 4, 0], [4, 3, 4, 1]];
    expect(normalised(v, "hdo")).toEqual([[1, 0.5, 2, 0], [1, 0.75, 1, 0.25]]);
    expect(normalised(v, "first")[1]).toEqual([2, 3, 1, Infinity]);
    expect(timeCourseCsv([0, 90], v).split("\n").slice(0, 3)).toEqual([
      "repetition,time_min,HDO,Glc,Glx,Lac",
      "1,0.000,2.00000,1.00000,4.00000,0.00000",
      "2,1.500,4.00000,3.00000,4.00000,1.00000",
    ]);
  });
});
