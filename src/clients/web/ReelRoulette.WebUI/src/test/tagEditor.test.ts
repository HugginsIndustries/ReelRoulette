import { describe, expect, it, vi } from "vitest";
import type { ConfirmRequest } from "../dialogs/dialogs";
import { createDefaultFilterState } from "../filter/filterStateModel";
import { NO_METADATA } from "../library/itemMetadata";
import { createLibrarySelection } from "../library/librarySelection";
import type { NotifyRequest } from "../notifications/notifications";
import { statusLogLine } from "../logging/relayLogLines";
import { createAppApi } from "../state/appApi";
import { createAppStore, type PlayingItem } from "../state/appStore";
import { createDeviceStore } from "../state/deviceStore";
import { memoryStorage } from "./memoryStorage";
import { enterProfile, KIDS_PROFILE, MAIN_PROFILE, profileState, profileValues } from "./profileFixtures";
import { REFRESH_GATHER_MS } from "../state/coalescedRefresh";
import { createAutoTag } from "../tags/autoTag";
import { createTagCatalog } from "../tags/tagCatalog";
import { createTagEditor, type TagEditor } from "../tags/tagEditor";
import { tagNameTakenMessage, type TagEditorModel } from "../tags/tagEditorModel";
import { EMPTY_FIELD } from "../validation/fieldValidation";
import { REMOTE_CONNECTIONS_OFF, TAG_GONE } from "./serverReasons";

/** A landed save's message, Auto Tag's Apply's too. */
const APPLIED: NotifyRequest = { kind: "actions", text: "Tag editor changes applied", key: "tags" };

/** The tag catalog, as the tag model answers it, each tag's id unlike its name. */
const CATALOG: Pick<TagEditorModel, "categories" | "tags"> = {
  categories: [
    { id: "places", name: "Places", sortOrder: 0 },
    { id: "people", name: "People", sortOrder: 1 }
  ],
  tags: [
    { id: "t-beach", name: "Beach", categoryId: "places" },
    { id: "t-bob", name: "Bob", categoryId: "people" }
  ]
};

/** Each item's tags, by id, which the fake tag model counts across the items a load names. */
const ITEM_TAGS: Array<{ itemId: string; tagIds: string[] }> = [{ itemId: "item-1", tagIds: ["t-beach"] }];

/** The tag model's answer for the items `ids` names: how many of them hold each tag, and how many there are. */
function countedModel(catalog: Pick<TagEditorModel, "categories" | "tags">, items: typeof ITEM_TAGS, ids: readonly string[]): TagEditorModel {
  const named = items.filter((item) => ids.includes(item.itemId));
  const counts = new Map<string, number>();
  for (const item of named) {
    for (const tagId of item.tagIds) {
      counts.set(tagId, (counts.get(tagId) ?? 0) + 1);
    }
  }
  return { ...catalog, tagCounts: [...counts].map(([tagId, itemCount]) => ({ tagId, itemCount })), itemCount: named.length };
}

const ITEM = { itemId: "item-1", id: "C:\\clip.mp4", fileName: "clip.mp4", mediaType: "video" } as PlayingItem;
const OTHER = { itemId: "item-2", id: "C:\\other.mp4", fileName: "other.mp4", mediaType: "video" } as PlayingItem;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

/**
 * The tag editor, with the shared tag catalog and Auto Tag connected to it as the page connects them. `scanFullLibrary`
 * is what this device kept for Scan full library before the page loaded. New tags and categories take the ids "new-1",
 * "new-2", and so on, in the order they are made.
 */
function setup(options: { scanFullLibrary?: boolean } = {}) {
  const steps: string[] = [];
  const server = {
    model: structuredClone(CATALOG),
    items: structuredClone(ITEM_TAGS),
    /** The count Tag apply answers, or null for the number of ids it named. */
    applyCount: null as number | null,
    modelStatus: 200,
    scan: { rows: [] as unknown[] } as unknown,
    /** The scan's status, or 0 for a scan that can't reach the server. */
    scanStatus: 200,
    /** The content type the tag model and the scan answer with, for a proxy's page in place of JSON. */
    replyType: "application/json",
    /** Paths that answer with a status, or throw as an unreachable server does when the status is 0. */
    failures: new Map<string, number>(),
    /** The reason a failed tag model, scan, or path in `failures` gives, or null for none. */
    failureReason: null as string | null,
    /** Paths whose replies wait, each until the test calls the function it puts in the list. */
    held: new Map<string, Array<() => void>>(),
    posts: [] as Array<{ path: string; body: any }>,
    /** The lines the editor sent to the log, as level and message. */
    relayed: [] as string[]
  };
  /** A failure, with `failureReason` when it is set. */
  const refused = (status: number) => json(server.failureReason ? { error: server.failureReason } : {}, status);
  /** A success, as JSON or as the page `replyType` names. */
  const reply200 = (body: unknown) =>
    server.replyType === "application/json"
      ? json(body)
      : new Response("<html>Bad gateway</html>", { status: 200, headers: { "Content-Type": server.replyType } });
  /** While set, tag model replies wait until the test answers them, oldest first. */
  const heldModels: Array<() => void> = [];
  let holdModels = false;
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input)).pathname;
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    if (path === "/api/logs/client") {
      server.relayed.push(`${body.lvl} ${body.msg}`);
      return json({});
    }
    server.posts.push({ path, body });
    steps.push(`post ${path}`);
    const waiting = server.held.get(path);
    if (waiting) {
      await new Promise<void>((resolve) => waiting.push(resolve));
    }
    if (path === "/api/tag-editor/model") {
      const ids: string[] = body?.itemIds ?? [];
      const reply = countedModel(server.model, server.items, ids);
      if (holdModels) {
        await new Promise<void>((resolve) => heldModels.push(resolve));
      }
      return server.modelStatus === 200 ? reply200(reply) : refused(server.modelStatus);
    }
    if (path === "/api/autotag/scan") {
      if (server.scanStatus === 0) {
        throw new TypeError("Load failed");
      }
      return server.scanStatus === 200 ? reply200(server.scan) : refused(server.scanStatus);
    }
    const failure = server.failures.get(path);
    if (failure === 0) {
      throw new TypeError("Failed to fetch");
    }
    if (failure !== undefined) {
      return refused(failure);
    }
    if (path === "/api/tag-editor/apply-item-tags") {
      return json({ count: server.applyCount ?? body.itemIds.length });
    }
    // The catalog's routes answer with no body.
    return path === "/api/autotag/apply" ? json({ applied: [] }) : new Response(null, { status: 200 });
  }) as typeof fetch;

  /** The one-off messages, which pop up and which the list keeps. */
  const notified: NotifyRequest[] = [];
  const notifications = {
    notify(request: NotifyRequest) {
      notified.push(request);
    }
  };
  /** The status lines the store relayed to the log. */
  const statuses: string[] = [];
  const store = createAppStore({
    identity: { clientId: "client-1", sessionId: "session-1", clientType: "web", deviceName: "Web Browser" },
    device: createDeviceStore(null),
    values: profileValues().values,
    relay: (_level, message) => {
      statuses.push(message);
    }
  });
  const api = createAppApi("http://server", {
    onUnauthorized: () => {
      store.pairingRequired.value = true;
    },
    fetch: fetchImpl
  });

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

  const tiles = [{ id: "item-1", fileName: "clip.mp4", tagIds: ["t-beach"], metadata: NO_METADATA }];
  const session = {
    snapshot: () => ({ items: tiles.map((tile) => ({ ...tile, tagIds: tile.tagIds.slice() })), inFlight: null }),
    writeTags: vi.fn((updates: readonly { itemId: string; tagIds: readonly string[] }[]) => {
      steps.push(`writeTags ${updates.map((update) => update.tagIds.join("+")).join(",")}`);
      for (const update of updates) {
        const tile = tiles.find((candidate) => candidate.id === update.itemId);
        if (tile) {
          tile.tagIds = update.tagIds.slice();
        }
      }
    }),
    reloadLoaded: vi.fn(async () => {
      steps.push("reloadLoaded");
    }),
    applyTags: vi.fn(async () => {
      steps.push("applyTags");
    })
  };

  /** The editor's memory on this device. */
  const remembered = memoryStorage();
  if (options.scanFullLibrary !== undefined) {
    remembered.setItem("rr_device.tags.scanFullLibrary", JSON.stringify(options.scanFullLibrary));
  }
  const confirm = vi.fn(async (_request: ConfirmRequest) => true);
  const selection = createLibrarySelection();
  /** The messages shown in the in-app notice, in order, and the line each sent to the log. */
  const notices: string[] = [];
  const noticeLogs: string[] = [];
  const notice = async (message: string, logText = message) => {
    notices.push(message);
    noticeLogs.push(logText);
  };
  const device = createDeviceStore(remembered);
  // A tile the grid has loaded, as the library's lookup gives it.
  const loadedItem = (itemId: string) => session.snapshot().items.find((item) => item.id === itemId) ?? null;
  const library = { session, selection, loadedItem } as never;
  const tagCatalog = createTagCatalog({ api, connection, catalog: store.tagCatalog });
  const autoTag = createAutoTag({ store, api, tagCatalog, device, save: (steps, onRefused) => editor.saveAutoTag(steps, onRefused) });
  let made = 0;
  const editor = createTagEditor({
    store,
    api,
    connection,
    library,
    device,
    dialogs: { confirm, notice },
    notifications,
    newId: () => `new-${++made}`,
    tagCatalog
  });
  const view = () => editor.view.value!;
  const titles = () => view().categories?.map((category) => category.name) ?? [];
  const models = {
    hold() {
      holdModels = true;
    },
    /** Answers the held tag model requests in the order given, by their place among those held. */
    async answer(...order: number[]) {
      holdModels = false;
      const held = heldModels.splice(0);
      for (const index of order) {
        held[index]!();
        await settle();
      }
    }
  };
  /** The item ids each tag model request asked for. */
  const modelRequests = () => server.posts.filter((post) => post.path === "/api/tag-editor/model").map((post) => post.body.itemIds);
  /** The requests saves sent, in order. */
  const saveRequests = () => server.posts.filter((post) => post.path !== "/api/tag-editor/model");
  return { editor, autoTag, view, titles, store, server, notified, notices, noticeLogs, statuses, steps, listeners, tiles, session, selection, remembered, confirm, models, modelRequests, saveRequests };
}

/** Lets fetch replies finish. */
async function settle(): Promise<void> {
  for (let i = 0; i < 5; i++) {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
}

/** Sends server events with `send`, then lets the load they ask for gather and arrive. */
async function gathered(send: () => void): Promise<void> {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    send();
    await vi.advanceTimersByTimeAsync(REFRESH_GATHER_MS);
  } finally {
    vi.useRealTimers();
  }
  await settle();
}

/** The catalog change the server sends: its catalog, and the tags a rename merged into others. */
function catalogPayload(context: ReturnType<typeof setup>, merges: Array<{ fromId: string; intoId: string }> = []) {
  return { reason: "updateTag", categories: context.server.model.categories, tags: context.server.model.tags, merges };
}

/**
 * Sends the editor server events, as the connection does, each with its payload as the server sends it: a catalog
 * change with the server's catalog, and a resync after a gap. Then lets the load they ask for gather and arrive.
 */
