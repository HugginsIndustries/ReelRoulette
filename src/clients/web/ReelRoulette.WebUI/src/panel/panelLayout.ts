/**
 * The side panels' layout and its rules, as pure functions: which tabs sit in the panel on each side of the player and
 * in what order, which panels are open and the tab each shows, their widths, and where they go for the window's size.
 * The panel host keeps a layout on the device and applies it to the page.
 */

export type PanelTab = "library" | "queue" | "tags" | "info" | "filter" | "randomization" | "settings";
export type PanelSide = "left" | "right";
/**
 * Two panels, one on each side of the player; the panels merged into one beside the player; or the merged panel as
 * the full-screen overlay over it.
 */
export type PanelMode = "split" | "merged" | "overlay";

/** Every tab, in the order a device starts with. */
export const PANEL_TABS: readonly PanelTab[] = ["library", "queue", "tags", "info", "filter", "randomization", "settings"];
export const PANEL_SIDES: readonly PanelSide[] = ["left", "right"];
export const PANEL_MIN_WIDTH = 360;
export const PANEL_DEFAULT_WIDTH = 420;
/** The narrowest the player gets beside the panels. */
export const PLAYER_MIN_WIDTH = 400;
/**
 * From this viewport width two panels show, since two 360 px panels, two handles, the 400 px player, and the page's
 * padding need 1,168 px with a mouse and 1,184 px on a touch screen.
 */
export const SPLIT_FROM_WIDTH = 1200;
/** Below this viewport width the merged panel is the overlay, since one panel beside the player needs 796 or 804 px. */
export const OVERLAY_BELOW_WIDTH = 800;
/**
 * On a touch screen below this viewport height, as a phone on its side, the merged panel is the overlay and the page
 * shows only the player.
 */
export const OVERLAY_TOUCH_BELOW_HEIGHT = 500;

/** The window's size and pointer, which decide where the panels go. */
export interface ViewportSize {
  width: number;
  height: number;
  /** A touch screen, by the `(pointer: coarse)` media query. */
  coarsePointer: boolean;
}

/** One side's panel. */
export interface SideLayout {
  /** Its tabs, in order. A side without tabs has no panel. */
  readonly tabs: readonly PanelTab[];
  readonly open: boolean;
  /** The tab it shows while open, and opens on next; null while it holds no tabs. */
  readonly shown: PanelTab | null;
  /** Its remembered width beside the player, which a narrower window can hold it under. */
  readonly width: number;
}

/**
 * The merged panel's own place and width, so moving or resizing it leaves the two panels' as they were. While one side
 * holds every tab, the merged panel is that side's panel, so its side and width are that side's, as every change keeps
 * them: the one panel keeps its side and width at every window size.
 */
export interface MergedLayout {
  readonly side: PanelSide;
  readonly width: number;
}

export interface PanelLayout {
  readonly left: SideLayout;
  readonly right: SideLayout;
  readonly merged: MergedLayout;
  /**
   * The side shown last. The merged panel shows its tab while it is open, and otherwise the other side's, and the merged
   * panel's button opens it.
   */
  readonly front: PanelSide;
}

export function otherSide(side: PanelSide): PanelSide {
  return side === "left" ? "right" : "left";
}

export function isPanelTab(value: unknown): value is PanelTab {
  return (PANEL_TABS as readonly unknown[]).includes(value);
}

function isPanelSide(value: unknown): value is PanelSide {
  return value === "left" || value === "right";
}

/**
 * A touch screen below 500 px of viewport height, as a phone on its side. It goes by the viewport and the pointer,
 * never the user agent.
 */
export function isShortScreen(viewport: Pick<ViewportSize, "height" | "coarsePointer">): boolean {
  return viewport.coarsePointer && viewport.height < OVERLAY_TOUCH_BELOW_HEIGHT;
}

/**
 * Where the panels go: two panels from 1,200 px of viewport width, merged beside the player from 800 px, and the merged
 * panel as the overlay below 800 px or on a short screen. It goes by the viewport and the pointer, never the user agent.
 */
export function panelModeFor(viewport: ViewportSize): PanelMode {
  if (viewport.width < OVERLAY_BELOW_WIDTH || isShortScreen(viewport)) {
    return "overlay";
  }
  return viewport.width < SPLIT_FROM_WIDTH ? "merged" : "split";
}

/** The layout a device starts with: every tab on the right, in today's order, closed on Library. */
export function firstLayout(): PanelLayout {
  return {
    left: { tabs: [], open: false, shown: null, width: PANEL_DEFAULT_WIDTH },
    right: { tabs: PANEL_TABS, open: false, shown: "library", width: PANEL_DEFAULT_WIDTH },
    merged: { side: "right", width: PANEL_DEFAULT_WIDTH },
    front: "right"
  };
}

