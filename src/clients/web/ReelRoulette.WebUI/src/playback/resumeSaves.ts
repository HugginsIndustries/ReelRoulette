import { timeLimitReason } from "../api/serverRequest";
import type { components } from "../types/openapi.generated";

type ResumePositionSaveRequest = components["schemas"]["ResumePositionSaveRequest"];

/** The media time between a playing video's throttled saves, in seconds. */
export const RESUME_SAVE_INTERVAL_SECONDS = 10;

/** How long a save waits for its answer before the next one goes, in milliseconds. */
export const RESUME_SAVE_TIMEOUT_MS = 10_000;

/** How a save goes: with `keepalive` as the page goes, and otherwise with a time limit's `signal`. */
export interface ResumeSaveSend {
  keepalive: boolean;
  signal?: AbortSignal;
}

/**
 * Saves where a video was left through `POST /api/resume/save`, for the server to keep by its resume settings: as the
 * video plays, throttled, and once as its place settles, which the server tells every device of.
 */
export interface ResumeSaves {
  /**
   * The video plays at `position`: saves it once it is `RESUME_SAVE_INTERVAL_SECONDS` of media time from the place last
   * saved, either way, so a seek saves at once. A video's first call saves nothing, as it starts where it was put.
   */
  played(itemId: string, position: number, duration: number): void;
  /**
   * The video's place settles, as when it pauses, ends, or is left, or the page goes: saves it now, with `keepalive` as
   * the page goes, unless the same place of the same video was the last one saved, it settled, and it isn't still waiting
   * to go.
   */
  settled(itemId: string, position: number, duration: number, keepalive?: boolean): void;
  /** The page goes: sends every place still waiting at once, with `keepalive`, so none is lost. */
  pageGoes(): void;
}

/**
 * `send` posts a save and settles once it's answered, failed or not: a missed save leaves the place before it, and the
 * next save follows. One save is on its way at a time, so saves reach the server in the order they were made, as a burst
 * of them, such as a drag of the scrub bar makes, would otherwise race. Each video's latest place waits for its turn,
 * settling if any place it replaced settled, and goes once the save before is answered, or once `RESUME_SAVE_TIMEOUT_MS`
 * passes without an answer, which aborts that save, so a stalled connection holds up nothing. A settle as the page goes
 * can't wait, so it goes at once, with `keepalive`, in place of that video's waiting place, and so does every other place
 * still waiting.
 */
export function createResumeSaves(send: (save: ResumePositionSaveRequest, how: ResumeSaveSend) => Promise<unknown>): ResumeSaves {
  let last: { itemId: string; position: number; settled: boolean } | null = null;
  let sending = false;
  const waiting: ResumePositionSaveRequest[] = [];

  /** Takes the waiting place of `itemId` out of the queue, answering whether it settled. */
  function takeWaiting(itemId: string): boolean {
    const index = waiting.findIndex((save) => save.itemId === itemId);
    if (index < 0) return false;
    return waiting.splice(index, 1)[0]!.settles;
  }

  function sendNext(): void {
    if (sending || waiting.length === 0) return;
    const next = waiting.shift()!;
    sending = true;
    const limit = new AbortController();
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      sending = false;
      sendNext();
    };
    const timer = setTimeout(() => {
      limit.abort(timeLimitReason());
      finish();
    }, RESUME_SAVE_TIMEOUT_MS);
    void send(next, { keepalive: false, signal: limit.signal })
      .catch(() => {})
      .finally(finish);
  }

  function sendNow(save: ResumePositionSaveRequest): void {
    void send(save, { keepalive: true }).catch(() => {});
  }

  function save(itemId: string, position: number, duration: number, settles: boolean, keepalive: boolean): void {
    last = { itemId, position, settled: settles };
    const replacedSettle = takeWaiting(itemId);
    const body = { itemId, positionSeconds: position, durationSeconds: duration, settles: settles || replacedSettle };
    if (keepalive) {
      sendNow(body);
      return;
    }
    waiting.push(body);
    sendNext();
  }

  return {
    played(itemId, position, duration) {
      if (last?.itemId !== itemId) {
        last = { itemId, position, settled: false };
        return;
      }
      if (Math.abs(position - last.position) >= RESUME_SAVE_INTERVAL_SECONDS) {
        save(itemId, position, duration, false, false);
      }
    },
    settled(itemId, position, duration, keepalive = false) {
      const stillWaiting = waiting.some((save) => save.itemId === itemId);
      if (last?.itemId === itemId && last.position === position && last.settled && !stillWaiting) return;
      save(itemId, position, duration, true, keepalive);
    },
    pageGoes() {
      waiting.splice(0).forEach(sendNow);
    }
  };
}
