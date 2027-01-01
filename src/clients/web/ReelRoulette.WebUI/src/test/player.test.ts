import { signal } from "@preact/signals";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HttpStatusError, PLAYBACK_REQUEST_TIMEOUT_MS, requestFailure } from "../api/serverRequest";
import { capturedLog, said, type LoggedEntry } from "./capturedLog";
import type { NotifyRequest } from "../notifications/notifications";
import { createAudioStage, type AudioStage } from "../playback/audioStage";
import { COMPRESSION_PRESETS } from "../playback/compression";
import { LOADING_GRACE_MS } from "../playback/loadingHolds";
import { mediaFailureMessage } from "../playback/mediaFailure";
import type { CanPlayType } from "../playback/playbackHints";
import {
  createPlayer,
  LONG_PAUSE_MS,
  LOOP_FAILED_REASON,
  LOOP_LENGTH_UNKNOWN_REASON,
  LOOP_LOADING_REASON,
  STALL_CHECK_MAX_MS,
  STALL_CHECK_MS,
  VIDEO_START_LIMIT_MS,
  type PlayerElements,
  type PlayOrigin
} from "../playback/player";
import { SEEK_INDICATOR_MS } from "../playback/seekIndicator";
import { createQueueFull, QUEUE_FULL } from "../queue/queueFull";
import type { ProfileLoad, ProfileLoader } from "../profiles/profileLoader";
import { DEFAULT_RANDOM_OPTIONS } from "../random/randomOptions";
import { createAppApi } from "../state/appApi";
import { createAppStore, type PlayingItem } from "../state/appStore";
import { playbackItemOf, STARTING_QUEUE_LIMIT, type QueuedItem } from "../state/playQueue";
import { createDeviceStore } from "../state/deviceStore";
import { memoryStorage } from "./memoryStorage";
import { NO_LIBRARY_PLAY_NOTICE } from "../state/lastingStates";
import type { ServerConnection, ServerConnectionEvents } from "../state/serverConnection";
import { enterProfile, LOADED_PROFILE, MAIN_PROFILE, profileState, profileValues, TRAVEL_PROFILE } from "./profileFixtures";
import { randomAnswer } from "./randomAnswer";
import { FILE_NOT_IN_LIBRARY, LIBRARY_EMPTY } from "./serverReasons";
import { testItemResponse } from "./contractFixtures";
import { pickedItem, progressive, remuxAnswer, sessionAnswer, transcodeAnswer } from "./sessionAnswer";
import { startedItem, type PlaybackStart } from "../playback/playbackSessions";
import type { HlsFailure, HlsStarter, SourcedVideo } from "../playback/videoSource";

/** Lets every entry logged so far go, since they're sent one at a time. */
async function entriesSent(): Promise<void> {
  await (vi.isFakeTimers() ? vi.advanceTimersByTimeAsync(0) : new Promise((resolve) => setTimeout(resolve, 0)));
}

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

const SECOND_VIDEO: PlayingItem = { ...VIDEO, id: "/media/other.mp4", itemId: "item-other", fileName: "other.mp4", stream: progressive("/api/media/item-other?token=t") };

/** VIDEO as a remux's stream, which copies its video. */
const COPIED: PlayingItem = { ...VIDEO, stream: { streamUrl: "/api/media/item-video/index.m3u8", delivery: "hls-fmp4", encodesVideo: false } };

/** A browser that plays HLS itself, as Safari does, so a stream's playlist is the element's own source. */
const playsHls: CanPlayType = (type) => (type === "application/vnd.apple.mpegurl" ? "maybe" : "");
// User agents as Chrome on Android and Firefox on Linux send them.
const CHROME_USER_AGENT =
  "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36";
const FIREFOX_USER_AGENT = "Mozilla/5.0 (X11; Linux x86_64; rv:146.0) Gecko/20100101 Firefox/146.0";

const PHOTO: PlayingItem = {
  ...VIDEO,
  id: "/media/beach.jpg",
  itemId: "item-photo",
  fileName: "beach.jpg",
  mediaType: "photo",
  durationSeconds: null,
  stream: progressive("/api/media/item-photo?token=t")
};

/** The server's resume settings at their defaults: a video's play counts in its last 10%. */
const RESUME_SETTINGS = { enabled: true, startWindowPercent: 5, endWindowPercent: 10, minimumLengthMinutes: 5, retentionDays: 365 };

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

/** The server's answer to a favorite or blacklist change, where setting one flag clears the other. */
function flagAnswer(body: { itemId?: string; isFavorite?: boolean; isBlacklisted?: boolean }): Response {
  return json({ itemId: body.itemId, path: "", isFavorite: body.isFavorite === true, isBlacklisted: body.isBlacklisted === true, revision: 1 });
}

/** A stand-in for the `<video>` element. Its `play` notes what was set when it was called. */
function fakeVideo() {
  const video = {
    src: "",
    muted: false,
    volume: 1,
    loop: false,
    currentTime: 0,
    duration: Number.NaN,
    paused: true,
    ended: false,
    /** The browser's reason the source failed, which a test sets before failing it. */
    error: null as { code: number; message: string } | null,
    /** No picture until a test gives it one, as `showPicture` does. */
    readyState: 0,
    /** Nothing buffered until a test gives it ranges, as `[start, end]` pairs. */
    bufferedRanges: [] as [number, number][],
    /** No seek going unless a test says one is, since the browser's seek ends on its own. */
    seeking: false,
    buffered: {
      get length() {
        return video.bufferedRanges.length;
      },
      start: (index: number) => video.bufferedRanges[index][0],
      end: (index: number) => video.bufferedRanges[index][1]
    },
    videoWidth: 0,
    videoHeight: 0,
    style: { display: "none", visibility: "" },
    plays: [] as string[],
    /** Set once the element is emptied, as one a new element has taken over from is. */
    emptied: false,
    play() {
      video.plays.push(`display=${video.style.display} muted=${video.muted} src=${video.src}`);
      video.paused = false;
      video.ended = false;
      return Promise.resolve();
    },
    pause() {
      video.paused = true;
    },
    removeAttribute(name: string) {
      if (name === "src") video.src = "";
    },
    load() {
      video.emptied = video.src === "";
    },
    addEventListener() {},
    removeEventListener() {}
  };
  return video;
}

/**
 * Gives a stand-in `<video>` the browser's frame timings (`requestVideoFrameCallback`), with `showFrame` to show a frame
 * that starts `mediaTime` seconds in, as the browser does while it plays or after a seek.
 */
function withFrameTimings<T extends object>(video: T) {
  const waiting = new Map<number, (now: number, metadata: { mediaTime: number; presentedFrames: number }) => void>();
  let nextHandle = 1;
  let presentedFrames = 0;
  return Object.assign(video, {
    requestVideoFrameCallback(callback: (now: number, metadata: { mediaTime: number; presentedFrames: number }) => void) {
      waiting.set(nextHandle, callback);
      return nextHandle++;
    },
    cancelVideoFrameCallback(handle: number) {
      waiting.delete(handle);
    },
    showFrame(mediaTime: number) {
      presentedFrames += 1;
      const due = [...waiting.values()];
      waiting.clear();
      due.forEach((callback) => callback(0, { mediaTime, presentedFrames }));
    }
  });
}

/** A stand-in for the canvas that holds the video's picture, noting each picture it copies: the source it came from, and its size. */
function fakeHeldFrame() {
  const canvas = {
    width: 300,
    height: 150,
    style: { display: "none" },
    copied: [] as string[],
    getContext() {
      return {
        drawImage(image: object, _dx: number, _dy: number, width: number, height: number) {
          canvas.copied.push(`${(image as { src: string }).src} ${width}x${height}`);
        }
      };
    }
  };
  return canvas;
}

/** A stand-in for the `<img>`. It notes each source it is given, so a test sees whether a photo loaded again. */
function fakePhoto() {
  let src = "";
  const photo = {
    style: { display: "none" },
    sources: [] as string[],
    get src() {
      return src;
    },
    set src(value: string) {
      src = value;
      photo.sources.push(value);
    }
  };
  return photo;
}

/** A stand-in for an element the player styles, keeping the CSS variables it sets on it. */
function fakeStyled() {
  const vars = new Map<string, string>();
  return {
    vars,
    style: {
      setProperty(name: string, value: string) {
        vars.set(name, value);
      }
    }
  };
}

/** A stand-in for the stretch behind the scrub bar, keeping the classes the player sets on it. */
function fakeStretch() {
  const classes = new Set<string>();
  return {
    hidden: true,
    classes,
    classList: {
      toggle(name: string, force: boolean) {
        if (force) classes.add(name);
        else classes.delete(name);
      }
    },
    ...fakeStyled()
  };
}

/** Animation frames that run only when a test runs them. */
function fakeFrames() {
  const pending = new Map<number, () => void>();
  let nextId = 1;
  return {
    request(callback: () => void) {
      pending.set(nextId, callback);
      return nextId++;
    },
    cancel(id: number) {
      pending.delete(id);
    },
    /** How many frames are waiting. */
    pending: () => pending.size,
    /** Runs the frames waiting, as the browser does before it repaints. */
    run() {
      const due = [...pending.values()];
      pending.clear();
      due.forEach((callback) => callback());
    }
  };
}

/**
 * A player whose profile keeps `settings`, on a device whose store starts with `options.saved`. Its sound comes from an
 * audio stage whose gain stage never starts, so the video plays directly, unless `audio` stands in for it.
 */
function setup(
  settings: Record<string, unknown> = {},
  audioStandIn?: Pick<AudioStage, "play" | "pause" | "pausing" | "cancelPause" | "setSilenced">,
  options: {
    frameTimings?: boolean;
    saved?: Record<string, string>;
    profileLoader?: Pick<ProfileLoader, "ensureLoaded">;
    /** What the browser says it plays, nothing unless a test says otherwise. */
    canPlayType?: CanPlayType;
    userAgent?: string;
    /** Loads the stand-in for hls.js that a test gives. */
    loadHls?: () => Promise<HlsStarter>;
  } = {}
) {
  const requests: Array<{ path: string; method: string; body: any; headers: Headers; keepalive: boolean }> = [];
  /** Answers for a path, given the request's body. One that answers nothing leaves the request to the default answer. */
  const replies = new Map<string, (request: { body: any }) => Response | undefined>();
  /** Answers for a session's start, by its item. One that answers nothing leaves the start to the default answer. */
  const sessions = new Map<string, () => Response | undefined>();
  const randomAnswers: unknown[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input)).pathname;
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    requests.push({ path, method: (init?.method || "GET").toUpperCase(), body, headers: new Headers(init?.headers), keepalive: init?.keepalive === true });
    const reply = replies.get(path)?.({ body });
    if (reply) {
      return reply;
    }
    if (path === "/api/random") {
      const picked = randomAnswers.shift() as PlayingItem | undefined;
      return randomAnswer(picked ? pickedItem(picked) : null);
    }
    // A session's start: the server answers with the item it plays, the playing item's stream unchanged, or the item's
    // own media URL.
    if (path === "/api/playback/sessions") {
      const answer = sessions.get(body.itemId)?.();
      if (answer) {
        return answer;
      }
      const playing = store.current.peek();
      const entry = playing?.itemId === body.itemId ? playing : store.queue.peek().find((queued) => queued.item.itemId === body.itemId)?.item;
      return entry ? sessionAnswer(entry) : json({ error: "Item not found", code: "play_item_not_found" }, 404);
    }
    if (path === "/api/favorite" || path === "/api/blacklist") {
      return flagAnswer(body);
    }
    if (path === "/api/resume/settings") {
      return json(RESUME_SETTINGS);
    }
    return json({});
  }) as typeof fetch;
  // Photos show for 15 seconds, the time these tests' photo timers assume.
  const { values, kept: keptValues } = profileValues({ "playback.advanceAfter": 15, ...settings });
  const kept = new Map(Object.entries(options.saved ?? {}));
  const device = createDeviceStore(memoryStorage(kept));
  const store = createAppStore({
    identity: { clientId: "client-1", sessionId: "session-1", clientType: "web", deviceName: "Web Browser" },
    device,
    values,
    log: capturedLog().log
  });
  enterProfile(store, [MAIN_PROFILE], MAIN_PROFILE, profileState(keptValues));
  /** The one-off messages, which pop up and which the list keeps. */
  const notified: NotifyRequest[] = [];
  const notifications = {
    notify(request: NotifyRequest) {
      notified.push(request);
    }
  };
  // As the page does: a 401 on any request shows the pairing prompt.
  const api = createAppApi("http://server", {
    onUnauthorized: () => {
      store.pairingRequired.value = true;
    },
    fetch: fetchImpl
  });
  const listeners: Partial<Record<keyof ServerConnectionEvents, Array<(payload: any) => void>>> = {};
  const connection = {
    on(event: keyof ServerConnectionEvents, listener: (payload: any) => void) {
      (listeners[event] ??= []).push(listener);
    }
  } as unknown as ServerConnection;
  const logged = () => requests.filter((request) => request.path === "/api/logs/client").map((request) => request.body as LoggedEntry);
  const notices: string[] = [];
  const dialogs = {
    notice(message: string) {
      notices.push(message);
      return Promise.resolve();
    }
  };
  const frames = fakeFrames();
  const audio = createAudioStage({
    device,
    values,
    dialogs: { noticeWithAction: () => Promise.resolve(false) },
    log: capturedLog().log,
    renewVideo: () => player.renewVideo(),
    normalizationGainDb: signal(0),
    compressor: signal({ on: false, values: COMPRESSION_PRESETS.medium }),
    volumeReadOnly: false,
    activation: new EventTarget()
  });
  const ratings = { takeRead: () => {} };
  const playingDetails = { take: () => {} };
  const player = createPlayer({
    store,
    audio: audioStandIn ?? audio,
    api,
    connection,
    profileLoader: options.profileLoader ?? LOADED_PROFILE,
    dialogs,
    queueFull: createQueueFull({ store, log: capturedLog().log }),
    notifications,
    ratings,
    playingDetails,
    frames,
    canPlayType: options.canPlayType ?? (() => ""),
    userAgent: options.userAgent ?? CHROME_USER_AGENT,
    loadHls: options.loadHls
  });
  const elements = {
    video: options.frameTimings ? withFrameTimings(fakeVideo()) : fakeVideo(),
    photo: fakePhoto(),
    heldFrame: fakeHeldFrame(),
    emptyState: { style: { display: "" } },
    seekSlider: { value: "0", max: "100" },
    seekWrap: fakeStyled(),
    seekStretch: fakeStretch()
  };
  player.attach(elements satisfies PlayerElements);
  audio.attach(elements.video);
  return {
    store,
    player,
    audio,
    elements,
    kept,
    frames,
    notices,
    /** The entries the page sent to `last.log`. */
    logged,
    /** The data of each entry it sent whose message is `msg`. */
    said: (msg: string) => said(logged(), msg),
    notified,
    replies,
    sessions,
    requests: (path: string) => requests.filter((request) => request.path === path),
    /** The session starts sent for the item `itemId`. */
    sessionStarts: (itemId: string) => requests.filter((request) => request.path === "/api/playback/sessions" && request.body?.itemId === itemId),
    /** Every request sent so far, in the order it went out. */
    allRequests: () => [...requests],
    answerRandom: (...items: unknown[]) => randomAnswers.push(...items),
    emit: (event: keyof ServerConnectionEvents, payload: unknown) => listeners[event]?.forEach((listener) => listener(payload)),
    /** Plays `item` as the user starts a play from `origin`, forward unless it says otherwise. */
    play(item: PlayingItem, origin?: PlayOrigin) {
      store.playItem({ ...item }, "end");
      player.playCurrent({ origin });
    },
    /** Plays `item` as a video `seconds` long whose metadata has loaded and that has started playing. */
    playVideo(item: PlayingItem, seconds: number) {
      store.playItem({ ...item }, "end");
      player.playCurrent();
      elements.video.duration = seconds;
      player.videoMetadataLoaded();
      player.videoPlaying();
    },
    /** How far the scrub bar's track draws orange, as a part of its length. */
    fill: () => Number(elements.seekWrap.vars.get("--fill")),
    /** The stretch behind the scrub bar: whether it shows, and where it starts and ends, as fractions of the video. */
    stretch: () => ({
      hidden: elements.seekStretch.hidden,
      from: elements.seekStretch.vars.get("--loop-from"),
      to: elements.seekStretch.vars.get("--loop-to")
    })
  };
}

afterEach(() => {
  vi.useRealTimers();
});

/** Answers the next request to `path` only when the test calls the function returned. */
function holdReply(page: ReturnType<typeof setup>, path: string): (response: Response) => void {
  let answer: (response: Response) => void = () => {};
  page.replies.set(path, () => new Promise<Response>((resolve) => (answer = resolve)) as unknown as Response);
  return (response) => answer(response);
}

/** Answers the next session start for the item `itemId` only when the test calls the function returned. */
function holdSession(page: ReturnType<typeof setup>, itemId: string): (response: Response) => void {
  let answer: (response: Response) => void = () => {};
  page.sessions.set(itemId, () => new Promise<Response>((resolve) => (answer = resolve)) as unknown as Response);
  return (response) => answer(response);
}

