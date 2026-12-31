using System.Text.Json;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using ReelRoulette.Core.Library;
using ReelRoulette.Core.Playback;
using ReelRoulette.Server.Contracts;
using ReelRoulette.Server.Hosting;
using ReelRoulette.Server.Services;
using Xunit;

namespace ReelRoulette.Core.Tests;

/// <summary>
/// The playback session routes: a start answers the session and the item it plays, with where the video was left, and
/// records no play.
/// </summary>
public sealed class PlaybackSessionRouteTests : IDisposable
{
    private const double Movie = 7200;

    private static readonly PlaybackHints Mp4H264Aac = new()
    {
        Containers = [PlaybackMediaKeys.Mp4],
        VideoCodecs = ["h264"],
        AudioCodecs = ["aac"],
        PlaysLacedAudio = true
    };

    private readonly TempDirectory _dir = new();
    private readonly TestClock _clock = new(new DateTimeOffset(2026, 12, 9, 12, 0, 0, TimeSpan.Zero));
    private readonly string _videoPath;
    private readonly string _lacedPath;
    private readonly LibraryCatalogHost _catalog;
    private readonly ServerMediaTokenStore _tokens;
    private readonly LibraryPlaybackService _playback;
    private readonly CoreSettingsService _settings;
    private readonly PlaybackStreamService _streams;
    private readonly PlaybackSessionService _sessions;
    private readonly PlaybackDecisionService _decisions;
    private readonly ResumePositionService _resume;

    public PlaybackSessionRouteTests()
    {
        _videoPath = Path.Combine(_dir.Path, "Holiday.mp4");
        File.WriteAllBytes(_videoPath, [1, 2, 3]);
        var file = new FileInfo(_videoPath);
        _lacedPath = Path.Combine(_dir.Path, "Episode.mkv");
        File.WriteAllBytes(_lacedPath, [1, 2, 3]);
        var lacedFile = new FileInfo(_lacedPath);
        var probe = new VideoProbe
        {
            Format = "mov,mp4,m4a,3gp,3g2,mj2",
            DurationSeconds = 3,
            Streams =
            [
                new VideoProbeStream { Kind = VideoProbeStreamKind.Video, Codec = "h264", PixelFormat = "yuv420p" },
                new VideoProbeStream { Kind = VideoProbeStreamKind.Audio, Codec = "aac", Channels = 2 }
            ]
        };
        CatalogSeed.Write(
            _dir.Path,
            sources: [new SeedSource("s1", _dir.Path)],
            items:
            [
                // A title, so the answer's item carries every field its schema names.
                new SeedItem("video", _videoPath)
                {
                    SourceId = "s1",
                    FileName = "Holiday.mp4",
                    Metadata = new ItemMetadata { Title = "Holiday" },
                    IsFavorite = true,
                    RatingHalfStars = 7,
                    Duration = TimeSpan.FromSeconds(3),
                    Probe = probe,
                    ProbeStamp = new FileStamp(file.Length, file.LastWriteTimeUtc)
                },
                // Its sound is laced, as mkvmerge writes it.
                new SeedItem("laced", _lacedPath)
                {
                    SourceId = "s1",
                    FileName = "Episode.mkv",
                    Duration = TimeSpan.FromSeconds(3),
                    Probe = probe with { Format = "matroska,webm", FirstAudioLaced = true },
                    ProbeStamp = new FileStamp(lacedFile.Length, lacedFile.LastWriteTimeUtc)
                },
                new SeedItem("gone", Path.Combine(_dir.Path, "Gone.mp4"))
            ]);
        _catalog = CatalogOpen.Host(_dir.Path);
        _tokens = new ServerMediaTokenStore(_clock, TestLog.Logger<ServerMediaTokenStore>(_dir.Path));
        _playback = new LibraryPlaybackService(NullLogger<LibraryPlaybackService>.Instance, _catalog);
        var probes = new VideoProbeService(NullLogger<VideoProbeService>.Instance);
        probes.SetProbe((_, _) => throw new InvalidOperationException("A video with a current probe result isn't probed."));
        _decisions = new PlaybackDecisionService(_catalog, probes, TestLog.Logger<PlaybackDecisionService>(_dir.Path));
        _settings = new CoreSettingsService(new ServerRuntimeOptions(), TestLog.Logger<CoreSettingsService>(_dir.Path), _dir.Path);
        _streams = new PlaybackStreamService(
            _tokens,
            _settings,
            TestLog.Logger<PlaybackStreamService>(_dir.Path),
            _clock,
            Path.Combine(_dir.Path, "streams"));
        _streams.SetEncoderReader(_ => Task.FromResult<IReadOnlySet<string>?>(new HashSet<string> { "libx264", "aac" }));
        _sessions = new PlaybackSessionService(_tokens, _decisions, _streams);
        _resume = ResumeTestSupport.Service(_catalog, _dir.Path);
    }

