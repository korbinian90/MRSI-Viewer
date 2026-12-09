import { describe, it, expect } from "vitest";
import { invertAffine4, type Vec3 } from "./affine";
import type { GridGeometry, SpectraCube } from "./spectra";
import { gridMatchesCube, gridMismatchNote, pickedCubeVoxel, voxelInSeries } from "./seriesVoxel";
import { testCube } from "./cubeFixture";

/** An axial grid over one 220 mm FOV, as a 7T FIRE export writes it: `n`
 *  voxels in plane, the first voxel centre half a voxel in from the edge. */
function axialAffine(n: number, nz = 1): Float64Array {
  const step = 220 / n;
  const edgeX = 110.0;
  const edgeY = 127.977;
  return new Float64Array([
    -step,
    0,
    0,
    edgeX - step / 2,
    0,
    -step,
    0,
    edgeY - step / 2,
    0,
    0,
    111 / nz,
    -5.5,
    0,
    0,
    0,
    1,
  ]);
}

function cube(name: string, shape: Vec3, affine: Float64Array | null): SpectraCube {
  return testCube({
    name,
    shape: [...shape, 1024],
    voxelToRasMm: affine,
    rasMmToVoxel: affine ? invertAffine4(affine) : null,
  });
}

const spectra = cube("Spectra_walinet", [64, 64, 1], axialAffine(64));

describe("voxelInSeries", () => {
  it("places both series as picks do when a companion grid is the grid of both", () => {
    // 16 x 16 x 1 voxels of 4 mm. The spectra's own geometry sits 4 mm off in x
    // (a qform NiiVue would draw); the companion grid and the fit agree.
    const grid4 = new Float64Array([4, 0, 0, 0, 0, 4, 0, 0, 0, 0, 4, 0, 0, 0, 0, 1]);
    const off = Float64Array.from(grid4);
    off[3] = 4;
    const own = cube("Spectra", [16, 16, 1], off);
    const fit = cube("Fits_phive", [16, 16, 1], grid4);
    const grid: GridGeometry = { inv: invertAffine4(grid4)!, dims: [16, 16, 1] };
    const picked = pickedCubeVoxel(grid, own, { mm: [24, 24, 0], voxel: [0, 0, 0], dims: [1, 1, 1] }).index!;
    expect(picked).toEqual([6, 6, 0]);
    expect(voxelInSeries(own, picked, fit, grid)).toEqual({ ok: true, index: [6, 6, 0], note: null });
    // Through the spectra's own geometry alone the fit is read a voxel over.
    expect(voxelInSeries(own, picked, fit)).toMatchObject({ ok: true, index: [7, 6, 0] });
  });

  it("reuses the index for a series on the same grid", () => {
    const fits = cube("Fits_walinet_spreg", [64, 64, 1], axialAffine(64));
    expect(voxelInSeries(spectra, [10, 42, 0], fits)).toEqual({ ok: true, index: [10, 42, 0], note: null });
  });

  it("reuses the index for the same series and for same-shaped series without geometry", () => {
    expect(voxelInSeries(spectra, [3, 4, 0], spectra)).toEqual({ ok: true, index: [3, 4, 0], note: null });
    const a = cube("Spectra", [16, 16, 5], null);
    const b = cube("Fits", [16, 16, 5], null);
    expect(voxelInSeries(a, [15, 0, 4], b)).toEqual({ ok: true, index: [15, 0, 4], note: null });
  });

  it("finds the voxel by position on a coarser grid and says so", () => {
    const fits = cube("Fits_walinet", [32, 32, 1], axialAffine(32));
    const r = voxelInSeries(spectra, [10, 11, 0], fits);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    // Fine voxels 10 and 11 both lie inside coarse voxel 5.
    expect(r.index).toEqual([5, 5, 0]);
    expect(r.note).toContain("Fits_walinet is on a 32×32×1 grid, Spectra_walinet on 64×64×1");
    expect(r.note).toContain("(5, 5, 0)");
    // The index reused verbatim would have read coarse voxel (10, 11, 0).
  });

  it("finds the voxel by position on a finer grid", () => {
    const coarse = cube("Spectra", [32, 32, 1], axialAffine(32));
    const fine = cube("Fits", [64, 64, 1], axialAffine(64));
    const r = voxelInSeries(coarse, [5, 5, 0], fine);
    expect(r).toMatchObject({ ok: true, note: expect.stringContaining("64×64×1") });
    if (!r.ok) return;
    // The coarse centre sits on the corner between fine voxels 10 and 11.
    expect(r.index.slice(0, 2).every((i) => i === 10 || i === 11)).toBe(true);
  });

  it("refuses a series on another grid without geometry, naming both shapes", () => {
    const fits = cube("Fits_walinet", [32, 32, 1], null);
    const r = voxelInSeries(spectra, [10, 11, 0], fits);
    expect(r.ok).toBe(false);
    expect(r.note).toContain("Fits_walinet is on a 32×32×1 grid, Spectra_walinet on 64×64×1");
    expect(r.note).toContain("not shown");
  });

  it("refuses when the spectrum itself carries no geometry", () => {
    const bare = cube("Spectra", [64, 64, 1], null);
    const fits = cube("Fits", [32, 32, 1], axialAffine(32));
    expect(voxelInSeries(bare, [0, 0, 0], fits)).toMatchObject({ ok: false });
  });

  it("refuses a voxel that lies outside the other series", () => {
    // A 16-voxel grid over the central 55 mm only.
    const small = new Float64Array([
      -3.4375,
      0,
      0,
      27.5 - 3.4375 / 2,
      0,
      -3.4375,
      0,
      45.477 - 3.4375 / 2,
      0,
      0,
      111,
      -5.5,
      0,
      0,
      0,
      1,
    ]);
    const fits = cube("Fits", [16, 16, 1], small);
    const r = voxelInSeries(spectra, [0, 0, 0], fits);
    expect(r.ok).toBe(false);
    expect(r.note).toContain("lies outside Fits");
    expect(voxelInSeries(spectra, [30, 30, 0], fits)).toMatchObject({ ok: true, index: [6, 6, 0] });
  });

  it("does not reuse the index when a same-shaped series covers another region", () => {
    const shifted = axialAffine(64);
    shifted[3] -= 2 * 3.4375; // two voxels along x
    const other = cube("Fits", [64, 64, 1], shifted);
    const r = voxelInSeries(spectra, [10, 10, 0], other);
    expect(r).toMatchObject({ ok: true, index: [8, 10, 0] });
    if (r.ok) expect(r.note).toContain("covers a different region");
  });

  it("walks the slice axis", () => {
    const a = cube("Spectra", [36, 36, 23], axialAffine(36, 23));
    const b = cube("Fits", [18, 18, 23], axialAffine(18, 23));
    expect(voxelInSeries(a, [35, 0, 22], b)).toMatchObject({ ok: true, index: [17, 0, 22] });
  });
});

