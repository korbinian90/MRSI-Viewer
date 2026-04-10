"""Conversion utilities for MRSI data formats."""

from __future__ import annotations

import json
import tempfile
import warnings
from pathlib import Path
from typing import Any

import nibabel as nib
import numpy as np
from numpy.typing import NDArray


def dicom_bytes_to_nifti(
    files: list[tuple[str, bytes]],
) -> nib.Nifti1Image:
    """Convert one or more DICOM files (as raw bytes) to a NIfTI image.

    Writes the bytes to a temporary directory and calls
    :func:`convert_dicom_folder` on it.

    Parameters
    ----------
    files : list of (filename, bytes)
        Each element is an ``(original_filename, raw_bytes)`` pair.

    Returns
    -------
    img : nibabel.Nifti1Image
    """
    with tempfile.TemporaryDirectory() as tmp_dir:
        tmp_path = Path(tmp_dir)
        for name, raw in files:
            (tmp_path / Path(name).name).write_bytes(raw)
        return convert_dicom_folder(tmp_path)


def convert_dicom_folder(dicom_dir: str | Path) -> nib.Nifti1Image:
    """Convert a folder of Siemens CSA NON-IMAGE MRSI DICOMs to a NIfTI image.

    Handles the Siemens proprietary per-slice format (SOP class
    ``1.3.12.2.1107.5.9.1``) that ``spec2nii`` and ``dcm2niix`` cannot process.
    Complex FID data is read from private tag ``(7FE1, 1010)``; the affine is
    built from the CSA header (ImageOrientationPatient, PixelSpacing, etc.).

    Parameters
    ----------
    dicom_dir : str or Path
        Directory containing the DICOM files (searched recursively).

    Returns
    -------
    img : nibabel.Nifti1Image
        4-D NIfTI image of shape ``(cols, rows, slices, spectral_pts)``
        with dtype ``complex64``.
    """
    import pydicom
    import nibabel.nicom.dicomwrappers as dw

    dicom_dir = Path(dicom_dir)
    files = (
        sorted(dicom_dir.rglob("*.dcm"))
        + sorted(dicom_dir.rglob("*.IMA"))
        + sorted(dicom_dir.rglob("*.ima"))
    )
    if not files:
        # Try extension-less files (common for Siemens DICOM exports)
        files = sorted(f for f in dicom_dir.rglob("*") if f.is_file() and f.suffix == "")
    if not files:
        raise FileNotFoundError(f"No DICOM files found in {dicom_dir}")

    slices = []
    with warnings.catch_warnings():
        warnings.filterwarnings("ignore", category=UserWarning, module="nibabel")
        for f in files:
            ds = pydicom.dcmread(str(f))
            img_w = dw.wrapper_from_file(str(f))
            csa = img_w.csa_header["tags"]

            arr = np.frombuffer(ds[0x7FE1, 0x1010].value, dtype=np.float32)
            cols = csa["Columns"]["items"][0]
            rows = csa["Rows"]["items"][0]
            npts = csa["DataPointColumns"]["items"][0]
            cplx = (arr[0::2] + 1j * arr[1::2]).reshape(cols, rows, 1, npts)

            ipp = np.array(csa["ImagePositionPatient"]["items"])
            slices.append((ipp[2], cplx, ipp, csa))

    slices.sort(key=lambda s: s[0])
    data = np.concatenate([s[1] for s in slices], axis=2)

    csa0 = slices[0][3]
    iop = np.array(csa0["ImageOrientationPatient"]["items"])
    pix = csa0["PixelSpacing"]["items"]
    st = csa0["SliceThickness"]["items"][0]
    ipp0 = slices[0][2]

    affine = np.eye(4)
    affine[:3, 0] = iop[:3] * pix[1]
    affine[:3, 1] = iop[3:] * pix[0]
    affine[:3, 2] = np.cross(iop[:3], iop[3:]) * st
    affine[:3, 3] = ipp0
    affine[:2, :] *= -1  # DICOM → NIfTI LPS→RAS flip

    return nib.Nifti1Image(data.astype(np.complex64), affine)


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
