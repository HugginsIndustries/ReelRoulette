import { describe, expect, it } from "vitest";
import { presetChanges, presetPopups, type PresetChange, type PresetEventRecord } from "../filter/presetEvents";
import { hiddenInProfile } from "../profiles/profileVisibility";
import type { ApiPreset } from "../state/appStore";
import { KIDS_PROFILE } from "./profileFixtures";

const DOGS: ApiPreset = { id: "preset-dogs", kind: "filter", name: "Dogs", filterState: { includedTagIds: ["t-dogs"] } };
const CATS: ApiPreset = { id: "preset-cats", kind: "filter", name: "Cats", filterState: { includedTagIds: ["t-cats"] } };
const BIRDS: ApiPreset = { id: "preset-birds", kind: "filter", name: "Birds", filterState: { includedTagIds: ["t-birds"] } };

/** Records for presets another device changed, each as the page held it before, or null for one it didn't have. */
function fromAnotherDevice(...entries: Array<[string, ApiPreset | null]>): Map<string, PresetEventRecord> {
  return new Map(entries.map(([id, before]) => [id, { before, anotherDevice: true, hidden: false }]));
}

describe("presetChanges", () => {
  it("tells an add, a rename, an update, and a delete apart by comparing the reloaded list with the one before", () => {
    const puppies = { ...DOGS, name: "Puppies" };
    const longCats = { ...CATS, filterState: { includedTagIds: ["t-cats"], minDuration: "00:01:00" } };
    expect(presetChanges(fromAnotherDevice([DOGS.id, null]), [DOGS], null)).toEqual([{ kind: "added", presetKind: "filter", id: DOGS.id, name: "Dogs" }]);
    expect(presetChanges(fromAnotherDevice([DOGS.id, DOGS]), [puppies], null)).toEqual([
      { kind: "renamed", presetKind: "filter", id: DOGS.id, name: "Dogs", to: "Puppies" }
    ]);
    expect(presetChanges(fromAnotherDevice([CATS.id, CATS]), [longCats], null)).toEqual([{ kind: "updated", presetKind: "filter", id: CATS.id, name: "Cats" }]);
    expect(presetChanges(fromAnotherDevice([BIRDS.id, BIRDS]), [DOGS], null)).toEqual([{ kind: "deleted", presetKind: "filter", id: BIRDS.id, name: "Birds" }]);
  });

  it("reads a rename and a filter change in one burst as an update, by the new name", () => {
    const changed = { ...DOGS, name: "Puppies", filterState: { includedTagIds: ["t-puppies"] } };
    expect(presetChanges(fromAnotherDevice([DOGS.id, DOGS]), [changed], null)).toEqual([{ kind: "updated", presetKind: "filter", id: DOGS.id, name: "Puppies" }]);
  });

  it("compares filters by the preset rule, so a category's AND mode left in a stored filter changes nothing", () => {
    const withAnd = { ...DOGS, filterState: { includedTagIds: ["t-dogs"], categoryLocalMatchModes: { animals: 0 } } };
    expect(presetChanges(fromAnotherDevice([DOGS.id, DOGS]), [withAnd], null)).toEqual([]);
  });

  it("compares the other kinds by their values, in any order, and says each one's kind", () => {
    const NIGHT: ApiPreset = { id: "preset-night", kind: "settings", name: "Night", values: { theme: "dark", glow: { blur: 1, rate: 2 } } };
    const WILD: ApiPreset = { id: "preset-wild", kind: "randomization", name: "Wild", values: { shuffle: false } };
    const reordered = { ...NIGHT, values: { glow: { rate: 2, blur: 1 }, theme: "dark" } };
    expect(presetChanges(fromAnotherDevice([NIGHT.id, NIGHT], [WILD.id, WILD]), [reordered, WILD], null)).toEqual([]);

    const dimmer = { ...NIGHT, values: { theme: "dark", glow: { blur: 1, rate: 3 } } };
    const fewer = { ...WILD, name: "Wilder", values: {} };
    expect(presetChanges(fromAnotherDevice([NIGHT.id, NIGHT], [WILD.id, WILD]), [dimmer, fewer], null)).toEqual([
      { kind: "updated", presetKind: "settings", id: NIGHT.id, name: "Night" },
      { kind: "updated", presetKind: "randomization", id: WILD.id, name: "Wilder" }
    ]);
    expect(presetChanges(fromAnotherDevice([NIGHT.id, NIGHT], [WILD.id, null]), [{ ...NIGHT, name: "Evening" }, WILD], null)).toEqual([
      { kind: "renamed", presetKind: "settings", id: NIGHT.id, name: "Night", to: "Evening" },
      { kind: "added", presetKind: "randomization", id: WILD.id, name: "Wild" }
    ]);
  });

  it("gives nothing for a preset added and deleted within one burst, a reorder, or this device's own changes", () => {
    expect(presetChanges(fromAnotherDevice([DOGS.id, null]), [CATS], null)).toEqual([]);
    // A reorder names no preset, and the presets that are named kept their names and filters.
    expect(presetChanges(fromAnotherDevice([DOGS.id, DOGS], [CATS.id, CATS]), [CATS, DOGS], null)).toEqual([]);
    const own = new Map<string, PresetEventRecord>([
      [DOGS.id, { before: null, anotherDevice: false, hidden: false }],
      [CATS.id, { before: CATS, anotherDevice: false, hidden: false }]
    ]);
    expect(presetChanges(own, [DOGS], null)).toEqual([]);
  });

  it("leaves out a preset the active profile hid when its event arrived or hides now, in either order", () => {
    const longCats = { ...CATS, filterState: { includedTagIds: ["t-cats"], minDuration: "00:01:00" } };
    const hidesCats = hiddenInProfile({ ...KIDS_PROFILE, hiddenPresetIds: [CATS.id] }, []);
    const recorded = (hidden: boolean) =>
      new Map<string, PresetEventRecord>([
        [DOGS.id, { before: null, anotherDevice: true, hidden: false }],
        [CATS.id, { before: CATS, anotherDevice: true, hidden }]
      ]);
    expect(presetChanges(recorded(true), [DOGS, longCats], null)).toEqual([{ kind: "added", presetKind: "filter", id: DOGS.id, name: "Dogs" }]);
    expect(presetChanges(recorded(false), [DOGS, longCats], hidesCats)).toEqual([{ kind: "added", presetKind: "filter", id: DOGS.id, name: "Dogs" }]);
    expect(presetChanges(recorded(false), [DOGS, longCats], null)).toEqual([
      { kind: "added", presetKind: "filter", id: DOGS.id, name: "Dogs" },
      { kind: "updated", presetKind: "filter", id: CATS.id, name: "Cats" }
    ]);
  });
});

