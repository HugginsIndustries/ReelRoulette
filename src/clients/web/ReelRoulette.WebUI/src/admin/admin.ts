import { batch, signal, type ReadonlySignal } from "@preact/signals";
import type { ControlAccess } from "../api/controlAccess";
import { ControlSessionEnded, createControlRequests } from "../api/controlRequest";
import { HttpStatusError, noticeRequestFailure } from "../api/serverRequest";
import type { Dialogs } from "../dialogs/dialogs";
import type { Notifications } from "../notifications/notifications";
import type { AppApi } from "../state/appApi";
import type { DeviceStore } from "../state/deviceStore";
import type { ServerConnection, ServerConnectionEvents } from "../state/serverConnection";
import type { components } from "../types/openapi.generated";
import { createAdminLayout, type AdminLayout } from "./adminLayout";
import { CLEAR_ALL_STATS_MESSAGE, removeSourceMessage, sourceName, updateView, type TestingFlag } from "./adminModel";
import { createDuplicateReview, type DuplicateReview } from "./duplicateReview";
import { createLibraryTransfer, type LibraryTransfer } from "./libraryTransfer";
import { createLogViewer, type LogViewer } from "./logViewer";

type Schemas = components["schemas"];
type ControlStatusResponse = Schemas["ControlStatusResponse"];
type ServerUpdateStatusResponse = Schemas["ServerUpdateStatusResponse"];
type ServerUpdateActionResponse = Schemas["ServerUpdateActionResponse"];
type WebRuntimeSettingsSnapshot = Schemas["WebRuntimeSettingsSnapshot"];
type ControlRuntimeSettingsSnapshot = Schemas["ControlRuntimeSettingsSnapshot"];
type ControlSettingsApplyResponse = Schemas["ControlSettingsApplyResponse"];
type StartupLaunchStatus = Schemas["StartupLaunchStatus"];
type StartupLaunchResult = Schemas["StartupLaunchResult"];
type OperatorTestingStateSnapshot = Schemas["OperatorTestingStateSnapshot"];
type OperatorTestingActionResponse = Schemas["OperatorTestingActionResponse"];
type LibraryStatsResponse = Schemas["LibraryStatsResponse"];
type RestartResponse = Schemas["RestartResponse"];
type SourceStatsResponse = Schemas["SourceStatsResponse"];
type SourceResponse = Schemas["SourceResponse"];
type SourcePathCheckResponse = Schemas["SourcePathCheckResponse"];
type RefreshStatusSnapshot = Schemas["RefreshStatusSnapshot"];
type RefreshSettingsSnapshot = Schemas["RefreshSettingsSnapshot"];
type RefreshSettingsUpdateRequest = Schemas["RefreshSettingsUpdateRequest"];
type BackupSettingsSnapshot = Schemas["BackupSettingsSnapshot"];
type BackupSettingsUpdateRequest = Schemas["BackupSettingsUpdateRequest"];
type ClearPlaybackStatsResponse = Schemas["ClearPlaybackStatsResponse"];

export type AdminPage = "admin" | "activity";

