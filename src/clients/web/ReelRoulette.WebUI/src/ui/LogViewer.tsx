import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { checkedText, LOG_LINES_READ, LOG_WINDOWS, logChips, logTimeText, type LogEntry, type LogWindow } from "../admin/logViewer";
import { useApp } from "./appContext";
import type { CopyWords } from "./copyText";
import { Icon } from "./Icon";
import { useLightDismiss } from "./LightDismiss";

/** Rows rendered at first, and added each time the list nears its end. */
const ROWS_STEP = 100;
/** How far from its top the list can scroll and still show its newest lines. */
const LIVE_SLACK_PX = 24;
/** How near its end the list renders more rows. */
const MORE_SLACK_PX = 40;
const NEWEST_SHOWN_REASON = "Already showing the newest lines.";
const LINE_COPY: CopyWords = { copied: "Line copied.", failed: "Couldn't copy the line.", key: "copy" };

/**
 * The Log Viewer, on admin's Activity tab: Filters, which opens its filters over it under its toolbar, the four chips
 * that say what they are, the live indicator with Resume, and Copy; then the matching lines, newest first, each
 * expanding to the whole line, with a menu that copies it. Older lines render as the list nears its end, from the lines
 * already read.
 */
export function LogViewer({ shown }: { shown: boolean }) {
  const { admin, copyText, contextMenu } = useApp();
  const log = admin.logViewer;
  const entries = log.entries.value;
  const filters = log.filters.value;
  const levels = log.levels.value;
  const sources = log.sources.value;
  const live = log.live.value;
  const open = log.filtersOpen.value;
  const [rowsShown, setRowsShown] = useState(ROWS_STEP);
  const [expanded, setExpanded] = useState<ReadonlySet<number>>(new Set());
  const toolbar = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const sourceList = useRef<HTMLDetailsElement>(null);
  const rows = useRef<HTMLDivElement>(null);
  const copy = useRef<HTMLButtonElement>(null);

  // Other filters read other lines, which start again from the first rows.
  useLayoutEffect(() => setRowsShown(ROWS_STEP), [filters]);

  // As it shows again, the list is at its newest lines.
  useLayoutEffect(() => {
    if (shown && rows.current) rows.current.scrollTop = 0;
  }, [shown]);

  // The filters open over the Log Viewer, under its toolbar, so it keeps its size; the Source list closes with them.
  useLayoutEffect(() => {
    if (open) panel.current!.style.top = `${toolbar.current!.offsetTop + toolbar.current!.offsetHeight + 4}px`;
    else if (sourceList.current) sourceList.current.open = false;
  }, [open]);

  // One surface for every row, which can number thousands, finding the row under the press, as Auto Tag's results do:
  // Copy line copies the whole line.
  useLayoutEffect(
    () =>
      contextMenu.addSurface({
        element: rows.current!,
        menuAt(target) {
          const row = target.closest<HTMLElement>(".log-line");
          const entry = row ? log.entries.peek()?.find((held) => String(held.id) === row.dataset.id) : undefined;
          return row && entry ? { row, line: entry.line } : null;
        },
        open: ({ row, line }, point) =>
          contextMenu.open({ point, target: row, groups: [[{ label: "Copy line", icon: "content_copy", onPick: (element) => void copyText(line, LINE_COPY, element) }]] }),
        pressOn: ".log-line"
      }),
    []
  );

  useLightDismiss({
    open: log.filtersOpen,
    element: () => panel.current,
    keepsOpen: (target) => !!target && (!!panel.current?.contains(target) || !!toggle.current?.contains(target)),
    onPressOutside: () => log.showFilters(false),
    onEscape: () => log.showFilters(false)
  });

  function onScroll(): void {
    const list = rows.current!;
    log.setLive(list.scrollTop <= LIVE_SLACK_PX);
    if (entries && rowsShown < entries.length && list.scrollTop + list.clientHeight >= list.scrollHeight - MORE_SLACK_PX) {
      setRowsShown(rowsShown + ROWS_STEP);
    }
  }

  function resume(): void {
    rows.current!.scrollTop = 0;
    log.setLive(true);
  }

  function toggleRow(id: number): void {
    const next = new Set(expanded);
    if (!next.delete(id)) next.add(id);
    setExpanded(next);
  }

  const nowMs = Date.now();
  return (
    <section class="card is-sized" id="admin-card-logs">
      <h3>
        <Icon name="article" />
        Log Viewer
      </h3>
      <div class="log-toolbar" ref={toolbar}>
        <button ref={toggle} id="admin-log-filters-toggle" type="button" class="btn" onClick={() => log.showFilters(!open)}>
          <Icon name="tune" />
          Filters
        </button>
        <div class="chips" id="admin-log-chips">
          {logChips(filters, levels, sources).map((text, index) => (
            <span key={index} class="chip">
              {text}
            </span>
          ))}
        </div>
        <span class="log-toolbar-space" />
        <span id="admin-log-live" class={live ? "live" : "live is-paused"}>
          {live ? "Live" : "Paused"}
        </span>
        <button id="admin-log-resume" type="button" class="btn" disabled={live} title={live ? NEWEST_SHOWN_REASON : undefined} onClick={resume}>
          Resume
        </button>
        <button
          ref={copy}
          id="admin-log-copy"
          type="button"
          class="btn"
          onClick={() => void copyText(log.copyText(), { copied: "Logs copied.", failed: "Copying the logs failed.", key: "admin-copy" }, copy.current!)}
        >
          <Icon name="content_copy" />
          Copy
        </button>
      </div>
      <div class="log-filters" id="admin-log-filters" ref={panel} hidden={!open}>
        <fieldset class="log-filter">
          <legend class="setting-label">Level</legend>
          <div class="choice-row">
            {levels.map((level) => (
              <label key={level}>
                <input type="checkbox" checked={!filters.hiddenLevels.has(level)} onChange={(event) => log.setLevel(level, event.currentTarget.checked)} />
                {level}
              </label>
            ))}
          </div>
        </fieldset>
        <div class="log-filter">
          <span class="setting-label">Source</span>
          <details class="multi" id="admin-log-sources" ref={sourceList}>
            <summary class="ctl">{checkedText(sources, filters.hiddenSources)} ▾</summary>
            <div class="multi-list choice-stack">
              {sources.map((source) => (
                <label key={source}>
                  <input type="checkbox" checked={!filters.hiddenSources.has(source)} onChange={(event) => log.setSource(source, event.currentTarget.checked)} />
                  {source}
                </label>
              ))}
            </div>
          </details>
        </div>
        <div class="log-filter">
          <label class="setting-label" for="admin-log-text">
            Message
          </label>
          <input class="ctl" type="search" id="admin-log-text" placeholder="Contains…" autocomplete="off" value={filters.text} onInput={(event) => log.setText(event.currentTarget.value)} />
        </div>
        <div class="log-filter">
          <label class="setting-label" for="admin-log-time">
            Time
          </label>
          <select class="ctl" id="admin-log-time" value={filters.window} onChange={(event) => log.setWindow(event.currentTarget.value as LogWindow)}>
            {LOG_WINDOWS.map((window) => (
              <option key={window.value} value={window.value}>
                {window.label}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div class="log-rows mono themed-scrollbar card-fill" id="admin-log-rows" ref={rows} onScroll={onScroll}>
        {entries?.slice(0, rowsShown).map((entry) => (
          <LogRow key={entry.id} entry={entry} nowMs={nowMs} expanded={expanded.has(entry.id)} onToggle={() => toggleRow(entry.id)} />
        ))}
        {entries ? <div class="log-more">{rowsShown < entries.length ? "Loading older lines…" : `No older lines. The server returns up to the newest ${LOG_LINES_READ}.`}</div> : null}
      </div>
    </section>
  );
}

/**
 * A line's row: its time, level, source, and message, which a press expands to the whole line under it, and a right-click
 * or a long press opens its menu on.
 */
function LogRow({ entry, nowMs, expanded, onToggle }: { entry: LogEntry; nowMs: number; expanded: boolean; onToggle: () => void }) {
  const parts = entry.parts;
  return (
    <div class="log-row">
      <button type="button" class="log-line menu-surface" data-id={entry.id} onClick={onToggle}>
        {parts ? (
          <>
            <span class="log-time">{logTimeText(parts.timestamp, nowMs)}</span>
            <span class={`log-level log-level-${parts.level}`}>{parts.level}</span>
            <span class="log-source">{parts.source}</span>
            <span class="log-message">{parts.message}</span>
          </>
        ) : (
          <span class="log-message">{entry.line}</span>
        )}
      </button>
      {expanded ? <pre class="log-raw">{entry.line}</pre> : null}
    </div>
  );
}