async function serverEvents(context: ReturnType<typeof setup>, events: Array<"tagCatalogChanged" | "resyncRequired" | "resyncPresetsEnded">): Promise<void> {
  const payloads = {
    tagCatalogChanged: catalogPayload(context),
    resyncRequired: { reason: "gap", lastEventId: 1, currentRevision: 3 },
    resyncPresetsEnded: undefined
  };
  await gathered(() => {
    for (const event of events) {
      context.listeners[event]?.(payloads[event]);
    }
  });
}

/** Another device's change to the catalog, now the server's, with the tags it merged into others. */
async function catalogChanged(context: ReturnType<typeof setup>, merges: Array<{ fromId: string; intoId: string }> = []): Promise<void> {
  await gathered(() => context.listeners.tagCatalogChanged?.(catalogPayload(context, merges)));
}

/** The confirmation asked, as the dialogs service gets it. */
function asked(message: string, confirmLabel: string): ConfirmRequest {
  return { message, confirmLabel, danger: true };
}

/** A confirmation the test answers later. */
function held(): { promise: Promise<boolean>; answer: (confirmed: boolean) => void } {
  let answer!: (confirmed: boolean) => void;
  const promise = new Promise<boolean>((resolve) => (answer = resolve));
  return { promise, answer };
}

async function openOn(context: ReturnType<typeof setup>, item: PlayingItem | null = ITEM): Promise<void> {
  context.store.current.value = item;
  context.editor.open();
  await settle();
}

/** Renames the tag of `tagId` in Edit Tag, and moves it to a category when one is given, until Save. */
function renameTag(editor: TagEditor, tagId: string, newName: string, categoryId: string | null = null): void {
  editor.editTag(tagId);
  editor.typeEditName(newName);
  if (categoryId) {
    editor.chooseEditCategory(categoryId);
  }
  editor.saveEdit();
}

/** Adds a tag to a category, until Save. */
async function addTag(editor: TagEditor, name: string, categoryId: string): Promise<void> {
  editor.chooseNewTagCategory(categoryId);
  editor.typeNewTag(name);
  editor.addTag();
}

/** The chips of a category the editor shows, as their names and held changes. */
function chipRows(context: ReturnType<typeof setup>, categoryId: string): Array<[string, string | null]> | undefined {
  return context.view().categories?.find((category) => category.id === categoryId)?.chips.map((chip) => [chip.name, chip.pending]);
}

describe("opening and closing", () => {
  it("loads the playing item's tags as it shows, and hides on close", async () => {
    const context = setup();
    const { editor, steps, server } = context;
    expect(editor.view.value).toBeNull();

    await openOn(context);
    expect(steps[0]).toBe("post /api/tag-editor/model");
    expect(editor.isOpen.value).toBe(true);
    expect(server.posts[0]!.body).toEqual({ itemIds: ["item-1"] });
    expect(context.titles()).toEqual(["Places", "People"]);

    editor.close();
    expect(editor.isOpen.value).toBe(false);
    editor.close();
    expect(editor.isOpen.value).toBe(false);
  });

  it("loads once the server is ready while it shows, keeping its changes, and not while it is hidden", async () => {
    const context = setup();
    const { editor, server, listeners } = context;
    // It showed while the server had no library, as a tab remembered open does, and loaded nothing.
    context.store.libraryState.value = "missing";
    await openOn(context);
    expect(server.posts).toEqual([]);
    context.store.libraryState.value = "ready";
    listeners.serverReady!(undefined);
    await settle();
    expect(context.modelRequests()).toEqual([["item-1"]]);
    expect(context.titles()).toEqual(["Places", "People"]);

    // The server restarted without its library while the tab held changes, and came back with it.
    editor.toggleTag("t-bob", "add");
    context.store.libraryState.value = "newer";
    context.store.libraryState.value = "ready";
    listeners.serverReady!(undefined);
    await settle();
    expect(context.modelRequests()).toEqual([["item-1"], ["item-1"]]);
    expect(context.view().itemTagChanges.get("t-bob")).toEqual({ action: "add" });
    expect(context.view().savePending).toBe(true);

    // Hidden, it loads as it shows again.
    editor.close();
    listeners.serverReady!(undefined);
    await settle();
    expect(context.modelRequests()).toHaveLength(2);
    expect(context.notices).toEqual([]);
  });

  it("says why when the tags cannot load, and stays open", async () => {
    const context = setup();
    context.server.modelStatus = 500;
    await openOn(context);
    expect(context.notices).toEqual(["Tag editor unavailable."]);
    expect(context.noticeLogs).toEqual(["Tag editor unavailable (HTTP 500)."]);
    expect(context.notified).toEqual([]);
    expect(context.editor.isOpen.value).toBe(true);
    expect(context.view().categories).toBeNull();
    expect(context.view().noModel).toBe(false);

    context.editor.addCategory();
    context.editor.saveNewCategory();
    expect(context.view().noModel).toBe(false);
    context.editor.typeNewCategoryName("Food");
    context.editor.saveNewCategory();
    expect(context.view().noModel).toBe(true);
  });

  it("says Discard changes' load failed, with the server's reason, and tags that aren't JSON are an unexpected response, naming the content type only in the log", async () => {
    const context = setup();
    await openOn(context);
    context.server.modelStatus = 403;
    context.server.failureReason = REMOTE_CONNECTIONS_OFF;
    context.editor.discardChanges();
    await settle();
    context.server.modelStatus = 200;
    context.server.replyType = "text/html";
    context.editor.discardChanges();
    await settle();
    expect(context.notices).toEqual([
      `Tag load failed: ${REMOTE_CONNECTIONS_OFF}`,
      "Tag load failed: The server sent an unexpected response."
    ]);
    expect(context.noticeLogs).toEqual([
      "Tag load failed (HTTP 403).",
      "Tag load failed: The server sent an unexpected response (text/html)."
    ]);
    expect(context.notified).toEqual([]);
  });

  it("shows only the pairing prompt when the tags answer 401", async () => {
    const context = setup();
    context.server.modelStatus = 401;
    await openOn(context);
    context.editor.discardChanges();
    await serverEvents(context, ["tagCatalogChanged"]);
    expect(context.store.pairingRequired.value).toBe(true);
    expect(context.notices).toEqual([]);
    expect(context.notified).toEqual([]);
    expect(context.server.relayed).toEqual([]);
    expect(context.view().categories).toBeNull();
  });

  it("keeps its changes, the new tag fields, the Edit Tag dialog's, Auto Tag's, and the categories expanded while it hides", async () => {
    const context = setup();
    const { editor, autoTag, confirm } = context;
    await openOn(context);
    editor.toggleTag("t-bob", "add");
    editor.moveCategory("people", 0);
    autoTag.setViewAll(true);
    editor.typeNewTag("Sun");
    editor.chooseNewTagCategory("people");
    editor.editTag("t-beach");
    editor.typeEditName("Shore");
    editor.cancelEdit();
    editor.toggleCategory("places");
    editor.close();
    expect(confirm).not.toHaveBeenCalled();

    await openOn(context);
    expect(context.view().itemTagChanges.get("t-bob")).toEqual({ action: "add" });
    expect(context.view().savePending).toBe(true);
    expect(context.titles()).toEqual(["People", "Places"]);
    expect(context.view().categories?.map((category) => [category.id, category.collapsed])).toEqual([
      ["people", true],
      ["places", false]
    ]);
    expect(autoTag.view.value).toMatchObject({ scanFull: false, viewAll: true, hasRun: false, status: "" });
    expect(context.view()).toMatchObject({ newTagName: "Sun", newTagCategoryId: "people", editing: false });
    expect(context.view().edit).toMatchObject({ name: "Shore", categoryId: "places" });
  });

  it("orders categories by the newest tags' sort order on each open and Discard changes, unless a category moved", async () => {
    const context = setup();
    await openOn(context);
    context.editor.close();
    context.server.model.categories = [
      { id: "places", name: "Places", sortOrder: 1 },
      { id: "people", name: "People", sortOrder: 0 }
    ];
    await openOn(context);
    expect(context.titles()).toEqual(["People", "Places"]);

    context.server.model.categories[1]!.sortOrder = 2;
    context.editor.discardChanges();
    await settle();
    expect(context.titles()).toEqual(["Places", "People"]);

    context.editor.moveCategory("people", 0);
    context.editor.close();
    await openOn(context);
    expect(context.titles()).toEqual(["People", "Places"]);
  });

  it("Discard changes drops the changes at once, without asking, and loads the tags again", async () => {
    const context = setup();
    const { editor, confirm } = context;
    await openOn(context);
    editor.toggleTag("t-bob", "add");
    editor.moveCategory("people", 0);
    editor.addCategory();
    editor.typeNewCategoryName("Food");
    editor.saveNewCategory();
    expect(context.view().savePending).toBe(true);
    expect(context.server.posts).toHaveLength(1);

    editor.discardChanges();
    expect(context.server.posts.at(-1)?.path).toBe("/api/tag-editor/model");
    expect(context.server.posts).toHaveLength(2);
    expect(context.view().itemTagChanges.size).toBe(0);
    expect(context.view().savePending).toBe(false);
    await settle();
    expect(confirm).not.toHaveBeenCalled();
    expect(context.titles()).toEqual(["Places", "People"]);
    expect(context.view().savePending).toBe(false);
  });

  it("closing the editor or Discard changes closes its dialogs", async () => {
    const context = setup();
    const { editor } = context;
    await openOn(context);
    const openDialogs = () => {
      editor.editTag("t-bob");
      editor.editCategory("people");
      editor.addCategory();
      expect(context.view()).toMatchObject({ editing: true, categoryEdit: { categoryId: "people" }, newCategory: { name: "" } });
    };
    openDialogs();
    editor.discardChanges();
    expect(context.view()).toMatchObject({ editing: false, categoryEdit: null, newCategory: null });
    await settle();

    openDialogs();
    editor.close();
    expect(context.view()).toMatchObject({ editing: false, categoryEdit: null, newCategory: null });
    expect(context.view().edit?.name).toBe("Bob");
  });
});

