import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { centeredScrollTop, openingScrollTop, type QueueRow } from "../queue/queueTab";
import { formatSelectionCount, SELECT_CHECK_CLASS, SELECTED_CLASS, type SelectClick } from "../selection/selection";
import { useApp } from "./appContext";
import { Icon } from "./Icon";
import { ItemThumbnail } from "./ItemThumbnail";
import { MENU_RING_CLASS } from "./menuModel";
import { prefersReducedMotion } from "./reducedMotion";
import { DragHandle, useReorder, type Reorder } from "./Reorder";
import { SelectionActions } from "./SelectionActions";
import { rowOffsets, rowRange } from "./virtualList";

/** Where the list is scrolled to, and how tall its viewport is, which decide the rows it renders. */
interface ListView {
  top: number;
  height: number;
}

/**
 * The Queue tab: the queue's rows, played ones dimmed and the playing one marked, each with its drag handle, its frame
 * thumbnail, as tall as its picture's shape makes it, its name, which a tap plays, and its selection check, and the
 * selection bar at its foot. A right-click or a long press on a row opens its menu. The list renders only the rows near
 * its viewport, each placed after the heights of the rows before it, and opens scrolled to the playing entry.
 *
 * With Auto scroll on, the list centers the playing row as the tab opens, at once, and as the playing entry changes while
 * it shows, smoothly unless the user prefers less motion or it's the first play since the page loaded, waiting for a drag
 * to end, and again once that row grows; in between, the user scrolls it freely. With nothing playing, or Auto scroll
 * off, a change moves nothing, and the tab opens with the row before the playing entry, or the one last played, at its
 * top.
 */
export function QueueTab() {
  const { queueTab, contextMenu } = useApp();
  const rows = queueTab.rows.value;
  const opened = queueTab.opened.value;
  const selecting = queueTab.selection.active.value;
  // Each row shows whether it's selected.
  queueTab.selection.version.value;
  const ringed = queueTab.ringedKey.value;
  const list = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<ListView>({ top: 0, height: 0 });
  const heights = useMemo(() => rows.map((row) => row.height), [rows]);
  const reorder = useReorder({
    keys: rows.map((row) => String(row.key)),
    nameOf: (key) => rows.find((row) => String(row.key) === key)?.name ?? "",
    onMove: (_from, to, moved) => queueTab.move(to, moved),
    group: queueTab.group,
    rowHeights: heights
  });
  // While a selected row drags, the other selected rows are gathered into it, and the list leaves them out.
  const { gathered } = reorder;
  const shownRows = useMemo(() => (gathered.size === 0 ? rows : rows.filter((row) => !gathered.has(String(row.key)))), [rows, gathered]);
  const offsets = useMemo(() => rowOffsets(shownRows.map((row) => row.height)), [shownRows]);
  const playingKey = queueTab.playingKey.value;
  const playingHeight = rows.find((row) => row.state === "playing")?.height ?? null;
  /** Whether the playing entry, or its row's height, changed during a drag, so the list centers it once the drag ends. */
  const centerAfterDrag = useRef(false);
  /**
   * The entry that last played, kept while nothing plays, whether or not the list followed it, so a play centers once,
   * though nothing plays while its session starts, and a play of the entry that stopped, as Previous after Stop's, leaves
   * the list where it was. It's null until something plays after the page loads, so that play centers at once, as an
   * opening does, rather than gliding across the whole list as a reload's reopen would.
   */
  const lastPlayingKey = useRef<number | null>(null);
  /**
   * The entry the list last centered and its row's height then, so it centers that row again once the row grows, as a
   * random pick's does when its thumbnail's size arrives.
   */
  const centered = useRef<{ key: number; height: number } | null>(null);

  /** Scrolls the list to center the playing row, smoothly unless `instant` or the user prefers less motion. */
  function centerPlaying(instant: boolean): void {
    const element = list.current;
    const index = rows.findIndex((row) => row.state === "playing");
    if (!element || index < 0) {
      return;
    }
    centered.current = { key: rows[index]!.key, height: rows[index]!.height };
    const top = centeredScrollTop(offsets, index, element.clientHeight);
    if (instant || prefersReducedMotion()) {
      element.scrollTop = top;
      setView({ top: element.scrollTop, height: element.clientHeight });
    } else {
      element.scrollTo({ top, behavior: "smooth" });
    }
  }

  /** Whether a change of the playing entry centers it now: Auto scroll is on, something plays, and the tab shows. */
  function follows(): boolean {
    return queueTab.autoScroll.peek() && queueTab.playingKey.peek() !== null && queueTab.shown.peek();
  }

  useLayoutEffect(() => {
    const element = list.current!;
    const measure = () => setView({ top: element.scrollTop, height: element.clientHeight });
    measure();
    element.addEventListener("scroll", measure, { passive: true });
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(element);
    // One surface for every row, finding the row under the press; a long press on a row's play button opens it too.
    const removeMenu = contextMenu.addSurface({
      element,
      menuAt(target) {
        const key = target.closest<HTMLElement>(".queue-row")?.dataset.key;
        return key === undefined ? null : Number(key);
      },
      open: (key, point) => queueTab.openRowMenu(key, point),
      pressOn: ".queue-row-play"
    });
    return () => {
      element.removeEventListener("scroll", measure);
      observer?.disconnect();
      removeMenu();
    };
  }, []);

  // Each time the tab shows, it opens on the playing entry: centered with Auto scroll, and otherwise with the row before
  // it at the top.
  useLayoutEffect(() => {
    const element = list.current;
    if (opened === 0 || !element) {
      return;
    }
    if (follows()) {
      centerPlaying(true);
    } else {
      element.scrollTop = openingScrollTop(offsets, queueTab.openingIndex());
      setView({ top: element.scrollTop, height: element.clientHeight });
    }
  }, [opened]);

  /** Centers the playing row now, or once a drag ends when one is going. */
  function follow(instant: boolean): void {
    if (reorder.dragging !== null) {
      centerAfterDrag.current = true;
    } else {
      centerPlaying(instant);
    }
  }

  // Auto scroll follows the playing entry.
  useLayoutEffect(() => {
    if (playingKey === null) {
      return;
    }
    const last = lastPlayingKey.current;
    lastPlayingKey.current = playingKey;
    if (playingKey !== last && follows()) {
      follow(last === null);
    }
  }, [playingKey]);

  // And the playing row it centered, once that row's height changes.
  useLayoutEffect(() => {
    const last = centered.current;
    if (last !== null && last.key === playingKey && last.height !== playingHeight && follows()) {
      follow(false);
    }
  }, [playingHeight]);

  useLayoutEffect(() => {
    if (reorder.dragging !== null || !centerAfterDrag.current) {
      return;
    }
    centerAfterDrag.current = false;
    if (follows()) {
      centerPlaying(false);
    }
  }, [reorder.dragging]);

  const range = rowRange(offsets, view.top, view.height);
  const shown = shownRows.slice(range.start, range.end).map((row, offset) => ({ row, index: range.start + offset }));
  // The dragged row stays rendered while it's out of view, so its drag goes on.
  const dragged = reorder.dragging === null ? -1 : shownRows.findIndex((row) => String(row.key) === reorder.dragging);
  if (dragged >= 0 && (dragged < range.start || dragged >= range.end)) {
    shown.push({ row: shownRows[dragged]!, index: dragged });
  }

  return (
    <div id="queue-tab" class={selecting ? "queue-tab is-selecting" : "queue-tab"}>
      <div id="queue-list" class="queue-list themed-scrollbar" ref={list}>
        {rows.length === 0 ? <p class="queue-empty">Nothing is queued.</p> : null}
        <div class="queue-rows" style={{ height: `${offsets[shownRows.length]}px` }}>
          {shown.map(({ row, index }) => (
            <QueueRowView
              key={row.key}
              row={row}
              top={offsets[index]!}
              reorder={reorder}
              selected={queueTab.selection.has(String(row.key))}
              ringed={ringed === row.key}
            />
          ))}
        </div>
      </div>
      <QueueSelectionBar />
    </div>
  );
}