describe("createPlayer", () => {
  it("sets a video's source and shows it, then plays it with the saved mute, and records the play once it reaches its end window", async () => {
    const page = setup();
    page.audio.toggleMute();
    page.play(VIDEO);
    page.player.videoPlaying();

    const { video, photo, emptyState } = page.elements;
    expect(video.plays).toEqual(["display=block muted=true src=http://server/api/media/item-video?token=t"]);
    expect([video.style.display, photo.style.display, emptyState.style.display]).toEqual(["block", "none", "none"]);
    expect(page.player.playButton.value).toEqual({ disabled: false, showsPause: true });
    expect(page.player.seekBar.value).toEqual({ disabled: false, label: "Seek" });
    expect(page.audio.muted.value).toBe(true);
    await answersArrive();
    expect(page.requests("/api/record-playback")).toEqual([]);
    await watchToEndWindow(page);
    await vi.waitFor(() =>
      expect(page.requests("/api/record-playback").map((request) => request.body)).toEqual([
        { itemId: "item-video", clientId: "client-1", sessionId: "session-1" }
      ])
    );
    expect(page.said("Starting an item.")).toContainEqual({ attempt: 1, hasCurrent: true, mediaType: "video" });
    expect(page.said("Counted a play.")).toContainEqual({ attempt: 1, hasCurrent: true, mediaType: "video" });
  });

  it("shows a photo, keeps Mute as it was, and ignores the video's events until a video plays again", async () => {
    const page = setup();
    answerMissing(page, PHOTO);
    page.play(VIDEO);
    page.play(PHOTO, "library");

    const { video, photo, seekSlider } = page.elements;
    expect([photo.src, photo.style.display, video.style.display]).toEqual(["http://server/api/media/item-photo?token=t", "block", "none"]);
    expect(video.paused).toBe(true);
    expect(page.audio.muted.value).toBe(false);

    video.duration = 120;
    page.player.videoPlaying();
    page.player.videoFailed();
    page.player.videoMetadataLoaded();
    page.player.videoEnded();
    await entriesSent();
    expect(page.said("Playing.")).toEqual([]);
    expect(seekSlider.max).toBe("100");

    page.player.photoFailed();
    await vi.waitFor(() => expect(page.notices).toEqual(["Photo file not found."]));
    expect(page.said("Playing.")).toEqual([]);
    // Playing is the normal state, which shows nothing and is only logged.
    page.player.photoLoaded();
    expect(page.said("Playing.")).toEqual([{ attempt: 2, hasCurrent: true, mediaType: "photo" }]);
    expect(page.notified).toEqual([]);
  });

  it("only logs events from an attempt once another item is playing", async () => {
    const page = setup();
    page.play(VIDEO);
    page.store.playItem({ ...SECOND_VIDEO }, "end");

    page.player.videoPlaying();
    await entriesSent();
    expect(page.said("Playing.")).toEqual([]);
    expect(page.said("Dropped what came after another play took over.")).toContainEqual({ attempt: 1, hasCurrent: true, step: "videoPlaying" });
  });

  it("logs the browser's code for a video that failed, but not its message, with the server's answer", async () => {
    const page = setup();
    answerProbe(page, VIDEO, () => media(206));
    page.play(VIDEO);

    page.elements.video.error = { code: 4, message: "MEDIA_ERR_SRC_NOT_SUPPORTED: Unsupported init segment" };
    page.player.videoFailed();

    await vi.waitFor(() =>
      expect(page.said("Media failed to play.")).toEqual([
        { attempt: 1, hasCurrent: true, mediaType: "video", cause: "element", answer: "format", statusCode: 206, ex: { type: "Object", code: "4" } }
      ])
    );
  });

  it("logs the video's loading events with its place, ready state, and what's buffered there, but not a stale attempt's", async () => {
    const page = setup();
    answerProbe(page, VIDEO, () => media(206));
    page.play(VIDEO);
    page.elements.video.currentTime = 12;
    page.elements.video.readyState = 1;
    page.elements.video.bufferedRanges = [[0, 10], [14, 20]];

    page.player.videoLoadingEvent({ type: "seeking" });
    page.player.videoSeeked();
    page.player.videoLoadingEvent({ type: "waiting" });
    page.store.playItem({ ...SECOND_VIDEO }, "end");
    page.player.videoLoadingEvent({ type: "stalled" });

    const at = { attempt: 1, hasCurrent: true, position: 12, readyState: 1, bufferedBefore: { start: 0, end: 10 }, bufferedAfter: { start: 14, end: 20 } };
    await entriesSent();
    expect(page.said("Video loading event.")).toEqual([
      { ...at, event: "seeking" },
      { ...at, event: "seeked" },
      { ...at, event: "waiting" }
    ]);
  });

  it("picks at the end of the queue and moves through it with Previous and Next", async () => {
    const page = setup();
    page.answerRandom(VIDEO, SECOND_VIDEO);

    page.player.previous();
    page.player.next();
    await vi.waitFor(() => expect(page.elements.video.src).toContain("item-video"));
    page.player.next();
    await vi.waitFor(() => expect(page.elements.video.src).toContain("item-other"));

    page.player.previous();
    expect(page.store.current.value?.itemId).toBe("item-video");
    page.player.next();
    expect(page.store.current.value?.itemId).toBe("item-other");
    expect(page.requests("/api/random")).toHaveLength(2);
    expect(page.store.playAttemptId.value).toBe(4);
  });

  it("sends the pick request, and reports a pick that finds nothing", async () => {
    const page = setup();
    await page.player.pickRandom();
    expect(page.requests("/api/random")[0]!.body).toMatchObject({
      includeVideos: true,
      includePhotos: true
    });
    expect(page.notices).toEqual(["No eligible media for current filters."]);
    expect(page.notified).toEqual([]);
    expect(page.store.current.value).toBeNull();
  });

  it("sends the random pick options the profile keeps with each pick, and keeps the cycle numbers each answer brings, one that finds nothing included", async () => {
    const page = setup();
    enterProfile(page.store, [MAIN_PROFILE], MAIN_PROFILE, profileState({ randomization: { shuffle: false, rememberPlaysForDays: 7, favorLessPlayed: true } }));
    // A change waits for the Randomization tab's Apply.
    page.store.setRandomOptions(DEFAULT_RANDOM_OPTIONS);
    page.replies.set("/api/random", () => randomAnswer(VIDEO, { picked: 3, eligible: 10, remaining: 7 }));
    await page.player.pickRandom();
    expect(page.requests("/api/random")[0]!.body.options).toEqual({
      shuffle: false,
      rememberPlaysForDays: 7,
      spreadByFolder: true,
      spreadByTags: "off",
      favorLessPlayed: true,
      favorNewlyAdded: false,
      favorNewlyCreated: false,
      favorHigherRated: false
    });
    expect(page.store.randomCycle.value).toEqual({ picked: 3, eligible: 10, remaining: 7 });

    page.replies.set("/api/random", () => randomAnswer(null));
    page.player.next();
    await vi.waitFor(() => expect(page.store.randomCycle.value).toEqual({ picked: 0, eligible: 0, remaining: 0 }));
  });

  it("shows each pick that ends without playing in the notice alone", async () => {
    const page = setup();
    const answers: Array<[() => Response, string]> = [
      [() => json({}, 503), "Random selection failed."],
      [() => json({ error: LIBRARY_EMPTY }, 503), `Random selection failed: ${LIBRARY_EMPTY}`],
      [() => new Response("<html></html>", { headers: { "Content-Type": "text/html" } }), "Random selection failed: The server sent an unexpected response."]
    ];
    for (const [answer, notice] of answers) {
      page.replies.set("/api/random", answer);
      await page.player.pickRandom();
      expect(page.notices.at(-1)).toBe(notice);
    }
    expect(page.notified).toEqual([]);
    expect(page.store.current.value).toBeNull();
  });

  it.each(["Failed to fetch", "Load failed", "NetworkError when attempting to fetch resource."])(
    "reads a pick that couldn't reach the server, which the browser calls %j, the same in every browser",
    async (wording) => {
      const page = setup();
      page.replies.set("/api/random", () => {
        throw new TypeError(wording);
      });
      await page.player.pickRandom();
      expect(page.notices).toEqual(["Random selection failed: Couldn't reach the server."]);
      expect(page.notified).toEqual([]);
    }
  );

  it("shows only the pairing prompt for a pick the server answers with 401, and logs nothing", async () => {
    const page = setup();
    page.replies.set("/api/random", () => json({}, 401));
    await page.player.pickRandom();
    expect(page.store.pairingRequired.value).toBe(true);
    expect(page.notices).toEqual([]);
    expect(page.notified).toEqual([]);
    expect(page.logged()).toEqual([]);
  });

  it("shows a pick the server doesn't answer in time in the notice", async () => {
    vi.useFakeTimers();
    const page = setup();
    page.replies.set("/api/random", () => new Promise<Response>(() => {}) as unknown as Response);
    const pick = page.player.pickRandom();
    await vi.advanceTimersByTimeAsync(500);
    expect(page.store.loading.shown.value).toBe(true);
    await vi.advanceTimersByTimeAsync(9_500);
    await pick;
    expect(page.notices).toEqual(["Random selection failed: The server didn't answer in time."]);
    expect(page.said("The random pick wasn't answered in time.")).toContainEqual({ attempt: 0, hasCurrent: false, timeoutMs: 10_000 });
    expect(page.store.loading.shown.value).toBe(false);
    expect(page.notified).toEqual([]);
  });

  it("drops a pick that answers after Previous, keeping the entry Previous played, and lets go of Loading…", async () => {
    vi.useFakeTimers();
    const page = setup();
    page.play(VIDEO);
    page.play(SECOND_VIDEO);
    page.player.videoPlaying();
    const answer = holdReply(page, "/api/random");
    const pick = page.player.pickRandom();
    page.player.previous();
    await vi.advanceTimersByTimeAsync(0);
    expect(page.elements.video.src).toContain("item-video");

    answer(randomAnswer(PHOTO));
    await pick;
    expect(page.store.current.value?.itemId).toBe("item-video");
    expect(page.store.queue.value.map((entry) => entry.item.itemId)).toEqual(["item-video", "item-other"]);
    expect(page.elements.photo.src).toBe("");
    expect(page.said("Dropped the random pick, since the user started another play.")).toContainEqual({ attempt: 3, hasCurrent: true });
    page.player.videoPlaying();
    await vi.advanceTimersByTimeAsync(500);
    expect(page.store.loading.shown.value).toBe(false);
  });

  it.each([
    ["at the oldest entry", true],
    ["with nothing playing", false]
  ])("plays a pick that answers after Previous %s, which starts nothing", async (_where, playing) => {
    vi.useFakeTimers();
    const page = setup();
    if (playing) {
      page.play(VIDEO);
      page.player.videoPlaying();
    }
    const answer = holdReply(page, "/api/random");
    const pick = page.player.pickRandom();
    page.player.previous();

    answer(randomAnswer(PHOTO));
    await pick;
    expect(page.store.current.value?.itemId).toBe("item-photo");
    expect(page.store.queue.value.map((entry) => entry.item.itemId)).toEqual(playing ? ["item-video", "item-photo"] : ["item-photo"]);
    await entriesSent();
    expect(page.said("Dropped the random pick, since the user started another play.")).toEqual([]);
  });

  it("plays a pick once it answers, though Random was pressed again while it waited", async () => {
    vi.useFakeTimers();
    const page = setup();
    const answer = holdReply(page, "/api/random");
    const pick = page.player.pickRandom();
    await page.player.pickRandom();

    answer(randomAnswer(PHOTO));
    await pick;
    expect(page.store.current.value?.itemId).toBe("item-photo");
    expect(page.requests("/api/random")).toHaveLength(1);
    await entriesSent();
    expect(page.said("Dropped the random pick, since the user started another play.")).toEqual([]);
  });

  it("drops a pick that answers while the server is asked about the file Previous played, whose media failed", async () => {
    vi.useFakeTimers();
    const page = setup();
    page.play(VIDEO);
    page.play(SECOND_VIDEO);
    page.player.videoPlaying();
    const answer = holdReply(page, "/api/random");
    const pick = page.player.pickRandom();
    page.player.previous();
    await vi.advanceTimersByTimeAsync(0);
    holdReply(page, "/api/media/item-video");
    page.player.videoFailed();
    await vi.advanceTimersByTimeAsync(0);

    answer(randomAnswer(PHOTO));
    await pick;
    expect(page.store.current.value?.itemId).toBe("item-video");
    expect(page.store.queue.value.map((entry) => entry.item.itemId)).toEqual(["item-video", "item-other"]);
    expect(page.said("Dropped the random pick, since the user started another play.")).toContainEqual({ attempt: 3, hasCurrent: true });
  });

  it("drops a pick that answers after a library tile was chosen, before the tile's session start answers, which then plays", async () => {
    vi.useFakeTimers();
    const page = setup();
    const answer = holdReply(page, "/api/random");
    const pick = page.player.pickRandom();
    // The library notes the tile as it asks the server to play it.
    page.player.noteUserPlay();

    answer(randomAnswer(PHOTO));
    await pick;
    expect(page.store.current.value).toBeNull();
    expect(page.elements.photo.src).toBe("");
    expect(page.said("Dropped the random pick, since the user started another play.")).toContainEqual({ attempt: 0, hasCurrent: false });

    page.play(SECOND_VIDEO, "library");
    expect(page.store.queue.value.map((entry) => entry.item.itemId)).toEqual(["item-other"]);
    expect(page.elements.video.src).toContain("item-other");
    page.player.videoPlaying();
    await vi.advanceTimersByTimeAsync(500);
    expect(page.store.loading.shown.value).toBe(false);
  });

  it("plays a pick the user asked for, though autoplay moved on in the queue while it waited", async () => {
    vi.useFakeTimers();
    const page = setup();
    page.store.setAdvanceAfter(4);
    page.play(PHOTO);
    page.play(SECOND_VIDEO);
    page.player.previous();
    await vi.advanceTimersByTimeAsync(0);
    page.player.photoLoaded();
    page.player.toggleAutoplay();
    const answer = holdReply(page, "/api/random");
    const pick = page.player.pickRandom();
    await vi.advanceTimersByTimeAsync(4_000);
    expect(page.store.current.value?.itemId).toBe("item-other");

    answer(randomAnswer(VIDEO));
    await pick;
    expect(page.store.current.value?.itemId).toBe("item-video");
    expect(page.store.queue.value.map((entry) => entry.item.itemId)).toEqual(["item-photo", "item-other", "item-video"]);
    await entriesSent();
    expect(page.said("Dropped the random pick, since the user started another play.")).toEqual([]);
  });

  it("gives a pick that answers after a newer item failed to the skip that item's failure waits on", async () => {
    vi.useFakeTimers();
    const page = setup();
    page.play(VIDEO);
    page.play(SECOND_VIDEO);
    page.player.previous();
    await vi.advanceTimersByTimeAsync(0);
    const answer = holdReply(page, "/api/random");
    const pick = page.player.pickRandom();
    // Next steps to a missing file, whose skip forward joins the pick already waiting.
    page.sessions.set("item-other", () => json({ error: "Media not found", code: "play_media_missing" }, 404));
    page.player.next();
    await vi.advanceTimersByTimeAsync(0);
    expect(page.notified).toEqual([expect.objectContaining({ kind: "skips", detail: "other.mp4" })]);

    answer(randomAnswer(PHOTO));
    await pick;
    expect(page.store.current.value?.itemId).toBe("item-photo");
    expect(page.store.queue.value.map((entry) => entry.item.itemId)).toEqual(["item-video", "item-other", "item-photo"]);
    expect(page.requests("/api/random")).toHaveLength(1);
  });

  it("with Autoplay, moves a photo on after Advance after, and with Repeat one repeats it, keeping it on screen without loading or recording it again", async () => {
    vi.useFakeTimers();
    const page = setup();
    page.answerRandom(SECOND_VIDEO);
    page.store.setAdvanceAfter(4);
    page.player.toggleAutoplay();
    page.play(PHOTO);

    await vi.advanceTimersByTimeAsync(3_999);
    expect(page.requests("/api/random")).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(page.requests("/api/random")).toHaveLength(1);
    expect(page.elements.video.src).toContain("item-other");

    page.player.toggleAutoplay();
    page.store.setRepeat("one");
    page.play(PHOTO);
    page.player.photoLoaded();
    const attempt = page.store.playAttemptId.value;
    const sources = [...page.elements.photo.sources];
    const records = page.requests("/api/record-playback").length;
    const starts = () => page.said("Starting an item.").length;
    const startsBefore = starts();
    await vi.advanceTimersByTimeAsync(12_000);
    expect(page.store.playAttemptId.value).toBe(attempt);
    expect(page.elements.photo.sources).toEqual(sources);
    expect([page.elements.photo.src, page.elements.photo.style.display]).toEqual(["http://server/api/media/item-photo?token=t", "block"]);
    // Its play counted once it had shown for Advance after, and its repeats count no other.
    expect(page.requests("/api/record-playback")).toHaveLength(records + 1);
    expect(page.store.loading.shown.value).toBe(false);
    expect(starts()).toBe(startsBefore);

    page.store.setRepeat("off");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(page.store.playAttemptId.value).toBe(attempt);
    expect(page.requests("/api/random")).toHaveLength(1);
  });

  it("changes a showing photo's timer length when the photo duration changes, keeping its time, and stops it when detached", async () => {
    vi.useFakeTimers();
    const page = setup();
    page.player.toggleAutoplay();
    page.play(PHOTO);
    page.player.photoLoaded();
    const attempt = page.store.playAttemptId.value;
    await vi.advanceTimersByTimeAsync(10_000);

    // The photo doesn't show again, so nothing loads again, and its play counts once it has shown for the new length.
    page.store.setAdvanceAfter(12);
    expect(page.store.playAttemptId.value).toBe(attempt);
    expect(page.player.timeText.value).toBe("0:10 / 0:12");
    expect(page.requests("/api/record-playback")).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1_999);
    expect(page.requests("/api/random")).toHaveLength(0);
    expect(page.requests("/api/record-playback")).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(page.requests("/api/random")).toHaveLength(1);
    expect(page.requests("/api/record-playback")).toHaveLength(1);

    // Held, as Auto-Pause holds it, it stays held, and a length shorter than the time shown ends it once it resumes.
    page.play(PHOTO);
    await vi.advanceTimersByTimeAsync(5_000);
    page.player.autoPause();
    page.store.setAdvanceAfter(3);
    expect(page.player.playButton.value.showsPause).toBe(false);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(page.requests("/api/random")).toHaveLength(1);
    page.player.autoResume();
    await vi.advanceTimersByTimeAsync(0);
    expect(page.requests("/api/random")).toHaveLength(2);

    page.play(PHOTO);
    const lastAttempt = page.store.playAttemptId.value;
    page.player.detach();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(page.requests("/api/random")).toHaveLength(2);
    page.store.setAdvanceAfter(4);
    page.player.playCurrent();
    expect(page.store.playAttemptId.value).toBe(lastAttempt);
  });

  it("Repeat one sets the video to loop once a source was set, and Autoplay plays the next item when a video ends", () => {
    const page = setup();
    page.store.setRepeat("one");
    expect(page.elements.video.loop).toBe(false);
    page.play(VIDEO);
    expect(page.elements.video.loop).toBe(true);

    page.player.toggleAutoplay();
    page.player.videoEnded();
    expect(page.requests("/api/random")).toHaveLength(0);
    page.store.setRepeat("off");
    expect(page.elements.video.loop).toBe(false);
    page.player.videoEnded();
    expect(page.requests("/api/random")).toHaveLength(1);
  });

  it("steps Repeat from off to Repeat all, to Repeat one, and back to off with two files queued, Repeat all repeating no single file", async () => {
    vi.useFakeTimers();
    const page = setup();
    page.playVideo(VIDEO, 65);
    page.store.addToQueue([queuedItem(SECOND_VIDEO)], "end");
    const steps: string[] = [];
    for (let press = 0; press < 3; press++) {
      page.player.cycleRepeat();
      steps.push(`${page.store.repeat.value} loop=${page.elements.video.loop}`);
    }
    expect(steps).toEqual(["all loop=false", "one loop=true", "off loop=false"]);

    // With Autoplay off, Repeat all leaves a video at its end and a photo's timer stopped, as Repeat off does.
    page.store.setRepeat("all");
    const { video } = page.elements;
    video.currentTime = 65;
    video.paused = true;
    video.ended = true;
    page.player.videoPlayStateChanged();
    page.player.videoEnded();
    expect([video.currentTime, page.player.paused.value]).toEqual([65, true]);
    page.play(PHOTO);
    page.player.photoLoaded();
    await vi.advanceTimersByTimeAsync(60_000);
    expect([page.player.playButton.value.disabled, page.player.timeText.value, page.store.playAttemptId.value]).toEqual([true, "0:00 / 0:00", 2]);
    expect(page.requests("/api/random")).toHaveLength(0);
  });

  it("with one file queued, acts on Repeat all as Repeat one, the browser looping the file itself with no new session or play at its end, steps between off and Repeat one, and has Repeat all back once a file joins", async () => {
    const page = setup();
    page.player.toggleAutoplay();
    page.store.setRepeat("all");
    page.playVideo(VIDEO, 65);
    const attempt = page.store.playAttemptId.value;
    const sessions = page.requests("/api/playback/sessions").length;
    page.player.videoEnded();
    await answersArrive();
    expect([page.store.playAttemptId.value, page.requests("/api/playback/sessions").length, page.requests("/api/random").length]).toEqual([attempt, sessions, 0]);
    expect([page.elements.video.loop, page.store.repeat.value, page.store.repeatInEffect.value]).toEqual([true, "all", "one"]);

    const steps: string[] = [];
    for (let press = 0; press < 3; press++) {
      page.player.cycleRepeat();
      steps.push(`${page.store.repeat.value} loop=${page.elements.video.loop}`);
    }
    expect(steps).toEqual(["off loop=false", "one loop=true", "off loop=false"]);

    page.store.setRepeat("all");
    page.store.addToQueue([queuedItem(SECOND_VIDEO)], "end");
    expect([page.store.repeatInEffect.value, page.elements.video.loop]).toEqual(["all", false]);
  });

  it("waits for the user before anything plays, once paused, and at a video's end nothing plays on from, but not while it plays, on a photo without a timer, or as a video moves on from its end", () => {
    const page = setup();
    const { video } = page.elements;
    expect(page.player.paused.value).toBe(true);
    page.playVideo(VIDEO, 60);
    expect(page.player.paused.value).toBe(false);
    page.player.playOrPause();
    expect(page.player.paused.value).toBe(true);
    page.player.playOrPause();
    expect(page.player.paused.value).toBe(false);

    // The browser pauses a video at its end, then sends `ended`. With Autoplay off, nothing plays on from it.
    const reachEnd = () => {
      video.paused = true;
      video.ended = true;
      page.player.videoPlayStateChanged();
    };
    reachEnd();
    expect(page.player.paused.value).toBe(true);

    // With Autoplay on, its `ended` moves on to the next item, so the pause before it doesn't wait for the user.
    page.player.toggleAutoplay();
    page.playVideo(SECOND_VIDEO, 60);
    reachEnd();
    expect(page.player.paused.value).toBe(false);
    page.player.videoEnded();
    expect(page.requests("/api/random")).toHaveLength(1);
    expect(page.player.paused.value).toBe(false);

    page.player.toggleAutoplay();
    page.play(PHOTO);
    expect(page.player.playButton.value.disabled).toBe(true);
    expect(page.player.paused.value).toBe(false);
  });

  it("doesn't wait for the user between items, as autoplay or Next moves on to a pick or Previous or Next steps through the queue, while a step waits for its fresh session too", async () => {
    vi.useFakeTimers();
    const page = setup();
    const { video, photo } = page.elements;
    page.player.toggleAutoplay();
    page.playVideo(VIDEO, 60);
    const values: boolean[] = [];
    const stop = page.player.paused.subscribe((value) => values.push(value));

    // Autoplay moves on from the video's end to a pick, and Next picks again.
    page.answerRandom(SECOND_VIDEO, PHOTO);
    video.paused = true;
    video.ended = true;
    page.player.videoPlayStateChanged();
    page.player.videoEnded();
    await vi.advanceTimersByTimeAsync(0);
    expect(video.src).toContain("item-other");
    page.player.next();
    await vi.advanceTimersByTimeAsync(0);
    expect(photo.src).toContain("item-photo");

    // Previous waits for its fresh session with nothing shown, then Next steps forward to the photo again.
    const answer = holdSession(page, "item-other");
    page.player.previous();
    await vi.advanceTimersByTimeAsync(500);
    expect([video.style.display, photo.style.display]).toEqual(["none", "none"]);
    answer(sessionAnswer(SECOND_VIDEO));
    await vi.advanceTimersByTimeAsync(0);
    expect([video.src, video.style.display]).toEqual(["http://server/api/media/item-other?token=t", "block"]);
    page.player.next();
    await vi.advanceTimersByTimeAsync(0);
    expect(photo.style.display).toBe("block");

    stop();
    expect(values).not.toContain(true);
  });

  it("pauses a playing video for Auto-Pause and resumes it, and leaves a paused one paused", async () => {
    const page = setup();
    page.play(VIDEO);
    const { video } = page.elements;

    page.player.autoPause();
    expect(video.paused).toBe(true);
    expect(page.player.playButton.value.showsPause).toBe(false);
    page.player.autoResume();
    expect(video.paused).toBe(false);
    await entriesSent();
    expect(page.said("Auto-Pause changed playback.")).toEqual([
      { attempt: 1, hasCurrent: true, change: "pause", mediaType: "video" },
      { attempt: 1, hasCurrent: true, change: "resume", mediaType: "video" }
    ]);

    page.player.playOrPause();
    expect(video.paused).toBe(true);
    expect(page.player.playButton.value.showsPause).toBe(false);
    page.player.autoPause();
    page.player.autoResume();
    expect(video.paused).toBe(true);
  });

  it("holds a photo's timer for Auto-Pause and resumes it with the time it had left, without loading or recording it again", async () => {
    vi.useFakeTimers();
    const page = setup();
    page.player.toggleAutoplay();
    page.play(PHOTO);
    page.player.photoLoaded();
    await vi.advanceTimersByTimeAsync(10_000);

    page.player.autoPause();
    expect(page.player.playButton.value.showsPause).toBe(false);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(page.requests("/api/random")).toHaveLength(0);
    expect(page.player.timeText.value).toBe("0:10 / 0:15");

    page.player.autoResume();
    expect(page.store.playAttemptId.value).toBe(1);
    expect(page.player.playButton.value.showsPause).toBe(true);
    await vi.advanceTimersByTimeAsync(4_999);
    expect(page.requests("/api/random")).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(page.requests("/api/random")).toHaveLength(1);
    expect(page.requests("/api/record-playback")).toHaveLength(1);
  });

  it("holds a looping photo's timer for Auto-Pause and resumes it with the time it had left", async () => {
    vi.useFakeTimers();
    const page = setup();
    page.player.toggleAutoplay();
    page.store.setRepeat("one");
    page.play(PHOTO);
    await vi.advanceTimersByTimeAsync(12_000);

    page.player.autoPause();
    await vi.advanceTimersByTimeAsync(60_000);
    page.player.autoResume();
    await vi.advanceTimersByTimeAsync(2_999);
    // With Repeat one off, the bar shows the time it kept.
    page.store.setRepeat("off");
    expect(page.player.timeText.value).toBe("0:14 / 0:15");
    page.store.setRepeat("one");
    await vi.advanceTimersByTimeAsync(1);
    // It started over, rather than showing the photo again.
    page.store.setRepeat("off");
    expect(page.player.timeText.value).toBe("0:00 / 0:15");
    expect(page.store.playAttemptId.value).toBe(1);
    expect(page.requests("/api/random")).toHaveLength(0);
  });

  it("leaves playback as the user left it with Play/Pause while Auto-Pause held it", async () => {
    vi.useFakeTimers();
    const page = setup();
    page.play(VIDEO);
    const { video } = page.elements;

    page.player.autoPause();
    page.player.playOrPause();
    page.player.playOrPause();
    page.player.autoResume();
    expect(video.paused).toBe(true);

    page.player.toggleAutoplay();
    page.play(PHOTO);
    page.player.autoPause();
    page.player.playOrPause();
    expect(page.player.playButton.value.showsPause).toBe(true);
    page.player.playOrPause();
    page.player.autoResume();
    expect(page.player.playButton.value.showsPause).toBe(false);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(page.requests("/api/random")).toHaveLength(0);
  });

  it("neither resumes nor plays again an item that started while Auto-Pause held playback", async () => {
    vi.useFakeTimers();
    const page = setup();
    page.play(VIDEO);
    page.player.videoPlaying();
    await watchToEndWindow(page);
    const { video } = page.elements;
    page.player.autoPause();

    page.play(SECOND_VIDEO);
    // It doesn't play, as when the browser blocks its autoplay.
    video.pause();
    page.player.autoResume();
    await vi.advanceTimersByTimeAsync(0);

    expect(video.paused).toBe(true);
    expect(video.plays).toHaveLength(2);
    expect(page.store.playAttemptId.value).toBe(2);
    // The second item never played, so only the first, watched to its end window, counts.
    expect(page.requests("/api/record-playback").map((request) => request.body.itemId)).toEqual(["item-video"]);
  });

  it("starts a video a random pick answers with while Auto-Pause holds playback paused, ending Loading…, for Auto-Resume to play", async () => {
    vi.useFakeTimers();
    const page = setup();
    page.play(VIDEO);
    const { video } = page.elements;
    const answer = holdReply(page, "/api/random");
    page.player.next();
    page.player.autoPause();
    await vi.advanceTimersByTimeAsync(500);
    expect(page.store.loading.shown.value).toBe(true);

    answer(randomAnswer({ ...SECOND_VIDEO }));
    await vi.advanceTimersByTimeAsync(0);
    expect(video.src).toBe("http://server/api/media/item-other?token=t");
    expect(video.paused).toBe(true);
    expect(video.plays).toHaveLength(1);
    expect(page.player.playButton.value.showsPause).toBe(false);
    expect(page.store.loading.shown.value).toBe(false);
    expect(page.said("Auto-Pause changed playback.")).toContainEqual({ attempt: 2, hasCurrent: true, change: "pause", mediaType: "video" });

    page.player.autoResume();
    expect(video.plays).toEqual([
      "display=block muted=false src=http://server/api/media/item-video?token=t",
      "display=block muted=false src=http://server/api/media/item-other?token=t"
    ]);
  });

  it("holds the timer of a photo a random pick answers with while Auto-Pause holds playback, for Auto-Resume to run it", async () => {
    vi.useFakeTimers();
    const page = setup();
    page.player.toggleAutoplay();
    page.play(VIDEO);
    const answer = holdReply(page, "/api/random");
    page.player.next();
    page.player.autoPause();

    answer(randomAnswer({ ...PHOTO }));
    await vi.advanceTimersByTimeAsync(0);
    page.player.photoLoaded();
    expect(page.store.current.value?.itemId).toBe("item-photo");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(page.requests("/api/random")).toHaveLength(1);

    page.player.autoResume();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(page.requests("/api/random")).toHaveLength(2);
  });

  it("plays an item the user starts while Auto-Pause holds playback, once its queue step's answer comes, and Auto-Resume then changes nothing", async () => {
    vi.useFakeTimers();
    const page = setup();
    seedQueue(page, [VIDEO, SECOND_VIDEO], 1);
    page.player.autoPause();
    const answer = holdSession(page, "item-video");
    page.player.previous();

    answer(sessionAnswer(VIDEO));
    await vi.advanceTimersByTimeAsync(0);
    const { video } = page.elements;
    expect(video.plays).toHaveLength(1);
    page.player.autoResume();
    expect(video.plays).toHaveLength(1);
    expect(video.paused).toBe(false);
  });

  it.each<[string, (page: ReturnType<typeof setup>) => void | Promise<void>]>([
    ["Previous at the oldest entry", (page) => page.player.previous()],
    ["Random, which finds nothing", (page) => page.player.pickRandom()]
  ])("resumes what Auto-Pause paused when a press during its hold starts nothing: %s", async (_name, press) => {
    vi.useFakeTimers();
    const page = setup();
    page.play(VIDEO);
    const { video } = page.elements;
    page.player.autoPause();

    await press(page);
    await vi.advanceTimersByTimeAsync(0);
    expect(page.store.playAttemptId.value).toBe(1);
    page.player.autoResume();
    expect(video.paused).toBe(false);
    expect(video.plays).toHaveLength(2);
  });

  it("ends Auto-Pause's hold when the browser plays the video itself, as a media key does, so the next item plays", async () => {
    vi.useFakeTimers();
    const page = setup();
    page.player.toggleAutoplay();
    page.playVideo(VIDEO, 30);
    const { video } = page.elements;
    page.player.autoPause();

    // Not through the player's controls, as a media key, a headset's button, or the system's media controls play it.
    video.play();
    page.player.videoPlayStateChanged();
    page.answerRandom({ ...SECOND_VIDEO });
    video.ended = true;
    page.player.videoEnded();
    await vi.advanceTimersByTimeAsync(0);

    expect(video.src).toBe("http://server/api/media/item-other?token=t");
    expect(video.paused).toBe(false);
  });

  it("disables the scrub bar before anything plays, with the time at 0:00 / 0:00", () => {
    const page = setup();
    expect(page.player.seekBar.value).toEqual({ disabled: true, label: "Seek" });
    expect(page.player.playButton.value).toEqual({ disabled: false, showsPause: false });
    expect(page.player.timeText.value).toBe("0:00 / 0:00");
  });

  it("shows a photo's timer on the scrub bar with Autoplay on and Repeat one off, filling as it runs", async () => {
    vi.useFakeTimers();
    const page = setup();
    page.player.toggleAutoplay();
    page.play(PHOTO);
    const { seekSlider } = page.elements;

    expect(page.player.seekBar.value).toEqual({ disabled: false, label: "Photo timer" });
    expect(page.player.playButton.value).toEqual({ disabled: false, showsPause: true });
    expect([seekSlider.max, seekSlider.value, page.player.timeText.value]).toEqual(["15", "0", "0:00 / 0:15"]);
    await vi.advanceTimersByTimeAsync(5_250);
    page.frames.run();
    expect([seekSlider.value, page.player.timeText.value]).toEqual(["5.25", "0:05 / 0:15"]);
  });

  it("moves the bar every animation frame from a photo's timer while it runs, and stops once it is held", async () => {
    vi.useFakeTimers();
    const page = setup();
    page.player.toggleAutoplay();
    page.play(PHOTO);
    const { seekSlider } = page.elements;

    for (const at of ["0.016", "0.032", "0.048"]) {
      await vi.advanceTimersByTimeAsync(16);
      page.frames.run();
      expect([seekSlider.value, page.player.timeText.value]).toEqual([at, "0:00 / 0:15"]);
    }
    expect(page.frames.pending()).toBe(1);

    page.player.playOrPause();
    expect(page.frames.pending()).toBe(0);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(seekSlider.value).toBe("0.048");
    page.player.playOrPause();
    expect(page.frames.pending()).toBe(1);
    page.player.autoPause();
    expect(page.frames.pending()).toBe(0);
    page.player.autoResume();
    expect(page.frames.pending()).toBe(1);
  });

  it("shows a video's elapsed time in the shape of its length", () => {
    const page = setup();
    page.play(VIDEO);
    const { video } = page.elements;
    video.duration = 6517;
    page.player.videoMetadataLoaded();
    expect(page.player.timeText.value).toBe("0:00:00 / 1:48:37");

    video.currentTime = 746.4;
    page.player.videoTimeUpdated();
    expect(page.player.timeText.value).toBe("0:12:26 / 1:48:37");
  });

  it("moves the bar every animation frame from the video's time while it plays, and stops once it pauses", () => {
    const page = setup();
    page.play(VIDEO);
    const { video, seekSlider } = page.elements;
    video.duration = 120;
    page.player.videoMetadataLoaded();

    video.currentTime = 10.4;
    page.frames.run();
    expect([seekSlider.value, page.player.timeText.value]).toEqual(["10.4", "0:10 / 2:00"]);
    video.currentTime = 10.9;
    page.frames.run();
    expect([seekSlider.value, page.player.timeText.value]).toEqual(["10.9", "0:10 / 2:00"]);
    expect(page.frames.pending()).toBe(1);

    page.player.playOrPause();
    expect(page.frames.pending()).toBe(0);
    video.currentTime = 50;
    page.frames.run();
    expect(seekSlider.value).toBe("10.9");
    page.player.playOrPause();
    expect(page.frames.pending()).toBe(1);
    page.player.autoPause();
    expect(page.frames.pending()).toBe(0);
    page.player.autoResume();
    expect(page.frames.pending()).toBe(1);

    page.play(PHOTO);
    expect(page.frames.pending()).toBe(0);
    page.player.detach();
    expect(page.frames.pending()).toBe(0);
  });

  it("stops moving the bar once a video fails to load, and shows it can't be found in the notice", async () => {
    const page = setup();
    answerMissing(page, VIDEO);
    page.play(VIDEO, "library");
    expect(page.frames.pending()).toBe(1);

    // A source that fails fires no pause, so the video still reads as playing.
    page.player.videoFailed();
    expect(page.elements.video.paused).toBe(false);
    expect(page.frames.pending()).toBe(0);
    await vi.waitFor(() => expect(page.notices).toEqual(["Video file not found."]));
    expect(page.frames.pending()).toBe(0);
    expect(page.notified).toEqual([]);
  });

  it("holds and resumes a photo's timer with Play/Pause, keeping the time left, and moves it with the bar", async () => {
    vi.useFakeTimers();
    const page = setup();
    page.player.toggleAutoplay();
    page.play(PHOTO);
    await vi.advanceTimersByTimeAsync(5_000);

    page.player.playOrPause();
    expect(page.player.playButton.value.showsPause).toBe(false);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(page.player.timeText.value).toBe("0:05 / 0:15");
    expect(page.requests("/api/random")).toHaveLength(0);

    page.player.seek("12");
    expect([page.elements.seekSlider.value, page.player.timeText.value]).toEqual(["12", "0:12 / 0:15"]);
    page.player.playOrPause();
    expect(page.player.playButton.value.showsPause).toBe(true);
    await vi.advanceTimersByTimeAsync(2_999);
    expect(page.requests("/api/random")).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(page.requests("/api/random")).toHaveLength(1);
    expect(page.store.playAttemptId.value).toBe(1);
  });

  it("disables Play and the bar once a photo's timer has ended, with the time at 0:00 / 0:00, until the next item plays", async () => {
    vi.useFakeTimers();
    const page = setup();
    page.player.toggleAutoplay();
    page.play(PHOTO);
    const shown = () => ({ play: page.player.playButton.value, bar: page.player.seekBar.value, time: page.player.timeText.value });
    const ended = { play: { disabled: true, showsPause: false }, bar: { disabled: true, label: "Photo timer" }, time: "0:00 / 0:00" };

    // The pick at the end of the queue finds nothing, so the photo stays.
    await vi.advanceTimersByTimeAsync(15_000);
    expect(page.requests("/api/random")).toHaveLength(1);
    expect(page.notices).toEqual(["No eligible media for current filters."]);
    expect(shown()).toEqual(ended);
    expect(page.elements.seekSlider.value).toBe("0");
    expect(page.frames.pending()).toBe(0);

    page.player.playOrPause();
    page.player.seek("5");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(shown()).toEqual(ended);
    expect(page.elements.seekSlider.value).toBe("0");
    expect(page.requests("/api/random")).toHaveLength(1);
    expect(page.store.playAttemptId.value).toBe(1);

    page.answerRandom(VIDEO);
    page.player.next();
    await vi.advanceTimersByTimeAsync(0);
    expect(page.store.playAttemptId.value).toBe(2);
    expect(shown()).toEqual({ play: { disabled: false, showsPause: true }, bar: { disabled: false, label: "Seek" }, time: "0:00 / 0:00" });
  });

  it("disables Play and the bar on a photo with Autoplay off or Repeat one on, and Autoplay starts and clears its timer without showing it again", async () => {
    vi.useFakeTimers();
    const page = setup();
    page.play(PHOTO);
    page.player.photoLoaded();
    const disabled = { play: { disabled: true, showsPause: false }, bar: { disabled: true, label: "Photo timer" }, time: "0:00 / 0:00" };
    const shown = () => ({ play: page.player.playButton.value, bar: page.player.seekBar.value, time: page.player.timeText.value });
    expect(shown()).toEqual(disabled);
    page.player.playOrPause();
    page.player.seek("5");
    expect(shown()).toEqual(disabled);
    expect(page.store.playAttemptId.value).toBe(1);

    page.player.toggleAutoplay();
    expect(page.store.playAttemptId.value).toBe(1);
    expect(shown()).toEqual({ play: { disabled: false, showsPause: true }, bar: { disabled: false, label: "Photo timer" }, time: "0:00 / 0:15" });
    await vi.advanceTimersByTimeAsync(5_000);

    // Repeat one keeps the photo's time.
    page.store.setRepeat("one");
    expect(shown()).toEqual(disabled);
    expect(page.elements.seekSlider.value).toBe("0");
    await vi.advanceTimersByTimeAsync(2_000);
    page.store.setRepeat("off");
    expect(page.player.timeText.value).toBe("0:07 / 0:15");

    page.player.toggleAutoplay();
    expect(shown()).toEqual(disabled);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(page.requests("/api/random")).toHaveLength(0);
    expect(page.store.playAttemptId.value).toBe(1);
    expect(page.requests("/api/record-playback")).toHaveLength(1);
    expect(page.elements.photo.sources.filter(Boolean)).toHaveLength(1);
  });

  it("fills the bar's track up to its value as a video plays, after a drag, on a photo's timer, and empties it for a new item", async () => {
    vi.useFakeTimers();
    const page = setup();
    page.player.toggleAutoplay();
    page.play(VIDEO);
    const { video, seekSlider } = page.elements;
    expect(page.fill()).toBe(0);
    video.duration = 120;
    page.player.videoMetadataLoaded();
    video.currentTime = 30;
    page.player.videoTimeUpdated();
    expect(page.fill()).toBe(0.25);

    // The drag moves the bar itself, then asks for its seek.
    seekSlider.value = "90";
    page.player.seek("90");
    expect(page.fill()).toBe(0.75);

    page.play(PHOTO);
    expect(page.fill()).toBe(0);
    await vi.advanceTimersByTimeAsync(3_000);
    page.frames.run();
    expect(page.fill()).toBeCloseTo(0.2);
  });

  it("empties the bar for each new item, and shows a video's time from 0:00 until its length is known", async () => {
    vi.useFakeTimers();
    const page = setup();
    page.player.toggleAutoplay();
    page.play(PHOTO);
    await vi.advanceTimersByTimeAsync(5_000);

    page.play(VIDEO);
    expect([page.elements.seekSlider.value, page.player.timeText.value]).toEqual(["0", "0:00 / 0:00"]);
    expect(page.player.seekBar.value).toEqual({ disabled: false, label: "Seek" });
  });

  it("seeks a video by J and L's seconds within its length, showing the new time at once, and does nothing before the video's length is known", () => {
    const page = setup();
    const { video, seekSlider } = page.elements;
    page.play(VIDEO);
    page.player.seekBy(5);
    expect(video.currentTime).toBe(0);

    page.elements.video.duration = 65;
    page.player.videoMetadataLoaded();
    page.player.videoPlaying();
    video.currentTime = 10;
    page.player.seekBy(5);
    expect([video.currentTime, seekSlider.value, page.player.timeText.value]).toEqual([15, "15", "0:15 / 1:05"]);
    page.player.seekBy(-20);
    expect(video.currentTime).toBe(0);
    video.currentTime = 62;
    page.player.seekBy(5);
    expect(video.currentTime).toBe(65);

    page.playVideo(SECOND_VIDEO, Number.POSITIVE_INFINITY);
    video.currentTime = 10;
    page.player.seekBy(5);
    expect(video.currentTime).toBe(10);
  });

  it("shows the seek indicator for J, L, and a double-tap with the full step at the video's start and end too, and is seekable only where they seek", async () => {
    vi.useFakeTimers();
    const page = setup();
    const { video } = page.elements;
    /** The seconds each side of the seek indicator shows, back then forward, 0 while it's hidden. */
    const shown = () => [page.player.seekIndicator.back.value, page.player.seekIndicator.forward.value].map((side) => (side.shown ? side.seconds : 0));
    expect(page.player.seekable()).toBe(false);
    page.play(VIDEO);
    expect(page.player.seekable()).toBe(false);
    page.player.seekBy(-5);
    expect(shown()).toEqual([0, 0]);

    page.playVideo(VIDEO, 65);
    expect(page.player.seekable()).toBe(true);
    page.player.seekBy(-5);
    expect([video.currentTime, shown()]).toEqual([0, [5, 0]]);
    await vi.advanceTimersByTimeAsync(SEEK_INDICATOR_MS);
    video.currentTime = 63;
    page.player.seekBy(5);
    page.player.seekBy(5);
    expect([video.currentTime, shown()]).toEqual([65, [0, 10]]);
    await vi.advanceTimersByTimeAsync(SEEK_INDICATOR_MS);

    // A frame step and the scrub bar don't show it.
    page.playVideo(SECOND_VIDEO, 65);
    video.currentTime = 10;
    page.player.playOrPause();
    page.player.stepFrame(1);
    expect(video.currentTime).toBeCloseTo(10 + 1 / 30, 10);
    page.player.seek("30");
    expect([video.currentTime, shown()]).toEqual([30, [0, 0]]);

    page.playVideo(VIDEO, Number.POSITIVE_INFINITY);
    expect(page.player.seekable()).toBe(false);
    page.play(PHOTO);
    expect(page.player.seekable()).toBe(false);
    page.player.seekBy(5);
    expect(shown()).toEqual([0, 0]);
  });

  it("hides the seek indicator as a new item plays, starting its total over", () => {
    vi.useFakeTimers();
    const page = setup();
    const shown = () => [page.player.seekIndicator.back.value, page.player.seekIndicator.forward.value].map((side) => (side.shown ? side.seconds : 0));
    page.playVideo(VIDEO, 65);
    page.player.seekBy(5);
    expect(shown()).toEqual([0, 5]);

    page.playVideo(SECOND_VIDEO, 65);
    expect(shown()).toEqual([0, 0]);
    page.player.seekBy(5);
    expect(shown()).toEqual([0, 5]);
  });

  it("does nothing for J, L, or a frame step on a photo", async () => {
    vi.useFakeTimers();
    const page = setup();
    page.player.toggleAutoplay();
    page.play(PHOTO);
    await vi.advanceTimersByTimeAsync(3_000);
    // Holding the timer shows its time; a frame step needs a pause.
    page.player.playOrPause();
    expect(page.player.timeText.value).toBe("0:03 / 0:15");
    page.player.seekBy(5);
    page.player.stepFrame(1);
    page.player.playOrPause();
    expect(page.player.timeText.value).toBe("0:03 / 0:15");
  });

  it("steps a paused video a frame at 30 frames a second without the browser's frame timings, and not while it plays or past its last frame", () => {
    const page = setup();
    page.playVideo(VIDEO, 65);
    const { video } = page.elements;
    video.currentTime = 10;
    page.player.stepFrame(1);
    expect(video.currentTime).toBe(10);

    page.player.playOrPause();
    page.player.stepFrame(1);
    expect(video.currentTime).toBeCloseTo(10 + 1 / 30, 10);
    expect(page.elements.seekSlider.value).toBe(String(video.currentTime));
    page.player.stepFrame(-1);
    page.player.stepFrame(-1);
    expect(video.currentTime).toBeCloseTo(10 - 1 / 30, 10);
    video.currentTime = 0.01;
    page.player.stepFrame(-1);
    expect(video.currentTime).toBe(0);
    video.currentTime = 64.99;
    page.player.stepFrame(1);
    expect(video.currentTime).toBe(64.99);
  });

  it("steps a paused video from the frame shown by the frame length timed while it played, with the browser's frame timings, and times a new item's frames anew", () => {
    const page = setup({}, undefined, { frameTimings: true });
    page.playVideo(VIDEO, 65);
    const video = page.elements.video as ReturnType<typeof withFrameTimings<ReturnType<typeof fakeVideo>>>;
    // 25 frames a second: the frame shown at the pause starts at 0.4 s.
    for (let frame = 0; frame <= 10; frame++) video.showFrame(frame * 0.04);
    page.player.playOrPause();
    video.currentTime = 0.43;

    page.player.stepFrame(1);
    expect(video.currentTime).toBeCloseTo(0.46, 10);
    // Pressed again before that frame shows, it goes on a frame.
    page.player.stepFrame(1);
    expect(video.currentTime).toBeCloseTo(0.5, 10);
    video.showFrame(0.48);
    page.player.stepFrame(-1);
    page.player.stepFrame(-1);
    expect(video.currentTime).toBeCloseTo(0.42, 10);

    page.playVideo(SECOND_VIDEO, 30);
    page.player.playOrPause();
    video.currentTime = 5;
    page.player.stepFrame(1);
    expect(video.currentTime).toBeCloseTo(5 + 1 / 30, 10);
  });

  it("disables the scrub bar and leaves it empty on a video whose length is Infinity, as the browser reports an unknown length", () => {
    const page = setup();
    page.play(VIDEO);
    const { video, seekSlider } = page.elements;
    video.duration = Number.POSITIVE_INFINITY;
    page.player.videoMetadataLoaded();
    video.currentTime = 5;
    page.frames.run();

    expect(page.player.seekBar.value).toEqual({ disabled: true, label: "Seek" });
    expect([seekSlider.value, seekSlider.max, page.player.timeText.value]).toEqual(["0", "100", "0:05 / 0:00"]);

    page.play(SECOND_VIDEO);
    video.duration = 120;
    page.player.videoMetadataLoaded();
    expect(page.player.seekBar.value).toEqual({ disabled: false, label: "Seek" });
    expect(seekSlider.max).toBe("120");
  });

  it("Mute shows whether sound is muted before anything plays and on a photo, and applies to the next video", () => {
    const page = setup();
    expect(page.audio.muted.value).toBe(false);
    page.audio.toggleMute();
    expect(page.audio.muted.value).toBe(true);
    page.audio.toggleMute();
    page.audio.toggleMute();
    expect(page.audio.muted.value).toBe(true);

    page.play(VIDEO);
    expect(page.elements.video.muted).toBe(true);
    page.audio.toggleMute();
    expect(page.elements.video.muted).toBe(false);
    expect(page.audio.muted.value).toBe(false);

    page.play(PHOTO);
    expect(page.audio.muted.value).toBe(false);
    page.audio.toggleMute();
    expect(page.audio.muted.value).toBe(true);
    page.play(SECOND_VIDEO);
    expect(page.elements.video.plays.at(-1)).toBe("display=block muted=true src=http://server/api/media/item-other?token=t");
  });

  it("keeps Mute on this device, so the next page starts with sound muted as it was", () => {
    const page = setup();
    page.audio.toggleMute();
    expect(page.kept.get("rr_device.player.muted")).toBe("true");

    const next = setup({}, undefined, { saved: Object.fromEntries(page.kept) });
    expect(next.audio.muted.value).toBe(true);
    next.play(VIDEO);
    expect(next.elements.video.plays).toEqual(["display=block muted=true src=http://server/api/media/item-video?token=t"]);

    next.audio.toggleMute();
    expect(next.kept.get("rr_device.player.muted")).toBe("false");
  });

  it("hands a playing video to a new element, which plays on from where it was, and empties the one before it", () => {
    const page = setup();
    page.playVideo(VIDEO, 65);
    const previous = page.elements.video;
    previous.currentTime = 20;
    // With Autoplay off, Repeat one has the browser repeat the video, the new element too.
    page.store.setRepeat("one");

    page.player.renewVideo();
    expect(page.player.videoKey.value).toBe(1);
    const fresh = fakeVideo();
    page.player.takeOverVideo(fresh);
    expect(page.elements.video).toBe(fresh);
    expect([fresh.src, fresh.style.display, fresh.loop, fresh.paused]).toEqual(["http://server/api/media/item-video?token=t", "block", true, false]);
    expect([previous.src, previous.paused, previous.emptied]).toEqual(["", true, true]);
    expect(page.store.playAttemptId.value).toBe(1);

    // Its metadata places it where the one before it was.
    fresh.duration = 65;
    page.player.videoMetadataLoaded();
    expect(fresh.currentTime).toBe(20);
    page.player.videoPlaying();
    expect(page.player.playButton.value).toEqual({ disabled: false, showsPause: true });
  });

  it("keeps a paused video paused on the new element, and on a photo leaves the new element empty", () => {
    const page = setup();
    page.playVideo(VIDEO, 65);
    page.player.playOrPause();
    page.elements.video.currentTime = 8;
    page.player.renewVideo();
    const fresh = fakeVideo();
    page.player.takeOverVideo(fresh);
    expect([fresh.src, fresh.paused, fresh.plays]).toEqual(["http://server/api/media/item-video?token=t", true, []]);
    fresh.duration = 65;
    page.player.videoMetadataLoaded();
    expect(fresh.currentTime).toBe(8);
    expect(page.player.playButton.value.showsPause).toBe(false);

    const photoPage = setup();
    photoPage.play(PHOTO);
    photoPage.player.renewVideo();
    const empty = fakeVideo();
    photoPage.player.takeOverVideo(empty);
    expect([empty.src, empty.style.display, empty.plays]).toEqual(["", "none", []]);
  });

  it("counts a video whose pause is fading out as paused, so Play shows at once and Auto-Pause leaves it to the user", () => {
    let fading = false;
    const page = setup({}, {
      play: (video) => video.play(),
      pause() {
        fading = true;
      },
      pausing: () => fading,
      cancelPause() {
        fading = false;
      },
      setSilenced() {}
    });
    page.playVideo(VIDEO, 65);
    page.player.playOrPause();
    expect(page.elements.video.paused).toBe(false);
    expect(page.player.playButton.value).toEqual({ disabled: false, showsPause: false });

    page.player.autoPause();
    page.player.autoResume();
    expect(page.elements.video.plays).toHaveLength(1);
  });

  it("favorites and blacklists the playing item with the device's client id, each clearing the other", async () => {
    const page = setup();
    page.play(VIDEO);

    await page.player.toggleFavorite();
    expect(page.requests("/api/favorite")[0]!.body).toEqual({ itemId: "item-video", isFavorite: true, clientId: "client-1" });
    expect(page.player.favorite.value).toBe(true);

    await page.player.toggleBlacklist();
    expect(page.requests("/api/blacklist")[0]!.body).toEqual({ itemId: "item-video", isBlacklisted: true, clientId: "client-1" });
    expect([page.player.favorite.value, page.player.blacklisted.value]).toEqual([false, true]);

    page.replies.set("/api/favorite", () => json({}, 500));
    await page.player.toggleFavorite();
    page.replies.set("/api/favorite", () => json({ error: FILE_NOT_IN_LIBRARY }, 404));
    await page.player.toggleFavorite();
    expect(page.notices).toEqual(["Favorite update failed.", `Favorite update failed: ${FILE_NOT_IN_LIBRARY}`]);
    expect(page.player.blacklisted.value).toBe(true);
    // Each change it made pops up as Your actions, with the file's name without the extension, and replaces the one before.
    expect(page.notified).toEqual([
      { kind: "actions", text: "Added to favorites", detail: "clip", key: "flag" },
      { kind: "actions", text: "Blacklisted", detail: "clip", key: "flag" }
    ]);
  });

  it("says a favorite or blacklist was removed, naming the item the request acted on", async () => {
    const page = setup();
    page.play({ ...VIDEO, isFavorite: true });
    await page.player.toggleFavorite();

    page.play({ ...SECOND_VIDEO, isBlacklisted: true });
    let answer: (response: Response) => void = () => {};
    page.replies.set("/api/blacklist", () => new Promise<Response>((resolve) => (answer = resolve)) as unknown as Response);
    const removing = page.player.toggleBlacklist();
    // Another item plays before the server answers.
    page.play(PHOTO);
    answer(flagAnswer({ itemId: "item-other", isBlacklisted: false }));
    await removing;
    expect(page.notified).toEqual([
      { kind: "actions", text: "Removed from favorites", detail: "clip", key: "flag" },
      { kind: "actions", text: "Removed from blacklist", detail: "other", key: "flag" }
    ]);
  });

  it("leaves a favorite or blacklist answer that arrives after Next off the item playing then, and a step back shows the server's state", async () => {
    const page = setup();
    page.play(VIDEO);
    const answer = holdReply(page, "/api/favorite");
    const favoriting = page.player.toggleFavorite();
    // Another item plays before the server answers.
    page.play(SECOND_VIDEO);
    answer(flagAnswer({ itemId: "item-video", isFavorite: true }));
    await favoriting;

    expect([page.store.current.value?.itemId, page.store.current.value?.isFavorite, page.player.favorite.value]).toEqual([
      "item-other",
      false,
      false
    ]);
    // The step back's play answer brings the item's state as the server has it.
    page.sessions.set("item-video", () => sessionAnswer({ ...VIDEO, isFavorite: true }));
    page.player.previous();
    await vi.waitFor(() => expect([page.store.current.value?.itemId, page.player.favorite.value]).toEqual(["item-video", true]));
    expect(page.notified).toEqual([{ kind: "actions", text: "Added to favorites", detail: "clip", key: "flag" }]);
  });

  it("reads the playing item again on a resync, and shows the favorite and blacklist the server reads", async () => {
    const page = setup();
    page.play(VIDEO);
    page.replies.set("/api/library/item", () =>
      json(testItemResponse({ id: VIDEO.id, fileName: VIDEO.fileName, isBlacklisted: true }))
    );
    page.emit("resyncRequired", {});
    expect(page.requests("/api/library/item").map((request) => request.body)).toEqual([{ id: "item-video" }]);
    await vi.waitFor(() => expect([page.player.favorite.value, page.player.blacklisted.value]).toEqual([false, true]));
  });

  it("shows the favorite and blacklist a play answer gives, over an item-state event from before it", async () => {
    const page = setup();
    page.play(SECOND_VIDEO);
    page.emit("itemStateChanged", { itemId: "item-video", path: VIDEO.id, isFavorite: true, isBlacklisted: false, clientId: "another-client" });
    // The server's answer is newer than the event, as when this device missed a later change's event.
    page.answerRandom({ ...VIDEO, isFavorite: false, isBlacklisted: false });
    await page.player.pickRandom();

    expect(page.store.current.value?.itemId).toBe("item-video");
    expect([page.player.favorite.value, page.player.blacklisted.value]).toEqual([false, false]);
  });

  it("shows a favorite or blacklist that couldn't reach the server in the notice, leaving the buttons as they were", async () => {
    const page = setup();
    page.play(VIDEO);
    const unreachable = () => {
      throw new TypeError("Load failed");
    };
    page.replies.set("/api/favorite", unreachable);
    page.replies.set("/api/blacklist", unreachable);

    await expect(page.player.toggleFavorite()).resolves.toBeUndefined();
    await expect(page.player.toggleBlacklist()).resolves.toBeUndefined();
    expect(page.notices).toEqual([
      "Favorite update failed: Couldn't reach the server.",
      "Blacklist update failed: Couldn't reach the server."
    ]);
    expect([page.player.favorite.value, page.player.blacklisted.value]).toEqual([false, false]);
  });

  it("applies item-state events to the playing item only, and pops up another device's change", () => {
    const page = setup();
    page.play(VIDEO);
    page.emit("itemStateChanged", { itemId: "item-video", path: "/media/clip.mp4", isFavorite: true, isBlacklisted: false });
    expect(page.player.favorite.value).toBe(true);

    page.play(SECOND_VIDEO);
    page.emit("itemStateChanged", { itemId: "item-video", path: "/media/clip.mp4", isFavorite: false, isBlacklisted: true });
    expect(page.player.blacklisted.value).toBe(false);

    // The file's name without the extension shows on the second line, which the log leaves out, as it does every popup's.
    expect(page.notified).toEqual([
      { kind: "devices", text: "Added to favorites on another device", detail: "clip", key: "sync:item-video" },
      { kind: "devices", text: "Blacklisted on another device", detail: "clip", key: "sync:item-video" }
    ]);
  });

  it("applies a batch's item states to the playing item, and pops up another device's batch once with no second line", () => {
    const page = setup();
    page.play(VIDEO);
    const batch = (clientId: string | null) => ({
      flag: "blacklist",
      value: true,
      count: 2,
      items: [
        { itemId: "item-video", isFavorite: false, isBlacklisted: true, previousIsFavorite: true, previousIsBlacklisted: false },
        { itemId: "item-other", isFavorite: false, isBlacklisted: true, previousIsFavorite: false, previousIsBlacklisted: false }
      ],
      clientId
    });
    page.emit("bulkItemStateChanged", batch("client-1"));
    expect([page.player.favorite.value, page.player.blacklisted.value]).toEqual([false, true]);
    expect(page.notified).toEqual([]);

    page.emit("bulkItemStateChanged", batch("another-client"));
    expect(page.notified).toEqual([{ kind: "devices", text: "Blacklisted 2 items on another device", key: "sync-bulk" }]);
  });

  it("tells an item leaving the blacklist from one leaving the favorites, by its state before the change", () => {
    const page = setup();
    const change = (before: { previousIsFavorite?: boolean; previousIsBlacklisted?: boolean }) =>
      page.emit("itemStateChanged", { itemId: "item-video", path: "C:\\media\\clip.mp4", isFavorite: false, isBlacklisted: false, ...before });
    change({ previousIsFavorite: false, previousIsBlacklisted: true });
    change({ previousIsFavorite: true, previousIsBlacklisted: false });
    // An event that doesn't say reads as leaving the favorites, as before.
    change({});
    expect(page.notified.map((request) => [request.text, request.detail])).toEqual([
      ["Removed from blacklist on another device", "clip"],
      ["Removed from favorites on another device", "clip"],
      ["Removed from favorites on another device", "clip"]
    ]);
  });

  it("pops up nothing for this device's own change, which it already said, and another client's or one without a client id", () => {
    const page = setup();
    page.play(VIDEO);
    const event = { itemId: "item-video", path: "/media/clip.mp4", isFavorite: true, isBlacklisted: false };

    page.emit("itemStateChanged", { ...event, clientId: "client-1" });
    // Its own change still updates the buttons and the cache.
    expect(page.player.favorite.value).toBe(true);
    expect(page.notified).toEqual([]);

    page.emit("itemStateChanged", { ...event, clientId: "client-2" });
    page.emit("itemStateChanged", { ...event, clientId: null });
    page.emit("itemStateChanged", event);
    expect(page.notified.map((request) => request.text)).toEqual([
      "Added to favorites on another device",
      "Added to favorites on another device",
      "Added to favorites on another device"
    ]);
  });

  it("shows the time and moves the slider as the video plays, and seeks only once the duration is known", () => {
    const page = setup();
    page.play(VIDEO);
    const { video, seekSlider } = page.elements;

    page.player.seek("30");
    expect(video.currentTime).toBe(0);
    video.duration = 125.4;
    page.player.videoMetadataLoaded();
    expect([seekSlider.max, page.player.timeText.value]).toEqual(["125.4", "0:00 / 2:05"]);

    video.currentTime = 61.9;
    page.player.videoTimeUpdated();
    expect([seekSlider.value, page.player.timeText.value]).toEqual(["61.9", "1:01 / 2:05"]);
    page.player.seek("90");
    expect(video.currentTime).toBe(90);
  });
});

