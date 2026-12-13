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

/// <summary>Which part of a session's stream a request asks for.</summary>
public enum PlaybackStreamPart
{
    Playlist,
    Init,
    Segment
}

/// <summary>
/// The bytes of a written file from <paramref name="Offset"/>, <paramref name="Length"/> of them, in <paramref name="File"/>,
/// opened as the answer was given, so a run replaced since, which removes its folder, can't take them away.
/// </summary>
public sealed record PlaybackStreamFileRange(FileStream File, long Offset, long Length);

/// <summary>
/// A stream's answer: a playlist's text, or where in a written file the init segment or segment asked for is, or why
/// there's neither. Its reader disposes it, letting go of the file.
/// </summary>
public sealed record PlaybackStreamAnswer(
    PlaybackStreamAnswerKind Kind,
    string? Playlist = null,
    PlaybackStreamFileRange? Range = null,
    string? Failure = null) : IDisposable
{
    public static PlaybackStreamAnswer NotFound { get; } = new(PlaybackStreamAnswerKind.NotFound);

    public static PlaybackStreamAnswer ForPlaylist(string playlist) => new(PlaybackStreamAnswerKind.Ready, Playlist: playlist);

    public static PlaybackStreamAnswer ForRange(PlaybackStreamFileRange range) => new(PlaybackStreamAnswerKind.Ready, Range: range);

    public static PlaybackStreamAnswer ForFailure(string reason) => new(PlaybackStreamAnswerKind.Failed, Failure: reason);

    public void Dispose() => Range?.File.Dispose();
}

/// <summary>What a session's stream is doing, for diagnostics.</summary>
public enum PlaybackConversion
{
    /// <summary>No run: a direct session, or a stream no request has asked for yet.</summary>
    None,

    /// <summary>A request waits for an encode slot to start a run.</summary>
    Waiting,

    /// <summary>A run's ffmpeg is writing segments.</summary>
    Running,

    /// <summary>
    /// A run that copies the video stopped once it was far enough ahead of the player, and its segments are served from its
    /// files until a request past them starts a run there.
    /// </summary>
    Paused,

    /// <summary>The run's ffmpeg wrote to the end of the video, and its segments are served from its files.</summary>
    Finished,

    /// <summary>The stream can't be served, for every later request, or its run's ffmpeg ended with an error.</summary>
    Failed
}

