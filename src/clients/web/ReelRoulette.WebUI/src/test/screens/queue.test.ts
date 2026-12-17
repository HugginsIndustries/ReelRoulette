// @vitest-environment happy-dom
import { fireEvent, waitFor, within } from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PLAY_NEXT, ADD_TO_QUEUE, QUEUE_ACTIONS, REMOVE_DUPLICATES, removeDuplicatesQuestion } from "../../queue/queueActions";
import { ADD_ANYWAY, ADD_WITHOUT_DUPLICATES, duplicatesQuestion } from "../../queue/queueAdds";
import { QUEUE_FULL, roomReason } from "../../queue/queueFull";
import { clearQueueQuestion } from "../../queue/queueTab";
import { formatSelectionCount } from "../../selection/selection";
import type { AppServices } from "../../state/appServices";
import { STARTING_QUEUE_LIMIT, type PictureSize } from "../../state/playQueue";
import { countText } from "../../text/countText";
import { firstLayout } from "../../panel/panelLayout";
import { DRAG_HOLD_KEY, MENU_HOLD_KEY } from "../../settings/settings";
import { MENU_CHECKED_CLASS, MENU_RING_CLASS } from "../../ui/menuModel";
import { QUEUE_ICON_HOLD_MS } from "../../ui/tileDrag";
import { testItemResponse } from "../contractFixtures";
import {
  API_BASE_URL,
  buttonIn,
  buttonsIn,
  click,
  contextMenuShown,
  dialogWith,
  FakeServer,
  findDialog,
  fingerPress,
  flush,
  gridGap,
  gridRowOf,
  gridRows,
  json,
  keepSetting,
  latestStream,
  menuItemIn,
  keepPanelLayout,
  menuLabels,
  mountWithServices,
  nextFrame,
  pageReady,
  panelElement,
  picksAheadAnswer,
  pointerDown,
  pointerMove,
  pointerUp,
  popupsShown,
  randomAnswer,
  resetPage,
  rightClick,
  setViewport,
  stubLayoutSize,
  stubReducedMotion
} from "./pageHarness";

beforeEach(() => {
  resetPage();
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** The grid's viewport height, which `stubLayoutSize` gives every element shown. */
const VIEWPORT = 600;

function item(index: number, title?: string) {
  return {
    id: `C:\\media\\clip ${index}.mp4`,
    itemId: `item-${index}`,
    fileName: `clip ${index}.mp4`,
    ...(title ? { title } : {}),
    mediaType: "video" as const,
    durationSeconds: 60,
    isFavorite: false,
    isBlacklisted: false,
    rating: null,
    resumePosition: null
  };
}

const mediaUrl = (index: number) => `${API_BASE_URL}/api/media/item-${index}?token=t`;

function video(): HTMLVideoElement {
  return document.getElementById("video") as HTMLVideoElement;
}

function gridHost(): HTMLElement {
  return document.getElementById("queue-grid")!;
}

/** The queue's grid's scroller. */
function scroller(): HTMLElement {
  return gridHost().querySelector<HTMLElement>(".tile-grid-scroll")!;
}

/** The tiles shown, in the queue's order. */
function tiles(): HTMLElement[] {
  return Array.from(gridHost().querySelectorAll<HTMLElement>(".tile-grid-tile[data-key]"));
}

/** The tile its tooltip names `name`. */
function tile(name: string): HTMLElement {
  const found = tiles().find((candidate) => candidate.title === name);
  if (!found) {
    throw new Error(`No queue tile named ${name}.`);
  }
  return found;
}

/** Each shown tile's name and state, as its look shows it. */
function shownTiles(): string[] {
  return tiles().map((element) => {
    const state = element.classList.contains("is-playing") ? "playing" : element.classList.contains("is-played") ? "played" : "upcoming";
    return `${element.title} (${state})`;
  });
}

/** The queue's item ids, in order. */
function queued(services: AppServices): string[] {
  return services.store.queue.peek().map((entry) => entry.item.itemId);
}

/** The tiles showing the dice, as picks do, by name. */
function withDice(): string[] {
  return tiles()
    .filter((element) => element.querySelector(".tile-grid-tile-pick") !== null)
    .map((element) => element.title);
}

function nameOf(element: HTMLElement): string {
  return element.title;
}

/** The picture a tile shows, or null. */
function image(name: string): HTMLImageElement | null {
  return tile(name).querySelector<HTMLImageElement>("img.tile-grid-tile-image");
}

/** A tile's shape: its width over its height. */
function aspect(name: string): number {
  const element = tile(name);
  return parseFloat(element.style.width) / parseFloat(element.style.height);
}

function check(name: string): HTMLElement {
  return within(tile(name)).getByTitle(/^(Select|Deselect)$/);
}

/** A click on `element` with keys held, such as Shift. */
async function clickWith(element: HTMLElement, keys: { shiftKey?: boolean; ctrlKey?: boolean; metaKey?: boolean }): Promise<void> {
  fireEvent.click(element, keys);
  await flush();
}

function selecting(): boolean {
  return document.getElementById("queue-tab")!.classList.contains("is-selecting");
}

/** The shown tiles whose checks show them selected, by name, in the queue's order. */
function selectedTiles(): string[] {
  return tiles()
    .filter((element) => element.querySelector(".select-check")!.classList.contains("is-selected"))
    .map(nameOf);
}

function ringed(name: string): boolean {
  return tile(name).classList.contains(MENU_RING_CLASS);
}

/** Opens the tile's menu with a mouse's right-click. */
async function tileMenu(name: string): Promise<HTMLElement> {
  rightClick(tile(name));
  await flush();
  return contextMenuShown()!;
}

function actionsButton(): HTMLButtonElement {
  return document.getElementById("queue-actions") as HTMLButtonElement;
}

function actionsMenu(): HTMLElement {
  return document.getElementById("queue-actions-menu")!;
}

/** Opens Queue actions' menu. */
async function openActions(): Promise<HTMLElement> {
  await click(actionsButton());
  expect(actionsMenu().hidden).toBe(false);
  return actionsMenu();
}

function selectionCount(): string {
  return document.getElementById("queue-selection-count")!.textContent ?? "";
}

async function pressOutside(): Promise<void> {
  fireEvent.pointerDown(document.body, { pointerType: "mouse", pointerId: 1, isPrimary: true, button: 0 });
  await flush();
}

const playNextDone = (count: number) => PLAY_NEXT.done(countText(count, "file"));
const addToQueueDone = (count: number) => ADD_TO_QUEUE.done(countText(count, "file"));

async function openQueueTab(): Promise<void> {
  await click(document.getElementById("right-panel-btn")!);
  await click(document.getElementById("panel-tab-queue")!);
}

/** Thumbnail sizes: a portrait video's, a widescreen one's, and a square picture's. */
const PORTRAIT: PictureSize = { width: 1080, height: 1920 };
const WIDESCREEN: PictureSize = { width: 1920, height: 1080 };
const SQUARE: PictureSize = { width: 640, height: 640 };

/**
 * Mounts the page with a queue of `count` items, the first titled, each with its thumbnail's version as a library read
 * gives it, plays the entry at `playing` unless it's null, and opens the Queue tab. Each entry's thumbnail takes the
 * size in `sizes` at its index, the sizes repeating, or with none, no size, so its tile takes a video's shape. With
 * `connect`, the page connects to the server first.
 */
/**
 * Mounts the page with `count` entries queued, `picks` of them the picks at its end, playing the entry at `playing`, and
 * the Queue tab open.
 */
async function mountQueue(count: number, playing: number | null = null, { connect = false, sizes = [] as PictureSize[], picks = 0 } = {}) {
  stubLayoutSize(800, VIEWPORT);
  const items = Array.from({ length: count }, (_, index) => item(index + 1, index === 0 ? "Opening night" : undefined));
  const server = new FakeServer().startsSessionsFor(...items);
  const services = await mountWithServices(server, { connect });
  if (connect) {
    await pageReady(server);
  }
  services.store.restoreQueue(
    items.map((entry, index) => ({
      item: entry,
      thumbnailVersion: `v-${entry.itemId}`,
      hasThumbnail: true,
      ...(sizes.length > 0 ? { thumbnailSize: sizes[index % sizes.length]! } : {})
    })),
    -1,
    picks
  );
  if (playing !== null) {
    services.player.playEntry(services.store.queue.peek()[playing]!.key);
    await waitFor(() => expect(video().src).toBe(mediaUrl(playing + 1)));
  }
  await openQueueTab();
  return { services, server };
}

/** Where the row holding the tile `name` sits in the grid's content, its height, and the top of the row before it. */
function rowOf(name: string): { top: number; height: number; previousTop: number } {
  return gridRowOf(gridHost(), tile(name));
}

/**
 * Where the grid scrolls to center the row of each tile these tests play, in a queue of 200 videos whose sizes aren't
 * known: three tiles to a row 149 px tall, rows 2 px apart, so the Nth row's top is 151 × N px, and the last row, of two,
 * 160 px tall, the rows 10,128 px in all. The row's middle sits at the 600 px view's middle, rounded, as near as the
 * grid's ends let it.
 */
const CENTERED = {
  // The first row, whose middle is above the view's.
  "clip 2": 0,
  // Row 20: 3,020 + 74.5 - 300.
  "clip 61": 2795,
  // Row 40: 6,040 + 74.5 - 300.
  "clip 121": 5815,
  // Row 50: 7,550 + 74.5 - 300.
  "clip 151": 7325,
  // The last row: the grid's end, 10,128 - 600.
  "clip 200": 9528
} as const;

function centeredOn(name: keyof typeof CENTERED): number {
  return CENTERED[name];
}

/** Whether the grid scrolled to `top` shows the row of the tile `name` centered: its middle within half a pixel of the view's. */
function centersRowOf(name: string, top: number): boolean {
  const row = rowOf(name);
  return Math.abs(row.top + row.height / 2 - (top + VIEWPORT / 2)) <= 0.5;
}

/**
 * Where the queue tile `element` sits in the window, as the browser lays it out, with the grid's view at `view`: in its
 * row, at its place in the grid less how far the grid has scrolled.
 */
function queueTileBox(element: HTMLElement, view: { left: number; top: number }): DOMRect {
  const row = gridRows(gridHost()).find((candidate) => candidate.element === element.parentElement)!;
  const siblings = Array.from(row.element.children) as HTMLElement[];
  const left = siblings.slice(0, siblings.indexOf(element)).reduce((sum, sibling) => sum + parseFloat(sibling.style.width) + gridGap(gridHost()), 0);
  return new DOMRect(view.left + left, view.top + row.top - scroller().scrollTop, parseFloat(element.style.width), parseFloat(element.style.height));
}

/**
 * Lays the grid's tiles out as the browser does, as `queueTileBox` places them, and the grid's view at the window's
 * top-left corner, as the stylesheet, which these tests don't load, has it.
 */
function layOutTiles(): void {
  const original = Element.prototype.getBoundingClientRect;
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const element = this as HTMLElement;
    if (element.id === "queue-grid" || element.classList.contains("tile-grid-scroll")) {
      return new DOMRect(0, 0, 800, VIEWPORT);
    }
    if (element.classList.contains("tile-grid-tile") && element.parentElement) {
      return queueTileBox(element, { left: 0, top: 0 });
    }
    return original.call(this);
  });
}

/** A point over the queue tile `name` as it shows now, halfway down it and a quarter of its width in from `side`. */
function pointOver(name: string, side: "left" | "right"): { x: number; y: number } {
  const box = tile(name).getBoundingClientRect();
  return { x: box.left + box.width * (side === "left" ? 0.25 : 0.75), y: box.top + box.height / 2 };
}

/** The grid's tiles, by name, in order, the gap a dragged tile opens as "gap". */
function gridOrder(): string[] {
  return tiles().map((element) => (element.classList.contains("is-placeholder") ? "gap" : element.title));
}

/** The gap a dragged tile opens in the grid, or null. */
function gapTile(): HTMLElement | null {
  return gridHost().querySelector<HTMLElement>(".tile-grid-tile.is-placeholder");
}

/** The dragged copy of a tile, or null. */
function dragCopy(): HTMLElement | null {
  return document.querySelector<HTMLElement>(".tile-drag-ghost");
}

/**
 * The first keyframe of each move a tile has under way, by the tile's name: its slide or its fade. happy-dom keeps a
 * finished move among an element's animations, which a browser drops, so those are left out.
 */
function moves(): Map<string, string[]> {
  return new Map(
    tiles()
      .map((element) => [element.title, element.getAnimations().filter((move) => move.playState !== "finished").map((move) => {
        const [first] = (move.effect as KeyframeEffect).getKeyframes();
        return String(first!.transform ?? `opacity ${String(first!.opacity)}`);
      })] as const)
      .filter(([, found]) => found.length > 0)
  );
}

/**
 * Turns the wheel a notch with Ctrl held over the grid, zooming in. happy-dom's wheel event drops `ctrlKey` and the
 * pointer's place from its init, so they are set on the event.
 */
function zoomInNotch(): void {
  const event = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: -100 });
  for (const [name, value] of Object.entries({ ctrlKey: true, clientX: 100, clientY: 100 })) {
    Object.defineProperty(event, name, { value });
  }
  scroller().dispatchEvent(event);
}

/** Zooms in three notches, to rows aiming for 213 px from 160, and lets the zoom settle. */
async function zoomInThreeNotches(): Promise<void> {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame"] });
  for (let notch = 0; notch < 3; notch++) {
    zoomInNotch();
  }
  await vi.advanceTimersByTimeAsync(1000);
  vi.useRealTimers();
  await flush();
}

