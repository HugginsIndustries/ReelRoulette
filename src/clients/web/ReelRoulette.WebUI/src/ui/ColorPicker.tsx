import type { HTMLAttributes, RefObject } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { HEX_COLOR_PROBLEM, hexToHsv, hsvFollowing, hsvToHex, PROFILE_COLORS, readColor, type Hsv } from "../profiles/profileColors";
import { isFlagged } from "../validation/fieldValidation";
import { ValidatedField } from "./FieldValidation";
import { keepInside, WINDOW_MARGIN } from "./placement";

export interface ColorPickerProps {
  open: boolean;
  /** The color button, which opens and closes it, and which it shows under. */
  anchor: RefObject<HTMLElement | null>;
  /** The last valid color, as lower-case `#rrggbb`. */
  color: string;
  /** Each valid change, at once. */
  onChange(color: string): void;
  /** A press outside it and its button, or Escape. */
  onClose(): void;
  /** The random button's color, from the color shown. */
  pickRandom(current: string): string;
  /** Whether the hex field is flagged, as it changes, so the dialog can mark the tab it is on and hold Save. */
  onFlaggedChange?(flagged: boolean): void;
}

/** How far it sits from its button, in pixels. */
const ANCHOR_GAP = 6;

const clamp01 = (value: number) => Math.min(1, Math.max(0, value || 0));

/**
 * A press on an element and the drag that follows it, with a mouse or a finger, for the element's handlers: `move(x, y)`
 * gets the pointer's place across and down the element, each from 0 to 1, at the press and as it moves, even outside
 * it. The element sets `touch-action: none`, so a drag on a touch screen never scrolls.
 */
function useDrag(move: (x: number, y: number) => void): HTMLAttributes<HTMLDivElement> {
  const pressId = useRef<number | null>(null);
  const at = (event: PointerEvent) => {
    const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
    move(clamp01((event.clientX - box.left) / box.width), clamp01((event.clientY - box.top) / box.height));
  };
  const end = (event: PointerEvent) => {
    if (pressId.current === event.pointerId) pressId.current = null;
  };
  return {
    onPointerDown: (event) => {
      if (event.pointerType === "mouse" && event.button !== 0) return;
      event.preventDefault();
      pressId.current = event.pointerId;
      event.currentTarget.setPointerCapture?.(event.pointerId);
      at(event);
    },
    onPointerMove: (event) => {
      if (pressId.current === event.pointerId) at(event);
    },
    onPointerUp: end,
    onPointerCancel: end,
    onLostPointerCapture: end
  };
}

/**
 * The color picker in Add Profile and Edit Profile, drawn by the app so it looks the same on every device, in a popover
 * under its button, or above it where the window has no room below: a square for saturation and brightness, the hue
 * slider beside it, the palette's colors as one-tap quick picks, and the hex field, under the field validation pattern,
 * which always shows the color's value, with the random button at its right. Each valid change applies at once. The
 * caller opens and closes it, with its button too; it asks to close on a press outside it and its button, and on
 * Escape, which it takes before the dialog it is in. However it closes, a hex field that is empty or not valid goes
 * back to the last valid color. It is fixed, so the dialog's scrolling page doesn't clip it.
 */
