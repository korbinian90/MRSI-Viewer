"""Marimo UI layout helpers and widget builders."""

from __future__ import annotations

from typing import Any

import marimo as mo


def file_upload_widget() -> Any:
    """Upload widget for NIfTI or DICOM files.

    Accepts a single NIfTI (``.nii`` / ``.nii.gz``) **or** one or more
    DICOM files (``.dcm`` / ``.ima``). For a multi-slice DICOM acquisition,
    select all slice files at once.

    Returns
    -------
    widget : marimo.ui.file
    """
    return mo.ui.file(
        filetypes=[".nii", ".nii.gz", ".dcm", ".ima"],
        multiple=True,
        label="Drop file(s) here — NIfTI or DICOM (select all slices for multi-slice)",
    )


def phase_sliders() -> dict[str, Any]:
    """Create zeroth- and first-order phase correction sliders.

    Returns
    -------
    sliders : dict
        ``{"ph0": slider, "ph1": slider}``
    """
    ph0 = mo.ui.slider(
        start=-180.0,
        stop=180.0,
        step=0.5,
        value=0.0,
        label="0th-order phase (°)",
    )
    ph1 = mo.ui.slider(
        start=-360.0,
        stop=360.0,
        step=0.5,
        value=0.0,
        label="1st-order phase (°)",
    )
    return {"ph0": ph0, "ph1": ph1}


def style_toggle() -> Any:
    """Create a Nature / Science style toggle.

    Returns
    -------
    toggle : marimo.ui.dropdown
    """
    return mo.ui.dropdown(
        options=["Nature", "Science"],
        value="Nature",
        label="Plot style",
    )


def ppm_range_inputs() -> dict[str, Any]:
    """Create number inputs for the ppm display range.

    Returns
    -------
    inputs : dict
        ``{"ppm_min": number, "ppm_max": number}``
    """
    ppm_min = mo.ui.number(
        start=-5.0,
        stop=15.0,
        step=0.1,
        value=0.0,
        label="ppm min",
    )
    ppm_max = mo.ui.number(
        start=-5.0,
        stop=15.0,
        step=0.1,
        value=6.0,
        label="ppm max",
    )
    return {"ppm_min": ppm_min, "ppm_max": ppm_max}


def voxel_coordinate_display(x: int, y: int, z: int) -> Any:
    """Render the current voxel coordinates as styled Marimo markdown.

    Parameters
    ----------
    x, y, z : int
        Spatial voxel indices.

    Returns
    -------
    md : marimo output
    """
    return mo.md(
        f"**Selected voxel:** (`{x}`, `{y}`, `{z}`)"
    )


def sidebar_layout(widgets: list[Any]) -> Any:
    """Stack widgets vertically in a sidebar-style container.

    Parameters
    ----------
    widgets : list
        Marimo UI elements.

    Returns
    -------
    layout : marimo output
    """
    return mo.vstack(widgets)
