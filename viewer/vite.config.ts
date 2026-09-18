import { copyFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig, type Plugin } from "vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { viteSingleFile } from "vite-plugin-singlefile";
import { getVersionInfo } from "./scripts/version.mjs";
import { debugFs } from "./vite/debugFs";

// Read version / git / changelog once at config-load time and bake the values
// in as compile-time constants. The badge in the UI reads these globals.
const v = getVersionInfo();

/** Also write the page as v.artifactName, the file to share. index.html stays
 *  for `vite preview`. */
function namedArtifact(): Plugin {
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
      if (existsSync(page)) copyFileSync(page, resolve(outDir, v.artifactName));
    },
  };
}

export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(v.version),
    __GIT_HASH__: JSON.stringify(v.hash),
    __BUILD_DATE__: JSON.stringify(v.buildDate),
    __IS_DIRTY__: JSON.stringify(v.dirty),
    __IS_RELEASE__: JSON.stringify(v.isRelease),
    __CHANGELOG__: JSON.stringify(v.changelog),
    __CHANGELOG_SHORT__: JSON.stringify(v.changelogShort),
  },
  // debugFs() is apply:"serve" — dev-server only, absent from the built bundle.
  plugins: [svelte(), debugFs(), viteSingleFile(), namedArtifact()],
  // @niivue/dcm2niix constructs its WASM Web Worker via
  //   new Worker(new URL("./worker.js", import.meta.url), { type: "module" })
  // Vite's default dep optimisation pre-bundles index.js into
  // .vite/deps/@niivue_dcm2niix.js, leaving the sibling worker.js behind,
  // which makes the URL resolve to a 404. Exclude it (and the wrapper
  // package that imports it) so the worker stays next to its bundle.
  optimizeDeps: {
    exclude: ["@niivue/dcm2niix", "@niivue/nv-ext-dcm2niix"],
  },
  build: {
    target: "es2022",
    assetsInlineLimit: 100_000_000,
    cssCodeSplit: false,
    rollupOptions: {
      output: { inlineDynamicImports: true },
    },
  },
});
