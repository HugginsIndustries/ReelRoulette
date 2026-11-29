// @vitest-environment happy-dom
import { fireEvent, screen, waitFor } from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { STATUS_POLL_MS, UPDATE_POLL_MS } from "../../admin/admin";
import {
  buttonIn,
  click,
  CONTROL_TOKEN,
  continueButton,
  contextMenuShown,
  dialogWith,
  FakeServer,
  findDialog,
  flush,
  json,
  mountPage,
  nextFrame,
  openNotices,
  pageReady,
  popupsShown,
  randomAnswer,
  resetPage,
  rightClick,
  serveControlFromAnotherMachine,
  settle,
  status,
  stubClipboard,
  stubElementProperty,
  tokenPrompt,
  typeToken,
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
    testing: TESTING_OFF,
    libraryState: "ready",
    libraryMessage: null,
    ...overrides
  };
}

const TESTING_OFF = {
  testingModeEnabled: false,
  forceApiVersionMismatch: false,
  forceCapabilityMismatch: false,
  forceApiUnavailable: false,
  forceMediaMissing: false,
  forceSseDisconnect: false,
  lastUpdatedUtc: "2026-11-28T08:00:00Z"
};

const WEB_SETTINGS = { enabled: false, port: 45123, bindOnLan: true, mdnsEnabled: true, lanHostname: "reel", authMode: "Off", sharedToken: "b7e1-29fa" };
const CONTROL_SETTINGS = { adminAuthMode: "TokenRequired", adminSharedToken: "5c2f-81aa-9e04", devChannelEnabled: false };

function updateStatus(phase: string, targetVersion: string | null = null, velopackInstalled = true) {
  return { phase, runningVersion: "0.15.0", targetVersion, message: "", velopackInstalled };
}

const LIBRARY = {
  global: { totalVideos: 1000, totalPhotos: 234, totalMedia: 1234, favorites: 0, blacklisted: 0, uniquePlayedMedia: 0, neverPlayedMedia: 0, totalPlays: 0, videosWithAudio: 0, videosWithoutAudio: 0, baselineLoudnessLufs: -18 },
  sources: [
    { sourceId: "s1", isEnabled: true, totalMedia: 1000 },
    { sourceId: "s2", isEnabled: true, totalMedia: 234 },
    { sourceId: "s3", isEnabled: false, totalMedia: 50 }
  ]
};

