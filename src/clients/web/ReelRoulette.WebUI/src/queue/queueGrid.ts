import { effect, type ReadonlySignal } from "@preact/signals";
import {
  createTileGridController,
  type TileGridLayoutCause,
  type TileGridPlanRow,
  type TileGridPoint,
  type TileGridRowPlace
} from "../grid/tileGridController";
import { shownPoster, tileAspectRatio } from "../grid/tileGridLayout";
import type { TileGridModel } from "../grid/tileGridRows";
import { resumeShareOf, tileImageUrl } from "../grid/tileGridTile";
import { shownName } from "../library/itemMetadata";
import type { QueueEntry, QueuePlace } from "../state/playQueue";
import type { DragPointer } from "../ui/drag";
import { prefersReducedMotion } from "../ui/reducedMotion";
import { liftTile, type DropTargets, type TileCopy, type TileDrag } from "../ui/tileDrag";
import { landingSlot } from "./queueLanding";
import type { QueueTab, QueueTile } from "./queueTab";

/**
 * The picture an entry's tile shows, as `tileImageUrl` says, from the pictures its entry knows: a movie's poster while it
 * shows one, as `shownPoster` says, or else its thumbnail, unless a library read said it has none.
 */
export function entryImageUrl(apiBaseUrl: string, entry: QueueEntry, showPosters: boolean): string | null {
  return tileImageUrl(apiBaseUrl, entry.item.itemId, shownPoster(entry, showPosters), entry.hasThumbnail, entry.thumbnailVersion);
}

/**
 * The shape of an entry's tile, as `tileAspectRatio` says, from the pictures its entry knows, or its kind's shape while
 * their size isn't known, as for a random pick before its pictures are read.
 */
export function entryAspectRatio(entry: QueueEntry, showPosters: boolean): number {
  const size = entry.thumbnailSize;
  return tileAspectRatio(entry.item.mediaType, shownPoster(entry, showPosters), size?.width ?? 0, size?.height ?? 0);
}

/**
 * A queue entry's tile: a Library tile of its item, keyed by the entry's key, since an item can be queued twice, shaped
 * by the pictures its entry knows, dimmed once it has played, and marked with the dice while it's a pick.
 */
export function queueTileModel(apiBaseUrl: string, showPosters: () => boolean): TileGridModel<QueueTile> {
  return {
    keyOf: (tile) => String(tile.entry.key),
    aspectOf: (tile) => entryAspectRatio(tile.entry, showPosters()),
    viewOf: ({ entry, played, pick }, tileWidth, tileHeight) => ({
      tileWidth,
      tileHeight,
      name: shownName(entry.item.title, entry.item.fileName),
      imageUrl: entryImageUrl(apiBaseUrl, entry, showPosters()),
      isFavorite: entry.item.isFavorite,
      isBlacklisted: entry.item.isBlacklisted,
      resumeShare: resumeShareOf(entry.item.resumePosition),
      played,
      pick
    }),
    keyAttribute: "key"
  };
}

/** The gap a dragged tile opens where it would land, as wide as the tile at its row's height. */
interface GapTile {
  gap: true;
  aspect: number;
}

/** What the queue's grid shows: the entries' tiles, and while a tile drags over it, the gap. */
type QueueGridItem = QueueTile | GapTile;

const GAP_KEY = "gap";

function isGap(item: QueueGridItem): item is GapTile {
  return "gap" in item;
}

/** The queue's tiles as `queueTileModel` makes them, and the gap as a placeholder tile, which shows nothing. */
function queueGridModel(tiles: TileGridModel<QueueTile>): TileGridModel<QueueGridItem> {
  return {
    keyOf: (item) => (isGap(item) ? GAP_KEY : tiles.keyOf(item)),
    aspectOf: (item) => (isGap(item) ? item.aspect : tiles.aspectOf(item)),
    viewOf: (item, tileWidth, tileHeight) =>
      isGap(item)
        ? { tileWidth, tileHeight, name: "", imageUrl: null, isFavorite: false, isBlacklisted: false, resumeShare: null, placeholder: true }
        : tiles.viewOf(item, tileWidth, tileHeight),
    keyAttribute: tiles.keyAttribute,
    isPlaceholder: isGap
  };
}

