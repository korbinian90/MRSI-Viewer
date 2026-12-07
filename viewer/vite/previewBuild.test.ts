import { describe, expect, it } from "vitest";
import { previewPr } from "./previewBuild";

describe("previewPr", () => {
  it("reads a pull request number", () => {
    expect(previewPr("23")).toBe(23);
  });

  it("is null for other builds and for values that are not a number", () => {
    for (const v of [undefined, "", "0", "23a", "-1", "1.5", "23; rm -rf /"]) expect(previewPr(v)).toBeNull();
  });
});
