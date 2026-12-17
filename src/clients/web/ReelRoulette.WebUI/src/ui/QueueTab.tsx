import { useLayoutEffect, useRef } from "preact/hooks";
import { attachQueueGrid, type QueueGrid } from "../queue/queueGrid";
import type { QueueSection } from "../queue/queueTab";
import { formatSelectionCount, SELECT_CHECK_CLASS } from "../selection/selection";
import { useApp } from "./appContext";
import { DiscardAndSave } from "./DiscardAndSave";
import { EditPlaylistDialog, PlaylistsSection, SavePlaylistDialog } from "./PlaylistsSection";
import { SelectionActions } from "./SelectionActions";
import { TabHeading } from "./TabHeading";
import type { TextTab } from "./TextTabs";

/** The Queue tab's subtabs, which flag nothing. */
const QUEUE_SECTIONS: readonly TextTab<QueueSection>[] = [
  { tab: "queue", label: "Queue", problem: false },
  { tab: "playlists", label: "Playlists", problem: false }
];

/** The entry key of the tile an event landed on, if any. */
function tileKey(target: EventTarget | null): number | null {
  const key = target instanceof Element ? target.closest<HTMLElement>(".tile-grid-tile[data-key]")?.dataset.key : undefined;
  return key === undefined ? null : Number(key);
}

/**
 * The Queue tab: its heading, naming the loaded playlist, above the Queue and Playlists subtabs. The Queue subtab has the
 * queue's tiles in a justified grid, as `attachQueueGrid` shows them, which a tap plays, and the selection bar at its
 * foot. A right-click or a long press on a tile opens its menu, and a drag moves it, or the selection it's in. The grid
 * stays mounted while Playlists shows, so it keeps its place, and lays out again as it comes back.
 */
export function QueueTab() {
  const { queueTab, contextMenu, playlists, library, config, settings, dropTargets } = useApp();
  const section = queueTab.section.value;
  const opened = queueTab.gridOpened.value;
  const discarded = playlists.discardedAroundPlaying.value;
  const selecting = queueTab.selection.active.value;
  const host = useRef<HTMLDivElement>(null);
  const grid = useRef<QueueGrid | null>(null);

  useLayoutEffect(() => {
    const element = host.current!;
    const attached = attachQueueGrid(element, {
      apiBaseUrl: config.apiBaseUrl,
      queueTab,
      moviePosters: library.moviePosters,
      dropTargets,
      dragHold: () => settings.dragHold.peek()
    });
    grid.current = attached;
    const removeMenu = contextMenu.addSurface({
      element,
      menuAt: tileKey,
      open(key, point) {
        attached.armPress();
        queueTab.openTileMenu(key, point);
      }
    });
    return () => {
      removeMenu();
      attached.destroy();
      grid.current = null;
    };
  }, []);

  // Each time the subtab shows, the grid opens on the playing entry.
  useLayoutEffect(() => {
    if (opened > 0) {
      grid.current?.opened();
    }
  }, [opened]);

  // And centers the playing tile again once Discard changes puts the playlist back around it, which can move it.
  useLayoutEffect(() => {
    if (discarded > 0) {
      grid.current?.recenter();
    }
  }, [discarded]);

  function chooseTile(event: MouseEvent): void {
    const key = tileKey(event.target);
    if (key === null) {
      return;
    }
    const onCheck = event.target instanceof Element && !!event.target.closest(`.${SELECT_CHECK_CLASS}`);
    queueTab.click(key, { onCheck, shiftKey: event.shiftKey, ctrlKey: event.ctrlKey, metaKey: event.metaKey });
  }

  const classes = ["queue-tab", selecting ? "is-selecting" : null, settings.tileNames.value ? "show-tile-names" : null];
  return (
    <>
      <div id="queue-tab" class={classes.filter(Boolean).join(" ")}>
        <TabHeading
          id="queue-tab-heading"
          heading={playlists.heading.value}
          sections={QUEUE_SECTIONS}
          active={section}
          sectionsLabel="Queue sections"
          onShow={(next) => queueTab.showSection(next)}
        />
        <div
          id="queue-grid"
          class="queue-grid"
          ref={host}
          hidden={section !== "queue"}
          onClick={chooseTile}
          onPointerDown={(event) => grid.current?.press(event)}
        ></div>
        {section === "queue" ? <QueueSelectionBar /> : null}
        <div id="queue-playlists" class="section-body themed-scrollbar" hidden={section !== "playlists"}>
          <PlaylistsSection />
        </div>
      </div>
      <EditPlaylistDialog />
      <SavePlaylistDialog />
    </>
  );
}

/**
 * The selection bar, which always shows: how many tiles are selected, out of how many are queued, Queue actions, whose
 * menu opens above the bar and closes on a press outside it or a pick, then Discard changes and Save playlist, as the
 * preset tabs' foot holds Discard changes and Apply.
 */
function QueueSelectionBar() {
  const { queueTab, playlists } = useApp();
  const save = playlists.saveAction.value;
  return (
    <div id="queue-selection-bar" class="selection-bar">
      <span id="queue-selection-count" class="selection-count">{formatSelectionCount(queueTab.selection.count.value, queueTab.count.value)}</span>
      <SelectionActions
        id="queue-actions"
        menuId="queue-actions-menu"
        label="Queue actions"
        open={queueTab.actionsOpen}
        groups={queueTab.actionsGroups.value}
        onToggle={queueTab.toggleActions}
        onClose={queueTab.closeActions}
      />
      <DiscardAndSave
        discardId="queue-discard-btn"
        saveId="queue-save-playlist-btn"
        saveLabel="Save playlist"
        changed={playlists.changed.value}
        discard={playlists.discardAction.value}
        save={{ disabled: save.disabled, heldReason: null, disabledReason: save.reason }}
        onDiscard={() => void playlists.discard()}
        onSave={() => playlists.saving.open()}
      />
    </div>
  );
}
