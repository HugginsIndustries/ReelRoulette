import { signal, type ReadonlySignal } from "@preact/signals";
import { ADMIN_PAGES, type Admin, type AdminPage } from "../admin/admin";
import { readLibraryItems } from "../library/libraryItemRead";
import type { LibraryProjectionItem } from "../library/libraryProjectionModel";
import { failureLine } from "../logging/relayLogLines";
import type { Player, PlayingPlace } from "../playback/player";
import type { AppApi } from "./appApi";
import type { AppStore } from "./appStore";
import { browserStorage, isRecord, type DeviceStorage } from "./deviceStore";
import { queuedFromLibrary, type QueuedItem } from "./playQueue";
import type { ServerConnection } from "./serverConnection";
import { readStoredJson, removeStored, writeStoredJson } from "./storedJson";

/** The `sessionStorage` entry that holds the page's place for a reload, as JSON. */
export const RELOAD_PLACE_KEY = "rr_reload";
/**
 * The `sessionStorage` entry that holds the queue for a reload, as JSON, apart from the place, so a queue too big to
 * store never costs the reload its place.
 */
export const RELOAD_QUEUE_KEY = "rr_queue";

/** What a reload picks up: the playing item at its place, and the admin section's page while it showed. */
export interface KeptPlace {
  playing: PlayingPlace | null;
  admin: AdminPage | null;
}

const NOTHING_KEPT: KeptPlace = { playing: null, admin: null };

/**
 * The queue a reload picks up: its entries' item ids, in order, the index of the entry that played, how many of its last
 * entries are picks, and the playlist it was loaded from or saved as, or null for none.
 */
export interface KeptQueue {
  itemIds: string[];
  index: number;
  picks: number;
  playlistId: string | null;
}

function isKeptQueue(value: unknown): value is KeptQueue {
  return (
    isRecord(value) &&
    Array.isArray(value.itemIds) &&
    value.itemIds.length > 0 &&
    value.itemIds.every((itemId) => typeof itemId === "string" && itemId !== "") &&
    typeof value.index === "number" &&
    Number.isInteger(value.index) &&
    value.index >= -1 &&
    value.index < value.itemIds.length &&
    typeof value.picks === "number" &&
    Number.isInteger(value.picks) &&
    value.picks >= 0 &&
    value.picks < value.itemIds.length - value.index &&
    (value.playlistId === null || (typeof value.playlistId === "string" && value.playlistId !== ""))
  );
}

/**
 * The kept queue's entries as the library still has them, each id's item at each of its places, the index of the entry
 * that played, or, once its item has gone, of the entry before it, so the entry that followed it plays next, and how
 * many of the picks are still there.
 */
export function restoredQueue(kept: KeptQueue, items: readonly LibraryProjectionItem[]): { items: QueuedItem[]; index: number; picks: number } {
  const byId = new Map(items.map((item) => [item.id, item]));
  const restored: QueuedItem[] = [];
  const pickStart = kept.itemIds.length - kept.picks;
  let index = -1;
  let picks = 0;
  kept.itemIds.forEach((itemId, at) => {
    const item = byId.get(itemId);
    if (item) {
      restored.push(queuedFromLibrary(item));
      picks += at >= pickStart ? 1 : 0;
    }
    if (at === kept.index) {
      index = restored.length - 1;
    }
  });
  return { items: restored, index, picks };
}

/**
 * The page's place across a reload, kept in the tab's `sessionStorage`, so a reload in the same browser tab or app
 * window picks up where the page was, while a new tab or a fresh start of the installed app, which has none, starts
 * empty. The page keeps its place as it goes (`pagehide`) and as its tab hides (`visibilitychange`), since a browser
 * may discard a hidden tab without `pagehide` and restore it later. On start it reads the place and the queue once,
 * dropping their entries, so a restore never reopens an older place, and reopens the admin section on the page it
 * showed. Once the server is ready, it restores the queue, leaving out entries whose items left the library or whose
 * source is off, and then reopens the item it was playing. A reload before either keeps them still.
 */
export interface ReloadPlace {
  /** Picks up the kept place and keeps the page's place as it goes, from the page's start. */
  start(): void;
  /**
   * A kept queue waits to be restored, from the page's start until it has been restored or come to nothing, so picking
   * ahead adds nothing to the queue first, which would keep the restore from applying.
   */
  readonly restoringQueue: ReadonlySignal<boolean>;
  stop(): void;
  /**
   * Keeps the page's place now, as the page does as it goes, for a reload the page makes itself, and settles the playing
   * video's place on the server, which every device resumes from.
   */
  keep(): void;
}

export interface ReloadPlaceOptions {
  player: Pick<Player, "place" | "reopen" | "settlePlace">;
  store: Pick<AppStore, "queue" | "queueIndex" | "queuePicks" | "restoreQueue" | "loadedPlaylistId">;
  api: Pick<AppApi, "postJson" | "relayLog">;
  /** Auto-Pause wants playback paused now, which a reopened item Auto-Pause held waits for. */
  autoPauseWants: () => boolean;
  admin: Pick<Admin, "open" | "page" | "show" | "showPage">;
  connection: Pick<ServerConnection, "on">;
  /** Defaults to the tab's `sessionStorage`, or none where the browser blocks it, which keeps nothing. */
  storage?: DeviceStorage | null;
  window?: Pick<Window, "addEventListener" | "removeEventListener" | "document">;
}

