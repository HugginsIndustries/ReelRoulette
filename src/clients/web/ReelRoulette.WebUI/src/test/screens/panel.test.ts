// @vitest-environment happy-dom
import { fireEvent, screen, waitFor, within } from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { statusLogLine } from "../../logging/relayLogLines";
import { firstLayout, PANEL_TABS, showTab, toggleAll, type PanelLayout, type PanelTab } from "../../panel/panelLayout";
import { REFRESH_GATHER_MS } from "../../state/coalescedRefresh";
import {
  click,
  closeNotices,
  FakeServer,
  IPHONE_USER_AGENT,
  json,
  keepPanelLayout,
  keepSetting,
  keptPanelLayout,
  type MountedPage,
  mountPage,
  mountWithServices,
  nextFrame,
  openNotices,
  panelCloseButton,
  panelElement,
  panelHandle,
  randomAnswer,
  resetPage,
  sessionAnswer,
  settle,
  setViewport,
  stubCoarsePointer,
  stubElementProperty,
  stubFullscreenApi,
  stubLayoutSize,
  stubReducedMotion,
  useStylesheet,
  VERSION_ANSWER
} from "./pageHarness";

const VIDEO_ITEM = {
  id: "C:\\media\\clip 1.mp4",
  itemId: "item-1",
  fileName: "clip 1.mp4",
  mediaType: "video",
  durationSeconds: 60,
  isFavorite: false,
  isBlacklisted: false
};

const LIBRARY_ITEM = {
  id: "item-1",
  sourceId: "source-1",
  fileName: "clip 1.mp4",
  fullPath: "C:\\media\\clip 1.mp4",
  relativePath: "clip 1.mp4",
  mediaType: 0,
  durationSeconds: 60,
  playCount: 0,
  isFavorite: false,
  isBlacklisted: false,
  tagIds: [] as string[],
  hasThumbnail: false,
  thumbnailWidth: 1920,
  thumbnailHeight: 1080
};

const TAG_MODEL = {
  categories: [{ id: "cat-people", name: "People", sortOrder: 0 }],
  tags: [{ id: "t-alice", name: "Alice", categoryId: "cat-people" }],
  // The playing item holds none of the tags.
  tagCounts: [],
  itemCount: 1
};

/** A server with one library item, which random picks and tile plays return, the filter's data, and the tags. */
function panelServer(): FakeServer {
  const server = new FakeServer();
  server.on("POST", "/api/library/query", () => json({ items: [LIBRARY_ITEM], totalCount: 1, searchBaselineCount: 1 }));
  server.on("POST", "/api/random", () => randomAnswer(VIDEO_ITEM));
  server.onSession("item-1", () => sessionAnswer(VIDEO_ITEM));
  server.on("GET", "/api/sources", () => json([]));
  server.on("POST", "/api/tag-editor/model", () => json(TAG_MODEL));
  server.on("POST", "/api/tag-editor/apply-item-tags", () => json({ count: 1 }));
  return server;
}

/** Mounts the page and waits for its version check, whichever way it answers. */
async function mount(server = panelServer()): Promise<MountedPage> {
  const page = mountPage({ server });
  await waitFor(() => expect(server.requests("GET", "/api/version").length).toBeGreaterThan(0));
  await settle();
  return page;
}


/**
 * Sends a tag catalog change and a source enabled or disabled, which the Filter and Tags tabs load again for, and waits
 * long enough for a load to have gone, had it gone. A resync, which the library reloads for too, is left to the tabs'
 * own tests.
 */
async function emitTabEvents(page: MountedPage): Promise<void> {
  page.stream().emit("tagCatalogChanged", 40, { reason: "deleteTag", categories: [], tags: [], merges: [] });
  page.stream().emit("sourceStateChanged", 41, { sourceId: "source-1", isEnabled: false });
  await new Promise((resolve) => setTimeout(resolve, REFRESH_GATHER_MS + 50));
  await settle();
}

function panelButton(): HTMLButtonElement {
  return document.getElementById("right-panel-btn") as HTMLButtonElement;
}

function panel(): HTMLElement {
  return panelElement();
}

function stage(): HTMLElement {
  return document.getElementById("fullscreen-stage")!;
}

function handle(): HTMLElement {
  return panelHandle();
}

function isOpen(): boolean {
  return !panel().hidden;
}

/** The panel's tab row, apart from the Filter and Tags tabs' own section tabs. */
function tabRow(): HTMLElement {
  return panel().querySelector(".panel-tablist") as HTMLElement;
}

function tab(name: "Library" | "Filter" | "Tags" | "Randomization" | "Settings"): HTMLButtonElement {
  // A tab's name says so while it holds unsaved changes.
  return within(tabRow()).getByRole("tab", { name: new RegExp(`^${name}(, unsaved changes)?$`), hidden: true }) as HTMLButtonElement;
}

/** The tab pages showing, by the tab that labels them. */
function shownPages(): string[] {
  return Array.from(panel().querySelectorAll<HTMLElement>("[role=tabpanel]"))
    .filter((page) => !page.hidden)
    .map((page) => document.getElementById(page.getAttribute("aria-labelledby")!)!.getAttribute("aria-label")!.replace(", unsaved changes", ""));
}

function selectedTab(): string | null {
  return within(tabRow()).queryAllByRole("tab", { hidden: true }).find((button) => button.getAttribute("aria-selected") === "true")?.getAttribute("aria-label") ?? null;
}

function icon(button: HTMLElement): string {
  return button.querySelector(".material-symbol-icon")!.textContent ?? "";
}

/** Whether the stylesheet places the open panel over the page as the overlay. */
function coversPage(): boolean {
  return getComputedStyle(panel()).position === "fixed";
}

/** Whether the page has relayed `text`, a message or a state with no message, whatever was playing. */
function relayed(server: FakeServer, text: string): boolean {
  return server.logLines().some((line) => line.startsWith(`status=${text} hasCurrent=`));
}

function topDialog(): HTMLDialogElement | null {
  return Array.from(document.querySelectorAll<HTMLDialogElement>("dialog.app-dialog")).at(-1) ?? null;
}

function videoSrc(): string {
  return (document.getElementById("video") as HTMLVideoElement).src;
}

function applyButton(): HTMLButtonElement {
  return document.getElementById("filter-apply-btn") as HTMLButtonElement;
}

/** Whether the Filter tab's Apply shows changes to apply: orange, with its unsaved-changes dot, and enabled. */
function applyShowsChanges(): boolean {
  const changes = applyButton().classList.contains("has-pending");
  expect(applyButton().querySelector<HTMLElement>(".unsaved-dot")!.hidden).toBe(!changes);
  expect(applyButton().disabled).toBe(!changes);
  return changes;
}

function neverPlayed(): HTMLInputElement {
  return within(panel()).getByLabelText("Only never played") as HTMLInputElement;
}

beforeEach(() => {
  resetPage();
});

describe("main page", () => {
  it("shows the header with the logo and the item's name, and the player", async () => {
    await mount();
    await click(screen.getByText("Tap to play, or open the panel to choose a preset or filter."));
    await waitFor(() => expect(videoSrc()).toContain("/api/media/item-1"));

    const header = document.querySelector("header.top-bar") as HTMLElement;
    expect(within(header).getAllByAltText("ReelRoulette")).toHaveLength(3);
    expect(document.getElementById("now-playing-name")!.textContent).toBe("clip 1");
    expect(document.getElementById("media-container")).not.toBeNull();
  });

  it("says how to start before anything plays, and a tap starts a random pick", async () => {
    const page = await mount();
    const empty = screen.getByText("Tap to play, or open the panel to choose a preset or filter.");

    await click(empty);

    expect(page.server.requests("POST", "/api/random")).toHaveLength(1);
    await waitFor(() => expect(videoSrc()).toContain("/api/media/item-1"));
  });
});

