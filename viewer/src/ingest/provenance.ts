// Processing provenance of a loaded study, merged from the records a study can
// carry, in order of how much they say:
//
//   nifti-mrs  the ProcessingApplied list in the ecode-44 header of the
//              <Series>.mrs.nii.gz companion (offline NIfTI bundles)
//   meta.json  the study record the offline CLI writes next to the cubes
//   dicom      what a FIRE-produced DICOM carries: ImageComments (pipeline
//              version), ImageProcessingHistory (ICE / FIRE / WALINET / L2)
//   name       the series-name grammar alone
//
// What no source recorded is listed in `notRecorded`, so the UI can say so
// instead of guessing.

import type { Variant } from "./variants";

export type ProvenanceSource = "nifti-mrs" | "meta.json" | "dicom" | "name";

export interface ProcessingStep {
  method: string;
  program?: string;
  version?: string;
  details?: string;
  time?: string;
}

export interface ProvenanceFlags {
  b0Corrected?: boolean;
  waterLipidRemoval?: string;
  fitter?: string;
  basis?: string;
  pipelineVersion?: string;
  sourceFile?: string;
  gitState?: string;
}

export interface ProvenanceRecord {
  /** The most authoritative source that contributed anything. */
  source: ProvenanceSource;
  steps: ProcessingStep[];
  flags: ProvenanceFlags;
  /** Human-readable names of the flags no source recorded. */
  notRecorded: string[];
}

/** One entry of a NIfTI-MRS `ProcessingApplied` list. */
export interface NiftiMrsProcessingStep {
  Time?: string;
  Program?: string;
  Version?: string;
  Method: string;
  Details?: string;
}

/** The provenance half of a NIfTI-MRS ecode-44 header or of a meta.json. */
export interface NiftiMrsProvenance {
  processingApplied?: NiftiMrsProcessingStep[];
  conversionMethod?: string;
  softwareVersions?: string;
  originalFile?: string[];
}

/** Tags a FIRE DICOM carries, as read by `readDicomProvenance`. */
export interface DicomProvenanceFields {
  seriesDescription?: string;
  imageType?: string[];
  /** Top-level (0020,4000). On spectra series the scanner reconstruction overwrites it. */
  imageComments?: string;
  softwareVersions?: string;
  /** ImageProcessingHistory from the ISMRMRD meta the pipeline attached. */
  processingHistory?: string[];
  /** ImageComments from that same meta, which survives that overwrite. */
  pipelineImageComments?: string;
  sequenceDescriptionAdditional?: string;
}

export interface ProvenanceInputs {
  niftiMrs?: NiftiMrsProvenance | null;
  metaJson?: unknown;
  dicom?: DicomProvenanceFields | null;
  /** Series and map names of the study, e.g. "Spectra_walinet", "NAA_crlb". */
  names?: string[];
  /** The suppression variant on display. meta.json describes the run, so its
   *  suppression setting is dropped when it names a different variant. */
  variant?: Variant;
}

const FLAG_LABELS: Record<keyof ProvenanceFlags, string> = {
  b0Corrected: "B0 correction",
  waterLipidRemoval: "water and lipid removal",
  fitter: "fitter",
  basis: "basis set",
  pipelineVersion: "pipeline version",
  sourceFile: "source file",
  gitState: "git state",
};

/** What one source contributes before the merge. */
interface SourceRecord {
  steps: ProcessingStep[];
  flags: ProvenanceFlags;
}

type Json = Record<string, unknown>;

const str = (v: unknown): string | undefined =>
  typeof v === "string" && v.length > 0 ? v : undefined;
const obj = (v: unknown): Json => (v && typeof v === "object" ? (v as Json) : {});

function stepsFromNiftiMrs(list: unknown): ProcessingStep[] {
  if (!Array.isArray(list)) return [];
  const out: ProcessingStep[] = [];
  for (const raw of list) {
    const s = obj(raw);
    const method = str(s.Method);
    if (!method) continue;
    out.push({
      method,
      program: str(s.Program),
      version: str(s.Version),
      details: str(s.Details),
      time: str(s.Time),
    });
  }
  return out;
}

