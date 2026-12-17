import { dragStarts } from "../reorder/reorder";
import { LONG_PRESS_MOVE_PX } from "./longPress";

/** Where the pointer is, in the window. */
export interface DragPointer {
  x: number;
  y: number;
}

export interface DragOptions {
  /**
   * How long a pointer holds still before the drag starts, in ms, as a finger lifts an admin card, a move as far as a
   * long press may drift (`LONG_PRESS_MOVE_PX`) first ending it as a swipe, as does another pointer going down, which
   * pinches. Without it, the drag starts once the pointer moves past the start distance (`DRAG_START_DISTANCE`), so a tap
   * or a click drags nothing.
   */
  hold?: number;
  /**
   * How long a pointer holds before the drag is armed, in ms, as a finger arms a Library tile's, or until `arm`, if that
   * comes first. A move as far as a long press may drift (`LONG_PRESS_MOVE_PX`) from where the pointer went down ends it
   * as a swipe before then, and starts the drag after, as that move ends a long press, so a finger's press either opens
   * a menu or lifts. Another pointer going down before the drag starts ends it, as it ends a long press, since a second
   * finger pinches, whether it lands before or after the hold.
   */
  armAfter?: number;
  /** The drag starts as the pointer goes down, as a resize handle's does, so a click is a drag that moves nothing. */
  immediate?: boolean;
  /** The element that takes the pointer while it drags, so nothing it crosses, such as the player, hears it. */
  capture?: Element | null;
  /** The drag starts. */
  onStart(pointer: DragPointer): void;
  /** Each move once the drag has started. */
  onMove?(pointer: DragPointer): void;
  /** Each frame once the drag has started, with where the pointer was last, as for scrolling under it. */
  onFrame?(pointer: DragPointer): void;
  /** The pointer lifted after the drag started. */
  onDrop(pointer: DragPointer): void;
  /** The drag ended without a drop, by a cancelled pointer, as a system gesture cancels one, or `end`: put it back. */
  onCancel(): void;
  /** The pointer lifted, or was cancelled or ended, before the drag started. */
  onAbandon?(): void;
}

export interface DragTracking {
  /** Ends it, as a cancelled pointer does. */
  end(): void;
  /** Arms a drag that waits to be armed (`armAfter`) before its hold ends. */
  arm(): void;
  /** Whether it's armed or dragging, and not yet ended. */
  holds(): boolean;
}

/**
 * Follows one pointer from `start` through a drag, from its start to its drop or its cancel, as the panels' tabs and
 * grips, admin's cards, reordered rows, and the Library's and the queue's tiles are dragged. Once the drag starts, the `capture` element takes the pointer,
 * and the click that ends a drag is used up before anything hears it, so a drag never also presses what it lands on.
 */
export function trackDrag(start: PointerEvent, options: DragOptions): DragTracking {
  const { pointerId } = start;
  let pointer: DragPointer = { x: start.clientX, y: start.clientY };
  let started = false;
  let ended = false;
  /** A drag that waits to be armed (`armAfter`) was. */
  let armed = false;
  let frame = 0;
  let hold: ReturnType<typeof setTimeout> | undefined;

  const begin = () => {
    if (started || ended) return;
    started = true;
    clearTimeout(hold);
    try {
      options.capture?.setPointerCapture?.(pointerId);
    } catch {
      // A pointer already gone can't be captured; its end follows.
    }
    options.onStart(pointer);
    const tick = () => {
      options.onFrame?.(pointer);
      frame = requestAnimationFrame(tick);
    };
    if (options.onFrame) {
      frame = requestAnimationFrame(tick);
    }
  };

  const onMove = (event: PointerEvent) => {
    if (event.pointerId !== pointerId) return;
    pointer = { x: event.clientX, y: event.clientY };
    if (started) {
      options.onMove?.(pointer);
      return;
    }
    const dx = pointer.x - start.clientX;
    const dy = pointer.y - start.clientY;
    if (options.armAfter !== undefined) {
      if (Math.hypot(dx, dy) >= LONG_PRESS_MOVE_PX) {
        if (armed) {
          begin();
          options.onMove?.(pointer);
        } else {
          // A finger that moves before the hold armed the drag is a swipe.
          finish(false);
        }
      }
    } else if (options.hold === undefined) {
      if (options.immediate || dragStarts(dx, dy)) {
        begin();
        options.onMove?.(pointer);
      }
    } else if (Math.hypot(dx, dy) >= LONG_PRESS_MOVE_PX) {
      // A finger that moves before it lifts anything is a swipe.
      finish(false);
    }
  };

  const onUp = (event: PointerEvent) => {
    if (event.pointerId === pointerId) finish(true);
  };
  const onOtherDown = (event: PointerEvent) => {
    if (event.pointerId !== pointerId && !started) finish(false);
  };
  const onCancel = (event: PointerEvent) => {
    if (event.pointerId === pointerId) finish(false);
  };

  function finish(drop: boolean): void {
    if (ended) return;
    ended = true;
    clearTimeout(hold);
    cancelAnimationFrame(frame);
    document.removeEventListener("pointermove", onMove);
    document.removeEventListener("pointerup", onUp);
    document.removeEventListener("pointercancel", onCancel);
    document.removeEventListener("pointerdown", onOtherDown, true);
    if (!started) {
      options.onAbandon?.();
      return;
    }
    if (drop) {
      swallowClick();
      options.onDrop(pointer);
    } else {
      options.onCancel();
    }
  }

  if (options.hold !== undefined) {
    hold = setTimeout(begin, options.hold);
  } else if (options.armAfter !== undefined) {
    hold = setTimeout(() => {
      armed = true;
    }, options.armAfter);
  }
  if (options.hold !== undefined || options.armAfter !== undefined) {
    document.addEventListener("pointerdown", onOtherDown, true);
  }
  if (options.immediate) {
    begin();
  }
  document.addEventListener("pointermove", onMove);
  document.addEventListener("pointerup", onUp);
  document.addEventListener("pointercancel", onCancel);
  return {
    end: () => finish(false),
    arm() {
      if (options.armAfter !== undefined && !ended && !started) {
        armed = true;
      }
    },
    holds: () => !ended && (started || armed)
  };
}

/**
 * Uses up the click a browser sends as a drag's pointer lifts, before anything hears it. A drag that sends none, as a
 * finger's often doesn't, leaves the next click alone.
 */
function swallowClick(): void {
  const onClick = (event: MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    stop();
  };
  const stop = () => {
    window.removeEventListener("click", onClick, true);
    clearTimeout(timer);
  };
  window.addEventListener("click", onClick, true);
  const timer = setTimeout(stop, 0);
}
