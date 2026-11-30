// @vitest-environment happy-dom
import { fireEvent, screen, waitFor } from "@testing-library/preact";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { statusLogLine } from "../../logging/relayLogLines";
import { renderStartupError } from "../../shell";
import { REFRESH_GATHER_MS } from "../../stats/coalescedRefresh";
import { takesText } from "../../ui/menuOpener";
import { refreshStatus } from "../refreshStatus";
import {
  COMPATIBLE_VERSION,
  FakeServer,
  IPHONE_USER_AGENT,
  json,
  mountPage,
  openNotices,
  pageReady,
  pickPreset,
  presetSelect,
  randomAnswer,
  resetPage,
  selectable,
  settle,
  status,
  stylesheetText,
  unauthorizedLogLine,
  useStylesheet
} from "./pageHarness";

const FAVORITES_PRESET = {
  id: "preset-favorites",
  kind: "filter" as const,
  name: "Favorites",
  filterState: {
    favoritesMode: "only",
    blacklistedMode: "excluded",
    onlyNeverPlayed: false,
    onlyKnownDuration: false,
    onlyKnownLoudness: false,
    audioFilter: 0,
    mediaTypeFilter: 0,
    globalMatchMode: true,
    selectedTags: [],
    excludedTags: [],
    includedSourceIds: []
  }
};

const VIDEO_ITEM = {
  id: "C:\\media\\holiday clip.mp4",
  itemId: "item-video",
  displayName: "holiday clip.mp4",
  mediaType: "video",
  durationSeconds: 65,
  mediaUrl: "/api/media/item-video?token=t",
  isFavorite: false,
  isBlacklisted: false
};

function optionLabels(select: HTMLSelectElement): string[] {
  return Array.from(select.options).map((option) => option.textContent ?? "");
}

function selectedLabel(select: HTMLSelectElement): string {
  return select.options[select.selectedIndex]?.textContent ?? "";
}

/** The lasting state the player's indicator shows, or null. */
function indicatorState(): string | null {
  return document.querySelector<HTMLElement>("#player-indicator")?.dataset.state ?? null;
}

function indicatorTitle(): string {
  return document.querySelector("#player-indicator .player-indicator-text")?.textContent ?? "";
}

function selectedPresetLabelText(): string {
  const select = presetSelect();
  return select.options[select.selectedIndex]?.textContent ?? "";
}

/** The popups showing, each as its first line, leaving out any that are fading out. */
function toastTexts(): string[] {
  return Array.from(document.querySelectorAll<HTMLElement>("#toasts .toast:not(.is-leaving)")).map(
    (toast) => toast.querySelector(".toast-text > div")?.textContent ?? ""
  );
}

/** The lines the page relayed for `text`, a message or a state with no message, whatever was playing. */
function relayedLines(server: FakeServer, text: string): string[] {
  return server.logLines().filter((line) => line.startsWith(`status=${text} hasCurrent=`));
}

async function startRandomPick(): Promise<void> {
  fireEvent.click(screen.getByText("Tap to play, or open the panel to choose a preset or filter."));
  await settle();
}

beforeEach(() => {
  resetPage();
});

