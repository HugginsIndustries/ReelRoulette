import type { RefObject } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { autoScrollStep, draggedStart, dropIndex, insertIndex, insertShifts, itemShifts, type Span } from "../reorder/reorder";
import { trackDrag, type DragPointer, type DragTracking } from "./drag";

// Reordering by drag handle. A row moves only by its handle, so a drag anywhere else on the row still scrolls on a
// touch screen. The rows stay where they are in the page while one is dragged: the dragged row follows the pointer,
// the rows it passes slide out of its way, and the new order is set when it is dropped. Moving the rows in the page
// mid-drag would fight Preact, which draws them. A drag from outside the list, as a Library tile's, opens a gap the same
// way, the rows after it sliding down.

export interface ReorderOptions {
  /** The keys of the rows that can move, in order. */
  keys: readonly string[];
  /** A row's name, which its handle's name says. */
  nameOf: (key: string) => string;
  /**
   * Moves the dragged row from `from` to `to`, both counted among the rows without those gathered into it, and those rows
   * with it: `moved` holds its key and theirs, in order.
   */
  onMove: (from: number, to: number, moved: readonly string[]) => void;
  /**
   * The keys of the rows that move with the row `key` when it's dragged, its own among them, in order, as a selection's
   * rows move with one of them. While it drags, the others are gathered into it: the list leaves them out of the rows it
   * shows, as `Reorder.gathered` says, while it still gives every key and height, and the row lands with them, as one
   * block in their order. The list scrolls so the dragged row stays where it is as they gather, and where it was dropped
   * as they land. Without it, or for a row it gives only itself, the row moves alone.
   */
  group?: (key: string) => readonly string[];
  /**
   * Each row's height, in the order of `keys`, for a list that renders only the rows near its viewport: each row sits
   * after the heights of the rows before it, so a drag places the rows from their heights rather than measuring each,
   * and a row that renders mid-drag takes its place as it mounts. The list keeps the dragged row rendered.
   */
  rowHeights?: readonly number[];
}

/** What a movable row's handle takes. */
export interface DragHandleControl {
  name: string;
  onPointerDown: (event: PointerEvent) => void;
}

/**
 * A drag from outside a list that gives `rowHeights`, as a Library tile's into the Queue tab's: over the list, a gap as
 * tall as the row it would add opens under the pointer, the rows from it on sliding down by it, worked out from the
 * rows' heights each time the pointer moves or the rows render, so rows joining or leaving mid-drag take their places.
 * The list scrolls under a pointer near its edges, and keeps its rows where they were as rows leave its front, as the
 * oldest entries drop from a full queue.
 */
export interface IncomingDrag {
  /** The drag comes over the list, which `scroller` scrolls, at `y` down the window, opening a gap `height` tall. */
  enter(scroller: HTMLElement, height: number, y: number): void;
  /** The pointer moved to `y` down the window. */
  move(y: number): void;
  /** Each frame while it's over the list: scrolls the list under a pointer near its edges. */
  frame(): void;
  /** The drag left the list, or ended away from it: the gap closes. */
  leave(): void;
  /** The drag dropped in the list: the gap closes, and it answers the key of the row after it, or null at the end. */
  drop(): string | null;
}

export interface Reorder {
  /** The key of the row being dragged, which shows lifted, or null. */
  dragging: string | null;
  /** Whether a drag from outside the list is over it, with a gap open where it would land. */
  receiving: boolean;
  /** Takes in a drag from outside the list. */
  incoming: IncomingDrag;
  /** The rows gathered into the dragged one, which the list leaves out while it drags. */
  gathered: ReadonlySet<string>;
  /** The ref for the row with this key. */
  row: (key: string) => (element: HTMLElement | null) => void;
  /** What the handle of the row with this key takes. */
  handle: (key: string) => DragHandleControl;
}

interface Drag {
  key: string;
  from: number;
  /**
   * The rows that could move when the drag began, without those gathered into the dragged one once it starts. The drag
   * ends without a move if they change, other than by rows joining their end, as an autoplay pick joins the queue's, or
   * rows leaving their front, as the oldest entries drop from a full queue, which the drag counts without from then on.
   * It ends too if a row it moves leaves.
   */
  keys: readonly string[];
  /** Each of those rows' index. */
  indexes: ReadonlyMap<string, number>;
  tracking: DragTracking | null;
  /** How far below the row's top the pointer went down. */
  grab: number;
  y: number;
  started: boolean;
  /** The rows as laid out once the dragged row shows lifted, which hides a category's tags. */
  boxes: Span[] | null;
  scroller: HTMLElement | null;
  to: number;
  /** The dragged row's key and those gathered into it, in order. */
  moved: readonly string[];
  /** The rows gathered into the dragged one. */
  gathered: ReadonlySet<string>;
  /**
   * Where the dragged row's own place is in the window, which the list keeps as rows above it leave it: those gathered
   * into the row as it lifts, or those leaving the list's front. Set as the rows gather, and each time they're placed.
   */
  ownTop: number | null;
}