describe("autoplay modes and Repeat one stops autoplay", () => {
  /** Lets a random pick the timer or the video's end started answer. */
  const settle = () => vi.advanceTimersByTimeAsync(0);

  it("in Timer mode, advances a playing video after Advance after, counted from when it first plays, and a pause by the user or Auto-Pause holds the timer", async () => {
    vi.useFakeTimers();
    const page = setup();
    page.store.setAdvanceAfter(4);
    page.store.setAutoplayMode("timer");
    page.player.toggleAutoplay();
    page.answerRandom(SECOND_VIDEO);
    page.play(VIDEO);
    page.elements.video.duration = 65;
    page.player.videoMetadataLoaded();

    // Loading doesn't count.
    await vi.advanceTimersByTimeAsync(10_000);
    expect(page.requests("/api/random")).toHaveLength(0);
    page.player.videoPlaying();
    await vi.advanceTimersByTimeAsync(1_000);
    page.player.playOrPause();
    await vi.advanceTimersByTimeAsync(60_000);
    page.player.playOrPause();
    await vi.advanceTimersByTimeAsync(1_000);
    page.player.autoPause();
    await vi.advanceTimersByTimeAsync(60_000);
    page.player.autoResume();
    await vi.advanceTimersByTimeAsync(1_999);
    expect(page.requests("/api/random")).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(page.requests("/api/random")).toHaveLength(1);
    await settle();
    expect(page.elements.video.src).toContain("item-other");
    expect(page.said("The video's timer ran out.")).toContainEqual({ attempt: 1, hasCurrent: true });
  });

  it("gives a playing video's timer a new Advance after, keeping the time it has run", async () => {
    vi.useFakeTimers();
    const page = setup();
    page.store.setAdvanceAfter(10);
    page.store.setAutoplayMode("timer");
    page.player.toggleAutoplay();
    page.playVideo(VIDEO, 65);
    await vi.advanceTimersByTimeAsync(3_000);

    page.store.setAdvanceAfter(5);
    await vi.advanceTimersByTimeAsync(1_999);
    expect(page.requests("/api/random")).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(page.requests("/api/random")).toHaveLength(1);
  });

  it("in Normal mode, plays a video to its end, and in Timer mode a video shorter than Advance after advances at its end, with Repeat one off", async () => {
    vi.useFakeTimers();
    const page = setup();
    page.store.setAdvanceAfter(4);
    page.player.toggleAutoplay();
    page.answerRandom(SECOND_VIDEO, SECOND_VIDEO);
    page.playVideo(VIDEO, 65);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(page.requests("/api/random")).toHaveLength(0);
    page.player.videoEnded();
    expect(page.requests("/api/random")).toHaveLength(1);
    await settle();

    page.store.setAutoplayMode("timer");
    page.playVideo(VIDEO, 3);
    expect(page.elements.video.loop).toBe(false);
    page.player.videoEnded();
    expect(page.requests("/api/random")).toHaveLength(2);
  });

  it("with Repeat one stops autoplay on, advances nothing with Autoplay and Repeat one on: a video repeats whole in Normal mode, and a photo stays in either mode, only its timer starting over", async () => {
    vi.useFakeTimers();
    const page = setup();
    page.store.setAdvanceAfter(4);
    page.player.toggleAutoplay();
    page.store.setRepeat("one");
    page.playVideo(VIDEO, 65);
    expect(page.elements.video.loop).toBe(true);
    expect(page.stretch().hidden).toBe(true);
    await watchToEndWindow(page);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(page.requests("/api/random")).toHaveLength(0);

    page.play(PHOTO);
    page.player.photoLoaded();
    const sources = [...page.elements.photo.sources];
    await vi.advanceTimersByTimeAsync(12_000);
    page.store.setAutoplayMode("timer");
    await vi.advanceTimersByTimeAsync(12_000);
    expect(page.requests("/api/random")).toHaveLength(0);
    expect(page.elements.photo.sources).toEqual(sources);
    expect(page.elements.photo.style.display).toBe("block");
    expect(page.store.playAttemptId.value).toBe(2);
    expect(page.requests("/api/record-playback")).toHaveLength(2);
    expect(page.store.loading.shown.value).toBe(false);
    expect([page.player.playButton.value.disabled, page.player.seekBar.value.disabled, page.player.timeText.value]).toEqual([true, true, "0:00 / 0:00"]);
  });

  it("in Timer mode, with Repeat one stops autoplay on, repeats a stretch of Advance after seconds from the video's start, where a seek lands, or where it is when Repeat one turns on, and shows it on the scrub bar", async () => {
    vi.useFakeTimers();
    const page = setup();
    page.store.setAdvanceAfter(10);
    page.store.setAutoplayMode("timer");
    page.player.toggleAutoplay();
    page.store.setRepeat("one");
    page.playVideo(VIDEO, 120);
    const { video } = page.elements;
    const source = video.src;
    expect(video.loop).toBe(false);
    expect(page.stretch()).toEqual({ hidden: false, from: "0", to: String(10 / 120) });

    video.currentTime = 10.1;
    page.player.videoTimeUpdated();
    expect(video.currentTime).toBe(0);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(page.requests("/api/random")).toHaveLength(0);

    page.player.seek("60");
    expect(page.stretch()).toEqual({ hidden: false, from: "0.5", to: String(70 / 120) });
    video.currentTime = 70.2;
    page.player.videoTimeUpdated();
    expect(video.currentTime).toBe(60);

    // A stretch the video's end cuts short starts over as the video ends.
    page.player.seek("115");
    expect(page.stretch().to).toBe("1");
    const plays = video.plays.length;
    page.player.videoEnded();
    expect(video.currentTime).toBe(115);
    expect(video.plays).toHaveLength(plays + 1);
    expect(video.src).toBe(source);
    expect(page.store.playAttemptId.value).toBe(1);
    expect(page.requests("/api/random")).toHaveLength(0);
    expect(page.requests("/api/record-playback")).toHaveLength(1);

    page.store.setRepeat("off");
    expect(page.stretch().hidden).toBe(true);
    video.currentTime = 30;
    page.store.setRepeat("one");
    expect(page.stretch()).toEqual({ hidden: false, from: "0.25", to: String(40 / 120) });

    // Normal mode repeats the whole video, and shows no stretch.
    page.store.setAutoplayMode("normal");
    expect([page.stretch().hidden, video.loop]).toEqual([true, true]);
  });

  it("in Timer mode, with Repeat one stops autoplay on, starts the stretch where J, L, or a frame step lands, as a seek by the bar does", async () => {
    vi.useFakeTimers();
    const page = setup();
    page.store.setAdvanceAfter(10);
    page.store.setAutoplayMode("timer");
    page.player.toggleAutoplay();
    page.store.setRepeat("one");
    page.playVideo(VIDEO, 120);
    const { video } = page.elements;

    video.currentTime = 50;
    page.player.seekBy(10);
    expect(video.currentTime).toBe(60);
    expect(page.stretch()).toEqual({ hidden: false, from: "0.5", to: String(70 / 120) });
    page.player.seekBy(-30);
    expect(page.stretch()).toEqual({ hidden: false, from: "0.25", to: String(40 / 120) });

    page.player.playOrPause();
    video.currentTime = 90;
    page.player.stepFrame(1);
    expect(video.currentTime).toBeCloseTo(90 + 1 / 30, 10);
    expect(Number(page.stretch().from)).toBeCloseTo((90 + 1 / 30) / 120, 10);
  });

  it("in Timer mode, starts the stretch a seek to the video's end lands on Advance after seconds before the end, or at 0 for a shorter video, and lets the browser repeat a stretch that is the whole video", async () => {
    vi.useFakeTimers();
    const page = setup();
    page.store.setAdvanceAfter(10);
    page.store.setAutoplayMode("timer");
    page.player.toggleAutoplay();
    page.store.setRepeat("one");
    page.playVideo(VIDEO, 120);
    const { video } = page.elements;

    page.player.seek("120");
    expect([video.currentTime, video.loop]).toEqual([110, false]);
    expect(page.stretch()).toEqual({ hidden: false, from: String(110 / 120), to: "1" });

    // A video no longer than Advance after: its stretch from 0 is the whole video, which the browser repeats itself.
    page.playVideo(VIDEO, 3);
    expect([video.loop, page.stretch()]).toEqual([true, { hidden: false, from: "0", to: "1" }]);
    page.player.seek("1");
    expect([video.loop, page.stretch().from]).toEqual([false, String(1 / 3)]);
    page.player.seek("3");
    expect([video.currentTime, video.loop, page.stretch().from]).toEqual([0, true, "0"]);
    page.store.setAdvanceAfter(2);
    expect([video.loop, page.stretch().to]).toEqual([false, String(2 / 3)]);
    expect(page.requests("/api/random")).toHaveLength(0);
  });

  it("in Timer mode, starts a stretch that begins to apply while the video sits at its end as a seek to the end does, and the video there", () => {
    const page = setup();
    page.store.setAdvanceAfter(10);
    page.store.setAutoplayMode("timer");
    page.playVideo(VIDEO, 120);
    const { video } = page.elements;

    // With Autoplay and Repeat one off, the video plays to its end and stays there.
    video.currentTime = 120;
    video.pause();
    page.player.videoPlayStateChanged();
    page.player.videoEnded();
    page.player.toggleAutoplay();
    page.store.setRepeat("one");
    expect([video.currentTime, video.loop]).toEqual([110, false]);
    expect(page.stretch()).toEqual({ hidden: false, from: String(110 / 120), to: "1" });

    // A video no longer than Advance after starts its stretch at 0, which is the whole video, so the browser repeats it.
    page.store.setRepeat("off");
    page.player.toggleAutoplay();
    page.playVideo(VIDEO, 3);
    video.currentTime = 3;
    video.pause();
    page.player.videoPlayStateChanged();
    page.player.videoEnded();
    page.store.setRepeat("one");
    page.player.toggleAutoplay();
    expect([video.currentTime, video.loop]).toEqual([0, true]);
    expect(page.stretch()).toEqual({ hidden: false, from: "0", to: "1" });
    expect(page.requests("/api/random")).toHaveLength(0);
  });

  it("with Repeat one stops autoplay off, goes on with Repeat one on: a photo advances with its timer on the bar, a video shorter than Advance after repeats until it has run, and a longer one advances at the timer in Timer mode and at its end in Normal mode", async () => {
    vi.useFakeTimers();
    const page = setup();
    page.store.setAdvanceAfter(4);
    page.store.setRepeatOneStopsAutoplay(false);
    page.player.toggleAutoplay();
    page.store.setRepeat("one");
    page.answerRandom(SECOND_VIDEO, SECOND_VIDEO, SECOND_VIDEO, SECOND_VIDEO, SECOND_VIDEO);
    const picks = () => page.requests("/api/random").length;

    page.play(PHOTO);
    expect([page.player.playButton.value.disabled, page.player.seekBar.value.disabled]).toEqual([false, false]);
    await vi.advanceTimersByTimeAsync(4_000);
    expect(picks()).toBe(1);
    await settle();

    // Normal mode: a short video finishes the repeat in progress once the timer has run, then advances.
    page.playVideo(VIDEO, 3);
    expect(page.elements.video.loop).toBe(true);
    await vi.advanceTimersByTimeAsync(4_000);
    expect(picks()).toBe(1);
    expect(page.elements.video.loop).toBe(false);
    page.player.videoEnded();
    expect(picks()).toBe(2);
    await settle();

    page.playVideo(VIDEO, 65);
    expect(page.elements.video.loop).toBe(false);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(picks()).toBe(2);
    page.player.videoEnded();
    expect(picks()).toBe(3);
    await settle();

    // Timer mode: a short video advances once the timer has run, mid-repeat, and so does a longer one.
    page.store.setAutoplayMode("timer");
    page.playVideo(VIDEO, 3);
    expect(page.elements.video.loop).toBe(true);
    await vi.advanceTimersByTimeAsync(4_000);
    expect(picks()).toBe(4);
    await settle();
    page.playVideo(VIDEO, 65);
    await vi.advanceTimersByTimeAsync(4_000);
    expect(picks()).toBe(5);
    expect(page.stretch().hidden).toBe(true);
  });

  it("with Autoplay off, repeats a video whole and a photo with Repeat one on in either mode", async () => {
    vi.useFakeTimers();
    const page = setup();
    page.store.setAdvanceAfter(4);
    page.store.setRepeat("one");
    for (const mode of ["normal", "timer"] as const) {
      page.store.setAutoplayMode(mode);
      page.playVideo(VIDEO, 65);
      expect([mode, page.elements.video.loop, page.stretch().hidden]).toEqual([mode, true, true]);
      await vi.advanceTimersByTimeAsync(60_000);
      page.play(PHOTO);
      const attempt = page.store.playAttemptId.value;
      await vi.advanceTimersByTimeAsync(60_000);
      expect([mode, page.store.playAttemptId.value, page.elements.photo.style.display]).toEqual([mode, attempt, "block"]);
    }
    expect(page.requests("/api/random")).toHaveLength(0);
  });

  it("keeps a photo on screen and its time as Repeat one turns on and off, running on a timer the user paused once Repeat one hides the bar, and leaving one Auto-Pause holds", async () => {
    vi.useFakeTimers();
    const page = setup();
    page.player.toggleAutoplay();
    page.play(PHOTO);
    page.player.photoLoaded();
    await vi.advanceTimersByTimeAsync(5_000);

    page.store.setRepeat("one");
    await vi.advanceTimersByTimeAsync(2_000);
    page.store.setRepeat("off");
    expect(page.player.timeText.value).toBe("0:07 / 0:15");

    page.player.playOrPause();
    page.store.setRepeat("one");
    await vi.advanceTimersByTimeAsync(3_000);
    page.store.setRepeat("off");
    expect([page.player.timeText.value, page.player.playButton.value.showsPause]).toEqual(["0:10 / 0:15", true]);

    page.player.autoPause();
    page.store.setRepeat("one");
    await vi.advanceTimersByTimeAsync(60_000);
    page.store.setRepeat("off");
    expect([page.player.timeText.value, page.player.playButton.value.showsPause]).toEqual(["0:10 / 0:15", false]);
    page.player.autoResume();
    expect(page.player.playButton.value.showsPause).toBe(true);

    // The same holds for Repeat one stops autoplay, which hides the bar too.
    page.store.setRepeat("one");
    page.store.setRepeatOneStopsAutoplay(false);
    page.player.playOrPause();
    page.store.setRepeatOneStopsAutoplay(true);
    await vi.advanceTimersByTimeAsync(1_000);
    page.store.setRepeatOneStopsAutoplay(false);
    expect([page.player.timeText.value, page.player.playButton.value.showsPause]).toEqual(["0:11 / 0:15", true]);

    expect(page.store.playAttemptId.value).toBe(1);
    expect(page.elements.photo.sources.filter(Boolean)).toHaveLength(1);
    // It has shown for 11 s of its 15, its count held while Auto-Pause held it, so its play hasn't counted yet.
    expect(page.requests("/api/record-playback")).toHaveLength(0);
  });

  it("starts a photo's ended timer over when Repeat one makes it repeat, but not while autoplay still goes on, and stops it with Autoplay and Repeat one off", async () => {
    vi.useFakeTimers();
    const page = setup();
    page.player.toggleAutoplay();
    page.play(PHOTO);
    // The pick at the end of the photo's timer finds nothing, so the photo stays, its timer ended.
    await vi.advanceTimersByTimeAsync(15_000);
    expect(page.requests("/api/random")).toHaveLength(1);

    page.store.setRepeatOneStopsAutoplay(false);
    page.store.setRepeat("one");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(page.requests("/api/random")).toHaveLength(1);
    expect(page.player.playButton.value.disabled).toBe(true);

    page.store.setRepeat("off");
    page.store.setRepeatOneStopsAutoplay(true);
    page.store.setRepeat("one");
    await vi.advanceTimersByTimeAsync(2_000);
    page.store.setRepeat("off");
    expect(page.player.timeText.value).toBe("0:02 / 0:15");

    page.player.toggleAutoplay();
    expect(page.player.timeText.value).toBe("0:00 / 0:00");
    page.store.setRepeat("one");
    page.store.setRepeat("off");
    page.player.toggleAutoplay();
    expect(page.player.timeText.value).toBe("0:00 / 0:15");
    expect(page.store.playAttemptId.value).toBe(1);
  });
});

