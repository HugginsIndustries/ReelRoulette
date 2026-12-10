using System.Net;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Http;
using ReelRoulette.Core.Library;
using ReelRoulette.Server.Contracts;
using ReelRoulette.Server.Hosting;
using ReelRoulette.Server.Services;
using Xunit;

namespace ReelRoulette.Core.Tests;

/// <summary>
/// The TMDB token's routes, which set, check, and clear it and never answer with it, the fetch route, and the item
/// summary's count of items in sources of movies, each checked against shared/api/openapi.yaml. TMDB is a stub here:
/// no test reaches the network.
/// </summary>
public sealed class TmdbRouteTests : IDisposable
{
    private const string Token = TmdbTestSupport.Token;
    private readonly string _dir = Path.Combine(Path.GetTempPath(), "reelroulette-tmdb-route-tests", Guid.NewGuid().ToString("N"));
    private readonly ServerStateService _state = new();
    private readonly ServerLogService _log;
    private readonly CoreSettingsService _settings;

    public TmdbRouteTests()
    {
        Directory.CreateDirectory(_dir);
        _log = new ServerLogService(_dir);
        _settings = new CoreSettingsService(new ServerRuntimeOptions(), _log, _dir);
        CatalogSeed.Write(
            _dir,
            sources:
            [
                new SeedSource("movies", Path.Combine(_dir, "Movies"), Contents: SourceContents.Movies),
                new SeedSource("home", Path.Combine(_dir, "Home"))
            ],
            items:
            [
                new SeedItem("arrival", "/media/Movies/Arrival {tmdb-329865}/Arrival {edition-Theatrical}.mkv") { SourceId = "movies" },
                new SeedItem("dune", "/media/Movies/Dune {tmdb-438631}/Dune.mkv") { SourceId = "movies" },
                new SeedItem("poster", "/media/Movies/Dune {tmdb-438631}/poster.jpg") { SourceId = "movies", MediaType = 1 },
                new SeedItem("home", "/media/Home/Clip.mp4") { SourceId = "home" }
            ]);
    }

    public void Dispose()
    {
        try
        {
            Directory.Delete(_dir, recursive: true);
        }
        catch (IOException)
        {
        }
    }

    [Fact]
    public async Task TokenRoutes_SaveATokenTmdbAccepts_AnswerOnlyWhetherOneIsSet_AndClearIt()
    {
        var accepting = Service(StubTmdb.Movies(new Dictionary<int, JsonObject>()));

        Assert.False(TokenSet(ServerHostComposition.GetTmdbSettings(_settings)));
        var saved = await ServerHostComposition.SaveTmdbToken(new TmdbSettingsRequest { Token = $"  {Token}  " }, accepting, CancellationToken.None);

        Assert.Equal(StatusCodes.Status200OK, Status(saved));
        Assert.Equal((true, true), Saved(saved));
        Assert.Equal(Token, _settings.GetTmdbToken());
        Assert.True(TokenSet(ServerHostComposition.GetTmdbSettings(_settings)));

        var cleared = await ServerHostComposition.SaveTmdbToken(new TmdbSettingsRequest { Token = null }, accepting, CancellationToken.None);

        Assert.Equal((false, false), Saved(cleared));
        Assert.False(TokenSet(ServerHostComposition.GetTmdbSettings(_settings)));
    }

    [Fact]
    public async Task SavingATokenTmdbRefuses_Answers400WithItsSentence_AndKeepsTheOneBefore()
    {
        _settings.SetTmdbToken(Token);

        var refused = await ServerHostComposition.SaveTmdbToken(
            new TmdbSettingsRequest { Token = "wrong-token" },
            Service(StubTmdb.Always(HttpStatusCode.Unauthorized)),
            CancellationToken.None);

        Assert.Equal(StatusCodes.Status400BadRequest, Status(refused));
        Assert.Equal(ServerHostComposition.TmdbTokenRefused, OpenApiSpec.ErrorReason(refused));
        Assert.Contains("400", OpenApiSpec.ReadOperationText("POST /control/tmdb-settings"), StringComparison.Ordinal);
        Assert.Equal(Token, _settings.GetTmdbToken());
    }

    [Fact]
    public async Task SavingATokenTmdbCantCheck_SavesItUnchecked()
    {
        var saved = await ServerHostComposition.SaveTmdbToken(
            new TmdbSettingsRequest { Token = Token },
            Service(new StubTmdb((_, _) => throw new HttpRequestException("Down."))),
            CancellationToken.None);

        Assert.Equal((true, false), Saved(saved));
        Assert.Equal(Token, _settings.GetTmdbToken());
    }

    [Fact]
    public async Task NoRouteThatReadsSettings_AnswersWithTheToken()
    {
        await ServerHostComposition.SaveTmdbToken(new TmdbSettingsRequest { Token = Token }, Service(StubTmdb.Movies(new Dictionary<int, JsonObject>())), CancellationToken.None);

        var answers = new object[]
        {
            Assert.IsAssignableFrom<IValueHttpResult>(ServerHostComposition.GetTmdbSettings(_settings)).Value!,
            _settings.GetControlRuntimeSettings(),
            _settings.GetWebRuntimeSettings(),
            _settings.GetRefreshSettings(),
            _settings.GetBackupSettings()
        };

        Assert.All(answers, answer => Assert.DoesNotContain(Token, OpenApiSpec.SerializeAsServer(answer).GetRawText(), StringComparison.Ordinal));
        Assert.DoesNotContain(TestLog.Lines(_dir), line => line.Contains(Token, StringComparison.Ordinal));
    }

