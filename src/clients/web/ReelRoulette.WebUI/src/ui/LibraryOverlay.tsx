import { useId, useLayoutEffect, useRef } from "preact/hooks";
import { FILTER_SUMMARY_LABEL, FILTER_SUMMARY_SEPARATOR } from "../filter/filterSummaryModel";
import { CHOOSE_RATING_REASON, type RateDialogView } from "../library/bulkActions";
import { ALL_SELECTED_REASON } from "../library/library";
import { getSortLabel, LIBRARY_SORT_MODES } from "../library/libraryBrowseModel";
import { FALLBACK_VIDEO_ASPECT_RATIO } from "../grid/tileGridLayout";
import { getProjectionItemAspectRatio } from "../library/libraryGridController";
import { CLEAR_SELECTION, formatSelectionCount, SELECT_CHECK_CLASS } from "../selection/selection";
import type { LibraryOverlayMessage } from "../library/libraryOverlayModel";
import { RANDOM_LINE_LABEL } from "../random/randomOptions";
import { ratingText } from "../rating/rating";
import { countText } from "../text/countText";
import { useApp } from "./appContext";
import { Dialog } from "./Dialog";
import { Icon } from "./Icon";
import { RatingStars } from "./RatingStars";
import { SelectionActions } from "./SelectionActions";
import { dragLibraryTiles, type TileDrag } from "./tileDrag";

/** The tile an event landed on, if any. */
function tileOf(target: EventTarget | null): HTMLElement | null {
  return target instanceof Element ? target.closest<HTMLElement>(".tile-grid-tile[data-item-id]") : null;
}

/** The item id of the tile an event landed on, if any. */
function tileItemId(target: EventTarget | null): string | null {
  return tileOf(target)?.getAttribute("data-item-id") || null;
}

/** Whether an event landed on a tile's check icon. */
function onTileCheck(target: EventTarget | null): boolean {
  return target instanceof Element && !!target.closest(`.${SELECT_CHECK_CLASS}`);
}

/**
 * The Library tab: its header with the count line and the collapse button, the Filters line, the Random line, the
 * controls (preset and search, then sort with its direction), the body with the grid or a message, and, while
 * selecting, the selection bar. The controls and both lines collapse together. The panel shows and hides the tab's
 * page.
 */
export function LibraryOverlay() {
  const { library, store, settings } = useApp();
  const selecting = library.selection.active.value;

  useLayoutEffect(() => {
    library.attach();
    return () => library.detach();
  }, []);

  const controls = library.controls.value;
  const collapsed = library.controlsCollapsed.value;
  const summary = library.summary.value;
  const body = library.body.value;
  // Nothing loads while the server runs without a library, so search and sort have nothing to change.
  const blocked = store.noLibrary.value;
  // The tiles show their names only with the Settings tab's option, and their check icons while selecting, which
  // the stylesheet reads from these classes, so the grid's tiles aren't rendered again.
  const classes = ["library-overlay", settings.tileNames.value ? "show-tile-names" : null, selecting ? "is-selecting" : null];
  return (
    <div id="library-overlay" class={classes.filter(Boolean).join(" ")}>
      <div class="library-overlay-header">
        <h2>Library</h2>
        <p id="library-overlay-summary" class="library-overlay-summary" hidden={summary === null}>
          {summary}
        </p>
        <button
          id="library-controls-toggle"
          class="icon-btn"
          type="button"
          aria-label={collapsed ? "Show library controls and filters" : "Hide library controls and filters"}
          title={collapsed ? "Show controls & filters" : "Hide controls & filters"}
          onClick={library.toggleControls}
        >
          <span class="material-symbol-icon" aria-hidden="true">{collapsed ? "unfold_more" : "unfold_less"}</span>
        </button>
      </div>
      <FilterSummary collapsed={collapsed} />
      <RandomLine collapsed={collapsed} />
      <div id="library-controls" class={collapsed ? "library-controls is-collapsed" : "library-controls"}>
        <div class="library-controls-pair">
          <PresetSelect />
          <input id="library-search-input" class="ctl ctl-line" type="search" placeholder="Search…" aria-label="Search library" autocomplete="off" value={controls.searchQuery} disabled={blocked} onInput={(event) => library.setSearch(event.currentTarget.value)} />
        </div>
        <div class="library-controls-sort">
          <select id="library-sort-select" class="ctl ctl-line" aria-label="Sort library" value={controls.sortMode} disabled={blocked} onChange={(event) => library.setSortMode(event.currentTarget.value)}>
            {LIBRARY_SORT_MODES.map((mode) => (
              <option key={mode} value={mode}>{getSortLabel(mode)}</option>
            ))}
          </select>
          <button id="library-sort-direction-btn" class="btn btn-line library-overlay-sort-direction" type="button" aria-label="Toggle sort direction" disabled={blocked} onClick={library.toggleSortDirection}>{library.directionLabel.value}</button>
        </div>
      </div>
      {body.kind === "grid" ? (
        <LibraryGrid key="grid" />
      ) : (
        <div key="status" id="library-overlay-body" class="library-overlay-body">
          {body.kind === "message" ? <LibraryMessage message={body.message} /> : null}
        </div>
      )}
      <SelectionBar />
      <RateDialog />
    </div>
  );
}

