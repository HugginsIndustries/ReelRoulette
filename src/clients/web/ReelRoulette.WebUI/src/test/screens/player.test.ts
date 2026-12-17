// @vitest-environment happy-dom
import { fireEvent, screen, waitFor, within } from "@testing-library/preact";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { statusLogLine } from "../../logging/relayLogLines";
import { DOUBLE_TAP_MS } from "../../playback/mediaGestures";
import { LOOP_FAILED_REASON, LOOP_LOADING_REASON } from "../../playback/player";
import { HIDE_CONTROLS_KEY } from "../../playback/playerControls";
import { SEEK_INDICATOR_MS } from "../../playback/seekIndicator";
import type { AppStore, PlaybackItem } from "../../state/appStore";
import { RELOAD_PLACE_KEY } from "../../state/reloadPlace";
import { DEFAULT_MENU_HOLD_MS } from "../../settings/settings";
import { MENU_CHECKED_CLASS } from "../../ui/menuModel";
import { LOOP_OFF_REASON } from "../../ui/Player";
import { FILE_NOT_IN_LIBRARY, LIBRARY_EMPTY } from "../serverReasons";
import {
  API_BASE_URL,
  buttonIn,
  CLEAR_EDGE_X,
  click,
  closeNotices,
  contextMenuPlace,
  contextMenuShown,
  continueButton,
  CONTROL_TOKEN,
  currentStyle,
  dialogWith,
  type FakeGain,
  FakeServer,
  holdReload,
  FakeWebAudio,
  findDialog,
  flagAnswer,
  flush,
  IPHONE_USER_AGENT,
  json,
  keepSetting,
  keptSetting,
  menuIcons,
  menuItemIn,
  menuLabels,
  type MountedPage,
  mountPage,
  mountWithServices,
  movePointer,
  openNotices,
  pageReady,
  panelCloseButton,
  panelElement,
  playIntoEndWindow,
  popupsShown,
  pressStars,
  randomAnswer,
  ratingAnswer,
  ratingRequests,
  releasePointer,
  resetPage,
  rightClick,
  serveControlFromAnotherMachine,
  sessionAnswer,
  settle,
  setViewport,
  starsShown,
  status,
  stubCanvas,
  stubClipboard,
  stubContextMenuSize,
  stubElementProperty,
  stubFullscreenApi,
  stubLayoutSize,
  stubReadOnlyVolume,
  stubStarLayout,
  stubTabHidden,
  tapPage,
  tapStars,
  typeToken,
  unauthorizedLogLine,
  useStylesheet,
  VERSION_ANSWER,
  xFor
} from "./pageHarness";
import { testItemResponse } from "../contractFixtures";

const VIDEO_ITEM = {
  id: "C:\\media\\holiday clip.mp4",
  itemId: "item-video",
  fileName: "holiday clip.mp4",
  mediaType: "video",
  durationSeconds: 65,
  isFavorite: false,
  isBlacklisted: false
};

const SECOND_VIDEO = {
  id: "C:\\media\\sunset.mp4",
  itemId: "item-video-2",
  fileName: "sunset.mp4",
  mediaType: "video",
  durationSeconds: 30,
  isFavorite: false,
  isBlacklisted: false
};

const PHOTO_ITEM = {
  id: "C:\\media\\beach.jpg",
  itemId: "item-photo",
  fileName: "beach.jpg",
  mediaType: "photo",
  durationSeconds: null,
  isFavorite: false,
  isBlacklisted: false
};

const VIDEO_URL = `${API_BASE_URL}/api/media/item-video?token=t`;
const SECOND_VIDEO_URL = `${API_BASE_URL}/api/media/item-video-2?token=t`;
const PHOTO_URL = `${API_BASE_URL}/api/media/item-photo?token=t`;
const EMPTY_STATE_TEXT = "Tap to play, or open the panel to choose a preset or filter.";

/** Answers random picks with these items in order, then keeps answering with the last one. */
function answerRandom(server: FakeServer, ...items: unknown[]): void {
  let next = 0;
  server.on("POST", "/api/random", () => randomAnswer(items[Math.min(next++, items.length - 1)]));
}

/**
 * A server answering random picks as `answerRandom` does, for a page whose profile turns Pick ahead off, so the player's
 * own pick at the queue's end is what plays next.
 */
function serverPicking(...items: unknown[]): FakeServer {
  const server = new FakeServer();
  keepSetting("playback.pickAhead", 0);
  answerRandom(server, ...items);
  server.on("POST", "/api/tag-editor/model", () => json({ categories: [], tags: [], tagCounts: [], itemCount: 0 }));
  server.on("GET", "/api/sources", () => json([]));
  return server;
}


async function mount(server: FakeServer): Promise<MountedPage> {
  const page = mountPage({ server });
  await flush();
  return page;
}

/** Mounts the page and plays the first random pick. */
async function mountAndPlay(server: FakeServer): Promise<MountedPage> {
  const page = await mount(server);
  await click(emptyState());
  return page;
}

function video(): HTMLVideoElement {
  return document.getElementById("video") as HTMLVideoElement;
}

function photo(): HTMLImageElement {
  return screen.getByAltText("Photo") as HTMLImageElement;
}

function emptyState(): HTMLElement {
  return screen.getByText(EMPTY_STATE_TEXT);
}

function seekSlider(): HTMLInputElement {
  return screen.getByRole("slider", { name: "Seek", hidden: true }) as HTMLInputElement;
}

/** The scrub bar while a photo shows, when it is the photo's timer. */
function photoTimerBar(): HTMLInputElement {
  return screen.getByRole("slider", { name: "Photo timer", hidden: true }) as HTMLInputElement;
}

function seekRow(): HTMLElement {
  return document.getElementById("seek-row") as HTMLElement;
}

/** The volume slider, at the end of the seek row. */
function volumeSlider(): HTMLInputElement {
  return screen.getByRole("slider", { name: "Volume", hidden: true }) as HTMLInputElement;
}

function volumeWrap(): HTMLElement {
  return document.getElementById("volume-wrap") as HTMLElement;
}

function moveVolume(value: number): void {
  fireEvent.input(volumeSlider(), { target: { value: String(value) } });
}

function timeDisplay(): string {
  return document.getElementById("time-display")?.textContent ?? "";
}

function mediaArea(): HTMLElement {
  return document.getElementById("media-container") as HTMLElement;
}

function stage(): HTMLElement {
  return document.getElementById("fullscreen-stage") as HTMLElement;
}

function overlay(id: "library-overlay" | "filter-dialog" | "tag-editor"): HTMLElement {
  return document.getElementById(id) as HTMLElement;
}

type PanelTabName = "Library" | "Filter" | "Tags";

const PANEL_PAGES: Record<PanelTabName, string> = {
  Library: "panel-page-library",
  Filter: "panel-page-filter",
  Tags: "panel-page-tags"
};

function panel(): HTMLElement {
  return panelElement();
}

/** Whether the panel is open on `tab`. */
function isShowing(tab: PanelTabName): boolean {
  return !panel().hidden && !(document.getElementById(PANEL_PAGES[tab]) as HTMLElement).hidden;
}

/** Opens the panel with the panel button, then shows `tab` with its tab in the panel's tab row if it opened on another. */
async function openPanel(tab: PanelTabName): Promise<void> {
  if (panel().hidden) {
    await click(button("Open panel"));
  }
  if (!isShowing(tab)) {
    const tabRow = panel().querySelector(".panel-tablist") as HTMLElement;
    await click(within(tabRow).getByRole("tab", { name: tab }));
  }
}

/** Closes the panel with its own Close, at the end of its tab row. */
async function closePanel(): Promise<void> {
  await click(panelCloseButton());
}

function button(name: string): HTMLButtonElement {
  return screen.getByRole("button", { name }) as HTMLButtonElement;
}

function iconOf(name: string): string {
  return button(name).textContent ?? "";
}

function isLit(name: string): boolean {
  return button(name).classList.contains("active");
}

/** Presses Repeat until its tooltip names `state`. */
async function repeatTo(state: "Repeat off" | "Repeat all" | "Repeat one"): Promise<void> {
  for (let press = 0; press < 3 && button("Repeat").title !== state; press++) {
    await click(button("Repeat"));
  }
}

/** The lines the page relayed for `text`, a message or a state with no message, whatever was playing. */
function relayedLines(server: FakeServer, text: string): string[] {
  return server.logLines().filter((line) => line.startsWith(`status=${text} hasCurrent=`));
}

/** The state the player's indicator shows, by its id, or null while it shows none. */
function indicatorState(): string | null {
  return document.getElementById("player-indicator")?.dataset.state ?? null;
}

function controlsShown(): boolean {
  return mediaArea().classList.contains("controls-visible");
}

/**
 * Sets Hide player controls to On click/tap before the page mounts, so a click or tap on the player hides the controls,
 * for tests that need them hidden.
 */
function hideControlsOnClick(): void {
  keepSetting(HIDE_CONTROLS_KEY, "click");
}

function isPseudoFullscreen(): boolean {
  return stage().classList.contains("fullscreen-pseudo");
}

/** The queue's items, in order. */
function queuedIds(store: Pick<AppStore, "queue">): string[] {
  return store.queue.value.map((entry) => entry.item.itemId);
}

function randomPicks(server: FakeServer): number {
  return server.requests("POST", "/api/random").length;
}

/**
 * The plays the page recorded: a video's once it reaches its end window, and a photo's once it has shown for Advance
 * after. A session's start counts none.
 */
function playRecords(server: FakeServer): number {
  return server.requests("POST", "/api/record-playback").length;
}

/** The popups showing, oldest first, as their text and second line. */
function popups(): Array<{ text: string; detail: string | null }> {
  return [...document.querySelectorAll<HTMLElement>("#toasts .toast:not(.is-leaving)")].map((toast) => ({
    text: toast.querySelector(".toast-text > div")?.textContent ?? "",
    detail: toast.querySelector(".toast-detail")?.textContent ?? null
  }));
}

/** The one-byte range requests the page sent to ask the server about a file whose media failed. */
function probes(server: FakeServer): string[] {
  return server.calls
    .filter((call) => call.method === "GET" && call.path.startsWith("/api/media/"))
    .map((call) => `${call.path} ${call.headers.get("Range")}`);
}

function storageKeys(storage: Storage): string[] {
  const keys: string[] = [];
  for (let i = 0; i < storage.length; i++) {
    keys.push(storage.key(i) ?? "");
  }
  return keys.sort();
}

async function swipe(target: Element, from: { x: number; y: number }, to: { x: number; y: number }): Promise<void> {
  fireEvent.touchStart(target, { touches: [{ clientX: from.x, clientY: from.y }] });
  fireEvent.touchEnd(target, { changedTouches: [{ clientX: to.x, clientY: to.y }] });
  await flush();
}

function ratingButton(): HTMLButtonElement {
  return document.getElementById("rating-btn") as HTMLButtonElement;
}

function ratingBadge(): HTMLElement {
  return ratingButton().querySelector<HTMLElement>(".rating-badge")!;
}

function ratingPopover(): HTMLElement {
  return document.getElementById("rating-popover") as HTMLElement;
}

/** The popover's stars, which are there only while it is open. */
function popoverStars(): HTMLElement {
  const stars = ratingPopover().querySelector<HTMLElement>(".rating");
  if (!stars) {
    throw new Error("The rating's popover is closed.");
  }
  return stars;
}

/** The rating's star as it shows: its name, whether it is lit, and its badge's text while the badge shows. */
function starShows(): [string | null, boolean, string | null] {
  const badge = ratingBadge();
  return [ratingButton().getAttribute("aria-label"), ratingButton().classList.contains("active"), badge.hidden ? null : badge.textContent];
}

/** Presses the rating's star with a mouse: the press, then its click. */
async function pressStar(): Promise<void> {
  fireEvent.pointerDown(ratingButton(), { pointerType: "mouse", button: 0 });
  await click(ratingButton());
}

/** An item as the random pick and a session's start give it with its rating. */
function rated<T extends object>(item: T, rating: number): T & { rating: number } {
  return { ...item, rating };
}

beforeEach(() => {
  resetPage();
});

/**
 * Fails a video that had played, and then the fresh session's stream its recovery sets, running `between` after the
 * first failure. A source that fails never plays, though happy-dom's play() fires playing at once, so the element's play
 * is held until both have failed.
 */
async function failVideoAndItsFreshSession(between?: () => void): Promise<void> {
  const element = video();
  element.play = async () => {};
  try {
    fireEvent.error(element);
    await flush();
    between?.();
    fireEvent.error(element);
    await flush();
  } finally {
    delete (element as unknown as { play?: unknown }).play;
  }
}

/**
 * Fails the video as a file this browser can't play does: it fails, its fresh session's stream fails too, and once its
 * retry, through a fresh session for the item `itemId` that says playback failed, has started, that fails as well.
 */
async function failVideoThroughItsRetry(server: FakeServer, itemId: string): Promise<void> {
  const retries = () => server.sessionStarts(itemId).filter((call) => call.body.playbackFailed === true).length;
  await failVideoAndItsFreshSession();
  const element = video();
  element.play = async () => {};
  try {
    await waitFor(() => expect(retries()).toBe(1));
    await flush();
    fireEvent.error(element);
    await flush();
  } finally {
    delete (element as unknown as { play?: unknown }).play;
  }
}

describe("random pick", () => {
  it("shows the empty state until something plays, and a click on it plays a random video", async () => {
    const server = serverPicking(VIDEO_ITEM);
    const page = await mount(server);
    expect(emptyState().style.display).not.toBe("none");
    expect(video().style.display).toBe("none");
    expect(photo().style.display).toBe("none");
    expect(seekRow().style.display).toBe("");
    expect(seekSlider().disabled).toBe(true);
    expect(timeDisplay()).toBe("0:00 / 0:00");

    await click(emptyState());

    const pick = server.requests("POST", "/api/random")[0]!.body;
    expect(pick).toMatchObject({
      includeVideos: true,
      includePhotos: true
    });
    expect(pick.filterState.favoritesMode).toBe("off");
    expect(video().src).toBe(VIDEO_URL);
    expect(video().style.display).toBe("block");
    expect(seekSlider().disabled).toBe(false);
    expect(emptyState().style.display).toBe("none");
    expect(photo().style.display).toBe("none");
    expect(video().paused).toBe(false);
    // Its play counts once it plays into its end window.
    expect(playRecords(server)).toBe(0);
    await playIntoEndWindow();
    expect(server.requests("POST", "/api/record-playback").map((call) => call.body)).toEqual([
      { itemId: "item-video", clientId: page.clientId(), sessionId: page.sessionId() }
    ]);
    // Playing is the normal state, which shows nothing and only relays.
    await waitFor(() => expect(server.logLines()).toContain(statusLogLine("Playing", VIDEO_ITEM, 1)));
  });

  it("relays the pick's steps to the server log without file names or media URLs", async () => {
    const server = serverPicking(VIDEO_ITEM);
    await mountAndPlay(server);

    await waitFor(() =>
      expect(server.logLines()).toEqual(
        expect.arrayContaining([
          "playback=start attempt=1 hasCurrent=true mediaType=video",
          "playback=video-onplaying attempt=1 hasCurrent=true",
          "status=Playing hasCurrent=true attempt=1"
        ])
      )
    );
    expect(server.logLines().some((line) => line.includes("holiday") || line.includes("token") || line.includes("item-video"))).toBe(false);
    // A load quicker than half a second shows no Loading… on the indicator, so relays none.
    expect(server.logLines().some((line) => line.startsWith("status=Loading"))).toBe(false);
  });

  it("starts from the Play button and from a click on the media area when nothing is playing", async () => {
    const server = serverPicking(VIDEO_ITEM);
    await mount(server);

    await click(button("Play/Pause"));
    expect(randomPicks(server)).toBe(1);
    expect(video().src).toBe(VIDEO_URL);

    resetPage();
    const second = serverPicking(VIDEO_ITEM);
    await mount(second);
    await click(mediaArea());
    expect(randomPicks(second)).toBe(1);
    expect(video().src).toBe(VIDEO_URL);
  });

  it("plays a photo in place of the video, reports when it loads, and skips it once the server says it is missing", async () => {
    const server = serverPicking(PHOTO_ITEM, SECOND_VIDEO);
    // The pick's session starts, and the recheck's start finds the file missing.
    let photoStarts = 0;
    server.onSession("item-photo", () =>
      photoStarts++ === 0 ? sessionAnswer(PHOTO_ITEM) : json({ error: "Media not found", code: "play_media_missing" }, 404)
    );
    server.on("GET", "/api/media/item-photo", () => json({ error: "Media not found" }, 404));
    await mountAndPlay(server);

    expect(photo().src).toBe(PHOTO_URL);
    expect(photo().style.display).toBe("block");
    expect(video().style.display).toBe("none");
    expect(emptyState().style.display).toBe("none");

    fireEvent.load(photo());
    await flush();
    await waitFor(() => expect(server.logLines()).toContain(statusLogLine("Playing", PHOTO_ITEM, 1)));
    // The server answers the range request for the file 404, and a fresh session's start says the file is missing too,
    // so the random pick is skipped.
    fireEvent.error(photo());
    await flush();
    expect(probes(server)).toEqual(["/api/media/item-photo bytes=0-0"]);
    expect(server.sessionStarts("item-photo")).toHaveLength(2);
    expect(openNotices()).toEqual([]);
    expect(popups()).toEqual([{ text: "Skipped a missing file.", detail: "beach.jpg" }]);
    expect(randomPicks(server)).toBe(2);
    expect(video().src).toBe(SECOND_VIDEO_URL);
    await waitFor(() =>
      expect(server.logLines()).toEqual(
        expect.arrayContaining([
          "playback=start attempt=1 hasCurrent=true mediaType=photo",
          "playback=photo-onload attempt=1 hasCurrent=true",
          "playback=photo-onerror attempt=1 hasCurrent=true",
          "playback=media-probe attempt=1 hasCurrent=true mediaType=photo statusCode=404 failure=missing",
          "playback=media-recheck-failed attempt=1 hasCurrent=true statusCode=404 code=play_media_missing",
          statusLogLine("Skipped a missing file.", PHOTO_ITEM, 1)
        ])
      )
    );
    // The popup's second line, the file name, isn't relayed.
    expect(server.logLines().some((line) => line.includes("beach") || line.includes("token"))).toBe(false);
  });

  it("says a video the server can't read couldn't load, and stops, once a fresh session's stream fails too", async () => {
    const server = serverPicking(VIDEO_ITEM, SECOND_VIDEO);
    server.on("GET", "/api/media/item-video", () => json({ error: "Media can't be read" }, 503));
    await mountAndPlay(server);

    // The video had played, so it first gets a fresh session, whose stream fails too, before it plays.
    await failVideoAndItsFreshSession(() => expect(openNotices()).toEqual([]));
    expect(openNotices()).toEqual(["This video couldn't load. The server may be waiting on a slow or disconnected drive or share."]);
    expect(probes(server)).toEqual(["/api/media/item-video bytes=0-0"]);
    expect(randomPicks(server)).toBe(1);
    expect(popups()).toEqual([]);
    await waitFor(() =>
      expect(server.logLines()).toEqual(
        expect.arrayContaining([
          "playback=video-onerror attempt=1 hasCurrent=true",
          "playback=recover attempt=1 hasCurrent=true",
          "playback=media-probe attempt=1 hasCurrent=true mediaType=video statusCode=503 failure=unreadable",
          statusLogLine("This video couldn't load. The server may be waiting on a slow or disconnected drive or share.", VIDEO_ITEM, 1)
        ])
      )
    );
  });

  it("holds a photo's timer under Autoplay once it stops on a photo that couldn't load, so nothing moves on past it", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const server = serverPicking(PHOTO_ITEM, SECOND_VIDEO);
    server.on("GET", "/api/media/item-photo", () => json({ error: "Media can't be read" }, 503));
    await mount(server);
    await click(button("Autoplay"));
    await click(emptyState());

    fireEvent.error(photo());
    await flush();
    expect(openNotices()).toEqual(["This photo couldn't load. The server may be waiting on a slow or disconnected drive or share."]);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(randomPicks(server)).toBe(1);
    expect(photo().style.display).toBe("block");
    expect(indicatorState()).toBeNull();
  });

  it("shows no eligible media, a refused pick, and a pick that cannot reach the server in the notice alone", async () => {
    const server = serverPicking(null);
    await mount(server);
    const failures: Array<[() => Response, string, string?]> = [
      [() => randomAnswer(null), "No eligible media for current filters."],
      [() => status(500), "Random selection failed.", "Random selection failed (HTTP 500)."],
      [() => json({ error: LIBRARY_EMPTY }, 503), `Random selection failed: ${LIBRARY_EMPTY}`, "Random selection failed (HTTP 503)."],
      [
        () => {
          throw new TypeError("Failed to fetch");
        },
        "Random selection failed: Couldn't reach the server."
      ],
      [
        () => new Response("<html>Bad gateway</html>", { status: 200, headers: { "Content-Type": "text/html" } }),
        "Random selection failed: The server sent an unexpected response.",
        "Random selection failed: The server sent an unexpected response (text/html)."
      ]
    ];
    for (const [answer, notice, logText = notice] of failures) {
      server.on("POST", "/api/random", answer);
      await click(emptyState());
      expect(openNotices()).toEqual([notice]);
      expect(indicatorState()).toBeNull();
      await waitFor(() => expect(server.logLines()).toContain(statusLogLine(logText, null, 0)));
      await closeNotices();
    }
    expect(emptyState().style.display).not.toBe("none");
    expect(playRecords(server)).toBe(0);
  });

  it("sends one pick at a time and gives up on one the server does not answer in 10 seconds", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const server = serverPicking(VIDEO_ITEM);
    server.on("POST", "/api/random", () => new Promise<Response>(() => {}));
    await mount(server);

    await click(emptyState());
    await click(button("Next"));
    await click(button("Play/Pause"));
    expect(randomPicks(server)).toBe(1);
    await vi.advanceTimersByTimeAsync(500);
    expect(indicatorState()).toBe("loading");

    await vi.advanceTimersByTimeAsync(9_500);
    expect(openNotices()).toEqual(["Random selection failed: The server didn't answer in time."]);
    expect(indicatorState()).toBeNull();
    expect(server.logLines()).toEqual(
      expect.arrayContaining([
        "playback=random-pick-timeout attempt=0 hasCurrent=false timeoutMs=10000",
        statusLogLine("Random selection failed: no answer within 10000 ms.", null, 0)
      ])
    );

    answerRandom(server, VIDEO_ITEM);
    await click(button("Next"));
    expect(randomPicks(server)).toBe(2);
    expect(video().src).toBe(VIDEO_URL);
  });
});

describe("transport", () => {
  it("plays and pauses the video and shows the matching icon", async () => {
    const server = serverPicking(VIDEO_ITEM);
    await mount(server);
    expect(iconOf("Play/Pause")).toBe("play_arrow");

    await click(emptyState());
    expect(iconOf("Play/Pause")).toBe("pause");

    await click(button("Play/Pause"));
    expect(video().paused).toBe(true);
    expect(iconOf("Play/Pause")).toBe("play_arrow");

    await click(button("Play/Pause"));
    expect(video().paused).toBe(false);
    expect(iconOf("Play/Pause")).toBe("pause");
    expect(randomPicks(server)).toBe(1);
  });

  it("picks at the end of the queue, and Previous and Next move through the queue without picking", async () => {
    const server = serverPicking(VIDEO_ITEM, SECOND_VIDEO, PHOTO_ITEM);
    await mount(server);

    await click(button("Previous"));
    expect(randomPicks(server)).toBe(0);
    expect(emptyState().style.display).not.toBe("none");

    await click(emptyState());
    await playIntoEndWindow();
    await click(button("Previous"));
    expect(video().src).toBe(VIDEO_URL);
    expect(playRecords(server)).toBe(1);

    await click(button("Next"));
    expect(randomPicks(server)).toBe(2);
    expect(video().src).toBe(SECOND_VIDEO_URL);
    await playIntoEndWindow(SECOND_VIDEO.durationSeconds);

    // A queue step starts a fresh session, after the pick's own, and its one play counts once its video plays into
    // its end window.
    await click(button("Previous"));
    expect(video().src).toBe(VIDEO_URL);
    expect(randomPicks(server)).toBe(2);
    expect(server.sessionStarts("item-video")).toHaveLength(2);
    expect(playRecords(server)).toBe(2);
    await playIntoEndWindow();
    expect(playRecords(server)).toBe(3);

    await click(button("Next"));
    expect(video().src).toBe(SECOND_VIDEO_URL);
    expect(randomPicks(server)).toBe(2);
    expect(server.sessionStarts("item-video-2")).toHaveLength(2);
    await playIntoEndWindow(SECOND_VIDEO.durationSeconds);
    expect(playRecords(server)).toBe(4);

    await click(button("Next"));
    expect(randomPicks(server)).toBe(3);
    expect(photo().src).toBe(PHOTO_URL);
    expect(document.getElementById("now-playing-name")!.textContent).toBe("beach");
  });
});

describe("a file that can't play", () => {
  const MKV_ITEM = { ...SECOND_VIDEO, id: "C:\\media\\Holiday.MKV", itemId: "item-mkv", fileName: "Holiday.MKV" };

  it("is skipped when Previous reaches it in the queue, with a Skipped files popup naming it", async () => {
    const server = serverPicking(VIDEO_ITEM, MKV_ITEM, SECOND_VIDEO);
    server.on("GET", "/api/media/item-mkv", () => new Response("x", { status: 206 }));
    await mountAndPlay(server);
    await click(button("Next"));
    await click(button("Next"));
    expect(video().src).toBe(SECOND_VIDEO_URL);

    await click(button("Previous"));
    expect(video().src).toContain("item-mkv");
    // happy-dom plays any source, so the video reads as having played and first gets a fresh session, whose stream fails too.
    await failVideoThroughItsRetry(server, "item-mkv");

    expect(probes(server)).toEqual(["/api/media/item-mkv bytes=0-0", "/api/media/item-mkv bytes=0-0"]);
    expect(popups()).toEqual([{ text: "Skipped a file this browser can't play.", detail: "Holiday.MKV" }]);
    expect(openNotices()).toEqual([]);
    expect(video().src).toBe(VIDEO_URL);
    await waitFor(() => expect(server.logLines()).toContain(statusLogLine("Skipped a file this browser can't play.", MKV_ITEM, 4)));
    expect(server.logLines().some((line) => line.includes("Holiday") || line.includes("token") || line.includes("item-"))).toBe(false);
  });

  it("shows a file chosen from the library its message, saying its format isn't supported", async () => {
    setViewport({ width: 600, height: 800 });
    stubLayoutSize();
    const server = serverPicking(VIDEO_ITEM);
    server.on("POST", "/api/library/query", () =>
      json({
        items: [{ id: "item-mkv", fullPath: MKV_ITEM.id, fileName: "Holiday.MKV", mediaType: 0, tagIds: [], hasThumbnail: false }],
        totalCount: 1,
        searchBaselineCount: 1
      })
    );
    server.onSession("item-mkv", () => sessionAnswer(MKV_ITEM));
    server.on("GET", "/api/media/item-mkv", () => new Response("x", { status: 200 }));
    mountPage({ server });
    await pageReady(server);
    await openPanel("Library");
    const tile = await waitFor(() => {
      const found = document.querySelector('.tile-grid-tile[data-item-id="item-mkv"]');
      expect(found).not.toBeNull();
      return found!;
    });
    await click(tile);
    // happy-dom plays any source, so the video reads as having played and first gets a fresh session, whose stream fails too.
    await failVideoThroughItsRetry(server, "item-mkv");

    expect(openNotices()).toEqual(["This video's format (.mkv) isn't supported in this browser."]);
    expect(popups()).toEqual([]);
    expect(randomPicks(server)).toBe(0);
  });

  it("keeps a video playing from where it was when its media token is lost, as on a server restart, with no message", async () => {
    const server = serverPicking(VIDEO_ITEM);
    const freshUrl = "/api/media/item-video?token=fresh";
    await mountAndPlay(server);
    server.onSession("item-video", () => sessionAnswer(VIDEO_ITEM, freshUrl));
    stubElementProperty(video(), "duration", 65);
    // Its play counts once it plays into its end window, and the recovery counts none again.
    await playIntoEndWindow();
    expect(playRecords(server)).toBe(1);
    video().currentTime = 40;

    fireEvent.error(video());
    await flush();
    expect(video().src).toBe(`${API_BASE_URL}${freshUrl}`);
    video().currentTime = 0;
    fireEvent.loadedMetadata(video());
    await flush();

    expect(video().currentTime).toBe(40);
    expect(video().paused).toBe(false);
    // The pick's session, and the one the recovery started.
    expect(server.sessionStarts("item-video")).toHaveLength(2);
    await playIntoEndWindow();
    expect(playRecords(server)).toBe(1);
    expect(openNotices()).toEqual([]);
    expect(popups()).toEqual([]);
    expect(probes(server)).toEqual([]);
  });

  it("holds the video's picture while a paused video swaps to a fresh session's stream, until it shows its place", async () => {
    const server = serverPicking(VIDEO_ITEM);
    await mountAndPlay(server);
    server.onSession("item-video", () => sessionAnswer(VIDEO_ITEM, "/api/media/item-video?token=fresh"));
    stubElementProperty(video(), "duration", 65);
    video().currentTime = 40;
    await click(button("Play/Pause"));
    expect(video().paused).toBe(true);
    // happy-dom has no picture and draws nothing, so the video has a picture and the canvas a 2D context here.
    stubElementProperty(video(), "readyState", 4);
    stubElementProperty(video(), "videoWidth", 1920);
    stubElementProperty(video(), "videoHeight", 1080);
    const held = document.getElementById("held-frame") as HTMLCanvasElement;
    stubElementProperty(held, "getContext", () => ({ drawImage() {} }));

    fireEvent.error(video());
    await flush();
    expect(video().src).toBe(`${API_BASE_URL}/api/media/item-video?token=fresh`);
    expect(held.style.display).toBe("block");
    fireEvent.loadedMetadata(video());
    await flush();
    expect(held.style.display).toBe("block");

    fireEvent.seeked(video());
    expect(held.style.display).toBe("none");
    expect(video().paused).toBe(true);
  });

  it("keeps it playing through a second server restart in the same video, once it has played again", async () => {
    const server = serverPicking(VIDEO_ITEM);
    let fresh = 0;
    await mountAndPlay(server);
    server.onSession("item-video", () => sessionAnswer(VIDEO_ITEM, `/api/media/item-video?token=fresh${++fresh}`));
    stubElementProperty(video(), "duration", 65);
    // Its play counts once it plays into its end window, and neither recovery counts it again.
    await playIntoEndWindow();
    expect(playRecords(server)).toBe(1);

    for (const [position, token] of [[20, "fresh1"], [50, "fresh2"]] as const) {
      video().currentTime = position;
      fireEvent.error(video());
      await flush();
      expect(video().src).toBe(`${API_BASE_URL}/api/media/item-video?token=${token}`);
      video().currentTime = 0;
      fireEvent.loadedMetadata(video());
      await flush();
      expect(video().currentTime).toBe(position);
      expect(video().paused).toBe(false);
    }

    // The pick's session, and one for each recovery.
    expect(server.sessionStarts("item-video")).toHaveLength(3);
    await playIntoEndWindow();
    expect(playRecords(server)).toBe(1);
    expect(openNotices()).toEqual([]);
    expect(popups()).toEqual([]);
    expect(probes(server)).toEqual([]);
  });
});

