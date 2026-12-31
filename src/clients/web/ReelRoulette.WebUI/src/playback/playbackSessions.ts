import type { RouteResponse } from "../api/routes";
import { HttpStatusError, UnauthorizedError, withTimeout, type TimedOutcome } from "../api/serverRequest";
import type { LogTrace } from "../logging/trace";
import type { AppApi } from "../state/appApi";
import type { PlaybackStream, PlayingItem } from "../state/appStore";
import type { PlaybackHints } from "./playbackHints";

/**
 * How long a session start waits for its answer. The server probes a video without a probe result first, and then
 * reads a copied video's keyframe index for up to 10 s, so a start waits longer than the other playback requests' 10 s.
 */
export const SESSION_START_TIMEOUT_MS = 20_000;

/** A started session, with the item it plays as the server has it now. */
export type PlaybackStart = RouteResponse<"/api/playback/sessions", "post">;

/** A session start the server refused, with its status and, when it gave them, its reason and code. */
export type SessionStartRefusal = {
  ok: false;
  refusal: HttpStatusError;
};

export type SessionStartResult = { ok: true; started: PlaybackStart } | SessionStartRefusal;

export interface SessionStartRequest {
  itemId: string;
  hints: PlaybackHints;
  /** The browser failed to play the item's last session, so this one transcodes it. */
  playbackFailed?: boolean;
  /** The browser's installation, as the event stream names it. */
  clientId: string;
  /** The page, as the event stream names it, whose earlier remux and transcode sessions the server ends. */
  sessionId: string;
}

/**
 * Starts a playback session through `POST /api/playback/sessions`, waiting at most `SESSION_START_TIMEOUT_MS`, as
 * `withTimeout` waits, under the play's `trace`. It records no play: the player records one once enough of the item has been watched. A refusal
 * answers a `SessionStartRefusal`. A request that couldn't reach the server fails with a `ServerUnreachableError`, a 401
 * with the `UnauthorizedError` of `api.postJson`, and a success whose body isn't JSON with an `UnexpectedResponseError`.
 */
export function startPlaybackSession(
  api: Pick<AppApi, "postJson">,
  request: SessionStartRequest,
  trace: LogTrace
): Promise<TimedOutcome<SessionStartResult>> {
  return withTimeout(async (signal): Promise<SessionStartResult> => {
    try {
      return { ok: true, started: await api.postJson("/api/playback/sessions", request, { signal, trace }) };
    } catch (error) {
      if (error instanceof HttpStatusError && !(error instanceof UnauthorizedError)) {
        return { ok: false, refusal: error };
      }
      throw error;
    }
  }, SESSION_START_TIMEOUT_MS);
}

/** The stream a session's start gives its item. */
export function sessionStream(start: PlaybackStart): PlaybackStream {
  const { streamUrl, delivery, encodesVideo } = start.session;
  return { streamUrl, delivery, encodesVideo };
}

/** The item a session's start answered, holding its session's stream, as the playing item holds it. */
export function startedItem(start: PlaybackStart): PlayingItem & { stream: PlaybackStream } {
  return { ...start.item, stream: sessionStream(start) };
}
