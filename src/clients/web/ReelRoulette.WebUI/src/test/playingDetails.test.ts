import { describe, expect, it } from "vitest";
import { createPlayingDetails, type PlayingDetailsOptions } from "../playback/playingDetails";
import { createAppStore, type PlayingItem } from "../state/appStore";
import { createDeviceStore } from "../state/deviceStore";
import { playbackItemOf } from "../state/playQueue";
import { memoryStorage } from "./memoryStorage";
import { profileValues } from "./profileFixtures";
import { capturedLog } from "./capturedLog";

function item(itemId: string): PlayingItem {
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

function setup() {
  const store = createAppStore({
    identity: { clientId: "client-1", sessionId: "session-1", clientType: "web", deviceName: "Web Browser" },
    log: capturedLog().log,
    values: profileValues().values,
    device: createDeviceStore(memoryStorage())
  });
  const listeners: Array<(payload: unknown) => void> = [];
  const connection = { on: (event: string, listener: (payload: unknown) => void) => event === "itemMetadataChanged" && listeners.push(listener) };
  const details = createPlayingDetails({ store, connection: connection as unknown as PlayingDetailsOptions["connection"] });
  const changed = (itemId: string, title: string | null) => listeners.forEach((listener) => listener({ items: [{ itemId, metadata: { title, releaseDate: null } }] }));
  return { store, details, changed };
}

describe("the playing item's details", () => {
  it("follow a title change for the playing item and every queued entry of the item, each a new entry the queue's watchers hear", () => {
    const { store, details, changed } = setup();
    store.playItem(item("a"), "end");
    store.addToQueue([{ item: playbackItemOf(item("b")), thumbnailVersion: null }, { item: playbackItemOf(item("a")), thumbnailVersion: null }], "end");
    const before = store.queue.value;

    changed("a", "Ay");
    expect([store.current.value?.title, details.changes.value]).toEqual(["Ay", 1]);
    expect(store.queue.value.map((entry) => entry.item.title ?? null)).toEqual(["Ay", null, "Ay"]);
    expect(store.queue.value).not.toBe(before);

    changed("b", "Bee");
    expect([store.queue.value[1]!.item.title, details.changes.value]).toEqual(["Bee", 1]);

    details.take("b", { title: "Bee", path: "/moved/b.mp4" });
    expect(store.queue.value[1]!.item.id).toBe("/moved/b.mp4");
  });
});
