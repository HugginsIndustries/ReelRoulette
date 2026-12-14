# Playback

How the server decides the way each item plays in a browser, how it writes and serves a remux or transcode stream, and how many it runs at once: Core's `Playback/` folder, and the server's `PlaybackDecisionService`, `PlaybackSessionService`, and `PlaybackStreamService`. The [architecture doc](../../../../docs/architecture.md) places these among the server's other parts, and `docs/design.md`'s The server chooses how each video plays gives the product's reasons.

## Decisions

- `PlaybackDecisionEngine` decides a mode, a delivery, a reason, and which streams a remux or transcode copies, by these rules, in order:
  - a photo plays directly;
  - a request saying the browser failed to play the item's last session transcodes both streams, since a file a browser rejected can look like one it plays;
  - a video without a probe result plays directly;
  - a first video or audio stream whose codec isn't among the hints transcodes;
  - a container that isn't among them remuxes;
  - a file with a VobSub subtitle track (ffprobe's `dvd_subtitle`) remuxes, since Safari hung on MP4s with one, loading nothing and reporting no error, and a stream leaves subtitles out;
  - a file whose first audio track is laced (`VideoProbe.FirstAudioLaced`) remuxes for a browser whose hints don't claim `PlaysLacedAudio`, as Firefox's don't, since Firefox gives every frame of a laced block the block's time and its path into Web Audio keeps only the first, while a stream's fragmented MP4 times each frame;
  - anything else plays directly.
- Direct playback is progressive, and a remux or transcode is HLS with fMP4 segments.
- A remux copies both streams, and a transcode copies the one the browser decodes when a stream copies it (`PlaybackMediaKeys.CopiesIntoHls`), so a container the browser doesn't play, a VobSub track, or laced sound transcodes when either stream can't be copied.
  - A stream copies video whose codec fMP4 holds, and only the audio `docs/design.md`'s A stream copies only audio every browser plays says, the same for every browser.
  - When only the audio keeps such a file from a remux, the decision's reason is `audioNotCopyable`, not the container's or the track's, since that's why it transcodes.
- The probe keeps every video, audio, subtitle, and data stream ffprobe names a codec for, with only its kind, codec, and tag for a subtitle or data stream, and no stream's tags or titles.
  - Copying the video also needs a keyframe index the server reads, since a stream copy can cut only at keyframes: an MKV's or WebM's Cues, or an MP4's or MOV's sample table (`PlaybackMediaKeys.KeepsKeyframeIndex`).
  - `PlaybackDecisionService` reads it (`KeyframeIndex`) when a decision copies the video, within 10 s, with a few small reads, even over a network share, and decides again without copying the video when it can't, such as for an MKV without Cues.
- The hints are three sets of fixed keys (`PlaybackMediaKeys`, whose comments say how a probe is keyed), containers played as one file, and video and audio codecs decoded in MP4, and the `PlaysLacedAudio` flag, whether the browser plays laced Matroska sound whole.
  - A codec or container without a key transcodes or remuxes.
  - An MP4 whose HEVC is tagged `hev1` has no container key, so it remuxes, which tags it `hvc1`.
  - The decision takes the file's extension too, never its path, since ffprobe names MP4 and MOV alike, and MKV and WebM alike.

## Keyframe index

- `KeyframeIndex` reads the first video track's keyframe times from the container's own index, never the media data: `MatroskaReader` follows the SeekHead to the Cues, and `Mp4SampleTable` reads the `moov`'s sample table through `Mp4Boxes`.
- Times are presentation times relative to the first keyframe, composition offsets included, so an open GOP's keyframes show where ffmpeg's do.
- A file without an index it reads gives none, rather than an empty list, so it transcodes.

## Audio lacing

- `MatroskaReader` also reads whether an MKV's or WebM's first audio track is laced, several frames to a block, as mkvmerge writes audio by default, since ffprobe doesn't say. `VideoProbeService` reads it after ffprobe, and the probe keeps it as `FirstAudioLaced`.
- It reads only that track's first block's flags: from the first Cluster, it enters Clusters and BlockGroups and steps over everything else by its size, reads each block's track number and steps over other tracks' blocks by their sizes, and gives up 16 MB past the first Cluster.
- In every laced MKV of a 540-MKV library, the first audio block was laced and started within 717 KB of the file's start (measured 2026-12-13 on the developer's desktop, reading each file's start from a network share), so one block answers for the file.

## Streams

- `PlaybackStreamService` lists every segment of a session's playlist up front, so a player knows the whole length and can seek anywhere.
- A session's stream is served beneath its media URL: `index.m3u8`, the playlist, names the init segment, `init.mp4`, and the segments, `{index}.m4s`, relative to itself, so the routes take them by name.
- Each segment has its own URL, and the server cuts its byte range from the run's file, rather than listing every segment's range with `EXT-X-BYTERANGE` (RFC 8216 section 4.3.2.2, https://www.rfc-editor.org/rfc/rfc8216#section-4.3.2.2): the playlist is served before any segment is written, so their ranges aren't known yet, and a transcode restarted at a seek writes a new file.
- Each ffmpeg run writes one fragmented MP4 through ffmpeg's MP4 muxer, `stream.mp4` in its own folder: an empty `moov`, the init segment, then a fragment, a `moof` and its `mdat`, at each keyframe.
  - A run that copies the video also cuts one each second within a GOP (`-frag_duration`, `CopiedFragmentMicroseconds`), so a segment of a long GOP is several fragments: Safari on the iPad never buffered a segment that was one fragment of 12.8 MB or more when it started there, but played segments of smaller ones (measured 2026-12-11, in the developer's retest of the movie library). A fragment cut while one track has no sample due may hold only the other's.
  - Runs keep the input's timestamps, delayed by a fixed offset, with no edit lists, so every run's fragments carry the same times and the same init segment.
  - ffmpeg's HLS muxer isn't used: it sets each segment's first video sample's composition offset to the stream's first, which moves an open GOP's keyframes.
  - Runs leave out the video's chapters (`-map_chapters -1`), which the MP4 muxer writes as a track of its own beside the video and audio.
  - A run that copies AC-3 or E-AC-3 audio writes the init segment only once its first fragment is cut (`delay_moov`): the muxer writes their setup box (`dac3`, `dec3`) from their first packets, and fails without it.
- `FragmentedMp4` indexes the file as it grows, only whole fragments, each with when its first video sample shows, if it has one, and whether that sample is a keyframe, from its flags, so a request never gets a half-written one.
  - The server answers the init segment and each segment as a byte range: the init segment kept in the session's own `init.mp4`, and a segment's span of fragments in the run's file.
  - It opens the file as it answers, under the session's gate, so a run that replaces the one that wrote it, which removes that run's folder, can't take it away before the response reads it.
  - Every run writes the same init segment, so it's answered as soon as any run's header is written. With no run yet, the init request starts one from the start, and never one in place of another, so a player resuming partway waits for no segment of that first run.
- A run starts at the first segment asked for, and starts again at one asked for before its start or more than 3 segments past the one it's writing, by the run's index read at the request.
  - Each segment request is numbered, and a run keeps the newest request it was started for. An older request never takes the run from it, so two requests far apart, as a player's before and after a seek, don't replace each other's runs: the older waits on the run when its segment is within reach, and is otherwise not found.
  - An older request may still start a run that reaches the newer one's segment too, as when a player asks for two segments at once after a seek and the later one starts its run first.
  - A request that would start a run in place of the session's waits 100 ms first (`RunGather`), and the requests that would too meanwhile start one run between them, as the requests that waited for the first keyframe do below: Safari resuming partway asks for its segment and then the one before, which the run for the first doesn't reach, and the second's run started about 90 ms after the first's.
  - The session's first run, which replaces none, starts at once.
  - A request that ends up starting a run for a newer request whose segment its own doesn't reach isn't found, as an older request's isn't.
  - A request that has ended starts no run.
  - A run started mid-video seeks with `-ss` before the input, to the segment's listed start.
- A stream that encodes the video lists a segment every 6 seconds and forces a keyframe at each, and none else, so each segment is one fragment.
- A stream that copies the video lists a segment at the first keyframe 6 s or more after the last one's start, from the keyframe index, which times them from the video's first keyframe.
  - A segment is the fragments from the first that starts at a keyframe at or after its listed start, by the fragment's own time counted from where the first keyframe shows in the runs' output, within 5 ms, up to the next segment's first. So each segment starts at a keyframe, and an index that skips keyframes still starts each segment where it's listed.
  - Where the first keyframe shows is the first fragment that starts at a keyframe in a run from the start, the same in every run, since runs keep the input's timestamps. Until a run has written it, a run starts from the start, and a request more than 3 segments past the start waits for it before choosing a run.
  - The requests that waited then start one run between them, for the newest, at the lowest segment any of them asked for that reaches the newest's: a player resuming partway asks for its segment and the ones just before it at once, and each would otherwise start its own run as it looked again.
  - A run started mid-video seeks 1 ms past its segment's keyframe, so it lands on the keyframe or one before: `-ss` counts from the file's start, never after its first keyframe, and ffmpeg seeks 3/23 s early in a video with B-frames. The fragments before the segment's start are skipped, and the segment's packets are the same as a run's from the start (measured 2026-12-11, ffmpeg n9.1, on open-GOP HEVC and H.264 clips and a 3-hour film).
  - HEVC is written tagged `hvc1`, and the run needs no libx264.
  - A copy gets no video from an AV1 file whose every random-access point is a hidden keyframe followed by a shown frame, as one film in the developer's library is: ffmpeg's AV1 parser takes a packet's type from its last shown frame, so no packet reads as a keyframe, and a stream copy drops every packet before the first. Its first segment never comes, and the WebUI's start limit retries it as a stream that encodes the video (measured 2026-12-11, ffmpeg n9.1).
- Every stream's playlist marks its segments `EXT-X-INDEPENDENT-SEGMENTS`, each decodable without the others (RFC 8216 section 4.3.5.1, https://www.rfc-editor.org/rfc/rfc8216#section-4.3.5.1).
  - A stream that encodes the video starts each segment at an IDR frame, so the tag holds.
  - A stream that copies the video lists it too: without it, Safari resuming partway also fetched the segments before the resume point, and those resumes stalled on the iPad, while streams that encode the video resumed.
  - For a copied open GOP it claims more than holds: a segment starts at a keyframe that may not be an IDR frame, and the frames shown before it refer back to the segment before, so a resume or seek there may drop or garble them. Apple's HLS authoring specification has video segments start with an IDR frame (item 7.4) and lists the tag when they do (items 9.11 and 9.12), https://developer.apple.com/documentation/http-live-streaming/hls-authoring-specification-for-apple-devices, and RFC 8216 says frames before a segment's first IDR are downloaded but possibly discarded (section 3).
- A run that copies the video stops once the segment it's writing starts 5 minutes or more past the newest segment asked of it, checked every 100 ms, since it goes about 90 times real time and a player whose buffer is full asks for nothing while it races on through a film the user may stop watching.
  - From a file the system has cached it goes far faster: a run wrote 867 MB in 1.09 s, so checks a second apart let it run minutes past the limit (measured 2026-12-11, from the server's `last.log` on the developer's desktop).
  - It keeps its folder and stays the session's run, answering the segments it wrote whole from its file, and a request past them starts a run there, which replaces it.
  - A segment it reached but never finished, as one whose next listed start has no keyframe fragment in what it wrote, caps its reach once a request finds it, so that request starts a run there too, rather than asking the stopped run again until its wait runs out.
  - A run that encodes the video goes on to the end, since its encode slot already paces it.

## Runs at once

- A run that encodes the video holds one of a set number of encode slots (`EncodeSlots` in `PlaybackStreamService`): `maxConcurrentVideoEncodes` in `core-settings.json`'s `playback` group, 2 by default, from 1 to 16.
  - A run that copies the video, a remux or a transcode of only the audio, takes none: it's bound by reading the file or encoding the audio, about 90 times real time, and ends quickly, so making it wait would only delay its play.
  - A run gives its slot back once, when it's stopped or its ffmpeg ends, as it does once it has written the whole video.
  - A run that replaces its session's own while that run still encodes, as at a seek, takes over its slot, so the seek doesn't wait behind other sessions. Once the session's run has finished, it has given its slot back, and a seek waits like any request.
- A request that would start a run with no slot free waits for one, first come, first served, within its 60-second wait. When the wait runs out there, it answers that the server is converting as many videos as its settings allow, rather than that the conversion is too slow.
  - The session keeps that reason, or the too-slow one, until a later request on it is answered, and its playlist answers it meanwhile, so a player that gives up on the segment and asks for the playlist, as the WebUI's recovery does, learns why rather than reading the playlist as playable.
  - A request that ends while waiting leaves the line and starts nothing, so it leaves no ffmpeg and no folder.
  - A waiting request looks again when its session's run changes or the session ends, so one whose session another request started a run for waits on that run, giving up its place, as when a player asks for the init segment and the first segment together.
  - A raised limit gives waiting requests their slots at once, and a lowered one stops no run but gives no slot out until fewer are taken.
  - Each wait is a `last.log` entry (`playback.stream`, `Queue`), with the slots taken and the limit, and a run that waited gives how long in its `Start` entry.
- `last.log` also records, without a file name or path:
  - each request on a stream, once its response ends (`Request`): the part asked for, `playlist`, `init`, or `segment` with its index, the request's `Range` header, if any, the outcome (`ready`, `notFound`, `failed`, or `cancelled` for one the player gave up on before its answer), how long the answer took, the bytes sent, whether the response went out whole, how long the request took in all, and where the session's run started. The routes log it through `PlaybackStreamService.StartRequest` once the response ends, aborted included, with the bytes `FileRangeStream` read for it, so the bytes are what the response really sent.
  - each run whose ffmpeg ends on its own (`End`), with its exit code and the last segment it wrote any of, but not one the server stopped, as one replaced or ended with its session.
  - each run that copies the video and stops far enough ahead (`Pause`), with where it started, the last segment it wrote whole, and the newest segment asked of it.
- A page plays one video at a time, so a session from a page, the client's `sessionId`, ends that page's earlier remux and transcode sessions as it starts (`PlaybackSessionService`), and stops their runs, whatever its own mode.
  - Earlier means the start arrived earlier: each start takes a ticket from the token store as its request arrives, before the route checks the item's file and the server decides, either of which can wait, on a network share or for a probe or the keyframe index, and a session replaces only its page's sessions from lower tickets. A start whose page already has a session from a higher ticket ends its own at once, its stream never made, with a `playback.tokens` `Overtaken` entry.
  - It leaves the page's direct sessions, which hold nothing but a token, and sessions from other pages or from none.
  - Whole sessions end, not only their runs, so a request still in flight on one, as a player's when its page moves on, can't start a run again. They answer as expired ones do.
  - The token store removes them in the same step that adds the new session, and names them in a `last.log` entry (`playback.tokens`, `Replace`) by their items' ids.
  - A page that stops or closes starts no session, so its run goes on until it has written its video, holding its slot until then, or, for a run that copies the video, until it's far enough ahead.