describe("panel button", () => {
  it("is the player's one panel button, with Favorite and Blacklist", async () => {
    await mount();
    const controls = document.getElementById("overlay-controls")!;

    expect(within(controls).getByRole("button", { name: "Open panel" })).toBe(panelButton());
    expect(within(controls).getByRole("button", { name: "Favorite" })).not.toBeNull();
    expect(within(controls).getByRole("button", { name: "Blacklist" })).not.toBeNull();
  });

  it("opens the panel on Library the first time, then on its last tab, and closes an open panel", async () => {
    await mount();
    expect(isOpen()).toBe(false);

    await click(panelButton());
    expect(isOpen()).toBe(true);
    expect(selectedTab()).toBe("Library");
    expect(shownPages()).toEqual(["Library"]);

    await click(tab("Filter"));
    expect(shownPages()).toEqual(["Filter"]);
    await click(panelButton());
    expect(isOpen()).toBe(false);
    expect(shownPages()).toEqual([]);

    await click(panelButton());
    expect(selectedTab()).toBe("Filter");
    expect(shownPages()).toEqual(["Filter"]);
  });

  it("shows the panel's side and whether it is open, and is orange while it is open", async () => {
    await mount();
    expect(icon(panelButton())).toBe("right_panel_open");
    expect(panelButton().classList.contains("active")).toBe(false);

    await click(panelButton());

    expect(icon(panelButton())).toBe("right_panel_close");
    expect(panelButton().getAttribute("aria-label")).toBe("Close panel");
    expect(panelButton().title).toBe("Close panel");
    expect(panelButton().classList.contains("active")).toBe(true);
  });
});

describe("tabs", () => {
  it("are Library, Queue, Tags, Info, Filter, Randomization, and Settings, each with a tooltip and an accessible name", async () => {
    await mount();
    const tabs = within(tabRow()).getAllByRole("tab", { hidden: true });
    const names = new Set(["Library", "Queue", "Tags", "Info", "Filter", "Randomization", "Settings"]);

    expect(new Set(tabs.map((button) => button.getAttribute("aria-label")))).toEqual(names);
    expect(new Set(tabs.map((button) => button.title))).toEqual(names);
    expect(tabRow().getAttribute("role")).toBe("tablist");
  });

  it("show one tab page at a time in the one panel", async () => {
    await mount();
    await click(panelButton());

    for (const name of ["Settings", "Randomization", "Tags", "Filter", "Library"] as const) {
      await click(tab(name));
      expect(shownPages()).toEqual([name]);
      expect(selectedTab()).toBe(name);
    }
    expect(document.querySelectorAll("aside.panel:not([hidden])")).toHaveLength(1);
  });

  it("close the panel with the Close at the end of the row", async () => {
    await mount();
    await click(panelButton());

    await click(within(panel()).getByRole("button", { name: "Close panel" }));

    expect(isOpen()).toBe(false);
  });

  it("leaves focus on the page however it closes, by its button or its Close, so keys don't go to a text field it hides", async () => {
    await mount();
    const closes: [string, () => Promise<void>][] = [
      ["panel button", () => click(panelButton())],
      ["Close", () => click(within(panel()).getByRole("button", { name: "Close panel" }))]
    ];
    for (const [name, close] of closes) {
      await click(panelButton());
      // A tap on a button, as on an iPad, leaves focus where it was.
      within(panel()).getByRole("searchbox", { name: "Search library", hidden: true }).focus();
      await close();
      expect([isOpen(), document.activeElement], name).toEqual([false, document.body]);
    }
  });
});

describe("breakpoints", () => {
  beforeEach(() => {
    useStylesheet();
  });

  it("opens beside the player from 800 px, and as the overlay below", async () => {
    setViewport({ width: 800, height: 700 });
    await mount();
    await click(panelButton());
    expect(stage().dataset.panelMode).toBe("merged");
    expect(coversPage()).toBe(false);

    setViewport({ width: 799, height: 700 });
    expect(stage().dataset.panelMode).toBe("overlay");
    expect(coversPage()).toBe(true);
    expect(getComputedStyle(handle()).display).toBe("none");
  });

  it("opens as the overlay on a touch screen below 500 px of height, and beside the player from 500 px", async () => {
    stubCoarsePointer();
    setViewport({ width: 900, height: 499 });
    await mount();
    await click(panelButton());
    expect(coversPage()).toBe(true);

    setViewport({ width: 900, height: 500 });
    expect(coversPage()).toBe(false);
  });

  it("stays beside the player on a short window with a mouse", async () => {
    setViewport({ width: 900, height: 400 });
    await mount();
    await click(panelButton());
    expect(coversPage()).toBe(false);
  });

  it("go by the window and the pointer, not the user agent", async () => {
    resetPage(IPHONE_USER_AGENT);
    useStylesheet();
    setViewport({ width: 1200, height: 800 });
    await mount();
    await click(panelButton());
    expect(coversPage()).toBe(false);

    resetPage();
    useStylesheet();
    setViewport({ width: 600, height: 800 });
    await mount();
    await click(panelButton());
    expect(coversPage()).toBe(true);
  });

  it("move an open panel between beside the player and the overlay without losing its tab or its changes", async () => {
    setViewport({ width: 1200, height: 800 });
    await mount();
    await click(panelButton());
    await click(tab("Filter"));
    await click(neverPlayed());
    expect(applyShowsChanges()).toBe(true);

    setViewport({ width: 600, height: 800 });
    await settle();
    expect(coversPage()).toBe(true);
    setViewport({ width: 1200, height: 800 });
    await settle();

    expect(coversPage()).toBe(false);
    expect(shownPages()).toEqual(["Filter"]);
    expect(neverPlayed().checked).toBe(true);
    expect(applyShowsChanges()).toBe(true);
  });
});

/**
 * Mounts the page on a 1200 px stage, so the panel can be 360 to 788 px wide: the stage less the 12 px handle and the
 * 400 px player.
 */
async function mountWideStage(): Promise<MountedPage> {
  stubLayoutSize(1200, 700);
  const page = await mount();
  const stageBox = new DOMRect(0, 0, 1200, 700);
  Object.defineProperty(stage(), "getBoundingClientRect", { configurable: true, value: () => stageBox });
  return page;
}

/** The panel's width as the stage lays it out, in px. */
function shownWidth(): number {
  return parseFloat(panel().style.getPropertyValue("--panel-width"));
}

/** Presses the handle at `fromX` and drags it to `toX`, without letting go. */
async function drag(fromX: number, toX: number): Promise<void> {
  fireEvent.pointerDown(handle(), { pointerId: 1, button: 0, clientX: fromX, clientY: 300 });
  fireEvent.pointerMove(document, { pointerId: 1, clientX: toX, clientY: 300 });
  await settle();
}

async function release(): Promise<void> {
  fireEvent.pointerUp(document, { pointerId: 1, button: 0 });
  await settle();
}

