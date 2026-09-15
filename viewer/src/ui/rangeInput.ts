// Typed entry for the two bounds of a range control.

/** A number as typed, accepting a decimal comma; null when it is not one. */
export function parseBound(text: string): number | null {
  const t = text.trim().replace(",", ".");
  if (t === "") return null;
  const v = Number(t);
  return Number.isFinite(v) ? v : null;
}

/**
 * The window after typing `value` into one bound. The other bound stays put
 * and the typed one stops at it, as a dragged handle does. The data range does
 * not limit typing: a window wider than the data is a valid choice.
 */
export function applyBound(
  side: "lo" | "hi",
  value: number,
  lo: number,
  hi: number,
): [number, number] {
  return side === "lo" ? [Math.min(value, hi), hi] : [lo, Math.max(value, lo)];
}
