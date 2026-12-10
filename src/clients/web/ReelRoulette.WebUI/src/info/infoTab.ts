import { batch, computed, signal, type ReadonlySignal } from "@preact/signals";
import { requestFailure, UnauthorizedError } from "../api/serverRequest";
import { DISCARD_CHANGES, type Dialogs } from "../dialogs/dialogs";
import type { InfoTarget } from "../library/bulkActions";
import { shownName } from "../library/itemMetadata";
import { readLibraryItem } from "../library/libraryItemRead";
import type { LibraryProjectionItem } from "../library/libraryProjectionModel";
import type { LibrarySelection } from "../library/librarySelection";
import type { LoudnessNormalization } from "../playback/loudnessNormalization";
import { playingFileName, playingName } from "../playback/nowPlaying";
import type { Player } from "../playback/player";
import type { PlayingDetails } from "../playback/playingDetails";
import { showsSource } from "../profiles/profileModel";
import type { ItemRatings } from "../rating/itemRatings";
import type { AppApi } from "../state/appApi";
import type { AppStore } from "../state/appStore";
import { createCoalescedRefresh } from "../state/coalescedRefresh";
import { isBoolean, type DeviceStore } from "../state/deviceStore";
import { currentNoLibraryText } from "../state/lastingStates";
import type { ServerConnection } from "../state/serverConnection";
import type { TagCatalog } from "../tags/tagCatalog";
import type { ServerEventPayloads } from "../types/serverContracts";
import {
  adjustmentText,
  fileRows,
  summaryRows,
  INFO_FAILED_REASON,
  INFO_GONE_REASON,
  INFO_LOADING_REASON,
  INFO_NO_LIBRARY_REASON,
  INFO_NOT_PAIRED_REASON,
  libraryCards,
  tagGroupsOf,
  type InfoFileView,
  type InfoLibraryView,
  type InfoSeveralView,
  type ItemSummary,
  type InfoView,
  type LibraryStats
} from "./infoModel";
import { createLastPlayedBeforePlay } from "./lastPlayed";
import type { EditedItems, EditedSection, MetadataEditor } from "./metadataEditor";

/** An item an item or bulk event names, with its source. */
type ItemInSource = Pick<ServerEventPayloads["itemStateChanged"], "itemId" | "sourceId">;

/** What an editor opened on `item` edits: the item, named and with its values as they are now. */
function itemEdit(item: LibraryProjectionItem): EditedItems {
  return {
    kind: "item",
    itemId: item.id,
    name: shownName(item.metadata.title, item.fileName),
    fileName: item.fileName,
    path: item.fullPath ?? "",
    start: item.metadata
  };
}

/**
 * The panel's Info tab: the playing file's info, that of the Library tab's selection, and the library's stats. It loads
 * only while it shows: showing it loads once, and while it shows, a new playing item, a change to the selection, and the
 * server's events load again, a burst of them once. A failed load keeps what the tab showed; with nothing loaded yet,
 * the Library section says why. Nothing loads while the server runs without a library or asks for pairing, nor once the
 * connection stops, as when the app unmounts, not even a load that was waiting. Under a file's name and path, its
 * rating shows and is set once its info loads. Selected file follows the selection as it changes, whether or not the
 * tab shows, and shows nothing once it ends. Show exact times, which this device remembers, shows both files' times
 * themselves in place of how long ago they were.
 */
