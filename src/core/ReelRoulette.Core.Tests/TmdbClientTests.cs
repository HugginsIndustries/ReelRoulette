using System.Net;
using System.Text.Json.Nodes;
using ReelRoulette.Core.Library;
using ReelRoulette.Server.Services;
using Xunit;

namespace ReelRoulette.Core.Tests;

/// <summary>
/// TMDB's requests as the server sends them, its answers as outcomes, and what a movie takes from an answer and its path.
/// TMDB is a stub here: no test reaches the network.
/// </summary>
public sealed class TmdbClientTests
{
    private static readonly TmdbMovieReference Arrival = new(329865, "Theatrical");

    [Fact]
    public async Task GetMovie_AsksForTheMovieAndItsCreditsInEnglish_WithTheTokenOnlyInItsHeader()
    {
        var tmdb = StubTmdb.Movies(new Dictionary<int, JsonObject> { [329865] = StubTmdb.Movie("Arrival", "2016-11-10") });

        var answer = await new TmdbClient(tmdb).GetMovieAsync(329865, TmdbTestSupport.Token, CancellationToken.None);

        Assert.Equal(TmdbAnswerKind.Found, answer.Answer.Kind);
        var sent = Assert.Single(tmdb.Sent);
        Assert.Equal(HttpMethod.Get, sent.Method);
        Assert.Equal("https://api.themoviedb.org/3/movie/329865?append_to_response=credits&language=en-US", sent.Uri.AbsoluteUri);
        Assert.Equal($"Bearer {TmdbTestSupport.Token}", sent.Authorization);
        Assert.StartsWith("ReelRoulette/", sent.UserAgent, StringComparison.Ordinal);
        Assert.DoesNotContain(TmdbTestSupport.Token, sent.Uri.AbsoluteUri, StringComparison.Ordinal);
    }

    [Fact]
    public async Task CheckToken_AsksTmdbsAuthentication()
    {
        var tmdb = StubTmdb.Movies(new Dictionary<int, JsonObject>());

        var answer = await new TmdbClient(tmdb).CheckTokenAsync(TmdbTestSupport.Token, CancellationToken.None);

        Assert.Equal(TmdbAnswerKind.Found, answer.Kind);
        var sent = Assert.Single(tmdb.Sent);
        Assert.Equal("https://api.themoviedb.org/3/authentication", sent.Uri.AbsoluteUri);
        Assert.Equal($"Bearer {TmdbTestSupport.Token}", sent.Authorization);
    }

    [Theory]
    [InlineData(HttpStatusCode.NotFound, TmdbAnswerKind.NotFound)]
    [InlineData(HttpStatusCode.Unauthorized, TmdbAnswerKind.Refused)]
    [InlineData(HttpStatusCode.TooManyRequests, TmdbAnswerKind.RateLimited)]
    [InlineData(HttpStatusCode.InternalServerError, TmdbAnswerKind.ServerError)]
    [InlineData(HttpStatusCode.BadGateway, TmdbAnswerKind.ServerError)]
    [InlineData(HttpStatusCode.ServiceUnavailable, TmdbAnswerKind.ServerError)]
    [InlineData(HttpStatusCode.GatewayTimeout, TmdbAnswerKind.ServerError)]
    [InlineData(HttpStatusCode.BadRequest, TmdbAnswerKind.Failed)]
    [InlineData(HttpStatusCode.Forbidden, TmdbAnswerKind.Failed)]
    public async Task GetMovie_AnswersTmdbsStatusAsItsOutcome(HttpStatusCode status, TmdbAnswerKind kind)
    {
        var answer = await new TmdbClient(StubTmdb.Always(status)).GetMovieAsync(1, TmdbTestSupport.Token, CancellationToken.None);

        Assert.Equal(new TmdbAnswer(kind, (int)status), answer.Answer);
        Assert.Null(answer.Details);
    }

    [Fact]
    public async Task GetMovie_CountsAnAnswerItCantRead_AsFailed()
    {
        var tmdb = new StubTmdb((_, _) => Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
        {
            Content = new StringContent("{\"title\": [1, 2]}", System.Text.Encoding.UTF8, "application/json")
        }));

        var answer = await new TmdbClient(tmdb).GetMovieAsync(1, TmdbTestSupport.Token, CancellationToken.None);

