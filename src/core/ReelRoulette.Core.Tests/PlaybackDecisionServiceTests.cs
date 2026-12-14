using Microsoft.Extensions.Logging.Abstractions;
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
        new HashSet<string> { "aac" },
        PlaysLacedAudio: true);

    private readonly TempDirectory _dir = new();
    private readonly VideoProbeService _probes = new(NullLogger<VideoProbeService>.Instance);
    private readonly List<string> _probedPaths = [];
    private readonly List<string> _indexedPaths = [];
    private VideoProbe? _probeAnswer = MatroskaH264Aac(5);
    private Func<IReadOnlyList<TimeSpan>?> _keyframeIndex = () => [TimeSpan.Zero, TimeSpan.FromSeconds(7.4)];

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

        var decision = (await service.DecideAsync(session.ReadPlaybackItem("video")!, Mp4H264Aac, false, CancellationToken.None)).Decision;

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

        var decision = (await service.DecideAsync(session.ReadPlaybackItem("video")!, Mp4H264Aac, false, CancellationToken.None)).Decision;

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

        var decision = (await service.DecideAsync(session.ReadPlaybackItem("photo")!, Mp4H264Aac, false, CancellationToken.None)).Decision;

        Assert.Equal(PlaybackDecisionReason.Photo, decision.Reason);
        Assert.Empty(_probedPaths);
    }

    [Fact]
    public async Task Decide_ARemux_ReadsTheVideosKeyframeIndex_AndPassesItOn()
    {
        var path = WriteVideo("Holiday.mkv", 3);
        CatalogSeed.Write(_dir.Path, items: [Probed(new SeedItem("video", path), MatroskaH264Aac(5))]);
        var (service, session) = CreateService();

        var decided = await service.DecideAsync(session.ReadPlaybackItem("video")!, Mp4H264Aac, false, CancellationToken.None);

        Assert.Equal(
            new PlaybackDecision(PlaybackMode.Remux, PlaybackDelivery.HlsFmp4, PlaybackDecisionReason.ContainerNotPlayable, CopiesVideo: true, CopiesAudio: true),
            decided.Decision);
        Assert.Equal([TimeSpan.Zero, TimeSpan.FromSeconds(7.4)], decided.KeyframeTimes);
        Assert.Equal([path], _indexedPaths);
        var entry = Assert.Single(TestLog.Entries(_dir.Path), entry => entry.Comp == "playback.decision");
        Assert.True((bool?)entry.Data!["keyframeIndexRead"]);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Decide_AVideoWhoseKeyframeIndexCantBeRead_EncodesItsVideo_AndCopiesItsAudio(bool readFails)
    {
        var path = WriteVideo("Holiday.mkv", 3);
        CatalogSeed.Write(_dir.Path, items: [Probed(new SeedItem("video", path), MatroskaH264Aac(5))]);
        var (service, session) = CreateService();
        _keyframeIndex = () => readFails ? throw new IOException("The share went away.") : null;

        var decided = await service.DecideAsync(session.ReadPlaybackItem("video")!, Mp4H264Aac, false, CancellationToken.None);

        Assert.Equal(
            new PlaybackDecision(PlaybackMode.Transcode, PlaybackDelivery.HlsFmp4, PlaybackDecisionReason.ContainerNotPlayable, CopiesAudio: true),
            decided.Decision);
        Assert.Null(decided.KeyframeTimes);
        var entry = Assert.Single(TestLog.Entries(_dir.Path), entry => entry.Comp == "playback.decision");
        Assert.False((bool?)entry.Data!["keyframeIndexRead"]);
    }

    [Theory]
    [InlineData("Holiday.mp4", false)]
    [InlineData("Holiday.mkv", true)]
    public async Task Decide_AVideoPlayedDirectlyOrEncoded_ReadsNoKeyframeIndex(string name, bool playbackFailed)
    {
        var path = WriteVideo(name, 3);
        var probe = MatroskaH264Aac(5) with { Format = name.EndsWith(".mp4", StringComparison.Ordinal) ? "mov,mp4,m4a,3gp,3g2,mj2" : "matroska,webm" };
        CatalogSeed.Write(_dir.Path, items: [Probed(new SeedItem("video", path), probe)]);
        var (service, session) = CreateService();

        var decided = await service.DecideAsync(session.ReadPlaybackItem("video")!, Mp4H264Aac, playbackFailed, CancellationToken.None);

        Assert.False(decided.Decision.CopiesVideo);
        Assert.Empty(_indexedPaths);
        Assert.Null(decided.KeyframeTimes);
        var entry = Assert.Single(TestLog.Entries(_dir.Path), entry => entry.Comp == "playback.decision");
        Assert.False(entry.Data!.ContainsKey("keyframeIndexRead"));
    }

    [Fact]
    public async Task Decide_IsALastLogEntry_WithoutTheFilesNameOrPath()
    {
        var path = WriteVideo("Secret Holiday.mkv", 3);
        CatalogSeed.Write(_dir.Path, items: [new SeedItem("video", path)]);
        _probeAnswer = MatroskaH264Aac(3) with { FirstAudioLaced = true };
        var (service, session) = CreateService();

        await service.DecideAsync(session.ReadPlaybackItem("video")!, Mp4H264Aac, true, CancellationToken.None);

        var entry = Assert.Single(TestLog.Entries(_dir.Path), entry => entry.Comp == "playback.decision");
        Assert.Equal(ServerLogLevel.Info, entry.Lvl);
        Assert.Equal(ServerLogCategory.Action, entry.Cat);
        Assert.Equal("Decide", entry.Op);
        Assert.Equal("video", (string?)entry.Data!["itemId"]);
        Assert.Equal("transcode", (string?)entry.Data["mode"]);
        Assert.Equal("hls-fmp4", (string?)entry.Data["delivery"]);
        Assert.Equal("playbackFailed", (string?)entry.Data["reason"]);
        Assert.True((bool?)entry.Data["playbackFailed"]);
        Assert.True((bool?)entry.Data["probed"]);
        Assert.Equal("matroska,webm", (string?)entry.Data["format"]);
        Assert.Equal("h264", (string?)entry.Data["videoCodec"]);
        Assert.Equal("aac", (string?)entry.Data["audioCodec"]);
        Assert.True((bool?)entry.Data["firstAudioLaced"]);
        Assert.False((bool?)entry.Data["copiesVideo"]);
        Assert.False((bool?)entry.Data["copiesAudio"]);
        var log = File.ReadAllText(Path.Combine(_dir.Path, "last.log"));
        Assert.DoesNotContain("Secret", log);
        Assert.DoesNotContain(_dir.Path, log);
    }

    private (PlaybackDecisionService Service, LibraryCatalogSession Session) CreateService()
    {
        var host = CatalogOpen.Host(_dir.Path);
        var service = new PlaybackDecisionService(host, _probes, TestLog.Logger<PlaybackDecisionService>(_dir.Path));
        service.SetKeyframeIndexReader((path, _) =>
        {
            _indexedPaths.Add(path);
            return Task.FromResult(_keyframeIndex());
        });
        return (service, host.Session);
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
            new VideoProbeStream { Kind = VideoProbeStreamKind.Audio, Codec = "aac", Channels = 2 }
        ]
    };
}
