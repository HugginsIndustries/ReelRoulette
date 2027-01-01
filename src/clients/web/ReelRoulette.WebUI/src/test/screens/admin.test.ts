// @vitest-environment happy-dom
import { fireEvent, screen, waitFor, within } from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { STATUS_POLL_MS, UPDATE_POLL_MS } from "../../admin/admin";
import {
  CLIENT_LIST_COPY,
  CONVERSION_TEXT,
  encodeLimitProblem,
  queueLimitProblem,
  MODE_TEXT,
  PLAYBACK_SESSION_LIST_COPY,
  playbackCounts,
  REASON_TEXT,
  resumeMinimumLengthProblem,
  resumeRetentionDaysProblem,
  resumeWindowProblem,
  SOURCE_PATH_CHECK_MS,
  TMDB_SAVED_TOKEN_PLACEHOLDER
} from "../../admin/adminModel";
import { PLAYBACK_FIELD_NAMES, RESUME_FIELD_NAMES } from "../../ui/AdminLibraryCards";
import { requestFailure, ServerUnreachableError } from "../../api/serverRequest";
import { whenText } from "../../time/timeText";
import { LOG_PAGE, LOG_POLL_MS, LOG_TEXT_DELAY_MS, type LogEntry } from "../../admin/logViewer";
import type { LibraryBackup } from "../../admin/libraryTransfer";
import { refreshStatus } from "../refreshStatus";
import {
  backGesture,
  buttonIn,
  click,
  closeNotices,
  CONTROL_TOKEN,
  continueButton,
  contextMenuShown,
  copiedBy,
  dialogWith,
  FakeServer,
  findDialog,
  fingerPress,
  flush,
  json,
  keepSetting,
  menuIcons,
  menuItemIn,
  menuLabels,
  mountPage,
  mountWithServices,
  nextFrame,
  openNotices,
  pageReady,
  PLAYBACK_SETTINGS,
  popupsShown,
  randomAnswer,
  resetPage,
  RESUME_SETTINGS,
  rightClick,
  serveControlFromAnotherMachine,
  settle,
  status,
  stubClipboard,
  stubElementProperty,
  stubScroller,
  stubUploads,
  tokenPrompt,
  typeToken,
  VERSION_ANSWER,
  type FetchCall,
  type MountedPage,
  type MountOptions,
  type Reply
} from "./pageHarness";

const STARTED_UTC = "2026-11-25T08:00:00Z";
const SERVER_TIME_UTC = "2026-11-28T12:30:00Z";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Version/18.1 Mobile/15E148 Safari/604.1";

const CLIENTS = [
  {
    connectionId: "c1",
    clientId: "web-3f9c2e81",
    sessionId: "session-secret-1",
    clientType: "web",
    deviceName: "Web Browser",
    userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0",
    connectedUtc: "2026-11-28T09:05:00Z",
    remoteAddress: "192.168.1.20"
  },
  {
    connectionId: "c2",
    clientId: "web-a71d09c4",
    sessionId: "session-secret-2",
    clientType: "mobile-web",
    deviceName: "Mobile Browser",
    userAgent: IPHONE,
    connectedUtc: "2026-11-28T11:00:00Z",
    remoteAddress: "192.168.1.31"
  }
];

function controlStatus(overrides: Record<string, unknown> = {}) {
  return {
    serverTimeUtc: SERVER_TIME_UTC,
    startedUtc: STARTED_UTC,
    isHealthy: true,
    listenUrl: "http://0.0.0.0:45123",
    lanExposed: true,
    connectedClients: { apiPairedSessions: 3, controlPairedSessions: 1, sseSubscribers: 2, apiSessions: [], controlSessions: [], activeSseClients: CLIENTS },
    incomingApiEvents: [{ timestampUtc: "2026-11-28T12:29:01Z", direction: "incoming", method: "GET", path: "/api/library/stats" }],
    outgoingApiEvents: [{ timestampUtc: "2026-11-28T12:29:03Z", direction: "outgoing", method: "SSE", path: "/api/events", eventType: "itemStateChanged" }],
    libraryState: "ready",
    libraryMessage: null,
    ...overrides
  };
}

const WEB_SETTINGS = { port: 45123, bindOnLan: true, mdnsEnabled: true, lanHostname: "reel", authMode: "Off", sharedToken: "b7e1-29fa" };
const CONTROL_SETTINGS = { adminAuthMode: "TokenRequired", adminSharedToken: "5c2f-81aa-9e04", devChannelEnabled: false };
const BACKUP_SETTINGS = { enabled: true, minimumBackupGapMinutes: 360, numberOfBackups: 8, dailyBackupDays: 0 };
/** Two sessions, the newest from the connected Windows page, the other from a page no longer connected. */
const PLAYBACK_DIAGNOSTICS = {
  maxConcurrentVideoEncodes: 2,
  videoEncodesRunning: 1,
  videoEncodesWaiting: 1,
  sessions: [
    { itemId: "i1", fileName: "Holiday.mkv", title: "Holiday at the Lake", mode: "transcode", reason: "videoCodecNotPlayable", clientId: "web-3f9c2e81", sessionId: "session-secret-1", lastUsedUtc: "2026-11-28T12:29:00Z", conversion: "running", encodesVideo: true },
    { itemId: "i2", fileName: "Beach.avi", title: null, mode: "transcode", reason: "containerNotPlayable", clientId: "web-77aa", sessionId: "session-secret-9", lastUsedUtc: "2026-11-28T12:28:00Z", conversion: "waiting", encodesVideo: true }
  ]
};
const REFRESH_SETTINGS = { autoRefreshEnabled: true, autoRefreshIntervalMinutes: 60, forceRescanLoudness: false, forceReprobeVideos: false, fingerprintScanMaxDegreeOfParallelism: 4 };

function updateStatus(phase: string, targetVersion: string | null = null, velopackInstalled = true) {
  return { phase, runningVersion: "0.15.0", targetVersion, message: "", velopackInstalled };
}

const LIBRARY = {
  global: { totalVideos: 1000, totalPhotos: 234, totalMedia: 1234, favorites: 0, blacklisted: 0, uniquePlayedMedia: 0, neverPlayedMedia: 0, totalPlays: 0, videosWithAudio: 0, videosWithoutAudio: 0, baselineLoudnessLufs: -18 },
  sources: [
    sourceStats({ sourceId: "s1", rootPath: "/media/videos", displayName: "Videos", totalMedia: 1000, totalVideos: 1000, totalPhotos: 0, videosWithAudio: 980, videosWithoutAudio: 20, totalDurationSeconds: 7_700_000 }),
    sourceStats({ sourceId: "s2", rootPath: "/media/phone", displayName: "Phone backup", totalMedia: 234, totalVideos: 4, totalPhotos: 230, videosWithAudio: 4, videosWithoutAudio: 0, totalDurationSeconds: 5400 }),
    sourceStats({ sourceId: "s3", rootPath: "/mnt/archive", displayName: "Archive", isEnabled: false, totalMedia: 50, totalVideos: 50, totalPhotos: 0, videosWithAudio: 45, videosWithoutAudio: 5, totalDurationSeconds: 36_000 })
  ]
};

/** A source's statistics, as the library's totals list each source. */
function sourceStats(overrides: Record<string, unknown>) {
  return {
    sourceId: "s",
    rootPath: "/media/s",
    displayName: "s",
    isEnabled: true,
    mediaTypes: "all",
    contents: "any",
    totalVideos: 0,
    totalPhotos: 0,
    totalMedia: 0,
    videosWithAudio: 0,
    videosWithoutAudio: 0,
    totalDurationSeconds: 0,
    averageDurationSeconds: null,
    ...overrides
  };
}

/** Answers admin's control routes as the server machine's server does, each replaceable with `routes`. */
function serveAdmin(server: FakeServer, routes: Record<string, Reply> = {}): FakeServer {
  let playback = PLAYBACK_SETTINGS;
  const defaults: Record<string, Reply> = {
    "GET /control/access": () => status(204),
    "GET /control/status": () => json(controlStatus()),
    "GET /control/update/status": () => json(updateStatus("upToDate")),
    "GET /api/web-runtime/settings": () => json(WEB_SETTINGS),
    // The route keeps each setting a save leaves out.
    "POST /api/web-runtime/settings": (call) => json({ ...WEB_SETTINGS, ...call.body }),
    "GET /control/settings": () => json(CONTROL_SETTINGS),
    "POST /control/settings": (call) => json({ settings: call.body, result: { accepted: true, restartRequired: false, message: "Applied. No restart required.", errors: [] } }),
    "GET /control/startup": () => json({ supported: true, launchServerOnStartup: true, message: "Launch Server on Startup is enabled." }),
    "GET /control/tmdb-settings": () => json({ tokenSet: false }),
    "POST /control/startup": (call) => json({ accepted: true, supported: true, launchServerOnStartup: call.body.launchServerOnStartup, message: "Saved." }),
    "POST /control/update/check": () => json({ ...updateStatus("updateAvailable", "0.15.1"), accepted: true, message: "Update available: 0.15.1." }),
    "POST /control/restart": () => json({ accepted: true, message: "Restart scheduled." }),
    "POST /control/stop": () => json({ accepted: true, message: "Stop scheduled." }),
    "GET /api/library/stats": () => json(LIBRARY),
    "POST /api/sources/check-path": () => json({ message: null }),
    "POST /api/sources/add": (call) => json({ id: "s4", rootPath: call.body.rootPath, displayName: null, isEnabled: true, mediaTypes: call.body.mediaTypes, contents: call.body.contents }),
    "POST /api/refresh/start": () => json({ accepted: true, message: "Refresh started.", runId: "run-1" }),
    "GET /api/refresh/status": () => json(refreshStatus()),
    "GET /api/refresh/settings": () => json(REFRESH_SETTINGS),
    // The route keeps each setting a save leaves out.
    "POST /api/refresh/settings": (call) => json({ ...REFRESH_SETTINGS, ...call.body }),
    "POST /api/playback/clear-stats": () => json({ count: 1284 }),
    "GET /api/backup/settings": () => json(BACKUP_SETTINGS),
    // The route keeps each setting a save leaves out.
    "POST /api/backup/settings": (call) => json({ ...BACKUP_SETTINGS, ...call.body }),
    "GET /api/resume/settings": () => json(RESUME_SETTINGS),
    // The route keeps each setting a save leaves out.
    "POST /api/resume/settings": (call) => json({ ...RESUME_SETTINGS, ...call.body }),
    "GET /api/playback/settings": () => json(playback),
    // The route keeps each setting a save leaves out.
    "POST /api/playback/settings": (call) => json((playback = { ...playback, ...call.body })),
    "GET /control/playback/diagnostics": () => json(PLAYBACK_DIAGNOSTICS),
    "POST /api/library/import/upload": () => json({ sources: [] }),
    "POST /api/library/import": () => status(204),
    "POST /api/library/import/cancel": () => status(204),
    "GET /api/library/backups": () => json({ backups: [] })
  };
  for (const [route, reply] of Object.entries({ ...defaults, ...routes })) {
    const [method, path] = route.split(" ") as [string, string];
    server.on(method, path, reply);
  }
  server.fallback(sourceChange);
  return server;
}

/** Answers a change to one source, by its id, as the server does: its update and enabled state, and its removal with no body. */
function sourceChange(call: FetchCall): Response | null {
  const match = /^\/api\/sources\/([^/]+)\/(update|enabled|remove)$/.exec(call.path);
  if (call.method !== "POST" || !match) return null;
  const source = LIBRARY.sources.find((entry) => entry.sourceId === decodeURIComponent(match[1]!));
  if (!source) return json({ error: "That source is no longer in the library." }, 404);
  if (match[2] === "remove") return new Response(null, { status: 200 });
  const { sourceId: id, rootPath, displayName, isEnabled, mediaTypes, contents } = source;
  const changed = { id, rootPath, displayName, isEnabled, mediaTypes, contents, ...call.body };
  return json(changed);
}


async function type(element: Element, value: string): Promise<void> {
  fireEvent.input(element, { target: { value } });
  await flush();
}

function adminView(): HTMLDialogElement | null {
  return document.getElementById("admin") as HTMLDialogElement | null;
}

function byId<T extends HTMLElement = HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`#${id} is missing`);
  return element as T;
}

/** What a flagged field's tooltip says, or null while the field shows no red icon. */
function problemOf(input: HTMLInputElement): string | null {
  const field = input.closest(".vfield")!;
  return field.querySelector(".vfield-icon:not(.is-fading-out)") ? (field.querySelector(".vfield-tip")?.textContent ?? null) : null;
}

/** A settings card's range field: its id, values it accepts and refuses, its message, and its name in Save's tooltip. */
type RangeField = [id: string, accepted: string[], refused: string[], message: string, name: string];

/**
 * Checks each field flags the values it refuses with its message as they are typed, and leaves the values it accepts
 * unflagged, and that while it is flagged Save shows the problem, names the field, sends nothing to `route`, and moves
 * to the field when pressed. Each field goes back to its loaded value after.
 */
async function expectRangeFields(server: FakeServer, saveId: string, route: string, fields: readonly RangeField[]): Promise<void> {
  const save = byId<HTMLButtonElement>(saveId);
  for (const [id, accepted, refused, message, name] of fields) {
    const input = byId<HTMLInputElement>(id);
    const loaded = input.value;
    for (const value of accepted) {
      await type(input, value);
      expect([id, value, problemOf(input)]).toEqual([id, value, null]);
    }
    for (const value of refused) {
      await type(input, value);
      expect([id, value, problemOf(input)]).toEqual([id, value, message]);
    }
    expect([id, save.classList.contains("shows-problem"), save.title]).toEqual([id, true, `Correct ${name} first.`]);
    (document.activeElement as HTMLElement | null)?.blur();
    await click(save);
    expect([id, server.requests("POST", route)]).toEqual([id, []]);
    expect([id, document.activeElement === input]).toEqual([id, true]);
    await type(input, loaded);
  }
}

/** Mounts the page against `server` and waits until it has found the server ready. */
async function mountAdmin(server = serveAdmin(new FakeServer()), options: Omit<MountOptions, "server"> = {}): Promise<FakeServer> {
  mountPage({ ...options, server });
  await pageReady(server);
  return server;
}

async function openAdmin(): Promise<void> {
  await click(byId("admin-btn"));
  await waitFor(() => expect(adminView()).not.toBeNull());
  await settle();
}

beforeEach(() => {
  resetPage();
});

describe("admin section after a reload", () => {
  const PLAYED_VIDEO = {
    id: "C:\\media\\holiday clip.mp4",
    itemId: "item-video",
    fileName: "holiday clip.mp4",
    mediaType: "video",
    durationSeconds: 65,
    isFavorite: false,
    isBlacklisted: false
  };
  const PLAYED_PHOTO = { ...PLAYED_VIDEO, id: "C:\\media\\beach.jpg", itemId: "item-photo", fileName: "beach.jpg", mediaType: "photo", durationSeconds: null };

  function playPauseIcon(): string {
    return screen.getByRole("button", { name: "Play/Pause", hidden: true }).textContent ?? "";
  }

  /** Reloads the page in the same tab: the page goes, as `pagehide` says, and mounts again, with the tab's session storage. */
  async function reload(page: MountedPage, server: FakeServer): Promise<MountedPage> {
    window.dispatchEvent(new Event("pagehide"));
    page.unmount();
    const next = mountPage({ server });
    await settle();
    return next;
  }

  function activityShown(): boolean {
    return screen.getByRole("tab", { name: "Activity" }).getAttribute("aria-selected") === "true";
  }

  it("opens again on the page it showed, and not once it was closed", async () => {
    const server = serveAdmin(new FakeServer());
    const page = mountPage({ server });
    await pageReady(server);
    await openAdmin();
    await click(screen.getByRole("tab", { name: "Activity" }));

    const reloaded = await reload(page, server);
    await waitFor(() => expect(adminView()).not.toBeNull());
    expect(activityShown()).toBe(true);

    await click(byId("admin-close"));
    await reload(reloaded, server);
    expect(adminView()).toBeNull();
  });

  it.each([
    ["a video", PLAYED_VIDEO],
    ["a photo's timer", PLAYED_PHOTO]
  ])("holds %s Auto-Pause held while it showed, as the reload opens both again, until it closes", async (_, item) => {
    const server = serveAdmin(new FakeServer().startsSessionsFor(item));
    server.on("POST", "/api/random", () => randomAnswer(item));
    const page = mountPage({ server });
    await pageReady(server);
    // Autoplay runs a photo's timer, which Play/Pause shows running as pause and held as play.
    await click(screen.getByRole("button", { name: "Autoplay" }));
    await click(screen.getByText("Tap to play, or open the panel to choose a preset or filter."));
    await openAdmin();

    await reload(page, server);
    await waitFor(() => expect(adminView()).not.toBeNull());
    // The pick's session start, and the reopen's.
    await waitFor(() => expect(server.sessionStarts(item.itemId)).toHaveLength(2));
    await settle();
    expect(playPauseIcon()).toBe("play_arrow");

    await click(byId("admin-close"));
    expect(playPauseIcon()).toBe("pause");
  });

  it("holds the page's own reload onto the server's build while it shows, and lets it go once it closes", async () => {
    const reloadPage = vi.fn<() => void>();
    const server = serveAdmin(new FakeServer());
    const { store } = await mountWithServices(server, { reloadPage, connect: true });
    await pageReady(server);
    await openAdmin();

    store.differentBuild.value = true;
    await settle();
    expect(reloadPage).not.toHaveBeenCalled();

    await click(byId("admin-close"));
    await waitFor(() => expect(reloadPage).toHaveBeenCalledTimes(1));
  });

  it("asks for the control token again where the server needs it, as opening admin does", async () => {
    const server = serveAdmin(new FakeServer());
    serveControlFromAnotherMachine(server);
    const page = mountPage({ server });
    await pageReady(server);
    await click(byId("admin-btn"));
    await typeToken(CONTROL_TOKEN);
    await click(continueButton());
    await waitFor(() => expect(adminView()).not.toBeNull());

    // A server restart forgets the control session.
    serveControlFromAnotherMachine(server);
    await reload(page, server);
    await waitFor(() => expect(tokenPrompt()).not.toBeNull());
    expect(adminView()).toBeNull();
    await typeToken(CONTROL_TOKEN);
    await click(continueButton());
    await waitFor(() => expect(adminView()).not.toBeNull());
  });
});

