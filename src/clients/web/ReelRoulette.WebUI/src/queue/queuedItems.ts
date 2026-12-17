import { effect } from "@preact/signals";
import { readLibraryItems } from "../library/libraryItemRead";
import { failureLine } from "../logging/relayLogLines";
import type { AppApi } from "../state/appApi";
import type { AppStore, QueuedItemState } from "../state/appStore";
import { picturesOf, type EntryPictures, type QueueEntry } from "../state/playQueue";
import type { ServerConnection } from "../state/serverConnection";

/**
 * Keeps what the queue's entries know of their items current, from `POST /api/library/items` and the item events the
 * server sends.
 * - Each entry that joins without a library read's pictures, as a random pick's does, has its item read, so its tile
 *   shows them at their shape. Each item's answer is kept for the page: what a read gave of its pictures, or that the
 *   read left it out, gone from the library or its source off. A kept answer goes to an entry of the item that joins
 *   later, as a repeat pick's, without a read.
 * - A TMDB fetch that saves or removes a movie's poster (`itemPostersChanged`) drops its answer and reads its entries'
 *   item again, whatever gave their pictures, so their tiles show the new poster, or the thumbnail once it's gone.
 * - Every entry of an item follows `itemStateChanged`, `bulkItemStateChanged`, which always lists the items it changed,
 *   `resumePositionChanged`, and `resumePositionsCleared`, for its favorite, blacklist, and saved place.
 * - A `resyncRequired`, sent once the server can't replay what was missed, reads every queued item again.
 * - Each read gives the entries of its items both their states and their pictures. One read at a time asks for every
 *   item due, and items that come due while it runs, by joining, a poster changing, or a resync, wait for the next.
 * - A read that fails writes a `last.log` line, and the items still without pictures are asked for again when the queue
 *   next changes.
 * - A pick ahead asks for its item's pictures before it joins, as `picturesFor` says, so its tile takes its shape as it
 *   shows.
 */
export interface QueuedItems {
  /**
   * The pictures of the item `itemId`, for an entry about to join: those an entry of the item in the queue holds, or the
   * answer kept for it, or else what a read of it gives, which is kept. Null when the read left it out, and undefined
   * when the read failed, which writes a `last.log` line, so the entry joins without them and is read again as it joins.
   */
  picturesFor(itemId: string): Promise<EntryPictures | null | undefined>;
  stop(): void;
}