describe("startup and connection", () => {
  it("checks the server version, loads presets, and opens the event stream with the device's identity", async () => {
    localStorage.setItem("rr_clientId", "client-kept");
    sessionStorage.setItem("rr_sessionId", "session-kept");
    const page = mountPage();

    await pageReady(page.server);
    expect(page.server.requests("GET", "/api/version")).toHaveLength(1);
    expect(page.server.requests("GET", "/api/presets")).toHaveLength(1);

    const stream = page.stream();
    expect(stream.param("clientId")).toBe("client-kept");
    expect(stream.param("sessionId")).toBe("session-kept");
    expect(stream.param("clientType")).toBe("web");
    expect(stream.param("deviceName")).toMatch(/^Web Browser \(/);
    expect(stream.param("lastEventId")).toBeNull();
  });

  it("creates and keeps a client id in localStorage and a session id in sessionStorage", async () => {
    const page = mountPage();
    await settle();

    expect(page.clientId()).not.toBe("");
    expect(page.sessionId()).not.toBe("");
    expect(page.stream().param("clientId")).toBe(page.clientId());
    expect(page.stream().param("sessionId")).toBe(page.sessionId());
  });

  it("relays the event stream opening, which shows nothing, and reconnects with the last event ID", async () => {
    vi.useFakeTimers();
    const page = mountPage();
    await vi.advanceTimersByTimeAsync(0);

    const first = page.stream();
    first.open();
    await vi.advanceTimersByTimeAsync(0);
    expect(page.server.logLines()).toContain(statusLogLine("SSE connected", null, 0));

    first.emit("streamOpened", 7, {});
    first.fail();
    await vi.advanceTimersByTimeAsync(0);
    // The stream is still down, so Reconnecting… hasn't ended, and the first open said nothing either.
    expect(relayedLines(page.server, "Reconnected.")).toEqual([]);
    expect(first.closed).toBe(true);

    await vi.advanceTimersByTimeAsync(1000);
    expect(page.streams()).toHaveLength(2);
    expect(page.stream().param("lastEventId")).toBe("7");
  });

  it("says Reconnecting… while the server can't be reached, relayed once, until the stream opens and a check reaches it, then Reconnected.", async () => {
    const page = mountPage();
    await pageReady(page.server);
    let reachable = true;
    page.server.on("GET", "/api/version", () => {
      if (!reachable) {
        throw new TypeError("Load failed");
      }
      return json(COMPATIBLE_VERSION);
    });
    page.stream().open();
    await settle();
    expect(indicatorState()).toBeNull();

    reachable = false;
    page.stream().fail();
    await settle();
    expect(indicatorState()).toBe("reconnecting");
    expect(indicatorTitle()).toBe("Reconnecting…");
    page.stream().fail();
    await settle();
    expect(indicatorState()).toBe("reconnecting");
    expect(page.server.logLines().filter((line) => line.startsWith("status=Reconnecting…"))).toHaveLength(1);

    // The stream opening isn't enough: the check on the open has to reach the server.
    page.stream().open();
    await settle();
    expect(indicatorState()).toBe("reconnecting");
    expect(relayedLines(page.server, "Reconnected.")).toEqual([]);
    reachable = true;
    page.stream().open();
    await settle();
    expect(indicatorState()).toBeNull();
    // Reconnected. pops up once Reconnecting… ends, and relays its text.
    await waitFor(() => expect(page.server.logLines()).toContain(statusLogLine("Reconnected.", null, 0)));
  });

  it("loads the page once a server that couldn't be reached at page load answers, ending Reconnecting…", async () => {
    const server = new FakeServer();
    let reachable = false;
    server.on("GET", "/api/version", () => {
      if (!reachable) {
        throw new TypeError("Failed to fetch");
      }
      return json(COMPATIBLE_VERSION);
    });
    const page = mountPage({ server });
    await waitFor(() => expect(indicatorState()).toBe("reconnecting"));
    expect(server.requests("GET", "/api/presets")).toHaveLength(0);

    reachable = true;
    page.stream().open();
    await waitFor(() => expect(indicatorState()).toBeNull());
    await waitFor(() => expect(server.requests("GET", "/api/presets")).toHaveLength(1));
    // The check that finds it ready runs after the stream opens, and ends Reconnecting….
    expect(server.logLines()).toContain(statusLogLine("Ready (API 2)", null, 0));
    await waitFor(() => expect(server.logLines()).toContain(statusLogLine("Reconnected.", null, 0)));
  });

  it("says Running without a library while the server has none, not Reconnecting… for the stream it refuses, and loads once it has one", async () => {
    const server = new FakeServer();
    let library = "damaged";
    server.on("GET", "/api/version", () =>
      json({ ...COMPATIBLE_VERSION, libraryState: library, libraryMessage: library === "ready" ? null : "The library is damaged." })
    );
    const page = mountPage({ server });
    await waitFor(() => expect(indicatorState()).toBe("nolibrary"));
    expect(indicatorTitle()).toBe("Running without a library");
    expect(selectedPresetLabelText()).toBe("Running without a library");
    page.stream().fail();
    await settle();
    page.stream().fail();
    await settle();
    expect(indicatorState()).toBe("nolibrary");
    expect(server.requests("GET", "/api/presets")).toHaveLength(0);
    expect(server.requests("POST", "/api/library/query")).toHaveLength(0);

    library = "ready";
    page.stream().open();
    await waitFor(() => expect(indicatorState()).toBeNull());
    await waitFor(() => expect(server.requests("GET", "/api/presets")).toHaveLength(1));
  });

  it("says Running with default settings in a warning popup as the page connects, once for that server run, and in the bell's Now, not on the player", async () => {
    const message =
      "The server couldn't read core-settings.json, so it started with default settings and kept the file as core-settings.json.unreadable.";
    const server = new FakeServer();
    let settingsMessage: string | null = message;
    server.on("GET", "/api/version", () => json({ ...COMPATIBLE_VERSION, settingsMessage }));
    const page = mountPage({ server });
    await waitFor(() => expect(toastTexts()).toEqual(["Running with default settings"]));
    const toast = document.querySelector<HTMLElement>("#toasts .toast")!;
    expect(toast.classList.contains("is-warning")).toBe(true);
    expect(toast.querySelector(".toast-text")!.textContent).toContain(message);
    await pageReady(server);
    expect(indicatorState()).toBeNull();

    const nowRows = () =>
      [...document.querySelectorAll<HTMLElement>('#notify-list [data-part="now"] .notify-entry')].map((row) => [
        row.querySelector(".notify-text")!.textContent,
        row.querySelector(".notify-detail")?.textContent ?? null
      ]);
    fireEvent.click(document.getElementById("notify-btn")!);
    await waitFor(() => expect(nowRows()).toEqual([["Running with default settings", message]]));
    fireEvent.click(document.getElementById("notify-btn")!);

    // A later check of the same server run says nothing more.
    const popupsLogged = () => server.logLines().filter((line) => line.startsWith("status=Running with default settings")).length;
    const checks = server.requests("GET", "/api/version").length;
    page.stream().fail();
    await settle();
    page.stream().open();
    await waitFor(() => expect(server.requests("GET", "/api/version").length).toBeGreaterThan(checks));
    await settle();
    expect(popupsLogged()).toBe(1);

    // A restarted server reads the default settings it saved, and the state ends.
    settingsMessage = null;
    const checksBeforeRestart = server.requests("GET", "/api/version").length;
    page.stream().fail();
    await settle();
    page.stream().open();
    await waitFor(() => expect(server.requests("GET", "/api/version").length).toBeGreaterThan(checksBeforeRestart));
    await settle();
    fireEvent.click(document.getElementById("notify-btn")!);
    await waitFor(() => expect(document.querySelector<HTMLElement>('#notify-list [data-part="now"]')!.hidden).toBe(true));
  });

  it("says Server not compatible while the server fails the compatibility check", async () => {
    const server = new FakeServer();
    server.on("GET", "/api/version", () => json({ ...COMPATIBLE_VERSION, apiVersion: "99", supportedApiVersions: ["99"], minimumCompatibleApiVersion: "99" }));
    mountPage({ server });
    await waitFor(() => expect(indicatorState()).toBe("incompatible"));
    expect(indicatorTitle()).toBe("Server not compatible");
    expect(document.querySelector("#player-indicator")!.classList.contains("is-warning")).toBe(true);
  });

  it("reconnects the event stream when the page becomes visible, gains focus, is shown, or comes online", async () => {
    const page = mountPage();
    await pageReady(page.server);
    page.stream().emit("streamOpened", 12, {});

    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("focus"));
    window.dispatchEvent(new Event("pageshow"));
    window.dispatchEvent(new Event("online"));

    const streams = page.streams();
    expect(streams).toHaveLength(5);
    expect(streams.slice(1).map((stream) => stream.param("lastEventId"))).toEqual(["12", "12", "12", "12"]);
    expect(streams.slice(0, 4).every((stream) => stream.closed)).toBe(true);
  });

  it("shows refresh progress on the indicator, pops up how it ended with the stage a failed refresh stopped in, and reloads the library once per finished run", async () => {
    const page = mountPage();
    await pageReady(page.server);
    const stream = page.stream();

    stream.emit("refreshStatusChanged", 2, {
      snapshot: refreshStatus({ isRunning: true, currentStage: "thumbnailGeneration", stages: { thumbnailGeneration: { percent: 40 } } })
    });
    // The player's indicator shows the stage's label, and relays it.
    await waitFor(() =>
      expect(page.server.logLines()).toContain("status=Library refresh: Generating thumbnails (40%) hasCurrent=false attempt=0")
    );
    expect(page.server.logLines().some((line) => line.startsWith("status=Library refresh f"))).toBe(false);
    expect(page.server.logLines().some((line) => line.includes("Core refresh: "))).toBe(false);

    stream.emit("refreshStatusChanged", 3, {
      snapshot: refreshStatus({ currentStage: "thumbnailGeneration", failed: true })
    });
    await waitFor(() => expect(page.server.logLines()).toContain(statusLogLine("Library refresh failed", null, 0)));
    const failedToast = Array.from(document.querySelectorAll("#toasts .toast-text")).find((text) =>
      text.textContent?.includes("Library refresh failed")
    );
    expect(failedToast?.textContent).toContain("Generating thumbnails failed.");

    await waitFor(() => expect(page.server.requests("POST", "/api/library/query")).toHaveLength(1));
    const finished = refreshStatus({ runId: "run-1", completedUtc: "2026-10-07T00:00:00Z" });
    stream.emit("refreshStatusChanged", 4, { snapshot: finished });
    stream.emit("refreshStatusChanged", 5, { snapshot: finished });
    // The library gathers a burst of events before it reloads, and the run's second status asks for no second reload.
    await waitFor(() => expect(page.server.requests("POST", "/api/library/query")).toHaveLength(2));
    await new Promise((resolve) => setTimeout(resolve, REFRESH_GATHER_MS));
    await settle();
    expect(page.server.requests("POST", "/api/library/query")).toHaveLength(2);
    // The finished summary goes to the log too.
    expect(page.server.logLines().filter((line) => line.startsWith("status=Library refresh finished"))).toEqual([
      statusLogLine("Library refresh finished: No changes", null, 0)
    ]);
  });

  it("sends an automatic refresh with no library changes only to the bell's list, unmarked and uncounted, and pops up one the user starts", async () => {
    const page = mountPage();
    await pageReady(page.server);
    const stream = page.stream();
    const toastTexts = () =>
      Array.from(document.querySelectorAll("#toasts .toast:not(.is-leaving)")).map((toast) => toast.querySelector(".toast-text > div")!.textContent);
    const bell = () => document.getElementById("notify-btn")!;
    const finished = (runId: string, trigger: string) =>
      refreshStatus({ runId, trigger, completedUtc: "2026-10-07T00:00:00Z", ffmpegNotFound: true });

    stream.emit("refreshStatusChanged", 2, { snapshot: finished("run-1", "auto") });
    await settle();
    expect(toastTexts()).toEqual([]);
    expect(bell().querySelector<HTMLElement>(".notify-badge")!.hidden).toBe(true);
    expect(page.server.logLines()).toContain(statusLogLine("Library refresh finished: ffmpeg not found", null, 0));
    fireEvent.click(bell());
    await settle();
    const recent = Array.from(document.querySelectorAll('#notify-list [data-part="recent"] .notify-entry'));
    expect(recent.map((row) => [row.querySelector(".notify-text")!.textContent, row.querySelector(".notify-detail")!.textContent])).toEqual([
      ["Library refresh finished", "ffmpeg not found"]
    ]);
    expect(recent[0]!.classList.contains("is-unread")).toBe(false);
    fireEvent.click(bell());
    await settle();

    stream.emit("refreshStatusChanged", 3, { snapshot: finished("run-2", "manual") });
    await settle();
    expect(toastTexts()).toEqual(["Library refresh finished"]);
    // The library gathers a finished run's reload first; it goes out before the next test's page counts queries.
    await new Promise((resolve) => setTimeout(resolve, REFRESH_GATHER_MS));
    await settle();
  });

  it("reloads presets and the library when the server asks for a resync", async () => {
    const server = new FakeServer();
    const page = mountPage({ server });
    await pageReady(server);
    await waitFor(() => expect(server.requests("POST", "/api/library/query")).toHaveLength(1));
    await waitFor(() => expect(optionLabels(presetSelect())).toEqual(["Default"]));

    server.on("GET", "/api/presets", () => json([FAVORITES_PRESET]));
    page.stream().emit("resyncRequired", 30, { reason: "gap" });

    await waitFor(() => expect(optionLabels(presetSelect())).toEqual(["Default", "Favorites"]));
    expect(server.requests("GET", "/api/presets")).toHaveLength(2);
    await waitFor(() => expect(server.requests("POST", "/api/library/query")).toHaveLength(2));
  });

  it("pops up another device's favorite and blacklist changes, not this device's own, leaving the file name out of the log", async () => {
    const page = mountPage();
    await pageReady(page.server);
    const change = { itemId: "item-video", path: "C:\\media\\holiday clip.mp4", isFavorite: false, isBlacklisted: false };

    // This device's own change already said so.
    page.stream().emit("itemStateChanged", 3, { ...change, isBlacklisted: true, clientId: page.clientId() });
    page.stream().emit("itemStateChanged", 4, { ...change, isFavorite: true, clientId: "another-client" });
    page.stream().emit("itemStateChanged", 5, { ...change, previousIsBlacklisted: true });

    await waitFor(() =>
      expect(page.server.logLines()).toEqual(
        expect.arrayContaining([
          statusLogLine("Added to favorites on another device", null, 0),
          statusLogLine("Removed from blacklist on another device", null, 0)
        ])
      )
    );
    expect(relayedLines(page.server, "Blacklisted on another device")).toEqual([]);
    expect(page.server.logLines().some((line) => line.includes("holiday"))).toBe(false);
  });

  it("pops up another device's rating changes, not this device's own, under a key apart from the favorite's, leaving the file name out of the log", async () => {
    const page = mountPage();
    await pageReady(page.server);
    const path = "C:\\media\\holiday clip.mp4";

    // This device's own change already said so.
    page.stream().emit("itemRatingChanged", 3, { itemId: "item-video", path, rating: 2, previousRating: null, clientId: page.clientId() });
    page.stream().emit("itemStateChanged", 4, { itemId: "item-video", path, isFavorite: true, isBlacklisted: false, clientId: "another-client" });
    page.stream().emit("itemRatingChanged", 5, { itemId: "item-video", path, rating: 3.5, previousRating: 2, clientId: "another-client" });
    await waitFor(() => expect(toastTexts()).toEqual(["Added to favorites on another device", "Rated 3.5 stars on another device"]));
    expect(document.querySelectorAll("#toasts .toast-text")[1]!.textContent).toContain("holiday clip.mp4");

    // A second rating replaces the first, and one without a client id counts as another device's.
    page.stream().emit("itemRatingChanged", 6, { itemId: "item-video", path, rating: null, previousRating: 3.5 });
    await waitFor(() => expect(toastTexts()).toEqual(["Added to favorites on another device", "Rating cleared on another device"]));

    expect(page.server.logLines()).toEqual(
      expect.arrayContaining([statusLogLine("Rated 3.5 stars on another device", null, 0), statusLogLine("Rating cleared on another device", null, 0)])
    );
    expect(page.server.logLines().some((line) => line.includes("Rated 2 stars"))).toBe(false);
    expect(page.server.logLines().some((line) => line.includes("holiday"))).toBe(false);
  });
});

