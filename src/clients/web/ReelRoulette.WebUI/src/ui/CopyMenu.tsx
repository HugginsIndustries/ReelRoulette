import type { RefObject } from "preact";
import { useRef } from "preact/hooks";
import { useApp } from "./appContext";
import { copyItem } from "./copyText";
import { useMenuSurface } from "./Menu";

/**
 * Gives the element the returned ref holds a menu with only a copy of `text`, named by `what` as `copyItem` names it,
 * and no menu while `text` is empty.
 */
export function useCopyMenu<T extends Element>(what: string, text: string, label?: string): RefObject<T | null> {
  const { copyText } = useApp();
  const element = useRef<T>(null);
  useMenuSurface(element, () => (text ? [[copyItem(copyText, what, text, { label })]] : null));
  return element;
}

/** A value in a list of them, with a menu whose Copy copies it. `what` names it in the popup, such as "client ID". */
export function CopiedValue({ what, value, ...attributes }: { what: string; value: string; id?: string; title?: string }) {
  const element = useCopyMenu<HTMLElement>(what, value, "Copy");
  return <dd {...attributes} class="menu-surface" ref={element}>{value}</dd>;
}
