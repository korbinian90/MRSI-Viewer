<script lang="ts">
  // NiiVue WebGL2 canvas. Loads / replaces the anatomical volume when the
  // `volume` prop changes; layers an optional metabolite-map `overlay` on
  // top with the given opacity + colormap. Reports voxel coordinates (in
  // *anatomical* RAS-voxel space and in *world* mm) back to the parent via
  // an `onVoxelPick` callback whenever the user clicks on a slice.
  //
  // WebGL2 backend chosen explicitly for compatibility with
  // browsers without WebGPU.
  import { onMount } from "svelte";
  import NiiVueGPU from "@niivue/niivue/webgl2";
  import type { NVExtensionContext } from "@niivue/niivue";
  import type { AnatomicalVolume } from "../ingest/anatomical";
  import type { MetaboliteMap } from "../ingest/map";
  import { suggestColormap } from "../ingest/map";

  export interface PickedVoxel {
    /** RAS voxel indices in the anatomical's grid (integer, nearest neighbour). */
    voxel: [number, number, number];
    /** World mm coordinates of the clicked point. */
    mm: [number, number, number];
    /** Anatomical reference dimensions at the time of the pick. */
    dims: [number, number, number];
  }

  let {
    volume = null,
    overlay = null,
    overlayOpacity = 0.5,
    /** NiiVue colormap for the overlay. Empty string = auto (per-variant
     *  suggestion). */
    colormap = "",
    /** When true, NiiVue interpolates trilinearly (smooth). When false (our
     *  default for MRSI grids), it uses nearest-neighbour — crisp per-voxel
     *  blocks that match the underlying spectroscopy grid 1:1. */
    smooth = false,
    onVoxelPick = undefined,
    onColormaps = undefined,
  }: {
    volume: AnatomicalVolume | null;
    overlay: MetaboliteMap | null;
    overlayOpacity: number;
    colormap?: string;
    smooth?: boolean;
    onVoxelPick?: (v: PickedVoxel) => void;
    /** Reports the full list of NiiVue colormap names once the canvas is
     *  initialised, so the parent can populate a colormap dropdown. */
    onColormaps?: (names: string[]) => void;
  } = $props();

  /** Resolve the overlay colormap: explicit choice wins, else per-variant. */
  function overlayColormap(): string {
    return colormap || (overlay ? suggestColormap(overlay.variant) : "warm");
  }

  let canvas: HTMLCanvasElement;
  let nv: InstanceType<typeof NiiVueGPU> | null = null;
  let ctx: NVExtensionContext | null = null;
  let ready = $state(false);

  let loadedAnatomicalKey: string | null = null;
  let loadedOverlayKey: string | null = null;

  onMount(() => {
    nv = new NiiVueGPU({
      backgroundColor: [0.06, 0.06, 0.06, 1],
      crosshairColor: [1, 0, 0, 1],
      is3DCrosshairVisible: true,
      volumeIsNearestInterpolation: !smooth,
    });
    nv.attachToCanvas(canvas).then(() => {
      ctx = nv!.createExtensionContext();
      ctx.on("slicePointerUp", (event) => {
        const bg = ctx?.backgroundVolume;
        const dims: [number, number, number] = bg
          ? [bg.dims.dimX, bg.dims.dimY, bg.dims.dimZ]
          : [0, 0, 0];
        onVoxelPick?.({
          voxel: event.detail.voxel,
          mm: event.detail.mm,
          dims,
        });
      });
      ready = true;
      try {
        onColormaps?.(nv!.colormaps);
      } catch {
        /* older NiiVue without the colormaps getter — parent keeps its default */
      }
    });

    // The extension only emits pointer events, so scrolling the slice (mouse
    // wheel) and the vim-style crosshair keys (H/L, J/K, Ctrl+U / Ctrl+D) don't
    // fire slicePointerUp. Report the crosshair location after those so the
    // spectrum follows, reading the world mm from getCrosshairPos().
    //
    // World mm -> nearest background voxel via the volume's row-major matRAS.
    const mmToBgVoxel = (mm: [number, number, number]): [number, number, number] => {
      const M = (nv?.volumes[0] as { matRAS?: ArrayLike<number> })?.matRAS;
      if (!M) return [0, 0, 0];
      const a = M[0], b = M[1], c = M[2], d = M[4], e = M[5], f = M[6], g = M[8], h = M[9], i = M[10];
      const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
      if (!det) return [0, 0, 0];
      const id = 1 / det;
      const x = mm[0] - M[3], y = mm[1] - M[7], z = mm[2] - M[11];
      return [
        Math.round(id * ((e * i - f * h) * x + (c * h - b * i) * y + (b * f - c * e) * z)),
        Math.round(id * ((f * g - d * i) * x + (a * i - c * g) * y + (c * d - a * f) * z)),
        Math.round(id * ((d * h - e * g) * x + (b * g - a * h) * y + (a * e - b * d) * z)),
      ];
    };

    const reportCrosshair = () => {
      if (!nv || nv.volumes.length === 0 || !ctx) return;
      const bg = ctx.backgroundVolume;
      if (!bg) return;
      const dims: [number, number, number] = [bg.dims.dimX, bg.dims.dimY, bg.dims.dimZ];
      // getCrosshairPos() returns the crosshair in world mm (same frame as a
      // slicePointerUp). The cube mapping only needs mm; the background voxel
      // (for the no-PatrefImage fallback) is recovered from the volume affine.
      let mm: [number, number, number];
      try {
        mm = nv.getCrosshairPos() as [number, number, number];
      } catch {
        return;
      }
      onVoxelPick?.({ voxel: mmToBgVoxel(mm), mm, dims });
    };
    // Listen in the CAPTURE phase on window: NiiVue's own handlers stop event
    // propagation, so a bubble-phase listener never runs. The setTimeout defers
    // our read until after NiiVue's handler (which runs in the target phase and
    // updates the crosshair synchronously) has fired within the same dispatch.
    const onWheel = (e: WheelEvent) => {
      if (e.target instanceof Node && canvas.contains(e.target)) {
        setTimeout(reportCrosshair, 0);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const tag = t?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || t?.isContentEditable) return;
      setTimeout(reportCrosshair, 0);
    };
    window.addEventListener("wheel", onWheel, { capture: true, passive: true });
    window.addEventListener("keydown", onKey, { capture: true });

    return () => {
      window.removeEventListener("wheel", onWheel, { capture: true } as EventListenerOptions);
      window.removeEventListener("keydown", onKey, { capture: true } as EventListenerOptions);
      ctx?.dispose();
      ctx = null;
    };
  });

  $effect(() => {
    if (!nv || !ready) return;

    const anatomicalKey = volume?.name ?? null;
    const overlayKey = overlay?.name ?? null;

    const needsReload =
      anatomicalKey !== loadedAnatomicalKey ||
      overlayKey !== loadedOverlayKey;

    if (needsReload && volume) {
      const layers: { url: File; name: string; colormap?: string; opacity?: number }[] = [
        { url: volume.niftiFile, name: volume.name },
      ];
      if (overlay) {
        layers.push({
          url: overlay.niftiFile,
          // Use the short label (e.g. "NAA_CRLB") rather than the full
          // sequence-prefixed array name — that's what surfaces in NiiVue
          // tooltips / colorbars.
          name: overlay.label,
          colormap: overlayColormap(),
          opacity: overlayOpacity,
        });
      }
      nv.loadVolumes(layers)
        .then(() => {
          loadedAnatomicalKey = anatomicalKey;
          loadedOverlayKey = overlayKey;
        })
        .catch((err: unknown) => console.error("loadVolumes failed:", err));
    } else if (nv.volumes.length >= 2 && overlay) {
      // Opacity-only update — adjust the overlay layer in place.
      nv.setVolume(1, { opacity: overlayOpacity }).catch(
        (err: unknown) => console.error("setVolume(opacity) failed:", err),
      );
    }
  });

  // Toggle trilinear (smooth) / nearest interpolation when the prop changes.
  $effect(() => {
    if (!nv || !ready) return;
    if (typeof nv.volumeIsNearestInterpolation !== "undefined") {
      nv.volumeIsNearestInterpolation = !smooth;
      nv.drawScene?.();
    }
  });

  // Update the overlay colormap in place when the selection (or overlay)
  // changes, without reloading the volumes.
  $effect(() => {
    const cm = overlayColormap(); // tracks `colormap` and `overlay`
    if (!nv || !ready || nv.volumes.length < 2) return;
    nv.setVolume(1, { colormap: cm }).catch(
      (err: unknown) => console.error("setVolume(colormap) failed:", err),
    );
  });
</script>

<div class="brain">
  <canvas bind:this={canvas}></canvas>
  {#if !volume}
    <div class="overlay-msg">no anatomical loaded</div>
  {/if}
</div>

<style>
  .brain {
    position: relative;
    width: 100%;
    height: 100%;
    min-height: 400px;
    background: #0a0a0a;
    border-radius: 8px;
    overflow: hidden;
  }
  canvas {
    width: 100%;
    height: 100%;
    display: block;
  }
  .overlay-msg {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    color: #555;
    pointer-events: none;
  }
</style>
