// `$dcm2niix-worker` is the worker file of the installed @niivue/dcm2niix. The
// package exports only its entry, which starts that worker from a file of its
// own; the single-file page has to inline the worker, so it imports the worker
// itself (`$dcm2niix-worker?worker&inline`) through this alias.
import { fileURLToPath } from "node:url";
import type { Alias } from "vite";

export const dcm2niixWorker: Alias = {
  // The `$` keeps the dev server from pre-bundling the name as a dependency.
  find: /^\$dcm2niix-worker(?=\?|$)/,
  // The worker sits beside the package's entry, which is how the entry finds it.
  replacement: fileURLToPath(new URL("./worker.jpeg.js", import.meta.resolve("@niivue/dcm2niix"))),
};
