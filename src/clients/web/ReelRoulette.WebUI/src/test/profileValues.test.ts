import { readFileSync } from "node:fs";
import { effect } from "@preact/signals";
import { describe, expect, it } from "vitest";
import { changedParts, createProfileValues, followChanges, mergeValues, readAccepted, readBoolean, sameValues, type KeptValues } from "../state/profileValues";
import { profileState } from "./profileFixtures";

interface Group {
  target: string;
  limit: { low: number; high: number };
  ids: string[];
}

const DEFAULT_GROUP: Group = { target: "automatic", limit: { low: 0, high: 10 }, ids: [] };

function readGroup(kept: unknown): Group {
  const { limit, ...group } = (kept ?? {}) as Partial<Group>;
  return { ...DEFAULT_GROUP, ...group, limit: { ...DEFAULT_GROUP.limit, ...limit } };
}

describe("profile values", () => {
  function setup() {
    const values = createProfileValues();
    const saves: unknown[] = [];
    values.onSave((kind, changes) => saves.push([kind, changes]));
    const take = (settings: KeptValues, randomization: KeptValues = {}) => values.take(profileState({ settings, randomization }));
    return { values, saves, take };
  }

  it("are at their defaults until the profile's are taken, all at once, in the tabs and as saved", () => {
    const { values, saves, take } = setup();
    const on = values.setting("on", readBoolean(true));
    const step = values.setting("step", readAccepted(5, (kept): kept is number => kept === 1 || kept === 5));
    const theme = values.setting("theme", readAccepted("system", (kept): kept is string => typeof kept === "string"), "dark");
    const group = values.randomOptions(readGroup);
    const seen: unknown[] = [];
    effect(() => {
      seen.push([on.value.value, step.value.value, theme.value.value, group.value.value.target, values.revision.value]);
    });
    expect(values.taken()).toBe(0);

    take({ on: false, step: 3, theme: "light" }, { target: "louder" });
    expect([on.saved.value, step.saved.value, theme.saved.value, group.saved.value.target, values.taken()]).toEqual([false, 5, "light", "louder", 1]);
    on.set(true);
    take({ step: 1 });
    expect(seen.filter((_, index) => index !== 2)).toEqual([
      [true, 5, "dark", "automatic", 0],
      [false, 5, "light", "louder", expect.any(Number)],
      [true, 1, "system", "automatic", expect.any(Number)]
    ]);
    expect([on.saved.value, saves]).toEqual([true, []]);
  });

  it("change in the tab alone, where the same value changes nothing, until they land or go back to the saved ones", () => {
    const { values, saves, take } = setup();
    const on = values.setting("on", readBoolean(true));
    const group = values.setting("group", readGroup);
    const options = values.randomOptions(readGroup);
    const { settings, randomization } = values.kinds;
    take({ group: { target: "louder" } });
    const changes: unknown[] = [];
    followChanges(settings.held, (held) => changes.push(changedParts(settings.saved.peek(), held)));

    on.set(false);
    on.set(false);
    group.set({ ...readGroup({ target: "louder" }), limit: { low: 0, high: 24 } });
    options.set({ ...DEFAULT_GROUP, target: "quieter" });
    expect(changes).toEqual([{ on: false }, { on: false, group: { limit: { high: 24 } } }]);
    expect([on.saved.value, group.saved.value.limit.high, options.saved.value.target, saves]).toEqual([true, 10, "automatic", []]);

    // What landed is saved, and a change made since stays in the tab.
    const sent = settings.held.peek();
    on.set(true);
    settings.landed(sent, { id: "night", unchanged: true });
    expect([on.value.value, on.saved.value, group.saved.value.limit.high, settings.preset.value]).toEqual([true, false, 24, { id: "night", unchanged: true }]);

    const revision = values.revision.peek();
    settings.discard();
    expect([on.value.value, group.value.value.limit.high, values.revision.value > revision]).toEqual([false, 24, true]);
    expect(options.value.value.target).toBe("quieter");
    randomization.discard();
    expect(options.value.value.target).toBe("automatic");
  });

  it("take a loaded preset's all together, the missing ones at their defaults, leaving the saved ones", () => {
    const { values, take } = setup();
    const on = values.setting("on", readBoolean(true));
    const step = values.setting("step", readAccepted(5, (kept): kept is number => kept === 1 || kept === 5));
    const { settings } = values.kinds;
    take({ on: false, step: 1 });
    const seen: unknown[] = [];
    effect(() => {
      seen.push([on.value.value, step.value.value]);
    });
    settings.load({ on: true, retired: 1 });
    expect(seen).toEqual([
      [false, 1],
      [true, 5]
    ]);
    expect([on.saved.value, step.saved.value]).toEqual([false, 1]);
    expect(settings.filled({ step: 1 })).toEqual({ on: true, step: 1 });
  });

  it("save one at once when asked, whole, in the tab too", () => {
    const { values, saves } = setup();
    const on = values.setting("on", readBoolean(true));
    on.save(false);
    expect([on.value.value, on.saved.value, saves]).toEqual([false, true, [["settings", { on: false }]]]);
  });

  it("tell what follows one of each change, the user's and a profile's, but not of its start or a profile with the same value", () => {
    const { values, take } = setup();
    const group = values.setting("group", readGroup);
    const followed: string[] = [];
    followChanges(group.value, (next) => followed.push(next.target));
    take({});
    take({ group: { target: "louder" } });
    group.set({ ...DEFAULT_GROUP, target: "quieter" });
    expect(followed).toEqual(["louder", "quieter"]);
  });
});

describe("mergeValues and sameValues", () => {
  // Core reads the same fixture.
  const fixture: {
    merge: { name: string; stored: KeptValues; changes: KeptValues; merged: KeptValues }[];
    same: { name: string; left: KeptValues; right: KeptValues; same: boolean }[];
  } = JSON.parse(readFileSync(new URL("../../../../../../shared/fixtures/profile-values.json", import.meta.url), "utf8"));

  it.each(fixture.merge)("merging $name", ({ stored, changes, merged }) => {
    expect(mergeValues(stored, changes)).toStrictEqual(merged);
  });

  it.each(fixture.same)("comparing $name", ({ left, right, same }) => {
    expect([sameValues(left, right), sameValues(right, left)]).toEqual([same, same]);
  });
});

describe("changedParts and mergeValues", () => {
  it("name only the parts that differ, lists and nulls whole, which put together give the new value", () => {
    const before = { a: 1, b: { c: 2, d: null, e: { f: 3 } }, g: [1, 2] };
    const after = { a: 1, b: { c: null, d: null, e: { f: 4 } }, g: [2] };
    const changes = changedParts(before, after) as Record<string, unknown>;
    expect(changes).toEqual({ b: { c: null, e: { f: 4 } }, g: [2] });
    expect(mergeValues(before, changes)).toEqual(after);
  });
});
