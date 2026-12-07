// Synthetic LCModel .coord files for tests.

/** Numbers as LCModel writes them: ten per line, wrapping. */
function block(values: number[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < values.length; i += 10) {
    out.push(
      "  " +
        values
          .slice(i, i + 10)
          .map((v) => v.toExponential(5))
          .join(" "),
    );
  }
  return out;
}

export const PPM_START = 4.2;
export const PPM_STEP = 0.1;

export interface CoordOptions {
  /** Bins in the uniform grid the axis is written on. */
  bins?: number;
  /** Inclusive bin range PPMGAP excised, which a real file's axis skips. */
  omit?: [number, number];
  /** Emit the trailing table of input changes (PPMST/PPMEND/HZPPPM/DELTAT). */
  footer?: boolean;
  /** Sample values, by position in the file. Constant `k` by default. */
  values?: (i: number) => number;
}

/** The ppm values a file carries: the uniform grid minus the excised bins,
 *  written to six decimals as LCModel does. */
export function ppmValues(o: CoordOptions): number[] {
  const bins = o.bins ?? 4;
  const out: number[] = [];
  for (let k = 0; k < bins; k++) {
    if (o.omit && k >= o.omit[0] && k <= o.omit[1]) continue;
    out.push(Number((PPM_START - k * PPM_STEP).toFixed(6)));
  }
  return out;
}

/** A minimal but structurally faithful .coord whose curves identify the voxel:
 *  data = k, fit = 10k, background = 100k. */
export function coordFile(name: string, k: number, o: CoordOptions = {}): File {
  const axis = ppmValues(o);
  const ny = axis.length;
  const bins = o.bins ?? 4;
  const value = o.values ?? (() => k);
  const lines = [
    " LCModel (Version 6.3-1R) Copyright: S.W. Provencher.",
    ` ${name}`,
    "   2 lines in following concentration table = NCONC+1",
    "    Conc.  %SD   /Cr    Metabolite",
    " 1.22E-05  85%   0.000 NAA",
    "   1 lines in following misc. output table",
    "  FWHM = 0.056 ppm    S/N =   3",
    ` ${ny} points on ppm-axis = NY`,
    ...block(axis),
    ` ${ny} phased data points follow`,
    ...block(axis.map((_, i) => value(i))),
    ` ${ny} points of the fit to the data follow`,
    ...block(axis.map((_, i) => 10 * value(i))),
    ` ${ny} background values follow`,
    ...block(axis.map((_, i) => 100 * value(i))),
    "   2 lines in following diagnostic table:",
    "   1 info      STARTV 13",
  ];
  if (o.footer) {
    lines.push(
      "   6 lines in following table of input changes:",
      ` PPMEND = ${Number((PPM_START - (bins - 1) * PPM_STEP).toFixed(6))}`,
      ` PPMST = ${PPM_START}`,
      " HZPPPM=1.000000e+02, DELTAT=1.000000e-03, NUNFIL",
      "   =840",
    );
  }
  lines.push("");
  return new File([lines.join("\n")], `${name}.coord`);
}