/**
 * Where the grid scrolls to center the row at `place` in its view: the row's middle at the view's middle, as near as
 * the grid's ends let it.
 */
export function centeredScrollTop(place: TileGridRowPlace): number {
  const top = Math.round(place.top + place.height / 2 - place.viewHeight / 2);
  return Math.max(0, Math.min(place.extent - place.viewHeight, top));
}

/** Where the grid opens scrolled to for the row at `place`: the row before it at the top, so it opens on that row. */
export function openingScrollTop(place: TileGridRowPlace): number {
  return place.previousTop;
}

export interface QueueGridOptions {
  apiBaseUrl: string;
  queueTab: Pick<
    QueueTab,
    | "tiles"
    | "playingKey"
    | "selection"
    | "ringedKey"
    | "autoScroll"
    | "gridShown"
    | "openingKey"
    | "rowHeight"
    | "setRowHeight"
    | "dragKeys"
    | "moveEntries"
    | "removeEntries"
    | "closeTileMenu"
    | "setDragging"
  >;
  /** Show movie posters, which movies' tiles follow, as their Library tiles do. */
  moviePosters: ReadonlySignal<boolean>;
  /** Where Library tiles drop, which the grid joins while it shows. */
  dropTargets: Pick<DropTargets, "add">;
  /** How long a finger or a pen rests on a tile before moving on drags it, in ms: the Touch section's Drag hold. */
  dragHold: () => number;
}

/** What the grid reads with nothing queued. */
export const QUEUE_EMPTY_MESSAGE = "Nothing is queued.";

/** The Queue subtab's grid, as `attachQueueGrid` makes it. */
export interface QueueGrid {
  /** The Queue subtab came into view: the grid opens on the playing entry, as `attachQueueGrid` says. */
  opened(): void;
  /** Discard changes put the playlist back around the playing entry, which can move it: Auto scroll centers it again. */
  recenter(): void;
  /** A press on the grid, which may become a tile's drag, as `attachQueueGrid` says. */
  press(event: PointerEvent): void;
  /** The press became a long press, which opened a tile's menu, so a finger's or a pen's move on lifts the tile. */
  armPress(): void;
  destroy(): void;
}

/** The grid's keys, in order, as text. */
function keyList(items: readonly QueueGridItem[]): string {
  return items.map((item) => (isGap(item) ? GAP_KEY : item.entry.key)).join(",");
}


/** What a drag lands on: the tiles it leaves of `tiles`, each one's place among them, and their layout once it's asked for. */
interface DragPlan {
  tiles: readonly QueueTile[];
  staying: readonly QueueTile[];
  slots: ReadonlyMap<number, number>;
  rows: TileGridPlanRow[] | null;
}

/**
 * `slot`, a landing's place among `staying`, but no further than the first pick that stays, so a tile over the picks
 * lands at the queue's end, just before them, as Picks are edited like queue entries says.
 */
export function beforePicks(staying: readonly QueueTile[], slot: number): number {
  const firstPick = staying.findIndex((tile) => tile.pick);
  return firstPick < 0 ? slot : Math.min(slot, firstPick);
}

/**
 * Where `landing` is among `staying`, whose places `slots` holds: the queue's end, just before the first pick that stays,
 * for none after it, or -1 once its entry left.
 */
function slotOf(landing: { before: number | null }, staying: readonly QueueTile[], slots: ReadonlyMap<number, number>): number {
  return landing.before === null ? beforePicks(staying, staying.length) : (slots.get(landing.before) ?? -1);
}

