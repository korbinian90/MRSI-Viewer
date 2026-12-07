<script lang="ts">
  // The page title, the study chooser when a folder holds several studies, and
  // the research-use notice.
  import type { StudyPackage } from "../ingest/classify";

  let {
    studies,
    selected = $bindable(),
    dragDrop,
  }: {
    studies: StudyPackage[];
    /** Index of the study shown. */
    selected: number;
    /** Whether a folder can be dragged onto the page. */
    dragDrop: boolean;
  } = $props();
</script>

<header>
  <div class="header-title-row">
    <h1>VoxelSpectrum</h1>
    {#if studies.length > 1}
      <div class="study-select-container">
        <label for="study-select">Active Study:</label>
        <select id="study-select" bind:value={selected}>
          {#each studies as study, idx}
            <option value={idx}>{study.name}</option>
          {/each}
        </select>
      </div>
    {/if}
  </div>
  <p class="ruo-notice">
    Research use only. Not a medical device. Not intended for diagnosis, treatment or clinical decisions.
  </p>
  <p class="tagline">
    {#if dragDrop}Drag or choose an MRSI study folder to begin.
    {:else}Choose an MRSI study folder to begin.{/if}
    Everything happens locally — no upload.
  </p>
</header>

<style>
  header h1 {
    margin: 0 0 0.25rem;
  }
  .header-title-row {
    display: flex;
    justify-content: space-between;
    align-items: center;
    flex-wrap: wrap;
    gap: 1rem;
  }
  .study-select-container {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    background: #1a1a1a;
    padding: 0.35rem 0.75rem;
    border-radius: 6px;
    border: 1px solid #333;
  }
  .study-select-container label {
    font-size: 0.85rem;
    color: #aaa;
  }
  .study-select-container select {
    background: #222;
    color: #eee;
    border: 1px solid #444;
    border-radius: 4px;
    font: inherit;
    padding: 0.25rem 0.5rem;
    cursor: pointer;
    outline: none;
    max-width: 300px;
    text-overflow: ellipsis;
  }
  .study-select-container select:hover {
    border-color: #555;
  }
  .study-select-container select:focus {
    border-color: #5a86c2;
  }
  .ruo-notice {
    margin: 0 0 0.35rem;
    color: #f0c674;
    font-size: 0.85rem;
    font-weight: 600;
  }
  .tagline {
    color: #888;
    margin-top: 0;
  }
</style>