describe("admin section", () => {
  it("opens from the header's admin icon, always shown, with the Admin and Activity tabs, Edit Layout, and Close in its bar", async () => {
    const server = serveAdmin(new FakeServer());
    mountPage({ server });
    // Before the profiles load, so before the profile button shows.
    expect(byId("admin-btn").getAttribute("aria-label")).toBe("Admin");
    await pageReady(server);
    await waitFor(() => expect(document.getElementById("profile-btn")).not.toBeNull());

    await openAdmin();
    const view = adminView()!;
    expect(screen.getByRole("tab", { name: "Admin" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("tab", { name: "Activity" }).getAttribute("aria-selected")).toBe("false");
    expect(within(view).getByRole("button", { name: "Edit layout" })).toBeTruthy();
    expect(within(view).getByRole("button", { name: "Close" }).title).toBe("Close");
    // No panel tab opened for it, and the header under it stays as it was.
    expect(document.querySelector(".panel:not([hidden])")).toBeNull();
    expect(document.getElementById("profile-btn")).not.toBeNull();
    // It names no profile in its requests.
    expect(server.calls.filter((call) => call.path.startsWith("/control") || call.path === "/api/library/stats" || call.path === "/api/web-runtime/settings").every((call) => !call.url.includes("profileId"))).toBe(true);

    await click(within(view).getByRole("button", { name: "Close" }));
    expect(adminView()).toBeNull();
  });

  it("from another machine shows nothing until the control token is accepted, and on the server machine opens at once", async () => {
    const server = serveAdmin(new FakeServer());
    serveControlFromAnotherMachine(server);
    await mountAdmin(server);

    await click(byId("admin-btn"));
    expect(tokenPrompt()).not.toBeNull();
    expect(adminView()).toBeNull();
    expect(server.requests("GET", "/control/status")).toEqual([]);
    await typeToken("wrong");
    await click(continueButton());
    expect(tokenPrompt()).not.toBeNull();
    expect(adminView()).toBeNull();
    await typeToken(CONTROL_TOKEN);
    await click(continueButton());
    await waitFor(() => expect(adminView()).not.toBeNull());
    expect(tokenPrompt()).toBeNull();

    resetPage();
    const local = serveAdmin(new FakeServer());
    await mountAdmin(local);
    await openAdmin();
    expect(tokenPrompt()).toBeNull();
    expect(local.requests("POST", "/control/pair")).toEqual([]);
  });

  it("closes, from another machine, when the control session ends and the token prompt is cancelled", async () => {
    let session = true;
    const server = serveAdmin(new FakeServer(), {
      "GET /control/access": () => (session ? status(204) : json({ error: "Unauthorized" }, 401)),
      "GET /control/status": () => (session ? json(controlStatus()) : json({ error: "Unauthorized" }, 401))
    });
    await mountAdmin(server);
    await openAdmin();

    session = false;
    await click(byId("admin-refresh-status"));
    await waitFor(() => expect(tokenPrompt()).not.toBeNull());
    await click(buttonIn(tokenPrompt()!, "Cancel"));
    await waitFor(() => expect(adminView()).toBeNull());
  });

  it("reads the server's status and update status while it shows, and stops when it closes or the page goes", async () => {
    const server = serveAdmin(new FakeServer());
    const page = mountPage({ server });
    await pageReady(server);
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const statuses = () => server.requests("GET", "/control/status").length;
    const updates = () => server.requests("GET", "/control/update/status").length;
    await click(byId("admin-btn"));
    for (let i = 0; i < 5 && !adminView(); i++) await flush();
    expect(adminView()).not.toBeNull();

    const opened = [statuses(), updates()];
    await vi.advanceTimersByTimeAsync(STATUS_POLL_MS);
    await flush();
    expect(statuses()).toBe(opened[0]! + 1);
    await vi.advanceTimersByTimeAsync(UPDATE_POLL_MS - STATUS_POLL_MS);
    await flush();
    expect(updates()).toBe(opened[1]! + 1);

    await click(byId("admin-close"));
    const closed = [statuses(), updates()];
    await vi.advanceTimersByTimeAsync(UPDATE_POLL_MS * 2);
    await flush();
    expect([statuses(), updates()]).toEqual(closed);

    // A page that goes, as resetPage() takes it, stops them too.
    await click(byId("admin-btn"));
    for (let i = 0; i < 5 && !adminView(); i++) await flush();
    page.unmount();
    const gone = [statuses(), updates()];
    await vi.advanceTimersByTimeAsync(UPDATE_POLL_MS * 2);
    await flush();
    expect([statuses(), updates()]).toEqual(gone);
  });

  it("from another machine, reads everything again and goes on reading the status once a lost session's token is accepted", async () => {
    let session = true;
    const server = serveAdmin(new FakeServer(), {
      "GET /control/access": () => (session ? status(204) : json({ error: "Unauthorized" }, 401)),
      "GET /control/status": () => (session ? json(controlStatus()) : json({ error: "Unauthorized" }, 401)),
      "POST /control/pair": (call) => {
        if (call.body?.token !== CONTROL_TOKEN) return json({ error: "The control token is wrong." }, 401);
        session = true;
        return json({ paired: true, message: "Control paired." });
      }
    });
    await mountAdmin(server);
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    await click(byId("admin-btn"));
    for (let i = 0; i < 5 && !adminView(); i++) await flush();

    session = false;
    await click(byId("admin-refresh-status"));
    for (let i = 0; i < 5 && !tokenPrompt(); i++) await flush();
    expect(tokenPrompt()).not.toBeNull();
    // While the prompt shows, admin reads nothing.
    const asking = server.requests("GET", "/control/status").length;
    await vi.advanceTimersByTimeAsync(STATUS_POLL_MS * 3);
    await flush();
    expect(server.requests("GET", "/control/status")).toHaveLength(asking);

    const settingsReads = server.requests("GET", "/control/settings").length;
    await typeToken(CONTROL_TOKEN);
    await click(continueButton());
    for (let i = 0; i < 5 && server.requests("GET", "/control/settings").length === settingsReads; i++) await flush();
    expect(tokenPrompt()).toBeNull();
    expect(adminView()).not.toBeNull();
    expect(server.requests("GET", "/control/settings").length).toBe(settingsReads + 1);
    const resumed = server.requests("GET", "/control/status").length;
    await vi.advanceTimersByTimeAsync(STATUS_POLL_MS);
    await flush();
    expect(server.requests("GET", "/control/status")).toHaveLength(resumed + 1);
  });

  it("copies each API events box whole from its menu, and an empty box has none", async () => {
    const [first, second] = ["/api/library/stats", "/api/version"].map((path) => ({ timestampUtc: "2026-11-28T12:29:01Z", direction: "incoming", method: "GET", path }));
    const server = serveAdmin(new FakeServer(), { "GET /control/status": () => json(controlStatus({ incomingApiEvents: [first, second], outgoingApiEvents: [] })) });
    await mountAdmin(server);
    await openAdmin();
    await click(screen.getByRole("tab", { name: "Activity" }));
    rightClick(byId("admin-events-in"));
    await flush();
    expect(await copiedBy("Copy")).toEqual([expect.stringMatching(/GET \/api\/library\/stats\n.*GET \/api\/version$/)]);
    expect(popupsShown()).toEqual(["Incoming events copied."]);
    rightClick(byId("admin-events-out"));
    await flush();
    expect(contextMenuShown()).toBeNull();
  });

  it("copies the server's version, running time, library line, and update status line from each one's menu", async () => {
    await mountAdmin();
    await openAdmin();
    for (const [id, what] of [
      ["admin-version", "Server version"],
      ["admin-running-for", "Running time"],
      ["admin-library", "Library status"],
      ["admin-update-line", "Update status"]
    ] as const) {
      rightClick(byId(id));
      await flush();
      expect(menuLabels(contextMenuShown()!)).toEqual(new Set(["Copy"]));
      expect(await copiedBy("Copy")).toEqual([byId(id).textContent]);
      expect(popupsShown()).toEqual([`${what} copied.`]);
    }
  });

  it("shows the server's version, how long it has run, and the library's items in its enabled sources", async () => {
    const server = await mountAdmin();
    await openAdmin();

    expect(byId("admin-version").textContent).toBe("0.15.0");
    expect(byId("admin-running-for").textContent).toBe("3 days, 4 hours");
    expect(byId("admin-library").textContent).toBe(`${(1234).toLocaleString()} items in 2 sources`);
    expect(byId("admin-library").title).toBe("");
    for (const [method, path] of [
      ["GET", "/control/status"],
      ["GET", "/control/update/status"],
      ["GET", "/api/web-runtime/settings"],
      ["GET", "/control/settings"],
      ["GET", "/control/startup"],
      ["GET", "/api/library/stats"]
    ] as const) {
      expect([path, server.requests(method, path).length > 0]).toEqual([path, true]);
    }
    expect(byId<HTMLInputElement>("admin-web-port").value).toBe("45123");
    expect(byId<HTMLInputElement>("admin-web-host").value).toBe("reel");
    expect(byId<HTMLInputElement>("admin-web-remote").checked).toBe(true);
    expect(byId<HTMLInputElement>("admin-web-auth-off").checked).toBe(true);
  });

  it("says the server runs without a library on its Library line, with the server's message as its tooltip, and asks for no library totals", async () => {
    const server = serveAdmin(new FakeServer(), {
      "GET /control/status": () => json(controlStatus({ libraryState: "newer", libraryMessage: "The catalog was saved by a newer version of ReelRoulette." }))
    });
    await mountAdmin(server);
    // The player's loudness baseline reads the totals as the page starts.
    await settle();
    const before = server.requests("GET", "/api/library/stats").length;
    await openAdmin();

    expect(byId("admin-library").textContent).toBe("None (newer catalog version)");
    // Its tooltip holds the server's message, as the bell's Now does.
    expect(byId("admin-library").title).toBe("Running without a library. The catalog was saved by a newer version of ReelRoulette.");
    expect(server.requests("GET", "/api/library/stats")).toHaveLength(before);
  });

  it("restarts and stops the server, saying so in a popup", async () => {
    const server = await mountAdmin();
    await openAdmin();

    await click(byId("admin-restart"));
    expect(server.requests("POST", "/control/restart")).toHaveLength(1);
    await waitFor(() => expect(popupsShown()).toContain("Restarting the server…"));
    await click(byId("admin-stop"));
    expect(server.requests("POST", "/control/stop")).toHaveLength(1);
    await waitFor(() => expect(popupsShown()).toContain("Stopping the server…"));
  });
});

describe("admin updates", () => {
  it("keeps every update button, each disabled with its reason while it can't be used", async () => {
    await mountAdmin();
    await openAdmin();

    expect(byId("admin-update-line").textContent).toBe("Up to date.");
    const download = byId<HTMLButtonElement>("admin-update-download");
    const apply = byId<HTMLButtonElement>("admin-update-apply");
    expect([download.disabled, download.title]).toEqual([true, "There's no update to download."]);
    expect([apply.disabled, apply.title]).toEqual([true, "Download an update first."]);
    expect(byId<HTMLButtonElement>("admin-update-check").disabled).toBe(false);

    await click(byId("admin-update-check"));
    await waitFor(() => expect(byId("admin-update-line").textContent).toBe("0.15.1 is available."));
    expect(download.disabled).toBe(false);
  });

  it("starts the download with one click and one confirmation, and keeps Download Update disabled, saying it's downloading, until it finishes", async () => {
    let finish!: (response: Response) => void;
    const server = serveAdmin(new FakeServer(), {
      "GET /control/update/status": () => json(updateStatus("updateAvailable", "0.15.1")),
      "POST /control/update/download": () => new Promise<Response>((resolve) => (finish = resolve))
    });
    await mountAdmin(server);
    await openAdmin();

    await click(byId("admin-update-download"));
    const confirm = dialogWith("Download update 0.15.1 now? The server will not restart until you choose Apply & Restart.");
    await click(buttonIn(confirm, "Download"));
    await waitFor(() => expect(server.requests("POST", "/control/update/download")).toHaveLength(1));
    const download = byId<HTMLButtonElement>("admin-update-download");
    expect(byId("admin-update-line").textContent).toBe("Downloading 0.15.1…");
    expect([download.disabled, download.title]).toEqual([true, "Wait for the download to finish."]);
    expect([byId<HTMLButtonElement>("admin-update-check").disabled, byId("admin-update-check").title]).toEqual([true, "Wait for the download to finish."]);

    finish(json({ ...updateStatus("updateReady", "0.15.1"), accepted: true, message: "Update 0.15.1 downloaded and ready to apply." }));
    await waitFor(() => expect(byId("admin-update-line").textContent).toBe("0.15.1 is ready to apply."));
    expect(byId<HTMLButtonElement>("admin-update-apply").disabled).toBe(false);
    expect(server.requests("POST", "/control/update/download")).toHaveLength(1);
  });

  it("applies a downloaded update after its confirmation, once, and says the server is restarting", async () => {
    const server = serveAdmin(new FakeServer(), {
      "GET /control/update/status": () => json(updateStatus("updateReady", "0.15.1")),
      "POST /control/update/apply": () => json({ ...updateStatus("restarting", "0.15.1"), accepted: true, message: "Restarting to apply update." })
    });
    await mountAdmin(server);
    await openAdmin();

    await click(byId("admin-update-apply"));
    const confirm = dialogWith("Apply 0.15.1 and restart the server now? Admin will disconnect while the server restarts.");
    await click(buttonIn(confirm, "Apply & Restart"));
    await waitFor(() => expect(popupsShown()).toContain("Applying the update and restarting…"));
    expect(server.requests("POST", "/control/update/apply")).toHaveLength(1);
    expect(byId("admin-update-line").textContent).toBe("Restarting on 0.15.1…");
  });

  it("enables Download Update again after a download that fails, saying why", async () => {
    const server = serveAdmin(new FakeServer(), {
      "GET /control/update/status": () => json(updateStatus("updateAvailable", "0.15.1")),
      "POST /control/update/download": () => json({ ...updateStatus("updateAvailable", "0.15.1"), accepted: false, message: "Download failed. See server logs for details." })
    });
    await mountAdmin(server);
    await openAdmin();

    await click(byId("admin-update-download"));
    await click(buttonIn(dialogWith("Download update 0.15.1 now? The server will not restart until you choose Apply & Restart."), "Download"));
    await waitFor(() => expect(openNotices()).toContain("Downloading the update failed: Download failed. See server logs for details."));
    expect(byId<HTMLButtonElement>("admin-update-download").disabled).toBe(false);
    expect(byId("admin-update-line").textContent).toBe("0.15.1 is available.");
  });

  it("says a dev run can't update, with every update button disabled", async () => {
    const server = serveAdmin(new FakeServer(), { "GET /control/update/status": () => json(updateStatus("notInstalled", null, false)) });
    await mountAdmin(server);
    await openAdmin();

    expect(byId("admin-update-line").textContent).toBe("Updates apply only to an installed server, not a dev run.");
    for (const id of ["admin-update-check", "admin-update-download", "admin-update-apply"]) {
      expect([id, byId<HTMLButtonElement>(id).disabled, byId(id).title]).toEqual([id, true, "Updates apply only to an installed server."]);
    }
  });
});

describe("admin Library refresh", () => {
  const CLEAR_QUESTION = "Clear the playback stats of every item in the library? Plays and last played go back to none.";

  /** The card's line and its tooltip, which holds it whole. */
  function line(): [string, string] {
    const element = byId("admin-refresh-line");
    return [element.textContent ?? "", element.title];
  }

  function reason(id: string): [boolean, string] {
    const button = byId<HTMLButtonElement>(id);
    return [button.disabled, button.title];
  }

  it("says how the last refresh ended, with its time as the bell shows times, or that none has run since the server started", async () => {
    const minutesAgo = new Date(Date.now() - 47 * 60000).toISOString();
    let last = refreshStatus();
    await mountAdmin(serveAdmin(new FakeServer(), { "GET /api/refresh/status": () => json(last) }));
    await openAdmin();
    expect(line()).toEqual(["No refresh since the server started.", "No refresh since the server started."]);

    const when = whenText(Date.parse(minutesAgo), Date.now());
    const cases: Array<[ReturnType<typeof refreshStatus>, string]> = [
      [refreshStatus({ runId: "run-1", completedUtc: minutesAgo }), `Last refresh finished ${when} · No changes`],
      [refreshStatus({ runId: "run-2", completedUtc: minutesAgo, stages: { sourceRefresh: { added: 12, removed: 3 }, thumbnailGeneration: { failed: 2 } } }), `Last refresh finished ${when} · 12 added, 3 removed · 2 thumbnails failed`],
      [refreshStatus({ runId: "run-3", completedUtc: minutesAgo, failed: true, currentStage: "thumbnailGeneration" }), `Last refresh failed ${when} · Generating thumbnails failed.`]
    ];
    for (const [status, text] of cases) {
      last = status;
      await click(byId("admin-close"));
      await openAdmin();
      expect(line()).toEqual([text, text]);
    }
  });

  it("has seconds in its time with Show seconds on", async () => {
    keepSetting("appearance.showSeconds", true);
    const last = refreshStatus({ runId: "run-1", completedUtc: new Date(Date.now() - 47 * 60000).toISOString() });
    await mountAdmin(serveAdmin(new FakeServer(), { "GET /api/refresh/status": () => json(last) }));
    await openAdmin();
    expect(line()).toEqual(Array(2).fill(expect.stringMatching(/^Last refresh finished (\d\d-\d\d )?\d\d:\d\d:\d\d · No changes$/)));
  });

  it("starts a refresh from Refresh Now, shows its stage, percent, and progress line while it runs, then its summary, which pops up", async () => {
    const server = serveAdmin(new FakeServer());
    const page = mountPage({ server });
    await pageReady(server);
    await openAdmin();

    await click(byId("admin-refresh-now"));
    expect(server.requests("POST", "/api/refresh/start").map((call) => call.body)).toEqual([undefined]);

    emitEvent(page, "refreshStatusChanged", {
      snapshot: refreshStatus({ isRunning: true, runId: "run-1", currentStage: "thumbnailGeneration", stages: { thumbnailGeneration: { percent: 24, processed: 12000, total: 49455 } } })
    });
    await flush();
    const running = "Generating thumbnails (24%) · 12,000 of 49,455 files";
    expect(line()).toEqual([running, running]);
    expect(reason("admin-refresh-now")).toEqual([true, "A refresh is running."]);

    const completed = new Date().toISOString();
    emitEvent(page, "refreshStatusChanged", { snapshot: refreshStatus({ runId: "run-1", completedUtc: completed, stages: { sourceRefresh: { added: 2 } } }) });
    await waitFor(() => expect(line()[0]).toBe(`Last refresh finished ${whenText(Date.parse(completed), Date.now())} · 2 added`));
    expect(popupsShown()).toContain("Library refresh finished | 2 added");
    expect(reason("admin-refresh-now")).toEqual([false, ""]);
  });

  it("says the server runs without a library on Refresh Now and Clear All Playback Stats…, asking for no refresh status, and still shows the settings", async () => {
    const server = serveAdmin(new FakeServer(), { "GET /control/status": () => json(controlStatus({ libraryState: "newer", libraryMessage: "Newer catalog." })) });
    await mountAdmin(server);
    await openAdmin();

    expect(reason("admin-refresh-now")).toEqual([true, "Running without a library."]);
    expect(reason("admin-clear-stats")).toEqual([true, "Running without a library."]);
    expect(server.requests("GET", "/api/refresh/status")).toEqual([]);
    expect(line()[0]).toBe("No refresh since the server started.");
    expect(byId<HTMLInputElement>("admin-refresh-interval").value).toBe("60");
  });

  it("loads the refresh settings and saves only the fields changed, which the server keeps the others beside", async () => {
    const server = await mountAdmin();
    await openAdmin();

    expect([
      byId<HTMLInputElement>("admin-refresh-auto").checked,
      byId<HTMLInputElement>("admin-refresh-interval").value,
      byId<HTMLInputElement>("admin-refresh-loudness").checked,
      byId<HTMLInputElement>("admin-refresh-reprobe").checked,
      byId<HTMLInputElement>("admin-refresh-parallelism").value
    ]).toEqual([true, "60", false, false, "4"]);

    await type(byId("admin-refresh-interval"), "30");
    await click(byId("admin-refresh-loudness"));
    await click(byId("admin-refresh-save"));
    await waitFor(() => expect(popupsShown()).toContain("Refresh settings saved."));

    // A field changed and changed back is left out, as is one saved before.
    await type(byId("admin-refresh-parallelism"), "8");
    await type(byId("admin-refresh-interval"), "45");
    await type(byId("admin-refresh-interval"), "30");
    await click(byId("admin-refresh-save"));
    expect(server.requests("POST", "/api/refresh/settings").map((call) => call.body)).toEqual([
      { autoRefreshIntervalMinutes: 30, forceRescanLoudness: true },
      { fingerprintScanMaxDegreeOfParallelism: 8 }
    ]);
  });

  it("flags each refresh field outside the range the server accepts as it is typed, and holds Save until it is corrected", async () => {
    const server = await mountAdmin();
    await openAdmin();

    await expectRangeFields(server, "admin-refresh-save", "/api/refresh/settings", [
      ["admin-refresh-interval", ["5", "1440"], ["4", "1441", "1.5", "abc"], "Use a whole number from 5 to 1440 minutes.", "the interval"],
      ["admin-refresh-parallelism", ["1", "16"], ["0", "17", "-2"], "Use a whole number from 1 to 16.", "the fingerprint scan parallelism"]
    ]);

    // An emptied field disables Save without a flag.
    const interval = byId<HTMLInputElement>("admin-refresh-interval");
    const save = byId<HTMLButtonElement>("admin-refresh-save");
    await type(interval, "");
    expect([save.disabled, problemOf(interval)]).toEqual([true, null]);

    await type(interval, "120");
    await click(save);
    expect(server.requests("POST", "/api/refresh/settings").map((call) => call.body)).toEqual([{ autoRefreshIntervalMinutes: 120 }]);
  });

  it("unticks a forced rescan the server cleared once a refresh finishes, keeping the fields edited", async () => {
    let settings = { ...REFRESH_SETTINGS, forceRescanLoudness: true, forceReprobeVideos: true };
    const server = serveAdmin(new FakeServer(), { "GET /api/refresh/settings": () => json(settings) });
    const page = mountPage({ server });
    await pageReady(server);
    await openAdmin();
    expect(byId<HTMLInputElement>("admin-refresh-loudness").checked).toBe(true);

    await type(byId("admin-refresh-interval"), "30");
    settings = { ...REFRESH_SETTINGS, forceRescanLoudness: false, forceReprobeVideos: false };
    emitEvent(page, "refreshStatusChanged", { snapshot: refreshStatus({ runId: "run-1", completedUtc: new Date().toISOString() }) });
    await waitFor(() => expect(byId<HTMLInputElement>("admin-refresh-loudness").checked).toBe(false));
    expect(byId<HTMLInputElement>("admin-refresh-reprobe").checked).toBe(false);
    expect(byId<HTMLInputElement>("admin-refresh-interval").value).toBe("30");
  });

  it("clears every item's playback stats after a confirmation whose red button says Clear, and Cancel clears nothing", async () => {
    const server = await mountAdmin();
    await openAdmin();

    await click(byId("admin-clear-stats"));
    await click(buttonIn(dialogWith(CLEAR_QUESTION), "Cancel"));
    expect(server.requests("POST", "/api/playback/clear-stats")).toEqual([]);

    await click(byId("admin-clear-stats"));
    const confirm = dialogWith(CLEAR_QUESTION);
    expect(buttonIn(confirm, "Clear").classList.contains("btn-danger")).toBe(true);
    await click(buttonIn(confirm, "Clear"));
    expect(server.requests("POST", "/api/playback/clear-stats").map((call) => call.body)).toEqual([{ allItems: true }]);
    await waitFor(() => expect(popupsShown()).toContain("Cleared the library's playback stats."));
  });
});

describe("admin Backups", () => {
  it("loads the backup settings and saves only the fields changed, which the server keeps the others beside", async () => {
    const server = await mountAdmin();
    await openAdmin();

    expect([
      byId<HTMLInputElement>("admin-backup-enabled").checked,
      byId<HTMLInputElement>("admin-backup-gap").value,
      byId<HTMLInputElement>("admin-backup-count").value,
      byId<HTMLInputElement>("admin-backup-days").value
    ]).toEqual([true, "360", "8", "0"]);

    await type(byId("admin-backup-days"), "14");
    await click(byId("admin-backup-save"));
    await waitFor(() => expect(popupsShown()).toContain("Backup settings saved."));
    await click(byId("admin-backup-enabled"));
    await type(byId("admin-backup-count"), "12");
    await click(byId("admin-backup-save"));
    expect(server.requests("POST", "/api/backup/settings").map((call) => call.body)).toEqual([{ dailyBackupDays: 14 }, { enabled: false, numberOfBackups: 12 }]);
  });

  it("flags each backup field outside the range the server accepts as it is typed, and holds Save until it is corrected", async () => {
    const server = await mountAdmin();
    await openAdmin();

    await expectRangeFields(server, "admin-backup-save", "/api/backup/settings", [
      ["admin-backup-gap", ["1", "10080"], ["0", "10081", "2.5"], "Use a whole number from 1 to 10080 minutes.", "the time between backups"],
      ["admin-backup-count", ["1", "100"], ["0", "101", "x"], "Use a whole number from 1 to 100.", "the backups kept"],
      ["admin-backup-days", ["0", "365"], ["366", "-1", "7d"], "Use a whole number from 0 to 365 days.", "the days of daily backups kept"]
    ]);

    // An emptied field disables Save without a flag.
    const days = byId<HTMLInputElement>("admin-backup-days");
    const save = byId<HTMLButtonElement>("admin-backup-save");
    await type(days, "");
    expect([save.disabled, problemOf(days)]).toEqual([true, null]);
  });
});

describe("admin Resume", () => {
  it("loads the resume settings and saves only the fields changed, which the server keeps the others beside", async () => {
    const server = await mountAdmin();
    await openAdmin();
    const saves = () => server.requests("POST", "/api/resume/settings").map((call) => call.body);

    expect([
      byId<HTMLInputElement>("admin-resume-enabled").checked,
      byId<HTMLInputElement>("admin-resume-start").value,
      byId<HTMLInputElement>("admin-resume-end").value,
      byId<HTMLInputElement>("admin-resume-minimum").value,
      byId<HTMLInputElement>("admin-resume-retention").value
    ]).toEqual([true, "5", "10", "5", "365"]);

    await type(byId("admin-resume-end"), "15");
    await click(byId("admin-resume-save"));
    await waitFor(() => expect(saves()).toHaveLength(1));
    await click(byId("admin-resume-enabled"));
    await type(byId("admin-resume-start"), "0");
    await type(byId("admin-resume-retention"), "30");
    await click(byId("admin-resume-save"));
    expect(saves()).toEqual([{ endWindowPercent: 15 }, { enabled: false, startWindowPercent: 0, retentionDays: 30 }]);
  });

  it("flags each resume field outside the range the server accepts as it is typed, and holds Save until it is corrected", async () => {
    const server = await mountAdmin();
    await openAdmin();
    const message = (problem: { message: string } | null) => problem!.message;

    await expectRangeFields(server, "admin-resume-save", "/api/resume/settings", [
      ["admin-resume-start", ["0", "50"], ["51", "-1", "2.5"], message(resumeWindowProblem("51")), RESUME_FIELD_NAMES.startWindow],
      ["admin-resume-end", ["0", "50"], ["51", "x"], message(resumeWindowProblem("51")), RESUME_FIELD_NAMES.endWindow],
      ["admin-resume-minimum", ["0", "600"], ["601", "-5"], message(resumeMinimumLengthProblem("601")), RESUME_FIELD_NAMES.minimumLength],
      ["admin-resume-retention", ["1", "3650"], ["0", "3651", "1y"], message(resumeRetentionDaysProblem("0")), RESUME_FIELD_NAMES.retentionDays]
    ]);

    // An emptied field disables Save without a flag.
    const retention = byId<HTMLInputElement>("admin-resume-retention");
    const save = byId<HTMLButtonElement>("admin-resume-save");
    await type(retention, "");
    expect([save.disabled, problemOf(retention)]).toEqual([true, null]);
  });
});

describe("admin Playback", () => {
  it("loads the encode limit and the max queue size, and saves each only when changed, showing what the server kept", async () => {
    const server = await mountAdmin();
    await openAdmin();
    const field = byId<HTMLInputElement>("admin-playback-encodes");
    const queueSize = byId<HTMLInputElement>("admin-playback-queue-size");
    const saves = () => server.requests("POST", "/api/playback/settings").map((call) => call.body);

    expect([field.value, queueSize.value]).toEqual(["2", String(PLAYBACK_SETTINGS.maxQueueSize)]);
    await click(byId("admin-playback-save"));
    await waitFor(() => expect(saves()).toHaveLength(1));
    await type(field, "4");
    await click(byId("admin-playback-save"));
    await waitFor(() => expect(saves()).toHaveLength(2));
    await type(queueSize, "2500");
    await click(byId("admin-playback-save"));

    await waitFor(() => expect(saves()).toEqual([{}, { maxConcurrentVideoEncodes: 4 }, { maxQueueSize: 2500 }]));
    expect([field.value, queueSize.value]).toEqual(["4", "2500"]);
  });

  it("flags an encode limit or a max queue size outside the range the server accepts as it is typed, and holds Save until it is corrected", async () => {
    const server = await mountAdmin();
    await openAdmin();

    await expectRangeFields(server, "admin-playback-save", "/api/playback/settings", [
      ["admin-playback-encodes", ["1", "16"], ["0", "17", "1.5", "x"], encodeLimitProblem("17")!.message, PLAYBACK_FIELD_NAMES.encodeLimit],
      ["admin-playback-queue-size", ["100", "9999"], ["99", "10000", "1.5", "x"], queueLimitProblem("99")!.message, PLAYBACK_FIELD_NAMES.queueLimit]
    ]);

    // An emptied field disables Save without a flag.
    const field = byId<HTMLInputElement>("admin-playback-encodes");
    const save = byId<HTMLButtonElement>("admin-playback-save");
    await type(field, "");
    expect([save.disabled, problemOf(field)]).toEqual([true, null]);
  });
});

describe("admin Backups restore", () => {
  const HOUR = 3600_000;
  /** Backups as the server lists them: the ones before an import or a restore first, then the others, each newest first. */
  function backups(now: number) {
    return [
      { name: "library.db.backup.a.before-import", createdAt: new Date(now - HOUR).toISOString(), takenBefore: "import", daily: false },
      { name: "library.db.backup.d.before-restore", createdAt: new Date(now - 1.5 * HOUR).toISOString(), takenBefore: "restore", daily: false },
      { name: "library.db.backup.b", createdAt: new Date(now - 2 * HOUR).toISOString(), daily: false },
      { name: "library.db.backup.c", createdAt: new Date(now - 72 * HOUR).toISOString(), daily: true }
    ];
  }

  function rows(): HTMLElement[] {
    return [...byId("admin-backup-list").querySelectorAll<HTMLElement>(".list-row")];
  }

  function labelText(row: HTMLElement): string {
    return row.querySelector(".list-row-main")?.textContent ?? "";
  }

  function rowLabels(): string[] {
    return rows().map(labelText);
  }

  /** The restore list's row labeled `label`. */
  function rowLabeled(label: string): HTMLElement {
    const row = rows().find((candidate) => labelText(candidate) === label);
    if (!row) throw new Error(`No backup row reads "${label}".`);
    return row;
  }

  function restoreButton(row: HTMLElement): HTMLButtonElement {
    return within(row).getByRole("button", { name: "Restore…" }) as HTMLButtonElement;
  }

  function labelOf(entry: { createdAt: string }, note = ""): string {
    return `${whenText(Date.parse(entry.createdAt), Date.now())}${note}`;
  }

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("lists the server's backups under Restore in the server's order, each named by when it was made and what it came before or kept it", async () => {
    const listed = backups(Date.now());
    const server = serveAdmin(new FakeServer(), { "GET /api/library/backups": () => json({ backups: listed }) });
    await mountAdmin(server);
    await openAdmin();

    expect(rowLabels()).toEqual([labelOf(listed[0]!, " (before import)"), labelOf(listed[1]!, " (before restore)"), labelOf(listed[2]!), labelOf(listed[3]!, " (daily)")]);
    expect(rows().every((row) => !restoreButton(row).disabled)).toBe(true);
  });

  it("names a backup the server took before upgrading the library as one before an upgrade", async () => {
    const upgrade: LibraryBackup = { name: "library.db.backup.e.before-upgrade", createdAt: new Date(Date.now() - HOUR).toISOString(), takenBefore: "upgrade", daily: false };
    await mountAdmin(serveAdmin(new FakeServer(), { "GET /api/library/backups": () => json({ backups: [upgrade] }) }));
    await openAdmin();

    expect(rowLabels()).toEqual([labelOf(upgrade, " (before upgrade)")]);
  });

  it("has seconds in each backup's time with Show seconds on, in its question too", async () => {
    keepSetting("appearance.showSeconds", true);
    const listed = backups(Date.now());
    await mountAdmin(serveAdmin(new FakeServer(), { "GET /api/library/backups": () => json({ backups: listed }) }));
    await openAdmin();
    const time = "(\\d\\d-\\d\\d )?\\d\\d:\\d\\d:\\d\\d";
    expect(rowLabels()).toEqual([" \\(before import\\)", " \\(before restore\\)", "", " \\(daily\\)"].map((note) => expect.stringMatching(new RegExp(`^${time}${note}$`))));
    const label = rowLabels()[2]!;
    await click(restoreButton(rowLabeled(label)));
    expect(findDialog(`Restore the backup from ${label}? The current library is kept aside until the backup opens.`)).not.toBeNull();
  });

  it("restores a backup after asking, from its Restore… button and from its menu, and reads the backups again", async () => {
    const listed = backups(Date.now());
    const server = serveAdmin(new FakeServer(), { "GET /api/library/backups": () => json({ backups: listed }) });
    await mountAdmin(server);
    await openAdmin();
    const label = labelOf(listed[2]!);
    const question = `Restore the backup from ${label}? The current library is kept aside until the backup opens.`;
    const reads = server.requests("GET", "/api/library/backups").length;

    await click(restoreButton(rowLabeled(label)));
    await click(buttonIn(dialogWith(question), "Cancel"));
    expect(server.requests("POST", "/api/library/import")).toEqual([]);

    await click(restoreButton(rowLabeled(label)));
    const confirm = dialogWith(question);
    expect(buttonIn(confirm, "Restore").classList.contains("btn-danger")).toBe(true);
    await click(buttonIn(confirm, "Restore"));
    await settle();
    expect(server.requests("POST", "/api/library/import").map((call) => call.body)).toEqual([{ backup: "library.db.backup.b" }]);
    expect(popupsShown()).toContain(`Restored the backup from ${label}.`);
    expect(server.requests("GET", "/api/library/backups").length).toBe(reads + 1);

    const daily = labelOf(listed[3]!, " (daily)");
    rightClick(rowLabeled(daily));
    await click(menuItemIn(contextMenuShown()!, "Restore…"));
    await click(buttonIn(dialogWith(`Restore the backup from ${daily}? The current library is kept aside until the backup opens.`), "Restore"));
    await settle();
    expect(server.requests("POST", "/api/library/import").map((call) => call.body)).toEqual([{ backup: "library.db.backup.b" }, { backup: "library.db.backup.c" }]);
  });

  it("shows a refused restore in the notice with the server's reason", async () => {
    const listed = backups(Date.now());
    const server = serveAdmin(new FakeServer(), {
      "GET /api/library/backups": () => json({ backups: listed }),
      "POST /api/library/import": () => json({ error: "That backup is no longer on the server." }, 400)
    });
    await mountAdmin(server);
    await openAdmin();
    const label = labelOf(listed[2]!);

    await click(restoreButton(rowLabeled(label)));
    await click(buttonIn(dialogWith(`Restore the backup from ${label}? The current library is kept aside until the backup opens.`), "Restore"));

    await waitFor(() => expect(openNotices()).toContain(`Restoring the backup from ${label} failed: That backup is no longer on the server.`));
  });

  it("disables Restore… while a refresh runs and while a restore runs, and lists the backups without a library", async () => {
    const listed = backups(Date.now());
    let finish!: (response: Response) => void;
    const server = serveAdmin(new FakeServer(), {
      "GET /control/status": () => json(controlStatus({ libraryState: "missing", libraryMessage: "Only backups are left." })),
      "GET /api/library/backups": () => json({ backups: listed }),
      "POST /api/library/import": () => new Promise<Response>((resolve) => (finish = resolve))
    });
    const page = mountPage({ server });
    await pageReady(server);
    await openAdmin();
    const beforeImport = labelOf(listed[0]!, " (before import)");
    const regular = labelOf(listed[2]!);
    const daily = labelOf(listed[3]!, " (daily)");
    expect(rowLabels()).toHaveLength(4);

    emitEvent(page, "refreshStatusChanged", { snapshot: refreshStatus({ isRunning: true, runId: "run-1", currentStage: "sourceRefresh" }) });
    await flush();
    expect([restoreButton(rowLabeled(beforeImport)).disabled, restoreButton(rowLabeled(beforeImport)).title]).toEqual([true, "A refresh is running."]);
    expect(byId<HTMLButtonElement>("admin-import").title).toBe("A refresh is running.");
    emitEvent(page, "refreshStatusChanged", { snapshot: refreshStatus({ runId: "run-1", completedUtc: new Date().toISOString() }) });
    await flush();

    await click(restoreButton(rowLabeled(regular)));
    await click(buttonIn(dialogWith(`Restore the backup from ${regular}? The current library is kept aside until the backup opens.`), "Restore"));
    expect([restoreButton(rowLabeled(daily)).disabled, restoreButton(rowLabeled(daily)).title]).toEqual([true, "A restore is running."]);
    expect(byId<HTMLButtonElement>("admin-import").title).toBe("A restore is running.");
    finish(status(204));
    await settle();
    expect(restoreButton(rowLabeled(daily)).disabled).toBe(false);
  });

  it("reads the backups and the last refresh again on a resync while admin shows, as after an import on another device", async () => {
    const listed = backups(Date.now());
    let shown = listed.slice(2);
    let refresh = refreshStatus({ runId: "run-1", completedUtc: new Date().toISOString() });
    const server = serveAdmin(new FakeServer(), {
      "GET /api/library/backups": () => json({ backups: shown }),
      "GET /api/refresh/status": () => json(refresh)
    });
    const page = mountPage({ server });
    await pageReady(server);
    await openAdmin();
    const regular = labelOf(listed[2]!);
    const daily = labelOf(listed[3]!, " (daily)");
    expect(rowLabels()).toEqual([regular, daily]);
    expect(byId("admin-refresh-line").textContent).toMatch(/^Last refresh finished /);
    const reads = server.requests("GET", "/api/library/backups").length;

    // The import resets the server's refresh status, and its backup heads the list.
    shown = [listed[0]!, ...listed.slice(2)];
    refresh = refreshStatus();
    emitEvent(page, "resyncRequired", { reason: "libraryReplaced" });

    await waitFor(() => expect(rowLabels()).toEqual([labelOf(listed[0]!, " (before import)"), regular, daily]));
    expect(server.requests("GET", "/api/library/backups").length).toBe(reads + 1);
    await waitFor(() => expect(byId("admin-refresh-line").textContent).toBe("No refresh since the server started."));
  });
});

describe("admin Library transfer", () => {
  const EXPORT_NAME = "library-2026-10-08.db";

  /** The export as the server sends it: the file, named by the server's date, as ASP.NET Core names a download. */
  function exportedFile(): Response {
    return new Response(new Blob(["SQLite format 3\u0000"]), {
      headers: { "Content-Type": "application/octet-stream", "Content-Disposition": `attachment; filename=${EXPORT_NAME}; filename*=UTF-8''${EXPORT_NAME}` }
    });
  }

  /** The files the page saved, by the name and object URL of the link each save clicked. */
  function stubSaving(): Array<{ name: string; url: string }> {
    const saved: Array<{ name: string; url: string }> = [];
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:export-1");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      saved.push({ name: this.download, url: this.getAttribute("href") ?? "" });
    });
    return saved;
  }

  function reason(id: string): [boolean, string] {
    const button = byId<HTMLButtonElement>(id);
    return [button.disabled, button.title];
  }

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("exports the library: downloads the server's copy, pops up the name the server gave it, and saves it under that name", async () => {
    const server = serveAdmin(new FakeServer(), { "GET /api/library/catalog-checkpoint": () => exportedFile() });
    const saved = stubSaving();
    await mountAdmin(server);
    await openAdmin();

    await click(byId("admin-export"));

    await waitFor(() => expect(popupsShown()).toContain(`Downloading ${EXPORT_NAME}.`));
    await waitFor(() => expect(saved).toEqual([{ name: EXPORT_NAME, url: "blob:export-1" }]));
    expect(server.requests("GET", "/api/library/catalog-checkpoint")).toHaveLength(1);
  });

  it("asks for the control token again, with no notice, when the export finds the control session ended", async () => {
    let session = true;
    const server = serveAdmin(new FakeServer(), {
      "GET /control/access": () => (session ? status(204) : json({ error: "Unauthorized" }, 401)),
      "GET /api/library/catalog-checkpoint": () =>
        json({ error: "Exporting the library is an admin action, which needs the server's control token.", code: "control_token_required" }, 403)
    });
    const saved = stubSaving();
    await mountAdmin(server);
    await openAdmin();

    session = false;
    await click(byId("admin-export"));

    await waitFor(() => expect(tokenPrompt()).not.toBeNull());
    expect(openNotices()).toEqual([]);
    expect(popupsShown().filter((text) => text.startsWith("Downloading"))).toEqual([]);
    expect(saved).toEqual([]);
  });

  it("shows an export the server couldn't write in a notice with the server's reason, and saves nothing", async () => {
    const server = serveAdmin(new FakeServer(), {
      "GET /api/library/catalog-checkpoint": () => json({ error: "The server couldn't write the library's export." }, 500)
    });
    const saved = stubSaving();
    await mountAdmin(server);
    await openAdmin();

    await click(byId("admin-export"));

    await waitFor(() => expect(openNotices()).toContain("Exporting the library failed: The server couldn't write the library's export."));
    expect(popupsShown().filter((text) => text.startsWith("Downloading"))).toEqual([]);
    expect(saved).toEqual([]);
  });

  it("words an export whose download the connection dropped as one that couldn't reach the server, and saves nothing", async () => {
    const server = serveAdmin(new FakeServer(), {
      "GET /api/library/catalog-checkpoint": () => {
        const response = exportedFile();
        vi.spyOn(response, "blob").mockRejectedValue(new TypeError("NetworkError when attempting to fetch resource."));
        return response;
      }
    });
    const saved = stubSaving();
    await mountAdmin(server);
    await openAdmin();

    await click(byId("admin-export"));

    const expected = requestFailure("Exporting the library failed", new ServerUnreachableError());
    await waitFor(() => expect(openNotices()).toEqual([expected]));
    expect(saved).toEqual([]);
    expect(server.said("API request failed.")).toMatchObject([{ endpoint: "api-library-catalog-checkpoint", ex: { type: "ServerUnreachableError" } }]);
  });

  it("says the server runs without a library on Export Library, and leaves Import Library… enabled, since an import brings one back", async () => {
    const server = serveAdmin(new FakeServer(), { "GET /control/status": () => json(controlStatus({ libraryState: "missing", libraryMessage: "Only backups are left." })) });
    await mountAdmin(server);
    await openAdmin();

    expect(reason("admin-export")).toEqual([true, "Running without a library."]);
    expect(reason("admin-import")).toEqual([false, ""]);
  });

  const IMPORT_NAME = "travel-library.db";
  /** The upload's sources, by name, each with its folder on the machine the library came from. */
  const SOURCES = [
    { name: "Videos", rootPath: "/Volumes/Media/videos" },
    { name: "Phone", rootPath: "D:\\Phone" }
  ];
  const REMAP_MESSAGE = "Its source folders were on another machine. Point each one at its folder on this server, or leave it to keep the path.";
  const REPLACE_QUESTION = `Replace the library with ${IMPORT_NAME}? The current library is kept aside until the new one opens.`;

  /** The card's import line and its tooltip, which holds it whole. */
  function importLine(): [string, string] {
    const element = byId("admin-import-line");
    return [element.textContent ?? "", element.title];
  }

  /** Chooses `name` in Import Library…'s file picker, as the browser's picker does. */
  async function chooseFile(name = IMPORT_NAME): Promise<void> {
    const input = byId<HTMLInputElement>("admin-import-file");
    stubElementProperty(input, "files", [new File(["SQLite format 3\u0000"], name)]);
    fireEvent.change(input);
    await flush();
  }

  function importDialog(): HTMLDialogElement | null {
    return findDialog(`Import ${IMPORT_NAME}`);
  }

  /** A source's field, found by its label, the source's name. */
  function folderField(dialog: HTMLElement, source: { name: string }): HTMLInputElement {
    return within(dialog).getByLabelText(source.name) as HTMLInputElement;
  }

  /** Types in a source folder's field, then waits for typing to rest and the server's check to answer. */
  async function typeFolder(field: HTMLInputElement, value: string): Promise<void> {
    await type(field, value);
    await new Promise((resolve) => setTimeout(resolve, SOURCE_PATH_CHECK_MS + 30));
    await settle();
  }

  /** Whether the button shows a held or problem icon. */
  function showsIcon(button: HTMLButtonElement): boolean {
    return button.classList.contains("shows-problem") || button.querySelector(".btn-problem") !== null;
  }

  it("opens the file picker from Import Library…, and says no import is in progress until one starts", async () => {
    await mountAdmin();
    await openAdmin();
    const picked = vi.spyOn(byId<HTMLInputElement>("admin-import-file"), "click").mockImplementation(() => undefined);

    expect(importLine()).toEqual(["No import in progress.", "No import in progress."]);
    expect(byId<HTMLInputElement>("admin-import-file").accept).toBe(".db");
    await click(byId("admin-import"));
    expect(picked).toHaveBeenCalledTimes(1);
  });

  it("imports a library: shows its upload's progress, asks for its source folders, checks each path typed, and replaces the library with the folders filled in", async () => {
    const refused = "Use a full path on the server, starting with /.";
    let finish!: (response: Response) => void;
    const server = serveAdmin(new FakeServer(), {
      "POST /api/library/import/upload": () => json({ sources: SOURCES }),
      "POST /api/sources/check-path": (call) => json({ message: call.body.rootPath.startsWith("/") ? null : refused }),
      "POST /api/library/import": () => new Promise<Response>((resolve) => (finish = resolve))
    });
    const uploads = stubUploads();
    await mountAdmin(server);
    await openAdmin();

    uploads.hold();
    await chooseFile();
    expect(importLine()).toEqual([`Uploading ${IMPORT_NAME}: 50%`, `Uploading ${IMPORT_NAME}: 50%`]);
    uploads.release();
    await waitFor(() => expect(importDialog()).not.toBeNull());
    expect(server.requests("POST", "/api/library/import/upload").map((call) => call.headers.get("Content-Type"))).toEqual(["application/octet-stream"]);
    expect(uploads.sent.map((body) => (body as File).name)).toEqual([IMPORT_NAME]);
    expect(importLine()[0]).toBe(`Uploaded ${IMPORT_NAME}. Choose its source folders to import it.`);

    const dialog = importDialog()!;
    expect(dialog.querySelector(".dialog-message")?.textContent).toBe(REMAP_MESSAGE);
    // Each field is under its source's name, empty, with the old folder, which an empty field keeps, as its hint.
    const [videos, phone] = SOURCES.map((source) => folderField(dialog, source)) as [HTMLInputElement, HTMLInputElement];
    expect([videos.value, phone.value]).toEqual(["", ""]);
    expect([videos.placeholder, phone.placeholder]).toEqual(["/Volumes/Media/videos", "D:\\Phone"]);
    const importButton = buttonIn(dialog, "Import");
    expect(importButton.disabled).toBe(false);

    await typeFolder(videos, "media/videos");
    expect(server.requests("POST", "/api/sources/check-path").map((call) => call.body)).toEqual([{ rootPath: "media/videos", forImport: true }]);
    expect([problemOf(videos), importButton.disabled, showsIcon(importButton)]).toEqual([refused, true, false]);
    await typeFolder(videos, " /media/videos ");
    expect([problemOf(videos), problemOf(phone), importButton.disabled]).toEqual([null, null, false]);

    await click(importButton);
    await click(buttonIn(dialogWith(REPLACE_QUESTION), "Replace"));
    expect(importDialog()).toBeNull();
    expect(server.requests("POST", "/api/library/import").map((call) => call.body)).toEqual([{ remap: [{ from: "/Volumes/Media/videos", to: "/media/videos" }] }]);
    expect(importLine()[0]).toBe(`Importing ${IMPORT_NAME}…`);

    finish(status(204));
    await settle();
    const imported = `Imported ${IMPORT_NAME} at ${whenText(Date.now(), Date.now())}.`;
    expect(importLine()).toEqual([imported, imported]);
    expect(popupsShown()).toContain(`Imported ${IMPORT_NAME}. Connected clients reload the library.`);
    expect(server.requests("POST", "/api/library/import/cancel")).toEqual([]);
  });

  it("shows the backup taken before the import first in the restore list once the import is done, labeled (before import)", async () => {
    const now = Date.now();
    const regular = { name: "library.db.backup.b", createdAt: new Date(now - 7200_000).toISOString(), daily: false };
    const safety = { name: "library.db.backup.a.before-import", createdAt: new Date(now).toISOString(), takenBefore: "import", daily: false };
    let imported = false;
    const server = serveAdmin(new FakeServer(), {
      "GET /api/library/backups": () => json({ backups: imported ? [safety, regular] : [regular] }),
      "POST /api/library/import": () => {
        imported = true;
        return status(204);
      }
    });
    stubUploads();
    await mountAdmin(server);
    await openAdmin();
    const labels = () => [...byId("admin-backup-list").querySelectorAll(".list-row-main")].map((label) => label.textContent);
    expect(labels()).toEqual([whenText(Date.parse(regular.createdAt), Date.now())]);

    await chooseFile();
    await click(buttonIn(dialogWith(REPLACE_QUESTION), "Replace"));
    await settle();

    expect(labels()).toEqual([`${whenText(now, Date.now())} (before import)`, whenText(Date.parse(regular.createdAt), Date.now())]);
  });

  it("disables Import while a path typed waits for the server's check, and leaves an empty field unchecked", async () => {
    let answer!: (response: Response) => void;
    const server = serveAdmin(new FakeServer(), {
      "POST /api/library/import/upload": () => json({ sources: SOURCES }),
      "POST /api/sources/check-path": () => new Promise<Response>((resolve) => (answer = resolve))
    });
    stubUploads();
    await mountAdmin(server);
    await openAdmin();
    await chooseFile();
    await waitFor(() => expect(importDialog()).not.toBeNull());
    const dialog = importDialog()!;
    const videos = folderField(dialog, SOURCES[0]!);
    const importButton = buttonIn(dialog, "Import");

    await typeFolder(videos, "   ");
    expect(server.requests("POST", "/api/sources/check-path")).toEqual([]);
    expect([problemOf(videos), importButton.disabled]).toEqual([null, false]);

    await typeFolder(videos, "/media/videos");
    expect([problemOf(videos), importButton.disabled, showsIcon(importButton)]).toEqual([null, true, false]);
    answer(json({ message: null }));
    await settle();
    expect(importButton.disabled).toBe(false);
    // Canceled while this test's server answers, rather than by the page closing admin as it unmounts.
    await click(buttonIn(dialog, "Cancel"));
  });

  it("goes back to the import dialog, its fields as typed, on Cancel at the question, and cancels the import from the dialog's Cancel", async () => {
    const server = serveAdmin(new FakeServer(), { "POST /api/library/import/upload": () => json({ sources: SOURCES }) });
    stubUploads();
    await mountAdmin(server);
    await openAdmin();
    await chooseFile();
    await waitFor(() => expect(importDialog()).not.toBeNull());
    const dialog = importDialog()!;
    await typeFolder(folderField(dialog, SOURCES[1]!), "/media/phone");

    await click(buttonIn(dialog, "Import"));
    await click(buttonIn(dialogWith(REPLACE_QUESTION), "Cancel"));
    expect(findDialog(REPLACE_QUESTION)).toBeNull();
    expect(importDialog()).toBe(dialog);
    expect(folderField(dialog, SOURCES[1]!).value).toBe("/media/phone");
    expect(server.requests("POST", "/api/library/import")).toEqual([]);

    await click(buttonIn(dialog, "Cancel"));
    expect(importDialog()).toBeNull();
    expect(server.requests("POST", "/api/library/import/cancel")).toHaveLength(1);
    expect(server.requests("POST", "/api/library/import")).toEqual([]);
    expect(importLine()[0]).toBe(`Import of ${IMPORT_NAME} canceled. The library wasn't changed.`);
    expect(reason("admin-import")).toEqual([false, ""]);
  });

  it("asks straight away to replace the library with a file that has no source folders, and cancels the import from that question's Cancel", async () => {
    const server = await mountAdmin();
    stubUploads();
    await openAdmin();

    await chooseFile();
    await waitFor(() => expect(findDialog(REPLACE_QUESTION)).not.toBeNull());
    expect(importDialog()).toBeNull();
    // With no source folders to choose, the line keeps the upload's last state while the question shows.
    expect(importLine()[0]).toBe(`Uploading ${IMPORT_NAME}: 100%`);
    await click(buttonIn(dialogWith(REPLACE_QUESTION), "Cancel"));
    expect(server.requests("POST", "/api/library/import/cancel")).toHaveLength(1);
    expect(importLine()[0]).toBe(`Import of ${IMPORT_NAME} canceled. The library wasn't changed.`);

    await chooseFile();
    await waitFor(() => expect(findDialog(REPLACE_QUESTION)).not.toBeNull());
    await click(buttonIn(dialogWith(REPLACE_QUESTION), "Replace"));
    await settle();
    expect(server.requests("POST", "/api/library/import").map((call) => call.body)).toEqual([{ remap: [] }]);
    expect(importLine()[0]).toBe(`Imported ${IMPORT_NAME} at ${whenText(Date.now(), Date.now())}.`);
  });

  it("has seconds in the import line's time with Show seconds on", async () => {
    keepSetting("appearance.showSeconds", true);
    await mountAdmin();
    stubUploads();
    await openAdmin();
    await chooseFile();
    await waitFor(() => expect(findDialog(REPLACE_QUESTION)).not.toBeNull());
    await click(buttonIn(dialogWith(REPLACE_QUESTION), "Replace"));
    await settle();
    const [text, title] = importLine();
    expect([text!.replace(IMPORT_NAME, "the file"), title]).toEqual([expect.stringMatching(/^Imported the file at (\d\d-\d\d )?\d\d:\d\d:\d\d\.$/), text]);
  });

  it("says a file that isn't a ReelRoulette library is one, in the line and a notice, and imports nothing", async () => {
    const notLibrary = `notes.db isn't a ReelRoulette library. The library wasn't changed.`;
    const server = serveAdmin(new FakeServer(), {
      "POST /api/library/import/upload": () => json({ error: "The file isn't a ReelRoulette library.", code: "not_a_library" }, 422)
    });
    stubUploads();
    await mountAdmin(server);
    await openAdmin();

    await chooseFile("notes.db");
    await waitFor(() => expect(openNotices()).toEqual([notLibrary]));
    expect(importLine()).toEqual([notLibrary, notLibrary]);
    expect(findDialog("Import notes.db")).toBeNull();
    expect(findDialog("Replace the library with notes.db? The current library is kept aside until the new one opens.")).toBeNull();
    expect(server.requests("POST", "/api/library/import")).toEqual([]);
    expect(reason("admin-import")).toEqual([false, ""]);
  });

  it("shows an import the server refused in a notice with its reason, and says it failed in the line", async () => {
    const server = serveAdmin(new FakeServer(), {
      "POST /api/library/import": () => json({ error: "The library couldn't be replaced. The library wasn't changed." }, 500)
    });
    stubUploads();
    await mountAdmin(server);
    await openAdmin();

    await chooseFile();
    await waitFor(() => expect(findDialog(REPLACE_QUESTION)).not.toBeNull());
    await click(buttonIn(dialogWith(REPLACE_QUESTION), "Replace"));
    await waitFor(() => expect(openNotices()).toContain(`Importing ${IMPORT_NAME} failed: The library couldn't be replaced. The library wasn't changed.`));
    expect(importLine()[0]).toBe(`Import of ${IMPORT_NAME} failed. The library wasn't changed.`);
    expect(popupsShown().filter((text) => text.startsWith("Imported"))).toEqual([]);
  });

  it("shows an upload the server refused in a notice with its reason, and says the import failed in the line", async () => {
    const server = serveAdmin(new FakeServer(), {
      "POST /api/library/import/upload": () => json({ error: "The file is larger than the 1 GB an import takes." }, 413)
    });
    stubUploads();
    await mountAdmin(server);
    await openAdmin();

    await chooseFile();
    await waitFor(() => expect(openNotices()).toContain(`Importing ${IMPORT_NAME} failed: The file is larger than the 1 GB an import takes.`));
    expect(importLine()[0]).toBe(`Import of ${IMPORT_NAME} failed. The library wasn't changed.`);
    expect(findDialog(REPLACE_QUESTION)).toBeNull();
  });

  it("disables Import Library… while a refresh runs and while this page's import is under way", async () => {
    const server = serveAdmin(new FakeServer());
    const page = mountPage({ server });
    const uploads = stubUploads();
    await pageReady(server);
    await openAdmin();
    expect(reason("admin-import")).toEqual([false, ""]);

    emitEvent(page, "refreshStatusChanged", { snapshot: refreshStatus({ isRunning: true, runId: "run-1", currentStage: "sourceRefresh" }) });
    await flush();
    expect(reason("admin-import")).toEqual([true, "A refresh is running."]);
    emitEvent(page, "refreshStatusChanged", { snapshot: refreshStatus({ runId: "run-1", completedUtc: new Date().toISOString() }) });
    await waitFor(() => expect(reason("admin-import")).toEqual([false, ""]));

    uploads.hold();
    await chooseFile();
    expect(reason("admin-import")).toEqual([true, "An import is running."]);
    uploads.release();
    await waitFor(() => expect(findDialog(REPLACE_QUESTION)).not.toBeNull());
    expect(reason("admin-import")).toEqual([true, "An import is running."]);
    await click(buttonIn(dialogWith(REPLACE_QUESTION), "Replace"));
    await settle();
    expect(reason("admin-import")).toEqual([false, ""]);
  });

  it("shows the import dialog over admin when the upload finishes while the Activity tab shows, its fields ready to type in", async () => {
    const server = serveAdmin(new FakeServer(), { "POST /api/library/import/upload": () => json({ sources: SOURCES }) });
    const uploads = stubUploads();
    await mountAdmin(server);
    await openAdmin();

    uploads.hold();
    await chooseFile();
    await click(screen.getByRole("tab", { name: "Activity" }));
    uploads.release();
    await waitFor(() => expect(importDialog()).not.toBeNull());

    const dialog = importDialog()!;
    expect(dialog.closest("[hidden]")).toBeNull();
    const videos = folderField(dialog, SOURCES[0]!);
    await typeFolder(videos, "/media/videos");
    expect([videos.value, problemOf(videos)]).toEqual(["/media/videos", null]);
    await click(buttonIn(dialog, "Cancel"));
  });

  it("cancels the import when admin closes during its upload: the server drops the file, and admin opens again with Import Library… enabled and no dialog", async () => {
    const server = serveAdmin(new FakeServer(), { "POST /api/library/import/upload": () => json({ sources: SOURCES }) });
    const uploads = stubUploads();
    await mountAdmin(server);
    await openAdmin();

    uploads.hold();
    await chooseFile();
    await click(byId("admin-close"));
    uploads.release();
    await settle();

    expect(server.requests("POST", "/api/library/import/cancel")).toHaveLength(1);
    expect(server.requests("POST", "/api/library/import")).toEqual([]);
    expect(openNotices()).toEqual([]);
    await openAdmin();
    expect(importDialog()).toBeNull();
    expect(importLine()[0]).toBe(`Import of ${IMPORT_NAME} canceled. The library wasn't changed.`);
    expect(reason("admin-import")).toEqual([false, ""]);
  });

  it("cancels the import when admin closes while the import dialog asks for its source folders", async () => {
    const server = serveAdmin(new FakeServer(), { "POST /api/library/import/upload": () => json({ sources: SOURCES }) });
    stubUploads();
    await mountAdmin(server);
    await openAdmin();
    await chooseFile();
    await waitFor(() => expect(importDialog()).not.toBeNull());

    await click(byId("admin-close"));
    await settle();

    expect(server.requests("POST", "/api/library/import/cancel")).toHaveLength(1);
    expect(server.requests("POST", "/api/library/import")).toEqual([]);
    await openAdmin();
    expect(importDialog()).toBeNull();
    expect(importLine()[0]).toBe(`Import of ${IMPORT_NAME} canceled. The library wasn't changed.`);
    expect(reason("admin-import")).toEqual([false, ""]);
  });

  it("keeps the import line while admin closes and opens again", async () => {
    stubUploads();
    await mountAdmin();
    await openAdmin();
    await chooseFile();
    await waitFor(() => expect(findDialog(REPLACE_QUESTION)).not.toBeNull());
    await click(buttonIn(dialogWith(REPLACE_QUESTION), "Cancel"));

    await click(byId("admin-close"));
    await openAdmin();
    expect(importLine()[0]).toBe(`Import of ${IMPORT_NAME} canceled. The library wasn't changed.`);
  });
});

