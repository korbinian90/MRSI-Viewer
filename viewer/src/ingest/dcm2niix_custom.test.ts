import { describe, expect, it } from "vitest";
import workerUrl from "$dcm2niix-worker?url";
import source from "./dcm2niix_custom.ts?raw";

describe("dcm2niix worker", () => {
  it("is the worker of the installed @niivue/dcm2niix", () => {
    expect(workerUrl).toMatch(/\/node_modules\/@niivue\/dcm2niix\/dist\/worker\.jpeg\.js$/);
    expect(source).toContain('from "$dcm2niix-worker?worker&inline"');
  });

  it("has no copy of the converter under src", () => {
    const copies = import.meta.glob(["/src/**/*.wasm", "/src/**/dcm2niix*.js", "/src/**/worker*.js"]);
    expect(Object.keys(copies)).toEqual([]);
  });
});