export function followQueuedItems(options: {
  store: Pick<AppStore, "queue" | "takePictures" | "takeItemStates">;
  api: Pick<AppApi, "postJson" | "relayLog">;
  connection: Pick<ServerConnection, "on">;
}): QueuedItems {
  const { store, api, connection } = options;
  /** Each item's answer: its pictures, or null when the read left it out. */
  const answers = new Map<string, EntryPictures | null>();
  /** Items in the queue whose posters changed since their entries' pictures were read, to read again. */
  const stale = new Set<string>();
  /** Whether a resync asked for every queued item since the last read began. */
  let resync = false;
  let reading = false;
  let stopped = false;

  function takeStates(states: Iterable<readonly [string, QueuedItemState]>): void {
    if (!stopped) {
      store.takeItemStates(new Map(states));
    }
  }

  /** The entries' items with no pictures a library read gave, or whose posters changed since, once each. */
  function toRead(entries: readonly QueueEntry[]): string[] {
    const itemIds = entries.filter((entry) => entry.hasThumbnail === undefined || stale.has(entry.item.itemId)).map((entry) => entry.item.itemId);
    return [...new Set(itemIds)];
  }

  /** Gives the entries the answers kept for their items, and returns the items still to ask for. */
  function applyKept(itemIds: readonly string[]): string[] {
    const kept = new Map<string, EntryPictures>();
    const toAsk: string[] = [];
    for (const itemId of itemIds) {
      const answer = answers.get(itemId);
      if (answer) {
        kept.set(itemId, answer);
      } else if (answer === undefined) {
        toAsk.push(itemId);
      }
    }
    if (kept.size > 0) {
      store.takePictures(kept);
    }
    return toAsk;
  }

  /** The items the next read asks for: every queued item's after a resync, and otherwise those due that no kept answer covers. */
  function nextRead(): string[] {
    const entries = store.queue.peek();
    if (resync) {
      resync = false;
      return [...new Set(entries.map((entry) => entry.item.itemId))];
    }
    return applyKept(toRead(entries));
  }

  async function readQueued(): Promise<void> {
    reading = true;
    try {
      for (let itemIds = nextRead(); itemIds.length > 0 && !stopped; itemIds = nextRead()) {
        const wereStale = itemIds.filter((itemId) => stale.has(itemId));
        for (const itemId of wereStale) {
          stale.delete(itemId);
        }
        let items;
        try {
          items = await readLibraryItems(api, itemIds);
        } catch (error) {
          for (const itemId of wereStale) {
            stale.add(itemId);
          }
          void api.relayLog("warn", failureLine("queue=items-failed", error));
          return;
        }
        if (stopped) {
          return;
        }
        takeStates(items.map((item) => [item.id, { isFavorite: item.isFavorite, isBlacklisted: item.isBlacklisted, resumePosition: item.resumePosition }] as const));
        const read = new Map(items.map((item) => [item.id, picturesOf(item)]));
        const taken = new Map<string, EntryPictures>();
        for (const itemId of itemIds) {
          // An item whose poster changed again while the read ran keeps no answer, so the next read asks for it.
          if (stale.has(itemId)) {
            continue;
          }
          const pictures = read.get(itemId) ?? null;
          answers.set(itemId, pictures);
          if (pictures) {
            taken.set(itemId, pictures);
          }
        }
        store.takePictures(taken);
      }
    } finally {
      reading = false;
    }
  }

  /** Starts a read unless one runs, which reads what's due once it answers. */
  function read(): void {
    if (!reading && !stopped) {
      void readQueued();
    }
  }

  connection.on("itemStateChanged", ({ itemId, isFavorite, isBlacklisted }) => takeStates([[itemId, { isFavorite, isBlacklisted }]]));
  connection.on("bulkItemStateChanged", ({ items }) => takeStates(items.map(({ itemId, isFavorite, isBlacklisted }) => [itemId, { isFavorite, isBlacklisted }] as const)));
  connection.on("resumePositionChanged", ({ itemId, position }) => takeStates([[itemId, { resumePosition: position }]]));
  connection.on("resumePositionsCleared", ({ itemIds }) => takeStates(itemIds.map((itemId) => [itemId, { resumePosition: null }] as const)));
  connection.on("resyncRequired", () => {
    resync = true;
    read();
  });
  connection.on("itemPostersChanged", ({ itemIds }) => {
    const queued = new Set(store.queue.peek().map((entry) => entry.item.itemId));
    for (const itemId of itemIds) {
      answers.delete(itemId);
      if (queued.has(itemId)) {
        stale.add(itemId);
      }
    }
    read();
  });

  const dispose = effect(() => {
    if (toRead(store.queue.value).length > 0) {
      read();
    }
  });
  return {
    async picturesFor(itemId) {
      const held = store.queue.peek().find((entry) => entry.item.itemId === itemId && entry.hasThumbnail !== undefined && !stale.has(itemId));
      if (held) {
        return picturesHeld(held);
      }
      const kept = answers.get(itemId);
      if (kept !== undefined) {
        return kept;
      }
      let items;
      try {
        items = await readLibraryItems(api, [itemId]);
      } catch (error) {
        void api.relayLog("warn", failureLine("queue=items-failed", error));
        return undefined;
      }
      const item = items.find((candidate) => candidate.id === itemId);
      const pictures = item ? picturesOf(item) : null;
      if (!stopped) {
        answers.set(itemId, pictures);
        if (item) {
          takeStates([[itemId, { isFavorite: item.isFavorite, isBlacklisted: item.isBlacklisted, resumePosition: item.resumePosition }]]);
        }
      }
      return pictures;
    },

    stop() {
      stopped = true;
      dispose();
    }
  };
}

/** What an entry holds of its item's pictures. */
function picturesHeld(entry: QueueEntry): EntryPictures {
  return {
    thumbnailVersion: entry.thumbnailVersion,
    ...(entry.hasThumbnail === undefined ? {} : { hasThumbnail: entry.hasThumbnail }),
    ...(entry.thumbnailSize ? { thumbnailSize: entry.thumbnailSize } : {}),
    ...(entry.poster === undefined ? {} : { poster: entry.poster })
  };
}
