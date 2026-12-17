import { describe, expect, it } from "vitest";
import { followQueuedItems } from "../queue/queuedItems";
import { createAppStore, type AppStore, type PlayingItem } from "../state/appStore";
import type { EntryPictures } from "../state/playQueue";
import { createDeviceStore } from "../state/deviceStore";
import { testItemResponse } from "./contractFixtures";
import { memoryStorage } from "./memoryStorage";
import { profileValues } from "./profileFixtures";

function pick(itemId: string): PlayingItem {
  return {
    id: `/media/${itemId}.mp4`,
    itemId,
    fileName: `${itemId}.mp4`,
    mediaType: "video",
    stream: null,
    isFavorite: false,
    isBlacklisted: false,
    rating: null,
    resumePosition: null
  };
}

/**
 * The store, following its queue's items from a server whose items read answers, once let go, the items `library` holds,
 * those in `favorites` favorites.
 */
function setup(library: readonly string[] = ["a", "b", "c", "d"]) {
  const store = createAppStore({
    identity: { clientId: "client-1", sessionId: "session-1", clientType: "web", deviceName: "Web Browser" },
    relay: () => {},
    now: () => 0,
    values: profileValues().values,
    device: createDeviceStore(memoryStorage())
  });
  const reads: string[][] = [];
  const relayed: string[] = [];
  let release: () => void = () => {};
  let failing = false;
  /** Each movie's poster version, as the server keeps it. */
  const posters = new Map<string, string>();
  const favorites = new Set<string>();
  const listeners = new Map<string, Array<(payload: unknown) => void>>();
  const api = {
    async postJson(_path: string, body: { itemIds: string[] }) {
      reads.push(body.itemIds);
      await new Promise<void>((resolve) => (release = resolve));
      if (failing) {
        throw new TypeError("Failed to fetch");
      }
      const items = body.itemIds
        .filter((id) => library.includes(id))
        .map((id) =>
          testItemResponse({
            id,
            hasThumbnail: true,
            thumbnailVersion: `v-${id}`,
            thumbnailWidth: 640,
            thumbnailHeight: 640,
            isFavorite: favorites.has(id),
            ...(posters.has(id) ? { posterVersion: posters.get(id), posterWidth: 342, posterHeight: 513 } : {})
          })
        );
      return { items };
    },
    async relayLog(_level: string, message: string) {
      relayed.push(message);
    }
  };
  const connection = {
    on(event: string, listener: (payload: unknown) => void) {
      listeners.set(event, [...(listeners.get(event) ?? []), listener]);
    }
  };
  const stop = followQueuedItems({
    store,
    api: api as unknown as Parameters<typeof followQueuedItems>[0]["api"],
    connection: connection as unknown as Parameters<typeof followQueuedItems>[0]["connection"]
  });
  /** The server sends `event` with `payload`. */
  function emit(event: string, payload: unknown): void {
    for (const listener of listeners.get(event) ?? []) {
      listener(payload);
    }
  }
  /** A TMDB fetch saving or removing the posters of `itemIds`, as the server publishes it. */
  function postersChanged(itemIds: string[]): void {
    emit("itemPostersChanged", { itemIds });
  }
  /** Lets the read in flight answer, and waits for its answer to land. */
  async function answer(): Promise<void> {
    release();
    for (let turn = 0; turn < 5; turn++) {
      await Promise.resolve();
    }
  }
  return { store, reads, relayed, answer, stop, posters, favorites, emit, postersChanged, fail: (fails: boolean) => (failing = fails) };
}

function pictures(store: AppStore): Array<EntryPictures & { itemId: string }> {
  return store.queue.peek().map(({ item, thumbnailVersion, hasThumbnail, thumbnailSize }) => ({ itemId: item.itemId, thumbnailVersion, hasThumbnail, thumbnailSize }));
}

const SQUARE = { thumbnailVersion: "v-a", hasThumbnail: true, thumbnailSize: { width: 640, height: 640 } };

