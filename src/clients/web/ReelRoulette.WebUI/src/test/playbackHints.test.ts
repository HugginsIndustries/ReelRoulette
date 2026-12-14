import { describe, expect, it } from "vitest";
import { readPlaybackHints, type CanPlayType } from "../playback/playbackHints";

// User agents as each browser sends them.
const FIREFOX_LINUX = "Mozilla/5.0 (X11; Linux x86_64; rv:146.0) Gecko/20100101 Firefox/146.0";
const FIREFOX_ANDROID = "Mozilla/5.0 (Android 16; Mobile; rv:146.0) Gecko/146.0 Firefox/146.0";
const CHROME_ANDROID =
  "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36";
const SAFARI_IPAD =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Safari/605.1.15";

/** A browser that answers `answer` for each of these media types, and "" for any other. */
function browserPlaying(answers: Record<string, string>): CanPlayType {
  return (type) => answers[type] ?? "";
}

describe("readPlaybackHints", () => {
  it("names each container and codec the browser answers maybe or probably for, and none it answers empty for", () => {
    const hints = readPlaybackHints(
      browserPlaying({
        "video/mp4": "maybe",
        "video/webm": "maybe",
        "video/quicktime": "",
        'video/mp4; codecs="avc1.640028"': "probably",
        'video/mp4; codecs="hvc1.1.6.L120.90"': "",
        'video/webm; codecs="vp8"': "probably",
        'audio/mp4; codecs="mp4a.40.2"': "probably",
        'audio/mp4; codecs="Opus"': "maybe"
      }),
      CHROME_ANDROID
    );

    expect(hints).toEqual({
      containers: ["mp4", "webm"],
      videoCodecs: ["h264", "vp8"],
      audioCodecs: ["aac", "opus"],
      playsLacedAudio: true
    });
  });

  it("asks about a Matroska file by its own type, since the server sends it untyped", () => {
    const hints = readPlaybackHints(
      browserPlaying({ "video/x-matroska": "maybe", "application/octet-stream": "maybe" }),
      CHROME_ANDROID
    );

    expect(hints.containers).toEqual(["matroska"]);
  });

  it("tells 10-bit video from 8-bit, which some browsers play only in part", () => {
    const hints = readPlaybackHints(
      browserPlaying({
        'video/mp4; codecs="avc1.640028"': "probably",
        'video/mp4; codecs="hvc1.2.4.L120.90"': "probably",
        'video/mp4; codecs="vp09.02.40.10"': "probably",
        'video/mp4; codecs="av01.0.08M.08"': "probably"
      }),
      CHROME_ANDROID
    );

    expect(hints.videoCodecs).toEqual(["h264", "hevc-10bit", "vp9-10bit", "av1"]);
  });

  it("is empty for a browser that plays nothing it's asked about", () => {
    expect(readPlaybackHints(() => "", SAFARI_IPAD)).toEqual({
      containers: [],
      videoCodecs: [],
      audioCodecs: [],
      playsLacedAudio: true
    });
  });

  it("says Firefox doesn't play laced sound whole, and every other browser does", () => {
    const playsLaced = (userAgent: string) => readPlaybackHints(() => "maybe", userAgent).playsLacedAudio;

    expect(playsLaced(FIREFOX_LINUX)).toBe(false);
    expect(playsLaced(FIREFOX_ANDROID)).toBe(false);
    expect(playsLaced(CHROME_ANDROID)).toBe(true);
    expect(playsLaced(SAFARI_IPAD)).toBe(true);
  });
});
