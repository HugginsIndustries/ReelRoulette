import { describe, expect, it } from "vitest";
import { HttpStatusError, UnauthorizedError } from "../api/serverRequest";
import {
  applyTagSaveLocally,
  createTagSaveSession,
  planTagEditorSave,
  runTagEditorSave,
  type TaggedItem,
  type TagSaveStep
} from "../library/tagSave";
import { TAG_GONE } from "./serverReasons";

const people = { id: "people", name: "People", sortOrder: 0 };
const places = { id: "places", name: "Places", sortOrder: 1 };
const years = { id: "years", name: "Years", sortOrder: 2 };

function item(id: string, tagIds: string[]): TaggedItem {
  return { id, tagIds: tagIds.slice() };
}

describe("planTagEditorSave", () => {
  it("sends an item-tag edit without upserting unchanged categories or fetching the model", async () => {
    const steps = planTagEditorSave({
      baselineCategories: [people, places],
      displayCategories: [people, places],
      catalogChanges: [],
      itemIds: ["item-1"],
      addTagIds: ["Night"],
      removeTagIds: [],
      autoTagAssignments: []
    });

    expect(steps).toEqual([
      { kind: "apply-item-tags", itemIds: ["item-1"], addTagIds: ["Night"], removeTagIds: [] }
    ]);
    const posted: TagSaveStep[] = [];
    const result = await runTagEditorSave(steps, {
      post: async (step) => {
        posted.push(step);
      },
      label: () => "Tag apply"
    });
    expect(result.ok).toBe(true);
    expect(result.failure).toBeNull();
    expect(posted).toEqual(steps);
    expect(posted.some((step) => step.kind === "upsert-category")).toBe(false);
  });

  it("upserts a reordered category and leaves an unchanged category out", () => {
    const steps = planTagEditorSave({
      baselineCategories: [people, places, years],
      displayCategories: [
        { ...places, sortOrder: 0 },
        { ...people, sortOrder: 1 },
        years
      ],
      catalogChanges: [],
      itemIds: [],
      addTagIds: [],
      removeTagIds: [],
      autoTagAssignments: []
    });

    expect(steps.map((step) => step.kind === "upsert-category" ? step.id : step.kind)).toEqual(["places", "people"]);
  });

  it("leaves categories alone when stored sort numbers are not their display indexes", () => {
    const steps = planTagEditorSave({
      baselineCategories: [
        { id: "people", name: "People", sortOrder: 10 },
        { id: "places", name: "Places", sortOrder: 20 }
      ],
      displayCategories: [
        { id: "people", name: "People", sortOrder: 0 },
        { id: "places", name: "Places", sortOrder: 1 }
      ],
      catalogChanges: [],
      itemIds: ["item-1"],
      addTagIds: ["Night"],
      removeTagIds: [],
      autoTagAssignments: []
    });

    expect(steps).toEqual([
      { kind: "apply-item-tags", itemIds: ["item-1"], addTagIds: ["Night"], removeTagIds: [] }
    ]);
  });

  it("upserts a category whose name changed only in case", () => {
    const steps = planTagEditorSave({
      baselineCategories: [people],
      displayCategories: [{ id: "people", name: "people", sortOrder: 0 }],
      catalogChanges: [],
      itemIds: [],
      addTagIds: [],
      removeTagIds: [],
      autoTagAssignments: []
    });

    expect(steps).toEqual([
      { kind: "upsert-category", id: "people", name: "people", sortOrder: 0 }
    ]);
  });
});