describe("admin duplicate review", () => {
  const DEFAULT_KEY = "rr_device.admin.duplicateDefault";
  const MB = 1024 * 1024;

  /** A file of a duplicate group, as the scan sends it. */
  function dupFile(overrides: Record<string, unknown>) {
    return { itemId: "x", fullPath: "/media/x.mp4", sourceId: "s1", isFavorite: false, isBlacklisted: false, playCount: 0, tagIds: [], ...overrides };
  }

  /** The tag catalog, which names the files' tags, each tag's id unlike its name. */
  const CATALOG = {
    categories: [{ id: "people", name: "People", sortOrder: 0 }],
    tags: [
      { id: "t-beach", name: "Beach", categoryId: "" },
      { id: "t-alice", name: "Alice", categoryId: "people" }
    ],
    tagCounts: [],
    itemCount: 0
  };

  const GROUPS = [
    {
      fingerprint: "f1",
      items: [
        dupFile({ itemId: "a1", fullPath: "/media/videos/2019/Beach Sunset 2019.mp4", playCount: 12, isFavorite: true, tagIds: ["t-beach", "t-gone", "t-alice"], rating: 4, fileSizeBytes: 812 * MB, dateCreatedUtc: "2019-07-01T10:00:00Z" }),
        dupFile({ itemId: "a2", fullPath: "/media/phone/2019/Beach Sunset 2019 (2).mp4", sourceId: "s2", playCount: 20, fileSizeBytes: 806 * MB, dateCreatedUtc: "2019-07-02T10:00:00Z" })
      ]
    },
    {
      fingerprint: "f2",
      items: [
        dupFile({ itemId: "b1", fullPath: "/media/videos/Harbor Walk.mp4", playCount: 5, dateCreatedUtc: "2021-05-01T10:00:00Z" }),
        dupFile({ itemId: "b2", fullPath: "/media/phone/Harbor Walk (2).mp4", sourceId: "s2", playCount: 3, isBlacklisted: true, dateCreatedUtc: "2021-06-01T10:00:00Z" }),
        dupFile({ itemId: "b3", fullPath: "/media/phone/Harbor Walk (3).mp4", sourceId: "s2", playCount: 1 })
      ]
    }
  ];

  function serveDuplicates(server: FakeServer, routes: Record<string, Reply> = {}): FakeServer {
    return serveAdmin(server, {
      "POST /api/duplicates/scan": () => json({ groups: GROUPS, excludedPending: 0, excludedFailed: 0, excludedStale: 0 }),
      "POST /api/tag-editor/model": () => json(CATALOG),
      "POST /api/duplicates/apply": (call) => {
        const files = (call.body.selections as Array<{ itemIds: string[] }>).reduce((sum, selection) => sum + selection.itemIds.length - 1, 0);
        return json({ deletedOnDisk: files, removedFromLibrary: files, failures: [] });
      },
      ...routes
    });
  }

  function review(): HTMLElement | null {
    return document.getElementById("admin-review");
  }

  function fileCard(itemId: string): HTMLElement {
    return document.querySelector<HTMLElement>(`#admin-review .review-file[data-item-id="${itemId}"]`)!;
  }

  /** A file card's lines, from its name to Keep this one. */
  function cardLines(itemId: string): string[] {
    return [...fileCard(itemId).querySelectorAll(".review-meta > *")].map((line) => line.textContent?.trim() ?? "");
  }

  function keepOf(itemId: string): HTMLInputElement {
    return within(fileCard(itemId)).getByRole("radio", { name: "Keep this one" }) as HTMLInputElement;
  }

  function outline(itemId: string): string {
    const card = fileCard(itemId);
    return card.classList.contains("is-kept") ? "kept" : card.classList.contains("is-deleted") ? "deleted" : "none";
  }

  async function scan(): Promise<void> {
    await click(byId("admin-dup-scan"));
    await settle();
  }

  it("scans the whole library, all enabled sources, or one source, sending that scope", async () => {
    const server = await mountAdmin(serveDuplicates(new FakeServer()));
    await openAdmin();

    const scope = byId<HTMLSelectElement>("admin-dup-scope");
    expect([...scope.options].map((option) => option.textContent)).toEqual(["The whole library", "All enabled sources", "Videos", "Phone backup", "Archive"]);
    for (const label of ["The whole library", "All enabled sources", "Phone backup"]) {
      fireEvent.change(scope, { target: { value: [...scope.options].find((option) => option.textContent === label)!.value } });
      await scan();
      await click(byId("admin-review-back"));
    }
    expect(server.requests("POST", "/api/duplicates/scan").map((call) => call.body)).toEqual([
      { scope: "AllSources" },
      { scope: "AllEnabledSources" },
      { scope: "CurrentSource", sourceId: "s2" }
    ]);
  });

  it("opens review within admin on the groups found, with each file's details and rating, and goes back on its arrow, Cancel, or Android's back gesture", async () => {
    await mountAdmin(serveDuplicates(new FakeServer()));
    await openAdmin();
    expect(byId("admin-dup-line").textContent).toBe("No scan yet.");

    await scan();
    expect(adminView()!.contains(review())).toBe(true);
    expect([byId("admin-dup-line").textContent, byId("admin-dup-line").title]).toEqual(["Found 2 groups with 5 files.", "Found 2 groups with 5 files."]);
    expect(within(review()!).getByRole("heading", { name: "Duplicate review" })).toBeTruthy();
    expect(byId("admin-review-count").textContent).toBe("2 groups");
    expect([...review()!.querySelectorAll(".review-group h4")].map((heading) => heading.textContent)).toEqual(["Group 1 of 2Keep All", "Group 2 of 2Keep All"]);
    expect(cardLines("a1")).toEqual(["Beach Sunset 2019.mp4", "/media/videos/2019 · 812 MB", "4 stars", "12 plays · Favorite", "Tags: Alice, Beach", "Keep this one"]);
    expect(cardLines("b2")).toEqual(["Harbor Walk (2).mp4", "/media/phone", "Not rated", "3 plays · Blacklisted", "No tags", "Keep this one"]);
    // The admin bar and its tabs give way to review's own.
    expect(document.querySelector<HTMLElement>("#admin > .admin-bar")!.hidden).toBe(true);

    expect(within(review()!).getByRole("button", { name: "Back to Admin" }).title).toBe("Back to Admin");
    await click(byId("admin-review-back"));
    expect(review()).toBeNull();
    await scan();
    await click(byId("admin-review-cancel"));
    expect(review()).toBeNull();
    await scan();
    await backGesture(adminView()!);
    await flush();
    expect([review(), adminView() !== null]).toEqual([null, true]);
  });

  it("starts each group at Keep All, or at Select Best when chosen there, which this device keeps across a page load", async () => {
    await mountAdmin(serveDuplicates(new FakeServer()));
    await openAdmin();
    expect(byId<HTMLInputElement>("admin-dup-keep-all").checked).toBe(true);

    await scan();
    expect(["a1", "a2", "b1", "b2", "b3"].map(outline)).toEqual(["none", "none", "none", "none", "none"]);
    expect(byId("admin-review-summary").textContent).toBe("Keep All everywhere: nothing will be deleted.");
    const apply = byId<HTMLButtonElement>("admin-review-apply");
    expect([apply.disabled, apply.textContent]).toEqual([true, "Delete Files"]);
    await click(byId("admin-review-back"));

    await click(byId("admin-dup-best"));
    expect(localStorage.getItem(DEFAULT_KEY)).toBe(JSON.stringify("best"));
    const kept = Object.entries(localStorage);
    resetPage();
    for (const [key, value] of kept) localStorage.setItem(key, value);
    await mountAdmin(serveDuplicates(new FakeServer()));
    await openAdmin();
    expect(byId<HTMLInputElement>("admin-dup-best").checked).toBe(true);

    await scan();
    // The rated file over a newer unrated one with more plays, and the older unrated file with the most plays over a
    // newer one with fewer.
    expect(["a1", "a2", "b1", "b2", "b3"].map(outline)).toEqual(["kept", "deleted", "kept", "deleted", "deleted"]);
    expect(byId("admin-review-summary").textContent).toBe("3 files to delete from 2 groups; Keep All groups are left as they are.");
    expect(byId("admin-review-apply").textContent).toBe("Delete 3 Files");
  });

  it("deletes only the files not kept, after a confirmation naming the groups and files, leaving a Keep All group as it is", async () => {
    const server = await mountAdmin(serveDuplicates(new FakeServer()));
    await openAdmin();
    await scan();

    await click(keepOf("a2"));
    expect([outline("a1"), outline("a2"), outline("b1")]).toEqual(["deleted", "kept", "none"]);
    expect(byId("admin-review-summary").textContent).toBe("1 file to delete from 1 group; Keep All groups are left as they are.");
    const question = "This permanently deletes the duplicate files you didn't keep from disk.\n\nGroups to process: 1\nFiles to delete: 1";

    await click(byId("admin-review-apply"));
    await click(buttonIn(dialogWith(question), "Cancel"));
    expect(server.requests("POST", "/api/duplicates/apply")).toEqual([]);
    expect(review()).not.toBeNull();

    await click(byId("admin-review-apply"));
    const confirm = dialogWith(question);
    expect(buttonIn(confirm, "Delete 1 File").classList.contains("btn-danger")).toBe(true);
    expect(confirm.querySelector("input")).toBeNull();
    await click(buttonIn(confirm, "Delete 1 File"));
    expect(server.requests("POST", "/api/duplicates/apply").map((call) => call.body)).toEqual([{ selections: [{ keepItemId: "a2", itemIds: ["a1", "a2"] }] }]);
    await waitFor(() => expect(review()).toBeNull());
    expect(byId("admin-dup-line").textContent).toBe("Deleted 1 file.");
    expect(popupsShown()).toContain("Deleted 1 duplicate file.");
  });

  it("says which files weren't deleted, by name, with the server's reasons", async () => {
    const failure = { itemId: "a1", fullPath: "/media/videos/2019/Beach Sunset 2019.mp4", reason: "The file couldn't be deleted." };
    await mountAdmin(serveDuplicates(new FakeServer(), { "POST /api/duplicates/apply": () => json({ deletedOnDisk: 0, removedFromLibrary: 0, failures: [failure] }) }));
    await openAdmin();
    await scan();
    await click(keepOf("a2"));
    await click(byId("admin-review-apply"));
    await click(buttonIn(dialogWith("This permanently deletes the duplicate files you didn't keep from disk.\n\nGroups to process: 1\nFiles to delete: 1"), "Delete 1 File"));

    await waitFor(() => expect(openNotices()).toEqual(["1 file wasn't deleted.\n\nBeach Sunset 2019.mp4: The file couldn't be deleted."]));
    expect(byId("admin-dup-line").textContent).toBe("Deleted 0 files.");
  });

  it("offers Keep this one and Copy path in a file card's menu, and Show in File Manager while the server lists it for this browser", async () => {
    const copied = stubClipboard();
    const server = serveDuplicates(new FakeServer());
    await mountAdmin(server);
    await openAdmin();
    await scan();

    rightClick(fileCard("a2"));
    await flush();
    expect(menuLabels(contextMenuShown()!)).toEqual(new Set(["Keep this one", "Copy path"]));
    await click(menuItemIn(contextMenuShown()!, "Keep this one"));
    expect(outline("a2")).toBe("kept");
    rightClick(fileCard("a1"));
    await flush();
    await click(menuItemIn(contextMenuShown()!, "Copy path"));
    expect(copied).toHaveBeenCalledWith("/media/videos/2019/Beach Sunset 2019.mp4");

    resetPage();
    const local = serveDuplicates(new FakeServer());
    local.on("GET", "/api/version", () => json({ ...VERSION_ANSWER, capabilities: ["api.showInFileManager"] }));
    local.on("POST", "/api/show-in-file-manager/a1", () => status(204));
    await mountAdmin(local);
    await openAdmin();
    await scan();
    rightClick(fileCard("a1"));
    await flush();
    expect(menuLabels(contextMenuShown()!)).toEqual(new Set(["Keep this one", "Copy path", "Show in File Manager"]));
    await click(menuItemIn(contextMenuShown()!, "Show in File Manager"));
    expect(local.requests("POST", "/api/show-in-file-manager/a1")).toHaveLength(1);
    await waitFor(() => expect(popupsShown()).toContain("Opened in the file manager. | Beach Sunset 2019.mp4"));
  });

  it("keeps a card's unsaved edit through a scan's review and back, since admin's cards stay rendered under it", async () => {
    await mountAdmin(serveDuplicates(new FakeServer()));
    await openAdmin();

    await type(byId("admin-refresh-interval"), "30");
    await scan();
    expect(review()).not.toBeNull();
    await click(byId("admin-review-back"));
    expect(byId<HTMLInputElement>("admin-refresh-interval").value).toBe("30");
  });

  it("reads the library's totals again when files are removed, here or on another device, so the counts drop the deleted files", async () => {
    let videos = 1000;
    const server = serveDuplicates(new FakeServer(), {
      "GET /api/library/stats": () => json({ ...LIBRARY, sources: LIBRARY.sources.map((source) => (source.sourceId === "s1" ? { ...source, totalMedia: videos, totalVideos: videos } : source)) })
    });
    const page = mountPage({ server });
    await pageReady(server);
    await openAdmin();
    const videosLine = () => [...byId("admin-source-list").querySelectorAll(".list-row-detail")].map((line) => line.textContent ?? "").find((text) => text.includes("media:"));
    expect(videosLine()).toContain("1,000 media");

    await scan();
    await click(keepOf("a2"));
    await click(byId("admin-review-apply"));
    await click(buttonIn(dialogWith("This permanently deletes the duplicate files you didn't keep from disk.\n\nGroups to process: 1\nFiles to delete: 1"), "Delete 1 File"));
    videos = 999;
    emitEvent(page, "itemsRemoved", { itemIds: ["a1"] });
    await waitFor(() => expect(videosLine()).toContain("999 media"));

    // Past 1,000 items the server sends a resync in its place.
    videos = 900;
    emitEvent(page, "resyncRequired", { reason: "itemsRemoved" });
    await waitFor(() => expect(videosLine()).toContain("900 media"));
  });

  it("drops a scan's answer that comes after admin closed, so the next open shows no review", async () => {
    let answer: (response: Response) => void = () => {};
    await mountAdmin(serveDuplicates(new FakeServer(), { "POST /api/duplicates/scan": () => new Promise<Response>((resolve) => (answer = resolve)) }));
    await openAdmin();

    await click(byId("admin-dup-scan"));
    await click(byId("admin-close"));
    answer(json({ groups: GROUPS, excludedPending: 0, excludedFailed: 0, excludedStale: 0 }));
    await settle();
    await openAdmin();
    expect(review()).toBeNull();
    expect(byId("admin-dup-line").textContent).toBe("No scan yet.");
  });

  it("says the server runs without a library on Scan", async () => {
    const server = serveDuplicates(new FakeServer(), { "GET /control/status": () => json(controlStatus({ libraryState: "missing", libraryMessage: "No catalog." })) });
    await mountAdmin(server);
    await openAdmin();
    expect([byId<HTMLButtonElement>("admin-dup-scan").disabled, byId("admin-dup-scan").title]).toEqual([true, "Running without a library."]);
  });
});

