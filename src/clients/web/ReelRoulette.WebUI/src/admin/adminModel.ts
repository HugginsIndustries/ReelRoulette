import { countText } from "../text/countText";
import { clockText, whenText } from "../time/timeText";
import type { components } from "../types/openapi.generated";
import { EMPTY_FIELD, type FieldProblem } from "../validation/fieldValidation";

type ServerUpdateStatusResponse = components["schemas"]["ServerUpdateStatusResponse"];
type ServerUpdatePhase = components["schemas"]["ServerUpdatePhase"];
type SseClientInfoSnapshot = components["schemas"]["SseClientInfoSnapshot"];
type ApiEventTelemetryEntry = components["schemas"]["ApiEventTelemetryEntry"];
type LibraryStatsResponse = components["schemas"]["LibraryStatsResponse"];
type SourceStatsResponse = components["schemas"]["SourceStatsResponse"];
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

// ---- Sources ----

/** How long the path typed in Add a folder on the server rests before the server checks it. */
export const SOURCE_PATH_CHECK_MS = 300;

/** Why Refresh Sources can't be used while a refresh runs, which it would only cancel and start again. */
export const REFRESH_RUNNING_REASON = "A refresh is running.";

/** A source's name: the one stored, or, as the server sends when none is, its folder's. */
export function sourceName(source: Pick<SourceStatsResponse, "displayName" | "rootPath">): string {
  return source.displayName?.trim() || source.rootPath;
}

/**
 * A source row's statistics, as the desktop dialog showed them: its items, videos and photos, total duration in whole
 * hours, and videos with and without audio, the numbers grouped as the device writes numbers.
 */
export function sourceStatsLine(source: SourceStatsResponse): string {
  const hours = Math.round(source.totalDurationSeconds / 3600);
  return (
    `${source.totalMedia.toLocaleString()} media: ${countText(source.totalVideos, "video")}, ${countText(source.totalPhotos, "photo")}` +
    ` · ${hours.toLocaleString()} h · ${source.videosWithAudio.toLocaleString()} with audio, ${source.videosWithoutAudio.toLocaleString()} without`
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

export interface ClientRow {
  key: string;
  /** The client's id, with its operating system where its user agent names one. */
  name: string;
  /** Its type, address, and when it connected. */
  detail: string;
}

/** Each connected client's row, leaving out the session id, with its connection time as the bell shows times. */
export function clientRows(clients: readonly SseClientInfoSnapshot[], nowMs: number): ClientRow[] {
  return clients.map((client) => {
    const id = client.clientId?.trim() || client.connectionId;
    const os = osFromUserAgent(client.userAgent) ?? "OS not reported";
    const parts = [client.clientType?.trim() || "unknown", client.remoteAddress?.trim() || "address not reported", `connected ${whenText(Date.parse(client.connectedUtc), nowMs)}`];
    return { key: client.connectionId, name: `${id} · ${os}`, detail: parts.join(" · ") };
  });
}

/** Connected clients as text, one row a line, for Copy. */
export function clientsText(rows: readonly ClientRow[]): string {
  return rows.map((row) => `${row.name} — ${row.detail}`).join("\n");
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

/** The port: a whole number from 1024 to 65535, since a server not run as root can't listen below 1024. */
export function portProblem(value: string): FieldProblem | null {
  const text = value.trim();
  if (!text) return EMPTY_FIELD;
  const port = Number(text);
  return /^\d+$/.test(text) && port >= 1024 && port <= 65535 ? null : { message: "Use a whole number from 1024 to 65535." };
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

// ---- Testing suite ----

export type TestingFlag = "forceApiVersionMismatch" | "forceCapabilityMismatch" | "forceApiUnavailable" | "forceMediaMissing" | "forceSseDisconnect";

/** The fault scenarios, in the order the card lists them. */
export const TESTING_SCENARIOS: ReadonlyArray<{ flag: TestingFlag; label: string }> = [
  { flag: "forceApiVersionMismatch", label: "API version mismatch" },
  { flag: "forceCapabilityMismatch", label: "Capability mismatch" },
  { flag: "forceApiUnavailable", label: "API unavailable" },
  { flag: "forceMediaMissing", label: "Missing media" },
  { flag: "forceSseDisconnect", label: "SSE disconnect" }
];

/** A scenario's reason it can't be set while testing mode is off, which the server needs first. */
export const TESTING_MODE_FIRST = "Turn on Testing mode first.";
