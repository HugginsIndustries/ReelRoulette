import { effect } from "@preact/signals";
import { describe, expect, it } from "vitest";
import { createCatalogFilters } from "../filter/catalogFilters";
import { createDefaultFilterState, serializeFilterStateForApi, type FilterState } from "../filter/filterStateModel";
import { DEFAULT_RANDOM_OPTIONS } from "../random/randomOptions";
import { createAppStore, type ApiPreset } from "../state/appStore";
import { createDeviceStore } from "../state/deviceStore";
import type { ServerEventPayloads } from "../types/serverContracts";
import { reviseFilter, type TagCatalogChange } from "../tags/tagCatalogChange";
import { KIDS_PROFILE, MAIN_PROFILE, profileState, profileValues } from "./profileFixtures";
import { capturedLog } from "./capturedLog";

type CatalogPayload = ServerEventPayloads["tagCatalogChanged"];

/** The catalog before each change: Places has Beach, Shore, and Sun, People has Ann, and Mood has Calm. */
const CATEGORIES = [
  { id: "places", name: "Places", sortOrder: 0 },
  { id: "people", name: "People", sortOrder: 1 },
  { id: "mood", name: "Mood", sortOrder: 2 }
];
const TAGS = [
  { id: "t-beach", name: "Beach", categoryId: "places" },
  { id: "t-shore", name: "Shore", categoryId: "places" },
  { id: "t-sun", name: "Sun", categoryId: "places" },
  { id: "t-ann", name: "Ann", categoryId: "people" },
  { id: "t-calm", name: "Calm", categoryId: "mood" }
];

/** Beach merged into Shore, as Edit Tag's rename onto Shore's name does. */
const MERGE: CatalogPayload = {
  reason: "tag",
  categories: CATEGORIES,
  tags: TAGS.filter((tag) => tag.id !== "t-beach"),
  merges: [{ fromId: "t-beach", intoId: "t-shore" }]
};

/** Sun deleted, and Mood deleted, moving Calm to Uncategorized. */
const DELETE: CatalogPayload = {
  reason: "tag",
  categories: CATEGORIES.filter((category) => category.id !== "mood"),
  tags: TAGS.filter((tag) => tag.id !== "t-sun").map((tag) => (tag.id === "t-calm" ? { ...tag, categoryId: "uncategorized" } : tag)),
  merges: []
};

/** A filter that includes `included` and excludes `excluded`, with `modes`, as the app holds it. */
function filter(included: string[], excluded: string[] = [], modes: FilterState["categoryLocalMatchModes"] = null): FilterState {
  return { ...createDefaultFilterState(), includedTagIds: included, excludedTagIds: excluded, categoryLocalMatchModes: modes };
}

const BEACH: ApiPreset = { id: "beach", kind: "filter", name: "Beach days", filterState: serializeFilterStateForApi(filter(["t-beach", "t-ann"])) };
const SUNNY: ApiPreset = { id: "sunny", kind: "filter", name: "Sunny", filterState: serializeFilterStateForApi(filter(["t-sun"], [], { mood: 1 })) };
const ANN: ApiPreset = { id: "ann", kind: "filter", name: "Ann", filterState: serializeFilterStateForApi(filter(["t-ann"])) };
const NIGHT: ApiPreset = { id: "night", kind: "settings", name: "Night", values: { "appearance.theme": "dark" } };
const MOODY: ApiPreset = { id: "moody", kind: "randomization", name: "Moody", values: { spreadByTags: true, tagSpread: "byCategory", spreadCategoryIds: ["mood", "people"] } };
const PRESETS = [BEACH, NIGHT, SUNNY, ANN, MOODY];

/**
 * A page on Main, whose default filter excludes Beach and Sun, with Kids' default filter including Beach, every kind of
 * preset, the applied filter `applied`, and tag spread by Mood and People. The library's query and the Filter tab
 * each hold a filter, `libraryFilter` and the Filter tab's `working`.
 */
