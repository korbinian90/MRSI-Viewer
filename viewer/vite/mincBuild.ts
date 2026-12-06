// The MINC build (`vite build --mode minc`): the page with NiiVue's MINC
// loader, which is AGPL-3.0-or-later. It carries the AGPL text and a source
// link, and is published with a source archive of exactly that build.

import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { zipSync, type Zippable } from "fflate";
import type { Plugin } from "vite";

/** The notices the MINC page embeds, in order, from the repository root. */
export const MINC_NOTICE_FILES = [
  "viewer/minc/NOTICE.md",
  "viewer/minc/AGPL-3.0.txt",
  "LICENSE",
  "THIRD_PARTY_NOTICES.md",
  "viewer/minc/THIRD_PARTY_NOTICES.md",
];

/** The package whose whole source the archive carries, whatever the bundle used of it. */
const MINC_LOADER = "@niivue/minc-loader";

/** Where the page's source link points. A release links to its release page;
 *  a pre-release (a version with a "-" part), which gets no release page, and
 *  any other build link to the source archive written beside the page, the
 *  only place their exact source is. The dev server writes no archive. */
export function sourceLink(b: {
  serve: boolean;
  release: boolean;
  version: string;
  hash: string;
  repo: string;
  archive: string;
}): string {
  if (b.serve) return `${b.repo}/tree/${b.hash}`;
  if (b.release && !b.version.includes("-")) return `${b.repo}/releases/tag/v${b.version}`;
  return `./${b.archive}`;
}

/** The lines that tell the reader where the source of this build is. */
export function sourceHeader(sourceUrl: string, archiveName: string): string {
  return `Source of this build: ${sourceUrl}\nSource archive: ${archiveName}`;
}

/** The root of the npm package a file in node_modules belongs to. */
function packageRoot(file: string): string | null {
  const parts = file.split(sep);
  const i = parts.lastIndexOf("node_modules");
  if (i < 0 || i + 1 >= parts.length) return null;
  const n = parts[i + 1].startsWith("@") ? 3 : 2;
  return parts.slice(0, i + n).join(sep);
}

/** Every file below `dir`, leaving out folders named in `skip`. */
function walkSkipping(dir: string, skip: Set<string>): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (!statSync(path).isDirectory()) return [path];
    return skip.has(name) ? [] : walkSkipping(path, skip);
  });
}

/** The repository's files as they are on disk: tracked or new and not ignored,
 *  or, without git (an unpacked source archive), everything but dependencies
 *  and build output. */
function repositoryFiles(repoRoot: string): string[] {
  try {
    return execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], {
      cwd: repoRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    })
      .split("\0")
      .filter((f) => f && existsSync(join(repoRoot, f)))
      .map((f) => resolve(repoRoot, f));
  } catch {
    return walkSkipping(repoRoot, new Set([".git", "node_modules", "dist", "dist-minc"]));
  }
}

/** The files of the source archive, relative to the repository root: the
 *  repository's files, and the whole installed package (without its own
 *  dependencies) of every dependency the bundle was built from, and of the
 *  MINC loader. A worker's imports are built apart from the page's module
 *  graph, so whole packages are taken rather than the modules seen. */
export function sourceFiles(repoRoot: string, moduleIds: Iterable<string>, viewerRoot: string): string[] {
  const files = new Set(repositoryFiles(repoRoot));
  const packages = new Set([join(viewerRoot, "node_modules", ...MINC_LOADER.split("/"))]);
  for (const id of moduleIds) {
    if (id.startsWith("\0")) continue;
    const root = packageRoot(resolve(id.split("?")[0]));
    if (root && existsSync(root)) packages.add(root);
  }
  for (const root of packages) walkSkipping(root, new Set(["node_modules"])).forEach((f) => files.add(f));
  return [...files].map((f) => relative(repoRoot, f).split(sep).join("/")).sort();
}

/** Write `archiveName` beside the page: a zip of `sourceFiles` under one folder. */
export function sourceArchive(archiveName: string): Plugin {
  let viewerRoot = "";
  let outDir = "";
  let moduleIds: string[] = [];
  return {
    name: "minc-source-archive",
    apply: "build",
    configResolved(config) {
      viewerRoot = config.root;
      outDir = resolve(config.root, config.build.outDir);
    },
    generateBundle() {
      moduleIds = [...this.getModuleIds()];
    },
    closeBundle() {
      if (moduleIds.length === 0) return;
      const repoRoot = dirname(viewerRoot);
      const folder = archiveName.replace(/\.zip$/, "");
      const zip: Zippable = {};
      for (const f of sourceFiles(repoRoot, moduleIds, viewerRoot)) {
        zip[`${folder}/${f}`] = [readFileSync(join(repoRoot, f)), { mtime: new Date("1980-01-02T00:00:00Z") }];
      }
      writeFileSync(join(outDir, archiveName), zipSync(zip, { level: 9 }));
    },
  };
}