/** A drag from outside the list over it, and where its gap is. */
interface Incoming {
  scroller: HTMLElement;
  /** The gap's height: the row the drag would add. */
  height: number;
  /** Where the pointer is down the window. */
  y: number;
  /** Where the first row's top is in the scroller's content, once a row has rendered to measure it from. */
  origin: number | null;
  /** The rows, their heights, and the scroller's scrollTop as last placed, so rows leaving their front can be told. */
  keys: readonly string[];
  heights: readonly number[];
  scrollTop: number;
  /** The gap's place: the index of the row after it, or the rows' count at the end. */
  to: number;
}

/** The row being dragged, and the rows gathered into it. */
interface Dragging {
  key: string;
  gathered: ReadonlySet<string>;
}

const NONE_GATHERED: ReadonlySet<string> = new Set();

/** The closest container around `element` that scrolls, which scrolls under the pointer near its edges. */
function scrollerOf(element: HTMLElement): HTMLElement | null {
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    const overflow = getComputedStyle(parent).overflowY;
    if ((overflow === "auto" || overflow === "scroll") && parent.scrollHeight > parent.clientHeight) {
      return parent;
    }
  }
  return null;
}

/** Whether `now` holds the rows of `then` in the same order, with any others after them. */
function keptKeys(then: readonly string[], now: readonly string[]): boolean {
  return now.length >= then.length && then.every((key, index) => key === now[index]);
}

/**
 * How many of the rows of `then` before the one at `from` left its front, `now` holding the rest in the same order, with
 * any others after them, or null when the rows changed otherwise.
 */
function leftFront(then: readonly string[], now: readonly string[], from: number): number | null {
  const left = now.length > 0 ? then.indexOf(now[0]!) : -1;
  return left >= 0 && left <= from && keptKeys(then.slice(left), now) ? left : null;
}

/** Keeps one ref callback per key, so a row's ref doesn't change on every render. */
function refsByKey<T extends HTMLElement>(elements: Map<string, T>): (key: string) => (element: T | null) => void {
  const refs = new Map<string, (element: T | null) => void>();
  return (key) => {
    let ref = refs.get(key);
    if (!ref) {
      ref = (element) => {
        if (element) {
          elements.set(key, element);
        } else {
          elements.delete(key);
        }
      };
      refs.set(key, ref);
    }
    return ref;
  };
}

/** How far down from the first row's top the row at `index` starts, by the heights of the rows before it. */
function offsetOf(heights: readonly number[], index: number): number {
  let offset = 0;
  for (let at = 0; at < index; at++) {
    offset += heights[at] ?? 0;
  }
  return offset;
}