/**
 * While selecting: Select all, Clear selection, how many are selected, and, at the far end, Selection actions, whose
 * menu opens above the bar, with the actions that apply to the selected items, and closes on a press outside it or a
 * pick.
 */
function SelectionBar() {
  const { library } = useApp();
  const { selection } = library;
  if (!selection.active.value) {
    return null;
  }
  const allSelected = library.allSelected.value;
  return (
    <div id="library-selection-bar" class="selection-bar">
      <button
        id="library-select-all"
        class="icon-btn"
        type="button"
        aria-label="Select all"
        title={allSelected ? ALL_SELECTED_REASON : "Select all"}
        disabled={allSelected}
        onClick={() => void library.selectAll()}
      >
        <Icon name="select_all" />
      </button>
      <button
        id="library-clear-selection"
        class="icon-btn"
        type="button"
        aria-label={CLEAR_SELECTION.label}
        title={CLEAR_SELECTION.label}
        onClick={selection.clear}
      >
        <Icon name={CLEAR_SELECTION.icon} />
      </button>
      <span id="library-selection-count" class="selection-count">{formatSelectionCount(selection.count.value, library.matchCount.value)}</span>
      <SelectionActions
        id="library-selection-actions"
        menuId="library-selection-menu"
        label="Selection actions"
        open={selection.menuOpen}
        groups={library.selectionMenuGroups.value}
        onToggle={() => void library.toggleSelectionMenu()}
        onClose={selection.closeMenu}
      />
    </div>
  );
}

/**
 * Rate…: the Info tab's stars, at the item's rating when it rates one and empty for several, with the rating chosen in
 * words under them. The stars only choose, so a stray tap can't rate every selected item; Rate sets the rating chosen,
 * and Clear rating clears it.
 */
function RateDialog() {
  const { library } = useApp();
  const view = library.bulk.rateDialog.value;
  return view ? <RateDialogContent view={view} /> : null;
}

function RateDialogContent({ view }: { view: RateDialogView }) {
  const { bulk } = useApp().library;
  const titleId = useId();
  const cancel = useRef<HTMLButtonElement>(null);
  const chosen = view.rating !== null;
  return (
    <Dialog labelledBy={titleId} onCancel={bulk.cancelRate} initialFocus={cancel}>
      <div class="dialog-body rate-dialog">
        <h3 id={titleId}>Rate {countText(view.count, "item")}</h3>
        <RatingStars rating={view.rating} onSet={bulk.chooseRating} />
        <p class="rate-dialog-words">{chosen ? ratingText(view.rating) : "Choose a rating"}</p>
        <div class="dialog-actions">
          <button type="button" class="btn" onClick={() => void bulk.clearRating()}>
            Clear rating
          </button>
          <span class="dialog-spacer" />
          <button ref={cancel} type="button" class="btn" onClick={bulk.cancelRate}>
            Cancel
          </button>
          <button type="button" class="btn" disabled={!chosen} title={chosen ? undefined : CHOOSE_RATING_REASON} onClick={() => void bulk.rate()}>
            Rate
          </button>
        </div>
      </div>
    </Dialog>
  );
}

/** A Filters or Random line's parts: its bold label and text, cut off with "…" before the chevron at its right edge. */
function LineParts({ label, text }: { label: string; text: string }) {
  return (
    <>
      <span class="library-line-text">
        <b>{label}</b>
        {text}
      </span>
      <Icon name="chevron_right" class="library-line-chevron" />
    </>
  );
}

/** One line naming the applied filters, shown while one the profile keeps applies. It opens the Filter tab. */
function FilterSummary({ collapsed }: { collapsed: boolean }) {
  const { library, store } = useApp();
  const parts = library.filterSummary.value;
  return (
    <button
      id="library-filter-summary"
      class={collapsed ? "library-line is-collapsed" : "library-line"}
      type="button"
      title="Open the Filter tab"
      hidden={parts.length === 0 || !store.profileReady.value}
      onClick={() => library.openFilterTab()}
    >
      <LineParts label={FILTER_SUMMARY_LABEL} text={parts.join(FILTER_SUMMARY_SEPARATOR)} />
    </button>
  );
}

/**
 * One line naming the random pick options, shown once the page holds the profile's, in the Filters line's style. It
 * opens the Randomization tab.
 */
