import type { PlaybackTrace } from "./playbackTrace";

/** The video element's loading events whose lines show where a browser stops loading, as Safari's resumes do. */
export type TracedVideoEvent = "waiting" | "stalled" | "seeking" | "seeked" | "canplay";

/** What a traced event's line reads off the video element. */
export interface TracedVideo {
  readonly currentTime: number;
  readonly readyState: number;
  readonly buffered: Pick<TimeRanges, "length" | "start" | "end">;
}

/** How many lines a play attempt's events write at once, enough for a resume's seek, wait, and start. */
export const TRACED_EVENT_BURST = 8;

/** How often a play attempt's events get one more line once their burst is spent, so a stall writes a handful, not hundreds. */
export const TRACED_EVENT_REFILL_MS = 10_000;

/**
 * Traces a play attempt's video loading events, one `video-on<event>` line each, with the video's position, its
 * `readyState`, and the buffered ranges around the position. Each attempt starts with {@link TRACED_EVENT_BURST} lines,
 * and gets one more every {@link TRACED_EVENT_REFILL_MS}; the line after any it dropped says how many as `dropped`.
 */
export function createVideoEventTrace(
  trace: PlaybackTrace,
  now: () => number = Date.now
): (attemptId: number, event: TracedVideoEvent, video: TracedVideo) => void {
  let attempt = -1;
  let lines = TRACED_EVENT_BURST;
  let refilledAt = 0;
  let dropped = 0;

  return (attemptId, event, video) => {
    const time = now();
    if (attemptId !== attempt) {
      attempt = attemptId;
      lines = TRACED_EVENT_BURST;
      dropped = 0;
    }
    if (lines === TRACED_EVENT_BURST) {
      refilledAt = time;
    } else {
      const refills = Math.floor((time - refilledAt) / TRACED_EVENT_REFILL_MS);
      lines = Math.min(TRACED_EVENT_BURST, lines + refills);
      refilledAt += refills * TRACED_EVENT_REFILL_MS;
    }
    if (lines === 0) {
      dropped++;
      return;
    }
    lines--;
    trace("info", `video-on${event}`, {
      position: video.currentTime.toFixed(2),
      readyState: video.readyState,
      buffered: bufferedAround(video.buffered, video.currentTime),
      ...(dropped > 0 ? { dropped } : {})
    });
    dropped = 0;
  };
}

/**
 * The buffered ranges around `position`, as `start-end` in seconds: the one it's in, or else the last before it and the
 * first after it, comma-separated, or `none` when nothing is buffered.
 */
export function bufferedAround(buffered: Pick<TimeRanges, "length" | "start" | "end">, position: number): string {
  let before: string | null = null;
  let after: string | null = null;
  for (let index = 0; index < buffered.length; index++) {
    const start = buffered.start(index);
    const end = buffered.end(index);
    const range = `${start.toFixed(2)}-${end.toFixed(2)}`;
    if (start <= position && position <= end) return range;
    if (end < position) {
      before = range;
    } else if (after === null) {
      after = range;
    }
  }
  return [before, after].filter((range) => range !== null).join(",") || "none";
}
