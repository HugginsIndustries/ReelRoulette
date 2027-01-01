/**
 * Sends the log API's entries to the server, one at a time and in order, so slow log requests never take up the
 * browser's connections to the server. Entries wait in memory only, so what can't be sent goes with the page.
 */

import { withTimeout } from "../api/serverRequest";
import type { ClientLogRequest } from "./log";

/** The most entries that wait, the one being sent included. Once it's full, new ones are dropped, which keeps a problem's start. */
export const LOG_QUEUE_MAX = 200;

/** How long an entry's request waits for its answer before it's cancelled, in milliseconds. */
export const LOG_SEND_TIMEOUT_MS = 10_000;

/**
 * The waits between an entry's tries, in milliseconds, each after one that failed while the server could be reached: a
 * 5xx, or no answer in time. An entry gets one try more than there are waits, and is then dropped.
 */
export const LOG_RETRY_WAITS_MS = [1_000, 2_000, 4_000, 8_000] as const;

/** What a proxy, such as `tailscale serve`, answers for a server it can't reach. The server itself sends neither. */
const PROXY_UNREACHABLE_STATUSES: readonly number[] = [502, 504];

/**
 * While the server can't be reached, the next try comes after the first of these at the latest, in milliseconds, and each
 * after that after twice as long, up to the second. Usually another request's answer brings it sooner.
 */
export const LOG_UNREACHABLE_WAIT_MS = 5_000;
export const LOG_UNREACHABLE_WAIT_MAX_MS = 60_000;

/**
 * The most bytes of entries sent as the page goes. A page's unfinished `keepalive` requests share 64 KiB of bodies, and
 * one past that fails (https://fetch.spec.whatwg.org/#http-network-or-cache-fetch), so this leaves room for the other
 * saves a page sends as it goes, such as a video's place.
 */
export const LOG_PAGE_GOES_MAX_BYTES = 60 * 1024;

export interface LogRelay {
  /** Queues an entry, timed now. The promise settles once the entry is sent or dropped, and never rejects. */
  add(entry: ClientLogRequest): Promise<void>;
  /**
   * The server answered another request, so it can be reached: entries waiting for that go now, and a try on its way that
   * gets no answer in time has failed by itself, rather than with the connection.
   */
  serverAnswered(): void;
  /** The page goes: sends what waits at once, as far as `LOG_PAGE_GOES_MAX_BYTES` allows. */
  pageGoes(): void;
  /** Drops what waits and takes no more, as the app unmounts. */
  stop(): void;
}

interface WaitingEntry {
  entry: ClientLogRequest;
  /** The tries that failed while the server could be reached. */
  failedTries: number;
  /** How many dropped entries it counts for if it's dropped: itself, or those a count of dropped entries names. */
  countsFor: number;
  settled: () => void;
}

/**
 * `send` posts an entry with `keepalive`, so one on its way as the page goes still arrives and needn't be sent again. An
 * entry is written twice only when the server took it but its answer never arrived, as when the connection drops then.
 */
