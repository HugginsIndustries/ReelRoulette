// @vitest-environment happy-dom
import { HttpStatusError, requestFailure } from "../../api/serverRequest";
import { CLEAR_PLAYBACK_STATS, CLEAR_RESUME_POINTS, clearQuestion, clearedText, QUEUE_FAILED } from "../../library/bulkActions";
import { PLAY_NEXT, ADD_TO_QUEUE } from "../../queue/queueActions";
import { DEFAULT_MENU_HOLD_MS, DRAG_HOLD_KEY, MENU_HOLD_KEY } from "../../settings/settings";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { fireEvent, screen, waitFor, within } from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DISCARD_CHANGES } from "../../dialogs/dialogs";
import { MIXED } from "../../info/infoModel";
import { NO_METADATA_CHANGE_REASON } from "../../info/metadataEditor";
import { METADATA_FIELDS, NO_METADATA } from "../../library/itemMetadata";
import { NOTHING_SELECTED_REASON } from "../../selection/selection";
import { MENU_RING_CLASS } from "../../ui/menuModel";
import { readLayout } from "../../panel/panelLayout";
import { countText } from "../../text/countText";
import { NOTHING_SELECTED_TEXT, SELECTED_FILES_HEADING } from "../../ui/InfoTab";
import { CLEARED, KEEP_CURRENT } from "../../ui/MetadataFields";
import { statusLogLine } from "../../logging/relayLogLines";
import { REFRESH_GATHER_MS } from "../../state/coalescedRefresh";
import type { components } from "../../types/openapi.generated";
import type { RefreshKeptSource } from "../../types/serverContracts";
import { refreshStatus } from "../refreshStatus";
import { REMOTE_CONNECTIONS_OFF } from "../serverReasons";
import {
  API_BASE_URL,
  buttonIn,
  chooseProfile,
  click,
  closeNotices,
  contextMenuPlace,
  contextMenuShown,
  continueButton,
  CONTROL_TOKEN,
  currentStyle,
  dialogWith,
  FakeServer,
  findDialog,
  fingerPress,
  flush,
  json,
  keepFilter,
  keepPanelLayout,
  keepRandomOptions,
  keepSetting,
  keptFilter,
  KIDS_PROFILE,
  MAIN_PROFILE,
  menuItemIn,
  menuLabels,
  type MountedPage,
  mountPage,
  openNotices,
  pageReady,
  panelElement,
  pickPreset,
  popupsShown,
  presetSelect,
  profileList,
  randomAnswer,
  resetPage,
  rightClick,
  selectable,
  selectedPresetLabel,
  serveControlFromAnotherMachine,
  sessionAnswer,
  settle,
  setViewport,
  shownDialogs,
  starsShown,
  status,
  stubClipboard,
  stubContextMenuSize,
  stubSafeAreaInsets,
  stubElementProperty,
  stubLayoutSize,
  stubStarLayout,
  stylesheetText,
  tapStars,
  tokenField,
  tokenPrompt,
  TRAVEL_PROFILE,
  typeToken,
  unauthorizedLogLine,
  useStylesheet,
  VERSION_ANSWER,
  WRONG_TOKEN_REASON,
  xFor
} from "./pageHarness";

const ALL_FAVORITES_PRESET = {
  id: "preset-favorites",
  kind: "filter" as const,
  name: "Favorites",
  filterState: { favoritesMode: "only", includedTagIds: [], excludedTagIds: [], includedSourceIds: [] }
};

const UNRATED_PRESET = {
  id: "preset-unrated",
  kind: "filter" as const,
  name: "Unrated",
  filterState: { onlyUnrated: true, includedTagIds: [], excludedTagIds: [], includedSourceIds: [] }
};

const BEACH_PRESET = {
  id: "preset-beach",
  kind: "filter" as const,
  name: "Beach",
  filterState: { includedTagIds: ["t-beach"], excludedTagIds: [], includedSourceIds: [] }
};

type LibraryRow = ReturnType<typeof libraryItem>;

function libraryItem(index: number, overrides: Record<string, unknown> = {}) {
  return {
    id: `item-${index}`,
    sourceId: "source-1",
    fileName: `clip ${index}.mp4`,
    fullPath: `C:\\media\\clip ${index}.mp4`,
    relativePath: `clip ${index}.mp4`,
    mediaType: 0,
    durationSeconds: 60,
    playCount: 0,
    isFavorite: false,
    isBlacklisted: false,
    tagIds: [] as string[],
    hasThumbnail: false,
    thumbnailWidth: 1920,
    thumbnailHeight: 1080,
    ...overrides
  };
}

function libraryItems(count: number, overrides: Record<string, unknown> = {}): LibraryRow[] {
  return Array.from({ length: count }, (_, index) => libraryItem(index + 1, overrides));
}

function playResponse(index: number) {
  return {
    id: `C:\\media\\clip ${index}.mp4`,
    itemId: `item-${index}`,
    fileName: `clip ${index}.mp4`,
    mediaType: "video",
    durationSeconds: 60,
    isFavorite: false,
    isBlacklisted: false
  };
}

/** The library the fake server pages by offset and limit. Tests change it, fail its queries, and hold its replies. */
interface FakeLibrary {
  items: LibraryRow[];
  /** Defaults to the number of items. */
  totalCount: number | null;
  /** Defaults to the total count. */
  searchBaselineCount: number | null;
  /** Statuses to answer the next queries with, in order, in place of a page. */
  failures: number[];
  /** While set, query replies wait until `release`. */
  holding: boolean;
  /** The sources `GET /api/sources` lists: by default the one every item is in, holding any files. */
  sources: Array<{ id: string; rootPath: string; displayName: string; isEnabled: boolean; mediaTypes: string; contents: "any" | "movies" }>;
  /** Lets every held reply go, and stops holding new ones. */
  release(): Promise<void>;
  /** The bodies of the queries the page sent, oldest first. */
  queries(): any[];
}

function serveLibrary(server: FakeServer, items: LibraryRow[]): FakeLibrary {
  const held: Array<() => void> = [];
  const library: FakeLibrary = {
    items,
    totalCount: null,
    searchBaselineCount: null,
    failures: [],
    holding: false,
    sources: [{ id: "source-1", rootPath: "C:\\media", displayName: "Media", isEnabled: true, mediaTypes: "all", contents: "any" }],
    async release() {
      library.holding = false;
      for (const resolve of held.splice(0)) {
        resolve();
      }
      await flush();
    },
    queries() {
      return server.requests("POST", "/api/library/query").map((call) => call.body);
    }
  };
  server.on("POST", "/api/library/query", async (call) => {
    if (library.holding) {
      await new Promise<void>((resolve) => held.push(resolve));
    }
    const failure = library.failures.shift();
    if (failure) {
      return status(failure);
    }
    const offset = Number(call.body?.offset ?? 0);
    const limit = Number(call.body?.limit ?? 200);
    const totalCount = library.totalCount ?? library.items.length;
    return json({
      items: library.items.slice(offset, offset + limit),
      totalCount,
      searchBaselineCount: library.searchBaselineCount ?? totalCount
    });
  });
  // As the server does: every matching id, or only the matching ones of `itemIds`.
  server.on("POST", "/api/library/query-ids", (call) => {
    const ids = library.items.map((item) => String(item.id));
    const asked = call.body?.itemIds ? new Set<string>(call.body.itemIds) : null;
    return json({ ids: asked ? ids.filter((id) => asked.has(id)) : ids });
  });
  server.on("GET", "/api/sources", () => json(library.sources));
  // As the server does: the named items in the library, once each, in the Library's order when a sort is asked for, or
  // else in the order each was first named.
  server.on("POST", "/api/library/items", (call) => {
    const named = [...new Set<string>(call.body?.itemIds ?? [])];
    const byId = new Map(library.items.map((item) => [String(item.id), item]));
    const items = call.body?.sortMode
      ? library.items.filter((item) => named.includes(String(item.id)))
      : named.flatMap((id) => byId.get(id) ?? []);
    return json({ items });
  });
  // As the server does: how many of the named items are in the library, and how many of them are in each state.
  server.on("POST", "/api/library/item-summary", (call) => {
    const asked = new Set<string>(call.body?.itemIds ?? []);
    const named = library.items.filter((item) => asked.has(String(item.id)));
    const movieSources = new Set(library.sources.filter((source) => source.isEnabled && source.contents === "movies").map((source) => source.id));
    return json({
      count: named.length,
      favoriteCount: named.filter((item) => item.isFavorite).length,
      blacklistedCount: named.filter((item) => item.isBlacklisted).length,
      playedCount: named.filter((item) => item.playCount > 0 || (item as Record<string, unknown>).lastPlayedUtc != null).length,
      inMovieSourceCount: named.filter((item) => movieSources.has(item.sourceId)).length,
      resumeCount: named.filter((item) => (item as Record<string, unknown>).resumePosition != null).length,
      details: null
    });
  });
  return library;
}

interface LibraryPage {
  page: MountedPage;
  server: FakeServer;
  library: FakeLibrary;
}

/** Mounts the page against a library of `items` and waits for its first page. */
async function mountLibrary(
  items: LibraryRow[],
  setup: (server: FakeServer, library: FakeLibrary) => void = () => {}
): Promise<LibraryPage> {
  stubLayoutSize();
  const server = new FakeServer();
  const library = serveLibrary(server, items);
  setup(server, library);
  const page = mountPage({ server });
  await pageReady(server);
  // The first page has loaded; a preset remembered from before may already have applied again and loaded once more.
  if (!library.holding) {
    await waitFor(() => expect(library.queries().length).toBeGreaterThan(0));
  }
  await flush();
  return { page, server, library };
}


function overlay(): HTMLElement {
  return document.getElementById("library-overlay") as HTMLElement;
}

function panel(): HTMLElement {
  return panelElement();
}

/** The library shows: the panel is open on its Library tab. */
function isOpen(): boolean {
  return !panel().hidden && !(document.getElementById("panel-page-library") as HTMLElement).hidden;
}

/** The panel's own tab, apart from the Filter and Tags tabs' section tabs. */
function panelTab(name: "Library" | "Filter" | "Tags" | "Randomization"): HTMLElement {
  // A tab's name says so while it holds unsaved changes.
  return within(panel().querySelector(".panel-tablist") as HTMLElement).getByRole("tab", { name: new RegExp(`^${name}(, unsaved changes)?$`), hidden: true });
}

/** Opens the panel with the panel button, then shows its Library tab if it opened on another. */
async function openLibrary(): Promise<void> {
  if (panel().hidden) {
    await click(screen.getByRole("button", { name: "Open panel" }));
  }
  if (!isOpen()) {
    await click(panelTab("Library"));
  }
}

/** Closes the panel with its own Close, at the end of its tab row; the panel button is named the same while open. */
async function closeLibrary(): Promise<void> {
  await click(within(panel()).getByRole("button", { name: "Close panel", hidden: true }));
}

/** A window below 800 px wide, where the panel is the overlay over the player. */
function useOverlayWidth(): void {
  setViewport({ width: 600, height: 800 });
}

function summary(): HTMLElement {
  return document.getElementById("library-overlay-summary") as HTMLElement;
}

/** The count line as it shows, such as "3 / 3 shown". */
function countLine(): string {
  return summary().textContent ?? "";
}

/** The controls show, not collapsed. They show while the library loads, is empty, or fails too. */
function controlsShown(): boolean {
  return !(document.getElementById("library-controls") as HTMLElement).classList.contains("is-collapsed");
}

function searchBox(): HTMLInputElement {
  return within(overlay()).getByRole("searchbox", { name: "Search library", hidden: true }) as HTMLInputElement;
}

function sortSelect(): HTMLSelectElement {
  return within(overlay()).getByRole("combobox", { name: "Sort library", hidden: true }) as HTMLSelectElement;
}

function directionButton(): HTMLButtonElement {
  return within(overlay()).getByRole("button", { name: "Toggle sort direction", hidden: true }) as HTMLButtonElement;
}

function body(): HTMLElement {
  return document.getElementById("library-overlay-body") as HTMLElement;
}

function tile(itemId: string): HTMLElement | null {
  return overlay().querySelector(`.library-grid-tile[data-item-id="${itemId}"]`);
}

function tileNames(): string[] {
  return Array.from(overlay().querySelectorAll(".library-grid-tile-name")).map((node) => node.textContent ?? "");
}

function gridScroll(): HTMLElement {
  return overlay().querySelector(".library-grid-scroll") as HTMLElement;
}

/**
 * Turns the wheel a notch with Ctrl held over the grid, zooming in. happy-dom's wheel event drops `ctrlKey` and the
 * pointer's place from its init, so they are set on the event.
 */
function zoomInNotch(): void {
  const event = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: -100 });
  for (const [name, value] of Object.entries({ ctrlKey: true, clientX: 100, clientY: 100 })) {
    Object.defineProperty(event, name, { value });
  }
  gridScroll().dispatchEvent(event);
}

async function scrollGridTo(top: number): Promise<void> {
  const scroller = gridScroll();
  scroller.scrollTop = top;
  fireEvent.scroll(scroller);
  await flush();
}

/** Lets the one reload a burst of server events asks for gather the burst and arrive, with real or fake timers. */
async function gathered(): Promise<void> {
  if (vi.isFakeTimers()) {
    await vi.advanceTimersByTimeAsync(REFRESH_GATHER_MS);
  } else {
    await new Promise<void>((resolve) => setTimeout(resolve, REFRESH_GATHER_MS));
  }
  await flush();
}

/** Waits until the page has relayed `text`, a message or an error shown in place, while nothing has played. */
async function expectRelayed(server: FakeServer, text: string): Promise<void> {
  await waitFor(() => expect(server.logLines()).toContain(statusLogLine(text, null, 0)));
}

/** The state the player's indicator shows, by its id, or null while it shows none. */
function indicatorState(): string | null {
  return document.querySelector<HTMLElement>("#player-indicator")?.dataset.state ?? null;
}

function video(): HTMLVideoElement {
  return document.getElementById("video") as HTMLVideoElement;
}

function storageKeys(storage: Storage): string[] {
  const keys: string[] = [];
  for (let i = 0; i < storage.length; i++) {
    keys.push(storage.key(i) ?? "");
  }
  return keys.sort();
}

const FINISHED_REFRESH = refreshStatus({ runId: "run-1", completedUtc: "2026-10-07T00:00:00Z" });

beforeEach(() => {
  resetPage();
});

describe("overlay", () => {
  it("opens from the panel button on the Library tab, and the panel's Close closes it", async () => {
    await mountLibrary(libraryItems(3));
    expect(isOpen()).toBe(false);

    await click(screen.getByRole("button", { name: "Open panel" }));
    expect(isOpen()).toBe(true);
    expect(tileNames()).toEqual(["clip 1", "clip 2", "clip 3"]);
    await closeLibrary();
    expect(isOpen()).toBe(false);
  });
});

describe("without a library", () => {
  const NO_LIBRARY_MESSAGE = "The library was made by a newer version of ReelRoulette. Update ReelRoulette to open it.";

  it("says why in place of the library, loads nothing, disables search, sort, and the preset dropdown, and loads once the library is ready", async () => {
    stubLayoutSize();
    const server = new FakeServer();
    const library = serveLibrary(server, libraryItems(3));
    let version: object = { ...VERSION_ANSWER, libraryState: "newer", libraryMessage: NO_LIBRARY_MESSAGE };
    server.on("GET", "/api/version", () => json(version));
    const page = mountPage({ server });
    await waitFor(() => expect(server.requests("GET", "/api/version")).toHaveLength(1));
    await flush();

    await openLibrary();
    expect(overlay().querySelector(".library-overlay-status-error")?.textContent).toBe(`Running without a library. ${NO_LIBRARY_MESSAGE}`);
    expect(controlsShown()).toBe(true);
    // Nothing loads, so search and sort have nothing to change, and the preset dropdown says why.
    expect([searchBox().disabled, sortSelect().disabled, directionButton().disabled]).toEqual([true, true, true]);
    expect(presetSelect().disabled).toBe(true);
    expect(selectedPresetLabel()).toBe("Running without a library");
    expect(summary().hidden).toBe(true);
    expect(tileNames()).toEqual([]);
    fireEvent.input(searchBox(), { target: { value: "clip" } });
    fireEvent.change(sortSelect(), { target: { value: "PlayCount" } });
    await new Promise<void>((resolve) => setTimeout(resolve, 400));
    await flush();
    expect(library.queries()).toHaveLength(0);
    expect(server.requests("GET", "/api/sources")).toHaveLength(0);

    // The server opens its library; the event stream opening has the page check again.
    version = VERSION_ANSWER;
    page.stream().open();
    await waitFor(() => expect(library.queries()).toHaveLength(1));
    await flush();
    expect(tileNames()).toEqual(["clip 1", "clip 2", "clip 3"]);
    expect([searchBox().disabled, sortSelect().disabled, directionButton().disabled]).toEqual([false, false, false]);
  });
});

describe("first page", () => {
  it("loads once the server is ready, before the tab opens, and opening shows it without querying again", async () => {
    const { library } = await mountLibrary(libraryItems(3));
    expect(library.queries()).toHaveLength(1);
    expect(library.queries()[0]).toMatchObject({
      filterState: { favoritesMode: "off", blacklistedMode: "excluded", includedTagIds: [], excludedTagIds: [] },
      search: "",
      sortMode: "Name",
      sortDescending: false,
      offset: 0,
      limit: 200
    });

    await openLibrary();
    expect(summary().hidden).toBe(false);
    expect(countLine()).toBe("3 / 3 shown");
    expect(controlsShown()).toBe(true);
    expect(tileNames()).toEqual(["clip 1", "clip 2", "clip 3"]);
    expect(library.queries()).toHaveLength(1);
  });

  it("shows Loading library… while the first page loads, then its tiles", async () => {
    const { library } = await mountLibrary(libraryItems(2), (_, lib) => {
      lib.holding = true;
    });

    await openLibrary();
    expect(within(overlay()).getByText("Loading library…")).toBeTruthy();
    expect(controlsShown()).toBe(true);
    expect(summary().hidden).toBe(true);

    await library.release();
    expect(within(overlay()).queryByText("Loading library…")).toBeNull();
    expect(tileNames()).toEqual(["clip 1", "clip 2"]);
    expect(countLine()).toBe("2 / 2 shown");
    expect(controlsShown()).toBe(true);
  });

  it("says a first page failed, relaying its status, and opening again loads it", async () => {
    const { server, library } = await mountLibrary(libraryItems(2), (_, lib) => {
      lib.failures.push(500);
    });
    await expectRelayed(server, "Library load failed (HTTP 500).");

    await openLibrary();
    await waitFor(() => expect(library.queries()).toHaveLength(2));
    await flush();
    expect(tileNames()).toEqual(["clip 1", "clip 2"]);
  });

  it("shows the load error, keeping the controls", async () => {
    const { server, library } = await mountLibrary(libraryItems(2));
    await openLibrary();

    library.failures.push(503);
    fireEvent.change(sortSelect(), { target: { value: "PlayCount" } });
    await flush();

    const error = overlay().querySelector(".library-overlay-status-error")!;
    expect(error.textContent).toBe("Library load failed.");
    // It shows in place, so it only relays, with the status in place of the text.
    await expectRelayed(server, "Library load failed (HTTP 503).");
    expect(controlsShown()).toBe(true);
    expect(summary().hidden).toBe(true);
    expect(tileNames()).toEqual([]);
  });

  it.each([
    [408, "The server didn't answer in time, so the library couldn't load. It may be waiting on a slow or disconnected drive or share."],
    [504, "The server didn't answer in time, so the library couldn't load. It may be waiting on a slow or disconnected drive or share."],
    [500, "Library load failed."]
  ])("shows a load answered with %i as its own message in the body, and relays its status", async (failure, message) => {
    const { server, library } = await mountLibrary(libraryItems(2));
    await openLibrary();

    library.failures.push(failure);
    fireEvent.change(sortSelect(), { target: { value: "PlayCount" } });
    await flush();

    expect(overlay().querySelector(".library-overlay-status-error")?.textContent).toBe(message);
    await expectRelayed(server, `Library load failed (HTTP ${failure}).`);
  });

  it("shows no failure for a load answered with 401, only the pairing prompt, and logs it", async () => {
    const { server, library } = await mountLibrary(libraryItems(2));
    await openLibrary();

    library.failures.push(401);
    fireEvent.change(sortSelect(), { target: { value: "PlayCount" } });
    await flush();

    await waitFor(() => expect((document.getElementById("pair-section") as HTMLElement).style.display).toBe("flex"));
    expect(overlay().querySelector(".library-overlay-status-error")).toBeNull();
    expect(overlay().textContent).not.toContain("Library load failed");
    // One line, the request's, which names its route.
    await waitFor(() => expect(server.logLines()).toContain(unauthorizedLogLine("POST /api/library/query")));
    await settle();
    expect(server.logLines()).not.toContain(statusLogLine("Library load failed: Unauthorized", null, 0));
    expect(openNotices()).toEqual([]);
  });

  it("loads the library and the presets again once after pairing, when the server forgot the device's pairing", async () => {
    const { page, server, library } = await mountLibrary(libraryItems(2));
    await openLibrary();
    page.stream().open();
    await flush();
    const presetLoads = server.requests("GET", "/api/presets").length;

    // The server forgot the device's pairing, as after a restart: it refuses the stream and the version check, and the
    // query a new sort sends.
    server.on("GET", "/api/version", () => status(401));
    page.stream().fail();
    await flush();
    await waitFor(() => expect((document.getElementById("pair-section") as HTMLElement).style.display).toBe("flex"));
    library.failures.push(401);
    fireEvent.change(sortSelect(), { target: { value: "PlayCount" } });
    await flush();
    expect(tileNames()).toEqual([]);
    const queries = library.queries().length;

    server.on("GET", "/api/version", () => json(VERSION_ANSWER));
    server.on("POST", "/api/pair", () => json({ paired: true }));
    fireEvent.input(screen.getByLabelText("Pairing token"), { target: { value: "token-1" } });
    fireEvent.click(screen.getByRole("button", { name: "Pair" }));
    await waitFor(() => expect(tileNames()).toEqual(["clip 1", "clip 2"]));
    await settle();
    expect(library.queries()).toHaveLength(queries + 1);
    expect(library.queries().at(-1).sortMode).toBe("PlayCount");
    expect(server.requests("GET", "/api/presets")).toHaveLength(presetLoads + 1);
  });

  it("keeps the preset dropdown on Loading… while the presets need pairing, with only the pairing prompt", async () => {
    const server = new FakeServer();
    server.on("GET", "/api/version", () => status(401));
    server.on("GET", "/api/presets", () => status(401));
    mountPage({ server });
    await waitFor(() => expect(server.logLines()).toContain(unauthorizedLogLine("GET /api/version")));
    await settle();

    expect(selectedPresetLabel()).toBe("Loading…");
    // Neither 401 shows anything but the pairing prompt: the server answered, so it isn't offline.
    expect(server.logLines().some((line) => line.startsWith("status=Reconnecting…"))).toBe(false);
    expect((document.getElementById("pair-section") as HTMLElement).style.display).toBe("flex");
    // The presets load once the server is ready, which it isn't until the device pairs.
    expect(server.requests("GET", "/api/presets")).toHaveLength(0);
    expect(server.logLines()).not.toContain(statusLogLine("Error loading presets: Unauthorized", null, 0));
  });

  it("shows a load answered with a page that isn't JSON as an unexpected response, naming its content type only in the log", async () => {
    const { server } = await mountLibrary(libraryItems(2));
    await openLibrary();

    server.on("POST", "/api/library/query", () => new Response("<html>Bad gateway</html>", { status: 200, headers: { "Content-Type": "text/html" } }));
    fireEvent.change(sortSelect(), { target: { value: "PlayCount" } });
    await flush();

    expect(overlay().querySelector(".library-overlay-status-error")?.textContent).toBe("Library load failed: The server sent an unexpected response.");
    await expectRelayed(server, "Library load failed: The server sent an unexpected response (text/html).");
  });

  it("shows the server's reason for a load it refuses, relaying only the status", async () => {
    const { server } = await mountLibrary(libraryItems(2));
    await openLibrary();

    server.on("POST", "/api/library/query", () => json({ error: REMOTE_CONNECTIONS_OFF }, 403));
    fireEvent.change(sortSelect(), { target: { value: "PlayCount" } });
    await flush();

    expect(overlay().querySelector(".library-overlay-status-error")?.textContent).toBe(`Library load failed: ${REMOTE_CONNECTIONS_OFF}`);
    await expectRelayed(server, "Library load failed (HTTP 403).");
  });

  it("says when the library is empty", async () => {
    await mountLibrary([]);
    await openLibrary();

    expect(within(overlay()).getByText("No media in library.")).toBeTruthy();
    expect(controlsShown()).toBe(true);
    expect(summary().hidden).toBe(true);
  });

  it("says when the filter leaves nothing, with the totals", async () => {
    await mountLibrary([], (_, lib) => {
      lib.searchBaselineCount = 5;
    });
    await openLibrary();

    expect(within(overlay()).getByText("Nothing matches the search or filters.")).toBeTruthy();
    expect(countLine()).toBe("0 / 5 shown");
    expect(controlsShown()).toBe(true);
  });
});

