using System.Collections.Concurrent;
using System.ComponentModel;
using System.Diagnostics;
using System.Globalization;
using System.Text;
using System.Text.Json.Nodes;
using ReelRoulette.Core.Library;
using ReelRoulette.Core.Playback;

namespace ReelRoulette.Server.Services;

/// <summary>Whether a stream's playlist, init segment, or segment is ready, unknown, or failed.</summary>
public enum PlaybackStreamAnswerKind
{
    Ready,

    /// <summary>No such session, which may have ended, or no such segment.</summary>
    NotFound,

    /// <summary>The server couldn't convert the video, for <see cref="PlaybackStreamAnswer.Failure"/>'s reason.</summary>
    Failed
}

/// <summary>The bytes of a written file from <paramref name="Offset"/>, <paramref name="Length"/> of them.</summary>
public sealed record PlaybackStreamFileRange(string Path, long Offset, long Length);

/// <summary>
/// A stream's answer: a playlist's text, or where in a written file the init segment or segment asked for is, or why
/// there's neither.
/// </summary>
public sealed record PlaybackStreamAnswer(
    PlaybackStreamAnswerKind Kind,
    string? Playlist = null,
    PlaybackStreamFileRange? Range = null,
    string? Failure = null)
{
    public static PlaybackStreamAnswer NotFound { get; } = new(PlaybackStreamAnswerKind.NotFound);

    public static PlaybackStreamAnswer ForPlaylist(string playlist) => new(PlaybackStreamAnswerKind.Ready, Playlist: playlist);

    public static PlaybackStreamAnswer ForRange(PlaybackStreamFileRange range) => new(PlaybackStreamAnswerKind.Ready, Range: range);

    public static PlaybackStreamAnswer ForFailure(string reason) => new(PlaybackStreamAnswerKind.Failed, Failure: reason);
}

/// <summary>
/// The HLS streams of remux and transcode sessions. Each session's playlist lists every segment before any is written,
/// so a player knows the whole length and can seek anywhere. An ffmpeg run writes one fragmented MP4 file, a fragment
/// per keyframe, into the session's own folder under <see cref="ServerDataPaths.StreamDirectory"/>, and the server
/// answers the init segment, the file's head, and each segment, a span of whole fragments, as they're written.
/// <list type="bullet">
/// <item>
/// A stream that encodes the video lists a segment every <see cref="SegmentSeconds"/> and forces a keyframe at each, so
/// each segment is one fragment. Its run starts at the first segment asked for, and starts again at one asked for before
/// its start or well past the one it's writing.
/// </item>
/// <item>
/// A stream that copies the video, which can be cut only at its keyframes, lists its segments from the keyframe times the
/// decision read from the container's index, each starting at the first keyframe <see cref="SegmentSeconds"/> or more
/// after the last one's start. Its one run, from the start, and a segment is the fragments whose own times fall in it,
/// so an index that skips keyframes still gives segments that start where the playlist says.
/// </item>
/// </list>
/// ffmpeg's HLS muxer isn't used: it rewrites the composition offset of each segment's first video sample to the
/// stream's first, which moves an open GOP's keyframes, while its MP4 muxer keeps them (measured 2026-12-11, ffmpeg n9.1
/// on the developer's desktop).
/// A session's run ends and its folder goes when the session ends, as <see cref="ServerMediaTokenStore.SessionsEnded"/>
/// says, and when the server stops, and the server removes folders a crash left when it starts. Each minute it sweeps
/// the media tokens, so sessions end as they expire.
/// </summary>
public sealed class PlaybackStreamService : BackgroundService
{
    internal const string LogComponent = "playback.stream";

    /// <summary>
    /// Each segment's length, as Apple's HLS authoring specification recommends: "Target durations SHOULD be 6 seconds"
    /// (item 7.5, https://developer.apple.com/documentation/http-live-streaming/hls-authoring-specification-for-apple-devices#general-authoring-requirements-media-segmentation).
    /// </summary>
    public const int SegmentSeconds = 6;

    /// <summary>
    /// How far past the segment a run is writing a request may ask and still wait for it, rather than start the run again
    /// there. A 1080p transcode ran about 13 times real time on a Ryzen 9 7950X (measured 2026-12-10, ffmpeg n9.1), so 3
    /// segments take under 2 s, about as long as starting again.
    /// </summary>
    internal const int RestartDistance = 3;

    /// <summary>
    /// The shortest last segment the playlist lists. A shorter remainder, such as audio running a frame past the video,
    /// may hold no video frame to start a segment at, so it joins the segment before it.
    /// </summary>
    internal const double ShortestLastSegmentSeconds = 1;

    /// <summary>How often the sweep removes expired media tokens, ending their sessions.</summary>
    public static readonly TimeSpan SweepInterval = TimeSpan.FromMinutes(1);

    /// <summary>How long a request waits for one segment before it gives up.</summary>
    internal static readonly TimeSpan SegmentWaitLimit = TimeSpan.FromSeconds(60);

    /// <summary>
    /// How much earlier than a segment's listed start a fragment may start and still begin it, in seconds. The index's times
    /// and ffmpeg's are each rounded to their own time base, such as Matroska's milliseconds, and 5 ms is under a frame
    /// even at 120 frames per second, so no earlier keyframe falls within it.
    /// </summary>
    internal const double FragmentStartTolerance = 0.005;

    internal const string NoH264Encoder =
        "The server's FFmpeg has no H.264 encoder (libx264), so it can't convert this video. ReelRoulette's README says which FFmpeg to install.";

    internal const string FfmpegNotRunnable = "The server couldn't run FFmpeg to convert this video.";
    internal const string ConversionFailed = "The server couldn't convert this video.";
    internal const string NoLength = "The server couldn't read this video's length, so it can't convert it.";
    internal const string ConversionTooSlow = "The server took too long converting this part of the video.";

    /// <summary>The playlist's name, under the session's media URL, which its segments' names are relative to.</summary>
    internal const string PlaylistFileName = "index.m3u8";

    /// <summary>The init segment's name, under the session's media URL and in its folder.</summary>
    internal const string InitFileName = "init.mp4";

    /// <summary>The extension of a segment's name, under the session's media URL, which is its index.</summary>
    internal const string SegmentFileExtension = ".m4s";