/// <summary>What a session's stream is doing, and whether its runs encode the video, so take an encode slot.</summary>
public sealed record PlaybackStreamActivity(PlaybackConversion Conversion, bool EncodesVideo);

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
/// after the last one's start. Its run starts at the first segment asked for, and starts again at a seek before its
/// start or well past the one it's writing, as an encoded video's does, and pauses once it's far enough ahead of the
/// player. A segment is the fragments from the first that starts at a keyframe at its listed start to the next
/// segment's, so an index that skips keyframes still gives segments that start where the playlist says.
/// </item>
/// </list>
/// ffmpeg's HLS muxer isn't used: it rewrites the composition offset of each segment's first video sample to the
/// stream's first, which moves an open GOP's keyframes, while its MP4 muxer keeps them (measured 2026-12-11, ffmpeg n9.1
/// on the developer's desktop).
/// A run that encodes the video takes one of <see cref="PlaybackSettingsSnapshot.MaxConcurrentVideoEncodes"/> slots, and
/// a request that would start one with none free waits its turn, as <see cref="EncodeSlots"/> says.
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
    /// segments take under 2 s, about as long as starting again. A run that copies the video, its pace set by encoding the
    /// audio, ran about 90 times real time from the NAS (measured 2026-12-11, ffmpeg n9.1, on the developer's desktop), so 3
    /// segments take it a fraction of a second.
    /// </summary>
    internal const int RestartDistance = 3;

    /// <summary>
    /// How far past its segment's keyframe a run that copies the video seeks, in seconds: under a frame even at 240 frames
    /// per second, so no later keyframe falls within it, and enough that the index's time and ffmpeg's, each rounded its own
    /// way, never put the seek before the keyframe.
    /// </summary>
    internal const double KeyframeSeekMargin = 0.001;

    /// <summary>
    /// How long a run that copies the video lets a fragment run before it starts another, within a GOP as at each keyframe,
    /// in microseconds, as ffmpeg's MP4 muxer takes it. A copy's GOP can run 10 s or more, and Safari on the developer's iPad
    /// never buffered a segment that was one fragment of 12.8 MB or more when it started playing there, though it played
    /// segments of many smaller fragments as large (measured 2026-12-11 in the developer's retest); an encoded video's
    /// segment is one fragment of a few seconds.
    /// </summary>
    internal const int CopiedFragmentMicroseconds = 1_000_000;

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
    /// How far a run that copies the video writes past the newest segment asked of it before it stops, keeping what it
    /// wrote. A copy goes about 90 times real time from the NAS, so a player whose buffer is full would otherwise have it
    /// copy the rest of a film in minutes, one the user may stop watching.
    /// </summary>
    internal static readonly TimeSpan AheadLimit = TimeSpan.FromMinutes(5);

    /// <summary>
    /// How long a request that would start a run in place of the session's run waits first, gathering the others a player
    /// asks for at once, so they start one run between them, as <see cref="RunStart"/> says. Safari resuming partway asks
    /// for the segment it seeks into and then the one before, and the second's run started 85 to 91 ms after the first's
    /// (measured 2026-12-11, from the server's <c>last.log</c> of an iPad Pro with iPadOS's Safari, over the LAN).
    /// </summary>
    internal static readonly TimeSpan RunGather = TimeSpan.FromMilliseconds(100);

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

    internal const string EncodesAtLimit =
        "The server is converting as many videos as its settings allow, and none finished in time for this one.";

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

    /// <summary>
    /// How often a waiting request looks again, and how often a run that copies the video is checked against
    /// <see cref="AheadLimit"/>: a run copying a film the system had cached wrote 867 MB in 1.09 s, so checks a second apart
    /// let it run minutes past the limit (measured 2026-12-11, from the server's <c>last.log</c> and run files on the
    /// developer's desktop).
    /// </summary>
    private static readonly TimeSpan PollInterval = TimeSpan.FromMilliseconds(100);
    private static readonly TimeSpan EncoderListTimeLimit = TimeSpan.FromSeconds(10);
    private static readonly TimeSpan StoppedRunWait = TimeSpan.FromSeconds(10);

    private readonly ServerMediaTokenStore _tokens;
    private readonly EncodeSlots _encodeSlots;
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
    private TimeSpan _segmentWaitLimit = SegmentWaitLimit;
    private TimeSpan _aheadLimit = AheadLimit;
    private TimeSpan _aheadCheckInterval = PollInterval;
    private Func<CancellationToken, Task> _runGather = cancellationToken => Task.Delay(RunGather, cancellationToken);

    /// <param name="settings">The settings whose playback group limits the runs that encode the video.</param>
    /// <param name="time">The clock the sweep runs on.</param>
    /// <param name="root">The streams folder, <see cref="ServerDataPaths.StreamDirectory"/> unless given.</param>
    public PlaybackStreamService(
        ServerMediaTokenStore tokens,
        CoreSettingsService settings,
        ILogger<PlaybackStreamService> logger,
        TimeProvider? time = null,
        string? root = null)
    {
        _tokens = tokens;
        _logger = logger;
        _time = time ?? TimeProvider.System;
        _root = root ?? ServerDataPaths.StreamDirectory();
        _readEncoders = ReadEncodersAsync;
        _encodeSlots = new EncodeSlots(settings.GetPlaybackSettings().MaxConcurrentVideoEncodes);
        settings.PlaybackSettingsChanged += changed => _encodeSlots.SetLimit(changed.MaxConcurrentVideoEncodes);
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
        _sessions[sessionId] = new StreamSession(
            item.Id,
            item.FullPath,
            segmentDurations,
            Path.Combine(_root, sessionId),
            OptionsFor(decided),
            decision.EncodesVideo);
    }

    /// <summary>
    /// What a session's runs copy and how they write it, from its decision and the video's probe result. Copied AC-3 or
    /// E-AC-3 audio delays the init segment: ffmpeg's MP4 muxer writes their setup box from their first packets, and with an
    /// empty moov written first it fails, "Cannot write moov atom before AC3 packets. Set the delay_moov flag to fix this."
    /// (measured 2026-12-11, ffmpeg n9.1). Apple's HLS authoring specification counts both among the multichannel audio
    /// codecs (item 2.5, https://developer.apple.com/documentation/http-live-streaming/hls-authoring-specification-for-apple-devices#general-authoring-requirements-audio).
    /// </summary>
    internal static StreamOptions OptionsFor(DecidedPlayback decided)
    {
        var decision = decided.Decision;
        return new StreamOptions(
            decision.CopiesVideo,
            decision.CopiesAudio,
            TagsHvc1: decision.CopiesVideo && decided.Probe?.FirstVideo?.Codec == "hevc",
            DelaysInit: decision.CopiesAudio && decided.Probe?.FirstAudio?.Codec is "ac3" or "eac3");
    }

    /// <summary>
    /// The session's playlist, which lists every segment, with the init segment as <c>init.mp4</c> and segment n as
    /// <c>n.m4s</c>, or why the session can't stream, such as an ffmpeg without libx264, which the playlist's request
    /// already finds, or why its last request that waited past <see cref="SegmentWaitLimit"/> failed, until a later one is
    /// answered, so a player that asks for the playlist after a segment failed learns why.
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

        string? reason;
        lock (session.Gate)
        {
            reason = session.Failure ?? session.WaitLimitFailure;
        }

        return reason is not null ? PlaybackStreamAnswer.ForFailure(reason) : PlaybackStreamAnswer.ForPlaylist(Playlist(durations));
    }

    /// <summary>
    /// The session's init segment, once a run has written it. Every run writes the same one, so the first is kept for the
    /// session, in its own file. With no run yet, one starts at the first segment, and the init segment is answered as
    /// soon as its header is written, so a player resuming partway, whose next request starts a run there, waits for no
    /// segment of the first run. An init request never starts a run in place of another.
    /// </summary>
    public async Task<PlaybackStreamAnswer> OpenInitAsync(string sessionId, CancellationToken cancellationToken) =>
        _sessions.TryGetValue(sessionId, out var session)
            ? await ReadInitAsync(session, cancellationToken)
            : PlaybackStreamAnswer.NotFound;

    private async Task<PlaybackStreamAnswer> ReadInitAsync(StreamSession session, CancellationToken cancellationToken)
    {
        lock (session.Gate)
        {
            if (OpenKeptInit(session) is { } init)
            {
                return init;
            }
        }

        if (session.SegmentDurations is not { } durations)
        {
            return PlaybackStreamAnswer.ForFailure(NoLength);
        }

        if (await CheckEncodersAsync(session, cancellationToken) is { } encoderFailure)
        {
            return encoderFailure;
        }

        using var turn = new EncodeTurn();
        return await WithinWaitLimitAsync(
            session,
            turn,
            async waitLimit =>
            {
                while (true)
                {
                    StreamRun? run = null;
                    CancellationToken? queued = null;
                    lock (session.Gate)
                    {
                        if (Closed(session) is { } closed)
                        {
                            return closed;
                        }

                        if (OpenKeptInit(session) is { } kept)
                        {
                            return kept;
                        }

                        if (session.Run is null)
                        {
                            waitLimit.ThrowIfCancellationRequested();
                            if (!TryTakeSlot(session, turn))
                            {
                                queued = session.RunChange.Token;
                            }
                            else if (!StartRun(session, 0, durations.Count, SegmentRequest.None, turn))
                            {
                                return PlaybackStreamAnswer.ForFailure(session.Failure ?? FfmpegNotRunnable);
                            }
                        }

                        if (queued is null)
                        {
                            run = session.Run!;
                            turn.ReleaseUnused();
                        }
                    }

                    if (queued is { } runChange)
                    {
                        await WaitForTurnAsync(session, turn, runChange, waitLimit);
                        continue;
                    }

                    // Read before the output, so a run that has ended has written all it ever will.
                    var exited = run!.Exited.IsCompleted;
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
    /// Segment <paramref name="index"/>, once written. A run starts at the segment when none is writing it soon, by what the
    /// run has written at the time, unless an earlier request than the run's would move it, as <see cref="ChooseRun"/> says.
    /// A request that would start a run in place of the session's waits <see cref="RunGather"/> first, gathering the others
    /// a player asks for at once. A stream that copies the video lists its segments from where its first keyframe shows, so
    /// until a run from the start has written that keyframe, a request for a segment past its reach starts that run, if
    /// none is going, and waits for it before choosing. The requests that waited or gathered start one run between them, as
    /// <see cref="RunStart"/> says. A request waits at most <see cref="SegmentWaitLimit"/> for its segment.
    /// </summary>
    public async Task<PlaybackStreamAnswer> OpenSegmentAsync(string sessionId, int index, CancellationToken cancellationToken) =>
        _sessions.TryGetValue(sessionId, out var session)
            ? await ReadSegmentAsync(session, index, cancellationToken)
            : PlaybackStreamAnswer.NotFound;

    /// <summary>
    /// Starts timing a request for <paramref name="part"/> of session <paramref name="sessionId"/>'s stream, segment
    /// <paramref name="segment"/> for a segment, asking for the range <paramref name="range"/>, if any, which its route logs
    /// once its response ends, as <see cref="StreamRequest"/> says; null for a session this doesn't hold, whose request
    /// isn't logged.
    /// </summary>
    public StreamRequest? StartRequest(string sessionId, PlaybackStreamPart part, int segment, string? range) =>
        _sessions.TryGetValue(sessionId, out var session)
            ? new StreamRequest(this, session.ItemId, () => Volatile.Read(ref session.Run)?.StartSegment, part, segment, range)
            : null;

    private async Task<PlaybackStreamAnswer> ReadSegmentAsync(StreamSession session, int index, CancellationToken cancellationToken)
    {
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

        using var turn = new EncodeTurn();
        return await WithinWaitLimitAsync(
            session,
            turn,
            async waitLimit =>
            {
                // Whether the request is among the session's start waiters, and whether it has gathered the others once.
                var waitsToStart = false;
                var gathered = false;
                try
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

                        StreamRun? run = null;
                        CancellationToken? queued = null;
                        var firstKeyframeUnknown = false;
                        var gathers = false;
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

                            if (session.Options.CopiesVideo)
                            {
                                session.FirstKeyframeSeconds ??= current?.FirstKeyframeSeconds;
                            }

                            var choice = ChooseRun(session, request);
                            if (choice == RunChoice.None)
                            {
                                return PlaybackStreamAnswer.NotFound;
                            }

                            // Before starting a run in place of the session's, a request gathers the others a player asks for
                            // at once. The session's first run, which replaces none, starts at once.
                            gathers = choice == RunChoice.Start && !gathered && session.Run is not null;
                            if (choice == RunChoice.Start && !gathers)
                            {
                                // A request that has ended, as a player's after a seek, starts nothing.
                                waitLimit.ThrowIfCancellationRequested();
                                var (startSegment, newest) = RunStart(session, request);
                                if (!TryTakeSlot(session, turn))
                                {
                                    queued = session.RunChange.Token;
                                }
                                else if (!StartRun(session, startSegment, segmentCount, newest, turn))
                                {
                                    return PlaybackStreamAnswer.ForFailure(session.Failure ?? FfmpegNotRunnable);
                                }
                                else if (ChooseRun(session, request) == RunChoice.None)
                                {
                                    // The run is for the newest of the requests waiting to start one, which this one's segment
                                    // can be too far from, as an older request's is when it isn't found.
                                    return PlaybackStreamAnswer.NotFound;
                                }
                            }

                            if (queued is null)
                            {
                                firstKeyframeUnknown = !gathers && FirstKeyframeNeeded(session, index);
                                if ((firstKeyframeUnknown || gathers) != waitsToStart)
                                {
                                    waitsToStart = !waitsToStart;
                                    if (waitsToStart)
                                    {
                                        session.StartWaiters.Add(request);
                                    }
                                    else
                                    {
                                        session.StartWaiters.Remove(request);
                                    }
                                }

                                if (!gathers)
                                {
                                    run = session.Run!;
                                    run.AskedBy(request);
                                    turn.ReleaseUnused();
                                }
                            }
                        }

                        if (queued is { } runChange)
                        {
                            await WaitForTurnAsync(session, turn, runChange, waitLimit);
                            continue;
                        }

                        if (gathers)
                        {
                            await _runGather(waitLimit);
                            gathered = true;
                            continue;
                        }

                        if (firstKeyframeUnknown)
                        {
                            await Task.Delay(PollInterval, waitLimit);
                            continue;
                        }

                        if (await WaitForSegmentAsync(session, run!, index, waitLimit) is { } answer)
                        {
                            return answer;
                        }
                    }
                }
                finally
                {
                    // A request that stops waiting to start a run, as when it's answered or the player gives up, no longer
                    // counts toward where the run that follows starts.
                    if (waitsToStart)
                    {
                        lock (session.Gate)
                        {
                            session.StartWaiters.Remove(request);
                        }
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
            session.ChangeRun();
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

    /// <summary>Waits at most <paramref name="limit"/> for a segment, in place of <see cref="SegmentWaitLimit"/>.</summary>
    internal void SetSegmentWaitLimit(TimeSpan limit) => _segmentWaitLimit = limit;

    /// <summary>
    /// Stops a run that copies the video <paramref name="limit"/> past the newest segment asked of it, in place of
    /// <see cref="AheadLimit"/>, checking every <paramref name="checkInterval"/>.
    /// </summary>
    internal void SetAheadLimit(TimeSpan limit, TimeSpan checkInterval) => (_aheadLimit, _aheadCheckInterval) = (limit, checkInterval);

    /// <summary>Gathers requests that would start a run in place of another for as long as <paramref name="gather"/> takes, in place of <see cref="RunGather"/>.</summary>
    internal void SetRunGather(Func<CancellationToken, Task> gather) => _runGather = gather ?? throw new ArgumentNullException(nameof(gather));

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

    /// <summary>How many runs hold an encode slot, and how many requests wait for one.</summary>
    internal (int Taken, int Waiting) EncodeSlotsInUse() => _encodeSlots.InUse();

    /// <summary>How many runs that encode the video may go at once, as the settings last set it.</summary>
    internal int EncodeLimit => _encodeSlots.Limit;

    /// <summary>
    /// What the stream of session <paramref name="sessionId"/> is doing, for diagnostics, or no conversion for a session
    /// without a stream, such as a direct session.
    /// </summary>
    internal PlaybackStreamActivity Activity(string sessionId)
    {
        if (!_sessions.TryGetValue(sessionId, out var session))
        {
            return new PlaybackStreamActivity(PlaybackConversion.None, EncodesVideo: false);
        }

        lock (session.Gate)
        {
            var conversion = session.Failure is not null ? PlaybackConversion.Failed
                : Volatile.Read(ref session.Waiting) > 0 ? PlaybackConversion.Waiting
                : session.Run is not { } run ? PlaybackConversion.None
                : run.Paused ? PlaybackConversion.Paused
                : !run.Exited.IsCompleted ? PlaybackConversion.Running
                : run.Exited.Result == 0 ? PlaybackConversion.Finished
                : PlaybackConversion.Failed;
            return new PlaybackStreamActivity(conversion, session.EncodesVideo);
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
    /// segment, which needs version 6 or higher (section 7), https://www.rfc-editor.org/rfc/rfc8216. Every playlist lists
    /// EXT-X-INDEPENDENT-SEGMENTS (section 4.3.5.1), a copied video's too, though an open GOP's frames before a segment's
    /// first keyframe refer back to the segment before, as the Playback README says.
    /// </summary>
    internal static string Playlist(IReadOnlyList<double> segmentDurations)
    {
        var target = (int)Math.Round(segmentDurations.Max(), MidpointRounding.AwayFromZero);
        var playlist = new StringBuilder()
            .Append("#EXTM3U\n")
            .Append("#EXT-X-VERSION:6\n")
            .Append(CultureInfo.InvariantCulture, $"#EXT-X-TARGETDURATION:{target}\n")
            .Append("#EXT-X-PLAYLIST-TYPE:VOD\n")
            .Append("#EXT-X-INDEPENDENT-SEGMENTS\n")
            .Append(CultureInfo.InvariantCulture, $"#EXT-X-MAP:URI=\"{InitFileName}\"\n");
        for (var index = 0; index < segmentDurations.Count; index++)
        {
            playlist
                .Append(CultureInfo.InvariantCulture, $"#EXTINF:{segmentDurations[index]:0.000000},\n")
                .Append(CultureInfo.InvariantCulture, $"{index}{SegmentFileExtension}\n");
        }

        return playlist.Append("#EXT-X-ENDLIST\n").ToString();
    }

    /// <summary>
    /// ffmpeg's arguments for a run from segment <paramref name="startSegment"/> of <paramref name="segmentCount"/>, listed
    /// to start at <paramref name="startSeconds"/>, copying or encoding each stream as <paramref name="options"/> says. A run
    /// that copies the video seeks just past its segment's keyframe, and one that encodes it forces a keyframe at each listed
    /// segment, and a run started mid-video lines up with one from the start, segment for segment, with the same init
    /// segment. Both keep the input's timestamps, through <c>-copyts</c>, delayed by a fixed
    /// <c>-output_ts_offset</c>, and write each fragment's own decode time: without that, or with edit lists off and the
    /// muxer's shift to zero on, each run starts its times again at 0. Edit lists stay off, so each sample's own time is its
    /// presentation time and no player has to apply one: with them on, the init segment shifts the video by its first 2
    /// frames (measured 2026-12-10, ffmpeg n9.1 on the developer's desktop).
    /// </summary>
    internal static List<string> RunArguments(
        string inputPath,
        StreamOptions options,
        int startSegment,
        double startSeconds,
        int segmentCount,
        string runFolder)
    {
        var arguments = new List<string> { "-hide_banner", "-nostdin", "-loglevel", "error" };
        if (startSegment > 0)
        {
            // Before -i, -ss seeks the input to the closest seek point before the position, and a transcode decodes and
            // drops the frames up to it, https://ffmpeg.org/ffmpeg.html#Main-options. The position counts from the file's
            // start, which is never after its first keyframe, where a copied video's listed starts count from, so a copy's
            // seek lands on its segment's keyframe or one before. ffmpeg also seeks 3/23 s early in a video with B-frames
            // (its dts heuristic, https://github.com/FFmpeg/FFmpeg/blob/master/fftools/ffmpeg_demux.c), which landed a copy
            // on the keyframe before (measured 2026-12-11, ffmpeg n9.1): the segment index skips the fragments before the
            // segment's start. Copying keeps every packet from the keyframe it lands on, so the segment's packets are the
            // same as a run's from the start (measured).
            var seekSeconds = options.CopiesVideo ? startSeconds + KeyframeSeekMargin : startSeconds;
            arguments.AddRange(["-ss", seekSeconds.ToString("0.######", CultureInfo.InvariantCulture)]);
        }

        arguments.AddRange(
        [
            "-i", inputPath,
            // V is the video that isn't an attached picture, such as cover art, https://ffmpeg.org/ffmpeg.html#Stream-specifiers-1,
            // as the playback decision reads the first video stream, and ? lets a video without audio play.
            "-map", "0:V:0", "-map", "0:a:0?", "-sn", "-dn",
            // No chapters, which the MP4 muxer writes as a track of its own beside the video and audio,
            // https://ffmpeg.org/ffmpeg.html#Advanced-options.
            "-map_chapters", "-1",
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
            // the init segment, then a fragment at each keyframe, and in a copied video one each CopiedFragmentMicroseconds
            // within a GOP too, through frag_duration, each holding its own decode time, with no edit lists and no shift to
            // zero. Without frag_discont, a run started mid-video starts its decode times again at 0. delay_moov waits
            // to write the init segment until the first fragment is cut, for audio whose setup box needs its packets. These flags and
            // options, and -flush_packets, are the same in ffmpeg 6.1 and 8.0 as in 9.1, in the MP4 muxer's options table,
            // https://github.com/FFmpeg/FFmpeg/blob/release/6.1/libavformat/movenc.c and
            // https://github.com/FFmpeg/FFmpeg/blob/release/8.0/libavformat/movenc.c, and the format options,
            // https://github.com/FFmpeg/FFmpeg/blob/release/6.1/libavformat/options_table.h and
            // https://github.com/FFmpeg/FFmpeg/blob/release/8.0/libavformat/options_table.h.
            "-f", "mp4",
            "-movflags", "frag_keyframe+empty_moov+default_base_moof+frag_discont" + (options.DelaysInit ? "+delay_moov" : "")
        ]);
        if (options.CopiesVideo)
        {
            arguments.AddRange(["-frag_duration", CopiedFragmentMicroseconds.ToString(CultureInfo.InvariantCulture)]);
        }

        arguments.AddRange(
        [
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
    /// answered. A run starts again for a segment before the run's start or more than <see cref="RestartDistance"/> past the
    /// one it's writing, once a stream that copies the video knows where its first keyframe shows, but never takes the run
    /// from a newer request than its own,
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

        // A paused run writes no more, so only the segments it wrote whole are within its reach.
        var index = request.Index;
        var reach = run.Paused
            ? Math.Min(SegmentBeingWritten(session, run), run.FirstUnfinished ?? int.MaxValue) - 1
            : SegmentBeingWritten(session, run) + RestartDistance;
        if ((index >= run.StartSegment && index <= reach) ||
            (session.Options.CopiesVideo && session.FirstKeyframeSeconds is null))
        {
            return RunChoice.Wait;
        }

        var newest = run.Newest;
        var reachesNewest = index <= newest.Index && newest.Index <= index + RestartDistance;
        return request.Number > newest.Number || reachesNewest ? RunChoice.Start : RunChoice.None;
    }

    /// <summary>
    /// Where a run that <paramref name="request"/> starts begins, and the newest request it's for, which is the request's,
    /// or the run's when that's newer and the request reaches its segment. A run that copies the video starts from the
    /// start until one has shown where its first keyframe is. Otherwise the requests waiting to start a run, the far ones
    /// that waited for the first keyframe and the ones gathered for <see cref="RunGather"/>, start one run between them,
    /// for the newest of them, at the lowest segment any asked for that reaches the newest's: a player resuming partway
    /// asks for its segment and the ones just before it at once, and each would otherwise start its own run in turn.
    /// Called under the session's gate.
    /// </summary>
    private static (int StartSegment, SegmentRequest Newest) RunStart(StreamSession session, SegmentRequest request)
    {
        var newest = session.Run is { Newest: var runs } && runs.Number > request.Number ? runs : request;
        if (session.Options.CopiesVideo && session.FirstKeyframeSeconds is null)
        {
            return (0, newest);
        }

        foreach (var waiter in session.StartWaiters)
        {
            newest = waiter.Number > newest.Number ? waiter : newest;
        }

        var start = newest.Index;
        foreach (var asked in session.StartWaiters.Append(request))
        {
            if (asked.Index < start && newest.Index <= asked.Index + RestartDistance)
            {
                start = asked.Index;
            }
        }

        return (start, newest);
    }

    /// <summary>
    /// Whether a request for segment <paramref name="index"/> of a stream that copies the video waits for a run from the
    /// start to write the video's first keyframe before it chooses a run, since the listed starts count from it: true for a
    /// segment past the reach of a run from the start until then. Called under the session's gate.
    /// </summary>
    private static bool FirstKeyframeNeeded(StreamSession session, int index) =>
        session.Options.CopiesVideo && session.FirstKeyframeSeconds is null && index > RestartDistance;

    /// <summary>
    /// The segment the run is writing, by what it has written as of its last read: for an encoded video, the one after its
    /// last fragment, and for a copied video, the one its last fragment starts in, or the run's start before either.
    /// </summary>
    private static int SegmentBeingWritten(StreamSession session, StreamRun run)
    {
        var fragments = run.Fragments;
        if (!session.Options.CopiesVideo)
        {
            return run.StartSegment + fragments.Count;
        }

        if (fragments.Count == 0 || run.FirstKeyframeSeconds is not { } firstKeyframe)
        {
            return run.StartSegment;
        }

        // The last segment listed to start at or before the last fragment with video, within the tolerance.
        if (fragments.LastOrDefault(fragment => fragment.StartSeconds is not null).StartSeconds is not { } lastStart)
        {
            return run.StartSegment;
        }

        var starts = session.SegmentStarts!;
        var seconds = lastStart - firstKeyframe;
        var (low, high) = (0, starts.Count - 1);
        while (low < high)
        {
            var middle = (low + high + 1) / 2;
            if (starts[middle] - FragmentStartTolerance <= seconds)
            {
                low = middle;
            }
            else
            {
                high = middle - 1;
            }
        }

        return low;
    }

    /// <summary>The answer for a session that has ended or failed, or null while it can stream. Called under its gate.</summary>
    private static PlaybackStreamAnswer? Closed(StreamSession session) =>
        session.Ended ? PlaybackStreamAnswer.NotFound
        : session.Failure is { } failure ? PlaybackStreamAnswer.ForFailure(failure)
        : null;

    /// <summary>
    /// Runs <paramref name="wait"/> for at most <see cref="SegmentWaitLimit"/>, answering, when the limit ends it, that the
    /// server is encoding as many videos as it may when <paramref name="turn"/> was waiting for a slot, and otherwise that
    /// the conversion is too slow. The session keeps that reason for its playlist until a later request is answered, as
    /// <see cref="StreamSession.WaitLimitFailure"/> says.
    /// </summary>
    private async Task<PlaybackStreamAnswer> WithinWaitLimitAsync(
        StreamSession session,
        EncodeTurn turn,
        Func<CancellationToken, Task<PlaybackStreamAnswer>> wait,
        CancellationToken cancellationToken)
    {
        using var waitLimit = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        waitLimit.CancelAfter(_segmentWaitLimit);
        string reason;
        try
        {
            var answer = await wait(waitLimit.Token);
            if (answer.Kind == PlaybackStreamAnswerKind.Ready)
            {
                lock (session.Gate)
                {
                    session.WaitLimitFailure = null;
                }
            }

            return answer;
        }
        catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
        {
            reason = turn.Waiting ? EncodesAtLimit : ConversionTooSlow;
        }

        lock (session.Gate)
        {
            session.WaitLimitFailure = reason;
        }

        return PlaybackStreamAnswer.ForFailure(reason);
    }

    /// <summary>
    /// Whether a run may start now: one that copies the video needs no slot, and one that encodes it takes the slot
    /// <paramref name="turn"/> was given, the session's own run's, which it replaces, or a free one, into
    /// <paramref name="turn"/>. Called under the session's gate.
    /// </summary>
    private bool TryTakeSlot(StreamSession session, EncodeTurn turn)
    {
        if (session.Options.CopiesVideo || turn.Slot is not null)
        {
            return true;
        }

        turn.Slot = session.Run?.TakeSlot() ?? _encodeSlots.TryTake();
        return turn.Slot is not null;
    }

    /// <summary>
    /// Waits in the encode queue for a slot, which <paramref name="turn"/> keeps, until it's given one, the session's run
    /// changes or the session ends, through <paramref name="runChange"/>, so the request looks again, or the request's
    /// wait runs out.
    /// </summary>
    private async Task WaitForTurnAsync(StreamSession session, EncodeTurn turn, CancellationToken runChange, CancellationToken waitLimit)
    {
        if (!turn.Waiting)
        {
            turn.Waiting = true;
            turn.QueuedAt ??= _time.GetTimestamp();
            LogQueued(session);
        }

        using var wait = CancellationTokenSource.CreateLinkedTokenSource(waitLimit, runChange);
        Interlocked.Increment(ref session.Waiting);
        try
        {
            turn.Slot = await _encodeSlots.TakeAsync(wait.Token);
            turn.Waiting = false;
        }
        catch (OperationCanceledException) when (!waitLimit.IsCancellationRequested)
        {
            // The session's run changed, or it ended: the request looks again.
            turn.Waiting = false;
        }
        finally
        {
            Interlocked.Decrement(ref session.Waiting);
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

                    // A run that wrote every fragment it had ends well, without one for a segment it never reached, or one
                    // the index has and ffmpeg's keyframes don't. The file is opened under the gate, before a run that
                    // replaces this one can remove it.
                    return fragments.Count > 0 ? PlaybackStreamAnswer.ForRange(run.Open(fragments)) : PlaybackStreamAnswer.NotFound;
                }
            }

            // A paused run writes no more, so a request for a segment it never finished looks again, past the run's reach,
            // and starts a run there or isn't found.
            if (exited)
            {
                if (run.Paused)
                {
                    lock (session.Gate)
                    {
                        run.FirstUnfinished = Math.Min(run.FirstUnfinished ?? index, index);
                    }
                }
                else
                {
                    Fail(session, ConversionFailed, "ffmpegFailed", run.Exited.Result, run);
                }

                return null;
            }

            await Task.Delay(PollInterval, cancellationToken);
        }

        return null;
    }

    /// <summary>
    /// Segment <paramref name="index"/>'s fragments in the run's output once they're all written, empty for one the run
    /// will never write, or null until then. An encoded video's segment is its own fragment. A copied video's runs from the
    /// first fragment that starts at a keyframe from its listed start, within <see cref="FragmentStartTolerance"/>, by its
    /// time after the video's first keyframe, to the next segment's, so it starts at a keyframe, holds the fragments ffmpeg
    /// cut within its GOPs, and skips those of a run that landed on a keyframe before its segment's.
    /// </summary>
    private static IReadOnlyList<FragmentedMp4.Fragment>? FindSegment(StreamSession session, StreamRun run, int index, bool allWritten)
    {
        var fragments = run.Fragments;
        if (!session.Options.CopiesVideo)
        {
            var position = index - run.StartSegment;
            return position < fragments.Count ? [fragments[position]] : allWritten ? [] : null;
        }

        if (run.FirstKeyframeSeconds is not { } firstKeyframe)
        {
            return allWritten ? [] : null;
        }

        var starts = session.SegmentStarts!;
        var first = FirstFragmentFrom(fragments, firstKeyframe, starts[index]);
        var stop = index + 1 < starts.Count ? FirstFragmentFrom(fragments, firstKeyframe, starts[index + 1]) : fragments.Count;
        if (stop == fragments.Count && !allWritten)
        {
            return null;
        }

        return fragments.Skip(first).Take(stop - first).ToList();
    }

    /// <summary>
    /// The first fragment that starts at a keyframe at or after <paramref name="seconds"/> into the video, within
    /// <see cref="FragmentStartTolerance"/>, by its time after <paramref name="firstKeyframeSeconds"/>, when the video's first
    /// keyframe shows in the run's output; or the count when none does yet.
    /// </summary>
    internal static int FirstFragmentFrom(IReadOnlyList<FragmentedMp4.Fragment> fragments, double firstKeyframeSeconds, double seconds)
    {
        for (var index = 0; index < fragments.Count; index++)
        {
            if (fragments[index] is { StartsAtKeyframe: true, StartSeconds: { } start } &&
                start - firstKeyframeSeconds >= seconds - FragmentStartTolerance)
            {
                return index;
            }
        }

        return fragments.Count;
    }

    /// <summary>
    /// Starts a run at <paramref name="startSegment"/> in place of the session's current one, for
    /// <paramref name="newest"/> and any older segment request, with the encode slot <paramref name="turn"/> took, if any,
    /// answering whether ffmpeg started. Called under the session's gate.
    /// </summary>
    private bool StartRun(StreamSession session, int startSegment, int segmentCount, SegmentRequest newest, EncodeTurn turn)
    {
        var slot = turn.UseSlot();
        if (session.Run is { } previous)
        {
            session.Run = null;
            StopRun(previous);
        }

        session.ChangeRun();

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
                     RunArguments(session.FullPath, session.Options, startSegment, session.SegmentStarts![startSegment], segmentCount, runFolder)))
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
            slot?.Release();
            Fail(session, FfmpegNotRunnable, "ffmpegNotRunnable", exitCode: null);
            return false;
        }

        // ffmpeg logs only errors, which can name the file, so they're read and dropped rather than kept.
        process.OutputDataReceived += (_, _) => { };
        process.ErrorDataReceived += (_, _) => { };
        process.BeginOutputReadLine();
        process.BeginErrorReadLine();
        var run = new StreamRun(startSegment, newest, runFolder, process, slot, startSegment > 0 ? session.FirstKeyframeSeconds : null);
        session.Run = run;
        LogStart(session, startSegment, restarted: session.Runs > 1, queued: turn.QueuedAt is { } queuedAt ? _time.GetElapsedTime(queuedAt) : null);
        _ = LogEndAsync(session, run);
        if (session.Options.CopiesVideo)
        {
            _ = PauseWhenAheadAsync(session, run);
        }

        return true;
    }

    /// <summary>
    /// Stops a run that copies the video once the segment it's writing starts <see cref="AheadLimit"/> or more past the
    /// newest segment asked of it, keeping its files, so the segments it wrote whole are served from them and a request
    /// past them starts a run there. Checks every <see cref="PollInterval"/> until the run ends, is replaced, or its
    /// session ends. An encoded run goes on, since its encode slot paces it.
    /// </summary>
    private async Task PauseWhenAheadAsync(StreamSession session, StreamRun run)
    {
        while (true)
        {
            await Task.WhenAny(run.Exited, Task.Delay(_aheadCheckInterval));

            // A request that reads output that isn't fragmented MP4 fails the session.
            if (run.Exited.IsCompleted || !await run.ReadAsync(CancellationToken.None))
            {
                return;
            }

            lock (session.Gate)
            {
                if (session.Ended || !ReferenceEquals(session.Run, run))
                {
                    return;
                }

                if (run.FirstKeyframeSeconds is null)
                {
                    continue;
                }

                var starts = session.SegmentStarts!;
                var writing = SegmentBeingWritten(session, run);
                var asked = Math.Max(run.Asked.Index, run.StartSegment);
                if (asked < writing && starts[writing] - starts[asked] >= _aheadLimit.TotalSeconds)
                {
                    PauseRun(session, run, writing);
                    return;
                }
            }
        }
    }

    /// <summary>
    /// Stops a run's ffmpeg once it's far enough ahead, keeping its folder and its place as the session's run, with a
    /// <c>last.log</c> entry. Called under the session's gate.
    /// </summary>
    /// <param name="writing">The segment it was writing, which the run leaves unfinished.</param>
    private void PauseRun(StreamSession session, StreamRun run, int writing)
    {
        run.Paused = true;
        EndProcess(run);
        var data = new JsonObject
        {
            ["itemId"] = session.ItemId,
            ["segment"] = run.StartSegment,
            ["lastSegment"] = writing - 1,
            ["asked"] = run.Asked.Index
        };
        using var scope = _logger.BeginScope(new ServerLogFields(ServerLogCategory.Action, LogComponent, "Pause", data));
        _logger.LogInformation("Paused the stream of item {ItemId}, far enough ahead of its player.", session.ItemId);
    }

    /// <summary>Stops a run's ffmpeg and removes its folder, as far as it can.</summary>
    private void StopRun(StreamRun run)
    {
        EndProcess(run);
        run.Process.Dispose();
        run.TakeSlot()?.Release();
        DeleteFolder(run.Folder);
    }

    /// <summary>Ends a run's ffmpeg, marking the run stopped, so its end isn't logged as one on its own.</summary>
    private static void EndProcess(StreamRun run)
    {
        run.Stopped = true;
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
    }

    /// <summary>Keeps the run's init segment as the session's, in its own file, once. Called under the session's gate.</summary>
    private static void KeepInit(StreamSession session, StreamRun run)
    {
        if (session.InitLength is not null || run.InitLength is not { } length)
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
        session.InitLength = length;
    }

    /// <summary>
    /// The session's kept init segment, opened, or null before a run has written one or once the session has ended, which
    /// removes it. Called under the session's gate.
    /// </summary>
    private static PlaybackStreamAnswer? OpenKeptInit(StreamSession session) =>
        session.Ended || session.InitLength is not { } length ? null
        : PlaybackStreamAnswer.ForRange(new PlaybackStreamFileRange(OpenOutput(session.InitPath), 0, length));

    /// <summary>A written file, opened to read while ffmpeg may still write past what's read, and a later run remove it.</summary>
    private static FileStream OpenOutput(string path) =>
        new(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete, bufferSize: 1, useAsync: true);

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

    /// <param name="queued">How long the run waited for an encode slot, or null when it didn't.</param>
    private void LogStart(StreamSession session, int startSegment, bool restarted, TimeSpan? queued)
    {
        var data = new JsonObject
        {
            ["itemId"] = session.ItemId,
            ["segment"] = startSegment,
            ["restarted"] = restarted,
            ["copiesVideo"] = session.Options.CopiesVideo,
            ["copiesAudio"] = session.Options.CopiesAudio
        };
        if (queued is { } wait)
        {
            data["queuedMs"] = (long)wait.TotalMilliseconds;
        }

        using var scope = _logger.BeginScope(new ServerLogFields(ServerLogCategory.Action, LogComponent, "Start", data));
        _logger.LogInformation("Stream of item {ItemId} started at segment {Segment}.", session.ItemId, startSegment);
    }

    /// <summary>Logs a request that waits for an encode slot, with how many are taken, the limit, and how many wait.</summary>
    private void LogQueued(StreamSession session)
    {
        var (taken, waiting) = _encodeSlots.InUse();
        var limit = _encodeSlots.Limit;
        var data = new JsonObject { ["itemId"] = session.ItemId, ["taken"] = taken, ["limit"] = limit, ["waiting"] = waiting };
        using var scope = _logger.BeginScope(new ServerLogFields(ServerLogCategory.Action, LogComponent, "Queue", data));
        _logger.LogInformation(
            "Stream of item {ItemId} waits for an encode slot: {Taken} of {Limit} taken.",
            session.ItemId,
            taken,
            limit);
    }

    /// <summary>
    /// Logs the run's end once its ffmpeg ends on its own, with its exit code and the last segment it wrote any of, but
    /// not a run stopped, as one replaced or ended with its session.
    /// </summary>
    private async Task LogEndAsync(StreamSession session, StreamRun run)
    {
        var exitCode = await run.Exited;
        if (run.Stopped)
        {
            return;
        }

        await run.ReadAsync(CancellationToken.None);
        var data = new JsonObject { ["itemId"] = session.ItemId, ["segment"] = run.StartSegment, ["exitCode"] = exitCode };
        var written = run.Fragments.Count;
        if (written > 0)
        {
            data["lastSegment"] = session.Options.CopiesVideo ? SegmentBeingWritten(session, run) : run.StartSegment + written - 1;
        }

        using var scope = _logger.BeginScope(new ServerLogFields(ServerLogCategory.Action, LogComponent, "End", data));
        _logger.LogInformation("Stream of item {ItemId} ended with exit code {ExitCode}.", session.ItemId, exitCode);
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

    /// <summary>
    /// A request on a session's stream, timed from when its route took it, which the route ends once its response does,
    /// writing one <c>last.log</c> entry for it (<c>Request</c>), never with a path: the item, the part asked for, its range,
    /// if any, the answer's outcome, <c>ready</c>, <c>notFound</c>, <c>failed</c>, or <c>cancelled</c> for a request the
    /// player gave up on before its answer, how long the answer took, the bytes sent, whether the response went out whole
    /// rather than cut off, how long the request took in all, and where the session's run started.
    /// </summary>
    public sealed class StreamRequest
    {
        private readonly PlaybackStreamService _service;
        private readonly string _itemId;
        private readonly Func<int?> _runStart;
        private readonly PlaybackStreamPart _part;
        private readonly int _segment;
        private readonly string? _range;
        private readonly long _asked;
        private TimeSpan? _waited;
        private string _outcome = "cancelled";
        private int? _answeredRunStart;
        private int _ended;

        internal StreamRequest(PlaybackStreamService service, string itemId, Func<int?> runStart, PlaybackStreamPart part, int segment, string? range)
        {
            _service = service;
            _itemId = itemId;
            _runStart = runStart;
            _part = part;
            _segment = segment;
            _range = range;
            _asked = service._time.GetTimestamp();
        }

        /// <summary>Takes the request's answer, given now, with where the session's run then started.</summary>
        public void Answered(PlaybackStreamAnswer answer)
        {
            _waited = _service._time.GetElapsedTime(_asked);
            _answeredRunStart = _runStart();
            _outcome = answer.Kind switch
            {
                PlaybackStreamAnswerKind.Ready => "ready",
                PlaybackStreamAnswerKind.Failed => "failed",
                _ => "notFound"
            };
        }

        /// <summary>Logs the request, the first time its response ends, with the bytes it sent and whether it was cut off.</summary>
        public void End(long bytesSent, bool cutOff)
        {
            if (Interlocked.Exchange(ref _ended, 1) == 1)
            {
                return;
            }

            var elapsed = (long)_service._time.GetElapsedTime(_asked).TotalMilliseconds;
            var data = new JsonObject
            {
                ["itemId"] = _itemId,
                ["part"] = _part switch
                {
                    PlaybackStreamPart.Playlist => "playlist",
                    PlaybackStreamPart.Init => "init",
                    _ => "segment"
                }
            };
            if (_part == PlaybackStreamPart.Segment)
            {
                data["segment"] = _segment;
            }

            if (_range is { } range)
            {
                data["range"] = range;
            }

            data["outcome"] = _outcome;
            if (_waited is { } waited)
            {
                data["waitMs"] = (long)waited.TotalMilliseconds;
            }

            data["bytes"] = bytesSent;
            data["completed"] = !cutOff;
            data["ms"] = elapsed;
            if ((_waited is null ? _runStart() : _answeredRunStart) is { } runStart)
            {
                data["runStart"] = runStart;
            }

            using var scope = _service._logger.BeginScope(new ServerLogFields(ServerLogCategory.Action, LogComponent, "Request", data));
            _service._logger.LogInformation(
                "Stream of item {ItemId} answered a request for {Part} {Outcome}, sending {Bytes} bytes {Delivery} in {Ms} ms.",
                _itemId,
                _part switch
                {
                    PlaybackStreamPart.Playlist => "its playlist",
                    PlaybackStreamPart.Init => "its init segment",
                    _ => $"segment {_segment}"
                },
                _outcome,
                bytesSent,
                cutOff ? "before it was cut off" : "whole",
                elapsed);
        }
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
    /// Which streams a session's runs copy as they are, rather than encode, whether a copied HEVC video is tagged
    /// <c>hvc1</c>, and whether a run writes its init segment only once its first fragment is cut, as
    /// <see cref="OptionsFor"/> says.
    /// </summary>
    internal sealed record StreamOptions(bool CopiesVideo, bool CopiesAudio, bool TagsHvc1, bool DelaysInit);

    private sealed class StreamSession(
        string itemId,
        string fullPath,
        IReadOnlyList<double>? segmentDurations,
        string folder,
        StreamOptions options,
        bool encodesVideo)
    {
        public string ItemId { get; } = itemId;

        public string FullPath { get; } = fullPath;

        /// <summary>The listed segments' lengths, or null when neither the video's probe result nor the catalog has its length.</summary>
        public IReadOnlyList<double>? SegmentDurations { get; } = segmentDurations;

        /// <summary>When each listed segment starts, in seconds, or null without their lengths.</summary>
        public IReadOnlyList<double>? SegmentStarts { get; } = segmentDurations is null ? null : StartsOf(segmentDurations);

        public string Folder { get; } = folder;

        public StreamOptions Options { get; } = options;

        /// <summary>Whether its decision encodes the video, as its diagnostics say.</summary>
        public bool EncodesVideo { get; } = encodesVideo;

        public string InitPath => Path.Combine(Folder, InitFileName);

        /// <summary>The length of the init segment kept in <see cref="InitPath"/>, or null before a run has written one. Set under <see cref="Gate"/>.</summary>
        public long? InitLength { get; set; }

        /// <summary>
        /// The segment requests waiting to start a run: those of a stream that copies the video waiting for a run from the
        /// start to show where its first keyframe is, as <see cref="FirstKeyframeNeeded"/> says, and those gathering the
        /// others for <see cref="RunGather"/> before starting one in place of the session's run. Changed under <see cref="Gate"/>.
        /// </summary>
        public HashSet<SegmentRequest> StartWaiters { get; } = [];

        /// <summary>Guards the session's run, failure, and end.</summary>
        public object Gate { get; } = new();

        /// <summary>The run writing segments now, or null before the first and after the end. Changed under <see cref="Gate"/>.</summary>
        public StreamRun? Run;

        /// <summary>
        /// Cancelled when the session's run is replaced or the session ends, so a request waiting for an encode slot looks
        /// again. Replaced under <see cref="Gate"/>, and read there by a request about to wait.
        /// </summary>
        public CancellationTokenSource RunChange { get; private set; } = new();

        /// <summary>Tells the requests waiting for an encode slot that the run changed, off this thread. Called under <see cref="Gate"/>.</summary>
        public void ChangeRun()
        {
            var changed = RunChange;
            RunChange = new CancellationTokenSource();
            _ = changed.CancelAsync();
        }

        /// <summary>How many of the session's requests wait for an encode slot now. Changed with <see cref="Interlocked"/>.</summary>
        public int Waiting;

        /// <summary>How many runs the session has started, which names each run's folder.</summary>
        public int Runs { get; set; }

        /// <summary>How many segment requests the session has had, which numbers each from 1. Changed under <see cref="Gate"/>.</summary>
        public int SegmentRequests { get; set; }

        /// <summary>
        /// When the video's first keyframe shows in its runs' output, in seconds, for a stream that copies the video, whose
        /// listed starts count from it: the first fragment's time of a run from the start, null until one has written it.
        /// Every run keeps the input's timestamps, so it's the same in each. Set under <see cref="Gate"/>.
        /// </summary>
        public double? FirstKeyframeSeconds { get; set; }

        /// <summary>Why the session can't stream, once it can't, for every later request.</summary>
        public string? Failure { get; set; }

        /// <summary>
        /// Why the session's last request that waited past <see cref="SegmentWaitLimit"/> failed, until a later request is
        /// answered: a player that gives up on a segment then asks for the playlist, whose answer says why, rather than
        /// listing the segments as if the stream could play. Set under <see cref="Gate"/>.
        /// </summary>
        public string? WaitLimitFailure { get; set; }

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
        private readonly double? _firstKeyframeSeconds;
        private Indexed _indexed = new(null, []);
        private EncodeSlot? _slot;

        /// <param name="slot">The encode slot the run holds, given back when it ends, or null for a run that copies the video.</param>
        /// <param name="firstKeyframeSeconds">The session's, for a run that copies the video from a segment past the first.</param>
        public StreamRun(int startSegment, SegmentRequest newest, string folder, Process process, EncodeSlot? slot, double? firstKeyframeSeconds)
        {
            StartSegment = startSegment;
            _firstKeyframeSeconds = firstKeyframeSeconds;
            Newest = newest;
            Asked = newest;
            Folder = folder;
            Process = process;
            _slot = slot;
            Exited = WaitForExitCodeAsync();
        }

        public int StartSegment { get; }

        /// <summary>
        /// When the video's first keyframe shows in the run's output: its first fragment's time that starts at one, once
        /// written, for a run from the start, or the session's, given when the run started, for a run that copies the video
        /// from later; null otherwise.
        /// </summary>
        public double? FirstKeyframeSeconds =>
            StartSegment == 0 ? Fragments.FirstOrDefault(fragment => fragment.StartsAtKeyframe).StartSeconds : _firstKeyframeSeconds;

        /// <summary>The newest segment request the run was started for, which no older request takes it from.</summary>
        public SegmentRequest Newest { get; }

        /// <summary>
        /// The newest segment request that chose the run, which how far ahead it is counts from. Read and set under the
        /// session's gate.
        /// </summary>
        public SegmentRequest Asked { get; private set; }

        /// <summary>Counts <paramref name="request"/> as asked of the run, when it's newer than the last. Called under the session's gate.</summary>
        public void AskedBy(SegmentRequest request)
        {
            if (request.Number > Asked.Number)
            {
                Asked = request;
            }
        }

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

        /// <summary>Whether the server stopped the run, rather than its ffmpeg ending on its own.</summary>
        public bool Stopped
        {
            get => Volatile.Read(ref _stopped);
            set => Volatile.Write(ref _stopped, value);
        }

        private bool _stopped;

        /// <summary>Whether the server stopped the run once it was far enough ahead of the player, keeping its files.</summary>
        public bool Paused
        {
            get => Volatile.Read(ref _paused);
            set => Volatile.Write(ref _paused, value);
        }

        private bool _paused;

        /// <summary>
        /// The first segment a paused run reached but never finished, once a request found it after the run ended, as one
        /// whose next listed start has no keyframe fragment in what the run wrote: it caps the run's reach. Null until
        /// then. Set under the session's gate.
        /// </summary>
        public int? FirstUnfinished { get; set; }

        /// <summary>Consecutive <paramref name="fragments"/> in the output, opened.</summary>
        public PlaybackStreamFileRange Open(IReadOnlyList<FragmentedMp4.Fragment> fragments) =>
            new(OpenOutput(OutputPath), fragments[0].Offset, fragments[^1].Offset + fragments[^1].Length - fragments[0].Offset);

        /// <summary>
        /// The run's encode slot, once: to give back as it's stopped, or to hand to the run replacing it. Null for a run
        /// that copies the video, and once its ffmpeg has ended, which gives the slot back.
        /// </summary>
        public EncodeSlot? TakeSlot() => Interlocked.Exchange(ref _slot, null);

        /// <summary>The exit code, or -1 for a run stopped and disposed before it was read. Gives back the run's slot.</summary>
        private async Task<int> WaitForExitCodeAsync()
        {
            try
            {
                await Process.WaitForExitAsync();
                return Process.ExitCode;
            }
            catch (InvalidOperationException)
            {
                return -1;
            }
            finally
            {
                TakeSlot()?.Release();
            }
        }

        /// <summary>A read's index, which requests read while the next read goes on.</summary>
        private sealed record Indexed(long? InitLength, IReadOnlyList<FragmentedMp4.Fragment> Fragments);
    }

    /// <summary>
    /// The encode slots: at most <see cref="Limit"/> runs that encode the video hold one at once, and requests that would
    /// start another wait for one, first come, first served. A request that stops waiting leaves the queue. A raised limit
    /// gives waiting requests their slots at once, and a lowered one stops no run but gives no slot out until fewer are
    /// taken.
    /// </summary>
    private sealed class EncodeSlots(int limit)
    {
        private readonly object _lock = new();
        private readonly LinkedList<TaskCompletionSource<EncodeSlot>> _waiting = new();
        private int _limit = limit;
        private int _taken;

        public int Limit
        {
            get
            {
                lock (_lock)
                {
                    return _limit;
                }
            }
        }

        /// <summary>How many slots are taken, and how many requests wait for one.</summary>
        public (int Taken, int Waiting) InUse()
        {
            lock (_lock)
            {
                return (_taken, _waiting.Count);
            }
        }

        /// <summary>A free slot, when no request waits ahead for one, or null.</summary>
        public EncodeSlot? TryTake()
        {
            lock (_lock)
            {
                if (_waiting.Count > 0 || _taken >= _limit)
                {
                    return null;
                }

                _taken++;
                return new EncodeSlot(this);
            }
        }

        /// <summary>
        /// A slot, once one is free and every request ahead has had its own. A wait that's cancelled leaves the queue, and
        /// gives back a slot it was given as it ended.
        /// </summary>
        public async Task<EncodeSlot> TakeAsync(CancellationToken cancellationToken)
        {
            LinkedListNode<TaskCompletionSource<EncodeSlot>> place;
            lock (_lock)
            {
                if (_waiting.Count == 0 && _taken < _limit)
                {
                    _taken++;
                    return new EncodeSlot(this);
                }

                place = _waiting.AddLast(new TaskCompletionSource<EncodeSlot>(TaskCreationOptions.RunContinuationsAsynchronously));
            }

            try
            {
                return await place.Value.Task.WaitAsync(cancellationToken);
            }
            catch (OperationCanceledException)
            {
                lock (_lock)
                {
                    if (place.List is not null)
                    {
                        _waiting.Remove(place);
                        throw;
                    }
                }

                // Given out under the lock as the wait ended.
                place.Value.Task.Result.Release();
                throw;
            }
        }

        public void SetLimit(int limit)
        {
            lock (_lock)
            {
                _limit = limit;
                GiveOut();
            }
        }

        /// <summary>Takes back a slot a run or a request held, giving it to the next request waiting. Only through <see cref="EncodeSlot.Release"/>.</summary>
        public void Return()
        {
            lock (_lock)
            {
                _taken--;
                GiveOut();
            }
        }

        /// <summary>Gives free slots to the requests waiting longest. Called under the lock.</summary>
        private void GiveOut()
        {
            while (_taken < _limit && _waiting.First is { } next)
            {
                _waiting.RemoveFirst();
                _taken++;
                next.Value.SetResult(new EncodeSlot(this));
            }
        }
    }

    /// <summary>One taken encode slot, given back once.</summary>
    private sealed class EncodeSlot(EncodeSlots slots)
    {
        private int _released;

        public void Release()
        {
            if (Interlocked.Exchange(ref _released, 1) == 0)
            {
                slots.Return();
            }
        }
    }

    /// <summary>
    /// A request's turn at the encode slots: the slot it took and hasn't started a run with, whether it's waiting in the
    /// queue, which decides its answer when its wait runs out, and when it first waited. Disposing it gives an unused slot
    /// back.
    /// </summary>
    private sealed class EncodeTurn : IDisposable
    {
        private EncodeSlot? _slot;

        public EncodeSlot? Slot
        {
            get => Volatile.Read(ref _slot);
            set => Volatile.Write(ref _slot, value);
        }

        public bool Waiting { get; set; }

        /// <summary>When the request first waited for a slot, by <see cref="TimeProvider.GetTimestamp"/>, or null.</summary>
        public long? QueuedAt { get; set; }

        /// <summary>The slot, for the run the request starts, leaving the turn without one.</summary>
        public EncodeSlot? UseSlot() => Interlocked.Exchange(ref _slot, null);

        /// <summary>Gives back a slot the request no longer needs, as when another request started a run that serves it.</summary>
        public void ReleaseUnused() => UseSlot()?.Release();

        public void Dispose() => ReleaseUnused();
    }
}
