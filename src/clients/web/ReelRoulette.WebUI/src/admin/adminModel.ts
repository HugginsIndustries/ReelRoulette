import { refreshOutcome, type RefreshProgress } from "../events/refreshStatusProjection";
import { MEDIA_TYPES, sourceName } from "../filter/filterDialogModel";
import { MEDIA_TYPE_FILTER } from "../filter/filterStateModel";
import { shownName } from "../library/itemMetadata";
import { noLibraryText } from "../state/lastingStates";
import { countText } from "../text/countText";
import { clockText, whenText } from "../time/timeText";
import type { components } from "../types/openapi.generated";
import { EMPTY_FIELD, type FieldProblem } from "../validation/fieldValidation";

type RefreshStatusSnapshot = components["schemas"]["RefreshStatusSnapshot"];
type RefreshSettingsSnapshot = components["schemas"]["RefreshSettingsSnapshot"];
type RefreshSettingsUpdateRequest = components["schemas"]["RefreshSettingsUpdateRequest"];
type BackupSettingsSnapshot = components["schemas"]["BackupSettingsSnapshot"];
type BackupSettingsUpdateRequest = components["schemas"]["BackupSettingsUpdateRequest"];
type ResumeSettingsSnapshot = components["schemas"]["ResumeSettingsSnapshot"];
type ResumeSettingsUpdateRequest = components["schemas"]["ResumeSettingsUpdateRequest"];
type PlaybackSettingsSnapshot = components["schemas"]["PlaybackSettingsSnapshot"];
type PlaybackSettingsUpdateRequest = components["schemas"]["PlaybackSettingsUpdateRequest"];
type ServerUpdateStatusResponse = components["schemas"]["ServerUpdateStatusResponse"];
type ServerUpdatePhase = components["schemas"]["ServerUpdatePhase"];
type SseClientInfoSnapshot = components["schemas"]["SseClientInfoSnapshot"];
type PlaybackDiagnosticsResponse = components["schemas"]["PlaybackDiagnosticsResponse"];
type PlaybackSessionDiagnostics = components["schemas"]["PlaybackSessionDiagnostics"];
type PlaybackMode = components["schemas"]["PlaybackMode"];
type PlaybackDecisionReason = components["schemas"]["PlaybackDecisionReason"];
type PlaybackConversion = components["schemas"]["PlaybackConversion"];
type ApiEventTelemetryEntry = components["schemas"]["ApiEventTelemetryEntry"];
type LibraryStatsResponse = components["schemas"]["LibraryStatsResponse"];
type SourceStatsResponse = components["schemas"]["SourceStatsResponse"];
type SourceMediaTypes = components["schemas"]["SourceMediaTypes"];
type SourceContents = components["schemas"]["SourceContents"];
type LibraryState = NonNullable<components["schemas"]["ControlStatusResponse"]["libraryState"]>;

// ---- Updates ----

/** The update buttons, which always show, each disabled with its reason while it can't be used. */
export type UpdateButton = "check" | "download" | "apply";

export interface UpdateView {
  /** The update line. */
  line: string;
  /** Each button's reason it can't be used now, or null while it can. */
  reasons: Record<UpdateButton, string | null>;
  /** The version an update would bring, for the confirmations. */
  target: string;
}

const NOT_INSTALLED_REASON = "Updates apply only to an installed server.";
const DOWNLOADING_REASON = "Wait for the download to finish.";

/**
 * The Updates part of the Server card for the server's update status, worded here rather than taken from the server's
 * message. `downloading` is true while this page's download request is under way, which the server answers only once
 * the download finishes or fails, reporting no progress; meanwhile it refuses a check and a second download. A server
 * that wasn't installed by Velopack, such as one run from the repository, can't update at all.
 */