describe("favorite and blacklist", () => {
  it("send the playing item's id and the device's client id, light their buttons, and clear each other", async () => {
    const server = serverPicking(VIDEO_ITEM);
    server.on("POST", "/api/favorite", flagAnswer);
    server.on("POST", "/api/blacklist", flagAnswer);
    const page = await mount(server);
    const clientId = page.clientId();
    expect(clientId).not.toBe("");

    await click(button("Favorite"));
    await click(button("Blacklist"));
    expect(server.requests("POST", "/api/favorite")).toHaveLength(0);
    expect(server.requests("POST", "/api/blacklist")).toHaveLength(0);

    await click(emptyState());
    await click(button("Favorite"));
    expect(server.requests("POST", "/api/favorite")[0]!.body).toEqual({ itemId: "item-video", isFavorite: true, clientId });
    expect(isLit("Favorite")).toBe(true);

    await click(button("Blacklist"));
    expect(server.requests("POST", "/api/blacklist")[0]!.body).toEqual({ itemId: "item-video", isBlacklisted: true, clientId });
    expect(isLit("Blacklist")).toBe(true);
    expect(isLit("Favorite")).toBe(false);

    await click(button("Favorite"));
    expect(server.requests("POST", "/api/favorite")[1]!.body).toEqual({ itemId: "item-video", isFavorite: true, clientId });
    expect(isLit("Favorite")).toBe(true);
    expect(isLit("Blacklist")).toBe(false);

    await click(button("Favorite"));
    expect(server.requests("POST", "/api/favorite")[2]!.body).toEqual({ itemId: "item-video", isFavorite: false, clientId });
    expect(isLit("Favorite")).toBe(false);

    await click(button("Blacklist"));
    await click(button("Blacklist"));
    expect(isLit("Blacklist")).toBe(false);
    // Each pops up as Your actions and relays its text, without the item's name.
    await waitFor(() =>
      expect(server.logLines()).toEqual(
        expect.arrayContaining(
          ["Added to favorites", "Blacklisted", "Removed from favorites", "Removed from blacklist"].map((text) =>
            statusLogLine(text, VIDEO_ITEM, 1)
          )
        )
      )
    );
    expect(server.logLines().some((line) => line.includes("holiday"))).toBe(false);
  });

  it("show the session start's flags on Previous after a resync, for an item whose flags changed on the server", async () => {
    const server = serverPicking(VIDEO_ITEM, SECOND_VIDEO);
    server.on("POST", "/api/favorite", flagAnswer);
    const page = await mountAndPlay(server);
    await click(button("Favorite"));
    await click(button("Next"));
    await waitFor(() => expect(video().src).toBe(SECOND_VIDEO_URL));

    // A change elsewhere that the server announced only with a resync: the first video is now blacklisted.
    page.stream().emit("resyncRequired", 3, { reason: "bulkItemStateChanged", lastEventId: 2, currentRevision: 3 });
    await flush();
    server.onSession("item-video", () => sessionAnswer({ ...VIDEO_ITEM, isFavorite: false, isBlacklisted: true }));

    await click(button("Previous"));
    await waitFor(() => expect(video().src).toBe(VIDEO_URL));
    expect([isLit("Favorite"), isLit("Blacklist")]).toEqual([false, true]);
  });

  it("show an update the server refuses in the notice, with its reason when it gives one, and leave the buttons as they were", async () => {
    const server = serverPicking(VIDEO_ITEM);
    server.on("POST", "/api/favorite", () => status(500));
    server.on("POST", "/api/blacklist", () => json({ error: FILE_NOT_IN_LIBRARY }, 404));
    await mountAndPlay(server);

    await click(button("Favorite"));
    expect(openNotices()).toEqual(["Favorite update failed."]);
    expect(isLit("Favorite")).toBe(false);
    await waitFor(() => expect(server.logLines()).toContain(statusLogLine("Favorite update failed (HTTP 500).", VIDEO_ITEM, 1)));
    await closeNotices();

    await click(button("Blacklist"));
    expect(openNotices()).toEqual([`Blacklist update failed: ${FILE_NOT_IN_LIBRARY}`]);
    expect(isLit("Blacklist")).toBe(false);
    await waitFor(() => expect(server.logLines()).toContain(statusLogLine("Blacklist update failed (HTTP 404).", VIDEO_ITEM, 1)));
    expect([...relayedLines(server, "Added to favorites"), ...relayedLines(server, "Blacklisted")]).toEqual([]);
  });

  it("show an update that couldn't reach the server in the notice, without an unhandled rejection", async () => {
    const server = serverPicking(VIDEO_ITEM);
    const unreachable = () => {
      throw new TypeError("NetworkError when attempting to fetch resource.");
    };
    server.on("POST", "/api/favorite", unreachable);
    server.on("POST", "/api/blacklist", unreachable);
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    try {
      await mountAndPlay(server);

      await click(button("Favorite"));
      expect(openNotices()).toEqual(["Favorite update failed: Couldn't reach the server."]);
      await closeNotices();
      await click(button("Blacklist"));
      expect(openNotices()).toEqual(["Blacklist update failed: Couldn't reach the server."]);
      expect([isLit("Favorite"), isLit("Blacklist")]).toEqual([false, false]);
      await settle();
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off("unhandledRejection", unhandled);
    }
  });

  it("show only the pairing prompt for an update the server answers with 401, and log it", async () => {
    const server = serverPicking(VIDEO_ITEM);
    server.on("POST", "/api/favorite", () => status(401));
    server.on("POST", "/api/blacklist", () => status(401));
    await mountAndPlay(server);
    const prompt = screen.getByRole("button", { name: "Pair", hidden: true }).closest(".pair-section") as HTMLElement;
    expect(prompt.style.display).toBe("none");

    await click(button("Favorite"));
    await waitFor(() => expect(prompt.style.display).toBe("flex"));
    await click(button("Blacklist"));
    await settle();
    expect(openNotices()).toEqual([]);
    expect([isLit("Favorite"), isLit("Blacklist")]).toEqual([false, false]);
    expect([...relayedLines(server, "Added to favorites"), ...relayedLines(server, "Blacklisted")]).toEqual([]);
    await waitFor(() =>
      expect(server.logLines()).toEqual(
        expect.arrayContaining([
          unauthorizedLogLine("POST /api/favorite", { id: VIDEO_ITEM.id }, 1),
          unauthorizedLogLine("POST /api/blacklist", { id: VIDEO_ITEM.id }, 1)
        ])
      )
    );
  });

  it("follow item-state events for the playing item, an item played again shows its latest state, and another device's change pops up", async () => {
    const server = serverPicking(VIDEO_ITEM, SECOND_VIDEO);
    const page = await mountAndPlay(server);

    page.stream().emit("itemStateChanged", 2, { itemId: "item-video", path: VIDEO_ITEM.id, isFavorite: true, isBlacklisted: false });
    await flush();
    expect(isLit("Favorite")).toBe(true);

    await click(button("Next"));
    expect(isLit("Favorite")).toBe(false);

    page.stream().emit("itemStateChanged", 3, { itemId: "item-video", path: VIDEO_ITEM.id, isFavorite: false, isBlacklisted: true });
    await flush();
    expect(isLit("Blacklist")).toBe(false);

    // The session's start carries the state the event announced.
    server.onSession("item-video", () => sessionAnswer({ ...VIDEO_ITEM, isBlacklisted: true }));
    await click(button("Previous"));
    expect(isLit("Blacklist")).toBe(true);
    expect(isLit("Favorite")).toBe(false);

    page.stream().emit("itemStateChanged", 4, {
      itemId: "item-video",
      path: VIDEO_ITEM.id,
      isFavorite: false,
      isBlacklisted: false,
      previousIsFavorite: false,
      previousIsBlacklisted: true
    });
    await flush();
    expect(isLit("Blacklist")).toBe(false);
    // Each relays its text, leaving the item's name out.
    await waitFor(() =>
      expect(server.logLines()).toEqual(
        expect.arrayContaining([
          statusLogLine("Added to favorites on another device", VIDEO_ITEM, 1),
          statusLogLine("Blacklisted on another device", SECOND_VIDEO, 2),
          statusLogLine("Removed from blacklist on another device", VIDEO_ITEM, 3)
        ])
      )
    );
    expect(server.logLines().some((line) => line.includes("holiday"))).toBe(false);
  });

  /** One item's favorite and blacklist in a batch, with the ones before. */
  function batchItem(itemId: string, after: [boolean, boolean], before: [boolean, boolean]) {
    return { itemId, isFavorite: after[0], isBlacklisted: after[1], previousIsFavorite: before[0], previousIsBlacklisted: before[1] };
  }

  /** `count` other items a batch changed from `before` to `after`. */
  function otherItems(count: number, after: [boolean, boolean], before: [boolean, boolean]) {
    return Array.from({ length: count }, (_, index) => batchItem(`item-other-${index}`, after, before));
  }

  it("follow a batch's item states for the playing item and an item played again, and another device's batch pops up once", async () => {
    const server = serverPicking(VIDEO_ITEM, SECOND_VIDEO);
    const page = await mountAndPlay(server);

    page.stream().emit("bulkItemStateChanged", 2, {
      flag: "favorite",
      value: true,
      // One of the four named was a favorite already, so the batch changed three.
      count: 4,
      items: [batchItem("item-video", [true, false], [false, false]), ...otherItems(2, [true, false], [false, false])],
      clientId: "another-client"
    });
    await flush();
    expect(isLit("Favorite")).toBe(true);
    expect(popupsShown()).toEqual(["Added 3 items to favorites on another device"]);

    await click(button("Next"));
    page.stream().emit("bulkItemStateChanged", 3, {
      flag: "blacklist",
      value: true,
      count: 1234,
      items: [batchItem("item-video", [false, true], [true, false]), ...otherItems(1233, [false, true], [false, false])],
      clientId: "another-client"
    });
    await flush();
    expect(isLit("Blacklist")).toBe(false);
    expect(popupsShown()).toEqual(["Blacklisted 1,234 items on another device"]);

    // The session's start carries the state the batch announced.
    server.onSession("item-video", () => sessionAnswer({ ...VIDEO_ITEM, isBlacklisted: true }));
    await click(button("Previous"));
    expect(isLit("Blacklist")).toBe(true);
    expect(isLit("Favorite")).toBe(false);
    await waitFor(() =>
      expect(server.logLines()).toEqual(
        expect.arrayContaining([
          statusLogLine("Added 3 items to favorites on another device", VIDEO_ITEM, 1),
          statusLogLine("Blacklisted 1,234 items on another device", SECOND_VIDEO, 2)
        ])
      )
    );
  });

  it("another device's batch says what it did to how many items, and this device's own batch pops up nothing", async () => {
    const server = serverPicking(VIDEO_ITEM);
    const page = await mountAndPlay(server);

    page.stream().emit("bulkItemStateChanged", 2, {
      flag: "favorite",
      value: true,
      count: 4,
      items: [batchItem("item-video", [true, false], [false, false])],
      clientId: page.clientId()
    });
    await flush();
    // It still follows its own batch.
    expect(isLit("Favorite")).toBe(true);
    expect(popupsShown()).toEqual([]);

    const batches: Array<[{ flag: string; value: boolean; items: ReturnType<typeof otherItems> }, string]> = [
      [{ flag: "favorite", value: false, items: otherItems(2, [false, false], [true, false]) }, "Removed 2 items from favorites on another device"],
      [{ flag: "blacklist", value: false, items: otherItems(1, [false, false], [false, true]) }, "Removed 1 item from the blacklist on another device"]
    ];
    let revision = 3;
    for (const [batch, text] of batches) {
      page.stream().emit("bulkItemStateChanged", revision++, { ...batch, count: 5, clientId: "another-client" });
      await flush();
      expect(popupsShown()).toEqual([text]);
    }
    // A batch without a client id counts as another device's.
    page.stream().emit("bulkItemStateChanged", revision++, { flag: "favorite", value: true, count: 1, items: otherItems(1, [true, false], [false, false]) });
    await flush();
    expect(popupsShown()).toEqual(["Added 1 item to favorites on another device"]);
    expect(server.logLines().some((line) => line.includes("Added 4 items"))).toBe(false);
    // A batch that changed nothing, every item already as asked, pops up nothing.
    page.stream().emit("bulkItemStateChanged", revision++, { flag: "favorite", value: true, count: 3, items: [], clientId: "another-client" });
    await flush();
    expect(popupsShown()).toEqual(["Added 1 item to favorites on another device"]);
  });
});

describe("Repeat and autoplay", () => {
  /** The Repeat button's tooltip, icon, and whether it's lit, and whether the video loops. */
  function repeatShown(): string {
    return `${button("Repeat").title} ${iconOf("Repeat")} lit=${isLit("Repeat")} loop=${video().loop}`;
  }

  /** Queues the second video after what's queued, without playing it. */
  function queueSecondVideo(store: AppStore): void {
    store.addToQueue([{ item: { ...SECOND_VIDEO, mediaType: "video" } as PlaybackItem, thumbnailVersion: null }], "end");
  }

  it("Repeat steps through off, Repeat all, and Repeat one with two files queued, lit for both, with each state's icon and tooltip, Repeat one setting the video to loop, and Autoplay lights its button", async () => {
    const { store } = await mountWithServices(serverPicking(VIDEO_ITEM));
    await click(emptyState());
    await waitFor(() => expect(video().src).toBe(VIDEO_URL));
    queueSecondVideo(store);
    await flush();
    const shown = repeatShown;

    const states = [shown()];
    for (let press = 0; press < 3; press++) {
      await click(button("Repeat"));
      states.push(shown());
    }
    expect(states).toEqual([
      "Repeat off repeat lit=false loop=false",
      "Repeat all repeat lit=true loop=false",
      "Repeat one repeat_one lit=true loop=true",
      "Repeat off repeat lit=false loop=false"
    ]);

    await click(button("Autoplay"));
    expect(isLit("Autoplay")).toBe(true);
    await click(button("Autoplay"));
    expect(isLit("Autoplay")).toBe(false);
  });

  it("Repeat steps between off and Repeat one with one file queued, both showing repeat_one, a kept Repeat all showing and acting as Repeat one, and all three states come back with a file added, as with none queued", async () => {
    const { store } = await mountWithServices(serverPicking(VIDEO_ITEM));
    await click(button("Repeat"));
    expect(repeatShown()).toBe("Repeat all repeat lit=true loop=false");

    await click(emptyState());
    await waitFor(() => expect(video().src).toBe(VIDEO_URL));
    expect([repeatShown(), store.repeat.value]).toEqual(["Repeat one repeat_one lit=true loop=true", "all"]);
    const states = [];
    for (let press = 0; press < 3; press++) {
      await click(button("Repeat"));
      states.push(repeatShown());
    }
    expect(states).toEqual(["Repeat off repeat_one lit=false loop=false", "Repeat one repeat_one lit=true loop=true", "Repeat off repeat_one lit=false loop=false"]);

    store.setRepeat("all");
    await flush();
    expect(repeatShown()).toBe("Repeat one repeat_one lit=true loop=true");
    queueSecondVideo(store);
    await flush();
    expect(repeatShown()).toBe("Repeat all repeat lit=true loop=false");
    await click(button("Repeat"));
    expect(repeatShown()).toBe("Repeat one repeat_one lit=true loop=true");
  });

  it("Autoplay plays the next item when a video ends, unless Repeat one is on", async () => {
    const server = serverPicking(VIDEO_ITEM, SECOND_VIDEO, PHOTO_ITEM);
    await mountAndPlay(server);

    fireEvent.ended(video());
    await flush();
    expect(randomPicks(server)).toBe(1);

    await click(button("Autoplay"));
    fireEvent.ended(video());
    await flush();
    expect(randomPicks(server)).toBe(2);
    expect(video().src).toBe(SECOND_VIDEO_URL);

    await repeatTo("Repeat one");
    fireEvent.ended(video());
    await flush();
    expect(randomPicks(server)).toBe(2);
  });

  it("With Autoplay, a photo moves on after the photo duration", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const server = serverPicking(PHOTO_ITEM, VIDEO_ITEM);
    await mount(server);
    await click(button("Autoplay"));
    await click(emptyState());

    await vi.advanceTimersByTimeAsync(9_999);
    expect(randomPicks(server)).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(randomPicks(server)).toBe(2);
    expect(video().src).toBe(VIDEO_URL);
    expect(photo().style.display).toBe("none");
  });

  it("Repeat one repeats a photo after Advance after, keeping its image shown without loading it or counting a play again, and turning it off stops the timer", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const server = serverPicking(PHOTO_ITEM);
    await mountAndPlay(server);
    fireEvent.load(photo());
    await flush();
    // Its play counts once it has shown for Advance after, as the first repeat starts, and no repeat counts another.
    expect(playRecords(server)).toBe(0);

    // The image is never cleared or set again, so it doesn't flicker.
    const sources: string[] = [];
    const image = photo();
    const setSource = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "src")!.set!;
    Object.defineProperty(image, "src", {
      configurable: true,
      get: () => image.getAttribute("src") ?? "",
      set(value: string) {
        sources.push(value);
        setSource.call(image, value);
      }
    });
    await repeatTo("Repeat one");
    for (let loop = 0; loop < 3; loop++) {
      await vi.advanceTimersByTimeAsync(10_000);
      expect([image.getAttribute("src"), image.style.display]).toEqual([PHOTO_URL, "block"]);
    }
    expect(sources).toEqual([]);
    expect(playRecords(server)).toBe(1);
    expect(randomPicks(server)).toBe(1);
    expect(indicatorState()).toBeNull();

    await repeatTo("Repeat off");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(playRecords(server)).toBe(1);
    expect(randomPicks(server)).toBe(1);
    delete (image as { src?: string }).src;
  });

  it("turning Autoplay off stops a photo's timer", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const server = serverPicking(PHOTO_ITEM, VIDEO_ITEM);
    await mount(server);
    await click(button("Autoplay"));
    await click(emptyState());

    await vi.advanceTimersByTimeAsync(5_000);
    await click(button("Autoplay"));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(randomPicks(server)).toBe(1);
  });

  it("in Timer mode, advances a playing video after Advance after, and a pause holds the timer", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    keepSetting("playback.autoplayMode", "timer");
    keepSetting("playback.advanceAfter", 4);
    const server = serverPicking(VIDEO_ITEM, SECOND_VIDEO);
    await mount(server);
    await click(button("Autoplay"));
    await click(emptyState());
    Object.defineProperty(video(), "duration", { configurable: true, value: 65 });
    fireEvent.loadedMetadata(video());
    fireEvent.playing(video());
    await flush();

    await vi.advanceTimersByTimeAsync(2_000);
    await click(button("Play/Pause"));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(randomPicks(server)).toBe(1);
    await click(button("Play/Pause"));
    await vi.advanceTimersByTimeAsync(2_000);
    expect(randomPicks(server)).toBe(2);
    expect(video().src).toBe(SECOND_VIDEO_URL);
  });

  it("in Timer mode, with Repeat one holding autoplay, repeats a stretch that starts where a seek lands, and shows the stretch", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    keepSetting("playback.autoplayMode", "timer");
    keepSetting("playback.advanceAfter", 10);
    const server = serverPicking(VIDEO_ITEM);
    await mount(server);
    await click(button("Autoplay"));
    await repeatTo("Repeat one");
    await click(emptyState());
    Object.defineProperty(video(), "duration", { configurable: true, value: 120 });
    fireEvent.loadedMetadata(video());
    fireEvent.playing(video());
    await flush();
    const stretch = document.getElementById("seek-loop") as HTMLElement;
    expect([stretch.hidden, stretch.style.getPropertyValue("--loop-from")]).toEqual([false, "0"]);

    fireEvent.input(seekSlider(), { target: { value: "60" } });
    await flush();
    expect([stretch.style.getPropertyValue("--loop-from"), stretch.style.getPropertyValue("--loop-to")]).toEqual(["0.5", String(70 / 120)]);
    video().currentTime = 70.2;
    fireEvent.timeUpdate(video());
    await flush();
    expect(video().currentTime).toBe(60);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(randomPicks(server)).toBe(1);
    // A stretch that ends before the video's end window never plays into it, so its repeats count no play.
    expect(playRecords(server)).toBe(0);

    await repeatTo("Repeat off");
    expect(stretch.hidden).toBe(true);
  });

  it("in Timer mode, starts a stretch that ends at the video's end over without relaying a line, and relays the user's own play after it", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    keepSetting("playback.autoplayMode", "timer");
    keepSetting("playback.advanceAfter", 10);
    const server = serverPicking(VIDEO_ITEM);
    await mount(server);
    await click(button("Autoplay"));
    await repeatTo("Repeat one");
    await click(emptyState());
    Object.defineProperty(video(), "duration", { configurable: true, value: 120 });
    fireEvent.loadedMetadata(video());
    fireEvent.playing(video());
    fireEvent.input(seekSlider(), { target: { value: "115" } });
    await flush();
    expect(video().loop).toBe(false);
    // The stretch is in the video's end window, so its play counts as it plays there, before the repeats.
    fireEvent.timeUpdate(video());
    await flush();
    expect(playRecords(server)).toBe(1);
    const lines = server.logLines().length;

    // The video reaches its end: the browser pauses it and fires ended, and the stretch plays again, firing play and
    // playing.
    for (let repeat = 0; repeat < 3; repeat++) {
      video().currentTime = 120;
      video().pause();
      fireEvent.ended(video());
      await flush();
      expect([video().currentTime, video().paused]).toEqual([115, false]);
    }
    expect(server.logLines().slice(lines)).toEqual([]);

    await click(button("Play/Pause"));
    await click(button("Play/Pause"));
    expect(server.logLines().slice(lines).filter((line) => line.startsWith("playback=video-onplaying "))).toHaveLength(1);
    expect(playRecords(server)).toBe(1);
  });

  it("ignores the hidden video's events while a photo shows", async () => {
    const server = serverPicking(VIDEO_ITEM, PHOTO_ITEM);
    await mountAndPlay(server);
    await click(button("Autoplay"));
    await click(button("Next"));
    expect(photo().style.display).toBe("block");
    fireEvent.load(photo());
    await flush();

    fireEvent.ended(video());
    fireEvent.error(video());
    fireEvent.playing(video());
    await flush();
    expect(randomPicks(server)).toBe(2);
    expect(openNotices()).toEqual([]);
    expect(server.logLines().filter((line) => line.startsWith("playback=video-"))).toEqual([
      "playback=video-onplaying attempt=1 hasCurrent=true"
    ]);
  });
});

describe("mute", () => {
  it("is enabled at start and on a photo, shows whether sound is muted, and mutes this and later videos, a press on a photo applying to the next", async () => {
    const server = serverPicking(VIDEO_ITEM, SECOND_VIDEO, PHOTO_ITEM);
    await mount(server);
    expect(button("Mute").disabled).toBe(false);
    expect(iconOf("Mute")).toBe("volume_up");

    await click(emptyState());
    expect(video().muted).toBe(false);
    await click(button("Mute"));
    expect(video().muted).toBe(true);
    expect(iconOf("Mute")).toBe("volume_off");
    expect(isLit("Mute")).toBe(true);

    await click(button("Next"));
    expect(video().src).toBe(SECOND_VIDEO_URL);
    expect(video().muted).toBe(true);
    expect(iconOf("Mute")).toBe("volume_off");

    await click(button("Next"));
    expect(photo().style.display).toBe("block");
    expect(button("Mute").disabled).toBe(false);
    expect(iconOf("Mute")).toBe("volume_off");
    expect(isLit("Mute")).toBe(true);
    await click(button("Mute"));
    expect(iconOf("Mute")).toBe("volume_up");
    expect(isLit("Mute")).toBe(false);

    await click(button("Previous"));
    expect(video().src).toBe(SECOND_VIDEO_URL);
    expect(video().muted).toBe(false);
    expect(iconOf("Mute")).toBe("volume_up");
    await click(button("Mute"));
    expect(video().muted).toBe(true);
    expect(iconOf("Mute")).toBe("volume_off");
  });

  it("pressed before anything plays, shows sound muted and mutes the first video", async () => {
    const server = serverPicking(VIDEO_ITEM);
    await mount(server);

    await click(button("Mute"));
    expect(button("Mute").disabled).toBe(false);
    expect(iconOf("Mute")).toBe("volume_off");
    expect(isLit("Mute")).toBe(true);

    await click(emptyState());
    expect(video().muted).toBe(true);
    expect(iconOf("Mute")).toBe("volume_off");
    expect(isLit("Mute")).toBe(true);
  });
});

