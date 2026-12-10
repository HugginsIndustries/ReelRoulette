using ReelRoulette.Core.Library;
using ReelRoulette.Core.Playback;
using ReelRoulette.Server.Services;
using Xunit;

namespace ReelRoulette.Core.Tests;

public sealed class PlaybackDecisionServiceTests : IDisposable
{
    private static readonly PlaybackClientHints Mp4H264Aac = new(
        new HashSet<string> { PlaybackMediaKeys.Mp4 },
        new HashSet<string> { "h264" },
        new HashSet<string> { "aac" });

    private readonly TempDirectory _dir = new();
    private readonly VideoProbeService _probes = new();
    private readonly List<string> _probedPaths = [];
    private VideoProbe? _probeAnswer = MatroskaH264Aac(5);

    public PlaybackDecisionServiceTests()
    {
        _probes.SetProbe((path, _) =>
        {
            lock (_probedPaths)
            {
                _probedPaths.Add(path);
            }

            return Task.FromResult<VideoProbe?>(_probeAnswer);
        });
    }

    public void Dispose() => _dir.Dispose();

    [Fact]
    public async Task Decide_AVideoWithoutAProbeResult_ProbesIt_AndStoresItWithItsDuration()
    {
        var path = WriteVideo("Holiday.mkv", 3);
        CatalogSeed.Write(_dir.Path, items: [new SeedItem("video", path) { Duration = TimeSpan.FromSeconds(3) }]);
        var (service, session) = CreateService();

        var decision = await service.DecideAsync(session.ReadPlaybackItem("video")!, Mp4H264Aac, false, CancellationToken.None);

        Assert.Equal(PlaybackDecisionReason.ContainerNotPlayable, decision.Reason);
        Assert.Equal([path], _probedPaths);
        var stored = session.ReadVideoProbe("video")!;
        Assert.Equal(MatroskaH264Aac(5).ToStoredJson(), stored.Probe.ToStoredJson());
        var file = new FileInfo(path);
        Assert.True(stored.Stamp.Matches(file.Length, file.LastWriteTimeUtc));
        Assert.Equal(TimeSpan.FromSeconds(5).Ticks, session.ReadPlaybackItem("video")!.DurationTicks);

        // The stored result is current, so the next play reads it without probing.
        await service.DecideAsync(session.ReadPlaybackItem("video")!, Mp4H264Aac, false, CancellationToken.None);
        Assert.Single(_probedPaths);
    }

    [Fact]
    public async Task Decide_AVideoWhoseFileChangedSinceItsResult_ProbesItAgain_AndStoresTheNewDuration()
    {
        var path = WriteVideo("Holiday.mkv", 3);
        CatalogSeed.Write(_dir.Path, items: [Probed(new SeedItem("video", path), MatroskaH264Aac(3))]);
        var (service, session) = CreateService();

        await service.DecideAsync(session.ReadPlaybackItem("video")!, Mp4H264Aac, false, CancellationToken.None);
        Assert.Empty(_probedPaths);

        // The video is replaced at the same path by a longer one.
        File.WriteAllBytes(path, new byte[7]);
        File.SetLastWriteTimeUtc(path, new DateTime(2026, 12, 9, 12, 0, 0, DateTimeKind.Utc));
        _probeAnswer = MatroskaH264Aac(7);
        await service.DecideAsync(session.ReadPlaybackItem("video")!, Mp4H264Aac, false, CancellationToken.None);

        Assert.Equal([path], _probedPaths);
        Assert.Equal(TimeSpan.FromSeconds(7).Ticks, session.ReadPlaybackItem("video")!.DurationTicks);
        Assert.True(session.ReadVideoProbe("video")!.Stamp.Matches(7, new DateTime(2026, 12, 9, 12, 0, 0, DateTimeKind.Utc)));
    }