/** Answers admin's control routes as the server machine's server does, each replaceable with `routes`. */
function serveAdmin(server: FakeServer, routes: Record<string, Reply> = {}): FakeServer {
  const defaults: Record<string, Reply> = {
    "GET /control/access": () => status(204),
    "GET /control/status": () => json(controlStatus()),
    "GET /control/update/status": () => json(updateStatus("upToDate")),
    "GET /api/web-runtime/settings": () => json(WEB_SETTINGS),
    "POST /api/web-runtime/settings": (call) => json(call.body),
    "GET /control/settings": () => json(CONTROL_SETTINGS),
    "POST /control/settings": (call) => json({ settings: call.body, result: { accepted: true, restartRequired: false, message: "Applied. No restart required.", errors: [] } }),
    "GET /control/startup": () => json({ supported: true, launchServerOnStartup: true, message: "Launch Server on Startup is enabled." }),
    "POST /control/startup": (call) => json({ accepted: true, supported: true, launchServerOnStartup: call.body.launchServerOnStartup, message: "Saved." }),
    "GET /control/testing": () => json(TESTING_OFF),
    "POST /control/testing/update": (call) => json({ accepted: true, message: "Testing state updated.", state: { ...TESTING_OFF, ...call.body } }),
    "POST /control/testing/reset": () => json({ accepted: true, message: "Testing scenario flags reset.", state: TESTING_OFF }),
    "POST /control/update/check": () => json({ ...updateStatus("updateAvailable", "0.15.1"), accepted: true, message: "Update available: 0.15.1." }),
    "POST /control/restart": () => json({ accepted: true, message: "Restart scheduled." }),
    "POST /control/stop": () => json({ accepted: true, message: "Stop scheduled." }),
    "GET /api/library/stats": () => json(LIBRARY)
  };
  for (const [route, reply] of Object.entries({ ...defaults, ...routes })) {
    const [method, path] = route.split(" ") as [string, string];
    server.on(method, path, reply);
  }
  return server;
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

/** Mounts the page against `server` and waits until it has found the server ready. */
async function mountAdmin(server = serveAdmin(new FakeServer())): Promise<FakeServer> {
  mountPage({ server });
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

describe("admin section", () => {
  it("opens from the header's admin icon, always shown, as a full-page view whose header has no profile button", async () => {
    const server = serveAdmin(new FakeServer());
    mountPage({ server });
    // Before the profiles load, so before the profile button shows.
    expect(byId("admin-btn").getAttribute("aria-label")).toBe("Admin");
    await pageReady(server);
    await waitFor(() => expect(document.getElementById("profile-btn")).not.toBeNull());

    await openAdmin();
    const view = adminView()!;
    expect(view.classList.contains("admin-view")).toBe(true);
    expect(view.querySelector("h2")?.textContent).toBe("Admin");
    expect(screen.getByRole("tab", { name: "Manage" }).getAttribute("aria-selected")).toBe("true");
    expect(document.getElementById("admin-notify-btn")).not.toBeNull();
    // No panel tab opened for it.
    expect(document.querySelector(".side-panel.is-open, #panel.is-open")).toBeNull();
    expect(document.getElementById("profile-btn")).toBeNull();
    expect(document.getElementById("admin-btn")).toBeNull();
    expect(document.querySelector(".top-bar-page")?.textContent).toBe("Admin");
    // It names no profile in its requests.
    expect(server.calls.filter((call) => call.path.startsWith("/control") || call.path === "/api/library/stats" || call.path === "/api/web-runtime/settings").every((call) => !call.url.includes("profileId"))).toBe(true);

    await click(byId("admin-back"));
    expect(adminView()).toBeNull();
    expect(document.getElementById("profile-btn")).not.toBeNull();
    expect(document.getElementById("admin-btn")).not.toBeNull();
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

    await click(byId("admin-back"));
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

  it("shows the server's version, how long it has run, and the library's items in its enabled sources", async () => {
    const server = await mountAdmin();
    await openAdmin();

    expect(byId("admin-version").textContent).toBe("0.15.0");
    expect(byId("admin-running-for").textContent).toBe("3 days, 4 hours");
    expect(byId("admin-library").textContent).toBe(`${(1234).toLocaleString()} items in 2 sources`);
    for (const [method, path] of [
      ["GET", "/control/status"],
      ["GET", "/control/update/status"],
      ["GET", "/api/web-runtime/settings"],
      ["GET", "/control/settings"],
      ["GET", "/control/startup"],
      ["GET", "/control/testing"],
      ["GET", "/api/library/stats"]
    ] as const) {
      expect([path, server.requests(method, path).length > 0]).toEqual([path, true]);
    }
    expect(byId<HTMLInputElement>("admin-web-port").value).toBe("45123");
    expect(byId<HTMLInputElement>("admin-web-host").value).toBe("reel");
    expect(byId<HTMLInputElement>("admin-web-remote").checked).toBe(true);
    expect(byId<HTMLInputElement>("admin-web-auth-off").checked).toBe(true);
  });

  it("says the server runs without a library on its Library line, and asks for no library totals", async () => {
    const server = serveAdmin(new FakeServer(), {
      "GET /control/status": () => json(controlStatus({ libraryState: "newer", libraryMessage: "The catalog was saved by a newer version of ReelRoulette." }))
    });
    await mountAdmin(server);
    // The player's loudness baseline reads the totals as the page starts.
    await settle();
    const before = server.requests("GET", "/api/library/stats").length;
    await openAdmin();

    expect(byId("admin-library").textContent).toBe("None (newer catalog version)");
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

describe("admin settings", () => {
  it("saves web access, sending back Enable Web UI as it was read", async () => {
    const server = await mountAdmin();
    await openAdmin();

    await type(byId("admin-web-port"), "45200");
    await click(byId("admin-web-auth-token"));
    await click(byId("admin-web-save"));
    expect(server.requests("POST", "/api/web-runtime/settings").map((call) => call.body)).toEqual([
      { enabled: false, port: 45200, bindOnLan: true, mdnsEnabled: true, lanHostname: "reel", authMode: "TokenRequired", sharedToken: "b7e1-29fa" }
    ]);
    await waitFor(() => expect(popupsShown()).toContain("Web access settings saved. Port and remote connection changes apply at the server's next start."));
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
    expect(findDialog("Change the control token? Other machines will be signed out and need the new token to open admin.")).toBeNull();
    expect(server.requests("POST", "/control/settings").map((call) => call.body)).toEqual([{ adminAuthMode: "TokenRequired", adminSharedToken: "5c2f-81aa-9e04", devChannelEnabled: false }]);
    await waitFor(() => expect(popupsShown()).toContain("Control settings saved."));

    await type(byId("admin-control-token"), "new-token-1");
    await click(byId("admin-control-save"));
    const confirm = dialogWith("Change the control token? Other machines will be signed out and need the new token to open admin.");
    const change = buttonIn(confirm, "Change Token");
    expect(change.classList.contains("btn-danger")).toBe(true);
    expect(document.activeElement).toBe(buttonIn(confirm, "Cancel"));
    await click(buttonIn(confirm, "Cancel"));
    expect(server.requests("POST", "/control/settings")).toHaveLength(1);

    await click(byId("admin-control-save"));
    await click(buttonIn(dialogWith("Change the control token? Other machines will be signed out and need the new token to open admin."), "Change Token"));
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

describe("admin testing suite", () => {
  it("disables the scenarios until testing mode is on, and applies them with it", async () => {
    const server = await mountAdmin();
    await openAdmin();

    const scenario = document.querySelector<HTMLInputElement>('#admin-testing-scenarios input[data-flag="forceSseDisconnect"]')!;
    expect([scenario.disabled, scenario.closest("label")?.title]).toEqual([true, "Turn on Testing mode first."]);
    await click(byId("admin-testing-mode"));
    expect(scenario.disabled).toBe(false);
    await click(scenario);
    await click(byId("admin-testing-apply"));
    expect(server.requests("POST", "/control/testing/update").map((call) => call.body)).toEqual([
      { testingModeEnabled: true, forceApiVersionMismatch: false, forceCapabilityMismatch: false, forceApiUnavailable: false, forceMediaMissing: false, forceSseDisconnect: true }
    ]);
    await waitFor(() => expect(popupsShown()).toContain("Testing state applied."));

    // Testing mode off sends only that, which the server takes as clearing the scenarios.
    await click(byId("admin-testing-mode"));
    await click(byId("admin-testing-apply"));
    expect(server.requests("POST", "/control/testing/update")[1]!.body).toEqual({ testingModeEnabled: false });

    await click(byId("admin-testing-reset"));
    expect(server.requests("POST", "/control/testing/reset")).toHaveLength(1);
    await waitFor(() => expect(popupsShown()).toContain("Scenario flags reset."));
  });
});

describe("admin activity", () => {
  it("shows connected clients with their operating system, type, address, and connection time, and the counts, without session ids", async () => {
    const writeText = stubClipboard();
    await mountAdmin();
    await openAdmin();

    await click(screen.getByRole("tab", { name: "Activity" }));
    expect(screen.getByRole("tab", { name: "Activity" }).getAttribute("aria-selected")).toBe("true");
    // Each time reads "HH:MM" for today and "MM-DD HH:MM" for another day, as the model's tests show.
    const rows = [...byId("admin-client-list").querySelectorAll(".list-row")].map((row) => [row.querySelector(".list-row-name")?.textContent, row.querySelector(".list-row-detail")?.textContent]);
    expect(rows).toEqual([
      ["web-3f9c2e81 · Windows", expect.stringMatching(/^web · 192\.168\.1\.20 · connected (\d\d-\d\d )?\d\d:\d\d$/)],
      ["web-a71d09c4 · iOS", expect.stringMatching(/^mobile-web · 192\.168\.1\.31 · connected (\d\d-\d\d )?\d\d:\d\d$/)]
    ]);
    expect(byId("admin-card-clients").textContent).not.toContain("session-secret");
    expect([...byId("admin-client-counts").querySelectorAll(".chip")].map((chip) => chip.textContent)).toEqual(["API sessions: 3", "Control sessions: 1", "Event streams: 2"]);
    expect(byId("admin-events-in").textContent).toMatch(/GET \/api\/library\/stats$/);
    expect(byId("admin-events-out").textContent).toMatch(/ itemStateChanged$/);

    await click(byId("admin-clients-copy"));
    await waitFor(() => expect(popupsShown()).toContain("Client list copied."));
    expect(writeText.mock.calls[0]![0]).toContain("web-3f9c2e81 · Windows — web · 192.168.1.20");
    expect(writeText.mock.calls[0]![0]).not.toContain("session-secret");
  });

  it("jumps to a Manage card from its link", async () => {
    await mountAdmin();
    await openAdmin();

    const scroll = vi.fn();
    stubElementProperty(byId("admin-card-control"), "scrollIntoView", scroll);
    await click(document.querySelector('.admin-nav button[data-card="control"]')!);
    expect(scroll).toHaveBeenCalledTimes(1);
  });
});

describe("admin notifications and menus", () => {
  it("opens the bell's list from its bar, inside admin, and Escape closes the list before admin", async () => {
    await mountAdmin();
    await openAdmin();

    await click(byId("admin-notify-btn"));
    const list = byId("notify-list");
    expect(list.hidden).toBe(false);
    expect(adminView()!.contains(list)).toBe(true);
    fireEvent.keyDown(list, { key: "Escape" });
    await flush();
    expect(byId("notify-list").hidden).toBe(true);
    expect(adminView()).not.toBeNull();

    fireEvent.keyDown(byId("admin-back"), { key: "Escape" });
    await flush();
    expect(adminView()).toBeNull();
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
    displayName: "holiday clip.mp4",
    mediaType: "video",
    durationSeconds: 65,
    mediaUrl: "/api/media/item-video?token=t",
    isFavorite: false,
    isBlacklisted: false
  };

  async function playWithAutoPause(mode: "always" | "responsive" | "never"): Promise<HTMLVideoElement> {
    localStorage.setItem("rr_device.panel.autoPause", JSON.stringify(mode));
    const server = serveAdmin(new FakeServer().playsItems(VIDEO_ITEM));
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
      await click(byId("admin-back"));
      expect(video.paused).toBe(false);
    });
  }

  it("keeps playback going under Never", async () => {
    const video = await playWithAutoPause("never");
    await openAdmin();
    expect(video.paused).toBe(false);
    await click(byId("admin-back"));
    expect(video.paused).toBe(false);
  });

  it("leaves a video the user paused paused as admin closes", async () => {
    const video = await playWithAutoPause("always");
    await click(screen.getByRole("button", { name: "Play/Pause" }));
    expect(video.paused).toBe(true);
    await openAdmin();
    await click(byId("admin-back"));
    expect(video.paused).toBe(true);
  });
});

describe("admin Edit Layout", () => {
  const LAYOUT_KEY = "rr_device.admin.layout";
  /**
   * Each card's height as measured, the Testing suite's with its list at its least, 190 px, which rounds up to 10 steps,
   * 200 px.
   */
  const HEIGHTS: Record<string, number> = { server: 300, web: 520, control: 280, testing: 190 };
  const WIDTH = 1950;
  // Five columns of 380.4 px with 12 px gaps.
  const LEFTS = [0, 392.4, 784.8, 1177.2, 1569.6];

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function card(key: string): HTMLElement {
    return byId(`admin-card-${key}`);
  }

  /** Gives Manage a layout size, which happy-dom doesn't compute: the grid's width, each card's height, and boxes. */
  function stubManageLayout(): void {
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
    stubManageLayout();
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

  function jumpLinks(): string[] {
    return [...document.querySelectorAll<HTMLElement>(".admin-nav button")].map((link) => link.dataset.card ?? "");
  }

  it("turns editing on and off from its icon button on Manage, with its strip, and ends it on Activity and on leaving", async () => {
    await mountAdmin();
    await openAdmin();

    const button = byId("admin-edit-layout");
    expect([button.textContent, button.title]).toEqual(["edit", "Edit layout"]);
    expect(document.getElementById("admin-edit-strip")).toBeNull();
    await edit();
    expect([byId("admin-edit-layout").textContent, byId("admin-edit-layout").title]).toEqual(["check", "Done"]);
    expect(document.getElementById("admin-edit-strip")).not.toBeNull();
    expect(card("testing").querySelector(".resize-handle")).not.toBeNull();
    // Only list cards resize.
    expect(card("server").querySelector(".resize-handle")).toBeNull();

    await click(screen.getByRole("tab", { name: "Activity" }));
    expect(document.getElementById("admin-edit-layout")).toBeNull();
    await click(screen.getByRole("tab", { name: "Manage" }));
    expect(document.getElementById("admin-edit-strip")).toBeNull();

    await edit();
    await click(byId("admin-back"));
    await openAdmin();
    expect(document.getElementById("admin-edit-strip")).toBeNull();
  });

  it("lays the cards out in the default order, each into the shortest column, until they are arranged", async () => {
    await mountAdmin();
    await openForLayout();
    await edit();

    expect(spotOf("server")).toEqual([LEFTS[0], 0]);
    expect(spotOf("web")).toEqual([LEFTS[1], 0]);
    expect(spotOf("control")).toEqual([LEFTS[2], 0]);
    expect(spotOf("testing")).toEqual([LEFTS[3], 0]);
    // The Testing suite's default height, 17 steps, more than its least.
    expect(card("testing").style.height).toBe("340px");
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
    expect(spotOf("web")).toEqual([LEFTS[1], 0]);
    expect(spotOf("control")).toEqual([LEFTS[2], 0]);
    expect(spotOf("testing")).toEqual([LEFTS[3], 0]);
    const spot = document.querySelector<HTMLElement>(".drop-spot")!;
    expect([spot.hidden, spot.classList.contains("is-bar"), spot.style.left, spot.style.top]).toEqual([false, false, `${LEFTS[1]}px`, "532px"]);
    await release(500, 401);

    // The emptied column goes on the drop.
    expect(saved()).toEqual({ columns: [["web", "server"], ["control"], ["testing"]], heights: { testing: 17 } });
    expect(spotOf("web")).toEqual([LEFTS[0], 0]);
    expect(spotOf("server")).toEqual([LEFTS[0], 532]);
    expect(spotOf("control")).toEqual([LEFTS[1], 0]);
    expect(jumpLinks()).toEqual(["web", "server", "control", "testing"]);
    expect(spot.hidden).toBe(true);
  });

  it("makes a new column where a card is dropped between two columns, or past the last", async () => {
    await mountAdmin();
    await openForLayout();
    await edit();

    // Near Server's right side, inside its column, is between the first two columns.
    await press(card("testing"), 1200, 100);
    await moveTo(360, 100);
    await moveTo(360, 101);
    expect(document.querySelector(".drop-spot")!.classList.contains("is-bar")).toBe(true);
    await release(360, 101);
    expect((saved() as { columns: string[][] }).columns).toEqual([["server"], ["testing"], ["web"], ["control"]]);

    await press(card("server"), 100, 100);
    await moveTo(1700, 50);
    await moveTo(1700, 51);
    await release(1700, 51);
    expect((saved() as { columns: string[][] }).columns).toEqual([["testing"], ["web"], ["control"], ["server"]]);
  });

  it("closes up the dragged card's own column behind it while it is dragged", async () => {
    localStorage.setItem(LAYOUT_KEY, JSON.stringify({ columns: [["server", "web"], ["control"], ["testing"]], heights: { testing: 17 } }));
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
    localStorage.setItem(LAYOUT_KEY, JSON.stringify({ columns: [["server", "web"], ["control"], ["testing"]], heights: { testing: 17 } }));
    await mountAdmin();
    await openForLayout();
    await edit();
    expect(jumpLinks()).toEqual(["server", "web", "control", "testing"]);

    await press(card("web"), 100, 400);
    await moveTo(100, 50);
    await moveTo(100, 51);
    await release(100, 51);
    expect((saved() as { columns: string[][] }).columns).toEqual([["web", "server"], ["control"], ["testing"]]);
    expect(spotOf("web")).toEqual([LEFTS[0], 0]);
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
    expect((saved() as { columns: string[][] }).columns).toEqual([["web", "server"], ["control"], ["testing"]]);
  });

  it("resizes a list card by its bottom edge in steps, no shorter than its other contents with a little of its list", async () => {
    await mountAdmin();
    await openForLayout();
    await edit();

    // 107 px is five steps and a bit, which rounds to five.
    const handle = card("testing").querySelector(".resize-handle")!;
    await press(handle, 1300, 335);
    await moveTo(1300, 442);
    await release(1300, 442);
    expect(card("testing").style.height).toBe("440px");
    expect(saved()).toEqual({ columns: [["server"], ["web"], ["control"], ["testing"]], heights: { testing: 22 } });

    await press(card("testing").querySelector(".resize-handle")!, 1300, 435);
    await moveTo(1300, -200);
    await release(1300, -200);
    expect(card("testing").style.height).toBe("200px");
    expect((saved() as { heights: Record<string, number> }).heights).toEqual({ testing: 10 });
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
    expect(jumpLinks()).toEqual(["server", "web", "control", "testing"]);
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
    await openAdmin();
    expect(jumpLinks()).toEqual(["web", "server", "control", "testing"]);
  });

  /** A page load: the page goes and comes back with this device's storage as it was. */
  function resetPageKeepingStorage(): void {
    const kept = Object.entries(localStorage);
    resetPage();
    for (const [key, value] of kept) localStorage.setItem(key, value);
  }
});

