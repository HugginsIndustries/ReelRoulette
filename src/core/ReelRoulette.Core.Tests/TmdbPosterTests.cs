using System.Net;
using System.Text.Json.Nodes;
using ReelRoulette.Core.Library;
using ReelRoulette.Server.Contracts;
using ReelRoulette.Server.Hosting;
using ReelRoulette.Server.Services;
using Xunit;

namespace ReelRoulette.Core.Tests;

/// <summary>
/// Movies' posters as TMDB's fetch keeps them: each fetch downloads its movie's poster, a refresh downloads the ones
/// missing and removes the ones it no longer keeps, and how a poster's failures end or don't end the fetch. TMDB is a stub
/// here: no test reaches the network.
/// </summary>
public sealed class TmdbPosterTests : IDisposable
{
    private const int ArrivalId = 329865;
    private const int DuneId = 438631;
    private const string PosterBase = "https://image.tmdb.org/t/p/w342";
    private readonly string _dir = Path.Combine(Path.GetTempPath(), "reelroulette-tmdb-poster-tests", Guid.NewGuid().ToString("N"));
    private readonly ServerStateService _state = new();
    private readonly ServerLogService _log;
    private readonly CoreSettingsService _settings;
    private readonly MoviePosterStore _posters;

    public TmdbPosterTests()
    {
        Directory.CreateDirectory(_dir);
        _log = new ServerLogService(_dir);
        _settings = new CoreSettingsService(new ServerRuntimeOptions(), _log, _dir);
        _settings.SetTmdbToken(TmdbTestSupport.Token);
        _posters = new MoviePosterStore(Path.Combine(_dir, "thumbnails"));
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
    public async Task Fetch_DownloadsEachMoviesPosterAtW342_WithItsPath_AndWithoutTheToken()
    {
        var host = SeedLibrary();
        var arrival = TestImages.Jpeg(34, 51);
        var dune = TestImages.Jpeg(30, 45, shade: 20);
        var tmdb = Tmdb(
            Posters("/arrival-poster.jpg", "/dune-poster.jpg"),
            path => path switch
            {
                "/t/p/w342/arrival-poster.jpg" => StubTmdb.Image(arrival),
                "/t/p/w342/dune-poster.jpg" => StubTmdb.Image(dune),
                _ => null
            });

        var result = await Service(host, tmdb).FetchItemsAsync(["arrival", "dune"], null, CancellationToken.None);

        Assert.Equal(new TmdbFetchResult(2, 2, 2, 2, 0, null), result);
        Assert.Equal(
            [$"{PosterBase}/arrival-poster.jpg", $"{PosterBase}/dune-poster.jpg"],
            tmdb.ImageRequests.Select(request => request.Uri.AbsoluteUri));
        Assert.All(tmdb.ImageRequests, request => Assert.Null(request.Authorization));
        Assert.All(tmdb.ImageRequests, request => Assert.StartsWith("ReelRoulette/", request.UserAgent, StringComparison.Ordinal));
        Assert.Equal(arrival, File.ReadAllBytes(_posters.PathOf("arrival")));
        Assert.Equal((34, 51), Size("arrival"));
        Assert.Equal((30, 45), Size("dune"));
        Assert.Contains(TestLog.Lines(_dir), line => line.EndsWith("TMDB fetch posters saved=2 failed=0 removed=0.", StringComparison.Ordinal));
    }

    [Fact]
    public async Task Fetch_ReplacesThePosterBefore_AndRemovesItWhenTmdbHasNone()
    {
        var host = SeedLibrary();
        _posters.Save("arrival", TestImages.Jpeg(34, 51));
        _posters.Save("dune", TestImages.Jpeg(34, 51));
        var tmdb = Tmdb(
            new() { [ArrivalId] = StubTmdb.Movie("Arrival", "2016-11-10", posterPath: "/new.jpg"), [DuneId] = StubTmdb.Movie("Dune", "2021-09-15") },
            path => path == "/t/p/w342/new.jpg" ? StubTmdb.Image(TestImages.Jpeg(30, 45)) : null);

        await Service(host, tmdb).FetchItemsAsync(["arrival", "dune"], null, CancellationToken.None);

        Assert.Equal((30, 45), Size("arrival"));
        Assert.Null(_posters.Find("dune"));
        Assert.False(File.Exists(_posters.PathOf("dune")));
        Assert.Equal([$"{PosterBase}/new.jpg"], tmdb.ImageRequests.Select(request => request.Uri.AbsoluteUri));
    }

    [Fact]
    public async Task Fetch_PublishesOneItemPostersChanged_NamingTheMoviesWhosePostersItSavedOrRemoved_AsItEnds()
    {
        var yesterday = DateTime.UtcNow.AddDays(-1);
        var host = SeedFetched(("m1", null, yesterday), ("m2", "/poster-2.jpg", yesterday), ("m3", null, yesterday), ("m4", "/poster-4.jpg", yesterday));
        _posters.Save("m2", TestImages.Jpeg(34, 51));
        _posters.Save("m4", TestImages.Jpeg(34, 51));
        var tmdb = Tmdb(
            new() { [1] = Movie(1), [2] = StubTmdb.Movie("Movie 2", "2020-01-01"), [3] = Movie(3), [4] = Movie(4) },
            path => path == "/t/p/w342/poster-1.jpg" ? StubTmdb.Image(TestImages.Jpeg(30, 45)) : null);
        var revision = _state.GetCurrentRevision();

        await Service(host, tmdb).FetchItemsAsync(["m1", "m2", "m3", "m4"], null, CancellationToken.None);

        // Movie 1's poster is saved, movie 2's removed, and movie 3's and movie 4's aren't found, movie 4 keeping its own.
        var posters = Assert.Single(Events(revision), e => e.EventType == "itemPostersChanged");
        Assert.Equal(["m1", "m2"], Assert.IsType<ItemPostersChangedPayload>(posters.Payload).ItemIds);
        Assert.Equal(posters, Events(revision).Last());
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(posters.Payload), "ItemPostersChangedPayload");
    }