describe("width", () => {
  it("starts at 420 px and follows a drag of the handle within 360 px and the width that leaves the player 400 px", async () => {
    await mountWideStage();
    await click(panelButton());
    expect(shownWidth()).toBe(420);

    await drag(780, 700);
    expect(shownWidth()).toBe(500);
    expect(keptPanelLayout()?.right.width).toBe(420);
    await drag(700, 100);
    expect(shownWidth()).toBe(788);
    await drag(100, 1100);
    expect(shownWidth()).toBe(360);
    await release();

    expect(keptPanelLayout()?.right.width).toBe(360);
  });

  it("shows its width and the range the handle allows below its tab row with Show layout measurements, and as the overlay its width alone", async () => {
    keepSetting("developer.layoutMeasurements", true);
    await mountWideStage();
    // Beside the player the panel takes the width the stage gives it, on the right; as the overlay it covers the
    // window.
    stubElementProperty(panel(), "getBoundingClientRect", () =>
      stage().dataset.panelMode === "overlay" ? new DOMRect(0, 0, window.innerWidth, window.innerHeight) : new DOMRect(1200 - shownWidth(), 0, shownWidth(), 700)
    );
    stubElementProperty(panel().querySelector(".panel-tabs")!, "getBoundingClientRect", () => new DOMRect(panel().getBoundingClientRect().left, 0, shownWidth(), 44));
    const figure = () => {
      const element = document.getElementById("layout-panel-width-right");
      return element && [element.textContent, element.style.top];
    };
    await nextFrame();
    expect(figure()).toBeNull();

    await click(panelButton());
    await nextFrame();
    expect(figure()).toEqual(["420 px (360–788)", "46px"]);
    await drag(780, 700);
    await nextFrame();
    expect(figure()).toEqual(["500 px (360–788)", "46px"]);
    await release();

    setViewport({ width: 700, height: 700 });
    await nextFrame();
    expect(figure()).toEqual(["700 px", "46px"]);
  });

  it("keeps a wider remembered width after a click on the handle that doesn't drag", async () => {
    keepPanelLayout({ ...firstLayout(), right: { ...firstLayout().right, width: 700 } });
    stubLayoutSize(1000, 700);
    await mount();
    await click(panelButton());
    expect(shownWidth()).toBe(588);

    fireEvent.pointerDown(handle(), { pointerId: 1, button: 0, clientX: 400, clientY: 300 });
    await release();
    expect(keptPanelLayout()?.right.width).toBe(700);
  });
});

describe("two panels", () => {
  /** The first layout with `left` moved to the left side, in that order, the rest staying on the right, changed as `change` says. */
  function twoSided(left: PanelTab[], change: (layout: PanelLayout) => PanelLayout = (layout) => layout): PanelLayout {
    const right = PANEL_TABS.filter((tab) => !left.includes(tab));
    const first = firstLayout();
    return change({ ...first, left: { ...first.left, tabs: left, shown: left[0]! }, right: { ...first.right, tabs: right, shown: right[0]! } });
  }

  /** The panels that show, each by its side and the tab page it shows. */
  function shownPanels(): string[][] {
    return Array.from(document.querySelectorAll<HTMLElement>("aside.panel"))
      .filter((frame) => !frame.hidden)
      .map((frame) => {
        const page = Array.from(frame.querySelectorAll<HTMLElement>(".panel-page")).find((each) => !each.hidden);
        return [frame.dataset.side ?? "", page?.id.replace("panel-page-", "") ?? ""];
      })
      .sort();
  }

  /** A shown panel's tab row, each tab by its name, and the merged row's divider as "|". */
  function rowOf(frame: HTMLElement): string[] {
    return Array.from(frame.querySelector(".panel-tablist")!.children as HTMLCollectionOf<HTMLElement>)
      .filter((item) => !item.hidden)
      .map((item) => (item.classList.contains("panel-tab-divider") ? "|" : item.getAttribute("aria-label")!));
  }

  function shownFrame(side: "left" | "right"): HTMLElement {
    return Array.from(document.querySelectorAll<HTMLElement>("aside.panel")).find((frame) => !frame.hidden && frame.dataset.side === side)!;
  }

  function sideButton(side: "left" | "right"): HTMLButtonElement {
    return document.getElementById(`${side}-panel-btn`) as HTMLButtonElement;
  }

  function widthOf(side: "left" | "right"): number {
    return parseFloat(shownFrame(side).style.getPropertyValue("--panel-width"));
  }

  beforeEach(() => {
    setViewport({ width: 1400, height: 900 });
  });

  it("show from 1,200 px, one on each side of the player, merge below into one listing the left side's tabs, a divider, and the right side's, and come back as they were", async () => {
    keepPanelLayout(twoSided(["library", "info"], (layout) => showTab(showTab(layout, "tags"), "library")));
    await mount();
    expect([stage().dataset.panelMode, shownPanels()]).toEqual(["split", [["left", "library"], ["right", "tags"]]]);
    expect([rowOf(shownFrame("left")), rowOf(shownFrame("right"))]).toEqual([["Library", "Info"], ["Queue", "Tags", "Filter", "Randomization", "Settings"]]);

    setViewport({ width: 1199, height: 900 });
    await settle();
    // The merged panel shows the tab shown last, on its own side, the right.
    expect([stage().dataset.panelMode, shownPanels()]).toEqual(["merged", [["right", "library"]]]);
    expect(rowOf(shownFrame("right"))).toEqual(["Library", "Info", "|", "Queue", "Tags", "Filter", "Randomization", "Settings"]);

    setViewport({ width: 1400, height: 900 });
    await settle();
    expect(shownPanels()).toEqual([["left", "library"], ["right", "tags"]]);
  });

  it("list no divider in the merged row while one side holds every tab", async () => {
    setViewport({ width: 1000, height: 900 });
    await mount();
    await click(panelButton());
    expect(rowOf(shownFrame("right"))).toEqual(["Library", "Queue", "Tags", "Info", "Filter", "Randomization", "Settings"]);
  });

  it("keep each tab's page element through merging, splitting, and swapping sides, so no page renders again", async () => {
    keepPanelLayout(twoSided(["library", "info"], (layout) => showTab(showTab(layout, "tags"), "library")));
    const services = await mountWithServices(panelServer(), { connect: true });
    const pages = () => PANEL_TABS.map((name) => document.getElementById(`panel-page-${name}`));
    const before = pages();

    setViewport({ width: 1000, height: 900 });
    await settle();
    setViewport({ width: 1400, height: 900 });
    await settle();
    services.panel.movePanel();
    await settle();

    expect(pages()).toEqual(before);
    expect(pages().every((page, index) => page === before[index])).toBe(true);
    expect(shownPanels()).toEqual([["left", "tags"], ["right", "library"]]);
  });

  it("have one button, named for no side, while every tab sits on one side", async () => {
    await mount();
    expect([sideButton("left").hidden, sideButton("right").hidden, sideButton("right").getAttribute("aria-label")]).toEqual([true, false, "Open panel"]);
  });

  it("each button opens and closes only its own panel, with its side's icon, and names its side while two show", async () => {
    keepPanelLayout(twoSided(["info"]));
    await mount();
    expect([sideButton("left").hidden, sideButton("right").hidden]).toEqual([false, false]);
    expect([sideButton("left").getAttribute("aria-label"), icon(sideButton("left")), icon(sideButton("right"))]).toEqual(["Open left panel", "left_panel_open", "right_panel_open"]);

    await click(sideButton("left"));
    expect(shownPanels()).toEqual([["left", "info"]]);
    expect([sideButton("left").getAttribute("aria-label"), icon(sideButton("left")), sideButton("left").classList.contains("active")]).toEqual(["Close left panel", "left_panel_close", true]);
    await click(sideButton("right"));
    await click(sideButton("left"));
    expect(shownPanels()).toEqual([["right", "library"]]);
  });

  it("each button's dot covers only its own panel's tabs, and the merged panel's one button covers every tab", async () => {
    keepPanelLayout(twoSided(["info"]));
    await mount(panelServer());
    await click(document.getElementById("panel-tab-filter")!);
    await click(neverPlayed());
    const dot = (side: "left" | "right") => !sideButton(side).querySelector<HTMLElement>(".unsaved-dot")!.hidden;
    expect([dot("left"), dot("right"), sideButton("right").getAttribute("aria-label")]).toEqual([false, true, "Close right panel, unsaved changes"]);

    setViewport({ width: 1000, height: 900 });
    await settle();
    expect([sideButton("left").hidden, dot("right"), sideButton("right").getAttribute("aria-label")]).toEqual([true, true, "Close panel, unsaved changes"]);
  });

  it("show a tab from a link in the panel that holds it, opening it, and leave the other panel as it is", async () => {
    keepPanelLayout(twoSided(["randomization"]));
    await mount();
    await click(document.getElementById("panel-tab-library")!);
    await waitFor(() => expect(document.getElementById("library-random-line")).not.toBeNull());
    await click(document.getElementById("library-random-line")!);
    expect(shownPanels()).toEqual([["left", "randomization"], ["right", "library"]]);
  });

  it("resize by their handles, a handle shrinking the other panel once the player is at 400 px, and both widths are remembered as the drag ends", async () => {
    keepPanelLayout(twoSided(["library"], (layout) => showTab(showTab(layout, "tags"), "library")));
    await mount();
    Object.defineProperty(stage(), "getBoundingClientRect", { configurable: true, value: () => new DOMRect(0, 0, 1400, 700) });
    expect([widthOf("left"), widthOf("right")]).toEqual([420, 420]);

    // 1,400 px less the two 12 px handles and the 400 px player leave 976 px for the two panels.
    const leftHandle = panelHandle(shownFrame("left"));
    fireEvent.pointerDown(leftHandle, { pointerId: 1, button: 0, clientX: 420, clientY: 300 });
    fireEvent.pointerMove(document, { pointerId: 1, clientX: 500, clientY: 300 });
    await settle();
    expect([widthOf("left"), widthOf("right")]).toEqual([500, 420]);
    fireEvent.pointerMove(document, { pointerId: 1, clientX: 600, clientY: 300 });
    await settle();
    expect([widthOf("left"), widthOf("right")]).toEqual([600, 376]);
    fireEvent.pointerMove(document, { pointerId: 1, clientX: 900, clientY: 300 });
    await settle();
    expect([widthOf("left"), widthOf("right")]).toEqual([616, 360]);
    expect([keptPanelLayout()?.left.width, keptPanelLayout()?.right.width]).toEqual([420, 420]);
    await release();
    expect([keptPanelLayout()?.left.width, keptPanelLayout()?.right.width]).toEqual([616, 360]);

    // The right handle measures from the stage's right edge.
    const rightHandle = panelHandle(shownFrame("right"));
    fireEvent.pointerDown(rightHandle, { pointerId: 1, button: 0, clientX: 1040, clientY: 300 });
    fireEvent.pointerMove(document, { pointerId: 1, clientX: 1000, clientY: 300 });
    await settle();
    expect([widthOf("left"), widthOf("right")]).toEqual([576, 400]);
    await release();
  });

  it("shrink together as the window narrows, by the same share of their width above 360 px, and come back as it widens", async () => {
    const wide = twoSided(["library"], (layout) => showTab(showTab(layout, "tags"), "library"));
    keepPanelLayout({ ...wide, left: { ...wide.left, width: 600 }, right: { ...wide.right, width: 376 } });
    await mount();
    expect([widthOf("left"), widthOf("right")]).toEqual([600, 376]);

    // 876 px: 156 px above the narrowest to share among the 240 and 16 px above it.
    setViewport({ width: 1300, height: 900 });
    await settle();
    expect([widthOf("left"), widthOf("right")]).toEqual([506, 369]);
    expect([keptPanelLayout()?.left.width, keptPanelLayout()?.right.width]).toEqual([600, 376]);

    setViewport({ width: 1400, height: 900 });
    await settle();
    expect([widthOf("left"), widthOf("right")]).toEqual([600, 376]);
  });

  it("show each panel's width and the range its handle allows with Show layout measurements", async () => {
    keepSetting("developer.layoutMeasurements", true);
    keepPanelLayout(twoSided(["library"], (layout) => showTab(showTab(layout, "tags"), "library")));
    await mount();
    for (const side of ["left", "right"] as const) {
      const frame = shownFrame(side);
      stubElementProperty(frame, "getBoundingClientRect", () => new DOMRect(side === "left" ? 0 : 1400 - widthOf(side), 0, widthOf(side), 700));
      stubElementProperty(frame.querySelector(".panel-tabs")!, "getBoundingClientRect", () => new DOMRect(0, 0, widthOf(side), 44));
    }
    const figure = (side: string) => document.getElementById(`layout-panel-width-${side}`)?.textContent;
    // A wider window measures again: 1,500 px less two 12 px handles, the 400 px player, and the other panel's 360 px.
    setViewport({ width: 1500, height: 900 });
    await nextFrame();
    expect([figure("left"), figure("right")]).toEqual(["420 px (360–716)", "420 px (360–716)"]);
  });
});

