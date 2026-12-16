import { safeAreaNow } from "./safeArea";

/** How far a box placed by script keeps from the edges of its room, in pixels. */
export const WINDOW_MARGIN = 8;

/**
 * The part of the window a box placed by script keeps inside, as window coordinates: the window less the screen's
 * safe-area insets, which a page drawn edge to edge reaches into, as fullscreen on a phone and an installed app on an
 * iPad do, so no menu or list opens under a camera cutout, a status bar, or a home indicator.
 */
export interface Room {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** The window's room now, less the safe-area insets. */
export function windowRoom(): Room {
  const insets = safeAreaNow();
  return { left: insets.left, top: insets.top, right: window.innerWidth - insets.right, bottom: window.innerHeight - insets.bottom };
}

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
 * Where a box `size` long starts along one side of a room from `from` to `to`, moved from `start` as little as it takes
 * to keep it `WINDOW_MARGIN` inside, or at the margin when it is longer than the room.
 */
export function keepInside(start: number, size: number, from: number, to: number): number {
  return Math.max(from + WINDOW_MARGIN, Math.min(start, to - size - WINDOW_MARGIN));
}

/** A button's box in the window, as `getBoundingClientRect` gives it. */
export interface AnchorBox {
  left: number;
  right: number;
  bottom: number;
}

/**
 * Where a list `width` wide opened from a button goes, as the bell's list and the profile picker open: 6 px under the
 * button, lined up with its left or right edge (`edge`), kept inside the room, and as tall as the room below it
 * allows, but at least 220 px.
 */
export function placeUnder(anchor: AnchorBox, width: number, room: Room, edge: "left" | "right"): { left: number; top: number; maxHeight: number } {
  return {
    left: keepInside(edge === "left" ? anchor.left : anchor.right - width, width, room.left, room.right),
    top: Math.round(anchor.bottom + 6),
    maxHeight: Math.max(220, Math.round(room.bottom - anchor.bottom - 18))
  };
}

/**
 * Where a box opened at `point` goes, as a context menu opens: below and to the right of the point, or on the point's
 * other side along a side where it would cross the room's edge, and kept inside the room.
 */
export function placeAtPoint(point: WindowPoint, size: BoxSize, room: Room): { left: number; top: number } {
  const left = point.x + size.width + WINDOW_MARGIN > room.right ? point.x - size.width : point.x;
  const top = point.y + size.height + WINDOW_MARGIN > room.bottom ? point.y - size.height : point.y;
  return { left: keepInside(left, size.width, room.left, room.right), top: keepInside(top, size.height, room.top, room.bottom) };
}
