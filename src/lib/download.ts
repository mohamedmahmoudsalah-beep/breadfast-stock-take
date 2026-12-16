/** Save a Blob as a file. An <a download> click works on desktop, Android and installed (standalone) PWAs; if the browser
 *  ignores it (some iOS versions) the file opens in a new tab so it can still be shared/saved from there. */
export function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  try {
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.rel = 'noopener';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
  } catch {
    window.open(url, '_blank');
  }
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
