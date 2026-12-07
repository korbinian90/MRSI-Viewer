// LCModel .coord ingest.
//
// LCModel writes one .coord per fitted voxel: the ppm axis, the phased data,
// the fit, the spline baseline and one curve per metabolite it kept, plus the
// concentration table and the misc lines (FWHM, S/N, shift, phase) shown beside
// the plot. Every block is preceded by its own count and the numbers wrap at
// ten per line, so blocks are read by token count, never by line count.
//
// NY comes from the file. It follows PPMST/PPMEND, DELTAT and the basis set, so
// a length assumed from one study plots the next one truncated or misaligned.
//
// The trailing table of input changes echoes the control parameters LCModel ran
// with, wrapped at a fixed column. PPMST/PPMEND bound the fitted ppm range and
// HZPPPM/DELTAT give the field strength and the acquisition dwell time; none of
// them appear anywhere else in the file.

/** One row of the concentration table. */
export interface CoordConcentration {
  name: string;
  /** Concentration in LCModel's institutional units. NaN for a cell this parser
   *  could not read, e.g. LCModel's `********` overflow marker. */
  conc: number;
  /** Cramer-Rao lower bound in percent; 999 marks an unquantified metabolite. */
  sdPercent: number;
  /** The `/Cr` column. NaN when the row carries no such column. */
  ratio: number;
}

/** Control parameters from the trailing table of input changes, null per field
 *  when this file does not carry them. */
export interface CoordFooter {
  /** HZPPPM: the spectrometer frequency, in MHz. */
  spectrometerFrequencyMhz: number | null;
  /** DELTAT: the ACQUISITION dwell time, in seconds. It describes the FID that
   *  was fitted, not the ppm grid the curves are written on. */
  acquisitionDwellS: number | null;
  /** PPMST / PPMEND: the ends of the range LCModel fitted. */
  ppmStart: number | null;
  ppmEnd: number | null;
}

/** One metabolite's contribution to the fit, on the file's ppm axis. */
export interface CoordMetaboliteCurve {
  name: string;
  conc: number;
  values: Float64Array;
}

export interface LcmodelCoord {
  /** Line 2 of the file, e.g. "NoName_x07_y07_z03". */
  voxelName: string;
  /** 1-based indices parsed from `voxelName`, null when it carries none. */
  voxel: { x: number; y: number; z: number } | null;
  /** Points per spectrum (NY), as declared by the ppm-axis header. */
  ny: number;
  /** Descending ppm axis. */
  ppm: Float64Array;
  /** Phased data, fit and spline baseline, all NY samples on `ppm`. */
  data: Float64Array;
  fit: Float64Array;
  baseline: Float64Array;
  concentrations: CoordConcentration[];
  /** One line per concentration row that could not be read. The curves are
   *  unaffected, so these are reported, not fatal. */
  concentrationWarnings: string[];
  /** Misc output table, free text (FWHM, S/N, data shift, phase, knots). */
  misc: string[];
  metabolites: CoordMetaboliteCurve[];
  footer: CoordFooter;
}

/**
 * Parse an LCModel .coord file.
 *
 * Throws naming the offending section when a CURVE is malformed rather than
 * returning a partly filled result: a spectrum plotted from a truncated block
 * looks plausible and is wrong, which is worse than a viewer that refuses the
 * file. The concentration table is not a curve and nothing plots it, so a row
 * this parser cannot read is reported in `concentrationWarnings` and costs the
 * voxel nothing.
 */