function field(value: unknown, name: string): unknown {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>)[name] : undefined;
}

/** A width as kept, never narrower than a panel's narrowest, or the default for one that isn't a number. */
function readWidth(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.max(PANEL_MIN_WIDTH, Math.round(value)) : PANEL_DEFAULT_WIDTH;
}

/** A side's tabs as kept, without a tab `taken` already holds, which it then holds. */
function readTabs(value: unknown, taken: Set<PanelTab>): PanelTab[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const tabs: PanelTab[] = [];
  for (const tab of value) {
    if (isPanelTab(tab) && !taken.has(tab)) {
      taken.add(tab);
      tabs.push(tab);
    }
  }
  return tabs;
}

/**
 * The layout a device kept, read field by field, so a field that can't be read takes the first layout's value and the
 * rest stand: a tab listed twice stays where it is listed first, the left side's first, and a tab it doesn't list, as
 * one a later build adds, joins the side holding the Library tab, so it never opens a panel of its own, at its place in
 * the first order: right after the nearest tab before it there that the side holds, or first when the side holds none.
 */
export function readLayout(value: unknown): PanelLayout {
  const first = firstLayout();
  const taken = new Set<PanelTab>();
  const read = (side: PanelSide, tabs: PanelTab[]): SideLayout => {
    const kept = field(value, side);
    const shown = field(kept, "shown");
    return {
      tabs,
      open: field(kept, "open") === true,
      shown: isPanelTab(shown) ? shown : null,
      width: readWidth(field(kept, "width"))
    };
  };
  const leftTabs = readTabs(field(field(value, "left"), "tabs"), taken);
  const rightTabs = readTabs(field(field(value, "right"), "tabs"), taken);
  const home = leftTabs.includes("library") ? leftTabs : rightTabs;
  PANEL_TABS.forEach((tab, order) => {
    if (!taken.has(tab)) {
      const before = PANEL_TABS.slice(0, order).filter((earlier) => home.includes(earlier)).at(-1);
      home.splice(before === undefined ? 0 : home.indexOf(before) + 1, 0, tab);
    }
  });
  const merged = field(value, "merged");
  const mergedSide = field(merged, "side");
  const front = field(value, "front");
  return settle({
    left: read("left", leftTabs),
    right: read("right", rightTabs),
    merged: { side: isPanelSide(mergedSide) ? mergedSide : first.merged.side, width: readWidth(field(merged, "width")) },
    front: isPanelSide(front) ? front : first.front
  });
}

/**
 * Keeps a layout whole: a side shows one of its own tabs, or its first, and a side without tabs is closed and shows
 * none. The front side is one with tabs.
 */
function settle(layout: PanelLayout): PanelLayout {
  const side = (own: SideLayout): SideLayout => {
    if (own.tabs.length === 0) {
      return own.open || own.shown !== null ? { ...own, open: false, shown: null } : own;
    }
    return own.shown !== null && own.tabs.includes(own.shown) ? own : { ...own, shown: own.tabs[0]! };
  };
  const left = side(layout.left);
  const right = side(layout.right);
  const front = layout[layout.front].tabs.length > 0 ? layout.front : otherSide(layout.front);
  // While one side holds every tab, the merged panel is that side's panel.
  const full = left.tabs.length === 0 ? right : right.tabs.length === 0 ? left : null;
  const fullSide: PanelSide = full === left ? "left" : "right";
  const merged = full && (layout.merged.side !== fullSide || layout.merged.width !== full.width) ? { side: fullSide, width: full.width } : layout.merged;
  if (left === layout.left && right === layout.right && front === layout.front && merged === layout.merged) {
    return layout;
  }
  return { ...layout, left, right, front, merged };
}

function withSide(layout: PanelLayout, side: PanelSide, change: Partial<SideLayout>): PanelLayout {
  return { ...layout, [side]: { ...layout[side], ...change } };
}

/** The side that holds `tab`. */
export function sideOf(layout: PanelLayout, tab: PanelTab): PanelSide {
  return layout.left.tabs.includes(tab) ? "left" : "right";
}

/** Whether any panel is open. */
export function anyOpen(layout: PanelLayout): boolean {
  return layout.left.open || layout.right.open;
}

/** The side whose shown tab the merged panel shows: the front side while it is open, else the other one if it is, else none. */
export function mergedSource(layout: PanelLayout): PanelSide | null {
  if (layout[layout.front].open) {
    return layout.front;
  }
  const other = otherSide(layout.front);
  return layout[other].open ? other : null;
}

