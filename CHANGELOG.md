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
