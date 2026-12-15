import { describe, expect, it } from "vitest";
import { createPanelHost, type PanelTabHooks } from "../panel/panelHost";
import { firstLayout, PANEL_TABS, showTab, type PanelLayout, type PanelTab } from "../panel/panelLayout";
import { createDeviceStore } from "../state/deviceStore";
import { memoryStorage } from "./memoryStorage";

const LAYOUT_KEY = "rr_device.panel.layout";

/** A window whose size and pointer a test sets, telling the host as a resize or a pointer change would. */
function fakeViewport(width = 1400, height = 900, coarse = false) {
  const listeners = new Set<() => void>();
  const viewport = {
    size: { width, height, coarse },
    width: () => viewport.size.width,
    height: () => viewport.size.height,
    coarsePointer: () => viewport.size.coarse,
    watch(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    set(next: Partial<{ width: number; height: number; coarse: boolean }>) {
      viewport.size = { ...viewport.size, ...next };
      listeners.forEach((listener) => listener());
    }
  };
  return viewport;
}

/** A frame's panel and handle, the handle as wide as the stylesheet makes it while it shows, and 0 wide while hidden. */
function fakeFrame() {
  return {
    panel: { hidden: true, contains: () => false },
    handle: {
      hidden: true,
      width: 12,
      get offsetWidth() {
        return this.hidden ? 0 : this.width;
      }
    }
  };
}

/** Records each tab's enter and leave. */
function recordingTabs() {
  const calls: string[] = [];
  const hooks = {} as Record<PanelTab, PanelTabHooks>;
  for (const tab of PANEL_TABS) {
    hooks[tab] = {
      enter: () => calls.push(`enter ${tab}`),
      leave: () => calls.push(`leave ${tab}`)
    };
  }
  return { calls, hooks };
}

/** The first layout with `left` moved to the left side, in that order, the rest staying on the right, both closed, changed as `change` says. */
function twoSided(left: PanelTab[], change: (layout: PanelLayout) => PanelLayout = (layout) => layout): PanelLayout {
  const first = firstLayout();
  const right = PANEL_TABS.filter((tab) => !left.includes(tab));
  return change({ ...first, left: { ...first.left, tabs: left, shown: left[0] ?? null }, right: { ...first.right, tabs: right, shown: right[0]! } });
}

function setup(options: { layout?: unknown; width?: number; height?: number; coarse?: boolean } = {}) {
  const storage = memoryStorage(options.layout === undefined ? {} : { [LAYOUT_KEY]: JSON.stringify(options.layout) });
  const viewport = fakeViewport(options.width, options.height, options.coarse);
  const panel = createPanelHost({ device: createDeviceStore(storage), viewport });
  const tabs = recordingTabs();
  panel.connectTabs(tabs.hooks);
  const stage = { width: null as number | null };
  const frames = [fakeFrame(), fakeFrame()] as const;
  const pages = Object.fromEntries(PANEL_TABS.map((tab) => [tab, { hidden: true }])) as Record<PanelTab, { hidden: boolean }>;
  for (const tab of PANEL_TABS) {
    panel.attachPage(tab, pages[tab]);
  }
  panel.attach({
    stage: {
      get clientWidth() {
        return stage.width ?? viewport.width();
      }
    },
    frames
  });
  const shownPages = () => PANEL_TABS.filter((tab) => !pages[tab].hidden);
  const shownFrames = () => frames.map((frame, index) => (frame.panel.hidden ? null : panel.frames[index]!.side.peek())).filter(Boolean);
  const kept = () => JSON.parse(storage.getItem(LAYOUT_KEY) ?? "null") as PanelLayout | null;
  return { panel, storage, viewport, stage, frames, pages, tabs, shownPages, shownFrames, kept };
}

describe("panel host", () => {
  describe("modes", () => {
    it("shows two panels from 1,200 px, merges them below, and makes the merged panel the overlay below 800 px", () => {
      const { panel, viewport, shownFrames, shownPages } = setup({ layout: twoSided(["library"], (layout) => showTab(showTab(layout, "tags"), "library")) });
      expect([panel.mode.peek(), shownFrames(), shownPages()]).toEqual(["split", ["left", "right"], ["library", "tags"]]);

      viewport.set({ width: 1199 });
      expect([panel.mode.peek(), shownFrames(), shownPages()]).toEqual(["merged", ["right"], ["library"]]);

      viewport.set({ width: 799 });
      expect([panel.mode.peek(), panel.coversPlayer.peek(), shownPages()]).toEqual(["overlay", true, ["library"]]);

      viewport.set({ width: 1400 });
      expect([shownFrames(), shownPages()]).toEqual([["left", "right"], ["library", "tags"]]);
    });

    it("says a touch screen under 500 px tall is a short screen, following a pointer change", () => {
      const { panel, viewport } = setup({ height: 400 });
      expect([panel.shortScreen.peek(), panel.coarsePointer.peek(), panel.mode.peek()]).toEqual([false, false, "split"]);
      viewport.set({ coarse: true });
      expect([panel.shortScreen.peek(), panel.coarsePointer.peek(), panel.mode.peek()]).toEqual([true, true, "overlay"]);
    });

    it("puts the merged panel on its own side, whichever side's tab it shows", () => {
      const layout = twoSided(["library"], (each) => ({ ...showTab(each, "library"), merged: { side: "right", width: 420 } }));
      const { panel, frames } = setup({ layout, width: 1000 });
      expect([frames[0].panel.hidden, panel.frames[0].side.peek(), panel.frames[0].holds.peek()]).toEqual([false, "right", "left"]);
    });
  });

  describe("entering and leaving", () => {
    it("enters each tab as it shows and leaves it as it hides, two at a time beside each other", () => {
      const { panel, tabs } = setup({ layout: twoSided(["library"]) });
      panel.startRememberedTabs();
      panel.showTab("library");
      panel.showTab("tags");
      panel.showTab("filter");
      panel.closePanel("left");
      expect(tabs.calls).toEqual(["enter library", "enter tags", "leave tags", "enter filter", "leave library"]);
    });

    it("leaves and enters the tabs that a change of mode hides and shows", () => {
      const { panel, viewport, tabs } = setup({ layout: twoSided(["library"], (layout) => showTab(showTab(layout, "library"), "tags")) });
      panel.startRememberedTabs();
      tabs.calls.length = 0;
      viewport.set({ width: 1000 });
      viewport.set({ width: 1300 });
      expect(tabs.calls).toEqual(["leave library", "enter library"]);
    });

    it("starts the tabs remembered showing only when told, and a tab shown since then at once", () => {
      const { panel, tabs } = setup({ layout: twoSided(["library"], (layout) => showTab(layout, "library")) });
      expect(tabs.calls).toEqual([]);
      panel.showTab("info");
      expect(tabs.calls).toEqual(["enter info"]);
      panel.startRememberedTabs();
      panel.startRememberedTabs();
      expect(tabs.calls).toEqual(["enter info", "enter library"]);
    });

    it("lets go of a remembered tab hidden before it started", () => {
      const { panel, tabs } = setup({ layout: showTab(firstLayout(), "tags") });
      panel.togglePanel("right");
      panel.startRememberedTabs();
      expect(tabs.calls).toEqual([]);
    });
  });

  describe("buttons", () => {
    it("gives each side with tabs its own button while split, each opening and closing its own panel", () => {
      const { panel, shownFrames } = setup({ layout: twoSided(["library"]) });
      expect(panel.buttonSides()).toEqual(["left", "right"]);
      panel.togglePanel("left");
      expect([shownFrames(), panel.buttonOpen("left"), panel.buttonOpen("right")]).toEqual([["left"], true, false]);
      panel.togglePanel("right");
      panel.togglePanel("left");
      expect(shownFrames()).toEqual(["right"]);
      expect([panel.buttonTabs("left"), panel.buttonTabs("right")]).toEqual([["library"], ["queue", "tags", "info", "filter", "randomization", "settings"]]);
    });

    it("gives the merged panel one button on its side, covering every tab", () => {
      const { panel } = setup({ layout: twoSided(["library"]), width: 1000 });
      expect(panel.buttonSides()).toEqual(["right"]);
      expect(panel.buttonTabs("right")).toEqual(["library", "queue", "tags", "info", "filter", "randomization", "settings"]);
    });

    it("P closes every open panel, and with none open opens every panel with tabs", () => {
      const { panel, shownFrames } = setup({ layout: twoSided(["library"]) });
      panel.toggleAll();
      expect(shownFrames()).toEqual(["left", "right"]);
      panel.togglePanel("left");
      panel.toggleAll();
      expect(shownFrames()).toEqual([]);
    });

    it("closes only as the overlay for a tile or Apply", () => {
      const { panel, viewport } = setup();
      panel.showTab("filter");
      panel.closeIfOverlay();
      expect(panel.anyOpen.peek()).toBe(true);
      viewport.set({ width: 600 });
      panel.closeIfOverlay();
      expect(panel.anyOpen.peek()).toBe(false);
    });
  });

  describe("swapping sides", () => {
    it("swaps the panels' sides, each frame keeping its tabs on its new side, and tells no tab", () => {
      const { panel, tabs, kept, shownPages } = setup({ layout: twoSided(["library"], (layout) => showTab(showTab(layout, "library"), "tags")) });
      panel.startRememberedTabs();
      tabs.calls.length = 0;
      panel.movePanel();
      expect([panel.frames[0].side.peek(), panel.frames[0].holds.peek(), panel.frames[1].side.peek()]).toEqual(["right", "right", "left"]);
      expect([panel.layout.peek().right.tabs, kept()?.right.tabs, shownPages(), tabs.calls]).toEqual([["library"], ["library"], ["library", "tags"], []]);
    });
  });

  describe("dragging", () => {
    it("keeps a merged panel the user moved where it is, at its width, as a drag splits or empties a group", () => {
      const { panel, kept, frames } = setup({ layout: firstLayout(), width: 1000 });
      panel.showTab("library");
      // Moved to the left: the sides swap, every tab now on the left.
      panel.movePanel();
      expect([kept()?.merged.side, kept()?.left.tabs.length]).toEqual(["left", 7]);
      // Tags dragged across the divider into the empty right group: the panel stays on the left.
      panel.moveTab("tags", 0);
      expect([kept()?.merged, kept()?.right.tabs]).toEqual([{ side: "left", width: 420 }, ["tags"]]);
      // Dragged back, the right group empties, and the left still holds every tab, where the panel is.
      panel.moveTab("tags", 1);
      expect([kept()?.merged.side, kept()?.left.tabs.length, kept()?.right.tabs]).toEqual(["left", 7, []]);
      const shown = frames.findIndex((frame) => !frame.panel.hidden);
      expect(panel.frames[shown as 0 | 1].side.peek()).toBe("left");
    });

    it("keeps a merged panel on its side when a drag empties the group on that side, the other group taking its place", () => {
      const both = twoSided(["library"], (layout) => showTab({ ...layout, merged: { side: "left", width: 500 } }, "library"));
      const { panel, kept } = setup({ layout: both, width: 1000 });
      panel.moveTab("library", 0);
      expect([kept()?.merged, kept()?.left.tabs.length, kept()?.right.tabs]).toEqual([{ side: "left", width: 500 }, 7, []]);
    });
  });

  describe("widths", () => {
    it("starts at 420 px, and one panel stays between 360 px and the width that leaves the player 400 px", () => {
      const { panel, viewport, stage } = setup();
      panel.showTab("library");
      expect(panel.frames[1].width.peek()).toBe(420);
      stage.width = 900;
      viewport.set({});
      expect([panel.frames[1].width.peek(), panel.frames[1].maxWidth.peek()]).toEqual([420, 488]);
      stage.width = 700;
      viewport.set({});
      expect(panel.frames[1].width.peek()).toBe(360);
    });

    it("leaves room for the wider handle on a touch screen while it can't be measured", () => {
      const { panel, viewport } = setup({ width: 1300 });
      viewport.set({ coarse: true });
      expect(panel.frames[1].maxWidth.peek()).toBe(1300 - 20 - 400);
    });

    it("leaves room for the handle as wide as it shows", () => {
      const { panel, frames } = setup({ width: 1300 });
      frames[1].handle.width = 16;
      panel.showTab("library");
      expect(panel.frames[1].maxWidth.peek()).toBe(1300 - 16 - 400);
    });

    it("shrinks two panels that don't fit by the same share above 360 px, keeping the remembered widths", () => {
      const layout = twoSided(["library"], (each) => showTab(showTab({ ...each, left: { ...each.left, width: 480 }, right: { ...each.right, width: 600 } }, "library"), "tags"));
      const { panel, viewport, stage, kept } = setup({ layout, width: 1600 });
      // 1,600 px less two 12 px handles and the 400 px player leave 1,176 px.
      expect([panel.frames[0].width.peek(), panel.frames[1].width.peek()]).toEqual([480, 600]);
      stage.width = 1200;
      viewport.set({});
      // 776 px: 56 px above the narrowest to share among the 120 and 240 px above it.
      expect([panel.frames[0].width.peek(), panel.frames[1].width.peek()]).toEqual([378, 397]);
      expect([kept()?.left.width, kept()?.right.width]).toEqual([480, 600]);
      stage.width = null;
      viewport.set({});
      expect([panel.frames[0].width.peek(), panel.frames[1].width.peek()]).toEqual([480, 600]);
    });

    it("widens a panel by its handle until the player is at 400 px, then shrinks the other, remembering both when the drag ends", () => {
      const { panel, kept } = setup({ layout: twoSided(["library"], (layout) => showTab(showTab(layout, "library"), "tags")) });
      const resize = panel.beginResize(0);
      resize.to(500);
      expect([panel.frames[0].width.peek(), panel.frames[1].width.peek()]).toEqual([500, 420]);
      // 1,400 px less two 12 px handles and the 400 px player leave 976 px.
      resize.to(600);
      expect([panel.frames[0].width.peek(), panel.frames[1].width.peek()]).toEqual([600, 376]);
      resize.to(900);
      expect([panel.frames[0].width.peek(), panel.frames[1].width.peek()]).toEqual([616, 360]);
      expect(kept()?.left.width).toBe(420);
      resize.end();
      expect([kept()?.left.width, kept()?.right.width]).toEqual([616, 360]);
    });

    it("shows a drag's own widths in a narrower window, and remembers the widths it shows as it ends", () => {
      const wide = twoSided(["library"], (layout) => showTab(showTab(layout, "library"), "tags"));
      const { panel, stage, viewport, kept } = setup({ layout: { ...wide, left: { ...wide.left, width: 600 }, right: { ...wide.right, width: 600 } } });
      stage.width = 1300;
      viewport.set({});
      // 876 px: each 600 px panel shows at 438 px.
      const shown = () => [panel.frames[0].width.peek(), panel.frames[1].width.peek()];
      expect(shown()).toEqual([438, 438]);
      const resize = panel.beginResize(1);
      resize.to(430);
      expect(shown()).toEqual([438, 430]);
      resize.to(500);
      expect(shown()).toEqual([376, 500]);
      resize.to(430);
      expect([...shown(), kept()?.left.width, kept()?.right.width]).toEqual([438, 430, 600, 600]);
      resize.end();
      expect([...shown(), kept()?.left.width, kept()?.right.width]).toEqual([438, 430, 438, 430]);
    });

    it("puts the widths that showed back for a cancelled drag", () => {
      const { panel, kept } = setup({ layout: twoSided(["library"], (layout) => showTab(showTab(layout, "library"), "tags")) });
      const resize = panel.beginResize(0);
      resize.to(600);
      expect([panel.frames[0].width.peek(), panel.frames[1].width.peek()]).toEqual([600, 376]);
      resize.cancel();
      expect([panel.frames[0].width.peek(), panel.frames[1].width.peek(), kept()?.left.width]).toEqual([420, 420, 420]);
    });

    it("resizes the merged panel's own width, leaving the two panels'", () => {
      const { panel, kept } = setup({ layout: twoSided(["library"], (layout) => showTab(layout, "library")), width: 1000 });
      const resize = panel.beginResize(0);
      resize.to(500);
      resize.end();
      expect([kept()?.merged.width, kept()?.left.width, kept()?.right.width]).toEqual([500, 420, 420]);
    });

    it("remembers nothing for a press on the handle that doesn't drag", () => {
      const { panel, kept } = setup();
      panel.showTab("library");
      const before = kept();
      panel.beginResize(1).end();
      expect(kept()).toEqual(before);
    });
  });

  describe("player width", () => {
    it("measures the player column again as a handle's drag moves and is cancelled", () => {
      const { panel } = setup();
      const column = { clientWidth: 900 };
      panel.attachPlayer(column);
      panel.showTab("library");
      const resize = panel.beginResize(1);
      column.clientWidth = 820;
      resize.to(500);
      expect(panel.playerWidth.peek()).toBe(820);
      column.clientWidth = 900;
      resize.cancel();
      expect(panel.playerWidth.peek()).toBe(900);
    });

    it("is narrow below 600 px of the player column's width, and not at 600 px or wider, or before the column is laid out", () => {
      const { panel } = setup();
      const column = { clientWidth: 0 };
      panel.attachPlayer(column);
      expect(panel.playerNarrow.peek()).toBe(false);
      column.clientWidth = 599;
      panel.showTab("library");
      expect([panel.playerWidth.peek(), panel.playerNarrow.peek()]).toEqual([599, true]);
      column.clientWidth = 600;
      panel.closePanel("right");
      expect(panel.playerNarrow.peek()).toBe(false);
    });
  });

  describe("memory", () => {
    it("keeps the layout on the device as it changes, and reads it back", () => {
      const first = setup({ layout: twoSided(["library"]) });
      first.panel.showTab("info");
      const again = setup({ layout: first.kept() });
      expect([again.panel.layout.peek().right.shown, again.panel.layout.peek().right.open, again.panel.layout.peek().left.tabs]).toEqual(["info", true, ["library"]]);
    });

    it("shows a tab a kept layout doesn't list in the panel holding the Library tab, at its place in the first order, on either side", () => {
      const left = setup({ layout: { left: { tabs: ["library", "tags"], open: true, shown: "tags" }, right: { tabs: ["info", "filter", "randomization"] } } });
      expect([left.panel.layout.peek().left.tabs, left.panel.layout.peek().right.tabs]).toEqual([
        ["library", "queue", "tags", "settings"],
        ["info", "filter", "randomization"]
      ]);
      const right = setup({ layout: { left: { tabs: ["tags"], open: true, shown: "tags" }, right: { tabs: ["info", "library"] } } });
      expect([right.panel.layout.peek().left.tabs, right.panel.layout.peek().right.tabs]).toEqual([
        ["tags"],
        ["info", "filter", "randomization", "settings", "library", "queue"]
      ]);
    });

    it("starts with the first layout, closed, when nothing was kept", () => {
      const { panel, shownFrames } = setup();
      expect([panel.layout.peek(), shownFrames()]).toEqual([firstLayout(), []]);
    });
  });
});
