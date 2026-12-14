using Microsoft.Extensions.Logging.Abstractions;
using System.Net;
using System.Text.Json.Nodes;
using ReelRoulette.Core.Library;
using ReelRoulette.Server.Contracts;
using ReelRoulette.Server.Hosting;
using ReelRoulette.Server.Services;
using Xunit;

namespace ReelRoulette.Core.Tests;

/// <summary>
/// The refresh's TMDB stage: which movies it fetches, that TMDB's problems end the stage and never the run, and that a
/// cancel keeps the movies already written. TMDB is a stub here: no test reaches the network.
/// </summary>
public sealed partial class RefreshPipelineServiceTests
{
    private static readonly DateTimeOffset TmdbNow = new(2026, 12, 8, 12, 0, 0, TimeSpan.Zero);

    [Fact]
    public async Task TmdbStage_FetchesAMovieNeverFetched_RenamedToAnotherIdOrEdition_OrFetchedOverSixMonthsAgo_AndNothingElse()
    {
        using var scope = new DataFolderScope();
        var yesterday = TmdbNow.UtcDateTime.AddDays(-1);
        SeedTmdbLibrary(
            scope,
            MovieItem(scope, "new", "New {tmdb-1}/New.mkv"),
            MovieItem(scope, "renamed-id", "Renamed {tmdb-2}/Renamed.mkv") with { TmdbId = 20, TmdbFetchedUtc = yesterday },
            MovieItem(scope, "renamed-edition", "Cut {tmdb-3}/Cut {edition-Extended}.mkv") with { TmdbId = 3, TmdbEdition = "Theatrical", TmdbFetchedUtc = yesterday },
            MovieItem(scope, "old", "Old {tmdb-4}/Old.mkv") with { TmdbId = 4, TmdbFetchedUtc = TmdbNow.UtcDateTime.AddMonths(-6).AddDays(-1) },
            MovieItem(scope, "recent", "Recent {tmdb-5}/Recent.mkv") with { TmdbId = 5, TmdbFetchedUtc = TmdbNow.UtcDateTime.AddMonths(-6).AddDays(1) },
            MovieItem(scope, "kept", "Kept {tmdb-6}/Kept {edition-Theatrical}.mkv") with { TmdbId = 6, TmdbEdition = "Theatrical", TmdbFetchedUtc = yesterday },
            MovieItem(scope, "extra", "New {tmdb-1}/Extras/Behind the scenes.mkv"),
            HomeItem(scope, "home", "Clip {tmdb-7}.mp4"));
        var tmdb = StubTmdb.Movies(new Dictionary<int, JsonObject>
        {
            [1] = StubTmdb.Movie("New", "2020-01-01"),
            [2] = StubTmdb.Movie("Renamed", "2020-01-02"),
            [3] = StubTmdb.Movie("Cut", "2020-01-03"),
            [4] = StubTmdb.Movie("Old", "2020-01-04")
        });
        var refresh = TmdbRefresh(scope, tmdb);

        Assert.True(refresh.TryStartManual().Accepted);
        var final = await TestWait.ForRefreshToCompleteAsync(refresh);

        Assert.False(final.Failed);
        Assert.Equal([1, 2, 3, 4], tmdb.MovieIds);
        Assert.Equal((4, 4, 4, 0, (string?)null, true, 100), TmdbCounts(final));
        AssertMatchesRefreshStatusSchema(final);
        var session = CatalogOpen.Host(scope.RootPath).Session;
        Assert.Equal(
            [
                ("new", 1, null), ("renamed-id", 2, null), ("renamed-edition", 3, "Extended"), ("old", 4, null), ("recent", 5, null),
                ("kept", 6, "Theatrical"), ("extra", 0, null)
            ],
            session.ReadTmdbItems().Select(item => (item.Id, item.TmdbId ?? 0, item.TmdbEdition)));
        Assert.Equal("Cut", session.ReadListedItem("renamed-edition")!.Metadata.Title);
        Assert.Null(session.ReadListedItem("extra")!.Metadata.Title);
        Assert.Null(session.ReadListedItem("home")!.Metadata.Title);
        Assert.Contains(
            TestLog.Lines(scope.RootPath),
            line => line.Contains("TMDB refresh stage total=4 fetched=4 changed=4 failed=0 elapsedMs=", StringComparison.Ordinal));
    }

