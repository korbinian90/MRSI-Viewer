import { describe, it, expect } from "vitest";
import { suggestColormap } from "./map";

describe("suggestColormap", () => {
  it("maps each variant to its palette", () => {
    expect(suggestColormap("crlb")).toBe("winter");
    expect(suggestColormap("tCr")).toBe("viridis");
    expect(suggestColormap("walinet")).toBe("warm");
    expect(suggestColormap("L2")).toBe("warm");
    expect(suggestColormap("raw")).toBe("warm");
  });
});