export function parseCoord(text: string): LcmodelCoord {
  const cur: Cursor = { lines: text.split(/\r?\n/), i: 0 };
  if (cur.lines.length < 3) throw new Error("lcmodel: too short to be a .coord file");
  const voxelName = cur.lines[1].trim();
  cur.i = 2;

  const concentrations = readConcentrationTable(cur);
  const misc = readMiscTable(cur);

  const ny = Number(seekHeader(cur, /^\s*(\d+)\s+points on ppm-axis/, "points on ppm-axis")[1]);
  if (!Number.isInteger(ny) || ny <= 0) {
    throw new Error(`lcmodel: ppm-axis header declares ${ny} points`);
  }
  const ppm = readFloats(cur, ny, "ppm axis");
  seekHeader(cur, /phased data points follow/, "NY phased data points follow");
  const data = readFloats(cur, ny, "phased data");
  seekHeader(cur, /points of the fit to the data follow/, "NY points of the fit to the data follow");
  const fit = readFloats(cur, ny, "fit");
  seekHeader(cur, /background values follow/, "NY background values follow");
  const baseline = readFloats(cur, ny, "background");
  const metabolites = readMetaboliteCurves(cur, ny);

  return {
    voxelName,
    voxel: parseVoxelName(voxelName),
    ny,
    ppm,
    data,
    fit,
    baseline,
    concentrations: concentrations.rows,
    concentrationWarnings: concentrations.warnings,
    misc,
    metabolites,
    footer: readFooter(cur),
  };
}

/** FWHM (ppm) and S/N from the misc output table, null where a line gives none. */
export function coordQuality(misc: string[]): { fwhmPpm: number | null; snr: number | null } {
  const text = misc.join(" ");
  const num = (re: RegExp): number | null => {
    const m = re.exec(text);
    const v = m ? Number(m[1]) : NaN;
    return Number.isFinite(v) ? v : null;
  };
  return {
    fwhmPpm: num(/FWHM\s*=\s*([\d.eE+-]+)\s*ppm/),
    snr: num(/S\/N\s*=\s*([\d.eE+-]+)/),
  };
}

/**
 * Voxel indices from an LCModel output name: "NoName_x07_y07_z03" -> 7, 7, 3.
 * Indices are 1-based, as LCModel writes them. A filename or full path works
 * too; anything without the `_x_y_z` triple returns null.
 */
export function parseVoxelName(name: string): { x: number; y: number; z: number } | null {
  const m = /_x(\d+)_y(\d+)_z(\d+)/i.exec(name);
  if (!m) return null;
  return { x: Number(m[1]), y: Number(m[2]), z: Number(m[3]) };
}

/** Line cursor shared by the section readers. */
interface Cursor {
  lines: string[];
  i: number;
}

/** Advance to just past the first line matching `pattern`. */
function seekHeader(cur: Cursor, pattern: RegExp, section: string): RegExpExecArray {
  while (cur.i < cur.lines.length) {
    const m = pattern.exec(cur.lines[cur.i++]);
    if (m) return m;
  }
  throw new Error(`lcmodel: missing the "${section}" section`);
}

/** Read `count` whitespace-separated floats, however they wrap across lines. */
function readFloats(cur: Cursor, count: number, section: string): Float64Array {
  const out = new Float64Array(count);
  let n = 0;
  while (n < count && cur.i < cur.lines.length) {
    const tokens = cur.lines[cur.i]
      .trim()
      .split(/\s+/)
      .filter((t) => t.length > 0);
    // A line opening with text is the next section, i.e. this block ran short.
    if (tokens.length > 0 && !Number.isFinite(Number(tokens[0]))) break;
    cur.i++;
    for (const t of tokens) {
      if (n === count) {
        throw new Error(`lcmodel: ${section} holds more than the declared ${count} values`);
      }
      const v = Number(t);
      if (!Number.isFinite(v)) {
        throw new Error(`lcmodel: ${section} holds a non-numeric value "${t}"`);
      }
      out[n++] = v;
    }
  }
  if (n < count) {
    throw new Error(`lcmodel: ${section} is truncated (expected ${count} values, found ${n})`);
  }
  return out;
}

/**
 * The declared line count includes the column header, so it is NCONC+1.
 *
 * Rows are read leniently. LCModel writes `********` when a concentration
 * overflows its field width and drops the `/Cr` column when there is no
 * creatine to divide by, and neither says anything about the curves further
 * down the file. An unreadable cell becomes NaN and an unreadable row becomes a
 * warning, so a quirk here never costs the voxel its spectrum. The line count
 * is still authoritative: every declared row is consumed so the sections after
 * it stay aligned.
 */
