import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { fireEvent, waitFor } from "@testing-library/preact";
import type { Window as HappyDomWindow } from "happy-dom";
import { h, render } from "preact";
import { vi, type Mock } from "vitest";
import type { PanelLayout, PanelTab } from "../../panel/panelLayout";
import { renderApp } from "../../shell";
import type { ProfileState } from "../../profiles/profileModel";
import { createAppServices, type AppServices } from "../../state/appServices";
import type { KeptFilter, PlaybackItem } from "../../state/appStore";
import { STARTING_QUEUE_LIMIT } from "../../state/playQueue";
import type { components } from "../../types/openapi.generated";
import { mergeValues, sameValues, type KeptValues, type ProfileValuesKind } from "../../state/profileValues";
import type { RuntimeConfig } from "../../types/runtimeConfig";
import { App } from "../../ui/App";
import { createFakePresets, type FakePreset, type FakePresets } from "../fakePresetServer";
import { json, refused } from "../fakeResponses";
import { enterProfile, MAIN_PROFILE, profileList, profileState } from "../profileFixtures";
import { stubMatchingMediaQuery, stubProperty, stubResizeObserver, type FakeResizeObservers, type Restores } from "../stubs";
import { testItemResponse } from "../contractFixtures";
import { sessionAnswer } from "../sessionAnswer";
import { VERSION_ANSWER } from "../versionAnswer";
import { said, type LoggedEntry } from "../capturedLog";
export { KIDS_PROFILE, MAIN_PROFILE, profileList, TRAVEL_PROFILE } from "../profileFixtures";
export { picksAheadAnswer, randomAnswer } from "../randomAnswer";
export { sessionAnswer } from "../sessionAnswer";
export { VERSION_ANSWER } from "../versionAnswer";

/**
 * Mounts the whole WebUI page in happy-dom against a fake server and a fake event stream, so screen tests
 * drive it the way a user does and check what the page shows and sends.
 */

export const API_BASE_URL = "http://localhost:51301";
export const SSE_URL = `${API_BASE_URL}/api/events`;

export const DESKTOP_USER_AGENT = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36";
export const IPHONE_USER_AGENT =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";

export interface FetchCall {
  method: string;
  path: string;
  url: string;
  body: any;
  /** The request's headers, such as a range request's `Range`. */
  headers: Headers;
}

export type Reply = (call: FetchCall) => Response | Promise<Response>;

export { json, refused };

export function status(code: number): Response {
  return new Response(code === 204 ? null : "{}", { status: code });
}

/** The library stats the fake server answers with until a test sets its own: an empty library at the server's baseline. */
export const LIBRARY_STATS = {
  global: {
    totalVideos: 0,
    totalPhotos: 0,
    totalMedia: 0,
    favorites: 0,
    blacklisted: 0,
    uniquePlayedMedia: 0,
    neverPlayedMedia: 0,
    totalPlays: 0,
    videosWithAudio: 0,
    videosWithoutAudio: 0,
    baselineLoudnessLufs: -18
  },
  sources: []
};

/** The Shuffle cycle the fake server answers with until a test sets its own: a device with no picks of nothing eligible. */
export const EMPTY_CYCLE = { picked: 0, eligible: 0, remaining: 0 };

/**
 * The resume settings the fake server answers with until a test sets its own: the server's defaults, whose end window,
 * the last 10% of a video, is where a video's play counts.
 */
export const RESUME_SETTINGS = { enabled: true, startWindowPercent: 5, endWindowPercent: 10, minimumLengthMinutes: 5, retentionDays: 365 };

/** The playback settings the fake server answers, at the server's defaults. */
export const PLAYBACK_SETTINGS = { maxConcurrentVideoEncodes: 2, maxQueueSize: STARTING_QUEUE_LIMIT };

/**
 * What each profile keeps, by its id. Every fake server in a test reads and writes it, as a page that loads again, or
 * another device's, finds what was saved. It starts over with each test.
 */
let keptStates = new Map<string, ProfileState>();

/** The settings and randomization presets the profiles can be on, which `keepPresets` sets. */
let keptPresets: FakePresets = createFakePresets();

/**
 * The presets of every fake server in a test, which each one it is given answers the preset routes with. As on the
 * server, updating one gives its new values to each profile that remembers it and still has exactly its old ones.
 */
export function keepPresets(presets: readonly FakePreset[], ...servers: FakeServer[]): FakePresets {
  const fake = createFakePresets(presets);
  keptPresets = fake;
  fake.onUpdate = (before, after) => {
    if (before.kind === "filter") {
      return;
    }
    for (const state of keptStates.values()) {
      const own = state[before.kind];
      if (own.presetId === before.id && sameValues(own.values, before.values)) {
        own.values = after.values as KeptValues;
      }
    }
  };
  for (const server of servers) {
    server.on("GET", "/api/presets", () => json(fake.list));
    server.fallback((call) => fake.answer(call.method, call.path, call.body));
  }
  return fake;
}

/** A profile's state as a read of it answers: whether each kind's values are still exactly its preset's, or Default's. */
function answeredState(state: ProfileState): ProfileState {
  const answered = (kind: ProfileValuesKind) => {
    const { presetId, values } = state[kind];
    const own = presetId === null ? {} : keptPresets.list.find((preset) => preset.id === presetId && preset.kind === kind)?.values;
    return { presetId, values, unchanged: own !== undefined && sameValues(values, own) };
  };
  return { ...state, settings: answered("settings"), randomization: answered("randomization") };
}

/** What the profile with `id`, the default profile's unless given, keeps, which starts with the defaults and no filter. */
export function keptState(id: string = MAIN_PROFILE.id): ProfileState {
  let state = keptStates.get(id);
  if (!state) {
    state = profileState();
    keptStates.set(id, state);
  }
  return state;
}

/** Keeps a setting in the profile, as its Settings tab saved it earlier or on another device. */
export function keepSetting(name: string, value: unknown, id?: string): void {
  keptState(id).settings.values[name] = value;
}

/** A setting as the profile keeps it, or undefined while it is at its default. */
export function keptSetting(name: string, id?: string): any {
  return keptState(id).settings.values[name];
}

/** Keeps some of the Randomization tab's options in the profile. */
export function keepRandomOptions(options: Record<string, unknown>, id?: string): void {
  Object.assign(keptState(id).randomization.values, options);
}

/** Keeps the profile's current filter. */
export function keepFilter(filter: KeptFilter, id?: string): void {
  keptState(id).filter = filter;
}

/** The current filter the profile keeps, or null for its default filter. */
export function keptFilter(id?: string): KeptFilter {
  return keptState(id).filter;
}

/** Answers a read or a save of what a profile keeps, as the server does, or null for another request. */
function profileStateReply(call: FetchCall): Response | null {
  const [, id, action] = /^\/api\/profiles\/([^/]+)\/(state|values|filter)$/.exec(call.path) ?? [];
  if (id === undefined || call.method !== (action === "state" ? "GET" : "POST")) {
    return null;
  }
  const state = keptState(decodeURIComponent(id));
  if (action === "values") {
    const own = state[call.body.kind as ProfileValuesKind];
    if (call.body.replacesAll) {
      own.values = call.body.values;
      own.presetId = call.body.presetId ?? null;
    } else {
      own.values = mergeValues(own.values, call.body.values);
    }
  } else if (action === "filter") {
    state.filter = call.body.filter;
  }
  return action === "state" ? json(answeredState(state)) : status(200);
}

/** A playing item's fixture as the library's reads answer it. */
function libraryItemOf(item: { itemId: string } & Partial<PlaybackItem>): components["schemas"]["LibraryProjectionItem"] {
  return testItemResponse({
    id: item.itemId,
    ...(item.id ? { fullPath: item.id } : {}),
    ...(item.fileName ? { fileName: item.fileName } : {}),
    ...(item.title ? { title: item.title } : {}),
    mediaType: item.mediaType === "photo" ? 1 : 0,
    ...(item.durationSeconds != null ? { durationSeconds: item.durationSeconds } : {}),
    isFavorite: item.isFavorite === true,
    isBlacklisted: item.isBlacklisted === true,
    ...(item.rating != null ? { rating: item.rating } : {})
  });
}

/**
 * Answers the page's requests by method and path. Unknown routes answer 404, except a request on the stream of a session
 * the server started, which answers 206. `POST /api/playback/sessions` answers by its item: with what `onSession` says
 * for it, or with a direct session for an item a random pick answered with or `startsSessionsFor` names, and 404 for any
 * other.
 */
