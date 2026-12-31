import { batch, signal, type ReadonlySignal } from "@preact/signals";
import { newRefreshCompletionRunId, refreshOutcome, refreshProgress, settledKeptSources } from "../events/refreshStatusProjection";
import { noticeRequestFailure, refusalError, UnauthorizedError, withTimeout } from "../api/serverRequest";
import type { Dialogs } from "../dialogs/dialogs";
import { recordSavedEvent } from "../saved/savedEvents";
import { findById } from "../saved/savedNames";
import { presetChanges, presetPopups, type PresetEventRecord } from "../filter/presetEvents";
import { createSseClient, SSE_QUIET_RECONNECT_MS, type EventSourceLike, type SseClient } from "../events/sseClient";
import { newTrace } from "../logging/trace";
import type { Notifications } from "../notifications/notifications";
import { showsPreset } from "../profiles/profileVisibility";
import type { RefreshKeptSource, RefreshStatusSnapshot, ServerEventPayloads } from "../types/serverContracts";
import type { AppApi } from "./appApi";
import { NO_LIBRARY_TEXT, PRESET_MENU_LOAD_FAILED, type ApiPreset, type AppStore } from "./appStore";
import { createCoalescedRefresh } from "./coalescedRefresh";
import { DEFAULT_SETTINGS_TITLE } from "./lastingStates";
import { sameWebUiBuild, webUiBuildOfHtml, webUiBuildScriptName, type WebUiBuild } from "./webUiBuild";
import { jsonPost } from "../api/routes";

/** A listener for the server event `K`, with its payload. */
type EventListener<K extends keyof ServerEventPayloads> = (payload: ServerEventPayloads[K]) => void;

/** A version check that gets no answer in this time counts as not reaching the server. */
export const VERSION_CHECK_TIMEOUT_MS = 10_000;

/**
 * While the event stream is open and the last version check didn't reach the server, it checks again after this time,
 * since nothing else asks for a check while the stream stays open.
 */
export const VERSION_RECHECK_MS = 3_000;

/**
 * The event stream's state, which Diagnostics shows: connecting until it first opens or fails, open, reconnecting from
 * an error until it opens again.
 */
export type EventStreamState = "connecting" | "open" | "reconnecting";

/** What the last version check found. */
type VersionCheckResult = "none" | "reached" | "unreachable" | "unauthorized";

