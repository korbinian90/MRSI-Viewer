import { defineConfig } from "vitest/config";

// Tests cover the pure ingest / spectra / util logic only (no .svelte imports),
// so the Svelte plugin is intentionally absent here. jsdom supplies File / Blob
// and the DOM globals the ingest code touches.
export default defineConfig({
  // Binary fixtures are imported as data URLs (?inline).
  assetsInclude: ["**/*.mnc"],
  test: {
    environment: "jsdom",
    globals: true,
    include: ["src/**/*.test.ts"],
  },
});