describe("following the playing item", () => {
  it("follows the playing item, loading its tags while it shows and when it next shows while hidden", async () => {
    const context = setup();
    const { editor, store } = context;
    context.server.items.push({ itemId: "item-2", tagIds: ["t-bob"] });
    await openOn(context);
    expect(context.view().itemIds).toEqual(["item-1"]);

    store.current.value = OTHER;
    await settle();
    expect(context.modelRequests().at(-1)).toEqual(["item-2"]);
    expect(context.view().itemIds).toEqual(["item-2"]);
    expect(context.view().model).toMatchObject({ tagCounts: [{ tagId: "t-bob", itemCount: 1 }], itemCount: 1 });
    expect(context.view().editingFor).toBeNull();

    // The same item again, as a replay, loads nothing.
    store.current.value = { ...OTHER };
    await settle();
    expect(context.modelRequests()).toHaveLength(2);

    editor.close();
    store.current.value = ITEM;
    await settle();
    expect(context.modelRequests()).toHaveLength(2);
    expect(context.view().itemIds).toEqual(["item-1"]);
    editor.open();
    await settle();
    expect(context.modelRequests().at(-1)).toEqual(["item-1"]);
  });

  it("takes the playing item at its first open, after items played before it", async () => {
    const context = setup();
    context.store.current.value = ITEM;
    context.store.current.value = OTHER;
    expect(context.editor.view.value).toBeNull();
    context.editor.open();
    await settle();
    expect(context.modelRequests()).toEqual([["item-2"]]);
  });

  it("holds its item while it has adds or removes, naming it, and follows once they are discarded", async () => {
    const context = setup();
    const { editor, store } = context;
    await openOn(context);
    editor.toggleTag("t-bob", "add");
    store.current.value = OTHER;
    await settle();
    expect(context.view().itemIds).toEqual(["item-1"]);
    expect(context.view().editingFor).toBe("clip");
    expect(context.modelRequests()).toHaveLength(1);

    // Playing the held item again ends the line, and playing another brings it back.
    store.current.value = ITEM;
    await settle();
    expect(context.view().editingFor).toBeNull();
    store.current.value = OTHER;
    await settle();
    expect(context.view().editingFor).toBe("clip");

    editor.discardChanges();
    await settle();
    expect(context.view().itemIds).toEqual(["item-2"]);
    expect(context.view().editingFor).toBeNull();
    expect(context.modelRequests().at(-1)).toEqual(["item-2"]);
  });

  it("follows the playing item once its last add or remove is undone, or its tag deleted", async () => {
    const context = setup();
    const { editor, store } = context;
    context.server.items.push({ itemId: "item-2", tagIds: [] });
    await openOn(context);
    editor.toggleTag("t-bob", "add");
    store.current.value = OTHER;
    await settle();
    expect(context.view().editingFor).toBe("clip");

    editor.toggleTag("t-bob", "add");
    await settle();
    expect(context.view().itemIds).toEqual(["item-2"]);
    expect(context.view().editingFor).toBeNull();
    expect(context.modelRequests().at(-1)).toEqual(["item-2"]);

    editor.toggleTag("t-bob", "add");
    store.current.value = ITEM;
    await settle();
    expect(context.view().editingFor).toBe("other");
    editor.editTag("t-bob");
    await editor.deleteEditedTag();
    await settle();
    expect(context.view().itemIds).toEqual(["item-1"]);
    expect(context.view().editingFor).toBeNull();
    expect(context.modelRequests().at(-1)).toEqual(["item-1"]);
  });

  it("moves its held adds and removes to the tag another device merged theirs into, drops those of a tag it deleted, and loads the tags again", async () => {
    const context = setup();
    const { editor, server, store } = context;
    server.model.tags.push({ id: "t-robert", name: "Robert", categoryId: "people" });
    await openOn(context);
    editor.toggleTag("t-bob", "add");
    editor.toggleTag("t-beach", "remove");
    store.current.value = OTHER;
    await settle();
    const loads = context.modelRequests().length;

    // Another device renames Bob to Robert, which merges Bob into Robert.
    server.model.tags = server.model.tags.filter((tag) => tag.id !== "t-bob");
    await catalogChanged(context, [{ fromId: "t-bob", intoId: "t-robert" }]);
    expect(context.modelRequests()).toHaveLength(loads + 1);
    expect(context.modelRequests().at(-1)).toEqual(["item-1"]);
    expect(context.view().itemTagChanges).toEqual(
      new Map([
        ["t-beach", { action: "remove" }],
        ["t-robert", { action: "add" }]
      ])
    );
    expect([chipRows(context, "places"), chipRows(context, "people")]).toEqual([[["Beach", "remove"]], [["Robert", "add"]]]);

    // Another device deletes Beach.
    server.model.tags = server.model.tags.filter((tag) => tag.id !== "t-beach");
    server.items = [{ itemId: "item-1", tagIds: [] }];
    await catalogChanged(context);
    expect([chipRows(context, "places"), chipRows(context, "people")]).toEqual([[], [["Robert", "add"]]]);
    expect(context.view().editingFor).toBe("clip");

    editor.save();
    await settle();
    expect(context.saveRequests()).toEqual([
      { path: "/api/tag-editor/apply-item-tags", body: { itemIds: ["item-1"], addTagIds: ["t-robert"], removeTagIds: [] } }
    ]);
  });

  it("drops a held add and Show in for a tag no file has once another device deletes it, so Save doesn't send them", async () => {
    const context = setup();
    const { editor, server, store } = context;
    store.takeProfiles([MAIN_PROFILE, KIDS_PROFILE]);
    await openOn(context);
    // No file has Bob.
    editor.toggleTag("t-bob", "add");
    editor.editTag("t-bob");
    editor.chooseEditShowIn({ showsInNewProfiles: false, profileIds: [] });
    editor.saveEdit();
    editor.toggleTag("t-beach", "remove");

    server.model.tags = server.model.tags.filter((tag) => tag.id !== "t-bob");
    await catalogChanged(context);
    expect([...context.view().itemTagChanges.keys()]).toEqual(["t-beach"]);
    expect(context.view().pending.tagShowIn.size).toBe(0);

    editor.save();
    await settle();
    expect(context.saveRequests()).toEqual([
      { path: "/api/tag-editor/apply-item-tags", body: { itemIds: ["item-1"], addTagIds: [], removeTagIds: ["t-beach"] } }
    ]);
  });

  it("holds its item until a save of its adds or removes lands, then follows and loads the tags again", async () => {
    const context = setup();
    const { editor, store, server } = context;
    await openOn(context);
    editor.toggleTag("t-bob", "add");
    store.current.value = OTHER;
    await settle();

    editor.save();
    expect(context.view().itemTagChanges.size).toBe(0);
    // Until the save lands, the editor stays on its item.
    expect(context.view().itemIds).toEqual(["item-1"]);
    expect(context.view().editingFor).toBe("clip");
    await settle();
    const applyAt = server.posts.findIndex((post) => post.path === "/api/tag-editor/apply-item-tags");
    expect(server.posts[applyAt]!.body.itemIds).toEqual(["item-1"]);
    expect(server.posts.slice(applyAt + 1).map((post) => post.body.itemIds)).toEqual([["item-2"]]);
    expect(context.view().itemIds).toEqual(["item-2"]);
    expect(context.view().editingFor).toBeNull();
  });

  it("isn't held by catalog changes or a category reorder", async () => {
    const context = setup();
    const { editor, store } = context;
    await openOn(context);
    editor.moveCategory("people", 0);
    editor.editCategory("places");
    editor.typeCategoryName("Spots");
    editor.saveCategoryEdit();
    store.current.value = OTHER;
    await settle();
    expect(context.view().itemIds).toEqual(["item-2"]);
    expect(context.view().editingFor).toBeNull();
    expect(context.titles()).toEqual(["People", "Spots"]);
    expect(context.view().savePending).toBe(true);
  });

  it("takes only the latest tag load, so a slow reply for an earlier item can't land on a later one", async () => {
    const context = setup();
    const { store, models } = context;
    context.server.items.push({ itemId: "item-2", tagIds: ["t-bob"] });
    await openOn(context);
    models.hold();
    store.current.value = OTHER;
    await settle();
    store.current.value = ITEM;
    await settle();
    // The later load answers first, then the earlier one.
    await models.answer(1, 0);
    expect(context.view().itemIds).toEqual(["item-1"]);
    expect(context.view().model).toMatchObject({ tagCounts: [{ tagId: "t-beach", itemCount: 1 }], itemCount: 1 });
  });
});

