<script lang="ts">
  // Top-level shell. Folder pick -> classify -> render anatomical + optional
  // metabolite-map overlay. Crosshair click -> spectrum + fit + baseline at
  // that voxel.
  import {
    classify,
    firstDicomFile,
    group,
    groupFilesByStudy,
    crossCheckStudy,
    type ClassifiedStudy,
    type ClassifiedFile,
    type StudyPackage,
    type StudyMatch,
  } from "./ingest/classify";
  import { filesFromDataTransfer } from "./ingest/dropFiles";
  import { isAllZeroNifti, loadAnatomical, type AnatomicalVolume } from "./ingest/anatomical";
  import {
    b0ShiftPpm,
    fieldAtMm,
    fieldMapFromNifti,
    isB0MapName,
    seriesB0,
    shiftSpectrum,
    isWindowSlice,
    unshiftableReason,
    voxelCentreMm,
    type FieldMap,
  } from "./ingest/b0Display";
  import { loadDmi, parseNifti1Header, readNiftiBuffer, readNiftiHeadBuffer, readNiftiMrsHeader, type DmiSidecar } from "./ingest/dmi";
  import { ResliceCancelled, resliceToMrsiFrame, type Grid } from "./ingest/mrsiFrame";
  import { loadSpecMap } from "./ingest/part1Layout";
  import {
    DEFAULT_MAP_COLORMAP,
    favouriteColormaps,
    loadMap,
    resolveColormap,
    selectedMapValue,
    type MapReading,
    type MetaboliteMap,
  } from "./ingest/map";
  import {
    loadSpectraCube,
    ppmAxis,
    resampleOntoPpm,
    voxelSpectrum,
    loadGridGeometry,
    checkSpectralGrids,
    cubeToWorldAffine,
    type GridGeometry,
    type SpectraCube,
  } from "./ingest/spectra";
  import {
    buildSpectralVolume,
    defaultSpectralPpm,
    framesInPpmRange,
    frameToPpm,
    frameToSlider,
    frameWindow,
    ppmToFrame,
    sliderToFrame,
    spectralVolumeBytes,
    SpectralVolumeCancelled,
    type SpectralComponent,
    type SpectralVolume,
  } from "./ingest/spectralVolume";
  import {
    activePpmRange as computeActivePpmRange,
    ppmWindowMagIntegral,
    rotatedProjection,
  } from "./ingest/spectralMath";
  import { spectralMetaFrom } from "./ingest/spectralMeta";
  import {
    chooseSpectralSource,
    loadLcmodelStudy,
    type LcmodelStudyLoad,
  } from "./ingest/lcmodelStudy";
  import {
    buildProvenance,
    type DicomProvenanceFields,
    type ProvenanceRecord,
    type SeriesHistoryInput,
  } from "./ingest/provenance";
  import { readDicomProvenance } from "./ingest/provenanceDicom";
  import { pickedCubeVoxel, voxelInSeries } from "./ingest/seriesVoxel";
  import {
    availableFitters,
    compareSeriesKey,
    DICOM_TWIN,
    entryForLabel,
    fitterOf,
    FITTER_INTERNAL,
    fullSpectrumKey,
    isMeasuredMap,
    pickPreferredVariant,
    seriesKey,
    stripDicomTwin,
    stripVariant,
    studyVariants,
    variantIn,
    variantOf,
    VARIANT_LABELS,
    type Fitter,
    type Variant,
  } from "./ingest/variants";
  import { OUTWARD_NAMES } from "./ui/outwardNames";
  import { onMount, untrack } from "svelte";
  import BrainView, { type PickedVoxel, type ViewMode } from "./ui/BrainView.svelte";
  import MapPicker from "./ui/MapPicker.svelte";
  import ProvenancePanel from "./ui/ProvenancePanel.svelte";
  import RangeSlider from "./ui/RangeSlider.svelte";
  import PhaseDial from "./ui/PhaseDial.svelte";
  import Spectrum from "./ui/Spectrum.svelte";
  import VariantPicker from "./ui/VariantPicker.svelte";
  import VersionBadge from "./ui/VersionBadge.svelte";

  let folderName = $state<string | null>(null);
  let studies = $state<StudyPackage[]>([]);
  let selectedStudyIndex = $state<number>(0);
  /** Folder drag-and-drop only works when the page is served over http(s).
   *  Chromium blocks the directory-read API (webkitGetAsEntry / readEntries) on
   *  a file:// origin, so a dropped folder throws EncodingError or yields no
   *  files there. A release build is a single HTML file, often opened directly
   *  in the browser (file:// origin), where we keep the dropzone hidden and rely on the
   *  picker buttons. Served over http (npm run dev / preview, or any host) the
   *  drop path works, so enable it automatically. onDrop still guards file:// as
   *  a belt-and-braces fallback. */
  const DRAG_DROP_ENABLED: boolean =
    typeof location !== "undefined" && location.protocol !== "file:";
  /** True while a drag is hovering the dropzone (drives the highlight / split). */
  let dragOver = $state(false);
  /** Which half of the split the pointer is over while dragging. Only meaningful
   *  once a study is loaded; with nothing loaded a drop always replaces. */
  let dropSide = $state<"replace" | "add">("replace");
  /** Hidden file input for the "Add to study" button. */
  let addInput = $state<HTMLInputElement | null>(null);
  /** Transient confirmation note after a successful "Add files". */
  let addNote = $state<string | null>(null);
  /** Set when an "Add" looks like a different acquisition — awaits user confirm. */
  let pendingAdd = $state<{ files: ClassifiedFile[]; match: StudyMatch } | null>(
    null,
  );
  const activeStudy = $derived(studies[selectedStudyIndex] ?? null);
  const studyGroup = $derived(activeStudy ? group(activeStudy.files) : null);
  /** Series offered as the base image in the picker: the dedicated anatomicals,
   *  or, when a study has none, the metabolite maps (still displayable images)
   *  so the study is usable without a PatrefImage / PrescanImage. */
  // The maps join the anatomicals when no anatomical has anything to show.
  const baseImageSeries = $derived<Map<string, ClassifiedFile[]>>(
    !studyGroup
      ? new Map()
      : [...studyGroup.anatomicals.keys()].some((k) => !emptyAnatomicals.has(k))
        ? studyGroup.anatomicals
        : new Map([...studyGroup.anatomicals, ...studyGroup.maps]),
  );
  let anatomical = $state<AnatomicalVolume | null>(null);
  /** What the Part1 / LCModel ingest placed, so the manifest can report the
   *  voxels actually in the cubes against the files seen. Null for every other
   *  layout. */
  let lcmodelLoad = $state<LcmodelStudyLoad | null>(null);
  /** .coord files present but left unloaded because the same folder ships
   *  NIfTI / DICOM spectroscopy series, which win. */
  let lcmodelUnused = $state(0);
  /** Base image synthesized from the spectral data itself (total-signal
   *  collapse) when the study has no anatomical/map to click on: a DMI cube, or
   *  a Part1 / LCModel study, neither of which ships one. */
  let synthBaseImage = $state<AnatomicalVolume | null>(null);
  /** Which anatomical series is shown as the NiiVue base image. The pick->cube
   *  mapping always goes through the PatrefImage grid, so the base image is a
   *  free choice (PatrefImage, PrescanImage variants, an MPRAGE, …). */
  let selectedAnatomicalName = $state<string | null>(null);
  let selectedMapName = $state<string | null>(null);
  let activeMap = $state<MetaboliteMap | null>(null);
  let overlayOpacity = $state(0.5);
  /** NiiVue colormap for the metabolite-map overlay, in NiiVue's spelling
   *  once the canvas reports its list. */
  let mapColormap = $state<string>(DEFAULT_MAP_COLORMAP);
  /** Every colormap NiiVue defines, reported by BrainView once initialised
   *  (sorted for the dropdown). Empty until the canvas mounts. */
  let availableColormaps = $state<string[]>([]);

  /** Sentinel option that reveals the full NiiVue colormap list. */
  const MORE_COLORMAPS = "__more__";
  let showAllColormaps = $state(false);
  const colormapChoices = $derived(
    showAllColormaps ? availableColormaps : favouriteColormaps(availableColormaps),
  );
  function chooseColormap(v: string) {
    if (v === MORE_COLORMAPS) {
      showAllColormaps = true;
      return;
    }
    mapColormap = v;
  }

  /** Figure-export settings, collapsed by default. */
  let showFigureSpecs = $state(false);

  /** Overlay intensity window: the map's own range, the robust range the
   *  window starts from, and the selected part the colormap is stretched across. */
  let mapDataRange = $state<[number, number] | null>(null);
  let mapAutoWindow: [number, number] | null = null;
  let mapWinLo = $state(0);
  let mapWinHi = $state(1);
  /** When true, NiiVue uses trilinear interpolation (smooth). When false
   *  (the default — closer to the underlying-voxel ground truth), it uses
   *  nearest-neighbour, which is usually what you want for low-res MRSI grids. */
  let smooth = $state(false);
  /** What the canvas shows: the three planes and the 3D render, or one of them. */
  let viewMode = $state<ViewMode>("multi");
  const VIEW_MODES: [ViewMode, string, string][] = [
    ["multi", "MULTI", "Axial, coronal and sagittal slices and the 3D render"],
    ["axial", "AX", "Axial slice only"],
    ["coronal", "COR", "Coronal slice only"],
    ["sagittal", "SAG", "Sagittal slice only"],
    ["render", "3D", "3D render only"],
  ];
  /** Cut the image along the MRSI grid: the base image is resliced onto its axes. */
  let mrsiFrameOn = $state(true);
  /** The base image on the MRSI axes, and the base and grid it was made for; null
   *  volume when the base runs along the MRSI axes already, or when it could not
   *  be resliced (then `error` says why). */
  let framedBase = $state<{ of: string; volume: AnatomicalVolume | null; error?: string } | null>(null);
  let framing = $state(false);
  let frameError = $state<string | null>(null);
  /** Grid of the map on screen, for a study without spectra. */
  let mapGrid = $state<Grid | null>(null);
  /** Toggles the NiiVue keyboard/mouse shortcuts overlay on the brain view. */
  let showShortcuts = $state(false);
  /** The picked voxel expressed in the SPECTRAL grid (cube indices), which is
   *  what the spectrum panel labels — not the displayed anatomical's grid. */
  let cubeVoxel = $state<{ x: number; y: number; z: number } | null>(null);
  /** Why a series in the spectrum panel is shown at another index, or not at all. */
  let voxelNotes = $state<string[]>([]);
  let error = $state<string | null>(null);
  /** Set when a loaded series' spectral grid is provably inconsistent. */
  let gridWarning = $state<string | null>(null);
  let loading = $state(false);

  // Loaded spectra cubes, keyed by canonical array name (Spectra_walrus, …).
  let spectraCubes = $state<Map<string, SpectraCube>>(new Map());
  // Native voxel->RAS geometry of the PatrefImage companion, which shares the
  // spectra cubes' acquisition grid. Crosshair picks are mapped through this
  // (world mm -> patref voxel == spectra voxel) instead of the spectroscopy
  // DICOM's own header. Null when no companion grid is available.
  let gridGeom = $state<GridGeometry | null>(null);
  /** Base-image series that hold only zeros, e.g. a PrescanImage_hom written without a prescan. */
  let emptyAnatomicals = $state(new Set<string>());
  /** What NiiVue could not display, until the next load succeeds. */
  let displayError = $state<string | null>(null);
  /** Why the selected base image or map could not be read, while it stays selected. */
  let baseLoadError = $state<string | null>(null);
  let mapLoadError = $state<string | null>(null);
  let activeVariant = $state<Variant>("walrus");
  /** Which fitter's Fits / Baselines / windowed series to show, when the
   *  study holds both. Irrelevant, and ignored, when it holds one. */
  let activeFitter = $state<Fitter>("phive");
  /** Value under the crosshair of the map on screen; null before a pick. */
  let mapValue = $state<MapReading | null>(null);
  /** What produced the active variant's Spectra series; null until known. */
  let provenance = $state<ProvenanceRecord | null>(null);
  /** Model fit window in ppm [hi, lo] — the pipeline's default fit range
   *  [1.8, 4.1]. */
  const FIT_WINDOW_PPM: [number, number] = [4.1, 1.8];
  // FIT-WINDOW toggle. Always restricts the displayed ppm range to the model
  // fit window; when the selected suppression also ships a windowed series
  // (Spectra_window*, spatially masked to the model VOI and spectrally
  // cropped), it additionally switches the spectrum trace to that series.
  // Defaults to on whenever such a series exists (see effect below); the user
  // can override per suppression.
  let fitWindowOn = $state(false);
  /** "B0 correction (display)": shift uncorrected spectra by the B0 map. */
  let b0DisplayOn = $state(false);
  /** Whether the display B0 correction has anything on screen to shift: the drawn
   *  spectrum or the overlay is a full spectrum the pipeline did not correct. */
  let b0Shiftable = $state(false);
  /** Whether a spectrum on screen could be shifted but nothing records if it is B0-corrected. */
  let b0Unrecorded = $state(false);
  /** Why the spectrum on screen cannot be shifted, when that is the reason the toggle is off. */
  let b0Unshiftable = $state<string | null>(null);
  /** The study's B0 map, read when the option is first switched on. */
  let fieldMap = $state<FieldMap | null>(null);
  let fieldMapError = $state<string | null>(null);
  /** What the option did at the current voxel, shown above the plot. */
  let b0Status = $state<string | null>(null);
  // Last pick is kept so that toggling activeVariant re-extracts the spectrum
  // at the same voxel from the new cubes.
  let lastPick = $state<PickedVoxel | null>(null);

  /** Spectral-point view: the canvas shows the spectra at one ppm in place of the map. */
  let spectralOn = $state(false);
  /** The ppm the view shows, on a point of the cube's axis; kept across series. */
  let spectralPpm = $state<number | null>(null);
  /** The cube read as frames, and the overlay NiiVue loads from it. */
  let spectralVolume = $state<SpectralVolume | null>(null);
  let spectralOverlay = $state<{ name: string; label: string; niftiFile: File } | null>(null);
  /** Fraction of the cube read so far, while it is read. */
  let spectralProgress = $state<number | null>(null);
  let spectralError = $state<string | null>(null);
  /** Intensity window of the spectral overlay, kept apart from the map's. */
  let spectralDataRange = $state<[number, number] | null>(null);
  let spectralAutoWindow: [number, number] | null = null;
  let spectralWinLo = $state(0);
  let spectralWinHi = $state(1);
  /** The map whose window is left as it was when the map view returns. */
  let keepWindowOfMap: string | null = null;
  let spectralSlider = $state<HTMLInputElement | null>(null);


  // Spectrum-panel data.
  let ppm = $state<Float32Array | null>(null);
  /** Raw complex per-voxel traces — displayed traces are derived from these
   *  via the current display mode + phase angle, so toggling the dial
   *  re-renders without re-reading the cube. */
  let spectrumRe = $state<Float32Array | null>(null);
  let spectrumIm = $state<Float32Array | null>(null);
  let fitRe = $state<Float32Array | null>(null);
  let fitIm = $state<Float32Array | null>(null);
  let baselineRe = $state<Float32Array | null>(null);
  let baselineIm = $state<Float32Array | null>(null);
  /** Gain applied to fit + baseline (and hence the residual) so the windowed-
   *  grid group sits on the displayed spectrum's amplitude scale. Calibrated
   *  spectrum-to-spectrum (windowed vs full series of the same voxel — the
   *  same data on two grids), so the fit is never matched to the data it fits.
   *  1 when the displayed spectrum IS the windowed series (same grid already)
   *  or no windowed series exists to calibrate against.
   *  Why: a fitter may emit its window on its own numeric scale — the gpufit
   *  export ships fits ~4.2× larger than the full Spectra_walrus, so the
   *  uncalibrated overlay towers over the spectrum and the residual is junk. */
  let fitGroupScale = $state(1);
  /** The mirror of fitGroupScale for the COMPARE overlay: puts the full-range
   *  compare series onto the DISPLAYED series' scale when the windowed series
   *  is shown (1 in the full-range view). Peak matching absorbs it anyway;
   *  AUTO-SCALE needs it so "true relative amplitudes" hold across grids. */
  let compareGridScale = $state(1);
  /** Second full-range spectrum for the COMPARE overlay (raw vs suppressed),
   *  resampled onto the primary's ppm axis and stored UNSCALED — the display
   *  gain is applied reactively (see compareScale) so it can follow the
   *  visible ppm window without re-reading the cube. */
  let compareRe = $state<Float32Array | null>(null);
  let compareIm = $state<Float32Array | null>(null);
  /** Legend label for the compare trace ("raw", "walrus", ...). */
  let compareSeriesLabel = $state("compare");
  /** COMPARE toggle: overlay the other full-range spectrum. */
  let compareOn = $state(false);
  /** AUTO-SCALE toggle for the COMPARE overlay. Off (default): the overlay is
   *  gain-matched to the primary within the visible window (individual
   *  scaling). On: no display gain — every trace keeps its true relative
   *  amplitude on one common autoscaled axis, so the real suppression factor
   *  (e.g. how much water WALRUS removed) is visible. The grid calibrations
   *  (fitGroupScale / compareGridScale) still apply: they restore the true
   *  common scale across grids rather than choosing a display gain. */
  let autoScaleOn = $state(false);
  /** ppm range [hi, lo] cropped to the model-fit window, or null for default. */
  let activePpmRange = $state<[number, number] | null>(null);
  /** Display mode for complex spectra. "real" = Re{·e^(iθ)}, "imag" = Im{·},
   *  "abs" = |·| (phase irrelevant). */
  let displayMode = $state<"real" | "imag" | "abs">("real");
  /** Zero-order phase, radians, [0, 2π). Only affects "real" mode (and is
   *  the dial that produces Real ↔ Imag at θ=0 ↔ π/2). */
  let phaseRad = $state(0);
  /** Stable y-axis mode. When true, the plot's y-range is fixed to
   *  [-max(|·|), +max(|·|)] computed from the complex traces — phase-
   *  invariant, so rotating the dial / switching voxels doesn't move the
   *  axis. When false, the axis autoscales with 10% padding. Defaults on
   *  because that's what you want for figure-quality output. */
  let stableAxis = $state(true);
  /** Signal range [lo, hi] dragged on the plot; overrides STABLE-AXIS and the autoscale. */
  let yZoom = $state<[number, number] | null>(null);
  /** Light theme — white background, dark text, palette tuned for paper
   *  figures. Defaults off (dark theme matches the viewer's overall UI). */
  let lightTheme = $state(false);
  // -------- figure-mode options ---------------------------------------
  let showLegend = $state(true);
  /** Vertical guides at well-known 1H metabolite chemical shifts. */
  let showRefs = $state(false);
  let showZeroLine = $state(true);
  /** Plot title (free text — embedded in SVG/PDF/PNG export and rendered
   *  above the plot). Empty string suppresses the title. */
  let plotTitle = $state("");
  /** Manual ppm window. When both numbers are finite, this overrides the
   *  auto-cropped activePpmRange. Lets the user pin the same x-axis across
   *  multiple voxel figures. */
  let ppmHiInput = $state<number | null>(null);
  let ppmLoInput = $state<number | null>(null);
  let lineWidth = $state(1.0);    // multiplier on the base widths
  let fontSize = $state(11);       // px — affects axis labels + legend
  /** Per-trace visibility. residual is OFF by default — most figures don't
   *  show it. */
  let traceVis = $state({
    spectrum: true,
    compare: true,
    fit: true,
    baseline: true,
    residual: false,
  });
  /** Multiplier on canvas dimensions when exporting PNG. 1 = current viewport
   *  resolution; 2-4 makes slide- and paper-suitable bitmaps. */
  let pngScale = $state(2);

  /** Effective ppm window. Precedence: manual hi/lo numbers > the FIT-WINDOW
   *  toggle (fixed model window) > the auto-cropped non-zero extent. Both
   *  manual numbers must be finite for the override to apply. */
  const effectivePpmRange = $derived.by<[number, number] | undefined>(() => {
    if (
      ppmHiInput != null && ppmLoInput != null &&
      Number.isFinite(ppmHiInput) && Number.isFinite(ppmLoInput) &&
      ppmHiInput !== ppmLoInput
    ) {
      const hi = Math.max(ppmHiInput, ppmLoInput);
      const lo = Math.min(ppmHiInput, ppmLoInput);
      return [hi, lo];
    }
    if (fitWindowOn) return FIT_WINDOW_PPM;
    return activePpmRange ?? undefined;
  });

  /** Display gain for the COMPARE trace: matches its peak magnitude to the
   *  primary's within the VISIBLE ppm window, so restricting the view (fit
   *  window, manual ppm bounds, drag-select) rescales the overlay to the
   *  section being compared. Over the water-free fit window this makes raw vs
   *  suppressed directly comparable; over the full range it reproduces the
   *  per-trace max normalisation. Pure gain: phase-invariant, zero-preserving.
   *  Falls back to the whole axis when the window holds no usable samples. */
  const compareScale = $derived.by(() => {
    // True relative amplitudes: only the cross-grid calibration, no display
    // gain. (In matched mode the peak match below absorbs the grid factor,
    // so it needs no explicit compareGridScale term.)
    if (autoScaleOn) return compareGridScale;
    const ax = ppm;
    const sr = spectrumRe;
    const si = spectrumIm;
    const cr = compareRe;
    const ci = compareIm;
    if (!ax || !sr || !si || !cr || !ci) return 1;
    const gainOver = (r: [number, number] | undefined): number => {
      let mp = 0;
      let mc = 0;
      for (let i = 0; i < ax.length; i++) {
        if (r && (ax[i] > r[0] || ax[i] < r[1])) continue;
        const pm = Math.hypot(sr[i], si[i]);
        if (pm > mp) mp = pm;
        if (Number.isFinite(cr[i])) {
          const cm = Math.hypot(cr[i], ci[i]);
          if (cm > mc) mc = cm;
        }
      }
      return mp > 0 && mc > 0 ? mp / mc : 0;
    };
    return gainOver(effectivePpmRange) || gainOver(undefined) || 1;
  });

  /** Legend label for the compare trace, with the applied gain made explicit
   *  — its amplitude is a display choice, not data. */
  const compareDisplayLabel = $derived.by(() => {
    const k = compareScale;
    // AUTO-SCALE shows the true (grid-calibrated) amplitude — that is not an
    // arbitrary display gain, so no × factor is advertised.
    if (!compareRe || autoScaleOn || !Number.isFinite(k) || k === 1) return compareSeriesLabel;
    const kTxt = k >= 100 || k < 0.01 ? k.toExponential(1) : k.toPrecision(2);
    return `${compareSeriesLabel} ×${kTxt}`;
  });

  /** Multiply a rotated trace by a pure gain. k > 0 commutes with both the
   *  phase rotation and |·|, so this is display-mode independent. rotatedReal
   *  returns a fresh array, so in-place scaling never touches cached voxels. */
  function scaledTrace(t: Float32Array | null, k: number): Float32Array | null {
    if (!t || k === 1 || !Number.isFinite(k)) return t;
    for (let i = 0; i < t.length; i++) t[i] *= k;
    return t;
  }

  const spectrumTrace = $derived(rotatedProjection(spectrumRe, spectrumIm, displayMode, phaseRad));
  const compareTrace = $derived(
    scaledTrace(rotatedProjection(compareRe, compareIm, displayMode, phaseRad), compareScale),
  );
  const fitTrace = $derived(
    scaledTrace(rotatedProjection(fitRe, fitIm, displayMode, phaseRad), fitGroupScale),
  );
  const baselineTrace = $derived(
    scaledTrace(rotatedProjection(baselineRe, baselineIm, displayMode, phaseRad), fitGroupScale),
  );
  const residualTrace = $derived.by(() => {
    if (!spectrumTrace || !fitTrace) return null;
    const n = spectrumTrace.length;
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      out[i] = spectrumTrace[i] - fitTrace[i];
    }
    return out;
  });

  /** Phase-invariant max magnitude across all complex traces — feeds the
   *  stable-axis range. Fit/baseline enter at their displayed (calibrated)
   *  gain. Returns 0 when no traces are present. */
  function maxComplexMagnitude(): number {
    let m = 0;
    const scan = (re: Float32Array | null, im: Float32Array | null, k = 1) => {
      if (!re || !im) return;
      const n = re.length;
      for (let i = 0; i < n; i++) {
        const v = Math.hypot(re[i], im[i]) * k;
        if (v > m) m = v;
      }
    };
    scan(spectrumRe, spectrumIm);
    scan(fitRe, fitIm, fitGroupScale);
    scan(baselineRe, baselineIm, fitGroupScale);
    // In AUTO-SCALE mode the compare overlay keeps its true (grid-calibrated)
    // amplitude, so the stable axis must widen to fit it (NaN samples from
    // resampling compare fail the > test and are skipped naturally).
    if (autoScaleOn) scan(compareRe, compareIm, compareGridScale);
    return m;
  }

  /** Y-range passed to Spectrum.svelte when stable-axis is on. Null lets
   *  the spectrum component fall back to its autoscaling behaviour. */
  const stableYRange = $derived.by<[number, number] | null>(() => {
    if (!stableAxis) return null;
    // Re-read traces so this derived recomputes when they change.
    void spectrumRe; void spectrumIm;
    void fitRe; void fitIm;
    void baselineRe; void baselineIm;
    const m = maxComplexMagnitude();
    if (!Number.isFinite(m) || m === 0) return null;
    return [-m, m];
  });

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

  /** Fresh load: classify a file set and replace any loaded study. */
  async function loadFiles(files: File[]): Promise<void> {
    if (files.length === 0) return;

    folderName = files[0].webkitRelativePath.split("/")[0] || "(root)";
    studies = [];
    selectedStudyIndex = 0;
    anatomical = null;
    selectedAnatomicalName = null;
    selectedMapName = null;
    activeMap = null;
    cubeVoxel = null;
    voxelNotes = [];
    lastPick = null;
    ppm = null;
    spectrumRe = null;
    spectrumIm = null;
    fitRe = null;
    fitIm = null;
    baselineRe = null;
    baselineIm = null;
    spectraCubes = new Map();
    mapCache.clear();
    voxelCache.clear();
    smooth = false;
    activePpmRange = null;
    addNote = null;
    pendingAdd = null;
    error = null;
    gridWarning = null;
    loading = true;

    try {
      const classified = await classify(files);

      // Diagnostic: if we ignored most of the selection, the DICOM magic check
      // (byte 128 == "DICM") is failing. Sample a few to show WHAT the browser
      // actually read — a short read or missing magic points at the file
      // delivery, not the data on disk.
      const ignored = classified.filter((c) => c.category === "ignored");
      const zeroByte = files.filter((f) => f.size === 0).length;
      if (files.length > 0 && ignored.length > files.length * 0.5) {
        console.warn(
          `[ingest] ${ignored.length}/${files.length} files not recognized as DICOM; ` +
            `${zeroByte} reported 0 bytes.`,
        );
      }
      // Every file unreadable AND most report 0 bytes despite having content on
      // disk: on Windows this is the 260-char MAX_PATH limit — the browser can't
      // open files nested past ~260 chars of full path, so it hands them over
      // empty. Give an actionable error instead of a baffling "nothing loaded".
      if (
        files.length > 0 &&
        ignored.length === files.length &&
        zeroByte > files.length * 0.5
      ) {
        throw new Error(
          `All ${files.length} selected files came through empty ` +
            `(${zeroByte} reported 0 bytes) even though they have content on disk. ` +
            `On Windows this almost always means the file paths are too long — over ` +
            `the 260-character limit — so the browser can't open them. Move or copy ` +
            `the study to a much shorter folder (e.g. C:\\mrs\\ or D:\\mrs\\) and load ` +
            `that instead.`,
        );
      }

      const pkgs = groupFilesByStudy(classified);
      if (pkgs.length === 0) {
        throw new Error("No studies found in the selected folder.");
      }
      studies = pkgs;
      selectedStudyIndex = 0;
    } catch (e: unknown) {
      error = e instanceof Error ? e.message : String(e);
      loading = false;
    }
  }

  // DEV-ONLY: `?debug_load=<abs folder>` loads a study straight off the local
  // filesystem via the dev server's debugFs middleware, reproducing a picker
  // selection (same File[] with webkitRelativePath) without the OS dialog.
  // No-op in the built bundle (import.meta.env.DEV is false there).
  // `&debug_add=<abs folder>` then adds a second folder, as "Add to study" does.
  onMount(() => {
    if (!import.meta.env.DEV) return;
    const params = new URLSearchParams(location.search);
    const dir = params.get("debug_load");
    const add = params.get("debug_add");
    if (dir) void debugLoadFolder(dir).then(() => (add ? debugLoadFolder(add, true) : undefined));
  });

  async function debugLoadFolder(dir: string, asAdd = false): Promise<void> {
    try {
      loading = true;
      const list: string[] = await (
        await fetch("/__debug_fs?dir=" + encodeURIComponent(dir))
      ).json();
      // Parent of the selected folder, so webkitRelativePath starts with the
      // folder name — exactly what <input webkitdirectory> produces.
      const norm = dir.replace(/[\\/]+$/, "");
      const parent = norm.replace(/[\\/][^\\/]*$/, "");
      const files: File[] = [];
      for (const abs of list) {
        const buf = await (
          await fetch("/__debug_fs?file=" + encodeURIComponent(abs))
        ).arrayBuffer();
        const rel = abs.slice(parent.length + 1).replace(/\\/g, "/");
        const f = new File([buf], abs.split(/[\\/]/).pop() ?? "file");
        Object.defineProperty(f, "webkitRelativePath", {
          value: rel,
          configurable: true,
          enumerable: true,
        });
        files.push(f);
      }
      console.info(`[debug_load] ${files.length} file(s) from ${dir}${asAdd ? " (added)" : ""}`);
      await (asAdd ? addFiles(files) : loadFiles(files));
    } catch (e: unknown) {
      error =
        "debug_load failed: " + (e instanceof Error ? e.message : String(e));
      loading = false;
    }
  }

  async function onPick(event: Event) {
    const input = event.target as HTMLInputElement;
    const files = input.files ? Array.from(input.files) : [];
    // Reset so picking the same folder twice re-fires onchange.
    input.value = "";
    await loadFiles(files);
  }

  /**
   * Merge an extra file set into the loaded study. Cross-checks the acquisition
   * first: matching / unverifiable data merges with a note; a different
   * acquisition is held in `pendingAdd` for explicit confirmation.
   */
  async function addFiles(files: File[]): Promise<void> {
    if (files.length === 0) return;
    if (!activeStudy) {
      // Nothing loaded yet — treat an "add" as a fresh load.
      await loadFiles(files);
      return;
    }
    addNote = null;
    pendingAdd = null;
    error = null;
    gridWarning = null;
    loading = true;
    try {
      const incoming = await classify(files);
      const real = incoming.filter((cf) => cf.category !== "ignored");
      if (real.length === 0) {
        throw new Error("No recognizable study files in the added selection.");
      }
      const match = crossCheckStudy(activeStudy.files, real);
      if (match.verdict === "mismatch") {
        pendingAdd = { files: real, match };
        loading = false;
        return;
      }
      mergeIncoming(real);
      addNote = `Added ${real.length} file(s) — ${match.reason}`;
    } catch (e: unknown) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      loading = false;
    }
  }

  /** Append classified files to the active study (immutable, to trigger derives). */
  function mergeIncoming(incoming: ClassifiedFile[]): void {
    studies = studies.map((s, i) =>
      i === selectedStudyIndex ? { ...s, files: [...s.files, ...incoming] } : s,
    );
  }

  function confirmPendingAdd(): void {
    if (!pendingAdd) return;
    const { files, match } = pendingAdd;
    mergeIncoming(files);
    addNote = `Added ${files.length} file(s) despite mismatch — ${match.reason}`;
    pendingAdd = null;
  }

  function cancelPendingAdd(): void {
    pendingAdd = null;
  }

  async function onAddPick(event: Event) {
    const input = event.target as HTMLInputElement;
    const files = input.files ? Array.from(input.files) : [];
    input.value = "";
    await addFiles(files);
  }

  /** Which half of the dropzone the pointer is over (left = replace, right = add). */
  function sideFromEvent(e: DragEvent): "replace" | "add" {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    return e.clientX < r.left + r.width / 2 ? "replace" : "add";
  }

  function onDragOver(e: DragEvent): void {
    e.preventDefault(); // also stops the browser from navigating to a dropped file
    if (!DRAG_DROP_ENABLED) {
      // Show the "no-drop" cursor; the matching onDrop no-op swallows the drop.
      if (e.dataTransfer) e.dataTransfer.dropEffect = "none";
      return;
    }
    if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
    dragOver = true;
    // Only offer the replace|add split once a study is loaded.
    dropSide = studyGroup ? sideFromEvent(e) : "replace";
  }

  function onDragLeave(e: DragEvent): void {
    if (!DRAG_DROP_ENABLED) return;
    // dragleave also fires when crossing onto child elements, so only clear the
    // highlight when the pointer actually leaves the box bounds.
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    if (
      e.clientX < r.left ||
      e.clientX >= r.right ||
      e.clientY < r.top ||
      e.clientY >= r.bottom
    ) {
      dragOver = false;
    }
  }

  async function onDrop(e: DragEvent): Promise<void> {
    e.preventDefault(); // swallow the drop so Edge doesn't navigate to the file
    e.stopPropagation();
    if (!DRAG_DROP_ENABLED) return; // disabled on a file:// page
    const side = studyGroup ? sideFromEvent(e) : "replace";
    dragOver = false;
    const dt = e.dataTransfer;
    if (!dt) {
      error = "Drop carried no data (event.dataTransfer was null).";
      return;
    }
    const btn = side === "add" ? "+ Add to study" : "Choose a study folder";
    const onFileProto = location.protocol === "file:";
    // Chrome treats file:// as a unique origin and blocks the directory-read API
    // (webkitGetAsEntry/readEntries) — depending on version it either throws an
    // EncodingError or yields no files. Either way a dropped FOLDER can't be read
    // on file://. The picker buttons and individual-file drops are unaffected.
    const fileProtoHint =
      `Folder drag-and-drop is blocked on a file:// page — Chrome won't let a ` +
      `local page read a dropped folder. Use the "${btn}" button (it works here), ` +
      `or serve the app over http (in viewer/: \`npm run preview\`) to drag folders.`;
    const itemCount = dt.items ? dt.items.length : -1;
    const typesStr = dt.types ? Array.from(dt.types).join(",") : "(none)";
    let files: File[] = [];
    try {
      files = await filesFromDataTransfer(dt);
    } catch (err) {
      console.error("[drop] filesFromDataTransfer threw", err);
      error = onFileProto
        ? fileProtoHint
        : `Drop failed reading the folder: ${err instanceof Error ? err.message : String(err)}`;
      return;
    }
    console.debug("[drop]", { side, itemCount, types: typesStr, files: files.length });
    if (files.length === 0) {
      error =
        onFileProto && itemCount > 0
          ? fileProtoHint
          : `Drop saw ${itemCount} item(s) [types: ${typesStr}] but extracted 0 files. Use the "${btn}" button instead.`;
      return;
    }
    if (side === "add") await addFiles(files);
    else await loadFiles(files);
  }

  // Load the active study's anatomical and spectra when selection changes.
  $effect(() => {
    if (!activeStudy || !studyGroup) {
      anatomical = null;
      spectraCubes = new Map();
      return;
    }

    loading = true;
    error = null;
    gridWarning = null;

    // Reset study-specific display states
    selectedMapName = null;
    activeMap = null;
    lastPick = null;
    mapValue = null;
    ppm = null;
    spectrumRe = null;
    spectrumIm = null;
    fitRe = null;
    fitIm = null;
    baselineRe = null;
    baselineIm = null;
    cubeVoxel = null;
    voxelNotes = [];
    b0DisplayOn = false;
    fieldMap = null;
    fieldMapError = null;
    b0Status = null;
    spectralOn = false;
    spectralPpm = null;
    yZoom = null;
    gridGeom = null;
    displayError = null;
    emptyAnatomicals = new Set();
    synthBaseImage = null;
    lcmodelLoad = null;
    lcmodelUnused = 0;
    mapCache.clear();
    voxelCache.clear();

    (async () => {
      try {
        // Log what the ingest actually saw — invaluable when a folder loads
        // fewer files than expected (partial copy, or a browser that delivered
        // only part of the selection).
        console.info("[study] loaded", {
          files: activeStudy.files.length,
          anatomical: studyGroup.anatomicals.size,
          maps: studyGroup.maps.size,
          spectra: studyGroup.spectra.size,
          ignored: studyGroup.ignored,
        });

        // Load all spectroscopy series first — they are the point of the viewer
        // and do not depend on the base image.
        let loaded = await loadSeriesCubes(studyGroup);
        const coords = studyGroup.lcmodelCoords.length;
        if (chooseSpectralSource(loaded.size, coords) === "lcmodel") {
          loaded = await loadLcmodelCubes(studyGroup);
        } else if (coords > 0) {
          lcmodelUnused = coords;
        }
        spectraCubes = loaded;
        gridWarning = await checkSpectralGrids(loaded).catch(() => null);
        if (gridWarning) console.warn(`[spectra] ${gridWarning}`);
        // A study of maps only (Part2's LCModel maps) takes the variant its maps name.
        activeVariant = pickPreferredVariant(studyVariants(loaded.keys(), studyGroup.maps.keys()));
        activeFitter = availableFitters(loaded.keys())[0] ?? "phive";

        // Build the spectra-grid geometry from the PatrefImage companion (it
        // shares the cubes' voxels). This is what we map picks through, and it
        // is independent of the chosen base image.
        const gridFiles = pickGridAnatomical(studyGroup);
        gridGeom = gridFiles
          ? await loadGridGeometry(gridFiles).catch(() => null)
          : null;

        // Choose a base image: a dedicated anatomical (PatrefImage / Prescan…)
        // if present, otherwise fall back to a metabolite map so a study with no
        // anatomical series is still viewable. The separate effect below loads
        // whatever we select (and reloads on base-picker change).
        emptyAnatomicals = await emptyGridAnatomicals(studyGroup);
        const base =
          pickPreferredAnatomical(studyGroup) ?? firstBaseChoice(studyGroup) ?? firstAnatomical(studyGroup);
        if (base) {
          selectedAnatomicalName = base[0];
        } else if (synthBaseImage) {
          // DMI or LCModel: no anatomical/map series, so the base-loading
          // effect below uses the collapsed cube image directly.
          selectedAnatomicalName = null;
        } else {
          selectedAnatomicalName = null;
          const g = studyGroup;
          error =
            `No displayable image found in this study (expected an anatomical ` +
            `or a metabolite map). Loaded ${activeStudy.files.length} file(s): ` +
            `${g.anatomicals.size} anatomical, ${g.maps.size} map, ` +
            `${g.spectra.size} spectroscopy series, ${g.ignored} ignored. If you ` +
            `expected more, the folder may still be copying, or the browser ` +
            `delivered only part of the selection — try selecting it again.`;
        }
      } catch (e: unknown) {
        error = e instanceof Error ? e.message : String(e);
      } finally {
        loading = false;
      }
    })();
  });

  // Load the selected base anatomical (and reload when the dropdown changes).
  // The pick->cube mapping is unaffected: it always uses the PatrefImage grid.
  $effect(() => {
    const name = selectedAnatomicalName;
    baseLoadError = null;
    if (!studyGroup) {
      anatomical = null;
      return;
    }
    if (!name) {
      // No anatomical/map series selected — fall back to the synthesized
      // collapse (or null when there is nothing to show).
      anatomical = synthBaseImage;
      return;
    }
    const files = studyGroup.anatomicals.get(name) ?? studyGroup.maps.get(name);
    if (!files) {
      anatomical = null;
      return;
    }
    let cancelled = false;
    loadAnatomical(files.map((cf) => cf.file), name)
      .then((a) => {
        if (!cancelled) anatomical = a;
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        baseLoadError = `Failed to load anatomical ${name}: ${e instanceof Error ? e.message : String(e)}`;
      });
    return () => {
      cancelled = true;
    };
  });

  // Load the chosen map when the picker changes.
  $effect(() => {
    mapLoadError = null;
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
    // Pass the pretty short label (e.g. "NAA_CRLB") to loadMap so the
    // MetaboliteMap.label matches what the picker shows — NiiVue gets the
    // same short name as its layer label.
    const shortLabel = pickerLabels.get(name);
    const study = studyGroup;
    let cancelled = false;
    loadMap(cls.map((cf) => cf.file), name, shortLabel)
      .then((m) => {
        // Another study can hold a map of the same name.
        if (studyGroup !== study) return;
        mapCache.set(name, m);
        if (selectedMapName === name) activeMap = m;
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        mapLoadError = `Failed to load map ${name}: ${e instanceof Error ? e.message : String(e)}`;
        // The map still on screen is not the selected one.
        activeMap = null;
      });
    return () => {
      cancelled = true;
    };
  });

  function handleVoxelPick(picked: PickedVoxel) {
    lastPick = picked;
    updateSpectrumPanel(picked);
  }

  /** Drag-select on the plot → pin the manual ppm window to the selection;
   *  double-click → clear it (back to FIT-WINDOW / auto). */
  function handlePpmSelect(r: [number, number] | null): void {
    if (!r) {
      ppmHiInput = null;
      ppmLoInput = null;
      return;
    }
    // 3 decimals keeps the inputs tidy while surviving second-level zooms
    // (at 0.01 ppm a narrow-window drag can round both ends to the same
    // value). If the drag is below even that resolution, keep the current
    // window instead of silently resetting the view.
    const hi = Math.round(r[0] * 1000) / 1000;
    const lo = Math.round(r[1] * 1000) / 1000;
    if (hi === lo) return;
    ppmHiInput = hi;
    ppmLoInput = lo;
  }

  // Reactively re-extract the spectrum when the variant or fit-window toggle
  // changes (same voxel, different series). We re-read both here so Svelte
  // tracks them.
  $effect(() => {
    activeVariant;
    activeFitter;
    fitWindowOn;
    compareOn;
    b0DisplayOn;
    fieldMap;
    if (lastPick) updateSpectrumPanel(lastPick);
  });

  /** The study's B0 map series (B0map_Hz), which the display correction needs. */
  const b0MapName = $derived(studyGroup ? ([...studyGroup.maps.keys()].find(isB0MapName) ?? null) : null);

  // Read the B0 map the first time the correction is switched on. A map that
  // cannot be read switches the option off again and says why.
  $effect(() => {
    const name = b0MapName;
    if (!b0DisplayOn || fieldMap || !name || !studyGroup) return;
    const files = studyGroup.maps.get(name);
    if (!files) return;
    let cancelled = false;
    (mapCache.get(name) ? Promise.resolve(mapCache.get(name)!) : loadMap(files.map((cf) => cf.file), name))
      .then(async (m) => fieldMapFromNifti(await readNiftiBuffer(m.niftiFile), name))
      .then((map) => {
        if (!cancelled) fieldMap = map;
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        fieldMapError = `${name} could not be read: ${e instanceof Error ? e.message : String(e)}`;
        b0DisplayOn = false;
      });
    return () => {
      cancelled = true;
    };
  });

  const b0ToggleTitle = $derived(
    !b0MapName
      ? "No B0 map (B0map_Hz) in this study, so there is no field to correct the spectra with."
      : b0Unshiftable
        ? b0Unshiftable
      : b0Unrecorded
        ? "Nothing records whether the spectrum shown is B0-corrected already, so the correction is not offered."
      : !b0Shiftable
        ? "Nothing on screen to correct: the spectrum shown is B0-corrected already, or is a fit-window slice. " +
          "Show the raw spectra (no suppression), or overlay them with RAW SPECTRA, to correct them for display."
      : fieldMapError
        ? fieldMapError
        : "Shift each spectrum that is not B0-corrected yet (the scanner's raw Spectra) by its voxel's value in " +
          `${b0MapName}, as the pipeline corrects its FIDs: exact, by frequency modulation of the FID. ` +
          "Display only; series the pipeline already corrected are left as they are.",
  );

  // Whether the currently selected suppression actually ships a windowed
  // (Spectra_window*) series. Drives the FIT-WINDOW default and decides
  // whether the toggle also switches series or only restricts the range.
  const windowedAvailable = $derived.by(() =>
    spectraCubes.has(seriesKey(spectraCubes, "Spectra_window", activeVariant, activeFitter)),
  );

  /** FIT-WINDOW switches the displayed series to the windowed one only when
   *  it exists; for suppressions without one (e.g. raw) the toggle is a pure
   *  ppm-range restriction on the full series. */
  const useWindowedSeries = $derived(fitWindowOn && windowedAvailable);

  // Start with FIT-WINDOW active only when the selected suppression ships a
  // windowed series AND that series is trustworthy. When checkSpectralGrids has
  // flagged the windowed series as mis-scaled (zero-padded instead of placed on
  // the ppm grid), default to the full-range series instead: it covers the whole
  // spectrum, is present in every reconstructed voxel, and is unaffected by that
  // defect. The toggle stays enabled either way so the windowed view is one
  // click away.
  //
  // Only depends on `windowedAvailable` / `gridWarning`, so switching
  // suppression or loading new data resets the default, while a manual toggle
  // within the same suppression sticks.
  $effect(() => {
    fitWindowOn = windowedAvailable && !gridWarning;
  });

  // The windowed-series view is the fit-inspection view: spectrum, fit,
  // baseline AND residual belong on it, so switch the residual on when
  // entering it (and off again for the full-range view, where it mostly
  // duplicates the spectrum). A manual legend toggle afterwards sticks until
  // the mode changes again.
  $effect(() => {
    traceVis.residual = useWindowedSeries;
  });

  const variants = $derived(studyVariants(spectraCubes.keys(), studyGroup?.maps.keys() ?? []));
  const fitters = $derived(availableFitters(spectraCubes.keys()));
  const FITTER_LABELS = Object.fromEntries(
    (Object.keys(FITTER_INTERNAL) as Fitter[]).map((f) => [f, OUTWARD_NAMES[FITTER_INTERNAL[f]] ?? f]),
  ) as Record<Fitter, string>;

  // A spectra DICOM header read costs a few MB, and the panel asks again on
  // every variant, map or compare change.
  const dicomProvenanceCache = new WeakMap<File, Promise<DicomProvenanceFields | null>>();
  function dicomProvenanceOf(file: File | null | undefined): Promise<DicomProvenanceFields | null> {
    if (!file || file.name.endsWith(".nii") || file.name.endsWith(".nii.gz")) {
      return Promise.resolve(null);
    }
    let hit = dicomProvenanceCache.get(file);
    if (!hit) {
      hit = readDicomProvenance(file).catch(() => null);
      dicomProvenanceCache.set(file, hit);
    }
    return hit;
  }

  /** Provenance of the active variant's Spectra series, from its NIfTI-MRS
   *  companion or DICOM header, the study meta.json and the series names, plus
   *  the step record of each series on display. */
  async function studyProvenance(
    g: ClassifiedStudy,
    v: Variant,
    f: Fitter | null,
    shown: { role: string; name: string }[],
  ): Promise<ProvenanceRecord> {
    const key = fullSpectrumKey(g.spectra, v, f);
    const seriesName = g.spectra.has(key) ? key : [...g.spectra.keys()][0];
    const first = (seriesName ? g.spectra.get(seriesName)?.[0]?.file : null) ?? null;
    const isNifti = (file: File) => file.name.endsWith(".nii") || file.name.endsWith(".nii.gz");
    const specDicom = first && !isNifti(first) ? first : null;
    // Only names of the active variant and fitter describe what is shown.
    const ours = (key: string) => {
      const n = stripDicomTwin(key);
      return variantOf(n) === v && (!f || (fitterOf(n) ?? f) === f);
    };
    // A map keeps ImageComments as the pipeline set it; on a spectra series
    // the scanner reconstruction writes its own string there.
    const mapDicom = firstDicomFile(g.maps, [...g.maps.keys()].filter(ours));
    const mrs = seriesName ? g.niftiMrs.get(seriesName)?.[0]?.file : undefined;
    const shownFile = (name: string) =>
      g.spectra.get(name)?.[0]?.file ?? g.maps.get(name)?.[0]?.file ?? null;
    const [niftiMrs, metaJson, fromSpec, fromMap, shownDicom] = await Promise.all([
      mrs ? readNiftiMrsHeader(mrs) : null,
      g.metaJson ? readJson(g.metaJson.file) : null,
      dicomProvenanceOf(specDicom),
      dicomProvenanceOf(mapDicom),
      Promise.all(shown.map((s) => dicomProvenanceOf(shownFile(s.name)))),
    ]);
    const dicom = fromSpec
      ? {
          ...fromSpec,
          imageComments: fromMap?.imageComments ?? fromSpec.imageComments,
          // A map went through the fit; the full Spectra series never does.
          processingHistory: fromMap?.processingHistory ?? fromSpec.processingHistory,
          pipelineImageComments: fromSpec.pipelineImageComments ?? fromMap?.pipelineImageComments,
        }
      : fromMap;
    const series: SeriesHistoryInput[] = shown.map((s, i) => ({
      ...s,
      history: shownDicom[i]?.processingHistory,
    }));
    return buildProvenance({
      niftiMrs,
      metaJson,
      dicom,
      names: [...g.spectra.keys(), ...g.maps.keys()].filter(ours),
      variant: v,
      series,
    });
  }

  $effect(() => {
    const g = studyGroup;
    const v = activeVariant;
    const f = fitters.length > 1 ? activeFitter : null;
    if (!g || spectraCubes.size === 0) {
      provenance = null;
      return;
    }
    // The series on display, in the order the panel lists them.
    const shown: { role: string; name: string }[] = [];
    const add = (role: string, name: string | null | undefined) => {
      if (name && !shown.some((s) => s.name === name)) shown.push({ role, name });
    };
    add("map", selectedMapName);
    for (const [role, base] of [
      ["fit", "Fits"],
      ["baseline", "Baselines"],
      ["windowed spectrum", "Spectra_window"],
      ["spectrum", "Spectra"],
    ]) {
      const key = base === "Spectra" ? fullSpectrumKey(g.spectra, v, f) : seriesKey(g.spectra, base, v, f);
      if (g.spectra.has(key)) add(role, key);
    }
    if (compareOn && comparePair) add("compare", comparePair.cube.name);
    let stale = false;
    studyProvenance(g, v, f, shown)
      .then((rec) => {
        if (!stale) provenance = rec;
      })
      .catch((e: unknown) => console.warn("[provenance] failed:", e));
    return () => {
      stale = true;
    };
  });

  /** The "other" full-range spectrum for the COMPARE overlay (see
   *  compareSeriesKey). Available in every view — in the windowed view it is
   *  resampled onto the windowed axis and shows across the fit window. */
  const comparePair = $derived.by((): { cube: SpectraCube; label: string } | null => {
    const pick = compareSeriesKey(spectraCubes, activeVariant);
    const c = pick ? spectraCubes.get(pick.name) : undefined;
    return c && pick ? { cube: c, label: pick.label } : null;
  });

  type Complex = { real: Float32Array; imag: Float32Array };

  /** Whether a series is B0-corrected already, from what its files record. */
  async function b0DecisionOf(c: SpectraCube) {
    const first = studyGroup?.spectra.get(c.name)?.[0];
    // Part1 runs say so in Parameters.mat, which classify carried onto the files.
    if (first?.b0Corrected !== undefined) return { corrected: first.b0Corrected, basis: "record" as const };
    const mrs = studyGroup?.niftiMrs.get(c.name)?.[0]?.file;
    const [dicom, header] = await Promise.all([
      dicomProvenanceOf(first?.file),
      mrs ? readNiftiMrsHeader(mrs).catch(() => null) : null,
    ]);
    return seriesB0(c.name, dicom?.processingHistory, header?.processingApplied);
  }

  /** The cube the spectrum panel draws from, chosen as a pick chooses it. */
  const displayedSpectrumCube = $derived.by((): SpectraCube | null => {
    const fullCube = spectraCubes.get(fullSpectrumKey(spectraCubes, activeVariant, activeFitter));
    const windowCube = spectraCubes.get(seriesKey(spectraCubes, "Spectra_window", activeVariant, activeFitter));
    return (
      (useWindowedSeries && windowCube ? windowCube : (fullCube ?? windowCube)) ??
      (spectraCubes.size === 1 ? (spectraCubes.values().next().value ?? null) : null)
    );
  });

  // Keeps b0Shiftable (declared with the other B0 state) in step with the screen.
  $effect(() => {
    const targets = [displayedSpectrumCube, compareOn ? (comparePair?.cube ?? null) : null].filter(
      (c): c is SpectraCube => c !== null,
    );
    let alive = true;
    const reasons = targets.map(unshiftableReason);
    void Promise.all(
      targets.map(async (c, i) => (reasons[i] ? undefined : (await b0DecisionOf(c)).corrected)),
    ).then((found) => {
      if (!alive) return;
      b0Shiftable = found.some((c) => c === false);
      b0Unrecorded = !b0Shiftable && found.some((c) => c === null);
      // A slice of the fit window is expected; any other refusal is worth naming.
      b0Unshiftable = b0Shiftable ? null : (reasons.find((r, i) => r && !isWindowSlice(targets[i])) ?? null);
      if (!b0Shiftable) b0DisplayOn = false;
    });
    return () => {
      alive = false;
    };
  });

  /** Largest frame volume the spectral-point view holds. NiiVue keeps its own
   *  copy of the file's data, so the page holds about twice this. */
  const SPECTRAL_VOLUME_BUDGET = 512 * 1024 ** 2;

  /** Voxel -> world geometry the spectral overlay is placed with: the one picks map through. */
  const spectralAffine = $derived(
    displayedSpectrumCube ? cubeToWorldAffine(displayedSpectrumCube, gridGeom) : null,
  );

  /** Why the spectral-point view cannot be shown, or null. */
  const spectralUnavailable = $derived(
    !displayedSpectrumCube
      ? "No spectra loaded."
      : !spectralAffine
        ? `${displayedSpectrumCube.name} carries no geometry to place it on the image.`
        : displayedSpectrumCube.shape[3] < 2
          ? `${displayedSpectrumCube.name} has a single spectral point.`
          : null,
  );

  /** The spectral index the view shows, within the frames read. */
  const spectralFrame = $derived.by(() => {
    const v = spectralVolume;
    if (!v || spectralPpm === null) return null;
    return Math.min(v.frames[1] - 1, Math.max(v.frames[0], ppmToFrame(v.cube, spectralPpm)));
  });
  const spectralShownPpm = $derived(
    spectralVolume && spectralFrame !== null ? frameToPpm(spectralVolume.cube, spectralFrame) : null,
  );

  /** The image on top of the base image: the spectral frames while that view is on. */
  const shownOverlay = $derived(spectralOn ? spectralOverlay : activeMap);

  function setDisplayMode(m: SpectralComponent): void {
    displayMode = m;
    yZoom = null;
    if (m === "real") {
      phaseRad = 0;
    } else if (m === "imag") {
      phaseRad = Math.PI / 2;
    } else if (m === "abs") {
      stableAxis = false;
    }
  }

  function toggleSpectralView(): void {
    if (spectralOn) {
      spectralOn = false;
      return;
    }
    keepWindowOfMap = activeMap && mapDataRange ? activeMap.name : null;
    spectralError = null;
    // The image starts as magnitude; the plot shows the same, and REAL / IMAG switch both.
    setDisplayMode("abs");
    spectralOn = true;
  }

  /** Show the frame nearest to `ppm` and keep the keyboard on the slider. */
  function pickSpectralPpm(at: number): void {
    const cube = spectralVolume?.cube ?? displayedSpectrumCube;
    if (!cube) return;
    spectralPpm = frameToPpm(cube, ppmToFrame(cube, at));
    spectralSlider?.focus({ preventScroll: true });
  }

  let spectralRead = 0;

  // Read the cube when the view is switched on, and again when the series or the
  // component it shows changes. Shortly delayed, so turning the phase dial reads
  // once it rests. Switching off drops the volume; NiiVue frees its copy when the
  // map replaces it.
  $effect(() => {
    const cube = displayedSpectrumCube;
    const affine = spectralAffine;
    const component = displayMode;
    const phase = component === "abs" ? 0 : phaseRad;
    const read = ++spectralRead;
    if (!spectralOn || !cube || !affine) {
      spectralVolume = null;
      spectralOverlay = null;
      spectralProgress = null;
      spectralDataRange = null;
      return;
    }
    const timer = setTimeout(() => void readSpectralVolume(read, cube, affine, component, phase), 150);
    return () => clearTimeout(timer);
  });

  async function readSpectralVolume(
    read: number,
    cube: SpectraCube,
    affine: Float64Array,
    component: SpectralComponent,
    phase: number,
  ): Promise<void> {
    const T = cube.shape[3];
    let at = spectralPpm;
    if (at === null) {
      const mag = rotatedProjection(spectrumRe, spectrumIm, "abs", 0);
      at = defaultSpectralPpm(cube, ppm, mag, effectivePpmRange);
      spectralPpm = frameToPpm(cube, ppmToFrame(cube, at));
    }
    const maxFrames = Math.floor(SPECTRAL_VOLUME_BUDGET / spectralVolumeBytes(cube, 1));
    const shown = effectivePpmRange ? framesInPpmRange(cube, effectivePpmRange) : null;
    const frames = frameWindow(T, maxFrames, shown, ppmToFrame(cube, at));
    spectralError = null;
    spectralProgress = 0;
    try {
      const vol = await buildSpectralVolume(cube, {
        affine,
        frames,
        component,
        phase,
        onProgress: (f) => {
          if (read === spectralRead) spectralProgress = f;
        },
        cancelled: () => read !== spectralRead,
      });
      if (read !== spectralRead) return;
      spectralVolume = vol;
      const what = component === "abs" ? "magnitude" : `real, ${Math.round((phase * 180) / Math.PI)} deg`;
      spectralOverlay = { name: `spectral:${read}`, label: `${cube.name} (${what})`, niftiFile: vol.file };
    } catch (e: unknown) {
      if (e instanceof SpectralVolumeCancelled || read !== spectralRead) return;
      spectralError = `Reading ${cube.name} for the spectral-point view failed: ${e instanceof Error ? e.message : String(e)}`;
    } finally {
      if (read === spectralRead) spectralProgress = null;
    }
  }

  /** Which part of the spectral axis the view holds, when not all of it. */
  const spectralCropNote = $derived.by(() => {
    const v = spectralVolume;
    if (!v) return null;
    const T = v.cube.shape[3];
    if (v.frames[0] === 0 && v.frames[1] === T) return null;
    const a = frameToPpm(v.cube, v.frames[0]);
    const b = frameToPpm(v.cube, v.frames[1] - 1);
    const mb = Math.round(spectralVolumeBytes(v.cube, T) / 1024 ** 2);
    return (
      `Holds ${Math.max(a, b).toFixed(2)} to ${Math.min(a, b).toFixed(2)} ppm ` +
      `(${v.frames[1] - v.frames[0]} of ${T} points): all of them would take ${mb} MB. ` +
      `Switch the view off and on to hold the range the plot shows then.`
    );
  });

  /** The MRSI grid the image is cut along: the spectra's, or for a study of
   *  maps alone the grid of the map on screen. */
  const mrsiGrid = $derived.by((): Grid | null => {
    const c = displayedSpectrumCube;
    if (c && spectralAffine) return { affine: spectralAffine, dims: [c.shape[0], c.shape[1], c.shape[2]] };
    return spectraCubes.size === 0 ? mapGrid : null;
  });

  $effect(() => {
    const m = activeMap;
    if (spectraCubes.size > 0 || !m) {
      mapGrid = null;
      return;
    }
    let cancelled = false;
    readNiftiHeadBuffer(m.niftiFile)
      .then((buf) => {
        const h = parseNifti1Header(buf);
        const dims = [1, 2, 3].map((i) => (h.dims[0] >= i ? Math.max(1, h.dims[i]) : 1)) as [number, number, number];
        if (!cancelled) mapGrid = { affine: h.affine, dims };
      })
      .catch(() => {
        if (!cancelled) mapGrid = null;
      });
    return () => {
      cancelled = true;
    };
  });

  const frameKey = (base: AnatomicalVolume, grid: Grid) =>
    `${base.name}|${grid.dims.join("x")}|${Array.from(grid.affine, (v) => v.toFixed(4)).join(",")}`;

  /** The frame key whose reslice is wanted, and a count that keeps each framed
   *  image's name, which BrainView reloads on, its own. */
  let wantedFrame: string | null = null;
  let framesMade = 0;

  // Reslice the base image onto the MRSI axes when either changes. A reslice
  // under way for the same base and grid is left to finish; one for another is
  // dropped once its file is read.
  $effect(() => {
    const base = anatomical;
    const grid = mrsiGrid;
    if (!mrsiFrameOn || !base || !grid) {
      wantedFrame = null;
      framing = false;
      frameError = null;
      return;
    }
    const key = frameKey(base, grid);
    const done = untrack(() => framedBase);
    if (done?.of === key) {
      // Back to a frame that is made: drop any other reslice under way, which
      // would replace it when it ends.
      wantedFrame = null;
      framing = false;
      frameError = done.error ?? null;
      return;
    }
    if (wantedFrame === key) return;
    wantedFrame = key;
    framing = true;
    frameError = null;
    resliceToMrsiFrame(base.niftiFile, grid, base.name, () => wantedFrame === key)
      .then((file) => {
        if (wantedFrame !== key) return;
        const volume = file ? { name: `${base.name} (MRSI frame ${++framesMade})`, niftiFile: file } : null;
        framedBase = { of: key, volume };
      })
      .catch((e: unknown) => {
        if (wantedFrame !== key || e instanceof ResliceCancelled) return;
        frameError = `${base.name} could not be aligned with the MRSI grid and is shown on its own axes: ${e instanceof Error ? e.message : String(e)}`;
        framedBase = { of: key, volume: null, error: frameError };
      })
      .finally(() => {
        if (wantedFrame === key) {
          wantedFrame = null;
          framing = false;
        }
      });
  });

  /** The base image on screen: resliced onto the MRSI axes once that is ready. */
  const shownBase = $derived.by((): AnatomicalVolume | null => {
    const base = anatomical;
    const grid = mrsiGrid;
    if (!mrsiFrameOn || !base || !grid) return base;
    const f = framedBase;
    return f && f.of === frameKey(base, grid) && f.volume ? f.volume : base;
  });

  /** The overlay button names what it overlays: the raw spectra while a suppressed
   *  variant is shown, the suppressed ones while the raw spectra are. */
  const compareButtonLabel = $derived(
    comparePair && comparePair.label !== "raw" ? `${comparePair.label.toUpperCase()} SPECTRA` : "RAW SPECTRA",
  );

  /** Spectra read voxel by voxel from their files (scanner DICOMs); slow over a network share. */
  const cubesOnDisk = $derived([...spectraCubes.values()].filter((c) => !c.file.name.endsWith(".f32")));
  const onDiskBytes = $derived(
    cubesOnDisk.reduce((n, c) => n + (c.files ? c.files.reduce((m, f) => m + f.size, 0) : c.file.size), 0),
  );
  let preloading = $state(false);
  const sizeLabel = (bytes: number) =>
    bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1024 ** 2))} MB`;

  /** Read the spectra files into memory, so voxel picks no longer go back to disk. */
  async function preloadSpectra(): Promise<void> {
    const gb = onDiskBytes / 1024 ** 3;
    if (gb > 2 && !confirm(`Load ${sizeLabel(onDiskBytes)} of spectra into memory?`)) return;
    preloading = true;
    try {
      // Named .f32 like the cubes the NIfTI loaders build in memory.
      const inMemory = async (f: File) => new File([await f.arrayBuffer()], `${f.name}.f32`);
      const next = new Map(spectraCubes);
      for (const [key, c] of next) {
        if (c.file.name.endsWith(".f32")) continue;
        next.set(key, {
          ...c,
          file: await inMemory(c.file),
          files: c.files ? await Promise.all(c.files.map(inMemory)) : undefined,
        });
      }
      spectraCubes = next;
      voxelCache.clear();
    } catch (e: unknown) {
      error = `Loading the spectra into memory failed: ${e instanceof Error ? e.message : String(e)}`;
    } finally {
      preloading = false;
    }
  }

  /**
   * The display B0 correction at one voxel: the spectrum and compare traces
   * shifted by the voxel's B0 map value where their series is not corrected
   * yet, a status line for what was done, and a warning in `notes` for every
   * series that should have been shifted but could not be.
   */
  async function b0Corrected(
    map: FieldMap,
    spectrumCube: SpectraCube,
    index: [number, number, number],
    spec: Complex,
    compareCube: SpectraCube | null,
    cmp: Complex | null,
    notes: string[],
  ): Promise<{ spectrum: Complex | null; compare: Complex | null; status: string | null }> {
    const targets: [SpectraCube, Complex][] = [[spectrumCube, spec]];
    if (compareCube && cmp) targets.push([compareCube, cmp]);
    const decisions = await Promise.all(targets.map(([c]) => b0DecisionOf(c)));
    const at = fieldAtMm(map, voxelCentreMm(spectrumCube, gridGeom, index));
    const out: (Complex | null)[] = [null, null];
    const shifted: string[] = [];
    const kept: string[] = [];
    let byName = false;
    targets.forEach(([c, v], i) => {
      const d = decisions[i];
      if (d.corrected) {
        kept.push(c.name);
        return;
      }
      const why =
        d.corrected === null
          ? "Nothing records whether it is B0-corrected already."
          : !at.ok
            ? at.note
            : unshiftableReason(c);
      if (why || !at.ok) {
        notes.push(`B0 correction (display): ${c.name} is not shifted. ${why}`);
        return;
      }
      out[i] = shiftSpectrum(v, c, at.hz);
      shifted.push(c.name);
      byName ||= d.basis === "name";
    });
    const parts: string[] = [];
    if (shifted.length > 0 && at.ok) {
      const ppmShift = b0ShiftPpm(at.hz, spectrumCube);
      const signed = (x: number, digits: number) => `${x >= 0 ? "+" : "-"}${Math.abs(x).toFixed(digits)}`;
      parts.push(
        `${shifted.join(" and ")} shifted by ${signed(ppmShift, 3)} ppm ` +
          `(${map.name} ${signed(at.hz, 1)} Hz at voxel (${at.index.join(", ")}))`,
      );
      if (byName) parts.push("no B0 step recorded, so taken as uncorrected by name");
    }
    if (kept.length > 0) parts.push(`${kept.join(" and ")} already B0-corrected`);
    return {
      spectrum: out[0],
      compare: out[1],
      status: parts.length > 0 ? `B0 correction (display): ${parts.join("; ")}.` : null,
    };
  }

  async function updateSpectrumPanel(picked: PickedVoxel): Promise<void> {
    const myToken = ++pickToken;
    const series = (base: string) =>
      spectraCubes.get(seriesKey(spectraCubes, base, activeVariant, activeFitter));
    const fitCube = series("Fits");
    const baselineCube = series("Baselines");
    // Prefer the full Spectra series so the raw trace spans the whole spectral
    // range and is present in every reconstructed voxel (the windowed series is
    // spatially masked to the model VOI and spectrally cropped, so brain voxels
    // outside the VOI would look empty). Fits/Baselines come at the windowed
    // SpectralWidth (e.g. 2777.78 Hz) while full Spectra is wider (e.g. 3386.25
    // Hz) at the same point count, so they are resampled onto the spectrum's ppm
    // axis by physical ppm below (not index-aligned, which would stretch them
    // off the peaks by the SW ratio).
    // FIT-WINDOW (with a windowed series present) prefers the masked/cropped
    // window series; otherwise use the full Spectra. Either way fall back to
    // whichever exists so brain voxels outside the VOI (full only) and
    // window-only exports both still render.
    const fullCube = spectraCubes.get(fullSpectrumKey(spectraCubes, activeVariant, activeFitter));
    const windowCube = series("Spectra_window");
    const spectrumCube =
      (useWindowedSeries && windowCube ? windowCube : (fullCube ?? windowCube)) ??
      // DMI / single-cube studies don't use the Spectra/Fits/Baselines naming;
      // fall back to the only cube present.
      (spectraCubes.size === 1
        ? spectraCubes.values().next().value
        : undefined);

    if (!spectrumCube) {
      ppm = null;
      spectrumRe = null;
      spectrumIm = null;
      fitRe = null;
      fitIm = null;
      baselineRe = null;
      baselineIm = null;
      compareRe = null;
      compareIm = null;
      voxelNotes = [];
      b0Status = null;
      return;
    }

    // Map the world-mm pick onto the cube through the PatrefImage companion
    // geometry: the sequence reconstructs the PatrefImage and the spectra on
    // identical voxels, so `patref_affine^-1 . mm` is the exact spectra voxel.
    // This needs no spectroscopy header (often absent on classic VE exports)
    // and is immune to NiiVue's RAS voxel reordering, since it works purely in
    // world mm. When the companion grid is unavailable or not on the cube's
    // grid we fall back to the cube's own affine, then to proportional index
    // scaling.
    // A null index means the click is outside the spectroscopy FOV: the panel is
    // cleared rather than filled from a less precise mapping.
    const { index: cubeIdx, notes } = pickedCubeVoxel(gridGeom, spectrumCube, picked);
    voxelNotes = notes;
    if (!cubeIdx) {
      ppm = null;
      spectrumRe = null;
      spectrumIm = null;
      fitRe = null;
      fitIm = null;
      baselineRe = null;
      baselineIm = null;
      compareRe = null;
      compareIm = null;
      cubeVoxel = null;
      b0Status = null;
      return;
    }
    const [sx, sy, sz] = cubeIdx;
    cubeVoxel = { x: sx, y: sy, z: sz };

    // Every other series is read at the voxel that shows the same place, which
    // is the same index only when it shares the spectrum's grid.
    const idx = cubeIdx;
    const voxelOf = (cube: SpectraCube | null | undefined): [number, number, number] | null => {
      if (!cube) return null;
      const r = voxelInSeries(spectrumCube, idx, cube);
      if (r.note && !notes.includes(r.note)) notes.push(r.note);
      return r.ok ? r.index : null;
    };
    const fitAt = voxelOf(fitCube);
    const baselineAt = voxelOf(baselineCube);

    const cmpSel = compareOn ? comparePair : null;
    const cmpAt = cmpSel ? voxelOf(cmpSel.cube) : null;
    // Cross-grid calibration probe: the "other" grid's spectrum of the same
    // voxel. Full view -> the windowed spectrum (calibrates fit/baseline onto
    // the full scale); windowed view -> the full spectrum (calibrates the
    // compare overlay onto the windowed scale). Skipped entirely when the
    // windowed series is flagged mis-scaled (gridWarning): its ppm positions
    // are untrustworthy, so the [4.1, 1.8] ppm integral would be garbage and
    // the pre-calibration behaviour (scale 1) is the safe fallback.
    let calCube: SpectraCube | null = null;
    if (!gridWarning) {
      if (windowCube && windowCube !== spectrumCube && (fitCube || baselineCube)) {
        calCube = windowCube;
      } else if (spectrumCube === windowCube && fullCube && cmpSel) {
        calCube = fullCube;
      }
    }
    // The calibration compares one voxel on two grids, so it needs that voxel
    // on both; a looked-up neighbour would scale by another voxel's signal.
    if (calCube) {
      const r = voxelInSeries(spectrumCube, idx, calCube);
      if (!r.ok || r.note) {
        notes.push(
          `The ${calCube === windowCube ? "fit and baseline" : "compare trace"} ` +
            `${calCube === windowCube ? "are" : "is"} drawn without scale calibration: ` +
            `${calCube.name} is not on the grid of ${spectrumCube.name}.`,
        );
        calCube = null;
      }
    }
    voxelNotes = [...notes];

    try {
      const read = (cube: SpectraCube | null | undefined, at: [number, number, number] | null) =>
        cube && at ? getVoxel(cube, ...at) : Promise.resolve(null);
      const [spec, fit, base, cmp, cal] = await Promise.all([
        getVoxel(spectrumCube, sx, sy, sz),
        read(fitCube, fitAt),
        read(baselineCube, baselineAt),
        read(cmpSel?.cube, cmpAt),
        read(calCube, idx),
      ]);
      // A newer pick (or a variant change) superseded us — discard.
      if (myToken !== pickToken) return;
      const b0 = b0DisplayOn && fieldMap
        ? await b0Corrected(fieldMap, spectrumCube, idx, spec, cmpSel?.cube ?? null, cmp, notes)
        : null;
      if (myToken !== pickToken) return;
      voxelNotes = [...notes];
      b0Status = b0?.status ?? null;
      const specShown = b0?.spectrum ?? spec;
      const cmpShown = b0?.compare ?? cmp;
      const ax = ppmAxis(spectrumCube);
      ppm = ax;
      spectrumRe = specShown.real;
      spectrumIm = specShown.imag;
      // Cross-grid calibration. The windowed and full series hold the SAME
      // spectrum on two grids, so the ratio of their magnitude integrals over
      // the fit window is the scale factor between the grids (1.0 for a
      // well-behaved export; ~0.24 for the gpufit output, whose window grid
      // runs ~4.2× hotter than the full series). Full view: bring the
      // windowed-grid fit/baseline onto the full scale. Windowed view:
      // fit/baseline already share the displayed grid — instead bring the
      // full-grid compare overlay onto the windowed scale.
      fitGroupScale = 1;
      compareGridScale = 1;
      if (cal && calCube) {
        const disp = ppmWindowMagIntegral(specShown, spectrumCube, FIT_WINDOW_PPM);
        const other = ppmWindowMagIntegral(cal, calCube, FIT_WINDOW_PPM);
        if (disp > 0 && other > 0) {
          if (calCube === windowCube) {
            fitGroupScale = disp / other;
          } else {
            compareGridScale = disp / other;
          }
        }
      }
      // Resample overlays onto the spectrum's ppm axis (see note above): they
      // may carry a different SpectralWidth than the chosen spectrum series.
      const fitR = fit && fitCube ? resampleOntoPpm(fit, fitCube, ax) : null;
      const baseR =
        base && baselineCube ? resampleOntoPpm(base, baselineCube, ax) : null;
      fitRe = fitR?.real ?? null;
      fitIm = fitR?.imag ?? null;
      baselineRe = baseR?.real ?? null;
      baselineIm = baseR?.imag ?? null;

      // COMPARE overlay: resample the other spectrum onto this ppm axis and
      // store it UNSCALED. The display gain (peak-matched within the visible
      // ppm window) is applied reactively by compareScale, so narrowing the
      // view rescales the overlay without re-reading the cube.
      if (cmpShown && cmpSel) {
        const cmpR = resampleOntoPpm(cmpShown, cmpSel.cube, ax);
        compareRe = cmpR.real;
        compareIm = cmpR.imag;
        compareSeriesLabel = b0?.compare ? `${cmpSel.label}, B0 shifted` : cmpSel.label;
      } else {
        compareRe = null;
        compareIm = null;
      }
      // Auto-crop the x-axis to the SPECTRUM's own non-zero extent (magnitude,
      // so it's phase-independent). The full Spectra is non-zero across the
      // whole acquired range, so auto shows the full spectrum and only trims
      // exact-zero padding; a windowed/masked series would trim its zero tails.
      const probeMag = rotatedProjection(specShown.real, specShown.imag, "abs", 0);
      activePpmRange = computeActivePpmRange(ax, probeMag);
    } catch (e: unknown) {
      if (myToken !== pickToken) return;
      console.error("voxelSpectrum failed:", e);
    }
  }

  /** Every spectroscopy series of a scanner DICOM folder or a NIfTI bundle
   *  (schema Form A / Form B). A complex NIfTI cube (2H DMI) goes through
   *  loadDmi, which also yields a collapsed 3D base image; DICOM series go
   *  through loadSpectraCube. */
  async function loadSeriesCubes(
    g: ClassifiedStudy,
  ): Promise<Map<string, SpectraCube>> {
    const entries = [...g.spectra.entries()];
    // Part1's spectral maps inflate to hundreds of MB each, so they load one at a time.
    let specMapTurn: Promise<unknown> = Promise.resolve();
    const results = await Promise.all(
      entries.map(
        async ([sname, files]): Promise<[string, SpectraCube] | null> => {
          const first = files[0].file;
          try {
            // Part1's spectral maps: a real and an imaginary file with the ppm axis in the header.
            const real = files.find((cf) => cf.specmapPart === "real");
            if (real) {
              const imag = files.find((cf) => cf.specmapPart === "imag")?.file ?? null;
              const turn = specMapTurn.then(() => loadSpecMap(real.file, imag, sname, real.larmorHz ?? null));
              specMapTurn = turn.catch(() => undefined);
              return [sname, await turn];
            }
            if (first.name.endsWith(".nii") || first.name.endsWith(".nii.gz")) {
              let meta = await spectralMetaForSeries(g, sname);
              let source = first;

              // Prefer the NIfTI-MRS companion when the study ships one. It
              // carries the FID plus its own spectral axis, so the standard
              // transform gives the standard descending ppm axis and nothing
              // has to know how the producer oriented its spectrum.
              const mrs = g.niftiMrs.get(sname)?.[0]?.file;
              if (mrs) {
                const h = await readNiftiMrsHeader(mrs);
                if (h) {
                  source = mrs;
                  meta = {
                    ...meta,
                    spectralWidthHz: 1e9 / h.dwelltimeNs,
                    spectrometerFrequencyMhz: h.spectrometerFrequencyMhz,
                    isTimeDomain: true,
                    ppmIncreasesWithIndex: false,
                  };
                  console.info(`[spectra] ${sname}: using NIfTI-MRS companion`);
                }
              }
              const { cube, baseImage, baseName } = await loadDmi(source, meta, sname);
              synthBaseImage = { name: baseName, niftiFile: baseImage };
              return [sname, cube];
            }
            const cube = await loadSpectraCube(files.map((cf) => cf.file), sname);
            return [sname, cube];
          } catch (e: unknown) {
            console.warn(`spectra load failed for ${sname}:`, e);
            return null;
          }
        },
      ),
    );
    const loaded = new Map<string, SpectraCube>();
    for (const r of results) if (r) loaded.set(r[0], r[1]);
    return loaded;
  }

  /** A Part1 / LCModel folder (schema Form C) has one .coord per fitted voxel
   *  and no series files at all, so the curves are reassembled into the same
   *  Spectra / Fits / Baselines cubes the panel reads. Its grid comes from
   *  Parameters.mat; it ships no readable anatomical (MINC), hence the
   *  synthesized base image. */
  async function loadLcmodelCubes(
    g: ClassifiedStudy,
  ): Promise<Map<string, SpectraCube>> {
    const lc = await loadLcmodelStudy(
      g.lcmodelCoords.map((cf) => cf.file),
      g.lcmodelParams?.file ?? null,
    );
    synthBaseImage = { name: lc.baseName, niftiFile: lc.baseImage };
    lcmodelLoad = lc;
    console.info("[lcmodel] loaded", {
      files: lc.files,
      voxels: lc.voxels,
      geometry: lc.geometry,
    });
    for (const line of lc.notes) console.warn(`[lcmodel] ${line}`);
    for (const line of lc.skipped) console.warn(`[lcmodel] skipped ${line}`);
    return lc.cubes;
  }

  /** Manifest text for a list of ingest complaints: the first few in full and
   *  then a count, so a study with many does not crowd out the rest. */
  function summarise(lines: string[], max = 3): string {
    if (lines.length <= max) return lines.join("; ");
    return `${lines.slice(0, max).join("; ")}; +${lines.length - max} more`;
  }

  /** "13.75 × 13.75 × 24" from a voxel size, trimmed to two decimals. */
  function fmtMm(v: number[]): string {
    return v.map((x) => String(Math.round(x * 100) / 100)).join(" × ");
  }

  /** A map value for the crosshair readout. NaN is a voxel the pipeline marked
   *  undefined, e.g. an uncertainty it could not estimate. */
  function fmtMapValue(v: number | null): string {
    if (v === null) return "-";
    if (Number.isNaN(v)) return "undefined";
    return Math.abs(v) >= 1e5 || (v !== 0 && Math.abs(v) < 1e-3) ? v.toExponential(3) : String(Number(v.toPrecision(5)));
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
        if (emptyAnatomicals.has(k)) continue;
        if (k === name || k.endsWith("_" + name) || k.includes(name)) {
          return [k, v];
        }
      }
    }
    const first = [...g.anatomicals.entries()].find(([k]) => !emptyAnatomicals.has(k));
    return first ? [first[0], first[1]] : null;
  }

  /** The first base-image series, empty or not: the last resort. */
  function firstAnatomical(g: ClassifiedStudy): [string, ClassifiedFile[]] | null {
    const first = g.anatomicals.entries().next().value;
    return first ? [first[0], first[1]] : null;
  }

  /** The acquisition-grid images (PrescanImage*, PatrefImage, musical) that hold only
   *  zeros. They are on the MRSI grid and small; the anatomy proper is not read. */
  async function emptyGridAnatomicals(g: ClassifiedStudy): Promise<Set<string>> {
    const grid = /(^|_)(PrescanImage(_hom|_bet)?|PatrefImage|musical|prescan)$/;
    const names = [...g.anatomicals.entries()].filter(([k, v]) => grid.test(k) && v.length === 1);
    const empty = await Promise.all(names.map(([, v]) => isAllZeroNifti(v[0].file)));
    return new Set(names.filter((_, i) => empty[i]).map(([k]) => k));
  }

  /** Fallback base image when a study carries no dedicated anatomical: the first
   *  metabolite map series. A map is still a displayable image the user can
   *  scroll and click, so the viewer stays usable (picks map through the same
   *  grid / cube affine as always). */
  function firstBaseChoice(
    g: ClassifiedStudy,
  ): [string, ClassifiedFile[]] | null {
    const m = g.maps.entries().next().value;
    return m ? [m[0], m[1]] : null;
  }

  /** DMI spectral metadata from the study's JSON sidecar (reconstruct_dmi.jl's
   *  reco_deuterium.json, or result_summary-style keys), falling back to 2H
   *  defaults. NIfTI can't carry spectral width / Larmor frequency / reference,
   *  so the reconstruction writes them alongside. */
    async function readJson(f: File): Promise<unknown> {
    try {
      return JSON.parse(await f.text());
    } catch {
      return null;
    }
  }

  async function spectralMetaForSeries(
    g: ClassifiedStudy,
    seriesName: string,
  ): Promise<DmiSidecar> {
    const sidecar = g.gridSidecars.get(seriesName);
    return spectralMetaFrom(
      sidecar ? await readJson(sidecar.file) : null,
      g.metaJson ? await readJson(g.metaJson.file) : null,
      seriesName,
    );
  }

  /** Files of the anatomical that shares the spectra cubes' acquisition grid
   *  (the PatrefImage, or the MUSICAL low-res anatomical). Returns null if none
   *  is present, in which case the viewer falls back to the cube's own affine.
   *  NB: the PrescanImage shares the FOV but NOT the voxel grid, so it must not
   *  be used here. */
  function pickGridAnatomical(g: ClassifiedStudy): File[] | null {
    for (const name of ["PatrefImage", "musical", "Patref"]) {
      for (const [k, v] of g.anatomicals.entries()) {
        if (k.toLowerCase().includes(name.toLowerCase())) {
          return v.map((cf) => cf.file);
        }
      }
    }
    return null;
  }

  /** Short label for an anatomical series in the base-image dropdown: drop the
   *  sequence-name prefix, keeping the recognisable suffix (PrescanImage_hom,
   *  PatrefImage, musical, MPRAGE, …). Falls back to the full key. */
  function anatLabel(name: string): string {
    const known = [
      "PrescanImage_hom", "PrescanImage_bet", "PrescanImage",
      "PatrefImage", "musical", "MPRAGE", "mprage", "prescan",
    ];
    for (const kw of known) {
      const i = name.indexOf(kw);
      if (i >= 0) return name.slice(i);
    }
    return name;
  }

  /** Longest run of consecutive underscore-separated tokens that occurs (in
   *  the same order) in every input name. Returned as a list of tokens so we
   *  can match it positionally inside each name regardless of what comes
   *  before. Empty when the names have no common embedded token sequence.
   *
   *  This handles datasets where most maps are `<seq>_<metabolite>` but a
   *  few outliers prefix the sequence with `fft_MRSpectroscopy_` or similar:
   *  the longest run that is *embedded* in every name is the sequence name. */
  function longestCommonTokenRun(names: string[]): string[] {
    if (names.length < 2) return [];
    const tokenArrays = names.map((n) => n.split("_"));
    const first = tokenArrays[0];
    let bestStart = 0;
    let bestLen = 0;
    for (let i = 0; i < first.length; i++) {
      for (let len = first.length - i; len > bestLen; len--) {
        const ok = tokenArrays.every((tokens) => {
          if (tokens.length < len) return false;
          outer: for (let k = 0; k <= tokens.length - len; k++) {
            for (let m = 0; m < len; m++) {
              if (tokens[k + m] !== first[i + m]) continue outer;
            }
            return true;
          }
          return false;
        });
        if (ok) {
          bestStart = i;
          bestLen = len;
          break;
        }
      }
    }
    return first.slice(bestStart, bestStart + bestLen);
  }

  /** Drop everything up to (and including) the first occurrence of `run`
   *  inside `name`. No-op when the run is empty or absent. */
  function stripSequenceRun(name: string, run: string[]): string {
    if (run.length === 0) return name;
    const tokens = name.split("_");
    outer: for (let k = 0; k <= tokens.length - run.length; k++) {
      for (let m = 0; m < run.length; m++) {
        if (tokens[k + m] !== run[m]) continue outer;
      }
      return tokens.slice(k + run.length).join("_");
    }
    return name;
  }

  /** Maps visible in the picker for the currently-selected variant, with
   *  pretty short labels (sequence prefix stripped, variant suffix stripped,
   *  CRLB upper-cased). */
  const pickerEntries = $derived.by(() => {
    if (!studyGroup) return [] as { name: string; label: string }[];
    const all = [...studyGroup.maps.keys()];
    const v = activeVariant;
    const matchesVariant = (s: string) => isMeasuredMap(s) || variantIn(s) === v;
    const filtered = all.filter(matchesVariant);
    // Strip variant suffix first so the sequence-run search ignores it.
    const cleaned = filtered.map((n) =>
      stripVariant(stripDicomTwin(n)).replace(/^_+|_+$/g, ""),
    );
    const sequenceRun = longestCommonTokenRun(cleaned);
    return filtered
      .map((n, i) => {
        const base = cleaned[i];
        let label = stripSequenceRun(base, sequenceRun)
          .replace(/^_+|_+$/g, "")        // tidy leading / trailing underscores
          .replace(/_(\d{1,6})$/, "")     // drop trailing instance number
          .replace(/_crlb/i, "_CRLB")     // emphasise the uncertainty marker
          .replace(/_sd(?=_|$)/, "_SD")
          .replace(/_(phive|spreg)$/, (_, f: Fitter) => ` (${FITTER_LABELS[f]})`)
          .replace(/_lcmodel$/, " (LCModel)");
        if (!label) label = base;          // safety net
        if (n.endsWith(DICOM_TWIN)) label += DICOM_TWIN;
        return { name: n, label };
      })
      .sort((a, b) => a.label.localeCompare(b.label));
  });

  const pickerNames = $derived(pickerEntries.map((e) => e.name));
  const pickerLabels = $derived(new Map(pickerEntries.map((e) => [e.name, e.label])));

  /** Last short label the user actively chose. Lets us preserve the picker
   *  selection across suppression-variant switches when the same metabolite
   *  exists in both — e.g. "NAA" stays "NAA" when going WALRUS → L2. */
  let lastChosenLabel: string | null = null;

  $effect(() => {
    if (!selectedMapName) return;
    const lbl = pickerLabels.get(selectedMapName);
    if (lbl) lastChosenLabel = lbl;
  });

  $effect(() => {
    // When the available entries change (variant switch, or first load),
    // re-bind to the same label if possible; otherwise clear.
    const entries = pickerEntries;
    if (!lastChosenLabel) return;
    if (
      selectedMapName &&
      pickerLabels.get(selectedMapName) === lastChosenLabel
    ) return;
    const match = entryForLabel(entries, lastChosenLabel);
    selectedMapName = match ? match.name : null;
  });
</script>

<VersionBadge />

<main>
  <header>
    <div class="header-title-row">
      <h1>VoxelSpectrum Viewer</h1>
      {#if studies.length > 1}
        <div class="study-select-container">
          <label for="study-select">Active Study:</label>
          <select id="study-select" bind:value={selectedStudyIndex}>
            {#each studies as study, idx}
              <option value={idx}>{study.name}</option>
            {/each}
          </select>
        </div>
      {/if}
    </div>
    <p class="tagline">
      {#if DRAG_DROP_ENABLED}Drag or choose an MRSI study folder to begin.
      {:else}Choose an MRSI study folder to begin.{/if}
      Everything happens locally — no upload.
    </p>
  </header>

  <div class="intake-row">
    <div class="intake-left">
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <section
        class="dropzone"
        class:dragover={dragOver}
        ondragenter={onDragOver}
        ondragover={onDragOver}
        ondragleave={onDragLeave}
        ondrop={onDrop}
      >
        <div class="dropzone-main">
          <label class="file-btn">
            <input type="file" webkitdirectory multiple onchange={onPick} />
            <span>Choose a study folder…</span>
          </label>
          {#if studyGroup}
            <button
              type="button"
              class="file-btn add"
              onclick={() => addInput?.click()}
              title="Add another folder (DICOM and/or NIfTI) to the loaded study."
            >+ Add to study…</button>
            <input
              class="hidden-input"
              bind:this={addInput}
              type="file"
              webkitdirectory
              multiple
              onchange={onAddPick}
            />
          {/if}
        </div>
        {#if DRAG_DROP_ENABLED}
          <p class="hint">
            {#if studyGroup}
              Or drag a folder here — drop on the <b>left</b> to replace, the
              <b>right</b> to add.
            {:else}
              …or drag a study folder anywhere in this box.
            {/if}
          </p>
        {/if}
        {#if folderName}
          <p class="folder">📁 <code>{folderName}</code></p>
        {/if}
        {#if loading}<p class="info">Loading…</p>{/if}
        {#if addNote}<p class="info">✓ {addNote}</p>{/if}
        {#if error}<p class="err">⚠ {error}</p>{/if}
        {#if baseLoadError}<p class="err">⚠ {baseLoadError}</p>{/if}
        {#if mapLoadError}<p class="err">⚠ {mapLoadError}</p>{/if}
        {#if displayError}<p class="err">⚠ {displayError}</p>{/if}
        {#if frameError}<p class="warn">⚠ {frameError}</p>{/if}
        {#if mrsiFrameOn && framing}<p class="info">Aligning {anatomical?.name ?? "the base image"} with the MRSI grid...</p>{/if}
        {#if gridWarning}<p class="warn" role="alert">⚠ {gridWarning}</p>{/if}
        {#if pendingAdd}
          <div class="add-warn" role="alert">
            <p>⚠ This looks like a different acquisition.</p>
            <p class="reason">{pendingAdd.match.reason}</p>
            <div class="add-warn-actions">
              <button type="button" class="confirm" onclick={confirmPendingAdd}
                >Add anyway</button
              >
              <button type="button" onclick={cancelPendingAdd}>Cancel</button>
            </div>
          </div>
        {/if}

        {#if DRAG_DROP_ENABLED && dragOver}
          <div class="drop-overlay">
            {#if studyGroup}
              <div class="drop-half" class:active={dropSide === "replace"}>
                <span>↺ Replace study</span>
              </div>
              <div class="drop-half" class:active={dropSide === "add"}>
                <span>＋ Add to study</span>
              </div>
            {:else}
              <div class="drop-half active"><span>Drop to load study</span></div>
            {/if}
          </div>
        {/if}
      </section>
    </div>

    {#if studyGroup}
      <section class="manifest">
        <h2>Manifest</h2>
        <ul>
          <li>{studyGroup.anatomicals.size} anatomical series</li>
          <li>
            {studyGroup.maps.size} metabolite map series
          </li>
          <li>
            {#if lcmodelLoad}
              {spectraCubes.size} series from {lcmodelLoad.voxels} of {lcmodelLoad.files}
              LCModel voxel fits (<code>.coord</code>)
            {:else}
              {spectraCubes.size}/{studyGroup.spectra.size} spectroscopy cubes loaded
              {#if spectraCubes.size > 0}
                (active variant: <code>{VARIANT_LABELS[activeVariant]}</code>{#if fitters.length > 1},
                  fitter <code>{FITTER_LABELS[activeFitter]}</code>{/if})
              {/if}
            {/if}
          </li>
          {#if lcmodelLoad}
            <li>
              {lcmodelLoad.geometry.dims.join(" × ")} grid,
              {#if lcmodelLoad.geometry.voxelMm}
                {fmtMm(lcmodelLoad.geometry.voxelMm)} mm voxels
              {:else}
                <strong>voxel size unknown</strong> — index grid, not scanner space
              {/if}
              <span class="muted">(from {lcmodelLoad.geometry.source})</span>
            </li>
            {#if lcmodelLoad.skipped.length > 0}
              <li class="alert">
                {lcmodelLoad.skipped.length}
                <code>.coord</code> skipped: {summarise(lcmodelLoad.skipped)}
              </li>
            {/if}
            {#if lcmodelLoad.notes.length > 0}
              <li class="alert">{summarise(lcmodelLoad.notes)}</li>
            {/if}
          {/if}
          {#if lcmodelUnused > 0}
            <li class="alert">
              {lcmodelUnused} LCModel <code>.coord</code> not loaded: this folder also
              ships spectroscopy series, which are shown instead
            </li>
          {/if}
          {#if studyGroup.lcmodelTables.length > 0}
            <li class="muted">
              {studyGroup.lcmodelTables.length} LCModel <code>.table</code> (not read)
            </li>
          {/if}
          {#if studyGroup.lcmodelParams}
            <li class="muted">Parameters.mat present</li>
          {/if}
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
  </div>

  {#if studyGroup}
    <div class="controls">
      <div class="brain-controls">
        <label class="base-picker">
          Base
          <select bind:value={selectedAnatomicalName}>
            {#if synthBaseImage}
              <option value={null}>{synthBaseImage.name} (from the spectra)</option>
            {/if}
            {#each [...baseImageSeries.keys()] as name}
              <option value={name}>{anatLabel(name)}{emptyAnatomicals.has(name) ? " (empty)" : ""}</option>
            {/each}
          </select>
        </label>
        <button
          type="button"
          class="toggle-btn"
          class:active={smooth}
          aria-pressed={smooth}
          onclick={() => (smooth = !smooth)}
          title="Trilinear interpolation in NiiVue (off = crisp per-voxel blocks)"
        >SMOOTH</button>
        <button
          type="button"
          class="toggle-btn"
          class:active={showShortcuts}
          aria-pressed={showShortcuts}
          onclick={() => (showShortcuts = !showShortcuts)}
          title="Show / hide the NiiVue mouse + keyboard shortcuts"
        >KEYS</button>
        <button
          type="button"
          class="toggle-btn"
          class:active={mrsiFrameOn}
          aria-pressed={mrsiFrameOn}
          disabled={!mrsiGrid}
          onclick={() => (mrsiFrameOn = !mrsiFrameOn)}
          title={mrsiGrid
            ? "Cut the slices along the MRSI grid, so maps and spectra show unrotated: the base image is resampled onto the MRSI axes. Off: along the base image's own axes."
            : "No MRSI grid with geometry to align the slices with."}
        >MRSI FRAME</button>
        <div class="mode-group" role="group" aria-label="Brain view layout">
          <span class="lbl">View</span>
          {#each VIEW_MODES as [m, label, title]}
            <button
              type="button"
              class="toggle-btn"
              class:active={viewMode === m}
              aria-pressed={viewMode === m}
              onclick={() => (viewMode = m)}
              {title}
            >{label}</button>
          {/each}
        </div>
        <button
          type="button"
          class="toggle-btn"
          class:active={spectralOn}
          aria-pressed={spectralOn}
          disabled={!spectralOn && spectralUnavailable !== null}
          onclick={toggleSpectralView}
          title={spectralUnavailable ??
            "Show the spectra at one ppm on the image, in place of the map: click the spectrum, or use the slider and its arrow keys, to choose the point. Reads the whole cube when switched on."}
        >SPECTRAL POINT</button>
        <MapPicker
          names={pickerNames}
          displayNames={pickerLabels}
          bind:selected={selectedMapName}
          bind:opacity={overlayOpacity}
          overlayShown={shownOverlay !== null}
        />
        <ProvenancePanel record={provenance} />
        <label class="cmap-picker">
          Colormap
          <select
            value={mapColormap}
            disabled={shownOverlay === null}
            onchange={(e) => chooseColormap(e.currentTarget.value)}
          >
            {#each colormapChoices as cm}
              <option value={cm}>{cm}</option>
            {/each}
            {#if !showAllColormaps}
              <option value={MORE_COLORMAPS}>more...</option>
            {/if}
          </select>
        </label>
        {#if spectralOn}
          {#if spectralOverlay && spectralShownPpm !== null && lastPick}
            <span class="map-value" title="Value of the spectral-point image at the crosshair">
              {spectralShownPpm.toFixed(3)} ppm at crosshair:
              <code>{fmtMapValue(selectedMapValue(mapValue, spectralOverlay.name))}</code>
            </span>
          {/if}
        {:else if selectedMapName !== null && lastPick}
          <span class="map-value" title="Value of the selected map at the crosshair">
            {pickerLabels.get(selectedMapName) ?? "map"} at crosshair:
            <code>{fmtMapValue(selectedMapValue(mapValue, selectedMapName))}</code>
          </span>
        {/if}
        {#if spectralOn && spectralOverlay && spectralDataRange}
          <RangeSlider
            label="Window"
            min={spectralDataRange[0]}
            max={spectralDataRange[1]}
            step={(spectralDataRange[1] - spectralDataRange[0]) / 200}
            bind:lo={spectralWinLo}
            bind:hi={spectralWinHi}
            resetTitle="Reset to the automatic window of this point (robust 2-98 % range); each point starts from its own"
            onreset={() => {
              [spectralWinLo, spectralWinHi] = spectralAutoWindow ?? spectralDataRange!;
            }}
          />
        {:else if !spectralOn && selectedMapName !== null && activeMap && mapDataRange}
          <RangeSlider
            label="Window"
            min={mapDataRange[0]}
            max={mapDataRange[1]}
            step={(mapDataRange[1] - mapDataRange[0]) / 200}
            bind:lo={mapWinLo}
            bind:hi={mapWinHi}
            resetTitle="Reset to the automatic window (robust 2-98 % range)"
            onreset={() => {
              [mapWinLo, mapWinHi] = mapAutoWindow ?? mapDataRange!;
            }}
          />
        {/if}
        {#if spectralOn}
          <div class="spectral-row">
            {#if spectralVolume && spectralFrame !== null && spectralShownPpm !== null}
              {@const cube = spectralVolume.cube}
              {@const frames = spectralVolume.frames}
              <label class="spectral-slider" title="Spectral point shown on the image; arrow keys step one point">
                Point
                <input
                  type="range"
                  min="0"
                  max={frames[1] - frames[0] - 1}
                  step="1"
                  bind:this={spectralSlider}
                  value={frameToSlider(cube, frames, spectralFrame)}
                  oninput={(e) => (spectralPpm = frameToPpm(cube, sliderToFrame(cube, frames, Number(e.currentTarget.value))))}
                />
                <span class="value">{spectralShownPpm.toFixed(3)} ppm</span>
                <span class="muted">({cube.name}, point {spectralFrame + 1} of {cube.shape[3]})</span>
              </label>
            {/if}
            {#if spectralProgress !== null}
              <span class="info">Reading {displayedSpectrumCube?.name ?? "the spectra"}: {Math.round(spectralProgress * 100)} %</span>
            {:else if !spectralVolume && !spectralError}
              <span class="info">{spectralUnavailable ?? "Reading the spectra..."}</span>
            {/if}
            {#if spectralError}<span class="err">⚠ {spectralError}</span>{/if}
            {#if spectralCropNote}<span class="muted">{spectralCropNote}</span>{/if}
            {#if b0DisplayOn}
              <span class="muted">The image shows the spectra as stored, without the B0 correction (display).</span>
            {/if}
          </div>
        {/if}
      </div>

      <div class="spectrum-controls">
        <VariantPicker available={variants} bind:selected={activeVariant} />
        {#if fitters.length > 1}
          <VariantPicker
            label="Fitter"
            available={fitters}
            labels={FITTER_LABELS}
            bind:selected={activeFitter}
          />
        {/if}
        <div class="mode-group" role="group" aria-label="Spectrum display mode">
          <span class="lbl">Display</span>
          {#each (["abs", "real", "imag"] as const) as m}
            <button
              type="button"
              class="toggle-btn"
              class:active={displayMode === m}
              onclick={() => setDisplayMode(m)}
              title={m === "abs" ? "Absolute value |·| (magnitude)" : m === "real" ? "Re{· · e^iθ}" : "Im{·} (= Re at θ + π/2)"}
            >{m.toUpperCase()}</button>
          {/each}
        </div>
        <PhaseDial bind:angle={phaseRad} disabled={displayMode === "abs"} oninteraction={() => (stableAxis = true)} />
        <button
          type="button"
          class="toggle-btn"
          class:active={stableAxis}
          aria-pressed={stableAxis}
          onclick={() => {
            stableAxis = !stableAxis;
            yZoom = null;
          }}
          title="Fix y-axis to [-max(|·|), +max(|·|)] — phase-invariant, so the axis doesn't jump while rotating phase or hopping voxels."
        >STABLE-AXIS</button>
        <button
          type="button"
          class="toggle-btn"
          class:active={showLegend}
          aria-pressed={showLegend}
          onclick={() => (showLegend = !showLegend)}
          title="Show / hide the in-plot legend."
        >LEGEND</button>
        <button
          type="button"
          class="toggle-btn"
          class:active={showRefs}
          aria-pressed={showRefs}
          onclick={() => (showRefs = !showRefs)}
          title="Vertical reference lines at the fitted metabolite ppm positions (tNAA, GABA+, Glx, tCr, tCho, Tau, mIns)."
        >REFS</button>
        <button
          type="button"
          class="toggle-btn"
          class:active={showZeroLine}
          aria-pressed={showZeroLine}
          onclick={() => (showZeroLine = !showZeroLine)}
          title="Horizontal line at y = 0 — useful when stable-axis is on."
        >ZERO</button>
      </div>

      <div class="figure-row">
      <label class="num-input">
        ppm hi
        <input
          type="number"
          step="0.1"
          bind:value={ppmHiInput}
          placeholder="auto"
        />
      </label>
      <label class="num-input">
        ppm lo
        <input
          type="number"
          step="0.1"
          bind:value={ppmLoInput}
          placeholder="auto"
        />
      </label>
      <button
        type="button"
        class="toggle-btn"
        class:active={fitWindowOn}
        aria-pressed={fitWindowOn}
        onclick={() => (fitWindowOn = !fitWindowOn)}
        title={windowedAvailable
          ? "Restrict the view to the model fit window [4.1, 1.8] ppm and show the windowed spectrum series (masked to the model VOI)."
          : "Restrict the view to the model fit window [4.1, 1.8] ppm."}
      >FIT-WINDOW</button>
      <button
        type="button"
        class="toggle-btn"
        class:active={compareOn}
        aria-pressed={compareOn}
        disabled={!comparePair}
        onclick={() => (compareOn = !compareOn)}
        title={comparePair
          ? `Overlay the ${comparePair.label} full-range spectrum, gain-matched to the primary within the visible ppm window (the applied × factor shows in the legend).`
          : "No second full-range spectrum available to compare against."}
      >{compareButtonLabel}</button>
      <button
        type="button"
        class="toggle-btn"
        class:active={b0DisplayOn}
        aria-pressed={b0DisplayOn}
        disabled={!b0MapName || !b0Shiftable}
        onclick={() => {
          fieldMapError = null;
          b0DisplayOn = !b0DisplayOn;
        }}
        title={b0ToggleTitle}
      >B0 correction (display)</button>
      {#if cubesOnDisk.length > 0}
        <button
          type="button"
          class="toggle-btn"
          disabled={preloading}
          onclick={preloadSpectra}
          title="The spectra are read from their files at every voxel pick, which keeps memory low but is slow when the files sit on a network share. Load them into memory once instead."
        >{preloading ? "Loading spectra" : `Load spectra (${sizeLabel(onDiskBytes)})`}</button>
      {/if}
      <button
        type="button"
        class="toggle-btn"
        class:active={autoScaleOn}
        aria-pressed={autoScaleOn}
        disabled={!compareOn || !comparePair}
        onclick={() => (autoScaleOn = !autoScaleOn)}
        title="Show all traces at their true relative amplitudes on one common autoscaled axis (no display gain on the compare overlay). Off = the overlay is gain-matched to the primary within the visible window."
      >AUTO-SCALE</button>
      <button
        type="button"
        class="toggle-btn"
        class:active={showFigureSpecs}
        aria-pressed={showFigureSpecs}
        aria-expanded={showFigureSpecs}
        onclick={() => (showFigureSpecs = !showFigureSpecs)}
        title="Figure export settings: title, line width, font size, PNG scale, light theme."
      >FIGURE</button>
      {#if showFigureSpecs}
        <label class="title-input">
        Title
        <input
          type="text"
          bind:value={plotTitle}
          placeholder="(voxel coordinates)"
          maxlength="120"
        />
        </label>
        <label class="slider-input">
        Line ×
        <input type="range" min="0.5" max="3" step="0.25" bind:value={lineWidth} />
        <span class="value">{lineWidth.toFixed(2)}</span>
        </label>
        <label class="slider-input">
        Font
        <input type="range" min="8" max="20" step="1" bind:value={fontSize} />
        <span class="value">{fontSize}</span>
        </label>

        <label class="dpi-input">
        PNG ×
        <select bind:value={pngScale}>
          <option value={1}>1</option>
          <option value={2}>2</option>
          <option value={3}>3</option>
          <option value={4}>4</option>
        </select>
        </label>
        <button
          type="button"
          class="toggle-btn"
          class:active={lightTheme}
          aria-pressed={lightTheme}
          onclick={() => (lightTheme = !lightTheme)}
          title="Light theme for figure export — white background, dark labels, print-friendly palette."
        >LIGHT</button>
      {/if}
      </div>
    </div>
  {/if}

  <section class="layout">
    <div class="panel">
      <BrainView
        onLoadError={(message) => (displayError = message)}
        onLoaded={() => (displayError = null)}
        volume={shownBase}
        overlay={shownOverlay}
        overlayFrame={spectralOn && spectralVolume && spectralFrame !== null ? spectralFrame - spectralVolume.frames[0] : 0}
        {overlayOpacity}
        colormap={mapColormap}
        {smooth}
        {viewMode}
        onVoxelPick={handleVoxelPick}
        onColormaps={(names) => {
          availableColormaps = [...names].sort();
          mapColormap = resolveColormap(mapColormap, names);
        }}
        calMin={spectralOn ? (spectralDataRange ? spectralWinLo : null) : mapDataRange ? mapWinLo : null}
        calMax={spectralOn ? (spectralDataRange ? spectralWinHi : null) : mapDataRange ? mapWinHi : null}
        onOverlayValue={(value, map) => (mapValue = { map, value })}
        onOverlayRange={(lo, hi, robustLo, robustHi, name) => {
          if (name !== null && name === spectralOverlay?.name) {
            // Each spectral point starts from its own window: their ranges differ by orders of magnitude.
            spectralDataRange = [lo, hi];
            spectralAutoWindow = [robustLo, robustHi];
            spectralWinLo = robustLo;
            spectralWinHi = robustHi;
            return;
          }
          // An overlay on its way out says nothing about the map's window.
          if (name === null || name !== activeMap?.name) return;
          const keep = name === keepWindowOfMap;
          keepWindowOfMap = null;
          if (keep) return;
          mapDataRange = [lo, hi];
          mapAutoWindow = [robustLo, robustHi];
          mapWinLo = robustLo;
          mapWinHi = robustHi;
        }}
      />
      {#if showShortcuts}
        <div class="shortcuts" role="note">
          <div class="sc-head">
            <span>Shortcuts</span>
            <button type="button" class="sc-close" onclick={() => (showShortcuts = false)} aria-label="Close shortcuts">×</button>
          </div>
          <table>
            <tbody>
              <tr><th colspan="2">Mouse</th></tr>
              <tr><td>Scroll wheel</td><td>move through slices</td></tr>
              <tr><td>Left-click</td><td>set voxel (updates spectrum)</td></tr>
              <tr><td>Left-drag</td><td>move the crosshair</td></tr>
              <tr><td>Right-drag</td><td>brightness / contrast</td></tr>
              <tr><th colspan="2">Keyboard (hover the image first)</th></tr>
              <tr><td><kbd>H</kbd> / <kbd>L</kbd></td><td>crosshair left / right</td></tr>
              <tr><td><kbd>J</kbd> / <kbd>K</kbd></td><td>crosshair down / up</td></tr>
            </tbody>
          </table>
        </div>
      {/if}
    </div>
    <div class="spectrum-column">
      {#each voxelNotes as note}
        <p class="warn voxel-note" role="alert">⚠ {note}</p>
      {/each}
      {#if fieldMapError}
        <p class="warn voxel-note" role="alert">⚠ B0 correction (display) is off: {fieldMapError}</p>
      {/if}
      {#if b0DisplayOn && !fieldMap}
        <p class="voxel-note b0-status">B0 correction (display): reading {b0MapName}...</p>
      {:else if b0DisplayOn && b0Status}
        <p class="voxel-note b0-status">{b0Status}</p>
      {/if}
      <div class="panel">
        <Spectrum
          {ppm}
          traces={{
            spectrum: spectrumTrace ?? undefined,
            compare: compareTrace ?? undefined,
            fit: fitTrace ?? undefined,
            baseline: baselineTrace ?? undefined,
            residual: residualTrace ?? undefined,
          }}
          compareLabel={compareDisplayLabel}
          voxel={cubeVoxel}
          ppmRange={effectivePpmRange}
          onPpmSelect={handlePpmSelect}
          onYSelect={(r) => (yZoom = r)}
          markerPpm={spectralOn ? spectralShownPpm : null}
          onPpmClick={spectralOn && spectralVolume ? pickSpectralPpm : undefined}
          yRange={yZoom ?? stableYRange}
          theme={lightTheme ? "light" : "dark"}
          title={plotTitle}
          {showLegend}
          {showRefs}
          {showZeroLine}
          {lineWidth}
          {fontSize}
          bind:traceVis={traceVis}
          {pngScale}
        />
      </div>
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
  .tagline { color: #888; margin-top: 0; }
  /* Intake: chooser (+ add control) on the left, Manifest on the right. */
  .intake-row {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    gap: 1rem;
    margin: 1rem 0;
  }
  .intake-left {
    flex: 1 1 60%;
    min-width: 18rem;
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
  }
  @media (max-width: 900px) {
    .intake-left { flex-basis: 100%; }
  }
  .dropzone {
    position: relative;
    border: 1px dashed #444;
    border-radius: 8px;
    padding: 1rem;
  }
  .dropzone.dragover { border-color: #5a86c2; }
  .dropzone-main { display: flex; flex-wrap: wrap; gap: 0.6rem; align-items: center; }
  /* The actual <input type=file> stays hidden so it can never intercept a
     drop; the label / button is the visible affordance. */
  .file-btn input,
  .hidden-input { display: none; }
  .file-btn {
    display: inline-block;
    background: #243044;
    color: #dfe7f2;
    border: 1px solid #3a517a;
    border-radius: 5px;
    padding: 0.35rem 0.8rem;
    font: inherit;
    font-size: 0.85rem;
    cursor: pointer;
    user-select: none;
  }
  .file-btn:hover { border-color: #5a86c2; background: #2a3a55; }
  .file-btn.add {
    background: #1c1c1c;
    color: #ccc;
    border-color: #444;
  }
  .file-btn.add:hover { border-color: #666; background: #242424; }
  .hint { margin: 0.5rem 0 0; color: #777; font-size: 0.8rem; }
  .hint b { color: #9ab; font-weight: 600; }
  /* Drag overlay — only mounted while a drag hovers the box. Pointer-events off
     so the section keeps receiving dragover/drop. */
  .drop-overlay {
    position: absolute;
    inset: 0;
    display: flex;
    border-radius: 8px;
    overflow: hidden;
    pointer-events: none;
  }
  .drop-half {
    flex: 1 1 0;
    display: flex;
    align-items: center;
    justify-content: center;
    background: rgba(20, 26, 38, 0.82);
    color: #9fb0c8;
    font-weight: 600;
    font-size: 0.95rem;
    border: 2px dashed #2c3a52;
    transition: background 0.08s, color 0.08s, border-color 0.08s;
  }
  .drop-half + .drop-half { border-left: none; }
  .drop-half.active {
    background: rgba(46, 74, 122, 0.85);
    color: #fff;
    border-color: #5a86c2;
  }
  .add-warn {
    margin-top: 0.6rem;
    border: 1px solid #7a5a1f;
    background: #2a2310;
    border-radius: 6px;
    padding: 0.5rem 0.75rem;
    font-size: 0.85rem;
  }
  .add-warn p { margin: 0 0 0.35rem; }
  .add-warn .reason { color: #cba; font-size: 0.8rem; }
  .add-warn-actions { display: flex; gap: 0.5rem; }
  .add-warn-actions button {
    background: #222;
    color: #ddd;
    border: 1px solid #444;
    border-radius: 4px;
    padding: 0.2rem 0.7rem;
    font: inherit;
    font-size: 0.8rem;
    cursor: pointer;
  }
  .add-warn-actions button.confirm {
    background: #3a2f12;
    border-color: #8a6a2a;
    color: #f1d9a0;
  }
  .add-warn-actions button:hover { border-color: #777; }
  .folder { margin: 0.25rem 0; color: #ccc; }
  .info { color: #6bd; margin: 0.25rem 0; }
  .err { color: #f77; margin: 0.25rem 0; }
  .warn {
    color: #fc6;
    margin: 0.25rem 0;
    max-width: 60ch;
    line-height: 1.35;
  }
  .manifest {
    flex: 1 1 18rem;
    align-self: stretch;
    background: #1a1a1a;
    border-radius: 8px;
    padding: 0.75rem 1rem;
    font-size: 0.9rem;
  }
  .manifest h2 { margin: 0 0 0.5rem; font-size: 1rem; }
  .manifest ul { margin: 0; padding-left: 1.5rem; }
  .manifest .muted { color: #777; }
  .manifest .alert { color: #fc6; }
  /* Controls grid mirrors the brain | spectrum layout below, so each set
     sits visually above the panel it affects. Same breakpoint as .layout. */
  .controls {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 1rem;
    margin-bottom: 0.5rem;
  }
  .brain-controls,
  .spectrum-controls {
    display: flex;
    flex-wrap: wrap;
    gap: 0.75rem 0.75rem;
    align-items: center;
    background: #1a1a1a;
    border-radius: 6px;
    padding: 0.5rem 0.75rem;
    min-height: 2.75rem;
  }
  /* MapPicker styles itself as a row with its own background; flatten when
     nested. */
  .brain-controls :global(.map-picker) {
    margin: 0;
    background: transparent;
    padding: 0;
  }
  .base-picker,
  .map-value {
    color: #aaa;
    font-size: 0.85rem;
    white-space: nowrap;
  }
  .map-value code {
    color: #eee;
  }
  .cmap-picker {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    color: #aaa;
    font-size: 0.85rem;
  }
  .base-picker select,
  .cmap-picker select {
    background: #222;
    color: #eee;
    border: 1px solid #333;
    border-radius: 4px;
    padding: 0.25rem 0.5rem;
    font: inherit;
    max-width: 12rem;
    cursor: pointer;
  }
  .cmap-picker select:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
  /* Spectral-point view: the point slider and what the view holds, on a row of their own. */
  .spectral-row {
    flex-basis: 100%;
    display: flex;
    flex-wrap: wrap;
    gap: 0.25rem 0.75rem;
    align-items: center;
    font-size: 0.85rem;
    color: #aaa;
  }
  .spectral-row .info,
  .spectral-row .err {
    margin: 0;
  }
  .spectral-row .muted {
    color: #777;
    font-size: 0.78rem;
  }
  .spectral-slider {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    flex: 1 1 20rem;
  }
  .spectral-slider input[type="range"] {
    flex: 1 1 12rem;
    min-width: 8rem;
  }
  .spectral-slider .value {
    color: #ff4fd8;
    font-variant-numeric: tabular-nums;
    min-width: 5.5rem;
  }

  /* Unified pill-button styling — matches VariantPicker's segmented look. */
  .toggle-btn {
    background: #222;
    color: #bbb;
    border: 1px solid #333;
    padding: 0.25rem 0.6rem;
    border-radius: 4px;
    font: inherit;
    cursor: pointer;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    font-size: 0.72rem;
    line-height: 1.1;
    user-select: none;
  }
  .toggle-btn:hover { color: #fff; border-color: #555; }
  .toggle-btn.active {
    background: #335;
    color: #fff;
    border-color: #5a86c2;
  }
  .toggle-btn:focus-visible {
    outline: 1px solid #5a86c2;
    outline-offset: 1px;
  }
  .toggle-btn:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }
  .toggle-btn:disabled:hover { color: #bbb; border-color: #333; }

  .mode-group {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    color: #aaa;
    font-size: 0.85rem;
  }
  .mode-group .lbl { margin-right: 0.25rem; }

  /* Second row of spectrum controls — figure-export-specific options
     (title, ppm window, line/font sliders, trace visibility). Sits flush
     under .spectrum-controls so the brain-controls column doesn't stretch. */
  .figure-row {
    grid-column: 2;
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem 0.9rem;
    align-items: center;
    background: #1a1a1a;
    border-radius: 6px;
    padding: 0.4rem 0.75rem;
    margin-top: -0.25rem;
    margin-bottom: 0.5rem;
    color: #aaa;
    font-size: 0.78rem;
  }
  @media (max-width: 1100px) {
    .figure-row { grid-column: 1; }
  }
  .figure-row input[type="text"],
  .figure-row input[type="number"] {
    background: #222;
    color: #eee;
    border: 1px solid #333;
    border-radius: 4px;
    font: inherit;
    padding: 0.15rem 0.4rem;
  }
  .figure-row input[type="text"] { width: 14rem; }
  .figure-row input[type="number"] { width: 4.5rem; }
  .figure-row input[type="range"] { width: 5rem; vertical-align: middle; }
  .figure-row label {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
  }
  .figure-row .value {
    font-variant-numeric: tabular-nums;
    color: #ccc;
    min-width: 1.8rem;
    text-align: right;
  }

  .figure-row select {
    background: #222;
    color: #eee;
    border: 1px solid #333;
    border-radius: 4px;
    font: inherit;
    padding: 0.1rem 0.3rem;
  }

  .layout {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 1rem;
  }

  /* Stack everything vertically on narrow screens. Same breakpoint for
     controls + layout so they always line up. */
  @media (max-width: 1100px) {
    .controls,
    .layout {
      grid-template-columns: 1fr;
    }
  }
  .spectrum-column {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
    min-width: 0;
  }
  .voxel-note {
    max-width: none;
    margin: 0;
    font-size: 0.85rem;
  }
  .b0-status {
    color: #9fb0c8;
  }
  .panel {
    background: #1a1a1a;
    border-radius: 8px;
    /* fixed height so uPlot's auto-resize can't push the page to 16000px */
    height: 520px;
    overflow: hidden;
    position: relative;
  }

  .shortcuts {
    position: absolute;
    top: 0.6rem;
    right: 0.6rem;
    z-index: 5;
    background: rgba(20, 20, 24, 0.92);
    border: 1px solid #3a3a44;
    border-radius: 6px;
    padding: 0.5rem 0.6rem;
    font-size: 0.74rem;
    color: #cfcfd6;
    max-width: 17rem;
    box-shadow: 0 4px 16px rgba(0, 0, 0, 0.5);
  }
  .shortcuts .sc-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-weight: 600;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    font-size: 0.72rem;
    color: #fff;
    margin-bottom: 0.35rem;
  }
  .shortcuts .sc-close {
    background: none;
    border: none;
    color: #aaa;
    font-size: 1rem;
    line-height: 1;
    cursor: pointer;
    padding: 0 0.2rem;
  }
  .shortcuts .sc-close:hover { color: #fff; }
  .shortcuts table { border-collapse: collapse; width: 100%; }
  .shortcuts th {
    text-align: left;
    color: #8ab4f8;
    font-size: 0.68rem;
    padding: 0.3rem 0 0.1rem;
    font-weight: 600;
  }
  .shortcuts td { padding: 0.08rem 0.5rem 0.08rem 0; vertical-align: top; }
  .shortcuts td:first-child { white-space: nowrap; color: #fff; }
  .shortcuts kbd {
    background: #2a2a32;
    border: 1px solid #44444f;
    border-radius: 3px;
    padding: 0 0.3rem;
    font-family: inherit;
    font-size: 0.7rem;
  }
</style>