/**
 * The sides whose panels show: each open side with tabs while split, or the side the merged panel shows. The merged
 * panel shows its source side's panel on its own side of the player.
 */
export function visibleSides(layout: PanelLayout, mode: PanelMode): PanelSide[] {
  if (mode === "split") {
    return PANEL_SIDES.filter((side) => layout[side].open && layout[side].tabs.length > 0);
  }
  const source = mergedSource(layout);
  return source ? [source] : [];
}

/** The tabs that show, one for each panel that shows. */
export function visibleTabs(layout: PanelLayout, mode: PanelMode): PanelTab[] {
  return visibleSides(layout, mode).flatMap((side) => layout[side].shown ?? []);
}

/**
 * The sides that have a button on the player: each side with tabs while split, or the merged panel's side, whose button
 * opens and closes the merged panel.
 */
export function buttonSides(layout: PanelLayout, mode: PanelMode): PanelSide[] {
  return mode === "split" ? PANEL_SIDES.filter((side) => layout[side].tabs.length > 0) : [layout.merged.side];
}

/**
 * Shows `tab` in the panel that holds it, opening that panel and making its side the front, and leaves the other
 * panel as it is.
 */
export function showTab(layout: PanelLayout, tab: PanelTab): PanelLayout {
  const side = sideOf(layout, tab);
  return { ...withSide(layout, side, { open: true, shown: tab }), front: side };
}

/** Closes every panel. */
export function closeAll(layout: PanelLayout): PanelLayout {
  return anyOpen(layout) ? withSide(withSide(layout, "left", { open: false }), "right", { open: false }) : layout;
}

/**
 * Closes the panel on `side`'s, by its Close or its button. The merged panel closes every side, since closing only one
 * would leave it open on the other's tab.
 */
export function closePanel(layout: PanelLayout, side: PanelSide, mode: PanelMode): PanelLayout {
  if (mode !== "split") {
    return closeAll(layout);
  }
  return layout[side].open ? withSide(layout, side, { open: false }) : layout;
}

/**
 * A panel's button: opens the panel on its last tab, or closes it. While merged, the one button opens the front side's
 * panel, or the other's when the front holds no tabs, and closes every side.
 */
export function togglePanel(layout: PanelLayout, side: PanelSide, mode: PanelMode): PanelLayout {
  if (mode !== "split") {
    return anyOpen(layout) ? closeAll(layout) : openSide(layout, layout.front);
  }
  return layout[side].open ? closePanel(layout, side, mode) : openSide(layout, side);
}

function openSide(layout: PanelLayout, side: PanelSide): PanelLayout {
  const shown = layout[side].shown;
  return shown ? showTab(layout, shown) : layout;
}

/** P: closes every open panel, or with none open, opens every panel that has tabs. */
export function toggleAll(layout: PanelLayout): PanelLayout {
  if (anyOpen(layout)) {
    return closeAll(layout);
  }
  return PANEL_SIDES.reduce((next, side) => (next[side].tabs.length > 0 ? withSide(next, side, { open: true }) : next), layout);
}

/** A tab's shortcut: shows the tab, or closes its panel while it shows. */
export function toggleTab(layout: PanelLayout, tab: PanelTab, mode: PanelMode): PanelLayout {
  return visibleTabs(layout, mode).includes(tab) ? closePanel(layout, sideOf(layout, tab), mode) : showTab(layout, tab);
}

/** Moves the tab at `from` in `side`'s row to `to`, counted among the row's tabs. */
export function reorderTab(layout: PanelLayout, side: PanelSide, from: number, to: number): PanelLayout {
  const tabs = [...layout[side].tabs];
  const [tab] = tabs.splice(from, 1);
  if (tab === undefined || from === to) {
    return layout;
  }
  tabs.splice(Math.max(0, Math.min(to, tabs.length)), 0, tab);
  return withSide(layout, side, { tabs });
}

/**
 * Moves `tab` to the other side's row at `index`, where it shows, opening that side's panel, which becomes the front.
 * The side it leaves shows the tab after it, or before it at the end, and a side left without tabs hides.
 */
export function moveTab(layout: PanelLayout, tab: PanelTab, index: number): PanelLayout {
  const from = sideOf(layout, tab);
  const to = otherSide(from);
  const left = layout[from].tabs;
  const at = left.indexOf(tab);
  const remaining = left.filter((each) => each !== tab);
  const shown = layout[from].shown === tab ? (remaining[Math.min(at, remaining.length - 1)] ?? null) : layout[from].shown;
  const joined = [...layout[to].tabs];
  joined.splice(Math.max(0, Math.min(index, joined.length)), 0, tab);
  const moved = withSide(withSide(layout, from, { tabs: remaining, shown }), to, { tabs: joined, open: true, shown: tab });
  return settle({ ...moved, front: to });
}