/** Server events and connection changes that the screens act on. */
export interface ServerConnectionEvents {
  /**
   * The server answered the version check and has a library, so the library can load. Sent when the server goes from
   * not ready to ready, so a later check that finds it still ready sends nothing, while one that finds no library, or
   * is answered with 401, makes it not ready again until a check finds it ready.
   */
  serverReady: () => void;
  /** An item was favorited, unfavorited, blacklisted, or unblacklisted, on this device or another. */
  itemStateChanged: EventListener<"itemStateChanged">;
  /** Several items were favorited, unfavorited, blacklisted, or unblacklisted at once, on this device or another. */
  bulkItemStateChanged: EventListener<"bulkItemStateChanged">;
  /** An item's rating changed, on this device or another. */
  itemRatingChanged: EventListener<"itemRatingChanged">;
  /** Several items were rated, or had their rating cleared, at once, on this device or another. */
  bulkItemRatingChanged: EventListener<"bulkItemRatingChanged">;
  /** Items' metadata changed, one item's or several at once, on this device or another, with each one's fields after it. */
  itemMetadataChanged: EventListener<"itemMetadataChanged">;
  /** Items were removed from the library and their files deleted. */
  itemsRemoved: EventListener<"itemsRemoved">;
  /** An item's play was recorded, on this device or another. */
  playbackRecorded: EventListener<"playbackRecorded">;
  /** Where a video was left was saved or cleared, on this device or another, once the place settled. */
  resumePositionChanged: EventListener<"resumePositionChanged">;
  /** Clear resume points… cleared videos' places, on this device or another. */
  resumePositionsCleared: EventListener<"resumePositionsCleared">;
  /** Items gained or lost tags, as a tag edit, a tag apply, or Auto Tag changed them. */
  itemTagsChanged: EventListener<"itemTagsChanged">;
  /** A fetch from TMDB saved or removed movies' posters. */
  itemPostersChanged: EventListener<"itemPostersChanged">;
  /** The tag catalog changed, with its categories and tags as they now are and the tags it merged into others. */
  tagCatalogChanged: EventListener<"tagCatalogChanged">;
  /** A source was enabled or disabled, which changes the sources the Filter tab lists. */
  sourceStateChanged: EventListener<"sourceStateChanged">;
  /** A source was added; a refresh brings in its files. */
  sourceAdded: EventListener<"sourceAdded">;
  /** A source's folder, its name, its media types, its contents, or more than one changed. */
  sourceUpdated: EventListener<"sourceUpdated">;
  /** A source was removed with its items. */
  sourceRemoved: EventListener<"sourceRemoved">;
  /** A playlist was added, updated, renamed, or deleted, or the playlists were reordered, on this device or another. */
  playlistCatalogChanged: EventListener<"playlistCatalogChanged">;
  /** A profile was created, changed, or deleted, on this device or another, with every profile as they now are. */
  profilesChanged: EventListener<"profilesChanged">;
  /** A pick or a reset, on this device or another, changed a profile's shuffle cycle. */
  randomCycleChanged: EventListener<"randomCycleChanged">;
  /** Admin's playback settings changed, on this device or another, with the settings as they now are. */
  playbackSettingsChanged: EventListener<"playbackSettingsChanged">;
  /** A refresh run finished or failed, with its status. Sent once per run. */
  refreshCompleted: (snapshot: RefreshStatusSnapshot) => void;
  /**
   * A refresh kept the library's items from these sources, because their folder listed no media files, by source id.
   * Sent once the run's source stage has finished, or the run has stopped, and again only when a run's list changes.
   */
  refreshKeptSources: (keptSources: RefreshKeptSource[]) => void;
  /**
   * The server could not replay missed events. The refresh progress has cleared, and the presets reload shortly, as for
   * a preset event, sending `presetsReloaded` once they have, and `resyncPresetsEnded` once the reload has ended.
   */
  resyncRequired: EventListener<"resyncRequired">;
  /**
   * The presets reloaded for a burst of preset events or a resync, and the store took them, the applied preset's new
   * filter included when the store followed it.
   */
  presetsReloaded: () => void;
  /**
   * The presets reload a resync asked for has ended, whether they loaded or not, and no newer resync waits for its own:
   * what has to follow the presets a resync brings, such as dropping the ids the tag catalog lacks after it, can go on.
   */
  resyncPresetsEnded: () => void;
  /** The connection stopped, as when the app unmounts, so nothing waiting to load again should go on. */
  stopped: () => void;
}

export interface ServerConnection {
  /** The event stream's state. A reconnect the page starts while the stream is open keeps it open unless it fails. */
  readonly streamState: ReadonlySignal<EventStreamState>;
  /** The revision the event stream resumes from, the last event's number, or null until the first event arrives. */
  readonly lastEventRevision: ReadonlySignal<number | null>;
  /** The resyncs the server asked for since the page loaded. */
  readonly resyncs: ReadonlySignal<number>;
  /**
   * Checks the server version, opens the event stream, and pairs with the config's token, which pops nothing up. The
   * version is checked again each time the event stream opens, or fails while the server doesn't ask for pairing, and
   * every few seconds while the stream is open and the last check didn't reach the server. After each check the server
   * answers, the page's build is compared with the server's. The presets load once a check finds the server ready, and
   * again once for each burst of preset events or resyncs.
   */
  start(): void;
  /** Closes the event stream and removes the reconnect listeners. */
  stop(): void;
  /** Loads the saved presets and rebuilds the preset dropdown, and says whether they loaded. */
  loadPresets(): Promise<boolean>;
  /**
   * Pairs with the header's token, saying so in a popup, then checks the version, which loads the presets when it finds
   * the server newly ready, and reconnects the event stream. A pairing that fails, one that couldn't reach the server
   * among them, shows in a notice.
   */
  pair(token: string): Promise<void>;
  on<K extends keyof ServerConnectionEvents>(event: K, listener: ServerConnectionEvents[K]): void;
}

