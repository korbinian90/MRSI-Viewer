// MINC 1 and MINC 2 volumes, read by NiiVue's MINC loader. The loader is
// AGPL-3.0-or-later, so only the MINC build (`npm run build:minc`) contains it:
// callers check `__MINC__` first, which the default build sets to false.

/** A MINC volume as an uncompressed NIfTI-1 File. */
export async function mincToNifti(file: File): Promise<File> {
  const { mnc2nii } = await import("@niivue/minc-loader");
  let nifti: Uint8Array;
  try {
    nifti = await mnc2nii(await file.arrayBuffer());
  } catch (e) {
    // The loader's own errors on a damaged file name no file and no format.
    throw new Error(`${file.name} is not a readable MINC file (${e instanceof Error ? e.message : String(e)})`);
  }
  return new File([nifti as BlobPart], file.name.replace(/\.mnc$/, ".nii"));
}