async function scrollGridTo(top: number): Promise<void> {
  scroller().scrollTop = top;
  fireEvent.scroll(scroller());
  await flush();
}

describe("the Queue tab", () => {
  it("shows a tile per entry, played tiles dimmed and the playing one marked, each named by its title or else its file name, with its frame thumbnail at its version", async () => {
    await mountQueue(4, 1);

    expect(shownTiles()).toEqual(["Opening night (played)", "clip 2 (playing)", "clip 3 (upcoming)", "clip 4 (upcoming)"]);
    expect(image("clip 3")!.src).toBe(`${API_BASE_URL}/api/thumbnail/item-3?v=v-item-3`);
  });

  it("shows the dice on each pick's tile, and not once the pick plays", async () => {
    const { services, server } = await mountQueue(2, 0);
    server.startsSessionsFor(item(3), item(4));
    services.store.addPicks([3, 4].map((index) => ({ item: item(index), thumbnailVersion: `v-item-${index}`, hasThumbnail: true })));
    await flush();

    expect(withDice()).toEqual(["clip 3", "clip 4"]);
    services.player.playEntry(services.store.queue.peek()[2]!.key);
    await flush();
    expect(withDice()).toEqual(["clip 4"]);
  });

  it("marks only the playing entry's tile of an item queued twice, and selects each copy on its own", async () => {
    const { services } = await mountQueue(3, 1);
    services.store.addToQueue([{ item: item(2), thumbnailVersion: "v-item-2", hasThumbnail: true }], "end");
    await flush();

    expect(shownTiles()).toEqual(["Opening night (played)", "clip 2 (playing)", "clip 3 (upcoming)", "clip 2 (upcoming)"]);

    await click(within(tiles()[3]!).getByTitle("Select"));
    expect(tiles().map((element) => element.querySelector(".select-check")!.classList.contains("is-selected"))).toEqual([false, false, false, true]);
  });

  it("shows no thumbnail for an entry whose library read said it has none, asking for none, and asks for one not yet known to exist", async () => {
    const { services } = await mountQueue(2, 0);
    services.store.addToQueue([{ item: item(5), thumbnailVersion: null, hasThumbnail: false }, { item: item(6), thumbnailVersion: null }], "end");
    await flush();

    expect([image("clip 5"), image("clip 6")?.src]).toEqual([null, `${API_BASE_URL}/api/thumbnail/item-6`]);
  });

  it("says when nothing is queued, counting none selected, with Queue actions offering only Auto scroll, and stops once a file joins", async () => {
    stubLayoutSize(800, VIEWPORT);
    const services = await mountWithServices(new FakeServer());
    await openQueueTab();
    const saysEmpty = () => document.querySelector<HTMLElement>(".queue-empty")?.hidden === false;

    expect([tiles(), saysEmpty()]).toEqual([[], true]);
    expect(selectionCount()).toBe(formatSelectionCount(0, 0));
    expect(menuLabels(await openActions())).toEqual(new Set(["Auto scroll"]));

    services.store.addToQueue([{ item: item(1), thumbnailVersion: null }], "end");
    await flush();
    expect([tiles().map(nameOf), saysEmpty(), selectionCount()]).toEqual([["clip 1"], false, formatSelectionCount(0, 1)]);
  });

  it("plays a tile tapped as a step does, and leaves the playing tile playing", async () => {
    const { server } = await mountQueue(4, 1);

    await click(tile("clip 4"));
    await waitFor(() => expect(video().src).toBe(mediaUrl(4)));
    expect(shownTiles()).toEqual(["Opening night (played)", "clip 2 (played)", "clip 3 (played)", "clip 4 (playing)"]);

    await click(tile("clip 4"));
    await flush();
    expect(server.sessionStarts("item-4")).toHaveLength(1);
  });

  it("closes the overlay as a tile tapped plays", async () => {
    setViewport({ width: 600, height: 800 });
    await mountQueue(3, 0);
    expect(panelElement("queue").hidden).toBe(false);

    await click(tile("clip 3"));
    await waitFor(() => expect(video().src).toBe(mediaUrl(3)));
    expect(panelElement("queue").hidden).toBe(true);
  });

  it("takes out the entries of items that leave the library, but not the playing one", async () => {
    const { services } = await mountQueue(4, 1, { connect: true });
    services.store.addToQueue([{ item: item(3), thumbnailVersion: null }], "end");

    latestStream().emit("itemsRemoved", 1, { itemIds: ["item-2", "item-3"] });
    await flush();

    expect(shownTiles()).toEqual(["Opening night (played)", "clip 2 (playing)", "clip 4 (upcoming)"]);
    expect(video().src).toBe(mediaUrl(2));
  });

  it("clears every entry from Queue actions, the playing one included, which stops, asking first while entries that haven't played would go, ending the selection, and then offers no Clear queue", async () => {
    const { services } = await mountQueue(4, 1);
    await click(check("clip 2"));
    await click(check("clip 3"));

    await click(menuItemIn(await openActions(), "Clear queue"));
    await click(buttonIn(dialogWith(clearQueueQuestion(2)), "Cancel"));
    expect([queued(services), selectedTiles(), services.store.current.peek()?.itemId]).toEqual([["item-1", "item-2", "item-3", "item-4"], ["clip 2", "clip 3"], "item-2"]);

    await click(menuItemIn(await openActions(), "Clear queue"));
    await click(buttonIn(dialogWith(clearQueueQuestion(2)), "Clear"));
    expect([shownTiles(), selecting(), services.store.current.peek(), video().style.display]).toEqual([[], false, null, "none"]);
    expect(menuLabels(await openActions())).toEqual(new Set(["Auto scroll"]));
  });

  it("removes the whole queue's duplicates from Queue actions, asking first how many, keeping each file's first copy but the playing entry, offered only while a file is queued twice", async () => {
    const { services, server } = await mountQueue(4);
    expect(menuLabels(await openActions())).toEqual(new Set(["Clear queue", "Auto scroll"]));
    await click(actionsButton());
    services.store.addToQueue([{ item: item(3), thumbnailVersion: null }, { item: item(1), thumbnailVersion: null }], "end");
    services.player.playEntry(services.store.queue.peek()[4]!.key);
    await waitFor(() => expect(video().src).toBe(mediaUrl(3)));
    await click(check("clip 2"));

    const menu = await openActions();
    expect(menuLabels(menu)).toEqual(new Set(["Play next", "Add to queue", "Remove from queue", "Clear selection", REMOVE_DUPLICATES.label, "Clear queue", "Auto scroll"]));
    await click(menuItemIn(menu, REMOVE_DUPLICATES.label));
    await click(buttonIn(dialogWith(removeDuplicatesQuestion(2, "the queue")), "Cancel"));
    expect(queued(services)).toEqual(["item-1", "item-2", "item-3", "item-4", "item-3", "item-1"]);

    await click(menuItemIn(await openActions(), REMOVE_DUPLICATES.label));
    await click(buttonIn(dialogWith(removeDuplicatesQuestion(2, "the queue")), "Remove"));
    // The playing copy stays, so its earlier, played copy goes, and it plays on in the same session.
    expect([shownTiles(), selectedTiles(), video().src]).toEqual([["Opening night (played)", "clip 2 (played)", "clip 4 (played)", "clip 3 (playing)"], ["clip 2"], mediaUrl(3)]);
    expect(server.sessionStarts("item-3")).toHaveLength(1);
    expect(menuLabels(await openActions())).toEqual(new Set(["Play next", "Add to queue", "Remove from queue", "Clear selection", "Clear queue", "Auto scroll"]));
  });

  it("clears the picks with the rest, asking nothing while only picks follow the playing entry, and picks a new tail to show with nothing playing", async () => {
    keepSetting("playback.pickAhead", 2);
    const { services, server } = await mountQueue(1, null, { connect: true });
    let picked = 10;
    server.on("POST", "/api/random/ahead", (call) => picksAheadAnswer(Array.from({ length: call.body.count }, () => item(picked++))));
    services.store.setAutoplay(true);
    services.player.playEntry(services.store.queue.peek()[0]!.key);
    await waitFor(() => expect(withDice()).toEqual(["clip 10", "clip 11"]));

    await click(menuItemIn(await openActions(), "Clear queue"));
    expect([document.querySelector("dialog[open]"), services.store.current.peek()]).toEqual([null, null]);
    await waitFor(() => expect([queued(services), withDice()]).toEqual([["item-12", "item-13"], ["clip 12", "clip 13"]]));
  });

  it("counts a pick of a file already queued as a later copy, which Remove duplicates removes, offered while one is queued", async () => {
    const { services } = await mountQueue(3, 0);
    services.store.addPicks([2, 4].map((index) => ({ item: item(index), thumbnailVersion: `v-item-${index}`, hasThumbnail: true })));
    await flush();

    const menu = await openActions();
    expect(menuLabels(menu)).toEqual(new Set([REMOVE_DUPLICATES.label, "Clear queue", "Auto scroll"]));
    await click(menuItemIn(menu, REMOVE_DUPLICATES.label));
    await click(buttonIn(dialogWith(removeDuplicatesQuestion(1, "the queue")), "Remove"));
    expect([queued(services), withDice()]).toEqual([["item-1", "item-2", "item-3", "item-4"], ["clip 4"]]);
  });

  it("clears played entries and the playing one without asking", async () => {
    const { services } = await mountQueue(3, 2);

    await click(menuItemIn(await openActions(), "Clear queue"));
    expect(document.querySelector("dialog[open]")).toBeNull();
    expect([queued(services), services.store.current.peek()]).toEqual([[], null]);
  });

  it("renders only the tiles near its view, and opens with the playing tile's row centered", async () => {
    await mountQueue(200, 120);

    expect(scroller().scrollTop).toBe(centeredOn("clip 121"));
    const shown = tiles().map(nameOf);
    expect([shown.includes("Opening night"), shown.length < 100]).toEqual([false, true]);

    await scrollGridTo(0);
    expect(tiles().map(nameOf)).toContain("Opening night");
    expect(tiles().map(nameOf)).not.toContain("clip 121");
  });

  it("shapes each tile by its thumbnail", async () => {
    await mountQueue(3, 0, { sizes: [PORTRAIT, WIDESCREEN, SQUARE] });

    expect([aspect("Opening night"), aspect("clip 2"), aspect("clip 3")].map((shape) => Math.round(shape * 100) / 100)).toEqual([0.56, 1.78, 1]);
  });

  it("shapes a random pick's tile as a video until the items read gives its thumbnail's size, then by its thumbnail", async () => {
    const { services, server } = await mountQueue(2, 0);
    server.on("POST", "/api/random", () => randomAnswer(item(6)));
    const release = server.hold("POST", "/api/library/items");
    void services.player.pickRandom();
    await waitFor(() => expect(tiles().map(nameOf)).toContain("clip 6"));
    expect(aspect("clip 6")).toBeCloseTo(16 / 9, 1);

    server.on("POST", "/api/library/items", () =>
      json({
        items: [testItemResponse({ id: "item-6", hasThumbnail: true, thumbnailVersion: "v-6", thumbnailWidth: PORTRAIT.width, thumbnailHeight: PORTRAIT.height })]
      })
    );
    release();
    await waitFor(() => expect(aspect("clip 6")).toBeCloseTo(9 / 16, 1));
    expect(server.requests("POST", "/api/library/items").map((call) => call.body)).toEqual([{ itemIds: ["item-6"] }]);
    expect(image("clip 6")!.src).toBe(`${API_BASE_URL}/api/thumbnail/item-6?v=v-6`);
  });

  it("shows a movie's poster on its tile while Show movie posters is on, shaped by the poster, and its thumbnail while it's off", async () => {
    const { services, server } = await mountQueue(2, 0);
    server.on("POST", "/api/random", () => randomAnswer(item(6)));
    server.on("POST", "/api/library/items", () =>
      json({
        items: [
          testItemResponse({
            id: "item-6",
            hasThumbnail: true,
            thumbnailVersion: "v-6",
            thumbnailWidth: WIDESCREEN.width,
            thumbnailHeight: WIDESCREEN.height,
            posterVersion: "p-6",
            posterWidth: 500,
            posterHeight: 750
          })
        ]
      })
    );
    void services.player.pickRandom();
    await waitFor(() => expect(image("clip 6")?.src).toBe(`${API_BASE_URL}/api/poster/item-6?v=p-6`));
    const picture = () => [image("clip 6")!.src, Math.round(aspect("clip 6") * 100) / 100];
    expect(picture()).toEqual([`${API_BASE_URL}/api/poster/item-6?v=p-6`, 0.67]);

    services.library.setMoviePosters(false);
    await flush();
    expect(picture()).toEqual([`${API_BASE_URL}/api/thumbnail/item-6?v=v-6`, 1.78]);
    services.library.setMoviePosters(true);
    await flush();
    expect(picture()).toEqual([`${API_BASE_URL}/api/poster/item-6?v=p-6`, 0.67]);
  });

  it("shows a movie's poster on its tile though the movie has no thumbnail", async () => {
    const { services, server } = await mountQueue(2, 0);
    server.on("POST", "/api/random", () => randomAnswer(item(6)));
    server.on("POST", "/api/library/items", () =>
      json({ items: [testItemResponse({ id: "item-6", hasThumbnail: false, posterVersion: "p-6", posterWidth: 500, posterHeight: 750 })] })
    );
    void services.player.pickRandom();
    await waitFor(() => expect(image("clip 6")?.src).toBe(`${API_BASE_URL}/api/poster/item-6?v=p-6`));
    expect(aspect("clip 6")).toBeCloseTo(2 / 3, 1);
  });

  it("keeps each tile's badges and saved-place bar current through the item events, for every entry of an item, and reads the queued items again on a resync", async () => {
    const { services, server } = await mountQueue(3, 0, { connect: true });
    services.store.addToQueue([{ item: item(2), thumbnailVersion: "v-item-2", hasThumbnail: true }], "end");
    await flush();
    const badges = () =>
      tiles().map((element) => {
        const icons = Array.from(element.querySelectorAll(".tile-grid-tile-badge-icon")).map((icon) => icon.textContent);
        const bar = element.querySelector<HTMLElement>(".tile-grid-tile-resume")?.style.width ?? null;
        return `${element.title}: ${[...icons, bar].filter(Boolean).join(" ")}`;
      });
    const state = (itemId: string, isFavorite: boolean, isBlacklisted: boolean) => ({
      itemId,
      sourceId: "source-1",
      isFavorite,
      isBlacklisted,
      previousIsFavorite: false,
      previousIsBlacklisted: false
    });

    latestStream().emit("itemStateChanged", 1, { ...state("item-2", true, false), fileName: "clip 2.mp4" });
    latestStream().emit("bulkItemStateChanged", 2, { items: [state("item-3", false, true)] });
    latestStream().emit("resumePositionChanged", 3, { itemId: "item-2", position: { positionSeconds: 15, durationSeconds: 60 } });
    await flush();
    expect(badges()).toEqual(["Opening night: ", "clip 2: favorite 25%", "clip 3: thumb_down", "clip 2: favorite 25%"]);

    latestStream().emit("resumePositionsCleared", 4, { itemIds: ["item-2"] });
    await flush();
    expect(badges()).toEqual(["Opening night: ", "clip 2: favorite", "clip 3: thumb_down", "clip 2: favorite"]);

    server.on("POST", "/api/library/items", () =>
      json({
        items: [
          testItemResponse({ id: "item-1", isFavorite: true, resumePosition: { positionSeconds: 30, durationSeconds: 60 } }),
          testItemResponse({ id: "item-2" }),
          testItemResponse({ id: "item-3", isBlacklisted: true })
        ]
      })
    );
    latestStream().emit("resyncRequired", 5, {});
    await waitFor(() => expect(badges()).toEqual(["Opening night: favorite 50%", "clip 2: ", "clip 3: thumb_down", "clip 2: "]));
  });

  it("keeps the tiles' moves under way, and the scroll as it is, as an item event changes only what the tiles show, writing the scroll only to move it", async () => {
    const { services } = await mountQueue(12, null, { sizes: [SQUARE] });
    layOutTiles();
    services.store.moveInQueue([services.store.queue.peek()[5]!.key], 0);
    await flush();
    const running = moves();
    const element = scroller();
    const scrollTop = Object.getOwnPropertyDescriptor(Element.prototype, "scrollTop")!;
    const written: number[] = [];
    Object.defineProperty(element, "scrollTop", {
      configurable: true,
      get: () => scrollTop.get!.call(element),
      set: (top: number) => {
        written.push(top);
        scrollTop.set!.call(element, top);
      }
    });

    services.store.takeItemStates(new Map([["item-3", { isFavorite: true }]]));
    await flush();
    expect([running.size > 0, moves(), written, tile("clip 3").querySelector(".tile-grid-tile-badge-icon")?.textContent]).toEqual([true, running, [], "favorite"]);

    // An entry joining at the end lays the tiles out again, leaving the view where it is, so the scroll isn't written.
    services.store.addToQueue([{ item: item(13), thumbnailVersion: "v-item-13", hasThumbnail: true, thumbnailSize: SQUARE }], "end");
    await flush();
    expect([tiles().length, written]).toEqual([13, []]);
  });
});