function RandomLine({ collapsed }: { collapsed: boolean }) {
  const { library, store } = useApp();
  if (!store.profileReady.value) {
    return null;
  }
  return (
    <button
      id="library-random-line"
      class={collapsed ? "library-line is-collapsed" : "library-line"}
      type="button"
      title="Open the Randomization tab"
      onClick={() => library.openRandomizationTab()}
    >
      <LineParts label={RANDOM_LINE_LABEL} text={library.randomLine.value} />
    </button>
  );
}

/**
 * The preset dropdown, which reads "Preset: {name}" while closed, its options keeping their plain names. "Preset:" sits
 * in its left padding, which makes room for it by its measured width, since the font decides it, measured again
 * whenever its size changes, as when the panel first shows it. While it shows a message in place of the presets
 * (loading, failed, or running without a library), it is disabled.
 */
function PresetSelect() {
  const { store } = useApp();
  const menu = store.presetMenu.value;
  const field = useRef<HTMLDivElement>(null);
  const label = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    const fit = () => {
      const width = label.current!.getBoundingClientRect().width;
      if (width) {
        field.current!.style.setProperty("--preset-label-width", `${width}px`);
      }
    };
    fit();
    if (typeof ResizeObserver === "undefined") {
      return;
    }
    const observer = new ResizeObserver(fit);
    observer.observe(label.current!);
    return () => observer.disconnect();
  }, []);

  return (
    <div class="library-preset-field" ref={field}>
      <select
        id="preset-select"
        class="ctl ctl-line"
        aria-label="Choose preset"
        value={menu.selectedValue}
        disabled={menu.message}
        onChange={(event) => store.pickHeaderPreset(event.currentTarget.value)}
      >
        {menu.entries.map((entry) => (
          <option key={entry.value} value={entry.value}>{entry.label}</option>
        ))}
      </select>
      <span class="library-preset-label" ref={label}>Preset:</span>
    </div>
  );
}

/**
 * The body while tiles show. The grid controller renders into it, so it has no children here, and it stays the
 * same element while the tiles change, so the scroll position stays. A click on a tile plays it or selects it, a
 * right-click or a long press opens its menu, and a drag carries it, or the selection it's in, as `dragLibraryTiles` says.
 */
function LibraryGrid() {
  const { library, contextMenu, store, dropTargets, panel, queueTab, settings } = useApp();
  const host = useRef<HTMLDivElement>(null);
  /** The last press on a tile, which its drag hold, or a long press's menu, arms for a finger's drag. */
  const press = useRef<TileDrag | null>(null);

  useLayoutEffect(() => {
    const destroyGrid = library.attachGrid(host.current!, () => press.current?.holdsTouch() ?? false);
    const removeMenu = contextMenu.addSurface({
      element: host.current!,
      menuAt: tileItemId,
      open(itemId, point) {
        // A long press that opens the menu arms the drag, if its hold hasn't yet, as when Drag hold is past Menu hold.
        press.current?.arm();
        void library.openTileMenu(itemId, point);
      }
    });
    return () => {
      removeMenu();
      destroyGrid();
    };
  }, []);

  function chooseTile(event: MouseEvent): void {
    const itemId = tileItemId(event.target);
    if (!itemId) {
      return;
    }
    void library.clickTile(itemId, {
      onCheck: onTileCheck(event.target),
      shiftKey: event.shiftKey,
      ctrlKey: event.ctrlKey,
      metaKey: event.metaKey
    });
  }

  function pressTile(event: PointerEvent): void {
    const tile = tileOf(event.target);
    const itemId = tile?.dataset.itemId;
    if (!tile || !itemId) {
      return;
    }
    const target = library.tileTarget(itemId);
    // The tile's file as the grid loaded it, which joins as it is, and sizes the gap the queue opens for it.
    const item = library.loadedItem(itemId);
    press.current = dragLibraryTiles(event, {
      tile,
      count: library.bulk.targetIds(target).length,
      aspect: item ? getProjectionItemAspectRatio(item, library.moviePosters.peek()) : FALLBACK_VIDEO_ASPECT_RATIO,
      room: () => store.queueRoom.peek(),
      dragHold: settings.dragHold.peek(),
      targets: dropTargets,
      showQueue() {
        queueTab.showSection("queue");
        panel.showTab("queue");
      },
      onLift: library.dropTileMenu,
      onDrop: (place, done) => void library.bulk.queue(place, target, item, done)
    });
  }

  return <div id="library-overlay-body" class="library-overlay-body" ref={host} onClick={chooseTile} onPointerDown={pressTile}></div>;
}

function LibraryMessage({ message }: { message: LibraryOverlayMessage }) {
  return (
    <p class={message.error ? "library-overlay-status library-overlay-status-error" : "library-overlay-status"}>{message.text}</p>
  );
}
