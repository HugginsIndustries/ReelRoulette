import { describe, expect, it } from "vitest";
import {
  anyOpen,
  buttonSides,
  closePanel,
  firstLayout,
  fitWidths,
  isShortScreen,
  mergedSource,
  moveMerged,
  moveTab,
  moveTabMerged,
  panelModeFor,
  readLayout,
  reorderTab,
  resizeWidths,
  showTab,
  swapSides,
  toggleAll,
  togglePanel,
  toggleTab,
  visibleSides,
  visibleTabs,
  withWidths,
  type PanelLayout,
  type PanelTab
} from "../panel/panelLayout";

/** The first layout with `left` moved to the left side, in that order, the rest staying on the right. */
function twoSided(left: PanelTab[], change: (layout: PanelLayout) => PanelLayout = (layout) => layout): PanelLayout {
  const first = firstLayout();
  const layout: PanelLayout = {
    ...first,
    left: { ...first.left, tabs: left, shown: left[0] ?? null },
    right: { ...first.right, tabs: first.right.tabs.filter((tab) => !left.includes(tab)), shown: first.right.tabs.find((tab) => !left.includes(tab))! }
  };
  return change(layout);
}

/** Each side's tabs, open state, and shown tab, for comparing layouts. */
function sides(layout: PanelLayout) {
  const side = (own: PanelLayout["left"]) => ({ tabs: [...own.tabs], open: own.open, shown: own.shown });
  return { left: side(layout.left), right: side(layout.right), front: layout.front };
}

