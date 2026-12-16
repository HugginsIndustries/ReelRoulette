import { batch, signal, type ReadonlySignal } from "@preact/signals";
import type { ControlAccess } from "../api/controlAccess";
import { ControlSessionEnded, createControlRequests } from "../api/controlRequest";
import { HttpStatusError, noticeRequestFailure } from "../api/serverRequest";
import type { Dialogs } from "../dialogs/dialogs";
import { sourceName } from "../filter/filterDialogModel";
import type { Notifications } from "../notifications/notifications";
import type { AppApi } from "../state/appApi";
import type { DeviceStore } from "../state/deviceStore";
import type { ServerConnection, ServerConnectionEvents } from "../state/serverConnection";
import type { TagCatalog } from "../tags/tagCatalog";
import type { components } from "../types/openapi.generated";
import { createAdminLayout, type AdminLayout } from "./adminLayout";
import { CLEAR_ALL_STATS_MESSAGE, removeItemsMessage, removeSourceMessage, updateView } from "./adminModel";
import { createDuplicateReview, type DuplicateReview } from "./duplicateReview";
import { createLibraryTransfer, type LibraryTransfer } from "./libraryTransfer";
import { createLogViewer, type LogViewer } from "./logViewer";

type Schemas = components["schemas"];
type ControlStatusResponse = Schemas["ControlStatusResponse"];
type ServerUpdateStatusResponse = Schemas["ServerUpdateStatusResponse"];
type ServerUpdateActionResponse = Schemas["ServerUpdateActionResponse"];
type WebRuntimeSettingsSnapshot = Schemas["WebRuntimeSettingsSnapshot"];
type ControlRuntimeSettingsSnapshot = Schemas["ControlRuntimeSettingsSnapshot"];
type StartupLaunchStatus = Schemas["StartupLaunchStatus"];
type TmdbSettingsResponse = Schemas["TmdbSettingsResponse"];
type LibraryStatsResponse = Schemas["LibraryStatsResponse"];
type SourceStatsResponse = Schemas["SourceStatsResponse"];
type SourceMediaTypes = Schemas["SourceMediaTypes"];
type SourceContents = Schemas["SourceContents"];
type RefreshStatusSnapshot = Schemas["RefreshStatusSnapshot"];
type RefreshSettingsSnapshot = Schemas["RefreshSettingsSnapshot"];
type RefreshSettingsUpdateRequest = Schemas["RefreshSettingsUpdateRequest"];
type BackupSettingsSnapshot = Schemas["BackupSettingsSnapshot"];
type BackupSettingsUpdateRequest = Schemas["BackupSettingsUpdateRequest"];
type ResumeSettingsSnapshot = Schemas["ResumeSettingsSnapshot"];
type ResumeSettingsUpdateRequest = Schemas["ResumeSettingsUpdateRequest"];
type PlaybackSettingsSnapshot = Schemas["PlaybackSettingsSnapshot"];
type PlaybackSettingsUpdateRequest = Schemas["PlaybackSettingsUpdateRequest"];
type PlaybackDiagnosticsResponse = Schemas["PlaybackDiagnosticsResponse"];

/** Admin's pages, its Admin and Activity tabs. */
export const ADMIN_PAGES = ["admin", "activity"] as const;
export type AdminPage = (typeof ADMIN_PAGES)[number];

/** What admin has read from the server, each null until it has been read. */
export interface AdminData {
  status: ControlStatusResponse | null;
  update: ServerUpdateStatusResponse | null;
  web: WebRuntimeSettingsSnapshot | null;
  control: ControlRuntimeSettingsSnapshot | null;
  startup: StartupLaunchStatus | null;
  /** Whether the TMDB token is set, never the token. */
  tmdb: TmdbSettingsResponse | null;
  /** The library's totals, which name no profile, so they cover every source; null without a library. */
  library: LibraryStatsResponse | null;
  /**
   * The server's status of its last refresh run, as admin opened or as the last run since then finished or failed; null
   * without a library. A running refresh's progress comes from the store, as the player's indicator shows it.
   */
  refresh: RefreshStatusSnapshot | null;
  refreshSettings: RefreshSettingsSnapshot | null;
  backup: BackupSettingsSnapshot | null;
  resume: ResumeSettingsSnapshot | null;
  playback: PlaybackSettingsSnapshot | null;
  /** The live playback sessions and the encode slots, read while the Activity tab shows; null before the first read. */
  playbackDiagnostics: PlaybackDiagnosticsResponse | null;
}

