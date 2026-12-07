/// <reference types="vite/client" />

// Compile-time constants injected by vite.config.ts `define` (see
// scripts/version.mjs). Declared here so TS / svelte-check resolve them.
declare const __APP_VERSION__: string;
declare const __GIT_HASH__: string;
declare const __BUILD_DATE__: string;
declare const __IS_DIRTY__: boolean;
declare const __IS_RELEASE__: boolean;
/** The repository's web address; its release pages hold the release notes. */
declare const __REPO_URL__: string;
/** True in the MINC build (`npm run build:minc`), which bundles the AGPL MINC loader. */
declare const __MINC__: boolean;
/** Where the source of this build is published (shown by the MINC build). */
declare const __SOURCE_URL__: string;
/** The pull request a preview build shows (`PREVIEW_PR`); null otherwise. */
declare const __PREVIEW_PR__: number | null;

declare module "@niivue/minc-loader" {
  export function mnc2nii(buffer: ArrayBuffer, isVerbose?: boolean): Promise<Uint8Array>;
}

declare module "*?worker&inline" {
  const workerConstructor: {
    new (): Worker;
  };
  export default workerConstructor;
}
