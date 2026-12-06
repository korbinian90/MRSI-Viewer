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

### Changed

- A study opens with the reference lines (REFS) shown and the plot on the model fit window
  (FIT-WINDOW, 1H), also when the study has no fitted window series.
- Developer mode (DEV) is off at every page load; the page no longer remembers it between visits.
