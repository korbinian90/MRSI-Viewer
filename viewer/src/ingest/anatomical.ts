// Load anatomical references (T1, MPRAGE, PrescanImage, PatrefImage, musical).
//
// Stub. Real implementation will:
//   - For DICOM series: use `@niivue/dcm2niix` to convert in-browser to NIfTI
//     bytes, then feed to NiiVue via `loadFromBytes`.
//   - For NIfTI files: pass bytes straight to NiiVue.
//
// Returns a NIfTI bytes buffer ready for `NVImage.loadFromBytes`.

export interface AnatomicalVolume {
  name: string;
  niftiBytes: Uint8Array;
}

export async function loadAnatomical(
  _files: File[],
  _name: string,
): Promise<AnatomicalVolume> {
  throw new Error("loadAnatomical(): not implemented");
}
