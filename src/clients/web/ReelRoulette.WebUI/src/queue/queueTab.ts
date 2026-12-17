import { computed, signal, type ReadonlySignal } from "@preact/signals";
import type { Dialogs } from "../dialogs/dialogs";
import { shownName } from "../library/itemMetadata";
import { shownPoster } from "../library/libraryGridLayout";
import type { PanelHost } from "../panel/panelHost";
import type { Player } from "../playback/player";
import type { Playlists } from "../playlists/playlists";
import { queueActionItems, REMOVE_DUPLICATES, removeDuplicatesQuestion, type QueueAction } from "./queueActions";
import type { QueueAdds } from "./queueAdds";
import { CLEAR_SELECTION, createSelection, selectMenuItem, selectOnClick, type SelectClick, type Selection } from "../selection/selection";
import type { AppStore } from "../state/appStore";
import { isBoolean, type DeviceStore } from "../state/deviceStore";
import { duplicateKeys, type EntryPictures, type QueueEntry, type QueuedItem, type PictureSize } from "../state/playQueue";
import { countText } from "../text/countText";
import type { ContextMenu, MenuGroups, MenuItem } from "../ui/menuModel";
import type { WindowPoint } from "../ui/placement";

/** A row's picture's width, which its height follows by the picture's shape, between the least and the most height. */
export const QUEUE_PICTURE_WIDTH = 72;
export const QUEUE_PICTURE_MIN_HEIGHT = 40;
export const QUEUE_PICTURE_MAX_HEIGHT = 96;

/** The room a row keeps above and below its picture together. */
const ROW_PADDING = 16;

/** The shortest row's height, a row whose picture is the least height, as one whose size isn't known is. */
export const QUEUE_ROW_MIN_HEIGHT = QUEUE_PICTURE_MIN_HEIGHT + ROW_PADDING;

/**
 * A picture's height in its row: its width's share of the picture's shape, a whole number of pixels, at least the
 * least height and at most the most, or the least height while its size isn't known. The whole picture shows within it.
 */
export function queuePictureHeight(size: PictureSize | undefined): number {
  if (!size) {
    return QUEUE_PICTURE_MIN_HEIGHT;
  }
  const height = Math.floor((QUEUE_PICTURE_WIDTH * size.height) / size.width);
  return Math.min(QUEUE_PICTURE_MAX_HEIGHT, Math.max(QUEUE_PICTURE_MIN_HEIGHT, height));
}

/** A row's height: its picture's, as `queuePictureHeight` says, and the room around it. */
export function queueRowHeight(size: PictureSize | undefined): number {
  return queuePictureHeight(size) + ROW_PADDING;
}

/**
 * The size of the picture an entry's row shows: a movie's poster's while it shows one, as `shownPoster` says, though
 * unknown for a poster without one, or its thumbnail's.
 */
export function rowPictureSize(pictures: EntryPictures, showPosters: boolean): PictureSize | undefined {
  const poster = shownPoster(pictures, showPosters);
  if (poster) {
    return poster.width > 0 && poster.height > 0 ? poster : undefined;
  }
  return pictures.thumbnailSize;
}

/** An entry that has played, the playing one, or one still to play. */
export type QueueRowState = "played" | "playing" | "upcoming";

/** One entry of the queue as its row shows it. */
export interface QueueRow {
  key: number;
  itemId: string;
  /** Its title, or else its file name without the extension. */
  name: string;
  thumbnailVersion: string | null;
  /** Whether it has a thumbnail, when a library read said. */
  hasThumbnail?: boolean;
  /** The version of the poster it shows in place of its thumbnail, as `shownPoster` says, or null. */
  posterVersion: string | null;
  /** Its picture's height. */
  pictureHeight: number;
  /** The row's height, which its picture's sets. */
  height: number;
  state: QueueRowState;
}

/** The Queue tab's subtabs: the queue's list, and the saved playlists. */
export type QueueSection = "queue" | "playlists";