export class FakeServer {
  readonly calls: FetchCall[] = [];
  private readonly routes = new Map<string, Reply>();
  private readonly fallbacks: Array<(call: FetchCall) => Response | null> = [];
  private readonly held = new Map<string, Promise<void>>();
  private readonly sessionItems = new Map<string, { itemId: string }>();
  private readonly sessionReplies = new Map<string, Reply>();
  /** The stream URLs of the sessions the server has started, as their answers gave them. */
  private readonly issuedStreams = new Set<string>();

  constructor() {
    this.on("GET", "/api/version", () => json(VERSION_ANSWER));
    this.on("GET", "/api/presets", () => json([]));
    this.on("GET", "/api/playlists", () => json([]));
    this.on("GET", "/api/profiles", () => json(profileList([MAIN_PROFILE])));
    this.on("POST", "/api/logs/client", () => status(204));
    this.on("POST", "/api/library/query", () => json({ items: [], totalCount: 0, searchBaselineCount: 0 }));
    this.on("POST", "/api/record-playback", () => json({}));
    this.on("GET", "/api/library/stats", () => json(LIBRARY_STATS));
    this.on("POST", "/api/random/cycle", () => json(EMPTY_CYCLE));
    this.on("POST", "/api/random/reset", () => status(204));
    this.on("GET", "/api/resume/settings", () => json(RESUME_SETTINGS));
    this.on("GET", "/api/playback/settings", () => json(PLAYBACK_SETTINGS));
    this.on("POST", "/api/playback/sessions", async (call) => {
      const itemId = String(call.body?.itemId ?? "");
      const reply = this.sessionReplies.get(itemId);
      const item = this.sessionItems.get(itemId);
      const answer = reply
        ? await reply(call)
        : item
          ? sessionAnswer(item)
          : json({ error: "Item not found", code: "play_item_not_found" }, 404);
      // A test may answer with a body that isn't a session's, as an unexpected answer is.
      const started = answer.ok ? ((await answer.clone().json().catch(() => null)) as { session?: { streamUrl?: string } } | null) : null;
      if (started?.session?.streamUrl) this.issuedStreams.add(started.session.streamUrl);
      return answer;
    });
    // A session's stream answers the player's range request about it as the server does while it has the stream, as
    // the player asks about a video that stalls. Every other media URL answers 404, as one the server never issued.
    this.fallback((call) => {
      const url = new URL(call.url);
      return call.method === "GET" && this.issuedStreams.has(url.pathname + url.search) ? status(206) : null;
    });
    // The items read answers the items the server can start a session for, once each, in the order first named.
    this.on("POST", "/api/library/items", (call) => {
      const named = new Set<string>((call.body as { itemIds?: string[] } | undefined)?.itemIds ?? []);
      const items = [...named].flatMap((itemId) => {
        const item = this.sessionItems.get(itemId);
        return item ? [libraryItemOf(item)] : [];
      });
      return json({ items });
    });
  }

  on(method: string, path: string, reply: Reply): this {
    this.routes.set(`${method} ${path}`, reply);
    return this;
  }

  /**
   * Answers the requests no route takes, such as routes that carry an id, with `reply`, which returns null for one it
   * doesn't answer, before they answer 404.
   */
  fallback(reply: (call: FetchCall) => Response | null): this {
    this.fallbacks.push(reply);
    return this;
  }

  /** Holds each answer to a route, and what the request does, until the returned function lets them go. */
  hold(method: string, path: string): () => void {
    const route = `${method} ${path}`;
    let release!: () => void;
    this.held.set(route, new Promise<void>((resolve) => (release = resolve)));
    return () => {
      this.held.delete(route);
      release();
    };
  }

  readonly fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    const method = (init?.method || "GET").toUpperCase();
    let body: unknown = undefined;
    if (typeof init?.body === "string") {
      try {
        body = JSON.parse(init.body);
      } catch {
        body = init.body;
      }
    }
    const call: FetchCall = { method, path: url.pathname, url: url.toString(), body, headers: new Headers(init?.headers) };
    this.calls.push(call);
    if (init?.signal?.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }
    const route = `${method} ${url.pathname}`;
    const held = this.held.get(route);
    if (held) {
      await held;
    }
    const reply = this.routes.get(route);
    if (reply) {
      const answer = await reply(call);
      if (route === "POST /api/random") {
        await this.startsSessionsForPick(answer);
      }
      return answer;
    }
    const state = profileStateReply(call);
    if (state) {
      return state;
    }
    for (const fallback of this.fallbacks) {
      const answer = fallback(call);
      if (answer) {
        return answer;
      }
    }
    return status(404);
  };

  /** Starts a direct session for each of these items, answering it with the item, as for a queue step or a tile. */
  startsSessionsFor(...items: Array<{ itemId: string }>): this {
    for (const item of items) {
      this.sessionItems.set(item.itemId, item);
    }
    return this;
  }

  /** Answers a session's start for the item `itemId` with `reply`, in place of the direct session it gets otherwise. */
  onSession(itemId: string, reply: Reply): this {
    this.sessionReplies.set(itemId, reply);
    return this;
  }

  /** The session starts sent for the item `itemId`. */
  sessionStarts(itemId: string): FetchCall[] {
    return this.requests("POST", "/api/playback/sessions").filter((call) => call.body?.itemId === itemId);
  }

  /** An item a random pick answered with is one the server can start a session for. */
  private async startsSessionsForPick(answer: Response): Promise<void> {
    if (!answer.ok) {
      return;
    }
    try {
      const { item } = (await answer.clone().json()) as { item?: { itemId?: unknown } | null };
      if (item && typeof item.itemId === "string") {
        this.sessionItems.set(item.itemId, item as { itemId: string });
      }
    } catch {
      // A pick answered with something other than JSON plays nothing.
    }
  }

  requests(method: string, path: string): FetchCall[] {
    return this.calls.filter((call) => call.method === method && call.path === path);
  }

  /** The entries the page sent to `last.log`. */
  logged(): LoggedEntry[] {
    return this.requests("POST", "/api/logs/client").map((call) => call.body as LoggedEntry);
  }

  /** Each entry the page sent, as its line of JSON. */
  logLines(): string[] {
    return this.logged().map((entry) => JSON.stringify(entry));
  }

  /** What each entry whose message is `msg` says, with its error, if it has one, as `ex`. */
  said(msg: string): Array<Record<string, unknown>> {
    return said(this.logged(), msg);
  }
}

/** Stands in for the browser's EventSource. Tests open, fail, and emit on it. */
export class FakeEventSource {
  onopen: ((event: Event) => unknown) | null = null;
  onerror: ((event: Event) => unknown) | null = null;
  closed = false;
  private readonly listeners = new Map<string, Array<(event: MessageEvent<string>) => void>>();

  constructor(readonly url: string) {
    createdSources.push(this);
  }

  addEventListener(type: string, listener: (event: MessageEvent<string>) => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }

  close(): void {
    this.closed = true;
  }

  open(): void {
    this.onopen?.(new Event("open"));
  }

  fail(): void {
    this.onerror?.(new Event("error"));
  }

  emit(eventType: string, revision: number, payload: unknown): void {
    const data = JSON.stringify({ revision, eventType, timestamp: "2026-10-07T00:00:00Z", payload });
    for (const listener of this.listeners.get(eventType) ?? []) {
      listener({ data } as MessageEvent<string>);
    }
  }

  param(name: string): string | null {
    return new URL(this.url).searchParams.get(name);
  }
}

let createdSources: FakeEventSource[] = [];
/**
 * Unmounts the pages the last test mounted, so their connections stop and their listeners on `document`, such as the
 * shortcuts', don't take the next test's keys.
 */
let mounted: Array<() => void> = [];
/** Undoes what tests stubbed on shared prototypes and the document, newest first. */
let restores: Restores = [];

export interface FakeVideoFrames {
  /** Shows a frame that starts `mediaTime` seconds into the video, running the callbacks waiting for the next frame. */
  show(mediaTime: number): void;
}

