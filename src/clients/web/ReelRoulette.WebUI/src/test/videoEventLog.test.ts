import { signal } from "@preact/signals";
import { describe, expect, it } from "vitest";
import {
  bufferedAround,
  createVideoEventLog,
  LOGGED_EVENT_BURST,
  LOGGED_EVENT_REFILL_MS,
  type LoggedVideo
} from "../playback/videoEventLog";
import { createPlaybackLog, type PlaybackFlow } from "../logging/playbackLog";
import { newTrace } from "../logging/trace";
import { capturedLog, said } from "./capturedLog";

function ranges(...spans: [number, number][]): LoggedVideo["buffered"] {
  return {
    length: spans.length,
    start: (index) => spans[index]![0],
    end: (index) => spans[index]![1]
  };
}

function setup() {
  const { log, entries } = capturedLog();
  const flow: PlaybackFlow = { op: "PlayItem", trace: newTrace() };
  let time = 0;
  const logEvent = createVideoEventLog(
    createPlaybackLog({ current: signal(null), playAttemptId: signal(1) }, log, () => flow),
    () => time
  );
  const video: LoggedVideo = { currentTime: 3601.5, readyState: 1, buffered: ranges([3595, 3600.25], [3602, 3608]) };
  return {
    /** What each entry says beyond the fields every entry of the player has. */
    events: () => said(entries, "Video loading event.").map(({ attempt: _attempt, hasCurrent: _hasCurrent, ...data }) => data),
    video,
    logEvent,
    advance(ms: number) {
      time += ms;
    }
  };
}

describe("video event log", () => {
  it("logs an event with the video's position, readyState, and the buffered ranges around the position", () => {
    const page = setup();

    page.logEvent(1, "waiting", page.video);

    expect(page.events()).toEqual([
      { event: "waiting", position: 3601.5, readyState: 1, bufferedBefore: { start: 3595, end: 3600.25 }, bufferedAfter: { start: 3602, end: 3608 } }
    ]);
  });

  it("gives the range the position is in, or none when nothing is buffered", () => {
    expect(bufferedAround(ranges([0, 10], [12, 20]), 15)).toEqual({ bufferedHere: { start: 12, end: 20 } });
    expect(bufferedAround(ranges([0, 10]), 15)).toEqual({ bufferedBefore: { start: 0, end: 10 } });
    expect(bufferedAround(ranges([20, 30]), 15)).toEqual({ bufferedAfter: { start: 20, end: 30 } });
    expect(bufferedAround(ranges(), 15)).toEqual({});
  });

  it("logs a stall's repeated events up to its burst, then one a refill, saying how many it dropped", () => {
    const page = setup();
    for (let event = 0; event < LOGGED_EVENT_BURST + 5; event++) {
      page.logEvent(1, "stalled", page.video);
    }
    expect(page.events()).toHaveLength(LOGGED_EVENT_BURST);

    page.advance(LOGGED_EVENT_REFILL_MS - 1);
    page.logEvent(1, "stalled", page.video);
    expect(page.events()).toHaveLength(LOGGED_EVENT_BURST);
    page.advance(1);
    page.logEvent(1, "canplay", page.video);
    page.logEvent(1, "waiting", page.video);

    expect(page.events().slice(LOGGED_EVENT_BURST)).toEqual([
      expect.objectContaining({ event: "canplay", dropped: 6 })
    ]);
  });

  it("gives each play attempt its own burst", () => {
    const page = setup();
    for (let event = 0; event < LOGGED_EVENT_BURST + 1; event++) {
      page.logEvent(1, "waiting", page.video);
    }

    page.logEvent(2, "seeking", page.video);

    expect(page.events()).toHaveLength(LOGGED_EVENT_BURST + 1);
    expect(page.events().at(-1)).toEqual(expect.not.objectContaining({ dropped: 1 }));
  });
});
