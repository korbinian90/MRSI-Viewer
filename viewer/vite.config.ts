import { defineConfig } from "vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { viteSingleFile } from "vite-plugin-singlefile";

export default defineConfig({
  plugins: [svelte(), viteSingleFile()],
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
