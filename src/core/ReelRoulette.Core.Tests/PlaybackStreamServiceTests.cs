using System.Diagnostics;
using System.Globalization;
using System.Text;
using ReelRoulette.Core.Filtering;
using ReelRoulette.Core.Library;
using ReelRoulette.Core.Playback;
using ReelRoulette.Server.Services;
using Xunit;

namespace ReelRoulette.Core.Tests;

/// <summary>The clips the transcode tests share, which ffmpeg makes once, in codecs no browser plays as they are.</summary>
public sealed class TranscodeClipsFixture : IDisposable
{
    public const double ClipSeconds = 36.54;
    public const double LargeClipSeconds = 2;

    private readonly TempDirectory _dir = new();

    public TranscodeClipsFixture()
    {
        // ffmpeg's own MPEG-4 Part 2 and MP2 encoders, which every ffmpeg build has.
        Clip = Path.Combine(_dir.Path, "clip.mkv");
        MediaRun.Ffmpeg(
            "-f", "lavfi", "-i", "testsrc2=size=320x240:rate=25:duration=36.5",
            "-f", "lavfi", "-i", "sine=frequency=440:duration=36.54",
            "-c:v", "mpeg4", "-c:a", "mp2", Clip);
        LargeClip = Path.Combine(_dir.Path, "large.mkv");
        MediaRun.Ffmpeg("-f", "lavfi", "-i", "testsrc2=size=2560x1600:rate=25:duration=2", "-c:v", "mpeg4", LargeClip);
        var runFolder = Path.Combine(_dir.Path, "run");
        Directory.CreateDirectory(runFolder);
        var segmentCount = PlaybackStreamService.EncodedSegmentDurations(ClipSeconds).Count;
        MediaRun.Ffmpeg(
            [.. PlaybackStreamService.RunArguments(Clip, new PlaybackStreamService.StreamOptions(false, false, false), 0, segmentCount, runFolder)]);
        RunOutput = Path.Combine(runFolder, "stream.mp4");
    }

    /// <summary>
    /// A 36.5-second 320×240 video, with audio a frame longer, whose remainder past its whole segments is too short to be a
    /// segment of its own.
    /// </summary>
    public string Clip { get; }

    /// <summary>A 2-second 2560×1600 video without audio.</summary>
    public string LargeClip { get; }

    /// <summary>What a run of <see cref="Clip"/> from its start writes: its init segment, then a fragment per segment.</summary>
    public string RunOutput { get; }

    public void Dispose() => _dir.Dispose();
}

/// <summary>The clips the tests of streams that copy a stream share, which ffmpeg makes once.</summary>
public sealed class CopyClipsFixture : IDisposable
{
    public const double Seconds = 30;
    public const double ShortSeconds = 14;

    /// <summary>The keyframes forced in the 30-second clips, irregularly, so segments don't fall on a fixed grid.</summary>
    public static readonly double[] ForcedKeyframes = [0, 1, 2.2, 2.6, 7.4, 8, 13.5, 14, 20.1, 26, 27];

    private readonly TempDirectory _dir = new();

    public CopyClipsFixture()
    {
        // libx264 with its B-frames, so each keyframe shows after it's decoded.
        string[] h264 =
        [
            "-f", "lavfi", "-i", $"testsrc2=size=160x120:rate=10:duration={Seconds}",
            "-f", "lavfi", "-i", $"sine=frequency=440:duration={Seconds}",
            "-c:v", "libx264", "-force_key_frames", string.Join(',', ForcedKeyframes.Select(time => time.ToString(CultureInfo.InvariantCulture)))
        ];
        ClosedGops = Path.Combine(_dir.Path, "closed.mkv");
        MediaRun.Ffmpeg([.. h264, "-x264-params", "keyint=1000:scenecut=0", "-c:a", "aac", ClosedGops]);

        // Open GOPs give keyframes different composition offsets, so their decode times are spaced unlike their showing
        // times (measured).
        OpenGops = Path.Combine(_dir.Path, "open.mkv");
        MediaRun.Ffmpeg([.. h264, "-x264-params", "keyint=1000:scenecut=0:open_gop=1", "-c:a", "aac", OpenGops]);

        Mp2Audio = Path.Combine(_dir.Path, "mp2.mkv");
        MediaRun.Ffmpeg([.. h264, "-x264-params", "keyint=1000:scenecut=0", "-c:a", "mp2", Mp2Audio]);

        // Tagged hev1 by name, as ffmpeg's MP4 muxer tags HEVC by default in some versions (measured, ffmpeg n9.1), so the
        // remux has a tag to change in every version the tests run on.
        Hev1 = Path.Combine(_dir.Path, "hev1.mp4");
        MediaRun.Ffmpeg(
            "-f", "lavfi", "-i", "testsrc2=size=160x120:rate=10:duration=3",
            "-c:v", "libx265", "-x265-params", "log-level=error", "-tag:v", "hev1", Hev1);

        Mpeg4Aac = Path.Combine(_dir.Path, "mpeg4-aac.mkv");
        MediaRun.Ffmpeg(
            "-f", "lavfi", "-i", $"testsrc2=size=160x120:rate=25:duration={ShortSeconds}",
            "-f", "lavfi", "-i", $"sine=frequency=440:duration={ShortSeconds}",
            "-c:v", "mpeg4", "-c:a", "aac", Mpeg4Aac);
    }

    /// <summary>A 30-second H.264 and AAC MKV with closed GOPs, keyframes at <see cref="ForcedKeyframes"/>.</summary>
    public string ClosedGops { get; }

    /// <summary>As <see cref="ClosedGops"/>, with open GOPs, in which libx264 keeps fewer of the forced keyframes.</summary>
    public string OpenGops { get; }

    /// <summary>As <see cref="ClosedGops"/>, with MP2 audio, which no browser is counted on to play.</summary>
    public string Mp2Audio { get; }

    /// <summary>A 3-second HEVC MP4 tagged hev1, without audio.</summary>
    public string Hev1 { get; }

    /// <summary>A 14-second MPEG-4 Part 2 and AAC MKV.</summary>
    public string Mpeg4Aac { get; }

    public void Dispose() => _dir.Dispose();
}

