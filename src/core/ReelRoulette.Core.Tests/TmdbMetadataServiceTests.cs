using System.Net;
using System.Text.Json.Nodes;
using ReelRoulette.Core.Library;
using ReelRoulette.Server.Contracts;
using ReelRoulette.Server.Hosting;
using ReelRoulette.Server.Services;
using Xunit;

namespace ReelRoulette.Core.Tests;

/// <summary>
/// TMDB's fetch: which movies it asks for, what it publishes, how each of TMDB's problems ends it, one request at a time,
/// the token's save, and its <c>last.log</c> lines. TMDB is a stub here: no test reaches the network.
/// </summary>
public sealed class TmdbMetadataServiceTests : IDisposable
{
    private const int ArrivalId = 329865;
    private const int DuneId = 438631;
    private readonly string _dir = Path.Combine(Path.GetTempPath(), "reelroulette-tmdb-service-tests", Guid.NewGuid().ToString("N"));
    private readonly ServerStateService _state = new();
    private readonly ServerLogService _log;
    private readonly CoreSettingsService _settings;

    public TmdbMetadataServiceTests()
    {
        Directory.CreateDirectory(_dir);
        _log = new ServerLogService(_dir);
        _settings = new CoreSettingsService(new ServerRuntimeOptions(), _log, _dir);
        _settings.SetTmdbToken(TmdbTestSupport.Token);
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

    private static Dictionary<int, JsonObject> TwoMovies => new()
    {
        [ArrivalId] = StubTmdb.Movie("Arrival", "2016-11-10", genres: ["Science Fiction", "Drama"], directors: ["Denis Villeneuve"]),
        [DuneId] = StubTmdb.Movie("Dune", "2021-09-15", genres: ["Science Fiction"], directors: ["Denis Villeneuve"], collection: "Dune Collection")
    };

    [Fact]
    public async Task FetchItems_FetchesEveryMovieNamed_WhateverItsFetchState_AndSkipsTheOtherItems()
    {
        var host = SeedLibrary();
        var tmdb = StubTmdb.Movies(TwoMovies);
        var service = Service(host, tmdb);

        var result = await service.FetchItemsAsync(["arrival", "dune", "extra", "poster", "home", "missing"], null, CancellationToken.None);

        Assert.Equal([ArrivalId, DuneId], tmdb.MovieIds);
        Assert.Equal(new TmdbFetchResult(2, 2, 2, 2, 0, null), result);
        Assert.Equal("Dune", Title(host, "dune"));
        Assert.Equal("Arrival", Title(host, "arrival"));
        Assert.Null(Title(host, "extra"));
        Assert.Contains(TestLog.Lines(_dir), line => line.EndsWith(" TMDB fetch count=2 fetched=2 changed=2 failed=0 elapsedMs=" + ElapsedOf(line) + ".", StringComparison.Ordinal));
    }

    [Fact]
    public async Task AFetch_PublishesTheTagCatalogFirst_ThenTheMoviesOwnTags_ThenItsMetadata_NamingTheClient_AndOnlyWhatChanged()
    {
        var host = SeedLibrary();
        var movies = TwoMovies;
        var service = Service(host, StubTmdb.Movies(movies));

        await service.FetchItemsAsync(["arrival"], "client-1", CancellationToken.None);
        var first = Events(0);

        Assert.Equal(["tagCatalogChanged", "itemTagsChanged", "itemMetadataChanged"], first.Select(e => e.EventType));
        var catalog = Assert.IsType<TagCatalogChangedPayload>(first[0].Payload);
        Assert.Equal("tmdbFetch", catalog.Reason);
        Assert.Contains(catalog.Categories, category => category.Name == "Director");
        var tags = Assert.IsType<ItemTagsChangedPayload>(first[1].Payload);
        Assert.Equal(["arrival"], tags.ResolvedItemIds);
        Assert.Equal(["Science Fiction", "Drama", "Denis Villeneuve", "Theatrical"], TagNames(host, tags.AddedTagIds));
        Assert.Empty(tags.RemovedTagIds);
        var metadata = Assert.IsType<ItemMetadataChangedPayload>(first[2].Payload);
        Assert.Equal("client-1", metadata.ClientId);
        var item = Assert.Single(metadata.Items);
        Assert.Equal(("arrival", "Arrival", new DateOnly(2016, 11, 10)), (item.ItemId, item.Metadata.Title, item.Metadata.ReleaseDate));

        // The same answer again changes nothing, so nothing is published.
        var revision = _state.GetCurrentRevision();
        Assert.Equal(new TmdbFetchResult(1, 1, 1, 0, 0, null), await service.FetchItemsAsync(["arrival"], "client-1", CancellationToken.None));
        Assert.Empty(Events(revision));

        // A new title alone publishes only the metadata; a genre TMDB dropped, only the movie's tags.
        movies[ArrivalId] = StubTmdb.Movie("Arrival (2016)", "2016-11-10", genres: ["Science Fiction", "Drama"], directors: ["Denis Villeneuve"]);
        await service.FetchItemsAsync(["arrival"], null, CancellationToken.None);
        Assert.Equal(["itemMetadataChanged"], Events(revision).Select(e => e.EventType));
        revision = _state.GetCurrentRevision();
        movies[ArrivalId] = StubTmdb.Movie("Arrival (2016)", "2016-11-10", genres: ["Science Fiction"], directors: ["Denis Villeneuve"]);
        await service.FetchItemsAsync(["arrival"], null, CancellationToken.None);
        var dropped = Assert.IsType<ItemTagsChangedPayload>(Assert.Single(Events(revision)).Payload);
        Assert.Empty(dropped.AddedTagIds);
        Assert.Equal(["Drama"], TagNames(host, dropped.RemovedTagIds));
    }

    [Fact]
    public async Task AMovieTmdbDoesntFind_CountsAsFailed_AndFetchingGoesOn()
    {
        var host = SeedLibrary();
        var tmdb = StubTmdb.Movies(new Dictionary<int, JsonObject> { [DuneId] = TwoMovies[DuneId] });

        var result = await Service(host, tmdb).FetchItemsAsync(["arrival", "dune"], null, CancellationToken.None);

        Assert.Equal(new TmdbFetchResult(2, 2, 1, 1, 1, null), result);
        Assert.Equal("Dune", Title(host, "dune"));
        Assert.Null(TmdbColumns(host, "arrival"));
    }

    [Fact]
    public async Task WithoutAToken_FetchingStopsBeforeAnyRequest()
    {
        var host = SeedLibrary();
        var tmdb = new StubTmdb();
        _settings.SetTmdbToken(null);

        var result = await Service(host, tmdb).FetchItemsAsync(["arrival", "dune"], null, CancellationToken.None);

        Assert.Equal(new TmdbFetchResult(2, 0, 0, 0, 0, TmdbProblem.NoToken), result);
        Assert.Empty(tmdb.Sent);
        Assert.Contains(TestLog.Lines(_dir), line => line.Contains("[warn]", StringComparison.Ordinal) && line.EndsWith("TMDB fetch stopped problem=noToken.", StringComparison.Ordinal));
    }

    [Fact]
    public async Task WithNoMovieToFetch_NoTokenIsNoProblem()
    {
        var host = SeedLibrary();
        _settings.SetTmdbToken(null);

        var result = await Service(host, new StubTmdb()).FetchItemsAsync(["home", "extra"], null, CancellationToken.None);

        Assert.Equal(new TmdbFetchResult(0, 0, 0, 0, 0, null), result);
    }

    [Fact]
    public async Task ATokenTmdbRefuses_StopsFetching()
    {
        var host = SeedLibrary();
        var tmdb = StubTmdb.Always(HttpStatusCode.Unauthorized);

        var result = await Service(host, tmdb).FetchItemsAsync(["arrival", "dune"], null, CancellationToken.None);

        Assert.Equal(new TmdbFetchResult(2, 0, 0, 0, 0, TmdbProblem.TokenRefused), result);
        Assert.Single(tmdb.Sent);
        Assert.Contains(TestLog.Lines(_dir), line => line.EndsWith("TMDB fetch stopped problem=tokenRefused status=401.", StringComparison.Ordinal));
    }

    [Fact]
    public async Task NoConnection_StopsFetching_AsUnreachable_LoggingTheErrorsTypeAndCode()
    {
        var host = SeedLibrary();
        var tmdb = new StubTmdb((_, _) => throw new HttpRequestException("No route to api.themoviedb.org.", new System.Net.Sockets.SocketException((int)System.Net.Sockets.SocketError.HostUnreachable)));

        var result = await Service(host, tmdb).FetchItemsAsync(["arrival", "dune"], null, CancellationToken.None);

        Assert.Equal(new TmdbFetchResult(2, 0, 0, 0, 0, TmdbProblem.Unreachable), result);
        Assert.Single(tmdb.Sent);
        var entry = Assert.Single(TestLog.Entries(_dir), entry => entry.Msg == "TMDB fetch stopped problem=unreachable.");
        Assert.Equal("SocketException", entry.Data!["error"]!["type"]!.GetValue<string>());
        Assert.Equal("HostUnreachable", entry.Data!["error"]!["code"]!.GetValue<string>());
    }

    [Fact]
    public async Task ARequestPastItsTimeLimit_StopsFetching_AsUnreachable()
    {
        var host = SeedLibrary();
        var tmdb = new StubTmdb(async (_, cancellationToken) =>
        {
            await Task.Delay(Timeout.Infinite, cancellationToken);
            throw new InvalidOperationException("Not reached.");
        });
        var service = TmdbTestSupport.Service(host, _settings, _state, _log, tmdb, client: new TmdbClient(tmdb) { RequestTimeout = TimeSpan.FromMilliseconds(50) });

        var result = await service.FetchItemsAsync(["arrival", "dune"], null, CancellationToken.None);

        Assert.Equal(TmdbProblem.Unreachable, result.Problem);
        Assert.Single(tmdb.Sent);
        Assert.Contains(TestLog.Lines(_dir), line => line.EndsWith("TMDB fetch stopped problem=unreachable timedOut=true.", StringComparison.Ordinal));
    }

    [Fact]
    public async Task EachServerError_FailsItsMovie_AndTheThirdInARowStopsFetching_AsUnreachable()
    {
        var host = SeedMovies(6);
        var answers = new Queue<HttpStatusCode>([
            HttpStatusCode.ServiceUnavailable, HttpStatusCode.OK, HttpStatusCode.BadGateway, HttpStatusCode.InternalServerError,
            HttpStatusCode.GatewayTimeout, HttpStatusCode.OK]);
        var tmdb = new StubTmdb((_, _) =>
        {
            var status = answers.Dequeue();
            return Task.FromResult(StubTmdb.Json(status, status == HttpStatusCode.OK ? StubTmdb.Movie("A Movie", "2020-01-01") : new JsonObject()));
        });

        var result = await Service(host, tmdb).FetchItemsAsync(Ids(6), null, CancellationToken.None);

        // Movie 1 failed, 2 was fetched, 3 and 4 failed, and the third server error in a row, on movie 5, stopped it.
        Assert.Equal(new TmdbFetchResult(6, 4, 1, 1, 3, TmdbProblem.Unreachable), result);
        Assert.Equal([1, 2, 3, 4, 5], tmdb.MovieIds);
        Assert.Contains(TestLog.Lines(_dir), line => line.EndsWith("TMDB fetch stopped problem=unreachable status=504.", StringComparison.Ordinal));
    }

    [Fact]
    public async Task RateLimiting_WaitsAndAsksForTheMovieAgain_AndThreeTimesForOneMovieStopsFetching()
    {
        var host = SeedMovies(3);
        var answers = new Queue<HttpStatusCode>([
            HttpStatusCode.TooManyRequests, HttpStatusCode.OK,
            HttpStatusCode.TooManyRequests, HttpStatusCode.TooManyRequests, HttpStatusCode.TooManyRequests]);
        var tmdb = new StubTmdb((_, _) =>
        {
            var status = answers.Dequeue();
            return Task.FromResult(StubTmdb.Json(status, status == HttpStatusCode.OK ? StubTmdb.Movie("A Movie", "2020-01-01") : new JsonObject()));
        });
        var waits = new List<TimeSpan>();
        var service = Service(host, tmdb);
        service.Delay = (wait, _) =>
        {
            waits.Add(wait);
            return Task.CompletedTask;
        };

        var result = await service.FetchItemsAsync(Ids(3), null, CancellationToken.None);

        Assert.Equal(new TmdbFetchResult(3, 1, 1, 1, 0, TmdbProblem.RateLimited), result);
        Assert.Equal([1, 1, 2, 2, 2], tmdb.MovieIds);
        Assert.Equal([TimeSpan.FromSeconds(10), TimeSpan.FromSeconds(10), TimeSpan.FromSeconds(10)], waits);
        Assert.Contains(TestLog.Lines(_dir), line => line.EndsWith("TMDB fetch stopped problem=rateLimited status=429.", StringComparison.Ordinal));
    }

    [Fact]
    public async Task TwoFetchesAtOnce_SendOneRequestAtATime()
    {
        var host = SeedMovies(4);
        var inFlight = 0;
        var most = 0;
        var tmdb = new StubTmdb(async (_, cancellationToken) =>
        {
            var now = Interlocked.Increment(ref inFlight);
            InterlockedMax(ref most, now);
            await Task.Delay(20, cancellationToken);
            Interlocked.Decrement(ref inFlight);
            return StubTmdb.Json(HttpStatusCode.OK, StubTmdb.Movie("A Movie", "2020-01-01"));
        });
        var service = Service(host, tmdb);

        var results = await Task.WhenAll(
            service.FetchItemsAsync(Ids(4), null, CancellationToken.None),
            service.FetchItemsAsync(Ids(4), null, CancellationToken.None));

        Assert.Equal(8, tmdb.Sent.Count);
        Assert.Equal(1, most);
        Assert.All(results, result => Assert.Equal((4, null), (result.Fetched, result.Problem)));
    }

    [Fact]
    public async Task SaveToken_KeepsTheOneBefore_WhenTmdbRefusesIt()
    {
        var service = Service(SeedLibrary(), StubTmdb.Always(HttpStatusCode.Unauthorized));

        Assert.Equal(TmdbTokenSave.Refused, await service.SaveTokenAsync("  wrong-token  ", CancellationToken.None));

        Assert.Equal(TmdbTestSupport.Token, _settings.GetTmdbToken());
        Assert.Contains(TestLog.Lines(_dir), line => line.EndsWith("TMDB token refused status=401, so it wasn't saved.", StringComparison.Ordinal));
    }

    [Fact]
    public async Task SaveToken_SavesOneTmdbAccepts_TrimmedAndChecked_AndOneTmdbCantCheck_Unchecked()
    {
        var accepting = Service(SeedLibrary(), StubTmdb.Movies(new Dictionary<int, JsonObject>()));
        Assert.Equal(TmdbTokenSave.Saved, await accepting.SaveTokenAsync("  new-token  ", CancellationToken.None));
        Assert.Equal("new-token", _settings.GetTmdbToken());

        var unreachable = Service(SeedLibrary(), new StubTmdb((_, _) => throw new HttpRequestException("Down.")));
        Assert.Equal(TmdbTokenSave.SavedUnchecked, await unreachable.SaveTokenAsync("other-token", CancellationToken.None));
        Assert.Equal("other-token", _settings.GetTmdbToken());

        var limited = Service(SeedLibrary(), StubTmdb.Always(HttpStatusCode.TooManyRequests));
        Assert.Equal(TmdbTokenSave.SavedUnchecked, await limited.SaveTokenAsync("third-token", CancellationToken.None));

        Assert.Equal(TmdbTokenSave.Cleared, await limited.SaveTokenAsync("  ", CancellationToken.None));
        Assert.False(_settings.HasTmdbToken);
        var lines = TestLog.Lines(_dir);
        Assert.Contains(lines, line => line.EndsWith("TMDB token saved checked=true status=200.", StringComparison.Ordinal));
        Assert.Contains(lines, line => line.EndsWith("TMDB token saved checked=false.", StringComparison.Ordinal));
        Assert.Contains(lines, line => line.EndsWith("TMDB token saved checked=false status=429.", StringComparison.Ordinal));
        Assert.Contains(lines, line => line.EndsWith("TMDB token cleared.", StringComparison.Ordinal));
    }

    [Fact]
    public async Task NoLogLine_HoldsTheToken_AUrl_AMoviesIdOrTitle_OrATag()
    {
        var host = SeedLibrary();
        await Service(host, StubTmdb.Movies(TwoMovies)).FetchItemsAsync(["arrival", "dune"], null, CancellationToken.None);
        await Service(host, StubTmdb.Movies(TwoMovies)).SaveTokenAsync(TmdbTestSupport.Token, CancellationToken.None);
        await Service(host, StubTmdb.Always(HttpStatusCode.Unauthorized)).SaveTokenAsync("refused-" + TmdbTestSupport.Token, CancellationToken.None);
        await Service(host, StubTmdb.Always(HttpStatusCode.ServiceUnavailable)).FetchItemsAsync(["arrival", "dune"], null, CancellationToken.None);
        await Service(host, new StubTmdb((_, _) => throw new HttpRequestException("No route to https://api.themoviedb.org/3/movie/329865.")))
            .FetchItemsAsync(["arrival"], null, CancellationToken.None);

        var text = string.Join("\n", TestLog.Lines(_dir));
        Assert.Contains("TMDB fetch count=2", text, StringComparison.Ordinal);
        foreach (var secret in new[]
                 {
                     TmdbTestSupport.Token, "themoviedb", "/movie/", "329865", "438631", "Arrival", "Dune", "Science Fiction",
                     "Denis Villeneuve", "Theatrical", "arrival", "dune"
                 })
        {
            Assert.DoesNotContain(secret, text, StringComparison.OrdinalIgnoreCase);
        }
    }

    /// <summary>
    /// A source of movies holding Arrival, never fetched, Dune, fetched a day ago, an extra in a subfolder of Dune's
    /// folder, and a poster image; and a source of any files holding a video whose name carries a TMDB id.
    /// </summary>
    private LibraryCatalogHost SeedLibrary()
    {
        if (File.Exists(Path.Combine(_dir, LibraryCatalogStore.DatabaseFileName)))
        {
            return CatalogOpen.Host(_dir);
        }

        CatalogSeed.Write(
            _dir,
            sources:
            [
                new SeedSource("movies", Path.Combine(_dir, "Movies"), Contents: SourceContents.Movies),
                new SeedSource("home", Path.Combine(_dir, "Home"))
            ],
            items:
            [
                new SeedItem("arrival", "/media/Movies/Arrival (2016) {tmdb-329865}/Arrival (2016) {edition-Theatrical}.mkv") { SourceId = "movies" },
                new SeedItem("dune", "/media/Movies/Dune (2021) {tmdb-438631}/Dune (2021).mkv")
                {
                    SourceId = "movies",
                    TmdbId = DuneId,
                    TmdbFetchedUtc = DateTime.UtcNow.AddDays(-1)
                },
                new SeedItem("extra", "/media/Movies/Dune (2021) {tmdb-438631}/Extras/Making of.mkv") { SourceId = "movies" },
                new SeedItem("poster", "/media/Movies/Dune (2021) {tmdb-438631}/poster.jpg") { SourceId = "movies", MediaType = 1 },
                new SeedItem("home", "/media/Home/Clip {tmdb-5}.mp4") { SourceId = "home" }
            ]);
        return CatalogOpen.Host(_dir);
    }

    /// <summary>A source of movies holding movies 1 to <paramref name="count"/>, with those TMDB ids, never fetched.</summary>
    private LibraryCatalogHost SeedMovies(int count)
    {
        CatalogSeed.Write(
            _dir,
            sources: [new SeedSource("movies", Path.Combine(_dir, "Movies"), Contents: SourceContents.Movies)],
            items: [.. Enumerable.Range(1, count).Select(id => new SeedItem($"m{id}", $"/media/Movies/Movie {id} {{tmdb-{id}}}/Movie {id}.mkv") { SourceId = "movies" })]);
        return CatalogOpen.Host(_dir);
    }

    private static string[] Ids(int count) => [.. Enumerable.Range(1, count).Select(id => $"m{id}")];

    private TmdbMetadataService Service(LibraryCatalogHost host, StubTmdb tmdb) => TmdbTestSupport.Service(host, _settings, _state, _log, tmdb);

    private List<ServerEventEnvelope> Events(long after) => [.. _state.GetReplayAfter(after).Events];

    private static string? Title(LibraryCatalogHost host, string itemId) => host.Session.ReadListedItem(itemId)!.Metadata.Title;

    private static int? TmdbColumns(LibraryCatalogHost host, string itemId) =>
        host.Session.ReadTmdbItems([itemId]).SingleOrDefault()?.TmdbId;

    private static List<string> TagNames(LibraryCatalogHost host, IEnumerable<string> tagIds) => host.Session.TagNames(tagIds);

    /// <summary>The elapsed time a log line ends with, so a test can match the rest of it exactly.</summary>
    private static string ElapsedOf(string line) => line[(line.LastIndexOf("elapsedMs=", StringComparison.Ordinal) + "elapsedMs=".Length)..^1];

    private static void InterlockedMax(ref int target, int value)
    {
        var seen = Volatile.Read(ref target);
        while (value > seen)
        {
            var previous = Interlocked.CompareExchange(ref target, value, seen);
            if (previous == seen)
            {
                return;
            }

            seen = previous;
        }
    }
}
