import { describe, expect, it, vi } from "vitest";
import { createDefaultFilterState, HEADER_PRESET_STARRED_VALUE, serializeFilterStateForApi, type FilterState } from "../filter/filterStateModel";
import type { Profile } from "../profiles/profileModel";
import { effect } from "@preact/signals";
import { createAppStore, type ApiPreset, type AppStore, type AppStoreOptions, type KeptFilter, type PlayingItem } from "../state/appStore";
import { playbackItemOf, STARTING_QUEUE_LIMIT, type QueuedItem } from "../state/playQueue";
import { progressive as progressiveStream } from "./sessionAnswer";
import { DEFAULT_RANDOM_OPTIONS } from "../random/randomOptions";
import { tagCatalogChange } from "../tags/tagCatalogChange";
import { createDeviceStore } from "../state/deviceStore";
import { memoryStorage } from "./memoryStorage";
import { enterProfile, KIDS_PROFILE, MAIN_PROFILE, profileState, profileValues, TRAVEL_PROFILE } from "./profileFixtures";

const FAVORITES = {
  id: "preset-favorites",
  kind: "filter" as const,
  name: "Favorites",
  filterState: { ...createDefaultFilterState(), favoritesMode: "only" as const }
};

/** A store on a device that keeps `saved`, with the values its profile keeps and each current filter it keeps. */
function setup(options: Partial<AppStoreOptions> & { saved?: Record<string, string> } = {}) {
  const storage = memoryStorage(options.saved);
  const profile = profileValues();
  const relayed: string[] = [];
  const filters: KeptFilter[] = [];
  let now = 1_000;
  const store = createAppStore({
    identity: { clientId: "client-1", sessionId: "session-1", clientType: "web", deviceName: "Web Browser" },
    relay: (_level, message) => relayed.push(message),
    now: () => now,
    values: profile.values,
    ...options,
    device: options.device ?? createDeviceStore(storage)
  });
  store.on("filterChosen", (filter) => filters.push(filter));
  return {
    store,
    storage,
    kept: profile.kept,
    relayed,
    filters,
    advance(ms: number) {
      now += ms;
    }
  };
}

describe("createAppStore", () => {
  it("has the defaults until it enters a profile, then the profile's Advance after, autoplay settings, Play behavior, and random pick options, reading each one it can't use as its default", () => {
    const store = setup().store;
    expect([store.advanceAfterSeconds.value, store.autoplayMode.value, store.repeatOneStopsAutoplay.value, store.playBehavior.value]).toEqual([10, "normal", true, "insert"]);
    expect(store.randomOptions.value).toEqual(DEFAULT_RANDOM_OPTIONS);
    expect(store.randomCycle.value).toBeNull();
    expect(store.presetMenu.value).toEqual({ entries: [{ label: "Loading…", value: "" }], selectedValue: "", message: true });

    const settings = {
      "playback.advanceAfter": 3600,
      "playback.autoplayMode": "timer",
      "playback.repeatOneStopsAutoplay": false,
      "playback.playBehavior": "jump"
    };
    const randomization = { shuffle: false, rememberPlaysForDays: null, favorHigherRated: true };
    enterProfile(store, [MAIN], MAIN, profileState({ settings, randomization }));
    expect([store.advanceAfterSeconds.value, store.autoplayMode.value, store.repeatOneStopsAutoplay.value, store.playBehavior.value]).toEqual([3600, "timer", false, "jump"]);
    expect(store.randomOptions.value).toEqual({ ...DEFAULT_RANDOM_OPTIONS, ...randomization });

    const unusable = {
      "playback.advanceAfter": 3601,
      "playback.autoplayMode": "keep",
      "playback.repeatOneStopsAutoplay": "no",
      "playback.playBehavior": "after"
    };
    enterProfile(store, [MAIN], MAIN, profileState({ settings: unusable, randomization: { shuffle: "SpreadMode" } }));
    expect([store.advanceAfterSeconds.value, store.autoplayMode.value, store.repeatOneStopsAutoplay.value, store.playBehavior.value]).toEqual([10, "normal", true, "insert"]);
    expect(store.randomOptions.value).toEqual(DEFAULT_RANDOM_OPTIONS);
  });

  it("keeps Advance after from 1 to 3600 seconds in the profile, tells listeners, and ignores anything else", () => {
    const { store, kept } = setup();
    const changed = vi.fn();
    store.on("advanceAfterChanged", changed);

    store.setAdvanceAfter(1);
    store.setAdvanceAfter(3600);
    expect(store.advanceAfterSeconds.value).toBe(3600);
    expect(kept.settings).toEqual({ "playback.advanceAfter": 3600 });
    expect(changed).toHaveBeenCalledTimes(2);

    for (const invalid of [0, 3601, 1.5, Number.NaN]) {
      store.setAdvanceAfter(invalid);
    }
    expect(store.advanceAfterSeconds.value).toBe(3600);
    expect(kept.settings).toEqual({ "playback.advanceAfter": 3600 });
    expect(changed).toHaveBeenCalledTimes(2);
  });

  it("keeps the autoplay mode and Repeat one stops autoplay in the profile, and tells listeners", () => {
    const { store, kept } = setup();
    const changed = vi.fn();
    store.on("autoplaySettingsChanged", changed);

    store.setAutoplayMode("timer");
    store.setRepeatOneStopsAutoplay(false);
    expect([store.autoplayMode.value, store.repeatOneStopsAutoplay.value]).toEqual(["timer", false]);
    expect(kept.settings).toEqual({ "playback.autoplayMode": "timer", "playback.repeatOneStopsAutoplay": false });
    expect(changed).toHaveBeenCalledTimes(2);
  });

  it("tells listeners about the timers' settings a profile brings, as about the user's changes, and keeps nothing for them", () => {
    const { store, kept } = setup();
    const changed: string[] = [];
    store.on("advanceAfterChanged", () => changed.push("advanceAfter"));
    store.on("autoplaySettingsChanged", () => changed.push("autoplay"));
    enterProfile(store, [MAIN], MAIN, profileState({ settings: { "playback.advanceAfter": 20, "playback.autoplayMode": "timer" } }));
    expect(changed.sort()).toEqual(["advanceAfter", "autoplay"]);
    expect(kept.settings).toEqual({});
  });

  it("keeps Play behavior and the random pick options in the profile, and nothing on this device", () => {
    const { store, storage, kept } = setup();
    store.setPlayBehavior("jump");
    expect(store.playBehavior.value).toBe("jump");
    const options = { ...DEFAULT_RANDOM_OPTIONS, spreadByTags: true, tagSpread: "byCategory" as const, spreadCategoryIds: ["people"] };
    store.setRandomOptions(options);
    // The tab has them, and picks use the ones the profile keeps until Apply.
    expect([store.randomOptionsHeld.value, store.randomOptions.value]).toEqual([options, DEFAULT_RANDOM_OPTIONS]);
    expect(kept).toEqual({
      settings: { "playback.playBehavior": "jump" },
      randomization: { spreadByTags: true, tagSpread: "byCategory", spreadCategoryIds: ["people"] }
    });
    expect(storage.writtenKeys).toEqual([]);
  });

  it("keeps Drop oldest files automatically, off until set, in the profile", () => {
    const { store, kept } = setup();
    expect(store.dropOldest.value).toBe(false);
    store.setDropOldest(true);
    expect([store.dropOldest.value, kept.settings]).toEqual([true, { "playback.dropOldest": true }]);
  });

  it("counts plays only while it holds the active profile's values and Don't record plays is off in them, with a last.log line each time that changes", () => {
    const { store, relayed } = setup({ saved: { [ACTIVE_KEY]: JSON.stringify({ id: KIDS.id, name: KIDS.name }) } });
    expect([store.profileReady.value, store.recordsPlays.value]).toEqual([false, false]);
    store.takeProfiles([MAIN, KIDS]);
    expect([store.profileReady.value, store.recordsPlays.value]).toEqual([false, false]);

    store.enterProfile(KIDS.id, profileState({ settings: { "developer.dontRecordPlays": true } }));
    expect([store.profileReady.value, store.recordsPlays.value]).toEqual([true, false]);
    store.enterProfile(MAIN.id, profileState());
    expect([store.profileReady.value, store.recordsPlays.value]).toEqual([true, true]);
    store.setDontRecordPlays(true);
    expect(store.recordsPlays.value).toBe(false);
    store.setDontRecordPlays(false);
    expect(relayed).toEqual([true, false, true, false].map((on) => `developer=dont-record-plays-changed on=${on}`));

    // Another device deleted the active profile, and the default one's values haven't been read yet.
    store.enterProfile(KIDS.id, profileState());
    store.takeProfiles([MAIN]);
    expect([store.profileReady.value, store.recordsPlays.value]).toEqual([false, false]);
  });

  it("starts Repeat and Autoplay as kept on this device, off by default, and keeps each change", () => {
    const fresh = setup();
    expect(fresh.store.repeat.value).toBe("off");
    expect(fresh.store.autoplay.value).toBe(false);

    fresh.store.setRepeat("all");
    fresh.store.setAutoplay(true);
    expect(fresh.storage.values.get("rr_device.player.repeat")).toBe('"all"');
    expect(fresh.storage.values.get("rr_device.player.autoplay")).toBe("true");

    const kept = setup({ saved: Object.fromEntries(fresh.storage.values) });
    expect(kept.store.repeat.value).toBe("all");
    expect(kept.store.autoplay.value).toBe(true);

    kept.store.setRepeat("one");
    expect(setup({ saved: Object.fromEntries(kept.storage.values) }).store.repeat.value).toBe("one");
    kept.store.setRepeat("off");
    expect(setup({ saved: Object.fromEntries(kept.storage.values) }).store.repeat.value).toBe("off");
  });

  it("starts Repeat off when this device keeps something it doesn't take", () => {
    expect(setup({ saved: { "rr_device.player.repeat": '"twice"' } }).store.repeat.value).toBe("off");
  });

  it("relays a message's text with the playing state, and relays a repeat once a second", () => {
    const { store, relayed, advance } = setup();
    store.relayStatus("Ready");
    store.current.value = { id: "C:\\clip.mp4", itemId: "item-1" } as PlayingItem;
    store.playAttemptId.value = 3;
    store.relayStatus("Blacklisted on another device");
    expect(relayed).toEqual([
      "status=Ready hasCurrent=false attempt=0",
      "status=Blacklisted on another device hasCurrent=true attempt=3"
    ]);

    store.relayStatus("Blacklisted on another device");
    advance(1_000);
    store.relayStatus("Blacklisted on another device");
    expect(relayed).toHaveLength(2);
    advance(1);
    store.relayStatus("Blacklisted on another device");
    expect(relayed).toHaveLength(3);
  });

  it("lists Default and the presets, and selects the preset that matches the applied filter", () => {
    const { store } = setup();
    store.presets.value = [FAVORITES];
    store.syncHeaderPresets();
    expect(store.presetMenu.value).toEqual({
      entries: [
        { label: "Default", value: "" },
        { label: "Favorites", value: "preset-favorites" }
      ],
      selectedValue: "",
      message: false
    });
    expect(store.activePresetId.value).toBeNull();

    store.appliedFilter.value = { ...createDefaultFilterState(), favoritesMode: "only" };
    store.syncHeaderPresets();
    expect(store.selectedPresetValue()).toBe("preset-favorites");
    expect(store.activePresetId.value).toBe("preset-favorites");
  });

  it("applies a picked preset and tells listeners only when the filter changes", () => {
    const { store } = setup();
    const changed = vi.fn();
    store.on("headerFilterChanged", changed);
    store.presets.value = [FAVORITES];
    store.syncHeaderPresets();

    store.pickHeaderPreset("preset-favorites");
    expect(store.appliedFilter.value.favoritesMode).toBe("only");
    expect(store.selectedPresetValue()).toBe("preset-favorites");
    expect(changed).toHaveBeenCalledTimes(1);

    store.pickHeaderPreset("preset-favorites");
    expect(changed).toHaveBeenCalledTimes(1);

    store.pickHeaderPreset("");
    expect(store.appliedFilter.value).toEqual(createDefaultFilterState());
    expect(changed).toHaveBeenCalledTimes(2);
  });

  it("keeps the filter on the starred row and shows it while the filter matches no preset", () => {
    const { store } = setup();
    const changed = vi.fn();
    store.on("headerFilterChanged", changed);
    store.presets.value = [FAVORITES];
    store.appliedFilter.value = { ...createDefaultFilterState(), onlyNeverPlayed: true };
    store.syncHeaderPresets();
    expect(store.presetMenu.value.entries[0]).toEqual({ label: "Default*", value: HEADER_PRESET_STARRED_VALUE });

    store.pickHeaderPreset(HEADER_PRESET_STARRED_VALUE);
    expect(store.appliedFilter.value.onlyNeverPlayed).toBe(true);
    expect(store.selectedPresetValue()).toBe(HEADER_PRESET_STARRED_VALUE);
    expect(changed).not.toHaveBeenCalled();
  });

  it("shows one message in place of the presets", () => {
    const { store } = setup();
    store.presets.value = [FAVORITES];
    store.syncHeaderPresets();
    store.showPresetMenuMessage("Error loading presets");
    expect(store.presetMenu.value).toEqual({ entries: [{ label: "Error loading presets", value: "" }], selectedValue: "", message: true });
    expect(store.selectedPresetValue()).toBe("");
  });
});

