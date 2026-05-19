// Classify files in a dropped folder into the categories below.
//
// Cheap path: the deep-learning MRSI FIRE pipeline produces a consistent
// Carbon-export naming convention, so we can categorise most files by name
// (no DICOM parse). The DICOM magic check is used to reject non-DICOM files
// and to fall back to SOP-class inspection for ambiguous names.

import dicomParser from "dicom-parser";

export type FileCategory =
  | "anatomical-dicom"   // T1/MPRAGE/PatrefImage/PrescanImage[_hom|_bet]
  | "map-dicom"          // EnhancedMRImage of a metabolite map / CRLB / ratio
  | "spectroscopy-dicom" // MRSpectroscopy SOP (Spectra/Fits/Baselines [+window/walinet/L2])
  | "anatomical-nifti"   // *.nii(.gz) matching anatomical naming
  | "map-nifti"          // *.nii(.gz) matching map naming
  | "spectra-nifti"      // *.nii(.gz) matching spectra naming
  | "grid-sidecar"       // *.grid.json
  | "meta-json"          // meta.json at the study root
  | "ignored";           // .ima / .IceHead / .evp / .IRIS / .dat / non-DICOM rubbish

export interface ClassifiedFile {
  file: File;
  category: FileCategory;
  /** Logical array name without the per-instance number, e.g. "NAA_walinet",
   *  "Spectra_walinet", "PrescanImage_hom". For NIfTI this is the stem; for
   *  DICOM it is derived from the filename. */
  arrayName?: string;
  /** Only populated for DICOMs when we needed to read the header. */
  sopClassUid?: string;
  /** Only populated for DICOMs when we needed to read the header. */
  seriesDescription?: string;
}

// SOP Class UIDs we care about — DICOM Part 4 + Siemens.
const SOP_ENHANCED_MR_IMAGE = "1.2.840.10008.5.1.4.1.1.4.1";
const SOP_MR_SPECTROSCOPY = "1.2.840.10008.5.1.4.1.1.4.2";

// Filename patterns. Carbon exports look like:
//   EnhancedMRImage_<protocol>_<ArrayName>_<NNNNN>.dcm
//   MRSpectroscopy_<protocol>_<ArrayName>_<NNNNN>.dcm
// where <protocol> AND <ArrayName> may both contain underscores.
//
// For MRSpectroscopy files the array name comes from a known suffix vocabulary
// (Spectra[_window][_walinet|_L2] / Fits[_walinet|_L2] / Baselines[_walinet|_L2]),
// so we anchor at the right. For EnhancedMRImage we cannot disambiguate
// without the SeriesDescription tag, so we keep the full middle as the array
// name — display layer can collapse the common protocol prefix.
const ENHANCED_PREFIX = /^EnhancedMRImage_/;
const SPECTRO_PREFIX = /^MRSpectroscopy_/;
const TRAILING_NUMBER = /_\d{1,6}\.dcm$/i;
const SPECTRO_SUFFIX = /(?:^|_)(Spectra(?:_window)?|Fits|Baselines)(_walinet|_L2)?$/;

const ANATOMICAL_NAME_TOKENS = [
  "PrescanImage",
  "PatrefImage",
  "musical",
  "prescan",
  "T1",
  "MPRAGE",
  "MP2RAGE",
  "anatomical",
];

const IGNORED_EXTENSIONS = new Set([
  ".ima",
  ".IceHead",
  ".evp",
  ".IRIS",
  ".dat",
]);

export async function classify(files: File[]): Promise<ClassifiedFile[]> {
  return Promise.all(files.map(classifyOne));
}

async function classifyOne(file: File): Promise<ClassifiedFile> {
  const ext = extension(file.name);
  if (IGNORED_EXTENSIONS.has(ext)) {
    return { file, category: "ignored" };
  }

  // Special sidecars
  if (file.name === "meta.json") return { file, category: "meta-json" };
  if (file.name.endsWith(".grid.json")) {
    return {
      file,
      category: "grid-sidecar",
      arrayName: file.name.slice(0, -".grid.json".length),
    };
  }

  // NIfTI by extension + filename pattern
  if (file.name.endsWith(".nii") || file.name.endsWith(".nii.gz")) {
    return classifyNifti(file);
  }

  // DICOM: name-based fast path, then magic byte + SOP fallback.
  if (file.name.endsWith(".dcm")) {
    const byName = classifyDicomByName(file);
    if (byName) return byName;
  }
  return classifyDicomByHeader(file);
}

function classifyNifti(file: File): ClassifiedFile {
  const stem = stripNiftiSuffix(file.name);
  if (ANATOMICAL_NAME_TOKENS.some((t) => stem.includes(t))) {
    return { file, category: "anatomical-nifti", arrayName: stem };
  }
  if (stem.startsWith("Spectra") || stem.startsWith("Fits") || stem.startsWith("Baselines")) {
    return { file, category: "spectra-nifti", arrayName: stem };
  }
  return { file, category: "map-nifti", arrayName: stem };
}