    public void Dispose()
    {
        _streams.StopAsync(CancellationToken.None).GetAwaiter().GetResult();
        _dir.Dispose();
    }

    [Fact]
    public async Task Start_ADirectSession_StreamsTheItemsFileThroughItsId_AndReadsBackTheSame()
    {
        var started = await Start(new PlaybackSessionCreateRequest { ItemId = "video", Hints = Mp4H264Aac });

        Assert.Equal(StatusCodes.Status200OK, Status(started));
        var json = Session(started);
        OpenApiSpec.AssertMatchesSchema(json, "PlaybackSessionResponse");
        Assert.Equal("video", json.GetProperty("itemId").GetString());
        Assert.Equal("direct", json.GetProperty("mode").GetString());
        Assert.Equal("progressive", json.GetProperty("delivery").GetString());
        Assert.Equal("directPlayable", json.GetProperty("reason").GetString());
        Assert.False(json.GetProperty("encodesVideo").GetBoolean());
        var playbackSessionId = json.GetProperty("playbackSessionId").GetString()!;
        Assert.Equal($"/api/media/{playbackSessionId}", json.GetProperty("streamUrl").GetString());
        var range = await MediaRequest.ServeAsync(_tokens, playbackSessionId, "bytes=1-2");
        Assert.Equal(StatusCodes.Status206PartialContent, range.Status);
        Assert.Equal([2, 3], range.Body);
        Assert.Equal(PlaybackStreamAnswerKind.NotFound, (await _streams.ReadPlaylistAsync(playbackSessionId, CancellationToken.None)).Kind);

        var read = ServerHostComposition.GetPlaybackSession(playbackSessionId, _sessions);

        Assert.Equal(StatusCodes.Status200OK, Status(read));
        var readJson = OpenApiSpec.SerializeAsServer(Value(read));
        OpenApiSpec.AssertMatchesSchema(readJson, "PlaybackSessionResponse");
        Assert.Equal(json.GetRawText(), readJson.GetRawText());
    }

    [Fact]
    public async Task Start_OfLacedSound_RemuxesForABrowserThatDoesntPlayItWhole_AndPlaysDirectlyForOneThatDoes()
    {
        _decisions.SetKeyframeIndexReader((_, _) => Task.FromResult<IReadOnlyList<TimeSpan>?>([TimeSpan.Zero, TimeSpan.FromSeconds(2)]));
        var matroska = new PlaybackHints { Containers = [PlaybackMediaKeys.Matroska], VideoCodecs = ["h264"], AudioCodecs = ["aac"] };

        var streamed = Session(await Start(new PlaybackSessionCreateRequest { ItemId = "laced", Hints = matroska }));
        matroska.PlaysLacedAudio = true;
        var direct = Session(await Start(new PlaybackSessionCreateRequest { ItemId = "laced", Hints = matroska }));

        Assert.Equal("remux", streamed.GetProperty("mode").GetString());
        Assert.Equal("lacedAudioNotPlayable", streamed.GetProperty("reason").GetString());
        Assert.Equal("direct", direct.GetProperty("mode").GetString());
        Assert.Equal("directPlayable", direct.GetProperty("reason").GetString());
    }

