import { serializeFilterStateForApi, type FilterState } from "../filter/filterStateModel";
import type { RouteResponse } from "../api/routes";
import { PLAYBACK_REQUEST_TIMEOUT_MS, UnauthorizedError, withTimeout } from "../api/serverRequest";
import { randomPickOptionsRequest, type RandomOptions } from "../random/randomOptions";
import type { AppStore, RandomCycle } from "../state/appStore";
import type { components } from "../types/openapi.generated";

type RandomPickResponse = RouteResponse<"/api/random", "post">;
type RandomAheadResponse = RouteResponse<"/api/random/ahead", "post">;
export type RandomCycleRequest = components["schemas"]["RandomCycleRequest"];
export type RandomPickRequest = components["schemas"]["RandomRequest"];
export type RandomAheadRequest = components["schemas"]["RandomAheadRequest"];
/** A picked item, as `POST /api/random` and `POST /api/random/ahead` answer it. */
export type PickedItem = NonNullable<RandomPickResponse["item"]>;

export interface RandomCycleInputs {
  appliedFilter: FilterState;
  /** The Randomization tab's options. */
  options: RandomOptions;
  /** The active profile, whose sources a pick keeps to and whose cycle it uses, or null for the default profile. */
  profileId: string | null;
}

/**
 * The body of `POST /api/random/cycle`, with the Randomization tab's options: what a pick and its cycle keep to, which
 * a pick's body, a look-ahead's, and a record's extend.
 */
export function randomCycleRequest(inputs: RandomCycleInputs): RandomCycleRequest {
  const body: RandomCycleRequest = {
    includeVideos: true,
    includePhotos: true,
    filterState: serializeFilterStateForApi(inputs.appliedFilter),
    options: randomPickOptionsRequest(inputs.options)
  };
  if (inputs.profileId !== null) {
    body.profileId = inputs.profileId;
  }
  return body;
}

/** The cycle body for the applied filter, the Randomization tab's options, and the active profile as they are now. */
export function currentRandomCycleRequest(
  store: Pick<AppStore, "appliedFilter" | "randomOptions" | "activeProfileId">
): RandomCycleRequest {
  return randomCycleRequest({
    appliedFilter: store.appliedFilter.peek(),
    options: store.randomOptions.peek(),
    profileId: store.activeProfileId.peek()
  });
}

/**
 * The pick body: the cycle body as `currentRandomCycleRequest` gives it, with the item of every entry in the queue, in
 * its order, which the pick avoids, as Random picks avoid the queue says.
 */
export function currentRandomPickRequest(
  store: Pick<AppStore, "appliedFilter" | "randomOptions" | "activeProfileId" | "queue">
): RandomPickRequest {
  return { ...currentRandomCycleRequest(store), queueItemIds: store.queue.peek().map((entry) => entry.item.itemId) };
}

/** What a pick or a look-ahead brought when it brought no pick. */
type NoPick =
  /** The server found nothing eligible for the filter, and its cycle numbers say so. */
  | { kind: "none"; cycle: RandomCycle }
  | { kind: "unauthorized" }
  /** The server refused it, with an `HttpStatusError`, or the request failed. */
  | { kind: "failed"; error: unknown }
  /** The server did not answer in time, and the request was cancelled. */
  | { kind: "timedOut"; timeoutMs: number };

export type RandomPickOutcome =
  /** The picked item, and the profile's Shuffle cycle numbers after the pick. */
  | { kind: "picked"; item: PickedItem; cycle: RandomCycle }
  | NoPick;

export type PicksAheadOutcome =
  /** The picks, in order, and the profile's Shuffle cycle numbers, which picks ahead leave as they were. */
  | { kind: "picked"; items: PickedItem[]; cycle: RandomCycle }
  | NoPick;

/**
 * Sends one body and reads its answer, as `api.postJson` does; the signal cancels it. A refusal throws an
 * `HttpStatusError`, a send that couldn't reach the server a `ServerUnreachableError`, so its message reads the same in
 * every browser, and a 401 an `UnauthorizedError` once it asks for pairing.
 */
export type RandomPickSend = (body: unknown, signal: AbortSignal) => Promise<RandomPickResponse>;

/** Sends one `POST /api/random/ahead` body, as `RandomPickSend` sends a pick's. */
export type PicksAheadSend = (body: unknown, signal: AbortSignal) => Promise<RandomAheadResponse>;

/**
 * Sends a random pick. A pick the server does not answer within the timeout is cancelled and resolves as timed out, and
 * its answer is never used, even when it arrives later.
 */
export function sendRandomPick(send: RandomPickSend, body: unknown, timeoutMs: number = PLAYBACK_REQUEST_TIMEOUT_MS): Promise<RandomPickOutcome> {
  return sendTimed(send, body, timeoutMs, ({ item, cycle }): RandomPickOutcome => (item ? { kind: "picked", item, cycle } : { kind: "none", cycle }));
}

/** Asks for picks ahead, timed out as `sendRandomPick` times out a pick. No picks reads as nothing eligible. */
export function sendPicksAhead(send: PicksAheadSend, body: unknown, timeoutMs: number = PLAYBACK_REQUEST_TIMEOUT_MS): Promise<PicksAheadOutcome> {
  return sendTimed(send, body, timeoutMs, ({ items, cycle }): PicksAheadOutcome => (items.length > 0 ? { kind: "picked", items, cycle } : { kind: "none", cycle }));
}

async function sendTimed<A, O>(
  send: (body: unknown, signal: AbortSignal) => Promise<A>,
  body: unknown,
  timeoutMs: number,
  read: (answer: A) => O
): Promise<O | NoPick> {
  const outcome = await withTimeout(async (signal): Promise<O | NoPick> => {
    try {
      return read(await send(body, signal));
    } catch (error) {
      // The send answers a 401 itself, as `api.request` does: it asks for pairing and throws.
      return error instanceof UnauthorizedError ? { kind: "unauthorized" } : { kind: "failed", error };
    }
  }, timeoutMs);
  switch (outcome.kind) {
    case "answered":
      return outcome.value;
    case "timedOut":
      return { kind: "timedOut", timeoutMs };
    case "failed":
      // The run answers every failure itself, so this only keeps the outcome whole.
      return { kind: "failed", error: outcome.error };
  }
}
