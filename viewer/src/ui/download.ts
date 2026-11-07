/** Save `data` as a file named `filename` through a temporary link. */
export function downloadBlob(data: Blob | string, filename: string, mime?: string): void {
  const blob = typeof data === "string" ? new Blob([data], { type: mime ?? "text/plain" }) : data;
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
