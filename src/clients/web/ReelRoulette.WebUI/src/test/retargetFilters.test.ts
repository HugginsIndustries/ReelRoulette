import { effect } from "@preact/signals";
import { describe, expect, it } from "vitest";
import { createDefaultFilterState, serializeFilterStateForApi } from "../filter/filterStateModel";
import { createRetargetFilters } from "../filter/retargetFilters";
import type { TagSaveStep } from "../library/tagSave";
import { createAppStore, type ApiPreset } from "../state/appStore";
import { createDeviceStore } from "../state/deviceStore";
import { enterProfile, MAIN_PROFILE, profileValues } from "./profileFixtures";

const RENAME: TagSaveStep = { kind: "rename-tag", oldName: "Beach", newName: "Shore", newCategoryId: null };
const DELETE: TagSaveStep = { kind: "delete-tag", name: "Beach" };

/** A filter that includes `tags`, as the server sends it. */
const includes = (...tags: string[]) => serializeFilterStateForApi({ ...createDefaultFilterState(), selectedTags: tags });

const BEACH: ApiPreset = { id: "beach", kind: "filter", name: "Beach days", filterState: includes("Beach", "Bob") };
const BOB: ApiPreset = { id: "bob", kind: "filter", name: "Bob", filterState: includes("Bob") };
const NIGHT: ApiPreset = { id: "night", kind: "settings", name: "Night", values: { "appearance.theme": "dark" } };
const WILD: ApiPreset = { id: "wild", kind: "randomization", name: "Wild", values: {} };
const PRESETS = [BEACH, NIGHT, BOB, WILD];

/** A page with every kind of preset, whose applied filter includes `applied`. */
function setup(applied: string[] = []) {
  const store = createAppStore({
    identity: { clientId: "client-1", sessionId: "session-1", clientType: "web", deviceName: "Web Browser" },
    device: createDeviceStore(null),
    values: profileValues().values,
    relay: () => {}
  });
  enterProfile(store, [{ ...MAIN_PROFILE, defaultFilter: includes("Beach") }]);
  store.presets.value = structuredClone(PRESETS);
  store.appliedFilter.value = { ...createDefaultFilterState(), selectedTags: applied };
  store.presetsLoaded();
  /** The included tags of the library's filter and of the Filter tab's. */
  const library = ["Beach"];
  const filterTab = ["Beach"];
  const retargetFilters = createRetargetFilters({
    store,
    library: { session: { reviseStoredFilter: (revise) => revise(library, []) } },
    filterDialog: { reviseTags: (revise) => revise(filterTab, []) }
  });
  return { store, library, filterTab, retargetFilters };
}

describe("a tag renamed or deleted", () => {
  it("that only a preset names gives the presets a new list with the new name, which what follows them sees, keeping every other preset", () => {
    const { store, retargetFilters } = setup();
    const before = store.presets.peek();
    const seen: unknown[] = [];
    effect(() => {
      seen.push(store.filterPresets.value.map((preset) => preset.filterState?.selectedTags));
    });

    retargetFilters(RENAME);
    expect(seen).toEqual([
      [["Beach", "Bob"], ["Bob"]],
      [["Shore", "Bob"], ["Bob"]]
    ]);
    // The presets as they were, which something may hold, stay as they were.
    expect(before).toEqual(PRESETS);
    const after = store.presets.peek();
    expect(after.map((preset) => preset.id)).toEqual(["beach", "night", "bob", "wild"]);
    expect([after[1], after[2], after[3]].map((preset, index) => preset === before[index + 1])).toEqual([true, true, true]);
  });

  it("that only a preset names rebuilds the preset dropdown, which names the preset its filter now is", () => {
    const { store, retargetFilters } = setup(["Shore", "Bob"]);
    expect(store.presetMenu.value.entries[0]!.label).toBe("Default*");

    retargetFilters(RENAME);
    expect(store.selectedPresetValue()).toBe(BEACH.id);
    expect(store.presetMenu.value.entries.map((entry) => entry.label)).toEqual(["Default", "Beach days", "Bob"]);
  });

  it("changes the presets, the applied filter, and the default filter together, then the library's filter and the Filter tab's", () => {
    const { store, library, filterTab, retargetFilters } = setup(["Beach", "Bob"]);
    const seen: unknown[] = [];
    effect(() => {
      seen.push([store.filterPresets.value[0]!.filterState?.selectedTags, store.appliedFilter.value.selectedTags, store.defaultFilter.value.selectedTags]);
    });

    retargetFilters(DELETE);
    expect(seen).toEqual([
      [["Beach", "Bob"], ["Beach", "Bob"], ["Beach"]],
      [["Bob"], ["Bob"], []]
    ]);
    expect([library, filterTab]).toEqual([[], []]);
  });

  it("that no preset or applied filter names leaves them, and the preset dropdown, as they are", () => {
    const { store, retargetFilters } = setup();
    const before = [store.presets.peek(), store.appliedFilter.peek(), store.presetMenu.peek()];

    retargetFilters({ ...RENAME, oldName: "Forest" });
    expect([store.presets.peek(), store.appliedFilter.peek(), store.presetMenu.peek()].map((value, index) => value === before[index])).toEqual([true, true, true]);
  });
});