describe("Edit tags…", () => {
  const THIRD = { itemId: "item-3", id: "C:\\third.mp4", fileName: "third.mp4", mediaType: "video" } as PlayingItem;

  /** The editor shown on the playing item, with item-2 holding Beach and Bob and item-3 holding Bob. */
  async function withItems(playing: PlayingItem = ITEM) {
    const context = setup();
    context.server.items.push({ itemId: "item-2", tagIds: ["t-beach", "t-bob"] }, { itemId: "item-3", tagIds: ["t-bob"] });
    await openOn(context, playing);
    return context;
  }

  /** Edit tags… as the library runs it: the editor is pointed at `target`, then the Tags tab shows. */
  async function editTags(context: ReturnType<typeof setup>, target: { kind: "selection" } | { kind: "item"; itemId: string }) {
    context.editor.close();
    const pointed = await context.editor.editTags(target);
    if (pointed) {
      context.editor.open();
    }
    await settle();
    return pointed;
  }

  /** Picks the items, as clicks on their tiles do. */
  function select(context: ReturnType<typeof setup>, ...ids: string[]) {
    ids.forEach((id) => context.selection.toggle(id));
  }

  const chip = (context: ReturnType<typeof setup>, name: string) =>
    context.view().categories?.flatMap((category) => category.chips).find((candidate) => candidate.name === name);

  it("on the selection names how many items it edits and loads their counts in one request with every selected id", async () => {
    const context = await withItems();
    select(context, "item-2", "item-3");
    expect(await editTags(context, { kind: "selection" })).toBe(true);
    expect(context.view()).toMatchObject({ editingFor: "2 items", editingForTitle: null, editsSeveral: true, itemIds: ["item-2", "item-3"] });
    expect(context.modelRequests()).toEqual([["item-1"], ["item-2", "item-3"]]);
    expect(context.confirm).not.toHaveBeenCalled();
    // Bob is on both, and Beach on only one.
    expect(chip(context, "Bob")).toMatchObject({ state: "state-all", canAdd: false, canRemove: true });
    expect(chip(context, "Beach")).toMatchObject({ state: "state-some", canAdd: true, canRemove: true });
  });

  it("follows the selection's changes while it shows, and once selection ends without adds or removes, the playing item", async () => {
    const context = await withItems();
    select(context, "item-2");
    await editTags(context, { kind: "selection" });
    expect(context.view().editingFor).toBe("1 item");

    context.selection.toggle("item-3");
    await settle();
    expect(context.view()).toMatchObject({ editingFor: "2 items", itemIds: ["item-2", "item-3"] });
    expect(context.modelRequests().at(-1)).toEqual(["item-2", "item-3"]);

    // A new playing item, a save, and Discard changes leave a selection that lasts.
    context.store.current.value = OTHER;
    await settle();
    context.editor.toggleTag("t-beach", "add");
    context.editor.save();
    await settle();
    context.editor.editTag("t-beach");
    context.editor.typeEditName("Shore");
    context.editor.saveEdit();
    context.editor.discardChanges();
    await settle();
    expect(context.view().itemIds).toEqual(["item-2", "item-3"]);

    context.selection.clear();
    await settle();
    expect(context.view()).toMatchObject({ target: { kind: "playing" }, itemIds: ["item-2"], editingFor: null, editsSeveral: false });
    expect(context.modelRequests().at(-1)).toEqual(["item-2"]);
  });

  it("keeps the selected items once selection ends with adds or removes, until they are discarded", async () => {
    const context = await withItems();
    select(context, "item-2", "item-3");
    await editTags(context, { kind: "selection" });
    context.editor.toggleTag("t-beach", "add");
    const loads = context.modelRequests().length;

    context.selection.clear();
    await settle();
    expect(context.view()).toMatchObject({ target: { kind: "selection", live: false }, itemIds: ["item-2", "item-3"], editingFor: "2 items" });
    // Ended, the selection no longer follows changes, and another item playing leaves the items held.
    context.selection.toggle("item-1");
    context.store.current.value = OTHER;
    await settle();
    expect(context.view().itemIds).toEqual(["item-2", "item-3"]);
    expect(context.modelRequests()).toHaveLength(loads);

    context.editor.discardChanges();
    await settle();
    expect(context.view()).toMatchObject({ itemIds: ["item-2"], editingFor: null });
  });

  it("on a tile alone names it by its title, or else its file's name without the extension, as a metadata change gives it", async () => {
    const context = await withItems(OTHER);
    context.tiles[0]!.metadata = { ...NO_METADATA, title: "Rooftop at sunset" };
    await editTags(context, { kind: "item", itemId: "item-1" });
    expect(context.view()).toMatchObject({ editingFor: "Rooftop at sunset", editingForTitle: "Rooftop at sunset" });

    const changed = (itemId: string, title: string | null) => ({ items: [{ itemId, sourceId: "s1", metadata: { ...NO_METADATA, title } }], clientId: null });
    context.listeners.itemMetadataChanged!(changed("item-2", "Elsewhere"));
    await settle();
    expect(context.view().editingFor).toBe("Rooftop at sunset");
    context.listeners.itemMetadataChanged!(changed("item-1", null));
    await settle();
    expect(context.view().editingFor).toBe("clip");
    context.listeners.itemMetadataChanged!(changed("item-1", "Encore"));
    await settle();
    expect(context.view().editingFor).toBe("Encore");
  });

  it("on a tile alone names it, stays through an undo, leaves for a new playing item without adds or removes, and stays with them", async () => {
    const context = await withItems(OTHER);
    expect(await editTags(context, { kind: "item", itemId: "item-1" })).toBe(true);
    expect(context.view()).toMatchObject({ editingFor: "clip", editingForTitle: "clip", editsSeveral: false, itemIds: ["item-1"] });
    expect(context.modelRequests().at(-1)).toEqual(["item-1"]);
    expect(chip(context, "Beach")).toMatchObject({ canAdd: false, canRemove: true });
    expect(chip(context, "Bob")).toMatchObject({ canAdd: true, canRemove: false });

    // Undoing the last add leaves the tab on the tile, as it does a catalog change.
    context.editor.toggleTag("t-bob", "add");
    context.editor.toggleTag("t-bob", "add");
    await settle();
    expect(context.view().itemIds).toEqual(["item-1"]);

    // With an add held, another item playing leaves it on the tile.
    context.editor.toggleTag("t-bob", "add");
    context.store.current.value = THIRD;
    await settle();
    expect(context.view()).toMatchObject({ itemIds: ["item-1"], editingFor: "clip" });

    context.editor.toggleTag("t-bob", "add");
    context.store.current.value = OTHER;
    await settle();
    expect(context.view()).toMatchObject({ target: { kind: "playing" }, itemIds: ["item-2"], editingFor: null });
    expect(context.modelRequests().at(-1)).toEqual(["item-2"]);
  });

  it("asks to discard adds and removes held for other items, Cancel keeps everything, and Discard keeps the catalog changes", async () => {
    const context = await withItems();
    context.editor.typeNewTag("Sunset");
    context.editor.addTag();
    // Catalog changes alone, or adds held for the same tile, ask nothing.
    expect(await editTags(context, { kind: "item", itemId: "item-1" })).toBe(true);
    context.editor.toggleTag("t-bob", "add");
    expect(await editTags(context, { kind: "item", itemId: "item-1" })).toBe(true);
    expect(context.confirm).not.toHaveBeenCalled();

    select(context, "item-2", "item-3");
    context.confirm.mockResolvedValueOnce(false);
    expect(await context.editor.editTags({ kind: "selection" })).toBe(false);
    expect(context.confirm.mock.calls).toEqual([[asked("Discard changes?", "Discard")]]);
    expect(context.view()).toMatchObject({ target: { kind: "item" }, itemIds: ["item-1"] });
    expect([...context.view().itemTagChanges.keys()]).toEqual(["t-bob"]);

    expect(await editTags(context, { kind: "selection" })).toBe(true);
    expect(context.confirm).toHaveBeenCalledTimes(2);
    expect(context.view().itemTagChanges.size).toBe(0);
    expect(context.view().itemIds).toEqual(["item-2", "item-3"]);
    expect(chip(context, "Sunset")).toBeDefined();
    expect(context.view().savePending).toBe(true);

    // Adds held for a selection that lasts are for the same items, so Edit tags… on it asks nothing.
    context.editor.toggleTag("t-beach", "add");
    expect(await editTags(context, { kind: "selection" })).toBe(true);
    expect(context.confirm).toHaveBeenCalledTimes(2);
    expect([...context.view().itemTagChanges.keys()]).toEqual(["t-beach"]);
  });

  it("follows the playing item once a save for the chosen tile lands, but not one sent before Edit tags… chose another", async () => {
    const context = await withItems(OTHER);
    await editTags(context, { kind: "item", itemId: "item-1" });
    context.editor.toggleTag("t-bob", "add");
    context.editor.save();
    await settle();
    expect(context.view()).toMatchObject({ target: { kind: "playing" }, itemIds: ["item-2"] });

    // A save of the playing item's tags is on its way when Edit tags… chooses item-3's tile.
    context.tiles.push({ id: "item-3", fileName: "third.mp4", tagIds: ["t-bob"], metadata: NO_METADATA });
    const replies: Array<() => void> = [];
    context.server.held.set("/api/tag-editor/apply-item-tags", replies);
    context.editor.toggleTag("t-beach", "remove");
    context.editor.save();
    await settle();
    await editTags(context, { kind: "item", itemId: "item-3" });
    replies.forEach((reply) => reply());
    await settle();
    expect(context.view()).toMatchObject({ target: { kind: "item" }, itemIds: ["item-3"], editingFor: "third" });
    expect(context.modelRequests().at(-1)).toEqual(["item-3"]);
  });

  it("shows no tag on the new items' chips, with no Add or Remove, until their counts load after a save on its way", async () => {
    const context = await withItems();
    context.tiles.push({ id: "item-3", fileName: "third.mp4", tagIds: ["t-bob"], metadata: NO_METADATA });
    // The playing item-1 has Beach, and a save adding Bob to it is on its way when Edit tags… chooses item-3's tile.
    const replies: Array<() => void> = [];
    context.server.held.set("/api/tag-editor/apply-item-tags", replies);
    context.editor.toggleTag("t-bob", "add");
    context.editor.save();
    await settle();
    await editTags(context, { kind: "item", itemId: "item-3" });
    expect(context.view()).toMatchObject({ itemIds: ["item-3"], editingFor: "third" });
    for (const name of ["Beach", "Bob"]) {
      expect(chip(context, name)).toMatchObject({ state: "state-none", canAdd: false, canRemove: false });
    }

    replies.forEach((reply) => reply());
    await settle();
    expect(context.modelRequests().at(-1)).toEqual(["item-3"]);
    expect(chip(context, "Bob")).toMatchObject({ state: "state-all", canAdd: false, canRemove: true });
    expect(chip(context, "Beach")).toMatchObject({ state: "state-none", canAdd: true, canRemove: false });
  });

  it("says how many items the server updated for a selection, and that the changes applied for one item or catalog changes alone", async () => {
    const context = await withItems();
    select(context, "item-2", "item-3");
    await editTags(context, { kind: "selection" });
    context.server.applyCount = 1234;
    context.editor.toggleTag("t-beach", "add");
    context.editor.save();
    await settle();
    expect(context.notified).toEqual([{ kind: "actions", text: "Updated tags on 1,234 items.", key: "tags" }]);

    context.server.applyCount = 1;
    context.editor.toggleTag("t-beach", "remove");
    context.editor.save();
    await settle();
    expect(context.notified.at(-1)?.text).toBe("Updated tags on 1 item.");

    context.editor.editCategory("places");
    context.editor.typeCategoryName("Spots");
    context.editor.saveCategoryEdit();
    context.editor.save();
    await settle();
    expect(context.notified.at(-1)).toEqual(APPLIED);

    context.selection.clear();
    await settle();
    context.editor.toggleTag("t-bob", "add");
    context.editor.save();
    await settle();
    expect(context.notified.at(-1)).toEqual(APPLIED);
  });
});

describe("Edit Tags", () => {
  it("keeps the new tag's category while it shows, and otherwise uses the first", async () => {
    const context = setup();
    const { editor } = context;
    await openOn(context);
    expect(context.view().newTagCategoryId).toBe("places");
    editor.chooseNewTagCategory("people");
    editor.editCategory("people");
    await editor.deleteEditedCategory();
    expect(context.view().newTagCategoryId).toBe("places");
    editor.discardChanges();
    await settle();
    expect(context.view().newTagCategoryId).toBe("places");
  });

  it("adds a category before Uncategorized with the next sort order", async () => {
    const context = setup();
    context.server.model.tags.push({ id: "t-loose", name: "Loose", categoryId: "" });
    await openOn(context);
    context.editor.addCategory();
    context.editor.typeNewCategoryName(" Food ");
    context.editor.saveNewCategory();
    expect(context.titles()).toEqual(["Places", "People", "Food", "Uncategorized"]);
    expect(context.view().pending.upsertCategories.get("new-1")).toEqual({ id: "new-1", name: "Food", sortOrder: 3 });
  });

  it("the Edit Tag dialog disables Save while the name is empty, and keeps its fields after it closes", async () => {
    const context = setup();
    const { editor } = context;
    await openOn(context);
    editor.editTag("t-bob");
    expect(context.view()).toMatchObject({ editing: true, edit: { oldName: "Bob", oldCategoryId: "people", name: "Bob", categoryId: "people" } });
    expect(context.view()).toMatchObject({ editNameProblem: null, editNameFlagged: false });
    editor.typeEditName("  ");
    expect(context.view()).toMatchObject({ editNameProblem: EMPTY_FIELD, editNameFlagged: false });
    editor.saveEdit();
    expect(context.notified).toEqual([]);
    expect(context.view().editing).toBe(true);
    expect(context.view().pending.catalogChanges).toEqual([]);

    editor.typeEditName("Robert");
    editor.saveEdit();
    expect(context.view().editing).toBe(false);
    expect(context.view().edit?.name).toBe("Robert");
    expect(context.view().categories?.[1]?.chips.map((chip) => chip.name)).toEqual(["Robert"]);
    editor.typeEditName("ignored while closed");
    expect(context.view().edit?.name).toBe("Robert");
  });
});