describe("presetPopups", () => {
  const added: PresetChange = { kind: "added", presetKind: "filter", id: DOGS.id, name: "Dogs" };
  const renamed: PresetChange = { kind: "renamed", presetKind: "filter", id: DOGS.id, name: "Dogs", to: "Puppies" };
  const updated: PresetChange = { kind: "updated", presetKind: "filter", id: DOGS.id, name: "Dogs" };
  const deleted: PresetChange = { kind: "deleted", presetKind: "filter", id: DOGS.id, name: "Dogs" };

  it("names the other kinds, in the popup and the log", () => {
    const night: PresetChange = { kind: "updated", presetKind: "settings", id: "preset-night", name: "Night" };
    const wild: PresetChange = { kind: "renamed", presetKind: "randomization", id: "preset-wild", name: "Wild", to: "Wilder" };
    expect([night, wild].map((change) => presetPopups([change], null, false)).flat().map(({ text, logText }) => [text, logText])).toEqual([
      ['Settings preset "Night" updated on another device', "Settings preset updated on another device"],
      ['Randomization preset "Wild" renamed to "Wilder" on another device', "Randomization preset renamed on another device"]
    ]);
    expect(presetPopups([night, wild], null, false).map(({ text }) => text)).toEqual(["2 presets changed on another device"]);
  });

  it("names one change, under the shared key, and logs it without the preset's names", () => {
    expect([added, renamed, updated, deleted].map((change) => presetPopups([change], null, false)).flat()).toEqual([
      { kind: "devices", text: 'Preset "Dogs" added on another device', key: "presets", logText: "Preset added on another device" },
      {
        kind: "devices",
        text: 'Preset "Dogs" renamed to "Puppies" on another device',
        key: "presets",
        logText: "Preset renamed on another device"
      },
      { kind: "devices", text: 'Preset "Dogs" updated on another device', key: "presets", logText: "Preset updated on another device" },
      { kind: "devices", text: 'Preset "Dogs" deleted on another device', key: "presets", logText: "Preset deleted on another device" }
    ]);
    expect(presetPopups([], null, false)).toEqual([]);
  });

  it("collapses several changes into one popup, keeping the active preset's own beside it", () => {
    const others: PresetChange[] = [
      { kind: "added", presetKind: "filter", id: "preset-new", name: "Horses" },
      { kind: "renamed", presetKind: "filter", id: BIRDS.id, name: "Birds", to: "Parrots" },
      { kind: "deleted", presetKind: "filter", id: "preset-old", name: "Boats" }
    ];
    expect(presetPopups(others, null, false)).toEqual([
      { kind: "devices", text: "3 presets changed on another device", key: "presets", logText: "3 presets changed on another device" }
    ]);
    const yours: PresetChange = { kind: "updated", presetKind: "filter", id: CATS.id, name: "Cats" };
    expect(presetPopups([...others, yours], CATS.id, true)).toEqual([
      { kind: "devices", text: "3 presets changed on another device", key: "presets", logText: "3 presets changed on another device" },
      {
        kind: "devices",
        text: 'Your preset "Cats" was updated on another device. The library has been updated.',
        key: "your-preset",
        logText: "Your preset was updated on another device. The library has been updated."
      }
    ]);
  });

  it("gives the active preset its own popup for an update it followed or a delete, which keeps its filter", () => {
    expect(presetPopups([updated], DOGS.id, true)).toEqual([
      {
        kind: "devices",
        text: 'Your preset "Dogs" was updated on another device. The library has been updated.',
        key: "your-preset",
        logText: "Your preset was updated on another device. The library has been updated."
      }
    ]);
    expect(presetPopups([deleted], DOGS.id, false)).toEqual([
      {
        kind: "devices",
        text: 'Your preset "Dogs" was deleted on another device. Its filter is still applied.',
        key: "your-preset",
        logText: "Your preset was deleted on another device. Its filter is still applied."
      }
    ]);
  });

  it("counts the active preset's rename, and its update while its filter shows as modified, as ordinary changes", () => {
    const others: PresetChange[] = [{ kind: "added", presetKind: "filter", id: "preset-new", name: "Horses" }];
    expect(presetPopups([renamed], DOGS.id, false)).toEqual(presetPopups([renamed], null, false));
    expect(presetPopups([updated], DOGS.id, false)).toEqual(presetPopups([updated], null, false));
    expect(presetPopups([...others, updated], DOGS.id, false)).toEqual([
      { kind: "devices", text: "2 presets changed on another device", key: "presets", logText: "2 presets changed on another device" }
    ]);
  });

  it("shows only the active preset's own popup for a resync", () => {
    const others: PresetChange[] = [{ kind: "added", presetKind: "filter", id: "preset-new", name: "Horses" }];
    expect(presetPopups([...others, updated], DOGS.id, true, true)).toEqual([
      expect.objectContaining({ key: "your-preset", text: 'Your preset "Dogs" was updated on another device. The library has been updated.' })
    ]);
    expect(presetPopups([...others, renamed], DOGS.id, false, true)).toEqual([]);
  });
});