describe("message relay", () => {
  it("relays each message and each state with no message to the server log, and the same text only once a second", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const page = mountPage();
    await vi.advanceTimersByTimeAsync(0);
    expect(page.server.logLines()).toEqual(
      expect.arrayContaining(["status=Ready hasCurrent=false attempt=0", "status=Ready (API 2) hasCurrent=false attempt=0"])
    );

    const idle = { snapshot: refreshStatus() };
    const before = page.server.logLines().length;
    page.stream().emit("refreshStatusChanged", 2, idle);
    page.stream().emit("refreshStatusChanged", 3, idle);
    await vi.advanceTimersByTimeAsync(0);
    expect(page.server.logLines().slice(before)).toEqual(["status=Core refresh idle. hasCurrent=false attempt=0"]);

    await vi.advanceTimersByTimeAsync(1001);
    page.stream().emit("refreshStatusChanged", 4, idle);
    await vi.advanceTimersByTimeAsync(0);
    expect(page.server.logLines().slice(before)).toHaveLength(2);
  });
});

describe("preset dropdown", () => {
  it("lists Default and the saved presets, and a pick sets the library query and the next random pick", async () => {
    const server = new FakeServer();
    server.on("GET", "/api/presets", () => json([FAVORITES_PRESET]));
    server.on("POST", "/api/random", () => randomAnswer(VIDEO_ITEM));
    mountPage({ server });

    await waitFor(() => expect(optionLabels(presetSelect())).toEqual(["Default", "Favorites"]));
    expect(selectedLabel(presetSelect())).toBe("Default");
    expect(presetSelect().disabled).toBe(false);
    await waitFor(() => expect(server.requests("POST", "/api/library/query")).toHaveLength(1));

    await pickPreset("preset-favorites");
    await waitFor(() => expect(server.requests("POST", "/api/library/query")).toHaveLength(2));
    expect(server.requests("POST", "/api/library/query")[1]!.body.filterState.favoritesMode).toBe("only");
    expect(selectedLabel(presetSelect())).toBe("Favorites");

    await startRandomPick();
    const pick = server.requests("POST", "/api/random")[0]!.body;
    expect(pick.presetId).toBe("preset-favorites");
    expect(pick.filterState.favoritesMode).toBe("only");

    await pickPreset("");
    await waitFor(() => expect(server.requests("POST", "/api/library/query")).toHaveLength(3));
    expect(server.requests("POST", "/api/library/query")[2]!.body.filterState.favoritesMode).toBe("off");
    await waitFor(() => expect(selectedLabel(presetSelect())).toBe("Default"));

    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await settle();
    const next = server.requests("POST", "/api/random")[1]!.body;
    expect(next.presetId).toBeUndefined();
    expect(next.filterState.favoritesMode).toBe("off");
  });

  it("follows another device's preset changes without a page reload, popping each up, and not this device's own", async () => {
    const server = new FakeServer();
    let presets: object[] = [FAVORITES_PRESET];
    server.on("GET", "/api/presets", () => json(presets));
    const page = mountPage({ server });
    await waitFor(() => expect(optionLabels(presetSelect())).toEqual(["Default", "Favorites"]));

    const unplayed = { id: "preset-unplayed", kind: "filter" as const, name: "Unplayed", filterState: { onlyNeverPlayed: true } };
    presets = [FAVORITES_PRESET, unplayed];
    page.stream().emit("presetCatalogChanged", 40, { presetId: unplayed.id, clientId: "another-client" });
    await waitFor(() => expect(optionLabels(presetSelect())).toEqual(["Default", "Favorites", "Unplayed"]));
    await waitFor(() => expect(toastTexts()).toEqual(['Preset "Unplayed" added on another device']));
    expect(relayedLines(server, "Preset added on another device")).toHaveLength(1);
    expect(server.logLines().some((line) => line.includes("Unplayed"))).toBe(false);

    // This device's own rename, which another tab in this browser may have made, reloads without a popup.
    presets = [FAVORITES_PRESET, { ...unplayed, name: "Fresh" }];
    page.stream().emit("presetCatalogChanged", 41, { presetId: unplayed.id, clientId: page.clientId() });
    await waitFor(() => expect(optionLabels(presetSelect())).toEqual(["Default", "Favorites", "Fresh"]));
    expect(relayedLines(server, "Preset renamed on another device")).toEqual([]);
    expect(server.requests("GET", "/api/presets")).toHaveLength(3);
  });

  it("applies another device's new filter for the preset applied unchanged, and starts the library over", async () => {
    const server = new FakeServer();
    let presets: object[] = [FAVORITES_PRESET];
    server.on("GET", "/api/presets", () => json(presets));
    const page = mountPage({ server });
    await waitFor(() => expect(server.requests("POST", "/api/library/query")).toHaveLength(1));
    await pickPreset("preset-favorites");
    await waitFor(() => expect(server.requests("POST", "/api/library/query")).toHaveLength(2));

    presets = [{ ...FAVORITES_PRESET, filterState: { ...FAVORITES_PRESET.filterState, onlyNeverPlayed: true } }];
    page.stream().emit("presetCatalogChanged", 40, { presetId: FAVORITES_PRESET.id, clientId: "another-client" });
    await waitFor(() => expect(server.requests("POST", "/api/library/query")).toHaveLength(3));
    expect(server.requests("POST", "/api/library/query")[2]!.body.filterState).toMatchObject({ favoritesMode: "only", onlyNeverPlayed: true });
    expect(selectedLabel(presetSelect())).toBe("Favorites");
    await waitFor(() =>
      expect(toastTexts()).toEqual(['Your preset "Favorites" was updated on another device. The library has been updated.'])
    );
  });

  it("shows Loading… until presets arrive and an error entry when they cannot load, with nothing to choose", async () => {
    const server = new FakeServer();
    server.on("GET", "/api/presets", () => status(500));
    mountPage({ server });
    expect(optionLabels(presetSelect())).toEqual(["Loading…"]);
    expect(presetSelect().disabled).toBe(true);

    await waitFor(() => expect(optionLabels(presetSelect())).toEqual(["Error loading presets"]));
    expect(presetSelect().disabled).toBe(true);
    await waitFor(() => expect(server.logLines()).toContain("status=Error loading presets: HTTP 500 hasCurrent=false attempt=0"));
  });
});

