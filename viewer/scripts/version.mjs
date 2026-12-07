// Compile-time version info, shared by vite.config.ts (which bakes it into
// the bundle via `define`) and the release workflow. All git reads happen here
// so there is a single source of truth.
//
// Run from anywhere under the repo: git ops use `git rev-parse --show-toplevel`
// as cwd, so this also works when invoked from viewer/.
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));
// scripts/ lives under viewer/, so package.json is one level up.
const PACKAGE_JSON = join(__dirname, "..", "package.json");

/** Repo root via git, so git commands work regardless of the caller's cwd. */
function repoRoot() {
  try {
    return execSync("git rev-parse --show-toplevel", {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    // An unpacked source archive has no git; the root is the parent of viewer/.
    return join(__dirname, "..", "..");
  }
}

/** Run a git command at the repo root. Returns "" on any failure so a missing
 *  git binary or detached/empty repo never breaks the build. */
function git(args, root) {
  try {
    return execSync(`git ${args}`, { cwd: root, encoding: "utf8" }).trim();
  } catch {
    return "";
  }
}

/** App version from package.json (the single source of truth). */
function readVersion() {
  const pkg = JSON.parse(readFileSync(PACKAGE_JSON, "utf8"));
  return pkg.version;
}

/** File name of the built page, e.g. mrsi-viewer-v0.16.0.html, so a
 *  shared copy says what it is before it is opened. Dev builds carry -dev, a
 *  build variant its own suffix (mrsi-viewer-v0.16.0-minc.html). */
export function artifactName(version, isRelease, variant = "") {
  const { name } = JSON.parse(readFileSync(PACKAGE_JSON, "utf8"));
  return `${name}-v${version}${isRelease ? "" : "-dev"}${variant ? `-${variant}` : ""}.html`;
}

/** The repository's web address, from package.json `repository`. */
export function repositoryUrl() {
  const { repository } = JSON.parse(readFileSync(PACKAGE_JSON, "utf8"));
  const url = typeof repository === "string" ? repository : repository.url;
  return url.replace(/^git\+/, "").replace(/\.git$/, "");
}

/** Today as YYYY-MM-DD (local time). */
function today() {
  const d = new Date();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

/** Everything the build / release needs about the current version. */
export function getVersionInfo() {
  const root = repoRoot();
  const version = readVersion();
  const hashRaw = git("rev-parse --short HEAD", root);
  // Tracked changes only - untracked scratch (notes, screenshots, scratch
  // scripts) must not flag an otherwise-clean release build as dirty.
  const dirty = git("status --porcelain --untracked-files=no", root) !== "";
  const isRelease = !!process.env.RELEASE_BUILD;
  return {
    version,
    hash: hashRaw || "unknown",
    buildDate: today(),
    dirty,
    isRelease,
    // Named like the badge: only a clean release build drops the -dev.
    artifactName: artifactName(version, isRelease && !dirty),
    repoRoot: root,
  };
}