describe("the queue's zoom", () => {
  it("zooms the row height its rows aim for with Ctrl+scroll, kept on this device apart from the Library's, after a page refresh", async () => {
    // Video-shaped tiles, three to a row at 160 px and two at 213, and one more in a last row at the height the rows
    // aim for.
    await mountQueue(7, 0);
    const lastRow = () => gridRows(gridHost()).at(-1)!.height;
    expect(lastRow()).toBe(160);

    await zoomInThreeNotches();
    expect(lastRow()).toBe(213);
    expect([localStorage.getItem("rr_device.queue.rowHeight"), localStorage.getItem("rr_device.library.rowHeight")]).toEqual(["213", null]);

    resetPage();
    localStorage.setItem("rr_device.queue.rowHeight", "213");
    await mountQueue(7, 0);
    expect(lastRow()).toBe(213);
  });
});

describe("the Queue tab's tiles moving", () => {
  it("moves each tile that stays from where it showed to its new place and fades in a tile that joins, as a copy is queued after the playing entry", async () => {
    const { services } = await mountQueue(12, 0);
    layOutTiles();

    services.store.addToQueue([{ item: item(20), thumbnailVersion: null }], { before: services.store.queue.peek()[1]!.key });
    await flush();
    const shown = moves();

    // Three videos to a row, 265, 265, and 262 px wide, 2 px apart: clip 2 moves from the second place, 267 px in, to the
    // third, 534 px in, and from 265 px wide to 262.
    expect([shown.get("Opening night"), shown.get("clip 20"), shown.get("clip 2")]).toEqual([undefined, ["opacity 0"], [`translate(-267px, 0px) scale(${265 / 262}, 1)`]]);
  });

  it("keeps the first tile in view where it shows as the oldest entries leave, so the tiles the user looks at stay put", async () => {
    const { services } = await mountQueue(200, 150);
    layOutTiles();
    const first = tiles().find((element) => {
      const box = element.getBoundingClientRect();
      return box.bottom > 0 && box.top < VIEWPORT;
    })!;
    const top = first.getBoundingClientRect().top;

    services.store.removeFromQueue(services.store.queue.peek().slice(0, 3).map((entry) => entry.key));
    await flush();
    expect(first.getBoundingClientRect().top).toBe(top);
  });

  it("moves nothing while the user prefers less motion", async () => {
    stubReducedMotion();
    const { services } = await mountQueue(12, 0);
    layOutTiles();

    services.store.addToQueue([{ item: item(20), thumbnailVersion: null }], { before: services.store.queue.peek()[1]!.key });
    await flush();
    expect(moves()).toEqual(new Map());
  });
});

