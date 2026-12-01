import { describe, expect, it } from "vitest";
import { hiddenInProfile } from "../profiles/profileVisibility";
import { EMPTY_FIELD } from "../validation/fieldValidation";
import { KIDS_PROFILE, MAIN_PROFILE, TRAVEL_PROFILE } from "./profileFixtures";
import {
  tagsByCategory,
  addCategoryToOrder,
  autoTagAppliedFromResponse,
  categoryNameProblem,
  categoryOptions,
  categoryShowInBase,
  chipState,
  createPendingTagEdits,
  hasPendingTagEdits,
  initialCategoryOrder,
  moveCategoryInOrder,
  newTagNameProblem,
  planAutoTagApply,
  planTagEdits,
  retargetHeldTag,
  savedTagModel,
  tagCategoryRows,
  tagEditorDisplay,
  tagRowsShown,
  tagSaveRequest,
  tagShowInBase,
  toggleItemTagChange,
  type PendingTagEdits,
  type TagEditorModel
} from "../tags/tagEditorModel";

const MODEL: TagEditorModel = {
  categories: [
    { id: "places", name: "Places", sortOrder: 0 },
    { id: "mood", name: "Mood", sortOrder: 1 },
    { id: "people", name: "People", sortOrder: 2 }
  ],
  tags: [
    { name: "Beach", categoryId: "places" },
    { name: "alps", categoryId: "places" },
    { name: "Calm", categoryId: "mood" },
    { name: "Bob", categoryId: "people" },
    { name: "Loose", categoryId: "" }
  ],
  tagCounts: [
    { name: "Beach", itemCount: 1 },
    { name: "Bob", itemCount: 1 }
  ],
  itemCount: 1
};

/** The model's counts for three items: two hold Beach and all three hold Bob. */
const THREE: TagEditorModel = {
  ...MODEL,
  tagCounts: [
    { name: "beach", itemCount: 2 },
    { name: "Bob", itemCount: 3 }
  ],
  itemCount: 3
};

const ORDER = ["places", "mood", "people", "uncategorized"];

/** A plan's profile list with only the default profile, so no Show in choice is held. */
const NO_PROFILES = { profiles: [], newProfiles: null, clientId: "client-1" };

/** Kids hides Mood, and Bob and Loose by their own visibility; Travel hides nothing. */
const KIDS = { ...KIDS_PROFILE, hiddenCategoryIds: ["mood"], hiddenTags: ["Bob", "Loose"] };
const PROFILES = [MAIN_PROFILE, KIDS, TRAVEL_PROFILE];
const NEW_PROFILES = { hiddenTags: ["Bob"], hiddenCategoryIds: [], hiddenPresetIds: [] };
const NOTHING_HELD = createPendingTagEdits();

function pending(change: Partial<PendingTagEdits>): PendingTagEdits {
  return { ...createPendingTagEdits(), ...change };
}

function titles(model: TagEditorModel | null, edits: PendingTagEdits, order: readonly string[] = ORDER): string[] {
  return tagEditorDisplay(model, edits, order).categories.map((category) => category.name);
}

describe("tagEditorDisplay", () => {
  it("shows categories in the editor's order, with Uncategorized last only while a tag has no category", () => {
    const display = tagEditorDisplay(MODEL, createPendingTagEdits(), ["people", "places", "mood", "uncategorized"]);
    expect(display.categories.map((category) => [category.name, category.sortOrder])).toEqual([
      ["People", 0],
      ["Places", 1],
      ["Mood", 2],
      ["Uncategorized", Number.MAX_SAFE_INTEGER]
    ]);
    expect(display.tags.map((tag) => tag.name)).toEqual(["alps", "Beach", "Bob", "Calm", "Loose"]);

    const noLoose = { ...MODEL, tags: MODEL.tags.filter((tag) => tag.name !== "Loose") };
    expect(tagEditorDisplay(noLoose, createPendingTagEdits(), ORDER).order).toEqual(["places", "mood", "people"]);
  });

  it("uses the model's category order while the editor's order is empty, and adds categories missing from it", () => {
    const shuffled = { ...MODEL, categories: [MODEL.categories[2]!, MODEL.categories[0]!, MODEL.categories[1]!] };
    expect(tagEditorDisplay(shuffled, createPendingTagEdits(), []).order).toEqual(["people", "places", "mood", "uncategorized"]);
    expect(tagEditorDisplay(MODEL, createPendingTagEdits(), ["mood", "gone"]).order).toEqual(["mood", "places", "people", "uncategorized"]);
  });

  it("applies renamed, new, and deleted categories, with a deleted category's tags under Uncategorized", () => {
    const edits = pending({
      upsertCategories: new Map([
        ["places", { id: "places", name: "Scenery", sortOrder: 0 }],
        ["food", { id: "food", name: "Food", sortOrder: 4 }]
      ]),
      deleteCategoryIds: new Set(["people"])
    });
    const display = tagEditorDisplay(MODEL, edits, ["places", "mood", "people", "food", "uncategorized"]);
    expect(display.categories.map((category) => category.name)).toEqual(["Scenery", "Mood", "Food", "Uncategorized"]);
    expect(display.tags.find((tag) => tag.name === "Bob")?.categoryId).toBe("uncategorized");
    expect(display.order).toEqual(["places", "mood", "food", "uncategorized"]);
  });

  it("applies new, moved, renamed, and deleted tags, and moves a renamed tag's count to its new name", () => {
    const edits = pending({
      upsertTags: new Map([
        ["sunset", { name: "Sunset", categoryId: "mood" }],
        ["calm", { name: "Calm", categoryId: "people" }]
      ]),
      renameTags: [{ oldName: "Beach", newName: "Shore", newCategoryId: "mood" }],
      deleteTags: new Map([["bob", { name: "Bob" }]])
    });
    const display = tagEditorDisplay(MODEL, edits, ORDER);
    expect(display.tags).toEqual([
      { name: "alps", categoryId: "places" },
      { name: "Calm", categoryId: "people" },
      { name: "Loose", categoryId: "uncategorized" },
      { name: "Shore", categoryId: "mood" },
      { name: "Sunset", categoryId: "mood" }
    ]);
    expect([...display.counts]).toEqual([
      ["bob", 1],
      ["shore", 1]
    ]);
    expect(display.itemCount).toBe(1);
    expect(MODEL.tagCounts).toEqual([
      { name: "Beach", itemCount: 1 },
      { name: "Bob", itemCount: 1 }
    ]);
  });

  it("shows only the renamed tag of a merge, renamed back too, with the larger count, as many items as surely hold it", () => {
    const merge = { oldName: "Beach", newName: "BOB", newCategoryId: null };
    const merged = tagEditorDisplay(THREE, pending({ renameTags: [merge] }), ORDER);
    expect(merged.tags.map((tag) => `${tag.categoryId}/${tag.name}`)).toEqual(["places/alps", "places/BOB", "mood/Calm", "uncategorized/Loose"]);
    expect([...merged.counts]).toEqual([["bob", 3]]);
    const back = tagEditorDisplay(THREE, pending({ renameTags: [merge, { oldName: "BOB", newName: "Beach", newCategoryId: null }] }), ORDER);
    expect(back.tags.map((tag) => tag.name)).toEqual(["alps", "Beach", "Calm", "Loose"]);
    // The larger count is a lower bound: two items with Beach and one with Calm may be all three, but needn't be, so
    // the merged chip shows orange, not green.
    const lower = tagEditorDisplay(
      { ...THREE, tagCounts: [{ name: "Beach", itemCount: 2 }, { name: "Calm", itemCount: 1 }] },
      pending({ renameTags: [{ oldName: "Calm", newName: "Beach", newCategoryId: null }] }),
      ORDER
    );
    expect(lower.counts.get("beach")).toBe(2);
    const chips = tagCategoryRows(lower, new Set(), new Map(), THREE).flatMap((row) => row.chips);
    expect(chips.find((chip) => chip.name === "Beach")?.state).toBe("state-some");
  });

  it("reads a missing count or item count as none", () => {
    const bare = { categories: MODEL.categories, tags: MODEL.tags } as TagEditorModel;
    const display = tagEditorDisplay(bare, createPendingTagEdits(), ORDER);
    expect(display.counts.size).toBe(0);
    expect(display.itemCount).toBe(0);
  });

  it("shows nothing without a model but the pending categories", () => {
    const edits = pending({ upsertCategories: new Map([["food", { id: "food", name: "Food", sortOrder: 0 }]]) });
    expect(titles(null, createPendingTagEdits(), [])).toEqual([]);
    expect(titles(null, edits, [])).toEqual(["Food"]);
  });
});

