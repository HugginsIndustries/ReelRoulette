using System.Text.Json;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Logging.Abstractions;
using ReelRoulette.Core.Library;
using ReelRoulette.Core.Playback;
using ReelRoulette.Server.Contracts;
using ReelRoulette.Server.Hosting;
using ReelRoulette.Server.Services;
using Xunit;

namespace ReelRoulette.Core.Tests;

/// <summary>A remux or transcode session's stream through its routes, on a clip the copy tests make with ffmpeg.</summary>
public sealed class PlaybackStreamRouteTests : IClassFixture<CopyClipsFixture>, IDisposable
{
    private static readonly PlaybackHints Mp4H264Aac = new()
    {
        Containers = [PlaybackMediaKeys.Mp4],
        VideoCodecs = ["h264"],
        AudioCodecs = ["aac"]
    };

    private readonly TempDirectory _dir = new();
    private readonly TestClock _clock = new(new DateTimeOffset(2026, 12, 11, 12, 0, 0, TimeSpan.Zero));
    private readonly ServerMediaTokenStore _tokens;
    private readonly LibraryPlaybackService _playback;
    private readonly PlaybackStreamService _streams;
    private readonly PlaybackSessionService _sessions;

    public PlaybackStreamRouteTests(CopyClipsFixture clips)
    {
        // A copy of the clip, so the catalog's source holds it.
        var video = Path.Combine(_dir.Path, "Holiday.mkv");
        File.Copy(clips.ClosedGops, video);
        var file = new FileInfo(video);
        var probe = new VideoProbe
        {
            Format = "matroska,webm",
            DurationSeconds = CopyClipsFixture.Seconds,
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
                new SeedItem("video", video)
                {
                    SourceId = "s1",
                    Duration = TimeSpan.FromSeconds(CopyClipsFixture.Seconds),
                    Probe = probe,
                    ProbeStamp = new FileStamp(file.Length, file.LastWriteTimeUtc)
                }
            ]);
        var catalog = CatalogOpen.Host(_dir.Path);
        _tokens = new ServerMediaTokenStore(_clock);
        _playback = new LibraryPlaybackService(_tokens, NullLogger<LibraryPlaybackService>.Instance, catalog);
        var decisions = new PlaybackDecisionService(catalog, new VideoProbeService(), TestLog.Logger<PlaybackDecisionService>(_dir.Path));
        _streams = new PlaybackStreamService(_tokens, TestLog.Logger<PlaybackStreamService>(_dir.Path), _clock, Path.Combine(_dir.Path, "streams"));
        _sessions = new PlaybackSessionService(_tokens, decisions, _streams);
    }

    public void Dispose()
    {
        _streams.StopAsync(CancellationToken.None).GetAwaiter().GetResult();
        _dir.Dispose();
    }

    [Theory]
    [InlineData(false, "remux", "audio aac LC 1")]
    [InlineData(true, "transcode", "audio aac LC 2")]
    public async Task ASession_StreamsItsPlaylist_InitSegment_AndEverySegment_ThroughItsStreamUrl(
        bool directPlaybackFailed,
        string mode,
        string audio)
    {
        var session = await StartAsync(directPlaybackFailed);
        Assert.Equal(mode, session.GetProperty("mode").GetString());
        var id = session.GetProperty("playbackSessionId").GetString()!;
        Assert.Equal($"/api/media/{id}/index.m3u8", session.GetProperty("streamUrl").GetString());

        var playlist = await ServeAsync(context => ServerHostComposition.ServeStreamPlaylist(context, id, _tokens, _streams, CancellationToken.None));

        Assert.Equal(StatusCodes.Status200OK, playlist.Status);
        Assert.Equal("application/vnd.apple.mpegurl", playlist.ContentType);
        var lines = System.Text.Encoding.UTF8.GetString(playlist.Body).Split('\n', StringSplitOptions.RemoveEmptyEntries);
        Assert.Contains("#EXT-X-MAP:URI=\"init.mp4\"", lines);
        var segments = lines.Where(line => !line.StartsWith('#')).ToList();
        Assert.Equal(Enumerable.Range(0, segments.Count).Select(index => $"{index}.m4s"), segments);

        var init = await ServeAsync(context => ServerHostComposition.ServeStreamInit(context, id, _tokens, _streams, CancellationToken.None));
        Assert.Equal(StatusCodes.Status200OK, init.Status);
        Assert.Equal("video/mp4", init.ContentType);
        List<byte> whole = [.. init.Body];
        for (var index = 0; index < segments.Count; index++)
        {
            var segment = await ServeSegmentAsync(id, index);
            Assert.Equal(StatusCodes.Status200OK, segment.Status);
            Assert.Equal("video/iso.segment", segment.ContentType);
            whole.AddRange(segment.Body);
        }

        var joined = Path.Combine(_dir.Path, "joined.mp4");
        await File.WriteAllBytesAsync(joined, [.. whole]);
        Assert.Equal(["video h264 High yuv420p 160x120", audio], MediaRun.ProbeStreams(joined));
        MediaRun.Ffmpeg("-xerror", "-i", joined, "-f", "null", "-");
    }

    [Fact]
    public async Task ASegmentAskedForInPart_AnswersThatPart()
    {
        var id = (await StartAsync(directPlaybackFailed: false)).GetProperty("playbackSessionId").GetString()!;
        var whole = await ServeSegmentAsync(id, 1);

        var part = await ServeSegmentAsync(id, 1, "bytes=100-199");

        Assert.Equal(StatusCodes.Status206PartialContent, part.Status);
        Assert.Equal(whole.Body[100..200], part.Body);
    }

    [Fact]
    public async Task AStreamRequest_ForAnUnknownToken_ADirectSession_OrASegmentOutsideThePlaylist_IsNotFound()
    {
        var id = (await StartAsync(directPlaybackFailed: false)).GetProperty("playbackSessionId").GetString()!;
        var direct = (await StartAsync(directPlaybackFailed: false, hints: new PlaybackHints { Containers = [PlaybackMediaKeys.Matroska], VideoCodecs = ["h264"], AudioCodecs = ["aac"] }))
            .GetProperty("playbackSessionId").GetString()!;

        Assert.Equal(
            StatusCodes.Status404NotFound,
            (await ServeAsync(context => ServerHostComposition.ServeStreamPlaylist(context, "never-started", _tokens, _streams, CancellationToken.None))).Status);
        Assert.Equal(
            StatusCodes.Status404NotFound,
            (await ServeAsync(context => ServerHostComposition.ServeStreamPlaylist(context, direct, _tokens, _streams, CancellationToken.None))).Status);
        Assert.Equal(StatusCodes.Status404NotFound, (await ServeSegmentAsync(id, 5)).Status);
        Assert.Equal(StatusCodes.Status404NotFound, (await ServeSegmentAsync(id, -1)).Status);
    }

    [Fact]
    public async Task AStreamTheServerCantMake_FailsWithItsReason()
    {
        _streams.SetEncoderReader(_ => Task.FromResult<IReadOnlySet<string>?>(new HashSet<string> { "aac" }));
        var id = (await StartAsync(directPlaybackFailed: true)).GetProperty("playbackSessionId").GetString()!;

        var playlist = await ServeAsync(context => ServerHostComposition.ServeStreamPlaylist(context, id, _tokens, _streams, CancellationToken.None));

        Assert.Equal(StatusCodes.Status503ServiceUnavailable, playlist.Status);
        var body = JsonDocument.Parse(playlist.Body).RootElement;
        OpenApiSpec.AssertMatchesSchema(body, "ErrorResponse");
        Assert.Equal(ServerHostComposition.PlaybackStreamFailedCode, body.GetProperty("code").GetString());
        Assert.Equal(PlaybackStreamService.NoH264Encoder, body.GetProperty("error").GetString());
    }

    [Fact]
    public async Task AStreamResponse_HoldsItsSessionWhileItsOpen_AndUsesItWhenItEnds()
    {
        var id = (await StartAsync(directPlaybackFailed: false)).GetProperty("playbackSessionId").GetString()!;
        var open = await MediaRequest.ServeOpenAsync(context => ServerHostComposition.ServeStreamInit(context, id, _tokens, _streams, CancellationToken.None));

        _clock.Advance(TimeSpan.FromHours(2));
        _tokens.RemoveExpired();
        await open.EndAsync();
        _clock.Advance(TimeSpan.FromMinutes(59));
        _tokens.RemoveExpired();

        Assert.NotNull(_sessions.Find(id));
        _clock.Advance(TimeSpan.FromHours(1.01));
        _tokens.RemoveExpired();
        Assert.Null(_sessions.Find(id));
    }

    private async Task<JsonElement> StartAsync(bool directPlaybackFailed, PlaybackHints? hints = null)
    {
        var started = await ServerHostComposition.StartPlaybackSession(
            new PlaybackSessionCreateRequest { ItemId = "video", Hints = hints ?? Mp4H264Aac, DirectPlaybackFailed = directPlaybackFailed },
            _playback,
            _sessions,
            CancellationToken.None);
        var json = OpenApiSpec.SerializeAsServer(Assert.IsAssignableFrom<IValueHttpResult>(started).Value);
        OpenApiSpec.AssertMatchesSchema(json, "PlaybackSessionResponse");
        return json;
    }

    private Task<MediaRequest.Served> ServeSegmentAsync(string id, int index, string? range = null) =>
        ServeAsync(context => ServerHostComposition.ServeStreamSegment(context, id, index, _tokens, _streams, CancellationToken.None), range);

    private static async Task<MediaRequest.Served> ServeAsync(Func<HttpContext, Task<IResult>> route, string? range = null)
    {
        var served = await MediaRequest.ServeOpenAsync(route, range);
        await served.EndAsync();
        return served;
    }
}
