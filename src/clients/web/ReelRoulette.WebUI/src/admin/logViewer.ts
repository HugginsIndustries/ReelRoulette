import { batch, signal, type ReadonlySignal } from "@preact/signals";
import type { ControlRequests } from "../api/controlRequest";
import { whenText } from "../time/timeText";
import type { components, operations } from "../types/openapi.generated";

type ServerLogResponse = components["schemas"]["ServerLogResponse"];
type LogQuery = NonNullable<operations["getControlServerLogs"]["parameters"]["query"]>;

// ---- Lines ----

/** A line's parts in today's format, `[timestamp] [source] [level] message`, its source and level lowercased. */
export interface LogLineParts {
  /** As the server wrote it, `YYYY-MM-DD HH:MM:SS.mmm` in the server's local time. */
  timestamp: string;
  source: string;
  level: string;
  message: string;
}

// The server splits lines the same way, and both are held to shared/fixtures/log-lines.json.
const LINE_FORMAT = /^\[(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d{3})\] \[([^\]]*)\] \[([^\]]*)\] (.*)$/;

/** Splits a line written in today's format into its parts, or returns null for a line that isn't in it. */
export function parseLogLine(line: string): LogLineParts | null {
  const match = LINE_FORMAT.exec(line);
  if (!match) return null;
  return { timestamp: match[1]!, source: match[2]!.toLowerCase(), level: match[3]!.toLowerCase(), message: match[4]! };
}

/** A line the Log Viewer holds, with an id that stays with it while newer lines arrive. */
export interface LogEntry {
  id: number;
  line: string;
  parts: LogLineParts | null;
}

/**
 * A line's time as its row shows it: its time of day with milliseconds, with MM-DD before it for a line from another
 * day than `nowMs`, read on this device.
 */
export function logTimeText(timestamp: string, nowMs: number): string {
  const [day, time] = timestamp.split(" ") as [string, string];
  const [year, month, date] = day.split("-").map(Number) as [number, number, number];
  const [hours, minutes, rest] = time.split(":") as [string, string, string];
  const [seconds, ms] = rest.split(".") as [string, string];
  const at = new Date(year, month - 1, date, Number(hours), Number(minutes), Number(seconds), Number(ms));
  return `${whenText(at.getTime(), nowMs, true)}.${ms}`;
}

/**
 * The lines a poll found newer than the newest line held, from the newest matching lines it asked for, oldest first; or
 * null when the newest line held isn't among them, as after more lines than it asked for, a restart that started the
 * log again, or the time window moving past it, so the Log Viewer reads every line again.
 */
export function linesAfter(newestHeld: string | null, polled: readonly string[]): readonly string[] | null {
  if (newestHeld === null) return polled.length === 0 ? [] : null;
  const at = polled.lastIndexOf(newestHeld);
  return at < 0 ? null : polled.slice(at + 1);
}

/**
 * The lines held that are still in the time window: those written at or after `fromTimestamp`, the window's start as
 * the server writes the lines' time, compared as text, since both are written the same way. Without a window, every
 * line held stays.
 */
export function withinWindow(held: readonly LogEntry[], fromTimestamp: string | null | undefined): readonly LogEntry[] {
  if (!fromTimestamp) return held;
  return held.filter((entry) => entry.parts !== null && entry.parts.timestamp >= fromTimestamp);
}

// ---- Filters ----

export type LogWindow = "hour" | "day" | "week" | "all";

/** The Time filter's choices, each with how far back it reaches, or null for every line. */
export const LOG_WINDOWS: ReadonlyArray<{ value: LogWindow; label: string; ms: number | null }> = [
  { value: "hour", label: "Last hour", ms: 60 * 60 * 1000 },
  { value: "day", label: "Last 24 hours", ms: 24 * 60 * 60 * 1000 },
  { value: "week", label: "Last 7 days", ms: 7 * 24 * 60 * 60 * 1000 },
  { value: "all", label: "All", ms: null }
];

export interface LogFilters {
  /** The levels and sources unchecked, so one found later starts checked. */
  hiddenLevels: ReadonlySet<string>;
  hiddenSources: ReadonlySet<string>;
  /** Text the message contains. */
  text: string;
  window: LogWindow;
}

const DEFAULT_FILTERS: LogFilters = { hiddenLevels: new Set(), hiddenSources: new Set(), text: "", window: "day" };

/** Today's writers' levels and sources, offered before any line is read. */
const KNOWN_LEVELS = ["info", "warn", "error"];
const KNOWN_SOURCES = ["server", "webui"];

/** "All", "None", or the values checked, in the order offered. */
export function checkedText(offered: readonly string[], hidden: ReadonlySet<string>): string {
  const shown = offered.filter((value) => !hidden.has(value));
  if (shown.length === offered.length) return "All";
  return shown.length === 0 ? "None" : shown.join(", ");
}

