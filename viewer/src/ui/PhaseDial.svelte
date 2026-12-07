<script lang="ts">
  // A draggable phase dial. The user click-drags anywhere inside the circle
  // and `angle` follows the cursor's angle from the dial's centre (0 = right,
  // pi/2 = up, etc.). Returns radians in [0, 2π).
  //
  // Conventions:
  //   - 0 rad   -> "real" (peaks point up)
  //   - π/2 rad -> "imag" (dispersion / what was the imag channel)
  //   - π       -> "negated real"
  //   - 3π/2    -> "negated imag"

  let {
    angle = $bindable(0),
    size = 56,
    disabled = false,
    oninteraction,
  }: {
    angle: number;
    size?: number;
    disabled?: boolean;
    oninteraction?: () => void;
  } = $props();

  let svg: SVGSVGElement;
  let dragging = $state(false);

  const r = $derived(size / 2 - 2);
  const cx = $derived(size / 2);
  const cy = $derived(size / 2);

  // SVG coordinates: y-down. Math convention: y-up. So we flip dy below.
  const tipX = $derived(cx + r * Math.cos(angle));
  const tipY = $derived(cy - r * Math.sin(angle));

  // Tick positions every π/2.
  const ticks = $derived(
    [0, Math.PI / 2, Math.PI, (3 * Math.PI) / 2].map((t) => ({
      x1: cx + (r - 4) * Math.cos(t),
      y1: cy - (r - 4) * Math.sin(t),
      x2: cx + r * Math.cos(t),
      y2: cy - r * Math.sin(t),
    })),
  );

  function setFromEvent(e: PointerEvent) {
    if (disabled || !svg) return;
    const rect = svg.getBoundingClientRect();
    const x = e.clientX - rect.left - cx;
    const y = -(e.clientY - rect.top - cy); // flip y
    if (x === 0 && y === 0) return;
    let a = Math.atan2(y, x);
    if (a < 0) a += 2 * Math.PI;
    angle = a;
    oninteraction?.();
  }

  function onPointerDown(e: PointerEvent) {
    if (disabled) return;
    dragging = true;
    (e.currentTarget as SVGElement).setPointerCapture(e.pointerId);
    setFromEvent(e);
  }
  function onPointerMove(e: PointerEvent) {
    if (!dragging) return;
    setFromEvent(e);
  }
  function onPointerUp(e: PointerEvent) {
    dragging = false;
    (e.currentTarget as SVGElement).releasePointerCapture(e.pointerId);
  }
  function reset() {
    angle = 0;
    oninteraction?.();
  }

  const angleDeg = $derived(((angle * 180) / Math.PI).toFixed(0));
</script>

<div class="phase" class:disabled>
  <svg
    bind:this={svg}
    width={size}
    height={size}
    viewBox={`0 0 ${size} ${size}`}
    onpointerdown={onPointerDown}
    onpointermove={onPointerMove}
    onpointerup={onPointerUp}
    onpointercancel={onPointerUp}
    role="slider"
    aria-label="Zero-order phase"
    aria-valuenow={Number(angleDeg)}
    aria-valuemin="0"
    aria-valuemax="360"
    tabindex={disabled ? -1 : 0}
  >
    <circle {cx} {cy} {r} fill="#0e0e0e" stroke="#444" stroke-width="1" />
    {#each ticks as t, i}
      <line x1={t.x1} y1={t.y1} x2={t.x2} y2={t.y2} stroke={i === 0 ? "#6bd" : "#555"} stroke-width="1" />
    {/each}
    <line x1={cx} y1={cy} x2={tipX} y2={tipY} stroke="#6bd" stroke-width="1.5" />
    <circle cx={tipX} cy={tipY} r="3" fill="#6bd" />
  </svg>
  <div class="readout">
    <span class="value">{angleDeg}°</span>
    <button class="reset" onclick={reset} {disabled} title="Set phase to 0">↺</button>
  </div>
</div>

<style>
  .phase {
    display: inline-flex;
    flex-direction: column;
    align-items: center;
    gap: 0.15rem;
  }
  .phase.disabled {
    opacity: 0.4;
  }
  svg {
    cursor: grab;
    touch-action: none;
    user-select: none;
    /* Remove the heavy default focus ring (it pixel-clips into a white box
     * around the circle). Only show a subtle outline for keyboard focus. */
    outline: none;
    border-radius: 50%;
  }
  svg:active {
    cursor: grabbing;
  }
  svg:focus-visible {
    outline: 1px solid #5a86c2;
    outline-offset: 2px;
  }
  .readout {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    font-size: 0.75rem;
    color: #aaa;
  }
  .value {
    font-family: ui-monospace, monospace;
    min-width: 2.5rem;
    text-align: right;
  }
  .reset {
    background: none;
    border: 1px solid #333;
    color: #888;
    cursor: pointer;
    border-radius: 3px;
    padding: 0 0.25rem;
    line-height: 1;
    font-size: 0.85rem;
  }
  .reset:hover {
    color: #ddd;
    border-color: #555;
  }
  .reset:disabled {
    cursor: default;
    opacity: 0.5;
  }
</style>
