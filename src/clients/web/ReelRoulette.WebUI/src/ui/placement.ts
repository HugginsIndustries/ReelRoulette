/** How far a box placed by script keeps from the window's edges, in pixels. */
export const WINDOW_MARGIN = 8;

export interface BoxSize {
  width: number;
  height: number;
}

/** A point in the window, in CSS pixels, such as where a right-click landed. */
export interface WindowPoint {
  x: number;
  y: number;
}

/**
 * Where a box `size` long starts along one side of a window `extent` long, moved from `start` as little as it takes to
 * keep it `WINDOW_MARGIN` inside, or at the margin when it is longer than the room.
 */
export function keepInside(start: number, size: number, extent: number): number {
  return Math.max(WINDOW_MARGIN, Math.min(start, extent - size - WINDOW_MARGIN));
}

/** A button's box in the window, as `getBoundingClientRect` gives it. */
export interface AnchorBox {
  left: number;
  right: number;
  bottom: number;
}

/**
 * Where a list `width` wide opened from a button goes, as the bell's list and the profile picker open: 6 px under the
 * button, lined up with its left or right edge (`edge`), kept inside the window, and as tall as the room below it
 * allows, but at least 220 px.
 */
export function placeUnder(anchor: AnchorBox, width: number, window: BoxSize, edge: "left" | "right"): { left: number; top: number; maxHeight: number } {
  return {
    left: keepInside(edge === "left" ? anchor.left : anchor.right - width, width, window.width),
    top: Math.round(anchor.bottom + 6),
    maxHeight: Math.max(220, Math.round(window.height - anchor.bottom - 18))
  };
}

/**
 * Where a box opened at `point` goes, as a context menu opens: below and to the right of the point, or on the point's
 * other side along a side where it would cross the window's edge, and kept inside the window.
 */
export function placeAtPoint(point: WindowPoint, size: BoxSize, window: BoxSize): { left: number; top: number } {
  const left = point.x + size.width + WINDOW_MARGIN > window.width ? point.x - size.width : point.x;
  const top = point.y + size.height + WINDOW_MARGIN > window.height ? point.y - size.height : point.y;
  return { left: keepInside(left, size.width, window.width), top: keepInside(top, size.height, window.height) };
}
