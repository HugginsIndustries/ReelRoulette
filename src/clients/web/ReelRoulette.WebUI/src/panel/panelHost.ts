import { batch, computed, signal, type ReadonlySignal } from "@preact/signals";
import type { DeviceStore } from "../state/deviceStore";
import {
  anyOpen,
  buttonSides,
  closeAll,
  closePanel,
  fitWidths,
  isShortScreen,
  mergedSource,
  PANEL_SIDES,
  PANEL_TABS,
  panelModeFor,
  PLAYER_MIN_WIDTH,
  readLayout,
  resizeWidths,
  moveMerged,
  moveTab,
  moveTabMerged,
  otherSide,
  reorderTab,
  showTab,
  swapSides as swapLayoutSides,
  toggleAll,
  togglePanel,
  toggleTab,
  visibleSides,
  widestWidth,
  withWidths,
  type PanelLayout,
  type PanelMode,
  type PanelSide,
  type PanelTab
} from "./panelLayout";

/**
 * A player narrower than this is narrow: the player's indicator moves below its corner buttons. It goes by the player
 * column's measured width, since the panels beside it narrow it too.
 */
export const NARROW_PLAYER_BELOW_WIDTH = 600;
/** The resize handle's width as the stylesheet sets it, for a mouse and for a touch screen, while it can't be measured. */
const HANDLE_WIDTH = { fine: 12, coarse: 20 };

const LAYOUT_KEY = "panel.layout";

/** What a tab does as it shows and hides. */
export interface PanelTabHooks {
  /** The tab shows, its page already shown: its panel opened on it, or it was chosen. */
  enter(): void;
  /** The tab hides, keeping its changes while it is hidden. */
  leave(): void;
}

/** The window's size and pointer, which decide where the panels go. */
export interface PanelViewport {
  width(): number;
  height(): number;
  /** A touch screen, by the `(pointer: coarse)` media query. */
  coarsePointer(): boolean;
  /** Calls `listener` when the size or the pointer changes. Returns a function that stops it. */
  watch(listener: () => void): () => void;
}

/** An element the host measures. */
export interface MeasuredElement {
  readonly clientWidth: number;
}

/** An element the host shows and hides by its `hidden`. */
export interface HiddenElement {
  hidden: boolean;
}

/** One of the two panel frames, which shows the panel of the side whose tabs it holds. */
export type PanelFrame = 0 | 1;
export const PANEL_FRAMES: readonly PanelFrame[] = [0, 1];

/** A frame's panel and the handle on its player-facing edge, which sits beside the panel, not in it. */
export interface FrameElements {
  panel: HiddenElement & { contains(node: Node | null): boolean };
  /** Measured while it shows. */
  handle: HiddenElement & { readonly offsetWidth: number };
}

export interface PanelElements {
  /** The stage, whose width bounds the panels'. */
  stage: MeasuredElement;
  frames: readonly [FrameElements, FrameElements];
}

/** A frame as the page shows it. */
export interface FrameView {
  /** The side whose tabs, pages, and state it holds, which swapping the panels' sides changes without moving a page. */
  readonly holds: ReadonlySignal<PanelSide>;
  /** The side of the player it sits on: its own side while split, or the merged panel's. */
  readonly side: ReadonlySignal<PanelSide>;
  /** Whether it shows. */
  readonly shows: ReadonlySignal<boolean>;
  /** Whether its tab row lists every tab, as the merged panel's does, while merged. Only one frame's row does. */
  readonly listsAll: ReadonlySignal<boolean>;
  /** Its width beside the player: its remembered width, within what the stage allows now. */
  readonly width: ReadonlySignal<number>;
  /** The widest its handle can make it, leaving the player its minimum width and another panel its narrowest. */
  readonly maxWidth: ReadonlySignal<number>;
}

/** A handle's drag: each width it moves to, then the end, which remembers the widths, or a cancel, which puts them back. */
export interface PanelResize {
  to(width: number): void;
  end(): void;
  cancel(): void;
}

/**
 * The side panels: the tabs in up to two panels, one on each side of the player, or merged into one beside it or over
 * it as the overlay, as the window's size says. Its tabs hold the library, the tag editor, the file and library info,
 * the filter, the random pick options, and the settings. The layout, which tabs sit on which side, which panels are open
 * and the tab each shows, and their widths, is kept on this device.
 *
 * The page renders two frames, each holding one side's tabs' pages; a frame's side is a matter of order on the stage,
 * so swapping the panels or merging and splitting them moves no page. The host shows and hides the frames, their handles,
 * and the pages by their `hidden`, before a tab's `enter`, so a tab measures itself shown.
 */
