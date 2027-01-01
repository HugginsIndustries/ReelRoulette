import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { checkedText, LOG_WINDOWS, logChips, logTimeText, type LogRow, type LogWindow } from "../admin/logViewer";
import { LOG_CATEGORIES, LOG_LEVELS, LOG_SOURCES } from "../logging/logSchema";
import { useApp } from "./appContext";
import { copyItem } from "./copyText";
import { Icon } from "./Icon";
import { useLightDismiss } from "./LightDismiss";
import type { MenuItem } from "./menuModel";

/** How far from its top the list can scroll and still show its newest lines. */
const LIVE_SLACK_PX = 24;
const NEWEST_SHOWN_REASON = "Already showing the newest lines.";

/**
 * The Log Viewer, on admin's Activity tab: Filters, which opens its filters over it under its toolbar, the chips that
 * say what they are, the live indicator with Resume, and Copy; then the matching entries, newest first, each expanding to
 * its JSON, with a menu that finds the entries of its trace and copies it. The next older page is asked for while less than a screen of rows is left below.
 */
export function LogViewer({ shown }: { shown: boolean }) {
  const { admin, copyText, contextMenu } = useApp();
  const log = admin.logViewer;
  const held = log.rows.value;
  const filters = log.filters.value;
  const live = log.live.value;
  const open = log.filtersOpen.value;
  const [expanded, setExpanded] = useState<ReadonlySet<number>>(new Set());
  const toolbar = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const rows = useRef<HTMLDivElement>(null);
  const copy = useRef<HTMLButtonElement>(null);

  // As it shows again, the list is at its newest lines.
  useLayoutEffect(() => {
    if (shown && rows.current) rows.current.scrollTop = 0;
  }, [shown]);

  // The filters open over the Log Viewer, under its toolbar, so it keeps its size; the Category and Source lists close
  // with them.
  useLayoutEffect(() => {
    if (open) panel.current!.style.top = `${toolbar.current!.offsetTop + toolbar.current!.offsetHeight + 4}px`;
    else for (const list of panel.current!.querySelectorAll("details")) list.open = false;
  }, [open]);

  // One surface for every row, which can number thousands, finding the row under the press, or its expanded entry, as
  // Auto Tag's results do: Find related entries, for an entry with a trace, shows the trace's entries from the newest,
  // and Copy line copies the entry's line as the log holds it.
  useLayoutEffect(
    () =>
      contextMenu.addSurface({
        element: rows.current!,
        menuAt(target) {
          const row = target.closest<HTMLElement>(".log-line, .log-raw");
          const found = row ? log.rows.peek()?.find((one) => String(one.id) === row.dataset.id) : undefined;
          return row && found ? { row, found } : null;
        },
        open({ row, found }, point) {
          const { traceId } = found.entry;
          const finding: MenuItem[] = traceId ? [{ label: "Find related entries", icon: "manage_search", onPick: () => findRelated(traceId) }] : [];
          contextMenu.open({ point, target: row, groups: [finding, [copyItem(copyText, "line", found.line)]] });
        },
        pressOn: ".log-line"
      }),
    []
  );

  useLightDismiss({
    open: log.filtersOpen,
    keepsOpen: (target) => !!target && (!!panel.current?.contains(target) || !!toggle.current?.contains(target)),
    onPressOutside: () => log.showFilters(false)
  });

  /** Asks for the next older page while less than a screen of rows is left below. */
  function loadNearEnd(): void {
    const list = rows.current!;
    if (list.scrollTop + 2 * list.clientHeight >= list.scrollHeight) log.loadOlder();
  }

  // Rows that replace others while the list is near its end, as for a filter change, send no scroll event.
  useLayoutEffect(loadNearEnd, [held]);

  function onScroll(): void {
    log.setLive(rows.current!.scrollTop <= LIVE_SLACK_PX);
    loadNearEnd();
  }

  function resume(): void {
    rows.current!.scrollTop = 0;
    log.setLive(true);
  }

  function findRelated(traceId: string): void {
    log.findRelated(traceId);
    resume();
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
          {logChips(filters).map((text, index) => (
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
            {LOG_LEVELS.map((level) => (
              <label key={level}>
                <input type="checkbox" checked={!filters.hiddenLevels.has(level)} onChange={(event) => log.setLevel(level, event.currentTarget.checked)} />
                {level}
              </label>
            ))}
          </div>
        </fieldset>
        <CheckList id="admin-log-categories" label="Category" offered={LOG_CATEGORIES} hidden={filters.hiddenCategories} onChange={log.setCategory} />
        <CheckList id="admin-log-sources" label="Source" offered={LOG_SOURCES} hidden={filters.hiddenSources} onChange={log.setSource} />
        <div class="log-filter">
          <label class="setting-label" for="admin-log-component">
            Component
          </label>
          <input
            class="ctl"
            type="search"
            id="admin-log-component"
            placeholder="Any"
            autocomplete="off"
            value={filters.component}
            onInput={(event) => log.setComponent(event.currentTarget.value)}
          />
        </div>
        <div class="log-filter">
          <label class="setting-label" for="admin-log-text">
            Search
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
        {held?.map((row) => (
          <EntryRow key={row.id} row={row} nowMs={nowMs} expanded={expanded.has(row.id)} onToggle={() => toggleRow(row.id)} />
        ))}
        {held ? <div class="log-more">{log.hasOlder.value ? "Loading older lines…" : "No older lines."}</div> : null}
      </div>
    </section>
  );
}

/**
 * A filter of fixed values: a dropdown of checkboxes whose box says which are checked. Opening one closes the other, as
 * they share a name.
 */
function CheckList(props: { id: string; label: string; offered: readonly string[]; hidden: ReadonlySet<string>; onChange: (value: string, checked: boolean) => void }) {
  const { id, label, offered, hidden, onChange } = props;
  return (
    <div class="log-filter">
      <span class="setting-label">{label}</span>
      <details class="multi" id={id} name="admin-log-lists">
        <summary class="ctl">{checkedText(offered, hidden)} ▾</summary>
        <div class="multi-list choice-stack">
          {offered.map((value) => (
            <label key={value}>
              <input type="checkbox" checked={!hidden.has(value)} onChange={(event) => onChange(value, event.currentTarget.checked)} />
              {value}
            </label>
          ))}
        </div>
      </details>
    </div>
  );
}

/**
 * An entry's row: its time, level, source, and message, which a press expands to its JSON, pretty-printed, under it. A
 * right-click or a long press on either opens its menu.
 */
function EntryRow({ row, nowMs, expanded, onToggle }: { row: LogRow; nowMs: number; expanded: boolean; onToggle: () => void }) {
  const { entry } = row;
  return (
    <div class="log-row">
      <button type="button" class="log-line menu-surface" data-id={row.id} onClick={onToggle}>
        <span class="log-time">{logTimeText(entry.ts, nowMs)}</span>
        <span class={`log-level log-level-${entry.lvl}`}>{entry.lvl}</span>
        <span class="log-source">{entry.svc}</span>
        <span class="log-message">{entry.msg}</span>
      </button>
      {expanded ? (
        <pre class="log-raw menu-surface" data-id={row.id}>
          {JSON.stringify(entry, null, 2)}
        </pre>
      ) : null}
    </div>
  );
}
