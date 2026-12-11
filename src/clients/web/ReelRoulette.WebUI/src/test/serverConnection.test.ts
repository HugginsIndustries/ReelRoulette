// @vitest-environment happy-dom
// happy-dom loads the stylesheets of a page its DOMParser parses, which a browser doesn't, and logs that it can't.
// @vitest-environment-options {"settings": {"handleDisabledFileLoadingAsSuccess": true}}
import { afterEach, describe, expect, it, vi } from "vitest";
import type { NotifyRequest } from "../notifications/notifications";
import { createAppApi } from "../state/appApi";
import { createAppStore } from "../state/appStore";
import { SSE_QUIET_RECONNECT_MS } from "../events/sseClient";
import { REFRESH_GATHER_MS } from "../state/coalescedRefresh";
import { createDeviceStore } from "../state/deviceStore";
import { createPlayerIndicator } from "../state/lastingStates";
import { createServerConnection, VERSION_CHECK_TIMEOUT_MS, VERSION_RECHECK_MS } from "../state/serverConnection";
import { webUiBuildOfHtml, type WebUiBuild } from "../state/webUiBuild";
import type { RefreshKeptSource } from "../types/serverContracts";
import { refreshStatus } from "./refreshStatus";
import { enterProfile, MAIN_PROFILE, profileState, profileValues, TRAVEL_PROFILE } from "./profileFixtures";
import { PAIRING_TOKEN_WRONG } from "./serverReasons";
import { VERSION_ANSWER } from "./versionAnswer";

class FakeSource {
  onopen: ((ev: Event) => unknown) | null = null;
  onerror: ((ev: Event) => unknown) | null = null;
  closed = false;
  private readonly handlers = new Map<string, (event: MessageEvent<string>) => void>();

  constructor(readonly url: string) {}

  addEventListener(type: string, listener: (event: MessageEvent<string>) => void): void {
    this.handlers.set(type, listener);
  }

  close(): void {
    this.closed = true;
  }

  emit(eventType: string, revision: number, payload: unknown): void {
    this.handlers.get(eventType)?.({ data: JSON.stringify({ revision, eventType, payload }) } as MessageEvent<string>);
  }

  ping(): void {
    this.handlers.get("ping")?.({ data: "{}" } as MessageEvent<string>);
  }
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

type Route = (init?: RequestInit) => Response | Promise<Response>;

/** A reply the test answers later, for a request the page is waiting on. */
function deferredReply() {
  const answers: Array<(response: Response) => void> = [];
  return {
    reply: (() => new Promise<Response>((resolve) => answers.push(resolve))) as Route,
    pending: () => answers.length,
    answer(response: Response) {
      answers.shift()!(response);
    }
  };
}

const NO_LIBRARY_MESSAGE = "The library was made by a newer version of ReelRoulette.";

function setup(routes: Record<string, Route> = {}, pairToken?: string, pageBuild?: WebUiBuild | null) {
  const requests: string[] = [];
  const replies: Record<string, Route> = {
    "GET /api/version": () => json(VERSION_ANSWER),
    "GET /api/presets": () => json([{ id: "p1", kind: "filter", name: "Favorites", filterState: { favoritesMode: "only" } }]),
    "POST /api/logs/client": () => new Response(null, { status: 204 }),
    ...routes
  };
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const key = `${init?.method || "GET"} ${new URL(String(input)).pathname}`;
    requests.push(key);
    return (await replies[key]?.(init)) ?? new Response("{}", { status: 404 });
  }) as typeof fetch;
  const sources: FakeSource[] = [];
  const pageWindow = Object.assign(new EventTarget(), {
    document: Object.assign(new EventTarget(), { visibilityState: "visible" })
  });
  const api = createAppApi("http://localhost:51301", {
    fetch: fetchImpl,
    onUnauthorized: () => {
      store.pairingRequired.value = true;
    }
  });
  /** The texts relayed without a message, as the normal states and the errors shown in place are. */
  const statuses: string[] = [];
  const relayed: string[] = [];
  const store = createAppStore({
    identity: { clientId: "client-1", sessionId: "session-1", clientType: "web", deviceName: "Web Browser" },
    device: createDeviceStore(null),
    values: profileValues().values,
    relay: (_level, message) => relayed.push(message)
  });
  enterProfile(store);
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
  const notices: string[] = [];
  const dialogs = {
    async notice(message: string) {
      notices.push(message);
    }
  };
  const connection = createServerConnection({
    sseUrl: "http://localhost:51301/api/events",
    pairToken,
    store,
    api,
    dialogs,
    notifications,
    createEventSource: (url) => {
      const source = new FakeSource(url);
      sources.push(source);
      return source;
    },
    window: pageWindow as unknown as Window,
    pageBuild
  });
  const count = (request: string) => requests.filter((made) => made === request).length;
  return { store, connection, requests, sources, statuses, notified, notices, relayed, pageWindow, count };
}

afterEach(() => {
  vi.useRealTimers();
});

