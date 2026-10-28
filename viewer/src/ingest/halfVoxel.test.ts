// @vitest-environment node
import { describe, expect, it } from "vitest";
import { applyAffine, invertAffine4, type Vec3 } from "./affine";
import { alignGrid, alignToSpectra, gridCentre, halfVoxelShift, spectraCentre } from "./halfVoxel";
import { float32NiftiFile, parseNifti1Header, readNiftiHeadBuffer } from "./nifti";
import type { SpectraCube } from "./spectra";

const D = 6.875;
const N = 32;

/** An axial n x n x 1 grid of d mm voxels, columns towards -R and rows towards
 *  -A as a DICOM grid runs, its centre at `centre`. */
function grid(n: number, d: number, centre: Vec3 = [0, 0, 0]): Float64Array {
  const half = (d * (n - 1)) / 2;
  return new Float64Array([-d, 0, 0, centre[0] + half, 0, -d, 0, centre[1] + half, 0, 0, 10, centre[2], 0, 0, 0, 1]);
}

/** In older builds an image starts half a voxel early along its row and
 *  column directions, which run towards -R and -A here. */
const preFix = (n: number, d: number) => grid(n, d, [d / 2, d / 2, 0]);

function close(v: readonly number[], want: readonly number[]): void {
  v.forEach((x, i) => expect(x).toBeCloseTo(want[i], 9));
}

describe("halfVoxelShift", () => {
  it("moves a pre-fix image by half of its own voxel onto the spectra centre", () => {
    close(halfVoxelShift(preFix(N, D), [N, N, 1], [0, 0, 0])!, [-D / 2, -D / 2, 0]);
    close(halfVoxelShift(preFix(90, 1.22), [90, 90, 1], [0, 0, 0])!, [-0.61, -0.61, 0]);
  });

  it("leaves a post-fix image and a through-plane offset alone", () => {
    expect(halfVoxelShift(grid(N, D), [N, N, 1], [0, 0, 0])).toBeNull();
    expect(halfVoxelShift(grid(N, D, [0, 0, 7]), [N, N, 1], [0, 0, 0])).toBeNull();
  });

  it("needs half a voxel, within 0.05, along both in-plane axes", () => {
    expect(halfVoxelShift(grid(N, D, [D / 2, 0, 0]), [N, N, 1], [0, 0, 0])).toBeNull();
    expect(halfVoxelShift(grid(N, D, [0.4 * D, 0.4 * D, 0]), [N, N, 1], [0, 0, 0])).toBeNull();
    close(halfVoxelShift(grid(N, D, [0.53 * D, 0.47 * D, 0]), [N, N, 1], [0, 0, 0])!, [-D / 2, -D / 2, 0]);
  });

  it("finds the offset through a flipped row axis, as dcm2niix writes the grid", () => {
    const flipped = preFix(N, D);
    flipped[7] += flipped[5] * (N - 1);
    flipped[5] = -flipped[5];
    close(gridCentre(flipped, [N, N, 1]), gridCentre(preFix(N, D), [N, N, 1]));
    close(halfVoxelShift(flipped, [N, N, 1], [0, 0, 0])!, [-D / 2, -D / 2, 0]);
  });
});

describe("spectraCentre", () => {
  it("takes the first cube that carries a position", () => {
    const cube = (aff: Float64Array | null) => ({ voxelToRasMm: aff, shape: [N, N, 1, 512] }) as unknown as SpectraCube;
    expect(spectraCentre([cube(null)])).toBeNull();
    close(spectraCentre([cube(null), cube(grid(N, D, [1, 2, 3]))])!, [1, 2, 3]);
  });
});

describe("alignGrid", () => {
  it("maps the spectra centre to the middle of a corrected pick grid", () => {
    const raw = { inv: invertAffine4(preFix(N, D))!, dims: [N, N, 1] as [number, number, number] };
    const out = alignGrid(raw, [0, 0, 0]);
    expect(out.geometry).toBe("corrected");
    close(applyAffine(out.grid.inv, [0, 0, 0]), [15.5, 15.5, 0]);
    expect(alignGrid(raw, null)).toEqual({ grid: raw, geometry: "unconfirmed" });
  });
});

describe("alignToSpectra", () => {
  const nifti = (aff: Float64Array) => float32NiftiFile(new Float32Array(N * N), [N, N, 1], aff, "NAA");

  it("moves a pre-fix NIfTI and keeps a post-fix one as it is", async () => {
    const out = await alignToSpectra(nifti(preFix(N, D)), [0, 0, 0]);
    expect(out.geometry).toBe("corrected");
    const h = parseNifti1Header(await readNiftiHeadBuffer(out.file));
    close(gridCentre(h.affine, [N, N, 1]), [0, 0, 0]);
    const post = nifti(grid(N, D));
    expect(await alignToSpectra(post, [0, 0, 0])).toEqual({ file: post });
  });

  it("marks a file it cannot check, and passes one it cannot read", async () => {
    const f = nifti(preFix(N, D));
    expect(await alignToSpectra(f, null)).toEqual({ file: f, geometry: "unconfirmed" });
    const junk = new File([new Uint8Array(400)], "x.nii");
    expect(await alignToSpectra(junk, [0, 0, 0])).toEqual({ file: junk });
  });
});
