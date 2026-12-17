import { computed, effect, signal, untracked, type ReadonlySignal } from "@preact/signals";
import { UnauthorizedError } from "../api/serverRequest";
import { failureLine } from "../logging/relayLogLines";
import {
  currentRandomCycleRequest,
  currentRandomPickRequest,
  sendPicksAhead,
  type PicksAheadOutcome,
  type PicksAheadSend,
  type RandomAheadRequest
} from "../playback/randomPick";
import type { AppApi } from "../state/appApi";
import type { AppStore } from "../state/appStore";
import type { ServerConnection } from "../state/serverConnection";
import type { QueuedItems } from "./queuedItems";

export interface PickAheadOptions {
  store: Pick<
    AppStore,
    | "queue"
    | "queueIndex"
    | "queuePicks"
    | "ordinaryUnplayed"
    | "autoplay"
    | "repeat"
    | "pickAhead"
    | "pickRoom"
    | "noLibrary"
    | "profileReady"
    | "appliedFilter"
    | "randomOptions"
    | "activeProfileId"
    | "randomCycle"
    | "addPicks"
    | "trimPicks"
    | "dropPicks"
    | "on"
  >;
  api: Pick<AppApi, "postJson">;
  connection: Pick<ServerConnection, "on">;
  /** Reads each pick's pictures before it enters the tail. */
  queuedItems: Pick<QueuedItems, "picturesFor">;
  /** Whether a tile drags over the queue's grid, which holds still under it, so no pick enters until it ends. */
  dragging: ReadonlySignal<boolean>;
  /** Whether a reload's kept queue waits to be restored, which applies only to an empty queue, so no pick enters first. */
  restoringQueue: ReadonlySignal<boolean>;
  /** Writes a line to `last.log`. */
  relay(level: string, message: string): void;
}

/** What stops filling: a pick that failed, until the next change, or none eligible, until files may have become eligible. */
type Stopped = "failed" | "none" | null;

/**
 * Fills the queue's end with picks ahead of time, as Picks fill the queue ahead says, and drops them as it says.
 * - It wants Pick ahead's count less the entries after the playing one, within the room for picks, while Autoplay and
 *   Repeat, the device's own rather than the Repeat in effect, let picks fill: Autoplay on and Repeat all off. With nothing
 *   playing, it counts from the entry last played, or the queue's start once it counts as not started, so the picks
 *   preview what a random pick would be. It wants none while a tile drags over the queue's grid, a reload's queue waits
 *   to be restored, the server hasn't been ready with a library, or the page doesn't hold the profile's values.
 * - It asks the server for the picks it wants in one `POST /api/random/ahead`, with the body a random pick sends, the
 *   queue's items, which the picks avoid, and how many of them are picks, which the spreads count, and takes the profile's
 *   cycle numbers from the answer, which picks ahead leave as they were. It reads each pick's pictures before it enters
 *   the tail, in order, so its tile shows at its shape. It never holds the player's Loading….
 * - Picks that join the queue, as the store's `picksJoined` says, go to `POST /api/random/record` in one request, so
 *   they count in the profile's shuffle cycle, as A pick counts when it joins the queue says, and the store takes the
 *   cycle numbers it answers. One that fails writes `queue=pick-record-failed` and isn't sent again, so those picks go
 *   uncounted.
 * - Another pick or record on the active profile, as `randomCycleChanged` names its files, drops the picks of those
 *   files, and filling picks again, so two devices don't both play one. A pick of one of them still entering is left out.
 * - Autoplay going off, Repeat all going on, or Pick ahead set to 0 drops every pick, and lowering Pick ahead trims picks
 *   from the tail's end. A new cycle body, as a filter, preset, randomization option, or profile change makes, and a
 *   change to what the active profile shows, its sources or the tags and categories it hides, drop every pick and pick
 *   again. Each of these, a profile switch, and the queue replaced as a whole drop an answer on its way.
 * - A pick that fails writes `queue=pick-ahead-failed` and fills nothing more until the next change to what it wants, or
 *   the server's ready or resync; none eligible writes `queue=pick-ahead-none` and fills nothing more until files may
 *   have become eligible: the cycle body or what the profile shows changes, a refresh finishes, a source is added,
 *   changed, or turned on, or the server's ready or resync; one the server refuses for pairing stops as a failure does,
 *   without a line, since the pairing prompt says it.
 * Returns the function that stops it.
 */
