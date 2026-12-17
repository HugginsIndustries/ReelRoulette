using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Logging.Abstractions;
using ReelRoulette.Core.Library;
using ReelRoulette.Server.Contracts;
using ReelRoulette.Server.Hosting;
using ReelRoulette.Server.Services;
using Xunit;

namespace ReelRoulette.Core.Tests;

/// <summary>
/// The profile routes, the <c>profileId</c> each request that lists, counts, or picks items takes, and the source id the
/// item events carry for a profile to leave out what it hides, each checked against shared/api/openapi.yaml.
/// </summary>
public sealed class ProfileRouteTests : IDisposable
{
    private readonly string _dataDir = Path.Combine(Path.GetTempPath(), "reelroulette-profile-route-tests", Guid.NewGuid().ToString("N"));
    private readonly ServerStateService _state = new();
    private readonly LibraryCatalogHost _host;
    private readonly LibraryProfileService _profiles;
    private readonly LibraryOperationsService _operations;
    private readonly LibraryPlaybackService _playback;
    private readonly RefreshPipelineService _refresh;

    /// <summary>Sources A and B, each with a beach video, and a photo in A.</summary>
    public ProfileRouteTests()
    {
        CatalogSeed.Write(
            _dataDir,
            sources: [new SeedSource("src-a", "/media/a"), new SeedSource("src-b", "/media/b")],
            tags: [new SeedTag("beach")],
            items:
            [
                new SeedItem("a-video", "/media/a/beach-a.mp4") { SourceId = "src-a", RelativePath = "beach-a.mp4", HasAudio = true, IntegratedLoudness = -30 },
                new SeedItem("a-photo", "/media/a/a.jpg") { SourceId = "src-a", RelativePath = "a.jpg", MediaType = 1 },
                new SeedItem("b-video", "/media/b/beach-b.mp4") { SourceId = "src-b", RelativePath = "beach-b.mp4", HasAudio = true, IntegratedLoudness = -10 }
            ]);
        var host = CatalogOpen.Host(_dataDir);
        _host = host;
        _profiles = new LibraryProfileService(host, _state);
        _operations = new LibraryOperationsService(host, new ServerLogService(_dataDir));
        _playback = new LibraryPlaybackService(NullLogger<LibraryPlaybackService>.Instance, host, random: new Random(1));
        var refreshState = new ServerStateService();
        var settings = new CoreSettingsService(new ServerRuntimeOptions(), new ServerLogService(_dataDir), _dataDir);
        var log = new ServerLogService(_dataDir);
        _refresh = new RefreshPipelineService(
            refreshState,
            NullLogger<RefreshPipelineService>.Instance,
            settings,
            host,
            log,
            TmdbTestSupport.Service(host, settings, refreshState, log),
            new VideoProbeService(NullLogger<VideoProbeService>.Instance),
            _dataDir);
    }

