#!/usr/bin/env bash
# Export the Marimo app as a standalone WASM-powered HTML file.
# Usage: bash deploy/export_wasm.sh [output_dir]
#
# Prerequisites:
#   pip install marimo
#
# The resulting HTML file bundles Pyodide and all dependencies so that
# the application can run entirely in the browser with zero server
# infrastructure.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
OUTPUT_DIR="${1:-${PROJECT_ROOT}/dist}"

echo "==> Exporting VoxelSpectrum-Extract as standalone HTML …"
mkdir -p "${OUTPUT_DIR}"

marimo export html-wasm \
    "${PROJECT_ROOT}/app.py" \
    -o "${OUTPUT_DIR}/index.html" \
    --mode run

echo "==> Done!  Open ${OUTPUT_DIR}/index.html in a browser."
