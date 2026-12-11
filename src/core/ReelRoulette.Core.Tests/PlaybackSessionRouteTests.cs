using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Logging.Abstractions;
using ReelRoulette.Core.Library;
using ReelRoulette.Core.Playback;
using ReelRoulette.Server.Contracts;
using ReelRoulette.Server.Hosting;
using ReelRoulette.Server.Services;
using Xunit;

namespace ReelRoulette.Core.Tests;

public sealed class PlaybackSessionRouteTests : IDisposable
{
    private static readonly PlaybackHints Mp4H264Aac = new()
    {
        Containers = [PlaybackMediaKeys.Mp4],
        VideoCodecs = ["h264"],
        AudioCodecs = ["aac"]
    };

    private readonly TempDirectory _dir = new();
    private readonly TestClock _clock = new(new DateTimeOffset(2026, 12, 9, 12, 0, 0, TimeSpan.Zero));
    private readonly string _videoPath;
    private readonly LibraryCatalogHost _catalog;
    private readonly ServerMediaTokenStore _tokens;
    private readonly LibraryPlaybackService _playback;
    private readonly PlaybackStreamService _streams;
    private readonly PlaybackSessionService _sessions;

    public PlaybackSessionRouteTests()
    {
        _videoPath = Path.Combine(_dir.Path, "Holiday.mp4");
        File.WriteAllBytes(_videoPath, [1, 2, 3]);
        var file = new FileInfo(_videoPath);
        var probe = new VideoProbe
        {
            Format = "mov,mp4,m4a,3gp,3g2,mj2",
            DurationSeconds = 3,
            Streams =
            [
                new VideoProbeStream { Kind = VideoProbeStreamKind.Video, Codec = "h264", PixelFormat = "yuv420p" },
                new VideoProbeStream { Kind = VideoProbeStreamKind.Audio, Codec = "aac" }
            ]
        };
        CatalogSeed.Write(
            _dir.Path,
            sources: [new SeedSource("s1", _dir.Path)],
            items:
            [
                new SeedItem("video", _videoPath)
                {
                    SourceId = "s1",
                    Duration = TimeSpan.FromSeconds(3),
                    Probe = probe,
                    ProbeStamp = new FileStamp(file.Length, file.LastWriteTimeUtc)
                },
                new SeedItem("gone", Path.Combine(_dir.Path, "Gone.mp4"))
            ]);
        _catalog = CatalogOpen.Host(_dir.Path);
        _tokens = new ServerMediaTokenStore(_clock);
        _playback = new LibraryPlaybackService(_tokens, NullLogger<LibraryPlaybackService>.Instance, _catalog);
        var probes = new VideoProbeService();
        probes.SetProbe((_, _) => throw new InvalidOperationException("A video with a current probe result isn't probed."));
        var decisions = new PlaybackDecisionService(_catalog, probes, TestLog.Logger<PlaybackDecisionService>(_dir.Path));
        _streams = new PlaybackStreamService(
            _tokens,
            TestLog.Logger<PlaybackStreamService>(_dir.Path),
            _clock,
            Path.Combine(_dir.Path, "streams"));
        _streams.SetEncoderReader(_ => Task.FromResult<IReadOnlySet<string>?>(new HashSet<string> { "libx264", "aac" }));
        _sessions = new PlaybackSessionService(_tokens, decisions, _streams);
    }

    public void Dispose() => _dir.Dispose();

    [Fact]
    public async Task Start_ADirectSession_StreamsTheItemsFileThroughItsId_AndReadsBackTheSame()
    {
        var started = await Start(new PlaybackSessionCreateRequest { ItemId = "video", Hints = Mp4H264Aac });

        Assert.Equal(StatusCodes.Status200OK, Status(started));
        var json = OpenApiSpec.SerializeAsServer(Value(started));
        OpenApiSpec.AssertMatchesSchema(json, "PlaybackSessionResponse");
        Assert.Equal("video", json.GetProperty("itemId").GetString());
        Assert.Equal("direct", json.GetProperty("mode").GetString());
        Assert.Equal("progressive", json.GetProperty("delivery").GetString());
        Assert.Equal("directPlayable", json.GetProperty("reason").GetString());
        var playbackSessionId = json.GetProperty("playbackSessionId").GetString()!;
        Assert.Equal($"/api/media/{playbackSessionId}", json.GetProperty("streamUrl").GetString());
        var range = await MediaRequest.ServeAsync(_tokens, playbackSessionId, "bytes=1-2");
        Assert.Equal(StatusCodes.Status206PartialContent, range.Status);
        Assert.Equal([2, 3], range.Body);
        Assert.Equal(PlaybackStreamAnswerKind.NotFound, (await _streams.ReadPlaylistAsync(playbackSessionId, CancellationToken.None)).Kind);

        var read = ServerHostComposition.GetPlaybackSession(playbackSessionId, _sessions);

        Assert.Equal(StatusCodes.Status200OK, Status(read));
        Assert.Equal(json.GetRawText(), OpenApiSpec.SerializeAsServer(Value(read)).GetRawText());
    }

