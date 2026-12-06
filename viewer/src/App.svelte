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
  import { loadAnatomical, type AnatomicalVolume } from "./ingest/anatomical";
  import type { Vec3 } from "./ingest/affine";
  import { alignGrid, spectraCentre, type ImageGeometry } from "./ingest/halfVoxel";
  import {
    anatomicalLabel,
    emptyGridAnatomicals,
    firstAnatomical,
    firstMap,
    preferredAnatomical,
    spectraGridAnatomical,
  } from "./ingest/anatomicalNames";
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
    voxelOffsetsPpm,
    type FieldMap,
  } from "./ingest/b0Display";
  import { B0_REFERENCE, fieldMapFromB0Reference, signalImage } from "./ingest/b0Reference";
  import { buildBandMap, type PpmBand } from "./ingest/bandMap";
  import { loadDmi, readNiftiMrsHeader, type DmiSidecar } from "./ingest/dmi";
  import {
    drawnAffine,
    firstScalarVolume,
    parseNifti1Header,
    readNiftiBuffer,
    readNiftiHeadBuffer,
    spatialDims,
  } from "./ingest/nifti";
  import { mapAgreementWarning, sameMatrix } from "./ingest/gridAgreement";
  import { ResliceCancelled, resliceToMrsiFrame, unrotation, type Grid } from "./ingest/mrsiFrame";
  import { CLIPPED_MAP_FOLDER, loadSpecMap } from "./ingest/part1Layout";
  import { maskFromMap, maskMapName } from "./ingest/spectralMask";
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
    frameWindow,
    ppmToFrame,
    spectralVolumeBytes,
    SpectralVolumeCancelled,
    stepFrame,
    type SpectralComponent,
    type SpectralVolume,
  } from "./ingest/spectralVolume";
  import { activePpmRange as computeActivePpmRange, rotatedProjection } from "./ingest/spectralMath";
  import { studyWindowScale } from "./ingest/windowScale";
  import { spectralMetaFrom } from "./ingest/spectralMeta";
  import { chooseSpectralSource, loadLcmodelStudy, type LcmodelStudyLoad } from "./ingest/lcmodelStudy";
  import {
    buildProvenance,
    type DicomProvenanceFields,
    type ProvenanceRecord,
    type SeriesHistoryInput,
  } from "./ingest/provenance";
  import { readDicomProvenance } from "./ingest/provenanceDicom";
  import { pickedCubeVoxel, voxelInSeries } from "./ingest/seriesVoxel";
  import {
    entryForLabel,
    fitterOf,
    FITTER_LABELS,
    fullSpectrumKey,
    stripDicomTwin,
    variantOf,
    VARIANT_LABELS,
    type Fitter,
    type Variant,
  } from "./ingest/variants";
  import { EVERY_SOURCE, mapLabels, mapSources } from "./ui/mapSources";
  import type { PlotTrace } from "./ui/plotData";
  import { nextWindow } from "./ui/overlayWindow";
  import { autoMapWindow } from "./ui/mapWindow";
  import { gainOf, peakGains, shownPpmRange, symmetricYRange, type VoxelTrace } from "./ui/plotScale";
  import {
    defaultSelection,
    referenceSeries,
    selectionFor,
    spectrumCatalog,
    type SeriesItem,
  } from "./ui/spectrumSeries";
  import { onMount, untrack } from "svelte";
  import BrainView, { type PickedVoxel, type ViewMode } from "./ui/BrainView.svelte";
  import MapPicker from "./ui/MapPicker.svelte";
  import ProvenancePanel from "./ui/ProvenancePanel.svelte";
  import RangeSlider from "./ui/RangeSlider.svelte";
  import PhaseDial from "./ui/PhaseDial.svelte";
  import SeriesMenu from "./ui/SeriesMenu.svelte";
  import Spectrum from "./ui/Spectrum.svelte";
  import TimeCourse from "./ui/TimeCourse.svelte";
  import { peakMarkers } from "./ui/plotStyle";
  import { DEUTERIUM_PEAKS, fieldStrengthT, studyNucleus } from "./ingest/nucleus";
  import {
    atRepetition,
    filesOfRepetition,
    onRepetitions,
    repetitionFolder,
    splitRepetitions,
    studyRepetitions,
  } from "./ingest/repetitions";
  import { peakIntegrals } from "./ingest/timeCourse";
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
  const DRAG_DROP_ENABLED: boolean = typeof location !== "undefined" && location.protocol !== "file:";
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
  let pendingAdd = $state<{ files: ClassifiedFile[]; match: StudyMatch } | null>(null);
  const activeStudy = $derived(studies[selectedStudyIndex] ?? null);
  const studyGroup = $derived(activeStudy ? group(activeStudy.files) : null);
  /** The base picker's second group: every map is a displayable image too. */
  const baseMapNames = $derived(
    studyGroup ? [...studyGroup.maps.keys()].filter((k) => !studyGroup.anatomicals.has(k)) : [],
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
  /** The base image collapsed from the spectra, per repetition. */
  let synthBases = $state.raw<(AnatomicalVolume | undefined)[]>([]);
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
  const colormapChoices = $derived(showAllColormaps ? availableColormaps : favouriteColormaps(availableColormaps));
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
  /** Patient left on screen right, as the scanner shows it; off: neurological. */
  let radiological = $state(true);
  /** What the canvas shows: the three planes and the 3D render, or one of them. */
  let viewMode = $state<ViewMode>("multi");
  /** The View choices with their keys, as niivue-vscode offers them. */
  const VIEW_MODES: [ViewMode, string, string][] = [
    ["axial", "Axial", "1"],
    ["sagittal", "Sagittal", "2"],
    ["coronal", "Coronal", "3"],
    ["render", "Render", "4"],
    ["multi", "Multiplanar + Render", "5"],
    ["planes", "Multiplanar", "6"],
  ];
  /** The order V steps through: NiiVue's own, with the planes alone before the planes and render. */
  const VIEW_CYCLE: ViewMode[] = ["axial", "coronal", "sagittal", "planes", "multi", "render"];

  function onViewKey(e: KeyboardEvent): void {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    // Keys typed into a field are its own; a slider or checkbox takes neither digits nor V.
    const t = e.target;
    if (t instanceof HTMLInputElement && !["range", "checkbox", "radio", "button"].includes(t.type)) return;
    if (t instanceof HTMLElement && (t.isContentEditable || ["TEXTAREA", "SELECT"].includes(t.tagName))) return;
    const chosen = VIEW_MODES.find(([, , key]) => key === e.key);
    if (chosen) viewMode = chosen[0];
    else if (e.key.toUpperCase() === "V" && !e.repeat && !e.shiftKey) {
      viewMode = VIEW_CYCLE[(VIEW_CYCLE.indexOf(viewMode) + 1) % VIEW_CYCLE.length];
    } else if (e.key.toUpperCase() === "D" && !e.repeat && !e.shiftKey) {
      devMode = !devMode;
    } else if (e.key.toUpperCase() === "M" && !e.repeat && !e.shiftKey && mrsiGrid && devMode) {
      const modes = FRAME_MODES.map(([m]) => m).filter((m) => m !== "unrotated" || unrotated);
      frameMode = modes[(modes.indexOf(frameMode) + 1) % modes.length];
    } else if (e.key.toUpperCase() === "R" && !e.repeat && !e.shiftKey) {
      radiological = !radiological;
    } else if (e.key.toUpperCase() === "I" && !e.repeat && !e.shiftKey && spectralOn && devMode) {
      plotDrag = plotDrag === "band" ? "zoom" : "band";
    }
  }
  /** The axes the slices are cut along. "mrsi" reslices the base image onto
   *  the MRSI axes; "unrotated" also turns the whole scene so that the MRSI
   *  grid runs along the screen. */
  type FrameMode = "image" | "mrsi" | "unrotated";
  const FRAME_MODES: [FrameMode, string][] = [
    ["image", "Image axes"],
    ["mrsi", "MRSI axes"],
    ["unrotated", "MRSI unrotated"],
  ];
  let frameMode = $state<FrameMode>("mrsi");
  const mrsiFrameOn = $derived(frameMode !== "image");
  /** The base image on the MRSI axes, and the base and grid it was made for; null
   *  volume when the base runs along the MRSI axes already, or when it could not
   *  be resliced (then `error` says why). */
  let framedBase = $state<{ of: string; volume: AnatomicalVolume | null; error?: string } | null>(null);
  let framing = $state(false);
  let frameError = $state<string | null>(null);
  /** Grid of the map on screen, for a study without spectra. */
  let mapGrid = $state<Grid | null>(null);
  /** Developer mode shows the controls for checking a pipeline (frame, phase,
   *  axis, fit-window, peak matching, B0 display, band options, provenance). */
  let devMode = $state(false);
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
  /** Centre of the study's spectroscopy grid, which image DICOMs are checked
   *  against: null when it has none, undefined while the study loads. */
  let studyCentre = $state.raw<Vec3 | null | undefined>(undefined);
  /** Image series moved half a voxel onto the spectra grid, and those with no grid to check against. */
  let imageGeometry = $state<Record<ImageGeometry, string[]>>({ corrected: [], unconfirmed: [] });
  function noteGeometry(label: string, geometry: ImageGeometry | undefined): void {
    if (geometry && !imageGeometry[geometry].includes(label))
      imageGeometry[geometry] = [...imageGeometry[geometry], label];
  }
  let loading = $state(false);

  // Loaded spectra cubes, keyed by canonical array name (Spectra_walrus, …):
  // those of the repetition on screen.
  let spectraCubes = $state<Map<string, SpectraCube>>(new Map());
  /** The study's repetitions, in acquisition order: their `rep_<n>` or place
   *  in order; [null] for a static study. */
  let repKeys = $state.raw<(number | null)[]>([null]);
  /** Each series' cube of every repetition; undefined where it has none. */
  let seriesReps = $state.raw<Map<string, (SpectraCube | undefined)[]>>(new Map());
  /** Seconds since the first repetition, per repetition, when the files say. */
  let repTimes = $state.raw<(number | null)[]>([]);
  let repWarnings = $state.raw<string[]>([]);
  let repetition = $state(0);
  const repCount = $derived(repKeys.length);
  const synthBaseImage = $derived(synthBases[repetition] ?? synthBases.find((b) => b) ?? null);
  const nucleus = $derived(studyNucleus(spectraCubes.values()));
  /** Field strength in T from the spectra's Larmor frequency; null before they load. */
  const studyFieldT = $derived.by(() => {
    const cube = spectraCubes.values().next().value;
    return cube ? fieldStrengthT(cube.spectrometerFrequencyMhz, nucleus) : null;
  });
  /** True when the spectra record no chemical-shift reference (2H of the scanner reconstruction). */
  const assumedReference = $derived([...spectraCubes.values()].some((c) => c.assumedReference));
  /** "Repetition 3/8 · 13:54" for the slider. */
  const repLabel = $derived.by(() => {
    const t = repTimes[repetition];
    const at = t == null ? "" : ` · ${Math.floor(t / 60)}:${String(Math.round(t % 60)).padStart(2, "0")}`;
    return `Repetition ${repetition + 1}/${repCount}${at}`;
  });
  /** The 2H peak integrals of the picked voxel in every repetition. */
  let timeCourse = $state.raw<{ label: string; values: number[][] } | null>(null);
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
  /** The source of the maps the map side offers: a map folder, or a suppression and fitter. */
  let activeMapSource = $state<string | null>(null);
  /** Value under the crosshair of the map on screen; null before a pick. */
  let mapValue = $state<MapReading | null>(null);
  /** What produced the Spectra series of the plotted suppression; null until known. */
  let provenance = $state<ProvenanceRecord | null>(null);
  /** Model fit window in ppm [hi, lo] — the pipeline's default fit range
   *  [1.8, 4.1]. */
  const FIT_WINDOW_PPM: [number, number] = [4.1, 1.8];
  /** FIT-WINDOW: restrict the plotted ppm range to the model fit window. */
  let fitWindowOn = $state(true);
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
  /** The B0Reference cubes of an ICE export, one per repetition. */
  let b0References = $state.raw<(SpectraCube | undefined)[]>([]);
  /** What the option did at the current voxel, shown above the plot. */
  let b0Status = $state<string | null>(null);
  // Last pick is kept so that a change of the checked series re-reads the
  // spectra at the same voxel.
  let lastPick = $state<PickedVoxel | null>(null);

  /** The map side's sources that show a spectrum series at one ppm, as it is
   *  and within the fit mask. */
  const SPECTRA_SOURCE = "spectra";
  const SPECTRA_MASKED_SOURCE = "spectra-masked";
  const isSpectraSource = (key: string | null) => key === SPECTRA_SOURCE || key === SPECTRA_MASKED_SOURCE;
  /** The fit mask of the masked spectral image, for one mask map, cube and cube geometry. */
  let spectralMask = $state.raw<{ of: string; affine: Float64Array; mask: Uint8Array; inside: number } | null>(null);
  /** The series the map side shows at one ppm when its source is the spectra. */
  let spectralCubeName = $state<string | null>(null);
  /** The ppm the view shows, on a point of the cube's axis; kept across series. */
  let spectralPpm = $state<number | null>(null);
  /** The cube read as frames, and the overlay NiiVue loads from it. */
  let spectralVolume = $state<SpectralVolume | null>(null);
  let spectralOverlay = $state<{ name: string; label: string; niftiFile: File } | null>(null);
  /** The band [hi, lo] ppm whose area the image shows in place of one point, or null. */
  let spectralBand = $state<PpmBand | null>(null);
  /** Take the straight line through the band's ends off its area. */
  let bandBaseline = $state(false);
  /** Show log10 of the area: sources outside the brain can be a hundred times the brain's level. */
  let bandLog = $state(false);
  /** What a plain drag on the plot does: zoom, or choose the band (Shift-drag does the other). */
  let plotDrag = $state<"zoom" | "band">("zoom");
  /** The band image on screen, as read, and what it says about B0 and the axis. */
  let bandShown = $state<{ band: PpmBand; log: boolean; note: string | null } | null>(null);
  let bandHiInput = $state<number | null>(null);
  let bandLoInput = $state<number | null>(null);
  /** Fraction of the cube read so far, while it is read. */
  let spectralProgress = $state<number | null>(null);
  let spectralError = $state<string | null>(null);
  /** Intensity window of the spectral overlay, kept apart from the map's. */
  let spectralDataRange = $state<[number, number] | null>(null);
  let spectralAutoWindow: [number, number] | null = null;
  let spectralWinLo = $state(0);
  let spectralWinHi = $state(1);
  /** Each new spectral point or band starts from its own robust window; off keeps the window. */
  let spectralAutoScale = $state(true);
  /** The map whose window is left as it was when the map view returns. */
  let keepWindowOfMap: string | null = null;

  // Spectrum-panel data.
  let ppm = $state<Float32Array | null>(null);
  /** The checked series at the picked voxel, complex and on the plot's ppm
   *  axis; the plotted lines are derived from these through the display mode
   *  and phase, so turning the dial re-renders without re-reading the cubes. A
   *  residual holds its input here and its fit in `fitRe` / `fitIm`.
   *  `calibration` puts a fitter's window, fit, baseline and residual onto the
   *  amplitude scale of its suppression's full spectrum, one factor per study
   *  and fitter (studyWindowScale): a fitter may write its window on its own
   *  numeric scale (SpatialRegu's normalised FFT divides by sqrt(N)). */
  let voxelTraces = $state<VoxelTrace[]>([]);
  /** The series checked for the plot, by catalog key. */
  let checkedSeries = $state<Set<string>>(new Set());
  /** The last selection, kept for the next study where its series exist. */
  let rememberedSeries: Set<string> | null = null;
  /** MATCH PEAKS: scale each spectrum, and the fitter series of its
   *  suppression with it, so it peaks with the main one within the visible
   *  ppm range. Off: true amplitudes. */
  let matchPeaksOn = $state(false);
  /** ppm range [hi, lo] cropped to the model-fit window, or null for default. */
  let activePpmRange = $state<[number, number] | null>(null);
  /** Display mode for complex spectra. "real" = Re{·e^(iθ)}, "imag" = Im{·},
   *  "abs" = |·| (phase irrelevant). */
  let displayMode = $state<"real" | "imag" | "abs">("real");
  /** Zero-order phase, radians, [0, 2π). Only affects "real" mode (and is
   *  the dial that produces Real ↔ Imag at θ=0 ↔ π/2). */
  let phaseRad = $state(0);
  /** Stable y-axis mode. When true, the plot's y-range is fixed to
   *  [-max(|·|), +max(|·|)] computed from the complex traces within the
   *  visible ppm range — phase-invariant, so rotating the dial doesn't move
   *  the axis. When false, the axis autoscales with 10% padding. Defaults on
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
  let showRefs = $state(true);
  let showZeroLine = $state(true);
  /** Plot title (free text — embedded in SVG/PDF/PNG export and rendered
   *  above the plot). Empty string suppresses the title. */
  let plotTitle = $state("");
  /** Manual ppm window. When both numbers are finite, this overrides the
   *  auto-cropped activePpmRange. Lets the user pin the same x-axis across
   *  multiple voxel figures. */
  let ppmHiInput = $state<number | null>(null);
  let ppmLoInput = $state<number | null>(null);
  let lineWidth = $state(1.0); // multiplier on the base widths
  let fontSize = $state(11); // px — affects axis labels + legend
  /** Multiplier on canvas dimensions when exporting PNG. 1 = current viewport
   *  resolution; 2-4 makes slide- and paper-suitable bitmaps. */
  let pngScale = $state(2);

  /** Effective ppm window: the manual hi/lo numbers, else the FIT-WINDOW
   *  toggle, else the auto-cropped non-zero extent. */
  const effectivePpmRange = $derived(
    shownPpmRange(ppmHiInput, ppmLoInput, fitWindowOn && nucleus === "1H" ? FIT_WINDOW_PPM : null, activePpmRange),
  );

  /** The series the study offers the plot, with their labels, colours and line styles. */
  const catalog = $derived(spectrumCatalog(spectraCubes.keys(), FITTER_LABELS));

  const matchGains = $derived(
    matchPeaksOn && ppm ? peakGains(ppm, voxelTraces, effectivePpmRange) : new Map<string, number>(),
  );
  const matchGainOf = (t: VoxelTrace) => gainOf(matchGains, t.item, catalog);

  function toggleSeries(key: string): void {
    const next = new Set(checkedSeries);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    checkedSeries = next;
    rememberedSeries = next;
  }

  /** The study's starting selection; the main spectrum alone when its windowed series are mis-scaled. */
  function startingSeries(offered: SeriesItem[], remembered: Set<string> | null): Set<string> {
    const main = offered.find((s) => s.kind === "spectrum");
    return gridWarning && main
      ? new Set([main.key])
      : remembered
        ? selectionFor(offered, remembered)
        : defaultSelection(offered);
  }

  function resetSeries(): void {
    checkedSeries = startingSeries(catalog, null);
    rememberedSeries = null;
  }

  /** MATCH PEAKS needs two spectra or fitted windows to match. */
  const matchable = $derived(
    catalog.filter((s) => checkedSeries.has(s.key) && (s.kind === "spectrum" || s.kind === "window")).length > 1,
  );

  function fmtGain(k: number): string {
    return k >= 100 || k < 0.01 ? k.toExponential(1) : k.toPrecision(2);
  }

  /** The plotted lines, in catalog order: projected, calibrated and matched. */
  const plotTraces = $derived.by((): PlotTrace[] => {
    const mainKey = catalog.find((s) => s.kind === "spectrum")?.key;
    return voxelTraces.map((t) => {
      const gain = matchGainOf(t);
      const k = t.calibration * gain;
      const data = rotatedProjection(t.re, t.im, displayMode, phaseRad)!;
      if (t.fitRe && t.fitIm) {
        const fit = rotatedProjection(t.fitRe, t.fitIm, displayMode, phaseRad)!;
        for (let i = 0; i < data.length; i++) data[i] -= fit[i];
      }
      if (k !== 1 && Number.isFinite(k)) for (let i = 0; i < data.length; i++) data[i] *= k;
      return {
        key: t.item.key,
        label: gain !== 1 && Number.isFinite(gain) ? `${t.item.label} ×${fmtGain(gain)}` : t.item.label,
        data,
        colour: t.item.colour,
        dash: t.item.dash,
        width: t.item.width,
        layer: t.item.kind === "spectrum" ? (t.item.key === mainKey ? 1 : 0) : 2,
      };
    });
  });

  /** Y-range for STABLE-AXIS; null lets the plot autoscale. */
  const stableYRange = $derived(
    stableAxis && ppm ? symmetricYRange(ppm, voxelTraces, matchGainOf, effectivePpmRange) : null,
  );

  const mapCache = new Map<string, MetaboliteMap>();

  // Per-voxel spectrum cache. Each entry is the FFT'd output for one
  // (cube, x, y, z) — small (T floats = 4 KB), so the LRU can hold many.
  // Keeps the crosshair smooth when the user re-visits nearby voxels.
  const VOXEL_CACHE_MAX = 256;
  const voxelCache = new Map<string, { real: Float32Array; imag: Float32Array }>();
  /** A number per cube object: the repetitions of a series share its name. */
  const cubeIds = new WeakMap<SpectraCube, number>();
  let lastCubeId = 0;
  function cubeId(c: SpectraCube): number {
    let id = cubeIds.get(c);
    if (id === undefined) cubeIds.set(c, (id = ++lastCubeId));
    return id;
  }
  /** Monotonic counter so older async voxel reads can be discarded if the
   *  user picked a newer voxel in the meantime. */
  let pickToken = 0;

  async function getVoxel(
    cube: SpectraCube,
    x: number,
    y: number,
    z: number,
  ): Promise<{ real: Float32Array; imag: Float32Array }> {
    const key = `${cubeId(cube)}|${x}|${y}|${z}`;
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

  /** Each fitted window's scale factor, by window and full cube. Keyed by the
   *  cubes themselves, so a pick still running for a study left behind cannot
   *  file its factor under the next study's series names. */
  const windowScales = new WeakMap<SpectraCube, Map<SpectraCube, Promise<number | null>>>();

  function windowScaleOf(full: SpectraCube, window: SpectraCube): Promise<number | null> {
    let byFull = windowScales.get(window);
    if (!byFull) windowScales.set(window, (byFull = new Map()));
    let hit = byFull.get(full);
    if (!hit) {
      // Read past the voxel cache, which the sample would flush.
      hit = studyWindowScale(full, window, voxelSpectrum).catch((e: unknown) => {
        console.warn(`[spectra] scale of ${window.name} failed:`, e);
        return null;
      });
      byFull.set(full, hit);
    }
    return hit;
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
    // A pick still reading the previous study must not fill the panel.
    pickToken++;
    ppm = null;
    voxelTraces = [];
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
      if (files.length > 0 && ignored.length === files.length && zeroByte > files.length * 0.5) {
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
      const list: string[] = await (await fetch("/__debug_fs?dir=" + encodeURIComponent(dir))).json();
      // Parent of the selected folder, so webkitRelativePath starts with the
      // folder name — exactly what <input webkitdirectory> produces.
      const norm = dir.replace(/[\\/]+$/, "");
      const parent = norm.replace(/[\\/][^\\/]*$/, "");
      const files: File[] = [];
      for (const abs of list) {
        const buf = await (await fetch("/__debug_fs?file=" + encodeURIComponent(abs))).arrayBuffer();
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
      error = "debug_load failed: " + (e instanceof Error ? e.message : String(e));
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
    studies = studies.map((s, i) => (i === selectedStudyIndex ? { ...s, files: [...s.files, ...incoming] } : s));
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
    if (e.clientX < r.left || e.clientX >= r.right || e.clientY < r.top || e.clientY >= r.bottom) {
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
    fitWindowOn = true;

    // Reset study-specific display states
    selectedMapName = null;
    activeMapSource = null;
    activeMap = null;
    lastPick = null;
    pickToken++;
    mapValue = null;
    ppm = null;
    voxelTraces = [];
    cubeVoxel = null;
    voxelNotes = [];
    b0DisplayOn = false;
    fieldMap = null;
    fieldMapError = null;
    b0References = [];
    b0Status = null;
    spectralCubeName = null;
    spectralMask = null;
    spectralPpm = null;
    spectralBand = null;
    yZoom = null;
    gridGeom = null;
    studyCentre = undefined;
    imageGeometry = { corrected: [], unconfirmed: [] };
    displayError = null;
    emptyAnatomicals = new Set();
    synthBases = [];
    lcmodelLoad = null;
    lcmodelUnused = 0;
    seriesReps = new Map();
    repKeys = [null];
    repTimes = [];
    repWarnings = [];
    repetition = 0;
    timeCourse = null;
    mapCache.clear();
    voxelCache.clear();

    // A study opened while this one loads cancels it.
    let cancelled = false;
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
        let { reps, keys, times, warnings, bases } = await loadSeriesCubes(studyGroup);
        if (cancelled) return;
        b0References = reps.get(B0_REFERENCE) ?? [];
        reps.delete(B0_REFERENCE);
        const coords = studyGroup.lcmodelCoords.length;
        if (chooseSpectralSource(reps.size, coords) === "lcmodel") {
          const lc = await loadLcmodelCubes(studyGroup);
          if (cancelled) return;
          reps = new Map([...lc.cubes].map(([k, c]) => [k, [c]]));
          keys = [null];
          bases = [lc.base];
          lcmodelLoad = lc.lcmodel;
        } else if (coords > 0) {
          lcmodelUnused = coords;
        }
        const loaded = atRepetition(reps, 0);
        if (!bases.some((b) => b) && studyGroup.anatomicals.size === 0 && studyGroup.maps.size === 0) {
          const source = b0References.find((c) => c) ?? loaded.get("Spectra");
          const file = source ? await signalImage(source, () => cancelled).catch(() => null) : null;
          if (cancelled) return;
          if (source && file) bases = [{ name: `${source.name}_signal`, niftiFile: file }];
        }
        seriesReps = reps;
        repKeys = keys;
        repTimes = times;
        repWarnings = warnings;
        synthBases = bases;
        spectraCubes = loaded;
        // MATCH PEAKS is a 1H control; a 2H study does not offer it.
        if (studyNucleus(loaded.values()) === "2H") matchPeaksOn = false;
        studyCentre = spectraCentre(loaded.values());
        const warning = await checkSpectralGrids(loaded).catch(() => null);
        if (cancelled) return;
        gridWarning = warning;
        if (gridWarning) console.warn(`[spectra] ${gridWarning}`);
        // Mis-scaled windowed series start hidden: the full spectrum alone.
        checkedSeries = startingSeries(spectrumCatalog(loaded.keys(), FITTER_LABELS), rememberedSeries);

        // Build the spectra-grid geometry from the PatrefImage companion (it
        // shares the cubes' voxels). This is what we map picks through, and it
        // is independent of the chosen base image.
        const gridSeries = spectraGridAnatomical(studyGroup);
        const grid = gridSeries ? await loadGridGeometry(gridSeries[1].map((cf) => cf.file)).catch(() => null) : null;
        if (cancelled) return;
        const aligned = grid && alignGrid(grid, studyCentre);
        gridGeom = aligned?.grid ?? null;
        if (gridSeries) noteGeometry(anatomicalLabel(gridSeries[0]), aligned?.geometry);

        // Choose a base image: a dedicated anatomical (PatrefImage / Prescan…)
        // if present, otherwise fall back to a metabolite map so a study with no
        // anatomical series is still viewable. The separate effect below loads
        // whatever we select (and reloads on base-picker change).
        const empty = await emptyGridAnatomicals(studyGroup);
        if (cancelled) return;
        emptyAnatomicals = empty;
        const base =
          preferredAnatomical(studyGroup, emptyAnatomicals) ?? firstMap(studyGroup) ?? firstAnatomical(studyGroup);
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
        if (!cancelled) error = e instanceof Error ? e.message : String(e);
      } finally {
        if (!cancelled) {
          if (studyCentre === undefined) studyCentre = null;
          loading = false;
        }
      }
    })();
    return () => {
      cancelled = true;
    };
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
    const centre = studyCentre;
    if (centre === undefined) return;
    let cancelled = false;
    // An offline run has one base image per rep_<n> folder; the reload key names the repetition.
    const all = files.map((cf) => cf.file);
    const perRep = new Set(all.map(repetitionFolder)).size > 1;
    const shown = perRep ? filesOfRepetition(all, repKeys[repetition] ?? null) : all;
    const loadName = perRep ? `${name} #${repetitionFolder(shown[0])}` : name;
    // A map goes through the map loader, which masks undefined uncertainty values.
    const loaded: Promise<AnatomicalVolume> = studyGroup.anatomicals.has(name)
      ? loadAnatomical(shown, loadName, centre)
      : loadMap(shown, name, centre)
          .then((m) => ({ name: loadName, niftiFile: m.niftiFile, geometry: m.geometry }))
          .catch(() => loadAnatomical(shown, loadName, centre)); // a header the masking cannot read
    loaded
      .then((a) => {
        if (cancelled) return;
        anatomical = a;
        noteGeometry(anatomicalLabel(name), a.geometry);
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
    const centre = studyCentre;
    if (centre === undefined) return;
    let cancelled = false;
    loadMap(
      cls.map((cf) => cf.file),
      name,
      centre,
      shortLabel,
    )
      .then((m) => {
        // Another study can hold a map of the same name.
        if (studyGroup !== study) return;
        mapCache.set(name, m);
        noteGeometry(m.label, m.geometry);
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

  // Re-read the spectra at the same voxel when the checked series or the B0
  // correction change.
  $effect(() => {
    checkedSeries;
    b0DisplayOn;
    fieldMap;
    if (lastPick) updateSpectrumPanel(lastPick);
  });

  /** The study's B0 map series (B0map_Hz), which the display correction needs. */
  const b0MapName = $derived(studyGroup ? ([...studyGroup.maps.keys()].find(isB0MapName) ?? null) : null);
  /** Without a B0 map, the series the field is calculated from. */
  const b0Reference = $derived(b0MapName ? null : (b0References[repetition] ?? null));
  /** Where the display correction takes the field from. */
  const b0Source = $derived(b0MapName ?? b0Reference?.name ?? null);

  // The field calculated from B0Reference belongs to one repetition, and needs
  // the pick grid, which loads after the spectra.
  $effect(() => {
    const ref = b0Reference;
    if (!b0DisplayOn || fieldMap || !ref || loading) return;
    let cancelled = false;
    fieldMapFromB0Reference(ref, spectraCubes.get("Spectra"), gridGeom, () => cancelled)
      .then((map) => {
        if (!cancelled) fieldMap = map;
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        fieldMapError = `${ref.name} gives no field: ${e instanceof Error ? e.message : String(e)}`;
        b0DisplayOn = false;
      });
    return () => {
      cancelled = true;
    };
  });

  // Read the B0 map the first time the correction is switched on. A map that
  // cannot be read switches the option off again and says why.
  $effect(() => {
    const name = b0MapName;
    if (!b0DisplayOn || fieldMap || !name || !studyGroup || studyCentre === undefined) return;
    const files = studyGroup.maps.get(name);
    if (!files) return;
    let cancelled = false;
    (mapCache.get(name)
      ? Promise.resolve(mapCache.get(name)!)
      : loadMap(
          files.map((cf) => cf.file),
          name,
          studyCentre,
        )
    )
      .then(async (m) => {
        if (!cancelled) noteGeometry(m.label, m.geometry);
        return fieldMapFromNifti(await readNiftiBuffer(m.niftiFile), name);
      })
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
    !b0Source
      ? "No B0 map (B0map_Hz) and no B0Reference in this study, so there is no field to correct the spectra with."
      : b0Unshiftable
        ? b0Unshiftable
        : b0Unrecorded
          ? "Nothing records whether the spectrum shown is B0-corrected already, so the correction is not offered."
          : !b0Shiftable
            ? "Nothing on screen to correct: the spectrum shown is B0-corrected already, or is a fit-window slice. " +
              "Check the raw spectra (no suppression) to correct them for display."
            : fieldMapError
              ? fieldMapError
              : "Shift each spectrum that is not B0-corrected yet (the scanner's raw Spectra) by its voxel's value in " +
                `${b0MapName ?? `the B0 calculated from ${b0Reference?.name}, also outside the brain`}, ` +
                "as the pipeline corrects its FIDs: exact, by frequency modulation of the FID. " +
                "Display only; series the pipeline already corrected are left as they are.",
  );

  // FIT-WINDOW starts on for every study, unless checkSpectralGrids found its
  // fitted series mis-scaled; a manual toggle sticks until the next study.
  $effect(() => {
    fitWindowOn = !gridWarning;
  });

  // A spectra DICOM header read costs a few MB, and the panel asks again
  // whenever the map or the checked series change.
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

  /** Provenance of a variant's Spectra series, from its NIfTI-MRS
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
    // Only names of this variant and fitter describe what is shown.
    const ours = (key: string) => {
      const n = stripDicomTwin(key);
      return variantOf(n) === v && (!f || (fitterOf(n) ?? f) === f);
    };
    // A map keeps ImageComments as the pipeline set it; on a spectra series
    // the scanner reconstruction writes its own string there.
    const mapDicom = firstDicomFile(g.maps, [...g.maps.keys()].filter(ours));
    const mrs = seriesName ? g.niftiMrs.get(seriesName)?.[0]?.file : undefined;
    const shownFile = (name: string) => g.spectra.get(name)?.[0]?.file ?? g.maps.get(name)?.[0]?.file ?? null;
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
    const ref = referenceSeries(catalog, checkedSeries);
    if (!g || spectraCubes.size === 0 || !ref) {
      provenance = null;
      return;
    }
    const on = catalog.filter((s) => checkedSeries.has(s.key));
    // The fitter named in the record: that of the first checked fitter series,
    // when the study has more than one.
    const fitters = new Set(catalog.map((s) => s.fitter).filter((f) => f !== null));
    const f = fitters.size > 1 ? (on.find((s) => s.fitter !== null)?.fitter ?? null) : null;
    // The series on display, in the order the panel lists them.
    const shown: { role: string; name: string }[] = [];
    const add = (role: string, name: string | null | undefined) => {
      if (name && !shown.some((s) => s.name === name)) shown.push({ role, name });
    };
    add("map", selectedMapName);
    const ROLE = { fit: "fit", baseline: "baseline", window: "windowed spectrum", spectrum: "spectrum" } as const;
    for (const kind of ["fit", "baseline", "window", "spectrum"] as const) {
      for (const s of on) if (s.kind === kind) add(ROLE[kind], s.cube);
    }
    let stale = false;
    studyProvenance(g, ref.variant, f, shown)
      .then((rec) => {
        if (!stale) provenance = rec;
      })
      .catch((e: unknown) => console.warn("[provenance] failed:", e));
    return () => {
      stale = true;
    };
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

  /** The cube the plot's ppm axis and the pick are taken from: that of the
   *  first checked spectrum, else of the first checked fitter series. */
  const referenceCube = $derived.by((): SpectraCube | null => {
    const ref = referenceSeries(catalog, checkedSeries);
    return (ref && spectraCubes.get(ref.cube)) ?? null;
  });

  /** The full spectra the display B0 correction would shift: the checked
   *  spectra and the full spectrum a checked residual is taken from. */
  const b0Targets = $derived.by((): SpectraCube[] => {
    const keys = new Set<string>();
    for (const s of catalog) {
      if (!checkedSeries.has(s.key)) continue;
      if (s.kind === "spectrum") keys.add(s.cube);
      else if (s.kind === "residual" && s.input && catalog.some((c) => c.kind === "spectrum" && c.key === s.input)) {
        keys.add(s.input);
      }
    }
    return [...keys].map((k) => spectraCubes.get(k)).filter((c): c is SpectraCube => c !== undefined);
  });

  // Keeps b0Shiftable (declared with the other B0 state) in step with the screen.
  $effect(() => {
    const targets = b0Targets;
    let alive = true;
    const reasons = targets.map(unshiftableReason);
    void Promise.all(targets.map(async (c, i) => (reasons[i] ? undefined : (await b0DecisionOf(c)).corrected))).then(
      (found) => {
        if (!alive) return;
        b0Shiftable = found.some((c) => c === false);
        b0Unrecorded = !b0Shiftable && found.some((c) => c === null);
        // A slice of the fit window is expected; any other refusal is worth naming.
        b0Unshiftable = b0Shiftable ? null : (reasons.find((r, i) => r && !isWindowSlice(targets[i])) ?? null);
        if (!b0Shiftable) b0DisplayOn = false;
      },
    );
    return () => {
      alive = false;
    };
  });

  /** Largest frame volume the spectral-point view holds. NiiVue keeps its own
   *  copy of the file's data, so the page holds about twice this. */
  const SPECTRAL_VOLUME_BUDGET = 512 * 1024 ** 2;

  /** The series the map side can show at one ppm: those with geometry to
   *  place them on the image and more than one spectral point. */
  const spectralChoices = $derived(
    catalog.filter((s) => {
      const c = spectraCubes.get(s.cube);
      return s.kind !== "residual" && !!c && c.shape[3] > 1 && cubeToWorldAffine(c, gridGeom) !== null;
    }),
  );

  /** The series the spectral-point image shows, while the map side's source is the spectra. */
  const spectralCube = $derived.by((): SpectraCube | null => {
    if (!isSpectraSource(shownMapSource) || !spectralCubeName) return null;
    return spectralChoices.some((s) => s.cube === spectralCubeName)
      ? (spectraCubes.get(spectralCubeName) ?? null)
      : null;
  });

  /** Spectral-point view: the canvas shows a series at one ppm in place of the map. */
  const spectralOn = $derived(spectralCube !== null);

  /** Voxel -> world geometry the spectral overlay is placed with: the one picks map through. */
  const spectralAffine = $derived(spectralCube ? cubeToWorldAffine(spectralCube, gridGeom) : null);

  /** The fitted map the masked spectral image takes its mask from: an amplitude
   *  map of the first source that has one, outside the clipped LCModel maps,
   *  whose zeros mark outliers rather than the voxels left unfitted. */
  const spectralMaskMap = $derived.by((): { name: string; label: string } | null => {
    if (!studyGroup) return null;
    const names = [...studyGroup.maps.keys()];
    const of = mapSourceInfo.sourceOf;
    const fitted = names.filter((n) => of.get(n) !== EVERY_SOURCE);
    const sources = mapSourceInfo.sources
      .filter(
        (src) => src.key !== `folder:${CLIPPED_MAP_FOLDER}` && !src.key.endsWith("lcmodel_clip") && src.key !== "other",
      )
      .map((src) => ({ key: src.key, names: names.filter((n) => of.get(n) === src.key) }));
    // Labelled as the map picker labels each source.
    const labels = new Map(
      sources.flatMap((src) => mapLabels(src.names, [fitted, src.names]).map((e) => [e.name, e.label])),
    );
    const name = maskMapName(sources, (n) => labels.get(n) ?? n);
    if (!name) return null;
    const source = mapSourceInfo.sources.find((src) => src.key === of.get(name));
    return { name, label: `${labels.get(name) ?? name}${source ? ` (${source.label})` : ""}` };
  });

  const spectralMaskKey = $derived(
    spectralCube && spectralMaskMap ? `${spectralMaskMap.name}|${spectralCube.name}` : null,
  );

  // Read the mask when the masked image is asked for, once per mask map and cube.
  $effect(() => {
    const key = spectralMaskKey;
    const cube = spectralCube;
    const affine = spectralAffine;
    const m = spectralMaskMap;
    const g = studyGroup;
    if (shownMapSource !== SPECTRA_MASKED_SOURCE || !key || !cube || !affine || !m || !g || studyCentre === undefined)
      return;
    const done = untrack(() => spectralMask);
    if (done?.of === key && done.affine === affine) return;
    const files = g.maps.get(m.name);
    if (!files) return;
    let cancelled = false;
    const cached = mapCache.get(m.name);
    (cached
      ? Promise.resolve(cached)
      : loadMap(
          files.map((cf) => cf.file),
          m.name,
          studyCentre,
        )
    )
      .then(async (map) => {
        if (!cancelled) noteGeometry(map.label, map.geometry);
        const scalar = fieldMapFromNifti(await readNiftiBuffer(map.niftiFile), m.name);
        return maskFromMap(scalar, affine, [cube.shape[0], cube.shape[1], cube.shape[2]]);
      })
      .then((r) => {
        if (cancelled) return;
        if (r.inside === 0) {
          spectralError = `${m.label} covers none of the voxels of ${cube.name}, so it gives no mask.`;
          return;
        }
        spectralMask = { of: key, affine, ...r };
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        spectralError = `The mask could not be read from ${m.label}: ${e instanceof Error ? e.message : String(e)}`;
      });
    return () => {
      cancelled = true;
    };
  });

  /** The spectral index the view shows, within the frames read. */
  const spectralFrame = $derived.by(() => {
    const v = spectralVolume;
    if (!v || spectralPpm === null) return null;
    return Math.min(v.frames[1] - 1, Math.max(v.frames[0], ppmToFrame(v.cube, spectralPpm)));
  });
  const spectralShownPpm = $derived(
    spectralVolume && spectralFrame !== null ? frameToPpm(spectralVolume.cube, spectralFrame) : null,
  );

  /** The image on top of the base image: the spectral frames while the source is the spectra. */
  const shownOverlay = $derived.by(() => (isSpectraSource(shownMapSource) ? spectralOverlay : activeMap));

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

  function chooseMapSource(key: string): void {
    activeMapSource = key;
    // The plotted spectrum first, else the first series offered.
    if (isSpectraSource(key) && !spectralChoices.some((s) => s.cube === spectralCubeName)) {
      const ref = referenceCube?.name;
      spectralCubeName = spectralChoices.find((s) => s.cube === ref)?.cube ?? spectralChoices[0]?.cube ?? null;
    }
  }

  // Outside developer mode its controls are hidden, so each is put back to its
  // default and nothing hidden changes what is shown.
  function resetDevControls(): void {
    frameMode = "mrsi";
    setDisplayMode("abs");
    phaseRad = 0;
    showZeroLine = true;
    fitWindowOn = !gridWarning;
    matchPeaksOn = false;
    fieldMapError = null;
    b0DisplayOn = false;
    bandBaseline = false;
    bandLog = false;
    spectralAutoScale = true;
    plotDrag = "zoom";
  }
  let devWasOn: boolean | null = null;
  $effect(() => {
    const on = devMode;
    if (!on && devWasOn !== false) untrack(resetDevControls);
    devWasOn = on;
  });

  // When the spectral-point view starts, the map's window is kept for its
  // return, and the image starts as magnitude; the plot shows the same, and
  // REAL / IMAG switch both.
  let spectralWasOn = false;
  $effect(() => {
    const on = spectralOn;
    if (on && !spectralWasOn) {
      untrack(() => {
        keepWindowOfMap = activeMap && mapDataRange ? activeMap.name : null;
        spectralError = null;
        setDisplayMode("abs");
      });
    }
    spectralWasOn = on;
  });

  /** Show the frame nearest to `ppm`. */
  function pickSpectralPpm(at: number): void {
    const cube = spectralVolume?.cube ?? spectralCube;
    if (!cube) return;
    spectralPpm = frameToPpm(cube, ppmToFrame(cube, at));
    spectralBand = null;
  }

  /** Take the ppm typed into the readout; an entry that is not a number puts the shown one back. */
  function commitPpmInput(input: HTMLInputElement): void {
    const at = parseFloat(input.value.replace(",", "."));
    if (Number.isFinite(at)) pickSpectralPpm(at);
    if (spectralShownPpm !== null) input.value = spectralShownPpm.toFixed(3);
  }

  /** Arrow up / down in the readout step one point to higher / lower ppm. */
  function stepPpmInput(e: KeyboardEvent): void {
    const input = e.currentTarget as HTMLInputElement;
    if (e.key === "Enter") {
      commitPpmInput(input);
      return;
    }
    if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
    const cube = spectralVolume?.cube;
    if (!cube || spectralFrame === null) return;
    e.preventDefault();
    const T = cube.shape[3];
    const up = e.key === "ArrowUp";
    const next = [spectralFrame - 1, spectralFrame + 1].find(
      (f) => f >= 0 && f < T && frameToPpm(cube, f) > frameToPpm(cube, spectralFrame) === up,
    );
    if (next !== undefined) pickSpectralPpm(frameToPpm(cube, next));
  }

  // The band fields follow the band, however it was chosen.
  $effect(() => {
    const b = spectralBand;
    bandHiInput = b ? Math.round(b[0] * 100) / 100 : null;
    bandLoInput = b ? Math.round(b[1] * 100) / 100 : null;
  });

  /** Take the band from its fields; two empty fields go back to one point. */
  function applyBandInputs(): void {
    const hi = bandHiInput;
    const lo = bandLoInput;
    if (typeof hi === "number" && typeof lo === "number" && Number.isFinite(hi) && Number.isFinite(lo) && hi !== lo) {
      spectralBand = [Math.max(hi, lo), Math.min(hi, lo)];
    } else if (hi == null && lo == null) spectralBand = null;
  }

  function stepSpectralPpm(side: "left" | "right"): void {
    const v = spectralVolume;
    if (v && spectralFrame !== null) spectralPpm = frameToPpm(v.cube, stepFrame(v.cube, v.frames, spectralFrame, side));
  }

  let spectralRead = 0;

  // Read the cube when the view is switched on, and again when the series or the
  // component it shows changes. Shortly delayed, so turning the phase dial reads
  // once it rests. Switching off drops the volume; NiiVue frees its copy when the
  // map replaces it.
  $effect(() => {
    const cube = spectralCube;
    const affine = spectralAffine;
    const component = displayMode;
    const phase = component === "abs" ? 0 : phaseRad;
    // Null while the mask of the masked image is still read.
    const mask =
      shownMapSource !== SPECTRA_MASKED_SOURCE
        ? undefined
        : spectralMask && spectralMask.of === spectralMaskKey && spectralMask.affine === affine
          ? spectralMask.mask
          : null;
    const band = spectralBand;
    const baseline = bandBaseline;
    const log = bandLog;
    // The band follows B0 per voxel while the display correction is on.
    const field = band && b0DisplayOn ? fieldMap : null;
    const read = ++spectralRead;
    if (!spectralOn || !cube || !affine || mask === null) {
      spectralVolume = null;
      spectralOverlay = null;
      spectralProgress = null;
      spectralDataRange = null;
      bandShown = null;
      return;
    }
    const timer = setTimeout(
      () =>
        void (band
          ? readBandMap(read, cube, affine, component, phase, mask, { band, baseline, log, field })
          : readSpectralVolume(read, cube, affine, component, phase, mask)),
      150,
    );
    return () => clearTimeout(timer);
  });

  async function readSpectralVolume(
    read: number,
    cube: SpectraCube,
    affine: Float64Array,
    component: SpectralComponent,
    phase: number,
    mask: Uint8Array | undefined,
  ): Promise<void> {
    const T = cube.shape[3];
    let at = spectralPpm;
    if (at === null) {
      const t = voxelTraces.find((v) => v.item.kind !== "residual" && v.item.cube === cube.name);
      const mag = t ? rotatedProjection(t.re, t.im, "abs", 0) : null;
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
        mask,
      });
      if (read !== spectralRead) return;
      spectralVolume = vol;
      bandShown = null;
      const what = component === "abs" ? "magnitude" : `real, ${Math.round((phase * 180) / Math.PI)} deg`;
      spectralOverlay = {
        name: `spectral:${read}`,
        label: `${cube.name} (${what}${mask ? ", masked" : ""})`,
        niftiFile: vol.file,
      };
    } catch (e: unknown) {
      if (e instanceof SpectralVolumeCancelled || read !== spectralRead) return;
      spectralError = `Reading ${cube.name} for the spectral-point view failed: ${e instanceof Error ? e.message : String(e)}`;
    } finally {
      if (read === spectralRead) spectralProgress = null;
    }
  }

  async function readBandMap(
    read: number,
    cube: SpectraCube,
    affine: Float64Array,
    component: SpectralComponent,
    phase: number,
    mask: Uint8Array | undefined,
    opts: { band: PpmBand; baseline: boolean; log: boolean; field: FieldMap | null },
  ): Promise<void> {
    spectralError = null;
    spectralProgress = 0;
    try {
      const notes: string[] = [];
      let offsetPpm: Float32Array | undefined;
      if (opts.field) {
        const { corrected } = await b0DecisionOf(cube);
        if (read !== spectralRead) return;
        const offsets = corrected === false ? voxelOffsetsPpm(cube, gridGeom, opts.field) : null;
        if (corrected !== false) {
          notes.push(
            corrected
              ? `${cube.name} is B0-corrected already, so the band stays where it is.`
              : `Whether ${cube.name} is B0-corrected is not recorded, so the band stays where it is.`,
          );
        } else if (!offsets) {
          notes.push(`${cube.name} has no geometry to place ${opts.field.name} with, so the band stays where it is.`);
        } else {
          offsetPpm = offsets.offset;
          notes.push(`The band follows ${opts.field.name} per voxel.`);
          if (offsets.missing > 0) {
            notes.push(`${offsets.missing} voxels without a value there keep the band where it is.`);
          }
        }
      }
      const map = await buildBandMap(cube, {
        affine,
        band: opts.band,
        component,
        phase,
        baseline: opts.baseline,
        offsetPpm,
        log: opts.log,
        mask,
        onProgress: (f) => {
          if (read === spectralRead) spectralProgress = f;
        },
        cancelled: () => read !== spectralRead,
      });
      if (read !== spectralRead) return;
      if (map.offAxis > 0) notes.push(`${map.offAxis} voxels whose band lies off the spectral axis read empty.`);
      spectralVolume = null;
      bandShown = { band: opts.band, log: opts.log, note: notes.length ? notes.join(" ") : null };
      const what = component === "abs" ? "magnitude" : `real, ${Math.round((phase * 180) / Math.PI)} deg`;
      const extras = [what, opts.baseline ? "baseline removed" : "", opts.log ? "log10" : "", mask ? "masked" : ""];
      spectralOverlay = {
        name: `spectral:${read}`,
        label: `${cube.name} ${fmtBand(opts.band)} area (${extras.filter(Boolean).join(", ")})`,
        niftiFile: map.file,
      };
    } catch (e: unknown) {
      if (e instanceof SpectralVolumeCancelled || read !== spectralRead) return;
      spectralError = `Reading ${cube.name} for the band image failed: ${e instanceof Error ? e.message : String(e)}`;
    } finally {
      if (read === spectralRead) spectralProgress = null;
    }
  }

  const fmtBand = ([hi, lo]: PpmBand) => `${hi.toFixed(2)} to ${lo.toFixed(2)} ppm`;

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
      `Choose (none) and the series again to hold the range the plot shows then.`
    );
  });

  /** The MRSI grid the image is cut along: the spectra's, or for a study of
   *  maps alone the grid of the map on screen. */
  const mrsiGrid = $derived.by((): Grid | null => {
    const c = referenceCube ?? spectraCubes.get(catalog[0]?.cube ?? "");
    const affine = c ? cubeToWorldAffine(c, gridGeom) : null;
    if (c && affine) return { affine, dims: [c.shape[0], c.shape[1], c.shape[2]] };
    return spectraCubes.size === 0 ? mapGrid : null;
  });

  /** The metabolite map on screen: the overlay, else a map serving as the base image. */
  const mapOnScreen = $derived.by((): { label: string; niftiFile: File } | null => {
    if (!isSpectraSource(shownMapSource) && activeMap) return activeMap;
    const base = selectedAnatomicalName;
    if (!base || !anatomical || studyGroup?.anatomicals.has(base) || !studyGroup?.maps.has(base)) return null;
    // A repetition's image is named "<series> #<folder>".
    if (anatomical.name !== base && !anatomical.name.startsWith(`${base} #`)) return null;
    return { label: anatomicalLabel(base), niftiFile: anatomical.niftiFile };
  });

  // The map on screen should sit where the spectra are picked; warn when it plainly does not.
  let mapAgreement = $state<string | null>(null);
  $effect(() => {
    const m = mapOnScreen;
    const grid = spectraCubes.size > 0 ? mrsiGrid : null;
    const spectraName = (referenceCube ?? spectraCubes.get(catalog[0]?.cube ?? ""))?.name ?? "the spectra";
    mapAgreement = null;
    if (!m || !grid) return;
    let cancelled = false;
    (async () => {
      const head = await readNiftiHeadBuffer(m.niftiFile);
      const mg = { affine: drawnAffine(head), dims: spatialDims(parseNifti1Header(head)) };
      // Values only for a map on another matrix, whose coverage is then counted.
      const data = sameMatrix(grid.dims, mg.dims)
        ? null
        : firstScalarVolume(await readNiftiBuffer(m.niftiFile), m.label).data;
      return mapAgreementWarning(spectraName, grid, m.label, mg, data);
    })()
      .then((w) => {
        if (!cancelled) mapAgreement = w;
      })
      .catch((e: unknown) => console.warn(`[geometry] ${m.label} not checked against the spectra:`, e));
    return () => {
      cancelled = true;
    };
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
        if (!cancelled) mapGrid = { affine: h.affine, dims: spatialDims(h) };
      })
      .catch(() => {
        if (!cancelled) mapGrid = null;
      });
    return () => {
      cancelled = true;
    };
  });

  const frameKey = (base: AnatomicalVolume, grid: Grid) =>
    `${base.name}|${repCount > 1}|${grid.dims.join("x")}|${Array.from(grid.affine, (v) => v.toFixed(4)).join(",")}`;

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
    // The volumes of a 4D base image are its repetitions in a dynamic study.
    resliceToMrsiFrame(base.niftiFile, grid, base.name, () => wantedFrame === key, repCount > 1)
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

  /** World to screen in the "unrotated" frame: the MRSI grid straightened. */
  const unrotated = $derived(mrsiGrid ? unrotation(mrsiGrid) : null);
  const displayTransform = $derived(frameMode === "unrotated" ? unrotated : null);

  /** The base image on screen: resliced onto the MRSI axes once that is ready. */
  const shownBase = $derived.by((): AnatomicalVolume | null => {
    const base = anatomical;
    const grid = mrsiGrid;
    if (!mrsiFrameOn || !base || !grid) return base;
    const f = framedBase;
    return f && f.of === frameKey(base, grid) && f.volume ? f.volume : base;
  });

  /** Spectra read voxel by voxel from their files (scanner DICOMs); slow over a network share. */
  const cubesOnDisk = $derived(
    [...new Set([...seriesReps.values()].flat())].filter(
      (c) => c !== undefined && !c.file.name.endsWith(".f32"),
    ) as SpectraCube[],
  );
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
      const toMemory = async (c: SpectraCube): Promise<SpectraCube> =>
        c.file.name.endsWith(".f32")
          ? c
          : {
              ...c,
              file: await inMemory(c.file),
              files: c.files ? await Promise.all(c.files.map(inMemory)) : undefined,
            };
      // A series without repetitions holds one cube at every repetition.
      const done = new Map<SpectraCube, Promise<SpectraCube>>();
      const once = (c: SpectraCube) => done.get(c) ?? done.set(c, toMemory(c)).get(c)!;
      const next = new Map<string, (SpectraCube | undefined)[]>();
      for (const [key, reps] of seriesReps) next.set(key, await Promise.all(reps.map((c) => c && once(c))));
      seriesReps = next;
      spectraCubes = atRepetition(next, repetition);
      voxelCache.clear();
    } catch (e: unknown) {
      error = `Loading the spectra into memory failed: ${e instanceof Error ? e.message : String(e)}`;
    } finally {
      preloading = false;
    }
  }

  /**
   * The display B0 correction at one voxel: each target spectrum shifted by
   * the voxel's B0 map value where its series is not corrected yet (null where
   * it is left as it is), a status line for what was done, and a warning in
   * `notes` for every series that should have been shifted but could not be.
   */
  async function b0Corrected(
    map: FieldMap,
    refCube: SpectraCube,
    index: [number, number, number],
    targets: [SpectraCube, Complex][],
    notes: string[],
  ): Promise<{ shifted: (Complex | null)[]; status: string | null }> {
    const decisions = await Promise.all(targets.map(([c]) => b0DecisionOf(c)));
    const at = fieldAtMm(map, voxelCentreMm(refCube, gridGeom, index));
    const out: (Complex | null)[] = targets.map(() => null);
    const shifted: SpectraCube[] = [];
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
      shifted.push(c);
      byName ||= d.basis === "name";
    });
    const parts: string[] = [];
    if (shifted.length > 0 && at.ok) {
      const ppmShift = b0ShiftPpm(at.hz, shifted[0]);
      const signed = (x: number, digits: number) => `${x >= 0 ? "+" : "-"}${Math.abs(x).toFixed(digits)}`;
      parts.push(
        `${shifted.map((c) => c.name).join(" and ")} shifted by ${signed(ppmShift, 3)} ppm ` +
          `(${map.name} ${signed(at.hz, 1)} Hz at voxel (${at.index.join(", ")}))`,
      );
      if (byName) parts.push("no B0 step recorded, so taken as uncorrected by name");
    }
    if (kept.length > 0) parts.push(`${kept.join(" and ")} already B0-corrected`);
    return {
      shifted: out,
      status: parts.length > 0 ? `B0 correction (display): ${parts.join("; ")}.` : null,
    };
  }

  function clearSpectrumPanel(): void {
    ppm = null;
    voxelTraces = [];
    b0Status = null;
    timeCourse = null;
  }

  // The repetition on screen shows its cubes, and the pick is read from them.
  $effect(() => {
    const k = repetition;
    untrack(() => {
      if (!b0MapName) {
        fieldMap = null;
        fieldMapError = null;
        if (b0DisplayOn && !b0References[k]) {
          fieldMapError = "this repetition has no B0Reference.";
          b0DisplayOn = false;
        }
      }
      const next = atRepetition(seriesReps, k);
      if (next.size === spectraCubes.size && [...next].every(([n, c]) => spectraCubes.get(n) === c)) return;
      spectraCubes = next;
      if (lastPick) void updateSpectrumPanel(lastPick);
    });
  });

  async function updateSpectrumPanel(picked: PickedVoxel): Promise<void> {
    const myToken = ++pickToken;
    const cat = catalog;
    const on = cat.filter((s) => checkedSeries.has(s.key));
    const ref = referenceSeries(cat, checkedSeries);
    const refCube = ref ? spectraCubes.get(ref.cube) : undefined;
    if (!ref || !refCube) {
      clearSpectrumPanel();
      voxelNotes = [];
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
    const { index: cubeIdx, notes } = pickedCubeVoxel(gridGeom, refCube, picked);
    voxelNotes = notes;
    if (!cubeIdx) {
      clearSpectrumPanel();
      cubeVoxel = null;
      return;
    }
    const [sx, sy, sz] = cubeIdx;
    cubeVoxel = { x: sx, y: sy, z: sz };

    // Every other series is read at the voxel that shows the same place, which
    // is the same index only when it shares the reference's grid.
    const idx = cubeIdx;
    const voxelOf = (cube: SpectraCube): [number, number, number] | null => {
      if (cube === refCube) return idx;
      const r = voxelInSeries(refCube, idx, cube);
      if (r.note && !notes.includes(r.note)) notes.push(r.note);
      return r.ok ? r.index : null;
    };
    const reads = new Map<string, Promise<Complex | null>>();
    const read = (name: string | undefined): Promise<Complex | null> => {
      const cube = name ? spectraCubes.get(name) : undefined;
      if (!name || !cube) return Promise.resolve(null);
      let hit = reads.get(name);
      if (!hit) {
        const at = voxelOf(cube);
        hit = at ? getVoxel(cube, ...at) : Promise.resolve(null);
        reads.set(name, hit);
      }
      return hit;
    };

    // Calibration per fitter group: one factor for the study brings the
    // window, fit, baseline and residual onto the full series' scale. Skipped
    // when the windowed series are flagged mis-scaled (gridWarning), whose ppm
    // positions make that factor meaningless.
    const groups = new Map<string, { full: SpectraCube; window: SpectraCube; label: string }>();
    for (const s of on) {
      if (s.kind === "spectrum" || !s.full || gridWarning) continue;
      const g = `${s.variant}|${s.fitter ?? ""}`;
      if (groups.has(g)) continue;
      const win = cat.find((w) => w.kind === "window" && w.variant === s.variant && w.fitter === s.fitter);
      const full = spectraCubes.get(s.full);
      const window = win ? spectraCubes.get(win.cube) : undefined;
      if (!full || !window) continue;
      groups.set(g, { full, window, label: s.fitter ? FITTER_LABELS[s.fitter] : VARIANT_LABELS[s.variant] });
    }
    voxelNotes = [...notes];

    // The display B0 correction shifts each uncorrected full spectrum drawn,
    // also where a residual is taken from it.
    const b0Cubes = b0DisplayOn && fieldMap ? b0Targets : [];

    try {
      const values = await Promise.all(on.map((s) => Promise.all([read(s.cube), read(s.input)])));
      const cal = await Promise.all(
        [...groups.entries()].map(async ([g, { full, window, label }]) => {
          const k = await windowScaleOf(full, window);
          if (k === null) {
            const note =
              `The ${label} series are drawn without scale calibration: ` +
              `no voxel of ${window.name} could be compared with ${full.name}.`;
            if (!notes.includes(note)) notes.push(note);
          }
          return [g, k ?? 1] as const;
        }),
      );
      const b0Values = await Promise.all(b0Cubes.map((c) => read(c.name)));
      // A newer pick (or a change of the checked series) superseded us.
      if (myToken !== pickToken) return;
      const calibration = new Map<string, number>(cal);
      const b0Pairs: [SpectraCube, Complex][] = [];
      b0Cubes.forEach((c, i) => {
        const v = b0Values[i];
        if (v) b0Pairs.push([c, v]);
      });
      const b0 = fieldMap && b0Pairs.length > 0 ? await b0Corrected(fieldMap, refCube, idx, b0Pairs, notes) : null;
      if (myToken !== pickToken) return;
      const shifted = new Map<string, Complex>();
      b0?.shifted.forEach((v, i) => {
        if (v) shifted.set(b0Pairs[i][0].name, v);
      });
      voxelNotes = [...notes];
      b0Status = b0?.status ?? null;

      const ax = ppmAxis(refCube);
      const onAxis = (name: string | undefined, v: Complex | null): Complex | null => {
        const cube = name ? spectraCubes.get(name) : undefined;
        if (!name || !cube || !v) return null;
        const shown = shifted.get(name) ?? v;
        return cube === refCube ? shown : resampleOntoPpm(shown, cube, ax);
      };
      const traces: typeof voxelTraces = [];
      on.forEach((item, i) => {
        const [v, input] = values[i];
        const k = item.kind === "spectrum" ? 1 : (calibration.get(`${item.variant}|${item.fitter ?? ""}`) ?? 1);
        if (item.kind === "residual") {
          const fit = onAxis(item.cube, v);
          const data = onAxis(item.input, input);
          if (fit && data) {
            traces.push({ item, re: data.real, im: data.imag, fitRe: fit.real, fitIm: fit.imag, calibration: k });
          }
          return;
        }
        const data = onAxis(item.cube, v);
        if (data) traces.push({ item, re: data.real, im: data.imag, calibration: k });
      });
      ppm = ax;
      voxelTraces = traces;
      // All repetitions of a series share its grid, so `idx` is the voxel in each.
      const reps = nucleus === "2H" ? (seriesReps.get(ref.cube) ?? []) : [];
      if (new Set(reps).size > 1) {
        const all = await Promise.all(reps.map((c) => (c ? getVoxel(c, ...idx) : null)));
        if (myToken !== pickToken) return;
        timeCourse = {
          label: ref.label,
          values: all.map((v, i) =>
            v ? peakIntegrals(ppmAxis(reps[i]!), v.real, v.imag) : DEUTERIUM_PEAKS.map(() => NaN),
          ),
        };
      } else {
        timeCourse = null;
      }
      // Auto-crop the x-axis to the reference's own non-zero extent (magnitude,
      // so it's phase-independent). The full Spectra is non-zero across the
      // whole acquired range, so auto shows the full spectrum and only trims
      // exact-zero padding; a windowed/masked series would trim its zero tails.
      const main = traces.find((t) => t.item.key === ref.key) ?? traces[0];
      activePpmRange = main ? computeActivePpmRange(ax, rotatedProjection(main.re, main.im, "abs", 0)) : null;
    } catch (e: unknown) {
      if (myToken !== pickToken) return;
      console.error("voxelSpectrum failed:", e);
    }
  }

  /** Every spectroscopy series of a scanner DICOM folder or a NIfTI bundle
   *  (schema Form A / Form B). A complex NIfTI cube (2H DMI) goes through
   *  loadDmi, which also yields a collapsed 3D base image; DICOM series go
   *  through loadSpectraCube. */
  async function loadSeriesCubes(g: ClassifiedStudy): Promise<{
    reps: Map<string, (SpectraCube | undefined)[]>;
    keys: (number | null)[];
    times: (number | null)[];
    warnings: string[];
    bases: (AnatomicalVolume | undefined)[];
  }> {
    type Series = {
      name: string;
      cubes: SpectraCube[];
      keys: (number | null)[];
      times: (number | null)[];
      bases: (AnatomicalVolume | undefined)[];
    };
    const warnings: string[] = [];
    const grid = (c: SpectraCube) => `${c.shape}|${Array.from(c.voxelToRasMm ?? [], (v) => v.toFixed(3))}`;
    // Part1's spectral maps inflate to hundreds of MB each, so they load one at a time.
    let specMapTurn: Promise<unknown> = Promise.resolve();
    const results = await Promise.all(
      [...g.spectra.entries(), ...(g.b0Reference.length > 0 ? [[B0_REFERENCE, g.b0Reference] as const] : [])].map(
        async ([name, files]): Promise<Series | null> => {
          try {
            // Part1's spectral maps: a real and an imaginary file with the ppm axis in the header.
            const real = files.find((cf) => cf.specmapPart === "real");
            if (real) {
              const imag = files.find((cf) => cf.specmapPart === "imag")?.file ?? null;
              const turn = specMapTurn.then(() => loadSpecMap(real.file, imag, name, real.larmorHz ?? null));
              specMapTurn = turn.catch(() => undefined);
              return { name, cubes: [await turn], keys: [null], times: [null], bases: [] };
            }
            const split = await splitRepetitions(files.map((cf) => cf.file));
            const loads = await Promise.all(split.groups.map((group) => loadRepetition(g, name, group)));
            if (split.warning) warnings.push(`${name}: ${split.warning}`);
            const cubes = loads.map((l) => l.cube);
            // The time course reads every repetition at one voxel index.
            if (cubes.some((c) => grid(c) !== grid(cubes[0]))) {
              warnings.push(`${name}: the repetitions differ in grid; only the first is shown.`);
              return {
                name,
                cubes: [cubes[0]],
                keys: [split.keys[0]],
                times: [split.times[0]],
                bases: [loads[0].base],
              };
            }
            const bases = loads.map(({ base }, i) =>
              base && loads.length > 1 ? { ...base, name: `${base.name} #${split.keys[i]}` } : base,
            );
            return { name, cubes, keys: split.keys, times: split.times, bases };
          } catch (e: unknown) {
            console.warn(`spectra load failed for ${name}:`, e);
            return null;
          }
        },
      ),
    );
    const series = results.filter((r) => r !== null);
    const keys = studyRepetitions(series.map((s) => s.keys));
    const longest = series.reduce<Series | null>((a, s) => (!a || s.cubes.length > a.cubes.length ? s : a), null);
    const withBase = series.find((s) => s.bases.some((b) => b));
    return {
      reps: new Map(series.map((s) => [s.name, onRepetitions(keys, s.keys, s.cubes)])),
      keys,
      times: longest ? onRepetitions(keys, longest.keys, longest.times).map((t) => t ?? null) : [null],
      warnings,
      bases: withBase ? onRepetitions(keys, withBase.keys, withBase.bases) : [],
    };
  }

  /** One repetition of a spectra series: a NIfTI cube through loadDmi, which
   *  also yields a collapsed 3D base image, or DICOM through loadSpectraCube. */
  async function loadRepetition(
    g: ClassifiedStudy,
    sname: string,
    files: File[],
  ): Promise<{ cube: SpectraCube; base?: AnatomicalVolume }> {
    const first = files[0];
    if (first.name.endsWith(".nii") || first.name.endsWith(".nii.gz")) {
      let meta = await spectralMetaForSeries(g, sname);
      let source = first;

      // Prefer the NIfTI-MRS companion when the study ships one. It
      // carries the FID plus its own spectral axis, so the standard
      // transform gives the standard descending ppm axis and nothing
      // has to know how the producer oriented its spectrum.
      const folder = repetitionFolder(first);
      const mrs = g.niftiMrs.get(sname)?.find((cf) => repetitionFolder(cf.file) === folder)?.file;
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
            nucleus: h.nucleus ?? meta.nucleus,
          };
          console.info(`[spectra] ${sname}: using NIfTI-MRS companion`);
        }
      }
      const { cube, baseImage, baseName } = await loadDmi(source, meta, sname);
      return { cube, base: { name: baseName, niftiFile: baseImage } };
    }
    return { cube: await loadSpectraCube(files, sname) };
  }

  /** A Part1 / LCModel folder (schema Form C) has one .coord per fitted voxel
   *  and no series files at all, so the curves are reassembled into the same
   *  Spectra / Fits / Baselines cubes the panel reads. Its grid comes from
   *  Parameters.mat; it ships no readable anatomical (MINC), hence the
   *  synthesized base image. */
  async function loadLcmodelCubes(
    g: ClassifiedStudy,
  ): Promise<{ cubes: Map<string, SpectraCube>; base: AnatomicalVolume; lcmodel: LcmodelStudyLoad }> {
    const lc = await loadLcmodelStudy(
      g.lcmodelCoords.map((cf) => cf.file),
      g.lcmodelParams?.file ?? null,
    );
    console.info("[lcmodel] loaded", {
      files: lc.files,
      voxels: lc.voxels,
      geometry: lc.geometry,
    });
    for (const line of lc.notes) console.warn(`[lcmodel] ${line}`);
    for (const line of lc.skipped) console.warn(`[lcmodel] skipped ${line}`);
    return { cubes: lc.cubes, base: { name: lc.baseName, niftiFile: lc.baseImage }, lcmodel: lc };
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
    return Math.abs(v) >= 1e5 || (v !== 0 && Math.abs(v) < 1e-3)
      ? v.toExponential(3)
      : String(Number(v.toPrecision(5)));
  }

  /** A voxel the masked spectral image leaves out reads NaN. */
  function fmtSpectralValue(v: number | null): string {
    return shownMapSource === SPECTRA_MASKED_SOURCE && v !== null && Number.isNaN(v)
      ? "outside the mask"
      : fmtMapValue(v);
  }

  /** The band area at the crosshair; a log image shows its value back in linear terms. */
  function fmtBandValue(v: number | null, log: boolean): string {
    if (v === null || Number.isNaN(v)) return fmtSpectralValue(v);
    return log ? `${fmtMapValue(10 ** v)} (log10 ${v.toFixed(2)})` : fmtMapValue(v);
  }

  async function readJson(f: File): Promise<unknown> {
    try {
      return JSON.parse(await f.text());
    } catch {
      return null;
    }
  }

  /** DMI spectral metadata from the study's JSON sidecar (reconstruct_dmi.jl's
   *  reco_deuterium.json, or result_summary-style keys), falling back to 2H
   *  defaults. NIfTI can't carry spectral width / Larmor frequency / reference,
   *  so the reconstruction writes them alongside. */
  async function spectralMetaForSeries(g: ClassifiedStudy, seriesName: string): Promise<DmiSidecar> {
    const sidecar = g.gridSidecars.get(seriesName);
    return spectralMetaFrom(
      sidecar ? await readJson(sidecar.file) : null,
      g.metaJson ? await readJson(g.metaJson.file) : null,
      seriesName,
    );
  }

  /** The map side's sources, and the source of each map. */
  const mapSourceInfo = $derived.by(() => {
    const entries = studyGroup
      ? [...studyGroup.maps.entries()].map(([name, files]) => ({ name, folder: files[0]?.mapFolder }))
      : [];
    return mapSources(entries, FITTER_LABELS);
  });

  /** The Source choices: the maps' sources (the measured maps alone when no
   *  fitter made any), then the spectra. */
  const sourceChoices = $derived([
    ...(mapSourceInfo.sources.length > 0
      ? mapSourceInfo.sources
      : [...mapSourceInfo.sourceOf.values()].includes(EVERY_SOURCE)
        ? [{ key: "measured", label: "Measured maps" }]
        : []),
    ...(spectralChoices.length > 0
      ? [
          ...(spectralMaskMap ? [{ key: SPECTRA_MASKED_SOURCE, label: "From spectra (masked)" }] : []),
          { key: SPECTRA_SOURCE, label: "From spectra" },
        ]
      : []),
  ]);

  /** The source the map picker offers: the chosen one, else the first. */
  const shownMapSource = $derived(
    sourceChoices.find((s) => s.key === activeMapSource)?.key ?? sourceChoices[0]?.key ?? null,
  );

  /** Maps of the shown source and the measured maps, with short labels; the
   *  protocol prefix is the one the study's fitted maps share, so a map keeps
   *  its label across sources, else the one the source's maps share. */
  const pickerEntries = $derived.by(() => {
    if (!studyGroup) return [] as { name: string; label: string }[];
    const names = [...studyGroup.maps.keys()];
    const of = mapSourceInfo.sourceOf;
    return mapLabels(
      names.filter((n) => of.get(n) === shownMapSource || of.get(n) === EVERY_SOURCE),
      [names.filter((n) => of.get(n) !== EVERY_SOURCE), names.filter((n) => of.get(n) === shownMapSource)],
    );
  });

  const pickerNames = $derived(pickerEntries.map((e) => e.name));
  const pickerLabels = $derived(new Map(pickerEntries.map((e) => [e.name, e.label])));

  /** Last short label the user actively chose. Lets us preserve the picker
   *  selection across source switches when the same metabolite exists in
   *  both, e.g. "NAA" stays "NAA" when going PHIVE → SpatialRegu. */
  let lastChosenLabel: string | null = null;

  $effect(() => {
    if (!selectedMapName) return;
    const lbl = pickerLabels.get(selectedMapName);
    if (lbl) lastChosenLabel = lbl;
  });

  $effect(() => {
    // When the available entries change (source switch, or first load),
    // re-bind to the same label if possible; otherwise clear. The spectra
    // sources leave the map chosen for the return.
    const entries = pickerEntries;
    if (!lastChosenLabel || isSpectraSource(shownMapSource)) return;
    if (selectedMapName && pickerLabels.get(selectedMapName) === lastChosenLabel) return;
    const match = entryForLabel(entries, lastChosenLabel);
    selectedMapName = match ? match.name : null;
  });
