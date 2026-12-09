import { computed, signal } from "@preact/signals";
import { describe, expect, it, vi } from "vitest";
import type { TagSaveStep } from "../library/tagSave";
import { createLibrarySelection } from "../library/librarySelection";
import { createAppApi } from "../state/appApi";
import { createAppStore } from "../state/appStore";
import { createDeviceStore } from "../state/deviceStore";
import { createAutoTag, type AutoTag } from "../tags/autoTag";
import { createTagCatalog } from "../tags/tagCatalog";
import { createTagEditor } from "../tags/tagEditor";
import { memoryStorage } from "./memoryStorage";
import { profileValues } from "./profileFixtures";

/** The server's reason when Auto Tag's Apply names a tag another device deleted (409), word for word. */
const TAG_GONE = "One of the tags no longer exists.";

/** The tag catalog, each tag's id unlike its name. */
const CATALOG = {
  categories: [{ id: "places", name: "Places", sortOrder: 0 }],
  tags: [
    { id: "t-sunset", name: "Sunset", categoryId: "places" },
    { id: "t-beach", name: "Beach", categoryId: "places" },
    { id: "t-bob", name: "Bob", categoryId: "" }
  ]
};

/** A scan matching Sunset and Beach, each with one file without the tag. */
const SCAN = {
  rows: [
    {
      tagId: "t-sunset",
      totalMatchedCount: 1,
      wouldChangeCount: 1,
      files: [{ itemId: "s1", fullPath: "C:\\sunset.mp4", displayPath: "sunset.mp4", needsChange: true }]
    },
    {
      tagId: "t-beach",
      totalMatchedCount: 1,
      wouldChangeCount: 1,
      files: [{ itemId: "b1", fullPath: "C:\\beach.mp4", displayPath: "beach.mp4", needsChange: true }]
    }
  ]
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

/** Lets fetch replies finish. */
async function settle(): Promise<void> {
  for (let i = 0; i < 5; i++) {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
}

/**
 * Auto Tag with the shared tag catalog, which loads while Auto Tag needs it as the page's does. `save` sends Apply's
 * steps, recording them, or with `throughEditor` through the tag editor, as the page sends them.
 */
function setup(options: { throughEditor?: boolean } = {}) {
  const server = {
    catalog: structuredClone(CATALOG),
    scan: structuredClone(SCAN) as unknown,
    /** Auto-tag apply's refusal, as its status and the server's reason, or null to take it. */
    applyRefusal: null as { status: number; error: string } | null,
    posts: [] as Array<{ path: string; body: any }>
  };
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input)).pathname;
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    if (path === "/api/logs/client") {
      return json({});
    }
    server.posts.push({ path, body });
    if (path === "/api/tag-editor/model") {
      return json({ ...server.catalog, tagCounts: [], itemCount: 0 });
    }
    if (path === "/api/autotag/scan") {
      return json(server.scan);
    }
    if (path === "/api/autotag/apply") {
      const refusal = server.applyRefusal;
      return refusal ? json({ error: refusal.error }, refusal.status) : json({ applied: [] });
    }
    return json({});
  }) as typeof fetch;

  const store = createAppStore({
    identity: { clientId: "client-1", sessionId: "session-1", clientType: "web", deviceName: "Web Browser" },
    device: createDeviceStore(null),
    values: profileValues().values,
    relay: () => {}
  });
  const api = createAppApi("http://server", { onUnauthorized: () => {}, fetch: fetchImpl });
  /** Sends each event to every service that listens for it, as the connection does. */
  const listeners: Record<string, (payload: any) => void> = {};
  const connection = {
    on(event: string, listener: (payload: any) => void) {
      const before = listeners[event];
      listeners[event] = (payload) => {
        before?.(payload);
        listener(payload);
      };
    }
  };
  const emit = (event: string, payload: unknown) => listeners[event]?.(payload);

  // Auto Tag, made after the catalog, says while it needs it.
  const made = signal<AutoTag | null>(null);
  const tagCatalog = createTagCatalog({ api, connection, needed: computed(() => made.value?.needsTagCatalog.value ?? false) });
  const sent: TagSaveStep[][] = [];
  const refusals: Array<() => void> = [];
  const notices: string[] = [];
  const device = createDeviceStore(memoryStorage());
  let save = (steps: TagSaveStep[], onRefused: () => void) => {
    sent.push(steps);
    refusals.push(onRefused);
  };
  const autoTag = createAutoTag({ store, api, tagCatalog, device, save: (steps, onRefused) => save(steps, onRefused) });
  made.value = autoTag;
  if (options.throughEditor) {
    const session = {
      snapshot: () => ({ items: [], inFlight: null }),
      writeTags: vi.fn(),
      reloadLoaded: vi.fn(async () => {}),
      applyTags: vi.fn(async () => {})
    };
    const editor = createTagEditor({
      store,
      api,
      connection,
      library: { session, selection: createLibrarySelection() } as never,
      device,
      dialogs: { confirm: async () => true, notice: async (message: string) => void notices.push(message) },
      notifications: { notify: () => {} },
      tagCatalog
    });
    save = (steps, onRefused) => editor.saveAutoTag(steps, onRefused);
  }
  /** The rows' tag names, as the results area shows them. */
  const shownNames = () => {
    const results = autoTag.view.value.results;
    return results.kind === "rows" ? results.groups.flatMap((group) => group.items.map((entry) => entry.name)) : [];
  };
  const catalogLoads = () => server.posts.filter((post) => post.path === "/api/tag-editor/model").length;
  return { autoTag, tagCatalog, server, emit, sent, refusals, notices, shownNames, catalogLoads };
}