export interface InfoTab {
  readonly view: ReadonlySignal<InfoView>;
  /** Show exact times is on, off until this device turns it on. */
  readonly exactTimes: ReadonlySignal<boolean>;
  /** Counts the requests to scroll to the selected file: each one new, so selecting it again scrolls to it again. */
  readonly selectedRequest: ReadonlySignal<number>;
  /** The tab shows: it loads. */
  open(): void;
  /** The tab hides: nothing loads until it shows again. */
  close(): void;
  /**
   * Show info on the selection or a tile's item, once the tab shows: after asking to discard the changes Selected file's
   * editor holds for other items, makes a tile's item the Library's selection, and scrolls to Selected file.
   */
  select(target: InfoTarget): Promise<void>;
  /** Edit on a section: opens its metadata editor on what it shows, once its info has loaded. */
  edit(section: EditedSection): void;
  /**
   * Edit metadata… on the selection or a tile's item, once the tab shows: after asking to discard the changes Selected
   * file's editor holds for other items, makes a tile's item the Library's selection, opens the editor on it, and
   * scrolls to Selected file. An editor on the selection follows it while it lasts and keeps its items once it ends.
   */
  editSelected(target: InfoTarget): Promise<void>;
  /**
   * Edit metadata… in the player's menu, once the tab shows: opens Current file's editor on the playing item, as the
   * menu's read gives it, after asking to discard changes held for another item.
   */
  editPlaying(read: LibraryProjectionItem): Promise<void>;
  /**
   * Stop, from Current file or the playing item's menus: stops playback after asking to discard the changes Current
   * file's editor holds, and closes the editor, so Current file says nothing is playing.
   */
  stop(): Promise<void>;
  /**
   * Clear selection, on Selected file: ends the Library's selection after asking to discard the changes Selected file's
   * editor holds, and closes the editor.
   */
  clearSelection(): Promise<void>;
  /** Sets the rating of a file the tab shows, or clears it with null. */
  setRating(file: InfoFileView, rating: number | null): void;
  /** Turns Show exact times on or off, which this device remembers. */
  toggleExactTimes(): void;
}

export interface InfoTabOptions {
  store: AppStore;
  api: Pick<AppApi, "getJson" | "postJson">;
  connection: Pick<ServerConnection, "on">;
  /** The tag catalog the Tags and Filter tabs share, which names and orders the files' tags. */
  tagCatalog: TagCatalog;
  /** What loudness normalization applies to the playing file, which the Adjustment row follows. */
  normalization: Pick<LoudnessNormalization, "adjustment">;
  /** Enhanced audio, without which nothing is applied. */
  enhanced: ReadonlySignal<boolean>;
  /** The ratings this device sets and shows. */
  ratings: Pick<ItemRatings, "shown" | "set">;
  /** The playing item's title, which Current file's heading follows until its read loads. */
  playingDetails: Pick<PlayingDetails, "changes">;
  /** Where this device remembers Show exact times. */
  device: DeviceStore;
  /** The metadata editors in Current file and Selected file. */
  editor: MetadataEditor;
  /** The Library tab's selection, which Selected file shows, and which Show info on a tile and Clear selection change. */
  selection: Pick<LibrarySelection, "active" | "ids" | "version" | "only" | "remove" | "clear">;
  /** The Library's loaded tile of an item, which a selection of one shows until the tab reads it. */
  loadedItem: (itemId: string) => LibraryProjectionItem | null;
  /** Asks before an editor's changes are dropped. */
  dialogs: Pick<Dialogs, "confirm">;
  /** The player, which Stop stops. */
  player: Pick<Player, "stop">;
}

const EXACT_TIMES_KEY = "info.exactTimes";

/** Current file's read: the playing item's id, and its read, null once it has left the library. */
interface CurrentRead {
  itemId: string;
  item: LibraryProjectionItem | null;
}

