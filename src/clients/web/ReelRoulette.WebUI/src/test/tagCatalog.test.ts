import { signal } from "@preact/signals";
import { describe, expect, it, vi } from "vitest";
import { UnauthorizedError } from "../api/serverRequest";
import type { AppApi } from "../state/appApi";
import { createTagCatalog, groupByCategory } from "../tags/tagCatalog";

const CATALOG = {
  categories: [{ id: "cat-places", name: "Places", sortOrder: 0 }],
  tags: [{ id: "t-beach", name: "Beach", categoryId: "cat-places" }],
  tagCounts: [],
  itemCount: 0
};

/** A catalog with a fake model route and a fake connection whose events the test sends, needed while `needed` is. */
function setup(needed = signal(false)) {
  const handlers = new Map<string, (payload: any) => void>();
  const postJson = vi.fn(async () => CATALOG);
  const relayed: string[] = [];
  const catalog = createTagCatalog({
    api: {
      postJson: postJson as unknown as AppApi["postJson"],
      relayLog: async (_level: string, message: string) => void relayed.push(message)
    } as Pick<AppApi, "postJson" | "relayLog">,
    connection: { on: (event: string, handler: (payload: any) => void) => void handlers.set(event, handler) } as any,
    needed
  });
  const send = (event: string, payload: unknown = {}) => handlers.get(event)!(payload);
  return { catalog, postJson, relayed, send };
}

describe("tag catalog", () => {
  it("gives the catalog after a resync only once the presets reload it asked for has ended, taking one loaded since, or loading it", async () => {
    const { catalog, postJson, send } = setup();
    const resynced: unknown[] = [];
    catalog.onResynced((taken) => resynced.push(taken));

    send("resyncRequired");
    // A tab loads the catalog the resync dropped before the presets land; it is the catalog after the resync.
    await catalog.load();
    expect(resynced).toEqual([]);
    send("resyncPresetsEnded");
    await vi.waitFor(() => expect(resynced).toEqual([{ categories: CATALOG.categories, tags: CATALOG.tags }]));
    expect(postJson).toHaveBeenCalledTimes(1);

    // With none loaded since the resync, it loads one.
    send("resyncRequired");
    send("resyncPresetsEnded");
    await vi.waitFor(() => expect(resynced).toHaveLength(2));
    expect(postJson).toHaveBeenCalledTimes(2);
  });

  it("gives nothing after a resync when the catalog fails to load, relaying the failure unless it was a 401, which relayed its own", async () => {
    const { catalog, postJson, relayed, send } = setup();
    const resynced: unknown[] = [];
    catalog.onResynced((taken) => resynced.push(taken));

    postJson.mockRejectedValueOnce(new UnauthorizedError());
    send("resyncRequired");
    send("resyncPresetsEnded");
    await vi.waitFor(() => expect(postJson).toHaveBeenCalledTimes(1));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect([resynced, relayed]).toEqual([[], []]);

    postJson.mockRejectedValueOnce(new Error("offline"));
    send("resyncRequired");
    send("resyncPresetsEnded");
    await vi.waitFor(() => expect(relayed).toHaveLength(1));
    expect(relayed[0]).toContain("tags=resync-load-failed");
    expect(resynced).toEqual([]);
  });

  it("loads while something needs it and none has loaded, again after a resync drops it, and not while nothing needs it", async () => {
    const needed = signal(false);
    const { catalog, postJson, send } = setup(needed);
    expect(postJson).not.toHaveBeenCalled();

    needed.value = true;
    await vi.waitFor(() => expect(catalog.catalog.value).not.toBeNull());
    expect(postJson).toHaveBeenCalledTimes(1);

    send("resyncRequired");
    await vi.waitFor(() => expect(catalog.catalog.value).not.toBeNull());
    expect(postJson).toHaveBeenCalledTimes(2);

    needed.value = false;
    send("resyncRequired");
    await Promise.resolve();
    expect(postJson).toHaveBeenCalledTimes(2);
    expect(catalog.catalog.value).toBeNull();
  });

  it("loads once, and not again while it has one", async () => {
    const { catalog, postJson } = setup();

    await Promise.all([catalog.ensureLoaded(), catalog.ensureLoaded()]);
    await catalog.ensureLoaded();

    expect(postJson).toHaveBeenCalledTimes(1);
    expect(postJson).toHaveBeenCalledWith("/api/tag-editor/model", { itemIds: [] });
    expect(catalog.catalog.value).toEqual({ categories: CATALOG.categories, tags: CATALOG.tags });
  });

  it("takes a catalog change from any client", () => {
    const { catalog, send } = setup();
    catalog.take(CATALOG);

    send("tagCatalogChanged", { reason: "rename", categories: [], tags: [{ id: "t-beach", name: "Shore", categoryId: "" }], merges: [] });
    expect(catalog.catalog.value).toEqual({ categories: [], tags: [{ id: "t-beach", name: "Shore", categoryId: "" }] });
  });

  it("drops the catalog on a resync, which may have missed a change, and loads it again when asked", async () => {
    const { catalog, postJson, send } = setup();
    catalog.take(CATALOG);

    send("resyncRequired");
    expect(catalog.catalog.value).toBeNull();
    await catalog.ensureLoaded();

    expect(postJson).toHaveBeenCalledTimes(1);
    expect(catalog.catalog.value?.tags).toEqual(CATALOG.tags);
  });
});

