import { describe, it, expect } from "vitest";
import { favouriteColormaps, suggestColormap } from "./map";

describe("suggestColormap", () => {
  it("maps each variant to its palette", () => {
    expect(suggestColormap("crlb")).toBe("winter");
    expect(suggestColormap("tCr")).toBe("viridis");
    expect(suggestColormap("walinet")).toBe("warm");
    expect(suggestColormap("L2")).toBe("warm");
    expect(suggestColormap("raw")).toBe("warm");
  });
});

describe("favouriteColormaps", () => {
  it("keeps favourite order and NiiVue's own spelling", () => {
    expect(favouriteColormaps(["Turbo", "gray", "JET", "actc", "hot"])).toEqual([
      "actc",
      "JET",
      "Turbo",
    ]);
  });

  it("drops favourites the build does not provide", () => {
    expect(favouriteColormaps(["gray", "hot"])).toEqual([]);
  });
});
