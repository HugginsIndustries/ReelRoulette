import { PLAYBACK_REQUEST_TIMEOUT_MS, refusalError, UnauthorizedError, withTimeout, type HttpStatusError } from "../api/serverRequest";
import { traceparent, type LogTrace } from "../logging/trace";
import { basenameFromPath } from "./nowPlaying";

/**
 * Why an item's media failed to load, as the server's answer for its file tells: this browser can't play its format,
 * the file is missing, or the server couldn't read it, or didn't answer.
 */
export type MediaFailure = "format" | "missing" | "unreadable";

/** A failure the player skips on from, when the play came from autoplay, Next, Previous, or a random pick. */
export type SkippedFailure = Exclude<MediaFailure, "unreadable">;

export type MediaKind = "video" | "photo";

/**
 * Files skipped in a row before the player stops on the next one's message, so a filter that matches only files this
 * browser can't play doesn't pick without end.
 */
export const SKIP_LIMIT = 10;

/** The file's extension without its dot, in lower case, or empty when it has none. */
export function fileExtension(name: string | null | undefined): string {
  const base = basenameFromPath(name);
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : "";
}

/** The couldn't-load message: the server couldn't read the file, or didn't answer. */
export function couldNotLoadMessage(kind: MediaKind): string {
  return `This ${kind} couldn't load. The server may be waiting on a slow or disconnected drive or share.`;
}

/** The message a failure stops on. `fileName` gives the format message its extension. */
export function mediaFailureMessage(kind: MediaKind, failure: MediaFailure, fileName: string): string {
  switch (failure) {
    case "format":
      return `This ${kind}'s format (.${fileExtension(fileName)}) isn't supported in this browser.`;
    case "missing":
      return kind === "photo" ? "Photo file not found." : "Video file not found.";
    case "unreadable":
      return couldNotLoadMessage(kind);
  }
}

/** The Skipped files popup's text for a file the player skipped. The file name goes on its second line. */
export function skipText(failure: SkippedFailure): string {
  return failure === "format" ? "Skipped a file this browser can't play." : "Skipped a missing file.";
}

/** The code of the server's answer for a remux or transcode stream it can't make, such as with an ffmpeg without libx264. */
export const STREAM_FAILED_CODE = "playback_stream_failed";

export type MediaProbeResult =
  | { outcome: MediaFailure; statusCode: number }
  /** The server can't make the stream, and `refusal` says why. */
  | { outcome: "streamFailed"; statusCode: number; refusal: HttpStatusError }
  /** The server asked for pairing, whose prompt is the only signal. */
  | { outcome: "unauthorized" }
  | { outcome: "unreadable"; timeoutMs: number }
  /** The request failed without an answer. */
  | { outcome: "unreadable"; unreachable: true };

/**
 * Asks the server about a file whose media failed, with a one-byte range request to its media URL, or its stream's
 * playlist, through `send`, the app's request helper, and reads the answer's status. A success means the server has the
 * file and this browser can't play its format, a 404 that it is missing, a 503 with `STREAM_FAILED_CODE` that the server
 * can't make its stream, whose reason it reads, and any other answer, or none in time, that it couldn't load. The
 * request carries the play's `trace`.
 */
export async function probeMedia(
  send: typeof fetch,
  mediaUrl: string,
  trace: LogTrace,
  timeoutMs: number = PLAYBACK_REQUEST_TIMEOUT_MS
): Promise<MediaProbeResult> {
  const answer = await withTimeout(
    (signal) => send(mediaUrl, { method: "GET", headers: { Range: "bytes=0-0", traceparent: traceparent(trace) }, signal }),
    timeoutMs
  );
  if (answer.kind === "timedOut") {
    return { outcome: "unreadable", timeoutMs };
  }
  if (answer.kind === "failed") {
    if (answer.error instanceof UnauthorizedError) {
      return { outcome: "unauthorized" };
    }
    return { outcome: "unreadable", unreachable: true };
  }
  const response = answer.value;
  const statusCode = response.status;
  if (statusCode === 503) {
    const refusal = await refusalError(response);
    if (refusal.code === STREAM_FAILED_CODE) {
      return { outcome: "streamFailed", statusCode, refusal };
    }
    return { outcome: "unreadable", statusCode };
  }
  // Only the status is read; the byte isn't needed.
  void response.body?.cancel().catch(() => {});
  if (statusCode === 200 || statusCode === 206) {
    return { outcome: "format", statusCode };
  }
  return { outcome: statusCode === 404 ? "missing" : "unreadable", statusCode };
}
