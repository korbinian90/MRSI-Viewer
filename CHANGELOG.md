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
- A MINC build (`npm run build:minc`) reads MINC 1 and MINC 2 maps with NiiVue's MINC loader. Because the
  loader is AGPL-3.0-or-later, that page is AGPL-3.0-or-later as a whole; it carries the AGPL text, links to
  its source and comes with a source archive. The default page stays MIT and does not read MINC.