    [Fact]
    public async Task AFetchThatChangesNoPoster_PublishesNoItemPostersChanged()
    {
        var host = SeedMovies(2);
        var tmdb = Tmdb(new() { [1] = Movie(1), [2] = StubTmdb.Movie("Movie 2", "2020-01-01") }, _ => null);
        var revision = _state.GetCurrentRevision();

        await Service(host, tmdb).FetchItemsAsync(["m1", "m2"], null, CancellationToken.None);
        await Service(host, tmdb).FetchDueMoviesAsync(null, CancellationToken.None);

        Assert.DoesNotContain(Events(revision), e => e.EventType == "itemPostersChanged");
    }

    [Fact]
    public async Task Fetch_ForAnotherTmdbIdThanBefore_RemovesThePosterBefore_WhileARefetchKeepsItWhenTheNewOneFails()
    {
        // Arrival was fetched as itself, and Dune's path named another movie when it was fetched, whose poster it has.
        var host = SeedLibrary(duneFetchedAs: 12);
        _posters.Save("arrival", TestImages.Jpeg(34, 51));
        _posters.Save("dune", TestImages.Jpeg(34, 51));
        var tmdb = Tmdb(Posters("/arrival-poster.jpg", "/dune-poster.jpg"), _ => new HttpResponseMessage(HttpStatusCode.NotFound));

        var result = await Service(host, tmdb).FetchItemsAsync(["arrival", "dune"], null, CancellationToken.None);

        Assert.Equal(new TmdbFetchResult(2, 2, 2, 2, 0, null), result);
        Assert.Equal((34, 51), Size("arrival"));
        Assert.Null(_posters.Find("dune"));
    }