describe("admin settings", () => {
  it("saves web access", async () => {
    const server = await mountAdmin();
    await openAdmin();

    await type(byId("admin-web-port"), "45200");
    await click(byId("admin-web-auth-token"));
    await click(byId("admin-web-save"));
    expect(server.requests("POST", "/api/web-runtime/settings").map((call) => call.body)).toEqual([
      { port: 45200, bindOnLan: true, mdnsEnabled: true, lanHostname: "reel", authMode: "TokenRequired", sharedToken: "b7e1-29fa" }
    ]);
    await waitFor(() => expect(popupsShown()).toContain("Web access settings saved. Port, LAN listening, authentication, and token changes apply at the server's next start."));
    // The acknowledgment pops up; nothing else in the admin view, which has no status line, says it.
    const outsidePopups = [...adminView()!.children].filter((child) => child.id !== "toasts");
    expect(outsidePopups.some((child) => child.textContent?.includes("Web access settings saved"))).toBe(false);
  });

  it("keeps one card's unsaved edits while the other card saves", async () => {
    const server = await mountAdmin();
    await openAdmin();

    await type(byId("admin-control-token"), "typed-not-saved");
    await click(byId("admin-control-dev"));
    await click(byId("admin-web-save"));
    await waitFor(() => expect(server.requests("POST", "/api/web-runtime/settings")).toHaveLength(1));
    expect(byId<HTMLInputElement>("admin-control-token").value).toBe("typed-not-saved");
    expect(byId<HTMLInputElement>("admin-control-dev").checked).toBe(true);

    await type(byId("admin-web-port"), "45200");
    await click(byId("admin-web-auth-token"));
    await type(byId("admin-control-token"), "5c2f-81aa-9e04");
    await click(byId("admin-control-save"));
    await waitFor(() => expect(server.requests("POST", "/control/settings")).toHaveLength(1));
    expect(byId<HTMLInputElement>("admin-web-port").value).toBe("45200");
    expect(byId<HTMLInputElement>("admin-web-auth-token").checked).toBe(true);
  });

  it("flags a port the server would not accept as it is typed, and holds Save until it is corrected", async () => {
    const server = await mountAdmin();
    await openAdmin();

    const port = byId<HTMLInputElement>("admin-web-port");
    await type(port, "80");
    expect(port.closest(".vfield")?.querySelector(".vfield-icon")).not.toBeNull();
    const save = byId<HTMLButtonElement>("admin-web-save");
    expect(save.classList.contains("shows-problem")).toBe(true);
    expect(save.title).toBe("Correct the port first.");
    await click(save);
    expect(server.requests("POST", "/api/web-runtime/settings")).toEqual([]);
    expect(document.activeElement).toBe(port);

    await type(port, "8080");
    expect(save.classList.contains("shows-problem")).toBe(false);
    await click(save);
    expect(server.requests("POST", "/api/web-runtime/settings").map((call) => call.body.port)).toEqual([8080]);
  });

  it("disables Save while the shared token is empty with authentication on", async () => {
    const server = await mountAdmin();
    await openAdmin();

    await click(byId("admin-web-auth-token"));
    await type(byId("admin-web-token"), "");
    expect(byId<HTMLButtonElement>("admin-web-save").disabled).toBe(true);
    await click(byId("admin-web-auth-off"));
    expect(byId<HTMLButtonElement>("admin-web-save").disabled).toBe(false);
    expect(server.requests("POST", "/api/web-runtime/settings")).toEqual([]);
  });

  // The route keeps a field sent as null, so an emptied token goes as a blank value, which clears it.
  it("sends an emptied shared token as a blank value", async () => {
    const server = await mountAdmin();
    await openAdmin();

    await click(byId("admin-web-auth-token"));
    await type(byId("admin-web-token"), "");
    await click(byId("admin-web-auth-off"));
    await click(byId("admin-web-save"));
    expect(server.requests("POST", "/api/web-runtime/settings").map((call) => call.body.sharedToken)).toEqual([""]);
  });

  it("shows the control token hidden, with Show and Copy", async () => {
    const writeText = stubClipboard();
    await mountAdmin();
    await openAdmin();

    expect(byId<HTMLInputElement>("admin-control-token").type).toBe("password");
    expect(byId<HTMLInputElement>("admin-control-token").value).toBe("5c2f-81aa-9e04");
    await click(byId("admin-control-show"));
    expect(byId<HTMLInputElement>("admin-control-token").type).toBe("text");
    expect(byId("admin-control-show").title).toBe("Hide");
    await click(byId("admin-control-show"));
    expect(byId<HTMLInputElement>("admin-control-token").type).toBe("password");

    await click(byId("admin-control-copy"));
    await waitFor(() => expect(popupsShown()).toContain("Control token copied."));
    expect(writeText).toHaveBeenCalledWith("5c2f-81aa-9e04");
  });

  it("saves the control token unchanged without asking, and asks first, with Cancel focused and a red Change Token, before changing it", async () => {
    const server = await mountAdmin();
    await openAdmin();

    await click(byId("admin-control-save"));
    expect(findDialog("Change the control token? Other machines will be signed out and need the new token to open Admin.")).toBeNull();
    expect(server.requests("POST", "/control/settings").map((call) => call.body)).toEqual([{ adminAuthMode: "TokenRequired", adminSharedToken: "5c2f-81aa-9e04", devChannelEnabled: false }]);
    await waitFor(() => expect(popupsShown()).toContain("Control settings saved."));

    await type(byId("admin-control-token"), "new-token-1");
    await click(byId("admin-control-save"));
    const confirm = dialogWith("Change the control token? Other machines will be signed out and need the new token to open Admin.");
    const change = buttonIn(confirm, "Change Token");
    expect(change.classList.contains("btn-danger")).toBe(true);
    expect(document.activeElement).toBe(buttonIn(confirm, "Cancel"));
    await click(buttonIn(confirm, "Cancel"));
    expect(server.requests("POST", "/control/settings")).toHaveLength(1);

    await click(byId("admin-control-save"));
    await click(buttonIn(dialogWith("Change the control token? Other machines will be signed out and need the new token to open Admin."), "Change Token"));
    await waitFor(() => expect(server.requests("POST", "/control/settings")).toHaveLength(2));
    expect(server.requests("POST", "/control/settings")[1]!.body.adminSharedToken).toBe("new-token-1");
  });

  it("sends Launch Server on Startup only when it changed, and disables it where the server can't start with the system", async () => {
    const server = await mountAdmin();
    await openAdmin();

    await click(byId("admin-control-save"));
    await waitFor(() => expect(server.requests("POST", "/control/settings")).toHaveLength(1));
    expect(server.requests("POST", "/control/startup")).toEqual([]);
    await click(byId("admin-control-startup"));
    await click(byId("admin-control-save"));
    await waitFor(() => expect(server.requests("POST", "/control/startup").map((call) => call.body)).toEqual([{ launchServerOnStartup: false }]));

    resetPage();
    const unsupported = serveAdmin(new FakeServer(), {
      "GET /control/startup": () => json({ supported: false, launchServerOnStartup: false, message: "Launch Server on Startup needs the installed app." })
    });
    await mountAdmin(unsupported);
    await openAdmin();
    const startup = byId<HTMLInputElement>("admin-control-startup");
    expect([startup.disabled, startup.closest("label")?.title]).toEqual([true, "Launch Server on Startup needs the installed app."]);
  });
});