export interface WebAccessValues {
  bindOnLan: boolean;
  port: number;
  mdnsEnabled: boolean;
  lanHostname: string;
  tokenRequired: boolean;
  sharedToken: string;
}

export interface ControlValues {
  token: string;
  devChannel: boolean;
  launchOnStartup: boolean;
}

/**
 * How adding or saving a source went: saved, refused with the sentence for the path field, or not saved, as the notice
 * or the question before it said.
 */
export type SourceSaveResult = { saved: true } | { saved: false; problem: string | null };

/**
 * The server's answer for a typed folder: why it can't be added, or a source can't move there, as the sentence for the
 * path field, or null when it can; and the name a source added there shows without one of its own, or null for a path
 * that isn't a full one.
 */
export interface SourcePathCheck {
  message: string | null;
  defaultName: string | null;
}

/**
 * The admin section: an overlay over the whole page, as Auto Tag is, that opens behind the control-token check, reads
 * the server's status and settings through the control routes while it shows, and saves them back. It asks no profile,
 * so it covers the whole library.
 */
export interface Admin {
  readonly open: ReadonlySignal<boolean>;
  readonly page: ReadonlySignal<AdminPage>;
  readonly data: ReadonlySignal<AdminData>;
  /** True while this page's update download is under way. */
  readonly downloading: ReadonlySignal<boolean>;
  /**
   * Count each load of a card's settings, so its fields take the server's values: both settings cards' as admin opens,
   * and each card's own as it saves, which leaves the other card's unsaved edits alone.
   */
  readonly webRevision: ReadonlySignal<number>;
  readonly controlRevision: ReadonlySignal<number>;
  /** The Admin tab's layout on this device, which Edit Layout changes. */
  readonly layout: AdminLayout;
  /** The Activity tab's Log Viewer, which reads the log while that tab shows. */
  readonly logViewer: LogViewer;
  /** The Duplicates card's scan and the review it opens over admin's contents. */
  readonly duplicates: DuplicateReview;
  /** The library transfer card's export and import, and the Backups card's restore list. */
  readonly transfer: LibraryTransfer;
  /**
   * Opens admin: on the server machine or with a control session at once, and otherwise once the control-token prompt
   * accepts the token; nothing shows before.
   */
  show(): Promise<void>;
  /**
   * Back to the player, ending Edit Layout and duplicate review, and canceling an import waiting for its source
   * folders. A download under way goes on.
   */
  close(): void;
  showPage(page: AdminPage): void;
  /** Refresh Status: reads the server's status, its update status, and the library's totals again. */
  refreshStatus(): Promise<void>;
  restart(): Promise<void>;
  stop(): Promise<void>;
  checkForUpdates(): Promise<void>;
  downloadUpdate(): Promise<void>;
  applyUpdate(): Promise<void>;
  saveWebAccess(values: WebAccessValues): Promise<boolean>;
  saveControl(values: ControlValues): Promise<boolean>;
  /**
   * Saves the TMDB token, trimmed, which the server checks with TMDB first, answering whether it was saved. A token TMDB
   * refuses shows in the notice, and one TMDB couldn't check is saved and said so.
   */
  saveTmdbToken(token: string): Promise<boolean>;
  /** Asks first, then clears the TMDB token, answering whether it was cleared. */
  clearTmdbToken(): Promise<boolean>;
  /**
   * Asks the server whether the folder at `rootPath` can be added, and the name a source added there would show. A check
   * that fails answers no message and no name, so the dialog's Save, which the server checks again, decides. With
   * `forImport`, it asks only whether it is a full path to a folder on the server, for an import's source folder, and
   * with `sourceId`, whether that source can move there.
   */
  checkSourcePath(rootPath: string, options?: { forImport?: boolean; sourceId?: string }): Promise<SourcePathCheck>;
  /**
   * Adds the folder at `rootPath` as a source named `name`, trimmed, or after its folder when it's blank, that takes
   * `mediaTypes` and holds `contents`, which starts a refresh.
   */
  addSource(rootPath: string, name: string, mediaTypes: SourceMediaTypes, contents: SourceContents): Promise<SourceSaveResult>;
  /**
   * Saves a source's folder, name, media types, and contents, asking first when that would remove items, and answers
   * how it went, so Edit Source can close or flag the folder. Another folder than its own moves the source there. A
   * move, or a change to the media types or the contents, starts a refresh.
   */
  updateSource(source: SourceStatsResponse, rootPath: string, name: string, mediaTypes: SourceMediaTypes, contents: SourceContents): Promise<SourceSaveResult>;
  setSourceEnabled(source: SourceStatsResponse, enabled: boolean): Promise<void>;
  /** Asks first, then removes a source, its files staying on disk, answering whether it was removed. */
  removeSource(source: SourceStatsResponse): Promise<boolean>;
  /** Refresh Now and Refresh sources: starts a refresh of every source, which the player's indicator and the bell show. */
  startRefresh(): Promise<void>;
  /** Saves the refresh settings `changes` names, the server keeping the rest, answering whether they were saved. */
  saveRefreshSettings(changes: RefreshSettingsUpdateRequest): Promise<boolean>;
  /** Clear All Playback Stats…: asks first, then clears every item's plays and last played. */
  clearAllPlaybackStats(): Promise<void>;
  /** Saves the backup settings `changes` names, the server keeping the rest, answering whether they were saved. */
  saveBackupSettings(changes: BackupSettingsUpdateRequest): Promise<boolean>;
  /** Saves the resume settings `changes` names, the server keeping the rest, answering whether they were saved. */
  saveResumeSettings(changes: ResumeSettingsUpdateRequest): Promise<boolean>;
  /** Saves the playback settings `changes` names, the server keeping the rest, answering whether they were saved. */
  savePlaybackSettings(changes: PlaybackSettingsUpdateRequest): Promise<boolean>;
}

