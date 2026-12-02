import { batch, signal, type ReadonlySignal } from "@preact/signals";
import type { ControlRequests } from "../api/controlRequest";
import { whenText } from "../time/timeText";
import type { components, operations } from "../types/openapi.generated";

type Schemas = components["schemas"];
type LogViewerResponse = Schemas["LogViewerResponse"];
type LogQuery = NonNullable<operations["getControlLogViewer"]["parameters"]["query"]>;
export type LogEntry = Schemas["LogEntry"];

// ---- Entries ----

/** An entry the Log Viewer holds, with an id that stays with it while newer entries arrive. */
export interface LogRow {
  id: number;
  entry: LogEntry;
  /** The entry's line exactly as `last.log` holds it. */
  line: string;
}

/**
 * When an entry was written, from its `ts`, read to the millisecond: the server writes seven digits after the second,
 * and not every browser reads more than three.
 */
export function entryMs(ts: string): number {
  return Date.parse(`${ts.slice(0, 23)}Z`);
}

/**
 * An entry's time as its row shows it, on this device's clock: its time of day with milliseconds, with MM-DD before it
 * for an entry from another day than `nowMs`.
 */
export function logTimeText(ts: string, nowMs: number): string {
  return `${whenText(entryMs(ts), nowMs, true)}.${ts.slice(20, 23)}`;
}

/** The rows held that are still in the time window, those written at or after `from`, or every row without one. */
export function withinWindow(held: readonly LogRow[], from: string | undefined): readonly LogRow[] {
  if (from === undefined) return held;
  const fromMs = Date.parse(from);
  return held.filter((row) => entryMs(row.entry.ts) >= fromMs);
}

// ---- Filters ----

/** The list as given, which compiles only when it holds every value of `T`, so none the contract adds is left out. */
function every<T>() {
  return <const L extends readonly T[]>(list: L & ([Exclude<T, L[number]>] extends [never] ? unknown : never)): L => list;
}

export const LOG_LEVELS = every<Schemas["LogLevel"]>()(["trace", "debug", "info", "warn", "error", "fatal"]);
export const LOG_CATEGORIES = every<Schemas["LogCategory"]>()(["action", "access", "job", "lifecycle", "connection", "general"]);
export const LOG_SOURCES = every<Schemas["LogSource"]>()(["server", "webui"]);

export type LogWindow = "hour" | "day" | "week" | "all";

/** The Time filter's choices, each with how far back it reaches, or null for every entry. */
export const LOG_WINDOWS: ReadonlyArray<{ value: LogWindow; label: string; ms: number | null }> = [
  { value: "hour", label: "Last hour", ms: 60 * 60 * 1000 },
  { value: "day", label: "Last 24 hours", ms: 24 * 60 * 60 * 1000 },
  { value: "week", label: "Last 7 days", ms: 7 * 24 * 60 * 60 * 1000 },
  { value: "all", label: "All", ms: null }
];

export interface LogFilters {
  /** The levels, categories, and sources unchecked. */
  hiddenLevels: ReadonlySet<string>;
  hiddenCategories: ReadonlySet<string>;
  hiddenSources: ReadonlySet<string>;
  /** The one component shown, or blank for every component. */
  component: string;
  /** Text the entry contains anywhere. */
  text: string;
  window: LogWindow;
}

const DEFAULT_FILTERS: LogFilters = {
  hiddenLevels: new Set(),
  hiddenCategories: new Set(),
  hiddenSources: new Set(),
  component: "",
  text: "",
  window: "day"
};

/** "All", "None", or the values checked, in the order offered. */
export function checkedText(offered: readonly string[], hidden: ReadonlySet<string>): string {
  const shown = offered.filter((value) => !hidden.has(value));
  if (shown.length === offered.length) return "All";
  return shown.length === 0 ? "None" : shown.join(", ");
}

/** The toolbar's six chips, always shown, so the toolbar keeps its size as the filters change. */
export function logChips(filters: LogFilters): string[] {
  const component = filters.component.trim();
  const text = filters.text.trim();
  return [
    `Levels: ${checkedText(LOG_LEVELS, filters.hiddenLevels)}`,
    `Category: ${checkedText(LOG_CATEGORIES, filters.hiddenCategories)}`,
    `Source: ${checkedText(LOG_SOURCES, filters.hiddenSources)}`,
    component ? `Component: ${component}` : "Component: any",
    text ? `Search: “${text}”` : "Search: any",
    LOG_WINDOWS.find((window) => window.value === filters.window)!.label
  ];
}