describe("search and sort", () => {
  it("search waits until typing stops, then starts over from the first page with the text", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { library } = await mountLibrary(libraryItems(3));
    await openLibrary();

    for (const text of ["h", "ho", "hol"]) {
      fireEvent.input(searchBox(), { target: { value: text } });
      await vi.advanceTimersByTimeAsync(200);
    }
    expect(library.queries()).toHaveLength(1);

    library.items = [];
    library.searchBaselineCount = 3;
    await vi.advanceTimersByTimeAsync(100);
    await flush();
    expect(library.queries()).toHaveLength(2);
    expect(library.queries()[1]).toMatchObject({ search: "hol", sortMode: "Name", offset: 0, limit: 200 });
    expect(within(overlay()).getByText("Nothing matches the search or filters.")).toBeTruthy();
    expect(countLine()).toBe("0 / 3 shown");
    expect(searchBox().value).toBe("hol");
  });

  it("a sort mode starts over in its default direction, and the direction button reverses it once the page arrives", async () => {
    const { library } = await mountLibrary(libraryItems(3));
    await openLibrary();
    expect(directionButton().textContent).toBe("A–Z");

    fireEvent.change(sortSelect(), { target: { value: "LastPlayed" } });
    await flush();
    expect(library.queries()[1]).toMatchObject({ sortMode: "LastPlayed", sortDescending: true, offset: 0 });
    expect(directionButton().textContent).toBe("Newest → Oldest");

    library.holding = true;
    await click(directionButton());
    expect(library.queries()[2]).toMatchObject({ sortMode: "LastPlayed", sortDescending: false, offset: 0 });
    expect(directionButton().textContent).toBe("Newest → Oldest");
    await library.release();
    expect(directionButton().textContent).toBe("Oldest → Newest");
    expect(sortSelect().value).toBe("LastPlayed");
  });

  it("offers a Rating sort, starting on Highest → Lowest, and the direction button reverses it", async () => {
    const { library } = await mountLibrary(libraryItems(3));
    await openLibrary();
    expect(new Set([...sortSelect().options].map((option) => [option.value, option.textContent]))).toEqual(
      new Set([
        ["Name", "Name"],
        ["LastPlayed", "Last played"],
        ["PlayCount", "Play count"],
        ["Duration", "Duration"],
        ["DateAdded", "Date added"],
        ["DateCreated", "Date created"],
        ["Rating", "Rating"],
        ["ReleaseDate", "Release date"]
      ])
    );

    fireEvent.change(sortSelect(), { target: { value: "Rating" } });
    await flush();
    expect(library.queries()[1]).toMatchObject({ sortMode: "Rating", sortDescending: true, offset: 0 });
    expect(directionButton().textContent).toBe("Highest → Lowest");

    await click(directionButton());
    expect(library.queries()[2]).toMatchObject({ sortMode: "Rating", sortDescending: false, offset: 0 });
    expect(directionButton().textContent).toBe("Lowest → Highest");
  });

  it("the release date sort starts on Newest → Oldest, and the direction button reverses it", async () => {
    const { library } = await mountLibrary(libraryItems(3));
    await openLibrary();

    fireEvent.change(sortSelect(), { target: { value: "ReleaseDate" } });
    await flush();
    expect(library.queries()[1]).toMatchObject({ sortMode: "ReleaseDate", sortDescending: true, offset: 0 });
    expect(directionButton().textContent).toBe("Newest → Oldest");

    await click(directionButton());
    expect(library.queries()[2]).toMatchObject({ sortMode: "ReleaseDate", sortDescending: false, offset: 0 });
    expect(directionButton().textContent).toBe("Oldest → Newest");
  });

  it("the Date created sort starts on Newest → Oldest, and the direction button reverses it", async () => {
    const { library } = await mountLibrary(libraryItems(3));
    await openLibrary();

    fireEvent.change(sortSelect(), { target: { value: "DateCreated" } });
    await flush();
    expect(library.queries()[1]).toMatchObject({ sortMode: "DateCreated", sortDescending: true, offset: 0 });
    expect(directionButton().textContent).toBe("Newest → Oldest");

    await click(directionButton());
    expect(library.queries()[2]).toMatchObject({ sortMode: "DateCreated", sortDescending: false, offset: 0 });
    expect(directionButton().textContent).toBe("Oldest → Newest");
  });

  it("search and sort stay after closing and reopening, and a new query scrolls back to the top", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { library } = await mountLibrary(libraryItems(450));
    await openLibrary();

    fireEvent.input(searchBox(), { target: { value: "clip" } });
    await vi.advanceTimersByTimeAsync(300);
    await flush();
    fireEvent.change(sortSelect(), { target: { value: "Duration" } });
    await flush();
    const sent = library.queries().length;
    await scrollGridTo(600);
    await closeLibrary();
    await openLibrary();

    expect(searchBox().value).toBe("clip");
    expect(sortSelect().value).toBe("Duration");
    expect(directionButton().textContent).toBe("Longest → Shortest");
    expect(gridScroll().scrollTop).toBe(600);
    expect(library.queries()).toHaveLength(sent);

    await click(directionButton());
    expect(library.queries()[sent]).toMatchObject({ search: "clip", sortMode: "Duration", sortDescending: false, offset: 0 });
    expect(gridScroll().scrollTop).toBe(0);
  });

  it("a sort change sends the search typed so far and drops the pending search query", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { library } = await mountLibrary(libraryItems(3));
    await openLibrary();

    fireEvent.input(searchBox(), { target: { value: "cli" } });
    await vi.advanceTimersByTimeAsync(100);
    fireEvent.change(sortSelect(), { target: { value: "PlayCount" } });
    await flush();
    expect(library.queries()[1]).toMatchObject({ search: "cli", sortMode: "PlayCount", sortDescending: true });

    await vi.advanceTimersByTimeAsync(1000);
    expect(library.queries()).toHaveLength(2);
  });
});

describe("fill on scroll", () => {
  it("opening loads a second page, and scrolling near the end loads the next one page at a time until the total", async () => {
    const { library } = await mountLibrary(libraryItems(450));
    expect(library.queries()).toHaveLength(1);

    await openLibrary();
    await waitFor(() => expect(library.queries()).toHaveLength(2));
    expect(library.queries()[1]).toMatchObject({ offset: 200, limit: 200 });
    await flush();
    expect(countLine()).toBe("450 / 450 shown");

    await scrollGridTo(600);
    expect(library.queries()).toHaveLength(2);

    library.holding = true;
    await scrollGridTo(1_000_000);
    expect(library.queries()).toHaveLength(3);
    expect(library.queries()[2]).toMatchObject({ offset: 400, limit: 200 });
    await scrollGridTo(1_000_100);
    expect(library.queries()).toHaveLength(3);

    await library.release();
    await scrollGridTo(2_000_000);
    expect(library.queries()).toHaveLength(3);
  });

  it("does not fill while the tab is hidden", async () => {
    const { library } = await mountLibrary(libraryItems(650));
    await settle();
    expect(library.queries()).toHaveLength(1);

    await openLibrary();
    await waitFor(() => expect(library.queries()).toHaveLength(2));
    await closeLibrary();
    await scrollGridTo(1_000_000);
    await settle();
    expect(library.queries()).toHaveLength(2);
  });

  it("a further page that fails pops up, and loads again only after the scroll position changes", async () => {
    const { server, library } = await mountLibrary(libraryItems(650));
    await openLibrary();
    await waitFor(() => expect(library.queries()).toHaveLength(2));
    await flush();

    library.failures.push(500);
    await scrollGridTo(1_000_000);
    expect(library.queries()).toHaveLength(3);
    await expectRelayed(server, "Library browse failed (HTTP 500). Showing the tiles already loaded.");

    await scrollGridTo(1_000_000);
    expect(library.queries()).toHaveLength(3);
    await scrollGridTo(1_000_100);
    await flush();
    expect(library.queries().slice(3).map((query) => query.offset)).toEqual([400, 600]);
    expect(countLine()).toBe("650 / 650 shown");
  });

  it("hiding and showing keeps the tiles and the scroll position without querying", async () => {
    const { library } = await mountLibrary(libraryItems(450));
    await openLibrary();
    await waitFor(() => expect(library.queries()).toHaveLength(2));
    await flush();
    await scrollGridTo(600);
    const scroller = gridScroll();
    const names = tileNames();

    await closeLibrary();
    await openLibrary();

    expect(gridScroll()).toBe(scroller);
    expect(gridScroll().scrollTop).toBe(600);
    expect(tileNames()).toEqual(names);
    expect(library.queries()).toHaveLength(2);
  });

  it("tiles reloaded while the tab was hidden lay out as soon as it opens", async () => {
    const { page, library } = await mountLibrary(libraryItems(3));
    await openLibrary();
    await closeLibrary();

    library.items = libraryItems(3, { fileName: "renamed.mp4" });
    page.stream().emit("refreshStatusChanged", 2, { snapshot: FINISHED_REFRESH });
    await waitFor(() => expect(library.queries()).toHaveLength(2));
    await flush();

    await openLibrary();
    expect(tileNames()).toEqual(["renamed", "renamed", "renamed"]);
  });

  it("a reload while tiles show keeps the same grid and scroll position and never shows a message in between", async () => {
    const { page, library } = await mountLibrary(libraryItems(450, { isFavorite: true }), (server) => {
      server.on("GET", "/api/presets", () => json([ALL_FAVORITES_PRESET]));
    });
    // The Library tab, shown for the preset pick, fills its second page before and after it.
    await pickPreset("preset-favorites");
    await openLibrary();
    await waitFor(() => expect(library.queries()).toHaveLength(4));
    await flush();
    await scrollGridTo(600);
    const host = body();
    const scroller = gridScroll();
    const records: MutationRecord[] = [];
    const observer = new MutationObserver((list) => records.push(...list));
    observer.observe(overlay(), { childList: true });
    observer.observe(host, { childList: true });

    library.holding = true;
    page.stream().emit("refreshStatusChanged", 2, { snapshot: FINISHED_REFRESH });
    await gathered();
    expect(library.queries()).toHaveLength(5);
    expect(library.queries()[4]).toMatchObject({ offset: 0, limit: 400 });
    expect(within(overlay()).queryByText("Loading library…")).toBeNull();
    expect(tileNames().length).toBeGreaterThan(0);
    await library.release();

    library.holding = true;
    library.items = library.items.slice(1);
    page.stream().emit("itemStateChanged", 3, {
      itemId: "item-1",
      isFavorite: false,
      isBlacklisted: false,
      previousIsFavorite: true,
      previousIsBlacklisted: false
    });
    await flush();
    expect(library.queries()).toHaveLength(6);
    expect(library.queries()[5]).toMatchObject({ filterState: { favoritesMode: "only" }, offset: 0, limit: 400 });
    expect(within(overlay()).queryByText("Loading library…")).toBeNull();
    await library.release();

    records.push(...observer.takeRecords());
    observer.disconnect();
    expect(records).toHaveLength(0);
    expect(body()).toBe(host);
    expect(gridScroll()).toBe(scroller);
    expect(gridScroll().scrollTop).toBe(600);
    expect(countLine()).toBe("449 / 449 shown");
  });
});

describe("starting over", () => {
  it("a preset pick starts over from the first page, and the tab shows the new totals", async () => {
    const { library } = await mountLibrary(libraryItems(3), (server) => {
      server.on("GET", "/api/presets", () => json([ALL_FAVORITES_PRESET]));
    });
    await openLibrary();
    expect(countLine()).toBe("3 / 3 shown");

    library.items = [libraryItem(2, { isFavorite: true })];
    library.searchBaselineCount = 3;
    await pickPreset("preset-favorites");
    expect(library.queries()[1]).toMatchObject({ filterState: { favoritesMode: "only" }, offset: 0, limit: 200 });
    expect(countLine()).toBe("1 / 3 shown");
    expect(tileNames()).toEqual(["clip 2"]);
  });

  it("applying the Filter tab starts over from the first page with the new filter", async () => {
    const { library } = await mountLibrary(libraryItems(3), (server) => {
      server.on("GET", "/api/sources", () => json([]));
      server.on("POST", "/api/tag-editor/model", () => json({ categories: [], tags: [], tagCounts: [], itemCount: 0 }));
    });
    await openLibrary();

    await click(panelTab("Filter"));
    await waitFor(() => expect((document.getElementById("panel-page-filter") as HTMLElement).hidden).toBe(false));
    fireEvent.click(screen.getByLabelText("Favorites"));
    fireEvent.change(screen.getByLabelText("Favorites"));
    await click(screen.getByRole("button", { name: /^Apply/ }));

    await waitFor(() => expect(library.queries()).toHaveLength(2));
    expect(library.queries()[1]).toMatchObject({ filterState: { favoritesMode: "only" }, search: "", offset: 0, limit: 200 });
  });
});

describe("live updates", () => {
  const PHONE_SOURCE = { id: "source-2", displayName: "Phone", rootPath: "E:\\phone", isEnabled: true };
  const SOURCE_EVENTS: Array<[string, Record<string, unknown>]> = [
    ["sourceAdded", { source: PHONE_SOURCE }],
    ["sourceUpdated", { source: { ...PHONE_SOURCE, displayName: "Tablet" } }],
    ["sourceRemoved", { sourceId: "source-2" }],
    ["sourceStateChanged", { sourceId: "source-2", isEnabled: false }]
  ];

  it.each(SOURCE_EVENTS)("%s reloads the loaded window, keeping the scroll position", async (event, payload) => {
    const { page, library } = await mountLibrary(libraryItems(450));
    await openLibrary();
    await waitFor(() => expect(library.queries()).toHaveLength(2));
    await flush();
    await scrollGridTo(600);
    const scroller = gridScroll();

    library.items = library.items.slice(1);
    page.stream().emit(event, 2, payload);
    await gathered();

    expect(library.queries()).toHaveLength(3);
    expect(library.queries()[2]).toMatchObject({ offset: 0, limit: 400 });
    expect(tile("item-1")).toBeNull();
    expect(countLine()).toBe("449 / 449 shown");
    expect(gridScroll()).toBe(scroller);
    expect(gridScroll().scrollTop).toBe(600);
  });

  it("itemPostersChanged reloads the loaded window, keeping the scroll position, and shows a movie's new poster", async () => {
    const { page, library } = await mountLibrary(libraryItems(450));
    await openLibrary();
    await waitFor(() => expect(library.queries()).toHaveLength(2));
    await flush();
    await scrollGridTo(600);
    const scroller = gridScroll();

    library.items = library.items.map((item) => (item.id === "item-1" ? { ...item, posterVersion: "p1", posterWidth: 342, posterHeight: 513 } : item));
    page.stream().emit("itemPostersChanged", 2, { itemIds: ["item-1"] });
    await gathered();

    expect(library.queries()).toHaveLength(3);
    expect(library.queries()[2]).toMatchObject({ offset: 0, limit: 400 });
    expect(gridScroll()).toBe(scroller);
    expect(gridScroll().scrollTop).toBe(600);
    await scrollGridTo(0);
    expect(tile("item-1")?.querySelector("img")?.getAttribute("src")).toBe(`${API_BASE_URL}/api/poster/item-1?v=p1`);
  });

  it("a source's removal, with its items' removal, reloads once, and events during that reload once more after it", async () => {
    const { page, library } = await mountLibrary(libraryItems(4));
    await openLibrary();
    expect(library.queries()).toHaveLength(1);

    library.holding = true;
    page.stream().emit("itemsRemoved", 2, { itemIds: ["item-1"] });
    page.stream().emit("sourceRemoved", 3, { sourceId: "source-2" });
    await gathered();
    expect(library.queries()).toHaveLength(2);

    // While that reload is held, more events ask for one more, which waits for it.
    page.stream().emit("sourceAdded", 5, { source: PHONE_SOURCE });
    page.stream().emit("sourceStateChanged", 6, { sourceId: "source-2", isEnabled: true });
    page.stream().emit("refreshStatusChanged", 7, { snapshot: FINISHED_REFRESH });
    await gathered();
    await gathered();
    expect(library.queries()).toHaveLength(2);

    library.items = library.items.slice(1);
    await library.release();
    await gathered();
    expect(library.queries()).toHaveLength(3);
    await gathered();
    expect(library.queries()).toHaveLength(3);
    expect(tileNames()).toEqual(["clip 2", "clip 3", "clip 4"]);
  });

  it("a favorite event updates a loaded tile's badge without reloading, shown or hidden", async () => {
    const { page, library } = await mountLibrary(libraryItems(3));
    await openLibrary();

    page.stream().emit("itemStateChanged", 2, { itemId: "item-1", isFavorite: true, isBlacklisted: false });
    await flush();
    expect(tile("item-1")?.querySelector(".library-grid-tile-badge")?.textContent).toBe("favorite");

    await closeLibrary();
    page.stream().emit("itemStateChanged", 3, { itemId: "item-2", isFavorite: true, isBlacklisted: false });
    await flush();
    await openLibrary();
    expect(tile("item-2")?.querySelector(".library-grid-tile-badge")?.textContent).toBe("favorite");
    expect(library.queries()).toHaveLength(1);
  });

  it("under Favorites only, unfavoriting a loaded tile reloads the loaded window in one request", async () => {
    const { page, library } = await mountLibrary(libraryItems(3, { isFavorite: true }), (server) => {
      server.on("GET", "/api/presets", () => json([ALL_FAVORITES_PRESET]));
    });
    await pickPreset("preset-favorites");
    await openLibrary();
    expect(library.queries()).toHaveLength(2);

    library.items = library.items.slice(1);
    page.stream().emit("itemStateChanged", 2, {
      itemId: "item-1",
      isFavorite: false,
      isBlacklisted: false,
      previousIsFavorite: true,
      previousIsBlacklisted: false
    });
    await flush();

    expect(library.queries()).toHaveLength(3);
    expect(library.queries()[2]).toMatchObject({ filterState: { favoritesMode: "only" }, offset: 0, limit: 3 });
    expect(tileNames()).toEqual(["clip 2", "clip 3"]);
    expect(countLine()).toBe("2 / 2 shown");
  });

  it("a playback event patches the tiles under Name and reloads them under Play count", async () => {
    const { page, library } = await mountLibrary(libraryItems(3));
    await openLibrary();

    page.stream().emit("playbackRecorded", 2, { itemId: "item-1", playCount: 4, lastPlayedUtc: "2026-10-07T00:00:00Z" });
    await flush();
    expect(library.queries()).toHaveLength(1);

    fireEvent.change(sortSelect(), { target: { value: "PlayCount" } });
    await flush();
    expect(library.queries()).toHaveLength(2);
    page.stream().emit("playbackRecorded", 3, { itemId: "item-2", playCount: 1, lastPlayedUtc: "2026-10-07T00:00:00Z" });
    await flush();
    expect(library.queries()).toHaveLength(3);
    expect(library.queries()[2]).toMatchObject({ sortMode: "PlayCount", offset: 0, limit: 3 });
  });

  it("names each tile by its title, or else its file's name without the extension, and another device's title change reloads the loaded window under any sort, though a release date change patches it", async () => {
    const { page, library } = await mountLibrary([libraryItem(1, { title: "Rooftop at sunset" }), libraryItem(2), libraryItem(3)]);
    await openLibrary();
    expect(tileNames()).toEqual(["Rooftop at sunset", "clip 2", "clip 3"]);
    expect(tile("item-1")!.title).toBe("Rooftop at sunset");

    fireEvent.change(sortSelect(), { target: { value: "DateAdded" } });
    await flush();
    const queries = library.queries().length;
    const changed = (itemId: string, metadata: Partial<typeof NO_METADATA>) => ({
      items: [{ itemId, sourceId: "source-1", metadata: { ...NO_METADATA, ...metadata } }],
      clientId: "another-client"
    });
    // A release date alone moves no tile under Date added, so the loaded tile takes it in place.
    page.stream().emit("itemMetadataChanged", 2, changed("item-1", { title: "Rooftop at sunset", releaseDate: "2019-06-01" }));
    await flush();
    expect(library.queries()).toHaveLength(queries);

    // Date added breaks its ties by name, so a title can move a tile, and the loaded window reloads.
    library.items[1] = libraryItem(2, { title: "Encore" });
    page.stream().emit("itemMetadataChanged", 3, changed("item-2", { title: "Encore" }));
    await flush();
    expect(library.queries()).toHaveLength(queries + 1);
    expect(library.queries().at(-1)).toMatchObject({ sortMode: "DateAdded", offset: 0 });
    expect(tileNames()).toEqual(["Rooftop at sunset", "Encore", "clip 3"]);
    expect(tile("item-2")!.title).toBe("Encore");

    // Clearing a title names the file again.
    library.items[0] = libraryItem(1);
    page.stream().emit("itemMetadataChanged", 4, changed("item-1", {}));
    await flush();
    expect(library.queries()).toHaveLength(queries + 2);
    expect(tileNames()).toEqual(["clip 1", "Encore", "clip 3"]);
  });

  it("a rating event leaves the window as it is with no rating filter or sort, and under Only unrated reloads it when a loaded tile gets a rating", async () => {
    const { page, library } = await mountLibrary(libraryItems(3), (server) => {
      server.on("GET", "/api/presets", () => json([UNRATED_PRESET]));
    });
    await openLibrary();
    page.stream().emit("itemRatingChanged", 2, { itemId: "item-1", path: "C:\\media\\clip 1.mp4", rating: 4, previousRating: null, clientId: page.clientId() });
    await flush();
    expect(library.queries()).toHaveLength(1);

    await pickPreset("preset-unrated");
    expect(library.queries()).toHaveLength(2);
    library.items = library.items.slice(1);
    page.stream().emit("itemRatingChanged", 3, { itemId: "item-1", path: "C:\\media\\clip 1.mp4", rating: 2.5, previousRating: null, clientId: "another-client" });
    await flush();

    expect(library.queries()).toHaveLength(3);
    expect(library.queries()[2]).toMatchObject({ filterState: { onlyUnrated: true }, offset: 0, limit: 3 });
    expect(tileNames()).toEqual(["clip 2", "clip 3"]);
  });

  it("under Favorites only, a batch unfavoriting several loaded tiles reloads the loaded window in one request", async () => {
    const { page, library } = await mountLibrary(libraryItems(5, { isFavorite: true }), (server) => {
      server.on("GET", "/api/presets", () => json([ALL_FAVORITES_PRESET]));
    });
    await pickPreset("preset-favorites");
    await openLibrary();
    expect(library.queries()).toHaveLength(2);

    library.items = library.items.slice(3);
    const unfavorited = (itemId: string) => ({
      itemId,
      isFavorite: false,
      isBlacklisted: false,
      previousIsFavorite: true,
      previousIsBlacklisted: false
    });
    page.stream().emit("bulkItemStateChanged", 2, {
      flag: "favorite",
      value: false,
      count: 3,
      items: [unfavorited("item-1"), unfavorited("item-2"), unfavorited("item-3")],
      clientId: "another-client"
    });
    await flush();

    expect(library.queries()).toHaveLength(3);
    expect(library.queries()[2]).toMatchObject({ filterState: { favoritesMode: "only" }, offset: 0, limit: 5 });
    expect(tileNames()).toEqual(["clip 4", "clip 5"]);
    expect(countLine()).toBe("2 / 2 shown");
  });

  it("a batch favoriting several loaded tiles updates each badge without reloading", async () => {
    const { page, library } = await mountLibrary(libraryItems(3));
    await openLibrary();

    const favorited = (itemId: string) => ({
      itemId,
      isFavorite: true,
      isBlacklisted: false,
      previousIsFavorite: false,
      previousIsBlacklisted: false
    });
    page.stream().emit("bulkItemStateChanged", 2, {
      flag: "favorite",
      value: true,
      count: 3,
      items: [favorited("item-1"), favorited("item-3"), favorited("item-outside")],
      clientId: page.clientId()
    });
    await flush();

    expect(library.queries()).toHaveLength(1);
    expect(["item-1", "item-2", "item-3"].map((id) => tile(id)?.querySelector(".library-grid-tile-badge")?.textContent ?? null)).toEqual([
      "favorite",
      null,
      "favorite"
    ]);
  });

  it("under Only unrated, a batch rating several loaded tiles reloads the loaded window in one request", async () => {
    const { page, library } = await mountLibrary(libraryItems(3), (server) => {
      server.on("GET", "/api/presets", () => json([UNRATED_PRESET]));
    });
    await pickPreset("preset-unrated");
    await openLibrary();
    expect(library.queries()).toHaveLength(2);

    library.items = library.items.slice(2);
    page.stream().emit("bulkItemRatingChanged", 2, {
      rating: 3,
      count: 2,
      items: [
        { itemId: "item-1", rating: 3, previousRating: null },
        { itemId: "item-2", rating: 3, previousRating: null }
      ],
      clientId: "another-client"
    });
    await flush();

    expect(library.queries()).toHaveLength(3);
    expect(library.queries()[2]).toMatchObject({ filterState: { onlyUnrated: true }, offset: 0, limit: 3 });
    expect(tileNames()).toEqual(["clip 3"]);
  });

  it("removed items reload the loaded window in one request", async () => {
    const { page, library } = await mountLibrary(libraryItems(4));
    await openLibrary();
    expect(library.queries()).toHaveLength(1);

    library.items = [library.items[1]!, library.items[3]!];
    page.stream().emit("itemsRemoved", 2, { itemIds: ["item-1", "item-3"] });
    await gathered();

    expect(library.queries()).toHaveLength(2);
    expect(library.queries()[1]).toMatchObject({ offset: 0, limit: 4 });
    expect(tileNames()).toEqual(["clip 2", "clip 4"]);
    expect(countLine()).toBe("2 / 2 shown");
  });

  it("a tag event on a loaded tile reloads the window under a tag filter", async () => {
    const { page, library } = await mountLibrary(libraryItems(3, { tagIds: ["t-beach"] }), (server) => {
      server.on("GET", "/api/presets", () => json([BEACH_PRESET]));
    });
    await pickPreset("preset-beach");
    await openLibrary();
    expect(library.queries()).toHaveLength(2);

    library.items = library.items.slice(1);
    page.stream().emit("itemTagsChanged", 2, {
      resolvedItemIds: ["item-1"],
      addedTagIds: [],
      removedTagIds: ["t-beach"]
    });
    await flush();

    expect(library.queries()).toHaveLength(3);
    expect(library.queries()[2]).toMatchObject({ filterState: { includedTagIds: ["t-beach"] }, offset: 0, limit: 3 });
    expect(tileNames()).toEqual(["clip 2", "clip 3"]);
  });
});

