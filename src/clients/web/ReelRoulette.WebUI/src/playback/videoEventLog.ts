import type { PlaybackLog } from "../logging/playbackLog";

/** The video element's loading events whose entries show where a browser stops loading, as Safari's resumes do. */
export type LoggedVideoEvent = "waiting" | "stalled" | "seeking" | "seeked" | "canplay";

/** What an event's entry reads off the video element. */
export interface LoggedVideo {
  readonly currentTime: number;
  readonly readyState: number;
  readonly buffered: Pick<TimeRanges, "length" | "start" | "end">;
}

/** How many entries a play attempt's events log at once, enough for a resume's seek, wait, and start. */
export const LOGGED_EVENT_BURST = 8;

/** How often a play attempt's events get one more entry once their burst is spent, so a stall logs a handful, not hundreds. */
export const LOGGED_EVENT_REFILL_MS = 10_000;

/**
 * Logs a play attempt's video loading events, one entry each, with the video's position, its `readyState`, and the
 * buffered ranges around the position. Each attempt starts with {@link LOGGED_EVENT_BURST} entries, and gets one more
 * every {@link LOGGED_EVENT_REFILL_MS}; the entry after any it dropped says how many as `dropped`.
 */
export function createVideoEventLog(
  log: PlaybackLog,
  now: () => number = Date.now
): (attemptId: number, event: LoggedVideoEvent, video: LoggedVideo) => void {
  let attempt = -1;
  let left = LOGGED_EVENT_BURST;
  let refilledAt = 0;
  let dropped = 0;

  return (attemptId, event, video) => {
    const time = now();
    if (attemptId !== attempt) {
      attempt = attemptId;
      left = LOGGED_EVENT_BURST;
      dropped = 0;
    }
    if (left === LOGGED_EVENT_BURST) {
      refilledAt = time;
    } else {
      const refills = Math.floor((time - refilledAt) / LOGGED_EVENT_REFILL_MS);
      left = Math.min(LOGGED_EVENT_BURST, left + refills);
      refilledAt += refills * LOGGED_EVENT_REFILL_MS;
    }
    if (left === 0) {
      dropped++;
      return;
    }
    left--;
    log.info({
      op: "LoadVideo",
      msg: "Video loading event.",
      data: {
        event,
        position: hundredths(video.currentTime),
        readyState: video.readyState,
        ...bufferedAround(video.buffered, video.currentTime),
        dropped: dropped || undefined
      }
    });
    dropped = 0;
  };
}

/** Seconds, to two decimals. */
export function hundredths(seconds: number): number {
  return Math.round(seconds * 100) / 100;
}

/** A buffered range, in seconds. */
type BufferedRange = { start: number; end: number };

/**
 * The buffered ranges around `position`: the one it's in as `bufferedHere`, or else the last before it and the first
 * after it. None when nothing is buffered.
 */
export function bufferedAround(
  buffered: Pick<TimeRanges, "length" | "start" | "end">,
  position: number
): { bufferedHere?: BufferedRange; bufferedBefore?: BufferedRange; bufferedAfter?: BufferedRange } {
  let bufferedBefore: BufferedRange | undefined;
  let bufferedAfter: BufferedRange | undefined;
  for (let index = 0; index < buffered.length; index++) {
    const start = buffered.start(index);
    const end = buffered.end(index);
    const range = { start: hundredths(start), end: hundredths(end) };
    if (start <= position && position <= end) return { bufferedHere: range };
    if (end < position) {
      bufferedBefore = range;
    } else {
      bufferedAfter ??= range;
    }
  }
  return { ...(bufferedBefore && { bufferedBefore }), ...(bufferedAfter && { bufferedAfter }) };
}