describe("Edit Tags dialogs", () => {
  const TAKEN_CATEGORY = { message: "Use a name no other category has." };
  it("the Edit Tag dialog takes another tag's name without a problem, merging them in that tag's category with their held add or remove until Discard changes", async () => {
    const context = setup();
    const { editor } = context;
    const chips = () => context.view().categories?.flatMap((category) => category.chips.map((chip) => [category.id, chip.id, chip.name, chip.pending]));
    await openOn(context);
    editor.toggleTag("t-bob", "add");
    editor.editTag("t-bob");
    editor.typeEditName("beach");
    editor.chooseEditCategory("places");
    expect(context.view()).toMatchObject({ editNameProblem: null, editNameFlagged: false });
    editor.saveEdit();
    expect(context.view().editing).toBe(false);
    expect(context.view().pending.catalogChanges).toEqual([{ kind: "update-tag", id: "t-bob", name: "beach", categoryId: "places" }]);
    // Beach, merged into, keeps its id and its category, takes the new name, and takes Bob's held add.
    expect(chips()).toEqual([["places", "t-beach", "beach", "add"]]);

    editor.discardChanges();
    expect(chips()).toEqual([
      ["places", "t-beach", "Beach", null],
      ["people", "t-bob", "Bob", null]
    ]);
  });

  it("the Edit Tag dialog takes a held-deleted tag's name, and Save deletes it before the rename", async () => {
    const context = setup();
    const { editor } = context;
    await openOn(context);
    await editor.deleteTags(["t-bob"]);
    renameTag(editor, "t-beach", " BOB ");
    expect(context.view()).toMatchObject({ editing: false, editNameProblem: null, editNameFlagged: false });
    expect(chipRows(context, "places")).toEqual([["BOB", null]]);

    editor.save();
    await settle();
    expect(context.saveRequests()).toEqual([
      { path: "/api/tag-editor/delete-tag", body: { id: "t-bob" } },
      { path: "/api/tag-editor/update-tag", body: { id: "t-beach", name: "BOB", categoryId: null } }
    ]);
  });

  it("Delete in Edit Tag asks about the tag as it opened, and Cancel keeps the dialog and the typed name", async () => {
    const context = setup();
    const { editor, confirm } = context;
    await openOn(context);
    editor.toggleTag("t-bob", "add");
    editor.editTag("t-bob");
    editor.typeEditName("Robert");

    confirm.mockResolvedValueOnce(false);
    await editor.deleteEditedTag();
    expect(confirm.mock.calls).toEqual([[asked('Delete tag "Bob"?', "Delete")]]);
    expect(context.view()).toMatchObject({ editing: true, edit: { name: "Robert" } });
    expect(context.view().pending.catalogChanges).toEqual([]);

    await editor.deleteEditedTag();
    expect(context.view().editing).toBe(false);
    expect(context.view().pending.catalogChanges).toEqual([{ kind: "delete-tag", id: "t-bob" }]);
    expect(context.view().itemTagChanges.size).toBe(0);
    expect(context.view().categories?.[1]?.chips).toEqual([]);
  });

  it("New Category disables Save while the name is empty or another category's, and Cancel adds nothing", async () => {
    const context = setup();
    const { editor } = context;
    await openOn(context);
    editor.addCategory();
    expect(context.view()).toMatchObject({ newCategory: { name: "" }, newCategoryProblem: EMPTY_FIELD, newCategoryFlagged: false });
    editor.saveNewCategory();
    expect(context.view().newCategory).toEqual({ name: "" });

    editor.typeNewCategoryName(" PEOPLE ");
    expect(context.view()).toMatchObject({ newCategoryProblem: TAKEN_CATEGORY, newCategoryFlagged: true });
    editor.saveNewCategory();
    expect(context.view().newCategory).toEqual({ name: " PEOPLE " });
    expect(context.view().savePending).toBe(false);

    editor.cancelNewCategory();
    expect(context.view()).toMatchObject({ newCategory: null, newCategoryProblem: null, newCategoryFlagged: false });
    expect(context.titles()).toEqual(["Places", "People"]);
    editor.typeNewCategoryName("ignored while closed");
    expect(context.view().newCategory).toBeNull();
  });

  it("Edit Category opens on the trimmed name, and not for Uncategorized", async () => {
    const context = setup();
    context.server.model.categories[1]!.name = " People ";
    context.server.model.tags.push({ id: "t-loose", name: "Loose", categoryId: "" });
    await openOn(context);
    context.editor.editCategory("uncategorized");
    expect(context.view().categoryEdit).toBeNull();
    context.editor.editCategory("people");
    expect(context.view()).toMatchObject({ categoryEdit: { categoryId: "people", name: "People" }, categoryEditProblem: null });

    context.editor.saveCategoryEdit();
    expect(context.view().categoryEdit).toBeNull();
    expect(context.view().pending.upsertCategories.size).toBe(0);
    expect(context.view().savePending).toBe(false);
  });

  it("Edit Category disables Save while the name is empty or another category's, and renames otherwise", async () => {
    const context = setup();
    const { editor } = context;
    await openOn(context);
    editor.editCategory("people");
    editor.typeCategoryName("  ");
    expect(context.view()).toMatchObject({ categoryEditProblem: EMPTY_FIELD, categoryEditFlagged: false });
    editor.saveCategoryEdit();
    editor.typeCategoryName("places");
    expect(context.view()).toMatchObject({ categoryEditProblem: TAKEN_CATEGORY, categoryEditFlagged: true });
    editor.saveCategoryEdit();
    expect(context.view().categoryEdit).toMatchObject({ categoryId: "people", name: "places" });
    expect(context.view().pending.upsertCategories.size).toBe(0);

    editor.typeCategoryName(" PEOPLE ");
    expect(context.view().categoryEditProblem).toBeNull();
    editor.saveCategoryEdit();
    expect(context.view().categoryEdit).toBeNull();
    expect(context.titles()).toEqual(["Places", "PEOPLE"]);
    expect(context.view().pending.upsertCategories.get("people")).toEqual({ id: "people", name: "PEOPLE", sortOrder: 1 });

    editor.editCategory("places");
    editor.typeCategoryName("Scenery");
    editor.cancelCategoryEdit();
    expect(context.view().categoryEdit).toBeNull();
    expect(context.titles()).toEqual(["Places", "PEOPLE"]);
  });

  it("Delete in Edit Category asks first, and Cancel keeps the dialog open", async () => {
    const context = setup();
    const { editor, confirm } = context;
    await openOn(context);
    editor.editCategory("people");
    editor.typeCategoryName("Folks");

    confirm.mockResolvedValueOnce(false);
    await editor.deleteEditedCategory();
    expect(confirm.mock.calls).toEqual([[asked('Delete category "People"? Tags will become Uncategorized.', "Delete")]]);
    expect(context.view().categoryEdit).toMatchObject({ categoryId: "people", name: "Folks" });
    expect(context.titles()).toEqual(["Places", "People"]);

    await editor.deleteEditedCategory();
    expect(context.view().categoryEdit).toBeNull();
    expect(context.titles()).toEqual(["Places", "Uncategorized"]);
    expect(context.view().categories?.[1]?.chips.map((chip) => chip.name)).toEqual(["Bob"]);
    expect(context.view().pending.catalogChanges).toEqual([{ kind: "delete-category", categoryId: "people" }]);
  });

  it("the new tag name disables Add tag while it is empty or the name of another tag in the category chosen", async () => {
    const context = setup();
    const { editor } = context;
    await openOn(context);
    expect(context.view()).toMatchObject({ newTagProblem: EMPTY_FIELD, newTagFlagged: false, addTagDisabled: true });
    editor.addTag();
    expect(context.view().savePending).toBe(false);

    editor.chooseNewTagCategory("people");
    editor.typeNewTag(" bob ");
    expect(context.view()).toMatchObject({
      newTagProblem: { message: tagNameTakenMessage("People", false) },
      newTagFlagged: true,
      addTagDisabled: true
    });
    editor.addTag();
    expect(context.view().newTagName).toBe(" bob ");
    expect(context.view().savePending).toBe(false);

    // Another category may have a tag of the name, and choosing it checks the name again.
    editor.chooseNewTagCategory("places");
    expect(context.view()).toMatchObject({ newTagProblem: null, addTagDisabled: false });
    editor.addTag();
    expect(context.view().pending.catalogChanges).toEqual([expect.objectContaining({ kind: "create-tag", name: "bob", categoryId: "places" })]);
  });

  it.each([
    {
      change: "renamed",
      hold: (editor: TagEditor) => renameTag(editor, "t-bob", "Robert"),
      first: { path: "/api/tag-editor/update-tag", body: { id: "t-bob", name: "Robert", categoryId: null } }
    },
    {
      change: "deleted",
      hold: (editor: TagEditor) => editor.deleteTags(["t-bob"]),
      first: { path: "/api/tag-editor/delete-tag", body: { id: "t-bob" } }
    }
  ])("the new tag name can take a $change tag's old name, and Save sends that change before the new tag", async ({ hold, first }) => {
    const context = setup();
    const { editor } = context;
    await openOn(context);
    await hold(editor);
    editor.chooseNewTagCategory("people");
    editor.typeNewTag(" bob ");
    expect(context.view()).toMatchObject({ newTagProblem: null, newTagFlagged: false, addTagDisabled: false });
    editor.addTag();
    expect(chipRows(context, "people")).toContainEqual(["bob", null]);

    editor.save();
    await settle();
    expect(context.saveRequests()).toEqual([first, { path: "/api/tag-editor/create-tag", body: { id: "new-1", name: "bob", categoryId: "people" } }]);
  });

  it("Add tag only creates the tag, expanding its category, and a second press with the name field cleared adds nothing", async () => {
    const context = setup();
    const { editor, remembered } = context;
    await openOn(context);
    expect(context.view().categories?.find((category) => category.id === "people")?.collapsed).toBe(true);
    editor.chooseNewTagCategory("people");
    editor.typeNewTag("  Sunset ");
    editor.addTag();
    expect(context.view().pending.catalogChanges).toEqual([{ kind: "create-tag", id: "new-1", name: "Sunset", categoryId: "people" }]);
    expect(context.view().itemTagChanges.size).toBe(0);
    expect(context.view().categories?.find((category) => category.id === "people")?.collapsed).toBe(false);
    expect(remembered.values.get("rr_device.tags.expandedCategories")).toBe('["people"]');
    expect(context.view().newTagName).toBe("");
    editor.addTag();
    expect(context.view().pending.catalogChanges).toHaveLength(1);
  });
});

describe("profiles", () => {
  const chipsIn = (context: ReturnType<typeof setup>, id: string) =>
    context.view().categories?.find((category) => category.id === id)?.chips.map((chip) => chip.name);

  it("creates a new tag and a new category at once in another profile, each starting Show in at every profile", async () => {
    const context = setup();
    const { editor, store } = context;
    store.takeProfiles([MAIN_PROFILE, KIDS_PROFILE]);
    store.enterProfile(KIDS_PROFILE.id, profileState());
    await openOn(context);
    const everywhere = { showsInNewProfiles: true, profileIds: [KIDS_PROFILE.id] };

    editor.chooseNewTagCategory("people");
    editor.typeNewTag("Sunset");
    editor.addTag();
    expect(context.view().pending.catalogChanges).toEqual([{ kind: "create-tag", id: "new-1", name: "Sunset", categoryId: "people" }]);
    expect(chipsIn(context, "people")).toContain("Sunset");
    editor.editTag("new-1");
    expect(context.view().edit?.showIn).toEqual(everywhere);
    editor.cancelEdit();

    editor.addCategory();
    editor.typeNewCategoryName("Food");
    editor.saveNewCategory();
    expect(context.titles()).toEqual(["Places", "People", "Food"]);
    expect(context.view().pending.upsertCategories.get("new-2")).toEqual({ id: "new-2", name: "Food", sortOrder: 2 });
    editor.editCategory("new-2");
    expect(context.view().categoryEdit?.showIn).toEqual(everywhere);
  });

  it("puts a new tag in Uncategorized when the profile shows no category", async () => {
    const context = setup();
    const { editor, store } = context;
    const kids = { ...KIDS_PROFILE, hiddenCategoryIds: ["places", "people", "uncategorized"] };
    store.takeProfiles([MAIN_PROFILE, kids]);
    store.enterProfile(kids.id, profileState());
    await openOn(context);
    expect(context.view().categoryOptions).toEqual([]);
    editor.typeNewTag("Sunset");
    editor.addTag();
    expect(context.view().pending.catalogChanges).toEqual([{ kind: "create-tag", id: "new-1", name: "Sunset", categoryId: "uncategorized" }]);
  });

  it("moves a held Show in to the tag another device merged its tag into, and drops it with another device's delete", async () => {
    const context = setup();
    const { editor, store, server } = context;
    store.takeProfiles([MAIN_PROFILE, KIDS_PROFILE]);
    await openOn(context);
    const nowhere = { showsInNewProfiles: false, profileIds: [] };
    editor.editTag("t-beach");
    editor.chooseEditShowIn(nowhere);
    editor.saveEdit();
    expect(context.view().savePending).toBe(true);

    // Another device renames Beach to Bob, which merges Beach into Bob.
    server.model.tags = server.model.tags.filter((tag) => tag.id !== "t-beach");
    await catalogChanged(context, [{ fromId: "t-beach", intoId: "t-bob" }]);
    expect([...context.view().pending.tagShowIn]).toEqual([["t-bob", nowhere]]);

    server.model.tags = [];
    await catalogChanged(context);
    expect(context.view().pending.tagShowIn.size).toBe(0);
    expect(context.view().savePending).toBe(false);
  });

  it("keeps a tag its sent Show in hides hidden until the save lands", async () => {
    const context = setup();
    const { editor, store, server } = context;
    store.takeProfiles([MAIN_PROFILE, KIDS_PROFILE]);
    store.enterProfile(KIDS_PROFILE.id, profileState());
    await openOn(context);
    editor.editTag("t-beach");
    editor.chooseEditShowIn({ showsInNewProfiles: true, profileIds: [] });
    editor.saveEdit();
    expect(chipsIn(context, "places")).toEqual([]);

    const waiting: Array<() => void> = [];
    server.held.set("/api/profiles/visibility", waiting);
    editor.save();
    await settle();
    expect(context.view().savePending).toBe(false);
    expect(chipsIn(context, "places")).toEqual([]);

    // This fake's profile list never takes the choice, so the tag shows again once the save lands.
    server.held.delete("/api/profiles/visibility");
    waiting.forEach((release) => release());
    await settle();
    expect(chipsIn(context, "places")).toEqual(["Beach"]);
  });
});