/** Flags that the NIfTI-MRS step list states on its own. */
function flagsFromSteps(steps: ProcessingStep[]): ProvenanceFlags {
  const flags: ProvenanceFlags = {};
  for (const s of steps) {
    const m = s.method.toLowerCase();
    if (m === "b0 correction") flags.b0Corrected = true;
    else if (m === "water and lipid removal" || m === "lipid suppression") {
      flags.waterLipidRemoval = s.details ?? s.method;
    } else if (m === "spectral fitting" && s.details) {
      // "gpufit, 7T basis set" as the pipeline writes it.
      const [fitter, basis] = s.details.split(",").map((t) => t.trim());
      flags.fitter = fitter || undefined;
      if (basis) flags.basis = basis.replace(/\s*basis set$/i, "");
    }
    if (!flags.pipelineVersion && s.version) {
      flags.pipelineVersion = s.program ? `${s.program} ${s.version}` : s.version;
    }
  }
  return flags;
}

export function fromNiftiMrs(h: NiftiMrsProvenance | null | undefined): SourceRecord {
  if (!h) return { steps: [], flags: {} };
  const steps = stepsFromNiftiMrs(h.processingApplied);
  const flags = flagsFromSteps(steps);
  if (h.softwareVersions) {
    flags.pipelineVersion = h.conversionMethod
      ? `${h.conversionMethod} ${h.softwareVersions}`
      : h.softwareVersions;
  }
  if (h.originalFile?.[0]) flags.sourceFile = h.originalFile[0];
  return { steps, flags };
}

export function fromMetaJson(meta: unknown): SourceRecord {
  const m = obj(meta);
  const steps = stepsFromNiftiMrs(m.ProcessingApplied);
  const flags = flagsFromSteps(steps);
  const settings = obj(m.settings);

  // Resolved settings beat what the step list implies: they are written from
  // the values in force, and a skipped step leaves no entry to read.
  if (typeof settings.b0_corrected === "boolean") flags.b0Corrected = settings.b0_corrected;
  else if (typeof settings.b0_correction === "boolean") flags.b0Corrected = settings.b0_correction;

  const walinet =
    typeof settings.walinet === "boolean" ? settings.walinet : m.walinet_applied;
  const beta = Number(settings.lipidSuppression_beta ?? m.lipidSuppression_beta ?? 0);
  if (walinet === true) {
    const model = str(settings.walinet_model);
    flags.waterLipidRemoval = model ? `WALINET model ${model}` : "WALINET";
  } else if (beta > 0) {
    flags.waterLipidRemoval = `L2, beta=${beta}`;
  } else if (walinet === false) {
    flags.waterLipidRemoval = "none";
  }

  const fitter = str(settings.fitting_resolved);
  if (fitter) flags.fitter = fitter === "off" ? "none" : fitter;
  const basis = str(settings.gpufit_basis);
  if (basis) flags.basis = basis;

  const version = str(m.SoftwareVersions) ?? str(m.deep_crt_mrsi_version);
  if (version) {
    const program = str(m.ConversionMethod);
    flags.pipelineVersion = program ? `${program} ${version}` : version;
  }
  const original = Array.isArray(m.OriginalFile) ? str(m.OriginalFile[0]) : undefined;
  const source = obj(m.source);
  flags.sourceFile = original ?? str(m.source_dat) ?? str(source.twix);
  flags.gitState = str(m.git_sha) ?? str(m.git_state) ?? str(source.produced_by);
  return { steps, flags };
}

/** Parse the ISMRMRD MetaAttributes XML FIRE attaches to each image:
 *  `<meta><name>K</name><value>v1</value><value>v2</value></meta>...`. */
export function parseIsmrmrdMeta(xml: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const metaRe = /<meta>([\s\S]*?)<\/meta>/g;
  for (const m of xml.matchAll(metaRe)) {
    const name = m[1].match(/<name>([^<]*)<\/name>/)?.[1]?.trim();
    if (!name) continue;
    const values = [...m[1].matchAll(/<value>([^<]*)<\/value>/g)].map((v) => v[1].trim());
    out.set(name, values);
  }
  return out;
}

/** The pipeline version the ImageComments carry: "... | Deep-CRT-MRSI-<v>". */
export function versionFromImageComments(comments: string | undefined): string | undefined {
  const m = comments?.match(/Deep-CRT-MRSI-([^\s|]+)/);
  return m ? `Deep-CRT-MRSI ${m[1]}` : undefined;
}

const HISTORY_DETAILS: Record<string, string> = {
  ICE: "scanner reconstruction",
  FIRE: "MRSI pipeline add-in",
  WALINET: "water and lipid removal",
  L2: "lipid suppression",
};

