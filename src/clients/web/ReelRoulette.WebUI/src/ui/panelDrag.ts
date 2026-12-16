import type { PanelFrame, PanelHost } from "../panel/panelHost";
import { otherSide, sideOf, type PanelSide, type PanelTab } from "../panel/panelLayout";
import { dropIndex, insertIndex, insertShifts, itemShifts, moveEntry, spanOf, type Span } from "../reorder/reorder";
import { trackDrag, type DragPointer } from "./drag";
import { prefersReducedMotion } from "./reducedMotion";

/** How far above or below a tab row the pointer may be and still be over it, in pixels. */
const ROW_REACH = 24;

/** A tab row as it was laid out when a drag started, each item, a tab or the merged row's divider, in its order. */
interface Row {
  list: HTMLElement;
  /** The panel it is in, whose width the pointer can be over it across. */
  box: DOMRect;
  items: { element: HTMLElement; tab: PanelTab | null; span: Span }[];
}

/** Where a dragged tab would land: in its own row, on its side or merged past the divider, at `to` among that side's tabs; at `to` in the other panel's row; or on the zone. */
type Target = { kind: "own"; side: PanelSide; to: number } | { kind: "other"; to: number } | { kind: "zone" } | null;

function tabOf(element: Element): PanelTab | null {
  return element.id.startsWith("panel-tab-") ? (element.id.slice("panel-tab-".length) as PanelTab) : null;
}

/** The rows that show, as laid out now. */
function measureRows(stage: Element): Row[] {
  return Array.from(stage.querySelectorAll<HTMLElement>("aside.panel")).flatMap((aside) => {
    const list = aside.querySelector<HTMLElement>(".panel-tablist");
    if (aside.hidden || !list) return [];
    const items = Array.from(list.children)
      .filter((element): element is HTMLElement => element instanceof HTMLElement && !element.hidden)
      .map((element) => ({ element, tab: tabOf(element), span: spanOf(element.getBoundingClientRect(), "x") }));
    return [{ list, box: aside.getBoundingClientRect(), items }];
  });
}

/** The tab icon under `pointer` on a tab row that shows, with its tab, or null. */
export function tabIconAt(stage: Element, pointer: DragPointer): { tab: PanelTab; element: HTMLElement } | null {
  for (const row of measureRows(stage)) {
    const list = row.list.getBoundingClientRect();
    if (pointer.y < list.top || pointer.y > list.bottom) continue;
    const item = row.items.find(({ tab, span }) => tab !== null && pointer.x >= span.start && pointer.x <= span.end);
    if (item?.tab) return { tab: item.tab, element: item.element };
  }
  return null;
}

function over(row: Row, pointer: DragPointer): boolean {
  const list = row.list.getBoundingClientRect();
  return pointer.x >= row.box.left && pointer.x <= row.box.right && pointer.y >= list.top - ROW_REACH && pointer.y <= list.bottom + ROW_REACH;
}

/** The gap between a row's items, or null for a row with fewer than two. */
function gapOf(row: Row): number | null {
  const [first, second] = row.items;
  return first && second ? second.span.start - first.span.end : null;
}

function shift(items: Row["items"], shifts: readonly number[], skip: HTMLElement | null = null): void {
  items.forEach((item, index) => {
    if (item.element !== skip) {
      item.element.style.transform = shifts[index] ? `translateX(${shifts[index]}px)` : "";
    }
  });
}

/**
 * Drags a tab icon from a press on it, by mouse or touch, starting once the pointer moves, with no hold. A copy of the
 * icon follows the pointer, along its row while over it and lifted free once it leaves, and the icons it passes slide
 * aside. Dropped in its own row it reorders the row, merged on the other side of the divider it moves to that side, on
 * the other panel's row it moves there, and, while the other side's panel doesn't show, over the place that panel would
 * take, outlined while it's over it, it opens a panel there with it. Anywhere else, or a cancelled pointer, puts it back.
 */