/** The toolbar's four chips, always shown, so the toolbar keeps its size as the filters change. */
export function logChips(filters: LogFilters, levels: readonly string[], sources: readonly string[]): string[] {
  return [
    `Levels: ${checkedText(levels, filters.hiddenLevels)}`,
    `Source: ${checkedText(sources, filters.hiddenSources)}`,
    filters.text.trim() ? `Message: “${filters.text.trim()}”` : "Message: any",
    LOG_WINDOWS.find((window) => window.value === filters.window)!.label
  ];
}

// ---- The Log Viewer ----

/** The most lines the route returns, which the Log Viewer reads once for its filters. */
export const LOG_LINES_READ = 5000;
/** The newest matching lines each live poll asks for. */
export const LOG_POLL_LINES = 200;
/** How often the Log Viewer asks for newer lines while it is live, as often as admin reads the server's status. */
export const LOG_POLL_MS = 3000;
/** How long typing in Message waits before reading the log again. */
export const LOG_TEXT_DELAY_MS = 300;

const READ_FAILED = "Reading the log failed";

/**
 * The Log Viewer on admin's Activity tab: the newest lines of today's log that match its filters, newest first. It
 * reads them once for its filters, up to the route's limit, and while it is live, at the newest lines, asks for newer
 * ones every few seconds, dropping those that have left the time window; scrolled away from them it pauses. Its filters
 * last while the page stays loaded.
 */
export interface LogViewer {
  /** The lines held, newest first, or null until the first answer. */
  readonly entries: ReadonlySignal<readonly LogEntry[] | null>;
  readonly filters: ReadonlySignal<LogFilters>;
  /** The levels and sources offered: today's writers', then any other found, kept once found. */
  readonly levels: ReadonlySignal<readonly string[]>;
  readonly sources: ReadonlySignal<readonly string[]>;
  /** True while the list shows its newest lines, so newer ones are added as they come. */
  readonly live: ReadonlySignal<boolean>;
  readonly filtersOpen: ReadonlySignal<boolean>;
  showFilters(open: boolean): void;
  setLevel(level: string, checked: boolean): void;
  setSource(source: string, checked: boolean): void;
  setText(text: string): void;
  setWindow(window: LogWindow): void;
  /** The list reached its newest lines, which asks for newer ones at once, or moved away from them. */
  setLive(live: boolean): void;
  /** Whether the Log Viewer shows: while admin shows its Activity tab, it reads the log and polls. */
  setActive(active: boolean): void;
  /** The lines held, whole, oldest first, as `last.log` reads, for Copy. */
  copyText(): string;
}

export interface LogViewerOptions {
  control: ControlRequests;
  /** A failed read: a notice, unless `quiet`, as for a poll, or the control token again when the session ended. */
  failed(what: string, error: unknown, quiet: boolean): void;
}