/**
 * Moves `tab` across the merged row's divider to the other side's group at `index`, as `moveTab` does, keeping the merged
 * panel where it is, at its width: a move that leaves one side every tab swaps the sides, so that side is where the panel
 * sits, which `swapped` says, so the page can swap which side each frame holds and move no page but the tab's.
 */
export function moveTabMerged(layout: PanelLayout, tab: PanelTab, index: number): { layout: PanelLayout; swapped: boolean } {
  const next = moveTab(layout, tab, index);
  const swapped = next.merged.side !== layout.merged.side;
  return { layout: withMergedWidth(swapped ? swapSides(next) : next, layout.merged.width), swapped };
}

/**
 * Swaps the two panels' sides, each keeping its tabs, its state, and its width. While one side holds every tab, the
 * merged panel, being that side's, moves with it.
 */
export function swapSides(layout: PanelLayout): PanelLayout {
  return settle({ ...layout, left: layout.right, right: layout.left, front: otherSide(layout.front) });
}

/** Moves the merged panel to `side`, leaving the two panels as they are. */
export function moveMerged(layout: PanelLayout, side: PanelSide): PanelLayout {
  return layout.merged.side === side ? layout : { ...layout, merged: { ...layout.merged, side } };
}

/**
 * The widths the panels that show take beside the player, in their order, within `room`: what they can share while
 * the player keeps its minimum width. Panels that fit take their remembered widths; one panel that doesn't takes the
 * room, and two shrink by the same share of their width above the narrowest, rounded down so they fit. None is ever
 * narrower than the narrowest.
 */
export function fitWidths(remembered: readonly number[], room: number): number[] {
  const wanted = remembered.map((width) => Math.max(PANEL_MIN_WIDTH, width));
  const total = wanted.reduce((sum, width) => sum + width, 0);
  if (total <= room) {
    return wanted;
  }
  const above = total - PANEL_MIN_WIDTH * wanted.length;
  if (above <= 0) {
    return wanted.map(() => PANEL_MIN_WIDTH);
  }
  const spare = Math.max(0, Math.floor(room) - PANEL_MIN_WIDTH * wanted.length);
  // Multiplied before dividing, so a share that comes out whole isn't rounded down below it.
  return wanted.map((width) => PANEL_MIN_WIDTH + Math.floor(((width - PANEL_MIN_WIDTH) * spare) / above));
}

/**
 * The widths a handle's drag gives, from the widths that showed as it started, the dragged panel's first: it takes
 * `width` within the room, and once the other panel and the player's minimum width fill the rest, widening it shrinks
 * the other, down to the narrowest.
 */
export function resizeWidths(start: readonly number[], width: number, room: number): number[] {
  const others = start.slice(1);
  const own = Math.round(Math.min(Math.max(width, PANEL_MIN_WIDTH), Math.max(PANEL_MIN_WIDTH, room - PANEL_MIN_WIDTH * others.length)));
  return [own, ...others.map((other) => Math.max(PANEL_MIN_WIDTH, Math.min(other, room - own)))];
}

/** The widest a panel can be within `room`, with `others` panels beside it at their narrowest. */
export function widestWidth(room: number, others: number): number {
  return Math.max(PANEL_MIN_WIDTH, Math.round(room) - PANEL_MIN_WIDTH * others);
}

/**
 * Remembers `widths` for the panels that show: each side's own while split, or the merged panel's, which is the one
 * side's own too while it holds every tab.
 */
export function withWidths(layout: PanelLayout, mode: PanelMode, widths: Partial<Record<PanelSide, number>>): PanelLayout {
  if (mode !== "split") {
    const source = mergedSource(layout);
    const width = source ? widths[source] : undefined;
    return width === undefined ? layout : withMergedWidth(layout, width);
  }
  return settle(
    PANEL_SIDES.reduce((next, side) => {
      const width = widths[side];
      return width === undefined || width === next[side].width ? next : withSide(next, side, { width });
    }, layout)
  );
}

/** Remembers the merged panel's width, which is the one side's own too while it holds every tab. */
export function withMergedWidth(layout: PanelLayout, width: number): PanelLayout {
  if (width === layout.merged.width) {
    return layout;
  }
  const full = PANEL_SIDES.find((side) => layout[otherSide(side)].tabs.length === 0);
  const merged = { ...layout, merged: { ...layout.merged, width } };
  return full ? withSide(merged, full, { width }) : merged;
}