const MAIN = MAIN_PROFILE;
const KIDS = KIDS_PROFILE;
const TRAVEL = TRAVEL_PROFILE;

const ACTIVE_KEY = "rr_device.profiles.active";

const BEACH = {
  id: "preset-beach",
  kind: "filter" as const,
  name: "Beach",
  filterState: serializeFilterStateForApi({ ...createDefaultFilterState(), includedTagIds: ["t-beach"] })
};

/** A current filter as a profile keeps it. */
function currentFilter(filter: Partial<FilterState>, presetId: string | null, unchanged: boolean): KeptFilter {
  return { filterState: serializeFilterStateForApi({ ...createDefaultFilterState(), ...filter }), presetId, unchanged };
}

/** A store on `active`, which keeps `filter`, whose presets and profile list have loaded. */
function loaded(active: Profile, filter: KeptFilter = null, profiles: Profile[] = [MAIN, KIDS, TRAVEL], presets: ApiPreset[] = [FAVORITES, BEACH]) {
  const result = setup();
  result.store.presets.value = presets;
  result.store.presetsLoaded();
  enterProfile(result.store, profiles, active, profileState({ filter }));
  return result;
}

describe("the queue", () => {
  const item = (itemId: string): PlayingItem => ({
    id: `/media/${itemId}.mp4`,
    itemId,
    fileName: `${itemId}.mp4`,
    mediaType: "video",
    stream: null,
    isFavorite: false,
    isBlacklisted: false,
    rating: null,
    resumePosition: null
  });
  const queued = (itemId: string): QueuedItem => ({ item: playbackItemOf(item(itemId)), thumbnailVersion: `v-${itemId}` });

  /** A store playing `ids` in turn, through Jump, with the entry at `index` playing. */
  function playing(ids: string[], index = ids.length - 1) {
    const page = setup();
    for (const itemId of ids) {
      page.store.playItem(item(itemId), "end");
    }
    for (let at = ids.length - 1; at > index; at--) {
      page.store.stepQueue(-1);
    }
    return page;
  }

  function queuedIds(store: AppStore): string[] {
    return store.queue.value.map((entry) => entry.item.itemId);
  }

  /** The queue's items and index each time either changed, as an effect sees them. */
  function watch(store: AppStore): Array<[string[], number]> {
    const seen: Array<[string[], number]> = [];
    effect(() => {
      seen.push([store.queue.value.map((entry) => entry.item.itemId), store.queueIndex.value]);
    });
    seen.length = 0;
    return seen;
  }

  it("plays a random pick, or with Jump a file played from the library, at the end, and with Insert right after the playing entry, keeping every entry", () => {
    const { store } = playing(["a", "b", "c"], 0);
    const seen = watch(store);

    store.playItem(item("d"), "next");
    expect([queuedIds(store), store.queueIndex.value, store.current.value?.itemId]).toEqual([["a", "d", "b", "c"], 1, "d"]);
    store.playItem(item("e"), "end", { thumbnailVersion: "v-e", hasThumbnail: true });
    expect([queuedIds(store), store.queueIndex.value, store.current.value?.itemId]).toEqual([["a", "d", "b", "c", "e"], 4, "e"]);
    expect(store.queue.value[4]).toMatchObject({ thumbnailVersion: "v-e", hasThumbnail: true });
    // At the queue's end, Insert plays at the end, as Jump does.
    store.playItem(item("f"), "next");
    expect([queuedIds(store), store.queueIndex.value]).toEqual([["a", "d", "b", "c", "e", "f"], 5]);
    // The list and the index change together.
    expect(seen).toEqual([
      [["a", "d", "b", "c"], 1],
      [["a", "d", "b", "c", "e"], 4],
      [["a", "d", "b", "c", "e", "f"], 5]
    ]);
  });

  it("steps through the entries, each played as a copy of its item, which keeps the playing item's changes as it leaves", () => {
    const { store } = playing(["a", "b", "c"]);
    expect(store.stepQueue(1)).toBe(false);
    store.current.value!.isFavorite = true;

    expect(store.stepQueue(-1)).toBe(true);
    expect([store.current.value?.itemId, store.queueIndex.value]).toEqual(["b", 1]);
    expect(store.current.value).not.toBe(store.queue.value[1]!.item);
    expect(store.current.value!.stream).toBeNull();
    expect(store.queue.value[2]!.item.isFavorite).toBe(true);
    expect(store.stepQueue(-1)).toBe(true);
    expect(store.stepQueue(-1)).toBe(false);
    expect(store.current.value?.itemId).toBe("a");

    expect(store.playEntry(store.queue.value[2]!.key)).toBe(true);
    expect([store.current.value?.itemId, store.current.value?.isFavorite, store.queueIndex.value]).toEqual(["c", true, 2]);
    expect(store.playEntry(-5)).toBe(false);
  });

  it("takes a session's answer as the playing item, refreshing its entry", () => {
    const { store } = playing(["a", "b"]);
    const answered = { ...item("b"), title: "Bee", rating: 4, stream: progressiveStream("/api/media/b") };
    store.takePlaying(answered);
    expect(store.current.value).toBe(answered);
    expect(store.queue.value[1]!.item).toEqual(playbackItemOf(answered));
    expect(store.queue.value[1]!.item).not.toHaveProperty("stream");
  });

  it("adds entries next, right after the playing entry, at the end, or before an entry, playing nothing", () => {
    const { store } = playing(["a", "b", "c"], 1);
    const playingItem = store.current.value;
    const seen = watch(store);
    const key = (itemId: string) => store.queue.value.find((entry) => entry.item.itemId === itemId)!.key;

    store.addToQueue([queued("x"), queued("y")], "next");
    store.addToQueue([queued("z")], "end");
    store.addToQueue([queued("w")], { before: key("c") });

    expect([queuedIds(store), store.queueIndex.value]).toEqual([["a", "b", "x", "y", "w", "c", "z"], 1]);
    expect(store.current.value).toBe(playingItem);
    expect(seen).toEqual([
      [["a", "b", "x", "y", "c"], 1],
      [["a", "b", "x", "y", "c", "z"], 1],
      [["a", "b", "x", "y", "w", "c", "z"], 1]
    ]);
    // Before the playing entry, they join the played ones, and the same entry stays playing.
    store.addToQueue([queued("v")], { before: key("b") });
    expect([queuedIds(store).slice(0, 3), store.queueIndex.value, store.current.value]).toEqual([["a", "v", "b"], 2, playingItem]);
    // An item can be queued twice, each its own entry.
    store.addToQueue([queued("a")], "end");
    expect(new Set(store.queue.value.map((entry) => entry.key)).size).toBe(9);
    expect(store.queue.value[8]!.thumbnailVersion).toBe("v-a");
  });

  it("adds entries before an entry that left the queue at its front, where entries leave", () => {
    const { store } = playing(["a", "b", "c"], 2);
    const gone = store.queue.value[0]!.key;
    store.removeFromQueue([gone]);
    store.addToQueue([queued("x")], { before: gone });
    expect([queuedIds(store), store.queueIndex.value]).toEqual([["x", "b", "c"], 2]);
  });

  /** A store whose queue holds as many entries as it can, the one at `index` playing, with Drop oldest files automatically on. */
  function full(index: number) {
    const page = setup();
    page.store.setDropOldest(true);
    page.store.addToQueue(Array.from({ length: STARTING_QUEUE_LIMIT }, (_, at) => queued(`i${at}`)), "end");
    page.store.playEntry(page.store.queue.value[index]!.key);
    return page;
  }

  it("has room for what the limit leaves, and with Drop oldest files automatically on, for the played entries too", () => {
    const { store } = full(3);
    expect(store.queueRoom.value).toBe(3);
    store.setDropOldest(false);
    expect(store.queueRoom.value).toBe(0);
  });

  it("keeps every entry of a queue past a lowered limit, with no room until it's under, and with Drop oldest files automatically on, drops played entries down to the limit as files join", () => {
    const { store } = full(100);
    store.setDropOldest(false);
    store.setQueueLimit(950);
    expect([store.queue.value.length, store.queueRoom.value]).toEqual([STARTING_QUEUE_LIMIT, -49]);

    store.setDropOldest(true);
    expect(store.queueRoom.value).toBe(51);
    store.addToQueue([queued("x")], "end");
    expect([store.queue.value.length, queuedIds(store)[0], queuedIds(store).at(-1), store.queueIndex.value, store.current.value?.itemId]).toEqual([
      950,
      "i50",
      "x",
      50,
      "i100"
    ]);
  });

  it("with Drop oldest files automatically on, drops as few of the oldest played entries as files joining a full queue need, logging how many", () => {
    const { store, relayed } = full(3);

    store.addToQueue([queued("x")], "end");
    expect([store.queue.value.length, queuedIds(store)[0], queuedIds(store).at(-1), store.queueIndex.value, store.current.value?.itemId]).toEqual([
      STARTING_QUEUE_LIMIT,
      "i1",
      "x",
      2,
      "i3"
    ]);
    store.addToQueue([queued("y"), queued("z")], "next");
    expect([store.queue.value.length, queuedIds(store).slice(0, 4), store.queueIndex.value]).toEqual([STARTING_QUEUE_LIMIT, ["i3", "y", "z", "i4"], 0]);
    store.stepQueue(1);
    store.playItem(item("w"), "end");
    expect([store.queue.value.length, queuedIds(store)[0], queuedIds(store).at(-1), store.current.value?.itemId]).toEqual([STARTING_QUEUE_LIMIT, "y", "w", "w"]);
    expect(relayed.filter((line) => line.startsWith("queue="))).toEqual([
      "queue=dropped-oldest count=1",
      "queue=dropped-oldest count=2",
      "queue=dropped-oldest count=1"
    ]);
  });

  it("with Drop oldest files automatically on, adds entries before an entry the room they need drops at the queue's front", () => {
    const { store } = full(3);
    store.addToQueue([queued("x")], { before: store.queue.value[0]!.key });
    expect([queuedIds(store).slice(0, 2), store.queue.value.length, store.queueIndex.value, store.current.value?.itemId]).toEqual([
      ["x", "i1"],
      STARTING_QUEUE_LIMIT,
      3,
      "i3"
    ]);
  });

  it("with Drop oldest files automatically off, drops no entry, though only its callers keep the queue within its limit", () => {
    const { store, relayed } = full(3);
    store.setDropOldest(false);
    store.addToQueue([queued("x")], "end");
    store.playItem(item("w"), "next");
    expect([queuedIds(store)[0], relayed.filter((line) => line.startsWith("queue="))]).toEqual(["i0", []]);
  });

  it("drops nothing while the queue has room", () => {
    const { store } = playing(["a", "b", "c"], 2);
    store.setDropOldest(true);
    store.addToQueue([queued("d")], "end");
    store.playItem(item("e"), "next");
    expect(queuedIds(store)).toEqual(["a", "b", "c", "e", "d"]);
  });

  it("removes any entry but the playing one, and moves entries, keeping the playing entry's place", () => {
    const { store } = playing(["a", "b", "c", "d"], 2);
    const key = (itemId: string) => store.queue.value.find((entry) => entry.item.itemId === itemId)!.key;

    expect(store.removeFromQueue([key("c")])).toBe(false);
    expect(store.removeFromQueue([key("a")])).toBe(true);
    expect([queuedIds(store), store.queueIndex.value]).toEqual([["b", "c", "d"], 1]);
    expect(store.removeFromQueue([key("d")])).toBe(true);
    expect([queuedIds(store), store.queueIndex.value]).toEqual([["b", "c"], 1]);

    store.addToQueue([queued("e"), queued("f")], "end");
    store.moveInQueue([key("f")], 0);
    expect([queuedIds(store), store.queueIndex.value]).toEqual([["f", "b", "c", "e"], 2]);
    store.moveInQueue([key("c")], 3);
    expect([queuedIds(store), store.queueIndex.value]).toEqual([["f", "b", "e", "c"], 3]);
    expect(store.current.value?.itemId).toBe("c");
  });

  it("removes several entries at once, leaving the playing one, and moves several as one block in their queue order", () => {
    const { store } = playing(["a", "b", "c", "d", "e"], 2);
    const key = (itemId: string) => store.queue.value.find((entry) => entry.item.itemId === itemId)!.key;

    expect(store.removeFromQueue([key("d"), key("c"), key("a")])).toBe(true);
    expect([queuedIds(store), store.queueIndex.value, store.current.value?.itemId]).toEqual([["b", "c", "e"], 1, "c"]);

    store.moveInQueue([key("e"), key("b")], 1);
    expect([queuedIds(store), store.queueIndex.value]).toEqual([["c", "b", "e"], 0]);
  });

  it("acts on Repeat all as Repeat one with exactly one file queued, keeping it as kept and stepping past neither end, and keeps all three Repeats with none queued or two", () => {
    const { store } = setup();
    store.setRepeat("all");
    expect([store.repeatStates.value, store.repeatInEffect.value]).toEqual([["off", "all", "one"], "all"]);

    store.playItem(item("a"), "end");
    expect([store.repeat.value, store.repeatStates.value, store.repeatInEffect.value]).toEqual(["all", ["off", "one"], "one"]);
    expect([store.stepQueue(1), store.stepQueue(-1)]).toEqual([false, false]);

    store.addToQueue([queued("b")], "end");
    expect([store.repeatStates.value, store.repeatInEffect.value]).toEqual([["off", "all", "one"], "all"]);
    expect(store.stepQueue(1)).toBe(true);
    expect(store.stepQueue(1)).toBe(true);
    expect(store.current.value?.itemId).toBe("a");
  });

  it("empties the queue once nothing plays, as the player's Clear queue leaves it", () => {
    const { store } = playing(["a", "b", "c"], 1);
    store.stopPlaying(false);
    store.clearQueue();
    expect([queuedIds(store), store.queueIndex.value, store.current.value]).toEqual([[], -1, null]);
    expect(store.stepQueue(1)).toBe(false);
    expect(store.stepQueue(-1)).toBe(false);
  });

  it("keeps the queue and the entry last played once nothing plays with its place kept, as a failed reopen leaves it, so a step forward plays the entry after it and one back plays it again", () => {
    const { store } = playing(["a", "b", "c"], 1);
    store.current.value!.rating = 3;
    store.stopPlaying(false);
    expect([store.current.value, queuedIds(store), store.queueIndex.value]).toEqual([null, ["a", "b", "c"], 1]);
    expect(store.queue.value[1]!.item.rating).toBe(3);

    expect(store.stepQueue(1)).toBe(true);
    expect([store.current.value?.itemId, store.queueIndex.value]).toEqual(["c", 2]);
    store.stopPlaying(false);
    expect(store.stepQueue(-1)).toBe(true);
    expect([store.current.value?.itemId, store.queueIndex.value]).toEqual(["c", 2]);
    store.stopPlaying(false);
    expect(store.stepQueue(1)).toBe(false);

    // Taking out the entry last played moves on to the one before it, so the entry that followed it plays next.
    store.playEntry(store.queue.value[0]!.key);
    store.stopPlaying(false);
    expect(store.removeFromQueue([store.queue.value[0]!.key])).toBe(true);
    expect([queuedIds(store), store.queueIndex.value]).toEqual([["b", "c"], -1]);
    expect(store.stepQueue(-1)).toBe(false);
    expect(store.stepQueue(1)).toBe(true);
    expect(store.current.value?.itemId).toBe("b");
  });

  it("forgets the place as Stop ends playback, keeping the entries and their details, so a step forward plays the first entry and one back plays none", () => {
    const { store } = playing(["a", "b", "c"], 1);
    // The playing entry's session answered, so it has played.
    store.takePlaying({ ...item("b"), rating: 3, stream: progressiveStream("/api/media/b") });
    store.stopPlaying(true);
    expect([store.current.value, queuedIds(store), store.queueIndex.value]).toEqual([null, ["a", "b", "c"], -1]);
    expect(store.queue.value[1]!.item.rating).toBe(3);

    expect(store.stepQueue(-1)).toBe(false);
    expect(store.stepQueue(1)).toBe(true);
    expect([store.current.value?.itemId, store.queueIndex.value]).toEqual(["a", 0]);
  });

  it("loads a list as the queue in place of every entry, not started, so a step forward plays its first entry", () => {
    const { store } = setup();
    store.addToQueue([queued("a")], "end");
    store.loadQueue([queued("b"), queued("c")]);
    expect([queuedIds(store), store.queueIndex.value, store.current.value]).toEqual([["b", "c"], -1, null]);
    expect(store.stepQueue(1)).toBe(true);
    expect(store.current.value?.itemId).toBe("b");
  });

  it("replaces the queue around the playing entry, keeping it, its key, and the playing item as they are, in place of its item's copy", () => {
    const { store } = playing(["a", "b", "c"], 1);
    store.takePlaying({ ...item("b"), rating: 3, stream: progressiveStream("/api/media/b") });
    const playingNow = store.current.value;
    const key = store.queue.value[1]!.key;

    expect(store.replaceAroundPlaying([queued("d"), queued("e"), queued("b")])).toBe(true);
    expect([queuedIds(store), store.queueIndex.value, store.queue.value[2]!.key]).toEqual([["d", "e", "b"], 2, key]);
    expect(store.current.value).toBe(playingNow);
    expect(store.queue.value[2]!.item.rating).toBe(3);
    expect(store.stepQueue(-1)).toBe(true);
    expect(store.current.value?.itemId).toBe("e");
  });

  it("replaces nothing around the playing entry while nothing plays or the items don't hold the playing item", () => {
    const { store } = playing(["a", "b"], 1);
    expect(store.replaceAroundPlaying([queued("c")])).toBe(false);
    expect([queuedIds(store), store.queueIndex.value]).toEqual([["a", "b"], 1]);

    store.stopPlaying(false);
    expect(store.replaceAroundPlaying([queued("b")])).toBe(false);
    expect(queuedIds(store)).toEqual(["a", "b"]);
  });

  it("takes out every entry of items leaving the library but the playing one, the index staying with its entry or the nearest before it", () => {
    const { store } = playing(["a", "b", "c", "a", "d"], 2);
    store.dropFromQueue(["a", "c", "x"]);
    expect([queuedIds(store), store.queueIndex.value, store.current.value?.itemId]).toEqual([["b", "c", "d"], 1, "c"]);

    store.stopPlaying(false);
    store.dropFromQueue(["c"]);
    expect([queuedIds(store), store.queueIndex.value]).toEqual([["b", "d"], 0]);
    expect(store.stepQueue(1)).toBe(true);
    expect(store.current.value?.itemId).toBe("d");
  });

  it("takes a library read's thumbnail for every entry of its item, leaving the others", () => {
    const { store } = playing(["a", "b", "a"], 1);
    store.takePictures(new Map([["a", { thumbnailVersion: "v-a2", hasThumbnail: true, thumbnailSize: { width: 640, height: 640 } }]]));
    expect(store.queue.value.map(({ thumbnailVersion, hasThumbnail, thumbnailSize }) => ({ thumbnailVersion, hasThumbnail, thumbnailSize }))).toEqual([
      { thumbnailVersion: "v-a2", hasThumbnail: true, thumbnailSize: { width: 640, height: 640 } },
      { thumbnailVersion: null, hasThumbnail: undefined, thumbnailSize: undefined },
      { thumbnailVersion: "v-a2", hasThumbnail: true, thumbnailSize: { width: 640, height: 640 } }
    ]);
    expect(store.queueIndex.value).toBe(1);
  });

  it("takes an item event's favorite, blacklist, and saved place for every entry of its item, leaving the others, and changes nothing when each holds them already", () => {
    const { store } = playing(["a", "b", "a"], 1);
    const place = { positionSeconds: 15, durationSeconds: 60 };
    const states = new Map([["a", { isFavorite: true, isBlacklisted: true, resumePosition: place }]]);
    store.takeItemStates(states);
    expect(store.queue.value.map(({ item }) => [item.itemId, item.isFavorite, item.isBlacklisted, item.resumePosition])).toEqual([
      ["a", true, true, place],
      ["b", false, false, null],
      ["a", true, true, place]
    ]);

    const queue = store.queue.value;
    store.takeItemStates(new Map([["a", { isFavorite: true, resumePosition: { ...place } }]]));
    expect(store.queue.value).toBe(queue);
  });

  it("keeps the playing entry's own saved place as it leaves, not the one its session started from", () => {
    const { store } = playing(["a", "b"], 0);
    const place = { positionSeconds: 30, durationSeconds: 60 };
    store.takeItemStates(new Map([["a", { resumePosition: place }]]));

    expect(store.stepQueue(1)).toBe(true);
    expect(store.queue.value[0]!.item.resumePosition).toEqual(place);
  });

  it("does not step before anything has played, and then plays the first entry forward", () => {
    const { store } = setup();
    expect([store.stepQueue(1), store.stepQueue(-1), store.current.value]).toEqual([false, false, null]);

    store.addToQueue([queued("a"), queued("b")], "end");
    expect(store.queueIndex.value).toBe(-1);
    expect(store.stepQueue(-1)).toBe(false);
    expect(store.stepQueue(1)).toBe(true);
    expect([store.current.value?.itemId, store.queueIndex.value]).toEqual(["a", 0]);
  });

  it("replaces the queue with a list's items, the first playing before its session starts, and the old entries gone", () => {
    const { store } = playing(["a", "b", "c"], 1);
    store.replaceQueue([queued("x"), queued("y"), queued("x")]);
    expect([queuedIds(store), store.queueIndex.value, store.current.value?.itemId]).toEqual([["x", "y", "x"], 0, "x"]);
    expect(store.current.value?.stream).toBeFalsy();
    expect(store.stepQueue(-1)).toBe(false);
    expect(store.stepQueue(1)).toBe(true);
    expect(store.current.value?.itemId).toBe("y");
  });

  it("restores a reload's queue only while the queue is empty and nothing plays", () => {
    const { store } = setup();
    expect(store.restoreQueue([queued("a"), queued("b"), queued("c")], 1, 0)).toBe(true);
    expect([queuedIds(store), store.queueIndex.value, store.current.value]).toEqual([["a", "b", "c"], 1, null]);
    expect(store.restoreQueue([queued("x")], 0, 0)).toBe(false);
    expect(queuedIds(store)).toEqual(["a", "b", "c"]);

    const other = setup().store;
    other.playItem(item("p"), "end");
    expect(other.restoreQueue([queued("x")], 0, 0)).toBe(false);
    expect(queuedIds(other)).toEqual(["p"]);
  });

  describe("with picks", () => {
    /** The queue's items, the picks marked with a star. */
    function shape(store: AppStore): string[] {
      const start = store.queue.value.length - store.queuePicks.value;
      return store.queue.value.map((entry, at) => (at >= start ? `${entry.item.itemId}*` : entry.item.itemId));
    }

    it("leaves picks out of the room the user's additions see, which drop picks from the tail's end first, while picks take only the room the limit leaves", () => {
      const { store, relayed } = playing(["a", "b", "c"], 0);
      store.setQueueLimit(5);
      store.addPicks([queued("p"), queued("q")]);
      expect([shape(store), store.queueRoom.value, store.pickRoom.value]).toEqual([["a", "b", "c", "p*", "q*"], 2, 0]);

      store.addToQueue([queued("x")], "end");
      expect(shape(store)).toEqual(["a", "b", "c", "x", "p*"]);
      store.playItem(item("w"), "next");
      expect([shape(store), store.queueIndex.value]).toEqual([["a", "w", "b", "c", "x"], 1]);

      // Picks make room only with the oldest played entries, while Drop oldest files automatically is on.
      store.setDropOldest(true);
      expect(store.pickRoom.value).toBe(1);
      store.addPicks([queued("r")]);
      expect([shape(store), relayed.filter((line) => line.startsWith("queue="))]).toEqual([["w", "b", "c", "x", "r*"], ["queue=dropped-oldest count=1"]]);
      // A pick joining a full queue keeps the picks there.
      store.stepQueue(1);
      store.addPicks([queued("s")]);
      expect(shape(store)).toEqual(["b", "c", "x", "r*", "s*"]);
    });

    it("takes out the pick of a file the user adds or plays, so it's queued once, where the user put it", () => {
      const { store } = playing(["a", "b"], 0);
      store.addPicks([queued("p"), queued("q"), queued("r")]);
      store.addToQueue([queued("q")], "next");
      expect(shape(store)).toEqual(["a", "q", "b", "p*", "r*"]);
      store.playItem(item("r"), "end");
      expect([shape(store), store.current.value?.itemId]).toEqual([["a", "q", "b", "r", "p*"], "r"]);
    });

    it("adds entries placed before a pick at the tail's start, though that pick is their file's own", () => {
      const { store } = playing(["a", "b"], 0);
      store.addPicks([queued("p"), queued("q")]);
      store.addToQueue([queued("p")], { before: store.queue.value[2]!.key });
      expect(shape(store)).toEqual(["a", "b", "p", "q*"]);
    });

    it("puts the queue's own entries at a place as one block in queue order, copying the ordinary ones and moving the picks, which become ordinary", () => {
      const { store } = playing(["a", "b", "c"], 0);
      store.addPicks([queued("p"), queued("q"), queued("r")]);
      const keys = store.queue.value.map((entry) => entry.key);

      expect(store.requeueEntries([keys[1]!, keys[4]!], "next")).toBe(2);
      expect(shape(store)).toEqual(["a", "b", "q", "b", "c", "p*", "r*"]);
      // The pick keeps its entry, and the ordinary one's copy is a new entry.
      expect([store.queue.value[2]!.key, store.queue.value[1]!.key === keys[1]]).toEqual([keys[4], false]);

      expect(store.requeueEntries([keys[0]!, keys[5]!], "end")).toBe(2);
      expect(shape(store)).toEqual(["a", "b", "q", "b", "c", "a", "r", "p*"]);
      expect(store.requeueEntries([-1], "end")).toBe(0);
    });

    it("makes room for every entry it puts in a full queue, the picks it moves included, with the picks that stay, from the tail's end", () => {
      const { store } = playing(["a", "b"], 0);
      store.setQueueLimit(5);
      store.addPicks([queued("p"), queued("q"), queued("r")]);
      const keys = store.queue.value.map((entry) => entry.key);
      expect(store.queueRoom.value).toBe(3);

      store.requeueEntries([keys[1]!, keys[3]!], "end");
      expect(shape(store)).toEqual(["a", "b", "b", "q", "p*"]);
    });

    it("tells of the picks that join the queue, in queue order, as a move, a drag, a tap, or playback makes them ordinary, and of none that leave it", () => {
      const { store } = playing(["a", "b"], 0);
      const joined: string[][] = [];
      store.on("picksJoined", (entries) => joined.push(entries.map((entry) => entry.item.itemId)));
      const keyOf = (itemId: string) => store.queue.value.find((entry) => entry.item.itemId === itemId)!.key;
      store.addPicks(["p", "q", "r", "s", "t", "u", "v"].map(queued));

      store.removeFromQueue([keyOf("v")]);
      store.trimPicks(5);
      store.dropPicks(["t"]);
      store.addToQueue([queued("s")], "end");
      expect([shape(store), joined]).toEqual([["a", "b", "s", "p*", "q*", "r*"], []]);

      store.requeueEntries([keyOf("q")], "next");
      store.moveInQueue([keyOf("r")], 1);
      expect([shape(store), joined]).toEqual([["a", "r", "q", "b", "s", "p*"], [["q"], ["r"]]]);

      // A tap on a pick plays it in place, so the picks before it join with it, and playback reaching one joins it.
      store.addPicks([queued("w"), queued("x")]);
      store.playEntry(keyOf("x"));
      store.addPicks([queued("y")]);
      store.stepQueue(1);
      store.addPicks([queued("z")]);
      store.clearQueue();
      expect(joined).toEqual([["q"], ["r"], ["p", "w", "x"], ["y"]]);
    });

    it("counts the ordinary entries apart from the picks, and those of them after the playing one", () => {
      const { store } = playing(["a", "b", "c"], 1);
      store.addPicks([queued("p")]);
      expect([store.ordinaryEntries.value.map((entry) => entry.item.itemId), store.ordinaryUnplayed.value]).toEqual([["a", "b", "c"], 1]);
      store.stepQueue(1);
      store.stepQueue(1);
      expect([store.ordinaryEntries.value.map((entry) => entry.item.itemId), store.ordinaryUnplayed.value]).toEqual([["a", "b", "c", "p"], 0]);
    });
  });

  it("takes a title and path for every entry of the item, as new entries the queue's watchers hear", () => {
    const { store } = playing(["a", "b"]);
    store.addToQueue([queued("a")], "end");
    const seen = watch(store);

    store.reviseQueued("a", { title: "Ay", path: "/moved/a.mp4" });
    expect(store.queue.value.map((entry) => [entry.item.title ?? null, entry.item.id])).toEqual([
      ["Ay", "/moved/a.mp4"],
      [null, "/media/b.mp4"],
      ["Ay", "/moved/a.mp4"]
    ]);
    store.reviseQueued("a", { title: null });
    expect(store.queue.value[0]!.item).not.toHaveProperty("title");
    // The same details again change nothing.
    store.reviseQueued("a", { title: null, path: "/moved/a.mp4" });
    expect(seen).toHaveLength(2);
  });
});

