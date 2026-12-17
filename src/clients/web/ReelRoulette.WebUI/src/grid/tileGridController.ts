import { autoScrollStep } from "../reorder/reorder";
import { prefersReducedMotion } from "../ui/reducedMotion";
import {
  DEFAULT_TARGET_ROW_HEIGHT,
  MAX_TARGET_ROW_HEIGHT,
  MIN_TARGET_ROW_HEIGHT,
  clampTargetRowHeight,
  computeAvailableLayoutWidth,
  getTileLeftOffsets,
  tileGap
} from "./tileGridLayout";
import { createTileMoves, itemBox, layoutBoxes, overlaps, type TileBox } from "./tileGridMove";
import { createTileGridRows, type TileGridModel, type TileGridRows } from "./tileGridRows";
import {
  createVirtualizerState,
  findFirstVisibleRowIndexForOffset,
  findRowIndexForItem,
  findVisibleRowRange,
  measureTrailingItemsHeight,
  type TileGridVirtualizerState,
  type VisibleGridWindow
} from "./tileGridVirtualizer";
import { createGridZoom, zoomOverscanPx, type GridZoomStart, type ZoomPoint, type ZoomView } from "./tileGridZoom";

const RESIZE_DEBOUNCE_MS = 90;
const MIN_FALLBACK_WIDTH = 280;
/** How wide a scrollbar drawn over the content is taken to be, which no browser reports, to center it in the margin. */
const OVERLAY_SCROLLBAR_WIDTH = 8;
/** A tile whose box moves less than this, in CSS pixels, on every edge, takes its place without a move. */
const SAME_BOX_PX = 0.5;

/** The screen's device pixels to a CSS pixel, which a browser zoom changes. */
function currentDevicePixelRatio(): number {
  return window.devicePixelRatio || 1;
}

function emptyLayout(): TileGridVirtualizerState {
  return { rows: [], offsetIndex: { rowTopOffsets: [], rowBottomOffsets: [], totalExtentHeight: 0 } };
}

function sameBox(a: TileBox, b: TileBox): boolean {
  return (
    Math.abs(a.left - b.left) < SAME_BOX_PX &&
    Math.abs(a.top - b.top) < SAME_BOX_PX &&
    Math.abs(a.width - b.width) < SAME_BOX_PX &&
    Math.abs(a.height - b.height) < SAME_BOX_PX
  );
}

export interface TileGridCoverage {
  scrollTop: number;
  viewportBottom: number;
  extentHeight: number;
  /** Height of the rows holding the last page of loaded tiles, or 0 for a grid that doesn't load in pages. */
  lastPageHeight: number;
}

/** The row height a zoom over the grid aims the rows at, and the gap between tiles at that height. */
export interface GridZoomFigures {
  rowHeight: number;
  gap: number;
}

/**
 * Why the grid laid its tiles out again: its items changed, their shapes changed, a zoom settled at a new row height,
 * or its width or the screen's pixels changed.
 */
export type TileGridLayoutCause = "content" | "shape" | "zoom" | "size";

/** Where a row of tiles is in the grid's content, and the room around it, as a scroll to it needs. */
export interface TileGridRowPlace {
  /** The row's top in the grid's content, and its height, without the gap below it. */
  top: number;
  height: number;
  /** The top of the row before it, or 0 for the first row. */
  previousTop: number;
  /** The height of all the rows, and of the grid's view. */
  extent: number;
  viewHeight: number;
}

/** A point on the screen, or in the grid's content. */
export interface TileGridPoint {
  x: number;
  y: number;
}

/** A row of a layout the grid doesn't show, in the grid's content. */
export interface TileGridPlanRow {
  /** The row's top in the grid's content, and its height. */
  top: number;
  height: number;
  /** The index of the row's first item. */
  first: number;
  /** Each tile's left edge, from the rows' left edge, and its width. */
  tiles: readonly { left: number; width: number }[];
}

export interface TileGridController<T> {
  /**
   * Shows `items`, at the top unless `resetScroll` is false. A grid that glides moves its tiles from where they showed
   * to their new places, keeping the first tile in view that stays at its height in the view. No items shows the empty
   * message, unless `emptyForNow` says the grid is empty only for now, as while a drag carries every tile.
   */
  setContent(input: { items: readonly T[]; resetScroll?: boolean; emptyForNow?: boolean }): void;
  /** Marks the playing tile, by its key, or none, on the tiles shown and on those shown later. */
  setPlayingKey(key: string | null): void;
  /** Marks the tile a menu acts on alone, by its key, or none, on the tiles shown and on those shown later. */
  setMenuKey(key: string | null): void;
  /** Marks the selected tiles, by their keys, as `isSelected` says, on the tiles shown and on those shown later. */
  setSelection(isSelected: (key: string) => boolean): void;
  /**
   * The items' shapes changed, as when movies' tiles start or stop showing their posters, which lays the tiles out again
   * at once, or, while the grid is hidden, as it next shows, keeping the first item in view at the view's top.
   */
  reshape(): void;
  measureCoverage(): TileGridCoverage | null;
  /** Lays the tiles out now, if a change while the grid was hidden waits for it to show. */
  flushDeferredLayout(): void;
  /** Where the row holding the tile with `key` is, or null while the tile isn't laid out or the layout waits. */
  rowPlace(key: string): TileGridRowPlace | null;
  /** Scrolls the grid to `top`, as near as its ends let it, smoothly or at once. */
  scrollTo(top: number, smooth: boolean): void;
  /**
   * Lays `items` out as the grid would, at its width and row height now, without showing them, as where a dragged tile
   * would land is found on: its rows, in the grid's content.
   */
  plan(items: readonly T[]): TileGridPlanRow[];
  /**
   * Where `pointer` is in the grid's content, from the rows' left edge and the content's top, while it's over the grid,
   * empty or not, or null off it, or while the grid is hidden.
   */
  contentPoint(pointer: TileGridPoint): TileGridPoint | null;
  /**
   * While `pointer` is over the grid, scrolls it a frame's step toward the edge the pointer is near, as under a dragged
   * tile, if it's near one, and answers where the pointer is in the content then, as `contentPoint` does, or null off it.
   */
  scrollNearEdge(pointer: TileGridPoint): TileGridPoint | null;
  destroy(): void;
}