function setup(applied: FilterState, libraryFilter: FilterState = applied) {
  const values = profileValues();
  const store = createAppStore({
    identity: { clientId: "client-1", sessionId: "session-1", clientType: "web", deviceName: "Web Browser" },
    device: createDeviceStore(null),
    values: values.values,
    log: capturedLog().log
  });
  const mainDefault = serializeFilterStateForApi(filter([], ["t-beach", "t-sun"]));
  const kidsDefault = serializeFilterStateForApi(filter(["t-beach"]));
  store.takeProfiles([{ ...MAIN_PROFILE, defaultFilter: mainDefault }, { ...KIDS_PROFILE, defaultFilter: kidsDefault }]);
  store.enterProfile(
    MAIN_PROFILE.id,
    profileState({ randomization: { spreadByTags: true, tagSpread: "byCategory", spreadCategoryIds: ["mood", "people"] } })
  );
  store.presets.value = structuredClone(PRESETS);
  store.appliedFilter.value = applied;
  store.presetsLoaded();

  const listeners: ((payload: CatalogPayload) => void)[] = [];
  const resyncListeners: ((catalog: Pick<CatalogPayload, "categories" | "tags">) => void)[] = [];
  const library = { filter: libraryFilter, reloads: 0, merges: [] as ReadonlyMap<string, string>[] };
  const filterTab = { working: applied, changes: [] as TagCatalogChange[] };
  createCatalogFilters({
    store,
    connection: {
      on(event, listener) {
        if (event === "tagCatalogChanged") {
          listeners.push(listener as (payload: CatalogPayload) => void);
        }
      }
    },
    tagCatalog: {
      onResynced(listener) {
        resyncListeners.push(listener);
      }
    },
    library: {
      session: {
        matchQuery() {
          return { filterState: serializeFilterStateForApi(library.filter), search: "" };
        },
        reviseStoredFilter(change) {
          const revised = reviseFilter(library.filter, change);
          const changed = revised !== library.filter;
          library.filter = revised;
          return changed;
        },
        applyTagMerges(merges) {
          library.merges.push(merges);
        },
        async reloadLoaded() {
          library.reloads += 1;
        }
      }
    },
    filterDialog: {
      reviseFilters(change) {
        filterTab.working = reviseFilter(filterTab.working, change);
        filterTab.changes.push(change);
      }
    }
  });
  const publish = (payload: CatalogPayload) => listeners.forEach((listener) => listener(payload));
  const resynced = (catalog: Pick<CatalogPayload, "categories" | "tags">) => resyncListeners.forEach((listener) => listener(catalog));
  return { store, values: values.values, library, filterTab, publish, resynced };
}

const includedOf = (preset: ApiPreset | undefined) => preset?.filterState?.includedTagIds;

