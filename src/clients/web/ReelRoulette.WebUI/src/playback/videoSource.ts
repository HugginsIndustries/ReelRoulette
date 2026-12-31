import type { ErrorDetails } from "hls.js/light";
import type { PlaybackStream } from "../state/appStore";
import type { CanPlayType } from "./playbackHints";

/** The media type of an HLS playlist, which a browser that plays HLS itself, such as Safari, says it can play. */
const HLS_TYPE = "application/vnd.apple.mpegurl";

/** The parts of the `<video>` element a source sets: its `src`, emptied with `removeAttribute` and `load`. */
export interface SourcedVideo {
  src: string;
  removeAttribute(name: "src"): void;
  load(): void;
}

/** Why hls.js gave up on a playlist: its error's details, such as `fragLoadError`, and the status of a request it made. */
export interface HlsFailure {
  details: `${ErrorDetails}`;
  statusCode?: number;
}

export interface HlsStartOptions {
  /** Where the video starts, in seconds, so hls.js loads that segment first. */
  startAt: number;
  /** hls.js gave up on the playlist, after the retries it makes of its own. */
  failed(failure: HlsFailure): void;
}

/** A playlist hls.js plays in a video, until `stop` lets its requests and buffers go and empties the video. */
export interface HlsPlayback {
  stop(): void;
}

/** Plays the playlist at `url` in `video` through hls.js. */
export type HlsStarter = (video: SourcedVideo, url: string, options: HlsStartOptions) => HlsPlayback;

export interface VideoSourceOptions {
  canPlayType: CanPlayType;
  /** Loads hls.js's light build, a chunk of its own, the first time a stream needs it. */
  loadHls: () => Promise<HlsStarter>;
}

/**
 * Plays a session's stream in a `<video>` element: a progressive file, or an HLS playlist the browser plays itself, as
 * the element's source, and a playlist anywhere else, such as Firefox, through hls.js.
 */
export interface VideoSource {
  /**
   * Loads what `stream` needs to play here before it plays: hls.js, once a page, for a playlist the browser doesn't play
   * itself. Rejects when its chunk doesn't load.
   */
  prepare(stream: PlaybackStream): Promise<void>;
  /**
   * Plays `stream`, from `url`, in `video` in place of whatever it played: as its source, or through hls.js from
   * `startAt`, telling `failed` when hls.js gives up.
   */
  attach(video: SourcedVideo, stream: PlaybackStream, url: string, options: HlsStartOptions): void;
  /** Stops hls.js playing in `video`, if it is, so its requests and buffers go. */
  release(video: SourcedVideo): void;
  /** Whether `stream` is a playlist the browser plays itself, as the element's own source, as Safari does. */
  playsItself(stream: PlaybackStream): boolean;
}

/** The hls.js playback of a playlist the session's stream starts: the default, which loads hls.js's own chunk. */
export const loadHlsStarter = (): Promise<HlsStarter> => import("./hlsStream").then((module) => module.startHls);

export function createVideoSource({ canPlayType, loadHls }: VideoSourceOptions): VideoSource {
  /** Whether the browser plays HLS itself, read the first time a playlist plays. */
  let playsHls: boolean | null = null;
  let loading: Promise<HlsStarter> | null = null;
  let startHls: HlsStarter | null = null;
  /** What hls.js plays in each element, which a new source or `release` stops. */
  const playing = new WeakMap<SourcedVideo, HlsPlayback>();

  function needsHls(stream: PlaybackStream): boolean {
    if (stream.delivery !== "hls-fmp4") return false;
    playsHls ??= canPlayType(HLS_TYPE) !== "";
    return !playsHls;
  }

  function release(video: SourcedVideo): void {
    playing.get(video)?.stop();
    playing.delete(video);
  }

  return {
    async prepare(stream) {
      if (!needsHls(stream) || startHls) return;
      // A chunk that failed to load is asked for again by the next stream that needs it.
      loading ??= loadHls().finally(() => (loading = null));
      startHls = await loading;
    },

    attach(video, stream, url, options) {
      release(video);
      if (!needsHls(stream)) {
        video.src = url;
        return;
      }
      // Every stream played came from a session start in this page, which `prepare` loaded hls.js for.
      playing.set(video, startHls!(video, url, options));
    },

    release,

    playsItself: (stream) => stream.delivery === "hls-fmp4" && !needsHls(stream)
  };
}
