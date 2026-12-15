// @vitest-environment happy-dom
import { fireEvent, waitFor, within } from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QUEUE_ACTIONS } from "../../queue/queueActions";
import { QUEUE_FULL, roomReason } from "../../queue/queueFull";
import { clearQueueQuestion, QUEUE_ROW_MIN_HEIGHT } from "../../queue/queueTab";
import { formatSelectionCount } from "../../selection/selection";
import type { AppServices } from "../../state/appServices";
import { STARTING_QUEUE_LIMIT, type ThumbnailSize } from "../../state/playQueue";
import { countText } from "../../text/countText";
import { MENU_CHECKED_CLASS, MENU_RING_CLASS } from "../../ui/menuModel";
import { testItemResponse } from "../contractFixtures";
import {
  API_BASE_URL,
  buttonIn,
  click,
  contextMenuShown,
  dialogWith,
  FakeServer,
  fingerPress,
  flush,
  json,
  latestStream,
  menuItemIn,
  menuLabels,
  mountWithServices,
  pageReady,
  panelElement,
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

/** The list's viewport height, which `stubLayoutSize` gives every element shown. */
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

function list(): HTMLElement {
  return document.getElementById("queue-list")!;
}

/** The rows rendered, in the queue's order. */
function rows(): HTMLElement[] {
  return Array.from(list().querySelectorAll<HTMLElement>(".queue-row")).sort((a, b) => parseFloat(a.style.top) - parseFloat(b.style.top));
}

function row(name: string): HTMLElement {
  const found = rows().find((candidate) => candidate.querySelector(".queue-name")?.textContent === name);
  if (!found) {
    throw new Error(`No queue row named ${name}.`);
  }
  return found;
}

/** Each rendered row's name and state, as its look shows it. */
function shownRows(): string[] {
  return rows().map((element) => {
    const state = ["played", "playing", "upcoming"].find((candidate) => element.classList.contains(`is-${candidate}`));
    return `${element.querySelector(".queue-name")!.textContent} (${state})`;
  });
}

/** The queue's item ids, in order. */
function queued(services: AppServices): string[] {
  return services.store.queue.peek().map((entry) => entry.item.itemId);
}

function nameOf(element: HTMLElement): string {
  return element.querySelector(".queue-name")!.textContent ?? "";
}

/** A row's tap target: its thumbnail and name. */
function playTarget(name: string): HTMLElement {
  return row(name).querySelector<HTMLElement>(".queue-row-play")!;
}

function check(name: string): HTMLElement {
  return within(row(name)).getByTitle(/^(Select|Deselect)$/);
}

/** A click on `element` with keys held, such as Shift. */
async function clickWith(element: HTMLElement, keys: { shiftKey?: boolean; ctrlKey?: boolean; metaKey?: boolean }): Promise<void> {
  fireEvent.click(element, keys);
  await flush();
}

function selecting(): boolean {
  return document.getElementById("queue-tab")!.classList.contains("is-selecting");
}

/** The rendered rows whose checks show them selected, by name, in the queue's order. */
function selectedRows(): string[] {
  return rows()
    .filter((element) => element.querySelector(".select-check")!.classList.contains("is-selected"))
    .map(nameOf);
}

function ringed(name: string): boolean {
  return row(name).classList.contains(MENU_RING_CLASS);
}

/** Opens the row's menu with a mouse's right-click. */
async function rowMenu(name: string): Promise<HTMLElement> {
  rightClick(playTarget(name));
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

const playNextDone = (count: number) => QUEUE_ACTIONS.find((action) => action.where === "next")!.done(countText(count, "file"));
const addToQueueDone = (count: number) => QUEUE_ACTIONS.find((action) => action.where === "end")!.done(countText(count, "file"));

async function openQueueTab(): Promise<void> {
  await click(document.getElementById("right-panel-btn")!);
  await click(document.getElementById("panel-tab-queue")!);
}

/** Thumbnail sizes: a portrait video's, a widescreen one's, and a square picture's, whose rows are 112, 56, and 88 px tall. */
const PORTRAIT: ThumbnailSize = { width: 1080, height: 1920 };
const WIDESCREEN: ThumbnailSize = { width: 1920, height: 1080 };
const SQUARE: ThumbnailSize = { width: 640, height: 640 };

/**
 * Mounts the page with a queue of `count` items, the first titled, each with its thumbnail's version as a library read
 * gives it, plays the entry at `playing` unless it's null, and opens the Queue tab. Each entry's thumbnail takes the
 * size in `sizes` at its index, the sizes repeating, or with none, no size, as the shortest row. With `connect`, the page
 * connects to the server first.
 */
async function mountQueue(count: number, playing: number | null = null, { connect = false, sizes = [] as ThumbnailSize[] } = {}) {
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
    -1
  );
  if (playing !== null) {
    services.player.playEntry(services.store.queue.peek()[playing]!.key);
    await waitFor(() => expect(video().src).toBe(mediaUrl(playing + 1)));
  }
  await openQueueTab();
  return { services, server };
}

/**
 * Lays the queue's rows out as the browser does, each at its place in the list less how far the list has scrolled and as
 * tall as it's set, and the list as tall as its viewport, scrolling its rows, as the stylesheet, which these tests don't
 * load, has it.
 */
function layOutRows(): void {
  list().style.overflowY = "auto";
  const original = Element.prototype.getBoundingClientRect;
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const element = this as HTMLElement;
    if (element.id === "queue-list") {
      return new DOMRect(0, 0, 300, VIEWPORT);
    }
    if (element.classList.contains("queue-row")) {
      return new DOMRect(0, parseFloat(element.style.top) - list().scrollTop, 300, parseFloat(element.style.height));
    }
    return original.call(this);
  });
  Object.defineProperty(list(), "scrollHeight", { configurable: true, get: () => parseFloat(list().querySelector<HTMLElement>(".queue-rows")!.style.height) });
}

