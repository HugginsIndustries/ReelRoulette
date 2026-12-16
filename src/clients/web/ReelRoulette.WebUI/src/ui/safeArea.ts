/** The screen's safe-area insets in CSS pixels: the notch or camera cutout, the status bar, and the home indicator. */
export interface Insets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

/** The class of a hidden box whose padding holds the safe-area insets, which only the stylesheet can read. */
export const SAFE_AREA_PROBE_CLASS = "safe-area-probe";

/** The safe-area insets, from a probe's padding, which holds them. */
export function readSafeArea(probe: HTMLElement): Insets {
  const style = getComputedStyle(probe);
  const read = (value: string) => Math.round(Number.parseFloat(value) || 0);
  return { top: read(style.paddingTop), right: read(style.paddingRight), bottom: read(style.paddingBottom), left: read(style.paddingLeft) };
}

/** The probe the page keeps for script, put back once it has left the page. */
let pageProbe: HTMLElement | null = null;

/** The safe-area insets now, as a box placed by script reads them. They're 0 where the screen has none. */
export function safeAreaNow(): Insets {
  if (!pageProbe?.isConnected) {
    pageProbe = document.createElement("div");
    pageProbe.className = SAFE_AREA_PROBE_CLASS;
    document.body.append(pageProbe);
  }
  return readSafeArea(pageProbe);
}
