// The quality table over a region of interest: per metabolite and quantity the
// mean and SD of the voxels' tables, each row cut at the thresholds by its own
// uncertainty and the shared SNR and linewidth.

import { meanSd } from "../ingest/roi";
import { criterionMaps, passesLimit, type ActiveLimit } from "./qcThreshold";
import { QC_QUANTITIES, type QcMapSet, type QcQuantity, type QcRow, type QcTable, type QcValue } from "./voxelQc";

/** Which value of a voxel's table each criterion reads: per metabolite its
 *  uncertainty column, and whether the source has SNR and linewidth. A
 *  criterion without one does not cut, as on the overlay. */
export interface QcCriterionSource {
  uncertainty: (met: string) => "crlb" | "sd" | null;
  snr: boolean;
  linewidth: boolean;
}

/** The criteria of a source's maps, paired as the overlay's cut pairs them (criterionMaps). */
export function mapCriterionSource(set: QcMapSet): QcCriterionSource {
  const unc = new Map(
    set.metabolites.map((m) => {
      const q = criterionMaps(set, Object.values(m.maps)[0] ?? "").crlb?.quantity;
      return [m.met, q === "crlb" || q === "sd" ? q : null];
    }),
  );
  return { uncertainty: (met) => unc.get(met) ?? null, snr: set.snr !== null, linewidth: set.linewidth !== null };
}

/** LCModel's table: %SD in the CRLB column, S/N and FWHM. */
export const LCMODEL_CRITERIA: QcCriterionSource = { uncertainty: () => "crlb", snr: true, linewidth: true };

/** Whether a voxel passes `limits`; with `row`, its uncertainty limit too. A
 *  value the source has a map for but not at the voxel fails. */
function passes(t: QcTable, row: QcRow | null, source: QcCriterionSource, limits: readonly ActiveLimit[]): boolean {
  return limits.every(({ criterion, limit }) => {
    let v: QcValue | null;
    if (criterion === "crlb") {
      const q = row && source.uncertainty(row.met);
      if (!q) return true;
      v = row.values[q];
    } else {
      if (!source[criterion]) return true;
      v = t[criterion];
    }
    return v !== null && passesLimit(criterion, v.value, limit);
  });
}

const hasValue = (row: QcRow) => QC_QUANTITIES.some((q) => row.values[q] !== null);

function stat(values: QcValue[]): QcValue | null {
  const s = meanSd(values.map((v) => v.value));
  return s && { value: s.mean, sd: s.sd, unit: values[0].unit };
}

/**
 * The table over a region from the tables of its voxels (null: none there).
 * A voxel counts where any metabolite has a value; SNR and linewidth limits
 * drop it from every row, and each row also drops the voxels its own
 * uncertainty fails. Rows keep the order of the voxel tables.
 */
export function roiQcTable(
  voxels: readonly (QcTable | null)[],
  source: QcCriterionSource,
  limits: readonly ActiveLimit[],
): QcTable | null {
  const first = voxels.find((t) => t !== null);
  if (!first) return null;
  // A source with only SNR or linewidth maps has no rows; its voxels count by those.
  const hasData = (t: QcTable) => (t.rows.length > 0 ? t.rows.some(hasValue) : t.snr !== null || t.linewidth !== null);
  const withData = voxels.filter((t): t is QcTable => t !== null && hasData(t));
  const kept = withData.filter((t) => passes(t, null, source, limits));
  const cells = new Map<string, { values: Record<QcQuantity, QcValue[]>; n: number }>();
  for (const t of [first, ...kept])
    for (const row of t.rows)
      if (!cells.has(row.met))
        cells.set(row.met, {
          values: Object.fromEntries(QC_QUANTITIES.map((q) => [q, []])) as unknown as Record<QcQuantity, QcValue[]>,
          n: 0,
        });
  for (const t of kept)
    for (const row of t.rows) {
      if (!hasValue(row) || !passes(t, row, source, limits)) continue;
      const c = cells.get(row.met)!;
      c.n++;
      for (const q of QC_QUANTITIES) if (row.values[q]) c.values[q].push(row.values[q]);
    }
  const shared = (pick: (t: QcTable) => QcValue | null) => stat(kept.flatMap((t) => pick(t) ?? []));
  return {
    rows: [...cells].map(([met, c]) => ({
      met,
      values: Object.fromEntries(QC_QUANTITIES.map((q) => [q, stat(c.values[q])])) as Record<
        QcQuantity,
        QcValue | null
      >,
      n: c.n,
    })),
    columns: first.columns,
    snr: shared((t) => t.snr),
    linewidth: shared((t) => t.linewidth),
    headings: first.headings,
    errors: first.errors,
    region: { kept: kept.length, withData: withData.length },
  };
}