describe("the current filter", () => {
  const labels = (store: ReturnType<typeof setup>["store"]) => store.presetMenu.value.entries.map((entry) => entry.label);
  const shore = { ...BEACH, filterState: serializeFilterStateForApi({ ...createDefaultFilterState(), includedTagIds: ["t-shore"] }) };

  it("is the one the profile keeps, with its preset, every field of it, and keeping it again changes nothing", () => {
    const full: FilterState = {
      ...createDefaultFilterState(),
      favoritesMode: "excluded",
      blacklistedMode: "only",
      onlyNeverPlayed: true,
      onlyKnownLoudness: true,
      onlyBrowserPlayable: true,
      audioFilter: 2,
      mediaTypeFilter: 1,
      globalMatchMode: false,
      categoryLocalMatchModes: { "cat-mood": 1 },
      includedTagIds: ["t-beach", "t-sunset"],
      excludedTagIds: ["t-rain"],
      includedSourceIds: ["source-1"],
      minDurationSeconds: 90,
      maxDurationSeconds: 3600
    };
    const first = loaded(MAIN);
    first.store.appliedFilter.value = full;
    first.store.keepFilter();
    expect(first.filters).toEqual([currentFilter(full, null, false)]);

    const again = loaded(MAIN, first.filters[0]);
    expect(again.store.appliedFilter.value).toEqual(full);
    expect(again.store.activePresetId.value).toBeNull();
    again.store.keepFilter();
    expect([again.filters, again.storage.writtenKeys]).toEqual([[], [ACTIVE_KEY]]);
  });

  it("is kept once for each preset pick, as null on Default with the default filter, and not for a pick that changes nothing", () => {
    const { store, filters } = loaded(MAIN);
    store.pickHeaderPreset(FAVORITES.id);
    expect(filters).toEqual([currentFilter({ favoritesMode: "only" }, FAVORITES.id, true)]);
    store.pickHeaderPreset(FAVORITES.id);
    expect(filters).toHaveLength(1);
    store.pickHeaderPreset("");
    expect(filters.slice(1)).toEqual([null]);

    const starred = loaded(MAIN, currentFilter({ onlyNeverPlayed: true }, null, false));
    starred.store.pickHeaderPreset(HEADER_PRESET_STARRED_VALUE);
    expect(starred.filters).toEqual([]);
  });

  it("shows in the dropdown once both it and the presets are there, whichever comes last", () => {
    const { store } = setup();
    store.presets.value = [FAVORITES];
    store.presetsLoaded();
    expect(labels(store)).toEqual(["Loading…"]);
    enterProfile(store, [MAIN], MAIN, profileState({ filter: currentFilter({ favoritesMode: "only" }, FAVORITES.id, true) }));
    expect([labels(store), store.selectedPresetValue()]).toEqual([["Default", "Favorites"], FAVORITES.id]);

    const later = setup().store;
    enterProfile(later, [MAIN], MAIN, profileState({ filter: currentFilter({ favoritesMode: "only" }, FAVORITES.id, true) }));
    expect(labels(later)).toEqual(["Loading…"]);
    later.presets.value = [FAVORITES];
    later.presetsLoaded();
    expect([labels(later), later.selectedPresetValue()]).toEqual([["Default", "Favorites"], FAVORITES.id]);
  });

  it("and a picked preset are read without AND match modes, so a preset saved with a leftover one shows unchanged", () => {
    const leftover = { ...BEACH, filterState: { ...BEACH.filterState, categoryLocalMatchModes: { "cat-places": 0 } } };
    const { store } = loaded(MAIN, currentFilter({ includedTagIds: ["t-beach"], categoryLocalMatchModes: { "cat-places": 0, "cat-mood": 1 } }, null, false), [MAIN], [leftover]);
    expect(store.appliedFilter.value.categoryLocalMatchModes).toEqual({ "cat-mood": 1 });

    store.pickHeaderPreset("preset-beach");
    expect(store.appliedFilter.value.categoryLocalMatchModes).toBeNull();
    expect([labels(store), store.selectedPresetValue()]).toEqual([["Default", "Beach"], "preset-beach"]);
  });

  it("stays as it was while changed, starred, and shows a deleted preset as Default*, keeping its id", () => {
    const starred = loaded(MAIN, currentFilter({ includedTagIds: ["t-beach"], onlyNeverPlayed: true }, BEACH.id, false), [MAIN], [shore]).store;
    expect([starred.appliedFilter.value.includedTagIds, labels(starred)[0]]).toEqual([["t-beach"], "Beach*"]);

    const deleted = loaded(MAIN, currentFilter({ includedTagIds: ["t-beach"] }, BEACH.id, true), [MAIN], [FAVORITES]).store;
    expect([deleted.appliedFilter.value.includedTagIds, labels(deleted)[0], deleted.activePresetId.value]).toEqual([["t-beach"], "Default*", BEACH.id]);

    // A list that has the preset again shows it.
    deleted.presets.value = [BEACH];
    deleted.presetsLoaded();
    expect(deleted.selectedPresetValue()).toBe(BEACH.id);
  });

  it("finds its preset by its id once it is renamed", () => {
    const { store } = loaded(MAIN, currentFilter({ favoritesMode: "only" }, FAVORITES.id, true), [MAIN], [{ ...FAVORITES, name: "Starred" }]);
    expect([labels(store), store.selectedPresetValue()]).toEqual([["Default", "Starred"], FAVORITES.id]);
  });

  it("follows its preset's new filter from reloaded presets, which the server gives the profile too, and tells listeners without a pick", () => {
    const { store, filters } = loaded(MAIN);
    store.pickHeaderPreset(BEACH.id);
    const picked = vi.fn();
    const followed = vi.fn();
    store.on("headerFilterChanged", picked);
    store.on("appliedFilterFollowed", followed);

    expect(store.presetsReloaded([shore], BEACH)).toBe(true);
    expect(store.appliedFilter.value.includedTagIds).toEqual(["t-shore"]);
    expect(store.selectedPresetValue()).toBe("preset-beach");
    expect(followed).toHaveBeenCalledTimes(1);
    expect(picked).not.toHaveBeenCalled();

    // Without another device's change to the active preset, or while the applied filter isn't the preset's own as
    // it was, the filter stays, shown as modified.
    const coast = { ...BEACH, filterState: serializeFilterStateForApi({ ...createDefaultFilterState(), includedTagIds: ["t-coast"] }) };
    expect(store.presetsReloaded([coast], null)).toBe(false);
    expect(store.appliedFilter.value.includedTagIds).toEqual(["t-shore"]);
    expect(labels(store)[0]).toBe("Beach*");
    expect(store.presetsReloaded([coast], BEACH)).toBe(false);
    expect(store.appliedFilter.value.includedTagIds).toEqual(["t-shore"]);
    expect(followed).toHaveBeenCalledTimes(1);
    // Only the pick was kept.
    expect(filters).toHaveLength(1);
  });

  it("is the profile's default filter while it keeps none, as it is then, and follows a new one without keeping it", () => {
    const unplayed = serializeFilterStateForApi({ ...createDefaultFilterState(), onlyNeverPlayed: true });
    const { store, filters } = loaded(KIDS, null, [MAIN, { ...KIDS, defaultFilter: unplayed }]);
    const followed = vi.fn();
    store.on("appliedFilterFollowed", followed);
    expect(store.appliedFilter.value).toEqual({ ...createDefaultFilterState(), onlyNeverPlayed: true });
    expect(store.defaultFilter.value).toEqual(store.appliedFilter.value);
    expect(store.activePresetId.value).toBeNull();

    const favorites = serializeFilterStateForApi({ ...createDefaultFilterState(), favoritesMode: "only" });
    store.takeProfiles([MAIN, { ...KIDS, defaultFilter: favorites }]);
    expect(store.appliedFilter.value).toEqual({ ...createDefaultFilterState(), favoritesMode: "only" });
    expect(followed).toHaveBeenCalledTimes(1);
    expect(filters).toEqual([]);
  });
});