    [Fact]
    public async Task Start_SayingPlaybackFailed_Transcodes_ToAPlaylistOfTheWholeVideo_UnderItsMediaUrl()
    {
        var started = await Start(new PlaybackSessionCreateRequest { ItemId = "video", Hints = Mp4H264Aac, PlaybackFailed = true });

        var json = Session(started);
        Assert.Equal("transcode", json.GetProperty("mode").GetString());
        Assert.Equal("hls-fmp4", json.GetProperty("delivery").GetString());
        Assert.Equal("playbackFailed", json.GetProperty("reason").GetString());
        Assert.True(json.GetProperty("encodesVideo").GetBoolean());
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
        await StartedId(new PlaybackSessionCreateRequest { ItemId = "video", Hints = Mp4H264Aac, PlaybackFailed = true });
        Assert.Equal(2, _tokens.Count);

        _clock.Advance(ServerMediaTokenStore.IdleLifetime);
        var id = await StartedId(new PlaybackSessionCreateRequest { ItemId = "video", Hints = Mp4H264Aac });

        Assert.Equal(1, _tokens.Count);
        Assert.Equal(StatusCodes.Status200OK, Status(ServerHostComposition.GetPlaybackSession(id, _sessions)));
    }

    [Fact]
    public async Task TheStoreStaysAtItsCapacity_UnderSessions()
    {
        while (_tokens.Count < ServerMediaTokenStore.Capacity)
        {
            _clock.Advance(TimeSpan.FromSeconds(1));
            _tokens.StartDirectSession(_videoPath);
        }

        for (var i = 0; i < 3; i++)
        {
            _clock.Advance(TimeSpan.FromSeconds(1));
            await StartedId(new PlaybackSessionCreateRequest { ItemId = "video", Hints = Mp4H264Aac });
            Assert.Equal(ServerMediaTokenStore.Capacity, _tokens.Count);
        }
    }

    [Fact]
    public async Task ASessionFromAPage_EndsThePagesEarlierTranscodes_WithTheirRuns_AndLeavesItsDirectSessions()
    {
        UseStandIn();
        var transcode = await StartFromPageAsync("tab-1", playbackFailed: true);
        var waiting = _streams.OpenSegmentAsync(transcode, 0, CancellationToken.None);
        await TestWait.UntilAsync(() => _streams.CurrentRun(transcode) is not null, "The transcode's run never started.");
        var process = _streams.CurrentRun(transcode)!.Value.ProcessId;
        var direct = await StartFromPageAsync("tab-1", playbackFailed: false);

        await StartFromPageAsync("tab-1", playbackFailed: false);

        Assert.Equal(PlaybackStreamAnswerKind.NotFound, (await waiting.WaitAsync(TestWait.Limit)).Kind);
        await TestWait.UntilAsync(() => !Directory.Exists(_streams.SessionFolder(transcode)), "The replaced transcode's folder stayed.");
        StandInTool.AssertGone(process);
        Assert.Equal(StatusCodes.Status404NotFound, Status(ServerHostComposition.GetPlaybackSession(transcode, _sessions)));
        Assert.Equal(StatusCodes.Status200OK, Status(ServerHostComposition.GetPlaybackSession(direct, _sessions)));
        Assert.Equal(StatusCodes.Status200OK, (await MediaRequest.ServeAsync(_tokens, direct)).Status);
    }

    [Theory]
    [InlineData("tab-2")]
    [InlineData(null)]
    public async Task ASessionFromAPage_LeavesTranscodesFromOtherPages_AndFromNone(string? otherPage)
    {
        UseStandIn();
        var other = await StartFromPageAsync(otherPage, playbackFailed: true);
        _ = _streams.OpenSegmentAsync(other, 0, CancellationToken.None);
        await TestWait.UntilAsync(() => _streams.CurrentRun(other) is not null, "The other transcode's run never started.");
        var run = _streams.CurrentRun(other);

        await StartFromPageAsync("tab-1", playbackFailed: true);

        Assert.Equal(StatusCodes.Status200OK, Status(ServerHostComposition.GetPlaybackSession(other, _sessions)));
        Assert.Equal(run, _streams.CurrentRun(other));
    }

