import { describe, expect, it, vi } from "vitest";
import { SEGMENT_LOAD_POLICY, startHls } from "../playback/hlsStream";
import type { HlsFailure } from "../playback/videoSource";

/** The stand-ins for hls.js made so far, newest last. */
const { made } = vi.hoisted(() => ({ made: [] as FakeHls[] }));

interface FakeHls {
  config: Record<string, unknown>;
  source: string | null;
  media: unknown;
  destroyed: boolean;
  emit(event: string, data: unknown): void;
}

vi.mock("hls.js/light", () => {
  class Hls implements FakeHls {
    static Events = { ERROR: "hlsError" };
    source: string | null = null;
    media: unknown = null;
    destroyed = false;
    private readonly listeners = new Map<string, Array<(event: string, data: unknown) => void>>();

    constructor(public config: Record<string, unknown>) {
      made.push(this);
    }

    on(event: string, listener: (event: string, data: unknown) => void) {
      this.listeners.set(event, [...(this.listeners.get(event) ?? []), listener]);
    }

    emit(event: string, data: unknown) {
      this.listeners.get(event)?.forEach((listener) => listener(event, data));
    }

    loadSource(url: string) {
      this.source = url;
    }

    attachMedia(media: unknown) {
      this.media = media;
    }

    destroy() {
      this.destroyed = true;
    }
  }
  return { default: Hls };
});

/** How long the server holds a segment's request while its run writes it (`SegmentWaitLimit`). */
const SERVER_SEGMENT_WAIT_MS = 60_000;

const video = { src: "", removeAttribute() {}, load() {} };

describe("startHls", () => {
  it("plays the playlist in the video from where it starts, waiting for a segment longer than the server holds one, and doesn't ask again for one left unanswered", () => {
    startHls(video, "http://server/api/media/token-1/index.m3u8", { startAt: 30, failed: () => {} });

    const hls = made.at(-1)!;
    expect([hls.source, hls.media, hls.config.startPosition, hls.config.fragLoadPolicy]).toEqual([
      "http://server/api/media/token-1/index.m3u8",
      video,
      30,
      SEGMENT_LOAD_POLICY
    ]);
    expect(SEGMENT_LOAD_POLICY.default.maxTimeToFirstByteMs).toBeGreaterThan(SERVER_SEGMENT_WAIT_MS);
    expect(SEGMENT_LOAD_POLICY.default.maxLoadTimeMs).toBeGreaterThan(SEGMENT_LOAD_POLICY.default.maxTimeToFirstByteMs);
    expect(SEGMENT_LOAD_POLICY.default.timeoutRetry?.maxNumRetry).toBe(0);
  });

  it("tries a segment again after the server's error, but not after its refusal of a stream it can't make", () => {
    const retry = SEGMENT_LOAD_POLICY.default.errorRetry!;
    const tries = (code: number) => retry.shouldRetry!(retry, 0, false, { url: "http://server/api/media/token-1/3.m4s", code }, true);

    expect([tries(500), tries(502), tries(503)]).toEqual([true, true, false]);
  });

  it("tells of the errors hls.js gives up on, with the status of the request that failed, and of no other", () => {
    const failures: HlsFailure[] = [];
    startHls(video, "http://server/api/media/token-1/index.m3u8", { startAt: 0, failed: (failure) => failures.push(failure) });
    const hls = made.at(-1)!;

    hls.emit("hlsError", { fatal: false, details: "bufferStalledError" });
    hls.emit("hlsError", { fatal: true, details: "fragLoadError", response: { code: 404 } });
    hls.emit("hlsError", { fatal: true, details: "bufferAppendError" });

    expect(failures).toEqual([
      { details: "fragLoadError", statusCode: 404 },
      { details: "bufferAppendError", statusCode: undefined }
    ]);
  });

  it("lets hls.js go as it stops", () => {
    const playback = startHls(video, "http://server/api/media/token-1/index.m3u8", { startAt: 0, failed: () => {} });

    playback.stop();

    expect(made.at(-1)!.destroyed).toBe(true);
  });
});