export function updateView(status: ServerUpdateStatusResponse | null, downloading: boolean): UpdateView {
  const target = status?.targetVersion?.trim() || "the update";
  const phase: ServerUpdatePhase | null = downloading ? "downloading" : (status?.phase ?? null);
  if (status && (status.phase === "notInstalled" || !status.velopackInstalled)) {
    return {
      line: "Updates apply only to an installed server, not a dev run.",
      reasons: { check: NOT_INSTALLED_REASON, download: NOT_INSTALLED_REASON, apply: NOT_INSTALLED_REASON },
      target
    };
  }
  if (phase === "downloading") {
    return {
      line: `Downloading ${target}…`,
      reasons: { check: DOWNLOADING_REASON, download: DOWNLOADING_REASON, apply: DOWNLOADING_REASON },
      target
    };
  }
  if (phase === "restarting") {
    const restarting = "The server is restarting.";
    return { line: `Restarting on ${target}…`, reasons: { check: restarting, download: restarting, apply: restarting }, target };
  }
  const download = phase === "updateAvailable" ? null : phase === "updateReady" ? "The update is already downloaded." : "There's no update to download.";
  const apply = phase === "updateReady" ? null : "Download an update first.";
  return { line: updateLine(phase, target), reasons: { check: null, download, apply }, target };
}

function updateLine(phase: ServerUpdatePhase | null, target: string): string {
  switch (phase) {
    case "upToDate":
      return "Up to date.";
    case "updateAvailable":
      return `${target} is available.`;
    case "updateReady":
      return `${target} is ready to apply.`;
    case "noReleases":
      return "No releases on this channel.";
    case "checkFailed":
      return "The last update check failed.";
    default:
      return "Check for updates to see whether one is available.";
  }
}

// ---- Server facts ----

/** How long the server has been running: its two largest units, such as "3 days, 4 hours" or "12 minutes". */
export function runningForText(startedUtcMs: number, nowMs: number): string {
  const minutes = Math.floor(Math.max(0, nowMs - startedUtcMs) / 60000);
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const unit = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;
  if (days > 0) return hours > 0 ? `${unit(days, "day")}, ${unit(hours, "hour")}` : unit(days, "day");
  if (hours > 0) return minutes % 60 > 0 ? `${unit(hours, "hour")}, ${unit(minutes % 60, "minute")}` : unit(hours, "hour");
  return minutes > 0 ? unit(minutes, "minute") : "Less than a minute";
}

const NO_LIBRARY_WORDS: Record<Exclude<LibraryState, "ready">, string> = {
  newer: "None (newer catalog version)",
  damaged: "None (catalog damaged)",
  missing: "None (catalog missing)",
  unreadable: "None (catalog unreadable)"
};

/**
 * The Server card's Library line: the library's items in its sources, counting the enabled sources as the library's
 * totals do, or why there is none. The bell's Now holds the server's whole message while there is none.
 */
export function libraryLine(state: LibraryState, stats: LibraryStatsResponse | null): string {
  if (state !== "ready") return NO_LIBRARY_WORDS[state];
  if (!stats) return "";
  const sources = stats.sources.filter((source) => source.isEnabled).length;
  return `${stats.global.totalMedia.toLocaleString()} ${stats.global.totalMedia === 1 ? "item" : "items"} in ${sources} ${sources === 1 ? "source" : "sources"}`;
}

// ---- Library refresh ----

/** Why Refresh Now and Refresh sources can't be used while a refresh runs, which they would only cancel and start again. */
export const REFRESH_RUNNING_REASON = "A refresh is running.";

/**
 * Why Edit Source's Save is disabled while a refresh runs and its Path names another folder: the refresh would write
 * the old folder's paths back, so the server refuses the move with this sentence too.
 */
export const MOVE_WHILE_REFRESHING_REASON = "A refresh is running. Change the folder once it finishes.";

/** The TMDB card's Save's tooltip while no token is typed. */
export const TMDB_TYPE_TOKEN_REASON = "Type a token first.";

/**
 * The TMDB card's empty field's placeholder while a token is set: a row of dots, as the shared token field shows its
 * token, though the token itself is never sent back. It's about as long as an API Read Access Token, a JWT of a couple
 * hundred characters, so it runs to the field's edge on every device, as a saved token would.
 */
export const TMDB_SAVED_TOKEN_PLACEHOLDER = "•".repeat(240);

/** The TMDB card's Clear's tooltip while no token is set. */
export const TMDB_NO_TOKEN_REASON = "No token is set.";

/** TMDB's notice, which its terms ask an app using its API to show. */
export const TMDB_NOTICE = "This product uses the TMDB API but is not endorsed or certified by TMDB.";

