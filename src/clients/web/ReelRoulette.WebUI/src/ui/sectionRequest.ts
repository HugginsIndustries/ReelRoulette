import type { RefObject } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";

/**
 * Scrolls its tab to the section `inside` is in each time `request` counts another, once `open` has opened what the
 * request shows.
 */
export function useSectionRequest(request: number, inside: RefObject<Element | null>, open?: () => void): void {
  // A request made before this rendered was for an earlier page.
  const handled = useRef(request);
  // Before the page is drawn, so what the request came with never shows away from its place.
  useLayoutEffect(() => {
    if (request === handled.current) {
      return;
    }
    handled.current = request;
    open?.();
    inside.current!.closest("section")?.scrollIntoView?.({ block: "start" });
  }, [request]);
}
