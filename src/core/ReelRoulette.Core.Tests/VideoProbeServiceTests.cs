using Microsoft.Extensions.Logging.Abstractions;
using ReelRoulette.Core.Playback;
using ReelRoulette.Server.Services;
using Xunit;
using static ReelRoulette.Core.Tests.MatroskaBytes;

namespace ReelRoulette.Core.Tests;

public sealed class VideoProbeServiceTests
{
    [Fact]
    public async Task ProbeForPlay_RunsFfprobe_OnAVideo()
    {
        using var dir = new TempDirectory();
        var clipPath = Path.Combine(dir.Path, "clip.mp4");
        // ffmpeg's own MPEG-4 Part 2 and AAC encoders, which every ffmpeg build has.
        MediaRun.Ffmpeg(
            "-f", "lavfi", "-i", "testsrc2=size=160x120:rate=25:duration=1",
            "-f", "lavfi", "-i", "sine=frequency=440:duration=1",
            "-c:v", "mpeg4", "-c:a", "aac", "-shortest", clipPath);

        var probe = await new VideoProbeService(NullLogger<VideoProbeService>.Instance).ProbeForPlayAsync(clipPath, CancellationToken.None);

        Assert.NotNull(probe);
        Assert.Equal(PlaybackMediaKeys.Mp4, PlaybackMediaKeys.Container(probe, ".mp4"));
        Assert.InRange(probe.DurationSeconds, 0.9, 1.2);
        Assert.Equal("mpeg4", probe.FirstVideo!.Codec);
        Assert.Equal(160, probe.FirstVideo.Width);
        Assert.Equal("aac", probe.FirstAudio!.Codec);
    }

    [Fact]
    public async Task ProbeForPlay_ReadsWhetherAMatroskaFilesSoundIsLaced()
    {
        using var dir = new TempDirectory();
        var lacedPath = Path.Combine(dir.Path, "laced.mkv");
        await File.WriteAllBytesAsync(lacedPath, LacedPcmMatroska());
        var unlacedPath = Path.Combine(dir.Path, "unlaced.mkv");
        // ffmpeg's Matroska muxer writes each audio frame in a block of its own.
        MediaRun.Ffmpeg(
            "-f", "lavfi", "-i", "testsrc2=size=160x120:rate=25:duration=1",
            "-f", "lavfi", "-i", "sine=frequency=440:duration=1",
            "-c:v", "mpeg4", "-c:a", "aac", "-shortest", unlacedPath);
        var service = new VideoProbeService(NullLogger<VideoProbeService>.Instance);

        var laced = await service.ProbeForPlayAsync(lacedPath, CancellationToken.None);
        var unlaced = await service.ProbeForPlayAsync(unlacedPath, CancellationToken.None);

        Assert.NotNull(laced);
        Assert.Equal("pcm_s16le", laced.FirstAudio!.Codec);
        Assert.True(laced.FirstAudioLaced);
        Assert.NotNull(unlaced);
        Assert.Equal("aac", unlaced.FirstAudio!.Codec);
        Assert.False(unlaced.FirstAudioLaced);
    }

    [Fact]
    public async Task WithAudioLacing_ReadsOnlyAMatroskaFileWithSound()
    {
        using var dir = new TempDirectory();
        var path = Path.Combine(dir.Path, "laced.mkv");
        await File.WriteAllBytesAsync(path, LacedPcmMatroska());
        var service = new VideoProbeService(NullLogger<VideoProbeService>.Instance);

        Assert.True((await service.WithAudioLacingAsync(Matroska, path, CancellationToken.None))!.FirstAudioLaced);
        Assert.False((await service.WithAudioLacingAsync(Matroska with { Streams = [] }, path, CancellationToken.None))!.FirstAudioLaced);
        Assert.False((await service.WithAudioLacingAsync(Matroska with { Format = "mov,mp4,m4a,3gp,3g2,mj2" }, path, CancellationToken.None))!.FirstAudioLaced);
    }

    [Fact]
    public async Task WithAudioLacing_ThatFails_FailsTheProbe_AndLogsWhyWithoutThePath()
    {
        using var dir = new TempDirectory();
        var service = new VideoProbeService(TestLog.Logger<VideoProbeService>(dir.Path));

        // A missing file fails to open, and a path with a null character isn't a path at all, which isn't an IOException.
        Assert.Null(await service.WithAudioLacingAsync(Matroska, Path.Combine(dir.Path, "missing.mkv"), CancellationToken.None));
        Assert.Null(await service.WithAudioLacingAsync(Matroska, Path.Combine(dir.Path, "bad\0name.mkv"), CancellationToken.None));

        var failures = Failures(dir.Path);
        Assert.Equal([("lacing", "error", "FileNotFoundException"), ("lacing", "error", "ArgumentException")], failures);
        Assert.DoesNotContain(
            TestLog.Entries(dir.Path),
            entry => (entry.Msg + entry.Data!.ToJsonString()).Contains(".mkv", StringComparison.Ordinal));
    }

    [Fact]
    public async Task WithAudioLacing_ThatRunsOutOfTime_FailsTheProbe_WhileACanceledOneThrows()
    {
        using var dir = new TempDirectory();
        var service = new VideoProbeService(TestLog.Logger<VideoProbeService>(dir.Path));
        // Every read waits until its token is canceled, so only the time limit or the caller's cancel can end it.
        service.SetLacingReadOpen(_ => new StalledStream(LacedPcmMatroska()));
        service.SetLacingReadTimeLimit(TimeSpan.FromMilliseconds(50));

        Assert.Null(await service.WithAudioLacingAsync(Matroska, "laced.mkv", CancellationToken.None).WaitAsync(TestWait.Limit));
        await Assert.ThrowsAnyAsync<OperationCanceledException>(
            () => service.WithAudioLacingAsync(Matroska, "laced.mkv", new CancellationToken(canceled: true)).WaitAsync(TestWait.Limit));

        Assert.Equal([("lacing", "timedOut", null)], Failures(dir.Path));
    }