/** The TMDB card's line saying whether a token is set, never the token, or nothing before admin has read it. */
export function tmdbTokenLine(tmdb: { tokenSet: boolean } | null): string {
  if (!tmdb) return "";
  return tmdb.tokenSet ? "A token is set. It's never shown again." : "No token is set, so movies aren't fetched from TMDB.";
}

/** The Library refresh card's line before the server's first refresh since it started, which it keeps only in memory. */
export const NO_REFRESH_YET = "No refresh since the server started.";

/** The question Clear All Playback Stats… asks first. */
export const CLEAR_ALL_STATS_MESSAGE = "Clear the playback stats of every item in the library? Plays and last played go back to none.";

/**
 * Why a refresh can't be started now, by Refresh Now or Refresh sources: without a library, or while one runs. Null
 * while it can.
 */
export function refreshStartReason(noLibrary: boolean, running: boolean): string | null {
  return noLibrary ? noLibraryText(null) : running ? REFRESH_RUNNING_REASON : null;
}

/**
 * The Library refresh card's line: a running refresh's stage, percent, and progress line, as the player's indicator and
 * the bell's Now word them; otherwise how the last refresh ended, with its time as the bell shows times, from `last`,
 * the server's status of its last run; or that there has been none since the server started.
 */
export function refreshLine(progress: RefreshProgress | null, last: RefreshStatusSnapshot | null, nowMs: number, seconds: boolean): string {
  if (progress) return `${progress.stage} (${progress.percent}%)${progress.line ? ` · ${progress.line}` : ""}`;
  const outcome = last ? refreshOutcome(last) : null;
  if (!last?.completedUtc || !outcome || outcome.result === "idle") return NO_REFRESH_YET;
  const when = whenText(Date.parse(last.completedUtc), nowMs, seconds);
  return outcome.result === "failed" ? `Last refresh failed ${when} · ${outcome.stage} failed.` : `Last refresh finished ${when} · ${outcome.summary}`;
}

/** The refresh settings as the Library refresh card's fields hold them, the numbers as typed. */
export interface RefreshValues {
  autoRefresh: boolean;
  interval: string;
  rescanLoudness: boolean;
  reprobeVideos: boolean;
  parallelism: string;
}

export function refreshValues(settings: RefreshSettingsSnapshot): RefreshValues {
  return {
    autoRefresh: settings.autoRefreshEnabled,
    interval: String(settings.autoRefreshIntervalMinutes),
    rescanLoudness: settings.forceRescanLoudness,
    reprobeVideos: settings.forceReprobeVideos,
    parallelism: String(settings.fingerprintScanMaxDegreeOfParallelism)
  };
}

/** The interval of automatic refreshes, in minutes, within the range the server clamps it to. */
export function refreshIntervalProblem(value: string): FieldProblem | null {
  return wholeNumberProblem(value, 5, 1440, "minutes");
}

/** How many files the fingerprint scan hashes at once, within the range the server clamps it to. */
export function parallelismProblem(value: string): FieldProblem | null {
  return wholeNumberProblem(value, 1, 16);
}

/**
 * The refresh settings save for `values`: only the fields whose value differs from the settings as loaded, so a save
 * leaves every other field as the server has it. The numbers are whole, as the fields' checks require before a save.
 */
export function refreshSettingsChanges(loaded: RefreshSettingsSnapshot, values: RefreshValues): RefreshSettingsUpdateRequest {
  const changes: RefreshSettingsUpdateRequest = {};
  const interval = Number(values.interval.trim());
  const parallelism = Number(values.parallelism.trim());
  if (values.autoRefresh !== loaded.autoRefreshEnabled) changes.autoRefreshEnabled = values.autoRefresh;
  if (interval !== loaded.autoRefreshIntervalMinutes) changes.autoRefreshIntervalMinutes = interval;
  if (values.rescanLoudness !== loaded.forceRescanLoudness) changes.forceRescanLoudness = values.rescanLoudness;
  if (values.reprobeVideos !== loaded.forceReprobeVideos) changes.forceReprobeVideos = values.reprobeVideos;
  if (parallelism !== loaded.fingerprintScanMaxDegreeOfParallelism) changes.fingerprintScanMaxDegreeOfParallelism = parallelism;
  return changes;
}