/** Where this device keeps Auto scroll. */
const AUTO_SCROLL_KEY = "queue.autoScroll";

/** Clear queue's question, when it would throw away `count` entries that haven't played. */
export function clearQueueQuestion(count: number): string {
  return count === 1
    ? "Clear the queue? 1 file that hasn't played will be removed."
    : `Clear the queue? ${countText(count, "file")} that haven't played will be removed.`;
}

/**
 * The rows of `entries`, the queue's, with `index` the playing entry's, or with nothing playing, the entry last played's:
 * the entries before it have played, and so has it while nothing plays. With `showPosters`, Show movie posters, a
 * movie's row shows its poster.
 */
export function queueRows(entries: readonly QueueEntry[], index: number, playing: boolean, showPosters: boolean): QueueRow[] {
  return entries.map((entry, at) => {
    const size = rowPictureSize(entry, showPosters);
    return {
      key: entry.key,
      itemId: entry.item.itemId,
      name: shownName(entry.item.title, entry.item.fileName),
      thumbnailVersion: entry.thumbnailVersion,
      hasThumbnail: entry.hasThumbnail,
      posterVersion: shownPoster(entry, showPosters)?.version ?? null,
      pictureHeight: queuePictureHeight(size),
      height: queueRowHeight(size),
      state: at < index || (at === index && !playing) ? "played" : at === index ? "playing" : "upcoming"
    };
  });
}

/**
 * Where the list, whose rows sit at `offsets`, opens scrolled to: the row before the playing one at its top, so the tab
 * opens on the playing entry.
 */
export function openingScrollTop(offsets: readonly number[], index: number): number {
  return offsets[Math.max(0, index - 1)] ?? 0;
}

/**
 * Where the list, whose rows sit at `offsets`, the last being its whole height, scrolls to center the row at `index` in
 * its visible `height`: the row's middle at the view's middle, as near as the list's ends let it.
 */
export function centeredScrollTop(offsets: readonly number[], index: number, height: number): number {
  const top = offsets[index] ?? 0;
  const bottom = offsets[index + 1] ?? top;
  const end = offsets[offsets.length - 1] ?? 0;
  return Math.max(0, Math.min(end - height, Math.round((top + bottom - height) / 2)));
}

/**
 * The Queue tab: the queue's rows, and its edits, each applied at once, so it holds no unsaved changes.
 * - A tap on a row plays it as the user's play, closing the overlay as a Library tile's play does, and a drag moves it.
 * - Its rows are selected as Library tiles are, by entry, since an item can be queued twice, and a drag on a selected
 *   row moves every selected row, as one block in their queue order. The selection lasts while the tab hides, and ends
 *   when its last entries leave the queue.
 * - A row's menu acts on the selection when the row is selected, and otherwise on the row alone, which shows the ring.
 *   It closes once its row leaves the queue. Its Remove from queue takes the playing entry too, which stops, as the
 *   player's `removeFromQueue` says.
 * - Queue actions' menu acts on the selection, clears it, removes the whole queue's duplicates while it holds a file
 *   twice, asking first, as `duplicateKeys` says which, and clears the whole queue, stopping what plays, asking first
 *   when that would throw away entries that haven't played, and turns Auto scroll on and off, so it always offers
 *   something.
 * - Auto scroll, on until this device turns it off, centers the playing row as the playing entry changes and as the tab
 *   opens, which the list does, as `centeredScrollTop` says.
 * - Play next and Add to queue are disabled for more files than the queue has room for, as `roomReason` says.
 */