describe("volume and Enhanced audio", () => {
  /** The levels the gain glided to, in order. */
  function glides(gain: FakeGain): number[] {
    return gain.calls.filter((call) => call[0] === "glide").map((call) => call[1]);
  }

  /** The gain is never set straight to a level while it plays: each change glides, with a short time constant. */
  function onlyGlides(gain: FakeGain): boolean {
    return gain.directSets === 0 && gain.calls.every((call) => call[0] === "set" ? call[1] === 0 : call[2] > 0 && call[2] <= 0.03);
  }

  /** Opens the panel's Settings tab and turns Enhanced audio off, or on. */
  async function clickEnhancedAudio(): Promise<void> {
    if (panel().hidden) {
      await click(button("Open panel"));
    }
    const tabRow = panel().querySelector(".panel-tablist") as HTMLElement;
    await click(within(tabRow).getByRole("tab", { name: /^Settings(, unsaved changes)?$/ }));
    await click(within(panel()).getByRole("checkbox", { name: "Enhanced audio", hidden: true }));
  }

  it("has a volume slider from 0 to 100% at full volume until it moves, which sets the volume and sends no notification", async () => {
    const server = serverPicking(VIDEO_ITEM);
    await mountAndPlay(server);
    await waitFor(() => expect(server.logLines()).toContain(statusLogLine("Playing", VIDEO_ITEM, 1)));
    const linesBefore = server.logLines().length;

    expect([volumeSlider().min, volumeSlider().max, volumeSlider().step, volumeSlider().value]).toEqual(["0", "100", "1", "100"]);
    // It has no tooltip, which would cover its label.
    expect(volumeSlider().hasAttribute("title")).toBe(false);
    expect(volumeWrap().hidden).toBe(false);
    // Before the gain stage starts, the sound plays directly, at the element's own volume.
    expect(volumeWrap().style.getPropertyValue("--fill")).toBe("1");
    moveVolume(40);
    await flush();
    expect(volumeSlider().value).toBe("40");
    expect(volumeWrap().style.getPropertyValue("--fill")).toBe("0.4");
    expect(video().volume).toBeCloseTo(0.4);
    expect(document.querySelectorAll("#toasts .toast")).toHaveLength(0);
    expect(server.logLines().slice(linesBefore)).toEqual([]);

    // Mute moves the slider, and its track's orange, to 0.
    await click(button("Mute"));
    expect(volumeWrap().style.getPropertyValue("--fill")).toBe("0");
  });

  it("starts the gain stage on a tap's pointerup, not its pointerdown, and a key starts it too", async () => {
    const server = serverPicking(VIDEO_ITEM);
    const page = await mount(server);
    fireEvent.pointerDown(document.body, { pointerId: 1, button: 0, pointerType: "touch" });
    await flush();
    expect(page.webAudio.contexts).toHaveLength(0);

    await tapPage();
    expect(page.webAudio.contexts).toHaveLength(1);
    expect(page.webAudio.contexts[0]!.state).toBe("running");
    expect(page.webAudio.contexts[0]!.routed).toEqual([video()]);
    await waitFor(() => expect(server.logLines()).toContain("audio=gain-stage-started"));

    const keyed = mountPage({ server: serverPicking(VIDEO_ITEM) });
    await flush();
    fireEvent.keyDown(document.body, { key: "Tab" });
    await flush();
    expect(keyed.webAudio.contexts).toHaveLength(1);
  });

  it("through the gain stage, plays at the volume and with Mute by gliding the gain, the element at full volume and unmuted", async () => {
    const server = serverPicking(VIDEO_ITEM);
    const page = await mount(server);
    await tapPage();
    await click(emptyState());
    const gain = page.webAudio.gain!;
    // Play starts from silence and fades in.
    expect(gain.calls.slice(0, 2)).toEqual([["set", 0], ["set", 0]]);
    expect(glides(gain)).toEqual([1]);
    expect([video().volume, video().muted]).toEqual([1, false]);

    moveVolume(50);
    await flush();
    expect(gain.level).toBe(0.5);
    await click(button("Mute"));
    expect(gain.level).toBe(0);
    expect([video().volume, video().muted]).toEqual([1, false]);
    await click(button("Mute"));
    expect(glides(gain)).toEqual([1, 0.5, 0, 0.5]);
    expect(onlyGlides(gain)).toBe(true);
  });

  it("fades the sound out on pause and pauses the video once it is silent, and fades it back in on play", async () => {
    useFakeClock();
    const server = serverPicking(VIDEO_ITEM);
    const page = await mount(server);
    await tapPage();
    await click(emptyState());
    const gain = page.webAudio.gain!;

    await click(button("Play/Pause"));
    // The button shows Play at once, while the sound fades out.
    expect(iconOf("Play/Pause")).toBe("play_arrow");
    expect(video().paused).toBe(false);
    expect(gain.level).toBe(0);
    await vi.advanceTimersByTimeAsync(60);
    expect(video().paused).toBe(true);

    await click(button("Play/Pause"));
    expect(video().paused).toBe(false);
    expect(gain.calls.slice(-2)).toEqual([["set", 0], ["glide", 1, 0.015]]);

    // Play while the pause still fades out plays on, the sound gliding back.
    await click(button("Play/Pause"));
    await vi.advanceTimersByTimeAsync(30);
    await click(button("Play/Pause"));
    await vi.advanceTimersByTimeAsync(100);
    expect(video().paused).toBe(false);
    expect(iconOf("Play/Pause")).toBe("pause");
    expect(gain.level).toBe(1);
    expect(onlyGlides(gain)).toBe(true);
  });

  it("on a photo keeps the slider enabled, and the next video plays at the level set there", async () => {
    const server = serverPicking(PHOTO_ITEM, VIDEO_ITEM);
    const page = await mount(server);
    await tapPage();
    await click(emptyState());
    expect(photo().style.display).toBe("block");
    expect(volumeSlider().disabled).toBe(false);
    moveVolume(30);
    await flush();

    await click(button("Next"));
    expect(video().style.display).toBe("block");
    expect(page.webAudio.gain!.level).toBeCloseTo(0.3);
    expect(volumeSlider().value).toBe("30");
  });

  it("on iOS shows the slider from the start, and a volume set before the gain stage starts applies once it does", async () => {
    stubReadOnlyVolume();
    const server = serverPicking(VIDEO_ITEM);
    const page = await mount(server);
    expect(volumeWrap().hidden).toBe(false);
    moveVolume(60);
    await flush();
    expect(page.webAudio.contexts).toHaveLength(0);

    // A drag's pointerup starts it, as any tap's does.
    await tapPage();
    await click(emptyState());
    expect(volumeWrap().hidden).toBe(false);
    expect(page.webAudio.gain!.level).toBeCloseTo(0.6);
  });

  it("on iOS hides the slider while Enhanced audio is off, and keeps Mute", async () => {
    stubReadOnlyVolume();
    keepSetting("audio.enhanced", false);
    const server = serverPicking(VIDEO_ITEM);
    const page = await mount(server);
    expect(volumeWrap().hidden).toBe(true);
    expect(button("Mute").disabled).toBe(false);

    // Directly, Mute is the element's own.
    await tapPage();
    await click(emptyState());
    expect(page.webAudio.contexts).toHaveLength(0);
    await click(button("Mute"));
    expect(video().muted).toBe(true);
  });

  it("turned off, hands a playing video to a new element at its position, whose sound plays directly", async () => {
    const server = serverPicking(VIDEO_ITEM);
    const page = await mount(server);
    await tapPage();
    await click(emptyState());
    const routed = video();
    routed.currentTime = 12;
    moveVolume(70);
    await flush();

    await clickEnhancedAudio();
    const fresh = video();
    expect(fresh).not.toBe(routed);
    expect(routed.hasAttribute("src")).toBe(false);
    expect(routed.paused).toBe(true);
    expect([fresh.src, fresh.style.display, fresh.paused]).toEqual([VIDEO_URL, "block", false]);
    Object.defineProperty(fresh, "duration", { configurable: true, value: 65 });
    fireEvent.loadedMetadata(fresh);
    await flush();
    expect(fresh.currentTime).toBe(12);
    // Its sound plays directly, at the volume, and the gain stage is gone.
    expect([fresh.volume, fresh.muted]).toEqual([0.7, false]);
    expect(page.webAudio.contexts.map((context) => context.state)).toEqual(["closed"]);
    expect([keptSetting("audio.enhanced"), openNotices()]).toEqual([undefined, []]);

    // Turned back on, the new element plays through a new gain stage.
    await clickEnhancedAudio();
    expect(page.webAudio.contexts).toHaveLength(2);
    expect(page.webAudio.contexts[1]!.routed).toEqual([fresh]);
    expect(video()).toBe(fresh);
  });

  it("turned off, keeps a paused video paused on the new element", async () => {
    useFakeClock();
    const server = serverPicking(VIDEO_ITEM);
    await mount(server);
    await tapPage();
    await click(emptyState());
    await click(button("Play/Pause"));
    await vi.advanceTimersByTimeAsync(60);
    video().currentTime = 8;

    await clickEnhancedAudio();
    expect(video().paused).toBe(true);
    expect(video().src).toBe(VIDEO_URL);
    expect(iconOf("Play/Pause")).toBe("play_arrow");
    Object.defineProperty(video(), "duration", { configurable: true, value: 65 });
    fireEvent.loadedMetadata(video());
    await flush();
    expect(video().currentTime).toBe(8);
  });

  it("says so when the gain stage can't start, once, and its Turn off Enhanced audio turns it off for this device", async () => {
    const webAudio = new FakeWebAudio();
    webAudio.unavailable = true;
    const server = serverPicking(VIDEO_ITEM);
    mountPage({ server, webAudio });
    await flush();

    // Its notice offers an action beside OK.
    const dialogMessages = () => [...document.querySelectorAll("dialog.app-dialog .dialog-message")].map((message) => message.textContent);
    await tapPage();
    expect(dialogMessages()).toEqual([
      "Audio processing couldn't start on this device. Turn off Enhanced audio to play sound directly."
    ]);
    const notice = document.querySelector("dialog.app-dialog") as HTMLElement;
    expect([...notice.querySelectorAll("button")].map((each) => each.textContent)).toEqual(["OK", "Turn off Enhanced audio"]);
    expect(document.activeElement?.textContent).toBe("OK");
    await waitFor(() => expect(server.logLines()).toContain("audio=gain-stage-failed error=Error"));

    await click(within(notice).getByRole("button", { name: "Turn off Enhanced audio" }));
    expect(dialogMessages()).toEqual([]);
    expect(keptSetting("audio.enhanced")).toBe(false);
    await tapPage();
    expect(dialogMessages()).toEqual([]);
    await click(emptyState());
    expect(video().paused).toBe(false);
  });
});

/** Turns the wheel over the player. False when the page wasn't allowed to scroll. */
function wheel(deltaY: number, deltaMode = 0): boolean {
  return fireEvent.wheel(mediaArea(), { deltaY, deltaMode });
}

/**
 * Two fingers land on the player 40 px apart, one after the other, move by each of `ups` (up is positive), and lift.
 * Returns whether each move was claimed from the browser.
 */
function dragTwoFingers(...ups: number[]): boolean[] {
  const fingers = (y: number) => [{ clientX: 120, clientY: y }, { clientX: 120, clientY: y + 40 }];
  let y = 300;
  fireEvent.touchStart(mediaArea(), { touches: fingers(y).slice(0, 1) });
  fireEvent.touchStart(mediaArea(), { touches: fingers(y) });
  const claimed = ups.map((up) => {
    y -= up;
    return !fireEvent.touchMove(mediaArea(), { touches: fingers(y) });
  });
  fireEvent.touchEnd(mediaArea(), { touches: fingers(y).slice(0, 1), changedTouches: fingers(y).slice(1) });
  fireEvent.touchEnd(mediaArea(), { touches: [], changedTouches: fingers(y).slice(0, 1) });
  return claimed;
}

/** Presses the volume slider, drags it through `values`, and lets it go. */
function slideVolume(...values: number[]): void {
  fireEvent.pointerDown(volumeSlider(), { pointerId: 1, button: 0 });
  values.forEach(moveVolume);
  fireEvent.pointerUp(document.body, { pointerId: 1, button: 0 });
}

/** Whether Mute is on, and the volume the slider shows. */
function sound(): string {
  return `${isLit("Mute") ? "muted" : "unmuted"} ${volumeSlider().value}`;
}

/** Turns Mute off, and returns the volume the slider then shows. */
async function unmute(): Promise<string> {
  if (isLit("Mute")) await click(button("Mute"));
  return volumeSlider().value;
}

function volumeIndicator(): HTMLElement {
  return document.getElementById("volume-indicator") as HTMLElement;
}

/** The volume indicator's icon and text while it shows, or null. */
function indicatorShows(): string | null {
  const box = volumeIndicator();
  return box.classList.contains("is-shown") ? `${box.querySelector(".material-symbol-icon")!.textContent} ${box.querySelector("#volume-indicator-text")!.textContent}` : null;
}

describe("volume gestures", () => {
  it("the scroll wheel over the player changes the volume a step per notch, adding up a trackpad's small deltas, never scrolls the page, and shows the controls, with no notification", async () => {
    hideControlsOnClick();
    const server = serverPicking(VIDEO_ITEM);
    await mountAndPlay(server);
    await waitFor(() => expect(server.logLines()).toContain(statusLogLine("Playing", VIDEO_ITEM, 1)));
    const linesBefore = server.logLines().length;
    moveVolume(50);
    await click(video());
    expect(controlsShown()).toBe(false);

    expect(wheel(-100)).toBe(false);
    await flush();
    expect(volumeSlider().value).toBe("55");
    expect(controlsShown()).toBe(true);
    wheel(3, 1);
    wheel(-30);
    wheel(-30);
    wheel(-30);
    await flush();
    expect(volumeSlider().value).toBe("50");
    wheel(-30);
    await flush();
    expect(volumeSlider().value).toBe("55");
    expect(document.querySelectorAll("#toasts .toast")).toHaveLength(0);
    expect(server.logLines().slice(linesBefore)).toEqual([]);
  });

  it("two fingers dragged up or down on the player change the volume a step per 30 px, claimed from the browser, and show the controls, with no notification, and a pinch never zooms", async () => {
    hideControlsOnClick();
    useStylesheet();
    const server = serverPicking(VIDEO_ITEM);
    await mountAndPlay(server);
    await waitFor(() => expect(server.logLines()).toContain(statusLogLine("Playing", VIDEO_ITEM, 1)));
    const linesBefore = server.logLines().length;
    moveVolume(50);
    await click(video());

    expect(dragTwoFingers(20, 20, -60, -30)).toEqual([true, true, true, true]);
    await flush();
    expect(volumeSlider().value).toBe("45");
    expect(controlsShown()).toBe(true);
    expect(currentStyle(mediaArea()).touchAction).toBe("none");
    expect(fireEvent(mediaArea(), new Event("gesturestart", { bubbles: true, cancelable: true }))).toBe(false);
    expect(document.querySelectorAll("#toasts .toast")).toHaveLength(0);
    expect(server.logLines().slice(linesBefore)).toEqual([]);
  });

  it("a cancelled touch ends a two-finger drag, so the next drag is a change of its own, counted from where it starts, and the next swipe still counts", async () => {
    await mountAndPlay(serverPicking(VIDEO_ITEM, SECOND_VIDEO));
    moveVolume(50);
    const cancelledDrag = () => {
      const fingers = (y: number) => [{ clientX: 120, clientY: y }, { clientX: 120, clientY: y + 40 }];
      fireEvent.touchStart(mediaArea(), { touches: fingers(600).slice(0, 1) });
      fireEvent.touchStart(mediaArea(), { touches: fingers(600) });
      fireEvent.touchMove(mediaArea(), { touches: fingers(570) });
      fireEvent.touchCancel(mediaArea(), { touches: [], changedTouches: fingers(570) });
    };
    cancelledDrag();
    await flush();
    expect(volumeSlider().value).toBe("55");

    // Starting 300 px higher, the next drag counts only its own eleven steps down, and reaching 0 mutes as its change.
    dragTwoFingers(...Array.from({ length: 11 }, () => -30));
    await flush();
    expect(sound()).toBe("muted 0");
    expect(await unmute()).toBe("55");

    cancelledDrag();
    await swipe(video(), { x: 300, y: 100 }, { x: 200, y: 110 });
    expect(video().src).toBe(SECOND_VIDEO_URL);
  });

  it("on a photo the wheel and a two-finger drag set the volume, with the indicator, never scrolling the page, and the next video plays at it", async () => {
    const server = serverPicking(PHOTO_ITEM, VIDEO_ITEM);
    const page = await mount(server);
    await tapPage();
    await click(emptyState());
    expect(photo().style.display).toBe("block");
    moveVolume(50);

    expect(wheel(-100)).toBe(false);
    await flush();
    expect(indicatorShows()).toBe("volume_up 55%");
    expect(dragTwoFingers(30)).toEqual([true]);
    await flush();
    expect(volumeSlider().value).toBe("60");
    expect(indicatorShows()).toBe("volume_up 60%");

    await click(button("Next"));
    expect(video().style.display).toBe("block");
    expect(page.webAudio.gain!.level).toBeCloseTo(0.6);
  });

  it("the volume indicator shows outside the controls, for the wheel and a two-finger drag, while the controls are hidden too, not for the slider, and fades out 800 ms after the last change", async () => {
    hideControlsOnClick();
    useFakeClock();
    useStylesheet();
    const server = serverPicking(VIDEO_ITEM);
    await mountAndPlay(server);
    moveVolume(50);
    await flush();
    expect(indicatorShows()).toBe(null);
    expect(currentStyle(volumeIndicator()).opacity).toBe("0");

    wheel(-100);
    await flush();
    expect(indicatorShows()).toBe("volume_up 55%");
    const box = volumeIndicator();
    expect(document.getElementById("overlay-controls")!.contains(box)).toBe(false);
    await click(video());
    expect(controlsShown()).toBe(false);
    expect(currentStyle(box).opacity).toBe("1");

    await vi.advanceTimersByTimeAsync(700);
    dragTwoFingers(30);
    await flush();
    expect(indicatorShows()).toBe("volume_up 60%");
    await vi.advanceTimersByTimeAsync(700);
    expect(indicatorShows()).toBe("volume_up 60%");
    await vi.advanceTimersByTimeAsync(100);
    expect(indicatorShows()).toBe(null);
    expect(currentStyle(box).opacity).toBe("0");
  });

  it("the volume indicator doesn't fade with reduced motion", async () => {
    useStylesheet();
    await mount(serverPicking(VIDEO_ITEM));
    const rules = Array.from(document.styleSheets).flatMap((sheet) => Array.from(sheet.cssRules));
    const reduced = rules
      .filter((candidate): candidate is CSSMediaRule => (candidate as CSSMediaRule).media?.mediaText.includes("prefers-reduced-motion"))
      .flatMap((candidate) => Array.from(candidate.cssRules) as CSSStyleRule[]);
    // The rule whose selector list names the selector, as the volume and seek indicators share their look.
    const reducedRule = (selector: string) => reduced.find((candidate) => candidate.selectorText?.split(", ").includes(selector));
    expect([reducedRule(".volume-indicator")?.style.transition, reducedRule(".volume-indicator.is-shown")?.style.transition]).toEqual(["none", "none"]);
  });

  it("on iOS the wheel and a two-finger drag work from the start, setting the volume the gain stage starts at", async () => {
    stubReadOnlyVolume();
    const page = await mount(serverPicking(VIDEO_ITEM));
    wheel(100);
    dragTwoFingers(-30);
    await flush();
    expect(volumeSlider().value).toBe("90");
    expect(page.webAudio.contexts).toHaveLength(0);

    await tapPage();
    await click(emptyState());
    expect(page.webAudio.gain!.level).toBeCloseTo(0.9);
  });

  it("on iOS with Enhanced audio off, where the slider hides, the wheel and a two-finger drag leave the volume alone, and still never scroll or zoom", async () => {
    stubReadOnlyVolume();
    keepSetting("audio.enhanced", false);
    await mount(serverPicking(VIDEO_ITEM));
    expect(volumeWrap().hidden).toBe(true);
    expect(wheel(100)).toBe(false);
    expect(dragTwoFingers(-30)).toEqual([true]);
    await flush();
    expect(volumeSlider().value).toBe("100");
    expect(indicatorShows()).toBe(null);
  });
});

describe("the muted-volume rules", () => {
  it("Mute moves the slider to 0, still enabled, and unmuting brings the volume back; dragging the slider to 0 mutes, and unmuting brings back where the drag started", async () => {
    const page = await mount(serverPicking(VIDEO_ITEM));
    await tapPage();
    await click(emptyState());
    const gain = page.webAudio.gain!;
    moveVolume(60);
    await flush();
    await click(button("Mute"));
    expect(sound()).toBe("muted 0");
    expect(volumeSlider().disabled).toBe(false);
    expect(await unmute()).toBe("60");

    moveVolume(40);
    slideVolume(25, 10, 0);
    await flush();
    expect(sound()).toBe("muted 0");
    expect(iconOf("Mute")).toBe("volume_off");
    expect(gain.level).toBe(0);
    expect(await unmute()).toBe("40");
    expect(gain.level).toBeCloseTo(0.4);
  });

  it("raising the volume while muted, by the slider, the wheel, or a two-finger drag, unmutes and starts from 0, and lowering it while muted changes nothing", async () => {
    await mountAndPlay(serverPicking(VIDEO_ITEM));
    const raisedWhileMuted = async (raise: () => unknown) => {
      moveVolume(60);
      await click(button("Mute"));
      raise();
      await flush();
      const raised = sound();
      await click(button("Mute"));
      return `${raised}, then ${await unmute()}`;
    };
    expect([
      await raisedWhileMuted(() => slideVolume(30)),
      await raisedWhileMuted(() => wheel(-100)),
      await raisedWhileMuted(() => dragTwoFingers(30))
    ]).toEqual(["unmuted 30, then 30", "unmuted 5, then 5", "unmuted 5, then 5"]);

    moveVolume(60);
    await click(button("Mute"));
    wheel(100);
    dragTwoFingers(-30);
    await flush();
    expect(sound()).toBe("muted 0");
    expect(indicatorShows()).toBe("volume_off Muted");
    expect(await unmute()).toBe("60");
  });

  it("a two-finger drag down to 0 mutes, and unmuting brings back where it started; a wheel notch down to 0 mutes, and unmuting brings back the volume before that notch, a slider drag before it having ended where it was let go", async () => {
    await mountAndPlay(serverPicking(VIDEO_ITEM));
    moveVolume(15);
    dragTwoFingers(-30, -30, -30);
    await flush();
    expect(sound()).toBe("muted 0");
    expect(await unmute()).toBe("15");

    slideVolume(8);
    wheel(100);
    wheel(100);
    await flush();
    expect(sound()).toBe("muted 0");
    expect(await unmute()).toBe("3");
  });
});

describe("seek", () => {
  it("shows the time, moves the slider as the video plays, and seeks from the slider", async () => {
    const server = serverPicking(VIDEO_ITEM);
    await mount(server);
    expect(seekSlider().getAttribute("step")).toBe("any");
    fireEvent.input(seekSlider(), { target: { value: "50" } });
    expect(video().currentTime).toBe(0);
    expect(timeDisplay()).toBe("0:00 / 0:00");

    await click(emptyState());
    expect(timeDisplay()).toBe("0:00 / 0:00");
    Object.defineProperty(video(), "duration", { configurable: true, value: 125 });
    fireEvent.loadedMetadata(video());
    await flush();
    expect(seekSlider().max).toBe("125");
    expect(timeDisplay()).toBe("0:00 / 2:05");

    video().currentTime = 61.7;
    fireEvent.timeUpdate(video());
    await flush();
    expect(timeDisplay()).toBe("1:01 / 2:05");
    expect(seekSlider().value).toBe("61.7");

    fireEvent.input(seekSlider(), { target: { value: "90" } });
    expect(video().currentTime).toBe(90);
  });
});

/** Fakes the timers, the clock the photo timer reads, and the animation frames that move the bar. */
function useFakeClock(): void {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "performance", "requestAnimationFrame", "cancelAnimationFrame"] });
}

/** A phone's width, where the panel opens as the full-screen overlay. */
const PHONE_VIEWPORT = { width: 600, height: 800 };
const DESKTOP_VIEWPORT = { width: 1024, height: 768 };

async function resize(viewport: { width: number; height: number }): Promise<void> {
  setViewport(viewport);
  await flush();
}

describe("smooth scrub bar", () => {
  it("moves every animation frame while a video plays, between its time updates, and stops on pause", async () => {
    useFakeClock();
    const server = serverPicking(VIDEO_ITEM);
    await mountAndPlay(server);
    Object.defineProperty(video(), "duration", { configurable: true, value: 125 });
    fireEvent.loadedMetadata(video());
    await flush();

    video().currentTime = 10.4;
    await vi.advanceTimersByTimeAsync(16);
    expect([seekSlider().value, timeDisplay()]).toEqual(["10.4", "0:10 / 2:05"]);
    video().currentTime = 10.9;
    await vi.advanceTimersByTimeAsync(16);
    expect([seekSlider().value, timeDisplay()]).toEqual(["10.9", "0:10 / 2:05"]);

    await click(button("Play/Pause"));
    video().currentTime = 50;
    await vi.advanceTimersByTimeAsync(1_000);
    expect(seekSlider().value).toBe("10.9");
    await click(button("Play/Pause"));
    await vi.advanceTimersByTimeAsync(16);
    expect(seekSlider().value).toBe("50");
  });

  it("moves every animation frame while a photo's timer runs, and stops while it is held", async () => {
    useFakeClock();
    const server = serverPicking(PHOTO_ITEM);
    await mount(server);
    await click(button("Autoplay"));
    await click(emptyState());

    const readings: number[] = [];
    for (let frame = 0; frame < 5; frame++) {
      await vi.advanceTimersByTimeAsync(16);
      readings.push(Number(photoTimerBar().value));
    }
    expect(readings.every((value, index) => index === 0 || value > readings[index - 1]!)).toBe(true);
    expect(readings[4]).toBeLessThan(0.1);

    await click(button("Play/Pause"));
    const held = photoTimerBar().value;
    await vi.advanceTimersByTimeAsync(1_000);
    expect(photoTimerBar().value).toBe(held);
  });
});

describe("Auto-Pause", () => {
  it("keeps playback going on every tab beside the player", async () => {
    const server = serverPicking(VIDEO_ITEM);
    await mountAndPlay(server);

    for (const tab of ["Library", "Filter", "Tags"] as const) {
      await openPanel(tab);
      await waitFor(() => expect(isShowing(tab)).toBe(true));
      expect([tab, video().paused]).toEqual([tab, false]);
    }
    await closePanel();
    expect(video().paused).toBe(false);
    expect(video().src).toBe(VIDEO_URL);
  });

  it("pauses as the full-screen overlay on a phone, on every tab, and resumes on close", async () => {
    setViewport(PHONE_VIEWPORT);
    const server = serverPicking(VIDEO_ITEM);
    await mountAndPlay(server);

    for (const tab of ["Library", "Filter", "Tags"] as const) {
      await openPanel(tab);
      await waitFor(() => expect(isShowing(tab)).toBe(true));
      expect([tab, video().paused]).toEqual([tab, true]);
      expect(iconOf("Play/Pause")).toBe("play_arrow");
      await closePanel();
      expect([tab, video().paused]).toEqual([tab, false]);
    }
    await waitFor(() =>
      expect(server.logLines()).toEqual(
        expect.arrayContaining([
          "playback=auto-pause attempt=1 hasCurrent=true mediaType=video",
          "playback=auto-resume attempt=1 hasCurrent=true mediaType=video"
        ])
      )
    );
  });

  it("pauses an open panel as it comes to cover the player, and resumes as it moves beside it", async () => {
    const server = serverPicking(VIDEO_ITEM);
    await mountAndPlay(server);
    await openPanel("Tags");

    await resize(PHONE_VIEWPORT);
    expect(isShowing("Tags")).toBe(true);
    expect(video().paused).toBe(true);
    await resize(DESKTOP_VIEWPORT);
    expect(video().paused).toBe(false);
  });

  it("pauses for Auto Tag beside the player, and resumes as it closes", async () => {
    const server = serverPicking(VIDEO_ITEM);
    await mountAndPlay(server);
    await openPanel("Tags");
    expect(video().paused).toBe(false);

    await click(button("Auto Tag"));
    expect(document.getElementById("autotag")).not.toBeNull();
    expect(video().paused).toBe(true);
    await click(document.getElementById("autotag-close") as HTMLElement);
    expect(document.getElementById("autotag")).toBeNull();
    expect(video().paused).toBe(false);
  });

  it("leaves a video the user paused paused, and playback as the user left it while the overlay was open", async () => {
    setViewport(PHONE_VIEWPORT);
    const server = serverPicking(VIDEO_ITEM);
    await mountAndPlay(server);

    await click(button("Play/Pause"));
    await openPanel("Library");
    await closePanel();
    expect(video().paused).toBe(true);

    await click(button("Play/Pause"));
    await openPanel("Library");
    await click(button("Play/Pause"));
    expect(video().paused).toBe(false);
    await closePanel();
    expect(video().paused).toBe(false);

    await openPanel("Library");
    await click(button("Play/Pause"));
    await click(button("Play/Pause"));
    await closePanel();
    expect(video().paused).toBe(true);
  });

  it("holds a photo's timer and its play's count as the overlay opens, and resumes them with the time they had left, without loading it again", async () => {
    useFakeClock();
    setViewport(PHONE_VIEWPORT);
    const server = serverPicking(PHOTO_ITEM, VIDEO_ITEM);
    await mount(server);
    await click(button("Autoplay"));
    await click(emptyState());
    fireEvent.load(photo());
    await vi.advanceTimersByTimeAsync(6_000);

    await openPanel("Library");
    await vi.advanceTimersByTimeAsync(30_000);
    expect(randomPicks(server)).toBe(1);
    expect(timeDisplay()).toBe("0:06 / 0:10");

    await closePanel();
    expect(iconOf("Play/Pause")).toBe("pause");
    expect(photo().src).toBe(PHOTO_URL);
    // It has shown for 6 of Advance after's 10 seconds, so its play hasn't counted yet.
    expect(playRecords(server)).toBe(0);
    expect(server.logLines().filter((line) => line.startsWith("playback=start"))).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(3_999);
    expect(randomPicks(server)).toBe(1);
    expect(playRecords(server)).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(randomPicks(server)).toBe(2);
    expect(video().src).toBe(VIDEO_URL);
    expect(server.requests("POST", "/api/record-playback").map((call) => call.body.itemId)).toEqual([PHOTO_ITEM.itemId]);
  });
});