export function createLogViewer({ control, failed }: LogViewerOptions): LogViewer {
  const entries = signal<readonly LogEntry[] | null>(null);
  const filters = signal<LogFilters>(DEFAULT_FILTERS);
  const levels = signal<readonly string[]>(KNOWN_LEVELS);
  const sources = signal<readonly string[]>(KNOWN_SOURCES);
  const live = signal(true);
  const filtersOpen = signal(false);
  let active = false;
  let nextId = 0;
  /** Counts each change of filters, so an answer to an older one is dropped. */
  let generation = 0;
  let polling = false;
  /**
   * True while a read of every line for the current filters is pending; with the wait while Message is typed in, it
   * holds polls back, so a poll never compares an answer for new filters with lines read for old ones.
   */
  let reading = false;
  let poller: ReturnType<typeof setInterval> | undefined;
  let typing: ReturnType<typeof setTimeout> | undefined;

  /** The filters as the route takes them, or null when every level or every source is unchecked, which matches none. */
  function query(lines: number): LogQuery | null {
    const current = filters.peek();
    const shownLevels = levels.peek().filter((level) => !current.hiddenLevels.has(level));
    const shownSources = sources.peek().filter((source) => !current.hiddenSources.has(source));
    if (shownLevels.length === 0 || shownSources.length === 0) return null;
    const reach = LOG_WINDOWS.find((window) => window.value === current.window)!.ms;
    const text = current.text.trim();
    // With every level or source checked the filter is left out, so one not offered yet still comes and is offered.
    return {
      tail: lines,
      ...(text ? { contains: text } : {}),
      ...(current.hiddenLevels.size > 0 ? { level: shownLevels } : {}),
      ...(current.hiddenSources.size > 0 ? { source: shownSources } : {}),
      ...(reach === null ? {} : { from: new Date(Date.now() - reach).toISOString() })
    };
  }

  async function fetchLog(asked: LogQuery): Promise<ServerLogResponse> {
    const params = new URLSearchParams();
    for (const [name, value] of Object.entries(asked)) {
      for (const one of Array.isArray(value) ? value : [value]) params.append(name, String(one));
    }
    return control.get<ServerLogResponse>(`/control/logs/server?${params}`);
  }

  function toEntries(lines: readonly string[]): LogEntry[] {
    return lines.map((line) => ({ id: nextId++, line, parts: parseLogLine(line) }));
  }

  /** Offers each level and source found that isn't offered yet. */
  function offerFound(found: readonly LogEntry[]): void {
    const add = (offered: readonly string[], values: Array<string | undefined>) => {
      const fresh = [...new Set(values.filter((value): value is string => !!value && !offered.includes(value)))];
      return fresh.length > 0 ? [...offered, ...fresh] : offered;
    };
    batch(() => {
      levels.value = add(levels.peek(), found.map((entry) => entry.parts?.level));
      sources.value = add(sources.peek(), found.map((entry) => entry.parts?.source));
    });
  }

  /** Reads every matching line again, up to the route's limit, replacing those held. */
  async function readAll(quiet = false): Promise<void> {
    const asked = query(LOG_LINES_READ);
    const mine = ++generation;
    if (asked === null) {
      reading = false;
      entries.value = [];
      return;
    }
    reading = true;
    try {
      const { lines } = await fetchLog(asked);
      if (mine !== generation) return;
      const read = toEntries(lines).reverse();
      batch(() => {
        offerFound(read);
        entries.value = read;
      });
    } catch (error) {
      if (mine === generation) failed(READ_FAILED, error, quiet);
    } finally {
      // A newer read holds it until its own answer.
      if (mine === generation) reading = false;
    }
  }

  /**
   * Asks for the newest matching lines and adds those newer than the newest held, dropping those held that have left the
   * time window, or reads them all again.
   */
  async function poll(): Promise<void> {
    if (polling || reading || typing !== undefined || !active) return;
    const asked = query(LOG_POLL_LINES);
    if (asked === null) return;
    const mine = generation;
    polling = true;
    try {
      const answer = await fetchLog(asked);
      if (mine !== generation || !active) return;
      const before = entries.peek() ?? [];
      const held = withinWindow(before, answer.fromTimestamp);
      const fresh = linesAfter(held[0]?.line ?? null, answer.lines);
      if (fresh === null) {
        await readAll(true);
        return;
      }
      if (fresh.length === 0 && held.length === before.length) return;
      const added = toEntries(fresh).reverse();
      batch(() => {
        offerFound(added);
        entries.value = [...added, ...held].slice(0, LOG_LINES_READ);
      });
    } catch (error) {
      failed(READ_FAILED, error, true);
    } finally {
      polling = false;
    }
  }

  function syncPolling(): void {
    const wanted = active && live.peek();
    if (wanted && poller === undefined) poller = setInterval(() => void poll(), LOG_POLL_MS);
    if (!wanted && poller !== undefined) {
      clearInterval(poller);
      poller = undefined;
    }
  }

  /** The filters changed: chips at once, and the lines read again, after a pause while Message is typed in. */
  function change(patch: Partial<LogFilters>, wait = 0): void {
    filters.value = { ...filters.peek(), ...patch };
    clearTimeout(typing);
    typing = undefined;
    if (!active) return;
    if (wait > 0) {
      typing = setTimeout(() => {
        typing = undefined;
        void readAll();
      }, wait);
    } else {
      void readAll();
    }
  }

  function toggled(set: ReadonlySet<string>, value: string, checked: boolean): Set<string> {
    const next = new Set(set);
    if (checked) next.delete(value);
    else next.add(value);
    return next;
  }

  return {
    entries,
    filters,
    levels,
    sources,
    live,
    filtersOpen,

    showFilters(open) {
      filtersOpen.value = open;
    },

    setLevel(level, checked) {
      change({ hiddenLevels: toggled(filters.peek().hiddenLevels, level, checked) });
    },

    setSource(source, checked) {
      change({ hiddenSources: toggled(filters.peek().hiddenSources, source, checked) });
    },

    setText(text) {
      change({ text }, LOG_TEXT_DELAY_MS);
    },

    setWindow(window) {
      change({ window });
    },

    setLive(next) {
      if (next === live.peek()) return;
      live.value = next;
      syncPolling();
      if (next) void poll();
    },

    setActive(next) {
      if (next === active) return;
      active = next;
      // The list shows its newest lines as it shows again.
      if (next) live.value = true;
      if (!next) {
        clearTimeout(typing);
        typing = undefined;
        generation++;
        filtersOpen.value = false;
      }
      syncPolling();
      if (next) void readAll();
    },

    copyText() {
      return [...(entries.peek() ?? [])].reverse().map((entry) => entry.line).join("\n");
    }
  };
}
