"""Wrappers around *spec2nii* and *nifti-mrs* for in-memory byte-stream conversion."""

from __future__ import annotations

import io
import json
import tempfile
from pathlib import Path
from typing import Any

import nibabel as nib
import numpy as np
from numpy.typing import NDArray


def bytes_to_nifti_mrs(
    raw_bytes: bytes,
    file_name: str = "input.dat",
) -> nib.Nifti1Image:
    """Convert raw scanner bytes into a NIfTI-MRS image via *spec2nii*.

    The function writes *raw_bytes* to a temporary file, invokes ``spec2nii``
    in-process, and returns the resulting :class:`nibabel.Nifti1Image`.

    Parameters
    ----------
    raw_bytes : bytes
        The contents of a Siemens DICOM or Twix file.
    file_name : str, optional
        Original file name (used to infer format).

    Returns
    -------
    img : nibabel.Nifti1Image
        NIfTI-MRS image with MRS-specific header extensions.
    """
    safe_file_name = Path(file_name).name
    suffix = Path(safe_file_name).suffix.lower()
    with tempfile.TemporaryDirectory() as tmp_dir:
        tmp_path = Path(tmp_dir)
        input_path = tmp_path / safe_file_name
        input_path.write_bytes(raw_bytes)
        output_path = tmp_path / "output"
        output_path.mkdir()

        _run_spec2nii(input_path, output_path, suffix)

        nii_files = list(output_path.glob("*.nii*"))
        if not nii_files:
            msg = "spec2nii produced no NIfTI output"
            raise RuntimeError(msg)
        return nib.load(nii_files[0])


def _run_spec2nii(
    input_path: Path,
    output_dir: Path,
    suffix: str,
) -> None:
    """Invoke *spec2nii* conversion for the given file suffix."""
    # Lazy import so the module can be loaded even when spec2nii is absent
    # (e.g. in WASM where only pre-converted NIfTI files are used).
    from spec2nii.spec2nii import main as spec2nii_main  # type: ignore[import-untyped]

    if suffix in {".dat"}:
        args = ["twix", "-e", "image", "-o", str(output_dir), str(input_path)]
    elif suffix in {".dcm", ".ima", ""}:
        args = ["dicom", "-o", str(output_dir), str(input_path)]
    else:
        args = ["dicom", "-o", str(output_dir), str(input_path)]

    spec2nii_main(args)


def load_nifti_mrs(path_or_bytes: str | Path | bytes) -> nib.Nifti1Image:
    """Load a NIfTI-MRS file from a path or raw bytes.

    Parameters
    ----------
    path_or_bytes : str, Path, or bytes
        File system path **or** in-memory bytes of a ``.nii`` / ``.nii.gz``.

    Returns
    -------
    img : nibabel.Nifti1Image
    """
    if isinstance(path_or_bytes, bytes):
        # Detect format from magic bytes: gzip starts with \x1f\x8b
        is_gzip = path_or_bytes[:2] == b"\x1f\x8b"
        suffix = ".nii.gz" if is_gzip else ".nii"
        # Write to a temp file so nibabel can handle both .nii and .nii.gz
        # transparently (gzip decompression, header + image in one stream).
        with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as tmp:
            tmp.write(path_or_bytes)
            tmp_name = tmp.name
        try:
            return nib.load(tmp_name)
        finally:
            Path(tmp_name).unlink(missing_ok=True)
    return nib.load(str(path_or_bytes))


def extract_mrs_header(img: nib.Nifti1Image) -> dict[str, Any]:
    """Pull MRS-relevant metadata from NIfTI-MRS header extensions.

    Parameters
    ----------
    img : nibabel.Nifti1Image
        A NIfTI-MRS image.

    Returns
    -------
    meta : dict
        Dictionary containing at least ``SpectrometerFrequency``,
        ``ResonantNucleus``, and ``SpectralWidth`` when available.
    """
    meta: dict[str, Any] = {}
    for ext in img.header.extensions:
        try:
            content = ext.get_content()
            if isinstance(content, bytes):
                content = content.decode("utf-8")
            parsed = json.loads(content)
            if isinstance(parsed, dict):
                meta.update(parsed)
        except (json.JSONDecodeError, UnicodeDecodeError):
            continue
    return meta


def get_spectral_data(img: nib.Nifti1Image) -> NDArray:
    """Return the complex spectral/FID data from a NIfTI-MRS image.

    Parameters
    ----------
    img : nibabel.Nifti1Image
        A loaded NIfTI-MRS image.

    Returns
    -------
    data : ndarray of complex
        The image data cast to ``complex64``.
    """
    return np.asarray(img.dataobj, dtype=np.complex64)
