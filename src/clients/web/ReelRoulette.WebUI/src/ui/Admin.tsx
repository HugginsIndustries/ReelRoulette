import type { RefObject } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import type { AdminPage } from "../admin/admin";
import { COLUMN_MIN_WIDTH, defaultColumns, dropInto, dropTarget, placeColumns, slotsFor, type DropTarget, type PlacedColumns, type Slots } from "../admin/adminColumns";
import { ADMIN_CARD_ORDER, ADMIN_CARDS, DEFAULT_LAYOUT_REASON, HEIGHT_STEP } from "../admin/adminLayout";
import { autoScrollStep, dragStarts, HOLD_TO_LIFT_MS } from "../reorder/reorder";
import { useApp } from "./appContext";
import { ClientsCard, ControlCard, EventsCard, ServerCard, SourcesCard, TestingCard, WebAccessCard, type CardRef } from "./AdminCards";
import { BackupsCard, DuplicatesCard, RefreshCard, TransferCard } from "./AdminLibraryCards";
import { DuplicateReview } from "./DuplicateReview";
import { Dialog } from "./Dialog";
import { Icon } from "./Icon";
import { ImportDialog } from "./ImportDialog";
import { LogViewer } from "./LogViewer";
import { LONG_PRESS_MOVE_PX } from "./longPress";
import { Popups } from "./Notifications";
import { TextTabs } from "./TextTabs";

const PAGES = [
  { tab: "admin" as const, label: "Admin", problem: false },
  { tab: "activity" as const, label: "Activity", problem: false }
];

/**
 * Admin, over the whole page, the header included, as Auto Tag is, while it shows. It is an in-app dialog rendered in
 * the stage, beside Auto Tag, so it covers the player and the panel, keeps the player's shortcuts off, and shows the
 * in-app dialogs, the context menus, and the popups over itself. It has no bell, as Auto Tag has none: what pops up in
 * it is in the player's bell's list once it closes.
 */
export function Admin() {
  const { admin } = useApp();
  return admin.open.value ? <AdminView /> : null;
}

/**
 * Its bar has the Admin and Activity tabs, the Admin tab's Edit Layout, and Close, which takes focus as it opens.
 * Escape and Android's back gesture close it as Close does, or go back from duplicate review, which takes the place of
 * the bar and both tabs while it shows. Both tabs stay rendered, so a tab switch or a review keeps what a card's fields
 * hold. The import dialog renders here rather than in its card, so it shows whichever tab or review is showing when an
 * upload finishes, and the card's own styles, such as its heading's, stay off it.
 */
function AdminView() {
  const { admin } = useApp();
  const close = useRef<HTMLButtonElement>(null);
  const page = admin.page.value;
  const editing = admin.layout.editing.value;
  const review = admin.duplicates.groups.value;
  const remap = admin.transfer.remap.value;
  return (
    <Dialog id="admin" class="page-overlay" onCancel={() => (review ? admin.duplicates.close() : admin.close())} initialFocus={close} backdropCancels={false}>
      <div class="admin-bar" hidden={review !== null}>
        <TextTabs<AdminPage> tabs={PAGES} active={page} label="Admin pages" class="admin-tabs" onShow={(next) => admin.showPage(next)} />
        <span class="admin-bar-space" />
        {page === "admin" ? (
          <button
            id="admin-edit-layout"
            type="button"
            class={editing ? "icon-btn active" : "icon-btn"}
            aria-label={editing ? "Done" : "Edit layout"}
            title={editing ? "Done" : "Edit layout"}
            onClick={() => admin.layout.setEditing(!editing)}
          >
            <Icon name={editing ? "check" : "edit"} />
          </button>
        ) : null}
        <button ref={close} id="admin-close" type="button" class="icon-btn" aria-label="Close" title="Close" onClick={() => admin.close()}>
          <Icon name="close" />
        </button>
      </div>
      <AdminTab shown={page === "admin" && review === null} />
      <ActivityTab shown={page === "activity" && review === null} />
      {review ? <DuplicateReview groups={review} /> : null}
      {remap ? <ImportDialog request={remap} /> : null}
      <Popups host="admin" />
    </Dialog>
  );
}

/**
 * The Admin tab: Edit Layout's strip while editing, and the cards in columns. While editing, a card moves by dragging
 * it and a list card resizes by its bottom edge.
 */
