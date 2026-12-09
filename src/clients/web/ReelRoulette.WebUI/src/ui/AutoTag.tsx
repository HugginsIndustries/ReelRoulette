import { useLayoutEffect, useRef } from "preact/hooks";
import { autoTagFileChecked, shownAutoTagFile, type AutoTagResults, type AutoTagRowView } from "../tags/autoTagModel";
import { useApp } from "./appContext";
import { Dialog } from "./Dialog";
import { Icon } from "./Icon";
import { Popups } from "./Notifications";

/**
 * Auto Tag, over the whole page while it shows. It is rendered in the stage, beside the in-app dialogs, so it covers
 * the player and the panel, in fullscreen too.
 */
export function AutoTag() {
  const { autoTag } = useApp();
  return autoTag.isOpen.value ? <AutoTagDialog /> : null;
}

/**
 * Auto Tag's in-app dialog. Android's back gesture, or the browser closing it, does what the X does, which waits while
 * a scan runs. It has no outside to click. Focus starts on the X. A file row's menu and the popups show inside it.
 */
function AutoTagDialog() {
  const { autoTag, tagMenus, contextMenu } = useApp();
  const { scanFull, viewAll, scanning, status, results: shownResults, applyPending } = autoTag.view.value;
  const close = useRef<HTMLButtonElement>(null);
  const results = useRef<HTMLDivElement>(null);

  // One surface for every file row, which can number thousands, finding the row under the press, as the library grid
  // does for its tiles.
  useLayoutEffect(
    () =>
      contextMenu.addSurface({
        element: results.current!,
        menuAt(target) {
          const row = target.closest<HTMLElement>(".autotag-file");
          const file = row ? shownAutoTagFile(autoTag.view.peek().results, row.dataset.itemId) : null;
          return row && file ? { row, file } : null;
        },
        open: ({ row, file }, point) => contextMenu.open({ point, target: row, groups: tagMenus.autoTagFileGroups(file) })
      }),
    []
  );
  return (
    <Dialog
      id="autotag"
      class="page-overlay autotag-overlay"
      labelledBy="autotag-title"
      onCancel={() => autoTag.close()}
      initialFocus={close}
      backdropCancels={false}
      stayOpen={() => autoTag.isOpen.peek()}
    >
      <div class="autotag-head">
        <h2 id="autotag-title">Auto Tag</h2>
        <button ref={close} class="icon-btn" type="button" id="autotag-close" aria-label="Close" title="Close" disabled={scanning} onClick={() => autoTag.close()}><Icon name="close" /></button>
      </div>
      <div class="autotag-row">
        <label><input type="checkbox" id="autotag-full" checked={scanFull} onChange={(event) => autoTag.setScanFullLibrary(event.currentTarget.checked)} /> Scan full library</label>
        <label><input type="checkbox" id="autotag-all" checked={viewAll} onChange={(event) => autoTag.setViewAll(event.currentTarget.checked)} /> View all matches</label>
      </div>
      <p class="filter-hint autotag-hint">Use Scan Files to find matching tags. File name matching ignores extension.</p>
      <div class="autotag-row">
        <button class="btn" type="button" id="autotag-select-all" onClick={() => autoTag.selectAll()}>Select all</button>
        <button class="btn" type="button" id="autotag-deselect-all" onClick={() => autoTag.deselectAll()}>Deselect all</button>
        <button class="btn autotag-scan" type="button" id="autotag-scan" disabled={scanning} onClick={() => void autoTag.scan()}>Scan Files</button>
      </div>
      <div class="autotag-progress" id="autotag-progress" hidden={!scanning}></div>
      <div class="autotag-status" id="autotag-status">{status}</div>
      <div class="autotag-results themed-scrollbar" id="autotag-results" ref={results}>
        <Results results={shownResults} />
      </div>
      <div class="autotag-footer">
        <button class="btn" type="button" id="autotag-cancel" disabled={scanning} onClick={() => autoTag.cancel()}>Cancel</button>
        <button class="btn" type="button" id="autotag-apply" disabled={!applyPending} onClick={() => autoTag.apply()}>Apply</button>
      </div>
      <Popups host="autotag" />
    </Dialog>
  );
}

/**
 * The header, then each category's rows under its name. The header and every row share one column template, so each
 * count sits under its own header.
 */
function Results({ results }: { results: AutoTagResults }) {
  if (results.kind === "placeholder") {
    return <p class="autotag-empty">{results.text}</p>;
  }
  if (results.kind === "hint") {
    return <p class="filter-hint">{results.text}</p>;
  }
  return (
    <>
      <div class="autotag-table-head"><span></span><span>Apply</span><span>Tag / File</span><span class="autotag-count">Total matched</span><span class="autotag-count">To be changed</span></div>
      {results.groups.map((group) => (
        <div key={group.category.id} class="autotag-group">
          <h3 class="group-title">{group.category.name}</h3>
          {group.items.map((entry) => (
            <ResultRow key={entry.row.tagId} entry={entry} />
          ))}
        </div>
      ))}
    </>
  );
}

function ResultRow({ entry }: { entry: AutoTagRowView }) {
  const { autoTag } = useApp();
  const { row } = entry;
  return (
    <div class="autotag-result">
      <div class="autotag-row-main">
        <button type="button" class="icon-btn" aria-label={row.expanded ? "Collapse" : "Expand"} onClick={() => autoTag.toggleRowExpanded(row.rowId)}><Icon name={row.expanded ? "expand_more" : "chevron_right"} /></button>
        <input type="checkbox" aria-label={`Apply ${entry.name}`} checked={entry.checked} indeterminate={entry.indeterminate} disabled={entry.disabled} onChange={(event) => autoTag.checkRow(row.rowId, event.currentTarget.checked)} />
        <span class="autotag-tag">{entry.name}</span>
        <span class="autotag-count">{row.totalMatchedCount}</span>
        <span class="autotag-count">{row.wouldChangeCount}</span>
      </div>
      {row.expanded ? (
        <div class="autotag-files">
          {entry.files.map((file) => (
            <label key={file.itemId} class="autotag-file menu-surface" data-item-id={file.itemId}>
              <input type="checkbox" checked={autoTagFileChecked(file)} disabled={!file.needsChange} title={file.needsChange ? undefined : "Already has this tag"} onChange={(event) => autoTag.checkFile(row.rowId, file.itemId, event.currentTarget.checked)} />
              <span title={file.fullPath || ""}>{file.displayPath || file.fullPath || ""}</span>
            </label>
          ))}
        </div>
      ) : null}
    </div>
  );
}
