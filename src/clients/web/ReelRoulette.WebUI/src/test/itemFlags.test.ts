import { signal } from "@preact/signals";
import { describe, expect, it } from "vitest";
import { ServerUnreachableError } from "../api/serverRequest";
import { fileNameStem } from "../library/itemMetadata";
import type { NotifyRequest } from "../notifications/notifications";
import { createItemFlags } from "../rating/itemFlags";
import type { PlayingItem } from "../state/appStore";
import { capturedLog } from "./capturedLog";

const CLIP = { id: "/media/clip.mp4", itemId: "clip", fileName: "clip.mp4", isFavorite: false, isBlacklisted: true } as PlayingItem;
const OTHER = { ...CLIP, id: "/media/other.mp4", itemId: "other", fileName: "other.mp4", isFavorite: true, isBlacklisted: false };

/** The flags with `playing` playing, in a profile that shows every source, or only the one with the id "videos". */
function setup(playing: PlayingItem | null = null, onlyVideos = false) {
  const current = signal(playing && { ...playing });
  const requests: unknown[] = [];
  const { log, entries } = capturedLog();
  const notified: NotifyRequest[] = [];
  const notices: string[] = [];
  const listeners: Record<string, (payload: any) => void> = {};
  /** What the server answers a change, which a test can hold or fail. */
  const server = { answer: async (body: any): Promise<unknown> => ({ itemId: body.itemId, isFavorite: !!body.isFavorite, isBlacklisted: !!body.isBlacklisted }) };
  const flags = createItemFlags({
    store: {
      identity: { clientId: "client-1", sessionId: "session-1", clientType: "web", deviceName: "Web Browser" },
      current,
      profileSourceIds: signal(onlyVideos ? new Set(["videos"]) : null)
    },
    api: {
      async postJson(path: string, body?: unknown) {
        requests.push([path, body]);
        return (await server.answer(body)) as any;
      },
      log
    },
    connection: { on: (event, listener) => void (listeners[event] = listener as (payload: any) => void) },
    dialogs: { notice: async (message) => void notices.push(message) },
    notifications: { notify: (request) => void notified.push(request) }
  });
  return { current, flags, entries, requests, notified, notices, listeners, server, shown: () => [flags.favorite.value, flags.blacklisted.value] };
}

describe("the flags shown", () => {
  it("are the playing item's, following another item and nothing playing", () => {
    const { current, shown } = setup(CLIP);
    expect(shown()).toEqual([false, true]);
    current.value = { ...OTHER };
    expect(shown()).toEqual([true, false]);
    current.value = null;
    expect(shown()).toEqual([false, false]);
  });

  it("take what the server gives for the playing item, and not for another", () => {
    const { current, flags, shown } = setup(CLIP);
    flags.take("other", { isFavorite: true, isBlacklisted: false });
    expect(shown()).toEqual([false, true]);
    flags.take("clip", { isFavorite: true, isBlacklisted: false });
    expect([shown(), current.value!.isFavorite]).toEqual([[true, false], true]);
  });
});

describe("a toggle", () => {
  it.each([
    ["Added to favorites", "toggleFavorite", CLIP, "/api/favorite", { isFavorite: true }, [true, false]],
    ["Removed from favorites", "toggleFavorite", OTHER, "/api/favorite", { isFavorite: false }, [false, false]],
    ["Blacklisted", "toggleBlacklist", OTHER, "/api/blacklist", { isBlacklisted: true }, [false, true]],
    ["Removed from blacklist", "toggleBlacklist", CLIP, "/api/blacklist", { isBlacklisted: false }, [false, false]]
  ] as const)("sends the change, shows the server's answer, and says \"%s\"", async (text, toggle, playing, path, change, shows) => {
    const { flags, requests, notified, shown } = setup(playing);
    await flags[toggle]();
    expect(requests).toEqual([[path, { itemId: playing.itemId, ...change, clientId: "client-1" }]]);
    expect(shown()).toEqual(shows);
    expect(notified).toEqual([{ kind: "actions", text, detail: fileNameStem(playing.fileName), key: "flag" }]);
  });

  it("names the item by its title, or else its file's name without the extension", async () => {
    const { flags, notified } = setup({ ...CLIP, title: "Rooftop at sunset" });
    await flags.toggleFavorite();
    expect(notified.map(({ detail }) => detail)).toEqual(["Rooftop at sunset"]);
  });

  it("whose answer comes once another item plays leaves that item as it is, and names the one it was for", async () => {
    const { current, flags, notified, server, shown } = setup(CLIP);
    let answer!: (value: unknown) => void;
    server.answer = () => new Promise((resolve) => (answer = resolve));
    const toggling = flags.toggleFavorite();
    current.value = { ...OTHER, isFavorite: false };
    answer({ itemId: "clip", isFavorite: true, isBlacklisted: false });
    await toggling;
    expect([shown(), notified.map(({ detail }) => detail)]).toEqual([[false, false], ["clip"]]);
  });

  it("the server doesn't take shows its notice alone, and nothing is sent with nothing playing", async () => {
    const { current, flags, requests, notified, notices, server, shown } = setup(CLIP);
    server.answer = async () => {
      throw new ServerUnreachableError();
    };
    await flags.toggleFavorite();
    await flags.toggleBlacklist();
    expect([shown(), notified]).toEqual([[false, true], []]);
    expect(notices).toEqual(["Favorite update failed: Couldn't reach the server.", "Blacklist update failed: Couldn't reach the server."]);

    current.value = null;
    await flags.toggleFavorite();
    expect(requests).toHaveLength(2);
  });
});