export interface ServerConnectionOptions {
  sseUrl: string;
  pairToken?: string;
  store: AppStore;
  api: AppApi;
  /** The in-app dialogs, for a pairing that fails. */
  dialogs: Pick<Dialogs, "notice">;
  /**
   * The one-off messages: Paired., Reconnected., how a library refresh ended, preset changes from another device, and the
   * server running with default settings.
   */
  notifications: Pick<Notifications, "notify">;
  /** Defaults to the browser's `EventSource`. */
  createEventSource?: (url: string) => EventSourceLike;
  /** The page whose focus, visibility, and network changes reconnect the event stream. */
  window?: Window;
  /**
   * The page's own build, as its document named it when the app started, which the check after each version check the
   * server answers compares with the server's `index.html`. Without one, as on Vite's dev server, nothing is compared.
   */
  pageBuild?: WebUiBuild | null;
}

export function createServerConnection(options: ServerConnectionOptions): ServerConnection {
  const { store, api, dialogs, notifications } = options;
  const pageWindow = options.window ?? (typeof window === "undefined" ? undefined : window);
  const listeners: { [K in keyof ServerConnectionEvents]: ServerConnectionEvents[K][] } = {
    serverReady: [],
    itemStateChanged: [],
    bulkItemStateChanged: [],
    itemRatingChanged: [],
    bulkItemRatingChanged: [],
    itemMetadataChanged: [],
    itemsRemoved: [],
    playbackRecorded: [],
    resumePositionChanged: [],
    resumePositionsCleared: [],
    itemTagsChanged: [],
    itemPostersChanged: [],
    tagCatalogChanged: [],
    sourceStateChanged: [],
    sourceAdded: [],
    sourceUpdated: [],
    sourceRemoved: [],
    playlistCatalogChanged: [],
    profilesChanged: [],
    randomCycleChanged: [],
    playbackSettingsChanged: [],
    refreshCompleted: [],
    refreshKeptSources: [],
    resyncRequired: [],
    presetsReloaded: [],
    resyncPresetsEnded: [],
    stopped: []
  };
  let eventStream: SseClient | null = null;
  let lastAppliedRefreshRunId: string | null = null;
  /** The run and source ids last sent as kept, since every later status of a run repeats them. */
  let lastKeptSourcesKey: string | null = null;
  /** The server has answered the version check and has a library. */
  let serverReady = false;
  /** The version checks under way, one at a time, until none is asked for. */
  let versionChecks: Promise<void> | null = null;
  /** An open or failure of the event stream asked for one more check while one ran. */
  let checkAgain = false;
  let lastCheck: VersionCheckResult = "none";
  /** The event stream has failed since it last opened. */
  let streamFailed = false;
  /** When the event stream was lost, or null while it's open or first connecting, and how often it has failed since. */
  let lostAt: number | null = null;
  let failedOpens = 0;
  /** The startup's trace, which its entries and its version checks share, until the server has first been ready. */
  const startTrace = newTrace();
  let bootstrapped = false;
  /** The connection has stopped, as when the app unmounts, so a failed check asks for no other. */
  let stopped = false;
  const streamState = signal<EventStreamState>("connecting");
  const lastEventRevision = signal<number | null>(null);
  const resyncs = signal(0);
  /** The next check while the stream is open and the last check didn't reach the server. */
  let recheckTimer: ReturnType<typeof setTimeout> | null = null;
  /** The presets the preset events since the last reload named, by id, each as the page held it when its first arrived. */
  let presetEvents = new Map<string, PresetEventRecord>();
  /** A resync asked for the next reload. */
  let resyncAsked = false;
  /** Reloads the presets once for a burst of preset events and resyncs. */
  const presetReloads = createCoalescedRefresh({ on }, reloadPresetsForEvents);

  function on<K extends keyof ServerConnectionEvents>(event: K, listener: ServerConnectionEvents[K]): void {
    listeners[event].push(listener);
  }

  function emit<K extends keyof ServerConnectionEvents>(event: K, ...args: Parameters<ServerConnectionEvents[K]>): void {
    for (const listener of listeners[event]) {
      (listener as (...values: unknown[]) => void)(...args);
    }
  }

  /**
   * The server can't be reached: the last version check didn't reach it, or the event stream failed and hasn't opened
   * again, unless the last check found no library or asked for pairing, since the server then refuses the stream. A
   * stream that fails before any check has answered waits for it, since the library state isn't known yet.
   */
  function updateReconnecting(): void {
    const wasReconnecting = store.reconnecting.peek();
    store.reconnecting.value =
      lastCheck === "unreachable" ||
      (streamFailed && lastCheck !== "none" && lastCheck !== "unauthorized" && store.libraryState.peek() === "ready");
    // Reconnecting… showed, and has ended. `stop()` ends it without reconnecting, so it says nothing.
    if (wasReconnecting && !store.reconnecting.peek()) {
      notifications.notify({ kind: "connection", text: "Reconnected.", key: "connection" });
    }
  }

  /**
   * How a refresh that isn't running ended: finished, with its summary, or failed, a warning that stays until closed.
   * An automatic refresh whose summary names no library change goes only to the list, since the problems it can name
   * come back on every refresh until they're fixed. A cancelled run says nothing.
   */
  function showRefreshOutcome(snapshot: RefreshStatusSnapshot): void {
    const outcome = refreshOutcome(snapshot);
    if (outcome.result === "finished") {
      notifications.notify({
        kind: "refresh",
        text: "Library refresh finished",
        detail: outcome.summary,
        key: "refresh",
        quiet: snapshot.trigger === "auto" && !outcome.changed
      });
    } else if (outcome.result === "failed") {
      notifications.notify({
        kind: "refresh",
        text: "Library refresh failed",
        detail: `${outcome.stage} failed.`,
        key: "refresh",
        warning: true
      });
    }
  }

  function cancelRecheck(): void {
    if (recheckTimer !== null) {
      clearTimeout(recheckTimer);
      recheckTimer = null;
    }
  }

  /**
   * While the stream is open and the last check didn't reach the server, checks again after `VERSION_RECHECK_MS`, and
   * so on until one does. A stream that is down checks on each of its own retries instead.
   */
  function scheduleRecheck(): void {
    cancelRecheck();
    if (stopped || streamState.peek() !== "open" || lastCheck !== "unreachable") {
      return;
    }
    recheckTimer = setTimeout(() => {
      recheckTimer = null;
      void checkVersion();
    }, VERSION_RECHECK_MS);
  }

  /** Shows why no presets load in place of them, or returns false when they can load. */
  function presetsHeldBack(): boolean {
    if (!store.noLibrary.peek()) {
      return false;
    }
    store.showPresetMenuMessage(NO_LIBRARY_TEXT);
    return true;
  }

  /** The store takes loaded presets and rebuilds the preset dropdown. */
  function takeLoadedPresets(presets: ApiPreset[]): void {
    store.presets.value = presets;
    store.presetsLoaded();
  }

  /** Loads the saved presets, which `take` gives the store, and says whether they loaded. */
  async function loadPresets(take: (presets: ApiPreset[]) => void = takeLoadedPresets): Promise<boolean> {
    if (presetsHeldBack()) {
      return false;
    }

    try {
      const list = await api.getJson("/api/presets");
      // The server turned out to have no library while they loaded; the check that finds it ready again loads them
      // again.
      if (store.noLibrary.peek()) {
        store.presets.value = list;
        presetsHeldBack();
        return false;
      }
      take(list);
      return true;
    } catch (error) {
      // A 401 shows only the pairing prompt, which the request has asked for: the preset dropdown keeps what it shows.
      if (!(error instanceof UnauthorizedError)) {
        store.showPresetMenuMessage(PRESET_MENU_LOAD_FAILED);
      }
      return false;
    }
  }

  /**
   * Records a preset event for the next reload, which it asks for, as `recordSavedEvent` does. The preset is kept as the
   * page holds it now, since another load, such as the Filter tab's, can land before the reload and hide the change.
   * An event without a client id counts as another device's.
   */
  function recordPresetEvent(payload: ServerEventPayloads["presetCatalogChanged"]): void {
    const id = payload.presetId;
    if (id !== null) {
      const anotherDevice = !payload.clientId || payload.clientId !== store.identity.clientId;
      recordSavedEvent(presetEvents, id, () => findById(store.presets.peek(), id) ?? null, anotherDevice, !showsPreset(store.profileHidden.peek(), id));
    }
    // A reorder names no preset, and needs the reload all the same.
    void presetReloads.request();
  }

  /**
   * Reloads the presets for the preset events and resyncs recorded since the last reload, keeping those that arrive
   * meanwhile for the next. The store follows the active preset when another device changed its filter while it applied
   * unchanged; tabs in one browser share a client id, so they follow none of each other's changes. A resync, which can't
   * tell which device changed which preset, follows it the same way, and shows only the active preset's own popup.
   * Otherwise another device's changes pop up. A load that fails drops what it took. A resync's reload ends with
   * `resyncPresetsEnded`, loaded or not, unless another resync came meanwhile, whose own reload ends it.
   */
  async function reloadPresetsForEvents(): Promise<void> {
    const records = presetEvents;
    presetEvents = new Map();
    const resync = resyncAsked;
    resyncAsked = false;
    const activeId = store.activePresetId.peek();
    if (resync && activeId !== null) {
      const recorded = records.get(activeId);
      records.set(activeId, {
        before: recorded ? recorded.before : findById(store.presets.peek(), activeId) ?? null,
        anotherDevice: true,
        hidden: recorded?.hidden ?? false
      });
    }
    const active = activeId === null ? undefined : records.get(activeId);
    let followed = false;
    try {
      const loaded = await loadPresets((presets) => {
        followed = store.presetsReloaded(presets, active?.anotherDevice ? active.before : null);
      });
      if (!loaded) {
        return;
      }
      const changes = presetChanges(records, store.presets.peek(), store.profileHidden.peek(), store.filterView.peek());
      for (const popup of presetPopups(changes, activeId, followed, resync)) {
        notifications.notify(popup);
      }
      emit("presetsReloaded");
    } finally {
      if (resync && !resyncAsked) {
        emit("resyncPresetsEnded");
      }
    }
  }

  /** One version check, which updates the server's version, library state, and readiness it finds. */
  async function checkVersionOnce(): Promise<void> {
    // The checks until the server is first ready are the startup's.
    const trace = bootstrapped ? newTrace() : startTrace;
    const outcome = await withTimeout((signal) => api.getJson("/api/version", { signal, trace }), VERSION_CHECK_TIMEOUT_MS);
    if (outcome.kind !== "answered") {
      // A 401 shows only the pairing prompt, which the request has asked for: the server answered, so it is reachable.
      // It isn't ready until the device pairs, so the check after pairing loads again what the 401s refused.
      // Otherwise the server wasn't reached, and the library state stays as last known.
      if (outcome.kind === "failed" && outcome.error instanceof UnauthorizedError) {
        lastCheck = "unauthorized";
        serverReady = false;
      } else {
        lastCheck = "unreachable";
      }
      updateReconnecting();
      return;
    }
    const version = outcome.value;
    const libraryState = version.libraryState;
    const libraryReady = libraryState === "ready";
    const settingsMessage = version.settingsMessage || null;
    // It pops up as the page first finds the server running with default settings, not on each check of that run.
    const newlyDefaultSettings = settingsMessage !== null && store.settingsMessage.peek() === null;
    lastCheck = "reached";
    batch(() => {
      store.serverVersion.value = version.assetsVersion;
      store.serverCapabilities.value = version.capabilities;
      store.pairingRequired.value = false;
      store.libraryState.value = libraryState;
      store.libraryMessage.value = libraryReady ? null : (version.libraryMessage ?? null);
      store.settingsMessage.value = settingsMessage;
      updateReconnecting();
    });
    if (newlyDefaultSettings) {
      notifications.notify({ kind: "connection", text: DEFAULT_SETTINGS_TITLE, detail: settingsMessage, key: "server-settings", warning: true });
    }
    if (!libraryReady) {
      serverReady = false;
      store.showPresetMenuMessage(NO_LIBRARY_TEXT);
      return;
    }
    if (!serverReady) {
      serverReady = true;
      bootstrapped = true;
      void api.log.info({ comp: "web.app", op: "BootstrapSession", cat: "lifecycle", msg: "Server ready.", context: { ...trace } });
      emit("serverReady");
      void loadPresets();
    }
  }

  /**
   * Compares the page's own build with the one the server's `index.html` names now. Once they differ, the server serves
   * a different build until the page reloads, so nothing more is fetched. A fetch that fails, an answer other than 200, or
   * an `index.html` that names no build changes nothing. Checks that overlap do no harm, since each compares with the
   * page's own build.
   */
  async function checkBuild(): Promise<void> {
    const pageBuild = options.pageBuild;
    if (!pageBuild || store.differentBuild.peek()) {
      return;
    }
    let served: WebUiBuild | null;
    try {
      const response = await api.request(api.url("/index.html"), { cache: "no-store" });
      if (response.status !== 200) {
        return;
      }
      served = webUiBuildOfHtml(await response.text());
    } catch {
      return;
    }
    if (!served || sameWebUiBuild(served, pageBuild) || store.differentBuild.peek()) {
      return;
    }
    store.differentBuild.value = true;
    void api.log.info({
      comp: "web.app",
      op: "CheckBuild",
      cat: "lifecycle",
      msg: "The server has a different WebUI build than this page.",
      context: { build: webUiBuildScriptName(pageBuild) }
    });
  }

  /**
   * Checks the server version, one check at a time: asked while one runs, it runs one more after it. Resolves once
   * no more is asked for, having asked for the next one when the last didn't reach the server while the stream is open.
   * After each check the server answers, beside the checks rather than inside them, the build check compares the page's
   * build with the server's.
   */
  function checkVersion(): Promise<void> {
    if (versionChecks) {
      checkAgain = true;
      return versionChecks;
    }
    versionChecks = (async () => {
      try {
        do {
          checkAgain = false;
          await checkVersionOnce();
          if (lastCheck !== "unreachable") {
            void checkBuild();
          }
        } while (checkAgain);
      } finally {
        versionChecks = null;
      }
      scheduleRecheck();
    })();
    return versionChecks;
  }

  function createEventStream(): SseClient {
    return createSseClient({
      sseUrl: options.sseUrl,
      identity: store.identity,
      createEventSource: options.createEventSource,
      onOpen() {
        void api.log.info({
          comp: "web.sse",
          op: "SseLifecycle",
          cat: "connection",
          msg: "Event stream connected.",
          data: { failedTries: failedOpens, downMs: lostAt === null ? undefined : Math.round(performance.now() - lostAt) }
        });
        failedOpens = 0;
        lostAt = null;
        streamFailed = false;
        streamState.value = "open";
        updateReconnecting();
        // The normal state shows nothing; Reconnected. pops up when Reconnecting… ends, here when only the stream had
        // failed, or once a check reaches the server.
        // The server may have come back, restarted, or found its library since the last check, so it checks again.
        void checkVersion();
      },
      onError() {
        // One entry for each time it's lost, however many tries it takes to come back.
        failedOpens += 1;
        if (lostAt === null) {
          lostAt = performance.now();
          void api.log.warn({ comp: "web.sse", op: "SseLifecycle", cat: "connection", msg: "Event stream lost, retrying.", data: { wasOpen: streamState.peek() === "open" } });
        }
        streamFailed = true;
        streamState.value = "reconnecting";
        cancelRecheck();
        updateReconnecting();
        // A server without a library refuses the stream, so the check tells that apart from one that can't be reached.
        // A server that asks for pairing refuses it too, and pairing checks the version itself.
        if (!store.pairingRequired.peek()) {
          void checkVersion();
        }
      },
      onRevision(revision) {
        lastEventRevision.value = revision;
      },
      onQuiet() {
        // The stream reopens as on focus, so it stays open unless the reopen fails.
        void api.log.info({ comp: "web.sse", op: "SseLifecycle", cat: "connection", msg: "Event stream went quiet, reopening.", data: { quietMs: SSE_QUIET_RECONNECT_MS } });
      },
      handlers: {
        itemStateChanged(payload) {
          emit("itemStateChanged", payload);
        },
        bulkItemStateChanged(payload) {
          emit("bulkItemStateChanged", payload);
        },
        itemRatingChanged(payload) {
          emit("itemRatingChanged", payload);
        },
        bulkItemRatingChanged(payload) {
          emit("bulkItemRatingChanged", payload);
        },
        itemMetadataChanged(payload) {
          emit("itemMetadataChanged", payload);
        },
        itemsRemoved(payload) {
          emit("itemsRemoved", payload);
        },
        playbackRecorded(payload) {
          emit("playbackRecorded", payload);
        },
        resumePositionChanged(payload) {
          emit("resumePositionChanged", payload);
        },
        resumePositionsCleared(payload) {
          emit("resumePositionsCleared", payload);
        },
        itemTagsChanged(payload) {
          emit("itemTagsChanged", payload);
        },
        itemPostersChanged(payload) {
          emit("itemPostersChanged", payload);
        },
        tagCatalogChanged(payload) {
          emit("tagCatalogChanged", payload);
        },
        sourceStateChanged(payload) {
          emit("sourceStateChanged", payload);
        },
        sourceAdded(payload) {
          emit("sourceAdded", payload);
        },
        sourceUpdated(payload) {
          emit("sourceUpdated", payload);
        },
        sourceRemoved(payload) {
          emit("sourceRemoved", payload);
        },
        presetCatalogChanged(payload) {
          recordPresetEvent(payload);
        },
        playlistCatalogChanged(payload) {
          emit("playlistCatalogChanged", payload);
        },
        profilesChanged(payload) {
          emit("profilesChanged", payload);
        },
        randomCycleChanged(payload) {
          emit("randomCycleChanged", payload);
        },
        playbackSettingsChanged(payload) {
          emit("playbackSettingsChanged", payload);
        },
        refreshStatusChanged(payload) {
          const snapshot = payload.snapshot;
          // A running refresh shows on the player's indicator; how it ended pops up.
          const progress = refreshProgress(snapshot);
          store.refreshProgress.value = progress;
          if (!progress) {
            showRefreshOutcome(snapshot);
          }
          // A finished refresh can add items and rewrite thumbnails, so the loaded window reloads once per run.
          const completedRunId = newRefreshCompletionRunId(snapshot, lastAppliedRefreshRunId);
          if (completedRunId) {
            lastAppliedRefreshRunId = completedRunId;
            emit("refreshCompleted", snapshot);
          }
          const keptSources = settledKeptSources(snapshot);
          const keptKey = JSON.stringify([snapshot.runId ?? null, keptSources.map((kept) => kept.sourceId)]);
          if (keptSources.length > 0 && keptKey !== lastKeptSourcesKey) {
            lastKeptSourcesKey = keptKey;
            emit("refreshKeptSources", keptSources);
          }
        },
        resyncRequired(payload) {
          resyncs.value += 1;
          // A refresh that ended while events were missed would otherwise stay showing.
          store.refreshProgress.value = null;
          // Presets changed while events were missed reload as for a preset event.
          resyncAsked = true;
          void presetReloads.request();
          emit("resyncRequired", payload);
        }
      }
    });
  }

  function connectEvents(): void {
    eventStream ??= createEventStream();
    eventStream.connect();
  }

  /**
   * The header's Pair pops up "Paired.". Pairing on start with the config's token, which the server gives only a
   * device it already accepts, isn't the user's action, so it pops up nothing.
   */
  async function pair(token: string, fromPairButton: boolean): Promise<void> {
    // Pair is disabled while the token is empty, so this sends nothing and says nothing.
    const trimmed = String(token || "").trim();
    if (!trimmed) {
      return;
    }
    const trace = newTrace();
    // Around the pairing prompt, since a 401 here is a wrong token, which says so rather than asking for pairing.
    let response: Response;
    try {
      response = await api.requestAroundPairing("/api/pair", (answer) => answer, { ...jsonPost({ token: trimmed }), trace });
    } catch (error) {
      noticeRequestFailure(dialogs, "Pairing failed", error);
      return;
    }
    if (!response.ok) {
      noticeRequestFailure(dialogs, "Pairing failed", await refusalError(response));
      return;
    }
    // The stream's failures were the server refusing a device that wasn't paired, so they don't show Reconnecting… once
    // the pairing prompt hides.
    streamFailed = false;
    updateReconnecting();
    store.pairingRequired.value = false;
    void api.log.info({ comp: "web.app", op: "PairDevice", cat: "access", msg: "Paired.", data: { fromPrompt: fromPairButton }, context: { ...trace } });
    if (fromPairButton) {
      notifications.notify({ kind: "actions", text: "Paired.", key: "pair" });
    }
    await checkVersion();
    if (lastCheck !== "reached") {
      return;
    }
    connectEvents();
  }

  function onVisibilityChange(): void {
    if (pageWindow?.document.visibilityState === "visible") connectEvents();
  }

  function addReconnectListeners(): void {
    pageWindow?.document.addEventListener("visibilitychange", onVisibilityChange);
    pageWindow?.addEventListener("focus", connectEvents);
    pageWindow?.addEventListener("pageshow", connectEvents);
    pageWindow?.addEventListener("online", connectEvents);
  }

  function removeReconnectListeners(): void {
    pageWindow?.document.removeEventListener("visibilitychange", onVisibilityChange);
    pageWindow?.removeEventListener("focus", connectEvents);
    pageWindow?.removeEventListener("pageshow", connectEvents);
    pageWindow?.removeEventListener("online", connectEvents);
  }

  return {
    streamState,
    lastEventRevision,
    resyncs,
    start() {
      addReconnectListeners();
      void api.log.info({
        comp: "web.app",
        op: "BootstrapSession",
        cat: "lifecycle",
        msg: "WebUI started.",
        context: { ...startTrace, build: options.pageBuild ? webUiBuildScriptName(options.pageBuild) : undefined }
      });
      void checkVersion();
      connectEvents();
      if (options.pairToken) {
        void pair(options.pairToken, false);
      }
    },
    stop() {
      removeReconnectListeners();
      eventStream?.stop();
      stopped = true;
      cancelRecheck();
      store.reconnecting.value = false;
      emit("stopped");
    },
    loadPresets: () => loadPresets(),
    pair: (token) => pair(token, true),
    on
  };
}