describe("the loop", () => {
  /** The classes the player set on the stretch behind the scrub bar. */
  const stretchClasses = (page: ReturnType<typeof setup>) => [...page.elements.seekStretch.classes].sort();

  it.each(["off", "normal", "timer"] as const)(
    "with Autoplay %s, holds the video on the stretch between its markers whatever Repeat says, with Repeat one stops autoplay off, as the video plays up to the end marker, only moving its position and leaving Repeat as it was",
    async (mode) => {
      vi.useFakeTimers();
      for (const repeat of ["off", "all", "one"] as const) {
        const page = setup();
        page.store.setAdvanceAfter(10);
        page.store.setRepeatOneStopsAutoplay(false);
        page.store.setRepeat(repeat);
        if (mode !== "off") {
          page.store.setAutoplayMode(mode);
          page.player.toggleAutoplay();
        }
        page.answerRandom(SECOND_VIDEO);
        page.playVideo(VIDEO, 120);
        const { video } = page.elements;
        const source = video.src;
        video.currentTime = 30;
        page.player.setLoopMark("start", 20);
        page.player.setLoopMark("end", 50);
        expect([repeat, page.store.repeat.value, video.loop, video.currentTime]).toEqual([repeat, repeat, false, 30]);
        expect([repeat, page.stretch(), stretchClasses(page)]).toEqual([repeat, { hidden: false, from: String(20 / 120), to: String(50 / 120) }, ["marked"]]);
        expect(page.player.loopMarks.value).toEqual({ start: 20 / 120, end: 50 / 120 });
        video.currentTime = 50.1;
        page.player.videoTimeUpdated();
        expect([repeat, video.currentTime]).toEqual([repeat, 20]);
        video.currentTime = 50.02;
        page.frames.run();
        expect([repeat, video.currentTime]).toEqual([repeat, 20]);
        await vi.advanceTimersByTimeAsync(120_000);
        // The stretch ends before the video's end window, so its play never counts.
        expect([repeat, page.requests("/api/random").length, page.store.playAttemptId.value, video.src, page.requests("/api/record-playback").length]).toEqual([repeat, 0, 1, source, 0]);
      }
    }
  );

  it("lets a seek past the end marker play on to the video's end, which goes back to the start marker without loading again, logging, or recording another play, and a seek before the start marker play into the stretch", async () => {
    const page = setup();
    page.playVideo(VIDEO, 120);
    const { video } = page.elements;
    const source = video.src;
    page.player.setLoopMark("start", 20);
    page.player.setLoopMark("end", 50);
    expect(video.currentTime).toBe(20);

    page.player.seek("80");
    video.currentTime = 80.25;
    page.player.videoTimeUpdated();
    page.frames.run();
    expect(video.currentTime).toBe(80.25);

    // The browser pauses the video at its end just before its `ended`, which doesn't wait for the user.
    video.currentTime = 120;
    video.paused = true;
    video.ended = true;
    page.player.videoPlayStateChanged();
    expect(page.player.paused.value).toBe(false);
    const plays = video.plays.length;
    page.player.videoEnded();
    expect([video.currentTime, video.plays.length]).toEqual([20, plays + 1]);
    page.player.videoPlaying();
    await entriesSent();
    expect(page.said("Playing.")).toHaveLength(1);
    await vi.waitFor(() => expect(page.requests("/api/record-playback")).toHaveLength(1));
    expect([video.src, page.store.playAttemptId.value, page.store.loading.shown.value]).toEqual([source, 1, false]);

    page.player.seek("5");
    video.currentTime = 30;
    page.player.videoTimeUpdated();
    video.currentTime = 50.1;
    page.player.videoTimeUpdated();
    expect(video.currentTime).toBe(20);
  });

  it("turns on with a start marker set alone, the end marker at the video's end, or an end marker set alone, the start marker at its start", () => {
    const page = setup();
    page.playVideo(VIDEO, 120);
    const { video } = page.elements;

    page.player.setLoopMark("start", 100);
    expect(video.currentTime).toBe(100);
    expect([page.stretch(), stretchClasses(page)]).toEqual([{ hidden: false, from: String(100 / 120), to: "1" }, ["marked"]]);
    expect([page.player.loopMarks.value, video.loop]).toEqual([{ start: 100 / 120, end: 1 }, false]);
    video.currentTime = 120;
    page.player.videoTimeUpdated();
    expect(video.currentTime).toBe(120);
    page.player.videoEnded();
    expect(video.currentTime).toBe(100);

    page.player.setLoop(false);
    page.player.setLoopMark("end", 30);
    expect(video.currentTime).toBe(0);
    expect([page.stretch(), stretchClasses(page)]).toEqual([{ hidden: false, from: "0", to: "0.25" }, ["marked"]]);
    expect([page.player.loopMarks.value, video.loop]).toEqual([{ start: 0, end: 0.25 }, false]);
    video.currentTime = 30.1;
    page.player.videoTimeUpdated();
    expect(video.currentTime).toBe(0);
  });

  it("turns on from Loop with its markers at the video's start and end, leaving the video where it is, and the browser repeats the video itself while they're there", () => {
    const page = setup();
    page.player.toggleAutoplay();
    page.playVideo(VIDEO, 120);
    const { video } = page.elements;
    video.currentTime = 30;
    expect(page.player.loopReason()).toBeNull();

    page.player.setLoop(true);
    expect([page.player.loopMarks.value, video.loop, video.currentTime]).toEqual([{ start: 0, end: 1 }, true, 30]);
    expect([page.stretch(), stretchClasses(page)]).toEqual([{ hidden: false, from: "0", to: "1" }, ["marked"]]);

    // A drag away from the video's end hands the repeat back to the player, and back again.
    page.player.dragLoopMark("end", 100);
    page.player.endLoopMarkDrag();
    expect([page.player.loopMarks.value, video.loop, video.currentTime]).toEqual([{ start: 0, end: 100 / 120 }, false, 30]);
    page.player.dragLoopMark("end", 120);
    page.player.endLoopMarkDrag();
    expect(video.loop).toBe(true);

    page.player.setLoop(false);
    expect([page.player.loopMarks.value, video.loop, page.stretch().hidden, stretchClasses(page)]).toEqual([null, false, true, []]);
    page.player.setLoopMark("end", 130);
    expect([page.player.loopMarks.value, video.loop]).toEqual([{ start: 0, end: 1 }, true]);
    expect(page.requests("/api/random")).toHaveLength(0);
  });

  it("stays as it is while Repeat changes, and Repeat one repeats the whole video again once the loop turns off", () => {
    const page = setup();
    page.playVideo(VIDEO, 120);
    const { video } = page.elements;
    page.player.setLoopMark("start", 20);
    page.player.setLoopMark("end", 50);
    for (const repeat of ["all", "one", "off", "one"] as const) {
      page.store.setRepeat(repeat);
      expect([repeat, page.player.loopMarks.value, video.loop]).toEqual([repeat, { start: 20 / 120, end: 50 / 120 }, false]);
    }

    page.player.setLoop(false);
    expect([page.store.repeat.value, page.player.loopMarks.value, video.loop]).toEqual(["one", null, true]);
  });

  it("sends a video outside the stretch, before it or at or after its end, to the start marker when the markers change, by a set or the end of a drag, and leaves one inside it, which a drag itself never moves", () => {
    const page = setup();
    page.playVideo(VIDEO, 120);
    const { video } = page.elements;

    video.currentTime = 10;
    page.player.setLoopMark("start", 20);
    expect(video.currentTime).toBe(20);
    video.currentTime = 60;
    page.player.setLoopMark("end", 60);
    expect(video.currentTime).toBe(20);
    video.currentTime = 40;
    page.player.setLoopMark("end", 90);
    expect(video.currentTime).toBe(40);

    page.player.dragLoopMark("end", 30);
    expect([video.currentTime, page.player.loopMarks.value]).toEqual([40, { start: 20 / 120, end: 30 / 120 }]);
    // Up to a second from the other marker.
    page.player.dragLoopMark("end", 10);
    expect([video.currentTime, page.player.loopMarks.value]).toEqual([40, { start: 20 / 120, end: 21 / 120 }]);
    page.player.endLoopMarkDrag();
    expect(video.currentTime).toBe(20);

    video.currentTime = 20.5;
    page.player.dragLoopMark("start", 5);
    page.player.endLoopMarkDrag();
    expect([video.currentTime, page.player.loopMarks.value]).toEqual([20.5, { start: 5 / 120, end: 21 / 120 }]);

    // A press and release on a marker that moved nothing leaves a video past the end marker where it is.
    page.player.seek("100");
    page.player.endLoopMarkDrag();
    expect(video.currentTime).toBe(100);
  });

  it("turns on on no video that failed, by a marker or Loop, which says why", async () => {
    const page = setup();
    answerProbe(page, VIDEO, () => json({ error: "Media can't be read" }, 503));
    // Its length is known, but it never played, so it fails at once rather than first starting a fresh session.
    page.play(VIDEO, "library");
    page.elements.video.duration = 120;
    page.player.videoMetadataLoaded();
    failMedia(page);
    await vi.waitFor(() => expect(page.player.mediaFailed.value).toBe(true));

    page.player.setLoopMark("start", 20);
    page.player.setLoopMarkHere("end");
    page.player.setLoop(true);
    expect([page.player.loopMarks.value, page.player.loopReason()]).toEqual([null, LOOP_FAILED_REASON]);
  });

  it("takes the place of Timer mode's stretch while on, which starts where the video is once it's off, Repeat one staying on", () => {
    const page = setup();
    page.store.setAdvanceAfter(10);
    page.store.setAutoplayMode("timer");
    page.player.toggleAutoplay();
    page.store.setRepeat("one");
    page.playVideo(VIDEO, 120);
    const { video } = page.elements;
    expect([page.stretch(), stretchClasses(page)]).toEqual([{ hidden: false, from: "0", to: String(10 / 120) }, []]);

    video.currentTime = 5;
    page.player.setLoopMark("start", 30);
    page.player.setLoopMark("end", 70);
    expect([video.currentTime, page.stretch()]).toEqual([30, { hidden: false, from: "0.25", to: String(70 / 120) }]);
    video.currentTime = 45;
    page.player.videoTimeUpdated();
    expect(video.currentTime).toBe(45);

    page.player.setLoop(false);
    expect([video.currentTime, page.stretch(), stretchClasses(page)]).toEqual([45, { hidden: false, from: String(45 / 120), to: String(55 / 120) }, []]);
    expect([page.player.loopMarks.value, page.store.repeat.value]).toEqual([null, "one"]);
  });

  it("belongs to the video it was set on: a new item, the same item played again, a photo, and a video before its length is known start without it", () => {
    const page = setup();
    page.playVideo(VIDEO, 120);
    const { video } = page.elements;
    page.player.setLoopMark("start", 30);
    page.playVideo(VIDEO, 120);
    expect([page.player.loopMarks.value, page.stretch().hidden, video.loop]).toEqual([null, true, false]);
    page.player.setLoopMark("start", 10);
    page.playVideo(SECOND_VIDEO, 60);
    expect(page.player.loopMarks.value).toBeNull();

    page.play(PHOTO);
    page.player.setLoopMark("start", 5);
    page.player.setLoopMarkHere("end");
    page.player.setLoop(true);
    expect([page.player.loopMarks.value, page.player.loopReason()]).toEqual([null, null]);
    // A new source's length isn't known until its metadata loads.
    video.duration = Number.NaN;
    page.play(VIDEO);
    page.player.setLoopMark("start", 5);
    page.player.setLoop(true);
    expect([page.player.loopMarks.value, page.player.loopReason()]).toEqual([null, LOOP_LOADING_REASON]);
  });

  it("turns on on no video whose length the browser can't know, which says so in place of still loading", () => {
    const page = setup();
    page.playVideo(VIDEO, Number.POSITIVE_INFINITY);
    page.player.setLoop(true);
    page.player.setLoopMarkHere("start");
    expect([page.player.loopMarks.value, page.player.loopReason()]).toEqual([null, LOOP_LENGTH_UNKNOWN_REASON]);
  });
});

describe("Loading… on the player's indicator", () => {
  /** Records each change of whether Loading… shows from here on. */
  function watchLoading(page: ReturnType<typeof setup>) {
    const shown: boolean[] = [];
    page.store.loading.shown.subscribe((value) => shown.push(value));
    return { shown };
  }

  /** Answers the next random pick only when the test says so. */
  function holdRandom(page: ReturnType<typeof setup>) {
    let answer: (response: Response) => void = () => {};
    page.replies.set("/api/random", () => new Promise<Response>((resolve) => (answer = resolve)) as unknown as Response);
    return (item: unknown) => answer(randomAnswer(item));
  }

  it("shows only after half a second, counted once across a pick and its media load, and never as a message", async () => {
    vi.useFakeTimers();
    const page = setup();
    const watched = watchLoading(page);
    const answer = holdRandom(page);

    const pick = page.player.pickRandom();
    await vi.advanceTimersByTimeAsync(300);
    answer(VIDEO);
    await pick;
    // The pick's session starts once it joins the queue.
    await vi.advanceTimersByTimeAsync(0);
    expect(page.elements.video.src).toContain("item-video");
    expect(page.store.loading.shown.value).toBe(false);
    await vi.advanceTimersByTimeAsync(199);
    expect(page.store.loading.shown.value).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(page.store.loading.shown.value).toBe(true);

    page.player.videoPlaying();
    expect(page.store.loading.shown.value).toBe(false);
    // One loading period: it showed once and ended once.
    expect(watched.shown).toEqual([false, true, false]);
    expect(page.said("Playing.")).toHaveLength(1);
    expect(page.notified).toEqual([]);
  });

  it("shows nothing for a load quicker than half a second", async () => {
    vi.useFakeTimers();
    const page = setup();
    const watched = watchLoading(page);
    page.answerRandom(VIDEO);

    await page.player.pickRandom();
    await vi.advanceTimersByTimeAsync(499);
    page.player.videoPlaying();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(watched.shown).toEqual([false]);
  });

  it("ends when a photo loads, or once the server has said why it failed", async () => {
    vi.useFakeTimers();
    const page = setup();
    page.play(PHOTO);
    await vi.advanceTimersByTimeAsync(500);
    expect(page.store.loading.shown.value).toBe(true);
    page.player.photoLoaded();
    expect(page.store.loading.shown.value).toBe(false);

    answerMissing(page, PHOTO);
    const answerProbe = holdReply(page, "/api/media/item-photo");
    page.play(PHOTO, "library");
    await vi.advanceTimersByTimeAsync(500);
    expect(page.store.loading.shown.value).toBe(true);
    page.player.photoFailed();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(page.store.loading.shown.value).toBe(true);
    answerProbe(json({}, 404));
    await vi.advanceTimersByTimeAsync(0);
    expect(page.notices).toEqual(["Photo file not found."]);
    expect(page.store.loading.shown.value).toBe(false);
  });

  it("ends once the server has said why a video failed, though the browser refuses its play at once", async () => {
    vi.useFakeTimers();
    const page = setup();
    answerMissing(page, VIDEO);
    const answerProbe = holdReply(page, "/api/media/item-video");
    // As a browser does, a source that fails fires its error and then refuses the play waiting on it.
    let refusePlay: (reason: unknown) => void = () => {};
    page.elements.video.play = () => new Promise<void>((_resolve, reject) => (refusePlay = reject));
    page.play(VIDEO, "library");
    await vi.advanceTimersByTimeAsync(500);
    page.player.videoFailed();
    refusePlay(new DOMException("No supported source", "NotSupportedError"));
    await vi.advanceTimersByTimeAsync(1_000);
    expect(page.store.loading.shown.value).toBe(true);
    answerProbe(json({}, 404));
    await vi.advanceTimersByTimeAsync(0);
    expect(page.notices).toEqual(["Video file not found."]);
    expect(page.store.loading.shown.value).toBe(false);
  });

  it("keeps showing while the server is asked about a recovered video's fresh session whose stream failed, though its session start is refused", async () => {
    vi.useFakeTimers();
    const page = setup();
    page.sessions.set("item-video", () => sessionAnswer(VIDEO, "/api/media/item-video?token=fresh"));
    page.playVideo(VIDEO, 65);
    let refusePlay: (reason: unknown) => void = () => {};
    page.elements.video.play = () => new Promise<void>((_resolve, reject) => (refusePlay = reject));
    page.player.videoFailed();
    await vi.advanceTimersByTimeAsync(0);
    expect(page.elements.video.src).toContain("token=fresh");

    const answerProbe = holdReply(page, "/api/media/item-video");
    page.player.videoFailed();
    refusePlay(new DOMException("No supported source", "NotSupportedError"));
    await vi.advanceTimersByTimeAsync(1_000);
    expect(page.store.loading.shown.value).toBe(true);
    answerProbe(json({}, 503));
    await vi.advanceTimersByTimeAsync(0);
    expect(page.notices).toEqual([COULD_NOT_LOAD_VIDEO]);
    expect(page.store.loading.shown.value).toBe(false);
  });

  it("ends when the browser won't play a video, when the user pauses it, on Auto-Pause, and when the player detaches", async () => {
    vi.useFakeTimers();
    const page = setup();
    const ends: Array<() => void> = [() => page.player.playOrPause(), () => page.player.autoPause()];
    for (const end of ends) {
      page.play(VIDEO);
      await vi.advanceTimersByTimeAsync(500);
      expect(page.store.loading.shown.value).toBe(true);
      end();
      expect(page.store.loading.shown.value).toBe(false);
    }

    // The browser refuses to play it, as when it blocks autoplay.
    page.elements.video.play = () => Promise.reject(new DOMException("Not allowed", "NotAllowedError"));
    page.play(VIDEO);
    await vi.advanceTimersByTimeAsync(500);
    expect(page.store.loading.shown.value).toBe(false);

    page.elements.video.play = () => Promise.resolve();
    page.play(VIDEO);
    await vi.advanceTimersByTimeAsync(500);
    expect(page.store.loading.shown.value).toBe(true);
    page.player.detach();
    expect(page.store.loading.shown.value).toBe(false);
  });

  it("lets an earlier attempt's events release nothing", async () => {
    vi.useFakeTimers();
    const page = setup();
    let refuseFirst: (reason: unknown) => void = () => {};
    page.elements.video.play = () => new Promise<void>((_resolve, reject) => (refuseFirst = reject));
    page.play(VIDEO);
    page.elements.video.play = () => Promise.resolve();
    page.play(SECOND_VIDEO);

    // The first play is cut short by the second's source, and its rejection arrives after the second started.
    refuseFirst(new DOMException("Interrupted", "AbortError"));
    await vi.advanceTimersByTimeAsync(500);
    expect(page.store.loading.shown.value).toBe(true);

    // A photo's events while a video plays, and a video's events once another item is current, are stale.
    page.player.photoLoaded();
    page.player.photoFailed();
    page.store.playItem({ ...VIDEO }, "end");
    page.player.videoPlaying();
    page.player.videoFailed();
    expect(page.store.loading.shown.value).toBe(true);
  });

  it("holds nothing more for a press while a pick waits, and ends when that pick gives up", async () => {
    vi.useFakeTimers();
    const page = setup();
    page.replies.set("/api/random", () => new Promise<Response>(() => {}) as unknown as Response);
    const pick = page.player.pickRandom();
    await vi.advanceTimersByTimeAsync(400);
    await page.player.pickRandom();
    page.player.next();
    expect(page.requests("/api/random")).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(100);
    expect(page.store.loading.shown.value).toBe(true);

    await vi.advanceTimersByTimeAsync(9_500);
    await pick;
    expect(page.notices).toEqual(["Random selection failed: The server didn't answer in time."]);
    expect(page.store.loading.shown.value).toBe(false);
  });

  it("holds for a queue step, but not for Repeat one, Autoplay, a photo's repeat, or an Advance after change", async () => {
    vi.useFakeTimers();
    const page = setup();
    page.play(VIDEO);
    page.player.videoPlaying();
    page.play(SECOND_VIDEO);
    page.player.videoPlaying();

    page.player.previous();
    await vi.advanceTimersByTimeAsync(500);
    expect(page.store.loading.shown.value).toBe(true);
    page.player.videoPlaying();
    expect(page.store.loading.shown.value).toBe(false);

    // None of them shows the photo again, so nothing waits.
    page.play(PHOTO);
    page.player.photoLoaded();
    page.store.setRepeat("one");
    page.player.toggleAutoplay();
    await vi.advanceTimersByTimeAsync(500);
    expect(page.store.loading.shown.value).toBe(false);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(page.store.loading.shown.value).toBe(false);
    page.store.setAdvanceAfter(4);
    await vi.advanceTimersByTimeAsync(500);
    expect(page.store.loading.shown.value).toBe(false);
  });
});

const MKV: PlayingItem = {
  ...VIDEO,
  id: "/media/Holiday.MKV",
  itemId: "item-mkv",
  fileName: "Holiday.MKV",
  stream: progressive("/api/media/item-mkv?token=t")
};

const HEIC: PlayingItem = {
  ...PHOTO,
  id: "/media/IMG_1.HEIC",
  itemId: "item-heic",
  fileName: "IMG_1.HEIC",
  stream: progressive("/api/media/item-heic?token=t")
};

const COULD_NOT_LOAD_VIDEO = "This video couldn't load. The server may be waiting on a slow or disconnected drive or share.";
const COULD_NOT_LOAD_PHOTO = "This photo couldn't load. The server may be waiting on a slow or disconnected drive or share.";

/** The path of `item`'s stream, which its range request goes to. */
function mediaPath(item: PlayingItem): string {
  return new URL(item.stream!.streamUrl, "http://server").pathname;
}

/** Answers the range request for `item`'s file with `reply`. */
function answerProbe(page: ReturnType<typeof setup>, item: PlayingItem, reply: () => Response | Promise<Response>): void {
  page.replies.set(mediaPath(item), reply as () => Response);
}

/**
 * Whether each session start for `item` so far came right after a range request for its file, as the player's start of
 * a fresh session after a 404 does, rather than at an attempt's start, as a queue step's does.
 */
function sessionStartsAfterProbe(page: ReturnType<typeof setup>, item: PlayingItem): boolean[] {
  let probed = false;
  const afterProbe: boolean[] = [];
  for (const request of page.allRequests()) {
    if (request.path === mediaPath(item)) {
      probed = true;
    } else if (request.path === "/api/playback/sessions" && request.body?.itemId === item.itemId) {
      afterProbe.push(probed);
      probed = false;
    }
  }
  return afterProbe;
}

/**
 * Makes `item`'s file missing on the server: its range request answers 404, and so does a session's start when the
 * player starts a fresh one after that 404. Any other session start, such as a queue step's, answers as before.
 */
function answerMissing(page: ReturnType<typeof setup>, item: PlayingItem): void {
  answerProbe(page, item, () => json({ error: "Media not found" }, 404));
  page.sessions.set(item.itemId, () =>
    sessionStartsAfterProbe(page, item).at(-1) ? json({ error: "Media not found", code: "play_media_missing" }, 404) : undefined
  );
}

/** The fresh sessions started for `item` after a range request for its file answered 404. */
function freshSessionsFor(page: ReturnType<typeof setup>, item: PlayingItem): number {
  return sessionStartsAfterProbe(page, item).filter(Boolean).length;
}

/** A media answer with a body, as the server streams one. */
function media(status: number): Response {
  return new Response("x", { status });
}

/** The range requests the player sent for `item`'s file. */
function probesOf(page: ReturnType<typeof setup>, item: PlayingItem) {
  return page.requests(mediaPath(item)).filter((request) => request.method === "GET");
}

/** Waits for attempt `attemptId` to load its media, as an attempt does once its session's start answers. */
async function untilLoaded(page: ReturnType<typeof setup>, attemptId: number): Promise<void> {
  await vi.waitFor(() => expect([page.store.playAttemptId.value, page.store.current.value?.stream ?? null]).toEqual([attemptId, expect.anything()]));
}

/** Fails the media of the attempt playing now, as its element's error event does. */
function failMedia(page: ReturnType<typeof setup>): void {
  if (page.store.current.value?.mediaType === "photo") {
    page.player.photoFailed();
  } else {
    page.player.videoFailed();
  }
}

/** The session starts for `item` that said the browser failed to play its last session: its retries. */
function retriesOf(page: ReturnType<typeof setup>, item: PlayingItem): number {
  return page.sessionStarts(item.itemId).filter((request) => request.body.playbackFailed === true).length;
}

/**
 * Fails the media of the attempt playing now as a file this browser can't play does: a video fails, and once its retry
 * through a fresh session that says playback failed plays on, fails again; a photo, which gets no retry, fails once.
 */
async function failFormat(page: ReturnType<typeof setup>): Promise<void> {
  const item = page.store.current.value!;
  failMedia(page);
  if (item.mediaType === "photo") return;
  const retries = retriesOf(page, item);
  await vi.waitFor(() => expect([retriesOf(page, item), page.player.mediaFailed.value]).toEqual([retries + 1, false]));
  failMedia(page);
}

/** Starts the media of the attempt playing now, as its element's `playing` or `load` event does. */
function startMedia(page: ReturnType<typeof setup>): void {
  if (page.store.current.value?.mediaType === "photo") {
    page.player.photoLoaded();
  } else {
    page.player.videoPlaying();
  }
}

