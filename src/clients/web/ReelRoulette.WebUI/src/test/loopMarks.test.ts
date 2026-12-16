import { describe, expect, it } from "vitest";
import { dragLoopMark, marksWholeVideo, positionAfterMarksChange, setLoopMark, wholeVideoMarks } from "../playback/loopMarks";

describe("loop markers", () => {
  it("are set within the video, each at least a second from its other end, the other going to the video's end or start while the loop is off", () => {
    expect(setLoopMark(null, "start", 30, 120)).toEqual({ start: 30, end: 120 });
    expect(setLoopMark(null, "start", -5, 120)).toEqual({ start: 0, end: 120 });
    expect(setLoopMark(null, "start", 119.5, 120)).toEqual({ start: 119, end: 120 });
    expect(setLoopMark(null, "end", 30, 120)).toEqual({ start: 0, end: 30 });
    expect(setLoopMark(null, "end", 0.5, 120)).toEqual({ start: 0, end: 1 });
    expect(setLoopMark(null, "end", 130, 120)).toEqual({ start: 0, end: 120 });
  });

  it("stay in order a second apart: one set within a second of the other, or past it, sends the other to the video's end or start", () => {
    const marks = { start: 20, end: 40 };
    expect(setLoopMark(marks, "start", 39, 120)).toEqual({ start: 39, end: 40 });
    expect(setLoopMark(marks, "start", 39.5, 120)).toEqual({ start: 39.5, end: 120 });
    expect(setLoopMark(marks, "start", 60, 120)).toEqual({ start: 60, end: 120 });
    expect(setLoopMark(marks, "end", 21, 120)).toEqual({ start: 20, end: 21 });
    expect(setLoopMark(marks, "end", 20.5, 120)).toEqual({ start: 0, end: 20.5 });
    expect(setLoopMark(marks, "end", 10, 120)).toEqual({ start: 0, end: 10 });
  });

  it("move by a drag no closer than a second to the other marker, within the video, leaving the other where it is", () => {
    const marks = { start: 20, end: 40 };
    expect(dragLoopMark(marks, "start", 30, 120)).toEqual({ start: 30, end: 40 });
    expect(dragLoopMark(marks, "start", 60, 120)).toEqual({ start: 39, end: 40 });
    expect(dragLoopMark(marks, "start", -10, 120)).toEqual({ start: 0, end: 40 });
    expect(dragLoopMark(marks, "end", 10, 120)).toEqual({ start: 20, end: 21 });
    expect(dragLoopMark(marks, "end", 200, 120)).toEqual({ start: 20, end: 120 });
  });

  it("at the video's start and end repeat it whole, and anywhere else a stretch of it", () => {
    expect(wholeVideoMarks(120)).toEqual({ start: 0, end: 120 });
    expect(marksWholeVideo(wholeVideoMarks(120), 120)).toBe(true);
    expect(marksWholeVideo({ start: 0, end: 119 }, 120)).toBe(false);
    expect(marksWholeVideo({ start: 1, end: 120 }, 120)).toBe(false);
  });

  it("send a video outside the stretch, before it or at or after its end, to its start, and leave one inside it", () => {
    const marks = { start: 20, end: 40 };
    expect(positionAfterMarksChange(10, marks)).toBe(20);
    expect(positionAfterMarksChange(40, marks)).toBe(20);
    expect(positionAfterMarksChange(90, marks)).toBe(20);
    expect(positionAfterMarksChange(20, marks)).toBeNull();
    expect(positionAfterMarksChange(39.9, marks)).toBeNull();
  });
});
