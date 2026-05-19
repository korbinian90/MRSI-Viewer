<script lang="ts">
  // NiiVue WebGL2 canvas. Loads / replaces the anatomical volume when the
  // `volume` prop changes; layers an optional metabolite-map `overlay` on
  // top with the given opacity + colormap. WebGL2 backend chosen explicitly
  // for compatibility with browsers without WebGPU.
  import { onMount } from "svelte";
  import NiiVueGPU from "@niivue/niivue/webgl2";
  import type { AnatomicalVolume } from "../ingest/anatomical";
  import type { MetaboliteMap } from "../ingest/map";
  import { suggestColormap } from "../ingest/map";

  let {
    volume = null,
    overlay = null,
    overlayOpacity = 0.5,
  }: {
    volume: AnatomicalVolume | null;
    overlay: MetaboliteMap | null;
    overlayOpacity: number;
  } = $props();

  let canvas: HTMLCanvasElement;
  let nv: InstanceType<typeof NiiVueGPU> | null = null;
  let ready = $state(false);

  // Track what's currently loaded so we don't re-fetch when only opacity changes.
  let loadedAnatomicalKey: string | null = null;
  let loadedOverlayKey: string | null = null;

  onMount(() => {
    nv = new NiiVueGPU({
      backgroundColor: [0.06, 0.06, 0.06, 1],
      crosshairColor: [1, 0, 0, 1],
      is3DCrosshairVisible: true,
    });
    nv.attachToCanvas(canvas).then(() => {
      ready = true;
    });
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
          name: overlay.name,
          colormap: suggestColormap(overlay.variant),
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
