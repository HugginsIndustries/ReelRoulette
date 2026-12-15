/**
 * A list of rows, each its own height, that renders only the rows near its viewport, as the Queue tab's list does: each
 * row's place from a running sum of the heights before it, and which rows to render, found by a search over those
 * places, so a long list costs only the rows in view.
 */

/** The rows to render, from `start` up to but not including `end`. */
export interface RowRange {
  start: number;
  end: number;
}

/** How many rows past each edge of the viewport render too, so a quick scroll shows rows rather than a gap. */
export const ROW_OVERSCAN = 6;

/** Each row's top, the sum of the heights before it, and last the list's whole height. */
export function rowOffsets(heights: readonly number[]): number[] {
  const offsets = [0];
  for (const height of heights) {
    offsets.push(offsets[offsets.length - 1]! + height);
  }
  return offsets;
}

/** The first index whose offset `past` holds for, or `offsets.length` when none does, by a search, since offsets only grow. */
function firstWhere(offsets: readonly number[], past: (offset: number) => boolean): number {
  let low = 0;
  let high = offsets.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (past(offsets[middle]!)) {
      high = middle;
    } else {
      low = middle + 1;
    }
  }
  return low;
}

/** The rows of the list `offsets` lays out in or near a viewport `viewportHeight` tall scrolled to `scrollTop`. */
export function rowRange(offsets: readonly number[], scrollTop: number, viewportHeight: number, overscan = ROW_OVERSCAN): RowRange {
  const count = offsets.length - 1;
  const top = Math.max(0, scrollTop);
  // The row the viewport's top is in, and the first row that starts at or past its bottom.
  const first = firstWhere(offsets, (offset) => offset > top) - 1;
  const last = firstWhere(offsets, (offset) => offset >= top + Math.max(0, viewportHeight));
  return { start: Math.min(count, Math.max(0, first - overscan)), end: Math.max(0, Math.min(count, last + overscan)) };
}
