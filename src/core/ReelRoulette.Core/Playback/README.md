# Playback

How the server decides the way each item plays in a browser, and how it writes and serves a remux or transcode stream: Core's `Playback/` folder, and the server's `PlaybackDecisionService` and `PlaybackStreamService`. The [architecture doc](../../../../docs/architecture.md) places these among the server's other parts, and `docs/design.md`'s The server chooses how each video plays gives the product's reasons.

## Decisions

- `PlaybackDecisionEngine` decides a mode, a delivery, a reason, and which streams a remux or transcode copies, by these rules, in order:
  - a photo plays directly;
  - a request saying direct playback failed transcodes both streams, since a file a browser rejected can look like one it plays;
  - a video without a probe result plays directly;
  - a first video or audio stream whose codec isn't among the hints transcodes;
  - a container that isn't among them remuxes;
  - anything else plays directly.
- Direct playback is progressive, and a remux or transcode is HLS with fMP4 segments.
- A remux copies both streams, and a transcode copies the one the browser decodes when fMP4 holds it (`PlaybackMediaKeys.CopiesIntoFmp4`), so a container the browser doesn't play transcodes when either stream can't be copied.
  - Copying the video also needs a keyframe index the server reads, since a stream copy can cut only at keyframes: an MKV's or WebM's Cues, or an MP4's or MOV's sample table (`PlaybackMediaKeys.KeepsKeyframeIndex`).
  - `PlaybackDecisionService` reads it (`KeyframeIndex`) when a decision copies the video, within 10 s, with a few small reads, even over a network share, and decides again without copying the video when it can't, such as for an MKV without Cues.
- The hints are three sets of fixed keys (`PlaybackMediaKeys`, whose comments say how a probe is keyed): containers played as one file, and video and audio codecs decoded in MP4.
  - A codec or container without a key transcodes or remuxes.
  - An MP4 whose HEVC is tagged `hev1` has no container key, so it remuxes, which tags it `hvc1`.
  - The decision takes the file's extension too, never its path, since ffprobe names MP4 and MOV alike, and MKV and WebM alike.

## Keyframe index

- `KeyframeIndex` reads the first video track's keyframe times from the container's own index, never the media data: `MatroskaCues` follows the SeekHead to the Cues, and `Mp4SampleTable` reads the `moov`'s sample table through `Mp4Boxes`.
- Times are presentation times relative to the first keyframe, composition offsets included, so an open GOP's keyframes show where ffmpeg's do.
- A file without an index it reads gives none, rather than an empty list, so it transcodes.

## Streams

- `PlaybackStreamService` lists every segment of a session's playlist up front, so a player knows the whole length and can seek anywhere.
- A session's stream is served beneath its media URL: `index.m3u8`, the playlist, names the init segment, `init.mp4`, and the segments, `{index}.m4s`, relative to itself, so the routes take them by name.
- Each segment has its own URL, and the server cuts its byte range from the run's file, rather than listing every segment's range with `EXT-X-BYTERANGE` (RFC 8216 section 4.3.2.2, https://www.rfc-editor.org/rfc/rfc8216#section-4.3.2.2): the playlist is served before any segment is written, so their ranges aren't known yet, and a transcode restarted at a seek writes a new file.
- Each ffmpeg run writes one fragmented MP4 through ffmpeg's MP4 muxer, `stream.mp4` in its own folder: an empty `moov`, the init segment, then a fragment, a `moof` and its `mdat`, at each keyframe.
  - Runs keep the input's timestamps, delayed by a fixed offset, with no edit lists, so every run's fragments carry the same times and the same init segment.
  - ffmpeg's HLS muxer isn't used: it sets each segment's first video sample's composition offset to the stream's first, which moves an open GOP's keyframes.
- `FragmentedMp4` indexes the file as it grows, only whole fragments, each with when its first video sample shows, so a request never gets a half-written one.
  - The server answers the init segment and each segment as a byte range: the init segment kept in the session's own `init.mp4`, and a segment's span of fragments in the run's file.
  - Every run writes the same init segment, so it's answered as soon as any run's header is written. With no run yet, the init request starts one from the start, and never one in place of another, so a player resuming partway waits for no segment of that first run.
- A stream that encodes the video lists a segment every 6 seconds and forces a keyframe at each, and none else, so each segment is one fragment.
  - Its run starts at the first segment asked for, and starts again at one asked for before its start or more than 3 segments past what it has written, by the run's index read at the request.
  - Each segment request is numbered, and a run keeps the newest request it was started for. An older request never takes the run from it, so two requests far apart, as a player's before and after a seek, don't replace each other's runs: the older waits on the run when its segment is within reach, and is otherwise not found.
  - An older request may still start a run that reaches the newer one's segment too, as when a player asks for two segments at once after a seek and the later one starts its run first.
  - A request that has ended starts no run.
  - Its segments start at IDR frames, so the playlist marks them `EXT-X-INDEPENDENT-SEGMENTS` (RFC 8216 section 4.3.5.1), which a stream that copies the video leaves out, since a copied open GOP's leading frames refer back to the segment before.
- A stream that copies the video lists a segment at the first keyframe 6 s or more after the last one's start, from the keyframe index.
  - Its one run goes from the start, and a segment is the fragments whose own times, counted from the first fragment's, fall in it, within 5 ms, so an index that skips keyframes still starts each segment where it's listed.
  - HEVC is written tagged `hvc1`, and the run needs no libx264.
