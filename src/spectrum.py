"""MRS math utilities: FFT, phase correction, and ppm-axis calculation."""

from __future__ import annotations

import numpy as np
from numpy.typing import NDArray


def compute_fft(fid: NDArray[np.complexfloating]) -> NDArray[np.complexfloating]:
    """Compute the spectrum from a Free Induction Decay (FID) signal.

    Parameters
    ----------
    fid : ndarray of complex
        Time-domain FID data (1-D or last axis is spectral).

    Returns
    -------
    spectrum : ndarray of complex
        Frequency-domain spectrum with zero-frequency centred.
    """
    return np.fft.fftshift(np.fft.fft(fid, axis=-1), axes=-1)


def apply_phase_correction(
    spectrum: NDArray[np.complexfloating],
    ph0: float,
    ph1: float,
) -> NDArray[np.complexfloating]:
    """Apply zeroth- and first-order phase correction.

    Parameters
    ----------
    spectrum : ndarray of complex
        Frequency-domain spectrum (1-D or last axis is spectral).
    ph0 : float
        Zeroth-order phase in **degrees**.
    ph1 : float
        First-order phase in **degrees**.

    Returns
    -------
    corrected : ndarray of complex
        Phase-corrected spectrum.
    """
    n_points = spectrum.shape[-1]
    # Centered axis consistent with fftshift'd spectrum (zero-freq at centre)
    freq_axis = np.linspace(-0.5, 0.5, n_points, endpoint=False)
    phase = np.deg2rad(ph0) + np.deg2rad(ph1) * freq_axis
    return spectrum * np.exp(1j * phase)


def compute_ppm_axis(
    n_points: int,
    spectral_width: float,
    spectrometer_frequency: float,
    reference_ppm: float = 4.7,
) -> NDArray[np.floating]:
    """Build a parts-per-million (ppm) frequency axis.

    Parameters
    ----------
    n_points : int
        Number of spectral data points.
    spectral_width : float
        Spectral bandwidth in **Hz**.
    spectrometer_frequency : float
        Larmor / transmitter frequency in **MHz**.
    reference_ppm : float, optional
        Centre reference in ppm (default 4.7 for water).

    Returns
    -------
    ppm : ndarray of float
        ppm axis, high → low (conventional MRS orientation).
    """
    freq_hz = np.linspace(
        -spectral_width / 2.0,
        spectral_width / 2.0,
        n_points,
        endpoint=False,
    )
    # When spectrometer_frequency is in MHz and freq_hz is in Hz, the
    # division directly yields ppm because the 10^6 factors cancel:
    #   ppm_offset = freq_hz / (larmor_Hz) * 1e6
    #              = freq_hz / (spec_freq_MHz * 1e6) * 1e6
    #              = freq_hz / spec_freq_MHz
    ppm = reference_ppm - freq_hz / spectrometer_frequency
    # ppm already runs high → low; return as-is
    return ppm


def extract_voxel_spectrum(
    data: NDArray,
    x: int,
    y: int,
    z: int,
) -> NDArray:
    """Extract a single-voxel spectrum from a 4-D or 5-D volume.

    For a 4-D array the last axis is the spectral dimension.
    For a 5-D array the 4th axis indexes coils/averages and the 5th
    axis is spectral.

    Parameters
    ----------
    data : ndarray
        4-D ``(x, y, z, spec)`` or 5-D ``(x, y, z, dyn, spec)`` volume.
    x, y, z : int
        Spatial voxel indices.

    Returns
    -------
    spectrum : ndarray
        1-D (4-D input) or 2-D (5-D input) spectral data at ``(x, y, z)``.
    """
    if data.ndim == 4:
        return data[x, y, z, :]
    if data.ndim == 5:
        return data[x, y, z, :, :]
    msg = f"Expected 4-D or 5-D data, got {data.ndim}-D"
    raise ValueError(msg)
