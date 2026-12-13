using System.Diagnostics;
using System.Globalization;
using System.Text;
using ReelRoulette.Core.Filtering;
using ReelRoulette.Core.Library;
using ReelRoulette.Core.Playback;
using ReelRoulette.Server.Contracts;
using ReelRoulette.Server.Hosting;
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
            [.. PlaybackStreamService.RunArguments(Clip, new PlaybackStreamService.StreamOptions(false, false, false, false), 0, 0, segmentCount, runFolder)]);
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

    /// <summary>The length of the clips short enough to be one segment, with their one keyframe.</summary>
    public const double OneSegmentSeconds = 4;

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

        string[] oneSegment =
        [
            "-f", "lavfi", "-i", $"testsrc2=size=160x120:rate=10:duration={OneSegmentSeconds}",
            "-f", "lavfi", "-i", $"sine=frequency=440:duration={OneSegmentSeconds}"
        ];

        // ffmpeg's own AC-3 and E-AC-3 encoders, which every ffmpeg build has.
        Ac3 = Path.Combine(_dir.Path, "ac3.mkv");
        MediaRun.Ffmpeg([.. oneSegment, "-c:v", "libx264", "-c:a", "ac3", Ac3]);
        Eac3 = Path.Combine(_dir.Path, "eac3.mkv");
        MediaRun.Ffmpeg([.. oneSegment, "-c:v", "libx264", "-c:a", "eac3", Eac3]);

        // Chapters, as films carry them, from an ffmpeg metadata file, https://ffmpeg.org/ffmpeg-formats.html#Metadata-2.
        var chapters = Path.Combine(_dir.Path, "chapters.txt");
        File.WriteAllText(
            chapters,
            ";FFMETADATA1\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=0\nEND=2000\ntitle=One\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=2000\nEND=4000\ntitle=Two\n");
        Chaptered = Path.Combine(_dir.Path, "chaptered.mkv");
        MediaRun.Ffmpeg([.. oneSegment, "-f", "ffmetadata", "-i", chapters, "-map", "0:v", "-map", "1:a", "-map_chapters", "2", "-c:v", "libx264", "-c:a", "aac", Chaptered]);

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

    /// <summary>A 4-second H.264 and AC-3 MKV.</summary>
    public string Ac3 { get; }

    /// <summary>A 4-second H.264 and E-AC-3 MKV.</summary>
    public string Eac3 { get; }

    /// <summary>A 4-second H.264 and AAC MKV with two chapters.</summary>
    public string Chaptered { get; }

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
    private readonly CoreSettingsService _settings;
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
        _settings = new CoreSettingsService(new ServerRuntimeOptions(), new ServerLogService(_dir.Path), _dir.Path);
        _streams = new PlaybackStreamService(_tokens, _settings, TestLog.Logger<PlaybackStreamService>(_dir.Path), _clock, _root);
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
        Assert.Equal(new PlaybackStreamActivity(PlaybackConversion.None, EncodesVideo: true), _streams.Activity(sessionId));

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
            using var segment = await _streams.OpenSegmentAsync(sessionId, index, CancellationToken.None);
            Assert.Equal(PlaybackStreamAnswerKind.Ready, segment.Kind);
        }

        // ffmpeg cut exactly the listed segments: the last half second is in the last, not a segment of its own.
        Assert.Equal(PlaybackStreamAnswerKind.NotFound, Kind(await _streams.OpenSegmentAsync(sessionId, 6, CancellationToken.None)));
        WaitForExit(_streams.CurrentRun(sessionId)!.Value.ProcessId);
        await TestWait.UntilAsync(
            () => _streams.Activity(sessionId).Conversion == PlaybackConversion.Finished,
            "The run that wrote the whole video never finished.");
        Assert.Equal(segments.Length, MediaRun.KeyframeTimes(Path.Combine(_streams.SessionFolder(sessionId), "run-1", "stream.mp4")).Count);
        using var init = await _streams.OpenInitAsync(sessionId, CancellationToken.None);
        Assert.Equal(PlaybackStreamAnswerKind.Ready, init.Kind);
        var first = Saved(await _streams.OpenSegmentAsync(sessionId, 0, CancellationToken.None));
        var streams = MediaRun.ProbeStreams(Joined(Saved(init), first));
        Assert.Equal(new[] { "video h264 High yuv420p 320x240", "audio aac LC 2" }, streams);
    }

    [Fact]
    public async Task AVideoLargerThan1080p_TranscodesToFitWithin1080p_AndAVideoWithoutAudioStaysSilent()
    {
        var sessionId = StartTranscode(_clips.LargeClip, TranscodeClipsFixture.LargeClipSeconds);

        using var segment = await _streams.OpenSegmentAsync(sessionId, 0, CancellationToken.None);
        using var init = await _streams.OpenInitAsync(sessionId, CancellationToken.None);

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
            Assert.Equal(PlaybackStreamAnswerKind.Ready, Kind(await _streams.OpenSegmentAsync(fromStart, index, CancellationToken.None)));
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
        (await _streams.OpenSegmentAsync(sessionId, 5, CancellationToken.None)).Dispose();
        var (_, oldProcess) = _streams.CurrentRun(sessionId)!.Value;
        var oldRunFolder = Directory.GetDirectories(_streams.SessionFolder(sessionId)).Single();

        using var earlier = await _streams.OpenSegmentAsync(sessionId, 1, CancellationToken.None);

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
        Assert.Equal(PlaybackStreamAnswerKind.NotFound, Kind(await far.WaitAsync(TestWait.Limit)));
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
        Assert.Equal(PlaybackStreamAnswerKind.NotFound, Kind(await waiting.WaitAsync(TestWait.Limit)));
        Assert.Equal(PlaybackStreamAnswerKind.NotFound, Kind(await near.WaitAsync(TestWait.Limit)));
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
        using var segment = await waiting.WaitAsync(TestWait.Limit);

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
        Assert.Equal(PlaybackStreamAnswerKind.Ready, Kind(await first.WaitAsync(TestWait.Limit)));

        // A player whose buffer is full asks for nothing while the run writes on.
        var last = PlaybackStreamService.EncodedSegmentDurations(TranscodeClipsFixture.ClipSeconds).Count - 1;
        Assert.True(last > 1 + PlaybackStreamService.RestartDistance, "The seek is within reach of the one segment read.");
        await WriteRunOutputAsync(sessionId, run: 1, fragments: last + 1);
        using var seek = await _streams.OpenSegmentAsync(sessionId, last, CancellationToken.None).WaitAsync(TestWait.Limit);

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

        Assert.Equal(PlaybackStreamAnswerKind.NotFound, Kind(await older.WaitAsync(TestWait.Limit)));
        Assert.Equal<(int, int)?>((PlaybackStreamService.RestartDistance + 2, newerProcess), _streams.CurrentRun(sessionId));
        StandInTool.AssertGone(olderProcess);
        Assert.False(newer.IsCompleted);
        _streams.End(sessionId);
        Assert.Equal(PlaybackStreamAnswerKind.NotFound, Kind(await newer.WaitAsync(TestWait.Limit)));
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

        Assert.Equal(PlaybackStreamAnswerKind.Ready, Kind(await newer.WaitAsync(TestWait.Limit)));
        using var olderAnswer = await older.WaitAsync(TestWait.Limit);
        Assert.Equal(PlaybackStreamAnswerKind.Ready, olderAnswer.Kind);
        Assert.Equal(Path.Combine(_streams.SessionFolder(sessionId), "run-2", "stream.mp4"), olderAnswer.Range!.File.Name);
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
        Assert.Equal(PlaybackStreamAnswerKind.NotFound, Kind(await first.WaitAsync(TestWait.Limit)));
        var process = await RunProcessAsync(sessionId, startSegment: 5);
        await WriteRunOutputAsync(sessionId, run: 3, fragments: 3);

        Assert.Equal(PlaybackStreamAnswerKind.Ready, Kind(await second.WaitAsync(TestWait.Limit)));
        Assert.Equal(PlaybackStreamAnswerKind.Ready, Kind(await third.WaitAsync(TestWait.Limit)));
        Assert.Equal<(int, int)?>((5, process), _streams.CurrentRun(sessionId));
    }

    [Fact]
    public async Task FarRequestsWaitingForTheFirstKeyframe_StartOneRun_AtTheLowestSegmentAnyAskedFor()
    {
        // A player resuming partway asks for its segment and the one before, both past the reach of a run from the start.
        var sessionId = StartCopy(_copyClips.ClosedGops, Remux, KeyframesEvery(6, 120), durationSeconds: 120);
        UseStandIn();
        var lower = _streams.OpenSegmentAsync(sessionId, 8, CancellationToken.None);
        await RunProcessAsync(sessionId, startSegment: 0);

        // The run from the start shows where the first keyframe is, and the higher request is the first to look.
        await WriteRunOutputAsync(sessionId, run: 1, fragments: 1);
        var higher = _streams.OpenSegmentAsync(sessionId, 10, CancellationToken.None);

        await RunProcessAsync(sessionId, startSegment: 8);
        Assert.Equal([0, 8], StartedSegments());
        _streams.End(sessionId);
        Assert.Equal(PlaybackStreamAnswerKind.NotFound, Kind(await lower.WaitAsync(TestWait.Limit)));
        Assert.Equal(PlaybackStreamAnswerKind.NotFound, Kind(await higher.WaitAsync(TestWait.Limit)));
    }

    [Fact]
    public async Task RequestsThatWouldEachReplaceTheRun_GatherAndStartOneRun_AtTheLowestSegmentThatReachesTheNewest()
    {
        // Safari resuming partway asks for the init segment, which starts a run from the start, and once that run has shown
        // where the first keyframe is, for the segment it seeks into and then the one before. The gather ends once both have
        // joined it, rather than after its time, so the test can't race it.
        var sessionId = StartCopy(_copyClips.ClosedGops, Remux, KeyframesEvery(6, 3000), durationSeconds: 3000);
        UseStandIn();
        var gathering = 0;
        var gathered = new TaskCompletionSource();
        _streams.SetRunGather(async cancellationToken =>
        {
            Interlocked.Increment(ref gathering);
            await gathered.Task.WaitAsync(cancellationToken);
        });
        var init = _streams.OpenInitAsync(sessionId, CancellationToken.None);
        await RunProcessAsync(sessionId, startSegment: 0);
        await WriteRunOutputAsync(sessionId, run: 1, fragments: 1);
        Assert.Equal(PlaybackStreamAnswerKind.Ready, Kind(await init.WaitAsync(TestWait.Limit)));

        var seekedInto = _streams.OpenSegmentAsync(sessionId, 421, CancellationToken.None);
        var before = _streams.OpenSegmentAsync(sessionId, 420, CancellationToken.None);
        await TestWait.UntilAsync(() => Volatile.Read(ref gathering) == 2, "The two requests never gathered.");
        gathered.SetResult();

        await RunProcessAsync(sessionId, startSegment: 420);
        Assert.Equal([0, 420], StartedSegments());
        _streams.End(sessionId);
        Assert.Equal(PlaybackStreamAnswerKind.NotFound, Kind(await seekedInto.WaitAsync(TestWait.Limit)));
        Assert.Equal(PlaybackStreamAnswerKind.NotFound, Kind(await before.WaitAsync(TestWait.Limit)));
    }

    [Fact]
    public async Task AnOlderRequestGatheredWithANewerFarOne_StartsTheNewersRun_AndIsNotFound()
    {
        // Each request's gather ends when the test says, the older's first, so it's the older that starts the run.
        var sessionId = StartTranscode(durationSeconds: 600);
        UseStandIn();
        var gates = new[] { new TaskCompletionSource(), new TaskCompletionSource() };
        var gathering = 0;
        _streams.SetRunGather(cancellationToken => gates[Interlocked.Increment(ref gathering) - 1].Task.WaitAsync(cancellationToken));
        var first = _streams.OpenSegmentAsync(sessionId, 0, CancellationToken.None);
        await RunProcessAsync(sessionId, startSegment: 0);

        var older = _streams.OpenSegmentAsync(sessionId, 20, CancellationToken.None);
        await TestWait.UntilAsync(() => Volatile.Read(ref gathering) == 1, "The older request never gathered.");
        var newer = _streams.OpenSegmentAsync(sessionId, 60, CancellationToken.None);
        await TestWait.UntilAsync(() => Volatile.Read(ref gathering) == 2, "The newer request never gathered.");
        gates[0].SetResult();

        // The older starts the run the newer waits for, at the newer's segment, which the older's doesn't reach.
        await RunProcessAsync(sessionId, startSegment: 60);
        Assert.Equal(PlaybackStreamAnswerKind.NotFound, Kind(await older.WaitAsync(TestWait.Limit)));
        gates[1].SetResult();
        Assert.Equal([0, 60], StartedSegments());
        _streams.End(sessionId);
        Assert.Equal(PlaybackStreamAnswerKind.NotFound, Kind(await first.WaitAsync(TestWait.Limit)));
        Assert.Equal(PlaybackStreamAnswerKind.NotFound, Kind(await newer.WaitAsync(TestWait.Limit)));
    }

    [Fact]
    public async Task ASegmentAnswered_StillReads_AfterARunReplacesItsRun()
    {
        var sessionId = StartTranscode();
        UseStandIn();
        var first = _streams.OpenSegmentAsync(sessionId, 0, CancellationToken.None);
        await RunProcessAsync(sessionId, startSegment: 0);
        await WriteRunOutputAsync(sessionId, run: 1, fragments: 1);
        using var answer = await first.WaitAsync(TestWait.Limit);

        // A seek far ahead replaces the run, removing its folder, before the answer's response reads it.
        var far = _streams.OpenSegmentAsync(sessionId, PlaybackStreamService.RestartDistance + 2, CancellationToken.None);
        await RunProcessAsync(sessionId, startSegment: PlaybackStreamService.RestartDistance + 2);

        Assert.Equal(RunOutputHead(_clips.RunOutput, 1)[RunOutputHead(_clips.RunOutput, 0).Length..], Bytes(answer));
        _streams.End(sessionId);
        Assert.Equal(PlaybackStreamAnswerKind.NotFound, Kind(await far.WaitAsync(TestWait.Limit)));
    }

    [Fact]
    public async Task AStreamRequest_IsLoggedOnce_AsItsResponseEnds_WithItsWait_TheBytesSent_AndItsTimeInAll()
    {
        var sessionId = StartTranscode();
        UseStandIn();
        var request = _streams.StartRequest(sessionId, PlaybackStreamPart.Segment, segment: 0, range: "bytes=0-")!;
        var answering = _streams.OpenSegmentAsync(sessionId, 0, CancellationToken.None);
        await RunProcessAsync(sessionId, startSegment: 0);
        _clock.Advance(TimeSpan.FromSeconds(2));
        await WriteRunOutputAsync(sessionId, run: 1, fragments: 1);
        using var answer = await answering.WaitAsync(TestWait.Limit);
        request.Answered(answer);
        _clock.Advance(TimeSpan.FromSeconds(3));

        request.End(bytesSent: answer.Range!.Length, cutOff: false);
        request.End(bytesSent: 0, cutOff: true);

        var logged = Assert.Single(Logged("Request")).Data!;
        Assert.Equal("video", logged["itemId"]!.GetValue<string>());
        Assert.Equal("segment", logged["part"]!.GetValue<string>());
        Assert.Equal(0, logged["segment"]!.GetValue<int>());
        Assert.Equal("bytes=0-", logged["range"]!.GetValue<string>());
        Assert.Equal("ready", logged["outcome"]!.GetValue<string>());
        Assert.Equal(2000, logged["waitMs"]!.GetValue<long>());
        Assert.Equal(answer.Range!.Length, logged["bytes"]!.GetValue<long>());
        Assert.True(logged["completed"]!.GetValue<bool>());
        Assert.Equal(5000, logged["ms"]!.GetValue<long>());
        Assert.Equal(0, logged["runStart"]!.GetValue<int>());
    }

    [Fact]
    public async Task AStreamRequestThePlayerGaveUpOn_IsLoggedAsCancelled_AndOneNotFoundAsSuch_ButNoneForAnUnknownSession()
    {
        var sessionId = StartTranscode();
        UseStandIn();
        var givenUp = _streams.StartRequest(sessionId, PlaybackStreamPart.Init, segment: 0, range: null)!;
        _clock.Advance(TimeSpan.FromSeconds(2));
        givenUp.End(bytesSent: 0, cutOff: true);
        var notFound = _streams.StartRequest(sessionId, PlaybackStreamPart.Segment, segment: 99, range: null)!;
        notFound.Answered(await _streams.OpenSegmentAsync(sessionId, 99, CancellationToken.None));
        notFound.End(bytesSent: 0, cutOff: false);

        Assert.Null(_streams.StartRequest("never-started", PlaybackStreamPart.Playlist, segment: 0, range: null));
        var logged = Logged("Request").Select(entry => entry.Data!).ToList();
        Assert.Equal(["init", "segment"], logged.Select(data => data["part"]!.GetValue<string>()));
        Assert.Equal(["cancelled", "notFound"], logged.Select(data => data["outcome"]!.GetValue<string>()));
        Assert.Equal([false, true], logged.Select(data => data["completed"]!.GetValue<bool>()));
        Assert.Null(logged[0]["waitMs"]);
        Assert.Equal(2000, logged[0]["ms"]!.GetValue<long>());
        Assert.Equal(0, logged[1]["waitMs"]!.GetValue<long>());
    }

    [Fact]
    public async Task ARunThatEndsOnItsOwn_IsLogged_WithHowFarItGot_ButNotOneStopped()
    {
        var sessionId = StartTranscode();
        UseStandIn();
        var replaced = _streams.OpenSegmentAsync(sessionId, 0, CancellationToken.None);
        await RunProcessAsync(sessionId, startSegment: 0);
        var far = _streams.OpenSegmentAsync(sessionId, PlaybackStreamService.RestartDistance + 2, CancellationToken.None);
        var process = await RunProcessAsync(sessionId, startSegment: PlaybackStreamService.RestartDistance + 2);
        Assert.Equal(PlaybackStreamAnswerKind.NotFound, Kind(await replaced.WaitAsync(TestWait.Limit)));
        await WriteRunOutputAsync(sessionId, run: 2, fragments: 2);
        Assert.Equal(PlaybackStreamAnswerKind.Ready, Kind(await far.WaitAsync(TestWait.Limit)));

        Kill(process);

        await TestWait.UntilAsync(() => Logged("End").Count > 0, "The run's end wasn't logged.");
        var end = Assert.Single(Logged("End"));
        Assert.Equal(PlaybackStreamService.RestartDistance + 2, end.Data!["segment"]!.GetValue<int>());
        Assert.Equal(PlaybackStreamService.RestartDistance + 3, end.Data!["lastSegment"]!.GetValue<int>());
        Assert.NotEqual(0, end.Data!["exitCode"]!.GetValue<int>());
    }

    [Fact]
    public async Task ARunCopyingTheVideo_PausesFarEnoughAheadOfTheNewestSegmentAskedOfIt_AndStartsAgainPastWhatItWrote()
    {
        // Two 6-second segments, checked often, so a run the test writes stops as soon as it's that far ahead.
        _streams.SetAheadLimit(TimeSpan.FromSeconds(12), TimeSpan.FromMilliseconds(10));
        var sessionId = StartCopy(_copyClips.ClosedGops, Remux, KeyframesEvery(6, 120), durationSeconds: 120);
        UseStandIn();
        var asked = _streams.OpenSegmentAsync(sessionId, 2, CancellationToken.None);
        var process = await RunProcessAsync(sessionId, startSegment: 0);

        // Writing segment 3 is one segment past the segment asked for, though three past the run's start.
        await WriteRunOutputAsync(sessionId, run: 1, fragments: 4);
        Assert.Equal(PlaybackStreamAnswerKind.Ready, Kind(await asked.WaitAsync(TestWait.Limit)));
        await WriteRunOutputAsync(sessionId, run: 1, fragments: 5);

        await TestWait.UntilAsync(() => Logged("Pause").Count > 0, "The run never paused.");
        var pause = Assert.Single(Logged("Pause"));
        Assert.Equal([0, 3, 2], new[] { "segment", "lastSegment", "asked" }.Select(name => pause.Data![name]!.GetValue<int>()));
        WaitForExit(process);
        Assert.Equal(PlaybackConversion.Paused, _streams.Activity(sessionId).Conversion);
        Assert.Empty(Logged("End"));

        // What it wrote whole is answered from its files, and the segment past them starts a run there.
        Assert.Equal(PlaybackStreamAnswerKind.Ready, Kind(await _streams.OpenSegmentAsync(sessionId, 3, CancellationToken.None)));
        Assert.Equal([0], StartedSegments());
        var next = _streams.OpenSegmentAsync(sessionId, 4, CancellationToken.None);
        await RunProcessAsync(sessionId, startSegment: 4);
        Assert.Equal([0, 4], StartedSegments());
        _streams.End(sessionId);
        Assert.Equal(PlaybackStreamAnswerKind.NotFound, Kind(await next.WaitAsync(TestWait.Limit)));
    }

    [Fact]
    public async Task APausedCopyRun_StartsARunAtASegmentItReachedButNeverFinished_RatherThanWaitingOnIt()
    {
        _streams.SetAheadLimit(TimeSpan.FromSeconds(12), TimeSpan.FromMilliseconds(10));
        var output = await CopyRunOutputAsync(_copyClips.ClosedGops);
        var fragments = output.Index.Fragments;
        var firstKeyframe = fragments.First(fragment => fragment.StartsAtKeyframe).StartSeconds!.Value;
        var keyframe = fragments.ToList().FindIndex(fragment => fragment.StartsAtKeyframe && fragment.StartSeconds - firstKeyframe > 20);
        // A fragment ffmpeg cut within the GOP before the keyframe at 20.1 s, which the index lists as a keyframe, as an
        // index can list one where ffmpeg's output has none.
        var cut = fragments[keyframe - 1];
        Assert.False(cut.StartsAtKeyframe);
        var listed = cut.StartSeconds!.Value - firstKeyframe;
        Assert.InRange(listed, 19.5, 20);
        TimeSpan[] keyframes = [.. new[] { 1, 2.2, 2.6, 7.4, 8, 13.5, 14, listed, 26, 27 }.Select(TimeSpan.FromSeconds)];
        var sessionId = StartCopy(_copyClips.ClosedGops, Remux, keyframes);
        UseStandIn();
        var asked = _streams.OpenSegmentAsync(sessionId, 0, CancellationToken.None);
        var process = await RunProcessAsync(sessionId, startSegment: 0);

        // It pauses having written to the fragment cut at the listed keyframe, where segment 3 starts, so segment 2 is
        // within its reach, though it never wrote the keyframe fragment that ends it.
        await WriteRunOutputAsync(sessionId, run: 1, fragments: keyframe, output.Path);
        Assert.Equal(PlaybackStreamAnswerKind.Ready, Kind(await asked.WaitAsync(TestWait.Limit)));
        await TestWait.UntilAsync(() => Logged("Pause").Count > 0, "The run never paused.");
        WaitForExit(process);

        var unfinished = _streams.OpenSegmentAsync(sessionId, 2, CancellationToken.None);
        await RunProcessAsync(sessionId, startSegment: 2);
        Assert.Equal([0, 2], StartedSegments());
        _streams.End(sessionId);
        Assert.Equal(PlaybackStreamAnswerKind.NotFound, Kind(await unfinished.WaitAsync(TestWait.Limit)));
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

        using var answer = await init.WaitAsync(TestWait.Limit);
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

        using var init = await _streams.OpenInitAsync(sessionId, CancellationToken.None).WaitAsync(TestWait.Limit);

        Assert.Equal(PlaybackStreamAnswerKind.Ready, init.Kind);
        Assert.Equal<(int, int)?>((4, process), _streams.CurrentRun(sessionId));
        Assert.False(segment.IsCompleted);
        _streams.End(sessionId);
        Assert.Equal(PlaybackStreamAnswerKind.NotFound, Kind(await segment.WaitAsync(TestWait.Limit)));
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
    public async Task EveryStream_MarksItsSegmentsIndependent()
    {
        var encodes = await _streams.ReadPlaylistAsync(StartTranscode(), CancellationToken.None);
        var copies = await _streams.ReadPlaylistAsync(
            StartCopy(_copyClips.OpenGops, Remux, keyframes: [TimeSpan.FromSeconds(6)]),
            CancellationToken.None);

        Assert.Contains("#EXT-X-INDEPENDENT-SEGMENTS", encodes.Playlist!.Split('\n'));
        Assert.Contains("#EXT-X-INDEPENDENT-SEGMENTS", copies.Playlist!.Split('\n'));
    }

    [Fact]
    public async Task AnFfmpegWithoutLibx264_FailsTheStream_WithItsReason_AndStartsNoRun()
    {
        _streams.SetEncoderReader(_ => Task.FromResult<IReadOnlySet<string>?>(new HashSet<string> { "aac", "mpeg4" }));
        var sessionId = StartTranscode();

        var playlist = await _streams.ReadPlaylistAsync(sessionId, CancellationToken.None);
        using var segment = await _streams.OpenSegmentAsync(sessionId, 0, CancellationToken.None);

        Assert.Equal(PlaybackStreamAnswerKind.Failed, playlist.Kind);
        Assert.Equal(PlaybackStreamService.NoH264Encoder, playlist.Failure);
        Assert.Equal(PlaybackStreamAnswerKind.Failed, segment.Kind);
        Assert.Equal(PlaybackStreamService.NoH264Encoder, segment.Failure);
        Assert.False(Directory.Exists(_streams.SessionFolder(sessionId)));
        var failure = Assert.Single(Logged("Fail"));
        Assert.Equal(ServerLogLevel.Warn, failure.Lvl);
        Assert.Equal("noH264Encoder", failure.Data!["reason"]!.GetValue<string>());
    }

    [Fact]
    public async Task AnFfmpegThatCantRun_FailsTheStream_WithItsReason()
    {
        _streams.SetEncoderReader(_ => Task.FromResult<IReadOnlySet<string>?>(null));
        var sessionId = StartTranscode();

        using var segment = await _streams.OpenSegmentAsync(sessionId, 0, CancellationToken.None);

        Assert.Equal(PlaybackStreamAnswerKind.Failed, segment.Kind);
        Assert.Equal(PlaybackStreamService.FfmpegNotRunnable, segment.Failure);
    }

    [Fact]
    public async Task ATranscodeWhoseFfmpegFails_FailsTheStream_WithItsReason()
    {
        var sessionId = StartTranscode(Path.Combine(_dir.Path, "missing.mkv"));

        using var segment = await _streams.OpenSegmentAsync(sessionId, 0, CancellationToken.None);

        Assert.Equal(PlaybackStreamAnswerKind.Failed, segment.Kind);
        Assert.Equal(PlaybackStreamService.ConversionFailed, segment.Failure);
        Assert.Equal(PlaybackStreamService.ConversionFailed, (await _streams.ReadPlaylistAsync(sessionId, CancellationToken.None)).Failure);
        Assert.Equal(PlaybackConversion.Failed, _streams.Activity(sessionId).Conversion);
    }

    [Fact]
    public async Task ARunWhoseFfmpegEndsWithAnError_BeforeAnyRequestNotices_ShowsAsFailed()
    {
        UseStandIn();
        var sessionId = StartTranscode();
        using var leaving = new CancellationTokenSource();
        var request = _streams.OpenSegmentAsync(sessionId, 0, leaving.Token);
        var process = await RunProcessAsync(sessionId, startSegment: 0);
        await leaving.CancelAsync();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => request.WaitAsync(TestWait.Limit));

        Kill(process);

        await TestWait.UntilAsync(
            () => _streams.Activity(sessionId).Conversion != PlaybackConversion.Running,
            "The run still shows as running after its ffmpeg ended.");
        Assert.Equal(PlaybackConversion.Failed, _streams.Activity(sessionId).Conversion);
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
        var (session, _) = _tokens.CreateSession(
            null,
            id => new PlaybackSession(id, "video", "Holiday.mp4", null, Transcode, PlaybackStreamService.PlaylistUrl(id)),
            _tokens.TakeTicket());
        _streams.Add(session.Id, Item(_clips.Clip), new DecidedPlayback(Transcode, Probe(TranscodeClipsFixture.ClipSeconds)));
        UseStandIn();
        var waiting = _streams.OpenSegmentAsync(session.Id, 0, CancellationToken.None);
        var process = await RunProcessAsync(session.Id, startSegment: 0);

        _clock.Advance(ServerMediaTokenStore.IdleLifetime - TimeSpan.FromMinutes(1));
        Assert.Equal<(int, int)?>((0, process), _streams.CurrentRun(session.Id));
        _clock.Advance(TimeSpan.FromMinutes(1));

        Assert.Equal(PlaybackStreamAnswerKind.NotFound, Kind(await waiting.WaitAsync(TestWait.Limit)));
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
        Assert.Equal(PlaybackStreamAnswerKind.NotFound, Kind(await waiting.WaitAsync(TestWait.Limit)));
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
    public async Task AtTheEncodeLimit_ARunWaitsInLine_AndStartsOnceARunsFfmpegEnds()
    {
        LimitEncodes(1);
        UseStandIn();
        var first = StartTranscode();
        _ = _streams.OpenSegmentAsync(first, 0, CancellationToken.None);
        var firstProcess = await RunProcessAsync(first, startSegment: 0);
        var second = StartTranscode();

        var waiting = _streams.OpenSegmentAsync(second, 0, CancellationToken.None);

        await WaitUntilInLineAsync(1);
        Assert.Null(_streams.CurrentRun(second));
        Assert.False(Directory.Exists(_streams.SessionFolder(second)));
        Assert.Equal((1, 1), _streams.EncodeSlotsInUse());

        // As ffmpeg ends once it has written the whole video.
        Kill(firstProcess);
        await RunProcessAsync(second, startSegment: 0);
        Assert.Equal((1, 0), _streams.EncodeSlotsInUse());
        _streams.End(second);
        Assert.Equal(PlaybackStreamAnswerKind.NotFound, Kind(await waiting.WaitAsync(TestWait.Limit)));
        Assert.Equal((0, 0), _streams.EncodeSlotsInUse());
    }

    [Fact]
    public async Task ARequestThatEndsWhileInLine_LeavesNoWorkerOrFolder_AndTheNextInLineGetsTheSlot()
    {
        LimitEncodes(1);
        UseStandIn();
        var running = StartTranscode();
        _ = _streams.OpenSegmentAsync(running, 0, CancellationToken.None);
        var runningProcess = await RunProcessAsync(running, startSegment: 0);
        var leaving = StartTranscode();
        var staying = StartTranscode();
        using var seek = new CancellationTokenSource();
        var left = _streams.OpenSegmentAsync(leaving, 0, seek.Token);
        await WaitUntilInLineAsync(1);
        _ = _streams.OpenSegmentAsync(staying, 0, CancellationToken.None);
        await WaitUntilInLineAsync(2);

        await seek.CancelAsync();

        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => left.WaitAsync(TestWait.Limit));
        await WaitUntilInLineAsync(1);
        AssertRunning(runningProcess);
        _streams.End(running);
        await RunProcessAsync(staying, startSegment: 0);
        Assert.Null(_streams.CurrentRun(leaving));
        Assert.False(Directory.Exists(_streams.SessionFolder(leaving)));
        Assert.Equal((1, 0), _streams.EncodeSlotsInUse());
    }

    [Fact]
    public async Task EndingASession_TakesItsRequestsOutOfLine()
    {
        LimitEncodes(1);
        UseStandIn();
        var running = StartTranscode();
        _ = _streams.OpenSegmentAsync(running, 0, CancellationToken.None);
        var runningProcess = await RunProcessAsync(running, startSegment: 0);
        var ended = StartTranscode();
        var segment = _streams.OpenSegmentAsync(ended, 0, CancellationToken.None);
        var init = _streams.OpenInitAsync(ended, CancellationToken.None);
        await WaitUntilInLineAsync(2);

        _streams.End(ended);

        Assert.Equal(PlaybackStreamAnswerKind.NotFound, Kind(await segment.WaitAsync(TestWait.Limit)));
        Assert.Equal(PlaybackStreamAnswerKind.NotFound, Kind(await init.WaitAsync(TestWait.Limit)));
        AssertRunning(runningProcess);
        Assert.Equal((1, 0), _streams.EncodeSlotsInUse());
        Assert.False(Directory.Exists(_streams.SessionFolder(ended)));
    }

    [Fact]
    public async Task ARequestInLine_IsServedByTheRunAnotherRequestOfItsSessionStarted_AndGivesUpItsPlace()
    {
        LimitEncodes(1);
        UseStandIn();
        var running = StartTranscode();
        _ = _streams.OpenSegmentAsync(running, 0, CancellationToken.None);
        await RunProcessAsync(running, startSegment: 0);
        var sessionId = StartTranscode();
        // A player asks for the init segment and the first segment together.
        var init = _streams.OpenInitAsync(sessionId, CancellationToken.None);
        await WaitUntilInLineAsync(1);
        var segment = _streams.OpenSegmentAsync(sessionId, 0, CancellationToken.None);
        await WaitUntilInLineAsync(2);

        _streams.End(running);

        var process = await RunProcessAsync(sessionId, startSegment: 0);
        await WaitUntilInLineAsync(0);
        AssertRunning(process);
        Assert.Equal((1, 0), _streams.EncodeSlotsInUse());
        await WriteRunOutputAsync(sessionId, run: 1, fragments: 1);
        Assert.Equal(PlaybackStreamAnswerKind.Ready, Kind(await init.WaitAsync(TestWait.Limit)));
        Assert.Equal(PlaybackStreamAnswerKind.Ready, Kind(await segment.WaitAsync(TestWait.Limit)));
    }

    [Fact]
    public async Task ASeekPastReach_ReplacesItsRunWithItsSlot_WithoutWaitingBehindAnotherSession()
    {
        LimitEncodes(1);
        UseStandIn();
        var seeking = StartTranscode();
        _ = _streams.OpenSegmentAsync(seeking, 0, CancellationToken.None);
        var oldProcess = await RunProcessAsync(seeking, startSegment: 0);
        var other = StartTranscode();
        _ = _streams.OpenSegmentAsync(other, 0, CancellationToken.None);
        await WaitUntilInLineAsync(1);

        _ = _streams.OpenSegmentAsync(seeking, PlaybackStreamService.RestartDistance + 1, CancellationToken.None);

        await RunProcessAsync(seeking, startSegment: PlaybackStreamService.RestartDistance + 1);
        StandInTool.AssertGone(oldProcess);
        Assert.Null(_streams.CurrentRun(other));
        Assert.Equal((1, 1), _streams.EncodeSlotsInUse());
    }

    [Fact]
    public async Task ARemux_StartsAtTheEncodeLimit_WithoutASlot()
    {
        LimitEncodes(1);
        UseStandIn();
        var transcode = StartTranscode();
        _ = _streams.OpenSegmentAsync(transcode, 0, CancellationToken.None);
        var transcodeProcess = await RunProcessAsync(transcode, startSegment: 0);
        var remux = await StartCopyAsync(_copyClips.ClosedGops, Remux);

        _ = _streams.OpenSegmentAsync(remux, 0, CancellationToken.None);

        await RunProcessAsync(remux, startSegment: 0);
        AssertRunning(transcodeProcess);
        Assert.Equal((1, 0), _streams.EncodeSlotsInUse());
        Assert.Equal(new PlaybackStreamActivity(PlaybackConversion.Running, EncodesVideo: false), _streams.Activity(remux));
    }

    [Fact]
    public async Task RaisingTheEncodeLimit_StartsARunWaitingInLine()
    {
        LimitEncodes(1);
        UseStandIn();
        var running = StartTranscode();
        _ = _streams.OpenSegmentAsync(running, 0, CancellationToken.None);
        var runningProcess = await RunProcessAsync(running, startSegment: 0);
        var waiting = StartTranscode();
        _ = _streams.OpenSegmentAsync(waiting, 0, CancellationToken.None);
        await WaitUntilInLineAsync(1);

        LimitEncodes(2);

        await RunProcessAsync(waiting, startSegment: 0);
        AssertRunning(runningProcess);
        Assert.Equal((2, 0), _streams.EncodeSlotsInUse());
    }

    [Fact]
    public async Task ARequestWhoseWaitRunsOutInLine_SaysTheServerIsAtItsLimit_AndOneWaitingOnItsRunThatItsTooSlow()
    {
        LimitEncodes(1);
        UseStandIn();
        _streams.SetSegmentWaitLimit(TimeSpan.FromSeconds(1));
        var running = StartTranscode();
        var slow = _streams.OpenSegmentAsync(running, 0, CancellationToken.None);
        await RunProcessAsync(running, startSegment: 0);
        var waiting = StartTranscode();

        using var inLine = await _streams.OpenSegmentAsync(waiting, 0, CancellationToken.None).WaitAsync(TestWait.Limit);

        Assert.Equal(PlaybackStreamService.EncodesAtLimit, inLine.Failure);
        Assert.Equal(PlaybackStreamService.ConversionTooSlow, (await slow.WaitAsync(TestWait.Limit)).Failure);
        Assert.Equal((1, 0), _streams.EncodeSlotsInUse());
    }

    [Fact]
    public async Task APlaylistSaysWhyARequestsWaitRanOut_UntilALaterRequestIsAnswered()
    {
        LimitEncodes(1);
        UseStandIn();
        _streams.SetSegmentWaitLimit(TimeSpan.FromSeconds(1));
        var running = StartTranscode();
        var slow = _streams.OpenSegmentAsync(running, 0, CancellationToken.None);
        await RunProcessAsync(running, startSegment: 0);
        var waiting = StartTranscode();
        Kind(await _streams.OpenSegmentAsync(waiting, 0, CancellationToken.None).WaitAsync(TestWait.Limit));
        Kind(await slow.WaitAsync(TestWait.Limit));

        Assert.Equal(PlaybackStreamService.EncodesAtLimit, (await _streams.ReadPlaylistAsync(waiting, CancellationToken.None)).Failure);
        Assert.Equal(PlaybackStreamService.ConversionTooSlow, (await _streams.ReadPlaylistAsync(running, CancellationToken.None)).Failure);

        // The run writes the segment, and the next request for it is answered.
        await WriteRunOutputAsync(running, run: 1, fragments: 1);
        Assert.Equal(PlaybackStreamAnswerKind.Ready, Kind(await _streams.OpenSegmentAsync(running, 0, CancellationToken.None).WaitAsync(TestWait.Limit)));
        Assert.Equal(PlaybackStreamAnswerKind.Ready, Kind(await _streams.ReadPlaylistAsync(running, CancellationToken.None)));
    }

    [Fact]
    public async Task ARemux_ListsASegmentAtTheFirstKeyframeSixSecondsOnFromTheLast_AndAnswersEachFromWhereItsListed()
    {
        var sessionId = await StartCopyAsync(_copyClips.ClosedGops, Remux);

        var playlist = await _streams.ReadPlaylistAsync(sessionId, CancellationToken.None);

        // Keyframes at 0, 1, 2.2, 2.6, 7.4, 8, 13.5, 14, 20.1, 26, and 27 start segments at 0, 7.4, 13.5, 20.1, and 27.
        Assert.Equal([7.4, 6.1, 6.6, 6.9, 3.0], Durations(playlist));
        await AssertEachSegmentStartsAtAsync(sessionId, [0, 7.4, 13.5, 20.1, 27]);
        var init = Saved(await _streams.OpenInitAsync(sessionId, CancellationToken.None));
        using var segment = await _streams.OpenSegmentAsync(sessionId, 2, CancellationToken.None);
        var joined = Joined(init, Saved(segment));
        Assert.Equal(new[] { "video h264 High yuv420p 160x120", "audio aac LC 1" }, MediaRun.ProbeStreams(joined));
        // A segment decodes on its own, from its keyframe.
        MediaRun.Ffmpeg("-xerror", "-i", joined, "-f", "null", "-");
    }

    [Fact]
    public async Task ARemux_ServesEachSegmentAsFragmentsCutWithinItsGops_StartingAtItsKeyframe_AndEveryFrameOnce()
    {
        var sessionId = await StartCopyAsync(_copyClips.ClosedGops, Remux);
        double[] starts = [0, 7.4, 13.5, 20.1, 27];
        await AssertEachSegmentStartsAtAsync(sessionId, starts);

        var init = Saved(await _streams.OpenInitAsync(sessionId, CancellationToken.None));
        var frames = 0;
        for (var index = 0; index < starts.Length; index++)
        {
            var segment = Saved(await _streams.OpenSegmentAsync(sessionId, index, CancellationToken.None));
            var flags = VideoPacketFlags(Joined(init, segment));
            Assert.Contains('K', flags[0]);
            var fragments = MediaRun.TopLevelBoxes(segment).Count(box => box.Type == "moof");
            var keyframes = flags.Count(packet => packet.Contains('K'));
            Assert.True(fragments > keyframes, $"Segment {index} has {fragments} fragments for its {keyframes} keyframes.");
            frames += flags.Count;
        }

        Assert.Equal(VideoPacketFlags(_copyClips.ClosedGops).Count, frames);
    }

    [Fact]
    public async Task ARemux_StartsItsRunAgainAtAFarSegment_LinedUpWithARunFromTheStart()
    {
        var far = await StartCopyAsync(_copyClips.ClosedGops, Remux);
        var fromStart = await StartCopyAsync(_copyClips.ClosedGops, Remux);
        // Reading the clip at 4 times real time, -readrate, https://ffmpeg.org/ffmpeg.html#Advanced-options, so the run from
        // the start is still short of the far segment once it has shown where the first keyframe is, as a film's would be.
        var ffmpeg = MediaTools.ResolveTool("ffmpeg");
        _streams.SetFfmpeg(ffmpeg, ["-readrate", "4"]);

        // The segment starts at 27 s, and the clip's B-frames land ffmpeg's seek on the keyframe at 26 s.
        var farSegment = Saved(await _streams.OpenSegmentAsync(far, 4, CancellationToken.None));
        Assert.Equal(4, _streams.CurrentRun(far)!.Value.StartSegment);
        var farInit = Saved(await _streams.OpenInitAsync(far, CancellationToken.None));
        _streams.SetFfmpeg(ffmpeg, []);
        for (var index = 0; index < 4; index++)
        {
            Assert.Equal(PlaybackStreamAnswerKind.Ready, Kind(await _streams.OpenSegmentAsync(fromStart, index, CancellationToken.None)));
        }

        var fromStartSegment = Saved(await _streams.OpenSegmentAsync(fromStart, 4, CancellationToken.None));
        Assert.Equal(0, _streams.CurrentRun(fromStart)!.Value.StartSegment);
        var fromStartInit = Saved(await _streams.OpenInitAsync(fromStart, CancellationToken.None));

        Assert.Equal(await File.ReadAllBytesAsync(fromStartInit), await File.ReadAllBytesAsync(farInit));
        Assert.Equal(VideoPacketSizes(Joined(fromStartInit, fromStartSegment)), VideoPacketSizes(Joined(farInit, farSegment)));
        Assert.Equal(MediaRun.FirstVideoTime(Joined(fromStartInit, fromStartSegment)), MediaRun.FirstVideoTime(Joined(farInit, farSegment)), precision: 3);
    }

    [Theory]
    [InlineData("ac3", "dac3")]
    [InlineData("eac3", "dec3")]
    public async Task ARemuxOfDolbyAudio_WritesTheAudiosSetupInItsInitSegment(string codec, string setupBox)
    {
        var path = codec == "ac3" ? _copyClips.Ac3 : _copyClips.Eac3;
        var sessionId = await StartCopyAsync(path, Remux, durationSeconds: CopyClipsFixture.OneSegmentSeconds, audioCodec: codec);

        var segment = Saved(await _streams.OpenSegmentAsync(sessionId, 0, CancellationToken.None));
        var init = Saved(await _streams.OpenInitAsync(sessionId, CancellationToken.None));

        // ffmpeg's MP4 muxer writes AC-3's and E-AC-3's setup box from their first packets.
        Assert.Contains(setupBox, Encoding.Latin1.GetString(await File.ReadAllBytesAsync(init)));
        var codecs = MediaRun.Ffprobe("-show_entries", "stream=codec_name", "-of", "csv=p=0", Joined(init, segment));
        Assert.Equal(new[] { "h264", codec }, codecs.Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries));
    }

    [Theory]
    [InlineData("ac3", true, true)]
    [InlineData("eac3", true, true)]
    [InlineData("aac", true, false)]
    [InlineData("ac3", false, false)]
    public void OnlyARunCopyingDolbyAudio_WritesItsInitSegmentOnceTheAudiosPacketsAreIn(string codec, bool copiesAudio, bool delaysInit)
    {
        var decision = copiesAudio ? Remux : CopiesVideo;
        var probe = Probe(CopyClipsFixture.Seconds) with
        {
            Streams =
            [
                new VideoProbeStream { Kind = VideoProbeStreamKind.Video, Codec = "h264", PixelFormat = "yuv420p" },
                new VideoProbeStream { Kind = VideoProbeStreamKind.Audio, Codec = codec }
            ]
        };

        var options = PlaybackStreamService.OptionsFor(new DecidedPlayback(decision, probe, [TimeSpan.Zero]));

        Assert.Equal(delaysInit, options.DelaysInit);
    }

    [Fact]
    public async Task ARemux_LeavesOutTheVideosChapters()
    {
        var sessionId = await StartCopyAsync(_copyClips.Chaptered, Remux, durationSeconds: CopyClipsFixture.OneSegmentSeconds);

        Assert.Equal(PlaybackStreamAnswerKind.Ready, Kind(await _streams.OpenSegmentAsync(sessionId, 0, CancellationToken.None)));
        var init = Saved(await _streams.OpenInitAsync(sessionId, CancellationToken.None));

        // Its video and audio, without the chapter track ffmpeg's MP4 muxer would add.
        Assert.Equal(2, MoovTracks(init));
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

        using var segment = await _streams.OpenSegmentAsync(sessionId, 0, CancellationToken.None);
        var init = Saved(await _streams.OpenInitAsync(sessionId, CancellationToken.None));

        var tag = MediaRun.Ffprobe("-select_streams", "V:0", "-show_entries", "stream=codec_tag_string", "-of", "csv=p=0", Joined(init, Saved(segment)));
        Assert.Equal("hvc1", tag.Trim());
    }

    [Fact]
    public async Task ARemux_NeedsNoH264Encoder()
    {
        _streams.SetEncoderReader(_ => Task.FromResult<IReadOnlySet<string>?>(new HashSet<string> { "aac" }));
        var sessionId = await StartCopyAsync(_copyClips.ClosedGops, Remux);

        Assert.Equal(PlaybackStreamAnswerKind.Ready, Kind(await _streams.ReadPlaylistAsync(sessionId, CancellationToken.None)));
        Assert.Equal(PlaybackStreamAnswerKind.Ready, Kind(await _streams.OpenSegmentAsync(sessionId, 0, CancellationToken.None)));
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
        Assert.Equal(PlaybackStreamAnswerKind.Ready, Kind(await _streams.OpenSegmentAsync(fromStart, 0, CancellationToken.None)));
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
        FragmentedMp4.Fragment[] fragments = [new(0, 10, 1, true), new(10, 10, 1 + fragmentStart, true), new(20, 10, 1 + 13.5, true)];

        Assert.Equal(1, PlaybackStreamService.FirstFragmentFrom(fragments, firstKeyframeSeconds: 1, 7.4));
    }

    [Fact]
    public void ACopiedSegment_StartsAtTheFirstFragmentFromItsListedStart_ThatStartsAtAKeyframe()
    {
        // A fragment ffmpeg cut within a GOP at the listed start, as when the container's index lists a keyframe ffmpeg
        // doesn't read as one, then one more within the GOP, the next keyframe's, and one of audio alone.
        FragmentedMp4.Fragment[] fragments =
        [
            new(0, 10, 1, true), new(10, 10, 1 + 7.4, false), new(20, 10, 1 + 8.4, false), new(30, 10, 1 + 9, true), new(40, 10, null, false)
        ];

        Assert.Equal(3, PlaybackStreamService.FirstFragmentFrom(fragments, firstKeyframeSeconds: 1, 7.4));
        Assert.Equal(fragments.Length, PlaybackStreamService.FirstFragmentFrom(fragments, firstKeyframeSeconds: 1, 9.5));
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
        Assert.Contains("#EXT-X-TARGETDURATION:6\n", PlaybackStreamService.Playlist([6, 6, 6.4]));
        Assert.Contains("#EXT-X-TARGETDURATION:7\n", PlaybackStreamService.Playlist([6, 6, 6.6]));
    }

    [Fact]
    public void ParseEncoders_ReadsTheNamesListedAfterTheDashes()
    {
        const string output = "Encoders:\n V..... = Video\n A..... = Audio\n ------\n V....D libx264              libx264 H.264\n A....D aac                  AAC (Advanced Audio Coding)\n";

        Assert.Equal(new HashSet<string> { "libx264", "aac" }, PlaybackStreamService.ParseEncoders(output));
    }

    private static readonly PlaybackDecision Transcode =
        new(PlaybackMode.Transcode, PlaybackDelivery.HlsFmp4, PlaybackDecisionReason.PlaybackFailed);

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
        string videoCodec = "h264",
        string audioCodec = "aac")
    {
        await using var file = File.OpenRead(path);
        var keyframes = await KeyframeIndex.ReadAsync(file, CancellationToken.None);
        Assert.NotNull(keyframes);
        return StartCopy(path, decision, keyframes, durationSeconds, videoCodec, audioCodec);
    }

    private string StartCopy(
        string path,
        PlaybackDecision decision,
        IReadOnlyList<TimeSpan>? keyframes = null,
        double durationSeconds = CopyClipsFixture.Seconds,
        string videoCodec = "h264",
        string audioCodec = "aac")
    {
        var sessionId = Guid.NewGuid().ToString("N");
        var probe = Probe(durationSeconds) with
        {
            Streams =
            [
                new VideoProbeStream { Kind = VideoProbeStreamKind.Video, Codec = videoCodec, PixelFormat = "yuv420p" },
                new VideoProbeStream { Kind = VideoProbeStreamKind.Audio, Codec = audioCodec }
            ]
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

    /// <summary>How many tracks the <c>moov</c> of an init segment holds: its <c>trak</c> boxes.</summary>
    private static int MoovTracks(string init)
    {
        var bytes = File.ReadAllBytes(init);
        var (_, moovOffset, moovSize) = MediaRun.TopLevelBoxes(init).Single(box => box.Type == "moov");
        var tracks = 0;
        for (var offset = moovOffset + 8; offset + 8 <= moovOffset + moovSize;)
        {
            var size = System.Buffers.Binary.BinaryPrimitives.ReadUInt32BigEndian(bytes.AsSpan((int)offset));
            tracks += Encoding.Latin1.GetString(bytes, (int)offset + 4, 4) == "trak" ? 1 : 0;
            offset += size;
        }

        return tracks;
    }

    /// <summary>The flags of each of the file's video packets, in the file's order, such as K for a keyframe.</summary>
    private static List<string> VideoPacketFlags(string path) =>
        [.. MediaRun.Ffprobe("-select_streams", "V:0", "-show_entries", "packet=flags", "-of", "csv=p=0", path)
            .Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)];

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

    private void LimitEncodes(int limit) =>
        _settings.UpdatePlaybackSettings(new PlaybackSettingsUpdateRequest { MaxConcurrentVideoEncodes = limit });

    private async Task WaitUntilInLineAsync(int waiting) =>
        await TestWait.UntilAsync(
            () => _streams.EncodeSlotsInUse().Waiting == waiting,
            $"{_streams.EncodeSlotsInUse().Waiting} requests wait for an encode slot, not {waiting}.");

    /// <summary>
    /// Asserts that a run's stand-in is still running, so what a test waited for came before it ended its sleep and gave
    /// back its slot.
    /// </summary>
    private static void AssertRunning(int processId)
    {
        using var process = Process.GetProcessById(processId);
        Assert.False(process.HasExited, $"Process {processId} has ended.");
    }

    /// <summary>Ends a run's process from outside, as ffmpeg ends once it has written the whole video.</summary>
    private static void Kill(int processId)
    {
        using var process = Process.GetProcessById(processId);
        process.Kill();
        Assert.True(process.WaitForExit(TestWait.Limit), $"Process {processId} never ended.");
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
    /// Writes the stand-in's run <paramref name="run"/>'s output, as ffmpeg would, from <paramref name="from"/>, or
    /// <see cref="TranscodeClipsFixture.RunOutput"/>, up to the end of its first <paramref name="fragments"/> fragments, or
    /// its init segment alone for 0, after what it has written so far.
    /// </summary>
    private async Task WriteRunOutputAsync(string sessionId, int run, int fragments, string? from = null)
    {
        var head = RunOutputHead(from ?? _clips.RunOutput, fragments);
        var path = Path.Combine(_streams.SessionFolder(sessionId), $"run-{run}", "stream.mp4");
        await using var output = new FileStream(path, FileMode.OpenOrCreate, FileAccess.Write, FileShare.ReadWrite | FileShare.Delete);
        output.Position = output.Length;
        await output.WriteAsync(head.AsMemory((int)output.Length));
    }

    /// <summary>The output of a run that copies <paramref name="path"/> from its start, as ffmpeg writes it, with its index.</summary>
    private async Task<(string Path, FragmentedMp4 Index)> CopyRunOutputAsync(string path)
    {
        var folder = Path.Combine(_dir.Path, "copy-run");
        Directory.CreateDirectory(folder);
        MediaRun.Ffmpeg([.. PlaybackStreamService.RunArguments(path, new PlaybackStreamService.StreamOptions(true, true, false, false), 0, 0, 1, folder)]);
        var output = Path.Combine(folder, "stream.mp4");
        var index = new FragmentedMp4();
        await using var file = File.OpenRead(output);
        Assert.True(await index.ReadAsync(file, CancellationToken.None));
        return (output, index);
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

    /// <summary>Keyframes every <paramref name="seconds"/> seconds after the first, up to <paramref name="durationSeconds"/>.</summary>
    private static List<TimeSpan> KeyframesEvery(int seconds, int durationSeconds) =>
        [.. Enumerable.Range(1, durationSeconds / seconds - 1).Select(index => TimeSpan.FromSeconds(index * seconds))];

    /// <summary>The stream's <c>last.log</c> entries of operation <paramref name="op"/>, oldest first.</summary>
    private List<ServerLogEntry> Logged(string op) =>
        [.. TestLog.Entries(_dir.Path).Where(entry => entry.Comp == PlaybackStreamService.LogComponent && entry.Op == op)];

    /// <summary>The segments the session's runs started at, by their <c>last.log</c> entries, oldest first.</summary>
    private List<int> StartedSegments() => [.. Logged("Start").Select(entry => entry.Data!["segment"]!.GetValue<int>())];

    /// <summary>An answer's kind, once its file, if any, is let go, so a run that replaces its run can remove it on Windows.</summary>
    private static PlaybackStreamAnswerKind Kind(PlaybackStreamAnswer answer)
    {
        answer.Dispose();
        return answer.Kind;
    }

    /// <summary>An answer's bytes, read from the file it opened, which is then let go.</summary>
    private static byte[] Bytes(PlaybackStreamAnswer answer)
    {
        using (answer)
        {
            Assert.Equal(PlaybackStreamAnswerKind.Ready, answer.Kind);
            var range = answer.Range!;
            var bytes = new byte[range.Length];
            range.File.Position = range.Offset;
            range.File.ReadExactly(bytes);
            return bytes;
        }
    }

    /// <summary>Copies an answer's bytes into a file of their own in the test's folder, so they outlive a run that's replaced.</summary>
    private string Saved(PlaybackStreamAnswer answer)
    {
        var saved = Path.Combine(_dir.Path, Guid.NewGuid().ToString("N") + ".mp4");
        File.WriteAllBytes(saved, Bytes(answer));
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
