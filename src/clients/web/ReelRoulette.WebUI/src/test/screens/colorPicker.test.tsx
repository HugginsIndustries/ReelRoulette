// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/preact";
import { useRef, useState } from "preact/hooks";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HEX_COLOR_PROBLEM, PROFILE_COLORS } from "../../profiles/profileColors";
import { ColorPicker } from "../../ui/ColorPicker";
import { Dialog } from "../../ui/Dialog";
import { currentStyle, resetPage, settle, useStylesheet } from "./pageHarness";

beforeEach(() => {
  resetPage();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

interface HarnessProps {
  initial?: string;
  pickRandom?: (current: string) => string;
  /** Puts the color button and the picker in an app dialog, whose cancel this hears. */
  onDialogCancel?: () => void;
}

/** What the picker's caller applied, in order. */
let applied: string[] = [];

/** A color button that opens and closes the picker, as Add Profile's and Edit Profile's does, showing the color applied. */
function Harness({ initial = "#ef7f22", pickRandom = () => "#123456", onDialogCancel }: HarnessProps) {
  const [open, setOpen] = useState(true);
  const [color, setColor] = useState(initial);
  const anchor = useRef<HTMLButtonElement>(null);
  const content = (
    <div>
      <h3 id="harness-title">Edit Profile</h3>
      <button ref={anchor} type="button" onClick={() => setOpen((shown) => !shown)}>
        Color {color}
      </button>
      <ColorPicker
        open={open}
        anchor={anchor}
        color={color}
        onChange={(next) => {
          applied.push(next);
          setColor(next);
        }}
        onClose={() => setOpen(false)}
        pickRandom={pickRandom}
      />
    </div>
  );
  return onDialogCancel ? (
    <Dialog labelledBy="harness-title" onCancel={onDialogCancel} initialFocus={anchor}>
      {content}
    </Dialog>
  ) : (
    content
  );
}

function mount(props: HarnessProps = {}) {
  applied = [];
  return render(<Harness {...props} />);
}

const colorButton = () => screen.getByRole("button", { name: /^Color / });
const shownColor = () => colorButton().textContent!.replace("Color ", "");
const popover = () => document.querySelector<HTMLElement>(".color-popover");
const hexField = () => screen.getByRole("textbox", { name: "Color as a hex value" }) as HTMLInputElement;
const flagged = () => document.querySelector(".vfield-icon") !== null;

/** The element with `title`, laid out at `box`, since happy-dom lays nothing out. */
function laidOut(title: string, box: { width: number; height: number }): HTMLElement {
  const element = screen.getByTitle(title);
  vi.spyOn(element, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, box.width, box.height));
  return element;
}

function press(element: Element, x: number, y: number): void {
  act(() => void fireEvent.pointerDown(element, { pointerId: 1, pointerType: "mouse", button: 0, clientX: x, clientY: y }));
}

function drag(element: Element, x: number, y: number): void {
  act(() => void fireEvent.pointerMove(element, { pointerId: 1, pointerType: "mouse", clientX: x, clientY: y }));
}

function release(element: Element): void {
  act(() => void fireEvent.pointerUp(element, { pointerId: 1, pointerType: "mouse" }));
}

function type(text: string): void {
  act(() => void fireEvent.input(hexField(), { target: { value: text } }));
}

function pressOutside(): void {
  act(() => void fireEvent.pointerDown(document.body, { pointerType: "mouse", button: 0 }));
}

function reopen(): void {
  act(() => void fireEvent.click(colorButton()));
}

describe("the color picker", () => {
  it("sets saturation and brightness by a press and a drag on the square, a gray keeping the hue the slider had", () => {
    mount();
    const square = laidOut("Saturation and brightness", { width: 200, height: 200 });
    press(square, 0, 0);
    expect(shownColor()).toBe("#ffffff");
    drag(square, 200, 0);
    expect(shownColor()).toBe("#ff7400");
    // A drag past the square's edge stays on it.
    drag(square, 400, 250);
    expect(shownColor()).toBe("#000000");
    release(square);
    drag(square, 0, 0);
    expect(shownColor()).toBe("#000000");
    expect(hexField().value).toBe("#000000");
    expect(applied).toEqual(["#ffffff", "#ff7400", "#000000"]);
  });

  it("keeps the hue the slider had for a gray typed or picked", () => {
    mount();
    type("#808080");
    press(laidOut("Saturation and brightness", { width: 200, height: 200 }), 200, 0);
    expect(shownColor()).toBe("#ff7400");
  });

  it("sets the hue by a press and a drag on the slider, keeping saturation and brightness", () => {
    mount();
    const slider = laidOut("Hue", { width: 32, height: 200 });
    press(slider, 16, 100);
    expect(shownColor()).toBe("#22efef");
    drag(slider, 16, (200 * 240) / 360);
    expect(shownColor()).toBe("#2222ef");
    release(slider);
    expect(hexField().value).toBe("#2222ef");
  });

  it("ignores a press with a mouse's other buttons", () => {
    mount();
    const square = laidOut("Saturation and brightness", { width: 200, height: 200 });
    act(() => void fireEvent.pointerDown(square, { pointerId: 1, pointerType: "mouse", button: 2, clientX: 0, clientY: 0 }));
    expect(applied).toEqual([]);
  });

  it("sets each palette color with one tap", () => {
    mount();
    for (const swatch of PROFILE_COLORS) {
      act(() => void fireEvent.click(screen.getByRole("button", { name: swatch })));
      expect(shownColor()).toBe(swatch);
      expect(hexField().value).toBe(swatch);
    }
    expect(applied).toEqual(PROFILE_COLORS);
  });

  it("applies a hex value as it is typed, with or without the #, in 3 or 6 digits", () => {
    mount();
    expect(hexField().value).toBe("#ef7f22");
    expect(hexField().placeholder).toBe("Enter hex value");
    type("3e7bfa");
    expect(shownColor()).toBe("#3e7bfa");
    type("#abc");
    expect(shownColor()).toBe("#aabbcc");
    type("F0F");
    expect(shownColor()).toBe("#ff00ff");
    type("#30A46C");
    expect(shownColor()).toBe("#30a46c");
    // The field keeps what was typed.
    expect(hexField().value).toBe("#30A46C");
    expect(flagged()).toBe(false);
  });

  it("flags an emptied field, or one that isn't a hex color, and goes back to the last valid color when it closes", () => {
    mount();
    type("#3e7bfa");
    type("");
    expect(flagged()).toBe(true);
    expect(document.querySelector(".vfield-tip")!.textContent).toBe(HEX_COLOR_PROBLEM);
    expect(shownColor()).toBe("#3e7bfa");
    pressOutside();
    reopen();
    expect(hexField().value).toBe("#3e7bfa");
    expect(flagged()).toBe(false);

    type("#3e7bfz");
    expect(flagged()).toBe(true);
    act(() => void fireEvent.keyDown(hexField(), { key: "Escape" }));
    reopen();
    expect(hexField().value).toBe("#3e7bfa");
    expect(applied).toEqual(["#3e7bfa"]);
  });

  it("applies the random button's color, which it asks for with the color shown", () => {
    const pickRandom = vi.fn((_current: string) => "#123456");
    mount({ pickRandom });
    type("abc");
    const random = screen.getByRole("button", { name: "Random color" });
    expect(random.title).toBe("Random color");
    act(() => void fireEvent.click(random));
    expect(pickRandom).toHaveBeenCalledWith("#aabbcc");
    expect(shownColor()).toBe("#123456");
    expect(hexField().value).toBe("#123456");
  });

  it("shows a color given from outside, as the dialog opening on a profile's", () => {
    const anchor = { current: null };
    const picker = (color: string) => (
      <ColorPicker open anchor={anchor} color={color} onChange={() => {}} onClose={() => {}} pickRandom={() => color} />
    );
    const { rerender } = render(picker("#3e7bfa"));
    expect(hexField().value).toBe("#3e7bfa");
    rerender(picker("#30a46c"));
    expect(hexField().value).toBe("#30a46c");
    expect(screen.getByRole("button", { name: "#30a46c" }).classList.contains("is-chosen")).toBe(true);
  });

  it("closes on a press outside it, but not on a press inside it or on its button, whose click closes it", () => {
    mount();
    act(() => void fireEvent.pointerDown(hexField(), { pointerType: "mouse", button: 0 }));
    expect(popover()).not.toBeNull();
    pressOutside();
    expect(popover()).toBeNull();

    reopen();
    act(() => void fireEvent.pointerDown(colorButton(), { pointerType: "mouse", button: 0 }));
    expect(popover()).not.toBeNull();
    act(() => void fireEvent.click(colorButton()));
    expect(popover()).toBeNull();
  });

  it("closes on Escape before the dialog it is in, which stays open, and leaves the next Escape to the dialog", async () => {
    const onDialogCancel = vi.fn();
    mount({ onDialogCancel });
    const dialog = document.querySelector("dialog")!;
    act(() => {
      fireEvent.keyDown(hexField(), { key: "Escape" });
      // The browser's close request that the same key press sends.
      dialog.dispatchEvent(new Event("cancel", { cancelable: true }));
    });
    expect(popover()).toBeNull();
    expect(onDialogCancel).not.toHaveBeenCalled();

    await settle();
    act(() => void fireEvent.keyDown(colorButton(), { key: "Escape" }));
    expect(onDialogCancel).toHaveBeenCalledTimes(1);
  });

  it("sits under its button, or above it without room below, kept inside the window, and follows a resize", () => {
    useStylesheet();
    vi.spyOn(window, "innerWidth", "get").mockReturnValue(400);
    vi.spyOn(window, "innerHeight", "get").mockReturnValue(600);
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(270);
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(320);
    const box = { current: new DOMRect(300, 100, 60, 40) };
    vi.spyOn(HTMLButtonElement.prototype, "getBoundingClientRect").mockImplementation(() => box.current);
    mount();
    expect(currentStyle(popover()!).position).toBe("fixed");
    expect([popover()!.style.left, popover()!.style.top]).toEqual(["122px", "146px"]);

    box.current = new DOMRect(20, 400, 60, 40);
    act(() => void fireEvent(window, new Event("resize")));
    expect([popover()!.style.left, popover()!.style.top]).toEqual(["20px", "74px"]);
  });

  it("never scrolls the page on a drag across the square or the slider", () => {
    useStylesheet();
    mount();
    expect(currentStyle(screen.getByTitle("Saturation and brightness")).touchAction).toBe("none");
    expect(currentStyle(screen.getByTitle("Hue")).touchAction).toBe("none");
  });
});
