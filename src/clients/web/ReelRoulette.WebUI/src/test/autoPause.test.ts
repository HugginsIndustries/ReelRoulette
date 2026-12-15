import { signal } from "@preact/signals";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createPanelHost } from "../panel/panelHost";
import { firstLayout, type PanelLayout } from "../panel/panelLayout";
import { createAudioStage } from "../playback/audioStage";
import { COMPRESSION_PRESETS } from "../playback/compression";
import { autoPauseWants, createAutoPause, type AutoPauseMode } from "../playback/autoPause";
import { createPlayer, type PlayerElements } from "../playback/player";
import { createQueueFull } from "../queue/queueFull";
import { createAppApi } from "../state/appApi";
import { createAppStore, type PlayingItem } from "../state/appStore";
import { createDeviceStore } from "../state/deviceStore";
import { memoryStorage } from "./memoryStorage";
import type { ServerConnection } from "../state/serverConnection";
import { enterProfile, LOADED_PROFILE, profileValues } from "./profileFixtures";
import { randomAnswer } from "./randomAnswer";
import { pickedItem, progressive, sessionAnswer } from "./sessionAnswer";

const VIDEO: PlayingItem = {
  id: "/media/clip.mp4",
  itemId: "item-video",
  fileName: "clip.mp4",
  mediaType: "video",
  durationSeconds: 65,
  stream: progressive("/api/media/item-video?token=t"),
  isFavorite: false,
  isBlacklisted: false,
  rating: null,
  resumePosition: null
};

const PHOTO: PlayingItem = {
  ...VIDEO,
  id: "/media/beach.jpg",
  itemId: "item-photo",
  fileName: "beach.jpg",
  mediaType: "photo",
  durationSeconds: null,
  stream: progressive("/api/media/item-photo?token=t")
};

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } });
}

/** Desktop and phone widths, and a phone on its side, where the panel is the overlay at any width. */
const DESKTOP = { width: 1024, height: 768, coarse: false };
const PHONE = { width: 390, height: 844, coarse: true };
const PHONE_ON_ITS_SIDE = { width: 844, height: 390, coarse: true };

type Size = typeof DESKTOP;

