import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ClientLogRequest } from "../logging/log";
import {
  createLogRelay,
  LOG_PAGE_GOES_MAX_BYTES,
  LOG_QUEUE_MAX,
  LOG_RETRY_WAITS_MS,
  LOG_SEND_TIMEOUT_MS,
  LOG_UNREACHABLE_WAIT_MAX_MS,
  LOG_UNREACHABLE_WAIT_MS
} from "../logging/logRelay";

/** How the log endpoint answers a request: a status, no way to reach it, or no answer at all. */
type Answer = number | "unreachable" | "silent";

const TRIES = LOG_RETRY_WAITS_MS.length + 1;

function entry(name: string): ClientLogRequest {
  return { lvl: "info", svc: "webui", comp: "web.app", op: name, msg: "Test." };
}

/** A relay to an endpoint that answers every request as `answer` says at the time, and what reached it. */
function relayTo(first: Answer) {
  const endpoint = { answer: first };
  const requests: Array<{ op: string; at: number; entry: ClientLogRequest; signal: AbortSignal | undefined }> = [];
  let open = 0;
  let mostOpen = 0;
  const relay = createLogRelay(async (sent, signal) => {
    requests.push({ op: sent.op, at: Date.now() - start, entry: sent, signal });
    mostOpen = Math.max(mostOpen, ++open);
    try {
      const { answer } = endpoint;
      if (answer === "silent") {
        return await new Promise<Response>((_, reject) => signal?.addEventListener("abort", () => reject(signal.reason as Error)));
      }
      // An answer takes a while, as the network's does.
      await new Promise((resolve) => setTimeout(resolve, 1));
      if (answer === "unreachable") throw new TypeError("Failed to fetch");
      return new Response(null, { status: answer });
    } finally {
      open -= 1;
    }
  });
  const start = Date.now();
  return {
    relay,
    endpoint,
    requests,
    ops: () => requests.map(({ op }) => op),
    mostOpen: () => mostOpen,
    add: (...names: string[]) => names.forEach((name) => void relay.add(entry(name)))
  };
}

