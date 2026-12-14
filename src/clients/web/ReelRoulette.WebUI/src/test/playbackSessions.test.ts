import { afterEach, describe, expect, it, vi } from "vitest";
import { HttpStatusError, UnauthorizedError } from "../api/serverRequest";
import type { PlaybackHints } from "../playback/playbackHints";
import { SESSION_START_TIMEOUT_MS, startPlaybackSession, startedItem } from "../playback/playbackSessions";
import { createAppApi } from "../state/appApi";
import { startedBody } from "./sessionAnswer";

function apiWith(fetchMock: typeof fetch, onUnauthorized: (route: string) => void = () => {}) {
  return createAppApi("http://localhost:51301", { onUnauthorized, fetch: fetchMock });
}

const HINTS: PlaybackHints = { containers: ["mp4"], videoCodecs: ["h264"], audioCodecs: ["aac"], playsLacedAudio: true };

/** A session start for `itemId` from one page. */
function request(itemId: string) {
  return { itemId, hints: HINTS, clientId: "client-1", sessionId: "page-1" };
}

const ITEM = {
  id: "/media/a.mp4",
  itemId: "item-1",
  fileName: "a.mp4",
  mediaType: "video" as const,
  isFavorite: false,
  isBlacklisted: false
};

function answering(response: Response) {
  return vi.fn().mockResolvedValue(response) as unknown as typeof fetch;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

describe("startPlaybackSession", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("asks for a session for the item with the browser's hints, from its client and page, answering the session and the item", async () => {
    const body = startedBody(ITEM, "/api/media/session-1");
    const fetchMock = answering(jsonResponse(body));

    const outcome = await startPlaybackSession(apiWith(fetchMock), request("item-1"));

    expect(outcome).toEqual({ kind: "answered", value: { ok: true, started: body } });
    const [url, init] = (fetchMock as unknown as ReturnType<typeof vi.fn>).mock.calls[0]!;
    expect([url, init.method, JSON.parse(init.body)]).toEqual([
      "http://localhost:51301/api/playback/sessions",
      "POST",
      request("item-1")
    ]);
  });

  it("returns the refusal with its status, reason, and code", async () => {
    const fetchMock = answering(jsonResponse({ error: "Source is disabled for this item", code: "play_source_disabled" }, 409));

    const outcome = await startPlaybackSession(apiWith(fetchMock), request("disabled-item"));

    expect(outcome.kind).toBe("answered");
    const result = outcome.kind === "answered" ? outcome.value : null;
    expect(result?.ok).toBe(false);
    if (result && !result.ok) {
      expect(result.refusal).toBeInstanceOf(HttpStatusError);
      expect(result.refusal).toMatchObject({ status: 409, reason: "Source is disabled for this item", code: "play_source_disabled" });
    }
  });

  it("fails a 401 with the pairing prompt's UnauthorizedError, asking for pairing once", async () => {
    const onUnauthorized = vi.fn();

    const outcome = await startPlaybackSession(apiWith(answering(new Response("", { status: 401 })), onUnauthorized), request("item-1"));

    expect(outcome).toEqual({ kind: "failed", error: expect.any(UnauthorizedError) });
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
    expect(onUnauthorized).toHaveBeenCalledWith("POST /api/playback/sessions");
  });

  it("reads a success that isn't JSON as an unexpected response, naming its content type", async () => {
    const fetchMock = answering(new Response("<html>Bad gateway</html>", { status: 200, headers: { "Content-Type": "text/html" } }));

    const outcome = await startPlaybackSession(apiWith(fetchMock), request("item-1"));

    expect(outcome).toMatchObject({ kind: "failed", error: { message: "The server sent an unexpected response (text/html)." } });
  });

  it.each(["Failed to fetch", "Load failed", "NetworkError when attempting to fetch resource."])(
    "reads a start that couldn't reach the server, which the browser calls %j, the same in every browser",
    async (wording) => {
      const fetchMock = vi.fn().mockRejectedValue(new TypeError(wording)) as unknown as typeof fetch;

      const outcome = await startPlaybackSession(apiWith(fetchMock), request("item-1"));

      expect(outcome).toMatchObject({ kind: "failed", error: { message: "Couldn't reach the server." } });
    }
  );

  it("gives up on a start the server doesn't answer within twenty seconds, and cancels it", async () => {
    vi.useFakeTimers();
    let signal: AbortSignal | undefined;
    const fetchMock = vi.fn().mockImplementation((_input: RequestInfo | URL, init?: RequestInit) => {
      signal = init?.signal ?? undefined;
      return new Promise<Response>(() => {});
    }) as unknown as typeof fetch;

    const outcome = startPlaybackSession(apiWith(fetchMock), request("item-1"));
    expect(SESSION_START_TIMEOUT_MS).toBe(20_000);
    await vi.advanceTimersByTimeAsync(SESSION_START_TIMEOUT_MS - 1);
    expect(signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);

    await expect(outcome).resolves.toEqual({ kind: "timedOut" });
    expect(signal?.aborted).toBe(true);
  });
});

describe("startedItem", () => {
  it("is the session's item holding the session's stream", () => {
    const start = startedBody(ITEM, "/api/media/session-1/index.m3u8");
    start.session.delivery = "hls-fmp4";

    start.session.encodesVideo = true;

    expect(startedItem(start)).toEqual({ ...ITEM, stream: { streamUrl: "/api/media/session-1/index.m3u8", delivery: "hls-fmp4", encodesVideo: true } });
  });
});