// ---- The Log Viewer ----

/** The entries each read asks for: the first page, each older page, and each live poll. */
export const LOG_PAGE = 200;
/** The most rows live polls add to before the Log Viewer reads its newest page again in their place. */
export const LOG_HELD_MAX = 5000;
/** How often the Log Viewer asks for newer entries while it is live, as often as admin reads the server's status. */
export const LOG_POLL_MS = 3000;
/** How long typing in Component or Search waits before reading the log again. */
export const LOG_TEXT_DELAY_MS = 300;

const READ_FAILED = "Reading the log failed";

/**
 * The Log Viewer on admin's Activity tab: the newest entries in the log and its archives that match its filters, newest
 * first. It reads a page for its filters, asks for the next older page as its list nears its end, and while it is live,
 * at the newest entries, asks every few seconds for those written since, dropping those that have left the time window;
 * scrolled away from them it pauses. Its filters last while the page stays loaded.
 */
export interface LogViewer {
  /** The rows held, newest first, or null until the first answer. */
  readonly rows: ReadonlySignal<readonly LogRow[] | null>;
  readonly filters: ReadonlySignal<LogFilters>;
  /** True while older entries may match, so the list asks for them as it nears its end. */
  readonly hasOlder: ReadonlySignal<boolean>;
  /** True while the list shows its newest entries, so newer ones are added as they come. */
  readonly live: ReadonlySignal<boolean>;
  readonly filtersOpen: ReadonlySignal<boolean>;
  showFilters(open: boolean): void;
  setLevel(level: string, checked: boolean): void;
  setCategory(category: string, checked: boolean): void;
  setSource(source: string, checked: boolean): void;
  setComponent(component: string): void;
  setText(text: string): void;
  setWindow(window: LogWindow): void;
  /** The list reached its newest entries, which asks for newer ones at once, or moved away from them. */
  setLive(live: boolean): void;
  /** Whether the Log Viewer shows: while admin shows its Activity tab, it reads the log and polls. */
  setActive(active: boolean): void;
  /** The list neared its end: asks for the next older page, unless one is being read or none is left. */
  loadOlder(): void;
  /** The rows held, as `last.log` holds their lines, oldest first, for Copy. */
  copyText(): string;
}

export interface LogViewerOptions {
  control: ControlRequests;
  /** A failed read: a notice, unless `quiet`, as for a poll, or the control token again when the session ended. */
  failed(what: string, error: unknown, quiet: boolean): void;
}