/** The requests sent so far have been answered, with fake timers or real ones. */
async function answersArrive(): Promise<void> {
  if (vi.isFakeTimers()) {
    await vi.advanceTimersByTimeAsync(0);
  } else {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
}

/**
 * The playing video, once it has played, plays on into its end window, the last 10% of its length by the server's
 * resume settings, once the player has read them, where its time updates. A video whose metadata hasn't loaded loads it
 * first, `seconds` long, as a browser's has by then.
 */
async function watchToEndWindow(page: ReturnType<typeof setup>, seconds = 100): Promise<void> {
  await answersArrive();
  const { video } = page.elements;
  if (!Number.isFinite(video.duration)) {
    video.duration = seconds;
    page.player.videoMetadataLoaded();
  }
  video.currentTime = video.duration * (1 - RESUME_SETTINGS.endWindowPercent / 100);
  page.player.videoTimeUpdated();
}

/** `item` as the queue holds it, without its stream. */
function queuedItem(item: PlayingItem): QueuedItem {
  return { item: playbackItemOf(item), thumbnailVersion: null };
}

/** Makes `items` the queue, with the entry at `index` playing, a copy of its item, without playing it. */
function seedQueue(page: ReturnType<typeof setup>, items: PlayingItem[], index: number): void {
  page.store.restoreQueue(items.map(queuedItem), index, 0);
  page.store.playEntry(page.store.queue.peek()[index]!.key);
  page.store.takePlaying({ ...items[index]! });
}

/** The log entries that would name the item or its media: its path, file name, or media token. */
function leakedEntries(page: ReturnType<typeof setup>): string[] {
  return page
    .logged()
    .map((entry) => JSON.stringify(entry))
    .filter((entry) => /\/api\/|token|Holiday|IMG_1|clip|beach|other\.mp4|item-/.test(entry));
}

describe("a file that fails to load", () => {
  it.each([
    ["a video", "404", MKV, () => json({ error: "Media not found" }, 404), "Video file not found.", { statusCode: 404, answer: "missing" }],
    ["a video", "503", MKV, () => json({ error: "Media can't be read" }, 503), COULD_NOT_LOAD_VIDEO, { statusCode: 503, answer: "unreadable" }],
    ["a photo", "200", HEIC, () => media(200), "This photo's format (.heic) isn't supported in this browser.", { statusCode: 200, answer: "format" }],
    ["a photo", "206", HEIC, () => media(206), "This photo's format (.heic) isn't supported in this browser.", { statusCode: 206, answer: "format" }],
    ["a photo", "404", HEIC, () => json({ error: "Media not found" }, 404), "Photo file not found.", { statusCode: 404, answer: "missing" }],
    ["a photo", "503", HEIC, () => json({ error: "Media can't be read" }, 503), COULD_NOT_LOAD_PHOTO, { statusCode: 503, answer: "unreadable" }]
  ])("shows %s's message for the server's %s to the range request", async (_kind, answer, item, reply, message, logged) => {
    const page = setup();
    answerProbe(page, item, reply);
    if (answer === "404") {
      // A fresh session's start says the file is missing too, so the 404 isn't for a media token the server dropped.
      answerMissing(page, item);
    }
    page.play(item, "library");
    failMedia(page);

    await vi.waitFor(() => expect(page.notices).toEqual([message]));
    const probe = probesOf(page, item);
    expect(probe).toHaveLength(1);
    expect(probe[0]!.headers.get("Range")).toBe("bytes=0-0");
    expect(freshSessionsFor(page, item)).toBe(answer === "404" ? 1 : 0);
    expect(page.notified).toEqual([]);
    expect(page.player.mediaFailed.value).toBe(true);
    expect(page.said("Media failed to play.")).toEqual([{ attempt: 1, hasCurrent: true, mediaType: item.mediaType, cause: "element", ...logged }]);
    expect(leakedEntries(page)).toEqual([]);
  });

  it.each([200, 206])("shows a video's format message for the server's %i to the range request once its retry fails too", async (statusCode) => {
    const page = setup();
    answerProbe(page, MKV, () => media(statusCode));
    page.play(MKV, "library");
    await failFormat(page);

    await vi.waitFor(() => expect(page.notices).toEqual([mediaFailureMessage("video", "format", "Holiday.MKV")]));
    expect([probesOf(page, MKV).length, retriesOf(page, MKV)]).toEqual([2, 1]);
    expect(page.notified).toEqual([]);
    expect(page.player.mediaFailed.value).toBe(true);
    expect(page.said("Media failed to play.")).toContainEqual({ attempt: 1, hasCurrent: true, mediaType: "video", cause: "element", statusCode, answer: "format" });
    expect(leakedEntries(page)).toEqual([]);
  });

  it("reads the format from the file's name, not a title", async () => {
    const page = setup();
    const titled = { ...MKV, title: "Holiday in Rome" };
    answerProbe(page, titled, () => media(200));
    page.play(titled, "library");
    await failFormat(page);
    await vi.waitFor(() => expect(page.notices).toEqual([mediaFailureMessage("video", "format", "Holiday.MKV")]));
  });

  it.each([
    ["a video", MKV, COULD_NOT_LOAD_VIDEO],
    ["a photo", HEIC, COULD_NOT_LOAD_PHOTO]
  ])("shows %s's couldn't-load message when the range request gets no answer in ten seconds, keeping Loading… up until then", async (_kind, item, message) => {
    vi.useFakeTimers();
    const page = setup();
    answerProbe(page, item, () => new Promise<Response>(() => {}));
    page.play(item, "library");
    failMedia(page);

    await vi.advanceTimersByTimeAsync(9_999);
    expect(page.notices).toEqual([]);
    expect(page.store.loading.shown.value).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(page.notices).toEqual([message]);
    expect(page.store.loading.shown.value).toBe(false);
    expect(page.said("Media failed to play.")).toEqual([
      { attempt: 1, hasCurrent: true, mediaType: item.mediaType, cause: "element", answer: "unreadable", answerTimeoutMs: 10_000 }
    ]);
  });

  it("decides by the server's answer, not the file's container: an .mp4 the server has says its format, and an .mkv it hasn't says not found", async () => {
    const page = setup();
    answerProbe(page, VIDEO, () => media(206));
    answerMissing(page, MKV);
    page.play(VIDEO, "library");
    await failFormat(page);
    await vi.waitFor(() => expect(page.notices).toEqual(["This video's format (.mp4) isn't supported in this browser."]));

    page.play(MKV, "library");
    page.player.videoFailed();
    await vi.waitFor(() => expect(page.notices.at(-1)).toBe("Video file not found."));
  });

  it.each([
    ["a video", MKV],
    ["a photo", HEIC]
  ])("plays %s on from a fresh session when its 404 was for a media token the server dropped, recording its one play once enough of it has been watched", async (_kind, item) => {
    vi.useFakeTimers();
    const page = setup();
    answerProbe(page, item, () => json({ error: "Media not found" }, 404));
    page.sessions.set(item.itemId, () => sessionAnswer(item, `${mediaPath(item)}?token=fresh`));
    page.play(item);
    failMedia(page);

    const element = item.mediaType === "photo" ? page.elements.photo : page.elements.video;
    await vi.waitFor(() => expect(element.src).toBe(`http://server${mediaPath(item)}?token=fresh`));
    expect(freshSessionsFor(page, item)).toBe(1);
    expect(page.store.current.value!.stream?.streamUrl).toBe(`${mediaPath(item)}?token=fresh`);
    expect(page.notices).toEqual([]);
    expect(page.notified).toEqual([]);
    expect(page.player.mediaFailed.value).toBe(false);
    expect(page.requests("/api/record-playback")).toHaveLength(0);
    startMedia(page);
    if (item.mediaType === "photo") {
      await vi.advanceTimersByTimeAsync(15_000);
    } else {
      await watchToEndWindow(page);
    }
    await vi.waitFor(() => expect(page.requests("/api/record-playback")).toHaveLength(1));
    expect(page.said("Playing on from a fresh session.")).toContainEqual({ attempt: 1, hasCurrent: true, step: "recheck" });
    expect(leakedEntries(page)).toEqual([]);
  });

  it("holds a video's picture through the swap to a fresh session's stream after its 404, until the fresh source shows its place", async () => {
    const page = setup();
    answerProbe(page, MKV, () => json({ error: "Media not found" }, 404));
    page.sessions.set("item-mkv", () => sessionAnswer(MKV, "/api/media/item-mkv?token=fresh"));
    page.play(MKV);
    // A video loaded paused, as a reload's reopen leaves it, shows its picture before it plays.
    Object.assign(page.elements.video, { readyState: 2, videoWidth: 1280, videoHeight: 720 });
    page.player.videoFailed();

    await vi.waitFor(() => expect(page.elements.video.src).toContain("token=fresh"));
    expect(page.elements.heldFrame.copied).toEqual([`http://server${MKV.stream!.streamUrl} 1280x720`]);
    expect(page.elements.heldFrame.style.display).toBe("block");
    page.player.videoMetadataLoaded();
    page.player.videoSeeked();
    expect(page.elements.heldFrame.style.display).toBe("none");
  });

  it("says a file is missing when its fresh session's stream answers 404 too, starting a session only once", async () => {
    const page = setup();
    answerProbe(page, MKV, () => json({ error: "Media not found" }, 404));
    page.sessions.set("item-mkv", () => sessionAnswer(MKV, "/api/media/item-mkv?token=fresh"));
    page.play(MKV, "library");
    page.player.videoFailed();
    await vi.waitFor(() => expect(page.elements.video.src).toContain("token=fresh"));
    page.player.videoFailed();

    await vi.waitFor(() => expect(page.notices).toEqual(["Video file not found."]));
    expect(freshSessionsFor(page, MKV)).toBe(1);
    expect(probesOf(page, MKV)).toHaveLength(2);
  });

  it("stops on the couldn't-load message when a session's start can't say whether a file the range request answered 404 is missing", async () => {
    const page = setup();
    answerProbe(page, MKV, () => json({ error: "Media not found" }, 404));
    page.sessions.set("item-mkv", () => json({ error: "Media file can't be read", code: "play_media_unreadable" }, 503));
    page.answerRandom(SECOND_VIDEO);
    page.play(MKV);
    page.player.videoFailed();

    await vi.waitFor(() => expect(page.notices).toEqual([COULD_NOT_LOAD_VIDEO]));
    expect(page.notified).toEqual([]);
    expect(page.requests("/api/random")).toHaveLength(0);
    expect(page.said("A playback session didn't start.")).toContainEqual({ attempt: 1, hasCurrent: true, step: "recheck", reason: "refused", statusCode: 503 });
  });

  it("shows only the pairing prompt when the range request is answered 401", async () => {
    const page = setup();
    answerProbe(page, MKV, () => json({}, 401));
    page.play(MKV, "library");
    page.player.videoFailed();

    await vi.waitFor(() => expect(page.store.pairingRequired.value).toBe(true));
    await vi.waitFor(() => expect(page.store.loading.shown.value).toBe(false));
    expect(page.notices).toEqual([]);
    expect(page.notified).toEqual([]);
    expect(page.said("Media failed to play.")).toContainEqual({ attempt: 1, hasCurrent: true, mediaType: "video", cause: "element", statusCode: 401, answer: "unauthorized" });
    expect(leakedEntries(page)).toEqual([]);
  });

  it("skips a random pick's file this browser can't play, saying so in a Skipped files popup, and picks again", async () => {
    const page = setup();
    page.answerRandom(MKV, SECOND_VIDEO);
    answerProbe(page, MKV, () => media(206));
    await page.player.pickRandom();
    await untilLoaded(page, 1);
    await failFormat(page);

    await vi.waitFor(() => expect(page.store.current.value?.itemId).toBe("item-other"));
    expect(page.notified).toEqual([{ kind: "skips", text: "Skipped a file this browser can't play.", detail: "Holiday.MKV", key: "skip" }]);
    expect(page.notices).toEqual([]);
    expect(page.requests("/api/random")).toHaveLength(2);
    expect(page.store.queue.value.map((entry) => entry.item.itemId)).toEqual(["item-mkv", "item-other"]);
    expect(page.elements.video.src).toContain("item-other");
    expect(leakedEntries(page)).toEqual([]);
  });

  it("skips a file this browser can't play that Insert put after the playing item by picking again with Insert, keeping the plays ahead after it", async () => {
    const page = setup({ "playback.playBehavior": "insert" });
    seedQueue(page, [VIDEO, PHOTO], 0);
    page.answerRandom(MKV, SECOND_VIDEO);
    answerProbe(page, MKV, () => media(206));
    await page.player.pickRandom();
    expect(page.store.queue.value.map((entry) => entry.item.itemId)).toEqual(["item-video", "item-mkv", "item-photo"]);
    await untilLoaded(page, 1);
    await failFormat(page);

    await vi.waitFor(() => expect(page.store.current.value?.itemId).toBe("item-other"));
    expect(page.requests("/api/random")).toHaveLength(2);
    expect(page.store.queue.value.map((entry) => entry.item.itemId)).toEqual(["item-video", "item-mkv", "item-other", "item-photo"]);
    expect(page.store.queueIndex.value).toBe(2);
    expect(page.notified).toEqual([{ kind: "skips", text: "Skipped a file this browser can't play.", detail: "Holiday.MKV", key: "skip" }]);
  });

  it("skips a missing file autoplay reaches, and goes on", async () => {
    const page = setup();
    page.player.toggleAutoplay();
    page.answerRandom(MKV, SECOND_VIDEO);
    answerMissing(page, MKV);
    page.playVideo(VIDEO, 30);
    page.player.videoEnded();
    await vi.waitFor(() => expect(page.store.current.value?.itemId).toBe("item-mkv"));
    page.player.videoFailed();

    await vi.waitFor(() => expect(page.store.current.value?.itemId).toBe("item-other"));
    expect(page.notified).toEqual([{ kind: "skips", text: "Skipped a missing file.", detail: "Holiday.MKV", key: "skip" }]);
    expect(page.notices).toEqual([]);
  });

  it("skips a file Next reaches in the queue, going on to the next entry", async () => {
    const page = setup();
    seedQueue(page, [VIDEO, MKV, SECOND_VIDEO], 0);
    answerProbe(page, MKV, () => media(200));
    page.player.next();
    await vi.waitFor(() => expect(page.elements.video.src).toContain("item-mkv"));
    await failFormat(page);

    await vi.waitFor(() => expect(page.elements.video.src).toContain("item-other"));
    expect(page.store.queueIndex.value).toBe(2);
    expect(page.notified).toEqual([{ kind: "skips", text: "Skipped a file this browser can't play.", detail: "Holiday.MKV", key: "skip" }]);
    expect(page.requests("/api/random")).toHaveLength(0);
    expect(page.notices).toEqual([]);
  });

  it("skips a file Previous reaches, going on back to the older entry", async () => {
    const page = setup();
    seedQueue(page, [VIDEO, MKV, SECOND_VIDEO], 2);
    answerMissing(page, MKV);
    page.player.previous();
    await vi.waitFor(() => expect(page.elements.video.src).toContain("item-mkv"));
    page.player.videoFailed();

    await vi.waitFor(() => expect(page.elements.video.src).toContain("item-video"));
    expect(page.store.queueIndex.value).toBe(0);
    expect(page.notified).toEqual([{ kind: "skips", text: "Skipped a missing file.", detail: "Holiday.MKV", key: "skip" }]);
    expect(page.notices).toEqual([]);
  });

  it("stops on the message of a file Previous reaches at the oldest entry, with nowhere further back", async () => {
    const page = setup();
    seedQueue(page, [MKV, SECOND_VIDEO], 1);
    answerMissing(page, MKV);
    page.player.previous();
    await vi.waitFor(() => expect(page.elements.video.src).toContain("item-mkv"));
    page.player.videoFailed();

    await vi.waitFor(() => expect(page.notices).toEqual(["Video file not found."]));
    expect(page.notified).toEqual([]);
    expect(page.store.queueIndex.value).toBe(0);
    expect(page.store.loading.shown.value).toBe(false);
  });

  it("shows a file chosen from the library its message, rather than skipping it", async () => {
    const page = setup();
    page.answerRandom(SECOND_VIDEO);
    answerProbe(page, MKV, () => media(206));
    page.play(MKV, "library");
    await failFormat(page);

    await vi.waitFor(() => expect(page.notices).toEqual(["This video's format (.mkv) isn't supported in this browser."]));
    expect(page.notified).toEqual([]);
    expect(page.requests("/api/random")).toHaveLength(0);
    expect(page.store.current.value?.itemId).toBe("item-mkv");
  });

  it("stops after ten skips in a row on the next such file's message, and starts the count over when the user presses Next", async () => {
    const page = setup();
    page.answerRandom(...Array.from({ length: 11 }, () => MKV));
    answerMissing(page, MKV);
    await page.player.pickRandom();
    for (let attempt = 1; attempt <= 11; attempt++) {
      await untilLoaded(page, attempt);
      page.player.videoFailed();
    }

    await vi.waitFor(() => expect(page.notices).toEqual(["Video file not found."]));
    expect(page.notified).toHaveLength(10);
    expect(page.requests("/api/random")).toHaveLength(11);
    expect(page.store.current.value?.itemId).toBe("item-mkv");
    expect(page.store.loading.shown.value).toBe(false);

    // Next is the user's own play, so the count starts over and the file it reaches is skipped again.
    page.answerRandom(MKV, VIDEO);
    page.player.next();
    await untilLoaded(page, 12);
    page.player.videoFailed();
    await vi.waitFor(() => expect(page.store.current.value?.itemId).toBe("item-video"));
    expect(page.notified).toHaveLength(11);
    expect(page.notices).toHaveLength(1);
  });

  it("starts the count of skips in a row over when a file loads", async () => {
    const page = setup();
    page.player.toggleAutoplay();
    answerMissing(page, MKV);
    page.answerRandom(...Array.from({ length: 9 }, () => MKV), VIDEO, ...Array.from({ length: 11 }, () => MKV));
    await page.player.pickRandom();
    for (let attempt = 1; attempt <= 9; attempt++) {
      await untilLoaded(page, attempt);
      page.player.videoFailed();
    }
    await vi.waitFor(() => expect(page.store.playAttemptId.value).toBe(10));
    expect(page.store.current.value?.itemId).toBe("item-video");
    page.player.videoPlaying();
    page.player.videoEnded();
    for (let attempt = 11; attempt <= 21; attempt++) {
      await untilLoaded(page, attempt);
      page.player.videoFailed();
    }

    await vi.waitFor(() => expect(page.notices).toEqual(["Video file not found."]));
    expect(page.notified).toHaveLength(9 + 10);
    expect(page.requests("/api/random")).toHaveLength(21);
  });

  it("stops on the couldn't-load message when autoplay reaches a file the server can't read, picking nothing more", async () => {
    const page = setup();
    page.player.toggleAutoplay();
    page.answerRandom(MKV, SECOND_VIDEO);
    answerProbe(page, MKV, () => json({ error: "Media can't be read" }, 503));
    page.playVideo(VIDEO, 30);
    page.player.videoEnded();
    await vi.waitFor(() => expect(page.store.current.value?.itemId).toBe("item-mkv"));
    page.player.videoFailed();

    await vi.waitFor(() => expect(page.notices).toEqual([COULD_NOT_LOAD_VIDEO]));
    expect(page.notified).toEqual([]);
    expect(page.requests("/api/random")).toHaveLength(1);
    expect(page.store.loading.shown.value).toBe(false);
  });

  it("stops on the couldn't-load message when Next reaches a file the server can't read", async () => {
    const page = setup();
    page.answerRandom(MKV, SECOND_VIDEO);
    answerProbe(page, MKV, () => new Promise<Response>(() => {}));
    vi.useFakeTimers();
    page.play(VIDEO);
    page.player.next();
    await vi.advanceTimersByTimeAsync(0);
    expect(page.store.current.value?.itemId).toBe("item-mkv");
    page.player.videoFailed();
    await vi.advanceTimersByTimeAsync(10_000);

    expect(page.notices).toEqual([COULD_NOT_LOAD_VIDEO]);
    expect(page.notified).toEqual([]);
    expect(page.requests("/api/random")).toHaveLength(1);
  });

  it("drops a range request's answer once another play has started", async () => {
    const page = setup();
    const answer = holdReply(page, mediaPath(MKV));
    page.answerRandom(SECOND_VIDEO);
    page.play(MKV);
    page.player.videoFailed();
    page.player.next();
    await vi.waitFor(() => expect(page.store.current.value?.itemId).toBe("item-other"));

    answer(json({}, 404));
    await vi.waitFor(() => expect(page.said("Dropped what came after another play took over.")).toContainEqual({ attempt: 1, hasCurrent: true, step: "mediaProbe" }));
    expect(page.notified).toEqual([]);
    expect(page.notices).toEqual([]);
    expect(page.store.current.value?.itemId).toBe("item-other");
    expect(page.requests("/api/random")).toHaveLength(1);
  });

  it("holds a photo's timer once it stops on a failure, so autoplay doesn't move on past it", async () => {
    vi.useFakeTimers();
    const page = setup();
    page.player.toggleAutoplay();
    page.answerRandom(SECOND_VIDEO);
    answerProbe(page, HEIC, () => json({}, 503));
    page.play(HEIC);
    page.player.photoFailed();
    await vi.advanceTimersByTimeAsync(0);
    expect(page.notices).toEqual([COULD_NOT_LOAD_PHOTO]);

    await vi.advanceTimersByTimeAsync(60_000);
    expect(page.requests("/api/random")).toHaveLength(0);
    expect(page.store.current.value?.itemId).toBe("item-heic");
    expect(page.player.playButton.value.showsPause).toBe(false);
  });

  it("keeps a photo that stopped on its message held when Auto-Pause, which held it before it failed, lets go", async () => {
    vi.useFakeTimers();
    const page = setup();
    page.player.toggleAutoplay();
    page.answerRandom(SECOND_VIDEO);
    answerProbe(page, HEIC, () => json({}, 503));
    page.play(HEIC);
    // The panel opens as the overlay while the photo loads, holding its running timer.
    page.player.autoPause();
    page.player.photoFailed();
    await vi.advanceTimersByTimeAsync(0);
    expect(page.notices).toEqual([COULD_NOT_LOAD_PHOTO]);

    page.player.autoResume();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(page.requests("/api/random")).toHaveLength(0);
    expect(page.store.current.value?.itemId).toBe("item-heic");
  });

  it("keeps a photo held when Auto-Pause lets go after its skip found nothing else to play", async () => {
    vi.useFakeTimers();
    const page = setup();
    page.player.toggleAutoplay();
    page.answerRandom(HEIC);
    answerProbe(page, HEIC, () => media(206));
    await page.player.pickRandom();
    await vi.advanceTimersByTimeAsync(0);
    page.player.autoPause();
    page.player.photoFailed();
    await vi.advanceTimersByTimeAsync(0);
    expect(page.notified).toHaveLength(1);
    expect(page.notices).toEqual(["No eligible media for current filters."]);
    expect(page.requests("/api/random")).toHaveLength(2);

    page.player.autoResume();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(page.requests("/api/random")).toHaveLength(2);
    expect(page.store.current.value?.itemId).toBe("item-heic");
  });
});

describe("a play while the page doesn't hold the profile's values", () => {
  /** A page whose active profile another device deleted, with the loads its plays ask for, which the test answers. */
  function unloaded() {
    const loads: ((load: ProfileLoad) => void)[] = [];
    const page = setup({}, undefined, {
      profileLoader: { ensureLoaded: () => new Promise((resolve) => loads.push(resolve)) }
    });
    page.store.takeProfiles([TRAVEL_PROFILE]);
    const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
    return {
      ...page,
      loads,
      settle,
      /** Answers the newest load: the values came, with Don't record plays as given, or they couldn't be read. */
      async loaded(dontRecordPlays: boolean) {
        page.store.enterProfile(TRAVEL_PROFILE.id, profileState({ settings: { "developer.dontRecordPlays": dontRecordPlays } }));
        loads.at(-1)!({ loaded: true });
        await settle();
      },
      async failed(failure: string | null) {
        loads.at(-1)!({ loaded: false, failure });
        await settle();
      }
    };
  }

  const FAILURE = "Profile load failed: Couldn't reach the server.";

  it.each([false, true])("waits for them, a pick once however often it's pressed, and counts as they say, with Don't record plays %s", async (dontRecordPlays) => {
    const page = unloaded();
    page.answerRandom(VIDEO);
    void page.player.pickRandom();
    void page.player.pickRandom();
    expect([page.loads.length, page.requests("/api/random").length]).toEqual([1, 0]);
    await page.loaded(dontRecordPlays);
    await vi.waitFor(() => expect(page.elements.video.src).toContain("item-video"));
    expect(page.requests("/api/random").map((request) => request.body.profileId)).toEqual([TRAVEL_PROFILE.id]);
    page.player.videoPlaying();
    await watchToEndWindow(page);
    await page.settle();
    expect(page.requests("/api/record-playback")).toHaveLength(dontRecordPlays ? 0 : 1);

    const step = unloaded();
    seedQueue(step, [VIDEO, SECOND_VIDEO], 1);
    step.player.previous();
    expect([step.loads.length, step.sessionStarts("item-video").length]).toEqual([1, 0]);
    await step.loaded(dontRecordPlays);
    await vi.waitFor(() => expect(step.elements.video.src).toContain("item-video"));
    expect(step.sessionStarts("item-video")).toHaveLength(1);
    step.player.videoPlaying();
    await watchToEndWindow(step);
    await step.settle();
    expect(step.requests("/api/record-playback")).toHaveLength(dontRecordPlays ? 0 : 1);
  });

  it.each([FAILURE, null])("doesn't start when they can't be read, and says why, unless the server asks for pairing, %o", async (failure) => {
    const page = unloaded();
    void page.player.pickRandom();
    await page.failed(failure);
    expect(page.notices).toEqual(failure ? [failure] : []);
    expect(page.store.current.value).toBeNull();

    seedQueue(page, [VIDEO, SECOND_VIDEO], 1);
    page.player.previous();
    await page.failed(failure);
    expect(page.notices).toEqual(failure ? [failure, failure] : []);
    expect([page.elements.video.src, page.player.mediaFailed.value]).toEqual(["", true]);

    // Nothing was asked for or counted, and the next press asks again.
    for (const path of ["/api/random", "/api/playback/sessions", "/api/record-playback"]) {
      expect([path, page.requests(path)]).toEqual([path, []]);
    }
    void page.player.pickRandom();
    expect(page.loads).toHaveLength(3);
  });

  it("counts nothing, even for a play that doesn't wait for them", async () => {
    const page = unloaded();
    page.play(VIDEO);
    await page.settle();
    expect(page.elements.video.src).toContain("item-video");
    page.player.videoPlaying();

    // A load that says they came, though the page still doesn't hold them, lets a pick and a queue step through.
    page.answerRandom(SECOND_VIDEO);
    void page.player.pickRandom();
    page.loads.at(-1)!({ loaded: true });
    // Its session's start waits for them again, as every play without a stream does.
    await vi.waitFor(() => expect(page.loads).toHaveLength(2));
    page.loads.at(-1)!({ loaded: true });
    await vi.waitFor(() => expect(page.elements.video.src).toContain("item-other"));
    page.player.videoPlaying();
    page.player.previous();
    page.loads.at(-1)!({ loaded: true });
    await vi.waitFor(() => expect(page.elements.video.src).toContain("item-video"));
    page.player.videoPlaying();
    await page.settle();

    expect(page.sessionStarts("item-video")).toHaveLength(1);
    expect(page.requests("/api/record-playback")).toEqual([]);
  });

  it("shows Loading… while a pick waits, until they can't be read", async () => {
    vi.useFakeTimers();
    const page = unloaded();
    void page.player.pickRandom();
    await vi.advanceTimersByTimeAsync(500);
    expect(page.store.loading.shown.value).toBe(true);
    page.loads[0]!({ loaded: false, failure: null });
    await vi.advanceTimersByTimeAsync(0);
    expect(page.store.loading.shown.value).toBe(false);
  });

  it("gives way to the user's next step while it waits, which then plays alone", async () => {
    const page = unloaded();
    seedQueue(page, [VIDEO, SECOND_VIDEO], 1);
    page.player.previous();
    page.player.next();
    page.loads[0]!({ loaded: true });
    await page.loaded(false);
    await vi.waitFor(() => expect(page.elements.video.src).toContain("item-other"));
    expect([page.sessionStarts("item-video").length, page.sessionStarts("item-other").length]).toEqual([0, 1]);
  });
});

describe("playback sessions", () => {
  /** A browser that plays MP4 with H.264 and AAC, and nothing else it's asked about. */
  const MP4_BROWSER: CanPlayType = (type) =>
    ({ "video/mp4": "maybe", 'video/mp4; codecs="avc1.640028"': "probably", 'audio/mp4; codecs="mp4a.40.2"': "probably" })[type] ?? "";
  const MP4_HINTS = { containers: ["mp4"], videoCodecs: ["h264"], audioCodecs: ["aac"], playsLacedAudio: true };

  /** The hints' entry, with MP4, H.264, and AAC as `mp4` says and everything else false. */
  function hintsEntry(mp4: boolean, playsLacedAudio: boolean) {
    return {
      attempt: 1,
      hasCurrent: true,
      containers: { mp4, mov: false, webm: false, matroska: false, avi: false, asf: false, mpeg: false },
      videoCodecs: { h264: mp4, h264In10bit: false, hevc: false, hevcIn10bit: false, vp8: false, vp9: false, vp9In10bit: false, av1: false, av1In10bit: false },
      audioCodecs: { aac: mp4, mp3: false, opus: false, vorbis: false, flac: false, ac3: false, eac3: false },
      playsLacedAudio
    };
  }

  it("starts a fresh session with the browser's hints from its client and page for every play, a pick and a step alike, and logs the hints once", async () => {
    const page = setup({}, undefined, { canPlayType: MP4_BROWSER });
    page.answerRandom(VIDEO, SECOND_VIDEO);
    await page.player.pickRandom();
    await untilLoaded(page, 1);
    await page.player.pickRandom();
    await untilLoaded(page, 2);
    page.player.previous();
    await untilLoaded(page, 3);
    page.player.next();
    await untilLoaded(page, 4);

    expect([page.sessionStarts("item-video").length, page.sessionStarts("item-other").length]).toEqual([2, 2]);
    const fromPage = { clientId: "client-1", sessionId: "session-1" };
    expect(page.requests("/api/playback/sessions").map((request) => request.body)).toEqual([
      { itemId: "item-video", hints: MP4_HINTS, ...fromPage },
      { itemId: "item-other", hints: MP4_HINTS, ...fromPage },
      { itemId: "item-video", hints: MP4_HINTS, ...fromPage },
      { itemId: "item-other", hints: MP4_HINTS, ...fromPage }
    ]);
    expect(page.said("Read what the browser says it plays.")).toEqual([hintsEntry(true, true)]);
  });

  it("says in Firefox that the browser doesn't play laced sound whole, so the server streams such a file", async () => {
    const page = setup({}, undefined, { canPlayType: MP4_BROWSER, userAgent: FIREFOX_USER_AGENT });
    page.answerRandom(VIDEO);
    await page.player.pickRandom();
    await untilLoaded(page, 1);

    expect(page.requests("/api/playback/sessions").map((request) => request.body)).toEqual([
      { itemId: "item-video", hints: { ...MP4_HINTS, playsLacedAudio: false }, clientId: "client-1", sessionId: "session-1" }
    ]);
    expect(page.said("Read what the browser says it plays.")).toEqual([hintsEntry(true, false)]);
  });

  it("logs hints the browser gives none of as all false", async () => {
    const page = setup();
    page.answerRandom(VIDEO);
    await page.player.pickRandom();
    await untilLoaded(page, 1);

    expect(page.said("Read what the browser says it plays.")).toEqual([hintsEntry(false, true)]);
  });

  /** VIDEO playing, which hasn't started, and a library choice of SECOND_VIDEO whose session's start waits for the test. */
  async function choosingWhileFailing() {
    const page = setup();
    seedQueue(page, [VIDEO], 0);
    page.player.playCurrent();
    await untilLoaded(page, 1);
    const answer = holdSession(page, "item-other");
    const choice = page.player.startChoice("item-other");
    page.player.videoFailed();
    await vi.waitFor(() => expect(page.sessionStarts("item-other")).toHaveLength(1));
    return { page, answer, choice };
  }

  it("holds the playing video's failure while a library choice starts its session, and goes on with it when the start is refused", async () => {
    const { page, answer, choice } = await choosingWhileFailing();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect([probesOf(page, VIDEO).length, page.notices]).toEqual([0, []]);

    answer(json({ error: "Source is disabled for this item", code: "play_source_disabled" }, 409));
    await choice;

    await vi.waitFor(() => expect(probesOf(page, VIDEO)).toHaveLength(1));
    expect(page.store.current.value?.itemId).toBe("item-video");
  });

  it("logs each library choice that fails, a second one within a minute too, whose request's own entry is dropped as a repeat", async () => {
    const page = setup();
    page.sessions.set("item-other", () => json({ error: "Source is disabled for this item", code: "play_source_disabled" }, 409));

    await page.player.startChoice("item-other");
    await page.player.startChoice("item-other");

    expect(page.said("The item the user chose couldn't start.")).toMatchObject([
      { reason: "refused", statusCode: 409 },
      { reason: "refused", statusCode: 409 }
    ]);
    expect(page.said("API request failed.")).toHaveLength(1);
    const sent = page.sessionStarts("item-other").map((request) => /^00-([0-9a-f]{32})-/.exec(new Headers(request.headers).get("traceparent") ?? "")?.[1]);
    const entries = page.logged().filter(({ msg }) => msg === "The item the user chose couldn't start.");
    expect(entries.map(({ traceId }) => traceId)).toEqual(sent);
  });

  it("logs nothing for a library choice the server answers with 401", async () => {
    const page = setup();
    page.sessions.set("item-other", () => json({}, 401));
    await page.player.startChoice("item-other");
    expect(page.logged().filter(({ lvl }) => lvl === "warn")).toEqual([]);
  });

  it("drops the playing video's failure once the library choice whose session started plays", async () => {
    const { page, answer, choice } = await choosingWhileFailing();

    answer(sessionAnswer(SECOND_VIDEO));
    const outcome = await choice;
    const start = (outcome as { value: { started: PlaybackStart } }).value.started;
    page.store.playItem(startedItem(start), "end");
    page.player.playCurrent({ origin: "library" });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(page.elements.video.src).toBe("http://server/api/media/item-other?token=t");
    expect([probesOf(page, VIDEO).length, page.notices, page.notified]).toEqual([0, [], []]);
  });
});

describe("queue steps", () => {
  it("start a fresh session and play its stream, counting the step's one play once its video reaches its end window", async () => {
    const page = setup();
    seedQueue(page, [VIDEO, SECOND_VIDEO], 1);
    page.sessions.set("item-video", () => sessionAnswer(VIDEO, "/api/media/item-video?token=fresh"));
    page.player.previous();
    // Nothing loads until the server answers, and Loading… waits for it.
    expect(page.elements.video.src).toBe("");

    await vi.waitFor(() => expect(page.elements.video.src).toBe("http://server/api/media/item-video?token=fresh"));
    expect(page.sessionStarts("item-video")).toHaveLength(1);
    expect(page.store.current.value!.stream?.streamUrl).toBe("/api/media/item-video?token=fresh");
    await Promise.resolve();
    expect(page.requests("/api/record-playback")).toHaveLength(0);
    page.player.videoPlaying();
    await watchToEndWindow(page);
    await vi.waitFor(() => expect(page.requests("/api/record-playback").map((request) => request.body.itemId)).toEqual(["item-video"]));

    page.player.next();
    await vi.waitFor(() => expect(page.elements.video.src).toContain("item-other"));
    expect(page.sessionStarts("item-other")).toHaveLength(1);
    page.player.videoPlaying();
    await watchToEndWindow(page);
    await vi.waitFor(() => expect(page.requests("/api/record-playback").map((request) => request.body.itemId)).toEqual(["item-video", "item-other"]));
  });

  it("skip a file a session's start says is missing, without asking about it again", async () => {
    const page = setup();
    seedQueue(page, [VIDEO, MKV, SECOND_VIDEO], 0);
    page.sessions.set("item-mkv", () => json({ error: "Media not found", code: "play_media_missing" }, 404));
    page.player.next();

    await vi.waitFor(() => expect(page.elements.video.src).toContain("item-other"));
    expect(page.notified).toEqual([{ kind: "skips", text: "Skipped a missing file.", detail: "Holiday.MKV", key: "skip" }]);
    expect(probesOf(page, MKV)).toHaveLength(0);
    expect(page.said("A playback session didn't start.")).toContainEqual({ attempt: 1, hasCurrent: true, step: "start", reason: "refused", statusCode: 404 });
  });

  it.each([
    [
      "503 play_media_unreadable",
      () => json({ error: "Media can't be read", code: "play_media_unreadable" }, 503),
      COULD_NOT_LOAD_VIDEO
    ],
    ["another 5xx", () => json({ error: "Server exploded" }, 500), COULD_NOT_LOAD_VIDEO],
    ["409", () => json({ error: "Source disabled", code: "play_source_disabled" }, 409), "This item is unavailable."],
    ["415", () => json({ error: "Unsupported", code: "play_unsupported_media" }, 415), "This file type is not supported."],
    ["another 4xx", () => json({ error: "The source is offline." }, 400), "Playback failed: The source is offline."],
    [
      "no answer",
      () => {
        throw new TypeError("Failed to fetch");
      },
      COULD_NOT_LOAD_VIDEO
    ]
  ])("stop on the message for a session start's %s, without skipping or asking about the file", async (_answer, reply, message) => {
    const page = setup();
    seedQueue(page, [VIDEO, MKV, SECOND_VIDEO], 0);
    page.sessions.set("item-mkv", reply);
    page.player.next();

    await vi.waitFor(() => expect(page.notices).toEqual([message]));
    expect(page.notified).toEqual([]);
    expect(page.store.current.value?.itemId).toBe("item-mkv");
    expect(page.store.queueIndex.value).toBe(1);
    expect(probesOf(page, MKV)).toHaveLength(0);
    expect(page.store.loading.shown.value).toBe(false);
    expect(page.player.mediaFailed.value).toBe(true);
    expect(leakedEntries(page)).toEqual([]);
  });

  it("stop on the couldn't-load message when a session's start doesn't answer in twenty seconds", async () => {
    vi.useFakeTimers();
    const page = setup();
    seedQueue(page, [VIDEO, MKV], 0);
    page.sessions.set("item-mkv", () => new Promise<Response>(() => {}) as unknown as Response);
    page.player.next();
    await vi.advanceTimersByTimeAsync(19_999);
    expect(page.notices).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(page.notices).toEqual([COULD_NOT_LOAD_VIDEO]);
    expect(page.said("A playback session didn't start.")).toContainEqual({ attempt: 1, hasCurrent: true, step: "start", reason: "timedOut" });
  });

  it("show only the pairing prompt for a session start's 401", async () => {
    const page = setup();
    seedQueue(page, [VIDEO, MKV], 0);
    page.sessions.set("item-mkv", () => json({}, 401));
    page.player.next();

    await vi.waitFor(() => expect(page.store.pairingRequired.value).toBe(true));
    await vi.waitFor(() => expect(page.store.loading.shown.value).toBe(false));
    expect(page.notices).toEqual([]);
    await entriesSent();
    expect(page.said("A playback session didn't start.")).toEqual([]);
  });

  it("drop a session start's answer once another play has started", async () => {
    const page = setup();
    seedQueue(page, [VIDEO, MKV, SECOND_VIDEO], 0);
    const answer = holdSession(page, "item-mkv");
    page.player.next();
    page.player.next();
    await vi.waitFor(() => expect(page.elements.video.src).toContain("item-other"));

    answer(sessionAnswer(MKV, "/api/media/item-mkv?token=late"));
    await vi.waitFor(() => expect(page.said("Dropped what came after another play took over.")).toContainEqual({ attempt: 1, hasCurrent: true, step: "sessionStart" }));
    expect(page.elements.video.src).toContain("item-other");
  });

  it("load a video paused when Auto-Pause came while they waited for the server, for Auto-Resume to play", async () => {
    vi.useFakeTimers();
    const page = setup();
    seedQueue(page, [VIDEO, SECOND_VIDEO], 1);
    const answer = holdSession(page, "item-video");
    page.player.previous();
    page.player.autoPause();
    // Loading… keeps waiting for the server.
    await vi.advanceTimersByTimeAsync(500);
    expect(page.store.loading.shown.value).toBe(true);

    answer(sessionAnswer(VIDEO, "/api/media/item-video?token=fresh"));
    await vi.advanceTimersByTimeAsync(0);
    expect(page.elements.video.src).toBe("http://server/api/media/item-video?token=fresh");
    expect(page.elements.video.style.display).toBe("block");
    expect(page.elements.video.plays).toEqual([]);
    expect(page.player.playButton.value.showsPause).toBe(false);
    expect(page.store.loading.shown.value).toBe(false);

    page.player.autoResume();
    expect(page.elements.video.plays).toEqual(["display=block muted=false src=http://server/api/media/item-video?token=fresh"]);
  });

  it("hold a photo's timer when Auto-Pause came while they waited for the server, for Auto-Resume to run it", async () => {
    vi.useFakeTimers();
    const page = setup();
    page.player.toggleAutoplay();
    seedQueue(page, [PHOTO, SECOND_VIDEO], 1);
    const answer = holdSession(page, "item-photo");
    page.player.previous();
    page.player.autoPause();
    answer(sessionAnswer(PHOTO));
    await vi.advanceTimersByTimeAsync(0);
    page.player.photoLoaded();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(page.store.queueIndex.value).toBe(0);

    page.player.autoResume();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(page.store.queueIndex.value).toBe(1);
  });

  it("play as usual when Auto-Pause let go before the server answered", async () => {
    vi.useFakeTimers();
    const page = setup();
    seedQueue(page, [VIDEO, SECOND_VIDEO], 1);
    const answer = holdSession(page, "item-video");
    page.player.previous();
    page.player.autoPause();
    page.player.autoResume();

    answer(sessionAnswer(VIDEO));
    await vi.advanceTimersByTimeAsync(0);
    expect(page.elements.video.plays).toHaveLength(1);
  });

  it.each([
    [
      "a session's start says is missing",
      async (_page: ReturnType<typeof setup>, answer: (response: Response) => void) =>
        answer(json({ error: "Media not found", code: "play_media_missing" }, 404))
    ],
    [
      "this browser can't play",
      async (page: ReturnType<typeof setup>, answer: (response: Response) => void) => {
        answerProbe(page, MKV, () => media(200));
        answer(sessionAnswer(MKV));
        // Its retry's session starts at once.
        page.sessions.delete("item-mkv");
        await vi.waitFor(() => expect(page.elements.video.src).toContain("item-mkv"));
        await failFormat(page);
      }
    ]
  ])("load the next entry paused when the one Auto-Pause came to while they waited is a file %s, which is skipped", async (_name, fail) => {
    vi.useFakeTimers();
    const page = setup();
    seedQueue(page, [VIDEO, MKV, SECOND_VIDEO], 0);
    const answer = holdSession(page, "item-mkv");
    page.player.next();
    page.player.autoPause();
    await fail(page, answer);

    const { video } = page.elements;
    await vi.waitFor(() => expect(video.src).toContain("item-other"));
    expect(page.notified).toHaveLength(1);
    expect(video.plays).toEqual([]);
    await vi.advanceTimersByTimeAsync(500);
    expect(page.store.loading.shown.value).toBe(false);

    page.player.autoResume();
    expect(video.plays).toEqual(["display=block muted=false src=http://server/api/media/item-other?token=t"]);
  });
});

describe("the queue", () => {
  const LEFT = { positionSeconds: 40, durationSeconds: 65 };

  it("plays an entry queued from the library as a step does, resuming it, and takes its session's item as the playing item and its entry's", async () => {
    const page = setup();
    page.play(VIDEO);
    page.store.addToQueue([{ item: playbackItemOf({ ...SECOND_VIDEO, title: "Old title" }), thumbnailVersion: "v-other" }], "end");
    const answered = { ...SECOND_VIDEO, title: "Sunset", integratedLoudness: -20, isFavorite: true, resumePosition: LEFT };
    page.sessions.set("item-other", () => sessionAnswer(answered));

    page.player.next();
    expect(page.store.current.value).toMatchObject({ itemId: "item-other", title: "Old title", stream: null });
    await vi.waitFor(() => expect(page.elements.video.src).toBe("http://server/api/media/item-other?token=t"));
    page.elements.video.duration = 65;
    page.player.videoMetadataLoaded();

    expect(page.elements.video.currentTime).toBe(40);
    expect(page.store.current.value).toMatchObject({ title: "Sunset", integratedLoudness: -20, isFavorite: true });
    expect(page.store.queue.value[1]).toMatchObject({ item: { title: "Sunset", isFavorite: true }, thumbnailVersion: "v-other" });
    expect(page.player.favorite.value).toBe(true);
    expect(page.requests("/api/random")).toHaveLength(0);
  });

  it("picks once past its last entry, the pick joining its end", async () => {
    const page = setup();
    page.play(VIDEO);
    page.store.addToQueue([queuedItem(SECOND_VIDEO)], "end");
    page.answerRandom(PHOTO);

    page.player.next();
    await vi.waitFor(() => expect(page.elements.video.src).toContain("item-other"));
    page.player.next();
    await vi.waitFor(() => expect(page.elements.photo.src).toContain("item-photo"));

    expect(page.store.queue.value.map((entry) => entry.item.itemId)).toEqual(["item-video", "item-other", "item-photo"]);
    expect(page.requests("/api/random")).toHaveLength(1);
  });

  it("with Repeat all on, goes back to its first entry where it would pick, by Next, autoplay, and a skip on from a file that fails, while Random still picks", async () => {
    const page = setup();
    page.store.setRepeat("all");
    seedQueue(page, [VIDEO, SECOND_VIDEO], 1);
    page.answerRandom(PHOTO);

    page.player.next();
    await vi.waitFor(() => expect(page.elements.video.src).toContain("item-video"));
    expect(page.store.queueIndex.value).toBe(0);

    page.player.next();
    await vi.waitFor(() => expect(page.elements.video.src).toContain("item-other"));
    page.player.toggleAutoplay();
    page.player.videoEnded();
    await vi.waitFor(() => expect(page.elements.video.src).toContain("item-video"));
    expect(page.store.queueIndex.value).toBe(0);

    const failing = setup();
    failing.store.setRepeat("all");
    seedQueue(failing, [VIDEO, MKV], 0);
    answerMissing(failing, MKV);
    failing.player.next();
    await vi.waitFor(() => expect(failing.elements.video.src).toContain("item-mkv"));
    failing.player.videoFailed();
    await vi.waitFor(() => expect(failing.elements.video.src).toContain("item-video"));
    expect([failing.store.queueIndex.value, failing.notified.map((entry) => entry.detail)]).toEqual([0, ["Holiday.MKV"]]);
    expect([page.requests("/api/random"), failing.requests("/api/random")]).toEqual([[], []]);

    await page.player.pickRandom();
    await vi.waitFor(() => expect(page.elements.photo.src).toContain("item-photo"));
    expect(page.requests("/api/random")).toHaveLength(1);
  });

  it("with Repeat all on, plays its last entry by Previous at its first, and skips a file that fails there back on from its last, while a queue not started has nothing before its first entry", async () => {
    const page = setup();
    page.store.setRepeat("all");
    seedQueue(page, [VIDEO, SECOND_VIDEO], 0);
    page.player.previous();
    await vi.waitFor(() => expect(page.elements.video.src).toContain("item-other"));
    expect(page.store.queueIndex.value).toBe(1);

    const failing = setup();
    failing.store.setRepeat("all");
    seedQueue(failing, [MKV, VIDEO, SECOND_VIDEO], 1);
    answerMissing(failing, MKV);
    failing.player.previous();
    await vi.waitFor(() => expect(failing.elements.video.src).toContain("item-mkv"));
    failing.player.videoFailed();
    await vi.waitFor(() => expect(failing.elements.video.src).toContain("item-other"));
    expect([failing.store.queueIndex.value, failing.notices]).toEqual([2, []]);

    // Stop leaves the queue not started, so Previous plays nothing, as with Repeat off.
    page.player.stop();
    const starts = page.requests("/api/playback/sessions").length;
    page.player.previous();
    await Promise.resolve();
    expect([page.store.current.value, page.requests("/api/playback/sessions").length]).toEqual([null, starts]);
  });

  it("keeps Next enabled at a full queue's end with Repeat all on, where it plays the first entry in place of a pick, while Random stays disabled", async () => {
    const page = setup();
    seedQueue(page, Array.from({ length: STARTING_QUEUE_LIMIT }, () => VIDEO), STARTING_QUEUE_LIMIT - 1);
    expect([page.player.nextReason.value, page.player.randomReason.value]).toEqual([QUEUE_FULL, QUEUE_FULL]);

    page.store.setRepeat("all");
    expect([page.player.nextReason.value, page.player.randomReason.value]).toEqual([null, QUEUE_FULL]);
    page.player.next();
    await vi.waitFor(() => expect(page.store.queueIndex.value).toBe(0));
    expect(page.requests("/api/random")).toEqual([]);
  });

  it.each([
    ["Next at an empty queue's end", "insert", (page: ReturnType<typeof setup>) => page.player.next()],
    [
      "Random with Jump, which put it after another entry",
      "jump",
      (page: ReturnType<typeof setup>) => {
        seedQueue(page, [SECOND_VIDEO], 0);
        void page.player.pickRandom();
      }
    ]
  ])("with Repeat all on, picks again past a random pick whose file is missing, from %s, rather than wrapping", async (_from, playBehavior, start) => {
    const page = setup({ "playback.playBehavior": playBehavior });
    page.store.setRepeat("all");
    page.answerRandom(MKV, VIDEO);
    answerMissing(page, MKV);
    start(page);
    await untilLoaded(page, 1);
    page.player.videoFailed();

    await vi.waitFor(() => expect(page.store.current.value?.itemId).toBe("item-video"));
    expect([page.requests("/api/random").length, page.notified.length, page.notices]).toEqual([2, 1, []]);
  });

  it("with one file queued and Repeat all on, has a file that fails follow Repeat one, never skipping onto itself: a skip on picks at random, and one back stops on its message", async () => {
    const page = setup();
    page.store.setRepeat("all");
    page.answerRandom(VIDEO);
    page.store.restoreQueue([queuedItem(MKV)], -1, 0);
    answerMissing(page, MKV);
    page.player.next();
    await untilLoaded(page, 1);
    page.player.videoFailed();
    await vi.waitFor(() => expect(page.store.current.value?.itemId).toBe("item-video"));
    expect([page.requests("/api/random").length, page.notified.length]).toEqual([1, 1]);

    const back = setup();
    back.store.setRepeat("all");
    back.store.restoreQueue([queuedItem(MKV)], 0, 0);
    answerMissing(back, MKV);
    back.player.previous();
    await untilLoaded(back, 1);
    back.player.videoFailed();
    await vi.waitFor(() => expect(back.notices).toEqual(["Video file not found."]));
    expect([back.notified, back.store.playAttemptId.value]).toEqual([[], 1]);
  });

  it("with Repeat all on, stops after ten skips in a row in a queue whose every file fails", async () => {
    const page = setup();
    page.store.setRepeat("all");
    answerMissing(page, MKV);
    seedQueue(page, [MKV, MKV], 1);
    page.player.next();
    for (let attempt = 1; attempt <= 11; attempt++) {
      await untilLoaded(page, attempt);
      page.player.videoFailed();
    }

    await vi.waitFor(() => expect(page.notices).toEqual(["Video file not found."]));
    expect([page.notified.length, page.requests("/api/random").length]).toEqual([10, 0]);
  });

  it("plays a tapped entry as a step through Next does, the user's play, which a pick still waiting gives way to", async () => {
    vi.useFakeTimers();
    const page = setup();
    seedQueue(page, [VIDEO, SECOND_VIDEO, MKV], 0);
    const answer = holdReply(page, "/api/random");
    const pick = page.player.pickRandom();

    page.player.playEntry(page.store.queue.value[2]!.key);
    await vi.advanceTimersByTimeAsync(0);
    answer(randomAnswer(PHOTO));
    await pick;

    expect([page.store.current.value?.itemId, page.store.queueIndex.value]).toEqual(["item-mkv", 2]);
    expect(page.elements.video.src).toBe("http://server/api/media/item-mkv?token=t");
    expect(page.store.queue.value.map((entry) => entry.item.itemId)).toEqual(["item-video", "item-other", "item-mkv"]);
    expect(page.said("Dropped the random pick, since the user started another play.")).toHaveLength(1);
  });

  it("loads a list as the queue, stopping what plays and starting nothing, so Play starts its first entry", async () => {
    const page = setup();
    seedQueue(page, [VIDEO, SECOND_VIDEO], 0);
    page.player.next();
    await vi.waitFor(() => expect(page.elements.video.src).toContain("item-other"));

    page.player.loadList([queuedItem(MKV), queuedItem(VIDEO)]);
    expect(page.store.queue.value.map((entry) => entry.item.itemId)).toEqual(["item-mkv", "item-video"]);
    expect([page.store.current.value, page.store.queueIndex.value, page.sessionStarts("item-mkv").length]).toEqual([null, -1, 0]);
    expect(page.said("The user stopped playback.")).toEqual([{ attempt: 1, hasCurrent: true, reason: "queueLoaded" }]);

    page.player.playOrPause();
    await vi.waitFor(() => expect(page.elements.video.src).toBe("http://server/api/media/item-mkv?token=t"));
    expect(page.store.queueIndex.value).toBe(0);
  });

  it("plays a list as the queue, from its first entry, as a tapped entry plays, the user's play", async () => {
    const page = setup();
    seedQueue(page, [VIDEO, SECOND_VIDEO], 0);

    expect(page.player.playList([queuedItem(MKV), queuedItem(VIDEO)])).toBe(true);
    await vi.waitFor(() => expect(page.elements.video.src).toBe("http://server/api/media/item-mkv?token=t"));

    expect(page.store.queue.value.map((entry) => entry.item.itemId)).toEqual(["item-mkv", "item-video"]);
    expect([page.store.current.value?.itemId, page.store.queueIndex.value]).toEqual(["item-mkv", 0]);
    expect(page.sessionStarts("item-mkv")).toHaveLength(1);
  });

  it.each([
    ["Play", (page: ReturnType<typeof setup>) => page.player.playOrPause()],
    ["Next", (page: ReturnType<typeof setup>) => page.player.next()]
  ])("keeps the queue but forgets its place once Stop ends playback, so Previous plays nothing and %s plays its first entry", async (_press, press) => {
    const page = setup();
    seedQueue(page, [VIDEO, SECOND_VIDEO, MKV], 0);
    page.player.next();
    await vi.waitFor(() => expect(page.elements.video.src).toContain("item-other"));
    page.player.stop();
    expect([page.store.current.value, page.store.queue.value.length, page.store.queueIndex.value]).toEqual([null, 3, -1]);

    page.player.previous();
    expect([page.store.current.value, page.store.queueIndex.value]).toEqual([null, -1]);
    press(page);
    await vi.waitFor(() => expect(page.elements.video.src).toContain("item-video"));
    expect([page.store.queueIndex.value, page.requests("/api/random").length]).toEqual([0, 0]);
  });

  it("keeps the queue when a reload's reopen fails, so Play goes on from the entry that played", async () => {
    const page = setup();
    page.store.restoreQueue([queuedItem(VIDEO), queuedItem(SECOND_VIDEO)], 0, 0);
    page.sessions.set("item-video", () => json({ error: "Item not found", code: "play_item_not_found" }, 404));

    await page.player.reopen({ itemId: "item-video", position: 30, playing: true, autoPaused: false, counted: true }, () => false);
    await vi.waitFor(() => expect(page.said("The item couldn't reopen.")).toEqual([{ attempt: 0, hasCurrent: false, reason: "refused", statusCode: 404 }]));
    expect([page.store.current.value, page.store.queue.value.length, page.store.queueIndex.value]).toEqual([null, 2, 0]);

    page.player.playOrPause();
    await vi.waitFor(() => expect(page.elements.video.src).toContain("item-other"));
    expect(page.store.queueIndex.value).toBe(1);
  });

  it("reopens a reload's playing entry in its place in the queue", async () => {
    const page = setup();
    page.store.restoreQueue([queuedItem(VIDEO), queuedItem(SECOND_VIDEO), queuedItem(MKV)], 1, 0);

    await page.player.reopen({ itemId: "item-other", position: 10, playing: true, autoPaused: false, counted: true }, () => false);

    expect(page.store.queue.value.map((entry) => entry.item.itemId)).toEqual(["item-video", "item-other", "item-mkv"]);
    expect([page.store.current.value?.itemId, page.store.queueIndex.value]).toEqual(["item-other", 1]);
    expect(page.elements.video.src).toContain("item-other");
  });
});

describe("counting a play", () => {
  const ORIGINS = ["a library play", "a queue step", "a random pick"] as const;

  /** Plays `item` as `origin` starts a play, and waits until its media is loading. */
  async function playFrom(page: ReturnType<typeof setup>, origin: (typeof ORIGINS)[number], item: PlayingItem): Promise<void> {
    if (origin === "a library play") {
      page.play(item, "library");
    } else if (origin === "a queue step") {
      seedQueue(page, [item, SECOND_VIDEO], 1);
      page.player.previous();
    } else {
      page.answerRandom(item);
      await page.player.pickRandom();
    }
    const element = item.mediaType === "photo" ? page.elements.photo : page.elements.video;
    await vi.waitFor(() => expect(element.src).toContain(item.itemId));
  }

  /** The items `/api/record-playback` was asked to count, once the requests already sent have gone out. */
  async function recorded(page: ReturnType<typeof setup>): Promise<string[]> {
    await answersArrive();
    return page.requests("/api/record-playback").map((request) => request.body.itemId);
  }

  /** The playing video, `seconds` long, has played, and plays on to `position`, where its time updates. */
  function playTo(page: ReturnType<typeof setup>, position: number, seconds = 100): void {
    const { video } = page.elements;
    video.duration = seconds;
    video.currentTime = position;
    page.player.videoTimeUpdated();
  }

  /** The server's resume settings say a video's play counts in its last `endWindowPercent` %, with `changes`. */
  function endWindowOf(page: ReturnType<typeof setup>, endWindowPercent: number, changes: Partial<typeof RESUME_SETTINGS> = {}): void {
    page.replies.set("/api/resume/settings", () => json({ ...RESUME_SETTINGS, endWindowPercent, ...changes }));
  }

  it.each(ORIGINS)("for %s, records no play for a video left before its end window", async (origin) => {
    const page = setup();
    await playFrom(page, origin, VIDEO);
    page.player.videoPlaying();
    await answersArrive();
    playTo(page, 89.9);
    page.player.stop();

    expect(await recorded(page)).toEqual([]);
  });

  it.each(ORIGINS)("for %s, records one play for a video once it reaches its end window, by the server's resume settings", async (origin) => {
    const page = setup();
    endWindowOf(page, 25);
    await playFrom(page, origin, VIDEO);
    page.player.videoPlaying();
    await answersArrive();
    playTo(page, 74.9);
    expect(await recorded(page)).toEqual([]);

    playTo(page, 75);
    expect(await recorded(page)).toEqual(["item-video"]);
    playTo(page, 99);
    page.player.videoEnded();
    expect(await recorded(page)).toEqual(["item-video"]);
  });

  it.each([
    ["a video shorter than the minimum length", {}, 3],
    ["a video played while resuming is off", { enabled: false }, 600]
  ] as const)("counts %s once it reaches its end window, as any video", async (_kind, changes, seconds) => {
    const page = setup();
    endWindowOf(page, 10, changes);
    page.play(VIDEO);
    page.player.videoPlaying();
    await answersArrive();
    playTo(page, seconds * 0.89, seconds);
    expect(await recorded(page)).toEqual([]);

    playTo(page, seconds * 0.95, seconds);
    expect(await recorded(page)).toEqual(["item-video"]);
  });

  it("counts a video a seek takes into its end window, as playing into it does", async () => {
    const page = setup();
    page.playVideo(VIDEO, 100);
    await answersArrive();

    page.player.seek("95");
    page.player.videoTimeUpdated();

    expect(await recorded(page)).toEqual(["item-video"]);
  });

  it("counts nothing for a video before it plays, nor for the play from its start that readies its stream for a jump to its place in its end window", async () => {
    const page = setup({}, undefined, { canPlayType: playsHls });
    page.play({ ...COPIED, resumePosition: { positionSeconds: 3500, durationSeconds: 3600 } }, "library");
    await answersArrive();
    const { video } = page.elements;
    video.duration = 3600;
    page.player.videoMetadataLoaded();
    page.player.videoTimeUpdated();
    expect([video.currentTime, await recorded(page)]).toEqual([0, []]);

    // The play from its start readies the stream, and its first `playing` jumps to its place.
    video.currentTime = 1.5;
    page.player.videoTimeUpdated();
    expect(await recorded(page)).toEqual([]);
    page.player.videoPlaying();
    expect(video.currentTime).toBe(3500);
    page.player.videoSeeked();
    page.player.videoPlaying();
    page.player.videoTimeUpdated();
    expect(await recorded(page)).toEqual(["item-video"]);
  });

  it("until the server gives the end window, counts a video only at its end", async () => {
    const page = setup();
    holdReply(page, "/api/resume/settings");
    page.playVideo(VIDEO, 100);
    playTo(page, 99.9);
    expect(await recorded(page)).toEqual([]);

    playTo(page, 100);
    expect(await recorded(page)).toEqual(["item-video"]);
  });

  it("counts a video whose length the browser can't know at its end", async () => {
    const page = setup();
    page.playVideo(VIDEO, Number.POSITIVE_INFINITY);
    await answersArrive();
    page.elements.video.currentTime = 600;
    page.player.videoTimeUpdated();
    expect(await recorded(page)).toEqual([]);

    page.player.videoEnded();
    expect(await recorded(page)).toEqual(["item-video"]);
  });

  it("reads the end window again as each video starts, so a changed setting counts the next video by it", async () => {
    const page = setup();
    page.playVideo(VIDEO, 100);
    await answersArrive();
    playTo(page, 80);
    expect(await recorded(page)).toEqual([]);

    endWindowOf(page, 30);
    page.playVideo(SECOND_VIDEO, 100);
    await answersArrive();
    playTo(page, 80);

    expect(await recorded(page)).toEqual(["item-other"]);
    expect(page.requests("/api/resume/settings")).toHaveLength(2);
  });

  it("sets the end window by the latest read alone, not by an earlier video's answer that comes after it", async () => {
    const page = setup();
    const answerFirst = holdReply(page, "/api/resume/settings");
    page.playVideo(VIDEO, 100);
    endWindowOf(page, 30);
    page.playVideo(SECOND_VIDEO, 100);
    await answersArrive();
    answerFirst(json({ ...RESUME_SETTINGS, endWindowPercent: 0 }));
    await answersArrive();
    playTo(page, 80);

    expect(await recorded(page)).toEqual(["item-other"]);
  });

  it("logs a failed read of the end window, and a failed record of a play, which nothing sends again", async () => {
    const page = setup();
    page.replies.set("/api/resume/settings", () => json({ error: "The settings couldn't be read." }, 500));
    page.replies.set("/api/record-playback", () => json({ error: "The play couldn't be recorded." }, 500));
    page.playVideo(VIDEO, 100);
    await vi.waitFor(() => expect(page.said("API request failed.")).toMatchObject([{ endpoint: "api-resume-settings", ex: { type: "HttpStatusError", code: "500" } }]));

    // Without the end window, the video counts at its end.
    playTo(page, 100);
    await vi.waitFor(() => expect(page.said("API request failed.")[1]).toMatchObject({ endpoint: "api-record-playback", ex: { type: "HttpStatusError", code: "500" } }));
    page.player.videoEnded();
    expect(await recorded(page)).toEqual(["item-video"]);
  });

  it("counts no play when Don't record plays is turned on before the video reaches its end window", async () => {
    const page = setup();
    page.playVideo(VIDEO, 100);
    await answersArrive();
    page.store.setDontRecordPlays(true);
    playTo(page, 95);
    page.store.setDontRecordPlays(false);
    playTo(page, 96);

    expect(await recorded(page)).toEqual([]);
  });

  it.each(ORIGINS)("for %s, records no play for a photo left before it has shown for Advance after, with autoplay off", async (origin) => {
    vi.useFakeTimers();
    const page = setup();
    await playFrom(page, origin, PHOTO);
    page.player.photoLoaded();
    await vi.advanceTimersByTimeAsync(14_999);
    page.player.stop();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(await recorded(page)).toEqual([]);
  });

  it("records no play for a photo still showing once the player detaches", async () => {
    vi.useFakeTimers();
    const page = setup();
    page.play(PHOTO);
    page.player.photoLoaded();
    await vi.advanceTimersByTimeAsync(14_999);
    page.player.detach();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(await recorded(page)).toEqual([]);
  });

  it.each(ORIGINS)("for %s, records one play for a photo once it has shown for Advance after, with autoplay off", async (origin) => {
    vi.useFakeTimers();
    const page = setup();
    await playFrom(page, origin, PHOTO);
    await vi.advanceTimersByTimeAsync(5_000);
    // Its time starts once it loads.
    page.player.photoLoaded();
    await vi.advanceTimersByTimeAsync(14_999);
    expect(await recorded(page)).toEqual([]);

    await vi.advanceTimersByTimeAsync(1);
    expect(await recorded(page)).toEqual(["item-photo"]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await recorded(page)).toEqual(["item-photo"]);
  });

  it("with autoplay on, records no play for a photo left before Advance after, and one for a photo autoplay moves on from", async () => {
    vi.useFakeTimers();
    const page = setup();
    page.player.toggleAutoplay();
    page.answerRandom(SECOND_VIDEO, SECOND_VIDEO);
    page.play(PHOTO);
    page.player.photoLoaded();
    await vi.advanceTimersByTimeAsync(10_000);
    page.player.next();
    await vi.advanceTimersByTimeAsync(0);
    expect(await recorded(page)).toEqual([]);

    page.play(PHOTO);
    page.player.photoLoaded();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(page.store.current.value?.itemId).toBe("item-other");
    expect(await recorded(page)).toEqual(["item-photo"]);
  });

  it("counts a photo the user holds the timer of once it has shown for Advance after, since it still shows", async () => {
    vi.useFakeTimers();
    const page = setup();
    page.player.toggleAutoplay();
    page.play(PHOTO);
    page.player.photoLoaded();
    await vi.advanceTimersByTimeAsync(5_000);
    page.player.playOrPause();
    expect(page.player.playButton.value.showsPause).toBe(false);
    await vi.advanceTimersByTimeAsync(10_000);

    expect(await recorded(page)).toEqual(["item-photo"]);
  });

  it("holds a photo's count while Auto-Pause holds playback, and counts it once it has shown for Advance after in all", async () => {
    vi.useFakeTimers();
    const page = setup();
    page.play(PHOTO);
    page.player.photoLoaded();
    await vi.advanceTimersByTimeAsync(10_000);
    page.player.autoPause();
    await vi.advanceTimersByTimeAsync(60_000);
    page.player.autoResume();
    await vi.advanceTimersByTimeAsync(4_999);
    expect(await recorded(page)).toEqual([]);

    await vi.advanceTimersByTimeAsync(1);
    expect(await recorded(page)).toEqual(["item-photo"]);
  });

  it("starts a photo's count held when it loads while Auto-Pause holds playback, and runs it once Auto-Pause resumes", async () => {
    vi.useFakeTimers();
    const page = setup();
    page.play(VIDEO);
    const answer = holdReply(page, "/api/random");
    page.player.next();
    page.player.autoPause();
    answer(randomAnswer({ ...PHOTO }));
    await vi.advanceTimersByTimeAsync(0);
    page.player.photoLoaded();
    await vi.advanceTimersByTimeAsync(60_000);
    expect([page.store.current.value?.itemId, await recorded(page)]).toEqual(["item-photo", []]);

    page.player.autoResume();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(await recorded(page)).toEqual(["item-photo"]);
  });

  it("counts a photo once it has shown for a new Advance after, with autoplay off", async () => {
    vi.useFakeTimers();
    const page = setup();
    page.play(PHOTO);
    page.player.photoLoaded();
    await vi.advanceTimersByTimeAsync(10_000);
    page.store.setAdvanceAfter(12);
    await vi.advanceTimersByTimeAsync(1_999);
    expect(await recorded(page)).toEqual([]);

    await vi.advanceTimersByTimeAsync(1);
    expect(await recorded(page)).toEqual(["item-photo"]);
  });

  it.each(ORIGINS.flatMap((origin) => [[origin, "a video", MKV] as const, [origin, "a photo", HEIC] as const]))(
    "for %s, records no play for %s that fails before it starts",
    async (origin, _kind, item) => {
      const page = setup();
      answerProbe(page, item, () => media(206));
      await playFrom(page, origin, item);
      await failFormat(page);

      // Each stops on a message: a library play on the file's, the step at the oldest entry too, and the pick once its
      // skip finds nothing else.
      await vi.waitFor(() => expect(page.notices).toHaveLength(1));
      expect(await recorded(page)).toEqual([]);
    }
  );

  it.each(ORIGINS)("for %s, records no second play as a looping video plays again", async (origin) => {
    const page = setup();
    page.store.setRepeat("one");
    await playFrom(page, origin, VIDEO);
    page.player.videoPlaying();
    await watchToEndWindow(page);
    expect(await recorded(page)).toEqual(["item-video"]);

    // The browser repeats a looping video itself, which fires `playing` again as it starts over.
    page.elements.video.currentTime = 0;
    page.player.videoPlaying();
    await watchToEndWindow(page);
    expect(await recorded(page)).toEqual(["item-video"]);
    expect(page.store.playAttemptId.value).toBe(1);
  });

  it("counts a video the browser repeats itself once it goes back from its end, which fires no `ended`, by a 0% end window", async () => {
    const page = setup();
    endWindowOf(page, 0);
    page.store.setRepeat("one");
    page.playVideo(VIDEO, 100);
    await answersArrive();
    expect(page.elements.video.loop).toBe(true);
    playTo(page, 99.8);
    expect(await recorded(page)).toEqual([]);

    playTo(page, 0.1);
    expect(await recorded(page)).toEqual(["item-video"]);
  });

  it("counts a video the loop has the browser repeat, its markers at its start and end, once it goes back from its end", async () => {
    const page = setup();
    endWindowOf(page, 0);
    page.playVideo(VIDEO, 100);
    await answersArrive();
    page.player.setLoop(true);
    expect(page.elements.video.loop).toBe(true);
    playTo(page, 99.8);
    expect(await recorded(page)).toEqual([]);

    playTo(page, 0.1);
    expect(await recorded(page)).toEqual(["item-video"]);
  });

  it("counts no play for a looping video the user seeks back from near its end", async () => {
    const page = setup();
    endWindowOf(page, 0);
    page.store.setRepeat("one");
    page.playVideo(VIDEO, 100);
    await answersArrive();
    playTo(page, 99.8);
    page.player.seek("10");
    playTo(page, 10.2);

    expect(await recorded(page)).toEqual([]);
  });

  it("counts one play for a stretch between loop markers in the video's end window, however often it repeats", async () => {
    const page = setup();
    page.playVideo(VIDEO, 100);
    await answersArrive();
    const { video } = page.elements;
    page.player.setLoopMark("start", 92);
    page.player.setLoopMark("end", 98);
    expect([page.player.loopMarks.value, video.currentTime]).toEqual([{ start: 92 / 100, end: 98 / 100 }, 92]);
    page.player.videoTimeUpdated();
    expect(await recorded(page)).toEqual(["item-video"]);

    for (let repeat = 0; repeat < 3; repeat++) {
      video.currentTime = 98.1;
      page.player.videoTimeUpdated();
      expect(video.currentTime).toBe(92);
      page.player.videoTimeUpdated();
    }
    expect(await recorded(page)).toEqual(["item-video"]);
  });

  it.each([
    ["a video", true, VIDEO],
    ["a video", false, VIDEO],
    ["a photo", true, PHOTO],
    ["a photo", false, PHOTO]
  ] as const)("goes on with the play of %s a reload reopens, which counts once unless it had counted, counted %s", async (_kind, counted, item) => {
    vi.useFakeTimers();
    const page = setup();
    page.sessions.set(item.itemId, () => sessionAnswer(item));
    await page.player.reopen({ itemId: item.itemId, position: item === VIDEO ? 30 : 0, playing: true, autoPaused: false, counted }, () => false);
    if (item === VIDEO) {
      page.elements.video.duration = 100;
      page.player.videoMetadataLoaded();
      page.player.videoPlaying();
      await watchToEndWindow(page);
      page.player.videoEnded();
    } else {
      page.player.photoLoaded();
      await vi.advanceTimersByTimeAsync(60_000);
    }

    expect(await recorded(page)).toEqual(counted ? [] : [item.itemId]);
  });

  it.each([
    ["a video", VIDEO],
    ["a photo", PHOTO]
  ] as const)("keeps whether the play of %s has counted in its place, for a reload", async (_kind, item) => {
    vi.useFakeTimers();
    const page = setup();
    page.play(item);
    startMedia(page);
    expect(page.player.place()?.counted).toBe(false);

    if (item === VIDEO) {
      await watchToEndWindow(page);
    } else {
      await vi.advanceTimersByTimeAsync(15_000);
    }
    expect(page.player.place()?.counted).toBe(true);
  });
});

describe("where a video was left", () => {
  const LEFT = { positionSeconds: 1800, durationSeconds: 3600 };

  /** The places saved so far, each as `{ itemId, at, settles }`, with `keepalive` where it was sent to outlast the page. */
  async function saved(page: ReturnType<typeof setup>) {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    return page.requests("/api/resume/save").map(({ body, keepalive }) => ({
      itemId: body.itemId,
      at: body.positionSeconds,
      settles: body.settles,
      ...(keepalive ? { keepalive } : {})
    }));
  }

  /** The saves sent so far have been answered, so the next goes at once rather than waiting its turn. */
  async function answered(): Promise<void> {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }

  /** The video plays on to `seconds`, as its time updates. */
  function playTo(page: ReturnType<typeof setup>, seconds: number): void {
    page.elements.video.currentTime = seconds;
    page.player.videoTimeUpdated();
  }

  /** The video's metadata loads, `seconds` long, where the player puts it at a place it resumes from. */
  function metadata(page: ReturnType<typeof setup>, seconds: number): void {
    page.elements.video.duration = seconds;
    page.player.videoMetadataLoaded();
  }

  it("starts a library play of a video where it was left", () => {
    const page = setup();
    page.play({ ...VIDEO, resumePosition: LEFT }, "library");
    metadata(page, 3600);

    expect(page.elements.video.currentTime).toBe(1800);
  });

  it.each(["a library play", "a random pick", "a reload's reopen"] as const)(
    "starts Timer mode's stretch where %s resumes, so the video plays on from there",
    async (origin) => {
      const page = setup();
      page.store.setAdvanceAfter(10);
      page.store.setAutoplayMode("timer");
      page.store.setRepeatOneStopsAutoplay(true);
      page.player.toggleAutoplay();
      page.store.setRepeat("one");
      if (origin === "a library play") {
        page.play({ ...VIDEO, resumePosition: LEFT }, "library");
      } else if (origin === "a random pick") {
        page.sessions.set("item-video", () => sessionAnswer({ ...VIDEO, resumePosition: LEFT }));
        page.answerRandom(VIDEO);
        await page.player.pickRandom();
        await untilLoaded(page, 1);
      } else {
        page.sessions.set("item-video", () => sessionAnswer(VIDEO));
        await page.player.reopen({ itemId: "item-video", position: 1800, playing: true, autoPaused: false, counted: true }, () => false);
      }
      expect(page.elements.video.src).toContain("item-video");
      metadata(page, 3600);
      page.player.videoPlaying();

      playTo(page, 1805);

      expect(page.elements.video.currentTime).toBe(1805);
      playTo(page, 1810);
      expect(page.elements.video.currentTime).toBe(1800);
    }
  );

  it("starts a queue step to a video where its session start's answer says it was left", async () => {
    const page = setup();
    seedQueue(page, [VIDEO, SECOND_VIDEO], 1);
    page.sessions.set("item-video", () => sessionAnswer({ ...VIDEO, resumePosition: LEFT }));

    page.player.previous();
    await vi.waitFor(() => expect(page.elements.video.src).toContain("item-video"));
    metadata(page, 3600);

    expect(page.elements.video.currentTime).toBe(1800);
  });

  it.each([
    ["Random, with Insert", "insert", (page: ReturnType<typeof setup>): void => void page.player.pickRandom()],
    ["Random, with Jump", "jump", (page: ReturnType<typeof setup>): void => void page.player.pickRandom()],
    ["autoplay at the queue's end", "insert", (page: ReturnType<typeof setup>): void => {
      page.player.toggleAutoplay();
      page.player.videoEnded();
    }],
    ["Next at the queue's end", "jump", (page: ReturnType<typeof setup>): void => page.player.next()]
  ] as const)("starts a random pick by %s where its session start's answer says the video was left", async (_way, playBehavior, press) => {
    const page = setup({ "playback.playBehavior": playBehavior });
    page.playVideo(SECOND_VIDEO, 65);
    // The pick's own answer has no place, as the server's has none, and the session its play starts carries it.
    page.answerRandom(VIDEO);
    page.sessions.set("item-video", () => sessionAnswer({ ...VIDEO, resumePosition: LEFT }));

    press(page);
    await untilLoaded(page, 2);
    metadata(page, 3600);

    expect([page.store.current.value?.itemId, page.elements.video.currentTime]).toEqual(["item-video", 1800]);
  });

  it("reopens a reload at its own place, not the one the server keeps", async () => {
    const page = setup();
    page.sessions.set("item-video", () => sessionAnswer({ ...VIDEO, resumePosition: LEFT }));

    await page.player.reopen({ itemId: "item-video", position: 300, playing: true, autoPaused: false, counted: true }, () => false);
    metadata(page, 3600);

    expect(page.elements.video.currentTime).toBe(300);
  });

  it("saves a playing video's place every 10 s of its time, and settles it as it pauses", async () => {
    const page = setup();
    page.playVideo(VIDEO, 3600);
    playTo(page, 5);
    playTo(page, 14.9);
    expect(await saved(page)).toEqual([]);

    playTo(page, 15);
    playTo(page, 24);
    await answered();
    playTo(page, 25);
    await answered();
    page.elements.video.pause();
    page.player.videoPlayStateChanged();

    expect(await saved(page)).toEqual([
      { itemId: "item-video", at: 15, settles: false },
      { itemId: "item-video", at: 25, settles: false },
      { itemId: "item-video", at: 25, settles: true }
    ]);
  });

  it("saves nothing for a video until it has played", async () => {
    const page = setup();
    page.play(VIDEO);
    metadata(page, 3600);
    playTo(page, 30);
    page.player.settlePlace();

    expect(await saved(page)).toEqual([]);
  });

  it("settles the place of a video it leaves under that video's id, and a video's end as its end", async () => {
    const page = setup();
    page.playVideo(VIDEO, 3600);
    playTo(page, 600);

    page.playVideo(SECOND_VIDEO, 1200);
    page.elements.video.currentTime = 1200;
    page.elements.video.ended = true;
    page.player.videoEnded();

    expect(await saved(page)).toEqual([
      { itemId: "item-video", at: 600, settles: true },
      { itemId: "item-other", at: 1200, settles: true }
    ]);
  });

  it("settles the playing video's place as the page goes, sent to outlast it", async () => {
    const page = setup();
    page.playVideo(VIDEO, 3600);
    playTo(page, 100);

    page.player.settlePlace();

    expect(await saved(page)).toEqual([{ itemId: "item-video", at: 100, settles: true, keepalive: true }]);
  });

  it("sends a place still waiting behind a save on its way as the page goes, for a video it has left", async () => {
    const page = setup();
    holdReply(page, "/api/resume/save");
    page.playVideo(VIDEO, 3600);
    playTo(page, 0);
    playTo(page, 15);
    playTo(page, 600);
    // Leaving the video settles its place, which waits for the save on its way; the next video hasn't played yet.
    page.play(SECOND_VIDEO);

    page.player.settlePlace();

    expect(await saved(page)).toEqual([
      { itemId: "item-video", at: 15, settles: false },
      { itemId: "item-video", at: 600, settles: true, keepalive: true }
    ]);
  });

  it("saves a looping video by the same rules, its saves after a loop recording its new place", async () => {
    const page = setup();
    page.store.setRepeat("one");
    page.playVideo(VIDEO, 3600);
    expect(page.elements.video.loop).toBe(true);
    playTo(page, 0);
    playTo(page, 3595);
    await answered();

    // The browser repeats the video itself, back from its end to its start, and it plays on.
    playTo(page, 0.2);
    await answered();
    playTo(page, 30);
    await answered();
    page.elements.video.pause();
    page.player.videoPlayStateChanged();

    expect(await saved(page)).toEqual([
      { itemId: "item-video", at: 3595, settles: false },
      { itemId: "item-video", at: 0.2, settles: false },
      { itemId: "item-video", at: 30, settles: false },
      { itemId: "item-video", at: 30, settles: true }
    ]);
  });

  it("saves no place while Don't record plays is on, or while the server runs without a library", async () => {
    const page = setup({ "developer.dontRecordPlays": true });
    page.playVideo(VIDEO, 3600);
    playTo(page, 0);
    playTo(page, 60);
    page.player.settlePlace();

    const without = setup();
    without.store.libraryState.value = "missing";
    without.playVideo(VIDEO, 3600);
    playTo(without, 0);
    playTo(without, 60);
    without.player.settlePlace();

    expect([await saved(page), await saved(without)]).toEqual([[], []]);
  });
});

describe("recovering a video that had played", () => {
  /** Plays VIDEO forward until it has played to `position`, answering a session's start with a fresh stream. */
  function playedTo(position: number, options: { paused?: boolean } = {}) {
    const page = setup();
    page.sessions.set("item-video", () => sessionAnswer(VIDEO, "/api/media/item-video?token=fresh"));
    page.playVideo(VIDEO, 65);
    page.elements.video.currentTime = position;
    if (options.paused) {
      page.player.playOrPause();
    }
    return page;
  }

  /** The fresh sessions started for VIDEO: its own play was forward, which starts none. */
  function freshSessions(page: ReturnType<typeof setup>) {
    return page.sessionStarts("item-video");
  }

  it("starts a fresh session and plays on from where it was, with no message, recording no second play", async () => {
    const page = playedTo(30);
    // Its play counted as it reached its end window, and the user went back to 30 s.
    await watchToEndWindow(page);
    page.elements.video.currentTime = 30;
    await vi.waitFor(() => expect(page.requests("/api/record-playback")).toHaveLength(1));
    const plays = page.elements.video.plays.length;
    page.player.videoFailed();

    await vi.waitFor(() => expect(page.elements.video.src).toBe("http://server/api/media/item-video?token=fresh"));
    expect(freshSessions(page)).toHaveLength(1);
    expect(page.elements.video.plays.slice(plays)).toEqual(["display=block muted=false src=http://server/api/media/item-video?token=fresh"]);
    // The new source starts at its beginning; its metadata seeks it to where it was.
    page.elements.video.currentTime = 0;
    page.player.videoMetadataLoaded();
    expect(page.elements.video.currentTime).toBe(30);
    page.player.videoPlaying();

    expect(page.notices).toEqual([]);
    expect(page.notified).toEqual([]);
    expect(probesOf(page, VIDEO)).toHaveLength(0);
    await watchToEndWindow(page);
    expect(page.requests("/api/record-playback")).toHaveLength(1);
    expect(page.store.current.value!.stream?.streamUrl).toBe("/api/media/item-video?token=fresh");
    expect(page.store.loading.shown.value).toBe(false);
    expect(page.said("Recovering with a fresh session.")).toContainEqual({ attempt: 1, hasCurrent: true });
    expect(leakedEntries(page)).toEqual([]);
  });

  /** Gives the video a picture on screen, 1920 by 1080, as a video that has played has until its source changes. */
  function showPicture(page: ReturnType<typeof setup>) {
    Object.assign(page.elements.video, { readyState: 4, videoWidth: 1920, videoHeight: 1080 });
  }

  it("holds the video's picture over it from the swap to its fresh session's stream until the fresh source plays", async () => {
    const page = playedTo(30);
    showPicture(page);
    const { heldFrame } = page.elements;
    page.player.videoFailed();
    expect(heldFrame.style.display).toBe("none");

    await vi.waitFor(() => expect(page.elements.video.src).toContain("token=fresh"));
    expect(heldFrame.copied).toEqual(["http://server/api/media/item-video?token=t 1920x1080"]);
    expect([heldFrame.width, heldFrame.height]).toEqual([1920, 1080]);
    expect(heldFrame.style.display).toBe("block");
    page.player.videoMetadataLoaded();
    expect(heldFrame.style.display).toBe("block");

    page.player.videoPlaying();
    expect(heldFrame.style.display).toBe("none");
    // A canvas keeps its pixels while it has a size, some 33 MB for a 4K picture, so a released one has none.
    expect([heldFrame.width, heldFrame.height]).toEqual([0, 0]);
  });

  it("holds a paused video's picture until the fresh source shows its place", async () => {
    const page = playedTo(12, { paused: true });
    showPicture(page);
    const { heldFrame } = page.elements;
    page.player.videoFailed();

    await vi.waitFor(() => expect(page.elements.video.src).toContain("token=fresh"));
    expect(heldFrame.style.display).toBe("block");
    page.player.videoMetadataLoaded();
    expect(heldFrame.style.display).toBe("block");

    page.player.videoSeeked();
    expect(heldFrame.style.display).toBe("none");
    expect(page.elements.video.paused).toBe(true);
  });

  it("lets the held picture go when playback stops before the fresh source shows its own", async () => {
    const page = playedTo(30);
    showPicture(page);
    page.player.videoFailed();
    await vi.waitFor(() => expect(page.elements.heldFrame.style.display).toBe("block"));

    page.player.stop();

    expect(page.elements.heldFrame.style.display).toBe("none");
  });

  it("lets the held picture go when the fresh source fails too, as while the drive or share is down, since nothing replaces it", async () => {
    const page = playedTo(30);
    answerProbe(page, VIDEO, () => json({ error: "Media can't be read" }, 503));
    showPicture(page);
    page.player.videoFailed();
    await vi.waitFor(() => expect(page.elements.video.src).toContain("token=fresh"));
    expect(page.elements.heldFrame.style.display).toBe("block");

    page.player.videoFailed();

    await vi.waitFor(() => expect(page.notices).toEqual([COULD_NOT_LOAD_VIDEO]));
    expect(page.elements.heldFrame.style.display).toBe("none");
  });

  it("holds no picture for a video that has none to copy", async () => {
    const page = playedTo(30);
    page.player.videoFailed();

    await vi.waitFor(() => expect(page.elements.video.src).toContain("token=fresh"));
    expect(page.elements.heldFrame.copied).toEqual([]);
    expect(page.elements.heldFrame.style.display).toBe("none");
  });

  it("stays paused at its position when it was paused", async () => {
    const page = playedTo(12, { paused: true });
    const plays = page.elements.video.plays.length;
    page.player.videoFailed();

    await vi.waitFor(() => expect(page.elements.video.src).toContain("token=fresh"));
    page.elements.video.currentTime = 0;
    page.player.videoMetadataLoaded();
    expect(page.elements.video.currentTime).toBe(12);
    expect(page.elements.video.plays.length).toBe(plays);
    expect(page.elements.video.paused).toBe(true);
    expect(page.notices).toEqual([]);
    expect(page.store.loading.shown.value).toBe(false);
  });

  it("stays paused when the user pauses it while it waits for its fresh session", async () => {
    const page = playedTo(30);
    const answer = holdSession(page, "item-video");
    const plays = page.elements.video.plays.length;
    page.player.videoFailed();
    // A source that fails fires no pause, so the video still reads as playing, and Pause pauses it.
    page.player.playOrPause();
    answer(sessionAnswer(VIDEO, "/api/media/item-video?token=fresh"));

    await vi.waitFor(() => expect(page.elements.video.src).toContain("token=fresh"));
    expect(page.elements.video.plays.length).toBe(plays);
    expect(page.elements.video.paused).toBe(true);
    expect(page.player.playButton.value.showsPause).toBe(false);
    expect(page.store.loading.shown.value).toBe(false);
  });

  it("stays paused while Auto-Pause paused it during the wait, and plays on once Auto-Pause lets go", async () => {
    const page = playedTo(30);
    const answer = holdSession(page, "item-video");
    page.player.videoFailed();
    page.player.autoPause();
    answer(sessionAnswer(VIDEO, "/api/media/item-video?token=fresh"));
    await vi.waitFor(() => expect(page.elements.video.src).toContain("token=fresh"));
    const plays = page.elements.video.plays.length;
    expect(page.elements.video.paused).toBe(true);

    page.player.autoResume();
    await vi.waitFor(() =>
      expect(page.elements.video.plays.slice(plays)).toEqual(["display=block muted=false src=http://server/api/media/item-video?token=fresh"])
    );
  });

  it("waits for the connection while the server can't be reached, with no dialog, and then recovers", async () => {
    vi.useFakeTimers();
    const page = playedTo(30);
    page.store.reconnecting.value = true;
    page.player.videoFailed();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(freshSessions(page)).toHaveLength(0);
    expect(page.notices).toEqual([]);
    expect(page.said("Waiting for the connection.")).toContainEqual({ attempt: 1, hasCurrent: true });

    page.store.reconnecting.value = false;
    await vi.advanceTimersByTimeAsync(0);
    expect(freshSessions(page)).toHaveLength(1);
    expect(page.elements.video.src).toContain("token=fresh");
    expect(page.notices).toEqual([]);
  });

  it("waits for the connection when its request can't reach the server, and asks again once it is back", async () => {
    vi.useFakeTimers();
    const page = playedTo(30);
    let reachable = false;
    page.sessions.set("item-video", () => {
      if (!reachable) {
        throw new TypeError("Failed to fetch");
      }
      return sessionAnswer(VIDEO, "/api/media/item-video?token=fresh");
    });
    page.player.videoFailed();
    await vi.advanceTimersByTimeAsync(0);
    expect(freshSessions(page)).toHaveLength(1);

    // The connection finds the server down, and then back.
    page.store.reconnecting.value = true;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(freshSessions(page)).toHaveLength(1);
    reachable = true;
    page.store.reconnecting.value = false;
    await vi.advanceTimersByTimeAsync(0);
    expect(freshSessions(page)).toHaveLength(2);
    expect(page.elements.video.src).toContain("token=fresh");
    expect(page.notices).toEqual([]);
  });

  it("asks about the file when the fresh session's stream fails too", async () => {
    const page = playedTo(30);
    answerProbe(page, { ...VIDEO, stream: progressive("/api/media/item-video?token=fresh") }, () => json({}, 503));
    page.player.videoFailed();
    await vi.waitFor(() => expect(page.elements.video.src).toContain("token=fresh"));
    page.player.videoFailed();

    await vi.waitFor(() => expect(page.notices).toEqual([COULD_NOT_LOAD_VIDEO]));
    expect(freshSessions(page)).toHaveLength(1);
    expect(probesOf(page, VIDEO)).toHaveLength(1);
  });

  it("recovers again once the video has played on past the place it recovered from, as for a second server restart in one video", async () => {
    const page = playedTo(30);
    let fresh = 0;
    page.sessions.set("item-video", () => sessionAnswer(VIDEO, `/api/media/item-video?token=fresh${++fresh}`));
    page.player.videoFailed();
    await vi.waitFor(() => expect(page.elements.video.src).toContain("token=fresh1"));
    page.elements.video.currentTime = 0;
    page.player.videoMetadataLoaded();
    page.player.videoPlaying();
    page.elements.video.currentTime = 50;

    // A second restart later in the same video: it plays on again from where it had reached.
    page.player.videoFailed();
    await vi.waitFor(() => expect(page.elements.video.src).toContain("token=fresh2"));
    page.elements.video.currentTime = 0;
    page.player.videoMetadataLoaded();
    expect(page.elements.video.currentTime).toBe(50);
    page.player.videoPlaying();

    expect(freshSessions(page)).toHaveLength(2);
    expect(probesOf(page, VIDEO)).toHaveLength(0);
    expect(page.notices).toEqual([]);
    // It goes on with the same play, which counts once it reaches its end window.
    expect(page.requests("/api/record-playback")).toHaveLength(0);
    await watchToEndWindow(page);
    expect(page.requests("/api/record-playback")).toHaveLength(1);
  });

  it("asks about the file when it fails again at the place it recovered from, once it has played there, and retries it rather than recovering without end", async () => {
    const page = playedTo(30);
    answerProbe(page, VIDEO, () => media(206));
    page.answerRandom(SECOND_VIDEO);
    page.player.videoFailed();
    await vi.waitFor(() => expect(page.elements.video.src).toContain("token=fresh"));
    page.elements.video.currentTime = 0;
    page.player.videoMetadataLoaded();
    page.player.videoPlaying();

    // It fails again a little past where it recovered, as a file whose decoding fails at a fixed point does.
    page.elements.video.currentTime = 31;
    await failFormat(page);

    await vi.waitFor(() => expect(page.store.current.value?.itemId).toBe("item-other"));
    expect([freshSessions(page).length, retriesOf(page, VIDEO), probesOf(page, VIDEO).length]).toEqual([2, 1, 2]);
    expect(page.notified).toEqual([{ kind: "skips", text: "Skipped a file this browser can't play.", detail: "clip.mp4", key: "skip" }]);
  });

  it("goes on as a queue step's request does when the server refuses it: a missing file skips, without asking about it", async () => {
    const page = playedTo(30);
    page.answerRandom(SECOND_VIDEO);
    page.sessions.set("item-video", () => json({ error: "Media not found", code: "play_media_missing" }, 404));
    page.player.videoFailed();

    await vi.waitFor(() => expect(page.store.current.value?.itemId).toBe("item-other"));
    expect(page.notified).toEqual([{ kind: "skips", text: "Skipped a missing file.", detail: "clip.mp4", key: "skip" }]);
    expect(probesOf(page, VIDEO)).toHaveLength(0);
    expect(page.said("A playback session didn't start.")).toContainEqual({ attempt: 1, hasCurrent: true, step: "recover", reason: "refused", statusCode: 404 });
  });

  it("asks about a video that never played straight away, without a fresh session", async () => {
    const page = setup();
    answerProbe(page, VIDEO, () => json({}, 503));
    page.play(VIDEO);
    page.player.videoFailed();

    await vi.waitFor(() => expect(page.notices).toEqual([COULD_NOT_LOAD_VIDEO]));
    expect(freshSessions(page)).toHaveLength(0);
    expect(probesOf(page, VIDEO)).toHaveLength(1);
  });
});

describe("a video whose stream was lost without an error", () => {
  /** The answer of a server that no longer has the stream, as once its media token expired or a restart dropped it. */
  const gone = () => json({ error: "Media not found" }, 404);

  /**
   * Plays VIDEO, 600 s long, forward to `position`, its picture on screen, with a server whose range requests about its
   * stream answer with `probe`, and which starts a fresh session with a fresh stream.
   */
  function playingAt(position: number, probe: () => Response | Promise<Response> = () => media(206), options: { canPlayType?: CanPlayType } = {}) {
    vi.useFakeTimers();
    const page = setup({}, undefined, options);
    answerProbe(page, VIDEO, probe);
    page.sessions.set("item-video", () => sessionAnswer(VIDEO, "/api/media/item-video?token=fresh"));
    page.playVideo(VIDEO, 600);
    Object.assign(page.elements.video, { readyState: 4, videoWidth: 1920, videoHeight: 1080 });
    moveTo(page, position);
    return page;
  }

  /** The video plays on to `position`, as its time update says. */
  function moveTo(page: ReturnType<typeof setup>, position: number) {
    page.elements.video.currentTime = position;
    page.player.videoTimeUpdated();
  }

  /** The user pauses or plays the video with Play/Pause, as its `pause` or `play` event follows. */
  function pressPlayPause(page: ReturnType<typeof setup>) {
    page.player.playOrPause();
    page.player.videoPlayStateChanged();
  }

  it(`asks about a playing video's stream once it hasn't moved for ${STALL_CHECK_MS / 1000} s, and plays one the server lost on from a fresh session where it was, its picture held`, async () => {
    const page = playingAt(120, gone);
    await vi.advanceTimersByTimeAsync(STALL_CHECK_MS - 1);
    expect(probesOf(page, VIDEO)).toHaveLength(0);

    await vi.advanceTimersByTimeAsync(1);

    await vi.waitFor(() => expect(page.elements.video.src).toBe("http://server/api/media/item-video?token=fresh"));
    expect([probesOf(page, VIDEO).length, page.sessionStarts("item-video").length, retriesOf(page, VIDEO)]).toEqual([1, 1, 0]);
    const { video, heldFrame } = page.elements;
    expect(heldFrame.copied).toEqual(["http://server/api/media/item-video?token=t 1920x1080"]);
    expect(heldFrame.style.display).toBe("block");
    video.currentTime = 0;
    page.player.videoMetadataLoaded();
    expect(video.currentTime).toBe(120);
    page.player.videoPlaying();
    expect(heldFrame.style.display).toBe("none");
    expect([page.notices, page.notified, page.player.mediaFailed.value, page.store.loading.shown.value]).toEqual([[], [], false, false]);
    expect(page.said("Asked the server about a video's stream.")).toContainEqual({ attempt: 1, hasCurrent: true, check: "stall", state: "lost", answer: "missing", statusCode: 404 });
    expect(page.said("Media failed to play.")).toContainEqual({ attempt: 1, hasCurrent: true, mediaType: "video", cause: "streamLost" });
    expect(page.said("Recovering with a fresh session.")).toContainEqual({ attempt: 1, hasCurrent: true });
    expect(leakedEntries(page)).toEqual([]);
  });

  it.each([
    ["206", () => media(206), 0],
    ["503", () => json({ error: "Media can't be read" }, 503), 0],
    ["no answer in time", () => new Promise<Response>(() => {}), PLAYBACK_REQUEST_TIMEOUT_MS]
  ])("keeps a stalled video waiting when its stream answers %s, starting no session, and asks again twice as long after", async (_answer, probe, answeredAfter) => {
    const page = playingAt(120, probe);

    await vi.advanceTimersByTimeAsync(STALL_CHECK_MS + answeredAfter);
    await answersArrive();
    expect(probesOf(page, VIDEO)).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(2 * STALL_CHECK_MS - 1);
    expect(probesOf(page, VIDEO)).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    await answersArrive();

    expect(probesOf(page, VIDEO)).toHaveLength(2);
    expect(page.sessionStarts("item-video")).toHaveLength(0);
    expect(page.elements.video.src).toBe("http://server/api/media/item-video?token=t");
    expect([page.notices, page.player.mediaFailed.value, page.player.paused.value]).toEqual([[], false, false]);
  });

  it(`waits twice as long before each next ask while the stall lasts, up to ${STALL_CHECK_MAX_MS / 1000} s, and starts over at ${STALL_CHECK_MS / 1000} s once the video moves`, async () => {
    const page = playingAt(120);
    /** The seconds from the start of the stall at which the stream was asked about, until `seconds`. */
    async function asksUntil(seconds: number): Promise<number[]> {
      const asked: number[] = [];
      for (let second = 1; second <= seconds; second++) {
        await vi.advanceTimersByTimeAsync(1000);
        if (probesOf(page, VIDEO).length > asked.length) asked.push(second);
      }
      return asked;
    }

    expect(await asksUntil(250)).toEqual([10, 30, 70, 130, 190, 250]);

    moveTo(page, 121);
    const before = probesOf(page, VIDEO).length;
    await vi.advanceTimersByTimeAsync(STALL_CHECK_MS);
    await answersArrive();
    expect(probesOf(page, VIDEO).length - before).toBe(1);
  });

  it(`asks every ${STALL_CHECK_MS / 1000} s while the server can't be reached, so a restart's lost stream reconnects soon after the server is back`, async () => {
    let down = true;
    const page = playingAt(120, () => (down ? Promise.reject(new TypeError("Failed to fetch")) : gone()));

    for (let ask = 1; ask <= 4; ask++) {
      await vi.advanceTimersByTimeAsync(STALL_CHECK_MS);
      await answersArrive();
      expect(probesOf(page, VIDEO)).toHaveLength(ask);
    }
    down = false;
    await vi.advanceTimersByTimeAsync(STALL_CHECK_MS);

    await vi.waitFor(() => expect(page.elements.video.src).toBe("http://server/api/media/item-video?token=fresh"));
    expect(page.said("Asked the server about a video's stream.")).toContainEqual({ attempt: 1, hasCurrent: true, check: "stall", state: "unreachable", answer: "unreadable", unreachable: true });
  });

  it.each([
    ["once the video had moved", (page: ReturnType<typeof setup>) => moveTo(page, 121)],
    [
      "once the video had moved without a time update, as in a page the browser held back",
      (page: ReturnType<typeof setup>) => (page.elements.video.currentTime = 121)
    ],
    [
      "once the user had paused and played the video",
      (page: ReturnType<typeof setup>) => {
        pressPlayPause(page);
        pressPlayPause(page);
      }
    ]
  ])(`asks again ${STALL_CHECK_MS / 1000} s after an answer that came %s`, async (_meanwhile, meanwhile) => {
    const page = playingAt(120);
    const answer = holdReply(page, mediaPath(VIDEO));
    await vi.advanceTimersByTimeAsync(STALL_CHECK_MS);
    expect(probesOf(page, VIDEO)).toHaveLength(1);
    meanwhile(page);

    answer(media(206));
    await answersArrive();
    await vi.advanceTimersByTimeAsync(STALL_CHECK_MS);
    await answersArrive();

    expect(probesOf(page, VIDEO)).toHaveLength(2);
  });

  it(`starts the wait over at ${STALL_CHECK_MS / 1000} s as the user plays a stalled video again`, async () => {
    const page = playingAt(120);
    await vi.advanceTimersByTimeAsync(7 * STALL_CHECK_MS);
    await answersArrive();
    expect(probesOf(page, VIDEO)).toHaveLength(3);

    pressPlayPause(page);
    pressPlayPause(page);
    await vi.advanceTimersByTimeAsync(STALL_CHECK_MS);
    await answersArrive();

    expect(probesOf(page, VIDEO)).toHaveLength(4);
  });

  it("keeps the stall watch running through a `playing` without a move, as a stuck browser may fire again and again", async () => {
    const page = playingAt(120);
    for (let half = 1; half <= 2; half++) {
      await vi.advanceTimersByTimeAsync(STALL_CHECK_MS / 2);
      page.player.videoPlaying();
    }
    await answersArrive();

    expect(probesOf(page, VIDEO)).toHaveLength(1);
  });

  it(`asks about a fresh session's stream ${STALL_CHECK_MS / 1000} s after it loads, however long it took to load`, async () => {
    vi.useFakeTimers();
    const ENCODED: PlayingItem = { ...VIDEO, stream: { streamUrl: "/api/media/item-video/index.m3u8", delivery: "hls-fmp4", encodesVideo: true } };
    const FRESH = "/api/media/fresh1/index.m3u8";
    const page = setup({}, undefined, { canPlayType: playsHls });
    answerProbe(page, ENCODED, gone);
    page.sessions.set("item-video", () => transcodeAnswer(VIDEO, FRESH));
    page.playVideo(ENCODED, 600);
    Object.assign(page.elements.video, { readyState: 4, videoWidth: 1920, videoHeight: 1080 });
    moveTo(page, 120);
    await vi.advanceTimersByTimeAsync(STALL_CHECK_MS);
    const { video } = page.elements;
    await vi.waitFor(() => expect(video.src).toBe(`http://server${FRESH}`));

    // The fresh session's stream plays, and waits over a minute for its first segment, as on a slow share, while the
    // stall watch finds nothing to ask about.
    page.player.videoPlayStateChanged();
    await vi.advanceTimersByTimeAsync(7 * STALL_CHECK_MS + 1000);
    expect(page.requests(FRESH).filter((request) => request.method === "GET")).toHaveLength(0);
    page.player.videoMetadataLoaded();
    page.player.videoSeeked();
    expect(video.currentTime).toBe(120);
    await vi.advanceTimersByTimeAsync(STALL_CHECK_MS);
    await answersArrive();

    expect(page.requests(FRESH).filter((request) => request.method === "GET")).toHaveLength(1);
  });

  it("stops on the server's reason when a stalled video's stream is one the server refused, without a fresh session or a transcode", async () => {
    const reason = "The server is converting as many videos as its settings allow.";
    const page = playingAt(120, () => json({ error: reason, code: "playback_stream_failed" }, 503));

    await vi.advanceTimersByTimeAsync(STALL_CHECK_MS);

    await vi.waitFor(() => expect(page.notices).toEqual([requestFailure("Playback failed", new HttpStatusError(503, reason))]));
    expect([page.sessionStarts("item-video").length, retriesOf(page, VIDEO), page.notified]).toEqual([0, 0, []]);
    expect(page.said("Asked the server about a video's stream.")).toContainEqual({ attempt: 1, hasCurrent: true, check: "stall", state: "refused", answer: "streamFailed", statusCode: 503 });
    expect(page.said("Media failed to play.")).toContainEqual({ attempt: 1, hasCurrent: true, mediaType: "video", cause: "streamRefused", answer: "streamFailed", statusCode: 503 });
    // Nothing more is asked once it has stopped.
    const asked = probesOf(page, VIDEO).length;
    await vi.advanceTimersByTimeAsync(5 * STALL_CHECK_MAX_MS);
    expect(probesOf(page, VIDEO)).toHaveLength(asked);
  });

  it("keeps a seek into a converted video's part still converting waiting, asking about its playlist without a fresh session or a transcode", async () => {
    vi.useFakeTimers();
    const ENCODED: PlayingItem = { ...VIDEO, stream: { streamUrl: "/api/media/item-video/index.m3u8", delivery: "hls-fmp4", encodesVideo: true } };
    const page = setup({}, undefined, { canPlayType: playsHls });
    page.playVideo(ENCODED, 3600);
    moveTo(page, 30);

    page.player.seek("2400");
    moveTo(page, 2400);
    await vi.advanceTimersByTimeAsync(3 * STALL_CHECK_MS);
    await answersArrive();

    expect(probesOf(page, ENCODED)).toHaveLength(2);
    expect([page.sessionStarts("item-video").length, page.notices]).toEqual([0, []]);
    expect(page.elements.video.src).toBe("http://server/api/media/item-video/index.m3u8");
  });

  it("never asks about a video that keeps moving, nor one that's paused", async () => {
    const page = playingAt(120, gone);
    for (let second = 1; second <= 60; second++) {
      await vi.advanceTimersByTimeAsync(1000);
      moveTo(page, 120 + second);
    }
    expect(probesOf(page, VIDEO)).toHaveLength(0);

    pressPlayPause(page);
    await vi.advanceTimersByTimeAsync(60_000);

    expect(probesOf(page, VIDEO)).toHaveLength(0);
    expect(page.elements.video.src).toBe("http://server/api/media/item-video?token=t");
  });

  it(`asks about a video's stream at once as it plays after a pause of ${LONG_PAUSE_MS / 60_000} minutes, and plays one the server lost on from where it was`, async () => {
    const page = playingAt(120, gone);
    pressPlayPause(page);
    await vi.advanceTimersByTimeAsync(LONG_PAUSE_MS);
    expect(probesOf(page, VIDEO)).toHaveLength(0);

    pressPlayPause(page);

    await vi.waitFor(() => expect(page.elements.video.src).toBe("http://server/api/media/item-video?token=fresh"));
    expect([probesOf(page, VIDEO).length, page.sessionStarts("item-video").length, retriesOf(page, VIDEO)]).toEqual([1, 1, 0]);
    expect(page.elements.heldFrame.style.display).toBe("block");
    expect(page.elements.video.paused).toBe(false);
    page.player.videoMetadataLoaded();
    expect(page.elements.video.currentTime).toBe(120);
    expect(page.said("Asked the server about a video's stream.")).toContainEqual({ attempt: 1, hasCurrent: true, check: "play", state: "lost", answer: "missing", statusCode: 404 });
    expect(page.notices).toEqual([]);
  });

  /**
   * The fresh sessions' streams the server issues for VIDEO, by kind, the nth one's URL as `url(n)` gives it, and whether
   * it has loaded once its metadata has, as a direct file's has, or only once its resume seek ends with its picture there.
   */
  const RENEWALS = [
    { kind: "a direct file", url: (n: number) => `/api/media/item-video?token=fresh${n}`, answer: sessionAnswer, loadsAtMetadata: true },
    { kind: "a copied stream", url: (n: number) => `/api/media/fresh${n}/index.m3u8`, answer: remuxAnswer, loadsAtMetadata: false },
    {
      kind: "a stream that encodes the video",
      url: (n: number) => `/api/media/fresh${n}/index.m3u8`,
      answer: transcodeAnswer,
      loadsAtMetadata: false
    }
  ];

  /**
   * Plays VIDEO to 120 s where the browser plays HLS itself, as Safari does, pauses it, and has the browser report it
   * failed, as for a stream the server lost, then loads the fresh session's stream `renewal` gives it there, paused, as
   * far as it counts as loaded. The server no longer has that stream either.
   */
  async function renewedWhilePaused(renewal: (typeof RENEWALS)[number]) {
    const page = playingAt(120, gone, { canPlayType: playsHls });
    let fresh = 0;
    page.sessions.set("item-video", () => renewal.answer(VIDEO, renewal.url(++fresh)));
    page.replies.set(new URL(renewal.url(1), "http://server").pathname, gone);
    pressPlayPause(page);
    page.player.videoFailed();
    const { video } = page.elements;
    await vi.waitFor(() => expect(video.src).toBe(`http://server${renewal.url(1)}`));
    video.currentTime = 0;
    page.player.videoMetadataLoaded();
    if (!renewal.loadsAtMetadata) page.player.videoSeeked();
    expect([video.currentTime, video.paused]).toEqual([120, true]);
    return page;
  }

  it.each(RENEWALS)(
    `asks about $kind renewed while the video was paused as it plays ${LONG_PAUSE_MS / 60_000} minutes later, and reconnects it once lost again`,
    async (renewal) => {
      const page = await renewedWhilePaused(renewal);
      await vi.advanceTimersByTimeAsync(LONG_PAUSE_MS);

      pressPlayPause(page);

      await vi.waitFor(() => expect(page.elements.video.src).toBe(`http://server${renewal.url(2)}`));
      expect(page.said("Asked the server about a video's stream.")).toContainEqual({ attempt: 1, hasCurrent: true, check: "play", state: "lost", answer: "missing", statusCode: 404 });
      expect(page.notices).toEqual([]);
    }
  );

  it("reconnects a stream renewed while the video was paused once the browser reports it lost again, rather than calling the file missing", async () => {
    const renewal = RENEWALS[0]!;
    const page = await renewedWhilePaused(renewal);

    page.player.videoFailed();

    await vi.waitFor(() => expect(page.elements.video.src).toBe(`http://server${renewal.url(2)}`));
    expect([page.notices, page.notified]).toEqual([[], []]);
  });

  it("reconnects a stream lost while the user paused the video during the ask, leaving it paused", async () => {
    const page = playingAt(120);
    const answer = holdReply(page, mediaPath(VIDEO));
    await vi.advanceTimersByTimeAsync(STALL_CHECK_MS);
    expect(probesOf(page, VIDEO)).toHaveLength(1);
    pressPlayPause(page);
    const plays = page.elements.video.plays.length;

    answer(gone());

    await vi.waitFor(() => expect(page.elements.video.src).toBe("http://server/api/media/item-video?token=fresh"));
    expect([page.elements.video.paused, page.elements.video.plays.length, page.player.paused.value]).toEqual([true, plays, true]);
    expect(page.store.loading.shown.value).toBe(false);
  });

  it("asks nothing as a video plays after a shorter pause", async () => {
    const page = playingAt(120, gone);
    pressPlayPause(page);
    await vi.advanceTimersByTimeAsync(LONG_PAUSE_MS - 1000);

    pressPlayPause(page);
    await answersArrive();

    expect(probesOf(page, VIDEO)).toHaveLength(0);
  });

  it(`asks about the stream of a video Auto-Pause loaded paused as it plays ${LONG_PAUSE_MS / 60_000} minutes later, and plays one the server lost from a fresh session`, async () => {
    vi.useFakeTimers();
    const page = setup();
    answerProbe(page, SECOND_VIDEO, gone);
    page.play(VIDEO);
    const answer = holdReply(page, "/api/random");
    page.player.next();
    page.player.autoPause();
    answer(randomAnswer({ ...SECOND_VIDEO }));
    await vi.advanceTimersByTimeAsync(0);
    const { video } = page.elements;
    expect([video.src, video.paused]).toEqual(["http://server/api/media/item-other?token=t", true]);
    video.duration = 600;
    page.player.videoMetadataLoaded();
    page.sessions.set("item-other", () => sessionAnswer(SECOND_VIDEO, "/api/media/item-other?token=fresh"));
    await vi.advanceTimersByTimeAsync(LONG_PAUSE_MS);

    page.player.autoResume();
    page.player.videoPlayStateChanged();

    await vi.waitFor(() => expect(video.src).toBe("http://server/api/media/item-other?token=fresh"));
    expect(page.sessionStarts("item-other")).toHaveLength(2);
    expect(page.notices).toEqual([]);
  });

  it("leaves a lost stream to a library choice whose session start is on its way, and recovers it once that start is refused", async () => {
    const page = playingAt(120, gone);
    const answer = holdSession(page, "item-other");
    const choice = page.player.startChoice("item-other");
    await vi.advanceTimersByTimeAsync(STALL_CHECK_MS);
    await answersArrive();
    expect([probesOf(page, VIDEO).length, page.sessionStarts("item-video").length]).toEqual([1, 0]);

    answer(json({ error: "Source is disabled for this item", code: "play_source_disabled" }, 409));
    await choice;

    await vi.waitFor(() => expect(page.elements.video.src).toBe("http://server/api/media/item-video?token=fresh"));
    expect(page.notices).toEqual([]);
  });
});

describe("without a library", () => {
  it("Play and Next at the end of the queue show the notice and send nothing", async () => {
    const page = setup();
    page.store.libraryState.value = "missing";

    await page.player.pickRandom();
    page.player.next();
    page.player.playOrPause();
    await vi.waitFor(() => expect(page.notices).toHaveLength(3));
    expect(page.notices).toEqual([NO_LIBRARY_PLAY_NOTICE, NO_LIBRARY_PLAY_NOTICE, NO_LIBRARY_PLAY_NOTICE]);
    expect(page.requests("/api/random")).toHaveLength(0);
    expect(page.store.loading.shown.value).toBe(false);
  });

  it("Next, Previous, and a tapped entry show the notice, start no session, and move nothing", async () => {
    const page = setup();
    page.play(VIDEO);
    page.store.addToQueue([queuedItem(SECOND_VIDEO)], "end");
    page.store.libraryState.value = "missing";

    page.player.next();
    page.player.previous();
    page.store.stopPlaying(false);
    page.player.playEntry(page.store.queue.value[1]!.key);

    expect(page.notices).toEqual([NO_LIBRARY_PLAY_NOTICE, NO_LIBRARY_PLAY_NOTICE]);
    expect([page.store.current.value, page.store.queueIndex.value]).toEqual([null, 0]);
    page.player.previous();
    expect(page.notices).toHaveLength(3);
    expect(page.sessionStarts("item-other")).toHaveLength(0);
    expect(page.sessionStarts("item-video")).toHaveLength(0);
  });

  it("a list played shows the notice, starts no session, and leaves the queue as it is", () => {
    const page = setup();
    page.play(VIDEO);
    page.store.libraryState.value = "missing";

    expect(page.player.playList([queuedItem(SECOND_VIDEO)])).toBe(false);
    expect(page.notices).toEqual([NO_LIBRARY_PLAY_NOTICE]);
    expect(page.store.queue.value.map((entry) => entry.item.itemId)).toEqual(["item-video"]);
    expect(page.sessionStarts("item-other")).toHaveLength(0);
  });

  it("records no play", async () => {
    const page = setup();
    page.store.libraryState.value = "newer";
    page.play(VIDEO);
    page.player.videoPlaying();
    await watchToEndWindow(page);
    expect(page.requests("/api/record-playback")).toHaveLength(0);

    page.store.libraryState.value = "ready";
    page.play(VIDEO);
    page.player.videoPlaying();
    await watchToEndWindow(page);
    await vi.waitFor(() => expect(page.requests("/api/record-playback")).toHaveLength(1));
  });
});

describe("HLS playback", () => {
  /** A browser that plays HLS itself, as Safari does. */
  const PLAYS_HLS: CanPlayType = (type) => (type === "application/vnd.apple.mpegurl" ? "maybe" : "");
  /** The playlist a remux session of VIDEO streams, as the server names it and as the page asks for it. */
  const PLAYLIST = "/api/media/token-1/index.m3u8";
  const PLAYLIST_URL = `http://server${PLAYLIST}`;
  const LEFT = { positionSeconds: 1800, durationSeconds: 3600 };

  /**
   * A stand-in for hls.js: how often it loaded, which `load` may refuse, and each playlist it was asked to play, in which
   * video, from where, and whether it has stopped.
   */
  function fakeHls(load: () => Promise<void> = () => Promise.resolve()) {
    const plays: Array<{ video: SourcedVideo; url: string; startAt: number; stopped: boolean; failed: (failure: HlsFailure) => void }> = [];
    let loads = 0;
    const start: HlsStarter = (video, url, { startAt, failed }) => {
      const play = { video, url, startAt, stopped: false, failed };
      plays.push(play);
      // hls.js gives the video a MediaSource of its own as its source.
      video.src = "blob:hls";
      return {
        stop() {
          play.stopped = true;
        }
      };
    };
    return {
      plays,
      loads: () => loads,
      async load() {
        loads += 1;
        await load();
        return start;
      }
    };
  }

  /**
   * A page whose browser plays no HLS itself, where a random pick of VIDEO has started playing through hls.js the stream
   * its session `answer` gives, a remux unless the test says otherwise.
   */
  async function playingThroughHls(answer: () => Response = () => remuxAnswer(VIDEO, PLAYLIST)) {
    const hls = fakeHls();
    const page = setup({}, undefined, { loadHls: hls.load });
    page.sessions.set("item-video", answer);
    page.answerRandom(VIDEO);
    await page.player.pickRandom();
    await untilLoaded(page, 1);
    page.elements.video.duration = 65;
    page.player.videoMetadataLoaded();
    page.player.videoPlaying();
    return { hls, page };
  }

  it("loads hls.js once, before a converted video plays where the browser doesn't play HLS itself, and plays the playlist through it from where the video was left", async () => {
    const hls = fakeHls();
    const page = setup({}, undefined, { loadHls: hls.load });
    page.sessions.set("item-video", () => remuxAnswer({ ...VIDEO, resumePosition: LEFT }, PLAYLIST));
    const outcome = await page.player.startChoice("item-video");
    expect(hls.loads()).toBe(1);
    if (outcome.kind !== "answered" || !outcome.value.ok) throw new Error("The choice's session didn't start.");
    page.store.playItem(startedItem(outcome.value.started), "end");
    page.player.playCurrent({ origin: "library" });

    expect(hls.plays.map(({ video, url, startAt, stopped }) => ({ video, url, startAt, stopped }))).toEqual([
      { video: page.elements.video, url: PLAYLIST_URL, startAt: 1800, stopped: false }
    ]);
    // It plays once hls.js has the video, so the source hls.js gives it doesn't cut its play short.
    expect(page.elements.video.plays).toEqual(["display=block muted=false src=blob:hls"]);
    // hls.js loads the segment it starts at first, so the video seeks there as its metadata loads, never silent or unseen.
    page.elements.video.duration = 3600;
    page.player.videoMetadataLoaded();
    expect([page.elements.video.currentTime, page.elements.video.style.visibility]).toEqual([1800, ""]);

    // The next converted video plays through the hls.js already loaded, and the one before stops.
    page.sessions.set("item-other", () => remuxAnswer(SECOND_VIDEO, "/api/media/token-2/index.m3u8"));
    page.answerRandom(SECOND_VIDEO);
    await page.player.pickRandom();
    await untilLoaded(page, 2);
    expect([hls.loads(), hls.plays.map(({ url, stopped }) => ({ url, stopped }))]).toEqual([
      1,
      [
        { url: PLAYLIST_URL, stopped: true },
        { url: "http://server/api/media/token-2/index.m3u8", stopped: false }
      ]
    ]);
  });

  it("plays a converted video as its own source where the browser plays HLS itself, and loads no hls.js", async () => {
    const hls = fakeHls();
    const page = setup({}, undefined, { canPlayType: PLAYS_HLS, loadHls: hls.load });
    page.sessions.set("item-video", () => remuxAnswer(VIDEO, PLAYLIST));
    page.answerRandom(VIDEO);
    await page.player.pickRandom();
    await untilLoaded(page, 1);

    expect([page.elements.video.src, page.elements.video.plays, hls.loads()]).toEqual([
      PLAYLIST_URL,
      [`display=block muted=false src=${PLAYLIST_URL}`],
      0
    ]);
  });

  it("fails a video hls.js gives up on as its element's error does, with hls.js's reason in the log", async () => {
    const { hls, page } = await playingThroughHls();
    page.elements.video.currentTime = 30;

    hls.plays[0]!.failed({ details: "fragLoadError", statusCode: 404 });

    await entriesSent();
    expect(page.said("Media failed to play.")).toEqual([
      { attempt: 1, hasCurrent: true, mediaType: "video", cause: "hls", hlsDetails: "fragLoadError", hlsStatusCode: 404 }
    ]);
    // Failure recovery plays the video on from a fresh session, through hls.js, from where it was.
    await vi.waitFor(() => expect(hls.plays.map(({ startAt, stopped }) => ({ startAt, stopped }))).toEqual([
      { startAt: 0, stopped: true },
      { startAt: 30, stopped: false }
    ]));
    expect(page.sessionStarts("item-video")).toHaveLength(2);
  });

  it(`asks about the playlist of a video playing through hls.js that stalls for ${STALL_CHECK_MS / 1000} s, and plays one the server lost on through hls.js from a fresh session where it was`, async () => {
    vi.useFakeTimers();
    const { hls, page } = await playingThroughHls();
    const fresh = "/api/media/token-2/index.m3u8";
    page.sessions.set("item-video", () => remuxAnswer(VIDEO, fresh));
    page.replies.set(PLAYLIST, () => json({ error: "Media not found" }, 404));
    page.elements.video.currentTime = 30;
    page.player.videoTimeUpdated();

    await vi.advanceTimersByTimeAsync(STALL_CHECK_MS);

    await vi.waitFor(() =>
      expect(hls.plays.map(({ url, startAt, stopped }) => ({ url, startAt, stopped }))).toEqual([
        { url: PLAYLIST_URL, startAt: 0, stopped: true },
        { url: `http://server${fresh}`, startAt: 30, stopped: false }
      ])
    );
    expect(page.requests(PLAYLIST).filter((request) => request.method === "GET")).toHaveLength(1);
    expect(page.said("Asked the server about a video's stream.")).toContainEqual({ attempt: 1, hasCurrent: true, check: "stall", state: "lost", answer: "missing", statusCode: 404 });
    expect(page.notices).toEqual([]);
  });

  it("stops a video that had played on the server's reason once its stream is refused, as when every encode slot stayed busy past a seek, without a fresh session", async () => {
    const reason = "The server is converting as many videos as its settings allow, and none finished in time for this one.";
    const { hls, page } = await playingThroughHls(() => transcodeAnswer(VIDEO, PLAYLIST));
    page.elements.video.currentTime = 30;
    answerProbe(page, page.store.current.value!, () => json({ error: reason, code: "playback_stream_failed" }, 503));

    hls.plays[0]!.failed({ details: "fragLoadError", statusCode: 503 });

    await vi.waitFor(() => expect(page.notices).toEqual([requestFailure("Playback failed", new HttpStatusError(503, reason))]));
    expect([page.sessionStarts("item-video").length, hls.plays.length]).toEqual([1, 1]);
  });

  it("moves a converted video to a new element from where it was, as turning Enhanced audio off asks, and stops hls.js on the one before", async () => {
    const { hls, page } = await playingThroughHls();
    const previous = page.elements.video;
    previous.currentTime = 20;

    page.player.renewVideo();
    const fresh = fakeVideo();
    page.player.takeOverVideo(fresh);

    expect(hls.plays.map(({ video, url, startAt, stopped }) => ({ video, url, startAt, stopped }))).toEqual([
      { video: previous, url: PLAYLIST_URL, startAt: 0, stopped: true },
      { video: fresh, url: PLAYLIST_URL, startAt: 20, stopped: false }
    ]);
    expect(fresh.plays).toEqual(["display=block muted=false src=blob:hls"]);
  });

  it("stops hls.js as Stop empties the player, and as the player lets go of its elements", async () => {
    const stopping = await playingThroughHls();
    stopping.page.player.stop();

    const leaving = await playingThroughHls();
    leaving.page.player.detach();

    expect([stopping.hls.plays.map(({ stopped }) => stopped), leaving.hls.plays.map(({ stopped }) => stopped)]).toEqual([[true], [true]]);
  });

  it("fails a converted video whose hls.js doesn't load as a video that couldn't load", async () => {
    const hls = fakeHls(() => Promise.reject(new TypeError("Failed to fetch dynamically imported module")));
    const page = setup({}, undefined, { loadHls: hls.load });
    page.sessions.set("item-video", () => remuxAnswer(VIDEO, PLAYLIST));
    page.answerRandom(VIDEO);
    await page.player.pickRandom();

    await vi.waitFor(() => expect(page.notices).toEqual([mediaFailureMessage("video", "unreadable", "clip.mp4")]));
    expect(page.said("The HLS player didn't load.")).toEqual([{ attempt: 1, hasCurrent: true, ex: { type: "TypeError" } }]);
    expect(hls.plays).toEqual([]);
  });

  it("has the browser repeat a converted video with Repeat one on, as it does a file", async () => {
    const { page } = await playingThroughHls();

    page.store.setRepeat("one");
    expect(page.elements.video.loop).toBe(true);
    page.store.setRepeat("off");
    expect(page.elements.video.loop).toBe(false);
  });
});

describe("retrying a video the browser can't play", () => {
  const LEFT = { positionSeconds: 1800, durationSeconds: 3600 };
  /** The retry's transcode session's stream. */
  const RETRY_URL = "/api/media/item-video?token=retry";

  /** The session starts for VIDEO that said playback failed, as their bodies went out. */
  function retryBodies(page: ReturnType<typeof setup>) {
    return page.sessionStarts("item-video").filter((request) => request.body.playbackFailed === true).map((request) => request.body);
  }

  /** The plays recorded so far, by item. */
  async function recorded(page: ReturnType<typeof setup>): Promise<string[]> {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    return page.requests("/api/record-playback").map((request) => request.body.itemId);
  }

  it.each(["a library play where the video was left", "a random pick where the video was left", "a reload's reopen"] as const)(
    "retries %s that fails before its metadata loads through a session that says playback failed, from where it was headed",
    async (origin) => {
      const page = setup();
      answerProbe(page, VIDEO, () => media(206));
      if (origin === "a reload's reopen") {
        page.sessions.set("item-video", () =>
          retryBodies(page).length > 0 ? sessionAnswer(VIDEO, RETRY_URL) : sessionAnswer(VIDEO)
        );
        await page.player.reopen({ itemId: "item-video", position: 1800, playing: true, autoPaused: false, counted: true }, () => false);
      } else if (origin === "a random pick where the video was left") {
        page.sessions.set("item-video", () =>
          retryBodies(page).length > 0 ? sessionAnswer(VIDEO, RETRY_URL) : sessionAnswer({ ...VIDEO, resumePosition: LEFT })
        );
        page.answerRandom(VIDEO);
        await page.player.pickRandom();
        await untilLoaded(page, 1);
      } else {
        page.sessions.set("item-video", () => sessionAnswer(VIDEO, RETRY_URL));
        page.play({ ...VIDEO, resumePosition: LEFT }, "library");
      }

      page.player.videoFailed();

      await vi.waitFor(() => expect(page.elements.video.src).toBe(`http://server${RETRY_URL}`));
      expect(retryBodies(page)).toEqual([
        { itemId: "item-video", hints: { containers: [], videoCodecs: [], audioCodecs: [], playsLacedAudio: true }, playbackFailed: true, clientId: "client-1", sessionId: "session-1" }
      ]);
      expect(page.said("Playing on from a fresh session.")).toContainEqual({ attempt: 1, hasCurrent: true, step: "retry" });
      page.elements.video.duration = 3600;
      page.player.videoMetadataLoaded();
      expect(page.elements.video.currentTime).toBe(1800);
      expect([page.notices, page.notified]).toEqual([[], []]);
    }
  );

  it("retries a direct play whose metadata hasn't loaded within its limit, as one whose element fails", async () => {
    vi.useFakeTimers();
    const page = setup();
    answerProbe(page, VIDEO, () => media(206));
    page.sessions.set("item-video", () => sessionAnswer(VIDEO, RETRY_URL));
    page.play({ ...VIDEO, resumePosition: LEFT }, "library");

    await vi.advanceTimersByTimeAsync(VIDEO_START_LIMIT_MS - 1);
    expect(retryBodies(page)).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);

    await vi.waitFor(() => expect(page.elements.video.src).toBe(`http://server${RETRY_URL}`));
    expect(retryBodies(page)).toHaveLength(1);
    expect(page.said("Media failed to play.")).toContainEqual(expect.objectContaining({ cause: "loadTimeout", timeoutMs: VIDEO_START_LIMIT_MS }));
    page.elements.video.duration = 3600;
    page.player.videoMetadataLoaded();
    expect(page.elements.video.currentTime).toBe(1800);
  });

  it("leaves a direct play whose metadata loads within its limit, and a stream that encodes the video, which may wait for an encode", async () => {
    vi.useFakeTimers();
    const page = setup({}, undefined, { canPlayType: playsHls });
    answerProbe(page, VIDEO, () => media(206));
    page.play(VIDEO);
    await vi.advanceTimersByTimeAsync(VIDEO_START_LIMIT_MS - 1);
    page.elements.video.duration = 65;
    page.player.videoMetadataLoaded();
    await vi.advanceTimersByTimeAsync(VIDEO_START_LIMIT_MS);

    page.sessions.set("item-other", () => transcodeAnswer(SECOND_VIDEO, "/api/media/item-other/index.m3u8"));
    page.answerRandom(SECOND_VIDEO);
    await page.player.pickRandom();
    await untilLoaded(page, 2);
    await vi.advanceTimersByTimeAsync(2 * VIDEO_START_LIMIT_MS);

    expect(page.said("Media failed to play.")).toEqual([]);
    expect(page.sessionStarts("item-video")).toHaveLength(0);
    expect(retriesOf(page, SECOND_VIDEO)).toBe(0);
  });

  it("retries a stream that copies the video, which hasn't played where it was left within its limit, as one whose element fails", async () => {
    vi.useFakeTimers();
    const page = setup({}, undefined, { canPlayType: playsHls });
    answerProbe(page, COPIED, () => media(206));
    page.sessions.set("item-video", () => sessionAnswer(VIDEO, RETRY_URL));
    page.play({ ...COPIED, resumePosition: LEFT }, "library");
    page.elements.video.duration = 3600;
    page.player.videoMetadataLoaded();
    // It plays from its start, which hasn't started it, and jumps to where it was left, whose seek never ends.
    page.player.videoLoadingEvent({ type: "canplay" });
    page.player.videoPlaying();
    expect(page.elements.video.currentTime).toBe(1800);
    page.elements.video.seeking = true;
    page.player.videoLoadingEvent({ type: "canplay" });

    await vi.advanceTimersByTimeAsync(VIDEO_START_LIMIT_MS - 1);
    expect(retryBodies(page)).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);

    await vi.waitFor(() => expect(page.elements.video.src).toBe(`http://server${RETRY_URL}`));
    expect(retryBodies(page)).toHaveLength(1);
    expect(page.said("Media failed to play.")).toContainEqual(expect.objectContaining({ cause: "startTimeout", timeoutMs: VIDEO_START_LIMIT_MS }));
    page.player.videoMetadataLoaded();
    expect(page.elements.video.currentTime).toBe(1800);
  });

  it("leaves a stream that copies the video once it can play where it was left, whether it plays, is paused, or Auto-Pause holds it", async () => {
    vi.useFakeTimers();
    const page = setup({}, undefined, { canPlayType: playsHls });
    answerProbe(page, COPIED, () => media(206));
    page.play({ ...COPIED, resumePosition: LEFT }, "library");
    page.elements.video.duration = 3600;
    page.player.videoMetadataLoaded();
    page.player.videoPlaying();
    await vi.advanceTimersByTimeAsync(VIDEO_START_LIMIT_MS - 1);
    // Its jump's seek ends with the data to play on, which may bring no `playing`, so it plays from there.
    page.elements.video.readyState = 3;
    page.player.videoSeeked();
    expect(page.store.loading.shown.value).toBe(false);
    await entriesSent();
    expect(page.said("Playing.")).toContainEqual({ attempt: 1, hasCurrent: true, mediaType: "video" });
    await vi.advanceTimersByTimeAsync(2 * VIDEO_START_LIMIT_MS);

    // Paused before its metadata, it seeks there at once, and its seek ends with the data to play on.
    page.play({ ...COPIED, resumePosition: LEFT }, "library");
    page.player.playOrPause();
    page.elements.video.readyState = 1;
    page.player.videoMetadataLoaded();
    expect(page.elements.video.currentTime).toBe(1800);
    page.elements.video.seeking = true;
    page.player.videoLoadingEvent({ type: "canplay" });
    await vi.advanceTimersByTimeAsync(VIDEO_START_LIMIT_MS - 1);
    Object.assign(page.elements.video, { seeking: false, readyState: 3 });
    page.player.videoSeeked();
    await vi.advanceTimersByTimeAsync(2 * VIDEO_START_LIMIT_MS);

    page.play({ ...COPIED, itemId: "item-other", stream: { ...COPIED.stream!, streamUrl: "/api/media/item-other/index.m3u8" } });
    page.elements.video.readyState = 1;
    page.player.autoPause();
    page.player.videoLoadingEvent({ type: "canplay" });
    await vi.advanceTimersByTimeAsync(2 * VIDEO_START_LIMIT_MS);

    expect(page.said("Media failed to play.")).toEqual([]);
    expect(page.sessionStarts("item-video")).toHaveLength(0);
    expect(page.sessionStarts("item-other")).toHaveLength(0);
  });

  it("retries a video that had played, once it fails again where its fresh session played on, from where it failed", async () => {
    const page = setup();
    answerProbe(page, VIDEO, () => media(206));
    page.sessions.set("item-video", () =>
      sessionAnswer(VIDEO, retryBodies(page).length > 0 ? RETRY_URL : "/api/media/item-video?token=fresh")
    );
    page.playVideo(VIDEO, 65);
    page.elements.video.currentTime = 30;
    page.player.videoFailed();
    await vi.waitFor(() => expect(page.elements.video.src).toContain("token=fresh"));
    page.player.videoMetadataLoaded();
    page.player.videoPlaying();

    page.elements.video.currentTime = 31;
    page.player.videoFailed();

    await vi.waitFor(() => expect(page.elements.video.src).toBe(`http://server${RETRY_URL}`));
    expect(retryBodies(page)).toHaveLength(1);
    page.player.videoMetadataLoaded();
    expect(page.elements.video.currentTime).toBe(31);
  });

  it("records the one play of a video that fails before it starts once its retry reaches its end window, and none more for a retry after that", async () => {
    const page = setup();
    answerProbe(page, VIDEO, () => media(206));
    page.answerRandom(VIDEO);
    await page.player.pickRandom();
    await untilLoaded(page, 1);
    page.player.videoFailed();
    await vi.waitFor(() => expect(retryBodies(page)).toHaveLength(1));
    expect(await recorded(page)).toEqual([]);

    await vi.waitFor(() => expect(page.player.mediaFailed.value).toBe(false));
    page.elements.video.duration = 65;
    page.player.videoMetadataLoaded();
    page.player.videoPlaying();
    expect(await recorded(page)).toEqual([]);
    await watchToEndWindow(page);
    expect(await recorded(page)).toEqual(["item-video"]);

    // A server restart drops its transcode's session later on, and the fresh session that recovers it asks for one again.
    page.elements.video.currentTime = 60;
    page.player.videoFailed();
    await vi.waitFor(() => expect(retryBodies(page)).toHaveLength(2));
    await vi.waitFor(() => expect(page.player.mediaFailed.value).toBe(false));
    page.player.videoPlaying();
    await watchToEndWindow(page);
    expect(await recorded(page)).toEqual(["item-video"]);
  });

  it("empties the player without a notice when a reload's reopened video has a stream the server can't make", async () => {
    const page = setup();
    answerProbe(page, VIDEO, () => json({ error: "The server can't convert this video.", code: "playback_stream_failed" }, 503));
    page.sessions.set("item-video", () => sessionAnswer(VIDEO));
    await page.player.reopen({ itemId: "item-video", position: 300, playing: true, autoPaused: false, counted: true }, () => false);

    page.player.videoFailed();

    await vi.waitFor(() => expect(page.said("The reopened item failed.")).toEqual([{ attempt: 1, hasCurrent: true, reason: "streamFailed" }]));
    expect([page.store.current.value, page.notices, page.notified, retryBodies(page)]).toEqual([null, [], [], []]);
  });

  it("stops on the server's reason for a stream it can't make, without a retry, even during autoplay", async () => {
    const reason = "The server's FFmpeg has no H.264 encoder (libx264), so it can't convert this video.";
    const page = setup();
    page.player.toggleAutoplay();
    page.answerRandom(VIDEO, SECOND_VIDEO);
    answerProbe(page, VIDEO, () => json({ error: reason, code: "playback_stream_failed" }, 503));
    await page.player.pickRandom();
    await untilLoaded(page, 1);

    page.player.videoFailed();

    await vi.waitFor(() => expect(page.notices).toEqual([requestFailure("Playback failed", new HttpStatusError(503, reason))]));
    expect([retryBodies(page), page.notified, page.requests("/api/random").length]).toEqual([[], [], 1]);
    expect(page.said("Media failed to play.")).toEqual([
      { attempt: 1, hasCurrent: true, mediaType: "video", cause: "element", statusCode: 503, answer: "streamFailed" }
    ]);
  });
});