/** What admin has read from the server, each null until it has been read. */
export interface AdminData {
  status: ControlStatusResponse | null;
  update: ServerUpdateStatusResponse | null;
  web: WebRuntimeSettingsSnapshot | null;
  control: ControlRuntimeSettingsSnapshot | null;
  startup: StartupLaunchStatus | null;
  testing: OperatorTestingStateSnapshot | null;
  /** The library's totals, which name no profile, so they cover every source; null without a library. */
  library: LibraryStatsResponse | null;
  /**
   * The server's status of its last refresh run, as admin opened or as the last run since then finished or failed; null
   * without a library. A running refresh's progress comes from the store, as the player's indicator shows it.
   */
  refresh: RefreshStatusSnapshot | null;
  refreshSettings: RefreshSettingsSnapshot | null;
  backup: BackupSettingsSnapshot | null;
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

export type TestingValues = { testingModeEnabled: boolean } & Record<TestingFlag, boolean>;

/** How adding a source went: added, refused with the sentence for the path field, or failed, as the notice said. */
export type AddSourceResult = { added: true } | { added: false; problem: string | null };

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
  readonly testingRevision: ReadonlySignal<number>;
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
  applyTesting(values: TestingValues): Promise<void>;
  resetTesting(): Promise<void>;
  /**
   * Asks the server whether the folder at `rootPath` can be added, and answers why not, as the sentence for the path
   * field, or null when it can. A check that fails answers null, so Add Source, which the server checks again, decides.
   * With `forImport`, it asks only whether it is a full path to a folder on the server, for an import's source folder.
   */
  checkSourcePath(rootPath: string, options?: { forImport?: boolean }): Promise<string | null>;
  /** Adds the folder at `rootPath` as a source, which starts a refresh. */
  addSource(rootPath: string): Promise<AddSourceResult>;
  /** Renames a source, answering whether it was renamed, so Edit Source can close. */
  renameSource(source: SourceStatsResponse, name: string): Promise<boolean>;
  setSourceEnabled(source: SourceStatsResponse, enabled: boolean): Promise<void>;
  /** Asks first, then removes a source, its files staying on disk, answering whether it was removed. */
  removeSource(source: SourceStatsResponse): Promise<boolean>;
  /** Refresh Now and Refresh Sources: starts a refresh of every source, which the player's indicator and the bell show. */
  startRefresh(): Promise<void>;
  /** Saves the refresh settings `changes` names, the server keeping the rest, answering whether they were saved. */
  saveRefreshSettings(changes: RefreshSettingsUpdateRequest): Promise<boolean>;
  /** Clear All Playback Stats…: asks first, then clears every item's plays and last played. */
  clearAllPlaybackStats(): Promise<void>;
  /** Saves the backup settings `changes` names, the server keeping the rest, answering whether they were saved. */
  saveBackupSettings(changes: BackupSettingsUpdateRequest): Promise<boolean>;
}

export interface AdminOptions {
  api: Pick<AppApi, "requestAroundPairing" | "url">;
  controlAccess: Pick<ControlAccess, "ensure">;
  dialogs: Pick<Dialogs, "notice" | "confirm">;
  notifications: Pick<Notifications, "notify">;
  device: DeviceStore;
  /** The server connection, whose source events and finished refreshes read the library's totals again while admin shows. */
  connection: Pick<ServerConnection, "on">;
}

/** How often admin reads the server's status while it shows: its clients, its API events, and its library state. */
export const STATUS_POLL_MS = 3000;
/** How often admin reads the update status while it shows, as the server's own check runs in the background. */
export const UPDATE_POLL_MS = 15000;

const OPEN_FAILED = "Opening admin failed";
/**
 * What changes the sources' totals: changes to the sources, made here or by another admin, finished refreshes, and files
 * deleted here or on another device, by delete files or duplicate apply, or the resync the server sends in place of a
 * removal past 1,000 items.
 */
const SOURCE_EVENTS: ReadonlyArray<keyof ServerConnectionEvents> = [
  "sourceAdded",
  "sourceRenamed",
  "sourceStateChanged",
  "sourceRemoved",
  "refreshCompleted",
  "itemsRemoved",
  "resyncRequired"
];
/** What enabling, disabling, and removing a source pop up after their acknowledgment. */
const EVERYWHERE = "ReelRoulette updates the library everywhere it's open.";
const EMPTY_DATA: AdminData = { status: null, update: null, web: null, control: null, startup: null, testing: null, library: null, refresh: null, refreshSettings: null, backup: null };