describe("category order and options", () => {
  it("starts by sort order, then name", () => {
    const model = {
      ...MODEL,
      categories: [
        { id: "z", name: "Zoo", sortOrder: 1 },
        { id: "a", name: "Animals", sortOrder: 1 },
        { id: "f", name: "First", sortOrder: 0 }
      ]
    };
    expect(initialCategoryOrder(model)).toEqual(["f", "a", "z"]);
  });

  it("offers Uncategorized for new tags even when no tag is uncategorized", () => {
    const options = categoryOptions([
      { id: "b", name: "B", sortOrder: 1 },
      { id: "a", name: "A", sortOrder: 0 }
    ]);
    expect(options.map((option) => option.id)).toEqual(["a", "b", "uncategorized"]);
  });

  it("moves a category to a place among those that can move, keeping Uncategorized last, and refuses other moves", () => {
    expect(moveCategoryInOrder(ORDER, ORDER, "people", 1)).toEqual(["places", "people", "mood", "uncategorized"]);
    expect(moveCategoryInOrder(ORDER, ORDER, "people", 0)).toEqual(["people", "places", "mood", "uncategorized"]);
    expect(moveCategoryInOrder(ORDER, ORDER, "places", 2)).toEqual(["mood", "people", "places", "uncategorized"]);
    expect(moveCategoryInOrder(["places", "mood"], ["places", "mood"], "places", 1)).toEqual(["mood", "places"]);
    expect(moveCategoryInOrder(ORDER, ORDER, "places", 0)).toBeNull();
    expect(moveCategoryInOrder(ORDER, ORDER, "places", -1)).toBeNull();
    expect(moveCategoryInOrder(ORDER, ORDER, "people", 3)).toBeNull();
    expect(moveCategoryInOrder(ORDER, ORDER, "uncategorized", 0)).toBeNull();
    expect(moveCategoryInOrder(ORDER, ORDER, "food", 0)).toBeNull();
  });

  it("moves only the dragged category among those shown, the hidden ones keeping their order", () => {
    const full = ["a", "b", "c", "d", "uncategorized"];
    const shown = ["a", "c", "d"];
    expect(moveCategoryInOrder(full, shown, "d", 0)).toEqual(["d", "a", "b", "c", "uncategorized"]);
    expect(moveCategoryInOrder(full, shown, "a", 2)).toEqual(["b", "c", "d", "a", "uncategorized"]);
    expect(moveCategoryInOrder(full, shown, "c", 0)).toEqual(["c", "a", "b", "d", "uncategorized"]);
    // A second drag applies to the order the first one left.
    const once = moveCategoryInOrder(full, shown, "d", 0)!;
    expect(moveCategoryInOrder(once, ["d", "a", "c"], "a", 2)).toEqual(["d", "b", "c", "a", "uncategorized"]);
    // A hidden category can't be dragged, nor a shown one to a place past the shown ones.
    expect(moveCategoryInOrder(full, shown, "b", 0)).toBeNull();
    expect(moveCategoryInOrder(full, shown, "a", 3)).toBeNull();
  });

  it("adds a category before Uncategorized, or last", () => {
    expect(addCategoryToOrder(ORDER, "food")).toEqual(["places", "mood", "people", "food", "uncategorized"]);
    expect(addCategoryToOrder(["places"], "food")).toEqual(["places", "food"]);
  });
});