export function fromDicom(d: DicomProvenanceFields | null | undefined): SourceRecord {
  if (!d) return { steps: [], flags: {} };
  const flags: ProvenanceFlags = {};
  const history = d.processingHistory ?? [];
  const steps: ProcessingStep[] = history
    .filter((t) => t && t.toLowerCase() !== "none")
    .map((t) => ({ method: t, details: HISTORY_DETAILS[t.toUpperCase()] }));
  if (history.some((t) => t.toUpperCase() === "WALINET")) flags.waterLipidRemoval = "WALINET";
  else if (history.some((t) => t.toUpperCase() === "L2")) flags.waterLipidRemoval = "L2";
  else if (history.length > 0) flags.waterLipidRemoval = "none";
  flags.pipelineVersion =
    versionFromImageComments(d.pipelineImageComments) ??
    versionFromImageComments(d.imageComments) ??
    // The version tag also rides on the history list in older builds.
    history.map(versionFromImageComments).find((v) => v);
  return { steps, flags };
}

/** What the series-name grammar `<met>[/tCr|_crlb|_sd][_walinet|_L2][_phive|_spreg]`
 *  says on its own. Absence of a suppression suffix means none was applied. */
export function fromNames(names: string[] | undefined): SourceRecord {
  const flags: ProvenanceFlags = {};
  if (!names || names.length === 0) return { steps: [], flags };
  const has = (re: RegExp) => names.some((n) => re.test(n));
  if (has(/_walinet(?:_|$)/)) flags.waterLipidRemoval = "WALINET";
  else if (has(/_L2(?:_|$)/)) flags.waterLipidRemoval = "L2";
  else flags.waterLipidRemoval = "none";
  if (has(/_phive(?:_|$)/)) flags.fitter = "dlfit";
  else if (has(/_spreg(?:_|$)/)) flags.fitter = "gpufit";
  // Only gpufit writes a posterior SD; a CRLB can come from either fitter.
  else if (has(/_sd(?:_|$)/)) flags.fitter = "gpufit";
  return { steps: [], flags };
}

export function buildProvenance(inputs: ProvenanceInputs): ProvenanceRecord {
  // In precedence order: a later source only fills what earlier ones left open.
  const meta = fromMetaJson(inputs.metaJson);
  if (inputs.variant && !suppressionIs(meta.flags.waterLipidRemoval, inputs.variant)) {
    meta.flags.waterLipidRemoval = undefined;
  }
  const parts: [ProvenanceSource, SourceRecord][] = [
    ["nifti-mrs", fromNiftiMrs(inputs.niftiMrs)],
    ["meta.json", meta],
    ["dicom", fromDicom(inputs.dicom)],
    ["name", fromNames(inputs.names)],
  ];
  const flags: ProvenanceFlags = {};
  let steps: ProcessingStep[] = [];
  let source: ProvenanceSource | null = null;
  for (const [src, part] of parts) {
    let contributed = false;
    for (const key of Object.keys(FLAG_LABELS) as (keyof ProvenanceFlags)[]) {
      const v = part.flags[key];
      if (v === undefined || flags[key] !== undefined) continue;
      (flags as Record<string, unknown>)[key] = v;
      contributed = true;
    }
    if (steps.length === 0 && part.steps.length > 0) {
      steps = part.steps;
      contributed = true;
    }
    if (contributed && source === null) source = src;
  }
  const notRecorded = (Object.keys(FLAG_LABELS) as (keyof ProvenanceFlags)[])
    .filter((k) => flags[k] === undefined)
    .map((k) => FLAG_LABELS[k]);
  return { source: source ?? "name", steps, flags, notRecorded };
}

function suppressionIs(value: string | undefined, variant: Variant): boolean {
  if (value === undefined) return true;
  if (variant === "walinet") return value.startsWith("WALINET");
  if (variant === "L2") return value.startsWith("L2");
  return value === "none";
}

/** True when at least one source said something. */
export function hasProvenance(rec: ProvenanceRecord | null | undefined): boolean {
  if (!rec) return false;
  return rec.steps.length > 0 || Object.values(rec.flags).some((v) => v !== undefined);
}

export const PROVENANCE_SOURCE_LABELS: Record<ProvenanceSource, string> = {
  "nifti-mrs": "NIfTI-MRS header",
  "meta.json": "meta.json",
  dicom: "DICOM tags",
  name: "series names",
};
