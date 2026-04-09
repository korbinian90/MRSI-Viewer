"""Publication-ready Matplotlib templates for MRS spectra."""

from __future__ import annotations

import io
from typing import Any

import matplotlib

# Use non-interactive backend by default (safe for WASM / server-side)
matplotlib.use("Agg")

import matplotlib.pyplot as plt
import numpy as np
from numpy.typing import NDArray

# --------------------------------------------------------------------------- #
#  Style presets                                                               #
# --------------------------------------------------------------------------- #

STYLE_PRESETS: dict[str, dict[str, Any]] = {
    "Nature": {
        "font.family": "sans-serif",
        "font.sans-serif": ["Arial", "Helvetica", "DejaVu Sans"],
        "font.size": 7,
        "axes.linewidth": 0.5,
        "lines.linewidth": 0.5,
        "xtick.major.width": 0.5,
        "ytick.major.width": 0.5,
        "figure.figsize": (3.5, 2.5),
        "figure.dpi": 300,
        "savefig.dpi": 300,
    },
    "Science": {
        "font.family": "sans-serif",
        "font.sans-serif": ["Arial", "Helvetica", "DejaVu Sans"],
        "font.size": 8,
        "axes.linewidth": 0.5,
        "lines.linewidth": 0.75,
        "xtick.major.width": 0.5,
        "ytick.major.width": 0.5,
        "figure.figsize": (4.75, 3.0),
        "figure.dpi": 300,
        "savefig.dpi": 300,
    },
}


def apply_style(preset: str = "Nature") -> None:
    """Apply a publication style preset to *matplotlib*.

    Falls back to the ``"Nature"`` preset if *preset* is not recognised.

    Parameters
    ----------
    preset : str
        One of the keys in :data:`STYLE_PRESETS`.
    """
    # Attempt to load SciencePlots if installed. Apply it first so the
    # explicit preset below remains the final source of rcParams values.
    try:
        plt.style.use(["science", "no-latex"])
    except OSError:
        pass

    params = STYLE_PRESETS.get(preset, STYLE_PRESETS["Nature"])
    plt.rcParams.update(params)


def plot_spectrum(
    ppm: NDArray[np.floating],
    spectrum: NDArray,
    *,
    title: str = "",
    ppm_range: tuple[float, float] | None = None,
    style: str = "Nature",
    figsize: tuple[float, float] | None = None,
) -> matplotlib.figure.Figure:
    """Create a publication-quality MRS spectrum plot.

    Parameters
    ----------
    ppm : ndarray
        ppm axis (high → low).
    spectrum : ndarray
        Real part of the spectrum (1-D).
    title : str, optional
        Plot title.
    ppm_range : tuple of float, optional
        ``(ppm_max, ppm_min)`` display range.  Defaults to full axis.
    style : str, optional
        Style preset name (``"Nature"`` or ``"Science"``).
    figsize : tuple of float, optional
        Override figure size ``(width, height)`` in inches.

    Returns
    -------
    fig : matplotlib.figure.Figure
    """
    apply_style(style)

    fig, ax = plt.subplots(figsize=figsize)
    real_data = np.real(spectrum) if np.iscomplexobj(spectrum) else spectrum

    ax.plot(ppm, real_data, color="k")
    ax.set_xlabel("Chemical Shift (ppm)")
    ax.set_ylabel("Signal (a.u.)")
    if title:
        ax.set_title(title)

    # MRS convention: ppm axis runs high → low (inverted)
    if ppm_range is not None:
        ax.set_xlim(ppm_range[0], ppm_range[1])
    else:
        ax.set_xlim(ppm.max(), ppm.min())

    ax.spines["top"].set_visible(False)
    ax.spines["right"].set_visible(False)
    fig.tight_layout()
    return fig


def export_pdf(fig: matplotlib.figure.Figure) -> bytes:
    """Export a Matplotlib figure as a vector PDF.

    Parameters
    ----------
    fig : matplotlib.figure.Figure

    Returns
    -------
    pdf_bytes : bytes
        The PDF file content.
    """
    buf = io.BytesIO()
    fig.savefig(buf, format="pdf", bbox_inches="tight")
    buf.seek(0)
    return buf.read()


def export_mat(
    ppm: NDArray[np.floating],
    spectrum: NDArray,
    metadata: dict[str, Any] | None = None,
) -> bytes:
    """Export spectral data as a MATLAB ``.mat`` file.

    Parameters
    ----------
    ppm : ndarray
        ppm axis.
    spectrum : ndarray
        Spectral data (complex or real).
    metadata : dict, optional
        Additional key/value pairs to store in the ``.mat`` file.

    Returns
    -------
    mat_bytes : bytes
    """
    import scipy.io as sio

    mdict: dict[str, Any] = {
        "ppm": np.asarray(ppm, dtype=np.float64),
        "spectrum_real": np.real(spectrum).astype(np.float64),
        "spectrum_imag": np.imag(spectrum).astype(np.float64),
    }
    if metadata:
        for key, value in metadata.items():
            if isinstance(value, (int, float, str, np.ndarray)):
                mdict[key] = value
            elif isinstance(value, (list, tuple)):
                mdict[key] = np.asarray(value)
    buf = io.BytesIO()
    sio.savemat(buf, mdict)
    buf.seek(0)
    return buf.read()