describe("another device's change", () => {
  const change = { itemId: "clip", path: "/media/clip.mp4", sourceId: "videos", isFavorite: false, isBlacklisted: false };

  it.each([
    ["Added to favorites on another device", { isFavorite: true }],
    ["Blacklisted on another device", { isBlacklisted: true }],
    ["Removed from blacklist on another device", { previousIsBlacklisted: true }],
    ["Removed from favorites on another device", { previousIsFavorite: true }]
  ])("to one item shows while it plays and says \"%s\", though not this device's own", (text, flags) => {
    const { listeners, notified, shown } = setup({ ...OTHER, itemId: "clip" });
    listeners.itemStateChanged!({ ...change, ...flags, clientId: "client-1" });
    expect([shown(), notified]).toEqual([["isFavorite" in flags, "isBlacklisted" in flags], []]);
    listeners.itemStateChanged!({ ...change, ...flags });
    expect(notified).toEqual([{ kind: "devices", text, detail: "clip", key: "sync:clip" }]);
  });

  it("names the item by the title the event carries, or else by its path's file name without the extension", () => {
    const { listeners, notified } = setup(null);
    listeners.itemStateChanged!({ ...change, isFavorite: true, title: "Rooftop at sunset" });
    listeners.itemStateChanged!({ ...change, itemId: "other", path: "/media/other.mp4", isFavorite: true });
    expect(notified.map(({ detail }) => detail)).toEqual(["Rooftop at sunset", "other"]);
  });

  it.each([
    ["Added 2 items to favorites on another device", "favorite", true],
    ["Removed 2 items from favorites on another device", "favorite", false],
    ["Blacklisted 2 items on another device", "blacklist", true],
    ["Removed 2 items from the blacklist on another device", "blacklist", false]
  ])("to several shows for the one that plays and says \"%s\" once, though not this device's own", (text, flag, value) => {
    const { listeners, notified, shown } = setup({ ...OTHER, isBlacklisted: true });
    const items = ["clip", "other"].map((itemId) => ({ itemId, isFavorite: flag === "favorite" && value, isBlacklisted: flag === "blacklist" && value }));
    listeners.bulkItemStateChanged!({ flag, value, count: 2, items, clientId: "client-1" });
    expect([shown(), notified]).toEqual([[items[1]!.isFavorite, items[1]!.isBlacklisted], []]);
    listeners.bulkItemStateChanged!({ flag, value, count: 2, items, clientId: null });
    expect(notified).toEqual([{ kind: "devices", text, key: "sync-bulk" }]);
  });

  it("in a source the profile hides doesn't pop up, and a batch counts only the items it shows", () => {
    const { listeners, notified } = setup(null, true);
    listeners.itemStateChanged!({ ...change, sourceId: "photos", isFavorite: true });
    const items = (...sourceIds: string[]) => sourceIds.map((sourceId, index) => ({ itemId: `item-${index}`, sourceId, isFavorite: true, isBlacklisted: false }));
    listeners.bulkItemStateChanged!({ flag: "favorite", value: true, count: 2, items: items("photos", "photos") });
    expect(notified).toEqual([]);

    listeners.bulkItemStateChanged!({ flag: "favorite", value: true, count: 2, items: items("photos", "videos") });
    expect(notified.map(({ text }) => text)).toEqual(["Added 1 item to favorites on another device"]);
  });
});
