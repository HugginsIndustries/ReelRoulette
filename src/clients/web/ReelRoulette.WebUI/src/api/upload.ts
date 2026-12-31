import { ServerUnreachableError } from "./serverRequest";

/** Statuses whose response has no body, which a `Response` refuses one for. */
const NO_BODY_STATUSES: readonly number[] = [204, 205, 304];

/**
 * Posts `body` to `url` as a file, reporting how much of it has gone with `onProgress`, from 0 to 1, which `fetch`
 * can't, and answers the server's response as `fetch` would, with its status, body, and content type. Same-origin
 * cookies go with it, as with `fetch`, and `headers`. A request that couldn't reach the server, or that the browser ended, throws a
 * `ServerUnreachableError`. Aborting `signal` ends the upload, which then throws the signal's reason, as `fetch` does.
 */
export function sendUpload(
  url: string,
  body: Blob,
  onProgress: (fraction: number) => void,
  signal?: AbortSignal,
  headers: Record<string, string> = {}
): Promise<Response> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason);
      return;
    }
    const request = new XMLHttpRequest();
    request.open("POST", url);
    request.setRequestHeader("Content-Type", "application/octet-stream");
    for (const [name, value] of Object.entries(headers)) request.setRequestHeader(name, value);
    request.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) onProgress(Math.min(1, event.loaded / event.total));
    };
    request.onload = () => {
      const contentType = request.getResponseHeader("Content-Type");
      const text = NO_BODY_STATUSES.includes(request.status) ? null : request.responseText;
      resolve(new Response(text, { status: request.status, headers: contentType ? { "Content-Type": contentType } : {} }));
    };
    const unreachable = () => reject(new ServerUnreachableError());
    request.onerror = unreachable;
    request.onabort = () => reject(signal?.aborted ? signal.reason : new ServerUnreachableError());
    request.ontimeout = unreachable;
    signal?.addEventListener("abort", () => request.abort(), { once: true });
    request.send(body);
  });
}