    [Theory]
    [InlineData(TmdbProblem.NoToken)]
    [InlineData(TmdbProblem.TokenRefused)]
    [InlineData(TmdbProblem.Unreachable)]
    [InlineData(TmdbProblem.RateLimited)]
    public async Task TmdbStage_StoppedByAProblem_LeavesTheMoviesForTheNextRefresh_AndTheRunGoesOn(TmdbProblem problem)
    {
        using var scope = new DataFolderScope();
        SeedTmdbLibrary(scope, MovieItem(scope, "a", "A {tmdb-1}/A.mkv"), MovieItem(scope, "b", "B {tmdb-2}/B.mkv"));
        var tmdb = problem switch
        {
            TmdbProblem.TokenRefused => StubTmdb.Always(HttpStatusCode.Unauthorized),
            TmdbProblem.RateLimited => StubTmdb.Always(HttpStatusCode.TooManyRequests),
            TmdbProblem.Unreachable => new StubTmdb((_, _) => throw new HttpRequestException("Down.")),
            _ => new StubTmdb()
        };
        var refresh = TmdbRefresh(scope, tmdb, token: problem != TmdbProblem.NoToken);

        Assert.True(refresh.TryStartManual().Accepted);
        var final = await TestWait.ForRefreshToCompleteAsync(refresh);

        Assert.False(final.Failed);
        Assert.True(final.Stages.ThumbnailGeneration.IsComplete);
        Assert.Equal((0, 2, 0, 0, TmdbMetadataService.ProblemName(problem), true, 100), TmdbCounts(final));
        AssertMatchesRefreshStatusSchema(final);
        Assert.All(CatalogOpen.Host(scope.RootPath).Session.ReadTmdbItems(), item => Assert.Null(item.TmdbId));
    }

    [Fact]
    public async Task TmdbStage_CountsAMovieTmdbDoesntFind_AsFailed_AndGoesOn()
    {
        using var scope = new DataFolderScope();
        SeedTmdbLibrary(scope, MovieItem(scope, "a", "A {tmdb-1}/A.mkv"), MovieItem(scope, "b", "B {tmdb-2}/B.mkv"));
        var tmdb = StubTmdb.Movies(new Dictionary<int, JsonObject> { [2] = StubTmdb.Movie("B", "2020-01-01") });
        var refresh = TmdbRefresh(scope, tmdb);

        Assert.True(refresh.TryStartManual().Accepted);
        var final = await TestWait.ForRefreshToCompleteAsync(refresh);

        Assert.False(final.Failed);
        Assert.Equal((2, 2, 1, 1, (string?)null, true, 100), TmdbCounts(final));
        Assert.Equal([null, 2], CatalogOpen.Host(scope.RootPath).Session.ReadTmdbItems().Select(item => item.TmdbId));
    }