    /// <summary>The URL of a remux or transcode session's playlist, under its media URL.</summary>
    public static string PlaylistUrl(string sessionId) => $"{ServerMediaTokenStore.MediaUrl(sessionId)}/{PlaylistFileName}";

    private const string OutputFileName = "stream.mp4";

    /// <summary>
    /// Added to every run's timestamps, so a run from the video's start doesn't begin below zero: libx264's B-frames
    /// start its decode times a few frames early, and AAC's priming starts the audio 1024 samples early (measured
    /// 2026-12-10, ffmpeg n9.1 on the developer's desktop).
    /// </summary>
    private const int TimestampOffsetSeconds = 1;

    private static readonly TimeSpan PollInterval = TimeSpan.FromMilliseconds(100);
    private static readonly TimeSpan EncoderListTimeLimit = TimeSpan.FromSeconds(10);
    private static readonly TimeSpan StoppedRunWait = TimeSpan.FromSeconds(10);

    private readonly ServerMediaTokenStore _tokens;
    private readonly ILogger<PlaybackStreamService> _logger;
    private readonly TimeProvider _time;
    private readonly string _root;
    private readonly ConcurrentDictionary<string, StreamSession> _sessions = new(StringComparer.Ordinal);
    private readonly ConcurrentDictionary<string, byte> _undeletedFolders = new(StringComparer.Ordinal);
    private readonly object _encodersLock = new();
    private string _ffmpegPath = MediaTools.ResolveTool("ffmpeg");
    private IReadOnlyList<string> _ffmpegLeadingArguments = [];
    private Func<CancellationToken, Task<IReadOnlySet<string>?>> _readEncoders;
    private Task<IReadOnlySet<string>?>? _encoders;

    /// <param name="time">The clock the sweep runs on.</param>
    /// <param name="root">The streams folder, <see cref="ServerDataPaths.StreamDirectory"/> unless given.</param>
    public PlaybackStreamService(
        ServerMediaTokenStore tokens,
        ILogger<PlaybackStreamService> logger,
        TimeProvider? time = null,
        string? root = null)
    {
        _tokens = tokens;
        _logger = logger;
        _time = time ?? TimeProvider.System;
        _root = root ?? ServerDataPaths.StreamDirectory();
        _readEncoders = ReadEncodersAsync;
        tokens.SessionsEnded += EndSessions;
    }

    /// <summary>
    /// Gives remux or transcode session <paramref name="sessionId"/> its stream of <paramref name="item"/>, copying the
    /// streams <paramref name="decided"/> says, of the length in its probe result, or else the catalog's. No run starts
    /// until a segment is asked for.
    /// </summary>
    public void Add(string sessionId, CatalogPlaybackItem item, DecidedPlayback decided)
    {
        var decision = decided.Decision;
        if (decision.CopiesVideo && decided.KeyframeTimes is null)
        {
            throw new ArgumentException("A stream that copies the video needs its keyframe times.", nameof(decided));
        }

        var duration = decided.Probe?.DurationSeconds ??
                       (item.DurationTicks is long ticks and > 0 ? TimeSpan.FromTicks(ticks).TotalSeconds : null);
        var segmentDurations = duration is not { } length ? null
            : decision.CopiesVideo ? KeyframeSegmentDurations(decided.KeyframeTimes!, length)
            : EncodedSegmentDurations(length);
        var options = new StreamOptions(
            decision.CopiesVideo,
            decision.CopiesAudio,
            TagsHvc1: decision.CopiesVideo && decided.Probe?.FirstVideo?.Codec == "hevc");
        _sessions[sessionId] = new StreamSession(item.Id, item.FullPath, segmentDurations, Path.Combine(_root, sessionId), options);
    }

    /// <summary>
    /// The session's playlist, which lists every segment, with the init segment as <c>init.mp4</c> and segment n as
    /// <c>n.m4s</c>, or why the session can't stream, such as an ffmpeg without libx264, which the playlist's request
    /// already finds.
    /// </summary>
    public async Task<PlaybackStreamAnswer> ReadPlaylistAsync(string sessionId, CancellationToken cancellationToken)
    {
        if (!_sessions.TryGetValue(sessionId, out var session))
        {
            return PlaybackStreamAnswer.NotFound;
        }

        if (session.SegmentDurations is not { } durations)
        {
            return PlaybackStreamAnswer.ForFailure(NoLength);
        }

        if (await CheckEncodersAsync(session, cancellationToken) is { } failure)
        {
            return failure;
        }

        return session.Failure is { } reason
            ? PlaybackStreamAnswer.ForFailure(reason)
            : PlaybackStreamAnswer.ForPlaylist(Playlist(durations, independentSegments: !session.Options.CopiesVideo));
    }

    /// <summary>
    /// The session's init segment, once a run has written it. Every run writes the same one, so the first is kept for the
    /// session, in its own file. With no run yet, one starts at the first segment, and the init segment is answered as
    /// soon as its header is written, so a player resuming partway, whose next request starts a run there, waits for no
    /// segment of the first run. An init request never starts a run in place of another.
    /// </summary>
    public async Task<PlaybackStreamAnswer> OpenInitAsync(string sessionId, CancellationToken cancellationToken)
    {
        if (!_sessions.TryGetValue(sessionId, out var session))
        {
            return PlaybackStreamAnswer.NotFound;
        }

        if (session.Init is { } init)
        {
            return PlaybackStreamAnswer.ForRange(init);
        }

        if (session.SegmentDurations is not { } durations)
        {
            return PlaybackStreamAnswer.ForFailure(NoLength);
        }

        if (await CheckEncodersAsync(session, cancellationToken) is { } encoderFailure)
        {
            return encoderFailure;
        }

        return await WithinWaitLimitAsync(
            async waitLimit =>
            {
                while (true)
                {
                    StreamRun run;
                    lock (session.Gate)
                    {
                        if (Closed(session) is { } closed)
                        {
                            return closed;
                        }

                        if (session.Init is { } kept)
                        {
                            return PlaybackStreamAnswer.ForRange(kept);
                        }

                        if (session.Run is null)
                        {
                            waitLimit.ThrowIfCancellationRequested();
                            if (!StartRun(session, 0, durations.Count, SegmentRequest.None))
                            {
                                return PlaybackStreamAnswer.ForFailure(session.Failure ?? FfmpegNotRunnable);
                            }
                        }

                        run = session.Run!;
                    }

                    // Read before the output, so a run that has ended has written all it ever will.
                    var exited = run.Exited.IsCompleted;
                    if (!await run.ReadAsync(waitLimit))
                    {
                        Fail(session, ConversionFailed, "unreadableOutput", exitCode: null, run);
                        continue;
                    }

                    if (run.InitLength is not null)
                    {
                        lock (session.Gate)
                        {
                            // A run replaced since has had its folder removed, and the next one writes the same.
                            if (ReferenceEquals(session.Run, run))
                            {
                                KeepInit(session, run);
                            }
                        }

                        continue;
                    }

                    if (exited)
                    {
                        Fail(session, ConversionFailed, "ffmpegFailed", run.Exited.Result, run);
                        continue;
                    }

                    await Task.Delay(PollInterval, waitLimit);
                }
            },
            cancellationToken);
    }

