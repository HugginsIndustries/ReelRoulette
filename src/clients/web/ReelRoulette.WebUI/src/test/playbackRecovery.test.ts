import { signal } from "@preact/signals";
import { describe, expect, it, vi } from "vitest";
import { createPlaybackLog, type PlaybackFlow } from "../logging/playbackLog";
import { newTrace } from "../logging/trace";
import { createLoadingHolds } from "../playback/loadingHolds";
import type { MediaFailure } from "../playback/mediaFailure";
import { createPlaybackRecovery, SAME_PLACE_SECONDS } from "../playback/playbackRecovery";
import type { ArmedAttempt, SessionAnswer } from "../playback/player";
import type { PlayingItem } from "../state/appStore";
import { capturedLog } from "./capturedLog";
import { progressive, startedBody } from "./sessionAnswer";

const VIDEO: PlayingItem = {
  id: "/media/clip.mp4",
  itemId: "item-video",
  fileName: "clip.mp4",
  mediaType: "video",
  durationSeconds: 600,
  stream: progressive("/api/media/item-video?token=t"),
  isFavorite: false,
  isBlacklisted: false,
  rating: null,
  resumePosition: null
};

const FLOW: PlaybackFlow = { op: "PlayItem", trace: newTrace() };
const ATTEMPT: ArmedAttempt = { mediaType: "video", itemId: "item-video", attemptId: 1, flow: FLOW };

/** The server's reason for a stream it can't make. */
const NO_ENCODER = "The server's FFmpeg has no H.264 encoder (libx264), so it can't convert this video.";

/**
 * Failure recovery for VIDEO, which has played, with a server whose range requests answer `server.probeStatus`, 206 at
 * first, with `server.probeCode` in the body, or fail without an answer while `server.unreachable`, and which starts a
 * fresh session with a fresh stream. Each fresh session is noted as `fresh`, or as `playbackFailed` where it says the
 * browser failed to play the last. The attempt is stale once `attempt.stale` says so.
 */
function setup() {
  const video = { position: 0, started: true };
  const attempt = { stale: false };
  const server: { probeStatus: number; probeCode?: string; unreachable?: boolean } = { probeStatus: 206 };
  const renewals: Array<"fresh" | "playbackFailed"> = [];
  const playedOn: number[] = [];
  const failures: MediaFailure[] = [];
  const stoppedOn: Array<string | null> = [];
  const probes: string[] = [];
  let fresh = 0;
  const recovery = createPlaybackRecovery({
    store: { current: signal<PlayingItem | null>({ ...VIDEO }), loading: createLoadingHolds(), reconnecting: signal(false) },
    api: {
      url: (path) => `http://server${path}`,
      request: (async (input: RequestInfo | URL) => {
        probes.push(String(input));
        if (server.unreachable) {
          throw new TypeError("Failed to fetch");
        }
        if (server.probeCode) {
          return new Response(JSON.stringify({ error: NO_ENCODER, code: server.probeCode }), {
            status: server.probeStatus,
            headers: { "Content-Type": "application/json" }
          });
        }
        return new Response("x", { status: server.probeStatus });
      }) as typeof fetch
    },
    log: createPlaybackLog({ current: signal(null), playAttemptId: signal(1) }, capturedLog().log, () => FLOW),
    async renew(_itemId, { playbackFailed }): Promise<SessionAnswer> {
      renewals.push(playbackFailed ? "playbackFailed" : "fresh");
      fresh += 1;
      return { kind: "started", start: startedBody(VIDEO, `/api/media/item-video?token=fresh${fresh}`) };
    },
    player: {
      isStale: () => attempt.stale,
      video: () => ({ ...video }),
      playOn: (_attempt, _answered, position) => playedOn.push(position),
      requestFailed: () => {},
      failed: (_attempt, failure) => failures.push(failure),
      streamFailed: (refusal) => stoppedOn.push(refusal.reason),
      stopSilently: () => {}
    }
  });
  /** The video fails at `position`, as its element's error event says. */
  function failAt(position: number) {
    video.position = position;
    recovery.handleFailure(ATTEMPT, { kind: "element" });
  }
  /** The fresh source loads at its place, or plays, as its `seeked` or `playing` event says. */
  function plays() {
    recovery.streamLoaded();
  }
  return { recovery, video, attempt, server, renewals, playedOn, failures, stoppedOn, probes, failAt, plays };
}

