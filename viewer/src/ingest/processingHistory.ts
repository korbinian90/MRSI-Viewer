// The per-series step record FIRE writes into ImageProcessingHistory.
//
// Current builds write, in order:
//
//   ICE | FIRE | <key>:<value> per processing step | version:<sequence description>
//
// with the steps B0, WALRUS and L2 (L2 first on its own branch, since it works
// on the uncombined channels) and fit, or the single `steps:none,<reason>` on
// series that went through no spectral step. A step that did not touch a
// series stays in the list with its reason:
//
//   B0:iMUSICAL,applied,-3.0Hz        B0:none,not-applied-no-reference
//   WALRUS:7T_Final@a1b2c3d4,297.2MHz WALRUS:off,branch
//   L2:0.1                            L2:off,already-combined
//   fit:SpatialRegu,basis=7T@297.22MHz,unc=sd
//   fit:off,unfitted-series           <key>:unknown,not-recorded
//
// Older builds wrote bare tokens only: ICE, FIRE, WALRUS or L2 where applied,
// and on maps the sequence description. Both forms parse; a key or value this
// file does not know is kept and shown as written. WALRUS was named WALINET
// before, as key and as bare token; that name reads as WALRUS.

export type StepState = "applied" | "off" | "unknown" | "none" | "unparsed";

export interface B0Detail {
  source: string;
  /** As written: applied, not-applied-disabled, not-applied-no-reference, ... */
  state: string;
  medianHz?: number;
}

export interface WalrusDetail {
  /** Model directory, e.g. 7T_Final. Undefined on the old bare token. */
  model?: string;
  /** Short hash of the weights file, or "unknown". */
  checkpoint?: string;
  /** Field the run was at, e.g. "297.2MHz", or "unknown". */
  field?: string;
}

export interface FitDetail {
  /** Outward name: PHIVE or SpatialRegu. */
  fitter: string;
  /** name@field as written, e.g. 7T@297.22MHz, or "unknown". */
  basis?: string;
  /** sd, crlb, or both. */
  uncertainty: string[];
  /** Further values, e.g. PHIVE-no-basis-at-field. */
  notes: string[];
}

export interface HistoryStep {
  /** The key as written, or the bare token of the old format. WALINET reads
   *  as WALRUS; `token` keeps it as written. */
  key: string;
  /** The whole token. */
  token: string;
  state: StepState;
  /** Why an absent step did not run, as written (branch, protocol, ...). */
  reason?: string;
  b0?: B0Detail;
  walrus?: WalrusDetail;
  /** L2 regularisation weight, when the token carries one. */
  l2Beta?: number;
  fit?: FitDetail;
}

export interface ParsedHistory {
  /** "detailed" when any token is a key:value pair, else "legacy". */
  format: "detailed" | "legacy";
  /** The bare origin tokens, ICE and FIRE. */
  origin: string[];
  steps: HistoryStep[];
  version?: string;
  tokens: string[];
}

const ORIGIN = new Set(["ICE", "FIRE"]);
/** Step names from before a rename -> the current name. */
const RENAMED: Record<string, string> = { WALINET: "WALRUS" };

/** `text` with the step names from before a rename in their current form. */
export function currentStepNames(text: string): string {
  return text.replace(/\bWALINET\b/g, "WALRUS");
}

const KEY_VALUE = /^([A-Za-z][A-Za-z0-9_+.-]*):(.*)$/;

/** Null for a missing or empty list. */
export function parseProcessingHistory(
  tokens: readonly string[] | null | undefined,
): ParsedHistory | null {
  const list = (tokens ?? []).map((t) => (t ?? "").trim()).filter((t) => t.length > 0);
  if (list.length === 0) return null;
  const isLegacyVersion = (t: string) => /^Deep-CRT-MRSI/i.test(t);
  const detailed = list.some((t) => !isLegacyVersion(t) && KEY_VALUE.test(t));
  const out: ParsedHistory = {
    format: detailed ? "detailed" : "legacy",
    origin: [],
    steps: [],
    tokens: list,
  };
  for (const token of list) {
    if (ORIGIN.has(token.toUpperCase())) {
      out.origin.push(token);
      continue;
    }
    if (isLegacyVersion(token)) {
      out.version ??= token;
      continue;
    }
    const kv = token.match(KEY_VALUE);
    if (kv) {
      if (kv[1] === "version") out.version = kv[2].trim();
      else out.steps.push(parseStep(RENAMED[kv[1]] ?? kv[1], kv[2], token));
      continue;
    }
    if (token.toLowerCase() === "none") continue;
    out.steps.push(legacyStep(token));
  }
  return out;
}

function legacyStep(token: string): HistoryStep {
  const upper = RENAMED[token.toUpperCase()] ?? token.toUpperCase();
  if (upper === "WALRUS") return { key: "WALRUS", token, state: "applied", walrus: {} };
  if (upper === "L2") return { key: "L2", token, state: "applied" };
  return { key: token, token, state: "unparsed" };
}