describe("planTagEditorSave in profiles", () => {
  it("sends Show in after the tags' changes, before the item tags", () => {
    const visibility = {
      changes: [{ kind: "tag" as const, id: "t-night", showsInNewProfiles: false, profileIds: ["kids"] }],
      clientId: "client-1"
    };
    const steps = planTagEditorSave({
      baselineCategories: [people],
      displayCategories: [people, places],
      catalogChanges: [
        { kind: "create-tag", id: "t-night", name: "Night", categoryId: "places" },
        { kind: "delete-tag", id: "t-dusk" }
      ],
      visibility,
      itemIds: ["item-1"],
      addTagIds: ["t-night"],
      removeTagIds: [],
      autoTagAssignments: []
    });
    expect(steps).toEqual([
      { kind: "upsert-category", id: "places", name: "Places", sortOrder: 1 },
      { kind: "create-tag", id: "t-night", name: "Night", categoryId: "places" },
      { kind: "delete-tag", id: "t-dusk" },
      { kind: "set-visibility", request: visibility },
      { kind: "apply-item-tags", itemIds: ["item-1"], addTagIds: ["t-night"], removeTagIds: [] }
    ]);
  });

  it("sends the catalog's changes in the order they were made, so a new tag can take a name a rename freed, a rename can merge into a new tag, and a category's delete moves the tags it holds by then", () => {
    const catalogChanges = [
      { kind: "update-tag" as const, id: "t-comedy", name: "Comedies", categoryId: null },
      { kind: "create-tag" as const, id: "t-new", name: "Comedy", categoryId: "" },
      { kind: "update-tag" as const, id: "t-funny", name: "Comedy", categoryId: "people" },
      { kind: "delete-category" as const, categoryId: "people" },
      { kind: "delete-tag" as const, id: "t-old" }
    ];
    const steps = planTagEditorSave({
      baselineCategories: [people],
      displayCategories: [people],
      catalogChanges,
      itemIds: [],
      addTagIds: [],
      removeTagIds: [],
      autoTagAssignments: []
    });
    expect(steps).toEqual([
      catalogChanges[0],
      { ...catalogChanges[1], categoryId: "uncategorized" },
      catalogChanges[2],
      catalogChanges[3],
      catalogChanges[4]
    ]);
  });

  it("leaves a Show in step out of the tiles, which it doesn't change", () => {
    const items = [item("a", ["Day"])];
    applyTagSaveLocally(items, [{ kind: "set-visibility", request: { changes: [{ kind: "tag", id: "t-day", showsInNewProfiles: true, profileIds: [] }], clientId: "c" } }]);
    expect(items[0]!.tagIds).toEqual(["Day"]);
  });
});

