// @vitest-environment happy-dom
import { fireEvent, waitFor, within } from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PLAY_NEXT, ADD_TO_QUEUE, QUEUE_ACTIONS, REMOVE_DUPLICATES, removeDuplicatesQuestion } from "../../queue/queueActions";
import { ADD_ANYWAY, ADD_WITHOUT_DUPLICATES, duplicatesQuestion } from "../../queue/queueAdds";
import { QUEUE_FULL, roomReason } from "../../queue/queueFull";
import { clearQueueQuestion, QUEUE_ROW_MIN_HEIGHT } from "../../queue/queueTab";
import { formatSelectionCount } from "../../selection/selection";
import type { AppServices } from "../../state/appServices";
import { STARTING_QUEUE_LIMIT, type PictureSize } from "../../state/playQueue";
import { countText } from "../../text/countText";
import { firstLayout } from "../../panel/panelLayout";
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
  json,
  latestStream,
  menuItemIn,
  keepPanelLayout,
  menuLabels,
  mountWithServices,
  nextFrame,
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

const playNextDone = (count: number) => PLAY_NEXT.done(countText(count, "file"));
const addToQueueDone = (count: number) => ADD_TO_QUEUE.done(countText(count, "file"));

async function openQueueTab(): Promise<void> {
  await click(document.getElementById("right-panel-btn")!);
  await click(document.getElementById("panel-tab-queue")!);
}

/** Thumbnail sizes: a portrait video's, a widescreen one's, and a square picture's, whose rows are 112, 56, and 88 px tall. */
const PORTRAIT: PictureSize = { width: 1080, height: 1920 };
const WIDESCREEN: PictureSize = { width: 1920, height: 1080 };
const SQUARE: PictureSize = { width: 640, height: 640 };

/**
 * Mounts the page with a queue of `count` items, the first titled, each with its thumbnail's version as a library read
 * gives it, plays the entry at `playing` unless it's null, and opens the Queue tab. Each entry's thumbnail takes the
 * size in `sizes` at its index, the sizes repeating, or with none, no size, as the shortest row. With `connect`, the page
 * connects to the server first.
 */