describe("rows and chips", () => {
  it("gives each category its tags with what the items have and what is held", () => {
    const display = tagEditorDisplay(MODEL, createPendingTagEdits(), ORDER);
    const rows = tagCategoryRows(display, new Set(["mood"]), new Map([["calm", { action: "add" as const, name: "Calm" }]]), MODEL);
    // Only the categories expanded show their tags.
    expect(rows.map((row) => [row.name, row.collapsed, row.uncategorized])).toEqual([
      ["Places", true, false],
      ["Mood", false, false],
      ["People", true, false],
      ["Uncategorized", true, true]
    ]);
    expect(rows[0]!.chips).toEqual([
      { name: "alps", state: "state-none", pending: null, canAdd: true, canRemove: false, saved: true },
      { name: "Beach", state: "state-all", pending: null, canAdd: false, canRemove: true, saved: true }
    ]);
    expect(rows[1]!.chips[0]!.pending).toBe("add");
    expect(rows[3]!.chips.map((chip) => chip.name)).toEqual(["Loose"]);
  });

  it("shows neither Add nor Remove while no item being edited is in the library", () => {
    const alone = tagEditorDisplay({ ...MODEL, tagCounts: [{ name: "Beach", itemCount: 1 }], itemCount: 0 }, createPendingTagEdits(), ["places"]);
    expect(tagCategoryRows(alone, new Set(), new Map(), MODEL)[0]!.chips.map((chip) => [chip.name, chip.canAdd, chip.canRemove])).toEqual([
      ["alps", false, false],
      ["Beach", false, false]
    ]);
  });

  it("shows Add while some item lacks the tag and Remove while some item has it, so a tag only some have shows both", () => {
    const chip = (model: TagEditorModel, name: string) =>
      tagCategoryRows(tagEditorDisplay(model, createPendingTagEdits(), ORDER), new Set(), new Map(), model)
        .flatMap((row) => row.chips)
        .find((candidate) => candidate.name === name)!;
    expect(chip(MODEL, "Bob")).toMatchObject({ canAdd: false, canRemove: true });
    expect(chip(MODEL, "Calm")).toMatchObject({ canAdd: true, canRemove: false });
    expect(chip(THREE, "Bob")).toMatchObject({ canAdd: false, canRemove: true });
    expect(chip(THREE, "Calm")).toMatchObject({ canAdd: true, canRemove: false });
    expect(chip(THREE, "Beach")).toMatchObject({ state: "state-some", canAdd: true, canRemove: true });
  });

  it("keeps a held change's button, so it can be undone", () => {
    const chip = (itemTagChanges: Map<string, { action: "add" | "remove"; name: string }>, name: string) =>
      tagCategoryRows(tagEditorDisplay(THREE, createPendingTagEdits(), ORDER), new Set(), itemTagChanges, THREE)
        .flatMap((row) => row.chips)
        .find((candidate) => candidate.name === name)!;
    expect(chip(new Map([["bob", { action: "add", name: "Bob" }]]), "Bob")).toMatchObject({ canAdd: true, canRemove: true });
    expect(chip(new Map([["calm", { action: "remove", name: "Calm" }]]), "Calm")).toMatchObject({ canAdd: true, canRemove: true });
  });

  it("marks a tag Save hasn't created or renamed yet as not saved, but not one only moved to another category", () => {
    const edits = pending({
      upsertTags: new Map([["sunset", { name: "Sunset", categoryId: "places" }]]),
      renameTags: [
        { oldName: "Calm", newName: "Quiet", newCategoryId: null },
        { oldName: "Bob", newName: "Bob", newCategoryId: "places" }
      ]
    });
    const chips = tagCategoryRows(tagEditorDisplay(MODEL, edits, ORDER), new Set(), new Map(), MODEL).flatMap((row) => row.chips);
    expect(["Sunset", "Quiet", "Bob", "Beach"].map((name) => [name, chips.find((chip) => chip.name === name)?.saved])).toEqual([
      ["Sunset", false],
      ["Quiet", false],
      ["Bob", true],
      ["Beach", true]
    ]);
  });

  it("counts each category's tags the items have, and marks one with a held change or a name or tags unlike the saved ones", () => {
    const rows = (edits: PendingTagEdits, itemTagChanges = new Map<string, { action: "add" | "remove"; name: string }>()) =>
      tagCategoryRows(tagEditorDisplay(MODEL, edits, ORDER), new Set(), itemTagChanges, MODEL).map((row) => [row.name, row.inUse, row.unsaved]);
    expect(rows(createPendingTagEdits())).toEqual([
      ["Places", 1, false],
      ["Mood", 0, false],
      ["People", 1, false],
      ["Uncategorized", 0, false]
    ]);
    // A held add marks its category; it counts what the items have now.
    expect(rows(createPendingTagEdits(), new Map([["calm", { action: "add", name: "Calm" }]]))[1]).toEqual(["Mood", 0, true]);
    // A renamed category, and a tag moved from Places to People, mark those categories.
    expect(
      rows(
        pending({
          upsertCategories: new Map([["mood", { id: "mood", name: "Feel", sortOrder: 1 }]]),
          renameTags: [{ oldName: "Beach", newName: "Beach", newCategoryId: "people" }]
        })
      )
    ).toEqual([
      ["Places", 0, true],
      ["Feel", 0, true],
      ["People", 2, true],
      ["Uncategorized", 0, false]
    ]);
    // A new category always holds unsaved changes; a new order alone doesn't count.
    const added = tagEditorDisplay(
      MODEL,
      pending({ upsertCategories: new Map([["food", { id: "food", name: "Food", sortOrder: 3 }]]) }),
      ["people", "mood", "places", "food", "uncategorized"]
    );
    expect(tagCategoryRows(added, new Set(), new Map(), MODEL).map((row) => [row.name, row.unsaved])).toEqual([
      ["People", false],
      ["Mood", false],
      ["Places", false],
      ["Food", true],
      ["Uncategorized", false]
    ]);
  });

  it("says whether all, some, or none of the items have a tag from how many hold it", () => {
    expect(chipState(1, 2)).toBe("state-some");
    expect(chipState(2, 2)).toBe("state-all");
    expect(chipState(0, 2)).toBe("state-none");
    expect(chipState(0, 0)).toBe("state-none");
    // Counts by tag name ignore case, as the server counts them.
    const rows = tagCategoryRows(tagEditorDisplay(THREE, createPendingTagEdits(), ORDER), new Set(), new Map(), THREE);
    expect(rows.flatMap((row) => row.chips).map((chip) => [chip.name, chip.state])).toEqual([
      ["alps", "state-none"],
      ["Beach", "state-some"],
      ["Calm", "state-none"],
      ["Bob", "state-all"],
      ["Loose", "state-none"]
    ]);
  });

  it("toggles a held change off when chosen again, and replaces the other", () => {
    let itemTagChanges = toggleItemTagChange(new Map(), "Calm", "add");
    expect([...itemTagChanges.values()]).toEqual([{ action: "add", name: "Calm" }]);
    itemTagChanges = toggleItemTagChange(itemTagChanges, "calm", "remove");
    expect([...itemTagChanges.values()]).toEqual([{ action: "remove", name: "calm" }]);
    expect(toggleItemTagChange(itemTagChanges, "CALM", "remove").size).toBe(0);
    expect(hasPendingTagEdits(createPendingTagEdits())).toBe(false);
    expect(hasPendingTagEdits(pending({ deleteTags: new Map([["bob", { name: "Bob" }]]) }))).toBe(true);
  });

  it("moves held changes to a tag renamed elsewhere, keeps one already held for the new name, and drops them for a deleted tag", () => {
    const itemTagChanges = new Map([
      ["bob", { action: "add" as const, name: "Bob" }],
      ["robert", { action: "remove" as const, name: "Robert" }],
      ["beach", { action: "remove" as const, name: "Beach" }]
    ]);
    const held = pending({
      upsertTags: new Map([["beach", { name: "Beach", categoryId: "people" }]]),
      renameTags: [
        { oldName: "Bob", newName: "Bob", newCategoryId: "places" },
        { oldName: "Bob", newName: "Bobby", newCategoryId: null },
        { oldName: "Sunset", newName: "sunset", newCategoryId: "places" }
      ],
      deleteTags: new Map([["calm", { name: "Calm" }]])
    });

    const renamed = retargetHeldTag(itemTagChanges, held, { kind: "rename-tag", oldName: "Bob", newName: "Robert", newCategoryId: null });
    expect([...renamed.itemTagChanges]).toEqual([
      ["robert", { action: "remove", name: "Robert" }],
      ["beach", { action: "remove", name: "Beach" }]
    ]);
    expect(renamed.pending.renameTags).toEqual([
      { oldName: "Robert", newName: "Robert", newCategoryId: "places" },
      { oldName: "Robert", newName: "Bobby", newCategoryId: null },
      { oldName: "Sunset", newName: "sunset", newCategoryId: "places" }
    ]);

    // A held rename that only moved the tag's category takes the new name.
    const moved = retargetHeldTag(itemTagChanges, held, { kind: "rename-tag", oldName: "sunset", newName: "Dusk", newCategoryId: null });
    expect(moved.pending.renameTags.at(-1)).toEqual({ oldName: "Dusk", newName: "Dusk", newCategoryId: "places" });

    const deleted = retargetHeldTag(renamed.itemTagChanges, held, { kind: "delete-tag", name: "BEACH" });
    expect([...deleted.itemTagChanges.keys()]).toEqual(["robert"]);
    expect(deleted.pending.upsertTags.size).toBe(0);
    expect(retargetHeldTag(itemTagChanges, held, { kind: "delete-tag", name: "Calm" }).pending.deleteTags.size).toBe(0);

    // A held rename moved its tag's add to the name it gave.
    const bobby = new Map([["bobby", { action: "add" as const, name: "Bobby" }]]);
    const gone = retargetHeldTag(bobby, held, { kind: "delete-tag", name: "Bob" });
    expect([gone.pending.renameTags, gone.itemTagChanges.size]).toEqual([held.renameTags.slice(2), 0]);

    const untouched = retargetHeldTag(itemTagChanges, held, { kind: "rename-tag", oldName: "Nobody", newName: "Someone", newCategoryId: null });
    expect(untouched.itemTagChanges).toBe(itemTagChanges);
    expect(untouched.pending).toBe(held);
  });
});