describe("resuming a copied stream the browser plays itself", () => {
  const LEFT = { positionSeconds: 1800, durationSeconds: 3600 };

  it("plays it from its start, silent and unseen under Loading…, jumps to where it was left once it plays, and shows and sounds once there", async () => {
    vi.useFakeTimers();
    const page = setup({}, undefined, { canPlayType: playsHls });
    page.play({ ...COPIED, resumePosition: LEFT }, "library");
    await vi.advanceTimersByTimeAsync(LOADING_GRACE_MS);
    const { video } = page.elements;
    expect([video.src, video.muted, video.style.visibility]).toEqual([`http://server${COPIED.stream!.streamUrl}`, true, "hidden"]);
    video.duration = 3600;
    page.player.videoMetadataLoaded();
    expect(video.currentTime).toBe(0);
    const time = page.player.timeText.value;

    // The play from its start readies the stream and counts for nothing, and a seek meanwhile moves where it jumps to.
    video.currentTime = 1.5;
    page.player.videoTimeUpdated();
    page.frames.run();
    expect(page.player.timeText.value).toBe(time);
    page.player.seek("2400");
    expect(video.currentTime).toBe(1.5);
    page.player.videoPlaying();
    expect(video.currentTime).toBe(2400);
    expect([video.muted, video.style.visibility, page.store.loading.shown.value]).toEqual([true, "hidden", true]);
    expect(page.said("Jumping to where the video was left.")).toContainEqual({ attempt: 1, hasCurrent: true, position: 2400 });
    await entriesSent();
    expect(page.said("Playing.")).toEqual([]);

    // Its seek ends before the data comes, and it plays once the data does.
    page.player.videoSeeked();
    expect([video.muted, video.style.visibility, page.store.loading.shown.value]).toEqual([false, "", true]);
    page.player.videoPlaying();
    expect([video.currentTime, page.store.loading.shown.value]).toEqual([2400, false]);
    await answersArrive();
    expect(page.requests("/api/record-playback")).toHaveLength(0);
    await watchToEndWindow(page);
    expect(page.requests("/api/record-playback")).toHaveLength(1);
  });

  it("shows the place it jumps to on the time and the bar while it waits, which a skip moves on from, and loop markers follow", () => {
    const page = setup({}, undefined, { canPlayType: playsHls });
    page.play({ ...COPIED, resumePosition: LEFT }, "library");
    const { video } = page.elements;
    video.duration = 3600;
    page.player.videoMetadataLoaded();
    expect([page.elements.seekSlider.value, page.player.timeText.value]).toEqual(["1800", "0:30:00 / 1:00:00"]);

    page.player.seekBy(10);
    page.player.setLoopMarkHere("start");

    expect([video.currentTime, page.elements.seekSlider.value, page.player.timeText.value]).toEqual([0, "1810", "0:30:10 / 1:00:00"]);
    expect(page.player.loopMarks.value).toEqual({ start: 1810 / 3600, end: 1 });

    // A start marker before it leaves it there, and one past it moves where it jumps to, not the play that readies the
    // stream.
    page.player.setLoopMark("start", 1000);
    expect([video.currentTime, page.elements.seekSlider.value]).toEqual([0, "1810"]);
    page.player.setLoopMark("start", 2000);
    expect([video.currentTime, page.elements.seekSlider.value]).toEqual([0, "2000"]);
    page.player.videoPlaying();
    expect(video.currentTime).toBe(2000);
  });

  it.each(["the user", "Auto-Pause"] as const)(
    "jumps to its place at once once %s pauses it before it plays, and leaves the stream once that seek ends",
    async (pauser) => {
      vi.useFakeTimers();
      const page = setup({}, undefined, { canPlayType: playsHls });
      answerProbe(page, COPIED, () => media(206));
      page.play({ ...COPIED, resumePosition: LEFT }, "library");
      const { video } = page.elements;
      Object.assign(video, { duration: 3600, readyState: 1 });
      page.player.videoMetadataLoaded();
      expect(video.currentTime).toBe(0);

      if (pauser === "the user") page.player.playOrPause();
      else page.player.autoPause();
      page.player.videoPlayStateChanged();

      expect(video.currentTime).toBe(1800);
      video.readyState = 3;
      page.player.videoSeeked();
      expect([video.paused, video.muted, video.style.visibility]).toEqual([true, false, ""]);
      await vi.advanceTimersByTimeAsync(2 * VIDEO_START_LIMIT_MS);
      expect(page.said("Media failed to play.")).toEqual([]);
      expect(page.sessionStarts("item-video")).toHaveLength(0);
    }
  );

  it.each(["a library play held paused", "a reload's reopen of a paused video"] as const)(
    "leaves %s once its seek ends with the picture at its place, which iOS's Safari may buffer no further for",
    async (origin) => {
      vi.useFakeTimers();
      const page = setup({}, undefined, { canPlayType: playsHls });
      answerProbe(page, COPIED, () => media(206));
      if (origin === "a library play held paused") {
        page.play({ ...COPIED, resumePosition: LEFT }, "library");
        page.player.playOrPause();
      } else {
        page.sessions.set("item-video", () => remuxAnswer(VIDEO, COPIED.stream!.streamUrl));
        await page.player.reopen({ itemId: "item-video", position: 1800, playing: false, autoPaused: false, counted: true }, () => false);
      }
      const { video } = page.elements;
      expect([video.src, video.paused]).toEqual([`http://server${COPIED.stream!.streamUrl}`, true]);
      Object.assign(video, { duration: 3600, readyState: 1 });
      page.player.videoMetadataLoaded();
      expect(video.currentTime).toBe(1800);

      video.readyState = 2;
      page.player.videoSeeked();
      await vi.advanceTimersByTimeAsync(2 * VIDEO_START_LIMIT_MS);

      expect(page.said("Media failed to play.")).toEqual([]);
      expect(page.sessionStarts("item-video").filter((request) => request.body.playbackFailed === true)).toEqual([]);
    }
  );

  it("moves a video yet to jump to its place onto a new element, as turning Enhanced audio off asks, which jumps there in turn", () => {
    const page = setup({}, undefined, { canPlayType: playsHls });
    for (const renews of [true, false]) {
      page.play({ ...COPIED, resumePosition: LEFT }, "library");
      const previous = page.elements.video;
      previous.duration = 3600;
      page.player.videoMetadataLoaded();
      previous.currentTime = 1.5;

      if (renews) page.player.renewVideo();
      const fresh = fakeVideo();
      page.player.takeOverVideo(fresh);

      expect([fresh.currentTime, fresh.style.visibility, fresh.paused]).toEqual([0, "hidden", false]);
      fresh.duration = 3600;
      page.player.videoMetadataLoaded();
      page.player.videoPlaying();
      expect(fresh.currentTime).toBe(1800);
    }
  });

  it("keeps a fresh session's held picture over it until its jump's seek ends, and never holds the stream's start", async () => {
    const page = setup({}, undefined, { canPlayType: playsHls });
    const FRESH = "/api/media/item-video/fresh.m3u8";
    page.sessions.set("item-video", () => remuxAnswer(VIDEO, FRESH));
    page.playVideo(COPIED, 3600);
    Object.assign(page.elements.video, { currentTime: 1800, readyState: 4, videoWidth: 1920, videoHeight: 1080 });
    page.player.videoFailed();
    await vi.waitFor(() => expect(page.elements.video.src).toBe(`http://server${FRESH}`));
    const { video, heldFrame } = page.elements;
    expect([heldFrame.style.display, video.muted, video.style.visibility]).toEqual(["block", true, "hidden"]);

    page.player.videoMetadataLoaded();
    page.player.videoPlaying();
    expect([video.currentTime, heldFrame.style.display]).toEqual([1800, "block"]);
    page.player.videoSeeked();
    expect([heldFrame.style.display, video.muted, video.style.visibility]).toEqual(["none", false, ""]);

    // It fails later on, and its next fresh stream fails too while it plays from its start: the retry after it holds the
    // picture from before, and none of the start's.
    video.currentTime = 2000;
    page.player.videoFailed();
    await vi.waitFor(() => expect(heldFrame.copied).toHaveLength(2));
    expect(video.style.visibility).toBe("hidden");
    answerProbe(page, page.store.current.value!, () => media(206));
    page.sessions.set("item-video", () => sessionAnswer(VIDEO, "/api/media/item-video?token=retry"));
    video.currentTime = 0.5;
    page.player.videoFailed();
    await vi.waitFor(() => expect(page.elements.video.src).toBe("http://server/api/media/item-video?token=retry"));
    expect(heldFrame.copied).toHaveLength(2);
    expect([video.muted, video.style.visibility]).toEqual([false, ""]);
    page.player.videoMetadataLoaded();
    expect(video.currentTime).toBe(2000);
  });

  it("leaves a direct play and a stream that encodes the video to seek where it was left once its metadata loads, never silent or unseen", () => {
    const page = setup({}, undefined, { canPlayType: playsHls });
    const encoded: PlayingItem = { ...COPIED, stream: { ...COPIED.stream!, encodesVideo: true } };
    for (const item of [VIDEO, encoded]) {
      page.play({ ...item, resumePosition: LEFT }, "library");
      const { video } = page.elements;
      expect([video.muted, video.style.visibility]).toEqual([false, ""]);
      video.duration = 3600;
      page.player.videoMetadataLoaded();
      expect(video.currentTime).toBe(1800);
      video.currentTime = 0;
    }
  });
});