async function mountQueue(count: number, playing: number | null = null, { connect = false, sizes = [] as PictureSize[] } = {}) {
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
    services.store.addToQueue([{ item: item(5), thumbnailVersion: null, hasThumbnail: false }], "end");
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
    services.store.addToQueue([{ item: item(3), thumbnailVersion: null }], "end");

    latestStream().emit("itemsRemoved", 1, { itemIds: ["item-2", "item-3"] });
    await flush();

    expect(shownRows()).toEqual(["Opening night (played)", "clip 2 (playing)", "clip 4 (upcoming)"]);
    expect(video().src).toBe(mediaUrl(2));
  });

  it("clears every entry from Queue actions, the playing one included, which stops, asking first while entries that haven't played would go, ending the selection, and then offers no Clear queue", async () => {
    const { services } = await mountQueue(4, 1);
    await click(check("clip 2"));
    await click(check("clip 3"));

    await click(menuItemIn(await openActions(), "Clear queue"));
    await click(buttonIn(dialogWith(clearQueueQuestion(2)), "Cancel"));
    expect([queued(services), selectedRows(), services.store.current.peek()?.itemId]).toEqual([["item-1", "item-2", "item-3", "item-4"], ["clip 2", "clip 3"], "item-2"]);

    await click(menuItemIn(await openActions(), "Clear queue"));
    await click(buttonIn(dialogWith(clearQueueQuestion(2)), "Clear"));
    expect([shownRows(), selecting(), services.store.current.peek(), video().style.display]).toEqual([[], false, null, "none"]);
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
    expect([shownRows(), selectedRows(), video().src]).toEqual([["Opening night (played)", "clip 2 (played)", "clip 4 (played)", "clip 3 (playing)"], ["clip 2"], mediaUrl(3)]);
    expect(server.sessionStarts("item-3")).toHaveLength(1);
    expect(menuLabels(await openActions())).toEqual(new Set(["Play next", "Add to queue", "Remove from queue", "Clear selection", "Clear queue", "Auto scroll"]));
  });

  it("clears played entries and the playing one without asking", async () => {
    const { services } = await mountQueue(3, 2);

    await click(menuItemIn(await openActions(), "Clear queue"));
    expect(document.querySelector("dialog[open]")).toBeNull();
    expect([queued(services), services.store.current.peek()]).toEqual([[], null]);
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
    expect([playing.style.top, playing.style.height, playing.querySelector<HTMLElement>(".queue-picture")!.style.height]).toEqual([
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

  it("shows a movie's poster in its row while Show movie posters is on, as tall as the poster makes it, and its thumbnail while it's off", async () => {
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
    await waitFor(() => expect(row("clip 6").querySelector("img")?.src).toBe(`${API_BASE_URL}/api/poster/item-6?v=p-6`));
    expect(row("clip 6").style.height).toBe("112px");

    await flush();
    const picture = () => [row("clip 6").querySelector("img")!.src, row("clip 6").style.height];

    services.library.setMoviePosters(false);
    await flush();
    expect(picture()).toEqual([`${API_BASE_URL}/api/thumbnail/item-6?v=v-6`, "56px"]);
    services.library.setMoviePosters(true);
    await flush();
    expect(picture()).toEqual([`${API_BASE_URL}/api/poster/item-6?v=p-6`, "112px"]);
  });

  it("shows a movie's poster in its row though the movie has no thumbnail", async () => {
    const { services, server } = await mountQueue(2, 0);
    server.on("POST", "/api/random", () => randomAnswer(item(6)));
    server.on("POST", "/api/library/items", () =>
      json({ items: [testItemResponse({ id: "item-6", hasThumbnail: false, posterVersion: "p-6", posterWidth: 500, posterHeight: 750 })] })
    );
    void services.player.pickRandom();
    await waitFor(() => expect(row("clip 6").style.height).toBe("112px"));
    expect(row("clip 6").querySelector("img")?.src).toBe(`${API_BASE_URL}/api/poster/item-6?v=p-6`);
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
    services.store.addToQueue([{ item: item(101), thumbnailVersion: null }], "end");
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
  it("opens on a right-click on a row, ringing it, with Select, Play next, Add to queue, and Remove from queue, the playing row's too", async () => {
    await mountQueue(4, 1);

    const menu = await rowMenu("clip 3");
    expect(menuLabels(menu)).toEqual(new Set(["Select", "Play next", "Add to queue", "Remove from queue"]));
    expect(ringed("clip 3")).toBe(true);
    await pressOutside();
    expect([contextMenuShown(), ringed("clip 3")]).toEqual([null, false]);

    expect(menuLabels(await rowMenu("clip 2"))).toEqual(new Set(["Select", "Play next", "Add to queue", "Remove from queue"]));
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

  it("takes the playing row out with Remove from queue, which stops it, keeping the queue's place, so Play plays the entry after it", async () => {
    const { services, server } = await mountQueue(4, 1);

    await click(menuItemIn(await rowMenu("clip 2"), "Remove from queue"));
    expect(shownRows()).toEqual(["Opening night (played)", "clip 3 (upcoming)", "clip 4 (upcoming)"]);
    expect([services.store.current.peek(), video().style.display]).toEqual([null, "none"]);

    await click(document.getElementById("play-btn")!);
    await waitFor(() => expect(video().src).toBe(mediaUrl(3)));
    expect(shownRows()).toEqual(["Opening night (played)", "clip 3 (playing)", "clip 4 (upcoming)"]);
    expect(server.sessionStarts("item-2")).toHaveLength(1);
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

    services.store.addToQueue([{ item: item(STARTING_QUEUE_LIMIT), thumbnailVersion: null }], "end");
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

    services.store.addToQueue(Array.from({ length: STARTING_QUEUE_LIMIT - 4 }, (_, index) => ({ item: item(index + 5), thumbnailVersion: null })), "end");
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

  it("acts on the selection from a selected row's menu: copies in queue order with Play next, and Remove from queue taking every selected entry out, the playing one included, which stops", async () => {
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
    expect([queued(services), services.store.current.peek()]).toEqual([["item-1", "item-2", "item-5", "item-3", "item-4"], null]);
    // Nothing before the playing entry stays, so the queue counts as not started.
    expect([selecting(), services.store.queueIndex.peek()]).toEqual([false, -1]);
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

    services.store.addToQueue([{ item: item(201), thumbnailVersion: null }], "end");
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

  it("moves nothing as Stop ends playback, and the tab then opens at the queue's top, since Stop forgot its place", async () => {
    const { services } = await mountQueue(200, 120);
    const asked = smoothScrolls();

    services.player.stop();
    await flush();
    expect([asked, list().scrollTop]).toEqual([[], centered(120)]);

    await click(document.getElementById("panel-tab-library")!);
    await click(document.getElementById("panel-tab-queue")!);
    expect([asked, list().scrollTop]).toEqual([[], 0]);
  });

  it("moves nothing as Play after Stop starts the entry that last played again, leaving the list where the user scrolled it", async () => {
    const { services } = await mountQueue(200, 0);
    const asked = smoothScrolls();
    services.player.stop();
    await flush();
    await scrollListTo(1000);

    await click(document.getElementById("play-btn")!);
    await waitFor(() => expect(services.store.current.peek()?.itemId).toBe("item-1"));
    await flush();
    expect([asked, list().scrollTop]).toEqual([[], 1000]);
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

  it("centers the playing row again as Show movie posters changes, which changes the heights of the movies' rows before it", async () => {
    const { services } = await mountQueue(200, 150);
    services.library.setMoviePosters(false);
    await flush();
    const poster = { version: "p", width: 500, height: 750 };
    services.store.takePictures(
      new Map(Array.from({ length: 100 }, (_, index) => [`item-${index + 1}`, { thumbnailVersion: `v-item-${index + 1}`, hasThumbnail: true, poster }]))
    );
    await flush();
    const asked = smoothScrolls();

    services.library.setMoviePosters(true);
    await flush();
    const playingTop = 100 * 112 + 50 * QUEUE_ROW_MIN_HEIGHT;
    expect(asked).toEqual([playingTop + QUEUE_ROW_MIN_HEIGHT / 2 - VIEWPORT / 2]);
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

describe("dragging Library tiles into the queue", () => {
  /** How far down the window the Queue list starts. */
  const LIST_TOP = 100;
  /** A point over the list, `y` pixels down the window. */
  const overList = (y: number) => ({ x: panelBox("right").left + 120, y });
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
  async function mountBoth(count: number, playing: number | null, tiles = 4, { width = 1400, together = false, row = libraryRow } = {}) {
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
      -1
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

  /** Where the Queue list sits in its panel while it shows. */
  function listBox(): DOMRect {
    const panel = panelBox("right");
    return new DOMRect(panel.left, LIST_TOP, panel.width, VIEWPORT);
  }

  /**
   * Lays out, as happy-dom doesn't, each panel that shows, its tab row 16 px from its top, its 44 px tab icons and the
   * merged row's 1 px divider 4 px apart from 8 px in, the Queue list and its rows while they show, and each tile 90 px
   * wide and 160 tall.
   */
  function layOut(): void {
    list().style.overflowY = "auto";
    const original = Element.prototype.getBoundingClientRect;
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      const element = this as HTMLElement;
      if (element.id === "queue-list") {
        return element.closest("[hidden]") ? new DOMRect() : listBox();
      }
      if (element.classList.contains("queue-row")) {
        const box = listBox();
        return new DOMRect(box.left, box.top + parseFloat(element.style.top) - list().scrollTop, box.width, parseFloat(element.style.height));
      }
      if (element.classList.contains("library-grid-tile")) {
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
    Object.defineProperty(list(), "scrollHeight", { configurable: true, get: () => parseFloat(list().querySelector<HTMLElement>(".queue-rows")!.style.height) });
  }

  function tile(index: number): HTMLElement | null {
    return document.querySelector<HTMLElement>(`.library-grid-tile[data-item-id="item-${index}"]`);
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

  /** Each rendered row's slide, by name, in the queue's order. */
  function slides(): string[] {
    return rows().map((element) => `${nameOf(element)} ${element.style.transform || "-"}`);
  }

  it("opens a gap as tall as the row a movie's tile joins as: its poster's while Show movie posters is on, its thumbnail's once it's off", async () => {
    const movie = (index: number) =>
      index === 101
        ? { ...libraryRow(index), thumbnailWidth: WIDESCREEN.width, thumbnailHeight: WIDESCREEN.height, posterVersion: "p-101", posterWidth: 500, posterHeight: 750 }
        : libraryRow(index);
    const { services } = await mountBoth(4, 1, 4, { row: movie });

    await lift(101, overList(120));
    expect(slides()).toEqual([1, 2, 3, 4].map((index) => `clip ${index} translateY(112px)`));
    await moveTo(OVER_PLAYER);
    await dropAt(101, OVER_PLAYER);

    services.library.setMoviePosters(false);
    await flush();
    layOut();
    await lift(101, overList(120));
    expect(slides()).toEqual([1, 2, 3, 4].map((index) => `clip ${index} translateY(56px)`));
    await moveTo(OVER_PLAYER);
    await dropAt(101, OVER_PLAYER);
  });

  // The rows are 56 px tall from the list's top at 100 px, so their middles are at 128, 184, 240, and 296 px.
  it.each([
    ["above the playing row", 170, ["item-1", "item-101", "item-2", "item-3", "item-4"]],
    ["just below the playing row", 200, ["item-1", "item-2", "item-101", "item-3", "item-4"]],
    ["after the last row", 500, ["item-1", "item-2", "item-3", "item-4", "item-101"]]
  ])("adds a tile dragged by mouse into the Queue list in the other panel %s, without playing it and with no popup", async (_where, y, order) => {
    const { services } = await mountBoth(4, 1);

    await lift(101, overList(y));
    await dropAt(101, overList(y));

    expect(queued(services)).toEqual(order);
    expect([services.store.current.peek()?.itemId, video().src, popupsShown()]).toEqual(["item-2", mediaUrl(2), []]);
  });

  it("opens a gap as tall as the tile's row where it would land, following the pointer, and closes it once the tile leaves", async () => {
    await mountBoth(4, 1);

    await lift(101, overList(200));
    expect(slides()).toEqual(["clip 1 -", "clip 2 -", `clip 3 translateY(${TILE_ROW_HEIGHT}px)`, `clip 4 translateY(${TILE_ROW_HEIGHT}px)`]);
    await moveTo(overList(120));
    expect(slides()).toEqual([1, 2, 3, 4].map((index) => `clip ${index} translateY(${TILE_ROW_HEIGHT}px)`));
    await moveTo(OVER_PLAYER);
    expect(slides()).toEqual(["clip 1 -", "clip 2 -", "clip 3 -", "clip 4 -"]);
    await dropAt(101, OVER_PLAYER);
  });

  it("follows the pointer with a lifted copy of the tile's picture, scaled to a queue thumbnail's width around the point the pointer took, the tile staying where it is", async () => {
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
    expect([shown.querySelector(".tile-drag-count"), tile(101)!.isConnected]).toEqual([null, true]);
    await dropAt(101, OVER_PLAYER);
    expect(copy()).toBeNull();
  });

  it("changes nothing for a tile dropped anywhere else, playing nothing", async () => {
    const { services } = await mountBoth(4, 1);

    await lift(101, OVER_PLAYER);
    await dropAt(101, OVER_PLAYER);

    expect([queued(services), services.store.current.peek()?.itemId, popupsShown()]).toEqual([["item-1", "item-2", "item-3", "item-4"], "item-2", []]);
  });

  it("adds a selected tile's whole selection in the Library's order, and an unselected tile alone, leaving the selection", async () => {
    const { services } = await mountBoth(4, 1);
    await select(103, 101);

    await lift(103, overList(200));
    expect(copy()!.querySelector(".tile-drag-count")?.textContent).toBe("2");
    await dropAt(103, overList(200));
    await waitFor(() => expect(queued(services)).toEqual(["item-1", "item-2", "item-101", "item-103", "item-3", "item-4"]));

    // Below the last row: the two portrait rows the selection added are 112 px tall, so the rows end at 548 px.
    await lift(102, overList(600));
    expect(copy()!.querySelector(".tile-drag-count")).toBeNull();
    await dropAt(102, overList(600));
    expect(queued(services).at(-1)).toBe("item-102");
    expect([101, 102, 103].map((index) => tile(index)!.classList.contains("is-selected"))).toEqual([true, false, true]);
    expect(popupsShown()).toEqual([]);
  });

  it("opens no gap for more files than the queue has room for, the copy saying why, and a drop there changes nothing", async () => {
    const { services } = await mountBoth(4, 1);
    services.store.setQueueLimit(5);
    await select(101, 102);

    await lift(101, overList(200));
    expect([slides(), copy()!.querySelector(".tile-drag-reason")?.textContent]).toEqual([
      ["clip 1 -", "clip 2 -", "clip 3 -", "clip 4 -"],
      roomReason(2, 1)
    ]);
    await dropAt(101, overList(200));
    expect([queued(services), services.queueFull.shown.peek()]).toEqual([["item-1", "item-2", "item-3", "item-4"], false]);

    // One file fits until a pick fills the queue mid-drag, which closes the gap.
    await lift(103, overList(200));
    expect([slides()[2], copy()!.querySelector(".tile-drag-reason")]).toEqual([`clip 3 translateY(${TILE_ROW_HEIGHT}px)`, null]);
    services.store.addToQueue([{ item: item(9), thumbnailVersion: null }], "end");
    await moveTo(overList(201));
    expect([slides(), copy()!.querySelector(".tile-drag-reason")?.textContent]).toEqual([
      ["clip 1 -", "clip 2 -", "clip 3 -", "clip 4 -", "clip 9 -"],
      QUEUE_FULL
    ]);
    await dropAt(103, overList(201));
    expect(queued(services)).toEqual(["item-1", "item-2", "item-3", "item-4", "item-9"]);
  });

  it("changes nothing for a tile dropped in the list as a pick fills the queue, opening no dialog", async () => {
    const { services } = await mountBoth(4, 1);
    services.store.setQueueLimit(5);

    await lift(101, overList(200));
    services.store.addToQueue([{ item: item(9), thumbnailVersion: null }], "end");
    await dropAt(101, overList(200));
    expect([queued(services), popupsShown(), services.queueFull.shown.peek()]).toEqual([
      ["item-1", "item-2", "item-3", "item-4", "item-9"],
      [],
      false
    ]);
  });

  it("lands at its place though a pick joins the end mid-drag", async () => {
    const { services } = await mountBoth(4, 1);

    await lift(101, overList(200));
    services.store.addToQueue([{ item: item(9), thumbnailVersion: null }], "end");
    await flush();
    await dropAt(101, overList(200));

    expect(queued(services)).toEqual(["item-1", "item-2", "item-101", "item-3", "item-4", "item-9"]);
  });

  it("lands at its place though the oldest entries drop mid-drag, the rows staying where they were in the list", async () => {
    const { services } = await mountBoth(40, 30);
    services.store.setDropOldest(true);
    services.store.setQueueLimit(40);
    await scrollListTo(20 * QUEUE_ROW_MIN_HEIGHT);
    // Just below clip 24's middle, the fourth row in view.
    const y = LIST_TOP + 3 * QUEUE_ROW_MIN_HEIGHT + QUEUE_ROW_MIN_HEIGHT / 2 + 10;

    await lift(101, overList(y));
    services.store.addToQueue([{ item: item(41), thumbnailVersion: null }], "end");
    await flush();
    expect([queued(services)[0], list().scrollTop]).toEqual(["item-2", 19 * QUEUE_ROW_MIN_HEIGHT]);
    await moveTo(overList(y + 1));
    await dropAt(101, overList(y + 1));

    // Its own joining drops one more of the oldest.
    const at = queued(services).indexOf("item-101");
    expect([queued(services)[0], queued(services).slice(at - 2, at + 2)]).toEqual(["item-3", ["item-23", "item-24", "item-101", "item-25"]]);
  });

  /** Selects the tiles of `indexes` with Ctrl+clicks. */
  async function select(...indexes: number[]): Promise<void> {
    for (const index of indexes) {
      fireEvent.click(tile(index)!, { ctrlKey: true });
    }
    await flush();
  }

  it("lands a selection at its place though the oldest entries drop while it's read", async () => {
    const { services, server } = await mountBoth(6, 4);
    services.store.setDropOldest(true);
    services.store.setQueueLimit(7);
    await select(101, 102);

    // Before clip 6, its middle at 408 px.
    const release = server.hold("POST", "/api/library/items");
    await lift(101, overList(400));
    await dropAt(101, overList(400));
    services.store.addToQueue([9, 10].map((index) => ({ item: item(index), thumbnailVersion: null })), "end");
    expect(queued(services)[0]).toBe("item-2");
    release();

    await waitFor(() => expect(queued(services)).toEqual(["item-4", "item-5", "item-101", "item-102", "item-6", "item-9", "item-10"]));
  });

  it("lands a selection at the queue's front once the entry after its place drops to make room for it", async () => {
    const { services } = await mountBoth(4, 2);
    services.store.setDropOldest(true);
    services.store.setQueueLimit(5);
    await select(101, 102);

    // Before clip 1, the first row.
    await lift(101, overList(110));
    await dropAt(101, overList(110));

    await waitFor(() => expect(queued(services)).toEqual(["item-101", "item-102", "item-2", "item-3", "item-4"]));
    expect(services.store.current.peek()?.itemId).toBe("item-3");
  });

  it("scrolls the list under a pointer near its edges", async () => {
    await mountBoth(40, null);

    await lift(101, overList(LIST_TOP + VIEWPORT - 10));
    await nextFrame();
    expect(list().scrollTop).toBeGreaterThan(0);
    const scrolled = list().scrollTop;
    await moveTo(overList(LIST_TOP + 5));
    await nextFrame();
    expect(list().scrollTop).toBeLessThan(scrolled);
    await dropAt(101, OVER_PLAYER);
  });

  it("asks before a dropped tile's file already in the queue joins, offering Add anyway beside Cancel, which leaves the queue as it was", async () => {
    const { services } = await mountBoth(4, 1);
    services.store.addToQueue([{ item: item(101), thumbnailVersion: null }], "end");

    await lift(101, overList(200));
    await dropAt(101, overList(200));
    await waitFor(() => expect(findDialog(duplicatesQuestion(1, 1))).not.toBeNull());
    expect(buttonsIn(dialogWith(duplicatesQuestion(1, 1)))).toEqual(new Set(["Cancel", ADD_ANYWAY]));
    await click(buttonIn(dialogWith(duplicatesQuestion(1, 1)), "Cancel"));
    expect(queued(services)).toEqual(["item-1", "item-2", "item-3", "item-4", "item-101"]);

    await lift(101, overList(200));
    await dropAt(101, overList(200));
    await click(buttonIn(dialogWith(duplicatesQuestion(1, 1)), ADD_ANYWAY));
    expect([queued(services), popupsShown()]).toEqual([["item-1", "item-2", "item-101", "item-3", "item-4", "item-101"], []]);
  });

  it("adds a tile dropped on an empty queue as its only entry", async () => {
    const { services } = await mountBoth(0, null);

    await lift(101, overList(200));
    await dropAt(101, overList(200));

    expect(queued(services)).toEqual(["item-101"]);
  });

  it("waits for a tile's drop before centering a playing entry that changed while it was dragged", async () => {
    const { services } = await mountBoth(40, 20);
    const asked: number[] = [];
    vi.spyOn(Element.prototype, "scrollTo").mockImplementation(function (this: Element, options?: ScrollToOptions | number) {
      if (typeof options === "object" && options.behavior === "smooth") {
        asked.push(options.top ?? 0);
      }
    });

    await lift(101, overList(300));
    services.player.playEntry(services.store.queue.peek()[25]!.key);
    await waitFor(() => expect(video().src).toBe(mediaUrl(26)));
    await flush();
    expect(asked).toEqual([]);

    await dropAt(101, overList(300));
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

    /** Whether the Queue list shows, as it does on the Queue subtab of a Queue tab that shows. */
    function listShows(): boolean {
      return list().closest("[hidden]") === null;
    }

    /** Whether the Queue tab's icon shows it's the target of the tile held over it. */
    function targeted(): boolean {
      return tabIcon("queue").classList.contains("is-drop-target");
    }

    /** A point under the tab rows, above the list, over no target. */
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

    it("adds a tile dropped in the list once the Queue tab opened under it where it was dropped, with no popup, the Queue tab staying shown", async () => {
      const { services } = await mountBoth(4, 1, 4, { width: 1100, together: true });

      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      await lift(101, centerOf(tabIcon("queue")));
      await vi.advanceTimersByTimeAsync(QUEUE_ICON_HOLD_MS);
      // Just below the playing row, clip 2, whose middle is at 184 px.
      await moveTo(overList(200));
      await dropAt(101, overList(200));

      expect([queued(services), popupsShown(), shownPages()]).toEqual([["item-1", "item-2", "item-101", "item-3", "item-4"], [], ["queue"]]);
      expect(services.store.current.peek()?.itemId).toBe("item-2");
    });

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
