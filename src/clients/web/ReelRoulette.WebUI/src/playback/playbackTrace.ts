import { playbackTraceLine } from "../logging/relayLogLines";
import type { AppApi } from "../state/appApi";
import type { AppStore } from "../state/appStore";

/** Sends a playback step's line to `last.log`, as the player and the library do. */
export type PlaybackTrace = (level: string, message: string, context?: Record<string, unknown>) => void;

export function createPlaybackTrace(
  store: Pick<AppStore, "current" | "playAttemptId">,
  api: Pick<AppApi, "relayLog">
): PlaybackTrace {
  return (level, message, context) =>
    void api.relayLog(level, playbackTraceLine(message, store.current.peek(), store.playAttemptId.peek(), context));
}