/** Gives the page's videos the browser's frame timings (`requestVideoFrameCallback`), which happy-dom lacks. */
export function stubVideoFrames(): FakeVideoFrames {
  type FrameCallback = (now: number, metadata: { mediaTime: number; presentedFrames: number }) => void;
  const waiting = new Map<number, FrameCallback>();
  let nextHandle = 1;
  let presentedFrames = 0;
  stubProperty(restores, HTMLVideoElement.prototype, "requestVideoFrameCallback", {
    value(callback: FrameCallback) {
      waiting.set(nextHandle, callback);
      return nextHandle++;
    }
  });
  stubProperty(restores, HTMLVideoElement.prototype, "cancelVideoFrameCallback", {
    value(handle: number) {
      waiting.delete(handle);
    }
  });
  return {
    show(mediaTime) {
      presentedFrames += 1;
      const due = [...waiting.values()];
      waiting.clear();
      due.forEach((callback) => callback(performance.now(), { mediaTime, presentedFrames }));
    }
  };
}

export interface FakeFullscreen {
  /** The elements the page asked to show in fullscreen, oldest first. */
  readonly requests: Element[];
  exits(): number;
}

/**
 * Gives the page a Fullscreen API, which happy-dom lacks. With `refuse`, each request is rejected, as a browser
 * rejects one it does not allow.
 */
export function stubFullscreenApi(options: { refuse?: boolean } = {}): FakeFullscreen {
  let fullscreenElement: Element | null = null;
  let exits = 0;
  const requests: Element[] = [];
  stubProperty(restores, HTMLElement.prototype, "requestFullscreen", {
    value(this: Element) {
      requests.push(this);
      if (options.refuse) {
        return Promise.reject(new TypeError("Fullscreen request denied"));
      }
      fullscreenElement = this;
      document.dispatchEvent(new Event("fullscreenchange"));
      return Promise.resolve();
    }
  });
  stubProperty(restores, document, "fullscreenElement", { get: () => fullscreenElement });
  stubProperty(restores, document, "exitFullscreen", {
    value() {
      exits += 1;
      fullscreenElement = null;
      document.dispatchEvent(new Event("fullscreenchange"));
      return Promise.resolve();
    }
  });
  return { requests, exits: () => exits };
}

export interface FakeCanvases {
  /** How many times the page drew `image` onto a canvas, as ambient mode copies the picture playing. */
  copiesOf(image: object): number;
}

/**
 * Gives every canvas a 2D context that records what is drawn on it, which happy-dom lacks: its `getContext("2d")`
 * returns null.
 */
export function stubCanvas(): FakeCanvases {
  const drawn: object[] = [];
  const contexts = new Map<HTMLCanvasElement, object>();
  stubProperty(restores, HTMLCanvasElement.prototype, "getContext", {
    value(this: HTMLCanvasElement) {
      let context = contexts.get(this);
      if (!context) {
        context = {
          globalAlpha: 1,
          clearRect() {},
          drawImage(image: object) {
            drawn.push(image);
          }
        };
        contexts.set(this, context);
      }
      return context;
    }
  });
  return { copiesOf: (image) => drawn.filter((source) => source === image).length };
}

/** One change to a gain: a glide to a level with its time constant, or a set at a time. */
export type GainCall = ["glide", number, number] | ["set", number];

/** A gain stage's gain: its level after the changes made to it, each change, and how often its value was set directly. */
export interface FakeGain {
  readonly level: number;
  readonly calls: readonly GainCall[];
  /** A direct set of the value is a jump in level, which is a click. */
  readonly directSets: number;
  /** What it connects to. */
  readonly next: unknown;
}

/** A compressor's setting: the value it is at, and each glide to a new one. */
export interface FakeCompressorParam {
  readonly value: number;
  readonly glides: readonly GainCall[];
}

/** A compressor's settings, the limiter's or compression's. */
export interface FakeCompressor {
  readonly threshold: FakeCompressorParam;
  readonly knee: FakeCompressorParam;
  readonly ratio: FakeCompressorParam;
  readonly attack: FakeCompressorParam;
  readonly release: FakeCompressorParam;
  readonly next: unknown;
}

/** One audio context the page built: its state, the elements it routed through its gain stage, and its nodes. */
export interface FakeAudioContextRecord {
  readonly state: string;
  readonly destination: unknown;
  readonly routed: readonly HTMLMediaElement[];
  readonly gains: readonly FakeGain[];
  /** Compression's compressor and the limiter, in the order the page built them. */
  readonly compressors: readonly FakeCompressor[];
  /** The node the routed video connects to. */
  readonly sourceNext: unknown;
}

/**
 * A stand-in for Web Audio, which happy-dom lacks, that every mounted page gets. An audio context starts suspended and
 * runs once resumed. With `unavailable`, building one throws, as where a browser has no Web Audio; with `refuseStart`,
 * resuming one rejects.
 */
export class FakeWebAudio {
  unavailable = false;
  refuseStart = false;
  readonly contexts: FakeAudioContextRecord[] = [];

  /** The newest gain stage's volume gain, the last before the speakers, or null before the page built one. */
  get gain(): FakeGain | null {
    const context = this.contexts.at(-1);
    return context?.gains.find((gain) => gain.next === context.destination) ?? null;
  }

  /** The newest gain stage's loudness normalization gain, the first after the video, or null before the page built one. */
  get normalization(): FakeGain | null {
    const context = this.contexts.at(-1);
    return context?.gains.find((gain) => gain === context.sourceNext) ?? null;
  }

  /** The newest gain stage's nodes from the video to the speakers, in order. */
  chain(): unknown[] {
    const context = this.contexts.at(-1);
    const chain: unknown[] = [];
    for (let node = context?.sourceNext; node && node !== context?.destination; node = (node as { next: unknown }).next) {
      chain.push(node);
    }
    return chain;
  }

  /** The `AudioContext` class the page builds its gain stage with. */
  contextClass(): unknown {
    const audio = this;
    return class FakeAudioContext {
      state = "suspended";
      readonly destination = {};
      readonly routed: HTMLMediaElement[] = [];
      readonly gains: FakeGain[] = [];
      readonly compressors: FakeCompressor[] = [];
      sourceNext: unknown = null;

      constructor() {
        if (audio.unavailable) {
          throw new Error("Web Audio is unavailable");
        }
        audio.contexts.push(this);
      }

      get currentTime(): number {
        return performance.now() / 1000;
      }

      resume(): Promise<void> {
        if (audio.refuseStart) {
          return Promise.reject(new DOMException("Not allowed", "NotAllowedError"));
        }
        if (this.state !== "closed") {
          this.state = "running";
        }
        return Promise.resolve();
      }

      close(): Promise<void> {
        this.state = "closed";
        return Promise.resolve();
      }

      createMediaElementSource(element: HTMLMediaElement) {
        this.routed.push(element);
        return { connect: (node: unknown) => (this.sourceNext = node) };
      }

      createDynamicsCompressor() {
        const param = (value: number) => ({
          value,
          glides: [] as GainCall[],
          setTargetAtTime(target: number, _start: number, timeConstant: number) {
            this.glides.push(["glide", target, timeConstant]);
            this.value = target;
          }
        });
        // Web Audio's defaults, which the limiter and compression's compressor set their own in place of.
        const compressor = {
          threshold: param(-24),
          knee: param(30),
          ratio: param(12),
          attack: param(0.003),
          release: param(0.25),
          next: null as unknown,
          connect: (next: unknown) => (compressor.next = next)
        };
        this.compressors.push(compressor);
        return compressor;
      }

      createGain() {
        const gain = {
          level: 1,
          calls: [] as GainCall[],
          directSets: 0,
          next: null as unknown
        };
        const param = {
          get value() {
            return gain.level;
          },
          set value(level: number) {
            gain.directSets += 1;
            gain.level = level;
          },
          setValueAtTime(level: number) {
            gain.calls.push(["set", level]);
            gain.level = level;
          },
          setTargetAtTime(level: number, _start: number, timeConstant: number) {
            gain.calls.push(["glide", level, timeConstant]);
            gain.level = level;
          }
        };
        // The node the page connects is the gain's record too, so the chain can be followed from the video.
        const node = Object.assign(gain, { gain: param, connect: (next: unknown) => (gain.next = next) });
        this.gains.push(node);
        return node;
      }
    };
  }
}

/** Gives the page `webAudio`, or a new Web Audio whose contexts start when resumed, as a browser's would. */
export function stubWebAudio(webAudio = new FakeWebAudio()): FakeWebAudio {
  vi.stubGlobal("AudioContext", webAudio.contextClass());
  return webAudio;
}