describe("rows in a profile", () => {
  const shownIn = (held: Parameters<typeof tagRowsShown>[2] = NOTHING_HELD) => tagRowsShown(hiddenInProfile(KIDS, MODEL.tags), KIDS, held);

  it("leave out the categories and tags the profile hides, count only the shown tags, and drop Uncategorized once none of its tags shows", () => {
    const rows = tagCategoryRows(tagEditorDisplay(MODEL, createPendingTagEdits(), ORDER), new Set(), new Map(), MODEL, { shown: shownIn() });
    expect(rows.map((row) => [row.name, row.chips.map((chip) => chip.name), row.inUse])).toEqual([
      ["Places", ["alps", "Beach"], 1],
      ["People", [], 0]
    ]);
  });

  it("follow a Show in held for Save over what the profile hides, a category's hiding its tags", () => {
    const held = {
      tagShowIn: new Map([
        ["bob", { name: "Bob", choice: { showsInNewProfiles: false, profileIds: [KIDS.id] } }],
        ["alps", { name: "alps", choice: { showsInNewProfiles: true, profileIds: [TRAVEL_PROFILE.id] } }]
      ]),
      categoryShowIn: new Map([
        ["mood", { showsInNewProfiles: false, profileIds: [KIDS.id] }],
        ["people", { showsInNewProfiles: true, profileIds: [] }]
      ])
    };
    const shown = shownIn(held);
    expect(shown.category("mood")).toBe(true);
    expect(shown.tag("Calm", "mood")).toBe(true);
    expect(shown.tag("alps", "places")).toBe(false);
    // Bob's own Show in shows it, but its category's hides it.
    expect(shown.tag("Bob", "people")).toBe(false);
    expect(shown.category("people")).toBe(false);
    // The default profile shows everything, whatever is held.
    const everywhere = tagRowsShown(null, MAIN_PROFILE, held);
    expect([everywhere.category("people"), everywhere.tag("alps", "places")]).toEqual([true, true]);
  });

  it("mark a category whose Show in, or one of whose tags' Show in, is held, even with that tag hidden", () => {
    const held = {
      tagShowIn: new Map([["beach", { name: "Beach", choice: { showsInNewProfiles: true, profileIds: [] } }]]),
      categoryShowIn: new Map([["people", { showsInNewProfiles: true, profileIds: [KIDS.id] }]])
    };
    const rows = tagCategoryRows(tagEditorDisplay(MODEL, createPendingTagEdits(), ORDER), new Set(), new Map(), MODEL, {
      shown: shownIn(held),
      held
    });
    expect(rows.map((row) => [row.name, row.chips.map((chip) => chip.name), row.unsaved])).toEqual([
      ["Places", ["alps"], true],
      ["People", [], true]
    ]);
  });
});

