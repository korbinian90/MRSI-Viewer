import { afterEach, describe, expect, it } from "vitest";
import {
  beginLoad,
  formatLoadReport,
  inventory,
  mark,
  noteRead,
  notePickerClick,
  span,
  spanAll,
  timedRead,
  traceCount,
  resetLoadTraces,
} from "./loadTrace";

function file(path: string, bytes: number): File {
  const f = new File([new Uint8Array(bytes)], path.split("/").pop()!);
  Object.defineProperty(f, "webkitRelativePath", { value: path });
  return f;
}

const SECRET = "SUBJ-0042_secret_name";
const study = [
  file(`${SECRET}/maps/NAA.nii.gz`, 3000),
  file(`${SECRET}/maps/Cr.nii`, 2000),
  file(`${SECRET}/dicom/a/b/1.3.12.2.1107.5`, 500),
  file(`${SECRET}/dicom/IM0001`, 400),
  file(`${SECRET}/dicom/x.IMA`, 300),
  file(`${SECRET}/Parameters.mat`, 200),
  file(`${SECRET}/meta.json`, 100),
  file(`${SECRET}/notes.txt`, 10),
];

afterEach(resetLoadTraces);

describe("loadTrace", () => {
  it("counts files and bytes by extension, the largest sizes and the depth, without names", () => {
    const lines = inventory(study).join("\n");
    expect(lines).toContain("Files: 8, 6.4 kB, max folder depth 4");
    expect(lines).toMatch(/\.nii\.gz\s+1 files {2}2\.9 kB/);
    expect(lines).toMatch(/\.dcm\/none\s+2 files {2}900 B/);
    expect(lines).toMatch(/\.ima\s+1 files {2}300 B/);
    expect(lines).toMatch(/\.mat\s+1 files/);
    expect(lines).toMatch(/\.json\s+1 files/);
    expect(lines).toMatch(/other\s+1 files {2}10 B/);
    expect(lines).toContain("largest: 2.9 kB, 2.0 kB, 500 B, 400 B, 300 B");
    expect(lines).not.toContain("NAA");
  });

  it("records spans, their status and marks in the latest load", async () => {
    beginLoad("drop", study, { label: "drop folder walk", ms: 1234 });
    expect(await span("classify", () => 7)).toBe(7);
    let cancelled = false;
    await span(
      "base image",
      async () => {
        cancelled = true;
      },
      () => cancelled,
    );
    await expect(span("map overlay", () => Promise.reject(new Error("bad")))).rejects.toThrow("bad");
    const loaders = spanAll({ seriesCubes: async (n: number) => n * 2 });
    expect(await loaders.seriesCubes(4)).toBe(8);
    mark("first spectrum shown");
    mark("first spectrum shown");
    const report = formatLoadReport("v1.0.0");
    expect(report).toContain("Listing: 1234 ms (drop folder walk)");
    expect(report).toMatch(/classify\s+\+\d+ ms\s+\d+ ms\n/);
    expect(report).toMatch(/base image .* cancelled/);
    expect(report).toMatch(/map overlay .* failed/);
    expect(report).toMatch(/seriesCubes\s+\+/);
    expect(report.match(/first spectrum shown/g)).toHaveLength(1);
  });

  it("aggregates reads by kind and lists the slowest", () => {
    beginLoad("picker", study);
    noteRead("nifti", 1024 ** 2, 100, 4 * 1024 ** 2);
    noteRead("nifti", 1024 ** 2, 300, 4 * 1024 ** 2);
    for (let i = 0; i < 10; i++) noteRead("dicom head", 1024, 1);
    noteRead("dcm2niix", 5 * 1024 ** 2, 900);
    const report = formatLoadReport("v1.0.0");
    expect(report).toContain("nifti        2 x, 2.0 MB (8.0 MB inflated), 400 ms");
    expect(report).toContain("dicom head   10 x, 10.0 kB, 10 ms");
    expect(report).toContain("Slowest reads:\n    dcm2niix 5.0 MB: 900 ms\n    nifti 1.0 MB (4.0 MB inflated): 300 ms");
    expect(report.split("Slowest reads:")[1].trim().split("\n")).toHaveLength(5);
  });

  it("counts a failed read and rethrows its error unchanged", async () => {
    beginLoad("drop", study);
    const err = new Error("unreadable");
    await expect(timedRead("nifti", 2048, () => Promise.reject(err))).rejects.toBe(err);
    expect(await timedRead("nifti", 1024, async () => 1)).toBe(1);
    const report = formatLoadReport("v1");
    expect(report).toMatch(/nifti {8}2 x, 3\.0 kB, \d+ ms, 1 failed/);
    expect(report).not.toContain("unreadable");
  });

  it("keeps per-kind totals and only the five slowest of many reads", () => {
    beginLoad("drop", study);
    for (let i = 0; i < 100000; i++) noteRead("dicom head", 1, i % 1000);
    const report = formatLoadReport("v1");
    expect(report).toContain("dicom head   100000 x, 97.7 kB, 49950000 ms");
    const slowest = report.split("Slowest reads:")[1].trim().split("\n");
    expect(slowest.map((l) => l.trim())).toEqual(Array(5).fill("dicom head 1 B: 999 ms"));
  });

  it("times the folder dialog for a picker load", () => {
    notePickerClick();
    beginLoad("picker", study);
    expect(formatLoadReport("v1")).toMatch(
      /Listing: \d+ ms \(folder dialog open to files delivered, includes time in the dialog\)/,
    );
    beginLoad("picker", study);
    expect(formatLoadReport("v1").match(/Listing:/g)).toHaveLength(1);
  });

  it("keeps the last five loads and records nothing without one", async () => {
    noteRead("nifti", 1, 1);
    await span("classify", () => 0);
    expect(traceCount()).toBe(0);
    for (let i = 0; i < 7; i++) beginLoad("drop", [file(`d/${i}.nii`, i + 1)]);
    expect(traceCount()).toBe(5);
    const report = formatLoadReport("v1");
    expect(report).toContain("Files: 1, 3 B");
    expect(report).not.toContain("Files: 1, 2 B");
    expect(report).toContain("Page: ");
    expect(report).toContain("CPU threads: ");
  });

  it("never names a file", async () => {
    beginLoad("add", study);
    await span("classify", () => null);
    noteRead("mat", 200, 3);
    expect(formatLoadReport("v1")).not.toContain(SECRET);
  });
});