describe("gridMatchesCube", () => {
  const grid = (dims: Vec3): GridGeometry => ({ inv: invertAffine4(axialAffine(dims[0]))!, dims });

  it("accepts a companion grid of the cube's shape only", () => {
    expect(gridMatchesCube(grid([64, 64, 1]), spectra)).toBe(true);
    expect(gridMatchesCube(grid([32, 32, 1]), spectra)).toBe(false);
    expect(gridMatchesCube(grid([64, 64, 2]), spectra)).toBe(false);
  });

  it("names both shapes in the note", () => {
    const note = gridMismatchNote(grid([32, 32, 1]), "The reference image", spectra, "geometry");
    for (const part of ["The reference image", "32×32×1", "Spectra_walinet", "64×64×1"]) expect(note).toContain(part);
  });
});

describe("pickedCubeVoxel", () => {
  const pick = (mm: Vec3) => ({ mm, voxel: [128, 150, 160] as Vec3, dims: [256, 300, 320] as Vec3 });
  const inside: Vec3 = [0, 0, -5.5];
  const below: Vec3 = [0, 0, -200];

  it("finds the voxel through the cube's own geometry without a reference grid", () => {
    const r = pickedCubeVoxel(null, spectra, pick(inside));
    expect(r.index).not.toBeNull();
    expect(r.notes).toEqual([]);
  });

  it("clears the pick outside a cube with geometry instead of scaling it onto the grid", () => {
    const r = pickedCubeVoxel(null, spectra, pick(below));
    expect(r.index).toBeNull();
    expect(r.notes).toEqual(["The pick lies outside Spectra_walinet."]);
  });

  it("says so when a pick misses the cube through a matching reference grid", () => {
    const matching: GridGeometry = { inv: invertAffine4(axialAffine(64))!, dims: [64, 64, 1] };
    const r = pickedCubeVoxel(matching, spectra, pick(below));
    expect(r.index).toBeNull();
    expect(r.notes).toEqual(["The pick lies outside Spectra_walinet."]);
  });

  it("scales the base image voxel only for a cube without geometry", () => {
    const bare = cube("Spectra", [64, 64, 1], null);
    expect(pickedCubeVoxel(null, bare, pick(below)).index).not.toBeNull();
  });
});