function AdminTab({ shown }: { shown: boolean }) {
  const { admin } = useApp();
  const layout = admin.layout;
  const columns = layout.columns.value;
  const editing = layout.editing.value;
  const cardLayout = useCardLayout(columns, layout.heights.value, editing);
  return (
    <div class="admin-page" hidden={!shown}>
      {editing ? (
        <div class="edit-strip" id="admin-edit-strip">
          <span class="edit-strip-hint">Drag a card within its column or to another; drop it between columns for a new one. Drag a list's bottom edge to resize it. On a touch screen, hold a card first.</span>
          <button
            id="admin-reset-layout"
            type="button"
            class="btn btn-small"
            disabled={columns === null}
            title={columns === null ? DEFAULT_LAYOUT_REASON : undefined}
            onClick={() => void layout.reset()}
          >
            Reset Layout
          </button>
        </div>
      ) : null}
      <div class="admin-body themed-scrollbar">
        <div class={editing ? "admin-grid is-editing" : "admin-grid"} ref={cardLayout.grid}>
          <ServerCard cardRef={cardLayout.card("server")} />
          <WebAccessCard cardRef={cardLayout.card("web")} />
          <ControlCard cardRef={cardLayout.card("control")} />
          <RefreshCard cardRef={cardLayout.card("refresh")} />
          <TransferCard cardRef={cardLayout.card("transfer")} />
          <BackupsCard cardRef={cardLayout.card("backups")} resizable={editing} />
          <SourcesCard cardRef={cardLayout.card("sources")} resizable={editing} />
          <DuplicatesCard cardRef={cardLayout.card("duplicates")} />
          <TestingCard cardRef={cardLayout.card("testing")} resizable={editing} />
          <div class="drop-spot" ref={cardLayout.dropSpot} hidden></div>
        </div>
      </div>
    </div>
  );
}

/**
 * The Activity tab: the Log Viewer on the left, beside Connected clients above API events in a column of the Admin tab's
 * least column width, each filling the window's height and scrolling inside, or on a narrower window all three stacked,
 * the Log Viewer first.
 */
function ActivityTab({ shown }: { shown: boolean }) {
  return (
    <div class="admin-page" hidden={!shown}>
      <div class="admin-body themed-scrollbar">
        <div class="activity-grid" style={{ "--admin-column-min-width": `${COLUMN_MIN_WIDTH}px` }}>
          <LogViewer shown={shown} />
          <ClientsCard />
          <EventsCard />
        </div>
      </div>
    </div>
  );
}

interface Pointer {
  x: number;
  y: number;
}

/**
 * Follows one pointer until it lifts or is cancelled: `onMove` for each move, `onFrame` with the last position each
 * frame while `framing()`, and `onEnd` at the end. The returned function ends it early.
 */
function track(
  start: PointerEvent,
  handlers: { onMove(event: PointerEvent): void; framing(): boolean; onFrame(pointer: Pointer): void; onEnd(): void }
): () => void {
  let pointer: Pointer = { x: start.clientX, y: start.clientY };
  let frame = 0;
  let ended = false;
  const tick = () => {
    if (handlers.framing()) handlers.onFrame(pointer);
    frame = requestAnimationFrame(tick);
  };
  const move = (event: PointerEvent) => {
    if (event.pointerId !== start.pointerId) return;
    pointer = { x: event.clientX, y: event.clientY };
    handlers.onMove(event);
  };
  const end = (event?: PointerEvent) => {
    if (ended || (event && event.pointerId !== start.pointerId)) return;
    ended = true;
    cancelAnimationFrame(frame);
    document.removeEventListener("pointermove", move);
    document.removeEventListener("pointerup", end);
    document.removeEventListener("pointercancel", end);
    handlers.onEnd();
  };
  frame = requestAnimationFrame(tick);
  document.addEventListener("pointermove", move);
  document.addEventListener("pointerup", end);
  document.addEventListener("pointercancel", end);
  return () => end();
}

function sameTarget(a: DropTarget | null, b: DropTarget | null): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Places the Admin tab's cards in columns as their sizes change: each card its column's width and its content's height,
 * or for a list card its height in steps, no less than its other contents with a little of its list. The columns are
 * the user's, or until they arrange them the default for the window. Positions go straight to the cards' styles, so
 * measuring and dragging render nothing.
 *
 * While editing, a card follows the pointer that drags it, and only the columns it involves change: its own closes up
 * behind it, and the one it would land in opens a space, outlined, where it will land; a new column shows as a bar, or
 * an outline in an empty slot, and appears, like an emptied column going away, only on the drop. A mouse drags once it
 * moves a few pixels; a finger lifts a card once it has held still a moment, so a swipe still scrolls. A list card's
 * bottom edge resizes it in steps. Either change keeps the columns as shown as this device's layout.
 */
