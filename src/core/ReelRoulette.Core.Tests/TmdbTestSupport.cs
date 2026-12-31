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

    /// <summary>
    /// Answers each movie by its id from <paramref name="movies"/>, 404 for any other, and 200 for the token's check, and
    /// each image by its path, such as <c>/t/p/w342/arrival.jpg</c>, with <paramref name="images"/>, or 404 without it.
    /// </summary>
    public static StubTmdb Movies(IReadOnlyDictionary<int, JsonObject> movies, Func<string, HttpResponseMessage>? images = null) => new((request, _) =>
    {
        if (request.RequestUri!.Host == ImageHost)
        {
            return Task.FromResult(images?.Invoke(request.RequestUri.AbsolutePath) ?? new HttpResponseMessage(HttpStatusCode.NotFound));
        }

        if (request.RequestUri.AbsolutePath.EndsWith("/authentication", StringComparison.Ordinal))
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

    /// <summary>TMDB's image host.</summary>
    public const string ImageHost = "image.tmdb.org";

    /// <summary>A 200 answering an image with <paramref name="bytes"/>.</summary>
    public static HttpResponseMessage Image(byte[] bytes) => new(HttpStatusCode.OK)
    {
        Content = new ByteArrayContent(bytes) { Headers = { ContentType = new System.Net.Http.Headers.MediaTypeHeaderValue("image/jpeg") } }
    };

    /// <summary>Every request it was sent, in order.</summary>
    public ConcurrentQueue<SentRequest> Sent { get; } = new();

    /// <summary>The movie ids it was asked for, in order.</summary>
    public int[] MovieIds => Sent
        .Where(request => request.Uri.AbsolutePath.Contains("/movie/", StringComparison.Ordinal))
        .Select(request => int.Parse(request.Uri.Segments[^1], System.Globalization.CultureInfo.InvariantCulture))
        .ToArray();

    /// <summary>The image requests it was sent, in order.</summary>
    public SentRequest[] ImageRequests => [.. Sent.Where(request => request.Uri.Host == ImageHost)];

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

/// <summary>Images for tests, encoded by SkiaSharp as the server decodes them.</summary>
internal static class TestImages
{
    /// <summary>A JPEG of the size given, filled with <paramref name="shade"/>, so two of one size can differ.</summary>
    public static byte[] Jpeg(int width, int height, byte shade = 128) => Encode(width, height, shade, SkiaSharp.SKEncodedImageFormat.Jpeg);

    public static byte[] Png(int width, int height) => Encode(width, height, 128, SkiaSharp.SKEncodedImageFormat.Png);

    private static byte[] Encode(int width, int height, byte shade, SkiaSharp.SKEncodedImageFormat format)
    {
        using var bitmap = new SkiaSharp.SKBitmap(width, height);
        bitmap.Erase(new SkiaSharp.SKColor(shade, shade, shade));
        using var image = SkiaSharp.SKImage.FromBitmap(bitmap);
        using var data = image.Encode(format, 90);
        return data.ToArray();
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
    /// request without one, through <paramref name="client"/> when a test sets its time limit, keeping posters in
    /// <paramref name="posters"/>, or else in the thumbnails folder of the catalog's data folder, waiting out no rate
    /// limit, and logging to the <c>last.log</c> in <paramref name="logDirectory"/>.
    /// </summary>
    public static TmdbMetadataService Service(
        LibraryCatalogHost host,
        CoreSettingsService settings,
        ServerStateService state,
        string logDirectory,
        StubTmdb? tmdb = null,
        TimeProvider? time = null,
        TmdbClient? client = null,
        MoviePosterStore? posters = null)
    {
        return new TmdbMetadataService(
            host,
            settings,
            client ?? new TmdbClient(tmdb ?? new StubTmdb()),
            posters ?? new MoviePosterStore(LibraryCatalogHost.LocalThumbnailDirectory(host.DataDirectory)),
            state,
            new LibraryOperationsService(host, TestLog.Logger<LibraryOperationsService>(logDirectory)),
            TestLog.Logger<TmdbMetadataService>(logDirectory),
            time ?? TimeProvider.System)
        {
            Delay = (_, cancellationToken) => Task.Delay(0, cancellationToken)
        };
    }
}