function createReorder(
  latest: RefObject<ReorderOptions>,
  setDragging: (dragging: Dragging | null) => void,
  setReceiving: (receiving: boolean) => void
) {
  const rows = new Map<string, HTMLElement>();
  let drag: Drag | null = null;
  let incoming: Incoming | null = null;
  // After a drag, where its list was scrolled to, which it keeps once the rows render in their new order, or back in
  // their old one, however the browser scrolled it as the rows moved.
  let endScroll: { scroller: HTMLElement | null; top: number } | null = null;

  /** The list's keys, without the rows gathered into the dragged one. */
  function shownKeys(current: Drag): readonly string[] {
    const { keys } = latest.current;
    return current.gathered.size === 0 ? keys : keys.filter((key) => !current.gathered.has(key));
  }

  /** The list's row heights, without the rows gathered into the dragged one. */
  function shownHeights(current: Drag): readonly number[] | undefined {
    const { keys, rowHeights } = latest.current;
    return rowHeights && current.gathered.size > 0 ? rowHeights.filter((_, index) => !current.gathered.has(keys[index]!)) : rowHeights;
  }

  /** How tall the rows that land before the dragged one in its block are, which the list scrolls by as they land. */
  function landingAbove(current: Drag): number {
    const { keys, rowHeights } = latest.current;
    const before = current.moved.slice(0, current.moved.indexOf(current.key));
    return rowHeights ? before.reduce((sum, key) => sum + (rowHeights[keys.indexOf(key)] ?? 0), 0) : 0;
  }

  function measure(current: Drag): boolean {
    const row = rows.get(current.key);
    if (!row) {
      return false;
    }
    const scroller = scrollerOf(row);
    // Rows left the list above the dragged one or below it; the list scrolls so the dragged row stays where it was, as
    // near as the list can scroll.
    if (scroller && current.ownTop !== null) {
      scroller.scrollTop += row.getBoundingClientRect().top - current.ownTop;
    }
    const scrollTop = scroller?.scrollTop ?? 0;
    const heights = shownHeights(current);
    if (heights !== undefined) {
      // Each row after the one before it, from where the first row's top is in the scroller's content.
      let start = row.getBoundingClientRect().top + scrollTop - heights.slice(0, current.from).reduce((sum, height) => sum + height, 0);
      current.boxes = current.keys.map((_, index) => {
        const box = { start, end: start + heights[index]! };
        start = box.end;
        return box;
      });
      current.scroller = scroller;
      return true;
    }
    const boxes: Span[] = [];
    for (const key of current.keys) {
      const element = rows.get(key);
      if (!element) {
        return false;
      }
      const box = element.getBoundingClientRect();
      boxes.push({ start: box.top + scrollTop, end: box.bottom + scrollTop });
    }
    current.boxes = boxes;
    current.scroller = scroller;
    return true;
  }

  /**
   * Moves the dragged row under the pointer, within the list, and slides the rows it has passed out of its way. Where
   * it lands goes by the pointer, so a row as tall as the first or last one still lands past it.
   */
  function place(current: Drag): void {
    const boxes = current.boxes!;
    const own = boxes[current.from]!;
    const scrollTop = current.scroller?.scrollTop ?? 0;
    current.ownTop = own.start - scrollTop;
    const top = current.y - current.grab + scrollTop;
    current.to = dropIndex(boxes, current.from, top + (own.end - own.start) / 2);
    const shifts = itemShifts(boxes, current.from, current.to);
    const shown = draggedStart(boxes, current.from, top);
    for (const [key, element] of rows) {
      const index = current.indexes.get(key);
      const offset = index === undefined ? 0 : index === current.from ? shown - own.start : shifts[index]!;
      element.style.transform = offset ? `translateY(${offset}px)` : "";
    }
  }

  /** Each frame of a drag, once its rows are measured: scrolls the list under a pointer near its edges. */
  function onFrame(): void {
    const current = drag;
    if (!current?.scroller || !current.boxes) {
      return;
    }
    const box = current.scroller.getBoundingClientRect();
    const step = autoScrollStep(current.y, box.top, box.bottom);
    if (step !== 0) {
      current.scroller.scrollTop += step;
      place(current);
    }
  }

  /** Keeps the dragged row under the pointer, and where it lands, while the list scrolls by a wheel or a touchpad. */
  function onScroll(): void {
    if (drag?.boxes) {
      place(drag);
    }
  }

  /** The row shows lifted on the next render, and is measured and placed after it. */
  function onStart(): void {
    const current = drag;
    if (current) {
      current.started = true;
      document.body.classList.add("sorting");
      // The rows that move with it gather into it, and the drag counts its rows without them from here on.
      const group = latest.current.group?.(current.key) ?? [];
      const moved = group.length > 1 && group.includes(current.key) ? group : [current.key];
      const gathered = new Set(moved.filter((key) => key !== current.key));
      if (gathered.size > 0) {
        current.keys = current.keys.filter((key) => !gathered.has(key));
        current.indexes = new Map(current.keys.map((rowKey, index) => [rowKey, index]));
        current.from = current.keys.indexOf(current.key);
        current.to = current.from;
        current.gathered = gathered;
        current.ownTop = rows.get(current.key)?.getBoundingClientRect().top ?? null;
      }
      current.moved = moved;
      setDragging({ key: current.key, gathered: gathered.size > 0 ? gathered : NONE_GATHERED });
    }
  }

  function onMove(pointer: DragPointer): void {
    const current = drag;
    if (current) {
      current.y = pointer.y;
      if (current.boxes) {
        place(current);
      }
    }
  }

  /** Ends the drag, moving the row where it was dropped when `drop` is set, and otherwise leaving the order. */
  function finish(drop: boolean, unmounting = false): void {
    const current = drag;
    if (!current) {
      return;
    }
    drag = null;
    current.tracking?.end();
    current.scroller?.removeEventListener("scroll", onScroll);
    const scrollTop = current.scroller?.scrollTop ?? 0;
    for (const element of rows.values()) {
      element.style.transform = "";
    }
    if (current.started) {
      document.body.classList.remove("sorting");
      if (!unmounting) {
        setDragging(null);
      }
    }
    // A block lands even where its dragged row started, since its other rows gathered there.
    if (drop && current.boxes && (current.to !== current.from || current.moved.length > 1)) {
      latest.current.onMove(current.from, current.to, current.moved);
    }
    // The rows gathered into the dragged one show again, landing with it or back where they were, and the list scrolls
    // by those above it, so it stays where it was.
    if (current.started && !unmounting) {
      endScroll = { scroller: current.scroller, top: scrollTop + (current.boxes ? landingAbove(current) : 0) };
    }
  }

  /** Whether every row the drag moves is still in the list. */
  function movedKept(current: Drag): boolean {
    if (current.gathered.size === 0) {
      return true;
    }
    const present = new Set(latest.current.keys);
    return Array.from(current.gathered).every((key) => present.has(key));
  }

  /**
   * Counts the drag's rows without the `left` rows that left their front, and measures the rest again, the list scrolling
   * so they stay where they were.
   */
  function dropFront(current: Drag, left: number): void {
    current.keys = current.keys.slice(left);
    current.indexes = new Map(current.keys.map((rowKey, index) => [rowKey, index]));
    current.from -= left;
    current.to = Math.max(0, current.to - left);
    current.boxes = null;
    for (const element of rows.values()) {
      element.style.transform = "";
    }
  }

  /**
   * Where the first row's top is in the scroller's content, measured from a rendered row of `keys` with its slide taken
   * off, or null while none has rendered.
   */
  function originOf(current: Incoming, keys: readonly string[], heights: readonly number[]): number | null {
    const indexes = new Map(keys.map((key, index) => [key, index]));
    for (const [key, element] of rows) {
      const index = indexes.get(key);
      if (index !== undefined) {
        element.style.transform = "";
        return element.getBoundingClientRect().top + current.scroller.scrollTop - offsetOf(heights, index);
      }
    }
    return null;
  }

  /**
   * After `left` rows left the rows' front, scrolls the list by as far as its rows moved, so they stay where they were in
   * the window, measured on a rendered row that stayed, however the browser scrolled the list as they left.
   */
  function keepRowsInPlace(current: Incoming, left: number): void {
    const now = new Set(latest.current.keys);
    for (let index = left; index < current.keys.length; index++) {
      const key = current.keys[index]!;
      const element = rows.get(key);
      if (element && now.has(key)) {
        element.style.transform = "";
        const was = current.origin! + offsetOf(current.heights, index) - current.scrollTop;
        current.scroller.scrollTop += element.getBoundingClientRect().top - was;
        return;
      }
    }
  }

  /** Opens the gap under the pointer, sliding the rows from it on down by its height. */
  function placeIncoming(current: Incoming): void {
    const { keys, rowHeights = [] } = latest.current;
    current.origin ??= originOf(current, keys, rowHeights);
    current.keys = keys;
    current.heights = rowHeights;
    current.scrollTop = current.scroller.scrollTop;
    if (current.origin === null) {
      current.to = keys.length;
      return;
    }
    let start = current.origin;
    const boxes = rowHeights.map((height) => {
      const box = { start, end: start + height };
      start = box.end;
      return box;
    });
    current.to = insertIndex(boxes, current.y + current.scrollTop);
    const shifts = insertShifts(boxes, current.to, current.height);
    const indexes = new Map(keys.map((key, index) => [key, index]));
    for (const [key, element] of rows) {
      const index = indexes.get(key);
      const offset = index === undefined ? 0 : shifts[index]!;
      element.style.transform = offset ? `translateY(${offset}px)` : "";
    }
  }

  /** Closes the gap of a drag from outside. */
  function endIncoming(unmounting = false): void {
    if (!incoming) {
      return;
    }
    incoming = null;
    for (const element of rows.values()) {
      element.style.transform = "";
    }
    if (!unmounting) {
      setReceiving(false);
    }
  }

  const incomingDrag: IncomingDrag = {
    enter(scroller, height, y) {
      if (drag || incoming) {
        return;
      }
      incoming = { scroller, height, y, origin: null, keys: [], heights: [], scrollTop: 0, to: 0 };
      placeIncoming(incoming);
      setReceiving(true);
    },
    move(y) {
      if (incoming) {
        incoming.y = y;
        placeIncoming(incoming);
      }
    },
    frame() {
      const current = incoming;
      if (!current) {
        return;
      }
      const box = current.scroller.getBoundingClientRect();
      const step = autoScrollStep(current.y, box.top, box.bottom);
      if (step !== 0) {
        current.scroller.scrollTop += step;
        placeIncoming(current);
      }
    },
    leave: () => endIncoming(),
    drop() {
      const key = incoming ? (incoming.keys[incoming.to] ?? null) : null;
      endIncoming();
      return key;
    }
  };

  return {
    rowRef: refsByKey(rows),
    incoming: incomingDrag,

    pointerDown(key: string, event: PointerEvent): void {
      const row = rows.get(key);
      const from = latest.current.keys.indexOf(key);
      if (drag || event.button !== 0 || !row || from < 0) {
        return;
      }
      // Keeps the browser from focusing the handle.
      event.preventDefault();
      const keys = latest.current.keys.slice();
      drag = {
        key,
        from,
        keys,
        indexes: new Map(keys.map((rowKey, index) => [rowKey, index])),
        tracking: null,
        grab: event.clientY - row.getBoundingClientRect().top,
        y: event.clientY,
        started: false,
        boxes: null,
        scroller: null,
        to: from,
        moved: [key],
        gathered: NONE_GATHERED,
        ownTop: null
      };
      // A cancelled pointer, as a system gesture cancels one, leaves the order as it was.
      drag.tracking = trackDrag(event, {
        capture: event.currentTarget as Element | null,
        onStart,
        onMove,
        onFrame,
        onDrop: () => finish(true),
        onCancel: () => finish(false),
        onAbandon: () => finish(false)
      });
    },

    afterRender(dragging: string | null): void {
      if (endScroll !== null) {
        const ended = endScroll;
        endScroll = null;
        if (ended.scroller) {
          ended.scroller.scrollTop = ended.top;
        }
      }
      const inbound = incoming;
      if (inbound) {
        // Rows that left the front, as the oldest entries drop from a full queue, leave the others where they were.
        const left = leftFront(inbound.keys, latest.current.keys, inbound.keys.length);
        if (left !== null && left > 0 && inbound.origin !== null) {
          keepRowsInPlace(inbound, left);
        }
        placeIncoming(inbound);
      }
      const current = drag;
      if (!current) {
        return;
      }
      const left = movedKept(current) ? leftFront(current.keys, shownKeys(current), current.from) : null;
      if (left === null) {
        finish(false);
        return;
      }
      if (left > 0) {
        dropFront(current, left);
      }
      if (current.started && !current.boxes && dragging === current.key) {
        if (measure(current)) {
          place(current);
          current.scroller?.addEventListener("scroll", onScroll);
        } else {
          finish(false);
        }
      } else if (current.boxes) {
        // Rows rendered since the last place, as a list rendering only the rows near its viewport renders them while
        // it scrolls, take their place.
        place(current);
      }
    },

    dispose(): void {
      finish(false, true);
      endIncoming(true);
    }
  };
}