    [Fact]
    public async Task Fetch_APosterTmdbDoesntFind_OrOneThatIsntAJpeg_FailsAlone()
    {
        var host = SeedMovies(3);
        var tmdb = Tmdb(
            new() { [1] = Movie(1), [2] = Movie(2), [3] = Movie(3) },
            path => path switch
            {
                "/t/p/w342/poster-2.jpg" => StubTmdb.Image(TestImages.Png(30, 45)),
                "/t/p/w342/poster-3.jpg" => StubTmdb.Image(TestImages.Jpeg(30, 45)),
                _ => new HttpResponseMessage(HttpStatusCode.NotFound)
            });

        var result = await Service(host, tmdb).FetchItemsAsync(["m1", "m2", "m3"], null, CancellationToken.None);

        Assert.Equal(new TmdbFetchResult(3, 3, 3, 3, 0, null), result);
        Assert.Equal([(string?)null, null, "m3"], new[] { "m1", "m2", "m3" }.Select(id => _posters.Find(id) == null ? null : id));
        var lines = TestLog.Lines(_dir);
        Assert.Contains(lines, line => line.EndsWith("TMDB fetch couldn't download a poster status=404.", StringComparison.Ordinal));
        Assert.Contains(lines, line => line.EndsWith("TMDB fetch couldn't keep a poster, which isn't a JPEG.", StringComparison.Ordinal));
        Assert.Contains(lines, line => line.EndsWith("TMDB fetch posters saved=1 failed=2 removed=0.", StringComparison.Ordinal));
    }

    [Theory]
    [InlineData(TmdbProblem.Unreachable)]
    [InlineData(TmdbProblem.RateLimited)]
    public async Task Fetch_StopsWhenPostersCantBeReached_OrTmdbLimitsThem_AfterWritingTheMovie(TmdbProblem problem)
    {
        var host = SeedMovies(2);
        var tmdb = Tmdb(
            new() { [1] = Movie(1), [2] = Movie(2) },
            _ => problem == TmdbProblem.Unreachable
                ? throw new HttpRequestException("No route to https://image.tmdb.org/t/p/w342/poster-1.jpg.")
                : new HttpResponseMessage(HttpStatusCode.TooManyRequests));

        var result = await Service(host, tmdb).FetchItemsAsync(["m1", "m2"], null, CancellationToken.None);

        Assert.Equal(new TmdbFetchResult(2, 1, 1, 1, 0, problem), result);
        Assert.Equal([1], tmdb.MovieIds);
        Assert.Equal(problem == TmdbProblem.RateLimited ? 3 : 1, tmdb.ImageRequests.Length);
        Assert.Equal("Movie 1", host.Session.ReadListedItem("m1")!.Metadata.Title);
        Assert.Contains(
            TestLog.Lines(_dir),
            line => line.Contains($"TMDB fetch stopped problem={TmdbMetadataService.ProblemName(problem)} request=poster", StringComparison.Ordinal));
    }

    [Fact]
    public async Task Refresh_DownloadsTheMissingPostersOfMoviesItDidntFetch_AndAsksTmdbForNoMovie()
    {
        var host = SeedFetched(
            ("kept", "/kept.jpg", DateTime.UtcNow.AddDays(-1)),
            ("missing", "/missing.jpg", DateTime.UtcNow.AddDays(-1)),
            ("none", null, DateTime.UtcNow.AddDays(-1)));
        _posters.Save("kept", TestImages.Jpeg(34, 51));
        var tmdb = Tmdb([], path => path == "/t/p/w342/missing.jpg" ? StubTmdb.Image(TestImages.Jpeg(30, 45)) : null);

        var result = await Service(host, tmdb).FetchDueMoviesAsync(null, CancellationToken.None);

        Assert.Equal(new TmdbFetchResult(0, 0, 0, 0, 0, null), result);
        Assert.Empty(tmdb.MovieIds);
        Assert.Equal([$"{PosterBase}/missing.jpg"], tmdb.ImageRequests.Select(request => request.Uri.AbsoluteUri));
        Assert.Equal((30, 45), Size("missing"));
        Assert.Equal((34, 51), Size("kept"));
    }