describe("tile patching", () => {
  /** What the grid's rows changed while `emit`'s event was handled. */
  async function gridChangesBy(emit: () => void): Promise<MutationRecord[]> {
    const records: MutationRecord[] = [];
    const observer = new MutationObserver((list) => records.push(...list));
    observer.observe(overlay().querySelector(".library-grid-rows")!, { subtree: true, childList: true, attributes: true, characterData: true });
    emit();
    await flush();
    records.push(...observer.takeRecords());
    observer.disconnect();
    return records;
  }

  // Without the Blacklisted filter, so blacklisting a tile patches it rather than reloading the window.
  const EVERYTHING_PRESET = {
    id: "preset-everything",
    kind: "filter" as const,
    name: "Everything",
    filterState: { blacklistedMode: "off", includedTagIds: [], excludedTagIds: [], includedSourceIds: [] }
  };

  it("a favorite or blacklist event changes only that tile, and playback, tag, and rating events change no tile", async () => {
    const { page, library } = await mountLibrary(libraryItems(30, { hasThumbnail: true, thumbnailVersion: "v1" }), (server) => {
      server.on("GET", "/api/presets", () => json([EVERYTHING_PRESET]));
    });
    await pickPreset("preset-everything");
    await openLibrary();
    const queries = library.queries().length;
    const tiles = Array.from(overlay().querySelectorAll<HTMLElement>(".library-grid-tile"));
    expect(tiles.length).toBe(30);
    const onlyIn = (records: MutationRecord[], itemId: string) =>
      records.length > 0 && records.every((record) => tile(itemId)!.contains(record.target));

    const favorited = await gridChangesBy(() =>
      page.stream().emit("itemStateChanged", 2, { itemId: "item-3", isFavorite: true, isBlacklisted: false })
    );
    expect(onlyIn(favorited, "item-3")).toBe(true);
    expect(tile("item-3")!.querySelector(".library-grid-tile-badge")?.textContent).toBe("favorite");

    const blacklisted = await gridChangesBy(() =>
      page.stream().emit("itemStateChanged", 3, { itemId: "item-4", isFavorite: false, isBlacklisted: true })
    );
    expect(onlyIn(blacklisted, "item-4")).toBe(true);
    expect(tile("item-4")!.querySelector(".library-grid-tile-badge")?.textContent).toBe("thumb_down");

    const played = await gridChangesBy(() =>
      page.stream().emit("playbackRecorded", 4, { itemId: "item-5", playCount: 4, lastPlayedUtc: "2026-10-07T00:00:00Z" })
    );
    const tagged = await gridChangesBy(() =>
      page.stream().emit("itemTagsChanged", 5, { resolvedItemIds: ["item-6"], addedTagIds: ["t-beach"], removedTagIds: [] })
    );
    const rated = await gridChangesBy(() =>
      page.stream().emit("itemRatingChanged", 6, { itemId: "item-7", path: "C:\\media\\clip 7.mp4", rating: 4, previousRating: null, clientId: "another-client" })
    );
    expect(played).toHaveLength(0);
    expect(tagged).toHaveLength(0);
    expect(rated).toHaveLength(0);

    expect(library.queries()).toHaveLength(queries);
    const after = Array.from(overlay().querySelectorAll<HTMLElement>(".library-grid-tile"));
    expect(after).toHaveLength(tiles.length);
    after.forEach((element, index) => expect(element).toBe(tiles[index]));
  });

  it("a resume position event adds, changes, and removes only that tile's bar, reading nothing again, and the tile follows it while the Library tab is closed", async () => {
    const { page, library } = await mountLibrary([
      libraryItem(1, { resumePosition: { positionSeconds: 15, durationSeconds: 60 } }),
      libraryItem(2),
      libraryItem(3)
    ]);
    await openLibrary();
    const queries = library.queries().length;
    const barWidth = (itemId: string) => tile(itemId)!.querySelector<HTMLElement>(".library-grid-tile-resume")?.style.width ?? null;
    expect([barWidth("item-1"), barWidth("item-2"), barWidth("item-3")]).toEqual(["25%", null, null]);
    const onlyIn = (records: MutationRecord[], itemId: string) =>
      records.length > 0 && records.every((record) => tile(itemId)!.contains(record.target));

    const added = await gridChangesBy(() =>
      page.stream().emit("resumePositionChanged", 2, { itemId: "item-2", position: { positionSeconds: 30, durationSeconds: 60 } })
    );
    expect(onlyIn(added, "item-2")).toBe(true);
    const changed = await gridChangesBy(() =>
      page.stream().emit("resumePositionChanged", 3, { itemId: "item-1", position: { positionSeconds: 45, durationSeconds: 60 } })
    );
    expect(onlyIn(changed, "item-1")).toBe(true);
    expect([barWidth("item-1"), barWidth("item-2"), barWidth("item-3")]).toEqual(["75%", "50%", null]);

    await closeLibrary();
    page.stream().emit("resumePositionChanged", 4, { itemId: "item-1", position: null });
    await flush();
    await openLibrary();
    expect([barWidth("item-1"), barWidth("item-2"), barWidth("item-3")]).toEqual([null, "50%", null]);
    expect(library.queries()).toHaveLength(queries);
  });

  it("Clear resume points… on any device drops the cleared tiles' bars, reading nothing again", async () => {
    const place = { positionSeconds: 15, durationSeconds: 60 };
    const { page, library } = await mountLibrary([
      libraryItem(1, { resumePosition: place }),
      libraryItem(2, { resumePosition: place }),
      libraryItem(3, { resumePosition: place })
    ]);
    await openLibrary();
    const queries = library.queries().length;
    const bars = () => ["item-1", "item-2", "item-3"].map((itemId) => tile(itemId)!.querySelector(".library-grid-tile-resume") !== null);

    page.stream().emit("resumePositionsCleared", 2, { itemIds: ["item-1", "item-3", "item-9"] });
    await flush();

    expect(bars()).toEqual([false, true, false]);
    expect(library.queries()).toHaveLength(queries);
  });
});

describe("dragging a tile", () => {
  /** A mouse pressed on `element`, moved by `dx` pixels, and let go there, with the click a browser sends. */
  async function slide(element: HTMLElement, dx: number): Promise<void> {
    fireEvent.pointerDown(element, { pointerId: 1, pointerType: "mouse", isPrimary: true, button: 0, clientX: 50, clientY: 50 });
    fireEvent.pointerMove(document, { pointerId: 1, pointerType: "mouse", clientX: 50 + dx, clientY: 50 });
    fireEvent.pointerUp(document, { pointerId: 1, pointerType: "mouse", button: 0, clientX: 50 + dx, clientY: 50 });
    fireEvent.click(element);
    await flush();
  }

  it("plays nothing for a tile dragged by mouse and dropped on the grid, its copy gone", async () => {
    const { server } = await mountLibrary(libraryItems(2));
    await openLibrary();

    await slide(tile("item-1")!, 60);

    expect([server.sessionStarts("item-1"), document.querySelector(".tile-drag-ghost")]).toEqual([[], null]);
  });

  it("still plays a tile whose click slid less than the start distance", async () => {
    const { server } = await mountLibrary(libraryItems(2), (fake) => fake.onSession("item-1", () => sessionAnswer(playResponse(1))));
    await openLibrary();

    await slide(tile("item-1")!, 4);

    expect(server.sessionStarts("item-1")).toHaveLength(1);
  });

  it("keeps a tile's menu still being read from opening when a mouse drags the tile", async () => {
    // A loaded tile's menu reads only the source list, the first time a menu needs it.
    const held: Array<() => void> = [];
    const { server } = await mountLibrary(libraryItems(2), (fake) => {
      fake.on("GET", "/api/sources", () => new Promise<Response>((resolve) => held.push(() => resolve(json([])))));
    });
    await openLibrary();

    rightClick(tile("item-1")!, 50, 50);
    await flush();
    expect([server.requests("GET", "/api/sources").length, contextMenuShown()]).toEqual([1, null]);
    fireEvent.pointerDown(tile("item-1")!, { pointerId: 1, pointerType: "mouse", isPrimary: true, button: 0, clientX: 50, clientY: 50 });
    fireEvent.pointerMove(document, { pointerId: 1, pointerType: "mouse", clientX: 110, clientY: 50 });
    for (const answer of held) answer();
    await flush();
    expect(contextMenuShown()).toBeNull();
    fireEvent.pointerUp(document, { pointerId: 1, pointerType: "mouse", button: 0, clientX: 110, clientY: 50 });
  });

  describe("by touch", () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    /** Where each finger goes down. */
    const AT = { x: 50, y: 50 };

    function fingerDown(element: HTMLElement): void {
      fireEvent.pointerDown(element, { pointerId: 1, pointerType: "touch", isPrimary: true, button: 0, clientX: AT.x, clientY: AT.y });
    }

    function fingerTo(x: number, y: number): void {
      fireEvent.pointerMove(document, { pointerId: 1, pointerType: "touch", clientX: x, clientY: y });
    }

    function fingerUp(x: number, y: number): void {
      fireEvent.pointerUp(document, { pointerId: 1, pointerType: "touch", button: 0, clientX: x, clientY: y });
    }

    /** A finger's move over the grid as the browser sends it to scroll: answers whether the scroll goes ahead. */
    function scrolls(): boolean {
      const target = gridScroll();
      const touches = [new Touch({ identifier: 1, target, clientX: AT.x, clientY: AT.y + 20 })];
      const event = new TouchEvent("touchmove", { bubbles: true, cancelable: true, touches, changedTouches: touches });
      target.dispatchEvent(event);
      return !event.defaultPrevented;
    }

    function copy(): HTMLElement | null {
      return document.querySelector<HTMLElement>(".tile-drag-ghost");
    }

    it("lifts a tile on a finger's move after it rests for Drag hold, the grid not scrolling, and opens no menu", async () => {
      const { server } = await mountLibrary(libraryItems(2));
      await openLibrary();
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

      fingerDown(tile("item-1")!);
      await vi.advanceTimersByTimeAsync(49);
      expect([scrolls(), copy()]).toEqual([true, null]);
      await vi.advanceTimersByTimeAsync(1);
      expect(scrolls()).toBe(false);
      fingerTo(AT.x, AT.y + 8);
      expect([copy() !== null, scrolls()]).toEqual([true, false]);
      await vi.advanceTimersByTimeAsync(1000);
      expect(contextMenuShown()).toBeNull();

      fingerUp(AT.x, AT.y + 40);
      await flush();
      expect([copy(), scrolls(), server.sessionStarts("item-1")]).toEqual([null, true, []]);
    });

    it("plays a tile a finger taps, though it rests past Drag hold before lifting", async () => {
      const { server } = await mountLibrary(libraryItems(2));
      await openLibrary();
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

      fingerDown(tile("item-1")!);
      await vi.advanceTimersByTimeAsync(100);
      fingerUp(AT.x, AT.y);
      fireEvent.click(tile("item-1")!, { clientX: AT.x, clientY: AT.y });
      await flush();

      expect([copy(), server.sessionStarts("item-1").length]).toEqual([null, 1]);
    });

    it("lets a finger that moves before Drag hold scroll, lifting nothing and opening no menu", async () => {
      await mountLibrary(libraryItems(2));
      await openLibrary();
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

      fingerDown(tile("item-1")!);
      await vi.advanceTimersByTimeAsync(49);
      fingerTo(AT.x, AT.y + 8);
      await vi.advanceTimersByTimeAsync(1000);
      fingerTo(AT.x, AT.y + 40);

      expect([copy(), scrolls(), contextMenuShown()]).toEqual([null, true, null]);
      fingerUp(AT.x, AT.y + 40);
    });

    it("opens a tile's menu after the profile's Menu hold, and with Drag hold past it, lifts the tile on a move after the menu opens, which closes", async () => {
      keepSetting(MENU_HOLD_KEY, 800);
      keepSetting(DRAG_HOLD_KEY, 1000);
      await mountLibrary(libraryItems(2));
      await openLibrary();
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

      fingerDown(tile("item-1")!);
      await vi.advanceTimersByTimeAsync(799);
      expect(contextMenuShown()).toBeNull();
      await vi.advanceTimersByTimeAsync(1);
      await flush();
      expect([contextMenuShown() !== null, scrolls()]).toEqual([true, false]);
      fingerTo(AT.x, AT.y + 8);
      await flush();

      expect([contextMenuShown(), copy() !== null]).toEqual([null, true]);
      fingerUp(AT.x, AT.y + 8);
    });

    it("keeps a tile's menu from opening once a finger's drag starts before its read answers, with Drag hold as long as Menu hold", async () => {
      keepSetting(DRAG_HOLD_KEY, DEFAULT_MENU_HOLD_MS);
      // A loaded tile's menu reads only the source list, the first time a menu needs it.
      const held: Array<() => void> = [];
      const { server } = await mountLibrary(libraryItems(2), (fake) => {
        fake.on("GET", "/api/sources", () => new Promise<Response>((resolve) => held.push(() => resolve(json([])))));
      });
      await openLibrary();
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

      fingerDown(tile("item-1")!);
      await vi.advanceTimersByTimeAsync(DEFAULT_MENU_HOLD_MS);
      await flush();
      expect([server.requests("GET", "/api/sources").length, contextMenuShown()]).toEqual([1, null]);
      fingerTo(AT.x, AT.y + 8);
      for (const answer of held) answer();
      await flush();

      expect([contextMenuShown(), copy() !== null]).toEqual([null, true]);
      fingerUp(AT.x, AT.y + 8);
    });

    it("drags nothing when a second finger joins, as a pinch's does, whether before or after Drag hold", async () => {
      await mountLibrary(libraryItems(2));
      await openLibrary();
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

      for (const secondAt of [10, 60]) {
        fingerDown(tile("item-1")!);
        await vi.advanceTimersByTimeAsync(secondAt);
        fireEvent.pointerDown(tile("item-2")!, { pointerId: 2, pointerType: "touch", isPrimary: false, button: 0, clientX: AT.x + 100, clientY: AT.y });
        await vi.advanceTimersByTimeAsync(100);
        fingerTo(AT.x - 20, AT.y);
        fireEvent.pointerMove(document, { pointerId: 2, pointerType: "touch", clientX: AT.x + 120, clientY: AT.y });

        expect(copy()).toBeNull();
        fireEvent.pointerUp(document, { pointerId: 2, pointerType: "touch", button: 0, clientX: AT.x + 120, clientY: AT.y });
        fingerUp(AT.x - 20, AT.y);
        await flush();
      }
    });

    it("drags nothing for a second finger, which pinches", async () => {
      await mountLibrary(libraryItems(2));
      await openLibrary();
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

      fireEvent.pointerDown(tile("item-2")!, { pointerId: 2, pointerType: "touch", isPrimary: false, button: 0, clientX: AT.x, clientY: AT.y });
      await vi.advanceTimersByTimeAsync(1000);
      fireEvent.pointerMove(document, { pointerId: 2, pointerType: "touch", clientX: AT.x, clientY: AT.y + 40 });

      expect([copy(), scrolls()]).toEqual([null, true]);
      fireEvent.pointerUp(document, { pointerId: 2, pointerType: "touch", button: 0, clientX: AT.x, clientY: AT.y + 40 });
    });
  });
});

describe("playing a tile", () => {
  it("a tile whose file the server can't read says it couldn't load, for a video and a photo", async () => {
    useOverlayWidth();
    const { server } = await mountLibrary([libraryItem(1), libraryItem(2, { mediaType: 1 })], (fake) => {
      for (const itemId of ["item-1", "item-2"]) {
        fake.onSession(itemId, () => json({ error: "Media can't be read: C:\\media\\clip.mp4", code: "play_media_unreadable" }, 503));
      }
    });
    await openLibrary();

    for (const [itemId, kind] of [
      ["item-1", "video"],
      ["item-2", "photo"]
    ]) {
      await click(tile(itemId)!);
      expect(openNotices()).toEqual([`This ${kind} couldn't load. The server may be waiting on a slow or disconnected drive or share.`]);
      expect(isOpen()).toBe(true);
      await closeNotices();
    }
    await waitFor(() =>
      expect(server.logLines()).toContain("playback=library-play-failed attempt=0 hasCurrent=false statusCode=503 code=play_media_unreadable")
    );
    // The server's text names the file, so the log keeps one line for the refusal.
    expect(server.logLines().some((line) => line.includes("clip.mp4"))).toBe(false);
  });

  it("a tile the server cannot play leaves the overlay open and says why in the notice", async () => {
    useOverlayWidth();
    const replies: Response[] = [];
    const { server } = await mountLibrary(libraryItems(3), (fake) => {
      fake.onSession("item-1", () => replies.shift()!);
    });
    await openLibrary();

    const cases: Array<[Response, string]> = [
      [json({ error: "Not found", code: "play_item_not_found" }, 404), "Media not found. The file may have moved or been deleted."],
      [json({ error: "Unavailable", code: "play_item_unavailable" }, 409), "This item is unavailable."],
      [json({ error: "Unsupported" }, 415), "This file type is not supported."],
      [json({ error: "Disk C:\\media is offline" }, 500), "Playback failed: Disk C:\\media is offline"],
      [json({}, 500), "Playback failed."],
      [
        new Response("<html>Bad gateway</html>", { status: 200, headers: { "Content-Type": "text/html" } }),
        "Playback failed: The server sent an unexpected response."
      ]
    ];
    for (const [reply, message] of cases) {
      replies.push(reply);
      await click(tile("item-1")!);
      expect(openNotices()).toEqual([message]);
      // The player's indicator shows nothing.
      expect(indicatorState()).toBeNull();
      expect(isOpen()).toBe(true);
      await closeNotices();
    }

    await waitFor(() =>
      expect(server.logLines()).toContain("playback=library-play-failed attempt=0 hasCurrent=false statusCode=404 code=play_item_not_found")
    );
    expect(server.logLines()).toContain("playback=library-play-failed attempt=0 hasCurrent=false statusCode=415 code=none");
    expect(server.logLines()).toEqual(
      expect.arrayContaining([
        statusLogLine("Playback failed (HTTP 404).", null, 0),
        statusLogLine("Playback failed (HTTP 500).", null, 0),
        statusLogLine("Playback failed: The server sent an unexpected response (text/html).", null, 0)
      ])
    );
    expect(server.logLines().some((line) => line.includes("media"))).toBe(false);
    expect(video().getAttribute("src")).toBeNull();
  });

  it("an unauthorized play shows only the pairing prompt, and still relays its line", async () => {
    const { server } = await mountLibrary(libraryItems(3), (fake) => {
      fake.onSession("item-1", () => status(401));
    });
    await openLibrary();

    await click(tile("item-1")!);

    expect((document.getElementById("pair-section") as HTMLElement).style.display).toBe("flex");
    expect(screen.queryByText("Unauthorized. Pair first.")).toBeNull();
    expect(openNotices()).toEqual([]);
    await waitFor(() => expect(server.logLines()).toContain(unauthorizedLogLine("POST /api/playback/sessions")));
    await settle();
    expect(server.logLines()).not.toContain(statusLogLine("Unauthorized. Pair first.", null, 0));
    expect(server.logLines().some((line) => line.includes("item-1"))).toBe(false);
  });

  it("a second activation while a play is loading is ignored", async () => {
    useOverlayWidth();
    let answer: () => void = () => {};
    const { server } = await mountLibrary(libraryItems(3), (fake) => {
      fake.onSession("item-1", async () => {
        await new Promise<void>((resolve) => {
          answer = resolve;
        });
        return sessionAnswer(playResponse(1));
      });
      fake.onSession("item-2", () => sessionAnswer(playResponse(2)));
    });
    await openLibrary();

    await click(tile("item-1")!);
    await click(tile("item-1")!);
    await click(tile("item-2")!);
    expect(server.sessionStarts("item-1")).toHaveLength(1);
    expect(server.sessionStarts("item-2")).toHaveLength(0);
    // The play waits, so after half a second the player's indicator says Loading….
    await waitFor(() => expect(indicatorState()).toBe("loading"));

    answer();
    await flush();
    expect(video().src).toBe(`${API_BASE_URL}/api/media/item-1?token=t`);
    expect(isOpen()).toBe(false);
    // The video plays, which ends the one loading period.
    await waitFor(() => expect(indicatorState()).toBeNull());
  });

  it("plays a tile chosen while a random pick waits, though the pick answers before the tile's play", async () => {
    let answerPick: () => void = () => {};
    let answerPlay: () => void = () => {};
    const { server } = await mountLibrary(libraryItems(3), (fake) => {
      fake.on("POST", "/api/random", async () => {
        await new Promise<void>((resolve) => {
          answerPick = resolve;
        });
        return randomAnswer(playResponse(2));
      });
      fake.onSession("item-1", async () => {
        await new Promise<void>((resolve) => {
          answerPlay = resolve;
        });
        return sessionAnswer(playResponse(1));
      });
    });
    await openLibrary();

    await click(document.getElementById("random-btn")!);
    await click(tile("item-1")!);
    expect(server.sessionStarts("item-1")).toHaveLength(1);

    answerPick();
    await flush();
    expect(video().src).not.toContain("item-2");
    answerPlay();
    await flush();
    expect(video().src).toBe(`${API_BASE_URL}/api/media/item-1?token=t`);
  });

  it.each(["Failed to fetch", "Load failed", "NetworkError when attempting to fetch resource."])(
    "a play that cannot reach the server, which the browser calls %j, says so in the notice and leaves the overlay open",
    async (wording) => {
      useOverlayWidth();
      const { server } = await mountLibrary(libraryItems(3), (fake) => {
        fake.onSession("item-1", () => {
          throw new TypeError(wording);
        });
      });
      await openLibrary();

      await click(tile("item-1")!);

      expect(openNotices()).toEqual(["Playback failed: Couldn't reach the server."]);
      expect(isOpen()).toBe(true);
      await waitFor(() =>
        expect(server.logLines()).toEqual(
          expect.arrayContaining([
            "playback=library-play-error attempt=0 hasCurrent=false message=Couldn't reach the server.",
            statusLogLine("Playback failed: Couldn't reach the server.", null, 0)
          ])
        )
      );
    }
  );
});