// ---- Backups ----

/** The backup settings as the Backups card's fields hold them, the numbers as typed. */
export interface BackupValues {
  enabled: boolean;
  gap: string;
  count: string;
  dailyDays: string;
}

export function backupValues(settings: BackupSettingsSnapshot): BackupValues {
  return {
    enabled: settings.enabled,
    gap: String(settings.minimumBackupGapMinutes),
    count: String(settings.numberOfBackups),
    dailyDays: String(settings.dailyBackupDays)
  };
}

/** The time between backups, in minutes, within the range the server clamps it to. */
export function backupGapProblem(value: string): FieldProblem | null {
  return wholeNumberProblem(value, 1, 10080, "minutes");
}

/** How many backups of each kind the server keeps, within the range it clamps to. */
export function backupCountProblem(value: string): FieldProblem | null {
  return wholeNumberProblem(value, 1, 100);
}

/** The days of daily backups kept, within the range the server clamps to, where 0 turns daily retention off. */
export function dailyBackupDaysProblem(value: string): FieldProblem | null {
  return wholeNumberProblem(value, 0, 365, "days");
}

/** The backup settings save for `values`: only the fields whose value differs from the settings as loaded. */
export function backupSettingsChanges(loaded: BackupSettingsSnapshot, values: BackupValues): BackupSettingsUpdateRequest {
  const changes: BackupSettingsUpdateRequest = {};
  const gap = Number(values.gap.trim());
  const count = Number(values.count.trim());
  const dailyDays = Number(values.dailyDays.trim());
  if (values.enabled !== loaded.enabled) changes.enabled = values.enabled;
  if (gap !== loaded.minimumBackupGapMinutes) changes.minimumBackupGapMinutes = gap;
  if (count !== loaded.numberOfBackups) changes.numberOfBackups = count;
  if (dailyDays !== loaded.dailyBackupDays) changes.dailyBackupDays = dailyDays;
  return changes;
}

// ---- Resume ----

/** The resume settings as the Resume card's fields hold them, the numbers as typed. */
export interface ResumeValues {
  enabled: boolean;
  startWindow: string;
  endWindow: string;
  minimumLength: string;
  retentionDays: string;
}

export function resumeValues(settings: ResumeSettingsSnapshot): ResumeValues {
  return {
    enabled: settings.enabled,
    startWindow: String(settings.startWindowPercent),
    endWindow: String(settings.endWindowPercent),
    minimumLength: String(settings.minimumLengthMinutes),
    retentionDays: String(settings.retentionDays)
  };
}

/** The start or the end window, in percent of the video, within the range the server clamps both to. */
export function resumeWindowProblem(value: string): FieldProblem | null {
  return wholeNumberProblem(value, 0, 50, "percent");
}

/** The length below which a video keeps no place, in minutes, within the range the server clamps it to; 0 keeps one for every video. */
export function resumeMinimumLengthProblem(value: string): FieldProblem | null {
  return wholeNumberProblem(value, 0, 600, "minutes");
}

/** How long a place is kept after it was last saved, in days, within the range the server clamps it to. */
export function resumeRetentionDaysProblem(value: string): FieldProblem | null {
  return wholeNumberProblem(value, 1, 3650, "days");
}

/** The resume settings save for `values`: only the fields whose value differs from the settings as loaded. */
export function resumeSettingsChanges(loaded: ResumeSettingsSnapshot, values: ResumeValues): ResumeSettingsUpdateRequest {
  const changes: ResumeSettingsUpdateRequest = {};
  const startWindow = Number(values.startWindow.trim());
  const endWindow = Number(values.endWindow.trim());
  const minimumLength = Number(values.minimumLength.trim());
  const retentionDays = Number(values.retentionDays.trim());
  if (values.enabled !== loaded.enabled) changes.enabled = values.enabled;
  if (startWindow !== loaded.startWindowPercent) changes.startWindowPercent = startWindow;
  if (endWindow !== loaded.endWindowPercent) changes.endWindowPercent = endWindow;
  if (minimumLength !== loaded.minimumLengthMinutes) changes.minimumLengthMinutes = minimumLength;
  if (retentionDays !== loaded.retentionDays) changes.retentionDays = retentionDays;
  return changes;
}