async function settle(): Promise<void> {
  for (let i = 0; i < 5; i++) {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
}

describe("createServerConnection", () => {
  it("checks the version, opens the event stream, and once the server is ready tells listeners and loads presets", async () => {
    const { store, connection, requests, sources, statuses } = setup();
    const ready = vi.fn();
    connection.on("serverReady", ready);

    connection.start();
    expect(statuses).toEqual(["Ready"]);
    expect(sources).toHaveLength(1);
    expect(sources[0]!.url).toContain("clientId=client-1");
    await settle();

    // The presets wait for the check, since a server without a library can't give them.
    expect(requests.filter((request) => request !== "POST /api/logs/client")).toEqual(["GET /api/version", "GET /api/presets"]);
    expect(statuses).toEqual(["Ready", "Server ready"]);
    expect(ready).toHaveBeenCalledTimes(1);
    expect(store.presetMenu.value.entries.map((entry) => entry.label)).toEqual(["Default", "Favorites"]);
  });

  it("passes item, bulk item, metadata, removal, playback, resume position, tag, tag catalog, and source events on, and a finished refresh once per run", async () => {
    const { connection, sources } = setup();
    const received: Array<[string, unknown]> = [];
    connection.on("itemStateChanged", (payload) => received.push(["itemStateChanged", payload]));
    connection.on("playbackRecorded", (payload) => received.push(["playbackRecorded", payload]));
    connection.on("itemTagsChanged", (payload) => received.push(["itemTagsChanged", payload]));
    connection.on("tagCatalogChanged", (payload) => received.push(["tagCatalogChanged", payload]));
    connection.on("sourceStateChanged", (payload) => received.push(["sourceStateChanged", payload]));
    connection.on("refreshCompleted", () => received.push(["refreshCompleted", null]));
    connection.on("bulkItemStateChanged", (payload) => received.push(["bulkItemStateChanged", payload]));
    connection.on("bulkItemRatingChanged", (payload) => received.push(["bulkItemRatingChanged", payload]));
    connection.on("itemsRemoved", (payload) => received.push(["itemsRemoved", payload]));
    connection.on("sourceAdded", (payload) => received.push(["sourceAdded", payload]));
    connection.on("sourceUpdated", (payload) => received.push(["sourceUpdated", payload]));
    connection.on("sourceRemoved", (payload) => received.push(["sourceRemoved", payload]));
    connection.on("itemMetadataChanged", (payload) => received.push(["itemMetadataChanged", payload]));
    connection.on("resumePositionChanged", (payload) => received.push(["resumePositionChanged", payload]));
    connection.start();
    await settle();

    const stream = sources[0]!;
    stream.emit("itemStateChanged", 1, { itemId: "a" });
    stream.emit("playbackRecorded", 2, { itemId: "b" });
    stream.emit("itemTagsChanged", 3, { resolvedItemIds: ["c"] });
    stream.emit("tagCatalogChanged", 4, { reason: "deleteTag", categories: [], tags: [], merges: [] });
    stream.emit("sourceStateChanged", 5, { sourceId: "source-1", isEnabled: false });
    const finished = { snapshot: refreshStatus({ runId: "run-1", completedUtc: "2026-10-07T00:00:00Z" }) };
    stream.emit("refreshStatusChanged", 6, finished);
    stream.emit("refreshStatusChanged", 7, finished);
    const bulkState = { flag: "favorite", value: true, count: 1, items: [], clientId: null };
    const bulkRating = { rating: 2, count: 1, items: [], clientId: null };
    stream.emit("bulkItemStateChanged", 8, bulkState);
    stream.emit("bulkItemRatingChanged", 9, bulkRating);
    stream.emit("itemsRemoved", 10, { itemIds: ["d"] });
    const added = { source: { id: "source-2", rootPath: "/media/new", displayName: "new", isEnabled: true } };
    const renamed = { source: { id: "source-2", rootPath: "/media/new", displayName: "New", isEnabled: true } };
    stream.emit("sourceAdded", 11, added);
    stream.emit("sourceUpdated", 12, renamed);
    stream.emit("sourceRemoved", 13, { sourceId: "source-2" });
    const metadata = { items: [{ itemId: "e", sourceId: "source-1", metadata: { title: "Rooftop", releaseDate: "2019-06-01" } }], clientId: null };
    stream.emit("itemMetadataChanged", 14, metadata);
    const place = { itemId: "f", position: { positionSeconds: 30, durationSeconds: 120 } };
    stream.emit("resumePositionChanged", 15, place);

    expect(received).toEqual([
      ["itemStateChanged", { itemId: "a" }],
      ["playbackRecorded", { itemId: "b" }],
      ["itemTagsChanged", { resolvedItemIds: ["c"] }],
      ["tagCatalogChanged", { reason: "deleteTag", categories: [], tags: [], merges: [] }],
      ["sourceStateChanged", { sourceId: "source-1", isEnabled: false }],
      ["refreshCompleted", null],
      ["bulkItemStateChanged", bulkState],
      ["bulkItemRatingChanged", bulkRating],
      ["itemsRemoved", { itemIds: ["d"] }],
      ["sourceAdded", added],
      ["sourceUpdated", renamed],
      ["sourceRemoved", { sourceId: "source-2" }],
      ["itemMetadataChanged", metadata],
      ["resumePositionChanged", place]
    ]);
  });

  it("passes on the sources a refresh kept once its source stage has finished, and again only when a run's list changes", async () => {
    const { connection, sources } = setup();
    const kept: unknown[] = [];
    connection.on("refreshKeptSources", (keptSources) => kept.push(keptSources));
    connection.start();
    await settle();

    const stream = sources[0]!;
    const status = (runId: string, isRunning: boolean, sourceDone: boolean, keptSources: RefreshKeptSource[]) => ({
      snapshot: refreshStatus({
        isRunning,
        runId,
        currentStage: sourceDone ? "videoProbe" : "sourceRefresh",
        keptSources,
        stages: { sourceRefresh: { percent: sourceDone ? 100 : 50, isComplete: sourceDone } }
      })
    });
    const first = { sourceId: "src-a", itemCount: 2 };
    const second = { sourceId: "src-b", itemCount: 5 };
    stream.emit("refreshStatusChanged", 1, status("run-1", true, false, [first]));
    stream.emit("refreshStatusChanged", 2, status("run-1", true, false, [first, second]));
    expect(kept).toEqual([]);

    stream.emit("refreshStatusChanged", 3, status("run-1", true, true, [first, second]));
    stream.emit("refreshStatusChanged", 4, status("run-1", false, true, [first, second]));
    stream.emit("refreshStatusChanged", 5, status("run-2", true, true, []));
    stream.emit("refreshStatusChanged", 6, status("run-2", false, true, [first]));
    expect(kept).toEqual([
      [{ sourceId: "src-a", itemCount: 2 }, { sourceId: "src-b", itemCount: 5 }],
      [{ sourceId: "src-a", itemCount: 2 }]
    ]);
  });

  it("passes a resync on at once, and reloads the presets shortly after, once for it and the preset events in its burst", async () => {
    vi.useFakeTimers();
    const { connection, sources, count } = setup();
    const steps: string[] = [];
    connection.on("resyncRequired", (payload) => steps.push(`resyncRequired ${payload.reason} presets=${count("GET /api/presets")}`));
    connection.on("presetsReloaded", () => steps.push(`presetsReloaded presets=${count("GET /api/presets")}`));
    connection.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(count("GET /api/presets")).toBe(1);

    sources[0]!.emit("presetCatalogChanged", 8, { presetId: "p1", clientId: "client-2" });
    sources[0]!.emit("resyncRequired", 9, { reason: "gap" });
    sources[0]!.emit("presetCatalogChanged", 10, { presetId: null, clientId: "client-2" });
    expect(steps).toEqual(["resyncRequired gap presets=1"]);
    await vi.advanceTimersByTimeAsync(REFRESH_GATHER_MS);
    expect(count("GET /api/presets")).toBe(2);
    expect(steps).toEqual(["resyncRequired gap presets=1", "presetsReloaded presets=2"]);
  });

  it("says a resync's presets reload has ended, loaded or failed, once for a resync during it, and not for a preset event's", async () => {
    vi.useFakeTimers();
    let presetsReply: Route = () => json([]);
    const { connection, sources } = setup({ "GET /api/presets": (init) => presetsReply(init) });
    const steps: string[] = [];
    connection.on("presetsReloaded", () => steps.push("presetsReloaded"));
    connection.on("resyncPresetsEnded", () => steps.push("resyncPresetsEnded"));
    connection.start();
    await vi.advanceTimersByTimeAsync(0);

    sources[0]!.emit("presetCatalogChanged", 8, { presetId: null, clientId: "client-2" });
    await vi.advanceTimersByTimeAsync(REFRESH_GATHER_MS);
    expect(steps).toEqual(["presetsReloaded"]);

    steps.length = 0;
    sources[0]!.emit("resyncRequired", 9, { reason: "gap" });
    await vi.advanceTimersByTimeAsync(REFRESH_GATHER_MS);
    expect(steps).toEqual(["presetsReloaded", "resyncPresetsEnded"]);

    steps.length = 0;
    presetsReply = () => json({ error: "The server is busy." }, 500);
    sources[0]!.emit("resyncRequired", 10, { reason: "gap" });
    await vi.advanceTimersByTimeAsync(REFRESH_GATHER_MS);
    expect(steps).toEqual(["resyncPresetsEnded"]);

    // A resync while a resync's reload is on its way: the reload it asks for ends both.
    steps.length = 0;
    const held = deferredReply();
    presetsReply = held.reply;
    sources[0]!.emit("resyncRequired", 11, { reason: "gap" });
    await vi.advanceTimersByTimeAsync(REFRESH_GATHER_MS);
    expect(held.pending()).toBe(1);
    sources[0]!.emit("resyncRequired", 12, { reason: "gap" });
    held.answer(json([]));
    await vi.advanceTimersByTimeAsync(0);
    expect(steps).toEqual(["presetsReloaded"]);
    await vi.advanceTimersByTimeAsync(REFRESH_GATHER_MS);
    held.answer(json([]));
    await vi.advanceTimersByTimeAsync(0);
    expect(steps).toEqual(["presetsReloaded", "presetsReloaded", "resyncPresetsEnded"]);
  });

  it("keeps saying the server has no library when presets arrive after a check that found none", async () => {
    let version: object = VERSION_ANSWER;
    const presets = deferredReply();
    const { store, connection, sources } = setup({
      "GET /api/version": () => json(version),
      "GET /api/presets": presets.reply
    });
    connection.start();
    await settle();
    expect(presets.pending()).toBe(1);

    version = { ...VERSION_ANSWER, libraryState: "newer", libraryMessage: NO_LIBRARY_MESSAGE };
    sources[0]!.onopen?.(new Event("open"));
    await settle();
    presets.answer(json([{ id: "p1", kind: "filter", name: "Favorites", filterState: { favoritesMode: "only" } }]));
    await settle();
    expect(store.presetMenu.value).toEqual({ entries: [{ label: "Running without a library", value: "" }], selectedValue: "", message: true });
  });

  it("says the server can't be reached from a lost event stream until it opens again, or stops", async () => {
    const { store, connection, sources, pageWindow, statuses, notified } = setup();
    connection.start();
    await settle();
    expect(store.reconnecting.value).toBe(false);

    sources[0]!.onerror?.(new Event("error"));
    expect(store.reconnecting.value).toBe(true);
    // The failure's check reached the server, but the stream is still down.
    await settle();
    expect(store.reconnecting.value).toBe(true);
    pageWindow.dispatchEvent(new Event("focus"));
    expect(store.reconnecting.value).toBe(true);
    sources[1]!.onopen?.(new Event("open"));
    expect(store.reconnecting.value).toBe(false);

    sources[1]!.onerror?.(new Event("error"));
    expect(store.reconnecting.value).toBe(true);
    connection.stop();
    expect(store.reconnecting.value).toBe(false);
    // The player's indicator says so. Each stream open only relays, and Reconnected. pops up once, when Reconnecting…
    // ended: not on the first open, nor on stop.
    expect(statuses.filter((text) => text === "SSE connected")).toHaveLength(1);
    expect(notified).toEqual([{ kind: "connection", text: "Reconnected.", key: "connection" }]);
  });

  it("reopens an event stream with nothing on it for 45 seconds as on focus, staying open without Reconnecting…", async () => {
    vi.useFakeTimers();
    const { store, connection, sources, statuses, notified } = setup();
    connection.start();
    sources[0]!.onopen?.(new Event("open"));
    await vi.advanceTimersByTimeAsync(0);
    sources[0]!.emit("itemStateChanged", 3, { itemId: "a" });

    await vi.advanceTimersByTimeAsync(SSE_QUIET_RECONNECT_MS - 1);
    sources[0]!.ping();
    await vi.advanceTimersByTimeAsync(SSE_QUIET_RECONNECT_MS - 1);
    expect(sources).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);

    expect(sources).toHaveLength(2);
    expect(sources[0]!.closed).toBe(true);
    expect(new URL(sources[1]!.url).searchParams.get("lastEventId")).toBe("3");
    expect(connection.streamState.value).toBe("open");
    expect(store.reconnecting.value).toBe(false);
    expect(statuses).toContain(`SSE quiet for ${SSE_QUIET_RECONNECT_MS / 1000} seconds; reconnecting`);

    sources[1]!.onopen?.(new Event("open"));
    await vi.advanceTimersByTimeAsync(0);
    expect(store.reconnecting.value).toBe(false);
    expect(notified.filter((request) => request.kind === "connection")).toEqual([]);
    connection.stop();
  });

  it("tells its listeners when it stops, so nothing waiting to load again goes on", async () => {
    const { connection } = setup();
    const stopped = vi.fn();
    connection.on("stopped", stopped);
    connection.start();
    await settle();
    expect(stopped).not.toHaveBeenCalled();
    connection.stop();
    expect(stopped).toHaveBeenCalledTimes(1);
  });

  it("keeps saying the server can't be reached once the stream opens, until a version check reaches it", async () => {
    let serverDown = false;
    const { store, connection, sources, notified } = setup({
      "GET /api/version": () => {
        if (serverDown) {
          throw new TypeError("Failed to fetch");
        }
        return json(VERSION_ANSWER);
      }
    });
    connection.start();
    await settle();

    serverDown = true;
    sources[0]!.onerror?.(new Event("error"));
    await settle();
    expect(store.reconnecting.value).toBe(true);

    // The stream opens, but the check it starts doesn't reach the server.
    sources[0]!.onopen?.(new Event("open"));
    expect(store.reconnecting.value).toBe(true);
    await settle();
    expect(store.reconnecting.value).toBe(true);

    // The stream opened while Reconnecting… still showed, so Reconnected. waits for the check that ends it.
    expect(notified).toEqual([]);
    serverDown = false;
    sources[0]!.onopen?.(new Event("open"));
    expect(store.reconnecting.value).toBe(true);
    await settle();
    expect(store.reconnecting.value).toBe(false);
    expect(notified).toEqual([{ kind: "connection", text: "Reconnected.", key: "connection" }]);
  });

  it("says the server can't be reached when the version check at page load doesn't reach it, and nothing before", async () => {
    const version = deferredReply();
    const { store, connection } = setup({ "GET /api/version": version.reply });
    connection.start();
    await settle();
    expect(store.reconnecting.value).toBe(false);

    version.answer(new Response("<html>Bad gateway</html>", { status: 502, headers: { "Content-Type": "text/html" } }));
    await settle();
    expect(store.reconnecting.value).toBe(true);
  });

  it("doesn't say the server can't be reached for a stream refused before the first version check answers", async () => {
    const version = deferredReply();
    const { store, connection, sources } = setup({ "GET /api/version": version.reply });
    connection.start();
    // A server without a library refuses the stream, which can fail before the check at page load answers.
    sources[0]!.onerror?.(new Event("error"));
    await settle();
    expect(store.reconnecting.value).toBe(false);

    const noLibrary = { ...VERSION_ANSWER, libraryState: "damaged", libraryMessage: NO_LIBRARY_MESSAGE };
    version.answer(json(noLibrary));
    await settle();
    expect(store.noLibrary.value).toBe(true);
    expect(store.reconnecting.value).toBe(false);
    // The failure asked for one more check, which finds the same.
    version.answer(json(noLibrary));
    await settle();
    expect(store.reconnecting.value).toBe(false);
  });

  it("doesn't say the server can't be reached while the version check found no library and the server refuses the stream", async () => {
    let serverDown = false;
    const { store, connection, sources, pageWindow } = setup({
      "GET /api/version": () => {
        if (serverDown) {
          throw new TypeError("Failed to fetch");
        }
        return json({ ...VERSION_ANSWER, libraryState: "damaged", libraryMessage: NO_LIBRARY_MESSAGE });
      }
    });
    connection.start();
    await settle();
    expect(store.noLibrary.value).toBe(true);

    sources[0]!.onerror?.(new Event("error"));
    expect(store.reconnecting.value).toBe(false);
    await settle();
    expect(store.reconnecting.value).toBe(false);

    // The server going away after that can't be reached, and the library state stays as last known.
    serverDown = true;
    pageWindow.dispatchEvent(new Event("focus"));
    sources[1]!.onerror?.(new Event("error"));
    await settle();
    expect(store.reconnecting.value).toBe(true);
    expect(store.libraryState.value).toBe("damaged");
    expect(store.libraryMessage.value).toBe(NO_LIBRARY_MESSAGE);
  });

  it("doesn't say the server can't be reached when the version check needs pairing", async () => {
    const { store, connection, statuses } = setup({ "GET /api/version": () => json({}, 401) });
    connection.start();
    await settle();

    expect(store.pairingRequired.value).toBe(true);
    expect(store.reconnecting.value).toBe(false);
    expect(statuses).toEqual(["Ready"]);
  });

  it("doesn't check the version when the event stream fails while the server asks for pairing", async () => {
    const { store, connection, sources, pageWindow, count } = setup({ "GET /api/version": () => json({}, 401) });
    connection.start();
    await settle();
    expect(store.pairingRequired.value).toBe(true);
    expect(count("GET /api/version")).toBe(1);

    // The server refuses the stream until the device pairs, and pairing checks the version itself.
    sources[0]!.onerror?.(new Event("error"));
    await settle();
    pageWindow.dispatchEvent(new Event("focus"));
    sources[1]!.onerror?.(new Event("error"));
    await settle();
    expect(count("GET /api/version")).toBe(1);
    connection.stop();
  });

  it("checks the version on each open and failure of the event stream, one check at a time", async () => {
    const version = deferredReply();
    const { connection, sources, count } = setup({ "GET /api/version": version.reply });
    connection.start();
    await settle();
    expect(count("GET /api/version")).toBe(1);

    // Asked again while the first runs, the stream opening, failing, and opening again ask for one more after it.
    sources[0]!.onopen?.(new Event("open"));
    sources[0]!.onerror?.(new Event("error"));
    sources[0]!.onopen?.(new Event("open"));
    await settle();
    expect(count("GET /api/version")).toBe(1);

    version.answer(json(VERSION_ANSWER));
    await settle();
    expect(count("GET /api/version")).toBe(2);
    version.answer(json(VERSION_ANSWER));
    await settle();
    expect(count("GET /api/version")).toBe(2);

    sources[0]!.onopen?.(new Event("open"));
    await settle();
    expect(count("GET /api/version")).toBe(3);
    version.answer(json(VERSION_ANSWER));
    await settle();
  });

  it("counts a version check that gets no answer in 10 seconds as not reaching the server, and aborts it", async () => {
    vi.useFakeTimers();
    const signals: AbortSignal[] = [];
    let hang = true;
    const { store, connection, sources, count } = setup({
      "GET /api/version": (init) => {
        signals.push(init!.signal!);
        return hang ? new Promise<Response>(() => {}) : json(VERSION_ANSWER);
      }
    });
    const ready = vi.fn();
    connection.on("serverReady", ready);
    connection.start();
    await vi.advanceTimersByTimeAsync(VERSION_CHECK_TIMEOUT_MS - 1);
    expect(store.reconnecting.value).toBe(false);
    expect(signals[0]!.aborted).toBe(false);

    await vi.advanceTimersByTimeAsync(1);
    expect(signals[0]!.aborted).toBe(true);
    expect(store.reconnecting.value).toBe(true);
    expect(ready).not.toHaveBeenCalled();

    // The check that hung no longer holds back the next.
    hang = false;
    sources[0]!.onopen?.(new Event("open"));
    await vi.advanceTimersByTimeAsync(0);
    expect(count("GET /api/version")).toBe(2);
    expect(ready).toHaveBeenCalledTimes(1);
    expect(store.reconnecting.value).toBe(false);
    connection.stop();
  });

  it("checks again every few seconds while the stream is open and the last check didn't reach the server, until one does", async () => {
    vi.useFakeTimers();
    let reachable = true;
    const { store, connection, sources, count } = setup({
      "GET /api/version": () => {
        if (!reachable) {
          throw new TypeError("Failed to fetch");
        }
        return json(VERSION_ANSWER);
      }
    });
    connection.start();
    sources[0]!.onopen?.(new Event("open"));
    await vi.advanceTimersByTimeAsync(0);
    const checked = count("GET /api/version");
    // Nothing more while checks reach the server.
    await vi.advanceTimersByTimeAsync(VERSION_RECHECK_MS * 2);
    expect(count("GET /api/version")).toBe(checked);

    // The stream opens again, but the check it starts doesn't reach the server, and nothing else would ask for one.
    reachable = false;
    sources[0]!.onopen?.(new Event("open"));
    await vi.advanceTimersByTimeAsync(0);
    expect(count("GET /api/version")).toBe(checked + 1);
    expect(store.reconnecting.value).toBe(true);

    await vi.advanceTimersByTimeAsync(VERSION_RECHECK_MS - 1);
    expect(count("GET /api/version")).toBe(checked + 1);
    await vi.advanceTimersByTimeAsync(1);
    expect(count("GET /api/version")).toBe(checked + 2);
    expect(store.reconnecting.value).toBe(true);

    reachable = true;
    await vi.advanceTimersByTimeAsync(VERSION_RECHECK_MS);
    expect(count("GET /api/version")).toBe(checked + 3);
    expect(store.reconnecting.value).toBe(false);
    await vi.advanceTimersByTimeAsync(VERSION_RECHECK_MS * 3);
    expect(count("GET /api/version")).toBe(checked + 3);
    connection.stop();
  });

  it("leaves checking to the event stream's own retries while it is down, and stops checking once stopped", async () => {
    vi.useFakeTimers();
    let reachable = true;
    const { connection, sources, count } = setup({
      "GET /api/version": () => {
        if (!reachable) {
          throw new TypeError("Failed to fetch");
        }
        return json(VERSION_ANSWER);
      }
    });
    connection.start();
    sources[0]!.onopen?.(new Event("open"));
    await vi.advanceTimersByTimeAsync(0);

    // A failed stream checks on each of its own retries, about once a second, and nothing else checks.
    reachable = false;
    sources[0]!.onerror?.(new Event("error"));
    await vi.advanceTimersByTimeAsync(0);
    const checked = count("GET /api/version");
    connection.stop();
    await vi.advanceTimersByTimeAsync(VERSION_RECHECK_MS * 3);
    expect(count("GET /api/version")).toBe(checked);

    // A check that fails while the stream is open waits for its next one, which stopping cancels.
    const second = setup({ "GET /api/version": () => Promise.reject(new TypeError("Failed to fetch")) });
    second.connection.start();
    second.sources[0]!.onopen?.(new Event("open"));
    await vi.advanceTimersByTimeAsync(0);
    const secondChecked = second.count("GET /api/version");
    second.connection.stop();
    await vi.advanceTimersByTimeAsync(VERSION_RECHECK_MS * 3);
    expect(second.count("GET /api/version")).toBe(secondChecked);

    // Checks still on their way as it stops, the second one asked for as the stream opened, ask for no next one once
    // they fail.
    const failures: Array<() => void> = [];
    const third = setup({
      "GET /api/version": () => new Promise<Response>((_, reject) => failures.push(() => reject(new TypeError("Failed to fetch"))))
    });
    third.connection.start();
    third.sources[0]!.onopen?.(new Event("open"));
    await vi.advanceTimersByTimeAsync(0);
    third.connection.stop();
    for (let check = 0; check < 2; check++) {
      failures[check]!();
      await vi.advanceTimersByTimeAsync(0);
    }
    await vi.advanceTimersByTimeAsync(VERSION_RECHECK_MS * 3);
    expect(third.count("GET /api/version")).toBe(2);
  });

  it("checks the version again when the event stream opens while a failed check left the server not ready", async () => {
    let versionFails = true;
    const { connection, sources, statuses, count } = setup({
      "GET /api/version": () => {
        if (versionFails) {
          throw new TypeError("Failed to fetch");
        }
        return json(VERSION_ANSWER);
      }
    });
    const ready = vi.fn();
    connection.on("serverReady", ready);
    connection.start();
    await settle();
    expect(statuses).toEqual(["Ready"]);
    expect(ready).not.toHaveBeenCalled();
    expect(count("GET /api/presets")).toBe(0);

    versionFails = false;
    sources[0]!.onopen?.(new Event("open"));
    await settle();
    expect(ready).toHaveBeenCalledTimes(1);
    expect(count("GET /api/presets")).toBe(1);

    // Once the server is ready, a check on the stream opening or failing loads nothing again.
    sources[0]!.onopen?.(new Event("open"));
    await settle();
    sources[0]!.onerror?.(new Event("error"));
    await settle();
    expect(count("GET /api/version")).toBe(4);
    expect(ready).toHaveBeenCalledTimes(1);
    expect(count("GET /api/presets")).toBe(1);
    expect(statuses.filter((status) => status === "Server ready")).toHaveLength(1);
  });

  it("loads presets when the version check passes on the event stream opening after it failed at start", async () => {
    let serverDown = true;
    const offline = (reply: () => Response) => () => {
      if (serverDown) {
        throw new TypeError("Failed to fetch");
      }
      return reply();
    };
    const { store, connection, sources } = setup({
      "GET /api/version": offline(() => json(VERSION_ANSWER)),
      "GET /api/presets": offline(() => json([{ id: "p1", kind: "filter", name: "Favorites", filterState: { favoritesMode: "only" } }]))
    });
    connection.start();
    await settle();
    expect(store.presetMenu.value).toEqual({ entries: [{ label: "Loading…", value: "" }], selectedValue: "", message: true });

    serverDown = false;
    sources[0]!.onopen?.(new Event("open"));
    await settle();
    expect(store.presetMenu.value.message).toBe(false);
    expect(store.presetMenu.value.entries.map((entry) => entry.label)).toEqual(["Default", "Favorites"]);
  });

  it("reads the library state and its message from the version check", async () => {
    let version: object = { ...VERSION_ANSWER, libraryState: "missing", libraryMessage: NO_LIBRARY_MESSAGE };
    const { store, connection, sources } = setup({ "GET /api/version": () => json(version) });
    connection.start();
    await settle();
    expect(store.libraryState.value).toBe("missing");
    expect(store.libraryMessage.value).toBe(NO_LIBRARY_MESSAGE);
    expect(store.noLibrary.value).toBe(true);

    version = VERSION_ANSWER;
    sources[0]!.onopen?.(new Event("open"));
    await settle();
    expect(store.libraryState.value).toBe("ready");
    expect(store.libraryMessage.value).toBeNull();
    expect(store.noLibrary.value).toBe(false);
  });

  it("holds back serverReady and the presets while the server has no library, and sends them once it has one", async () => {
    let version: object = { ...VERSION_ANSWER, libraryState: "unreadable", libraryMessage: NO_LIBRARY_MESSAGE };
    const { store, connection, sources, statuses, count } = setup({ "GET /api/version": () => json(version) });
    const ready = vi.fn();
    connection.on("serverReady", ready);
    connection.start();
    await settle();
    expect(ready).not.toHaveBeenCalled();
    expect(store.presetMenu.value).toEqual({ entries: [{ label: "Running without a library", value: "" }], selectedValue: "", message: true });
    expect(statuses).toEqual(["Ready"]);

    // Nothing asks the server for presets: not a load, nor a resync.
    await connection.loadPresets();
    sources[0]!.emit("resyncRequired", 9, { reason: "gap" });
    await settle();
    expect(count("GET /api/presets")).toBe(0);
    expect(store.presetMenu.value.entries).toEqual([{ label: "Running without a library", value: "" }]);

    version = VERSION_ANSWER;
    sources[0]!.onopen?.(new Event("open"));
    await settle();
    expect(ready).toHaveBeenCalledTimes(1);
    expect(count("GET /api/presets")).toBe(1);
    expect(store.presetMenu.value.message).toBe(false);
    expect(statuses).toContain("Server ready");
  });

  it("is not ready again after a check finds no library, until one finds the library ready", async () => {
    let version: object = VERSION_ANSWER;
    const { store, connection, sources, statuses, count } = setup({ "GET /api/version": () => json(version) });
    const ready = vi.fn();
    connection.on("serverReady", ready);
    connection.start();
    await settle();
    expect(ready).toHaveBeenCalledTimes(1);

    // The server restarted with a broken library.
    version = { ...VERSION_ANSWER, libraryState: "damaged", libraryMessage: NO_LIBRARY_MESSAGE };
    sources[0]!.onerror?.(new Event("error"));
    await settle();
    expect(store.noLibrary.value).toBe(true);
    expect(store.presetMenu.value.entries).toEqual([{ label: "Running without a library", value: "" }]);

    version = VERSION_ANSWER;
    sources[0]!.onopen?.(new Event("open"));
    await settle();
    expect(ready).toHaveBeenCalledTimes(2);
    expect(count("GET /api/presets")).toBe(2);
    expect(statuses.filter((status) => status === "Server ready")).toHaveLength(2);
  });

  it("pairs with the config token on start, only relaying Paired., then checks the version and reconnects, without the server ready again", async () => {
    const { store, connection, requests, sources, notified, statuses, count } = setup(
      { "POST /api/pair": () => json({ paired: true }) },
      "config-token"
    );
    const ready = vi.fn();
    connection.on("serverReady", ready);
    store.pairingRequired.value = true;
    connection.start();
    await settle();

    expect(requests.filter((request) => request === "POST /api/pair")).toHaveLength(1);
    expect(store.pairingRequired.value).toBe(false);
    // The server gives the config's token only to a device it already accepts, so the user did nothing to pair.
    expect(notified).toEqual([]);
    expect(statuses).toContain("Paired.");
    expect(count("GET /api/version")).toBe(2);
    expect(ready).toHaveBeenCalledTimes(1);
    expect(count("GET /api/presets")).toBe(1);
    expect(sources).toHaveLength(2);
  });

  it("sends serverReady and loads presets once when pairing makes the server ready, and not on pairing again, and Pair pops up Paired.", async () => {
    let paired = false;
    const { connection, statuses, notified, count } = setup({
      "GET /api/version": () => (paired ? json(VERSION_ANSWER) : json({}, 401)),
      "POST /api/pair": () => {
        paired = true;
        return json({ paired: true });
      }
    });
    const ready = vi.fn();
    connection.on("serverReady", ready);
    connection.start();
    await settle();
    expect(ready).not.toHaveBeenCalled();

    await connection.pair("token");
    expect(ready).toHaveBeenCalledTimes(1);
    expect(notified).toEqual([{ kind: "actions", text: "Paired.", key: "pair" }]);
    await settle();
    expect(count("GET /api/presets")).toBe(1);

    await connection.pair("token");
    await settle();
    expect(ready).toHaveBeenCalledTimes(1);
    expect(count("GET /api/presets")).toBe(1);
    expect(statuses.filter((status) => status === "Server ready")).toHaveLength(1);
  });

  it("sends serverReady and loads presets again once when pairing follows a version check answered with 401", async () => {
    let paired = true;
    const { connection, sources, count } = setup({
      "GET /api/version": () => (paired ? json(VERSION_ANSWER) : json({}, 401)),
      "POST /api/pair": () => {
        paired = true;
        return json({ paired: true });
      }
    });
    const ready = vi.fn();
    connection.on("serverReady", ready);
    connection.start();
    await settle();
    expect(ready).toHaveBeenCalledTimes(1);
    expect(count("GET /api/presets")).toBe(1);

    // The server forgot the device's pairing, as after a restart, so it refuses the stream and the check.
    paired = false;
    sources[0]!.onerror?.(new Event("error"));
    await settle();

    await connection.pair("token");
    await settle();
    expect(ready).toHaveBeenCalledTimes(2);
    expect(count("GET /api/presets")).toBe(2);
    connection.stop();
  });

  it("shows and relays no Reconnecting… when a device the server refuses for pairing pairs", async () => {
    let paired = false;
    const { store, connection, sources, relayed } = setup({
      "GET /api/version": () => (paired ? json(VERSION_ANSWER) : json({}, 401)),
      "POST /api/pair": () => {
        paired = true;
        return json({ paired: true });
      }
    });
    const indicator = createPlayerIndicator(store);
    const shown: Array<string | null> = [];
    indicator.subscribe((state) => shown.push(state?.id ?? null));
    connection.start();
    await settle();
    // The server refuses the stream of a device that isn't paired, which isn't a server that can't be reached.
    sources[0]!.onerror?.(new Event("error"));
    await settle();
    expect(store.pairingRequired.value).toBe(true);
    expect(store.reconnecting.value).toBe(false);

    await connection.pair("token");
    sources[1]!.onopen?.(new Event("open"));
    await settle();
    expect(indicator.value).toBeNull();
    expect(shown).not.toContain("reconnecting");
    expect(relayed.filter((line) => line.includes("Reconnecting"))).toEqual([]);
    connection.stop();
  });

  it("sends nothing for an empty token, and reports a failed pairing in a notice without reconnecting", async () => {
    const { connection, requests, sources, statuses, notified, notices } = setup({ "POST /api/pair": () => json({}, 403) });
    connection.start();
    await settle();
    const statusCount = statuses.length;

    await connection.pair("   ");
    expect(requests).not.toContain("POST /api/pair");
    expect(notices).toEqual([]);
    await connection.pair("wrong");
    expect(notices).toEqual(["Pairing failed."]);
    expect(statuses).toHaveLength(statusCount);
    expect(notified).toEqual([]);
    expect(requests.filter((request) => request === "POST /api/pair")).toHaveLength(1);
    expect(sources).toHaveLength(1);
  });

  it("says a wrong token's 401 failed, with the server's reason when it gives one, and a pairing that couldn't reach the server why, whatever the browser calls it", async () => {
    let pairReply = () => json({}, 401);
    const { connection, notices } = setup({ "POST /api/pair": () => pairReply() });
    connection.start();
    await settle();
    notices.length = 0;

    await connection.pair("wrong");
    pairReply = () => json({ error: PAIRING_TOKEN_WRONG }, 401);
    await connection.pair("wrong");
    expect(notices).toEqual(["Pairing failed.", `Pairing failed: ${PAIRING_TOKEN_WRONG}`]);
    notices.length = 1;

    for (const message of ["Failed to fetch", "Load failed", "NetworkError when attempting to fetch resource."]) {
      pairReply = () => {
        throw new TypeError(message);
      };
      await connection.pair("token");
    }
    expect(notices).toEqual([
      "Pairing failed.",
      "Pairing failed: Couldn't reach the server.",
      "Pairing failed: Couldn't reach the server.",
      "Pairing failed: Couldn't reach the server."
    ]);
  });

  it("reconnects on focus, page show, coming online, and becoming visible, and stops listening once stopped", async () => {
    const { connection, sources, pageWindow } = setup();
    connection.start();
    await settle();

    pageWindow.dispatchEvent(new Event("focus"));
    pageWindow.dispatchEvent(new Event("pageshow"));
    pageWindow.dispatchEvent(new Event("online"));
    pageWindow.document.dispatchEvent(new Event("visibilitychange"));
    expect(sources).toHaveLength(5);

    pageWindow.document.visibilityState = "hidden";
    pageWindow.document.dispatchEvent(new Event("visibilitychange"));
    expect(sources).toHaveLength(5);

    connection.stop();
    expect(sources[4]!.closed).toBe(true);
    pageWindow.dispatchEvent(new Event("focus"));
    pageWindow.document.visibilityState = "visible";
    pageWindow.document.dispatchEvent(new Event("visibilitychange"));
    expect(sources).toHaveLength(5);
  });

  it("shows only the pairing prompt when presets need pairing, and an error entry for any other failure, which only relays", async () => {
    let presetsStatus = 401;
    const { store, connection, statuses, notified } = setup({ "GET /api/presets": () => json({}, presetsStatus) });
    await connection.loadPresets();
    expect(store.pairingRequired.value).toBe(true);
    expect(store.presetMenu.value.entries).toEqual([{ label: "Loading…", value: "" }]);
    expect(statuses).toEqual([]);

    presetsStatus = 500;
    await connection.loadPresets();
    expect(store.presetMenu.value.entries).toEqual([{ label: "Error loading presets", value: "" }]);
    expect(statuses).toEqual(["Error loading presets: HTTP 500"]);
    expect(notified).toEqual([]);
  });

  it("shows a running refresh's progress on the indicator, pops up its end or failure, and only relays idle", async () => {
    const { store, connection, sources, statuses, notified } = setup();
    connection.start();
    await settle();
    const stream = sources[0]!;
    statuses.length = 0;

    const running = refreshStatus({
      isRunning: true,
      runId: "run-1",
      currentStage: "sourceRefresh",
      stages: { sourceRefresh: { percent: 40, added: 12, removed: 3 } }
    });
    stream.emit("refreshStatusChanged", 1, { snapshot: running });
    expect(store.refreshProgress.value).toEqual({ stage: "Refreshing sources", percent: 40, line: null });
    expect(statuses).toEqual([]);
    expect(notified).toEqual([]);

    const finished = { ...running, isRunning: false, currentStage: null, completedUtc: "2026-10-07T00:00:00Z" };
    stream.emit("refreshStatusChanged", 2, { snapshot: finished });
    expect(store.refreshProgress.value).toBeNull();
    stream.emit("refreshStatusChanged", 3, {
      snapshot: { ...running, isRunning: false, runId: "run-2", completedUtc: "2026-10-07T00:05:00Z", failed: true }
    });
    stream.emit("refreshStatusChanged", 4, { snapshot: refreshStatus() });
    const summary = "12 added, 3 removed";
    expect(notified).toEqual([
      {
        kind: "refresh",
        text: "Library refresh finished",
        detail: summary,
        key: "refresh",
        logText: `Library refresh finished: ${summary}`,
        quiet: false
      },
      // A failed run names the stage it stopped in, which the server keeps as its current stage.
      { kind: "refresh", text: "Library refresh failed", detail: "Refreshing sources failed.", key: "refresh", warning: true }
    ]);
    // A cancelled run shows nothing.
    expect(statuses).toEqual(["Core refresh idle."]);

    // A run that ended while events were missed doesn't stay showing.
    stream.emit("refreshStatusChanged", 5, { snapshot: { ...running, runId: "run-3" } });
    expect(store.refreshProgress.value).not.toBeNull();
    stream.emit("resyncRequired", 9, { reason: "gap" });
    expect(store.refreshProgress.value).toBeNull();
  });

  it("shows a running refresh's progress line for the bell's Now", async () => {
    const { store, connection, sources } = setup();
    connection.start();
    await settle();
    sources[0]!.emit("refreshStatusChanged", 1, {
      snapshot: refreshStatus({
        isRunning: true,
        currentStage: "videoProbe",
        stages: { videoProbe: { percent: 30, processed: 12, total: 40 } }
      })
    });
    expect(store.refreshProgress.value).toEqual({ stage: "Probing videos", percent: 30, line: "12 of 40 videos" });
  });

  it("sends an automatic refresh with no library changes only to the list, even with problems, and pops up every other finished refresh", async () => {
    const { connection, sources, notified } = setup();
    connection.start();
    await settle();
    const finished = (runId: string, overrides: Parameters<typeof refreshStatus>[0]) => ({
      snapshot: refreshStatus({ runId, completedUtc: "2026-10-07T00:00:00Z", ...overrides })
    });
    sources[0]!.emit("refreshStatusChanged", 1, finished("run-1", { trigger: "auto" }));
    sources[0]!.emit("refreshStatusChanged", 2, finished("run-2", { trigger: "auto", ffmpegNotFound: true, stages: { loudnessScan: { failed: 2 } } }));
    sources[0]!.emit("refreshStatusChanged", 3, finished("run-3", { trigger: "auto", stages: { sourceRefresh: { added: 1 } } }));
    sources[0]!.emit("refreshStatusChanged", 4, finished("run-4", { trigger: "manual" }));
    sources[0]!.emit("refreshStatusChanged", 5, finished("run-5", { trigger: "manual", ffmpegNotFound: true }));
    expect(notified.map((request) => [request.detail, request.quiet])).toEqual([
      ["No changes", true],
      ["2 loudness scans failed, ffmpeg not found", true],
      ["1 added", false],
      ["No changes", false],
      ["ffmpeg not found", false]
    ]);
    // An automatic refresh that failed is a warning, which pops up.
    sources[0]!.emit("refreshStatusChanged", 6, finished("run-6", { trigger: "auto", failed: true, currentStage: "sourceRefresh" }));
    expect(notified.at(-1)).toMatchObject({ text: "Library refresh failed", warning: true });
    expect(notified.at(-1)!.quiet).toBeUndefined();
  });
});