export function createInfoTab(options: InfoTabOptions): InfoTab {
  const { store, api, connection, tagCatalog, normalization, enhanced, ratings, playingDetails, device, editor, selection, loadedItem, dialogs, player } =
    options;
  const isOpen = signal(false);
  const stats = signal<LibraryStats | null>(null);
  const currentRead = signal<CurrentRead | null>(null);
  /** The items Selected file shows: the Library tab's selection, or none while nothing is selected. */
  const selectedIds = signal<readonly string[]>(selectedNow());
  /**
   * The item a selection of one shows, as a menu gave it, the Library loaded it, or the tab last read it, or null while
   * none of them has it. It counts only while it is the one selected item.
   */
  const selectedItem = signal<LibraryProjectionItem | null>(null);
  /**
   * The server's summary of the selection Selected file shows, as its last load read it, kept while the selection
   * changes until the next load lands, or null before the first.
   */
  const selectedSummary = signal<ItemSummary | null>(null);
  /**
   * Counts the selections Selected file has shown, each from its start to its end, so a summary only lands on the
   * selection its load read: one that only changes keeps its count.
   */
  let selectedChoice = 0;
  /** The selection's ids as a set, for the events that name items, made again when they change. */
  let selectedIdSet: { ids: readonly string[]; set: ReadonlySet<string> } | null = null;
  /** Selected file's editor edits the selection, so it follows its changes while it lasts. */
  let editorFollows = false;
  const selectedRequest = signal(0);
  /** Why the last load failed, while the library has never loaded. */
  const failure = signal<string | null>(null);
  /** Whether the last load failed, until the next one starts. */
  const loadFailed = signal(false);
  const exactTimes = signal(device.read(EXACT_TIMES_KEY, false, isBoolean));
  const lastPlayed = createLastPlayedBeforePlay();
  /** Changes with what the playback events said about the time before this play. */
  const lastPlayedChanged = signal(0);

  /** A file's info as its section shows it, from `item`, or none of it while it is null. */
  function fileInfo(
    item: LibraryProjectionItem | null,
    lastPlayedFor: (itemLastPlayedUtcMs: number | null) => number | null,
    adjustment: string | null
  ): Pick<InfoFileView, "rows" | "rating" | "tagGroups"> {
    if (!item) {
      return { rows: null, rating: null, tagGroups: [] };
    }
    return {
      rows: fileRows(item, lastPlayedFor(item.lastPlayedUtcMs), Date.now(), adjustment, exactTimes.value),
      rating: ratings.shown(item.id, item.rating),
      // The item's read isn't scoped to the profile, so the tags it hides are left out here.
      tagGroups: tagGroupsOf(item.tagIds, tagCatalog.catalog.value, store.profileHidden.value)
    };
  }

  const view = computed<InfoView>(() => {
    const playing = store.current.value;
    // Read so the heading follows the playing item's title, which changes in place.
    void playingDetails.changes.value;
    const blocked = currentNoLibraryText(store);
    const unavailable = blocked !== null || store.pairingRequired.value;
    // Why no file's info shows while the server can't give it.
    const unavailableReason = store.pairingRequired.value ? INFO_NOT_PAIRED_REASON : blocked !== null ? INFO_NO_LIBRARY_REASON : null;
    // Read so the view follows what the playback events said, which the tracker keeps outside signals.
    void lastPlayedChanged.value;
    let file: InfoView["file"] = null;
    if (playing) {
      const loaded = currentRead.value;
      const item = !unavailable && loaded?.itemId === playing.itemId ? loaded.item : null;
      file = {
        itemId: playing.itemId,
        // Its read's title once it loads, the newest the tab has.
        name: item ? shownName(item.metadata.title, item.fileName) : playingName(playing),
        fileName: playingFileName(playing),
        path: playing.id,
        ...fileInfo(item, lastPlayed.shownFor, adjustmentText(normalization.adjustment.value, enhanced.value)),
        infoReason:
          unavailableReason ??
          (item ? null : loaded?.itemId === playing.itemId ? INFO_GONE_REASON : loadFailed.value ? INFO_FAILED_REASON : INFO_LOADING_REASON)
      };
    }
    const ids = selectedIds.value;
    const chosen = onlySelected(ids, selectedItem.value);
    const selectedFile = chosen && {
      itemId: chosen.id,
      name: shownName(chosen.metadata.title, chosen.fileName),
      fileName: chosen.fileName,
      path: chosen.fullPath ?? "",
      // Its own latest play, and no adjustment, which is the playing file's.
      ...fileInfo(unavailable ? null : chosen, (utcMs) => utcMs, null),
      // The menu, the Library, or a read gave its info, so only the server's state hides it.
      infoReason: unavailableReason
    };
    let library: InfoLibraryView = { kind: "none" };
    const loadedStats = stats.value;
    if (store.pairingRequired.value) {
      library = { kind: "none" };
    } else if (blocked !== null) {
      library = { kind: "message", text: blocked };
    } else if (loadedStats) {
      library = { kind: "cards", cards: libraryCards(loadedStats) };
    } else if (failure.value !== null) {
      library = { kind: "message", text: failure.value };
    }
    let selectedSeveral: InfoSeveralView | null = null;
    if (ids.length > 0 && !chosen) {
      // One item not yet read shows as one item, without a summary, which a selection of one doesn't load.
      const summary = unavailable || ids.length === 1 ? null : selectedSummary.value;
      selectedSeveral = {
        count: summary?.count ?? ids.length,
        rows: summary && summaryRows(summary, Date.now(), exactTimes.value),
        tagGroups: summary ? tagGroupsOf(summary.details.tagIds, tagCatalog.catalog.value, store.profileHidden.value) : []
      };
    }
    return { file, selected: selectedFile, selectedSeveral, library };
  });

  async function load(): Promise<void> {
    if (!isOpen.peek() || store.noLibrary.peek() || store.pairingRequired.peek()) {
      return;
    }
    loadFailed.value = false;
    const itemId = store.current.peek()?.itemId || null;
    const ids = selectedIds.peek();
    const one = ids.length === 1 ? ids[0]! : null;
    const several = ids.length > 1 ? ids : null;
    const choice = selectedChoice;
    try {
      const [loadedStats, item, oneItem, summary] = await Promise.all([
        // The library stats, whose totals count the active profile's sources, or every source for the default profile.
        api.getJson("/api/library/stats", { query: { profileId: store.activeProfileId.peek() ?? undefined } }),
        // An item that has left the library reads as null, so the library still loads: the playing file shows only its
        // name and path, and the selected file none.
        itemId ? readLibraryItem(api, itemId) : null,
        one ? readLibraryItem(api, one) : null,
        // The selection's figures together, which the server works out, since the selection can hold items this device
        // hasn't loaded.
        several ? api.postJson("/api/library/item-summary", { itemIds: [...several], details: true }) : null,
        // The tags show by their names in the catalog, so none show while it hasn't loaded, but a catalog that fails
        // to load doesn't fail the rest of the tab.
        tagCatalog.ensureLoaded().catch(() => {})
      ]);
      batch(() => {
        stats.value = loadedStats;
        currentRead.value = itemId ? { itemId, item } : null;
        if (oneItem && onlySelected(selectedIds.peek(), oneItem)) {
          selectedItem.value = oneItem;
        }
        // A selection started since the load started drops this summary, and waits for its own; one that has only
        // changed takes it until the next lands.
        if (summary?.details && selectedChoice === choice && selectedIds.peek().length > 0) {
          selectedSummary.value = { ...summary, details: summary.details };
        }
        failure.value = null;
      });
      // A selected item that has left the library leaves the selection, so the Library and Selected file agree.
      if (one && !oneItem && selectedIds.peek().includes(one)) {
        selection.remove([one]);
      }
    } catch (error) {
      // A 401's pairing prompt is the only thing to act on.
      if (error instanceof UnauthorizedError) {
        return;
      }
      const { text, logText } = requestFailure("Info load failed", error);
      loadFailed.value = true;
      failure.value = text;
      store.relayStatus(logText);
    }
  }

  // A request while the tab is hidden comes to nothing, since a load checks that the tab shows.
  const refresh = createCoalescedRefresh(connection, load);
  function request(): void {
    void refresh.request();
  }

  store.current.subscribe((playing) => {
    lastPlayed.started(playing?.itemId);
    lastPlayedChanged.value += 1;
    request();
  });
  connection.on("playbackRecorded", (payload) => {
    lastPlayed.recorded(payload.itemId, payload.previousLastPlayedUtc);
    lastPlayedChanged.value += 1;
    request();
  });
  // An item in a source the active profile hides changes neither its totals nor, unless it plays or is selected, a file
  // the tab shows.
  const affects = (item: ItemInSource) =>
    showsSource(store.profileSourceIds.peek(), item.sourceId) || item.itemId === store.current.peek()?.itemId || inSelection(item.itemId);
  const requestFor = (payload: ItemInSource) => {
    if (affects(payload)) request();
  };
  const requestForAny = (payload: { items: readonly ItemInSource[] }) => {
    if (payload.items.some(affects)) request();
  };
  connection.on("itemStateChanged", requestFor);
  connection.on("bulkItemStateChanged", requestForAny);
  connection.on("itemRatingChanged", requestFor);
  connection.on("bulkItemRatingChanged", requestForAny);
  connection.on("itemMetadataChanged", requestForAny);
  connection.on("itemsRemoved", request);
  // The library totals count only enabled sources, and of those only the active profile's, so a change to what the
  // profile shows loads them again; the files' tags follow what it hides without a load.
  connection.on("sourceStateChanged", request);
  // The Library drops its selection on a profile switch itself, which empties Selected file.
  store.on("profileSwitched", () => {
    editor.cancel("current");
    editor.cancel("selected");
    request();
  });
  // Selected file follows the selection's changes, loading again while the tab shows, as it can beside the Library. An
  // editor on the selection follows it while it lasts, and keeps its items once it ends.
  selection.version.subscribe(() => {
    const ids = selectedNow();
    if (ids.length === 0) {
      selectedChoice += 1;
      editorFollows = false;
      batch(() => {
        selectedIds.value = ids;
        selectedSummary.value = null;
      });
    } else {
      if (editorFollows) {
        editor.follow(ids);
      }
      // A selection of one shows the item as the Library has it at once, until the tab reads it.
      const only = ids.length === 1 && !onlySelected(ids, selectedItem.peek()) ? loadedItem(ids[0]!) : null;
      batch(() => {
        if (only) {
          selectedItem.value = only;
        }
        selectedIds.value = ids;
      });
    }
    request();
  });

  /** The Library's selection as it is now: its items, or none while nothing is selected. */
  function selectedNow(): readonly string[] {
    return selection.active.peek() ? selection.ids() : [];
  }

  /**
   * What Selected file's editor edits for a menu's `target`: the item as the menu read it, or the selection.
   */
  function editedOf(target: InfoTarget): EditedItems {
    return target.kind === "item" ? itemEdit(target.item) : selectionEdit(selection.ids());
  }

  /**
   * What Selected file's editor edits for the selection's `ids`: a selection of one as that item, as Selected file shows
   * it, once the tab or the Library has it, and otherwise the items by their ids.
   */
  function selectionEdit(ids: readonly string[]): EditedItems {
    const one = ids.length === 1 ? (onlySelected(ids, selectedItem.peek()) ?? loadedItem(ids[0]!)) : null;
    return one ? itemEdit(one) : { kind: "several", itemIds: ids };
  }

  /** `item`, when it is the selection's one item, which Selected file then shows as a file. */
  function onlySelected(ids: readonly string[], item: LibraryProjectionItem | null): LibraryProjectionItem | null {
    return ids.length === 1 && item?.id === ids[0] ? item : null;
  }

  /**
   * A menu's `target` becomes what Selected file shows: a tile's item becomes the Library's selection on its own, shown
   * as the menu read it.
   */
  function selectTarget(target: InfoTarget): void {
    if (target.kind === "item") {
      selectedItem.value = target.item;
      selection.only(target.item.id);
    }
  }

  /** Opens Selected file's editor on `items`, following the selection while they are the selection's. */
  function openSelectedEditor(items: EditedItems): void {
    editor.open("selected", items);
    editorFollows = items.kind === "several";
  }

  /** Whether the selection Selected file shows holds `itemId`. */
  function inSelection(itemId: string): boolean {
    const ids = selectedIds.peek();
    if (selectedIdSet?.ids !== ids) {
      selectedIdSet = { ids, set: new Set(ids) };
    }
    return selectedIdSet.set.has(itemId);
  }

  /**
   * Whether the section's editor is open on `items`: the same item, or, for several, the selection that still lasts,
   * which Selected file follows. A selection that has ended is never the same as a new one, even with the same items.
   */
  function editsSame(section: EditedSection, items: EditedItems): boolean {
    const editing = editor[section].peek()?.items;
    if (!editing) {
      return false;
    }
    if (editing.kind === "item") {
      return items.kind === "item" && items.itemId === editing.itemId;
    }
    return items.kind === "several" && section === "selected" && editorFollows;
  }

  /** Whether an editor may leave what it edits for `next`: it holds no changes, already edits it, or the user lets them go. */
  async function mayLeave(section: EditedSection, next: EditedItems): Promise<boolean> {
    return !editor[section].peek()?.unsaved || editsSame(section, next) || dialogs.confirm(DISCARD_CHANGES);
  }

  /** Scrolls to Selected file, and again once the load it may wait for lands, as it can add Current file's info above it. */
  async function scrollToSelected(): Promise<void> {
    selectedRequest.value += 1;
    await refresh.request();
    selectedRequest.value += 1;
  }
  store.on("profileViewChanged", request);
  connection.on("itemTagsChanged", request);
  connection.on("tagCatalogChanged", request);
  connection.on("refreshCompleted", request);
  connection.on("resyncRequired", request);
  connection.on("serverReady", request);
  store.pairingRequired.subscribe((required) => {
    if (!required) {
      request();
    }
  });

  return {
    view,
    exactTimes,
    selectedRequest,
    open() {
      isOpen.value = true;
      request();
    },
    close() {
      isOpen.value = false;
    },
    async select(target) {
      const items = editedOf(target);
      if (!(await mayLeave("selected", items))) {
        return;
      }
      // An editor already on these items stays open, with what was typed.
      if (!editsSame("selected", items)) {
        editor.cancel("selected");
        editorFollows = false;
      }
      selectTarget(target);
      await scrollToSelected();
    },
    edit(section) {
      if (section === "current") {
        const playing = store.current.peek();
        const loaded = currentRead.peek();
        if (playing && loaded?.itemId === playing.itemId && loaded.item) {
          editor.open("current", itemEdit(loaded.item));
        }
        return;
      }
      const ids = selectedIds.peek();
      if (ids.length > 0) {
        openSelectedEditor(selectionEdit(ids));
      }
    },
    async editSelected(target) {
      const items = editedOf(target);
      if (!(await mayLeave("selected", items))) {
        return;
      }
      // An editor already on these items keeps what was typed; it is checked against what Selected file showed.
      const same = editsSame("selected", items);
      if (!same) {
        openSelectedEditor(items);
      }
      selectTarget(target);
      await scrollToSelected();
    },
    async editPlaying(read) {
      const playing = store.current.peek();
      if (!playing?.itemId) {
        return;
      }
      if (read.id !== playing.itemId || !(await mayLeave("current", itemEdit(read)))) {
        return;
      }
      if (!editsSame("current", itemEdit(read))) {
        editor.open("current", itemEdit(read));
      }
    },
    async stop() {
      if (!store.current.peek() || (editor.current.peek()?.unsaved && !(await dialogs.confirm(DISCARD_CHANGES)))) {
        return;
      }
      editor.cancel("current");
      player.stop();
    },
    async clearSelection() {
      if (!selection.active.peek() || (editor.selected.peek()?.unsaved && !(await dialogs.confirm(DISCARD_CHANGES)))) {
        return;
      }
      editor.cancel("selected");
      editorFollows = false;
      selection.clear();
    },
    setRating(file, rating) {
      ratings.set({ itemId: file.itemId, name: file.name, shown: file.rating }, rating, { byKey: false });
    },
    toggleExactTimes() {
      exactTimes.value = !exactTimes.peek();
      device.write(EXACT_TIMES_KEY, exactTimes.peek());
    }
  };
}
