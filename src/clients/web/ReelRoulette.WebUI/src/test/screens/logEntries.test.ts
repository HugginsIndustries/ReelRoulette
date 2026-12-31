// @vitest-environment happy-dom
import { fireEvent, screen, waitFor } from "@testing-library/preact";
import { beforeEach, describe, expect, it } from "vitest";
import { SSE_RECONNECT_DELAY_MS } from "../../events/sseClient";
import type { LoggedEntry } from "../capturedLog";
import { FILE_NOT_IN_LIBRARY } from "../serverReasons";
import {
  click,
  FakeServer,
  flagAnswer,
  flush,
  json,
  mountPage,
  pageReady,
  randomAnswer,
  refused,
  resetPage,
  settle,
  stubElementProperty,
  type FetchCall
} from "./pageHarness";

// What a whole page sends to `last.log` for the flows whose operations have fixed names, and that none of it holds the
// user's names, paths, or words.

const VIDEO = {
  id: "C:\\media\\Family\\holiday clip.mp4",
  itemId: "item-video",
  fileName: "holiday clip.mp4",
  mediaType: "video",
  durationSeconds: 65,
  isFavorite: false,
  isBlacklisted: false
};
/** The user's words in the item, the search, and the server's reasons. */
const PRIVATE_TEXT = /holiday|family|media\\|item-video|birthday/i;

/** The trace a request carried, from its `traceparent`: its version, trace id, span id, and flags. */
function sentTrace(call: FetchCall): { traceId: string; spanId: string } {
  const sent = /^00-([0-9a-f]{32})-([0-9a-f]{16})-01$/.exec(call.headers.get("traceparent") ?? "");
  expect(sent).not.toBeNull();
  return { traceId: sent![1]!, spanId: sent![2]! };
}

function traceOf({ traceId, spanId }: LoggedEntry): { traceId?: string; spanId?: string } {
  return { traceId, spanId };
}

function entriesOf(server: FakeServer, op: string): LoggedEntry[] {
  return server.logged().filter((entry) => entry.op === op);
}

function expectNothingPrivate(server: FakeServer): void {
  expect(server.logLines().filter((line) => PRIVATE_TEXT.test(line))).toEqual([]);
  expect(server.said("Refused a log entry that broke the privacy rules.")).toEqual([]);
}

/** A server whose random picks all answer the video. */
function serverPickingVideo(): FakeServer {
  return new FakeServer().on("POST", "/api/random", () => randomAnswer(VIDEO));
}

function video(): HTMLVideoElement {
  return document.getElementById("video") as HTMLVideoElement;
}

async function mountAndPlay(server: FakeServer): Promise<void> {
  mountPage({ server });
  await pageReady(server);
  await click(screen.getByText("Tap to play, or open the panel to choose a preset or filter."));
  await waitFor(() => expect(video().src).toContain("/api/media/item-video"));
}

/** Fails the video's element with a `MediaError`'s code, before it plays or again after its fresh session. */
async function failVideo(code: number): Promise<void> {
  class MediaError {
    constructor(readonly code: number) {}
  }
  stubElementProperty(video(), "error", new MediaError(code));
  video().play = async () => {};
  fireEvent.error(video());
  await flush();
  await settle();
}

beforeEach(() => {
  resetPage();
});

