import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HttpStatusError, PLAYBACK_REQUEST_TIMEOUT_MS, ServerUnreachableError, UnauthorizedError } from "../api/serverRequest";
import type { NotifyRequest } from "../notifications/notifications";
import { createProfileLoader, type ProfileLoad } from "../profiles/profileLoader";
import type { Profile, ProfileState } from "../profiles/profileModel";
import { createAppStore } from "../state/appStore";
import { createDeviceStore } from "../state/deviceStore";
import { memoryStorage } from "./memoryStorage";
import { KIDS_PROFILE as KIDS, MAIN_PROFILE as MAIN, profileList, profileState, profileValues, TRAVEL_PROFILE as TRAVEL } from "./profileFixtures";
import type { AppApi } from "../state/appApi";
import { routePath, type RouteFill } from "../api/routes";

const LIST = "/api/profiles";
const state = (id: string) => `/api/profiles/${id}/state`;
const GONE = new HttpStatusError(404, "That profile no longer exists.");

function plays(seconds: number): ProfileState {
  return profileState({ settings: { "playback.advanceAfter": seconds } });
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

/** A page's profile loader, whose requests each wait for the test to answer, on a device whose active profile is `active`. */
function setup(active: Profile | null = KIDS) {
  const requests: { path: string; signal?: AbortSignal | null; answer: (body: unknown) => void; fail: (error: unknown) => void; done: boolean }[] = [];
  const storage = memoryStorage(active ? { "rr_device.profiles.active": JSON.stringify({ id: active.id, name: active.name }) } : {});
  const relayed: string[] = [];
  const store = createAppStore({
    identity: { clientId: "client-1", sessionId: "session-1", clientType: "web", deviceName: "Web Browser" },
    device: createDeviceStore(storage),
    values: profileValues().values,
    relay: (_level, message) => relayed.push(message)
  });
  const listeners: Record<string, (payload?: any) => void> = {};
  const notified: NotifyRequest[] = [];
  const events: string[] = [];
  store.on("profileRead", () => events.push("profileRead"));
  store.on("profileSwitched", () => events.push("profileSwitched"));
  /** What the page's saves wait for before a read. */
  let saving = Promise.resolve();
  const loader = createProfileLoader({
    store,
    api: {
      getJson: ((route: string, options?: RouteFill & RequestInit) =>
        new Promise((answer, fail) => {
          requests.push({ path: routePath(route, options), signal: options?.signal ?? undefined, answer, fail, done: false });
          options?.signal?.addEventListener("abort", () => fail(new DOMException("The operation was aborted.", "AbortError")));
        })) as unknown as AppApi["getJson"],
      relayLog: async (_level, message) => void relayed.push(message)
    },
    connection: { on: (event: string, listener: (payload?: any) => void) => void (listeners[event] = listener) } as never,
    notifications: { notify: (request) => void notified.push(request) },
    saves: { settled: () => saving }
  });
  const settle = () => vi.advanceTimersByTimeAsync(0);
  /** The newest request to `path` that the test hasn't answered. */
  const waiting = (path: string) => {
    const found = requests.filter((request) => request.path === path && !request.done).at(-1);
    if (!found) {
      throw new Error(`Nothing waits for ${path}.`);
    }
    found.done = true;
    return found;
  };
  return {
    loader,
    store,
    storage,
    listeners,
    notified,
    events,
    relayed,
    settle,
    paths: () => requests.map((request) => request.path),
    request: waiting,
    async answer(path: string, body: unknown) {
      waiting(path).answer(body);
      await settle();
    },
    async fail(path: string, error: unknown) {
      waiting(path).fail(error);
      await settle();
    },
    hold(saves: Promise<void>) {
      saving = saves;
    },
    /** What the page shows: its profile, whether it holds its values, and Advance after, one of them. */
    shown: () => [store.activeProfile.value?.id, store.profileReady.value, store.advanceAfterSeconds.value]
  };
}

/** A page that has loaded on `active`, with its requests so far left out of `paths`. */
async function loaded(active: Profile = KIDS, list: Profile[] = [MAIN, KIDS, TRAVEL]) {
  const page = setup(active);
  page.listeners.serverReady!();
  await page.settle();
  page.request(LIST).answer(profileList(list));
  await page.answer(state(active.id), plays(5));
  const before = page.paths().length;
  return { ...page, paths: () => page.paths().slice(before) };
}

describe("loading the active profile", () => {
  it("reads the list and the profile's values together, and holds them once both have come", async () => {
    const page = setup();
    page.listeners.serverReady!();
    await page.settle();
    expect(new Set(page.paths())).toEqual(new Set([LIST, state("kids")]));

    await page.answer(state("kids"), plays(5));
    expect(page.shown()).toEqual([undefined, false, 10]);
    await page.answer(LIST, profileList([MAIN, KIDS]));
    expect(page.shown()).toEqual(["kids", true, 5]);
    expect(page.events).toEqual(["profileRead"]);
    expect(await page.loader.ensureLoaded()).toEqual({ loaded: true });
    expect(page.paths()).toHaveLength(2);
  });

  it("reads the default profile's, which the list names, for a device without an active profile", async () => {
    const page = setup(null);
    void page.loader.ensureLoaded();
    await page.settle();
    expect(page.paths()).toEqual([LIST]);
    await page.answer(LIST, profileList([MAIN, KIDS]));
    await page.answer(state("default"), plays(7));
    expect(page.shown()).toEqual(["default", true, 7]);
    expect(page.notified).toEqual([]);
  });

  it("moves on to the default profile from one deleted while the page was closed, saying so once, though the first read of it fails", async () => {
    const page = setup();
    const first = page.loader.ensureLoaded();
    await page.settle();
    page.request(state("kids")).fail(GONE);
    await page.answer(LIST, profileList([MAIN, TRAVEL]));
    const popup = 'Your profile "Kids" was deleted on another device. This device now shows "Main".';
    expect(page.notified.map(({ text }) => text)).toEqual([popup]);
    expect(page.shown()).toEqual(["default", false, 10]);
    await page.fail(state("default"), new ServerUnreachableError());
    expect(await first).toMatchObject({ loaded: false });

    void page.loader.ensureLoaded();
    await page.settle();
    expect(page.paths().slice(3)).toEqual([state("default")]);
    await page.answer(state("default"), plays(7));
    expect(page.shown()).toEqual(["default", true, 7]);
    expect([page.notified, page.relayed.includes("profile=fallback-deleted")]).toEqual([[expect.objectContaining({ text: popup })], true]);
  });

  it("loads the list again when it still has a profile that is gone", async () => {
    const page = setup();
    void page.loader.ensureLoaded();
    await page.settle();
    page.request(LIST).answer(profileList([MAIN, KIDS]));
    await page.fail(state("kids"), new ServerUnreachableError());

    // Kids is deleted, and the page missed its event.
    void page.loader.ensureLoaded();
    await page.settle();
    await page.fail(state("kids"), GONE);
    await page.answer(LIST, profileList([MAIN]));
    await page.answer(state("default"), plays(7));
    expect(page.shown()).toEqual(["default", true, 7]);
    expect(page.notified).toHaveLength(1);
  });

  it("gives way to a switch while it reads the default profile's in place of one that is gone", async () => {
    const page = setup();
    void page.loader.ensureLoaded();
    await page.settle();
    page.request(state("kids")).fail(GONE);
    await page.answer(LIST, profileList([MAIN, TRAVEL]));
    void page.loader.switchTo("travel");
    await page.settle();
    await page.answer(state("travel"), plays(20));
    await page.answer(state("default"), plays(7));
    expect([page.events, ...page.shown()]).toEqual([["profileSwitched"], "travel", true, 20]);
  });

  it("gives every caller the same load, says why it failed until it loads, and the next call tries again", async () => {
    const page = setup();
    const loads = [page.loader.ensureLoaded(), page.loader.ensureLoaded()];
    page.listeners.serverReady!();
    await page.settle();
    expect(page.paths()).toHaveLength(2);
    page.request(LIST).answer(profileList([MAIN, KIDS]));
    await page.fail(state("kids"), new HttpStatusError(503, "The library isn't open."));
    const failure = { text: "Profile load failed: The library isn't open.", logText: "Profile load failed (HTTP 503)." };
    expect(await Promise.all(loads)).toEqual([{ loaded: false, failure }, { loaded: false, failure }]);
    expect([page.store.profileFailure.value, page.store.recordsPlays.value]).toEqual([failure.text, false]);
    expect(page.relayed.some((line) => line.includes(failure.logText))).toBe(true);

    page.loader.retry();
    await page.settle();
    expect(page.store.profileFailure.value).toBe(failure.text);
    await page.answer(state("kids"), plays(5));
    expect([page.store.profileFailure.value, page.store.recordsPlays.value]).toEqual([null, true]);
  });

  it("gives up after a play's time limit, cancelling the read, and holds no values", async () => {
    const page = setup();
    const load = page.loader.ensureLoaded();
    await page.settle();
    const read = page.request(state("kids"));
    await vi.advanceTimersByTimeAsync(PLAYBACK_REQUEST_TIMEOUT_MS);
    expect(await load).toEqual({
      loaded: false,
      failure: {
        text: "Profile load failed: The server didn't answer in time.",
        logText: `Profile load failed: no answer within ${PLAYBACK_REQUEST_TIMEOUT_MS} ms.`
      }
    });
    expect(read.signal!.aborted).toBe(true);
    await page.settle();
    expect([page.store.profileReady.value, page.store.advanceAfterSeconds.value, page.events]).toEqual([false, 10, []]);
  });

  it("has no failure to show for a 401", async () => {
    const page = setup();
    const load = page.loader.ensureLoaded();
    await page.settle();
    page.request(LIST).fail(new UnauthorizedError());
    await page.fail(state("kids"), new UnauthorizedError());
    expect(await load).toEqual({ loaded: false, failure: null });
    expect(page.store.profileFailure.value).toBeNull();
  });

  it("doesn't try again for a tab that opens while the server can't answer", async () => {
    const page = setup();
    page.store.libraryState.value = "newer";
    page.loader.retry();
    page.store.libraryState.value = "ready";
    page.store.pairingRequired.value = true;
    page.loader.retry();
    await page.settle();
    expect(page.paths()).toEqual([]);
  });

  it("loads only the list again once the server is ready again or asks for a resync, so the page keeps its values", async () => {
    const page = await loaded();
    for (const event of ["serverReady", "resyncRequired"]) {
      page.listeners[event]!();
      await page.settle();
      await page.answer(LIST, profileList([MAIN, { ...KIDS, name: "Children" }]));
    }
    expect(page.paths()).toEqual([LIST, LIST]);
    expect([page.store.activeProfileName.value, ...page.shown()]).toEqual(["Children", "kids", true, 5]);
  });
});

describe("switching profile", () => {
  const load = (page: Awaited<ReturnType<typeof loaded>>, id: string) => {
    const done: ProfileLoad[] = [];
    void page.loader.switchTo(id).then((result) => done.push(result));
    return done;
  };

  it("stays on the profile until the new one's values come, after this page's saves, with Loading… once that takes long", async () => {
    const page = await loaded();
    let saved!: () => void;
    page.hold(new Promise((resolve) => (saved = resolve)));
    const done = load(page, "travel");
    await page.settle();
    expect(page.paths()).toEqual([]);
    saved();
    await vi.advanceTimersByTimeAsync(500);
    expect([page.paths(), page.store.loading.shown.value, ...page.shown()]).toEqual([[state("travel")], true, "kids", true, 5]);

    await page.answer(state("travel"), plays(20));
    expect([done, page.store.loading.shown.value, ...page.shown()]).toEqual([[{ loaded: true }], false, "travel", true, 20]);
    expect(page.events).toEqual(["profileRead", "profileSwitched"]);
    expect(JSON.parse(page.storage.values.get("rr_device.profiles.active")!)).toEqual({ id: "travel", name: "Travel" });
  });

  it("stays on the profile when the new one's values can't be read, and says why", async () => {
    const page = await loaded();
    const done = load(page, "travel");
    await page.settle();
    await page.fail(state("travel"), new ServerUnreachableError());
    expect(done).toEqual([{ loaded: false, failure: expect.objectContaining({ text: "Switching profile failed: Couldn't reach the server." }) }]);
    expect([page.store.loading.shown.value, page.store.profileFailure.value, ...page.shown()]).toEqual([false, null, "kids", true, 5]);
    expect(page.events).toEqual(["profileRead"]);
  });

  it("goes to the last one chosen, and to none once the active profile is chosen", async () => {
    const page = await loaded();
    const first = load(page, "travel");
    const second = load(page, "default");
    await page.settle();
    await page.answer(state("default"), plays(7));
    await page.fail(state("travel"), new ServerUnreachableError());
    expect([first, second, ...page.shown()]).toEqual([[{ loaded: true }], [{ loaded: true }], "default", true, 7]);

    load(page, "kids");
    await page.settle();
    page.loader.stay();
    await page.answer(state("kids"), plays(5));
    expect(page.shown()).toEqual(["default", true, 7]);
  });
});

describe("a profile deleted while the page shows it", () => {
  const without = { ...profileList([MAIN, TRAVEL]), clientId: "another-client" };

  it("shows the default profile at once, saying so, and holds its values once they come", async () => {
    const page = await loaded();
    page.listeners.profilesChanged!(without);
    await page.settle();
    expect(page.notified.map(({ text }) => text)).toEqual(['Your profile "Kids" was deleted on another device. This device now shows "Main".']);
    expect([page.store.recordsPlays.value, ...page.shown()]).toEqual([false, "default", false, 5]);
    expect(page.paths()).toEqual([state("default")]);

    page.listeners.profilesChanged!(without);
    await page.answer(state("default"), plays(7));
    expect([page.store.recordsPlays.value, ...page.shown()]).toEqual([true, "default", true, 7]);
    expect(page.events).toEqual(["profileRead", "profileSwitched"]);
    expect(page.notified).toHaveLength(1);
  });

  it("says nothing when this device deleted it", async () => {
    const page = await loaded();
    page.loader.takeList([MAIN, TRAVEL], "client-1");
    await page.settle();
    await page.answer(state("default"), plays(7));
    expect([page.notified, ...page.shown()]).toEqual([[], "default", true, 7]);
  });

  it("is found in the list a resync loads too, when the page missed its event", async () => {
    const page = await loaded();
    page.listeners.resyncRequired!();
    await page.settle();
    await page.answer(LIST, profileList([MAIN, TRAVEL]));
    await page.answer(state("default"), plays(7));
    expect([page.notified.length, ...page.shown()]).toEqual([1, "default", true, 7]);
  });

  it("gives way to a switch that answers first, whether the read of the default profile's values then answers or fails", async () => {
    for (const fails of [false, true]) {
      const page = await loaded();
      page.listeners.profilesChanged!(without);
      const load = page.loader.ensureLoaded();
      void page.loader.switchTo("travel");
      await page.settle();
      await page.answer(state("travel"), plays(20));
      await (fails ? page.fail(state("default"), new ServerUnreachableError()) : page.answer(state("default"), plays(7)));
      expect([await load, page.store.profileFailure.value, ...page.shown()]).toEqual([{ loaded: true }, null, "travel", true, 20]);
    }
  });
});