async function scrollListTo(top: number): Promise<void> {
  list().scrollTop = top;
  fireEvent.scroll(list());
  await flush();
}

describe("the Queue tab", () => {
  it("lists the queue, played entries dimmed and the playing one marked, each named by its title or else its file name, with its frame thumbnail at its version", async () => {
    await mountQueue(4, 1);

    expect(shownRows()).toEqual(["Opening night (played)", "clip 2 (playing)", "clip 3 (upcoming)", "clip 4 (upcoming)"]);
    const image = row("clip 3").querySelector("img")!;
    expect(image.src).toBe(`${API_BASE_URL}/api/thumbnail/item-3?v=v-item-3`);
    expect(row("clip 2").querySelector(".queue-row-play")!.getAttribute("aria-current")).toBe("true");
  });

  it("shows no thumbnail for an entry whose library read said it has none, asking for none, or once its image fails to load", async () => {
    const { services } = await mountQueue(2, 0);
    services.store.addToQueue([{ item: item(5), thumbnailVersion: null, hasThumbnail: false }]);
    await flush();
    expect(row("clip 5").querySelector("img")).toBeNull();

    fireEvent.error(row("clip 2").querySelector("img")!);
    await flush();
    expect(row("clip 2").querySelector("img")).toBeNull();
  });

  it("says when nothing is queued, counting none selected, with Queue actions offering only Auto scroll", async () => {
    stubLayoutSize(800, VIEWPORT);
    await mountWithServices(new FakeServer());
    await openQueueTab();

    expect([rows(), list().querySelector(".queue-empty") !== null]).toEqual([[], true]);
    expect(selectionCount()).toBe(formatSelectionCount(0, 0));
    expect(menuLabels(await openActions())).toEqual(new Set(["Auto scroll"]));
  });

  it("plays a row tapped as a step does, and leaves the playing row playing", async () => {
    const { server } = await mountQueue(4, 1);

    await click(row("clip 4").querySelector(".queue-row-play")!);
    await waitFor(() => expect(video().src).toBe(mediaUrl(4)));
    expect(shownRows()).toEqual(["Opening night (played)", "clip 2 (played)", "clip 3 (played)", "clip 4 (playing)"]);

    await click(row("clip 4").querySelector(".queue-row-play")!);
    await flush();
    expect(server.sessionStarts("item-4")).toHaveLength(1);
  });

  it("closes the overlay as a row tapped plays", async () => {
    setViewport({ width: 600, height: 800 });
    await mountQueue(3, 0);
    expect(panelElement("queue").hidden).toBe(false);

    await click(row("clip 3").querySelector(".queue-row-play")!);
    await waitFor(() => expect(video().src).toBe(mediaUrl(3)));
    expect(panelElement("queue").hidden).toBe(true);
  });


  it("takes out the entries of items that leave the library, but not the playing one", async () => {
    const { services } = await mountQueue(4, 1, { connect: true });
    services.store.addToQueue([{ item: item(3), thumbnailVersion: null }]);

    latestStream().emit("itemsRemoved", 1, { itemIds: ["item-2", "item-3"] });
    await flush();

    expect(shownRows()).toEqual(["Opening night (played)", "clip 2 (playing)", "clip 4 (upcoming)"]);
    expect(video().src).toBe(mediaUrl(2));
  });

  it("clears every entry but the playing one from Queue actions, asking first while entries that haven't played would go, ending the selection, and then offers no Clear queue", async () => {
    const { services } = await mountQueue(4, 1);
    await click(check("clip 2"));
    await click(check("clip 3"));

    await click(menuItemIn(await openActions(), "Clear queue"));
    await click(buttonIn(dialogWith(clearQueueQuestion(2)), "Cancel"));
    expect([queued(services), selectedRows()]).toEqual([["item-1", "item-2", "item-3", "item-4"], ["clip 2", "clip 3"]]);

    await click(menuItemIn(await openActions(), "Clear queue"));
    await click(buttonIn(dialogWith(clearQueueQuestion(2)), "Clear"));
    expect([shownRows(), selecting(), video().src]).toEqual([["clip 2 (playing)"], false, mediaUrl(2)]);
    expect(menuLabels(await openActions())).toEqual(new Set(["Auto scroll"]));
  });

  it("clears played entries without asking", async () => {
    const { services } = await mountQueue(3, 2);

    await click(menuItemIn(await openActions(), "Clear queue"));
    expect(document.querySelector("dialog[open]")).toBeNull();
    expect(queued(services)).toEqual(["item-3"]);
  });

  it("renders only the rows near its viewport, and opens scrolled to the playing entry", async () => {
    await mountQueue(200, 120);

    expect(list().scrollTop).toBe(120 * QUEUE_ROW_MIN_HEIGHT + QUEUE_ROW_MIN_HEIGHT / 2 - VIEWPORT / 2);
    const shown = rows().map((element) => element.querySelector(".queue-name")!.textContent);
    expect(shown).toContain("clip 121");
    expect(shown).not.toContain("Opening night");
    expect(shown.length).toBeLessThan(30);

    await scrollListTo(0);
    expect(rows()[0]!.querySelector(".queue-name")!.textContent).toBe("Opening night");
    expect(rows().map((element) => element.querySelector(".queue-name")!.textContent)).not.toContain("clip 121");
  });

  it("lays each row out as tall as its thumbnail, after the rows before it, rendering those near its viewport and opening on the playing entry", async () => {
    // The rows run 112, 56, and 88 px tall over and over, 256 px for each three.
    await mountQueue(200, 120, { sizes: [PORTRAIT, WIDESCREEN, SQUARE] });

    expect(list().scrollTop).toBe(39 * 256 + 112 + 56 + 88 + 112 / 2 - VIEWPORT / 2);
    const playing = row("clip 121");
    expect([playing.style.top, playing.style.height, playing.querySelector<HTMLElement>(".queue-thumb")!.style.height]).toEqual([
      `${39 * 256 + 112 + 56 + 88}px`,
      "112px",
      "96px"
    ]);

    // Ten pixels into the 61st row, with six rows rendered past each edge of the viewport.
    await scrollListTo(20 * 256 + 10);
    const shown = rows().map((element) => element.querySelector(".queue-name")!.textContent);
    expect([shown[0], shown.includes("clip 54"), shown.includes("clip 61")]).toEqual(["clip 55", false, true]);
    expect(list().querySelector<HTMLElement>(".queue-rows")!.style.height).toBe(`${66 * 256 + 112 + 56}px`);
  });

  it("drops a row dragged across rows of other heights where its center has passed their middles", async () => {
    // Rows at 0, 56, 168, 256, 368, and 424.
    const { services } = await mountQueue(6, 0, { sizes: [WIDESCREEN, PORTRAIT, SQUARE, PORTRAIT, WIDESCREEN, WIDESCREEN] });
    layOutRows();

    // Clip 2, grabbed at its middle, dragged until its middle is past the fourth row's middle but not the fifth's.
    const start = 56 + 56;
    pointerDown(within(row("clip 2")).getByRole("button", { name: "Reorder clip 2" }), start);
    await pointerMove(start + 10);
    await pointerMove(350);
    expect([row("clip 3").style.transform, row("clip 4").style.transform, row("clip 5").style.transform]).toEqual([
      "translateY(-112px)",
      "translateY(-112px)",
      ""
    ]);
    await pointerUp();

    expect(queued(services)).toEqual(["item-1", "item-3", "item-4", "item-2", "item-5", "item-6"]);
  });

  it("gives a random pick's row the shortest height until the items read gives its thumbnail's size, then its picture's height", async () => {
    const { services, server } = await mountQueue(2, 0);
    server.on("POST", "/api/random", () => randomAnswer(item(6)));
    const release = server.hold("POST", "/api/library/items");
    void services.player.pickRandom();
    await waitFor(() => expect(row("clip 6").style.height).toBe(`${QUEUE_ROW_MIN_HEIGHT}px`));

    server.on("POST", "/api/library/items", () =>
      json({
        items: [testItemResponse({ id: "item-6", hasThumbnail: true, thumbnailVersion: "v-6", thumbnailWidth: PORTRAIT.width, thumbnailHeight: PORTRAIT.height })]
      })
    );
    release();
    await waitFor(() => expect(row("clip 6").style.height).toBe("112px"));
    expect(server.requests("POST", "/api/library/items").map((call) => call.body)).toEqual([{ itemIds: ["item-6"] }]);
    expect(row("clip 6").querySelector("img")!.src).toBe(`${API_BASE_URL}/api/thumbnail/item-6?v=v-6`);
  });

  it("moves a row dragged by its handle", async () => {
    const { services } = await mountQueue(5, 0);
    layOutRows();

    // Clip 2, at the list's second row, dropped just past the middle of the fourth.
    const start = QUEUE_ROW_MIN_HEIGHT + QUEUE_ROW_MIN_HEIGHT / 2;
    pointerDown(within(row("clip 2")).getByRole("button", { name: "Reorder clip 2" }), start);
    await pointerMove(start + 10);
    await pointerMove(3 * QUEUE_ROW_MIN_HEIGHT + QUEUE_ROW_MIN_HEIGHT / 2 + 10);
    await pointerUp();

    expect(queued(services)).toEqual(["item-1", "item-3", "item-4", "item-2", "item-5"]);
    expect(video().src).toBe(mediaUrl(1));
  });

  it.each(["an Insert pick put in", "an entry taken out"])("moves nothing for a drag the queue changed under, with %s ahead of its end", async (change) => {
    const { services, server } = await mountQueue(5, 0);
    server.on("POST", "/api/random", () => randomAnswer(item(6)));
    layOutRows();
    const start = QUEUE_ROW_MIN_HEIGHT + QUEUE_ROW_MIN_HEIGHT / 2;
    pointerDown(within(row("clip 2")).getByRole("button", { name: "Reorder clip 2" }), start);
    await pointerMove(start + 10);

    if (change === "an Insert pick put in") {
      void services.player.pickRandom();
    } else {
      services.store.removeFromQueue([services.store.queue.peek()[3]!.key]);
    }
    await waitFor(() => expect(queued(services)).toHaveLength(change === "an Insert pick put in" ? 6 : 4));
    const changed = queued(services);
    await pointerMove(3 * QUEUE_ROW_MIN_HEIGHT + QUEUE_ROW_MIN_HEIGHT / 2 + 10);
    await pointerUp();

    expect(queued(services)).toEqual(changed);
    expect(rows().some((element) => element.classList.contains("is-dragging"))).toBe(false);
  });

  it("drops a row dragged past rows that weren't rendered in place, the rows it passes rendering in their place, though a pick joins the end mid-drag", async () => {
    const { services } = await mountQueue(100, 0);
    layOutRows();
    expect(rows().map((element) => element.querySelector(".queue-name")!.textContent)).not.toContain("clip 41");

    const start = 2 * QUEUE_ROW_MIN_HEIGHT + QUEUE_ROW_MIN_HEIGHT / 2;
    pointerDown(within(row("clip 3")).getByRole("button", { name: "Reorder clip 3" }), start);
    await pointerMove(start + 10);
    // The list scrolls on under the still pointer, as a wheel scrolls it, to rows that weren't rendered as the drag began.
    // The rows it has passed, rendered as they come into view, slide up to make room, and the dragged row, its place
    // long out of view, stays rendered under the pointer.
    await scrollListTo(40 * QUEUE_ROW_MIN_HEIGHT);
    expect([row("clip 41").style.transform, row("clip 3").classList.contains("is-dragging")]).toEqual([`translateY(-${QUEUE_ROW_MIN_HEIGHT}px)`, true]);
    services.store.addToQueue([{ item: item(101), thumbnailVersion: null }]);
    await flush();
    // Just past the middle of the list's 46th row, the sixth in view.
    await pointerMove(5 * QUEUE_ROW_MIN_HEIGHT + QUEUE_ROW_MIN_HEIGHT / 2 + 10);
    expect(row("clip 46").style.transform).toBe(`translateY(-${QUEUE_ROW_MIN_HEIGHT}px)`);
    await pointerUp();

    const ids = queued(services);
    expect([ids.indexOf("item-3"), ids.indexOf("item-46"), ids.length, ids.at(-1)]).toEqual([45, 44, 101, "item-101"]);
  });

  it("keeps a drag going while Drop oldest files automatically drops the top row as a pick joins a full queue, the rows staying where they were in the list", async () => {
    const { services, server } = await mountQueue(STARTING_QUEUE_LIMIT, STARTING_QUEUE_LIMIT - 1);
    services.store.setDropOldest(true);
    server.on("POST", "/api/random", () => randomAnswer(item(STARTING_QUEUE_LIMIT + 1)));
    layOutRows();
    const height = QUEUE_ROW_MIN_HEIGHT;
    await scrollListTo(990 * height);

    // Clip 995, its top 4 rows into the viewport, grabbed at its middle.
    const start = 4 * height + height / 2;
    pointerDown(within(row("clip 995")).getByRole("button", { name: "Reorder clip 995" }), start);
    await pointerMove(start + 10);
    void services.player.pickRandom();
    await waitFor(() => expect(queued(services).at(-1)).toBe(`item-${STARTING_QUEUE_LIMIT + 1}`));
    await flush();
    // The top row has dropped, and the list has scrolled a row up, so the rows stay where they were.
    expect([queued(services)[0], list().scrollTop, row("clip 995").classList.contains("is-dragging")]).toEqual(["item-2", 989 * height, true]);

    // Just past the middle of clip 997, the seventh row in view.
    await pointerMove(6 * height + height / 2 + 10);
    await pointerUp();

    expect(queued(services).slice(992)).toEqual(["item-994", "item-996", "item-997", "item-995", "item-998", "item-999", `item-${STARTING_QUEUE_LIMIT + 1}`]);
  });
});