interface QueueRowProps {
  row: QueueRow;
  top: number;
  reorder: Reorder;
  selected: boolean;
  ringed: boolean;
}

function QueueRowView({ row, top, reorder, selected, ringed }: QueueRowProps) {
  const { queueTab } = useApp();
  const key = String(row.key);
  const classes = ["queue-row", "select-host", "menu-surface", `is-${row.state}`];
  if (reorder.dragging === key) {
    classes.push("is-dragging");
  }
  if (ringed) {
    classes.push(MENU_RING_CLASS);
  }
  const click = (onCheck: boolean) => (event: MouseEvent) => {
    const selectClick: SelectClick = { onCheck, shiftKey: event.shiftKey, ctrlKey: event.ctrlKey, metaKey: event.metaKey };
    queueTab.click(row.key, selectClick);
  };
  return (
    <div ref={reorder.row(key)} class={classes.join(" ")} style={{ top: `${top}px`, height: `${row.height}px` }} data-key={key} data-item-id={row.itemId}>
      <DragHandle control={reorder.handle(key)} />
      <button type="button" class="queue-row-play" title={row.name} aria-current={row.state === "playing" ? "true" : undefined} onClick={click(false)}>
        <span class="queue-thumb" style={{ height: `${row.thumbnailHeight}px` }}>
          <ItemThumbnail itemId={row.itemId} version={row.thumbnailVersion} exists={row.hasThumbnail} />
        </span>
        <span class="queue-name">{row.name}</span>
      </button>
      <span class={selected ? `${SELECT_CHECK_CLASS} ${SELECTED_CLASS}` : SELECT_CHECK_CLASS} title={selected ? "Deselect" : "Select"} onClick={click(true)}>
        <Icon name="check_circle" class="is-filled" />
      </span>
    </div>
  );
}

/**
 * The selection bar, which always shows: how many rows are selected, out of how many are queued, and Queue actions,
 * whose menu opens above the bar and closes on a press outside it or a pick.
 */
function QueueSelectionBar() {
  const { queueTab } = useApp();
  return (
    <div id="queue-selection-bar" class="selection-bar">
      <span id="queue-selection-count" class="selection-count">{formatSelectionCount(queueTab.selection.count.value, queueTab.rows.value.length)}</span>
      <SelectionActions
        id="queue-actions"
        menuId="queue-actions-menu"
        label="Queue actions"
        open={queueTab.actionsOpen}
        groups={queueTab.actionsGroups.value}
        onToggle={queueTab.toggleActions}
        onClose={queueTab.closeActions}
      />
    </div>
  );
}