describe("dragging the queue's tiles", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  /** A point below the grid's view, off the grid. */
  const OFF_GRID = { x: 400, y: VIEWPORT + 100 };

  /** Twelve entries' thumbnail sizes: all square, so the tiles that stay lay out alike, but the second's, a portrait one. */
  const ONE_PORTRAIT = Array.from({ length: 12 }, (_, index) => (index === 1 ? PORTRAIT : SQUARE));

  async function moveTo(at: { x: number; y: number }): Promise<void> {
    fireEvent.pointerMove(document, { pointerId: 1, pointerType: "mouse", clientX: at.x, clientY: at.y });
    await flush();
  }

  /**
   * Presses a mouse on the tile `name` and moves it past the start distance, lifting it, then off the grid, where the
   * grid shows the tiles that stay as the landing is found on them, without letting go.
   */
  async function lift(name: string): Promise<void> {
    const at = pointOver(name, "left");
    fireEvent.pointerDown(tile(name), { pointerId: 1, pointerType: "mouse", isPrimary: true, button: 0, clientX: at.x, clientY: at.y });
    await moveTo({ x: at.x + 10, y: at.y });
    await moveTo(OFF_GRID);
  }

  /** Lets go at `at`, with the click a browser sends, and lets the page render. */
  async function dropAt(at: { x: number; y: number }): Promise<void> {
    fireEvent.pointerUp(document, { pointerId: 1, pointerType: "mouse", button: 0, clientX: at.x, clientY: at.y });
    fireEvent.click(gridHost());
    await flush();
  }

  /** What the dragged copy's badge shows, the count of files it carries or the remove icon's name, or null with none. */
  function badge(): string | null {
    return dragCopy()!.querySelector(".tile-drag-badge")?.textContent ?? null;
  }

  /** Whether the dragged copy's badge shows the remove icon. */
  function removeShown(): boolean {
    return badge() === "remove_from_queue";
  }

  /** The tiles' names in queue order, `moved` taken out and put back before `before`. */
  function namesWith(moved: readonly string[], before: string): string[] {
    const rest = tiles().map(nameOf).filter((name) => name !== "" && !moved.includes(name));
    rest.splice(rest.indexOf(before), 0, ...moved);
    return rest;
  }

  it("lifts a dragged tile out of the grid, opens a gap its shape at its row's height where it would land, and moves it there on a drop, playing nothing", async () => {
    const { services, server } = await mountQueue(12, null, { sizes: ONE_PORTRAIT });
    layOutTiles();
    const names = tiles().map(nameOf);

    await lift("clip 2");
    expect([gridOrder(), dragCopy() !== null]).toEqual([names.filter((name) => name !== "clip 2"), true]);
    const over = pointOver("clip 5", "right");
    await moveTo(over);
    const gap = gapTile()!;
    // One tile's copy shows no count.
    expect([gridOrder(), badge()]).toEqual([["Opening night", "clip 3", "clip 4", "clip 5", "gap", ...names.slice(5)], null]);
    expect([parseFloat(gap.style.width) / parseFloat(gap.style.height), gap.style.height]).toEqual([
      expect.closeTo(PORTRAIT.width / PORTRAIT.height, 2),
      tile("clip 5").style.height
    ]);

    await dropAt(over);
    expect([queued(services).slice(0, 6), gridOrder(), dragCopy(), server.sessionStarts("item-2")]).toEqual([
      ["item-1", "item-3", "item-4", "item-5", "item-2", "item-6"],
      ["Opening night", "clip 3", "clip 4", "clip 5", "clip 2", ...names.slice(5)],
      null,
      []
    ]);
  });

  it("slides the tiles apart for the gap, and lands a dropped tile in the gap's place, rather than fading it in", async () => {
    const { services } = await mountQueue(12, null, { sizes: [SQUARE] });
    layOutTiles();
    await lift("clip 8");
    const over = pointOver("clip 2", "right");
    await moveTo(over);
    const gap = gapTile()!.getBoundingClientRect();
    // Five square tiles to a row, 158 px wide and 2 px apart: clip 3 moves a place right, from 320 px in to 480.
    expect(moves().get("clip 3")).toEqual(["translate(-160px, 0px) scale(1, 1)"]);

    await dropAt(over);
    expect([queued(services).slice(0, 3), tile("clip 8").getBoundingClientRect(), moves().get("clip 8")]).toEqual([["item-1", "item-2", "item-8"], gap, undefined]);
  });

  it("moves no tile for the gap or the drop while the user prefers less motion", async () => {
    stubReducedMotion();
    await mountQueue(12, null, { sizes: [SQUARE] });
    layOutTiles();

    await lift("clip 3");
    await moveTo(pointOver("clip 6", "right"));
    expect([gridOrder().includes("gap"), moves()]).toEqual([true, new Map()]);
    await dropAt(pointOver("clip 6", "right"));
    expect(moves()).toEqual(new Map());
  });

  it("drags the selection as one block in queue order from a selected tile, and an unselected tile alone, the selection staying", async () => {
    const { services } = await mountQueue(12, null, { sizes: [SQUARE] });
    layOutTiles();
    await clickWith(check("clip 8"), {});
    await clickWith(tile("clip 3"), {});

    await lift("clip 8");
    expect([gridOrder().includes("clip 3"), gridOrder().includes("clip 8")]).toEqual([false, false]);
    const over = pointOver("Opening night", "right");
    const expected = namesWith(["clip 3", "clip 8"], "clip 2");
    await moveTo(over);
    expect(badge()).toBe("2");
    await dropAt(over);
    expect([tiles().map(nameOf), queued(services).slice(0, 4), selectedTiles()]).toEqual([
      expected,
      ["item-1", "item-3", "item-8", "item-2"],
      ["clip 3", "clip 8"]
    ]);

    await lift("clip 5");
    expect([gridOrder().includes("clip 3"), gridOrder().includes("clip 5")]).toEqual([true, false]);
    await moveTo(pointOver("clip 2", "left"));
    expect(badge()).toBeNull();
    await dropAt(pointOver("clip 2", "left"));
    expect([queued(services).slice(0, 5), selectedTiles()]).toEqual([["item-1", "item-3", "item-8", "item-5", "item-2"], ["clip 3", "clip 8"]]);
  });

  it("puts the tiles back as they were when the browser cancels the drag, moving and removing nothing, off the grid too", async () => {
    const { services } = await mountQueue(12, null, { sizes: [SQUARE] });
    layOutTiles();
    const before = queued(services);
    const names = tiles().map(nameOf);

    await lift("clip 4");
    await moveTo(pointOver("clip 9", "right"));
    fireEvent.pointerCancel(document, { pointerId: 1, pointerType: "mouse" });
    await flush();
    expect([queued(services), tiles().map(nameOf), dragCopy()]).toEqual([before, names, null]);

    await lift("clip 4");
    expect(removeShown()).toBe(true);
    fireEvent.pointerCancel(document, { pointerId: 1, pointerType: "mouse" });
    await flush();
    expect([queued(services), tiles().map(nameOf), dragCopy()]).toEqual([before, names, null]);
  });

  it("takes the dragged tiles out of the queue on a drop off the grid, its copy's badge showing the remove icon while it's off, in place of the count, with no popup", async () => {
    const { services } = await mountQueue(12, null, { sizes: [SQUARE] });
    layOutTiles();

    await lift("clip 2");
    expect(removeShown()).toBe(true);
    await moveTo(pointOver("clip 5", "right"));
    expect(removeShown()).toBe(false);
    await moveTo(OFF_GRID);
    expect(removeShown()).toBe(true);
    await dropAt(OFF_GRID);
    expect([queued(services).slice(0, 3), queued(services).length, gridOrder().includes("clip 2"), popupsShown()]).toEqual([["item-1", "item-3", "item-4"], 11, false, []]);

    await clickWith(check("clip 4"), {});
    await clickWith(tile("clip 6"), {});
    await lift("clip 6");
    expect(badge()).toBe("remove_from_queue");
    await moveTo(pointOver("clip 8", "right"));
    expect(badge()).toBe("2");
    await moveTo(OFF_GRID);
    expect(badge()).toBe("remove_from_queue");
    await dropAt(OFF_GRID);
    expect([queued(services).slice(0, 4), selecting()]).toEqual([["item-1", "item-3", "item-5", "item-7"], false]);
  });

  it("lands a pick dragged up into the queue there, as an ordinary entry", async () => {
    const { services } = await mountQueue(12, null, { sizes: [SQUARE], picks: 4 });
    layOutTiles();

    await lift("clip 11");
    const over = pointOver("clip 3", "right");
    await moveTo(over);
    await dropAt(over);
    expect([queued(services).slice(0, 5), withDice()]).toEqual([["item-1", "item-2", "item-3", "item-11", "item-4"], ["clip 9", "clip 10", "clip 12"]]);
  });

  it("opens the gap over the picks at the queue's end, just before them, and lands a tile dropped there", async () => {
    const { services } = await mountQueue(12, null, { sizes: [SQUARE], picks: 4 });
    layOutTiles();

    await lift("clip 2");
    const over = pointOver("clip 11", "right");
    await moveTo(over);
    expect(gridOrder().slice(6, 9)).toEqual(["clip 8", "gap", "clip 9"]);
    await dropAt(over);
    expect([queued(services).slice(6, 9), withDice()]).toEqual([["item-8", "item-2", "item-9"], ["clip 9", "clip 10", "clip 11", "clip 12"]]);
  });

  it("adds no pick while a tile drags, and the pick answered meanwhile joins once it drops", async () => {
    // Twelve entries, the first playing, leave one pick to make.
    keepSetting("playback.pickAhead", 12);
    const { services, server } = await mountQueue(12, 0, { sizes: [SQUARE], connect: true });
    layOutTiles();
    server.on("POST", "/api/random/ahead", () => picksAheadAnswer([item(20)]));
    const release = server.hold("POST", "/api/random/ahead");
    services.store.setAutoplay(true);
    await flush();

    await lift("clip 2");
    const over = pointOver("clip 5", "right");
    await moveTo(over);
    release();
    await flush();
    await flush();
    expect([server.requests("POST", "/api/random/ahead").length, queued(services).length]).toEqual([1, 12]);

    await dropAt(over);
    await waitFor(() => expect(withDice()).toEqual(["clip 20"]));
  });

  it("fills picks again once the browser cancels a tile's drag", async () => {
    keepSetting("playback.pickAhead", 12);
    const { services, server } = await mountQueue(12, 0, { sizes: [SQUARE], connect: true });
    layOutTiles();
    server.on("POST", "/api/random/ahead", () => picksAheadAnswer([item(20)]));

    await lift("clip 4");
    fireEvent.pointerCancel(document, { pointerId: 1, pointerType: "mouse" });
    await flush();
    services.store.setAutoplay(true);
    await waitFor(() => expect(withDice()).toEqual(["clip 20"]));
  });

  it("takes a pick dragged off the grid out of the queue", async () => {
    const { services } = await mountQueue(12, null, { sizes: [SQUARE], picks: 4 });
    layOutTiles();

    await lift("clip 10");
    await dropAt(OFF_GRID);
    expect([queued(services).includes("item-10"), withDice()]).toEqual([false, ["clip 9", "clip 11", "clip 12"]]);
  });

  it("lands a lone entry dragged off the grid and back where it was, the gap opening in the grid it left empty, which says nothing meanwhile", async () => {
    const { services } = await mountQueue(1, null, { sizes: [SQUARE] });
    layOutTiles();
    const saysEmpty = () => document.querySelector<HTMLElement>(".queue-empty")?.hidden === false;

    await lift("Opening night");
    expect([gridOrder(), saysEmpty(), removeShown()]).toEqual([[], false, true]);
    const over = { x: 100, y: 100 };
    await moveTo(over);
    expect([gridOrder(), saysEmpty(), removeShown()]).toEqual([["gap"], false, false]);
    await dropAt(over);
    expect([queued(services), gridOrder(), saysEmpty()]).toEqual([["item-1"], ["Opening night"], false]);
  });

  it("stops the playing tile dragged off the grid, as Stop does, keeping the queue's place, so Play plays the entry after it", async () => {
    const { services } = await mountQueue(12, 1, { sizes: [SQUARE] });
    layOutTiles();

    await lift("clip 2");
    await dropAt(OFF_GRID);
    expect([queued(services).slice(0, 3), services.store.current.peek(), video().style.display]).toEqual([["item-1", "item-3", "item-4"], null, "none"]);
    await click(document.getElementById("play-btn")!);
    await waitFor(() => expect(video().src).toBe(mediaUrl(3)));
  });

  it("keeps the gap before the same tile as entries leave the queue under a pointer held still, and finds it again under the pointer once that tile leaves", async () => {
    const { services } = await mountQueue(12, null, { sizes: [SQUARE] });
    layOutTiles();
    const keyOf = (id: string) => services.store.queue.peek().find((entry) => entry.item.itemId === id)!.key;

    await lift("clip 9");
    const over = pointOver("clip 5", "right");
    await moveTo(over);
    expect(gridOrder().slice(4, 7)).toEqual(["clip 5", "gap", "clip 6"]);
    services.store.removeFromQueue([keyOf("item-1"), keyOf("item-2")]);
    await flush();
    expect(gridOrder().slice(2, 5)).toEqual(["clip 5", "gap", "clip 6"]);

    services.store.removeFromQueue([keyOf("item-6")]);
    await flush();
    // The pointer is over the fifth tile that stays, as before the first two left, which is now clip 8.
    expect(gridOrder().slice(4, 7)).toEqual(["clip 8", "gap", "clip 10"]);
    await dropAt(over);
    expect(queued(services).slice(3, 7)).toEqual(["item-7", "item-8", "item-9", "item-10"]);
  });

  it("scrolls the grid while the pointer holds near its edge, the gap following what scrolls under it", async () => {
    await mountQueue(200, null, { sizes: [SQUARE] });
    layOutTiles();

    await lift("clip 2");
    const near = { x: 100, y: VIEWPORT - 5 };
    await moveTo(near);
    const first = gridOrder().indexOf("gap");
    for (let frame = 0; frame < 10; frame++) {
      await nextFrame();
    }
    expect([scroller().scrollTop > 0, gridOrder().indexOf("gap") > first]).toEqual([true, true]);
    fireEvent.pointerCancel(document, { pointerId: 1, pointerType: "mouse" });
    await flush();
  });

  it("finds the landing again as the grid scrolls under a pointer held still, by the wheel too, the gap staying under the pointer", async () => {
    await mountQueue(200, null, { sizes: [SQUARE] });
    layOutTiles();
    await lift("clip 2");
    const held = { x: 100, y: 300 };
    await moveTo(held);

    await scrollGridTo(800);
    await nextFrame();
    const gap = gapTile()!.getBoundingClientRect();
    expect([gap.top <= held.y, gap.bottom >= held.y]).toEqual([true, true]);
    fireEvent.pointerCancel(document, { pointerId: 1, pointerType: "mouse" });
    await flush();
  });

  it("keeps the tiles in view where they are as the gap leaves a partly hidden top row, rather than following the gap", async () => {
    await mountQueue(200, null, { sizes: [SQUARE] });
    layOutTiles();
    await scrollGridTo(rowOf("clip 31").top + 60);
    await lift("clip 40");
    // Over the first tile of the top row, 60 px of which is hidden, below the band that scrolls the grid.
    await moveTo({ x: pointOver("clip 31", "left").x, y: 70 });
    expect(gridOrder()[gridOrder().indexOf("gap") + 1]).toBe("clip 31");
    const scrollTop = scroller().scrollTop;

    const below = pointOver("clip 38", "left");
    await moveTo(below);
    const order = gridOrder();
    await moveTo({ x: below.x + 1, y: below.y });
    expect([scroller().scrollTop, gridOrder()]).toEqual([scrollTop, order]);
    fireEvent.pointerCancel(document, { pointerId: 1, pointerType: "mouse" });
    await flush();
  });

  it("keeps the first tile in view where it is, rather than the gap, as Show movie posters reshapes the tiles while the gap starts a partly hidden top row", async () => {
    const { services } = await mountQueue(200, null, { sizes: [SQUARE] });
    services.library.setMoviePosters(false);
    await flush();
    // The first file's poster, which once it shows ends the gap's row with the gap and starts the next with clip 31.
    const poster = { version: "p", width: 500, height: 750 };
    services.store.takePictures(new Map([["item-1", { thumbnailVersion: "v-item-1", hasThumbnail: true, thumbnailSize: SQUARE, poster }]]));
    await flush();
    layOutTiles();
    await scrollGridTo(rowOf("clip 31").top + 60);
    await lift("clip 40");
    await moveTo({ x: pointOver("clip 31", "left").x, y: 70 });
    const gapRowTop = () => gridRowOf(gridHost(), gapTile()!).top;
    expect([gridOrder()[gridOrder().indexOf("gap") + 1], gapRowTop() === rowOf("clip 31").top, scroller().scrollTop - gapRowTop()]).toEqual(["clip 31", true, 60]);

    // Read as the tiles reshape, before the drag's next frame finds the landing again under the pointer.
    services.library.setMoviePosters(true);
    expect([gapRowTop() < rowOf("clip 31").top, scroller().scrollTop - rowOf("clip 31").top]).toEqual([true, 60]);
    fireEvent.pointerCancel(document, { pointerId: 1, pointerType: "mouse" });
    await flush();
  });

  it("doesn't zoom while a tile drags, and zooms again once it drops", async () => {
    const { services } = await mountQueue(12, null, { sizes: [SQUARE] });
    layOutTiles();
    const height = services.queueTab.rowHeight();

    await lift("clip 2");
    await moveTo(pointOver("clip 5", "right"));
    await zoomInThreeNotches();
    expect(services.queueTab.rowHeight()).toBe(height);
    await dropAt(pointOver("clip 5", "right"));

    await zoomInThreeNotches();
    expect(services.queueTab.rowHeight()).toBeGreaterThan(height);
  });

  describe("by touch", () => {
    /** Where each finger goes down: over the first tile. */
    function fingerDown(name: string): { x: number; y: number } {
      const at = pointOver(name, "left");
      fireEvent.pointerDown(tile(name), { pointerId: 1, pointerType: "touch", isPrimary: true, button: 0, clientX: at.x, clientY: at.y });
      return at;
    }

    function fingerTo(at: { x: number; y: number }): void {
      fireEvent.pointerMove(document, { pointerId: 1, pointerType: "touch", clientX: at.x, clientY: at.y });
    }

    /** A finger's move over the grid as the browser sends it to scroll: answers whether the scroll goes ahead. */
    function scrolls(): boolean {
      const target = scroller();
      const touches = [new Touch({ identifier: 1, target, clientX: 50, clientY: 70 })];
      const event = new TouchEvent("touchmove", { bubbles: true, cancelable: true, touches, changedTouches: touches });
      target.dispatchEvent(event);
      return !event.defaultPrevented;
    }

    it("lifts a tile on a finger's move after it rests for Drag hold, the grid not scrolling", async () => {
      keepSetting(DRAG_HOLD_KEY, 300);
      await mountQueue(12, null, { sizes: [SQUARE] });
      layOutTiles();
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

      const at = fingerDown("clip 2");
      await vi.advanceTimersByTimeAsync(299);
      expect([scrolls(), dragCopy()]).toEqual([true, null]);
      await vi.advanceTimersByTimeAsync(1);
      expect(scrolls()).toBe(false);
      fingerTo({ x: at.x, y: at.y + 10 });
      await vi.advanceTimersByTimeAsync(0);
      expect([dragCopy() !== null, gridOrder().includes("clip 2")]).toEqual([true, false]);
      fireEvent.pointerCancel(document, { pointerId: 1, pointerType: "touch" });
    });

    it("lifts a tile on a finger's move after a long press opens its menu, which closes", async () => {
      keepSetting(MENU_HOLD_KEY, 500);
      keepSetting(DRAG_HOLD_KEY, 1000);
      const { services } = await mountQueue(12, null, { sizes: [SQUARE] });
      layOutTiles();
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

      const at = fingerDown("clip 2");
      await vi.advanceTimersByTimeAsync(500);
      expect(contextMenuShown()).not.toBeNull();
      fingerTo({ x: at.x, y: at.y + 10 });
      await vi.advanceTimersByTimeAsync(0);
      expect([contextMenuShown(), dragCopy() !== null, services.queueTab.ringedKey.peek()]).toEqual([null, true, null]);
      fireEvent.pointerCancel(document, { pointerId: 1, pointerType: "touch" });
    });
  });
});