    [Fact]
    public async Task Decide_AFailedProbe_StoresNothing_AndPlaysTheVideoDirectly()
    {
        var path = WriteVideo("Holiday.mkv", 3);
        CatalogSeed.Write(_dir.Path, items: [new SeedItem("video", path) { Duration = TimeSpan.FromSeconds(3) }]);
        var (service, session) = CreateService();
        _probeAnswer = null;

        var decision = await service.DecideAsync(session.ReadPlaybackItem("video")!, Mp4H264Aac, false, CancellationToken.None);

        Assert.Equal(new PlaybackDecision(PlaybackMode.Direct, PlaybackDelivery.Progressive, PlaybackDecisionReason.NoProbeResult), decision);
        Assert.Null(session.ReadVideoProbe("video"));
        Assert.Equal(TimeSpan.FromSeconds(3).Ticks, session.ReadPlaybackItem("video")!.DurationTicks);
    }

    [Fact]
    public async Task Decide_APhoto_ProbesNothing()
    {
        var path = WriteVideo("Beach.jpg", 3);
        CatalogSeed.Write(_dir.Path, items: [new SeedItem("photo", path) { MediaType = 1 }]);
        var (service, session) = CreateService();

        var decision = await service.DecideAsync(session.ReadPlaybackItem("photo")!, Mp4H264Aac, false, CancellationToken.None);

        Assert.Equal(PlaybackDecisionReason.Photo, decision.Reason);
        Assert.Empty(_probedPaths);
    }

    [Fact]
    public async Task Decide_IsALastLogEntry_WithoutTheFilesNameOrPath()
    {
        var path = WriteVideo("Secret Holiday.mkv", 3);
        CatalogSeed.Write(_dir.Path, items: [new SeedItem("video", path)]);
        var (service, session) = CreateService();

        await service.DecideAsync(session.ReadPlaybackItem("video")!, Mp4H264Aac, true, CancellationToken.None);

        var entry = Assert.Single(TestLog.Entries(_dir.Path), entry => entry.Comp == "playback.decision");
        Assert.Equal(ServerLogLevel.Info, entry.Lvl);
        Assert.Equal(ServerLogCategory.Action, entry.Cat);
        Assert.Equal("Decide", entry.Op);
        Assert.Equal("video", (string?)entry.Data!["itemId"]);
        Assert.Equal("transcode", (string?)entry.Data["mode"]);
        Assert.Equal("hls-fmp4", (string?)entry.Data["delivery"]);
        Assert.Equal("directPlaybackFailed", (string?)entry.Data["reason"]);
        Assert.True((bool?)entry.Data["directPlaybackFailed"]);
        Assert.True((bool?)entry.Data["probed"]);
        Assert.Equal("matroska,webm", (string?)entry.Data["format"]);
        Assert.Equal("h264", (string?)entry.Data["videoCodec"]);
        Assert.Equal("aac", (string?)entry.Data["audioCodec"]);
        var log = File.ReadAllText(Path.Combine(_dir.Path, "last.log"));
        Assert.DoesNotContain("Secret", log);
        Assert.DoesNotContain(_dir.Path, log);
    }

    private (PlaybackDecisionService Service, LibraryCatalogSession Session) CreateService()
    {
        var host = CatalogOpen.Host(_dir.Path);
        return (new PlaybackDecisionService(host, _probes, TestLog.Logger<PlaybackDecisionService>(_dir.Path)), host.Session);
    }

    private string WriteVideo(string name, int bytes)
    {
        var path = Path.Combine(_dir.Path, name);
        File.WriteAllBytes(path, new byte[bytes]);
        return path;
    }

    /// <summary><paramref name="item"/> with <paramref name="probe"/> stored as read from its file as it is.</summary>
    private static SeedItem Probed(SeedItem item, VideoProbe probe)
    {
        var file = new FileInfo(item.FullPath);
        return item with
        {
            Duration = TimeSpan.FromTicks(probe.DurationTicks),
            Probe = probe,
            ProbeStamp = new FileStamp(file.Length, file.LastWriteTimeUtc)
        };
    }

    private static VideoProbe MatroskaH264Aac(double seconds) => new()
    {
        Format = "matroska,webm",
        DurationSeconds = seconds,
        Streams =
        [
            new VideoProbeStream { Kind = VideoProbeStreamKind.Video, Codec = "h264", PixelFormat = "yuv420p" },
            new VideoProbeStream { Kind = VideoProbeStreamKind.Audio, Codec = "aac" }
        ]
    };
}