describe("tiles", () => {
  it("show their names as text, thumbnails at their version, and favorite and blacklist badges", async () => {
    await mountLibrary([
      libraryItem(1, { fileName: "<b>bold</b> clip.mp4" }),
      libraryItem(2, { hasThumbnail: true, thumbnailVersion: "v7" }),
      libraryItem(3, { isFavorite: true, isBlacklisted: true })
    ]);
    await openLibrary();

    expect(within(overlay()).getByText("<b>bold</b> clip")).toBeTruthy();
    expect(body().querySelector("b")).toBeNull();
    expect(tile("item-1")?.querySelector("img")).toBeNull();
    expect(tile("item-2")?.querySelector("img")?.getAttribute("src")).toBe(`${API_BASE_URL}/api/thumbnail/item-2?v=v7`);
    expect(tile("item-2")?.querySelector(".library-grid-tile-badge")).toBeNull();
    expect(tile("item-3")?.querySelector(".library-grid-tile-badge")?.textContent).toBe("favoritethumb_down");
  });

  it("add no browser storage keys while browsing and playing, besides the device's own, and not the search", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await mountLibrary(libraryItems(3), (fake) => {
      fake.onSession("item-1", () => sessionAnswer(playResponse(1)));
    });
    await openLibrary();

    fireEvent.input(searchBox(), { target: { value: "clip" } });
    await vi.advanceTimersByTimeAsync(300);
    fireEvent.change(sortSelect(), { target: { value: "DateAdded" } });
    await click(directionButton());
    await closeLibrary();
    await openLibrary();
    await click(tile("item-1")!);

    // The first profile list keeps the default profile as the device's active one.
    expect(storageKeys(localStorage)).toEqual(["rr_clientId", "rr_device.library.sort", "rr_device.panel.layout", "rr_device.profiles.active"]);
    expect(storageKeys(sessionStorage)).toEqual(["rr_sessionId"]);
  });
});

/** The Library tab's controls and Filters line, which collapse together. */
function controls(): HTMLElement {
  return document.getElementById("library-controls") as HTMLElement;
}

function filtersLine(): HTMLButtonElement {
  return document.getElementById("library-filter-summary") as HTMLButtonElement;
}

function randomLine(): HTMLButtonElement {
  return document.getElementById("library-random-line") as HTMLButtonElement;
}

/** The preset dropdown's entries, by their labels. */
function presetLabels(): string[] {
  return Array.from(presetSelect().options).map((option) => option.textContent ?? "");
}

/** A Filters or Random line's text, its label included, before the chevron at its end. */
function lineText(line: HTMLButtonElement): string {
  return line.querySelector(".library-line-text")?.textContent ?? "";
}

function collapseButton(): HTMLButtonElement {
  return document.getElementById("library-controls-toggle") as HTMLButtonElement;
}

/** The gap the grid set between its tiles, across a row and between rows. */
function tileGapShown(): number {
  return Number.parseFloat(overlay().querySelector<HTMLElement>(".library-grid-rows")!.style.getPropertyValue("--library-grid-gap"));
}

/** The tiles' row heights and widths as the grid laid them out, gaps included. */
function rowLayout(): Array<{ height: number; width: number }> {
  const gap = tileGapShown();
  return Array.from(overlay().querySelectorAll<HTMLElement>(".library-grid-row")).map((row) => {
    const tiles = Array.from(row.querySelectorAll<HTMLElement>(".library-grid-tile"));
    const width = tiles.reduce((sum, tile) => sum + Number.parseFloat(tile.style.width), 0) + gap * (tiles.length - 1);
    return { height: Number.parseFloat(row.style.height), width };
  });
}

/**
 * The width the grid lays its rows out to: the scroller's, less the right padding that keeps the tiles clear of a
 * scrollbar in the tab's margin. happy-dom lays nothing out, so a stubbed width doesn't grow as the scroller reaches into
 * the margin, as a browser's does.
 */
function rowsWidth(scrollerWidth: number): number {
  return scrollerWidth - Number.parseFloat(gridScroll().style.paddingRight || "0");
}

/** Unmounts the page and mounts it again with what this device remembers, as a page refresh does. */
async function refresh(
  page: MountedPage,
  items: LibraryRow[],
  setup: (server: FakeServer, library: FakeLibrary) => void = () => {}
): Promise<LibraryPage> {
  page.unmount();
  return mountLibrary(items, setup);
}

const RICH_PRESET = {
  id: "preset-rich",
  kind: "filter" as const,
  name: "Rich",
  filterState: {
    favoritesMode: "only",
    blacklistedMode: "excluded",
    onlyNeverPlayed: true,
    mediaTypeFilter: 2,
    minDuration: "00:01:30",
    includedTagIds: ["t-beach", "t-sunset"],
    excludedTagIds: ["t-rain"],
    includedSourceIds: []
  }
};

const BLACKLISTED_ONLY_PRESET = {
  id: "preset-blacklisted",
  kind: "filter" as const,
  name: "Blacklisted",
  filterState: { blacklistedMode: "only", includedTagIds: [], excludedTagIds: [], includedSourceIds: [] }
};

const ONE_SOURCE_PRESET = {
  id: "preset-one-source",
  kind: "filter" as const,
  name: "Movies",
  filterState: { includedTagIds: [], excludedTagIds: [], includedSourceIds: ["source-1"] }
};

const SOURCES = [
  { id: "source-1", rootPath: "C:\\media\\movies", displayName: "Movies", isEnabled: true },
  { id: "source-2", rootPath: "C:\\media\\photos", displayName: "Photos", isEnabled: true },
  { id: "source-3", rootPath: "C:\\media\\archive", displayName: "Archive", isEnabled: false }
];


describe("controls", () => {
  it("show Choose preset and Sort as their only dropdowns", async () => {
    await mountLibrary(libraryItems(3));
    await openLibrary();

    expect(within(controls()).getByRole("combobox", { name: "Choose preset" })).toBe(presetSelect());
    expect(within(controls()).getByRole("combobox", { name: "Sort library" })).toBe(sortSelect());
    expect(overlay().querySelectorAll("select")).toHaveLength(2);
    expect(controlsShown()).toBe(true);
  });

  it("put the preset and search in one row from a panel about 546 px wide, and stack them narrower", async () => {
    await mountLibrary(libraryItems(3));
    await openLibrary();
    const field = presetSelect().parentElement!;
    const pair = field.parentElement!;
    expect(field.classList.contains("library-preset-field")).toBe(true);
    expect(pair.classList.contains("library-controls-pair")).toBe(true);
    expect(searchBox().parentElement).toBe(pair);

    // happy-dom doesn't apply container queries (measured), so the rule's text stands in for the layout.
    const stylesheet = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "../../styles.css"), "utf8");
    expect(stylesheet).toMatch(/\.library-controls \{\s*container: library-controls \/ inline-size;/);
    expect(stylesheet).toMatch(
      /@container library-controls \(min-width: 520px\) \{\s*\.library-controls-pair \{\s*flex-direction: row;\s*\}\s*\.library-controls-pair > \* \{\s*flex: 1 1 0;\s*min-width: 0;\s*\}\s*\}/
    );
    expect(stylesheet).toMatch(/\.library-controls-pair \{\s*display: flex;\s*flex-direction: column;/);
  });

  it("collapse and expand together with the Filters line and the Random line, say which, and stay collapsed after a page refresh", async () => {
    useStylesheet();
    const { page } = await mountLibrary(libraryItems(3), (server) => {
      server.on("GET", "/api/presets", () => json([ALL_FAVORITES_PRESET]));
    });
    await openLibrary();
    await pickPreset("preset-favorites");
    expect(currentStyle(filtersLine()).display).not.toBe("none");
    expect(currentStyle(randomLine()).display).not.toBe("none");
    expect(collapseButton().title).toBe("Hide controls & filters");
    expect(collapseButton().getAttribute("aria-label")).toBe("Hide library controls and filters");
    expect(collapseButton().textContent).toBe("unfold_less");

    await click(collapseButton());
    expect(currentStyle(controls()).display).toBe("none");
    expect(currentStyle(filtersLine()).display).toBe("none");
    expect(currentStyle(randomLine()).display).toBe("none");
    expect(collapseButton().title).toBe("Show controls & filters");
    expect(collapseButton().getAttribute("aria-label")).toBe("Show library controls and filters");
    expect(collapseButton().textContent).toBe("unfold_more");

    await refresh(page, libraryItems(3), (server) => {
      server.on("GET", "/api/presets", () => json([ALL_FAVORITES_PRESET]));
    });
    await openLibrary();
    expect(currentStyle(controls()).display).toBe("none");
    expect(currentStyle(filtersLine()).display).toBe("none");
    expect(currentStyle(randomLine()).display).toBe("none");

    await click(collapseButton());
    expect(currentStyle(controls()).display).not.toBe("none");
    expect(currentStyle(filtersLine()).display).not.toBe("none");
    expect(currentStyle(randomLine()).display).not.toBe("none");
    expect(collapseButton().title).toBe("Hide controls & filters");
  });

  it("show a Preset: label in the preset dropdown's left padding, before the name the dropdown draws", async () => {
    useStylesheet();
    // happy-dom lays nothing out, so the label's width the field makes room for is stubbed.
    const measure = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      return new DOMRect(0, 0, this.classList.contains("library-preset-label") ? 52 : 0, 0);
    });
    try {
      await mountLibrary(libraryItems(3), (server) => {
        server.on("GET", "/api/presets", () => json([ALL_FAVORITES_PRESET]));
      });
      await openLibrary();
    } finally {
      measure.mockRestore();
    }
    const field = presetSelect().parentElement!;
    const label = field.querySelector<HTMLElement>(".library-preset-label")!;
    expect(label.textContent).toBe("Preset:");
    expect(field.style.getPropertyValue("--preset-label-width")).toBe("52px");
    const style = currentStyle(label);
    expect([style.position, style.left, style.pointerEvents]).toEqual(["absolute", "11px", "none"]);
    expect(style.opacity).not.toBe("0.5");
    // The dropdown draws the chosen name after the label, in its padding, and its options keep their plain names.
    expect(stylesheetText()).toMatch(/\.library-preset-field > \.ctl \{[^}]*padding-left: calc\(14px \+ var\(--preset-label-width, 3\.75em\)\);/);
    expect(Array.from(presetSelect().options).map((option) => option.textContent)).toEqual(["Default", "Favorites"]);
  });

  it("show a message in the preset dropdown after its Preset: label, which dims with the disabled dropdown", async () => {
    useStylesheet();
    await mountLibrary(libraryItems(3), (server) => {
      server.on("GET", "/api/presets", () => status(500));
    });
    await openLibrary();
    expect([presetSelect().disabled, selectedPresetLabel()]).toEqual([true, "Error loading presets"]);
    const label = presetSelect().parentElement!.querySelector(".library-preset-label")!;
    expect([currentStyle(presetSelect()).opacity, currentStyle(label).opacity]).toEqual(["0.45", "0.45"]);
  });

  it("give the preset dropdown, search, and Sort 16 px text, so iOS doesn't zoom in when one takes focus", async () => {
    useStylesheet();
    await mountLibrary(libraryItems(3));
    await openLibrary();
    expect([presetSelect(), searchBox(), sortSelect()].map((element) => currentStyle(element).fontSize)).toEqual(Array(3).fill("16px"));
  });

  it("cut the Filters and Random lines' text off with an ellipsis, and tint them on hover only where the device can hover", async () => {
    useStylesheet();
    await mountLibrary(libraryItems(3), (server) => {
      server.on("GET", "/api/presets", () => json([ALL_FAVORITES_PRESET]));
    });
    await openLibrary();
    await pickPreset("preset-favorites");
    for (const line of [filtersLine(), randomLine()]) {
      const textStyle = currentStyle(line.querySelector<HTMLElement>(".library-line-text")!);
      expect([textStyle.overflow, textStyle.textOverflow, textStyle.whiteSpace]).toEqual(["hidden", "ellipsis", "nowrap"]);
    }
    const css = stylesheetText();
    const hover = mediaBlocks(css, "(hover: hover)").join("\n").replace(/\s+/g, " ");
    expect(hover).toContain(".library-line:hover {");
    expect(outsideMedia(css, "(hover: hover)")).not.toMatch(/library-line[\w-]*:hover/);
    expect(outsideMedia(css, "(hover: hover)")).not.toMatch(/\.library-overlay button:hover/);
  });
});

describe("Filters line", () => {
  it("shows while a filter applies, naming each applied filter after a bold Filters:", async () => {
    await mountLibrary(libraryItems(3), (server) => {
      server.on("GET", "/api/presets", () => json([RICH_PRESET, BLACKLISTED_ONLY_PRESET]));
    });
    await openLibrary();
    expect(filtersLine().hidden).toBe(true);

    await pickPreset("preset-rich");
    expect(filtersLine().hidden).toBe(false);
    expect(filtersLine().querySelector("b")!.textContent).toBe("Filters: ");
    expect(lineText(filtersLine())).toBe("Filters: Favorites only · Only never played · Photos only · Min 01:30 · 2 tags · 1 tag excluded");

    await pickPreset("preset-blacklisted");
    expect(lineText(filtersLine())).toBe("Filters: Blacklisted only");

    // Blacklisted excluded is the default, which the line doesn't name.
    await pickPreset("");
    expect(filtersLine().hidden).toBe(true);
  });

  it("names Only unrated and the minimum rating in stars after the other Basic Filters options", async () => {
    await mountLibrary(libraryItems(3), (server) => {
      server.on("GET", "/api/presets", () =>
        json([
          UNRATED_PRESET,
          { id: "preset-good", kind: "filter" as const, name: "Good", filterState: { onlyBrowserPlayable: true, minRating: 3.5, mediaTypeFilter: 1 } },
          { id: "preset-any", kind: "filter" as const, name: "Any", filterState: { minRating: 1 } }
        ])
      );
    });
    await openLibrary();

    await pickPreset("preset-unrated");
    expect(lineText(filtersLine())).toBe("Filters: Only unrated");
    await pickPreset("preset-good");
    expect(lineText(filtersLine())).toBe("Filters: Only files this browser can play · Min 3.5 stars · Videos only");
    await pickPreset("preset-any");
    expect(lineText(filtersLine())).toBe("Filters: Min 1 star");
  });

  it("names the Added and Created ranges by their choice, after the durations and before the tags", async () => {
    const range = { from: "2026-01-03", to: "2026-03-31" };
    await mountLibrary(libraryItems(3), (server) => {
      server.on("GET", "/api/presets", () =>
        json([
          { id: "preset-recent", kind: "filter" as const, name: "Recent", filterState: { addedRange: "last30Days" } },
          { id: "preset-year", kind: "filter" as const, name: "Year", filterState: { maxDuration: "00:10:00", createdRange: "thisYear", addedRange: "last7Days", includedTagIds: ["t-beach"] } },
          { id: "preset-custom", kind: "filter" as const, name: "Custom", filterState: { addedRange: range, createdRange: "last90Days" } }
        ])
      );
    });
    await openLibrary();

    await pickPreset("preset-recent");
    expect(lineText(filtersLine())).toBe("Filters: Added in last 30 days");
    await pickPreset("preset-year");
    expect(lineText(filtersLine())).toBe("Filters: Max 10:00 · Added in last 7 days · Created this year · 1 tag");
    await pickPreset("preset-custom");
    // In the device's own date format, which Intl gives.
    const shown = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).formatRange(new Date(2026, 0, 3), new Date(2026, 2, 31));
    expect(lineText(filtersLine())).toBe(`Filters: Added ${shown} · Created in last 90 days`);
  });

  it("counts the chosen sources out of all the sources, loading them for a source filter", async () => {
    const { server } = await mountLibrary(libraryItems(3), (fake) => {
      fake.on("GET", "/api/presets", () => json([ONE_SOURCE_PRESET]));
      fake.on("GET", "/api/sources", () => json(SOURCES));
    });
    expect(server.requests("GET", "/api/sources")).toHaveLength(0);
    await openLibrary();

    await pickPreset("preset-one-source");
    await waitFor(() => expect(lineText(filtersLine())).toBe("Filters: 1 of 3 sources"));
    expect(server.requests("GET", "/api/sources")).toHaveLength(1);
  });

  it("counts only the tags the active profile shows, following a change to what it hides, while the default profile counts them all", async () => {
    const { page } = await mountLibrary(libraryItems(3), (server) => {
      server.on("GET", "/api/presets", () => json([RICH_PRESET]));
      server.on("GET", "/api/profiles", () => json(profileList([MAIN_PROFILE, { ...TRAVEL_PROFILE, hiddenTagIds: ["t-beach", "t-rain"] }])));
    });
    await openLibrary();
    await pickPreset("preset-rich");
    const rest = "Filters: Favorites only · Only never played · Photos only · Min 01:30";
    expect(lineText(filtersLine())).toBe(`${rest} · 2 tags · 1 tag excluded`);

    await chooseProfile("Travel");
    await pickPreset("preset-rich");
    expect(lineText(filtersLine())).toBe(`${rest} · 1 tag`);

    page.stream().emit("profilesChanged", 5, { ...profileList([MAIN_PROFILE, TRAVEL_PROFILE]), clientId: "another-client" });
    await flush();
    expect(lineText(filtersLine())).toBe(`${rest} · 2 tags · 1 tag excluded`);
  });

  it("loads the tag catalog as soon as the active profile hides a category, with nothing else asking for it", async () => {
    localStorage.setItem("rr_device.profiles.active", JSON.stringify({ id: TRAVEL_PROFILE.id, name: TRAVEL_PROFILE.name }));
    const { server } = await mountLibrary(libraryItems(3), (fake) => {
      fake.on("GET", "/api/profiles", () => json(profileList([MAIN_PROFILE, { ...TRAVEL_PROFILE, hiddenCategoryIds: ["sky"] }])));
      fake.on("POST", "/api/tag-editor/model", () => json({ categories: [], tags: [], tagCounts: [], itemCount: 0 }));
    });
    await waitFor(() => expect(server.requests("POST", "/api/tag-editor/model")).toHaveLength(1));
  });

  it("asks for no tag catalog while the active profile hides no category and nothing else asks for it", async () => {
    const { server } = await mountLibrary(libraryItems(3), (fake) => {
      fake.on("POST", "/api/tag-editor/model", () => json({ categories: [], tags: [], tagCounts: [], itemCount: 0 }));
    });
    await flush();
    expect(server.requests("POST", "/api/tag-editor/model")).toHaveLength(0);
  });

  it("leaves out the tags in a category the active profile hides", async () => {
    await mountLibrary(libraryItems(3), (fake) => {
      fake.on("GET", "/api/presets", () => json([RICH_PRESET]));
      fake.on("GET", "/api/profiles", () => json(profileList([MAIN_PROFILE, { ...TRAVEL_PROFILE, hiddenCategoryIds: ["sky"] }])));
      fake.on("POST", "/api/tag-editor/model", () =>
        json({
          categories: [{ id: "sky", name: "Sky", sortOrder: 0 }],
          tags: [{ id: "t-sunset", name: "Sunset", categoryId: "sky" }, { id: "t-rain", name: "Rain", categoryId: "sky" }, { id: "t-beach", name: "Beach", categoryId: "uncategorized" }],
          tagCounts: [],
          itemCount: 0
        })
      );
    });
    await openLibrary();
    await chooseProfile("Travel");
    await pickPreset("preset-rich");
    await waitFor(() => expect(lineText(filtersLine())).toBe("Filters: Favorites only · Only never played · Photos only · Min 01:30 · 1 tag"));
  });

  it("opens the Filter tab when tapped or clicked", async () => {
    await mountLibrary(libraryItems(3), (server) => {
      server.on("GET", "/api/presets", () => json([ALL_FAVORITES_PRESET]));
      server.on("GET", "/api/sources", () => json([]));
      server.on("POST", "/api/tag-editor/model", () => json({ categories: [], tags: [], tagCounts: [], itemCount: 0 }));
    });
    await openLibrary();
    await pickPreset("preset-favorites");
    expect(filtersLine().title).toBe("Open the Filter tab");

    await click(filtersLine());
    expect(isOpen()).toBe(false);
    expect((document.getElementById("panel-page-filter") as HTMLElement).hidden).toBe(false);
    expect(panelTab("Filter").getAttribute("aria-selected")).toBe("true");
  });
});

describe("Random line", () => {
  /** A tag catalog with People and Places, each with a tag, and Moods, without one. */
  const CATALOG = {
    categories: [
      { id: "places", name: "Places", sortOrder: 1 },
      { id: "people", name: "People", sortOrder: 0 },
      { id: "moods", name: "Moods", sortOrder: 2 }
    ],
    tags: [
      { id: "t-alice", name: "Alice", categoryId: "people" },
      { id: "t-beach", name: "Beach", categoryId: "places" }
    ],
    tagCounts: [],
    itemCount: 0
  };

  it("always shows, naming the options after a bold Random:, Shuffle and Spread by folder until they change", async () => {
    await mountLibrary(libraryItems(3));
    await openLibrary();
    expect(filtersLine().hidden).toBe(true);
    expect(randomLine().hidden).toBe(false);
    expect(randomLine().querySelector("b")!.textContent).toBe("Random: ");
    expect(lineText(randomLine())).toBe("Random: Shuffle · Spread by folder");
    expect(randomLine().title).toBe("Open the Randomization tab");
  });

  it("opens the Randomization tab when tapped or clicked", async () => {
    await mountLibrary(libraryItems(3));
    await openLibrary();

    await click(randomLine());
    expect(isOpen()).toBe(false);
    expect((document.getElementById("panel-page-randomization") as HTMLElement).hidden).toBe(false);
    expect(panelTab("Randomization").getAttribute("aria-selected")).toBe("true");
  });

  it("names the categories By category counts, in the tag catalog's order, loading the catalog once the server is ready", async () => {
    keepRandomOptions({
      shuffle: false,
      spreadByFolder: true,
      spreadByTags: true,
      tagSpread: "byCategory",
      spreadCategoryIds: ["places", "moods", "people"],
      favorLessPlayed: true,
      favorHigherRated: true
    });
    const { server } = await mountLibrary(libraryItems(3), (fake) => {
      fake.on("POST", "/api/tag-editor/model", () => json(CATALOG));
    });
    await openLibrary();
    await waitFor(() => expect(lineText(randomLine())).toBe("Random: Spread by folder, People, and Places · Favor less played and higher rated"));
    expect(server.requests("POST", "/api/tag-editor/model")).toHaveLength(1);
  });
});

describe("rows", () => {
  const MIXED = [
    { thumbnailWidth: 1920, thumbnailHeight: 1080 },
    { thumbnailWidth: 1080, thumbnailHeight: 1920 },
    { thumbnailWidth: 1200, thumbnailHeight: 900 },
    { thumbnailWidth: 3000, thumbnailHeight: 1000 },
    { thumbnailWidth: 800, thumbnailHeight: 800 }
  ];
  const items = Array.from({ length: 60 }, (_, index) => libraryItem(index + 1, MIXED[index % MIXED.length]));

  for (const [where, viewport, width] of [
    ["beside the player", { width: 1024, height: 768 }, 394],
    ["as the overlay", { width: 600, height: 800 }, 574]
  ] as const) {
    it(`fit the panel's width at 100 to 240 px high, ${where}`, async () => {
      setViewport(viewport);
      await mountLibrary(items, () => stubLayoutSize(width, 600));
      await openLibrary();
      expect(document.getElementById("fullscreen-stage")!.dataset.panelMode).toBe(where === "as the overlay" ? "overlay" : "merged");

      const rows = rowLayout();
      expect(rows.length).toBeGreaterThan(3);
      for (const row of rows) {
        expect(row.height).toBeGreaterThanOrEqual(100);
        expect(row.height).toBeLessThanOrEqual(240);
      }
      // Every row but the last fills the width; the last keeps its tiles' shapes at 160 px.
      for (const row of rows.slice(0, -1)) {
        expect(row.width).toBeCloseTo(rowsWidth(width), 5);
      }
      expect(rows.some((row) => Math.abs(row.height - 160) > 1)).toBe(true);
    });
  }
});

describe("tile icons and tooltip", () => {
  it("show the playing icon on the playing tile only, and move it to the next tile played", async () => {
    useStylesheet();
    const { server } = await mountLibrary(libraryItems(3), (fake) => {
      fake.onSession("item-1", () => sessionAnswer(playResponse(1)));
      fake.onSession("item-2", () => sessionAnswer(playResponse(2)));
    });
    await openLibrary();
    const ids = ["item-1", "item-2", "item-3"];
    // Restyling changes the page, which would wake waitFor again, so it waits for the class and reads styles after.
    const playingShown = () => ids.filter((id) => currentStyle(tile(id)!.querySelector(".library-grid-tile-playing")!).display === "flex");
    const playingMarked = () => ids.filter((id) => tile(id)!.classList.contains("is-playing"));
    expect(playingShown()).toEqual([]);

    await click(tile("item-1")!);
    await waitFor(() => expect(playingMarked()).toEqual(["item-1"]));
    expect(playingShown()).toEqual(["item-1"]);

    await click(tile("item-2")!);
    await waitFor(() => expect(playingMarked()).toEqual(["item-2"]));
    expect(playingShown()).toEqual(["item-2"]);
    expect(server.sessionStarts("item-2")).toHaveLength(1);

    // The tiles rendered again for a new order still mark it.
    await click(directionButton());
    await waitFor(() => expect(server.requests("POST", "/api/library/query").at(-1)!.body.sortDescending).toBe(true));
    await settle();
    expect(playingMarked()).toEqual(["item-2"]);
    expect(playingShown()).toEqual(["item-2"]);
  });

  it("show the file's name without the extension as the tile's tooltip, and on the tile", async () => {
    await mountLibrary(libraryItems(2));
    await openLibrary();
    expect(tile("item-1")!.title).toBe("clip 1");
    expect(tile("item-1")!.querySelector(".library-grid-tile-name")!.textContent).toBe("clip 1");
  });
});

