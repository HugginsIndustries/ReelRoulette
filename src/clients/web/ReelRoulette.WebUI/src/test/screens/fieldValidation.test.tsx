// @vitest-environment happy-dom
import { cleanup, fireEvent, render } from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SubmitField } from "../../ui/Dialog";
import { HeldButton, ValidatedField } from "../../ui/FieldValidation";
import { createFieldReveal, type FieldReveal } from "../../validation/fieldValidation";
import { currentStyle, resetPage, useStylesheet } from "./pageHarness";

const REASON = "Correct the minimum duration first.";

beforeEach(() => {
  resetPage();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function byId<T extends HTMLElement = HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

/** A stylesheet variable's value, as the page's root holds it. */
function token(name: string): string {
  return currentStyle(document.documentElement).getPropertyValue(name).trim();
}

describe("a held action", () => {
  it("shows the red badge over its top-right corner, out of its flow, with its label dimmed and its reason as its title", () => {
    useStylesheet();
    const add = (heldReason: string | null) => (
      <HeldButton id="add" class="btn" disabled={false} heldReason={heldReason} onClick={() => {}}>
        Add Preset
      </HeldButton>
    );
    const { rerender } = render(add(REASON));
    const button = byId<HTMLButtonElement>("add");
    const badge = button.querySelector<HTMLElement>(".btn-problem")!;
    const style = currentStyle(badge);
    const labelOpacity = () => currentStyle(button.querySelector(".btn-label")!).opacity;

    expect(currentStyle(button).position).toBe("relative");
    expect([style.position, style.top, style.right]).toEqual(["absolute", "-6px", "-6px"]);
    expect(style.color).toBe(token("--error"));
    expect(badge.getAttribute("aria-hidden")).toBe("true");
    expect(button.classList.contains("shows-problem")).toBe(true);
    const dimmed = labelOpacity();
    expect(button.title).toBe(REASON);
    // A text button keeps its own label as its name.
    expect(button.hasAttribute("aria-label")).toBe(false);

    rerender(add(null));
    expect(labelOpacity()).not.toBe(dimmed);
  });

  it("with a dot, turns the dot red while held, in place of the badge, and its label names it and is its title while no reason shows", () => {
    useStylesheet();
    const apply = (props: { dot: boolean; disabled: boolean; heldReason: string | null }) => (
      <HeldButton id="apply" class="icon-btn" label="Apply" {...props} onClick={() => {}}>
        <span class="material-symbol-icon">save</span>
      </HeldButton>
    );
    const { rerender } = render(apply({ dot: true, disabled: false, heldReason: null }));
    const button = byId<HTMLButtonElement>("apply");
    const dot = () => button.querySelector<HTMLElement>(".unsaved-dot")!;
    const labelOpacity = () => currentStyle(button.querySelector(".btn-label")!).opacity;
    const unheld = labelOpacity();
    expect(button.getAttribute("aria-label")).toBe("Apply");
    expect(button.title).toBe("Apply");
    expect(dot().hidden).toBe(false);
    expect(button.classList.contains("shows-problem")).toBe(false);
    expect(currentStyle(dot()).backgroundColor).toBe(token("--huggins-orange"));

    rerender(apply({ dot: true, disabled: false, heldReason: REASON }));
    expect(button.classList.contains("shows-problem")).toBe(true);
    expect(button.querySelector(".btn-problem")).toBeNull();
    expect(dot().hidden).toBe(false);
    expect(currentStyle(dot()).backgroundColor).toBe(token("--error"));
    expect(labelOpacity()).not.toBe(unheld);
    expect(button.getAttribute("aria-label")).toBe("Apply");
    expect(button.title).toBe(REASON);

    rerender(apply({ dot: false, disabled: true, heldReason: null }));
    expect(dot().hidden).toBe(true);
    expect(button.disabled).toBe(true);
    expect(button.title).toBe("Apply");
  });
});

describe("a held action's move to its field", () => {
  /** Renders a flagged field that `reveal` moves to, with its `show`. */
  function field(reveal: FieldReveal<"min">, show: () => void) {
    return (
      <ValidatedField problem={{ message: "Use seconds." }} flagged={true} reveal={{ from: reveal, field: "min", show }}>
        {(control) => <input {...control} id="min" type="text" />}
      </ValidatedField>
    );
  }

  it("shows the field's section and then focuses the field within the reveal, without preventScroll or a scroll first", () => {
    const reveal = createFieldReveal<"min">();
    const steps: string[] = [];
    const focus = HTMLElement.prototype.focus;
    vi.spyOn(HTMLElement.prototype, "focus").mockImplementation(function (this: HTMLElement, options?: FocusOptions) {
      steps.push(`focus ${this.id}, preventScroll ${options?.preventScroll === true}`);
      focus.call(this, options);
    });
    const scrolls = vi.spyOn(Element.prototype, "scrollIntoView");
    render(field(reveal, () => steps.push("show")));
    expect(steps).toEqual([]);

    reveal.reveal("min");
    expect(steps).toEqual(["show", "focus min, preventScroll false"]);
    expect(document.activeElement).toBe(byId("min"));
    expect(scrolls).not.toHaveBeenCalled();
  });

  it("runs the latest render's show, and nothing once the field is gone", () => {
    const reveal = createFieldReveal<"min">();
    const shown: string[] = [];
    const { rerender, unmount } = render(field(reveal, () => shown.push("first")));
    rerender(field(reveal, () => shown.push("second")));
    reveal.reveal("min");
    expect(shown).toEqual(["second"]);

    unmount();
    reveal.reveal("min");
    expect(shown).toEqual(["second"]);
  });
});

describe("a field's tooltip", () => {
  const TIP_WIDTH = 200;
  const TIP_HEIGHT = 40;

  /** Lays out the field's icon at `left` to `left + 20` and `top` to `top + 20`, and its tooltip at its own size. */
  function stubBoxes(icon: { left: number; top: number }) {
    const original = Element.prototype.getBoundingClientRect;
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      if (this.classList.contains("vfield-icon")) {
        return new DOMRect(icon.left, icon.top, 20, 20);
      }
      if (this.classList.contains("vfield-tip")) {
        return new DOMRect(0, 0, TIP_WIDTH, TIP_HEIGHT);
      }
      return original.call(this);
    });
  }

  it("sits above its icon, its right edge just past the icon's, and stays 8 px inside the window near either edge", () => {
    const icon = { left: 480, top: 300 };
    stubBoxes(icon);
    render(
      <ValidatedField problem={{ message: "Use seconds." }} flagged={true}>
        {(control) => <input {...control} id="min" type="text" />}
      </ValidatedField>
    );
    fireEvent.focus(byId("min"));
    const tip = document.querySelector<HTMLElement>(".vfield-tip")!;
    // The icon's right edge, 500, and 6 px past it, less the tooltip's width; above it, 10 px clear.
    expect([tip.dataset.place, tip.style.left, tip.style.top]).toEqual(["above", "306px", "250px"]);

    icon.left = 10;
    window.dispatchEvent(new Event("resize"));
    expect(tip.style.left).toBe("8px");

    icon.left = window.innerWidth - 24;
    window.dispatchEvent(new Event("resize"));
    expect(tip.style.left).toBe(`${window.innerWidth - TIP_WIDTH - 8}px`);
  });
});

describe("a submit field", () => {
  it("submits on Enter, and not on an Enter that ends composing text, as an IME's does", () => {
    const onEnter = vi.fn();
    render(<SubmitField id="name" value="Beach" problem={null} flagged={false} onInput={() => {}} onEnter={onEnter} />);
    const field = byId<HTMLInputElement>("name");

    fireEvent.keyDown(field, { key: "Enter", isComposing: true });
    expect(onEnter).not.toHaveBeenCalled();
    fireEvent.keyDown(field, { key: "Enter" });
    expect(onEnter).toHaveBeenCalledTimes(1);
  });
});
