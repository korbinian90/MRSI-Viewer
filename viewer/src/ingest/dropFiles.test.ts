import { describe, it, expect } from "vitest";
import {
  assignRelativePath,
  collectFilesFromEntries,
  filesFromDataTransfer,
} from "./dropFiles";

// --- Fake FileSystem* entries (structural; no real DOM) ----------------------

function fileEntry(fullPath: string): any {
  const name = fullPath.split("/").pop() ?? "file";
  return {
    isFile: true,
    isDirectory: false,
    fullPath,
    file: (ok: (f: File) => void) => ok(new File([], name)),
  };
}

/** Directory entry whose reader yields the given batches, then an empty one. */
function dirEntry(fullPath: string, batches: any[][]): any {
  let i = 0;
  return {
    isFile: false,
    isDirectory: true,
    fullPath,
    createReader: () => ({
      readEntries: (ok: (e: any[]) => void) => {
        ok(i < batches.length ? batches[i++] : []);
      },
    }),
  };
}

describe("assignRelativePath", () => {
  it("sets webkitRelativePath and strips a leading slash", () => {
    const f = assignRelativePath(new File([], "a.dcm"), "/study/sub/a.dcm");
    expect(f.webkitRelativePath).toBe("study/sub/a.dcm");
  });
});

describe("collectFilesFromEntries", () => {
  it("recurses directories and mirrors fullPath onto webkitRelativePath", async () => {
    const tree = [
      dirEntry("/study", [
        [fileEntry("/study/a.dcm"), dirEntry("/study/sub", [[fileEntry("/study/sub/b.dcm")]])],
      ]),
    ];
    const files = await collectFilesFromEntries(tree);
    expect(files.map((f) => f.webkitRelativePath).sort()).toEqual([
      "study/a.dcm",
      "study/sub/b.dcm",
    ]);
  });

  it("drains a directory reader across multiple batches", async () => {
    const dir = dirEntry("/d", [
      [fileEntry("/d/1.dcm"), fileEntry("/d/2.dcm")],
      [fileEntry("/d/3.dcm")],
    ]);
    const files = await collectFilesFromEntries([dir]);
    expect(files.length).toBe(3);
  });
});

describe("filesFromDataTransfer", () => {
  it("walks dropped folder entries", async () => {
    const dt = {
      items: [{ kind: "file", webkitGetAsEntry: () => dirEntry("/s", [[fileEntry("/s/a.dcm")]]) }],
      files: [],
    } as unknown as DataTransfer;
    const files = await filesFromDataTransfer(dt);
    expect(files.length).toBe(1);
    expect(files[0].webkitRelativePath).toBe("s/a.dcm");
  });

  it("falls back to the flat file list when entries are unavailable", async () => {
    const dt = {
      items: null,
      files: [new File([], "loose.dcm")],
    } as unknown as DataTransfer;
    const files = await filesFromDataTransfer(dt);
    expect(files.length).toBe(1);
    expect(files[0].webkitRelativePath).toBe("loose.dcm");
  });
});
