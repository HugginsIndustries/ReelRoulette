/** A loop marker: the start or the end of the stretch the loop repeats. */
export type LoopMark = "start" | "end";

/**
 * The loop's markers, in seconds: the stretch it repeats, from the start marker up to the end marker. The loop has both
 * while it's on, and none while it's off.
 */
export interface LoopMarks {
  readonly start: number;
  readonly end: number;
}

/** The least time between the markers, and between each marker and the video's other end. */
export const LOOP_MARK_GAP_SECONDS = 1;

/** The markers at a video's start and end, as Loop in the player's menu sets them, so the whole video repeats. */
export function wholeVideoMarks(duration: number): LoopMarks {
  return { start: 0, end: duration };
}

/** The markers are at the video's start and end, so the loop repeats the whole video. */
export function marksWholeVideo(marks: LoopMarks, duration: number): boolean {
  return marks.start === 0 && marks.end >= duration;
}

/**
 * Sets a marker at `seconds`, within the video and at least a second from its other end: a start before its last
 * second, an end after its first. The other marker stays while it is at least a second away on its own side, and
 * otherwise, or while the loop is off, goes to the video's end or start, so a start set alone repeats to the video's end,
 * and an end set alone from its start.
 */
export function setLoopMark(marks: LoopMarks | null, which: LoopMark, seconds: number, duration: number): LoopMarks {
  if (which === "start") {
    const start = Math.max(0, Math.min(duration - LOOP_MARK_GAP_SECONDS, seconds));
    return { start, end: marks && marks.end - start >= LOOP_MARK_GAP_SECONDS ? marks.end : duration };
  }
  const end = Math.min(duration, Math.max(LOOP_MARK_GAP_SECONDS, seconds));
  return { start: marks && end - marks.start >= LOOP_MARK_GAP_SECONDS ? marks.start : 0, end };
}

/**
 * Moves a marker to `seconds`, as a drag does: within the video, and no closer than a second to the other marker, which
 * stays where it is.
 */
export function dragLoopMark(marks: LoopMarks, which: LoopMark, seconds: number, duration: number): LoopMarks {
  if (which === "start") {
    return { start: Math.max(0, Math.min(marks.end - LOOP_MARK_GAP_SECONDS, seconds)), end: marks.end };
  }
  return { start: marks.start, end: Math.min(duration, Math.max(marks.start + LOOP_MARK_GAP_SECONDS, seconds)) };
}

/**
 * Where the video goes once the markers change: to the start marker while it is outside the stretch, before its start
 * or at or after its end, or null while it is inside and stays where it is.
 */
export function positionAfterMarksChange(position: number, marks: LoopMarks): number | null {
  return position < marks.start || position >= marks.end ? marks.start : null;
}