describe("the queue's pictures", () => {
  it("are read for a random pick's entry, which knows none, and not for an entry whose library read gave them", async () => {
    const { store, reads, answer } = setup();
    store.addToQueue([{ item: pick("b"), thumbnailVersion: null, hasThumbnail: false }], "end");
    store.playItem(pick("a"), "end");
    expect(reads).toEqual([["a"]]);

    await answer();
    expect(pictures(store)).toEqual([
      { itemId: "b", thumbnailVersion: null, hasThumbnail: false, thumbnailSize: undefined },
      { itemId: "a", ...SQUARE }
    ]);
  });

  it("are read for the picks that join while a read runs together once it answers, each item once", async () => {
    const { store, reads, answer } = setup();
    store.playItem(pick("a"), "end");
    store.playItem(pick("b"), "end");
    store.playItem(pick("c"), "end");
    store.playItem(pick("b"), "end");
    expect(reads).toEqual([["a"]]);

    await answer();
    expect(reads).toEqual([["a"], ["b", "c"]]);
    await answer();
    expect(pictures(store).map((entry) => entry.thumbnailVersion)).toEqual(["v-a", "v-b", "v-c", "v-b"]);
  });

  it("are taken from the answer already read for a later entry of the same item, as a repeat pick's, without another read", async () => {
    const { store, reads, answer } = setup();
    store.playItem(pick("a"), "end");
    await answer();
    store.playItem(pick("b"), "end");
    await answer();
    store.playItem(pick("a"), "end");
    await answer();

    expect(reads).toEqual([["a"], ["b"]]);
    expect(pictures(store)).toEqual([
      { itemId: "a", ...SQUARE },
      { itemId: "b", ...SQUARE, thumbnailVersion: "v-b" },
      { itemId: "a", ...SQUARE }
    ]);
  });

  it("are not asked for again for an item the read left out, as it does one gone from the library", async () => {
    const { store, reads, answer } = setup(["a"]);
    store.playItem(pick("x"), "end");
    await answer();
    store.playItem(pick("a"), "end");
    store.playItem(pick("x"), "end");
    await answer();
    expect(reads).toEqual([["x"], ["a"]]);
  });

  it("are asked for again when the queue next changes after a read fails, which writes a log line", async () => {
    const { store, reads, relayed, answer, fail } = setup();
    fail(true);
    store.playItem(pick("a"), "end");
    await answer();
    expect(relayed).toHaveLength(1);
    expect(relayed[0]).toContain("queue=items-failed");

    fail(false);
    store.playItem(pick("b"), "end");
    await answer();
    expect(reads).toEqual([["a"], ["a", "b"]]);
    expect(pictures(store).map((entry) => entry.hasThumbnail)).toEqual([true, true]);
  });

  it("are read again for every entry of a movie whose poster a TMDB fetch saved or removed, whatever gave them, and for one that joins later", async () => {
    const { store, reads, answer, posters, postersChanged } = setup();
    posters.set("a", "p1");
    store.playItem(pick("c"), "end");
    await answer();
    store.playItem(pick("a"), "end");
    await answer();
    store.addToQueue([{ item: pick("b"), thumbnailVersion: "v-b", hasThumbnail: true, poster: { version: "p0", width: 342, height: 513 } }], "end");
    store.removeFromQueue([store.queue.peek()[0].key]);
    expect(reads).toEqual([["c"], ["a"]]);

    posters.set("a", "p2");
    postersChanged(["a", "b", "c"]);
    expect(reads).toEqual([["c"], ["a"], ["a", "b"]]);
    await answer();
    expect(store.queue.peek().map((entry) => [entry.item.itemId, entry.poster?.version ?? null])).toEqual([
      ["a", "p2"],
      ["b", null]
    ]);

    store.playItem(pick("c"), "end");
    expect(reads).toEqual([["c"], ["a"], ["a", "b"], ["c"]]);
  });
});

describe("the queue's items' states", () => {
  it("are read again for every queued item on a resync, one read at a time, each read giving their entries both their states and their pictures", async () => {
    const { store, reads, answer, emit, favorites } = setup();
    const old = { thumbnailVersion: "old", hasThumbnail: true, thumbnailSize: { width: 1920, height: 1080 } };
    store.addToQueue([{ item: pick("a"), ...old }, { item: pick("b"), ...old }, { item: pick("a"), ...old }], "end");
    expect(reads).toEqual([]);

    favorites.add("b");
    emit("resyncRequired", { reason: "gap" });
    emit("resyncRequired", { reason: "gap" });
    expect(reads).toEqual([["a", "b"]]);
    await answer();
    expect(reads).toEqual([["a", "b"], ["a", "b"]]);
    await answer();
    expect(store.queue.peek().map(({ item, thumbnailVersion, thumbnailSize }) => [item.itemId, item.isFavorite, thumbnailVersion, thumbnailSize])).toEqual([
      ["a", false, "v-a", { width: 640, height: 640 }],
      ["b", true, "v-b", { width: 640, height: 640 }],
      ["a", false, "v-a", { width: 640, height: 640 }]
    ]);
  });
});