// ---- Playback ----

/** The playback settings as the Playback card's fields hold them, the numbers as typed. */
export interface PlaybackValues {
  encodeLimit: string;
  queueLimit: string;
}

export function playbackValues(settings: PlaybackSettingsSnapshot): PlaybackValues {
  return { encodeLimit: String(settings.maxConcurrentVideoEncodes), queueLimit: String(settings.maxQueueSize) };
}

/** How many videos the server encodes at once, within the range the server clamps it to. */
export function encodeLimitProblem(value: string): FieldProblem | null {
  return wholeNumberProblem(value, 1, 16);
}

/** The most files a device's queue holds, within the range the server clamps it to. */
export function queueLimitProblem(value: string): FieldProblem | null {
  return wholeNumberProblem(value, 100, 9999);
}

/** The playback settings save for `values`: only the fields whose value differs from the settings as loaded. */
export function playbackSettingsChanges(loaded: PlaybackSettingsSnapshot, values: PlaybackValues): PlaybackSettingsUpdateRequest {
  const changes: PlaybackSettingsUpdateRequest = {};
  const encodeLimit = Number(values.encodeLimit.trim());
  const queueLimit = Number(values.queueLimit.trim());
  if (encodeLimit !== loaded.maxConcurrentVideoEncodes) changes.maxConcurrentVideoEncodes = encodeLimit;
  if (queueLimit !== loaded.maxQueueSize) changes.maxQueueSize = queueLimit;
  return changes;
}

// ---- Sources ----

/** How long the path typed in Add Source rests before the server checks it. */
export const SOURCE_PATH_CHECK_MS = 300;

const BY_FILTER = { [MEDIA_TYPE_FILTER.All]: "all", [MEDIA_TYPE_FILTER.VideosOnly]: "videos", [MEDIA_TYPE_FILTER.PhotosOnly]: "photos" } as const;

/** What a source can take, with the Filter tab's labels. */
export const SOURCE_MEDIA_TYPES = MEDIA_TYPES.map(({ value, label }) => ({ value: BY_FILTER[value], label }));

/** What a source can hold. */
export const SOURCE_CONTENTS: ReadonlyArray<{ value: SourceContents; label: string }> = [
  { value: "any", label: "Any files" },
  { value: "movies", label: "Movies" }
];

/**
 * A source row's statistics, as the desktop dialog showed them: its items, videos and photos, total duration in whole
 * hours, and videos with and without audio, the numbers grouped as the device writes numbers; its media type when it
 * takes only one; and Movies when it holds movies.
 */
export function sourceStatsLine(source: SourceStatsResponse): string {
  const hours = Math.round(source.totalDurationSeconds / 3600);
  const onlyType = source.mediaTypes === "all" ? undefined : SOURCE_MEDIA_TYPES.find(({ value }) => value === source.mediaTypes);
  const holds = source.contents === "any" ? undefined : SOURCE_CONTENTS.find(({ value }) => value === source.contents);
  return (
    `${source.totalMedia.toLocaleString()} media: ${countText(source.totalVideos, "video")}, ${countText(source.totalPhotos, "photo")}` +
    ` · ${hours.toLocaleString()} h · ${source.videosWithAudio.toLocaleString()} with audio, ${source.videosWithoutAudio.toLocaleString()} without` +
    (onlyType ? ` · ${onlyType.label}` : "") +
    (holds ? ` · ${holds.label}` : "")
  );
}

/**
 * The question Edit Source's Save asks first when the source would stop taking a type it has items of, by its counts, or
 * null when it would remove none.
 */
export function removeItemsMessage(source: SourceStatsResponse, mediaTypes: SourceMediaTypes): string | null {
  if (mediaTypes === "all" || mediaTypes === source.mediaTypes) return null;
  const [count, noun] = mediaTypes === "videos" ? [source.totalPhotos, "photo"] : [source.totalVideos, "video"];
  if (count === 0) return null;
  return (
    `Remove ${countText(count, noun)} from the library? ` +
    (count === 1
      ? "Its tags, favorites, rating, and play history will be lost. Its file stays on disk."
      : "Their tags, favorites, ratings, and play history will be lost. Their files stay on disk.")
  );
}