describe("dragging", () => {
  /** The first layout with `left` moved to the left side, in that order, the rest staying on the right, changed as `change` says. */
  function twoSided(left: PanelTab[], change: (layout: PanelLayout) => PanelLayout = (layout) => layout): PanelLayout {
    const right = PANEL_TABS.filter((tab) => !left.includes(tab));
    const first = firstLayout();
    return change({ ...first, left: { ...first.left, tabs: left, shown: left[0]! }, right: { ...first.right, tabs: right, shown: right[0]! } });
  }

  /**
   * Lays the stage out 1,400 px wide, as happy-dom doesn't: each panel at its side's edge, as wide as the page sets it,
   * the player between them, from 432 to 968 px, and each panel's tab row 16 px from its top, its 44 px tabs and the
   * merged row's 1 px divider 4 px apart from 8 px in.
   */
  function layOut(): void {
    const original = Element.prototype.getBoundingClientRect;
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      const element = this as HTMLElement;
      if (element.id === "fullscreen-stage") return new DOMRect(0, 0, 1400, 700);
      if (element.classList.contains("player-col")) return new DOMRect(432, 0, 536, 700);
      const aside = element.closest<HTMLElement>("aside.panel");
      if (aside && !aside.hidden) {
        const width = parseFloat(aside.style.getPropertyValue("--panel-width")) || 420;
        const left = aside.dataset.side === "left" ? 0 : 1400 - width;
        if (element === aside) return new DOMRect(left, 0, width, 700);
        if (element.classList.contains("panel-tablist")) return new DOMRect(left + 8, 16, 404, 44);
        const row = element.parentElement;
        if (row?.classList.contains("panel-tablist")) {
          let x = left + 8;
          for (const item of Array.from(row.children as HTMLCollectionOf<HTMLElement>)) {
            const width = item.classList.contains("panel-tab-divider") ? 1 : 44;
            if (item === element) return new DOMRect(x, 16, width, 44);
            if (!item.hidden) x += width + 4;
          }
        }
      }
      return original.call(this);
    });
  }

  function tabButton(name: PanelTab): HTMLElement {
    return document.getElementById(`panel-tab-${name}`)!;
  }

  function centerOf(element: Element): { x: number; y: number } {
    const box = element.getBoundingClientRect();
    return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
  }

  /** Presses `element` and moves the pointer to `to`, past the start distance, without letting go. */
  function press(element: Element, to: { x: number; y: number }, pointerType = "mouse"): void {
    const from = centerOf(element);
    fireEvent.pointerDown(element, { pointerId: 1, pointerType, isPrimary: true, button: 0, clientX: from.x, clientY: from.y });
    fireEvent.pointerMove(document, { pointerId: 1, pointerType, clientX: from.x + 10, clientY: from.y });
    fireEvent.pointerMove(document, { pointerId: 1, pointerType, clientX: to.x, clientY: to.y });
  }

  /** Lets go where the pointer is, with the click a browser sends on the element pressed. */
  async function drop(element: Element, at: { x: number; y: number }, pointerType = "mouse"): Promise<void> {
    fireEvent.pointerUp(document, { pointerId: 1, pointerType, button: 0, clientX: at.x, clientY: at.y });
    fireEvent.click(element);
    await settle();
  }

  async function drag(element: Element, to: { x: number; y: number }, pointerType = "mouse"): Promise<void> {
    press(element, to, pointerType);
    await drop(element, to, pointerType);
  }

  /** The panels that show, each by its side and its tabs in order, the shown one starred. */
  function panels(): string[][] {
    return Array.from(document.querySelectorAll<HTMLElement>("aside.panel"))
      .filter((frame) => !frame.hidden)
      .map((frame) => [
        frame.dataset.side!,
        ...Array.from(frame.querySelectorAll<HTMLElement>(".panel-tablist > *"))
          .filter((item) => !item.hidden)
          .map((item) => (item.classList.contains("panel-tab-divider") ? "|" : `${item.id.replace("panel-tab-", "")}${item.getAttribute("aria-selected") === "true" ? "*" : ""}`))
      ])
      .sort();
  }

  beforeEach(() => {
    setViewport({ width: 1400, height: 900 });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  for (const pointerType of ["mouse", "touch"]) {
    it(`reorders a row by a tab icon dragged along it by ${pointerType}, which doesn't click the tab it drops`, async () => {
      keepPanelLayout(showTab(firstLayout(), "tags"));
      await mount();
      layOut();
      // Info's center, at 1,154 px, passes Filter's midpoint, at 1,202 px.
      await drag(tabButton("info"), { x: 1208, y: 38 }, pointerType);
      expect(panels()).toEqual([["right", "library", "queue", "tags*", "filter", "info", "randomization", "settings"]]);
      expect(keptPanelLayout()?.right.tabs).toEqual(["library", "queue", "tags", "filter", "info", "randomization", "settings"]);
    });

    it(`moves a tab dragged by ${pointerType} onto the other panel's row there, where it shows`, async () => {
      keepPanelLayout(twoSided(["library", "info"], (layout) => showTab(toggleAll(layout), "tags")));
      await mount();
      layOut();
      // Between Library, centered at 30 px, and Info, at 78 px.
      await drag(tabButton("tags"), { x: 60, y: 38 }, pointerType);
      expect(panels()).toEqual([
        ["left", "library", "tags*", "info"],
        ["right", "queue", "filter*", "randomization", "settings"]
      ]);
      // Its page shows in the left panel, the only one it has.
      const pages = document.querySelectorAll<HTMLElement>("#panel-page-tags");
      expect([pages.length, pages[0]!.hidden, pages[0]!.closest<HTMLElement>("aside.panel")!.dataset.side]).toEqual([1, false, "left"]);
    });
  }

  it("follows the pointer with a copy of the icon, along its row while over it and lifted once it leaves, the passed icons sliding aside", async () => {
    keepPanelLayout(showTab(firstLayout(), "tags"));
    await mount();
    layOut();
    press(tabButton("library"), { x: 1120, y: 38 });
    const ghost = () => document.querySelector<HTMLElement>(".panel-tab-ghost");
    expect([ghost()?.classList.contains("is-lifted"), tabButton("library").classList.contains("is-drag-source")]).toEqual([false, true]);
    expect([tabButton("queue").style.transform, tabButton("tags").style.transform, tabButton("info").style.transform]).toEqual(["translateX(-48px)", "translateX(-48px)", ""]);
    expect(tabButton("library").closest(".panel-tablist")!.classList.contains("slides")).toBe(true);
    fireEvent.pointerMove(document, { pointerId: 1, pointerType: "mouse", clientX: 1120, clientY: 300 });
    expect(ghost()?.classList.contains("is-lifted")).toBe(true);
    await drop(tabButton("library"), { x: 1120, y: 300 });
    expect([ghost(), tabButton("library").classList.contains("is-drag-source"), tabButton("tags").style.transform]).toEqual([null, false, ""]);
    expect(panels()).toEqual([["right", "library", "queue", "tags*", "info", "filter", "randomization", "settings"]]);
  });

  it("slides nothing with reduced motion", async () => {
    stubReducedMotion();
    keepPanelLayout(showTab(firstLayout(), "tags"));
    await mount();
    layOut();
    press(tabButton("library"), { x: 1120, y: 38 });
    expect(tabButton("library").closest(".panel-tablist")!.classList.contains("slides")).toBe(false);
    await drop(tabButton("library"), { x: 1120, y: 38 });
  });

  it("puts a tab back for a cancelled pointer, as a system gesture cancels one", async () => {
    keepPanelLayout(showTab(firstLayout(), "tags"));
    await mount();
    layOut();
    press(tabButton("library"), { x: 1160, y: 38 }, "touch");
    fireEvent.pointerCancel(document, { pointerId: 1, pointerType: "touch" });
    await settle();
    expect(panels()).toEqual([["right", "library", "queue", "tags*", "info", "filter", "randomization", "settings"]]);
    expect([document.querySelector(".panel-tab-ghost"), tabButton("info").style.transform]).toEqual([null, ""]);
  });

  it("still switches tabs on a tap", async () => {
    keepPanelLayout(showTab(firstLayout(), "tags"));
    await mount();
    layOut();
    const at = centerOf(tabButton("filter"));
    fireEvent.pointerDown(tabButton("filter"), { pointerId: 1, pointerType: "touch", isPrimary: true, button: 0, clientX: at.x, clientY: at.y });
    await drop(tabButton("filter"), at, "touch");
    expect(panels()).toEqual([["right", "library", "queue", "tags", "info", "filter*", "randomization", "settings"]]);
  });

  it("opens a panel on the other side with a tab dropped over the place that panel will take, outlined there, and hides a panel whose last tab is dragged out", async () => {
    keepPanelLayout(showTab(firstLayout(), "tags"));
    await mount();
    layOut();
    const outline = () => document.querySelector<HTMLElement>(".fullscreen-stage > .drop-spot");
    // Short of the place the left panel will take, at the stage's left edge, 420 px wide, nothing is outlined.
    press(tabButton("settings"), { x: 460, y: 300 });
    expect(outline()?.hidden).toBe(true);
    fireEvent.pointerMove(document, { pointerId: 1, pointerType: "mouse", clientX: 300, clientY: 300 });
    expect([outline()?.hidden, outline()?.style.left, outline()?.style.width]).toEqual([false, "0px", "420px"]);
    await drop(tabButton("settings"), { x: 300, y: 300 });
    expect(panels()).toEqual([
      ["left", "settings*"],
      ["right", "library", "queue", "tags*", "info", "filter", "randomization"]
    ]);
    expect(outline()).toBeNull();

    await drag(tabButton("settings"), { x: 1360, y: 38 });
    expect(panels()).toEqual([["right", "library", "queue", "tags", "info", "filter", "randomization", "settings*"]]);
  });

  it("outlines a panel a tab opens at the width it will open at beside the panel it leaves, only while a drop there opens it", async () => {
    // Both sides remembered at 800 px: the right panel shows alone at 800 px, from 600 px, and a left panel would open
    // beside it at 488 px, both fitted in the 976 px two panels share.
    const first = firstLayout();
    keepPanelLayout(showTab({ ...first, left: { ...first.left, width: 800 }, right: { ...first.right, width: 800 } }, "tags"));
    await mount();
    layOut();
    const outline = () => document.querySelector<HTMLElement>(".fullscreen-stage > .drop-spot")!;
    // Over its own tab row, which reorders it, nothing is outlined.
    press(tabButton("settings"), { x: 700, y: 38 });
    expect(outline().hidden).toBe(true);
    // Past where the left panel will reach, nothing is outlined, and a drop there opens nothing.
    fireEvent.pointerMove(document, { pointerId: 1, pointerType: "mouse", clientX: 550, clientY: 300 });
    expect(outline().hidden).toBe(true);
    fireEvent.pointerMove(document, { pointerId: 1, pointerType: "mouse", clientX: 300, clientY: 300 });
    expect([outline().hidden, outline().style.width]).toEqual([false, "488px"]);
    fireEvent.pointerMove(document, { pointerId: 1, pointerType: "mouse", clientX: 550, clientY: 300 });
    await drop(tabButton("settings"), { x: 550, y: 300 });
    expect(keptPanelLayout()?.left.tabs).toEqual([]);

    await drag(tabButton("settings"), { x: 300, y: 300 });
    expect(panels()[0]).toEqual(["left", "settings*"]);
    expect(document.querySelector<HTMLElement>('aside.panel[data-side="left"]:not([hidden])')!.style.getPropertyValue("--panel-width")).toBe("488px");
  });

  it("merged, moves a tab dragged across the divider to the other side's group, even with that side empty", async () => {
    setViewport({ width: 1000, height: 900 });
    keepPanelLayout(showTab(firstLayout(), "tags"));
    await mount();
    layOut();
    // The divider shows while the tab drags, at the row's start, and Library dropped before it goes to the left side.
    press(tabButton("library"), { x: 980, y: 38 });
    expect(document.querySelector<HTMLElement>(".panel-tab-divider")!.hidden).toBe(false);
    await drop(tabButton("library"), { x: 980, y: 38 });
    expect(keptPanelLayout()?.left.tabs).toEqual(["library"]);
    expect(panels()).toEqual([["right", "library*", "|", "queue", "tags", "info", "filter", "randomization", "settings"]]);

    // Tags, centered at 1,111 px after the divider and Queue, dropped on Library's right half goes after it on the left.
    await drag(tabButton("tags"), { x: 1015, y: 38 });
    expect([keptPanelLayout()?.left.tabs, keptPanelLayout()?.right.tabs]).toEqual([["library", "tags"], ["queue", "info", "filter", "randomization", "settings"]]);
  });

  it("swaps a panel dragged by its grip past the player's middle with the panel there, outlined in its place, and leaves it short of the middle", async () => {
    keepPanelLayout(twoSided(["library", "info"], toggleAll));
    await mount();
    layOut();
    const grip = (side: "left" | "right") => document.querySelector<HTMLElement>(`aside.panel[data-side="${side}"]:not([hidden]) .panel-grip`)!;
    const outline = () => document.querySelector<HTMLElement>(".fullscreen-stage > .drop-spot");
    press(grip("left"), { x: 650, y: 300 });
    expect(outline()!.hidden).toBe(true);
    await drop(grip("left"), { x: 650, y: 300 });
    expect(panels()[0]).toEqual(["left", "library*", "info"]);

    // Past the middle, it outlines the right panel's place, at the stage's right edge, beside the player.
    press(grip("left"), { x: 900, y: 300 });
    expect([outline()!.hidden, outline()!.style.left, outline()!.style.width]).toEqual([false, "980px", "420px"]);
    await drop(grip("left"), { x: 900, y: 300 });
    expect(panels()).toEqual([
      ["left", "queue*", "tags", "filter", "randomization", "settings"],
      ["right", "library*", "info"]
    ]);
    expect(outline()).toBeNull();
  });

  it("merged, moves the merged panel by its grip, or while one side holds every tab, that side's panel", async () => {
    setViewport({ width: 1000, height: 900 });
    keepPanelLayout(twoSided(["library"], (layout) => showTab(layout, "tags")));
    await mount();
    layOut();
    const grip = () => document.querySelector<HTMLElement>("aside.panel:not([hidden]) .panel-grip")!;
    await drag(grip(), { x: 500, y: 300 });
    expect([keptPanelLayout()?.merged.side, keptPanelLayout()?.left.tabs]).toEqual(["left", ["library"]]);
    expect(panels()[0]![0]).toBe("left");

    // Library dragged across the divider to the row's end leaves every tab in one group, which the panel keeps on its
    // side, the left, rather than moving.
    await drag(tabButton("library"), { x: 400, y: 38 });
    expect([keptPanelLayout()?.left.tabs.length, keptPanelLayout()?.right.tabs, panels()[0]![0]]).toEqual([7, [], "left"]);
    // With every tab on one side, the sides swap, so the panel is on the right beside the player too.
    await drag(grip(), { x: 900, y: 300 });
    expect([keptPanelLayout()?.left.tabs, keptPanelLayout()?.right.tabs.length, panels()[0]![0]]).toEqual([[], 7, "right"]);
  });
});