describe("picks waiting at the queue's end", () => {
  /** The queue's item ids, the picks marked with a star. */
  const shape = (page: ReturnType<typeof setup>) => {
    const entries = page.store.queue.value;
    const start = entries.length - page.store.queuePicks.value;
    return entries.map((entry, at) => (at >= start ? `${entry.item.itemId}*` : entry.item.itemId));
  };

  it("are stepped into by Next and autoplay at the last ordinary entry, with no random pick, each becoming ordinary as it plays", async () => {
    const page = setup();
    page.player.toggleAutoplay();
    page.playVideo(VIDEO, 30);
    page.store.addPicks([queuedItem(SECOND_VIDEO), queuedItem(PHOTO)]);

    page.player.next();
    await vi.waitFor(() => expect(page.elements.video.src).toContain("item-other"));
    expect(shape(page)).toEqual(["item-video", "item-other", "item-photo*"]);
    page.elements.video.duration = 30;
    page.player.videoMetadataLoaded();
    page.player.videoPlaying();
    page.player.videoEnded();
    await vi.waitFor(() => expect(page.elements.photo.src).toContain("item-photo"));

    expect(shape(page)).toEqual(["item-video", "item-other", "item-photo"]);
    expect(page.requests("/api/random")).toHaveLength(0);
  });

  it("skips on from a pick whose file fails to the next pick, with no random pick", async () => {
    const page = setup();
    page.player.toggleAutoplay();
    answerMissing(page, MKV);
    page.playVideo(VIDEO, 30);
    page.store.addPicks([queuedItem(MKV), queuedItem(SECOND_VIDEO)]);
    page.player.videoEnded();
    await vi.waitFor(() => expect(page.elements.video.src).toContain("item-mkv"));
    page.player.videoFailed();

    await vi.waitFor(() => expect(page.elements.video.src).toContain("item-other"));
    expect(page.notified).toEqual([{ kind: "skips", text: "Skipped a missing file.", detail: "Holiday.MKV", key: "skip" }]);
    expect(shape(page)).toEqual(["item-video", "item-mkv", "item-other"]);
    expect(page.requests("/api/random")).toHaveLength(0);
  });

  it("stay as Remove from queue takes the playing entry out, and Play then plays the entry that followed it, a pick becoming ordinary", async () => {
    const page = setup();
    page.playVideo(VIDEO, 30);
    page.store.addPicks([queuedItem(SECOND_VIDEO), queuedItem(PHOTO)]);

    page.player.removeFromQueue([page.store.queue.value[0]!.key]);
    expect([shape(page), page.store.current.value]).toEqual([["item-other*", "item-photo*"], null]);
    page.player.playOrPause();
    await vi.waitFor(() => expect(page.elements.video.src).toContain("item-other"));

    expect(shape(page)).toEqual(["item-other", "item-photo*"]);
    expect(page.requests("/api/random")).toHaveLength(0);
  });
});