/** A window whose size and pointer a test sets, telling the panel host as a resize would. */
function fakeViewport(size: Size) {
  const listeners = new Set<() => void>();
  const viewport = {
    size,
    width: () => viewport.size.width,
    height: () => viewport.size.height,
    coarsePointer: () => viewport.size.coarse,
    watch(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    set(next: Size) {
      viewport.size = next;
      listeners.forEach((listener) => listener());
    }
  };
  return viewport;
}

function fakeVideo() {
  const video = {
    src: "",
    loop: false,
    currentTime: 0,
    duration: Number.NaN,
    paused: true,
    ended: false,
    error: null,
    readyState: 0,
    buffered: { length: 0, start: () => 0, end: () => 0 },
    seeking: false,
    videoWidth: 0,
    videoHeight: 0,
    style: { display: "none", visibility: "" },
    play() {
      video.paused = false;
      return Promise.resolve();
    },
    pause() {
      video.paused = true;
    },
    removeAttribute() {},
    load() {}
  };
  return video;
}

/** Auto-Pause in `mode`, wired to the panel host at `size` and to the player, which plays `item`. */
function setup(mode: AutoPauseMode, size: Size, item: PlayingItem = VIDEO, layout?: PanelLayout) {
  const requests: string[] = [];
  /** Answers for a path that the test gives, in place of the default answer. */
  const replies = new Map<string, () => Promise<Response>>();
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input)).pathname;
    requests.push(path);
    const reply = replies.get(path);
    if (reply) {
      return reply();
    }
    if (path === "/api/random") {
      return randomAnswer(null);
    }
    // A session's start streams the item's own media URL.
    if (path === "/api/playback/sessions") {
      return sessionAnswer({ ...VIDEO, itemId: JSON.parse(String(init?.body)).itemId, stream: null });
    }
    return json({});
  }) as typeof fetch;
  const device = createDeviceStore(null);
  const { values } = profileValues();
  const store = createAppStore({
    identity: { clientId: "client-1", sessionId: "session-1", clientType: "web", deviceName: "Web Browser" },
    device,
    values,
    relay: () => {}
  });
  enterProfile(store);
  // Photos show for 15 seconds, the time these tests' photo timers assume.
  store.setAdvanceAfter(15);
  const api = createAppApi("http://server", { onUnauthorized: () => {}, fetch: fetchImpl });
  const connection = { on() {} } as unknown as ServerConnection;
  // Its gain stage never starts, so the video plays and pauses directly.
  const audio = createAudioStage({
    device,
    values,
    dialogs: { noticeWithAction: () => Promise.resolve(false) },
    relay: () => {},
    renewVideo: () => {},
    normalizationGainDb: signal(0),
    compressor: signal({ on: false, values: COMPRESSION_PRESETS.medium }),
    volumeReadOnly: false,
    activation: new EventTarget()
  });
  const player = createPlayer({
    store,
    audio,
    api,
    connection,
    profileLoader: LOADED_PROFILE,
    dialogs: { notice: () => Promise.resolve() },
    queueFull: createQueueFull({ store, relay: () => {} }),
    notifications: { notify() {} },
    ratings: { takeRead() {} },
    playingDetails: { take() {} },
    // No animation frames outside a browser; the bar's own tests run them.
    frames: { request: () => 0, cancel: () => {} },
    canPlayType: () => ""
  });
  const video = fakeVideo();
  const photo = { src: "", style: { display: "none" } };
  player.attach({
    video,
    photo,
    heldFrame: { width: 300, height: 150, style: { display: "none" }, getContext: () => null },
    emptyState: { style: { display: "" } },
    seekSlider: { value: "0", max: "100" },
    seekWrap: { style: { setProperty() {} } },
    seekStretch: { hidden: true, style: { setProperty() {} }, classList: { toggle() {} } }
  } satisfies PlayerElements);

  const viewport = fakeViewport(size);
  const panel = createPanelHost({ device: createDeviceStore(memoryStorage(layout ? { "rr_device.panel.layout": JSON.stringify(layout) } : {})), viewport });
  const frame = () => ({ panel: { hidden: true, contains: () => false }, handle: { hidden: true, offsetWidth: 12 } });
  panel.attach({ stage: { get clientWidth() { return viewport.width(); } }, frames: [frame(), frame()] });
  const autoTagOpen = signal(false);
  createAutoPause({ mode: signal(mode), ready: signal(true), panel, overPage: autoTagOpen, player });

  store.playItem({ ...item }, "end");
  player.playCurrent();
  return {
    store,
    player,
    panel,
    video,
    photo,
    viewport,
    autoTagOpen,
    requests: (path: string) => requests.filter((request) => request === path),
    /** Answers the next request to `path` only when the test calls the function returned. */
    holdReply(path: string): (response: Response) => void {
      let answer: (response: Response) => void = () => {};
      replies.set(path, () => new Promise<Response>((resolve) => (answer = resolve)));
      return (response) => answer(response);
    },
    /** Whether the video plays, or the photo's timer runs. */
    playing: () => (item.mediaType === "photo" ? player.playButton.value.showsPause : !video.paused)
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("autoPauseWants", () => {
  const closed = { anyPanelOpen: false, coversPlayer: false, overPage: false };
  const beside = { anyPanelOpen: true, coversPlayer: false, overPage: false };
  const overlay = { anyPanelOpen: true, coversPlayer: true, overPage: false };
  const overPage = { anyPanelOpen: false, coversPlayer: false, overPage: true };

  it("never pauses on Never", () => {
    expect([closed, beside, overlay, overPage].map((cover) => autoPauseWants("never", cover))).toEqual([false, false, false, false]);
  });

  it("pauses whenever the panel opens, or something shows over the page, on Always", () => {
    expect([closed, beside, overlay, overPage].map((cover) => autoPauseWants("always", cover))).toEqual([false, true, true, true]);
  });

  it("pauses only while the panel or something over the page covers the player, on Responsive", () => {
    expect([closed, beside, overlay, overPage].map((cover) => autoPauseWants("responsive", cover))).toEqual([false, false, true, true]);
  });
});

describe("Auto-Pause with the panel and the player", () => {
  it("on Responsive, keeps playback going beside the player and pauses it as the overlay, on a phone and a phone on its side", async () => {
    for (const [size, pauses] of [[DESKTOP, false], [PHONE, true], [PHONE_ON_ITS_SIDE, true]] as const) {
      const page = setup("responsive", size);
      for (const tab of ["library", "filter", "tags"] as const) {
        page.panel.showTab(tab);
        expect([size.width, tab, page.playing()]).toEqual([size.width, tab, !pauses]);
      }
      page.panel.closePanel("right");
      expect(page.playing()).toBe(true);
    }
  });

  it("on Always, pauses whenever the panel opens, at desktop and phone widths, and resumes on close", async () => {
    for (const size of [DESKTOP, PHONE]) {
      const page = setup("always", size);
      page.panel.showTab("library");
      expect([size.width, page.playing()]).toEqual([size.width, false]);
      page.panel.closePanel("right");
      expect(page.playing()).toBe(true);
    }
  });

  it("on Always, pauses while either of two panels is open, and resumes once both close", () => {
    const first = firstLayout();
    const layout: PanelLayout = { ...first, left: { ...first.left, tabs: ["library"], shown: "library" }, right: { ...first.right, tabs: first.right.tabs.slice(1), shown: "tags" } };
    // Wide enough for two panels.
    const page = setup("always", { width: 1400, height: 900, coarse: false }, VIDEO, layout);
    const playing: boolean[] = [];
    page.panel.showTab("library");
    playing.push(page.playing());
    page.panel.closePanel("left");
    playing.push(page.playing());
    page.panel.showTab("tags");
    page.panel.showTab("library");
    page.panel.closePanel("right");
    playing.push(page.playing());
    page.panel.closePanel("left");
    playing.push(page.playing());
    expect(playing).toEqual([false, true, false, true]);
  });

  it("on Never, never pauses, at desktop and phone widths, nor for Auto Tag", async () => {
    for (const size of [DESKTOP, PHONE]) {
      const page = setup("never", size);
      page.panel.showTab("tags");
      page.autoTagOpen.value = true;
      expect([size.width, page.playing()]).toEqual([size.width, true]);
    }
  });

  it("on Responsive, pauses an open panel as it comes to cover the player, and resumes as it moves beside it", async () => {
    const page = setup("responsive", DESKTOP);
    page.panel.showTab("tags");
    page.viewport.set({ ...DESKTOP, width: 700 });
    expect(page.playing()).toBe(false);
    page.viewport.set(DESKTOP);
    expect(page.playing()).toBe(true);

    page.player.playOrPause();
    page.viewport.set(PHONE_ON_ITS_SIDE);
    page.viewport.set(DESKTOP);
    expect(page.playing()).toBe(false);
  });

  it("pauses for Auto Tag on Always and Responsive, beside the player too, and resumes as it closes", async () => {
    for (const mode of ["always", "responsive"] as const) {
      const page = setup(mode, DESKTOP);
      page.autoTagOpen.value = true;
      expect([mode, page.playing()]).toEqual([mode, false]);
      page.autoTagOpen.value = false;
      expect(page.playing()).toBe(true);
    }

    const page = setup("responsive", DESKTOP);
    page.panel.showTab("tags");
    page.autoTagOpen.value = true;
    expect(page.playing()).toBe(false);
    page.autoTagOpen.value = false;
    expect(page.playing()).toBe(true);
  });

  it("resumes only what it paused, and leaves a play or pause made while the panel is open", async () => {
    const page = setup("responsive", PHONE);
    page.player.playOrPause();
    page.panel.showTab("library");
    page.panel.closePanel("right");
    expect(page.playing()).toBe(false);

    page.player.playOrPause();
    page.panel.showTab("library");
    page.player.playOrPause();
    expect(page.playing()).toBe(true);
    page.panel.closePanel("right");
    expect(page.playing()).toBe(true);

    page.panel.showTab("library");
    page.player.playOrPause();
    page.player.playOrPause();
    page.panel.closePanel("right");
    expect(page.playing()).toBe(false);
  });

  it("holds a photo's timer as the overlay opens, and resumes it with the time it had left, without loading or recording it again", async () => {
    vi.useFakeTimers();
    const page = setup("responsive", PHONE, PHOTO);
    page.player.photoLoaded();
    // Autoplay starts the photo's timer without showing it again.
    page.player.toggleAutoplay();
    expect(page.store.playAttemptId.value).toBe(1);
    await vi.advanceTimersByTimeAsync(10_000);

    page.panel.showTab("library");
    expect(page.playing()).toBe(false);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(page.player.timeText.value).toBe("0:10 / 0:15");

    page.photo.src = "still loaded";
    page.panel.closePanel("right");
    expect(page.playing()).toBe(true);
    expect(page.photo.src).toBe("still loaded");
    expect(page.store.playAttemptId.value).toBe(1);
    await vi.advanceTimersByTimeAsync(4_999);
    expect(page.requests("/api/random")).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(page.requests("/api/random")).toHaveLength(1);
    expect(page.requests("/api/record-playback")).toHaveLength(1);
  });

  it("starts paused an item a random pick answers with after the overlay opened, and plays it as the overlay closes", async () => {
    const page = setup("responsive", PHONE);
    const answer = page.holdReply("/api/random");
    page.player.next();
    page.panel.showTab("library");

    answer(randomAnswer(pickedItem({ ...VIDEO, id: "/media/other.mp4", itemId: "item-other" })));
    await vi.waitFor(() => expect(page.video.src).toBe("http://server/api/media/item-other?token=t"));
    expect(page.playing()).toBe(false);

    page.panel.closePanel("right");
    expect(page.playing()).toBe(true);
  });

  it("ends Loading… for a video still loading as the overlay pauses it", async () => {
    vi.useFakeTimers();
    const page = setup("responsive", PHONE);
    await vi.advanceTimersByTimeAsync(500);
    expect(page.store.loading.shown.value).toBe(true);

    page.panel.showTab("library");
    expect(page.playing()).toBe(false);
    expect(page.store.loading.shown.value).toBe(false);
  });
});