    [Fact]
    public async Task Start_SayingDirectPlaybackFailed_Transcodes_ToAPlaylistOfTheWholeVideo_UnderItsMediaUrl()
    {
        var started = await Start(new PlaybackSessionCreateRequest { ItemId = "video", Hints = Mp4H264Aac, DirectPlaybackFailed = true });

        var json = OpenApiSpec.SerializeAsServer(Value(started));
        OpenApiSpec.AssertMatchesSchema(json, "PlaybackSessionResponse");
        Assert.Equal("transcode", json.GetProperty("mode").GetString());
        Assert.Equal("hls-fmp4", json.GetProperty("delivery").GetString());
        Assert.Equal("directPlaybackFailed", json.GetProperty("reason").GetString());
        var playbackSessionId = json.GetProperty("playbackSessionId").GetString()!;
        Assert.Equal($"/api/media/{playbackSessionId}/index.m3u8", json.GetProperty("streamUrl").GetString());
        var streamed = await MediaRequest.ServeAsync(_tokens, playbackSessionId);
        Assert.Equal(StatusCodes.Status404NotFound, streamed.Status);
        var playlist = await _streams.ReadPlaylistAsync(playbackSessionId, CancellationToken.None);
        Assert.Equal(PlaybackStreamAnswerKind.Ready, playlist.Kind);
        Assert.Equal(["0.m4s"], playlist.Playlist!.Split('\n', StringSplitOptions.RemoveEmptyEntries).Where(line => !line.StartsWith('#')));
    }

    [Fact]
    public async Task ASessionUnusedForAnHour_Ends_WithItsStream()
    {
        var id = await StartedId(new PlaybackSessionCreateRequest { ItemId = "video", Hints = Mp4H264Aac });

        _clock.Advance(ServerMediaTokenStore.IdleLifetime);

        var read = ServerHostComposition.GetPlaybackSession(id, _sessions);
        Assert.Equal(StatusCodes.Status404NotFound, Status(read));
        Assert.Equal(
            ServerHostComposition.PlaybackSessionNotFoundCode,
            OpenApiSpec.SerializeAsServer(Value(read)).GetProperty("code").GetString());
        Assert.Equal(StatusCodes.Status404NotFound, (await MediaRequest.ServeAsync(_tokens, id)).Status);
    }

    [Fact]
    public async Task ReadingASession_KeepsItAndItsStreamAlive()
    {
        var almostAnHour = ServerMediaTokenStore.IdleLifetime - TimeSpan.FromMinutes(1);
        var id = await StartedId(new PlaybackSessionCreateRequest { ItemId = "video", Hints = Mp4H264Aac });

        _clock.Advance(almostAnHour);
        Assert.Equal(StatusCodes.Status200OK, Status(ServerHostComposition.GetPlaybackSession(id, _sessions)));
        _clock.Advance(almostAnHour);
        Assert.Equal(StatusCodes.Status200OK, (await MediaRequest.ServeAsync(_tokens, id)).Status);
        _clock.Advance(almostAnHour);
        Assert.Equal(StatusCodes.Status200OK, Status(ServerHostComposition.GetPlaybackSession(id, _sessions)));
    }

    [Fact]
    public async Task StartingASession_RemovesTheExpiredOnes()
    {
        await StartedId(new PlaybackSessionCreateRequest { ItemId = "video", Hints = Mp4H264Aac });
        await StartedId(new PlaybackSessionCreateRequest { ItemId = "video", Hints = Mp4H264Aac, DirectPlaybackFailed = true });
        Assert.Equal(2, _tokens.Count);

        _clock.Advance(ServerMediaTokenStore.IdleLifetime);
        var id = await StartedId(new PlaybackSessionCreateRequest { ItemId = "video", Hints = Mp4H264Aac });

        Assert.Equal(1, _tokens.Count);
        Assert.Equal(StatusCodes.Status200OK, Status(ServerHostComposition.GetPlaybackSession(id, _sessions)));
    }

