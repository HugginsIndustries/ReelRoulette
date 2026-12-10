using System.Diagnostics;
using ReelRoulette.Core.Playback;
using ReelRoulette.Server.Services;
using Xunit;

namespace ReelRoulette.Core.Tests;

public sealed class VideoProbeServiceTests
{
    [Fact]
    public async Task ProbeForPlay_RunsFfprobe_OnAVideo()
    {
        using var dir = new TempDirectory();
        var clipPath = Path.Combine(dir.Path, "clip.mp4");
        // ffmpeg's own MPEG-4 Part 2 and AAC encoders, which every ffmpeg build has.
        using (var generate = Process.Start(new ProcessStartInfo
        {
            FileName = "ffmpeg",
            ArgumentList =
            {
                "-hide_banner", "-loglevel", "error",
                "-f", "lavfi", "-i", "testsrc2=size=160x120:rate=25:duration=1",
                "-f", "lavfi", "-i", "sine=frequency=440:duration=1",
                "-c:v", "mpeg4", "-c:a", "aac", "-shortest", clipPath
            },
            UseShellExecute = false,
            RedirectStandardError = true
        })!)
        {
            await generate.StandardError.ReadToEndAsync();
            await generate.WaitForExitAsync();
            Assert.Equal(0, generate.ExitCode);
        }

        var probe = await new VideoProbeService().ProbeForPlayAsync(clipPath, CancellationToken.None);

        Assert.NotNull(probe);
        Assert.Equal(PlaybackMediaKeys.Mp4, PlaybackMediaKeys.Container(probe, ".mp4"));
        Assert.InRange(probe.DurationSeconds, 0.9, 1.2);
        Assert.Equal("mpeg4", probe.FirstVideo!.Codec);
        Assert.Equal(160, probe.FirstVideo.Width);
        Assert.Equal("aac", probe.FirstAudio!.Codec);
    }

    [Fact]
    public async Task ProbeForPlay_OfAFileThatIsntAVideo_IsAFailedProbe()
    {
        using var dir = new TempDirectory();
        var path = Path.Combine(dir.Path, "not-a-video.mp4");
        await File.WriteAllBytesAsync(path, [1, 2, 3]);

        Assert.Null(await new VideoProbeService().ProbeForPlayAsync(path, CancellationToken.None));
    }

    [Fact]
    public async Task ProbeForPlay_RunsAtOnce_WhileRefreshProbesFillTheirGate()
    {
        var service = new VideoProbeService();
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
}