describe("memory", () => {
  it("keeps whether the panel is open, its width, and last tab across a page refresh", async () => {
    const first = await mountWideStage();
    await click(panelButton());
    await click(tab("Tags"));
    // The panel grows as its handle moves left.
    await drag(780, 764);
    await release();
    expect(shownWidth()).toBe(436);
    first.unmount();

    const again = await mount();
    expect(isOpen()).toBe(true);
    expect(shownPages()).toEqual(["Tags"]);
    expect(shownWidth()).toBe(436);
    expect(again.server.requests("POST", "/api/tag-editor/model")).toHaveLength(1);
    const calls = again.server.calls.map((call) => `${call.method} ${call.path}`);
    expect(calls.indexOf("POST /api/tag-editor/model")).toBeGreaterThan(calls.indexOf("GET /api/version"));

    await click(panelButton());
    again.unmount();
    await mount();
    expect(isOpen()).toBe(false);
  });
});

describe("choosing a tile", () => {
  async function openLibraryWithTile(): Promise<MountedPage> {
    stubLayoutSize();
    const page = await mount();
    await click(panelButton());
    await waitFor(() => expect(document.querySelector(".library-grid-tile[data-item-id='item-1']")).not.toBeNull());
    return page;
  }

  it("plays it in the player beside the panel, which stays open", async () => {
    const page = await openLibraryWithTile();

    await click(document.querySelector(".library-grid-tile[data-item-id='item-1']")!);

    expect(page.server.sessionStarts("item-1")).toHaveLength(1);
    await waitFor(() => expect(videoSrc()).toContain("/api/media/item-1"));
    expect(isOpen()).toBe(true);
    expect(shownPages()).toEqual(["Library"]);
  });

  it("plays it and closes the overlay, leaving focus on the page", async () => {
    setViewport({ width: 600, height: 800 });
    const page = await openLibraryWithTile();
    within(panel()).getByRole("searchbox", { name: "Search library", hidden: true }).focus();

    await click(document.querySelector(".library-grid-tile[data-item-id='item-1']")!);

    expect(page.server.sessionStarts("item-1")).toHaveLength(1);
    await waitFor(() => expect(videoSrc()).toContain("/api/media/item-1"));
    expect([isOpen(), document.activeElement]).toEqual([false, document.body]);
  });
});