describe("failure recovery", () => {
  it("starts a fresh session for a video that had played and plays it on from where it failed, without asking about the file", async () => {
    const page = setup();
    page.failAt(120);

    await vi.waitFor(() => expect(page.playedOn).toEqual([120]));
    expect(page.renewals).toEqual(["fresh"]);
    expect(page.probes).toEqual([]);
    expect(page.recovery.phase).toBe("none");
    expect(page.recovery.mediaFailed.value).toBe(false);
  });

  it("asks about a video that never played, and retries one the server has through a session that says playback failed, from where it failed", async () => {
    const page = setup();
    page.video.started = false;
    page.failAt(0);

    await vi.waitFor(() => expect(page.playedOn).toEqual([0]));
    expect(page.probes).toEqual(["http://server/api/media/item-video?token=t"]);
    expect([page.renewals, page.failures]).toEqual([["playbackFailed"], []]);
    expect(page.recovery.mediaFailed.value).toBe(false);
  });

  it("goes on from a retry that fails too as a format the browser can't play", async () => {
    const page = setup();
    page.video.started = false;
    page.failAt(30);
    await vi.waitFor(() => expect(page.playedOn).toEqual([30]));

    page.failAt(30);

    await vi.waitFor(() => expect(page.failures).toEqual(["format"]));
    expect([page.renewals, page.probes]).toEqual([
      ["playbackFailed"],
      ["http://server/api/media/item-video?token=t", "http://server/api/media/item-video?token=t"]
    ]);
    expect(page.recovery.mediaFailed.value).toBe(true);
  });

  it("keeps saying playback failed for every fresh session a video gets once it has had its retry", async () => {
    const page = setup();
    page.video.started = false;
    page.failAt(0);
    await vi.waitFor(() => expect(page.playedOn).toEqual([0]));
    page.video.started = true;
    page.plays();

    page.failAt(300);

    await vi.waitFor(() => expect(page.playedOn).toEqual([0, 300]));
    expect(page.renewals).toEqual(["playbackFailed", "playbackFailed"]);
  });

  it("asks about a fresh session's stream that fails before it plays, rather than starting another, and retries it", async () => {
    const page = setup();
    page.failAt(120);
    await vi.waitFor(() => expect(page.playedOn).toEqual([120]));

    page.failAt(120);

    await vi.waitFor(() => expect(page.playedOn).toEqual([120, 120]));
    expect(page.renewals).toEqual(["fresh", "playbackFailed"]);
    expect(page.probes).toEqual(["http://server/api/media/item-video?token=t"]);
  });

  it("stops on the server's reason for a stream it can't make, without a retry", async () => {
    const page = setup();
    page.video.started = false;
    page.server.probeStatus = 503;
    page.server.probeCode = "playback_stream_failed";
    page.failAt(0);

    await vi.waitFor(() => expect(page.stoppedOn).toEqual([NO_ENCODER]));
    expect([page.renewals, page.failures]).toEqual([[], []]);
  });

  it(`asks about a video that fails again within ${SAME_PLACE_SECONDS} s of the place it recovered from, once it has played there`, async () => {
    for (const again of [120, 120 + SAME_PLACE_SECONDS, 120 - SAME_PLACE_SECONDS]) {
      const page = setup();
      page.failAt(120);
      await vi.waitFor(() => expect(page.playedOn).toEqual([120]));
      page.plays();

      page.failAt(again);

      await vi.waitFor(() => expect(page.playedOn).toEqual([120, again]));
      expect(page.renewals).toEqual(["fresh", "playbackFailed"]);
      expect(page.probes).toHaveLength(1);
    }
  });

  it("recovers again once the video fails further from the place it recovered from, as for a second server restart", async () => {
    for (const again of [120 + SAME_PLACE_SECONDS + 1, 120 - SAME_PLACE_SECONDS - 1]) {
      const page = setup();
      page.failAt(120);
      await vi.waitFor(() => expect(page.playedOn).toEqual([120]));
      page.plays();

      page.failAt(again);

      await vi.waitFor(() => expect(page.playedOn).toEqual([120, again]));
      expect(page.renewals).toHaveLength(2);
      expect(page.probes).toEqual([]);
    }
  });

  it("counts the place a 404's fresh session played on from as one it recovered from", async () => {
    const page = setup();
    page.server.probeStatus = 404;
    page.video.started = false;
    page.failAt(45);
    await vi.waitFor(() => expect(page.playedOn).toEqual([45]));
    page.video.started = true;
    page.plays();
    page.server.probeStatus = 206;

    page.failAt(46);

    await vi.waitFor(() => expect(page.playedOn).toEqual([45, 46]));
    expect(page.renewals).toEqual(["fresh", "playbackFailed"]);
    expect(page.probes).toHaveLength(2);
  });

  it("starts over for a new attempt, forgetting the place it recovered from and its retry", async () => {
    const page = setup();
    page.failAt(120);
    await vi.waitFor(() => expect(page.playedOn).toEqual([120]));
    page.plays();
    page.recovery.reset();
    page.failAt(121);
    await vi.waitFor(() => expect(page.playedOn).toEqual([120, 121]));
    expect(page.probes).toEqual([]);

    page.recovery.reset();
    page.video.started = false;
    page.failAt(0);
    await vi.waitFor(() => expect(page.playedOn).toEqual([120, 121, 0]));
    page.recovery.reset();
    page.failAt(0);

    await vi.waitFor(() => expect(page.playedOn).toEqual([120, 121, 0, 0]));
    expect(page.renewals).toEqual(["fresh", "fresh", "playbackFailed", "playbackFailed"]);
  });
});