export function dragTab(start: PointerEvent, tab: PanelTab, button: HTMLElement, panel: PanelHost): void {
  if (start.pointerType === "mouse" && start.button !== 0) return;
  const stage = button.closest<HTMLElement>(".fullscreen-stage");
  if (!stage) return;
  if (start.pointerType === "mouse") start.preventDefault();

  let rows: Row[] = [];
  let source: Row | null = null;
  let from = -1;
  let ghost: HTMLElement | null = null;
  let zone: Zone | null = null;
  let divider: { element: HTMLElement; hidden: boolean } | null = null;
  let grab = { x: 0, y: 0 };
  let target: Target = null;

  /** Puts the icons back in place, sliding back unless motion is reduced. */
  function clear(): void {
    for (const row of rows) {
      shift(row.items, []);
    }
  }

  function place(pointer: DragPointer): void {
    if (!ghost || !source) return;
    const sourceBox = source.items[from]!.element.getBoundingClientRect();
    const width = source.items[from]!.span.end - source.items[from]!.span.start;
    const center = pointer.x - grab.x + width / 2;
    const row = rows.find((each) => over(each, pointer)) ?? null;
    // Along its row while over a row, and lifted free once it leaves.
    ghost.classList.toggle("is-lifted", !row);
    ghost.style.left = `${pointer.x - grab.x}px`;
    ghost.style.top = `${row ? sourceBox.top + (row.list.getBoundingClientRect().top - source.list.getBoundingClientRect().top) : pointer.y - grab.y}px`;
    clear();
    if (row === source) {
      const spans = source.items.map((item) => item.span);
      const to = dropIndex(spans, from, center);
      target = { kind: "own", ...landing(to) };
      shift(source.items, itemShifts(spans, from, to), source.items[from]!.element);
    } else if (row) {
      const spans = row.items.map((item) => item.span);
      const to = insertIndex(spans, center);
      target = { kind: "other", to };
      // Room for the tab and a gap: the row's own, or with one tab in it, its own row's.
      shift(row.items, insertShifts(spans, to, width + (gapOf(row) ?? gapOf(source) ?? 0)));
    } else {
      target = zone && pointer.x >= zone.left && pointer.x <= zone.right ? { kind: "zone" } : null;
    }
    // The outline shows exactly while a drop would open a panel there.
    if (zone) zone.element.hidden = target?.kind !== "zone";
  }

  /**
   * Where the dragged tab lands at `to` in its own row: on its own side, or merged, on the side of the divider it is
   * on, and where among that side's tabs.
   */
  function landing(to: number): { side: PanelSide; to: number } {
    const order = moveEntry(source!.items, from, to);
    const at = order.findIndex((item) => item.tab === tab);
    const dividerAt = order.findIndex((item) => item.tab === null);
    if (dividerAt < 0) {
      return { side: sideOf(panel.layout.peek(), tab), to: at };
    }
    return at < dividerAt ? { side: "left", to: at } : { side: "right", to: at - dividerAt - 1 };
  }

  function end(): void {
    clear();
    for (const row of rows) {
      row.list.classList.remove("slides");
    }
    ghost?.remove();
    zone?.element.remove();
    button.classList.remove("is-drag-source");
    if (divider) divider.element.hidden = divider.hidden;
  }

  trackDrag(start, {
    capture: button,
    onStart(pointer) {
      // Where the pointer took the icon, before showing the divider moves it.
      const box = button.getBoundingClientRect();
      grab = { x: start.clientX - box.left, y: start.clientY - box.top };
      // The merged row's divider shows while a tab drags, even with one side empty, so a tab can be dropped across it.
      const list = button.closest<HTMLElement>(".panel-tablist");
      const line = list?.querySelector<HTMLElement>(".panel-tab-divider") ?? null;
      if (line) {
        divider = { element: line, hidden: line.hidden };
        line.hidden = false;
      }
      rows = measureRows(stage);
      source = rows.find((row) => row.list === list) ?? null;
      from = source ? source.items.findIndex((item) => item.element === button) : -1;
      if (!source || from < 0) {
        end();
        return;
      }
      for (const row of rows) {
        row.list.classList.toggle("slides", !prefersReducedMotion());
      }
      ghost = button.cloneNode(true) as HTMLElement;
      ghost.removeAttribute("id");
      ghost.className = "tab panel-tab drag-ghost";
      Object.assign(ghost.style, { width: `${box.width}px`, height: `${box.height}px` });
      stage.appendChild(ghost);
      button.classList.add("is-drag-source");
      zone = dropZone(stage, panel, tab, source.box);
      place(pointer);
    },
    onMove: place,
    onDrop() {
      const dropped = target;
      end();
      const layout = panel.layout.peek();
      const own = sideOf(layout, tab);
      if (dropped?.kind === "zone") {
        panel.moveTab(tab, layout[otherSide(own)].tabs.length);
      } else if (dropped?.kind === "other" || (dropped?.kind === "own" && dropped.side !== own)) {
        panel.moveTab(tab, dropped.to);
      } else if (dropped?.kind === "own") {
        panel.reorderTab(own, layout[own].tabs.indexOf(tab), dropped.to);
      }
    },
    onCancel: end
  });
}

