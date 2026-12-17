import { signal } from "@preact/signals";
import { describe, expect, it, vi } from "vitest";
import { projectionItemOf } from "../library/libraryProjectionModel";
import type { PlayingPlace } from "../playback/player";
import { createAppStore, type AppStore, type PlayingItem } from "../state/appStore";
import { createDeviceStore, type DeviceStorage } from "../state/deviceStore";
import { createReloadPlace, RELOAD_PLACE_KEY, RELOAD_QUEUE_KEY, restoredQueue, type ReloadPlaceOptions } from "../state/reloadPlace";
import { testItemResponse } from "./contractFixtures";
import { memoryStorage } from "./memoryStorage";
import { profileValues } from "./profileFixtures";

const PLACE: PlayingPlace = { itemId: "b", position: 12, playing: true, autoPaused: false, counted: false };

function libraryItem(id: string) {
  return testItemResponse({ id, thumbnailVersion: `v-${id}` });
}

function playingItem(itemId: string): PlayingItem {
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

function queuedIds(store: AppStore): string[] {
  return store.queue.peek().map((entry) => entry.item.itemId);
}

/** Storage that refuses a write that would take it past `limit` characters, as a browser past its quota does. */
function limitedStorage(limit: number): DeviceStorage & { values: Map<string, string> } {
  const storage = memoryStorage();
  const size = (except: string) => [...storage.values].filter(([key]) => key !== except).reduce((sum, [key, value]) => sum + key.length + value.length, 0);
  return {
    values: storage.values,
    getItem: storage.getItem,
    removeItem: storage.removeItem,
    setItem(key, value) {
      if (size(key) + key.length + value.length > limit) {
        throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
      }
      storage.setItem(key, value);
    }
  };
}

/**
 * A reload place on a page whose store, player, and server are stand-ins: the library holds `libraryIds`, and the player
 * notes each reopen with the queue as it was then.
 */
function setup({ storage = memoryStorage() as DeviceStorage, libraryIds = ["a", "b", "c"], readFails = false, readHeld = null as Promise<void> | null } = {}) {
  const store = createAppStore({
    identity: { clientId: "client-1", sessionId: "session-1", clientType: "web", deviceName: "Web Browser" },
    relay: () => {},
    now: () => 0,
    values: profileValues().values,
    device: createDeviceStore(memoryStorage())
  });
  const steps: string[] = [];
  const relayed: string[] = [];
  const reads: string[][] = [];
  const serverReady: Array<() => void> = [];
  let place: PlayingPlace | null = null;
  const player = {
    place: () => place,
    settlePlace: () => {},
    reopen: vi.fn(async (kept: PlayingPlace) => {
      steps.push(`reopen ${kept.itemId} at ${store.queueIndex.peek()} of ${queuedIds(store).join(",")}`);
    })
  };
  const api = {
    async postJson(_path: string, body: { itemIds: string[] }) {
      reads.push(body.itemIds);
      steps.push("read");
      await readHeld;
      if (readFails) {
        throw new TypeError("Failed to fetch");
      }
      return { items: [...new Set(body.itemIds)].filter((id) => libraryIds.includes(id)).map(libraryItem) };
    },
    async relayLog(_level: string, message: string) {
      relayed.push(message);
    }
  };
  const pageWindow = {
    addEventListener: () => {},
    removeEventListener: () => {},
    document: { hidden: false, addEventListener: () => {}, removeEventListener: () => {} }
  };
  const reloadPlace = createReloadPlace({
    player,
    store,
    api: api as unknown as ReloadPlaceOptions["api"],
    admin: { open: signal(false), page: signal("admin"), show: async () => {}, showPage: () => {} } as unknown as ReloadPlaceOptions["admin"],
    connection: { on: (event: string, listener: () => void) => event === "serverReady" && serverReady.push(listener) } as unknown as ReloadPlaceOptions["connection"],
    autoPauseWants: () => false,
    storage,
    window: pageWindow as unknown as ReloadPlaceOptions["window"]
  });
  return {
    store,
    player,
    reloadPlace,
    steps,
    relayed,
    reads,
    setPlace: (kept: PlayingPlace | null) => (place = kept),
    async serverReady() {
      serverReady.forEach((listener) => listener());
      await vi.waitFor(() => expect(steps.length).toBeGreaterThan(0));
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  };
}

function kept(storage: DeviceStorage, key: string): unknown {
  const raw = storage.getItem(key);
  return raw === null ? null : JSON.parse(raw);
}

describe("the queue across a reload", () => {
  it("restores the kept queue in order, an item queued twice in each place and items that left the library left out, before the reopen plays its entry in place", async () => {
    const storage = memoryStorage({
      [RELOAD_PLACE_KEY]: JSON.stringify({ playing: PLACE, admin: null }),
      [RELOAD_QUEUE_KEY]: JSON.stringify({ itemIds: ["a", "gone", "b", "a", "c"], index: 2, picks: 0, playlistId: null })
    });
    const page = setup({ storage });
    page.reloadPlace.start();
    expect([storage.getItem(RELOAD_PLACE_KEY), storage.getItem(RELOAD_QUEUE_KEY)]).toEqual([null, null]);

    await page.serverReady();

    expect(page.reads).toEqual([["a", "gone", "b", "a", "c"]]);
    expect(page.steps).toEqual(["read", "reopen b at 1 of a,b,a,c"]);
    expect(page.store.queue.peek().map((entry) => entry.thumbnailVersion)).toEqual(["v-a", "v-b", "v-a", "v-c"]);
    expect(page.store.current.peek()).toBeNull();
  });

  it("restores a queue kept while nothing played, with nothing playing", async () => {
    const storage = memoryStorage({
      [RELOAD_PLACE_KEY]: JSON.stringify({ playing: null, admin: null }),
      [RELOAD_QUEUE_KEY]: JSON.stringify({ itemIds: ["a", "b", "c"], index: 1, picks: 0, playlistId: null })
    });
    const page = setup({ storage });
    page.reloadPlace.start();

    await page.serverReady();

    expect([queuedIds(page.store), page.store.queueIndex.peek(), page.store.current.peek()]).toEqual([["a", "b", "c"], 1, null]);
    expect(page.player.reopen).not.toHaveBeenCalled();
  });

  it("restores nothing when the read fails, writing a log line, and still reopens the playing item", async () => {
    const storage = memoryStorage({
      [RELOAD_PLACE_KEY]: JSON.stringify({ playing: PLACE, admin: null }),
      [RELOAD_QUEUE_KEY]: JSON.stringify({ itemIds: ["a", "b"], index: 1, picks: 0, playlistId: null })
    });
    const page = setup({ storage, readFails: true });
    page.reloadPlace.start();
    expect(page.reloadPlace.restoringQueue.peek()).toBe(true);

    await page.serverReady();

    expect(page.steps).toEqual(["read", "reopen b at -1 of "]);
    expect(page.relayed).toEqual(["queue=restore-failed error=TypeError"]);
    expect(page.reloadPlace.restoringQueue.peek()).toBe(false);
  });

  it("says a kept queue waits to be restored from the page's start until it has come back, and nothing waits without one", async () => {
    const storage = memoryStorage({
      [RELOAD_PLACE_KEY]: JSON.stringify({ playing: null, admin: null }),
      [RELOAD_QUEUE_KEY]: JSON.stringify({ itemIds: ["a"], index: 0, picks: 0, playlistId: null })
    });
    const page = setup({ storage });
    expect(page.reloadPlace.restoringQueue.peek()).toBe(false);
    page.reloadPlace.start();
    expect(page.reloadPlace.restoringQueue.peek()).toBe(true);
    await page.serverReady();
    expect([queuedIds(page.store), page.reloadPlace.restoringQueue.peek()]).toEqual([["a"], false]);

    const fresh = setup({ storage: memoryStorage() });
    fresh.reloadPlace.start();
    expect(fresh.reloadPlace.restoringQueue.peek()).toBe(false);
  });

  it("drops the kept queue when the user plays something while its items are read, so their play and queue stand", async () => {
    const storage = memoryStorage({
      [RELOAD_PLACE_KEY]: JSON.stringify({ playing: null, admin: null }),
      [RELOAD_QUEUE_KEY]: JSON.stringify({ itemIds: ["a", "b", "c"], index: 1, picks: 0, playlistId: null })
    });
    let release = () => {};
    const page = setup({ storage, readHeld: new Promise<void>((resolve) => (release = resolve)) });
    page.reloadPlace.start();

    await page.serverReady();
    page.store.playItem(playingItem("z"), "end");
    release();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect([queuedIds(page.store), page.store.queueIndex.peek(), page.store.current.peek()?.itemId]).toEqual([["z"], 0, "z"]);
  });

  it("keeps the queue's item ids and the playing entry's index apart from the place", () => {
    const storage = memoryStorage();
    const page = setup({ storage });
    page.reloadPlace.start();
    page.store.playItem(playingItem("a"), "end");
    page.store.playItem(playingItem("b"), "end");
    page.store.addToQueue([{ item: playingItem("a"), thumbnailVersion: null }], "end");
    page.store.stepQueue(-1);
    page.setPlace({ ...PLACE, itemId: "a" });

    page.reloadPlace.keep();

    expect(kept(storage, RELOAD_PLACE_KEY)).toEqual({ playing: { ...PLACE, itemId: "a" }, admin: null });
    expect(kept(storage, RELOAD_QUEUE_KEY)).toEqual({ itemIds: ["a", "b", "a"], index: 0, picks: 0, playlistId: null });
  });

  it("keeps how many of the queue's last entries are picks, and brings them back as picks, those that left the library not counted", async () => {
    const storage = memoryStorage();
    const page = setup({ storage });
    page.reloadPlace.start();
    page.store.playItem(playingItem("a"), "end");
    page.store.addPicks(["b", "gone", "c"].map((itemId) => ({ item: playingItem(itemId), thumbnailVersion: null })));
    page.reloadPlace.keep();
    expect(kept(storage, RELOAD_QUEUE_KEY)).toEqual({ itemIds: ["a", "b", "gone", "c"], index: 0, picks: 3, playlistId: null });

    const reloaded = setup({ storage });
    reloaded.reloadPlace.start();
    await reloaded.serverReady();

    expect([queuedIds(reloaded.store), reloaded.store.queueIndex.peek(), reloaded.store.queuePicks.peek()]).toEqual([["a", "b", "c"], 0, 2]);
  });

  it("keeps the place when the queue is too big to store, dropping the smaller queue kept before", () => {
    const storage = limitedStorage(1_000);
    const page = setup({ storage });
    page.reloadPlace.start();
    page.store.playItem(playingItem("a"), "end");
    page.setPlace({ ...PLACE, itemId: "a" });
    page.reloadPlace.keep();
    expect(kept(storage, RELOAD_QUEUE_KEY)).toEqual({ itemIds: ["a"], index: 0, picks: 0, playlistId: null });

    page.store.addToQueue(Array.from({ length: 100 }, (_, at) => ({ item: playingItem(`item-${at}`), thumbnailVersion: null })), "end");
    page.reloadPlace.keep();

    expect(kept(storage, RELOAD_PLACE_KEY)).toEqual({ playing: { ...PLACE, itemId: "a" }, admin: null });
    expect(storage.getItem(RELOAD_QUEUE_KEY)).toBeNull();
  });

  it("keeps the loaded playlist beside the queue, and gives it back with the queue", async () => {
    const storage = memoryStorage();
    const page = setup({ storage });
    page.reloadPlace.start();
    page.store.playItem(playingItem("a"), "end");
    page.store.loadedPlaylistId.value = "road";
    page.reloadPlace.keep();
    expect(kept(storage, RELOAD_QUEUE_KEY)).toEqual({ itemIds: ["a"], index: 0, picks: 0, playlistId: "road" });

    const reloaded = setup({ storage });
    reloaded.reloadPlace.start();
    await reloaded.serverReady();
    expect([queuedIds(reloaded.store), reloaded.store.loadedPlaylistId.peek()]).toEqual([["a"], "road"]);
  });

  it("gives the loaded playlist back only with its queue, so a play the user started meanwhile keeps the heading on none", async () => {
    const storage = memoryStorage({
      [RELOAD_PLACE_KEY]: JSON.stringify({ playing: null, admin: null }),
      [RELOAD_QUEUE_KEY]: JSON.stringify({ itemIds: ["a", "b"], index: 0, picks: 0, playlistId: "road" })
    });
    let release = () => {};
    const page = setup({ storage, readHeld: new Promise<void>((resolve) => (release = resolve)) });
    page.reloadPlace.start();

    await page.serverReady();
    page.store.playItem(playingItem("z"), "end");
    release();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect([queuedIds(page.store), page.store.loadedPlaylistId.peek()]).toEqual([["z"], null]);
  });

  it("keeps a kept queue still waiting to be restored, for a reload before the server is ready", () => {
    const queue = { itemIds: ["a", "b"], index: 0, picks: 0, playlistId: null };
    const storage = memoryStorage({ [RELOAD_QUEUE_KEY]: JSON.stringify(queue) });
    const page = setup({ storage });
    page.reloadPlace.start();

    page.reloadPlace.keep();

    expect(kept(storage, RELOAD_QUEUE_KEY)).toEqual(queue);
  });
});

describe("restoredQueue", () => {
  const items = (...ids: string[]) => ids.map((id) => projectionItemOf(libraryItem(id)));
  const restore = (itemIds: string[], index: number, found: string[]) => {
    const restored = restoredQueue({ itemIds, index, picks: 0, playlistId: null }, items(...found));
    return [restored.items.map((queued) => queued.item.itemId), restored.index];
  };

  it("counts the picks still there, the first of them taking the place of a pick before it that left", () => {
    const picks = (itemIds: string[], index: number, kept: number, found: string[]) => restoredQueue({ itemIds, index, picks: kept, playlistId: null }, items(...found)).picks;
    expect([picks(["a", "p", "q", "r"], 0, 3, ["a", "p", "r"]), picks(["a", "b", "p"], 0, 1, ["a", "p"]), picks(["a", "b", "p"], 0, 1, ["a", "b"])]).toEqual([2, 1, 0]);
  });

  it("marks the entry that played in its new place, or once its item left the library, the entry before it", () => {
    expect(restore(["a", "b", "c", "d"], 2, ["a", "c", "d"])).toEqual([["a", "c", "d"], 1]);
    expect(restore(["a", "b", "c", "d"], 1, ["a", "c", "d"])).toEqual([["a", "c", "d"], 0]);
    expect(restore(["a", "b", "c"], 0, ["b", "c"])).toEqual([["b", "c"], -1]);
    expect(restore(["a", "b"], -1, ["a", "b"])).toEqual([["a", "b"], -1]);
    expect(restore(["a", "b"], 1, [])).toEqual([[], -1]);
  });
});