function parseStep(key: string, value: string, token: string): HistoryStep {
  const parts = value.split(",").map((p) => p.trim());
  const step: HistoryStep = { key, token, state: "unparsed" };
  if (parts[0] === "unknown") {
    step.state = "unknown";
    step.reason = parts.slice(1).join(",") || undefined;
    return step;
  }
  switch (key) {
    case "B0":
      return parseB0(step, parts);
    case "WALRUS":
      return parseWalrus(step, value, parts);
    case "L2":
      return parseL2(step, parts);
    case "fit":
      return parseFit(step, parts);
    case "steps":
      if (parts[0] === "none") {
        step.state = "none";
        step.reason = parts.slice(1).join(",") || undefined;
      }
      return step;
    default:
      return step;
  }
}

function offStep(step: HistoryStep, parts: string[]): HistoryStep {
  step.state = "off";
  step.reason = parts.slice(1).join(",") || undefined;
  return step;
}

function parseB0(step: HistoryStep, parts: string[]): HistoryStep {
  const [source, state, median] = parts;
  if (!source || !state) return step;
  const b0: B0Detail = { source, state };
  const hz = median?.match(/^([-+]?\d+(?:\.\d+)?(?:e[-+]?\d+)?)\s*Hz$/i);
  if (hz) b0.medianHz = Number(hz[1]);
  step.b0 = b0;
  if (state === "applied") step.state = "applied";
  else if (state.startsWith("not-applied")) {
    step.state = "off";
    step.reason = state.slice("not-applied".length).replace(/^-/, "") || undefined;
  }
  return step;
}

function parseWalrus(step: HistoryStep, value: string, parts: string[]): HistoryStep {
  if (parts[0] === "off") return offStep(step, parts);
  // model@checkpoint,field; the model is a directory name and carries neither.
  const comma = value.lastIndexOf(",");
  const head = comma >= 0 ? value.slice(0, comma) : value;
  const field = comma >= 0 ? value.slice(comma + 1).trim() : undefined;
  const at = head.lastIndexOf("@");
  const model = (at >= 0 ? head.slice(0, at) : head).trim();
  if (!model) return step;
  step.state = "applied";
  step.walrus = {
    model,
    checkpoint: at >= 0 ? head.slice(at + 1).trim() || undefined : undefined,
    field: field || undefined,
  };
  return step;
}

function parseL2(step: HistoryStep, parts: string[]): HistoryStep {
  if (parts[0] === "off") return offStep(step, parts);
  const beta = Number(parts[0]);
  if (parts.length === 1 && parts[0] !== "" && Number.isFinite(beta)) {
    step.state = "applied";
    step.l2Beta = beta;
  }
  return step;
}

function parseFit(step: HistoryStep, parts: string[]): HistoryStep {
  if (parts[0] === "off") return offStep(step, parts);
  if (!parts[0] || parts[0].includes("=")) return step;
  const fit: FitDetail = { fitter: parts[0], uncertainty: [], notes: [] };
  for (const p of parts.slice(1)) {
    const eq = p.indexOf("=");
    const k = eq >= 0 ? p.slice(0, eq) : "";
    const v = eq >= 0 ? p.slice(eq + 1) : p;
    if (k === "basis") fit.basis = v;
    else if (k === "unc") fit.uncertainty = v.split("+").filter(Boolean);
    else fit.notes.push(p);
  }
  step.state = "applied";
  step.fit = fit;
  return step;
}

// --- plain words -----------------------------------------------------------

export interface StepText {
  label: string;
  text: string;
  /** True when the step did not run on this series, or its record is missing. */
  absent: boolean;
}

const STEP_LABELS: Record<string, string> = {
  B0: "B0 correction",
  WALRUS: "Water and lipid removal",
  L2: "Lipid suppression (L2)",
  fit: "Spectral fitting",
  steps: "Processing",
};

const OFF_REASONS: Record<string, Record<string, string>> = {
  WALRUS: {
    protocol: "not requested by the scan protocol",
    config: "not enabled in the pipeline configuration",
    request: "switched off by request",
  },
  L2: {
    "already-combined": "skipped, the input was already coil-combined",
  },
  fit: {
    protocol: "fitting is switched off in the scan protocol",
    config: "fitting is switched off in the pipeline configuration",
    "unfitted-series": "this is a spectrum before fitting, no fitter produced it",
  },
  B0: {
    disabled: "correction switched off",
    "no-reference": "no reference scan to measure the field from",
  },
};

const SHARED_REASONS: Record<string, string> = {
  branch: "this series comes from another branch of the run",
  "not-recorded": "not recorded by the pipeline",
};

const NO_STEP_REASONS: Record<string, string> = {
  "reference-image": "a reference image, the spectral steps do not apply",
  "measured-map": "a measured field map, the spectral steps do not apply",
};