    [Fact]
    public async Task ASessionWithoutAPage_EndsNoOtherSession()
    {
        var earlier = await StartFromPageAsync(null, playbackFailed: true);

        await StartFromPageAsync(null, playbackFailed: true);

        Assert.Equal(StatusCodes.Status200OK, Status(ServerHostComposition.GetPlaybackSession(earlier, _sessions)));
    }

    [Fact]
    public async Task AStartWhoseDecisionIsSlow_EndsAsItStarts_OnceANewerStartFromItsPageHasFinished_LeavingThatOnesRun()
    {
        UseStandIn();
        var reading = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        _decisions.SetKeyframeIndexReader(async (_, cancellationToken) =>
        {
            await reading.Task.WaitAsync(cancellationToken);
            return [TimeSpan.Zero, TimeSpan.FromSeconds(2)];
        });
        Assert.True(_playback.TryReadPlayableItem("video", out var item, out _, out _, out _));
        // A browser that plays the video's codecs but not its container, so its remux reads the keyframe index first.
        var hints = new PlaybackHints { Containers = [PlaybackMediaKeys.Webm], VideoCodecs = ["h264"], AudioCodecs = ["aac"] };
        var slow = _sessions.StartAsync(
            item!,
            ApiContractMapper.MapPlaybackHints(hints),
            false,
            "browser",
            "tab-1",
            _sessions.TakeTicket(),
            CancellationToken.None);
        var newer = await StartFromPageAsync("tab-1", playbackFailed: true);
        _ = _streams.OpenSegmentAsync(newer, 0, CancellationToken.None);
        await TestWait.UntilAsync(() => _streams.CurrentRun(newer) is not null, "The newer transcode's run never started.");
        var run = _streams.CurrentRun(newer);

        reading.SetResult();
        var overtaken = await slow.WaitAsync(TestWait.Limit);

        Assert.Equal(PlaybackMode.Remux, overtaken.Decision.Mode);
        Assert.Equal(StatusCodes.Status404NotFound, Status(ServerHostComposition.GetPlaybackSession(overtaken.Id, _sessions)));
        using (var playlist = await _streams.ReadPlaylistAsync(overtaken.Id, CancellationToken.None))
        {
            Assert.Equal(PlaybackStreamAnswerKind.NotFound, playlist.Kind);
        }

        Assert.Equal(StatusCodes.Status200OK, Status(ServerHostComposition.GetPlaybackSession(newer, _sessions)));
        Assert.Equal(run, _streams.CurrentRun(newer));
        var entry = Assert.Single(
            TestLog.Entries(_dir.Path),
            entry => entry.Comp == ServerMediaTokenStore.LogComponent && entry.Op == ServerMediaTokenStore.OvertakenLogOperation);
        Assert.Equal("video", (string?)entry.Data!["itemId"]);
    }

    [Fact]
    public async Task Start_FromAPage_EndsThePagesEarlierTranscode()
    {
        var earlier = await StartedId(
            new PlaybackSessionCreateRequest { ItemId = "video", Hints = Mp4H264Aac, PlaybackFailed = true, ClientId = "browser", SessionId = "tab-1" });

        await StartedId(new PlaybackSessionCreateRequest { ItemId = "video", Hints = Mp4H264Aac, ClientId = "browser", SessionId = "tab-1" });

        Assert.Equal(StatusCodes.Status404NotFound, Status(ServerHostComposition.GetPlaybackSession(earlier, _sessions)));
    }