    /// <summary>
    /// Segment <paramref name="index"/>, once written. A stream that copies the video starts its one run from the start. A
    /// stream that encodes the video starts a run at the segment when none is writing it soon, by what the run has written
    /// at the time, unless an earlier request than the run's would move it, as <see cref="ChooseRun"/> says. A request
    /// waits at most <see cref="SegmentWaitLimit"/> for it.
    /// </summary>
    public async Task<PlaybackStreamAnswer> OpenSegmentAsync(string sessionId, int index, CancellationToken cancellationToken)
    {
        if (!_sessions.TryGetValue(sessionId, out var session))
        {
            return PlaybackStreamAnswer.NotFound;
        }

        if (session.SegmentDurations is not { } durations)
        {
            return PlaybackStreamAnswer.ForFailure(NoLength);
        }

        var segmentCount = durations.Count;
        if (index < 0 || index >= segmentCount)
        {
            return PlaybackStreamAnswer.NotFound;
        }

        if (await CheckEncodersAsync(session, cancellationToken) is { } encoderFailure)
        {
            return encoderFailure;
        }

        SegmentRequest request;
        lock (session.Gate)
        {
            request = new SegmentRequest(++session.SegmentRequests, index);
        }

        return await WithinWaitLimitAsync(
            async waitLimit =>
            {
                while (true)
                {
                    // Indexes what the run has written before choosing, as a player whose buffer is full asks for nothing
                    // while the run writes on, and a seek to a segment already written waits on the run that wrote it.
                    var current = Volatile.Read(ref session.Run);
                    if (current is not null && !await current.ReadAsync(waitLimit))
                    {
                        Fail(session, ConversionFailed, "unreadableOutput", exitCode: null, current);
                    }

                    StreamRun run;
                    lock (session.Gate)
                    {
                        if (Closed(session) is { } closed)
                        {
                            return closed;
                        }

                        if (!ReferenceEquals(session.Run, current))
                        {
                            continue;
                        }

                        var choice = ChooseRun(session, request);
                        if (choice == RunChoice.None)
                        {
                            return PlaybackStreamAnswer.NotFound;
                        }

                        if (choice == RunChoice.Start)
                        {
                            // A request that has ended, as a player's after a seek, starts nothing.
                            waitLimit.ThrowIfCancellationRequested();
                            var startSegment = session.Options.CopiesVideo ? 0 : index;
                            var newest = session.Run is { Newest: var runs } && runs.Number > request.Number ? runs : request;
                            if (!StartRun(session, startSegment, segmentCount, newest))
                            {
                                return PlaybackStreamAnswer.ForFailure(session.Failure ?? FfmpegNotRunnable);
                            }
                        }

                        run = session.Run!;
                    }

                    if (await WaitForSegmentAsync(session, run, index, waitLimit) is { } answer)
                    {
                        return answer;
                    }
                }
            },
            cancellationToken);
    }

    /// <summary>Ends the session's stream: stops its worker and removes its folder.</summary>
    public void End(string sessionId)
    {
        if (!_sessions.TryRemove(sessionId, out var session))
        {
            return;
        }

        StreamRun? run;
        lock (session.Gate)
        {
            session.Ended = true;
            run = session.Run;
            session.Run = null;
        }

        if (run is not null)
        {
            StopRun(run);
        }

        DeleteFolder(session.Folder);
    }

    /// <summary>Removes the folders a crash left, then starts the sweep.</summary>
    public override Task StartAsync(CancellationToken cancellationToken)
    {
        RemoveLeftovers();
        return base.StartAsync(cancellationToken);
    }