    [Fact]
    public async Task TmdbStage_CountsAMovieTheCatalogWontWrite_AsFailed_LogsItsErrorByType_AndTheRunGoesOn()
    {
        using var scope = new DataFolderScope();
        SeedTmdbLibrary(scope, MovieItem(scope, "a", "A {tmdb-1}/A.mkv"), MovieItem(scope, "b", "B {tmdb-2}/B.mkv"));
        // The catalog refuses movie a's write, as one that stays busy past its wait does.
        ExecuteSql(
            Path.Combine(scope.RootPath, LibraryCatalogStore.DatabaseFileName),
            "CREATE TRIGGER refuse_a BEFORE UPDATE OF tmdb_id ON items WHEN NEW.id = 'a' BEGIN SELECT RAISE(ABORT, 'refused'); END;");
        var tmdb = StubTmdb.Movies(new Dictionary<int, JsonObject>
        {
            [1] = StubTmdb.Movie("A", "2020-01-01", genres: ["Drama"]),
            [2] = StubTmdb.Movie("B", "2020-01-02")
        });
        var refresh = TmdbRefresh(scope, tmdb);

        Assert.True(refresh.TryStartManual().Accepted);
        var final = await TestWait.ForRefreshToCompleteAsync(refresh);

        Assert.False(final.Failed);
        Assert.True(final.Stages.ThumbnailGeneration.IsComplete);
        Assert.Equal((2, 2, 1, 1, (string?)null, true, 100), TmdbCounts(final));
        var session = CatalogOpen.Host(scope.RootPath).Session;
        // Movie a's whole write went back, its title and tags too, so the next refresh fetches it again.
        Assert.Equal([null, 2], session.ReadTmdbItems().Select(item => item.TmdbId));
        Assert.Null(session.ReadListedItem("a")!.Metadata.Title);
        Assert.Empty(session.ReadListedItem("a")!.TagIds);
        var entry = Assert.Single(TestLog.Entries(scope.RootPath), entry => entry.Msg.StartsWith("TMDB refresh stage couldn't write", StringComparison.Ordinal));
        Assert.Equal("SqliteException", entry.Data!["error"]!["type"]!.GetValue<string>());
        Assert.DoesNotContain("refused", entry.Data!.ToJsonString(), StringComparison.Ordinal);
    }

    [Fact]
    public async Task TmdbStage_Canceled_StopsFetching_AndKeepsTheMoviesItWrote()
    {
        using var scope = new DataFolderScope();
        SeedTmdbLibrary(
            scope,
            MovieItem(scope, "a", "A {tmdb-1}/A.mkv"),
            MovieItem(scope, "b", "B {tmdb-2}/B.mkv"),
            MovieItem(scope, "c", "C {tmdb-3}/C.mkv"));
        var secondAsked = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var tmdb = new StubTmdb(async (request, cancellationToken) =>
        {
            if (request.RequestUri!.AbsolutePath.EndsWith("/1", StringComparison.Ordinal))
            {
                return StubTmdb.Json(HttpStatusCode.OK, StubTmdb.Movie("A", "2020-01-01"));
            }

            secondAsked.TrySetResult();
            await Task.Delay(Timeout.Infinite, cancellationToken);
            throw new InvalidOperationException("Not reached.");
        });
        var refresh = TmdbRefresh(scope, tmdb);

        Assert.True(refresh.TryStartManual().Accepted);
        await secondAsked.Task.WaitAsync(TestWait.Limit);
        refresh.CancelRunsForShutdown();
        var final = await TestWait.ForRefreshToStopAsync(refresh);

        Assert.False(final.Failed);
        Assert.Null(final.CompletedUtc);
        Assert.Equal([1, 2], tmdb.MovieIds);
        Assert.Equal([1, null, null], CatalogOpen.Host(scope.RootPath).Session.ReadTmdbItems().Select(item => item.TmdbId));
    }

    [Fact]
    public async Task TmdbStage_PublishesItsStartFirst_ThenItsCount_OneProgressEventPerInterval_AndItsCompletion()
    {
        using var scope = new DataFolderScope();
        SeedTmdbLibrary(scope, [.. Enumerable.Range(1, 4).Select(id => MovieItem(scope, $"m{id}", $"M {{tmdb-{id}}}/M.mkv"))]);
        var clock = new TestClock(TmdbNow);
        var tmdb = new StubTmdb((_, _) =>
        {
            // Each answer takes a quarter of the interval, so the four movies take one whole interval.
            clock.Advance(TimeSpan.FromMilliseconds(125));
            return Task.FromResult(StubTmdb.Json(HttpStatusCode.OK, StubTmdb.Movie("M", "2020-01-01")));
        });
        var state = new ServerStateService();
        var refresh = TmdbRefresh(scope, tmdb, state: state);
        refresh.SetProgressClock(() => clock.GetUtcNow());

        Assert.True(refresh.TryStartManual().Accepted);
        await TestWait.ForRefreshToCompleteAsync(refresh);

        var events = PublishedRefreshStatuses(state).Where(status => status.CurrentStage == "tmdbMetadata").ToList();
        Assert.Equal((0, 0, 0, false), Counts(events[0]));
        Assert.Equal((0, 0, 4, false), Counts(events[1]));
        // The fourth movie's answer ends the interval the count started.
        Assert.Equal([(4, 100, 4, false), (4, 100, 4, true)], events.Skip(2).Select(Counts));

        static (int Processed, int Percent, int Total, bool IsComplete) Counts(RefreshStatusSnapshot status) =>
            (status.Stages.TmdbMetadata.Processed, status.Stages.TmdbMetadata.Percent, status.Stages.TmdbMetadata.Total, status.Stages.TmdbMetadata.IsComplete);
    }