export interface QueueTab {
  readonly rows: ReadonlySignal<QueueRow[]>;
  /** The selected rows, by their entries' keys as text. */
  readonly selection: Selection;
  /** The row whose menu is open on it alone, which shows the ring, or null. */
  readonly ringedKey: ReadonlySignal<number | null>;
  readonly actionsOpen: ReadonlySignal<boolean>;
  readonly actionsGroups: ReadonlySignal<MenuGroups>;
  /** The subtab showing, which the tab opens on again until the page reloads. Change it with `showSection`. */
  readonly section: ReadonlySignal<QueueSection>;
  showSection(section: QueueSection): void;
  /** Counts each time the Queue subtab comes into view, as the tab opens on it or it's chosen, so its list scrolls to the playing entry then. */
  readonly listOpened: ReadonlySignal<number>;
  /** Whether the Queue subtab shows: the tab is open, between `open` and `close`, on it. */
  readonly listShown: ReadonlySignal<boolean>;
  /** The playing entry's key, or null with nothing playing. */
  readonly playingKey: ReadonlySignal<number | null>;
  /** Auto scroll, kept on this device, on until turned off. Change it with `setAutoScroll`. */
  readonly autoScroll: ReadonlySignal<boolean>;
  setAutoScroll(on: boolean): void;
  /** The index the list opens on: the playing entry's, or the entry last played's. */
  openingIndex(): number;
  /** The tab shows, on the subtab it last showed, and the playlists are read the first time. */
  open(): void;
  /** The tab hides: its menus close, and the selection stays. */
  close(): void;
  /** A click on the row with `key`: it selects as `selectOnClick` says, and otherwise plays the row. */
  click(key: number, click: SelectClick): void;
  openRowMenu(key: number, point: WindowPoint): void;
  toggleActions(): void;
  closeActions(): void;
  /**
   * Clear queue: empties the queue, the playing entry included, which stops as Stop stops it, asking first as
   * `confirmClear` does, and ends the selection. Returns whether it cleared.
   */
  clearQueue(): Promise<boolean>;
  /**
   * Asks Clear queue's question while clearing would throw away entries that haven't played and the queue isn't the
   * loaded playlist unchanged, for Clear queue and a profile switch. Says whether to go on, as it does without asking.
   */
  confirmClear(): Promise<boolean>;
  /** The rows that move with the row `key` when it's dragged: the selected ones, in queue order, when it's selected. */
  group(key: string): readonly string[];
  /** Moves the rows `moved` names, as one block in their queue order, to `to`, counted among the rows that stay. */
  move(to: number, moved: readonly string[]): void;
}

export interface QueueTabOptions {
  store: Pick<
    AppStore,
    "queue" | "queueIndex" | "queueRoom" | "current" | "moveInQueue"
  >;
  /** Plays a row, and removes entries and clears the queue, stopping what plays when it goes. */
  player: Pick<Player, "playEntry" | "removeFromQueue" | "clearQueue">;
  /** Puts copies of entries in the queue, checking its room again, since it can change while their menu is open. */
  queueAdds: Pick<QueueAdds, "addCopies">;
  dialogs: Pick<Dialogs, "confirm">;
  panel: Pick<PanelHost, "closeIfOverlay">;
  contextMenu: Pick<ContextMenu, "open" | "close">;
  device: Pick<DeviceStore, "read" | "write">;
  /**
   * The Playlists subtab's playlists, read as the tab first opens, whose Choose Playlist starts over as it shows, and which
   * say whether the queue is the loaded playlist unchanged.
   */
  playlists: Pick<Playlists, "requestList" | "startChoiceOver" | "queueSaved">;
  /** Show movie posters, which a movie's row follows, as its Library tile does. */
  moviePosters: ReadonlySignal<boolean>;
}

