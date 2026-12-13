import { describe, expect, it } from "vitest";
import {
  bufferedAround,
  createVideoEventTrace,
  TRACED_EVENT_BURST,
  TRACED_EVENT_REFILL_MS,
  type TracedVideo
} from "../playback/videoEventTrace";

function ranges(...spans: [number, number][]): TracedVideo["buffered"] {
  return {
    length: spans.length,
    start: (index) => spans[index][0],
    end: (index) => spans[index][1]
  };
}

function setup() {
  const lines: { message: string; context?: Record<string, unknown> }[] = [];
  let time = 0;
  const traceEvent = createVideoEventTrace(
    (_level, message, context) => lines.push({ message, context }),
    () => time
  );
  const video: TracedVideo = { currentTime: 3601.5, readyState: 1, buffered: ranges([3595, 3600.25], [3602, 3608]) };
  return {
    lines,
    video,
    traceEvent,
    advance(ms: number) {
      time += ms;
    }
  };
}

describe("video event trace", () => {
  it("logs an event with the video's position, readyState, and the buffered ranges around the position", () => {
    const page = setup();

    page.traceEvent(1, "waiting", page.video);

    expect(page.lines).toEqual([
      { message: "video-onwaiting", context: { position: "3601.50", readyState: 1, buffered: "3595.00-3600.25,3602.00-3608.00" } }
    ]);
  });

  it("gives the range the position is in, or none when nothing is buffered", () => {
    expect(bufferedAround(ranges([0, 10], [12, 20]), 15)).toBe("12.00-20.00");
    expect(bufferedAround(ranges([0, 10]), 15)).toBe("0.00-10.00");
    expect(bufferedAround(ranges([20, 30]), 15)).toBe("20.00-30.00");
    expect(bufferedAround(ranges(), 15)).toBe("none");
  });

  it("logs a stall's repeated events up to its burst, then one a refill, saying how many it dropped", () => {
    const page = setup();
    for (let event = 0; event < TRACED_EVENT_BURST + 5; event++) {
      page.traceEvent(1, "stalled", page.video);
    }
    expect(page.lines).toHaveLength(TRACED_EVENT_BURST);

    page.advance(TRACED_EVENT_REFILL_MS - 1);
    page.traceEvent(1, "stalled", page.video);
    expect(page.lines).toHaveLength(TRACED_EVENT_BURST);
    page.advance(1);
    page.traceEvent(1, "canplay", page.video);
    page.traceEvent(1, "waiting", page.video);

    expect(page.lines.slice(TRACED_EVENT_BURST)).toEqual([
      { message: "video-oncanplay", context: expect.objectContaining({ dropped: 6 }) }
    ]);
  });

  it("gives each play attempt its own burst", () => {
    const page = setup();
    for (let event = 0; event < TRACED_EVENT_BURST + 1; event++) {
      page.traceEvent(1, "waiting", page.video);
    }

    page.traceEvent(2, "seeking", page.video);

    expect(page.lines).toHaveLength(TRACED_EVENT_BURST + 1);
    expect(page.lines.at(-1)).toEqual({ message: "video-onseeking", context: expect.not.objectContaining({ dropped: 1 }) });
  });
});
