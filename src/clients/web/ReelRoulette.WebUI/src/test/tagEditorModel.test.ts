import { describe, expect, it } from "vitest";
import type { TagChangeStep } from "../library/tagSave";
import { hiddenInProfile } from "../profiles/profileVisibility";
import { tagCatalogChange } from "../tags/tagCatalogChange";
import { EMPTY_FIELD } from "../validation/fieldValidation";
import { KIDS_PROFILE, MAIN_PROFILE, TRAVEL_PROFILE } from "./profileFixtures";
import {
  tagsByCategory,
  addCategoryToOrder,
  categoryNameProblem,
  categoryOptions,
  categoryShowInBase,
  chipState,
  createPendingTagEdits,
  editTagNameProblem,
  hasPendingTagEdits,
  initialCategoryOrder,
  itemTagChangesAfterMerges,
  moveCategoryInOrder,
  newTagNameProblem,
  planTagEdits,
  reviseHeldTags,
  savedTagModel,
  tagCategoryRows,
  tagEditorDisplay,
  tagRowsShown,
  tagSaveRequest,
  tagShowInBase,
  toggleItemTagChange,
  withTagDeletes,
  withTagEdit,
  type ItemTagChange,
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
    { id: "t-beach", name: "Beach", categoryId: "places" },
    { id: "t-alps", name: "alps", categoryId: "places" },
    { id: "t-calm", name: "Calm", categoryId: "mood" },
    { id: "t-bob", name: "Bob", categoryId: "people" },
    { id: "t-loose", name: "Loose", categoryId: "" }
  ],
  tagCounts: [
    { tagId: "t-beach", itemCount: 1 },
    { tagId: "t-bob", itemCount: 1 }
  ],
  itemCount: 1
};

/** The model's counts for three items: two hold Beach and all three hold Bob. */
const THREE: TagEditorModel = {
  ...MODEL,
  tagCounts: [
    { tagId: "t-beach", itemCount: 2 },
    { tagId: "t-bob", itemCount: 3 }
  ],
  itemCount: 3
};

const ORDER = ["places", "mood", "people", "uncategorized"];

/** A plan's profile list with only the default profile, so no Show in choice is held. */
const NO_PROFILES = { profiles: [], newProfiles: null, clientId: "client-1" };

/** Kids hides Mood, and Bob and Loose by their own visibility; Travel hides nothing. */
const KIDS = { ...KIDS_PROFILE, hiddenCategoryIds: ["mood"], hiddenTagIds: ["t-bob", "t-loose"] };
const PROFILES = [MAIN_PROFILE, KIDS, TRAVEL_PROFILE];
const NEW_PROFILES = { hiddenTagIds: ["t-bob"], hiddenCategoryIds: [], hiddenPresetIds: [] };
const NOTHING_HELD = createPendingTagEdits();

function pending(change: Partial<PendingTagEdits>): PendingTagEdits {
  return { ...createPendingTagEdits(), ...change };
}

function create(id: string, name: string, categoryId: string): TagChangeStep {
  return { kind: "create-tag", id, name, categoryId };
}

function update(id: string, name: string | null, categoryId: string | null = null): TagChangeStep {
  return { kind: "update-tag", id, name, categoryId };
}

function remove(id: string): TagChangeStep {
  return { kind: "delete-tag", id };
}

