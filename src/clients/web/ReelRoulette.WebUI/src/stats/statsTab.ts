import { batch, computed, signal, type ReadonlySignal } from "@preact/signals";
import { HttpStatusError, requestFailure, UnauthorizedError } from "../api/serverRequest";
import { parseLibraryItem, type LibraryProjectionItem } from "../library/libraryProjectionModel";
import type { LoudnessNormalization } from "../playback/loudnessNormalization";
import { playingFileName } from "../playback/nowPlaying";
import { showsSource } from "../profiles/profileModel";
import type { ItemRatings } from "../rating/itemRatings";
import type { AppApi } from "../state/appApi";
import type { AppStore } from "../state/appStore";
import { isBoolean, type DeviceStore } from "../state/deviceStore";
import { heldBackText } from "../state/lastingStates";
import type { ServerConnection } from "../state/serverConnection";
import type { TagCatalog } from "../tags/tagCatalog";
import { createCoalescedRefresh } from "./coalescedRefresh";
import { createLastPlayedBeforePlay } from "./lastPlayed";
import { adjustmentText, fileRows, libraryCards, orderTags, type LibraryStats, type StatsLibraryView, type StatsView } from "./statsModel";

/**
 * The panel's Stats tab: the playing file's stats and the library's. It loads only while it shows: showing it loads
 * once, and while it shows, a new playing item and the server's events load again, a burst of them once. A failed load
 * keeps what the tab showed; with nothing loaded yet, the Library section says why. Nothing loads while the server
 * fails the compatibility check, runs without a library, or asks for pairing, nor once the connection stops, as when
 * the page closes, not even a load that was waiting. Under the file's name and path, its rating shows and is set once
 * its stats load. Show exact times, which this device remembers, shows the file's times themselves in place of how long
 * ago they were.
 */
export interface StatsTab {
  readonly view: ReadonlySignal<StatsView>;
  /** Show exact times is on, off until this device turns it on. */
  readonly exactTimes: ReadonlySignal<boolean>;
  /** The tab shows: it loads. */
  open(): void;
  /** The tab hides: nothing loads until it shows again. */
  close(): void;
  /** Sets the rating of the file the tab shows, or clears it with null. */
  setRating(rating: number | null): void;
  /** Turns Show exact times on or off, which this device remembers. */
  toggleExactTimes(): void;
}

export interface StatsTabOptions {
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
  /** Where this device remembers Show exact times. */
  device: DeviceStore;
}

const EXACT_TIMES_KEY = "stats.exactTimes";

/** The library stats, whose totals count the profile with `profileId`'s sources, or every source without one. */
function statsPath(profileId: string | null): string {
  return profileId === null ? "/api/library/stats" : `/api/library/stats?profileId=${encodeURIComponent(profileId)}`;
}

interface LoadedItem {
  itemId: string;
  item: LibraryProjectionItem | null;
}

