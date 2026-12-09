using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using ReelRoulette.Server.Contracts;

namespace ReelRoulette.Server.Services;

/// <summary>
/// TMDB's API, as the server reaches it to fetch movies' metadata, through the <c>tmdb</c> client that
/// <c>AddHttpClient</c> registers without its loggers, so no log holds a request's URL. Each request carries the server
/// owner's API Read Access Token as <c>Authorization: Bearer</c>, never in its URL, a user agent naming ReelRoulette and
/// its version, and a time limit of its own, so a time out tells apart from the caller's cancel. It answers each request
/// as an outcome and never throws for TMDB's failures; the caller's cancel throws.
/// </summary>
/// <remarks>
/// The token is sent as <c>Bearer</c> on v3 routes (https://developer.themoviedb.org/docs/authentication-application).
/// TMDB answers 401 for a token it refuses, 404 for an unknown id, 429 past its rate limit, and 5xx when its servers fail
/// (https://developer.themoviedb.org/docs/errors).
/// </remarks>
public sealed class TmdbClient(IHttpClientFactory clients)
{
    /// <summary>The name of the client <c>AddHttpClient</c> registers for TMDB.</summary>
    public const string HttpClientName = "tmdb";

    private static readonly Uri ApiBase = new("https://api.themoviedb.org/3/");

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        PropertyNamingPolicy = JsonNamingPolicy.SnakeCaseLower
    };

    /// <summary>How long one request, its answer read whole, may take before TMDB counts as unreachable.</summary>
    internal TimeSpan RequestTimeout { get; set; } = TimeSpan.FromSeconds(15);

    /// <summary>
    /// A movie's details with its credits, in English, in one request
    /// (https://developer.themoviedb.org/reference/movie-details, https://developer.themoviedb.org/docs/append-to-response).
    /// </summary>
    public async Task<TmdbMovieAnswer> GetMovieAsync(int movieId, string token, CancellationToken cancellationToken)
    {
        var path = $"movie/{movieId.ToString(System.Globalization.CultureInfo.InvariantCulture)}?append_to_response=credits&language=en-US";
        var (answer, details) = await SendAsync<TmdbMovieDetails>(path, token, cancellationToken);
        return new TmdbMovieAnswer(answer, details);
    }

    /// <summary>
    /// Whether TMDB accepts the token: 200 when it does, 401 when it doesn't
    /// (https://developer.themoviedb.org/reference/authentication-validate-key).
    /// </summary>
    public async Task<TmdbAnswer> CheckTokenAsync(string token, CancellationToken cancellationToken)
    {
        var (answer, _) = await SendAsync<JsonElement>("authentication", token, cancellationToken);
        return answer;
    }

    private async Task<(TmdbAnswer Answer, T? Body)> SendAsync<T>(string path, string token, CancellationToken cancellationToken)
    {
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        timeout.CancelAfter(RequestTimeout);
        using var request = new HttpRequestMessage(HttpMethod.Get, new Uri(ApiBase, path));
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        request.Headers.UserAgent.Add(new ProductInfoHeaderValue("ReelRoulette", ApiContractMapper.AppVersion));
        request.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
        try
        {
            using var response = await clients.CreateClient(HttpClientName).SendAsync(request, timeout.Token);
            var status = (int)response.StatusCode;
            var kind = response.StatusCode switch
            {
                HttpStatusCode.OK => TmdbAnswerKind.Found,
                HttpStatusCode.Unauthorized => TmdbAnswerKind.Refused,
                HttpStatusCode.NotFound => TmdbAnswerKind.NotFound,
                HttpStatusCode.TooManyRequests => TmdbAnswerKind.RateLimited,
                _ when status >= 500 => TmdbAnswerKind.ServerError,
                _ => TmdbAnswerKind.Failed
            };
            if (kind != TmdbAnswerKind.Found)
            {
                return (new TmdbAnswer(kind, status), default);
            }

            try
            {
                var body = await response.Content.ReadFromJsonAsync<T>(Json, timeout.Token);
                return body is null ? (new TmdbAnswer(TmdbAnswerKind.Failed, status), default) : (new TmdbAnswer(kind, status), body);
            }
            catch (JsonException)
            {
                return (new TmdbAnswer(TmdbAnswerKind.Failed, status), default);
            }
        }
        catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
        {
            return (new TmdbAnswer(TmdbAnswerKind.Unreachable, null, TimedOut: true), default);
        }
        catch (HttpRequestException error)
        {
            return (new TmdbAnswer(TmdbAnswerKind.Unreachable, null, Error: error), default);
        }
    }
}

/// <summary>How TMDB answered a request.</summary>
public enum TmdbAnswerKind
{
    /// <summary>200, with a body the server could read.</summary>
    Found,

    /// <summary>404: TMDB has no such movie.</summary>
    NotFound,

    /// <summary>401: TMDB refused the token.</summary>
    Refused,

    /// <summary>429: past TMDB's rate limit.</summary>
    RateLimited,

    /// <summary>A 5xx: TMDB's servers failed.</summary>
    ServerError,

    /// <summary>Any other answer, or a 200 whose body the server couldn't read.</summary>
    Failed,

    /// <summary>No answer: no connection, or the request's time limit passed.</summary>
    Unreachable
}

/// <summary>
/// How TMDB answered: its kind, the HTTP status when TMDB answered, and for an unreachable TMDB, the request's error or
/// that its time limit passed.
/// </summary>
public sealed record TmdbAnswer(TmdbAnswerKind Kind, int? Status, bool TimedOut = false, Exception? Error = null);

/// <summary>How TMDB answered a movie's request, with the movie's details when it found them.</summary>
public sealed record TmdbMovieAnswer(TmdbAnswer Answer, TmdbMovieDetails? Details);

/// <summary>
/// The fields of TMDB's movie details the fetch reads (https://developer.themoviedb.org/reference/movie-details), with
/// <c>append_to_response=credits</c>'s credits (https://developer.themoviedb.org/reference/movie-credits). TMDB marks no
/// field nullable, and documents no answer for a movie without a collection or a release date, so each may be missing
/// or null.
/// </summary>
public sealed class TmdbMovieDetails
{
    public string? Title { get; init; }

    /// <summary>The release date as TMDB writes it, such as <c>1977-05-25</c>.</summary>
    public string? ReleaseDate { get; init; }

    public List<TmdbNamed?>? Genres { get; init; }
    public TmdbNamed? BelongsToCollection { get; init; }
    public string? PosterPath { get; init; }
    public TmdbCredits? Credits { get; init; }
}

/// <summary>A genre or a collection, by its name.</summary>
public sealed class TmdbNamed
{
    public string? Name { get; init; }
}

public sealed class TmdbCredits
{
    public List<TmdbCrewMember?>? Crew { get; init; }
}

/// <summary>A crew member: a director's <see cref="Job"/> is <c>Director</c>.</summary>
public sealed class TmdbCrewMember
{
    public string? Name { get; init; }
    public string? Job { get; init; }
}