    [Fact]
    public async Task TheStoreStaysAtItsCapacity_UnderSessionsRandomPicksAndPlays()
    {
        while (_tokens.Count < ServerMediaTokenStore.Capacity)
        {
            _clock.Advance(TimeSpan.FromSeconds(1));
            _tokens.CreateToken(_videoPath);
        }

        var pick = new RandomRequest();
        for (var i = 0; i < 3; i++)
        {
            _clock.Advance(TimeSpan.FromSeconds(1));
            await StartedId(new PlaybackSessionCreateRequest { ItemId = "video", Hints = Mp4H264Aac });
            Assert.Equal(ServerMediaTokenStore.Capacity, _tokens.Count);
            Assert.True(_playback.TryPlayItem("video", out _, out _, out _, out _));
            Assert.Equal(ServerMediaTokenStore.Capacity, _tokens.Count);
            Assert.True(_playback.TrySelectRandom(pick, out var picked, out _, out _));
            Assert.NotNull(picked!.Item);
            Assert.Equal(ServerMediaTokenStore.Capacity, _tokens.Count);
        }
    }

    [Fact]
    public async Task Start_RecordsNoPlay()
    {
        await Start(new PlaybackSessionCreateRequest { ItemId = "video", Hints = Mp4H264Aac });

        var item = LibraryCatalogStore.Read(_catalog.Session.DatabasePath).Items.Single(item => item.Id == "video");
        Assert.Equal(0, item.PlayCount);
        Assert.Null(item.LastPlayedUtc);
    }

    [Theory]
    [InlineData("", StatusCodes.Status400BadRequest, LibraryPlaybackService.PlayItemErrorInvalidId)]
    [InlineData("unknown", StatusCodes.Status404NotFound, LibraryPlaybackService.PlayItemErrorNotFound)]
    [InlineData("gone", StatusCodes.Status404NotFound, LibraryPlaybackService.PlayItemErrorMediaMissing)]
    public async Task Start_ForAnItemThatCantPlay_IsRefusedAsThePlayRouteRefusesIt(string itemId, int status, string code)
    {
        var started = await Start(new PlaybackSessionCreateRequest { ItemId = itemId, Hints = Mp4H264Aac });

        Assert.Equal(status, Status(started));
        Assert.Equal(code, OpenApiSpec.SerializeAsServer(Value(started)).GetProperty("code").GetString());
        var played = ServerHostComposition.PlayItem(itemId, _playback, ResumeTestSupport.Service(_catalog, _dir.Path));
        Assert.Equal(status, Status(played));
    }

    [Fact]
    public void Get_AnUnknownSession_IsRefused()
    {
        var read = ServerHostComposition.GetPlaybackSession("never-started", _sessions);

        Assert.Equal(StatusCodes.Status404NotFound, Status(read));
        Assert.Equal(
            ServerHostComposition.PlaybackSessionNotFoundCode,
            OpenApiSpec.SerializeAsServer(Value(read)).GetProperty("code").GetString());
    }

    [Fact]
    public void Contract_ListsTheKeysAndNamesTheServerDecidesWith()
    {
        Assert.Equal(PlaybackMediaKeys.Containers, OpenApiSpec.ReadSchemaEnum("PlaybackContainerKey"));
        Assert.Equal(PlaybackMediaKeys.VideoCodecs, OpenApiSpec.ReadSchemaEnum("PlaybackVideoCodecKey"));
        Assert.Equal(PlaybackMediaKeys.AudioCodecs, OpenApiSpec.ReadSchemaEnum("PlaybackAudioCodecKey"));
        Assert.Equal(Enum.GetValues<PlaybackMode>().Select(mode => mode.Name()), OpenApiSpec.ReadSchemaEnum("PlaybackMode"));
        Assert.Equal(Enum.GetValues<PlaybackDelivery>().Select(delivery => delivery.Name()), OpenApiSpec.ReadSchemaEnum("PlaybackDelivery"));
        Assert.Equal(
            Enum.GetValues<PlaybackDecisionReason>().Select(reason => reason.Name()).Order(),
            OpenApiSpec.ReadSchemaEnum("PlaybackDecisionReason").Order());
    }

    private async Task<string> StartedId(PlaybackSessionCreateRequest request)
    {
        var started = await Start(request);
        Assert.Equal(StatusCodes.Status200OK, Status(started));
        return OpenApiSpec.SerializeAsServer(Value(started)).GetProperty("playbackSessionId").GetString()!;
    }

    private Task<IResult> Start(PlaybackSessionCreateRequest request) =>
        ServerHostComposition.StartPlaybackSession(request, _playback, _sessions, CancellationToken.None);

    private static object? Value(IResult result) => Assert.IsAssignableFrom<IValueHttpResult>(result).Value;

    private static int? Status(IResult result) => Assert.IsAssignableFrom<IStatusCodeHttpResult>(result).StatusCode;
}
