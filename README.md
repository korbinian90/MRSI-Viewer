# MRSI-VoxelSpectrum-Viewer

**Research use only. Not a medical device. Not intended for diagnosis, treatment or clinical decisions.**

A browser-based viewer for magnetic resonance spectroscopic imaging (MRSI). Drop in a study
folder to see metabolite maps over the anatomical images in a WebGL brain view
([NiiVue](https://github.com/niivue/niivue)), then click a voxel to see its spectrum, the fit
and the baseline on a ppm axis.

Everything runs client-side: no server, no upload, no network access. The app builds to a single
self-contained HTML file that opens from the local file system. Spectra are read lazily, one
voxel at a time, so studies with multi-gigabyte spectroscopy files open quickly.

## Use it

- Online: <https://korbinian90.github.io/MRSI-VoxelSpectrum-Viewer/>, the latest release. The page only reads the
  files you drop into it, in your browser; nothing is uploaded.
- Offline: download the HTML file from the [latest release](https://github.com/korbinian90/MRSI-VoxelSpectrum-Viewer/releases/latest)
  and open it in a current desktop browser with WebGL2.

## Build from source

Requires Node.js (CI uses version 24).

```bash
cd viewer
npm ci
npm run dev          # local development server
npm run build        # single self-contained HTML file in viewer/dist/
```

Open the built HTML file in a current desktop browser with WebGL2; no server is needed.

Tests and checks:

```bash
cd viewer
npm test             # unit tests
npm run check        # Svelte and TypeScript checks
npm run typecheck    # TypeScript only
```

## What it loads

- **Spectra, fits and baselines** from MR spectroscopy DICOM (enhanced and classic). Only the header is
  parsed up front; each voxel's spectrum is read on demand.
- **Metabolite maps** as DICOM (enhanced or classic MR images), NIfTI (`.nii`, `.nii.gz`) or, in the MINC
  build, MINC (`.mnc`): amplitude maps,
  ratio maps such as `NAA/tCr`, and uncertainty maps (standard deviation, CRLB). Maps are placed
  on the MRSI grid from their own geometry.
- **Anatomical references** (for example T1-weighted, MPRAGE and prescan images) as DICOM
  (enhanced or classic MR images) or NIfTI; complex NIfTI volumes are shown as magnitude.
- **Outputs of deep-learning MRSI processing pipelines** that name their series with fitter and
  processing tokens (for example `WALRUS`, `WALINET`, `PHIVE`, `SpatialRegu`), including folder
  layouts with LCModel `.coord` files per voxel.
- **Deuterium metabolic imaging (2H MRSI)** as a complex NIfTI cube with a JSON sidecar holding
  the spectral metadata, as written by [MRSI.jl](https://github.com/korbinian90/MRSI.jl).

**How files are recognised.** The viewer reads the outputs of the pipelines above; it is not a
general reader for any vendor's or pipeline's MRSI data.

- **DICOM: Siemens only.** The SOP class decides between spectra and images, and the series name
  (metabolite, map kind, fitter, water suppression) decides between map and anatomical image.
  Spectra are read from Siemens enhanced (XA) and classic (VE, CSA header) spectroscopy DICOM.
- **NIfTI: by file and folder names**, vendor-independent but tied to the pipelines' naming
  (`maps/Orig_<Fitter>/<metabolite>_amp_map.nii.gz`): the fitter from the folder, the map kind from
  suffixes such as `_crlb`, `_sd`, `_tCr`, and anatomical images from names such as `T1`, `MPRAGE`
  or `PrescanImage`.

DICOM image series are converted to NIfTI in the browser with a WebAssembly build of
[dcm2niix](https://github.com/rordenlab/dcm2niix). The parsing of spectroscopy DICOM headers
follows [spec2nii](https://github.com/wtclarke/spec2nii).

## Citation

If you use this software, please cite it; see [CITATION.cff](CITATION.cff).

## License

MIT, see [LICENSE](LICENSE). Third-party components and their licences are listed in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

### Two builds

Each release ships two pages built from the same tag:

- `mrsi-viewer-v<version>.html` (`npm run build`), MIT. It does not read MINC files.
- `mrsi-viewer-v<version>-minc.html` (`npm run build:minc`, written to `viewer/dist-minc/`), which also reads
  MINC 1 and MINC 2 maps with NiiVue's [MINC loader](https://github.com/niivue/minc-loader). That loader is
  AGPL-3.0-or-later, so this page as a whole is AGPL-3.0-or-later, while VoxelSpectrum's own code stays MIT. The
  page carries the AGPL text and the notices in [viewer/minc/](viewer/minc/), and links to its source; the build
  writes the matching source archive, `mrsi-viewer-v<version>-minc-source.zip`, with the pinned loader source.

`npm run test:builds` builds both pages and checks that the MIT page holds no AGPL code.
