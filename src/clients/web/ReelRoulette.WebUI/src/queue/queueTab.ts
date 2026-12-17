import { computed, signal, type ReadonlySignal } from "@preact/signals";
import type { Dialogs } from "../dialogs/dialogs";
import type { PanelHost } from "../panel/panelHost";
import type { Player } from "../playback/player";
import type { Playlists } from "../playlists/playlists";
import { DEFAULT_TARGET_ROW_HEIGHT, isTargetRowHeight } from "../grid/tileGridLayout";
import { queueActionItems, REMOVE_DUPLICATES, removeDuplicatesQuestion } from "./queueActions";
import type { QueueAdds } from "./queueAdds";
import { CLEAR_SELECTION, createSelection, selectMenuItem, selectOnClick, type SelectClick, type Selection } from "../selection/selection";
import type { AppStore } from "../state/appStore";
import { isBoolean, type DeviceStore } from "../state/deviceStore";
import { duplicateKeys, type QueueEntry } from "../state/playQueue";
import { countText } from "../text/countText";
import type { ContextMenu, MenuGroups, MenuItem } from "../ui/menuModel";
import type { WindowPoint } from "../ui/placement";

/** One entry of the queue as its tile shows it: the entry, whether it has played, and whether it's a pick. */
export interface QueueTile {
  entry: QueueEntry;
  played: boolean;
  pick: boolean;
}

/** The Queue tab's subtabs: the queue's grid, and the saved playlists. */
export type QueueSection = "queue" | "playlists";

/** Where this device keeps Auto scroll. */
const AUTO_SCROLL_KEY = "queue.autoScroll";
/** Where this device keeps the row height a zoom over the queue's grid aims its rows at, apart from the Library's. */
const ROW_HEIGHT_KEY = "queue.rowHeight";

/** Clear queue's question, when it would throw away `count` entries that haven't played. */
export function clearQueueQuestion(count: number): string {
  return count === 1
    ? "Clear the queue? 1 file that hasn't played will be removed."
    : `Clear the queue? ${countText(count, "file")} that haven't played will be removed.`;
}

/**
 * The tiles of `entries`, the queue's, with `index` the playing entry's, or with nothing playing, the entry last
 * played's: the entries before it have played, and so has it while nothing plays. The last `picks` are picks.
 */
export function queueTiles(entries: readonly QueueEntry[], index: number, playing: boolean, picks: number): QueueTile[] {
  const pickStart = entries.length - picks;
  return entries.map((entry, at) => ({ entry, played: at < index || (at === index && !playing), pick: at >= pickStart }));
}

/**
 * The Queue tab: the queue's tiles, and its edits, each applied at once, so it holds no unsaved changes.
 * - A tap on a tile plays its entry as the user's play, closing the overlay as a Library tile's play does.
 * - Its tiles are selected as Library tiles are, by entry, since an item can be queued twice. The selection lasts while
 *   the tab hides, and ends when its last entries leave the queue.
 * - A tile's menu acts on the selection when the tile is selected, and otherwise on the tile alone, which shows the ring.
 *   It closes once its entry leaves the queue. Its Play next and Add to queue copy the ordinary entries and move the
 *   picks, as one block, and its Remove from queue takes the playing entry too, which stops, as the player's
 *   `removeFromQueue` says. A tap on a pick plays it where it is, the picks before it becoming ordinary.
 * - Queue actions' menu acts on the selection, clears it, removes the whole queue's duplicates while it holds a file
 *   twice, asking first, as `duplicateKeys` says which, and clears the whole queue, stopping what plays, asking first
 *   when that would throw away entries that haven't played, and turns Auto scroll on and off, so it always offers
 *   something.
 * - Auto scroll, on until this device turns it off, centers the playing tile's row as the playing entry changes and as
 *   the tab opens, which the grid does, as `attachQueueGrid` says.
 * - Play next and Add to queue are disabled for more files than the queue has room for, as `roomReason` says, a pick they
 *   move counted too, since it joins the user's files, whose room leaves picks out.
 * - It says while a tile drags over the queue's grid, which the grid tells it, so no pick joins under the drag.
 */