        Assert.Equal(new TmdbAnswer(TmdbAnswerKind.Failed, 200), answer.Answer);
    }

    [Fact]
    public async Task GetMovie_WithoutAConnection_IsUnreachable_WithItsError()
    {
        var error = new HttpRequestException("No route.", new System.Net.Sockets.SocketException(113));
        var tmdb = new StubTmdb((_, _) => throw error);

        var answer = await new TmdbClient(tmdb).GetMovieAsync(1, TmdbTestSupport.Token, CancellationToken.None);

        Assert.Equal(new TmdbAnswer(TmdbAnswerKind.Unreachable, null, Error: error), answer.Answer);
    }

    [Fact]
    public async Task GetMovie_PastItsTimeLimit_IsUnreachable_WhileTheCallersCancelThrows()
    {
        var tmdb = new StubTmdb(async (_, cancellationToken) =>
        {
            await Task.Delay(Timeout.Infinite, cancellationToken);
            throw new InvalidOperationException("Not reached.");
        });
        var client = new TmdbClient(tmdb) { RequestTimeout = TimeSpan.FromMilliseconds(50) };

        var answer = await client.GetMovieAsync(1, TmdbTestSupport.Token, CancellationToken.None);

        Assert.Equal(new TmdbAnswer(TmdbAnswerKind.Unreachable, null, TimedOut: true), answer.Answer);
        client.RequestTimeout = TestWait.Limit;
        using var cancel = new CancellationTokenSource(TimeSpan.FromMilliseconds(50));
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => client.GetMovieAsync(1, TmdbTestSupport.Token, cancel.Token));
    }

    [Fact]
    public async Task Map_TakesTheTitle_TheReleaseDate_TheGenres_TheDirectors_TheCollection_ThePoster_AndThePathsEdition()
    {
        var details = await Details(StubTmdb.Movie(
            "Dune: Part Two",
            "2024-02-27",
            genres: ["Science Fiction", "Adventure"],
            directors: ["Denis Villeneuve"],
            collection: "Dune Collection",
            posterPath: "/poster.jpg"));

        var movie = TmdbMovieMapping.Map(details, Arrival);

        Assert.Equal((329865, "Theatrical", "/poster.jpg"), (movie.TmdbId, movie.Edition, movie.PosterPath));
        Assert.Equal(new ItemMetadata { Title = "Dune: Part Two", ReleaseDate = new DateOnly(2024, 2, 27) }, movie.Metadata);
        Assert.Equal(
            [
                ("Genre", "Science Fiction|Adventure"),
                ("Director", "Denis Villeneuve"),
                ("Collection", "Dune Collection"),
                ("Edition", "Theatrical")
            ],
            movie.Tags.Select(group => (group.Category, string.Join("|", group.Names))));
    }

    [Theory]
    [InlineData("/1E5baAaEse26fej7uHcjOgEE2t2.jpg", "/1E5baAaEse26fej7uHcjOgEE2t2.jpg")]
    [InlineData("/a_b-c.png", "/a_b-c.png")]
    [InlineData("1E5baAaEse26fej7uHcjOgEE2t2.jpg", null)]
    [InlineData("/../poster.jpg", null)]
    [InlineData("/..", null)]
    [InlineData("/sub/poster.jpg", null)]
    [InlineData("/poster.jpg?size=original", null)]
    [InlineData("/poster.jpg\n", null)]
    [InlineData("https://example.com/poster.jpg", null)]
    [InlineData("/", null)]
    [InlineData(" ", null)]
    public async Task Map_KeepsAPosterPathOnlyWhenItsASlashAndAFileName(string posterPath, string? kept)
    {
        var movie = TmdbMovieMapping.Map(await Details(StubTmdb.Movie("Arrival", "2016-11-10", posterPath: posterPath)), Arrival);

        Assert.Equal(kept, movie.PosterPath);
    }

    [Fact]
    public async Task Map_TakesEveryDirector_AndNoOtherCrew()
    {
        var details = await Details(StubTmdb.Movie("Everything Everywhere All at Once", "2022-03-24", directors: ["Daniel Kwan", "Daniel Scheinert"]));

        var movie = TmdbMovieMapping.Map(details, Arrival);

        Assert.Equal(["Daniel Kwan", "Daniel Scheinert"], movie.Tags.Single(group => group.Category == "Director").Names);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("   ")]
    public async Task Map_ClearsATitleTmdbLeavesNullOrBlank(string? title)
    {
        var movie = TmdbMovieMapping.Map(await Details(StubTmdb.Movie(title, "2016-11-10")), Arrival);

        Assert.Null(movie.Metadata.Title);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("2016")]
    [InlineData("2016-13-40")]
    [InlineData("10/11/2016")]
    public async Task Map_ClearsAReleaseDateThatIsntADay(string? releaseDate)
    {
        var movie = TmdbMovieMapping.Map(await Details(StubTmdb.Movie("Arrival", releaseDate)), Arrival);

        Assert.Null(movie.Metadata.ReleaseDate);
    }

    [Fact]
    public async Task Map_OfAnAnswerMissingItsFields_ClearsEveryValue_AndAPathWithoutAnEditionGivesNone()
    {
        var details = await Details(new JsonObject
        {
            ["genres"] = new JsonArray(new JsonObject { ["id"] = 1, ["name"] = null }, new JsonObject { ["id"] = 2, ["name"] = " " }),
            ["belongs_to_collection"] = null
        });

        var movie = TmdbMovieMapping.Map(details, new TmdbMovieReference(1, null));

        Assert.Equal((ItemMetadata.None, (string?)null, (string?)null), (movie.Metadata, movie.Edition, movie.PosterPath));
        Assert.Equal(["Genre", "Director", "Collection", "Edition"], movie.Tags.Select(group => group.Category));
        Assert.All(movie.Tags, group => Assert.Empty(group.Names));
    }

    [Fact]
    public async Task Map_TrimsEveryName_AndTheTitle()
    {
        var details = await Details(StubTmdb.Movie(" Arrival ", "2016-11-10", genres: [" Drama "], directors: [" Denis Villeneuve "], collection: " Dune Collection "));

        var movie = TmdbMovieMapping.Map(details, Arrival);

        Assert.Equal("Arrival", movie.Metadata.Title);
        Assert.Equal(["Drama", "Denis Villeneuve", "Dune Collection", "Theatrical"], movie.Tags.SelectMany(group => group.Names));
    }

    /// <summary>The details the client reads from <paramref name="answer"/>, as TMDB would send it.</summary>
    private static async Task<TmdbMovieDetails> Details(JsonObject answer)
    {
        var tmdb = new StubTmdb((_, _) => Task.FromResult(StubTmdb.Json(HttpStatusCode.OK, answer)));
        var read = await new TmdbClient(tmdb).GetMovieAsync(1, TmdbTestSupport.Token, CancellationToken.None);
        Assert.Equal(TmdbAnswerKind.Found, read.Answer.Kind);
        return read.Details!;
    }
}
