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
/// The resume routes: a save and the event it publishes, Clear resume points… and its event, the resume settings, the
/// place a Library query's items and a play's answer carry, and the item summary's count of resume points, each checked
/// against shared/api/openapi.yaml.
/// </summary>
public sealed class ResumeRouteTests : IDisposable
{
    private const double Movie = 7200;

    private readonly TempDirectory _dir = new();
    private readonly ServerStateService _state = new();
    private readonly LibraryCatalogHost _host;
    private readonly CoreSettingsService _settings;
    private readonly ResumePositionService _resume;

    public ResumeRouteTests()
    {
        var movie = Path.Combine(_dir.Path, "Movie.mkv");
        File.WriteAllBytes(movie, [0x01]);
        CatalogSeed.Write(
            _dir.Path,
            sources: [new SeedSource("s1", _dir.Path)],
            items:
            [
                // A title, so the play's answer carries every field its schema names.
                new SeedItem("movie", movie) { SourceId = "s1", RelativePath = "Movie.mkv", Metadata = new ItemMetadata { Title = "Movie" } },
                new SeedItem("sequel", Path.Combine(_dir.Path, "Sequel.mkv")) { SourceId = "s1", RelativePath = "Sequel.mkv" }
            ]);
        _host = CatalogOpen.Host(_dir.Path);
        _settings = new CoreSettingsService(new ServerRuntimeOptions(), new ServerLogService(_dir.Path), _dir.Path);
        _resume = new ResumePositionService(_host, _settings, TimeProvider.System, NullLogger<ResumePositionService>.Instance);
    }

    public void Dispose() => _dir.Dispose();

    [Fact]
    public void ASettlingSave_SavesThePlace_AndPublishesIt()
    {
        var request = Save("movie", 1800, settles: true);
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(request), "ResumePositionSaveRequest");

        var result = ServerHostComposition.SaveResumePosition(request, _resume, _state);

