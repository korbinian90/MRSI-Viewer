/** The pull request a preview build is made for, from `PREVIEW_PR`; null for
 *  any other build or a value that is not a plain number. */
export function previewPr(value: string | undefined): number | null {
  return value && /^[1-9]\d*$/.test(value) ? Number(value) : null;
}