describe("build check", () => {
  /** An `index.html` as Vite builds it, which loads its module script and stylesheet from `/assets/`. */
  function indexHtml(script: string, stylesheet: string): string {
    return `<!doctype html>
<html lang="en">
  <head>
    <link rel="icon" href="/favicon.ico" sizes="32x32" />
    <link rel="manifest" href="/manifest.webmanifest" />
    <script>
      (function () {})();
    </script>
    <script type="module" crossorigin src="/assets/${script}"></script>
    <link rel="stylesheet" crossorigin href="/assets/${stylesheet}">
  </head>
  <body>
    <div id="app"></div>
  </body>
</html>`;
  }

  function html(body: string, status = 200): Response {
    return new Response(body, { status, headers: { "Content-Type": "text/html" } });
  }

  const PAGE_BUILD = webUiBuildOfHtml(indexHtml("index-A1.js", "index-A1.css"))!;
  const SAME_BUILD = indexHtml("index-A1.js", "index-A1.css");
  const OTHER_BUILD = indexHtml("index-B2.js", "index-B2.css");
  const OTHER_BUILD_LINE = "Server has a different WebUI build: index-B2.js, this page index-A1.js";

  it("finds a different build after the check on start, with one log line naming both script files, and fetches no more", async () => {
    const { store, connection, sources, statuses, notified, count } = setup({ "GET /index.html": () => html(OTHER_BUILD) }, undefined, PAGE_BUILD);
    connection.start();
    expect(store.differentBuild.value).toBe(false);
    await settle();

    expect(store.differentBuild.value).toBe(true);
    expect(statuses).toEqual(["Ready", "Server ready", OTHER_BUILD_LINE]);
    expect(count("GET /index.html")).toBe(1);
    expect(notified).toEqual([]);

    // It lasts until the page reloads, so later checks fetch nothing.
    sources[0]!.onopen?.(new Event("open"));
    await settle();
    expect(count("GET /api/version")).toBe(2);
    expect(count("GET /index.html")).toBe(1);
    expect(statuses.filter((status) => status === OTHER_BUILD_LINE)).toHaveLength(1);
  });

  it("finds a different build when only the stylesheet's name differs", async () => {
    const { store, connection } = setup({ "GET /index.html": () => html(indexHtml("index-A1.js", "index-B2.css")) }, undefined, PAGE_BUILD);
    connection.start();
    await settle();

    expect(store.differentBuild.value).toBe(true);
  });

  it("finds a different build after a reconnect and after a return to the page", async () => {
    let served = SAME_BUILD;
    let serverDown = false;
    const reconnect = setup(
      {
        "GET /api/version": () => {
          if (serverDown) {
            throw new TypeError("Failed to fetch");
          }
          return json(VERSION_ANSWER);
        },
        "GET /index.html": () => html(served)
      },
      undefined,
      PAGE_BUILD
    );
    reconnect.connection.start();
    await settle();
    expect(reconnect.store.differentBuild.value).toBe(false);
    expect(reconnect.count("GET /index.html")).toBe(1);

    // The server restarts with another build: while it is down, the version check doesn't reach it, so nothing is fetched.
    serverDown = true;
    served = OTHER_BUILD;
    reconnect.sources[0]!.onerror?.(new Event("error"));
    await settle();
    expect(reconnect.store.reconnecting.value).toBe(true);
    expect(reconnect.count("GET /index.html")).toBe(1);
    expect(reconnect.store.differentBuild.value).toBe(false);

    serverDown = false;
    reconnect.sources[0]!.onopen?.(new Event("open"));
    await settle();
    expect(reconnect.store.differentBuild.value).toBe(true);

    served = SAME_BUILD;
    const returning = setup({ "GET /index.html": () => html(served) }, undefined, PAGE_BUILD);
    returning.connection.start();
    await settle();
    expect(returning.store.differentBuild.value).toBe(false);

    served = OTHER_BUILD;
    returning.pageWindow.document.dispatchEvent(new Event("visibilitychange"));
    returning.sources[1]!.onopen?.(new Event("open"));
    await settle();
    expect(returning.store.differentBuild.value).toBe(true);
  });

  it("finds a different build after a check answered with 401", async () => {
    const { store, connection } = setup({ "GET /api/version": () => json({}, 401), "GET /index.html": () => html(OTHER_BUILD) }, undefined, PAGE_BUILD);
    connection.start();
    await settle();
    expect(store.pairingRequired.value).toBe(true);
    expect(store.differentBuild.value).toBe(true);
  });

  it.each<[string, Route]>([
    ["the same files", () => html(SAME_BUILD)],
    [
      "a fetch that fails",
      () => {
        throw new TypeError("Failed to fetch");
      }
    ],
    ["an answer other than 200", () => html(OTHER_BUILD, 404)],
    ["an index.html that loads no module script from /assets/", () => html('<script type="module" src="/src/main.ts"></script>')]
  ])("leaves the build as it was for %s", async (_name, reply) => {
    const { store, connection, statuses, count } = setup({ "GET /index.html": reply }, undefined, PAGE_BUILD);
    connection.start();
    await settle();

    expect(count("GET /index.html")).toBe(1);
    expect(store.differentBuild.value).toBe(false);
    expect(statuses).toEqual(["Ready", "Server ready"]);
  });

  it("fetches nothing for a page without a build of its own, or after a check that doesn't reach the server", async () => {
    const noBuild = setup({ "GET /index.html": () => html(OTHER_BUILD) });
    noBuild.connection.start();
    await settle();
    expect(noBuild.count("GET /index.html")).toBe(0);
    expect(noBuild.store.differentBuild.value).toBe(false);

    const unreachable = setup(
      {
        "GET /api/version": () => {
          throw new TypeError("Failed to fetch");
        },
        "GET /index.html": () => html(OTHER_BUILD)
      },
      undefined,
      PAGE_BUILD
    );
    unreachable.connection.start();
    await settle();
    expect(unreachable.store.reconnecting.value).toBe(true);
    expect(unreachable.count("GET /index.html")).toBe(0);
    expect(unreachable.store.differentBuild.value).toBe(false);
    unreachable.connection.stop();
  });
});