/** Makes a media element's volume read-only, as on iOS, where setting it changes nothing and it always reads 1. */
export function stubReadOnlyVolume(): void {
  stubProperty(restores, HTMLMediaElement.prototype, "volume", { get: () => 1, set() {} });
}

/**
 * A tap's end anywhere on the page, which starts the gain stage, as a touch's `pointerup` carries user activation. Lets
 * the page settle, with real or fake timers.
 */
export async function tapPage(): Promise<void> {
  fireEvent.pointerUp(document.body, { pointerId: 1, button: 0, pointerType: "touch" });
  await flush();
}

/** Makes the page's tab read as hidden or shown, as `document.hidden` says. Returns a function that changes it. */
export function stubTabHidden(hidden: boolean): (hidden: boolean) => void {
  let value = hidden;
  stubProperty(restores, document, "hidden", { get: () => value });
  return (next) => {
    value = next;
  };
}

/** Makes `element` report `value` for a property happy-dom doesn't set, such as a video's `readyState`. */
export function stubElementProperty(element: Element, name: string, value: unknown): void {
  Object.defineProperty(element, name, { configurable: true, value });
}

/**
 * Plays the video that has played into its end window, the last `RESUME_SETTINGS.endWindowPercent` of its length, where
 * its play counts: it lets the read of the resume settings the video's start sent answer, and then fires a `timeupdate`
 * at 95% of its length. A video whose length the browser doesn't know yet gets `seconds`.
 */
export async function playIntoEndWindow(seconds = 65): Promise<void> {
  const video = document.getElementById("video") as HTMLVideoElement;
  await flush();
  if (!(Number.isFinite(video.duration) && video.duration > 0)) {
    stubElementProperty(video, "duration", seconds);
  }
  video.currentTime = video.duration * 0.95;
  fireEvent.timeUpdate(video);
  await flush();
}

/** The page's file uploads, which go through `XMLHttpRequest` for their progress, as `stubUploads` answers them. */
export interface FakeUploads {
  /** The bodies sent, oldest first. */
  readonly sent: Blob[];
  /** Holds each upload from now on at half sent until `release`. */
  hold(): void;
  /** Lets the uploads held go on. */
  release(): void;
}

/**
 * Stands in for `XMLHttpRequest`, which the page uploads files with, since `fetch` reports no upload progress. Each
 * upload reports half, then all of its body sent, and then answers as the stubbed `fetch` does, so the fake server's
 * routes answer it and `requests` lists it, without its body, which the fake server doesn't read. A `fetch` that
 * throws fails it as a request that couldn't reach the server. `abort` ends it at once, as the browser's does, before
 * it reaches the fake server if it hasn't yet, and its answer is dropped if it has.
 */
export function stubUploads(): FakeUploads {
  const sent: Blob[] = [];
  let held: Promise<void> | null = null;
  let release: () => void = () => {};

  class FakeXMLHttpRequest {
    readonly upload: { onprogress: ((event: { lengthComputable: boolean; loaded: number; total: number }) => void) | null } = { onprogress: null };
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    onabort: (() => void) | null = null;
    ontimeout: (() => void) | null = null;
    status = 0;
    responseText = "";
    private method = "GET";
    private url = "";
    private readonly headers: Record<string, string> = {};
    private answer: Response | null = null;
    private aborted = false;

    open(method: string, url: string): void {
      this.method = method;
      this.url = url;
    }

    setRequestHeader(name: string, value: string): void {
      this.headers[name] = value;
    }

    getResponseHeader(name: string): string | null {
      return this.answer?.headers.get(name) ?? null;
    }

    send(body: Blob): void {
      sent.push(body);
      const progress = (loaded: number) => this.upload.onprogress?.({ lengthComputable: true, loaded, total: 100 });
      void (async () => {
        await Promise.resolve();
        if (this.aborted) return;
        progress(50);
        if (held) await held;
        if (this.aborted) return;
        progress(100);
        let answer: Response;
        try {
          answer = await fetch(this.url, { method: this.method, headers: this.headers, body });
        } catch {
          if (!this.aborted) this.onerror?.();
          return;
        }
        const text = await answer.clone().text();
        if (this.aborted) return;
        this.answer = answer;
        this.status = answer.status;
        this.responseText = text;
        this.onload?.();
      })();
    }

    abort(): void {
      if (this.aborted || this.answer) return;
      this.aborted = true;
      this.onabort?.();
    }
  }

  vi.stubGlobal("XMLHttpRequest", FakeXMLHttpRequest);
  return {
    sent,
    hold() {
      held = new Promise<void>((resolve) => (release = resolve));
    },
    release() {
      held = null;
      release();
    }
  };
}

/**
 * Gives every rendered element a layout size, which happy-dom does not compute, so the library grid renders its
 * tiles. An element that is not in the page, or is inside one that is `hidden` or has `display: none`, has no
 * size, as in a browser, so the grid defers its layout while the library overlay is hidden.
 */
export function stubLayoutSize(width = 800, height = 600): void {
  const rendered = (element: HTMLElement): boolean => {
    if (!element.isConnected) {
      return false;
    }
    for (let node: HTMLElement | null = element; node; node = node.parentElement) {
      if (node.hidden || node.style.display === "none") {
        return false;
      }
    }
    return true;
  };
  stubProperty(restores, HTMLElement.prototype, "clientWidth", {
    get(this: HTMLElement) {
      return rendered(this) ? width : 0;
    }
  });
  stubProperty(restores, HTMLElement.prototype, "clientHeight", {
    get(this: HTMLElement) {
      return rendered(this) ? height : 0;
    }
  });
}

/** A tile grid's row shown, with its top in the grid's content and its height. */
export interface ShownGridRow {
  element: HTMLElement;
  top: number;
  height: number;
}

/**
 * The rows a tile grid in `container` shows, each with its top in the grid's content, from the spacer above them, their
 * heights, and the gap the grid sets, since happy-dom lays nothing out.
 */
export function gridRows(container: HTMLElement): ShownGridRow[] {
  let top = parseFloat(container.querySelector<HTMLElement>(".tile-grid-spacer-top")!.style.height);
  return Array.from(container.querySelectorAll<HTMLElement>(".tile-grid-row")).map((element) => {
    const height = parseFloat(element.style.height);
    const row = { element, top, height };
    top += height + gridGap(container);
    return row;
  });
}

/** How far apart the tile grid in `container` sets its tiles and rows. */
export function gridGap(container: HTMLElement): number {
  return parseFloat(container.querySelector<HTMLElement>(".tile-grid-rows")!.style.getPropertyValue("--tile-grid-gap"));
}

/** Where the row holding `tile` sits in its grid's content, its height, and the top of the row before it, or 0. */
export function gridRowOf(container: HTMLElement, tile: HTMLElement): { top: number; height: number; previousTop: number } {
  const rows = gridRows(container);
  const at = rows.findIndex((row) => row.element.contains(tile));
  return { top: rows[at]!.top, height: rows[at]!.height, previousTop: rows[at - 1]?.top ?? 0 };
}

/**
 * Lays out the rows that match `selector` one under another, as happy-dom does not: each `height(row)` pixels tall
 * and `gap` pixels apart, in page order, from the top of the window. Other elements keep happy-dom's empty box.
 */
export function stubRowLayout(selector: string, height: (row: HTMLElement) => number, gap = 0): void {
  const original = Element.prototype.getBoundingClientRect;
  stubProperty(restores, HTMLElement.prototype, "getBoundingClientRect", {
    value(this: HTMLElement) {
      if (!this.matches(selector)) {
        return original.call(this);
      }
      let top = 0;
      for (const row of Array.from(document.querySelectorAll<HTMLElement>(selector))) {
        if (row === this) {
          break;
        }
        top += height(row) + gap;
      }
      return new DOMRect(0, top, 300, height(this));
    }
  });
}

/** Where the rating's stars start in the window when `stubStarLayout` lays them out, and how wide each is. */
export const STARS_LEFT = 100;
export const STAR_WIDTH = 36;

/**
 * Lays out the rating's stars in a row, as happy-dom does not: from `STARS_LEFT` in the window, each `STAR_WIDTH`
 * pixels wide and 30 tall. Other elements keep happy-dom's empty box.
 */
export function stubStarLayout(): void {
  const original = Element.prototype.getBoundingClientRect;
  stubProperty(restores, HTMLElement.prototype, "getBoundingClientRect", {
    value(this: HTMLElement) {
      if (!this.matches(".rating-star")) {
        return original.call(this);
      }
      const index = Array.from(this.parentElement!.children).indexOf(this);
      return new DOMRect(STARS_LEFT + STAR_WIDTH * index, 0, STAR_WIDTH, 30);
    }
  });
}