/** A tile's drag over the grid, a queue tile's or a Library tile's. */
interface GridDrag {
  /** The dragged tile's shape, which the gap opens to. */
  aspect: number;
  /** The entries a queue tile's drag carries, which leave the grid while it lasts, or none for a Library tile's. */
  carried: ReadonlySet<number>;
  /** Where the pointer was last, in the window. */
  pointer: DragPointer;
  /** Where in the grid's content the landing was last found, or null off the grid, so a scroll under the pointer finds it again. */
  point: TileGridPoint | null;
  /**
   * Where the dragged tiles would land: before the entry `before`, or at the queue's end, just before the picks, for null,
   * or nowhere off the grid. It's kept by the entry, so it holds as the queue changes under a pointer that stays still,
   * and a landing at the picks is the end, so it holds as a pick joins the queue or leaves it before the files join.
   */
  landing: { before: number | null } | null;
}

/**
 * Shows the queue's tiles in `host` as the shared tile grid, one tile per entry, the playing entry's tile marked, the
 * selected and ringed tiles marked by entry, and movies' tiles showing their posters with Show movie posters. The
 * queue's own changes glide, each tile moving from where it showed, and the first tile in view that stays keeps its
 * place in the view.
 *
 * With Auto scroll on, the grid centers the row holding the playing tile as the tab opens, at once, and as the playing
 * entry changes while it shows, smoothly unless the user prefers less motion or it's the first play since the page
 * loaded, and again once that row's layout changes: a picture's size arriving, Show movie posters changing, Discard
 * changes, or a zoom settling. A change that adds, removes, or moves entries never centers, since the view stays on what
 * the user is looking at. With nothing playing, or Auto scroll off, a change moves nothing, and the tab opens with the
 * row before the playing entry's, or the one last played's, at its top.
 *
 * A press on a tile may become its drag, which moves its entries within the grid or, dropped off it, removes them, and a
 * Library tile's drag drops in through the drop target the grid registers. Over the grid, either opens one gap where it
 * would land, the tiles gliding apart to make it, but no further than the picks, which a drop lands just before. The
 * grid holds still under a drag: it doesn't zoom, no pick joins, as it tells the Queue tab, and Auto scroll centers
 * once the drag ends.
 */
