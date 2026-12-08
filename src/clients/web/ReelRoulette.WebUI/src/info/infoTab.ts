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
import type { PlayingTitle } from "../playback/playingTitle";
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
  summaryComment,
  summaryRows,
  INFO_FAILED_REASON,
  INFO_GONE_REASON,
  INFO_LOADING_REASON,
  INFO_NO_LIBRARY_REASON,
  INFO_NOT_PAIRED_REASON,
  libraryCards,
  orderTags,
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

/**
 * What Selected file shows: one file, which Show info or Edit metadata… on a tile chose, as it gave it and then as each
 * load reads it, or the items Show info or Edit metadata… on the selection chose, `live` while it follows the selection.
 */
type SelectedTarget = { kind: "item"; item: LibraryProjectionItem } | { kind: "several"; itemIds: readonly string[]; live: boolean };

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
 * The panel's Info tab: the playing file's info, that of the selected file, which Show info in the library's menus
 * chose, and the library's stats. It loads only while it shows: showing it loads once, and while it shows, a new playing
 * item, a new selected file, and the server's events load again, a burst of them once. A failed load keeps what the tab
 * showed; with nothing loaded yet, the Library section says why. Nothing loads while the server runs without a
 * library or asks for pairing, nor once the connection stops, as when the app unmounts, not even a load that was
 * waiting. Under a file's name and path, its rating shows and is set once its info loads. The selected
 * file stays until another is selected, the profile is switched, or a load finds it has left the library. Show exact
 * times, which this device remembers, shows both files' times themselves in place of how long ago they were.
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
   * Show info on the selection or a tile's item, once the tab shows: makes it what Selected file shows, after asking to
   * discard the changes its editor holds for other items, and scrolls to it. A selection is followed while it lasts and
   * kept once it ends.
   */
  select(target: InfoTarget): Promise<void>;
  /** Edit on a section: opens its metadata editor on what it shows, once its info has loaded. */
  edit(section: EditedSection): void;
  /**
   * Edit metadata… on the selection or a tile's item, once the tab shows: makes it what Selected file shows, after
   * asking to discard the changes its editor holds for other items, opens the editor on it, and scrolls to it. A
   * selection is followed while it lasts and kept once it ends.
   */
  editSelected(target: InfoTarget): Promise<void>;
  /**
   * Edit metadata… in the player's menu, once the tab shows: opens Current file's editor on the playing item, as the
   * menu's read gives it, after asking to discard changes held for another item.
   */
  editPlaying(read: LibraryProjectionItem): Promise<void>;
  /** Sets the rating of a file the tab shows, or clears it with null. */
  setRating(file: InfoFileView, rating: number | null): void;
  /** Turns Show exact times on or off, which this device remembers. */
  toggleExactTimes(): void;
}

export interface InfoTabOptions {
  store: AppStore;
  api: Pick<AppApi, "getJson" | "postJson">;
  connection: Pick<ServerConnection, "on">;
  /** The tag catalog the Tags and Filter tabs share, which orders the file's tags. */
  tagCatalog: TagCatalog;
  /** What loudness normalization applies to the playing file, which the Adjustment row follows. */
  normalization: Pick<LoudnessNormalization, "adjustment">;
  /** Enhanced audio, without which nothing is applied. */
  enhanced: ReadonlySignal<boolean>;
  /** The ratings this device sets and shows. */
  ratings: Pick<ItemRatings, "shown" | "set">;
  /** The playing item's title, which Current file's heading follows until its read loads. */
  playingTitle: Pick<PlayingTitle, "changes">;
  /** Where this device remembers Show exact times. */
  device: DeviceStore;
  /** The metadata editors in Current file and Selected file. */
  editor: MetadataEditor;
  /** The Library tab's selection, which Selected file follows while Edit metadata… on it is what it shows. */
  selection: Pick<LibrarySelection, "active" | "ids" | "version">;
  /** Asks before an editor's changes are dropped. */
  dialogs: Pick<Dialogs, "confirm">;
}

const EXACT_TIMES_KEY = "info.exactTimes";

interface LoadedItem {
  itemId: string;
  item: LibraryProjectionItem | null;
}