export interface TileGridOptions {
  /** What an empty grid reads, and its class, or nothing. */
  empty?: { text: string; className: string };
  onCoverage?: (coverage: TileGridCoverage) => void;
  /** How many items a page holds, for a grid that loads its items in pages, as the coverage reports. */
  coveragePageSize?: number;
  /** The row height the rows aim for, a whole number of pixels from 120 to 300. Defaults to 160. */
  rowHeight?: number;
  /** A zoom over the grid settled at a new row height for the rows to aim for. */
  onRowHeightChange?: (rowHeight: number) => void;
  /**
   * A zoom over the grid showed a scale, or settled when `settled` says so: the row height it would settle at there, or
   * settled at, and the gap at that height.
   */
  onZoom?: (zoom: GridZoomFigures, settled: boolean) => void;
  /** Whether a finger's moves now drag a tile rather than scroll the grid, as `liftTile` says. */
  holdsTouch?: () => boolean;
  /** Whether new content glides: tiles move from where they showed to their new places. */
  glide?: boolean;
  /**
   * Where a tile new to a glide starts: from the box of the tile shown before with the key this answers, as a dropped
   * tile starts from the gap it lands in, or, for null, fading in where it lands.
   */
  enterFrom?: (key: string) => string | null;
  /** The grid laid its tiles out again, and shows them, for `cause`. */
  onLayout?: (cause: TileGridLayoutCause) => void;
  /** Whether a zoom over the grid is refused now, as while a tile drags over it. */
  refusesZoom?: () => boolean;
}

/** A tile to keep at its height in the view through a layout: its key, its index then, and how far down it the top is. */
interface Anchor {
  key: string;
  itemIndex: number;
  fraction: number;
}

/**
 * A grid of tiles in justified rows, which renders only the rows near the view, one tile per item, as `model` makes
 * them. Ctrl+scroll, a trackpad pinch, and a two-finger pinch over it zoom the row height the rows aim for: the rows
 * scale as one picture while the gesture lasts, then reflow once at the new row height when it settles, with the tile
 * under the pointer keeping its vertical place and each tile in view moving from where it showed to its new place, or at
 * once with reduced motion.
 */