describe("saving", () => {
  it("updates the loaded tiles, stays open showing the changes as saved, sends the steps in order, says it applied, then loads the tags again", async () => {
    const context = setup();
    const { editor, steps, server, notified } = context;
    await openOn(context);
    editor.editTag("t-bob");
    await editor.deleteEditedTag();
    editor.toggleTag("t-beach", "remove");
    editor.toggleTag("t-bob", "add");
    editor.toggleTag("t-bob", "add");
    steps.length = 0;

    editor.save();
    expect(editor.isOpen.value).toBe(true);
    expect(steps).toEqual(["writeTags ", "post /api/tag-editor/delete-tag"]);
    // Before the server answers, the editor shows the changes as saved, with nothing left to save.
    expect(context.view().savePending).toBe(false);
    expect(context.titles()).toEqual(["Places", "People"]);
    expect(context.view().categories?.map((category) => category.chips)).toEqual([
      [
        {
          id: "t-beach",
          name: "Beach",
          state: "state-none",
          pending: null,
          canAdd: true,
          canRemove: false,
          saved: true
        }
      ],
      []
    ]);
    await settle();
    expect(server.posts.slice(1).map((post) => post.path)).toEqual([
      "/api/tag-editor/delete-tag",
      "/api/tag-editor/apply-item-tags",
      "/api/tag-editor/model"
    ]);
    expect(server.posts[2]!.body).toEqual({ itemIds: ["item-1"], addTagIds: [], removeTagIds: ["t-beach"] });
    expect(notified).toEqual([APPLIED]);
    expect(context.session.reloadLoaded).not.toHaveBeenCalled();
  });

  it("sends a renamed tag's add or remove by its id, after its renames", async () => {
    const context = setup();
    const { editor } = context;
    await openOn(context);
    editor.toggleTag("t-bob", "add");
    editor.toggleTag("t-beach", "remove");
    renameTag(editor, "t-bob", "Robert");
    renameTag(editor, "t-beach", "Shore");
    renameTag(editor, "t-beach", "Beach");
    editor.save();
    await settle();
    expect(context.saveRequests()).toEqual([
      { path: "/api/tag-editor/update-tag", body: { id: "t-bob", name: "Robert", categoryId: null } },
      { path: "/api/tag-editor/update-tag", body: { id: "t-beach", name: "Shore", categoryId: null } },
      { path: "/api/tag-editor/update-tag", body: { id: "t-beach", name: "Beach", categoryId: null } },
      { path: "/api/tag-editor/apply-item-tags", body: { itemIds: ["item-1"], addTagIds: ["t-bob"], removeTagIds: ["t-beach"] } }
    ]);
  });

  // A move alone sends no name, so it keeps a rename another device makes before Save.
  it.each<{ edits: string; renames: [string, string, string | null][]; sent: [string, string | null, string | null][] }>([
    {
      edits: "a move, then a rename to a freed name",
      renames: [["t-beach", "Beach", "people"], ["t-bob", "Robert", null], ["t-beach", "Bob", null]],
      sent: [["t-beach", null, "people"], ["t-bob", "Robert", null], ["t-beach", "Bob", null]]
    },
    {
      edits: "a rename, its undo, and another rename",
      renames: [["t-bob", "Robert", null], ["t-bob", "Bob", null], ["t-bob", "Rob", null]],
      sent: [["t-bob", "Robert", null], ["t-bob", "Bob", null], ["t-bob", "Rob", null]]
    }
  ])("sends $edits in the order they were made", async ({ renames, sent }) => {
    const context = setup();
    await openOn(context);
    renames.forEach((rename) => renameTag(context.editor, ...rename));
    context.editor.save();
    await settle();
    expect(context.saveRequests().map((post) => post.body)).toEqual(sent.map(([id, name, categoryId]) => ({ id, name, categoryId })));
  });

  it("sends a new tag before a rename onto its name, which merges the renamed tag into it", async () => {
    const context = setup();
    const { editor } = context;
    await openOn(context);
    await addTag(editor, "Dawn", "places");
    renameTag(editor, "t-bob", "dawn");
    expect(chipRows(context, "people")).toEqual([["dawn", null]]);

    editor.save();
    await settle();
    expect(context.saveRequests()).toEqual([
      { path: "/api/tag-editor/create-tag", body: { id: "new-1", name: "Dawn", categoryId: "places" } },
      { path: "/api/tag-editor/update-tag", body: { id: "t-bob", name: "dawn", categoryId: null } }
    ]);
  });

  it("deletes a tag renamed and renamed back after its renames, and sends nothing for a new tag renamed and deleted", async () => {
    const context = setup();
    const { editor } = context;
    await openOn(context);
    await addTag(editor, "Dawn", "places");
    renameTag(editor, "new-1", "Dusk");
    renameTag(editor, "t-bob", "Robert");
    renameTag(editor, "t-bob", "Bob");
    await editor.deleteTags(["new-1", "t-bob"]);
    editor.save();
    await settle();
    expect(context.saveRequests()).toEqual([
      { path: "/api/tag-editor/update-tag", body: { id: "t-bob", name: "Robert", categoryId: null } },
      { path: "/api/tag-editor/update-tag", body: { id: "t-bob", name: "Bob", categoryId: null } },
      { path: "/api/tag-editor/delete-tag", body: { id: "t-bob" } }
    ]);
  });

  it("sends a new tag deleted and added again, or renamed, before Save", async () => {
    const context = setup();
    const { editor } = context;
    await openOn(context);
    await addTag(editor, "Sunset", "places");
    await editor.deleteTags(["new-1"]);
    await addTag(editor, "Sunset", "people");
    await addTag(editor, "Dawn", "places");
    renameTag(editor, "new-3", "Dusk");
    editor.save();
    await settle();
    expect(context.saveRequests()).toEqual([
      { path: "/api/tag-editor/create-tag", body: { id: "new-2", name: "Sunset", categoryId: "people" } },
      { path: "/api/tag-editor/create-tag", body: { id: "new-3", name: "Dawn", categoryId: "places" } },
      { path: "/api/tag-editor/update-tag", body: { id: "new-3", name: "Dusk", categoryId: null } }
    ]);
  });

  it("loads the tags again after a save that fails, and only once the save lands", async () => {
    const context = setup();
    context.server.failures.set("/api/tag-editor/apply-item-tags", 500);
    await openOn(context);
    context.editor.toggleTag("t-bob", "add");
    context.editor.save();
    expect(context.view().categories?.find((category) => category.id === "people")?.chips[0]?.state).toBe("state-all");
    expect(context.modelRequests()).toHaveLength(1);
    await settle();
    expect(context.modelRequests()).toHaveLength(2);
    expect(context.view().categories?.find((category) => category.id === "people")?.chips[0]?.state).toBe("state-none");
  });

  it("shows the tags as they were when a save fails and they can't load again", async () => {
    const context = setup();
    const bob = () => context.view().categories?.find((category) => category.id === "people")?.chips[0]?.state;
    context.server.failures.set("/api/tag-editor/apply-item-tags", 0);
    await openOn(context);
    context.editor.toggleTag("t-bob", "add");
    context.server.modelStatus = 503;
    context.editor.save();
    expect(bob()).toBe("state-all");
    await settle();
    expect(context.modelRequests()).toHaveLength(2);
    expect(bob()).toBe("state-none");
  });

  it("drops a tag load sent before Save, so its reply can't show the changes undone", async () => {
    const context = setup();
    const { editor, store, models } = context;
    const places = () => context.view().categories?.find((category) => category.id === "places")?.chips.map((chip) => chip.name);
    await openOn(context);
    editor.editTag("t-beach");
    editor.typeEditName("Shore");
    editor.saveEdit();
    models.hold();
    store.current.value = OTHER;
    await settle();
    editor.save();
    // Hidden, the editor doesn't load the tags again once the save lands, so only the earlier load's reply could change them.
    editor.close();
    await models.answer(0);
    expect(places()).toEqual(["Shore"]);
  });

  it("sends no tag load while a save is on its way, when the tab shows again, Discard changes runs, or a server event comes, and loads once it lands", async () => {
    const context = setup();
    const { editor } = context;
    await openOn(context);
    editor.editTag("t-beach");
    editor.typeEditName("Shore");
    editor.saveEdit();
    const loads = context.modelRequests().length;
    editor.save();
    editor.close();
    editor.open();
    editor.discardChanges();
    expect(context.view().categories?.find((category) => category.id === "places")?.chips.map((chip) => chip.name)).toEqual(["Shore"]);
    expect(context.modelRequests()).toHaveLength(loads);
    await serverEvents(context, ["tagCatalogChanged", "resyncRequired"]);
    expect(context.modelRequests()).toHaveLength(loads + 1);
  });

  it("says there is nothing to save when the changes cancel out, stays open, and drops them", async () => {
    const context = setup();
    await openOn(context);
    context.editor.moveCategory("people", 0);
    context.editor.moveCategory("people", 1);
    context.editor.editCategory("places");
    context.editor.typeCategoryName("Sights");
    context.editor.saveCategoryEdit();
    context.editor.editCategory("places");
    context.editor.typeCategoryName("Places");
    context.editor.saveCategoryEdit();
    expect(context.view().savePending).toBe(true);
    const posts = context.server.posts.length;
    context.editor.save();
    expect(context.notices).toEqual(["No tag changes to save."]);
    expect(context.notified).toEqual([]);
    expect(context.editor.isOpen.value).toBe(true);
    expect(context.view().savePending).toBe(false);
    expect(context.titles()).toEqual(["Places", "People"]);
    await settle();
    expect(context.server.posts).toHaveLength(posts);
  });

  it("puts the tiles back and names the step the server refused", async () => {
    const context = setup();
    context.server.failures.set("/api/tag-editor/apply-item-tags", 500);
    await openOn(context);
    context.editor.toggleTag("t-beach", "remove");
    context.editor.save();
    expect(context.tiles[0]!.tagIds).toEqual([]);
    await settle();
    expect(context.notices).toEqual(["Tag apply failed."]);
    expect(context.noticeLogs).toEqual(["Tag apply failed (HTTP 500)."]);
    expect(context.notified).toEqual([]);
    expect(context.tiles[0]!.tagIds).toEqual(["t-beach"]);
  });

  it("shows each failed save's own failure, with the server's reason, or that it couldn't reach the server", async () => {
    const context = setup();
    const save = async (tagId: string) => {
      await openOn(context);
      context.editor.editTag(tagId);
      await context.editor.deleteEditedTag();
      context.editor.save();
      await settle();
    };
    context.server.failures.set("/api/tag-editor/delete-tag", 0);
    await save("t-bob");
    context.server.failures.set("/api/tag-editor/delete-tag", 409);
    context.server.failureReason = TAG_GONE;
    await save("t-bob");
    context.server.failures.set("/api/tag-editor/delete-tag", 0);
    await save("t-beach");
    expect(context.notices).toEqual([
      "Tag delete failed: Couldn't reach the server.",
      `Tag delete failed: ${TAG_GONE}`,
      "Tag delete failed: Couldn't reach the server."
    ]);
    expect(context.noticeLogs[1]).toBe("Tag delete failed (HTTP 409).");
    expect(context.notified).toEqual([]);
  });

  it("says a landed save applied even when the library's reload after it fails", async () => {
    const context = setup();
    const { editor, store, session } = context;
    store.appliedFilter.value = { ...createDefaultFilterState(), includedTagIds: ["t-beach"] };
    await openOn(context);
    session.reloadLoaded.mockRejectedValueOnce(new Error("Library load failed."));
    editor.toggleTag("t-bob", "add");
    editor.save();
    await settle();
    expect(session.reloadLoaded).toHaveBeenCalledTimes(1);
    expect(context.notified).toEqual([APPLIED]);
    expect(context.notices).toEqual([]);
  });

  it("stops waiting for its own item-tags event once a resync comes, so a later save doesn't put its tags back on a tile another device changed", async () => {
    const context = setup();
    await openOn(context);
    context.editor.toggleTag("t-bob", "add");
    context.editor.save();
    await settle();
    expect(context.tiles[0]!.tagIds).toEqual(["t-beach", "t-bob"]);
    // The save's event, past 1,000 items, comes as a resync in its place, and another device then takes Bob off.
    context.listeners.resyncRequired!({ reason: "itemTagsChanged" });
    context.tiles[0]!.tagIds = ["t-beach"];

    context.editor.toggleTag("t-beach", "remove");
    context.editor.save();
    await settle();
    expect(context.tiles[0]!.tagIds).toEqual([]);
  });

  it("does not patch tiles again for its own item-tags event, but does for another client's", async () => {
    const context = setup();
    await openOn(context);
    context.editor.toggleTag("t-bob", "add");
    context.editor.save();
    await settle();
    const event = { resolvedItemIds: ["item-1"], addedTagIds: ["t-bob"], removedTagIds: [] };
    context.listeners.itemTagsChanged!(event);
    expect(context.session.applyTags).not.toHaveBeenCalled();

    context.listeners.itemTagsChanged!(event);
    expect(context.session.applyTags).toHaveBeenCalledWith(event);
  });
});