export function createInfoTab(options: InfoTabOptions): InfoTab {
  const { store, api, connection, tagCatalog, normalization, enhanced, ratings, playingTitle, device, editor, selection, dialogs } = options;
  const isOpen = signal(false);
  const stats = signal<LibraryStats | null>(null);
  const loadedItem = signal<LoadedItem | null>(null);
  /** What Selected file shows, or null for nothing. */
  const selected = signal<SelectedTarget | null>(null);
  /**
   * The server's summary of the selection Selected file shows, as its last load read it, kept while the selection
   * changes until the next load lands, or null before the first.
   */
  const selectedSummary = signal<ItemSummary | null>(null);
  /**
   * Counts what Selected file has been made to show, so a summary only lands on the selection its load read: a live
   * selection that only changes keeps its count.
   */
  let selectedChoice = 0;
  /** The selection's ids as a set, for the events that name items, made again when they change. */
  let selectedIdSet: { ids: readonly string[]; set: ReadonlySet<string> } | null = null;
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
  ): Pick<InfoFileView, "rows" | "rating" | "tags" | "comment"> {
    if (!item) {
      return { rows: null, rating: null, tags: [], comment: null };
    }
    return {
      rows: fileRows(item, lastPlayedFor(item.lastPlayedUtcMs), Date.now(), adjustment, exactTimes.value),
      rating: ratings.shown(item.id, item.rating),
      // The item's read isn't scoped to the profile, so the tags it hides are left out here.
      tags: orderTags(item.tags, tagCatalog.catalog.value, store.profileHidden.value),
      comment: item.metadata.comment
    };
  }

  const view = computed<InfoView>(() => {
    const playing = store.current.value;
    // Read so the heading follows the playing item's title, which changes in place.
    void playingTitle.changes.value;
    const blocked = currentNoLibraryText(store);
    const unavailable = blocked !== null || store.pairingRequired.value;
    // Why no file's info shows while the server can't give it.
    const unavailableReason = store.pairingRequired.value ? INFO_NOT_PAIRED_REASON : blocked !== null ? INFO_NO_LIBRARY_REASON : null;
    // Read so the view follows what the playback events said, which the tracker keeps outside signals.
    void lastPlayedChanged.value;
    let file: InfoView["file"] = null;
    if (playing) {
      const loaded = loadedItem.value;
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
    const target = selected.value;
    const chosen = target?.kind === "item" ? target.item : null;
    const selectedFile = chosen && {
      itemId: chosen.id,
      name: shownName(chosen.metadata.title, chosen.fileName),
      fileName: chosen.fileName,
      path: chosen.fullPath ?? "",
      // Its own latest play, and no adjustment, which is the playing file's.
      ...fileInfo(unavailable ? null : chosen, (utcMs) => utcMs, null),
      // Show info gave its info, so only the server's state hides it.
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
    if (target?.kind === "several") {
      const summary = unavailable ? null : selectedSummary.value;
      selectedSeveral = {
        count: summary?.count ?? target.itemIds.length,
        rows: summary && summaryRows(summary, Date.now(), exactTimes.value),
        comment: summary && summaryComment(summary),
        tags: summary ? orderTags(summary.details.tags, tagCatalog.catalog.value, store.profileHidden.value) : []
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
    const target = selected.peek();
    const chosen = target?.kind === "item" ? target.item : null;
    const several = target?.kind === "several" ? target.itemIds : null;
    const choice = selectedChoice;
    try {
      const [loadedStats, item, chosenItem, summary] = await Promise.all([
        // The library stats, whose totals count the active profile's sources, or every source for the default profile.
        api.getJson("/api/library/stats", { query: { profileId: store.activeProfileId.peek() ?? undefined } }),
        // An item that has left the library reads as null, so the library still loads: the playing file shows only its
        // name and path, and the selected file none.
        itemId ? readLibraryItem(api, itemId) : null,
        chosen ? readLibraryItem(api, chosen.id) : null,
        // The selection's figures together, which the server works out, since the selection can hold items this device
        // hasn't loaded.
        several ? api.postJson("/api/library/item-summary", { itemIds: [...several], details: true }) : null,
        // The tags show by name without the catalog, so a catalog that fails to load doesn't fail the tab.
        tagCatalog.ensureLoaded().catch(() => {})
      ]);
      batch(() => {
        stats.value = loadedStats;
        loadedItem.value = itemId ? { itemId, item } : null;
        // A file selected, or a profile switched, since the load started keeps its own. A file that has left the
        // library leaves Selected file.
        if (chosen && selected.peek() === target) {
          selected.value = chosenItem && { kind: "item", item: chosenItem };
        }
        // A selection chosen since the load started drops this summary, and waits for its own; one that has only
        // changed takes it until the next lands.
        if (summary?.details && selectedChoice === choice && selected.peek()?.kind === "several") {
          selectedSummary.value = { ...summary, details: summary.details };
        }
        failure.value = null;
      });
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
    showsSource(store.profileSourceIds.peek(), item.sourceId) ||
    item.itemId === store.current.peek()?.itemId ||
    item.itemId === selectedItem()?.id ||
    inSelection(item.itemId);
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
  store.on("profileSwitched", () => {
    choose(null);
    editor.cancel("current");
    editor.cancel("selected");
    request();
  });
  // While Selected file shows the selection, it follows its changes, loading its summary again while the tab shows, as
  // it can beside the Library, and once selection ends it keeps its items.
  selection.version.subscribe(() => {
    const target = selected.peek();
    if (target?.kind !== "several" || !target.live) {
      return;
    }
    if (selection.active.peek()) {
      const itemIds = selection.ids();
      selected.value = { ...target, itemIds };
      editor.follow(itemIds);
      request();
    } else {
      selected.value = { ...target, live: false };
    }
  });

  /** Makes `next` what Selected file shows, dropping the last selection's summary. */
  function choose(next: SelectedTarget | null): void {
    selectedChoice += 1;
    batch(() => {
      selected.value = next;
      selectedSummary.value = null;
    });
  }

  /** What Selected file shows for a menu's `target`: the item as the menu read it, or the selection, followed. */
  function targetOf(target: InfoTarget): SelectedTarget {
    return target.kind === "selection" ? { kind: "several", itemIds: selection.ids(), live: true } : { kind: "item", item: target.item };
  }

  /** What Selected file's editor edits while it shows `target`. */
  function editedOf(target: SelectedTarget): EditedItems {
    return target.kind === "item" ? itemEdit(target.item) : { kind: "several", itemIds: target.itemIds };
  }

  /**
   * Makes a menu's `next` what Selected file shows: the selection it already follows keeps its summary while it loads
   * again, and anything else is chosen anew.
   */
  function show(next: SelectedTarget): void {
    const target = selected.peek();
    if (next.kind === "several" && target?.kind === "several" && target.live) {
      selected.value = next;
    } else {
      choose(next);
    }
  }

  /** Whether the selection Selected file shows holds `itemId`. */
  function inSelection(itemId: string): boolean {
    const target = selected.peek();
    if (target?.kind !== "several") {
      return false;
    }
    if (selectedIdSet?.ids !== target.itemIds) {
      selectedIdSet = { ids: target.itemIds, set: new Set(target.itemIds) };
    }
    return selectedIdSet.set.has(itemId);
  }

  function selectedItem(): LibraryProjectionItem | null {
    const target = selected.peek();
    return target?.kind === "item" ? target.item : null;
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
    const target = selected.peek();
    return items.kind === "several" && target?.kind === "several" && target.live;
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
      const next = targetOf(target);
      const items = editedOf(next);
      if (!(await mayLeave("selected", items))) {
        return;
      }
      // An editor already on these items stays open, with what was typed.
      if (!editsSame("selected", items)) {
        editor.cancel("selected");
      }
      show(next);
      await scrollToSelected();
    },
    edit(section) {
      if (section === "current") {
        const playing = store.current.peek();
        const loaded = loadedItem.peek();
        if (playing && loaded?.itemId === playing.itemId && loaded.item) {
          editor.open("current", itemEdit(loaded.item));
        }
        return;
      }
      const target = selected.peek();
      if (target) {
        editor.open("selected", editedOf(target));
      }
    },
    async editSelected(target) {
      const next = targetOf(target);
      const items = editedOf(next);
      if (!(await mayLeave("selected", items))) {
        return;
      }
      // An editor already on these items keeps what was typed; it is checked against what Selected file showed.
      const same = editsSame("selected", items);
      show(next);
      if (!same) {
        editor.open("selected", items);
      }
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
    setRating(file, rating) {
      ratings.set({ itemId: file.itemId, name: file.name, shown: file.rating }, rating, { byKey: false });
    },
    toggleExactTimes() {
      exactTimes.value = !exactTimes.peek();
      device.write(EXACT_TIMES_KEY, exactTimes.peek());
    }
  };
}
