// Load metabolite maps from EnhancedMRImage DICOMs or *.nii.gz files.
//
// Stub. Real implementation will:
//   - For DICOM: parse via `dicom-parser`, extract multi-frame pixel data,
//     un-scale by RescaleSlope/Intercept, expose as Float32Array.
//   - For NIfTI: read header + data via the NiiVue-bundled NIfTI reader,
//     un-scale (×1/1000 to reverse the pipeline's output scaling).
//   - Group variants by metabolite name (NAA / NAA_walinet / NAA_crlb / NAA_tCr).

export interface MetaboliteMap {
  name: string;        // canonical display name, e.g. "NAA / tCr"
  variant: "raw" | "walinet" | "L2" | "crlb" | "tCr";
  data: Float32Array;  // length = X*Y*Z
  shape: [number, number, number];
}

export async function loadMap(_files: File[], _arrayName: string): Promise<MetaboliteMap> {
  throw new Error("loadMap(): not implemented");
}