describe("now playing", () => {
  it("is hidden before anything plays, then shows the file name, its full name and Show stats as a tooltip, and the duration", async () => {
    const server = new FakeServer();
    server.on("POST", "/api/random", () => randomAnswer(VIDEO_ITEM));
    mountPage({ server });
    const name = document.getElementById("now-playing-name")!;
    expect((name.closest(".now-playing") as HTMLElement).style.display).toBe("none");

    await startRandomPick();
    await waitFor(() => expect(name.textContent).toBe("holiday clip.mp4"));
    expect(name.title).toBe("holiday clip.mp4\nShow stats");
    const line = name.closest(".now-playing") as HTMLElement;
    expect(line.style.display).not.toBe("none");
    expect((line.textContent ?? "").replace(/\s+/g, " ").trim()).toBe("holiday clip.mp4 1:05");
  });

});

describe("pairing", () => {
  it("shows the pairing prompt when the server needs pairing, and pairs, checks the version, and connects", async () => {
    const server = new FakeServer();
    server.on("GET", "/api/version", () => status(401));
    server.on("GET", "/api/presets", () => status(401));
    server.on("POST", "/api/pair", () => json({ paired: true }));
    const page = mountPage({ server });

    const pairButton = await screen.findByRole("button", { name: "Pair" });
    const prompt = pairButton.closest(".pair-section") as HTMLElement;
    await waitFor(() => expect(prompt.style.display).toBe("flex"));
    await waitFor(() => expect(server.logLines()).toContain(unauthorizedLogLine("GET /api/version")));

    server.on("GET", "/api/version", () => json(COMPATIBLE_VERSION));
    server.on("GET", "/api/presets", () => json([FAVORITES_PRESET]));
    fireEvent.input(screen.getByLabelText("Pairing token"), { target: { value: " token-1 " } });
    fireEvent.click(pairButton);

    await pageReady(server);
    expect(server.requests("POST", "/api/pair")[0]!.body).toEqual({ token: "token-1" });
    await waitFor(() => expect(prompt.style.display).toBe("none"));
    await waitFor(() => expect(optionLabels(presetSelect())).toEqual(["Default", "Favorites"]));
    expect(server.logLines()).toContain("status=Paired. hasCurrent=false attempt=0");
    expect(page.streams()).toHaveLength(2);
  });

  it("disables Pair while the token is empty, without flagging it, and reports a failed pairing in a notice", async () => {
    const server = new FakeServer();
    server.on("GET", "/api/version", () => status(401));
    server.on("POST", "/api/pair", () => status(403));
    mountPage({ server });
    await waitFor(() => expect(server.logLines()).toContain(unauthorizedLogLine("GET /api/version")));
    // The server answered, so nothing says it is offline: the pairing prompt is the only signal.
    expect(indicatorState()).toBeNull();
    expect(relayedLines(server, "Reconnecting…")).toEqual([]);
    const pairButton = screen.getByRole("button", { name: "Pair" }) as HTMLButtonElement;
    const token = screen.getByLabelText("Pairing token");

    expect(pairButton.disabled).toBe(true);
    fireEvent.input(token, { target: { value: "wrong" } });
    expect(pairButton.disabled).toBe(false);
    fireEvent.input(token, { target: { value: "   " } });
    expect(pairButton.disabled).toBe(true);

    fireEvent.input(token, { target: { value: "wrong" } });
    fireEvent.click(pairButton);
    const notice = await screen.findByText("Pairing failed.");
    expect(notice.closest("dialog.app-dialog")).not.toBeNull();
    await waitFor(() => expect(server.logLines()).toContain("status=Pairing failed (HTTP 403). hasCurrent=false attempt=0"));
    expect((pairButton.closest(".pair-section") as HTMLElement).style.display).toBe("flex");
  });

  it("says a pairing that couldn't reach the server failed, in a notice, with its log line", async () => {
    const server = new FakeServer();
    server.on("GET", "/api/version", () => status(401));
    server.on("POST", "/api/pair", () => {
      throw new TypeError("Load failed");
    });
    mountPage({ server });
    await waitFor(() => expect(server.logLines()).toContain(unauthorizedLogLine("GET /api/version")));

    fireEvent.input(screen.getByLabelText("Pairing token"), { target: { value: "token" } });
    fireEvent.click(screen.getByRole("button", { name: "Pair" }));
    await waitFor(() => expect(openNotices()).toEqual(["Pairing failed: Couldn't reach the server."]));
    await waitFor(() =>
      expect(server.logLines()).toContain("status=Pairing failed: Couldn't reach the server. hasCurrent=false attempt=0")
    );
    expect((screen.getByRole("button", { name: "Pair" }).closest(".pair-section") as HTMLElement).style.display).toBe("flex");
  });

  it("pairs on startup with the token from the runtime config", async () => {
    const server = new FakeServer();
    server.on("POST", "/api/pair", () => json({ paired: true }));
    mountPage({ server, config: { pairToken: "config-token" } });

    expect((screen.getByLabelText("Pairing token") as HTMLInputElement).value).toBe("config-token");
    await waitFor(() => expect(server.requests("POST", "/api/pair")).toHaveLength(1));
    expect(server.requests("POST", "/api/pair")[0]!.body).toEqual({ token: "config-token" });
  });

  it("pops nothing up and adds nothing to the list when it pairs on startup with the config's token, and only relays it", async () => {
    const server = new FakeServer();
    server.on("POST", "/api/pair", () => json({ paired: true }));
    mountPage({ server, config: { pairToken: "config-token" } });
    await waitFor(() => expect(server.logLines()).toContain("status=Paired. hasCurrent=false attempt=0"));
    await pageReady(server);
    await settle();

    expect(document.querySelectorAll("#toasts .toast")).toHaveLength(0);
    // Its name would count an unread message.
    fireEvent.click(screen.getByRole("button", { name: "Notifications" }));
    const list = document.getElementById("notify-list")!;
    expect(list.hidden).toBe(false);
    expect(list.querySelectorAll(".notify-entry")).toHaveLength(0);
  });

  it("shows only the pairing prompt when a random pick is unauthorized, and still relays its line", async () => {
    const server = new FakeServer();
    server.on("POST", "/api/random", () => status(401));
    mountPage({ server });
    await pageReady(server);
    const prompt = screen.getByRole("button", { name: "Pair", hidden: true }).closest(".pair-section") as HTMLElement;
    expect(prompt.style.display).toBe("none");

    await startRandomPick();
    await waitFor(() => expect(prompt.style.display).toBe("flex"));
    await waitFor(() => expect(server.logLines()).toContain(unauthorizedLogLine("POST /api/random")));
    await settle();
    expect(server.logLines()).not.toContain("status=Unauthorized. Pair first. hasCurrent=false attempt=0");
    expect(screen.queryByText("Unauthorized. Pair first.")).toBeNull();
    expect(openNotices()).toEqual([]);
  });
});