/** The rating `stars` show, in stars, a half-filled star counting as half. */
export function starsShown(stars: HTMLElement): number {
  return [...stars.querySelectorAll(".rating-star")].reduce(
    (shown, star) => shown + (star.classList.contains("is-full") ? 1 : star.classList.contains("is-half") ? 0.5 : 0),
    0
  );
}

/**
 * Where on the stars `stubStarLayout` lays out `stars` is set: a star's right half for a whole star, and its left half
 * for a half.
 */
export function xFor(stars: number): number {
  return STARS_LEFT + STAR_WIDTH * (Math.ceil(stars) - 1) + (Number.isInteger(stars) ? 27 : 13);
}
/** On the first star's left edge, which clears the rating. */
export const CLEAR_EDGE_X = STARS_LEFT + 4;
export const PAST_RIGHT_X = STARS_LEFT + STAR_WIDTH * 5 + 20;
export const PAST_LEFT_X = STARS_LEFT - 30;

export type StarPointer = "mouse" | "touch";

/**
 * Sends `mousedown` on the stars. Unless it is cancelled, a browser takes focus off the focused control, which this
 * shows as focus on the stars, since happy-dom lets any element take focus.
 */
function mouseDownOnStars(stars: HTMLElement, x: number): void {
  if (fireEvent.mouseDown(stars, { button: 0, clientX: x })) {
    stars.focus();
  }
}

/** Presses on the stars at `x` and holds. A mouse's `mousedown` comes with its press. */
export async function pressStars(stars: HTMLElement, x: number, pointer: StarPointer): Promise<void> {
  fireEvent.pointerDown(stars, { pointerId: 1, pointerType: pointer, button: 0, clientX: x });
  if (pointer === "mouse") mouseDownOnStars(stars, x);
  await settle();
}

/** Moves the pointer over the stars to `x`, pressed or not. */
export async function movePointer(stars: HTMLElement, x: number, pointer: StarPointer): Promise<void> {
  fireEvent.pointerMove(stars, { pointerId: 1, pointerType: pointer, clientX: x });
  await settle();
}

/** Lets go at `x`, as a drag ends, which a touch screen sends no mouse events for. */
export async function releasePointer(stars: HTMLElement, x: number, pointer: StarPointer): Promise<void> {
  fireEvent.pointerUp(stars, { pointerId: 1, pointerType: pointer, button: 0, clientX: x });
  if (pointer === "mouse") fireEvent.mouseUp(stars, { button: 0, clientX: x });
  await settle();
}

/**
 * A click or a tap on the stars at `x`, in the order a browser sends its events: a tap's pointer leaves as it lifts,
 * and its `mousedown` comes after that, each `mousedown` moving focus to the stars unless it is cancelled.
 */
export async function tapStars(stars: HTMLElement, x: number, pointer: StarPointer = "mouse"): Promise<void> {
  const init = { pointerId: 1, pointerType: pointer, button: 0, clientX: x };
  fireEvent.pointerDown(stars, init);
  if (pointer === "mouse") mouseDownOnStars(stars, x);
  fireEvent.pointerUp(stars, init);
  if (pointer === "touch") {
    fireEvent.pointerLeave(stars, init);
    mouseDownOnStars(stars, x);
  }
  fireEvent.mouseUp(stars, { button: 0, clientX: x });
  fireEvent.click(stars, { button: 0, clientX: x });
  await settle();
}

/** The popups showing, each as its text and second line, leaving out any that are fading out. */
export function popupsShown(): string[] {
  return [...document.querySelectorAll<HTMLElement>("#toasts .toast:not(.is-leaving)")].map((toast) =>
    [...toast.querySelectorAll(".toast-text > div")].map((line) => line.textContent).join(" | ")
  );
}

/** The rating requests' bodies, in order. */
export function ratingRequests(server: FakeServer): unknown[] {
  return server.requests("POST", "/api/rating").map((call) => call.body);
}

/** The server's answer to a rating request, as it answers one it takes. */
export function ratingAnswer(call: FetchCall): Response {
  return json({ itemId: call.body?.itemId, rating: call.body?.rating ?? null, revision: 9 });
}

/**
 * The server's answer to a favorite or blacklist request: the item's id and both its flags, where setting one flag
 * clears the other, since a request carries only the flag it sets.
 */
export function flagAnswer(call: FetchCall): Response {
  const body = (call.body ?? {}) as { itemId?: string; isFavorite?: boolean; isBlacklisted?: boolean };
  return json({ itemId: body.itemId, path: "", isFavorite: body.isFavorite === true, isBlacklisted: body.isBlacklisted === true, revision: 1 });
}

/**
 * Makes `element` a list that scrolls, as happy-dom lays none out: `height` pixels tall from `top` in the window,
 * holding `content` pixels. Its `overflow-y` is set on it, since happy-dom's computed style doesn't take it from the
 * `overflow` shorthand. happy-dom sends no scroll event when its `scrollTop` is set, so a test sends one.
 */
export function stubScroller(element: HTMLElement, top: number, height: number, content: number): void {
  element.style.overflowY = "auto";
  restores.push(() => element.style.removeProperty("overflow-y"));
  stubProperty(restores, element, "clientHeight", { get: () => height });
  stubProperty(restores, element, "scrollHeight", { get: () => content });
  stubProperty(restores, element, "getBoundingClientRect", { value: () => new DOMRect(0, top, 300, height) });
}

/** A menu item's label: its text without its icon's name, which the icon font draws as the icon. */
export function menuItemLabel(item: Element): string {
  return Array.from(item.childNodes)
    .filter((node) => !(node instanceof Element && node.classList.contains("material-symbol-icon")))
    .map((node) => node.textContent ?? "")
    .join("");
}

/** A menu's items and rules in order: each item's label, or "—" for a rule. */
export function menuParts(menu: Element): string[] {
  return Array.from(menu.children).map((part) => (part.tagName === "HR" ? "—" : menuItemLabel(part)));
}

/** A menu's item labels, as a set: which items a menu offers is behavior, but their order and its rules aren't. */
export function menuLabels(menu: Element): Set<string> {
  return new Set(Array.from(menu.querySelectorAll("button")).map(menuItemLabel));
}

/** A menu's items in order, each as its icon's name and its label, such as "heart_plus Add to favorites". */
export function menuIcons(menu: Element): string[] {
  return Array.from(menu.querySelectorAll("button")).map(
    (item) => `${item.querySelector(".material-symbol-icon")?.textContent ?? ""} ${menuItemLabel(item)}`
  );
}

export function menuItemIn(menu: Element, label: string): HTMLButtonElement {
  const found = Array.from(menu.querySelectorAll("button")).find((item) => menuItemLabel(item) === label);
  if (!found) {
    throw new Error(`The menu has no ${label}.`);
  }
  return found;
}

/** The context menu showing, or null. */
export function contextMenuShown(): HTMLElement | null {
  return document.querySelector<HTMLElement>("#context-menu .menu");
}

/**
 * A mouse's right-click on `element` at `x`, `y`, as a browser sends it: the right button's press, which closes an
 * open popover, then `contextmenu`. Answers whether the browser's own menu would open, which nothing stopped.
 */
export function rightClick(element: Element, x = 100, y = 100): boolean {
  fireEvent.pointerDown(element, { pointerType: "mouse", pointerId: 1, isPrimary: true, button: 2, clientX: x, clientY: y });
  return fireEvent.contextMenu(element, { button: 2, clientX: x, clientY: y });
}

/**
 * A finger resting on `element` for as long as `ms`, under fake timers, then lifting, with the click a browser sends
 * after it, and the render that follows.
 */
export async function fingerPress(element: Element, ms: number): Promise<void> {
  fireEvent.pointerDown(element, { pointerType: "touch", pointerId: 1, isPrimary: true, button: 0, clientX: 10, clientY: 10 });
  await vi.advanceTimersByTimeAsync(ms);
  fireEvent.pointerUp(element, { pointerType: "touch", pointerId: 1, button: 0, clientX: 10, clientY: 10 });
  fireEvent.click(element);
  await vi.advanceTimersByTimeAsync(0);
}

