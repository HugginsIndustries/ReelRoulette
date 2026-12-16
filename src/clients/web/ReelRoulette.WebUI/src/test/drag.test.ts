// @vitest-environment happy-dom
import { fireEvent } from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { trackDrag, type DragTracking } from "../ui/drag";
import { LONG_PRESS_MOVE_PX, listenForLongPress, type LongPress } from "../ui/longPress";

/** The hold these tests arm drags after, shorter than their long press, as a Library tile's is by default. */
const HOLD = 300;
/** The long press's hold, as Menu hold sets it. */
const MENU_HOLD = 500;
/** Where each press goes down. */
const AT = { x: 10, y: 10 };

let tile: HTMLElement;
/** What the drag heard, in order: each start, move, and drop with where the pointer was, each cancel, and each abandon. */
let heard: string[];
let tracking: DragTracking | null;
let longPress: LongPress | null;

/** A finger going down on the tile, which a drag armed after `armAfter` then follows. */
function press(armAfter = HOLD): DragTracking {
  const start = new PointerEvent("pointerdown", { pointerId: 1, pointerType: "touch", isPrimary: true, button: 0, clientX: AT.x, clientY: AT.y, bubbles: true });
  tile.dispatchEvent(start);
  tracking = trackDrag(start, {
    armAfter,
    onStart: (pointer) => heard.push(`start ${pointer.x},${pointer.y}`),
    onMove: (pointer) => heard.push(`move ${pointer.x},${pointer.y}`),
    onDrop: (pointer) => heard.push(`drop ${pointer.x},${pointer.y}`),
    onCancel: () => heard.push("cancel"),
    onAbandon: () => heard.push("abandon")
  });
  return tracking;
}

function move(x: number, y: number): void {
  fireEvent.pointerMove(tile, { pointerId: 1, pointerType: "touch", clientX: x, clientY: y });
}

function lift(x: number, y: number): void {
  fireEvent.pointerUp(tile, { pointerId: 1, pointerType: "touch", button: 0, clientX: x, clientY: y });
}

/** Counts the long presses on the tile, held for `holdMs`. Answers what each was on. */
function listenForLongPresses(holdMs: number): string[] {
  const pressed: string[] = [];
  longPress = listenForLongPress(document, { holdMs: () => holdMs, pressAt: () => "tile", onLongPress: (on) => pressed.push(on) });
  return pressed;
}

beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = `<div class="tile"></div>`;
  tile = document.querySelector<HTMLElement>(".tile")!;
  heard = [];
  tracking = null;
  longPress = null;
});