function readConcentrationTable(cur: Cursor): {
  rows: CoordConcentration[];
  warnings: string[];
} {
  const n = Number(seekHeader(cur, /^\s*(\d+)\s+lines in following concentration table/, "concentration table")[1]);
  cur.i++; // "Conc.  %SD   /Cr    Metabolite"
  const rows: CoordConcentration[] = [];
  const warnings: string[] = [];
  for (let k = 1; k < n; k++) {
    if (cur.i >= cur.lines.length) {
      throw new Error(`lcmodel: concentration table is truncated ` + `(expected ${n - 1} rows, found ${k - 1})`);
    }
    const line = cur.lines[cur.i++];
    const full = /^\s*(\S+)\s+(\S+)%\s+(\S+)\s+(\S+)\s*$/.exec(line);
    const noRatio = full ? null : /^\s*(\S+)\s+(\S+)%\s+(\S+)\s*$/.exec(line);
    if (full) {
      rows.push({
        name: full[4],
        conc: Number(full[1]),
        sdPercent: Number(full[2]),
        ratio: Number(full[3]),
      });
    } else if (noRatio) {
      rows.push({
        name: noRatio[3],
        conc: Number(noRatio[1]),
        sdPercent: Number(noRatio[2]),
        ratio: NaN,
      });
    } else {
      warnings.push(`unreadable concentration row "${line.trim()}"`);
    }
  }
  return { rows, warnings };
}

function readMiscTable(cur: Cursor): string[] {
  const n = Number(seekHeader(cur, /^\s*(\d+)\s+lines in following misc\. output table/, "misc. output table")[1]);
  const out: string[] = [];
  for (let k = 0; k < n; k++) {
    if (cur.i >= cur.lines.length) {
      throw new Error(`lcmodel: misc. output table is truncated (expected ${n} lines, found ${out.length})`);
    }
    out.push(cur.lines[cur.i++].trim());
  }
  return out;
}

/** Read metabolite blocks until a line that is not one, which is the file's
 *  trailing diagnostic / input-change tables. */
function readMetaboliteCurves(cur: Cursor, ny: number): CoordMetaboliteCurve[] {
  const out: CoordMetaboliteCurve[] = [];
  while (cur.i < cur.lines.length) {
    const line = cur.lines[cur.i];
    if (line.trim().length === 0) {
      cur.i++;
      continue;
    }
    const m = /^\s*(\S+)\s+Conc\.\s*=\s*(\S+)\s*$/.exec(line);
    if (!m) break;
    cur.i++;
    out.push({
      name: m[1],
      conc: Number(m[2]),
      values: readFloats(cur, ny, `${m[1]} curve`),
    });
  }
  return out;
}

/**
 * Control parameters from everything after the curves.
 *
 * LCModel hard-wraps that table at a fixed column and continues the value on
 * the next line (`... NUNFIL` / `   =840`), so line-oriented matching misses
 * whatever wrapped. Collapsing the whitespace first makes every entry one
 * token run, and each key is looked up by name rather than by position.
 */
function readFooter(cur: Cursor): CoordFooter {
  const tail = cur.lines.slice(cur.i).join(" ").replace(/\s+/g, " ");
  const num = (key: RegExp): number | null => {
    const m = key.exec(tail);
    if (!m) return null;
    const v = Number(m[1]);
    return Number.isFinite(v) ? v : null;
  };
  return {
    spectrometerFrequencyMhz: num(/HZPPPM\s*=\s*([\d.eE+-]+)/),
    acquisitionDwellS: num(/DELTAT\s*=\s*([\d.eE+-]+)/),
    ppmStart: num(/PPMST\s*=\s*([\d.eE+-]+)/),
    ppmEnd: num(/PPMEND\s*=\s*([\d.eE+-]+)/),
  };
}