        Assert.Equal(StatusCodes.Status204NoContent, Status(result));
        var payload = Assert.IsType<ResumePositionChangedPayload>(Assert.Single(Events()).Payload);
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(payload), "ResumePositionChangedPayload");
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(payload.Position), "ResumePosition");
        Assert.Equal(("movie", 1800d, Movie), (payload.ItemId, payload.Position!.PositionSeconds, payload.Position.DurationSeconds));
        Assert.Equal(1800, SavedPlace("movie")!.PositionSeconds);
    }

    [Fact]
    public void AThrottledSave_SavesThePlace_AndPublishesNothing()
    {
        Assert.Equal(StatusCodes.Status204NoContent, Status(ServerHostComposition.SaveResumePosition(Save("movie", 1800, settles: false), _resume, _state)));

        Assert.Empty(Events());
        Assert.Equal(1800, SavedPlace("movie")!.PositionSeconds);
    }

    // The default end window is a movie's last 10%, from 6480 seconds of 7200.
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void ASaveThatClearsThePlace_PublishesItsClearing_WhetherOrNotItSettles(bool settles)
    {
        ServerHostComposition.SaveResumePosition(Save("movie", 1800, settles: false), _resume, _state);

        ServerHostComposition.SaveResumePosition(Save("movie", 6480, settles), _resume, _state);

        var payload = Assert.IsType<ResumePositionChangedPayload>(Assert.Single(Events()).Payload);
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(payload), "ResumePositionChangedPayload");
        Assert.Equal(("movie", null), (payload.ItemId, payload.Position));
        Assert.Null(SavedPlace("movie"));
    }

    // The default start window is a movie's first 5%, up to 360 seconds of 7200, and a save in the end window of a video
    // with no place has nothing to clear.
    [Fact]
    public void ASaveThatChangesNothing_PublishesNothing_EvenAsItSettles()
    {
        ServerHostComposition.SaveResumePosition(Save("movie", 60, settles: true), _resume, _state);
        ServerHostComposition.SaveResumePosition(Save("sequel", Movie, settles: true), _resume, _state);

        Assert.Empty(Events());
    }

    [Fact]
    public void ASaveWithoutAnItemId_IsRefused()
    {
        var result = ServerHostComposition.SaveResumePosition(Save(" ", 1800, settles: true), _resume, _state);

        Assert.Equal(StatusCodes.Status400BadRequest, Status(result));
        Assert.Empty(Events());
    }

    [Fact]
    public void ThePlay_CarriesTheSavedPlace_AndNoneWithoutOne()
    {
        var withoutPlace = Played();
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(withoutPlace), "PlaybackItemResponse");
        Assert.Null(withoutPlace.ResumePosition);

        _resume.Save("movie", TimeSpan.FromSeconds(1800), TimeSpan.FromSeconds(Movie));

        var withPlace = Played();
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(withPlace), "PlaybackItemResponse");
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(withPlace.ResumePosition), "ResumePosition");
        Assert.Equal((1800d, Movie), (withPlace.ResumePosition!.PositionSeconds, withPlace.ResumePosition.DurationSeconds));
    }

    [Fact]
    public void TheLibrarysItems_CarryTheSavedPlace_AndNoneWithoutOne()
    {
        _resume.Save("movie", TimeSpan.FromSeconds(1800), TimeSpan.FromSeconds(Movie));
        var log = new ServerLogService(_dir.Path);
        var posters = new MoviePosterStore(LibraryCatalogHost.LocalThumbnailDirectory(_dir.Path));
        var refresh = new RefreshPipelineService(
            _state,
            NullLogger<RefreshPipelineService>.Instance,
            _settings,
            _host,
            log,
            TmdbTestSupport.Service(_host, _settings, _state, log),
            new VideoProbeService(),
            _dir.Path);

        var result = ServerHostComposition.QueryLibrary(
            new LibraryQueryRequest(), new LibraryOperationsService(_host, log), refresh, posters, _resume, new LibraryProfileService(_host, _state));

        var items = Assert.IsType<JsonObject>(Assert.IsAssignableFrom<IValueHttpResult>(result).Value)["items"]!.AsArray()
            .Cast<JsonObject>()
            .ToDictionary(item => item["id"]!.GetValue<string>());
        var place = items["movie"]["resumePosition"]!;
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(place), "ResumePosition");
        Assert.Equal((1800d, Movie), (place["positionSeconds"]!.GetValue<double>(), place["durationSeconds"]!.GetValue<double>()));
        Assert.False(items["sequel"].ContainsKey("resumePosition"));
    }

    [Fact]
    public void ClearResumePoints_ClearsTheNamedPlaces_AnswersHowManyAreInTheLibrary_AndPublishesThoseItCleared()
    {
        _resume.Save("movie", TimeSpan.FromSeconds(1800), TimeSpan.FromSeconds(Movie));
        var request = new ResumeClearRequest { ItemIds = ["movie", "sequel", "missing"] };
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(request), "ResumeClearRequest");

        var result = ServerHostComposition.ClearResumePositions(request, _resume, _state);

        var response = Assert.IsType<ResumeClearResponse>(Assert.IsAssignableFrom<IValueHttpResult>(result).Value);
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(response), "ResumeClearResponse");
        Assert.Equal(2, response.Count);
        var envelope = Assert.Single(Events());
        Assert.Equal("resumePositionsCleared", envelope.EventType);
        var payload = Assert.IsType<ResumePositionsClearedPayload>(envelope.Payload);
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(payload), "ResumePositionsClearedPayload");
        Assert.Equal(["movie"], payload.ItemIds);
        Assert.Null(SavedPlace("movie"));
    }

    [Fact]
    public void ClearResumePoints_OfItemsWithoutAPlace_PublishesNothing_AndWithoutIdsIsRefused()
    {
        var cleared = ServerHostComposition.ClearResumePositions(new ResumeClearRequest { ItemIds = ["sequel"] }, _resume, _state);
        var refused = ServerHostComposition.ClearResumePositions(new ResumeClearRequest { ItemIds = [" "] }, _resume, _state);

        Assert.Equal(1, Assert.IsType<ResumeClearResponse>(Assert.IsAssignableFrom<IValueHttpResult>(cleared).Value).Count);
        Assert.Equal(StatusCodes.Status400BadRequest, Status(refused));
        Assert.Empty(Events());
    }

    [Fact]
    public void TheItemSummary_CountsTheNamedItemsWithAResumePoint_NoneWhileResumeIsOff()
    {
        _resume.Save("movie", TimeSpan.FromSeconds(1800), TimeSpan.FromSeconds(Movie));
        var operations = new LibraryOperationsService(_host, new ServerLogService(_dir.Path));
        var request = new LibraryItemSummaryRequest { ItemIds = ["movie", "sequel"] };
        LibraryItemSummaryResponse Summary() =>
            Assert.IsType<LibraryItemSummaryResponse>(Assert.IsAssignableFrom<IValueHttpResult>(ServerHostComposition.SummarizeItems(request, operations, _resume)).Value);

        var on = Summary();
        _settings.UpdateResumeSettings(new ResumeSettingsUpdateRequest { Enabled = false });
        var off = Summary();

        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(on), "LibraryItemSummaryResponse");
        Assert.Equal((1, 0), (on.ResumeCount, off.ResumeCount));
    }

    [Fact]
    public void TheSettingsRoutes_StoreAndReturnTheSettings_ClampedAndPublishingNothing()
    {
        var read = Settings(ServerHostComposition.GetResumeSettings(_settings));
        Assert.Equal(365, read.RetentionDays);

        var saved = Settings(ServerHostComposition.UpdateResumeSettings(
            new ResumeSettingsUpdateRequest { Enabled = false, StartWindowPercent = 70, RetentionDays = 30 },
            _settings));

        Assert.Equal((false, 50, 10, 30), (saved.Enabled, saved.StartWindowPercent, saved.EndWindowPercent, saved.RetentionDays));
        var reread = Settings(ServerHostComposition.GetResumeSettings(_settings));
        Assert.Equal((false, 50, 30), (reread.Enabled, reread.StartWindowPercent, reread.RetentionDays));
        Assert.Empty(Events());
    }

    private static ResumePositionSaveRequest Save(string itemId, double positionSeconds, bool settles) =>
        new() { ItemId = itemId, PositionSeconds = positionSeconds, DurationSeconds = Movie, Settles = settles };

    private PlaybackItemResponse Played()
    {
        var playback = new LibraryPlaybackService(new ServerMediaTokenStore(), NullLogger<LibraryPlaybackService>.Instance, _host);
        var result = ServerHostComposition.PlayItem("movie", playback, _resume);
        return Assert.IsType<PlaybackItemResponse>(Assert.IsAssignableFrom<IValueHttpResult>(result).Value);
    }

    private ResumePosition? SavedPlace(string itemId) => _resume.ReadPosition(itemId);

    private static ResumeSettingsSnapshot Settings(IResult result)
    {
        var settings = Assert.IsType<ResumeSettingsSnapshot>(Assert.IsAssignableFrom<IValueHttpResult>(result).Value);
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(settings), "ResumeSettingsSnapshot");
        return settings;
    }

    private List<ServerEventEnvelope> Events() => _state.GetReplayAfter(0).Events.ToList();

    private static int? Status(IResult result) => Assert.IsAssignableFrom<IStatusCodeHttpResult>(result).StatusCode;
}
