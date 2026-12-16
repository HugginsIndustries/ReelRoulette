import { effect } from "@preact/signals";
import { readLibraryItems } from "../library/libraryItemRead";
import { failureLine } from "../logging/relayLogLines";
import type { AppApi } from "../state/appApi";
import type { AppStore } from "../state/appStore";
import { picturesOf, type EntryPictures, type QueueEntry } from "../state/playQueue";
import type { ServerConnection } from "../state/serverConnection";

/**
 * Learns the pictures of each entry that joins the queue without a library read's, as a random pick's does, from
 * `POST /api/library/items`, so its row in the Queue tab shows them at their height. Each item's answer is kept for the
 * page: what the read gave of its pictures, or that the read left it out, gone from the library or its source off. A
 * kept answer goes to an entry of the item that joins later, as a repeat pick's, without a read. A TMDB fetch that saves
 * or removes a movie's poster (`itemPostersChanged`) drops its answer and reads its entries' pictures again, whatever
 * gave them, so its rows show the new poster, or its thumbnail once the poster is gone. One read at a time asks for every
 * item to read, and items whose entries join, or whose posters change, while it runs wait for the next. A read that fails
 * writes a `last.log` line, and its items are asked for again when the queue next changes. Returns the function that
 * stops it.
 */
export function followQueuePictures(options: {
  store: Pick<AppStore, "queue" | "takePictures">;
  api: Pick<AppApi, "postJson" | "relayLog">;
  connection: Pick<ServerConnection, "on">;
}): () => void {
  const { store, api, connection } = options;
  /** Each item's answer: its pictures, or null when the read left it out. */
  const answers = new Map<string, EntryPictures | null>();
  /** Items in the queue whose posters changed since their entries' pictures were read, to read again. */
  const stale = new Set<string>();
  let reading = false;
  let stopped = false;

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

  async function readQueued(): Promise<void> {
    reading = true;
    try {
      for (let itemIds = applyKept(toRead(store.queue.peek())); itemIds.length > 0; itemIds = applyKept(toRead(store.queue.peek()))) {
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
          void api.relayLog("warn", failureLine("queue=pictures-failed", error));
          return;
        }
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

  connection.on("itemPostersChanged", ({ itemIds }) => {
    if (stopped) {
      return;
    }
    const queued = new Set(store.queue.peek().map((entry) => entry.item.itemId));
    for (const itemId of itemIds) {
      answers.delete(itemId);
      if (queued.has(itemId)) {
        stale.add(itemId);
      }
    }
    if (!reading && toRead(store.queue.peek()).length > 0) {
      void readQueued();
    }
  });

  const dispose = effect(() => {
    const itemIds = toRead(store.queue.value);
    if (itemIds.length > 0 && !reading) {
      void readQueued();
    }
  });
  return () => {
    stopped = true;
    dispose();
  };
}
