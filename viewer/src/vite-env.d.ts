/// <reference types="vite/client" />

// Compile-time constants injected by vite.config.ts `define` (see
// scripts/version.mjs). Declared here so TS / svelte-check resolve them.
declare const __APP_VERSION__: string;
declare const __GIT_HASH__: string;
declare const __BUILD_DATE__: string;
declare const __IS_DIRTY__: boolean;
declare const __IS_RELEASE__: boolean;
declare const __CHANGELOG__: string;
declare const __CHANGELOG_SHORT__: string;

declare module "*?worker&inline" {
  const workerConstructor: {
    new (): Worker;
  };
  export default workerConstructor;
}