</script>

<svelte:window onkeydown={onViewKey} />

<VersionBadge />

<main>
  <header>
    <div class="header-title-row">
      <h1>VoxelSpectrum</h1>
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
    <p class="ruo-notice">
      Research use only. Not a medical device. Not intended for diagnosis, treatment or clinical decisions.
    </p>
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
            >
              + Add to study…
            </button>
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
        {#if mrsiFrameOn && framing}<p class="info">
            Aligning {anatomical?.name ?? "the base image"} with the MRSI grid...
          </p>{/if}
        {#if gridWarning}<p class="warn" role="alert">⚠ {gridWarning}</p>{/if}
        {#if imageGeometry.corrected.length > 0}
          <p class="warn">
            ⚠ Image geometry corrected by half a voxel (older reconstruction): {imageGeometry.corrected.join(", ")}
          </p>
        {/if}
        {#if imageGeometry.unconfirmed.length > 0}
          <p class="warn">
            ⚠ Image position unconfirmed: no spectroscopy grid in this study to check
            {imageGeometry.unconfirmed.join(", ")} against. Images from older reconstruction builds can sit half a voxel off.
          </p>
        {/if}
        {#each repWarnings as w}<p class="warn">⚠ {w}</p>{/each}
        {#if mapAgreement}<p class="warn" role="alert">⚠ {mapAgreement}</p>{/if}
        {#if assumedReference}
          <p class="info">
            The 2H spectra record no chemical-shift reference: the ppm axis puts the carrier at 4.7 ppm (HDO).
          </p>
        {/if}
        {#if pendingAdd}
          <div class="add-warn" role="alert">
            <p>⚠ This looks like a different acquisition.</p>
            <p class="reason">{pendingAdd.match.reason}</p>
            <div class="add-warn-actions">
              <button type="button" class="confirm" onclick={confirmPendingAdd}>Add anyway</button>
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
          {#if nucleus === "2H" || repCount > 1}
            <li>{nucleus}{repCount > 1 ? `, ${repCount} repetitions` : ""}</li>
          {/if}
          {#if lcmodelUnused > 0}
            <li class="alert">
              {lcmodelUnused} LCModel <code>.coord</code> not loaded: this folder also ships spectroscopy series, which are
              shown instead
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
            {#each [...(studyGroup?.anatomicals.keys() ?? [])] as name}
              <option value={name}>{anatomicalLabel(name)}{emptyAnatomicals.has(name) ? " (empty)" : ""}</option>
            {/each}
            {#if baseMapNames.length > 0}
              <optgroup label="Metabolite maps">
                {#each baseMapNames as name}
                  <option value={name}>{anatomicalLabel(name)}</option>
                {/each}
              </optgroup>
            {/if}
          </select>
        </label>
        <button
          type="button"
          class="toggle-btn"
          class:active={showShortcuts}
          aria-pressed={showShortcuts}
          onclick={() => (showShortcuts = !showShortcuts)}
          title="Show / hide the NiiVue mouse + keyboard shortcuts"
        >
          KEYS
        </button>
        <button
          type="button"
          class="toggle-btn"
          class:active={devMode}
          aria-pressed={devMode}
          onclick={() => (devMode = !devMode)}
          title="Developer mode (D toggles): the controls for checking a pipeline, such as frame, phase, fit window, peak matching, B0 display, band options and provenance. Off: they are hidden and back at their defaults."
        >
          DEV
        </button>
        {#if devMode}
          <label
            class="cmap-picker"
            title={mrsiGrid
              ? "The axes the slices are cut along (M steps to the next). Image axes: the base image's own. MRSI axes: the MRSI grid's, the base image resampled onto them, so maps show as unrotated voxel blocks. MRSI unrotated: the same, with the whole scene turned so the MRSI grid runs along the screen; positions stay in scanner coordinates."
              : "No MRSI grid with geometry to align the slices with."}
          >
            Frame
            <select bind:value={frameMode} disabled={!mrsiGrid}>
              {#each FRAME_MODES as [m, label]}
                <option value={m} disabled={m === "unrotated" && !unrotated}>{label}</option>
              {/each}
            </select>
          </label>
        {/if}
        <label class="cmap-picker" title="Keys 1 to 6 choose a view, V steps to the next">
          View
          <select bind:value={viewMode}>
            {#each VIEW_MODES as [m, label, key]}
              <option value={m}>{label} ({key})</option>
            {/each}
          </select>
        </label>
        {#if sourceChoices.length > 1}
          <label
            class="cmap-picker"
            title="What the image overlay shows: a fitter's maps, or a spectrum series at one ppm (From spectra: click the spectrum to choose the point, and with the plot focused the arrow keys step one point; masked: only the voxels a fitted map covers). The plotted spectra are chosen beside the plot."
          >
            Source
            <select value={shownMapSource} onchange={(e) => chooseMapSource(e.currentTarget.value)}>
              {#each sourceChoices as src}
                <option value={src.key}>{src.label}</option>
              {/each}
            </select>
          </label>
        {/if}
        {#if studyGroup.maps.size === 0 && studyGroup.spectra.size > 0}
          <span class="muted">No maps in this export</span>
        {/if}
        {#if isSpectraSource(shownMapSource)}
          <MapPicker
            label="Series"
            names={spectralChoices.map((s) => s.cube)}
            displayNames={new Map(spectralChoices.map((s) => [s.cube, s.label]))}
            bind:selected={spectralCubeName}
            bind:opacity={overlayOpacity}
            overlayShown={shownOverlay !== null}
          />
        {:else if pickerNames.length > 0}
          <MapPicker
            names={pickerNames}
            displayNames={pickerLabels}
            bind:selected={selectedMapName}
            bind:opacity={overlayOpacity}
            overlayShown={shownOverlay !== null}
          />
        {/if}
        <button
          type="button"
          class="toggle-btn"
          class:active={smooth}
          aria-pressed={smooth}
          onclick={() => (smooth = !smooth)}
          title="Interpolate the images between their voxels (off: crisp per-voxel blocks). NiiVue places the map on the base image's grid first, so over a finer base image the map keeps its blocks and only their edges soften."
        >
          SMOOTH
        </button>
        <button
          type="button"
          class="toggle-btn"
          class:active={radiological}
          aria-pressed={radiological}
          onclick={() => (radiological = !radiological)}
          title="Radiological convention (R toggles): the patient's left on the right of the screen, as on the scanner. Off: neurological, the patient's left on the left."
        >
          RADIOLOGICAL
        </button>
        {#if devMode}<ProvenancePanel record={provenance} />{/if}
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
          {#if spectralOverlay && bandShown && lastPick}
            <span class="map-value" title="Area of the band at the crosshair, in signal x ppm">
              {fmtBand(bandShown.band)} at crosshair:
              <code>{fmtBandValue(selectedMapValue(mapValue, spectralOverlay.name), bandShown.log)}</code>
            </span>
          {:else if spectralOverlay && spectralShownPpm !== null && lastPick}
            <span class="map-value" title="Value of the spectral-point image at the crosshair">
              <input
                class="ppm-input"
                type="text"
                inputmode="decimal"
                value={spectralShownPpm.toFixed(3)}
                onchange={(e) => commitPpmInput(e.currentTarget)}
                onkeydown={stepPpmInput}
                aria-label="ppm of the image"
                title="Type a ppm and press Enter, or step one point with the arrow keys"
              />
              ppm at crosshair:
              <code>{fmtSpectralValue(selectedMapValue(mapValue, spectralOverlay.name))}</code>
            </span>
          {/if}
        {:else if !isSpectraSource(shownMapSource) && selectedMapName !== null && lastPick}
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
          {#if devMode}
            <button
              type="button"
              class="toggle-btn"
              class:active={spectralAutoScale}
              aria-pressed={spectralAutoScale}
              onclick={() => (spectralAutoScale = !spectralAutoScale)}
              title="On: each new ppm point or band starts from its own window (robust 2-98 % range). Off: the window stays as set, to compare points and bands on one scale."
            >
              AUTO
            </button>
          {/if}
        {:else if !isSpectraSource(shownMapSource) && selectedMapName !== null && activeMap && mapDataRange}
          <RangeSlider
            label="Window"
            min={mapDataRange[0]}
            max={mapDataRange[1]}
            step={(mapDataRange[1] - mapDataRange[0]) / 200}
            bind:lo={mapWinLo}
            bind:hi={mapWinHi}
            resetTitle="Reset to the automatic window: the pipeline's fixed window for ratio and B0 maps, 0 to three medians at most for uncertainty maps, else the robust 2-98 % range"
            onreset={() => {
              [mapWinLo, mapWinHi] = mapAutoWindow ?? mapDataRange!;
            }}
          />
        {/if}
        {#if spectralOn}
          <div class="spectral-row">
            <label
              class="cmap-picker"
              title="Show the area of a ppm band instead of one point: Shift-drag on the plot (in developer mode also a plain drag with Drag set to band), or type both ends. Drag the band's edges to resize it, its middle to move it. Magnitude or real part as the plot's Display; with B0 correction (display) on, the band follows the B0 map per voxel in series not corrected for it."
            >
              Band
              <input
                class="band-input"
                type="number"
                step="0.05"
                placeholder="hi"
                bind:value={bandHiInput}
                onchange={applyBandInputs}
              />
              to
              <input
                class="band-input"
                type="number"
                step="0.05"
                placeholder="lo"
                bind:value={bandLoInput}
                onchange={applyBandInputs}
              />
              ppm
            </label>
            {#if devMode}
              <label
                class="cmap-picker"
                title="What a drag on the plot does; Shift-drag does the other. Key I switches."
              >
                Drag
                <select bind:value={plotDrag}>
                  <option value="zoom">zoom</option>
                  <option value="band">band</option>
                </select>
              </label>
            {/if}
            {#if spectralBand}
              {#if devMode}
                <button
                  type="button"
                  class="toggle-btn"
                  class:active={bandBaseline}
                  aria-pressed={bandBaseline}
                  onclick={() => (bandBaseline = !bandBaseline)}
                  title="Take the straight line through the band's two ends off its area"
                >
                  BASELINE
                </button>
                <button
                  type="button"
                  class="toggle-btn"
                  class:active={bandLog}
                  aria-pressed={bandLog}
                  onclick={() => (bandLog = !bandLog)}
                  title="Show log10 of the area; areas that are not positive show empty"
                >
                  LOG
                </button>
              {/if}
              <button
                type="button"
                class="toggle-btn"
                onclick={() => (spectralBand = null)}
                title="Back to the image at one point"
              >
                POINT
              </button>
            {/if}
          </div>
          <div class="spectral-row">
            {#if spectralProgress !== null}
              <span class="info">
                Reading {spectralCube?.name ?? "the spectra"}: {Math.round(spectralProgress * 100)} %
              </span>
            {:else if !spectralVolume && !bandShown && !spectralError}
              <span class="info">Reading the spectra...</span>
            {/if}
            {#if spectralError}<span class="err">⚠ {spectralError}</span>{/if}
            {#if spectralCropNote}<span class="muted">{spectralCropNote}</span>{/if}
            {#if shownMapSource === SPECTRA_MASKED_SOURCE && spectralMaskMap && spectralMask?.of === spectralMaskKey}
              <span class="muted">
                Masked by {spectralMaskMap.label}: the {spectralMask.inside} voxels where it is non-zero.
              </span>
            {/if}
            {#if bandShown?.note}
              <span class="muted">{bandShown.note}</span>
            {:else if b0DisplayOn && !spectralBand}
              <span class="muted">The image shows the spectra as stored, without the B0 correction (display).</span>
            {/if}
          </div>
        {/if}
      </div>

      <div class="spectrum-side">
        {#if repCount > 1}
          <label
            class="rep-slider"
            title="The repetition whose spectra and image are shown; the time course below spans all of them."
          >
            <span>{repLabel}</span>
            <input type="range" min="0" max={repCount - 1} step="1" bind:value={repetition} />
          </label>
        {/if}
        <div class="spectrum-controls">
          {#if catalog.length > 1}
            <SeriesMenu {catalog} checked={checkedSeries} ontoggle={toggleSeries} onreset={resetSeries} />
          {/if}
          {#if devMode}
            <div class="mode-group" role="group" aria-label="Spectrum display mode">
              <span class="lbl">Display</span>
              {#each ["abs", "real", "imag"] as const as m}
                <button
                  type="button"
                  class="toggle-btn"
                  class:active={displayMode === m}
                  onclick={() => setDisplayMode(m)}
                  title={m === "abs"
                    ? "Absolute value |·| (magnitude)"
                    : m === "real"
                      ? "Re{· · e^iθ}"
                      : "Im{·} (= Re at θ + π/2)"}
                >
                  {m.toUpperCase()}
                </button>
              {/each}
            </div>
            <PhaseDial
              bind:angle={phaseRad}
              disabled={displayMode === "abs"}
              oninteraction={() => (stableAxis = true)}
            />
            <button
              type="button"
              class="toggle-btn"
              class:active={stableAxis}
              aria-pressed={stableAxis}
              onclick={() => {
                stableAxis = !stableAxis;
                yZoom = null;
              }}
              title="Fix y-axis to [-max(|·|), +max(|·|)] over the visible ppm range: phase-invariant, so the axis doesn't jump while rotating phase."
            >
              STABLE-AXIS
            </button>
          {/if}
          <button
            type="button"
            class="toggle-btn"
            class:active={showLegend}
            aria-pressed={showLegend}
            onclick={() => (showLegend = !showLegend)}
            title="Show / hide the in-plot legend."
          >
            LEGEND
          </button>
          <button
            type="button"
            class="toggle-btn"
            class:active={showRefs}
            aria-pressed={showRefs}
            onclick={() => (showRefs = !showRefs)}
            title={`Vertical reference lines at ${peakMarkers(nucleus)
              .map((m) => `${m.label} ${m.ppm}`)
              .join(", ")} ppm.`}
          >
            REFS
          </button>
          {#if devMode}
            <button
              type="button"
              class="toggle-btn"
              class:active={showZeroLine}
              aria-pressed={showZeroLine}
              onclick={() => (showZeroLine = !showZeroLine)}
              title="Horizontal line at y = 0 — useful when stable-axis is on."
            >
              ZERO
            </button>
          {/if}
        </div>

        <div class="figure-row">
          <label class="num-input">
            ppm hi
            <input type="number" step="0.1" bind:value={ppmHiInput} placeholder="auto" />
          </label>
          <label class="num-input">
            ppm lo
            <input type="number" step="0.1" bind:value={ppmLoInput} placeholder="auto" />
          </label>
          {#if nucleus === "1H" && devMode}
            <button
              type="button"
              class="toggle-btn"
              class:active={fitWindowOn}
              aria-pressed={fitWindowOn}
              onclick={() => (fitWindowOn = !fitWindowOn)}
              title="Restrict the view to the model fit window [4.1, 1.8] ppm."
            >
              FIT-WINDOW
            </button>
            <button
              type="button"
              class="toggle-btn"
              class:active={matchPeaksOn}
              aria-pressed={matchPeaksOn}
              disabled={!matchable && !matchPeaksOn}
              onclick={() => {
                matchPeaksOn = !matchPeaksOn;
                yZoom = null;
              }}
              title="Scale each spectrum and fitted window, and the fitter series that go with it, so that its peak within the visible ppm range matches the first one's; the factor shows in the legend. Off: every series at its true amplitude."
            >
              MATCH PEAKS
            </button>
            <button
              type="button"
              class="toggle-btn"
              class:active={b0DisplayOn}
              aria-pressed={b0DisplayOn}
              disabled={!b0Source || !b0Shiftable}
              onclick={() => {
                fieldMapError = null;
                b0DisplayOn = !b0DisplayOn;
              }}
              title={b0ToggleTitle}
            >
              B0 correction (display)
            </button>
          {/if}
          {#if cubesOnDisk.length > 0}
            <button
              type="button"
              class="toggle-btn"
              disabled={preloading}
              onclick={preloadSpectra}
              title="The spectra are read from their files at every voxel pick, which keeps memory low but is slow when the files sit on a network share. Load them into memory once instead."
            >
              {preloading ? "Loading spectra" : `Load spectra (${sizeLabel(onDiskBytes)})`}
            </button>
          {/if}
          <button
            type="button"
            class="toggle-btn"
            class:active={showFigureSpecs}
            aria-pressed={showFigureSpecs}
            aria-expanded={showFigureSpecs}
            onclick={() => (showFigureSpecs = !showFigureSpecs)}
            title="Figure export settings: title, line width, font size, PNG scale, light theme."
          >
            FIGURE
          </button>
          {#if showFigureSpecs}
            <label class="title-input">
              Title
              <input type="text" bind:value={plotTitle} placeholder="(voxel coordinates)" maxlength="120" />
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
            >
              LIGHT
            </button>
          {/if}
        </div>
      </div>
    </div>
  {/if}

  <section class="layout">
    <div class="panel">
      <BrainView
        onLoadError={(message) => (displayError = message)}
        onLoaded={() => (displayError = null)}
        volume={shownBase}
        volumeFrame={repetition}
        overlay={shownOverlay}
        overlayFrame={spectralOn && spectralVolume && spectralFrame !== null
          ? spectralFrame - spectralVolume.frames[0]
          : 0}
        {overlayOpacity}
        colormap={mapColormap}
        {smooth}
        {radiological}
        {viewMode}
        display={displayTransform}
        onVoxelPick={handleVoxelPick}
        onColormaps={(names) => {
          availableColormaps = [...names].sort();
          mapColormap = resolveColormap(mapColormap, names);
        }}
        calMin={spectralOn ? (spectralDataRange ? spectralWinLo : null) : mapDataRange ? mapWinLo : null}
        calMax={spectralOn ? (spectralDataRange ? spectralWinHi : null) : mapDataRange ? mapWinHi : null}
        onOverlayValue={(value, map) => (mapValue = { map, value })}
        onOverlayRange={(lo, hi, robustLo, robustHi, name, median) => {
          if (name !== null && name === spectralOverlay?.name) {
            // Each spectral point starts from its own window (their ranges differ by orders
            // of magnitude), unless automatic scaling is off.
            const kept: [number, number] | null =
              !spectralAutoScale && spectralDataRange ? [spectralWinLo, spectralWinHi] : null;
            const next = nextWindow([lo, hi], [robustLo, robustHi], kept);
            spectralDataRange = next.range;
            spectralAutoWindow = [robustLo, robustHi];
            [spectralWinLo, spectralWinHi] = next.window;
            return;
          }
          // An overlay on its way out says nothing about the map's window.
          if (name === null || name !== activeMap?.name) return;
          const keep = name === keepWindowOfMap;
          keepWindowOfMap = null;
          if (keep) return;
          const auto = autoMapWindow(name, [robustLo, robustHi], median, studyFieldT, activeMap.source);
          mapDataRange = [Math.min(lo, auto[0]), Math.max(hi, auto[1])];
          mapAutoWindow = auto;
          [mapWinLo, mapWinHi] = auto;
        }}
      />
      {#if showShortcuts}
        <div class="shortcuts" role="note">
          <div class="sc-head">
            <span>Shortcuts</span>
            <button type="button" class="sc-close" onclick={() => (showShortcuts = false)} aria-label="Close shortcuts">
              ×
            </button>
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
              <tr><th colspan="2">Keyboard (anywhere)</th></tr>
              <tr><td><kbd>1</kbd> / <kbd>2</kbd> / <kbd>3</kbd></td><td>axial / sagittal / coronal view</td></tr>
              <tr><td><kbd>4</kbd></td><td>render view</td></tr>
              <tr><td><kbd>5</kbd></td><td>multiplanar + render view</td></tr>
              <tr><td><kbd>6</kbd></td><td>multiplanar view</td></tr>
              <tr><td><kbd>V</kbd></td><td>next view</td></tr>
              <tr><td><kbd>D</kbd></td><td>developer mode: show / hide the controls for checking a pipeline</td></tr>
              <tr><td><kbd>M</kbd></td><td>next frame: image axes, MRSI axes, MRSI unrotated (developer mode)</td></tr>
              <tr><td><kbd>R</kbd></td><td>radiological / neurological convention</td></tr>
              <tr><td><kbd>I</kbd></td><td>a drag on the spectrum zooms / chooses the band (From spectra)</td></tr>
            </tbody>
          </table>
        </div>
      {/if}
    </div>
    <div class="spectrum-column">
      {#if mapAgreement}
        <p class="warn voxel-note">⚠ {mapAgreement}</p>
      {/if}
      {#each voxelNotes as note}
        <p class="warn voxel-note" role="alert">⚠ {note}</p>
      {/each}
      {#if fieldMapError}
        <p class="warn voxel-note" role="alert">⚠ B0 correction (display) is off: {fieldMapError}</p>
      {/if}
      {#if b0DisplayOn && !fieldMap}
        <p class="voxel-note b0-status">B0 correction (display): reading {b0Source}...</p>
      {:else if b0DisplayOn && b0Status}
        <p class="voxel-note b0-status">{b0Status}</p>
      {/if}
      <div class="panel">
        <Spectrum
          {ppm}
          traces={plotTraces}
          voxel={cubeVoxel}
          ppmRange={effectivePpmRange}
          onPpmSelect={handlePpmSelect}
          onYSelect={(r) => (yZoom = r)}
          markerPpm={spectralOn && !spectralBand ? spectralShownPpm : null}
          bandPpm={spectralOn ? spectralBand : null}
          bandMode={spectralOn && plotDrag === "band"}
          onPpmBand={spectralOn ? (b) => (spectralBand = b) : undefined}
          onPpmClick={spectralOn && plotDrag === "zoom" && (spectralVolume || spectralBand)
            ? pickSpectralPpm
            : undefined}
          onPpmStep={spectralOn && spectralVolume ? stepSpectralPpm : undefined}
          yRange={yZoom ?? stableYRange}
          theme={lightTheme ? "light" : "dark"}
          title={plotTitle}
          {showLegend}
          refs={showRefs ? peakMarkers(nucleus) : []}
          {showZeroLine}
          {lineWidth}
          {fontSize}
          {pngScale}
        />
        {#if timeCourse}
          <TimeCourse
            times={repTimes.length === timeCourse.values.length ? repTimes : timeCourse.values.map(() => null)}
            values={timeCourse.values}
            label={timeCourse.label}
            voxel={cubeVoxel}
            {repetition}
            theme={lightTheme ? "light" : "dark"}
          />
        {/if}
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
    .intake-left {
      flex-basis: 100%;
    }
  }
  .dropzone {
    position: relative;
    border: 1px dashed #444;
    border-radius: 8px;
    padding: 1rem;
  }
  .dropzone.dragover {
    border-color: #5a86c2;
  }
  .dropzone-main {
    display: flex;
    flex-wrap: wrap;
    gap: 0.6rem;
    align-items: center;
  }
  /* The actual <input type=file> stays hidden so it can never intercept a
     drop; the label / button is the visible affordance. */
  .file-btn input,
  .hidden-input {
    display: none;
  }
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
  .file-btn:hover {
    border-color: #5a86c2;
    background: #2a3a55;
  }
  .file-btn.add {
    background: #1c1c1c;
    color: #ccc;
    border-color: #444;
  }
  .file-btn.add:hover {
    border-color: #666;
    background: #242424;
  }
  .hint {
    margin: 0.5rem 0 0;
    color: #777;
    font-size: 0.8rem;
  }
  .hint b {
    color: #9ab;
    font-weight: 600;
  }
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
    transition:
      background 0.08s,
      color 0.08s,
      border-color 0.08s;
  }
  .drop-half + .drop-half {
    border-left: none;
  }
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
  .add-warn p {
    margin: 0 0 0.35rem;
  }
  .add-warn .reason {
    color: #cba;
    font-size: 0.8rem;
  }
  .add-warn-actions {
    display: flex;
    gap: 0.5rem;
  }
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
  .add-warn-actions button:hover {
    border-color: #777;
  }
  .folder {
    margin: 0.25rem 0;
    color: #ccc;
  }
  .info {
    color: #6bd;
    margin: 0.25rem 0;
  }
  .err {
    color: #f77;
    margin: 0.25rem 0;
  }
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
  .manifest h2 {
    margin: 0 0 0.5rem;
    font-size: 1rem;
  }
  .manifest ul {
    margin: 0;
    padding-left: 1.5rem;
  }
  .manifest .muted {
    color: #777;
  }
  .manifest .alert {
    color: #fc6;
  }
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
  .ppm-input {
    width: 4.5rem;
    font: inherit;
    color: #eee;
    background: transparent;
    border: 1px solid #555;
    border-radius: 3px;
    padding: 0 0.2rem;
    text-align: right;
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
  /* Spectral-point view: what the view holds, on a row of its own. */
  .spectral-row {
    flex-basis: 100%;
    display: flex;
    flex-wrap: wrap;
    gap: 0.25rem 0.75rem;
    align-items: center;
    font-size: 0.85rem;
    color: #aaa;
  }
  .band-input {
    width: 4.5rem;
  }
  .spectral-row .info,
  .spectral-row .err {
    margin: 0;
  }
  .spectral-row .muted {
    color: #777;
    font-size: 0.78rem;
  }

  /* Unified pill-button styling. */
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
  .toggle-btn:hover {
    color: #fff;
    border-color: #555;
  }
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
  .toggle-btn:disabled:hover {
    color: #bbb;
    border-color: #333;
  }

  .mode-group {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    color: #aaa;
    font-size: 0.85rem;
  }
  .mode-group .lbl {
    margin-right: 0.25rem;
  }
  .rep-slider {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    font-size: 0.8rem;
    color: #bbb;
    margin-bottom: 0.4rem;
  }
  .rep-slider input {
    flex: 1;
  }
  .spectrum-side {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    min-width: 0;
  }

  /* Second row of spectrum controls — figure-export-specific options
     (title, ppm window, line/font sliders, trace visibility). Sits flush
     under .spectrum-controls so the brain-controls column doesn't stretch. */
  .figure-row {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem 0.9rem;
    align-items: center;
    background: #1a1a1a;
    border-radius: 6px;
    padding: 0.4rem 0.75rem;
    color: #aaa;
    font-size: 0.78rem;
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
  .figure-row input[type="text"] {
    width: 14rem;
  }
  .figure-row input[type="number"] {
    width: 4.5rem;
  }
  .figure-row input[type="range"] {
    width: 5rem;
    vertical-align: middle;
  }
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
  .shortcuts .sc-close:hover {
    color: #fff;
  }
  .shortcuts table {
    border-collapse: collapse;
    width: 100%;
  }
  .shortcuts th {
    text-align: left;
    color: #8ab4f8;
    font-size: 0.68rem;
    padding: 0.3rem 0 0.1rem;
    font-weight: 600;
  }
  .shortcuts td {
    padding: 0.08rem 0.5rem 0.08rem 0;
    vertical-align: top;
  }
  .shortcuts td:first-child {
    white-space: nowrap;
    color: #fff;
  }
  .shortcuts kbd {
    background: #2a2a32;
    border: 1px solid #44444f;
    border-radius: 3px;
    padding: 0 0.3rem;
    font-family: inherit;
    font-size: 0.7rem;
  }
</style>