const UNCERTAINTY_WORDS: Record<string, string> = {
  sd: "posterior SD",
  crlb: "CRLB",
};

function reasonWords(key: string, reason: string | undefined): string | undefined {
  if (!reason) return undefined;
  return OFF_REASONS[key]?.[reason] ?? SHARED_REASONS[reason] ?? reason;
}

/** "297.22MHz" -> "297.22 MHz", "-3.0Hz" -> "-3.0 Hz". */
function spaceUnit(v: string): string {
  return v.replace(/^([-+]?[\d.]+(?:e[-+]?\d+)?)(M?Hz)$/i, "$1 $2");
}

/** "7T@297.22MHz" -> "7T at 297.22 MHz". */
export function basisWords(basis: string | undefined): string {
  if (!basis || basis === "unknown") return "basis not recorded";
  const at = basis.lastIndexOf("@");
  if (at < 0) return `basis ${basis}`;
  return `basis ${basis.slice(0, at)} at ${spaceUnit(basis.slice(at + 1))}`;
}

function noteWords(note: string): string {
  const dropped = note.match(/^(.+)-no-basis-at-field$/);
  if (dropped) return `${dropped[1]} was requested too, but has no basis set at this field`;
  return note;
}

function hz(v: number): string {
  return `${v.toFixed(1)} Hz`;
}

/** One step as the panel shows it. */
export function describeStep(step: HistoryStep): StepText {
  const label = STEP_LABELS[step.key] ?? step.key;
  const value = step.token.includes(":") ? step.token.slice(step.token.indexOf(":") + 1) : "";

  if (step.state === "unparsed") {
    return { label, text: value, absent: false };
  }
  if (step.state === "unknown") {
    return { label, text: reasonWords(step.key, step.reason ?? "not-recorded")!, absent: true };
  }
  if (step.state === "none") {
    const why = step.reason ? (NO_STEP_REASONS[step.reason] ?? step.reason) : undefined;
    return { label, text: why ? `none: ${why}` : "none", absent: true };
  }

  switch (step.key) {
    case "B0":
      return { label, ...b0Words(step), absent: step.state !== "applied" };
    case "WALRUS": {
      if (step.state === "off") return { label, text: offWords(step), absent: true };
      const w = step.walrus ?? {};
      if (!w.model) return { label, text: "WALRUS, model not recorded", absent: false };
      const parts = [`WALRUS model ${w.model}`];
      parts.push(
        !w.checkpoint || w.checkpoint === "unknown"
          ? "weights not identified"
          : `weights ${w.checkpoint}`,
      );
      if (w.field && w.field !== "unknown") parts.push(`at ${spaceUnit(w.field)}`);
      else parts.push("field not recorded");
      return { label, text: parts.join(", "), absent: false };
    }
    case "L2": {
      if (step.state === "off") {
        // A bare "L2:off" is a zero weight: nobody asked for it.
        const text = step.reason ? offWords(step) : "not applied, not requested";
        return { label, text, absent: true };
      }
      const text = step.l2Beta === undefined ? "applied, weight not recorded" : `applied, beta ${step.l2Beta}`;
      return { label, text, absent: false };
    }
    case "fit": {
      if (step.state === "off") return { label, text: offWords(step), absent: true };
      const f = step.fit!;
      const parts = [f.fitter, basisWords(f.basis)];
      if (f.uncertainty.length > 0) {
        parts.push(`uncertainty ${f.uncertainty.map((u) => UNCERTAINTY_WORDS[u] ?? u).join(" and ")}`);
      }
      const notes = f.notes.map(noteWords);
      return { label, text: [parts.join(", "), ...notes].join("; "), absent: false };
    }
    default:
      return { label, text: value, absent: step.state === "off" };
  }
}

function offWords(step: HistoryStep): string {
  const why = reasonWords(step.key, step.reason);
  return why ? `not applied, ${why}` : "not applied";
}

function b0Words(step: HistoryStep): { text: string } {
  const b0 = step.b0;
  if (!b0) return { text: step.token.slice(step.token.indexOf(":") + 1) };
  const median = b0.medianHz === undefined ? undefined : `median ${hz(b0.medianHz)}`;
  if (step.state === "applied") {
    if (b0.source === "caller") {
      return { text: ["applied before this pipeline", median && `measured ${median}`].filter(Boolean).join(", ") };
    }
    return { text: ["applied", `field map from ${b0.source}`, median].filter(Boolean).join(", ") };
  }
  if (step.state === "off") {
    const why = reasonWords("B0", step.reason);
    const measured =
      b0.source !== "none" ? `field map measured by ${b0.source}${median ? `, ${median}` : ""}` : median;
    return { text: ["not applied", why, measured].filter(Boolean).join(", ") };
  }
  return { text: `${b0.source}, ${b0.state}${median ? `, ${median}` : ""}` };
}

/** Origin tokens in words: "ICE, then FIRE". */
export function originWords(origin: readonly string[]): string {
  return origin.join(", then ");
}