/** Edit Source's name: empty disables Save without a flag, and a name another source has, ignoring case, is flagged. */
export function sourceNameProblem(name: string, sourceId: string, sources: readonly SourceStatsResponse[]): FieldProblem | null {
  const text = name.trim();
  if (!text) return EMPTY_FIELD;
  const taken = sources.some((other) => other.sourceId !== sourceId && sourceName(other).toLowerCase() === text.toLowerCase());
  return taken ? { message: "Use a name no other source has." } : null;
}

/** The question Edit Source's Remove and a row's Remove… ask first, since the source's files stay on disk. */
export function removeSourceMessage(name: string): string {
  return `Remove the source "${name}"? Its items leave the library; its files stay on disk.`;
}

// ---- Connected clients and API events ----

/** The operating system a user agent names, or null when it names none. Safari on an iPad names a Mac. */
export function osFromUserAgent(userAgent: string | null | undefined): string | null {
  const ua = userAgent ?? "";
  if (/Windows NT/.test(ua)) return "Windows";
  if (/iPad/.test(ua)) return "iPadOS";
  if (/iPhone|iPod/.test(ua)) return "iOS";
  if (/Android/.test(ua)) return "Android";
  if (/CrOS/.test(ua)) return "ChromeOS";
  if (/Mac OS X/.test(ua)) return "macOS";
  if (/Linux/.test(ua)) return "Linux";
  return null;
}

/** A row of the Activity tab's lists, Connected clients' and Playback sessions'. */
export interface ListRow {
  key: string;
  /** What the row is: a client, or the item a session plays. */
  name: string;
  /** What's known of it, joined by dots. */
  detail: string;
}

/** A connected client as Connected clients names it: its id, with its operating system where its user agent names one. */
function clientName(client: SseClientInfoSnapshot): string {
  return `${client.clientId?.trim() || client.connectionId} · ${osFromUserAgent(client.userAgent) ?? "OS not reported"}`;
}

/**
 * Each connected client's row, leaving out the session id, with its connection time as the bell shows times, with
 * seconds while `seconds` is on.
 */
export function clientRows(clients: readonly SseClientInfoSnapshot[], nowMs: number, seconds: boolean): ListRow[] {
  return clients.map((client) => {
    const parts = [client.clientType?.trim() || "unknown", client.remoteAddress?.trim() || "address not reported", `connected ${whenText(Date.parse(client.connectedUtc), nowMs, seconds)}`];
    return { key: client.connectionId, name: clientName(client), detail: parts.join(" · ") };
  });
}

/** What Connected clients' Copy pops up. */
export const CLIENT_LIST_COPY = { copied: "Client list copied.", failed: "Copying the client list failed." };

/** What Playback sessions' Copy pops up. */
export const PLAYBACK_SESSION_LIST_COPY = { copied: "Playback session list copied.", failed: "Copying the playback session list failed." };

/** A list's rows as text, one row a line, for Copy. */
export function rowsText(rows: readonly ListRow[]): string {
  return rows.map((row) => `${row.name} — ${row.detail}`).join("\n");
}

/** The device of a session whose request named no client. */
export const NO_CLIENT_TEXT = "No client named";

export const MODE_TEXT: Readonly<Record<PlaybackMode, string>> = { direct: "Direct", remux: "Remux", transcode: "Transcode" };

/** Why a session plays as it does, or null for a direct one that simply plays, which needs no reason. */
export const REASON_TEXT: Readonly<Record<PlaybackDecisionReason, string | null>> = {
  directPlayable: null,
  photo: "a photo",
  playbackFailed: "playback failed in the browser",
  noProbeResult: "couldn't be probed",
  videoCodecNotPlayable: "video codec not playable",
  audioCodecNotPlayable: "audio codec not playable",
  containerNotPlayable: "container not playable",
  subtitleTrackNotPlayable: "subtitle track not playable",
  lacedAudioNotPlayable: "laced audio not playable",
  audioNotCopyable: "audio not copyable"
};