describe("admin TMDB", () => {
  const SAVE = "admin-tmdb-save";
  const CLEAR = "admin-tmdb-clear";
  const REFUSED = "TMDB refused that token. Use the API Read Access Token from the API page of your TMDB account's settings.";

  /** The TMDB route as the server answers it: whether a token is set, which each save or clear changes. */
  function serveTmdb(saveAnswer: (token: string | null) => Response | null = () => null): FakeServer {
    let tokenSet = false;
    return serveAdmin(new FakeServer(), {
      "GET /control/tmdb-settings": () => json({ tokenSet }),
      "POST /control/tmdb-settings": (call) => {
        const token: string | null = call.body.token;
        const answered = saveAnswer(token);
        if (answered) return answered;
        tokenSet = token !== null && token.trim() !== "";
        return json({ tokenSet, checked: tokenSet });
      }
    });
  }

  function stateLine(): string {
    return byId("admin-tmdb-state").textContent ?? "";
  }

  it("shows whether a token is set, never the token, with Save held until one is typed and Clear while none is set", async () => {
    await mountAdmin(serveTmdb());
    await openAdmin();

    expect(byId<HTMLInputElement>("admin-tmdb-token").type).toBe("password");
    expect(byId<HTMLInputElement>("admin-tmdb-token").value).toBe("");
    expect(stateLine()).toBe("No token is set, so movies aren't fetched from TMDB.");
    expect([byId<HTMLButtonElement>(SAVE).disabled, byId(SAVE).title]).toEqual([true, "Type a token first."]);
    expect([byId<HTMLButtonElement>(CLEAR).disabled, byId(CLEAR).title]).toEqual([true, "No token is set."]);

    await type(byId("admin-tmdb-token"), "   ");
    expect(byId<HTMLButtonElement>(SAVE).disabled).toBe(true);
    await type(byId("admin-tmdb-token"), "read-token");
    expect([byId<HTMLButtonElement>(SAVE).disabled, byId(SAVE).title]).toEqual([false, "Save the token"]);
  });

  it("saves a typed token, trimmed, from Save or Enter, then shows it's set and empties the field", async () => {
    const server = await mountAdmin(serveTmdb());
    await openAdmin();

    await type(byId("admin-tmdb-token"), "  read-token  ");
    await click(byId(SAVE));

    await waitFor(() => expect(popupsShown()).toContain("TMDB token saved."));
    expect(server.requests("POST", "/control/tmdb-settings").map((call) => call.body)).toEqual([{ token: "read-token" }]);
    expect(stateLine()).toBe("A token is set. It's never shown again.");
    expect(byId<HTMLInputElement>("admin-tmdb-token").value).toBe("");
    expect([byId<HTMLButtonElement>(CLEAR).disabled, byId(CLEAR).title]).toEqual([false, "Clear the token"]);

    await type(byId("admin-tmdb-token"), "other-token");
    fireEvent.keyDown(byId("admin-tmdb-token"), { key: "Enter" });
    await waitFor(() => expect(server.requests("POST", "/control/tmdb-settings")).toHaveLength(2));
    expect(server.requests("POST", "/control/tmdb-settings")[1]!.body).toEqual({ token: "other-token" });
  });

  it("shows a row of dots in the empty field while a token is set, as the shared token field does, and none while none is", async () => {
    await mountAdmin(serveTmdb());
    await openAdmin();
    const field = () => byId<HTMLInputElement>("admin-tmdb-token");
    expect(field().placeholder).toBe("");

    await type(field(), "read-token");
    await click(byId(SAVE));
    await waitFor(() => expect(stateLine()).toBe("A token is set. It's never shown again."));
    expect([field().value, field().placeholder, byId<HTMLButtonElement>(SAVE).disabled]).toEqual(["", TMDB_SAVED_TOKEN_PLACEHOLDER, true]);

    await type(field(), "other-token");
    expect([field().value, byId<HTMLButtonElement>(SAVE).disabled]).toEqual(["other-token", false]);
    await type(field(), "");
    await click(byId(CLEAR));
    await click(buttonIn(dialogWith("Clear the TMDB token? Movies won't be fetched from TMDB until a token is saved again."), "Clear Token"));
    await waitFor(() => expect(stateLine()).toBe("No token is set, so movies aren't fetched from TMDB."));
    expect(field().placeholder).toBe("");
  });

  it("says a token TMDB couldn't check was saved unchecked", async () => {
    await mountAdmin(serveTmdb((token) => json({ tokenSet: token !== null, checked: false })));
    await openAdmin();

    await type(byId("admin-tmdb-token"), "read-token");
    await click(byId(SAVE));

    await waitFor(() => expect(popupsShown()).toContain("TMDB token saved. TMDB couldn't be reached to check it, so the next fetch will tell."));
    expect(stateLine()).toBe("A token is set. It's never shown again.");
  });

  it("shows a token TMDB refuses in the notice, with the server's reason, and keeps what was typed", async () => {
    await mountAdmin(serveTmdb(() => json({ error: REFUSED }, 400)));
    await openAdmin();

    await type(byId("admin-tmdb-token"), "wrong-token");
    await click(byId(SAVE));

    await waitFor(() => expect(openNotices()).toContain(`Saving the TMDB token failed: ${REFUSED}`));
    expect(stateLine()).toBe("No token is set, so movies aren't fetched from TMDB.");
    expect(byId<HTMLInputElement>("admin-tmdb-token").value).toBe("wrong-token");
  });

  it("asks before clearing the token, sends nothing on Cancel, and clears it on Clear Token", async () => {
    const server = await mountAdmin(serveTmdb());
    await openAdmin();
    await type(byId("admin-tmdb-token"), "read-token");
    await click(byId(SAVE));
    await waitFor(() => expect(stateLine()).toBe("A token is set. It's never shown again."));

    const question = "Clear the TMDB token? Movies won't be fetched from TMDB until a token is saved again.";
    await click(byId(CLEAR));
    expect(buttonIn(dialogWith(question), "Clear Token").classList.contains("btn-danger")).toBe(true);
    await click(buttonIn(dialogWith(question), "Cancel"));
    expect(server.requests("POST", "/control/tmdb-settings")).toHaveLength(1);

    await click(byId(CLEAR));
    await click(buttonIn(dialogWith(question), "Clear Token"));
    await waitFor(() => expect(popupsShown()).toContain("TMDB token cleared."));
    expect(server.requests("POST", "/control/tmdb-settings")[1]!.body).toEqual({ token: null });
    expect(stateLine()).toBe("No token is set, so movies aren't fetched from TMDB.");
  });

  it("credits TMDB with its logo, linking to TMDB, and its notice", async () => {
    await mountAdmin(serveTmdb());
    await openAdmin();

    const card = byId("admin-card-tmdb");
    expect(within(card).getByText("This product uses the TMDB API but is not endorsed or certified by TMDB.")).not.toBeNull();
    const logo = within(card).getByRole("img", { name: "TMDB" }) as HTMLImageElement;
    expect(logo.getAttribute("src")).toBe("/assets/tmdb-logo.svg");
    const link = logo.closest("a")!;
    expect([link.getAttribute("href"), link.getAttribute("target"), link.getAttribute("rel")]).toEqual(["https://www.themoviedb.org/", "_blank", "noopener noreferrer"]);
  });
});

describe("admin activity", () => {
  it.each([
    [false, "\\d\\d:\\d\\d"],
    [true, "\\d\\d:\\d\\d:\\d\\d"]
  ])("shows connected clients with their operating system, type, address, and connection time, and the counts, without session ids, with Show seconds %s", async (showSeconds, clock) => {
    keepSetting("appearance.showSeconds", showSeconds);
    const writeText = stubClipboard();
    await mountAdmin();
    await openAdmin();

    await click(screen.getByRole("tab", { name: "Activity" }));
    expect(screen.getByRole("tab", { name: "Activity" }).getAttribute("aria-selected")).toBe("true");
    // A time from another day has its date first, as the model's tests show.
    const connected = (device: string) => new RegExp(`^${device} · connected (\\d\\d-\\d\\d )?${clock}$`);
    const rows = [...byId("admin-client-list").querySelectorAll(".list-row")].map((row) => [row.querySelector(".list-row-name")?.textContent, row.querySelector(".list-row-detail")?.textContent]);
    expect(rows).toEqual([
      ["web-3f9c2e81 · Windows", expect.stringMatching(connected("web · 192\\.168\\.1\\.20"))],
      ["web-a71d09c4 · iOS", expect.stringMatching(connected("mobile-web · 192\\.168\\.1\\.31"))]
    ]);
    expect(byId("admin-card-clients").textContent).not.toContain("session-secret");
    expect([...byId("admin-client-counts").querySelectorAll(".chip")].map((chip) => chip.textContent)).toEqual(["API sessions: 3", "Control sessions: 1", "Event streams: 2"]);
    expect(byId("admin-events-in").textContent).toMatch(/GET \/api\/library\/stats$/);
    expect(byId("admin-events-out").textContent).toMatch(/ itemStateChanged$/);

    await click(byId("admin-clients-copy"));
    await waitFor(() => expect(popupsShown()).toContain(CLIENT_LIST_COPY.copied));
    expect((writeText.mock.calls[0]![0] as string).split("\n")[0]).toMatch(new RegExp(`^web-3f9c2e81 · Windows — web · 192\\.168\\.1\\.20 · connected (\\d\\d-\\d\\d )?${clock}$`));
    expect(writeText.mock.calls[0]![0]).not.toContain("session-secret");
  });
});

describe("admin Playback sessions", () => {
  const rowsShown = () =>
    [...byId("admin-playback-list").querySelectorAll(".list-row")].map((row) => [row.querySelector(".list-row-name")?.textContent, row.querySelector(".list-row-detail")?.textContent]);
  const countsShown = () => [...byId("admin-playback-counts").querySelectorAll(".chip")].map((chip) => chip.textContent);
  /** The start of a row's detail: its mode with why, its conversion, and its device, before when it was used. */
  const detailStart = (mode: keyof typeof MODE_TEXT, reason: keyof typeof REASON_TEXT, conversion: keyof typeof CONVERSION_TEXT, device: string) =>
    `${MODE_TEXT[mode]} (${REASON_TEXT[reason]}) · ${CONVERSION_TEXT[conversion]} · ${device} · used `;

  it("shows each session by its item's name, with its mode, conversion, and device, and the encode counts, without session ids, and copies them", async () => {
    const writeText = stubClipboard();
    await mountAdmin();
    await openAdmin();

    await click(screen.getByRole("tab", { name: "Activity" }));

    await waitFor(() => expect(rowsShown()).toHaveLength(2));
    const rows = rowsShown();
    expect(rows.map(([name]) => name)).toEqual(["Holiday at the Lake", "Beach"]);
    expect(rows[0]![1]).toContain(detailStart("transcode", "videoCodecNotPlayable", "running", "web-3f9c2e81 · Windows"));
    expect(rows[1]![1]).toContain(detailStart("transcode", "containerNotPlayable", "waiting", "web-77aa"));
    expect(countsShown()).toEqual(playbackCounts(PLAYBACK_DIAGNOSTICS as never).map(([label, count]) => `${label}: ${count}`));
    expect(byId("admin-card-playback-sessions").textContent).not.toContain("session-secret");

    await click(byId("admin-playback-copy"));
    await waitFor(() => expect(popupsShown()).toContain(PLAYBACK_SESSION_LIST_COPY.copied));
    expect((writeText.mock.calls[0]![0] as string).split("\n")[0]).toBe(`${rows[0]![0]} — ${rows[0]![1]}`);
    expect(writeText.mock.calls[0]![0]).not.toContain("session-secret");
  });

  it("reads the sessions while the Activity tab shows, and stops when the Admin tab shows or admin closes", async () => {
    const server = await mountAdmin();
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    await openAdmin();
    const reads = () => server.requests("GET", "/control/playback/diagnostics").length;
    await vi.advanceTimersByTimeAsync(STATUS_POLL_MS * 2);
    expect(reads()).toBe(0);

    await click(screen.getByRole("tab", { name: "Activity" }));
    await waitFor(() => expect(reads()).toBe(1));
    await vi.advanceTimersByTimeAsync(STATUS_POLL_MS);
    await flush();
    expect(reads()).toBe(2);

    await click(screen.getByRole("tab", { name: "Admin" }));
    await vi.advanceTimersByTimeAsync(STATUS_POLL_MS * 2);
    await flush();
    expect(reads()).toBe(2);

    await click(screen.getByRole("tab", { name: "Activity" }));
    await waitFor(() => expect(reads()).toBe(3));
    await click(byId("admin-close"));
    await vi.advanceTimersByTimeAsync(STATUS_POLL_MS * 2);
    await flush();
    expect(reads()).toBe(3);
  });

  it("asks for nothing while a read is still out, so a late answer can't replace a newer one", async () => {
    let release: (() => void) | null = null;
    const stalled = { ...PLAYBACK_DIAGNOSTICS, sessions: PLAYBACK_DIAGNOSTICS.sessions.slice(1) };
    let calls = 0;
    const server = await mountAdmin(
      serveAdmin(new FakeServer(), {
        "GET /control/playback/diagnostics": () => {
          calls++;
          if (calls > 1) return json(PLAYBACK_DIAGNOSTICS);
          return new Promise<Response>((resolve) => {
            release = () => resolve(json(stalled));
          });
        }
      })
    );
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    await openAdmin();
    const reads = () => server.requests("GET", "/control/playback/diagnostics").length;

    await click(screen.getByRole("tab", { name: "Activity" }));
    await waitFor(() => expect(reads()).toBe(1));
    await vi.advanceTimersByTimeAsync(STATUS_POLL_MS * 3);
    await flush();
    expect(reads()).toBe(1);

    release!();
    await waitFor(() => expect(rowsShown()).toHaveLength(1));
    await vi.advanceTimersByTimeAsync(STATUS_POLL_MS);
    await waitFor(() => expect(rowsShown()).toHaveLength(2));
    expect(reads()).toBe(2);
  });

  it("reads the sessions without a library too, as soon as the card shows", async () => {
    const server = await mountAdmin(serveAdmin(new FakeServer(), { "GET /control/status": () => json(controlStatus({ libraryState: "newer", libraryMessage: "Newer catalog." })) }));
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    await openAdmin();

    await click(screen.getByRole("tab", { name: "Activity" }));

    await waitFor(() => expect(rowsShown()).toHaveLength(2));
    expect(server.requests("GET", "/control/playback/diagnostics")).toHaveLength(1);
  });
});