describe("server compatibility", () => {
  it("blocks a server that lacks a required capability and stops the event stream", async () => {
    const server = new FakeServer();
    server.on("GET", "/api/version", () =>
      json({ ...COMPATIBLE_VERSION, capabilities: COMPATIBLE_VERSION.capabilities.filter((c) => c !== "api.presets.byId") })
    );
    const page = mountPage({ server });

    // The player's indicator and the Library tab show it, and the log keeps the full message.
    await waitFor(() => expect(optionLabels(presetSelect())).toEqual(["Server compatibility check failed"]));
    await waitFor(() =>
      expect(page.server.logLines()).toContain("status=Server missing required capabilities: api.presets.byId. hasCurrent=false attempt=0")
    );
    expect(page.stream().closed).toBe(true);

    fireEvent.input(screen.getByLabelText("Pairing token"), { target: { value: "token-1" } });
    fireEvent.click(screen.getByRole("button", { name: "Pair", hidden: true }));
    const notice = await screen.findByText("Pairing blocked by server compatibility check.");
    expect(notice.closest("dialog.app-dialog")).not.toBeNull();
    expect(server.requests("POST", "/api/pair")).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "OK", hidden: true }));

    await startRandomPick();
    await screen.findByText("Cannot play: server compatibility check failed.");
    expect(server.requests("POST", "/api/random")).toHaveLength(0);
    expect(server.requests("POST", "/api/library/query")).toHaveLength(0);
  });

  it("names an unsupported API version and a minimum client version above this one", async () => {
    const server = new FakeServer();
    server.on("GET", "/api/version", () => json({ ...COMPATIBLE_VERSION, apiVersion: "3" }));
    mountPage({ server });
    await waitFor(() => expect(server.logLines()).toContain("status=Unsupported server API version: 3. hasCurrent=false attempt=0"));

    resetPage();
    const newer = new FakeServer();
    newer.on("GET", "/api/version", () => json({ ...COMPATIBLE_VERSION, minimumCompatibleApiVersion: "3" }));
    mountPage({ server: newer });
    await waitFor(() =>
      expect(newer.logLines()).toContain("status=Server requires client API version 3 or newer. hasCurrent=false attempt=0")
    );
  });
});

