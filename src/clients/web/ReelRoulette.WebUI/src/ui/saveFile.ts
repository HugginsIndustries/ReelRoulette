/** How long a saved file's object URL stays, so the browser's download has started from it before it goes. */
const OBJECT_URL_LIFETIME_MS = 60_000;

/**
 * Saves `blob` as a plain download named `fileName`, as the browser saves any download, with no save picker: through an
 * object URL on a link with `download`.
 */
export function saveFile(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.hidden = true;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), OBJECT_URL_LIFETIME_MS);
}
