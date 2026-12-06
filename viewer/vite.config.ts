import { copyFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig, type Plugin } from "vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { viteSingleFile } from "vite-plugin-singlefile";
import { artifactName, getVersionInfo, repositoryUrl } from "./scripts/version.mjs";
import { dcm2niixWorker } from "./vite/dcm2niixWorker.ts";
import { debugFs } from "./vite/debugFs.ts";
import { embeddedNotices } from "./vite/embeddedNotices.ts";
import { MINC_NOTICE_FILES, sourceArchive, sourceHeader } from "./vite/mincBuild.ts";

// Read version / git / changelog once at config-load time and bake the values
// in as compile-time constants. The badge in the UI reads these globals.
const v = getVersionInfo();

/** Also write the page as `name`, the file to share. index.html stays for
 *  `vite preview`. */
function namedArtifact(name: string): Plugin {
  let outDir = "";
  return {
    name: "named-artifact",
    apply: "build",
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    // Runs even when the build failed after emptying dist; the build's own
    // error must stay the one reported.
    closeBundle() {
      const page = resolve(outDir, "index.html");
      if (existsSync(page)) copyFileSync(page, resolve(outDir, name));
    },
  };
}

// `vite build --mode minc` makes the MINC build: the AGPL MINC loader
// included, its own output folder, notices and source archive (vite/mincBuild.ts).
export default defineConfig(({ command, mode }) => {
  const minc = mode === "minc";
  const release = v.isRelease && !v.dirty;
  const page = minc ? artifactName(v.version, release, "minc") : v.artifactName;
  const archive = page.replace(/\.html$/, "-source.zip");
  const repo = repositoryUrl();
  // A release links to its release page; any other build to the source archive
  // written beside it, the only place its exact source is. The dev server writes
  // no archive.
  const sourceUrl =
    command === "serve" ? `${repo}/tree/${v.hash}` : release ? `${repo}/releases/tag/v${v.version}` : `./${archive}`;
  return {
    define: {
      __APP_VERSION__: JSON.stringify(v.version),
      __GIT_HASH__: JSON.stringify(v.hash),
      __BUILD_DATE__: JSON.stringify(v.buildDate),
      __IS_DIRTY__: JSON.stringify(v.dirty),
      __IS_RELEASE__: JSON.stringify(v.isRelease),
      __CHANGELOG__: JSON.stringify(v.changelog),
      __CHANGELOG_SHORT__: JSON.stringify(v.changelogShort),
      __MINC__: JSON.stringify(minc),
      __SOURCE_URL__: JSON.stringify(sourceUrl),
    },
    // debugFs() is apply:"serve" — dev-server only, absent from the built bundle.
    plugins: [
      svelte(),
      debugFs(),
      viteSingleFile(),
      minc ? embeddedNotices(MINC_NOTICE_FILES, sourceHeader(sourceUrl, archive)) : embeddedNotices(),
      namedArtifact(page),
      minc && sourceArchive(archive),
    ],
    resolve: { alias: [dcm2niixWorker] },
    build: {
      outDir: minc ? "dist-minc" : "dist",
      target: "es2022",
      assetsInlineLimit: 100_000_000,
      cssCodeSplit: false,
    },
  };
});