    [Fact]
    public async Task FetchRoute_FetchesTheNamedMovies_AndAnswersItsCounts()
    {
        _settings.SetTmdbToken(Token);
        var tmdb = StubTmdb.Movies(new Dictionary<int, JsonObject> { [329865] = StubTmdb.Movie("Arrival", "2016-11-10") });

        var result = await ServerHostComposition.FetchFromTmdb(
            new TmdbFetchRequest { ItemIds = ["arrival", "dune", "poster", "home"], ClientId = " client-1 " },
            Service(tmdb),
            CancellationToken.None);

        var response = Assert.IsType<TmdbFetchResponse>(Assert.IsAssignableFrom<IValueHttpResult>(result).Value);
        Assert.Equal((1, 1, 1, (string?)null), (response.Fetched, response.Changed, response.Failed, response.Problem));
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(response), "TmdbFetchResponse");
        Assert.Equal([329865, 438631], tmdb.MovieIds);
        var metadata = _state.GetReplayAfter(0).Events.Select(e => e.Payload).OfType<ItemMetadataChangedPayload>().Single();
        Assert.Equal("client-1", metadata.ClientId);
    }

    [Theory]
    [InlineData(HttpStatusCode.Unauthorized, "tokenRefused")]
    [InlineData(HttpStatusCode.TooManyRequests, "rateLimited")]
    public async Task FetchRoute_AnswersTheProblemThatStoppedIt_ByTheContractsName(HttpStatusCode status, string problem)
    {
        _settings.SetTmdbToken(Token);

        var result = await ServerHostComposition.FetchFromTmdb(new TmdbFetchRequest { ItemIds = ["arrival"] }, Service(StubTmdb.Always(status)), CancellationToken.None);

        var response = Assert.IsType<TmdbFetchResponse>(Assert.IsAssignableFrom<IValueHttpResult>(result).Value);
        Assert.Equal((0, 0, 0, problem), (response.Fetched, response.Changed, response.Failed, response.Problem));
        Assert.Equal(
            Enum.GetValues<TmdbProblem>().Select(TmdbMetadataService.ProblemName).Order(StringComparer.Ordinal),
            OpenApiSpec.ReadSchemaEnum("TmdbProblem").Order(StringComparer.Ordinal));
    }

    [Fact]
    public async Task FetchRoute_RefusesARequestNamingNoItem()
    {
        var result = await ServerHostComposition.FetchFromTmdb(new TmdbFetchRequest { ItemIds = [" "] }, Service(new StubTmdb()), CancellationToken.None);

        Assert.Equal(StatusCodes.Status400BadRequest, Status(result));
    }

    [Fact]
    public void ItemSummary_CountsTheNamedItemsInSourcesOfMovies()
    {
        var operations = new LibraryOperationsService(CatalogOpen.Host(_dir), _log);

        var result = ServerHostComposition.SummarizeItems(
            new LibraryItemSummaryRequest { ItemIds = ["arrival", "poster", "home", "missing"] }, operations, ResumeTestSupport.Service(CatalogOpen.Host(_dir), _dir));

        var response = Assert.IsType<LibraryItemSummaryResponse>(Assert.IsAssignableFrom<IValueHttpResult>(result).Value);
        Assert.Equal((3, 2), (response.Count, response.InMovieSourceCount));
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(response), "LibraryItemSummaryResponse");
        Assert.Contains(TestLog.Lines(_dir), line => line.Contains("requested=4 count=3 favorites=0 blacklisted=0 played=0 inMovieSources=2 details=false", StringComparison.Ordinal));
    }

    private TmdbMetadataService Service(StubTmdb tmdb) => TmdbTestSupport.Service(CatalogOpen.Host(_dir), _settings, _state, _log, tmdb);

    private static bool TokenSet(IResult result)
    {
        var response = Assert.IsType<TmdbSettingsResponse>(Assert.IsAssignableFrom<IValueHttpResult>(result).Value);
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(response), "TmdbSettingsResponse");
        return response.TokenSet;
    }

    private static (bool TokenSet, bool Checked) Saved(IResult result)
    {
        var response = Assert.IsType<TmdbTokenSaveResponse>(Assert.IsAssignableFrom<IValueHttpResult>(result).Value);
        var json = OpenApiSpec.SerializeAsServer(response);
        OpenApiSpec.AssertMatchesSchema(json, "TmdbTokenSaveResponse");
        Assert.DoesNotContain(Token, json.GetRawText(), StringComparison.Ordinal);
        return (response.TokenSet, response.Checked);
    }

    private static int? Status(IResult result) => Assert.IsAssignableFrom<IStatusCodeHttpResult>(result).StatusCode;
}
