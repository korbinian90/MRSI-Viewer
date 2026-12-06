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

/** The lines that tell the reader where the source of this build is. */
export function sourceHeader(sourceUrl: string, archiveName: string): string {
  return `Source of this build: ${sourceUrl}\nSource archive: ${archiveName}`;
}

/** Every file below `dir`. */
function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

/** The root of the npm package a file in node_modules belongs to. */
function packageRoot(file: string): string | null {
  const parts = file.split(sep);
  const i = parts.lastIndexOf("node_modules");
  if (i < 0 || i + 1 >= parts.length) return null;
  const n = parts[i + 1].startsWith("@") ? 3 : 2;
  return parts.slice(0, i + n).join(sep);
}

/** The files of the source archive, relative to the repository root: the
 *  repository's files as they are on disk (tracked or new, not ignored), the
 *  dependency files the bundle was built from with each package's manifest and
 *  licence, and the whole MINC loader package. */
export function sourceFiles(repoRoot: string, moduleIds: Iterable<string>, viewerRoot: string): string[] {
  const listed = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], {
    cwd: repoRoot,
    encoding: "utf8",
  })
    .split("\0")
    .filter((f) => f && existsSync(join(repoRoot, f)));
  const files = new Set(listed.map((f) => resolve(repoRoot, f)));
  const packages = new Set<string>();
  for (const id of moduleIds) {
    if (id.startsWith("\0")) continue;
    const path = resolve(id.split("?")[0]);
    if (!path.includes(`${sep}node_modules${sep}`) || !existsSync(path)) continue;
    files.add(path);
    const root = packageRoot(path);
    if (root) packages.add(root);
  }
  packages.add(join(viewerRoot, "node_modules", ...MINC_LOADER.split("/")));
  for (const root of packages) {
    if (root.endsWith(join("node_modules", ...MINC_LOADER.split("/")))) {
      walk(root).forEach((f) => files.add(f));
      continue;
    }
    for (const name of readdirSync(root)) {
      if (/^(package\.json|licen[cs]e|copying|notice)/i.test(name)) files.add(join(root, name));
    }
  }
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