    /// <summary>The TMDB stage's counts: processed, total, changed, failed, its problem, whether it's complete, and its percent.</summary>
    private static (int Processed, int Total, int Changed, int Failed, string? Problem, bool IsComplete, int Percent) TmdbCounts(RefreshStatusSnapshot status)
    {
        var stage = status.Stages.TmdbMetadata;
        return (stage.Processed, stage.Total, stage.Changed, stage.Failed, stage.Problem, stage.IsComplete, stage.Percent);
    }

    /// <summary>
    /// A refresh of the library in <paramref name="scope"/>, reaching <paramref name="tmdb"/> with the test token unless
    /// <paramref name="token"/> is false, at <see cref="TmdbNow"/>, with ffmpeg and ffprobe missing.
    /// </summary>
    private static RefreshPipelineService TmdbRefresh(DataFolderScope scope, StubTmdb tmdb, bool token = true, ServerStateService? state = null)
    {
        state ??= new ServerStateService();
        var log = new ServerLogService(scope.RootPath);
        var settings = new CoreSettingsService(new ServerRuntimeOptions(), log, scope.RootPath);
        if (token)
        {
            settings.SetTmdbToken(TmdbTestSupport.Token);
        }

        var host = CatalogOpen.Host(scope.RootPath);
        var refresh = new RefreshPipelineService(
            state,
            TestLog.Logger<RefreshPipelineService>(scope.RootPath),
            settings,
            host,
            log,
            TmdbTestSupport.Service(host, settings, state, log, tmdb, new TestClock(TmdbNow)),
            new VideoProbeService(NullLogger<VideoProbeService>.Instance),
            scope.RootPath);
        refresh.SetMediaToolsAvailable(ffmpeg: false, ffprobe: false);
        return refresh;
    }

    /// <summary>A source of movies, <c>Movies</c>, and a source of any files, <c>Home</c>, holding the items, each file on disk.</summary>
    private static void SeedTmdbLibrary(DataFolderScope scope, params SeedItem[] items)
    {
        foreach (var item in items)
        {
            Directory.CreateDirectory(Path.GetDirectoryName(item.FullPath)!);
            File.WriteAllText(item.FullPath, item.Id);
        }

        CatalogSeed.Write(
            scope.RootPath,
            sources:
            [
                new SeedSource("movies", TmdbSourceRoot(scope, "Movies"), Contents: SourceContents.Movies, MediaTypes: SourceMediaTypes.Videos),
                new SeedSource("home", TmdbSourceRoot(scope, "Home"))
            ],
            items: items);
    }

    private static string TmdbSourceRoot(DataFolderScope scope, string name) => Path.Combine(scope.RootPath, "media", name);

    private static SeedItem MovieItem(DataFolderScope scope, string id, string relativePath) => SourceItem(scope, "movies", "Movies", id, relativePath);

    private static SeedItem HomeItem(DataFolderScope scope, string id, string relativePath) => SourceItem(scope, "home", "Home", id, relativePath);

    private static SeedItem SourceItem(DataFolderScope scope, string sourceId, string folder, string id, string relativePath)
    {
        var relative = Path.Combine(relativePath.Split('/'));
        return new SeedItem(id, Path.Combine(TmdbSourceRoot(scope, folder), relative))
        {
            SourceId = sourceId,
            RelativePath = relative
        };
    }
}