    [Fact]
    public async Task Diagnostics_ListTheLiveSessions_MostRecentlyUsedFirst_WithWhatEachStreamIsDoing_AndTheEncodeSlots()
    {
        UseStandIn();
        _settings.UpdatePlaybackSettings(new PlaybackSettingsUpdateRequest { MaxConcurrentVideoEncodes = 1 });
        var running = await StartFromPageAsync("tab-1", playbackFailed: true);
        _ = _streams.OpenSegmentAsync(running, 0, CancellationToken.None);
        await TestWait.UntilAsync(() => _streams.CurrentRun(running) is not null, "The first transcode's run never started.");
        _clock.Advance(TimeSpan.FromSeconds(1));
        var waiting = await StartFromPageAsync("tab-2", playbackFailed: true);
        _ = _streams.OpenSegmentAsync(waiting, 0, CancellationToken.None);
        await TestWait.UntilAsync(() => _streams.EncodeSlotsInUse().Waiting == 1, "The second transcode never waited for a slot.");
        _clock.Advance(TimeSpan.FromSeconds(1));
        await StartFromPageAsync("tab-3", playbackFailed: false);
        _clock.Advance(TimeSpan.FromSeconds(1));
        await StartFromPageAsync("tab-4", playbackFailed: true);

        var json = OpenApiSpec.SerializeAsServer(Value(ServerHostComposition.GetPlaybackDiagnostics(_sessions)));

        OpenApiSpec.AssertMatchesSchema(json, "PlaybackDiagnosticsResponse");
        Assert.Equal(1, json.GetProperty("maxConcurrentVideoEncodes").GetInt32());
        Assert.Equal(1, json.GetProperty("videoEncodesRunning").GetInt32());
        Assert.Equal(1, json.GetProperty("videoEncodesWaiting").GetInt32());
        var sessions = json.GetProperty("sessions").EnumerateArray().Select(session => (
            session.GetProperty("sessionId").GetString(),
            session.GetProperty("mode").GetString(),
            session.GetProperty("conversion").GetString(),
            session.GetProperty("encodesVideo").GetBoolean())).ToList();
        Assert.Equal(
            new (string?, string?, string?, bool)[]
            {
                ("tab-4", "transcode", "none", true),
                ("tab-3", "direct", "none", false),
                ("tab-2", "transcode", "waiting", true),
                ("tab-1", "transcode", "running", true)
            },
            sessions);
        var newest = json.GetProperty("sessions")[0];
        Assert.Equal("video", newest.GetProperty("itemId").GetString());
        Assert.Equal("Holiday.mp4", newest.GetProperty("fileName").GetString());
        Assert.Equal("Holiday", newest.GetProperty("title").GetString());
        Assert.Equal("browser", newest.GetProperty("clientId").GetString());
        Assert.Equal(_clock.GetUtcNow(), newest.GetProperty("lastUsedUtc").GetDateTimeOffset());
    }

    [Fact]
    public async Task ReadingTheDiagnostics_KeepsNoSessionAlive_AndListsNoneThatExpired()
    {
        var id = await StartedId(new PlaybackSessionCreateRequest { ItemId = "video", Hints = Mp4H264Aac });

        _clock.Advance(ServerMediaTokenStore.IdleLifetime - TimeSpan.FromMinutes(1));
        Assert.Single(Diagnostics().Sessions);
        _clock.Advance(TimeSpan.FromMinutes(1));

        Assert.Empty(Diagnostics().Sessions);
        Assert.Equal(StatusCodes.Status404NotFound, Status(ServerHostComposition.GetPlaybackSession(id, _sessions)));
    }

    [Fact]
    public void PlaybackSettings_ReadAndSaveTheEncodeLimit_Clamped_AndTheStreamsTakeItAtOnce()
    {
        Assert.Equal(2, PlaybackSettings(ServerHostComposition.GetPlaybackSettings(_settings)).MaxConcurrentVideoEncodes);

        var saved = PlaybackSettings(ServerHostComposition.UpdatePlaybackSettings(
            new PlaybackSettingsUpdateRequest { MaxConcurrentVideoEncodes = 40 },
            _settings,
            new ServerStateService()));

        Assert.Equal(16, saved.MaxConcurrentVideoEncodes);
        Assert.Equal(16, PlaybackSettings(ServerHostComposition.GetPlaybackSettings(_settings)).MaxConcurrentVideoEncodes);
        Assert.Equal(16, Diagnostics().MaxConcurrentVideoEncodes);
    }