describe("a tag catalog change", () => {
  it("moves a merged tag's id to the tag it merged into in the presets, the applied filter, each default filter, the Filter tab, and the library", () => {
    const { store, library, filterTab, publish } = setup(filter(["t-beach", "t-ann"]));
    expect(store.selectedPresetValue()).toBe(BEACH.id);

    publish(MERGE);
    expect(store.presets.value.map(includedOf)).toEqual([["t-shore", "t-ann"], undefined, ["t-sun"], ["t-ann"], undefined]);
    expect(store.appliedFilter.value.includedTagIds).toEqual(["t-shore", "t-ann"]);
    expect(store.profiles.value!.map((profile) => [profile.defaultFilter?.includedTagIds, profile.defaultFilter?.excludedTagIds])).toEqual([
      [[], ["t-shore", "t-sun"]],
      [["t-shore"], []]
    ]);
    expect(filterTab.working.includedTagIds).toEqual(["t-shore", "t-ann"]);
    expect(library.filter.includedTagIds).toEqual(["t-shore", "t-ann"]);
    expect(library.merges.map((merges) => [...merges])).toEqual([[["t-beach", "t-shore"]]]);
    // The applied filter is still its preset's, unmodified.
    expect(store.selectedPresetValue()).toBe(BEACH.id);
    expect(store.presetMenu.value.entries.map((entry) => entry.label)).toEqual(["Default", "Beach days", "Sunny", "Ann"]);
  });

  it("drops a deleted tag's id and a deleted category's match mode from the presets, the applied filter, each default filter, and the Filter tab", () => {
    const { store, library, filterTab, publish } = setup(filter(["t-sun"], [], { mood: 1 }));
    expect(store.selectedPresetValue()).toBe(SUNNY.id);

    publish(DELETE);
    const sunny = store.presets.value.find((preset) => preset.id === SUNNY.id);
    expect([includedOf(sunny), sunny?.filterState?.categoryLocalMatchModes ?? null]).toEqual([[], null]);
    expect([store.appliedFilter.value.includedTagIds, store.appliedFilter.value.categoryLocalMatchModes]).toEqual([[], null]);
    expect(store.profiles.value![0]!.defaultFilter?.excludedTagIds).toEqual(["t-beach"]);
    expect([filterTab.working.includedTagIds, filterTab.working.categoryLocalMatchModes]).toEqual([[], null]);
    expect(library.filter.includedTagIds).toEqual([]);
    // The applied filter is still its preset's, unmodified.
    expect(store.selectedPresetValue()).toBe(SUNNY.id);
  });

  it("gives the presets, the applied filter, and the default filters their changes together, which what follows them sees at once", () => {
    const { store, publish } = setup(filter(["t-beach", "t-ann"]));
    const seen: unknown[] = [];
    effect(() => {
      seen.push([includedOf(store.filterPresets.value[0]), store.appliedFilter.value.includedTagIds, store.defaultFilter.value.excludedTagIds]);
    });

    publish(MERGE);
    expect(seen).toEqual([
      [["t-beach", "t-ann"], ["t-beach", "t-ann"], ["t-beach", "t-sun"]],
      [["t-shore", "t-ann"], ["t-shore", "t-ann"], ["t-shore", "t-sun"]]
    ]);
  });

  it("leaves the presets, the applied filter, and the preset dropdown as they are when it changes none of them", () => {
    const { store, publish } = setup(filter(["t-ann"]));
    const before = [store.presets.peek(), store.appliedFilter.peek(), store.presetMenu.peek(), store.profiles.peek()];

    publish({ ...MERGE, tags: TAGS, merges: [] });
    expect([store.presets.peek(), store.appliedFilter.peek(), store.presetMenu.peek(), store.profiles.peek()].map((value, index) => value === before[index])).toEqual([
      true,
      true,
      true,
      true
    ]);
  });

  it("loads the library again on a catalog change while its query names a tag, which a merge or a move can match anew without changing the query", () => {
    const merged = setup(filter(["t-beach"]));
    merged.publish(MERGE);
    expect(merged.library.reloads).toBe(1);

    // Shore now holds Beach's files too, so a filter naming only Shore, which stays as it was, matches others.
    for (const [included, excluded] of [[["t-shore"], []], [[], ["t-shore"]]]) {
      const into = setup(filter(included!, excluded));
      into.publish(MERGE);
      expect([into.library.filter.includedTagIds, into.library.filter.excludedTagIds, into.library.reloads]).toEqual([included, excluded, 1]);
    }

    // Ann moved from People to Places, whose match mode now applies to it.
    const moved = setup(filter(["t-ann", "t-beach"], [], { places: 1 }));
    moved.publish({ ...MERGE, tags: TAGS.map((tag) => (tag.id === "t-ann" ? { ...tag, categoryId: "places" } : tag)), merges: [] });
    expect([moved.library.filter.includedTagIds, moved.library.reloads]).toEqual([["t-ann", "t-beach"], 1]);

    const dropped = setup(filter([], ["t-sun"]));
    dropped.publish(DELETE);
    expect(dropped.library.reloads).toBe(1);

    // A query naming no tag matches as it did.
    const untagged = setup(filter([]));
    untagged.publish(MERGE);
    expect(untagged.library.reloads).toBe(0);
  });

  it("drops the ids the catalog lacks after a resync, which may have missed a change, loading the library again only when that changed its query", () => {
    const stale = setup(filter(["t-sun", "t-ann"], [], { mood: 1 }));
    stale.resynced({ categories: DELETE.categories, tags: DELETE.tags });
    expect([stale.store.appliedFilter.value.includedTagIds, stale.store.appliedFilter.value.categoryLocalMatchModes]).toEqual([["t-ann"], null]);
    expect([stale.filterTab.working.includedTagIds, stale.library.filter.includedTagIds, stale.library.reloads]).toEqual([["t-ann"], ["t-ann"], 1]);

    // The resync loaded the library again already, so a query the catalog leaves as it is doesn't load again.
    const current = setup(filter(["t-ann"]));
    current.resynced({ categories: CATEGORIES, tags: TAGS });
    expect(current.library.reloads).toBe(0);
  });

  it("takes a deleted category out of tag spread's, saved, held, and in randomization presets, so the Randomization tab shows no change", () => {
    const { store, values, publish } = setup(filter([]));
    expect(store.randomOptions.value.spreadCategoryIds).toEqual(["mood", "people"]);

    publish(DELETE);
    expect([store.randomOptions.value, store.randomOptionsHeld.value]).toEqual([
      { ...DEFAULT_RANDOM_OPTIONS, spreadByTags: true, tagSpread: "byCategory", spreadCategoryIds: ["people"] },
      { ...DEFAULT_RANDOM_OPTIONS, spreadByTags: true, tagSpread: "byCategory", spreadCategoryIds: ["people"] }
    ]);
    expect(values.kinds.randomization.held.value).toEqual(values.kinds.randomization.saved.value);
    expect(store.presets.value.find((preset) => preset.id === MOODY.id)?.values).toEqual({ spreadByTags: true, tagSpread: "byCategory", spreadCategoryIds: ["people"] });
  });
});