describe("Filter tab's Apply and Discard changes", () => {
  async function openFilter(): Promise<MountedPage> {
    const page = await mount();
    await click(panelButton());
    await click(tab("Filter"));
    await click(neverPlayed());
    return page;
  }

  it("Apply applies the filter and leaves the panel open beside the player", async () => {
    const page = await openFilter();
    const queries = page.server.requests("POST", "/api/library/query").length;

    await click(applyButton());

    await waitFor(() => expect(relayed(page.server, "Filters applied.")).toBe(true));
    expect(page.server.requests("POST", "/api/library/query")).toHaveLength(queries + 1);
    expect(page.server.requests("POST", "/api/library/query").at(-1)!.body.filterState.onlyNeverPlayed).toBe(true);
    expect(isOpen()).toBe(true);
    expect(shownPages()).toEqual(["Filter"]);
    expect(applyShowsChanges()).toBe(false);
  });

  it("Discard changes puts back the applied filter and leaves the panel open beside the player", async () => {
    await openFilter();
    expect(applyShowsChanges()).toBe(true);

    await click(within(panel()).getByRole("button", { name: "Discard changes" }));

    expect(neverPlayed().checked).toBe(false);
    expect(applyShowsChanges()).toBe(false);
    expect(isOpen()).toBe(true);
    expect(shownPages()).toEqual(["Filter"]);
  });

  it("Apply closes the overlay, and Discard changes leaves it open", async () => {
    useStylesheet();
    setViewport({ width: 600, height: 800 });
    const page = await openFilter();
    await click(applyButton());
    await waitFor(() => expect(relayed(page.server, "Filters applied.")).toBe(true));
    expect(isOpen()).toBe(false);

    await click(panelButton());
    expect(shownPages()).toEqual(["Filter"]);
    await click(neverPlayed());
    await click(within(panel()).getByRole("button", { name: "Discard changes" }));
    expect(isOpen()).toBe(true);
    expect(coversPage()).toBe(true);
    // Apply applied it checked.
    expect(neverPlayed().checked).toBe(true);
    expect(applyShowsChanges()).toBe(false);
  });

  it("loads the tab when it shows again after it failed to load when it showed", async () => {
    const server = panelServer();
    let sources = 503;
    server.on("GET", "/api/sources", () => (sources === 200 ? json([]) : new Response("{}", { status: sources })));
    await mount(server);
    await click(panelButton());
    await click(tab("Filter"));
    await waitFor(() => expect(openNotices()).toEqual(["Filter load failed."]));
    await waitFor(() => expect(server.logLines()).toContain(statusLogLine("Filter load failed (HTTP 503).", null, 0)));
    await closeNotices();

    sources = 200;
    await click(tab("Library"));
    await click(tab("Filter"));

    await waitFor(() => expect(neverPlayed()).not.toBeNull());
    expect(neverPlayed().checked).toBe(false);
    expect(openNotices()).toEqual([]);
  });
});

