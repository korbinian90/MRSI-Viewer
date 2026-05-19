// Load spectra / fits / baselines from MRSpectroscopy DICOMs or *.nii.gz files.
//
// Stub. Real implementation will:
//   - For DICOM: parse via `dicom-parser`. Read the Window* private tags
//     (signal_length / dwelltime_ns / interval_a / interval_b) from the FIRE
//     parameter map. Extract complex spectral data (5600,0020) and reshape
//     to (X, Y, Z, T).
//     Reference: port spec2nii's CRT detection + `process_siemens_csi`
//     (https://github.com/wtclarke/spec2nii/blob/master/spec2nii/Siemens/dicomfunctions.py)
//   - For NIfTI: read complex64 (or the (..., 2) real+imag fallback) and the
//     sibling `<name>.grid.json`.

export interface SpectralGrid {
  signal_length: number;
  dwelltime_ns: number;
  interval_a: number; // inclusive
  interval_b: number; // exclusive
}

export interface SpectralCube {
  name: string; // "Spectra_walinet", "Fits_walinet", "Baselines_walinet", ...
  data: Float32Array; // interleaved real/imag, length = X*Y*Z*T*2
  shape: [number, number, number, number]; // [X, Y, Z, T]
  grid: SpectralGrid;
}

export function ppmAxis(
  grid: SpectralGrid,
  spectrometerFrequencyMhz: number,
  referencePpm = 4.7,
): Float32Array {
  const n = grid.interval_b - grid.interval_a;
  const spectralWidthHz = 1e9 / grid.dwelltime_ns;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const freqHz = -spectralWidthHz / 2 + (i / n) * spectralWidthHz;
    out[i] = referencePpm - freqHz / spectrometerFrequencyMhz;
  }
  return out;
}

export async function loadSpectralCube(
  _files: File[],
  _arrayName: string,
): Promise<SpectralCube> {
  throw new Error("loadSpectralCube(): not implemented");
}