describe("grouping by category", () => {
  const CATEGORIES = [
    { id: "cat-people", name: "People", sortOrder: 1 },
    { id: "cat-places", name: "Places", sortOrder: 0 },
    { id: "cat-mood", name: "mood", sortOrder: 1 },
    { id: "cat-empty", name: "Empty", sortOrder: 0 },
    // The server may give Uncategorized any sort order; it still comes last.
    { id: "uncategorized", name: "Uncategorized", sortOrder: -5 }
  ];
  const grouped = (items: { name: string; categoryId: string }[]) =>
    groupByCategory(CATEGORIES, items, (item) => item).map((group) => [group.category.id, group.category.name, group.items.map((item) => item.name)]);

  it("orders the categories as the Tags tab does, by saved order, then name, with Uncategorized last, and each one's items by name", () => {
    expect(
      grouped([
        { name: "Zed", categoryId: "uncategorized" },
        { name: "Bob", categoryId: "cat-people" },
        { name: "Calm", categoryId: "CAT-MOOD" },
        { name: "Alice", categoryId: "cat-people" },
        { name: "Beach", categoryId: "cat-places" }
      ])
    ).toEqual([
      ["cat-places", "Places", ["Beach"]],
      ["cat-mood", "mood", ["Calm"]],
      ["cat-people", "People", ["Alice", "Bob"]],
      ["uncategorized", "Uncategorized", ["Zed"]]
    ]);
  });

  it("puts an item without a category, or with one the catalog lacks, under Uncategorized, and leaves out categories without items", () => {
    expect(
      grouped([
        { name: "Loose", categoryId: "" },
        { name: "Stray", categoryId: "cat-gone" },
        { name: "Beach", categoryId: "cat-places" }
      ])
    ).toEqual([
      ["cat-places", "Places", ["Beach"]],
      ["uncategorized", "Uncategorized", ["Loose", "Stray"]]
    ]);
    expect(groupByCategory([], [{ name: "Beach", categoryId: "cat-places" }], (item) => item).map((group) => group.category.name)).toEqual(["Uncategorized"]);
    expect(groupByCategory(CATEGORIES, [], (item: { name: string; categoryId: string }) => item)).toEqual([]);
  });

  it("lists every category with withEmpty, Uncategorized included though nothing is in it", () => {
    expect(
      groupByCategory(CATEGORIES, [{ name: "Beach", categoryId: "cat-places" }], (item) => item, { withEmpty: true }).map((group) => [
        group.category.id,
        group.items.length
      ])
    ).toEqual([
      ["cat-empty", 0],
      ["cat-places", 1],
      ["cat-mood", 0],
      ["cat-people", 0],
      ["uncategorized", 0]
    ]);
  });
});
