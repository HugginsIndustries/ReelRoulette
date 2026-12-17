import { signal } from "@preact/signals";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HttpStatusError, PLAYBACK_REQUEST_TIMEOUT_MS, UnauthorizedError } from "../api/serverRequest";
import { createDefaultFilterState } from "../filter/filterStateModel";
import { currentRandomCycleRequest } from "../playback/randomPick";
import { followPickAhead } from "../queue/pickAhead";
import { followQueuedItems } from "../queue/queuedItems";
import { createAppStore, type PlayingItem, type RandomCycle } from "../state/appStore";
import { createDeviceStore } from "../state/deviceStore";
import { testItemResponse } from "./contractFixtures";
import { memoryStorage } from "./memoryStorage";
import { enterProfile, KIDS_PROFILE, MAIN_PROFILE, profileState, profileValues } from "./profileFixtures";

afterEach(() => {
  vi.useRealTimers();
});

function playing(itemId: string): PlayingItem {
  return {
    id: `/media/${itemId}.mp4`,
    itemId,
    fileName: `${itemId}.mp4`,
    mediaType: "video",
    stream: null,
    isFavorite: false,
    isBlacklisted: false,
    rating: null,
    resumePosition: null
  };
}

/** A look-ahead the page asked the server for, which the test answers. */
interface Asked {
  body: Record<string, unknown>;
  /** Answers with the items `itemIds`, in order, or with none eligible for none. */
  answer(itemIds: string[], cycle?: RandomCycle): Promise<void>;
  fail(error: unknown): Promise<void>;
}

/** A record of picks that joined the queue, which the test answers. */
interface Recorded {
  body: Record<string, unknown>;
  answer(cycle: RandomCycle): Promise<void>;
  fail(error: unknown): Promise<void>;
}