describe("scrub bar on a photo", () => {
  it("stays in its place, and with Autoplay on and Repeat one off fills as the photo's timer runs", async () => {
    useFakeClock();
    const server = serverPicking(VIDEO_ITEM, PHOTO_ITEM);
    await mount(server);
    await click(button("Autoplay"));
    await click(emptyState());
    const row = seekRow();
    await click(button("Next"));
    expect(photo().style.display).toBe("block");

    expect(seekRow()).toBe(row);
    expect(row.style.display).toBe("");
    expect(photoTimerBar().disabled).toBe(false);
    expect([photoTimerBar().max, photoTimerBar().value, timeDisplay()]).toEqual(["10", "0", "0:00 / 0:10"]);
    expect(iconOf("Play/Pause")).toBe("pause");

    // The last animation frame before now, at most 16 ms ago, moved the bar.
    await vi.advanceTimersByTimeAsync(5_250);
    expect(Number(photoTimerBar().value)).toBeGreaterThan(5.23);
    expect(Number(photoTimerBar().value)).toBeLessThanOrEqual(5.25);
    expect(timeDisplay()).toBe("0:05 / 0:10");
  });

  it("Play/Pause holds and resumes the photo's timer with the time it had left, and dragging the bar moves it", async () => {
    useFakeClock();
    const server = serverPicking(PHOTO_ITEM, VIDEO_ITEM);
    await mount(server);
    await click(button("Autoplay"));
    await click(emptyState());
    fireEvent.load(photo());
    await vi.advanceTimersByTimeAsync(5_000);

    await click(button("Play/Pause"));
    expect(iconOf("Play/Pause")).toBe("play_arrow");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(timeDisplay()).toBe("0:05 / 0:10");
    expect(randomPicks(server)).toBe(1);
    // The photo still shows while its timer is held, so its play counts once it has shown for Advance after.
    expect(playRecords(server)).toBe(1);

    fireEvent.input(photoTimerBar(), { target: { value: "7" } });
    await flush();
    expect(timeDisplay()).toBe("0:07 / 0:10");
    await click(button("Play/Pause"));
    expect(iconOf("Play/Pause")).toBe("pause");
    await vi.advanceTimersByTimeAsync(2_999);
    expect(randomPicks(server)).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(randomPicks(server)).toBe(2);
    expect(playRecords(server)).toBe(1);
    await playIntoEndWindow();
    expect(playRecords(server)).toBe(2);
  });

  it("with Autoplay off or Repeat one on, disables Play and the bar with the time at 0:00 / 0:00; Repeat one keeps the time, Autoplay starts the full time, and off clears it", async () => {
    useFakeClock();
    const server = serverPicking(PHOTO_ITEM, VIDEO_ITEM);
    await mountAndPlay(server);
    const disabled = () => [button("Play/Pause").disabled, photoTimerBar().disabled, timeDisplay()];

    expect(disabled()).toEqual([true, true, "0:00 / 0:00"]);
    await click(button("Play/Pause"));
    expect(randomPicks(server)).toBe(1);

    await click(button("Autoplay"));
    expect(disabled()).toEqual([false, false, "0:00 / 0:10"]);
    await vi.advanceTimersByTimeAsync(5_100);
    expect(timeDisplay()).toBe("0:05 / 0:10");

    await repeatTo("Repeat one");
    expect(disabled()).toEqual([true, true, "0:00 / 0:00"]);
    expect(photoTimerBar().value).toBe("0");
    await repeatTo("Repeat off");
    expect(disabled()).toEqual([false, false, "0:05 / 0:10"]);

    await click(button("Autoplay"));
    expect(disabled()).toEqual([true, true, "0:00 / 0:00"]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(randomPicks(server)).toBe(1);
  });
});

function ambientLayer(): HTMLElement {
  return document.getElementById("ambient") as HTMLElement;
}

function ambientCanvas(): HTMLCanvasElement {
  return ambientLayer().querySelector("canvas") as HTMLCanvasElement;
}

/** Runs `check` in the dark and then the light theme, leaving the page's theme as it was. */
function inEachTheme(check: (theme: string) => void): void {
  const root = document.documentElement;
  const before = Array.from(root.classList).filter((name) => name.startsWith("theme-"));
  try {
    for (const theme of ["theme-dark", "theme-light"]) {
      root.classList.remove("theme-dark", "theme-light");
      root.classList.add(theme);
      check(theme);
    }
  } finally {
    root.classList.remove("theme-dark", "theme-light");
    root.classList.add(...before);
  }
}

describe("ambient mode", () => {
  /** Fakes the timers ambient mode samples by, and a picture for the video and the photo, which happy-dom never loads. */
  function sampling() {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    return stubCanvas();
  }

  function givePictures(): void {
    stubElementProperty(video(), "readyState", 4);
    stubElementProperty(photo(), "naturalWidth", 640);
  }

  it("glows behind a playing video, copying its picture once a second, and holds while it is paused or the tab is hidden", async () => {
    const canvases = sampling();
    const setHidden = stubTabHidden(false);
    await mount(serverPicking(VIDEO_ITEM));
    expect(ambientLayer().hidden).toBe(true);
    givePictures();
    await click(emptyState());
    expect(ambientLayer().hidden).toBe(false);
    expect(video().paused).toBe(false);

    await vi.advanceTimersByTimeAsync(3_000);
    expect(canvases.copiesOf(video())).toBe(3);

    await click(button("Play/Pause"));
    expect(video().paused).toBe(true);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(canvases.copiesOf(video())).toBe(3);

    await click(button("Play/Pause"));
    setHidden(true);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(canvases.copiesOf(video())).toBe(3);

    setHidden(false);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(canvases.copiesOf(video())).toBe(4);
  });

  it("copies a photo once", async () => {
    const canvases = sampling();
    await mount(serverPicking(PHOTO_ITEM));
    givePictures();
    await click(emptyState());
    await vi.advanceTimersByTimeAsync(5_000);
    expect(canvases.copiesOf(photo())).toBe(1);
    expect(ambientLayer().hidden).toBe(false);
  });

  it("hides its glow once the media fails, until the next item plays", async () => {
    const server = serverPicking(VIDEO_ITEM, SECOND_VIDEO);
    server.on("GET", "/api/media/item-video", () => json({ error: "Media can't be read" }, 503));
    await mountAndPlay(server);
    expect(ambientLayer().hidden).toBe(false);
    // The video had played, so it first gets a fresh session, whose stream fails too, before it plays.
    await failVideoAndItsFreshSession(() => expect(ambientLayer().hidden).toBe(false));
    expect(ambientLayer().hidden).toBe(true);
    await closeNotices();
    await click(button("Next"));
    expect(ambientLayer().hidden).toBe(false);
  });

  it("off, shows no ambient layer and copies nothing", async () => {
    keepSetting("appearance.ambient", false);
    const canvases = sampling();
    await mount(serverPicking(VIDEO_ITEM));
    givePictures();
    await click(emptyState());
    await vi.advanceTimersByTimeAsync(3_000);
    expect(ambientLayer().hidden).toBe(true);
    expect(canvases.copiesOf(video())).toBe(0);
  });

  it("sits behind the video and the photo, which are positioned to draw above it", async () => {
    useStylesheet();
    await mountAndPlay(serverPicking(VIDEO_ITEM));
    expect(mediaArea().firstElementChild).toBe(ambientLayer());
    expect(currentStyle(ambientLayer()).zIndex).toBe("0");
    expect([currentStyle(video()).position, currentStyle(photo()).position]).toEqual(["relative", "relative"]);
    expect([ambientCanvas().width, ambientCanvas().height]).toEqual([32, 18]);
  });

  it("blurs and dims its copy, at the light theme's own strength in the light theme", async () => {
    useStylesheet();
    await mountAndPlay(serverPicking(VIDEO_ITEM));
    const filters: string[] = [];
    inEachTheme(() => filters.push(currentStyle(ambientCanvas()).filter));
    expect(filters).toEqual(["blur(64px) brightness(0.5) saturate(1)", "blur(64px) brightness(0.75) saturate(1)"]);
  });
});

describe("seek row", () => {
  it("keeps the time's digits all one width, so Mute and the volume slider don't shift as it counts", async () => {
    useStylesheet();
    const server = serverPicking(VIDEO_ITEM);
    await mountAndPlay(server);

    expect(currentStyle(document.getElementById("time-display")!).fontVariantNumeric).toBe("tabular-nums");
  });

  it("keeps Mute's 44 px target without making the row taller than its sliders", async () => {
    useStylesheet();
    const server = serverPicking(VIDEO_ITEM);
    await mount(server);
    const mute = currentStyle(button("Mute"));
    const controls = currentStyle(document.getElementById("overlay-controls")!);
    const px = (value: string) => parseFloat(value);

    expect([mute.width, mute.height]).toEqual(["44px", "44px"]);
    // Its box reaches into the gap above the row and the controls' padding below it.
    expect(px(mute.height) + px(mute.marginTop) + px(mute.marginBottom)).toBeLessThanOrEqual(px(currentStyle(seekSlider()).height));
    expect(-px(mute.marginTop)).toBeLessThanOrEqual(px(controls.gap) + 4);
    expect(-px(mute.marginBottom)).toBeLessThanOrEqual(px(controls.paddingBottom));
  });
});

describe("the sliders' labels", () => {
  /** A label above a slider showing `text`, while it shows. */
  function shownLabel(text: string): HTMLElement | null {
    return screen.queryByText(text, { ignore: "[hidden], script, style" });
  }

  /** Places `slider` across the page from `left`, `width` wide, its thumb's center running from 8 px in from each end. */
  function placeSlider(slider: HTMLElement, left: number, width: number): void {
    Object.defineProperty(slider, "getBoundingClientRect", { configurable: true, value: () => new DOMRect(left, 0, width, 24) });
  }

  /** Plays the first pick as a video 125 seconds long, with the scrub bar 216 px wide from the page's left edge. */
  async function playOnPlacedBar(): Promise<void> {
    await mountAndPlay(serverPicking(VIDEO_ITEM));
    Object.defineProperty(video(), "duration", { configurable: true, value: 125 });
    fireEvent.loadedMetadata(video());
    await flush();
    placeSlider(seekSlider(), 0, 216);
  }

  function seekWrap(): HTMLElement {
    return document.getElementById("seek-wrap") as HTMLElement;
  }

  it("show the time under a mouse over the scrub bar, following it, and hide once it leaves", async () => {
    await playOnPlacedBar();

    fireEvent.pointerMove(seekSlider(), { pointerType: "mouse", clientX: 108 });
    expect(shownLabel("1:02")).not.toBeNull();
    fireEvent.pointerMove(seekSlider(), { pointerType: "mouse", clientX: 208 });
    expect(shownLabel("1:02")).toBeNull();
    expect(shownLabel("2:05")).not.toBeNull();

    fireEvent.pointerLeave(seekWrap(), { pointerType: "mouse" });
    expect(shownLabel("2:05")).toBeNull();
  });

  it("follow a pen dragging the scrub bar off it until it's let go", async () => {
    await playOnPlacedBar();

    fireEvent.pointerMove(seekSlider(), { pointerType: "pen", clientX: 8 });
    fireEvent.pointerDown(seekSlider(), { pointerType: "pen", clientX: 8 });
    fireEvent.pointerLeave(seekWrap(), { pointerType: "pen" });
    expect(shownLabel("0:00")).not.toBeNull();
    fireEvent.pointerMove(document, { pointerType: "pen", clientX: 48 });
    expect(shownLabel("0:25")).not.toBeNull();

    fireEvent.pointerUp(document, { pointerType: "pen" });
    expect(shownLabel("0:25")).toBeNull();
  });

  it("show the time under a finger on the scrub bar, following it, and hide once it lifts", async () => {
    await playOnPlacedBar();

    fireEvent.touchStart(seekSlider(), { touches: [{ clientX: 48, clientY: 10 }] });
    expect(shownLabel("0:25")).not.toBeNull();
    fireEvent.touchMove(seekSlider(), { touches: [{ clientX: 108, clientY: 10 }] });
    expect(shownLabel("1:02")).not.toBeNull();

    fireEvent.touchEnd(seekSlider(), { touches: [] });
    expect(shownLabel("1:02")).toBeNull();
  });

  it("hide as a new item starts under a resting mouse, and show the value under it anew for a new length", async () => {
    await mountAndPlay(serverPicking(VIDEO_ITEM, SECOND_VIDEO));
    Object.defineProperty(video(), "duration", { configurable: true, value: 125 });
    fireEvent.loadedMetadata(video());
    await flush();
    placeSlider(seekSlider(), 0, 216);
    fireEvent.pointerMove(seekSlider(), { pointerType: "mouse", clientX: 108 });
    expect(shownLabel("1:02")).not.toBeNull();

    // The same length, now 250 seconds, puts twice the time under the resting mouse.
    Object.defineProperty(video(), "duration", { configurable: true, value: 250 });
    fireEvent.loadedMetadata(video());
    await flush();
    expect(shownLabel("1:02")).toBeNull();
    expect(shownLabel("2:05")).not.toBeNull();

    // A new item hides it, and its length shows nothing under the resting mouse until it moves.
    await click(button("Next"));
    await flush();
    expect(shownLabel("2:05")).toBeNull();
    Object.defineProperty(video(), "duration", { configurable: true, value: 125 });
    fireEvent.loadedMetadata(video());
    await flush();
    expect(shownLabel("1:02")).toBeNull();
  });

  it("hide once the scrub bar under a resting mouse becomes disabled, as a photo's timer stops with Autoplay", async () => {
    await mount(serverPicking(PHOTO_ITEM));
    await click(button("Autoplay"));
    await click(emptyState());
    await flush();
    placeSlider(photoTimerBar(), 0, 216);
    fireEvent.pointerMove(photoTimerBar(), { pointerType: "mouse", clientX: 108 });
    expect(shownLabel("0:05")).not.toBeNull();

    fireEvent.keyDown(document.body, { key: "a" });
    fireEvent.keyUp(document.body, { key: "a" });
    await flush();
    expect(photoTimerBar().disabled).toBe(true);
    expect(shownLabel("0:05")).toBeNull();
  });

  it("show nothing over the scrub bar while it is disabled, as before anything plays", async () => {
    await mount(serverPicking(VIDEO_ITEM));
    expect(seekSlider().disabled).toBe(true);
    placeSlider(seekSlider(), 0, 216);

    fireEvent.pointerMove(seekSlider(), { pointerType: "mouse", clientX: 108 });
    fireEvent.touchStart(seekSlider(), { touches: [{ clientX: 108, clientY: 10 }] });
    expect(shownLabel("0:50")).toBeNull();
  });

  it("show the volume under a mouse over the volume slider or a finger on it, and hide once it leaves or lifts", async () => {
    await mountAndPlay(serverPicking(VIDEO_ITEM));
    placeSlider(volumeSlider(), 500, 84);

    fireEvent.pointerMove(volumeSlider(), { pointerType: "mouse", clientX: 525 });
    expect(shownLabel("25%")).not.toBeNull();
    fireEvent.pointerLeave(volumeWrap(), { pointerType: "mouse" });
    expect(shownLabel("25%")).toBeNull();

    fireEvent.touchStart(volumeSlider(), { touches: [{ clientX: 549, clientY: 10 }] });
    expect(shownLabel("60%")).not.toBeNull();
    fireEvent.touchEnd(volumeSlider(), { touches: [] });
    expect(shownLabel("60%")).toBeNull();
  });
});

describe("the scrub bar's loop markers", () => {
  const MENU_AT_0_25 = ["start Set loop start at 0:25", "keyboard_tab Set loop end at 0:25", "close Turn off loop"];

  /**
   * Plays the first pick as a video 125 seconds long, with the scrub bar 216 px wide from the page's left edge, so the
   * time under the pointer is 0:25 at 48 px, 1:02 at 108 px, and 1:40 at 168 px.
   */
  async function playOnPlacedBar(server: FakeServer = serverPicking(VIDEO_ITEM, SECOND_VIDEO)): Promise<void> {
    await mountAndPlay(server);
    Object.defineProperty(video(), "duration", { configurable: true, value: 125 });
    fireEvent.loadedMetadata(video());
    fireEvent.playing(video());
    await flush();
    Object.defineProperty(seekSlider(), "getBoundingClientRect", { configurable: true, value: () => new DOMRect(0, 0, 216, 24) });
  }

  /** Opens the scrub bar's menu with a right-click at `x`, and the right button's release, and returns it. */
  async function openBarMenu(x: number, target: Element = seekSlider()): Promise<HTMLElement> {
    rightClick(target, x, 10);
    fireEvent.pointerUp(target, { pointerType: "mouse", pointerId: 1, button: 2, clientX: x, clientY: 10 });
    await flush();
    const menu = contextMenuShown();
    if (!menu) {
      throw new Error("No menu opened.");
    }
    return menu;
  }

  /** Sets a marker from the scrub bar's menu at `x`. */
  async function setMarker(which: "start" | "end", x: number): Promise<void> {
    const menu = await openBarMenu(x);
    const item = Array.from(menu.querySelectorAll("button")).find((button) => button.textContent?.includes(`Set loop ${which} at`))!;
    await click(item);
  }

  /** The markers that show, by their titles. */
  function markers(): string[] {
    return screen.queryAllByTitle(/^Loop (start|end)$/).map((marker) => marker.title);
  }

  /** A pointer presses `marker` at `x`, moves to each of `moves`, and lets go there. */
  async function drag(marker: Element, pointerType: "mouse" | "touch", x: number, ...moves: number[]): Promise<void> {
    fireEvent.pointerDown(marker, { pointerType, pointerId: 3, isPrimary: true, button: 0, clientX: x, clientY: 10 });
    for (const move of moves) {
      fireEvent.pointerMove(marker, { pointerType, pointerId: 3, buttons: 1, clientX: move, clientY: 10 });
    }
    await flush();
  }

  async function letGo(marker: Element, pointerType: "mouse" | "touch"): Promise<void> {
    fireEvent.pointerUp(marker, { pointerType, pointerId: 3, button: 0, clientX: 0, clientY: 10 });
    await flush();
  }

  it("a right-click on a video's scrub bar opens its menu at the time under the pointer, with Turn off loop disabled while the loop is off", async () => {
    await playOnPlacedBar();

    expect(rightClick(seekSlider(), 48, 10)).toBe(false);
    await flush();
    const menu = contextMenuShown()!;
    expect(menuIcons(menu)).toEqual(MENU_AT_0_25);
    const turnOff = menuItemIn(menu, "Turn off loop");
    expect([turnOff.disabled, turnOff.title]).toEqual([true, LOOP_OFF_REASON]);
  });

  it("a long press with a finger on a video's scrub bar opens its menu at the time where it began", async () => {
    useFakeClock();
    await playOnPlacedBar();

    fireEvent.pointerDown(seekSlider(), { pointerType: "touch", pointerId: 1, isPrimary: true, button: 0, clientX: 108, clientY: 10 });
    await vi.advanceTimersByTimeAsync(500);
    await flush();
    expect(menuIcons(contextMenuShown()!)).toEqual(["start Set loop start at 1:02", "keyboard_tab Set loop end at 1:02", "close Turn off loop"]);
  });

  it("opens no menu on a photo's scrub bar or with nothing playing", async () => {
    localStorage.setItem("rr_device.player.autoplay", JSON.stringify(true));
    await mount(serverPicking(PHOTO_ITEM));
    rightClick(seekSlider(), 48, 10);
    await flush();
    expect(contextMenuShown()).toBeNull();

    await click(emptyState());
    expect(photo().src).toBe(PHOTO_URL);
    rightClick(photoTimerBar(), 48, 10);
    await flush();
    expect(contextMenuShown()).toBeNull();
  });

  it("set a marker from the menu, turning the loop on with both markers shown and Repeat as it was, and the video repeats between them until Turn off loop turns it off", async () => {
    await playOnPlacedBar();
    await repeatTo("Repeat one");
    expect([markers(), video().loop]).toEqual([[], true]);

    await setMarker("start", 48);
    expect([button("Repeat").title, markers(), video().currentTime, video().loop]).toEqual(["Repeat one", ["Loop start", "Loop end"], 25, false]);
    expect(screen.getByTitle("Loop end").style.getPropertyValue("--at")).toBe("1");
    await setMarker("end", 168);
    expect(screen.getByTitle("Loop end").style.getPropertyValue("--at")).toBe(String(100 / 125));
    video().currentTime = 100.2;
    fireEvent.timeUpdate(video());
    expect(video().currentTime).toBe(25);

    const menu = await openBarMenu(48);
    expect(menuItemIn(menu, "Turn off loop").disabled).toBe(false);
    await click(menuItemIn(menu, "Turn off loop"));
    expect([button("Repeat").title, markers(), video().loop]).toEqual(["Repeat one", [], true]);
  });

  it("start another item, and the same item played again, without the loop", async () => {
    await playOnPlacedBar(serverPicking(VIDEO_ITEM, VIDEO_ITEM, SECOND_VIDEO));
    await setMarker("start", 48);
    expect(markers()).toEqual(["Loop start", "Loop end"]);

    await click(button("Next"));
    expect([video().src, markers()]).toEqual([VIDEO_URL, []]);
    await setMarker("end", 168);
    expect(markers()).toEqual(["Loop start", "Loop end"]);
    await click(button("Next"));
    expect([video().src, markers(), button("Repeat").title]).toEqual([SECOND_VIDEO_URL, [], "Repeat off"]);
  });

  it("drag a marker with a mouse up to a second from the other, leaving the video where it is until it's let go, and keep the controls shown meanwhile", async () => {
    useFakeClock();
    await playOnPlacedBar();
    await setMarker("start", 48);
    await setMarker("end", 168);
    fireEvent.input(seekSlider(), { target: { value: "60" } });
    const end = screen.getByTitle("Loop end");

    // To 0:40, while the video is at 1:00.
    await drag(end, "mouse", 168, 140, 72);
    await vi.advanceTimersByTimeAsync(10_000);
    expect([video().currentTime, seekSlider().value, controlsShown()]).toEqual([60, "60", true]);
    await letGo(end, "mouse");
    expect(video().currentTime).toBe(25);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(controlsShown()).toBe(false);

    // Toward the start, it stops a second after it, at 0:26, so a video at 0:25.5 stays inside the stretch.
    fireEvent.input(seekSlider(), { target: { value: "25.5" } });
    await drag(end, "mouse", 72, 8);
    await letGo(end, "mouse");
    expect(video().currentTime).toBe(25.5);
  });

  it("drag a marker with a finger, leaving the video where it is until it's let go", async () => {
    await playOnPlacedBar();
    await setMarker("start", 48);
    await setMarker("end", 168);
    fireEvent.input(seekSlider(), { target: { value: "60" } });
    const start = screen.getByTitle("Loop start");

    // To 1:27.5, past the video at 1:00.
    await drag(start, "touch", 48, 100, 148);
    expect(video().currentTime).toBe(60);
    await letGo(start, "touch");
    expect(video().currentTime).toBe(87.5);
  });

  it("drag nothing once a drag's marker has gone, or for a pointer moving with no button down, and a press and release that moved nothing leaves the video where it is", async () => {
    await playOnPlacedBar();
    await setMarker("start", 48);
    await setMarker("end", 168);
    const atOf = (title: string) => screen.getByTitle(title).style.getPropertyValue("--at");

    // A drag that a new item cut short, its release landing on the page.
    await drag(screen.getByTitle("Loop end"), "mouse", 168, 140);
    await click(button("Next"));
    fireEvent.pointerUp(document, { pointerType: "mouse", pointerId: 3, button: 0 });
    Object.defineProperty(video(), "duration", { configurable: true, value: 125 });
    fireEvent.loadedMetadata(video());
    fireEvent.playing(video());
    await flush();
    await setMarker("start", 48);
    await setMarker("end", 168);
    const end = atOf("Loop end");
    fireEvent.pointerMove(screen.getByTitle("Loop end"), { pointerType: "mouse", pointerId: 3, buttons: 1, clientX: 100, clientY: 10 });
    await flush();
    expect(atOf("Loop end")).toBe(end);

    // A drag whose release never came, then a move with no button down.
    fireEvent.pointerDown(screen.getByTitle("Loop end"), { pointerType: "mouse", pointerId: 3, isPrimary: true, button: 0, clientX: 168, clientY: 10 });
    fireEvent.pointerMove(screen.getByTitle("Loop end"), { pointerType: "mouse", pointerId: 3, buttons: 0, clientX: 100, clientY: 10 });
    await flush();
    expect(atOf("Loop end")).toBe(end);

    // A seek past the end marker, then a press and release on it that moved nothing.
    fireEvent.input(seekSlider(), { target: { value: "110" } });
    await drag(screen.getByTitle("Loop end"), "mouse", 168);
    await letGo(screen.getByTitle("Loop end"), "mouse");
    expect(video().currentTime).toBe(110);
  });

  it("open no menu on a video that failed, and I sets no marker there", async () => {
    const server = serverPicking(VIDEO_ITEM);
    server.on("GET", "/api/media/item-video", () => json({ error: "Media can't be read" }, 503));
    await playOnPlacedBar(server);
    await failVideoAndItsFreshSession();
    expect(openNotices()).toEqual(["This video couldn't load. The server may be waiting on a slow or disconnected drive or share."]);
    await click(screen.getByRole("button", { name: "OK" }));
    rightClick(seekSlider(), 48, 10);
    await flush();
    expect(contextMenuShown()).toBeNull();
    fireEvent.keyDown(document.body, { key: "i" });
    fireEvent.keyUp(document.body, { key: "i" });
    await flush();
    expect(markers()).toEqual([]);
  });

  it("a long press on a marker opens no menu, and a right-click there opens the scrub bar's", async () => {
    useFakeClock();
    await playOnPlacedBar();
    await setMarker("start", 48);
    const start = screen.getByTitle("Loop start");

    fireEvent.pointerDown(start, { pointerType: "touch", pointerId: 1, isPrimary: true, button: 0, clientX: 48, clientY: 10 });
    await vi.advanceTimersByTimeAsync(1_000);
    await flush();
    expect(contextMenuShown()).toBeNull();
    fireEvent.pointerUp(start, { pointerType: "touch", pointerId: 1, button: 0, clientX: 48, clientY: 10 });
    await flush();

    expect(menuIcons(await openBarMenu(48, start))[0]).toBe("start Set loop start at 0:25");
  });
});

describe("Random", () => {
  it("with Play behavior on Jump, from the middle of the queue picks a new item and adds it at the end, keeping the plays ahead", async () => {
    keepSetting("playback.playBehavior", "jump");
    const server = serverPicking(VIDEO_ITEM, SECOND_VIDEO, PHOTO_ITEM);
    const { store } = await mountWithServices(server);
    expect(button("Random").title).toBe("Random");

    await click(emptyState());
    await waitFor(() => expect(video().src).toBe(VIDEO_URL));
    await click(button("Next"));
    await waitFor(() => expect(video().src).toBe(SECOND_VIDEO_URL));
    await click(button("Previous"));
    expect(video().src).toBe(VIDEO_URL);

    await click(button("Random"));
    await waitFor(() => expect(photo().src).toBe(PHOTO_URL));
    expect(randomPicks(server)).toBe(3);
    expect(queuedIds(store)).toEqual(["item-video", "item-video-2", "item-photo"]);
    expect(store.queueIndex.value).toBe(2);
    await click(button("Previous"));
    expect(video().src).toBe(SECOND_VIDEO_URL);
  });

  it("with Play behavior on Insert, its default, from the middle of the queue puts the pick right after the playing item, keeping the plays ahead after it, while Next at the end still adds at the end", async () => {
    const server = serverPicking(VIDEO_ITEM, SECOND_VIDEO, PHOTO_ITEM);
    const { store } = await mountWithServices(server);

    await click(emptyState());
    await waitFor(() => expect(video().src).toBe(VIDEO_URL));
    await click(button("Next"));
    await waitFor(() => expect(video().src).toBe(SECOND_VIDEO_URL));
    await click(button("Previous"));
    expect(video().src).toBe(VIDEO_URL);

    await click(button("Random"));
    await waitFor(() => expect(photo().src).toBe(PHOTO_URL));
    expect(randomPicks(server)).toBe(3);
    expect(queuedIds(store)).toEqual(["item-video", "item-photo", "item-video-2"]);
    expect(store.queueIndex.value).toBe(1);
    await click(button("Next"));
    await waitFor(() => expect(video().src).toBe(SECOND_VIDEO_URL));
    expect(randomPicks(server)).toBe(3);

    await click(button("Next"));
    await waitFor(() => expect(randomPicks(server)).toBe(4));
    expect(queuedIds(store)).toEqual(["item-video", "item-photo", "item-video-2", "item-photo"]);
  });

  it("with nothing playing, picks as Play does", async () => {
    const server = serverPicking(VIDEO_ITEM);
    await mount(server);
    await click(button("Random"));
    await waitFor(() => expect(video().src).toBe(VIDEO_URL));
    expect(randomPicks(server)).toBe(1);
  });
});

describe("Hide player controls", () => {
  /** Lets `ms` pass on the fake clock. */
  async function pass(ms: number): Promise<void> {
    await vi.advanceTimersByTimeAsync(ms);
  }

  /** Lets the 3 seconds pass, after which the controls are hidden. */
  async function untilHidden(): Promise<void> {
    await pass(3000);
    expect(controlsShown()).toBe(false);
  }

  function moveMouse(pointerType = "mouse"): void {
    fireEvent.pointerMove(video(), { pointerType });
  }

  it("Timeout, the default, hides them 3 seconds after the last activity while something plays, and hidden they can't be pressed", async () => {
    useFakeClock();
    useStylesheet();
    await mountAndPlay(serverPicking(VIDEO_ITEM));
    expect(controlsShown()).toBe(true);
    expect(currentStyle(button("Play/Pause")).pointerEvents).toBe("auto");
    await pass(2900);
    expect(controlsShown()).toBe(true);
    await pass(100);
    expect(controlsShown()).toBe(false);
    for (const control of [button("Play/Pause"), button("Random"), seekSlider(), volumeSlider()]) {
      expect(currentStyle(control).pointerEvents).toBe("none");
    }

    moveMouse();
    await flush();
    expect(controlsShown()).toBe(true);
    expect(currentStyle(button("Play/Pause")).pointerEvents).toBe("auto");
  });

  it("moving the mouse, a tap or click on the player, a key press, the scroll wheel, and a two-finger drag show them and restart the countdown", async () => {
    useFakeClock();
    await mountAndPlay(serverPicking(VIDEO_ITEM));
    // Its metadata loads, as a playing video's does, so the test's time doesn't pass the load limit.
    fireEvent.loadedMetadata(video());
    await untilHidden();

    moveMouse();
    await pass(2000);
    moveMouse();
    await pass(2000);
    expect(controlsShown()).toBe(true);
    await pass(1000);
    expect(controlsShown()).toBe(false);

    // A tap shows them through the click that follows it, and a click never hides them.
    await swipe(video(), { x: 100, y: 100 }, { x: 102, y: 101 });
    await click(video());
    expect(controlsShown()).toBe(true);
    await untilHidden();
    await click(video());
    await click(video());
    expect(controlsShown()).toBe(true);
    await untilHidden();

    fireEvent.keyDown(document.body, { key: "x" });
    await flush();
    expect(controlsShown()).toBe(true);
    await untilHidden();
    // A key on a slider is, since a slider leaves the keys to the page, but a key typed in a field isn't.
    fireEvent.keyDown(volumeSlider(), { key: "ArrowUp" });
    await flush();
    expect(controlsShown()).toBe(true);
    await untilHidden();
    fireEvent.keyDown(document.getElementById("settings-advance-after")!, { key: "4" });
    await flush();
    expect(controlsShown()).toBe(false);

    wheel(-100);
    await flush();
    expect(controlsShown()).toBe(true);
    await untilHidden();
    dragTwoFingers(30);
    await flush();
    expect(controlsShown()).toBe(true);
    await untilHidden();
  });

  it("come back for a tap only through the click that follows it, not its touch or a touch moving over the player, so a tap where a hidden button sits only shows them", async () => {
    useFakeClock();
    await mountAndPlay(serverPicking(VIDEO_ITEM));
    await untilHidden();

    // Chrome picks the click's target after the touch ends, so controls shown by then would take the click.
    fireEvent.pointerMove(video(), { pointerType: "touch" });
    await flush();
    expect(controlsShown()).toBe(false);
    await swipe(video(), { x: 100, y: 100 }, { x: 102, y: 101 });
    expect(controlsShown()).toBe(false);
    await click(video());
    expect(controlsShown()).toBe(true);
  });

  it("a press on a control restarts the countdown, as a tap on one does on the iPad, where it leaves no focus", async () => {
    useFakeClock();
    await mountAndPlay(serverPicking(VIDEO_ITEM));
    moveMouse();
    await pass(2000);
    fireEvent.pointerDown(button("Repeat"), { pointerType: "touch" });
    fireEvent.pointerUp(button("Repeat"), { pointerType: "touch" });
    await click(button("Repeat"));
    expect(document.activeElement).not.toBe(button("Repeat"));
    await pass(2900);
    expect(controlsShown()).toBe(true);
    await pass(100);
    expect(controlsShown()).toBe(false);
  });

  it("stay while a mouse or pen pointer is over a control, though not a touch, and hide 3 seconds after it leaves", async () => {
    useFakeClock();
    await mountAndPlay(serverPicking(VIDEO_ITEM));

    fireEvent.pointerOver(button("Next"), { pointerType: "mouse" });
    await pass(10000);
    expect(controlsShown()).toBe(true);
    // Moving on to another control is still over them.
    fireEvent.pointerOut(button("Next"), { pointerType: "mouse", relatedTarget: seekSlider() });
    fireEvent.pointerOver(seekSlider(), { pointerType: "mouse" });
    await pass(10000);
    expect(controlsShown()).toBe(true);
    fireEvent.pointerOut(seekSlider(), { pointerType: "mouse", relatedTarget: video() });
    await pass(2900);
    expect(controlsShown()).toBe(true);
    await pass(100);
    expect(controlsShown()).toBe(false);

    moveMouse("pen");
    fireEvent.pointerOver(button("Repeat"), { pointerType: "pen" });
    await pass(10000);
    expect(controlsShown()).toBe(true);
    fireEvent.pointerOut(button("Repeat"), { pointerType: "pen", relatedTarget: video() });
    await untilHidden();

    await swipe(video(), { x: 100, y: 100 }, { x: 102, y: 101 });
    fireEvent.pointerOver(button("Repeat"), { pointerType: "touch" });
    await untilHidden();
  });

  it("stay while the scrub bar or the volume is dragged, and hide 3 seconds after it's let go", async () => {
    useFakeClock();
    await mountAndPlay(serverPicking(VIDEO_ITEM));

    for (const bar of [seekSlider(), volumeSlider()]) {
      moveMouse();
      fireEvent.pointerDown(bar, { pointerType: "touch" });
      await pass(10000);
      expect(controlsShown()).toBe(true);
      fireEvent.pointerUp(document, { pointerType: "touch" });
      await pass(2900);
      expect(controlsShown()).toBe(true);
      await pass(100);
      expect(controlsShown()).toBe(false);
    }
  });

  it("stay while the bell's list is open, and hide 3 seconds after it closes", async () => {
    useFakeClock();
    const services = await mountWithServices(serverPicking(VIDEO_ITEM));
    await click(emptyState());
    await waitFor(() => expect(video().src).toBe(VIDEO_URL));

    services.notifications.openList();
    await pass(10000);
    expect(controlsShown()).toBe(true);
    services.notifications.closeList();
    await pass(2900);
    expect(controlsShown()).toBe(true);
    await pass(100);
    expect(controlsShown()).toBe(false);
  });

  it("show and hide the rating's star with them, and stay while its popover is open, the countdown starting again as it closes, and on click/tap, a click on the player closes it and still hides them", async () => {
    useFakeClock();
    useStylesheet();
    const services = await mountWithServices(serverPicking(VIDEO_ITEM));
    await click(emptyState());
    await waitFor(() => expect(video().src).toBe(VIDEO_URL));
    expect(currentStyle(ratingButton()).pointerEvents).toBe("auto");
    await untilHidden();
    expect(currentStyle(ratingButton()).pointerEvents).toBe("none");

    // Timeout.
    moveMouse();
    await pressStar();
    expect(ratingPopover().hidden).toBe(false);
    await pass(10000);
    expect(controlsShown()).toBe(true);
    expect(currentStyle(popoverStars()).pointerEvents).toBe("auto");
    services.playerRating.closePopover();
    await flush();
    await pass(2900);
    expect(controlsShown()).toBe(true);
    await pass(100);
    expect(controlsShown()).toBe(false);

    // On click/tap, the only thing that hides them is a click on the player, whose press closes the popover first.
    services.playerControls.setMode("click");
    await flush();
    await pressStar();
    expect(controlsShown()).toBe(true);
    fireEvent.pointerDown(video(), { pointerType: "mouse", button: 0 });
    await click(video());
    expect(ratingPopover().hidden).toBe(true);
    expect(controlsShown()).toBe(false);
  });

  it("with Keep visible while paused, a pause shows them and they stay until it plays again; without it, they hide while paused", async () => {
    useFakeClock();
    const services = await mountWithServices(serverPicking(VIDEO_ITEM));
    // Before anything plays, they stay.
    await pass(10000);
    expect(controlsShown()).toBe(true);
    await click(emptyState());
    await waitFor(() => expect(video().src).toBe(VIDEO_URL));
    await untilHidden();

    services.player.playOrPause();
    await flush();
    expect(video().paused).toBe(true);
    expect(controlsShown()).toBe(true);
    await pass(10000);
    expect(controlsShown()).toBe(true);
    services.player.playOrPause();
    await flush();
    await pass(2900);
    expect(controlsShown()).toBe(true);
    await pass(100);
    expect(controlsShown()).toBe(false);

    services.playerControls.setKeepWhilePaused(false);
    services.player.playOrPause();
    await flush();
    expect(video().paused).toBe(true);
    expect(controlsShown()).toBe(false);
    moveMouse();
    await untilHidden();
  });

  it("with Keep visible while paused, autoplay and a swipe moving to another item leave them hidden", async () => {
    useFakeClock();
    await mountAndPlay(serverPicking(VIDEO_ITEM, SECOND_VIDEO, VIDEO_ITEM));
    await click(button("Autoplay"));
    await untilHidden();

    // Autoplay moves on to a pick, and a swipe left picks again.
    fireEvent.ended(video());
    await flush();
    expect([video().src, controlsShown()]).toEqual([SECOND_VIDEO_URL, false]);
    await swipe(video(), { x: 300, y: 100 }, { x: 200, y: 110 });
    expect([video().src, controlsShown()]).toEqual([VIDEO_URL, false]);

    // A swipe right steps back through the queue, and autoplay steps forward through it.
    await swipe(video(), { x: 100, y: 100 }, { x: 250, y: 90 });
    expect([video().src, controlsShown()]).toEqual([SECOND_VIDEO_URL, false]);
    fireEvent.ended(video());
    await flush();
    expect([video().src, controlsShown()]).toEqual([VIDEO_URL, false]);
  });

  it("Never keeps them shown through time and clicks", async () => {
    keepSetting(HIDE_CONTROLS_KEY, "never");
    useFakeClock();
    await mountAndPlay(serverPicking(VIDEO_ITEM));
    await pass(60000);
    expect(controlsShown()).toBe(true);
    await click(video());
    await swipe(video(), { x: 100, y: 100 }, { x: 102, y: 101 });
    expect(controlsShown()).toBe(true);
  });
});

describe("controls and gestures, with Hide player controls on On click/tap", () => {
  beforeEach(() => {
    hideControlsOnClick();
  });

  it("a click on the media area hides and shows the controls once something plays, and clicks on the controls do not", async () => {
    const server = serverPicking(VIDEO_ITEM);
    await mount(server);
    expect(controlsShown()).toBe(true);

    await click(emptyState());
    expect(controlsShown()).toBe(true);

    await click(video());
    expect(controlsShown()).toBe(false);
    await click(video());
    expect(controlsShown()).toBe(true);

    await click(button("Repeat"));
    await click(document.getElementById("overlay-controls") as HTMLElement);
    await click(seekSlider());
    expect(controlsShown()).toBe(true);
  });

  it("a swipe left plays the next item and a swipe right the previous one, and the click that follows a swipe is ignored", async () => {
    const server = serverPicking(VIDEO_ITEM, SECOND_VIDEO);
    await mountAndPlay(server);

    await swipe(video(), { x: 300, y: 100 }, { x: 200, y: 110 });
    expect(randomPicks(server)).toBe(2);
    expect(video().src).toBe(SECOND_VIDEO_URL);
    await click(video());
    expect(controlsShown()).toBe(true);

    await swipe(video(), { x: 100, y: 100 }, { x: 250, y: 90 });
    expect(video().src).toBe(VIDEO_URL);
    expect(randomPicks(server)).toBe(2);
    await click(video());
    expect(controlsShown()).toBe(true);
    await click(video());
    expect(controlsShown()).toBe(false);
  });

  it("a mostly vertical drag does nothing", async () => {
    const server = serverPicking(VIDEO_ITEM, SECOND_VIDEO);
    await mountAndPlay(server);

    await swipe(video(), { x: 300, y: 100 }, { x: 230, y: 300 });
    expect(randomPicks(server)).toBe(1);
    expect(controlsShown()).toBe(true);
  });

  it("a tap toggles the controls through the click that follows it, and its touch alone does nothing", async () => {
    const server = serverPicking(VIDEO_ITEM);
    await mountAndPlay(server);

    await swipe(video(), { x: 100, y: 100 }, { x: 105, y: 103 });
    expect(controlsShown()).toBe(true);
    await click(video());
    expect(controlsShown()).toBe(false);
    await swipe(video(), { x: 100, y: 100 }, { x: 105, y: 103 });
    expect(controlsShown()).toBe(false);
    await click(video());
    expect(controlsShown()).toBe(true);
  });

  it("a tap with nothing playing does nothing, and the click that follows picks", async () => {
    const server = serverPicking(VIDEO_ITEM);
    await mount(server);

    await swipe(emptyState(), { x: 100, y: 100 }, { x: 102, y: 101 });
    expect(controlsShown()).toBe(true);
    expect(randomPicks(server)).toBe(0);
    await click(emptyState());
    expect(randomPicks(server)).toBe(1);
  });

  it("touches on the controls neither swipe nor toggle the controls", async () => {
    const server = serverPicking(VIDEO_ITEM, SECOND_VIDEO);
    await mountAndPlay(server);

    await swipe(button("Repeat"), { x: 300, y: 100 }, { x: 100, y: 100 });
    await swipe(button("Repeat"), { x: 100, y: 100 }, { x: 101, y: 100 });
    expect(randomPicks(server)).toBe(1);
    expect(video().src).toBe(VIDEO_URL);
    expect(controlsShown()).toBe(true);
  });
});

describe("double-tap seeking and the seek indicator", () => {
  /** Gives the playing video its length, as its metadata does, lets it start, and gives the player a 400 px box. */
  async function loadVideo(seconds: number): Promise<void> {
    Object.defineProperty(video(), "duration", { configurable: true, value: seconds });
    fireEvent.loadedMetadata(video());
    fireEvent.playing(video());
    Object.defineProperty(mediaArea(), "getBoundingClientRect", { configurable: true, value: () => new DOMRect(0, 0, 400, 300) });
    await flush();
  }

  /** A tap `x` px across the player, whose halves split at 200 px: its touch, then the click that follows it. */
  async function tapAt(x: number): Promise<void> {
    fireEvent.touchStart(video(), { touches: [{ clientX: x, clientY: 150 }] });
    fireEvent.touchEnd(video(), { changedTouches: [{ clientX: x, clientY: 150 }] });
    await click(video());
  }

  /** The seek indicator's chevron and text, in their order, while it shows, or null. */
  function seekIndicatorShows(): string | null {
    const shown = document.querySelector(".seek-indicator.is-shown");
    return shown ? Array.from(shown.children, (part) => part.textContent).join(" ") : null;
  }

  it("a double-tap on the right or left half of a video seeks forward or back by the seek step, leaving hidden controls hidden, and a single tap shows them once 300 ms pass", async () => {
    useFakeClock();
    await mountAndPlay(serverPicking(VIDEO_ITEM));
    await loadVideo(120);
    await vi.advanceTimersByTimeAsync(3000);
    expect(controlsShown()).toBe(false);

    video().currentTime = 60;
    await tapAt(300);
    await vi.advanceTimersByTimeAsync(DOUBLE_TAP_MS - 1);
    await tapAt(300);
    expect([video().currentTime, controlsShown()]).toEqual([65, false]);
    await vi.advanceTimersByTimeAsync(DOUBLE_TAP_MS);
    await tapAt(100);
    await tapAt(100);
    await vi.advanceTimersByTimeAsync(DOUBLE_TAP_MS);
    expect([video().currentTime, controlsShown()]).toEqual([60, false]);

    await tapAt(100);
    await vi.advanceTimersByTimeAsync(DOUBLE_TAP_MS - 1);
    expect([video().currentTime, controlsShown()]).toEqual([60, false]);
    await vi.advanceTimersByTimeAsync(1);
    expect(controlsShown()).toBe(true);
  });

  it("with On click/tap, a triple-tap seeks twice by the seek step setting, leaving shown controls shown, and a single tap hides them once 300 ms pass", async () => {
    hideControlsOnClick();
    keepSetting("player.seekStep", 10);
    useFakeClock();
    await mountAndPlay(serverPicking(VIDEO_ITEM));
    await loadVideo(120);
    video().currentTime = 60;

    await tapAt(300);
    await tapAt(300);
    await tapAt(300);
    await vi.advanceTimersByTimeAsync(DOUBLE_TAP_MS);
    expect([video().currentTime, controlsShown()]).toEqual([80, true]);

    await tapAt(300);
    expect(controlsShown()).toBe(true);
    await vi.advanceTimersByTimeAsync(DOUBLE_TAP_MS);
    expect([video().currentTime, controlsShown()]).toEqual([80, false]);
  });

  it("a tap acts at once on a photo and on a video whose length isn't known", async () => {
    hideControlsOnClick();
    await mountAndPlay(serverPicking(VIDEO_ITEM, PHOTO_ITEM));
    await tapAt(100);
    expect(controlsShown()).toBe(false);
    await tapAt(100);
    expect([video().currentTime, controlsShown()]).toEqual([0, true]);

    await click(button("Next"));
    await waitFor(() => expect(photo().style.display).not.toBe("none"));
    await tapAt(100);
    expect(controlsShown()).toBe(false);
  });

  it("a double-tap starts Timer mode's repeating stretch where it lands", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    keepSetting("playback.autoplayMode", "timer");
    keepSetting("playback.advanceAfter", 10);
    await mount(serverPicking(VIDEO_ITEM));
    await click(button("Autoplay"));
    await repeatTo("Repeat one");
    await click(emptyState());
    await loadVideo(120);
    const stretchFrom = () => Number(document.getElementById("seek-loop")!.style.getPropertyValue("--loop-from"));
    expect(stretchFrom()).toBe(0);

    fireEvent.input(seekSlider(), { target: { value: "65" } });
    await flush();
    expect(stretchFrom()).toBe(65 / 120);
    await tapAt(100);
    await tapAt(100);
    expect([video().currentTime, stretchFrom()]).toEqual([60, 0.5]);
  });

  it("the seek indicator shows '+ {n}' and › on the right and ‹ and '− {n}' on the left, outside the controls and while they're hidden, adds up, and fades out a second after the last seek, and the scrub bar doesn't show it", async () => {
    hideControlsOnClick();
    useFakeClock();
    await mountAndPlay(serverPicking(VIDEO_ITEM));
    await loadVideo(120);
    await click(video());
    expect([controlsShown(), seekIndicatorShows()]).toEqual([false, null]);

    video().currentTime = 60;
    await tapAt(300);
    await tapAt(300);
    await tapAt(300);
    expect([seekIndicatorShows(), controlsShown()]).toEqual(["+ 10 chevron_right", false]);
    const box = document.getElementById("seek-indicator-forward")!;
    expect(document.getElementById("overlay-controls")!.contains(box)).toBe(false);
    await vi.advanceTimersByTimeAsync(SEEK_INDICATOR_MS - 1);
    expect(seekIndicatorShows()).toBe("+ 10 chevron_right");
    await vi.advanceTimersByTimeAsync(1);
    expect(seekIndicatorShows()).toBe(null);

    await tapAt(100);
    await tapAt(100);
    expect(seekIndicatorShows()).toBe("chevron_left − 5");
    await vi.advanceTimersByTimeAsync(SEEK_INDICATOR_MS);
    fireEvent.input(seekSlider(), { target: { value: "30" } });
    await flush();
    expect([video().currentTime, seekIndicatorShows()]).toEqual([30, null]);
  });

  it("the seek indicator stays transparent until a seek shows it, and neither fades nor slides its chevron with reduced motion", async () => {
    useStylesheet();
    await mount(serverPicking(VIDEO_ITEM));
    expect(currentStyle(document.getElementById("seek-indicator-back")!).opacity).toBe("0");

    const rules = Array.from(document.styleSheets).flatMap((sheet) => Array.from(sheet.cssRules));
    const reduced = rules
      .filter((candidate): candidate is CSSMediaRule => (candidate as CSSMediaRule).media?.mediaText.includes("prefers-reduced-motion"))
      .flatMap((candidate) => Array.from(candidate.cssRules) as CSSStyleRule[]);
    // The rule whose selector list names the selector, as the volume and seek indicators share their look.
    const reducedRule = (selector: string) => reduced.find((candidate) => candidate.selectorText?.split(", ").includes(selector));
    expect([reducedRule(".seek-indicator")?.style.transition, reducedRule(".seek-indicator.is-shown")?.style.transition, reducedRule(".seek-indicator.is-shown .material-symbol-icon")?.style.animation]).toEqual(["none", "none", "none"]);
  });
});