function classifyDicomByName(file: File): ClassifiedFile | null {
  if (file.name.startsWith("EnhancedMRImage_")) {
    const arrayName = file.name
      .replace(ENHANCED_PREFIX, "")
      .replace(TRAILING_NUMBER, "");
    const category: FileCategory = ANATOMICAL_NAME_TOKENS.some((t) =>
      arrayName.includes(t),
    )
      ? "anatomical-dicom"
      : "map-dicom";
    return { file, category, arrayName };
  }
  if (file.name.startsWith("MRSpectroscopy_")) {
    const stem = file.name
      .replace(SPECTRO_PREFIX, "")
      .replace(TRAILING_NUMBER, "");
    // Pin to the known suffix vocabulary so callers get "Spectra_walinet",
    // not "csi_fid_SampleCrt_v1_Dev_Spectra_walinet".
    const m = stem.match(SPECTRO_SUFFIX);
    const arrayName = m ? m[1] + (m[2] ?? "") : stem;
    return { file, category: "spectroscopy-dicom", arrayName };
  }
  return null;
}

/** Find the longest common prefix shared by a list of names (token-aware). */
export function commonPrefix(names: string[]): string {
  if (names.length === 0) return "";
  const tokens = names.map((n) => n.split("_"));
  const first = tokens[0];
  let i = 0;
  outer: for (; i < first.length; i++) {
    for (let j = 1; j < tokens.length; j++) {
      if (tokens[j][i] !== first[i]) break outer;
    }
  }
  return first.slice(0, i).join("_") + (i > 0 ? "_" : "");
}

/** Strip a common prefix for display. No-op if prefix isn't present. */
export function stripPrefix(name: string, prefix: string): string {
  return prefix && name.startsWith(prefix) ? name.slice(prefix.length) : name;
}

async function classifyDicomByHeader(file: File): Promise<ClassifiedFile> {
  const header = new Uint8Array(await file.slice(0, 4096).arrayBuffer());
  if (!isDicom(header)) return { file, category: "ignored" };

  let sopClassUid = "";
  let seriesDescription = "";
  try {
    const ds = dicomParser.parseDicom(header, { untilTag: "x0020000e" });
    sopClassUid = ds.string("x00080016") ?? "";
    seriesDescription = ds.string("x0008103e") ?? "";
  } catch {
    // Partial parse may fail if the header window is too small — fall through.
  }

  if (sopClassUid === SOP_MR_SPECTROSCOPY) {
    return {
      file,
      category: "spectroscopy-dicom",
      arrayName: seriesDescription || undefined,
      sopClassUid,
      seriesDescription,
    };
  }
  if (sopClassUid === SOP_ENHANCED_MR_IMAGE) {
    const isAnatomical = ANATOMICAL_NAME_TOKENS.some((t) =>
      seriesDescription.includes(t),
    );
    return {
      file,
      category: isAnatomical ? "anatomical-dicom" : "map-dicom",
      arrayName: seriesDescription || undefined,
      sopClassUid,
      seriesDescription,
    };
  }
  return { file, category: "ignored", sopClassUid, seriesDescription };
}

function isDicom(header: Uint8Array): boolean {
  if (header.length < 132) return false;
  return (
    header[128] === 0x44 && // 'D'
    header[129] === 0x49 && // 'I'
    header[130] === 0x43 && // 'C'
    header[131] === 0x4d    // 'M'
  );
}

function extension(name: string): string {
  const idx = name.lastIndexOf(".");
  return idx < 0 ? "" : name.slice(idx);
}

function stripNiftiSuffix(name: string): string {
  if (name.endsWith(".nii.gz")) return name.slice(0, -".nii.gz".length);
  if (name.endsWith(".nii")) return name.slice(0, -".nii".length);
  return name;
}

// ----- Grouping helpers ------------------------------------------------------

/** Bucket classified files by category for convenient consumption by the UI. */
export interface ClassifiedStudy {
  anatomicals: Map<string, ClassifiedFile[]>; // arrayName -> file(s)
  maps: Map<string, ClassifiedFile[]>;
  spectra: Map<string, ClassifiedFile[]>;
  gridSidecars: Map<string, ClassifiedFile>; // arrayName -> sidecar
  metaJson: ClassifiedFile | null;
  ignored: number;
}

export function group(classified: ClassifiedFile[]): ClassifiedStudy {
  const study: ClassifiedStudy = {
    anatomicals: new Map(),
    maps: new Map(),
    spectra: new Map(),
    gridSidecars: new Map(),
    metaJson: null,
    ignored: 0,
  };
  for (const cf of classified) {
    switch (cf.category) {
      case "anatomical-dicom":
      case "anatomical-nifti":
        pushTo(study.anatomicals, cf.arrayName ?? "anatomical", cf);
        break;
      case "map-dicom":
      case "map-nifti":
        pushTo(study.maps, cf.arrayName ?? "map", cf);
        break;
      case "spectroscopy-dicom":
      case "spectra-nifti":
        pushTo(study.spectra, cf.arrayName ?? "spectra", cf);
        break;
      case "grid-sidecar":
        if (cf.arrayName) study.gridSidecars.set(cf.arrayName, cf);
        break;
      case "meta-json":
        study.metaJson = cf;
        break;
      case "ignored":
        study.ignored++;
        break;
    }
  }
  return study;
}

function pushTo<K, V>(m: Map<K, V[]>, k: K, v: V): void {
  const arr = m.get(k);
  if (arr) arr.push(v);
  else m.set(k, [v]);
}
