import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { unzipSync } from "fflate";
import { build } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const viewerRoot = resolve(fileURLToPath(new URL(".", import.meta.url)), "..");
const out = mkdtempSync(join(tmpdir(), "voxelspectrum-builds-"));

/** Build in `mode` into its own folder; the folder's files by name. */
async function buildMode(mode: string): Promise<Map<string, Buffer>> {
  const outDir = join(out, mode);
  await build({
    root: viewerRoot,
    configFile: join(viewerRoot, "vite.config.ts"),
    mode,
    logLevel: "silent",
    build: { outDir, emptyOutDir: true },
  });
  return new Map(readdirSync(outDir).map((f) => [f, readFileSync(join(outDir, f))]));
}

/** The page the build names for sharing. */
function page(files: Map<string, Buffer>): string {
  const name = [...files.keys()].find((f) => f.endsWith(".html") && f !== "index.html");
  expect(name).toBeDefined();
  return files.get(name!)!.toString("utf8");
}

let mit: Map<string, Buffer>;
let minc: Map<string, Buffer>;

beforeAll(async () => {
  mit = await buildMode("production");
  minc = await buildMode("minc");
});

afterAll(() => rmSync(out, { recursive: true, force: true }));

describe("default build", () => {
  it("leaves the MINC loader, its AGPL text and the source link out", () => {
    const html = page(mit);
    expect(html).not.toContain("Affero");
    expect(html).not.toContain("is not a readable MINC file");
    // The BrainBrowser NetCDF (MINC 1) and HDF5 (MINC 2) readers.
    expect(html).not.toContain("does not look like a NetCDF file");
    expect(html).not.toContain("HDF5 Fletcher32 checksum mismatch");
    expect(html).not.toContain("Source of this build");
    expect(html).toContain("MINC files are not supported");
    expect([...mit.keys()].some((f) => f.endsWith(".zip"))).toBe(false);
  });
});

describe("MINC build", () => {
  it("names its files -minc", () => {
    expect([...minc.keys()].filter((f) => f !== "index.html").every((f) => /-minc(-source\.zip|\.html)$/.test(f))).toBe(
      true,
    );
  });

  it("carries the loader, the AGPL text, the licence statement and the source link", () => {
    const html = page(minc);
    expect(html).toContain("is not a readable MINC file");
    expect(html).toContain("does not look like a NetCDF file");
    expect(html).toContain("HDF5 Fletcher32 checksum mismatch");
    expect(html).toContain("GNU AFFERO GENERAL PUBLIC LICENSE");
    expect(html).toContain("This file as a whole is therefore distributed under");
    expect(html).toContain("@niivue/minc-loader (AGPL-3.0-or-later)");
    expect(html).toContain(">Source<");
    // A development build links to the source archive written beside it.
    const archive = [...minc.keys()].find((f) => f.endsWith("-source.zip"))!;
    expect(html).toContain(`Source of this build: ./${archive}`);
  });

  it("writes a source archive with the repository and the pinned loader source", () => {
    const name = [...minc.keys()].find((f) => f.endsWith("-source.zip"))!;
    expect(page(minc)).toContain(`Source archive: ${name}`);
    const files = Object.keys(unzipSync(new Uint8Array(minc.get(name)!)));
    const folder = name.replace(/\.zip$/, "");
    for (const f of [
      "LICENSE",
      "viewer/package.json",
      "viewer/package-lock.json",
      "viewer/src/ingest/minc.ts",
      "viewer/minc/AGPL-3.0.txt",
      "viewer/node_modules/@niivue/minc-loader/package.json",
      "viewer/node_modules/@niivue/minc-loader/src/lib/loader.js",
      "viewer/node_modules/@niivue/minc-loader/src/lib/hdf5.js",
      "viewer/node_modules/@niivue/minc-loader/src/lib/cdf.js",
      // Built into the page through the dcm2niix worker, outside the page's module graph.
      "viewer/node_modules/@niivue/dcm2niix/dist/dcm2niix.jpeg.js",
      "viewer/node_modules/@niivue/dcm2niix/dist/dcm2niix.jpeg.wasm",
    ]) {
      expect(files).toContain(`${folder}/${f}`);
    }
    expect(files.some((f) => f.includes("/dist/") && f.startsWith(`${folder}/viewer/dist`))).toBe(false);
  });
});