describe("Show in", () => {
  it("starts a saved tag or category from the profile list, following a held rename back to the saved name", () => {
    const edits = pending({ renameTags: [{ oldName: "Bob", newName: "Robert", newCategoryId: null }] });
    expect(tagShowInBase(MODEL, edits, "Robert", PROFILES, NEW_PROFILES)).toEqual({ showsInNewProfiles: false, profileIds: [TRAVEL_PROFILE.id] });
    expect(tagShowInBase(MODEL, edits, "Beach", PROFILES, NEW_PROFILES)).toEqual({
      showsInNewProfiles: true,
      profileIds: [KIDS.id, TRAVEL_PROFILE.id]
    });
    expect(categoryShowInBase(MODEL, edits, "mood", PROFILES, NEW_PROFILES)).toEqual({ showsInNewProfiles: true, profileIds: [TRAVEL_PROFILE.id] });
  });

  it("starts a merged tag shown in every profile, as the server leaves it", () => {
    const edits = pending({ renameTags: [{ oldName: "Loose", newName: "Bob", newCategoryId: null }] });
    const everywhere = { showsInNewProfiles: true, profileIds: [KIDS.id, TRAVEL_PROFILE.id] };
    expect(tagShowInBase(MODEL, edits, "Bob", PROFILES, NEW_PROFILES)).toEqual(everywhere);
  });

  it("starts a tag or category Save hasn't created yet from its creation answer", () => {
    const edits = pending({
      upsertTags: new Map([["sunset", { name: "Sunset", categoryId: "places", onlyProfileId: KIDS.id }]]),
      renameTags: [{ oldName: "Sunset", newName: "Dusk", newCategoryId: null }],
      upsertCategories: new Map([["food", { id: "food", name: "Food", sortOrder: 3, onlyProfileId: null }]])
    });
    expect(tagShowInBase(MODEL, edits, "Dusk", PROFILES, NEW_PROFILES)).toEqual({ showsInNewProfiles: false, profileIds: [KIDS.id] });
    expect(categoryShowInBase(MODEL, edits, "food", PROFILES, NEW_PROFILES)).toEqual({
      showsInNewProfiles: true,
      profileIds: [KIDS.id, TRAVEL_PROFILE.id]
    });
  });

  it("counts a held Show in as an unsaved change", () => {
    expect(hasPendingTagEdits(pending({ categoryShowIn: new Map([["mood", { showsInNewProfiles: true, profileIds: [] }]]) }))).toBe(true);
    expect(
      hasPendingTagEdits(pending({ tagShowIn: new Map([["bob", { name: "Bob", choice: { showsInNewProfiles: true, profileIds: [] } }]]) }))
    ).toBe(true);
  });

  it("moves a held Show in to a tag renamed elsewhere, and drops it for a deleted tag, under the name a held rename gave it too", () => {
    const choice = { showsInNewProfiles: false, profileIds: [] };
    const held = pending({
      renameTags: [{ oldName: "Calm", newName: "Quiet", newCategoryId: null }],
      tagShowIn: new Map([
        ["bob", { name: "Bob", choice }],
        ["quiet", { name: "Quiet", choice }]
      ])
    });
    const renamed = retargetHeldTag(new Map(), held, { kind: "rename-tag", oldName: "Bob", newName: "Robert", newCategoryId: null });
    expect([...renamed.pending.tagShowIn]).toEqual([
      ["quiet", { name: "Quiet", choice }],
      ["robert", { name: "Robert", choice }]
    ]);
    expect([...retargetHeldTag(new Map(), held, { kind: "delete-tag", name: "Calm" }).pending.tagShowIn.keys()]).toEqual(["bob"]);
    expect([...retargetHeldTag(new Map(), held, { kind: "delete-tag", name: "bob" }).pending.tagShowIn.keys()]).toEqual(["quiet"]);
  });
});