/** A tile's check icon, found by its tooltip. */
function check(itemId: string): HTMLElement {
  return within(tile(itemId)!).getByTitle(/^(Select|Deselect)$/);
}

/** The selection bar, or null while not selecting. */
function selectionBar(): HTMLElement | null {
  return document.getElementById("library-selection-bar");
}

function barButton(name: "Select all" | "Clear selection" | "Selection actions"): HTMLButtonElement {
  return within(selectionBar()!).getByRole("button", { name, hidden: true }) as HTMLButtonElement;
}

/** The bar's parts, leaving out the menu's items: each button's name, or the count's text. */
function barParts(): string[] {
  return Array.from(selectionBar()!.querySelectorAll("button, .selection-count"))
    .filter((part) => !part.closest(".menu"))
    .map((part) => (part instanceof HTMLButtonElement ? part.getAttribute("aria-label") ?? "" : part.textContent ?? ""));
}

/** The selection bar's count, such as "1 / 3 selected". */
function selectedCountText(): string {
  return selectionBar()!.querySelector(".selection-count")!.textContent ?? "";
}

function selectionMenu(): HTMLElement {
  return document.getElementById("library-selection-menu") as HTMLElement;
}

/** The ids of the tiles shown selected, in grid order. */
function selectedTiles(): string[] {
  return Array.from(overlay().querySelectorAll<HTMLElement>(".library-grid-tile.is-selected")).map((tile) => tile.dataset.itemId!);
}

function selecting(): boolean {
  return overlay().classList.contains("is-selecting") && selectionBar() !== null;
}

/** A press outside what is open, which closes a menu. */
async function pressOutside(): Promise<void> {
  fireEvent.pointerDown(document.body, { pointerType: "mouse", pointerId: 1, isPrimary: true, button: 0 });
  await flush();
}

/** The text inside each `@media {query} { ... }` block of `css`. */
function mediaBlocks(css: string, query: string): string[] {
  const blocks: string[] = [];
  const opening = `@media ${query} {`;
  for (let start = css.indexOf(opening); start >= 0; start = css.indexOf(opening, start + 1)) {
    let depth = 1;
    let index = start + opening.length;
    while (depth > 0) {
      const char = css[index++];
      if (char === "{") depth++;
      if (char === "}") depth--;
    }
    blocks.push(css.slice(start + opening.length, index - 1));
  }
  return blocks;
}

/** `css` with its comments and the `@media {query}` blocks taken out. */
function outsideMedia(css: string, query: string): string {
  let rest = css.replace(/\/\*[\s\S]*?\*\//g, "");
  for (const block of mediaBlocks(rest, query)) {
    rest = rest.replace(block, "");
  }
  return rest;
}

describe("selection", () => {
  it("the check icon selects a tile and starts selection, showing every tile's icon and the bar", async () => {
    useStylesheet();
    const { server } = await mountLibrary(libraryItems(3));
    await openLibrary();
    expect(selectionBar()).toBeNull();
    expect(["item-1", "item-2", "item-3"].map((id) => currentStyle(check(id)).visibility)).toEqual(["hidden", "hidden", "hidden"]);
    expect(check("item-2").title).toBe("Select");

    await click(check("item-2").firstElementChild!);

    expect(server.requests("POST", "/api/playback/sessions")).toEqual([]);
    expect(selecting()).toBe(true);
    expect(selectedTiles()).toEqual(["item-2"]);
    expect(check("item-2").title).toBe("Deselect");
    expect(["item-1", "item-2", "item-3"].map((id) => currentStyle(check(id)).visibility)).toEqual(["visible", "visible", "visible"]);
    const [unselected, selected] = [currentStyle(check("item-1")), currentStyle(check("item-2"))];
    expect(selected.opacity).not.toBe(unselected.opacity);
    expect(selected.color).toBe(currentStyle(document.documentElement).getPropertyValue("--huggins-orange").trim());
    expect(unselected.color).not.toBe(selected.color);
    const media = (id: string) => currentStyle(tile(id)!.querySelector(".library-grid-tile-media")!);
    expect(media("item-2").getPropertyValue("inset")).not.toBe(media("item-1").getPropertyValue("inset"));

    expect(new Set(barParts())).toEqual(new Set(["Select all", "Clear selection", "1 / 3 selected", "Selection actions"]));
    const barButtons = Array.from(selectionBar()!.querySelectorAll("button")).filter((button) => !button.closest(".menu"));
    expect(new Set(barButtons.map((button) => button.title))).toEqual(new Set(["Select all", "Clear selection", "Selection actions"]));
  });

  it("shows a selected tile on a background the other tiles don't have, in both themes", async () => {
    useStylesheet();
    await mountLibrary(libraryItems(3));
    await openLibrary();
    await click(check("item-2"));

    const backgrounds = () => ["item-1", "item-2"].map((id) => currentStyle(tile(id)!).backgroundColor);
    expect(new Set(backgrounds()).size).toBe(2);
    document.documentElement.classList.add("theme-light");
    try {
      expect(new Set(backgrounds()).size).toBe(2);
    } finally {
      document.documentElement.classList.remove("theme-light");
    }
  });

  it("shows the check icon, and restyles the check and the thumbnail, on hover only where the device can hover", () => {
    const css = stylesheetText();
    const hover = mediaBlocks(css, "(hover: hover)").join("\n").replace(/\s+/g, " ");
    expect(hover).toContain(".select-host:hover .select-check { visibility: visible; }");
    expect(hover).toContain(".select-check:hover {");
    expect(hover).toContain(".library-grid-tile:hover .library-grid-tile-media {");
    expect(outsideMedia(css, "(hover: hover)")).not.toMatch(/(library-grid-tile|select)[\w-]*:hover/);
  });

  it("keeps a thumbnail from being dragged, so a long press opens its tile's menu rather than lifting the picture", () => {
    const rule = /\.library-grid-tile-image \{([^}]*)\}/.exec(stylesheetText())?.[1] ?? "";
    expect(rule).toContain("-webkit-user-drag: none;");
  });

  it("once selecting, a click or a Ctrl or Cmd+click adds or removes a tile, and Shift+click adds a range, highlighting no text", async () => {
    useStylesheet();
    const { server } = await mountLibrary(libraryItems(6));
    await openLibrary();
    expect(selectable(tile("item-1")!)).toBe(false);

    await click(check("item-2"));
    await click(tile("item-3")!);
    fireEvent.click(tile("item-4")!, { ctrlKey: true });
    fireEvent.click(tile("item-3")!, { metaKey: true });
    await flush();
    expect(selectedTiles()).toEqual(["item-2", "item-4"]);

    fireEvent.click(tile("item-6")!, { shiftKey: true });
    await flush();
    expect(selectedTiles()).toEqual(["item-2", "item-3", "item-4", "item-5", "item-6"]);
    expect(selectedCountText()).toBe("5 / 6 selected");
    expect(server.requests("POST", "/api/playback/sessions")).toEqual([]);
  });

  it("a Shift, Ctrl, or Cmd+click starts selection with its tile, a plain click plays, and deselecting the last tile ends it", async () => {
    useOverlayWidth();
    const { server } = await mountLibrary(libraryItems(3), (fake) => fake.startsSessionsFor(playResponse(3)));
    await openLibrary();

    for (const held of [{ shiftKey: true }, { ctrlKey: true }, { metaKey: true }]) {
      fireEvent.click(tile("item-1")!, held);
      await flush();
      expect([selecting(), selectedTiles(), isOpen()]).toEqual([true, ["item-1"], true]);
      await click(tile("item-1")!);
      expect([selecting(), selectedTiles()]).toEqual([false, []]);
    }
    expect(server.requests("POST", "/api/playback/sessions")).toEqual([]);

    await click(tile("item-3")!);
    await waitFor(() => expect(server.sessionStarts("item-3")).toHaveLength(1));
  });

  it("Clear selection ends selection", async () => {
    await mountLibrary(libraryItems(3));
    await openLibrary();
    await click(check("item-1"));
    await click(tile("item-2")!);

    await click(barButton("Clear selection"));
    expect([selecting(), selectedTiles()]).toEqual([false, []]);
  });

  it("Select all selects every item the search and filters match, loaded or not, and is then disabled", async () => {
    const { server } = await mountLibrary(libraryItems(1234));
    await openLibrary();
    expect(tile("item-1000")).toBeNull();
    await click(check("item-1"));
    expect([barButton("Select all").disabled, barButton("Select all").title]).toEqual([false, "Select all"]);

    await click(barButton("Select all"));

    expect(server.requests("POST", "/api/library/query-ids")).toHaveLength(1);
    expect(selectedCountText()).toBe(`${(1234).toLocaleString()} / ${(1234).toLocaleString()} selected`);
    expect(selectedTiles()).toEqual(Array.from(overlay().querySelectorAll<HTMLElement>(".library-grid-tile")).map((tile) => tile.dataset.itemId!));
    expect([barButton("Select all").disabled, barButton("Select all").title]).toEqual([true, "Everything is already selected"]);

    await click(tile("item-2")!);
    expect(selectedCountText()).toBe(`${(1233).toLocaleString()} / ${(1234).toLocaleString()} selected`);
    expect(barButton("Select all").disabled).toBe(false);
  });

  it("a search, filter, preset, or profile change ends selection, and a sort change keeps it", async () => {
    const { library } = await mountLibrary(libraryItems(3), (server) => {
      server.on("GET", "/api/presets", () => json([ALL_FAVORITES_PRESET]));
      server.on("GET", "/api/profiles", () => json(profileList([MAIN_PROFILE, KIDS_PROFILE])));
    });
    await openLibrary();
    await click(check("item-1"));

    fireEvent.change(sortSelect(), { target: { value: "LastPlayed" } });
    await click(directionButton());
    expect([selecting(), selectedTiles()]).toEqual([true, ["item-1"]]);

    fireEvent.input(searchBox(), { target: { value: "clip" } });
    await waitFor(() => expect(library.queries().at(-1)).toMatchObject({ search: "clip" }));
    expect(selecting()).toBe(false);

    await click(check("item-1"));
    await pickPreset("preset-favorites");
    expect(selecting()).toBe(false);

    // Kids starts on the default filter, so only the profile changes.
    await pickPreset("");
    await click(check("item-1"));
    await chooseProfile("Kids");
    expect(selecting()).toBe(false);
    await waitFor(() => expect(library.queries().at(-1)).toMatchObject({ profileId: "kids" }));
  });

  it("removed items leave the selection, which ends when none are left", async () => {
    const { page, library } = await mountLibrary(libraryItems(3));
    await openLibrary();
    await click(check("item-1"));
    await click(tile("item-2")!);

    library.items = [library.items[1]!, library.items[2]!];
    page.stream().emit("itemsRemoved", 2, { itemIds: ["item-1"] });
    await gathered();
    expect([selectedCountText(), selectedTiles()]).toEqual(["1 / 2 selected", ["item-2"]]);

    library.items = [library.items[1]!];
    page.stream().emit("itemsRemoved", 3, { itemIds: ["item-2"] });
    await gathered();
    expect(selecting()).toBe(false);
  });

  it("lasts while the panel shows another tab or is closed", async () => {
    await mountLibrary(libraryItems(3), (server) => {
      server.on("GET", "/api/sources", () => json([]));
      server.on("POST", "/api/tag-editor/model", () => json({ categories: [], tags: [], tagCounts: [], itemCount: 0 }));
    });
    await openLibrary();
    await click(check("item-1"));

    await click(panelTab("Filter"));
    await openLibrary();
    expect([selecting(), selectedTiles()]).toEqual([true, ["item-1"]]);
    await closeLibrary();
    await openLibrary();
    expect([selecting(), selectedTiles()]).toEqual([true, ["item-1"]]);
  });

  it("on a touch screen starts from Select in a tile's menu, which a long press opens, then a tap adds a tile", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { server } = await mountLibrary(libraryItems(3));
    await openLibrary();

    await fingerPress(tile("item-1")!, 500);
    expect([selecting(), selectedTiles()]).toEqual([false, []]);
    await click(menuItemIn(contextMenuShown()!, "Select"));
    expect([contextMenuShown(), selecting(), selectedTiles()]).toEqual([null, true, ["item-1"]]);

    await fingerPress(tile("item-2")!, 100);
    expect(selectedTiles()).toEqual(["item-1", "item-2"]);
    await fingerPress(tile("item-1")!, 100);
    expect(selectedTiles()).toEqual(["item-2"]);
    expect(server.requests("POST", "/api/playback/sessions")).toEqual([]);
  });

  it("Selection actions opens its menu above the bar, which a press outside it or a second press closes", async () => {
    await mountLibrary(libraryItems(3));
    await openLibrary();
    await click(check("item-1"));
    expect(selectionMenu().hidden).toBe(true);

    await click(barButton("Selection actions"));
    expect(selectionMenu().hidden).toBe(false);
    fireEvent.pointerDown(barButton("Selection actions"));
    await click(barButton("Selection actions"));
    expect(selectionMenu().hidden).toBe(true);

    await click(barButton("Selection actions"));
    fireEvent.pointerDown(tile("item-2")!);
    await flush();
    expect(selectionMenu().hidden).toBe(true);
  });
});

/** How many items match in the bulk actions' tests, of which the first page loads 200. */
const MATCHING = 1234;

/** A count as the device groups it, such as "1,234". */
function grouped(count: number): string {
  return count.toLocaleString();
}

/**
 * `count` items, of which the last three, past the tiles loaded, are a favorite, a blacklisted one, and a played one,
 * so every action of the library's menus applies to all of them.
 */
function itemsInEveryState(count: number): LibraryRow[] {
  const items = libraryItems(count);
  items[count - 3] = { ...items[count - 3]!, isFavorite: true };
  items[count - 2] = { ...items[count - 2]!, isBlacklisted: true };
  items[count - 1] = libraryItem(count, { playCount: 2, resumePosition: { positionSeconds: 30, durationSeconds: 120 } });
  return items;
}

/**
 * Mounts a library of `MATCHING` items, shows it, and selects every one with Select all, most of them not loaded. The
 * items are in every state, past the loaded tiles, unless `items` says otherwise. The server answers each bulk route
 * with a count that differs from the selection's, `ANSWERED`.
 */
async function selectAllItems(
  setup: (server: FakeServer) => void = () => {},
  items: LibraryRow[] = itemsInEveryState(MATCHING)
): Promise<LibraryPage & { ids: string[] }> {
  const ids = items.map((item) => item.id);
  const mounted = await mountLibrary(items, (server) => {
    server.on("POST", "/api/bulk/item-state", () => json({ count: ANSWERED }));
    server.on("POST", "/api/bulk/rating", () => json({ count: ANSWERED }));
    server.on("POST", "/api/playback/clear-stats", () => json({ count: ANSWERED }));
    server.on("POST", "/api/resume/clear", () => json({ count: ANSWERED }));
    setup(server);
  });
  await openLibrary();
  expect(tile(`item-${MATCHING}`)).toBeNull();
  await click(check("item-1"));
  await click(barButton("Select all"));
  expect(selectedCountText()).toBe(`${grouped(MATCHING)} / ${grouped(MATCHING)} selected`);
  return { ...mounted, ids };
}

/** The count the fake server answers the bulk routes with. */
const ANSWERED = 1200;

/**
 * Serves the tag model as the server counts it across the items a load names: every item holds Beach, the first ten
 * hold Calm, and none holds Sunset; and Tag apply, which answers `ANSWERED`.
 */
function serveTagCounts(server: FakeServer): void {
  server.on("POST", "/api/tag-editor/model", (call) => {
    const ids: string[] = call.body?.itemIds ?? [];
    const calm = ids.filter((id) => Number(id.replace("item-", "")) <= 10).length;
    return json({
      categories: [{ id: "cat-places", name: "Places", sortOrder: 0 }],
      tags: ["Beach", "Calm", "Sunset"].map((name) => ({ id: `t-${name.toLowerCase()}`, name, categoryId: "cat-places" })),
      tagCounts: [
        { tagId: "t-beach", itemCount: ids.length },
        { tagId: "t-calm", itemCount: calm }
      ].filter((row) => row.itemCount > 0),
      itemCount: ids.length
    });
  });
  server.on("POST", "/api/tag-editor/apply-item-tags", () => json({ count: ANSWERED }));
}

/** The Tags tab's line naming the items it edits while they aren't the playing item. */
function tagTargetLine(): HTMLElement {
  return document.getElementById("tag-editor-target") as HTMLElement;
}

/** A tag's chip in the Tags tab. */
function tagChip(name: string): HTMLElement {
  const found = Array.from(document.querySelectorAll<HTMLElement>("#tag-editor .tag-chip")).find(
    (chip) => chip.querySelector(".tag-chip-label")?.textContent === name
  );
  if (!found) {
    throw new Error(`No tag chip ${name}.`);
  }
  return found;
}

/** The tooltips of the buttons a tag's chip shows, in order: only those that would change something. */
function tagChipButtons(name: string): string[] {
  return Array.from(tagChip(name).querySelectorAll("button")).map((button) => button.title);
}

/** A tag chip's button, by its tooltip, such as "Add to items". */
function tagChipButton(name: string, title: string): HTMLButtonElement {
  return tagChip(name).querySelector<HTMLButtonElement>(`button[title="${title}"]`)!;
}

/** The Tags tab shows. */
function tagsTabShown(): boolean {
  return !panel().hidden && !(document.getElementById("panel-page-tags") as HTMLElement).hidden;
}

function menuItems(): HTMLButtonElement[] {
  return Array.from(selectionMenu().querySelectorAll("button"));
}

function menuItem(label: string): HTMLButtonElement {
  return menuItemIn(selectionMenu(), label);
}

/** Opens Selection actions and picks `label`. */
async function pickAction(label: string): Promise<void> {
  await click(barButton("Selection actions"));
  await click(menuItem(label));
}

type SummaryRequest = components["schemas"]["LibraryItemSummaryRequest"];
type SummaryDetails = components["schemas"]["LibraryItemSummaryDetails"];

/**
 * The server's summary of the items `request` names: none a favorite, blacklisted, or played, and with its details when
 * asked, sharing no value but those `details` gives.
 */
function summaryAnswer(
  request: SummaryRequest,
  details: Partial<SummaryDetails> = {},
  counts: { favoriteCount?: number; playedCount?: number; resumeCount?: number } = {}
): Response {
  const none = { mixed: false, value: null };
  return json({
    count: request.itemIds.length,
    favoriteCount: 0,
    blacklistedCount: 0,
    playedCount: 0,
    resumeCount: 0,
    ...counts,
    details: request.details
      ? {
          playCount: 0,
          lastPlayedUtc: null,
          videoCount: 0,
          durationSeconds: 0,
          dateAddedUtc: none,
          dateCreatedUtc: none,
          rating: none,
          hasAudio: none,
          releaseDate: none,
          title: none,
          tags: [],
          ...details
        }
      : null
  });
}

/** The Info tab's Selected files section, while it shows several items. */
function selectedFiles(): HTMLElement {
  return [...document.querySelectorAll<HTMLElement>(".info-section")].find((part) => part.querySelector("h3")?.textContent === SELECTED_FILES_HEADING)!;
}

/** Selected files' rows, each label's value. */
function selectedFilesRows(): Record<string, string> {
  return Object.fromEntries([...selectedFiles().querySelectorAll("dt")].map((dt) => [dt.textContent ?? "", dt.nextElementSibling?.textContent ?? ""]));
}

/** The Info tab shows. */
function infoTabShown(): boolean {
  return !panel().hidden && !(document.getElementById("panel-page-info") as HTMLElement).hidden;
}

/** The popups of other devices' changes showing. */
function otherDevicePopups(): string[] {
  return popupsShown().filter((text) => text.includes("another device"));
}

