import { describe, expect, it, vi } from "vitest";
import { createDefaultFilterState, HEADER_PRESET_STARRED_VALUE, serializeFilterStateForApi } from "../filter/filterStateModel";
import type { Profile } from "../profiles/profileModel";
import { createAppStore, type AppStoreOptions, type PlayingItem } from "../state/appStore";
import { DEFAULT_RANDOM_OPTIONS } from "../random/randomOptions";
import { createDeviceStore } from "../state/deviceStore";
import { memoryStorage } from "./memoryStorage";
import { KIDS_PROFILE, MAIN_PROFILE, TRAVEL_PROFILE } from "./profileFixtures";

const FAVORITES = {
  id: "preset-favorites",
  name: "Favorites",
  filterState: { ...createDefaultFilterState(), favoritesMode: "only" as const }
};

function setup(options: Partial<AppStoreOptions> & { saved?: Record<string, string> } = {}) {
  const storage = memoryStorage(options.saved);
  const relayed: string[] = [];
  let now = 1_000;
  const store = createAppStore({
    identity: { clientId: "client-1", sessionId: "session-1", clientType: "web", deviceName: "Web Browser" },
    relay: (_level, message) => relayed.push(message),
    now: () => now,
    ...options,
    device: options.device ?? createDeviceStore(storage)
  });
  return {
    store,
    storage,
    relayed,
    advance(ms: number) {
      now += ms;
    }
  };
}

