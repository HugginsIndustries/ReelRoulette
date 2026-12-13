import Hls, { type HlsConfig, type LoadPolicy } from "hls.js/light";
import type { HlsStarter } from "./videoSource";

/**
 * How long a segment's request waits for its answer to start: the server holds one for up to a minute while its run
 * writes the segment (`SegmentWaitLimit` in `PlaybackStreamService.cs`), so a little longer, for the answer to arrive.
 */
const SEGMENT_FIRST_BYTE_MS = 70_000;

/** How long a segment's whole request may take, its wait for the server included, for a large segment on a slow link. */
const SEGMENT_LOAD_MS = 180_000;

/**
 * How hls.js loads segments, the init segment included. A request the server left unanswered past its own wait won't be
 * answered, so it isn't tried again, and the player's failure recovery takes over, as it does for a `4xx`, which hls.js
 * never retries. Nor is a `503`, the server's refusal of a stream it can't make, such as when every encode slot stayed
 * busy or the conversion was too slow: tried again, the request would only wait its turn again, so recovery asks for the
 * playlist at once, whose answer says why. hls.js hands its retry check no error's body
 * (https://github.com/video-dev/hls.js/blob/master/src/utils/xhr-loader.ts), so the status alone decides. Any other
 * `5xx` is tried again as hls.js does by default (https://github.com/video-dev/hls.js/blob/master/docs/API.md#fragloadpolicy).
 */
export const SEGMENT_LOAD_POLICY: LoadPolicy = {
  default: {
    maxTimeToFirstByteMs: SEGMENT_FIRST_BYTE_MS,
    maxLoadTimeMs: SEGMENT_LOAD_MS,
    timeoutRetry: { maxNumRetry: 0, retryDelayMs: 0, maxRetryDelayMs: 0 },
    errorRetry: {
      maxNumRetry: 6,
      retryDelayMs: 1000,
      maxRetryDelayMs: 8000,
      shouldRetry: (_config, _count, _timedOut, response, retry) => retry && response?.code !== 503
    }
  }
};

/**
 * Plays a playlist through hls.js's light build, which this module loads with it, as a chunk of its own. A fragmented MP4
 * needs no transmuxing, so no worker runs.
 */
export const startHls: HlsStarter = (video, url, { startAt, failed }) => {
  const config: Partial<HlsConfig> = { enableWorker: false, startPosition: startAt, fragLoadPolicy: SEGMENT_LOAD_POLICY };
  const hls = new Hls(config);
  hls.on(Hls.Events.ERROR, (_event, data) => {
    if (data.fatal) {
      failed({ details: data.details, statusCode: data.response?.code });
    }
  });
  hls.loadSource(url);
  hls.attachMedia(video as unknown as HTMLMediaElement);
  return { stop: () => hls.destroy() };
};
