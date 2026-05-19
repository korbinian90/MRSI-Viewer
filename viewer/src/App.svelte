<script lang="ts">
  // Top-level shell. Folder pick -> classify -> render anatomical + optional
  // metabolite-map overlay. Crosshair click -> spectrum + fit + baseline at
  // that voxel.
  import {
    classify,
    commonPrefix,
    group,
    stripPrefix,
    type ClassifiedStudy,
    type ClassifiedFile,
  } from "./ingest/classify";
  import { loadAnatomical, type AnatomicalVolume } from "./ingest/anatomical";
  import { loadMap, type MetaboliteMap } from "./ingest/map";
  import {
    loadSpectraCube,
    ppmAxis,
    voxelSpectrum,
    mmToCube,
    anatomicalVoxelToCube,
    type SpectraCube,
  } from "./ingest/spectra";
  import BrainView, { type PickedVoxel } from "./ui/BrainView.svelte";
  import MapPicker from "./ui/MapPicker.svelte";
  import Spectrum from "./ui/Spectrum.svelte";
  import VariantPicker, { type Variant } from "./ui/VariantPicker.svelte";

  let folderName = $state<string | null>(null);
  let studyGroup = $state<ClassifiedStudy | null>(null);
  let anatomical = $state<AnatomicalVolume | null>(null);
  let selectedMapName = $state<string | null>(null);
  let activeMap = $state<MetaboliteMap | null>(null);
  let overlayOpacity = $state(0.5);
  let pickedVoxel = $state<{ x: number; y: number; z: number } | null>(null);
  let error = $state<string | null>(null);
  let loading = $state(false);

  // Loaded spectra cubes, keyed by canonical array name (Spectra_walinet, …).
  let spectraCubes = $state<Map<string, SpectraCube>>(new Map());
  let activeVariant = $state<Variant>("walinet");
  // Last pick is kept so that toggling activeVariant re-extracts the spectrum
  // at the same voxel from the new cubes.
  let lastPick = $state<PickedVoxel | null>(null);

  // Display labels for maps with the common protocol prefix stripped.
  let mapDisplayNames = $state<Map<string, string>>(new Map());

  // Spectrum-panel data.
  let ppm = $state<Float32Array | null>(null);
  let spectrumTrace = $state<Float32Array | null>(null);
  let fitTrace = $state<Float32Array | null>(null);
  let baselineTrace = $state<Float32Array | null>(null);
  /** ppm range [hi, lo] cropped to the model-fit window, or null for default. */
  let activePpmRange = $state<[number, number] | null>(null);

  const mapCache = new Map<string, MetaboliteMap>();

  // Per-voxel spectrum cache. Each entry is the FFT'd output for one
  // (cube, x, y, z) — small (T floats = 4 KB), so the LRU can hold many.
  // Keeps the crosshair smooth when the user re-visits nearby voxels.
  const VOXEL_CACHE_MAX = 256;
  const voxelCache = new Map<string, { real: Float32Array; imag: Float32Array }>();
  /** Monotonic counter so older async voxel reads can be discarded if the
   *  user picked a newer voxel in the meantime. */
  let pickToken = 0;

  async function getVoxel(
    cube: SpectraCube,
    x: number,
    y: number,
    z: number,
  ): Promise<{ real: Float32Array; imag: Float32Array }> {
    const key = `${cube.name}|${x}|${y}|${z}`;
    const hit = voxelCache.get(key);
    if (hit) {
      // Refresh LRU position.
      voxelCache.delete(key);
      voxelCache.set(key, hit);
      return hit;
    }
    const v = await voxelSpectrum(cube, x, y, z);
    voxelCache.set(key, v);
    if (voxelCache.size > VOXEL_CACHE_MAX) {
      const oldest = voxelCache.keys().next().value;
      if (oldest !== undefined) voxelCache.delete(oldest);
    }
    return v;
  }

  async function onPick(event: Event) {
    const input = event.target as HTMLInputElement;
    const files = input.files ? Array.from(input.files) : [];
    if (files.length === 0) return;

    folderName = files[0].webkitRelativePath.split("/")[0] ?? "(root)";
    studyGroup = null;
    anatomical = null;
    selectedMapName = null;
    activeMap = null;
    pickedVoxel = null;
    lastPick = null;
    ppm = null;
    spectrumTrace = null;
    fitTrace = null;
    baselineTrace = null;
    spectraCubes = new Map();
    mapDisplayNames = new Map();
    mapCache.clear();
    voxelCache.clear();
    activePpmRange = null;
    error = null;
    loading = true;

    try {
      const classified = await classify(files);
      const g = group(classified);
      studyGroup = g;

      const mapKeys = [...g.maps.keys()];
      const prefix = commonPrefix(mapKeys);
      mapDisplayNames = new Map(mapKeys.map((n) => [n, stripPrefix(n, prefix)]));

      const preferred = pickPreferredAnatomical(g);
      if (!preferred) {
        error = "No anatomical volume found in this folder.";
        return;
      }
      const [name, fileList] = preferred;
      anatomical = await loadAnatomical(fileList.map((cf) => cf.file), name);

      // Load all spectroscopy series in parallel.
      const entries = [...g.spectra.entries()];
      const results = await Promise.all(
        entries.map(([sname, files]) =>
          loadSpectraCube(files[0].file, sname)
            .then((cube): [string, SpectraCube] => [sname, cube])
            .catch((e: unknown) => {
              console.warn(`spectra load failed for ${sname}:`, e);
              return null;
            }),
        ),
      );
      const loaded = new Map<string, SpectraCube>();
      for (const r of results) if (r) loaded.set(r[0], r[1]);
      spectraCubes = loaded;
      activeVariant = pickPreferredVariantFromAvailable(availableVariants(loaded));
    } catch (e: unknown) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      loading = false;
    }
  }

  // Load the chosen map when the picker changes.
  $effect(() => {
    if (!studyGroup || !selectedMapName) {
      activeMap = null;
      return;
    }
    const name = selectedMapName;
    const cached = mapCache.get(name);
    if (cached) {
      activeMap = cached;
      return;
    }
    const cls = studyGroup.maps.get(name);
    if (!cls) return;
    loadMap(cls.map((cf) => cf.file), name)
      .then((m) => {
        mapCache.set(name, m);
        if (selectedMapName === name) activeMap = m;
      })
      .catch((e: unknown) => {
        error = `Failed to load map ${name}: ${e instanceof Error ? e.message : String(e)}`;
      });
  });

  function handleVoxelPick(picked: PickedVoxel) {
    lastPick = picked;
    pickedVoxel = { x: picked.voxel[0], y: picked.voxel[1], z: picked.voxel[2] };
    updateSpectrumPanel(picked);
  }

  // Reactively re-extract the spectrum when the variant changes (same voxel,
  // different suppression). We re-read `activeVariant` here so Svelte tracks it.
  $effect(() => {
    activeVariant;
    if (lastPick) updateSpectrumPanel(lastPick);
  });

  function pickPreferredVariantFromAvailable(avail: Variant[]): Variant {
    for (const v of ["walinet", "L2", "raw"] as const) {
      if (avail.includes(v)) return v;
    }
    return "raw";
  }

  function availableVariants(cubes: Map<string, SpectraCube>): Variant[] {
    const out = new Set<Variant>();
    for (const name of cubes.keys()) {
      if (name.endsWith("_walinet")) out.add("walinet");
      else if (name.endsWith("_L2")) out.add("L2");
      else out.add("raw"); // plain Spectra / Fits / Baselines
    }
    // Keep canonical order for the UI.
    return (["walinet", "L2", "raw"] as const).filter((v) => out.has(v));
  }

  const variants = $derived(availableVariants(spectraCubes));

  async function updateSpectrumPanel(picked: PickedVoxel): Promise<void> {
    const myToken = ++pickToken;
    const suffix = activeVariant === "raw" ? "" : `_${activeVariant}`;
    const fitCube = spectraCubes.get(`Fits${suffix}`);
    const baselineCube = spectraCubes.get(`Baselines${suffix}`);
    // Prefer the windowed series when fit+baseline are present so the
    // ppm axes line up; fall back to the full-FID series otherwise.
    const spectrumCube =
      (fitCube ? spectraCubes.get(`Spectra_window${suffix}`) : undefined) ??
      spectraCubes.get(`Spectra${suffix}`);

    if (!spectrumCube) {
      ppm = null;
      spectrumTrace = null;
      fitTrace = null;
      baselineTrace = null;
      return;
    }

    // Preferred: DICOM-affine mapping (works for any anatomical, including a
    // user-loaded external T1). Fall back to proportional rescaling for
    // cubes that didn't carry usable geometry.
    const cubeIdx =
      mmToCube(spectrumCube, picked.mm) ??
      anatomicalVoxelToCube(picked.voxel, picked.dims, spectrumCube);
    if (!cubeIdx) return;
    const [sx, sy, sz] = cubeIdx;

    try {
      const [spec, fit, base] = await Promise.all([
        getVoxel(spectrumCube, sx, sy, sz),
        fitCube ? getVoxel(fitCube, sx, sy, sz) : Promise.resolve(null),
        baselineCube ? getVoxel(baselineCube, sx, sy, sz) : Promise.resolve(null),
      ]);
      // A newer pick (or a variant change) superseded us — discard.
      if (myToken !== pickToken) return;
      const ax = ppmAxis(spectrumCube);
      ppm = ax;
      spectrumTrace = spec.real;
      fitTrace = fit?.real ?? null;
      baselineTrace = base?.real ?? null;
      // The model fits only a sub-range of the spectral axis; outside that
      // window Fits/Baselines are zero. Use the fit's nonzero extent as the
      // crop range so we don't waste plot space on the zero-padded edges.
      activePpmRange = computeActivePpmRange(ax, fit?.real ?? base?.real ?? null);
    } catch (e: unknown) {
      if (myToken !== pickToken) return;
      console.error("voxelSpectrum failed:", e);
    }
  }

  /**
   * Find the first/last indices in `probe` whose magnitude is materially
   * above the noise floor, then return the corresponding ppm range as
   * `[hi, lo]`. Returns null if the trace is empty / all-zero (in which
   * case the Spectrum component falls back to its default range).
   */
  function computeActivePpmRange(
    ax: Float32Array,
    probe: Float32Array | null,
  ): [number, number] | null {
    if (!probe || probe.length === 0) return null;
    let maxAbs = 0;
    for (let i = 0; i < probe.length; i++) {
      const a = Math.abs(probe[i]);
      if (a > maxAbs) maxAbs = a;
    }
    if (maxAbs === 0) return null;
    // 1e-3 of peak: well above floating-point noise, well below any real
    // signal. The FIRE-pipeline zeros outside the model window are exact
    // zeros so this cut-off is generous.
    const threshold = maxAbs * 1e-3;
    let s = 0;
    while (s < probe.length && Math.abs(probe[s]) <= threshold) s++;
    if (s >= probe.length) return null;
    let e = probe.length - 1;
    while (e > s && Math.abs(probe[e]) <= threshold) e--;
    // ppm axis is descending (ax[0] = high ppm, ax[last] = low ppm), so the
    // earlier index gives the higher ppm — return [hi, lo].
    const a = ax[s];
    const b = ax[e];
    const hi = Math.max(a, b);
    const lo = Math.min(a, b);
    // Tiny ranges aren't useful — fall back to default.
    if (!Number.isFinite(hi) || !Number.isFinite(lo) || hi - lo < 0.1) return null;
    return [hi, lo];
  }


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

  // List of map names with display labels for the picker.
  const pickerNames = $derived(
    studyGroup ? [...studyGroup.maps.keys()] : [],
  );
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
        <li>
          {studyGroup.maps.size} metabolite map series
        </li>
        <li>
          {spectraCubes.size}/{studyGroup.spectra.size} spectroscopy cubes loaded
          {#if spectraCubes.size > 0}
            (active variant: <code>{activeVariant}</code>)
          {/if}
        </li>
        {#if studyGroup.gridSidecars.size > 0}
          <li>{studyGroup.gridSidecars.size} grid.json sidecars</li>
        {/if}
        {#if studyGroup.metaJson}<li>meta.json present</li>{/if}
        {#if studyGroup.ignored > 0}
          <li class="muted">{studyGroup.ignored} ignored (.ima/.IceHead/etc.)</li>
        {/if}
      </ul>
    </section>

    <div class="control-row">
      <MapPicker
        names={pickerNames}
        displayNames={mapDisplayNames}
        bind:selected={selectedMapName}
        bind:opacity={overlayOpacity}
      />
      <VariantPicker available={variants} bind:selected={activeVariant} />
    </div>
  {/if}

  <section class="layout">
    <div class="panel">
      <BrainView
        volume={anatomical}
        overlay={activeMap}
        {overlayOpacity}
        onVoxelPick={handleVoxelPick}
      />
    </div>
    <div class="panel">
      <Spectrum
        {ppm}
        traces={{
          spectrum: spectrumTrace ?? undefined,
          fit: fitTrace ?? undefined,
          baseline: baselineTrace ?? undefined,
        }}
        voxel={pickedVoxel}
        ppmRange={activePpmRange ?? undefined}
      />
    </div>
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
    max-width: 1400px;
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
  .control-row {
    display: flex;
    flex-wrap: wrap;
    gap: 0.75rem 1rem;
    align-items: center;
    background: #1a1a1a;
    border-radius: 6px;
    padding: 0.5rem 0.75rem;
    margin-bottom: 0.5rem;
  }
  /* MapPicker already styles itself as a row with its own background; suppress
     when nested inside the control-row container. */
  .control-row :global(.map-picker) {
    margin: 0;
    background: transparent;
    padding: 0;
  }
  .layout {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 1rem;
  }
  .panel {
    background: #1a1a1a;
    border-radius: 8px;
    /* fixed height so uPlot's auto-resize can't push the page to 16000px */
    height: 520px;
    overflow: hidden;
  }
</style>