describe("panel layout", () => {
  describe("mode", () => {
    it("is two panels from 1,200 px, merged from 800 px, and the overlay below 800 px", () => {
      const at = (width: number) => panelModeFor({ width, height: 900, coarsePointer: false });
      expect([at(1920), at(1200), at(1199), at(800), at(799), at(448)]).toEqual(["split", "split", "merged", "merged", "overlay", "overlay"]);
    });

    it("is the overlay on a touch screen under 500 px tall at any width, and not with a mouse", () => {
      expect(panelModeFor({ width: 1400, height: 499, coarsePointer: true })).toBe("overlay");
      expect(panelModeFor({ width: 1400, height: 500, coarsePointer: true })).toBe("split");
      expect(panelModeFor({ width: 1400, height: 499, coarsePointer: false })).toBe("split");
      expect([isShortScreen({ height: 499, coarsePointer: true }), isShortScreen({ height: 499, coarsePointer: false })]).toEqual([true, false]);
    });
  });

  describe("the first layout", () => {
    it("puts every tab on the right in today's order, closed on Library, with nothing on the left", () => {
      expect(sides(firstLayout())).toEqual({
        left: { tabs: [], open: false, shown: null },
        right: { tabs: ["library", "queue", "tags", "info", "filter", "randomization", "settings"], open: false, shown: "library" },
        front: "right"
      });
      expect([firstLayout().left.width, firstLayout().right.width, firstLayout().merged]).toEqual([420, 420, { side: "right", width: 420 }]);
    });
  });

  describe("reading a kept layout", () => {
    it("reads back what it kept", () => {
      const kept = withWidths(showTab(twoSided(["info", "library"]), "info"), "split", { left: 500, right: 380 });
      expect(readLayout(JSON.parse(JSON.stringify(kept)))).toEqual(kept);
    });

    it("adds a tab it doesn't list to the side holding the Library tab, right after the nearest tab before it in the first order there, on either side", () => {
      const read = readLayout({ left: { tabs: ["tags"], open: true, shown: "tags" }, right: { tabs: ["settings", "library"], shown: "library" } });
      expect(read.left.tabs).toEqual(["tags"]);
      expect(read.right.tabs).toEqual(["settings", "library", "queue", "info", "filter", "randomization"]);
      // A layout kept before the Queue tab, its tabs moved around, with the Library tab on the left.
      const kept = readLayout({
        left: { tabs: ["info", "library", "tags"], open: true, shown: "library" },
        right: { tabs: ["settings", "filter", "randomization"], open: true, shown: "settings" }
      });
      expect([kept.left.tabs, kept.right.tabs]).toEqual([["info", "library", "queue", "tags"], ["settings", "filter", "randomization"]]);
      expect(buttonSides(kept, "split")).toEqual(["left", "right"]);
    });

    it("adds a tab it doesn't list first on its side when the side holds no tab before it in the first order", () => {
      const read = readLayout({ left: { tabs: ["tags", "info"], open: true, shown: "tags" }, right: { tabs: ["randomization", "filter", "settings"] } });
      expect([read.left.tabs, read.right.tabs]).toEqual([["tags", "info"], ["library", "queue", "randomization", "filter", "settings"]]);
    });

    it("keeps a tab listed twice where it's listed first, and drops what isn't a tab", () => {
      const read = readLayout({ left: { tabs: ["tags", "tags", "stats", 3] }, right: { tabs: ["tags", "library"] } });
      expect([read.left.tabs, read.right.tabs]).toEqual([["tags"], ["library", "queue", "info", "filter", "randomization", "settings"]]);
    });

    it("takes the first layout's value for each field it can't read, keeping the rest", () => {
      const read = readLayout({ left: "nope", right: { open: true, shown: "settings", width: "wide" }, front: 7 });
      expect(sides(read)).toEqual({ left: { tabs: [], open: false, shown: null }, right: { tabs: firstLayout().right.tabs, open: true, shown: "settings" }, front: "right" });
      expect(read.right.width).toBe(420);
      expect(readLayout({ left: { tabs: ["info"] }, merged: { side: "middle", width: 300 } }).merged).toEqual({ side: "right", width: 360 });
    });

    it("shows a side's first tab when its shown tab isn't on it, closes a side without tabs, and fronts a side with tabs", () => {
      const read = readLayout({ left: { tabs: [], open: true, shown: "info" }, right: { tabs: ["info", "tags"], open: true }, front: "left" });
      expect(sides(read).left).toEqual({ tabs: [], open: false, shown: null });
      expect([read.right.tabs[0], read.right.shown, read.front]).toEqual(["library", "library", "right"]);
      expect(readLayout({ left: { tabs: ["library"] }, right: { tabs: ["tags", "info"], shown: "library" } }).right.shown).toBe("tags");
    });

    it("starts from the first layout when nothing was kept", () => {
      expect(readLayout(undefined)).toEqual(firstLayout());
      expect(readLayout([1, 2])).toEqual(firstLayout());
    });
  });

  describe("showing tabs", () => {
    it("shows a tab in the panel that holds it, opening it, and leaves the other panel as it is", () => {
      const layout = showTab(twoSided(["library", "info"]), "tags");
      expect(sides(layout)).toEqual({ left: { tabs: ["library", "info"], open: false, shown: "library" }, right: { tabs: ["queue", "tags", "filter", "randomization", "settings"], open: true, shown: "tags" }, front: "right" });
      const both = showTab(layout, "info");
      expect([both.left.open, both.left.shown, both.right.open, both.right.shown, both.front]).toEqual([true, "info", true, "tags", "left"]);
    });

    it("shows one tab for each open panel when split, and the front side's when merged", () => {
      const layout = showTab(showTab(twoSided(["library"]), "settings"), "library");
      expect(visibleTabs(layout, "split")).toEqual(["library", "settings"]);
      expect(visibleTabs(layout, "merged")).toEqual(["library"]);
      expect(visibleTabs(showTab(layout, "settings"), "overlay")).toEqual(["settings"]);
    });

    it("shows the other side's tab when merged while the front side is closed", () => {
      const layout = closePanel(showTab(showTab(twoSided(["library"]), "library"), "tags"), "right", "split");
      expect([layout.front, mergedSource(layout), visibleSides(layout, "merged")]).toEqual(["right", "left", ["left"]]);
    });

    it("shows nothing while every panel is closed", () => {
      expect([visibleTabs(firstLayout(), "split"), visibleTabs(firstLayout(), "merged")]).toEqual([[], []]);
    });
  });

  describe("opening and closing", () => {
    it("toggles one panel by its button when split, leaving the other", () => {
      const both = toggleAll(twoSided(["library"]));
      const rightClosed = togglePanel(both, "right", "split");
      expect([rightClosed.left.open, rightClosed.right.open]).toEqual([true, false]);
      const reopened = togglePanel(rightClosed, "right", "split");
      expect([reopened.right.open, reopened.right.shown, reopened.front]).toEqual([true, "queue", "right"]);
    });

    it("closes every side with the merged panel's button or Close, and opens only the front side", () => {
      const both = showTab(toggleAll(twoSided(["library"])), "library");
      const closed = togglePanel(both, "right", "merged");
      expect([closed.left.open, closed.right.open]).toEqual([false, false]);
      expect(closePanel(both, "left", "overlay")).toEqual(closed);
      const opened = togglePanel(closed, "right", "merged");
      expect([opened.left.open, opened.right.open]).toEqual([true, false]);
    });

    it("closes only its own panel by its Close when split", () => {
      const closed = closePanel(toggleAll(twoSided(["library"])), "left", "split");
      expect([closed.left.open, closed.right.open]).toEqual([false, true]);
    });

    it("P closes every open panel, and with none open opens every panel that has tabs", () => {
      const opened = toggleAll(twoSided(["library"]));
      expect([opened.left.open, opened.right.open]).toEqual([true, true]);
      const oneOpen = togglePanel(opened, "left", "split");
      expect([toggleAll(oneOpen).left.open, toggleAll(oneOpen).right.open]).toEqual([false, false]);
      expect([toggleAll(firstLayout()).left.open, toggleAll(firstLayout()).right.open]).toEqual([false, true]);
    });

    it("a tab's shortcut shows its tab, or closes its panel while it shows", () => {
      const layout = toggleTab(twoSided(["library"], (each) => showTab(toggleAll(each), "settings")), "tags", "split");
      expect([layout.right.open, layout.right.shown, layout.left.open]).toEqual([true, "tags", true]);
      const closed = toggleTab(layout, "tags", "split");
      expect([closed.right.open, closed.left.open]).toEqual([false, true]);
      expect(anyOpen(toggleTab(showTab(layout, "tags"), "tags", "merged"))).toBe(false);
    });

    it("gives a button to each side with tabs when split, and one on the merged panel's side when merged", () => {
      expect(buttonSides(firstLayout(), "split")).toEqual(["right"]);
      expect(buttonSides(twoSided(["library"]), "split")).toEqual(["left", "right"]);
      expect(buttonSides(moveMerged(twoSided(["library"]), "left"), "overlay")).toEqual(["left"]);
    });
  });

  describe("rearranging", () => {
    it("reorders a side's tabs", () => {
      expect(reorderTab(firstLayout(), "right", 0, 2).right.tabs).toEqual(["queue", "tags", "library", "info", "filter", "randomization", "settings"]);
      expect(reorderTab(firstLayout(), "right", 6, 0).right.tabs).toEqual(["settings", "library", "queue", "tags", "info", "filter", "randomization"]);
    });

    it("moves a tab to the other side, where it shows in its open panel, and the side it left shows its neighbour", () => {
      const layout = moveTab(showTab(firstLayout(), "info"), "info", 0);
      expect(sides(layout)).toEqual({ left: { tabs: ["info"], open: true, shown: "info" }, right: { tabs: ["library", "queue", "tags", "filter", "randomization", "settings"], open: true, shown: "filter" }, front: "left" });
      expect(moveTab(layout, "settings", 1).left.tabs).toEqual(["info", "settings"]);
    });

    it("hides a panel left without tabs", () => {
      const layout = moveTab(twoSided(["library"], toggleAll), "library", 3);
      expect(sides(layout).left).toEqual({ tabs: [], open: false, shown: null });
      expect([layout.right.tabs[3], layout.right.shown, layout.front]).toEqual(["library", "library", "right"]);
      expect(visibleSides(layout, "split")).toEqual(["right"]);
    });

    it("swaps the panels' sides, each keeping its tabs, state, and width", () => {
      const layout = withWidths(twoSided(["library"], (each) => showTab(each, "library")), "split", { left: 500 });
      const swapped = swapSides(layout);
      expect([swapped.right.tabs, swapped.right.open, swapped.right.width, swapped.left.tabs.length, swapped.front]).toEqual([["library"], true, 500, 6, "right"]);
      expect(swapSides(swapped)).toEqual(layout);
    });

    it("merged, moves a tab across the divider leaving the merged panel where it is, at its width", () => {
      // Splitting the one group leaves the panel on its side.
      const split = moveTabMerged(showTab(firstLayout(), "tags"), "library", 0);
      expect([split.swapped, split.layout.left.tabs, split.layout.merged]).toEqual([false, ["library"], { side: "right", width: 420 }]);
      // Emptying the group on the panel's side puts the other group there, at the panel's width.
      const both = { ...twoSided(["library"]), merged: { side: "left" as const, width: 500 } };
      const emptied = moveTabMerged(both, "library", 0);
      expect([emptied.swapped, emptied.layout.left.tabs.length, emptied.layout.right.tabs, emptied.layout.merged, emptied.layout.left.width]).toEqual([true, 7, [], { side: "left", width: 500 }, 500]);
      // Emptying the other group leaves the sides, the group with every tab keeping the panel's width.
      const right = { ...twoSided(["library"]), merged: { side: "right" as const, width: 500 } };
      const filled = moveTabMerged(right, "library", 0);
      expect([filled.swapped, filled.layout.right.tabs.length, filled.layout.merged, filled.layout.right.width]).toEqual([false, 7, { side: "right", width: 500 }, 500]);
    });

    it("moves the merged panel without changing the two panels", () => {
      const layout = moveMerged(twoSided(["library"]), "left");
      expect([layout.merged.side, sides(layout)]).toEqual(["left", sides(twoSided(["library"]))]);
    });
  });

  describe("widths", () => {
    it("keeps the remembered widths that fit, and one panel otherwise takes the room", () => {
      expect(fitWidths([420, 500], 1000)).toEqual([420, 500]);
      expect(fitWidths([600], 500)).toEqual([500]);
      expect(fitWidths([600], 300)).toEqual([360]);
      // A share that comes out whole isn't rounded down below it.
      expect(fitWidths([700], 588)).toEqual([588]);
    });

    it("shrinks two panels that don't fit by the same share of their width above 360 px, rounded down to fit", () => {
      // 60 and 180 px above the narrowest, 120 px of the 240 to spare: each keeps half.
      expect(fitWidths([420, 540], 840)).toEqual([390, 450]);
      const fitted = fitWidths([421, 517], 801);
      expect(fitted[0]! + fitted[1]!).toBeLessThanOrEqual(801);
      expect(fitWidths([500, 500], 700)).toEqual([360, 360]);
    });

    it("widens a panel by its handle until the room is full, then shrinks the other, down to 360 px", () => {
      expect(resizeWidths([420, 420], 480, 1000)).toEqual([480, 420]);
      expect(resizeWidths([420, 420], 620, 1000)).toEqual([620, 380]);
      expect(resizeWidths([420, 420], 900, 1000)).toEqual([640, 360]);
      expect(resizeWidths([420, 420], 200, 1000)).toEqual([360, 420]);
      expect(resizeWidths([420], 900, 600)).toEqual([600]);
    });

    it("gives the other panel back its starting width as the drag narrows again", () => {
      expect(resizeWidths([420, 500], 500, 1000)).toEqual([500, 500]);
    });

    it("gives NaN nowhere: panels already at their narrowest stay there in too little room", () => {
      expect(fitWidths([360], 356)).toEqual([360]);
      expect(fitWidths([360, 360], 700)).toEqual([360, 360]);
    });

    it("makes the one side's panel the merged panel while it holds every tab, on its side and at its width, as it changes", () => {
      const right = withWidths(firstLayout(), "split", { right: 500 });
      expect(right.merged).toEqual({ side: "right", width: 500 });
      const left = swapSides(right);
      expect([left.merged, buttonSides(left, "merged")]).toEqual([{ side: "left", width: 500 }, ["left"]]);
      const resized = withWidths(showTab(left, "library"), "merged", { left: 460 });
      expect([resized.left.width, resized.merged.width]).toEqual([460, 460]);
      // A tab moved to the empty side leaves the merged panel where it was, now its own.
      expect(moveTab(left, "library", 0).merged).toEqual({ side: "left", width: 500 });
    });

    it("remembers each side's width when split, and the merged panel's own when merged", () => {
      const layout = showTab(twoSided(["library"]), "library");
      const split = withWidths(layout, "split", { left: 480, right: 400 });
      expect([split.left.width, split.right.width, split.merged.width]).toEqual([480, 400, 420]);
      const merged = withWidths(layout, "merged", { left: 520 });
      expect([merged.left.width, merged.right.width, merged.merged.width]).toEqual([420, 420, 520]);
    });
  });
});