describe("preset events", () => {
  const CATS = { id: "preset-cats", kind: "filter" as const, name: "Cats", filterState: { includedTagIds: ["t-cats"] } };
  const DOGS = { id: "preset-dogs", kind: "filter" as const, name: "Dogs", filterState: { includedTagIds: ["t-dogs"] } };
  const BIRDS = { id: "preset-birds", kind: "filter" as const, name: "Birds", filterState: { includedTagIds: ["t-birds"] } };

  /** A started connection whose server's presets the test changes, as another device does, with fake timers. */
  async function started(initial: object[] = [CATS, DOGS]) {
    vi.useFakeTimers();
    const server = { presets: initial.slice() };
    const t = setup({ "GET /api/presets": () => json(server.presets) });
    const steps: string[] = [];
    t.store.on("appliedFilterFollowed", () => steps.push(`followed ${t.store.appliedFilter.peek().includedTagIds.join()}`));
    t.connection.on("presetsReloaded", () => steps.push("presetsReloaded"));
    t.connection.start();
    await vi.advanceTimersByTimeAsync(0);
    const stream = t.sources[0]!;
    let revision = 100;
    return {
      ...t,
      server,
      steps,
      /** The preset event another device, or this one as `client-1`, sends. */
      changed(presetId: string | null, clientId: string | null = "client-2") {
        stream.emit("presetCatalogChanged", revision++, { presetId, clientId });
      },
      resync() {
        stream.emit("resyncRequired", revision++, { reason: "gap" });
      },
      /** Waits for the burst's one reload to land. */
      gather: () => vi.advanceTimersByTimeAsync(REFRESH_GATHER_MS),
      /** The preset dropdown's shown entry. */
      shown: () => t.store.presetMenu.peek().entries.find((entry) => entry.value === t.store.presetMenu.peek().selectedValue)?.label,
      devicePopups: () => t.notified.filter((popup) => popup.kind === "devices")
    };
  }

  it("reloads the presets once for a burst of events, updates the preset dropdown, and pops up another device's change", async () => {
    const t = await started();
    expect(t.count("GET /api/presets")).toBe(1);

    t.server.presets = [CATS, DOGS, BIRDS];
    t.changed(BIRDS.id);
    t.changed(null);
    t.changed(BIRDS.id, "client-1");
    await vi.advanceTimersByTimeAsync(REFRESH_GATHER_MS - 1);
    expect(t.count("GET /api/presets")).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(t.count("GET /api/presets")).toBe(2);
    expect(t.store.presetMenu.peek().entries.map((entry) => entry.label)).toEqual(["Default", "Cats", "Dogs", "Birds"]);
    expect(t.devicePopups()).toEqual([
      { kind: "devices", text: 'Preset "Birds" added on another device', key: "presets", logText: "Preset added on another device" }
    ]);
    expect(t.steps).toEqual(["presetsReloaded"]);
  });

  it("names the kind of a settings or randomization preset another device changed, and lists neither in the dropdown", async () => {
    const NIGHT = { id: "preset-night", kind: "settings", name: "Night", values: { theme: "dark" } };
    const t = await started([CATS, NIGHT]);
    t.server.presets = [CATS, { ...NIGHT, values: { theme: "light" } }];
    t.changed(NIGHT.id);
    await t.gather();
    expect(t.devicePopups().map((popup) => popup.text)).toEqual(['Settings preset "Night" updated on another device']);
    expect(t.store.presetMenu.peek().entries.map((entry) => entry.label)).toEqual(["Default", "Cats"]);
  });

  it("reloads for this device's own changes and a reorder without a popup, and counts an event without a client id as another device's", async () => {
    const t = await started();
    t.server.presets = [DOGS, { ...CATS, name: "Kittens" }];
    t.changed(CATS.id, "client-1");
    t.changed(null);
    await t.gather();
    expect(t.count("GET /api/presets")).toBe(2);
    expect(t.store.presetMenu.peek().entries.map((entry) => entry.label)).toEqual(["Default", "Dogs", "Kittens"]);
    expect(t.devicePopups()).toEqual([]);

    t.server.presets = [DOGS];
    t.changed(CATS.id, null);
    await t.gather();
    expect(t.devicePopups().map((popup) => popup.text)).toEqual(['Preset "Kittens" deleted on another device']);
  });

  it("keeps each preset as the page held it when its event arrived, so a load landing before the reload doesn't hide the change", async () => {
    const t = await started();
    t.server.presets = [{ ...CATS, name: "Kittens" }, DOGS];
    t.changed(CATS.id);
    await t.connection.loadPresets();
    await t.gather();
    expect(t.devicePopups().map((popup) => popup.text)).toEqual(['Preset "Cats" renamed to "Kittens" on another device']);
  });

  it("leaves out another device's change to a preset the active profile hides, as its event arrives or as the popups show", async () => {
    const t = await started([CATS, DOGS]);
    t.store.takeProfiles([MAIN_PROFILE, { ...TRAVEL_PROFILE, hiddenPresetIds: [CATS.id] }]);
    t.store.enterProfile(TRAVEL_PROFILE.id, profileState());

    // Hidden as its delete's event arrives, and no longer listed by the profile list that follows it.
    t.server.presets = [DOGS];
    t.changed(CATS.id);
    t.store.takeProfiles([MAIN_PROFILE, TRAVEL_PROFILE]);
    await t.gather();
    expect(t.devicePopups()).toEqual([]);

    // Hidden by the profile list that follows its event.
    t.server.presets = [{ ...DOGS, name: "Puppies" }];
    t.changed(DOGS.id);
    t.store.takeProfiles([MAIN_PROFILE, { ...TRAVEL_PROFILE, hiddenPresetIds: [DOGS.id] }]);
    await t.gather();
    expect(t.devicePopups()).toEqual([]);

    // A preset the profile shows pops up.
    t.server.presets = [{ ...DOGS, name: "Puppies" }, BIRDS];
    t.changed(BIRDS.id);
    await t.gather();
    expect(t.devicePopups().map((popup) => popup.text)).toEqual(['Preset "Birds" added on another device']);
  });

  it("collapses a burst's changes into one popup", async () => {
    const t = await started();
    t.server.presets = [{ ...CATS, name: "Kittens" }, BIRDS];
    t.changed(CATS.id);
    t.changed(DOGS.id);
    t.changed(BIRDS.id);
    await t.gather();
    expect(t.devicePopups()).toEqual([
      { kind: "devices", text: "3 presets changed on another device", key: "presets", logText: "3 presets changed on another device" }
    ]);
  });

  it("takes another device's change to only what the active profile hides in the applied preset without following or popping up", async () => {
    const t = await started();
    t.store.takeProfiles([MAIN_PROFILE, { ...TRAVEL_PROFILE, hiddenTagIds: ["t-kittens"] }]);
    t.store.enterProfile(TRAVEL_PROFILE.id, profileState());
    t.store.pickHeaderPreset(CATS.id);
    t.server.presets = [{ ...CATS, filterState: { includedTagIds: ["t-cats"], excludedTagIds: ["t-kittens"] } }, DOGS];
    t.changed(CATS.id);
    await t.gather();
    expect(t.store.appliedFilter.peek().excludedTagIds).toEqual(["t-kittens"]);
    expect(t.steps).toEqual(["presetsReloaded"]);
    expect(t.devicePopups()).toEqual([]);
  });

  it("follows another device's new filter for the preset this device applied unchanged, and not once it shows as modified", async () => {
    const t = await started();
    t.store.pickHeaderPreset(CATS.id);
    t.server.presets = [{ ...CATS, filterState: { includedTagIds: ["t-kittens"] } }, DOGS];
    t.changed(CATS.id);
    await t.gather();
    expect(t.store.appliedFilter.peek().includedTagIds).toEqual(["t-kittens"]);
    expect(t.store.activePresetId.peek()).toBe(CATS.id);
    expect(t.shown()).toBe("Cats");
    // The library and the Filter tab hear of the follow before the reload's end.
    expect(t.steps).toEqual(["followed t-kittens", "presetsReloaded"]);
    expect(t.devicePopups()).toEqual([
      {
        kind: "devices",
        text: 'Your preset "Cats" was updated on another device. The library has been updated.',
        key: "your-preset",
        logText: "Your preset was updated on another device. The library has been updated."
      }
    ]);

    t.store.appliedFilter.value = { ...t.store.appliedFilter.peek(), onlyNeverPlayed: true };
    t.store.syncHeaderPresets();
    expect(t.shown()).toBe("Cats*");
    t.server.presets = [{ ...CATS, filterState: { includedTagIds: ["t-lions"] } }, DOGS];
    t.changed(CATS.id);
    await t.gather();
    expect(t.store.appliedFilter.peek()).toMatchObject({ includedTagIds: ["t-kittens"], onlyNeverPlayed: true });
    expect(t.shown()).toBe("Cats*");
    expect(t.steps).toEqual(["followed t-kittens", "presetsReloaded", "presetsReloaded"]);
    expect(t.devicePopups().at(-1)).toEqual({
      kind: "devices",
      text: 'Preset "Cats" updated on another device',
      key: "presets",
      logText: "Preset updated on another device"
    });
  });

  it("follows none of the changes of tabs in one browser, which share its client id", async () => {
    const t = await started();
    t.store.pickHeaderPreset(CATS.id);
    t.server.presets = [{ ...CATS, filterState: { includedTagIds: ["t-kittens"] } }, DOGS];
    t.changed(CATS.id, "client-1");
    await t.gather();
    expect(t.store.appliedFilter.peek().includedTagIds).toEqual(["t-cats"]);
    expect(t.shown()).toBe("Cats*");
    expect(t.steps).toEqual(["presetsReloaded"]);
    expect(t.devicePopups()).toEqual([]);
  });

  it("keeps a deleted active preset's filter applied, shown as Default*, with its own popup", async () => {
    const t = await started();
    t.store.pickHeaderPreset(CATS.id);
    t.server.presets = [DOGS];
    t.changed(CATS.id);
    await t.gather();
    expect(t.store.appliedFilter.peek().includedTagIds).toEqual(["t-cats"]);
    expect(t.store.activePresetId.peek()).toBe(CATS.id);
    expect(t.shown()).toBe("Default*");
    expect(t.steps).toEqual(["presetsReloaded"]);
    expect(t.devicePopups()).toEqual([
      {
        kind: "devices",
        text: 'Your preset "Cats" was deleted on another device. Its filter is still applied.',
        key: "your-preset",
        logText: "Your preset was deleted on another device. Its filter is still applied."
      }
    ]);
  });

  it("follows the applied preset's new filter on a resync, with only its own popup", async () => {
    const t = await started();
    t.store.pickHeaderPreset(CATS.id);
    t.server.presets = [{ ...CATS, filterState: { includedTagIds: ["t-kittens"] } }, { ...DOGS, name: "Puppies" }, BIRDS];
    t.resync();
    await t.gather();
    expect(t.store.appliedFilter.peek().includedTagIds).toEqual(["t-kittens"]);
    expect(t.shown()).toBe("Cats");
    expect(t.steps).toEqual(["followed t-kittens", "presetsReloaded"]);
    expect(t.devicePopups().map((popup) => popup.text)).toEqual([
      'Your preset "Cats" was updated on another device. The library has been updated.'
    ]);

    // A preset event in the burst, even this device's own, keeps the preset as it was when the event arrived.
    t.server.presets = [{ ...CATS, filterState: { includedTagIds: ["t-lions"] } }];
    t.changed(CATS.id, "client-1");
    await t.connection.loadPresets();
    t.resync();
    await t.gather();
    expect(t.store.appliedFilter.peek().includedTagIds).toEqual(["t-lions"]);
    expect(t.devicePopups()).toHaveLength(2);
  });
});
