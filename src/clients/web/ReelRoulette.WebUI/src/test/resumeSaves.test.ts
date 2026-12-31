import { afterEach, describe, expect, it, vi } from "vitest";
import { gaveUp } from "../api/serverRequest";
import { createResumeSaves, RESUME_SAVE_TIMEOUT_MS } from "../playback/resumeSaves";

afterEach(() => {
  vi.useRealTimers();
});

/**
 * A send whose saves wait until a test answers them, noting each with whether it went with `keepalive`, and the time
 * limit's signal each went with.
 */
function heldSends() {
  const sent: Array<{ itemId: string; at: number; settles: boolean; keepalive: boolean }> = [];
  const signals: Array<AbortSignal | undefined> = [];
  const answers: Array<(failed?: boolean) => void> = [];
  const send = (
    save: { itemId: string; positionSeconds: number; settles: boolean },
    options: { keepalive: boolean; signal?: AbortSignal }
  ) => {
    sent.push({ itemId: save.itemId, at: save.positionSeconds, settles: save.settles, keepalive: options.keepalive });
    signals.push(options.signal);
    return new Promise<void>((resolve, reject) => answers.push((failed) => (failed ? reject(new Error("failed")) : resolve())));
  };
  /** Answers the oldest save not yet answered, and lets the next one go. */
  async function answer(failed = false): Promise<void> {
    answers.shift()!(failed);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
  return { sent, signals, send, answer };
}

describe("resume saves", () => {
  it("sends one save at a time, then the latest place waiting, so a burst of seeks reaches the server in order", async () => {
    const { sent, send, answer } = heldSends();
    const saves = createResumeSaves(send);
    saves.played("a", 0, 3600);
    saves.played("a", 100, 3600);
    saves.played("a", 200, 3600);
    saves.played("a", 3500, 3600);
    expect(sent.map((save) => save.at)).toEqual([100]);

    await answer();
    expect(sent.map((save) => save.at)).toEqual([100, 3500]);
  });

  it("keeps a waiting settle settling when a later place of the same video takes its turn", async () => {
    const { sent, send, answer } = heldSends();
    const saves = createResumeSaves(send);
    saves.played("a", 0, 3600);
    saves.played("a", 100, 3600);
    saves.settled("a", 120, 3600);
    saves.played("a", 135, 3600);

    await answer();
    expect(sent.map(({ at, settles }) => [at, settles])).toEqual([
      [100, false],
      [135, true]
    ]);
  });

  it("keeps each video's own latest place waiting, in the order they came", async () => {
    const { sent, send, answer } = heldSends();
    const saves = createResumeSaves(send);
    saves.played("a", 0, 3600);
    saves.played("a", 100, 3600);
    saves.settled("a", 150, 3600);
    saves.played("b", 0, 3600);
    saves.played("b", 50, 3600);

    await answer();
    await answer();
    expect(sent.map(({ itemId, at }) => [itemId, at])).toEqual([
      ["a", 100],
      ["a", 150],
      ["b", 50]
    ]);
  });

  it("sends a settle as the page goes at once, with keepalive, in place of that video's waiting place", async () => {
    const { sent, send, answer } = heldSends();
    const saves = createResumeSaves(send);
    saves.played("a", 0, 3600);
    saves.played("a", 100, 3600);
    saves.played("a", 200, 3600);

    saves.settled("a", 205, 3600, true);
    await answer();

    expect(sent).toEqual([
      { itemId: "a", at: 100, settles: false, keepalive: false },
      { itemId: "a", at: 205, settles: true, keepalive: true }
    ]);
  });

  it("sends a waiting settle as the page goes, with keepalive, though it was the last place saved", async () => {
    const { sent, send } = heldSends();
    const saves = createResumeSaves(send);
    saves.played("a", 0, 3600);
    saves.played("a", 100, 3600);
    // Paused while the save before is on its way, so the settle waits.
    saves.settled("a", 130, 3600);

    saves.settled("a", 130, 3600, true);

    expect(sent).toEqual([
      { itemId: "a", at: 100, settles: false, keepalive: false },
      { itemId: "a", at: 130, settles: true, keepalive: true }
    ]);
  });

  it("sends every video's waiting place as the page goes, with keepalive", async () => {
    const { sent, send } = heldSends();
    const saves = createResumeSaves(send);
    saves.played("a", 0, 3600);
    saves.played("a", 100, 3600);
    saves.settled("b", 40, 3600);

    saves.pageGoes();

    expect(sent).toEqual([
      { itemId: "a", at: 100, settles: false, keepalive: false },
      { itemId: "b", at: 40, settles: true, keepalive: true }
    ]);
  });

  it("goes on with the next save once one hasn't answered in time, giving up on it", async () => {
    vi.useFakeTimers();
    const { sent, send, signals } = heldSends();
    const saves = createResumeSaves(send);
    saves.played("a", 0, 3600);
    saves.played("a", 100, 3600);
    saves.settled("a", 110, 3600);

    await vi.advanceTimersByTimeAsync(RESUME_SAVE_TIMEOUT_MS - 1);
    expect(sent.map((save) => save.at)).toEqual([100]);
    await vi.advanceTimersByTimeAsync(1);

    expect(sent.map((save) => save.at)).toEqual([100, 110]);
    expect(signals[0]?.aborted).toBe(true);
    // Its failure is logged as one the server didn't answer, not as one the page gave up on.
    expect(gaveUp(signals[0])).toBe(false);
  });

  it("goes on with the next save after one fails", async () => {
    const { sent, send, answer } = heldSends();
    const saves = createResumeSaves(send);
    saves.played("a", 0, 3600);
    saves.played("a", 100, 3600);
    saves.settled("a", 110, 3600);

    await answer(true);
    expect(sent.map((save) => save.at)).toEqual([100, 110]);
  });
});
