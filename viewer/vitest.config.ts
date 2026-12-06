import { defineConfig } from "vitest/config";
import { dcm2niixWorker } from "./vite/dcm2niixWorker.ts";

// Tests cover the pure ingest / spectra / util logic only (no .svelte imports),
// so the Svelte plugin is intentionally absent here. jsdom supplies File / Blob
// and the DOM globals the ingest code touches.
export default defineConfig({
  // Binary fixtures are imported as data URLs (?inline).
  assetsInclude: ["**/*.mnc"],
  resolve: { alias: [dcm2niixWorker] },
  test: {
    environment: "jsdom",
    globals: true,
    include: ["src/**/*.test.ts", "vite/**/*.test.ts"],
    setupFiles: ["vite/testGlobals.ts"],
  },
});