/** Gives the context menu a layout size, which happy-dom does not compute, so its placement can be checked. */
export function stubContextMenuSize(width: number, height: number): void {
  for (const [name, value] of [["offsetWidth", width], ["offsetHeight", height]] as const) {
    const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, name)!;
    stubProperty(restores, HTMLElement.prototype, name, {
      get(this: HTMLElement) {
        return this.classList.contains("context-menu") ? value : original.get!.call(this);
      }
    });
  }
}

/** The in-app dialogs open now, oldest first. */
export function shownDialogs(): HTMLDialogElement[] {
  return Array.from(document.querySelectorAll<HTMLDialogElement>("dialog.app-dialog"));
}

/** The open dialog whose heading or message reads `text`, or null. */
export function findDialog(text: string): HTMLDialogElement | null {
  return shownDialogs().find((dialog) => dialog.querySelector("h3, .dialog-message")?.textContent === text) ?? null;
}

/** Android's back gesture on `dialog`, an open one: the browser's cancel, with no key press before it. */
export async function backGesture(dialog: HTMLDialogElement): Promise<void> {
  dialog.dispatchEvent(new Event("cancel", { cancelable: true }));
  await settle();
}

export function dialogWith(text: string): HTMLDialogElement {
  const found = findDialog(text);
  if (!found) {
    throw new Error(`No dialog reads "${text}".`);
  }
  return found;
}

/** The labels of the buttons in a dialog's actions row. */
export function buttonsIn(dialog: HTMLElement): Set<string> {
  return new Set(Array.from(dialog.querySelectorAll(".dialog-actions > button")).map((button) => button.textContent?.trim() ?? ""));
}

export function buttonIn(dialog: HTMLElement, label: string): HTMLButtonElement {
  const found = Array.from(dialog.querySelectorAll("button")).find((button) => button.textContent?.trim() === label);
  if (!found) {
    throw new Error(`No ${label} button in the dialog.`);
  }
  return found;
}

export const CONTROL_TOKEN = "control-secret";
export const WRONG_TOKEN_REASON = "The control token is wrong.";

/** The control-token prompt an admin action shows from another machine, or null while it doesn't show. */
export function tokenPrompt(): HTMLDialogElement | null {
  return findDialog("Control token");
}

export function tokenField(): HTMLInputElement {
  return document.getElementById("control-token-input") as HTMLInputElement;
}

export function continueButton(): HTMLButtonElement {
  return document.getElementById("control-token-continue") as HTMLButtonElement;
}

/** Types `text` into the control-token prompt's field. */
export async function typeToken(text: string): Promise<void> {
  fireEvent.input(tokenField(), { target: { value: text } });
  await flush();
}

/**
 * Answers the control routes as the server answers another machine: `GET /control/access` with 401 until the control
 * token is paired, and `POST /control/pair` with 401 and its reason for a wrong token.
 */
export function serveControlFromAnotherMachine(server: FakeServer): void {
  let session = false;
  server.on("GET", "/control/access", () => (session ? status(204) : json({ error: "Unauthorized" }, 401)));
  server.on("POST", "/control/pair", (call) => {
    if (call.body?.token !== CONTROL_TOKEN) {
      return json({ error: WRONG_TOKEN_REASON }, 401);
    }
    session = true;
    return json({ paired: true, message: "Control paired." });
  });
}

/**
 * Gives the browser a Clipboard API whose `writeText` answers as `writeText` does, until the page is reset, and
 * answers the spy on it.
 */
export function stubClipboard(writeText: (text: string) => Promise<void> = () => Promise.resolve()): ReturnType<typeof vi.fn> {
  const spy = vi.fn(writeText);
  stubProperty(restores, window.navigator, "clipboard", { value: { writeText: spy } });
  return spy;
}

/** Picks `label`, a copy, in the context menu showing, and answers each text it copied. */
export async function copiedBy(label: string): Promise<string[]> {
  const writeText = stubClipboard();
  fireEvent.click(menuItemIn(contextMenuShown()!, label));
  await settle();
  return writeText.mock.calls.map(([text]) => text);
}

/** The browser has no Clipboard API until the page is reset, as on a page served over plain HTTP to another device. */
export function removeClipboard(): void {
  stubProperty(restores, window.navigator, "clipboard", { value: undefined });
}

export interface ExecCopy {
  commands: string[];
  /** The field's value, selection, the id of the element it sits in, and whether it had focus, when the copy ran. */
  fields: Array<{ value: string; selected: string; parentId: string; focused: boolean }>;
}

/**
 * Stands in for `document.execCommand`, which happy-dom lacks, answering `result`, until the page is reset, and records
 * each copy and the hidden field it copied from.
 */
export function stubExecCommand(result: boolean): ExecCopy {
  const copy: ExecCopy = { commands: [], fields: [] };
  stubProperty(restores, document, "execCommand", {
    value(command: string) {
      copy.commands.push(command);
      const field = document.querySelector("textarea");
      if (field) {
        copy.fields.push({
          value: field.value,
          selected: field.value.slice(field.selectionStart ?? 0, field.selectionEnd ?? 0),
          parentId: field.parentElement?.id ?? "",
          focused: document.activeElement === field
        });
      }
      return result;
    }
  });
  return copy;
}

/**
 * Where the context menu was placed, `{ left, top }`, with its stubbed size, after checking that it sits wholly
 * inside the window with at least 8 px to spare.
 */
export function contextMenuPlace(width: number, height: number): { left: number; top: number } {
  const host = document.getElementById("context-menu");
  if (!host) {
    throw new Error("No context menu shows.");
  }
  const place = { left: parseFloat(host.style.left), top: parseFloat(host.style.top) };
  const inside =
    place.left >= 8 && place.top >= 8 && place.left + width <= window.innerWidth - 8 && place.top + height <= window.innerHeight - 8;
  if (!inside) {
    throw new Error(`The context menu at ${place.left},${place.top} isn't inside the ${window.innerWidth}x${window.innerHeight} window.`);
  }
  return place;
}

/** happy-dom's window size, which each test starts from. */
export const DEFAULT_VIEWPORT = { width: 1024, height: 768 };
/** The window's size, as `setViewport` last set it, which `stubPageSize` gives the page. */
let viewportSize = DEFAULT_VIEWPORT;

/**
 * Resizes the window, which fires `resize` and media query `change` events, as a browser does, and decides the
 * stylesheet's width and height rules.
 */
export function setViewport(viewport: { width: number; height: number }): void {
  viewportSize = viewport;
  (window as unknown as HappyDomWindow).happyDOM.setViewport(viewport);
}

/**
 * Gives the page the window's size, as `document.documentElement` reports it, which happy-dom keeps at 0. It follows
 * `setViewport`, and keeps it while `stubVisualViewport`'s change makes `innerWidth` and `innerHeight` report less.
 */
export function stubPageSize(): void {
  stubProperty(restores, document.documentElement, "clientWidth", { get: () => viewportSize.width });
  stubProperty(restores, document.documentElement, "clientHeight", { get: () => viewportSize.height });
}

/**
 * Makes `(pointer: coarse)` match, as on a touch screen; happy-dom's `matchMedia` always reports a fine pointer. The
 * stylesheet's own pointer rules still see a fine pointer.
 */
export function stubCoarsePointer(): void {
  stubMatchingMediaQuery(restores, "pointer: coarse");
}

/**
 * Makes `(prefers-color-scheme: dark)` answer as `dark` says, through a query that sends `change` when the returned
 * function changes it, as a browser does when the system's scheme changes; happy-dom sends none.
 */
export function stubColorScheme(dark: boolean): (dark: boolean) => void {
  const real = window.matchMedia.bind(window);
  const listeners = new Set<() => void>();
  const query = {
    matches: dark,
    media: "(prefers-color-scheme: dark)",
    addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener)
  };
  stubProperty(restores, window, "matchMedia", {
    value(text: string) {
      return text.includes("prefers-color-scheme: dark") ? (query as unknown as MediaQueryList) : real(text);
    }
  });
  return (next) => {
    query.matches = next;
    listeners.forEach((listener) => listener());
  };
}

/** Makes `(display-mode: standalone)` match, as in the installed app; happy-dom's `matchMedia` never reports it. */
export function stubInstalledApp(): void {
  stubMatchingMediaQuery(restores, "display-mode: standalone");
}

/** Sets the screen's device pixels to a CSS pixel, which happy-dom keeps at 1. */
export function stubDevicePixelRatio(ratio: number): void {
  stubProperty(restores, window, "devicePixelRatio", { value: ratio });
}