    [Fact]
    public void ProfileRoutes_WriteAndPublish_AsTheirSchemasSay()
    {
        var revision = _state.GetCurrentRevision();
        var created = ServerHostComposition.AddProfile(
            new AddProfileRequest { Name = "Kids", Color = "#3E7BFA", FollowsAllSources = false, SourceIds = ["src-a"], ClientId = " client-a " },
            _profiles);

        var profile = Assert.IsType<ProfileResponse>(Value(created));
        Assert.Equal(("Kids", "#3e7bfa", false, false, "src-a"), (profile.Name, profile.Color, profile.IsDefault, profile.FollowsAllSources, string.Join(",", profile.SourceIds)));
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(profile), "ProfileResponse");
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(_profiles.GetProfiles()[0]), "ProfileResponse");

        var updated = ServerHostComposition.UpdateProfile(
            profile.Id,
            new UpdateProfileRequest { Name = "Teens", DefaultFilter = Filter("""{"favoritesMode":"only"}"""), ClientId = "client-b" },
            _profiles);
        var renamed = Assert.IsType<ProfileResponse>(Value(updated));
        Assert.Equal(("Teens", "#3e7bfa", "src-a"), (renamed.Name, renamed.Color, string.Join(",", renamed.SourceIds)));
        Assert.Equal("""{"favoritesMode":"only"}""", JsonSerializer.Serialize(renamed.DefaultFilter));

        var deleted = ServerHostComposition.DeleteProfile(profile.Id, null, _profiles);
        Assert.Equal(StatusCodes.Status200OK, Status(deleted));
        Assert.IsNotAssignableFrom<IValueHttpResult>(deleted);

        var published = _state.GetReplayAfter(revision).Events.Where(envelope => envelope.EventType == "profilesChanged").ToList();
        Assert.Equal(
            [("client-a", 2), ("client-b", 2), (null, 1)],
            published.Select(envelope => (((ProfilesChangedPayload)envelope.Payload).ClientId, ((ProfilesChangedPayload)envelope.Payload).Profiles.Count)));
        var json = OpenApiSpec.SerializeAsServer(published[0].Payload);
        OpenApiSpec.AssertMatchesSchema(json, "ProfilesChangedPayload");
        OpenApiSpec.AssertMatchesSchema(json.GetProperty("profiles")[1], "ProfileResponse");
        OpenApiSpec.AssertMatchesSchema(
            OpenApiSpec.SerializeAsServer(new AddProfileRequest { Name = "Kids", Color = "#3e7bfa", SourceIds = [], ClientId = "client-a" }),
            "AddProfileRequest");
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(new UpdateProfileRequest()), "UpdateProfileRequest");
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(new DeleteProfileRequest()), "DeleteProfileRequest");
    }

    [Fact]
    public void ProfileRoutes_AnswerARefusalWithItsStatusAndTheServersReason()
    {
        var kids = Assert.IsType<ProfileResponse>(Value(ServerHostComposition.AddProfile(new AddProfileRequest { Name = "Kids", Color = "#3e7bfa" }, _profiles))).Id;

        Assert.Equal(
            (StatusCodes.Status400BadRequest, "A profile needs a name."),
            Refusal(ServerHostComposition.AddProfile(new AddProfileRequest { Name = " ", Color = "#3e7bfa" }, _profiles)));
        Assert.Equal(
            (StatusCodes.Status400BadRequest, "A profile's color must be a hex color, such as #ef7f22."),
            Refusal(ServerHostComposition.AddProfile(new AddProfileRequest { Name = "Travel", Color = "blue" }, _profiles)));
        Assert.Equal(
            (StatusCodes.Status409Conflict, "Another profile is named \"Kids\"."),
            Refusal(ServerHostComposition.AddProfile(new AddProfileRequest { Name = "KIDS", Color = "#3e7bfa" }, _profiles)));
        Assert.Equal(
            (StatusCodes.Status400BadRequest, "The default filter isn't a filter the server can read."),
            Refusal(ServerHostComposition.UpdateProfile(kids, new UpdateProfileRequest { DefaultFilter = Filter("[]") }, _profiles)));
        Assert.Equal(
            (StatusCodes.Status400BadRequest, "The default profile always shows every source."),
            Refusal(ServerHostComposition.UpdateProfile(LibraryCatalogStore.DefaultProfileId, new UpdateProfileRequest { FollowsAllSources = false }, _profiles)));
        Assert.Equal(
            (StatusCodes.Status400BadRequest, "The default profile can't be deleted."),
            Refusal(ServerHostComposition.DeleteProfile(LibraryCatalogStore.DefaultProfileId, null, _profiles)));
        Assert.Equal(
            (StatusCodes.Status404NotFound, "That profile no longer exists."),
            Refusal(ServerHostComposition.UpdateProfile("gone", new UpdateProfileRequest { Name = "Gone" }, _profiles)));
        Assert.Equal(
            (StatusCodes.Status404NotFound, "That profile no longer exists."),
            Refusal(ServerHostComposition.DeleteProfile("gone", null, _profiles)));
    }

    [Fact]
    public void ProfileStateRoutes_ReadAndWriteWhatAProfileKeeps_AsTheirSchemasSay()
    {
        var kids = Assert.IsType<ProfileResponse>(Value(ServerHostComposition.AddProfile(new AddProfileRequest { Name = "Kids", Color = "#3e7bfa" }, _profiles))).Id;
        Assert.Equal(
            """{"settings":{"presetId":null,"values":{},"unchanged":true},"randomization":{"presetId":null,"values":{},"unchanged":true},"filter":null}""",
            StateJson(kids));
        var presets = new LibraryPresetService(_state, _host);
        var night = presets.CreatePreset(LibraryPresetKind.Randomization, "Night", Filter("""{"shuffle":false}"""), null).PresetId!;
        var revision = _state.GetCurrentRevision();

        var values = Request<SaveProfileValuesRequest>("""{"kind":"settings","values":{"theme":"dark","popups":{"seconds":5}}}""");
        var replace = Request<SaveProfileValuesRequest>($$$"""{"kind":"randomization","values":{"shuffle":false},"replacesAll":true,"presetId":"{{{night}}}"}""");
        var filter = Request<SaveProfileFilterRequest>("""{"filter":{"filterState":{"onlyUnrated":true},"presetId":"preset-1","unchanged":true}}""");
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(values), "SaveProfileValuesRequest");
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(replace), "SaveProfileValuesRequest");
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(filter), "SaveProfileFilterRequest");
        AssertDone(ServerHostComposition.SaveProfileValues(kids, values, _profiles));
        AssertDone(ServerHostComposition.SaveProfileValues(kids, Request<SaveProfileValuesRequest>("""{"kind":"settings","values":{"popups":{"top":true}}}"""), _profiles));
        AssertDone(ServerHostComposition.SaveProfileFilter(kids, filter, _profiles));
        AssertDone(ServerHostComposition.SaveProfileValues(kids, replace, _profiles));

        Assert.Equal(
            $$$$"""{"settings":{"presetId":null,"values":{"theme":"dark","popups":{"seconds":5,"top":true}},"unchanged":false},"randomization":{"presetId":"{{{{night}}}}","values":{"shuffle":false},"unchanged":true},"filter":{"filterState":{"onlyUnrated":true},"presetId":"preset-1","unchanged":true}}""",
            StateJson(kids));
        var state = OpenApiSpec.SerializeAsServer(Assert.IsType<ProfileStateResponse>(Value(ServerHostComposition.GetProfileState(kids, _profiles))));
        OpenApiSpec.AssertMatchesSchema(state, "ProfileStateResponse");
        OpenApiSpec.AssertMatchesSchema(state.GetProperty("settings"), "ProfileValuesResponse");
        OpenApiSpec.AssertMatchesSchema(state.GetProperty("filter"), "ProfileFilter");

        // Default, and the profile's default filter.
        AssertDone(ServerHostComposition.SaveProfileValues(
            kids,
            Request<SaveProfileValuesRequest>("""{"kind":"settings","values":{},"replacesAll":true,"presetId":null}"""),
            _profiles));
        AssertDone(ServerHostComposition.SaveProfileFilter(kids, Request<SaveProfileFilterRequest>("""{"filter":null}"""), _profiles));
        Assert.Equal(
            $$$"""{"settings":{"presetId":null,"values":{},"unchanged":true},"randomization":{"presetId":"{{{night}}}","values":{"shuffle":false},"unchanged":true},"filter":null}""",
            StateJson(kids));
        Assert.Equal(revision, _state.GetCurrentRevision());

        string StateJson(string profileId) =>
            OpenApiSpec.SerializeAsServer(Assert.IsType<ProfileStateResponse>(Value(ServerHostComposition.GetProfileState(profileId, _profiles)))).GetRawText();
    }

    // On Default, Main changes the theme, adds it all as Night, and applies, so it has exactly what Night holds. Kids
    // then updates Night, as its page sends it.
    [Fact]
    public void AProfileThatAddsAPreset_TakesItsLaterUpdatesFromAnotherProfile()
    {
        const string main = LibraryCatalogStore.DefaultProfileId;
        const string added = """{"appearance.theme":"dark","player.seekStep":5}""";
        const string updated = """{"appearance.theme":"light","player.seekStep":10}""";
        var kids = Assert.IsType<ProfileResponse>(Value(ServerHostComposition.AddProfile(new AddProfileRequest { Name = "Kids", Color = "#3e7bfa" }, _profiles))).Id;
        var presets = new LibraryPresetService(_state, _host);

        var night = Assert.IsType<PresetResponse>(Value(ServerHostComposition.AddPreset(
            Request<AddPresetRequest>($$"""{"kind":"settings","name":"Night","values":{{added}},"clientId":"page-1"}"""), presets))).Id;
        foreach (var profile in new[] { main, kids })
        {
            AssertDone(ServerHostComposition.SaveProfileValues(
                profile,
                Request<SaveProfileValuesRequest>($$"""{"kind":"settings","values":{{added}},"replacesAll":true,"presetId":"{{night}}"}"""),
                _profiles));
        }

        Assert.IsType<PresetResponse>(Value(ServerHostComposition.UpdatePreset(
            night, Request<UpdatePresetRequest>($$"""{"values":{{updated}},"clientId":"page-2"}"""), presets, _profiles)));
        Assert.Equal(new LibraryProfileValues(updated, night, true), _profiles.ReadState(main)!.Settings);
    }

    [Fact]
    public void ProfileStateRoutes_AnswerARefusalWithItsStatusAndTheServersReason()
    {
        const string main = LibraryCatalogStore.DefaultProfileId;
        IResult Save(string profileId, string json) => ServerHostComposition.SaveProfileValues(profileId, Request<SaveProfileValuesRequest>(json), _profiles);
        IResult SaveFilter(string profileId, string json) => ServerHostComposition.SaveProfileFilter(profileId, Request<SaveProfileFilterRequest>(json), _profiles);

        IResult[] gone =
        [
            ServerHostComposition.GetProfileState("gone", _profiles),
            Save("gone", """{"kind":"settings","values":{}}"""),
            Save("gone", """{"kind":"settings","values":{},"replacesAll":true,"presetId":null}"""),
            SaveFilter("gone", """{"filter":null}""")
        ];
        Assert.All(gone, result => Assert.Equal((404, "That profile no longer exists."), Refusal(result)));

        // A filter isn't kept as values.
        foreach (var kind in new[] { "\"filter\"", "\"Settings\"", "null" })
        {
            Assert.Equal((400, "kind must be settings or randomization"), Refusal(Save(main, $$$"""{"kind":{{{kind}}},"values":{}}""")));
            Assert.Equal((400, "kind must be settings or randomization"), Refusal(Save(main, $$$"""{"kind":{{{kind}}},"values":{},"replacesAll":true}""")));
        }

        Assert.Equal((400, "The changes aren't ones the server can read."), Refusal(Save(main, """{"kind":"settings","values":[]}""")));
        Assert.Equal((400, "The changes aren't ones the server can read."), Refusal(Save(main, """{"kind":"settings","replacesAll":true}""")));

        // Only a null filter is the default filter, so one that has no object for its state changes nothing.
        AssertDone(SaveFilter(main, """{"filter":{"filterState":{"onlyUnrated":true},"presetId":null,"unchanged":false}}"""));
        foreach (var filter in new[] { """{"filterState":[]}""", """{"filterState":null,"presetId":"preset-1"}""", """{"presetId":"preset-1"}""", "{}" })
        {
            Assert.Equal((400, "The filter isn't one the server can read."), Refusal(SaveFilter(main, $$"""{"filter":{{filter}}}""")));
        }

        Assert.Equal("""{"onlyUnrated":true}""", _profiles.ReadState(main)!.Filter!.FilterJson);

        using (CatalogSeed.HoldWriteLock(_host.Session.DatabasePath))
        {
            Assert.Equal((500, "The server couldn't write to the library."), Refusal(Save(main, """{"kind":"settings","values":{"theme":"dark"}}""")));
        }
    }

    [Fact]
    public void EachRequestThatNamesAProfile_KeepsOnlyItsSources()
    {
        var onlyA = OnlyA();

        Assert.Equal(("a-photo,a-video", 2, 2), Query(onlyA));
        Assert.Equal("a-photo,a-video", QueryIds(onlyA));
        var stats = Assert.IsType<LibraryStatsResponse>(Value(ServerHostComposition.GetLibraryStats(onlyA, _operations, _profiles)));
        Assert.Equal((1, 1, 2), (stats.Global.TotalVideos, stats.Global.TotalPhotos, stats.Global.TotalMedia));
        Assert.Equal("a-video", ScannedBeach(onlyA));

        var request = new RandomRequest { ProfileId = onlyA };
        var pick = Assert.IsType<RandomPickResponse>(Value(ServerHostComposition.SelectRandom(request, _state, _playback, _profiles)));
        Assert.Contains(pick.Item!.ItemId, new[] { "a-video", "a-photo" });
        Assert.Equal(2, pick.Cycle.Eligible);
        var cycle = Assert.IsType<RandomPickCycleResponse>(Value(ServerHostComposition.GetRandomCycle(request, _playback, _profiles)));
        Assert.Equal(2, cycle.Eligible);
    }

    // The profile's own default filter would find nothing, and no filter at all would find the blacklisted photo too.
    [Theory]
    [InlineData("{}")]
    [InlineData("""{"filterState":null}""")]
    public void ARandomPickAndItsCycle_WithoutAFilter_UseTheBuiltInDefaultFilter_InTheProfilesSources(string body)
    {
        var request = Request<RandomRequest>(body);
        request.ProfileId = OnlyA();
        Assert.Equal(
            ProfileWriteStatus.Done,
            _profiles.UpdateProfile(request.ProfileId, new ProfileUpdate { DefaultFilter = Filter("""{"favoritesMode":"only"}""") }, null).Status);
        Assert.Equal(200, Status(ServerHostComposition.SetBlacklist(new BlacklistRequest { ItemId = "a-photo", IsBlacklisted = true }, _state, _operations)));

        var pick = Assert.IsType<RandomPickResponse>(Value(ServerHostComposition.SelectRandom(request, _state, _playback, _profiles)));
        Assert.Equal(("a-video", 1), (pick.Item!.ItemId, pick.Cycle.Eligible));
        var cycle = Assert.IsType<RandomPickCycleResponse>(Value(ServerHostComposition.GetRandomCycle(request, _playback, _profiles)));
        Assert.Equal((1, 1), (cycle.Picked, cycle.Eligible));
    }

    [Theory]
    [InlineData(null)]
    [InlineData("gone")]
    [InlineData(LibraryCatalogStore.DefaultProfileId)]
    public void EachRequestWithoutAProfile_OrWithOneTheLibraryDoesntHave_SeesEverySource(string? profileId)
    {
        Assert.Equal(("a-photo,a-video,b-video", 3, 3), Query(profileId));
        Assert.Equal("a-photo,a-video,b-video", QueryIds(profileId));
        var stats = Assert.IsType<LibraryStatsResponse>(Value(ServerHostComposition.GetLibraryStats(profileId, _operations, _profiles)));
        Assert.Equal(3, stats.Global.TotalMedia);
        Assert.Equal("a-video,b-video", ScannedBeach(profileId));
        var request = new RandomRequest { ProfileId = profileId };
        var cycle = Assert.IsType<RandomPickCycleResponse>(Value(ServerHostComposition.GetRandomCycle(request, _playback, _profiles)));
        Assert.Equal(3, cycle.Eligible);
    }

    // Each page on the profile reads its cycle again, since the numbers depend on its own filter and options.
    [Fact]
    public void RandomPicksAndResets_PublishWhichProfilesCycleChanged_AndACycleReadOrAnEmptyPickPublishesNothing()
    {
        var onlyA = OnlyA();
        var revision = _state.GetCurrentRevision();
        string? Select(string? profileId, bool includeVideos = true) => Assert.IsType<RandomPickResponse>(Value(ServerHostComposition.SelectRandom(
            new RandomRequest { ProfileId = profileId, IncludeVideos = includeVideos, IncludePhotos = false },
            _state,
            _playback,
            _profiles))).Item?.ItemId;

        string[] picked = [Select(onlyA)!, Select(null)!, Select("gone")!];
        Assert.Null(Select(onlyA, includeVideos: false));
        _ = ServerHostComposition.GetRandomCycle(new RandomCycleRequest { ProfileId = onlyA }, _playback, _profiles);
        // The default profile's cycle has the pick without a profile and the one with a profile that is gone.
        Assert.Equal([1, 2], new[] { onlyA, null }.Select(CyclePicked));
        Reset(new RandomResetRequest { ProfileId = onlyA });
        Assert.Equal([0, 2], new[] { onlyA, null }.Select(CyclePicked));
        Reset(null);
        Reset(new RandomResetRequest { ProfileId = "gone" });

        var events = _state.GetReplayAfter(revision).Events;
        Assert.All(events, envelope => Assert.Equal("randomCycleChanged", envelope.EventType));
        var payloads = events.Select(envelope => (RandomCycleChangedPayload)envelope.Payload).ToList();
        const string main = LibraryCatalogStore.DefaultProfileId;
        Assert.Equal([onlyA, main, main, onlyA, main, main], payloads.Select(payload => payload.ProfileId));
        Assert.Equal([[picked[0]], [picked[1]], [picked[2]], [], [], []], payloads.Select(payload => payload.ItemIds));
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(payloads[0]), "RandomCycleChangedPayload");

        void Reset(RandomResetRequest? request) =>
            Assert.Equal(StatusCodes.Status204NoContent, Status(ServerHostComposition.ResetRandom(request, _state, _playback, _profiles)));

        int CyclePicked(string? profileId) => Assert.IsType<RandomPickCycleResponse>(Value(ServerHostComposition.GetRandomCycle(
            new RandomRequest { ProfileId = profileId, IncludePhotos = false },
            _playback,
            _profiles))).Picked;
    }

    // A record counts the picks made ahead that joined the queue; the picks themselves count nothing.
    [Fact]
    public void PicksAheadPublishNothing_AndARecordPublishesTheIdsItCounted_Once()
    {
        var onlyA = OnlyA();
        var revision = _state.GetCurrentRevision();

        var ahead = Assert.IsType<RandomAheadResponse>(Value(ServerHostComposition.SelectRandomAhead(
            new RandomAheadRequest { ProfileId = onlyA, Count = 2 },
            _playback,
            _profiles)));
        Assert.Equal(["a-photo", "a-video"], ahead.Items.Select(item => item.ItemId).Order(StringComparer.Ordinal));
        Assert.Equal((0, 2), (ahead.Cycle.Picked, ahead.Cycle.Eligible));
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(ahead), "RandomAheadResponse");
        Assert.Equal(revision, _state.GetCurrentRevision());

        var cycle = Assert.IsType<RandomPickCycleResponse>(Value(ServerHostComposition.RecordRandomPicks(
            new RandomRecordRequest { ProfileId = onlyA, ItemIds = ["a-video", "gone"] },
            _state,
            _playback,
            _profiles)));
        Assert.Equal((1, 2), (cycle.Picked, cycle.Eligible));
        var empty = Assert.IsType<RandomPickCycleResponse>(Value(ServerHostComposition.RecordRandomPicks(
            new RandomRecordRequest { ProfileId = onlyA },
            _state,
            _playback,
            _profiles)));
        Assert.Equal((1, 2), (empty.Picked, empty.Eligible));

        var payload = Assert.IsType<RandomCycleChangedPayload>(Assert.Single(_state.GetReplayAfter(revision).Events).Payload);
        Assert.Equal(onlyA, payload.ProfileId);
        Assert.Equal(["a-video"], payload.ItemIds);
    }

    [Fact]
    public void PicksAheadAndARecord_AnswerAFilterThatIsNotAnObjectWith400()
    {
        var filter = Filter("[]");

        var ahead = ServerHostComposition.SelectRandomAhead(new RandomAheadRequest { FilterState = filter, Count = 1 }, _playback, _profiles);
        var record = ServerHostComposition.RecordRandomPicks(new RandomRecordRequest { FilterState = filter, ItemIds = ["a-video"] }, _state, _playback, _profiles);

        Assert.Equal((400, 400), (Status(ahead), Status(record)));
    }

    // Another write holds the catalog past the reset's busy timeout.
    [Fact]
    public void RandomReset_ThatIsNotSaved_Answers500WithTheServersReason_AndPublishesNothing()
    {
        var revision = _state.GetCurrentRevision();
        IResult refused;
        using (CatalogSeed.HoldWriteLock(Path.Combine(_dataDir, LibraryCatalogStore.DatabaseFileName)))
        {
            refused = ServerHostComposition.ResetRandom(null, _state, _playback, _profiles);
        }

        Assert.Equal(500, Status(refused));
        Assert.Equal("The server couldn't write to the library.", OpenApiSpec.ErrorReason(refused));
        Assert.Equal(revision, _state.GetCurrentRevision());
    }

    [Fact]
    public void ProfileId_IsInEachScopedRequestsSchema()
    {
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(new LibraryQueryRequest { ProfileId = "p" }), "LibraryQueryRequest");
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(new LibraryIdsQueryRequest { ProfileId = "p" }), "LibraryIdsQueryRequest");
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(new RandomRequest { ProfileId = "p" }), "RandomRequest");
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(new RandomCycleRequest { ProfileId = "p" }), "RandomCycleRequest");
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(new RandomAheadRequest { ProfileId = "p" }), "RandomAheadRequest");
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(new RandomRecordRequest { ProfileId = "p" }), "RandomRecordRequest");
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(new AutoTagScanRequest { ProfileId = "p" }), "AutoTagScanRequest");
        Assert.Contains("name: profileId", OpenApiSpec.ReadOperationText("GET /api/library/stats"), StringComparison.Ordinal);
    }

    [Fact]
    public void ItemEvents_CarryEachItemsSourceId()
    {
        var revision = _state.GetCurrentRevision();

        ServerHostComposition.SetFavorite(new FavoriteRequest { ItemId = "a-video", IsFavorite = true }, _state, _operations);
        ServerHostComposition.SetRating(new RatingRequest { ItemId = "b-video", Rating = 4 }, _state, _operations);
        ServerHostComposition.SetBulkItemState(new BulkItemStateRequest { ItemIds = ["a-photo", "b-video"], Flag = "blacklist", Value = true }, _state, _operations);
        ServerHostComposition.SetBulkRating(new BulkRatingRequest { ItemIds = ["a-video", "b-video"], Rating = 2 }, _state, _operations);

        var events = _state.GetReplayAfter(revision).Events.Select(envelope => envelope.Payload).ToList();
        var favorite = Assert.IsType<ItemStateChangedPayload>(events[0]);
        Assert.Equal(("a-video", "src-a"), (favorite.ItemId, favorite.SourceId));
        var rating = Assert.IsType<ItemRatingChangedPayload>(events[1]);
        Assert.Equal(("b-video", "src-b"), (rating.ItemId, rating.SourceId));
        Assert.Equal(
            ["a-photo src-a", "b-video src-b"],
            Assert.IsType<BulkItemStateChangedPayload>(events[2]).Items.Select(item => $"{item.ItemId} {item.SourceId}"));
        Assert.Equal(
            ["a-video src-a", "b-video src-b"],
            Assert.IsType<BulkItemRatingChangedPayload>(events[3]).Items.Select(item => $"{item.ItemId} {item.SourceId}"));
        // These items have no title, which the two payloads leave out, so their full shape is checked against the spec
        // with a titled item, in ItemIdContractTests.
    }

    public void Dispose()
    {
        if (Directory.Exists(_dataDir))
        {
            Directory.Delete(_dataDir, recursive: true);
        }
    }

    private string OnlyA()
    {
        var created = ServerHostComposition.AddProfile(
            new AddProfileRequest { Name = "Only A", Color = "#3e7bfa", FollowsAllSources = false, SourceIds = ["src-a"] },
            _profiles);
        return Assert.IsType<ProfileResponse>(Value(created)).Id;
    }

    /// <summary>The page's ids in name order, the total after the filter, and the count before it.</summary>
    private (string Ids, int Total, int Baseline) Query(string? profileId)
    {
        var result = ServerHostComposition.QueryLibrary(
            new LibraryQueryRequest { ProfileId = profileId },
            _operations,
            _refresh,
            new MoviePosterStore(LibraryCatalogHost.LocalThumbnailDirectory(_dataDir)),
            ResumeTestSupport.Service(_host, _dataDir),
            _profiles);
        var body = Assert.IsType<JsonObject>(Value(result));
        return (
            string.Join(",", body["items"]!.AsArray().Select(item => item!["id"]!.GetValue<string>())),
            body["totalCount"]!.GetValue<int>(),
            body["searchBaselineCount"]!.GetValue<int>());
    }

    private string QueryIds(string? profileId)
    {
        var result = ServerHostComposition.QueryLibraryIds(new LibraryIdsQueryRequest { ProfileId = profileId }, _operations, _profiles);
        return string.Join(",", Assert.IsType<LibraryIdsQueryResponse>(Value(result)).Ids.Order(StringComparer.Ordinal));
    }

    private string ScannedBeach(string? profileId)
    {
        var result = ServerHostComposition.ScanAutoTags(new AutoTagScanRequest { ScanFullLibrary = false, ProfileId = profileId }, _operations, _profiles);
        var row = Assert.Single(Assert.IsType<AutoTagScanResponse>(Value(result)).Rows);
        return string.Join(",", row.Files.Select(file => file.ItemId).Order(StringComparer.Ordinal));
    }

    private static void AssertDone(IResult result)
    {
        Assert.Equal(StatusCodes.Status200OK, Status(result));
        Assert.IsNotAssignableFrom<IValueHttpResult>(result);
    }

    private static T Request<T>(string json) => JsonSerializer.Deserialize<T>(json, OpenApiSpec.ServerJsonOptions)!;

    private static (int? Status, string? Error) Refusal(IResult result) => (Status(result), OpenApiSpec.ErrorReason(result));

    private static object? Value(IResult result)
    {
        return Assert.IsAssignableFrom<IValueHttpResult>(result).Value;
    }

    private static int? Status(IResult result)
    {
        return Assert.IsAssignableFrom<IStatusCodeHttpResult>(result).StatusCode ?? StatusCodes.Status200OK;
    }

    private static JsonElement Filter(string json)
    {
        using var document = JsonDocument.Parse(json);
        return document.RootElement.Clone();
    }
}
