// Moving a ppm band on the plot by its edges or its middle, in screen pixels.

/** The part of the band a drag took hold of. */
export type BandGrip = "left" | "right" | "body";

/**
 * The band's [left, right] pixels after dragging `grip` by `dx`, kept within
 * [0, width]. An edge dragged past the other swaps with it; the body keeps
 * its width and stops at the plot's ends.
 */
export function dragBandPx(
  [left, right]: [number, number],
  grip: BandGrip,
  dx: number,
  width: number,
): [number, number] {
  const clamp = (v: number) => Math.min(width, Math.max(0, v));
  if (grip === "body") {
    const shift = Math.min(width - right, Math.max(-left, dx));
    return [left + shift, right + shift];
  }
  const moved = clamp((grip === "left" ? left : right) + dx);
  const other = grip === "left" ? right : left;
  return [Math.min(moved, other), Math.max(moved, other)];
}
