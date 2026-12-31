import type { components } from "../types/openapi.generated";

export type PlaybackHints = components["schemas"]["PlaybackHints"];
type ContainerKey = components["schemas"]["PlaybackContainerKey"];
type VideoCodecKey = components["schemas"]["PlaybackVideoCodecKey"];
type AudioCodecKey = components["schemas"]["PlaybackAudioCodecKey"];

/** The browser's answer to whether it plays a media type, as `HTMLMediaElement.canPlayType` gives it. */
export type CanPlayType = (type: string) => string;

/**
 * The media type each container key is asked about by. An MKV is served untyped, as `application/octet-stream`, and
 * plays by the browser's sniffing, so its key asks about Matroska by name. The containers the media route serves untyped
 * or as types no browser names, AVI, WMV, and MPEG streams, are asked about by their usual types too.
 */
const CONTAINER_TYPES: Record<ContainerKey, string> = {
  mp4: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
  matroska: "video/x-matroska",
  avi: "video/x-msvideo",
  asf: "video/x-ms-wmv",
  mpeg: "video/mpeg"
};

/**
 * The media type each video codec key is asked about by, as a level 4.0 stream, in MP4, which is what a remux or
 * transcode delivers. The `codecs` strings take the forms MDN gives
 * (https://developer.mozilla.org/en-US/docs/Web/Media/Guides/Formats/codecs_parameter): H.264's High and High 10
 * profiles are `64` and `6E`; HEVC's Main profile is `1` and Main 10 `2` (Main 10's string is built from the same form,
 * not an example); VP9's profile 0 is 8-bit and profile 2 10-bit (https://www.webmproject.org/vp9/mp4/); and AV1's level
 * `08` is 4.0 in Main tier (https://aomediacodec.github.io/av1-isobmff/). VP8 is never copied into MP4, so its key asks
 * about it in WebM, where it plays.
 */
const VIDEO_CODEC_TYPES: Record<VideoCodecKey, string> = {
  h264: 'video/mp4; codecs="avc1.640028"',
  "h264-10bit": 'video/mp4; codecs="avc1.6E0028"',
  hevc: 'video/mp4; codecs="hvc1.1.6.L120.90"',
  "hevc-10bit": 'video/mp4; codecs="hvc1.2.4.L120.90"',
  vp8: 'video/webm; codecs="vp8"',
  vp9: 'video/mp4; codecs="vp09.00.40.08"',
  "vp9-10bit": 'video/mp4; codecs="vp09.02.40.10"',
  av1: 'video/mp4; codecs="av01.0.08M.08"',
  "av1-10bit": 'video/mp4; codecs="av01.0.08M.10"'
};

/**
 * The media type each audio codec key is asked about by, in MP4: AAC-LC is `mp4a.40.2` and Opus `Opus`, as MDN gives
 * them; MP3 is MPEG-1 audio's object type `6B` (https://mp4ra.org/registered-types/object-types); and FLAC, AC-3, and
 * E-AC-3 go by their sample entries (https://mp4ra.org/registered-types/codecs). Vorbis is never copied into MP4, so its
 * key asks about it in WebM, where it plays.
 */
const AUDIO_CODEC_TYPES: Record<AudioCodecKey, string> = {
  aac: 'audio/mp4; codecs="mp4a.40.2"',
  mp3: 'audio/mp4; codecs="mp4a.6B"',
  opus: 'audio/mp4; codecs="Opus"',
  vorbis: 'audio/webm; codecs="vorbis"',
  flac: 'audio/mp4; codecs="fLaC"',
  ac3: 'audio/mp4; codecs="ac-3"',
  eac3: 'audio/mp4; codecs="ec-3"'
};

/**
 * Firefox gives every frame of a laced Matroska block the block's time, and the path its sound takes into Web Audio, as
 * Enhanced audio's does, keeps only each block's first frame (`WebMDemuxer.cpp` and `DecodedStream.cpp` in
 * https://searchfox.org/firefox-main/source/dom/media). No `canPlayType` answer shows it, so the user agent's `Firefox/`
 * token does; Chrome's says only "like Gecko". Once Firefox plays laced sound whole through Web Audio, the hints claim it
 * there too, as `TODO.md` says.
 */
const LACED_AUDIO_CHOPPED = /\bFirefox\//;

/** The keys whose media type the browser says it plays, "maybe" or "probably", in the order the table lists them. */
function playable<K extends string>(types: Record<K, string>, canPlayType: CanPlayType): K[] {
  return (Object.keys(types) as K[]).filter((key) => canPlayType(types[key]) !== "");
}

/**
 * What the browser says it plays, as the playback session route takes it: each container, video codec, and audio codec
 * whose media type `canPlayType` doesn't answer with "", and whether it plays an MKV's laced sound whole, which Firefox
 * doesn't through Web Audio, so the server streams such a file there whether Enhanced audio is on or not, and turning it
 * on or off mid-play changes nothing. A browser that claims too much fails to play a file the server sends it as it is,
 * and one that claims too little has the server remux or transcode a file it could have played.
 */
export function readPlaybackHints(canPlayType: CanPlayType, userAgent: string): PlaybackHints {
  return {
    containers: playable(CONTAINER_TYPES, canPlayType),
    videoCodecs: playable(VIDEO_CODEC_TYPES, canPlayType),
    audioCodecs: playable(AUDIO_CODEC_TYPES, canPlayType),
    playsLacedAudio: !LACED_AUDIO_CHOPPED.test(userAgent)
  };
}

/** The hints as a log entry's data: whether the browser says it plays each container and codec, and laced sound. */
export function hintFlags({ containers, videoCodecs, audioCodecs, playsLacedAudio }: PlaybackHints) {
  const container = (key: ContainerKey): boolean => containers.includes(key);
  const video = (key: VideoCodecKey): boolean => videoCodecs.includes(key);
  const audio = (key: AudioCodecKey): boolean => audioCodecs.includes(key);
  return {
    containers: {
      mp4: container("mp4"),
      mov: container("mov"),
      webm: container("webm"),
      matroska: container("matroska"),
      avi: container("avi"),
      asf: container("asf"),
      mpeg: container("mpeg")
    } satisfies Record<ContainerKey, boolean>,
    videoCodecs: {
      h264: video("h264"),
      h264In10bit: video("h264-10bit"),
      hevc: video("hevc"),
      hevcIn10bit: video("hevc-10bit"),
      vp8: video("vp8"),
      vp9: video("vp9"),
      vp9In10bit: video("vp9-10bit"),
      av1: video("av1"),
      av1In10bit: video("av1-10bit")
    },
    audioCodecs: {
      aac: audio("aac"),
      mp3: audio("mp3"),
      opus: audio("opus"),
      vorbis: audio("vorbis"),
      flac: audio("flac"),
      ac3: audio("ac3"),
      eac3: audio("eac3")
    } satisfies Record<AudioCodecKey, boolean>,
    playsLacedAudio
  };
}
