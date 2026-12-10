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
    private readonly string _videoPath;
    private readonly LibraryCatalogHost _catalog;
    private readonly LibraryPlaybackService _playback;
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
            items:
            [
                new SeedItem("video", _videoPath)
                {
                    Duration = TimeSpan.FromSeconds(3),
                    Probe = probe,
                    ProbeStamp = new FileStamp(file.Length, file.LastWriteTimeUtc)
                },
                new SeedItem("gone", Path.Combine(_dir.Path, "Gone.mp4"))
            ]);
        _catalog = CatalogOpen.Host(_dir.Path);
        _playback = new LibraryPlaybackService(new ServerMediaTokenStore(), NullLogger<LibraryPlaybackService>.Instance, _catalog);
        var probes = new VideoProbeService();
        probes.SetProbe((_, _) => throw new InvalidOperationException("A video with a current probe result isn't probed."));
        var decisions = new PlaybackDecisionService(_catalog, probes, TestLog.Logger<PlaybackDecisionService>(_dir.Path));
        _sessions = new PlaybackSessionService(_playback, decisions);
    }

    public void Dispose() => _dir.Dispose();

    [Fact]
    public async Task Start_ADirectSession_StreamsTheItemsFile_AndReadsBackTheSame()
    {
        var started = await Start(new PlaybackSessionCreateRequest { ItemId = "video", Hints = Mp4H264Aac });

        Assert.Equal(StatusCodes.Status200OK, Status(started));
        var json = OpenApiSpec.SerializeAsServer(Value(started));
        OpenApiSpec.AssertMatchesSchema(json, "PlaybackSessionResponse");
        Assert.Equal("video", json.GetProperty("itemId").GetString());
        Assert.Equal("direct", json.GetProperty("mode").GetString());
        Assert.Equal("progressive", json.GetProperty("delivery").GetString());
        Assert.Equal("directPlayable", json.GetProperty("reason").GetString());
        var streamUrl = json.GetProperty("streamUrl").GetString()!;
        Assert.StartsWith("/api/media/", streamUrl);
        Assert.True(_playback.TryResolveMediaPath(streamUrl["/api/media/".Length..], out var streamed));
        Assert.Equal(_videoPath, streamed);

        var read = ServerHostComposition.GetPlaybackSession(json.GetProperty("playbackSessionId").GetString()!, _sessions);

        Assert.Equal(StatusCodes.Status200OK, Status(read));
        Assert.Equal(json.GetRawText(), OpenApiSpec.SerializeAsServer(Value(read)).GetRawText());
    }

    [Fact]
    public async Task Start_SayingDirectPlaybackFailed_Transcodes_WithNoStreamYet()
    {
        var started = await Start(new PlaybackSessionCreateRequest { ItemId = "video", Hints = Mp4H264Aac, DirectPlaybackFailed = true });

        var json = OpenApiSpec.SerializeAsServer(Value(started));
        OpenApiSpec.AssertMatchesSchema(json, "PlaybackSessionResponse");
        Assert.Equal("transcode", json.GetProperty("mode").GetString());
        Assert.Equal("hls-fmp4", json.GetProperty("delivery").GetString());
        Assert.Equal("directPlaybackFailed", json.GetProperty("reason").GetString());
        Assert.Equal(System.Text.Json.JsonValueKind.Null, json.GetProperty("streamUrl").ValueKind);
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

    private Task<IResult> Start(PlaybackSessionCreateRequest request) =>
        ServerHostComposition.StartPlaybackSession(request, _playback, _sessions, CancellationToken.None);

    private static object? Value(IResult result) => Assert.IsAssignableFrom<IValueHttpResult>(result).Value;

    private static int? Status(IResult result) => Assert.IsAssignableFrom<IStatusCodeHttpResult>(result).StatusCode;
}