describe("Tags tab", () => {
  /** The Alice chip's add. */
  function addAlice(): HTMLButtonElement | null {
    return panel().querySelector<HTMLButtonElement>(".tag-chip [title='Add to item']");
  }

  async function openTagsWithChange(): Promise<MountedPage> {
    const page = await mount();
    await click(screen.getByText("Tap to play, or open the panel to choose a preset or filter."));
    await waitFor(() => expect(videoSrc()).toContain("/api/media/item-1"));
    await click(panelButton());
    await click(tab("Tags"));
    await waitFor(() => expect(addAlice()).not.toBeNull());
    await click(addAlice()!);
    return page;
  }

  it("keeps its changes when it is left for another tab or the panel closes, without asking", async () => {
    await openTagsWithChange();

    await click(tab("Library"));
    expect(topDialog()).toBeNull();
    expect(shownPages()).toEqual(["Library"]);
    await click(tab("Tags"));
    expect(addAlice()!.classList.contains("is-selected")).toBe(true);

    await click(panelButton());
    expect(topDialog()).toBeNull();
    expect(isOpen()).toBe(false);
    await click(panelButton());
    expect(shownPages()).toEqual(["Tags"]);
    expect(addAlice()!.classList.contains("is-selected")).toBe(true);
  });

  it("Save leaves the panel open beside the player", async () => {
    const page = await openTagsWithChange();
    expect(stage().dataset.panelMode).toBe("merged");

    await click(document.getElementById("tag-editor-apply-btn")!);

    await waitFor(() => expect(relayed(page.server, "Tag editor changes applied")).toBe(true));
    expect(isOpen()).toBe(true);
    expect(shownPages()).toEqual(["Tags"]);
  });

  it("Save leaves the panel open as the overlay", async () => {
    setViewport({ width: 600, height: 800 });
    const page = await openTagsWithChange();
    expect(stage().dataset.panelMode).toBe("overlay");

    await click(document.getElementById("tag-editor-apply-btn")!);

    await waitFor(() => expect(relayed(page.server, "Tag editor changes applied")).toBe(true));
    expect(isOpen()).toBe(true);
    expect(shownPages()).toEqual(["Tags"]);
  });
});

describe("unsaved changes", () => {
  /** Whether the element's dot shows, and the name it has. */
  function marked(element: HTMLElement): { dot: boolean; name: string; title: string } {
    const dot = element.querySelector<HTMLElement>(".unsaved-dot");
    return { dot: !!dot && !dot.hidden, name: element.getAttribute("aria-label") ?? "", title: element.title };
  }

  it("mark the Filter tab and the panel button with a dot, and their names say so, until Apply or Discard changes", async () => {
    await mount();
    await click(panelButton());
    expect(marked(tab("Filter"))).toEqual({ dot: false, name: "Filter", title: "Filter" });
    expect(marked(panelButton())).toEqual({ dot: false, name: "Close panel", title: "Close panel" });
    await click(tab("Filter"));
    await click(neverPlayed());

    expect(marked(tab("Filter"))).toEqual({ dot: true, name: "Filter, unsaved changes", title: "Filter (unsaved changes)" });
    expect(marked(tab("Tags"))).toEqual({ dot: false, name: "Tags", title: "Tags" });
    expect(marked(tab("Library")).dot).toBe(false);
    expect(marked(panelButton())).toEqual({ dot: true, name: "Close panel, unsaved changes", title: "Close panel, unsaved changes" });
    await click(panelCloseButton());
    expect(marked(panelButton())).toEqual({ dot: true, name: "Open panel, unsaved changes", title: "Open panel, unsaved changes" });

    await click(panelButton());
    expect(neverPlayed().checked).toBe(true);
    await click(applyButton());
    expect(marked(tab("Filter")).dot).toBe(false);
    expect(marked(panelButton())).toEqual({ dot: false, name: "Close panel", title: "Close panel" });

    await click(neverPlayed());
    expect(marked(tab("Filter")).dot).toBe(true);
    await click(within(panel()).getByRole("button", { name: "Discard changes" }));
    expect(marked(tab("Filter")).dot).toBe(false);
    expect(marked(panelButton()).dot).toBe(false);
  });

  it("mark the Tags tab and the panel button with a dot until Save, or until Discard changes drops the changes", async () => {
    await mount();
    await click(screen.getByText("Tap to play, or open the panel to choose a preset or filter."));
    await waitFor(() => expect(videoSrc()).toContain("/api/media/item-1"));
    await click(panelButton());
    await click(tab("Tags"));
    const alice = () => panel().querySelector<HTMLButtonElement>(".tag-chip [title='Add to item']")!;
    await waitFor(() => expect(alice()).not.toBeNull());

    await click(alice());
    expect(marked(tab("Tags"))).toEqual({ dot: true, name: "Tags, unsaved changes", title: "Tags (unsaved changes)" });
    expect(marked(panelButton()).dot).toBe(true);
    await click(document.getElementById("tag-editor-apply-btn")!);
    expect(marked(tab("Tags")).dot).toBe(false);
    expect(marked(panelButton()).dot).toBe(false);

    await click(alice());
    expect(marked(tab("Tags")).dot).toBe(true);
    await click(document.getElementById("tag-editor-discard-btn")!);
    expect(topDialog()).toBeNull();
    expect(marked(tab("Tags")).dot).toBe(false);
    expect(marked(panelButton()).dot).toBe(false);
  });

  it.each([
    ["Settings", "Show names on tiles"],
    ["Randomization", "Newly added"]
  ] as const)("mark the %s tab and the panel button with a dot, kept while it hides, until Apply or Discard changes", async (name, label) => {
    await mount();
    await click(panelButton());
    await click(tab(name));
    const page = () => document.getElementById(`${name.toLowerCase()}-tab`)!;
    const box = () => within(page()).getByRole("checkbox", { name: new RegExp(`^${label}`), hidden: true }) as HTMLInputElement;
    const press = (action: string) => click(within(page()).getByRole("button", { name: action, hidden: true }));
    expect([marked(tab(name)).dot, marked(panelButton()).dot]).toEqual([false, false]);

    await click(box());
    expect(marked(tab(name))).toEqual({ dot: true, name: `${name}, unsaved changes`, title: `${name} (unsaved changes)` });
    expect(marked(panelButton()).dot).toBe(true);
    await click(tab("Library"));
    expect(topDialog()).toBeNull();
    await click(panelCloseButton());
    expect(marked(panelButton())).toEqual({ dot: true, name: "Open panel, unsaved changes", title: "Open panel, unsaved changes" });
    await click(panelButton());
    await click(tab(name));
    expect(box().checked).toBe(true);

    await press("Apply");
    expect([marked(tab(name)).dot, marked(panelButton()).dot, box().checked]).toEqual([false, false, true]);
    await click(box());
    expect([marked(tab(name)).dot, marked(panelButton()).dot]).toEqual([true, true]);
    await press("Discard changes");
    expect([marked(tab(name)).dot, marked(panelButton()).dot, box().checked]).toEqual([false, false, true]);
  });

  it("clear the dots on the Filter tab and the panel button when a change is put back", async () => {
    await mount();
    await click(screen.getByText("Tap to play, or open the panel to choose a preset or filter."));
    await waitFor(() => expect(videoSrc()).toContain("/api/media/item-1"));
    await click(panelButton());
    await click(tab("Filter"));
    // A minimum typed and left is a change, and emptied again it is none, before the field is left again.
    const minimum = document.getElementById("filter-min-dur-text") as HTMLInputElement;
    fireEvent.input(minimum, { target: { value: "1:30" } });
    fireEvent.change(minimum);
    await settle();
    expect(marked(panelButton()).dot).toBe(true);
    fireEvent.input(minimum, { target: { value: "" } });
    await settle();
    expect(marked(tab("Filter")).dot).toBe(false);
    expect(marked(panelButton()).dot).toBe(false);
  });

  it("show the dot on the panel button while either tab holds changes", async () => {
    await mount();
    await click(screen.getByText("Tap to play, or open the panel to choose a preset or filter."));
    await waitFor(() => expect(videoSrc()).toContain("/api/media/item-1"));
    await click(panelButton());
    await click(tab("Filter"));
    await click(neverPlayed());
    await click(tab("Tags"));
    const alice = () => panel().querySelector<HTMLButtonElement>(".tag-chip [title='Add to item']")!;
    await waitFor(() => expect(alice()).not.toBeNull());
    await click(alice());

    await click(document.getElementById("tag-editor-apply-btn")!);
    expect(marked(tab("Tags")).dot).toBe(false);
    expect(marked(tab("Filter")).dot).toBe(true);
    expect(marked(panelButton()).dot).toBe(true);
  });
});