export interface AdminOptions {
  api: Pick<AppApi, "requestAroundPairing" | "url">;
  controlAccess: Pick<ControlAccess, "ensure">;
  dialogs: Pick<Dialogs, "notice" | "confirm">;
  notifications: Pick<Notifications, "notify">;
  device: DeviceStore;
  /** The server connection, whose source events and finished refreshes read the library's totals again while admin shows. */
  connection: Pick<ServerConnection, "on">;
  /** The most rows the Log Viewer's live polls add to, as `createLogViewer` takes it. */
  logHeldMax: number;
  /** The tag catalog, which names duplicate review's files' tags. */
  tagCatalog: Pick<TagCatalog, "catalog" | "ensureLoaded">;
}

/** How often admin reads the server's status while it shows: its clients, its API events, and its library state. */
export const STATUS_POLL_MS = 3000;
/** How often admin reads the update status while it shows, as the server's own check runs in the background. */
export const UPDATE_POLL_MS = 15000;

const OPEN_FAILED = "Opening admin failed";
/**
 * What changes the sources' totals: changes to the sources, made here or by another admin, finished refreshes, and files
 * removed here or on another device, by delete files, duplicate apply, or a refresh, or the resync the server sends in
 * place of a removal past 1,000 items.
 */
const SOURCE_EVENTS: ReadonlyArray<keyof ServerConnectionEvents> = [
  "sourceAdded",
  "sourceUpdated",
  "sourceStateChanged",
  "sourceRemoved",
  "refreshCompleted",
  "itemsRemoved",
  "resyncRequired"
];
/** What enabling, disabling, and removing a source pop up after their acknowledgment. */
const EVERYWHERE = "ReelRoulette updates the library everywhere it's open.";
const EMPTY_DATA: AdminData = {
  status: null,
  update: null,
  web: null,
  control: null,
  startup: null,
  tmdb: null,
  library: null,
  refresh: null,
  refreshSettings: null,
  backup: null,
  resume: null,
  playback: null,
  playbackDiagnostics: null
};