export interface PanelHost {
  readonly layout: ReadonlySignal<PanelLayout>;
  readonly mode: ReadonlySignal<PanelMode>;
  /** Whether any panel is open. */
  readonly anyOpen: ReadonlySignal<boolean>;
  /** The overlay is open, covering the player. */
  readonly coversPlayer: ReadonlySignal<boolean>;
  /** A phone on its side, where the merged panel is the overlay and the page shows only the player. */
  readonly shortScreen: ReadonlySignal<boolean>;
  /** A touch screen, by the `(pointer: coarse)` media query. */
  readonly coarsePointer: ReadonlySignal<boolean>;
  /** The player column's width, or 0 while it isn't laid out. */
  readonly playerWidth: ReadonlySignal<number>;
  /** The player column is narrower than 600 px, so the player's indicator sits below its corner buttons. */
  readonly playerNarrow: ReadonlySignal<boolean>;
  readonly frames: readonly [FrameView, FrameView];

  /** Whether `tab` shows. Read in a render or an effect, it follows the layout. */
  shows(tab: PanelTab): boolean;
  /** The sides with a button on the player: each side with tabs while split, or the merged panel's side. */
  buttonSides(): PanelSide[];
  /** Whether the panel `side`'s button opens and closes is open. */
  buttonOpen(side: PanelSide): boolean;
  /** The tabs the panel `side`'s button opens holds: its side's while split, or every tab while merged. */
  buttonTabs(side: PanelSide): readonly PanelTab[];

  /** Gives the host each tab's hooks. Called once, after the tabs' services exist. */
  connectTabs(hooks: Record<PanelTab, PanelTabHooks>): void;
  /** Takes the frames and shows the panels remembered open. Their tabs wait for `startRememberedTabs`. */
  attach(elements: PanelElements): void;
  /** Takes a tab's page as it renders in its frame, showing or hiding it as the layout says. */
  attachPage(tab: PanelTab, page: HiddenElement): void;
  /** Lets a tab's page go as it leaves its frame, unless the tab's page in its new frame has already taken its place. */
  detachPage(tab: PanelTab, page: HiddenElement): void;
  /**
   * Starts the tabs of panels remembered open, once the server is ready or turns out to have no library, so they load
   * nothing before then. A tab hidden or shown since the page loaded has already been started or let go.
   */
  startRememberedTabs(): void;
  detach(): void;
  /**
   * Takes the player column, or lets it go with null. Its width is measured whenever the host measures, as the window,
   * the stage, or the column itself resizes, a panel opens or closes, or a handle changes a width.
   */
  attachPlayer(column: MeasuredElement | null): void;
  /** Shows `tab` in the panel that holds it, opening that panel, and leaves the other as it is. */
  showTab(tab: PanelTab): void;
  /** A tab's shortcut: shows the tab, or closes its panel while it shows. */
  toggleTab(tab: PanelTab): void;
  /** A panel's button: opens the panel on its last tab, or closes it. While merged, the one button opens the front side and closes every side. */
  togglePanel(side: PanelSide): void;
  /** A panel's Close. Focus inside a panel that hides goes to the page, so keys don't go to a text field it hides. */
  closePanel(side: PanelSide): void;
  /** P: closes every open panel, or with none open, opens every panel that has tabs. */
  toggleAll(): void;
  /** Closes the overlay, which covers the player. Beside the player the panels stay open. */
  closeIfOverlay(): void;
  /** Moves the tab at `from` in `side`'s row to `to`, counted among the row's tabs. */
  reorderTab(side: PanelSide, from: number, to: number): void;
  /**
   * Moves `tab` to the other side's row at `index`, where it shows, opening that side's panel. Its page renders in the
   * other frame from then on, and a side left without tabs hides.
   */
  moveTab(tab: PanelTab, index: number): void;
  /**
   * Moves a panel dragged by its grip to the other side of the player: swapping sides with the panel there while two
   * panels can show, or merged, moving the merged panel, which while one side holds every tab is that side's, so the
   * sides swap.
   */
  movePanel(): void;
  /** Starts a drag of `frame`'s handle, from the widths that show now. */
  beginResize(frame: PanelFrame): PanelResize;
  /**
   * The width `side`'s panel would open at if `tab` moved there now: beside the panel `tab` leaves, in the room two
   * panels share, or alone when `tab` is that panel's last.
   */
  openingWidth(side: PanelSide, tab: PanelTab): number;
}