/** Reorders a list's rows by their drag handles. Each move goes to `onMove`. */
export function useReorder(options: ReorderOptions): Reorder {
  const latest = useRef(options);
  latest.current = options;
  const [dragging, setDragging] = useState<Dragging | null>(null);
  const [receiving, setReceiving] = useState(false);
  const [controller] = useState(() => createReorder(latest, setDragging, setReceiving));
  useLayoutEffect(() => {
    controller.afterRender(dragging?.key ?? null);
  });
  useEffect(() => () => controller.dispose(), []);
  return {
    dragging: dragging?.key ?? null,
    receiving,
    incoming: controller.incoming,
    gathered: dragging?.gathered ?? NONE_GATHERED,
    row: controller.rowRef,
    handle: (key) => ({
      name: options.nameOf(key),
      onPointerDown: (event) => controller.pointerDown(key, event)
    })
  };
}

const HANDLE = "drag-handle";

/** A row's drag handle, or with `fixed`, a dimmed one for a row that can't move, whose name says why. */
export function DragHandle(props: { control: DragHandleControl } | { fixed: string }) {
  const icon = <span class="material-symbol-icon">drag_indicator</span>;
  if ("fixed" in props) {
    return (
      <button type="button" class={HANDLE} title={props.fixed} aria-label={props.fixed} disabled>
        {icon}
      </button>
    );
  }
  const { name, onPointerDown } = props.control;
  return (
    <button type="button" class={HANDLE} title="Drag to reorder" aria-label={`Reorder ${name}`} onPointerDown={onPointerDown}>
      {icon}
    </button>
  );
}