const names = (count: number, prefix = "Entry") => Array.from({ length: count }, (_, index) => `${prefix}${index}`);

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-12-31T10:00:00.000Z") });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("the log relay", () => {
  it("sends entries one at a time, in order, each with the time it was logged", async () => {
    const { relay, requests, ops, mostOpen, add } = relayTo("unreachable");
    add("First");
    await vi.advanceTimersByTimeAsync(1_000);
    add("Second", "Third");
    await vi.advanceTimersByTimeAsync(0);
    expect(ops()).toEqual(["First"]);
    relay.stop();

    const reached = relayTo(200);
    reached.add("First", "Second", "Third");
    await vi.advanceTimersByTimeAsync(10);
    expect(reached.ops()).toEqual(["First", "Second", "Third"]);
    expect([mostOpen(), reached.mostOpen()]).toEqual([1, 1]);
    expect(requests[0]!.entry.clientTs).toBe("2026-12-31T10:00:00.000Z");
  });

  it("keeps entries through an outage, and sends them in order, with the times they were logged, once another request is answered", async () => {
    const { relay, endpoint, requests, ops, add } = relayTo("unreachable");
    add("First");
    await vi.advanceTimersByTimeAsync(100);
    add("Second");
    await vi.advanceTimersByTimeAsync(100);
    expect(ops()).toEqual(["First"]);

    endpoint.answer = 200;
    relay.serverAnswered();
    await vi.advanceTimersByTimeAsync(10);

    expect(ops()).toEqual(["First", "First", "Second"]);
    expect(requests.slice(1).map((request) => request.entry.clientTs)).toEqual(["2026-12-31T10:00:00.000Z", "2026-12-31T10:00:00.100Z"]);
  });

  it("tries again by itself during an outage, less and less often, however many entries are logged and however long it lasts", async () => {
    const { endpoint, requests, ops, add } = relayTo("unreachable");
    add("First");
    const hour = 3_600_000;
    for (let passed = 0; passed < hour; passed += 60_000) {
      await vi.advanceTimersByTimeAsync(60_000);
      add("Later");
    }

    const waits = requests.slice(1).map(({ at }, index) => at - requests[index]!.at - 1);
    expect(waits.slice(0, 5)).toEqual([1, 2, 4, 8, 12].map((times) => times * LOG_UNREACHABLE_WAIT_MS));
    expect(new Set(waits.slice(4))).toEqual(new Set([LOG_UNREACHABLE_WAIT_MAX_MS]));

    // More than an entry's tries, and nothing was dropped.
    expect(requests.length).toBeGreaterThan(TRIES);
    endpoint.answer = 200;
    requests.length = 0;
    await vi.advanceTimersByTimeAsync(LOG_UNREACHABLE_WAIT_MAX_MS + 100);
    expect(ops()).toEqual(["First", ...Array.from({ length: 60 }, () => "Later")]);
  });

  it.each<[string, Answer, number]>([
    ["a 5xx", 503, 1],
    ["no answer in time", "silent", LOG_SEND_TIMEOUT_MS]
  ])("gives an entry five tries with growing waits after %s, then drops it and sends the next", async (_name, answer, answerMs) => {
    const { relay, endpoint, requests, ops, add } = relayTo(answer);
    add("Failing", "Next");
    // Other requests are answered all along, which doesn't bring a try forward.
    const others = setInterval(() => relay.serverAnswered(), 500);
    const untilDropped = TRIES * answerMs + LOG_RETRY_WAITS_MS.reduce((sum, wait) => sum + wait, 0);
    await vi.advanceTimersByTimeAsync(untilDropped - 1);

    expect(TRIES).toBe(5);
    expect(ops()).toEqual(Array.from({ length: TRIES }, () => "Failing"));
    expect(requests.slice(1).map(({ at }, index) => at - requests[index]!.at - answerMs)).toEqual([...LOG_RETRY_WAITS_MS]);
    if (answer === "silent") {
      expect(requests.slice(0, -1).every(({ signal }) => signal?.aborted)).toBe(true);
    }

    endpoint.answer = 200;
    await vi.advanceTimersByTimeAsync(10);
    expect(ops().slice(TRIES)).toEqual(["Next", "RelayLog"]);
    expect(requests.at(-1)!.entry.data).toEqual({ count: 1 });
    clearInterval(others);
  });

  it.each<[string, Answer, number]>([
    ["leaves requests hanging for 3 minutes", "silent", 180_000],
    ["has a proxy answer 502 for 40 s", 502, 40_000],
    ["has a proxy answer 504 for 3 minutes", 504, 180_000]
  ])("loses nothing through an outage that %s, and sends it all in order afterward", async (_name, answer, outageMs) => {
    const { relay, endpoint, requests, ops, add, mostOpen } = relayTo(answer);
    const logged = names(outageMs / 10_000);
    for (const name of logged) {
      add(name);
      await vi.advanceTimersByTimeAsync(10_000);
    }
    expect(new Set(ops())).toEqual(new Set(["Entry0"]));

    endpoint.answer = 200;
    requests.length = 0;
    relay.serverAnswered();
    // A try still hanging as the server comes back ends at its limit at the latest, and the next follows soon.
    await vi.advanceTimersByTimeAsync(LOG_SEND_TIMEOUT_MS + LOG_RETRY_WAITS_MS[0] + 100);

    expect(ops()).toEqual(logged);
    expect(mostOpen()).toBe(1);
  });

  it.each<[string, Answer]>([
    ["can't reach the server", "unreachable"],
    ["gets a proxy's 502", 502]
  ])("goes back to the first wait when another request is answered during a try that %s", async (_name, answer) => {
    const { relay, requests, add } = relayTo(answer);
    add("First");
    // Until the waits are at their longest.
    await vi.advanceTimersByTimeAsync(5 * LOG_UNREACHABLE_WAIT_MAX_MS);
    // The first answer starts a try, and the second comes during it.
    relay.serverAnswered();
    const tried = requests.length;
    relay.serverAnswered();
    await vi.advanceTimersByTimeAsync(LOG_UNREACHABLE_WAIT_MS);
    expect(requests).toHaveLength(tried);
    await vi.advanceTimersByTimeAsync(1);
    expect(requests).toHaveLength(tried + 1);
  });

  it.each([400, 401, 404])("drops an entry refused with %i at once, without counting it", async (status) => {
    const { endpoint, ops, add } = relayTo(status);
    add("Refused");
    await vi.advanceTimersByTimeAsync(1);
    endpoint.answer = 200;
    add("Next");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(ops()).toEqual(["Refused", "Next"]);
  });

  it("drops new entries once the queue is full, and one entry counts them, with those out of tries, after sending works again", async () => {
    const { relay, endpoint, requests, ops, add } = relayTo("unreachable");
    add(...names(LOG_QUEUE_MAX), ...names(7, "Late"));
    await vi.advanceTimersByTimeAsync(10);

    // The first runs out of tries, then the rest go.
    endpoint.answer = 500;
    relay.serverAnswered();
    await vi.advanceTimersByTimeAsync(LOG_RETRY_WAITS_MS.reduce((sum, wait) => sum + wait, 0) + TRIES);
    endpoint.answer = 200;
    requests.length = 0;
    await vi.advanceTimersByTimeAsync(LOG_RETRY_WAITS_MS[0] + 1_000);

    expect(ops()).toEqual([...names(LOG_QUEUE_MAX).slice(1), "RelayLog"]);
    expect(requests.at(-1)!.entry.data).toEqual({ count: 8 });
    add("After");
    await vi.advanceTimersByTimeAsync(10);
    expect(ops().at(-1)).toBe("After");
  });

  it("keeps the count when the entry that gives it is dropped too", async () => {
    const { endpoint, requests, add } = relayTo(500);
    const outOfTries = LOG_RETRY_WAITS_MS.reduce((sum, wait) => sum + wait, 0) + TRIES;
    add("Lost");
    await vi.advanceTimersByTimeAsync(outOfTries);
    endpoint.answer = 200;
    add("Sent");
    // The count that follows it fails.
    endpoint.answer = 500;
    await vi.advanceTimersByTimeAsync(1);
    await vi.advanceTimersByTimeAsync(outOfTries);
    endpoint.answer = 200;
    add("Sent");
    await vi.advanceTimersByTimeAsync(10);
    expect(requests.at(-1)!.entry).toMatchObject({ op: "RelayLog", data: { count: 1 } });
  });

  it("sends what waits as the page goes, in order and once, leaving the one on its way", async () => {
    const { relay, endpoint, ops, add } = relayTo("silent");
    add("OnItsWay", "Second", "Third");
    endpoint.answer = 200;
    relay.pageGoes();
    expect(ops()).toEqual(["OnItsWay", "Second", "Third"]);

    const outage = relayTo("unreachable");
    outage.add("First", "Second");
    await vi.advanceTimersByTimeAsync(10);
    outage.endpoint.answer = 200;
    outage.relay.pageGoes();
    await vi.advanceTimersByTimeAsync(2 * LOG_UNREACHABLE_WAIT_MAX_MS);
    expect(outage.ops()).toEqual(["First", "First", "Second"]);
  });

  it("sends no more as the page goes than its limit on bytes, the one on its way and the count of dropped entries included", async () => {
    const { relay, requests, ops } = relayTo("silent");
    const big = { padding: "x".repeat(1_900) };
    names(LOG_QUEUE_MAX + 3).forEach((name) => void relay.add({ ...entry(name), data: big }));
    relay.pageGoes();

    expect(ops().slice(0, 3)).toEqual(["Entry0", "RelayLog", "Entry1"]);
    expect(requests[1]!.entry.data).toEqual({ count: 3 });
    const sizes = requests.map((request) => JSON.stringify(request.entry).length);
    const total = sizes.reduce((sum, size) => sum + size, 0);
    expect(total).toBeLessThanOrEqual(LOG_PAGE_GOES_MAX_BYTES);
    expect(total + sizes.at(-1)!).toBeGreaterThan(LOG_PAGE_GOES_MAX_BYTES);
  });

  it("settles each entry's promise once it's sent or dropped, however it goes", async () => {
    const settled: string[] = [];
    const follow = (relay: ReturnType<typeof relayTo>["relay"], name: string) => void relay.add(entry(name)).then(() => settled.push(name));
    const refused = relayTo(400);
    follow(refused.relay, "Refused");
    const failing = relayTo(500);
    follow(failing.relay, "Failing");
    const gone = relayTo("unreachable");
    follow(gone.relay, "Gone");
    await vi.advanceTimersByTimeAsync(10);
    expect(settled).toEqual(["Refused"]);
    gone.relay.pageGoes();
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).toEqual(["Refused", "Gone"]);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(settled).toEqual(["Refused", "Gone", "Failing"]);
  });

  it("sends nothing once stopped", async () => {
    const { relay, endpoint, ops, add } = relayTo("unreachable");
    add("First");
    await vi.advanceTimersByTimeAsync(10);
    relay.stop();
    endpoint.answer = 200;
    relay.serverAnswered();
    add("Second");
    await vi.advanceTimersByTimeAsync(2 * LOG_UNREACHABLE_WAIT_MAX_MS);
    expect(ops()).toEqual(["First"]);
  });
});