describe("the other kinds of presets", () => {
  const NIGHT: ApiPreset = { id: "preset-night", kind: "settings", name: "Night", values: { "appearance.theme": "dark" } };
  const WILD: ApiPreset = { id: "preset-wild", kind: "randomization", name: "Wild", values: { shuffle: false } };

  it("stay out of the filter presets: the dropdown doesn't list or apply them, and none names a filter", () => {
    const { store, filters } = loaded(MAIN, null, [MAIN], [NIGHT, FAVORITES, WILD, BEACH]);
    expect(store.presets.value).toHaveLength(4);
    expect(store.filterPresets.value.map((preset) => preset.id)).toEqual([FAVORITES.id, BEACH.id]);
    expect(store.shownFilterPresets.value.map((preset) => preset.id)).toEqual([FAVORITES.id, BEACH.id]);
    expect(store.presetMenu.value.entries.map((entry) => entry.label)).toEqual(["Default", "Favorites", "Beach"]);

    store.pickHeaderPreset(BEACH.id);
    store.pickHeaderPreset(NIGHT.id);
    expect([store.appliedFilter.value.includedTagIds, store.selectedPresetValue(), filters.length]).toEqual([["t-beach"], BEACH.id, 1]);

    // Reloaded, with the filter preset changed elsewhere, after the others.
    const shore = { ...BEACH, filterState: serializeFilterStateForApi({ ...createDefaultFilterState(), includedTagIds: ["t-shore"] }) };
    expect(store.presetsReloaded([WILD, NIGHT, shore], BEACH)).toBe(true);
    expect([store.appliedFilter.value.includedTagIds, store.selectedPresetValue()]).toEqual([["t-shore"], BEACH.id]);
  });
});