describe("Auto Tag", () => {
  it("drops the tab's unsaved changes and the kept scan on a profile switch, and a scan still running then shows nothing", async () => {
    const context = setup();
    const { editor, autoTag, server, store } = context;
    server.scan = SCAN;
    enterProfile(store, [MAIN_PROFILE, KIDS_PROFILE]);
    await openOn(context);
    editor.toggleTag("t-bob", "add");
    await autoTag.scan();
    expect([context.view().savePending, autoTag.view.value.hasRun]).toEqual([true, true]);

    store.enterProfile(KIDS_PROFILE.id, profileState());
    await settle();
    expect(context.view().savePending).toBe(false);
    expect(autoTag.view.value).toMatchObject({ hasRun: false, rows: [] });

    const replies: Array<() => void> = [];
    server.held.set("/api/autotag/scan", replies);
    const scanning = autoTag.scan();
    await settle();
    store.enterProfile(MAIN_PROFILE.id, profileState());
    replies.forEach((reply) => reply());
    await scanning;
    expect(autoTag.view.value).toMatchObject({ hasRun: false, rows: [], scanning: false });
    // Each scan keeps to the profile active as it went.
    expect(server.posts.filter((post) => post.path === "/api/autotag/scan").map((post) => post.body.profileId)).toEqual([MAIN_PROFILE.id, KIDS_PROFILE.id]);
  });

  it("drops the kept scan when the active profile's sources change, keeping the tab's unsaved changes", async () => {
    const context = setup();
    const { editor, autoTag, server, store } = context;
    server.scan = SCAN;
    store.takeProfiles([MAIN_PROFILE, KIDS_PROFILE]);
    store.enterProfile(KIDS_PROFILE.id, profileState());
    await openOn(context);
    editor.toggleTag("t-bob", "add");
    await autoTag.scan();
    expect(autoTag.view.value.hasRun).toBe(true);

    store.takeProfiles([MAIN_PROFILE, { ...KIDS_PROFILE, sourceIds: ["videos", "photos"] }]);
    expect(autoTag.view.value).toMatchObject({ hasRun: false, rows: [] });
    expect(context.view().savePending).toBe(true);
  });

  /** A scan matching Beach, by its id, with one file without the tag. */
  const SCAN = {
    rows: [
      {
        tagId: "t-beach",
        totalMatchedCount: 1,
        wouldChangeCount: 1,
        files: [{ itemId: "s1", fullPath: "C:\\beach.mp4", displayPath: "beach.mp4", needsChange: true }]
      }
    ]
  };

  /** The tag names of the rows Auto Tag shows, from the catalog, across their categories. */
  function rowNames(autoTag: ReturnType<typeof setup>["autoTag"]): string[] {
    const results = autoTag.view.value.results;
    return results.kind === "rows" ? results.groups.flatMap((group) => group.items.map((entry) => entry.name)) : [];
  }

  it("loads, saves, scans, and applies Auto Tag's rows nothing while the server runs without a library, with no notice", async () => {
    const context = setup();
    const { editor, autoTag, server } = context;
    server.scan = SCAN;
    context.store.libraryState.value = "unreadable";
    await openOn(context);
    expect(editor.isOpen.value).toBe(true);
    editor.discardChanges();
    await serverEvents(context, ["tagCatalogChanged", "resyncRequired"]);
    expect(server.posts).toEqual([]);
    expect(context.view().categories).toBeNull();

    // The server restarted without its library after the tab loaded and Auto Tag scanned.
    context.store.libraryState.value = "ready";
    editor.discardChanges();
    await settle();
    await autoTag.scan();
    autoTag.checkRow(0, true);
    editor.addCategory();
    editor.typeNewCategoryName("Food");
    editor.saveNewCategory();
    expect(context.view().savePending).toBe(true);
    expect(autoTag.view.value.applyPending).toBe(true);
    const posted = server.posts.length;
    context.store.libraryState.value = "unreadable";
    editor.save();
    autoTag.apply();
    await autoTag.scan();
    await settle();

    expect(server.posts).toHaveLength(posted);
    expect(context.notices).toEqual([]);
    expect(context.notified).toEqual([]);
  });

  it("scans with Scan full library, keeps the box on this device, and applies the selected files with its own Apply, not Save", async () => {
    const context = setup();
    const { autoTag, server, remembered, notified } = context;
    context.server.scan = SCAN;
    await openOn(context);
    autoTag.open();
    expect(autoTag.isOpen.value).toBe(true);
    autoTag.setScanFullLibrary(true);
    expect(remembered.values.get("rr_device.tags.scanFullLibrary")).toBe("true");
    await autoTag.scan();
    expect(server.posts.at(-1)).toEqual({ path: "/api/autotag/scan", body: { scanFullLibrary: true } });
    expect(autoTag.view.value.status).toBe("Scan complete: 1 matching tags, 1 matches, 0/1 selected changes.");
    expect(autoTag.view.value.applyPending).toBe(false);

    autoTag.checkRow(0, true);
    expect(autoTag.view.value.applyPending).toBe(true);
    expect(context.view().savePending).toBe(false);
    autoTag.apply();
    // The file shows as having its tag at once, and Auto Tag stays open.
    expect(autoTag.view.value.rows[0]!.files[0]).toMatchObject({ needsChange: false, selected: false });
    expect(autoTag.view.value.status).toBe("Scan complete: 1 matching tags, 1 matches, 0/0 selected changes.");
    expect(autoTag.view.value.applyPending).toBe(false);
    expect(autoTag.isOpen.value).toBe(true);
    await settle();
    expect(server.posts.slice(-2)).toEqual([
      { path: "/api/autotag/apply", body: { assignments: [{ tagId: "t-beach", itemIds: ["s1"] }] } },
      // The item playing may have taken the tag, so the editor loads the tags again.
      { path: "/api/tag-editor/model", body: { itemIds: ["item-1"] } }
    ]);
    expect(notified).toEqual([APPLIED]);
  });

  it("starts with Scan full library as this device last kept it, and scans with it", async () => {
    const context = setup({ scanFullLibrary: true });
    const { autoTag } = context;
    context.server.scan = SCAN;
    await openOn(context);
    expect(autoTag.view.value.scanFull).toBe(true);
    await autoTag.scan();
    expect(context.server.posts.at(-1)).toEqual({ path: "/api/autotag/scan", body: { scanFullLibrary: true } });
  });

  it("puts the rows back when the server refuses Apply, unless a new scan replaced them", async () => {
    const context = setup();
    const { autoTag, server } = context;
    server.scan = SCAN;
    server.failures.set("/api/autotag/apply", 500);
    await openOn(context);
    await autoTag.scan();
    autoTag.checkRow(0, true);
    autoTag.apply();
    expect(autoTag.view.value.rows[0]!.files[0]!.needsChange).toBe(false);
    await settle();
    expect(context.notices).toEqual(["Auto-tag apply failed."]);
    expect(context.notified).toEqual([]);
    expect(autoTag.view.value.rows[0]!.files[0]).toMatchObject({ needsChange: true, selected: true });
    expect(autoTag.view.value.applyPending).toBe(true);

    // A refusal that lands after a new scan leaves its rows alone, even a row in the same place listing the same file
    // as already tagged, which the refusal would otherwise mark as needing its tag, selected.
    const replies: Array<() => void> = [];
    server.held.set("/api/autotag/apply", replies);
    autoTag.apply();
    server.scan = {
      rows: [{ ...SCAN.rows[0]!, tagId: "t-bob", wouldChangeCount: 0, files: [{ ...SCAN.rows[0]!.files[0]!, needsChange: false }] }]
    };
    await autoTag.scan();
    replies.forEach((reply) => reply());
    await settle();
    expect(context.notices).toEqual(["Auto-tag apply failed.", "Auto-tag apply failed."]);
    expect(autoTag.view.value.rows[0]).toMatchObject({ tagId: "t-bob", wouldChangeCount: 0 });
    expect(autoTag.view.value.rows[0]!.files[0]).toMatchObject({ needsChange: false, selected: false });
    expect(autoTag.view.value.applyPending).toBe(false);
  });

  it("puts the rows back when the server refuses Apply after a row changed meanwhile, keeping that change", async () => {
    const context = setup();
    const { autoTag, server } = context;
    server.scan = SCAN;
    server.failures.set("/api/autotag/apply", 500);
    await openOn(context);
    await autoTag.scan();
    autoTag.checkRow(0, true);
    autoTag.apply();
    autoTag.toggleRowExpanded(0);
    await settle();
    expect(autoTag.view.value.rows[0]).toMatchObject({ expanded: true, wouldChangeCount: 1 });
    expect(autoTag.view.value.rows[0]!.files[0]).toMatchObject({ needsChange: true, selected: true });
    expect(autoTag.view.value.applyPending).toBe(true);
  });

  it("keeps a kept scan through a save of item tags, a move, or a rename, naming its tag anew, and clears it once a save here deletes its tag", async () => {
    const context = setup();
    const { editor, autoTag, server } = context;
    server.scan = SCAN;
    await openOn(context);
    autoTag.open();
    await autoTag.scan();
    autoTag.close();
    expect(rowNames(autoTag)).toEqual(["Beach"]);

    editor.toggleTag("t-bob", "add");
    editor.save();
    await settle();
    expect(autoTag.view.value.hasRun).toBe(true);

    // The server's catalog once each save lands, which the tab loads.
    renameTag(editor, "t-beach", "Beach", "people");
    server.model.tags = [{ id: "t-beach", name: "Beach", categoryId: "people" }, CATALOG.tags[1]!];
    editor.save();
    await settle();
    expect(server.posts.some((post) => post.path === "/api/tag-editor/update-tag")).toBe(true);
    expect(autoTag.view.value).toMatchObject({ hasRun: true, rows: [expect.objectContaining({ tagId: "t-beach" })] });

    renameTag(editor, "t-beach", "Shore");
    server.model.tags = [{ id: "t-beach", name: "Shore", categoryId: "people" }, CATALOG.tags[1]!];
    editor.save();
    await settle();
    expect(autoTag.view.value.hasRun).toBe(true);
    expect(rowNames(autoTag)).toEqual(["Shore"]);

    editor.editTag("t-beach");
    await editor.deleteEditedTag();
    server.model.tags = [CATALOG.tags[1]!];
    editor.save();
    await settle();
    expect(autoTag.view.value).toMatchObject({ hasRun: false, rows: [], status: "" });
    expect(autoTag.view.value.results).toEqual({ kind: "placeholder", text: "Scan to find files whose names contain a tag's name." });
  });

  it("X closes and keeps the scan, Cancel clears it and closes, and neither does anything while a scan runs", async () => {
    const context = setup();
    const { autoTag, server } = context;
    server.scan = SCAN;
    await openOn(context);
    autoTag.open();
    await autoTag.scan();
    autoTag.close();
    expect(autoTag.isOpen.value).toBe(false);
    autoTag.open();
    expect(autoTag.view.value).toMatchObject({ hasRun: true, rows: [expect.objectContaining({ tagId: "t-beach" })] });

    const scan = autoTag.scan();
    autoTag.close();
    autoTag.cancel();
    expect(autoTag.isOpen.value).toBe(true);
    expect(autoTag.view.value.scanning).toBe(true);
    await scan;

    autoTag.cancel();
    expect(autoTag.isOpen.value).toBe(false);
    expect(autoTag.view.value).toMatchObject({ hasRun: false, rows: [], status: "" });
    expect(autoTag.view.value.results).toEqual({ kind: "placeholder", text: "Scan to find files whose names contain a tag's name." });
  });

  it.each([
    ["the server refuses it", 500, null, "application/json", "Scan failed.", "Scan failed (HTTP 500)."],
    ["the server refuses it with a reason", 403, REMOTE_CONNECTIONS_OFF, "application/json", `Scan failed: ${REMOTE_CONNECTIONS_OFF}`, "Scan failed (HTTP 403)."],
    ["it can't reach the server", 0, null, "application/json", "Scan failed: Couldn't reach the server.", "Scan failed: Couldn't reach the server."],
    // A 401 shows nothing in place, since the pairing prompt is the only thing to show.
    ["the server answers 401", 401, null, "application/json", "", null],
    [
      "the reply isn't JSON",
      200,
      null,
      "text/html",
      "Scan failed: The server sent an unexpected response.",
      "Scan failed: The server sent an unexpected response (text/html)."
    ]
  ])("shows a failed scan's failure in place, relaying its log line, with nothing to apply, when %s", async (_name, status, reason, type, error, logText) => {
    const context = setup();
    const { autoTag, server } = context;
    server.scan = SCAN;
    await openOn(context);
    autoTag.open();
    await autoTag.scan();
    autoTag.checkRow(0, true);
    expect(autoTag.view.value.applyPending).toBe(true);

    server.scanStatus = status;
    server.failureReason = reason;
    server.replyType = type;
    await autoTag.scan();
    expect(autoTag.view.value).toMatchObject({ scanning: false, hasRun: false, rows: [], status: error });
    expect(context.statuses.filter((line) => line.startsWith("status=Scan failed"))).toEqual(
      logText === null ? [] : [statusLogLine(logText, context.store.current.peek(), 0)]
    );
    expect(autoTag.view.value.results).toEqual({ kind: "placeholder", text: "Scan to find files whose names contain a tag's name." });
    expect(autoTag.view.value.applyPending).toBe(false);
    expect(context.store.pairingRequired.value).toBe(status === 401);
    expect(context.notices).toEqual([]);
    expect(context.notified).toEqual([]);

    // A selection change keeps the error, and Cancel clears it.
    autoTag.setViewAll(true);
    autoTag.selectAll();
    expect(autoTag.view.value.status).toBe(error);
    autoTag.cancel();
    expect(autoTag.view.value.status).toBe("");
  });

  it("clears a failed scan's error with the next scan", async () => {
    const context = setup();
    const { autoTag, server } = context;
    server.scanStatus = 500;
    await openOn(context);
    await autoTag.scan();
    expect(autoTag.view.value.status).toBe("Scan failed.");

    server.scanStatus = 200;
    server.scan = SCAN;
    const scan = autoTag.scan();
    expect(autoTag.view.value.status).toBe("Scanning…");
    await scan;
    expect(autoTag.view.value.status).toMatch(/^Scan complete: 1 matching tags/);
    expect(autoTag.view.value.hasRun).toBe(true);
  });

  it("shows the scan's summary in place of Scanning… when every match already has its tag", async () => {
    const context = setup();
    const { autoTag } = context;
    context.server.scan = { rows: [{ ...SCAN.rows[0], wouldChangeCount: 0, files: [{ ...SCAN.rows[0]!.files[0], needsChange: false }] }] };
    await openOn(context);
    await autoTag.scan();
    expect(autoTag.view.value.status).toBe("Scan complete: 1 matching tags, 1 matches, 0/0 selected changes.");
    expect(autoTag.view.value.results).toEqual({ kind: "hint", text: "No rows to show." });

    // A selection change while no row shows keeps the summary.
    autoTag.selectAll();
    expect(autoTag.view.value.status).toBe("Scan complete: 1 matching tags, 1 matches, 0/0 selected changes.");
  });
});