describe("bulk actions", () => {
  it("Selection actions lists its actions, each enabled", async () => {
    // A favorite, a blacklisted item, and a played one with a resume point, so every action applies to them.
    await mountLibrary(itemsInEveryState(3));
    await openLibrary();
    await click(check("item-1"));
    await click(tile("item-2")!);
    await click(tile("item-3")!);
    await click(barButton("Selection actions"));

    expect(menuItems().every((button) => !button.disabled)).toBe(true);
    expect(menuLabels(selectionMenu())).toEqual(
      new Set([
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
        "Clear playback stats…",
        "Clear resume points…",
        "Delete files…"
      ])
    );
  });

  it("Edit metadata… opens the Info tab's Selected file on the selection, following it, and Save sends only the fields typed in or cleared, for every selected item", async () => {
    const { page, server } = await mountLibrary(libraryItems(3), (server) => {
      server.on("POST", "/api/bulk/metadata", (call) => json({ count: (call.body as { itemIds: string[] }).itemIds.length }));
    });
    await openLibrary();
    await click(check("item-1"));
    await click(tile("item-2")!);
    await pickAction("Edit metadata…");
    await waitFor(() => expect(selectedFiles().querySelector(".info-edit")).not.toBeNull());
    const field = (label: string) => within(selectedFiles()).getByLabelText(label) as HTMLInputElement;
    const save = () => within(selectedFiles()).getByRole("button", { name: "Save", hidden: true }) as HTMLButtonElement;
    expect(selectedFiles().querySelector(".info-file-name")!.textContent).toBe(countText(2, "item"));
    for (const { label } of METADATA_FIELDS) {
      expect([field(label).value, field(label).placeholder], label).toEqual(["", KEEP_CURRENT]);
    }
    expect([save().disabled, save().title]).toEqual([true, NO_METADATA_CHANGE_REASON]);

    await click(within(selectedFiles()).getByRole("button", { name: "Clear on every item: Title", hidden: true }));
    await click(within(selectedFiles()).getByRole("button", { name: `${KEEP_CURRENT}: Title`, hidden: true }));
    expect([field("Title").placeholder, field("Title").classList.contains("is-changed")]).toEqual([KEEP_CURRENT, false]);
    fireEvent.input(field("Title"), { target: { value: "Holiday" } });
    await flush();
    expect(field("Title").classList.contains("is-changed")).toBe(true);
    expect(within(selectedFiles()).getByRole("button", { name: `${KEEP_CURRENT}: Title`, hidden: true })).toBeTruthy();
    await click(within(selectedFiles()).getByRole("button", { name: "Clear on every item: Release date", hidden: true }));
    expect([field("Release date").placeholder, field("Release date").classList.contains("is-changed")]).toEqual([CLEARED, true]);

    // A tile added to the selection joins what the editor saves.
    fireEvent.click(document.getElementById("panel-tab-library")!);
    await click(tile("item-3")!);
    fireEvent.click(document.getElementById("panel-tab-info")!);
    await flush();
    expect(selectedFiles().querySelector(".info-file-name")!.textContent).toBe(countText(3, "item"));

    await click(save());
    await waitFor(() => expect(selectedFiles().querySelector(".info-edit")).toBeNull());
    expect(server.requests("POST", "/api/bulk/metadata").map((call) => call.body)).toEqual([
      { itemIds: ["item-1", "item-2", "item-3"], metadata: { title: "Holiday", releaseDate: null }, clientId: page.clientId() }
    ]);
    await waitFor(() => expect(popupsShown()).toHaveLength(1));
  });

  it("Selected files shows the selection together, as the server sums it up, and asks again as the selection changes", async () => {
    const summaries: SummaryRequest[] = [];
    const { server } = await mountLibrary(libraryItems(3), (server) => {
      // The Info tab names the tags the items share from the tag catalog.
      server.on("POST", "/api/tag-editor/model", () =>
        json({ categories: [], tags: [{ id: "t-beach", name: "Beach", categoryId: "" }], tagCounts: [], itemCount: 0 })
      );
      server.on("POST", "/api/library/item-summary", (call) => {
        const body = call.body as SummaryRequest;
        summaries.push(body);
        const count = body.itemIds.length;
        return summaryAnswer(
          body,
          {
            playCount: 7 * count,
            videoCount: count,
            durationSeconds: 120,
            rating: { mixed: true, value: null },
            hasAudio: { mixed: false, value: true },
            releaseDate: { mixed: false, value: "2019-06-01" },
            title: { mixed: true, value: null },
            tagIds: ["t-beach"]
          },
          { favoriteCount: 1, playedCount: count }
        );
      });
    });
    await openLibrary();
    await click(check("item-1"));
    await click(tile("item-2")!);
    await pickAction("Show info");
    await waitFor(() => expect(selectedFilesRows()["Release date"]).toBe("2019-06-01"));

    expect(selectedFiles().querySelector(".info-file-name")!.textContent).toBe(countText(2, "item"));
    expect(selectedFilesRows()).toMatchObject({ Title: MIXED, "Release date": "2019-06-01", Rating: MIXED, Plays: "14", Favorite: MIXED, "Has audio": "Yes" });
    expect([...selectedFiles().querySelectorAll(".info-tag")].map((chip) => chip.textContent)).toEqual(["Beach"]);
    expect(summaries.at(-1)).toEqual({ itemIds: ["item-1", "item-2"], details: true });

    // A tile added to the selection sums it up again.
    fireEvent.click(document.getElementById("panel-tab-library")!);
    await click(tile("item-3")!);
    fireEvent.click(document.getElementById("panel-tab-info")!);
    await waitFor(() => expect(selectedFilesRows().Plays).toBe("21"));
    expect(selectedFiles().querySelector(".info-file-name")!.textContent).toBe(countText(3, "item"));
    expect(summaries.at(-1)).toEqual({ itemIds: ["item-1", "item-2", "item-3"], details: true });
    expect(server.requests("POST", "/api/library/item-summary").length).toBe(summaries.length);
  });

  it("Selected files beside the Library sums the selection up again as it changes, with no tab switched", async () => {
    setViewport({ width: 1400, height: 900 });
    keepPanelLayout(readLayout({ left: { tabs: ["info"] } }));
    const { server } = await mountLibrary(libraryItems(3), (server) => {
      server.on("POST", "/api/library/item-summary", (call) => {
        const body = call.body as SummaryRequest;
        return summaryAnswer(body, { playCount: 7 * body.itemIds.length }, { playedCount: body.itemIds.length });
      });
    });
    await click(document.getElementById("panel-tab-library")!);
    await click(check("item-1"));
    await click(tile("item-2")!);
    await pickAction("Show info");
    await waitFor(() => expect(selectedFilesRows().Plays).toBe("14"));
    expect([panelElement("info").hidden, panelElement("library").hidden]).toEqual([false, false]);

    await click(tile("item-3")!);
    await waitFor(() => expect(selectedFilesRows().Plays).toBe("21"));
    expect(server.requests("POST", "/api/library/item-summary").at(-1)!.body).toEqual({ itemIds: ["item-1", "item-2", "item-3"], details: true });
  });

  it("Show info on the selection, from Selection actions or a selected tile's menu, shows it in Selected files without opening the editor", async () => {
    await mountLibrary(libraryItems(3), (server) => {
      server.on("POST", "/api/library/item-summary", (call) => summaryAnswer(call.body as SummaryRequest, { releaseDate: { mixed: false, value: "2019-06-01" } }));
    });
    await openLibrary();
    await click(check("item-1"));
    await click(tile("item-2")!);
    await pickAction("Show info");
    await waitFor(() => expect(selectedFilesRows()["Release date"]).toBe("2019-06-01"));
    expect(infoTabShown()).toBe(true);
    expect(selectedFiles().querySelector(".info-file-name")!.textContent).toBe(countText(2, "item"));
    expect(selectedFiles().querySelector(".info-edit")).toBeNull();

    // A selected tile's menu shows the selection as it is now.
    fireEvent.click(document.getElementById("panel-tab-library")!);
    await click(tile("item-3")!);
    rightClick(tile("item-3")!);
    await flush();
    await click(menuItemIn(contextMenuShown()!, "Show info"));
    await waitFor(() => expect(selectedFiles().querySelector(".info-file-name")!.textContent).toBe(countText(3, "item")));
    expect(infoTabShown()).toBe(true);
    expect(selectedFiles().querySelector(".info-edit")).toBeNull();
  });

  it("Selected files never shows the last selection's summary for a new one, though it lands after the new one is chosen", async () => {
    const held: Array<{ itemIds: string[]; answer: () => void }> = [];
    await mountLibrary(libraryItems(4), (server) => {
      server.on("POST", "/api/library/item-summary", (call) => {
        const body = call.body as SummaryRequest;
        const answer = summaryAnswer(body, { releaseDate: { mixed: false, value: body.itemIds.includes("item-1") ? "2001-01-01" : "2002-02-02" } });
        return new Promise<Response>((resolve) => held.push({ itemIds: body.itemIds, answer: () => resolve(answer) }));
      });
    });
    await openLibrary();
    const releaseDate = () => selectedFilesRows()["Release date"] ?? null;
    const showSelection = async (first: string, second: string) => {
      await click(check(first));
      await click(tile(second)!);
      await pickAction("Show info");
      await waitFor(() => expect(selectedFiles()).toBeTruthy());
    };
    await showSelection("item-1", "item-2");
    await waitFor(() => expect(held.map((call) => call.itemIds)).toEqual([["item-1", "item-2"]]));

    // A new selection is chosen while the first one's summary is on its way.
    fireEvent.click(document.getElementById("panel-tab-library")!);
    await click(barButton("Clear selection"));
    await showSelection("item-3", "item-4");
    held[0]!.answer();
    await waitFor(() => expect(held.map((call) => call.itemIds)).toEqual([["item-1", "item-2"], ["item-3", "item-4"]]));
    expect(releaseDate()).toBeNull();

    held[1]!.answer();
    await waitFor(() => expect(releaseDate()).toBe("2002-02-02"));
  });

  describe("Selected file and the selection", () => {
    /** Mounts the library with Info in a left panel beside it, reading an item as the grid has it. */
    async function mountBeside(count = 3): Promise<LibraryPage> {
      setViewport({ width: 1400, height: 900 });
      keepPanelLayout(readLayout({ left: { tabs: ["info"] } }));
      const page = await mountLibrary(libraryItems(count), (server, served) => {
        server.on("POST", "/api/library/item", (call) => json(served.items.find((item) => item.id === call.body?.id)));
        server.on("POST", "/api/library/item-summary", (call) => summaryAnswer(call.body as SummaryRequest));
      });
      await click(document.getElementById("panel-tab-library")!);
      return page;
    }

    /** Selected file's section, under either of its headings. */
    function card(): HTMLElement {
      return [...document.querySelectorAll<HTMLElement>(".info-section")].find((part) => /^Selected files?$/.test(part.querySelector("h3")?.textContent ?? ""))!;
    }

    /** The card's heading, and its file's name or its count of items, or its placeholder. */
    function cardShows(): [string, string] {
      return [card().querySelector("h3")!.textContent ?? "", (card().querySelector(".info-file-name") ?? card().querySelector(".filter-hint"))?.textContent ?? ""];
    }

    function cardClearSelection(): HTMLButtonElement {
      return within(card()).getByRole("button", { name: "Clear selection", hidden: true }) as HTMLButtonElement;
    }

    async function onTileMenu(itemId: string, label: string): Promise<void> {
      rightClick(tile(itemId)!);
      await flush();
      await click(menuItemIn(contextMenuShown()!, label));
    }

    it("follows the selection without Show info, one tile as its file and more as their summary, and shows nothing once it ends", async () => {
      await mountBeside();
      expect(cardShows()).toEqual(["Selected file", NOTHING_SELECTED_TEXT]);

      await click(check("item-1"));
      await waitFor(() => expect(cardShows()).toEqual(["Selected file", "clip 1"]));
      expect(card().querySelector(".info-path")!.textContent).toBe("C:\\media\\clip 1.mp4");
      await click(tile("item-2")!);
      await waitFor(() => expect(cardShows()).toEqual([SELECTED_FILES_HEADING, countText(2, "item")]));
      await click(tile("item-1")!);
      await waitFor(() => expect(cardShows()).toEqual(["Selected file", "clip 2"]));

      await click(barButton("Clear selection"));
      expect(cardShows()).toEqual(["Selected file", NOTHING_SELECTED_TEXT]);
    });

    it("Show info and Edit metadata… on a tile make it the selection, in place of the one there", async () => {
      await mountBeside();
      await click(check("item-1"));
      await click(tile("item-2")!);

      await onTileMenu("item-3", "Show info");
      expect(selectedTiles()).toEqual(["item-3"]);
      await waitFor(() => expect(cardShows()).toEqual(["Selected file", "clip 3"]));

      await onTileMenu("item-1", "Edit metadata…");
      expect(selectedTiles()).toEqual(["item-1"]);
      await waitFor(() => expect(card().querySelector(".info-edit")).not.toBeNull());
      // One item's editor, its Title at the file's name.
      expect((within(card()).getByLabelText("Title") as HTMLInputElement).value).toBe("clip 1");
    });

    it("the card's Clear selection ends the selection, asking first while the card's editor holds changes, and is disabled while nothing is selected", async () => {
      await mountBeside();
      expect([cardClearSelection().disabled, cardClearSelection().title]).toEqual([true, NOTHING_SELECTED_REASON]);

      await onTileMenu("item-2", "Edit metadata…");
      await waitFor(() => expect(card().querySelector(".info-edit")).not.toBeNull());
      expect([cardClearSelection().disabled, cardClearSelection().title]).toEqual([false, "Clear selection"]);
      fireEvent.input(within(card()).getByLabelText("Title"), { target: { value: "Holiday" } });
      await flush();

      await click(cardClearSelection());
      await click(buttonIn(dialogWith(DISCARD_CHANGES.message), "Cancel"));
      expect([selectedTiles(), (within(card()).getByLabelText("Title") as HTMLInputElement).value]).toEqual([["item-2"], "Holiday"]);

      await click(cardClearSelection());
      await click(buttonIn(dialogWith(DISCARD_CHANGES.message), DISCARD_CHANGES.confirmLabel));
      expect([selecting(), cardShows(), cardClearSelection().disabled]).toEqual([false, ["Selected file", NOTHING_SELECTED_TEXT], true]);
    });

    it("the Library's Clear selection leaves the card's editor open on what it edits", async () => {
      await mountBeside();
      await onTileMenu("item-2", "Edit metadata…");
      await waitFor(() => expect(card().querySelector(".info-edit")).not.toBeNull());
      fireEvent.input(within(card()).getByLabelText("Title"), { target: { value: "Holiday" } });
      await flush();

      await click(barButton("Clear selection"));

      expect(findDialog(DISCARD_CHANGES.message)).toBeNull();
      expect([selecting(), (within(card()).getByLabelText("Title") as HTMLInputElement).value, cardClearSelection().disabled]).toEqual([false, "Holiday", true]);
    });
  });

  it("Edit metadata… on a new selection, once the last one ended, asks to discard what was typed for the last one, and saves to the new one", async () => {
    const { page, server } = await mountLibrary(libraryItems(4), (server) => {
      server.on("POST", "/api/bulk/metadata", (call) => json({ count: (call.body as { itemIds: string[] }).itemIds.length }));
    });
    await openLibrary();
    const field = (label: string) => within(selectedFiles()).getByLabelText(label) as HTMLInputElement;
    await click(check("item-1"));
    await click(tile("item-2")!);
    await pickAction("Edit metadata…");
    await waitFor(() => expect(selectedFiles().querySelector(".info-edit")).not.toBeNull());
    fireEvent.input(field("Title"), { target: { value: "Holiday" } });
    await flush();

    // The selection ends, and a new one starts.
    fireEvent.click(document.getElementById("panel-tab-library")!);
    await click(barButton("Clear selection"));
    await click(check("item-3"));
    await click(tile("item-4")!);
    await pickAction("Edit metadata…");
    await click(buttonIn(dialogWith(DISCARD_CHANGES.message), DISCARD_CHANGES.confirmLabel));
    await waitFor(() => expect(field("Title").value).toBe(""));
    expect(selectedFiles().querySelector(".info-file-name")!.textContent).toBe(countText(2, "item"));

    fireEvent.input(field("Release date"), { target: { value: "2019-06-01" } });
    await flush();
    await click(within(selectedFiles()).getByRole("button", { name: "Save", hidden: true }));
    await waitFor(() => expect(selectedFiles().querySelector(".info-edit")).toBeNull());
    expect(server.requests("POST", "/api/bulk/metadata").map((call) => call.body)).toEqual([
      { itemIds: ["item-3", "item-4"], metadata: { releaseDate: "2019-06-01" }, clientId: page.clientId() }
    ]);
  });

  it("Edit tags… opens the Tags tab on every selected item, loaded or not, and Save applies a change to all of them in one request", async () => {
    const { server, ids } = await selectAllItems(serveTagCounts);
    await pickAction("Edit tags…");
    expect(shownDialogs()).toEqual([]);
    await waitFor(() => expect(tagsTabShown()).toBe(true));
    await waitFor(() => expect(tagChip("Beach").classList.contains("state-all")).toBe(true));
    expect(server.requests("POST", "/api/tag-editor/model").map((call) => call.body)).toEqual([{ itemIds: ids }]);
    expect([tagTargetLine().hidden, tagTargetLine().textContent, tagTargetLine().title]).toEqual([
      false,
      `Editing tags for ${grouped(MATCHING)} items`,
      ""
    ]);
    expect(tagTargetLine().querySelector("b")?.textContent).toBe(`${grouped(MATCHING)} items`);
    // Every item has Beach, only some have Calm, and none has Sunset.
    for (const [name, state] of [["Beach", "state-all"], ["Calm", "state-some"], ["Sunset", "state-none"]] as const) {
      expect([tagChip(name).classList.contains(state), tagChip(name).classList.contains("menu-surface")], name).toEqual([true, true]);
    }
    expect(document.querySelector("#tag-editor .category-count")?.getAttribute("title")).toBe("2 tags on the selected items");
    // Only what would change something shows, both on a tag only some of the items have.
    expect(["Beach", "Calm", "Sunset"].map(tagChipButtons)).toEqual([
      ["Remove from items"],
      ["Add to items", "Remove from items"],
      ["Add to items"]
    ]);
    expect(tagChipButton("Calm", "Add to items").getAttribute("aria-label")).toBe("Add to items Calm");

    await click(tagChipButton("Calm", "Add to items"));
    await click(tagChipButton("Beach", "Remove from items"));
    await click(document.getElementById("tag-editor-apply-btn")!);
    await waitFor(() => expect(popupsShown()).toContain(`Updated tags on ${grouped(ANSWERED)} items.`));
    expect(server.requests("POST", "/api/tag-editor/apply-item-tags").map((call) => call.body)).toEqual([
      { itemIds: ids, addTagIds: ["t-calm"], removeTagIds: ["t-beach"] }
    ]);
  });

  it("picking an action closes the menu before the action asks anything", async () => {
    await selectAllItems();
    await pickAction("Clear playback stats…");
    expect(selectionMenu().hidden).toBe(true);
    expect(findDialog(clearQuestion(CLEAR_PLAYBACK_STATS, MATCHING))).not.toBeNull();
  });

  it("favorites and the blacklist each send one request for every selected item, loaded or not, and say so with the count the server answered", async () => {
    const { server, page, ids } = await selectAllItems();
    const cases = [
      { label: "Add to favorites", flag: "favorite", value: true, popup: `Added ${grouped(ANSWERED)} items to favorites.` },
      { label: "Remove from favorites", flag: "favorite", value: false, popup: `Removed ${grouped(ANSWERED)} items from favorites.` },
      { label: "Add to blacklist", flag: "blacklist", value: true, popup: `Blacklisted ${grouped(ANSWERED)} items.` },
      { label: "Remove from blacklist", flag: "blacklist", value: false, popup: `Removed ${grouped(ANSWERED)} items from the blacklist.` }
    ];
    for (const [index, { label, flag, value, popup }] of cases.entries()) {
      await pickAction(label);
      const requests = server.requests("POST", "/api/bulk/item-state");
      expect(requests).toHaveLength(index + 1);
      expect(requests.at(-1)!.body).toEqual({ itemIds: ids, flag, value, clientId: page.clientId() });
      // Each popup replaces the last.
      await waitFor(() => expect(popupsShown()).toEqual([popup]));
    }
    expect(selecting()).toBe(true);
  });

  it("the tiles take the after-values of this device's own bulk event, which shows no Other devices popup", async () => {
    const items = libraryItems(MATCHING);
    items[0] = { ...items[0]!, isFavorite: true };
    const { page, library } = await selectAllItems(undefined, items);
    const badges = () => Array.from(tile("item-1")!.querySelectorAll(".library-grid-tile-badge-icon")).map((icon) => icon.textContent);
    expect(badges()).toEqual(["favorite"]);
    await pickAction("Add to blacklist");
    // The server's library, which a reload reads, as the change left it.
    library.items[0] = { ...library.items[0]!, isFavorite: false, isBlacklisted: true };
    const event = (clientId: string) => ({
      flag: "blacklist",
      value: true,
      count: ANSWERED,
      // Blacklisting cleared the favorite, which the event says.
      items: [{ itemId: "item-1", isFavorite: false, isBlacklisted: true, previousIsFavorite: true, previousIsBlacklisted: false }],
      clientId
    });
    page.stream().emit("bulkItemStateChanged", 5, event(page.clientId()));
    await flush();

    expect(badges()).toEqual(["thumb_down"]);
    expect(popupsShown()).toEqual([`Blacklisted ${grouped(ANSWERED)} items.`]);
    // Another device's same event pops up, so only the client id keeps this device's own quiet. It counts the items
    // the change changed.
    page.stream().emit("bulkItemStateChanged", 6, event("another-client"));
    await flush();
    expect(otherDevicePopups()).toEqual(["Blacklisted 1 item on another device"]);
  });

  it("the tiles take Add to favorites clearing a blacklisting from this device's own bulk event", async () => {
    const items = libraryItems(MATCHING);
    items[1] = { ...items[1]!, isBlacklisted: true };
    const { page, library } = await selectAllItems(undefined, items);
    const badges = () => Array.from(tile("item-2")!.querySelectorAll(".library-grid-tile-badge-icon")).map((icon) => icon.textContent);
    expect(badges()).toEqual(["thumb_down"]);
    await pickAction("Add to favorites");
    // The server's library, which a reload reads, as the change left it.
    library.items[1] = { ...library.items[1]!, isFavorite: true, isBlacklisted: false };
    page.stream().emit("bulkItemStateChanged", 5, {
      flag: "favorite",
      value: true,
      count: ANSWERED,
      // Favoriting cleared the blacklisting, which the event says.
      items: [{ itemId: "item-2", isFavorite: true, isBlacklisted: false, previousIsFavorite: false, previousIsBlacklisted: true }],
      clientId: page.clientId()
    });
    await flush();

    expect(badges()).toEqual(["favorite"]);
  });

  it("Rate… chooses a rating with its stars before Rate sets it on every selected item in one request, and Clear rating clears it", async () => {
    stubStarLayout();
    const { server, page, ids } = await selectAllItems();
    await pickAction("Rate…");

    const dialog = dialogWith(`Rate ${grouped(MATCHING)} items`);
    const stars = dialog.querySelector<HTMLElement>(".rating")!;
    const words = () => dialog.querySelector(".rate-dialog-words")?.textContent;
    expect(new Set(Array.from(dialog.querySelectorAll(".dialog-actions > button")).map((button) => button.textContent))).toEqual(
      new Set(["Clear rating", "Cancel", "Rate"])
    );
    expect(document.activeElement).toBe(buttonIn(dialog, "Cancel"));
    expect([starsShown(stars), words()]).toEqual([0, "Choose a rating"]);
    expect([buttonIn(dialog, "Rate").disabled, buttonIn(dialog, "Rate").title]).toEqual([true, "Choose a rating first"]);

    await tapStars(stars, xFor(3.5));
    expect([starsShown(stars), words()]).toEqual([3.5, "3.5 stars"]);
    expect([buttonIn(dialog, "Rate").disabled, buttonIn(dialog, "Rate").title]).toEqual([false, ""]);
    expect(server.requests("POST", "/api/bulk/rating")).toEqual([]);

    await click(buttonIn(dialog, "Rate"));
    expect(findDialog(`Rate ${grouped(MATCHING)} items`)).toBeNull();
    expect(server.requests("POST", "/api/bulk/rating").map((call) => call.body)).toEqual([{ itemIds: ids, rating: 3.5, clientId: page.clientId() }]);
    await waitFor(() => expect(popupsShown()).toEqual([`Rated ${grouped(ANSWERED)} items 3.5 stars.`]));
    page.stream().emit("bulkItemRatingChanged", 5, {
      rating: 3.5,
      count: ANSWERED,
      items: [{ itemId: "item-1", rating: 3.5, previousRating: null }],
      clientId: page.clientId()
    });
    await flush();
    expect(otherDevicePopups()).toEqual([]);

    await pickAction("Rate…");
    await click(buttonIn(dialogWith(`Rate ${grouped(MATCHING)} items`), "Clear rating"));
    expect(server.requests("POST", "/api/bulk/rating").map((call) => call.body)).toEqual([
      { itemIds: ids, rating: 3.5, clientId: page.clientId() },
      { itemIds: ids, rating: null, clientId: page.clientId() }
    ]);
    await waitFor(() => expect(popupsShown()).toEqual([`Cleared the rating on ${grouped(ANSWERED)} items.`]));

    await pickAction("Rate…");
    await click(buttonIn(dialogWith(`Rate ${grouped(MATCHING)} items`), "Cancel"));
    expect(shownDialogs()).toEqual([]);
    expect(server.requests("POST", "/api/bulk/rating")).toHaveLength(2);
  });

  it("Clear playback stats… asks first, with Cancel focused and a red Clear, then clears every selected item's stats", async () => {
    const { server, ids } = await selectAllItems();
    await pickAction("Clear playback stats…");
    let confirm = dialogWith(clearQuestion(CLEAR_PLAYBACK_STATS, MATCHING));
    expect(document.activeElement).toBe(buttonIn(confirm, "Cancel"));
    await click(buttonIn(confirm, "Cancel"));
    expect(server.requests("POST", "/api/playback/clear-stats")).toEqual([]);

    await pickAction("Clear playback stats…");
    confirm = dialogWith(clearQuestion(CLEAR_PLAYBACK_STATS, MATCHING));
    await click(buttonIn(confirm, "Clear"));
    expect(server.requests("POST", "/api/playback/clear-stats").map((call) => call.body)).toEqual([{ itemIds: ids }]);
    await waitFor(() => expect(popupsShown()).toEqual([clearedText(CLEAR_PLAYBACK_STATS, ANSWERED)]));
  });

  it("Clear resume points… asks first, with Cancel focused and a red Clear, then clears every selected item's resume point, apart from its stats", async () => {
    const { server, ids } = await selectAllItems();
    await pickAction("Clear resume points…");
    let confirm = dialogWith(clearQuestion(CLEAR_RESUME_POINTS, MATCHING));
    expect(document.activeElement).toBe(buttonIn(confirm, "Cancel"));
    await click(buttonIn(confirm, "Cancel"));
    expect(server.requests("POST", "/api/resume/clear")).toEqual([]);

    await pickAction("Clear resume points…");
    confirm = dialogWith(clearQuestion(CLEAR_RESUME_POINTS, MATCHING));
    await click(buttonIn(confirm, "Clear"));
    expect(server.requests("POST", "/api/resume/clear").map((call) => call.body)).toEqual([{ itemIds: ids }]);
    expect(server.requests("POST", "/api/playback/clear-stats")).toEqual([]);
    await waitFor(() => expect(popupsShown()).toEqual([clearedText(CLEAR_RESUME_POINTS, ANSWERED)]));
  });

  it("names a failed action in plain words with the server's reason", async () => {
    const reason = "The library is busy.";
    await selectAllItems((server) => {
      for (const path of ["/api/bulk/item-state", "/api/bulk/rating", "/api/playback/clear-stats", "/api/library/delete-files"]) {
        server.on("POST", path, () => json({ error: reason }, 503));
      }
      server.on("GET", "/control/access", () => status(204));
    });
    for (const label of ["Add to favorites", "Remove from favorites", "Add to blacklist", "Remove from blacklist"]) {
      await pickAction(label);
      expect(openNotices()).toEqual([`${label} failed: ${reason}`]);
      await closeNotices();
    }
    await pickAction("Rate…");
    await click(buttonIn(dialogWith(`Rate ${grouped(MATCHING)} items`), "Clear rating"));
    expect(openNotices()).toEqual([`Rating update failed: ${reason}`]);
    await closeNotices();
    await pickAction("Clear playback stats…");
    await click(buttonIn(dialogWith(clearQuestion(CLEAR_PLAYBACK_STATS, MATCHING)), "Clear"));
    expect(openNotices()).toEqual([`Clear playback stats failed: ${reason}`]);
    await closeNotices();
    expect(popupsShown()).toEqual([]);
  });
});