describe("the Queue tab's tile menu", () => {
  it("opens on a right-click on a tile, ringing it, with Select, Play next, Add to queue, and Remove from queue, the playing tile's too", async () => {
    await mountQueue(4, 1);

    const menu = await tileMenu("clip 3");
    expect(menuLabels(menu)).toEqual(new Set(["Select", "Play next", "Add to queue", "Remove from queue"]));
    expect(ringed("clip 3")).toBe(true);
    await pressOutside();
    expect([contextMenuShown(), ringed("clip 3")]).toEqual([null, false]);

    expect(menuLabels(await tileMenu("clip 2"))).toEqual(new Set(["Select", "Play next", "Add to queue", "Remove from queue"]));
  });

  it("opens on a long press on a tile, without playing it", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { server } = await mountQueue(3, 0);

    await fingerPress(tile("clip 3"), 500);
    expect(menuLabels(contextMenuShown()!)).toContain("Play next");
    expect(server.sessionStarts("item-3")).toEqual([]);
  });

  it("takes the entry out with Remove from queue", async () => {
    const { services } = await mountQueue(4, 1);

    await click(menuItemIn(await tileMenu("clip 3"), "Remove from queue"));
    await click(menuItemIn(await tileMenu("Opening night"), "Remove from queue"));

    expect(shownTiles()).toEqual(["clip 2 (playing)", "clip 4 (upcoming)"]);
    expect([queued(services), video().src]).toEqual([["item-2", "item-4"], mediaUrl(2)]);
  });

  it("takes the playing entry out with Remove from queue, which stops it, keeping the queue's place, so Play plays the entry after it", async () => {
    const { services, server } = await mountQueue(4, 1);

    await click(menuItemIn(await tileMenu("clip 2"), "Remove from queue"));
    expect(shownTiles()).toEqual(["Opening night (played)", "clip 3 (upcoming)", "clip 4 (upcoming)"]);
    expect([services.store.current.peek(), video().style.display]).toEqual([null, "none"]);

    await click(document.getElementById("play-btn")!);
    await waitFor(() => expect(video().src).toBe(mediaUrl(3)));
    expect(shownTiles()).toEqual(["Opening night (played)", "clip 3 (playing)", "clip 4 (upcoming)"]);
    expect(server.sessionStarts("item-2")).toHaveLength(1);
  });

  it("queues a copy of the entry right after the playing entry with Play next, and at the end with Add to queue, each saying so", async () => {
    const { services } = await mountQueue(4, 1);

    await click(menuItemIn(await tileMenu("clip 4"), "Play next"));
    expect(queued(services)).toEqual(["item-1", "item-2", "item-4", "item-3", "item-4"]);
    expect(popupsShown()).toContain(playNextDone(1));

    await click(menuItemIn(await tileMenu("Opening night"), "Add to queue"));
    expect(queued(services)).toEqual(["item-1", "item-2", "item-4", "item-3", "item-4", "item-1"]);
    expect(popupsShown()).toContain(addToQueueDone(1));
    expect(new Set(services.store.queue.peek().map((entry) => entry.key)).size).toBe(6);
  });

  it("moves a pick out of the picks with Play next, right after the playing entry, and with Add to queue, to the end before the other picks, asking nothing, and takes it out with Remove from queue", async () => {
    const { services } = await mountQueue(5, 0, { picks: 3 });
    expect(menuLabels(await tileMenu("clip 4"))).toEqual(new Set(["Select", "Play next", "Add to queue", "Remove from queue"]));

    await click(menuItemIn(contextMenuShown()!, "Play next"));
    expect([queued(services), withDice(), document.querySelector("dialog[open]")]).toEqual([["item-1", "item-4", "item-2", "item-3", "item-5"], ["clip 3", "clip 5"], null]);
    expect(popupsShown()).toContain(playNextDone(1));

    await click(menuItemIn(await tileMenu("clip 5"), "Add to queue"));
    expect([queued(services), withDice()]).toEqual([["item-1", "item-4", "item-2", "item-5", "item-3"], ["clip 3"]]);
    expect(popupsShown()).toContain(addToQueueDone(1));

    await click(menuItemIn(await tileMenu("clip 3"), "Remove from queue"));
    expect([queued(services), withDice()]).toEqual([["item-1", "item-4", "item-2", "item-5"], []]);
  });

  it("plays a tapped pick where it is, the picks before it becoming ordinary", async () => {
    const { services } = await mountQueue(5, 0, { picks: 3 });

    await click(tile("clip 4"));
    await waitFor(() => expect(video().src).toBe(mediaUrl(4)));
    expect([queued(services), withDice(), services.store.queueIndex.peek()]).toEqual([["item-1", "item-2", "item-3", "item-4", "item-5"], ["clip 5"], 3]);
  });

  it("closes once its entry leaves the queue", async () => {
    await mountQueue(4, 1, { connect: true });
    await tileMenu("clip 4");

    latestStream().emit("itemsRemoved", 1, { itemIds: ["item-4"] });
    await flush();

    expect(contextMenuShown()).toBeNull();
    expect(tiles().some((element) => element.classList.contains(MENU_RING_CLASS))).toBe(false);
  });
});

describe("the queue's limit in the Queue tab", () => {
  /** Play next's and Add to queue's labels in `menu`, each disabled one with its reason. */
  function queueing(menu: HTMLElement): string[] {
    return QUEUE_ACTIONS.map((action) => {
      const button = menuItemIn(menu, action.label);
      return button.disabled ? `${action.label} (${button.title})` : action.label;
    });
  }
  const reasoned = (reason: string | null) => QUEUE_ACTIONS.map((action) => (reason ? `${action.label} (${reason})` : action.label));

  it("disables Play next and Add to queue in a tile's menu and Queue actions for more files than the queue has room for, saying how many fit", async () => {
    const { services } = await mountQueue(STARTING_QUEUE_LIMIT - 1, 0);

    expect(queueing(await tileMenu("clip 2"))).toEqual(reasoned(null));
    await pressOutside();
    await click(check("clip 2"));
    await click(check("clip 3"));
    expect(queueing(await tileMenu("clip 2"))).toEqual(reasoned(roomReason(2, 1)));
    await pressOutside();
    expect(queueing(await openActions())).toEqual(reasoned(roomReason(2, 1)));
    await pressOutside();

    services.store.addToQueue([{ item: item(STARTING_QUEUE_LIMIT), thumbnailVersion: null }], "end");
    await flush();
    expect(queueing(await openActions())).toEqual(reasoned(QUEUE_FULL));
    await pressOutside();
    await click(check("clip 2"));
    await click(check("clip 3"));
    expect(queueing(await tileMenu("clip 4"))).toEqual(reasoned(QUEUE_FULL));
  });

  it("opens the Queue is full dialog in place of queueing from a tile's menu once the queue has filled while it was open", async () => {
    const { services } = await mountQueue(4, 1);
    const menu = await tileMenu("clip 3");

    services.store.addToQueue(Array.from({ length: STARTING_QUEUE_LIMIT - 4 }, (_, index) => ({ item: item(index + 5), thumbnailVersion: null })), "end");
    await flush();
    await click(menuItemIn(menu, "Play next"));

    expect([services.queueFull.shown.peek(), queued(services).length]).toEqual([true, STARTING_QUEUE_LIMIT]);
  });
});

describe("the Queue tab's selection", () => {
  it("starts with a tile's check, then a tap on a tile selects it or takes it out rather than playing it, and ends with the last one taken out", async () => {
    const { server } = await mountQueue(4, 1);
    expect([selecting(), selectionCount()]).toEqual([false, formatSelectionCount(0, 4)]);

    await click(check("clip 3"));
    expect([selecting(), selectedTiles(), check("clip 3").title]).toEqual([true, ["clip 3"], "Deselect"]);
    await click(tile("clip 4"));
    expect([selectedTiles(), selectionCount()]).toEqual([["clip 3", "clip 4"], formatSelectionCount(2, 4)]);
    await click(tile("clip 3"));
    await click(tile("clip 4"));
    expect([selecting(), selectedTiles()]).toEqual([false, []]);
    expect(server.sessionStarts("item-4")).toEqual([]);

    await click(tile("clip 4"));
    await waitFor(() => expect(video().src).toBe(mediaUrl(4)));
  });

  it("starts with a Ctrl or Cmd+click, which also takes a tile out, and adds the range to a tile with a Shift+click", async () => {
    await mountQueue(5, 0);

    await clickWith(tile("clip 2"), { ctrlKey: true });
    await clickWith(tile("clip 4"), { shiftKey: true });
    expect(selectedTiles()).toEqual(["clip 2", "clip 3", "clip 4"]);
    await clickWith(tile("clip 3"), { metaKey: true });
    expect(selectedTiles()).toEqual(["clip 2", "clip 4"]);
    expect(video().src).toBe(mediaUrl(1));
  });

  it("starts with Select in an unselected tile's menu, which acts on that tile alone, ringing it, and leaves the selection", async () => {
    await mountQueue(4, 0);

    await click(menuItemIn(await tileMenu("clip 2"), "Select"));
    expect([selecting(), selectedTiles()]).toEqual([true, ["clip 2"]]);

    const menu = await tileMenu("clip 4");
    expect([menuLabels(menu).has("Select"), ringed("clip 4")]).toEqual([true, true]);
    await click(menuItemIn(menu, "Select"));
    expect(selectedTiles()).toEqual(["clip 2", "clip 4"]);

    await click(menuItemIn(await tileMenu("clip 3"), "Remove from queue"));
    expect(selectedTiles()).toEqual(["clip 2", "clip 4"]);
  });

  it("acts on the selection from a selected tile's menu: copies in queue order with Play next, and Remove from queue taking every selected entry out, the playing one included, which stops", async () => {
    const { services } = await mountQueue(5, 1);
    for (const name of ["clip 5", "Opening night", "clip 2"]) {
      await click(check(name));
    }

    const menu = await tileMenu("clip 5");
    expect([menuLabels(menu), ringed("clip 5")]).toEqual([new Set(["Play next", "Add to queue", "Remove from queue"]), false]);
    await click(menuItemIn(menu, "Play next"));
    expect(queued(services)).toEqual(["item-1", "item-2", "item-1", "item-2", "item-5", "item-3", "item-4", "item-5"]);
    expect(popupsShown()).toContain(playNextDone(3));

    await click(menuItemIn(await tileMenu("Opening night"), "Remove from queue"));
    expect([queued(services), services.store.current.peek()]).toEqual([["item-1", "item-2", "item-5", "item-3", "item-4"], null]);
    // Nothing before the playing entry stays, so the queue counts as not started.
    expect([selecting(), services.store.queueIndex.peek()]).toEqual([false, -1]);
  });

  it("copies the selection's ordinary entries and moves its picks with Play next, as one block in queue order", async () => {
    const { services } = await mountQueue(6, 0, { picks: 3 });
    await click(check("clip 5"));
    await click(check("clip 2"));

    await click(menuItemIn(await tileMenu("clip 5"), "Play next"));
    expect([queued(services), withDice(), document.querySelector("dialog[open]")]).toEqual([
      ["item-1", "item-2", "item-5", "item-2", "item-3", "item-4", "item-6"],
      ["clip 4", "clip 6"],
      null
    ]);
    expect(popupsShown()).toContain(playNextDone(2));
  });

  it("counts the selected tiles out of those queued in the bar, whose Queue actions acts on the selection, clears it, and clears the queue", async () => {
    const { services } = await mountQueue(4, 1);
    expect(menuLabels(await openActions())).toEqual(new Set(["Clear queue", "Auto scroll"]));
    await click(actionsButton());
    expect(actionsMenu().hidden).toBe(true);

    await click(check("clip 4"));
    await click(check("Opening night"));
    expect(selectionCount()).toBe(formatSelectionCount(2, 4));
    const menu = await openActions();
    expect(menuLabels(menu)).toEqual(new Set(["Play next", "Add to queue", "Remove from queue", "Clear selection", "Clear queue", "Auto scroll"]));
    await click(menuItemIn(menu, "Add to queue"));
    expect([queued(services), actionsMenu().hidden]).toEqual([["item-1", "item-2", "item-3", "item-4", "item-1", "item-4"], true]);
    expect(popupsShown()).toContain(addToQueueDone(2));

    await click(menuItemIn(await openActions(), "Clear selection"));
    expect([selecting(), selectedTiles(), selectionCount()]).toEqual([false, [], formatSelectionCount(0, 6)]);
  });

  it("lasts through another tab and the panel closing, which close its menus", async () => {
    await mountQueue(4, 0);
    await click(check("clip 3"));
    await openActions();

    await click(document.getElementById("panel-tab-library")!);
    await click(document.getElementById("panel-tab-queue")!);
    expect([selectedTiles(), actionsMenu().hidden]).toEqual([["clip 3"], true]);

    await click(within(panelElement()).getByRole("button", { name: "Close panel", hidden: true }));
    await openQueueTab();
    expect([selecting(), selectedTiles()]).toEqual([true, ["clip 3"]]);
  });

  it("ends when its last entries leave the queue, as their items leave the library", async () => {
    await mountQueue(4, 0, { connect: true });
    await click(check("clip 3"));
    await click(check("clip 4"));

    latestStream().emit("itemsRemoved", 1, { itemIds: ["item-3"] });
    await flush();
    expect([selecting(), selectedTiles()]).toEqual([true, ["clip 4"]]);
    latestStream().emit("itemsRemoved", 2, { itemIds: ["item-4"] });
    await flush();
    expect([selecting(), selectionCount()]).toEqual([false, formatSelectionCount(0, 2)]);
  });

});