describe("admin Log Viewer", () => {
  const NOW = Date.now();
  const DAY_MS = 24 * 60 * 60 * 1000;
  const TRACE = "4bf92f3577b34da6a3ce929d0e0e4736";

  /** An entry as the server writes it, `secondsAgo` before the test began. */
  function entry(secondsAgo: number, msg: string, patch: Partial<LogEntry> = {}): LogEntry {
    const at = new Date(NOW - secondsAgo * 1000).toISOString();
    return { ts: `${at.slice(0, 23)}0000Z`, lvl: "info", cat: "general", svc: "server", comp: "server", op: "Log", msg, ingestReqId: `id ${msg}`, ...patch };
  }

  /** Entries, or their lines as the log holds them, oldest first. */
  type Log = () => ReadonlyArray<LogEntry | string>;

  /** Answers the log route from `log()`, as `logReply` does. */
  function serveLog(server: FakeServer, log: Log): FakeServer {
    return server.on("GET", "/control/log-viewer", logReply(log));
  }

  /**
   * The log route's answer from `log()`, as the server gives it: the lines of the entries that match its filters, newest
   * first, from before `before` back to `after` or the window's start, a page at a time, a full page with a cursor. A
   * position here is how many entries the log held there.
   */
  function logReply(log: Log): Reply {
    return (call) => {
      const query = new URL(call.url).searchParams;
      const lines = log().map((one) => (typeof one === "string" ? one : JSON.stringify(one)));
      const all = lines.map((line) => JSON.parse(line) as LogEntry);
      const wanted = (key: string, value: string) => query.getAll(key).length === 0 || query.getAll(key).includes(value);
      const comp = query.get("comp")?.toLowerCase();
      const text = query.get("text")?.toLowerCase();
      const from = query.get("from");
      const matches = (one: LogEntry) =>
        wanted("lvl", one.lvl) &&
        wanted("cat", one.cat) &&
        wanted("svc", one.svc) &&
        (comp === undefined || one.comp.toLowerCase() === comp) &&
        (text === undefined || JSON.stringify(one).toLowerCase().includes(text));
      const limit = Number(query.get("limit") ?? 200);
      const entries: string[] = [];
      let older: string | null = null;
      for (let at = Number(query.get("before") ?? all.length) - 1; at >= Number(query.get("after") ?? 0); at--) {
        const one = all[at]!;
        if (from !== null && Date.parse(`${one.ts.slice(0, 23)}Z`) < Date.parse(from)) break;
        if (!matches(one)) continue;
        entries.push(lines[at]!);
        if (entries.length === limit) {
          older = String(at);
          break;
        }
      }
      return json({ entries, older, newest: String(all.length) });
    };
  }

  /** Answers the log route from `log()`, holding back each first-page read while `held.gate` is set, until that gate opens. */
  function serveLogHeld(server: FakeServer, log: Log): { gate: Promise<void> | null } {
    const held: { gate: Promise<void> | null } = { gate: null };
    const reply = logReply(log);
    server.on("GET", "/control/log-viewer", async (call) => {
      const query = new URL(call.url).searchParams;
      const gate = held.gate;
      if (gate && !query.has("before") && !query.has("after")) await gate;
      return reply(call);
    });
    return held;
  }

  /** A gate for `serveLogHeld`, and the function that opens it. */
  function gate(): { promise: Promise<void>; open: () => void } {
    let open = () => {};
    const promise = new Promise<void>((resolve) => (open = resolve));
    return { promise, open };
  }

  const LOG = [
    entry(600, "Catalog opened: 49055 items", { cat: "lifecycle", op: "OpenCatalog" }),
    entry(300, "status=Library refresh finished", { svc: "webui", comp: "legacy", op: "unmigrated" }),
    entry(85, "playback=failed reason=format", { lvl: "warn", svc: "webui", comp: "legacy", op: "unmigrated" }),
    entry(60, "Media read failed: file not found.", { lvl: "error", cat: "job", comp: "LibraryPlaybackService", op: "ReadMedia" })
  ];

  function logQueries(server: FakeServer): URLSearchParams[] {
    return server.requests("GET", "/control/log-viewer").map((call) => new URL(call.url).searchParams);
  }

  function messages(): string[] {
    return [...byId("admin-log-rows").querySelectorAll(".log-line .log-message")].map((message) => message.textContent ?? "");
  }

  function chips(): string[] {
    return [...byId("admin-log-chips").querySelectorAll(".chip")].map((chip) => chip.textContent ?? "");
  }

  function more(): string | undefined {
    return byId("admin-log-rows").querySelector(".log-more")?.textContent ?? undefined;
  }

  function filtersShown(): boolean {
    return !byId("admin-log-filters").hidden;
  }

  /** The height each row measures as `measureRows` lays the list out. */
  const ROW_PX = 15;

  /**
   * Lays the list out as a browser would, which happy-dom doesn't: a 300 px view over rows of `ROW_PX` each, so it is near
   * its end only once scrolled there.
   */
  function measureRows(): void {
    const list = byId("admin-log-rows");
    stubScroller(list, 0, 300, 0);
    Object.defineProperty(list, "scrollHeight", { configurable: true, get: () => list.querySelectorAll(".log-line").length * ROW_PX });
  }

  /** Opens admin's Activity tab, its list laid out first by `measureRows` when `measured`. */
  async function openActivity(server: FakeServer, measured = false): Promise<void> {
    await mountAdmin(server);
    await openAdmin();
    if (measured) measureRows();
    await click(screen.getByRole("tab", { name: "Activity" }));
    await settle();
  }

  /** Scrolls the list to `top`, which happy-dom doesn't do on its own, and sends the scroll event a browser would. */
  async function scrollRows(top: number): Promise<void> {
    const rows = byId("admin-log-rows");
    rows.scrollTop = top;
    fireEvent.scroll(rows);
    await settle();
  }

  /** Scrolls the list to its end. */
  async function scrollToEnd(): Promise<void> {
    const rows = byId("admin-log-rows");
    await scrollRows(rows.scrollHeight - rows.clientHeight);
  }

  /** Expects `from` to be `reachMs` before now, to within the time the test takes. */
  function expectFrom(query: URLSearchParams, reachMs: number): void {
    const from = Date.parse(query.get("from")!);
    expect(Math.abs(Date.now() - reachMs - from)).toBeLessThan(5000);
  }

  it("names it Log Viewer, and reads the newest page of the last 24 hours once Activity shows, newest first", async () => {
    const server = serveLog(serveAdmin(new FakeServer()), () => LOG);
    await mountAdmin(server);
    await openAdmin();
    expect(logQueries(server)).toEqual([]);

    await click(screen.getByRole("tab", { name: "Activity" }));
    await settle();
    expect(within(byId("admin-card-logs")).getByRole("heading").textContent).toBe("articleLog Viewer");
    const [query, ...more] = logQueries(server);
    expect(more).toEqual([]);
    expect(query!.get("limit")).toBe(String(LOG_PAGE));
    expectFrom(query!, DAY_MS);
    expect(["lvl", "cat", "svc", "comp", "text", "before", "after"].filter((key) => query!.has(key))).toEqual([]);
    expect(messages()).toEqual(["Media read failed: file not found.", "playback=failed reason=format", "status=Library refresh finished", "Catalog opened: 49055 items"]);
    expect(chips()).toEqual(["Levels: All", "Category: All", "Source: All", "Component: any", "Search: any", "Last 24 hours"]);
    expect(byId("admin-log-live").textContent).toBe("Live");
    expect(byId<HTMLButtonElement>("admin-log-resume").disabled).toBe(true);
    expect(byId("admin-log-resume").title).toBe("Already showing the newest lines.");
  });

  it("offers each of the six levels, and shows exactly the levels checked", async () => {
    const server = serveLog(serveAdmin(new FakeServer()), () => [...LOG, entry(30, "A debug entry", { lvl: "debug" }), entry(20, "A fatal entry", { lvl: "fatal" })]);
    await openActivity(server);
    await click(byId("admin-log-filters-toggle"));
    const levels = within(byId("admin-log-filters")).getByRole("group", { name: "Level" });
    expect([...levels.querySelectorAll("label")].map((label) => label.textContent)).toEqual(["trace", "debug", "info", "warn", "error", "fatal"]);

    for (const level of ["trace", "info", "warn"]) await click(within(levels).getByLabelText(level));
    expect(logQueries(server).at(-1)!.getAll("lvl")).toEqual(["debug", "error", "fatal"]);
    expect(chips()[0]).toBe("Levels: debug, error, fatal");
    expect(messages()).toEqual(["A fatal entry", "A debug entry", "Media read failed: file not found."]);
  });

  it("filters by several categories and sources, by one component, by text anywhere in the entry, and by time window, with chips that say so", async () => {
    const server = serveLog(serveAdmin(new FakeServer()), () => LOG);
    await openActivity(server);
    await click(byId("admin-log-filters-toggle"));
    const categories = byId("admin-log-categories");
    const sources = byId("admin-log-sources");
    const labels = (host: Element) => [...host.querySelectorAll("label")].map((label) => label.textContent);
    expect(labels(categories)).toEqual(["action", "access", "job", "lifecycle", "connection", "general"]);
    expect(labels(sources)).toEqual(["server", "webui"]);

    await click(within(categories).getByText("All ▾"));
    for (const category of ["action", "access", "connection", "general"]) await click(within(categories).getByLabelText(category));
    let query = logQueries(server).at(-1)!;
    expect(query.getAll("cat")).toEqual(["job", "lifecycle"]);
    expect(chips()[1]).toBe("Category: job, lifecycle");
    expect(messages()).toEqual(["Media read failed: file not found.", "Catalog opened: 49055 items"]);

    await click(within(categories).getByLabelText("general"));
    await click(within(sources).getByText("All ▾"));
    await click(within(sources).getByLabelText("server"));
    query = logQueries(server).at(-1)!;
    expect([query.getAll("cat"), query.getAll("svc")]).toEqual([["job", "lifecycle", "general"], ["webui"]]);
    expect(chips().slice(1, 3)).toEqual(["Category: job, lifecycle, general", "Source: webui"]);
    expect(messages()).toEqual(["playback=failed reason=format", "status=Library refresh finished"]);

    for (const category of ["action", "access", "connection"]) await click(within(categories).getByLabelText(category));
    await click(within(sources).getByLabelText("server"));
    expect(["cat", "svc"].filter((key) => logQueries(server).at(-1)!.has(key))).toEqual([]);

    const asked = logQueries(server).length;
    await type(byId("admin-log-component"), "LibraryPlaybackService");
    expect(chips()[3]).toBe("Component: LibraryPlaybackService");
    await waitFor(() => expect(logQueries(server).length).toBe(asked + 1));
    expect(logQueries(server).at(-1)!.get("comp")).toBe("LibraryPlaybackService");
    expect(messages()).toEqual(["Media read failed: file not found."]);

    await type(byId("admin-log-component"), "");
    await type(byId("admin-log-text"), "readmedia");
    expect(chips().slice(3, 5)).toEqual(["Component: any", "Search: “readmedia”"]);
    await waitFor(() => expect(logQueries(server).at(-1)!.get("text")).toBe("readmedia"));
    expect(logQueries(server).at(-1)!.has("comp")).toBe(false);
    expect(messages()).toEqual(["Media read failed: file not found."]);

    fireEvent.change(byId("admin-log-time"), { target: { value: "hour" } });
    await flush();
    expectFrom(logQueries(server).at(-1)!, 60 * 60 * 1000);
    expect(chips()[5]).toBe("Last hour");
    fireEvent.change(byId("admin-log-time"), { target: { value: "all" } });
    await flush();
    expect(logQueries(server).at(-1)!.has("from")).toBe(false);
    expect(chips()).toEqual(["Levels: All", "Category: All", "Source: All", "Component: any", "Search: “readmedia”", "All"]);
  });

  it("shows no entries, asking nothing, while every level is unchecked", async () => {
    const server = serveLog(serveAdmin(new FakeServer()), () => LOG);
    await openActivity(server);
    await click(byId("admin-log-filters-toggle"));
    const filters = byId("admin-log-filters");
    const asked = logQueries(server).length;

    for (const level of ["trace", "debug", "info", "warn", "error", "fatal"]) await click(within(filters).getByLabelText(level));
    expect(chips()[0]).toBe("Levels: None");
    expect(messages()).toEqual([]);
    expect(more()).toBe("No older lines.");
    // Each uncheck before the last asked for the levels left.
    expect(logQueries(server).length).toBe(asked + 5);
  });

  it("opens its filters over itself and closes them on Filters again or a press outside them, which leaves admin open", async () => {
    const server = serveLog(serveAdmin(new FakeServer()), () => LOG);
    await openActivity(server);
    expect(filtersShown()).toBe(false);

    await click(byId("admin-log-filters-toggle"));
    expect(filtersShown()).toBe(true);
    await click(byId("admin-log-filters-toggle"));
    expect(filtersShown()).toBe(false);

    await click(byId("admin-log-filters-toggle"));
    fireEvent.pointerDown(byId("admin-log-text"));
    expect(filtersShown()).toBe(true);
    fireEvent.pointerDown(byId("admin-log-rows"));
    await flush();
    expect(filtersShown()).toBe(false);
    expect(adminView()).not.toBeNull();
  });

  it("asks for the next older page as the list nears its end, until none is left", async () => {
    const many = Array.from({ length: 450 }, (_, index) => entry(1000 - index, `Library query served: ${index} items`));
    const server = serveLog(serveAdmin(new FakeServer()), () => many);
    await openActivity(server, true);
    expect(messages()).toHaveLength(LOG_PAGE);
    expect(more()).toBe("Loading older lines…");

    // Over a screen of rows is left below.
    await scrollRows(LOG_PAGE * ROW_PX - 700);
    expect(logQueries(server)).toHaveLength(1);
    await scrollRows(LOG_PAGE * ROW_PX - 500);
    expect(logQueries(server).at(-1)!.get("before")).toBe("250");
    expect(messages()).toHaveLength(400);
    await scrollToEnd();
    expect(messages()).toHaveLength(450);
    expect(messages().at(-1)).toBe("Library query served: 0 items");
    expect(new Set(messages()).size).toBe(450);
    expect(more()).toBe("No older lines.");

    const asked = logQueries(server).length;
    await scrollToEnd();
    expect(logQueries(server)).toHaveLength(asked);
  });

  it("asks for the next older page when new rows replace others near the list's end, which sends no scroll event", async () => {
    const many = Array.from({ length: 900 }, (_, index) => entry(1000 - index, `Entry ${index}`, { lvl: index % 2 === 0 ? "info" : "warn" }));
    const server = serveLog(serveAdmin(new FakeServer()), () => many);
    await openActivity(server, true);
    await scrollToEnd();
    expect(messages()).toHaveLength(2 * LOG_PAGE);
    await click(byId("admin-log-filters-toggle"));
    const asked = logQueries(server).length;

    // The list stays scrolled where it was, at the end of the new filter's first page.
    await click(within(byId("admin-log-filters")).getByLabelText("info"));
    await settle();

    expect(logQueries(server).slice(asked).map((query) => query.has("before"))).toEqual([false, true]);
    expect(messages()).toHaveLength(2 * LOG_PAGE);
  });

  it("clears the old filter's rows when the new filter's read fails, so the next poll reads a first page for it", async () => {
    let refuse = false;
    const reply = logReply(() => LOG);
    const server = serveAdmin(new FakeServer());
    server.on("GET", "/control/log-viewer", (call) => (refuse ? json({ error: "The log couldn't be read." }, 500) : reply(call)));
    await mountAdmin(server);
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    await openAdmin();
    await click(screen.getByRole("tab", { name: "Activity" }));
    await click(byId("admin-log-filters-toggle"));

    refuse = true;
    await click(within(byId("admin-log-filters")).getByLabelText("info"));
    expect(openNotices()).toEqual(["Reading the log failed: The log couldn't be read."]);
    expect(messages()).toEqual([]);

    refuse = false;
    await closeNotices();
    await vi.advanceTimersByTimeAsync(LOG_POLL_MS);
    await flush();
    expect(logQueries(server).at(-1)!.has("after")).toBe(false);
    expect(messages()).toEqual(["Media read failed: file not found.", "playback=failed reason=format"]);
  });

  it("adds newer entries at the top while live, asking only after the last read, pauses while scrolled away, and resumes with Resume", async () => {
    const log = [...LOG];
    const server = serveLog(serveAdmin(new FakeServer()), () => log);
    await mountAdmin(server);
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    await openAdmin();
    await click(screen.getByRole("tab", { name: "Activity" }));
    stubScroller(byId("admin-log-rows"), 0, 300, 2000);

    log.push(entry(5, "favorite=set source=player"));
    await vi.advanceTimersByTimeAsync(LOG_POLL_MS);
    await flush();
    let poll = logQueries(server).at(-1)!;
    expect([poll.get("after"), poll.get("limit")]).toEqual([String(LOG.length), String(LOG_PAGE)]);
    expect(messages()[0]).toBe("favorite=set source=player");
    expect(messages()).toHaveLength(5);

    await scrollRows(200);
    expect(byId("admin-log-live").textContent).toBe("Paused");
    expect(byId<HTMLButtonElement>("admin-log-resume").disabled).toBe(false);
    log.push(entry(2, "Update check: up to date"));
    const asked = logQueries(server).length;
    await vi.advanceTimersByTimeAsync(LOG_POLL_MS * 3);
    await flush();
    expect(logQueries(server).length).toBe(asked);
    expect(messages()[0]).toBe("favorite=set source=player");

    await click(byId("admin-log-resume"));
    expect(byId("admin-log-rows").scrollTop).toBe(0);
    expect(byId("admin-log-live").textContent).toBe("Live");
    expect(logQueries(server).length).toBe(asked + 1);
    poll = logQueries(server).at(-1)!;
    expect(poll.get("after")).toBe(String(LOG.length + 1));
    expect(messages()).toEqual(["Update check: up to date", "favorite=set source=player", ...LOG.map((one) => one.msg).reverse()]);
  });

  it("replaces its rows with the newest page when more than a page came since the last read, and pages back from there", async () => {
    const log = [...LOG];
    const server = serveLog(serveAdmin(new FakeServer()), () => log);
    await mountAdmin(server);
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    await openAdmin();
    measureRows();
    await click(screen.getByRole("tab", { name: "Activity" }));

    log.push(...Array.from({ length: 250 }, (_, index) => entry(50 - index / 10, `Burst ${index}`)));
    await vi.advanceTimersByTimeAsync(LOG_POLL_MS);
    await flush();
    expect(messages()).toHaveLength(LOG_PAGE);
    expect(messages()[0]).toBe("Burst 249");
    expect(more()).toBe("Loading older lines…");

    await scrollToEnd();
    expect(messages()).toHaveLength(254);
    expect(messages().slice(-5)).toEqual(["Burst 0", ...LOG.map((one) => one.msg).reverse()]);
    expect(more()).toBe("No older lines.");
  });

  it("reads its newest page again in place of adding to more than its most rows", async () => {
    // Fewer than the app's own, so the test runs quickly, and more than a page, so the page read again holds fewer rows than adding would.
    const heldMax = LOG_PAGE + 50;
    const log = Array.from({ length: heldMax }, (_, index) => entry(heldMax - index, `Old ${index}`));
    const server = serveLog(serveAdmin(new FakeServer()), () => log);
    await mountAdmin(server, { logHeldMax: heldMax });
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    await openAdmin();
    measureRows();
    await click(screen.getByRole("tab", { name: "Activity" }));
    while (more() === "Loading older lines…") await scrollToEnd();
    expect(messages()).toHaveLength(heldMax);

    // Back at the top, it polls at once.
    log.push(entry(0, "One more"));
    await scrollRows(0);
    expect(logQueries(server).slice(-2).map((query) => ["before", "after"].filter((key) => query.has(key)))).toEqual([["after"], []]);
    expect(messages()).toHaveLength(LOG_PAGE);
    expect(messages()[0]).toBe("One more");
  });

  it("waits for typing in Search to pause before reading the entries again, once, with the text typed", async () => {
    const server = serveLog(serveAdmin(new FakeServer()), () => LOG);
    await mountAdmin(server);
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout"] });
    await click(byId("admin-btn"));
    for (let i = 0; i < 5 && !adminView(); i++) await flush();
    await click(screen.getByRole("tab", { name: "Activity" }));
    await flush();
    const asked = logQueries(server).length;
    expect(asked).toBe(1);

    // Typed just before a poll is due: the wait holds it back, since the entries held are for the old text.
    await vi.advanceTimersByTimeAsync(LOG_POLL_MS - 150);
    fireEvent.input(byId("admin-log-text"), { target: { value: "fa" } });
    await vi.advanceTimersByTimeAsync(100);
    fireEvent.input(byId("admin-log-text"), { target: { value: "failed" } });
    await vi.advanceTimersByTimeAsync(LOG_TEXT_DELAY_MS - 50);
    expect(logQueries(server)).toHaveLength(asked);

    await vi.advanceTimersByTimeAsync(50);
    await flush();
    const queries = logQueries(server).slice(asked);
    expect(queries.map((query) => [query.get("text"), query.has("after")])).toEqual([["failed", false]]);
    expect(messages()).toEqual(["Media read failed: file not found.", "playback=failed reason=format"]);
  });

  it("asks for no newer entries while a filter change's read is pending, so its answer never meets the old filter's rows", async () => {
    const server = serveAdmin(new FakeServer());
    const held = serveLogHeld(server, () => LOG);
    await mountAdmin(server);
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    await openAdmin();
    await click(screen.getByRole("tab", { name: "Activity" }));
    await click(byId("admin-log-filters-toggle"));

    const read = gate();
    held.gate = read.promise;
    await click(within(byId("admin-log-filters")).getByLabelText("info"));
    await vi.advanceTimersByTimeAsync(LOG_POLL_MS * 2);
    await flush();
    expect(logQueries(server).filter((query) => query.has("after"))).toEqual([]);

    read.open();
    await flush();
    expect(messages()).toEqual(["Media read failed: file not found.", "playback=failed reason=format"]);
    await vi.advanceTimersByTimeAsync(LOG_POLL_MS);
    await flush();
    expect(logQueries(server).at(-1)!.has("after")).toBe(true);
  });

  it("shows the newest filter's entries when an older filter's answer comes after them", async () => {
    const server = serveAdmin(new FakeServer());
    const held = serveLogHeld(server, () => LOG);
    await openActivity(server);
    await click(byId("admin-log-filters-toggle"));
    const filters = byId("admin-log-filters");

    const first = gate();
    held.gate = first.promise;
    await click(within(filters).getByLabelText("info"));
    held.gate = null;
    await click(within(filters).getByLabelText("warn"));
    expect(messages()).toEqual(["Media read failed: file not found."]);

    first.open();
    await settle();
    expect(messages()).toEqual(["Media read failed: file not found."]);
    expect(chips()[0]).toBe("Levels: trace, debug, error, fatal");
  });

  it("drops the entries that have left the time window each time it polls, so a long watch shows none older", async () => {
    // Timed from now, not from when the file loaded.
    const lag = (Date.now() - NOW) / 1000;
    const log = [entry(3590 - lag, "Almost an hour ago"), entry(60 - lag, "A minute ago")];
    const server = serveLog(serveAdmin(new FakeServer()), () => log);
    await mountAdmin(server);
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    await openAdmin();
    await click(screen.getByRole("tab", { name: "Activity" }));
    fireEvent.change(byId("admin-log-time"), { target: { value: "hour" } });
    await flush();
    expect(messages()).toEqual(["A minute ago", "Almost an hour ago"]);

    // Twenty seconds on, the first entry is more than an hour old.
    vi.setSystemTime(Date.now() + 20_000);
    await vi.advanceTimersByTimeAsync(LOG_POLL_MS);
    await flush();
    expect(logQueries(server).at(-1)!.has("after")).toBe(true);
    expect(messages()).toEqual(["A minute ago"]);
  });

  it("reads the log only while Activity shows, and again each time it shows", async () => {
    const server = serveLog(serveAdmin(new FakeServer()), () => LOG);
    await mountAdmin(server);
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    await openAdmin();
    await click(screen.getByRole("tab", { name: "Activity" }));
    await vi.advanceTimersByTimeAsync(LOG_POLL_MS);
    await flush();
    expect(logQueries(server).map((query) => query.has("after"))).toEqual([false, true]);

    await click(screen.getByRole("tab", { name: "Admin" }));
    await vi.advanceTimersByTimeAsync(LOG_POLL_MS * 3);
    await flush();
    expect(logQueries(server)).toHaveLength(2);

    await click(screen.getByRole("tab", { name: "Activity" }));
    expect(logQueries(server).at(-1)!.has("after")).toBe(false);
    await click(byId("admin-close"));
    const asked = logQueries(server).length;
    await vi.advanceTimersByTimeAsync(LOG_POLL_MS * 3);
    await flush();
    expect(logQueries(server)).toHaveLength(asked);
  });

  it("shows each entry's time on this device's clock, with MM-DD before it for another day, and expands a row to its entry's JSON", async () => {
    const earlier = entry((2 * DAY_MS) / 1000, "Event stream reconnect", { lvl: "warn" });
    const today = entry(0, "status=Ready", { svc: "webui", comp: "legacy", op: "unmigrated", data: { count: 3 } });
    const server = serveLog(serveAdmin(new FakeServer()), () => [earlier, today]);
    await openActivity(server);
    fireEvent.change(byId("admin-log-time"), { target: { value: "all" } });
    await settle();

    const rows = [...byId("admin-log-rows").querySelectorAll<HTMLElement>(".log-line")];
    const time = (row: HTMLElement) => row.querySelector(".log-time")?.textContent;
    const pad = (value: number, width = 2) => String(value).padStart(width, "0");
    const clock = (date: Date) => `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}`;
    const before = new Date(NOW - 2 * DAY_MS);
    expect(time(rows[0]!)).toBe(clock(new Date(NOW)));
    expect(time(rows[1]!)).toBe(`${pad(before.getMonth() + 1)}-${pad(before.getDate())} ${clock(before)}`);
    expect([rows[0]!.querySelector(".log-level")?.textContent, rows[0]!.querySelector(".log-source")?.textContent]).toEqual(["info", "webui"]);

    await click(rows[0]!);
    expect(JSON.parse(byId("admin-log-rows").querySelector(".log-raw")!.textContent!)).toEqual(today);
    await click(rows[0]!);
    expect(byId("admin-log-rows").querySelector(".log-raw")).toBeNull();
  });

  /** The log's lines, the newest with an emoji the log escapes, which `JSON.stringify` wouldn't. */
  const LINES = [...LOG.map((one) => JSON.stringify(one)), JSON.stringify(entry(10, "Liked 👍")).replace("👍", "\\uD83D\\uDC4D")];

  it("copies the entries it holds exactly as the log holds their lines, oldest first", async () => {
    const writeText = stubClipboard();
    const server = serveLog(serveAdmin(new FakeServer()), () => LINES);
    await openActivity(server);
    expect(messages()[0]).toBe("Liked 👍");

    await click(byId("admin-log-copy"));
    await waitFor(() => expect(popupsShown()).toContain("Logs copied."));
    expect(writeText.mock.calls[0]![0]).toBe(LINES.join("\n"));
  });

  it("opens a row's menu, or its expanded entry's, by right-click or a long press, whose Copy line copies the line as the log holds it", async () => {
    const writeText = stubClipboard();
    const server = serveLog(serveAdmin(new FakeServer()), () => LINES);
    await openActivity(server);
    const row = [...byId("admin-log-rows").querySelectorAll<HTMLElement>(".log-line")][0]!;
    const line = LINES.at(-1)!;

    rightClick(row);
    await flush();
    const menu = contextMenuShown()!;
    expect(menuIcons(menu)).toEqual(["content_copy Copy line"]);
    expect(adminView()!.contains(menu)).toBe(true);
    await click(menuItemIn(menu, "Copy line"));
    await waitFor(() => expect(popupsShown()).toContain("Line copied."));
    expect(writeText.mock.calls[0]![0]).toBe(line);

    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await fingerPress(row, 500);
    expect(menuIcons(contextMenuShown()!)).toEqual(["content_copy Copy line"]);
    // The press that opened it doesn't expand the row.
    expect(byId("admin-log-rows").querySelector(".log-raw")).toBeNull();
    vi.useRealTimers();

    await click(row);
    rightClick(byId("admin-log-rows").querySelector(".log-raw")!);
    await flush();
    expect(await copiedBy("Copy line")).toEqual([line]);
  });

  it("offers Find related entries only for an entry with a trace id, on its row and its expanded entry", async () => {
    const server = serveLog(serveAdmin(new FakeServer()), () => [entry(60, "No trace"), entry(30, "Traced", { traceId: TRACE })]);
    await openActivity(server);
    const list = byId("admin-log-rows");

    for (const [index, icons] of [["manage_search Find related entries", "content_copy Copy line"], ["content_copy Copy line"]].entries()) {
      const row = list.querySelectorAll<HTMLElement>(".log-line")[index]!;
      rightClick(row);
      await flush();
      expect(menuIcons(contextMenuShown()!)).toEqual(icons);

      await click(row);
      rightClick(list.querySelectorAll<HTMLElement>(".log-raw")[index]!);
      await flush();
      expect(menuIcons(contextMenuShown()!)).toEqual(icons);
    }
  });

  it("shows every entry of a trace, whatever the filters were, from the newest, with Find related entries, and all entries again once Search is cleared", async () => {
    const days = 3 * 24 * 60 * 60;
    const log = [
      entry(days + 2, "Play started", { svc: "webui", cat: "action", comp: "player", traceId: TRACE }),
      entry(days + 1, "Session created", { comp: "LibraryPlaybackService", lvl: "debug", traceId: TRACE }),
      entry(days, "Another play", { svc: "webui", cat: "action", comp: "player", traceId: "0af7651916cd43dd8448eb211c80319c" })
    ];
    const server = serveLog(serveAdmin(new FakeServer()), () => log);
    await openActivity(server, true);
    await click(byId("admin-log-filters-toggle"));
    const filters = byId("admin-log-filters");
    fireEvent.change(byId("admin-log-time"), { target: { value: "week" } });
    await click(within(filters).getByLabelText("debug"));
    await click(within(filters).getByLabelText("job"));
    await click(within(filters).getByLabelText("server"));
    await type(byId("admin-log-component"), "player");
    await waitFor(() => expect(logQueries(server).at(-1)!.get("comp")).toBe("player"));
    expect(messages()).toEqual(["Another play", "Play started"]);
    await scrollRows(200);
    expect(byId("admin-log-live").textContent).toBe("Paused");
    const asked = logQueries(server).length;

    rightClick(byId("admin-log-rows").querySelectorAll<HTMLElement>(".log-line")[1]!);
    await flush();
    await click(menuItemIn(contextMenuShown()!, "Find related entries"));
    await settle();

    // One read, at once, without the wait for typing.
    const queries = logQueries(server).slice(asked);
    expect(queries.map((query) => Object.fromEntries(query))).toEqual([{ limit: String(LOG_PAGE), text: TRACE }]);
    expect(messages()).toEqual(["Session created", "Play started"]);
    expect(chips()).toEqual(["Levels: All", "Category: All", "Source: All", "Component: any", `Search: “${TRACE}”`, "All"]);
    expect(byId<HTMLInputElement>("admin-log-text").value).toBe(TRACE);
    expect(byId("admin-log-rows").scrollTop).toBe(0);
    expect(byId("admin-log-live").textContent).toBe("Live");

    await type(byId("admin-log-text"), "");
    await waitFor(() => expect(messages()).toEqual(["Another play", "Session created", "Play started"]));
  });

  it("says in the notice that reading the log failed, with the server's reason, for a page but not a poll", async () => {
    let refuse = true;
    const many = Array.from({ length: 300 }, (_, index) => entry(1000 - index, `Entry ${index}`));
    const reply = logReply(() => many);
    const server = serveAdmin(new FakeServer());
    server.on("GET", "/control/log-viewer", (call) => (refuse ? json({ error: "The log couldn't be read." }, 500) : reply(call)));
    await mountAdmin(server);
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    await openAdmin();
    measureRows();
    await click(screen.getByRole("tab", { name: "Activity" }));
    expect(openNotices()).toEqual(["Reading the log failed: The log couldn't be read."]);

    refuse = false;
    await click(screen.getByRole("tab", { name: "Admin" }));
    await closeNotices();
    await click(screen.getByRole("tab", { name: "Activity" }));
    await settle();
    refuse = true;
    await vi.advanceTimersByTimeAsync(LOG_POLL_MS);
    await flush();
    expect(logQueries(server).at(-1)!.has("after")).toBe(true);
    expect(openNotices()).toEqual([]);

    await scrollToEnd();
    expect(logQueries(server).at(-1)!.has("before")).toBe(true);
    expect(openNotices()).toEqual(["Reading the log failed: The log couldn't be read."]);
  });
});

describe("admin notifications and menus", () => {
  it("closes, and what popped up in it is in the player's bell's list", async () => {
    stubClipboard();
    await mountAdmin();
    await openAdmin();

    await click(byId("admin-control-copy"));
    await waitFor(() => expect(popupsShown()).toContain("Control token copied."));
    await click(byId("admin-close"));
    expect(adminView()).toBeNull();

    await click(byId("notify-btn"));
    expect([...document.querySelectorAll("#notify-list .notify-entry .notify-text")].map((text) => text.textContent)).toContain("Control token copied.");
  });

  it("shows the app's context menus over itself, and the browser's own menu only in its text fields", async () => {
    stubClipboard();
    await mountAdmin();
    await openAdmin();

    await click(byId("admin-control-copy"));
    await waitFor(() => expect(popupsShown()).toContain("Control token copied."));
    const popup = document.querySelector("#toasts .toast")!;
    expect(adminView()!.contains(popup)).toBe(true);
    rightClick(popup);
    await flush();
    expect(contextMenuShown()).not.toBeNull();
    expect(adminView()!.contains(contextMenuShown())).toBe(true);

    expect(rightClick(byId("admin-card-server").querySelector("h3")!)).toBe(false);
    expect(rightClick(byId("admin-web-port"))).toBe(true);
  });
});

describe("admin and Auto-Pause", () => {
  const VIDEO_ITEM = {
    id: "C:\\media\\holiday clip.mp4",
    itemId: "item-video",
    fileName: "holiday clip.mp4",
    mediaType: "video",
    durationSeconds: 65,
    isFavorite: false,
    isBlacklisted: false
  };

  async function playWithAutoPause(mode: "always" | "responsive" | "never"): Promise<HTMLVideoElement> {
    keepSetting("panel.autoPause", mode);
    const server = serveAdmin(new FakeServer().startsSessionsFor(VIDEO_ITEM));
    server.on("POST", "/api/random", () => randomAnswer(VIDEO_ITEM));
    await mountAdmin(server);
    await click(screen.getByText("Tap to play, or open the panel to choose a preset or filter."));
    const video = document.getElementById("video") as HTMLVideoElement;
    await waitFor(() => expect(video.paused).toBe(false));
    return video;
  }

  for (const mode of ["always", "responsive"] as const) {
    it(`pauses playback as admin opens and resumes it as admin closes under ${mode}`, async () => {
      const video = await playWithAutoPause(mode);
      await openAdmin();
      expect(video.paused).toBe(true);
      await click(byId("admin-close"));
      expect(video.paused).toBe(false);
    });
  }

  it("keeps playback going under Never", async () => {
    const video = await playWithAutoPause("never");
    await openAdmin();
    expect(video.paused).toBe(false);
    await click(byId("admin-close"));
    expect(video.paused).toBe(false);
  });

  it("leaves a video the user paused paused as admin closes", async () => {
    const video = await playWithAutoPause("always");
    await click(screen.getByRole("button", { name: "Play/Pause" }));
    expect(video.paused).toBe(true);
    await openAdmin();
    await click(byId("admin-close"));
    expect(video.paused).toBe(true);
  });
});

