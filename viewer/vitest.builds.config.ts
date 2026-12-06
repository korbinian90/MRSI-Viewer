import { defineConfig } from "vitest/config";

// `npm run test:builds`: builds the default and the MINC page and checks what
// each carries. Slow, so apart from the unit tests.
export default defineConfig({
  test: {
    environment: "node",
    include: ["vite/builds.spec.ts"],
    testTimeout: 300_000,
    hookTimeout: 300_000,
  },
});
