import { computed, effect } from "@preact/signals";
import type { ComponentType } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { PANEL_FRAMES, type PanelFrame } from "../panel/panelHost";
import { PANEL_TABS, type PanelTab } from "../panel/panelLayout";
import { QueueTab } from "./QueueTab";
import { useApp } from "./appContext";
import { FilterDialog } from "./FilterDialog";
import { InfoTab } from "./InfoTab";
import { LibraryOverlay } from "./LibraryOverlay";
import { RandomizationTab } from "./RandomizationTab";
import { trackDrag } from "./drag";
import { dragPanel, dragTab } from "./panelDrag";
import { ScreenBoundary } from "./ScreenBoundary";
import { SettingsTab } from "./SettingsTab";
import { TagEditor } from "./TagEditor";

const TABS: Record<PanelTab, { label: string; icon: string; Page: ComponentType }> = {
  library: { label: "Library", icon: "browse", Page: LibraryOverlay },
  queue: { label: "Queue", icon: "playlist_play", Page: QueueTab },
  tags: { label: "Tags", icon: "tag", Page: TagEditor },
  info: { label: "Info", icon: "info", Page: InfoTab },
  filter: { label: "Filter", icon: "filter_alt", Page: FilterDialog },
  randomization: { label: "Randomization", icon: "casino", Page: RandomizationTab },
  settings: { label: "Settings", icon: "settings", Page: SettingsTab }
};

interface FrameRefs {
  panel: { current: HTMLElement | null };
  handle: { current: HTMLDivElement | null };
}

/**
 * The two side panels, each a frame with the handle on its player-facing edge, its tab row and Close, and the pages
 * of the tabs its side holds. The panel host shows and hides the frames, the handles, and the pages by their `hidden`,
 * and each frame's side and width are set as they change, so the frames are rendered once here; the tab rows, the
 * handles, and each frame's pages render apart, so choosing a tab or dragging a handle doesn't render a page again, and
 * only a tab moving to the other side renders its page in the other frame.
 */
export function Panels() {
  const { panel } = useApp();
  const refs: [FrameRefs, FrameRefs] = [
    { panel: useRef<HTMLElement>(null), handle: useRef<HTMLDivElement>(null) },
    { panel: useRef<HTMLElement>(null), handle: useRef<HTMLDivElement>(null) }
  ];

  // The pages' own effects have run by now, so tabs remembered showing can start once the server has been checked.
  useLayoutEffect(() => {
    panel.attach({
      stage: refs[0].panel.current!.parentElement!,
      frames: [
        { panel: refs[0].panel.current!, handle: refs[0].handle.current! },
        { panel: refs[1].panel.current!, handle: refs[1].handle.current! }
      ]
    });
    return () => panel.detach();
  }, []);

  return (
    <>
      {PANEL_FRAMES.map((frame) => (
        <Frame key={frame} frame={frame} refs={refs[frame]} />
      ))}
    </>
  );
}

/**
 * One frame: on the left or the right of the player, its order on the stage putting it there, named for its side
 * while two panels have buttons, with the grip along its top edge that drags it to the other side.
 */
function Frame({ frame, refs }: { frame: PanelFrame; refs: FrameRefs }) {
  const { panel } = useApp();
  const view = panel.frames[frame];

  useLayoutEffect(
    () =>
      effect(() => {
        const aside = refs.panel.current!;
        const handle = refs.handle.current!;
        const side = view.side.value;
        aside.dataset.side = side;
        handle.dataset.side = side;
        aside.style.setProperty("--panel-width", `${view.width.value}px`);
        const named = panel.buttonSides().length > 1;
        aside.setAttribute("aria-label", named ? `${side === "left" ? "Left" : "Right"} panel` : "Panel");
      }),
    []
  );

  return (
    <>
      <PanelHandle frame={frame} element={refs.handle} />
      <aside class="panel" aria-label="Panel" hidden ref={refs.panel}>
        <div class="panel-grip" title="Move panel" onPointerDown={(event) => dragPanel(event, frame, refs.panel.current!, panel)}>
          <span class="handle-grip is-across"></span>
        </div>
        <PanelTabs frame={frame} />
        <FramePages frame={frame} />
      </aside>
    </>
  );
}

/** The pages of the tabs the frame's side holds, in the tabs' first order, so reordering a row moves no page. */
function FramePages({ frame }: { frame: PanelFrame }) {
  const { api, panel } = useApp();
  const view = panel.frames[frame];
  // Which tabs it holds, as a key, so a change that leaves them, such as a reorder, renders no page.
  const held = useMemo(
    () =>
      computed(() => {
        const tabs = panel.layout.value[view.holds.value].tabs;
        return PANEL_TABS.filter((tab) => tabs.includes(tab)).join(" ");
      }),
    []
  );
  // Each page's ref lets go of the element it took, so a page leaving this frame never lets go of the one the other
  // frame has rendered in its place.
  const attach = useMemo(() => {
    const each = {} as Record<PanelTab, (page: HTMLElement | null) => void>;
    for (const tab of PANEL_TABS) {
      let taken: HTMLElement | null = null;
      each[tab] = (page) => {
        if (page) {
          taken = page;
          panel.attachPage(tab, page);
        } else if (taken) {
          panel.detachPage(tab, taken);
          taken = null;
        }
      };
    }
    return each;
  }, []);
  const tabs = held.value ? (held.value.split(" ") as PanelTab[]) : [];
  return (
    <>
      {tabs.map((tab) => {
        const { Page } = TABS[tab];
        return (
          <section key={tab} id={`panel-page-${tab}`} class="panel-page" role="tabpanel" aria-labelledby={`panel-tab-${tab}`} hidden ref={attach[tab]}>
            <ScreenBoundary screen={tab} relay={api.relayLog}>
              <Page />
            </ScreenBoundary>
          </section>
        );
      })}
    </>
  );
}

