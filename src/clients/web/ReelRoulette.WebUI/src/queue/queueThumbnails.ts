import { effect } from "@preact/signals";
import { readLibraryItems } from "../library/libraryItemRead";
import { failureLine } from "../logging/relayLogLines";
import type { AppApi } from "../state/appApi";
import type { AppStore } from "../state/appStore";
import { thumbnailOf, type EntryThumbnail, type QueueEntry } from "../state/playQueue";

/**
 * Learns the thumbnail of each entry that joins the queue without a library read's, as a random pick's does, from
 * `POST /api/library/items`, so its row in the Queue tab takes its picture's height. Each item's answer is kept for the
 * page: what the read gave of its thumbnail, or that the read left it out, gone from the library or its source off. A
 * kept answer goes to an entry of the item that joins later, as a repeat pick's, without a read. One read at a time
 * asks for every item without an answer, and items whose entries join while it runs wait for the next. A read that fails
 * writes a `last.log` line, and its items are asked for again when the queue next changes. Returns the function that
 * stops it.
 */
export function followQueueThumbnails(options: {
  store: Pick<AppStore, "queue" | "takeThumbnails">;
  api: Pick<AppApi, "postJson" | "relayLog">;
}): () => void {
  const { store, api } = options;
  /** Each item's answer: its thumbnail, or null when the read left it out. */
  const answers = new Map<string, EntryThumbnail | null>();
  let reading = false;

  /** The entries' items with no thumbnail a library read gave, once each. */
  function unknown(entries: readonly QueueEntry[]): string[] {
    return [...new Set(entries.filter((entry) => entry.hasThumbnail === undefined).map((entry) => entry.item.itemId))];
  }

  /** Gives the entries the answers kept for their items, and returns the items still to ask for. */
  function applyKept(itemIds: readonly string[]): string[] {
    const kept = new Map<string, EntryThumbnail>();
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
      store.takeThumbnails(kept);
    }
    return toAsk;
  }

  async function readUnknown(): Promise<void> {
    reading = true;
    try {
      for (let itemIds = applyKept(unknown(store.queue.peek())); itemIds.length > 0; itemIds = applyKept(unknown(store.queue.peek()))) {
        try {
          const items = await readLibraryItems(api, itemIds);
          for (const itemId of itemIds) {
            answers.set(itemId, null);
          }
          for (const item of items) {
            answers.set(item.id, thumbnailOf(item));
          }
        } catch (error) {
          void api.relayLog("warn", failureLine("queue=thumbnails-failed", error));
          return;
        }
      }
    } finally {
      reading = false;
    }
  }

  return effect(() => {
    const itemIds = unknown(store.queue.value);
    if (itemIds.length > 0 && !reading) {
      void readUnknown();
    }
  });
}