describe("Auto Tag's tags by id", () => {
  it("names each row's tag from the catalog it loads with the scan, in name order, and keeps the catalog loaded while the rows are kept", async () => {
    const { autoTag, emit, shownNames, catalogLoads } = setup();
    expect(autoTag.needsTagCatalog.value).toBe(false);

    await autoTag.scan();
    expect(autoTag.view.value.rows.map((row) => row.tagId)).toEqual(["t-sunset", "t-beach"]);
    expect(shownNames()).toEqual(["Beach", "Sunset"]);
    expect(catalogLoads()).toBe(1);
    expect(autoTag.needsTagCatalog.value).toBe(true);

    // A resync drops the catalog, which loads again while the rows are kept, closed or not.
    autoTag.close();
    emit("resyncRequired", { reason: "test" });
    await settle();
    expect(catalogLoads()).toBe(2);
    expect(shownNames()).toEqual(["Beach", "Sunset"]);

    autoTag.cancel();
    expect(autoTag.needsTagCatalog.value).toBe(false);
  });

  it("clears a kept scan when another device deletes one of its rows' tags", async () => {
    const { autoTag, emit } = setup();
    await autoTag.scan();

    emit("tagCatalogChanged", { reason: "deleteTag", categories: CATALOG.categories, tags: CATALOG.tags.filter((tag) => tag.id !== "t-beach"), merges: [] });
    expect(autoTag.view.value).toMatchObject({ hasRun: false, rows: [] });
  });

  it("clears a kept scan when another device merges one of its rows' tags into another", async () => {
    const { autoTag, emit } = setup();
    await autoTag.scan();

    emit("tagCatalogChanged", {
      reason: "updateTag",
      categories: CATALOG.categories,
      tags: CATALOG.tags.filter((tag) => tag.id !== "t-sunset"),
      merges: [{ fromId: "t-sunset", intoId: "t-beach" }]
    });
    expect(autoTag.view.value).toMatchObject({ hasRun: false, rows: [] });
  });

  it("keeps a kept scan for a catalog change that leaves its rows' tags, naming a renamed tag anew", async () => {
    const { autoTag, emit, shownNames } = setup();
    await autoTag.scan();
    autoTag.checkRow(0, true);

    // Bob, which no row names, is deleted, and Sunset renamed.
    const tags = CATALOG.tags.filter((tag) => tag.id !== "t-bob").map((tag) => (tag.id === "t-sunset" ? { ...tag, name: "Dusk" } : tag));
    emit("tagCatalogChanged", { reason: "deleteTag", categories: CATALOG.categories, tags, merges: [] });
    expect(autoTag.view.value).toMatchObject({ hasRun: true, applyPending: true });
    expect(shownNames()).toEqual(["Beach", "Dusk"]);
  });

  it("clears a kept scan whose tag left the catalog while a resync dropped it, once the catalog loads again", async () => {
    const { autoTag, emit, server } = setup();
    await autoTag.scan();

    server.catalog.tags = server.catalog.tags.filter((tag) => tag.id !== "t-sunset");
    emit("resyncRequired", { reason: "test" });
    await settle();
    expect(autoTag.view.value).toMatchObject({ hasRun: false, rows: [] });
  });

  it("applies the selected files to each row's tag, both by id", async () => {
    const { autoTag, sent } = setup();
    await autoTag.scan();
    autoTag.checkRow(1, true);
    autoTag.checkRow(0, true);

    autoTag.apply();
    expect(sent).toEqual([
      [
        {
          kind: "apply-auto-tag",
          assignments: [
            { tagId: "t-sunset", itemIds: ["s1"] },
            { tagId: "t-beach", itemIds: ["b1"] }
          ]
        }
      ]
    ]);
  });

  it("shows the server's refusal of a tag another device deleted, and puts the rows back until the deletion clears them", async () => {
    const { autoTag, server, notices, emit } = setup({ throughEditor: true });
    await autoTag.scan();
    autoTag.checkRow(0, true);
    server.applyRefusal = { status: 409, error: TAG_GONE };

    autoTag.apply();
    expect(autoTag.view.value.rows[0]!.files[0]).toMatchObject({ needsChange: false, selected: false });
    await settle();
    expect(server.posts.filter((post) => post.path === "/api/autotag/apply")).toHaveLength(1);
    expect(notices).toEqual([expect.stringContaining(TAG_GONE)]);
    expect(autoTag.view.value.rows[0]!.files[0]).toMatchObject({ needsChange: true, selected: true });

    emit("tagCatalogChanged", { reason: "deleteTag", categories: CATALOG.categories, tags: CATALOG.tags.filter((tag) => tag.id !== "t-sunset"), merges: [] });
    expect(autoTag.view.value).toMatchObject({ hasRun: false, rows: [] });
  });
});
