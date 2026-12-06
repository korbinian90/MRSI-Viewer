import { defineConfig } from "vitest/config";
import { dcm2niixWorker } from "./vite/dcm2niixWorker.ts";

// Tests cover the pure ingest / spectra / util logic only (no .svelte imports),
// so the Svelte plugin is intentionally absent here. Node supplies File and
// Blob; a test that needs the DOM opts in with `// @vitest-environment jsdom`.
export default defineConfig({
  // Binary fixtures are imported as data URLs (?inline).
  assetsInclude: ["**/*.mnc"],
  resolve: { alias: [dcm2niixWorker] },
  test: {
    environment: "node",
    globals: true,
    include: ["src/**/*.test.ts", "vite/**/*.test.ts"],
    setupFiles: ["vite/testGlobals.ts"],
  },
});
