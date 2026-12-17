import { afterEach, describe, expect, it, vi } from "vitest";
import { HttpStatusError, requestFailure, unauthorizedLogText } from "../api/serverRequest";
import { createDefaultFilterState, serializeFilterStateForApi } from "../filter/filterStateModel";
import { CLEAR_PLAYBACK_STATS, CLEAR_RESUME_POINTS, QUEUE_FAILED, type BulkTarget, type ClearAction, type InfoTarget } from "../library/bulkActions";
import { createFileLocation } from "../library/fileLocation";
import { createLibrary, GRID_ZOOM_FIGURES_STAY_MS } from "../library/library";
import { LIBRARY_LOAD_TIMEOUT_MESSAGE } from "../library/libraryOverlayModel";
import type { LibraryGridController, LibraryGridCoverage, LibraryGridOptions } from "../library/libraryGridController";
import { ITEMS_POPUP_KEY, type NotifyRequest } from "../notifications/notifications";
import type { PlaybackHints } from "../playback/playbackHints";
import { SESSION_START_TIMEOUT_MS, startPlaybackSession } from "../playback/playbackSessions";
import type { ProfileLoad, ProfileLoader } from "../profiles/profileLoader";
import type { ChoiceRequest } from "../dialogs/dialogs";
import { QUEUE_ACTIONS } from "../queue/queueActions";
import { ADD_ANYWAY, createQueueAdds, duplicatesQuestion } from "../queue/queueAdds";
import { createQueueFull, QUEUE_FULL, roomReason } from "../queue/queueFull";
import { createAppApi } from "../state/appApi";
import { createAppStore, type PlayingItem } from "../state/appStore";
import { playbackItemOf, STARTING_QUEUE_LIMIT, type QueuedItem } from "../state/playQueue";
import { REFRESH_GATHER_MS } from "../state/coalescedRefresh";
import { createDeviceStore, type DeviceStorage } from "../state/deviceStore";
import { json } from "./fakeResponses";
import { memoryStorage } from "./memoryStorage";
import { NO_LIBRARY_PLAY_NOTICE, noLibraryText } from "../state/lastingStates";
import type { ServerConnection, ServerConnectionEvents } from "../state/serverConnection";
import { createSourceList } from "../state/sourceList";
import { createTagCatalog } from "../tags/tagCatalog";
import { countText } from "../text/countText";
import { createCopyText } from "../ui/copyText";
import { createContextMenu } from "../ui/menuModel";
import { enterProfile, LOADED_PROFILE, MAIN_PROFILE, profileState, profileValues } from "./profileFixtures";
import { REMOTE_CONNECTIONS_OFF } from "./serverReasons";
import type { components } from "../types/openapi.generated";
import { testItemResponse, testSource } from "./contractFixtures";
import { progressive, sessionAnswer } from "./sessionAnswer";

/** A clear action as a menu lists it while it is disabled, with its reason. */
function disabledLabel(action: ClearAction): string {
  return `${action.label} (${action.nothingReason})`;
}

const PLAYED: PlayingItem = {
  id: "/media/clip 1.mp4",
  itemId: "item-1",
  fileName: "clip 1.mp4",
  mediaType: "video",
  durationSeconds: 60,
  stream: progressive("/api/media/item-1?token=t"),
  isFavorite: false,
  isBlacklisted: false,
  rating: null,
  resumePosition: null
};

/** `count` files to queue, as many as the queue holds unless given, none of them a test library's items. */
function fullQueue(count = STARTING_QUEUE_LIMIT): QueuedItem[] {
  return Array.from({ length: count }, (_, index) => ({ item: playbackItemOf({ ...PLAYED, itemId: `queued-${index}` }), thumbnailVersion: null }));
}

function libraryItems(count: number, overrides: Partial<components["schemas"]["LibraryProjectionItem"]> = {}) {
  return Array.from({ length: count }, (_, index) =>
    testItemResponse({
      id: `item-${index + 1}`,
      sourceId: "source-1",
      fileName: `clip ${index + 1}.mp4`,
      thumbnailWidth: 1920,
      thumbnailHeight: 1080,
      ...overrides
    })
  );
}

/** The Library tab's page, which the panel shows and hides around the library's `open` and `close`. */
interface FakePage {
  hidden: boolean;
}

/** A stand-in for the grid controller that records what the library asks of it. */
function fakeGrid(options: Required<LibraryGridOptions>, page: FakePage) {
  const grid = {
    onCoverage: options.onCoverage,
    /** The row height the grid was created to aim for. */
    rowHeight: options.rowHeight,
    /** As a zoom over the grid settling at a new row height does. */
    zoomTo: options.onRowHeightChange,
    /** As a zoom over the grid showing a scale, or settling, does. */
    zoom: options.onZoom,
    contents: [] as Array<{ ids: string[]; resetScroll: boolean | undefined }>,
    /** Each playing item id the library marked, the first when the grid was created. */
    playing: [] as Array<string | null>,
    /** Each item id the library ringed as the one a menu acts on alone, the first when the grid was created. */
    ringed: [] as Array<string | null>,
    /** Whether an item's tile shows as selected, as the library last marked the tiles. */
    isSelected: (_itemId: string) => false,
    /** Whether the tab's page was shown or hidden each time the deferred layout was flushed. */
    flushes: [] as string[],
    destroyed: false,
    coverage: null as LibraryGridCoverage | null,
    setBrowseContent(input: Parameters<LibraryGridController["setBrowseContent"]>[0]) {
      grid.contents.push({ ids: input.visibleItems.map((item) => item.id), resetScroll: input.resetScroll });
    },
    setPlayingItemId(itemId: string | null) {
      grid.playing.push(itemId);
    },
    setMenuItemId(itemId: string | null) {
      grid.ringed.push(itemId);
    },
    setSelection(isSelected: (itemId: string) => boolean) {
      grid.isSelected = isSelected;
    },
    // The screen tests follow Show movie posters to the tiles.
    setShowPosters() {},
    measureCoverage: () => grid.coverage,
    flushDeferredLayout() {
      grid.flushes.push(page.hidden ? "hidden" : "shown");
    },
    destroy() {
      grid.destroyed = true;
    }
  };
  return grid;
}

const NEEDS_FILL: LibraryGridCoverage = { scrollTop: 0, viewportBottom: 600, extentHeight: 1000, lastPageHeight: 1000 };

/**
 * `storage` is the device's browser storage, which the Library tab remembers its settings in. The page holds the default
 * profile's values unless it is `unloaded`, and `profileLoader` loads them for a play.
 */
function setup(options: { storage?: DeviceStorage; unloaded?: boolean; profileLoader?: Pick<ProfileLoader, "ensureLoaded"> } = {}) {
  const requests: Array<{ path: string; body: any }> = [];
  const replies = new Map<string, () => Response | Promise<Response>>();
  const library = {
    items: libraryItems(3) as Array<Record<string, unknown>>,
    totalCount: null as number | null,
    failures: [] as number[],
    held: null as Promise<void> | null
  };
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input)).pathname;
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    requests.push({ path, body });
    if (path === "/api/library/query" && !replies.has(path)) {
      if (library.held) {
        await library.held;
      }
      const failure = library.failures.shift();
      if (failure) {
        return json({}, failure);
      }
      const totalCount = library.totalCount ?? library.items.length;
      return json({
        items: library.items.slice(body.offset, body.offset + body.limit),
        totalCount,
        searchBaselineCount: totalCount
      });
    }
    // As the server does: every matching id, or only the matching ones of `itemIds`.
    if (path === "/api/library/query-ids" && !replies.has(path)) {
      const ids = library.items.map((item) => String(item.id));
      return json({ ids: body?.itemIds ? ids.filter((id) => body.itemIds.includes(id)) : ids });
    }
    return (await replies.get(path)?.()) ?? json({});
  }) as typeof fetch;
  const relayed: string[] = [];
  /** The store's clock, which a test moves on to relay a line again. */
  const clock = { ms: 0 };
  const { values } = profileValues();
  const store = createAppStore({
    identity: { clientId: "client-1", sessionId: "session-1", clientType: "web", deviceName: "Web Browser" },
    device: createDeviceStore(null),
    values,
    relay: (_level, message) => relayed.push(message),
    now: () => clock.ms
  });
  if (!options.unloaded) {
    enterProfile(store);
  }
  /** The texts relayed without a message, as an error shown in place is. */
  const statuses: string[] = [];
  const relayStatus = store.relayStatus;
  store.relayStatus = (logText) => {
    statuses.push(logText);
    relayStatus(logText);
  };
  /** The one-off messages, which pop up and which the list keeps. */
  const notified: NotifyRequest[] = [];
  const notifications = {
    notify(request: NotifyRequest) {
      notified.push(request);
    }
  };
  // As the page does: a 401 on any request shows the pairing prompt and relays one line naming its route.
  const api = createAppApi("http://server", {
    onUnauthorized: (route) => {
      store.pairingRequired.value = true;
      store.relayStatus(unauthorizedLogText(route));
    },
    fetch: fetchImpl
  });
  api.relayLog = async (_level, message) => {
    relayed.push(message);
  };
  const listeners: Partial<Record<keyof ServerConnectionEvents, Array<(payload: any) => void>>> = {};
  const connection = {
    on(event: keyof ServerConnectionEvents, listener: (payload: any) => void) {
      (listeners[event] ??= []).push(listener);
    }
  } as unknown as ServerConnection;
  const page: FakePage = { hidden: true };
  const panel = { closeIfOverlay: vi.fn(() => Promise.resolve()), showTab: vi.fn(() => Promise.resolve()) };
  const playCalls: string[] = [];
  const player = {
    playCurrent: vi.fn((options?: { origin?: string }) => {
      playCalls.push(`current=${store.current.peek()?.itemId} closeIfOverlay=${panel.closeIfOverlay.mock.calls.length} origin=${options?.origin}`);
    }),
    noteUserPlay: vi.fn(),
    next: vi.fn(),
    // As the player does: a choice starts its session with the browser's hints.
    startChoice: vi.fn((itemId: string) => startPlaybackSession(api, { itemId, hints: HINTS, clientId: store.identity.clientId, sessionId: store.identity.sessionId }))
  };
  const grids: Array<ReturnType<typeof fakeGrid>> = [];
  const frames: Array<() => void> = [];
  const contextMenu = createContextMenu();
  /** The questions asked with a choice of actions, and the action each is answered with. */
  const choosing = { asked: [] as ChoiceRequest<string>[], answer: ADD_ANYWAY as string | null };
  /** Each notice's message, and the text it relays when that differs. */
  const notices: string[] = [];
  const noticeLogs: string[] = [];
  const dialogs = {
    notice(message: string, logText = message) {
      notices.push(message);
      noticeLogs.push(logText);
      return Promise.resolve();
    },
    // No test here confirms a bulk action.
    confirm: () => Promise.resolve(false),
    // Answers each question with `choosing.answer`, or Cancel when it doesn't offer it.
    choose<C extends string>(request: ChoiceRequest<C>) {
      choosing.asked.push(request);
      return Promise.resolve(request.choices.find((choice) => choice === choosing.answer) ?? null);
    }
  };
  /** The tag editor's Edit tags…, which says whether it pointed the tab, as after Discard, or not, as after Cancel. */
  const editTags = vi.fn(async (_target: BulkTarget) => true);
  /** The Info tab's Show info, which makes the items its selected file. */
  const showInfo = vi.fn((_target: InfoTarget) => {});
  /** The Info tab's Edit metadata…, which points its selected file at the items, ready to edit. */
  const editMetadata = vi.fn(async (_target: InfoTarget) => {});
  const queueFull = createQueueFull({ store, relay: () => {} });
  const service = createLibrary({
    config: { apiBaseUrl: "http://server/", sseUrl: "http://server/api/events" },
    store,
    api,
    connection,
    profileLoader: options.profileLoader ?? LOADED_PROFILE,
    sources: createSourceList({ store, api, connection }),
    player,
    dialogs,
    notifications,
    queueFull,
    queueAdds: createQueueAdds({ store, queueFull, dialogs, notifications, relay: (_level, message) => relayed.push(message) }),
    controlAccess: { ensure: () => Promise.resolve(true) },
    fileLocation: createFileLocation({
      api,
      dialogs,
      notifications,
      copyText: createCopyText({ dialogs, notifications }),
      capabilities: store.serverCapabilities
    }),
    panel,
    device: createDeviceStore(options.storage ?? null),
    values,
    tagCatalog: createTagCatalog({ api, connection }),
    contextMenu,
    editTags,
    showInfo,
    editMetadata,
    createGrid(_host, gridOptions) {
      const grid = fakeGrid(gridOptions, page);
      grids.push(grid);
      return grid;
    },
    requestFrame: (callback) => frames.push(callback)
  });
  service.attach();
  return {
    library: service,
    queueFull,
    contextMenu,
    editTags,
    showInfo,
    editMetadata,
    fakeLibrary: library,
    store,
    page,
    panel,
    player,
    playCalls,
    relayed,
    statuses,
    notified,
    clock,
    notices,
    noticeLogs,
    choosing,
    replies,
    grids,
    queries: () => requests.filter((request) => request.path === "/api/library/query").map((request) => request.body),
    requests: (path: string) => requests.filter((request) => request.path === path),
    /** The session starts sent for the item `itemId`. */
    sessionStarts: (itemId: string) => requests.filter((request) => request.path === "/api/playback/sessions" && request.body?.itemId === itemId),
    emit: (event: keyof ServerConnectionEvents, payload?: unknown) =>
      listeners[event]?.forEach((listener) => listener(payload)),
    /** Shows the Library tab as the panel does: its page first, then the library's `open`. */
    showTab() {
      page.hidden = false;
      service.open();
    },
    /** Hides the Library tab as the panel does: the library's `close`, then its page. */
    hideTab() {
      service.close();
      page.hidden = true;
    },
    runFrames() {
      for (const frame of frames.splice(0)) {
        frame();
      }
    },
    /** Creates the grid when the body asks for it, as the Library tab's grid element does when it mounts. */
    mountGrid() {
      if (service.body.peek().kind !== "grid") {
        throw new Error("The body is not showing the grid.");
      }
      service.attachGrid({} as HTMLElement, () => false);
      return grids[grids.length - 1]!;
    }
  };
}