/** A kept playing place, or null for anything else. */
function readPlaying(value: unknown): PlayingPlace | null {
  if (!isRecord(value)) {
    return null;
  }
  const { itemId, position, playing, autoPaused, counted } = value;
  return typeof itemId === "string" &&
    itemId &&
    typeof position === "number" &&
    position >= 0 &&
    typeof playing === "boolean" &&
    typeof autoPaused === "boolean" &&
    typeof counted === "boolean"
    ? { itemId, position, playing, autoPaused, counted }
    : null;
}

export function createReloadPlace(options: ReloadPlaceOptions): ReloadPlace {
  const { player, store, api, admin, connection } = options;
  const storage = options.storage !== undefined ? options.storage : browserStorage("sessionStorage");
  const pageWindow = options.window ?? (typeof window === "undefined" ? undefined : window);
  /** The kept item this page started with, until it has reopened or come to nothing. */
  let pending: PlayingPlace | null = null;
  /** The kept queue this page started with, until it has been restored or come to nothing. */
  let pendingQueue: KeptQueue | null = null;
  const restoringQueue = signal(false);
  let started = false;
  /** The kept queue and item have been asked to come back, which happens once, the first time the server is ready. */
  let reopenAsked = false;

  /** Reads the kept place and drops it, so the place counts for one load. */
  function take(): KeptPlace {
    const value = readStoredJson(storage, RELOAD_PLACE_KEY, null, isRecord);
    removeStored(storage, RELOAD_PLACE_KEY);
    if (!value) {
      return NOTHING_KEPT;
    }
    return { playing: readPlaying(value.playing), admin: ADMIN_PAGES.find((page) => page === value.admin) ?? null };
  }

  /** Reads the kept queue and drops it, as `take` does the place. */
  function takeQueue(): KeptQueue | null {
    const value = readStoredJson<KeptQueue | null>(storage, RELOAD_QUEUE_KEY, null, isKeptQueue);
    removeStored(storage, RELOAD_QUEUE_KEY);
    return value;
  }

  /** The queue to keep: the store's, or the kept one still waiting to be restored. */
  function queueNow(): KeptQueue | null {
    const entries = store.queue.peek();
    if (entries.length === 0) {
      return pendingQueue;
    }
    return {
      itemIds: entries.map((entry) => entry.item.itemId),
      index: store.queueIndex.peek(),
      picks: store.queuePicks.peek(),
      playlistId: store.loadedPlaylistId.peek()
    };
  }

  function keep(): void {
    player.settlePlace();
    const place: KeptPlace = {
      playing: player.place() ?? pending,
      admin: admin.open.peek() ? admin.page.peek() : null
    };
    // A browser that refuses to store them starts the next load without them. The queue kept before goes first, so its
    // room is free for the place, and a queue too big to store leaves the place kept.
    removeStored(storage, RELOAD_QUEUE_KEY);
    writeStoredJson(storage, RELOAD_PLACE_KEY, place);
    const queue = queueNow();
    if (queue) {
      writeStoredJson(storage, RELOAD_QUEUE_KEY, queue);
    }
  }

  /**
   * Restores the kept queue while it is still empty and nothing plays, so a play the user started meanwhile stands. A
   * read that fails restores nothing and writes a `last.log` line.
   */
  async function restore(kept: KeptQueue): Promise<void> {
    let items: LibraryProjectionItem[];
    try {
      items = await readLibraryItems(api, kept.itemIds);
    } catch (error) {
      void api.relayLog("warn", failureLine("queue=restore-failed", error));
      return;
    }
    const restored = restoredQueue(kept, items);
    // The playlist comes back only with its queue, so a play the user started meanwhile keeps the heading on none.
    if (store.restoreQueue(restored.items, restored.index, restored.picks)) {
      store.loadedPlaylistId.value = kept.playlistId;
    }
  }

  function keepAsHidden(): void {
    if (pageWindow?.document.hidden) {
      keep();
    }
  }

  async function comeBack(place: PlayingPlace | null, queue: KeptQueue | null): Promise<void> {
    if (queue) {
      try {
        await restore(queue);
      } finally {
        pendingQueue = null;
        restoringQueue.value = false;
      }
    }
    if (place) {
      try {
        await player.reopen(place, options.autoPauseWants);
      } finally {
        if (pending === place) {
          pending = null;
        }
      }
    }
  }

  // The first time the server is ready, the page holds the profile's values or is loading them, which the reopen waits
  // for, and a play can be asked for. The queue comes back first, so the reopen plays its entry in its place.
  connection.on("serverReady", () => {
    const place = pending;
    const queue = pendingQueue;
    if (!started || (!place && !queue) || reopenAsked) {
      return;
    }
    reopenAsked = true;
    void comeBack(place, queue);
  });

  return {
    restoringQueue,

    start() {
      const kept = take();
      pending = kept.playing;
      pendingQueue = takeQueue();
      restoringQueue.value = pendingQueue !== null;
      started = true;
      pageWindow?.addEventListener("pagehide", keep);
      pageWindow?.document.addEventListener("visibilitychange", keepAsHidden);
      // Admin opens on its page, as opening it does, asking for the control token where the server needs one.
      if (kept.admin) {
        admin.showPage(kept.admin);
        void admin.show();
      }
    },

    stop() {
      started = false;
      pageWindow?.removeEventListener("pagehide", keep);
      pageWindow?.document.removeEventListener("visibilitychange", keepAsHidden);
    },

    keep
  };
}