export function createLogRelay(send: (entry: ClientLogRequest, signal?: AbortSignal) => Promise<Response>): LogRelay {
  /** The entries in order. The first is the one being sent or tried again. */
  let waiting: WaitingEntry[] = [];
  let state: "idle" | "sending" | "retrying" | "unreachable" = "idle";
  let timer: ReturnType<typeof setTimeout> | undefined;
  let unreachableWaitMs = LOG_UNREACHABLE_WAIT_MS;
  /** The server answered another request since the try on its way was sent. */
  let answeredMeanwhile = false;
  /** The entries dropped that no entry has reported yet. */
  let dropped = 0;
  let stopped = false;

  function sendAfter(waitMs: number, why: "retrying" | "unreachable"): void {
    state = why;
    timer = setTimeout(() => void sendFirst(), waitMs);
  }

  async function sendFirst(): Promise<void> {
    clearTimeout(timer);
    state = "sending";
    answeredMeanwhile = false;
    const first = waiting[0]!;
    const outcome = await withTimeout(async (signal) => send(first.entry, signal), LOG_SEND_TIMEOUT_MS);
    if (stopped) {
      return;
    }
    const unreachable =
      outcome.kind === "failed" ||
      (outcome.kind === "timedOut" && !answeredMeanwhile) ||
      (outcome.kind === "answered" && PROXY_UNREACHABLE_STATUSES.includes(outcome.value.status));
    if (unreachable) {
      // The server came back during the try, so the next one is soon, though not at once, as the log's route alone may fail.
      if (answeredMeanwhile) {
        unreachableWaitMs = LOG_UNREACHABLE_WAIT_MS;
      }
      sendAfter(unreachableWaitMs, "unreachable");
      unreachableWaitMs = Math.min(unreachableWaitMs * 2, LOG_UNREACHABLE_WAIT_MAX_MS);
      return;
    }
    unreachableWaitMs = LOG_UNREACHABLE_WAIT_MS;
    const serverFailed = outcome.kind !== "answered" || outcome.value.status >= 500;
    if (serverFailed) {
      const waitMs = LOG_RETRY_WAITS_MS[first.failedTries];
      first.failedTries += 1;
      if (waitMs !== undefined) {
        sendAfter(waitMs, "retrying");
        return;
      }
      dropped += first.countsFor;
    }
    waiting.shift();
    first.settled();
    // After the entries that waited, so one entry counts everything dropped.
    if (!serverFailed && waiting.length === 0 && dropped > 0) {
      waiting.push({ entry: droppedEntry(dropped), failedTries: 0, countsFor: dropped, settled: () => {} });
      dropped = 0;
    }
    if (waiting.length > 0) {
      void sendFirst();
    } else {
      state = "idle";
    }
  }

  return {
    add(entry) {
      if (stopped) {
        return Promise.resolve();
      }
      if (waiting.length >= LOG_QUEUE_MAX) {
        dropped += 1;
        return Promise.resolve();
      }
      return new Promise((settled) => {
        waiting.push({ entry: timed(entry), failedTries: 0, countsFor: 1, settled });
        if (state === "idle") {
          void sendFirst();
        }
      });
    },

    serverAnswered() {
      answeredMeanwhile = true;
      if (state === "unreachable") {
        void sendFirst();
      }
    },

    pageGoes() {
      // The one being sent outlasts the page by itself. Should the page come back, it goes on from there.
      const sending = state === "sending" ? waiting.slice(0, 1) : [];
      const leaving = waiting.slice(sending.length);
      waiting = sending;
      if (state !== "sending") {
        clearTimeout(timer);
        state = "idle";
      }
      let bytes = sending.reduce((sum, { entry }) => sum + bodyBytes(entry), 0);
      // The count goes first, so it's among those that fit.
      const entries = [...(dropped > 0 ? [droppedEntry(dropped)] : []), ...leaving.map(({ entry }) => entry)];
      dropped = 0;
      for (const entry of entries) {
        bytes += bodyBytes(entry);
        if (bytes > LOG_PAGE_GOES_MAX_BYTES) {
          break;
        }
        void send(entry).catch(() => {});
      }
      leaving.forEach(({ settled }) => settled());
    },

    stop() {
      stopped = true;
      clearTimeout(timer);
      waiting.splice(0).forEach(({ settled }) => settled());
    }
  };
}

function timed(entry: ClientLogRequest): ClientLogRequest {
  return { ...entry, clientTs: new Date().toISOString() };
}

function droppedEntry(count: number): ClientLogRequest {
  return timed({
    lvl: "warn",
    svc: "webui",
    comp: "web.app",
    op: "RelayLog",
    msg: "Dropped log entries that couldn't be sent.",
    data: { count }
  });
}

function bodyBytes(entry: ClientLogRequest): number {
  return new TextEncoder().encode(JSON.stringify(entry)).length;
}