    // Every device keeps its queue within the queue size, so a save that changes the settings tells every device, and
    // one that changes nothing tells none.
    [Fact]
    public void PlaybackSettings_ASaveThatChangesThem_PublishesTheSettings_AsTheContractHasThem()
    {
        var state = new ServerStateService();

        ServerHostComposition.UpdatePlaybackSettings(new PlaybackSettingsUpdateRequest { MaxQueueSize = 2500 }, _settings, state);
        ServerHostComposition.UpdatePlaybackSettings(new PlaybackSettingsUpdateRequest { MaxQueueSize = 2500 }, _settings, state);
        ServerHostComposition.UpdatePlaybackSettings(new PlaybackSettingsUpdateRequest { MaxConcurrentVideoEncodes = 3 }, _settings, state);

        var events = state.GetReplayAfter(0).Events;
        Assert.Equal(
            [(PlaybackSettingsChangedPayload.EventType, 2, 2500), (PlaybackSettingsChangedPayload.EventType, 3, 2500)],
            events.Select(envelope =>
            {
                var payload = Assert.IsType<PlaybackSettingsChangedPayload>(envelope.Payload);
                return (envelope.EventType, payload.Settings.MaxConcurrentVideoEncodes, payload.Settings.MaxQueueSize);
            }));
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(events[0].Payload), "PlaybackSettingsChangedPayload");
    }

    // A session's start is the one way to an item's stream, so a pick, which the WebUI follows with a start, issues
    // none. The composed server's services share one token store, which a pick's token would land in.
    [Fact]
    public async Task ARandomPick_IssuesNoMediaToken_WhereASessionStartIssuesOne()
    {
        var services = new ServiceCollection();
        services.AddLogging();
        services.AddSingleton(new ServerRuntimeOptions());
        services.AddSingleton(new ServerLogService(_dir.Path));
        services.AddReelRouletteServer();
        // The seeded catalog, in place of the data folder's.
        services.AddSingleton(_catalog);
        await using var provider = services.BuildServiceProvider();
        var tokens = provider.GetRequiredService<ServerMediaTokenStore>();

        Assert.True(provider.GetRequiredService<LibraryPlaybackService>().TrySelectRandom(new RandomRequest(), out var picked, out _, out _));

        Assert.NotNull(picked!.Item);
        Assert.Equal(0, tokens.Count);
        var sessions = provider.GetRequiredService<PlaybackSessionService>();
        await sessions.StartAsync(
            _catalog.Session.ReadPlaybackItem("video")!,
            ApiContractMapper.MapPlaybackHints(Mp4H264Aac),
            playbackFailed: false,
            clientId: null,
            clientSessionId: null,
            sessions.TakeTicket(),
            CancellationToken.None);
        Assert.Equal(1, tokens.Count);
    }

    // A play counts once enough of it has been watched, which the WebUI records through record-playback, so a start, for a
    // library play, a queue step, or a reload's reopen alike, records nothing. The route has no event stream to publish to.
    [Fact]
    public async Task Start_AnswersTheItem_WithoutCountingAPlay()
    {
        var started = await Start(new PlaybackSessionCreateRequest { ItemId = "video", Hints = Mp4H264Aac });

        Assert.Equal(StatusCodes.Status200OK, Status(started));
        var item = Item(started);
        Assert.Equal(
            ("video", _videoPath, "Holiday.mp4", "Holiday", "video", true, false, 3.5),
            (item.GetProperty("itemId").GetString(), item.GetProperty("id").GetString(), item.GetProperty("fileName").GetString(),
                item.GetProperty("title").GetString(), item.GetProperty("mediaType").GetString(), item.GetProperty("isFavorite").GetBoolean(),
                item.GetProperty("isBlacklisted").GetBoolean(), item.GetProperty("rating").GetDouble()));
        Assert.Equal(3, item.GetProperty("durationSeconds").GetDouble());
        var stored = LibraryCatalogStore.Read(_catalog.Session.DatabasePath).Items.Single(stored => stored.Id == "video");
        Assert.Equal(0, stored.PlayCount);
        Assert.Null(stored.LastPlayedUtc);
    }

    [Fact]
    public async Task Start_CarriesTheSavedPlace_AndNoneWithoutOne()
    {
        var withoutPlace = Item(await Start(new PlaybackSessionCreateRequest { ItemId = "video", Hints = Mp4H264Aac }));
        Assert.Equal(JsonValueKind.Null, withoutPlace.GetProperty("resumePosition").ValueKind);

        _resume.Save("video", TimeSpan.FromSeconds(1800), TimeSpan.FromSeconds(Movie));

        var withPlace = Item(await Start(new PlaybackSessionCreateRequest { ItemId = "video", Hints = Mp4H264Aac }));
        var place = withPlace.GetProperty("resumePosition");
        OpenApiSpec.AssertMatchesSchema(place, "ResumePosition");
        Assert.Equal((1800d, Movie), (place.GetProperty("positionSeconds").GetDouble(), place.GetProperty("durationSeconds").GetDouble()));
    }

    [Theory]
    [InlineData("", StatusCodes.Status400BadRequest, LibraryPlaybackService.PlaybackStartErrorInvalidId)]
    [InlineData("unknown", StatusCodes.Status404NotFound, LibraryPlaybackService.PlaybackStartErrorNotFound)]
    [InlineData("gone", StatusCodes.Status404NotFound, LibraryPlaybackService.PlaybackStartErrorMediaMissing)]
    public async Task Start_ForAnItemThatCantPlay_IsRefusedWithItsCode(string itemId, int status, string code)
    {
        var started = await Start(new PlaybackSessionCreateRequest { ItemId = itemId, Hints = Mp4H264Aac });

        Assert.Equal(status, Status(started));
        var json = OpenApiSpec.SerializeAsServer(Value(started));
        OpenApiSpec.AssertMatchesSchema(json, "ErrorResponse");
        Assert.Equal(code, json.GetProperty("code").GetString());
        Assert.Equal(0, _tokens.Count);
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

    /// <summary>Starts a session for the video from page <paramref name="page"/>, or from no page, and answers its id.</summary>
    private async Task<string> StartFromPageAsync(string? page, bool playbackFailed)
    {
        Assert.True(_playback.TryReadPlayableItem("video", out var item, out _, out _, out _));
        var session = await _sessions.StartAsync(
            item!,
            ApiContractMapper.MapPlaybackHints(Mp4H264Aac),
            playbackFailed,
            clientId: "browser",
            clientSessionId: page,
            _sessions.TakeTicket(),
            CancellationToken.None);
        return session.Id;
    }

    /// <summary>Runs a <see cref="StandInTool"/> in place of ffmpeg, which sleeps as a long transcode would.</summary>
    private void UseStandIn()
    {
        var standIn = new StandInTool(_dir.Path);
        _streams.SetFfmpeg(standIn.Tool, standIn.Arguments);
    }

    private PlaybackDiagnosticsResponse Diagnostics()
    {
        var diagnostics = Assert.IsType<PlaybackDiagnosticsResponse>(Value(ServerHostComposition.GetPlaybackDiagnostics(_sessions)));
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(diagnostics), "PlaybackDiagnosticsResponse");
        return diagnostics;
    }

    private static PlaybackSettingsSnapshot PlaybackSettings(IResult result)
    {
        var settings = Assert.IsType<PlaybackSettingsSnapshot>(Value(result));
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(settings), "PlaybackSettingsSnapshot");
        return settings;
    }

    private async Task<string> StartedId(PlaybackSessionCreateRequest request)
    {
        var started = await Start(request);
        Assert.Equal(StatusCodes.Status200OK, Status(started));
        return Session(started).GetProperty("playbackSessionId").GetString()!;
    }

    private Task<IResult> Start(PlaybackSessionCreateRequest request) =>
        ServerHostComposition.StartPlaybackSession(request, _playback, _sessions, _resume, CancellationToken.None);

    /// <summary>A start's answer, checked against its schema.</summary>
    private static JsonElement Started(IResult started)
    {
        var json = OpenApiSpec.SerializeAsServer(Value(started));
        OpenApiSpec.AssertMatchesSchema(json, "PlaybackStartResponse");
        return json;
    }

    private static JsonElement Session(IResult started) => Started(started).GetProperty("session");

    private static JsonElement Item(IResult started)
    {
        var item = Started(started).GetProperty("item");
        OpenApiSpec.AssertMatchesSchema(item, "PlaybackItemResponse");
        return item;
    }

    private static object? Value(IResult result) => Assert.IsAssignableFrom<IValueHttpResult>(result).Value;

    private static int? Status(IResult result) => Assert.IsAssignableFrom<IStatusCodeHttpResult>(result).StatusCode;
}