describe("Auto scroll", () => {
  /** The smooth scrolls the grid is asked for, by their targets, each landing at once, as a smooth scroll ends. */
  function smoothScrolls(): number[] {
    const asked: number[] = [];
    vi.spyOn(Element.prototype, "scrollTo").mockImplementation(function (this: Element, options?: ScrollToOptions | number) {
      const top = typeof options === "object" ? (options.top ?? 0) : 0;
      if (typeof options === "object" && options.behavior === "smooth") {
        asked.push(top);
      }
      (this as HTMLElement).scrollTop = top;
      fireEvent.scroll(this);
    });
    return asked;
  }

  async function play(services: AppServices, index: number): Promise<void> {
    services.player.playEntry(services.store.queue.peek()[index]!.key);
    await waitFor(() => expect(video().src).toBe(mediaUrl(index + 1)));
    await flush();
  }

  function autoScrollItem(menu: HTMLElement): HTMLButtonElement {
    return menuItemIn(menu, "Auto scroll");
  }

  it("is on until this device turns it off from Queue actions, whose item shows a check while it's on, and stays off on the next start", async () => {
    await mountQueue(4, 1);
    expect(autoScrollItem(await openActions()).classList.contains(MENU_CHECKED_CLASS)).toBe(true);

    await click(autoScrollItem(actionsMenu()));
    expect(actionsMenu().hidden).toBe(true);
    expect(autoScrollItem(await openActions()).classList.contains(MENU_CHECKED_CLASS)).toBe(false);
    expect(localStorage.getItem("rr_device.queue.autoScroll")).toBe("false");

    resetPage();
    localStorage.setItem("rr_device.queue.autoScroll", "false");
    await mountQueue(4, 1);
    expect(autoScrollItem(await openActions()).classList.contains(MENU_CHECKED_CLASS)).toBe(false);
  });

  it("centers the playing tile's row smoothly as the playing entry changes, as near as the grid's ends let it, and at once as the tab opens", async () => {
    const { services } = await mountQueue(200, 120);
    expect(scroller().scrollTop).toBe(centeredOn("clip 121"));
    const asked = smoothScrolls();

    for (const index of [150, 1, 199]) {
      await play(services, index);
    }
    expect([asked, scroller().scrollTop]).toEqual([[centeredOn("clip 151"), centeredOn("clip 2"), centeredOn("clip 200")], centeredOn("clip 200")]);

    // Hidden, the tab moves nothing, and it opens on the playing tile's row.
    await click(document.getElementById("panel-tab-library")!);
    await play(services, 60);
    await click(document.getElementById("panel-tab-queue")!);
    expect([asked.length, scroller().scrollTop]).toEqual([3, centeredOn("clip 61")]);
  });

  it("centers the playing tile's row once a drag ends, rather than during it, when the playing entry changed during it", async () => {
    const { services } = await mountQueue(200, 120, { sizes: [SQUARE] });
    layOutTiles();
    const asked = smoothScrolls();
    const lifted = tiles().find((element) => element.getBoundingClientRect().top >= 0)!;
    const at = pointOver(lifted.title, "left");
    fireEvent.pointerDown(lifted, { pointerId: 1, pointerType: "mouse", isPrimary: true, button: 0, clientX: at.x, clientY: at.y });
    fireEvent.pointerMove(document, { pointerId: 1, pointerType: "mouse", clientX: at.x + 10, clientY: at.y });
    await flush();

    await play(services, 150);
    expect(asked).toEqual([]);
    fireEvent.pointerCancel(document, { pointerId: 1, pointerType: "mouse" });
    await flush();
    expect([asked.length, centersRowOf("clip 151", asked[0]!)]).toEqual([1, true]);
  });

  it("centers the playing tile's row once a drag ends, rather than during it, when Show movie posters moved the row during it", async () => {
    const { services } = await mountQueue(200, 150);
    services.library.setMoviePosters(false);
    await flush();
    const poster = { version: "p", width: 500, height: 750 };
    services.store.takePictures(
      new Map(Array.from({ length: 100 }, (_, index) => [`item-${index + 1}`, { thumbnailVersion: `v-item-${index + 1}`, hasThumbnail: true, poster }]))
    );
    await flush();
    layOutTiles();
    const asked = smoothScrolls();
    const lifted = tiles().find((element) => element.getBoundingClientRect().top >= 0)!;
    const at = pointOver(lifted.title, "left");
    fireEvent.pointerDown(lifted, { pointerId: 1, pointerType: "mouse", isPrimary: true, button: 0, clientX: at.x, clientY: at.y });
    fireEvent.pointerMove(document, { pointerId: 1, pointerType: "mouse", clientX: at.x + 10, clientY: at.y });
    await flush();
    const before = rowOf("clip 151").top;

    services.library.setMoviePosters(true);
    await flush();
    expect([rowOf("clip 151").top !== before, asked]).toEqual([true, []]);
    fireEvent.pointerCancel(document, { pointerId: 1, pointerType: "mouse" });
    await flush();
    expect([asked.length, centersRowOf("clip 151", asked[0]!)]).toEqual([1, true]);
  });

  it("centers at once while the user prefers less motion", async () => {
    stubReducedMotion();
    const { services } = await mountQueue(200, 120);
    const asked = smoothScrolls();

    await play(services, 150);
    expect([asked, scroller().scrollTop]).toEqual([[], centeredOn("clip 151")]);
  });

  it("leaves a grid the user scrolled alone as the queue's entries change, until the playing entry next changes", async () => {
    const { services } = await mountQueue(200, 120);
    const asked = smoothScrolls();
    await scrollGridTo(1000);

    services.store.addToQueue([{ item: item(201), thumbnailVersion: null }], "end");
    services.store.moveInQueue([services.store.queue.peek()[5]!.key], 0);
    await flush();
    expect([asked, scroller().scrollTop]).toEqual([[], 1000]);

    await play(services, 121);
    expect(asked).toEqual([centeredOn("clip 121")]);
  });

  it("leaves a grid the user scrolled alone as a layout that keeps the entries follows a change that moved the playing tile's row", async () => {
    const { services } = await mountQueue(200, 120);
    const asked = smoothScrolls();
    await scrollGridTo(1000);
    services.store.removeFromQueue(services.store.queue.peek().slice(0, 3).map((entry) => entry.key));
    await flush();

    // A picture's size arrives for an entry after the playing one, changing only the rows below its row.
    services.store.takePictures(new Map([["item-190", { thumbnailVersion: "v-item-190", hasThumbnail: true, thumbnailSize: PORTRAIT }]]));
    await flush();
    expect([asked, scroller().scrollTop]).toEqual([[], 1000]);
  });

  it("moves nothing as Stop ends playback, and the tab then opens at the queue's top, since Stop forgot its place", async () => {
    const { services } = await mountQueue(200, 120);
    const asked = smoothScrolls();
    const top = scroller().scrollTop;

    services.player.stop();
    await flush();
    expect([asked, scroller().scrollTop]).toEqual([[], top]);

    await click(document.getElementById("panel-tab-library")!);
    await click(document.getElementById("panel-tab-queue")!);
    expect([asked, scroller().scrollTop]).toEqual([[], 0]);
  });

  it("moves nothing as Play after Stop starts the entry that last played again, leaving the grid where the user scrolled it", async () => {
    const { services } = await mountQueue(200, 0);
    const asked = smoothScrolls();
    services.player.stop();
    await flush();
    await scrollGridTo(1000);

    await click(document.getElementById("play-btn")!);
    await waitFor(() => expect(services.store.current.peek()?.itemId).toBe("item-1"));
    await flush();
    expect([asked, scroller().scrollTop]).toEqual([[], 1000]);
  });

  it("centers a random pick's row again once its thumbnail's size arrives and changes the row, at the grid's end", async () => {
    const { services, server } = await mountQueue(200, 199);
    server.startsSessionsFor(item(201));
    server.on("POST", "/api/random", () => randomAnswer(item(201)));
    const release = server.hold("POST", "/api/library/items");
    const asked = smoothScrolls();

    void services.player.pickRandom();
    await waitFor(() => expect(video().src).toBe(mediaUrl(201)));
    await flush();
    // The grid's end: its last row, of clip 199 to 201, is 149 px tall, the rows 10,117 px in all.
    const first = 10117 - VIEWPORT;
    const height = rowOf("clip 201").height;
    expect(asked).toEqual([first]);

    server.on("POST", "/api/library/items", () =>
      json({
        items: [testItemResponse({ id: "item-201", hasThumbnail: true, thumbnailVersion: "v-201", thumbnailWidth: PORTRAIT.width, thumbnailHeight: PORTRAIT.height })]
      })
    );
    release();
    await waitFor(() => expect(aspect("clip 201")).toBeCloseTo(9 / 16, 1));
    await flush();
    // The portrait tile no longer fills its row, which becomes the last, at the height the rows aim for: the rows are
    // 10,128 px in all.
    expect(rowOf("clip 201").height).not.toBe(height);
    expect([asked, scroller().scrollTop]).toEqual([[first, 10128 - VIEWPORT], 10128 - VIEWPORT]);
  });

  it("centers the playing tile's row again as Show movie posters changes the movies' tiles before it", async () => {
    const { services } = await mountQueue(200, 150);
    services.library.setMoviePosters(false);
    await flush();
    const poster = { version: "p", width: 500, height: 750 };
    services.store.takePictures(
      new Map(Array.from({ length: 100 }, (_, index) => [`item-${index + 1}`, { thumbnailVersion: `v-item-${index + 1}`, hasThumbnail: true, poster }]))
    );
    await flush();
    const before = rowOf("clip 151").top;
    const asked = smoothScrolls();

    services.library.setMoviePosters(true);
    await flush();
    expect(rowOf("clip 151").top).not.toBe(before);
    expect([asked.length, centersRowOf("clip 151", asked[0]!)]).toEqual([1, true]);
  });

  it("centers the playing tile's row again once a zoom over the grid settles", async () => {
    await mountQueue(200, 120);
    const asked = smoothScrolls();

    await zoomInThreeNotches();
    expect([asked.at(-1) === scroller().scrollTop, centersRowOf("clip 121", scroller().scrollTop)]).toEqual([true, true]);
  });

  it("centers at once the first file to play since the page loaded, as a reload's reopen with the tab showing", async () => {
    const { services } = await mountQueue(200);
    expect(scroller().scrollTop).toBe(0);
    const asked = smoothScrolls();

    await play(services, 120);
    expect([asked, scroller().scrollTop]).toEqual([[], centeredOn("clip 121")]);

    await play(services, 150);
    expect(asked).toEqual([centeredOn("clip 151")]);
  });

  it("off, moves nothing as the playing entry changes, and the tab opens with the row before the playing tile's at its top", async () => {
    localStorage.setItem("rr_device.queue.autoScroll", "false");
    const { services } = await mountQueue(200, 120);
    const opening = rowOf("clip 121").previousTop;
    expect([scroller().scrollTop, opening > 0]).toEqual([opening, true]);
    const asked = smoothScrolls();

    await play(services, 150);
    expect([asked, scroller().scrollTop]).toEqual([[], opening]);
  });
});