describe("the Queue tab's row menu", () => {
  it("opens on a right-click on a row, ringing it, with Select, Play next, Add to queue, and Remove from queue, and no Remove on the playing row", async () => {
    await mountQueue(4, 1);

    const menu = await rowMenu("clip 3");
    expect(menuLabels(menu)).toEqual(new Set(["Select", "Play next", "Add to queue", "Remove from queue"]));
    expect(ringed("clip 3")).toBe(true);
    await pressOutside();
    expect([contextMenuShown(), ringed("clip 3")]).toEqual([null, false]);

    expect(menuLabels(await rowMenu("clip 2"))).toEqual(new Set(["Select", "Play next", "Add to queue"]));
  });

  it("opens on a long press on a row, without playing it", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { server } = await mountQueue(3, 0);

    await fingerPress(playTarget("clip 3"), 500);
    expect(menuLabels(contextMenuShown()!)).toContain("Play next");
    expect(server.sessionStarts("item-3")).toEqual([]);
  });

  it("takes the row out with Remove from queue", async () => {
    const { services } = await mountQueue(4, 1);

    await click(menuItemIn(await rowMenu("clip 3"), "Remove from queue"));
    await click(menuItemIn(await rowMenu("Opening night"), "Remove from queue"));

    expect(shownRows()).toEqual(["clip 2 (playing)", "clip 4 (upcoming)"]);
    expect([queued(services), video().src]).toEqual([["item-2", "item-4"], mediaUrl(2)]);
  });

  it("queues a copy of the row right after the playing entry with Play next, and at the end with Add to queue, each saying so", async () => {
    const { services } = await mountQueue(4, 1);

    await click(menuItemIn(await rowMenu("clip 4"), "Play next"));
    expect(queued(services)).toEqual(["item-1", "item-2", "item-4", "item-3", "item-4"]);
    expect(popupsShown()).toContain(playNextDone(1));

    await click(menuItemIn(await rowMenu("Opening night"), "Add to queue"));
    expect(queued(services)).toEqual(["item-1", "item-2", "item-4", "item-3", "item-4", "item-1"]);
    expect(popupsShown()).toContain(addToQueueDone(1));
    expect(new Set(services.store.queue.peek().map((entry) => entry.key)).size).toBe(6);
  });

  it("closes once its row leaves the queue", async () => {
    await mountQueue(4, 1, { connect: true });
    await rowMenu("clip 4");

    latestStream().emit("itemsRemoved", 1, { itemIds: ["item-4"] });
    await flush();

    expect(contextMenuShown()).toBeNull();
    expect(rows().some((element) => element.classList.contains(MENU_RING_CLASS))).toBe(false);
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

  it("disables Play next and Add to queue in a row's menu and Queue actions for more files than the queue has room for, saying how many fit", async () => {
    const { services } = await mountQueue(STARTING_QUEUE_LIMIT - 1, 0);

    expect(queueing(await rowMenu("clip 2"))).toEqual(reasoned(null));
    await pressOutside();
    await click(check("clip 2"));
    await click(check("clip 3"));
    expect(queueing(await rowMenu("clip 2"))).toEqual(reasoned(roomReason(2, 1)));
    await pressOutside();
    expect(queueing(await openActions())).toEqual(reasoned(roomReason(2, 1)));
    await pressOutside();

    services.store.addToQueue([{ item: item(STARTING_QUEUE_LIMIT), thumbnailVersion: null }]);
    await flush();
    expect(queueing(await openActions())).toEqual(reasoned(QUEUE_FULL));
    await pressOutside();
    await click(check("clip 2"));
    await click(check("clip 3"));
    expect(queueing(await rowMenu("clip 4"))).toEqual(reasoned(QUEUE_FULL));
  });

  it("opens the Queue is full dialog in place of queueing from a row's menu once the queue has filled while it was open", async () => {
    const { services } = await mountQueue(4, 1);
    const menu = await rowMenu("clip 3");

    services.store.addToQueue(Array.from({ length: STARTING_QUEUE_LIMIT - 4 }, (_, index) => ({ item: item(index + 5), thumbnailVersion: null })));
    await flush();
    await click(menuItemIn(menu, "Play next"));

    expect([services.queueFull.shown.peek(), queued(services).length]).toEqual([true, STARTING_QUEUE_LIMIT]);
  });
});

describe("the Queue tab's selection", () => {
  it("starts with a row's check, then a tap on a row selects it or takes it out rather than playing it, and ends with the last one taken out", async () => {
    const { server } = await mountQueue(4, 1);
    expect([selecting(), selectionCount()]).toEqual([false, formatSelectionCount(0, 4)]);

    await click(check("clip 3"));
    expect([selecting(), selectedRows(), check("clip 3").title]).toEqual([true, ["clip 3"], "Deselect"]);
    await click(playTarget("clip 4"));
    expect([selectedRows(), selectionCount()]).toEqual([["clip 3", "clip 4"], formatSelectionCount(2, 4)]);
    await click(playTarget("clip 3"));
    await click(playTarget("clip 4"));
    expect([selecting(), selectedRows()]).toEqual([false, []]);
    expect(server.sessionStarts("item-4")).toEqual([]);

    await click(playTarget("clip 4"));
    await waitFor(() => expect(video().src).toBe(mediaUrl(4)));
  });

  it("starts with a Ctrl or Cmd+click, which also takes a row out, and adds the range to a row with a Shift+click", async () => {
    await mountQueue(5, 0);

    await clickWith(playTarget("clip 2"), { ctrlKey: true });
    await clickWith(playTarget("clip 4"), { shiftKey: true });
    expect(selectedRows()).toEqual(["clip 2", "clip 3", "clip 4"]);
    await clickWith(playTarget("clip 3"), { metaKey: true });
    expect(selectedRows()).toEqual(["clip 2", "clip 4"]);
    expect(video().src).toBe(mediaUrl(1));
  });

  it("starts with Select in an unselected row's menu, which acts on that row alone, ringing it, and leaves the selection", async () => {
    await mountQueue(4, 0);

    await click(menuItemIn(await rowMenu("clip 2"), "Select"));
    expect([selecting(), selectedRows()]).toEqual([true, ["clip 2"]]);

    const menu = await rowMenu("clip 4");
    expect([menuLabels(menu).has("Select"), ringed("clip 4")]).toEqual([true, true]);
    await click(menuItemIn(menu, "Select"));
    expect(selectedRows()).toEqual(["clip 2", "clip 4"]);

    await click(menuItemIn(await rowMenu("clip 3"), "Remove from queue"));
    expect(selectedRows()).toEqual(["clip 2", "clip 4"]);
  });

  it("acts on the selection from a selected row's menu: copies in queue order with Play next, and Remove from queue leaving the playing entry, which stays selected", async () => {
    const { services } = await mountQueue(5, 1);
    for (const name of ["clip 5", "Opening night", "clip 2"]) {
      await click(check(name));
    }

    const menu = await rowMenu("clip 5");
    expect([menuLabels(menu), ringed("clip 5")]).toEqual([new Set(["Play next", "Add to queue", "Remove from queue"]), false]);
    await click(menuItemIn(menu, "Play next"));
    expect(queued(services)).toEqual(["item-1", "item-2", "item-1", "item-2", "item-5", "item-3", "item-4", "item-5"]);
    expect(popupsShown()).toContain(playNextDone(3));

    await click(menuItemIn(await rowMenu("Opening night"), "Remove from queue"));
    expect([queued(services), video().src]).toEqual([["item-2", "item-1", "item-2", "item-5", "item-3", "item-4"], mediaUrl(2)]);
    expect([selectedRows(), services.store.queueIndex.peek()]).toEqual([["clip 2"], 0]);
    expect(menuLabels(await rowMenu("clip 2"))).toEqual(new Set(["Play next", "Add to queue"]));
  });

  it("counts the selected rows out of those queued in the bar, whose Queue actions acts on the selection, clears it, and clears the queue", async () => {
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
    expect([selecting(), selectedRows(), selectionCount()]).toEqual([false, [], formatSelectionCount(0, 6)]);
  });

  it("lasts through another tab and the panel closing, which close its menus", async () => {
    await mountQueue(4, 0);
    await click(check("clip 3"));
    await openActions();

    await click(document.getElementById("panel-tab-library")!);
    await click(document.getElementById("panel-tab-queue")!);
    expect([selectedRows(), actionsMenu().hidden]).toEqual([["clip 3"], true]);

    await click(within(panelElement()).getByRole("button", { name: "Close panel", hidden: true }));
    await openQueueTab();
    expect([selecting(), selectedRows()]).toEqual([true, ["clip 3"]]);
  });

  it("ends when its last entries leave the queue, as their items leave the library", async () => {
    await mountQueue(4, 0, { connect: true });
    await click(check("clip 3"));
    await click(check("clip 4"));

    latestStream().emit("itemsRemoved", 1, { itemIds: ["item-3"] });
    await flush();
    expect([selecting(), selectedRows()]).toEqual([true, ["clip 4"]]);
    latestStream().emit("itemsRemoved", 2, { itemIds: ["item-4"] });
    await flush();
    expect([selecting(), selectionCount()]).toEqual([false, formatSelectionCount(0, 2)]);
  });

  it("moves every selected row with a selected row's handle, gathered into it while it drags, landing as one block in their queue order, the dragged row kept in place", async () => {
    const { services } = await mountQueue(20, 0);
    layOutRows();
    const height = QUEUE_ROW_MIN_HEIGHT;
    await scrollListTo(5 * height);
    await click(check("clip 12"));
    await click(check("clip 8"));

    // Clip 12, its top 6 rows into the viewport, grabbed at its middle.
    const start = 6 * height + height / 2;
    pointerDown(within(row("clip 12")).getByRole("button", { name: "Reorder clip 12" }), start);
    await pointerMove(start + 10);
    // Clip 8 has left the list, which scrolls a row up so clip 12 stays where it was.
    expect([rows().map(nameOf).includes("clip 8"), list().scrollTop]).toEqual([false, 4 * height]);

    // Its middle just above clip 10's.
    await pointerMove(4 * height);
    await pointerUp();

    const ids = Array.from({ length: 20 }, (_, index) => `item-${index + 1}`);
    expect(queued(services)).toEqual([...ids.slice(0, 7), "item-9", "item-8", "item-12", "item-10", "item-11", ...ids.slice(12)]);
    // Clip 8 lands above clip 12, and the list scrolls a row down for it, so clip 12 stays where it was dropped.
    expect([list().scrollTop, selectedRows()]).toEqual([5 * height, ["clip 8", "clip 12"]]);
  });

  it("lands a block dropped where its dragged row started there, as one block in queue order", async () => {
    const { services } = await mountQueue(20, 0);
    layOutRows();
    const height = QUEUE_ROW_MIN_HEIGHT;
    await scrollListTo(5 * height);
    await click(check("clip 12"));
    await click(check("clip 8"));

    const start = 6 * height + height / 2;
    pointerDown(within(row("clip 12")).getByRole("button", { name: "Reorder clip 12" }), start);
    await pointerMove(start + 10);
    await pointerUp();

    const ids = Array.from({ length: 20 }, (_, index) => `item-${index + 1}`);
    expect(queued(services)).toEqual([...ids.slice(0, 7), "item-9", "item-10", "item-11", "item-8", "item-12", ...ids.slice(12)]);
  });

  it("ends a block drag without a move once a row it moves leaves the queue, even from its front", async () => {
    const { services } = await mountQueue(6);
    layOutRows();
    const height = QUEUE_ROW_MIN_HEIGHT;
    await click(check("Opening night"));
    await click(check("clip 4"));

    const start = 3 * height + height / 2;
    pointerDown(within(row("clip 4")).getByRole("button", { name: "Reorder clip 4" }), start);
    await pointerMove(start + 10);
    services.store.removeFromQueue([services.store.queue.peek()[0]!.key]);
    await flush();
    await pointerMove(5 * height);
    await pointerUp();

    expect(queued(services)).toEqual(["item-2", "item-3", "item-4", "item-5", "item-6"]);
  });

  it("leaves the order for a cancelled block drag, its gathered rows showing again and the list scrolled back where it was", async () => {
    const { services } = await mountQueue(20, 0);
    layOutRows();
    const height = QUEUE_ROW_MIN_HEIGHT;
    await scrollListTo(5 * height);
    await click(check("clip 12"));
    await click(check("clip 8"));

    const start = 6 * height + height / 2;
    pointerDown(within(row("clip 12")).getByRole("button", { name: "Reorder clip 12" }), start);
    await pointerMove(start + 10);
    await pointerMove(4 * height);
    expect(list().scrollTop).toBe(4 * height);
    fireEvent.pointerCancel(document, { pointerId: 1 });
    await flush();

    const ids = Array.from({ length: 20 }, (_, index) => `item-${index + 1}`);
    expect([queued(services), rows().map(nameOf).includes("clip 8"), list().scrollTop]).toEqual([ids, true, 5 * height]);
  });

  it("moves an unselected row alone with its handle, leaving the selection", async () => {
    const { services } = await mountQueue(5, 0);
    layOutRows();
    await click(check("clip 4"));

    const start = QUEUE_ROW_MIN_HEIGHT + QUEUE_ROW_MIN_HEIGHT / 2;
    pointerDown(within(row("clip 2")).getByRole("button", { name: "Reorder clip 2" }), start);
    await pointerMove(start + 10);
    await pointerMove(3 * QUEUE_ROW_MIN_HEIGHT + QUEUE_ROW_MIN_HEIGHT / 2 + 10);
    await pointerUp();

    expect([queued(services), selectedRows()]).toEqual([["item-1", "item-3", "item-4", "item-2", "item-5"], ["clip 4"]]);
  });
});

describe("Auto scroll", () => {
  /** Where the list centers the row at `index` of a queue of shortest rows, within the list's ends. */
  const centered = (index: number, count = 200) =>
    Math.max(0, Math.min(count * QUEUE_ROW_MIN_HEIGHT - VIEWPORT, index * QUEUE_ROW_MIN_HEIGHT + QUEUE_ROW_MIN_HEIGHT / 2 - VIEWPORT / 2));

  /** The smooth scrolls the list is asked for, by their targets, each landing at once, as a smooth scroll ends. */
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

  it("centers the playing row smoothly as the playing entry changes, as near as the list's ends let it, and at once as the tab opens", async () => {
    const { services } = await mountQueue(200, 120);
    expect(list().scrollTop).toBe(centered(120));
    const asked = smoothScrolls();

    await play(services, 150);
    await play(services, 1);
    await play(services, 199);
    expect([asked, list().scrollTop]).toEqual([[centered(150), 0, centered(199)], centered(199)]);

    // Hidden, the tab moves nothing, and it opens on the playing row.
    await click(document.getElementById("panel-tab-library")!);
    await play(services, 60);
    await click(document.getElementById("panel-tab-queue")!);
    expect([asked.length, list().scrollTop]).toEqual([3, centered(60)]);
  });

  it("centers at once while the user prefers less motion", async () => {
    stubReducedMotion();
    const { services } = await mountQueue(200, 120);
    const asked = smoothScrolls();

    await play(services, 150);
    expect([asked, list().scrollTop]).toEqual([[], centered(150)]);
  });

  it("leaves a list the user scrolled alone as the queue changes, until the playing entry next changes", async () => {
    const { services } = await mountQueue(200, 120);
    const asked = smoothScrolls();
    await scrollListTo(1000);

    services.store.addToQueue([{ item: item(201), thumbnailVersion: null }]);
    services.store.moveInQueue([services.store.queue.peek()[5]!.key], 0);
    await flush();
    expect([asked, list().scrollTop]).toEqual([[], 1000]);

    await play(services, 121);
    expect(asked).toEqual([centered(121, 201)]);
  });

  it("waits for a drag to end before centering a playing entry that changed during it", async () => {
    const { services } = await mountQueue(40, 20);
    layOutRows();
    const asked = smoothScrolls();
    const handle = within(row("clip 22")).getByRole("button", { name: "Reorder clip 22" });
    const start = 21 * QUEUE_ROW_MIN_HEIGHT + QUEUE_ROW_MIN_HEIGHT / 2 - list().scrollTop;

    pointerDown(handle, start);
    await pointerMove(start + 10);
    await play(services, 25);
    expect(asked).toEqual([]);

    await pointerUp();
    await flush();
    expect(asked).toEqual([centered(25, 40)]);
  });

  it("moves nothing while nothing plays, the tab then opening with the row before the one last played at its top, nor as Previous plays that file again", async () => {
    const { services, server } = await mountQueue(200, 120);
    const asked = smoothScrolls();

    services.player.stop();
    await flush();
    expect([asked, list().scrollTop]).toEqual([[], centered(120)]);

    await click(document.getElementById("panel-tab-library")!);
    await click(document.getElementById("panel-tab-queue")!);
    expect(list().scrollTop).toBe(119 * QUEUE_ROW_MIN_HEIGHT);

    await click(document.getElementById("prev-btn")!);
    await waitFor(() => expect(server.sessionStarts("item-121")).toHaveLength(2));
    await flush();
    expect([asked, list().scrollTop]).toEqual([[], 119 * QUEUE_ROW_MIN_HEIGHT]);
  });

  it("centers a random pick's row again once its thumbnail's size arrives and makes it taller, at the list's end", async () => {
    const { services, server } = await mountQueue(200, 199);
    server.startsSessionsFor(item(201));
    server.on("POST", "/api/random", () => randomAnswer(item(201)));
    const release = server.hold("POST", "/api/library/items");
    const asked = smoothScrolls();

    void services.player.pickRandom();
    await waitFor(() => expect(video().src).toBe(mediaUrl(201)));
    await flush();
    expect(asked).toEqual([centered(200, 201)]);

    server.on("POST", "/api/library/items", () =>
      json({
        items: [testItemResponse({ id: "item-201", hasThumbnail: true, thumbnailVersion: "v-201", thumbnailWidth: PORTRAIT.width, thumbnailHeight: PORTRAIT.height })]
      })
    );
    release();
    await waitFor(() => expect(row("clip 201").style.height).toBe("112px"));
    await flush();
    const end = 200 * QUEUE_ROW_MIN_HEIGHT + 112;
    expect([asked, list().scrollTop]).toEqual([[centered(200, 201), end - VIEWPORT], end - VIEWPORT]);
  });

  it("moves nothing as Previous plays again a file that started while the tab was hidden and stopped before it showed", async () => {
    const { services, server } = await mountQueue(200, 120);
    const asked = smoothScrolls();
    await click(document.getElementById("panel-tab-library")!);
    await play(services, 150);
    services.player.stop();
    await flush();

    await click(document.getElementById("panel-tab-queue")!);
    expect(list().scrollTop).toBe(149 * QUEUE_ROW_MIN_HEIGHT);
    await click(document.getElementById("prev-btn")!);
    await waitFor(() => expect(server.sessionStarts("item-151")).toHaveLength(2));
    await flush();
    expect([asked, list().scrollTop]).toEqual([[], 149 * QUEUE_ROW_MIN_HEIGHT]);
  });

  it("centers at once the first file to play since the page loaded, as a reload's reopen with the tab showing", async () => {
    const { services } = await mountQueue(200);
    expect(list().scrollTop).toBe(0);
    const asked = smoothScrolls();

    await play(services, 120);
    expect([asked, list().scrollTop]).toEqual([[], centered(120)]);

    await play(services, 150);
    expect(asked).toEqual([centered(150)]);
  });

  it("off, moves nothing as the playing entry changes, and the tab opens with the row before the playing one at its top", async () => {
    localStorage.setItem("rr_device.queue.autoScroll", "false");
    const { services } = await mountQueue(200, 120);
    expect(list().scrollTop).toBe(119 * QUEUE_ROW_MIN_HEIGHT);
    const asked = smoothScrolls();

    await play(services, 150);
    expect([asked, list().scrollTop]).toEqual([[], 119 * QUEUE_ROW_MIN_HEIGHT]);
  });
});
