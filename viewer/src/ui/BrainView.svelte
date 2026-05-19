<script lang="ts">
  // NiiVue WebGL2 canvas. Loads / replaces a single anatomical volume when
  // the `volume` prop changes. WebGL2 build is used explicitly (no WebGPU)
  // because WebGPU support is not guaranteed in every browser.
  import { onMount } from "svelte";
  import NiiVueGPU from "@niivue/niivue/webgl2";
  import type { AnatomicalVolume } from "../ingest/anatomical";

  let { volume = null }: { volume: AnatomicalVolume | null } = $props();

  let canvas: HTMLCanvasElement;
  let nv: InstanceType<typeof NiiVueGPU> | null = null;
  let ready = $state(false);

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
    if (!nv || !ready || !volume) return;
    nv.loadVolumes([{ url: volume.niftiFile, name: volume.name }]).catch(
      (err: unknown) => {
        console.error("loadVolumes failed:", err);
      },
    );
  });
</script>

<div class="brain">
  <canvas bind:this={canvas}></canvas>
  {#if !volume}
    <div class="overlay">no anatomical loaded</div>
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
  .overlay {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    color: #555;
    pointer-events: none;
  }
</style>