    [Fact]
    public async Task Refresh_WithoutAToken_DownloadsNoMissingPoster_AndSetsNoProblem()
    {
        _settings.SetTmdbToken(null);
        var host = SeedFetched(("missing", "/missing.jpg", DateTime.UtcNow.AddDays(-1)));
        var tmdb = Tmdb([], _ => StubTmdb.Image(TestImages.Jpeg(30, 45)));

        var result = await Service(host, tmdb).FetchDueMoviesAsync(null, CancellationToken.None);

        Assert.Equal(new TmdbFetchResult(0, 0, 0, 0, 0, null), result);
        Assert.Empty(tmdb.Sent);
        Assert.Null(_posters.Find("missing"));
    }

    [Fact]
    public async Task APosterWhoseFileCantBeWrittenOrDeleted_FailsAlone_KeepingTheOneBefore_AndTheRefreshGoesOn()
    {
        var yesterday = DateTime.UtcNow.AddDays(-1);
        var host = SeedFetched(("unwritable", "/unwritable.jpg", yesterday), ("saved", "/saved.jpg", yesterday));
        // A folder where the poster's file or its temporary file goes stands in for a file Windows holds open while serving it.
        _posters.Save("gone", TestImages.Jpeg(34, 51));
        File.Delete(_posters.PathOf("gone"));
        Directory.CreateDirectory(Path.Combine(_posters.PathOf("gone"), "held"));
        Directory.CreateDirectory(_posters.PathOf("unwritable") + ".tmp");
        var tmdb = Tmdb([], _ => StubTmdb.Image(TestImages.Jpeg(30, 45)));

        var result = await Service(host, tmdb).FetchDueMoviesAsync(null, CancellationToken.None);

        Assert.Null(result.Problem);
        Assert.Equal([$"{PosterBase}/unwritable.jpg", $"{PosterBase}/saved.jpg"], tmdb.ImageRequests.Select(request => request.Uri.AbsoluteUri));
        Assert.Equal(["gone", "saved"], _posters.List().Select(poster => poster.Key).Order(StringComparer.Ordinal));
        var lines = TestLog.Lines(_dir);
        Assert.Contains(lines, line => line.EndsWith("TMDB refresh stage couldn't save a poster.", StringComparison.Ordinal));
        Assert.Contains(lines, line => line.EndsWith("TMDB refresh stage couldn't remove a poster, which a later refresh tries again.", StringComparison.Ordinal));
        Assert.Contains(lines, line => line.EndsWith("TMDB refresh stage posters saved=1 failed=1 removed=0.", StringComparison.Ordinal));
    }

    [Fact]
    public async Task ACanceledFetch_StillPublishesThePostersItSaved_AndLogsThem()
    {
        var host = SeedMovies(2);
        using var cancel = new CancellationTokenSource();
        var tmdb = Tmdb(
            new() { [1] = Movie(1), [2] = Movie(2) },
            path =>
            {
                // The second poster's request, once the first is saved.
                if (path.EndsWith("/poster-2.jpg", StringComparison.Ordinal))
                {
                    cancel.Cancel();
                }

                return StubTmdb.Image(TestImages.Jpeg(30, 45));
            });
        var revision = _state.GetCurrentRevision();

        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => Service(host, tmdb).FetchItemsAsync(["m1", "m2"], null, cancel.Token));