describe("admin Edit Layout", () => {
  const LAYOUT_KEY = "rr_device.admin.layout";
  /**
   * Each card's height as measured, each list card's with its list at its least: Sources' 210 px, which rounds up to 11
   * steps, 220 px, and Backups' 420 px, 21 steps.
   */
  const HEIGHTS: Record<string, number> = { server: 300, web: 520, control: 280, refresh: 560, transfer: 200, backups: 420, resume: 380, playback: 200, sources: 210, tmdb: 260, duplicates: 240 };
  /** The cards in their default order. */
  const DEFAULT_ORDER = ["server", "web", "control", "refresh", "transfer", "backups", "resume", "playback", "sources", "tmdb", "duplicates"];
  // One column of 380 px for each card, with 12 px gaps, so the default layout gives each card a column of its own.
  const WIDTH = DEFAULT_ORDER.length * 380 + (DEFAULT_ORDER.length - 1) * 12;
  const LEFTS = DEFAULT_ORDER.map((_, i) => i * 392);
  /** The default layout's columns, as a saved layout holds them. */
  const DEFAULT_COLUMNS = DEFAULT_ORDER.map((key) => [key]);

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function card(key: string): HTMLElement {
    return byId(`admin-card-${key}`);
  }

  /** Gives the Admin tab a layout size, which happy-dom doesn't compute: the grid's width, each card's height, and boxes. */
  function stubCardLayout(): void {
    const grid = document.querySelector<HTMLElement>(".admin-grid")!;
    stubElementProperty(grid, "clientWidth", WIDTH);
    for (const [key, height] of Object.entries(HEIGHTS)) stubElementProperty(card(key), "offsetHeight", height);
    const original = Element.prototype.getBoundingClientRect;
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      const element = this as HTMLElement;
      if (element.parentElement === grid && element.classList.contains("card")) {
        return new DOMRect(parseFloat(element.style.left) || 0, parseFloat(element.style.top) || 0, parseFloat(element.style.width) || 0, 100);
      }
      if (element === grid) return new DOMRect(0, 0, WIDTH, 2000);
      if (element.classList.contains("admin-body")) return new DOMRect(0, -1000, WIDTH, 100000);
      return original.call(this);
    });
  }

  function spotOf(key: string): [number, number] {
    return [parseFloat(card(key).style.left), parseFloat(card(key).style.top)];
  }

  async function openForLayout(): Promise<void> {
    await openAdmin();
    stubCardLayout();
  }

  async function edit(): Promise<void> {
    await click(byId("admin-edit-layout"));
  }

  async function press(element: Element, x: number, y: number, pointerType = "mouse"): Promise<void> {
    fireEvent.pointerDown(element, { pointerId: 1, pointerType, isPrimary: true, button: 0, clientX: x, clientY: y });
    await flush();
  }

  async function moveTo(x: number, y: number, pointerType = "mouse"): Promise<void> {
    fireEvent.pointerMove(document, { pointerId: 1, pointerType, clientX: x, clientY: y });
    await nextFrame();
  }

  async function release(x: number, y: number): Promise<void> {
    fireEvent.pointerUp(document, { pointerId: 1, clientX: x, clientY: y });
    await flush();
  }

  function saved(): unknown {
    const raw = localStorage.getItem(LAYOUT_KEY);
    return raw === null ? null : JSON.parse(raw);
  }

  it("turns editing on and off from its icon button on the Admin tab, with its strip, and ends it on Activity and on closing", async () => {
    await mountAdmin();
    await openAdmin();

    const button = byId("admin-edit-layout");
    expect([button.textContent, button.title]).toEqual(["edit", "Edit layout"]);
    expect(document.getElementById("admin-edit-strip")).toBeNull();
    await edit();
    expect([byId("admin-edit-layout").textContent, byId("admin-edit-layout").title]).toEqual(["check", "Done"]);
    expect(document.getElementById("admin-edit-strip")).not.toBeNull();
    expect(card("backups").querySelector(".resize-handle")).not.toBeNull();
    expect(card("sources").querySelector(".resize-handle")).not.toBeNull();
    // Only list cards resize.
    expect(card("server").querySelector(".resize-handle")).toBeNull();

    await click(screen.getByRole("tab", { name: "Activity" }));
    expect(document.getElementById("admin-edit-layout")).toBeNull();
    await click(screen.getByRole("tab", { name: "Admin" }));
    expect(document.getElementById("admin-edit-strip")).toBeNull();

    await edit();
    await click(byId("admin-close"));
    await openAdmin();
    expect(document.getElementById("admin-edit-strip")).toBeNull();
  });

  it("lays the cards out in the default order, each into the shortest column, until they are arranged", async () => {
    await mountAdmin();
    await openForLayout();
    await edit();

    expect(DEFAULT_ORDER.map(spotOf)).toEqual(LEFTS.map((left) => [left, 0]));
    // Each list card's default height, more than its least: Backups' 31 steps and Sources' 25.
    expect(card("backups").style.height).toBe("620px");
    expect(card("sources").style.height).toBe("500px");
    expect(saved()).toBeNull();
  });

  it("moves a card into another column, changing only the columns involved while it is dragged, and keeps the layout", async () => {
    await mountAdmin();
    await openForLayout();
    await edit();

    await press(card("server"), 100, 100);
    await moveTo(500, 400);
    await moveTo(500, 401);
    // Its own column empties, the one it lands in opens a space under Web access, and the others stay.
    expect(DEFAULT_ORDER.slice(1).map(spotOf)).toEqual(LEFTS.slice(1).map((left) => [left, 0]));
    const spot = document.querySelector<HTMLElement>(".drop-spot")!;
    expect([spot.hidden, spot.classList.contains("is-bar"), spot.style.left, spot.style.top]).toEqual([false, false, `${LEFTS[1]}px`, "532px"]);
    await release(500, 401);

    // The emptied column goes on the drop.
    expect(saved()).toEqual({ columns: [["web", "server"], ...DEFAULT_COLUMNS.slice(2)], heights: { backups: 31, sources: 25 } });
    expect(spotOf("web")).toEqual([LEFTS[0], 0]);
    expect(spotOf("server")).toEqual([LEFTS[0], 532]);
    expect(spotOf("control")).toEqual([LEFTS[1], 0]);
    expect(spot.hidden).toBe(true);
  });

  it("makes a new column where a card is dropped between two columns, or past the last", async () => {
    // Four columns, so the fifth slot is free.
    localStorage.setItem(LAYOUT_KEY, JSON.stringify({ columns: [["server"], ["web"], ["control", "refresh", "transfer", "backups", "sources"], ["duplicates"]], heights: { sources: 25 } }));
    await mountAdmin();
    await openForLayout();
    await edit();

    // Near Server's right side, inside its column, is between the first two columns.
    await press(card("duplicates"), 1200, 100);
    await moveTo(360, 100);
    await moveTo(360, 101);
    expect(document.querySelector(".drop-spot")!.classList.contains("is-bar")).toBe(true);
    await release(360, 101);
    // Resume, Playback, and TMDB, which the saved layout predates, take their default places, after Backups and Sources.
    expect((saved() as { columns: string[][] }).columns).toEqual([["server"], ["duplicates"], ["web"], ["control", "refresh", "transfer", "backups", "resume", "playback", "sources", "tmdb"]]);

    await press(card("server"), 100, 100);
    await moveTo(1700, 50);
    await moveTo(1700, 51);
    await release(1700, 51);
    expect((saved() as { columns: string[][] }).columns).toEqual([["duplicates"], ["web"], ["control", "refresh", "transfer", "backups", "resume", "playback", "sources", "tmdb"], ["server"]]);
  });

  it("closes up the dragged card's own column behind it while it is dragged", async () => {
    localStorage.setItem(LAYOUT_KEY, JSON.stringify({ columns: [["server", "web"], ...DEFAULT_COLUMNS.slice(2)], heights: { sources: 25 } }));
    await mountAdmin();
    await openForLayout();
    await edit();
    expect(spotOf("web")).toEqual([LEFTS[0], 312]);

    await press(card("server"), 100, 100);
    await moveTo(600, 100);
    await moveTo(600, 101);
    expect(spotOf("web")).toEqual([LEFTS[0], 0]);
    await release(600, 101);
  });

  it("moves a card within its column", async () => {
    localStorage.setItem(LAYOUT_KEY, JSON.stringify({ columns: [["server", "web"], ...DEFAULT_COLUMNS.slice(2)], heights: { sources: 25 } }));
    await mountAdmin();
    await openForLayout();
    await edit();

    await press(card("web"), 100, 400);
    await moveTo(100, 50);
    await moveTo(100, 51);
    await release(100, 51);
    expect((saved() as { columns: string[][] }).columns).toEqual([["web", "server"], ...DEFAULT_COLUMNS.slice(2)]);
    expect(spotOf("web")).toEqual([LEFTS[0], 0]);
  });

  it("puts a card back, moved or resized, for a cancelled pointer, as a system gesture cancels one", async () => {
    await mountAdmin();
    await openForLayout();
    await edit();

    await press(card("server"), 100, 100);
    await moveTo(500, 400);
    await moveTo(500, 401);
    fireEvent.pointerCancel(document, { pointerId: 1 });
    await flush();
    expect(saved()).toBeNull();
    expect(spotOf("server")).toEqual([LEFTS[0], 0]);

    await press(card("sources").querySelector(".resize-handle")!, 2400, 495);
    await moveTo(2400, 602);
    fireEvent.pointerCancel(document, { pointerId: 1 });
    await flush();
    expect(saved()).toBeNull();
  });

  it("moves and resizes nothing outside Edit Layout", async () => {
    await mountAdmin();
    await openForLayout();
    await edit();
    await edit();

    await press(card("server"), 100, 100);
    await moveTo(500, 400);
    await release(500, 400);
    expect(saved()).toBeNull();
    expect(spotOf("server")).toEqual([LEFTS[0], 0]);
  });

  it("lifts a card on a touch screen only after a short hold, so a swipe scrolls", async () => {
    await mountAdmin();
    await openForLayout();
    await edit();

    await press(card("server"), 100, 100, "touch");
    await moveTo(100, 140, "touch");
    await moveTo(500, 400, "touch");
    await release(500, 400);
    expect(saved()).toBeNull();

    await press(card("server"), 100, 100, "touch");
    await new Promise((resolve) => setTimeout(resolve, 350));
    await moveTo(500, 400, "touch");
    await moveTo(500, 401, "touch");
    await release(500, 401);
    expect((saved() as { columns: string[][] }).columns).toEqual([["web", "server"], ...DEFAULT_COLUMNS.slice(2)]);
  });

  it("lifts no card under a pinch's two fingers, however long they rest", async () => {
    await mountAdmin();
    await openForLayout();
    await edit();

    await press(card("server"), 100, 100, "touch");
    fireEvent.pointerDown(card("web"), { pointerId: 2, pointerType: "touch", isPrimary: false, button: 0, clientX: 500, clientY: 100 });
    await flush();
    await new Promise((resolve) => setTimeout(resolve, 350));
    for (const [x, y] of [[100, 400], [101, 401]]) {
      fireEvent.pointerMove(document, { pointerId: 2, pointerType: "touch", clientX: x, clientY: y });
      await nextFrame();
    }
    fireEvent.pointerUp(document, { pointerId: 2, pointerType: "touch", clientX: 101, clientY: 401 });
    await release(100, 100);
    expect(saved()).toBeNull();
  });

  it("resizes a list card by its bottom edge in steps, no shorter than its other contents with a little of its list", async () => {
    await mountAdmin();
    await openForLayout();
    await edit();

    // 107 px is five steps and a bit, which rounds to five.
    const handle = card("sources").querySelector(".resize-handle")!;
    await press(handle, 2400, 495);
    await moveTo(2400, 602);
    await release(2400, 602);
    expect(card("sources").style.height).toBe("600px");
    expect(saved()).toEqual({ columns: DEFAULT_COLUMNS, heights: { backups: 31, sources: 30 } });

    await press(card("sources").querySelector(".resize-handle")!, 2400, 595);
    await moveTo(2400, -200);
    await release(2400, -200);
    expect(card("sources").style.height).toBe("220px");
    expect((saved() as { heights: Record<string, number> }).heights).toEqual({ backups: 31, sources: 11 });
  });

  it("asks before Reset Layout, which is disabled while the layout is the default, and goes back to the default", async () => {
    await mountAdmin();
    await openForLayout();
    await edit();

    const reset = byId<HTMLButtonElement>("admin-reset-layout");
    expect([reset.disabled, reset.title]).toEqual([true, "The layout is already the default."]);
    await press(card("server"), 100, 100);
    await moveTo(500, 400);
    await moveTo(500, 401);
    await release(500, 401);
    expect(byId<HTMLButtonElement>("admin-reset-layout").disabled).toBe(false);

    await click(byId("admin-reset-layout"));
    const confirm = dialogWith("Reset the layout? Your arrangement on this device will be replaced by the default.");
    expect(buttonIn(confirm, "Reset").classList.contains("btn-danger")).toBe(true);
    await click(buttonIn(confirm, "Reset"));
    expect(saved()).toBeNull();
    expect(spotOf("server")).toEqual([LEFTS[0], 0]);
  });

  it("keeps the layout across a page load", async () => {
    await mountAdmin();
    await openForLayout();
    await edit();
    await press(card("server"), 100, 100);
    await moveTo(500, 400);
    await moveTo(500, 401);
    await release(500, 401);

    resetPageKeepingStorage();
    await mountAdmin();
    await openForLayout();
    await edit();
    expect(spotOf("web")).toEqual([LEFTS[0], 0]);
    expect(spotOf("server")).toEqual([LEFTS[0], 532]);
  });

  /** A page load: the page goes and comes back with this device's storage as it was. */
  function resetPageKeepingStorage(): void {
    const kept = Object.entries(localStorage);
    resetPage();
    for (const [key, value] of kept) localStorage.setItem(key, value);
  }
});