/** An outline where a panel will sit, and where it reaches across the window. */
interface Zone {
  element: HTMLElement;
  left: number;
  right: number;
}

/**
 * An outline where a dragged panel, or the panel a dragged tab opens, will sit: along the stage's `side` edge, `width`
 * wide and as tall as `box`, a panel's box. It shows only while a drop there counts.
 */
function dropOutline(stage: HTMLElement, side: PanelSide, width: number, box: DOMRect): Zone {
  const edges = stage.getBoundingClientRect();
  const left = side === "left" ? edges.left : edges.right - width;
  const element = document.createElement("div");
  element.className = "drop-spot";
  element.dataset.side = side;
  element.hidden = true;
  Object.assign(element.style, { left: `${left}px`, top: `${box.top}px`, width: `${width}px`, height: `${box.height}px` });
  stage.appendChild(element);
  return { element, left, right: left + width };
}

/**
 * Where a tab dropped opens a panel on the other side of the player from its own, while two panels can show and that
 * side's panel doesn't: the place that panel will take, at the width it will open at.
 */
function dropZone(stage: HTMLElement, panel: PanelHost, tab: PanelTab, box: DOMRect): Zone | null {
  if (panel.mode.peek() !== "split") return null;
  const side = otherSide(sideOf(panel.layout.peek(), tab));
  if (panel.frames.some((frame) => frame.shows.peek() && frame.side.peek() === side)) return null;
  return dropOutline(stage, side, panel.openingWidth(side, tab), box);
}

/**
 * Drags a panel by its grip to the other side of the player: past the player's middle, an outline shows where it will
 * sit, at the stage's other edge, in the place of a panel there, and dropped there it swaps sides with that panel, or
 * merged, the merged panel moves. A cancelled pointer, or a drop short of the middle, leaves it.
 */
export function dragPanel(start: PointerEvent, frame: PanelFrame, aside: HTMLElement, panel: PanelHost): void {
  if (start.pointerType === "mouse" && start.button !== 0) return;
  const stage = aside.closest<HTMLElement>(".fullscreen-stage");
  const player = stage?.querySelector<HTMLElement>(".player-col");
  if (!stage || !player) return;
  if (start.pointerType === "mouse") start.preventDefault();
  const other = otherSide(panel.frames[frame].side.peek());
  const grip = start.currentTarget as HTMLElement;
  let outline: HTMLElement | null = null;
  let across = false;

  function end(): void {
    outline?.remove();
    grip.classList.remove("is-dragging");
  }

  trackDrag(start, {
    capture: grip,
    onStart() {
      grip.classList.add("is-dragging");
      const box = aside.getBoundingClientRect();
      outline = dropOutline(stage, other, box.width, box).element;
    },
    onMove(pointer) {
      const room = player.getBoundingClientRect();
      const middle = room.left + room.width / 2;
      across = other === "left" ? pointer.x < middle : pointer.x > middle;
      if (outline) outline.hidden = !across;
    },
    onDrop() {
      end();
      if (across) panel.movePanel();
    },
    onCancel: end
  });
}
