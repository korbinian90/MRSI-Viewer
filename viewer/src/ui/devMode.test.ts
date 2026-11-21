import { describe, expect, it } from "vitest";
import { loadDevMode, saveDevMode } from "./devMode";

function memoryStore() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
}

describe("developer mode storage", () => {
  it("is off until switched on, and keeps the choice", () => {
    const s = memoryStore();
    expect(loadDevMode(s)).toBe(false);
    saveDevMode(true, s);
    expect(loadDevMode(s)).toBe(true);
    saveDevMode(false, s);
    expect(loadDevMode(s)).toBe(false);
  });

  it("is off without storage or when storage throws", () => {
    const broken = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    };
    expect(loadDevMode(null)).toBe(false);
    expect(loadDevMode(broken)).toBe(false);
    expect(() => saveDevMode(true, broken)).not.toThrow();
  });
});