    /// <summary>Stops the sweep, then ends every session's stream.</summary>
    public override async Task StopAsync(CancellationToken cancellationToken)
    {
        await base.StopAsync(cancellationToken);
        foreach (var sessionId in _sessions.Keys)
        {
            End(sessionId);
        }
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(SweepInterval, _time);
        try
        {
            while (await timer.WaitForNextTickAsync(stoppingToken))
            {
                try
                {
                    _tokens.RemoveExpired();
                    foreach (var folder in _undeletedFolders.Keys)
                    {
                        DeleteFolder(folder);
                    }
                }
                catch (Exception ex)
                {
                    _logger.LogWarning(ex, "The playback session sweep failed.");
                }
            }
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
        {
            // The server is stopping.
        }
    }

    /// <summary>Runs <paramref name="toolPath"/>, after <paramref name="leadingArguments"/>, in place of ffmpeg.</summary>
    internal void SetFfmpeg(string toolPath, IReadOnlyList<string> leadingArguments)
    {
        _ffmpegPath = toolPath;
        _ffmpegLeadingArguments = leadingArguments;
    }

    /// <summary>Reads the encoders ffmpeg has with <paramref name="read"/>, which answers null when ffmpeg can't run.</summary>
    internal void SetEncoderReader(Func<CancellationToken, Task<IReadOnlySet<string>?>> read)
    {
        lock (_encodersLock)
        {
            _readEncoders = read ?? throw new ArgumentNullException(nameof(read));
            _encoders = null;
        }
    }

    /// <summary>The session's folder, whether or not it exists.</summary>
    internal string SessionFolder(string sessionId) => Path.Combine(_root, sessionId);

    /// <summary>The segment the session's run started at, and its ffmpeg's process id, or null with no run.</summary>
    internal (int StartSegment, int ProcessId)? CurrentRun(string sessionId)
    {
        if (!_sessions.TryGetValue(sessionId, out var session))
        {
            return null;
        }

        lock (session.Gate)
        {
            return session.Run is { } run ? (run.StartSegment, run.Process.Id) : null;
        }
    }

    /// <summary>
    /// Each listed segment's length when the video is encoded: <see cref="SegmentSeconds"/>, and the remainder last, joined
    /// to the segment before it when shorter than <see cref="ShortestLastSegmentSeconds"/>.
    /// </summary>
    internal static IReadOnlyList<double> EncodedSegmentDurations(double durationSeconds)
    {
        var whole = (int)Math.Floor(durationSeconds / SegmentSeconds);
        var remainder = durationSeconds - whole * SegmentSeconds;
        var durations = Enumerable.Repeat((double)SegmentSeconds, whole).ToList();
        if (remainder >= ShortestLastSegmentSeconds || durations.Count == 0)
        {
            durations.Add(remainder);
        }
        else if (remainder > 0)
        {
            durations[^1] += remainder;
        }

        return durations;
    }

    /// <summary>
    /// Each listed segment's length when the video is copied: from its start, at a keyframe, to the next segment's, at the
    /// first keyframe <see cref="SegmentSeconds"/> or more later, and the last to the video's end. A sparse index gives
    /// longer segments, each still starting at a keyframe.
    /// </summary>
    /// <param name="keyframeTimes">The keyframes' times after the first, ascending, which starts the first segment.</param>
    internal static IReadOnlyList<double> KeyframeSegmentDurations(IReadOnlyList<TimeSpan> keyframeTimes, double durationSeconds)
    {
        var starts = new List<double> { 0 };
        foreach (var time in keyframeTimes)
        {
            var seconds = time.TotalSeconds;
            if (seconds >= durationSeconds)
            {
                break;
            }

            if (seconds >= starts[^1] + SegmentSeconds)
            {
                starts.Add(seconds);
            }
        }

        return starts.Select((start, index) => (index + 1 < starts.Count ? starts[index + 1] : durationSeconds) - start).ToList();
    }

    /// <summary>
    /// A playlist of every segment, by RFC 8216: a VOD playlist, which never changes (section 4.3.3.5), each EXTINF
    /// rounded to the nearest integer within the target duration (section 4.3.3.1), and EXT-X-MAP naming the init
    /// segment, which needs version 6 or higher (section 7), https://www.rfc-editor.org/rfc/rfc8216. EXT-X-INDEPENDENT-SEGMENTS
    /// says each segment decodes "without information from other segments" (section 4.3.5.1), which holds when the
    /// video is encoded, each segment starting at an IDR frame, but not for a copied video with open GOPs, whose frames
    /// before a segment's first keyframe refer back to the segment before.
    /// </summary>
    internal static string Playlist(IReadOnlyList<double> segmentDurations, bool independentSegments)
    {
        var target = (int)Math.Round(segmentDurations.Max(), MidpointRounding.AwayFromZero);
        var playlist = new StringBuilder()
            .Append("#EXTM3U\n")
            .Append("#EXT-X-VERSION:6\n")
            .Append(CultureInfo.InvariantCulture, $"#EXT-X-TARGETDURATION:{target}\n")
            .Append("#EXT-X-PLAYLIST-TYPE:VOD\n");
        if (independentSegments)
        {
            playlist.Append("#EXT-X-INDEPENDENT-SEGMENTS\n");
        }

        playlist.Append(CultureInfo.InvariantCulture, $"#EXT-X-MAP:URI=\"{InitFileName}\"\n");
        for (var index = 0; index < segmentDurations.Count; index++)
        {
            playlist
                .Append(CultureInfo.InvariantCulture, $"#EXTINF:{segmentDurations[index]:0.000000},\n")
                .Append(CultureInfo.InvariantCulture, $"{index}{SegmentFileExtension}\n");
        }

        return playlist.Append("#EXT-X-ENDLIST\n").ToString();
    }

    /// <summary>
    /// ffmpeg's arguments for a run from segment <paramref name="startSegment"/> of <paramref name="segmentCount"/>,
    /// copying or encoding each stream as <paramref name="options"/> says. A run that encodes the video forces a keyframe
    /// at each listed segment, and one started mid-video lines up with one from the start, segment for segment, with the
    /// same init segment. Both keep the input's timestamps, through <c>-copyts</c>, delayed by a fixed
    /// <c>-output_ts_offset</c>, and write each fragment's own decode time: without that, or with edit lists off and the
    /// muxer's shift to zero on, each run starts its times again at 0. Edit lists stay off, so each sample's own time is its
    /// presentation time and no player has to apply one: with them on, the init segment shifts the video by its first 2
    /// frames (measured 2026-12-10, ffmpeg n9.1 on the developer's desktop).
    /// </summary>
    internal static List<string> RunArguments(
        string inputPath,
        StreamOptions options,
        int startSegment,
        int segmentCount,
        string runFolder)
    {
        var arguments = new List<string> { "-hide_banner", "-nostdin", "-loglevel", "error" };
        if (startSegment > 0)
        {
            // Before -i, -ss seeks the input to the closest seek point before the position, and a transcode decodes and
            // drops the frames up to it, https://ffmpeg.org/ffmpeg.html#Main-options.
            arguments.AddRange(["-ss", (startSegment * SegmentSeconds).ToString(CultureInfo.InvariantCulture)]);
        }

        arguments.AddRange(
        [
            "-i", inputPath,
            // V is the video that isn't an attached picture, such as cover art, https://ffmpeg.org/ffmpeg.html#Stream-specifiers-1,
            // as the playback decision reads the first video stream, and ? lets a video without audio play.
            "-map", "0:V:0", "-map", "0:a:0?", "-sn", "-dn",
            // -copyts keeps the input's timestamps, https://ffmpeg.org/ffmpeg.html#Advanced-options, so every run times a
            // segment alike, and -output_ts_offset delays them all, https://ffmpeg.org/ffmpeg-formats.html#Format-Options.
            "-copyts",
            "-output_ts_offset", TimestampOffsetSeconds.ToString(CultureInfo.InvariantCulture)
        ]);
        if (options.CopiesVideo)
        {
            arguments.AddRange(["-c:v", "copy"]);
            if (options.TagsHvc1)
            {
                // Apple's HLS authoring specification asks for HEVC tagged hvc1 (item 1.10,
                // https://developer.apple.com/documentation/http-live-streaming/hls-authoring-specification-for-apple-devices#general-authoring-requirements-video).
                arguments.AddRange(["-tag:v", "hvc1"]);
            }
        }
        else
        {
            arguments.AddRange(
            [
                // H.264 High Profile, which Apple's HLS authoring specification prefers (items 1.3b and 1.4,
                // https://developer.apple.com/documentation/http-live-streaming/hls-authoring-specification-for-apple-devices#general-authoring-requirements-video),
                // in 8-bit 4:2:0, which every browser decodes, with libx264's options, https://ffmpeg.org/ffmpeg-codecs.html#libx264_002c-libx264rgb.
                "-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-profile:v", "high", "-pix_fmt", "yuv420p",
                // Fits the video within 1920×1080, keeping its aspect and never enlarging it, at an even size 4:2:0 needs,
                // https://ffmpeg.org/ffmpeg-filters.html#scale-1.
                "-vf", "scale=w='min(iw,1920)':h='min(ih,1080)':force_original_aspect_ratio=decrease:force_divisible_by=2",
                // A keyframe starts each listed segment, and none else, so each segment is one fragment. t counts from the
                // run's first frame and n_forced the keyframes forced so far, https://ffmpeg.org/ffmpeg.html#Advanced-Video-options,
                // in ffmpeg 6.1 and 8.0 as in 9.1 (forced_kf_apply subtracts the first frame's time,
                // https://github.com/FFmpeg/FFmpeg/blob/release/6.1/fftools/ffmpeg_enc.c and
                // https://github.com/FFmpeg/FFmpeg/blob/release/8.0/fftools/ffmpeg_enc.c).
                "-force_key_frames",
                string.Create(CultureInfo.InvariantCulture, $"expr:gte(t,n_forced*{SegmentSeconds})*lt(n_forced,{segmentCount - startSegment})"),
                "-x264-params", "keyint=infinite:scenecut=0"
            ]);
        }

        // ffmpeg's own AAC encoder, at a constant 192 kb/s, https://ffmpeg.org/ffmpeg-codecs.html#aac, in stereo, as -ac sets
        // the channel count, https://ffmpeg.org/ffmpeg.html#Audio-Options; both are the same in ffmpeg 6.1,
        // https://github.com/FFmpeg/FFmpeg/blob/release/6.1/doc/encoders.texi and
        // https://github.com/FFmpeg/FFmpeg/blob/release/6.1/doc/ffmpeg.texi.
        arguments.AddRange(options.CopiesAudio ? ["-c:a", "copy"] : ["-c:a", "aac", "-ac", "2", "-b:a", "192k"]);
        arguments.AddRange(
        [
            // The MP4 muxer, https://ffmpeg.org/ffmpeg-formats.html#MOV_002fMPEG_002d4_002fISOMBFF-muxers: an empty moov first,
            // the init segment, then a fragment at each keyframe, each holding its own decode time, with no edit lists and no
            // shift to zero. Without frag_discont, a run started mid-video starts its decode times again at 0. These flags and
            // options, and -flush_packets, are the same in ffmpeg 6.1 and 8.0 as in 9.1, in the MP4 muxer's options table,
            // https://github.com/FFmpeg/FFmpeg/blob/release/6.1/libavformat/movenc.c and
            // https://github.com/FFmpeg/FFmpeg/blob/release/8.0/libavformat/movenc.c, and the format options,
            // https://github.com/FFmpeg/FFmpeg/blob/release/6.1/libavformat/options_table.h and
            // https://github.com/FFmpeg/FFmpeg/blob/release/8.0/libavformat/options_table.h.
            "-f", "mp4", "-movflags", "frag_keyframe+empty_moov+default_base_moof+frag_discont",
            "-use_editlist", "0", "-avoid_negative_ts", "disabled",
            // Writes out each fragment as it's made, https://ffmpeg.org/ffmpeg-formats.html#Format-Options, rather than once
            // ffmpeg's output buffer fills, so a segment is served once its fragments are complete: without it, nothing past the
            // ftyp reached the file in the first 3 s of a real-time run (measured 2026-12-11, ffmpeg n9.1 on the developer's
            // desktop).
            "-flush_packets", "1",
            Path.Combine(runFolder, OutputFileName)
        ]);
        return arguments;
    }

    /// <summary>The names of the encoders in <c>ffmpeg -encoders</c>' output, listed after its line of dashes.</summary>
    internal static IReadOnlySet<string> ParseEncoders(string output)
    {
        var names = new HashSet<string>(StringComparer.Ordinal);
        var listed = false;
        foreach (var line in output.Split('\n'))
        {
            var fields = line.Split(' ', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
            if (!listed)
            {
                listed = fields is [var dashes] && dashes.Length > 0 && dashes.All(character => character == '-');
                continue;
            }

            if (fields.Length >= 2)
            {
                names.Add(fields[1]);
            }
        }

        return names;
    }

    /// <summary>
    /// Whether <paramref name="request"/> waits on the session's run, starts one at its segment in place of it, or can't be
    /// answered. A stream that encodes the video starts a run again for a segment before the run's start or more than
    /// <see cref="RestartDistance"/> past what it has written, but never takes the run from a newer request than its own,
    /// so two requests far apart, as a player's before and after a seek, don't replace each other's runs: the older waits
    /// on the newer's run when its segment is within reach, and is otherwise not found. An older request may still start a
    /// run that reaches the newer request's segment too, as when a player asks for two segments at once after a seek and
    /// the later one starts its run first. Called under the session's gate, with the run's index read.
    /// </summary>
    private static RunChoice ChooseRun(StreamSession session, SegmentRequest request)
    {
        if (session.Run is not { } run)
        {
            return RunChoice.Start;
        }

        var index = request.Index;
        if (session.Options.CopiesVideo ||
            (index >= run.StartSegment && index <= run.StartSegment + run.Fragments.Count + RestartDistance))
        {
            return RunChoice.Wait;
        }

        var newest = run.Newest;
        var reachesNewest = index <= newest.Index && newest.Index <= index + RestartDistance;
        return request.Number > newest.Number || reachesNewest ? RunChoice.Start : RunChoice.None;
    }

    /// <summary>The answer for a session that has ended or failed, or null while it can stream. Called under its gate.</summary>
    private static PlaybackStreamAnswer? Closed(StreamSession session) =>
        session.Ended ? PlaybackStreamAnswer.NotFound
        : session.Failure is { } failure ? PlaybackStreamAnswer.ForFailure(failure)
        : null;

    /// <summary>
    /// Runs <paramref name="wait"/> for at most <see cref="SegmentWaitLimit"/>, answering that the conversion is too slow
    /// when the limit ends it.
    /// </summary>
    private static async Task<PlaybackStreamAnswer> WithinWaitLimitAsync(
        Func<CancellationToken, Task<PlaybackStreamAnswer>> wait,
        CancellationToken cancellationToken)
    {
        using var waitLimit = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        waitLimit.CancelAfter(SegmentWaitLimit);
        try
        {
            return await wait(waitLimit.Token);
        }
        catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
        {
            return PlaybackStreamAnswer.ForFailure(ConversionTooSlow);
        }
    }

    /// <summary>
    /// Waits for the run to write all of segment <paramref name="index"/>, answering it, or answering null when the session
    /// ended or the run was replaced or failed, so the caller looks again.
    /// </summary>
    private async Task<PlaybackStreamAnswer?> WaitForSegmentAsync(
        StreamSession session,
        StreamRun run,
        int index,
        CancellationToken cancellationToken)
    {
        while (!session.Ended && ReferenceEquals(Volatile.Read(ref session.Run), run))
        {
            // Read before the fragments, so a run that has ended has written every one this indexes.
            var exited = run.Exited.IsCompleted;
            if (!await run.ReadAsync(cancellationToken))
            {
                Fail(session, ConversionFailed, "unreadableOutput", exitCode: null, run);
                return null;
            }

            var allWritten = exited && run.Exited.Result == 0;
            if (FindSegment(session, run, index, allWritten) is { } fragments)
            {
                lock (session.Gate)
                {
                    if (!ReferenceEquals(session.Run, run))
                    {
                        return null;
                    }

                    KeepInit(session, run);
                }

                // A run that wrote every fragment it had ends well, without one for a segment it never reached, or one the
                // index has and ffmpeg's keyframes don't.
                return fragments.Count > 0 ? PlaybackStreamAnswer.ForRange(run.Range(fragments)) : PlaybackStreamAnswer.NotFound;
            }

            if (exited)
            {
                Fail(session, ConversionFailed, "ffmpegFailed", run.Exited.Result, run);
                return null;
            }

            await Task.Delay(PollInterval, cancellationToken);
        }

        return null;
    }

    /// <summary>
    /// Segment <paramref name="index"/>'s fragments in the run's output once they're all written, empty for one the run
    /// will never write, or null until then. An encoded video's segment is its own fragment. A copied video's is the
    /// fragments that start from its listed start, within <see cref="FragmentStartTolerance"/>, to the next one's, by their
    /// times after the first fragment's, which starts the first segment.
    /// </summary>
    private static IReadOnlyList<FragmentedMp4.Fragment>? FindSegment(StreamSession session, StreamRun run, int index, bool allWritten)
    {
        var fragments = run.Fragments;
        if (!session.Options.CopiesVideo)
        {
            var position = index - run.StartSegment;
            return position < fragments.Count ? [fragments[position]] : allWritten ? [] : null;
        }

        var starts = session.SegmentStarts!;
        var first = FirstFragmentFrom(fragments, starts[index]);
        var stop = index + 1 < starts.Count ? FirstFragmentFrom(fragments, starts[index + 1]) : fragments.Count;
        if (stop == fragments.Count && !allWritten)
        {
            return null;
        }

        return fragments.Skip(first).Take(stop - first).ToList();
    }

    /// <summary>
    /// The first fragment that starts at or after <paramref name="seconds"/> into the video, within
    /// <see cref="FragmentStartTolerance"/>, by its time after the first fragment's; or the count when none does yet.
    /// </summary>
    internal static int FirstFragmentFrom(IReadOnlyList<FragmentedMp4.Fragment> fragments, double seconds)
    {
        for (var index = 0; index < fragments.Count; index++)
        {
            if (fragments[index].StartSeconds - fragments[0].StartSeconds >= seconds - FragmentStartTolerance)
            {
                return index;
            }
        }

        return fragments.Count;
    }

    /// <summary>
    /// Starts a run at <paramref name="startSegment"/> in place of the session's current one, for
    /// <paramref name="newest"/> and any older segment request, answering whether ffmpeg started. Called under the
    /// session's gate.
    /// </summary>
    private bool StartRun(StreamSession session, int startSegment, int segmentCount, SegmentRequest newest)
    {
        if (session.Run is { } previous)
        {
            session.Run = null;
            StopRun(previous);
        }

        session.Runs++;
        var runFolder = Path.Combine(session.Folder, "run-" + session.Runs.ToString(CultureInfo.InvariantCulture));
        var startInfo = new ProcessStartInfo
        {
            FileName = _ffmpegPath,
            UseShellExecute = false,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            CreateNoWindow = true
        };
        foreach (var argument in _ffmpegLeadingArguments.Concat(
                     RunArguments(session.FullPath, session.Options, startSegment, segmentCount, runFolder)))
        {
            startInfo.ArgumentList.Add(argument);
        }

        var process = new Process { StartInfo = startInfo };
        try
        {
            Directory.CreateDirectory(runFolder);
            process.Start();
        }
        catch (Exception ex) when (ex is Win32Exception or IOException or UnauthorizedAccessException or InvalidOperationException)
        {
            process.Dispose();
            Fail(session, FfmpegNotRunnable, "ffmpegNotRunnable", exitCode: null);
            return false;
        }

        // ffmpeg logs only errors, which can name the file, so they're read and dropped rather than kept.
        process.OutputDataReceived += (_, _) => { };
        process.ErrorDataReceived += (_, _) => { };
        process.BeginOutputReadLine();
        process.BeginErrorReadLine();
        session.Run = new StreamRun(startSegment, newest, runFolder, process);
        LogStart(session, startSegment, restarted: session.Runs > 1);
        return true;
    }

    /// <summary>Stops a run's ffmpeg and removes its folder, as far as it can.</summary>
    private void StopRun(StreamRun run)
    {
        try
        {
            if (!run.Process.HasExited)
            {
                run.Process.Kill(entireProcessTree: true);
            }

            run.Process.WaitForExit(StoppedRunWait);
        }
        catch (Exception ex) when (ex is InvalidOperationException or Win32Exception or NotSupportedException)
        {
            // It ended on its own.
        }

        run.Process.Dispose();
        DeleteFolder(run.Folder);
    }

    /// <summary>Keeps the run's init segment as the session's, in its own file, once. Called under the session's gate.</summary>
    private static void KeepInit(StreamSession session, StreamRun run)
    {
        if (session.Init is not null || run.InitLength is not { } length)
        {
            return;
        }

        var copy = session.InitPath + ".tmp";
        using (var output = File.Create(copy))
        using (var input = new FileStream(run.OutputPath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
        {
            var head = new byte[length];
            input.ReadExactly(head);
            output.Write(head);
        }

        File.Move(copy, session.InitPath, overwrite: true);
        session.Init = new PlaybackStreamFileRange(session.InitPath, 0, length);
    }

    /// <summary>Marks the session failed, once, with a <c>last.log</c> warning. Not for a run already replaced.</summary>
    private void Fail(StreamSession session, string reason, string reasonName, int? exitCode, StreamRun? run = null)
    {
        lock (session.Gate)
        {
            if (session.Failure is not null || session.Ended || (run is not null && !ReferenceEquals(session.Run, run)))
            {
                return;
            }

            session.Failure = reason;
        }

        var data = new JsonObject { ["itemId"] = session.ItemId, ["reason"] = reasonName };
        if (exitCode is { } code)
        {
            data["exitCode"] = code;
        }

        using var scope = _logger.BeginScope(new ServerLogFields(ServerLogCategory.Action, LogComponent, "Fail", data));
        _logger.LogWarning("Stream of item {ItemId} failed ({Reason}).", session.ItemId, reasonName);
    }

    private void LogStart(StreamSession session, int startSegment, bool restarted)
    {
        var data = new JsonObject
        {
            ["itemId"] = session.ItemId,
            ["segment"] = startSegment,
            ["restarted"] = restarted,
            ["copiesVideo"] = session.Options.CopiesVideo,
            ["copiesAudio"] = session.Options.CopiesAudio
        };
        using var scope = _logger.BeginScope(new ServerLogFields(ServerLogCategory.Action, LogComponent, "Start", data));
        _logger.LogInformation("Stream of item {ItemId} started at segment {Segment}.", session.ItemId, startSegment);
    }

    /// <summary>
    /// The session's failure when it encodes the video and this server's ffmpeg can't, which fails the session, or null
    /// when it can or the session copies the video.
    /// </summary>
    private async Task<PlaybackStreamAnswer?> CheckEncodersAsync(StreamSession session, CancellationToken cancellationToken)
    {
        if (session.Options.CopiesVideo || await EncoderFailureAsync(cancellationToken) is not { } reason)
        {
            return null;
        }

        Fail(session, reason, reason == NoH264Encoder ? "noH264Encoder" : "ffmpegNotRunnable", exitCode: null);
        return PlaybackStreamAnswer.ForFailure(reason);
    }

    /// <summary>
    /// The reason a stream that encodes the video fails on this server's ffmpeg, or null when it has libx264. A read that
    /// lists ffmpeg's encoders is kept for every session. One that fails, such as when a virus scan holds up ffmpeg's
    /// first run, fails the session that asked, and the next session reads them again.
    /// </summary>
    private async Task<string?> EncoderFailureAsync(CancellationToken cancellationToken)
    {
        Task<IReadOnlySet<string>?> read;
        lock (_encodersLock)
        {
            read = _encoders ??= _readEncoders(CancellationToken.None);
        }

        var encoders = await read.WaitAsync(cancellationToken);
        if (encoders is null)
        {
            lock (_encodersLock)
            {
                if (ReferenceEquals(_encoders, read))
                {
                    _encoders = null;
                }
            }

            return FfmpegNotRunnable;
        }

        return encoders.Contains("libx264") ? null : NoH264Encoder;
    }

    private async Task<IReadOnlySet<string>?> ReadEncodersAsync(CancellationToken cancellationToken)
    {
        try
        {
            var run = await MediaTools.RunAsync(
                _ffmpegPath,
                [.. _ffmpegLeadingArguments, "-hide_banner", "-encoders"],
                EncoderListTimeLimit,
                cancellationToken);
            return !run.TimedOut && run.ExitCode == 0 ? ParseEncoders(run.StandardOutput) : null;
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            return null;
        }
    }

    /// <summary>Ends the sessions the token store removed, off the thread that removed them.</summary>
    private void EndSessions(IReadOnlyList<string> sessionIds)
    {
        var ended = sessionIds.Where(_sessions.ContainsKey).ToList();
        if (ended.Count == 0)
        {
            return;
        }

        _ = Task.Run(() =>
        {
            foreach (var sessionId in ended)
            {
                try
                {
                    End(sessionId);
                }
                catch (Exception ex)
                {
                    _logger.LogWarning(ex, "Ending an expired playback session's stream failed.");
                }
            }
        });
    }

    private void RemoveLeftovers()
    {
        if (!Directory.Exists(_root))
        {
            return;
        }

        foreach (var folder in Directory.EnumerateDirectories(_root))
        {
            DeleteFolder(folder);
        }
    }

    /// <summary>
    /// Deletes a folder, or keeps it for the next sweep when something still holds a file in it, as Windows refuses to
    /// delete a file a response has open.
    /// </summary>
    private void DeleteFolder(string folder)
    {
        try
        {
            if (Directory.Exists(folder))
            {
                Directory.Delete(folder, recursive: true);
            }

            _undeletedFolders.TryRemove(folder, out _);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            _undeletedFolders[folder] = 0;
        }
    }

    /// <summary>
    /// A request for segment <paramref name="Index"/>, the session's <paramref name="Number"/>th, counted from 1, or
    /// <see cref="None"/> for a run an init request started, which every segment request is newer than.
    /// </summary>
    private readonly record struct SegmentRequest(int Number, int Index)
    {
        public static SegmentRequest None => default;
    }

    /// <summary>What a segment request does about the session's run.</summary>
    private enum RunChoice
    {
        Wait,
        Start,

        /// <summary>Nothing: the run belongs to a newer request, and the segment is out of its reach.</summary>
        None
    }

    /// <summary>
    /// Which streams a session's runs copy as they are, rather than encode, and whether a copied HEVC video is tagged
    /// <c>hvc1</c>.
    /// </summary>
    internal sealed record StreamOptions(bool CopiesVideo, bool CopiesAudio, bool TagsHvc1);

    private sealed class StreamSession(
        string itemId,
        string fullPath,
        IReadOnlyList<double>? segmentDurations,
        string folder,
        StreamOptions options)
    {
        public string ItemId { get; } = itemId;

        public string FullPath { get; } = fullPath;

        /// <summary>The listed segments' lengths, or null when neither the video's probe result nor the catalog has its length.</summary>
        public IReadOnlyList<double>? SegmentDurations { get; } = segmentDurations;

        /// <summary>When each listed segment starts, in seconds, or null without their lengths.</summary>
        public IReadOnlyList<double>? SegmentStarts { get; } = segmentDurations is null ? null : StartsOf(segmentDurations);

        public string Folder { get; } = folder;

        public StreamOptions Options { get; } = options;

        public string InitPath => Path.Combine(Folder, InitFileName);

        /// <summary>The init segment kept in <see cref="InitPath"/>, or null before a run has written one. Set under <see cref="Gate"/>.</summary>
        public PlaybackStreamFileRange? Init
        {
            get => Volatile.Read(ref _init);
            set => Volatile.Write(ref _init, value);
        }

        private PlaybackStreamFileRange? _init;

        /// <summary>Guards the session's run, failure, and end.</summary>
        public object Gate { get; } = new();

        /// <summary>The run writing segments now, or null before the first and after the end. Changed under <see cref="Gate"/>.</summary>
        public StreamRun? Run;

        /// <summary>How many runs the session has started, which names each run's folder.</summary>
        public int Runs { get; set; }

        /// <summary>How many segment requests the session has had, which numbers each from 1. Changed under <see cref="Gate"/>.</summary>
        public int SegmentRequests { get; set; }

        /// <summary>Why the session can't stream, once it can't, for every later request.</summary>
        public string? Failure { get; set; }

        public bool Ended { get; set; }

        private static List<double> StartsOf(IReadOnlyList<double> durations)
        {
            var starts = new List<double>(durations.Count);
            var start = 0.0;
            foreach (var duration in durations)
            {
                starts.Add(start);
                start += duration;
            }

            return starts;
        }
    }

    /// <summary>
    /// One ffmpeg run, writing segments from <see cref="StartSegment"/> on into its own folder's fragmented MP4, which it
    /// indexes as it's written.
    /// </summary>
    private sealed class StreamRun
    {
        private readonly FragmentedMp4 _index = new();
        private readonly SemaphoreSlim _reading = new(1, 1);
        private Indexed _indexed = new(null, []);

        public StreamRun(int startSegment, SegmentRequest newest, string folder, Process process)
        {
            StartSegment = startSegment;
            Newest = newest;
            Folder = folder;
            Process = process;
            Exited = WaitForExitCodeAsync(process);
        }

        public int StartSegment { get; }

        /// <summary>The newest segment request the run was started for, which no older request takes it from.</summary>
        public SegmentRequest Newest { get; }

        public string Folder { get; }

        public Process Process { get; }

        /// <summary>The run's exit code, once it ends.</summary>
        public Task<int> Exited { get; }

        public string OutputPath => Path.Combine(Folder, OutputFileName);

        /// <summary>The init segment's length at the start of the output, or null before it's written, as of the last read.</summary>
        public long? InitLength => Volatile.Read(ref _indexed).InitLength;

        /// <summary>The output's complete fragments, as of the last read.</summary>
        public IReadOnlyList<FragmentedMp4.Fragment> Fragments => Volatile.Read(ref _indexed).Fragments;

        /// <summary>Indexes the fragments written since the last read, answering false when the output isn't fragmented MP4 this reads.</summary>
        public async Task<bool> ReadAsync(CancellationToken cancellationToken)
        {
            await _reading.WaitAsync(cancellationToken);
            try
            {
                if (!File.Exists(OutputPath))
                {
                    return true;
                }

                // ffmpeg is still writing it.
                await using var output = new FileStream(
                    OutputPath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete, bufferSize: 4096, useAsync: true);
                var read = await _index.ReadAsync(output, cancellationToken);
                if (_index.InitLength != _indexed.InitLength || _index.Fragments.Count != _indexed.Fragments.Count)
                {
                    Volatile.Write(ref _indexed, new Indexed(_index.InitLength, [.. _index.Fragments]));
                }

                return read;
            }
            catch (Exception ex) when (ex is FileNotFoundException or DirectoryNotFoundException)
            {
                // The run was stopped and its folder removed.
                return true;
            }
            finally
            {
                _reading.Release();
            }
        }

        /// <summary>Where consecutive <paramref name="fragments"/> are in the output.</summary>
        public PlaybackStreamFileRange Range(IReadOnlyList<FragmentedMp4.Fragment> fragments) =>
            new(OutputPath, fragments[0].Offset, fragments[^1].Offset + fragments[^1].Length - fragments[0].Offset);

        /// <summary>The exit code, or -1 for a run stopped and disposed before it was read.</summary>
        private static async Task<int> WaitForExitCodeAsync(Process process)
        {
            try
            {
                await process.WaitForExitAsync();
                return process.ExitCode;
            }
            catch (InvalidOperationException)
            {
                return -1;
            }
        }

        /// <summary>A read's index, which requests read while the next read goes on.</summary>
        private sealed record Indexed(long? InitLength, IReadOnlyList<FragmentedMp4.Fragment> Fragments);
    }
}