describe("name problems", () => {
  const CATEGORIES = [
    { id: "places", name: "Places" },
    { id: "people", name: " People " },
    { id: "uncategorized", name: "Uncategorized" }
  ];

  it("a category name is empty, or taken when another category has it, ignoring case and spaces", () => {
    expect(categoryNameProblem("", CATEGORIES, null)).toBe(EMPTY_FIELD);
    expect(categoryNameProblem("   ", CATEGORIES, "places")).toBe(EMPTY_FIELD);
    expect(categoryNameProblem(" people", CATEGORIES, null)).toEqual({ message: "Use a name no other category has." });
    expect(categoryNameProblem("PLACES", CATEGORIES, "people")).toEqual({ message: "Use a name no other category has." });
    expect(categoryNameProblem("uncategorized", CATEGORIES, "places")).toEqual({ message: "Use a name no other category has." });
    expect(categoryNameProblem(" Food ", CATEGORIES, null)).toBeNull();
  });

  it("Uncategorized is always taken, in any case, even while its row isn't showing", () => {
    const shown = CATEGORIES.filter((category) => category.id !== "uncategorized");
    expect(categoryNameProblem(" UNCATEGORIZED ", shown, null)).toEqual({ message: "Use a name no other category has." });
    expect(categoryNameProblem("uncategorized", shown, "places")).toEqual({ message: "Use a name no other category has." });
  });

  it("a category may keep its own name, in any case", () => {
    expect(categoryNameProblem("places", CATEGORIES, "places")).toBeNull();
    expect(categoryNameProblem("People", CATEGORIES, "people")).toBeNull();
  });

  it("a new tag name is empty, or taken when a tag shown in any category has it, ignoring case and spaces", () => {
    const tags = tagEditorDisplay(MODEL, createPendingTagEdits(), ORDER).tags;
    expect(newTagNameProblem("", tags, NOTHING_HELD)).toBe(EMPTY_FIELD);
    expect(newTagNameProblem("  ", tags, NOTHING_HELD)).toBe(EMPTY_FIELD);
    expect(newTagNameProblem(" ALPS ", tags, NOTHING_HELD)).toEqual({ message: "Use a name no other tag has." });
    expect(newTagNameProblem("loose", tags, NOTHING_HELD)).toEqual({ message: "Use a name no other tag has." });
    expect(newTagNameProblem("Sunset", tags, NOTHING_HELD)).toBeNull();
  });

  it("a name only a hidden tag or category has says the profile hides it", () => {
    const tags = tagEditorDisplay(MODEL, createPendingTagEdits(), ORDER).tags;
    const shown = tagRowsShown(hiddenInProfile(KIDS, MODEL.tags), KIDS, NOTHING_HELD);
    expect(newTagNameProblem("calm", tags, NOTHING_HELD, shown.tag)).toEqual({ message: "Use a name no other tag has. A tag this profile hides has it." });
    expect(newTagNameProblem(" BOB ", tags, NOTHING_HELD, shown.tag)).toEqual({ message: "Use a name no other tag has. A tag this profile hides has it." });
    expect(newTagNameProblem("beach", tags, NOTHING_HELD, shown.tag)).toEqual({ message: "Use a name no other tag has." });
    expect(newTagNameProblem("Sunset", tags, NOTHING_HELD, shown.tag)).toBeNull();
    const categories = tagEditorDisplay(MODEL, createPendingTagEdits(), ORDER).categories;
    expect(categoryNameProblem("MOOD", categories, null, shown.category)).toEqual({
      message: "Use a name no other category has. A category this profile hides has it."
    });
    expect(categoryNameProblem("people", categories, "places", shown.category)).toEqual({ message: "Use a name no other category has." });
    const noUncategorized = tagRowsShown(hiddenInProfile({ ...KIDS, hiddenCategoryIds: ["uncategorized"] }, MODEL.tags), KIDS, NOTHING_HELD);
    expect(categoryNameProblem("Uncategorized", categories, null, noUncategorized.category)).toEqual({
      message: "Use a name no other category has. A category this profile hides has it."
    });
  });

  it("a new tag may not take a renamed tag's new name, or the name of one only moved to another category", () => {
    const edits = pending({
      renameTags: [
        { oldName: "Calm", newName: "Shore", newCategoryId: null },
        { oldName: "Bob", newName: "Bob", newCategoryId: "places" }
      ]
    });
    const tags = tagEditorDisplay(MODEL, edits, ORDER).tags;
    expect(newTagNameProblem("shore", tags, edits)).toEqual({ message: "Use a name no other tag has." });
    expect(newTagNameProblem("bob", tags, edits)).toEqual({ message: "Use a name no other tag has." });
  });
});