/** Lets the page's awaits run. */
async function settle(): Promise<void> {
  for (let turn = 0; turn < 5; turn++) {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
}

/** A request the test answers: it resolves or rejects, and lets the page's awaits run after. */
function answerable<T>(resolve: (value: T) => void, reject: (error: unknown) => void) {
  return {
    async answerWith(value: T) {
      resolve(value);
      await settle();
    },
    async fail(error: unknown) {
      reject(error);
      await settle();
    }
  };
}

/**
 * The store, with Autoplay on unless `autoplay` says, in `profile`, whose Pick ahead is `pickAhead`, picking ahead from
 * a server whose look-aheads and records the test answers, and whose items read answers each item with a 640 by 360
 * thumbnail at once, unless `holdReads`, with a reload's queue waiting to be restored while `restoring`.
 */
function setup({ pickAhead = 3, autoplay = true, holdReads = false, restoring = false, profile = MAIN_PROFILE } = {}) {
  const store = createAppStore({
    identity: { clientId: "client-1", sessionId: "session-1", clientType: "web", deviceName: "Web Browser" },
    relay: () => {},
    now: () => 0,
    values: profileValues().values,
    device: createDeviceStore(memoryStorage())
  });
  store.setAutoplay(autoplay);
  const profiles = profile === MAIN_PROFILE ? [MAIN_PROFILE] : [MAIN_PROFILE, profile];
  enterProfile(store, profiles, profile, profileState({ settings: { "playback.pickAhead": pickAhead } }));
  const asked: Asked[] = [];
  const recorded: Recorded[] = [];
  const reads: { itemIds: string[]; release: () => void }[] = [];
  const relayed: string[] = [];
  const listeners = new Map<string, Array<(payload?: unknown) => void>>();
  const api = {
    postJson(path: string, body: Record<string, unknown> & { itemIds?: string[] }) {
      if (path === "/api/random/ahead") {
        return new Promise((resolve, reject) => {
          const request = answerable(resolve, reject);
          asked.push({
            body,
            answer: (itemIds, cycle = { picked: 1, eligible: 9, remaining: 8 }) => request.answerWith({ items: itemIds.map(playing), cycle }),
            fail: request.fail
          });
        });
      }
      if (path === "/api/random/record") {
        return new Promise((resolve, reject) => {
          const request = answerable(resolve, reject);
          recorded.push({ body, answer: request.answerWith, fail: request.fail });
        });
      }
      const itemIds = body.itemIds ?? [];
      const items = itemIds.map((id) => testItemResponse({ id, hasThumbnail: true, thumbnailVersion: `v-${id}`, thumbnailWidth: 640, thumbnailHeight: 360 }));
      return new Promise((resolve) => {
        const release = () => resolve({ items });
        reads.push({ itemIds, release });
        if (!holdReads) {
          release();
        }
      });
    },
    async relayLog() {}
  };
  const connection = {
    on(event: string, listener: (payload?: unknown) => void) {
      listeners.set(event, [...(listeners.get(event) ?? []), listener]);
    }
  };
  const emit = (event: string, payload?: unknown) => listeners.get(event)?.forEach((listener) => listener(payload));
  const dragging = signal(false);
  const restoringQueue = signal(restoring);
  const queuedItems = followQueuedItems({ store, api: api as never, connection: connection as never });
  const stop = followPickAhead({
    store,
    api: api as never,
    connection: connection as never,
    queuedItems,
    dragging,
    restoringQueue,
    relay: (_level, message) => relayed.push(message)
  });
  emit("serverReady");
  /** The queue's items, the picks marked with a star. */
  const queue = () => {
    const entries = store.queue.peek();
    const start = entries.length - store.queuePicks.peek();
    return entries.map((entry, at) => (at >= start ? `${entry.item.itemId}*` : entry.item.itemId));
  };
  /** The key of the queue's entry of the item `itemId`. */
  const keyOf = (itemId: string) => store.queue.peek().find((entry) => entry.item.itemId === itemId)!.key;
  /** Plays the item `itemId` at the queue's end, its pictures known, as a Library play's are, so nothing reads them. */
  const play = (itemId: string) => playKnown(store, itemId);
  /** Answers the last look-ahead asked for with the items `itemIds`. */
  const answerAll = (...itemIds: string[]) => asked.at(-1)!.answer(itemIds);
  return { store, asked, recorded, reads, relayed, emit, dragging, restoringQueue, queue, keyOf, play, answerAll, stop };
}

/** Plays the item `itemId` in `store` at the queue's end, with pictures as a Library play knows them. */
function playKnown(store: ReturnType<typeof createAppStore>, itemId: string): void {
  store.playItem(playing(itemId), "end", { thumbnailVersion: null, hasThumbnail: false, poster: null });
}

describe("picking ahead", () => {
  it("fills the queue to Pick ahead's count after the playing entry in one request, each pick entering once its pictures are read", async () => {
    const page = setup({ holdReads: true });
    page.play("a");
    await settle();
    // Asked for as the page started, with nothing queued yet.
    expect(page.asked.map((asked) => asked.body)).toEqual([{ ...currentRandomCycleRequest(page.store), queueItemIds: [], count: 3, waitingPicks: 0 }]);

    await page.asked[0]!.answer(["p", "q", "r"], { picked: 3, eligible: 9, remaining: 6 });
    // The first pick waits for its pictures, and nothing more is asked for meanwhile.
    expect([page.queue(), page.reads.map((read) => read.itemIds), page.asked.length]).toEqual([["a"], [["p"]], 1]);
    expect(page.store.randomCycle.peek()).toEqual({ picked: 3, eligible: 9, remaining: 6 });
    page.reads[0]!.release();
    await settle();
    expect(page.queue()).toEqual(["a", "p*"]);
    expect(page.store.queue.peek()[1]).toMatchObject({ hasThumbnail: true, thumbnailSize: { width: 640, height: 360 } });

    page.reads[1]!.release();
    await settle();
    page.reads[2]!.release();
    await settle();
    expect([page.queue(), page.asked.length]).toEqual([["a", "p*", "q*", "r*"], 1]);
  });

  it("counts from the playing entry, asking with the queue's items and how many are picks, and a pick that plays makes room for one more", async () => {
    const page = setup();
    page.play("a");
    page.store.addToQueue([{ item: playing("b"), thumbnailVersion: null }], "end");
    await settle();
    // Asked for as the page started, the picks enter only while the queue wants them.
    await page.answerAll("p", "q", "r");
    expect([page.queue(), page.asked.length]).toEqual([["a", "b", "p*", "q*"], 1]);

    page.store.stepQueue(1);
    await settle();
    expect(page.asked[1]!.body).toEqual({ ...currentRandomCycleRequest(page.store), queueItemIds: ["a", "b", "p", "q"], count: 1, waitingPicks: 2 });
    await page.answerAll("r");
    expect(page.queue()).toEqual(["a", "b", "p*", "q*", "r*"]);
    page.store.stepQueue(1);
    await settle();
    expect([page.queue(), page.store.queueIndex.peek(), page.asked.length]).toEqual([["a", "b", "p", "q*", "r*"], 2, 3]);
    await page.answerAll("s");
    expect([page.queue(), page.asked.length]).toEqual([["a", "b", "p", "q*", "r*", "s*"], 3]);
  });

  it("takes a pick's pictures from an entry of its item the queue holds, with no read", async () => {
    const page = setup({ pickAhead: 1 });
    page.store.addToQueue(
      [{ item: playing("p"), thumbnailVersion: "v-p", hasThumbnail: true, thumbnailSize: { width: 300, height: 400 }, poster: null }],
      "end"
    );
    page.store.addToQueue([{ item: playing("a"), thumbnailVersion: null, hasThumbnail: false, poster: null }], "end");
    page.store.playEntry(page.store.queue.peek()[1]!.key);
    await settle();
    await page.answerAll("p");
    expect(page.queue()).toEqual(["p", "a", "p*"]);
    expect(page.reads).toEqual([]);
    expect(page.store.queue.peek()[2]).toMatchObject({ thumbnailSize: { width: 300, height: 400 } });
  });

  it("fills with nothing playing, from the queue's start while it counts as not started, keeping its picks through Stop", async () => {
    const page = setup({ pickAhead: 2 });
    await page.answerAll("p", "q");
    expect([page.queue(), page.store.current.peek(), page.asked.length]).toEqual([["p*", "q*"], null, 1]);

    // Play starts the first pick, which becomes ordinary, and one more fills.
    page.store.stepQueue(1);
    await settle();
    await page.answerAll("r");
    expect(page.queue()).toEqual(["p", "q*", "r*"]);

    // Stop forgets the place, so the picks count from the queue's start, and none more fill.
    page.store.stopPlaying(true);
    await settle();
    expect([page.queue(), page.asked.length]).toEqual([["p", "q*", "r*"], 2]);
  });

  it("adds nothing while a reload's queue waits to be restored, and fills once it has come back", async () => {
    const page = setup({ pickAhead: 2, restoring: true });
    await settle();
    expect(page.asked).toHaveLength(0);

    page.store.restoreQueue([{ item: playing("a"), thumbnailVersion: null }], 0, 0);
    page.restoringQueue.value = false;
    await settle();
    await page.answerAll("p", "q");
    expect(page.queue()).toEqual(["a", "p*", "q*"]);
  });

  it("drops an answer on its way and picks again with the new body when the filter, the options, or the profile change, dropping every pick", async () => {
    const page = setup({ pickAhead: 2 });
    page.play("a");
    await settle();
    // One pick of the two comes, so it asks for the other.
    await page.answerAll("p");
    const before = page.asked[1]!;
    expect(before.body).toMatchObject({ count: 1, waitingPicks: 1 });

    page.store.appliedFilter.value = { ...createDefaultFilterState(), onlyNeverPlayed: true };
    await settle();
    expect(page.queue()).toEqual(["a"]);
    await before.answer(["stale"]);
    expect(page.queue()).toEqual(["a"]);
    expect(page.asked).toHaveLength(3);
    expect(page.asked[2]!.body).toEqual({ ...currentRandomCycleRequest(page.store), queueItemIds: ["a"], count: 2, waitingPicks: 0 });
    expect(page.asked[2]!.body.filterState).not.toEqual(before.body.filterState);
    await page.answerAll("x", "y");
    expect(page.queue()).toEqual(["a", "x*", "y*"]);
  });

  it("picks nothing again when the filter is applied again unchanged", async () => {
    const page = setup({ pickAhead: 1 });
    page.play("a");
    await settle();
    await page.answerAll("p");

    page.store.appliedFilter.value = { ...page.store.appliedFilter.peek() };
    await settle();
    expect([page.queue(), page.asked.length]).toEqual([["a", "p*"], 1]);
  });

  it("drops an answer on its way once the queue is replaced, as Clear queue or a playlist's Play does", async () => {
    const page = setup({ pickAhead: 1 });
    page.play("a");
    await settle();
    page.store.replaceQueue([{ item: playing("b"), thumbnailVersion: null }]);
    await page.asked[0]!.answer(["stale"]);
    expect(page.queue()).toEqual(["b"]);
    await page.answerAll("p");
    expect(page.queue()).toEqual(["b", "p*"]);
  });

  it("drops every pick as Autoplay goes off, Repeat all goes on, or Pick ahead goes to 0, with an answer on its way, and fills again once they allow", async () => {
    const page = setup({ pickAhead: 2 });
    page.play("a");
    await settle();
    await page.answerAll("p");

    page.store.setAutoplay(false);
    await page.asked[1]!.answer(["stale"]);
    expect([page.queue(), page.asked.length]).toEqual([["a"], 2]);
    page.store.setAutoplay(true);
    await settle();
    await page.answerAll("q", "r");
    expect(page.queue()).toEqual(["a", "q*", "r*"]);

    page.store.setRepeat("all");
    await settle();
    expect([page.queue(), page.asked.length]).toEqual([["a"], 3]);
    page.store.setRepeat("one");
    await settle();
    await page.answerAll("s", "t");
    expect(page.queue()).toEqual(["a", "s*", "t*"]);

    page.store.setPickAhead(0);
    await settle();
    expect([page.queue(), page.asked.length, page.recorded.length]).toEqual([["a"], 4, 0]);
  });

  it("follows the device's own Repeat, so with one ordinary entry and picks after it, Repeat counts it alone and the picks stay", async () => {
    const page = setup({ pickAhead: 2 });
    page.play("a");
    await settle();
    await page.answerAll("p", "q");
    expect(page.store.repeatStates.peek()).toEqual(["off", "one"]);

    page.store.setRepeat("one");
    await settle();
    expect([page.queue(), page.store.repeatInEffect.peek()]).toEqual([["a", "p*", "q*"], "one"]);
  });

  it("trims picks from the tail's end as Pick ahead is lowered, and fills more as it's raised", async () => {
    const page = setup({ pickAhead: 3 });
    page.play("a");
    page.store.addToQueue([{ item: playing("b"), thumbnailVersion: null }], "end");
    await settle();
    await page.answerAll("p", "q");
    expect(page.queue()).toEqual(["a", "b", "p*", "q*"]);

    page.store.setPickAhead(2);
    await settle();
    expect(page.queue()).toEqual(["a", "b", "p*"]);
    page.store.setPickAhead(4);
    await settle();
    await page.answerAll("r", "s");
    expect([page.queue(), page.asked.length, page.recorded.length]).toEqual([["a", "b", "p*", "r*", "s*"], 2, 0]);
  });

  it("stops on a look-ahead that fails, writing its line, until the next change, or the server's ready or resync", async () => {
    const page = setup({ pickAhead: 2 });
    page.play("a");
    await settle();
    await page.asked[0]!.fail(new HttpStatusError(500));
    expect([page.relayed, page.asked.length]).toEqual([["queue=pick-ahead-failed status=500"], 1]);

    page.emit("resyncRequired");
    await settle();
    await page.asked[1]!.fail(new TypeError("Failed to fetch"));
    expect(page.relayed.at(-1)).toBe("queue=pick-ahead-failed error=TypeError");
    page.store.addToQueue([{ item: playing("b"), thumbnailVersion: null }], "end");
    await settle();
    expect(page.asked).toHaveLength(3);
    await page.answerAll("p");
    expect(page.queue()).toEqual(["a", "b", "p*"]);
  });

  it("stops on a look-ahead the server doesn't answer in time, writing its line", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const page = setup({ pickAhead: 1 });
    page.play("a");
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(PLAYBACK_REQUEST_TIMEOUT_MS);
    expect([page.relayed, page.asked.length]).toEqual([[`queue=pick-ahead-failed error=timeout timeoutMs=${PLAYBACK_REQUEST_TIMEOUT_MS}`], 1]);
  });

  it("stops quietly on a look-ahead that asks for pairing, until the server is ready again", async () => {
    const page = setup({ pickAhead: 1 });
    page.play("a");
    await settle();
    await page.asked[0]!.fail(new UnauthorizedError());
    expect([page.relayed, page.asked.length]).toEqual([[], 1]);
    page.emit("serverReady");
    await settle();
    expect(page.asked).toHaveLength(2);
  });

  it("stops when nothing is eligible, writing its line, until the cycle body or what the profile shows changes, the library changes, or the server's ready or resync", async () => {
    const page = setup({ pickAhead: 2, profile: KIDS_PROFILE });
    page.play("a");
    await settle();
    await page.asked[0]!.answer([], { picked: 0, eligible: 0, remaining: 0 });
    expect([page.relayed, page.asked.length, page.store.randomCycle.peek()]).toEqual([["queue=pick-ahead-none"], 1, { picked: 0, eligible: 0, remaining: 0 }]);

    page.store.addToQueue([{ item: playing("b"), thumbnailVersion: null }], "end");
    await settle();
    expect(page.asked).toHaveLength(1);
    const restarts: [string, () => void][] = [
      ...["serverReady", "resyncRequired", "refreshCompleted", "sourceAdded", "sourceUpdated", "sourceStateChanged"].map(
        (event): [string, () => void] => [event, () => page.emit(event)]
      ),
      ["profile view", () => page.store.takeProfiles([MAIN_PROFILE, { ...KIDS_PROFILE, hiddenTagIds: ["tag-1"] }])],
      ["filter", () => (page.store.appliedFilter.value = { ...createDefaultFilterState(), onlyNeverPlayed: true })]
    ];
    const asked: Record<string, number> = {};
    for (const [name, restart] of restarts) {
      restart();
      await settle();
      asked[name] = page.asked.length;
      await page.asked.at(-1)!.answer([], { picked: 0, eligible: 0, remaining: 0 });
    }
    expect(asked).toEqual(Object.fromEntries(restarts.map(([name], at) => [name, at + 2])));
  });

  it("drops every pick and picks again as what the active profile shows changes, dropping an answer on its way", async () => {
    const page = setup({ pickAhead: 2, profile: KIDS_PROFILE });
    page.play("a");
    await settle();
    await page.answerAll("p", "q");
    expect(page.queue()).toEqual(["a", "p*", "q*"]);

    page.store.takeProfiles([MAIN_PROFILE, { ...KIDS_PROFILE, hiddenTagIds: ["tag-1"] }]);
    await settle();
    expect([page.queue(), page.asked.length]).toEqual([["a"], 2]);
    page.store.takeProfiles([MAIN_PROFILE, KIDS_PROFILE]);
    await settle();
    await page.asked[1]!.answer(["r", "s"]);
    expect([page.queue(), page.asked.length]).toEqual([["a"], 3]);
    await page.answerAll("t", "u");
    expect(page.queue()).toEqual(["a", "t*", "u*"]);
  });

  it("asks for nothing while a tile drags over the queue's grid, and picks that answer meanwhile enter once the drag ends", async () => {
    const page = setup({ pickAhead: 2 });
    page.play("a");
    await settle();
    page.dragging.value = true;
    await page.answerAll("p", "q");
    expect([page.queue(), page.asked.length]).toEqual([["a"], 1]);

    page.dragging.value = false;
    await settle();
    expect([page.queue(), page.asked.length]).toEqual([["a", "p*", "q*"], 1]);
    page.dragging.value = true;
    page.store.removeFromQueue([page.keyOf("p")]);
    await settle();
    expect([page.queue(), page.asked.length]).toEqual([["a", "q*"], 1]);
    page.dragging.value = false;
    await settle();
    await page.answerAll("r");
    expect(page.queue()).toEqual(["a", "q*", "r*"]);
  });

  it("counts the picks that join the queue with one record a change, in queue order, taking the cycle it answers, and none that leave it", async () => {
    const page = setup({ pickAhead: 3 });
    page.play("a");
    await settle();
    await page.answerAll("p", "q", "r");

    // A tap on the last pick plays it in place, so the picks before it join with it.
    page.store.playEntry(page.keyOf("r"));
    await settle();
    expect(page.recorded.map((recorded) => recorded.body)).toEqual([{ ...currentRandomCycleRequest(page.store), itemIds: ["p", "q", "r"] }]);
    await page.recorded[0]!.answer({ picked: 5, eligible: 9, remaining: 4 });
    expect(page.store.randomCycle.peek()).toEqual({ picked: 5, eligible: 9, remaining: 4 });

    await page.answerAll("s", "t", "u");
    page.store.removeFromQueue([page.keyOf("s")]);
    page.store.setPickAhead(1);
    await settle();
    expect([page.queue(), page.recorded.length]).toEqual([["a", "p", "q", "r", "t*"], 1]);
    page.store.requeueEntries([page.keyOf("t")], "next");
    await settle();
    expect(page.recorded.map((recorded) => recorded.body.itemIds)).toEqual([["p", "q", "r"], ["t"]]);
  });

  it("writes a record that fails, and sends it no more, so its picks go uncounted, quietly for one that asks for pairing", async () => {
    const page = setup({ pickAhead: 1 });
    page.play("a");
    await settle();
    await page.answerAll("p");
    page.store.stepQueue(1);
    await settle();
    await page.recorded[0]!.fail(new HttpStatusError(500));
    expect([page.relayed, page.recorded.length]).toEqual([["queue=pick-record-failed status=500"], 1]);

    await page.answerAll("q");
    page.store.stepQueue(1);
    await settle();
    await page.recorded[1]!.fail(new UnauthorizedError());
    expect([page.relayed, page.recorded.length, page.queue()]).toEqual([["queue=pick-record-failed status=500"], 2, ["a", "p", "q"]]);
  });

  it("drops the picks of the files another pick or record on the active profile names, and fills again, but not for another profile", async () => {
    const page = setup({ pickAhead: 3 });
    page.play("a");
    page.store.addToQueue([{ item: playing("b"), thumbnailVersion: null }], "end");
    await settle();
    await page.answerAll("p", "q");

    page.emit("randomCycleChanged", { profileId: "another-profile", itemIds: ["p"] });
    await settle();
    expect([page.queue(), page.asked.length]).toEqual([["a", "b", "p*", "q*"], 1]);
    // The ordinary entries of the files it names stay: only picks go.
    page.emit("randomCycleChanged", { profileId: page.store.activeProfileId.peek(), itemIds: ["p", "a", "b"] });
    await settle();
    expect([page.queue(), page.asked.length]).toEqual([["a", "b", "q*"], 2]);
    await page.answerAll("r");
    expect(page.queue()).toEqual(["a", "b", "q*", "r*"]);
  });

  it("leaves out a file the active profile counts elsewhere while its answer's picks are still entering, and asks for one more", async () => {
    const page = setup({ pickAhead: 3, holdReads: true });
    page.play("a");
    await settle();
    await page.answerAll("p", "q", "r");
    page.emit("randomCycleChanged", { profileId: page.store.activeProfileId.peek(), itemIds: ["q"] });
    for (let turn = 0; turn < 3; turn++) {
      page.reads.forEach((read) => read.release());
      await settle();
    }
    expect([page.queue(), page.asked.length, page.asked[1]?.body.count]).toEqual([["a", "p*", "r*"], 2, 1]);
  });
});