export function followPickAhead(options: PickAheadOptions): () => void {
  const { store, api, connection, queuedItems, dragging, restoringQueue, relay } = options;
  const send: PicksAheadSend = (body, abort) => api.postJson("/api/random/ahead", body, { signal: abort });
  /** The server has been ready with a library since the page loaded, so a pick can be asked for. */
  const serverReady = signal(false);
  /** Counts what drops an answer on its way, whose picks enter only while it's unchanged since they were asked for. */
  let generation = 0;
  /** Counts the profile switches, so cycle numbers that answer after one are dropped. */
  let profileSwitches = 0;
  let filling = false;
  /**
   * The files the active profile counted elsewhere since the picks being asked for or entering were asked for, which
   * none of them may be, or null while no fill is under way.
   */
  let countedMeanwhile: Set<string> | null = null;
  let halted: Stopped = null;
  let stopped = false;

  /** Picks fill: Autoplay on and Repeat all off, on this device, and Pick ahead above 0. */
  const fills = computed(() => store.autoplay.value && store.repeat.value !== "all" && store.pickAhead.value > 0);

  /** How many picks it wants now, as `followPickAhead` says, but for a drag under way, which only holds them. */
  const wanted = computed(() => {
    if (!fills.value || restoringQueue.value || !serverReady.value || store.noLibrary.value || !store.profileReady.value) {
      return 0;
    }
    // With nothing playing, from the entry last played, or the queue's start once it counts as not started.
    const after = store.queue.value.length - store.queueIndex.value - 1;
    return Math.max(0, Math.min(store.pickAhead.value - after, store.pickRoom.value));
  });

  /** The cycle body as it is now, what the picks keep to, which a change drops the picks for, as JSON. */
  const cycleBody = computed(() => {
    store.appliedFilter.value;
    store.randomOptions.value;
    store.activeProfileId.value;
    return JSON.stringify(currentRandomCycleRequest(store));
  });

  /** Drops an answer on its way. */
  function dropAnswer(): void {
    generation += 1;
  }

  /** Lets a stop on none eligible go, since files may have become eligible, and fills. */
  function eligibleMayChange(): void {
    if (halted === "none") {
      halted = null;
    }
    fill();
  }

  /** Drops every pick, and an answer on its way, and picks again, since what the picks keep to changed. */
  function pickAgain(): void {
    dropAnswer();
    store.trimPicks(0);
    eligibleMayChange();
  }

  /** Whether it asks for picks now. */
  function asks(): boolean {
    return !stopped && halted === null && !dragging.peek() && wanted.peek() > 0;
  }

  /** Starts filling, unless it's filling already or wants nothing. */
  function fill(): void {
    if (!filling && asks()) {
      void fillLoop();
    }
  }

  async function fillLoop(): Promise<void> {
    filling = true;
    try {
      while (asks()) {
        const asked = generation;
        const switches = profileSwitches;
        const counted = new Set<string>();
        countedMeanwhile = counted;
        const body: RandomAheadRequest = {
          ...currentRandomPickRequest(store),
          count: wanted.peek(),
          waitingPicks: store.queuePicks.peek()
        };
        const outcome = await sendPicksAhead(send, body);
        if (stopped) {
          return;
        }
        // The cycle is the one of the profile the picks were asked for in.
        if ((outcome.kind === "picked" || outcome.kind === "none") && switches === profileSwitches) {
          store.randomCycle.value = outcome.cycle;
        }
        if (asked !== generation) {
          continue;
        }
        if (outcome.kind !== "picked") {
          halt(outcome);
          return;
        }
        for (const item of outcome.items) {
          const pictures = await queuedItems.picturesFor(item.itemId);
          await dragEnded();
          // Each enters only while nothing dropped it, and the queue still wants it, unless it's been counted elsewhere.
          if (stopped || asked !== generation || wanted.peek() <= 0) {
            break;
          }
          if (!counted.has(item.itemId)) {
            store.addPicks([{ item, thumbnailVersion: null, ...pictures }]);
          }
        }
      }
    } finally {
      filling = false;
      countedMeanwhile = null;
    }
  }

  /** Stops filling on an answer that brought no pick, as `followPickAhead` says. */
  function halt(outcome: Exclude<PicksAheadOutcome, { kind: "picked" }>): void {
    switch (outcome.kind) {
      case "none":
        halted = "none";
        relay("info", "queue=pick-ahead-none");
        return;
      case "timedOut":
        halted = "failed";
        relay("warn", `queue=pick-ahead-failed error=timeout timeoutMs=${outcome.timeoutMs}`);
        return;
      case "failed":
        halted = "failed";
        relay("warn", failureLine("queue=pick-ahead-failed", outcome.error));
        return;
      case "unauthorized":
        halted = "failed";
        return;
    }
  }

  /** Resolves once no tile drags over the queue's grid. */
  function dragEnded(): Promise<void> {
    if (!dragging.peek()) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      const dispose = dragging.subscribe((on) => {
        if (!on) {
          queueMicrotask(() => dispose());
          resolve();
        }
      });
    });
  }

  /** Fills again after any stop, as the server's ready or a resync lets it, since the library may have changed too. */
  function retry(): void {
    halted = null;
    fill();
  }

  /** Counts the picks that joined the queue in the profile's shuffle cycle, as `followPickAhead` says. */
  async function record(itemIds: string[]): Promise<void> {
    const switches = profileSwitches;
    try {
      const cycle = await api.postJson("/api/random/record", { ...currentRandomCycleRequest(store), itemIds });
      if (!stopped && switches === profileSwitches) {
        store.randomCycle.value = cycle;
      }
    } catch (error) {
      // A 401's pairing prompt says it.
      if (!(error instanceof UnauthorizedError)) {
        relay("warn", failureLine("queue=pick-record-failed", error));
      }
    }
  }

  store.on("queueReplaced", dropAnswer);
  store.on("picksJoined", (entries) => void record(entries.map((entry) => entry.item.itemId)));
  store.on("profileSwitched", () => {
    profileSwitches += 1;
    dropAnswer();
  });
  // What the active profile shows, its sources or the tags and categories it hides, is what the picks keep to too.
  store.on("profileViewChanged", pickAgain);
  connection.on("serverReady", () => {
    serverReady.value = true;
    retry();
  });
  connection.on("resyncRequired", retry);
  // A finished refresh, or a source added, changed, or turned on, can bring eligible files.
  for (const event of ["refreshCompleted", "sourceAdded", "sourceUpdated", "sourceStateChanged"] as const) {
    connection.on(event, eligibleMayChange);
  }
  connection.on("randomCycleChanged", (payload) => {
    if (!stopped && payload.profileId === store.activeProfileId.peek() && payload.itemIds.length > 0) {
      store.dropPicks(payload.itemIds);
      payload.itemIds.forEach((itemId) => countedMeanwhile?.add(itemId));
    }
  });

  let shownCount = store.pickAhead.peek();
  let shownBody: string | null = null;
  const disposers = [
    // Autoplay going off, Repeat all going on, or Pick ahead set to 0 drops every pick.
    effect(() => {
      if (!fills.value) {
        untracked(() => {
          dropAnswer();
          store.trimPicks(0);
        });
      }
    }),
    // Lowering Pick ahead trims picks from the tail's end, down to its count after the playing entry's ordinary ones.
    store.pickAhead.subscribe((count) => {
      const lowered = count < shownCount;
      shownCount = count;
      if (lowered) {
        dropAnswer();
        store.trimPicks(Math.max(0, count - store.ordinaryUnplayed.peek()));
      }
    }),
    // A new cycle body drops every pick and picks again. It's followed once the page holds the profile's values, so the
    // picks a reload brings back stay as those values are read.
    effect(() => {
      const body = cycleBody.value;
      if (!store.profileReady.value) {
        return;
      }
      untracked(() => {
        const changed = shownBody !== null && body !== shownBody;
        shownBody = body;
        if (changed) {
          pickAgain();
        }
      });
    }),
    // A change to what it wants fills, after a failure too, and a drag ending lets it ask again.
    effect(() => {
      wanted.value;
      dragging.value;
      untracked(() => {
        if (halted === "failed") {
          halted = null;
        }
        fill();
      });
    })
  ];
  return () => {
    stopped = true;
    for (const dispose of disposers) {
      dispose();
    }
  };
}