describe("profiles", () => {
  it("takes a saved profile in place of its old self, or after the others, counting it as a list taken", () => {
    const { store } = loaded(MAIN, null, [MAIN, KIDS]);
    const taken = store.profileListsTaken();
    store.takeSavedProfile({ ...KIDS, name: "Children" });
    store.takeSavedProfile(TRAVEL);
    expect(store.profiles.value!.map((profile) => profile.name)).toEqual(["Main", "Children", "Travel"]);
    expect(store.profileListsTaken()).toBe(taken + 2);
  });

  it("takes a tag catalog change into each profile's default filter, keeping a profile whose filter it leaves as it is", () => {
    const filter = serializeFilterStateForApi({
      ...createDefaultFilterState(),
      includedTagIds: ["t-sun"],
      excludedTagIds: ["t-beach", "t-gone"],
      categoryLocalMatchModes: { places: 1, weather: 1 }
    });
    const { store } = loaded(MAIN, null, [MAIN, { ...KIDS, defaultFilter: filter }, TRAVEL]);
    const before = store.profiles.value!;

    // Beach merged into Shore, the tag of t-gone and the Weather category deleted.
    store.reviseDefaultFilters(
      tagCatalogChange({
        categories: [{ id: "places", name: "Places", sortOrder: 0 }],
        tags: [
          { id: "t-shore", name: "Shore", categoryId: "places" },
          { id: "t-sun", name: "Sun", categoryId: "" }
        ],
        merges: [{ fromId: "t-beach", intoId: "t-shore" }]
      })
    );
    const after = store.profiles.value!;
    expect(after[1]!.defaultFilter).toMatchObject({ includedTagIds: ["t-sun"], excludedTagIds: ["t-shore"], categoryLocalMatchModes: { places: 1 } });
    expect([after[0] === before[0], after[2] === before[2]]).toEqual([true, true]);
  });

  it("takes a deleted category out of tag spread's, saved and held alike, so the options show no change, keeping the held changes", () => {
    const { store } = setup();
    enterProfile(store, [MAIN], MAIN, profileState({ randomization: { spreadByTags: true, tagSpread: "byCategory", spreadCategoryIds: ["people", "places"] } }));
    store.setRandomOptions({ ...store.randomOptionsHeld.value, shuffle: false });

    store.reviseRandomOptions(tagCatalogChange({ categories: [{ id: "people", name: "People", sortOrder: 0 }], tags: [], merges: [] }));
    expect([store.randomOptions.value.spreadCategoryIds, store.randomOptionsHeld.value.spreadCategoryIds]).toEqual([["people"], ["people"]]);
    expect(store.randomOptionsHeld.value).toEqual({ ...store.randomOptions.value, shuffle: false });
  });

  it("enters a profile with its values, filter, and preset together, says which is the first, and keeps nothing for it but the device's profile", () => {
    const { store, storage, kept, filters } = setup();
    store.presets.value = [FAVORITES, BEACH];
    store.presetsLoaded();
    const seen: unknown[] = [];
    const see = (event: string) => seen.push([event, store.activeProfileId.value, store.advanceAfterSeconds.value, store.appliedFilter.value.includedTagIds, store.selectedPresetValue()]);
    store.on("profileRead", () => see("profileRead"));
    store.on("profileSwitched", () => see("profileSwitched"));

    enterProfile(store, [MAIN, KIDS], MAIN, profileState({ settings: { "playback.advanceAfter": 5 } }));
    const beach = profileState({ settings: { "playback.advanceAfter": 20 }, filter: currentFilter({ includedTagIds: ["t-beach"] }, BEACH.id, true) });
    store.enterProfile(KIDS.id, beach);
    store.enterProfile(MAIN.id, profileState());
    expect(seen).toEqual([
      ["profileRead", MAIN.id, 5, [], ""],
      ["profileSwitched", KIDS.id, 20, ["t-beach"], BEACH.id],
      ["profileSwitched", MAIN.id, 10, [], ""]
    ]);
    expect(JSON.parse(storage.values.get(ACTIVE_KEY)!)).toEqual({ id: MAIN.id, name: MAIN.name });
    expect([kept, filters, [...storage.values.keys()]]).toEqual([{ settings: {}, randomization: {} }, [], [ACTIVE_KEY]]);
  });

  it.each([
    ["its remembered profile", KIDS.id, KIDS.id, "profileRead"],
    ["another profile than its remembered one", KIDS.id, MAIN.id, "profileSwitched"],
    ["the default profile, for a device that remembers none,", null, MAIN.id, "profileRead"]
  ])("on the first read, sends the right event as it enters %s", (_what, remembered, entered, event) => {
    const { store } = setup({ saved: remembered === null ? {} : { [ACTIVE_KEY]: JSON.stringify({ id: remembered, name: "Kids" }) } });
    const events: string[] = [];
    store.on("profileRead", () => events.push("profileRead"));
    store.on("profileSwitched", () => events.push("profileSwitched"));
    store.takeProfiles(entered === KIDS.id ? [MAIN, KIDS] : [MAIN]);
    store.enterProfile(entered, profileState());
    expect(events).toEqual([event]);
  });

  it("gives a device without an active profile the default one, and a page load that changes nothing writes nothing more", () => {
    const { store, storage } = setup();
    store.takeProfiles([MAIN, KIDS]);
    expect(store.activeProfileId.value).toBe(MAIN.id);
    expect(JSON.parse(storage.values.get(ACTIVE_KEY)!)).toEqual({ id: MAIN.id, name: MAIN.name });

    const again = setup({ saved: Object.fromEntries(storage.values) });
    enterProfile(again.store, [MAIN, KIDS]);
    expect(again.storage.writtenKeys).toEqual([]);
  });

  it("keeps the active profile's name as the list names it", () => {
    const { store, storage } = loaded(KIDS);
    store.takeProfiles([MAIN, { ...KIDS, name: "Children" }]);
    expect(store.activeProfileName.value).toBe("Children");
    expect(JSON.parse(storage.values.get(ACTIVE_KEY)!)).toEqual({ id: KIDS.id, name: "Children" });
  });

  it("reads an active profile the list lacks as the default profile, as the server does, until the device moves on", () => {
    const { store } = loaded(KIDS);
    expect(store.profileSourceIds.value).toEqual(new Set(["videos"]));

    store.takeProfiles([MAIN, TRAVEL]);
    expect(store.activeProfileId.value).toBe(KIDS.id);
    expect(store.activeProfile.value?.id).toBe(MAIN.id);
    expect(store.profileSourceIds.value).toBeNull();
    expect(store.activeProfileName.value).toBe(KIDS.name);
  });

  it("says when what the active profile shows changes, its sources or the tags and categories it hides, and not for another profile's, a rename, or its presets", () => {
    const { store } = loaded(KIDS);
    const changed = vi.fn();
    store.on("profileViewChanged", changed);

    store.takeProfiles([MAIN, { ...KIDS, name: "Children", hiddenPresetIds: [BEACH.id] }, { ...TRAVEL, followsAllSources: false, sourceIds: ["photos"] }]);
    expect(changed).not.toHaveBeenCalled();
    store.takeProfiles([MAIN, { ...KIDS, sourceIds: ["videos", "photos"] }, TRAVEL]);
    expect(changed).toHaveBeenCalledTimes(1);
    expect(store.profileSourceIds.value).toEqual(new Set(["videos", "photos"]));
    store.takeProfiles([MAIN, { ...KIDS, followsAllSources: true, sourceIds: [] }, TRAVEL]);
    expect(changed).toHaveBeenCalledTimes(2);
    expect(store.profileSourceIds.value).toBeNull();
    store.takeProfiles([MAIN, { ...KIDS, followsAllSources: true, sourceIds: [], hiddenTagIds: ["t-beach"] }, TRAVEL]);
    expect(changed).toHaveBeenCalledTimes(3);
    store.takeProfiles([MAIN, { ...KIDS, followsAllSources: true, sourceIds: [], hiddenTagIds: ["t-beach"], hiddenCategoryIds: ["places"] }, TRAVEL]);
    expect(changed).toHaveBeenCalledTimes(4);
  });

  it("keeps what a profile added later would hide from each whole list, through a saved profile's answer", () => {
    const { store } = loaded(MAIN);
    expect(store.newProfiles.value).toBeNull();
    const hides = { hiddenTagIds: ["t-beach"], hiddenCategoryIds: [], hiddenPresetIds: [BEACH.id], hiddenPlaylistIds: [] };
    store.takeProfiles([MAIN, KIDS], hides);
    store.takeSavedProfile({ ...KIDS, name: "Children" });
    expect(store.newProfiles.value).toEqual(hides);
  });

  it("lists only the presets the active profile shows, and shows a remembered preset it hides as Default*, its filter kept", () => {
    const { store } = loaded(KIDS, currentFilter({ includedTagIds: ["t-beach"] }, BEACH.id, true), [MAIN, { ...KIDS, hiddenPresetIds: [BEACH.id] }, TRAVEL]);
    expect(store.shownFilterPresets.value.map((preset) => preset.id)).toEqual([FAVORITES.id]);
    expect(store.presetMenu.value.entries.map((entry) => entry.label)).toEqual(["Default*", "Default", "Favorites"]);
    expect(store.appliedFilter.value.includedTagIds).toEqual(["t-beach"]);

    store.enterProfile(MAIN.id, profileState());
    expect(store.presetMenu.value.entries.map((entry) => entry.label)).toEqual(["Default", "Favorites", "Beach"]);
  });

  it("applies a preset with its conditions on hidden tags, counts it without them, and names it unmodified once applied without them", () => {
    const SUNNY = {
      id: "preset-sunny",
      kind: "filter" as const,
      name: "Sunny beach",
      filterState: serializeFilterStateForApi({ ...createDefaultFilterState(), includedTagIds: ["t-beach", "t-sun"], categoryLocalMatchModes: { weather: 1 } })
    };
    const { store } = loaded(KIDS, null, [MAIN, { ...KIDS, hiddenCategoryIds: ["weather"] }, TRAVEL]);
    store.tagCatalog.value = { categories: [], tags: [{ id: "t-beach", name: "Beach", categoryId: "places" }, { id: "t-sun", name: "Sun", categoryId: "weather" }] };
    store.presets.value = [FAVORITES, SUNNY];
    store.presetsLoaded();
    store.pickHeaderPreset(SUNNY.id);
    expect(store.appliedFilter.value.includedTagIds).toEqual(["t-beach", "t-sun"]);
    expect(store.shownApplied.value.includedTagIds).toEqual(["t-beach"]);
    expect(store.shownApplied.value.categoryLocalMatchModes).toBeNull();

    // The Filter tab's Apply applies the filter as the profile shows it, which still names the preset.
    store.appliedFilter.value = store.shownApplied.value;
    store.syncHeaderPresets();
    expect(store.presetMenu.value.selectedValue).toBe(SUNNY.id);
  });

  it("names a preset unmodified once the tag catalog that places a hidden category's tags loads, and keeps it so", () => {
    const SUNNY = {
      id: "preset-sunny",
      kind: "filter" as const,
      name: "Sunny beach",
      filterState: serializeFilterStateForApi({ ...createDefaultFilterState(), includedTagIds: ["t-beach", "t-sun"] })
    };
    const { store, filters } = loaded(KIDS, null, [MAIN, { ...KIDS, hiddenCategoryIds: ["weather"] }, TRAVEL]);
    store.presets.value = [FAVORITES, SUNNY];
    store.presetsLoaded();
    // The Filter tab's Apply of Sunny beach as Kids shows it, without Sun.
    store.appliedFilter.value = { ...createDefaultFilterState(), includedTagIds: ["t-beach"] };
    store.activePresetId.value = SUNNY.id;
    store.syncHeaderPresets();
    expect(store.presetMenu.value.selectedValue).toBe(HEADER_PRESET_STARRED_VALUE);

    store.tagCatalog.value = { categories: [], tags: [{ id: "t-beach", name: "Beach", categoryId: "places" }, { id: "t-sun", name: "Sun", categoryId: "weather" }] };
    expect(store.presetMenu.value.selectedValue).toBe(SUNNY.id);
    store.keepFilter();
    expect(filters).toEqual([currentFilter({ includedTagIds: ["t-beach"] }, SUNNY.id, true)]);
  });

  it("takes the active preset's change to what the active profile hides without following it, so a tag shown again brings the new condition", () => {
    const SUNNY = {
      id: "preset-sunny",
      kind: "filter" as const,
      name: "Sunny beach",
      filterState: serializeFilterStateForApi({ ...createDefaultFilterState(), includedTagIds: ["t-beach", "t-sun"] })
    };
    const hiding = { ...KIDS, hiddenTagIds: ["t-sun"] };
    const { store } = loaded(KIDS, null, [MAIN, hiding, TRAVEL]);
    store.presets.value = [FAVORITES, SUNNY];
    store.presetsLoaded();
    // The Filter tab's Apply of Sunny beach as Kids shows it, without Sun.
    store.appliedFilter.value = { ...createDefaultFilterState(), includedTagIds: ["t-beach"] };
    store.activePresetId.value = SUNNY.id;
    const followed = vi.fn();
    store.on("appliedFilterFollowed", followed);

    // Renamed on another device, then changed only in its condition on Sun, which Kids hides: the applied filter takes
    // each as the preset has it, without following.
    expect(store.presetsReloaded([FAVORITES, { ...SUNNY, name: "Sunny" }], SUNNY)).toBe(false);
    expect(store.appliedFilter.value.includedTagIds).toEqual(["t-beach", "t-sun"]);
    const rainy = { ...SUNNY, filterState: serializeFilterStateForApi({ ...createDefaultFilterState(), includedTagIds: ["t-beach"], excludedTagIds: ["t-sun"] }) };
    expect(store.presetsReloaded([FAVORITES, rainy], { ...SUNNY, name: "Sunny" })).toBe(false);
    expect(store.appliedFilter.value).toMatchObject({ includedTagIds: ["t-beach"], excludedTagIds: ["t-sun"] });
    expect(store.shownApplied.value).toMatchObject({ includedTagIds: ["t-beach"], excludedTagIds: [] });
    expect(followed).not.toHaveBeenCalled();

    // Kids shows Sun again: the applied filter is the preset's new one, unmodified.
    store.takeProfiles([MAIN, KIDS, TRAVEL]);
    expect(store.shownApplied.value.excludedTagIds).toEqual(["t-sun"]);
    expect(store.presetMenu.value.selectedValue).toBe(SUNNY.id);

    // A change Kids sees is followed.
    const shore = { ...SUNNY, filterState: serializeFilterStateForApi({ ...createDefaultFilterState(), includedTagIds: ["t-shore"] }) };
    expect(store.presetsReloaded([FAVORITES, shore], rainy)).toBe(true);
    expect(store.appliedFilter.value.includedTagIds).toEqual(["t-shore"]);
    expect(followed).toHaveBeenCalledTimes(1);
  });

  it("names a preset unmodified while its sources differ only by those the active profile hides", () => {
    const BOTH = {
      id: "preset-both",
      kind: "filter" as const,
      name: "Both sources",
      filterState: serializeFilterStateForApi({ ...createDefaultFilterState(), onlyNeverPlayed: true, includedSourceIds: ["videos", "photos"] })
    };
    const { store } = loaded(KIDS);
    store.presets.value = [FAVORITES, BOTH];
    store.presetsLoaded();
    store.appliedFilter.value = { ...createDefaultFilterState(), onlyNeverPlayed: true };
    store.syncHeaderPresets();
    expect(store.presetMenu.value.selectedValue).toBe(BOTH.id);

    store.enterProfile(MAIN.id, profileState());
    store.appliedFilter.value = { ...createDefaultFilterState(), onlyNeverPlayed: true };
    store.syncHeaderPresets();
    expect(store.presetMenu.value.selectedValue).toBe(HEADER_PRESET_STARRED_VALUE);
  });
});
