import type { PlaybackStart } from "../playback/playbackSessions";
import type { PlaybackStream } from "../state/appStore";

/** A direct session's stream of one file, as a playing item's fixture carries it. */
export function progressive(streamUrl: string): PlaybackStream {
  return { streamUrl, delivery: "progressive", encodesVideo: false };
}

/** An item as a fixture gives it: its catalog id, and the stream it has, if any. */
type FixtureItem = { itemId: string; stream?: PlaybackStream | null };

/** The stream a session's start answers for `item` unless a test says otherwise: the one it has, or its own media URL. */
export function defaultStreamUrl(item: FixtureItem): string {
  return item.stream?.streamUrl ?? `/api/media/${item.itemId}?token=t`;
}

/**
 * The body of a `POST /api/playback/sessions` answer: a direct session streaming `streamUrl`, and `item` without the
 * stream the playing item holds.
 */
export function startedBody<T extends FixtureItem>(item: T, streamUrl: string = defaultStreamUrl(item)): PlaybackStart {
  const { stream: _stream, ...details } = item;
  return {
    session: {
      playbackSessionId: `session-${item.itemId}`,
      itemId: item.itemId,
      mode: "direct",
      delivery: "progressive",
      reason: "directPlayable",
      streamUrl,
      encodesVideo: false
    },
    item: details as unknown as PlaybackStart["item"]
  };
}

/** A `POST /api/playback/sessions` answer, as `startedBody` gives it. */
export function sessionAnswer<T extends FixtureItem>(item: T, streamUrl?: string): Response {
  return new Response(JSON.stringify(startedBody(item, streamUrl)), { headers: { "Content-Type": "application/json" } });
}

/** An item as a random pick answers it: without the stream a playing item's fixture carries. */
export function pickedItem<T extends FixtureItem>(item: T): Omit<T, "stream"> {
  const { stream: _stream, ...picked } = item;
  return picked;
}

/**
 * A `POST /api/playback/sessions` answer for a remux of `item`, streaming the HLS playlist at `playlistUrl`, as the server
 * answers for a container the browser doesn't play.
 */
export function remuxAnswer<T extends FixtureItem>(item: T, playlistUrl: string): Response {
  const started = startedBody(item, playlistUrl);
  started.session = { ...started.session, mode: "remux", delivery: "hls-fmp4", reason: "containerNotPlayable" };
  return new Response(JSON.stringify(started), { headers: { "Content-Type": "application/json" } });
}

/**
 * A `POST /api/playback/sessions` answer for a transcode of `item` that encodes its video, streaming the HLS playlist at
 * `playlistUrl`, as the server answers for a video codec the browser doesn't decode.
 */
export function transcodeAnswer<T extends FixtureItem>(item: T, playlistUrl: string): Response {
  const started = startedBody(item, playlistUrl);
  started.session = { ...started.session, mode: "transcode", delivery: "hls-fmp4", reason: "videoCodecNotPlayable", encodesVideo: true };
  return new Response(JSON.stringify(started), { headers: { "Content-Type": "application/json" } });
}