export function createStatsTab(options: StatsTabOptions): StatsTab {
  const { store, api, connection, tagCatalog, normalization, enhanced, ratings, device } = options;
  const isOpen = signal(false);
  const stats = signal<LibraryStats | null>(null);
  const loadedItem = signal<LoadedItem | null>(null);
  /** Why the last load failed, while the library has never loaded. */
  const failure = signal<string | null>(null);
  const exactTimes = signal(device.read(EXACT_TIMES_KEY, false, isBoolean));
  const lastPlayed = createLastPlayedBeforePlay();
  /** Changes with what the playback events said about the time before this play. */
  const lastPlayedChanged = signal(0);
  /** The connection has stopped, as when the page closes, so nothing loads. */
  let stopped = false;

  const view = computed<StatsView>(() => {
    const playing = store.current.value;
    const blocked = heldBackText(store);
    const unavailable = blocked !== null || store.pairingRequired.value;
    // Read so the view follows what the playback events said, which the tracker keeps outside signals.
    void lastPlayedChanged.value;
    let file: StatsView["file"] = null;
    if (playing) {
      const loaded = loadedItem.value;
      const item = !unavailable && loaded?.itemId === playing.itemId ? loaded.item : null;
      file = {
        itemId: playing.itemId,
        name: playingFileName(playing),
        path: playing.id,
        rows: item
          ? fileRows(
              item,
              lastPlayed.shownFor(item.lastPlayedUtcMs),
              Date.now(),
              adjustmentText(normalization.adjustment.value, enhanced.value),
              exactTimes.value
            )
          : null,
        rating: item ? ratings.shown(playing.itemId, item.rating) : null,
        // The item's read isn't scoped to the profile, so the tags it hides are left out here.
        tags: item ? orderTags(item.tags, tagCatalog.catalog.value, store.profileHidden.value) : []
      };
    }
    let library: StatsLibraryView = { kind: "none" };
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
    return { file, library };
  });

  /**
   * The playing item's read, or null once the item has left the catalog, as a refresh drops a file gone from disk and
   * a duplicate's delete its file, so the file shows only its name and path and the library still loads.
   */
  async function readItem(itemId: string): Promise<unknown> {
    try {
      return await api.postJson("/api/library/item", { id: itemId });
    } catch (error) {
      if (error instanceof HttpStatusError && error.status === 404) {
        return null;
      }
      throw error;
    }
  }

  async function load(): Promise<void> {
    if (stopped || !isOpen.peek() || store.heldBack.peek() || store.pairingRequired.peek()) {
      return;
    }
    const itemId = store.current.peek()?.itemId || null;
    try {
      const [loadedStats, rawItem] = await Promise.all([
        api.getJson(statsPath(store.activeProfileId.peek())) as Promise<LibraryStats>,
        itemId ? readItem(itemId) : Promise.resolve(null),
        // The tags show by name without the catalog, so a catalog that fails to load doesn't fail the tab.
        tagCatalog.ensureLoaded().catch(() => {})
      ]);
      batch(() => {
        stats.value = loadedStats;
        loadedItem.value = itemId ? { itemId, item: parseLibraryItem(rawItem) } : null;
        failure.value = null;
      });
    } catch (error) {
      // A 401's pairing prompt is the only thing to act on.
      if (error instanceof UnauthorizedError) {
        return;
      }
      const { text, logText } = requestFailure("Stats load failed", error);
      failure.value = text;
      store.relayStatus(logText);
    }
  }

  // A request while the tab is hidden comes to nothing, since a load checks that the tab shows.
  const refresh = createCoalescedRefresh(load);
  function request(): void {
    void refresh.request();
  }

  store.current.subscribe((playing) => {
    lastPlayed.started(playing?.itemId);
    lastPlayedChanged.value += 1;
    request();
  });
  connection.on("playbackRecorded", (payload) => {
    const previous = payload && typeof payload === "object" && "previousLastPlayedUtc" in payload ? payload.previousLastPlayedUtc : undefined;
    lastPlayed.recorded(payload?.itemId, previous);
    lastPlayedChanged.value += 1;
    request();
  });
  // An item in a source the active profile hides changes neither its totals nor, unless it plays, the current file.
  const affects = (item: { itemId?: string | null; sourceId?: string | null } | null | undefined) =>
    !!item && (showsSource(store.profileSourceIds.peek(), item.sourceId) || item.itemId === store.current.peek()?.itemId);
  const requestFor = (payload: { itemId?: string | null; sourceId?: string | null } | null | undefined) => {
    if (affects(payload)) request();
  };
  const requestForAny = (payload: { items?: readonly { itemId?: string | null; sourceId?: string | null }[] } | null | undefined) => {
    if ((payload?.items ?? []).some(affects)) request();
  };
  connection.on("itemStateChanged", requestFor);
  connection.on("bulkItemStateChanged", requestForAny);
  connection.on("itemRatingChanged", requestFor);
  connection.on("bulkItemRatingChanged", requestForAny);
  connection.on("itemsRemoved", request);
  // The library totals count only enabled sources, and of those only the active profile's, so a change to what the
  // profile shows loads them again; the file's tags follow what it hides without a load.
  connection.on("sourceStateChanged", request);
  store.on("profileSwitched", request);
  store.on("profileViewChanged", request);
  connection.on("itemTagsChanged", request);
  connection.on("tagCatalogChanged", request);
  connection.on("refreshCompleted", request);
  connection.on("resyncRequired", request);
  connection.on("serverReady", request);
  // A load already waiting comes to nothing, since a load checks that the connection hasn't stopped.
  connection.on("stopped", () => {
    stopped = true;
  });
  store.pairingRequired.subscribe((required) => {
    if (!required) {
      request();
    }
  });

  return {
    view,
    exactTimes,
    open() {
      isOpen.value = true;
      request();
    },
    close() {
      isOpen.value = false;
    },
    setRating(rating) {
      const file = view.peek().file;
      if (file?.rows) {
        ratings.set({ itemId: file.itemId, fileName: file.name, shown: file.rating }, rating, { byKey: false });
      }
    },
    toggleExactTimes() {
      exactTimes.value = !exactTimes.peek();
      device.write(EXACT_TIMES_KEY, exactTimes.peek());
    }
  };
}