describe("mobile browsers", () => {
  it("tell the server their client type and device name", async () => {
    resetPage(IPHONE_USER_AGENT);
    const page = mountPage();
    await settle();

    expect(page.stream().param("clientType")).toBe("mobile-web");
    expect(page.stream().param("deviceName")).toMatch(/^Mobile Browser \(/);
  });
});

describe("page structure", () => {
  it("plays the video inline on an iPhone, preloading it, with no picture-in-picture or casting", async () => {
    const page = mountPage();
    await pageReady(page.server);
    const video = page.root.querySelector("video")!;

    expect(["playsinline", "webkit-playsinline", "disablepictureinpicture", "disableremoteplayback"].filter((name) => !video.hasAttribute(name))).toEqual([]);
    expect(video.getAttribute("preload")).toBe("auto");
  });

  it("keeps the same video element while the header changes and the event stream opens", async () => {
    const server = new FakeServer();
    server.on("GET", "/api/presets", () => json([FAVORITES_PRESET]));
    server.on("POST", "/api/random", () => randomAnswer(VIDEO_ITEM));
    const page = mountPage({ server });
    const video = page.root.querySelector("video");
    const seek = screen.getByRole("slider", { name: "Seek", hidden: true }) as HTMLInputElement;

    await pageReady(server);
    await startRandomPick();
    await waitFor(() => expect(document.getElementById("now-playing-name")!.textContent).toBe("holiday clip.mp4"));
    // Each start empties the bar; after that only the player moves it.
    seek.value = "40";
    await pickPreset("preset-favorites");
    page.stream().open();
    await waitFor(() => expect(relayedLines(server, "SSE connected")).toHaveLength(1));

    expect(page.root.querySelector("video")).toBe(video);
    expect(video?.isConnected).toBe(true);
    expect(seek.value).toBe("40");
  });

  it("shows the browser's own right-click menu only in text fields, such as the library search", async () => {
    const page = mountPage();
    await pageReady(page.server);
    await settle();
    // `fireEvent` answers whether nothing stopped the browser's menu.
    expect(fireEvent.contextMenu(page.root.querySelector("video")!)).toBe(false);
    expect(fireEvent.contextMenu(document.getElementById("now-playing")!)).toBe(false);
    expect(fireEvent.contextMenu(document.getElementById("library-search-input")!)).toBe(true);
  });

  it("lets no text be selected but in its fields, the hidden one a copy can go through included", async () => {
    useStylesheet();
    const page = mountPage();
    await pageReady(page.server);
    await settle();
    const stage = document.getElementById("fullscreen-stage")!;
    const copyField = stage.appendChild(document.createElement("textarea"));
    expect([document.getElementById("now-playing")!, stage.querySelector("h2")!].map(selectable)).toEqual([false, false]);
    const fields = [...page.root.querySelectorAll("input"), copyField].filter(takesText);
    expect(fields.filter((field) => !selectable(field))).toEqual([]);
    copyField.remove();
    // Safari goes by the prefixed property, which happy-dom drops.
    expect(stylesheetText()).toMatch(/\.fullscreen-stage \{\s*user-select: none;\s*-webkit-user-select: none;/);
    expect(stylesheetText()).toMatch(/input,\s*textarea \{\s*user-select: text;\s*-webkit-user-select: text;/);
  });
});

describe("startup error", () => {
  it("shows the error message as text, which can be selected and keeps the browser's menu", () => {
    useStylesheet();
    const root = document.createElement("div");
    root.id = "app";
    document.body.appendChild(root);
    renderStartupError(root, "Runtime config '<b>apiBaseUrl</b>' is required.");

    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("ReelRoulette");
    expect(screen.getByText("Runtime Configuration Error")).toBeTruthy();
    expect(screen.getByText("Runtime config '<b>apiBaseUrl</b>' is required.")).toBeTruthy();
    expect(screen.getByText("Reload the page, or check that the ReelRoulette server is running.")).toBeTruthy();
    expect(root.querySelector("b")).toBeNull();
    const message = screen.getByText("Runtime config '<b>apiBaseUrl</b>' is required.");
    expect([selectable(message), fireEvent.contextMenu(message)]).toEqual([true, true]);
  });
});