export function createAdmin({ api, controlAccess, dialogs, notifications, device, connection, logHeldMax, tagCatalog }: AdminOptions): Admin {
  const control = createControlRequests(api);
  const layout = createAdminLayout({ device, dialogs });
  const open = signal(false);
  const page = signal<AdminPage>("admin");
  const data = signal<AdminData>(EMPTY_DATA);
  const downloading = signal(false);
  const webRevision = signal(0);
  const controlRevision = signal(0);
  let timers: ReturnType<typeof setInterval>[] = [];
  let regaining = false;
  const logViewer = createLogViewer({ control, failed, heldMax: logHeldMax });
  const duplicates = createDuplicateReview({ control, dialogs, device, tagCatalog, connection, done, failed });
  const transfer = createLibraryTransfer({ control, dialogs, done, failed });

  /** The Log Viewer reads the log while admin shows its Activity tab, and not while it asks for the token again. */
  let diagnosticsTimer: ReturnType<typeof setInterval> | null = null;

  /** The Activity tab's reads, the Log Viewer's and the playback sessions', which go on while the tab shows. */
  function syncActivity(): void {
    const active = open.peek() && page.peek() === "activity" && !regaining;
    logViewer.setActive(active);
    if (active && diagnosticsTimer === null) {
      void loadPlaybackDiagnostics();
      diagnosticsTimer = setInterval(() => void loadPlaybackDiagnostics(), STATUS_POLL_MS);
    } else if (!active && diagnosticsTimer !== null) {
      clearInterval(diagnosticsTimer);
      diagnosticsTimer = null;
    }
  }

  function set(patch: Partial<AdminData>): void {
    data.value = { ...data.peek(), ...patch };
  }

  /** An acknowledgment, as a Your actions popup, since admin has no status line. */
  function done(text: string): void {
    notifications.notify({ kind: "actions", text });
  }

  /**
   * A failure: a lost control session asks for the token again, and anything else shows in the notice, worded with
   * what failed, unless `quiet`, as for the reads admin repeats while it shows.
   */
  function failed(what: string, error: unknown, quiet = false): void {
    if (error instanceof ControlSessionEnded) {
      void regainSession();
      return;
    }
    if (!quiet) noticeRequestFailure(dialogs, what, error);
  }

  /** The control session ended, as when the token changed on another machine: the token again, or back to the player. */
  async function regainSession(): Promise<void> {
    if (regaining || !open.peek()) return;
    regaining = true;
    stopPolling();
    syncActivity();
    const allowed = await controlAccess.ensure(OPEN_FAILED);
    regaining = false;
    syncActivity();
    if (!open.peek()) return;
    if (allowed) {
      startPolling();
      void loadAll();
    } else {
      close();
    }
  }

  async function loadStatus(quiet: boolean): Promise<void> {
    try {
      const status = await control.get("/control/status");
      const hadLibrary = data.peek().status?.libraryState === "ready";
      set({ status });
      if (status.libraryState !== "ready") {
        set({ library: null, refresh: null });
      } else if (!hadLibrary || !quiet) {
        await Promise.all([loadLibrary(), loadRefresh()]);
      }
    } catch (error) {
      failed(OPEN_FAILED, error, quiet);
    }
  }

  async function loadLibrary(): Promise<void> {
    try {
      set({ library: await control.get("/api/library/stats") });
    } catch (error) {
      // The Library line stays empty; the status says whether there is a library.
      failed(OPEN_FAILED, error, true);
    }
  }

  async function loadRefresh(): Promise<void> {
    try {
      set({ refresh: await control.get("/api/refresh/status") });
    } catch (error) {
      // The Library refresh card's line says no refresh has run until one finishes.
      failed(OPEN_FAILED, error, true);
    }
  }

  async function loadRefreshSettings(quiet: boolean): Promise<void> {
    try {
      set({ refreshSettings: await control.get("/api/refresh/settings") });
    } catch (error) {
      failed(OPEN_FAILED, error, quiet);
    }
  }

  async function loadBackupSettings(): Promise<void> {
    try {
      set({ backup: await control.get("/api/backup/settings") });
    } catch (error) {
      failed(OPEN_FAILED, error);
    }
  }

  async function loadResumeSettings(): Promise<void> {
    try {
      set({ resume: await control.get("/api/resume/settings") });
    } catch (error) {
      failed(OPEN_FAILED, error);
    }
  }

  let readingDiagnostics = false;

  /**
   * The playback sessions. A tick that comes while a read is still out, as over a slow connection, asks for nothing, so
   * no late answer takes the place of a newer one.
   */
  async function loadPlaybackDiagnostics(): Promise<void> {
    if (readingDiagnostics) return;
    readingDiagnostics = true;
    try {
      set({ playbackDiagnostics: await control.get("/control/playback/diagnostics") });
    } catch (error) {
      // The card keeps its last read until the next one.
      failed(OPEN_FAILED, error, true);
    } finally {
      readingDiagnostics = false;
    }
  }

  async function loadPlaybackSettings(): Promise<void> {
    try {
      set({ playback: await control.get("/api/playback/settings") });
    } catch (error) {
      failed(OPEN_FAILED, error);
    }
  }

  // While admin shows with a library, the Server and Sources cards follow the changes to the sources' totals.
  for (const event of SOURCE_EVENTS) {
    connection.on(event, () => {
      if (open.peek() && data.peek().status?.libraryState === "ready") void loadLibrary();
    });
  }

  // After an import or a restore, here or on another device, the backup of the library it replaced heads the restore
  // list, which works with or without a library, and the server's refresh status starts over, so with a library the
  // Library refresh card reads it again.
  connection.on("resyncRequired", () => {
    if (!open.peek()) return;
    void transfer.loadBackups(true);
    if (data.peek().status?.libraryState === "ready") void loadRefresh();
  });

  // A finished or failed refresh is the Library refresh card's last refresh, and it may have cleared a forced rescan,
  // which the server does once that stage ends, so the settings are read again.
  connection.on("refreshCompleted", (snapshot) => {
    if (!open.peek()) return;
    set({ refresh: snapshot });
    void loadRefreshSettings(true);
  });

  /**
   * Sends a change to a source and pops up `text`, answering whether it was made. Either way the library's totals are
   * read again, so the Sources card shows the sources as the server has them, a switch a failure left included.
   */
  async function sourceChange(source: SourceStatsResponse, action: "enabled" | "remove", body: unknown, what: string, text: string): Promise<boolean> {
    const result = await saveSource(() => control.post(`/api/sources/{sourceId}/${action}`, body, { params: { sourceId: source.sourceId } }), what, text);
    return result.saved;
  }

  /**
   * Sends a source's change, pops up `text` once it's saved, and reads the sources again either way. With `folderTyped`,
   * a 400 with a reason is the server's refusal of the folder typed, which changed since it was checked: its sentence is
   * answered for the path field. Any other failure says what failed in the notice.
   */
  async function saveSource(send: () => Promise<unknown>, what: string, text: string, folderTyped = false): Promise<SourceSaveResult> {
    try {
      await send();
      done(text);
      return { saved: true };
    } catch (error) {
      if (folderTyped && error instanceof HttpStatusError && error.status === 400 && error.reason) return { saved: false, problem: error.reason };
      failed(what, error);
      return { saved: false, problem: null };
    } finally {
      await loadLibrary();
    }
  }

  async function loadUpdate(quiet: boolean): Promise<void> {
    try {
      set({ update: await control.get("/control/update/status") });
    } catch (error) {
      failed(OPEN_FAILED, error, quiet);
    }
  }

  async function loadSettings(): Promise<void> {
    try {
      const [web, settings, startup, tmdb] = await Promise.all([
        control.get("/api/web-runtime/settings"),
        control.get("/control/settings"),
        control.get("/control/startup"),
        control.get("/control/tmdb-settings")
      ]);
      batch(() => {
        set({ web, control: settings, startup, tmdb });
        webRevision.value++;
        controlRevision.value++;
      });
    } catch (error) {
      failed(OPEN_FAILED, error);
    }
  }

  async function loadAll(): Promise<void> {
    await Promise.all([
      loadStatus(false),
      loadUpdate(false),
      loadSettings(),
      loadRefreshSettings(false),
      loadBackupSettings(),
      loadResumeSettings(),
      loadPlaybackSettings(),
      transfer.loadBackups(false)
    ]);
  }

  function startPolling(): void {
    stopPolling();
    timers = [setInterval(() => void loadStatus(true), STATUS_POLL_MS), setInterval(() => void loadUpdate(true), UPDATE_POLL_MS)];
  }

  function stopPolling(): void {
    timers.forEach((timer) => clearInterval(timer));
    timers = [];
  }

  function close(): void {
    if (!open.peek()) return;
    stopPolling();
    batch(() => {
      layout.setEditing(false);
      duplicates.close();
      transfer.cancelImport();
      open.value = false;
    });
    syncActivity();
  }

  /** Sends an update action and takes the update status it answers; a refused action shows its reason. */
  async function updateAction(
    route: "/control/update/check" | "/control/update/download" | "/control/update/apply",
    what: string
  ): Promise<ServerUpdateActionResponse | null> {
    try {
      const answer = await control.post(route);
      set({ update: answer });
      if (!answer.accepted) void dialogs.notice(`${what}: ${answer.message}`, `${what}.`);
      return answer;
    } catch (error) {
      failed(what, error);
      return null;
    }
  }

  /**
   * Saves a settings card's changed fields with `save`, which takes the server's answer, the route keeping the rest, and
   * pops up `text`, answering whether they were saved.
   */
  async function saveSettings(save: () => Promise<void>, what: string, text: string): Promise<boolean> {
    try {
      await save();
      done(text);
      return true;
    } catch (error) {
      failed(what, error);
      return false;
    }
  }

  async function lifecycle(route: "/control/restart" | "/control/stop", what: string, text: string): Promise<void> {
    try {
      await control.post(route);
      done(text);
    } catch (error) {
      failed(what, error);
    }
  }

  return {
    open,
    page,
    data,
    downloading,
    webRevision,
    controlRevision,
    layout,
    logViewer,
    duplicates,
    transfer,

    async show() {
      if (open.peek()) return;
      if (!(await controlAccess.ensure(OPEN_FAILED))) return;
      open.value = true;
      startPolling();
      syncActivity();
      await loadAll();
    },

    close,

    // Edit Layout belongs to the Admin tab, so the Activity tab ends it.
    showPage(next) {
      batch(() => {
        if (next !== "admin") layout.setEditing(false);
        page.value = next;
      });
      syncActivity();
    },

    async refreshStatus() {
      await Promise.all([loadStatus(false), loadUpdate(false)]);
    },

    restart: () => lifecycle("/control/restart", "Restarting the server failed", "Restarting the server…"),

    stop: () => lifecycle("/control/stop", "Stopping the server failed", "Stopping the server…"),

    async checkForUpdates() {
      await updateAction("/control/update/check", "Checking for updates failed");
    },

    async downloadUpdate() {
      const { target } = updateView(data.peek().update, false);
      const confirmed = await dialogs.confirm({
        message: `Download update ${target} now? The server will not restart until you choose Apply & Restart.`,
        confirmLabel: "Download"
      });
      if (!confirmed || downloading.peek()) return;
      // The server answers once the download finishes or fails. The request goes on if admin closes meanwhile, since
      // ending it would cancel the download.
      downloading.value = true;
      try {
        await updateAction("/control/update/download", "Downloading the update failed");
      } finally {
        downloading.value = false;
      }
    },

    async applyUpdate() {
      const { target } = updateView(data.peek().update, false);
      const confirmed = await dialogs.confirm({
        message: `Apply ${target} and restart the server now? Admin will disconnect while the server restarts.`,
        confirmLabel: "Apply & Restart"
      });
      if (!confirmed) return;
      const answer = await updateAction("/control/update/apply", "Applying the update failed");
      if (answer?.accepted) done("Applying the update and restarting…");
    },

    async saveWebAccess(values) {
      if (!data.peek().web) return false;
      try {
        const web = await control.post("/api/web-runtime/settings", {
          port: values.port,
          bindOnLan: values.bindOnLan,
          mdnsEnabled: values.mdnsEnabled,
          lanHostname: values.lanHostname.trim(),
          authMode: values.tokenRequired ? "TokenRequired" : "Off",
          // Blank clears the token; null would keep it.
          sharedToken: values.sharedToken.trim()
        } satisfies Schemas["WebRuntimeSettingsUpdateRequest"]);
        batch(() => {
          set({ web });
          webRevision.value++;
        });
        done("Web access settings saved. Port, LAN listening, authentication, and token changes apply at the server's next start.");
        return true;
      } catch (error) {
        failed("Saving web access settings failed", error);
        return false;
      }
    },

    async saveControl(values) {
      const { control: loaded, startup } = data.peek();
      if (!loaded) return false;
      const token = values.token.trim();
      if (token !== (loaded.adminSharedToken ?? "")) {
        const confirmed = await dialogs.confirm({
          message: "Change the control token? Other machines will be signed out and need the new token to open Admin.",
          confirmLabel: "Change Token",
          danger: true
        });
        if (!confirmed) return false;
      }
      try {
        const answer = await control.post("/control/settings", {
          adminAuthMode: "TokenRequired",
          adminSharedToken: token,
          devChannelEnabled: values.devChannel
        });
        if (!answer.result.accepted) {
          const why = (answer.result.errors ?? []).join(" ") || answer.result.message;
          void dialogs.notice(`Saving control settings failed: ${why}`, "Saving control settings failed.");
          return false;
        }
        set({ control: answer.settings });
      } catch (error) {
        failed("Saving control settings failed", error);
        return false;
      }
      // Launch Server on Startup is its own route, sent only when it changed, since a server that can't register itself
      // refuses even an unchanged value.
      let saved = true;
      if (startup?.supported && values.launchOnStartup !== startup.launchServerOnStartup) {
        try {
          const result = await control.post("/control/startup", { launchServerOnStartup: values.launchOnStartup });
          set({ startup: { supported: result.supported, launchServerOnStartup: result.launchServerOnStartup, message: result.message } });
        } catch (error) {
          failed("Saving Launch Server on Startup failed", error);
          saved = false;
        }
      }
      controlRevision.value++;
      if (saved) done("Control settings saved.");
      return saved;
    },

    async saveTmdbToken(token) {
      try {
        const answer = await control.post("/control/tmdb-settings", { token: token.trim() });
        set({ tmdb: { tokenSet: answer.tokenSet } });
        done(answer.checked ? "TMDB token saved." : "TMDB token saved. TMDB couldn't be reached to check it, so the next fetch will tell.");
        return true;
      } catch (error) {
        failed("Saving the TMDB token failed", error);
        return false;
      }
    },

    async clearTmdbToken() {
      const confirmed = await dialogs.confirm({
        message: "Clear the TMDB token? Movies won't be fetched from TMDB until a token is saved again.",
        confirmLabel: "Clear Token",
        danger: true
      });
      if (!confirmed) return false;
      try {
        const answer = await control.post("/control/tmdb-settings", { token: null });
        set({ tmdb: { tokenSet: answer.tokenSet } });
        done("TMDB token cleared.");
        return true;
      } catch (error) {
        failed("Clearing the TMDB token failed", error);
        return false;
      }
    },

    async checkSourcePath(rootPath, options) {
      const body: Schemas["SourcePathRequest"] = options?.forImport
        ? { rootPath, forImport: true }
        : options?.sourceId
          ? { rootPath, sourceId: options.sourceId }
          : { rootPath };
      try {
        const answer = await control.post("/api/sources/check-path", body);
        return { message: answer.message?.trim() || null, defaultName: answer.defaultName?.trim() || null };
      } catch (error) {
        failed("Checking the path failed", error, true);
        return { message: null, defaultName: null };
      }
    },

    async addSource(rootPath, name, mediaTypes, contents) {
      // A blank name sends none, so the server names the source after its folder.
      const displayName = name.trim();
      const body: Schemas["AddSourceRequest"] = displayName ? { rootPath, displayName, mediaTypes, contents } : { rootPath, mediaTypes, contents };
      return saveSource(() => control.post("/api/sources/add", body), "Adding the source failed", "Source added. Refreshing the library…", true);
    },

    async updateSource(source, rootPath, name, mediaTypes, contents) {
      const message = removeItemsMessage(source, mediaTypes);
      if (message && !(await dialogs.confirm({ message, confirmLabel: "Remove", danger: true }))) return { saved: false, problem: null };
      const body: Schemas["UpdateSourceRequest"] = { rootPath, displayName: name.trim(), mediaTypes, contents };
      const moves = rootPath !== source.rootPath;
      const refreshes = moves || mediaTypes !== source.mediaTypes || contents !== source.contents;
      return saveSource(
        () => control.post("/api/sources/{sourceId}/update", body, { params: { sourceId: source.sourceId } }),
        "Saving the source failed",
        refreshes ? "Source saved. Refreshing the library…" : "Source saved.",
        moves
      );
    },

    async setSourceEnabled(source, enabled) {
      const what = enabled ? "Enabling the source failed" : "Disabling the source failed";
      await sourceChange(source, "enabled", { isEnabled: enabled }, what, `${sourceName(source)} ${enabled ? "enabled" : "disabled"}. ${EVERYWHERE}`);
    },

    async removeSource(source) {
      const confirmed = await dialogs.confirm({ message: removeSourceMessage(sourceName(source)), confirmLabel: "Remove", danger: true });
      return confirmed && (await sourceChange(source, "remove", undefined, "Removing the source failed", `Source removed. ${EVERYWHERE}`));
    },

    async startRefresh() {
      try {
        await control.post("/api/refresh/start");
      } catch (error) {
        failed("Refreshing the library failed", error);
      }
    },

    saveRefreshSettings: (changes) =>
      saveSettings(
        async () => set({ refreshSettings: await control.post("/api/refresh/settings", changes) }),
        "Saving refresh settings failed",
        "Refresh settings saved."
      ),

    async clearAllPlaybackStats() {
      if (!(await dialogs.confirm({ message: CLEAR_ALL_STATS_MESSAGE, confirmLabel: "Clear", danger: true }))) return;
      try {
        // The route clears every item only with allItems, and an id list only those items.
        await control.post("/api/playback/clear-stats", { allItems: true } satisfies Schemas["ClearPlaybackStatsRequest"]);
        done("Cleared the library's playback stats.");
      } catch (error) {
        failed("Clearing the playback stats failed", error);
      }
    },

    saveBackupSettings: (changes) =>
      saveSettings(
        async () => set({ backup: await control.post("/api/backup/settings", changes) }),
        "Saving backup settings failed",
        "Backup settings saved."
      ),

    saveResumeSettings: (changes) =>
      saveSettings(
        async () => set({ resume: await control.post("/api/resume/settings", changes) }),
        "Saving resume settings failed",
        "Resume settings saved."
      ),

    savePlaybackSettings: (changes) =>
      saveSettings(
        async () => set({ playback: await control.post("/api/playback/settings", changes) }),
        "Saving playback settings failed",
        "Playback settings saved."
      )
  };
}