export function attachQueueGrid(host: HTMLElement, options: QueueGridOptions): QueueGrid {
  const { queueTab, moviePosters } = options;
  /**
   * The entry that last played, kept while nothing plays, so a play centers once, though nothing plays while its
   * session starts, and a play of the entry that last played leaves the grid where it was. It's null until something
   * plays after the page loads, so that play centers at once, as an opening does, rather than gliding across the grid.
   */
  let lastPlayingKey: number | null = null;
  /** The entry the grid last centered and its row's place then, so it centers that row again once the row changes. */
  let centered: { key: number; top: number; height: number } | null = null;
  /** The keys the grid last showed, so a change that only changes pictures can tell itself from one that moves entries. */
  let shownKeys: string | null = null;
  /** Whether the content the grid lays out now changed its keys. */
  let keysChanged = false;
  /** Whether the grid is opening, which centers or scrolls on its own once its layout is done. */
  let opening = false;
  /** The tile's drag over the grid, or null. */
  let drag: GridDrag | null = null;
  /** What a drag lands on, kept while the queue and the layout stay as they are. */
  let plan: DragPlan | null = null;
  /** Whether the playing entry changed, or its row moved, during a drag, so the grid centers it once the drag ends. */
  let centerAfterDrag = false;
  /** The entries a drop just landed, which glide from the gap. */
  let landed: ReadonlySet<string> | null = null;
  /** The last press on a tile, which may become its drag. */
  let pressed: TileDrag | null = null;

  const tileModel = queueTileModel(options.apiBaseUrl, () => moviePosters.peek());
  const grid = createTileGridController(host, queueGridModel(tileModel), {
    empty: { text: QUEUE_EMPTY_MESSAGE, className: "queue-empty" },
    glide: true,
    enterFrom: (key) => (landed?.has(key) ? GAP_KEY : null),
    holdsTouch: () => pressed?.holdsTouch() ?? false,
    refusesZoom: () => drag !== null,
    rowHeight: queueTab.rowHeight(),
    onRowHeightChange: (height) => queueTab.setRowHeight(height),
    onLayout
  });

  /** Whether a change centers the playing tile now: Auto scroll is on, something plays, and the Queue subtab shows. */
  function follows(): boolean {
    return queueTab.autoScroll.peek() && queueTab.playingKey.peek() !== null && queueTab.gridShown.peek();
  }

  /** Centers the playing tile's row, smoothly unless `instant` or the user prefers less motion. */
  function centerPlaying(instant: boolean): void {
    const key = queueTab.playingKey.peek();
    const place = key === null ? null : grid.rowPlace(String(key));
    if (key === null || !place) {
      return;
    }
    centered = { key, top: place.top, height: place.height };
    grid.scrollTo(centeredScrollTop(place), !instant && !prefersReducedMotion());
  }

  function onLayout(cause: TileGridLayoutCause): void {
    if (cause !== "content") {
      plan = null;
    }
    const key = queueTab.playingKey.peek();
    const place = centered === null || centered.key !== key ? null : grid.rowPlace(String(key));
    if (!place || (place.top === centered!.top && place.height === centered!.height)) {
      return;
    }
    if (opening || !follows() || (cause === "content" && keysChanged)) {
      // A change that leaves the view alone, as one that moves entries, leaves the row where it now is.
      centered = { key: key!, top: place.top, height: place.height };
      return;
    }
    // A zoom settling, Show movie posters changing, a picture's size arriving, or a new width moved or reshaped the row
    // it centered, which it centers now, or once a drag over the grid ends.
    if (drag !== null) {
      centered = { key: key!, top: place.top, height: place.height };
      centerAfterDrag = true;
      return;
    }
    centerPlaying(false);
  }

  /** What `drag` lands on among `tiles`: the tiles it leaves, each one's place among them, and their layout once asked for. */
  function dragPlan(dragged: GridDrag, tiles: readonly QueueTile[]): DragPlan {
    if (plan?.tiles !== tiles) {
      const staying = dragged.carried.size === 0 ? tiles : tiles.filter((tile) => !dragged.carried.has(tile.entry.key));
      plan = { tiles, staying, slots: new Map(staying.map((tile, index) => [tile.entry.key, index])), rows: null };
    }
    return plan;
  }

  /** What the grid shows: the tiles, less those a drag carries, with the gap where they'd land. */
  function shownItems(tiles: readonly QueueTile[]): readonly QueueGridItem[] {
    if (!drag) {
      return tiles;
    }
    const { staying, slots } = dragPlan(drag, tiles);
    const slot = drag.landing ? slotOf(drag.landing, staying, slots) : -1;
    return slot < 0 ? staying : [...staying.slice(0, slot), { gap: true, aspect: drag.aspect }, ...staying.slice(slot)];
  }

  function show(tiles: readonly QueueTile[]): void {
    const items = shownItems(tiles);
    const keys = keyList(items);
    keysChanged = keys !== shownKeys;
    shownKeys = keys;
    // A drag carrying every entry off the grid leaves it empty only until it lands or ends.
    grid.setContent({ items, resetScroll: false, emptyForNow: drag !== null });
    keysChanged = false;
  }

  /**
   * Finds where `dragged` would land among `tiles` with its pointer at `point` in the grid's content, or off the grid for
   * null, on the layout of the tiles it leaves, without the gap, so the gap's slide can't move the landing, and answers
   * whether the landing changed.
   */
  function findLanding(dragged: GridDrag, tiles: readonly QueueTile[], point: TileGridPoint | null): boolean {
    dragged.point = point;
    if (!point) {
      const changed = dragged.landing !== null;
      dragged.landing = null;
      return changed;
    }
    const found = dragPlan(dragged, tiles);
    found.rows ??= grid.plan(found.staying);
    const previous = dragged.landing ? slotOf(dragged.landing, found.staying, found.slots) : -1;
    const slot = beforePicks(found.staying, landingSlot(found.rows, point, previous < 0 ? null : previous));
    if (slot === previous) {
      return false;
    }
    const atEnd = slot === beforePicks(found.staying, found.staying.length);
    dragged.landing = { before: atEnd ? null : found.staying[slot]!.entry.key };
    return true;
  }

  /** Finds the landing again with the pointer at `point`, and shows the gap where it moved to, or closes it off the grid. */
  function landAt(point: TileGridPoint | null): void {
    const tiles = queueTab.tiles.peek();
    if (drag && findLanding(drag, tiles, point)) {
      show(tiles);
    }
  }

  /** The drag's pointer moved to `pointer`. */
  function land(pointer: DragPointer): void {
    if (drag) {
      drag.pointer = pointer;
      landAt(grid.contentPoint(pointer));
    }
  }

  /**
   * Each frame of a drag over the grid: it scrolls near its edges, and the landing follows what scrolls under the
   * pointer, by that scroll or any other, as the wheel's.
   */
  function frame(pointer: DragPointer): void {
    const at = drag ? grid.scrollNearEdge(pointer) : null;
    if (drag && at && (drag.point === null || at.y !== drag.point.y)) {
      landAt(at);
    }
  }

  /** A drag starts over the grid, or into it: the tiles it carries leave, and the gap opens where they'd land. */
  function startDrag(aspect: number, carried: readonly number[], pointer: DragPointer): void {
    const started: GridDrag = { aspect, carried: new Set(carried), pointer, point: null, landing: null };
    drag = started;
    plan = null;
    queueTab.setDragging(true);
    const tiles = queueTab.tiles.peek();
    if (findLanding(started, tiles, grid.contentPoint(pointer)) || carried.length > 0) {
      show(tiles);
    }
  }

  /** The drag ended: the grid shows the queue as it is, and centers the playing entry as `afterDrag` says. */
  function endDrag(): void {
    drag = null;
    plan = null;
    show(queueTab.tiles.peek());
    queueTab.setDragging(false);
    afterDrag();
  }

  /** Centers the playing entry once a drag ends, if it changed, or its row moved, during the drag. */
  function afterDrag(): void {
    if (centerAfterDrag) {
      centerAfterDrag = false;
      if (follows()) {
        centerPlaying(false);
      }
    }
  }

  /** Where the drag's files land in the queue: before the entry after the gap, or at the end. */
  function landingPlace(): QueuePlace {
    const before = drag?.landing?.before ?? null;
    return before === null ? "end" : { before };
  }

  /**
   * A queue tile's drag, lifted as `liftTile` says, carrying the selection when the tile is selected and otherwise the
   * tile alone. Its tiles leave the grid while it lasts, the gap opens where they'd land, and a drop there moves them, as
   * one block in queue order. Off the grid, its copy shows the remove icon, and a drop there, the Queue tab's icon
   * included, takes them out of the queue, as Remove from queue does. A cancelled drag puts them back.
   */
  function press(event: PointerEvent): void {
    const element = (event.target as Element | null)?.closest?.<HTMLElement>(".tile-grid-tile[data-key]");
    const key = element ? Number(element.dataset.key) : Number.NaN;
    const tile = queueTab.tiles.peek().find((candidate) => candidate.entry.key === key);
    if (!element || !tile) {
      pressed = null;
      return;
    }
    const carried = queueTab.dragKeys(key);
    let copy: TileCopy | null = null;

    /** Off the grid, where a drop removes the tiles, the copy shows the remove icon. */
    function markRemoval(): void {
      copy?.showRemove(drag !== null && drag.landing === null);
    }

    pressed = liftTile(event, {
      tile: element,
      count: carried.length,
      dragHold: options.dragHold(),
      onLift(shown, pointer) {
        copy = shown;
        queueTab.closeTileMenu();
        startDrag(tileModel.aspectOf(tile), carried, pointer);
        markRemoval();
      },
      onMove(pointer) {
        land(pointer);
        markRemoval();
      },
      onFrame: frame,
      // A drop lands the tiles where the gap shows, and with none, off the grid, takes them out of the queue. The move or
      // the removal shows the queue, or, when it changes nothing, as for a drop where the tiles were, the grid shows it.
      onDrop() {
        const tiles = queueTab.tiles.peek();
        const landing = drag?.landing ?? null;
        const found = drag && landing ? dragPlan(drag, tiles) : null;
        drag = null;
        plan = null;
        if (landing && found) {
          // The tiles land from the gap, in one glide with the rest.
          landed = new Set(carried.map(String));
          queueTab.moveEntries(carried, slotOf(landing, found.staying, found.slots));
        } else {
          queueTab.removeEntries(carried);
        }
        if (queueTab.tiles.peek() === tiles) {
          show(tiles);
        }
        landed = null;
        queueTab.setDragging(false);
        afterDrag();
      },
      onCancel: endDrag
    });
  }

  const disposers: (() => void)[] = [
    // The tiles, then the playing mark, which a new playing entry centers.
    effect(() => {
      const tiles = queueTab.tiles.value;
      const playingKey = queueTab.playingKey.value;
      if (drag?.landing) {
        const { staying, slots } = dragPlan(drag, tiles);
        if (slotOf(drag.landing, staying, slots) < 0) {
          // The entry after the gap left the queue: the gap opens again where the pointer is.
          drag.landing = null;
          findLanding(drag, tiles, grid.contentPoint(drag.pointer));
        }
      }
      show(tiles);
      grid.setPlayingKey(playingKey === null ? null : String(playingKey));
      if (playingKey === null) {
        return;
      }
      const last = lastPlayingKey;
      lastPlayingKey = playingKey;
      if (playingKey !== last && follows()) {
        if (drag) {
          centerAfterDrag = true;
        } else {
          centerPlaying(last === null);
        }
      }
    }),
    effect(() => {
      queueTab.selection.version.value;
      grid.setSelection((key) => queueTab.selection.has(key));
    }),
    effect(() => {
      const key = queueTab.ringedKey.value;
      grid.setMenuKey(key === null ? null : String(key));
    }),
    // A Library tile dropped on the grid joins where the gap shows.
    options.dropTargets.add({
      element: host,
      enter: (aspect, pointer) => startDrag(aspect, [], pointer),
      move: land,
      frame,
      leave: endDrag,
      drop() {
        const place = landingPlace();
        endDrag();
        return place;
      }
    })
  ];
  // Show movie posters changes movies' tiles' shapes.
  let showPosters = moviePosters.peek();
  disposers.push(
    moviePosters.subscribe((next) => {
      if (next !== showPosters) {
        showPosters = next;
        grid.reshape();
      }
    })
  );

  return {
    opened() {
      opening = true;
      grid.flushDeferredLayout();
      opening = false;
      if (follows()) {
        centerPlaying(true);
        return;
      }
      const key = queueTab.openingKey();
      const place = key === null ? null : grid.rowPlace(String(key));
      grid.scrollTo(place ? openingScrollTop(place) : 0, false);
    },

    recenter() {
      if (follows()) {
        centerPlaying(false);
      }
    },

    press,

    armPress() {
      pressed?.arm();
    },

    destroy() {
      for (const dispose of disposers) {
        dispose();
      }
      if (drag) {
        queueTab.setDragging(false);
      }
      grid.destroy();
    }
  };
}