export interface QueueTab {
  readonly tiles: ReadonlySignal<QueueTile[]>;
  /** How many entries are queued, which changes only as entries join or leave, not as their tiles change. */
  readonly count: ReadonlySignal<number>;
  /** The selected tiles, by their entries' keys as text. */
  readonly selection: Selection;
  /** The entry whose tile's menu is open on it alone, which shows the ring, or null. */
  readonly ringedKey: ReadonlySignal<number | null>;
  readonly actionsOpen: ReadonlySignal<boolean>;
  readonly actionsGroups: ReadonlySignal<MenuGroups>;
  /** The subtab showing, which the tab opens on again until the page reloads. Change it with `showSection`. */
  readonly section: ReadonlySignal<QueueSection>;
  showSection(section: QueueSection): void;
  /** Counts each time the Queue subtab comes into view, as the tab opens on it or it's chosen, so its grid scrolls to the playing entry then. */
  readonly gridOpened: ReadonlySignal<number>;
  /** Whether the Queue subtab shows: the tab is open, between `open` and `close`, on it. */
  readonly gridShown: ReadonlySignal<boolean>;
  /** The playing entry's key, or null with nothing playing. */
  readonly playingKey: ReadonlySignal<number | null>;
  /** Auto scroll, kept on this device, on until turned off. Change it with `setAutoScroll`. */
  readonly autoScroll: ReadonlySignal<boolean>;
  setAutoScroll(on: boolean): void;
  /**
   * The row height the grid's rows aim for, kept on this device apart from the Library's, with its range and default.
   * A zoom over the grid changes it through `setRowHeight`.
   */
  rowHeight(): number;
  setRowHeight(height: number): void;
  /** The entry the grid opens on: the playing entry's key, or the entry last played's, or null with nothing queued. */
  openingKey(): number | null;
  /** The tab shows, on the subtab it last showed, and the playlists are read the first time. */
  open(): void;
  /** The tab hides: its menus close, and the selection stays. */
  close(): void;
  /** A click on the tile of the entry `key`: it selects as `selectOnClick` says, and otherwise plays the entry. */
  click(key: number, click: SelectClick): void;
  openTileMenu(key: number, point: WindowPoint): void;
  /** A tile lifted to drag: a tile menu open closes. */
  closeTileMenu(): void;
  /**
   * The entries a drag of the tile of the entry `key` carries: the selection, in queue order, when the tile is selected,
   * and otherwise the tile alone, leaving the selection as it is.
   */
  dragKeys(key: number): number[];
  /** Moves the entries `keys`, as one block in their queue order, to `to`, counted among the entries that stay. */
  moveEntries(keys: readonly number[], to: number): void;
  /** Takes the entries `keys` out of the queue, as Remove from queue does, the playing one included, which stops. */
  removeEntries(keys: readonly number[]): void;
  /** Whether a tile drags over the queue's grid, which holds still under it. The grid sets it with `setDragging`. */
  readonly dragging: ReadonlySignal<boolean>;
  setDragging(on: boolean): void;
  toggleActions(): void;
  closeActions(): void;
  /**
   * Clear queue: empties the queue, the playing entry included, which stops as Stop stops it, asking first as
   * `confirmClear` does, and ends the selection. Returns whether it cleared.
   */
  clearQueue(): Promise<boolean>;
  /**
   * Asks Clear queue's question while clearing would throw away ordinary entries that haven't played, picks not counted,
   * and the queue isn't the loaded playlist unchanged, for Clear queue and a profile switch. Says whether to go on, as it does without asking.
   */
  confirmClear(): Promise<boolean>;
}