/**
 * Replaces `ResizeObserver`, whose happy-dom version never calls back, with one a test resizes elements through. Stub
 * it before the page mounts, so the page's observers are the stand-ins.
 */
export function stubResizeObservers(): FakeResizeObservers {
  return stubResizeObserver(restores);
}

/** The part of the page that shows on screen, as `window.visualViewport` reports it. */
export interface VisibleArea {
  width: number;
  height: number;
  scale: number;
  offsetLeft: number;
  offsetTop: number;
}

/** A stand-in `visualViewport`, which happy-dom lacks, that a test moves and resizes as a pinch or a keyboard does. */
export interface FakeVisualViewport extends VisibleArea {
  /** How many listeners the page has for its `resize` and `scroll`. */
  listenerCount(): number;
  /**
   * Changes what shows, and sends `resize`, as a pinch or the on-screen keyboard does. From then on `innerWidth` and
   * `innerHeight` report what shows, as Safari and Chrome on Android do.
   */
  change(next: Partial<VisibleArea>): void;
}

/** Gives the window a `visualViewport` showing all of it, at no zoom, which the test changes. */
export function stubVisualViewport(): FakeVisualViewport {
  const listeners = new Map<string, Set<() => void>>();
  let changed = false;
  const visible: FakeVisualViewport = {
    width: window.innerWidth,
    height: window.innerHeight,
    scale: 1,
    offsetLeft: 0,
    offsetTop: 0,
    listenerCount: () => [...listeners.values()].reduce((count, set) => count + set.size, 0),
    change(next) {
      Object.assign(visible, next);
      if (!changed) {
        changed = true;
        stubProperty(restores, window, "innerWidth", { get: () => visible.width });
        stubProperty(restores, window, "innerHeight", { get: () => visible.height });
      }
      listeners.get("resize")?.forEach((listener) => listener());
    }
  };
  const target = Object.assign(visible, {
    addEventListener(type: string, listener: () => void) {
      listeners.set(type, (listeners.get(type) ?? new Set()).add(listener));
    },
    removeEventListener(type: string, listener: () => void) {
      listeners.get(type)?.delete(listener);
    }
  });
  stubProperty(restores, window, "visualViewport", { value: target });
  return visible;
}

/**
 * Makes `(prefers-reduced-motion: reduce)` match, as when the system asks for reduced motion; happy-dom's `matchMedia`
 * never reports it. The stylesheet's own reduced-motion rules still don't apply.
 */
export function stubReducedMotion(): void {
  stubMatchingMediaQuery(restores, "prefers-reduced-motion: reduce");
}

/**
 * Gives the screen safe-area insets, in pixels, as a phone reports them, through the stylesheet's `--safe-area-*`
 * variables, since happy-dom has no `env()`. A side left out is 0.
 */
export function stubSafeAreaInsets(insets: { top?: number; right?: number; bottom?: number; left?: number }): void {
  const root = document.documentElement;
  const sides = ["top", "right", "bottom", "left"] as const;
  for (const side of sides) {
    root.style.setProperty(`--safe-area-${side}`, `${insets[side] ?? 0}px`);
  }
  restores.push(() => {
    for (const side of sides) {
      root.style.removeProperty(`--safe-area-${side}`);
    }
  });
}

/**
 * Reads `element`'s computed style afresh. happy-dom drops an element's computed style when the element itself or an
 * ancestor it read on the way changes, but not when an ancestor above one whose style it had already computed does,
 * as when the body's class changes, so a change on the element itself comes first (measured).
 */
export function currentStyle(element: Element): CSSStyleDeclaration {
  element.setAttribute("data-restyle", "");
  element.removeAttribute("data-restyle");
  return getComputedStyle(element);
}

/** The WebUI's stylesheet as written, for a property happy-dom drops when it parses it. */
export function stylesheetText(): string {
  return readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "../../styles.css"), "utf8");
}

/** Applies the WebUI's stylesheet to the page, so a test can read the styles it gives. */
export function useStylesheet(): void {
  const style = document.createElement("style");
  style.textContent = stylesheetText();
  document.head.append(style);
  restores.push(() => style.remove());
}

/** Whether the stylesheet lets `element`'s text be selected, as the nearest rule on it or around it says. */
export function selectable(element: Element): boolean {
  for (let each: Element | null = element; each; each = each.parentElement) {
    const rule = currentStyle(each).userSelect;
    if (rule) {
      return rule !== "none";
    }
  }
  return true;
}

let pointerY = 0;

/** Presses a mouse's main button, or a finger, on `element` at height `y`. */
export function pointerDown(element: Element, y: number): void {
  pointerY = y;
  fireEvent.pointerDown(element, { pointerId: 1, button: 0, clientX: 10, clientY: y });
}

/** Moves the pressed pointer to height `y`, and lets the page render. */
export async function pointerMove(y: number): Promise<void> {
  pointerY = y;
  fireEvent.pointerMove(document, { pointerId: 1, clientX: 10, clientY: y });
  await settle();
}

/**
 * Lets go of the pointer where it is, and lets the page render. `beforeRender` stands in for what the browser does in
 * between: it runs after the page's own handler, in the same event, since the page renders as the event ends.
 */
export async function pointerUp(beforeRender?: () => void): Promise<void> {
  if (beforeRender) {
    document.addEventListener("pointerup", beforeRender, { once: true });
  }
  fireEvent.pointerUp(document, { pointerId: 1, button: 0, clientX: 10, clientY: pointerY });
  await settle();
}

export interface MountedPage {
  root: HTMLElement;
  server: FakeServer;
  /** The event streams this page opened, oldest first. */
  streams(): FakeEventSource[];
  /** The newest event stream this page opened. */
  stream(): FakeEventSource;
  clientId(): string;
  sessionId(): string;
  /** Stands in for the page's reload, which the update notice's tap asks for. */
  reloadPage: Mock<() => void>;
  /** The page's Web Audio. */
  webAudio: FakeWebAudio;
  unmount(): void;
}

export interface MountOptions {
  server?: FakeServer;
  config?: Partial<RuntimeConfig>;
  /** Defaults to a Web Audio whose contexts start when resumed. */
  webAudio?: FakeWebAudio;
  /** The most rows the Log Viewer's live polls add to: the app's own unless set. */
  logHeldMax?: number;
}

/**
 * Clears what an earlier test left: storage, what the profiles keep, the page, the user agent, the window size, stubbed globals, and the
 * stubbed Fullscreen API and layout size. The app's own
 * listeners on `document` and `window` outlive a test, so tests look only at the event streams that carry
 * their own page's client id, and storage is cleared so each page gets a new one.
 */
export function resetPage(userAgent = DESKTOP_USER_AGENT): void {
  for (const dispose of mounted) {
    dispose();
  }
  mounted = [];
  for (const restore of restores.reverse()) {
    restore();
  }
  restores = [];
  vi.useRealTimers();
  vi.unstubAllGlobals();
  localStorage.clear();
  sessionStorage.clear();
  keptStates = new Map();
  keptPresets = createFakePresets();
  document.body.innerHTML = "";
  createdSources = [];
  setUserAgent(userAgent);
  if (window.innerWidth !== DEFAULT_VIEWPORT.width || window.innerHeight !== DEFAULT_VIEWPORT.height) {
    setViewport(DEFAULT_VIEWPORT);
  }
  // The page follows the system's scheme by default, and happy-dom reports a light one, so the tests run as a dark
  // device, the theme the stylesheet's own tokens give. The theme a page applied goes with it.
  (window as unknown as HappyDomWindow).happyDOM.settings.device.prefersColorScheme = "dark";
  document.documentElement.classList.remove("theme-dark", "theme-light");
  document.head.querySelectorAll('meta[name="theme-color"], meta[name="apple-mobile-web-app-status-bar-style"]').forEach((meta) => meta.remove());
}

export function setUserAgent(userAgent: string): void {
  Object.defineProperty(window.navigator, "userAgent", { value: userAgent, configurable: true });
}

