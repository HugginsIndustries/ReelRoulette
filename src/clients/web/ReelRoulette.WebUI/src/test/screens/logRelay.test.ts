// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/preact";
import { click, FakeServer, flagAnswer, json, latestStream, mountPage, pageReady, randomAnswer, resetPage, settle, status } from "./pageHarness";

// What the page does while its log entries fail, hang, or can't reach the server.

const VIDEO = {
  id: "C:\\media\\clip.mp4",
  itemId: "item-video",
  fileName: "clip.mp4",
  mediaType: "video",
  durationSeconds: 65,
  isFavorite: false,
  isBlacklisted: false
};

const LOG_ROUTE = ["POST", "/api/logs/client"] as const;

/** A page's server whose log endpoint answers with `answer`, and the most log requests it had open at once. */
function serverLogging(answer: () => Response | Promise<Response>) {
  const server = new FakeServer().on("POST", "/api/random", () => randomAnswer(VIDEO)).on("POST", "/api/favorite", flagAnswer);
  server.on("GET", "/api/sources", () => json([]));
  let open = 0;
  let mostOpen = 0;
  server.on(...LOG_ROUTE, async () => {
    mostOpen = Math.max(mostOpen, ++open);
    try {
      return await answer();
    } finally {
      open -= 1;
    }
  });
  return { server, mostOpen: () => mostOpen };
}

const unreachable = () => Promise.reject(new TypeError("Failed to fetch"));

beforeEach(() => {
  resetPage();
});

describe("the page's log entries", () => {
  it.each<[string, () => Response | Promise<Response>]>([
    ["fails", () => status(500)],
    ["never answers", () => new Promise<Response>(() => {})],
    ["can't be reached", unreachable]
  ])("don't hold up a play or a favorite while the log endpoint %s, and keep to one request at a time", async (_name, answer) => {
    const { server, mostOpen } = serverLogging(answer);
    mountPage({ server });
    await waitFor(() => expect(screen.getByText("Tap to play, or open the panel to choose a preset or filter.")).toBeTruthy());
    await settle();

    await click(screen.getByText("Tap to play, or open the panel to choose a preset or filter."));
    await waitFor(() => expect((document.getElementById("video") as HTMLVideoElement).src).toContain("/api/media/item-video"));
    fireEvent.keyDown(document.body, { key: "f" });
    await settle();

    expect(server.requests("POST", "/api/favorite").map((call) => call.body.isFavorite)).toEqual([true]);
    expect(mostOpen()).toBe(1);
  });

  it("go once the event stream opens again after an outage", async () => {
    let reachable = true;
    const { server } = serverLogging(() => (reachable ? status(204) : unreachable()));
    mountPage({ server });
    await pageReady(server);
    await settle();
    reachable = false;
    server.on("GET", "/api/version", unreachable);
    latestStream().fail();
    await settle();
    const tried = server.logged().length;
    await settle();
    expect(server.logged()).toHaveLength(tried);
    const first = server.logged().at(-1)!;

    reachable = true;
    const answered = new FakeServer();
    server.on("GET", "/api/version", () => answered.fetch("http://server/api/version"));
    latestStream().open();
    await settle();

    // The same entry again, then those logged meanwhile.
    const after = server.logged().slice(tried);
    expect(after[0]).toEqual(first);
    expect(after.length).toBeGreaterThan(1);
  });

  it("go with keepalive as the page goes, each once, one on its way included", async () => {
    const { server } = serverLogging(() => new Promise<Response>(() => {}));
    const sent: Array<{ body: string; keepalive: boolean | undefined }> = [];
    const answer = server.fetch;
    Object.assign(server, {
      fetch: (async (input, init) => {
        if (String(input).endsWith(LOG_ROUTE[1])) sent.push({ body: String(init?.body), keepalive: init?.keepalive });
        return answer(input as string, init);
      }) as typeof fetch
    });
    mountPage({ server });
    await waitFor(() => expect(sent).toHaveLength(1));
    await settle();
    await click(screen.getByText("Tap to play, or open the panel to choose a preset or filter."));
    expect(sent).toHaveLength(1);

    window.dispatchEvent(new Event("pagehide"));

    expect(sent.length).toBeGreaterThan(2);
    expect(new Set(sent.map(({ body }) => body)).size).toBe(sent.length);
    expect(sent.every(({ keepalive }) => keepalive)).toBe(true);
  });

  it("go after the playing video's place as the page goes", async () => {
    const { server } = serverLogging(() => new Promise<Response>(() => {}));
    mountPage({ server });
    await waitFor(() => expect(server.logged()).toHaveLength(1));
    await settle();
    await click(screen.getByText("Tap to play, or open the panel to choose a preset or filter."));
    const video = document.getElementById("video") as HTMLVideoElement;
    await waitFor(() => expect(video.src).toContain("/api/media/item-video"));
    Object.defineProperty(video, "duration", { configurable: true, value: 3600 });
    fireEvent.loadedMetadata(video);
    fireEvent.playing(video);
    video.currentTime = 600;
    const before = server.calls.length;

    window.dispatchEvent(new Event("pagehide"));

    const sent = server.calls.slice(before).map(({ path }) => path);
    expect(sent[0]).toBe("/api/resume/save");
    expect(sent.length).toBeGreaterThan(2);
    expect(new Set(sent.slice(1))).toEqual(new Set([LOG_ROUTE[1]]));
  });

  it("go nowhere once the page has unmounted", async () => {
    let answer: (response: Response) => void = () => {};
    const { server } = serverLogging(() => new Promise<Response>((resolve) => (answer = resolve)));
    const page = mountPage({ server });
    await waitFor(() => expect(server.logged()).toHaveLength(1));
    await settle();
    await click(screen.getByText("Tap to play, or open the panel to choose a preset or filter."));

    page.unmount();
    answer(status(204));
    await settle();

    expect(server.logged()).toHaveLength(1);
  });
});