export function createLogViewer({ control, failed }: LogViewerOptions): LogViewer {
  const rows = signal<readonly LogRow[] | null>(null);
  const filters = signal<LogFilters>(DEFAULT_FILTERS);
  const hasOlder = signal(false);
  const live = signal(true);
  const filtersOpen = signal(false);
  let active = false;
  let nextId = 0;
  /** The next older page's cursor, or null when none is left. */
  let older: string | null = null;
  /** Where the log ended at the last read, which a live poll asks for what comes after. */
  let newest: string | null = null;
  /** Counts each time the rows held are replaced, as for a change of filters, so an answer for older rows is dropped. */
  let generation = 0;
  let polling = false;
  let loadingOlder = false;
  /**
   * True while a read of the first page for the current filters is pending; with the wait while Component or Search is
   * typed in, it holds polls back, so a poll never adds rows for new filters to rows read for old ones.
   */
  let reading = false;
  let poller: ReturnType<typeof setInterval> | undefined;
  let typing: ReturnType<typeof setTimeout> | undefined;

  /** The filters as the route takes them, or null when every level, category, or source is unchecked, which matches none. */
  function query(): LogQuery | null {
    const current = filters.peek();
    const shown = <T extends string>(offered: readonly T[], hidden: ReadonlySet<string>) => offered.filter((value) => !hidden.has(value));
    const levels = shown(LOG_LEVELS, current.hiddenLevels);
    const categories = shown(LOG_CATEGORIES, current.hiddenCategories);
    const sources = shown(LOG_SOURCES, current.hiddenSources);
    if (levels.length === 0 || categories.length === 0 || sources.length === 0) return null;
    const reach = LOG_WINDOWS.find((window) => window.value === current.window)!.ms;
    const component = current.component.trim();
    const text = current.text.trim();
    // With every value of a field checked its filter is left out, which matches every entry.
    return {
      limit: LOG_PAGE,
      ...(current.hiddenLevels.size > 0 ? { lvl: levels } : {}),
      ...(current.hiddenCategories.size > 0 ? { cat: categories } : {}),
      ...(current.hiddenSources.size > 0 ? { svc: sources } : {}),
      ...(component ? { comp: component } : {}),
      ...(text ? { text } : {}),
      ...(reach === null ? {} : { from: new Date(Date.now() - reach).toISOString() })
    };
  }

  async function fetchLog(asked: LogQuery): Promise<LogViewerResponse> {
    const params = new URLSearchParams();
    for (const [name, value] of Object.entries(asked)) {
      for (const one of Array.isArray(value) ? value : [value]) params.append(name, String(one));
    }
    return control.get<LogViewerResponse>(`/control/log-viewer?${params}`);
  }

  function toRows(lines: readonly string[]): LogRow[] {
    return lines.map((line) => ({ id: nextId++, entry: JSON.parse(line) as LogEntry, line }));
  }

  /** Replaces the rows held, and where the next older page starts. */
  function replace(next: readonly LogRow[], cursor: string | null): void {
    older = cursor;
    batch(() => {
      rows.value = next;
      hasOlder.value = cursor !== null;
    });
  }

  /** Reads the first page again, replacing the rows held. */
  async function readAll(quiet = false): Promise<void> {
    const asked = query();
    const mine = ++generation;
    if (asked === null) {
      reading = false;
      replace([], null);
      return;
    }
    reading = true;
    try {
      const answer = await fetchLog(asked);
      if (mine !== generation) return;
      newest = answer.newest;
      replace(toRows(answer.entries), answer.older);
    } catch (error) {
      if (mine !== generation) return;
      // The rows held are for other filters, so the next poll reads a first page in their place.
      newest = null;
      replace([], null);
      failed(READ_FAILED, error, quiet);
    } finally {
      // A newer read holds it until its own answer.
      if (mine === generation) reading = false;
    }
  }

  async function loadOlder(): Promise<void> {
    if (older === null || loadingOlder || reading || !active) return;
    const asked = query();
    if (asked === null) return;
    const mine = generation;
    loadingOlder = true;
    try {
      const answer = await fetchLog({ ...asked, before: older });
      if (mine !== generation) return;
      replace([...(rows.peek() ?? []), ...toRows(answer.entries)], answer.older);
    } catch (error) {
      if (mine === generation) failed(READ_FAILED, error, false);
    } finally {
      loadingOlder = false;
    }
  }

  /**
   * Asks for the matching entries written since the last read, adding them on top and dropping the rows that have left
   * the time window. When more than a page came, their newest page replaces the rows held.
   */
  async function poll(): Promise<void> {
    if (polling || reading || typing !== undefined || !active) return;
    const asked = query();
    if (asked === null) return;
    const mine = generation;
    polling = true;
    try {
      const answer = await fetchLog(newest === null ? asked : { ...asked, after: newest });
      if (mine !== generation || !active) return;
      newest = answer.newest;
      const fresh = toRows(answer.entries);
      if (answer.older !== null) {
        generation++;
        replace(fresh, answer.older);
        return;
      }
      const before = rows.peek() ?? [];
      const held = withinWindow(before, asked.from);
      if (fresh.length === 0 && held.length === before.length) return;
      if (fresh.length + held.length > LOG_HELD_MAX) {
        await readAll(true);
        return;
      }
      // Rows that left the window mean every older entry has too.
      replace([...fresh, ...held], held.length < before.length ? null : older);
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

  /** The filters changed: chips at once, and the first page read again, after a pause while text is typed. */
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
    rows,
    filters,
    hasOlder,
    live,
    filtersOpen,

    showFilters(open) {
      filtersOpen.value = open;
    },

    setLevel(level, checked) {
      change({ hiddenLevels: toggled(filters.peek().hiddenLevels, level, checked) });
    },

    setCategory(category, checked) {
      change({ hiddenCategories: toggled(filters.peek().hiddenCategories, category, checked) });
    },

    setSource(source, checked) {
      change({ hiddenSources: toggled(filters.peek().hiddenSources, source, checked) });
    },

    setComponent(component) {
      change({ component }, LOG_TEXT_DELAY_MS);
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
      // The list shows its newest entries as it shows again.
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

    loadOlder() {
      void loadOlder();
    },

    copyText() {
      return [...(rows.peek() ?? [])].reverse().map((row) => row.line).join("\n");
    }
  };
}