export function mountPage(options: MountOptions = {}): MountedPage {
  const server = options.server ?? new FakeServer();
  vi.stubGlobal("fetch", server.fetch);
  vi.stubGlobal("EventSource", FakeEventSource);
  const webAudio = stubWebAudio(options.webAudio);
  // The page asks and tells in its own dialog, so a browser dialog fails the test that opened it.
  for (const name of ["alert", "confirm", "prompt"]) {
    vi.stubGlobal(name, () => {
      throw new Error(`The page opened the browser's ${name}.`);
    });
  }

  const root = document.createElement("div");
  root.id = "app";
  document.body.appendChild(root);
  const config: RuntimeConfig = { apiBaseUrl: API_BASE_URL, sseUrl: SSE_URL, ...options.config };
  const reloadPage = vi.fn<() => void>();
  const dispose = renderApp(root, config, { reloadPage, logHeldMax: options.logHeldMax });
  mounted.push(dispose);

  const clientId = () => localStorage.getItem("rr_clientId") ?? "";
  const sessionId = () => sessionStorage.getItem("rr_sessionId") ?? "";
  const streams = () => createdSources.filter((source) => source.param("clientId") === clientId());
  return {
    root,
    server,
    streams,
    stream() {
      const all = streams();
      if (all.length === 0) {
        throw new Error("The page has not opened an event stream.");
      }
      return all[all.length - 1]!;
    },
    clientId,
    sessionId,
    reloadPage,
    webAudio,
    unmount() {
      dispose();
      root.remove();
    }
  };
}

export interface ServicesMountOptions {
  /** Stands in for the page's reload, which the update notice's tap asks for: none unless set. */
  reloadPage?: () => void;
  /** Connects to the server, as a page does, in place of leaving every lasting state and message to the test. */
  connect?: boolean;
}

/**
 * Mounts the page with services the test holds. Unless it connects, it doesn't connect to the server, so a test sends
 * messages and sets the lasting states on the store itself and nothing the connection does changes them.
 */
export async function mountWithServices(server = new FakeServer(), options: ServicesMountOptions = {}): Promise<AppServices> {
  vi.stubGlobal("fetch", server.fetch);
  vi.stubGlobal("EventSource", FakeEventSource);
  stubWebAudio();
  const root = document.createElement("div");
  root.id = "app";
  document.body.appendChild(root);
  const services = createAppServices({ apiBaseUrl: API_BASE_URL, sseUrl: SSE_URL }, { reloadPage: options.reloadPage ?? (() => {}) });
  if (!options.connect) {
    services.connection.start = () => {};
    // As the profile loads once the page connects.
    enterProfile(services.store, [MAIN_PROFILE], MAIN_PROFILE, answeredState(keptState()));
  }
  render(h(App, { services }), root);
  mounted.push(() => render(null, root));
  await flush();
  return services;
}

/**
 * Sends a POST the server never answers, which holds the page's own reload onto a new build, so a test of the update
 * notice itself keeps the notice showing.
 */
export function holdReload(services: Pick<AppServices, "api">, server: FakeServer): void {
  server.on("POST", "/api/library/tmdb-fetch", () => new Promise<Response>(() => {}));
  void services.api.post("/api/library/tmdb-fetch", { itemIds: [] });
}

/**
 * Waits until the page has found the server ready, which its "Server ready." entry shows, since nothing on the
 * page says so. The "Ready" line comes earlier, as the page starts connecting.
 */
export async function pageReady(server: FakeServer): Promise<void> {
  await waitFor(() => {
    if (server.said("Server ready.").length === 0) {
      throw new Error("The page hasn't found the server ready.");
    }
  });
}

/** The event stream a page opened last, as a page mounted with services opens once it connects. */
export function latestStream(): FakeEventSource {
  const stream = createdSources.at(-1);
  if (!stream) {
    throw new Error("The page has not opened an event stream.");
  }
  return stream;
}

/** Lets pending fetch replies and the renders they cause finish. */
export async function settle(rounds = 5): Promise<void> {
  for (let i = 0; i < rounds; i++) {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
}

/** A click on `element`, as a user's, and the fetch replies and renders it causes, with real or fake timers. */
export async function click(element: Element): Promise<void> {
  fireEvent.click(element);
  await flush();
}

/** Switches to the profile with `name` in the header's picker, which it opens unless it is open. */
export async function chooseProfile(name: string): Promise<void> {
  if (document.getElementById("profile-picker")!.hidden) {
    await click(document.getElementById("profile-btn")!);
  }
  await click(Array.from(document.querySelectorAll<HTMLElement>("#profile-picker .profile-choose")).find((row) => row.textContent?.includes(name))!);
}

/** Lets fetch replies and the renders they cause finish, with real or fake timers. */
export async function flush(): Promise<void> {
  if (vi.isFakeTimers()) {
    await vi.advanceTimersByTimeAsync(0);
  } else {
    await settle();
  }
}

/**
 * Waits for the next animation frame, such as the one Show layout measurements' figures follow a change in, and the
 * render it causes.
 */
export async function nextFrame(): Promise<void> {
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  await settle();
}

/** The in-app notices open now, oldest first: the dialogs whose only button is OK. */
function noticeDialogs(): HTMLDialogElement[] {
  return [...document.querySelectorAll<HTMLDialogElement>("dialog.app-dialog")].filter((dialog) => {
    const buttons = [...dialog.querySelectorAll(".dialog-actions button")];
    return buttons.length === 1 && buttons[0]!.textContent === "OK";
  });
}

/** The messages of the in-app notices open now, oldest first. */
export function openNotices(): string[] {
  return noticeDialogs().map((dialog) => dialog.querySelector(".dialog-message")?.textContent ?? "");
}

/** Closes every open notice with its OK, newest first, and lets the page settle. */
export async function closeNotices(): Promise<void> {
  for (const dialog of noticeDialogs().reverse()) {
    fireEvent.click(buttonIn(dialog, "OK"));
  }
  await settle();
}

/** The Library tab's preset dropdown, found while its tab is hidden too. */
export function presetSelect(): HTMLSelectElement {
  return document.getElementById("preset-select") as HTMLSelectElement;
}

/** The label of the entry the preset dropdown shows. */
export function selectedPresetLabel(): string {
  const select = presetSelect();
  return select.options[select.selectedIndex]?.textContent ?? "";
}

/** Keeps `layout` as this device's panel layout, as dragging tabs and panels would, for the page to start with. */
export function keepPanelLayout(layout: PanelLayout): void {
  localStorage.setItem("rr_device.panel.layout", JSON.stringify(layout));
}

/** The panel layout this device keeps, or null before the page has kept one. */
export function keptPanelLayout(): PanelLayout | null {
  return JSON.parse(localStorage.getItem("rr_device.panel.layout") ?? "null") as PanelLayout | null;
}

/**
 * The panel whose tab row holds `tab`'s tab. With every tab on one side, as a device starts, and in the merged
 * panel, that is the one panel, whichever tab is named.
 */
export function panelElement(tab: PanelTab = "library"): HTMLElement {
  return document.getElementById(`panel-tab-${tab}`)!.closest<HTMLElement>(".panel")!;
}

/** The Close at the end of a panel's tab row, by default the one panel's. */
export function panelCloseButton(panel: HTMLElement = panelElement()): HTMLButtonElement {
  return panel.querySelector<HTMLButtonElement>(".panel-close-btn")!;
}

/** The handle on a panel's player-facing edge, by default the one panel's, which renders just before it. */
export function panelHandle(panel: HTMLElement = panelElement()): HTMLElement {
  return panel.previousElementSibling as HTMLElement;
}

/**
 * Picks `value` in the Library tab's preset dropdown as the user does: shows the Library tab, opening the panel on it
 * when it is closed, picks once the dropdown lists the value, and leaves the panel as it was, closed or on its tab.
 */
export async function pickPreset(value: string): Promise<void> {
  const panel = panelElement();
  const wasClosed = panel.hidden;
  const previous = panel.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
  fireEvent.click(document.getElementById("panel-tab-library")!);
  await settle();
  await waitFor(() => {
    if (!Array.from(presetSelect().options).some((option) => option.value === value)) {
      throw new Error(`The preset dropdown doesn't list "${value}".`);
    }
  });
  fireEvent.change(presetSelect(), { target: { value } });
  await settle();
  if (wasClosed) {
    fireEvent.click(panelCloseButton(panel));
  } else if (previous && previous.id !== "panel-tab-library") {
    fireEvent.click(previous);
  }
  await settle();
}

/** The first line of each popup showing, leaving out any that are fading out. */
export function popupTexts(): string[] {
  return [...document.querySelectorAll("#toasts .toast:not(.is-leaving)")].map((popup) => popup.querySelector(".toast-text > div")?.textContent ?? "");
}