describe("selection follows results", () => {
  /** The server no longer matches `ids`, as after they are blacklisted under the default filter or removed. */
  function leaveResults(library: FakeLibrary, ids: readonly string[]): void {
    const leaving = new Set(ids);
    library.items = library.items.filter((item) => !leaving.has(String(item.id)));
  }

  function blacklisted(itemId: string) {
    return { itemId, isFavorite: false, isBlacklisted: true, previousIsFavorite: false, previousIsBlacklisted: false };
  }

  it("a source disabled on the server takes its items out of the selection, loaded or not", async () => {
    const { page, library } = await selectAllItems();
    leaveResults(library, ["item-2", "item-1000"]);
    page.stream().emit("sourceStateChanged", 2, { sourceId: "source-1", isEnabled: false });

    const left = grouped(MATCHING - 2);
    await waitFor(() => expect(selectedCountText()).toBe(`${left} / ${left} selected`));
    expect(tile("item-2")).toBeNull();
    expect(barButton("Select all").disabled).toBe(true);
  });

  it("a source removed on the server takes its items out of the selection with one reload, the removal past 1,000 items arriving as a resync", async () => {
    const { page, library } = await selectAllItems();
    const sent = library.queries().length;
    leaveResults(library, Array.from({ length: 1100 }, (_, index) => `item-${index + 1}`));
    page.stream().emit("resyncRequired", 2, { reason: "itemsRemoved", lastEventId: 1, currentRevision: 2 });
    page.stream().emit("sourceRemoved", 3, { sourceId: "source-1" });

    const left = grouped(MATCHING - 1100);
    await waitFor(() => expect(selectedCountText()).toBe(`${left} / ${left} selected`));
    expect(library.queries()).toHaveLength(sent + 1);
  });

  it("items this device's bulk action takes out of the results leave the selection, which ends when none are left", async () => {
    const { page, library } = await mountLibrary(libraryItems(5), (server) => {
      server.on("POST", "/api/bulk/item-state", () => json({ count: 2 }));
    });
    await openLibrary();
    await click(check("item-1"));
    await click(tile("item-2")!);

    await pickAction("Add to blacklist");
    leaveResults(library, ["item-1", "item-2"]);
    page.stream().emit("bulkItemStateChanged", 2, {
      flag: "blacklist",
      value: true,
      count: 2,
      items: [blacklisted("item-1"), blacklisted("item-2")],
      clientId: page.clientId()
    });

    await waitFor(() => expect(selecting()).toBe(false));
    expect(countLine()).toBe("3 / 3 shown");
    expect(selectedTiles()).toEqual([]);
  });

  it("this device's change to a selected item past the loaded tiles takes it out, and the counts and Select all follow", async () => {
    const { page, library } = await selectAllItems();
    leaveResults(library, ["item-1000"]);
    page.stream().emit("itemStateChanged", 2, { ...blacklisted("item-1000"), path: "C:\\media\\clip 1000.mp4", clientId: page.clientId() });

    const left = grouped(MATCHING - 1);
    await waitFor(() => expect(selectedCountText()).toBe(`${left} / ${left} selected`));
    expect(countLine()).toBe(`${left} / ${left} shown`);
    expect([barButton("Select all").disabled, barButton("Select all").title]).toEqual([true, "Everything is already selected"]);
  });

  it("another device's change takes selected items out, loaded or not", async () => {
    const { page, library } = await selectAllItems();
    leaveResults(library, ["item-2", "item-1000"]);
    page.stream().emit("bulkItemStateChanged", 2, {
      flag: "blacklist",
      value: true,
      count: 2,
      items: [blacklisted("item-2"), blacklisted("item-1000")],
      clientId: "another-client"
    });

    const left = grouped(MATCHING - 2);
    await waitFor(() => expect(selectedCountText()).toBe(`${left} / ${left} selected`));
    expect(tile("item-2")).toBeNull();
    expect(barButton("Select all").disabled).toBe(true);
  });

  it("a refresh that removes selected items takes them out of the selection", async () => {
    const { page, library } = await mountLibrary(libraryItems(5));
    await openLibrary();
    await click(check("item-1"));
    await click(tile("item-3")!);

    leaveResults(library, ["item-3"]);
    page.stream().emit("refreshStatusChanged", 2, { snapshot: FINISHED_REFRESH });

    await waitFor(() => expect(selectedCountText()).toBe("1 / 4 selected"));
    expect(selectedTiles()).toEqual(["item-1"]);
  });

  it("a removal of more than 1,000 items that arrives as a resync takes them out of the selection", async () => {
    const { page, library } = await selectAllItems();
    leaveResults(library, Array.from({ length: 1100 }, (_, index) => `item-${index + 1}`));
    page.stream().emit("resyncRequired", 2, { reason: "itemsRemoved", lastEventId: 1, currentRevision: 2 });

    const left = grouped(MATCHING - 1100);
    await waitFor(() => expect(selectedCountText()).toBe(`${left} / ${left} selected`));
    expect(selectedTiles()[0]).toBe("item-1101");
    expect(barButton("Select all").disabled).toBe(true);
  });
});

describe("delete files", () => {
  it("from another machine asks for the control token before confirming, keeps the prompt open on a wrong token, and deletes every selected item's file", async () => {
    useStylesheet();
    const { server, ids } = await selectAllItems((fake) => {
      serveControlFromAnotherMachine(fake);
      fake.on("POST", "/api/library/delete-files", () => json({ deletedCount: 1230, failedItemIds: ["item-1", "item-2", "item-3", "item-4"] }));
    });
    await pickAction("Delete files…");

    const prompt = tokenPrompt()!;
    expect(prompt).not.toBeNull();
    expect(server.requests("GET", "/control/access")).toHaveLength(1);
    expect(prompt.querySelector("label")?.textContent).toBe("This is an admin action. Enter the server's control token.");
    expect([tokenField().type, document.activeElement]).toEqual(["password", tokenField()]);
    // Styled as the dialogs' text fields are, with room for the red icon.
    expect([currentStyle(tokenField()).minHeight, currentStyle(tokenField()).paddingRight]).toEqual(["44px", "40px"]);
    expect(new Set(Array.from(prompt.querySelectorAll(".dialog-actions > button")).map((button) => button.textContent))).toEqual(new Set(["Cancel", "Continue"]));
    // Empty, Continue is disabled quietly, with no red icon.
    expect([continueButton().disabled, prompt.querySelector(".vfield-icon")]).toEqual([true, null]);
    expect(findDialog(`Permanently delete ${grouped(MATCHING)} files from disk and remove them from the library? This can't be undone.`)).toBeNull();

    await typeToken("wrong");
    await click(continueButton());
    expect(server.requests("POST", "/control/pair").map((call) => call.body)).toEqual([{ token: "wrong" }]);
    expect(tokenPrompt()).toBe(prompt);
    expect(prompt.querySelector(".vfield-icon")).not.toBeNull();
    expect(prompt.querySelector(".vfield-tip")?.textContent).toBe(WRONG_TOKEN_REASON);
    expect(continueButton().disabled).toBe(true);
    // A wrong token is the token's problem, not a device that needs pairing.
    expect(server.logLines().some((line) => line.includes("Pair first"))).toBe(false);

    await typeToken(CONTROL_TOKEN);
    expect(continueButton().disabled).toBe(false);
    await click(continueButton());
    expect(tokenPrompt()).toBeNull();

    const confirm = dialogWith(`Permanently delete ${grouped(MATCHING)} files from disk and remove them from the library? This can't be undone.`);
    expect(document.activeElement).toBe(buttonIn(confirm, "Cancel"));
    await click(buttonIn(confirm, `Delete ${grouped(MATCHING)} Files`));

    expect(server.requests("POST", "/api/library/delete-files").map((call) => call.body)).toEqual([{ itemIds: ids }]);
    await waitFor(() => expect(popupsShown()).toEqual([`Deleted ${grouped(1230)} files.`]));
    expect(openNotices()).toEqual(["4 files couldn't be deleted, so their items stay in the library."]);
    expect(selecting()).toBe(false);
    await closeNotices();

    // The control session lasts, so the next delete asks the server, which allows it, and shows no prompt.
    await click(check("item-5"));
    await pickAction("Delete file…");
    expect(server.requests("GET", "/control/access")).toHaveLength(2);
    expect(tokenPrompt()).toBeNull();
    expect(findDialog("Permanently delete 1 file from disk and remove it from the library? This can't be undone.")).not.toBeNull();
    expect(server.requests("POST", "/control/pair")).toHaveLength(2);
  });

  it("on the server machine asks for no token, and for one file says so, with no popup when nothing was deleted", async () => {
    const { server } = await mountLibrary(libraryItems(3), (fake) => {
      fake.on("GET", "/control/access", () => status(204));
      fake.on("POST", "/api/library/delete-files", () => json({ deletedCount: 0, failedItemIds: ["item-2"] }));
    });
    await openLibrary();
    await click(check("item-2"));
    await pickAction("Delete file…");

    expect(tokenPrompt()).toBeNull();
    const confirm = dialogWith("Permanently delete 1 file from disk and remove it from the library? This can't be undone.");
    await click(buttonIn(confirm, "Delete 1 File"));

    expect(server.requests("POST", "/api/library/delete-files").map((call) => call.body)).toEqual([{ itemIds: ["item-2"] }]);
    expect(server.requests("POST", "/control/pair")).toEqual([]);
    expect(openNotices()).toEqual(["1 file couldn't be deleted, so its item stays in the library."]);
    expect(popupsShown()).toEqual([]);
    expect(selecting()).toBe(false);
  });

  it("ends selection once confirmed, so an answer that arrives later leaves a new selection alone", async () => {
    let answer: () => void = () => {};
    await mountLibrary(libraryItems(3), (fake) => {
      fake.on("GET", "/control/access", () => status(204));
      fake.on("POST", "/api/library/delete-files", async () => {
        await new Promise<void>((resolve) => {
          answer = resolve;
        });
        return json({ deletedCount: 1, failedItemIds: [] });
      });
    });
    await openLibrary();
    await click(check("item-1"));
    await pickAction("Delete file…");
    await click(buttonIn(dialogWith("Permanently delete 1 file from disk and remove it from the library? This can't be undone."), "Delete 1 File"));
    expect(selecting()).toBe(false);

    await click(check("item-2"));
    answer();
    await waitFor(() => expect(popupsShown()).toEqual(["Deleted 1 file."]));
    expect([selecting(), selectedCountText()]).toEqual([true, "1 / 3 selected"]);
  });

  it("ends without deleting when the token prompt or the confirmation is cancelled", async () => {
    const { server } = await selectAllItems((fake) => serveControlFromAnotherMachine(fake));
    await pickAction("Delete files…");
    await click(buttonIn(tokenPrompt()!, "Cancel"));
    expect([shownDialogs(), selecting()]).toEqual([[], true]);

    await pickAction("Delete files…");
    await typeToken(CONTROL_TOKEN);
    await click(continueButton());
    await click(buttonIn(dialogWith(`Permanently delete ${grouped(MATCHING)} files from disk and remove them from the library? This can't be undone.`), "Cancel"));
    expect([shownDialogs(), selecting()]).toEqual([[], true]);
    expect(server.requests("POST", "/api/library/delete-files")).toEqual([]);
  });

  it("shows a refusal from a control session that ended before the request, with the server's reason and no retry", async () => {
    const reason = "This is an admin action. Pair with the control token first.";
    const { server } = await selectAllItems((fake) => {
      fake.on("GET", "/control/access", () => status(204));
      fake.on("POST", "/api/library/delete-files", () => json({ error: reason, code: "control_token_required" }, 403));
    });
    await pickAction("Delete files…");
    await click(buttonIn(dialogWith(`Permanently delete ${grouped(MATCHING)} files from disk and remove them from the library? This can't be undone.`), `Delete ${grouped(MATCHING)} Files`));

    expect(openNotices()).toEqual([`Delete files failed: ${reason}`]);
    // Selection ended when the delete was confirmed.
    expect([tokenPrompt(), server.requests("POST", "/api/library/delete-files").length, selecting()]).toEqual([null, 1, false]);
  });

  it("shows a failed access check in the notice, worded without its status", async () => {
    const { server } = await selectAllItems((fake) => {
      fake.on("GET", "/control/access", () => json({ error: REMOTE_CONNECTIONS_OFF }, 403));
    });
    await pickAction("Delete files…");

    expect(openNotices()).toEqual([`Delete files failed: ${REMOTE_CONNECTIONS_OFF}`]);
    expect([tokenPrompt(), server.requests("POST", "/api/library/delete-files")]).toEqual([null, []]);
  });
});

describe("memory", () => {
  it("keeps the collapsed controls, the preset and its filter, and sort and direction after a page refresh, and not the search", async () => {
    const presets = (server: FakeServer) => {
      server.on("GET", "/api/presets", () => json([ALL_FAVORITES_PRESET]));
      server.on("POST", "/api/random", () => randomAnswer(playResponse(1)));
    };
    const first = await mountLibrary(libraryItems(3), presets);
    await openLibrary();
    await pickPreset("preset-favorites");
    fireEvent.change(sortSelect(), { target: { value: "Duration" } });
    await click(directionButton());
    fireEvent.input(searchBox(), { target: { value: "clip" } });
    await waitFor(() => expect(first.library.queries().at(-1)!.search).toBe("clip"));
    await click(collapseButton());
    const page = first.page;

    const { server, library } = await refresh(page, libraryItems(3), presets);
    expect(library.queries()[0]).toMatchObject({
      filterState: { favoritesMode: "only" },
      search: "",
      sortMode: "Duration",
      sortDescending: false
    });
    await openLibrary();
    expect(selectedPresetLabel()).toBe("Favorites");
    expect(sortSelect().value).toBe("Duration");
    expect(directionButton().textContent).toBe("Shortest → Longest");
    expect(searchBox().value).toBe("");
    expect(controlsShown()).toBe(false);

    await click(screen.getByRole("button", { name: "Play/Pause" }));
    const pick = server.requests("POST", "/api/random")[0]!.body;
    expect(pick).toMatchObject({ filterState: { favoritesMode: "only" } });
  });

  it("keeps the row height Ctrl+scroll over the grid zooms to after a page refresh", async () => {
    // Tiles three to a row at 160 px and at 213, and one more in a last row at the height the rows aim for, all in
    // view.
    const { page } = await mountLibrary(libraryItems(7));
    await openLibrary();
    expect(rowLayout().at(-1)!.height).toBe(160);

    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame"] });
    for (let notch = 0; notch < 3; notch++) {
      zoomInNotch();
    }
    await vi.advanceTimersByTimeAsync(1000);
    vi.useRealTimers();
    expect(rowLayout().at(-1)!.height).toBe(213);
    expect(localStorage.getItem("rr_device.library.rowHeight")).toBe("213");

    await refresh(page, libraryItems(7));
    await openLibrary();
    expect(rowLayout().at(-1)!.height).toBe(213);
    expect(rowLayout()[0]!.width).toBeCloseTo(rowsWidth(800), 6);
  });

  it("shows the row height and gap a zoom aims the rows at with Show layout measurements, until 3 seconds after it settles", async () => {
    keepSetting("developer.layoutMeasurements", true);
    await mountLibrary(libraryItems(7));
    await openLibrary();
    stubElementProperty(document.getElementById("library-overlay-body")!, "getBoundingClientRect", () => new DOMRect(600, 100, 400, 500));
    const figure = () => document.getElementById("layout-grid-zoom");
    expect(figure()).toBeNull();

    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame"] });
    zoomInNotch();
    // A few frames into the notch's ease, toward 176 px.
    await vi.advanceTimersByTimeAsync(80);
    expect(figure()!.textContent).toMatch(/^Rows 1(6[1-9]|7[0-5]) px · gap 2 px$/);
    // Settled 200 ms after the wheel stopped, and still shown 3 seconds after.
    await vi.advanceTimersByTimeAsync(3100);
    expect(figure()!.textContent).toBe("Rows 176 px · gap 2 px");
    await vi.advanceTimersByTimeAsync(100);
    expect(figure()).toBeNull();
    vi.useRealTimers();
  });

  it("shows a remembered preset renamed elsewhere by its new name, and one deleted as Default*, keeping its filter", async () => {
    const { page } = await mountLibrary(libraryItems(3), (server) => {
      server.on("GET", "/api/presets", () => json([ALL_FAVORITES_PRESET]));
    });
    await pickPreset("preset-favorites");

    const renamed = { ...ALL_FAVORITES_PRESET, id: "Faves", name: "Faves" };
    const second = await refresh(page, libraryItems(3), (server) => server.on("GET", "/api/presets", () => json([renamed])));
    await waitFor(() => expect(selectedPresetLabel()).toBe("Faves"));
    expect(second.library.queries().at(-1)).toMatchObject({ filterState: { favoritesMode: "only" } });

    const third = await refresh(second.page, libraryItems(3), (server) => server.on("GET", "/api/presets", () => json([])));
    await waitFor(() => expect(selectedPresetLabel()).toBe("Default*"));
    expect(third.library.queries().at(-1)).toMatchObject({ filterState: { favoritesMode: "only" } });
  });

  it("lists in the preset dropdown only the presets the active profile shows, while the default profile lists them all", async () => {
    const { page } = await mountLibrary(libraryItems(3), (server) => {
      server.on("GET", "/api/presets", () => json([ALL_FAVORITES_PRESET, UNRATED_PRESET]));
      server.on("GET", "/api/profiles", () => json(profileList([MAIN_PROFILE, { ...TRAVEL_PROFILE, hiddenPresetIds: ["preset-favorites"] }])));
    });
    await openLibrary();
    await waitFor(() => expect(presetLabels()).toEqual(["Default", "Favorites", "Unrated"]));

    await chooseProfile("Travel");
    expect(presetLabels()).toEqual(["Default", "Unrated"]);
    page.stream().emit("profilesChanged", 5, { ...profileList([MAIN_PROFILE, TRAVEL_PROFILE]), clientId: "another-client" });
    await flush();
    expect(presetLabels()).toEqual(["Default", "Favorites", "Unrated"]);
  });

  it("shows a remembered preset the active profile hides as Default*, keeping its filter", async () => {
    localStorage.setItem("rr_device.profiles.active", JSON.stringify({ id: TRAVEL_PROFILE.id, name: TRAVEL_PROFILE.name }));
    const presets = (server: FakeServer) => server.on("GET", "/api/presets", () => json([ALL_FAVORITES_PRESET, UNRATED_PRESET]));
    const { page } = await mountLibrary(libraryItems(3), (server) => {
      presets(server);
      server.on("GET", "/api/profiles", () => json(profileList([MAIN_PROFILE, TRAVEL_PROFILE])));
    });
    await pickPreset("preset-favorites");

    const second = await refresh(page, libraryItems(3), (server) => {
      presets(server);
      server.on("GET", "/api/profiles", () => json(profileList([MAIN_PROFILE, { ...TRAVEL_PROFILE, hiddenPresetIds: ["preset-favorites"] }])));
    });
    await waitFor(() => expect(selectedPresetLabel()).toBe("Default*"));
    expect(presetLabels()).not.toContain("Favorites");
    expect(second.library.queries().at(-1)).toMatchObject({ profileId: "travel", filterState: { favoritesMode: "only" } });
  });

  it("loads the filter and preset the profile keeps now, so its preset's update elsewhere shows unchanged, and the first pick uses it", async () => {
    const { page } = await mountLibrary(libraryItems(3), (server) => {
      server.on("GET", "/api/presets", () => json([BEACH_PRESET]));
    });
    await pickPreset("preset-beach");
    expect(keptFilter()).toMatchObject({ filterState: { includedTagIds: ["t-beach"] }, presetId: "preset-beach", unchanged: true });

    const shore = { ...BEACH_PRESET, filterState: { ...BEACH_PRESET.filterState, includedTagIds: ["t-shore"] } };
    keepFilter({ ...keptFilter()!, filterState: shore.filterState });
    const second = await refresh(page, libraryItems(3), (server) => {
      server.on("GET", "/api/presets", () => json([shore]));
      server.on("POST", "/api/random", () => randomAnswer(playResponse(1)));
    });
    await waitFor(() => expect(selectedPresetLabel()).toBe("Beach"));
    expect(second.library.queries().map((query) => query.filterState.includedTagIds)).toEqual([["t-shore"]]);
    await click(screen.getByRole("button", { name: "Play/Pause" }));
    expect(second.server.requests("POST", "/api/random")[0]!.body.filterState.includedTagIds).toEqual(["t-shore"]);
    // Loading it saves nothing.
    expect(second.server.requests("POST", "/api/profiles/default/filter")).toEqual([]);
  });

  it("keeps a changed filter's tags as they were, starred, as the open page keeps a tag no item held", async () => {
    keepFilter({
      filterState: { includedTagIds: ["t-beach"], excludedTagIds: [], includedSourceIds: [], onlyNeverPlayed: true },
      presetId: "preset-beach",
      unchanged: false
    });
    const shore = { ...BEACH_PRESET, filterState: { ...BEACH_PRESET.filterState, includedTagIds: ["t-shore"] } };
    const { library } = await mountLibrary(libraryItems(3), (server) => server.on("GET", "/api/presets", () => json([shore])));
    await waitFor(() => expect(selectedPresetLabel()).toBe("Beach*"));
    expect(library.queries().every((query) => query.filterState.includedTagIds[0] === "t-beach")).toBe(true);
  });

  it("sends a source in the profile's filter as it was, and counts it out of the sources there are now", async () => {
    keepFilter({
      filterState: { includedTagIds: [], excludedTagIds: [], includedSourceIds: ["source-gone"] },
      presetId: null,
      unchanged: false
    });
    const { library } = await mountLibrary(libraryItems(3), (server) => server.on("GET", "/api/sources", () => json(SOURCES)));
    expect(library.queries()[0].filterState.includedSourceIds).toEqual(["source-gone"]);
    await openLibrary();
    await waitFor(() => expect(lineText(filtersLine())).toBe("Filters: 0 of 3 sources"));
  });
});

describe("kept sources", () => {
  const MOVIES_NOTICE =
    "Library refresh found no media files in Movies (C:\\media\\movies), so it kept the library's 120 items from there. If the folder is on a drive or share, check that it's connected.";
  const LOG_LINE = statusLogLine("Library refresh kept the items of sources whose folder listed no media files", null, 0);

  /** A refresh status that lists the sources the run kept, while its source stage runs or once it has finished. */
  function keptSourcesStatus(runId: string, sourceStageDone: boolean, keptSources: RefreshKeptSource[]) {
    return {
      snapshot: refreshStatus({
        isRunning: true,
        runId,
        currentStage: sourceStageDone ? "fingerprintScan" : "sourceRefresh",
        keptSources,
        stages: { sourceRefresh: { percent: sourceStageDone ? 100 : 40, isComplete: sourceStageDone } }
      })
    };
  }

  it("waits for the source stage, loads the source list to name the folder, and names it once for the page's life", async () => {
    const { page, server } = await mountLibrary(libraryItems(3), (fake) => fake.on("GET", "/api/sources", () => json(SOURCES)));
    expect(server.requests("GET", "/api/sources")).toHaveLength(0);

    page.stream().emit("refreshStatusChanged", 2, keptSourcesStatus("run-1", false, [{ sourceId: "source-1", itemCount: 120 }]));
    await flush();
    expect(openNotices()).toEqual([]);
    expect(server.requests("GET", "/api/sources")).toHaveLength(0);

    page.stream().emit("refreshStatusChanged", 3, keptSourcesStatus("run-1", true, [{ sourceId: "source-1", itemCount: 120 }]));
    await waitFor(() => expect(openNotices()).toEqual([MOVIES_NOTICE]));
    expect(server.requests("GET", "/api/sources")).toHaveLength(1);
    await waitFor(() => expect(server.logLines()).toContain(LOG_LINE));
    expect(server.logLines().some((line) => line.includes("movies") || line.includes("Movies"))).toBe(false);
    await closeNotices();
    // The list behind the bell keeps it.
    fireEvent.click(screen.getByRole("button", { name: "Notifications" }));
    await flush();
    const recent = document.querySelectorAll('#notify-list [data-part="recent"] .notify-text');
    expect(Array.from(recent, (text) => text.textContent)).toEqual([MOVIES_NOTICE]);
    fireEvent.click(screen.getByRole("button", { name: "Notifications" }));
    await flush();

    page.stream().emit("refreshStatusChanged", 4, keptSourcesStatus("run-2", true, [{ sourceId: "source-1", itemCount: 120 }]));
    await flush();
    expect(openNotices()).toEqual([]);
  });

  it("names several folders in one notice from the source list already loaded", async () => {
    keepFilter({
      filterState: { includedTagIds: [], excludedTagIds: [], includedSourceIds: ["source-1"] },
      presetId: null,
      unchanged: false
    });
    const { page, server } = await mountLibrary(libraryItems(3), (fake) => fake.on("GET", "/api/sources", () => json(SOURCES)));
    await waitFor(() => expect(server.requests("GET", "/api/sources")).toHaveLength(1));

    page.stream().emit(
      "refreshStatusChanged",
      2,
      keptSourcesStatus("run-1", true, [
        { sourceId: "source-1", itemCount: 120 },
        { sourceId: "source-2", itemCount: 1000 }
      ])
    );
    await waitFor(() =>
      expect(openNotices()).toEqual([
        `Library refresh found no media files in Movies (C:\\media\\movies) and Photos (C:\\media\\photos), so it kept the library's ${(1120).toLocaleString()} items from them. If the folders are on a drive or share, check that it's connected.`
      ])
    );
    expect(server.requests("GET", "/api/sources")).toHaveLength(1);
  });

  it("loads the source list again when it lacks a kept source, and leaves out a source it still lacks", async () => {
    keepFilter({
      filterState: { includedTagIds: [], excludedTagIds: [], includedSourceIds: ["source-2"] },
      presetId: null,
      unchanged: false
    });
    // The Filters line loads the list before Movies is added.
    let listed = [SOURCES[1]!];
    const { page, server } = await mountLibrary(libraryItems(3), (fake) => fake.on("GET", "/api/sources", () => json(listed)));
    await waitFor(() => expect(server.requests("GET", "/api/sources")).toHaveLength(1));
    listed = SOURCES;

    page.stream().emit(
      "refreshStatusChanged",
      2,
      keptSourcesStatus("run-1", true, [
        { sourceId: "source-1", itemCount: 120 },
        { sourceId: "source-hidden", itemCount: 4 }
      ])
    );
    await waitFor(() => expect(openNotices()).toEqual([MOVIES_NOTICE]));
    expect(server.requests("GET", "/api/sources")).toHaveLength(2);
  });
});