export const CONVERSION_TEXT: Readonly<Record<PlaybackConversion, string>> = {
  none: "Not started",
  waiting: "Waiting for a slot",
  running: "Converting",
  paused: "Paused ahead of playback",
  finished: "Converted",
  failed: "Failed"
};

/**
 * Each live playback session's row, in the server's order: the item by the name the Library shows, then its mode with
 * why, what its conversion is doing, the device that started it, and when it was last used, as Connected clients shows
 * times. The device is named as Connected clients names the event stream of the session's page while that page is
 * connected, or else by the session's client id, and never by the page's session id.
 */
export function playbackSessionRows(sessions: readonly PlaybackSessionDiagnostics[], clients: readonly SseClientInfoSnapshot[], nowMs: number, seconds: boolean): ListRow[] {
  return sessions.map((session, index) => {
    const page = session.sessionId ? clients.find((client) => client.sessionId === session.sessionId) : undefined;
    const reason = REASON_TEXT[session.reason];
    const parts = [
      reason ? `${MODE_TEXT[session.mode]} (${reason})` : MODE_TEXT[session.mode],
      session.mode === "direct" ? null : CONVERSION_TEXT[session.conversion],
      page ? clientName(page) : session.clientId?.trim() || NO_CLIENT_TEXT,
      `used ${whenText(Date.parse(session.lastUsedUtc), nowMs, seconds)}`
    ];
    return { key: String(index), name: shownName(session.title, session.fileName), detail: parts.filter((part) => part !== null).join(" · ") };
  });
}

/**
 * The Playback sessions card's counts: the encodes running of the limit, the requests waiting for a slot, and the live
 * sessions, each 0 before the first read.
 */
export function playbackCounts(diagnostics: PlaybackDiagnosticsResponse | null): Array<[string, string]> {
  return [
    ["Encoding", diagnostics ? `${diagnostics.videoEncodesRunning} of ${diagnostics.maxConcurrentVideoEncodes}` : "0"],
    ["Waiting", String(diagnostics?.videoEncodesWaiting ?? 0)],
    ["Sessions", String(diagnostics?.sessions.length ?? 0)]
  ];
}

/**
 * An API event as one line: its time with seconds, then the event-stream event it pushed, or its method and path with,
 * for a response, its status.
 */
export function eventLine(entry: ApiEventTelemetryEntry): string {
  const time = clockText(new Date(entry.timestampUtc), true);
  if (entry.eventType) return `${time} ${entry.eventType}`;
  return [time, entry.method, entry.path, entry.statusCode ?? null].filter((part) => part !== null).join(" ");
}

// ---- Settings fields: the values each accepts ----

/**
 * A whole number from `min` to `max`, as the server's settings clamp them, with `unit` named in the message, such as
 * "Use a whole number from 5 to 1440 minutes.". An empty field disables Save without a flag.
 */
export function wholeNumberProblem(value: string, min: number, max: number, unit?: string): FieldProblem | null {
  const text = value.trim();
  if (!text) return EMPTY_FIELD;
  const number = Number(text);
  return /^\d+$/.test(text) && number >= min && number <= max ? null : { message: `Use a whole number from ${min} to ${max}${unit ? ` ${unit}` : ""}.` };
}

/** The port: a whole number from 1024 to 65535, since a server not run as root can't listen below 1024. */
export function portProblem(value: string): FieldProblem | null {
  return wholeNumberProblem(value, 1024, 65535);
}

/** The LAN hostname, advertised as `{name}.local`: letters, digits, and hyphens, up to 63, not starting or ending with a hyphen. */
export function hostnameProblem(value: string): FieldProblem | null {
  const text = value.trim();
  if (!text) return EMPTY_FIELD;
  return /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/i.test(text) ? null : { message: "Use letters, digits, and hyphens, without spaces." };
}

/** The shared token, which pairing needs while authentication is on. */
export function sharedTokenProblem(value: string, tokenRequired: boolean): FieldProblem | null {
  return tokenRequired && !value.trim() ? EMPTY_FIELD : null;
}

/** The control token, which the server refuses empty. */
export function controlTokenProblem(value: string): FieldProblem | null {
  return value.trim() ? null : EMPTY_FIELD;
}
