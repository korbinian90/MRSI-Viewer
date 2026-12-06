import { describe, expect, it } from "vitest";
import { sourceLink } from "./mincBuild";

const base = {
  serve: false,
  release: true,
  version: "0.16.0",
  hash: "abc1234",
  repo: "https://github.com/owner/repo",
  archive: "page-minc-source.zip",
};

describe("sourceLink", () => {
  it("links a release to its release page", () => {
    expect(sourceLink(base)).toBe("https://github.com/owner/repo/releases/tag/v0.16.0");
  });

  it("links a pre-release to its release page too", () => {
    expect(sourceLink({ ...base, version: "0.16.0-rc.4" })).toBe(
      "https://github.com/owner/repo/releases/tag/v0.16.0-rc.4",
    );
  });

  it("links a dev build to the archive and the dev server to the commit", () => {
    expect(sourceLink({ ...base, release: false })).toBe("./page-minc-source.zip");
    expect(sourceLink({ ...base, serve: true })).toBe("https://github.com/owner/repo/tree/abc1234");
  });
});