export interface PanelHostOptions {
  device: DeviceStore;
  /** Defaults to the browser window. */
  viewport?: PanelViewport;
}

function windowViewport(): PanelViewport {
  const coarseQuery = "(pointer: coarse)";
  return {
    width: () => window.innerWidth,
    height: () => window.innerHeight,
    coarsePointer: () => window.matchMedia?.(coarseQuery).matches ?? false,
    watch(listener) {
      const pointer = window.matchMedia?.(coarseQuery);
      window.addEventListener("resize", listener);
      pointer?.addEventListener?.("change", listener);
      return () => {
        window.removeEventListener("resize", listener);
        pointer?.removeEventListener?.("change", listener);
      };
    }
  };
}

const keepAnything = (value: unknown): value is unknown => true;

export function createPanelHost(options: PanelHostOptions): PanelHost {
  const { device } = options;
  const viewport = options.viewport ?? windowViewport();
  const size = () => ({ width: viewport.width(), height: viewport.height(), coarsePointer: viewport.coarsePointer() });

  const layout = signal(readLayout(device.read<unknown>(LAYOUT_KEY, undefined, keepAnything)));
  const mode = signal(panelModeFor(size()));
  const shortScreen = signal(isShortScreen(size()));
  const coarsePointer = signal(viewport.coarsePointer());
  const stageWidth = signal(viewport.width());
  /** A handle's width while it shows, or 0 before one has been measured. */
  const handleWidth = signal(0);
  const playerWidth = signal(0);
  /** The side whose tabs each frame holds. */
  const holds = signal<readonly [PanelSide, PanelSide]>(["left", "right"]);
  // A column not laid out, which measures 0, is not narrow.
  const playerNarrow = computed(() => playerWidth.value > 0 && playerWidth.value < NARROW_PLAYER_BELOW_WIDTH);
  const visible = computed(() => visibleSides(layout.value, mode.value));
  const isAnyOpen = computed(() => anyOpen(layout.value));
  const coversPlayer = computed(() => mode.value === "overlay" && isAnyOpen.value);

  /** What `count` panels share beside the player, each with its handle, leaving the player its minimum width. */
  function room(count: number): number {
    const handle = handleWidth.value || (coarsePointer.value ? HANDLE_WIDTH.coarse : HANDLE_WIDTH.fine);
    return stageWidth.value - count * handle - PLAYER_MIN_WIDTH;
  }

  /** The remembered width of the panel holding `side`'s tabs: its own while split, or the merged panel's. */
  function remembered(side: PanelSide): number {
    return mode.value === "split" ? layout.value[side].width : layout.value.merged.width;
  }

  /** The widths a handle's drag shows while it lasts, by side, or null. */
  const dragged = signal<Partial<Record<PanelSide, number>> | null>(null);

  /**
   * The widths the panels that show take, by side: a handle's drag's own while it lasts, and otherwise the remembered
   * widths within the room, and a hidden side's width as it would show alone.
   */
  const widths = computed(() => {
    const shown = visible.value;
    const fitted = fitWidths(shown.map(remembered), room(Math.max(1, shown.length)));
    const bySide = {} as Record<PanelSide, number>;
    for (const side of PANEL_SIDES) {
      const at = shown.indexOf(side);
      bySide[side] = dragged.value?.[side] ?? (at >= 0 ? fitted[at]! : fitWidths([remembered(side)], room(1))[0]!);
    }
    return bySide;
  });

  function frameView(frame: PanelFrame): FrameView {
    const held = computed(() => holds.value[frame]);
    const shows = computed(() => visible.value.includes(held.value));
    return {
      holds: held,
      side: computed(() => (mode.value === "split" ? held.value : layout.value.merged.side)),
      shows,
      // The merged row is in the frame that shows, or while the merged panel is closed, the one it opens on.
      listsAll: computed(() => mode.value !== "split" && (mergedSource(layout.value) ?? layout.value.front) === held.value),
      width: computed(() => widths.value[held.value]),
      maxWidth: computed(() => {
        const count = Math.max(1, visible.value.length);
        return widestWidth(room(count), count - 1);
      })
    };
  }
  const frames = [frameView(0), frameView(1)] as const;

  let hooks: Record<PanelTab, PanelTabHooks> | null = null;
  let elements: PanelElements | null = null;
  const pages: Partial<Record<PanelTab, HiddenElement>> = {};
  let stopWatching: (() => void) | null = null;
  let stageObserver: ResizeObserver | null = null;
  let playerColumn: MeasuredElement | null = null;
  let playerObserver: ResizeObserver | null = null;
  /** The tabs whose `enter` has run and whose `leave` hasn't. */
  const entered = new Set<PanelTab>();
  /** Tabs remembered showing, which wait for the server to be ready or have no library. */
  const held = new Set<PanelTab>();
  /** The tabs that show, as `render` last showed them. */
  let shownTabs: readonly PanelTab[] = [];

  /**
   * Reads the window, the stage, and the handles again, showing the panels a new mode says. The stage is the window's
   * width before it renders.
   */
  function measure(): void {
    const next = panelModeFor(size());
    measureSizes();
    if (next !== mode.peek()) {
      mode.value = next;
      render();
    }
  }

  /** Reads the sizes the widths go by: the stage's, the handles', and the player column's. */
  function measureSizes(): void {
    const now = size();
    shortScreen.value = isShortScreen(now);
    coarsePointer.value = now.coarsePointer;
    stageWidth.value = elements?.stage.clientWidth || now.width;
    // A hidden handle keeps the width it was last measured at.
    const handle = elements?.frames.map((frame) => frame.handle.offsetWidth).find((width) => width > 0);
    if (handle) {
      handleWidth.value = handle;
    }
    measurePlayer();
  }

  /** Reads the player column's width. */
  function measurePlayer(): void {
    playerWidth.value = playerColumn?.clientWidth ?? 0;
  }

  function tabsShowing(): PanelTab[] {
    return visible.peek().flatMap((side) => layout.peek()[side].shown ?? []);
  }

  /**
   * Shows the frames, their handles, and the pages the layout and the mode say, and tells each tab that hides or
   * shows, a hidden one first. Focus inside a frame that hides goes to the page.
   */
  function render(): void {
    if (!elements) {
      return;
    }
    const next = tabsShowing();
    for (const tab of shownTabs) {
      if (!next.includes(tab)) {
        held.delete(tab);
        if (entered.delete(tab)) {
          hooks?.[tab].leave();
        }
      }
    }
    const focused = typeof document === "undefined" ? null : document.activeElement;
    PANEL_FRAMES.forEach((frame, index) => {
      const { panel, handle } = elements!.frames[index]!;
      const shows = visible.peek().includes(holds.peek()[frame]);
      if (!shows && !panel.hidden && focused && panel.contains(focused)) {
        (focused as HTMLElement).blur?.();
      }
      panel.hidden = !shows;
      handle.hidden = !shows;
    });
    for (const tab of PANEL_TABS) {
      const page = pages[tab];
      if (page) {
        page.hidden = !next.includes(tab);
      }
    }
    shownTabs = next;
    measureSizes();
    for (const tab of next) {
      if (!entered.has(tab) && !held.has(tab)) {
        entered.add(tab);
        hooks?.[tab].enter();
      }
    }
  }

  /**
   * Takes the next layout, whose sides are swapped from the last, keeps it, and shows it. Each frame holds the other
   * side from now on, so it keeps its tabs and their pages.
   */
  function applySwapped(next: PanelLayout): void {
    batch(() => {
      holds.value = [holds.peek()[1], holds.peek()[0]];
      layout.value = next;
    });
    device.write(LAYOUT_KEY, next);
    render();
  }

  function swapSides(): void {
    applySwapped(swapLayoutSides(layout.peek()));
  }

  /** Takes the next layout, keeps it on the device, and shows it. */
  function apply(next: PanelLayout): void {
    if (next === layout.peek()) {
      return;
    }
    layout.value = next;
    device.write(LAYOUT_KEY, next);
    render();
  }

  return {
    layout,
    mode,
    anyOpen: isAnyOpen,
    coversPlayer,
    shortScreen,
    coarsePointer,
    playerWidth,
    playerNarrow,
    frames,

    shows(tab) {
      const current = layout.value;
      return visible.value.some((side) => current[side].shown === tab);
    },

    buttonSides() {
      return buttonSides(layout.value, mode.value);
    },

    buttonOpen(side) {
      return mode.value === "split" ? layout.value[side].open : isAnyOpen.value;
    },

    buttonTabs(side) {
      const current = layout.value;
      return mode.value === "split" ? current[side].tabs : [...current.left.tabs, ...current.right.tabs];
    },

    connectTabs(connected) {
      hooks = connected;
    },

    attach(attached) {
      elements = attached;
      mode.value = panelModeFor(size());
      // The tabs that show now wait for the server.
      for (const tab of tabsShowing()) {
        held.add(tab);
      }
      render();
      stopWatching = viewport.watch(measure);
      if (typeof ResizeObserver !== "undefined" && typeof Element !== "undefined" && attached.stage instanceof Element) {
        stageObserver = new ResizeObserver(() => measure());
        stageObserver.observe(attached.stage);
      }
    },

    attachPage(tab, page) {
      pages[tab] = page;
      page.hidden = !shownTabs.includes(tab);
    },

    detachPage(tab, page) {
      if (pages[tab] === page) {
        delete pages[tab];
      }
    },

    startRememberedTabs() {
      for (const tab of held) {
        entered.add(tab);
        hooks?.[tab].enter();
      }
      held.clear();
    },

    detach() {
      stopWatching?.();
      stopWatching = null;
      stageObserver?.disconnect();
      stageObserver = null;
      elements = null;
    },

    attachPlayer(column) {
      playerObserver?.disconnect();
      playerObserver = null;
      playerColumn = column;
      if (column && typeof ResizeObserver !== "undefined" && typeof Element !== "undefined" && column instanceof Element) {
        playerObserver = new ResizeObserver(() => measurePlayer());
        playerObserver.observe(column);
      }
      measurePlayer();
    },

    showTab(tab) {
      apply(showTab(layout.peek(), tab));
    },

    toggleTab(tab) {
      apply(toggleTab(layout.peek(), tab, mode.peek()));
    },

    togglePanel(side) {
      apply(togglePanel(layout.peek(), side, mode.peek()));
    },

    closePanel(side) {
      apply(closePanel(layout.peek(), side, mode.peek()));
    },

    toggleAll() {
      apply(toggleAll(layout.peek()));
    },

    closeIfOverlay() {
      if (mode.peek() === "overlay") {
        apply(closeAll(layout.peek()));
      }
    },

    reorderTab(side, from, to) {
      apply(reorderTab(layout.peek(), side, from, to));
    },

    moveTab(tab, index) {
      if (mode.peek() === "split") {
        apply(moveTab(layout.peek(), tab, index));
        return;
      }
      const moved = moveTabMerged(layout.peek(), tab, index);
      if (moved.swapped) {
        applySwapped(moved.layout);
      } else {
        apply(moved.layout);
      }
    },

    movePanel() {
      const current = layout.peek();
      if (mode.peek() !== "split" && current.left.tabs.length > 0 && current.right.tabs.length > 0) {
        apply(moveMerged(current, otherSide(current.merged.side)));
      } else {
        swapSides();
      }
    },

    openingWidth(side, tab) {
      const next = moveTab(layout.peek(), tab, layout.peek()[side].tabs.length);
      const shown = visibleSides(next, mode.peek());
      const fitted = fitWidths(shown.map((each) => next[each].width), room(Math.max(1, shown.length)));
      return fitted[shown.indexOf(side)] ?? fitWidths([next[side].width], room(1))[0]!;
    },

    beginResize(frame) {
      const side = holds.peek()[frame];
      const shown = visible.peek();
      const order = [side, ...shown.filter((other) => other !== side)];
      const start = order.map((each) => widths.peek()[each]);
      const space = room(Math.max(1, shown.length));
      return {
        to(width) {
          const next = resizeWidths(start, width, space);
          const bySide: Partial<Record<PanelSide, number>> = {};
          order.forEach((each, index) => (bySide[each] = next[index]));
          dragged.value = bySide;
          // The stage has taken the new widths by now, so the player column measures what is left beside the panels.
          measurePlayer();
        },
        end() {
          const shownWidths = dragged.peek();
          if (shownWidths) {
            // The panels keep the widths they show, so a drag in a narrower window leaves them as it showed them.
            batch(() => {
              layout.value = withWidths(layout.peek(), mode.peek(), shownWidths);
              dragged.value = null;
            });
            device.write(LAYOUT_KEY, layout.peek());
          }
        },
        cancel() {
          if (dragged.peek()) {
            dragged.value = null;
            measurePlayer();
          }
        }
      };
    }
  };
}
