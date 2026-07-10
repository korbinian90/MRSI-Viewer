// DEV-ONLY debug helper. Adds two middleware endpoints to the Vite dev server
// so the app can load a study straight off the local filesystem by URL,
// reproducing a "Choose a study folder" picker selection without the OS dialog:
//
//   /__debug_fs?dir=<abs folder>   -> JSON array of every file path under it
//   /__debug_fs?file=<abs file>    -> that file's raw bytes
//
// The app's `?debug_load=<abs folder>` handler (App.svelte, DEV only) uses these
// to build File[] with webkitRelativePath and feed them to the normal ingest.
//
// `apply: "serve"` means this NEVER runs in `vite build` — it is absent from the
// shipped single-file bundle. It reads arbitrary local paths, so it is a
// developer convenience only.
import { readdirSync, statSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Plugin } from "vite";

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else out.push(p);
  }
  return out;
}

export function debugFs(): Plugin {
  return {
    name: "debug-fs",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use("/__debug_fs", (req, res) => {
        try {
          const u = new URL(req.url ?? "", "http://localhost");
          const file = u.searchParams.get("file");
          const dir = u.searchParams.get("dir");
          res.setHeader("Access-Control-Allow-Origin", "*");
          if (file) {
            const buf = readFileSync(file);
            res.setHeader("Content-Type", "application/octet-stream");
            res.end(buf);
            return;
          }
          if (dir) {
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify(walk(dir)));
            return;
          }
          res.statusCode = 400;
          res.end("need ?dir= or ?file=");
        } catch (e) {
          res.statusCode = 500;
          res.end(String(e instanceof Error ? e.message : e));
        }
      });
    },
  };
}