describe("fullscreen", () => {
  it("asks the browser to show the stage in fullscreen, and a second press leaves it", async () => {
    const fullscreen = stubFullscreenApi();
    await mount(serverPicking(VIDEO_ITEM));

    await click(button("Fullscreen"));
    expect(fullscreen.requests).toEqual([stage()]);
    expect(isPseudoFullscreen()).toBe(false);

    await click(button("Fullscreen"));
    expect(fullscreen.exits()).toBe(1);
    await click(button("Fullscreen"));
    expect(fullscreen.requests).toHaveLength(2);
  });

  it("fills the page in its place when the browser has no Fullscreen API, and a second press leaves it", async () => {
    await mount(serverPicking(VIDEO_ITEM));

    await click(button("Fullscreen"));
    expect(isPseudoFullscreen()).toBe(true);
    await click(button("Fullscreen"));
    expect(isPseudoFullscreen()).toBe(false);
  });

  it("fills the page in its place when the browser refuses fullscreen", async () => {
    const fullscreen = stubFullscreenApi({ refuse: true });
    await mount(serverPicking(VIDEO_ITEM));

    await click(button("Fullscreen"));
    expect(fullscreen.requests).toEqual([stage()]);
    expect(isPseudoFullscreen()).toBe(true);
  });

  it("fills the page in its place on an iPhone even when the Fullscreen API exists", async () => {
    resetPage(IPHONE_USER_AGENT);
    const fullscreen = stubFullscreenApi();
    await mount(serverPicking(VIDEO_ITEM));

    await click(button("Fullscreen"));
    expect(isPseudoFullscreen()).toBe(true);
    expect(fullscreen.requests).toHaveLength(0);
  });

  it("shows the exit icon while the stage is in fullscreen or pseudo-fullscreen", async () => {
    stubFullscreenApi();
    await mount(serverPicking(VIDEO_ITEM));
    expect(iconOf("Fullscreen")).toBe("fullscreen");
    await click(button("Fullscreen"));
    expect(iconOf("Fullscreen")).toBe("fullscreen_exit");
    await click(button("Fullscreen"));
    expect(iconOf("Fullscreen")).toBe("fullscreen");

    resetPage(IPHONE_USER_AGENT);
    await mount(serverPicking(VIDEO_ITEM));
    await click(button("Fullscreen"));
    expect(isPseudoFullscreen()).toBe(true);
    expect(iconOf("Fullscreen")).toBe("fullscreen_exit");
    await click(button("Fullscreen"));
    expect(iconOf("Fullscreen")).toBe("fullscreen");
  });

  it("keeps the overlays inside the fullscreen stage", async () => {
    await mount(serverPicking(VIDEO_ITEM));
    for (const id of ["library-overlay", "filter-dialog", "tag-editor"] as const) {
      expect(stage().contains(overlay(id))).toBe(true);
    }
    expect(stage().contains(mediaArea())).toBe(true);
  });
});

describe("other screens", () => {
  it("a library tile plays, recording its one play once its video reaches its end window, closes the overlay, and joins the queue", async () => {
    setViewport({ width: 600, height: 800 });
    stubLayoutSize();
    const server = serverPicking(SECOND_VIDEO);
    server.on("POST", "/api/library/query", () =>
      json({
        items: [
          {
            id: "item-video",
            fullPath: VIDEO_ITEM.id,
            fileName: "holiday clip.mp4",
            mediaType: 1,
            durationSeconds: 65,
            tagIds: [],
            hasThumbnail: false,
            width: 1920,
            height: 1080
          }
        ],
        totalCount: 1,
        searchBaselineCount: 1
      })
    );
    server.onSession("item-video", () => sessionAnswer(VIDEO_ITEM));
    const page = mountPage({ server });
    await pageReady(server);
    await waitFor(() => expect(server.requests("POST", "/api/library/query")).toHaveLength(1));

    await openPanel("Library");
    const tile = await waitFor(() => {
      const found = document.querySelector('.tile-grid-tile[data-item-id="item-video"]');
      expect(found).not.toBeNull();
      return found!;
    });
    await click(tile);

    expect(server.sessionStarts("item-video")).toHaveLength(1);
    expect(video().src).toBe(VIDEO_URL);
    expect(panel().hidden).toBe(true);
    await waitFor(() => expect(server.logLines()).toContain("playback=start attempt=1 hasCurrent=true mediaType=video"));
    expect(playRecords(server)).toBe(0);
    await playIntoEndWindow();
    expect(playRecords(server)).toBe(1);
    const lines = server.logLines();
    expect(lines.indexOf("playback=library-play-success attempt=0 hasCurrent=true")).toBeGreaterThan(-1);
    expect(lines.indexOf("playback=library-play-success attempt=0 hasCurrent=true")).toBeLessThan(
      lines.indexOf("playback=start attempt=1 hasCurrent=true mediaType=video")
    );

    await click(button("Next"));
    expect(video().src).toBe(SECOND_VIDEO_URL);
    await playIntoEndWindow();
    expect(playRecords(server)).toBe(2);
    // Previous is a queue step, whose play counts once its video reaches its end window, as the pick's did.
    await click(button("Previous"));
    expect(video().src).toBe(VIDEO_URL);
    expect(server.sessionStarts("item-video")).toHaveLength(2);
    expect(playRecords(server)).toBe(2);
    await playIntoEndWindow();
    expect(playRecords(server)).toBe(3);
  });

  /**
   * Plays two random picks, goes back one with Previous, and plays the library's photo tile from the overlay, which
   * closes as it plays.
   */
  async function playTileAfterPrevious(): Promise<FakeServer> {
    setViewport({ width: 600, height: 800 });
    stubLayoutSize();
    const server = serverPicking(VIDEO_ITEM, SECOND_VIDEO);
    server.on("POST", "/api/library/query", () =>
      json({
        items: [{ id: "item-photo", fullPath: PHOTO_ITEM.id, fileName: "beach.jpg", mediaType: 1, tagIds: [], hasThumbnail: false, width: 1600, height: 1200 }],
        totalCount: 1,
        searchBaselineCount: 1
      })
    );
    server.onSession("item-photo", () => sessionAnswer(PHOTO_ITEM));
    mountPage({ server });
    await pageReady(server);

    await click(emptyState());
    await waitFor(() => expect(video().src).toBe(VIDEO_URL));
    await click(button("Next"));
    await waitFor(() => expect(video().src).toBe(SECOND_VIDEO_URL));
    await click(button("Previous"));
    expect(video().src).toBe(VIDEO_URL);

    await openPanel("Library");
    const tile = await waitFor(() => {
      const found = document.querySelector('.tile-grid-tile[data-item-id="item-photo"]');
      expect(found).not.toBeNull();
      return found!;
    });
    await click(tile);
    await waitFor(() => expect(photo().src).toBe(PHOTO_URL));
    expect(panel().hidden).toBe(true);
    return server;
  }

  it("a library tile played after Previous goes right after the playing item with Play behavior's Insert, its default, so Next goes on to the item that came after", async () => {
    const server = await playTileAfterPrevious();

    await click(button("Next"));
    expect(video().src).toBe(SECOND_VIDEO_URL);
    expect(randomPicks(server)).toBe(2);
    await click(button("Previous"));
    expect(photo().src).toBe(PHOTO_URL);
    await click(button("Previous"));
    expect(video().src).toBe(VIDEO_URL);
  });

  it("a library tile played after Previous goes at the end of the queue with Play behavior's Jump, keeping every entry", async () => {
    keepSetting("playback.playBehavior", "jump");
    const server = await playTileAfterPrevious();

    await click(button("Previous"));
    expect(video().src).toBe(SECOND_VIDEO_URL);
    await click(button("Previous"));
    expect(video().src).toBe(VIDEO_URL);
    expect(randomPicks(server)).toBe(2);
  });
});