describe("queueing from the Library", () => {
  const mediaUrl = (index: number) => `${API_BASE_URL}/api/media/item-${index}?token=t`;

  function mountQueueable(setup: (server: FakeServer) => void = () => {}): Promise<LibraryPage> {
    return mountLibrary(libraryItems(3), (server) => {
      server.startsSessionsFor(playResponse(1), playResponse(2), playResponse(3));
      setup(server);
    });
  }

  it("a tile's Play next and Add to queue queue its item without playing it, and Next then plays them in turn", async () => {
    const { server } = await mountQueueable();
    await openLibrary();
    await click(tile("item-1")!);
    await waitFor(() => expect(video().src).toBe(mediaUrl(1)));

    for (const [itemId, label] of [["item-3", "Add to queue"], ["item-2", "Play next"]] as const) {
      rightClick(tile(itemId)!);
      await flush();
      await click(menuItemIn(contextMenuShown()!, label));
    }
    expect([video().src, server.sessionStarts("item-2"), server.sessionStarts("item-3")]).toEqual([mediaUrl(1), [], []]);
    expect(popupsShown()).toContain(PLAY_NEXT.done(countText(1, "file")));
    expect(server.requests("POST", "/api/library/items")).toEqual([]);

    await click(document.getElementById("next-btn")!);
    await waitFor(() => expect(video().src).toBe(mediaUrl(2)));
    await click(document.getElementById("next-btn")!);
    await waitFor(() => expect(video().src).toBe(mediaUrl(3)));
  });

  it("a selection joins in the Library's order, which Play then plays from with nothing playing", async () => {
    const { server } = await mountQueueable();
    await openLibrary();
    await click(check("item-3"));
    await click(tile("item-1")!);

    await pickAction("Add to queue");
    await flush();
    expect(server.requests("POST", "/api/library/items").map((call) => call.body)).toEqual([
      { itemIds: ["item-3", "item-1"], sortMode: "Name", sortDescending: false }
    ]);
    expect(popupsShown()).toContain(ADD_TO_QUEUE.done(countText(2, "file")));
    expect(server.requests("POST", "/api/playback/sessions")).toEqual([]);

    await click(document.getElementById("play-btn")!);
    await waitFor(() => expect(video().src).toBe(mediaUrl(1)));
    await click(document.getElementById("next-btn")!);
    await waitFor(() => expect(video().src).toBe(mediaUrl(3)));
  });

  it("a read that fails shows its failure in the notice and queues nothing", async () => {
    const reason = "The library is busy.";
    const { server } = await mountQueueable((server) => server.on("POST", "/api/library/items", () => json({ error: reason }, 503)));
    await openLibrary();
    await click(check("item-2"));
    await click(tile("item-1")!);

    await pickAction("Play next");
    await waitFor(() => expect(openNotices()).toEqual([requestFailure(QUEUE_FAILED, new HttpStatusError(503, reason)).text]));
    await closeNotices();
    await click(document.getElementById("next-btn")!);
    // With nothing queued, Next picks at random.
    await waitFor(() => expect(server.requests("POST", "/api/random")).toHaveLength(1));
    expect(server.requests("POST", "/api/playback/sessions")).toEqual([]);
  });
});

describe("a tile's menu", () => {
  const MENU_WIDTH = 240;
  const MENU_HEIGHT = 300;

  function ringed(itemId: string): boolean {
    return tile(itemId)!.classList.contains(MENU_RING_CLASS);
  }

  it("keeps clear of the screen's safe-area insets, as a camera cutout at the side and a home indicator at the bottom", async () => {
    useStylesheet();
    stubContextMenuSize(MENU_WIDTH, MENU_HEIGHT);
    stubSafeAreaInsets({ left: 47, bottom: 21 });
    await mountLibrary(libraryItems(3));
    await openLibrary();

    // Below the point it would fit the window, but not above the home indicator, so it opens above the point.
    const y = window.innerHeight - MENU_HEIGHT - 20;
    rightClick(tile("item-1")!, 10, y);
    await flush();
    expect(contextMenuPlace(MENU_WIDTH, MENU_HEIGHT)).toEqual({ left: 47 + 8, top: y - MENU_HEIGHT });
  });

  it("opens at a mouse's right-click in place of the browser's menu, in the fullscreen stage, with the tile ringed and the items that apply to it", async () => {
    useStylesheet();
    stubContextMenuSize(MENU_WIDTH, MENU_HEIGHT);
    // A favorite, a blacklisted item, and a played one.
    const { server } = await mountLibrary(itemsInEveryState(3));
    await openLibrary();

    expect(rightClick(tile("item-1")!, 120, 140)).toBe(false);
    await flush();
    const menu = contextMenuShown()!;
    expect(document.getElementById("fullscreen-stage")!.contains(menu)).toBe(true);
    expect(panel().contains(menu)).toBe(false);
    const host = document.getElementById("context-menu")!;
    expect([currentStyle(host).position, currentStyle(host).zIndex]).toEqual(["fixed", "1500"]);
    expect(contextMenuPlace(MENU_WIDTH, MENU_HEIGHT)).toEqual({ left: 120, top: 140 });
    expect(menuLabels(menu)).toEqual(
      new Set(["Select", "Play next", "Add to queue", "Remove from favorites", "Add to blacklist", "Rate…", "Edit tags…", "Edit metadata…", "Show info", "Clear playback stats…", "Clear resume points…", "Copy title", "Copy name", "Copy path", "Delete file…"])
    );
    expect([menuItemIn(menu, "Clear playback stats…").disabled, menuItemIn(menu, "Clear playback stats…").title]).toEqual([true, CLEAR_PLAYBACK_STATS.nothingReason]);
    expect(ringed("item-1")).toBe(true);
    expect(stylesheetText()).toMatch(/\.menu-ring::after \{[^}]*border:/);
    // Its items come from the loaded tile, so it asks the server nothing.
    expect(server.requests("POST", "/api/library/item-summary")).toEqual([]);
    // A right-click on the menu opens nothing more.
    expect(fireEvent.contextMenu(menu)).toBe(false);

    // Near the window's bottom-right corner, it opens on the pointer's other sides.
    rightClick(tile("item-3")!, 1000, 700);
    await flush();
    expect(contextMenuPlace(MENU_WIDTH, MENU_HEIGHT)).toEqual({ left: 760, top: 400 });
    expect([ringed("item-1"), ringed("item-3")]).toEqual([false, true]);
    expect(menuItemIn(contextMenuShown()!, "Clear playback stats…").disabled).toBe(false);
  });

  it("acts on that tile alone, and a pick closes it before the action's dialog opens", async () => {
    const { server, page } = await mountLibrary(libraryItems(3), (fake) => {
      fake.on("POST", "/api/bulk/item-state", () => json({ count: 1 }));
    });
    await openLibrary();

    rightClick(tile("item-2")!);
    await flush();
    await click(menuItemIn(contextMenuShown()!, "Add to favorites"));
    expect([contextMenuShown(), ringed("item-2")]).toEqual([null, false]);
    expect(server.requests("POST", "/api/bulk/item-state").map((call) => call.body)).toEqual([
      { itemIds: ["item-2"], flag: "favorite", value: true, clientId: page.clientId() }
    ]);
    await waitFor(() => expect(popupsShown()).toEqual(["Added 1 item to favorites."]));

    rightClick(tile("item-3")!);
    await flush();
    await click(menuItemIn(contextMenuShown()!, "Rate…"));
    expect(contextMenuShown()).toBeNull();
    expect(findDialog("Rate 1 item")).not.toBeNull();
  });

  it("on a selected tile acts on the selection, and on a tile outside it acts on that tile alone, keeping the selection even as it deletes the file", async () => {
    const { server } = await mountLibrary(libraryItems(3), (fake) => {
      fake.on("GET", "/control/access", () => status(204));
      fake.on("POST", "/api/library/delete-files", () => json({ deletedCount: 1, failedItemIds: [] }));
    });
    await openLibrary();
    await click(check("item-1"));
    await click(tile("item-2")!);

    rightClick(tile("item-2")!);
    await flush();
    expect(menuLabels(contextMenuShown()!).has("Delete files…")).toBe(true);
    expect(ringed("item-2")).toBe(false);
    // A press outside closes the menu and leaves the selection.
    await pressOutside();
    expect([contextMenuShown(), selecting()]).toEqual([null, true]);

    rightClick(tile("item-3")!);
    await flush();
    expect(menuLabels(contextMenuShown()!).has("Delete file…")).toBe(true);
    expect(ringed("item-3")).toBe(true);
    await click(menuItemIn(contextMenuShown()!, "Delete file…"));
    await click(buttonIn(dialogWith("Permanently delete 1 file from disk and remove it from the library? This can't be undone."), "Delete 1 File"));
    expect(server.requests("POST", "/api/library/delete-files").map((call) => call.body)).toEqual([{ itemIds: ["item-3"] }]);
    expect([selecting(), selectedTiles()]).toEqual([true, ["item-1", "item-2"]]);
  });

  it("Edit tags… on a tile alone opens the Tags tab on its item, naming it", async () => {
    const { server } = await mountLibrary(libraryItems(3), serveTagCounts);
    await openLibrary();

    rightClick(tile("item-2")!);
    await flush();
    await click(menuItemIn(contextMenuShown()!, "Edit tags…"));
    await waitFor(() => expect(tagsTabShown()).toBe(true));
    await waitFor(() => expect(server.requests("POST", "/api/tag-editor/model").map((call) => call.body)).toContainEqual({ itemIds: ["item-2"] }));
    expect([tagTargetLine().hidden, tagTargetLine().textContent, tagTargetLine().title]).toEqual([false, "Editing tags for clip 2", "clip 2"]);
    await waitFor(() => expect(tagChip("Calm").classList.contains("state-all")).toBe(true));
    expect([tagChipButtons("Calm"), tagChipButtons("Sunset")]).toEqual([["Remove from item"], ["Add to item"]]);
    expect(document.querySelector("#tag-editor .category-count")?.getAttribute("title")).toBe("2 tags on this item");
  });

  it("shows the Selection actions menu's items for the same items, and each of the two closes the other", async () => {
    await mountLibrary(itemsInEveryState(3));
    await openLibrary();
    await click(check("item-1"));
    await click(tile("item-2")!);
    await click(tile("item-3")!);
    await click(barButton("Selection actions"));
    const selectionItems = menuLabels(selectionMenu());

    rightClick(tile("item-2")!);
    await flush();
    expect(selectionMenu().hidden).toBe(true);
    expect(menuLabels(contextMenuShown()!)).toEqual(selectionItems);

    await click(barButton("Selection actions"));
    expect([contextMenuShown(), selectionMenu().hidden]).toEqual([null, false]);
  });

  it("closes on a press outside it, the Library tab hiding, and its tile leaving the results", async () => {
    const { page, library } = await mountLibrary(libraryItems(3));
    await openLibrary();

    rightClick(tile("item-1")!);
    await flush();
    fireEvent.pointerDown(tile("item-3")!);
    await flush();
    expect(contextMenuShown()).toBeNull();

    rightClick(tile("item-1")!);
    await flush();
    await click(panelTab("Filter"));
    expect(contextMenuShown()).toBeNull();
    await click(panelTab("Library"));

    rightClick(tile("item-1")!);
    await flush();
    library.items = library.items.filter((item) => item.id !== "item-1");
    page.stream().emit("itemsRemoved", 2, { itemIds: ["item-1"] });
    await waitFor(() => expect(contextMenuShown()).toBeNull());
  });

  it("opens at a long press with a finger, where it began, with the tile ringed, selecting and playing nothing", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    useStylesheet();
    stubContextMenuSize(MENU_WIDTH, MENU_HEIGHT);
    const { server } = await mountLibrary(libraryItems(3));
    await openLibrary();
    // As a surface with a menu, a tile shows no callout of the browser's own.
    expect(tile("item-1")!.classList.contains("menu-surface")).toBe(true);
    expect(stylesheetText()).toMatch(/\.menu-surface \{\s*-webkit-touch-callout: none;\s*\}/);

    fireEvent.pointerDown(tile("item-1")!, { pointerType: "touch", pointerId: 1, isPrimary: true, button: 0, clientX: 120, clientY: 140 });
    await vi.advanceTimersByTimeAsync(500);
    // Chrome on Android sends `contextmenu` for a long press, which opens nothing more.
    expect(fireEvent.contextMenu(tile("item-1")!, { clientX: 120, clientY: 140 })).toBe(false);
    await flush();
    expect(contextMenuPlace(MENU_WIDTH, MENU_HEIGHT)).toEqual({ left: 120, top: 140 });
    expect(menuLabels(contextMenuShown()!).has("Select")).toBe(true);
    expect(ringed("item-1")).toBe(true);
    // The click it ends with, which lands on the menu's corner, picks nothing.
    fireEvent.pointerUp(tile("item-1")!, { pointerType: "touch", pointerId: 1, button: 0, clientX: 120, clientY: 140 });
    await click(menuItemIn(contextMenuShown()!, "Select"));
    expect([contextMenuShown() !== null, selectedTiles()]).toEqual([true, []]);
    await flush();
    expect(server.requests("POST", "/api/playback/sessions")).toEqual([]);

    // A scroll of the grid closes it.
    fireEvent.scroll(gridScroll());
    expect([contextMenuShown(), ringed("item-1")]).toEqual([null, false]);
  });

  it("opens at a long press while selecting: on a tile outside the selection with Select, which adds it, and on a selected tile for the selection", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await mountLibrary(libraryItems(3));
    await openLibrary();
    await click(check("item-1"));

    await fingerPress(tile("item-1")!, 500);
    expect(menuLabels(contextMenuShown()!).has("Select")).toBe(false);
    expect([ringed("item-1"), selectedTiles()]).toEqual([false, ["item-1"]]);
    await pressOutside();

    await fingerPress(tile("item-2")!, 500);
    expect(ringed("item-2")).toBe(true);
    await click(menuItemIn(contextMenuShown()!, "Select"));
    expect([contextMenuShown(), selectedTiles()]).toEqual([null, ["item-1", "item-2"]]);
  });

  it("on a selection past the loaded tiles asks the server once what it is, and shows only the items that apply", async () => {
    const { server, ids } = await selectAllItems(undefined, libraryItems(MATCHING));

    rightClick(tile("item-2")!);
    await flush();
    expect(server.requests("POST", "/api/library/item-summary").map((call) => call.body)).toEqual([{ itemIds: ids }]);
    expect(menuLabels(contextMenuShown()!)).toEqual(
      new Set(["Play next", "Add to queue", "Add to favorites", "Add to blacklist", "Rate…", "Edit tags…", "Edit metadata…", "Show info", "Clear playback stats…", "Clear resume points…", "Delete files…"])
    );
    expect(menuItemIn(contextMenuShown()!, "Clear playback stats…").title).toBe(CLEAR_PLAYBACK_STATS.nothingReason);
  });
});

describe("a menu on one item's file", () => {
  /** The server's version for a browser on the server machine, while it has a desktop to open its file manager in. */
  function offerFileManager(server: FakeServer): void {
    server.on("GET", "/api/version", () => json({ ...VERSION_ANSWER, capabilities: ["api.showInFileManager"] }));
  }

  /** The Selection actions menu's items, once it opens. */
  async function selectionActions(): Promise<Set<string>> {
    await click(barButton("Selection actions"));
    return menuLabels(selectionMenu());
  }

  /** Which of the file items a menu's `labels` include. */
  function fileItems(labels: Set<string>): string[] {
    return ["Copy title", "Copy name", "Copy path", "Show in File Manager", "Delete file…", "Delete files…"].filter((label) => labels.has(label));
  }

  it("a tile's menu on that tile alone has Copy title, Copy name, and Copy path, and Show in File Manager while the server lists it", async () => {
    await mountLibrary(libraryItems(3));
    await openLibrary();
    rightClick(tile("item-2")!);
    await flush();
    expect(fileItems(menuLabels(contextMenuShown()!))).toEqual(["Copy title", "Copy name", "Copy path", "Delete file…"]);

    resetPage();
    await mountLibrary(libraryItems(3), offerFileManager);
    await openLibrary();
    rightClick(tile("item-2")!);
    await flush();
    expect(fileItems(menuLabels(contextMenuShown()!))).toEqual(["Copy title", "Copy name", "Copy path", "Show in File Manager", "Delete file…"]);
  });

  it("Selection actions on one selected item has them too, and neither menu has them on several", async () => {
    await mountLibrary(libraryItems(3), offerFileManager);
    await openLibrary();
    await click(check("item-2"));
    expect(fileItems(await selectionActions())).toEqual(["Copy title", "Copy name", "Copy path", "Show in File Manager", "Delete file…"]);
    await pressOutside();

    await click(tile("item-3")!);
    expect(selectedTiles()).toEqual(["item-2", "item-3"]);
    expect(fileItems(await selectionActions())).toEqual(["Delete files…"]);
    await pressOutside();
    rightClick(tile("item-2")!);
    await flush();
    expect(fileItems(menuLabels(contextMenuShown()!))).toEqual(["Delete files…"]);
  });

  it("Selection actions on one selected item whose tile isn't loaded reads that item, and has them, Copy title copying the title read", async () => {
    const writeText = stubClipboard();
    const items = [libraryItem(1, { title: "Rooftop at sunset" }), ...libraryItems(MATCHING).slice(1)];
    const { server, library } = await mountLibrary(items, (fake, served) => {
      offerFileManager(fake);
      fake.on("POST", "/api/library/item", (call) => json(served.items.find((item) => item.id === call.body?.id)));
    });
    await openLibrary();
    await click(check("item-1"));
    // Reversed, item-1 comes last, past the tiles loaded, and a sort change keeps the selection.
    library.items = [...library.items].reverse();
    await click(directionButton());
    await waitFor(() => expect(tile(`item-${MATCHING}`)).not.toBeNull());
    expect([tile("item-1"), selectedCountText()]).toEqual([null, `1 / ${grouped(MATCHING)} selected`]);

    expect(fileItems(await selectionActions())).toEqual(["Copy title", "Copy name", "Copy path", "Show in File Manager", "Delete file…"]);
    expect(server.requests("POST", "/api/library/item").map((call) => call.body)).toEqual([{ id: "item-1" }]);
    expect(server.requests("POST", "/api/library/item-summary").map((call) => call.body)).toEqual([{ itemIds: ["item-1"] }]);
    await click(menuItemIn(selectionMenu(), "Copy title"));
    await waitFor(() => expect(writeText.mock.calls).toEqual([["Rooftop at sunset"]]));
  });

  it("Selection actions on one selected item whose tile isn't loaded offers Clear resume points… while the server says it has a place", async () => {
    const items = [libraryItem(1, { resumePosition: { positionSeconds: 30, durationSeconds: 120 } }), ...libraryItems(MATCHING).slice(1)];
    const { library } = await mountLibrary(items, (fake, served) => {
      // The single-item read carries no resume point, as the server's doesn't: only the list query adds one.
      fake.on("POST", "/api/library/item", (call) => {
        const { resumePosition: _place, ...read } = served.items.find((item) => item.id === call.body?.id) as Record<string, unknown>;
        return json(read);
      });
    });
    await openLibrary();
    await click(check("item-1"));
    library.items = [...library.items].reverse();
    await click(directionButton());
    await waitFor(() => expect(tile(`item-${MATCHING}`)).not.toBeNull());
    expect(tile("item-1")).toBeNull();

    await selectionActions();

    expect(menuItemIn(selectionMenu(), "Clear resume points…").disabled).toBe(false);
  });

  it("Selection actions on one selected item whose read fails has every add and remove, Fetch from TMDB, and no file items, and logs it", async () => {
    const { server, library } = await mountLibrary(libraryItems(MATCHING), (fake) => {
      offerFileManager(fake);
      fake.on("POST", "/api/library/item", () => json({ error: "The library is busy." }, 503));
    });
    await openLibrary();
    await click(check("item-1"));
    library.items = [...library.items].reverse();
    await click(directionButton());
    await waitFor(() => expect(tile(`item-${MATCHING}`)).not.toBeNull());
    expect(tile("item-1")).toBeNull();

    expect(await selectionActions()).toEqual(
      new Set([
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
        // Whether the item is in a source of movies is unknown, so the menu offers it, as it does every add and remove.
        "Fetch from TMDB",
        "Clear playback stats…",
        "Clear resume points…",
        "Delete file…"
      ])
    );
    expect(menuItem("Clear playback stats…").disabled).toBe(false);
    await waitFor(() => expect(server.logLines()).toContain("library=item-read-failed status=503"));
    expect(openNotices()).toEqual([]);
  });

  it("Copy path copies the tile's full path and says so with its name, and Show in File Manager opens the server's file manager at it", async () => {
    const writeText = stubClipboard();
    const { server } = await mountLibrary(libraryItems(3), (fake) => {
      offerFileManager(fake);
      fake.on("POST", "/api/show-in-file-manager/item-2", () => status(204));
    });
    await openLibrary();

    rightClick(tile("item-2")!);
    await flush();
    await click(menuItemIn(contextMenuShown()!, "Copy path"));
    await waitFor(() => expect(popupsShown()).toEqual(["Path copied. | clip 2.mp4"]));
    expect(writeText.mock.calls).toEqual([["C:\\media\\clip 2.mp4"]]);

    rightClick(tile("item-2")!);
    await flush();
    await click(menuItemIn(contextMenuShown()!, "Show in File Manager"));
    await waitFor(() => expect(popupsShown()).toEqual(["Opened in the file manager. | clip 2.mp4"]));
    expect(server.requests("POST", "/api/show-in-file-manager/item-2")).toHaveLength(1);
  });

  it("Copy title copies a tile's title, or else its file's name without the extension, and Copy name its whole file name", async () => {
    const writeText = stubClipboard();
    await mountLibrary([libraryItem(1, { title: "Rooftop at sunset" }), libraryItem(2), libraryItem(3)]);
    await openLibrary();
    const copied = async (itemId: string, label: string) => {
      rightClick(tile(itemId)!);
      await flush();
      const before = writeText.mock.calls.length;
      await click(menuItemIn(contextMenuShown()!, label));
      await waitFor(() => expect(writeText.mock.calls).toHaveLength(before + 1));
      return writeText.mock.calls.at(-1)![0];
    };

    expect(await copied("item-1", "Copy title")).toBe("Rooftop at sunset");
    expect(await copied("item-1", "Copy name")).toBe("clip 1.mp4");
    expect(await copied("item-2", "Copy title")).toBe("clip 2");
    expect(await copied("item-2", "Copy name")).toBe("clip 2.mp4");
  });

  it("Rate… on one rated item opens the Rate dialog at its rating, ready to Rate", async () => {
    stubStarLayout();
    await mountLibrary([libraryItem(1), libraryItem(2, { rating: 3.5 }), libraryItem(3)]);
    await openLibrary();

    rightClick(tile("item-2")!);
    await flush();
    await click(menuItemIn(contextMenuShown()!, "Rate…"));
    const dialog = dialogWith("Rate 1 item");
    expect([starsShown(dialog.querySelector<HTMLElement>(".rating")!), dialog.querySelector(".rate-dialog-words")?.textContent]).toEqual([3.5, "3.5 stars"]);
    expect(buttonIn(dialog, "Rate").disabled).toBe(false);
  });

  it("Rate… on several rated items opens the Rate dialog with no rating chosen", async () => {
    stubStarLayout();
    await mountLibrary([libraryItem(1, { rating: 4 }), libraryItem(2, { rating: 4 }), libraryItem(3)]);
    await openLibrary();
    await click(check("item-1"));
    await click(tile("item-2")!);

    await click(barButton("Selection actions"));
    await click(menuItem("Rate…"));
    const dialog = dialogWith("Rate 2 items");
    expect([starsShown(dialog.querySelector<HTMLElement>(".rating")!), dialog.querySelector(".rate-dialog-words")?.textContent]).toEqual([0, "Choose a rating"]);
    expect(buttonIn(dialog, "Rate").disabled).toBe(true);
  });
});