describe("admin Manage Sources", () => {
  const EVERYWHERE = "ReelRoulette updates the library everywhere it's open.";

  function sourceRow(name: string): HTMLElement {
    const row = [...byId("admin-source-list").querySelectorAll<HTMLElement>(".list-row")].find((candidate) => candidate.querySelector(".list-row-name")?.textContent === name);
    if (!row) throw new Error(`No source row reads ${name}.`);
    return row;
  }

  function sourceNames(): string[] {
    return [...byId("admin-source-list").querySelectorAll(".list-row-name")].map((name) => name.textContent ?? "");
  }

  function switchOf(name: string): HTMLInputElement {
    return within(sourceRow(name)).getByRole("checkbox", { name: `Enable ${name}` }) as HTMLInputElement;
  }

  function pathField(): HTMLInputElement {
    return byId<HTMLInputElement>("admin-source-path");
  }

  function addSourceButton(): HTMLButtonElement {
    return within(byId("admin-card-sources")).getByRole("button", { name: "Add source" }) as HTMLButtonElement;
  }

  function refreshButton(): HTMLButtonElement {
    return within(byId("admin-card-sources")).getByRole("button", { name: "Refresh sources" }) as HTMLButtonElement;
  }

  function addSource(): HTMLDialogElement {
    return dialogWith("Add Source");
  }

  async function openAddSource(): Promise<void> {
    await click(addSourceButton());
  }

  /** The tooltip a flagged field shows, or null while it isn't flagged, as while its icon fades out. */
  function flagOf(field: HTMLElement): string | null {
    const wrapper = field.closest(".vfield")!;
    return wrapper.querySelector(".vfield-icon:not(.is-fading-out)") ? (wrapper.querySelector(".vfield-tip")?.textContent ?? "") : null;
  }

  /** Whether a held or problem icon shows on the button. */
  function showsIcon(button: HTMLButtonElement): boolean {
    return button.classList.contains("shows-problem") || button.querySelector(".btn-problem") !== null;
  }

  /** Types a path, then waits for typing to rest and the server's check to answer. */
  async function typePath(value: string): Promise<void> {
    await type(pathField(), value);
    await new Promise((resolve) => setTimeout(resolve, SOURCE_PATH_CHECK_MS + 30));
    await settle();
  }

  function checkedPaths(server: FakeServer): string[] {
    return server.requests("POST", "/api/sources/check-path").map((call) => call.body.rootPath);
  }

  function editSource(): HTMLDialogElement {
    return dialogWith("Edit Source");
  }

  function editName(): HTMLInputElement {
    return within(editSource()).getByRole("textbox", { name: "Source Name" }) as HTMLInputElement;
  }

  function saveButton(): HTMLButtonElement {
    return byId<HTMLButtonElement>("admin-source-save");
  }

  function addName(): HTMLInputElement {
    return within(addSource()).getByRole("textbox", { name: "Source Name" }) as HTMLInputElement;
  }

  function mediaTypesIn(dialog: HTMLElement): HTMLSelectElement {
    return within(dialog).getByRole("combobox", { name: "Media Type" }) as HTMLSelectElement;
  }

  function holdsIn(dialog: HTMLElement): HTMLSelectElement {
    return within(dialog).getByRole("combobox", { name: "Holds" }) as HTMLSelectElement;
  }

  async function choose(select: HTMLSelectElement, label: string): Promise<void> {
    fireEvent.change(select, { target: { value: [...select.options].find((option) => option.text === label)!.value } });
    await flush();
  }

  const REMOVE_VIDEOS = 'Remove the source "Videos"? Its items leave the library; its files stay on disk.';

  it("lists each source with its switch, name, path, and statistics, and an Edit button", async () => {
    await mountAdmin();
    await openAdmin();

    expect(new Set(sourceNames())).toEqual(new Set(["Videos", "Phone backup", "Archive"]));
    const phone = sourceRow("Phone backup");
    expect([...phone.querySelectorAll(".list-row-detail")].map((detail) => detail.textContent)).toEqual([
      "/media/phone",
      "234 media: 4 videos, 230 photos · 2 h · 4 with audio, 0 without"
    ]);
    expect(sourceRow("Videos").textContent).toContain(`${(1000).toLocaleString()} media: ${(1000).toLocaleString()} videos, 0 photos · ${(2139).toLocaleString()} h · 980 with audio, 20 without`);
    expect([switchOf("Videos").checked, switchOf("Videos").closest("label")?.title]).toEqual([true, "Enabled"]);
    expect([switchOf("Archive").checked, switchOf("Archive").closest("label")?.title]).toEqual([false, "Disabled"]);
    expect(within(phone).getByRole("button", { name: "Edit source Phone backup" }).title).toBe("Edit source");
  });

  it("disables and enables a source from its switch, saying so, and reads the totals again", async () => {
    const server = await mountAdmin();
    await openAdmin();
    const reads = server.requests("GET", "/api/library/stats").length;

    await click(switchOf("Videos"));
    expect(server.requests("POST", "/api/sources/s1/enabled").map((call) => call.body)).toEqual([{ isEnabled: false }]);
    await waitFor(() => expect(popupsShown()).toContain(`Videos disabled. ${EVERYWHERE}`));
    expect(server.requests("GET", "/api/library/stats").length).toBeGreaterThan(reads);

    await click(switchOf("Archive"));
    expect(server.requests("POST", "/api/sources/s3/enabled").map((call) => call.body)).toEqual([{ isEnabled: true }]);
    await waitFor(() => expect(popupsShown()).toContain(`Archive enabled. ${EVERYWHERE}`));
  });

  it("a change the server refuses says what failed, shows the source as the server has it, and leaves Edit Source open", async () => {
    const gone = () => json({ error: "That source is no longer in the library." }, 404);
    await mountAdmin(serveAdmin(new FakeServer(), { "POST /api/sources/s1/enabled": gone, "POST /api/sources/s1/update": gone }));
    await openAdmin();

    await click(switchOf("Videos"));
    await waitFor(() => expect(openNotices()).toContain("Disabling the source failed: That source is no longer in the library."));
    expect(switchOf("Videos").checked).toBe(true);
    expect(popupsShown()).not.toContain(`Videos disabled. ${EVERYWHERE}`);
    await closeNotices();

    await click(within(sourceRow("Videos")).getByRole("button", { name: "Edit source Videos" }));
    await type(editName(), "Clips");
    await click(saveButton());
    await waitFor(() => expect(openNotices()).toContain("Saving the source failed: That source is no longer in the library."));
    expect(editSource().open).toBe(true);
    expect(popupsShown()).not.toContain("Source saved.");
  });

  it("flags each reason the server gives for a typed path once typing rests, disabling Add Source's Save without an icon until the path is corrected", async () => {
    const reasons: Record<string, string> = {
      "media/new": "Use a full path on the server, starting with /.",
      "/media/nowhere": "No folder on the server has that path.",
      "/media/videos": "That folder is already a source.",
      "/media/videos/2024": 'That folder is inside the source "Videos".',
      "/media": 'That folder contains the source "Videos".'
    };
    const server = serveAdmin(new FakeServer(), { "POST /api/sources/check-path": (call) => json({ message: reasons[call.body.rootPath] ?? null }) });
    await mountAdmin(server);
    await openAdmin();
    await openAddSource();

    for (const [path, reason] of Object.entries(reasons)) {
      await typePath(path);
      expect([path, flagOf(pathField()), saveButton().disabled, showsIcon(saveButton())]).toEqual([path, reason, true, false]);
    }

    await typePath("/media/new-folder");
    expect([flagOf(pathField()), saveButton().disabled]).toEqual([null, false]);
    await click(saveButton());
    expect(server.requests("POST", "/api/sources/add").map((call) => call.body)).toEqual([{ rootPath: "/media/new-folder", mediaTypes: "all", contents: "any" }]);
  });

  it("leaves an empty path unflagged and unchecked, and disables Add Source's Save while the path is empty or its check is pending", async () => {
    let answer!: (response: Response) => void;
    const server = serveAdmin(new FakeServer(), { "POST /api/sources/check-path": () => new Promise<Response>((resolve) => (answer = resolve)) });
    await mountAdmin(server);
    await openAdmin();
    await openAddSource();

    expect([flagOf(pathField()), saveButton().disabled, showsIcon(saveButton())]).toEqual([null, true, false]);
    await typePath("   ");
    expect(checkedPaths(server)).toEqual([]);
    expect([flagOf(pathField()), saveButton().disabled]).toEqual([null, true]);

    await typePath("/media/new-folder");
    expect(checkedPaths(server)).toEqual(["/media/new-folder"]);
    expect([flagOf(pathField()), saveButton().disabled, showsIcon(saveButton())]).toEqual([null, true, false]);
    answer(json({ message: null }));
    await settle();
    expect(saveButton().disabled).toBe(false);
  });

  it("drops the server's answer for a path no longer in the field", async () => {
    const answers = new Map<string, (response: Response) => void>();
    const server = serveAdmin(new FakeServer(), {
      "POST /api/sources/check-path": (call) => new Promise<Response>((resolve) => answers.set(call.body.rootPath, resolve))
    });
    await mountAdmin(server);
    await openAdmin();
    await openAddSource();

    await typePath("/media/videos");
    await typePath("/media/new-folder");
    answers.get("/media/new-folder")!(json({ message: null }));
    await settle();
    answers.get("/media/videos")!(json({ message: "That folder is already a source." }));
    await settle();
    expect([flagOf(pathField()), saveButton().disabled]).toEqual([null, false]);
  });

  it("adds a checked path from Add Source with the media type chosen, closing it and saying it refreshes the library, and reads the totals again", async () => {
    const server = await mountAdmin();
    await openAdmin();
    expect(addSourceButton().title).toBe("Add source");
    await openAddSource();
    expect(mediaTypesIn(addSource()).selectedOptions[0]!.text).toBe("All (Videos and Photos)");
    expect(new Set([...mediaTypesIn(addSource()).options].map((option) => option.text))).toEqual(new Set(["All (Videos and Photos)", "Videos only", "Photos only"]));
    await typePath("/media/new-folder");
    await choose(mediaTypesIn(addSource()), "Videos only");
    const reads = server.requests("GET", "/api/library/stats").length;

    await click(saveButton());
    expect(server.requests("POST", "/api/sources/add").map((call) => call.body)).toEqual([{ rootPath: "/media/new-folder", mediaTypes: "videos", contents: "any" }]);
    await waitFor(() => expect(popupsShown()).toContain("Source added. Refreshing the library…"));
    expect(findDialog("Add Source")).toBeNull();
    expect(server.requests("GET", "/api/library/stats").length).toBeGreaterThan(reads);

    // It opens empty again.
    await openAddSource();
    expect([pathField().value, mediaTypesIn(addSource()).value, flagOf(pathField()), saveButton().disabled]).toEqual(["", "all", null, true]);
  });

  it("adds a checked path from Add Source with what it holds, and opens on Any files again", async () => {
    const server = await mountAdmin();
    await openAdmin();
    await openAddSource();
    expect(holdsIn(addSource()).selectedOptions[0]!.text).toBe("Any files");
    expect(new Set([...holdsIn(addSource()).options].map((option) => option.text))).toEqual(new Set(["Any files", "Movies"]));
    await typePath("/media/films");
    await choose(holdsIn(addSource()), "Movies");

    await click(saveButton());
    expect(server.requests("POST", "/api/sources/add").map((call) => call.body)).toEqual([{ rootPath: "/media/films", mediaTypes: "all", contents: "movies" }]);
    await waitFor(() => expect(popupsShown()).toContain("Source added. Refreshing the library…"));
    await openAddSource();
    expect(holdsIn(addSource()).value).toBe("any");
  });

  it("sends nothing when Add Source is canceled, and opens empty again", async () => {
    const server = await mountAdmin();
    await openAdmin();
    await openAddSource();
    await typePath("/media/new-folder");
    await choose(holdsIn(addSource()), "Movies");

    await click(buttonIn(addSource(), "Cancel"));
    expect(findDialog("Add Source")).toBeNull();
    expect(server.requests("POST", "/api/sources/add")).toEqual([]);
    await openAddSource();
    expect([pathField().value, holdsIn(addSource()).value]).toEqual(["", "any"]);
  });

  it("adds a source with the name typed, trimmed, and sends no name when it's left blank", async () => {
    const server = await mountAdmin();
    await openAdmin();
    await openAddSource();
    await typePath("/media/films");
    await type(addName(), "  Cinema  ");
    await click(saveButton());
    await waitFor(() => expect(findDialog("Add Source")).toBeNull());

    await openAddSource();
    await typePath("/media/clips");
    await type(addName(), "   ");
    await click(saveButton());
    expect(server.requests("POST", "/api/sources/add").map((call) => call.body)).toEqual([
      { rootPath: "/media/films", displayName: "Cinema", mediaTypes: "all", contents: "any" },
      { rootPath: "/media/clips", mediaTypes: "all", contents: "any" }
    ]);
  });

  it("shows the name a source would take from its folder as Add Source's name placeholder, following the path", async () => {
    const server = serveAdmin(new FakeServer(), {
      "POST /api/sources/check-path": (call) => json({ message: null, defaultName: call.body.rootPath.split("/").pop() })
    });
    await mountAdmin(server);
    await openAdmin();
    await openAddSource();
    expect(addName().placeholder).toBe("");

    await typePath("/media/films");
    expect(addName().placeholder).toBe("films");
    await typePath("/media/clips");
    expect(addName().placeholder).toBe("clips");
    await typePath("");
    expect(addName().placeholder).toBe("");
  });

  it("flags an Add Source name another source has, ignoring case, disabling Save without an icon, and leaves a blank one unflagged", async () => {
    const server = await mountAdmin();
    await openAdmin();
    await openAddSource();
    await typePath("/media/films");
    expect([flagOf(addName()), saveButton().disabled]).toEqual([null, false]);

    await type(addName(), "phone BACKUP");
    expect([flagOf(addName()), saveButton().disabled, showsIcon(saveButton())]).toEqual(["Use a name no other source has.", true, false]);
    fireEvent.keyDown(addName(), { key: "Enter" });
    await settle();
    expect(server.requests("POST", "/api/sources/add")).toEqual([]);
  });

  it("flags a blank Add Source name only when the folder's name it would take is another source's", async () => {
    const server = serveAdmin(new FakeServer(), {
      "POST /api/sources/check-path": (call) => json({ message: null, defaultName: call.body.rootPath.split("/").pop() })
    });
    await mountAdmin(server);
    await openAdmin();
    await openAddSource();

    await typePath("/mnt/b/Videos");
    expect([flagOf(addName()), saveButton().disabled, showsIcon(saveButton())]).toEqual(["Use a name no other source has.", true, false]);
    await type(addName(), "Other videos");
    expect([flagOf(addName()), saveButton().disabled]).toEqual([null, false]);
    await type(addName(), "");
    await typePath("/mnt/b/Films");
    expect([flagOf(addName()), saveButton().disabled]).toEqual([null, false]);
  });

  it("leaves Add Source's name placeholder empty when the path's check fails", async () => {
    const server = serveAdmin(new FakeServer(), { "POST /api/sources/check-path": () => json({ error: "Checking broke." }, 500) });
    await mountAdmin(server);
    await openAdmin();
    await openAddSource();

    await typePath("/media/films");
    expect(checkedPaths(server)).toEqual(["/media/films"]);
    expect(addName().placeholder).toBe("");
  });

  it("opens Add Source with the path focused, and Edit Source with the name focused and selected", async () => {
    await mountAdmin();
    await openAdmin();
    await openAddSource();
    expect(document.activeElement).toBe(pathField());
    await click(buttonIn(addSource(), "Cancel"));

    await click(within(sourceRow("Phone backup")).getByRole("button", { name: "Edit source Phone backup" }));
    expect(document.activeElement).toBe(editName());
    expect([editName().selectionStart, editName().selectionEnd]).toEqual([0, "Phone backup".length]);
  });

  it("adds on Enter in a checked path, closing Add Source, and sends nothing on Enter while the check is pending", async () => {
    let answer: ((response: Response) => void) | null = null;
    const server = serveAdmin(new FakeServer(), {
      "POST /api/sources/check-path": () => (answer ? new Promise<Response>((resolve) => (answer = resolve)) : json({ message: null }))
    });
    await mountAdmin(server);
    await openAdmin();
    await openAddSource();
    answer = () => undefined;
    await typePath("/media/films");
    fireEvent.keyDown(pathField(), { key: "Enter" });
    await settle();
    expect(server.requests("POST", "/api/sources/add")).toEqual([]);

    answer!(json({ message: null }));
    await settle();
    fireEvent.keyDown(pathField(), { key: "Enter" });
    await waitFor(() => expect(findDialog("Add Source")).toBeNull());
    expect(server.requests("POST", "/api/sources/add").map((call) => call.body)).toEqual([{ rootPath: "/media/films", mediaTypes: "all", contents: "any" }]);
  });

  it("saves on Enter in Edit Source's name, and sends nothing on Enter while the name is taken", async () => {
    const server = await mountAdmin();
    await openAdmin();
    await click(within(sourceRow("Videos")).getByRole("button", { name: "Edit source Videos" }));

    await type(editName(), "Phone backup");
    fireEvent.keyDown(editName(), { key: "Enter" });
    await settle();
    expect(server.requests("POST", "/api/sources/s1/update")).toEqual([]);

    await type(editName(), "Films");
    fireEvent.keyDown(editName(), { key: "Enter" });
    await waitFor(() => expect(findDialog("Edit Source")).toBeNull());
    expect(server.requests("POST", "/api/sources/s1/update").map((call) => call.body)).toEqual([{ rootPath: "/media/videos", displayName: "Films", mediaTypes: "all", contents: "any" }]);
  });

  it("says in its row that a source holds movies, and Edit Source's Holds starts on what a source holds and saves a change with a refresh", async () => {
    const sources = LIBRARY.sources.map((source) => (source.sourceId === "s1" ? { ...source, contents: "movies" } : source));
    const server = await mountAdmin(serveAdmin(new FakeServer(), { "GET /api/library/stats": () => json({ ...LIBRARY, sources }) }));
    await openAdmin();

    expect(sourceRow("Videos").textContent).toContain("Movies");
    expect(sourceRow("Phone backup").textContent).not.toContain("Movies");
    await click(within(sourceRow("Videos")).getByRole("button", { name: "Edit source Videos" }));
    expect(holdsIn(editSource()).value).toBe("movies");
    await click(buttonIn(editSource(), "Cancel"));

    await click(within(sourceRow("Archive")).getByRole("button", { name: "Edit source Archive" }));
    expect(holdsIn(editSource()).value).toBe("any");
    await choose(holdsIn(editSource()), "Movies");
    await click(saveButton());
    expect(server.requests("POST", "/api/sources/s3/update").map((call) => call.body)).toEqual([{ rootPath: "/mnt/archive", displayName: "Archive", mediaTypes: "all", contents: "movies" }]);
    await waitFor(() => expect(popupsShown()).toContain("Source saved. Refreshing the library…"));
    expect(findDialog("Edit Source")).toBeNull();
  });

  it("flags the path with the server's reason when adding refuses it, keeping Add Source open", async () => {
    const server = serveAdmin(new FakeServer(), { "POST /api/sources/add": () => json({ error: "That folder is already a source." }, 400) });
    await mountAdmin(server);
    await openAdmin();
    await openAddSource();
    await typePath("/media/new-folder");
    await choose(mediaTypesIn(addSource()), "Photos only");

    await click(saveButton());
    await settle();
    expect([flagOf(pathField()), saveButton().disabled, showsIcon(saveButton())]).toEqual(["That folder is already a source.", true, false]);
    expect([pathField().value, mediaTypesIn(addSource()).value]).toEqual(["/media/new-folder", "photos"]);
    expect(openNotices()).toEqual([]);
  });

  it("renames a source in Edit Source, which starts on its folder and keeps it without checking it, saying so", async () => {
    const server = await mountAdmin();
    await openAdmin();

    await click(within(sourceRow("Videos")).getByRole("button", { name: "Edit source Videos" }));
    expect(editName().value).toBe("Videos");
    expect([pathField().value, pathField().disabled, flagOf(pathField())]).toEqual(["/media/videos", false, null]);
    await type(editName(), "  Films ");
    await new Promise((resolve) => setTimeout(resolve, SOURCE_PATH_CHECK_MS + 30));
    await click(saveButton());
    expect(checkedPaths(server)).toEqual([]);
    expect(server.requests("POST", "/api/sources/s1/update").map((call) => call.body)).toEqual([{ rootPath: "/media/videos", displayName: "Films", mediaTypes: "all", contents: "any" }]);
    await waitFor(() => expect(popupsShown()).toContain("Source saved."));
    expect(popupsShown()).not.toContain("Source saved. Refreshing the library…");
    expect(findDialog("Edit Source")).toBeNull();
  });

  it("moves a source to a folder the server passes for it from Edit Source's Path, saying it refreshes the library", async () => {
    const server = await mountAdmin();
    await openAdmin();
    await click(within(sourceRow("Videos")).getByRole("button", { name: "Edit source Videos" }));

    await typePath("/mnt/new-drive/videos");
    expect(server.requests("POST", "/api/sources/check-path").map((call) => call.body)).toEqual([{ rootPath: "/mnt/new-drive/videos", sourceId: "s1" }]);
    expect([flagOf(pathField()), saveButton().disabled]).toEqual([null, false]);
    await click(saveButton());

    expect(server.requests("POST", "/api/sources/s1/update").map((call) => call.body)).toEqual([
      { rootPath: "/mnt/new-drive/videos", displayName: "Videos", mediaTypes: "all", contents: "any" }
    ]);
    await waitFor(() => expect(popupsShown()).toContain("Source saved. Refreshing the library…"));
    expect(findDialog("Edit Source")).toBeNull();
  });

  it("flags each reason the server gives for Edit Source's new path, and an emptied path with the server's sentence, disabling Save until the path is corrected", async () => {
    const reasons: Record<string, string> = {
      "": "Use a full path on the server, starting with /.",
      "/media/phone": "That folder is already a source.",
      "/media/nowhere": "No folder on the server has that path.",
      "/media/empty": "None of this source's files are in that folder."
    };
    const server = serveAdmin(new FakeServer(), { "POST /api/sources/check-path": (call) => json({ message: reasons[call.body.rootPath] ?? null }) });
    await mountAdmin(server);
    await openAdmin();
    await click(within(sourceRow("Videos")).getByRole("button", { name: "Edit source Videos" }));

    for (const [path, reason] of Object.entries(reasons)) {
      await typePath(path);
      expect([path, flagOf(pathField()), saveButton().disabled, showsIcon(saveButton())]).toEqual([path, reason, true, false]);
    }

    // Its own folder again needs no check, and saves.
    const checks = checkedPaths(server).length;
    await typePath("/media/videos");
    expect(checkedPaths(server)).toHaveLength(checks);
    expect([flagOf(pathField()), saveButton().disabled]).toEqual([null, false]);
  });

  it("flags the path with the server's reason when a move is refused on Save, keeping Edit Source open", async () => {
    const refused = "None of this source's files are in that folder.";
    const server = serveAdmin(new FakeServer(), { "POST /api/sources/s1/update": () => json({ error: refused }, 400) });
    await mountAdmin(server);
    await openAdmin();
    await click(within(sourceRow("Videos")).getByRole("button", { name: "Edit source Videos" }));
    await typePath("/mnt/new-drive/videos");

    await click(saveButton());
    await settle();
    expect([flagOf(pathField()), saveButton().disabled, pathField().value]).toEqual([refused, true, "/mnt/new-drive/videos"]);
    expect(editSource().open).toBe(true);
    expect(openNotices()).toEqual([]);
  });

  it("takes Edit Source's Path along when another device moves the source while Path still names its folder, and keeps a path typed since", async () => {
    let videos = "/media/videos";
    const server = serveAdmin(new FakeServer(), {
      "GET /api/library/stats": () => json({ ...LIBRARY, sources: LIBRARY.sources.map((source) => (source.sourceId === "s1" ? { ...source, rootPath: videos } : source)) })
    });
    const page = mountPage({ server });
    await pageReady(server);
    await openAdmin();
    await click(within(sourceRow("Videos")).getByRole("button", { name: "Edit source Videos" }));
    await type(editName(), "Films");

    videos = "/mnt/new-drive/videos";
    emitEvent(page, "sourceUpdated", { source: { id: "s1", rootPath: videos, displayName: "Videos", isEnabled: true, mediaTypes: "all", contents: "any" } });
    await waitFor(() => expect(pathField().value).toBe("/mnt/new-drive/videos"));
    await new Promise((resolve) => setTimeout(resolve, SOURCE_PATH_CHECK_MS + 30));
    expect([checkedPaths(server), flagOf(pathField()), editName().value]).toEqual([[], null, "Films"]);
    await click(saveButton());
    expect(server.requests("POST", "/api/sources/s1/update").map((call) => call.body)).toEqual([
      { rootPath: "/mnt/new-drive/videos", displayName: "Films", mediaTypes: "all", contents: "any" }
    ]);
    await waitFor(() => expect(popupsShown()).toContain("Source saved."));

    // A path typed in Edit Source stays when the source moves again.
    await click(within(sourceRow("Videos")).getByRole("button", { name: "Edit source Videos" }));
    await typePath("/mnt/other/videos");
    videos = "/mnt/third/videos";
    emitEvent(page, "sourceUpdated", { source: { id: "s1", rootPath: videos, displayName: "Videos", isEnabled: true, mediaTypes: "all", contents: "any" } });
    await waitFor(() => expect(sourceRow("Videos").textContent).toContain("/mnt/third/videos"));
    await new Promise((resolve) => setTimeout(resolve, SOURCE_PATH_CHECK_MS + 30));
    await settle();
    expect(pathField().value).toBe("/mnt/other/videos");
  });

  it("checks Edit Source's new path once, though the sources read again after it", async () => {
    const server = serveAdmin(new FakeServer());
    const page = mountPage({ server });
    await pageReady(server);
    await openAdmin();
    await click(within(sourceRow("Videos")).getByRole("button", { name: "Edit source Videos" }));
    await typePath("/mnt/new-drive/videos");

    const reads = server.requests("GET", "/api/library/stats").length;
    emitEvent(page, "sourceStateChanged", { sourceId: "s3", isEnabled: false });
    await waitFor(() => expect(server.requests("GET", "/api/library/stats").length).toBeGreaterThan(reads));
    await new Promise((resolve) => setTimeout(resolve, SOURCE_PATH_CHECK_MS + 30));
    await settle();
    expect(checkedPaths(server)).toEqual(["/mnt/new-drive/videos"]);
  });

  it("disables Edit Source's Save with its reason while a refresh runs and the path names another folder, leaving it for the other fields", async () => {
    const server = serveAdmin(new FakeServer());
    const page = mountPage({ server });
    await pageReady(server);
    await openAdmin();
    emitEvent(page, "refreshStatusChanged", { snapshot: refreshStatus({ isRunning: true, runId: "run-1", currentStage: "sourceRefresh" }) });
    await flush();
    await click(within(sourceRow("Videos")).getByRole("button", { name: "Edit source Videos" }));

    await typePath("/mnt/new-drive/videos");
    expect([flagOf(pathField()), saveButton().disabled, saveButton().title]).toEqual([null, true, "A refresh is running. Change the folder once it finishes."]);
    fireEvent.keyDown(pathField(), { key: "Enter" });
    await settle();
    expect(server.requests("POST", "/api/sources/s1/update")).toEqual([]);

    await typePath("/media/videos");
    await type(editName(), "Films");
    expect(saveButton().disabled).toBe(false);
    await click(saveButton());
    expect(server.requests("POST", "/api/sources/s1/update").map((call) => call.body)).toEqual([{ rootPath: "/media/videos", displayName: "Films", mediaTypes: "all", contents: "any" }]);
  });

  it("says why a move failed in the notice when a refresh starts as it's saved, keeping Edit Source open", async () => {
    const running = "A refresh is running. Change the folder once it finishes.";
    const server = serveAdmin(new FakeServer(), { "POST /api/sources/s1/update": () => json({ error: running }, 409) });
    await mountAdmin(server);
    await openAdmin();
    await click(within(sourceRow("Videos")).getByRole("button", { name: "Edit source Videos" }));
    await typePath("/mnt/new-drive/videos");

    await click(saveButton());
    await waitFor(() => expect(openNotices()).toEqual([`Saving the source failed: ${running}`]));
    expect([flagOf(pathField()), editSource().open]).toEqual([null, true]);
    expect(popupsShown()).not.toContain("Source saved. Refreshing the library…");
  });

  it("says in its row that a source takes only one type, starts Edit Source on it, and saves another that removes nothing without asking", async () => {
    const sources = LIBRARY.sources.map((source) => (source.sourceId === "s1" ? { ...source, mediaTypes: "videos" } : source));
    const server = await mountAdmin(serveAdmin(new FakeServer(), { "GET /api/library/stats": () => json({ ...LIBRARY, sources }) }));
    await openAdmin();

    expect(sourceRow("Videos").textContent).toContain("Videos only");
    expect(sourceRow("Phone backup").textContent).not.toContain("only");
    await click(within(sourceRow("Videos")).getByRole("button", { name: "Edit source Videos" }));
    expect([editName().value, mediaTypesIn(editSource()).value]).toEqual(["Videos", "videos"]);
    await choose(mediaTypesIn(editSource()), "All (Videos and Photos)");
    await click(saveButton());
    expect(server.requests("POST", "/api/sources/s1/update").map((call) => call.body)).toEqual([{ rootPath: "/media/videos", displayName: "Videos", mediaTypes: "all", contents: "any" }]);
    await waitFor(() => expect(popupsShown()).toContain("Source saved. Refreshing the library…"));
    expect(findDialog("Edit Source")).toBeNull();
  });

  it("asks before Edit Source's Save removes items, and Cancel sends nothing and keeps the changes", async () => {
    const server = await mountAdmin();
    await openAdmin();
    await click(within(sourceRow("Phone backup")).getByRole("button", { name: "Edit source Phone backup" }));
    await type(editName(), "Phone videos");
    await choose(mediaTypesIn(editSource()), "Videos only");
    const question = "Remove 230 photos from the library? Their tags, favorites, ratings, and play history will be lost. Their files stay on disk.";

    await click(saveButton());
    expect(buttonIn(dialogWith(question), "Remove").classList.contains("btn-danger")).toBe(true);
    await click(buttonIn(dialogWith(question), "Cancel"));
    expect(server.requests("POST", "/api/sources/s2/update")).toEqual([]);
    expect([editName().value, mediaTypesIn(editSource()).value]).toEqual(["Phone videos", "videos"]);

    await click(saveButton());
    await click(buttonIn(dialogWith(question), "Remove"));
    expect(server.requests("POST", "/api/sources/s2/update").map((call) => call.body)).toEqual([{ rootPath: "/media/phone", displayName: "Phone videos", mediaTypes: "videos", contents: "any" }]);
    await waitFor(() => expect(popupsShown()).toContain("Source saved. Refreshing the library…"));
    expect(findDialog("Edit Source")).toBeNull();
  });

  it("flags an Edit Source name another source has, ignoring case, and disables Save without an icon while it is taken or empty", async () => {
    const server = await mountAdmin();
    await openAdmin();
    await click(within(sourceRow("Videos")).getByRole("button", { name: "Edit source Videos" }));

    await type(editName(), "phone BACKUP");
    expect([flagOf(editName()), saveButton().disabled, showsIcon(saveButton())]).toEqual(["Use a name no other source has.", true, false]);
    await type(editName(), "  ");
    expect([flagOf(editName()), saveButton().disabled, showsIcon(saveButton())]).toEqual([null, true, false]);
    // Its own name, in another case, is no other source's.
    await type(editName(), "VIDEOS");
    expect([flagOf(editName()), saveButton().disabled]).toEqual([null, false]);
    expect(server.requests("POST", "/api/sources/s1/update")).toEqual([]);
  });

  it("removes a source from Edit Source's Remove after a confirmation whose red button says Remove", async () => {
    const server = await mountAdmin();
    await openAdmin();
    await click(within(sourceRow("Videos")).getByRole("button", { name: "Edit source Videos" }));

    await click(buttonIn(editSource(), "Remove"));
    const confirm = dialogWith(REMOVE_VIDEOS);
    expect(buttonIn(confirm, "Remove").classList.contains("btn-danger")).toBe(true);
    await click(buttonIn(confirm, "Cancel"));
    expect(server.requests("POST", "/api/sources/s1/remove")).toEqual([]);
    expect(findDialog("Edit Source")).not.toBeNull();

    await click(buttonIn(editSource(), "Remove"));
    await click(buttonIn(dialogWith(REMOVE_VIDEOS), "Remove"));
    await waitFor(() => expect(popupsShown()).toContain(`Source removed. ${EVERYWHERE}`));
    expect(server.requests("POST", "/api/sources/s1/remove")).toHaveLength(1);
    expect(findDialog("Edit Source")).toBeNull();
  });

  it("offers Disable or Enable, Edit…, and Remove… in a source row's menu, each acting as the switch, Edit, and Remove do, and copies its name or path", async () => {
    const server = await mountAdmin();
    await openAdmin();

    rightClick(sourceRow("Archive").querySelector(".list-row-name")!);
    await flush();
    expect(menuLabels(contextMenuShown()!)).toEqual(new Set(["Enable", "Edit…", "Copy name", "Copy path", "Remove…"]));
    await click(menuItemIn(contextMenuShown()!, "Enable"));
    expect(server.requests("POST", "/api/sources/s3/enabled").map((call) => call.body)).toEqual([{ isEnabled: true }]);

    rightClick(sourceRow("Videos").querySelector(".list-row-name")!);
    await flush();
    expect(menuLabels(contextMenuShown()!)).toEqual(new Set(["Disable", "Edit…", "Copy name", "Copy path", "Remove…"]));
    expect(await copiedBy("Copy name")).toEqual(["Videos"]);
    rightClick(sourceRow("Videos"));
    await flush();
    expect(await copiedBy("Copy path")).toEqual(["/media/videos"]);
    rightClick(sourceRow("Videos"));
    await flush();
    await click(menuItemIn(contextMenuShown()!, "Disable"));
    expect(server.requests("POST", "/api/sources/s1/enabled").map((call) => call.body)).toEqual([{ isEnabled: false }]);

    rightClick(sourceRow("Videos").querySelector(".list-row-name")!);
    await flush();
    await click(menuItemIn(contextMenuShown()!, "Edit…"));
    expect(editName().value).toBe("Videos");
    await click(buttonIn(editSource(), "Cancel"));

    rightClick(sourceRow("Videos").querySelector(".list-row-name")!);
    await flush();
    await click(menuItemIn(contextMenuShown()!, "Remove…"));
    await click(buttonIn(dialogWith(REMOVE_VIDEOS), "Remove"));
    await waitFor(() => expect(popupsShown()).toContain(`Source removed. ${EVERYWHERE}`));
    expect(server.requests("POST", "/api/sources/s1/remove")).toHaveLength(1);
  });

  it("refreshes every source from one Refresh sources, disabled while a refresh runs", async () => {
    const server = serveAdmin(new FakeServer());
    const page = mountPage({ server });
    await pageReady(server);
    await openAdmin();

    const refresh = refreshButton();
    expect(within(byId("admin-card-sources")).getAllByRole("button", { name: /Refresh/ })).toEqual([refresh]);
    expect(refresh.title).toBe("Refresh sources");
    await click(refresh);
    expect(server.requests("POST", "/api/refresh/start").map((call) => call.body)).toEqual([undefined]);

    emitEvent(page, "refreshStatusChanged", { snapshot: refreshStatus({ isRunning: true, runId: "run-1", currentStage: "sourceRefresh" }) });
    await flush();
    expect([refresh.disabled, refresh.title]).toEqual([true, "A refresh is running."]);
  });

  it("says the server runs without a library on Refresh sources and Add source, and lists no sources", async () => {
    const server = serveAdmin(new FakeServer(), { "GET /control/status": () => json(controlStatus({ libraryState: "newer", libraryMessage: "Newer catalog." })) });
    await mountAdmin(server);
    await openAdmin();

    expect([refreshButton().disabled, refreshButton().title]).toEqual([true, "Running without a library."]);
    expect([addSourceButton().disabled, addSourceButton().title]).toEqual([true, "Running without a library."]);
    expect(sourceNames()).toEqual([]);
  });

  it("asks for the control token again when a source change finds the control session ended", async () => {
    let session = true;
    const server = serveAdmin(new FakeServer(), {
      "GET /control/access": () => (session ? status(204) : json({ error: "Unauthorized" }, 401))
    });
    server.on("POST", "/api/sources/s1/enabled", () =>
      session ? json({ id: "s1", rootPath: "/media/videos", isEnabled: false, mediaTypes: "all", contents: "any" }) : json({ error: "Admin needs the control token.", code: "control_token_required" }, 403)
    );
    await mountAdmin(server);
    await openAdmin();

    session = false;
    await click(switchOf("Videos"));
    await waitFor(() => expect(tokenPrompt()).not.toBeNull());
    expect(openNotices()).toEqual([]);
  });

  it("reads the sources again on another admin's source change and when a refresh finishes, while it shows", async () => {
    let names = ["Videos", "Phone backup", "Archive"];
    const server = serveAdmin(new FakeServer(), {
      "GET /api/library/stats": () => json({ ...LIBRARY, sources: LIBRARY.sources.map((source, i) => ({ ...source, displayName: names[i] })) })
    });
    const page = mountPage({ server });
    await pageReady(server);
    await openAdmin();

    const events: Array<[string, unknown]> = [
      ["sourceAdded", { source: { id: "s4", rootPath: "/media/new", displayName: null, isEnabled: true, mediaTypes: "all", contents: "any" } }],
      ["sourceUpdated", { source: { id: "s1", rootPath: "/media/videos", displayName: "Films", isEnabled: true, mediaTypes: "videos", contents: "any" } }],
      ["sourceStateChanged", { sourceId: "s1", isEnabled: false }],
      ["sourceRemoved", { sourceId: "s4" }],
      ["refreshStatusChanged", { snapshot: refreshStatus({ runId: "run-1", completedUtc: "2026-11-28T12:00:00Z" }) }]
    ];
    for (const [i, [event, payload]] of events.entries()) {
      names = [`Videos ${i}`, "Phone backup", "Archive"];
      emitEvent(page, event, payload);
      await waitFor(() => expect([event, sourceNames().includes(`Videos ${i}`)]).toEqual([event, true]));
    }
  });
});

let emitted = 0;

function emitEvent(page: MountedPage, eventType: string, payload: unknown): void {
  emitted += 1;
  page.stream().emit(eventType, emitted, payload);
}