async function settle(): Promise<void> {
  for (let i = 0; i < 5; i++) {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
}

/** Lets the one reload a burst of server events asks for gather the burst and arrive, with real or fake timers. */
async function gathered(): Promise<void> {
  if (vi.isFakeTimers()) {
    await vi.advanceTimersByTimeAsync(REFRESH_GATHER_MS);
  } else {
    await new Promise<void>((resolve) => setTimeout(resolve, REFRESH_GATHER_MS));
  }
  await settle();
}

afterEach(() => {
  vi.useRealTimers();
});

describe("library window", () => {
  it("loads the first page when the server is ready, and shows nothing until the tab opens", async () => {
    const t = setup();
    t.emit("serverReady");
    await settle();

    expect(t.queries()).toEqual([
      expect.objectContaining({ search: "", sortMode: "Name", sortDescending: false, offset: 0, limit: 200 })
    ]);
    expect(t.queries()[0].filterState).toMatchObject({ favoritesMode: "off", blacklistedMode: "excluded" });
    expect(t.library.body.peek()).toEqual({ kind: "blank" });
    expect(t.library.summary.peek()).toBeNull();
    expect(t.grids).toHaveLength(0);
  });

  it("opening shows the toolbar and totals, and the grid with the loaded tiles", async () => {
    const t = setup();
    t.emit("serverReady");
    await settle();

    t.showTab();
    expect(t.library.session.snapshot().overlayVisible).toBe(true);
    expect(t.library.body.peek()).toEqual({ kind: "grid" });
    expect(t.library.summary.peek()).toBe("3 / 3 shown");
    const grid = t.mountGrid();
    expect(grid.contents).toEqual([{ ids: ["item-1", "item-2", "item-3"], resetScroll: false }]);
    expect(t.queries()).toHaveLength(1);

    t.hideTab();
    expect(t.library.session.snapshot().overlayVisible).toBe(false);
  });

  it("shows loading, error, and empty messages in place of the grid while open", async () => {
    const t = setup();
    t.fakeLibrary.failures.push(500);
    t.emit("serverReady");
    t.showTab();
    expect(t.library.body.peek()).toEqual({
      kind: "message",
      message: { text: "Loading library…", error: false }
    });
    expect(t.queries()).toHaveLength(1);

    await settle();
    expect(t.library.body.peek()).toEqual({
      kind: "message",
      message: { text: "Library load failed.", error: true }
    });
    // The body shows it, so it only relays, with the status in place of the text.
    expect(t.statuses).toEqual(["Library load failed (HTTP 500)."]);
    expect(t.notified).toEqual([]);

    t.replies.set("/api/library/query", () => json({ error: REMOTE_CONNECTIONS_OFF }, 403));
    await t.library.commitQuery();
    expect(t.library.body.peek()).toEqual({
      kind: "message",
      message: { text: `Library load failed: ${REMOTE_CONNECTIONS_OFF}`, error: true }
    });
    expect(t.statuses).toEqual(["Library load failed (HTTP 500).", "Library load failed (HTTP 403)."]);
    t.replies.delete("/api/library/query");

    t.fakeLibrary.items = [];
    await t.library.commitQuery();
    expect(t.library.body.peek()).toEqual({
      kind: "message",
      message: { text: "No media in library.", error: false }
    });
    expect(t.grids).toHaveLength(0);
  });

  it.each([408, 504])("says a load answered with %i timed out in the body, and relays its status", async (failure) => {
    const t = setup();
    t.fakeLibrary.failures.push(failure);
    t.emit("serverReady");
    t.showTab();
    await settle();

    expect(t.library.body.peek()).toEqual({
      kind: "message",
      message: { text: LIBRARY_LOAD_TIMEOUT_MESSAGE, error: true }
    });
    expect(t.statuses).toEqual([`Library load failed (HTTP ${failure}).`]);
    expect(t.notified).toEqual([]);
  });

  it("shows no failure for a load or a browse answered with 401, only logs it, and asks for pairing", async () => {
    const t = setup();
    t.fakeLibrary.failures.push(401);
    t.emit("serverReady");
    t.showTab();
    await settle();

    expect(t.library.body.peek()).toEqual({ kind: "message", message: { text: "", error: false } });
    expect(t.notified).toEqual([]);
    expect(t.store.pairingRequired.peek()).toBe(true);
    // One line, the request's, which names its route.
    const line = "status=Unauthorized. Pair first. (POST /api/library/query) hasCurrent=false attempt=0";
    expect(t.relayed.filter((relayed) => relayed.startsWith("status="))).toEqual([line]);

    // Once it loads, a reload the server answers with 401 keeps the tiles and shows no failure either.
    t.store.pairingRequired.value = false;
    t.library.open();
    await settle();
    expect(t.library.body.peek()).toEqual({ kind: "grid" });
    t.clock.ms += 2000;
    t.relayed.length = 0;
    t.fakeLibrary.failures.push(401);
    t.emit("refreshCompleted");
    await gathered();
    expect(t.library.body.peek()).toEqual({ kind: "grid" });
    expect(t.notified).toEqual([]);
    expect(t.store.pairingRequired.peek()).toBe(true);
    expect(t.relayed.filter((relayed) => relayed.startsWith("status="))).toEqual([line]);
  });

  it("pops up a reload that fails while the tiles stay, with its own icon, and doesn't show it in the body", async () => {
    const t = setup();
    t.emit("serverReady");
    await settle();
    t.showTab();
    t.mountGrid();

    t.replies.set("/api/library/query", () => json({ error: "The library is missing.", code: "library_missing" }, 503));
    t.emit("refreshCompleted");
    await gathered();
    expect(t.library.body.peek()).toEqual({ kind: "grid" });
    // It relays its log text when it pops up, which leaves the server's reason out; the fake here relays nothing.
    expect(t.statuses).toEqual([]);
    expect(t.notified).toEqual([
      {
        kind: "connection",
        text: "Library browse failed: The library is missing. Showing the tiles already loaded.",
        logText: "Library browse failed (HTTP 503). Showing the tiles already loaded.",
        icon: "sync_problem",
        key: "browse"
      }
    ]);
  });

  it("says a load answered with a page that isn't JSON failed, naming its content type only in the log", async () => {
    const t = setup();
    t.replies.set("/api/library/query", () => new Response("<html></html>", { headers: { "Content-Type": "text/html" } }));
    t.emit("serverReady");
    t.showTab();
    await settle();

    expect(t.library.body.peek()).toMatchObject({
      message: { text: "Library load failed: The server sent an unexpected response." }
    });
    expect(t.statuses).toEqual(["Library load failed: The server sent an unexpected response (text/html)."]);
  });

  it("keeps the grid while hidden when a query fails, and opening loads again with a message in its place", async () => {
    const t = setup();
    t.emit("serverReady");
    await settle();
    t.showTab();
    const grid = t.mountGrid();
    t.hideTab();

    t.fakeLibrary.failures.push(503);
    await t.library.commitQuery();
    expect(t.library.body.peek()).toEqual({ kind: "grid" });
    expect(t.library.summary.peek()).toBe("3 / 3 shown");
    expect(t.statuses).toEqual(["Library load failed (HTTP 503)."]);

    t.showTab();
    expect(t.library.body.peek()).toMatchObject({ kind: "message", message: { text: "Loading library…" } });
    expect(t.library.summary.peek()).toBeNull();
    expect(t.queries()).toHaveLength(3);
    expect(grid.flushes).toEqual([]);
  });

  it("updates a hidden grid's tiles, and flushes its deferred layout after the tab shows", async () => {
    const t = setup();
    t.emit("serverReady");
    await settle();
    t.showTab();
    const grid = t.mountGrid();
    t.hideTab();

    t.fakeLibrary.items = libraryItems(2);
    t.emit("refreshCompleted");
    await gathered();
    expect(grid.contents.at(-1)).toEqual({ ids: ["item-1", "item-2"], resetScroll: false });
    expect(t.library.summary.peek()).toBe("2 / 2 shown");

    t.showTab();
    expect(grid.flushes).toEqual(["shown"]);
    expect(t.grids).toHaveLength(1);
  });

  it("keeps a new query's scroll to the top for a grid that is about to be created", async () => {
    const t = setup();
    t.emit("serverReady");
    await settle();
    t.showTab();
    await t.library.commitQuery();

    const grid = t.mountGrid();
    expect(grid.contents).toEqual([{ ids: ["item-1", "item-2", "item-3"], resetScroll: true }]);
  });

  it("a reload while the grid shows keeps it and the scroll position", async () => {
    const t = setup();
    t.emit("serverReady");
    await settle();
    t.showTab();
    const grid = t.mountGrid();
    let release: () => void = () => {};
    t.fakeLibrary.held = new Promise<void>((resolve) => {
      release = resolve;
    });

    t.emit("refreshCompleted");
    await gathered();
    expect(t.queries()).toHaveLength(2);
    expect(t.library.body.peek()).toEqual({ kind: "grid" });

    release();
    await settle();
    expect(t.library.body.peek()).toEqual({ kind: "grid" });
    expect(grid.contents.at(-1)?.resetScroll).toBe(false);
    expect(grid.destroyed).toBe(false);
  });

  it("destroying the grid lets a later open create a new one", async () => {
    const t = setup();
    t.emit("serverReady");
    await settle();
    t.showTab();
    const destroy = t.library.attachGrid({} as HTMLElement, () => false);
    destroy();
    expect(t.grids[0]!.destroyed).toBe(true);

    t.hideTab();
    t.showTab();
    expect(t.grids[0]!.flushes).toEqual([]);
  });
});

describe("row height", () => {
  async function shownGrid(t: ReturnType<typeof setup>) {
    t.emit("serverReady");
    await settle();
    t.showTab();
    return t.mountGrid();
  }

  it("creates the grid at 160 px rows until a zoom sets this device's own", async () => {
    expect((await shownGrid(setup({ storage: memoryStorage() }))).rowHeight).toBe(160);
  });

  it("keeps the row height a zoom settles at, for the next grid and after a page refresh", async () => {
    const storage = memoryStorage();
    const t = setup({ storage });
    const grid = await shownGrid(t);

    grid.zoomTo(243);

    expect(storage.values.get("rr_device.library.rowHeight")).toBe("243");
    expect(t.mountGrid().rowHeight).toBe(243);
    expect((await shownGrid(setup({ storage }))).rowHeight).toBe(243);
  });

  for (const kept of ["99", "119", "301", "160.5", "\"200\"", "null", "{"]) {
    it(`creates the grid at 160 px rows when the kept row height is ${kept}`, async () => {
      const storage = memoryStorage({ "rr_device.library.rowHeight": kept });
      expect((await shownGrid(setup({ storage }))).rowHeight).toBe(160);
    });
  }
});

describe("zoom figures", () => {
  async function shownGrid(t: ReturnType<typeof setup>) {
    t.emit("serverReady");
    await settle();
    t.showTab();
    return t.mountGrid();
  }

  it("shows a zoom's row height and gap while it lasts, and for 3 seconds after it settles", async () => {
    const t = setup();
    const grid = await shownGrid(t);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    expect(t.library.gridZoom.value).toBeNull();

    grid.zoom({ rowHeight: 170, gap: 2 }, false);
    vi.advanceTimersByTime(10_000);
    expect(t.library.gridZoom.value).toEqual({ rowHeight: 170, gap: 2 });
    grid.zoom({ rowHeight: 194, gap: 3 }, true);
    vi.advanceTimersByTime(GRID_ZOOM_FIGURES_STAY_MS - 1);
    expect(t.library.gridZoom.value).toEqual({ rowHeight: 194, gap: 3 });
    vi.advanceTimersByTime(1);
    expect(t.library.gridZoom.value).toBeNull();
  });

  it("shows a zoom that starts while the last one's figures stay, and keeps its own figures 3 seconds once it settles", async () => {
    const t = setup();
    const grid = await shownGrid(t);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

    grid.zoom({ rowHeight: 194, gap: 3 }, true);
    vi.advanceTimersByTime(2000);
    grid.zoom({ rowHeight: 200, gap: 3 }, false);
    vi.advanceTimersByTime(2000);
    expect(t.library.gridZoom.value).toEqual({ rowHeight: 200, gap: 3 });
    grid.zoom({ rowHeight: 213, gap: 3 }, true);
    vi.advanceTimersByTime(GRID_ZOOM_FIGURES_STAY_MS - 1);
    expect(t.library.gridZoom.value).toEqual({ rowHeight: 213, gap: 3 });
    vi.advanceTimersByTime(1);
    expect(t.library.gridZoom.value).toBeNull();
  });

  it("drops the figures when the grid goes", async () => {
    const t = setup();
    t.emit("serverReady");
    await settle();
    t.showTab();
    const destroy = t.library.attachGrid({} as HTMLElement, () => false);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    t.grids[0]!.zoom({ rowHeight: 194, gap: 3 }, true);

    destroy();

    expect(t.library.gridZoom.value).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("fill", () => {
  it("fills from the grid's coverage only while the tab is open", async () => {
    const t = setup();
    t.fakeLibrary.items = libraryItems(450);
    t.emit("serverReady");
    await settle();
    t.showTab();
    const grid = t.mountGrid();
    t.hideTab();

    grid.onCoverage(NEEDS_FILL);
    await settle();
    expect(t.queries()).toHaveLength(1);

    t.showTab();
    grid.onCoverage(NEEDS_FILL);
    await settle();
    expect(t.queries()).toHaveLength(2);
    expect(t.queries()[1]).toMatchObject({ offset: 200, limit: 200 });
  });

  it("the frame after opening fills from the grid's coverage, unless the tab closed first", async () => {
    const t = setup();
    t.fakeLibrary.items = libraryItems(450);
    t.emit("serverReady");
    await settle();
    t.showTab();
    t.mountGrid().coverage = NEEDS_FILL;

    t.hideTab();
    t.runFrames();
    await settle();
    expect(t.queries()).toHaveLength(1);

    t.showTab();
    t.runFrames();
    await settle();
    expect(t.queries()).toHaveLength(2);
  });

  it("sends nothing before the server is ready, and loads with the filter applied meanwhile", async () => {
    const t = setup();
    t.store.appliedFilter.value = { ...createDefaultFilterState(), favoritesMode: "only" };
    await t.library.commitQuery();
    t.library.setSortMode("Duration");
    await settle();
    expect(t.queries()).toHaveLength(0);

    t.emit("serverReady");
    await settle();
    expect(t.queries()).toEqual([expect.objectContaining({ filterState: expect.objectContaining({ favoritesMode: "only" }), sortMode: "Duration" })]);
  });

  it("loads the first page once the page holds the profile's filter too, whether the server is ready before it or after", async () => {
    for (const readyFirst of [true, false]) {
      const t = setup({ unloaded: true });
      const ready = () => t.emit("serverReady");
      const enter = () => {
        const filterState = serializeFilterStateForApi({ ...createDefaultFilterState(), favoritesMode: "only" });
        enterProfile(t.store, [MAIN_PROFILE], MAIN_PROFILE, profileState({ filter: { filterState, presetId: null, unchanged: false } }));
      };
      t.showTab();
      (readyFirst ? ready : enter)();
      t.emit("resyncRequired", { reason: "gap" });
      await t.library.commitQuery();
      await settle();
      expect(t.queries()).toHaveLength(0);
      (readyFirst ? enter : ready)();
      await settle();
      expect(t.queries().map((query) => query.filterState.favoritesMode)).toEqual(["only"]);
    }
  });

  it("loads the tag catalog for the Random line once a profile switched to names categories", async () => {
    const t = setup();
    t.emit("serverReady");
    await settle();
    expect(t.requests("/api/tag-editor/model")).toHaveLength(0);
    t.store.enterProfile(MAIN_PROFILE.id, profileState({ randomization: { spreadByTags: true, tagSpread: "byCategory", spreadCategoryIds: ["places"] } }));
    await settle();
    expect(t.requests("/api/tag-editor/model")).toHaveLength(1);
  });

  it("says why in place of the grid while the profile's values couldn't be read", async () => {
    const t = setup({ unloaded: true });
    t.showTab();
    t.store.profileFailure.value = "Profile load failed: Couldn't reach the server.";
    expect(t.library.body.peek()).toEqual({ kind: "message", message: { text: "Profile load failed: Couldn't reach the server.", error: true } });
  });

  it("opening loads the first page when there is none yet", async () => {
    const t = setup();
    t.fakeLibrary.failures.push(500);
    t.emit("serverReady");
    await settle();
    expect(t.queries()).toHaveLength(1);

    t.showTab();
    await settle();
    expect(t.queries()).toHaveLength(2);
    expect(t.library.body.peek()).toEqual({ kind: "grid" });
  });

  it("opening before the server is ready sends nothing, and the first page loads once it is", async () => {
    const t = setup();
    t.showTab();
    await settle();
    expect(t.queries()).toHaveLength(0);
    expect(t.library.body.peek()).toEqual({
      kind: "message",
      message: { text: "Loading library…", error: false }
    });

    t.emit("serverReady");
    await settle();
    expect(t.queries()).toHaveLength(1);
    expect(t.library.body.peek()).toEqual({ kind: "grid" });
  });
});

describe("search and sort", () => {
  it("search waits until typing stops, and a commit drops the waiting search", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const t = setup();
    t.emit("serverReady");
    await vi.advanceTimersByTimeAsync(0);
    expect(t.queries().map((query) => query.search)).toEqual([""]);
    t.library.setSearch("ho");
    await vi.advanceTimersByTimeAsync(299);
    t.library.setSearch("hol");
    await vi.advanceTimersByTimeAsync(299);
    expect(t.queries()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(t.queries()[1]).toEqual(expect.objectContaining({ search: "hol", offset: 0 }));

    t.library.setSearch("holi");
    await t.library.commitQuery();
    await vi.advanceTimersByTimeAsync(1000);
    expect(t.queries().map((query) => query.search)).toEqual(["", "hol", "holi"]);
  });

  it("a sort mode starts in its default direction, and the direction label changes when its page arrives", async () => {
    const t = setup();
    t.emit("serverReady");
    await settle();
    t.showTab();
    expect(t.library.directionLabel.peek()).toBe("A–Z");

    t.library.setSortMode("PlayCount");
    expect(t.library.controls.peek()).toMatchObject({ sortMode: "PlayCount", sortDescending: true });
    expect(t.library.directionLabel.peek()).toBe("A–Z");
    await settle();
    expect(t.queries()[1]).toMatchObject({ sortMode: "PlayCount", sortDescending: true, offset: 0 });
    expect(t.library.directionLabel.peek()).toBe("Most → Least");

    t.library.toggleSortDirection();
    await settle();
    expect(t.queries()[2]).toMatchObject({ sortMode: "PlayCount", sortDescending: false });
    expect(t.library.directionLabel.peek()).toBe("Least → Most");
  });
});

/** What the library tests' browser says it plays. */
const HINTS: PlaybackHints = { containers: ["mp4"], videoCodecs: ["h264"], audioCodecs: ["aac"], playsLacedAudio: true };

/** A click on a tile away from its check icon, with no keys held, which plays it outside selection. */
const PLAIN = { onCheck: false, shiftKey: false, ctrlKey: false, metaKey: false };

describe("play", () => {
  it("a tile's play waits for the profile's values and plays as they say, and starts nothing when they can't be read, saying why", async () => {
    const loads: ((load: ProfileLoad) => void)[] = [];
    const t = setup({ unloaded: true, profileLoader: { ensureLoaded: () => new Promise((resolve) => loads.push(resolve)) } });
    t.replies.set("/api/playback/sessions", () => sessionAnswer(PLAYED));
    const failure = { text: "Profile load failed: Couldn't reach the server.", logText: "Profile load failed: Couldn't reach the server." };
    for (const failed of [failure, null]) {
      t.library.clickTile("item-1", PLAIN);
      loads.at(-1)!({ loaded: false, failure: failed });
      await settle();
    }
    expect([t.notices, t.sessionStarts("item-1"), t.player.playCurrent.mock.calls]).toEqual([[failure.text], [], []]);

    t.library.clickTile("item-1", PLAIN);
    t.library.clickTile("item-1", PLAIN);
    await settle();
    expect([loads.length, t.sessionStarts("item-1")]).toEqual([3, []]);
    enterProfile(t.store, [MAIN_PROFILE], MAIN_PROFILE, profileState({ settings: { "playback.playBehavior": "jump" } }));
    t.store.restoreQueue(
      ["item-9", "item-8"].map((itemId) => ({ item: playbackItemOf({ ...PLAYED, itemId }), thumbnailVersion: null })),
      0,
      0
    );
    loads.at(-1)!({ loaded: true });
    await settle();
    expect(t.sessionStarts("item-1")).toHaveLength(1);
    expect(t.store.queue.value.map((entry) => entry.item.itemId)).toEqual(["item-9", "item-8", PLAYED.itemId]);
  });

  it("keeps what its loaded tile read of its thumbnail in its entry", async () => {
    const t = setup();
    t.fakeLibrary.items = libraryItems(3, { hasThumbnail: true, thumbnailVersion: "v7" });
    t.replies.set("/api/playback/sessions", () => sessionAnswer(PLAYED));
    t.emit("serverReady");
    await settle();
    t.showTab();

    await t.library.clickTile("item-1", PLAIN);

    expect(t.store.queue.peek()[0]).toMatchObject({ thumbnailVersion: "v7", hasThumbnail: true });
  });

  it("joins the queue, closes the panel as the overlay, and then plays as a library choice", async () => {
    const t = setup();
    t.replies.set("/api/playback/sessions", () => sessionAnswer(PLAYED));
    t.showTab();

    await t.library.clickTile("item-1", PLAIN);

    expect(t.sessionStarts("item-1")).toHaveLength(1);
    expect(t.playCalls).toEqual(["current=item-1 closeIfOverlay=1 origin=library"]);
    expect(t.store.queue.peek()).toHaveLength(1);
    expect(t.relayed.filter((line) => line.startsWith("playback="))).toEqual([
      "playback=library-play-start attempt=0 hasCurrent=false",
      "playback=library-play-success attempt=0 hasCurrent=true"
    ]);
  });

  it("a tile's play opens the Queue is full dialog in place of starting while the queue has no room", async () => {
    const t = setup();
    t.replies.set("/api/playback/sessions", () => sessionAnswer(PLAYED));
    t.showTab();
    t.store.addToQueue(fullQueue(), "end");

    await t.library.clickTile("item-1", PLAIN);

    expect([t.queueFull.shown.value, t.sessionStarts("item-1"), t.store.queue.value.length]).toEqual([true, [], STARTING_QUEUE_LIMIT]);
  });

  it("ignores a play while one is loading", async () => {
    const t = setup();
    let answer: () => void = () => {};
    t.replies.set(
      "/api/playback/sessions",
      () =>
        new Promise<Response>((resolve) => {
          answer = () => resolve(sessionAnswer(PLAYED));
        })
    );

    const first = t.library.clickTile("item-1", PLAIN);
    await t.library.clickTile("item-1", PLAIN);
    answer();
    await first;

    expect(t.sessionStarts("item-1")).toHaveLength(1);
    expect(t.player.playCurrent).toHaveBeenCalledTimes(1);
  });

  it("holds Loading… while the play waits, handing it to the media before letting go, and never shows it as a message", async () => {
    vi.useFakeTimers();
    const t = setup();
    const shown: boolean[] = [];
    t.store.loading.shown.subscribe((value) => shown.push(value));
    // As the player does: every play attempt holds its media until it plays.
    t.player.playCurrent.mockImplementation(() => t.store.loading.hold("media"));
    let answer: () => void = () => {};
    t.replies.set("/api/playback/sessions", () => new Promise<Response>((resolve) => (answer = () => resolve(sessionAnswer(PLAYED)))));

    const play = t.library.clickTile("item-1", PLAIN);
    await vi.advanceTimersByTimeAsync(499);
    expect(t.store.loading.shown.value).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(t.store.loading.shown.value).toBe(true);
    answer();
    await play;
    expect(t.store.loading.shown.value).toBe(true);
    t.store.loading.release("media");
    expect(t.store.loading.shown.value).toBe(false);
    expect(shown).toEqual([false, true, false]);
    expect(t.statuses).toEqual([]);
    expect(t.notified).toEqual([]);
  });

  it("lets go of Loading… when a play ends without playing", async () => {
    vi.useFakeTimers();
    const t = setup();
    for (const answer of [() => json({}, 500), () => json({}, 401), () => Promise.reject(new TypeError("Failed to fetch"))]) {
      t.replies.set("/api/playback/sessions", answer);
      const play = t.library.clickTile("item-1", PLAIN);
      await vi.advanceTimersByTimeAsync(500);
      await play;
      expect(t.store.loading.shown.value).toBe(false);
    }
    expect(t.player.playCurrent).not.toHaveBeenCalled();
  });

  it("gives up on a play the server doesn't answer within 20 seconds, saying so, and takes the next click", async () => {
    vi.useFakeTimers();
    const t = setup();
    t.replies.set("/api/playback/sessions", () => new Promise<Response>(() => {}));

    const play = t.library.clickTile("item-1", PLAIN);
    await vi.advanceTimersByTimeAsync(SESSION_START_TIMEOUT_MS - 1);
    expect(t.store.loading.shown.value).toBe(true);
    await t.library.clickTile("item-1", PLAIN);
    expect(t.sessionStarts("item-1")).toHaveLength(1);
    expect(t.notices).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    await play;
    expect(t.notices).toEqual(["Playback failed: The server didn't answer in time."]);
    expect(t.noticeLogs).toEqual(["Playback failed: no answer within 20000 ms."]);
    expect(t.relayed).toContain("playback=library-play-timeout attempt=0 hasCurrent=false timeoutMs=20000");
    expect(t.store.loading.shown.value).toBe(false);
    expect(t.player.playCurrent).not.toHaveBeenCalled();

    t.replies.set("/api/playback/sessions", () => sessionAnswer(PLAYED));
    await t.library.clickTile("item-1", PLAIN);
    expect(t.player.playCurrent).toHaveBeenCalledTimes(1);
  });

  it("shows a refused, unreachable, or empty play in the notice alone, leaving the panel open", async () => {
    const t = setup();
    t.showTab();

    const plays: Array<[number, () => Response, string]> = [
      [404, () => json({ error: "gone", code: "play_item_not_found" }, 404), "Media not found. The file may have moved or been deleted."],
      [409, () => json({ error: "disabled" }, 409), "This item is unavailable."],
      [415, () => json({}, 415), "This file type is not supported."],
      [
        503,
        () => json({ error: "Media can't be read", code: "play_media_unreadable" }, 503),
        "This video couldn't load. The server may be waiting on a slow or disconnected drive or share."
      ],
      [503, () => json({ error: "The library is missing.", code: "library_missing" }, 503), "Playback failed: The library is missing."],
      [500, () => json({ error: "Server exploded" }, 500), "Playback failed: Server exploded"],
      [500, () => json({}, 500), "Playback failed."]
    ];
    for (const [status, answer, notice] of plays) {
      t.replies.set("/api/playback/sessions", answer);
      await t.library.clickTile("item-1", PLAIN);
      expect(t.notices.at(-1)).toBe(notice);
      // The server's text can name a file, so the log names only the status.
      expect(t.noticeLogs.at(-1)).toBe(`Playback failed (HTTP ${status}).`);
    }
    expect(t.relayed).toContain("playback=library-play-failed attempt=0 hasCurrent=false statusCode=404 code=play_item_not_found");

    t.replies.set("/api/playback/sessions", () => new Response("<html></html>", { headers: { "Content-Type": "text/html" } }));
    await t.library.clickTile("item-1", PLAIN);
    expect([t.notices.at(-1), t.noticeLogs.at(-1)]).toEqual([
      "Playback failed: The server sent an unexpected response.",
      "Playback failed: The server sent an unexpected response (text/html)."
    ]);
    expect(t.statuses).toEqual([]);
    expect(t.notified).toEqual([]);

    expect(t.panel.closeIfOverlay).not.toHaveBeenCalled();
    expect(t.library.session.snapshot().overlayVisible).toBe(true);
    expect(t.player.playCurrent).not.toHaveBeenCalled();
  });

  it("names a photo tile in the couldn't-load message of a play the server can't read", async () => {
    const t = setup();
    t.fakeLibrary.items = libraryItems(1, { mediaType: 1 });
    t.emit("serverReady");
    await vi.waitFor(() => expect(t.library.session.snapshot().items).toHaveLength(1));
    t.replies.set("/api/playback/sessions", () => json({ error: "Media can't be read", code: "play_media_unreadable" }, 503));

    await t.library.clickTile("item-1", PLAIN);

    expect(t.notices).toEqual(["This photo couldn't load. The server may be waiting on a slow or disconnected drive or share."]);
    expect(t.noticeLogs).toEqual(["Playback failed (HTTP 503)."]);
  });

  it.each(["Failed to fetch", "Load failed", "NetworkError when attempting to fetch resource."])(
    "reads a play that couldn't reach the server, which the browser calls %j, the same in every browser",
    async (wording) => {
      const t = setup();
      t.replies.set("/api/playback/sessions", () => {
        throw new TypeError(wording);
      });
      await t.library.clickTile("item-1", PLAIN);
      expect(t.notices).toEqual(["Playback failed: Couldn't reach the server."]);
      expect(t.relayed).toContain("playback=library-play-error attempt=0 hasCurrent=false message=Couldn't reach the server.");
      expect(t.statuses).toEqual([]);
      expect(t.notified).toEqual([]);
    }
  );

  it("shows only the pairing prompt for a play the server answers with 401, and still relays its line", async () => {
    const t = setup();
    t.replies.set("/api/playback/sessions", () => json({}, 401));
    await t.library.clickTile("item-1", PLAIN);

    expect(t.store.pairingRequired.peek()).toBe(true);
    expect(t.notices).toEqual([]);
    expect(t.notified).toEqual([]);
    expect(t.relayed.filter((relayed) => relayed.includes("Unauthorized"))).toEqual([
      "status=Unauthorized. Pair first. (POST /api/playback/sessions) hasCurrent=false attempt=0"
    ]);
  });
});

describe("without a library", () => {
  const MESSAGE = "The library was made by a newer version of ReelRoulette.";

  it("shows the server's message in place of the library, and neither loads nor plays", async () => {
    const t = setup();
    t.store.libraryMessage.value = MESSAGE;
    t.store.libraryState.value = "newer";

    t.showTab();
    await t.library.clickTile("item-1", PLAIN);
    await t.library.commitQuery();
    t.library.setSortMode("Duration");
    t.store.presets.value = [{ id: "fav", kind: "filter", name: "Favorites", filterState: { favoritesMode: "only", includedSourceIds: ["source-1"] } }];
    t.store.pickHeaderPreset("fav");
    await settle();

    expect(t.library.session.snapshot().overlayVisible).toBe(true);
    expect(t.library.body.peek()).toEqual({ kind: "message", message: { text: noLibraryText(MESSAGE), error: true } });
    expect(t.library.summary.peek()).toBeNull();
    expect(t.panel.closeIfOverlay).not.toHaveBeenCalled();
    expect(t.notices).toEqual([NO_LIBRARY_PLAY_NOTICE]);
    expect(t.sessionStarts("item-1")).toHaveLength(0);
    expect(t.requests("/api/sources")).toHaveLength(0);
    expect(t.queries()).toHaveLength(0);
    expect(t.player.playCurrent).not.toHaveBeenCalled();
  });

  it("follows the server's message while open, and loads once the library is ready and the server says so", async () => {
    const t = setup();
    t.showTab();
    t.store.libraryState.value = "missing";
    expect(t.library.body.peek()).toEqual({ kind: "message", message: { text: "Running without a library.", error: true } });
    t.store.libraryMessage.value = MESSAGE;
    expect(t.library.body.peek()).toMatchObject({ message: { text: noLibraryText(MESSAGE) } });

    t.store.libraryState.value = "ready";
    t.store.libraryMessage.value = null;
    expect(t.library.body.peek()).toEqual({ kind: "message", message: { text: "Loading library…", error: false } });
    t.emit("serverReady");
    await settle();
    expect(t.queries()).toHaveLength(1);
    expect(t.library.body.peek()).toEqual({ kind: "grid" });
  });

  it("shows the message in place of loaded tiles when the library goes, and the tiles again when it is back", async () => {
    const t = setup();
    t.emit("serverReady");
    await settle();
    t.showTab();
    expect(t.library.body.peek()).toEqual({ kind: "grid" });

    t.store.libraryState.value = "unreadable";
    expect(t.library.body.peek()).toMatchObject({ kind: "message", message: { text: "Running without a library." } });
    t.library.toggleSortDirection();
    await settle();
    expect(t.queries()).toHaveLength(1);

    t.store.libraryState.value = "ready";
    expect(t.library.body.peek()).toEqual({ kind: "grid" });
  });
});

describe("events", () => {
  it("a resync loads a window whose first load failed, which other events leave", async () => {
    const t = setup();
    t.fakeLibrary.failures.push(500);
    t.emit("serverReady");
    await settle();
    expect(t.queries()).toHaveLength(1);

    t.emit("sourceAdded", { source: { id: "source-2", displayName: "Phone", rootPath: "/media/phone", isEnabled: true } });
    t.emit("refreshCompleted");
    await gathered();
    expect(t.queries()).toHaveLength(1);

    t.emit("resyncRequired", { reason: "gap" });
    await settle();
    expect(t.queries()).toHaveLength(2);
    expect(t.queries()[1]).toMatchObject({ offset: 0, limit: 200 });
    t.showTab();
    expect(t.library.summary.peek()).toBe("3 / 3 shown");
  });

  it("a resync replaces an event reload whose query stalled, so a reconnect recovers", async () => {
    const t = setup();
    t.emit("serverReady");
    await settle();
    expect(t.queries()).toHaveLength(1);

    // The event reload's query never answers, as when a phone wakes with the request still open.
    t.replies.set("/api/library/query", () => {
      t.replies.delete("/api/library/query");
      return new Promise<Response>(() => {});
    });
    t.emit("sourceStateChanged", { sourceId: "source-1", isEnabled: false });
    await gathered();
    expect(t.queries()).toHaveLength(2);

    t.fakeLibrary.items = libraryItems(4);
    t.emit("resyncRequired", { reason: "gap" });
    await settle();
    expect(t.queries()).toHaveLength(3);
    t.showTab();
    expect(t.library.summary.peek()).toBe("4 / 4 shown");
  });

  it("a preset pick and a resync start over or reload, and favorite and playback events update the window", async () => {
    const t = setup();
    t.emit("serverReady");
    await settle();

    t.fakeLibrary.items = libraryItems(3, { isFavorite: true });
    t.store.presets.value = [{ id: "fav", kind: "filter", name: "Favorites", filterState: { favoritesMode: "only" } }];
    t.store.pickHeaderPreset("fav");
    await settle();
    expect(t.queries().at(-1)).toMatchObject({ filterState: { favoritesMode: "only" }, offset: 0, limit: 200 });
    const sent = t.queries().length;

    t.emit("itemStateChanged", { itemId: "item-1", isFavorite: false, isBlacklisted: false, previousIsFavorite: true, previousIsBlacklisted: false });
    await settle();
    expect(t.queries()).toHaveLength(sent + 1);

    t.emit("playbackRecorded", { itemId: "item-2", playCount: 3 });
    await settle();
    expect(t.queries()).toHaveLength(sent + 1);

    t.emit("resyncRequired", { reason: "gap" });
    await gathered();
    expect(t.queries()).toHaveLength(sent + 2);
    expect(t.queries().at(-1)).toMatchObject({ offset: 0, limit: 3 });
  });

  it("starts over, loading the sources for the Filters line, when the applied preset follows another device's new filter", async () => {
    const t = setup();
    t.emit("serverReady");
    await settle();
    t.store.presets.value = [{ id: "fav", kind: "filter", name: "Favorites", filterState: { favoritesMode: "only" } }];
    t.store.pickHeaderPreset("fav");
    await settle();
    const sent = t.queries().length;
    const phone = { id: "src-phone", displayName: "Phone backup", rootPath: "/media/phone", isEnabled: true };
    t.replies.set("/api/sources", () => json([phone]));

    const before = t.store.presets.peek()[0]!;
    t.store.presetsReloaded([{ ...before, filterState: { favoritesMode: "only", includedSourceIds: ["src-phone"] } }], before);
    await settle();
    expect(t.queries()).toHaveLength(sent + 1);
    expect(t.queries().at(-1)).toMatchObject({ filterState: { favoritesMode: "only", includedSourceIds: ["src-phone"] }, offset: 0 });
    expect(t.requests("/api/sources")).toHaveLength(1);
    expect(t.store.sources.peek()).toEqual([phone]);
  });

  it("detaching the tab's view while it is open counts as closed, and opening without it does nothing", async () => {
    const t = setup();
    t.library.open();
    t.library.detach();

    expect(t.library.session.snapshot().overlayVisible).toBe(false);
    t.library.open();
    expect(t.library.session.snapshot().overlayVisible).toBe(false);
  });
});

describe("kept sources", () => {
  const PHONE = testSource({ id: "src-phone", displayName: "Phone backup", rootPath: "/media/phone" });
  const CAMERA = testSource({ id: "src-camera", displayName: "Camera", rootPath: "/media/camera" });
  const PHONE_NOTICE =
    "Library refresh found no media files in Phone backup (/media/phone), so it kept the library's 2 items from there. If the folder is on a drive or share, check that it's connected.";
  const LOG_TEXT = "Library refresh kept the items of sources whose folder listed no media files";

  it("names the folder from the source list already loaded, without loading it again, and its log line names none", async () => {
    const t = setup();
    t.store.sources.value = [PHONE, CAMERA];

    t.emit("refreshKeptSources", [{ sourceId: "src-phone", itemCount: 2 }]);
    await settle();

    expect(t.notices).toEqual([PHONE_NOTICE]);
    expect(t.noticeLogs).toEqual([LOG_TEXT]);
    expect(t.requests("/api/sources")).toHaveLength(0);
  });

  it("loads the source list when it hasn't loaded, and names several folders in one notice", async () => {
    const t = setup();
    t.replies.set("/api/sources", () => json([PHONE, CAMERA]));

    t.emit("refreshKeptSources", [
      { sourceId: "src-phone", itemCount: 2 },
      { sourceId: "src-camera", itemCount: 3 }
    ]);
    await settle();

    expect(t.requests("/api/sources")).toHaveLength(1);
    expect(t.store.sources.peek()).toEqual([PHONE, CAMERA]);
    expect(t.notices).toEqual([
      "Library refresh found no media files in Phone backup (/media/phone) and Camera (/media/camera), so it kept the library's 5 items from them. If the folders are on a drive or share, check that it's connected."
    ]);
  });

  it("loads the source list again when it lacks a kept source, and leaves out one it still lacks", async () => {
    const t = setup();
    t.store.sources.value = [CAMERA];
    t.replies.set("/api/sources", () => json([PHONE, CAMERA]));

    t.emit("refreshKeptSources", [
      { sourceId: "src-phone", itemCount: 2 },
      { sourceId: "src-hidden", itemCount: 9 }
    ]);
    await settle();
    expect(t.requests("/api/sources")).toHaveLength(1);
    expect(t.notices).toEqual([PHONE_NOTICE]);

    // A source this session can't see stays left out, without loading the list for it again.
    t.emit("refreshKeptSources", [{ sourceId: "src-hidden", itemCount: 9 }]);
    await settle();
    expect(t.requests("/api/sources")).toHaveLength(1);
    expect(t.notices).toHaveLength(1);
  });

  it("names each folder once for the page's life, so a later run naming it again shows nothing", async () => {
    const t = setup();
    t.store.sources.value = [PHONE, CAMERA];

    t.emit("refreshKeptSources", [{ sourceId: "src-phone", itemCount: 2 }]);
    t.emit("refreshKeptSources", [{ sourceId: "src-phone", itemCount: 2 }]);
    await settle();
    expect(t.notices).toEqual([PHONE_NOTICE]);

    t.emit("refreshKeptSources", [
      { sourceId: "src-phone", itemCount: 2 },
      { sourceId: "src-camera", itemCount: 1 }
    ]);
    await settle();
    expect(t.notices).toEqual([
      PHONE_NOTICE,
      "Library refresh found no media files in Camera (/media/camera), so it kept the library's 1 item from there. If the folder is on a drive or share, check that it's connected."
    ]);
  });

  it("shows nothing when the source list can't load, and tries again on the next event", async () => {
    const t = setup();
    let answer = () => json({}, 500);
    t.replies.set("/api/sources", () => answer());

    t.emit("refreshKeptSources", [{ sourceId: "src-phone", itemCount: 2 }]);
    await settle();
    expect(t.notices).toEqual([]);
    expect(t.relayed).toContain("library=kept-sources-list-failed");

    answer = () => json([PHONE]);
    t.emit("refreshKeptSources", [{ sourceId: "src-phone", itemCount: 2 }]);
    await settle();
    expect(t.notices).toEqual([PHONE_NOTICE]);
  });

  it("logs only the request's line when the source list needs pairing, for the notice and the Filters line", async () => {
    const t = setup();
    t.replies.set("/api/sources", () => json({}, 401));

    t.emit("refreshKeptSources", [{ sourceId: "src-phone", itemCount: 2 }]);
    await settle();
    expect(t.store.pairingRequired.peek()).toBe(true);
    expect(t.notices).toEqual([]);
    expect(t.relayed).not.toContain("library=kept-sources-list-failed");

    // The Filters line loads the list for a source filter once the server is ready.
    t.store.appliedFilter.value = { ...createDefaultFilterState(), includedSourceIds: ["src-phone"] };
    t.emit("serverReady");
    await settle();
    expect(t.requests("/api/sources")).toHaveLength(2);
    expect(t.relayed).not.toContain("library=filter-summary-sources-failed");
    expect(t.relayed).toContain("status=Unauthorized. Pair first. (GET /api/sources) hasCurrent=false attempt=0");
  });
});

describe("selection", () => {
  /** A library whose first page has loaded and whose tab shows, with its grid. */
  async function shown(count = 3) {
    const t = setup();
    t.fakeLibrary.items = libraryItems(count);
    t.emit("serverReady");
    await settle();
    t.showTab();
    const grid = t.mountGrid();
    return { ...t, grid };
  }

  it("a click plays a tile, and one on its check icon or with Shift, Ctrl, or Cmd held selects it instead", async () => {
    const t = await shown();
    t.replies.set("/api/playback/sessions", () => sessionAnswer(PLAYED));

    for (const click of [{ onCheck: true }, { shiftKey: true }, { ctrlKey: true }, { metaKey: true }]) {
      t.library.clickTile("item-2", { ...PLAIN, ...click });
      expect([t.library.selection.active.peek(), t.library.selection.ids()]).toEqual([true, ["item-2"]]);
      t.library.selection.clear();
    }
    expect(t.sessionStarts("item-2")).toHaveLength(0);

    t.library.clickTile("item-1", PLAIN);
    await settle();
    expect(t.sessionStarts("item-1")).toHaveLength(1);
    expect(t.library.selection.active.peek()).toBe(false);
  });

  it("while selecting, a click or a Ctrl or Cmd+click adds or removes a tile without playing it", async () => {
    const t = await shown();
    t.library.clickTile("item-1", { ...PLAIN, onCheck: true });

    t.library.clickTile("item-2", PLAIN);
    t.library.clickTile("item-3", { ...PLAIN, ctrlKey: true });
    expect(t.library.selection.ids()).toEqual(["item-1", "item-2", "item-3"]);
    t.library.clickTile("item-2", { ...PLAIN, metaKey: true });
    expect(t.library.selection.ids()).toEqual(["item-1", "item-3"]);
    await settle();
    expect(t.sessionStarts("item-2")).toHaveLength(0);
  });

  it("Shift+click adds the range from the last tile chosen in the loaded order", async () => {
    const t = await shown(6);
    t.library.clickTile("item-5", { ...PLAIN, onCheck: true });
    t.library.clickTile("item-2", { ...PLAIN, shiftKey: true });
    expect(t.library.selection.ids().sort()).toEqual(["item-2", "item-3", "item-4", "item-5"]);
  });

  it("marks the selected tiles on the grid, and on a grid created again", async () => {
    const t = await shown();
    t.library.clickTile("item-2", { ...PLAIN, onCheck: true });
    expect(["item-1", "item-2"].map(t.grid.isSelected)).toEqual([false, true]);

    t.library.selection.clear();
    expect(t.grid.isSelected("item-2")).toBe(false);
    t.library.clickTile("item-3", { ...PLAIN, onCheck: true });
    const again = t.mountGrid();
    expect(["item-2", "item-3"].map(again.isSelected)).toEqual([false, true]);
  });

  it("Select all sends the search and filter the window shows, not text still being typed, and picks every id answered", async () => {
    const t = await shown();
    t.replies.set("/api/library/query-ids", () => json({ ids: ["item-1", "item-2", "item-3", "item-400"] }));
    t.store.appliedFilter.value = { ...createDefaultFilterState(), favoritesMode: "only" };
    t.library.setSearch("clip");
    await t.library.commitQuery();
    t.library.clickTile("item-1", { ...PLAIN, onCheck: true });

    t.library.setSearch("clip 4");
    await t.library.selectAll();

    expect(t.requests("/api/library/query-ids").map((request) => request.body)).toEqual([
      expect.objectContaining({ search: "clip", filterState: expect.objectContaining({ favoritesMode: "only" }) })
    ]);
    expect(Object.keys(t.requests("/api/library/query-ids")[0]!.body).sort()).toEqual(["filterState", "profileId", "search"]);
    expect(t.library.selection.count.peek()).toBe(4);
    expect(t.library.selection.has("item-400")).toBe(true);
  });

  it("Select all is disabled while as many items are selected as match", async () => {
    const t = await shown();
    t.library.clickTile("item-1", { ...PLAIN, onCheck: true });
    t.library.clickTile("item-2", PLAIN);
    expect(t.library.allSelected.peek()).toBe(false);
    t.library.clickTile("item-3", PLAIN);
    expect(t.library.allSelected.peek()).toBe(true);
    t.library.clickTile("item-3", PLAIN);
    expect(t.library.allSelected.peek()).toBe(false);
  });

  it("a press of Select all while one is under way sends nothing, and clearing selection drops its answer, even for a new selection", async () => {
    const t = await shown();
    let answer: () => void = () => {};
    t.replies.set(
      "/api/library/query-ids",
      () => new Promise<Response>((resolve) => (answer = () => resolve(json({ ids: ["item-1", "item-2", "item-3"] }))))
    );
    t.library.clickTile("item-1", { ...PLAIN, onCheck: true });

    const first = t.library.selectAll();
    await t.library.selectAll();
    expect(t.requests("/api/library/query-ids")).toHaveLength(1);
    t.library.selection.clear();
    t.library.clickTile("item-2", { ...PLAIN, onCheck: true });
    answer();
    await first;

    expect(t.library.selection.ids()).toEqual(["item-2"]);
    expect(t.notices).toEqual([]);
  });

  it("a Select all that fails says so in the notice, with the server's reason, and logs its status", async () => {
    const t = await shown();
    t.replies.set("/api/library/query-ids", () => json({ error: "The library is busy." }, 503));
    t.library.clickTile("item-1", { ...PLAIN, onCheck: true });

    await t.library.selectAll();

    expect(t.notices).toEqual(["Select all failed: The library is busy."]);
    expect(t.noticeLogs).toEqual(["Select all failed (HTTP 503)."]);
    expect(t.library.selection.ids()).toEqual(["item-1"]);
  });

  it("a new search or filter ends selection, and a new sort or the same query keeps it", async () => {
    const t = await shown();
    t.library.clickTile("item-1", { ...PLAIN, onCheck: true });

    t.library.setSortMode("PlayCount");
    t.library.toggleSortDirection();
    await t.library.commitQuery();
    await settle();
    expect(t.library.selection.active.peek()).toBe(true);

    t.store.appliedFilter.value = { ...createDefaultFilterState(), onlyUnrated: true };
    await t.library.commitQuery();
    expect(t.library.selection.active.peek()).toBe(false);

    t.library.clickTile("item-1", { ...PLAIN, onCheck: true });
    t.library.setSearch("clip");
    await t.library.commitQuery();
    expect(t.library.selection.active.peek()).toBe(false);
  });

  it("removed items leave the selection, which ends when none are left", async () => {
    const t = await shown();
    t.library.clickTile("item-1", { ...PLAIN, onCheck: true });
    t.library.clickTile("item-2", PLAIN);

    t.emit("itemsRemoved", { itemIds: ["item-1", "item-3"] });
    expect(t.library.selection.ids()).toEqual(["item-2"]);
    t.emit("itemsRemoved", { itemIds: ["item-2"] });
    expect(t.library.selection.active.peek()).toBe(false);
  });

  it("after a reload, selected items that no longer match leave the selection, loaded or not, from the window's search and filter", async () => {
    const t = await shown(300);
    t.store.appliedFilter.value = { ...createDefaultFilterState(), favoritesMode: "only" };
    t.library.setSearch("clip");
    await t.library.commitQuery();
    t.library.clickTile("item-1", { ...PLAIN, onCheck: true });
    await t.library.selectAll();
    expect([t.library.selection.count.peek(), t.library.allSelected.peek()]).toEqual([300, true]);

    // The server no longer matches a loaded item and one past the loaded page.
    t.fakeLibrary.items = t.fakeLibrary.items.filter((item) => item.id !== "item-1" && item.id !== "item-250");
    t.emit("refreshCompleted");
    await gathered();

    const check = t.requests("/api/library/query-ids").at(-1)!.body;
    expect(Object.keys(check).sort()).toEqual(["filterState", "itemIds", "profileId", "search"]);
    expect(check).toEqual(expect.objectContaining({ search: "clip", filterState: expect.objectContaining({ favoritesMode: "only" }) }));
    expect(check.itemIds).toHaveLength(300);
    expect(["item-1", "item-250", "item-2", "item-251"].map((id) => t.library.selection.has(id))).toEqual([false, false, true, true]);
    expect([t.library.selection.count.peek(), t.library.matchCount.peek(), t.library.allSelected.peek()]).toEqual([298, 298, true]);
  });

  it("items selected while a check's answer is on its way stay, and a later check replaces one under way", async () => {
    const t = await shown();
    const answers: Array<(ids: string[]) => void> = [];
    t.replies.set(
      "/api/library/query-ids",
      () => new Promise<Response>((resolve) => answers.push((ids) => resolve(json({ ids }))))
    );
    t.library.clickTile("item-1", { ...PLAIN, onCheck: true });
    t.emit("refreshCompleted");
    await gathered();
    t.library.clickTile("item-2", PLAIN);
    t.emit("refreshCompleted");
    await gathered();
    expect(t.requests("/api/library/query-ids").map((request) => request.body.itemIds)).toEqual([["item-1"], ["item-1", "item-2"]]);

    // The first check's answer comes after the second was sent, so it is dropped.
    answers[0]!([]);
    await settle();
    expect(t.library.selection.ids()).toEqual(["item-1", "item-2"]);

    t.library.clickTile("item-3", PLAIN);
    answers[1]!(["item-2"]);
    await settle();
    expect(t.library.selection.ids()).toEqual(["item-2", "item-3"]);
  });

  it("ending selection drops a check's answer, even for a new selection", async () => {
    const t = await shown();
    let answer: () => void = () => {};
    t.replies.set("/api/library/query-ids", () => new Promise<Response>((resolve) => (answer = () => resolve(json({ ids: [] })))));
    t.library.clickTile("item-1", { ...PLAIN, onCheck: true });
    t.emit("refreshCompleted");
    await gathered();
    expect(t.requests("/api/library/query-ids")).toHaveLength(1);

    t.library.selection.clear();
    t.library.clickTile("item-1", { ...PLAIN, onCheck: true });
    answer();
    await settle();
    expect(t.library.selection.ids()).toEqual(["item-1"]);
  });

  it("checks nothing after a reload while nothing is selected", async () => {
    const t = await shown();
    t.emit("refreshCompleted");
    await gathered();
    expect(t.queries()).toHaveLength(2);
    expect(t.requests("/api/library/query-ids")).toHaveLength(0);
  });

  it("a check that fails keeps the selection, shows nothing, and logs its status", async () => {
    const t = await shown();
    t.replies.set("/api/library/query-ids", () => json({ error: "The library is busy." }, 503));
    t.library.clickTile("item-1", { ...PLAIN, onCheck: true });

    t.emit("refreshCompleted");
    await gathered();

    expect(t.library.selection.ids()).toEqual(["item-1"]);
    expect([t.notices, t.notified]).toEqual([[], []]);
    expect(t.relayed).toContain("library=selection-check-failed status=503");
  });

  it("hiding the tab closes the Selection actions menu and keeps the selection", async () => {
    const t = await shown();
    t.library.clickTile("item-1", { ...PLAIN, onCheck: true });
    await t.library.toggleSelectionMenu();
    expect(t.library.selection.menuOpen.peek()).toBe(true);

    t.hideTab();
    expect([t.library.selection.menuOpen.peek(), t.library.selection.ids()]).toEqual([false, ["item-1"]]);
  });
});

describe("menus", () => {
  const POINT = { x: 40, y: 50 };

  /** The source every test item is in, holding any files, as the source list gives it. */
  const SOURCE_1 = { id: "source-1", rootPath: "/media", displayName: "Media", isEnabled: true, mediaTypes: "all" as const, contents: "any" as const };

  /** A library whose first page has loaded and whose tab shows, with its grid, and its source list loaded. */
  async function shown(items: Array<Record<string, unknown>> = libraryItems(3)) {
    const t = setup();
    t.store.sources.value = [SOURCE_1];
    t.fakeLibrary.items = items;
    t.emit("serverReady");
    await settle();
    t.showTab();
    const grid = t.mountGrid();
    t.replies.set("/api/bulk/item-state", () => json({ count: 1 }));
    return { ...t, grid };
  }

  type Shown = Awaited<ReturnType<typeof shown>>;

  /** The items of the open context menu, each with a disabled one's reason, or null while none shows. */
  function tileMenuItems(t: Shown): string[] | null {
    const view = t.contextMenu.view.peek();
    return view ? view.groups.flat().map((item) => (item.disabledReason ? `${item.label} (${item.disabledReason})` : item.label)) : null;
  }

  function selectionMenuItems(t: Shown): string[] {
    return t.library.selectionMenuGroups.peek().flat().map((item) => (item.disabledReason ? `${item.label} (${item.disabledReason})` : item.label));
  }

  /**
   * Picks `label` in the open context menu, as a click does: the menu closes, then the action runs. These tests run
   * without a page, and the actions they pick don't use the item's button, so a stand-in takes its place.
   */
  async function pick(t: Shown, label: string): Promise<void> {
    const item = t.contextMenu.view.peek()!.groups.flat().find((candidate) => candidate.label === label)!;
    t.contextMenu.close();
    item.onPick({} as HTMLElement);
    await settle();
  }

  const flagBody = (itemIds: string[], flag: string, value: boolean) => ({ itemIds, flag, value, clientId: "client-1" });

  it("with nothing selected acts on the tile alone, rings it, and reads what applies from its loaded tile", async () => {
    const t = await shown([...libraryItems(2), { ...libraryItems(3)[2]!, isFavorite: true, playCount: 4 }]);

    await t.library.openTileMenu("item-3", POINT);
    expect(t.contextMenu.view.peek()!.point).toEqual(POINT);
    expect(tileMenuItems(t)).toEqual([
      "Select",
      "Play next",
      "Add to queue",
      "Remove from favorites",
      "Add to blacklist",
      "Rate…",
      "Edit tags…",
      "Edit metadata…",
      "Show info",
      "Clear playback stats…",
      disabledLabel(CLEAR_RESUME_POINTS),
      "Copy title",
      "Copy name",
      "Copy path",
      "Delete file…"
    ]);
    expect(t.grid.ringed.at(-1)).toBe("item-3");
    expect(t.requests("/api/library/item-summary")).toEqual([]);

    await pick(t, "Remove from favorites");
    expect(t.requests("/api/bulk/item-state").map((request) => request.body)).toEqual([flagBody(["item-3"], "favorite", false)]);
    expect(t.grid.ringed.at(-1)).toBeNull();

    // A tile never played has no stats to clear.
    await t.library.openTileMenu("item-1", POINT);
    expect(tileMenuItems(t)).toEqual([
      "Select",
      "Play next",
      "Add to queue",
      "Add to favorites",
      "Add to blacklist",
      "Rate…",
      "Edit tags…",
      "Edit metadata…",
      "Show info",
      disabledLabel(CLEAR_PLAYBACK_STATS),
      disabledLabel(CLEAR_RESUME_POINTS),
      "Copy title",
      "Copy name",
      "Copy path",
      "Delete file…"
    ]);
  });

  it("Select on a tile alone picks it, starting selection or adding to it, and a menu on a selected tile has none", async () => {
    const t = await shown();
    await t.library.openTileMenu("item-2", POINT);
    await pick(t, "Select");
    expect([t.library.selection.active.peek(), t.library.selection.ids()]).toEqual([true, ["item-2"]]);

    await t.library.openTileMenu("item-3", POINT);
    await pick(t, "Select");
    expect(t.library.selection.ids()).toEqual(["item-2", "item-3"]);
    // Shift+click adds the range from the tile Select picked.
    t.library.clickTile("item-1", { ...PLAIN, shiftKey: true });
    expect(t.library.selection.ids().sort()).toEqual(["item-1", "item-2", "item-3"]);

    await t.library.openTileMenu("item-3", POINT);
    expect(tileMenuItems(t)).not.toContain("Select");
  });

  it("on a selected tile acts on the selection, without a ring, and on a tile outside it acts on that tile alone, leaving the selection", async () => {
    const t = await shown();
    t.library.clickTile("item-1", { ...PLAIN, onCheck: true });
    void t.library.clickTile("item-2", PLAIN);

    await t.library.openTileMenu("item-2", POINT);
    expect(tileMenuItems(t)!.at(-1)).toBe("Delete files…");
    expect(t.grid.ringed.at(-1)).toBeNull();
    await pick(t, "Add to blacklist");

    await t.library.openTileMenu("item-3", POINT);
    expect(tileMenuItems(t)!.at(-1)).toBe("Delete file…");
    expect(t.grid.ringed.at(-1)).toBe("item-3");
    await pick(t, "Add to blacklist");

    expect(t.requests("/api/bulk/item-state").map((request) => request.body)).toEqual([
      flagBody(["item-1", "item-2"], "blacklist", true),
      flagBody(["item-3"], "blacklist", true)
    ]);
    expect(t.library.selection.ids()).toEqual(["item-1", "item-2"]);
  });

  it("Edit tags… points the tag editor at the selection or the tile alone, and shows the Tags tab unless it was cancelled", async () => {
    const t = await shown();
    await t.library.openTileMenu("item-3", POINT);
    await pick(t, "Edit tags…");
    expect(t.editTags.mock.calls.map(([target]) => target)).toEqual([{ kind: "item", itemId: "item-3" }]);
    expect(t.panel.showTab.mock.calls).toEqual([["tags"]]);

    t.library.clickTile("item-1", { ...PLAIN, onCheck: true });
    await t.library.openTileMenu("item-1", POINT);
    t.editTags.mockResolvedValueOnce(false);
    await pick(t, "Edit tags…");
    expect(t.editTags.mock.calls.at(-1)?.[0]).toEqual({ kind: "selection" });
    // Cancel on "Discard changes?" leaves the Library tab showing.
    expect(t.panel.showTab.mock.calls).toEqual([["tags"]]);
  });

  it("Show info shows the Info tab on what a menu acts on, the tile alone or the selection, wherever Edit metadata… is offered", async () => {
    const t = await shown();
    await t.library.openTileMenu("item-3", POINT);
    await pick(t, "Show info");

    t.library.clickTile("item-1", { ...PLAIN, onCheck: true });
    void t.library.clickTile("item-2", PLAIN);
    await t.library.toggleSelectionMenu();
    expect(selectionMenuItems(t)).toEqual(expect.arrayContaining(["Edit metadata…", "Show info"]));
    t.library.selectionMenuGroups.peek().flat().find((item) => item.label === "Show info")!.onPick({} as HTMLElement);
    await settle();
    await t.library.openTileMenu("item-2", POINT);
    expect(tileMenuItems(t)).toEqual(expect.arrayContaining(["Edit metadata…", "Show info"]));
    await pick(t, "Show info");

    const shownTargets = t.showInfo.mock.calls.map(([target]) => (target.kind === "item" ? target.item.id : target.kind));
    expect(shownTargets).toEqual(["item-3", "selection", "selection"]);
    expect(t.panel.showTab.mock.calls).toEqual([["info"], ["info"], ["info"]]);
  });

  it("disables Play next and Add to queue for more files than the queue has room for, saying how many fit, and reads none of a selection's items", async () => {
    const t = await shown();
    const queueing = (reason: string | null) => QUEUE_ACTIONS.map((action) => (reason ? `${action.label} (${reason})` : action.label));
    t.store.addToQueue(fullQueue(STARTING_QUEUE_LIMIT - 1), "end");

    await t.library.openTileMenu("item-3", POINT);
    expect(tileMenuItems(t)!.slice(1, 3)).toEqual(queueing(null));
    t.contextMenu.close();
    t.library.clickTile("item-1", { ...PLAIN, onCheck: true });
    t.library.clickTile("item-2", { ...PLAIN, onCheck: true });
    await t.library.toggleSelectionMenu();
    expect(selectionMenuItems(t).slice(0, 2)).toEqual(queueing(roomReason(2, 1)));

    t.store.addToQueue(fullQueue(1), "end");
    await t.library.toggleSelectionMenu();
    await t.library.toggleSelectionMenu();
    expect(selectionMenuItems(t).slice(0, 2)).toEqual(queueing(QUEUE_FULL));
    await t.library.openTileMenu("item-3", POINT);
    expect(tileMenuItems(t)!.slice(1, 3)).toEqual(queueing(QUEUE_FULL));
    expect(t.requests("/api/library/items")).toEqual([]);
  });

  it("queues none of a selection's files once the queue has filled while they were read, opening the Queue is full dialog", async () => {
    const t = await shown();
    let answer!: () => void;
    t.replies.set("/api/library/items", () => new Promise<Response>((resolve) => (answer = () => resolve(json({ items: libraryItems(2) })))));
    t.library.clickTile("item-1", { ...PLAIN, onCheck: true });
    t.library.clickTile("item-2", { ...PLAIN, onCheck: true });
    await t.library.toggleSelectionMenu();
    t.library.selectionMenuGroups.peek().flat().find((item) => item.label === "Add to queue")!.onPick({} as HTMLElement);
    await settle();

    t.store.addToQueue(fullQueue(STARTING_QUEUE_LIMIT - 1), "end");
    answer();
    await settle();

    expect([t.store.queue.value.length, t.queueFull.shown.value]).toEqual([STARTING_QUEUE_LIMIT - 1, true]);
  });

  it("shows one menu at a time: a tile's menu closes the Selection actions menu, and that menu closes a tile's", async () => {
    const t = await shown();
    t.library.clickTile("item-1", { ...PLAIN, onCheck: true });
    await t.library.toggleSelectionMenu();
    expect(t.library.selection.menuOpen.peek()).toBe(true);

    await t.library.openTileMenu("item-2", POINT);
    expect([t.library.selection.menuOpen.peek(), t.contextMenu.isOpen.peek(), t.grid.ringed.at(-1)]).toEqual([false, true, "item-2"]);

    await t.library.toggleSelectionMenu();
    expect([t.library.selection.menuOpen.peek(), t.contextMenu.isOpen.peek(), t.grid.ringed.at(-1)]).toEqual([true, false, null]);
  });

  it("a tile's menu closes when its tile leaves the loaded window or a message replaces the grid, but not when another leaves", async () => {
    const t = await shown();
    await t.library.openTileMenu("item-2", POINT);
    t.fakeLibrary.items = libraryItems(2);
    t.emit("itemsRemoved", { itemIds: ["item-3"] });
    await gathered();
    expect(t.contextMenu.isOpen.peek()).toBe(true);

    t.fakeLibrary.items = libraryItems(1);
    t.emit("itemsRemoved", { itemIds: ["item-2"] });
    await gathered();
    expect([t.contextMenu.isOpen.peek(), t.grid.ringed.at(-1)]).toEqual([false, null]);

    await t.library.openTileMenu("item-1", POINT);
    t.store.libraryState.value = "damaged";
    expect(t.library.body.peek().kind).toBe("message");
    expect(t.contextMenu.isOpen.peek()).toBe(false);
  });

  it("a tile's menu closes when the tab hides and when a selection it acts on ends, while one on a tile alone stays", async () => {
    const t = await shown();
    await t.library.openTileMenu("item-1", POINT);
    t.hideTab();
    expect(t.contextMenu.isOpen.peek()).toBe(false);
    t.showTab();

    t.library.clickTile("item-1", { ...PLAIN, onCheck: true });
    await t.library.openTileMenu("item-1", POINT);
    t.library.selection.clear();
    expect(t.contextMenu.isOpen.peek()).toBe(false);

    t.library.clickTile("item-1", { ...PLAIN, onCheck: true });
    await t.library.openTileMenu("item-2", POINT);
    t.library.selection.clear();
    expect(t.contextMenu.isOpen.peek()).toBe(true);
  });

  /** A library of 250 items, 200 of them loaded, all selected with Select all. */
  async function selectedPastLoaded() {
    const t = await shown(libraryItems(250));
    t.library.clickTile("item-1", { ...PLAIN, onCheck: true });
    await t.library.selectAll();
    await settle();
    expect(t.library.selection.count.peek()).toBe(250);
    return t;
  }

  /** Holds the summary read's replies until `answer` is called with a summary, or with a status to fail. */
  function holdSummary(t: Shown) {
    const waiting: Array<(response: Response) => void> = [];
    t.replies.set("/api/library/item-summary", () => new Promise<Response>((resolve) => waiting.push(resolve)));
    return {
      answer(body: unknown, status = 200) {
        for (const resolve of waiting.splice(0)) {
          resolve(json(body, status));
        }
      }
    };
  }

  const ALL_FAVORITES = { count: 250, favoriteCount: 250, blacklistedCount: 0, playedCount: 0, resumeCount: 0, inMovieSourceCount: 0 };

  it("asks the server once what a selection past the loaded tiles is, and opens only with its answer", async () => {
    const t = await selectedPastLoaded();
    const summary = holdSummary(t);

    const opening = t.library.toggleSelectionMenu();
    await settle();
    expect(t.library.selection.menuOpen.peek()).toBe(false);
    expect(t.requests("/api/library/item-summary").map((request) => request.body)).toEqual([{ itemIds: t.library.selection.ids() }]);

    summary.answer(ALL_FAVORITES);
    await opening;
    expect(t.library.selection.menuOpen.peek()).toBe(true);
    expect(selectionMenuItems(t)).toEqual([
      "Play next",
      "Add to queue",
      "Remove from favorites",
      "Add to blacklist",
      "Rate…",
      "Edit tags…",
      "Edit metadata…",
      "Show info",
      disabledLabel(CLEAR_PLAYBACK_STATS),
      disabledLabel(CLEAR_RESUME_POINTS),
      "Delete files…"
    ]);
    expect(t.requests("/api/library/item-summary")).toHaveLength(1);
  });

  it("drops a read under way when Selection actions is pressed again, the selection changes, or the tab hides", async () => {
    const t = await selectedPastLoaded();
    const summary = holdSummary(t);
    const drops = [
      () => void t.library.toggleSelectionMenu(),
      () => void t.library.clickTile("item-2", PLAIN),
      () => t.hideTab()
    ];
    for (const drop of drops) {
      t.showTab();
      const opening = t.library.toggleSelectionMenu();
      await settle();
      drop();
      summary.answer(ALL_FAVORITES);
      await opening;
      expect(t.library.selection.menuOpen.peek()).toBe(false);
    }
  });

  it("opens Selection actions pressed while a tile's menu is still reading, dropping the tile's read", async () => {
    const t = await selectedPastLoaded();
    const summary = holdSummary(t);

    const tileOpening = t.library.openTileMenu("item-1", POINT);
    await settle();
    const opening = t.library.toggleSelectionMenu();
    await settle();
    summary.answer(ALL_FAVORITES);
    await Promise.all([tileOpening, opening]);
    expect([t.library.selection.menuOpen.peek(), t.contextMenu.isOpen.peek()]).toEqual([true, false]);
    expect(t.requests("/api/library/item-summary")).toHaveLength(2);
  });

  describe("Play next and Add to queue", () => {
    /** The queue's item ids, each with its thumbnail's version and whether a library read said it has one. */
    const queued = (t: Shown) => t.store.queue.peek().map((entry) => [entry.item.itemId, entry.thumbnailVersion, entry.hasThumbnail]);

    /** Plays the first of `itemIds` with the rest queued after it, as the queue holds them. */
    function playing(t: Shown, ...itemIds: string[]) {
      t.store.restoreQueue(
        itemIds.map((itemId) => ({ item: playbackItemOf({ ...PLAYED, itemId }), thumbnailVersion: null })),
        0,
        0
      );
      t.store.playEntry(t.store.queue.peek()[0]!.key);
      return t.store.current.peek();
    }

    function pickInSelectionMenu(t: Shown, label: string): void {
      const item = t.library.selectionMenuGroups.peek().flat().find((candidate) => candidate.label === label)!;
      t.library.selection.closeMenu();
      item.onPick({} as HTMLElement);
    }

    const done = (place: "next" | "end", count: number) => ({
      kind: "actions",
      text: QUEUE_ACTIONS.find((action) => action.place === place)!.done(countText(count, "file")),
      key: ITEMS_POPUP_KEY
    });

    it("put a tile's item from its loaded tile right after the playing entry, or at the queue's end, playing nothing", async () => {
      const t = await shown(libraryItems(3, { hasThumbnail: true, thumbnailVersion: "v7" }));
      const current = playing(t, "item-9", "item-8");

      await t.library.openTileMenu("item-2", POINT);
      await pick(t, "Play next");
      await t.library.openTileMenu("item-3", POINT);
      await pick(t, "Add to queue");

      expect(queued(t)).toEqual([
        ["item-9", null, undefined],
        ["item-2", "v7", true],
        ["item-8", null, undefined],
        ["item-3", "v7", true]
      ]);
      expect(t.store.queue.peek()[1]!.item).toMatchObject({ id: "/media/item-2.mp4", fileName: "clip 2.mp4", mediaType: "video" });
      expect([t.store.current.peek(), t.store.queueIndex.peek(), t.player.playCurrent.mock.calls]).toEqual([current, 0, []]);
      expect(t.requests("/api/library/items")).toEqual([]);
      expect(t.notified).toEqual([done("next", 1), done("end", 1)]);
    });

    it("ask before a tile's file already in the queue joins, offering Add anyway beside Cancel, which queues nothing", async () => {
      const t = await shown(libraryItems(3));
      playing(t, "item-9", "item-2");
      t.choosing.answer = null;

      await t.library.openTileMenu("item-2", POINT);
      await pick(t, "Play next");
      await settle();
      expect(t.choosing.asked).toEqual([{ message: duplicatesQuestion(1, 1), choices: [ADD_ANYWAY] }]);
      expect([queued(t).map(([itemId]) => itemId), t.notified]).toEqual([["item-9", "item-2"], []]);
      expect(t.relayed).toContain("queue=duplicates count=1 files=1 answer=cancel");

      t.choosing.answer = ADD_ANYWAY;
      await t.library.openTileMenu("item-2", POINT);
      await pick(t, "Play next");
      await settle();
      expect([queued(t).map(([itemId]) => itemId), t.notified]).toEqual([["item-9", "item-2", "item-2"], [done("next", 1)]]);
    });

    it("put a selection past the loaded tiles in the Library's sort, read from the server", async () => {
      const t = await selectedPastLoaded();
      t.library.setSortMode("Duration");
      await settle();
      t.replies.set("/api/library/item-summary", () => json(ALL_FAVORITES));
      // The server answers them in that sort, leaving out an item that has left the library.
      t.replies.set("/api/library/items", () => json({ items: libraryItems(3).reverse() }));
      playing(t, "item-9", "item-8");

      for (const label of ["Play next", "Add to queue"]) {
        await t.library.toggleSelectionMenu();
        pickInSelectionMenu(t, label);
        await settle();
      }

      const read = { itemIds: t.library.selection.ids(), sortMode: "Duration", sortDescending: true };
      expect(t.requests("/api/library/items").map((request) => request.body)).toEqual([read, read]);
      // The second asks first, since the first queued its files.
      expect(t.choosing.asked).toEqual([{ message: duplicatesQuestion(3, 3), choices: [ADD_ANYWAY] }]);
      expect(queued(t).map(([itemId]) => itemId)).toEqual(["item-9", "item-3", "item-2", "item-1", "item-8", "item-3", "item-2", "item-1"]);
      expect([t.store.current.peek()?.itemId, t.store.queueIndex.peek()]).toEqual(["item-9", 0]);
      expect(t.notified.slice(-2)).toEqual([done("next", 3), done("end", 3)]);
      expect(t.library.selection.count.peek()).toBe(250);
    });

    it("show a failed read in the notice and queue nothing", async () => {
      const t = await selectedPastLoaded();
      t.replies.set("/api/library/item-summary", () => json(ALL_FAVORITES));
      t.replies.set("/api/library/items", () => json({ error: "The library is busy." }, 503));
      const before = t.notified.length;

      await t.library.toggleSelectionMenu();
      pickInSelectionMenu(t, "Add to queue");
      await settle();

      expect(t.notices).toEqual([requestFailure(QUEUE_FAILED, new HttpStatusError(503, "The library is busy.")).text]);
      expect([t.store.queue.peek(), t.notified.length]).toEqual([[], before]);
    });
  });

  describe("Fetch from TMDB", () => {
    const MOVIES = { ...SOURCE_1, id: "source-movies", contents: "movies" as const };
    const MOVIES_OFF = { ...SOURCE_1, id: "source-off", isEnabled: false, contents: "movies" as const };

    /** A clip in the source of any files, a movie in the source of movies, its id in another case, and one in a source of movies turned off. */
    async function moviesShown() {
      const t = await shown([
        ...libraryItems(1),
        ...libraryItems(1, { id: "movie", sourceId: "Source-Movies" }),
        ...libraryItems(1, { id: "off-movie", sourceId: "source-off" })
      ]);
      t.store.sources.value = [SOURCE_1, MOVIES, MOVIES_OFF];
      return t;
    }

    const offered = (t: Shown) => tileMenuItems(t)!.includes("Fetch from TMDB");

    it("shows on a tile in an enabled source of movies, and not on others", async () => {
      const t = await moviesShown();

      await t.library.openTileMenu("movie", POINT);
      expect(offered(t)).toBe(true);
      await t.library.openTileMenu("item-1", POINT);
      expect(offered(t)).toBe(false);
      await t.library.openTileMenu("off-movie", POINT);
      expect(offered(t)).toBe(false);
    });

    it("keeps what applies to one item when the source list fails, offers Fetch from TMDB, and logs it", async () => {
      const t = await moviesShown();
      t.store.sources.value = null;
      t.replies.set("/api/sources", () => json({ error: "The library is busy." }, 503));

      await t.library.openTileMenu("item-1", POINT);

      expect(tileMenuItems(t)).toEqual([
        "Select",
        "Play next",
        "Add to queue",
        "Add to favorites",
        "Add to blacklist",
        "Rate…",
        "Edit tags…",
        "Edit metadata…",
        "Show info",
        "Fetch from TMDB",
        disabledLabel(CLEAR_PLAYBACK_STATS),
        disabledLabel(CLEAR_RESUME_POINTS),
        "Copy title",
        "Copy name",
        "Copy path",
        "Delete file…"
      ]);
      expect(t.relayed).toContain("library=menu-sources-failed");
      expect(t.notices).toEqual([]);
    });

    it("loads the source list for a menu when it hasn't loaded", async () => {
      const t = await moviesShown();
      t.store.sources.value = null;
      t.replies.set("/api/sources", () => json([SOURCE_1, MOVIES]));

      await t.library.openTileMenu("movie", POINT);

      expect(offered(t)).toBe(true);
      expect(t.requests("/api/sources")).toHaveLength(1);
    });

    it("pops up that it's fetching, posts the items' ids with this client's id, and pops up how many movies it fetched in its place", async () => {
      const t = await moviesShown();
      let answer: (response: Response) => void = () => {};
      t.replies.set("/api/library/tmdb-fetch", () => new Promise<Response>((resolve) => (answer = resolve)));

      await t.library.openTileMenu("movie", POINT);
      await pick(t, "Fetch from TMDB");
      expect(t.notified.map((request) => [request.text, request.key])).toEqual([["Fetching 1 movie from TMDB…", ITEMS_POPUP_KEY]]);

      answer(json({ fetched: 1, changed: 1, failed: 0, problem: null }));
      await settle();
      expect(t.requests("/api/library/tmdb-fetch").map((request) => request.body)).toEqual([{ itemIds: ["movie"], clientId: "client-1" }]);
      expect(t.notified.map((request) => [request.text, request.key])).toEqual([
        ["Fetching 1 movie from TMDB…", ITEMS_POPUP_KEY],
        ["Fetched 1 movie from TMDB.", ITEMS_POPUP_KEY]
      ]);
      expect(t.notices).toEqual([]);
    });

    it("shows what stopped the fetch, or the movies it couldn't fetch, in the notice", async () => {
      const t = await moviesShown();
      const answers = [
        { fetched: 0, changed: 0, failed: 0, problem: "noToken" },
        { fetched: 2, changed: 1, failed: 0, problem: "unreachable" },
        { fetched: 2, changed: 1, failed: 1, problem: "rateLimited" },
        { fetched: 0, changed: 0, failed: 1, problem: null },
        { fetched: 3, changed: 0, failed: 2, problem: null }
      ];
      t.replies.set("/api/library/tmdb-fetch", () => json(answers.shift()));

      for (let fetch = 0; fetch < 5; fetch++) {
        await t.library.openTileMenu("movie", POINT);
        await pick(t, "Fetch from TMDB");
      }

      expect(t.notices).toEqual([
        "Fetch from TMDB stopped: No TMDB token. Save one in admin's TMDB card.",
        "Fetch from TMDB stopped: TMDB couldn't be reached. It fetched 2 movies first.",
        "Fetch from TMDB stopped: TMDB limited requests. It fetched 2 movies first. 1 movie couldn't be fetched.",
        "1 movie couldn't be fetched from TMDB.",
        "Fetched 3 movies from TMDB. 2 movies couldn't be fetched."
      ]);
    });

    it("words a request that fails with the server's reason", async () => {
      const t = await moviesShown();
      t.replies.set("/api/library/tmdb-fetch", () => json({ error: "The library is busy." }, 503));

      await t.library.openTileMenu("movie", POINT);
      await pick(t, "Fetch from TMDB");

      expect(t.notices).toEqual(["Fetch from TMDB failed: The library is busy."]);
    });

    it("shows on a selection past the loaded tiles by the server's count of its items in sources of movies, without the source list", async () => {
      const t = await selectedPastLoaded();
      t.store.sources.value = null;

      t.replies.set("/api/library/item-summary", () => json(ALL_FAVORITES));
      await t.library.toggleSelectionMenu();
      expect(selectionMenuItems(t)).not.toContain("Fetch from TMDB");
      await t.library.toggleSelectionMenu();

      t.replies.set("/api/library/item-summary", () => json({ ...ALL_FAVORITES, inMovieSourceCount: 2 }));
      await t.library.toggleSelectionMenu();
      expect(selectionMenuItems(t)).toContain("Fetch from TMDB");
      expect(t.requests("/api/sources")).toEqual([]);

      t.replies.set("/api/library/tmdb-fetch", () => json({ fetched: 2, changed: 2, failed: 0, problem: null }));
      t.library.selectionMenuGroups.peek().flat().find((item) => item.label === "Fetch from TMDB")!.onPick({} as HTMLElement);
      await settle();
      expect(t.notified.map((request) => request.text).slice(-2)).toEqual(["Fetching 2 movies from TMDB…", "Fetched 2 movies from TMDB."]);
    });

    it("shows on a selection of loaded tiles when one of them is in a source of movies", async () => {
      const t = await moviesShown();
      t.library.clickTile("item-1", { ...PLAIN, onCheck: true });
      await settle();
      await t.library.toggleSelectionMenu();
      expect(selectionMenuItems(t)).not.toContain("Fetch from TMDB");
      await t.library.toggleSelectionMenu();

      t.library.clickTile("movie", { ...PLAIN, onCheck: true });
      await settle();
      await t.library.toggleSelectionMenu();
      expect(selectionMenuItems(t)).toContain("Fetch from TMDB");
      expect(t.requests("/api/library/item-summary")).toEqual([]);
    });
  });

  it("opens with every add and remove item when the read fails, and logs it, and opens none when it answers 401", async () => {
    const t = await selectedPastLoaded();
    t.replies.set("/api/library/item-summary", () => json({ error: "The library is busy." }, 503));

    await t.library.toggleSelectionMenu();
    expect(t.library.selection.menuOpen.peek()).toBe(true);
    expect(selectionMenuItems(t)).toEqual([
      "Play next",
      "Add to queue",
      "Add to favorites",
      "Remove from favorites",
      "Add to blacklist",
      "Remove from blacklist",
      "Rate…",
      "Edit tags…",
      "Edit metadata…",
      "Show info",
      // Whether the items are in a source of movies is unknown, so the menu offers it, as it does every add and remove.
      "Fetch from TMDB",
      "Clear playback stats…",
      "Clear resume points…",
      "Delete files…"
    ]);
    expect(t.relayed).toContain("library=item-summary-failed status=503");
    expect(t.notices).toEqual([]);

    await t.library.toggleSelectionMenu();
    t.replies.set("/api/library/item-summary", () => json({ error: "Unauthorized" }, 401));
    await t.library.toggleSelectionMenu();
    expect([t.library.selection.menuOpen.peek(), t.store.pairingRequired.peek()]).toEqual([false, true]);
  });
});