describe("saving", () => {
  it("shows the model as a save of the changes leaves it: the catalog edited, in the editor's order, and the counts' adds and removes applied", () => {
    const saved = savedTagModel(
      MODEL,
      pending({
        upsertCategories: new Map([["food", { id: "food", name: "Food", sortOrder: 9 }]]),
        deleteCategoryIds: new Set(["mood"]),
        renameTags: [{ oldName: "Beach", newName: "Shore", newCategoryId: null }],
        deleteTags: new Map([["bob", { name: "Bob" }]])
      }),
      ["people", "places", "food", "uncategorized"],
      new Map([
        ["calm", { action: "add" as const, name: "Calm" }],
        ["shore", { action: "remove" as const, name: "Shore" }]
      ])
    );
    expect(saved.categories.map((category) => [category.id, category.name, category.sortOrder])).toEqual([
      ["people", "People", 0],
      ["places", "Places", 1],
      ["food", "Food", 2]
    ]);
    expect(saved.tags.find((tag) => tag.name === "Calm")).toEqual({ name: "Calm", categoryId: "" });
    expect(saved.tags.some((tag) => tag.name === "Bob" || tag.name === "Beach")).toBe(false);
    expect(saved.tagCounts).toEqual([{ name: "Calm", itemCount: 1 }]);
    expect(saved.itemCount).toBe(1);
    // Shown again with nothing pending, it reads as the save leaves it.
    expect(tagEditorDisplay(saved, createPendingTagEdits(), []).categories.map((category) => category.id)).toEqual([
      "people",
      "places",
      "food",
      "uncategorized"
    ]);
  });

  it("counts a held add on every item and a held remove on none, keeping the other counts", () => {
    const saved = savedTagModel(
      THREE,
      createPendingTagEdits(),
      ORDER,
      new Map([
        ["beach", { action: "add" as const, name: "Beach" }],
        ["bob", { action: "remove" as const, name: "Bob" }],
        ["calm", { action: "add" as const, name: "Calm" }]
      ])
    );
    expect(saved.tagCounts).toEqual([
      { name: "Beach", itemCount: 3 },
      { name: "Calm", itemCount: 3 }
    ]);
    expect(saved.itemCount).toBe(3);
    const kept = savedTagModel(THREE, createPendingTagEdits(), ORDER, new Map([["calm", { action: "add" as const, name: "Calm" }]]));
    expect(kept.tagCounts).toEqual([
      { name: "Beach", itemCount: 2 },
      { name: "Bob", itemCount: 3 },
      { name: "Calm", itemCount: 3 }
    ]);
  });

  it("plans only changed categories, then deletes, tags, renames, and item tags", () => {
    const steps = planTagEdits({
      model: MODEL,
      pending: pending({ deleteCategoryIds: new Set(["mood"]), deleteTags: new Map([["bob", { name: "Bob" }]]) }),
      order: ["places", "people", "mood", "uncategorized"],
      itemTagChanges: new Map([
        ["calm", { action: "add" as const, name: "Calm" }],
        ["beach", { action: "remove" as const, name: "Beach" }]
      ]),
      itemIds: ["item-1"],
      ...NO_PROFILES
    });
    expect(steps).toEqual([
      { kind: "upsert-category", id: "people", name: "People", sortOrder: 1 },
      { kind: "delete-category", categoryId: "mood" },
      { kind: "delete-tag", name: "Bob" },
      { kind: "apply-item-tags", itemIds: ["item-1"], addTags: ["Calm"], removeTags: ["Beach"] }
    ]);
  });

  it("gives a new tag or category its creation answer, and one the saved catalog has none", () => {
    const steps = planTagEdits({
      model: MODEL,
      pending: pending({
        upsertCategories: new Map([
          ["food", { id: "food", name: "Food", sortOrder: 3, onlyProfileId: KIDS.id }],
          ["mood", { id: "mood", name: "Feel", sortOrder: 1, onlyProfileId: KIDS.id }]
        ]),
        upsertTags: new Map([
          ["sunset", { name: "Sunset", categoryId: "food", onlyProfileId: KIDS.id }],
          ["beach", { name: "Beach", categoryId: "food", onlyProfileId: KIDS.id }],
          ["dusk", { name: "Dusk", categoryId: "food", onlyProfileId: null }]
        ]),
        deleteTags: new Map([["beach", { name: "Beach" }]])
      }),
      order: ["places", "mood", "people", "food", "uncategorized"],
      itemTagChanges: new Map(),
      itemIds: [],
      ...NO_PROFILES
    });
    expect(steps).toEqual([
      { kind: "upsert-category", id: "mood", name: "Feel", sortOrder: 1 },
      { kind: "upsert-category", id: "food", name: "Food", sortOrder: 3, onlyProfileId: KIDS.id },
      { kind: "upsert-tag", name: "Sunset", categoryId: "food", onlyProfileId: KIDS.id },
      { kind: "upsert-tag", name: "Beach", categoryId: "food" },
      { kind: "upsert-tag", name: "Dusk", categoryId: "food" },
      { kind: "delete-tag", name: "Beach" }
    ]);
    expect(steps.filter((step) => "onlyProfileId" in step)).toHaveLength(2);
  });

  it("sends Uncategorized, as the tab shows, for a new or moved tag whose category is deleted, or was new and never saved", () => {
    const steps = planTagEdits({
      model: MODEL,
      pending: pending({
        deleteCategoryIds: new Set(["people"]),
        upsertTags: new Map([
          ["alice", { name: "Alice", categoryId: "people" }],
          ["pizza", { name: "Pizza", categoryId: "food" }]
        ]),
        renameTags: [{ oldName: "Beach", newName: "Shore", newCategoryId: "people" }]
      }),
      order: ["places", "mood", "uncategorized"],
      itemTagChanges: new Map(),
      itemIds: [],
      ...NO_PROFILES
    });
    expect(steps).toEqual([
      { kind: "delete-category", categoryId: "people" },
      { kind: "upsert-tag", name: "Alice", categoryId: "uncategorized" },
      { kind: "upsert-tag", name: "Pizza", categoryId: "uncategorized" },
      { kind: "rename-tag", oldName: "Beach", newName: "Shore", newCategoryId: "uncategorized" }
    ]);
  });

  it("sends a held Show in after the catalog's changes and before the item tags, naming a tag by its final name", () => {
    const toKids = { showsInNewProfiles: false, profileIds: [KIDS.id] };
    const steps = planTagEdits({
      model: MODEL,
      pending: pending({
        renameTags: [{ oldName: "Beach", newName: "Shore", newCategoryId: null }],
        deleteTags: new Map([["calm", { name: "Calm" }]]),
        tagShowIn: new Map([["shore", { name: "shore", choice: toKids }]]),
        categoryShowIn: new Map([["people", toKids]])
      }),
      order: ORDER,
      itemTagChanges: new Map([["bob", { action: "remove" as const, name: "Bob" }]]),
      itemIds: ["item-1"],
      profiles: PROFILES,
      newProfiles: NEW_PROFILES,
      clientId: "client-1"
    });
    expect(steps.map((step) => step.kind)).toEqual(["rename-tag", "delete-tag", "set-visibility", "apply-item-tags"]);
    expect(steps.flatMap((step) => (step.kind === "set-visibility" ? [step.request] : []))).toEqual([
      {
        changes: [
          { kind: "category", id: "people", showsInNewProfiles: false, profileIds: [KIDS.id] },
          { kind: "tag", id: "Shore", showsInNewProfiles: false, profileIds: [KIDS.id] }
        ],
        clientId: "client-1"
      }
    ]);
  });

  it("sends a new tag's or category's held Show in only when it differs from its creation answer's", () => {
    const plan = (choice: { showsInNewProfiles: boolean; profileIds: string[] }) =>
      planTagEdits({
        model: MODEL,
        pending: pending({
          upsertCategories: new Map([["food", { id: "food", name: "Food", sortOrder: 3, onlyProfileId: KIDS.id }]]),
          upsertTags: new Map([["sunset", { name: "Sunset", categoryId: "food", onlyProfileId: KIDS.id }]]),
          tagShowIn: new Map([["sunset", { name: "Sunset", choice }]]),
          categoryShowIn: new Map([["food", choice]])
        }),
        order: ["places", "mood", "people", "food", "uncategorized"],
        itemTagChanges: new Map(),
        itemIds: [],
        profiles: PROFILES,
        newProfiles: NEW_PROFILES,
        clientId: "client-1"
      });
    expect(plan({ showsInNewProfiles: false, profileIds: [KIDS.id] }).map((step) => step.kind)).toEqual(["upsert-category", "upsert-tag"]);
    const toTravel = { showsInNewProfiles: false, profileIds: [TRAVEL_PROFILE.id] };
    const steps = plan(toTravel);
    expect(steps.map((step) => step.kind)).toEqual(["upsert-category", "upsert-tag", "set-visibility"]);
    expect(steps.at(-1)).toMatchObject({
      request: { changes: [{ kind: "category", id: "food", ...toTravel }, { kind: "tag", id: "Sunset", ...toTravel }] }
    });
  });

  it("plans Auto Tag's Apply as one step of its trimmed assignments, and none without files", () => {
    expect(planAutoTagApply([{ tagName: " Sunset ", itemPaths: ["C:\\sunset.mp4 "], itemIds: ["item-2"] }])).toEqual([
      { kind: "apply-auto-tag", assignments: [{ tagName: "Sunset", itemPaths: ["C:\\sunset.mp4"], itemIds: ["item-2"] }] }
    ]);
    expect(planAutoTagApply([{ tagName: "Sunset", itemPaths: [], itemIds: [] }])).toEqual([]);
  });

  it("sends each step to its route, and Auto Tag files by path", () => {
    expect(tagSaveRequest({ kind: "upsert-category", id: "c", name: "C", sortOrder: 2 })).toEqual({
      path: "/api/tag-editor/upsert-category",
      body: { id: "c", name: "C", sortOrder: 2 },
      label: "Category update"
    });
    expect(tagSaveRequest({ kind: "delete-category", categoryId: "c" }).body).toEqual({ categoryId: "c", newCategoryId: null });
    expect(tagSaveRequest({ kind: "upsert-tag", name: "T", categoryId: "" }).body).toEqual({ name: "T", categoryId: "" });
    expect(tagSaveRequest({ kind: "upsert-tag", name: "T", categoryId: "c", onlyProfileId: "kids" }).body).toEqual({
      name: "T",
      categoryId: "c",
      onlyProfileId: "kids"
    });
    expect(tagSaveRequest({ kind: "upsert-category", id: "c", name: "C", sortOrder: 2, onlyProfileId: "kids" }).body).toEqual({
      id: "c",
      name: "C",
      sortOrder: 2,
      onlyProfileId: "kids"
    });
    const request = { changes: [{ kind: "category" as const, id: "c", showsInNewProfiles: true, profileIds: [] }], clientId: "client-1" };
    expect(tagSaveRequest({ kind: "set-visibility", request })).toEqual({
      path: "/api/profiles/visibility",
      body: request,
      label: "Visibility update"
    });
    expect(tagSaveRequest({ kind: "rename-tag", oldName: "A", newName: "B", newCategoryId: null })).toMatchObject({
      path: "/api/tag-editor/rename-tag",
      label: "Tag rename"
    });
    expect(tagSaveRequest({ kind: "delete-tag", name: "T" })).toMatchObject({ body: { name: "T" }, label: "Tag delete" });
    expect(tagSaveRequest({ kind: "apply-item-tags", itemIds: ["i"], addTags: ["A"], removeTags: [] }).label).toBe("Tag apply");
    expect(
      tagSaveRequest({ kind: "apply-auto-tag", assignments: [{ tagName: "S", itemPaths: ["C:\\s.mp4"], itemIds: ["i"] }] })
    ).toEqual({ path: "/api/autotag/apply", body: { assignments: [{ tagName: "S", itemPaths: ["C:\\s.mp4"] }] }, label: "Auto-tag apply" });
  });

  it("reads which files each Auto Tag assignment changed", () => {
    expect(autoTagAppliedFromResponse({ applied: [{ tagName: "S", changedItemIds: ["i"] }] })).toEqual([{ tagName: "S", changedItemIds: ["i"] }]);
    expect(autoTagAppliedFromResponse({ Applied: [{ TagName: "S", ChangedItemIds: ["i"] }] })).toEqual([{ tagName: "S", changedItemIds: ["i"] }]);
    expect(autoTagAppliedFromResponse(null)).toEqual([]);
  });
});

describe("tagsByCategory", () => {
  it("lists every category with its tags by name, matching a tag's category id ignoring case and no id as Uncategorized", () => {
    const categories = [
      { id: "places", name: "Places", sortOrder: 0 },
      { id: "empty", name: "Empty", sortOrder: 1 },
      { id: "uncategorized", name: "Uncategorized", sortOrder: Number.MAX_SAFE_INTEGER }
    ];
    const tags = [
      { name: "Paris", categoryId: "PLACES" },
      { name: "Alps", categoryId: "places" },
      { name: "Loose", categoryId: "" }
    ];
    expect(tagsByCategory(categories, tags).map(({ category, names }) => [category.id, names])).toEqual([
      ["places", ["Alps", "Paris"]],
      ["empty", []],
      ["uncategorized", ["Loose"]]
    ]);
  });
});