describe("asking about a playing video's stream", () => {
  it.each([
    ["404", { probeStatus: 404 }, "lost"],
    ["the server's refusal of a stream it can't make", { probeStatus: 503, probeCode: "playback_stream_failed" }, "refused"],
    ["206", { probeStatus: 206 }, "kept"],
    ["a playlist's 200", { probeStatus: 200 }, "kept"],
    ["503", { probeStatus: 503 }, "kept"],
    ["a request that couldn't reach the server", { unreachable: true }, "unreachable"]
  ])("reads the stream's state from its range request's answer, here %s, and changes nothing itself", async (_answer, server, state) => {
    const page = setup();
    Object.assign(page.server, server);

    await expect(page.recovery.streamState(ATTEMPT, "stall")).resolves.toBe(state);

    expect(page.probes).toEqual(["http://server/api/media/item-video?token=t"]);
    // What follows a lost or refused stream is the player's: it fails the video, whose failure goes on from there.
    expect([page.renewals, page.failures, page.stoppedOn, page.recovery.phase]).toEqual([[], [], [], "none"]);
  });

  it("doesn't ask about a fresh session's stream until it has loaded at its place or played", async () => {
    const page = setup();
    page.failAt(120);
    await vi.waitFor(() => expect(page.playedOn).toEqual([120]));
    page.server.probeStatus = 404;

    await expect(page.recovery.streamState(ATTEMPT, "stall")).resolves.toBe("unasked");
    expect(page.probes).toEqual([]);

    page.plays();
    await expect(page.recovery.streamState(ATTEMPT, "stall")).resolves.toBe("lost");
    expect(page.probes).toHaveLength(1);
  });

  it("counts an answer as none once another play has started by it", async () => {
    const page = setup();
    page.server.probeStatus = 404;
    const asked = page.recovery.streamState(ATTEMPT, "play");
    page.attempt.stale = true;

    await expect(asked).resolves.toBe("unasked");
  });

  it("leaves a failure the browser reports while it asks to that failure's recovery", async () => {
    const page = setup();
    page.server.probeStatus = 404;
    const asked = page.recovery.streamState(ATTEMPT, "stall");
    page.failAt(120);

    await expect(asked).resolves.toBe("unasked");
    await vi.waitFor(() => expect(page.playedOn).toEqual([120]));
    expect(page.renewals).toEqual(["fresh"]);
  });
});
