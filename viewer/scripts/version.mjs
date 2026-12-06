// Compile-time version info, shared by vite.config.ts (which bakes it into
// the bundle via `define`) and scripts/release.mjs (which reuses it to build
// the annotated tag message). All git/changelog reads happen here so there is
// a single source of truth.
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

/** CHANGELOG section for `version` (## [version]); falls back to the first
 *  `## [` heading (e.g. [Unreleased] on a dev build before the version entry
 *  exists). Text runs up to the next `## [` heading (or end of file). Empty
 *  string when there is no CHANGELOG. The CHANGELOG lives at the repo root. */
function latestChangelog(root, version) {
  let text;
  try {
    text = readFileSync(join(root, "CHANGELOG.md"), "utf8");
  } catch {
    return "";
  }
  const lines = text.split(/\r?\n/);
  let start = lines.findIndex((l) => l.startsWith(`## [${version}]`));
  if (start === -1) start = lines.findIndex((l) => l.startsWith("## ["));
  if (start === -1) return "";
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (lines[i].startsWith("## [")) {
      end = i;
      break;
    }
  }
  return lines.slice(start, end).join("\n").trim();
}

/** A very short, end-user-friendly changelog: the version heading plus the
 *  summary prose that Keep-a-Changelog entries carry between the `## [version]`
 *  heading and the first `### Added/Changed/Fixed` subheading. The release
 *  build shows this instead of the full section, so an end
 *  user sees a one-paragraph "what's in this release" rather than the dev
 *  detail. Falls back to just the cleaned heading when there is no summary. */
function shortChangelog(section) {
  if (!section) return "";
  const lines = section.split(/\r?\n/);
  // "## [0.3.0] - 2026-06-03"  ->  "v0.3.0 - 2026-06-03"
  const heading = (lines[0] || "")
    .replace(/^#+\s*/, "")
    .replace(/\[([^\]]+)\]/, "v$1")
    .trim();
  const summary = [];
  for (let i = 1; i < lines.length; i++) {
    if (lines[i].startsWith("### ")) break;
    summary.push(lines[i]);
  }
  const summaryText = summary.join("\n").trim();
  return summaryText ? `${heading}\n${summaryText}` : heading;
}

/** Everything the build / release needs about the current version. */
export function getVersionInfo() {
  const root = repoRoot();
  const version = readVersion();
  const hashRaw = git("rev-parse --short HEAD", root);
  // Tracked changes only - untracked scratch (notes, screenshots, scratch
  // scripts) must not flag an otherwise-clean release build as dirty.
  const dirty = git("status --porcelain --untracked-files=no", root) !== "";
  const changelog = latestChangelog(root, version);
  const isRelease = !!process.env.RELEASE_BUILD;
  return {
    version,
    hash: hashRaw || "unknown",
    buildDate: today(),
    dirty,
    isRelease,
    // Named like the badge: only a clean release build drops the -dev.
    artifactName: artifactName(version, isRelease && !dirty),
    changelog,
    changelogShort: shortChangelog(changelog),
    repoRoot: root,
  };
}