export function createTileGridController<T>(
  container: HTMLElement,
  model: TileGridModel<T>,
  options: TileGridOptions = {}
): TileGridController<T> {
  let browseRoot: HTMLElement | null = null;
  let scrollEl: HTMLElement | null = null;
  let topSpacerEl: HTMLElement | null = null;
  let rowsEl: HTMLElement | null = null;
  let gridRows: TileGridRows<T> | null = null;
  let bottomSpacerEl: HTMLElement | null = null;
  let emptyEl: HTMLElement | null = null;

  let items: readonly T[] = [];
  let playingKey: string | null = null;
  let menuKey: string | null = null;
  let isSelected: (key: string) => boolean = () => false;
  let targetRowHeight = options.rowHeight ?? DEFAULT_TARGET_ROW_HEIGHT;
  /** The items the rows were laid out from, which a layout deferred while the grid is hidden can outlive. */
  let laidOutItems: readonly T[] = [];
  /** A change of the tiles' shapes, now or once the grid shows, keeps the first item in view where it was. */
  let keepFirstItemInView = false;
  let virtualizerState = emptyLayout();
  let layoutWidth = computeAvailableLayoutWidth(container.clientWidth || MIN_FALLBACK_WIDTH);
  /** The device pixel ratio the rows were laid out on, which a browser zoom changes without changing their width. */
  let layoutDevicePixelRatio = 1;
  let lastVisibleStart = -1;
  let lastVisibleEnd = -1;
  let resizeTimer: ReturnType<typeof setTimeout> | null = null;
  let resizeObserver: ResizeObserver | null = null;
  let layoutStale = false;
  /** Why the layout that waits for the grid to show is due: a change of shapes outranks one of content. */
  let staleCause: TileGridLayoutCause = "content";
  let pendingScrollReset = false;
  /** Content that came during a zoom gesture, which its settle shows, starting at the top if any of it asked to. */
  let pendingContent: { items: readonly T[]; resetScroll: boolean } | null = null;
  const tileMoves = createTileMoves();

  const zoom = createGridZoom({ begin: beginZoom, show: showZoom, settle: settleZoom });

  function ensureBrowseShell(): void {
    if (browseRoot) {
      return;
    }

    browseRoot = document.createElement("div");
    browseRoot.className = "tile-grid-browse";

    if (options.empty) {
      emptyEl = document.createElement("p");
      emptyEl.className = options.empty.className;
      emptyEl.hidden = true;
      browseRoot.appendChild(emptyEl);
    }

    scrollEl = document.createElement("div");
    scrollEl.className = "tile-grid-scroll themed-scrollbar";
    scrollEl.addEventListener("scroll", onScroll, { passive: true });
    // Passive where they never cancel. The wheel and a pinch's moves cancel the browser's own scroll and zoom.
    scrollEl.addEventListener("wheel", onWheel, { passive: false });
    scrollEl.addEventListener("touchstart", onTouchStart, { passive: true });
    scrollEl.addEventListener("touchmove", onTouchMove, { passive: false });
    scrollEl.addEventListener("touchend", onTouchEnd, { passive: true });
    scrollEl.addEventListener("touchcancel", onTouchEnd, { passive: true });
    scrollEl.addEventListener("gesturestart", onGestureStart);

    topSpacerEl = document.createElement("div");
    topSpacerEl.className = "tile-grid-spacer tile-grid-spacer-top";

    // The layer around the rows clips them while a zoom scales them, so a gesture never adds a scrollbar or resizes
    // the grid.
    const zoomEl = document.createElement("div");
    zoomEl.className = "tile-grid-zoom";
    rowsEl = document.createElement("div");
    rowsEl.className = "tile-grid-rows";
    zoomEl.appendChild(rowsEl);
    gridRows = createTileGridRows(rowsEl, model);
    gridRows.setPlayingKey(playingKey);
    gridRows.setMenuKey(menuKey);
    gridRows.setSelection(isSelected);

    bottomSpacerEl = document.createElement("div");
    bottomSpacerEl.className = "tile-grid-spacer tile-grid-spacer-bottom";

    scrollEl.appendChild(topSpacerEl);
    scrollEl.appendChild(zoomEl);
    scrollEl.appendChild(bottomSpacerEl);
    browseRoot.appendChild(scrollEl);

    container.replaceChildren(browseRoot);

    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(() => {
        scheduleResizeReflow();
      });
      resizeObserver.observe(browseRoot);
    }
  }

  /**
   * The grid reaches into its tab's right margin, so its scrollbar sits centered in that margin rather than beside the
   * tiles. A scrollbar that takes room, which the gutter keeps, takes it from the margin, and a padding of the rest keeps
   * the tiles to the same width either way.
   */
  function placeScrollbar(scroll: HTMLElement): void {
    const tab = container.parentElement;
    const margin = (tab && Number.parseFloat(getComputedStyle(tab).paddingRight)) || 0;
    // The room a scrollbar takes: the box's width less its content and padding.
    const bar = Math.max(0, scroll.offsetWidth - scroll.clientWidth);
    // Its middle at the margin's middle; one wider than the margin reaches past it.
    const reach = Math.max(bar, (margin + (bar || OVERLAY_SCROLLBAR_WIDTH)) / 2);
    const marginRight = `${-reach}px`;
    const paddingRight = `${reach - bar}px`;
    if (scroll.style.marginRight !== marginRight) {
      scroll.style.marginRight = marginRight;
    }
    if (scroll.style.paddingRight !== paddingRight) {
      scroll.style.paddingRight = paddingRight;
    }
  }

  // Places the scrollbar first, then lays the rows out to the scroller's width less its scrollbar and the padding that
  // places it, which is the tab's width inside its margins, whether a scrollbar takes room or not.
  function measureLayoutWidth(): number {
    if (!scrollEl) {
      return computeAvailableLayoutWidth(container.clientWidth || MIN_FALLBACK_WIDTH);
    }
    placeScrollbar(scrollEl);
    return computeAvailableLayoutWidth(scrollEl.clientWidth - (Number.parseFloat(scrollEl.style.paddingRight) || 0));
  }

  /**
   * Lays the rows out at the grid's width and the row height they aim for, on the screen's device pixels, and sets the
   * gap between them, which the stylesheet reads from the rows' layer, when it changes.
   */
  function layOut(): void {
    const devicePixelRatio = currentDevicePixelRatio();
    layoutDevicePixelRatio = devicePixelRatio;
    layoutWidth = measureLayoutWidth();
    virtualizerState = createVirtualizerState(items.map(model.aspectOf), layoutWidth, targetRowHeight, devicePixelRatio);
    laidOutItems = items;
    const gap = `${tileGap(targetRowHeight, devicePixelRatio)}px`;
    if (rowsEl && rowsEl.style.getPropertyValue("--tile-grid-gap") !== gap) {
      rowsEl.style.setProperty("--tile-grid-gap", gap);
    }
  }

  function rebuildVirtualizer(resetScroll: boolean, cause: TileGridLayoutCause): void {
    const anchor = keepFirstItemInView && !resetScroll ? firstItemInView() : null;
    keepFirstItemInView = false;
    layOut();
    lastVisibleStart = -1;
    lastVisibleEnd = -1;
    if (resetScroll && scrollEl) {
      scrollEl.scrollTop = 0;
    }
    if (!anchor || !scrollToItem(anchor)) {
      updateVisibleRows(true);
    }
    options.onLayout?.(cause);
  }

  function isPlaceholder(item: T | undefined): boolean {
    return item !== undefined && (model.isPlaceholder?.(item) ?? false);
  }

  /** Whether `next` lays out as the items laid out now: the same keys, in order, at the same shapes. */
  function laysOutAsShown(next: readonly T[]): boolean {
    return (
      next.length === laidOutItems.length &&
      next.every((item, index) => {
        const shown = laidOutItems[index]!;
        return model.keyOf(item) === model.keyOf(shown) && model.aspectOf(item) === model.aspectOf(shown);
      })
    );
  }

  /** The index of the item with `key` in the items now, looked for at `hint` first, or -1. */
  function indexOfKey(key: string, hint: number): number {
    const at = items[hint];
    if (at !== undefined && model.keyOf(at) === key) {
      return hint;
    }
    return items.findIndex((item) => model.keyOf(item) === key);
  }

  /**
   * The item at the start of the first row in view, as the rows were laid out, and how far down that row the view's top
   * is, from 0 at its top to 1 at its bottom, or null with no row in view.
   */
  function firstItemInView(): Anchor | null {
    const { rows, offsetIndex } = virtualizerState;
    if (!scrollEl || rows.length === 0) {
      return null;
    }
    const scrollTop = scrollEl.scrollTop;
    const rowIndex = findFirstVisibleRowIndexForOffset(offsetIndex.rowBottomOffsets, scrollTop);
    const row = rows[rowIndex]!;
    // The row's first item that isn't a placeholder, which moves with the gap it holds.
    let itemIndex = row.startItemIndex;
    while (itemIndex < row.startItemIndex + row.tiles.length - 1 && isPlaceholder(laidOutItems[itemIndex])) {
      itemIndex++;
    }
    const item = laidOutItems[itemIndex];
    if (item === undefined || isPlaceholder(item)) {
      return null;
    }
    const fraction = Math.min(1, Math.max(0, (scrollTop - offsetIndex.rowTopOffsets[rowIndex]!) / Math.max(1, row.rowHeight)));
    return { key: model.keyOf(item), itemIndex, fraction };
  }

  /** The row holding the item with `key` in the layout now, looked for at `hint` first, or -1. */
  function rowOfKey(key: string, hint: number): number {
    const index = indexOfKey(key, hint);
    return index < 0 ? -1 : findRowIndexForItem(virtualizerState.rows, index);
  }

  /**
   * Scrolls the new layout so the anchor's item's row sits at the view's top as far down as it was, and answers whether
   * the item is still laid out.
   */
  function scrollToItem(anchor: Anchor): boolean {
    const rowIndex = rowOfKey(anchor.key, anchor.itemIndex);
    if (rowIndex < 0) {
      return false;
    }
    showAt(virtualizerState.offsetIndex.rowTopOffsets[rowIndex]! + anchor.fraction * virtualizerState.rows[rowIndex]!.rowHeight);
    return true;
  }

  /**
   * Scrolls the layout to `top`, as near as its ends let it, showing its rows first, so the scroll position fits within
   * them, and reports the coverage once it has.
   */
  function showAt(top: number): void {
    if (!scrollEl) {
      return;
    }
    const { offsetIndex } = virtualizerState;
    const viewportHeight = scrollEl.clientHeight;
    const scrollTop = Math.min(Math.max(0, top), Math.max(0, offsetIndex.totalExtentHeight - viewportHeight));
    showWindow(findVisibleRowRange(offsetIndex, scrollTop, viewportHeight), true);
    // A write that moves nothing is left out, since it can cut a smooth scroll or a touch's fling short.
    if (Math.abs(scrollEl.scrollTop - scrollTop) >= SAME_BOX_PX) {
      scrollEl.scrollTop = scrollTop;
    }
    reportCoverage();
  }

  function updateVisibleRows(force = false): void {
    if (!scrollEl || !topSpacerEl || !gridRows || !bottomSpacerEl) {
      return;
    }

    if (virtualizerState.rows.length === 0) {
      topSpacerEl.style.height = "0px";
      bottomSpacerEl.style.height = "0px";
      gridRows.clear();
      lastVisibleStart = 0;
      lastVisibleEnd = 0;
      return;
    }

    if (showWindow(findVisibleRowRange(virtualizerState.offsetIndex, scrollEl.scrollTop, scrollEl.clientHeight), force)) {
      reportCoverage();
    }
  }

  /**
   * Shows the rows of `window`, unless they already show and `force` is off. True when it showed them. It reports no
   * coverage, since a zoom's settle shows its rows before it scrolls to them.
   */
  function showWindow(window: VisibleGridWindow, force: boolean): boolean {
    if (!topSpacerEl || !gridRows || !bottomSpacerEl) {
      return false;
    }
    if (!force && lastVisibleStart === window.firstVisibleRow && lastVisibleEnd === window.endExclusive) {
      return false;
    }

    lastVisibleStart = window.firstVisibleRow;
    lastVisibleEnd = window.endExclusive;

    topSpacerEl.style.height = `${window.topSpacerHeight}px`;
    bottomSpacerEl.style.height = `${window.bottomSpacerHeight}px`;

    gridRows.show(virtualizerState.rows, window.firstVisibleRow, window.endExclusive, items);
    return true;
  }

  function reportCoverage(): void {
    const coverage = measureCoverage();
    if (coverage && options.onCoverage) {
      options.onCoverage(coverage);
    }
  }

  function measureCoverage(): TileGridCoverage | null {
    if (!scrollEl) {
      return null;
    }
    return {
      scrollTop: scrollEl.scrollTop,
      viewportBottom: scrollEl.scrollTop + Math.max(0, scrollEl.clientHeight),
      extentHeight: virtualizerState.offsetIndex.totalExtentHeight,
      lastPageHeight: options.coveragePageSize ? measureTrailingItemsHeight(virtualizerState, options.coveragePageSize) : 0
    };
  }

  function onScroll(): void {
    // While a zoom gesture lasts the rows stay as they are, since a row coming or going would move the scaled picture.
    // The settle shows the rows for wherever the grid is then.
    if (zoom.isActive()) {
      return;
    }
    updateVisibleRows(false);
    reportCoverage();
  }

  function onWheel(event: WheelEvent): void {
    if (!event.ctrlKey) {
      return;
    }
    event.preventDefault();
    zoom.wheel(event);
  }

  function onTouchStart(event: TouchEvent): void {
    zoom.touchStart(event.touches);
  }

  // A pinch's moves, and a finger's that drag a tile, cancel the scroll.
  function onTouchMove(event: TouchEvent): void {
    const zooming = zoom.touchMove(event.touches);
    if (zooming || options.holdsTouch?.()) {
      event.preventDefault();
    }
  }

  // A touch the system cancels, as for an app switch, ends a pinch as lifting a finger does.
  function onTouchEnd(event: TouchEvent): void {
    zoom.touchEnd(event.touches.length);
  }

  // Safari's own pinch would zoom the page.
  function onGestureStart(event: Event): void {
    event.preventDefault();
  }

  /** Where the rows' layer's top-left corner is on the screen, before a gesture scales it. */
  function layerOrigin(): ZoomPoint {
    const box = scrollEl!.getBoundingClientRect();
    return { x: box.left, y: box.top + (virtualizerState.offsetIndex.rowTopOffsets[lastVisibleStart] ?? 0) - scrollEl!.scrollTop };
  }

  /** The grid's view on the screen. */
  function viewBox(): TileBox {
    const box = scrollEl!.getBoundingClientRect();
    return { left: box.left, top: box.top, width: scrollEl!.clientWidth, height: scrollEl!.clientHeight };
  }

  function beginZoom(): GridZoomStart | null {
    if (!scrollEl || !rowsEl || scrollEl.hidden || virtualizerState.rows.length === 0 || options.refusesZoom?.()) {
      return null;
    }
    // A gesture that starts while the tiles still move finishes their move first.
    tileMoves.finish();
    // The rows that fill the view at the smallest scale the gesture can reach, wherever it scales around.
    const minScale = MIN_TARGET_ROW_HEIGHT / targetRowHeight;
    const viewportHeight = scrollEl.clientHeight;
    const overscan = zoomOverscanPx(viewportHeight, minScale);
    showWindow(findVisibleRowRange(virtualizerState.offsetIndex, scrollEl.scrollTop, viewportHeight, overscan), true);
    rowsEl.style.willChange = "transform";
    const origin = layerOrigin();
    return { left: origin.x, top: origin.y, minScale, maxScale: MAX_TARGET_ROW_HEIGHT / targetRowHeight };
  }

  /** What a zoom reports at `rowHeight`: that row height and the gap the rows take at it, on this screen's pixels. */
  function zoomFigures(rowHeight: number): GridZoomFigures {
    return { rowHeight, gap: tileGap(rowHeight, currentDevicePixelRatio()) };
  }

  function showZoom(view: ZoomView): void {
    if (rowsEl) {
      rowsEl.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.scale})`;
    }
    options.onZoom?.(zoomFigures(clampTargetRowHeight(targetRowHeight * view.scale)), false);
  }

  function settleZoom(view: ZoomView, focus: ZoomPoint): void {
    if (!scrollEl || !rowsEl || !gridRows) {
      return;
    }

    // Where each tile showed, from the layout as the gesture scaled it, and the tile under the pointer, or the one
    // nearest it, with how far down that tile the pointer is. The layer starts at the first row shown, so the layout's
    // top-left corner sits that row's top above the layer's, scaled with it.
    const { rows, offsetIndex } = virtualizerState;
    const origin = layerOrigin();
    const layerTop = offsetIndex.rowTopOffsets[lastVisibleStart] ?? 0;
    const shownAt = layoutBoxes(virtualizerState, origin.x + view.x, origin.y + view.y - view.scale * layerTop, view.scale);
    const before = new Map<HTMLElement, TileBox>();
    let anchor: Anchor | null = null;
    let nearest = Infinity;
    for (const shown of gridRows.shownTiles()) {
      const place = shownAt(shown.row, shown.slot);
      before.set(shown.element, place);
      const dx = Math.max(place.left - focus.x, 0, focus.x - (place.left + place.width));
      const dy = Math.max(place.top - focus.y, 0, focus.y - (place.top + place.height));
      const distance = dx * dx + dy * dy;
      if (distance < nearest) {
        nearest = distance;
        const fraction = Math.min(1, Math.max(0, (focus.y - place.top) / Math.max(1, place.height)));
        anchor = { key: shown.key, itemIndex: rows[shown.row]!.tiles[shown.slot]!.itemIndex, fraction };
      }
    }
    rowsEl.style.transform = "";
    rowsEl.style.willChange = "";

    const rowHeight = clampTargetRowHeight(targetRowHeight * view.scale);
    if (rowHeight !== targetRowHeight) {
      targetRowHeight = rowHeight;
      options.onRowHeightChange?.(rowHeight);
    }
    options.onZoom?.(zoomFigures(rowHeight), true);

    // Content that came during the gesture shows now, in its one reflow. A new window starts at the top instead, so no
    // tile keeps its place.
    const content = pendingContent;
    pendingContent = null;
    if (content) {
      if (content.resetScroll || content.items.length === 0) {
        setContent(content);
        return;
      }
      items = content.items;
    }

    layOut();
    const next = virtualizerState.offsetIndex;
    const gridBox = viewBox();
    let scrollTop = scrollEl.scrollTop;
    if (anchor) {
      const rowIndex = rowOfKey(anchor.key, anchor.itemIndex);
      if (rowIndex >= 0) {
        // The point under the pointer stays as far down its tile, so the tile keeps its vertical place.
        const anchorRow = virtualizerState.rows[rowIndex]!;
        scrollTop = next.rowTopOffsets[rowIndex]! + anchor.fraction * anchorRow.rowHeight - (focus.y - gridBox.top);
      }
    }
    // The rows show before the grid scrolls to them, so the scroll position fits within them, and the coverage goes out
    // once it has, never pairing the new rows with the scroll position from before the zoom.
    showAt(scrollTop);
    options.onLayout?.("zoom");

    if (!prefersReducedMotion()) {
      // Tiles that showed move from where they were to their new places; tiles that come into view fade in.
      const placeOf = layoutBoxes(virtualizerState, gridBox.left, gridBox.top - scrollEl.scrollTop, 1);
      for (const shown of gridRows.shownTiles()) {
        const to = placeOf(shown.row, shown.slot);
        if (!overlaps(to, gridBox)) {
          continue;
        }
        const from = before.get(shown.element);
        if (from && overlaps(from, gridBox)) {
          tileMoves.move(shown.element, from, to);
        } else {
          tileMoves.fadeIn(shown.element);
        }
      }
    }
  }

  /**
   * Shows `next` in place of the items shown, each tile that stays moving from where it shows on the screen to its new
   * place, a move still running included, and each new tile fading in. A tile that comes into view starts from its place
   * in the layout before, off the view's edge. The first tile in view that stays, but a placeholder, which moves with its
   * gap, keeps its height in the view, so entries joining or leaving above it, as the queue's oldest do, never scroll the
   * tiles the user is looking at.
   */
  function glideTo(next: readonly T[]): void {
    if (!scrollEl || !gridRows) {
      return;
    }
    const view = viewBox();
    const keys = new Set(next.flatMap((item) => (isPlaceholder(item) ? [] : [model.keyOf(item)])));
    const shownBefore = new Map<string, TileBox>();
    let anchor: { key: string; below: number } | null = null;
    for (const shown of gridRows.shownTiles()) {
      const box = shown.element.getBoundingClientRect();
      const place = { left: box.left, top: box.top, width: box.width, height: box.height };
      shownBefore.set(shown.key, place);
      if (!anchor && keys.has(shown.key) && overlaps(place, view)) {
        anchor = { key: shown.key, below: place.top - view.top };
      }
    }
    // Every tile starts its new move from where it showed, measured above, so the moves under way end.
    tileMoves.finish();

    const before = virtualizerState;
    const itemsBefore = laidOutItems;
    const scrollTopBefore = scrollEl.scrollTop;
    items = next;
    layOut();
    lastVisibleStart = -1;
    lastVisibleEnd = -1;
    const anchorRow = anchor ? rowOfKey(anchor.key, 0) : -1;
    showAt(anchor && anchorRow >= 0 ? virtualizerState.offsetIndex.rowTopOffsets[anchorRow]! - anchor.below : scrollTopBefore);
    options.onLayout?.("content");

    if (prefersReducedMotion()) {
      return;
    }
    const placeOf = layoutBoxes(virtualizerState, view.left, view.top - scrollEl.scrollTop, 1);
    const placeBefore = layoutBoxes(before, view.left, view.top - scrollTopBefore, 1);
    let indexBefore: Map<string, number> | null = null;
    for (const shown of gridRows.shownTiles()) {
      const to = placeOf(shown.row, shown.slot);
      let from = shownBefore.get(shown.key) ?? null;
      if (!from) {
        indexBefore ??= new Map(itemsBefore.map((item, index) => [model.keyOf(item), index]));
        const index = indexBefore.get(shown.key);
        const source = index === undefined ? (options.enterFrom?.(shown.key) ?? null) : null;
        from = index === undefined ? (source === null ? null : (shownBefore.get(source) ?? null)) : itemBox(before, placeBefore, index);
      }
      if (!from) {
        if (overlaps(to, view)) {
          tileMoves.fadeIn(shown.element);
        }
      } else if ((overlaps(to, view) || overlaps(from, view)) && !sameBox(from, to)) {
        tileMoves.move(shown.element, from, to);
      }
    }
  }

  /** Lays the tiles out once the grid shows, for `cause`, which outranks a content change waiting already. */
  function deferLayout(cause: TileGridLayoutCause): void {
    if (!layoutStale || cause !== "content") {
      staleCause = cause;
    }
    layoutStale = true;
  }

  function scheduleResizeReflow(): void {
    if (resizeTimer != null) {
      clearTimeout(resizeTimer);
    }
    resizeTimer = setTimeout(() => {
      resizeTimer = null;
      // A zoom gesture's settle lays the rows out at the width it has then.
      if ((browseRoot?.clientWidth ?? 0) < 1 || scrollEl?.hidden || zoom.isActive()) {
        return;
      }
      const nextWidth = measureLayoutWidth();
      // A browser zoom changes the device pixel ratio and the grid's height, not its width, and the rows are snapped to
      // the old ratio's device pixels, so they're laid out again.
      const samePixels = currentDevicePixelRatio() === layoutDevicePixelRatio;
      if (!layoutStale && samePixels && Math.abs(nextWidth - layoutWidth) < 0.5 && items.length > 0 && virtualizerState.rows.length > 0) {
        updateVisibleRows(true);
        return;
      }
      const resetScroll = pendingScrollReset;
      const cause = layoutStale ? staleCause : "size";
      layoutStale = false;
      pendingScrollReset = false;
      rebuildVirtualizer(resetScroll, cause);
    }, RESIZE_DEBOUNCE_MS);
  }

  function setContent(input: { items: readonly T[]; resetScroll?: boolean; emptyForNow?: boolean }): void {
    ensureBrowseShell();
    // Content that comes during a zoom gesture waits for it to settle, which shows it in its one reflow.
    if (zoom.isActive()) {
      const resetScroll = input.resetScroll !== false || pendingContent?.resetScroll === true;
      pendingContent = { items: input.items, resetScroll };
      return;
    }

    const hasItems = input.items.length > 0;
    const wantsReset = input.resetScroll !== false || pendingScrollReset;
    if (!hasItems) {
      items = input.items;
      tileMoves.finish();
      if (wantsReset && scrollEl && !scrollEl.hidden && scrollEl.clientWidth >= 1) {
        scrollEl.scrollTop = 0;
        pendingScrollReset = false;
        layoutStale = false;
      } else if (wantsReset) {
        pendingScrollReset = true;
        deferLayout("content");
      }

      if (emptyEl && options.empty) {
        emptyEl.textContent = options.empty.text;
        emptyEl.hidden = input.emptyForNow === true;
      }
      if (scrollEl) {
        scrollEl.hidden = true;
      }

      virtualizerState = emptyLayout();
      laidOutItems = items;
      if (gridRows && topSpacerEl && bottomSpacerEl) {
        gridRows.clear();
        topSpacerEl.style.height = "0px";
        bottomSpacerEl.style.height = "0px";
      }
      return;
    }

    const wasShown = scrollEl !== null && !scrollEl.hidden && virtualizerState.rows.length > 0;
    if (emptyEl) {
      emptyEl.hidden = true;
    }
    if (scrollEl) {
      scrollEl.hidden = false;
    }

    if ((browseRoot?.clientWidth ?? 0) < 1) {
      items = input.items;
      deferLayout("content");
      pendingScrollReset = wantsReset;
      return;
    }

    const glide = options.glide === true && !wantsReset && wasShown && !layoutStale && !keepFirstItemInView;
    layoutStale = false;
    pendingScrollReset = false;
    if (glide && laysOutAsShown(input.items)) {
      // Only what the tiles show changed, as a flag or a picture: the rows stay, and so do the moves under way.
      items = input.items;
      laidOutItems = items;
      gridRows?.show(virtualizerState.rows, lastVisibleStart, lastVisibleEnd, items);
      return;
    }
    if (glide) {
      glideTo(input.items);
      return;
    }
    items = input.items;
    rebuildVirtualizer(wantsReset, "content");
  }

  // Moves the mark between the tiles shown, changing nothing else.
  function setPlayingKey(key: string | null): void {
    playingKey = key;
    gridRows?.setPlayingKey(key);
  }

  // Moves the ring between the tiles shown, changing nothing else.
  function setMenuKey(key: string | null): void {
    menuKey = key;
    gridRows?.setMenuKey(key);
  }

  // Changes only the marks of the tiles shown.
  function setSelection(next: (key: string) => boolean): void {
    isSelected = next;
    gridRows?.setSelection(next);
  }

  function reshape(): void {
    // A zoom gesture's settle lays the rows out with the new shapes, keeping the tile under the pointer in place.
    if (!gridRows || items.length === 0 || zoom.isActive()) {
      return;
    }
    // Tiles change shape, so a deep scroll position would land on other items: the first item in view stays at the top,
    // read from the rows as they show when the layout runs, since a hidden grid's scroll position reads 0.
    keepFirstItemInView = true;
    if ((browseRoot?.clientWidth ?? 0) < 1 || scrollEl?.hidden) {
      deferLayout("shape");
      return;
    }
    tileMoves.finish();
    rebuildVirtualizer(false, "shape");
  }

  function flushDeferredLayout(): void {
    if (!layoutStale || (browseRoot?.clientWidth ?? 0) < 1 || scrollEl?.hidden) {
      return;
    }
    const resetScroll = pendingScrollReset;
    layoutStale = false;
    pendingScrollReset = false;
    rebuildVirtualizer(resetScroll, staleCause);
  }

  function rowPlace(key: string): TileGridRowPlace | null {
    if (!scrollEl || layoutStale || scrollEl.hidden) {
      return null;
    }
    const rowIndex = rowOfKey(key, 0);
    if (rowIndex < 0) {
      return null;
    }
    const { rows, offsetIndex } = virtualizerState;
    return {
      top: offsetIndex.rowTopOffsets[rowIndex]!,
      height: rows[rowIndex]!.rowHeight,
      previousTop: rowIndex > 0 ? offsetIndex.rowTopOffsets[rowIndex - 1]! : 0,
      extent: offsetIndex.totalExtentHeight,
      viewHeight: scrollEl.clientHeight
    };
  }

  function scrollTo(top: number, smooth: boolean): void {
    if (!scrollEl) {
      return;
    }
    if (!smooth) {
      showAt(top);
      return;
    }
    const scrollTop = Math.min(Math.max(0, top), Math.max(0, virtualizerState.offsetIndex.totalExtentHeight - scrollEl.clientHeight));
    scrollEl.scrollTo({ top: scrollTop, behavior: "smooth" });
  }

  function plan(planned: readonly T[]): TileGridPlanRow[] {
    const state = createVirtualizerState(planned.map(model.aspectOf), layoutWidth, targetRowHeight, layoutDevicePixelRatio);
    return state.rows.map((row, index) => {
      const lefts = getTileLeftOffsets(row);
      return {
        top: state.offsetIndex.rowTopOffsets[index]!,
        height: row.rowHeight,
        first: row.startItemIndex,
        tiles: row.tiles.map((tile, slot) => ({ left: lefts[slot]!, width: tile.tileWidth }))
      };
    });
  }

  /**
   * The grid's box in the window, measured once, while `pointer` is over it and it shows, empty or not, or null. The rows'
   * scroller fills it, so the box is also the view's.
   */
  function boxUnder(pointer: TileGridPoint): DOMRect | null {
    if (!scrollEl || container.closest("[hidden]")) {
      return null;
    }
    const box = container.getBoundingClientRect();
    return pointer.x >= box.left && pointer.x < box.right && pointer.y >= box.top && pointer.y < box.bottom ? box : null;
  }

  function contentPoint(pointer: TileGridPoint): TileGridPoint | null {
    const box = boxUnder(pointer);
    return box && { x: pointer.x - box.left, y: pointer.y - box.top + scrollEl!.scrollTop };
  }

  function scrollNearEdge(pointer: TileGridPoint): TileGridPoint | null {
    const box = boxUnder(pointer);
    if (!box || !scrollEl) {
      return null;
    }
    const step = autoScrollStep(pointer.y, box.top, box.bottom);
    const before = scrollEl.scrollTop;
    if (step !== 0) {
      scrollEl.scrollTop = before + step;
      if (scrollEl.scrollTop !== before) {
        // The rows coming into view show now, not at the scroll event.
        updateVisibleRows(false);
      }
    }
    return { x: pointer.x - box.left, y: pointer.y - box.top + scrollEl.scrollTop };
  }

  function destroy(): void {
    zoom.cancel();
    tileMoves.finish();
    if (resizeTimer != null) {
      clearTimeout(resizeTimer);
      resizeTimer = null;
    }
    if (resizeObserver) {
      resizeObserver.disconnect();
      resizeObserver = null;
    }
    if (scrollEl) {
      scrollEl.removeEventListener("scroll", onScroll);
      scrollEl.removeEventListener("wheel", onWheel);
      scrollEl.removeEventListener("touchstart", onTouchStart);
      scrollEl.removeEventListener("touchmove", onTouchMove);
      scrollEl.removeEventListener("touchend", onTouchEnd);
      scrollEl.removeEventListener("touchcancel", onTouchEnd);
      scrollEl.removeEventListener("gesturestart", onGestureStart);
    }
    browseRoot = null;
    scrollEl = null;
    topSpacerEl = null;
    rowsEl = null;
    gridRows = null;
    bottomSpacerEl = null;
    emptyEl = null;
    items = [];
    laidOutItems = [];
    virtualizerState = emptyLayout();
    lastVisibleStart = -1;
    lastVisibleEnd = -1;
    layoutStale = false;
    pendingScrollReset = false;
    pendingContent = null;
    container.replaceChildren();
  }

  return {
    setContent,
    setPlayingKey,
    setMenuKey,
    setSelection,
    reshape,
    measureCoverage,
    flushDeferredLayout,
    rowPlace,
    scrollTo,
    plan,
    contentPoint,
    scrollNearEdge,
    destroy
  };
}
