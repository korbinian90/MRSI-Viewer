<script lang="ts">
  // Top-level shell. Wires the folder dropzone -> ingester -> brain + spectrum panels.
  // Stubs only — real wiring lands in subsequent commits.
  let folderName = $state<string | null>(null);

  function onPick(event: Event) {
    const input = event.target as HTMLInputElement;
    if (!input.files || input.files.length === 0) return;
    folderName = input.files[0].webkitRelativePath.split("/")[0] ?? "(unknown)";
  }
</script>

<main>
  <header>
    <h1>VoxelSpectrum Viewer</h1>
    <p class="tagline">
      Drag an MRSI study folder to begin.
      Everything happens locally — no upload.
    </p>
  </header>

  <section class="dropzone">
    <label>
      <input type="file" webkitdirectory multiple onchange={onPick} />
      <span>Choose a study folder…</span>
    </label>
    {#if folderName}
      <p>Selected: <code>{folderName}</code> (ingester not wired yet)</p>
    {/if}
  </section>

  <section class="layout">
    <div class="panel brain">Brain viewer placeholder (NiiVue)</div>
    <div class="panel spectrum">Spectrum panel placeholder (uPlot)</div>
  </section>
</main>

<style>
  :global(body) {
    margin: 0;
    background: #111;
    color: #eee;
    font-family: system-ui, sans-serif;
  }
  main {
    max-width: 1200px;
    margin: 0 auto;
    padding: 1.5rem;
  }
  header h1 { margin: 0 0 0.25rem; }
  .tagline { color: #888; margin-top: 0; }
  .dropzone {
    border: 1px dashed #444;
    border-radius: 8px;
    padding: 1rem;
    margin: 1rem 0;
  }
  .dropzone input { display: block; margin-bottom: 0.5rem; }
  .layout {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 1rem;
  }
  .panel {
    background: #1a1a1a;
    border-radius: 8px;
    min-height: 400px;
    display: flex;
    align-items: center;
    justify-content: center;
    color: #555;
  }
</style>