/**
 * The row of icon-only tabs, and the panel's Close: the frame's own side's tabs, or while merged, the left side's
 * tabs, a thin divider, and the right side's, in the one frame whose row lists every tab. While a tab holds unsaved
 * changes, an orange dot marks its icon and its name says so. A tab's icon drags, and a tap on it shows it.
 */
function PanelTabs({ frame }: { frame: PanelFrame }) {
  const { panel, unsaved } = useApp();
  const view = panel.frames[frame];
  const layout = panel.layout.value;
  const holds = view.holds.value;
  const listsAll = view.listsAll.value;
  const merged = panel.mode.value !== "split";
  const shown = layout[holds].shown;
  // The Library and Queue tabs hold no changes, so they have no dot: the queue's edits apply at once.
  const dots: Record<PanelTab, boolean | null> = { library: null, queue: null, ...unsaved.value };

  const tab = (name: PanelTab) => {
    const { label, icon } = TABS[name];
    const held = dots[name];
    return (
      <button key={name} type="button" id={`panel-tab-${name}`} class="tab panel-tab" role="tab" aria-selected={name === shown ? "true" : "false"} aria-label={held ? `${label}, unsaved changes` : label} title={held ? `${label} (unsaved changes)` : label} onPointerDown={(event) => dragTab(event, name, event.currentTarget as HTMLElement, panel)} onClick={() => panel.showTab(name)}>
        <span class="material-symbol-icon">{icon}</span>
        {held === null ? null : <span class="unsaved-dot" hidden={!held}></span>}
      </button>
    );
  };

  let row: preact.ComponentChildren = null;
  if (listsAll) {
    // The divider shows while both sides hold tabs, and while a tab drags, so it can be dropped across it.
    const divided = layout.left.tabs.length > 0 && layout.right.tabs.length > 0;
    row = (
      <>
        {layout.left.tabs.map(tab)}
        <span key="divider" class="panel-tab-divider" hidden={!divided}></span>
        {layout.right.tabs.map(tab)}
      </>
    );
  } else if (!merged) {
    row = layout[holds].tabs.map(tab);
  }
  return (
    <div class="panel-tabs">
      <div class="panel-tablist" role="tablist" aria-label="Panel tabs">
        {row}
      </div>
      <span class="panel-tabs-spacer"></span>
      <button type="button" class="icon-btn panel-close-btn" aria-label="Close panel" title="Close" onClick={() => panel.closePanel(holds)}>
        <span class="material-symbol-icon">close</span>
      </button>
    </div>
  );
}

/**
 * The handle on the panel's player-facing edge. Dragging it sets the panel's width within its limits, and with two
 * panels beside the player, once the player is at its minimum width, it shrinks the other; the widths are remembered
 * once the drag ends, and a cancelled pointer puts them back. A click that doesn't drag leaves the remembered widths,
 * which can be wider than the window allows.
 */
function PanelHandle({ frame, element }: { frame: PanelFrame; element: { current: HTMLDivElement | null } }) {
  const { panel } = useApp();
  const [dragging, setDragging] = useState(false);
  const endDrag = useRef<(() => void) | null>(null);
  useEffect(() => () => endDrag.current?.(), []);

  function onPointerDown(event: PointerEvent): void {
    const handle = element.current;
    if (event.button !== 0 || !handle) {
      return;
    }
    event.preventDefault();
    const half = handle.offsetWidth / 2;
    const onLeft = panel.frames[frame].side.peek() === "left";
    const resize = panel.beginResize(frame);
    const finish = () => {
      endDrag.current = null;
      setDragging(false);
    };
    const tracking = trackDrag(event, {
      immediate: true,
      capture: handle,
      onStart: () => setDragging(true),
      onMove(pointer) {
        const stage = handle.parentElement!.getBoundingClientRect();
        resize.to(onLeft ? pointer.x - stage.left - half : stage.right - pointer.x - half);
      },
      onDrop() {
        finish();
        resize.end();
      },
      onCancel() {
        finish();
        resize.cancel();
      }
    });
    endDrag.current = tracking.end;
  }

  return (
    <div class={dragging ? "panel-handle is-dragging" : "panel-handle"} hidden ref={element} onPointerDown={onPointerDown}>
      <span class="handle-grip"></span>
    </div>
  );
}
