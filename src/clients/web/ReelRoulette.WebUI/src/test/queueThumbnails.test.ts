import { describe, expect, it } from "vitest";
import { followQueueThumbnails } from "../queue/queueThumbnails";
import { createAppStore, type AppStore, type PlayingItem } from "../state/appStore";
import type { EntryThumbnail } from "../state/playQueue";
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

/** The store, following its queue's thumbnails from a server whose items read answers, once let go, the items `library` holds. */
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
  const api = {
    async postJson(_path: string, body: { itemIds: string[] }) {
      reads.push(body.itemIds);
      await new Promise<void>((resolve) => (release = resolve));
      if (failing) {
        throw new TypeError("Failed to fetch");
      }
      const items = body.itemIds
        .filter((id) => library.includes(id))
        .map((id) => testItemResponse({ id, hasThumbnail: true, thumbnailVersion: `v-${id}`, thumbnailWidth: 640, thumbnailHeight: 640 }));
      return { items };
    },
    async relayLog(_level: string, message: string) {
      relayed.push(message);
    }
  };
  const stop = followQueueThumbnails({ store, api: api as unknown as Parameters<typeof followQueueThumbnails>[0]["api"] });
  /** Lets the read in flight answer, and waits for its answer to land. */
  async function answer(): Promise<void> {
    release();
    for (let turn = 0; turn < 5; turn++) {
      await Promise.resolve();
    }
  }
  return { store, reads, relayed, answer, stop, fail: (fails: boolean) => (failing = fails) };
}

function thumbnails(store: AppStore): Array<EntryThumbnail & { itemId: string }> {
  return store.queue.peek().map(({ item, thumbnailVersion, hasThumbnail, thumbnailSize }) => ({ itemId: item.itemId, thumbnailVersion, hasThumbnail, thumbnailSize }));
}

const SQUARE = { thumbnailVersion: "v-a", hasThumbnail: true, thumbnailSize: { width: 640, height: 640 } };

describe("the queue's thumbnails", () => {
  it("are read for a random pick's entry, which knows none, and not for an entry whose library read gave them", async () => {
    const { store, reads, answer } = setup();
    store.addToQueue([{ item: pick("b"), thumbnailVersion: null, hasThumbnail: false }]);
    store.playItem(pick("a"), "end");
    expect(reads).toEqual([["a"]]);

    await answer();
    expect(thumbnails(store)).toEqual([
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
    expect(thumbnails(store).map((entry) => entry.thumbnailVersion)).toEqual(["v-a", "v-b", "v-c", "v-b"]);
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
    expect(thumbnails(store)).toEqual([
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
    expect(relayed[0]).toContain("queue=thumbnails-failed");

    fail(false);
    store.playItem(pick("b"), "end");
    await answer();
    expect(reads).toEqual([["a"], ["a", "b"]]);
    expect(thumbnails(store).map((entry) => entry.hasThumbnail)).toEqual([true, true]);
  });
});
