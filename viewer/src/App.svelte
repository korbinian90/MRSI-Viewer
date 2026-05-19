<script lang="ts">
  // Top-level shell. Folder pick -> classify -> load first anatomical -> render.
  // Metabolite-map overlay and spectrum panel are wired in subsequent commits.
  import { classify, group, type ClassifiedStudy, type ClassifiedFile } from "./ingest/classify";
  import { loadAnatomical, type AnatomicalVolume } from "./ingest/anatomical";
  import BrainView from "./ui/BrainView.svelte";

  let folderName = $state<string | null>(null);
  let studyGroup = $state<ClassifiedStudy | null>(null);
  let anatomical = $state<AnatomicalVolume | null>(null);
  let error = $state<string | null>(null);
  let loading = $state(false);

  async function onPick(event: Event) {
    const input = event.target as HTMLInputElement;
    const files = input.files ? Array.from(input.files) : [];
    if (files.length === 0) return;

    folderName = files[0].webkitRelativePath.split("/")[0] ?? "(root)";
    studyGroup = null;
    anatomical = null;
    error = null;
    loading = true;

    try {
      const classified = await classify(files);
      const g = group(classified);
      studyGroup = g;

      const preferred = pickPreferredAnatomical(g);
      if (!preferred) {
        error = "No anatomical volume found in this folder.";
        return;
      }
      const [name, fileList] = preferred;
      anatomical = await loadAnatomical(fileList.map((cf) => cf.file), name);
    } catch (e: unknown) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      loading = false;
    }
  }

  // Prefer the bias-corrected highres anatomical if present; fall back to
  // any prescan, then to the MUSICAL low-res, then to the first thing we have.
  function pickPreferredAnatomical(
    g: ClassifiedStudy,
  ): [string, ClassifiedFile[]] | null {
    const order = [
      "PrescanImage_hom",
      "PrescanImage",
      "PatrefImage",
      "musical",
      "prescan",
    ];
    for (const name of order) {
      for (const [k, v] of g.anatomicals.entries()) {
        if (k === name || k.endsWith("_" + name) || k.includes(name)) {
          return [k, v];
        }
      }
    }
    const first = g.anatomicals.entries().next().value;
    return first ? [first[0], first[1]] : null;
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
      <p class="folder">📁 <code>{folderName}</code></p>
    {/if}
    {#if loading}<p class="info">Loading…</p>{/if}
    {#if error}<p class="err">⚠ {error}</p>{/if}
  </section>

  {#if studyGroup}
    <section class="manifest">
      <h2>Manifest</h2>
      <ul>
        <li>{studyGroup.anatomicals.size} anatomical series</li>
        <li>{studyGroup.maps.size} metabolite map series</li>
        <li>{studyGroup.spectra.size} spectroscopy series</li>
        {#if studyGroup.gridSidecars.size > 0}
          <li>{studyGroup.gridSidecars.size} grid.json sidecars</li>
        {/if}
        {#if studyGroup.metaJson}<li>meta.json present</li>{/if}
        {#if studyGroup.ignored > 0}
          <li class="muted">{studyGroup.ignored} ignored (.ima/.IceHead/etc.)</li>
        {/if}
      </ul>
    </section>
  {/if}

  <section class="layout">
    <div class="panel"><BrainView volume={anatomical} /></div>
    <div class="panel placeholder">Spectrum panel (TBD)</div>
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
  .folder { margin: 0.25rem 0; color: #ccc; }
  .info { color: #6bd; margin: 0.25rem 0; }
  .err { color: #f77; margin: 0.25rem 0; }
  .manifest {
    background: #1a1a1a;
    border-radius: 8px;
    padding: 0.75rem 1rem;
    margin-bottom: 1rem;
    font-size: 0.9rem;
  }
  .manifest h2 { margin: 0 0 0.5rem; font-size: 1rem; }
  .manifest ul { margin: 0; padding-left: 1.5rem; }
  .manifest .muted { color: #777; }
  .layout {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 1rem;
  }
  .panel {
    background: #1a1a1a;
    border-radius: 8px;
    min-height: 400px;
  }
  .panel.placeholder {
    display: flex;
    align-items: center;
    justify-content: center;
    color: #555;
  }
</style>