describe("server events", () => {
  it.each([
    { name: "a tag catalog change", sends: [["tagCatalogChanged"]] as const },
    // The catalog after the resync comes once the presets reload it asked for ends, and the tab's load gave it.
    { name: "a resync", sends: [["resyncRequired"], ["resyncPresetsEnded"]] as const }
  ])("$name loads the tags again once while it shows without changes", async ({ sends }) => {
    const context = setup();
    await openOn(context);
    context.server.model.tags.push({ id: "t-alice", name: "Alice", categoryId: "people" });
    const loads = context.modelRequests().length;

    for (const events of sends) {
      await serverEvents(context, [...events]);
    }

    expect(context.modelRequests()).toHaveLength(loads + 1);
    expect(context.modelRequests().at(-1)).toEqual(["item-1"]);
    expect(context.view().categories?.find((category) => category.id === "people")?.chips.map((chip) => chip.name)).toEqual(["Alice", "Bob"]);
    expect(context.notices).toEqual([]);
  });

  it("a resync with changes keeps them, loading nothing until the catalog after it comes, then loading once, keeping them", async () => {
    const context = setup();
    const { editor } = context;
    await openOn(context);
    editor.toggleTag("t-bob", "add");
    editor.moveCategory("people", 0);
    context.server.model.tags.push({ id: "t-alice", name: "Alice", categoryId: "people" });
    // The tab's own loads, which name its item; the catalog after the resync loads alone, with none.
    const tabLoads = () => context.modelRequests().filter((itemIds) => itemIds.length > 0);
    const loads = tabLoads().length;

    await serverEvents(context, ["resyncRequired"]);
    expect(tabLoads()).toHaveLength(loads);
    expect(chipRows(context, "people")).toEqual([["Bob", "add"]]);

    await serverEvents(context, ["resyncPresetsEnded"]);
    expect(tabLoads()).toHaveLength(loads + 1);
    expect(context.view().itemTagChanges.get("t-bob")).toEqual({ action: "add" });
    expect(context.titles()).toEqual(["People", "Places"]);
    expect(context.view().savePending).toBe(true);
    expect(chipRows(context, "people")).toEqual([
      ["Alice", null],
      ["Bob", "add"]
    ]);
  });

  it("another device's catalog change loads the tags again while it has changes, keeping them, so a renamed tag shows its new name", async () => {
    const context = setup();
    const { editor, server } = context;
    await openOn(context);
    editor.toggleTag("t-bob", "add");
    editor.moveCategory("people", 0);
    const loads = context.modelRequests().length;

    // Another device renames Bob to Robert, and adds Alice.
    server.model.tags = [CATALOG.tags[0]!, { id: "t-bob", name: "Robert", categoryId: "people" }, { id: "t-alice", name: "Alice", categoryId: "people" }];
    await catalogChanged(context);

    expect(context.modelRequests()).toHaveLength(loads + 1);
    expect(chipRows(context, "people")).toEqual([
      ["Alice", null],
      ["Robert", "add"]
    ]);
    expect(context.titles()).toEqual(["People", "Places"]);
    expect(context.view().savePending).toBe(true);
    expect(context.notices).toEqual([]);
  });

  it("loads nothing while hidden, and loads as it shows again", async () => {
    const context = setup();
    await openOn(context);
    context.editor.close();
    const loads = context.modelRequests().length;

    await serverEvents(context, ["tagCatalogChanged", "resyncRequired"]);
    expect(context.modelRequests()).toHaveLength(loads);

    await openOn(context);
    expect(context.modelRequests()).toHaveLength(loads + 1);
  });

  it("loads once for a burst of events", async () => {
    const context = setup();
    await openOn(context);
    const loads = context.modelRequests().length;

    await serverEvents(context, ["tagCatalogChanged", "resyncRequired", "tagCatalogChanged", "tagCatalogChanged"]);

    expect(context.modelRequests()).toHaveLength(loads + 1);
  });

  it("a load that fails keeps what the tab shows, says nothing, and logs one line with only the status or the error's kind", async () => {
    const context = setup();
    await openOn(context);
    context.server.modelStatus = 503;

    await serverEvents(context, ["tagCatalogChanged"]);
    expect(context.server.relayed).toEqual(["warn tags=event-load-failed status=503"]);

    context.server.modelStatus = 200;
    context.server.replyType = "text/html";
    await serverEvents(context, ["resyncRequired"]);
    expect(context.server.relayed).toEqual(["warn tags=event-load-failed status=503", "warn tags=event-load-failed error=UnexpectedResponseError"]);

    expect(context.notices).toEqual([]);
    expect(context.notified).toEqual([]);
    expect(context.titles()).toEqual(["Places", "People"]);
  });
});