public sealed class PlaybackStreamServiceTests
    : IClassFixture<TranscodeClipsFixture>, IClassFixture<CopyClipsFixture>, IClassFixture<FragmentedMp4FilesFixture>, IDisposable
{
    private readonly TempDirectory _dir = new();
    private readonly TestClock _clock = new(new DateTimeOffset(2026, 12, 10, 12, 0, 0, TimeSpan.Zero));
    private readonly ServerMediaTokenStore _tokens;
    private readonly PlaybackStreamService _streams;
    private readonly string _root;
    private readonly TranscodeClipsFixture _clips;
    private readonly CopyClipsFixture _copyClips;
    private readonly FragmentedMp4FilesFixture _fragmentedFiles;

    public PlaybackStreamServiceTests(TranscodeClipsFixture clips, CopyClipsFixture copyClips, FragmentedMp4FilesFixture fragmentedFiles)
    {
        _clips = clips;
        _copyClips = copyClips;
        _fragmentedFiles = fragmentedFiles;
        _root = Path.Combine(_dir.Path, "streams");
        _tokens = new ServerMediaTokenStore(_clock);
        _streams = new PlaybackStreamService(_tokens, TestLog.Logger<PlaybackStreamService>(_dir.Path), _clock, _root);
    }

    public void Dispose()
    {
        _streams.StopAsync(CancellationToken.None).GetAwaiter().GetResult();
        _dir.Dispose();
    }

    [Fact]
    public async Task ATranscode_ListsEverySegment_AndWritesEachAsFmp4H264AndAac()
    {
        var sessionId = StartTranscode();

        var playlist = await _streams.ReadPlaylistAsync(sessionId, CancellationToken.None);

        Assert.Equal(PlaybackStreamAnswerKind.Ready, playlist.Kind);
        var lines = playlist.Playlist!.Split('\n', StringSplitOptions.RemoveEmptyEntries);
        Assert.Contains("#EXT-X-PLAYLIST-TYPE:VOD", lines);
        Assert.Contains("#EXT-X-MAP:URI=\"init.mp4\"", lines);
        Assert.Equal("#EXT-X-ENDLIST", lines[^1]);
        string[] segments = ["0.m4s", "1.m4s", "2.m4s", "3.m4s", "4.m4s", "5.m4s"];
        Assert.Equal(segments, lines.Where(line => !line.StartsWith('#')));
        Assert.Equal("#EXTINF:6.540000,", lines[^3]);

        for (var index = 0; index < segments.Length; index++)
        {
            var segment = await _streams.OpenSegmentAsync(sessionId, index, CancellationToken.None);
            Assert.Equal(PlaybackStreamAnswerKind.Ready, segment.Kind);
        }

        // ffmpeg cut exactly the listed segments: the last half second is in the last, not a segment of its own.
        Assert.Equal(PlaybackStreamAnswerKind.NotFound, (await _streams.OpenSegmentAsync(sessionId, 6, CancellationToken.None)).Kind);
        WaitForExit(_streams.CurrentRun(sessionId)!.Value.ProcessId);
        Assert.Equal(segments.Length, MediaRun.KeyframeTimes(Path.Combine(_streams.SessionFolder(sessionId), "run-1", "stream.mp4")).Count);
        var init = await _streams.OpenInitAsync(sessionId, CancellationToken.None);
        Assert.Equal(PlaybackStreamAnswerKind.Ready, init.Kind);
        var first = Saved(await _streams.OpenSegmentAsync(sessionId, 0, CancellationToken.None));
        var streams = MediaRun.ProbeStreams(Joined(Saved(init), first));
        Assert.Equal(new[] { "video h264 High yuv420p 320x240", "audio aac LC 2" }, streams);
    }

    [Fact]
    public async Task AVideoLargerThan1080p_TranscodesToFitWithin1080p_AndAVideoWithoutAudioStaysSilent()
    {
        var sessionId = StartTranscode(_clips.LargeClip, TranscodeClipsFixture.LargeClipSeconds);

        var segment = await _streams.OpenSegmentAsync(sessionId, 0, CancellationToken.None);
        var init = await _streams.OpenInitAsync(sessionId, CancellationToken.None);

        // 2560×1600 fits within 1920×1080 at 1728×1080, keeping its aspect.
        var streams = MediaRun.ProbeStreams(Joined(Saved(init), Saved(segment)));
        Assert.Equal(new[] { "video h264 High yuv420p 1728x1080" }, streams);
    }

    [Fact]
    public async Task ATranscodeStartedMidVideo_LinesUpWithARunFromTheStart()
    {
        var midway = StartTranscode();
        var fromStart = StartTranscode();

        var midwaySegment = Saved(await _streams.OpenSegmentAsync(midway, 5, CancellationToken.None));
        Assert.Equal(5, _streams.CurrentRun(midway)!.Value.StartSegment);
        var midwayInit = Saved(await _streams.OpenInitAsync(midway, CancellationToken.None));
        for (var index = 0; index <= 5; index++)
        {
            Assert.Equal(PlaybackStreamAnswerKind.Ready, (await _streams.OpenSegmentAsync(fromStart, index, CancellationToken.None)).Kind);
        }

        Assert.Equal(0, _streams.CurrentRun(fromStart)!.Value.StartSegment);
        var fromStartSegment = Saved(await _streams.OpenSegmentAsync(fromStart, 5, CancellationToken.None));
        var fromStartInit = Saved(await _streams.OpenInitAsync(fromStart, CancellationToken.None));

        Assert.Equal(await File.ReadAllBytesAsync(fromStartInit), await File.ReadAllBytesAsync(midwayInit));
        // No edit list, so each sample's own time is its presentation time, which every player reads alike.
        Assert.DoesNotContain("elst", Encoding.Latin1.GetString(await File.ReadAllBytesAsync(midwayInit)));
        var midwayStart = MediaRun.FirstVideoTime(Joined(midwayInit, midwaySegment));
        var fromStartStart = MediaRun.FirstVideoTime(Joined(fromStartInit, fromStartSegment));
        Assert.Equal(fromStartStart, midwayStart, precision: 3);
    }

    [Fact]
    public async Task ASegmentBeforeTheRunsStart_StartsTheRunAgainThere_AndEndsTheOldOne()
    {
        var sessionId = StartTranscode();
        await _streams.OpenSegmentAsync(sessionId, 5, CancellationToken.None);
        var (_, oldProcess) = _streams.CurrentRun(sessionId)!.Value;
        var oldRunFolder = Directory.GetDirectories(_streams.SessionFolder(sessionId)).Single();

        var earlier = await _streams.OpenSegmentAsync(sessionId, 1, CancellationToken.None);

        Assert.Equal(PlaybackStreamAnswerKind.Ready, earlier.Kind);
        Assert.Equal(1, _streams.CurrentRun(sessionId)!.Value.StartSegment);
        Assert.False(Directory.Exists(oldRunFolder));
        StandInTool.AssertGone(oldProcess);
    }

    [Fact]
    public async Task ASegmentWellPastTheOneBeingWritten_StartsTheRunAgainThere_AndEndsTheOldOne()
    {
        var sessionId = StartTranscode();
        UseStandIn();
        using var seek = new CancellationTokenSource();
        var waiting = _streams.OpenSegmentAsync(sessionId, 0, seek.Token);
        var oldProcess = await RunProcessAsync(sessionId, startSegment: 0);

        // A player seeking ahead cancels the request it was waiting on.
        seek.Cancel();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => waiting.WaitAsync(TestWait.Limit));
        var far = _streams.OpenSegmentAsync(sessionId, PlaybackStreamService.RestartDistance + 1, CancellationToken.None);

        await RunProcessAsync(sessionId, startSegment: PlaybackStreamService.RestartDistance + 1);
        StandInTool.AssertGone(oldProcess);
        _streams.End(sessionId);
        Assert.Equal(PlaybackStreamAnswerKind.NotFound, (await far.WaitAsync(TestWait.Limit)).Kind);
    }

    [Fact]
    public async Task ASegmentWithinReachOfTheOneBeingWritten_WaitsForTheRun()
    {
        var sessionId = StartTranscode();
        UseStandIn();
        var waiting = _streams.OpenSegmentAsync(sessionId, 0, CancellationToken.None);
        var process = await RunProcessAsync(sessionId, startSegment: 0);

        var near = _streams.OpenSegmentAsync(sessionId, PlaybackStreamService.RestartDistance, CancellationToken.None);

        // A request starts a run before it first waits, so by now the near one would have replaced the run.
        Assert.False(near.IsCompleted);
        Assert.Equal<(int, int)?>((0, process), _streams.CurrentRun(sessionId));
        _streams.End(sessionId);
        Assert.Equal(PlaybackStreamAnswerKind.NotFound, (await waiting.WaitAsync(TestWait.Limit)).Kind);
        Assert.Equal(PlaybackStreamAnswerKind.NotFound, (await near.WaitAsync(TestWait.Limit)).Kind);
    }

    [Fact]
    public async Task ASegmentAskedForWhileItsFragmentIsBeingWritten_IsAnsweredOnceItsWhole()
    {
        var sessionId = StartTranscode();
        UseStandIn();
        var waiting = _streams.OpenSegmentAsync(sessionId, 0, CancellationToken.None);
        await RunProcessAsync(sessionId, startSegment: 0);
        var written = await File.ReadAllBytesAsync(_fragmentedFiles.Video);
        var boxes = MediaRun.TopLevelBoxes(_fragmentedFiles.Video);
        var firstFragment = boxes.First(box => box.Type == "moof").Offset;
        var media = boxes.First(box => box.Type == "mdat");
        var firstFragmentEnd = media.Offset + media.Size;

        // The stand-in writes nothing, so the test writes the run's output, as ffmpeg would, up to halfway through the
        // first fragment's media.
        await using var output = new FileStream(
            Path.Combine(_streams.SessionFolder(sessionId), "run-1", "stream.mp4"), FileMode.CreateNew, FileAccess.Write, FileShare.ReadWrite);
        await output.WriteAsync(written.AsMemory(0, (int)(firstFragmentEnd - media.Size / 2)));
        await output.FlushAsync();
        await Task.Delay(TimeSpan.FromSeconds(1));
        Assert.False(waiting.IsCompleted);

        await output.WriteAsync(written.AsMemory((int)output.Position, (int)(firstFragmentEnd - output.Position)));
        await output.FlushAsync();
        var segment = await waiting.WaitAsync(TestWait.Limit);

        Assert.Equal(written[(int)firstFragment..(int)firstFragmentEnd], await File.ReadAllBytesAsync(Saved(segment)));
        Assert.Equal(written[..(int)firstFragment], await File.ReadAllBytesAsync(Saved(await _streams.OpenInitAsync(sessionId, CancellationToken.None))));
    }

    [Fact]
    public async Task ASeekToASegmentTheRunHasWritten_WaitsOnTheRun_ThoughNoRequestHasReadItSince()
    {
        var sessionId = StartTranscode();
        UseStandIn();
        var first = _streams.OpenSegmentAsync(sessionId, 0, CancellationToken.None);
        var process = await RunProcessAsync(sessionId, startSegment: 0);
        await WriteRunOutputAsync(sessionId, run: 1, fragments: 1);
        Assert.Equal(PlaybackStreamAnswerKind.Ready, (await first.WaitAsync(TestWait.Limit)).Kind);

        // A player whose buffer is full asks for nothing while the run writes on.
        var last = PlaybackStreamService.EncodedSegmentDurations(TranscodeClipsFixture.ClipSeconds).Count - 1;
        Assert.True(last > 1 + PlaybackStreamService.RestartDistance, "The seek is within reach of the one segment read.");
        await WriteRunOutputAsync(sessionId, run: 1, fragments: last + 1);
        var seek = await _streams.OpenSegmentAsync(sessionId, last, CancellationToken.None).WaitAsync(TestWait.Limit);

        Assert.Equal(PlaybackStreamAnswerKind.Ready, seek.Kind);
        Assert.Equal<(int, int)?>((0, process), _streams.CurrentRun(sessionId));
    }

    [Fact]
    public async Task AnOlderRequestFarFromANewerOnesRun_IsNotFound_AndLeavesTheRunToTheNewer()
    {
        var sessionId = StartTranscode();
        UseStandIn();
        var older = _streams.OpenSegmentAsync(sessionId, 0, CancellationToken.None);
        var olderProcess = await RunProcessAsync(sessionId, startSegment: 0);

        var newer = _streams.OpenSegmentAsync(sessionId, PlaybackStreamService.RestartDistance + 2, CancellationToken.None);
        var newerProcess = await RunProcessAsync(sessionId, startSegment: PlaybackStreamService.RestartDistance + 2);

        Assert.Equal(PlaybackStreamAnswerKind.NotFound, (await older.WaitAsync(TestWait.Limit)).Kind);
        Assert.Equal<(int, int)?>((PlaybackStreamService.RestartDistance + 2, newerProcess), _streams.CurrentRun(sessionId));
        StandInTool.AssertGone(olderProcess);
        Assert.False(newer.IsCompleted);
        _streams.End(sessionId);
        Assert.Equal(PlaybackStreamAnswerKind.NotFound, (await newer.WaitAsync(TestWait.Limit)).Kind);
    }

    [Fact]
    public async Task AnOlderRequestWithinReachOfANewerOnesRun_WaitsOnIt()
    {
        var sessionId = StartTranscode();
        UseStandIn();
        var older = _streams.OpenSegmentAsync(sessionId, 3, CancellationToken.None);
        await RunProcessAsync(sessionId, startSegment: 3);

        var newer = _streams.OpenSegmentAsync(sessionId, 1, CancellationToken.None);
        var process = await RunProcessAsync(sessionId, startSegment: 1);
        await WriteRunOutputAsync(sessionId, run: 2, fragments: 3);

        Assert.Equal(PlaybackStreamAnswerKind.Ready, (await newer.WaitAsync(TestWait.Limit)).Kind);
        var olderAnswer = await older.WaitAsync(TestWait.Limit);
        Assert.Equal(PlaybackStreamAnswerKind.Ready, olderAnswer.Kind);
        Assert.Equal(Path.Combine(_streams.SessionFolder(sessionId), "run-2", "stream.mp4"), olderAnswer.Range!.Path);
        Assert.Equal<(int, int)?>((1, process), _streams.CurrentRun(sessionId));
    }

    [Fact]
    public async Task AnOlderRequestBeforeANewerOnesRun_StartsOneReachingBoth_ButNoneThatLeavesTheNewerOut()
    {
        // Three requests a player has open at once, each two segments on from the one before.
        var sessionId = StartTranscode(durationSeconds: 60);
        UseStandIn();
        var first = _streams.OpenSegmentAsync(sessionId, 3, CancellationToken.None);
        await RunProcessAsync(sessionId, startSegment: 3);
        var second = _streams.OpenSegmentAsync(sessionId, 5, CancellationToken.None);
        var third = _streams.OpenSegmentAsync(sessionId, 7, CancellationToken.None);

        // The third starts a run at its segment, the second one at its own, which reaches the third's, and the first, whose
        // run wouldn't, isn't found.
        Assert.Equal(PlaybackStreamAnswerKind.NotFound, (await first.WaitAsync(TestWait.Limit)).Kind);
        var process = await RunProcessAsync(sessionId, startSegment: 5);
        await WriteRunOutputAsync(sessionId, run: 3, fragments: 3);

        Assert.Equal(PlaybackStreamAnswerKind.Ready, (await second.WaitAsync(TestWait.Limit)).Kind);
        Assert.Equal(PlaybackStreamAnswerKind.Ready, (await third.WaitAsync(TestWait.Limit)).Kind);
        Assert.Equal<(int, int)?>((5, process), _streams.CurrentRun(sessionId));
    }

    [Fact]
    public async Task ARequestThatHasEnded_StartsNoRun()
    {
        var sessionId = StartTranscode();
        UseStandIn();
        using var ended = new CancellationTokenSource();
        await ended.CancelAsync();

        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => _streams.OpenSegmentAsync(sessionId, 0, ended.Token));
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => _streams.OpenInitAsync(sessionId, ended.Token));

        Assert.Null(_streams.CurrentRun(sessionId));
    }

    [Fact]
    public async Task TheInitSegmentAskedForFirst_IsAnsweredOnceTheRunsHeaderIsWritten_BeforeAnySegment()
    {
        var sessionId = StartTranscode();
        UseStandIn();

        var init = _streams.OpenInitAsync(sessionId, CancellationToken.None);
        await RunProcessAsync(sessionId, startSegment: 0);
        await WriteRunOutputAsync(sessionId, run: 1, fragments: 0);

        var answer = await init.WaitAsync(TestWait.Limit);
        Assert.Equal(await File.ReadAllBytesAsync(Saved(answer)), RunOutputHead(_clips.RunOutput, fragments: 0));
    }

    [Fact]
    public async Task TheInitSegmentAskedForWhileARunWritesItsFirstSegment_IsAnsweredFromThatRun_WithoutStartingAnother()
    {
        var sessionId = StartTranscode();
        UseStandIn();
        var segment = _streams.OpenSegmentAsync(sessionId, 4, CancellationToken.None);
        var process = await RunProcessAsync(sessionId, startSegment: 4);
        await WriteRunOutputAsync(sessionId, run: 1, fragments: 0);

        var init = await _streams.OpenInitAsync(sessionId, CancellationToken.None).WaitAsync(TestWait.Limit);

        Assert.Equal(PlaybackStreamAnswerKind.Ready, init.Kind);
        Assert.Equal<(int, int)?>((4, process), _streams.CurrentRun(sessionId));
        Assert.False(segment.IsCompleted);
        _streams.End(sessionId);
        Assert.Equal(PlaybackStreamAnswerKind.NotFound, (await segment.WaitAsync(TestWait.Limit)).Kind);
    }

    [Fact]
    public async Task AFailedReadOfFfmpegsEncoders_FailsOnlyItsOwnStream_AndIsReadAgainForTheNext()
    {
        var reads = 0;
        _streams.SetEncoderReader(_ => Task.FromResult<IReadOnlySet<string>?>(++reads == 1 ? null : new HashSet<string> { "libx264" }));

        var first = await _streams.ReadPlaylistAsync(StartTranscode(), CancellationToken.None);
        var next = await _streams.ReadPlaylistAsync(StartTranscode(), CancellationToken.None);
        var after = await _streams.ReadPlaylistAsync(StartTranscode(), CancellationToken.None);

        Assert.Equal(PlaybackStreamService.FfmpegNotRunnable, first.Failure);
        Assert.Equal(PlaybackStreamAnswerKind.Ready, next.Kind);
        Assert.Equal(PlaybackStreamAnswerKind.Ready, after.Kind);
        Assert.Equal(2, reads);
    }

    [Fact]
    public async Task OnlyAStreamThatEncodesTheVideo_MarksItsSegmentsIndependent()
    {
        var encodes = await _streams.ReadPlaylistAsync(StartTranscode(), CancellationToken.None);
        var copies = await _streams.ReadPlaylistAsync(
            StartCopy(_copyClips.OpenGops, Remux, keyframes: [TimeSpan.FromSeconds(6)]),
            CancellationToken.None);

        Assert.Contains("#EXT-X-INDEPENDENT-SEGMENTS", encodes.Playlist!.Split('\n'));
        Assert.DoesNotContain("#EXT-X-INDEPENDENT-SEGMENTS", copies.Playlist!.Split('\n'));
    }

    [Fact]
    public async Task AnFfmpegWithoutLibx264_FailsTheStream_WithItsReason_AndStartsNoRun()
    {
        _streams.SetEncoderReader(_ => Task.FromResult<IReadOnlySet<string>?>(new HashSet<string> { "aac", "mpeg4" }));
        var sessionId = StartTranscode();

        var playlist = await _streams.ReadPlaylistAsync(sessionId, CancellationToken.None);
        var segment = await _streams.OpenSegmentAsync(sessionId, 0, CancellationToken.None);

        Assert.Equal(PlaybackStreamAnswerKind.Failed, playlist.Kind);
        Assert.Equal(PlaybackStreamService.NoH264Encoder, playlist.Failure);
        Assert.Equal(PlaybackStreamAnswerKind.Failed, segment.Kind);
        Assert.Equal(PlaybackStreamService.NoH264Encoder, segment.Failure);
        Assert.False(Directory.Exists(_streams.SessionFolder(sessionId)));
        var failure = Assert.Single(TestLog.Entries(_dir.Path), entry => entry.Comp == PlaybackStreamService.LogComponent);
        Assert.Equal(ServerLogLevel.Warn, failure.Lvl);
        Assert.Equal("Fail", failure.Op);
        Assert.Equal("noH264Encoder", failure.Data!["reason"]!.GetValue<string>());
    }

    [Fact]
    public async Task AnFfmpegThatCantRun_FailsTheStream_WithItsReason()
    {
        _streams.SetEncoderReader(_ => Task.FromResult<IReadOnlySet<string>?>(null));
        var sessionId = StartTranscode();

        var segment = await _streams.OpenSegmentAsync(sessionId, 0, CancellationToken.None);

        Assert.Equal(PlaybackStreamAnswerKind.Failed, segment.Kind);
        Assert.Equal(PlaybackStreamService.FfmpegNotRunnable, segment.Failure);
    }

    [Fact]
    public async Task ATranscodeWhoseFfmpegFails_FailsTheStream_WithItsReason()
    {
        var sessionId = StartTranscode(Path.Combine(_dir.Path, "missing.mkv"));

        var segment = await _streams.OpenSegmentAsync(sessionId, 0, CancellationToken.None);

        Assert.Equal(PlaybackStreamAnswerKind.Failed, segment.Kind);
        Assert.Equal(PlaybackStreamService.ConversionFailed, segment.Failure);
        Assert.Equal(PlaybackStreamService.ConversionFailed, (await _streams.ReadPlaylistAsync(sessionId, CancellationToken.None)).Failure);
    }

    [Fact]
    public async Task AVideoWithoutALength_FailsTheStream_WithItsReason()
    {
        var sessionId = Guid.NewGuid().ToString("N");
        _streams.Add(sessionId, Item(_clips.Clip, durationTicks: null), new DecidedPlayback(Transcode, Probe: null));

        Assert.Equal(PlaybackStreamService.NoLength, (await _streams.ReadPlaylistAsync(sessionId, CancellationToken.None)).Failure);
        Assert.Equal(PlaybackStreamService.NoLength, (await _streams.OpenSegmentAsync(sessionId, 0, CancellationToken.None)).Failure);
    }

    [Fact]
    public async Task AnExpiredSession_EndsItsWorker_AndRemovesItsFiles_AtTheNextSweep()
    {
        await _streams.StartAsync(CancellationToken.None);
        await _clock.WaitUntilArmedAsync(1);
        var session = _tokens.CreateSession(null, id => new PlaybackSession(id, "video", Transcode, PlaybackStreamService.PlaylistUrl(id)));
        _streams.Add(session.Id, Item(_clips.Clip), new DecidedPlayback(Transcode, Probe(TranscodeClipsFixture.ClipSeconds)));
        UseStandIn();
        var waiting = _streams.OpenSegmentAsync(session.Id, 0, CancellationToken.None);
        var process = await RunProcessAsync(session.Id, startSegment: 0);

        _clock.Advance(ServerMediaTokenStore.IdleLifetime - TimeSpan.FromMinutes(1));
        Assert.Equal<(int, int)?>((0, process), _streams.CurrentRun(session.Id));
        _clock.Advance(TimeSpan.FromMinutes(1));

        Assert.Equal(PlaybackStreamAnswerKind.NotFound, (await waiting.WaitAsync(TestWait.Limit)).Kind);
        await TestWait.UntilAsync(() => !Directory.Exists(_streams.SessionFolder(session.Id)), "The expired session's folder stayed.");
        StandInTool.AssertGone(process);
    }

    [Fact]
    public async Task StoppingTheServer_EndsEveryWorker_AndRemovesTheirFiles()
    {
        await _streams.StartAsync(CancellationToken.None);
        var sessionId = StartTranscode();
        UseStandIn();
        var waiting = _streams.OpenSegmentAsync(sessionId, 0, CancellationToken.None);
        var process = await RunProcessAsync(sessionId, startSegment: 0);

        await _streams.StopAsync(CancellationToken.None);

        Assert.False(Directory.Exists(_streams.SessionFolder(sessionId)));
        StandInTool.AssertGone(process);
        Assert.Equal(PlaybackStreamAnswerKind.NotFound, (await waiting.WaitAsync(TestWait.Limit)).Kind);
    }

    [Fact]
    public async Task StartingTheServer_RemovesTheFilesACrashLeft()
    {
        var leftover = Path.Combine(_root, Guid.NewGuid().ToString("N"), "run-1");
        Directory.CreateDirectory(leftover);
        await File.WriteAllBytesAsync(Path.Combine(leftover, "stream.mp4"), [1, 2, 3]);

        await _streams.StartAsync(CancellationToken.None);

        Assert.Empty(Directory.EnumerateFileSystemEntries(_root));
    }

    [Fact]
    public async Task ARemux_ListsASegmentAtTheFirstKeyframeSixSecondsOnFromTheLast_AndAnswersEachFromWhereItsListed()
    {
        var sessionId = await StartCopyAsync(_copyClips.ClosedGops, Remux);

        var playlist = await _streams.ReadPlaylistAsync(sessionId, CancellationToken.None);

        // Keyframes at 0, 1, 2.2, 2.6, 7.4, 8, 13.5, 14, 20.1, 26, and 27 start segments at 0, 7.4, 13.5, 20.1, and 27.
        Assert.Equal([7.4, 6.1, 6.6, 6.9, 3.0], Durations(playlist));
        await AssertEachSegmentStartsAtAsync(sessionId, [0, 7.4, 13.5, 20.1, 27]);
        // One run from the start writes every segment, whichever is asked for first.
        Assert.Equal(0, _streams.CurrentRun(sessionId)!.Value.StartSegment);
        var init = Saved(await _streams.OpenInitAsync(sessionId, CancellationToken.None));
        var segment = await _streams.OpenSegmentAsync(sessionId, 2, CancellationToken.None);
        var joined = Joined(init, Saved(segment));
        Assert.Equal(new[] { "video h264 High yuv420p 160x120", "audio aac LC 1" }, MediaRun.ProbeStreams(joined));
        // A segment decodes on its own, from its keyframe.
        MediaRun.Ffmpeg("-xerror", "-i", joined, "-f", "null", "-");
    }

    [Fact]
    public async Task ARemuxWhoseIndexSkipsKeyframes_StillStartsEachSegmentWhereItsListed()
    {
        // An index without the keyframes at 7.4 and 13.5, as Cues may index selectively.
        TimeSpan[] keyframes = [.. CopyClipsFixture.ForcedKeyframes.Where(time => time is not (7.4 or 13.5)).Select(TimeSpan.FromSeconds)];
        var sessionId = StartCopy(_copyClips.ClosedGops, Remux, keyframes);

        var playlist = await _streams.ReadPlaylistAsync(sessionId, CancellationToken.None);

        Assert.Equal([8, 6, 6.1, 6.9, 3.0], Durations(playlist));
        await AssertEachSegmentStartsAtAsync(sessionId, [0, 8, 14, 20.1, 27]);
    }

    [Fact]
    public async Task ARemuxOfOpenGops_StartsEachSegmentWhereItsListed_ThoughItsKeyframesDecodeUnevenlyEarly()
    {
        var sessionId = await StartCopyAsync(_copyClips.OpenGops, Remux);

        var playlist = await _streams.ReadPlaylistAsync(sessionId, CancellationToken.None);

        // Which forced keyframes stay keyframes in an open GOP is libx264's choice, so the segments are listed from those
        // the index has, each at one of the forced times.
        var starts = Durations(playlist).SkipLast(1).Aggregate(new List<double> { 0 }, (list, duration) => [.. list, list[^1] + duration]);
        Assert.True(starts.Count >= 3, $"Only {starts.Count} segments.");
        Assert.All(starts, start => Assert.Contains(CopyClipsFixture.ForcedKeyframes, forced => Math.Abs(forced - start) < 0.001));
        await AssertEachSegmentStartsAtAsync(sessionId, [.. starts]);
    }

    [Fact]
    public async Task ARemuxOfHevcTaggedHev1_TagsItHvc1()
    {
        var sessionId = await StartCopyAsync(_copyClips.Hev1, Remux, durationSeconds: 3, videoCodec: "hevc");

        var segment = await _streams.OpenSegmentAsync(sessionId, 0, CancellationToken.None);
        var init = Saved(await _streams.OpenInitAsync(sessionId, CancellationToken.None));

        var tag = MediaRun.Ffprobe("-select_streams", "V:0", "-show_entries", "stream=codec_tag_string", "-of", "csv=p=0", Joined(init, Saved(segment)));
        Assert.Equal("hvc1", tag.Trim());
    }

    [Fact]
    public async Task ARemux_NeedsNoH264Encoder()
    {
        _streams.SetEncoderReader(_ => Task.FromResult<IReadOnlySet<string>?>(new HashSet<string> { "aac" }));
        var sessionId = await StartCopyAsync(_copyClips.ClosedGops, Remux);

        Assert.Equal(PlaybackStreamAnswerKind.Ready, (await _streams.ReadPlaylistAsync(sessionId, CancellationToken.None)).Kind);
        Assert.Equal(PlaybackStreamAnswerKind.Ready, (await _streams.OpenSegmentAsync(sessionId, 0, CancellationToken.None)).Kind);
    }

    [Fact]
    public async Task AStreamCopyingOnlyItsVideo_KeepsItsVideosPackets_AndEncodesItsAudioAsAac()
    {
        var sessionId = await StartCopyAsync(_copyClips.Mp2Audio, CopiesVideo);

        List<string> parts = [];
        for (var index = 0; index < 5; index++)
        {
            parts.Add(Saved(await _streams.OpenSegmentAsync(sessionId, index, CancellationToken.None)));
        }

        var whole = Joined([Saved(await _streams.OpenInitAsync(sessionId, CancellationToken.None)), .. parts]);
        Assert.Equal(new[] { "video h264 High yuv420p 160x120", "audio aac LC 2" }, MediaRun.ProbeStreams(whole));
        Assert.Equal(VideoPacketSizes(_copyClips.Mp2Audio), VideoPacketSizes(whole));
    }

    [Fact]
    public async Task ATranscodeCopyingItsAudio_LinesUpWithARunFromTheStart_WhenStartedMidVideo()
    {
        var midway = StartCopy(_copyClips.Mpeg4Aac, CopiesAudio, durationSeconds: CopyClipsFixture.ShortSeconds);
        var fromStart = StartCopy(_copyClips.Mpeg4Aac, CopiesAudio, durationSeconds: CopyClipsFixture.ShortSeconds);

        var midwaySegment = Saved(await _streams.OpenSegmentAsync(midway, 1, CancellationToken.None));
        Assert.Equal(1, _streams.CurrentRun(midway)!.Value.StartSegment);
        var midwayInit = Saved(await _streams.OpenInitAsync(midway, CancellationToken.None));
        Assert.Equal(PlaybackStreamAnswerKind.Ready, (await _streams.OpenSegmentAsync(fromStart, 0, CancellationToken.None)).Kind);
        var fromStartSegment = Saved(await _streams.OpenSegmentAsync(fromStart, 1, CancellationToken.None));
        var fromStartInit = Saved(await _streams.OpenInitAsync(fromStart, CancellationToken.None));

        Assert.Equal(await File.ReadAllBytesAsync(fromStartInit), await File.ReadAllBytesAsync(midwayInit));
        Assert.Equal(new[] { "video h264 High yuv420p 160x120", "audio aac LC 1" }, MediaRun.ProbeStreams(Joined(midwayInit, midwaySegment)));
        Assert.Equal(MediaRun.FirstVideoTime(Joined(fromStartInit, fromStartSegment)), MediaRun.FirstVideoTime(Joined(midwayInit, midwaySegment)), precision: 3);
    }

    [Fact]
    public void AStreamCopyingItsVideo_NeedsItsKeyframeTimes()
    {
        Assert.Throws<ArgumentException>(() =>
            _streams.Add(Guid.NewGuid().ToString("N"), Item(_copyClips.ClosedGops), new DecidedPlayback(Remux, Probe(CopyClipsFixture.Seconds))));
    }

    [Theory]
    [InlineData(7.4)]
    [InlineData(7.399999)]
    [InlineData(7.396)]
    public void ACopiedSegment_StartsAtTheFragmentStartingAtItsListedStart_ThoughTheirTimesRoundApart(double fragmentStart)
    {
        // The listed start is the container index's keyframe time, and the fragment's is ffmpeg's, each rounded its own way.
        FragmentedMp4.Fragment[] fragments = [new(0, 10, 1), new(10, 10, 1 + fragmentStart), new(20, 10, 1 + 13.5)];

        Assert.Equal(1, PlaybackStreamService.FirstFragmentFrom(fragments, 7.4));
    }

    [Theory]
    [InlineData(new[] { 0, 1, 2.2, 7.4, 8, 13.5 }, 15, new[] { 7.4, 6.1, 1.5 })]
    [InlineData(new[] { 0, 6.0, 12 }, 13, new[] { 6.0, 6, 1 })]
    [InlineData(new[] { 0.0 }, 40, new[] { 40.0 })]
    [InlineData(new[] { 0, 10, 50.0 }, 40, new[] { 10.0, 30 })]
    public void KeyframeSegmentDurations_StartEachAtTheFirstKeyframeSixSecondsOn_AndEndTheLastAtTheVideosEnd(
        double[] keyframes, double duration, double[] expected)
    {
        var durations = PlaybackStreamService.KeyframeSegmentDurations([.. keyframes.Select(TimeSpan.FromSeconds)], duration);

        Assert.Equal(expected.Length, durations.Count);
        for (var index = 0; index < expected.Length; index++)
        {
            Assert.Equal(expected[index], durations[index], precision: 9);
        }
    }

    [Theory]
    [InlineData(40.04, new[] { 6, 6, 6, 6, 6, 6, 4.04 })]
    [InlineData(36.54, new[] { 6, 6, 6, 6, 6, 6.54 })]
    [InlineData(37, new[] { 6, 6, 6, 6, 6, 6, 1.0 })]
    [InlineData(3, new[] { 3.0 })]
    [InlineData(0.5, new[] { 0.5 })]
    public void EncodedSegmentDurations_AreSixSeconds_WithAShortRemainderJoinedToTheLast(double duration, double[] expected)
    {
        var durations = PlaybackStreamService.EncodedSegmentDurations(duration);

        Assert.Equal(expected.Length, durations.Count);
        for (var index = 0; index < expected.Length; index++)
        {
            Assert.Equal(expected[index], durations[index], precision: 9);
        }
    }

    [Fact]
    public void ThePlaylistsTargetDuration_IsItsLongestSegment_Rounded()
    {
        Assert.Contains("#EXT-X-TARGETDURATION:6\n", PlaybackStreamService.Playlist([6, 6, 6.4], independentSegments: true));
        Assert.Contains("#EXT-X-TARGETDURATION:7\n", PlaybackStreamService.Playlist([6, 6, 6.6], independentSegments: true));
    }

    [Fact]
    public void ParseEncoders_ReadsTheNamesListedAfterTheDashes()
    {
        const string output = "Encoders:\n V..... = Video\n A..... = Audio\n ------\n V....D libx264              libx264 H.264\n A....D aac                  AAC (Advanced Audio Coding)\n";

        Assert.Equal(new HashSet<string> { "libx264", "aac" }, PlaybackStreamService.ParseEncoders(output));
    }

    private static readonly PlaybackDecision Transcode =
        new(PlaybackMode.Transcode, PlaybackDelivery.HlsFmp4, PlaybackDecisionReason.DirectPlaybackFailed);

    private static readonly PlaybackDecision Remux =
        new(PlaybackMode.Remux, PlaybackDelivery.HlsFmp4, PlaybackDecisionReason.ContainerNotPlayable, CopiesVideo: true, CopiesAudio: true);

    private static readonly PlaybackDecision CopiesVideo =
        new(PlaybackMode.Transcode, PlaybackDelivery.HlsFmp4, PlaybackDecisionReason.AudioCodecNotPlayable, CopiesVideo: true);

    private static readonly PlaybackDecision CopiesAudio =
        new(PlaybackMode.Transcode, PlaybackDelivery.HlsFmp4, PlaybackDecisionReason.VideoCodecNotPlayable, CopiesAudio: true);

    /// <summary>Starts a stream of <paramref name="path"/> as <paramref name="decision"/> says, with the keyframe times its index gives.</summary>
    private async Task<string> StartCopyAsync(
        string path,
        PlaybackDecision decision,
        double durationSeconds = CopyClipsFixture.Seconds,
        string videoCodec = "h264")
    {
        await using var file = File.OpenRead(path);
        var keyframes = await KeyframeIndex.ReadAsync(file, CancellationToken.None);
        Assert.NotNull(keyframes);
        return StartCopy(path, decision, keyframes, durationSeconds, videoCodec);
    }

    private string StartCopy(
        string path,
        PlaybackDecision decision,
        IReadOnlyList<TimeSpan>? keyframes = null,
        double durationSeconds = CopyClipsFixture.Seconds,
        string videoCodec = "h264")
    {
        var sessionId = Guid.NewGuid().ToString("N");
        var probe = Probe(durationSeconds) with
        {
            Streams = [new VideoProbeStream { Kind = VideoProbeStreamKind.Video, Codec = videoCodec, PixelFormat = "yuv420p" }]
        };
        _streams.Add(sessionId, Item(path), new DecidedPlayback(decision, probe, keyframes));
        return sessionId;
    }

    /// <summary>
    /// Asks for each segment, last first, and checks that its first video frame shows <paramref name="starts"/>' time after
    /// the first segment's.
    /// </summary>
    private async Task AssertEachSegmentStartsAtAsync(string sessionId, double[] starts)
    {
        var segments = new string[starts.Length];
        for (var index = starts.Length - 1; index >= 0; index--)
        {
            segments[index] = Saved(await _streams.OpenSegmentAsync(sessionId, index, CancellationToken.None));
        }

        var init = Saved(await _streams.OpenInitAsync(sessionId, CancellationToken.None));
        var firstTime = MediaRun.FirstVideoTime(Joined(init, segments[0]));
        for (var index = 0; index < starts.Length; index++)
        {
            Assert.Equal(starts[index], MediaRun.FirstVideoTime(Joined(init, segments[index])) - firstTime, precision: 3);
        }
    }

    private static double[] Durations(PlaybackStreamAnswer playlist)
    {
        Assert.Equal(PlaybackStreamAnswerKind.Ready, playlist.Kind);
        return
        [
            .. playlist.Playlist!.Split('\n')
                .Where(line => line.StartsWith("#EXTINF:", StringComparison.Ordinal))
                .Select(line => Math.Round(double.Parse(line["#EXTINF:".Length..].TrimEnd(','), CultureInfo.InvariantCulture), 6))
        ];
    }

    private static List<string> VideoPacketSizes(string path) =>
        [.. MediaRun.Ffprobe("-select_streams", "V:0", "-show_entries", "packet=size", "-of", "csv=p=0", path)
            .Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)];

    private string StartTranscode(string? path = null, double durationSeconds = TranscodeClipsFixture.ClipSeconds)
    {
        var sessionId = Guid.NewGuid().ToString("N");
        _streams.Add(sessionId, Item(path ?? _clips.Clip), new DecidedPlayback(Transcode, Probe(durationSeconds)));
        return sessionId;
    }

    private static CatalogPlaybackItem Item(string path, long? durationTicks = 1) => new()
    {
        Id = "video",
        FullPath = path,
        MediaType = (int)MediaTypeValue.Video,
        DurationTicks = durationTicks
    };

    private static VideoProbe Probe(double durationSeconds) => new() { Format = "matroska,webm", DurationSeconds = durationSeconds };

    /// <summary>Runs a <see cref="StandInTool"/> in place of ffmpeg, which sleeps as a long transcode would, and has libx264.</summary>
    private void UseStandIn()
    {
        var standIn = new StandInTool(_dir.Path);
        _streams.SetEncoderReader(_ => Task.FromResult<IReadOnlySet<string>?>(new HashSet<string> { "libx264", "aac" }));
        _streams.SetFfmpeg(standIn.Tool, standIn.Arguments);
    }

    /// <summary>The process id of the session's run, once it's a run from <paramref name="startSegment"/>.</summary>
    private async Task<int> RunProcessAsync(string sessionId, int startSegment)
    {
        await TestWait.UntilAsync(
            () => _streams.CurrentRun(sessionId)?.StartSegment == startSegment,
            $"No run started at segment {startSegment}.");
        return _streams.CurrentRun(sessionId)!.Value.ProcessId;
    }

    private static void WaitForExit(int processId)
    {
        try
        {
            using var process = Process.GetProcessById(processId);
            Assert.True(process.WaitForExit(TestWait.Limit), $"Process {processId} never ended.");
        }
        catch (ArgumentException)
        {
            // It has ended.
        }
    }

    /// <summary>
    /// Writes the stand-in's run <paramref name="run"/>'s output, as ffmpeg would, from <see cref="TranscodeClipsFixture.RunOutput"/>,
    /// up to the end of its first <paramref name="fragments"/> fragments, or its init segment alone for 0, after what it
    /// has written so far.
    /// </summary>
    private async Task WriteRunOutputAsync(string sessionId, int run, int fragments)
    {
        var head = RunOutputHead(_clips.RunOutput, fragments);
        var path = Path.Combine(_streams.SessionFolder(sessionId), $"run-{run}", "stream.mp4");
        await using var output = new FileStream(path, FileMode.OpenOrCreate, FileAccess.Write, FileShare.ReadWrite | FileShare.Delete);
        output.Position = output.Length;
        await output.WriteAsync(head.AsMemory((int)output.Length));
    }

    /// <summary>A run's output up to the end of its first <paramref name="fragments"/> fragments, or its init segment for 0.</summary>
    private static byte[] RunOutputHead(string path, int fragments)
    {
        var boxes = MediaRun.TopLevelBoxes(path);
        var media = boxes.Where(box => box.Type == "mdat").ToList();
        Assert.True(media.Count >= fragments, $"The run's output has only {media.Count} fragments.");
        var end = fragments == 0 ? boxes.First(box => box.Type == "moof").Offset : media[fragments - 1].Offset + media[fragments - 1].Size;
        return File.ReadAllBytes(path)[..(int)end];
    }

    /// <summary>Copies an answer's bytes into a file of their own in the test's folder, so they outlive a run that's replaced.</summary>
    private string Saved(PlaybackStreamAnswer answer)
    {
        Assert.Equal(PlaybackStreamAnswerKind.Ready, answer.Kind);
        var range = answer.Range!;
        var bytes = new byte[range.Length];
        using (var file = new FileStream(range.Path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
        {
            file.Position = range.Offset;
            file.ReadExactly(bytes);
        }

        var saved = Path.Combine(_dir.Path, Guid.NewGuid().ToString("N") + ".mp4");
        File.WriteAllBytes(saved, bytes);
        return saved;
    }

    /// <summary>Files, such as an init segment and a segment, as one file ffprobe reads.</summary>
    private string Joined(params string[] parts)
    {
        var joined = Path.Combine(_dir.Path, Guid.NewGuid().ToString("N") + ".mp4");
        using var output = File.Create(joined);
        foreach (var part in parts)
        {
            using var input = File.OpenRead(part);
            input.CopyTo(output);
        }

        return joined;
    }
}