        Assert.Equal([1, 2], tmdb.MovieIds);
        var posters = Assert.Single(Events(revision), e => e.EventType == "itemPostersChanged");
        Assert.Equal(["m1"], Assert.IsType<ItemPostersChangedPayload>(posters.Payload).ItemIds);
        Assert.Contains(TestLog.Lines(_dir), line => line.EndsWith("TMDB fetch posters saved=1 failed=0 removed=0.", StringComparison.Ordinal));
    }

    [Fact]
    public async Task Refresh_StopsDownloadingMissingPosters_AfterThreeServerErrorsInARow()
    {
        var host = SeedFetched([.. Enumerable.Range(1, 4).Select(id => ($"m{id}", (string?)$"/poster-{id}.jpg", DateTime.UtcNow.AddDays(-1)))]);
        var tmdb = Tmdb([], _ => new HttpResponseMessage(HttpStatusCode.BadGateway));

        var result = await Service(host, tmdb).FetchDueMoviesAsync(null, CancellationToken.None);

        Assert.Equal(TmdbProblem.Unreachable, result.Problem);
        Assert.Equal(3, tmdb.ImageRequests.Length);
        Assert.Empty(_posters.List());
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Refresh_RemovesThePostersOfItemsThatArentMoviesInEnabledSourcesOfMovies_OfMoviesWithoutAPosterPath_AndOlderThanSixMonths(bool token)
    {
        if (!token)
        {
            _settings.SetTmdbToken(null);
        }

        var recently = DateTime.UtcNow.AddDays(-1);
        CatalogSeed.Write(
            _dir,
            sources:
            [
                new SeedSource("movies", Path.Combine(_dir, "Movies"), Contents: SourceContents.Movies),
                new SeedSource("off", Path.Combine(_dir, "Off"), IsEnabled: false, Contents: SourceContents.Movies),
                new SeedSource("home", Path.Combine(_dir, "Home"))
            ],
            items:
            [
                Fetched("kept", "movies", "Kept {tmdb-1}/Kept.mkv", 1, "/kept.jpg", recently),
                Fetched("old", "movies", "Old {tmdb-2}/Old.mkv", 2, "/old.jpg", recently),
                Fetched("no-path", "movies", "No Path {tmdb-3}/No Path.mkv", 3, null, recently),
                Fetched("extra", "movies", "Kept {tmdb-1}/Extras/Extra.mkv", null, "/kept.jpg", recently),
                Fetched("off", "off", "Off {tmdb-4}/Off.mkv", 4, "/off.jpg", recently),
                Fetched("home", "home", "Clip {tmdb-5}.mp4", 5, "/home.jpg", recently)
            ]);
        var host = CatalogOpen.Host(_dir);
        foreach (var itemId in new[] { "kept", "old", "no-path", "extra", "off", "home", "gone" })
        {
            Directory.CreateDirectory(_posters.Folder);
            File.WriteAllBytes(_posters.PathOf(itemId), TestImages.Jpeg(34, 51));
        }

        File.SetLastWriteTimeUtc(_posters.PathOf("old"), DateTime.UtcNow.AddMonths(-6).AddDays(-1));
        File.SetLastWriteTimeUtc(_posters.PathOf("kept"), DateTime.UtcNow.AddMonths(-6).AddDays(1));
        var tmdb = Tmdb([], _ => null);

        await Service(host, tmdb).FetchDueMoviesAsync(null, CancellationToken.None);

        Assert.Equal(["kept"], _posters.List().Select(poster => poster.Key));
        Assert.Equal(["kept.jpg"], Directory.GetFiles(_posters.Folder).Select(Path.GetFileName));
        Assert.Empty(tmdb.Sent);
        var posters = Assert.IsType<ItemPostersChangedPayload>(Assert.Single(Events(0), e => e.EventType == "itemPostersChanged").Payload);
        Assert.Equal(["extra", "gone", "home", "no-path", "off", "old"], posters.ItemIds.Order(StringComparer.Ordinal));
        Assert.Contains(TestLog.Lines(_dir), line => line.EndsWith("TMDB refresh stage posters saved=0 failed=0 removed=6.", StringComparison.Ordinal));
    }

    [Fact]
    public async Task PosterLogLines_HoldNoTokenUrlIdPathOrTitle()
    {
        var host = SeedLibrary();
        var answers = new Queue<Func<HttpResponseMessage>>(
        [
            () => new HttpResponseMessage(HttpStatusCode.NotFound),
            () => StubTmdb.Image(TestImages.Png(30, 45)),
            () => throw new HttpRequestException("No route to https://image.tmdb.org/t/p/w342/arrival-poster.jpg.")
        ]);
        var tmdb = Tmdb(Posters("/arrival-poster.jpg", "/dune-poster.jpg"), _ => answers.Dequeue()());

        await Service(host, tmdb).FetchItemsAsync(["arrival", "dune"], null, CancellationToken.None);
        await Service(host, tmdb).FetchItemsAsync(["arrival"], null, CancellationToken.None);

        var text = string.Join("\n", TestLog.Lines(_dir));
        Assert.Contains("TMDB fetch couldn't download a poster status=404.", text, StringComparison.Ordinal);
        Assert.Contains("TMDB fetch stopped problem=unreachable request=poster.", text, StringComparison.Ordinal);
        foreach (var secret in new[]
                 {
                     TmdbTestSupport.Token, "tmdb.org", "/t/p/", "w342", "poster.jpg", "329865", "438631", "Arrival", "Dune", "arrival", "dune",
                     _posters.Folder
                 })
        {
            Assert.DoesNotContain(secret, text, StringComparison.OrdinalIgnoreCase);
        }
    }

    /// <summary>
    /// A source of movies holding Arrival, fetched as itself a day ago, and Dune, fetched a day ago as
    /// <paramref name="duneFetchedAs"/>, or never.
    /// </summary>
    private LibraryCatalogHost SeedLibrary(int? duneFetchedAs = null)
    {
        var yesterday = DateTime.UtcNow.AddDays(-1);
        CatalogSeed.Write(
            _dir,
            sources: [new SeedSource("movies", Path.Combine(_dir, "Movies"), Contents: SourceContents.Movies)],
            items:
            [
                new SeedItem("arrival", "/media/Movies/Arrival (2016) {tmdb-329865}/Arrival (2016).mkv")
                {
                    SourceId = "movies",
                    TmdbId = ArrivalId,
                    TmdbFetchedUtc = yesterday
                },
                new SeedItem("dune", "/media/Movies/Dune (2021) {tmdb-438631}/Dune (2021).mkv")
                {
                    SourceId = "movies",
                    TmdbId = duneFetchedAs,
                    TmdbFetchedUtc = duneFetchedAs == null ? null : yesterday
                }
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

    /// <summary>A source of movies holding the movies given, each fetched as itself, with TMDB ids from 1.</summary>
    private LibraryCatalogHost SeedFetched(params (string Id, string? PosterPath, DateTime FetchedUtc)[] movies)
    {
        CatalogSeed.Write(
            _dir,
            sources: [new SeedSource("movies", Path.Combine(_dir, "Movies"), Contents: SourceContents.Movies)],
            items: [.. movies.Select((movie, index) => Fetched(movie.Id, "movies", $"Movie {index + 1} {{tmdb-{index + 1}}}/Movie.mkv", index + 1, movie.PosterPath, movie.FetchedUtc))]);
        return CatalogOpen.Host(_dir);
    }

    private SeedItem Fetched(string id, string sourceId, string relativePath, int? tmdbId, string? posterPath, DateTime fetchedUtc) =>
        new(id, Path.Combine(_dir, sourceId, relativePath))
        {
            SourceId = sourceId,
            TmdbId = tmdbId,
            TmdbFetchedUtc = tmdbId == null ? null : fetchedUtc,
            TmdbPosterPath = posterPath
        };

    /// <summary>Arrival and Dune, with the poster paths given.</summary>
    private static Dictionary<int, JsonObject> Posters(string arrival, string dune) => new()
    {
        [ArrivalId] = StubTmdb.Movie("Arrival", "2016-11-10", posterPath: arrival),
        [DuneId] = StubTmdb.Movie("Dune", "2021-09-15", posterPath: dune)
    };

    private static JsonObject Movie(int id) => StubTmdb.Movie($"Movie {id}", "2020-01-01", posterPath: $"/poster-{id}.jpg");

    private static StubTmdb Tmdb(Dictionary<int, JsonObject> movies, Func<string, HttpResponseMessage?> images) =>
        StubTmdb.Movies(movies, path => images(path) ?? new HttpResponseMessage(HttpStatusCode.NotFound));

    private List<ServerEventEnvelope> Events(long after) => [.. _state.GetReplayAfter(after).Events];

    private TmdbMetadataService Service(LibraryCatalogHost host, StubTmdb tmdb) =>
        TmdbTestSupport.Service(host, _settings, _state, _log, tmdb, posters: _posters);

    private (int Width, int Height)? Size(string itemId) => _posters.Find(itemId) is { } poster ? (poster.Width, poster.Height) : null;
}
