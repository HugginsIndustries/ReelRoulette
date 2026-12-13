import { describe, expect, it } from "vitest";
import type { CanPlayType } from "../playback/playbackHints";
import { createVideoSource, type HlsStarter } from "../playback/videoSource";
import type { PlaybackStream } from "../state/appStore";
import { progressive } from "./sessionAnswer";

const FILE = progressive("/api/media/item?token=t");
const PLAYLIST: PlaybackStream = { streamUrl: "/api/media/token-1/index.m3u8", delivery: "hls-fmp4", encodesVideo: false };
const NEXT_PLAYLIST: PlaybackStream = { streamUrl: "/api/media/token-2/index.m3u8", delivery: "hls-fmp4", encodesVideo: false };

/** A browser that plays HLS itself, as Safari does. */
const PLAYS_HLS: CanPlayType = (type) => (type === "application/vnd.apple.mpegurl" ? "maybe" : "");

/** A stand-in for the `<video>` element's source. */
function fakeVideo() {
  return {
    src: "",
    removeAttribute() {
      this.src = "";
    },
    load() {}
  };
}

/**
 * A stand-in for hls.js: how often it loaded, which `refuses` makes fail, and each playlist it played, from where, and
 * how often it was stopped.
 */
function fakeHls() {
  const plays: Array<{ url: string; startAt: number; stops: number }> = [];
  let loads = 0;
  const start: HlsStarter = (_video, url, { startAt }) => {
    const play = { url, startAt, stops: 0 };
    plays.push(play);
    return {
      stop() {
        play.stops += 1;
      }
    };
  };
  const hls = {
    plays,
    refuses: false,
    loads: () => loads,
    async load() {
      loads += 1;
      if (hls.refuses) throw new TypeError("Failed to fetch dynamically imported module");
      return start;
    }
  };
  return hls;
}

const failed = () => {};

describe("createVideoSource", () => {
  it("plays a file as the video's source, and loads no hls.js", async () => {
    const hls = fakeHls();
    const source = createVideoSource({ canPlayType: () => "", loadHls: hls.load });
    const video = fakeVideo();

    await source.prepare(FILE);
    source.attach(video, FILE, "http://server/api/media/item?token=t", { startAt: 0, failed });

    expect([video.src, hls.loads(), source.playsItself(FILE)]).toEqual(["http://server/api/media/item?token=t", 0, false]);
  });

  it("plays a playlist as the video's source where the browser plays HLS itself, and loads no hls.js", async () => {
    const hls = fakeHls();
    const source = createVideoSource({ canPlayType: PLAYS_HLS, loadHls: hls.load });
    const video = fakeVideo();

    await source.prepare(PLAYLIST);
    source.attach(video, PLAYLIST, "http://server/api/media/token-1/index.m3u8", { startAt: 30, failed });

    expect([video.src, hls.loads(), hls.plays, source.playsItself(PLAYLIST)]).toEqual(["http://server/api/media/token-1/index.m3u8", 0, [], true]);
  });

  it("plays a playlist through hls.js where the browser doesn't play HLS itself, from where the video starts, loading it once", async () => {
    const hls = fakeHls();
    const source = createVideoSource({ canPlayType: () => "", loadHls: hls.load });
    const video = fakeVideo();

    await Promise.all([source.prepare(PLAYLIST), source.prepare(PLAYLIST)]);
    source.attach(video, PLAYLIST, "http://server/api/media/token-1/index.m3u8", { startAt: 30, failed });
    await source.prepare(NEXT_PLAYLIST);

    expect([video.src, hls.loads(), hls.plays]).toEqual(["", 1, [{ url: "http://server/api/media/token-1/index.m3u8", startAt: 30, stops: 0 }]]);
    expect(source.playsItself(PLAYLIST)).toBe(false);
  });

  it("loads hls.js again for the next playlist after a load fails", async () => {
    const hls = fakeHls();
    const source = createVideoSource({ canPlayType: () => "", loadHls: hls.load });
    hls.refuses = true;
    await expect(source.prepare(PLAYLIST)).rejects.toThrow(TypeError);

    hls.refuses = false;
    await source.prepare(NEXT_PLAYLIST);
    source.attach(fakeVideo(), NEXT_PLAYLIST, "http://server/api/media/token-2/index.m3u8", { startAt: 0, failed });

    expect([hls.loads(), hls.plays.length]).toEqual([2, 1]);
  });

  it("stops hls.js once, as its video plays another stream or is let go of", async () => {
    const hls = fakeHls();
    const source = createVideoSource({ canPlayType: () => "", loadHls: hls.load });
    const video = fakeVideo();
    await source.prepare(PLAYLIST);

    source.attach(video, PLAYLIST, "http://server/api/media/token-1/index.m3u8", { startAt: 0, failed });
    source.attach(video, FILE, "http://server/api/media/item?token=t", { startAt: 0, failed });
    const onFile = [video.src, hls.plays.map(({ stops }) => stops)];
    source.release(video);
    source.attach(video, NEXT_PLAYLIST, "http://server/api/media/token-2/index.m3u8", { startAt: 0, failed });
    source.release(video);
    source.release(video);

    expect(onFile).toEqual(["http://server/api/media/item?token=t", [1]]);
    expect(hls.plays.map(({ stops }) => stops)).toEqual([1, 1]);
  });
});