afterEach(() => {
  tracking?.end();
  longPress?.dispose();
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe("a drag started by a hold", () => {
  it("ends before it starts once another finger goes down during the hold, as a pinch's does", () => {
    const start = new PointerEvent("pointerdown", { pointerId: 1, pointerType: "touch", isPrimary: true, button: 0, clientX: AT.x, clientY: AT.y, bubbles: true });
    tile.dispatchEvent(start);
    tracking = trackDrag(start, {
      hold: HOLD,
      onStart: (pointer) => heard.push(`start ${pointer.x},${pointer.y}`),
      onDrop: (pointer) => heard.push(`drop ${pointer.x},${pointer.y}`),
      onCancel: () => heard.push("cancel"),
      onAbandon: () => heard.push("abandon")
    });
    vi.advanceTimersByTime(10);
    fireEvent.pointerDown(document.body, { pointerId: 2, pointerType: "touch", isPrimary: false, button: 0, clientX: AT.x + 100, clientY: AT.y });
    vi.advanceTimersByTime(HOLD);
    lift(AT.x, AT.y);

    expect(heard).toEqual(["abandon"]);
    fireEvent.pointerUp(document.body, { pointerId: 2, pointerType: "touch", button: 0, clientX: AT.x + 100, clientY: AT.y });
  });
});

describe("a drag armed after a hold", () => {
  it("starts once a pointer that rested for the hold moves as far as a long press may drift from where it went down", () => {
    const drag = press();
    vi.advanceTimersByTime(HOLD - 1);
    // A drift short of that leaves it waiting.
    move(AT.x + LONG_PRESS_MOVE_PX - 1, AT.y);
    expect([heard, drag.holds()]).toEqual([[], false]);

    vi.advanceTimersByTime(1);
    expect(drag.holds()).toBe(true);
    move(AT.x + LONG_PRESS_MOVE_PX - 1, AT.y + 1);
    expect(heard).toEqual([]);
    move(AT.x + LONG_PRESS_MOVE_PX, AT.y);
    move(80, 90);
    lift(80, 90);

    expect([heard, drag.holds()]).toEqual([[`start ${AT.x + LONG_PRESS_MOVE_PX},${AT.y}`, `move ${AT.x + LONG_PRESS_MOVE_PX},${AT.y}`, "move 80,90", "drop 80,90"], false]);
  });

  it("ends as a swipe once the pointer moves that far before the hold, which then arms nothing", () => {
    const drag = press();
    vi.advanceTimersByTime(HOLD - 1);
    move(AT.x, AT.y + LONG_PRESS_MOVE_PX);
    vi.advanceTimersByTime(1);
    move(AT.x, AT.y + 40);

    expect([heard, drag.holds()]).toEqual([["abandon"], false]);
  });

  it("starts nothing for a pointer that rests past the hold and lets go where it went down", () => {
    const drag = press();
    vi.advanceTimersByTime(HOLD);
    lift(AT.x, AT.y);

    expect([heard, drag.holds()]).toEqual([["abandon"], false]);
  });

  it("ends before it starts once another finger goes down, as a pinch's does, whether before or after the hold", () => {
    for (const secondAt of [10, HOLD + 10]) {
      heard = [];
      const drag = press();
      vi.advanceTimersByTime(secondAt);
      fireEvent.pointerDown(document.body, { pointerId: 2, pointerType: "touch", isPrimary: false, button: 0, clientX: AT.x + 100, clientY: AT.y });
      vi.advanceTimersByTime(HOLD);
      drag.arm();
      move(AT.x + LONG_PRESS_MOVE_PX, AT.y);
      lift(AT.x + LONG_PRESS_MOVE_PX, AT.y);

      expect([heard, drag.holds()]).toEqual([["abandon"], false]);
      fireEvent.pointerUp(document.body, { pointerId: 2, pointerType: "touch", button: 0, clientX: AT.x + 100, clientY: AT.y });
    }
  });

  it("is armed by arm before its hold ends, as a long press's menu arms it, but not once it has ended", () => {
    const drag = press();
    vi.advanceTimersByTime(HOLD - 100);
    drag.arm();
    expect(drag.holds()).toBe(true);
    move(AT.x + LONG_PRESS_MOVE_PX, AT.y);
    lift(AT.x + LONG_PRESS_MOVE_PX, AT.y);
    expect(heard).toEqual([`start ${AT.x + LONG_PRESS_MOVE_PX},${AT.y}`, `move ${AT.x + LONG_PRESS_MOVE_PX},${AT.y}`, `drop ${AT.x + LONG_PRESS_MOVE_PX},${AT.y}`]);

    drag.arm();
    expect(drag.holds()).toBe(false);
  });

  it("ends a long press on the move that starts it, so no menu opens, and still starts on a move after a long press", () => {
    const pressed = listenForLongPresses(MENU_HOLD);

    press();
    vi.advanceTimersByTime(HOLD);
    move(AT.x + LONG_PRESS_MOVE_PX, AT.y);
    vi.advanceTimersByTime(MENU_HOLD);
    lift(AT.x + LONG_PRESS_MOVE_PX, AT.y);
    expect([pressed, heard[0]]).toEqual([[], `start ${AT.x + LONG_PRESS_MOVE_PX},${AT.y}`]);

    heard = [];
    press();
    vi.advanceTimersByTime(MENU_HOLD);
    move(AT.x, AT.y + LONG_PRESS_MOVE_PX);
    expect([pressed, heard[0]]).toEqual([["tile"], `start ${AT.x},${AT.y + LONG_PRESS_MOVE_PX}`]);
  });

  it("with a hold as long as the long press's, counts the long press, and starts on a move after it", () => {
    const pressed = listenForLongPresses(HOLD);

    press(HOLD);
    vi.advanceTimersByTime(HOLD - 1);
    expect(pressed).toEqual([]);
    vi.advanceTimersByTime(1);
    move(AT.x + LONG_PRESS_MOVE_PX, AT.y);

    expect([pressed, heard[0]]).toEqual([["tile"], `start ${AT.x + LONG_PRESS_MOVE_PX},${AT.y}`]);
  });
});