    [Fact]
    public async Task ProbeForPlay_OfAFileThatIsntAVideo_IsAFailedProbe()
    {
        using var dir = new TempDirectory();
        var path = Path.Combine(dir.Path, "not-a-video.mp4");
        await File.WriteAllBytesAsync(path, [1, 2, 3]);

        Assert.Null(await new VideoProbeService(TestLog.Logger<VideoProbeService>(dir.Path)).ProbeForPlayAsync(path, CancellationToken.None));

        Assert.Equal([("ffprobe", "exitCode", null)], Failures(dir.Path));
    }

    [Fact]
    public async Task ProbeForPlay_RunsAtOnce_WhileRefreshProbesFillTheirGate()
    {
        var service = new VideoProbeService(NullLogger<VideoProbeService>.Instance);
        var release = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var running = 0;
        service.SetProbe(async (path, _) =>
        {
            Interlocked.Increment(ref running);
            if (path.StartsWith("refresh", StringComparison.Ordinal))
            {
                await release.Task;
            }

            return new VideoProbe { Format = "avi", DurationSeconds = 1 };
        });

        var refreshProbes = Enumerable.Range(0, VideoProbeService.RefreshConcurrency + 1)
            .Select(index => service.ProbeForRefreshAsync($"refresh-{index}", CancellationToken.None))
            .ToList();
        await TestWait.UntilAsync(
            () => Volatile.Read(ref running) >= VideoProbeService.RefreshConcurrency,
            "The refresh probes never filled their gate.");

        // The gate is full, so one refresh probe waits, and a play's probe doesn't.
        Assert.NotNull(await service.ProbeForPlayAsync("play", CancellationToken.None).WaitAsync(TestWait.Limit));
        Assert.Equal(VideoProbeService.RefreshConcurrency + 1, Volatile.Read(ref running));

        release.SetResult();
        await Task.WhenAll(refreshProbes).WaitAsync(TestWait.Limit);
        Assert.Equal(VideoProbeService.RefreshConcurrency + 2, Volatile.Read(ref running));
    }

    /// <summary>A probe of a Matroska file with sound, as ffprobe reads one.</summary>
    private static readonly VideoProbe Matroska = new()
    {
        Format = "matroska,webm",
        DurationSeconds = 1,
        Streams = [new VideoProbeStream { Kind = VideoProbeStreamKind.Audio, Codec = "pcm_s16le" }]
    };

    /// <summary>Each failed probe the folder's <c>last.log</c> holds: its step, how it failed, and the exception's type.</summary>
    private static List<(string?, string?, string?)> Failures(string directory) =>
        TestLog.Entries(directory)
            .Where(entry => entry.Comp == VideoProbeService.LogComponent && entry.Op == VideoProbeService.LogOperation)
            .Select(entry => ((string?)entry.Data!["step"], (string?)entry.Data["failure"], (string?)entry.Data["error"]?["type"]))
            .ToList();

    /// <summary>
    /// A one-second Matroska file of 16-bit mono PCM at 48 kHz whose blocks each lace 8 frames of 10 ms, as mkvmerge laces
    /// audio, which ffmpeg's muxer never does.
    /// </summary>
    private static byte[] LacedPcmMatroska()
    {
        var frame = new byte[480 * 2];
        var blocks = Enumerable.Range(0, 13).Select(_ => SimpleBlock(1, KeyframeFlag | FixedSizeLacing, FixedSizeLaced([.. Enumerable.Repeat(frame, 8)])));
        return
        [
            .. Header(),
            .. Element(
                Ebml.Segment,
                Element(Ebml.Info, Unsigned(Ebml.TimestampScale, 1_000_000), Float(Ebml.Duration, 1000)),
                Element(
                    Ebml.Tracks,
                    Track(
                        1, AudioTrackType, Text(Ebml.CodecId, "A_PCM/INT/LIT"),
                        Element(Ebml.Audio, Float(Ebml.SamplingFrequency, 48_000), Unsigned(Ebml.Channels, 1), Unsigned(Ebml.BitDepth, 16)))),
                Element(Ebml.Cluster, [Unsigned(Ebml.Timestamp, 0), .. blocks]))
        ];
    }

    /// <summary>
    /// A seekable stream over <paramref name="bytes"/> whose reads wait until their token is canceled, as one from a drive
    /// that stopped answering does.
    /// </summary>
    private sealed class StalledStream(byte[] bytes) : Stream
    {
        private readonly MemoryStream _bytes = new(bytes);

        public override bool CanRead => true;
        public override bool CanSeek => true;
        public override bool CanWrite => false;
        public override long Length => _bytes.Length;

        public override long Position
        {
            get => _bytes.Position;
            set => _bytes.Position = value;
        }

        public override long Seek(long offset, SeekOrigin origin) => _bytes.Seek(offset, origin);

        public override async ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken cancellationToken = default)
        {
            await Task.Delay(Timeout.Infinite, cancellationToken);
            return 0;
        }

        public override Task<int> ReadAsync(byte[] buffer, int offset, int count, CancellationToken cancellationToken) =>
            ReadAsync(buffer.AsMemory(offset, count), cancellationToken).AsTask();

        public override int Read(byte[] buffer, int offset, int count) => throw new NotSupportedException();
        public override void Flush() { }
        public override void SetLength(long value) => throw new NotSupportedException();
        public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                _bytes.Dispose();
            }

            base.Dispose(disposing);
        }
    }
}
