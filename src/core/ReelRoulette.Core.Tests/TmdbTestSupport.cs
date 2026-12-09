using System.Collections.Concurrent;
using System.Net;
using System.Text;
using System.Text.Json.Nodes;
using ReelRoulette.Server.Services;

namespace ReelRoulette.Core.Tests;

/// <summary>
/// TMDB as tests reach it: never the network, but a stub that answers each request as the test says and keeps what it
/// was sent. Without answers, it fails any request, so a test that expects none notices one.
/// </summary>
internal sealed class StubTmdb : HttpMessageHandler, IHttpClientFactory
{
    private readonly Func<HttpRequestMessage, CancellationToken, Task<HttpResponseMessage>> _answer;

    public StubTmdb(Func<HttpRequestMessage, CancellationToken, Task<HttpResponseMessage>>? answer = null)
    {
        _answer = answer ?? ((request, _) => throw new InvalidOperationException("The test expected no TMDB request."));
    }

    /// <summary>Answers each movie by its id from <paramref name="movies"/>, 404 for any other, and 200 for the token's check.</summary>
    public static StubTmdb Movies(IReadOnlyDictionary<int, JsonObject> movies) => new((request, _) =>
    {
        if (request.RequestUri!.AbsolutePath.EndsWith("/authentication", StringComparison.Ordinal))
        {
            return Task.FromResult(Json(HttpStatusCode.OK, new JsonObject { ["success"] = true, ["status_code"] = 1 }));
        }

        var id = int.Parse(request.RequestUri.Segments[^1], System.Globalization.CultureInfo.InvariantCulture);
        return Task.FromResult(movies.TryGetValue(id, out var movie)
            ? Json(HttpStatusCode.OK, movie)
            : Json(HttpStatusCode.NotFound, new JsonObject { ["success"] = false, ["status_code"] = 34 }));
    });

    /// <summary>Answers every request with <paramref name="status"/>.</summary>
    public static StubTmdb Always(HttpStatusCode status) => new((_, _) => Task.FromResult(Json(status, new JsonObject { ["success"] = false })));

    /// <summary>Every request it was sent, in order.</summary>
    public ConcurrentQueue<SentRequest> Sent { get; } = new();

    /// <summary>The movie ids it was asked for, in order.</summary>
    public int[] MovieIds => Sent
        .Where(request => request.Uri.AbsolutePath.Contains("/movie/", StringComparison.Ordinal))
        .Select(request => int.Parse(request.Uri.Segments[^1], System.Globalization.CultureInfo.InvariantCulture))
        .ToArray();

    public HttpClient CreateClient(string name) => new(this, disposeHandler: false);

    protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
    {
        Sent.Enqueue(new SentRequest(
            request.Method,
            request.RequestUri!,
            request.Headers.Authorization?.ToString(),
            request.Headers.UserAgent.ToString()));
        return _answer(request, cancellationToken);
    }

    public static HttpResponseMessage Json(HttpStatusCode status, JsonNode body) => new(status)
    {
        Content = new StringContent(body.ToJsonString(), Encoding.UTF8, "application/json")
    };

    /// <summary>TMDB's answer for a movie, with its credits, as <c>append_to_response=credits</c> adds them.</summary>
    public static JsonObject Movie(
        string? title,
        string? releaseDate,
        string[]? genres = null,
        string[]? directors = null,
        string? collection = null,
        string? posterPath = null)
    {
        var crew = new JsonArray();
        foreach (var director in directors ?? [])
        {
            crew.Add(new JsonObject { ["name"] = director, ["job"] = "Director", ["department"] = "Directing" });
        }

        crew.Add(new JsonObject { ["name"] = "Someone Else", ["job"] = "Producer", ["department"] = "Production" });
        var movie = new JsonObject
        {
            ["title"] = title,
            ["release_date"] = releaseDate,
            ["genres"] = new JsonArray([.. (genres ?? []).Select((name, index) => (JsonNode)new JsonObject { ["id"] = index + 1, ["name"] = name })]),
            ["belongs_to_collection"] = collection == null ? null : new JsonObject { ["id"] = 10, ["name"] = collection },
            ["poster_path"] = posterPath,
            ["credits"] = new JsonObject { ["cast"] = new JsonArray(), ["crew"] = crew }
        };
        return movie;
    }
}

/// <summary>A request the stub was sent: its method, its URL, and its authorization and user agent headers.</summary>
internal sealed record SentRequest(HttpMethod Method, Uri Uri, string? Authorization, string UserAgent);

internal static class TmdbTestSupport
{
    /// <summary>The token tests save, which no log line or answer may hold.</summary>
    public const string Token = "test-read-access-token-5f3c2a";

    /// <summary>
    /// The TMDB service over <paramref name="host"/>'s catalog, reaching <paramref name="tmdb"/>, a stub that fails any
    /// request without one, through <paramref name="client"/> when a test sets its time limit, and waiting out no rate
    /// limit.
    /// </summary>
    public static TmdbMetadataService Service(
        LibraryCatalogHost host,
        CoreSettingsService settings,
        ServerStateService state,
        ServerLogService log,
        StubTmdb? tmdb = null,
        TimeProvider? time = null,
        TmdbClient? client = null)
    {
        return new TmdbMetadataService(
            host,
            settings,
            client ?? new TmdbClient(tmdb ?? new StubTmdb()),
            state,
            new LibraryOperationsService(host, log),
            log,
            time ?? TimeProvider.System)
        {
            Delay = (_, cancellationToken) => Task.Delay(0, cancellationToken)
        };
    }
}