export interface QueueTabOptions {
  store: Pick<
    AppStore,
    "queue" | "queueIndex" | "queuePicks" | "ordinaryUnplayed" | "queueRoom" | "current" | "moveInQueue"
  >;
  /** Plays an entry, and removes entries and clears the queue, stopping what plays when it goes. */
  player: Pick<Player, "playEntry" | "removeFromQueue" | "clearQueue">;
  /** Puts entries in the queue again, checking its room again, since it can change while their menu is open. */
  queueAdds: Pick<QueueAdds, "requeueEntries">;
  dialogs: Pick<Dialogs, "confirm">;
  panel: Pick<PanelHost, "closeIfOverlay">;
  contextMenu: Pick<ContextMenu, "open" | "close">;
  device: Pick<DeviceStore, "read" | "write">;
  /**
   * The Playlists subtab's playlists, read as the tab first opens, whose Choose Playlist starts over as it shows, and which
   * say whether the queue is the loaded playlist unchanged.
   */
  playlists: Pick<Playlists, "requestList" | "startChoiceOver" | "queueSaved">;
}

export function createQueueTab({
  store,
  player,
  queueAdds,
  dialogs,
  panel,
  contextMenu,
  device,
  playlists
}: QueueTabOptions): QueueTab {
  const playingNow = computed(() => store.current.value !== null);
  const tiles = computed(() => queueTiles(store.queue.value, store.queueIndex.value, playingNow.value, store.queuePicks.value));
  const selection = createSelection();
  const ringedKey = signal<number | null>(null);
  const actionsOpen = signal(false);
  const section = signal<QueueSection>("queue");
  const gridOpened = signal(0);
  const shown = signal(false);
  const autoScroll = signal(device.read(AUTO_SCROLL_KEY, true, isBoolean));
  const dragging = signal(false);
  let rowHeight = device.read(ROW_HEIGHT_KEY, DEFAULT_TARGET_ROW_HEIGHT, isTargetRowHeight);
  const playing = computed(() => (store.current.value === null ? null : (store.queue.value[store.queueIndex.value]?.key ?? null)));
  /** The tile menu showing, by the key of the entry it opened on, or null. */
  let tileMenu: { key: number } | null = null;

  /** The selected entries' keys, in queue order. */
  function selectedKeys(): number[] {
    return store.queue.peek().flatMap((entry) => (selection.has(String(entry.key)) ? [entry.key] : []));
  }

  /**
   * What acts on the entries `keys`: Play next and Add to queue, which copy the ordinary ones and move the picks, right
   * after the playing entry or at the end, and Remove from queue.
   */
  function entryItems(keys: readonly number[]): MenuGroups {
    const queueing = queueActionItems(keys.length, store.queueRoom.peek(), (action) => queueAdds.requeueEntries(keys, action.place, action.done));
    const removing: MenuItem[] = [{ label: "Remove from queue", icon: "remove_from_queue", onPick: () => void player.removeFromQueue(keys) }];
    return [queueing, removing];
  }

  async function confirmClear(): Promise<boolean> {
    const unplayed = store.ordinaryUnplayed.peek();
    return unplayed === 0 || playlists.queueSaved() || dialogs.confirm({ message: clearQueueQuestion(unplayed), confirmLabel: "Clear", danger: true });
  }

  /**
   * Remove duplicates: removes each copy of a file after its first, the playing entry kept for its file, as
   * `duplicateKeys` says, after asking how many. The queue can change while the question is open, so it's read again.
   */
  async function removeDuplicates(): Promise<void> {
    const count = duplicateKeys(store.queue.peek(), playing.peek()).length;
    if (count > 0 && (await dialogs.confirm({ message: removeDuplicatesQuestion(count, "the queue"), confirmLabel: "Remove", danger: true }))) {
      player.removeFromQueue(duplicateKeys(store.queue.peek(), playing.peek()));
    }
  }

  async function clearQueue(): Promise<boolean> {
    if (!(await confirmClear())) {
      return false;
    }
    player.clearQueue();
    selection.clear();
    return true;
  }

  function setAutoScroll(on: boolean): void {
    autoScroll.value = on;
    device.write(AUTO_SCROLL_KEY, on);
  }

  const actionsGroups = computed<MenuGroups>(() => {
    selection.version.value;
    store.queue.value;
    store.queueRoom.value;
    const queue = store.queue.peek();
    const deduping: MenuItem[] = duplicateKeys(queue, null).length > 0 ? [{ ...REMOVE_DUPLICATES, onPick: () => void removeDuplicates() }] : [];
    const clearing: MenuItem[] = queue.length > 0 ? [...deduping, { label: "Clear queue", icon: "clear_all", onPick: () => void clearQueue() }] : [];
    const on = autoScroll.value;
    const viewing: MenuItem[] = [{ label: "Auto scroll", icon: "vertical_align_center", checked: on, onPick: () => setAutoScroll(!on) }];
    if (!selection.active.peek()) {
      return [clearing, viewing];
    }
    const [queueing, removing] = entryItems(selectedKeys());
    return [[...queueing!, ...removing!], [{ ...CLEAR_SELECTION, onPick: selection.clear }], clearing, viewing];
  });

  /** The Queue subtab's menus close as it hides. */
  function closeMenus(): void {
    actionsOpen.value = false;
    if (tileMenu) {
      contextMenu.close();
    }
  }

  /** A subtab comes into view: the Queue grid scrolls to the playing entry, and Choose Playlist starts on the loaded playlist. */
  function showing(next: QueueSection): void {
    if (next === "queue") {
      gridOpened.value++;
    } else {
      playlists.startChoiceOver();
    }
  }

  // The selection keeps only entries still queued, so it ends when its last entries leave.
  store.queue.subscribe((queue) => {
    const queued = new Set(queue.map((entry) => String(entry.key)));
    selection.remove(selection.ids().filter((id) => !queued.has(id)));
  });

  // A tile's menu closes once its entry leaves the queue, as when the oldest entries drop to make room. One on the
  // selection closes so too, since its entry is one of the selected.
  store.queue.subscribe((queue) => {
    if (tileMenu && !queue.some((entry) => entry.key === tileMenu!.key)) {
      contextMenu.close();
    }
  });

  return {
    tiles,
    count: computed(() => tiles.value.length),
    selection,
    ringedKey,
    actionsOpen,
    actionsGroups,
    section,
    gridOpened,
    gridShown: computed(() => shown.value && section.value === "queue"),
    playingKey: playing,
    autoScroll,
    setAutoScroll,
    rowHeight: () => rowHeight,
    setRowHeight(height) {
      rowHeight = height;
      device.write(ROW_HEIGHT_KEY, height);
    },
    openingKey: () => store.queue.peek()[Math.max(0, store.queueIndex.peek())]?.key ?? null,

    open() {
      shown.value = true;
      playlists.requestList();
      showing(section.peek());
    },

    close() {
      shown.value = false;
      closeMenus();
    },

    showSection(next) {
      if (next === section.peek()) {
        return;
      }
      section.value = next;
      if (shown.peek()) {
        closeMenus();
        showing(next);
      }
    },

    click(key, click) {
      const order = () => store.queue.peek().map((entry) => String(entry.key));
      if (selectOnClick(selection, String(key), click, order)) {
        return;
      }
      // A tap on the playing tile leaves it playing.
      if (key !== playing.peek() && player.playEntry(key)) {
        panel.closeIfOverlay();
      }
    },

    openTileMenu(key, point) {
      const onSelection = selection.has(String(key));
      const keys = onSelection ? selectedKeys() : [key];
      const groups = entryItems(keys);
      const shown = { key };
      contextMenu.open({
        point,
        groups: onSelection ? groups : [[selectMenuItem(selection, String(key))], ...groups],
        onClose() {
          if (tileMenu === shown) {
            tileMenu = null;
            ringedKey.value = null;
          }
        }
      });
      tileMenu = shown;
      ringedKey.value = onSelection ? null : key;
    },

    closeTileMenu() {
      if (tileMenu) {
        contextMenu.close();
      }
    },

    dragKeys: (key) => (selection.has(String(key)) ? selectedKeys() : [key]),

    moveEntries(keys, to) {
      store.moveInQueue(keys, to);
    },

    removeEntries(keys) {
      player.removeFromQueue(keys);
    },

    dragging,

    setDragging(on) {
      dragging.value = on;
    },

    toggleActions() {
      actionsOpen.value = !actionsOpen.peek();
    },

    closeActions() {
      actionsOpen.value = false;
    },

    clearQueue,
    confirmClear
  };
}
