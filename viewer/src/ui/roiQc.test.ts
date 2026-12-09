import { describe, expect, it } from "vitest";
import type { LcmodelVoxelQuality } from "../ingest/lcmodelStudy";
import { LCMODEL_CRITERIA, mapCriterionSource, roiQcTable, type QcCriterionSource } from "./roiQc";
import { lcmodelQcTable, QC_QUANTITIES, qcMapSet, type QcQuantity, type QcTable, type QcValue } from "./voxelQc";

const v = (value: number, unit = ""): QcValue => ({ value, unit });

/** A voxel's table: per metabolite its amplitude and uncertainty (null: none), and the SNR. */
function voxel(
  rows: Record<string, [number | null, number | null]>,
  snr: number | null = null,
  unc: "crlb" | "sd" = "crlb",
): QcTable {
  return {
    rows: Object.entries(rows).map(([met, [amp, u]]) => {
      const values = Object.fromEntries(QC_QUANTITIES.map((q) => [q, null])) as unknown as Record<
        QcQuantity,
        QcValue | null
      >;
      values.amp = amp === null ? null : v(amp);
      values[unc] = u === null ? null : v(u, "%");
      return { met, values };
    }),
    columns: ["amp", unc],
    snr: snr === null ? null : v(snr),
    linewidth: null,
    headings: {},
    errors: [],
  };
}

const SOURCE: QcCriterionSource = { uncertainty: () => "crlb", snr: true, linewidth: false };

describe("roiQcTable", () => {
  const voxels = [
    voxel({ NAA: [10, 5], Cr: [4, 30] }, 8),
    voxel({ NAA: [12, 25], Cr: [6, 10] }, 2),
    voxel({ NAA: [14, 15], Cr: [null, null] }, 9),
    voxel({ NAA: [null, null], Cr: [null, null] }, 9),
    null,
  ];

  it("takes mean and sample SD per row over the voxels with a value, in the voxel tables' order", () => {
    const t = roiQcTable(voxels, SOURCE, [])!;
    expect(t.rows.map((r) => r.met)).toEqual(["NAA", "Cr"]);
    const naa = t.rows[0];
    expect(naa.values.amp!.value).toBeCloseTo(12);
    expect(naa.values.amp!.sd).toBeCloseTo(2);
    expect(naa.values.crlb).toMatchObject({ value: 15, unit: "%" });
    expect(naa.n).toBe(3);
    // Cr has a value at two voxels only.
    expect(t.rows[1].values.amp!.value).toBeCloseTo(5);
    expect(t.rows[1].n).toBe(2);
    expect(t.rows[1].values.ratio).toBeNull();
    // The voxel without any value and the one outside the maps do not count.
    expect(t.region).toEqual({ kept: 3, withData: 3 });
    expect(t.snr!.value).toBeCloseTo(19 / 3);
    expect(t.columns).toEqual(["amp", "crlb"]);
  });

  it("cuts each row by its own uncertainty", () => {
    const t = roiQcTable(voxels, SOURCE, [{ criterion: "crlb", limit: 20 }])!;
    // NAA keeps voxels 0 and 2, Cr voxel 1.
    expect(t.rows[0].n).toBe(2);
    expect(t.rows[0].values.amp!.value).toBeCloseTo(12);
    expect(t.rows[1].n).toBe(1);
    expect(t.rows[1].values.amp!.value).toBe(6);
    expect(Number.isNaN(t.rows[1].values.amp!.sd)).toBe(true);
    // The uncertainty limit is per row; the shared count stays.
    expect(t.region).toEqual({ kept: 3, withData: 3 });
  });

  it("drops a voxel from every row on a shared limit, and a voxel without the value fails", () => {
    const t = roiQcTable([...voxels, voxel({ NAA: [100, 1] }, null)], SOURCE, [{ criterion: "snr", limit: 3 }])!;
    expect(t.region).toEqual({ kept: 2, withData: 4 });
    expect(t.rows[0].values.amp!.value).toBeCloseTo(12);
    expect(t.rows[1].values.amp!.value).toBe(4);
    expect(t.snr!.value).toBeCloseTo(8.5);
  });

  it("counts the voxels by SNR where the source has no metabolite rows", () => {
    const t = roiQcTable([voxel({}, 4), voxel({}, 6), voxel({}, null)], SOURCE, [])!;
    expect(t.region).toEqual({ kept: 2, withData: 2 });
    expect(t.snr!.value).toBeCloseTo(5);
  });

  it("does not cut on a criterion the source has no map for", () => {
    const noUnc = { ...SOURCE, uncertainty: () => null };
    expect(roiQcTable(voxels, noUnc, [{ criterion: "crlb", limit: 1 }])!.rows[0].n).toBe(3);
    const noSnr = { ...SOURCE, snr: false };
    expect(roiQcTable(voxels, noSnr, [{ criterion: "snr", limit: 100 }])!.region!.kept).toBe(3);
  });

  it("reads the SD column where that is the row's uncertainty", () => {
    const sdVoxels = [voxel({ NAA: [10, 5] }, 9, "sd"), voxel({ NAA: [20, 50] }, 9, "sd")];
    const source = mapCriterionSource(
      qcMapSet([
        { name: "NAA", label: "NAA" },
        { name: "NAA_sd", label: "NAA_SD" },
      ]),
    );
    expect(source.uncertainty("NAA")).toBe("sd");
    const t = roiQcTable(sdVoxels, source, [{ criterion: "crlb", limit: 20 }])!;
    expect(t.rows[0].n).toBe(1);
    expect(t.rows[0].values.sd!.value).toBe(5);
  });

  it("is null for a region without a voxel table", () => {
    expect(roiQcTable([null, null], SOURCE, [])).toBeNull();
  });
});

describe("mapCriterionSource", () => {
  it("pairs each metabolite with its CRLB, else its SD, as the overlay's cut does", () => {
    const s = mapCriterionSource(
      qcMapSet([
        { name: "NAA", label: "NAA" },
        { name: "NAA_crlb", label: "NAA_CRLB" },
        { name: "NAA_sd", label: "NAA_SD" },
        { name: "Cr/tCr", label: "Cr/tCr" },
        { name: "SNR", label: "SNR" },
      ]),
    );
    expect(s.uncertainty("NAA")).toBe("crlb");
    expect(s.uncertainty("Cr")).toBeNull();
    expect([s.snr, s.linewidth]).toEqual([true, false]);
  });
});

describe("roiQcTable of LCModel voxels", () => {
  it("averages the voxels' LCModel tables and cuts on %SD", () => {
    const q = (conc: number, sdPercent: number): LcmodelVoxelQuality => ({
      concentrations: [{ name: "NAA", conc, ratio: conc / 5, sdPercent }],
      snr: 10,
      fwhmPpm: 0.05,
    });
    const tables = [q(10, 5), q(20, 50), null].map((x) => x && lcmodelQcTable(x));
    const t = roiQcTable(tables, LCMODEL_CRITERIA, [{ criterion: "crlb", limit: 20 }])!;
    expect(t.headings.amp).toBe("Conc.");
    expect(t.rows[0].values.amp!.value).toBe(10);
    expect(t.rows[0].n).toBe(1);
    expect(t.region).toEqual({ kept: 2, withData: 2 });
  });
});