describe("the entries a page logs", () => {
  it("BootstrapSession: the start and the server being ready, under the trace of the version check between them", async () => {
    const server = new FakeServer();
    mountPage({ server });
    await pageReady(server);

    const entries = entriesOf(server, "BootstrapSession");
    expect(entries.map(({ lvl, cat, comp, msg }) => [lvl, cat, comp, msg])).toEqual([
      ["info", "lifecycle", "web.app", "WebUI started."],
      ["info", "lifecycle", "web.app", "Server ready."]
    ]);
    const check = sentTrace(server.requests("GET", "/api/version")[0]!);
    expect(entries.map(traceOf)).toEqual([check, check]);
  });

  it("SseLifecycle: the stream connecting, being lost once per outage, and connecting again", async () => {
    const server = new FakeServer();
    const page = mountPage({ server });
    await pageReady(server);
    const first = page.stream();
    first.open();
    first.fail();
    await waitFor(() => expect(page.stream()).not.toBe(first), { timeout: SSE_RECONNECT_DELAY_MS + 2_000 });
    const second = page.stream();
    second.fail();
    await waitFor(() => expect(page.stream()).not.toBe(second), { timeout: SSE_RECONNECT_DELAY_MS + 2_000 });
    page.stream().open();
    await settle();

    expect(entriesOf(server, "SseLifecycle").map(({ lvl, cat, comp, msg, data }) => [lvl, cat, comp, msg, data])).toEqual([
      ["info", "connection", "web.sse", "Event stream connected.", { failedTries: 0 }],
      ["warn", "connection", "web.sse", "Event stream lost, retrying.", { wasOpen: true }],
      ["info", "connection", "web.sse", "Event stream connected.", { failedTries: 2, downMs: expect.any(Number) }]
    ]);
  });

  it("RandomPickAndPlay: the item starting and playing, under the trace of its pick and its session", async () => {
    const server = serverPickingVideo();
    await mountAndPlay(server);
    await waitFor(() => expect(server.said("Playing.")).toHaveLength(1));

    const steps = entriesOf(server, "RandomPickAndPlay").filter(({ msg }) => msg !== "Video loading event.");
    expect(steps.map(({ lvl, cat, comp, msg, data }) => [lvl, cat, comp, msg, data])).toEqual([
      ["info", "action", "web.player", "Starting an item.", { attempt: 1, hasCurrent: true, mediaType: "video" }],
      ["info", "action", "web.player", "Playing.", { attempt: 1, hasCurrent: true, mediaType: "video" }]
    ]);
    const pick = sentTrace(server.requests("POST", "/api/random")[0]!);
    const session = sentTrace(server.sessionStarts("item-video")[0]!);
    expect(new Set([pick.traceId, session.traceId, ...steps.map(({ traceId }) => traceId)]).size).toBe(1);
    expectNothingPrivate(server);
  });

  it.each([
    ["favorite", "Favorite", "/api/favorite"],
    ["blacklist", "Blacklist", "/api/blacklist"]
  ])("MutateItemState: a %s change, under its request's trace", async (change, buttonName, route) => {
    const server = serverPickingVideo().on("POST", route, flagAnswer);
    await mountAndPlay(server);
    await click(screen.getByRole("button", { name: buttonName }));
    await settle();

    const entries = entriesOf(server, "MutateItemState");
    expect(entries.map(({ lvl, cat, comp, msg, data }) => [lvl, cat, comp, msg, data])).toEqual([
      ["info", "action", "web.library", "Item state changed.", { change, on: true, count: 1 }]
    ]);
    expect(traceOf(entries[0]!)).toEqual(sentTrace(server.requests("POST", route)[0]!));
    expectNothingPrivate(server);
  });

  it("a refused change: the request that failed and the change, each with the status and the trace the request carried, without the server's reason", async () => {
    const server = serverPickingVideo().on("POST", "/api/favorite", () => json({ error: `${FILE_NOT_IN_LIBRARY} ${VIDEO.id}` }, 404));
    await mountAndPlay(server);
    await click(screen.getByRole("button", { name: "Favorite" }));
    await settle();

    const sent = sentTrace(server.requests("POST", "/api/favorite")[0]!);
    const ex = { type: "HttpStatusError", code: "404" };
    const entries = server.logged().filter(({ traceId }) => traceId === sent.traceId);
    expect(entries.map(({ lvl, cat, comp, op, data, ex }) => ({ lvl, cat, comp, op, data, ex }))).toEqual([
      { lvl: "warn", cat: "general", comp: "web.api", op: "ApiRequest", data: { endpoint: "api-favorite", method: "POST", durationMs: expect.any(Number) }, ex },
      { lvl: "warn", cat: "action", comp: "web.library", op: "MutateItemState", data: { change: "favorite", on: true }, ex }
    ]);
    expect(entries.map(traceOf)).toEqual([sent, sent]);
    expectNothingPrivate(server);
  });

  it.each([
    ["missing", 404, "missing"],
    ["one the server can't read", 503, "unreadable"]
  ])("a video that fails as its file is %s: the element's error code and the server's answer", async (_name, statusCode, answer) => {
    const server = serverPickingVideo();
    server.on("GET", "/api/media/item-video", () => json({ error: `Can't read ${VIDEO.id}` }, statusCode));
    await mountAndPlay(server);
    // It had played, so it first gets a fresh session, whose stream fails too.
    await failVideo(4);
    await failVideo(4);

    await waitFor(() => expect(server.said("Media failed to play.").at(-1)).toMatchObject({ mediaType: "video", answer, statusCode, ex: { type: "MediaError", code: "4" } }));
    const entry = server.logged().filter(({ msg }) => msg === "Media failed to play.").at(-1)!;
    expect([entry.lvl, entry.cat, entry.comp]).toEqual(["warn", "action", "web.player"]);
    expectNothingPrivate(server);
  });

  it("a failed library search: its status, and nothing of what was searched for", async () => {
    const server = new FakeServer();
    mountPage({ server });
    await pageReady(server);
    server.on("POST", "/api/library/query", () => refused(500, "No files match birthday in C:\\media\\Family."));
    fireEvent.input(document.querySelector("#library-overlay input[type='search'], #library-overlay input[type='text']")!, { target: { value: "birthday" } });

    await waitFor(() => expect(server.requests("POST", "/api/library/query").some(({ body }) => JSON.stringify(body).includes("birthday"))).toBe(true));
    await waitFor(() => expect(server.said("API request failed.")).toMatchObject([{ endpoint: "api-library-query", ex: { type: "HttpStatusError", code: "500" } }]));
    expectNothingPrivate(server);
  });
});
