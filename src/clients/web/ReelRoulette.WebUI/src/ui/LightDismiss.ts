import type { ReadonlySignal } from "@preact/signals";
import { useLayoutEffect, useRef } from "preact/hooks";

export interface LightDismissOptions {
  /** The popover is open. */
  open: ReadonlySignal<boolean>;
  /** Whether a press on `target` leaves it open, as one inside it or on the button that opens it does. */
  keepsOpen(target: Node | null): boolean;
  /** A press outside it closes it, leaving focus where the press puts it. */
  onPressOutside(): void;
}

/**
 * Closes a popover, something a button opens over the page, such as the bell's list or the rating's stars, on a press
 * outside it, which still does what it does. The press is heard from the page, in the capture phase.
 */
export function useLightDismiss(options: LightDismissOptions): void {
  const latest = useRef(options);
  latest.current = options;

  useLayoutEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (!latest.current.open.peek() || latest.current.keepsOpen(event.target as Node | null)) return;
      latest.current.onPressOutside();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, []);
}