describe("Don't record plays in this profile", () => {
  /** Keeps Don't record plays in this profile as on or off before the page loads. */
  function keepDontRecordPlays(on: boolean): void {
    keepSetting("developer.dontRecordPlays", on);
  }

  function countsDisabled(): HTMLElement | null {
    return document.getElementById("counts-disabled");
  }

  for (const on of [false, true]) {
    it(`${on ? "records nothing" : "records each play"} for a random pick and a queue step while it is ${on ? "on" : "off"}`, async () => {
      keepDontRecordPlays(on);
      const server = serverPicking(VIDEO_ITEM, SECOND_VIDEO);
      await mount(server);

      await click(emptyState());
      await playIntoEndWindow();
      await click(button("Next"));
      expect(randomPicks(server)).toBe(2);
      await playIntoEndWindow();
      expect(playRecords(server)).toBe(on ? 0 : 2);

      // A queue step starts a fresh session, after the pick's own, and its play counts as the setting says once its
      // video reaches its end window.
      await click(button("Previous"));
      expect(video().src).toBe(VIDEO_URL);
      expect(server.sessionStarts("item-video")).toHaveLength(2);
      await playIntoEndWindow();
      expect(playRecords(server)).toBe(on ? 0 : 3);
    });

    it(`${on ? "records nothing for" : "records"} a library tile's play once its video reaches its end window while it is ${on ? "on" : "off"}`, async () => {
      keepDontRecordPlays(on);
      setViewport({ width: 600, height: 800 });
      stubLayoutSize();
      const server = serverPicking(SECOND_VIDEO);
      server.on("POST", "/api/library/query", () =>
        json({
          items: [
            {
              id: "item-video",
              fullPath: VIDEO_ITEM.id,
              fileName: "holiday clip.mp4",
              mediaType: 1,
              durationSeconds: 65,
              tagIds: [],
              hasThumbnail: false,
              width: 1920,
              height: 1080
            }
          ],
          totalCount: 1,
          searchBaselineCount: 1
        })
      );
      server.onSession("item-video", () => sessionAnswer(VIDEO_ITEM));
      mountPage({ server });
      await pageReady(server);
      await waitFor(() => expect(server.requests("POST", "/api/library/query")).toHaveLength(1));

      await openPanel("Library");
      const tile = await waitFor(() => {
        const found = document.querySelector('.tile-grid-tile[data-item-id="item-video"]');
        expect(found).not.toBeNull();
        return found!;
      });
      await click(tile);

      expect(server.sessionStarts("item-video")).toHaveLength(1);
      expect(video().src).toBe(VIDEO_URL);
      fireEvent.playing(video());
      await flush();
      expect(playRecords(server)).toBe(0);
      await playIntoEndWindow();
      expect(playRecords(server)).toBe(on ? 0 : 1);
    });
  }

  it("stops counting once it is turned on in the Settings tab while the page is open, from the play that hasn't counted yet", async () => {
    const server = serverPicking(VIDEO_ITEM, SECOND_VIDEO);
    await mountAndPlay(server);
    await playIntoEndWindow();
    expect(playRecords(server)).toBe(1);
    await click(button("Next"));
    expect(randomPicks(server)).toBe(2);

    await click(button("Open panel"));
    await click(within(panel().querySelector(".panel-tablist") as HTMLElement).getByRole("tab", { name: "Settings" }));
    await click(within(panel()).getByRole("checkbox", { name: "Don't record plays in this profile", hidden: true }));
    await closePanel();

    // The random pick that started before it was turned on, and a queue step after, then record nothing, though
    // their videos reach their end windows.
    await playIntoEndWindow();
    expect(playRecords(server)).toBe(1);
    await click(button("Previous"));
    expect(video().src).toBe(VIDEO_URL);
    expect(server.sessionStarts("item-video")).toHaveLength(2);
    await playIntoEndWindow();
    expect(playRecords(server)).toBe(1);
  });

  it("shows Counts disabled while it is on, hiding and showing with the controls, in fullscreen too", async () => {
    hideControlsOnClick();
    useStylesheet();
    keepDontRecordPlays(true);
    const server = serverPicking(VIDEO_ITEM);
    const page = await mountAndPlay(server);
    expect(mediaArea().contains(countsDisabled())).toBe(true);
    expect(countsDisabled()!.textContent).toContain("Counts disabled");
    expect(page.server.logLines()).toContain("developer=dont-record-plays-changed on=true");
    // happy-dom reports no opacity where no rule sets one, which is fully shown.
    expect(controlsShown()).toBe(true);
    expect(currentStyle(countsDisabled()!).opacity).not.toBe("0");

    await click(video());
    expect(controlsShown()).toBe(false);
    expect(currentStyle(countsDisabled()!).opacity).toBe("0");
    await click(video());
    expect(controlsShown()).toBe(true);
    expect(currentStyle(countsDisabled()!).opacity).not.toBe("0");

    // Pseudo-fullscreen, where the browser has no Fullscreen API, and the browser's own fullscreen both show the stage.
    await click(button("Fullscreen"));
    expect(isPseudoFullscreen()).toBe(true);
    expect(stage().contains(countsDisabled())).toBe(true);
    expect(controlsShown()).toBe(true);
    expect(currentStyle(countsDisabled()!).opacity).not.toBe("0");
    await click(video());
    expect(controlsShown()).toBe(false);
    expect(currentStyle(countsDisabled()!).opacity).toBe("0");
    await click(video());
    expect(controlsShown()).toBe(true);
    expect(currentStyle(countsDisabled()!).opacity).not.toBe("0");
  });

  it("shows nothing while it is off, and follows the setting as it changes", async () => {
    const { store } = await mountWithServices();
    expect(countsDisabled()).toBeNull();

    store.setDontRecordPlays(true);
    await flush();
    expect(countsDisabled()).not.toBeNull();

    store.setDontRecordPlays(false);
    await flush();
    expect(countsDisabled()).toBeNull();
  });

  it("sits under the bell, below the indicator on a narrow player, and under the popups", async () => {
    useStylesheet();
    keepDontRecordPlays(true);
    await mountWithServices();

    const pill = currentStyle(countsDisabled()!);
    expect([pill.top, pill.pointerEvents]).toEqual(["64px", "none"]);
    // The player clips to its rounded corners, which makes it its own stacking context, so the pill's z-index counts only
    // inside it, and the popups beside it, at 1200, cover it.
    expect(currentStyle(mediaArea()).clipPath).not.toBe("");
    const popups = document.getElementById("toasts")!;
    expect(mediaArea().contains(popups)).toBe(false);
    expect(popups.parentElement).toBe(mediaArea().parentElement);
    expect(currentStyle(popups).zIndex).toBe("1200");

    stubLayoutSize(599);
    setViewport({ width: 1000, height: 768 });
    await flush();
    expect(stage().querySelector("main.player-col")!.classList.contains("is-narrow")).toBe(true);
    expect(currentStyle(countsDisabled()!).top).toBe("108px");
  });
});

describe("page structure", () => {
  it("keeps the same video and photo elements while switching media and opening and closing each panel tab", async () => {
    const server = serverPicking(VIDEO_ITEM, PHOTO_ITEM, SECOND_VIDEO);
    await mount(server);
    const videoNode = video();
    const photoNode = photo();

    await click(emptyState());
    await click(button("Next"));
    expect(photo().style.display).toBe("block");
    await click(button("Next"));
    expect(video().style.display).toBe("block");

    await openPanel("Library");
    await closePanel();
    await openPanel("Filter");
    await waitFor(() => expect(isShowing("Filter")).toBe(true));
    await closePanel();
    await openPanel("Tags");
    await closePanel();

    expect(video()).toBe(videoNode);
    expect(photo()).toBe(photoNode);
    expect(videoNode.isConnected).toBe(true);
    expect(photoNode.isConnected).toBe(true);
  });

  it("adds and removes no elements in the stage or the media area while media, controls, and fullscreen change", async () => {
    const server = serverPicking(VIDEO_ITEM, PHOTO_ITEM, SECOND_VIDEO);
    await mountAndPlay(server);
    const records: MutationRecord[] = [];
    const observer = new MutationObserver((list) => records.push(...list));
    for (const target of [stage(), stage().querySelector("main") as HTMLElement, mediaArea()]) {
      observer.observe(target, { childList: true });
    }

    await click(button("Next"));
    await click(button("Next"));
    await click(video());
    await click(video());
    await click(button("Fullscreen"));
    await click(button("Fullscreen"));
    await click(button("Mute"));
    await click(button("Repeat"));
    await openPanel("Library");
    await closePanel();

    records.push(...observer.takeRecords());
    observer.disconnect();
    expect(records).toHaveLength(0);
  });

  it("adds no browser storage keys but its buttons' state and the bell's messages on this device", async () => {
    const server = serverPicking(VIDEO_ITEM, PHOTO_ITEM);
    server.on("POST", "/api/favorite", flagAnswer);
    await mountAndPlay(server);

    await click(button("Mute"));
    await click(button("Repeat"));
    await click(button("Autoplay"));
    await click(button("Favorite"));
    await click(button("Fullscreen"));
    await click(button("Next"));
    await click(button("Previous"));

    expect(storageKeys(localStorage)).toEqual([
      "rr_clientId",
      "rr_device.notifications.recent",
      "rr_device.player.autoplay",
      "rr_device.player.muted",
      "rr_device.player.repeat",
      // The first profile list keeps the default profile as the device's active one.
      "rr_device.profiles.active"
    ]);
    expect(storageKeys(sessionStorage)).toEqual(["rr_sessionId"]);
  });
});

describe("the player's indicator", () => {
  function indicatorBox(): HTMLElement {
    const box = document.getElementById("player-indicator");
    if (!box) {
      throw new Error("The indicator shows no state.");
    }
    return box;
  }

  function indicatorIcon(): HTMLElement {
    return indicatorBox().querySelector<HTMLElement>(".material-symbol-icon")!;
  }

  function indicatorText(): HTMLElement {
    return indicatorBox().querySelector<HTMLElement>(".player-indicator-text")!;
  }

  it("shows the state's box in the media area only while a state shows, with its icon and its text", async () => {
    const { store } = await mountWithServices();
    expect(document.getElementById("player-indicator")).toBeNull();

    store.reconnecting.value = true;
    await flush();
    expect(mediaArea().contains(indicatorBox())).toBe(true);
    expect(indicatorState()).toBe("reconnecting");
    expect(indicatorIcon().textContent).toBe("sync");
    expect(indicatorIcon().classList.contains("spins")).toBe(true);
    expect(indicatorText().textContent).toBe("Reconnecting…");
    expect(indicatorBox().textContent).toBe("syncReconnecting…");

    store.reconnecting.value = false;
    await flush();
    expect(document.getElementById("player-indicator")).toBeNull();
  });

  it("shows the first active lasting state in the precedence order, alone and together, so it never alternates", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { store } = await mountWithServices();
    store.refreshProgress.value = { stage: "Probing videos", percent: 42, line: "17 of 40 videos" };
    store.loading.hold("pick");
    await vi.advanceTimersByTimeAsync(500);
    store.libraryState.value = "missing";
    store.reconnecting.value = true;
    await flush();

    const seen: Array<[string | null, string, boolean, boolean, boolean]> = [];
    const note = () => {
      const box = indicatorBox();
      seen.push([
        indicatorState(),
        indicatorText().textContent ?? "",
        box.classList.contains("is-warning"),
        indicatorIcon().classList.contains("spins"),
        box.classList.contains("follows-controls")
      ]);
    };
    note();
    store.reconnecting.value = false;
    await flush();
    note();
    store.libraryState.value = "ready";
    await flush();
    note();
    store.loading.release("pick");
    await flush();
    note();

    expect(seen).toEqual([
      ["reconnecting", "Reconnecting…", false, true, false],
      ["nolibrary", "Running without a library", true, false, false],
      ["loading", "Loading…", false, true, false],
      ["refresh", "Library refresh: Probing videos", false, true, true]
    ]);

    // Each alone.
    store.refreshProgress.value = null;
    for (const [set, clear, id] of [
      [() => (store.reconnecting.value = true), () => (store.reconnecting.value = false), "reconnecting"],
      [() => (store.libraryState.value = "damaged"), () => (store.libraryState.value = "ready"), "nolibrary"]
    ] as const) {
      set();
      await flush();
      expect(indicatorState()).toBe(id);
      clear();
      await flush();
      expect(indicatorState()).toBeNull();
    }
  });

  it("shows a refresh's percentage after the text that ends in an ellipsis, outside it, and never its second line", async () => {
    const { store } = await mountWithServices();
    store.refreshProgress.value = { stage: "Generating thumbnails", percent: 7, line: "3,462 of 49,455 files" };
    await flush();

    const box = indicatorBox();
    expect(box.textContent).toBe("autorenewLibrary refresh: Generating thumbnails (7%)");
    expect(indicatorText().textContent).toBe("Library refresh: Generating thumbnails");
    const percent = Array.from(box.querySelectorAll("span")).find((span) => span.textContent === "(7%)")!;
    expect(indicatorText().contains(percent)).toBe(false);
  });

  it("shows nothing while the server asks for pairing, whose prompt is the thing to act on", async () => {
    const { store } = await mountWithServices();
    store.reconnecting.value = true;
    store.pairingRequired.value = true;
    await flush();
    expect(indicatorState()).toBeNull();

    store.pairingRequired.value = false;
    await flush();
    expect(indicatorState()).toBe("reconnecting");
  });

  it("shows a refresh only while the player's controls show, and other states whether they show or not", async () => {
    hideControlsOnClick();
    useStylesheet();
    const { store } = await mountWithServices(serverPicking(VIDEO_ITEM));
    await click(emptyState());
    store.refreshProgress.value = { stage: "Refreshing sources", percent: 3, line: null };
    await flush();
    // happy-dom reports no opacity where no rule sets one, which is fully shown.
    expect(currentStyle(indicatorBox()).opacity).not.toBe("0");

    await click(video());
    expect(controlsShown()).toBe(false);
    expect(currentStyle(indicatorBox()).opacity).toBe("0");
    await click(video());
    expect(controlsShown()).toBe(true);
    expect(currentStyle(indicatorBox()).opacity).not.toBe("0");

    await click(video());
    store.reconnecting.value = true;
    await flush();
    expect(controlsShown()).toBe(false);
    expect(indicatorState()).toBe("reconnecting");
    expect(currentStyle(indicatorBox()).opacity).not.toBe("0");
  });

  it("stays clear of the corner buttons on both sides, a long state ending in an ellipsis", async () => {
    useStylesheet();
    const { store } = await mountWithServices();
    store.refreshProgress.value = { stage: "Fingerprinting files", percent: 50, line: "Checking 24,728 of 49,455 files" };
    await flush();

    const box = currentStyle(indicatorBox());
    // The corner buttons take the last 212 px at the right, so the centered indicator leaves that much on both sides.
    expect([box.left, box.transform]).toEqual(["50%", "translateX(-50%)"]);
    expect(box.maxWidth).toBe("calc(100% - 440px)");
    expect(box.pointerEvents).toBe("none");
    const text = currentStyle(indicatorText());
    expect([text.overflow, text.whiteSpace, text.textOverflow, text.minWidth]).toEqual(["hidden", "nowrap", "ellipsis", "0"]);
    // Its clip box reaches past the line box, so a descender isn't cut off, and the pill's height stays as it was.
    expect([text.getPropertyValue("padding-block"), text.getPropertyValue("margin-block")]).toEqual(["0.15em", "-0.15em"]);

    store.libraryState.value = "missing";
    await flush();
    expect(currentStyle(indicatorIcon()).color).toBe(currentStyle(document.documentElement).getPropertyValue("--huggins-orange").trim());
  });

  it("moves below the corner buttons on a player narrower than 600 px, by the player column's measured width", async () => {
    useStylesheet();
    stubLayoutSize(599);
    const { store } = await mountWithServices();
    store.reconnecting.value = true;
    await flush();
    const column = stage().querySelector("main.player-col") as HTMLElement;

    expect(column.classList.contains("is-narrow")).toBe(true);
    expect(currentStyle(indicatorBox()).top).toBe("64px");
    expect(currentStyle(indicatorBox()).maxWidth).toBe("calc(100% - 24px)");

    stubLayoutSize(600);
    setViewport({ width: 1000, height: 768 });
    await flush();
    expect(column.classList.contains("is-narrow")).toBe(false);
    expect(currentStyle(indicatorBox()).top).toBe("14px");

    stubLayoutSize(1200);
    setViewport({ width: 1200, height: 768 });
    await flush();
    expect(column.classList.contains("is-narrow")).toBe(false);
  });

  it("slows its spin under reduced motion", async () => {
    useStylesheet();
    await mountWithServices();
    const reduced = Array.from(document.styleSheets)
      .flatMap((sheet) => Array.from(sheet.cssRules))
      .filter((rule): rule is CSSMediaRule => (rule as CSSMediaRule).media?.mediaText?.includes("prefers-reduced-motion") ?? false)
      .flatMap((rule) => Array.from(rule.cssRules) as CSSStyleRule[])
      .find((rule) => rule.selectorText === ".player-indicator .material-symbol-icon.spins");
    expect(reduced?.style.animationDuration).toBe("3s");
  });

  it("takes a tap on the update notice, which reloads the page without starting a pick or showing or hiding the controls", async () => {
    useStylesheet();
    hideControlsOnClick();
    const reloadPage = vi.fn<() => void>();
    const server = serverPicking(VIDEO_ITEM);
    const services = await mountWithServices(server, { reloadPage, connect: true });
    const { store } = services;
    await pageReady(server);
    holdReload(services, server);
    store.differentBuild.value = true;
    await flush();
    expect(indicatorState()).toBe("update");
    // A click here ignores the stylesheet, so this is what lets a browser's tap land on the notice, not the picture.
    expect(currentStyle(indicatorBox()).pointerEvents).toBe("auto");

    // With nothing playing, a tap on the player starts a pick.
    await click(indicatorBox());
    expect([reloadPage.mock.calls.length, randomPicks(server)]).toEqual([1, 0]);

    await click(emptyState());
    await waitFor(() => expect(video().src).toBe(VIDEO_URL));
    expect(controlsShown()).toBe(true);
    await click(indicatorBox());
    expect([reloadPage.mock.calls.length, controlsShown()]).toEqual([2, true]);

    // A swipe that starts on it plays neither the next item nor the previous one.
    await swipe(indicatorBox(), { x: 300, y: 20 }, { x: 150, y: 25 });
    expect(randomPicks(server)).toBe(1);
    expect(reloadPage).toHaveBeenCalledTimes(2);
  });

  it("asks Discard changes? before the update notice's reload while the Filter tab holds unsaved changes, and Cancel keeps them", async () => {
    const reloadPage = vi.fn<() => void>();
    const server = serverPicking(VIDEO_ITEM);
    const { store } = await mountWithServices(server, { reloadPage, connect: true });
    await pageReady(server);
    await openPanel("Filter");
    const neverPlayed = () => within(panel()).getByLabelText("Only never played") as HTMLInputElement;
    await click(neverPlayed());
    store.differentBuild.value = true;
    await flush();

    await click(indicatorBox());
    const discard = buttonIn(dialogWith("Discard changes?"), "Discard");
    expect(discard.classList.contains("btn-danger")).toBe(true);
    await click(buttonIn(dialogWith("Discard changes?"), "Cancel"));
    expect([reloadPage.mock.calls.length, neverPlayed().checked, findDialog("Discard changes?")]).toEqual([0, true, null]);

    await click(indicatorBox());
    await click(buttonIn(dialogWith("Discard changes?"), "Discard"));
    expect(reloadPage).toHaveBeenCalledTimes(1);
  });

  it("asks Discard changes? before the update notice's reload while the Tags tab holds unsaved changes", async () => {
    const reloadPage = vi.fn<() => void>();
    const server = serverPicking(VIDEO_ITEM);
    server.on("POST", "/api/tag-editor/model", () =>
      json({ categories: [{ id: "cat-people", name: "People", sortOrder: 0 }], tags: [{ id: "t-alice", name: "Alice", categoryId: "cat-people" }], tagCounts: [], itemCount: 1 })
    );
    const { store } = await mountWithServices(server, { reloadPage, connect: true });
    await pageReady(server);
    await click(emptyState());
    await waitFor(() => expect(video().src).toBe(VIDEO_URL));
    await openPanel("Tags");
    const addAlice = () => panel().querySelector<HTMLButtonElement>(".tag-chip [title='Add to item']");
    await waitFor(() => expect(addAlice()).not.toBeNull());
    await click(addAlice()!);
    store.differentBuild.value = true;
    await flush();

    await click(indicatorBox());
    await click(buttonIn(dialogWith("Discard changes?"), "Cancel"));
    expect(reloadPage).not.toHaveBeenCalled();
    await click(indicatorBox());
    await click(buttonIn(dialogWith("Discard changes?"), "Discard"));
    expect(reloadPage).toHaveBeenCalledTimes(1);
  });
});

describe("the player's rating", () => {
  /** Plays the first of `items`, with the server taking ratings and the rating's stars laid out. */
  async function playRated(...items: unknown[]): Promise<{ page: MountedPage; server: FakeServer }> {
    stubStarLayout();
    const server = serverPicking(...items);
    server.on("POST", "/api/rating", ratingAnswer);
    const page = await mountAndPlay(server);
    return { page, server };
  }

  function orange(): string {
    return currentStyle(document.documentElement).getPropertyValue("--huggins-orange").trim();
  }

  /** The gaps between the corner buttons at the player's right, by their right offsets: each 44 px button needs 44. */
  function rightCornerGaps(): number[] {
    const offsets = ["right-panel-btn", "rating-btn", "favorite-btn", "blacklist-btn"]
      .map((id) => currentStyle(document.getElementById(id)!).right)
      .filter((right) => right !== "auto")
      .map((right) => parseFloat(right))
      .sort((a, b) => a - b);
    return offsets.slice(1).map((right, index) => right - offsets[index]!);
  }

  it("shows the playing item's rating on a star, orange with the rating in its badge, and outlined without one while unrated", async () => {
    useStylesheet();
    await playRated(rated(VIDEO_ITEM, 3.5), rated(SECOND_VIDEO, 3), PHOTO_ITEM);

    const star = ratingButton();
    expect([star.type, star.title]).toEqual(["button", "Rating, 3.5 stars"]);
    expect(ratingPopover().hidden).toBe(true);
    expect(starShows()).toEqual(["Rating, 3.5 stars", true, "3.5"]);
    expect(currentStyle(star).color).toBe(orange());
    // The panel button, the star, Favorite, and Blacklist.
    const gaps = rightCornerGaps();
    expect([gaps.length, gaps.filter((gap) => gap < 44)]).toEqual([3, []]);

    await click(button("Next"));
    expect(starShows()).toEqual(["Rating, 3 stars", true, "3"]);

    await click(button("Next"));
    expect(starShows()).toEqual(["Rating", false, null]);
    expect(star.title).toBe("Rating");
    expect(currentStyle(star).color).not.toBe(orange());
  });

  it("opens nothing for a press while nothing plays or while the server asks for pairing", async () => {
    const services = await mountWithServices(serverPicking(VIDEO_ITEM));

    await pressStar();
    expect(ratingPopover().hidden).toBe(true);

    await click(emptyState());
    await waitFor(() => expect(video().src).toBe(VIDEO_URL));
    services.store.pairingRequired.value = true;
    await flush();
    await pressStar();
    expect(ratingPopover().hidden).toBe(true);

    services.store.pairingRequired.value = false;
    await flush();
    await pressStar();
    expect(ratingPopover().hidden).toBe(false);
  });

  it("opens the Info tab's stars at the player's center, which set a rating by a click, a tap, or a drag and close as they set it, with the popup and the request", async () => {
    const { page, server } = await playRated(VIDEO_ITEM);
    expect(ratingPopover().hidden).toBe(true);
    expect(ratingPopover().querySelector(".rating")).toBeNull();

    await pressStar();
    expect(ratingPopover().hidden).toBe(false);
    expect(starsShown(popoverStars())).toBe(0);

    await tapStars(popoverStars(), xFor(3), "mouse");
    expect(ratingPopover().hidden).toBe(true);
    expect(starShows()).toEqual(["Rating, 3 stars", true, "3"]);
    await waitFor(() => expect(popups()).toEqual([{ text: "Rated 3 stars", detail: "holiday clip" }]));

    await pressStar();
    expect(starsShown(popoverStars())).toBe(3);
    await tapStars(popoverStars(), xFor(1.5), "touch");
    expect(ratingPopover().hidden).toBe(true);
    expect(starShows()).toEqual(["Rating, 1.5 stars", true, "1.5"]);

    // A drag shows the value under it and sets it as it ends.
    await pressStar();
    await pressStars(popoverStars(), xFor(1), "touch");
    await movePointer(popoverStars(), xFor(4.5), "touch");
    expect(starsShown(popoverStars())).toBe(4.5);
    expect(ratingPopover().hidden).toBe(false);
    await releasePointer(popoverStars(), xFor(4), "touch");
    expect(ratingPopover().hidden).toBe(true);
    expect(starShows()).toEqual(["Rating, 4 stars", true, "4"]);

    await pressStar();
    await tapStars(popoverStars(), CLEAR_EDGE_X, "mouse");
    expect(ratingPopover().hidden).toBe(true);
    expect(starShows()).toEqual(["Rating", false, null]);
    await waitFor(() => expect(popups()).toEqual([{ text: "Rating cleared", detail: "holiday clip" }]));

    // A release on the rating it has closes it too, and sends nothing.
    await pressStar();
    await tapStars(popoverStars(), CLEAR_EDGE_X, "touch");
    expect(ratingPopover().hidden).toBe(true);

    await waitFor(() => expect(ratingRequests(server)).toHaveLength(4));
    expect(ratingRequests(server)).toEqual([
      { itemId: "item-video", rating: 3, clientId: page.clientId() },
      { itemId: "item-video", rating: 1.5, clientId: page.clientId() },
      { itemId: "item-video", rating: 4, clientId: page.clientId() },
      { itemId: "item-video", rating: null, clientId: page.clientId() }
    ]);
    // Its presses never reach the player behind it.
    expect(randomPicks(server)).toBe(1);
  });

  it("closes on a second press of the star", async () => {
    await playRated(VIDEO_ITEM);

    await pressStar();
    expect(ratingPopover().hidden).toBe(false);
    await pressStar();
    expect(ratingPopover().hidden).toBe(true);
  });

  it("closes on a press elsewhere, which still does what it does", async () => {
    const { server } = await playRated(VIDEO_ITEM);

    await pressStar();
    fireEvent.pointerDown(button("Repeat"), { pointerType: "mouse", button: 0 });
    await flush();
    expect(ratingPopover().hidden).toBe(true);
    await click(button("Repeat"));
    expect(isLit("Repeat")).toBe(true);

    // A tap on the player beside the stars.
    await pressStar();
    fireEvent.pointerDown(video(), { pointerType: "touch" });
    await flush();
    expect(ratingPopover().hidden).toBe(true);
    expect(ratingRequests(server)).toEqual([]);
  });

  it("closes on a volume change, by the wheel, [ and ], or M, so it and the volume indicator never show at once, and opening it hides the indicator", async () => {
    await playRated(VIDEO_ITEM);
    moveVolume(50);

    const changes: Array<() => void> = [
      () => wheel(-100),
      () => fireEvent.keyDown(document.body, { key: "[" }),
      () => fireEvent.keyDown(document.body, { key: "]" }),
      () => fireEvent.keyDown(document.body, { key: "m" })
    ];
    for (const change of changes) {
      await pressStar();
      expect(ratingPopover().hidden).toBe(false);
      change();
      await flush();
      expect(ratingPopover().hidden).toBe(true);
      expect(indicatorShows()).not.toBeNull();
    }

    await pressStar();
    expect(ratingPopover().hidden).toBe(false);
    expect(indicatorShows()).toBeNull();
  });

  it("closes when another item plays, so a rating goes only to the item it was opened for, and when the panel opens", async () => {
    stubStarLayout();
    const services = await mountWithServices(serverPicking(VIDEO_ITEM, SECOND_VIDEO));
    await click(emptyState());
    await waitFor(() => expect(video().src).toBe(VIDEO_URL));

    await pressStar();
    void services.player.next();
    await waitFor(() => expect(video().src).toBe(SECOND_VIDEO_URL));
    expect(ratingPopover().hidden).toBe(true);

    await pressStar();
    services.panel.togglePanel("right");
    await flush();
    expect(panel().hidden).toBe(false);
    expect(ratingPopover().hidden).toBe(true);
  });

  it("cancels a touch's end on its stars, so the click after a tap never lands on the video under it as it hides, and a swipe there plays nothing", async () => {
    const { server } = await playRated(VIDEO_ITEM);

    await pressStar();
    expect(fireEvent.touchEnd(popoverStars(), { changedTouches: [{ clientX: 120, clientY: 100 }] })).toBe(false);
    await swipe(popoverStars(), { x: 300, y: 100 }, { x: 100, y: 100 });
    expect(randomPicks(server)).toBe(1);
    expect(video().src).toBe(VIDEO_URL);
  });

  it("shows nothing while hidden, and while open only the stars take presses", async () => {
    useStylesheet();
    await playRated(rated(VIDEO_ITEM, 3.5));
    expect(currentStyle(ratingPopover()).display).toBe("none");
    await pressStar();

    expect(currentStyle(ratingPopover()).pointerEvents).toBe("none");
    expect(currentStyle(popoverStars()).pointerEvents).toBe("auto");
  });

  it("follows a rating the keys set at once, on the star and in the popover", async () => {
    stubStarLayout();
    const server = serverPicking(rated(VIDEO_ITEM, 2));
    server.on("POST", "/api/rating", ratingAnswer);
    const services = await mountWithServices(server);
    await click(emptyState());
    await waitFor(() => expect(video().src).toBe(VIDEO_URL));
    expect(starShows()).toEqual(["Rating, 2 stars", true, "2"]);

    await pressStar();
    services.playerRating.step(1);
    await flush();
    expect(starShows()).toEqual(["Rating, 2.5 stars", true, "2.5"]);
    expect(starsShown(popoverStars())).toBe(2.5);
    expect(ratingPopover().hidden).toBe(false);

    services.playerRating.set(null, { byKey: true });
    await flush();
    expect(starShows()).toEqual(["Rating", false, null]);
    expect(starsShown(popoverStars())).toBe(0);
    await waitFor(() => expect(ratingRequests(server)).toHaveLength(1));
    expect(ratingRequests(server).map((body) => (body as { rating: unknown }).rating)).toEqual([null]);
  });

  it("follows another device's rating, and keeps a rating set here through a resync", async () => {
    const { page, server } = await playRated(rated(VIDEO_ITEM, 2));

    await pressStar();
    page.stream().emit("itemRatingChanged", 2, { itemId: "item-video", path: VIDEO_ITEM.id, rating: 4.5, previousRating: 2, clientId: "another-client" });
    await flush();
    expect(starShows()).toEqual(["Rating, 4.5 stars", true, "4.5"]);
    expect(starsShown(popoverStars())).toBe(4.5);

    await tapStars(popoverStars(), xFor(3), "mouse");
    await waitFor(() => expect(ratingRequests(server)).toHaveLength(1));
    await flush();
    page.stream().emit("resyncRequired", 3, {});
    await flush();
    expect(starShows()).toEqual(["Rating, 3 stars", true, "3"]);
  });

  it("on a resync, shows the playing item's favorite, blacklist, and rating as the server reads them", async () => {
    const server = serverPicking(rated(VIDEO_ITEM, 2));
    server.on("POST", "/api/favorite", flagAnswer);
    const page = await mount(server);
    // Nothing reads while nothing plays.
    page.stream().emit("resyncRequired", 1, { reason: "revisionGap", lastEventId: 0, currentRevision: 1 });
    await flush();
    expect(server.requests("POST", "/api/library/item")).toHaveLength(0);

    await click(emptyState());
    await click(button("Favorite"));
    expect([isLit("Favorite"), isLit("Blacklist"), starShows()]).toEqual([true, false, ["Rating, 2 stars", true, "2"]]);

    // A change made elsewhere that the server announced only with a resync.
    server.on("POST", "/api/library/item", (call) =>
      json(testItemResponse({ id: VIDEO_ITEM.id, fileName: VIDEO_ITEM.fileName, isBlacklisted: true, rating: 4 }))
    );
    page.stream().emit("resyncRequired", 3, { reason: "bulkItemStateChanged", lastEventId: 2, currentRevision: 3 });
    await flush();
    expect(server.requests("POST", "/api/library/item").map((call) => call.body)).toEqual([{ id: "item-video" }]);
    expect([isLit("Favorite"), isLit("Blacklist"), starShows()]).toEqual([false, true, ["Rating, 4 stars", true, "4"]]);
    expect(openNotices()).toEqual([]);
  });

  it("follows a batch's rating on the playing item, and another device's batch pops up once, while this device's own pops up nothing", async () => {
    const { page, server } = await playRated(rated(VIDEO_ITEM, 2));

    page.stream().emit("bulkItemRatingChanged", 2, {
      rating: 3.5,
      count: 2,
      items: [
        { itemId: "item-video", rating: 3.5, previousRating: 2 },
        { itemId: "item-elsewhere", rating: 3.5, previousRating: null }
      ],
      clientId: "another-client"
    });
    await flush();
    expect(starShows()).toEqual(["Rating, 3.5 stars", true, "3.5"]);
    expect(popupsShown()).toEqual(["Rated 2 items 3.5 stars on another device"]);

    page.stream().emit("bulkItemRatingChanged", 3, {
      rating: null,
      count: 1234,
      items: [
        { itemId: "item-video", rating: null, previousRating: 3.5 },
        ...Array.from({ length: 1233 }, (_, index) => ({ itemId: `item-other-${index}`, rating: null, previousRating: 2 }))
      ],
      clientId: "another-client"
    });
    await flush();
    expect(starShows()).toEqual(["Rating", false, null]);
    expect(popupsShown()).toEqual(["Cleared the rating on 1,234 items on another device"]);

    page.stream().emit("bulkItemRatingChanged", 4, {
      rating: 1,
      count: 1,
      items: [{ itemId: "item-video", rating: 1, previousRating: null }],
      clientId: page.clientId()
    });
    await flush();
    expect(starShows()).toEqual(["Rating, 1 star", true, "1"]);
    expect(popupsShown()).toEqual(["Cleared the rating on 1,234 items on another device"]);
    expect(server.logLines().some((line) => line.includes("Rated 1 item"))).toBe(false);
  });

  it("shows the rating a queue step's session start gives, so a change made while the item wasn't playing shows after a resync", async () => {
    const { page, server } = await playRated(rated(VIDEO_ITEM, 2), SECOND_VIDEO);
    await click(button("Next"));
    expect(video().src).toBe(SECOND_VIDEO_URL);

    // Another device rates the first video while the second plays, and a resync drops what this device kept of it.
    page.stream().emit("itemRatingChanged", 2, { itemId: "item-video", path: VIDEO_ITEM.id, rating: 4, previousRating: 2, clientId: "another-client" });
    await flush();
    page.stream().emit("resyncRequired", 3, {});
    await flush();
    server.onSession("item-video", () => sessionAnswer(rated(VIDEO_ITEM, 4)));

    await click(button("Previous"));
    expect(video().src).toBe(VIDEO_URL);
    expect(starShows()).toEqual(["Rating, 4 stars", true, "4"]);
  });
});