describe("dragging Library tiles into the queue", () => {
  /** How far down the window the Queue subtab's grid starts. */
  const GRID_TOP = 100;
  /** A point over the grid, `y` pixels down the window. */
  const overGrid = (y: number) => ({ x: panelBox("right").left + 120, y });
  /** A point over the player, between the panels. */
  const OVER_PLAYER = { x: 700, y: 300 };
  /** A Library tile's portrait thumbnail, whose row would be 112 px tall. */
  const TILE_ROW_HEIGHT = 112;

  /** A Library item from 101 on, each a portrait video with its thumbnail. */
  function libraryRow(index: number) {
    return testItemResponse({
      id: `item-${index}`,
      fileName: `clip ${index}.mp4`,
      fullPath: `C:\\media\\clip ${index}.mp4`,
      durationSeconds: 60,
      hasThumbnail: true,
      thumbnailVersion: `v-${index}`,
      thumbnailWidth: PORTRAIT.width,
      thumbnailHeight: PORTRAIT.height
    });
  }

  /**
   * Mounts the page `width` px wide with the Library in the left panel and the Queue tab in the right, both open, or
   * `together` in the right panel, as a device starts, showing the Library, with a queue of `count` items as `mountQueue`
   * makes it, playing the entry at `playing`, and a Library of `tiles` items from 101 on, read in that order.
   */
  async function mountBoth(count: number, playing: number | null, tiles = 4, { width = 1400, together = false, row = libraryRow, picks = 0 } = {}) {
    setViewport({ width, height: 900 });
    stubLayoutSize(800, VIEWPORT);
    const first = firstLayout();
    keepPanelLayout(
      together
        ? { ...first, right: { ...first.right, open: true } }
        : {
            ...first,
            left: { ...first.left, tabs: ["library"], shown: "library", open: true },
            right: { ...first.right, tabs: first.right.tabs.filter((tab) => tab !== "library"), shown: "queue", open: true }
          }
    );
    const items = Array.from({ length: count }, (_, index) => item(index + 1));
    const rows = Array.from({ length: tiles }, (_, index) => row(101 + index));
    const server = new FakeServer().startsSessionsFor(...items);
    server.on("POST", "/api/library/query", () => json({ items: rows, totalCount: rows.length, searchBaselineCount: rows.length }));
    // As the server does: the named items, in the Library's order when a sort is asked for.
    server.on("POST", "/api/library/items", (call) => {
      const named = new Set<string>(call.body?.itemIds ?? []);
      return json({ items: rows.filter((row) => named.has(row.id)) });
    });
    const services = await mountWithServices(server, { connect: true });
    await pageReady(server);
    services.store.restoreQueue(
      items.map((entry) => ({ item: entry, thumbnailVersion: `v-${entry.itemId}`, hasThumbnail: true })),
      -1,
      picks
    );
    if (playing !== null) {
      services.player.playEntry(services.store.queue.peek()[playing]!.key);
      await waitFor(() => expect(video().src).toBe(mediaUrl(playing + 1)));
    }
    await waitFor(() => expect(tile(101)).not.toBeNull());
    await flush();
    layOut();
    return { services, server };
  }

  /** Where a panel on `side` sits: across the window as the overlay, or else 420 px wide at that side's edge. */
  function panelBox(side: string | undefined): DOMRect {
    if (document.getElementById("fullscreen-stage")!.dataset.panelMode === "overlay") {
      return new DOMRect(0, 0, window.innerWidth, 900);
    }
    return new DOMRect(side === "left" ? 0 : window.innerWidth - 420, 0, 420, 900);
  }

  /** Where the Queue subtab's grid sits in its panel while it shows. */
  function gridBox(): DOMRect {
    const panel = panelBox("right");
    return new DOMRect(panel.left, GRID_TOP, panel.width, VIEWPORT);
  }

  /**
   * Lays out, as happy-dom doesn't, each panel that shows, its tab row 16 px from its top, its 44 px tab icons and the
   * merged row's 1 px divider 4 px apart from 8 px in, the Queue subtab's grid and its view while they show, the queue's
   * tiles in the view as `queueTileBox` places them, and each Library tile 90 px wide and 160 tall.
   */
  function layOut(): void {
    const original = Element.prototype.getBoundingClientRect;
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      const element = this as HTMLElement;
      const inGrid = element.closest("#queue-grid") !== null;
      if (element.id === "queue-grid" || (inGrid && element.classList.contains("tile-grid-scroll"))) {
        return element.closest("[hidden]") ? new DOMRect() : gridBox();
      }
      if (inGrid && element.classList.contains("tile-grid-tile") && element.parentElement) {
        return queueTileBox(element, gridBox());
      }
      if (element.classList.contains("tile-grid-tile")) {
        return new DOMRect(20, 100, 90, 160);
      }
      const aside = element.closest<HTMLElement>("aside.panel");
      if (aside && !aside.hidden) {
        const box = panelBox(aside.dataset.side);
        if (element === aside) return box;
        if (element.classList.contains("panel-tablist")) return new DOMRect(box.left + 8, 16, box.width - 16, 44);
        const row = element.parentElement;
        if (row?.classList.contains("panel-tablist")) {
          let x = box.left + 8;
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

  function tile(index: number): HTMLElement | null {
    return document.querySelector<HTMLElement>(`.tile-grid-tile[data-item-id="item-${index}"]`);
  }

  /** The dragged copy of a tile, or null. */
  function copy(): HTMLElement | null {
    return document.querySelector<HTMLElement>(".tile-drag-ghost");
  }

  async function moveTo(at: { x: number; y: number }): Promise<void> {
    fireEvent.pointerMove(document, { pointerId: 1, pointerType: "mouse", clientX: at.x, clientY: at.y });
    await flush();
  }

  /** Presses a mouse on the tile and moves it past the start distance to `to`, without letting go. */
  async function lift(index: number, to: { x: number; y: number }): Promise<void> {
    fireEvent.pointerDown(tile(index)!, { pointerId: 1, pointerType: "mouse", isPrimary: true, button: 0, clientX: 65, clientY: 180 });
    await moveTo({ x: 75, y: 180 });
    await moveTo(to);
  }

  /** Lets go at `at`, with the click a browser sends, and lets the page render. */
  async function dropAt(index: number, at: { x: number; y: number }): Promise<void> {
    fireEvent.pointerUp(document, { pointerId: 1, pointerType: "mouse", button: 0, clientX: at.x, clientY: at.y });
    fireEvent.click(tile(index)!);
    await flush();
  }

  it("follows the pointer with a lifted copy of the tile's picture, at the drag copy's width around the point the pointer took, the tile staying where it is", async () => {
    await mountBoth(4, 1);

    await lift(101, OVER_PLAYER);
    const shown = copy()!;
    expect([shown.classList.contains("drag-ghost"), shown.classList.contains("is-lifted"), shown.querySelector("img")?.src]).toEqual([
      true,
      true,
      `${API_BASE_URL}/api/thumbnail/item-101?v=v-101`
    ]);
    // Pressed 45 px into the 90 px tile, half of the copy's 72 px, and 80 px down its 160, half of the copy's 128.
    expect([shown.style.left, shown.style.top]).toEqual([`${OVER_PLAYER.x - 36}px`, `${OVER_PLAYER.y - 64}px`]);
    expect([shown.querySelector(".tile-drag-badge"), tile(101)!.isConnected]).toEqual([null, true]);
    await dropAt(101, OVER_PLAYER);
    expect(copy()).toBeNull();
  });

  it("changes nothing for a tile dropped anywhere else, playing nothing, its copy showing no remove icon", async () => {
    const { services } = await mountBoth(4, 1);

    await lift(101, OVER_PLAYER);
    expect(copy()!.querySelector(".tile-drag-badge")).toBeNull();
    await dropAt(101, OVER_PLAYER);

    expect([queued(services), services.store.current.peek()?.itemId, popupsShown()]).toEqual([["item-1", "item-2", "item-3", "item-4"], "item-2", []]);
  });

  /** Selects the tiles of `indexes` with Ctrl+clicks. */
  async function select(...indexes: number[]): Promise<void> {
    for (const index of indexes) {
      fireEvent.click(tile(index)!, { ctrlKey: true });
    }
    await flush();
  }

  it("opens a gap its shape over the queue's grid where it would land, and joins there on a drop, playing nothing and with no popup, a selection in the Library's order", async () => {
    const { services, server } = await mountBoth(4, 1);

    await lift(101, pointOver("clip 1", "right"));
    const gap = gapTile()!;
    expect([gridOrder(), parseFloat(gap.style.width) / parseFloat(gap.style.height)]).toEqual([
      ["clip 1", "gap", "clip 2", "clip 3", "clip 4"],
      expect.closeTo(PORTRAIT.width / PORTRAIT.height, 2)
    ]);
    await dropAt(101, pointOver("clip 1", "right"));
    await waitFor(() => expect(queued(services)).toEqual(["item-1", "item-101", "item-2", "item-3", "item-4"]));
    expect([gridOrder().includes("gap"), popupsShown(), server.sessionStarts("item-101"), services.store.current.peek()?.itemId]).toEqual([false, [], [], "item-2"]);

    await select(103, 102);
    await lift(102, pointOver("clip 4", "left"));
    await dropAt(102, pointOver("clip 4", "left"));
    await waitFor(() => expect(queued(services)).toEqual(["item-1", "item-101", "item-2", "item-3", "item-102", "item-103", "item-4"]));
  });

  it("keeps the gap before the same tile as the oldest entries leave during the drag, and joins there", async () => {
    const { services } = await mountBoth(4, 1);

    const over = pointOver("clip 1", "right");
    await lift(101, over);
    expect(gridOrder()).toEqual(["clip 1", "gap", "clip 2", "clip 3", "clip 4"]);
    services.store.removeFromQueue([services.store.queue.peek()[0]!.key]);
    await flush();
    expect(gridOrder()).toEqual(["gap", "clip 2", "clip 3", "clip 4"]);

    await dropAt(101, over);
    await waitFor(() => expect(queued(services)).toEqual(["item-101", "item-2", "item-3", "item-4"]));
  });

  it("asks before a tile dropped in the grid joins while it's in the queue, offering Add anyway beside Cancel: Cancel adds nothing, and Add anyway joins at the gap with no popup", async () => {
    const { services } = await mountBoth(4, 1);
    services.store.addToQueue([{ item: item(101), thumbnailVersion: null }], "end");

    await lift(101, pointOver("clip 1", "right"));
    await dropAt(101, pointOver("clip 1", "right"));
    await waitFor(() => expect(findDialog(duplicatesQuestion(1, 1))).not.toBeNull());
    expect(buttonsIn(dialogWith(duplicatesQuestion(1, 1)))).toEqual(new Set(["Cancel", ADD_ANYWAY]));
    await click(buttonIn(dialogWith(duplicatesQuestion(1, 1)), "Cancel"));
    expect([queued(services), gridOrder().includes("gap")]).toEqual([["item-1", "item-2", "item-3", "item-4", "item-101"], false]);

    await lift(101, pointOver("clip 1", "right"));
    await dropAt(101, pointOver("clip 1", "right"));
    await click(buttonIn(dialogWith(duplicatesQuestion(1, 1)), ADD_ANYWAY));
    expect([queued(services), popupsShown()]).toEqual([["item-1", "item-101", "item-2", "item-3", "item-4", "item-101"], []]);
  });

  it("lands a tile dropped over the picks at the queue's end, before the picks, though the first pick joins or leaves while its question waits", async () => {
    const { services } = await mountBoth(6, 1, 4, { picks: 3 });
    services.store.addToQueue([{ item: item(101), thumbnailVersion: null }], "end");
    await flush();
    const keyOf = (itemId: string) => services.store.queue.peek().find((entry) => entry.item.itemId === itemId)!.key;

    await lift(101, pointOver("clip 4", "left"));
    expect(gridOrder().slice(3, 6)).toEqual(["clip 101", "gap", "clip 4"]);
    await dropAt(101, pointOver("clip 4", "left"));
    await waitFor(() => expect(findDialog(duplicatesQuestion(1, 1))).not.toBeNull());
    services.player.playEntry(keyOf("item-4"));
    await waitFor(() => expect(video().src).toBe(mediaUrl(4)));
    await click(buttonIn(dialogWith(duplicatesQuestion(1, 1)), ADD_ANYWAY));
    expect([queued(services), services.store.queuePicks.peek()]).toEqual([["item-1", "item-2", "item-3", "item-101", "item-4", "item-101", "item-5", "item-6"], 2]);

    await lift(101, pointOver("clip 5", "left"));
    expect(gridOrder().slice(5, 8)).toEqual(["clip 101", "gap", "clip 5"]);
    await dropAt(101, pointOver("clip 5", "left"));
    await waitFor(() => expect(findDialog(duplicatesQuestion(1, 1))).not.toBeNull());
    services.store.removeFromQueue([keyOf("item-5")]);
    await click(buttonIn(dialogWith(duplicatesQuestion(1, 1)), ADD_ANYWAY));
    expect([queued(services), services.store.queuePicks.peek()]).toEqual([["item-1", "item-2", "item-3", "item-101", "item-4", "item-101", "item-101", "item-6"], 1]);
  });

  it("opens no gap for a tile carrying more files than fit, its copy saying why, and adds nothing on a drop there", async () => {
    const { services } = await mountBoth(4, 1);
    services.store.setQueueLimit(4);

    await lift(101, pointOver("clip 1", "right"));
    expect([gridOrder().includes("gap"), copy()!.querySelector(".tile-drag-reason")?.textContent]).toEqual([false, roomReason(1, 0)]);
    await dropAt(101, pointOver("clip 1", "right"));
    await flush();
    expect([queued(services), popupsShown(), services.queueFull.shown.peek()]).toEqual([["item-1", "item-2", "item-3", "item-4"], [], false]);
  });

  it("closes the gap once a pick fills the queue during the drag, its copy saying why, and changes nothing on a drop there, opening no dialog", async () => {
    const { services } = await mountBoth(4, 1);
    services.store.setQueueLimit(5);

    const over = pointOver("clip 1", "right");
    await lift(101, over);
    expect(gridOrder().includes("gap")).toBe(true);
    services.store.addToQueue([{ item: item(9), thumbnailVersion: null }], "end");
    await moveTo({ x: over.x + 1, y: over.y });
    expect([gridOrder().includes("gap"), copy()!.querySelector(".tile-drag-reason")?.textContent]).toEqual([false, QUEUE_FULL]);
    await dropAt(101, { x: over.x + 1, y: over.y });
    await flush();
    expect([queued(services), popupsShown(), services.queueFull.shown.peek()]).toEqual([["item-1", "item-2", "item-3", "item-4", "item-9"], [], false]);
  });

  it("opens the gap in an empty queue under a tile held over it, and adds the tile as the queue's only entry", async () => {
    const { services } = await mountBoth(0, null);
    const saysEmpty = () => document.querySelector<HTMLElement>(".queue-empty")?.hidden === false;
    expect(saysEmpty()).toBe(true);

    await lift(101, overGrid(200));
    expect([gapTile() !== null, saysEmpty()]).toEqual([true, false]);
    await dropAt(101, overGrid(200));
    await waitFor(() => expect(queued(services)).toEqual(["item-101"]));
  });

  it("scrolls the grid under a held tile near its edges", async () => {
    await mountBoth(40, null);

    await lift(101, overGrid(GRID_TOP + VIEWPORT - 10));
    await nextFrame();
    expect(scroller().scrollTop).toBeGreaterThan(0);
    const scrolled = scroller().scrollTop;
    await moveTo(overGrid(GRID_TOP + 5));
    await nextFrame();
    expect(scroller().scrollTop).toBeLessThan(scrolled);
    await dropAt(101, OVER_PLAYER);
  });

  it("lands a selection at its place though the oldest entries drop while it's read", async () => {
    const { services, server } = await mountBoth(6, 4);
    services.store.setDropOldest(true);
    services.store.setQueueLimit(7);
    await select(101, 102);

    const release = server.hold("POST", "/api/library/items");
    await lift(101, pointOver("clip 5", "left"));
    await dropAt(101, pointOver("clip 5", "left"));
    services.store.addToQueue([9, 10].map((index) => ({ item: item(index), thumbnailVersion: null })), "end");
    expect(queued(services)[0]).toBe("item-2");
    release();

    await waitFor(() => expect(queued(services)).toEqual(["item-4", "item-101", "item-102", "item-5", "item-6", "item-9", "item-10"]));
  });

  it("lands a selection at the queue's front once the entry after its place drops to make room for it", async () => {
    const { services } = await mountBoth(4, 2);
    services.store.setDropOldest(true);
    services.store.setQueueLimit(5);
    await select(101, 102);

    await lift(101, pointOver("clip 1", "left"));
    await dropAt(101, pointOver("clip 1", "left"));

    await waitFor(() => expect(queued(services)).toEqual(["item-101", "item-102", "item-2", "item-3", "item-4"]));
    expect(services.store.current.peek()?.itemId).toBe("item-3");
  });

  it("opens a gap a movie's tile's shape: its poster's while Show movie posters is on, its thumbnail's once it's off", async () => {
    const movie = (index: number) =>
      index === 101
        ? { ...libraryRow(index), thumbnailWidth: WIDESCREEN.width, thumbnailHeight: WIDESCREEN.height, posterVersion: "p-101", posterWidth: 500, posterHeight: 750 }
        : libraryRow(index);
    const { services } = await mountBoth(4, 1, 4, { row: movie });
    const gapShape = () => parseFloat(gapTile()!.style.width) / parseFloat(gapTile()!.style.height);

    await lift(101, pointOver("clip 1", "right"));
    expect(gapShape()).toBeCloseTo(500 / 750, 2);
    await moveTo(OVER_PLAYER);
    await dropAt(101, OVER_PLAYER);

    services.library.setMoviePosters(false);
    await flush();
    layOut();
    await lift(101, pointOver("clip 1", "right"));
    expect(gapShape()).toBeCloseTo(WIDESCREEN.width / WIDESCREEN.height, 2);
    await moveTo(OVER_PLAYER);
    await dropAt(101, OVER_PLAYER);
  });

  it("waits for a tile's drop before centering a playing entry that changed while it was dragged", async () => {
    const { services } = await mountBoth(40, 20);
    const asked: number[] = [];
    vi.spyOn(Element.prototype, "scrollTo").mockImplementation(function (this: Element, options?: ScrollToOptions | number) {
      if (typeof options === "object" && options.behavior === "smooth") {
        asked.push(options.top ?? 0);
      }
    });

    await lift(101, overGrid(300));
    expect(gridOrder().includes("gap")).toBe(true);
    services.player.playEntry(services.store.queue.peek()[25]!.key);
    await waitFor(() => expect(video().src).toBe(mediaUrl(26)));
    await flush();
    expect(asked).toEqual([]);

    await dropAt(101, overGrid(300));
    await flush();
    expect(asked).toHaveLength(1);
  });

  describe("opening the Queue tab under a held tile", () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    function tabIcon(tab: string): HTMLElement {
      return document.getElementById(`panel-tab-${tab}`)!;
    }

    function centerOf(element: Element): { x: number; y: number } {
      const box = element.getBoundingClientRect();
      return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
    }

    /** The tab pages showing, by tab. */
    function shownPages(): string[] {
      return Array.from(document.querySelectorAll<HTMLElement>(".panel-page"))
        .filter((page) => page.closest("[hidden]") === null)
        .map((page) => page.id.replace("panel-page-", ""))
        .sort();
    }

    /** Whether the Queue subtab's grid shows, as it does on the Queue subtab of a Queue tab that shows. */
    function listShows(): boolean {
      return gridHost().closest("[hidden]") === null;
    }

    /** Whether the Queue tab's icon shows it's the target of the tile held over it. */
    function targeted(): boolean {
      return tabIcon("queue").classList.contains("is-drop-target");
    }

    /** A point under the tab rows, above the grid, over no target. */
    const OVER_NOTHING = { x: 20, y: 80 };

    it.each([
      ["the merged panel", 1100, true, ["library"]],
      ["the overlay", 700, true, ["library"]],
      ["the other panel, showing its Playlists subtab", 1400, false, ["library", "queue"]]
    ])(
      "shows the Queue tab on its Queue subtab in %s once a tile is held over its icon for half a second, and keeps it shown after the drop",
      async (_where, width, together, before) => {
        const { services } = await mountBoth(4, 1, 4, { width, together });
        services.queueTab.showSection("playlists");
        await flush();
        expect([shownPages(), listShows()]).toEqual([before, false]);

        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
        await lift(101, centerOf(tabIcon("queue")));
        expect(targeted()).toBe(true);
        await vi.advanceTimersByTimeAsync(QUEUE_ICON_HOLD_MS - 1);
        expect([shownPages(), listShows()]).toEqual([before, false]);
        await vi.advanceTimersByTimeAsync(1);
        expect([shownPages().includes("queue"), listShows()]).toEqual([true, true]);
        if (together) {
          expect(shownPages()).toEqual(["queue"]);
        }

        await moveTo(OVER_NOTHING);
        expect(targeted()).toBe(false);
        await dropAt(101, OVER_NOTHING);
        expect([shownPages().includes("queue"), listShows(), queued(services)]).toEqual([true, true, ["item-1", "item-2", "item-3", "item-4"]]);
      }
    );

    it("adds tiles dropped on the Queue tab's icon at the queue's end with Add to queue's popup, and nothing for more files than fit", async () => {
      const { services } = await mountBoth(4, 1, 4, { width: 1100, together: true });
      await select(101, 102);

      await lift(101, centerOf(tabIcon("queue")));
      await dropAt(101, centerOf(tabIcon("queue")));
      await waitFor(() => expect(queued(services)).toEqual(["item-1", "item-2", "item-3", "item-4", "item-101", "item-102"]));
      expect([popupsShown(), targeted()]).toEqual([[addToQueueDone(2)], false]);

      services.store.setQueueLimit(7);
      await lift(101, centerOf(tabIcon("queue")));
      await dropAt(101, centerOf(tabIcon("queue")));
      await flush();
      expect([queued(services).length, popupsShown(), services.queueFull.shown.peek()]).toEqual([6, [addToQueueDone(2)], false]);
    });

    it("asks before tiles dropped on the Queue tab's icon join while some are in the queue, played ones included, offering Add without only while some aren't queued", async () => {
      const { services } = await mountBoth(4, 2, 4, { width: 1100, together: true });
      await select(101, 102);
      // item-101 has played, before the playing entry.
      services.store.addToQueue([{ item: item(101), thumbnailVersion: null }], { before: services.store.queue.peek()[2]!.key });

      await lift(101, centerOf(tabIcon("queue")));
      await dropAt(101, centerOf(tabIcon("queue")));
      await waitFor(() => expect(findDialog(duplicatesQuestion(1, 2))).not.toBeNull());
      expect(buttonsIn(dialogWith(duplicatesQuestion(1, 2)))).toEqual(new Set(["Cancel", ADD_ANYWAY, ADD_WITHOUT_DUPLICATES]));
      await click(buttonIn(dialogWith(duplicatesQuestion(1, 2)), ADD_WITHOUT_DUPLICATES));
      expect([queued(services), popupsShown()]).toEqual([["item-1", "item-2", "item-101", "item-3", "item-4", "item-102"], [addToQueueDone(1)]]);

      await lift(101, centerOf(tabIcon("queue")));
      await dropAt(101, centerOf(tabIcon("queue")));
      await waitFor(() => expect(findDialog(duplicatesQuestion(2, 2))).not.toBeNull());
      expect(buttonsIn(dialogWith(duplicatesQuestion(2, 2)))).toEqual(new Set(["Cancel", ADD_ANYWAY]));
      await click(buttonIn(dialogWith(duplicatesQuestion(2, 2)), ADD_ANYWAY));
      expect(queued(services)).toEqual(["item-1", "item-2", "item-101", "item-3", "item-4", "item-102", "item-101", "item-102"]);
    });

    it("takes out the pick of a file dropped on the Queue tab's icon, asking nothing for it, and counts no pick in the question", async () => {
      const { services } = await mountBoth(4, 1, 4, { width: 1100, together: true });
      services.store.addPicks([101, 103].map((index) => ({ item: item(index), thumbnailVersion: null })));
      await flush();

      await lift(101, centerOf(tabIcon("queue")));
      await dropAt(101, centerOf(tabIcon("queue")));
      await waitFor(() => expect(queued(services)).toEqual(["item-1", "item-2", "item-3", "item-4", "item-101", "item-103"]));
      expect([findDialog(duplicatesQuestion(1, 1)), services.store.queuePicks.peek()]).toEqual([null, 1]);

      // item-101 is queued now, and item-103 only a pick.
      await select(101, 103);
      await lift(101, centerOf(tabIcon("queue")));
      await dropAt(101, centerOf(tabIcon("queue")));
      await waitFor(() => expect(findDialog(duplicatesQuestion(1, 2))).not.toBeNull());
      await click(buttonIn(dialogWith(duplicatesQuestion(1, 2)), ADD_WITHOUT_DUPLICATES));
      expect([queued(services), services.store.queuePicks.peek()]).toEqual([["item-1", "item-2", "item-3", "item-4", "item-101", "item-103"], 0]);
    });

    it("neither marks nor shows the Queue tab under a held tile while the queue has no room for it", async () => {
      const { services } = await mountBoth(4, 1, 4, { width: 1100, together: true });
      services.store.setQueueLimit(4);

      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      await lift(101, centerOf(tabIcon("queue")));
      expect(targeted()).toBe(false);
      await vi.advanceTimersByTimeAsync(2 * QUEUE_ICON_HOLD_MS);
      expect([shownPages(), targeted()]).toEqual([["library"], false]);
      await moveTo(OVER_NOTHING);
      await dropAt(101, OVER_NOTHING);
    });

    it("takes a queue tile dropped on the Queue tab's icon out of the queue, since it's off the grid, and shows no other tab under it", async () => {
      const { services } = await mountBoth(4, 1, 4, { width: 1100, together: true });
      services.queueTab.showSection("queue");
      await click(tabIcon("queue"));
      const at = pointOver("clip 3", "left");

      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      const pressed = gridHost().querySelector<HTMLElement>('.tile-grid-tile[title="clip 3"]')!;
      fireEvent.pointerDown(pressed, { pointerId: 1, pointerType: "mouse", isPrimary: true, button: 0, clientX: at.x, clientY: at.y });
      await moveTo({ x: at.x + 10, y: at.y });
      await moveTo(centerOf(tabIcon("library")));
      await vi.advanceTimersByTimeAsync(2 * QUEUE_ICON_HOLD_MS);
      expect([shownPages(), tabIcon("library").classList.contains("is-drop-target")]).toEqual([["queue"], false]);
      const icon = centerOf(tabIcon("queue"));
      await moveTo(icon);
      fireEvent.pointerUp(document, { pointerId: 1, pointerType: "mouse", button: 0, clientX: icon.x, clientY: icon.y });
      await flush();
      expect(queued(services)).toEqual(["item-1", "item-2", "item-4"]);
    });

    it("changes nothing for a tile dropped on the Queue tab's icon as a pick fills the queue, opening no dialog", async () => {
      const { services } = await mountBoth(4, 1, 4, { width: 1100, together: true });
      services.store.setQueueLimit(5);

      await lift(101, centerOf(tabIcon("queue")));
      services.store.addToQueue([{ item: item(9), thumbnailVersion: null }], "end");
      await dropAt(101, centerOf(tabIcon("queue")));
      await flush();
      expect([queued(services), popupsShown(), services.queueFull.shown.peek()]).toEqual([
        ["item-1", "item-2", "item-3", "item-4", "item-9"],
        [],
        false
      ]);
    });

    it("opens no other tab under a held tile, nor the Queue tab for a tile that leaves its icon before half a second", async () => {
      await mountBoth(4, 1, 4, { width: 1100, together: true });

      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      await lift(101, centerOf(tabIcon("tags")));
      await vi.advanceTimersByTimeAsync(2 * QUEUE_ICON_HOLD_MS);
      expect([shownPages(), tabIcon("tags").classList.contains("is-drop-target")]).toEqual([["library"], false]);

      await moveTo(centerOf(tabIcon("queue")));
      await vi.advanceTimersByTimeAsync(QUEUE_ICON_HOLD_MS - 100);
      await moveTo(OVER_NOTHING);
      await vi.advanceTimersByTimeAsync(2 * QUEUE_ICON_HOLD_MS);
      expect([shownPages(), targeted()]).toEqual([["library"], false]);
      await dropAt(101, OVER_NOTHING);
      expect(shownPages()).toEqual(["library"]);
    });
  });
});