function held(...changes: [string, ItemTagChange["action"]][]): Map<string, ItemTagChange> {
  return new Map(changes.map(([id, action]) => [id, { action }]));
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

  it("applies new, moved, renamed, and deleted tags, in the order they were made, keeping each tag's id and count", () => {
    const edits = pending({
      tagChanges: [create("t-sunset", "Sunset", "mood"), update("t-calm", "Calm", "people"), update("t-beach", "Shore", "mood"), remove("t-bob")]
    });
    const display = tagEditorDisplay(MODEL, edits, ORDER);
    expect(display.tags).toEqual([
      { id: "t-alps", name: "alps", categoryId: "places" },
      { id: "t-calm", name: "Calm", categoryId: "people" },
      { id: "t-loose", name: "Loose", categoryId: "uncategorized" },
      { id: "t-beach", name: "Shore", categoryId: "mood" },
      { id: "t-sunset", name: "Sunset", categoryId: "mood" }
    ]);
    expect([...display.counts]).toEqual([["t-beach", 1]]);
    expect(display.itemCount).toBe(1);
    expect(MODEL.tagCounts).toEqual([
      { tagId: "t-beach", itemCount: 1 },
      { tagId: "t-bob", itemCount: 1 }
    ]);
  });

  it("frees a name for the changes held after the rename or delete that freed it, as Save sends them in that order", () => {
    const edits = pending({ tagChanges: [update("t-calm", "Quiet"), create("t-new", "Calm", "people"), remove("t-bob"), update("t-beach", "Bob")] });
    const display = tagEditorDisplay(MODEL, edits, ORDER);
    expect(display.tags.map((tag) => [tag.id, tag.name])).toEqual([
      ["t-alps", "alps"],
      ["t-beach", "Bob"],
      ["t-new", "Calm"],
      ["t-loose", "Loose"],
      ["t-calm", "Quiet"]
    ]);
  });

  it("shows only the tag merged into, with its id, renamed back too, with the larger count, as many items as surely hold it", () => {
    const merged = tagEditorDisplay(THREE, pending({ tagChanges: [update("t-beach", "BOB")] }), ORDER);
    expect(merged.tags.map((tag) => `${tag.id}/${tag.categoryId}/${tag.name}`)).toEqual(["t-alps/places/alps", "t-bob/places/BOB", "t-calm/mood/Calm", "t-loose/uncategorized/Loose"]);
    expect([...merged.counts]).toEqual([["t-bob", 3]]);
    const back = tagEditorDisplay(THREE, pending({ tagChanges: [update("t-beach", "BOB"), update("t-bob", "Beach")] }), ORDER);
    expect(back.tags.map((tag) => [tag.id, tag.name])).toEqual([["t-alps", "alps"], ["t-bob", "Beach"], ["t-calm", "Calm"], ["t-loose", "Loose"]]);
    // The larger count is a lower bound: two items with Beach and one with Calm may be all three, but needn't be, so
    // the merged chip shows orange, not green.
    const lower = tagEditorDisplay(
      { ...THREE, tagCounts: [{ tagId: "t-beach", itemCount: 2 }, { tagId: "t-calm", itemCount: 1 }] },
      pending({ tagChanges: [update("t-calm", "Beach")] }),
      ORDER
    );
    expect(lower.counts.get("t-beach")).toBe(2);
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
    const rows = tagCategoryRows(display, new Set(["mood"]), held(["t-calm", "add"]), MODEL);
    // Only the categories expanded show their tags.
    expect(rows.map((row) => [row.name, row.collapsed, row.uncategorized])).toEqual([
      ["Places", true, false],
      ["Mood", false, false],
      ["People", true, false],
      ["Uncategorized", true, true]
    ]);
    expect(rows[0]!.chips).toEqual([
      { id: "t-alps", name: "alps", state: "state-none", pending: null, canAdd: true, canRemove: false, saved: true },
      { id: "t-beach", name: "Beach", state: "state-all", pending: null, canAdd: false, canRemove: true, saved: true }
    ]);
    expect(rows[1]!.chips[0]!.pending).toBe("add");
    expect(rows[3]!.chips.map((chip) => chip.name)).toEqual(["Loose"]);
  });

  it("shows neither Add nor Remove while no item being edited is in the library", () => {
    const alone = tagEditorDisplay({ ...MODEL, tagCounts: [{ tagId: "t-beach", itemCount: 1 }], itemCount: 0 }, createPendingTagEdits(), ["places"]);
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
    const chip = (itemTagChanges: Map<string, ItemTagChange>, name: string) =>
      tagCategoryRows(tagEditorDisplay(THREE, createPendingTagEdits(), ORDER), new Set(), itemTagChanges, THREE)
        .flatMap((row) => row.chips)
        .find((candidate) => candidate.name === name)!;
    expect(chip(held(["t-bob", "add"]), "Bob")).toMatchObject({ canAdd: true, canRemove: true });
    expect(chip(held(["t-calm", "remove"]), "Calm")).toMatchObject({ canAdd: true, canRemove: true });
  });

  it("marks a tag Save hasn't created yet as not saved, but not one renamed or moved, which keeps its id", () => {
    const edits = pending({ tagChanges: [create("t-sunset", "Sunset", "places"), update("t-calm", "Quiet"), update("t-bob", "Bob", "places")] });
    const chips = tagCategoryRows(tagEditorDisplay(MODEL, edits, ORDER), new Set(), new Map(), MODEL).flatMap((row) => row.chips);
    expect(["Sunset", "Quiet", "Bob", "Beach"].map((name) => [name, chips.find((chip) => chip.name === name)?.saved])).toEqual([
      ["Sunset", false],
      ["Quiet", true],
      ["Bob", true],
      ["Beach", true]
    ]);
  });

  it("counts each category's tags the items have, and marks one with a held change or a name or tags unlike the saved ones", () => {
    const rows = (edits: PendingTagEdits, itemTagChanges = new Map<string, ItemTagChange>()) =>
      tagCategoryRows(tagEditorDisplay(MODEL, edits, ORDER), new Set(), itemTagChanges, MODEL).map((row) => [row.name, row.inUse, row.unsaved]);
    expect(rows(createPendingTagEdits())).toEqual([
      ["Places", 1, false],
      ["Mood", 0, false],
      ["People", 1, false],
      ["Uncategorized", 0, false]
    ]);
    // A held add marks its category; it counts what the items have now.
    expect(rows(createPendingTagEdits(), held(["t-calm", "add"]))[1]).toEqual(["Mood", 0, true]);
    // A renamed category, and a tag moved from Places to People, mark those categories.
    expect(
      rows(
        pending({
          upsertCategories: new Map([["mood", { id: "mood", name: "Feel", sortOrder: 1 }]]),
          tagChanges: [update("t-beach", "Beach", "people")]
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
    // Counts are by tag id.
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
    let itemTagChanges = toggleItemTagChange(new Map(), "t-calm", "add");
    expect([...itemTagChanges]).toEqual([["t-calm", { action: "add" }]]);
    itemTagChanges = toggleItemTagChange(itemTagChanges, "t-calm", "remove");
    expect([...itemTagChanges]).toEqual([["t-calm", { action: "remove" }]]);
    expect(toggleItemTagChange(itemTagChanges, "t-calm", "remove").size).toBe(0);
    expect(hasPendingTagEdits(createPendingTagEdits())).toBe(false);
    expect(hasPendingTagEdits(pending({ tagChanges: [remove("t-bob")] }))).toBe(true);
  });

  it("moves held changes to the tag another device merged their tag into, keeps one already held there, and drops them for a deleted tag", () => {
    const choice = { showsInNewProfiles: false, profileIds: [] };
    const itemTagChanges = held(["t-bob", "add"], ["t-rob", "remove"], ["t-beach", "remove"], ["t-new", "add"]);
    const edits = pending({
      tagChanges: [create("t-new", "New", "places"), update("t-bob", "Bobby"), remove("t-calm"), update("t-beach", "Shore")],
      tagShowIn: new Map([
        ["t-bob", choice],
        ["t-beach", choice]
      ])
    });
    // Another device merged Bob into Robert and deleted Beach.
    const tags = [...MODEL.tags.filter((tag) => tag.id !== "t-bob" && tag.id !== "t-beach"), { id: "t-rob", name: "Robert", categoryId: "people" }];
    const change = tagCatalogChange({ categories: MODEL.categories, tags, merges: [{ fromId: "t-bob", intoId: "t-rob" }] });

    const revised = reviseHeldTags(itemTagChanges, edits, change);

    expect([...revised.itemTagChanges]).toEqual([
      ["t-rob", { action: "remove" }],
      ["t-new", { action: "add" }]
    ]);
    // A new tag Save hasn't created yet keeps its changes, though the catalog doesn't have it yet.
    expect(revised.pending.tagChanges).toEqual([create("t-new", "New", "places"), update("t-rob", "Bobby"), remove("t-calm")]);
    expect([...revised.pending.tagShowIn]).toEqual([["t-rob", choice]]);

    const unchanged = reviseHeldTags(itemTagChanges, edits, tagCatalogChange({ ...MODEL, tags: [...MODEL.tags, ...tags], merges: [] }));
    expect(unchanged.itemTagChanges).toBe(itemTagChanges);
    expect(unchanged.pending).toBe(edits);
  });

  it("holds a move alone without a name, so the tag keeps a rename another device makes before Save", () => {
    const moveOnly = { id: "t-bob", oldName: "Bob", oldCategoryId: "people", name: "Bob", categoryId: "places", showIn: tagShowInBase(MODEL, "t-bob", PROFILES, NEW_PROFILES) };
    const edits = withTagEdit(MODEL, createPendingTagEdits(), moveOnly, PROFILES, NEW_PROFILES);
    expect(edits.tagChanges).toEqual([update("t-bob", null, "places")]);
    // Another device renamed Bob to Robert, and the tab loaded the catalog again.
    const renamed = { ...MODEL, tags: MODEL.tags.map((tag) => (tag.id === "t-bob" ? { ...tag, name: "Robert" } : tag)) };
    expect(tagEditorDisplay(renamed, edits, ORDER).tags.find((tag) => tag.id === "t-bob")).toEqual({ id: "t-bob", name: "Robert", categoryId: "places" });
    // A rename that changes only the capitals sends its name.
    expect(withTagEdit(MODEL, createPendingTagEdits(), { ...moveOnly, name: "BOB", categoryId: "people" }, PROFILES, NEW_PROFILES).tagChanges).toEqual([
      update("t-bob", "BOB")
    ]);
  });

  it("drops a new tag's held changes, deletes a saved one after the changes held before it, and drops each one's add, remove, and Show in", () => {
    const choice = { showsInNewProfiles: false, profileIds: [] };
    const edits = pending({
      tagChanges: [update("t-calm", "Quiet"), create("t-new", "Calm", "places"), update("t-new", "Calmer")],
      tagShowIn: new Map([
        ["t-new", choice],
        ["t-calm", choice]
      ])
    });
    const deleted = withTagDeletes(MODEL, edits, held(["t-new", "add"], ["t-calm", "remove"], ["t-bob", "add"]), ["t-new", "t-calm"]);
    expect(deleted.pending.tagChanges).toEqual([update("t-calm", "Quiet"), remove("t-calm")]);
    expect(deleted.pending.tagShowIn.size).toBe(0);
    expect([...deleted.itemTagChanges]).toEqual([["t-bob", { action: "add" }]]);
  });

  it("deletes a saved tag merged into a new tag along with it, rather than leaving it under the new tag's name", () => {
    // New tag Night, then Bob renamed onto it, which shows them as one tag, then that tag deleted.
    const merged = pending({ tagChanges: [create("t-night", "Night", "people"), update("t-bob", "night")] });
    expect(tagEditorDisplay(MODEL, merged, ORDER).tags.map((tag) => tag.id)).toEqual(["t-alps", "t-beach", "t-calm", "t-loose", "t-night"]);

    const deleted = withTagDeletes(MODEL, merged, new Map(), ["t-night"]);

    expect(deleted.pending.tagChanges).toEqual([update("t-bob", "night"), remove("t-bob")]);
    expect(tagEditorDisplay(MODEL, deleted.pending, ORDER).tags.map((tag) => tag.id)).toEqual(["t-alps", "t-beach", "t-calm", "t-loose"]);
    // A saved tag merged into a saved one goes with it at Save, so it gets no delete of its own, which would be refused.
    const intoSaved = withTagDeletes(MODEL, pending({ tagChanges: [update("t-bob", "Beach")] }), new Map(), ["t-beach"]);
    expect(intoSaved.pending.tagChanges).toEqual([update("t-bob", "Beach"), remove("t-beach")]);
  });

  it("passes a merged tag's held add or remove to the tag it merged into, unless one is held there already", () => {
    const merges = pending({ tagChanges: [update("t-beach", "Bob"), update("t-calm", "alps")] });
    expect([...itemTagChangesAfterMerges(MODEL, merges, held(["t-beach", "add"], ["t-calm", "add"], ["t-alps", "remove"]))]).toEqual([
      ["t-bob", { action: "add" }],
      ["t-alps", { action: "remove" }]
    ]);
    const changes = held(["t-loose", "add"]);
    expect(itemTagChangesAfterMerges(MODEL, merges, changes)).toBe(changes);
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
    const showIn = {
      tagShowIn: new Map([
        ["t-bob", { showsInNewProfiles: false, profileIds: [KIDS.id] }],
        ["t-alps", { showsInNewProfiles: true, profileIds: [TRAVEL_PROFILE.id] }]
      ]),
      categoryShowIn: new Map([
        ["mood", { showsInNewProfiles: false, profileIds: [KIDS.id] }],
        ["people", { showsInNewProfiles: true, profileIds: [] }]
      ])
    };
    const shown = shownIn(showIn);
    expect(shown.category("mood")).toBe(true);
    expect(shown.tag({ id: "t-calm", categoryId: "mood" })).toBe(true);
    expect(shown.tag({ id: "t-alps", categoryId: "places" })).toBe(false);
    // Bob's own Show in shows it, but its category's hides it.
    expect(shown.tag({ id: "t-bob", categoryId: "people" })).toBe(false);
    expect(shown.category("people")).toBe(false);
    // The default profile shows everything, whatever is held.
    const everywhere = tagRowsShown(null, MAIN_PROFILE, showIn);
    expect([everywhere.category("people"), everywhere.tag({ id: "t-alps", categoryId: "places" })]).toEqual([true, true]);
  });

  it("mark a category whose Show in, or one of whose tags' Show in, is held, even with that tag hidden", () => {
    const showIn = {
      tagShowIn: new Map([["t-beach", { showsInNewProfiles: true, profileIds: [] }]]),
      categoryShowIn: new Map([["people", { showsInNewProfiles: true, profileIds: [KIDS.id] }]])
    };
    const rows = tagCategoryRows(tagEditorDisplay(MODEL, createPendingTagEdits(), ORDER), new Set(), new Map(), MODEL, {
      shown: shownIn(showIn),
      held: showIn
    });
    expect(rows.map((row) => [row.name, row.chips.map((chip) => chip.name), row.unsaved])).toEqual([
      ["Places", ["alps"], true],
      ["People", [], true]
    ]);
  });
});

describe("Show in", () => {
  it("starts a saved tag or category from the profile list, a renamed tag keeping its own", () => {
    const edits = pending({ tagChanges: [update("t-bob", "Robert")] });
    expect(tagShowInBase(MODEL, "t-bob", PROFILES, NEW_PROFILES)).toEqual({ showsInNewProfiles: false, profileIds: [TRAVEL_PROFILE.id] });
    expect(tagShowInBase(MODEL, "t-beach", PROFILES, NEW_PROFILES)).toEqual({
      showsInNewProfiles: true,
      profileIds: [KIDS.id, TRAVEL_PROFILE.id]
    });
    expect(categoryShowInBase(MODEL, edits, "mood", PROFILES, NEW_PROFILES)).toEqual({ showsInNewProfiles: true, profileIds: [TRAVEL_PROFILE.id] });
  });

  it("starts a tag or category Save hasn't created yet in every profile, those added later included", () => {
    const edits = pending({ upsertCategories: new Map([["food", { id: "food", name: "Food", sortOrder: 3 }]]) });
    const everywhere = { showsInNewProfiles: true, profileIds: [KIDS.id, TRAVEL_PROFILE.id] };
    expect(tagShowInBase(MODEL, "t-sunset", PROFILES, NEW_PROFILES)).toEqual(everywhere);
    expect(categoryShowInBase(MODEL, edits, "food", PROFILES, NEW_PROFILES)).toEqual(everywhere);
  });

  it("counts a held Show in as an unsaved change", () => {
    expect(hasPendingTagEdits(pending({ categoryShowIn: new Map([["mood", { showsInNewProfiles: true, profileIds: [] }]]) }))).toBe(true);
    expect(hasPendingTagEdits(pending({ tagShowIn: new Map([["t-bob", { showsInNewProfiles: true, profileIds: [] }]]) }))).toBe(true);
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
    expect(newTagNameProblem("", tags)).toBe(EMPTY_FIELD);
    expect(newTagNameProblem("  ", tags)).toBe(EMPTY_FIELD);
    expect(newTagNameProblem(" ALPS ", tags)).toEqual({ message: "Use a name no other tag has." });
    expect(newTagNameProblem("loose", tags)).toEqual({ message: "Use a name no other tag has." });
    expect(newTagNameProblem("Sunset", tags)).toBeNull();
  });

  it("a name only a hidden tag or category has says the profile hides it", () => {
    const tags = tagEditorDisplay(MODEL, createPendingTagEdits(), ORDER).tags;
    const shown = tagRowsShown(hiddenInProfile(KIDS, MODEL.tags), KIDS, NOTHING_HELD);
    expect(newTagNameProblem("calm", tags, shown.tag)).toEqual({ message: "Use a name no other tag has. A tag this profile hides has it." });
    expect(newTagNameProblem(" BOB ", tags, shown.tag)).toEqual({ message: "Use a name no other tag has. A tag this profile hides has it." });
    expect(newTagNameProblem("beach", tags, shown.tag)).toEqual({ message: "Use a name no other tag has." });
    expect(newTagNameProblem("Sunset", tags, shown.tag)).toBeNull();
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
    const edits = pending({ tagChanges: [update("t-calm", "Shore"), update("t-bob", "Bob", "places")] });
    const tags = tagEditorDisplay(MODEL, edits, ORDER).tags;
    expect(newTagNameProblem("shore", tags)).toEqual({ message: "Use a name no other tag has." });
    expect(newTagNameProblem("bob", tags)).toEqual({ message: "Use a name no other tag has." });
  });

  it("a new tag may take a name a held rename or delete freed, since Save sends the changes in the order they were made", () => {
    const edits = pending({ tagChanges: [update("t-calm", "Quiet"), remove("t-bob")] });
    const tags = tagEditorDisplay(MODEL, edits, ORDER).tags;
    expect(newTagNameProblem("calm", tags)).toBeNull();
    expect(newTagNameProblem("Bob", tags)).toBeNull();
  });

  it("an edited tag's name is only refused empty, since another tag's merges the two", () => {
    expect(editTagNameProblem("  ")).toBe(EMPTY_FIELD);
    expect(editTagNameProblem("Bob")).toBeNull();
  });
});

describe("saving", () => {
  it("shows the model as a save of the changes leaves it: the catalog edited, in the editor's order, and the counts' adds and removes applied", () => {
    const saved = savedTagModel(
      MODEL,
      pending({
        upsertCategories: new Map([["food", { id: "food", name: "Food", sortOrder: 9 }]]),
        deleteCategoryIds: new Set(["mood"]),
        tagChanges: [update("t-beach", "Shore"), remove("t-bob")]
      }),
      ["people", "places", "food", "uncategorized"],
      held(["t-calm", "add"], ["t-beach", "remove"])
    );
    expect(saved.categories.map((category) => [category.id, category.name, category.sortOrder])).toEqual([
      ["people", "People", 0],
      ["places", "Places", 1],
      ["food", "Food", 2]
    ]);
    expect(saved.tags.find((tag) => tag.name === "Calm")).toEqual({ id: "t-calm", name: "Calm", categoryId: "" });
    expect(saved.tags.some((tag) => tag.name === "Bob" || tag.name === "Beach")).toBe(false);
    expect(saved.tagCounts).toEqual([{ tagId: "t-calm", itemCount: 1 }]);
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
      held(["t-beach", "add"], ["t-bob", "remove"], ["t-calm", "add"])
    );
    expect(saved.tagCounts).toEqual([
      { tagId: "t-beach", itemCount: 3 },
      { tagId: "t-calm", itemCount: 3 }
    ]);
    expect(saved.itemCount).toBe(3);
    const kept = savedTagModel(THREE, createPendingTagEdits(), ORDER, held(["t-calm", "add"]));
    expect(kept.tagCounts).toEqual([
      { tagId: "t-beach", itemCount: 2 },
      { tagId: "t-bob", itemCount: 3 },
      { tagId: "t-calm", itemCount: 3 }
    ]);
  });

  it("plans only changed categories, then the tags' changes, and item tags by id", () => {
    const steps = planTagEdits({
      model: MODEL,
      pending: pending({ deleteCategoryIds: new Set(["mood"]), tagChanges: [remove("t-bob")] }),
      order: ["places", "people", "mood", "uncategorized"],
      itemTagChanges: held(["t-calm", "add"], ["t-beach", "remove"]),
      itemIds: ["item-1"],
      ...NO_PROFILES
    });
    expect(steps).toEqual([
      { kind: "upsert-category", id: "people", name: "People", sortOrder: 1 },
      { kind: "delete-category", categoryId: "mood" },
      { kind: "delete-tag", id: "t-bob" },
      { kind: "apply-item-tags", itemIds: ["item-1"], addTagIds: ["t-calm"], removeTagIds: ["t-beach"] }
    ]);
  });

  it("sends Uncategorized, as the tab shows, for a new or moved tag whose category is deleted, or was new and never saved", () => {
    const steps = planTagEdits({
      model: MODEL,
      pending: pending({
        deleteCategoryIds: new Set(["people"]),
        tagChanges: [create("t-alice", "Alice", "people"), create("t-pizza", "Pizza", "food"), update("t-beach", "Shore", "people")]
      }),
      order: ["places", "mood", "uncategorized"],
      itemTagChanges: new Map(),
      itemIds: [],
      ...NO_PROFILES
    });
    expect(steps).toEqual([
      { kind: "delete-category", categoryId: "people" },
      { kind: "create-tag", id: "t-alice", name: "Alice", categoryId: "uncategorized" },
      { kind: "create-tag", id: "t-pizza", name: "Pizza", categoryId: "uncategorized" },
      { kind: "update-tag", id: "t-beach", name: "Shore", categoryId: "uncategorized" }
    ]);
  });

  it("sends a held Show in after the catalog's changes and before the item tags, by id, leaving out a deleted or merged tag's", () => {
    const toKids = { showsInNewProfiles: false, profileIds: [KIDS.id] };
    const steps = planTagEdits({
      model: MODEL,
      pending: pending({
        tagChanges: [update("t-beach", "Shore"), remove("t-calm"), update("t-loose", "alps")],
        tagShowIn: new Map([
          ["t-beach", toKids],
          ["t-calm", toKids],
          ["t-loose", toKids]
        ]),
        categoryShowIn: new Map([["people", toKids]])
      }),
      order: ORDER,
      itemTagChanges: held(["t-bob", "remove"]),
      itemIds: ["item-1"],
      profiles: PROFILES,
      newProfiles: NEW_PROFILES,
      clientId: "client-1"
    });
    expect(steps.map((step) => step.kind)).toEqual(["update-tag", "delete-tag", "update-tag", "set-visibility", "apply-item-tags"]);
    expect(steps.flatMap((step) => (step.kind === "set-visibility" ? [step.request] : []))).toEqual([
      {
        changes: [
          { kind: "category", id: "people", showsInNewProfiles: false, profileIds: [KIDS.id] },
          { kind: "tag", id: "t-beach", showsInNewProfiles: false, profileIds: [KIDS.id] }
        ],
        clientId: "client-1"
      }
    ]);
  });

  it("sends a new tag's or category's held Show in only when it differs from every profile", () => {
    const plan = (choice: { showsInNewProfiles: boolean; profileIds: string[] }) =>
      planTagEdits({
        model: MODEL,
        pending: pending({
          upsertCategories: new Map([["food", { id: "food", name: "Food", sortOrder: 3 }]]),
          tagChanges: [create("t-sunset", "Sunset", "food")],
          tagShowIn: new Map([["t-sunset", choice]]),
          categoryShowIn: new Map([["food", choice]])
        }),
        order: ["places", "mood", "people", "food", "uncategorized"],
        itemTagChanges: new Map(),
        itemIds: [],
        profiles: PROFILES,
        newProfiles: NEW_PROFILES,
        clientId: "client-1"
      });
    expect(plan({ showsInNewProfiles: true, profileIds: [KIDS.id, TRAVEL_PROFILE.id] }).map((step) => step.kind)).toEqual(["upsert-category", "create-tag"]);
    const toTravel = { showsInNewProfiles: false, profileIds: [TRAVEL_PROFILE.id] };
    const steps = plan(toTravel);
    expect(steps.map((step) => step.kind)).toEqual(["upsert-category", "create-tag", "set-visibility"]);
    expect(steps.at(-1)).toMatchObject({
      request: { changes: [{ kind: "category", id: "food", ...toTravel }, { kind: "tag", id: "t-sunset", ...toTravel }] }
    });
  });

  it("sends each step to its route, tags and Auto Tag's files by id", () => {
    expect(tagSaveRequest({ kind: "upsert-category", id: "c", name: "C", sortOrder: 2 })).toEqual({
      route: "/api/tag-editor/upsert-category",
      body: { id: "c", name: "C", sortOrder: 2 },
      label: "Category update"
    });
    expect(tagSaveRequest({ kind: "delete-category", categoryId: "c" }).body).toEqual({ categoryId: "c", newCategoryId: null });
    expect(tagSaveRequest({ kind: "create-tag", id: "t", name: "T", categoryId: "" })).toMatchObject({
      route: "/api/tag-editor/create-tag",
      body: { id: "t", name: "T", categoryId: "" }
    });
    const request = { changes: [{ kind: "category" as const, id: "c", showsInNewProfiles: true, profileIds: [] }], clientId: "client-1" };
    expect(tagSaveRequest({ kind: "set-visibility", request })).toEqual({
      route: "/api/profiles/visibility",
      body: request,
      label: "Visibility update"
    });
    expect(tagSaveRequest({ kind: "update-tag", id: "a", name: "B", categoryId: null })).toMatchObject({
      route: "/api/tag-editor/update-tag",
      body: { id: "a", name: "B", categoryId: null },
      label: "Tag rename"
    });
    expect(tagSaveRequest({ kind: "delete-tag", id: "t" })).toMatchObject({ body: { id: "t" }, label: "Tag delete" });
    expect(tagSaveRequest({ kind: "apply-item-tags", itemIds: ["i"], addTagIds: ["a"], removeTagIds: [] })).toMatchObject({
      body: { itemIds: ["i"], addTagIds: ["a"], removeTagIds: [] },
      label: "Tag apply"
    });
    expect(tagSaveRequest({ kind: "apply-auto-tag", assignments: [{ tagId: "s", itemIds: ["i"] }] })).toEqual({
      route: "/api/autotag/apply",
      body: { assignments: [{ tagId: "s", itemIds: ["i"] }] },
      label: "Auto-tag apply"
    });
  });

});

describe("tagsByCategory", () => {
  it("lists every category with its tags in name order, matching a tag's category id ignoring case and no id as Uncategorized", () => {
    const categories = [
      { id: "places", name: "Places", sortOrder: 0 },
      { id: "empty", name: "Empty", sortOrder: 1 },
      { id: "uncategorized", name: "Uncategorized", sortOrder: Number.MAX_SAFE_INTEGER }
    ];
    const tags = [
      { id: "t-paris", name: "Paris", categoryId: "PLACES" },
      { id: "t-alps", name: "Alps", categoryId: "places" },
      { id: "t-loose", name: "Loose", categoryId: "" }
    ];
    expect(tagsByCategory(categories, tags).map(({ category, tags: held }) => [category.id, held.map((tag) => tag.name)])).toEqual([
      ["places", ["Alps", "Paris"]],
      ["empty", []],
      ["uncategorized", ["Loose"]]
    ]);
  });
});