describe("without a library", () => {
  it("Play, a click on the media area, and Next show the notice and send nothing, while the indicator says so", async () => {
    const server = serverPicking(VIDEO_ITEM);
    server.on("GET", "/api/version", () =>
      json({ ...VERSION_ANSWER, libraryState: "missing", libraryMessage: "The library file is missing." })
    );
    const page = await mount(server);
    await waitFor(() => expect(indicatorState()).toBe("nolibrary"));
    // The server refuses the event stream until it has a library, which isn't a lost connection.
    page.stream().fail();
    await flush();
    expect(indicatorState()).toBe("nolibrary");

    for (const target of [() => button("Play/Pause"), () => emptyState(), () => button("Next")]) {
      await click(target());
      expect(openNotices()).toEqual(["Cannot play: the server is running without a library."]);
      await closeNotices();
    }
    expect(randomPicks(server)).toBe(0);
    expect(playRecords(server)).toBe(0);
  });
});

describe("the player's menu", () => {
  const MENU_WIDTH = 240;
  const MENU_HEIGHT = 300;
  const DELETE_ONE = "Permanently delete 1 file from disk and remove it from the library? This can't be undone.";
  const OTHER_ROW_ID = "item-other";
  const PLAYING_ITEM_ACTIONS = new Set([
    "Stop",
    "Loop",
    "Add to favorites",
    "Add to blacklist",
    "Rate…",
    "Edit tags…",
    "Edit metadata…",
    "Show info",
    "Clear playback stats…",
    "Copy title",
    "Copy name",
    "Copy path",
    "Delete file…"
  ]);

  /** An item the player plays as the library's query and `POST /api/library/item` give it, with playback stats. */
  function libraryRow(item: typeof VIDEO_ITEM | typeof PHOTO_ITEM, overrides: Record<string, unknown> = {}) {
    return {
      id: item.itemId,
      sourceId: "source-1",
      fileName: item.fileName,
      fullPath: item.id,
      relativePath: item.fileName,
      mediaType: 0,
      durationSeconds: item.durationSeconds,
      playCount: 3,
      lastPlayedUtc: "2026-10-07T00:00:00Z",
      isFavorite: item.isFavorite,
      isBlacklisted: item.isBlacklisted,
      tagIds: [] as string[],
      hasThumbnail: false,
      ...overrides
    };
  }

  /** A server that picks the video and then the second one, and reads either whole with `read`'s changes. */
  function menuServer(read: Record<string, unknown> = {}): FakeServer {
    const server = serverPicking(VIDEO_ITEM, SECOND_VIDEO);
    server.on("POST", "/api/library/item", (call) => json(libraryRow(call.body?.id === SECOND_VIDEO.itemId ? SECOND_VIDEO : VIDEO_ITEM, read)));
    return server;
  }

  /** The reads of one item whole the page asked for, by id. */
  function itemReads(server: FakeServer): string[] {
    return server.requests("POST", "/api/library/item").map((call) => call.body?.id);
  }

  /** Opens the player's menu with a right-click on `element` at `x`, `y`, once its read has landed. */
  async function openMenu(element: Element = video(), x = 120, y = 140): Promise<HTMLElement> {
    rightClick(element, x, y);
    await flush();
    const menu = contextMenuShown();
    if (!menu) {
      throw new Error("No menu opened.");
    }
    return menu;
  }

  async function pick(label: string): Promise<void> {
    await click(menuItemIn(contextMenuShown()!, label));
  }

  /** Presses `label` in the open dialog that reads `text`. */
  async function pressIn(text: string, label: string): Promise<void> {
    await click(buttonIn(dialogWith(text), label));
  }

  /** A finger lands on `target` at `x`, `y`, as a browser sends it: the pointer's press, then the touch. */
  function fingerDown(target: Element, x = 120, y = 140): void {
    fireEvent.pointerDown(target, { pointerType: "touch", pointerId: 1, isPrimary: true, button: 0, clientX: x, clientY: y });
    fireEvent.touchStart(target, { touches: [{ clientX: x, clientY: y }] });
  }

  /** The finger lifts at `x`, `y`: the pointer, then the touch, then, unless it moved, the click a browser sends after it. */
  async function fingerUp(target: Element, x = 120, y = 140, { withClick = true } = {}): Promise<void> {
    fireEvent.pointerUp(target, { pointerType: "touch", pointerId: 1, button: 0, clientX: x, clientY: y });
    fireEvent.touchEnd(target, { changedTouches: [{ clientX: x, clientY: y }] });
    if (withClick) {
      fireEvent.click(target, { clientX: x, clientY: y });
    }
    await flush();
  }

  /** A finger resting on the video at `x`, `y` until it counts as a long press, with the menu's read landed. */
  async function longPress(x = 120, y = 140): Promise<void> {
    fingerDown(video(), x, y);
    await vi.advanceTimersByTimeAsync(500);
    await flush();
  }

  /** Gives the playing video its length, as its metadata does, and gives the player a 400 px box, so a double-tap seeks. */
  async function loadVideo(seconds: number): Promise<void> {
    Object.defineProperty(video(), "duration", { configurable: true, value: seconds });
    fireEvent.loadedMetadata(video());
    fireEvent.playing(video());
    Object.defineProperty(mediaArea(), "getBoundingClientRect", { configurable: true, value: () => new DOMRect(0, 0, 400, 300) });
    await flush();
  }

  it("offers Fetch from TMDB for a playing item in a source of movies, and fetches it", async () => {
    const server = menuServer();
    server.on("GET", "/api/sources", () =>
      json([{ id: "source-1", rootPath: "/media", displayName: "Movies", isEnabled: true, mediaTypes: "all", contents: "movies" }])
    );
    server.on("POST", "/api/library/tmdb-fetch", () => json({ fetched: 1, changed: 1, failed: 0, problem: null }));
    await mountAndPlay(server);

    expect(menuLabels(await openMenu())).toEqual(new Set([...PLAYING_ITEM_ACTIONS, "Fetch from TMDB"]));
    await pick("Fetch from TMDB");

    await waitFor(() => expect(popupsShown()).toContain("Fetched 1 movie from TMDB."));
    expect(server.requests("POST", "/api/library/tmdb-fetch").map((call) => call.body)).toEqual([{ itemIds: [VIDEO_ITEM.itemId], clientId: expect.any(String) }]);
  });

  it("keeps the playing item's actions when the source list fails, offering Fetch from TMDB, and logs it", async () => {
    const server = menuServer({ playCount: 0, lastPlayedUtc: null });
    server.on("GET", "/api/sources", () => json({ error: "The library is busy." }, 503));
    await mountAndPlay(server);

    const menu = await openMenu();
    expect(menuLabels(menu)).toEqual(new Set([...PLAYING_ITEM_ACTIONS, "Fetch from TMDB"]));
    const clear = menuItemIn(menu, "Clear playback stats…");
    expect([clear.disabled, clear.title]).toEqual([true, "No playback stats to clear"]);
    await waitFor(() => expect(server.logLines()).toContain("library=menu-sources-failed"));
  });

  it("opens at a right-click on the picture, in place of the browser's menu, with the playing item's actions, leaving the picture untinted", async () => {
    stubContextMenuSize(MENU_WIDTH, MENU_HEIGHT);
    const server = menuServer();
    await mountAndPlay(server);

    expect(rightClick(video(), 120, 140)).toBe(false);
    await flush();
    const menu = contextMenuShown()!;
    expect(menu).not.toBeNull();
    expect(contextMenuPlace(MENU_WIDTH, MENU_HEIGHT)).toEqual({ left: 120, top: 140 });
    expect(menuLabels(menu)).toEqual(PLAYING_ITEM_ACTIONS);
    // Only Loop waits, for the video's length.
    expect([...menu.querySelectorAll("button")].filter((item) => item.disabled)).toEqual([menuItemIn(menu, "Loop")]);
    expect(mediaArea().classList.contains("is-menu-target")).toBe(false);
    // The playing item isn't a loaded tile, so the menu read it whole.
    expect(itemReads(server)).toEqual(["item-video"]);
  });

  it("offers Loop on a video, which turns the loop on with its markers at the video's start and end and shows its check, and off, leaving Repeat as it is", async () => {
    const server = menuServer();
    await mountAndPlay(server);
    await loadVideo(120);
    await repeatTo("Repeat one");
    video().currentTime = 60;
    const markerPlaces = () => screen.queryAllByTitle(/^Loop (start|end)$/).map((marker) => `${marker.title} ${marker.style.getPropertyValue("--at")}`);

    let loop = menuItemIn(await openMenu(), "Loop");
    expect([loop.disabled, loop.classList.contains(MENU_CHECKED_CLASS)]).toEqual([false, false]);
    await click(loop);
    expect([markerPlaces(), button("Repeat").title, video().currentTime, video().loop]).toEqual([["Loop start 0", "Loop end 1"], "Repeat one", 60, true]);

    loop = menuItemIn(await openMenu(), "Loop");
    expect(loop.classList.contains(MENU_CHECKED_CLASS)).toBe(true);
    await click(loop);
    // Repeat one repeats the whole video again once the loop is off.
    expect([markerPlaces(), button("Repeat").title, video().loop]).toEqual([[], "Repeat one", true]);
    expect(menuItemIn(await openMenu(), "Loop").classList.contains(MENU_CHECKED_CLASS)).toBe(false);
  });

  it("disables Loop with its reason while the video's length isn't known or it failed, and offers none on a photo", async () => {
    const server = menuServer();
    server.on("GET", "/api/media/item-video", () => json({ error: "Media can't be read" }, 503));
    await mountAndPlay(server);
    const loading = menuItemIn(await openMenu(), "Loop");
    expect([loading.disabled, loading.title]).toEqual([true, LOOP_LOADING_REASON]);
    await click(loading);
    expect(screen.queryAllByTitle(/^Loop (start|end)$/)).toEqual([]);

    await loadVideo(120);
    await failVideoAndItsFreshSession();
    await click(screen.getByRole("button", { name: "OK" }));
    const failed = menuItemIn(await openMenu(), "Loop");
    expect([failed.disabled, failed.title]).toEqual([true, LOOP_FAILED_REASON]);

    resetPage();
    const photoServer = serverPicking(PHOTO_ITEM);
    photoServer.on("POST", "/api/library/item", () => json(libraryRow(PHOTO_ITEM, { mediaType: 1 })));
    await mountAndPlay(photoServer);
    expect(menuLabels(await openMenu(photo())).has("Loop")).toBe(false);
  });

  it("offers Remove from favorites or Remove from the blacklist while the playing item is one, as the player's buttons do", async () => {
    const server = serverPicking({ ...VIDEO_ITEM, isFavorite: true });
    server.on("POST", "/api/library/item", () => json(libraryRow(VIDEO_ITEM, { isFavorite: true })));
    await mountAndPlay(server);
    const flagIcons = (menu: HTMLElement) => menuIcons(menu).filter((entry) => / (Add to|Remove from) (favorites|blacklist)$/.test(entry));
    expect(flagIcons(await openMenu())).toEqual(["heart_minus Remove from favorites", "thumb_down Add to blacklist"]);

    resetPage();
    const blacklisted = serverPicking({ ...VIDEO_ITEM, isBlacklisted: true });
    blacklisted.on("POST", "/api/library/item", () => json(libraryRow(VIDEO_ITEM, { isBlacklisted: true })));
    await mountAndPlay(blacklisted);
    expect(flagIcons(await openMenu())).toEqual(["heart_plus Add to favorites", "thumb_up Remove from blacklist"]);
  });

  it("opens none at a right-click on a control, the seek row, or the open rating's stars, nor with nothing playing", async () => {
    const server = menuServer();
    await mount(server);
    for (const target of [emptyState(), mediaArea()]) {
      expect(rightClick(target)).toBe(false);
      await flush();
      expect(contextMenuShown()).toBeNull();
    }

    await click(emptyState());
    await pressStar();
    expect(ratingPopover().hidden).toBe(false);
    expect(mediaArea().contains(ratingPopover())).toBe(true);
    // The stars first, since a press elsewhere closes them.
    for (const target of [popoverStars(), button("Repeat"), ratingButton(), seekRow()]) {
      rightClick(target);
      await flush();
      expect(contextMenuShown()).toBeNull();
    }
    expect(itemReads(server)).toEqual([]);
  });

  it("opens none at a right-click or a long press on the indicator while it shows the update notice", async () => {
    useFakeClock();
    const server = menuServer();
    const { store } = await mountWithServices(server, { connect: true });
    await click(emptyState());
    await flush();
    expect(video().src).toBe(VIDEO_URL);
    store.differentBuild.value = true;
    await flush();
    const notice = document.getElementById("player-indicator")!;

    rightClick(notice);
    await flush();
    expect(contextMenuShown()).toBeNull();
    fingerDown(notice);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(contextMenuShown()).toBeNull();
    await fingerUp(notice, 120, 140, { withClick: false });
    expect(itemReads(server)).toEqual([]);
  });

  it("opens at a long press with a finger on the picture, where it began, and the touch's end neither shows nor hides the controls, nor counts as a tap a next one double-taps with", async () => {
    hideControlsOnClick();
    useFakeClock();
    stubContextMenuSize(MENU_WIDTH, MENU_HEIGHT);
    const server = menuServer();
    await mountAndPlay(server);
    await loadVideo(120);
    video().currentTime = 60;
    expect(controlsShown()).toBe(true);

    fingerDown(video(), 300, 140);
    await vi.advanceTimersByTimeAsync(DEFAULT_MENU_HOLD_MS - 1);
    expect(contextMenuShown()).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    await flush();
    expect(contextMenuShown()).not.toBeNull();
    expect(contextMenuPlace(MENU_WIDTH, MENU_HEIGHT)).toEqual({ left: 300, top: 140 });
    // Chrome on Android sends `contextmenu` for a long press, which opens nothing more.
    expect(fireEvent.contextMenu(video(), { clientX: 300, clientY: 140 })).toBe(false);
    await flush();
    expect(itemReads(server)).toEqual(["item-video"]);

    await fingerUp(video(), 300, 140);
    expect([contextMenuShown() !== null, controlsShown()]).toEqual([true, true]);

    // A tap at once after it, which closes the menu, is a single tap: it seeks nothing, and hides the controls once
    // 300 ms pass.
    fingerDown(video(), 300, 140);
    await fingerUp(video(), 300, 140);
    expect(contextMenuShown()).toBeNull();
    await vi.advanceTimersByTimeAsync(DOUBLE_TAP_MS);
    expect([video().currentTime, controlsShown()]).toEqual([60, false]);
  });

  it("a finger that slides after a long press opened it plays neither the next item nor the previous one as it lifts", async () => {
    useFakeClock();
    const server = menuServer();
    await mountAndPlay(server);
    await click(button("Next"));
    expect(video().src).toBe(SECOND_VIDEO_URL);

    await longPress(200, 140);
    expect(contextMenuShown()).not.toBeNull();
    fireEvent.pointerMove(video(), { pointerType: "touch", pointerId: 1, clientX: 40, clientY: 140 });
    await fingerUp(video(), 40, 140, { withClick: false });
    expect([video().src, randomPicks(server)]).toEqual([SECOND_VIDEO_URL, 2]);

    // Its press closes the menu before, and opens another.
    await longPress(200, 140);
    expect(contextMenuShown()).not.toBeNull();
    await fingerUp(video(), 360, 140, { withClick: false });
    expect([video().src, randomPicks(server)]).toEqual([SECOND_VIDEO_URL, 2]);
  });

  it("opens none for a finger that moves 8 px before 500 ms, which still swipes, or when a second finger lands", async () => {
    useFakeClock();
    const server = menuServer();
    await mountAndPlay(server);

    fingerDown(video(), 300, 140);
    await vi.advanceTimersByTimeAsync(200);
    fireEvent.pointerMove(video(), { pointerType: "touch", pointerId: 1, clientX: 292, clientY: 140 });
    await vi.advanceTimersByTimeAsync(400);
    await flush();
    expect(contextMenuShown()).toBeNull();
    await fingerUp(video(), 200, 140, { withClick: false });
    expect(video().src).toBe(SECOND_VIDEO_URL);

    fingerDown(video(), 300, 140);
    fireEvent.pointerDown(video(), { pointerType: "touch", pointerId: 2, isPrimary: false, button: 0, clientX: 300, clientY: 200 });
    await vi.advanceTimersByTimeAsync(600);
    await flush();
    expect(contextMenuShown()).toBeNull();
    expect(itemReads(server)).toEqual([]);
  });

  it("Add to favorites and Add to blacklist send what the player's buttons send, with the same popups, and the menu follows the item's state", async () => {
    const server = menuServer();
    server.on("POST", "/api/favorite", flagAnswer);
    server.on("POST", "/api/blacklist", flagAnswer);
    const page = await mountAndPlay(server);
    const flagItems = (menu: Element) => ["Add to favorites", "Remove from favorites", "Add to blacklist", "Remove from blacklist"].filter((label) => menuLabels(menu).has(label));

    await openMenu();
    await pick("Add to favorites");
    expect(contextMenuShown()).toBeNull();
    expect(server.requests("POST", "/api/favorite").map((call) => call.body)).toEqual([{ itemId: "item-video", isFavorite: true, clientId: page.clientId() }]);
    expect(isLit("Favorite")).toBe(true);
    expect(popups()).toEqual([{ text: "Added to favorites", detail: "holiday clip" }]);
    expect(flagItems(await openMenu())).toEqual(["Remove from favorites", "Add to blacklist"]);
    await pick("Remove from favorites");
    expect(server.requests("POST", "/api/favorite")[1]!.body).toEqual({ itemId: "item-video", isFavorite: false, clientId: page.clientId() });
    expect(popups()).toEqual([{ text: "Removed from favorites", detail: "holiday clip" }]);

    await openMenu();
    await pick("Add to blacklist");
    expect(server.requests("POST", "/api/blacklist").map((call) => call.body)).toEqual([{ itemId: "item-video", isBlacklisted: true, clientId: page.clientId() }]);
    expect(isLit("Blacklist")).toBe(true);
    expect(popups()).toEqual([{ text: "Blacklisted", detail: "holiday clip" }]);
    expect(flagItems(await openMenu())).toEqual(["Add to favorites", "Remove from blacklist"]);
    await pick("Remove from blacklist");
    expect(server.requests("POST", "/api/blacklist")[1]!.body).toEqual({ itemId: "item-video", isBlacklisted: false, clientId: page.clientId() });
  });

  it("Rate… opens the rating's stars, Edit tags… the Tags tab on the playing item, and Show info the Info tab", async () => {
    const server = menuServer();
    await mountAndPlay(server);

    await openMenu();
    await pick("Rate…");
    expect(ratingPopover().hidden).toBe(false);

    await openMenu();
    await pick("Edit tags…");
    await waitFor(() => expect(isShowing("Tags")).toBe(true));
    await waitFor(() => expect(server.requests("POST", "/api/tag-editor/model").map((call) => call.body)).toContainEqual({ itemIds: ["item-video"] }));
    await closePanel();

    await openMenu();
    await pick("Show info");
    await waitFor(() => expect([panel().hidden, document.getElementById("panel-page-info")!.hidden]).toEqual([false, false]));
  });

  it("Edit metadata… opens the Info tab with Current file ready to edit, at the playing item's values", async () => {
    const server = menuServer({ title: "Holiday in Rome", releaseDate: "2019-06-01" });
    await mountAndPlay(server);

    await openMenu();
    await pick("Edit metadata…");
    await waitFor(() => expect([panel().hidden, document.getElementById("panel-page-info")!.hidden]).toEqual([false, false]));
    const editor = () => document.getElementById("info-edit-current");
    await waitFor(() => expect(editor()).not.toBeNull());
    expect([(document.getElementById("info-edit-current-title") as HTMLInputElement).value, (document.getElementById("info-edit-current-releaseDate") as HTMLInputElement).value]).toEqual([
      "Holiday in Rome",
      "2019-06-01"
    ]);
  });

  it("Clear playback stats… asks first, then clears the playing item's, and is disabled with its reason while it has none", async () => {
    const server = menuServer();
    server.on("POST", "/api/playback/clear-stats", () => json({ count: 1 }));
    await mountAndPlay(server);

    await openMenu();
    await pick("Clear playback stats…");
    expect(server.requests("POST", "/api/playback/clear-stats")).toEqual([]);
    await pressIn("Clear playback stats for 1 item?", "Clear");
    expect(server.requests("POST", "/api/playback/clear-stats").map((call) => call.body)).toEqual([{ itemIds: ["item-video"] }]);
    await waitFor(() => expect(popupsShown()).toEqual(["Cleared playback stats for 1 item."]));

    server.on("POST", "/api/library/item", () => json(libraryRow(VIDEO_ITEM, { playCount: 0, lastPlayedUtc: null })));
    const clear = menuItemIn(await openMenu(), "Clear playback stats…");
    expect([clear.disabled, clear.title]).toEqual([true, "No playback stats to clear"]);
  });

  it("Delete file… asks for the control token from another machine, then to confirm, deletes the playing item's file, and moves on to the next item", async () => {
    const server = menuServer();
    serveControlFromAnotherMachine(server);
    server.on("POST", "/api/library/delete-files", () => json({ deletedCount: 1, failedItemIds: [] }));
    await mountAndPlay(server);

    await openMenu();
    await pick("Delete file…");
    expect(findDialog("Control token")).not.toBeNull();
    expect(findDialog(DELETE_ONE)).toBeNull();
    await typeToken(CONTROL_TOKEN);
    await click(continueButton());
    expect(server.requests("POST", "/control/pair").map((call) => call.body)).toEqual([{ token: CONTROL_TOKEN }]);
    expect(server.requests("POST", "/api/library/delete-files")).toEqual([]);
    expect(video().src).toBe(VIDEO_URL);

    await pressIn(DELETE_ONE, "Delete 1 File");
    expect(server.requests("POST", "/api/library/delete-files").map((call) => call.body)).toEqual([{ itemIds: ["item-video"] }]);
    await waitFor(() => expect(video().src).toBe(SECOND_VIDEO_URL));
    expect(randomPicks(server)).toBe(2);
  });

  it("Copy title, Copy name, and Copy path copy the playing item's shown name, file name, and path, and say so with its name", async () => {
    const writeText = stubClipboard();
    await mountAndPlay(menuServer());

    await openMenu();
    await pick("Copy path");
    expect(writeText.mock.calls).toEqual([[VIDEO_ITEM.id]]);
    await waitFor(() => expect(popups()).toEqual([{ text: "Path copied.", detail: "holiday clip.mp4" }]));

    await openMenu();
    await pick("Copy name");
    expect(writeText.mock.calls.at(-1)).toEqual(["holiday clip.mp4"]);
    await waitFor(() => expect(popups()).toEqual([{ text: "Name copied.", detail: "holiday clip.mp4" }]));

    // An untitled item's shown name is its file's name without the extension.
    await openMenu();
    await pick("Copy title");
    expect(writeText.mock.calls.at(-1)).toEqual(["holiday clip"]);
    await waitFor(() => expect(popups().map(({ detail }) => detail)).toEqual(["holiday clip"]));
  });

  it("after a resync for a moved folder, Copy path in the player's and the header's menus copies the playing item's new path, and its video plays on", async () => {
    const writeText = stubClipboard();
    const moved = "/mnt/new-drive/holiday clip.mp4";
    const freshUrl = "/api/media/item-video?token=fresh";
    const server = menuServer();
    const page = await mountAndPlay(server);

    server.on("POST", "/api/library/item", () => json(libraryRow(VIDEO_ITEM, { fullPath: moved })));
    page.stream().emit("resyncRequired", 3, { reason: "sourceMoved", lastEventId: 2, currentRevision: 3 });
    await flush();

    await openMenu();
    await pick("Copy path");
    expect(writeText.mock.calls.at(-1)).toEqual([moved]);
    await openMenu(document.getElementById("now-playing-name")!);
    await pick("Copy path");
    expect(writeText.mock.calls.at(-1)).toEqual([moved]);

    // Its old stream fails once the file has moved, and it plays on from a fresh session's as the same item's play.
    server.onSession("item-video", () => sessionAnswer({ ...VIDEO_ITEM, id: moved }, freshUrl));
    stubElementProperty(video(), "duration", 65);
    video().currentTime = 40;
    fireEvent.error(video());
    await flush();
    expect(video().src).toBe(`${API_BASE_URL}${freshUrl}`);
    expect(openNotices()).toEqual([]);
  });

  it("Show in File Manager shows while the server lists it, and opens the server's file manager at the playing item", async () => {
    const server = menuServer();
    server.on("GET", "/api/version", () => json({ ...VERSION_ANSWER, capabilities: ["api.showInFileManager"] }));
    server.on("POST", "/api/show-in-file-manager/item-video", () => status(204));
    mountPage({ server });
    await pageReady(server);
    await click(emptyState());

    const menu = await openMenu();
    expect(menuLabels(menu).has("Show in File Manager")).toBe(true);
    await pick("Show in File Manager");
    expect(server.requests("POST", "/api/show-in-file-manager/item-video")).toHaveLength(1);
    await waitFor(() => expect(popups()).toEqual([{ text: "Opened in the file manager.", detail: "holiday clip.mp4" }]));
  });

  it("closes when another item plays, and one still reading the item opens none once another plays", async () => {
    const server = menuServer();
    await mountAndPlay(server);

    await openMenu();
    // A click alone, with no press before it to close the menu.
    await click(button("Next"));
    expect(video().src).toBe(SECOND_VIDEO_URL);
    expect(contextMenuShown()).toBeNull();

    let release = () => {};
    server.on("POST", "/api/library/item", () => new Promise<Response>((resolve) => (release = () => resolve(json(libraryRow(SECOND_VIDEO))))));
    rightClick(video());
    await flush();
    expect(itemReads(server).at(-1)).toBe("item-video-2");
    await click(button("Previous"));
    expect(video().src).toBe(VIDEO_URL);
    release();
    await flush();
    expect(contextMenuShown()).toBeNull();
  });

  it("opens none when the server answers the item's read with 401", async () => {
    const server = menuServer();
    server.on("POST", "/api/library/item", () => status(401));
    await mountAndPlay(server);

    rightClick(video());
    await flush();
    expect(itemReads(server)).toEqual(["item-video"]);
    expect(contextMenuShown()).toBeNull();
  });

  it.each([
    [503, "The library is busy."],
    [404, FILE_NOT_IN_LIBRARY]
  ])("opens with Clear playback stats… enabled, Fetch from TMDB, and without Edit metadata… when the item's read answers %i, and logs it", async (answered, reason) => {
    const server = menuServer();
    server.on("POST", "/api/library/item", () => json({ error: reason }, answered));
    await mountAndPlay(server);

    const menu = await openMenu();
    // Edit metadata… starts at the item's values, so it waits for a read that works; whether the item is in a source of
    // movies is unknown, so Fetch from TMDB shows.
    expect(menuLabels(menu)).toEqual(new Set([...[...PLAYING_ITEM_ACTIONS].filter((label) => label !== "Edit metadata…"), "Fetch from TMDB"]));
    expect(menuItemIn(menu, "Clear playback stats…").disabled).toBe(false);
    await waitFor(() => expect(server.logLines()).toContain(`library=item-read-failed status=${answered}`));
    expect(openNotices()).toEqual([]);
  });

  describe("a delete that removes the playing item", () => {
    /**
     * Mounts the page with the playing video and another item as loaded tiles, plays the video, and shows the Library
     * tab, answering a delete with `failedItemIds`.
     */
    async function playWithTiles(failedItemIds: string[] = []): Promise<FakeServer> {
      stubLayoutSize();
      const server = menuServer();
      const rows = [libraryRow(VIDEO_ITEM), libraryRow({ ...SECOND_VIDEO, itemId: OTHER_ROW_ID, fileName: "other.mp4" })];
      server.on("POST", "/api/library/query", () => json({ items: rows, totalCount: rows.length, searchBaselineCount: rows.length }));
      server.on("POST", "/api/library/query-ids", () => json({ ids: rows.map((row) => row.id) }));
      server.on("GET", "/control/access", () => status(204));
      server.on("POST", "/api/library/delete-files", (call) => json({ deletedCount: call.body.itemIds.length - failedItemIds.length, failedItemIds }));
      mountPage({ server });
      await pageReady(server);
      await click(emptyState());
      await openPanel("Library");
      await waitFor(() => expect(tile("item-video")).not.toBeNull());
      return server;
    }

    function tile(itemId: string): HTMLElement | null {
      return overlay("library-overlay").querySelector(`.tile-grid-tile[data-item-id="${itemId}"]`);
    }

    async function deleteFromTileMenu(itemId: string): Promise<void> {
      rightClick(tile(itemId)!);
      await flush();
      await pick("Delete file…");
      await pressIn(DELETE_ONE, "Delete 1 File");
    }

    it("moves on to the next item from a tile's menu", async () => {
      const server = await playWithTiles();
      await deleteFromTileMenu("item-video");
      expect(server.requests("POST", "/api/library/delete-files").map((call) => call.body)).toEqual([{ itemIds: ["item-video"] }]);
      await waitFor(() => expect(video().src).toBe(SECOND_VIDEO_URL));
      // The tile is loaded, so the menu asked the server nothing about it.
      expect(itemReads(server)).toEqual([]);
    });

    it("moves on to the next item from Selection actions", async () => {
      const server = await playWithTiles();
      await click(within(tile("item-video")!).getByTitle("Select"));
      await click(within(document.getElementById("library-selection-bar")!).getByRole("button", { name: "Selection actions", hidden: true }));
      await click(menuItemIn(document.getElementById("library-selection-menu")!, "Delete file…"));
      await pressIn(DELETE_ONE, "Delete 1 File");
      expect(server.requests("POST", "/api/library/delete-files").map((call) => call.body)).toEqual([{ itemIds: ["item-video"] }]);
      await waitFor(() => expect(video().src).toBe(SECOND_VIDEO_URL));
    });

    it("keeps playing after a delete of another item, or one whose file the server kept", async () => {
      const server = await playWithTiles();
      await deleteFromTileMenu(OTHER_ROW_ID);
      expect(server.requests("POST", "/api/library/delete-files").map((call) => call.body)).toEqual([{ itemIds: [OTHER_ROW_ID] }]);
      await settle();
      expect([video().src, randomPicks(server)]).toEqual([VIDEO_URL, 1]);

      resetPage();
      const kept = await playWithTiles(["item-video"]);
      await deleteFromTileMenu("item-video");
      await waitFor(() => expect(openNotices()).toEqual(["1 file couldn't be deleted, so its item stays in the library."]));
      await settle();
      expect([video().src, randomPicks(kept)]).toEqual([VIDEO_URL, 1]);
    });
  });

  describe("with Hide player controls on Timeout", () => {
    async function pass(ms: number): Promise<void> {
      await vi.advanceTimersByTimeAsync(ms);
    }

    it("keeps the controls shown while it's open, and its close starts their countdown again", async () => {
      useFakeClock();
      await mountAndPlay(menuServer());
      await pass(2000);
      expect(controlsShown()).toBe(true);

      await openMenu();
      await pass(10000);
      expect(controlsShown()).toBe(true);
      // A press outside it closes it; a press there is no activity of its own.
      fireEvent.pointerDown(document.body, { pointerType: "mouse", button: 0 });
      await flush();
      expect(contextMenuShown()).toBeNull();
      await pass(2900);
      expect(controlsShown()).toBe(true);
      await pass(100);
      expect(controlsShown()).toBe(false);
    });

    it("leaves hidden controls hidden while a long press keeps it open", async () => {
      useFakeClock();
      await mountAndPlay(menuServer());
      fireEvent.loadedMetadata(video());
      await pass(3000);
      expect(controlsShown()).toBe(false);

      await longPress();
      await fingerUp(video());
      expect(contextMenuShown()).not.toBeNull();
      expect(controlsShown()).toBe(false);
      await pass(10000);
      expect([contextMenuShown() !== null, controlsShown()]).toEqual([true, false]);
    });

    it("leaves hidden controls hidden when it closes on its own as autoplay moves on, and shows them when the user closes it", async () => {
      useFakeClock();
      localStorage.setItem("rr_device.player.autoplay", JSON.stringify(true));
      await mountAndPlay(menuServer());
      await pass(3000);
      expect(controlsShown()).toBe(false);

      await longPress();
      await fingerUp(video());
      expect([contextMenuShown() !== null, controlsShown()]).toEqual([true, false]);
      fireEvent.ended(video());
      await flush();
      expect(video().src).toBe(SECOND_VIDEO_URL);
      expect([contextMenuShown(), controlsShown()]).toEqual([null, false]);

      // A press outside it is the user's close, which shows them; a press there is no activity of its own.
      await longPress();
      await fingerUp(video());
      fireEvent.pointerDown(document.body, { pointerType: "mouse", button: 0 });
      await flush();
      expect([contextMenuShown(), controlsShown()]).toEqual([null, true]);
    });
  });
});