export function createQueueTab({
  store,
  player,
  queueAdds,
  dialogs,
  panel,
  contextMenu,
  device,
  playlists,
  moviePosters
}: QueueTabOptions): QueueTab {
  const rows = computed(() => queueRows(store.queue.value, store.queueIndex.value, store.current.value !== null, moviePosters.value));
  const selection = createSelection();
  const ringedKey = signal<number | null>(null);
  const actionsOpen = signal(false);
  const section = signal<QueueSection>("queue");
  const listOpened = signal(0);
  const shown = signal(false);
  const autoScroll = signal(device.read(AUTO_SCROLL_KEY, true, isBoolean));
  const playing = computed(() => (store.current.value === null ? null : (store.queue.value[store.queueIndex.value]?.key ?? null)));
  /** The row menu showing, by the key of the row it opened on, or null. */
  let rowMenu: { key: number } | null = null;

  /** The selected entries' keys, in queue order. */
  function selectedKeys(): number[] {
    return store.queue.peek().flatMap((entry) => (selection.has(String(entry.key)) ? [entry.key] : []));
  }

  /** Copies of the entries `keys`, in queue order, right after the playing entry or at the end, as `action` says. */
  function queueCopies(action: QueueAction, keys: readonly number[]): void {
    const wanted = new Set(keys);
    const copies: QueuedItem[] = store.queue.peek().flatMap(({ key, ...copy }) => (wanted.has(key) ? [copy] : []));
    queueAdds.addCopies(copies, action.place, action.done);
  }

  /** What acts on the entries `keys`: copies of them played next or added at the end, and Remove from queue. */
  function entryItems(keys: readonly number[]): MenuGroups {
    const queueing = queueActionItems(keys.length, store.queueRoom.peek(), (action) => queueCopies(action, keys));
    const removing: MenuItem[] = [{ label: "Remove from queue", icon: "remove_from_queue", onPick: () => void player.removeFromQueue(keys) }];
    return [queueing, removing];
  }

  async function confirmClear(): Promise<boolean> {
    const unplayed = store.queue.peek().length - store.queueIndex.peek() - 1;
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
    if (rowMenu) {
      contextMenu.close();
    }
  }

  /** A subtab comes into view: the Queue list scrolls to the playing entry, and Choose Playlist starts on the loaded playlist. */
  function showing(next: QueueSection): void {
    if (next === "queue") {
      listOpened.value++;
    } else {
      playlists.startChoiceOver();
    }
  }

  // The selection keeps only entries still queued, so it ends when its last entries leave.
  store.queue.subscribe((queue) => {
    const queued = new Set(queue.map((entry) => String(entry.key)));
    selection.remove(selection.ids().filter((id) => !queued.has(id)));
  });

  // A row's menu closes once its row leaves the queue, as when the oldest entries drop to make room. One on the selection
  // closes so too, since its row is one of the selected.
  store.queue.subscribe((queue) => {
    if (rowMenu && !queue.some((entry) => entry.key === rowMenu!.key)) {
      contextMenu.close();
    }
  });

  return {
    rows,
    selection,
    ringedKey,
    actionsOpen,
    actionsGroups,
    section,
    listOpened,
    listShown: computed(() => shown.value && section.value === "queue"),
    playingKey: playing,
    autoScroll,
    setAutoScroll,
    openingIndex: () => Math.max(0, store.queueIndex.peek()),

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
      // A tap on the playing row leaves it playing.
      if (key !== playing.peek() && player.playEntry(key)) {
        panel.closeIfOverlay();
      }
    },

    openRowMenu(key, point) {
      const onSelection = selection.has(String(key));
      const keys = onSelection ? selectedKeys() : [key];
      const groups = entryItems(keys);
      const shown = { key };
      contextMenu.open({
        point,
        groups: onSelection ? groups : [[selectMenuItem(selection, String(key))], ...groups],
        onClose() {
          if (rowMenu === shown) {
            rowMenu = null;
            ringedKey.value = null;
          }
        }
      });
      rowMenu = shown;
      ringedKey.value = onSelection ? null : key;
    },

    toggleActions() {
      actionsOpen.value = !actionsOpen.peek();
    },

    closeActions() {
      actionsOpen.value = false;
    },

    clearQueue,
    confirmClear,

    group(key) {
      return selection.has(key) ? selectedKeys().map(String) : [key];
    },

    move(to, moved) {
      store.moveInQueue(moved.map(Number), to);
    }
  };
}