describe("tag save apply", () => {
  it("closes over an immediate tile update and ignores the save's own echo", () => {
    const items = [item("a", ["Day"])];
    const steps: TagSaveStep[] = [
      { kind: "update-tag", id: "Day", name: "Evening", categoryId: null },
      { kind: "apply-item-tags", itemIds: ["a"], addTagIds: ["Night"], removeTagIds: [] }
    ];
    const session = createTagSaveSession();
    const handle = session.begin(items, steps, false);
    expect(items[0]?.tagIds).toEqual(["Day", "Night"]);

    let reloads = 0;
    const ownEcho = { itemIds: ["a"], addedTagIds: ["Night"], removedTagIds: [] };
    const echoed = session.onEcho(ownEcho, true);
    if (!echoed.skipPatch) {
      items[0]!.tagIds = items[0]!.tagIds.concat(ownEcho.addedTagIds);
    }
    if (echoed.reload) {
      reloads += 1;
    }
    const landed = session.succeed(handle, true);
    if (landed.reload) {
      reloads += 1;
    }
    expect(echoed).toEqual({ skipPatch: true, reload: true });
    expect(landed.reload).toBe(false);
    expect(reloads).toBe(1);
    expect(items[0]?.tagIds).toEqual(["Day", "Night"]);
  });

  it("reloads once when a save has no item-tag echo and a tag filter can change membership", () => {
    const session = createTagSaveSession();
    const items: TaggedItem[] = [];
    const handle = session.begin(items, [], false);
    const landed = session.succeed(handle, true);
    const again = session.succeed(handle, true);
    expect(landed).toEqual({ skipPatch: true, reload: true });
    expect(again.reload).toBe(false);
  });

  it("keeps the accepted prefix when a later step throws", async () => {
    const steps: TagSaveStep[] = [
      { kind: "update-tag", id: "Day", name: "Evening", categoryId: null },
      { kind: "apply-item-tags", itemIds: ["a"], addTagIds: ["Night"], removeTagIds: [] }
    ];
    const result = await runTagEditorSave(steps, {
      post: async (step) => {
        if (step.kind === "apply-item-tags") {
          throw new Error("network down");
        }
      },
      label: (step) => (step.kind === "apply-item-tags" ? "Tag apply" : "Tag rename")
    });
    expect(result.ok).toBe(false);
    expect(result.accepted).toEqual([steps[0]]);
    expect(result.failed).toEqual(steps[1]);
    expect(result.failure).toEqual({ text: "Tag apply failed: network down", logText: "Tag apply failed: network down" });
  });

  it("has no error to show for a step the server answered with 401, whose pairing prompt shows instead", async () => {
    const steps: TagSaveStep[] = [{ kind: "apply-item-tags", itemIds: ["a"], addTagIds: ["Night"], removeTagIds: [] }];
    const result = await runTagEditorSave(steps, {
      post: async () => {
        throw new UnauthorizedError();
      },
      label: () => "Tag apply"
    });
    expect(result).toEqual({ ok: false, accepted: [], failed: steps[0], failure: null });
  });

  it("reports the refused step with the server's reason, or without one, keeping its status for the log, and sends no step after it", async () => {
    const steps: TagSaveStep[] = [
      { kind: "create-tag", id: "Night", name: "Night", categoryId: "uncategorized" },
      { kind: "delete-tag", id: "Day" },
      { kind: "apply-item-tags", itemIds: ["a"], addTagIds: ["Night"], removeTagIds: [] }
    ];
    const posted: TagSaveStep["kind"][] = [];
    const result = await runTagEditorSave(steps, {
      post: async (step) => {
        posted.push(step.kind);
        if (step.kind === "delete-tag") {
          throw new HttpStatusError(409, TAG_GONE);
        }
      },
      label: (step) => (step.kind === "delete-tag" ? "Tag delete" : "Other")
    });
    expect(result).toEqual({
      ok: false,
      accepted: [steps[0]],
      failed: steps[1],
      failure: { text: `Tag delete failed: ${TAG_GONE}`, logText: "Tag delete failed (HTTP 409)." }
    });
    expect(posted).toEqual(["create-tag", "delete-tag"]);

    const withoutReason = await runTagEditorSave([steps[1]!], {
      post: async () => {
        throw new HttpStatusError(500);
      },
      label: () => "Tag delete"
    });
    expect(withoutReason.failure).toEqual({ text: "Tag delete failed.", logText: "Tag delete failed (HTTP 500)." });
  });

  it("still applies an echo from another client", () => {
    const session = createTagSaveSession();
    const decision = session.onEcho(
      { itemIds: ["other"], addedTagIds: ["Night"], removedTagIds: [] },
      true
    );
    expect(decision).toEqual({ skipPatch: false, reload: false });
  });

  it("keeps the older echo when the newer save finishes first", () => {
    const items = [item("a", ["Day"])];
    const session = createTagSaveSession();
    const older = session.begin(items, [add("Night")], false);
    const newer = session.begin(items, [add("Evening")], true);
    const landed = session.succeed(newer, false);
    const olderEcho = session.onEcho({ itemIds: ["a"], addedTagIds: ["Night"], removedTagIds: [] }, false);
    const olderLanded = session.succeed(older, false);
    expect(landed.reload).toBe(true);
    expect(olderEcho).toEqual({ skipPatch: true, reload: false });
    expect(olderLanded.reload).toBe(false);
    expect(items[0]?.tagIds).toEqual(["Day", "Night", "Evening"]);
  });

  it("keeps the older echo when the newer save fails", () => {
    const items = [item("a", ["Day"])];
    const session = createTagSaveSession();
    session.begin(items, [add("Night")], false);
    const newer = session.begin(items, [add("Evening")], false);
    session.fail(newer, items, []);
    const olderEcho = session.onEcho({ itemIds: ["a"], addedTagIds: ["Night"], removedTagIds: [] }, false);
    expect(items[0]?.tagIds).toEqual(["Day", "Night"]);
    expect(olderEcho).toEqual({ skipPatch: true, reload: false });
  });

  it("keeps the newer tags when the older save fails", () => {
    const items = [item("a", ["Day"])];
    const session = createTagSaveSession();
    const older = session.begin(items, [add("Night")], false);
    session.begin(items, [add("Evening")], false);
    session.fail(older, items, []);
    expect(items[0]?.tagIds).toEqual(["Day", "Evening"]);
  });

  it("keeps a tag that arrived after the save started", () => {
    const items = [item("a", ["Day"])];
    const session = createTagSaveSession();
    const handle = session.begin(items, [add("Night")], false);
    items[0]?.tagIds.push("Bonus");
    session.fail(handle, items, []);
    expect(items[0]?.tagIds).toEqual(["Day", "Bonus"]);
  });

  it("rolls back the tail after an accepted rename and keeps a tag that arrived during the save", () => {
    const items = [item("a", ["Day"])];
    const rename: TagSaveStep = { kind: "update-tag", id: "Day", name: "Evening", categoryId: null };
    const session = createTagSaveSession();
    const handle = session.begin(items, [rename, add("Night")], false);
    items[0]?.tagIds.push("Bonus");
    session.fail(handle, items, [rename]);
    expect(items[0]?.tagIds).toEqual(["Day", "Bonus"]);
  });

  it("reloads once when the save started under a tag filter that is now empty", () => {
    const session = createTagSaveSession();
    const handle = session.begin([item("a", ["Day"])], [], false, true);
    const landed = session.succeed(handle, false);
    const again = session.succeed(handle, false);
    expect(landed).toEqual({ skipPatch: true, reload: true });
    expect(again.reload).toBe(false);
  });

  it("does not reload when the save did not start under a tag filter", () => {
    const session = createTagSaveSession();
    const handle = session.begin([item("a", ["Day"])], [], false, false);
    expect(session.succeed(handle, false).reload).toBe(false);
  });

  it("treats a per-tag auto-tag event for a subset of items as its own and leaves another item tag alone", () => {
    const session = createTagSaveSession();
    session.begin([item("a", ["Day"])], [autoTags([
      ["Cat", ["a", "b"]],
      ["Dog", ["c", "d"]]
    ])], false);
    const cat = session.onEcho({ itemIds: ["a"], addedTagIds: ["Cat"], removedTagIds: [] }, false);
    const other = session.onEcho({ itemIds: ["a"], addedTagIds: ["Night"], removedTagIds: [] }, false);
    expect(cat).toEqual({ skipPatch: true, reload: false });
    expect(other).toEqual({ skipPatch: false, reload: false });
  });

  it("does not treat a subset of an item-tag echo as that save", () => {
    const session = createTagSaveSession();
    session.begin([item("a", ["Day"])], [{
      kind: "apply-item-tags",
      itemIds: ["a", "b"],
      addTagIds: ["Night"],
      removeTagIds: []
    }], false);
    const decision = session.onEcho({ itemIds: ["a"], addedTagIds: ["Night"], removedTagIds: [] }, false);
    expect(decision).toEqual({ skipPatch: false, reload: false });
  });

  it("lets the smaller auto-tag save take the matching event", () => {
    const session = createTagSaveSession();
    session.begin([item("a", ["Day"])], [auto("Cat", ["a", "b", "c"])], false);
    session.begin([item("a", ["Day"])], [auto("Cat", ["a"])], true);
    const decision = session.onEcho({ itemIds: ["a"], addedTagIds: ["Cat"], removedTagIds: [] }, false);
    expect(decision).toEqual({ skipPatch: true, reload: true });
  });

  it("retires an auto-tag assignment with no changed items and applies a later event for that tag", () => {
    const session = createTagSaveSession();
    const handle = session.begin([item("a", ["Day"])], [autoTags([
      ["Cat", ["a", "b"]],
      ["Dog", ["c"]]
    ])], false);
    session.noteAutoTagResult(handle, [{ tagId: "Dog", changedItemIds: ["c"] }]);
    const cat = session.onEcho({ itemIds: ["a"], addedTagIds: ["Cat"], removedTagIds: [] }, false);
    const dog = session.onEcho({ itemIds: ["c"], addedTagIds: ["Dog"], removedTagIds: [] }, false);
    expect(cat).toEqual({ skipPatch: false, reload: false });
    expect(dog).toEqual({ skipPatch: true, reload: false });
  });

  it("retires an auto-tag whose tag was not written when another tag changed the same item", () => {
    const session = createTagSaveSession();
    const handle = session.begin([item("a", ["Day"])], [autoTags([
      ["Cat", ["a"]],
      ["Dog", ["a"]]
    ])], false);
    session.noteAutoTagResult(handle, [{ tagId: "Dog", changedItemIds: ["a"] }]);
    const cat = session.onEcho({ itemIds: ["a"], addedTagIds: ["Cat"], removedTagIds: [] }, false);
    const dog = session.onEcho({ itemIds: ["a"], addedTagIds: ["Dog"], removedTagIds: [] }, false);
    expect(cat).toEqual({ skipPatch: false, reload: false });
    expect(dog).toEqual({ skipPatch: true, reload: false });
  });

  it("keeps a confirmed tag when the save then fails", () => {
    const items = [item("a", ["Day"])];
    const session = createTagSaveSession();
    const handle = session.begin(items, [add("Night")], false);
    const echoed = session.onEcho({ itemIds: ["a"], addedTagIds: ["Night"], removedTagIds: [] }, false);
    expect(echoed).toEqual({ skipPatch: true, reload: false });

    items[0]!.tagIds = ["Day"];
    expect(session.fail(handle, items, [])).toBe(false);
    expect(items[0]?.tagIds).toEqual(["Day", "Night"]);
  });

  it("projects an in-flight save onto items that were replaced", () => {
    const session = createTagSaveSession();
    session.begin([item("a", ["Day"])], [add("Night")], false);
    const current = [item("a", ["Day"])];
    session.project(current);
    expect(current[0]?.tagIds).toEqual(["Day", "Night"]);
  });

  it("keeps a confirmed auto-tag assignment when the other one rolls back", () => {
    const items = [item("a", ["Day"]), item("c", ["Day"])];
    const session = createTagSaveSession();
    const handle = session.begin(items, [autoTags([
      ["Cat", ["a"]],
      ["Dog", ["c"]]
    ])], false);
    const dog = session.onEcho({ itemIds: ["c"], addedTagIds: ["Dog"], removedTagIds: [] }, false);
    expect(dog).toEqual({ skipPatch: true, reload: false });

    items[0]!.tagIds = ["Day"];
    items[1]!.tagIds = ["Day"];
    expect(session.fail(handle, items, [])).toBe(true);
    expect(items[0]?.tagIds).toEqual(["Day"]);
    expect(items[1]?.tagIds).toEqual(["Day", "Dog"]);
  });

  it("rolls back an auto-tag the server did not newly write", () => {
    const items = [item("a", ["Day"])];
    const session = createTagSaveSession();
    const handle = session.begin(items, [auto("Cat", ["a"])], false);
    session.noteAutoTagResult(handle, []);
    expect(session.fail(handle, items, [])).toBe(true);
    expect(items[0]?.tagIds).toEqual(["Day"]);
  });

  it("applies an item-tag save to the tile with that item id, not to one whose path differs only in case", () => {
    const items = [item("id-upper", ["Day"]), item("id-lower", ["Day"])];
    applyTagSaveLocally(items, [{ kind: "apply-item-tags", itemIds: ["id-lower"], addTagIds: ["Night"], removeTagIds: [] }]);
    expect(items.map((entry) => entry.tagIds)).toEqual([["Day"], ["Day", "Night"]]);
  });

  it("applies an auto-tag save by its item ids", () => {
    const items = [item("id-upper", ["Day"]), item("id-lower", ["Day"])];
    applyTagSaveLocally(items, [{
      kind: "apply-auto-tag",
      assignments: [{ tagId: "Cat", itemIds: ["id-lower"] }]
    }]);
    expect(items.map((entry) => entry.tagIds)).toEqual([["Day"], ["Day", "Cat"]]);
  });

  it("does not treat an auto-tag event for another item id as that save", () => {
    const session = createTagSaveSession();
    session.begin([item("id-lower", ["Day"])], [auto("Cat", ["id-lower"])], false);
    const other = session.onEcho({ itemIds: ["id-upper"], addedTagIds: ["Cat"], removedTagIds: [] }, false);
    const own = session.onEcho({ itemIds: ["id-lower"], addedTagIds: ["Cat"], removedTagIds: [] }, false);
    expect(other).toEqual({ skipPatch: false, reload: false });
    expect(own).toEqual({ skipPatch: true, reload: false });
  });

  it("matches item ids exactly, so an id in another casing names no tile and its echo isn't the save's", () => {
    const items = [item("item-a", ["Day"])];
    applyTagSaveLocally(items, [{ kind: "apply-item-tags", itemIds: ["ITEM-A"], addTagIds: ["Night"], removeTagIds: [] }]);
    expect(items[0]?.tagIds).toEqual(["Day"]);

    const session = createTagSaveSession();
    const steps: TagSaveStep[] = [{ kind: "apply-item-tags", itemIds: ["item-a"], addTagIds: ["Night"], removeTagIds: [] }];
    session.begin([item("item-a", ["Day"])], steps, false);
    expect(session.onEcho({ itemIds: ["ITEM-A"], addedTagIds: ["Night"], removedTagIds: [] }, false)).toEqual({
      skipPatch: false,
      reload: false
    });
    expect(session.onEcho({ itemIds: ["item-a"], addedTagIds: ["Night"], removedTagIds: [] }, false)).toEqual({
      skipPatch: true,
      reload: false
    });
  });

  it("stops waiting for events a resync replaced, so a later save's projection leaves a tile another device changed", () => {
    const session = createTagSaveSession();
    const first = session.begin([item("a", ["Day"])], [add("Night")], false);
    session.succeed(first, false);
    // The save's event, past 1,000 items, came as a resync in its place.
    session.forgetEchoes();

    // Another device took Night off, and a later save projects every save this page still waits for.
    const current = [item("a", ["Day"]), item("b", [])];
    session.begin(current, [{ kind: "apply-item-tags", itemIds: ["b"], addTagIds: ["Cat"], removeTagIds: [] }], false);
    session.project(current);
    expect(current.map((entry) => entry.tagIds)).toEqual([["Day"], ["Cat"]]);
  });

  it("rolls back a save still on its way when it fails after a resync, since the forgotten event confirmed nothing", () => {
    const items = [item("a", ["Day"])];
    const session = createTagSaveSession();
    const handle = session.begin(items, [add("Night")], false);
    session.forgetEchoes();
    expect(session.fail(handle, items, [])).toBe(true);
    expect(items[0]?.tagIds).toEqual(["Day"]);
  });

  it("leaves the tiles alone for a tag's create, rename, and delete, which change only the catalog", () => {
    const items = [item("a", ["Day", "Night"])];
    applyTagSaveLocally(items, [
      { kind: "create-tag", id: "Dawn", name: "Dawn", categoryId: "" },
      { kind: "update-tag", id: "Day", name: "Morning", categoryId: "people" },
      { kind: "delete-tag", id: "Night" }
    ]);
    expect(items[0]?.tagIds).toEqual(["Day", "Night"]);
  });
});

function add(tag: string): TagSaveStep {
  return { kind: "apply-item-tags", itemIds: ["a"], addTagIds: [tag], removeTagIds: [] };
}

function auto(tag: string, itemIds: string[]): TagSaveStep {
  return autoTags([[tag, itemIds]]);
}

function autoTags(assignments: Array<[string, string[]]>): TagSaveStep {
  return {
    kind: "apply-auto-tag",
    assignments: assignments.map(([tagId, itemIds]) => ({ tagId, itemIds }))
  };
}