describe("createAppStore", () => {
  it("starts with the saved Advance after, autoplay settings, Play behavior, and random pick options, and the defaults when they are missing or invalid", () => {
    const savedOptions = { ...DEFAULT_RANDOM_OPTIONS, shuffle: false, rememberPlaysForDays: null, favorHigherRated: true };
    const saved = setup({
      saved: {
        "rr_device.playback.advanceAfter": "3600",
        "rr_device.playback.autoplayMode": '"timer"',
        "rr_device.playback.loopStopsAutoplay": "false",
        "rr_device.playback.playBehavior": '"jump"',
        "rr_device.randomization.options": JSON.stringify(savedOptions)
      }
    }).store;
    expect(saved.advanceAfterSeconds.value).toBe(3600);
    expect(saved.autoplayMode.value).toBe("timer");
    expect(saved.loopStopsAutoplay.value).toBe(false);
    expect(saved.playBehavior.value).toBe("jump");
    expect(saved.randomOptions.value).toEqual(savedOptions);

    const invalid = setup({
      saved: {
        "rr_device.playback.advanceAfter": "3601",
        "rr_device.playback.autoplayMode": '"keep"',
        "rr_device.playback.loopStopsAutoplay": '"no"',
        "rr_device.playback.playBehavior": '"after"',
        "rr_device.randomization.options": '"SpreadMode"'
      }
    }).store;
    expect(invalid.advanceAfterSeconds.value).toBe(10);
    expect(invalid.autoplayMode.value).toBe("normal");
    expect(invalid.loopStopsAutoplay.value).toBe(true);
    expect(invalid.playBehavior.value).toBe("insert");
    expect(invalid.randomOptions.value).toEqual(DEFAULT_RANDOM_OPTIONS);

    const empty = setup().store;
    expect(empty.advanceAfterSeconds.value).toBe(10);
    expect(empty.autoplayMode.value).toBe("normal");
    expect(empty.loopStopsAutoplay.value).toBe(true);
    expect(empty.playBehavior.value).toBe("insert");
    expect(empty.randomOptions.value).toEqual(DEFAULT_RANDOM_OPTIONS);
    expect(empty.randomCycle.value).toBeNull();
    expect(empty.presetMenu.value).toEqual({ entries: [{ label: "Loading…", value: "" }], selectedValue: "", message: true });
  });

  it("saves Advance after from 1 to 3600 seconds on this device, tells listeners, and ignores anything else", () => {
    const { store, storage } = setup();
    const changed = vi.fn();
    store.on("advanceAfterChanged", changed);

    store.setAdvanceAfter(1);
    store.setAdvanceAfter(3600);
    expect(store.advanceAfterSeconds.value).toBe(3600);
    expect(storage.values.get("rr_device.playback.advanceAfter")).toBe("3600");
    expect(changed).toHaveBeenCalledTimes(2);

    for (const invalid of [0, 3601, 1.5, Number.NaN]) {
      store.setAdvanceAfter(invalid);
    }
    expect(store.advanceAfterSeconds.value).toBe(3600);
    expect(storage.values.get("rr_device.playback.advanceAfter")).toBe("3600");
    expect(changed).toHaveBeenCalledTimes(2);
  });

  it("saves the autoplay mode and Loop stops autoplay on this device, and tells listeners", () => {
    const { store, storage } = setup();
    const changed = vi.fn();
    store.on("autoplaySettingsChanged", changed);

    store.setAutoplayMode("timer");
    store.setLoopStopsAutoplay(false);
    expect([store.autoplayMode.value, store.loopStopsAutoplay.value]).toEqual(["timer", false]);
    expect(storage.values.get("rr_device.playback.autoplayMode")).toBe('"timer"');
    expect(storage.values.get("rr_device.playback.loopStopsAutoplay")).toBe("false");
    expect(changed).toHaveBeenCalledTimes(2);
  });

  it("saves Play behavior on this device, under its own key only", () => {
    const { store, storage } = setup();
    store.setPlayBehavior("jump");
    expect(store.playBehavior.value).toBe("jump");
    expect(storage.values.get("rr_device.playback.playBehavior")).toBe('"jump"');
    expect(storage.writtenKeys).toEqual(["rr_device.playback.playBehavior"]);

    const kept = setup({ saved: Object.fromEntries(storage.values) }).store;
    expect(kept.playBehavior.value).toBe("jump");
  });

  it("starts Loop and Autoplay as kept on this device, off by default, and keeps each change", () => {
    const fresh = setup();
    expect(fresh.store.loop.value).toBe(false);
    expect(fresh.store.autoplay.value).toBe(false);

    fresh.store.setLoop(true);
    fresh.store.setAutoplay(true);
    expect(fresh.storage.values.get("rr_device.player.loop")).toBe("true");
    expect(fresh.storage.values.get("rr_device.player.autoplay")).toBe("true");

    const kept = setup({ saved: Object.fromEntries(fresh.storage.values) }).store;
    expect(kept.loop.value).toBe(true);
    expect(kept.autoplay.value).toBe(true);

    kept.setLoop(false);
    expect(kept.loop.value).toBe(false);
  });

  it("saves the random pick options on this device, under the device's own key only", () => {
    const { store, storage } = setup();
    const options = { ...DEFAULT_RANDOM_OPTIONS, spreadByTags: true, tagSpread: "byCategory" as const, spreadCategoryIds: ["people"] };
    store.setRandomOptions(options);
    expect(store.randomOptions.value).toEqual(options);
    expect(JSON.parse(storage.values.get("rr_device.randomization.options")!)).toEqual(options);
    expect(storage.writtenKeys).toEqual(["rr_device.randomization.options"]);

    const kept = setup({ saved: Object.fromEntries(storage.values) }).store;
    expect(kept.randomOptions.value).toEqual(options);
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

  it("lists None and the presets, and selects the preset that matches the applied filter", () => {
    const { store } = setup();
    store.presets.value = [FAVORITES];
    store.syncHeaderPresets();
    expect(store.presetMenu.value).toEqual({
      entries: [
        { label: "None", value: "" },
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
    expect(store.presetMenu.value.entries[0]).toEqual({ label: "None*", value: HEADER_PRESET_STARRED_VALUE });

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

  it("adds a random pick, or with Jump a file played from the library, at the end of history from anywhere in it, keeping every entry", () => {
    const { store } = setup();
    const item = (itemId: string): PlayingItem => ({
      id: `/media/${itemId}.mp4`,
      itemId,
      displayName: `${itemId}.mp4`,
      mediaType: "video",
      mediaUrl: `/api/media/${itemId}`,
      isFavorite: false,
      isBlacklisted: false,
      rating: null
    });

    store.appendHistory(item("a"));
    store.appendHistory(item("b"));
    store.appendHistory(item("c"));
    expect(store.stepHistory(1)).toBe(false);
    expect(store.stepHistory(-1)).toBe(true);
    expect(store.stepHistory(-1)).toBe(true);
    expect(store.current.value?.itemId).toBe("a");
    expect(store.stepHistory(-1)).toBe(false);

    store.appendHistory(item("d"));
    expect(store.history.value.map((entry) => entry.itemId)).toEqual(["a", "b", "c", "d"]);
    expect(store.historyIndex.value).toBe(3);
    expect(store.current.value?.itemId).toBe("d");
    expect(store.stepHistory(-1)).toBe(true);
    expect(store.current.value?.itemId).toBe("c");
  });

  it("inserts a random pick, or with Insert a file played from the library, right after the playing entry, keeping the entries after it", () => {
    const { store } = setup();
    const item = (itemId: string): PlayingItem => ({
      id: `/media/${itemId}.mp4`,
      itemId,
      displayName: `${itemId}.mp4`,
      mediaType: "video",
      mediaUrl: `/api/media/${itemId}`,
      isFavorite: false,
      isBlacklisted: false,
      rating: null
    });

    store.insertHistory(item("a"));
    expect(store.history.value.map((entry) => entry.itemId)).toEqual(["a"]);
    expect(store.historyIndex.value).toBe(0);
    store.appendHistory(item("b"));
    store.appendHistory(item("c"));
    expect(store.stepHistory(-1)).toBe(true);
    expect(store.stepHistory(-1)).toBe(true);

    store.insertHistory(item("d"));
    expect(store.history.value.map((entry) => entry.itemId)).toEqual(["a", "d", "b", "c"]);
    expect(store.historyIndex.value).toBe(1);
    expect(store.current.value?.itemId).toBe("d");
    expect(store.stepHistory(1)).toBe(true);
    expect(store.current.value?.itemId).toBe("b");

    // At the end of the history, Insert adds at the end, as Jump does.
    expect(store.stepHistory(1)).toBe(true);
    store.insertHistory(item("e"));
    expect(store.history.value.map((entry) => entry.itemId)).toEqual(["a", "d", "b", "c", "e"]);
    expect(store.historyIndex.value).toBe(4);
  });

  it("does not step through history before anything plays", () => {
    const { store } = setup();
    expect(store.stepHistory(1)).toBe(false);
    expect(store.stepHistory(-1)).toBe(false);
    expect(store.current.value).toBeNull();
  });
});

const MAIN = MAIN_PROFILE;
const KIDS = KIDS_PROFILE;
const TRAVEL = TRAVEL_PROFILE;

const FILTERS_KEY = "rr_device.filter.appliedByProfile";
const ACTIVE_KEY = "rr_device.profiles.active";

/** A remembered filter as the device keeps it. */
function rememberedRecord(filter: Partial<ReturnType<typeof createDefaultFilterState>>, presetId: string | null, unchanged: boolean) {
  return { filter: serializeFilterStateForApi({ ...createDefaultFilterState(), ...filter }), presetId, unchanged };
}

/** The device's memory of `records`, by profile id, with the active profile `active`. */
function savedProfiles(active: Profile, records: Record<string, ReturnType<typeof rememberedRecord>>): Record<string, string> {
  return { [ACTIVE_KEY]: JSON.stringify({ id: active.id, name: active.name }), [FILTERS_KEY]: JSON.stringify(records) };
}

/** The remembered filter of the profile with `id`, as the device keeps it now. */
function rememberedOf(storage: { values: Map<string, string> }, id: string): any {
  const raw = storage.values.get(FILTERS_KEY);
  return raw === undefined ? undefined : JSON.parse(raw)[id];
}

describe("remembered filter", () => {
  const KEY = FILTERS_KEY;
  const BEACH = {
    id: "preset-beach",
    name: "Beach",
    filterState: serializeFilterStateForApi({ ...createDefaultFilterState(), selectedTags: ["Beach"] })
  };

  function remembered(storage: { values: Map<string, string> }): any {
    return rememberedOf(storage, MAIN.id);
  }

  /** The default profile's remembered filter, kept as the device keeps it, as `setup`'s saved values. */
  function record(filter: Partial<ReturnType<typeof createDefaultFilterState>>, presetId: string | null, unchanged: boolean) {
    return savedProfiles(MAIN, { [MAIN.id]: rememberedRecord(filter, presetId, unchanged) });
  }

  /** Sets up a store whose profile list, Main alone, has loaded, so the device's memory can be written. */
  function setupLoaded(options: Parameters<typeof setup>[0] = {}) {
    const loaded = setup(options);
    loaded.store.takeProfiles([MAIN]);
    return loaded;
  }

  it("keeps the applied filter and its preset, round trip, and writes only when they change", () => {
    const first = setupLoaded();
    first.store.presets.value = [FAVORITES];
    first.store.presetsLoaded();
    expect(remembered(first.storage)).toBeUndefined();

    const full = {
      ...createDefaultFilterState(),
      favoritesMode: "excluded" as const,
      blacklistedMode: "only" as const,
      onlyNeverPlayed: true,
      onlyKnownLoudness: true,
      onlyBrowserPlayable: true,
      audioFilter: 2 as const,
      mediaTypeFilter: 1 as const,
      globalMatchMode: false,
      categoryLocalMatchModes: { "cat-mood": 1 as const },
      selectedTags: ["Beach", "Sunset"],
      excludedTags: ["Rain"],
      includedSourceIds: ["source-1"],
      minDurationSeconds: 90,
      maxDurationSeconds: 3600
    };
    first.store.appliedFilter.value = full;
    first.store.syncHeaderPresets();
    expect(remembered(first.storage)).toMatchObject({ presetId: null, unchanged: false });

    const again = setup({ saved: Object.fromEntries(first.storage.values) });
    expect(again.store.appliedFilter.value).toEqual(full);
    expect(again.store.activePresetId.value).toBeNull();

    // Nothing is written while presets and profiles load, nor when they bring back the remembered preset unchanged.
    const saved = record({ favoritesMode: "only" }, "preset-favorites", true);
    const quiet = setupLoaded({ saved });
    expect(quiet.storage.writtenKeys).toEqual([]);
    quiet.store.presets.value = [FAVORITES];
    quiet.store.presetsLoaded();
    expect(quiet.storage.writtenKeys).toEqual([]);
    expect(quiet.storage.values.get(KEY)).toBe(saved[KEY]);
  });

  it("writes one record for each preset pick", () => {
    const { store, storage } = setupLoaded();
    store.presets.value = [FAVORITES];
    store.presetsLoaded();
    const writes = () => storage.writtenKeys.filter((key) => key === KEY).length;

    store.pickHeaderPreset(FAVORITES.id);
    expect(writes()).toBe(1);
    expect(remembered(storage)).toMatchObject({ presetId: "preset-favorites", unchanged: true });

    // None on the default filter keeps no record.
    store.pickHeaderPreset("");
    expect(writes()).toBe(2);
    expect(remembered(storage)).toBeUndefined();
  });

  it("keeps the remembered preset to apply again on a later load when presets never load", () => {
    const first = setupLoaded({ saved: record({ selectedTags: ["Beach"] }, "preset-beach", true) });
    first.store.showPresetMenuMessage("Error loading presets");
    expect(first.storage.writtenKeys).toEqual([]);

    const again = setup({ saved: Object.fromEntries(first.storage.values) });
    again.store.presets.value = [{ ...BEACH, filterState: serializeFilterStateForApi({ ...createDefaultFilterState(), selectedTags: ["Shore"] }) }];
    again.store.presetsLoaded();
    expect(again.store.appliedFilter.value.selectedTags).toEqual(["Shore"]);
    expect(again.store.selectedPresetValue()).toBe("preset-beach");
  });

  it("reads a record it can't use as the default filter on None", () => {
    const active = JSON.stringify({ id: MAIN.id, name: MAIN.name });
    for (const raw of ["{", "[]", JSON.stringify({ [MAIN.id]: { filter: {}, preset: 3, unchanged: true } })]) {
      const { store } = setup({ saved: { [ACTIVE_KEY]: active, [KEY]: raw } });
      expect(store.appliedFilter.value).toEqual(createDefaultFilterState());
      expect(store.activePresetId.value).toBeNull();
    }
  });

  it("reads a remembered filter and a picked preset without AND match modes, so a preset saved with a leftover one shows unchanged", () => {
    const { store } = setup({
      saved: record({ selectedTags: ["Beach"], categoryLocalMatchModes: { "cat-places": 0, "cat-mood": 1 } }, null, false)
    });
    expect(store.appliedFilter.value.categoryLocalMatchModes).toEqual({ "cat-mood": 1 });

    const leftover = {
      ...BEACH,
      filterState: { ...BEACH.filterState, categoryLocalMatchModes: { "cat-places": 0 } }
    };
    store.presets.value = [leftover];
    store.presetsLoaded();
    store.pickHeaderPreset("preset-beach");
    expect(store.appliedFilter.value.categoryLocalMatchModes).toBeNull();
    expect(store.presetMenu.value.entries.map((entry) => entry.label)).toEqual(["None", "Beach"]);
    expect(store.selectedPresetValue()).toBe("preset-beach");
  });

  it("applies a remembered preset's own filter again as the server has it now, so a tag renamed elsewhere follows", () => {
    const { store, storage } = setupLoaded({ saved: record({ selectedTags: ["Beach"] }, "preset-beach", true) });
    const changed = vi.fn();
    store.on("headerFilterChanged", changed);
    expect(store.appliedFilter.value.selectedTags).toEqual(["Beach"]);

    store.presets.value = [{ ...BEACH, filterState: serializeFilterStateForApi({ ...createDefaultFilterState(), selectedTags: ["Shore"] }) }];
    store.presetsLoaded();
    expect(store.appliedFilter.value.selectedTags).toEqual(["Shore"]);
    expect(store.presetMenu.value.entries.map((entry) => entry.label)).toEqual(["None", "Beach"]);
    expect(store.selectedPresetValue()).toBe("preset-beach");
    expect(changed).toHaveBeenCalledTimes(1);
    expect(remembered(storage)).toMatchObject({ presetId: "preset-beach", unchanged: true, filter: { selectedTags: ["Shore"] } });

    // Only the first load applies it again; later loads leave the filter to the user.
    store.presets.value = [{ ...BEACH, filterState: serializeFilterStateForApi({ ...createDefaultFilterState(), selectedTags: ["Coast"] }) }];
    store.presetsLoaded();
    expect(store.appliedFilter.value.selectedTags).toEqual(["Shore"]);
    expect(store.presetMenu.value.entries[0]!.label).toBe("Beach*");
  });

  it("keeps a remembered changed filter as it was, starred, and shows a deleted preset as None*, keeping its id", () => {
    const starred = setup({ saved: record({ selectedTags: ["Beach"], onlyNeverPlayed: true }, "preset-beach", false) });
    starred.store.presets.value = [{ ...BEACH, filterState: serializeFilterStateForApi({ ...createDefaultFilterState(), selectedTags: ["Shore"] }) }];
    starred.store.presetsLoaded();
    expect(starred.store.appliedFilter.value.selectedTags).toEqual(["Beach"]);
    expect(starred.store.presetMenu.value.entries[0]!.label).toBe("Beach*");

    const deleted = setup({ saved: record({ selectedTags: ["Beach"] }, "preset-beach", true) });
    deleted.store.presets.value = [FAVORITES];
    deleted.store.presetsLoaded();
    expect(deleted.store.appliedFilter.value.selectedTags).toEqual(["Beach"]);
    expect(deleted.store.presetMenu.value.entries[0]!.label).toBe("None*");
    expect(deleted.store.activePresetId.value).toBe("preset-beach");
  });

  it("keeps the active preset through a list that lacks it, so a modified preset shows starred once a list has it again", () => {
    const { store } = setup({ saved: record({ selectedTags: ["Beach"], onlyNeverPlayed: true }, "preset-beach", false) });
    store.presets.value = [];
    store.presetsLoaded();
    expect(store.presetMenu.value.entries[0]!.label).toBe("None*");

    store.presets.value = [BEACH];
    store.presetsLoaded();
    expect(store.presetMenu.value.entries[0]!.label).toBe("Beach*");
    expect(store.activePresetId.value).toBe("preset-beach");
  });

  it("finds a remembered preset renamed elsewhere by its id", () => {
    const { store } = setup({ saved: record({ favoritesMode: "only" }, "preset-favorites", true) });
    store.presets.value = [{ ...FAVORITES, name: "Starred" }];
    store.presetsLoaded();
    expect(store.selectedPresetValue()).toBe("preset-favorites");
    expect(store.presetMenu.value.entries.map((entry) => entry.label)).toEqual(["None", "Starred"]);
    expect(store.activePresetId.value).toBe("preset-favorites");
  });

  it("doesn't apply the remembered preset again once another filter applied before presets loaded", () => {
    const { store } = setup({ saved: record({ selectedTags: ["Beach"] }, "preset-beach", true) });
    store.appliedFilter.value = { ...createDefaultFilterState(), onlyNeverPlayed: true };
    store.activePresetId.value = null;
    store.presets.value = [{ ...BEACH, filterState: serializeFilterStateForApi({ ...createDefaultFilterState(), selectedTags: ["Shore"] }) }];
    store.presetsLoaded();
    expect(store.appliedFilter.value).toEqual({ ...createDefaultFilterState(), onlyNeverPlayed: true });
  });

  it("follows the active preset's new filter from reloaded presets, writing one record, and tells listeners without a pick", () => {
    const { store, storage } = setupLoaded();
    store.presets.value = [BEACH];
    store.presetsLoaded();
    store.pickHeaderPreset(BEACH.id);
    const writes = () => storage.writtenKeys.filter((key) => key === KEY).length;
    expect(writes()).toBe(1);
    const picked = vi.fn();
    const followed = vi.fn();
    store.on("headerFilterChanged", picked);
    store.on("appliedFilterFollowed", followed);

    const shore = { ...BEACH, filterState: serializeFilterStateForApi({ ...createDefaultFilterState(), selectedTags: ["Shore"] }) };
    expect(store.presetsReloaded([shore], BEACH)).toBe(true);
    expect(store.appliedFilter.value.selectedTags).toEqual(["Shore"]);
    expect(store.selectedPresetValue()).toBe("preset-beach");
    expect(writes()).toBe(2);
    expect(remembered(storage)).toMatchObject({ presetId: "preset-beach", unchanged: true, filter: { selectedTags: ["Shore"] } });
    expect(followed).toHaveBeenCalledTimes(1);
    expect(picked).not.toHaveBeenCalled();

    // Without another device's change to the active preset, or while the applied filter isn't the preset's own as
    // it was, the filter stays, shown as modified.
    const coast = { ...BEACH, filterState: serializeFilterStateForApi({ ...createDefaultFilterState(), selectedTags: ["Coast"] }) };
    expect(store.presetsReloaded([coast], null)).toBe(false);
    expect(store.appliedFilter.value.selectedTags).toEqual(["Shore"]);
    expect(store.presetMenu.value.entries[0]!.label).toBe("Beach*");
    expect(store.presetsReloaded([coast], BEACH)).toBe(false);
    expect(store.appliedFilter.value.selectedTags).toEqual(["Shore"]);
    expect(followed).toHaveBeenCalledTimes(1);
  });
});

describe("profiles", () => {
  const BEACH = {
    id: "preset-beach",
    name: "Beach",
    filterState: serializeFilterStateForApi({ ...createDefaultFilterState(), selectedTags: ["Beach"] })
  };

  /** A store on `active` with `records`, whose presets and profile list have loaded. */
  function loaded(active: Profile, records: Record<string, ReturnType<typeof rememberedRecord>>, profiles: Profile[] = [MAIN, KIDS, TRAVEL]) {
    const result = setup({ saved: savedProfiles(active, records) });
    result.store.presets.value = [FAVORITES, BEACH];
    result.store.presetsLoaded();
    result.store.takeProfiles(profiles);
    return result;
  }

  it("keeps no record for a profile on None with its default filter, so another device's new default reaches it after a switch and a reload", () => {
    const { store, storage } = loaded(KIDS, {});
    store.pickHeaderPreset(BEACH.id);
    expect(rememberedOf(storage, KIDS.id)).toMatchObject({ presetId: BEACH.id });
    store.pickHeaderPreset("");
    expect(rememberedOf(storage, KIDS.id)).toBeUndefined();

    // Another device changes Kids' default filter while this device shows Main.
    store.enterProfile(MAIN.id);
    const unplayed = { ...createDefaultFilterState(), onlyNeverPlayed: true };
    const changed = [MAIN, { ...KIDS, defaultFilter: serializeFilterStateForApi(unplayed) }, TRAVEL];
    store.takeProfiles(changed);
    store.enterProfile(KIDS.id);
    expect(store.appliedFilter.value).toEqual(unplayed);
    expect(store.presetMenu.value.entries[0]!.label).toBe("None");

    const again = setup({ saved: Object.fromEntries(storage.values) });
    again.store.presets.value = [FAVORITES, BEACH];
    again.store.presetsLoaded();
    again.store.takeProfiles(changed);
    expect(again.store.appliedFilter.value).toEqual(unplayed);
  });

  it("takes a saved profile in place of its old self, or after the others, counting it as a list taken", () => {
    const { store } = loaded(MAIN, {}, [MAIN, KIDS]);
    const taken = store.profileListsTaken();
    store.takeSavedProfile({ ...KIDS, name: "Children" });
    store.takeSavedProfile(TRAVEL);
    expect(store.profiles.value!.map((profile) => profile.name)).toEqual(["Main", "Children", "Travel"]);
    expect(store.profileListsTaken()).toBe(taken + 2);
  });

  it("takes a renamed tag into each profile's default filter and each profile's remembered filter", () => {
    const leavesOutBeach = serializeFilterStateForApi({ ...createDefaultFilterState(), excludedTags: ["Beach"] });
    const { store, storage } = loaded(MAIN, { [KIDS.id]: rememberedRecord({ selectedTags: ["Beach"] }, null, false) }, [MAIN, { ...KIDS, defaultFilter: leavesOutBeach }, TRAVEL]);
    const rename = (tags: string[]) => {
      const at = tags.indexOf("Beach");
      if (at >= 0) tags[at] = "Shore";
      return at >= 0;
    };

    store.reviseFilterTags((selected, excluded) => rename(selected) || rename(excluded));
    expect(rememberedOf(storage, KIDS.id).filter.selectedTags).toEqual(["Shore"]);
    expect(store.profiles.value!.find((profile) => profile.id === KIDS.id)!.defaultFilter!.excludedTags).toEqual(["Shore"]);
    store.enterProfile(KIDS.id);
    expect(store.appliedFilter.value.selectedTags).toEqual(["Shore"]);
  });

  it("keeps each profile's filter apart, and a switch applies the new profile's filter and preset together", () => {
    const { store, storage } = loaded(MAIN, { [KIDS.id]: rememberedRecord({ onlyNeverPlayed: true }, null, false) });
    const switched = vi.fn();
    store.on("profileSwitched", switched);
    store.pickHeaderPreset(FAVORITES.id);
    expect(rememberedOf(storage, MAIN.id)).toMatchObject({ presetId: FAVORITES.id, unchanged: true });

    store.enterProfile(KIDS.id);
    expect(store.activeProfileId.value).toBe(KIDS.id);
    expect(store.appliedFilter.value).toEqual({ ...createDefaultFilterState(), onlyNeverPlayed: true });
    expect(store.presetMenu.value.entries[0]!.label).toBe("None*");
    expect(switched).toHaveBeenCalledTimes(1);
    // Neither profile's record took the other's filter.
    expect(rememberedOf(storage, MAIN.id)).toMatchObject({ presetId: FAVORITES.id, unchanged: true });
    expect(rememberedOf(storage, KIDS.id)).toMatchObject({ presetId: null, filter: { onlyNeverPlayed: true } });
    expect(JSON.parse(storage.values.get(ACTIVE_KEY)!)).toEqual({ id: KIDS.id, name: KIDS.name });

    store.enterProfile(MAIN.id);
    expect(store.appliedFilter.value.favoritesMode).toBe("only");
    expect(store.selectedPresetValue()).toBe(FAVORITES.id);
  });

  it("applies a profile's remembered preset again as the server has it now, and a changed one's filter as it was", () => {
    const { store } = loaded(MAIN, {
      [KIDS.id]: rememberedRecord({ selectedTags: ["Beach"] }, BEACH.id, true),
      [TRAVEL.id]: rememberedRecord({ selectedTags: ["Beach"], onlyNeverPlayed: true }, BEACH.id, false)
    });
    store.presets.value = [{ ...BEACH, filterState: serializeFilterStateForApi({ ...createDefaultFilterState(), selectedTags: ["Shore"] }) }];

    store.enterProfile(KIDS.id);
    expect(store.appliedFilter.value.selectedTags).toEqual(["Shore"]);
    expect(store.selectedPresetValue()).toBe(BEACH.id);

    store.enterProfile(TRAVEL.id);
    expect(store.appliedFilter.value).toEqual({ ...createDefaultFilterState(), selectedTags: ["Beach"], onlyNeverPlayed: true });
    expect(store.presetMenu.value.entries[0]!.label).toBe("Beach*");
  });

  it("starts a profile with no remembered filter on its default filter", () => {
    const unplayed = serializeFilterStateForApi({ ...createDefaultFilterState(), onlyNeverPlayed: true });
    const { store } = loaded(MAIN, {}, [MAIN, { ...KIDS, defaultFilter: unplayed }]);
    store.pickHeaderPreset(BEACH.id);

    store.enterProfile(KIDS.id);
    expect(store.appliedFilter.value).toEqual({ ...createDefaultFilterState(), onlyNeverPlayed: true });
    expect(store.defaultFilter.value).toEqual(store.appliedFilter.value);
    expect(store.activePresetId.value).toBeNull();
  });

  it("starts on the active profile's default filter once the first list gives it, while nothing else applied", () => {
    const favorites = serializeFilterStateForApi({ ...createDefaultFilterState(), favoritesMode: "only" });
    const { store } = setup({ saved: { [ACTIVE_KEY]: JSON.stringify({ id: KIDS.id, name: KIDS.name }) } });
    const followed = vi.fn();
    store.on("appliedFilterFollowed", followed);
    expect(store.appliedFilter.value).toEqual(createDefaultFilterState());

    store.takeProfiles([MAIN, { ...KIDS, defaultFilter: favorites }]);
    expect(store.appliedFilter.value.favoritesMode).toBe("only");
    expect(followed).toHaveBeenCalledTimes(1);
  });

  it("gives a device without an active profile the default one, and a page load that changes nothing writes nothing more", () => {
    const first = setup();
    expect(first.store.activeProfileId.value).toBeNull();
    first.store.takeProfiles([MAIN, KIDS]);
    expect(first.store.activeProfileId.value).toBe(MAIN.id);
    expect(first.storage.writtenKeys).toEqual([ACTIVE_KEY]);

    const again = setup({ saved: Object.fromEntries(first.storage.values) });
    again.store.presets.value = [FAVORITES];
    again.store.presetsLoaded();
    again.store.takeProfiles([MAIN, KIDS]);
    expect(again.storage.writtenKeys).toEqual([]);
  });

  it("writes no filter until the profile list has loaded or failed to, though the device knows its profile", () => {
    const { store, storage } = setup({ saved: { [ACTIVE_KEY]: JSON.stringify({ id: KIDS.id, name: KIDS.name }) } });
    store.presets.value = [FAVORITES];
    store.presetsLoaded();
    store.pickHeaderPreset(FAVORITES.id);
    expect(storage.writtenKeys).toEqual([]);

    store.takeProfiles([MAIN, KIDS]);
    expect(rememberedOf(storage, KIDS.id)).toMatchObject({ presetId: FAVORITES.id });

    // A list that fails to load lets it write all the same.
    const failed = setup({ saved: { [ACTIVE_KEY]: JSON.stringify({ id: KIDS.id, name: KIDS.name }) } });
    failed.store.presets.value = [FAVORITES];
    failed.store.presetsLoaded();
    failed.store.profilesSettled.value = true;
    failed.store.pickHeaderPreset(FAVORITES.id);
    expect(rememberedOf(failed.storage, KIDS.id)).toMatchObject({ presetId: FAVORITES.id });
  });

  it("keeps the active profile's name as the list names it, and forgets the filters of profiles the list lacks", () => {
    const { store, storage } = loaded(KIDS, {
      [KIDS.id]: rememberedRecord({ onlyNeverPlayed: true }, null, false),
      [TRAVEL.id]: rememberedRecord({ favoritesMode: "only" }, null, false)
    });
    store.takeProfiles([MAIN, { ...KIDS, name: "Children" }]);
    expect(store.activeProfileName.value).toBe("Children");
    expect(JSON.parse(storage.values.get(ACTIVE_KEY)!)).toEqual({ id: KIDS.id, name: "Children" });
    expect(rememberedOf(storage, TRAVEL.id)).toBeUndefined();
    expect(rememberedOf(storage, KIDS.id)).toMatchObject({ filter: { onlyNeverPlayed: true } });
  });

  it("reads an active profile the list lacks as the default profile, as the server does, until the device moves on", () => {
    const { store } = loaded(KIDS, {});
    expect(store.profileSourceIds.value).toEqual(new Set(["videos"]));

    store.takeProfiles([MAIN, TRAVEL]);
    expect(store.activeProfileId.value).toBe(KIDS.id);
    expect(store.activeProfile.value?.id).toBe(MAIN.id);
    expect(store.profileSourceIds.value).toBeNull();
    expect(store.activeProfileName.value).toBe(KIDS.name);
  });

  it("says when what the active profile shows changes, its sources or the tags and categories it hides, and not for another profile's, a rename, or its presets", () => {
    const { store } = loaded(KIDS, {});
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
    store.takeProfiles([MAIN, { ...KIDS, followsAllSources: true, sourceIds: [], hiddenTags: ["Beach"] }, TRAVEL]);
    expect(changed).toHaveBeenCalledTimes(3);
    store.takeProfiles([MAIN, { ...KIDS, followsAllSources: true, sourceIds: [], hiddenTags: ["BEACH"], hiddenCategoryIds: ["places"] }, TRAVEL]);
    expect(changed).toHaveBeenCalledTimes(4);
  });

  it("keeps what a profile added later would hide from each whole list, through a saved profile's answer", () => {
    const { store } = loaded(MAIN, {});
    expect(store.newProfiles.value).toBeNull();
    const hides = { hiddenTags: ["Beach"], hiddenCategoryIds: [], hiddenPresetIds: [BEACH.id] };
    store.takeProfiles([MAIN, KIDS], hides);
    store.takeSavedProfile({ ...KIDS, name: "Children" });
    expect(store.newProfiles.value).toEqual(hides);
  });

  it("lists only the presets the active profile shows, and shows a remembered preset it hides as None*, its filter kept", () => {
    const { store } = loaded(KIDS, { [KIDS.id]: rememberedRecord({ selectedTags: ["Beach"] }, BEACH.id, true) }, [MAIN, { ...KIDS, hiddenPresetIds: [BEACH.id] }, TRAVEL]);
    expect(store.shownPresets.value.map((preset) => preset.id)).toEqual([FAVORITES.id]);
    expect(store.presetMenu.value.entries.map((entry) => entry.label)).toEqual(["None*", "None", "Favorites"]);
    expect(store.appliedFilter.value.selectedTags).toEqual(["Beach"]);

    store.enterProfile(MAIN.id);
    expect(store.presetMenu.value.entries.map((entry) => entry.label)).toEqual(["None", "Favorites", "Beach"]);
  });

  it("applies a preset with its conditions on hidden tags, counts it without them, and names it unmodified once applied without them", () => {
    const SUNNY = {
      id: "preset-sunny",
      name: "Sunny beach",
      filterState: serializeFilterStateForApi({ ...createDefaultFilterState(), selectedTags: ["Beach", "Sun"], categoryLocalMatchModes: { weather: 1 } })
    };
    const { store } = loaded(KIDS, {}, [MAIN, { ...KIDS, hiddenCategoryIds: ["weather"] }, TRAVEL]);
    store.tagCatalog.value = { categories: [], tags: [{ name: "Beach", categoryId: "places" }, { name: "Sun", categoryId: "weather" }] };
    store.presets.value = [FAVORITES, SUNNY];
    store.presetsLoaded();
    store.pickHeaderPreset(SUNNY.id);
    expect(store.appliedFilter.value.selectedTags).toEqual(["Beach", "Sun"]);
    expect(store.shownApplied.value.selectedTags).toEqual(["Beach"]);
    expect(store.shownApplied.value.categoryLocalMatchModes).toBeNull();

    // The Filter tab's Apply applies the filter as the profile shows it, which still names the preset.
    store.appliedFilter.value = store.shownApplied.value;
    store.syncHeaderPresets();
    expect(store.presetMenu.value.selectedValue).toBe(SUNNY.id);
  });

  it("names a preset unmodified once the tag catalog that places a hidden category's tags loads, and remembers it so", () => {
    const SUNNY = {
      id: "preset-sunny",
      name: "Sunny beach",
      filterState: serializeFilterStateForApi({ ...createDefaultFilterState(), selectedTags: ["Beach", "Sun"] })
    };
    const { store, storage } = loaded(KIDS, {}, [MAIN, { ...KIDS, hiddenCategoryIds: ["weather"] }, TRAVEL]);
    store.presets.value = [FAVORITES, SUNNY];
    store.presetsLoaded();
    // The Filter tab's Apply of Sunny beach as Kids shows it, without Sun.
    store.appliedFilter.value = { ...createDefaultFilterState(), selectedTags: ["Beach"] };
    store.activePresetId.value = SUNNY.id;
    store.syncHeaderPresets();
    expect(store.presetMenu.value.selectedValue).toBe(HEADER_PRESET_STARRED_VALUE);

    store.tagCatalog.value = { categories: [], tags: [{ name: "Beach", categoryId: "places" }, { name: "Sun", categoryId: "weather" }] };
    expect(store.presetMenu.value.selectedValue).toBe(SUNNY.id);
    expect(rememberedOf(storage, KIDS.id)).toMatchObject({ presetId: SUNNY.id, unchanged: true });
  });

  it("takes the active preset's change to what the active profile hides without following it, so a tag shown again brings the new condition", () => {
    const SUNNY = {
      id: "preset-sunny",
      name: "Sunny beach",
      filterState: serializeFilterStateForApi({ ...createDefaultFilterState(), selectedTags: ["Beach", "Sun"] })
    };
    const hiding = { ...KIDS, hiddenTags: ["Sun"] };
    const { store } = loaded(KIDS, {}, [MAIN, hiding, TRAVEL]);
    store.presets.value = [FAVORITES, SUNNY];
    store.presetsLoaded();
    // The Filter tab's Apply of Sunny beach as Kids shows it, without Sun.
    store.appliedFilter.value = { ...createDefaultFilterState(), selectedTags: ["Beach"] };
    store.activePresetId.value = SUNNY.id;
    const followed = vi.fn();
    store.on("appliedFilterFollowed", followed);

    // Renamed on another device, then changed only in its condition on Sun, which Kids hides: the applied filter takes
    // each as the preset has it, without following.
    expect(store.presetsReloaded([FAVORITES, { ...SUNNY, name: "Sunny" }], SUNNY)).toBe(false);
    expect(store.appliedFilter.value.selectedTags).toEqual(["Beach", "Sun"]);
    const rainy = { ...SUNNY, filterState: serializeFilterStateForApi({ ...createDefaultFilterState(), selectedTags: ["Beach"], excludedTags: ["Sun"] }) };
    expect(store.presetsReloaded([FAVORITES, rainy], { ...SUNNY, name: "Sunny" })).toBe(false);
    expect(store.appliedFilter.value).toMatchObject({ selectedTags: ["Beach"], excludedTags: ["Sun"] });
    expect(store.shownApplied.value).toMatchObject({ selectedTags: ["Beach"], excludedTags: [] });
    expect(followed).not.toHaveBeenCalled();

    // Kids shows Sun again: the applied filter is the preset's new one, unmodified.
    store.takeProfiles([MAIN, KIDS, TRAVEL]);
    expect(store.shownApplied.value.excludedTags).toEqual(["Sun"]);
    expect(store.presetMenu.value.selectedValue).toBe(SUNNY.id);

    // A change Kids sees is followed.
    const shore = { ...SUNNY, filterState: serializeFilterStateForApi({ ...createDefaultFilterState(), selectedTags: ["Shore"] }) };
    expect(store.presetsReloaded([FAVORITES, shore], rainy)).toBe(true);
    expect(store.appliedFilter.value.selectedTags).toEqual(["Shore"]);
    expect(followed).toHaveBeenCalledTimes(1);
  });

  it("names a preset unmodified while its sources differ only by those the active profile hides", () => {
    const BOTH = {
      id: "preset-both",
      name: "Both sources",
      filterState: serializeFilterStateForApi({ ...createDefaultFilterState(), onlyNeverPlayed: true, includedSourceIds: ["videos", "photos"] })
    };
    const { store } = loaded(KIDS, {});
    store.presets.value = [FAVORITES, BOTH];
    store.presetsLoaded();
    store.appliedFilter.value = { ...createDefaultFilterState(), onlyNeverPlayed: true };
    store.syncHeaderPresets();
    expect(store.presetMenu.value.selectedValue).toBe(BOTH.id);

    store.enterProfile(MAIN.id);
    store.appliedFilter.value = { ...createDefaultFilterState(), onlyNeverPlayed: true };
    store.syncHeaderPresets();
    expect(store.presetMenu.value.selectedValue).toBe(HEADER_PRESET_STARRED_VALUE);
  });
});