export function createAdmin({ api, controlAccess, dialogs, notifications, device, connection }: AdminOptions): Admin {
  const control = createControlRequests(api);
  const layout = createAdminLayout({ device, dialogs });
  const open = signal(false);
  const page = signal<AdminPage>("admin");
  const data = signal<AdminData>(EMPTY_DATA);
  const downloading = signal(false);
  const webRevision = signal(0);
  const controlRevision = signal(0);
  const testingRevision = signal(0);
  let timers: ReturnType<typeof setInterval>[] = [];
  let regaining = false;
  const logViewer = createLogViewer({ control, failed });
  const duplicates = createDuplicateReview({ control, dialogs, device, done, failed });
  const transfer = createLibraryTransfer({ control, dialogs, done, failed });

  /** The Log Viewer reads the log while admin shows its Activity tab, and not while it asks for the token again. */
  function syncLogViewer(): void {
    logViewer.setActive(open.peek() && page.peek() === "activity" && !regaining);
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
    syncLogViewer();
    const allowed = await controlAccess.ensure(OPEN_FAILED);
    regaining = false;
    syncLogViewer();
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
      const status = await control.get<ControlStatusResponse>("/control/status");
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
      set({ library: await control.get<LibraryStatsResponse>("/api/library/stats") });
    } catch (error) {
      // The Library line stays empty; the status says whether there is a library.
      failed(OPEN_FAILED, error, true);
    }
  }

  async function loadRefresh(): Promise<void> {
    try {
      set({ refresh: await control.get<RefreshStatusSnapshot>("/api/refresh/status") });
    } catch (error) {
      // The Library refresh card's line says no refresh has run until one finishes.
      failed(OPEN_FAILED, error, true);
    }
  }

  async function loadRefreshSettings(quiet: boolean): Promise<void> {
    try {
      set({ refreshSettings: await control.get<RefreshSettingsSnapshot>("/api/refresh/settings") });
    } catch (error) {
      failed(OPEN_FAILED, error, quiet);
    }
  }

  async function loadBackupSettings(): Promise<void> {
    try {
      set({ backup: await control.get<BackupSettingsSnapshot>("/api/backup/settings") });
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
  async function sourceChange(source: SourceStatsResponse, action: string, body: unknown, what: string, text: string): Promise<boolean> {
    try {
      await control.post<SourceResponse | undefined>(`/api/sources/${encodeURIComponent(source.sourceId)}/${action}`, body);
      done(text);
      return true;
    } catch (error) {
      failed(what, error);
      return false;
    } finally {
      await loadLibrary();
    }
  }

  async function loadUpdate(quiet: boolean): Promise<void> {
    try {
      set({ update: await control.get<ServerUpdateStatusResponse>("/control/update/status") });
    } catch (error) {
      failed(OPEN_FAILED, error, quiet);
    }
  }

  async function loadSettings(): Promise<void> {
    try {
      const [web, settings, startup] = await Promise.all([
        control.get<WebRuntimeSettingsSnapshot>("/api/web-runtime/settings"),
        control.get<ControlRuntimeSettingsSnapshot>("/control/settings"),
        control.get<StartupLaunchStatus>("/control/startup")
      ]);
      batch(() => {
        set({ web, control: settings, startup });
        webRevision.value++;
        controlRevision.value++;
      });
    } catch (error) {
      failed(OPEN_FAILED, error);
    }
  }

  async function loadTesting(): Promise<void> {
    try {
      const testing = await control.get<OperatorTestingStateSnapshot>("/control/testing");
      batch(() => {
        set({ testing });
        testingRevision.value++;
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
      transfer.loadBackups(false),
      loadTesting()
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
    syncLogViewer();
  }

  /** Sends an update action and takes the update status it answers; a refused action shows its reason. */
  async function updateAction(path: string, what: string): Promise<ServerUpdateActionResponse | null> {
    try {
      const answer = await control.post<ServerUpdateActionResponse>(path);
      set({ update: answer });
      if (!answer.accepted) void dialogs.notice(`${what}: ${answer.message}`, `${what}.`);
      return answer;
    } catch (error) {
      failed(what, error);
      return null;
    }
  }

  /**
   * Saves a settings card's changed fields, the route keeping the rest, takes the server's answer as `key`, and pops up
   * `text`, answering whether they were saved.
   */
  async function saveSettings(key: "refreshSettings" | "backup", path: string, changes: unknown, what: string, text: string): Promise<boolean> {
    try {
      set({ [key]: await control.post<AdminData[typeof key]>(path, changes) });
      done(text);
      return true;
    } catch (error) {
      failed(what, error);
      return false;
    }
  }

  async function lifecycle(path: string, what: string, text: string): Promise<void> {
    try {
      await control.post<RestartResponse>(path);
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
    testingRevision,
    layout,
    logViewer,
    duplicates,
    transfer,

    async show() {
      if (open.peek()) return;
      if (!(await controlAccess.ensure(OPEN_FAILED))) return;
      open.value = true;
      startPolling();
      syncLogViewer();
      await loadAll();
    },

    close,

    // Edit Layout belongs to the Admin tab, so the Activity tab ends it.
    showPage(next) {
      batch(() => {
        if (next !== "admin") layout.setEditing(false);
        page.value = next;
      });
      syncLogViewer();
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
        const web = await control.post<WebRuntimeSettingsSnapshot>("/api/web-runtime/settings", {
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
        done("Web access settings saved. Port and remote connection changes apply at the server's next start.");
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
        const answer = await control.post<ControlSettingsApplyResponse>("/control/settings", {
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
          const result = await control.post<StartupLaunchResult>("/control/startup", { launchServerOnStartup: values.launchOnStartup });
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

    async applyTesting(values) {
      // The server refuses any scenario while testing mode is off, so turning it off sends only that, which clears them.
      const body = values.testingModeEnabled ? values : { testingModeEnabled: false };
      try {
        const answer = await control.post<OperatorTestingActionResponse>("/control/testing/update", body);
        batch(() => {
          set({ testing: answer.state });
          testingRevision.value++;
        });
        done("Testing state applied.");
      } catch (error) {
        failed("Applying the testing state failed", error);
      }
    },

    async resetTesting() {
      try {
        const answer = await control.post<OperatorTestingActionResponse>("/control/testing/reset");
        batch(() => {
          set({ testing: answer.state });
          testingRevision.value++;
        });
        done("Scenario flags reset.");
      } catch (error) {
        failed("Resetting the scenario flags failed", error);
      }
    },

    async checkSourcePath(rootPath, options) {
      const body: Schemas["SourcePathRequest"] = options?.forImport ? { rootPath, forImport: true } : { rootPath };
      try {
        const answer = await control.post<SourcePathCheckResponse>("/api/sources/check-path", body);
        return answer.message?.trim() || null;
      } catch (error) {
        failed("Checking the path failed", error, true);
        return null;
      }
    },

    async addSource(rootPath) {
      try {
        await control.post<SourceResponse>("/api/sources/add", { rootPath });
        done("Source added. Refreshing the library…");
        return { added: true };
      } catch (error) {
        // The folder changed since the path was checked: its sentence goes on the path field.
        if (error instanceof HttpStatusError && error.status === 400 && error.reason) return { added: false, problem: error.reason };
        failed("Adding the source failed", error);
        return { added: false, problem: null };
      } finally {
        await loadLibrary();
      }
    },

    renameSource: (source, name) => sourceChange(source, "rename", { displayName: name.trim() }, "Renaming the source failed", "Source renamed."),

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

    saveRefreshSettings: (changes) => saveSettings("refreshSettings", "/api/refresh/settings", changes, "Saving refresh settings failed", "Refresh settings saved."),

    async clearAllPlaybackStats() {
      if (!(await dialogs.confirm({ message: CLEAR_ALL_STATS_MESSAGE, confirmLabel: "Clear", danger: true }))) return;
      try {
        // The route clears every item only with allItems, and an id list only those items.
        await control.post<ClearPlaybackStatsResponse>("/api/playback/clear-stats", { allItems: true } satisfies Schemas["ClearPlaybackStatsRequest"]);
        done("Cleared the library's playback stats.");
      } catch (error) {
        failed("Clearing the playback stats failed", error);
      }
    },

    saveBackupSettings: (changes) => saveSettings("backup", "/api/backup/settings", changes, "Saving backup settings failed", "Backup settings saved.")
  };
}
