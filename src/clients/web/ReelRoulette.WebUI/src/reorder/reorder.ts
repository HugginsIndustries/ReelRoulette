/**
 * Reordering a list by dragging its items along one axis: down a list by its rows' drag handles, the tag editor's
 * categories, the Filter, Randomization, and Settings tabs' presets, the Playlists subtab's rows, and the Queue tab's
 * rows, which a Library tile also drops between; and along a row, the side panels' tabs. Edit Layout's cards scroll the
 * page near its edges as these lists do. Items are counted among the items that can move.
 */

/** How far the pointer moves on a handle before a drag starts, in pixels, so a tap on the handle changes nothing. */
export const DRAG_START_DISTANCE = 5;

/**
 * How long a finger holds still on something dragged by its whole body, such as an admin card in Edit Layout, before it
 * lifts, in ms, so a swipe across it still scrolls. It may drift as far as a long press may (`LONG_PRESS_MOVE_PX`).
 */
export const HOLD_TO_LIFT_MS = 300;

/** How near the scroller's top or bottom edge the pointer comes before the list scrolls under it, in pixels. */
export const AUTO_SCROLL_EDGE = 40;

/**
 * An item's start and end along the axis it moves on, its top and bottom down a list or its left and right along a row,
 * as laid out once the dragged item shows lifted, in the scroller's content, so scrolling doesn't move them.
 */
export interface Span {
  start: number;
  end: number;
}

/** The axis items move along: across a row, or down a list. */
export type DragAxis = "x" | "y";

/** A box's span along `axis`. */
export function spanOf(box: Pick<DOMRect, "left" | "right" | "top" | "bottom">, axis: DragAxis): Span {
  return axis === "x" ? { start: box.left, end: box.right } : { start: box.top, end: box.bottom };
}

/** Whether the pointer has moved far enough from where it went down on a handle to start a drag. */
export function dragStarts(dx: number, dy: number): boolean {
  return Math.hypot(dx, dy) > DRAG_START_DISTANCE;
}

function midpoint(span: Span): number {
  return (span.start + span.end) / 2;
}

/** The first index from `low` up to `high` whose box `past` holds for, or `high` when none does, by a search. */
function firstPast(boxes: readonly Span[], low: number, high: number, past: (box: Span) => boolean): number {
  while (low < high) {
    const middle = (low + high) >> 1;
    if (past(boxes[middle]!)) {
      high = middle;
    } else {
      low = middle + 1;
    }
  }
  return low;
}

/**
 * Where the dragged item lands: past each item whose midpoint its center has crossed. `boxes` are the items as laid out
 * once the dragged item shows lifted, in order, with the dragged item at `from`, and `center` is where its center is
 * now, measured the same way. The midpoints only grow, so a search finds the place, however long the list.
 */
export function dropIndex(boxes: readonly Span[], from: number, center: number): number {
  // Back to the first item before it whose midpoint the center is above.
  const back = firstPast(boxes, 0, from, (box) => center < midpoint(box));
  if (back < from) {
    return back;
  }
  // On past the last item after it whose midpoint the center is below.
  return firstPast(boxes, from + 1, boxes.length, (box) => center <= midpoint(box)) - 1;
}

/**
 * Where the dragged item shows, with its start wanted at `start`: there, but no further back than the first item's
 * start and no further on than the last item's end. Past the last row it would make a list longer, and the list would
 * scroll on under it.
 */
export function draggedStart(boxes: readonly Span[], from: number, start: number): number {
  const own = boxes[from]!;
  const furthest = boxes[boxes.length - 1]!.end - (own.end - own.start);
  return Math.min(Math.max(start, boxes[0]!.start), furthest);
}

/**
 * How far each item slides while the dragged item would land at `to`: each item it has passed moves over by the room the
 * dragged item takes, toward where the dragged item came from, and the others stay.
 */
export function itemShifts(boxes: readonly Span[], from: number, to: number): number[] {
  const room =
    from < boxes.length - 1 ? boxes[from + 1]!.start - boxes[from]!.start : from > 0 ? boxes[from]!.end - boxes[from - 1]!.end : 0;
  return boxes.map((_, index) => {
    if (index > from && index <= to) {
      return -room;
    }
    if (index >= to && index < from) {
      return room;
    }
    return 0;
  });
}

/**
 * Where an item dragged in from another list lands among `boxes`, that list's items as laid out: before the first item
 * whose midpoint is past `center`, where the dragged item's center is. The midpoints only grow, so a search finds the
 * place, however long the list.
 */
export function insertIndex(boxes: readonly Span[], center: number): number {
  return firstPast(boxes, 0, boxes.length, (box) => center < midpoint(box));
}

/** How far each item slides to open `room` for an item dragged in from another list to land at `to`: each one from `to` on. */
export function insertShifts(boxes: readonly Span[], to: number, room: number): number[] {
  return boxes.map((_, index) => (index >= to ? room : 0));
}

/** How far the scroller scrolls in one frame while the pointer is near its top edge (negative) or its bottom edge. */
export function autoScrollStep(pointerY: number, top: number, bottom: number): number {
  if (pointerY < top + AUTO_SCROLL_EDGE) {
    return -Math.ceil((top + AUTO_SCROLL_EDGE - pointerY) / 4);
  }
  if (pointerY > bottom - AUTO_SCROLL_EDGE) {
    return Math.ceil((pointerY - bottom + AUTO_SCROLL_EDGE) / 4);
  }
  return 0;
}

/** The list with the entry at `from` moved to `to`. */
export function moveEntry<T>(list: readonly T[], from: number, to: number): T[] {
  const next = list.slice();
  const [entry] = next.splice(from, 1);
  next.splice(to, 0, entry!);
  return next;
}