/** Picks Stop in the player's menu, opened with a right-click on the picture. */
async function stopFromMenu(target: Element = video()): Promise<void> {
  rightClick(target, 120, 140);
  await flush();
  await click(menuItemIn(contextMenuShown()!, "Stop"));
}

describe("Stop", () => {
  function loopMarkers(): string[] {
    return screen.queryAllByTitle(/^Loop (start|end)$/).map((marker) => marker.title);
  }

  it("puts the player back to Tap to play…, with no item, loop, or Loading…, keeping the queue but not its place, counting no play, and Next then plays its first entry", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const server = serverPicking(VIDEO_ITEM, SECOND_VIDEO, PHOTO_ITEM);
    const { store } = await mountWithServices(server);
    await click(emptyState());
    await click(button("Next"));
    Object.defineProperty(video(), "duration", { configurable: true, value: 125 });
    fireEvent.loadedMetadata(video());
    fireEvent.playing(video());
    video().currentTime = 25;
    fireEvent.keyDown(document.body, { key: "i" });
    fireEvent.keyUp(document.body, { key: "i" });
    await flush();
    expect(loopMarkers()).toEqual(["Loop start", "Loop end"]);
    const counted = playRecords(server);

    await stopFromMenu();
    await vi.advanceTimersByTimeAsync(1_000);

    expect(emptyState().style.display).not.toBe("none");
    expect([video().style.display, video().paused]).toEqual(["none", true]);
    expect([store.current.value, queuedIds(store), store.queueIndex.value]).toEqual([null, [VIDEO_ITEM.itemId, SECOND_VIDEO.itemId], -1]);
    expect([loopMarkers(), timeDisplay(), iconOf("Play/Pause"), indicatorState()]).toEqual([[], "0:00 / 0:00", "play_arrow", null]);
    expect(playRecords(server)).toBe(counted);
    expect(server.logLines()).toContain("playback=stop attempt=2 hasCurrent=true");

    await click(button("Next"));
    expect([store.current.value?.itemId, video().src, store.queueIndex.value, randomPicks(server)]).toEqual([VIDEO_ITEM.itemId, VIDEO_URL, 0, 2]);
    expect(queuedIds(store)).toEqual([VIDEO_ITEM.itemId, SECOND_VIDEO.itemId]);
  });

  it("forgets the queue's place: Previous then plays nothing, and a tap on Tap to play… and Play each start its first entry", async () => {
    const server = serverPicking(VIDEO_ITEM, SECOND_VIDEO, PHOTO_ITEM);
    const { store } = await mountWithServices(server);
    await click(emptyState());
    await click(button("Next"));
    expect([video().src, store.queueIndex.value]).toEqual([SECOND_VIDEO_URL, 1]);

    await stopFromMenu();
    const starts = server.sessionStarts(SECOND_VIDEO.itemId).length;
    await click(button("Previous"));
    expect([store.current.value, store.queueIndex.value, emptyState().style.display]).toEqual([null, -1, ""]);
    expect(server.sessionStarts(SECOND_VIDEO.itemId)).toHaveLength(starts);

    await click(emptyState());
    expect([store.current.value?.itemId, video().src, store.queueIndex.value]).toEqual([VIDEO_ITEM.itemId, VIDEO_URL, 0]);

    await click(button("Next"));
    await stopFromMenu();
    await click(button("Play/Pause"));
    expect([store.current.value?.itemId, video().src, store.queueIndex.value, randomPicks(server)]).toEqual([VIDEO_ITEM.itemId, VIDEO_URL, 0, 2]);
    expect(queuedIds(store)).toEqual([VIDEO_ITEM.itemId, SECOND_VIDEO.itemId]);
  });

  it("ends a photo's timer, so Autoplay moves on to nothing", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const server = serverPicking(PHOTO_ITEM, VIDEO_ITEM);
    await mount(server);
    await click(button("Autoplay"));
    await click(emptyState());

    await stopFromMenu(photo());
    await vi.advanceTimersByTimeAsync(20_000);

    expect(randomPicks(server)).toBe(1);
    expect([photo().style.display, emptyState().style.display]).toEqual(["none", ""]);
  });

  it("plays nothing for a random pick answered after it, and Play then starts the queue's first entry", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const server = serverPicking(VIDEO_ITEM);
    const { store } = await mountWithServices(server);
    await click(emptyState());
    const held: Array<() => void> = [];
    server.on("POST", "/api/random", () => new Promise<Response>((resolve) => held.push(() => resolve(randomAnswer(SECOND_VIDEO)))));
    await click(button("Next"));
    await vi.advanceTimersByTimeAsync(500);
    expect(indicatorState()).toBe("loading");

    await stopFromMenu();
    expect(indicatorState()).toBeNull();
    held.splice(0).forEach((answer) => answer());
    await flush();

    expect([store.current.value, video().style.display, emptyState().style.display]).toEqual([null, "none", ""]);
    await click(button("Play/Pause"));
    expect([store.current.value?.itemId, video().src, randomPicks(server), queuedIds(store)]).toEqual([VIDEO_ITEM.itemId, VIDEO_URL, 2, [VIDEO_ITEM.itemId]]);
  });

  it("starts the queue's first entry for Play while a pick from before it still waits, and plays nothing for that pick's answer", async () => {
    const server = serverPicking(VIDEO_ITEM);
    const { store } = await mountWithServices(server);
    await click(emptyState());
    const held: Array<() => void> = [];
    server.on("POST", "/api/random", () => new Promise<Response>((resolve) => held.push(() => resolve(randomAnswer(SECOND_VIDEO)))));
    await click(button("Next"));
    await stopFromMenu();

    await click(button("Play/Pause"));
    expect([store.current.value?.itemId, video().src, randomPicks(server)]).toEqual([VIDEO_ITEM.itemId, VIDEO_URL, 2]);
    held.splice(0).forEach((answer) => answer());
    await flush();
    expect([store.current.value?.itemId, video().src, queuedIds(store)]).toEqual([VIDEO_ITEM.itemId, VIDEO_URL, [VIDEO_ITEM.itemId]]);
  });

  it("plays nothing for a queue step answered after it", async () => {
    const server = serverPicking(VIDEO_ITEM, SECOND_VIDEO);
    const { store } = await mountWithServices(server);
    await click(emptyState());
    await click(button("Next"));
    const held: Array<() => void> = [];
    server.onSession("item-video", () => new Promise<Response>((resolve) => held.push(() => resolve(sessionAnswer(VIDEO_ITEM)))));
    await click(button("Previous"));
    expect(held).toHaveLength(1);

    await stopFromMenu();
    held.splice(0).forEach((answer) => answer());
    await flush();

    expect([store.current.value, video().src === VIDEO_URL, video().style.display, emptyState().style.display]).toEqual([null, false, "none", ""]);
    // Stop forgets the place, so Play starts the queue's first entry, the one it stepped back to.
    expect(store.queueIndex.value).toBe(-1);
    server.onSession("item-video", () => sessionAnswer(VIDEO_ITEM));
    await click(button("Play/Pause"));
    await waitFor(() => expect(video().src).toBe(VIDEO_URL));
  });
});

describe("a reload", () => {
  /** Reloads the page in the same tab: the page goes, as `pagehide` says, and mounts again, with the tab's session storage. */
  async function reload(page: MountedPage, server: FakeServer): Promise<MountedPage> {
    window.dispatchEvent(new Event("pagehide"));
    page.unmount();
    const next = mountPage({ server });
    for (let round = 0; round < 5; round++) {
      await flush();
    }
    return next;
  }

  /** The session starts for `itemId` after its random pick's own: these tests play it by one pick first, so each is a reopen's. */
  function reopenRequests(server: FakeServer, itemId: string): number {
    return server.sessionStarts(itemId).length - 1;
  }

  /** Gives the playing video its length, as its metadata does. */
  function loadLength(seconds: number): void {
    Object.defineProperty(video(), "duration", { configurable: true, value: seconds });
    fireEvent.loadedMetadata(video());
  }

  it("reopens a playing video whose play has counted at its place, playing, recording no play even in its end window, in its place in the queue", async () => {
    const server = serverPicking(VIDEO_ITEM, SECOND_VIDEO);
    const page = await mountAndPlay(server);
    loadLength(125);
    fireEvent.playing(video());
    await playIntoEndWindow();
    expect(playRecords(server)).toBe(1);
    video().currentTime = 42;
    await flush();

    await reload(page, server);
    await waitFor(() => expect(video().src).toBe(VIDEO_URL));
    loadLength(125);
    fireEvent.playing(video());
    await flush();

    expect([video().currentTime, video().paused, video().style.display]).toEqual([42, false, "block"]);
    expect([reopenRequests(server, VIDEO_ITEM.itemId), playRecords(server), randomPicks(server)]).toEqual([1, 1, 1]);
    expect(document.getElementById("now-playing-name")!.textContent).toBe("holiday clip");
    expect(server.logLines()).toContain("playback=reopen attempt=0 hasCurrent=false mediaType=video");
    await playIntoEndWindow();
    expect(playRecords(server)).toBe(1);
    // The reopened video is the queue's only entry: Next picks, and Previous goes back to it.
    await click(button("Next"));
    expect(video().src).toBe(SECOND_VIDEO_URL);
    await click(button("Previous"));
    expect(video().src).toBe(VIDEO_URL);
  });

  it("restores the queue, reopening the playing entry in its place, so Next plays the entry after it", async () => {
    const server = serverPicking(VIDEO_ITEM, SECOND_VIDEO, PHOTO_ITEM);
    const page = await mountAndPlay(server);
    await click(button("Next"));
    await click(button("Previous"));
    expect(video().src).toBe(VIDEO_URL);
    // The picks' thumbnails were read as they joined; the restore reads the queue's items after them.
    const read = server.requests("POST", "/api/library/items").length;

    await reload(page, server);
    await waitFor(() => expect(video().src).toBe(VIDEO_URL));
    expect(server.requests("POST", "/api/library/items").slice(read).map((call) => call.body)).toEqual([{ itemIds: [VIDEO_ITEM.itemId, SECOND_VIDEO.itemId] }]);

    // The entry after it plays, with no pick, and Previous goes back to it.
    await click(button("Next"));
    expect([video().src, randomPicks(server)]).toEqual([SECOND_VIDEO_URL, 2]);
    await click(button("Previous"));
    expect(video().src).toBe(VIDEO_URL);
  });

  it("restores the queue, not started, with nothing playing after a reload while stopped, leaving out an item that left the library", async () => {
    const server = serverPicking(VIDEO_ITEM, SECOND_VIDEO, PHOTO_ITEM);
    const page = await mountAndPlay(server);
    await click(button("Next"));
    await click(button("Next"));
    await stopFromMenu(photo());
    server.on("POST", "/api/library/items", () => json({ items: [VIDEO_ITEM, PHOTO_ITEM].map((item) => testItemResponse({ id: item.itemId, mediaType: item === PHOTO_ITEM ? 1 : 0 })) }));
    // The picks' thumbnails were read as they joined; the restore reads the queue's items after them.
    const read = server.requests("POST", "/api/library/items").length;

    await reload(page, server);
    await waitFor(() => expect(server.requests("POST", "/api/library/items").slice(read)).toHaveLength(1));
    await flush();
    expect([emptyState().style.display, video().style.display, photo().style.display]).toEqual(["", "none", "none"]);

    // Previous has nothing before the queue's start; Play starts its first entry, and Next the one after it, the item that
    // left gone from between them.
    const starts = server.sessionStarts(PHOTO_ITEM.itemId).length;
    await click(button("Previous"));
    expect([emptyState().style.display, server.sessionStarts(PHOTO_ITEM.itemId).length]).toEqual(["", starts]);
    await click(button("Play/Pause"));
    expect(video().src).toBe(VIDEO_URL);
    await click(button("Next"));
    expect([photo().src, randomPicks(server)]).toEqual([PHOTO_URL, 3]);
  });

  it("reopens a playing video whose play hasn't counted, recording its one play once it reaches its end window", async () => {
    const server = serverPicking(VIDEO_ITEM);
    const page = await mountAndPlay(server);
    loadLength(125);
    fireEvent.playing(video());
    video().currentTime = 42;
    fireEvent.timeUpdate(video());
    await flush();
    expect(playRecords(server)).toBe(0);

    await reload(page, server);
    await waitFor(() => expect(video().src).toBe(VIDEO_URL));
    loadLength(125);
    fireEvent.playing(video());
    await flush();
    expect([video().currentTime, reopenRequests(server, VIDEO_ITEM.itemId), playRecords(server)]).toEqual([42, 1, 0]);

    await playIntoEndWindow();
    expect(server.requests("POST", "/api/record-playback").map((call) => call.body.itemId)).toEqual([VIDEO_ITEM.itemId]);
    // It counts once, however long it plays on in its end window.
    await playIntoEndWindow();
    expect(playRecords(server)).toBe(1);
  });

  it("settles the playing video's place on the server as the page goes and as its tab hides", async () => {
    const setHidden = stubTabHidden(false);
    const server = serverPicking(VIDEO_ITEM);
    const page = await mountAndPlay(server);
    loadLength(3600);
    fireEvent.playing(video());
    video().currentTime = 600;
    const settled = () =>
      server
        .requests("POST", "/api/resume/save")
        .filter((call) => call.body.settles)
        .map((call) => [call.body.itemId, call.body.positionSeconds]);

    setHidden(true);
    document.dispatchEvent(new Event("visibilitychange"));
    setHidden(false);
    await flush();
    expect(settled()).toEqual([[VIDEO_ITEM.itemId, 600]]);

    video().currentTime = 660;
    await reload(page, server);

    expect(settled()).toEqual([
      [VIDEO_ITEM.itemId, 600],
      [VIDEO_ITEM.itemId, 660]
    ]);
  });

  it("reopens a paused video paused at its place, without holding Loading…", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const server = serverPicking(VIDEO_ITEM);
    const page = await mountAndPlay(server);
    loadLength(125);
    video().currentTime = 30;
    await click(button("Play/Pause"));
    expect(video().paused).toBe(true);

    await reload(page, server);
    expect(video().src).toBe(VIDEO_URL);
    loadLength(125);
    await vi.advanceTimersByTimeAsync(1_000);

    expect([video().currentTime, video().paused, iconOf("Play/Pause"), indicatorState()]).toEqual([30, true, "play_arrow", null]);
    await click(button("Play/Pause"));
    expect(video().paused).toBe(false);
  });

  it("reopens a photo whose play has counted, recording no play once it has shown for Advance after again", async () => {
    useFakeClock();
    const server = serverPicking(PHOTO_ITEM);
    const page = await mountAndPlay(server);
    expect(photo().src).toBe(PHOTO_URL);
    fireEvent.load(photo());
    await flush();
    expect(playRecords(server)).toBe(0);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(playRecords(server)).toBe(1);

    await reload(page, server);

    await waitFor(() => expect(photo().src).toBe(PHOTO_URL));
    fireEvent.load(photo());
    await vi.advanceTimersByTimeAsync(10_000);
    expect([photo().style.display, reopenRequests(server, PHOTO_ITEM.itemId), playRecords(server)]).toEqual(["block", 1, 1]);
  });

  it("opens empty after Stop, and with nothing playing", async () => {
    const server = serverPicking(VIDEO_ITEM);
    const page = await mountAndPlay(server);
    const reopened = await reload(page, server);
    await waitFor(() => expect(video().src).toBe(VIDEO_URL));
    rightClick(video(), 120, 140);
    await flush();
    await click(menuItemIn(contextMenuShown()!, "Stop"));

    const stopped = await reload(reopened, server);
    expect([emptyState().style.display, reopenRequests(server, VIDEO_ITEM.itemId)]).toEqual(["", 1]);

    await reload(stopped, server);
    expect([emptyState().style.display, reopenRequests(server, VIDEO_ITEM.itemId)]).toEqual(["", 1]);
  });

  it("leaves the player empty, with a line and no notice, for an item that can't be reopened", async () => {
    const server = serverPicking(VIDEO_ITEM);
    const page = await mountAndPlay(server);
    server.onSession(VIDEO_ITEM.itemId, () => json({ error: "The file is no longer in the library." }, 404));

    await reload(page, server);

    await waitFor(() => expect(server.logLines()).toContain("playback=reopen-failed attempt=0 hasCurrent=false statusCode=404"));
    expect([emptyState().style.display, video().style.display, openNotices()]).toEqual(["", "none", []]);
  });

  it("empties the player without a notice when the reopened video fails before it plays", async () => {
    const server = serverPicking(VIDEO_ITEM);
    server.on("GET", "/api/media/item-video", () => status(404));
    const page = await mountAndPlay(server);
    const held: Array<() => void> = [];
    server.onSession(VIDEO_ITEM.itemId, () => new Promise<Response>((resolve) => held.push(() => resolve(sessionAnswer(VIDEO_ITEM)))));

    await reload(page, server);
    await waitFor(() => expect(held).toHaveLength(1));
    // A source that fails never plays, though happy-dom's play() fires playing at once.
    video().play = async () => {};
    held.splice(0).forEach((answer) => answer());
    await waitFor(() => expect(video().src).toBe(VIDEO_URL));
    // Its fresh session's stream, which a 404 for a stream not renewed asks for, fails too.
    server.onSession(VIDEO_ITEM.itemId, () => sessionAnswer(VIDEO_ITEM));
    fireEvent.error(video());
    await waitFor(() => expect(reopenRequests(server, VIDEO_ITEM.itemId)).toBe(2));
    await flush();
    fireEvent.error(video());

    await waitFor(() => expect(server.logLines()).toContain("playback=reopen-failed attempt=1 hasCurrent=true failure=missing"));
    expect([emptyState().style.display, video().style.display, openNotices(), popups()]).toEqual(["", "none", [], []]);
  });

  it("holds a video Auto-Pause held behind the overlay panel the reload opens again, and plays it as the panel closes", async () => {
    setViewport(PHONE_VIEWPORT);
    const server = serverPicking(VIDEO_ITEM);
    const page = await mountAndPlay(server);
    await openPanel("Library");
    expect(video().paused).toBe(true);

    await reload(page, server);
    await waitFor(() => expect(video().src).toBe(VIDEO_URL));
    expect([isShowing("Library"), video().paused]).toEqual([true, true]);

    await closePanel();
    expect(video().paused).toBe(false);
  });

  it("holds a photo's timer Auto-Pause held behind the overlay panel the reload opens again, and runs it as the panel closes", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    setViewport(PHONE_VIEWPORT);
    const server = serverPicking(PHOTO_ITEM, VIDEO_ITEM);
    const page = await mount(server);
    await click(button("Autoplay"));
    await click(emptyState());
    await openPanel("Library");

    await reload(page, server);
    expect([photo().src, isShowing("Library")]).toEqual([PHOTO_URL, true]);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(randomPicks(server)).toBe(1);

    await closePanel();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(randomPicks(server)).toBe(2);
  });

  it("reads its place once, so a page the browser restores without going reopens nothing older", async () => {
    const server = serverPicking(VIDEO_ITEM);
    const page = await mountAndPlay(server);
    const reopened = await reload(page, server);
    await waitFor(() => expect(video().src).toBe(VIDEO_URL));
    expect(sessionStorage.getItem(RELOAD_PLACE_KEY)).toBeNull();

    // The browser discards the page without its pagehide, and restores the tab later.
    reopened.unmount();
    mountPage({ server });
    for (let round = 0; round < 5; round++) {
      await flush();
    }

    expect([emptyState().style.display, reopenRequests(server, VIDEO_ITEM.itemId)]).toEqual(["", 1]);
  });

  it("keeps its place as its tab hides, so a page the browser restores without going reopens it", async () => {
    const setHidden = stubTabHidden(false);
    const server = serverPicking(VIDEO_ITEM);
    const page = await mountAndPlay(server);
    loadLength(125);
    video().currentTime = 42;
    setHidden(true);
    document.dispatchEvent(new Event("visibilitychange"));

    // The browser discards the hidden page without its pagehide, and restores the tab later.
    page.unmount();
    setHidden(false);
    mountPage({ server });
    await waitFor(() => expect(video().src).toBe(VIDEO_URL));
    loadLength(125);
    await flush();

    expect([video().currentTime, reopenRequests(server, VIDEO_ITEM.itemId)]).toEqual([42, 1]);
  });

  /** Holds the reopen's session starts for the video until the test answers them, and answers the ones held. */
  function holdReopens(server: FakeServer): () => void {
    const held: Array<() => void> = [];
    server.onSession(VIDEO_ITEM.itemId, () => new Promise<Response>((resolve) => held.push(() => resolve(sessionAnswer(VIDEO_ITEM)))));
    return () => held.splice(0).forEach((answer) => answer());
  }

  it("keeps the place through a second reload before the reopen answers, and the next page reopens it there", async () => {
    const server = serverPicking(VIDEO_ITEM);
    const page = await mountAndPlay(server);
    loadLength(125);
    fireEvent.playing(video());
    video().currentTime = 42;
    await flush();
    const answerReopens = holdReopens(server);

    const second = await reload(page, server);
    await waitFor(() => expect(reopenRequests(server, VIDEO_ITEM.itemId)).toBe(1));
    await reload(second, server);
    await waitFor(() => expect(reopenRequests(server, VIDEO_ITEM.itemId)).toBe(2));
    answerReopens();
    await waitFor(() => expect(video().src).toBe(VIDEO_URL));
    loadLength(125);
    await flush();

    expect([video().currentTime, video().paused]).toEqual([42, false]);
  });

  it("keeps a place Auto-Pause held through a second reload before the reopen answers, held behind the overlay panel", async () => {
    setViewport(PHONE_VIEWPORT);
    const server = serverPicking(VIDEO_ITEM);
    const page = await mountAndPlay(server);
    await openPanel("Library");
    expect(video().paused).toBe(true);
    const answerReopens = holdReopens(server);

    const second = await reload(page, server);
    await waitFor(() => expect(reopenRequests(server, VIDEO_ITEM.itemId)).toBe(1));
    await reload(second, server);
    await waitFor(() => expect(reopenRequests(server, VIDEO_ITEM.itemId)).toBe(2));
    answerReopens();
    await waitFor(() => expect(video().src).toBe(VIDEO_URL));
    expect([isShowing("Library"), video().paused]).toEqual([true, true]);

    await closePanel();
    expect(video().paused).toBe(false);
  });

  it("gives way to a play the user starts before it answers", async () => {
    const server = serverPicking(VIDEO_ITEM, SECOND_VIDEO);
    const page = await mountAndPlay(server);
    const held: Array<() => void> = [];
    server.onSession(VIDEO_ITEM.itemId, () => new Promise<Response>((resolve) => held.push(() => resolve(sessionAnswer(VIDEO_ITEM)))));

    await reload(page, server);
    await waitFor(() => expect(held).toHaveLength(1));
    await click(emptyState());
    expect(video().src).toBe(SECOND_VIDEO_URL);
    held.splice(0).forEach((answer) => answer());
    await flush();

    expect(video().src).toBe(SECOND_VIDEO_URL);
    expect(server.logLines()).toContain("playback=reopen-stale attempt=1 hasCurrent=true");
  });
});
