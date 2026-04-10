# /// script
# requires-python = ">=3.11"
# dependencies = [
#     "marimo",
#     "ipyniivue>=2.0.0",
#     "nifti-mrs>=0.3.0",
#     "matplotlib>=3.9.0",
#     "scipy>=1.14.0",
#     "numpy>=1.26.0",
#     "nibabel>=5.3.0",
#     "anywidget>=0.9.0",
#     "pydicom>=3.0.0",
# ]
# ///

import marimo

__generated_with = "0.9.0"
app = marimo.App(width="full", css_file="assets/dark_mode.css")


@app.cell
def imports():
    import marimo as mo
    import tempfile
    from pathlib import Path

    import nibabel as nib
    import numpy as np
    from ipyniivue import NiiVue, SliceType, ShowRender

    from src.conversion import (
        dicom_bytes_to_nifti,
        extract_mrs_header,
        get_spectral_data,
        load_nifti_mrs,
    )
    from src.plotting import plot_spectrum
    from src.spectrum import (
        compute_fft,
        compute_ppm_axis,
        extract_voxel_spectrum,
    )
    from src.ui_components import file_upload_widget

    return (
        NiiVue,
        Path,
        ShowRender,
        SliceType,
        compute_fft,
        compute_ppm_axis,
        dicom_bytes_to_nifti,
        extract_mrs_header,
        extract_voxel_spectrum,
        file_upload_widget,
        get_spectral_data,
        load_nifti_mrs,
        mo,
        nib,
        np,
        plot_spectrum,
        tempfile,
    )


@app.cell
def voxel_state(mo):
    # State carries a generation counter (int), not voxel coords.
    # Coordinates live in latest_vox so they can be overwritten any time
    # without queuing a new marimo re-execution.
    get_voxel, set_voxel = mo.state(0)
    return get_voxel, set_voxel


@app.cell
def controls(file_upload_widget, mo):
    file_input = file_upload_widget()
    mo.vstack([file_input])
    return (file_input,)


@app.cell
def load_data(
    NiiVue,
    Path,
    ShowRender,
    SliceType,
    dicom_bytes_to_nifti,
    extract_mrs_header,
    file_input,
    get_spectral_data,
    load_nifti_mrs,
    mo,
    nib,
    np,
    set_voxel,
    tempfile,
):
    mo.stop(
        file_input.value is None,
        mo.md("*Upload a NIfTI or DICOM file to begin.*"),
    )

    uploaded = file_input.value
    first_name = uploaded[0].name.lower()

    if first_name.endswith((".nii", ".nii.gz")):
        nii_img = load_nifti_mrs(uploaded[0].contents)
    else:
        dcm_files = [(f.name, f.contents) for f in uploaded]
        nii_img = dicom_bytes_to_nifti(dcm_files)

    data = get_spectral_data(nii_img)
    mrs_meta = extract_mrs_header(nii_img)

    # Build a 4-D real spectrum volume for the NiiVue graph viewer.
    # FFT along the spectral axis so NiiVue shows frequency-domain data.
    _spatial = data.reshape(data.shape[0], data.shape[1], data.shape[2], -1)
    _fft_vol = np.real(np.fft.fftshift(np.fft.fft(_spatial, axis=-1), axes=-1)).astype(np.float32)
    _tmp_path = Path(tempfile.gettempdir()) / "mrsi_viewer_4d.nii.gz"
    nib.save(nib.Nifti1Image(_fft_vol, nii_img.affine), str(_tmp_path))

    _spatial_shape = nii_img.shape[:3]

    nv = NiiVue(slice_type=SliceType.MULTIPLANAR, height=500)
    nv.load_volumes([{"path": str(_tmp_path)}])
    nv.opts.multiplanar_show_render = ShowRender.ALWAYS
    nv.graph.auto_size_multiplanar = True
    nv.graph.normalize_values = False
    nv.graph.opacity = 1.0
    nv.set_interpolation(True)

    _center = tuple(s // 2 for s in _spatial_shape)
    # "queued" flag: True while a marimo re-execution is already pending.
    # Subsequent events only update "value"; they never call set_voxel again.
    # The single pending run picks up the freshest value when it fires.
    latest_vox = {"value": _center, "queued": False}
    _gen = [0]

    @nv.on_location_change
    def _on_click(change):
        vox = change.get("vox", {})
        if not (isinstance(vox, dict) and vox):
            return
        i = max(0, min(int(vox.get("0", 0)), _spatial_shape[0] - 1))
        j = max(0, min(int(vox.get("1", 0)), _spatial_shape[1] - 1))
        k = max(0, min(int(vox.get("2", 0)), _spatial_shape[2] - 1))
        latest_vox["value"] = (i, j, k)
        if latest_vox["queued"]:
            return
        latest_vox["queued"] = True
        _gen[0] += 1
        set_voxel(_gen[0])

    set_voxel(0)
    return data, latest_vox, mrs_meta, nii_img, nv


@app.cell
def viewer_cell(mo, nv):
    mo.vstack([nv])
    return ()


@app.cell
def voxel_selector(data, get_voxel, latest_vox, mo, np):
    get_voxel()  # reactive dependency only — value unused
    latest_vox["queued"] = False  # allow next event to queue a re-execution

    _shape = data.shape
    _x, _y, _z = latest_vox["value"]
    _x = max(0, min(_x, _shape[0] - 1))
    _y = max(0, min(_y, _shape[1] - 1))
    _z = max(0, min(_z, _shape[2] - 1))

    x_slider = mo.ui.slider(start=0, stop=max(_shape[0] - 1, 0), step=1, value=_x, label="X")
    y_slider = mo.ui.slider(start=0, stop=max(_shape[1] - 1, 0), step=1, value=_y, label="Y")
    z_slider = mo.ui.slider(start=0, stop=max(_shape[2] - 1, 0), step=1, value=_z, label="Z")

    mo.hstack([x_slider, y_slider, z_slider])
    return x_slider, y_slider, z_slider


@app.cell
def process_spectrum(
    compute_fft,
    compute_ppm_axis,
    data,
    extract_voxel_spectrum,
    mrs_meta,
    np,
    x_slider,
    y_slider,
    z_slider,
):
    x, y, z = x_slider.value, y_slider.value, z_slider.value

    raw_voxel = extract_voxel_spectrum(data, x, y, z)

    if raw_voxel.ndim == 2:
        raw_voxel = np.mean(raw_voxel, axis=0)

    if np.any(np.imag(raw_voxel) != 0):
        spectrum = compute_fft(raw_voxel)
    else:
        spectrum = raw_voxel

    spec_freq = mrs_meta.get("SpectrometerFrequency", [127.7])
    if isinstance(spec_freq, list):
        spec_freq = spec_freq[0]

    n_points = spectrum.shape[-1]
    spectral_width = mrs_meta.get("SpectralWidth", 2000.0)

    ppm = compute_ppm_axis(n_points, spectral_width, spec_freq)
    return ppm, spectrum, x, y, z


@app.cell
def render_plot(mo, plot_spectrum, ppm, spectrum, x, y, z):
    fig = plot_spectrum(ppm, spectrum, title=f"Voxel ({x}, {y}, {z})")
    mo.mpl.interactive(fig)
    return (fig,)


if __name__ == "__main__":
    app.run()