function useCardLayout(
  columns: string[][] | null,
  heights: Readonly<Record<string, number>>,
  editing: boolean
): { grid: RefObject<HTMLDivElement | null>; dropSpot: RefObject<HTMLDivElement | null>; card: (key: string) => CardRef } {
  const { admin } = useApp();
  const layout = admin.layout;
  const grid = useRef<HTMLDivElement>(null);
  const dropSpot = useRef<HTMLDivElement>(null);
  const cards = useRef(new Map<string, HTMLElement>());
  const refs = useRef(new Map<string, CardRef>());
  const placeNow = useRef<() => void>(() => {});

  useLayoutEffect(() => {
    const area = grid.current!;
    const scroller = area.parentElement!;
    /** Each card's height in pixels, and each list card's least height in steps, as last measured. */
    const measured = new Map<string, number>();
    const least = new Map<string, number>();
    /** While a card is moved or resized, the columns as shown when it started, and the heights it changes. */
    let working: string[][] | null = null;
    let workingHeights: Record<string, number> | null = null;
    let drag: { key: string; target: DropTarget | null } | null = null;
    let shown: { columns: string[][]; slots: Slots; base: PlacedColumns } | null = null;

    const listSteps = (key: string) => ADMIN_CARDS.find((card) => card.key === key)?.height;
    const heightOf = (key: string) => measured.get(key) ?? 0;

    function measure(keys: readonly string[], slots: Slots): void {
      for (const key of keys) cards.current.get(key)!.style.width = `${slots.width}px`;
      area.classList.add("is-measuring");
      for (const key of keys) {
        const height = cards.current.get(key)!.offsetHeight;
        if (listSteps(key) === undefined) measured.set(key, height);
        else least.set(key, Math.ceil(height / HEIGHT_STEP));
      }
      area.classList.remove("is-measuring");
      for (const key of keys) {
        const steps = listSteps(key);
        if (steps === undefined) continue;
        const height = Math.max((workingHeights ?? layout.heights.peek())[key] ?? steps, least.get(key) ?? 1) * HEIGHT_STEP;
        cards.current.get(key)!.style.height = `${height}px`;
        measured.set(key, height);
      }
    }

    function place(): void {
      const width = area.clientWidth;
      if (!width) return;
      const slots = slotsFor(width);
      const keys = ADMIN_CARD_ORDER.filter((key) => cards.current.has(key));
      measure(keys, slots);
      const saved = layout.columns.peek()?.map((column) => column.filter((key) => keys.includes(key))).filter((column) => column.length > 0);
      const columnsShown = working ?? saved ?? defaultColumns(keys, slots.lefts.length, heightOf);
      const target = drag?.target ?? null;
      const space = drag && target?.kind === "into" ? { column: target.column, index: target.index, height: heightOf(drag.key) } : null;
      const placed = placeColumns(columnsShown, slots, heightOf, space);
      placed.spots.forEach((spot, key) => {
        if (drag?.key === key) return;
        const element = cards.current.get(key)!;
        element.style.left = `${spot.left}px`;
        element.style.top = `${spot.top}px`;
      });
      showDropSpot(placed, slots);
      area.style.height = `${placed.height}px`;
      shown = { columns: columnsShown, slots, base: space ? placeColumns(columnsShown, slots, heightOf) : placed };
    }

    function showDropSpot(placed: PlacedColumns, slots: Slots): void {
      const spot = dropSpot.current;
      if (!spot) return;
      const target = drag?.target ?? null;
      let box: { left: number; top: number; width: number; height: number; bar?: boolean } | null = null;
      if (drag && target?.kind === "into") {
        const column = placed.rows.flatMap((row) => row.columns).find((candidate) => candidate.index === target.column);
        if (column?.space) box = { left: column.space.left, top: column.space.top, width: slots.width, height: column.space.height };
      } else if (drag && target?.kind === "new") {
        const row = placed.rows[target.row]!;
        if (target.slot < slots.lefts.length && target.slot === row.columns.length) {
          box = { left: slots.lefts[target.slot]!, top: row.top, width: slots.width, height: heightOf(drag.key) };
        } else {
          const list = row.columns;
          const left =
            target.slot === 0
              ? list[0]!.left - 8
              : target.slot === list.length
                ? list[list.length - 1]!.left + slots.width + 4
                : (list[target.slot - 1]!.left + slots.width + list[target.slot]!.left) / 2 - 2;
          box = { left, top: row.top, width: 4, height: Math.max(120, row.bottom - row.top), bar: true };
        }
      }
      spot.hidden = box === null;
      spot.classList.toggle("is-bar", !!box?.bar);
      if (box) Object.assign(spot.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px` });
    }

    function autoScroll(pointer: Pointer): void {
      const box = scroller.getBoundingClientRect();
      scroller.scrollTop += autoScrollStep(pointer.y, box.top, box.bottom);
    }

    function move(start: PointerEvent, key: string, card: HTMLElement): void {
      const box = card.getBoundingClientRect();
      const grab = { x: start.clientX - box.left, y: start.clientY - box.top };
      const touch = start.pointerType === "touch";
      if (!touch) start.preventDefault();
      let before: string[][] = [];
      const begin = () => {
        before = (shown?.columns ?? []).map((keys) => [...keys]);
        working = before.map((keys) => keys.filter((other) => other !== key));
        drag = { key, target: null };
        card.classList.add("is-dragging");
        place();
      };
      const hold = touch ? setTimeout(begin, HOLD_TO_LIFT_MS) : undefined;
      const end = track(start, {
        onMove(event) {
          if (drag) return;
          const dx = event.clientX - start.clientX;
          const dy = event.clientY - start.clientY;
          // A finger that moves before the card lifts is a swipe, which scrolls.
          if (touch && Math.hypot(dx, dy) >= LONG_PRESS_MOVE_PX) end();
          else if (!touch && dragStarts(dx, dy)) begin();
        },
        framing: () => drag !== null,
        onFrame(pointer) {
          autoScroll(pointer);
          const at = area.getBoundingClientRect();
          card.style.left = `${pointer.x - grab.x - at.left}px`;
          card.style.top = `${pointer.y - grab.y - at.top}px`;
          const target = shown ? dropTarget(shown.base, shown.slots, pointer.x - at.left, pointer.y - at.top) : null;
          if (drag && !sameTarget(target, drag.target)) {
            drag.target = target;
            place();
          }
        },
        onEnd() {
          clearTimeout(hold);
          if (!drag) return;
          const target = drag.target;
          const next = target && working ? dropInto(working, key, target) : before;
          card.classList.remove("is-dragging");
          drag = null;
          working = null;
          if (JSON.stringify(next) !== JSON.stringify(before)) layout.save(next, layout.heights.peek());
          place();
        }
      });
    }

    function resize(start: PointerEvent, key: string): void {
      start.preventDefault();
      working = (shown?.columns ?? []).map((keys) => [...keys]);
      workingHeights = { ...layout.heights.peek() };
      const from = workingHeights[key];
      const base = Math.round(heightOf(key) / HEIGHT_STEP);
      const scrolledFrom = scroller.scrollTop;
      let started = false;
      const apply = (pointer: Pointer) => {
        started ||= dragStarts(pointer.x - start.clientX, pointer.y - start.clientY);
        if (!started || !workingHeights) return;
        const steps = Math.max(Math.round(base + (pointer.y - start.clientY + scroller.scrollTop - scrolledFrom) / HEIGHT_STEP), least.get(key) ?? 1);
        if (steps === workingHeights[key]) return;
        workingHeights[key] = steps;
        place();
      };
      track(start, {
        onMove: (event) => apply({ x: event.clientX, y: event.clientY }),
        framing: () => started,
        onFrame(pointer) {
          autoScroll(pointer);
          apply(pointer);
        },
        onEnd() {
          const changed = started && workingHeights?.[key] !== from;
          const keptColumns = working ?? [];
          const keptHeights = workingHeights ?? {};
          working = null;
          workingHeights = null;
          if (changed) layout.save(keptColumns, keptHeights);
          place();
        }
      });
    }

    const onPointerDown = (start: PointerEvent) => {
      const target = start.target as Element | null;
      const card = target?.closest<HTMLElement>(".card");
      if (!layout.editing.peek() || start.button !== 0 || !card || card.parentElement !== area || drag || working) return;
      const key = card.id.replace(/^admin-card-/, "");
      if (target!.closest(".resize-handle")) resize(start, key);
      else move(start, key, card);
    };
    // While a card moves or resizes, a finger drags it rather than scrolling the page.
    const onTouchMove = (event: TouchEvent) => {
      if (drag || working) event.preventDefault();
    };
    area.addEventListener("pointerdown", onPointerDown);
    area.addEventListener("touchmove", onTouchMove, { passive: false });

    // Placed a frame after a size changes, so placing, which changes sizes, doesn't run inside the observer.
    let frame = 0;
    const queue = () => {
      if (!frame) {
        frame = requestAnimationFrame(() => {
          frame = 0;
          place();
        });
      }
    };
    placeNow.current = place;
    place();
    const observer = window.ResizeObserver ? new ResizeObserver(queue) : null;
    observer?.observe(area);
    cards.current.forEach((element) => observer?.observe(element));
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
      area.removeEventListener("pointerdown", onPointerDown);
      area.removeEventListener("touchmove", onTouchMove);
      placeNow.current = () => {};
    };
  }, []);

  // The saved layout, a reset, and a list card's resize handle showing or hiding place the cards again.
  useLayoutEffect(() => placeNow.current(), [columns, heights, editing]);

  return {
    grid,
    dropSpot,
    card(key) {
      let ref = refs.current.get(key);
      if (!ref) {
        ref = (element: HTMLElement | null) => {
          if (element) cards.current.set(key, element);
          else cards.current.delete(key);
        };
        refs.current.set(key, ref);
      }
      return ref;
    }
  };
}
