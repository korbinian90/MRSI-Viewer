// Intensity window of an overlay whose image is replaced (a new spectral point or band).

/**
 * Slider range and window for a new image with range `data` and robust range
 * `robust`. With `kept` (automatic scaling off) the window stays as it was and
 * the slider range widens to hold it; otherwise the window starts from `robust`.
 */
export function nextWindow(
  data: [number, number],
  robust: [number, number],
  kept: [number, number] | null,
): { range: [number, number]; window: [number, number] } {
  if (!kept || !(kept[1] > kept[0])) return { range: data, window: robust };
  return {
    range: [Math.min(data[0], kept[0]), Math.max(data[1], kept[1])],
    window: kept,
  };
}
