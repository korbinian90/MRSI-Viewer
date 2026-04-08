# /// script
# requires-python = ">=3.11"
# dependencies = [
#     "marimo",
#     "ipyniivue>=2.0.0",
#     "spec2nii>=0.8.0",
#     "nifti-mrs>=0.3.0",
#     "matplotlib>=3.9.0",
#     "SciencePlots>=2.1.0",
#     "scipy>=1.14.0",
#     "numpy>=1.26.0",
#     "nibabel>=5.3.0",
#     "anywidget>=0.9.0",
# ]
# ///

import marimo

__generated_with = "0.9.0"
app = marimo.App(width="full", css_file="assets/dark_mode.css")


@app.cell
def header():
    import marimo as mo

    mo.md(
        """
        # 🧲 VoxelSpectrum-Extract — MRS Edition

        **Zero-install** interactive voxel selection and publication-ready
        spectral plotting for Magnetic Resonance Spectroscopy.

        > ⚠️ All processing is performed **client-side**. No data leaves your machine.
        """
    )
    return (mo,)


@app.cell
def imports(mo):
    import numpy as np
    from src.conversion import (
        bytes_to_nifti_mrs,
        extract_mrs_header,
        get_spectral_data,
        load_nifti_mrs,
    )
    from src.plotting import (
        export_mat,
        export_pdf,
        plot_spectrum,
    )
    from src.spectrum import (
        apply_phase_correction,
        compute_fft,
        compute_ppm_axis,
        extract_voxel_spectrum,
    )
    from src.ui_components import (
        file_upload_widget,
        ppm_range_inputs,
        phase_sliders,
        sidebar_layout,
        style_toggle,
        voxel_coordinate_display,
    )

    return (
        apply_phase_correction,
        bytes_to_nifti_mrs,
        compute_fft,
        compute_ppm_axis,
        export_mat,
        export_pdf,
        extract_mrs_header,
        extract_voxel_spectrum,
        file_upload_widget,
        get_spectral_data,
        load_nifti_mrs,
        np,
        phase_sliders,
        plot_spectrum,
        ppm_range_inputs,
        sidebar_layout,
        style_toggle,
        voxel_coordinate_display,
    )


@app.cell
def controls(
    file_upload_widget,
    mo,
    phase_sliders,
    ppm_range_inputs,
    style_toggle,
):
    file_input = file_upload_widget()
    sliders = phase_sliders()
    style_sel = style_toggle()
    ppm_inputs = ppm_range_inputs()

    sidebar = mo.vstack(
        [
            mo.md("### 📂 Data Input"),
            file_input,
            mo.md("---"),
            mo.md("### 🎨 Plot Settings"),
            style_sel,
            ppm_inputs["ppm_min"],
            ppm_inputs["ppm_max"],
            mo.md("---"),
            mo.md("### 🔧 Phase Correction"),
            sliders["ph0"],
            sliders["ph1"],
        ]
    )
    sidebar
    return file_input, ppm_inputs, sliders, style_sel


@app.cell
def load_data(
    bytes_to_nifti_mrs,
    extract_mrs_header,
    file_input,
    get_spectral_data,
    load_nifti_mrs,
    mo,
):
    mo.stop(file_input.value is None, mo.md("*Upload a file to begin.*"))

    uploaded = file_input.value[0]
    file_name = uploaded.name
    raw_bytes = uploaded.contents

    # Determine whether conversion is needed
    if file_name.endswith((".nii", ".nii.gz")):
        nii_img = load_nifti_mrs(raw_bytes)
    else:
        nii_img = bytes_to_nifti_mrs(raw_bytes, file_name)

    data = get_spectral_data(nii_img)
    mrs_meta = extract_mrs_header(nii_img)

    mo.md(
        f"""
        ✅ **Loaded** `{file_name}`
        — shape `{data.shape}`, dtype `{data.dtype}`

        | Metadata key | Value |
        |---|---|
        | SpectrometerFrequency | `{mrs_meta.get("SpectrometerFrequency", "N/A")}` MHz |
        | ResonantNucleus | `{mrs_meta.get("ResonantNucleus", "N/A")}` |
        """
    )
    return data, file_name, mrs_meta, nii_img


@app.cell
def voxel_selector(data, mo, np):
    shape = data.shape

    x_slider = mo.ui.slider(
        start=0, stop=max(shape[0] - 1, 0), step=1, value=shape[0] // 2, label="X"
    )
    y_slider = mo.ui.slider(
        start=0, stop=max(shape[1] - 1, 0), step=1, value=shape[1] // 2, label="Y"
    )
    z_slider = mo.ui.slider(
        start=0, stop=max(shape[2] - 1, 0), step=1, value=shape[2] // 2, label="Z"
    )

    mo.md("### 📍 Voxel Selection")
    mo.hstack([x_slider, y_slider, z_slider])
    return x_slider, y_slider, z_slider


@app.cell
def process_spectrum(
    apply_phase_correction,
    compute_fft,
    compute_ppm_axis,
    data,
    extract_voxel_spectrum,
    mrs_meta,
    np,
    sliders,
    x_slider,
    y_slider,
    z_slider,
):
    x, y, z = x_slider.value, y_slider.value, z_slider.value

    raw_voxel = extract_voxel_spectrum(data, x, y, z)

    # If 5-D, average across the dynamic dimension
    if raw_voxel.ndim == 2:
        raw_voxel = np.mean(raw_voxel, axis=0)

    # FFT (assume time-domain if data has an imaginary component)
    if np.any(np.imag(raw_voxel) != 0):
        spectrum = compute_fft(raw_voxel)
    else:
        spectrum = raw_voxel

    # Phase correction
    spectrum = apply_phase_correction(spectrum, sliders["ph0"].value, sliders["ph1"].value)

    # Build ppm axis
    spec_freq = mrs_meta.get("SpectrometerFrequency", [127.7])
    if isinstance(spec_freq, list):
        spec_freq = spec_freq[0]

    n_points = spectrum.shape[-1]
    # Estimate spectral width from bandwidth info or default
    spectral_width = mrs_meta.get("SpectralWidth", 2000.0)

    ppm = compute_ppm_axis(n_points, spectral_width, spec_freq)
    return ppm, spectrum, x, y, z


@app.cell
def render_plot(
    mo,
    plot_spectrum,
    ppm,
    ppm_inputs,
    spectrum,
    style_sel,
    voxel_coordinate_display,
    x,
    y,
    z,
):
    voxel_coordinate_display(x, y, z)

    ppm_range = (ppm_inputs["ppm_max"].value, ppm_inputs["ppm_min"].value)
    fig = plot_spectrum(
        ppm,
        spectrum,
        title=f"Voxel ({x}, {y}, {z})",
        ppm_range=ppm_range,
        style=style_sel.value,
    )
    mo.mpl.interactive(fig)
    return (fig,)


@app.cell
def export_buttons(export_mat, export_pdf, fig, mo, mrs_meta, ppm, spectrum):
    pdf_bytes = export_pdf(fig)
    mat_bytes = export_mat(ppm, spectrum, metadata=mrs_meta)

    mo.hstack(
        [
            mo.download(pdf_bytes, filename="spectrum.pdf", label="⬇️ Download PDF"),
            mo.download(mat_bytes, filename="spectrum.mat", label="⬇️ Download .mat"),
        ]
    )
    return ()


if __name__ == "__main__":
    app.run()
