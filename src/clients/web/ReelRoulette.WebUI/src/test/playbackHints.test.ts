import { describe, expect, it } from "vitest";
import { readPlaybackHints, type CanPlayType } from "../playback/playbackHints";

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
      })
    );

    expect(hints).toEqual({ containers: ["mp4", "webm"], videoCodecs: ["h264", "vp8"], audioCodecs: ["aac", "opus"] });
  });

  it("asks about a Matroska file by its own type, since the server sends it untyped", () => {
    const hints = readPlaybackHints(browserPlaying({ "video/x-matroska": "maybe", "application/octet-stream": "maybe" }));

    expect(hints.containers).toEqual(["matroska"]);
  });

  it("tells 10-bit video from 8-bit, which some browsers play only in part", () => {
    const hints = readPlaybackHints(
      browserPlaying({
        'video/mp4; codecs="avc1.640028"': "probably",
        'video/mp4; codecs="hvc1.2.4.L120.90"': "probably",
        'video/mp4; codecs="vp09.02.40.10"': "probably",
        'video/mp4; codecs="av01.0.08M.08"': "probably"
      })
    );

    expect(hints.videoCodecs).toEqual(["h264", "hevc-10bit", "vp9-10bit", "av1"]);
  });

  it("is empty for a browser that plays nothing it's asked about", () => {
    expect(readPlaybackHints(() => "")).toEqual({ containers: [], videoCodecs: [], audioCodecs: [] });
  });
});
