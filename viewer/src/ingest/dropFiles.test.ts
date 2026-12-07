import { describe, it, expect } from "vitest";
import {
  assignRelativePath,
  collectFilesFromEntries,
  dropReadError,
  dropSideAt,
  emptyDropError,
  filesFromDataTransfer,
  outsideBox,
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
      dirEntry("/study", [[fileEntry("/study/a.dcm"), dirEntry("/study/sub", [[fileEntry("/study/sub/b.dcm")]])]]),
    ];
    const files = await collectFilesFromEntries(tree);
    expect(files.map((f) => f.webkitRelativePath).sort()).toEqual(["study/a.dcm", "study/sub/b.dcm"]);
  });

  it("drains a directory reader across multiple batches", async () => {
    const dir = dirEntry("/d", [[fileEntry("/d/1.dcm"), fileEntry("/d/2.dcm")], [fileEntry("/d/3.dcm")]]);
    const files = await collectFilesFromEntries([dir]);
    expect(files.length).toBe(3);
  });
});

describe("collectFilesFromEntries — drains each reader before recursing", () => {
  // Models the Chromium quirk this walk must survive: a DirectoryReader yields
  // its children in batches, and is silently invalidated (returns [] early) if
  // reads on *other* readers are interleaved before it is drained. Callbacks
  // fire asynchronously, like the real FileSystem API. A naive walk that
  // recurses into batch 1 before reading batch 2 loses the later siblings.
  let active: any = null;

  function asyncFile(fullPath: string): any {
    const name = fullPath.split("/").pop() ?? "file";
    return {
      isFile: true,
      fullPath,
      file: (ok: (f: File) => void) => setTimeout(() => ok(new File([], name)), 0),
    };
  }

  function fragileDir(fullPath: string, batches: any[][]): any {
    return {
      isDirectory: true,
      fullPath,
      createReader() {
        let idx = 0;
        let broken = false;
        const reader: any = {
          readEntries(ok: (e: any[]) => void) {
            setTimeout(() => {
              if (broken) return ok([]);
              // Reading us interrupts whoever was still mid-drain -> break them.
              if (active && active !== reader && active.hasMore()) active.markBroken();
              active = reader;
              ok(idx < batches.length ? batches[idx++] : []);
            }, 0);
          },
          hasMore: () => !broken && idx < batches.length,
          markBroken: () => {
            broken = true;
          },
        };
        return reader;
      },
    };
  }

  it("keeps sibling folders returned in a later batch (regression)", async () => {
    active = null;
    // One study dir whose 3 series come back in TWO batches; the third series
    // (the one that used to be dropped, e.g. the anatomical/spectra folder)
    // is alone in the second batch.
    const study = fragileDir("/study", [
      [
        fragileDir("/study/maps_a", [[asyncFile("/study/maps_a/1.dcm")]]),
        fragileDir("/study/maps_b", [[asyncFile("/study/maps_b/2.dcm")]]),
      ],
      [fragileDir("/study/anatomical", [[asyncFile("/study/anatomical/3.dcm")]])],
    ]);
    const files = await collectFilesFromEntries([study]);
    expect(files.map((f) => f.webkitRelativePath).sort()).toEqual([
      "study/anatomical/3.dcm",
      "study/maps_a/1.dcm",
      "study/maps_b/2.dcm",
    ]);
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

describe("dropSideAt", () => {
  const box = { left: 100, width: 200 };

  it("replaces on the left half and adds on the right half", () => {
    expect(dropSideAt(100, box)).toBe("replace");
    expect(dropSideAt(199, box)).toBe("replace");
    expect(dropSideAt(200, box)).toBe("add");
    expect(dropSideAt(300, box)).toBe("add");
  });
});

describe("outsideBox", () => {
  const box = { left: 10, right: 20, top: 30, bottom: 40 };

  it("counts the left and top edges in and the right and bottom edges out", () => {
    expect(outsideBox(10, 30, box)).toBe(false);
    expect(outsideBox(19.5, 39.5, box)).toBe(false);
    expect(outsideBox(20, 35, box)).toBe(true);
    expect(outsideBox(15, 40, box)).toBe(true);
    expect(outsideBox(9, 35, box)).toBe(true);
    expect(outsideBox(15, 29, box)).toBe(true);
  });
});

describe("drop errors", () => {
  it("points a file:// page at the button of the side dropped on", () => {
    expect(dropReadError("add", true, new Error("EncodingError"))).toContain('Use the "+ Add to study" button');
    expect(emptyDropError("replace", true, 1, "Files")).toContain('Use the "Choose a study folder" button');
  });

  it("names the error of a failed read over http", () => {
    expect(dropReadError("replace", false, new Error("boom"))).toBe("Drop failed reading the folder: boom");
    expect(dropReadError("replace", false, "odd")).toBe("Drop failed reading the folder: odd");
  });

  it("reports what an empty drop carried", () => {
    expect(emptyDropError("add", false, 2, "Files,text/plain")).toBe(
      'Drop saw 2 item(s) [types: Files,text/plain] but extracted 0 files. Use the "+ Add to study" button instead.',
    );
    // A file:// drop of no items is not the folder block.
    expect(emptyDropError("replace", true, 0, "(none)")).toContain("Drop saw 0 item(s)");
  });
});