describe("fullscreen", () => {
  it("keeps the panel inside the stage, so it opens in fullscreen", async () => {
    const fullscreen = stubFullscreenApi();
    await mount();

    await click(screen.getByRole("button", { name: "Fullscreen" }));
    await click(panelButton());

    expect(fullscreen.requests).toEqual([stage()]);
    expect(stage().contains(panel())).toBe(true);
    expect(isOpen()).toBe(true);
    expect(shownPages()).toEqual(["Library"]);
  });

  it("opens in pseudo-fullscreen, as on an iPhone", async () => {
    resetPage(IPHONE_USER_AGENT);
    stubFullscreenApi();
    await mount();

    await click(screen.getByRole("button", { name: "Fullscreen" }));
    await click(panelButton());

    expect(stage().classList.contains("fullscreen-pseudo")).toBe(true);
    expect(stage().contains(panel())).toBe(true);
    expect(isOpen()).toBe(true);
  });
});

describe("running without a library", () => {
  const NO_LIBRARY = { ...VERSION_ANSWER, libraryState: "damaged", libraryMessage: "The library file is damaged." };

  it("opens the panel, says why on the Library tab in place of the grid, and Play shows its notice", async () => {
    const server = panelServer();
    server.on("GET", "/api/version", () => json(NO_LIBRARY));
    await mount(server);

    await click(panelButton());
    expect(isOpen()).toBe(true);
    const library = document.getElementById("panel-page-library")!;
    expect(library.querySelector(".library-overlay-status-error")?.textContent).toBe("Running without a library. The library file is damaged.");
    // The controls stay, but search and sort have nothing to load.
    expect((document.getElementById("library-search-input") as HTMLInputElement).disabled).toBe(true);
    expect(server.requests("POST", "/api/library/query")).toHaveLength(0);

    await click(screen.getByRole("button", { name: "Play/Pause" }));
    expect(topDialog()?.textContent).toContain("Cannot play: the server is running without a library.");
    expect(server.requests("POST", "/api/random")).toHaveLength(0);
  });

  it("says why on a Library tab remembered open", async () => {
    keepPanelLayout(showTab(firstLayout(), "library"));
    const server = panelServer();
    server.on("GET", "/api/version", () => json(NO_LIBRARY));
    await mount(server);

    expect(shownPages()).toEqual(["Library"]);
    const library = document.getElementById("panel-page-library")!;
    expect(library.querySelector(".library-overlay-status-error")?.textContent).toBe("Running without a library. The library file is damaged.");
  });

  it("loads nothing into a Filter tab remembered open, nor on a server event or Apply", async () => {
    keepPanelLayout(showTab(firstLayout(), "filter"));
    const server = panelServer();
    server.on("GET", "/api/version", () => json(NO_LIBRARY));
    const page = await mount(server);
    expect(shownPages()).toEqual(["Filter"]);

    await emitTabEvents(page);
    await click(applyButton());
    expect(server.requests("GET", "/api/sources")).toHaveLength(0);
    expect(server.requests("POST", "/api/tag-editor/model")).toHaveLength(0);
    expect(server.requests("GET", "/api/presets")).toHaveLength(0);
    expect(server.requests("POST", "/api/library/query")).toHaveLength(0);
    expect(topDialog()).toBeNull();
  });

  it("loads nothing into a Tags tab remembered open, nor on a server event", async () => {
    keepPanelLayout(showTab(firstLayout(), "tags"));
    const server = panelServer();
    server.on("GET", "/api/version", () => json(NO_LIBRARY));
    const page = await mount(server);
    expect(shownPages()).toEqual(["Tags"]);

    await emitTabEvents(page);
    expect(server.requests("POST", "/api/tag-editor/model")).toHaveLength(0);
    expect(topDialog()).toBeNull();
  });

  it("loads a Filter tab remembered open once the server has its library", async () => {
    keepPanelLayout(showTab(firstLayout(), "filter"));
    const server = panelServer();
    let version: object = NO_LIBRARY;
    server.on("GET", "/api/version", () => json(version));
    const page = await mount(server);
    expect(shownPages()).toEqual(["Filter"]);
    expect(server.requests("GET", "/api/sources")).toHaveLength(0);

    version = VERSION_ANSWER;
    page.stream().open();
    await waitFor(() => expect(server.requests("GET", "/api/sources")).toHaveLength(1));
    await waitFor(() => expect(server.requests("POST", "/api/tag-editor/model")).toHaveLength(1));
    expect(shownPages()).toEqual(["Filter"]);
    expect(topDialog()).toBeNull();
  });

  it("loads a Tags tab remembered open once the server has its library", async () => {
    keepPanelLayout(showTab(firstLayout(), "tags"));
    const server = panelServer();
    let version: object = NO_LIBRARY;
    server.on("GET", "/api/version", () => json(version));
    const page = await mount(server);
    expect(shownPages()).toEqual(["Tags"]);
    expect(server.requests("POST", "/api/tag-editor/model")).toHaveLength(0);

    version = VERSION_ANSWER;
    page.stream().open();
    await waitFor(() => expect(server.requests("POST", "/api/tag-editor/model")).toHaveLength(1));
    expect(shownPages()).toEqual(["Tags"]);
    expect(topDialog()).toBeNull();
  });
});
