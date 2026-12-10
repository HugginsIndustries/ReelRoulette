import { describe, expect, it, vi } from "vitest";
import { createDefaultFilterState, HEADER_PRESET_STARRED_VALUE, serializeFilterStateForApi, type FilterState } from "../filter/filterStateModel";
import type { Profile } from "../profiles/profileModel";
import { createAppStore, type ApiPreset, type AppStoreOptions, type KeptFilter, type PlayingItem } from "../state/appStore";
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
    expect([store.advanceAfterSeconds.value, store.autoplayMode.value, store.loopStopsAutoplay.value, store.playBehavior.value]).toEqual([10, "normal", true, "insert"]);
    expect(store.randomOptions.value).toEqual(DEFAULT_RANDOM_OPTIONS);
    expect(store.randomCycle.value).toBeNull();
    expect(store.presetMenu.value).toEqual({ entries: [{ label: "Loading…", value: "" }], selectedValue: "", message: true });

    const settings = {
      "playback.advanceAfter": 3600,
      "playback.autoplayMode": "timer",
      "playback.loopStopsAutoplay": false,
      "playback.playBehavior": "jump"
    };
    const randomization = { shuffle: false, rememberPlaysForDays: null, favorHigherRated: true };
    enterProfile(store, [MAIN], MAIN, profileState({ settings, randomization }));
    expect([store.advanceAfterSeconds.value, store.autoplayMode.value, store.loopStopsAutoplay.value, store.playBehavior.value]).toEqual([3600, "timer", false, "jump"]);
    expect(store.randomOptions.value).toEqual({ ...DEFAULT_RANDOM_OPTIONS, ...randomization });

    const unusable = {
      "playback.advanceAfter": 3601,
      "playback.autoplayMode": "keep",
      "playback.loopStopsAutoplay": "no",
      "playback.playBehavior": "after"
    };
    enterProfile(store, [MAIN], MAIN, profileState({ settings: unusable, randomization: { shuffle: "SpreadMode" } }));
    expect([store.advanceAfterSeconds.value, store.autoplayMode.value, store.loopStopsAutoplay.value, store.playBehavior.value]).toEqual([10, "normal", true, "insert"]);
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

  it("keeps the autoplay mode and Loop stops autoplay in the profile, and tells listeners", () => {
    const { store, kept } = setup();
    const changed = vi.fn();
    store.on("autoplaySettingsChanged", changed);

    store.setAutoplayMode("timer");
    store.setLoopStopsAutoplay(false);
    expect([store.autoplayMode.value, store.loopStopsAutoplay.value]).toEqual(["timer", false]);
    expect(kept.settings).toEqual({ "playback.autoplayMode": "timer", "playback.loopStopsAutoplay": false });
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

  it("adds a random pick, or with Jump a file played from the library, at the end of history from anywhere in it, keeping every entry", () => {
    const { store } = setup();
    const item = (itemId: string): PlayingItem => ({
      id: `/media/${itemId}.mp4`,
      itemId,
      fileName: `${itemId}.mp4`,
      mediaType: "video",
      mediaUrl: `/api/media/${itemId}`,
      isFavorite: false,
      isBlacklisted: false,
      rating: null,
      resumePosition: null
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
      fileName: `${itemId}.mp4`,
      mediaType: "video",
      mediaUrl: `/api/media/${itemId}`,
      isFavorite: false,
      isBlacklisted: false,
      rating: null,
      resumePosition: null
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
    const hides = { hiddenTagIds: ["t-beach"], hiddenCategoryIds: [], hiddenPresetIds: [BEACH.id] };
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