export function ColorPicker(props: ColorPickerProps) {
  const { open, anchor, color, onChange, pickRandom } = props;
  const [text, setText] = useState(color);
  // Where the square and the slider stand, which a gray leaves at the hue it had.
  const [hsv, setHsv] = useState(() => hexToHsv(color));
  const popover = useRef<HTMLDivElement>(null);
  const onClose = useRef(props.onClose);
  onClose.current = props.onClose;
  /** Escape closed it, so the dialog's close request that the same key sends goes no further. */
  const swallowCancel = useRef(false);
  const shown = readColor(text) ?? color;
  const problem = readColor(text) ? null : { message: HEX_COLOR_PROBLEM };
  const onFlaggedChange = useRef(props.onFlaggedChange);
  onFlaggedChange.current = props.onFlaggedChange;
  const flagged = isFlagged(problem);
  useLayoutEffect(() => onFlaggedChange.current?.(flagged), [flagged]);

  // A color from outside, as when the dialog opens on a profile's, shows in the field and moves the square and the
  // slider to it. One that came from here already shows.
  useLayoutEffect(() => {
    if (readColor(text) !== color) {
      setText(color);
      setHsv((from) => hsvFollowing(from, color));
    }
  }, [color]);

  useLayoutEffect(() => {
    if (!open && !readColor(text)) setText(color);
  }, [open]);

  // Under the button, or above it where the window has no room below, kept inside the window.
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const element = popover.current;
      const button = anchor.current;
      if (!element || !button) return;
      const box = button.getBoundingClientRect();
      const below = box.bottom + ANCHOR_GAP;
      const top =
        below + element.offsetHeight + WINDOW_MARGIN <= window.innerHeight
          ? below
          : Math.max(WINDOW_MARGIN, box.top - element.offsetHeight - ANCHOR_GAP);
      element.style.left = `${Math.round(keepInside(box.left, element.offsetWidth, window.innerWidth))}px`;
      element.style.top = `${Math.round(top)}px`;
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open]);

  useLayoutEffect(() => {
    if (!open) return;
    // A press on its button is left to the button, which closes it.
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Node && (popover.current?.contains(target) || anchor.current?.contains(target))) return;
      onClose.current();
    };
    // Heard from the window, before the dialog hears it, so only the popover closes.
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      swallowCancel.current = true;
      setTimeout(() => (swallowCancel.current = false), 0);
      onClose.current();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open]);

  // Heard while it is closed too, since Escape closes it before the dialog's close request comes.
  useEffect(() => {
    const onCancel = (event: Event) => {
      if (!swallowCancel.current) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    document.addEventListener("cancel", onCancel, true);
    return () => document.removeEventListener("cancel", onCancel, true);
  }, []);

  /** Shows and applies `value`, moving the square and the slider to `next`, by default to `value`, a gray keeping the hue. */
  function take(value: string, next: Hsv = hsvFollowing(hsv, value)): void {
    setHsv(next);
    setText(value);
    onChange(value);
  }

  const square = useDrag((x, y) => {
    const next = { ...hsv, s: x, v: 1 - y };
    take(hsvToHex(next), next);
  });
  const slider = useDrag((_x, y) => {
    const next = { ...hsv, h: Math.min(y * 360, 359.9) };
    take(hsvToHex(next), next);
  });

  if (!open) {
    return null;
  }
  return (
    <div ref={popover} class="color-popover" style={{ "--hue": String(hsv.h) }}>
      <div class="color-picker-main">
        <div class="color-sv" title="Saturation and brightness" {...square}>
          <span class="color-sv-thumb" style={{ left: `${hsv.s * 100}%`, top: `${(1 - hsv.v) * 100}%`, "--thumb": shown }}></span>
        </div>
        <div class="color-hue" title="Hue" {...slider}>
          <span class="color-hue-thumb" style={{ top: `${(hsv.h / 360) * 100}%` }}></span>
        </div>
      </div>
      <div class="color-quick">
        {PROFILE_COLORS.map((swatch) => (
          <button
            key={swatch}
            type="button"
            class={swatch === shown ? "color-swatch is-chosen" : "color-swatch"}
            title={swatch}
            aria-label={swatch}
            style={{ "--swatch": swatch }}
            onClick={() => take(swatch)}
          ></button>
        ))}
      </div>
      <div class="color-hex-row">
        <ValidatedField problem={problem} flagged={isFlagged(problem)}>
          {(control) => (
            <input
              {...control}
              type="text"
              class="ctl"
              placeholder="Enter hex value"
              aria-label="Color as a hex value"
              autocomplete="off"
              spellcheck={false}
              value={text}
              onInput={(event) => {
                const typed = event.currentTarget.value;
                setText(typed);
                const value = readColor(typed);
                if (value) {
                  setHsv((from) => hsvFollowing(from, value));
                  onChange(value);
                }
              }}
            />
          )}
        </ValidatedField>
        <button type="button" class="icon-btn" aria-label="Random color" title="Random color" onClick={() => take(pickRandom(shown))}>
          <span class="material-symbol-icon">casino</span>
        </button>
      </div>
    </div>
  );
}
