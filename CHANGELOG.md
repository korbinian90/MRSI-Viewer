# Changelog

All notable changes to this project are documented in this file. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[semantic versioning](https://semver.org/).

## [Unreleased]

### Added

- First public release under the MIT licence.
- SAVE offers the spectrum as a Python script: the points in the ppm window with the plot's lines, colours,
  reference lines and ranges, drawn with matplotlib. Run it to show the plot, or with a file name to write a PNG,
  SVG or PDF.
- The ratio map tCho/tNAA (DICOM in percent, NIfTI in thousandths) opens on a fixed window from 0 to 1.0
  (0 to 100 %), at 3 T and 7 T. It never serves as the mask of the spectral image.
- Uncertainty maps (`_crlb`, `_sd`) of a ratio open on the uncertainty window, not on the ratio's fixed window.
- Exports of the scanner reconstruction alone (ICE without FIRE) open with their raw spectra, on `PrescanImage` or
  `PatrefImage` as base image, and say that there are no maps. Without any image, the base image is the signal
  of each voxel: of the reference scan (`B0Reference`) if there is one, otherwise the first FID point of the
  spectra. The latter is leftover water and lipid signal after water suppression, not anatomy.
- The B0 correction for display works without `B0map_Hz`, on the field calculated from `B0Reference` as the
  pipeline does. It also covers voxels outside the brain. An existing B0 map is still used first.
- DICOM series named function first, with the main maps numbered (`1_tCho/tCr_walrus_<protocol>`), are read like
  the older `<protocol>_<function>` names.
- Maps, fits and baselines without `_walrus` are read as WALRUS when WALRUS ran alone and only `Spectra_walrus`
  carries the suffix. A study with maps only and no `Spectra_walrus` still shows them as unsuppressed.
- The DICOM `B0Reference` series is never listed as spectra or a map, and never used as the pick grid.
- If both ICE and FIRE wrote `PrescanImage` or `PatrefImage` for a scan, only ICE's is shown.
- A MINC build (`npm run build:minc`) reads MINC 1 and MINC 2 maps with NiiVue's MINC loader. Because the
  loader is AGPL-3.0-or-later, that page is AGPL-3.0-or-later as a whole; it carries the AGPL text, links to
  its source and comes with a source archive. The default page stays MIT and does not read MINC.

### Changed

- A study opens with the reference lines (REFS) shown and the plot on the model fit window
  (FIT-WINDOW, 1H), also when the study has no fitted window series.
- Developer mode (DEV) is off at every page load; the page no longer remembers it between visits.
