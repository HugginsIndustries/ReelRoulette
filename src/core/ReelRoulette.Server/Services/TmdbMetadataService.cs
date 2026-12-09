using System.Diagnostics;
using System.Text.Json;
using Microsoft.Data.Sqlite;
using ReelRoulette.Core.Library;

namespace ReelRoulette.Server.Services;

/// <summary>
/// Fetches movies' metadata from TMDB, for a refresh's stage and for Fetch from TMDB, as
/// **Movies take their metadata from TMDB** says. One server has one, so the two send one request at a time between them
/// and never write one movie twice at once, whatever locks their other writes take: each movie's request and write
/// hold its gate.
/// <para>
/// A movie TMDB doesn't find, or another failure for one movie, counts as failed, and fetching goes on. No token, a token
/// TMDB refuses, TMDB unreachable, or TMDB limiting requests stops fetching, leaving the rest, and the movie it stopped
/// on, for the next refresh; nothing about a failed fetch is stored (**A failed fetch waits for the next refresh**).
/// </para>
/// <para>
/// Its <c>last.log</c> lines hold counts, status codes, exception types, and elapsed times, never the token, a URL, an
/// item's or a movie's id, a title, or a tag.
/// </para>
/// </summary>
public sealed class TmdbMetadataService
{
    /// <summary>How long TMDB limiting requests waits before the movie's next try.</summary>
    internal static readonly TimeSpan RateLimitWait = TimeSpan.FromSeconds(10);

    /// <summary>How many times one movie is asked for while TMDB limits requests, before fetching stops.</summary>
    internal const int RateLimitedTries = 3;

    /// <summary>How many server errors in a row count as TMDB unreachable.</summary>
    internal const int ServerErrorsInARow = 3;

    /// <summary>
    /// How old a movie's fetch gets before a refresh fetches it again, since TMDB's terms let an app keep its data for six
    /// months at most (https://www.themoviedb.org/api-terms-of-use).
    /// </summary>
    internal const int RefetchAfterMonths = 6;

    private readonly SemaphoreSlim _gate = new(1, 1);
    private readonly LibraryCatalogHost _catalog;
    private readonly CoreSettingsService _settings;
    private readonly TmdbClient _client;
    private readonly ServerStateService _state;
    private readonly LibraryOperationsService _operations;
    private readonly ServerLogService _serverLog;
    private readonly TimeProvider _time;

    public TmdbMetadataService(
        LibraryCatalogHost catalog,
        CoreSettingsService settings,
        TmdbClient client,
        ServerStateService state,
        LibraryOperationsService operations,
        ServerLogService serverLog,
        TimeProvider time)
    {
        _catalog = catalog;
        _settings = settings;
        _client = client;
        _state = state;
        _operations = operations;
        _serverLog = serverLog;
        _time = time;
    }

    /// <summary>How a rate limit's wait is waited out, which a test makes instant.</summary>
    internal Func<TimeSpan, CancellationToken, Task> Delay { get; set; } = (wait, cancellationToken) => Task.Delay(wait, cancellationToken);

    /// <summary>
    /// A refresh's fetch: each movie never fetched, whose path names another TMDB id or edition than it was fetched for,
    /// or fetched more than six months ago (**A movie is fetched when it's new, renamed, or six months old**).
    /// <paramref name="progress"/> gets the counts before the first movie, and after each one.
    /// </summary>
    public async Task<TmdbFetchResult> FetchDueMoviesAsync(Action<TmdbFetchResult>? progress, CancellationToken cancellationToken)
    {
        var stopwatch = Stopwatch.StartNew();
        var now = _time.GetUtcNow().UtcDateTime;
        var due = Movies(_catalog.Session.ReadTmdbItems()).Where(movie => IsDue(movie.Item, movie.Movie, now)).ToList();
        var result = await FetchAsync(due, "refresh stage", clientId: null, progress, cancellationToken);
        _serverLog.Append(
            ServerLogLevel.Info,
            $"TMDB refresh stage total={result.Total} fetched={result.Fetched} changed={result.Changed} failed={result.Failed} elapsedMs={stopwatch.ElapsedMilliseconds}.");
        return result;
    }

    /// <summary>
    /// Fetch from TMDB: every movie among the named items, whatever its fetch state, skipping the other items, with the
    /// catalog's backups held back until it ends. Its events name the client that asked.
    /// </summary>
    public async Task<TmdbFetchResult> FetchItemsAsync(IReadOnlyList<string> itemIds, string? clientId, CancellationToken cancellationToken)
    {
        var stopwatch = Stopwatch.StartNew();
        var session = _catalog.Session;
        var movies = Movies(session.ReadTmdbItems(itemIds));
        TmdbFetchResult result;
        using (LibraryCatalogBackup.Defer(session.DatabasePath))
        {
            result = await FetchAsync(movies, "fetch", clientId, progress: null, cancellationToken);
        }

        _serverLog.Append(
            ServerLogLevel.Info,
            $"TMDB fetch count={result.Total} fetched={result.Fetched} changed={result.Changed} failed={result.Failed} elapsedMs={stopwatch.ElapsedMilliseconds}.");
        return result;
    }

    /// <summary>
    /// Saves the TMDB token once TMDB accepts it, or, when TMDB can't check it, unchecked; a token TMDB refuses isn't
    /// saved, keeping the one before. A blank one clears it.
    /// </summary>
    public async Task<TmdbTokenSave> SaveTokenAsync(string? token, CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(token))
        {
            ClearToken();
            return TmdbTokenSave.Cleared;
        }

        var answer = await _client.CheckTokenAsync(token.Trim(), cancellationToken);
        if (answer.Kind == TmdbAnswerKind.Refused)
        {
            _serverLog.Append(ServerLogLevel.Warn, $"TMDB token refused{Status(answer)}, so it wasn't saved.");
            return TmdbTokenSave.Refused;
        }

        _settings.SetTmdbToken(token);
        var checkedByTmdb = answer.Kind == TmdbAnswerKind.Found;
        _serverLog.Append(
            ServerLogLevel.Info,
            $"TMDB token saved checked={(checkedByTmdb ? "true" : "false")}{Status(answer)}{TimedOut(answer)}.",
            ex: answer.Error);
        return checkedByTmdb ? TmdbTokenSave.Saved : TmdbTokenSave.SavedUnchecked;
    }

    public void ClearToken()
    {
        _settings.SetTmdbToken(null);
        _serverLog.Append(ServerLogLevel.Info, "TMDB token cleared.");
    }

    /// <summary>Whether a refresh fetches the movie, as <see cref="FetchDueMoviesAsync"/> says.</summary>
    internal static bool IsDue(CatalogTmdbItem item, TmdbMovieReference movie, DateTime nowUtc) =>
        item.TmdbId != movie.Id ||
        !string.Equals(item.TmdbEdition, movie.Edition, StringComparison.Ordinal) ||
        item.TmdbFetchedUtc is not { } fetched ||
        fetched < nowUtc.AddMonths(-RefetchAfterMonths);

    /// <summary>The items whose paths name a movie, with the movie.</summary>
    private static List<(CatalogTmdbItem Item, TmdbMovieReference Movie)> Movies(IEnumerable<CatalogTmdbItem> items) =>
        items
            .Select(item => (Item: item, Movie: TmdbMoviePath.Read(item.FullPath)))
            .Where(pair => pair.Movie != null)
            .Select(pair => (pair.Item, pair.Movie!.Value))
            .ToList();

    private async Task<TmdbFetchResult> FetchAsync(
        IReadOnlyList<(CatalogTmdbItem Item, TmdbMovieReference Movie)> movies,
        string work,
        string? clientId,
        Action<TmdbFetchResult>? progress,
        CancellationToken cancellationToken)
    {
        var result = new TmdbFetchResult(movies.Count, 0, 0, 0, 0, null);
        if (movies.Count > 0)
        {
            progress?.Invoke(result);
        }

        var serverErrors = 0;
        foreach (var (item, movie) in movies)
        {
            cancellationToken.ThrowIfCancellationRequested();
            var (outcome, answer) = await FetchMovieAsync(item, movie, work, clientId, cancellationToken);
            TmdbProblem? problem = outcome switch
            {
                MovieOutcome.NoToken => TmdbProblem.NoToken,
                MovieOutcome.Refused => TmdbProblem.TokenRefused,
                MovieOutcome.Unreachable => TmdbProblem.Unreachable,
                MovieOutcome.RateLimited => TmdbProblem.RateLimited,
                MovieOutcome.ServerError when serverErrors + 1 == ServerErrorsInARow => TmdbProblem.Unreachable,
                _ => null
            };
            if (problem is { } stopped)
            {
                _serverLog.Append(
                    ServerLogLevel.Warn,
                    $"TMDB {work} stopped problem={ProblemName(stopped)}{Status(answer)}{TimedOut(answer)}.",
                    ex: answer?.Error);
                return result with { Problem = stopped };
            }

            serverErrors = outcome == MovieOutcome.ServerError ? serverErrors + 1 : 0;
            result = result with
            {
                Processed = result.Processed + 1,
                Fetched = result.Fetched + (outcome is MovieOutcome.Written or MovieOutcome.Changed ? 1 : 0),
                Changed = result.Changed + (outcome == MovieOutcome.Changed ? 1 : 0),
                Failed = result.Failed + (outcome is MovieOutcome.Failed or MovieOutcome.ServerError ? 1 : 0)
            };
            progress?.Invoke(result);
        }

        return result;
    }

    /// <summary>
    /// One movie's request and, once TMDB found it, its write and events, holding the gate throughout. A write the
    /// catalog refuses, as when it stays busy past its wait, fails only this movie, which the next refresh fetches again.
    /// </summary>
    private async Task<(MovieOutcome Outcome, TmdbAnswer? Answer)> FetchMovieAsync(
        CatalogTmdbItem item,
        TmdbMovieReference movie,
        string work,
        string? clientId,
        CancellationToken cancellationToken)
    {
        await _gate.WaitAsync(cancellationToken);
        try
        {
            if (_settings.GetTmdbToken() is not { } token)
            {
                return (MovieOutcome.NoToken, null);
            }

            for (var tries = 1; ; tries++)
            {
                var (answer, details) = await _client.GetMovieAsync(movie.Id, token, cancellationToken);
                switch (answer.Kind)
                {
                    case TmdbAnswerKind.Found:
                        try
                        {
                            return (Write(item, TmdbMovieMapping.Map(details!, movie), clientId), answer);
                        }
                        catch (SqliteException error)
                        {
                            _serverLog.Append(ServerLogLevel.Warn, $"TMDB {work} couldn't write a movie, which counts as failed.", ex: error);
                            return (MovieOutcome.Failed, answer);
                        }
                    case TmdbAnswerKind.RateLimited when tries < RateLimitedTries:
                        await Delay(RateLimitWait, cancellationToken);
                        continue;
                    case TmdbAnswerKind.RateLimited:
                        return (MovieOutcome.RateLimited, answer);
                    case TmdbAnswerKind.Refused:
                        return (MovieOutcome.Refused, answer);
                    case TmdbAnswerKind.Unreachable:
                        return (MovieOutcome.Unreachable, answer);
                    case TmdbAnswerKind.ServerError:
                        return (MovieOutcome.ServerError, answer);
                    default:
                        return (MovieOutcome.Failed, answer);
                }
            }
        }
        finally
        {
            _gate.Release();
        }
    }

    /// <summary>
    /// Writes a fetched movie and publishes what changed: the tag catalog first when the write added a tag or a category,
    /// so every device knows the tags the movie's own events name, then its tags, then its metadata.
    /// </summary>
    private MovieOutcome Write(CatalogTmdbItem item, CatalogTmdbMovie movie, string? clientId)
    {
        var change = _catalog.Session.WriteTmdbMovie(item.Id, movie, _time.GetUtcNow().UtcDateTime, () => Guid.NewGuid().ToString());
        if (change == null)
        {
            // A refresh or another device removed the item meanwhile.
            return MovieOutcome.Gone;
        }

        if (change.CreatedTagsOrCategories)
        {
            LibraryChangeEvents.PublishTagCatalog(_state, _operations, "tmdbFetch");
        }

        if (change.TagsChanged)
        {
            LibraryChangeEvents.PublishItemTags(_state, [change.Metadata.Id], [.. change.AddedTagIds], [.. change.RemovedTagIds]);
        }

        LibraryChangeEvents.PublishMetadataChanges(_state, [change.Metadata], clientId);
        return change.Changed ? MovieOutcome.Changed : MovieOutcome.Written;
    }

    /// <summary>A problem's name as the API spells it, such as <c>tokenRefused</c>.</summary>
    internal static string ProblemName(TmdbProblem problem) => JsonNamingPolicy.CamelCase.ConvertName(problem.ToString());

    private static string Status(TmdbAnswer? answer) => answer?.Status is { } status ? $" status={status}" : string.Empty;

    private static string TimedOut(TmdbAnswer? answer) => answer?.TimedOut == true ? " timedOut=true" : string.Empty;

    private enum MovieOutcome
    {
        /// <summary>Fetched and written, changing nothing but what it was fetched for.</summary>
        Written,

        /// <summary>Fetched and written, changing its metadata or tags.</summary>
        Changed,

        /// <summary>No longer in the catalog by the time it was fetched.</summary>
        Gone,

        Failed,
        ServerError,
        NoToken,
        Refused,
        Unreachable,
        RateLimited
    }
}

/// <summary>What stopped TMDB's fetch, leaving the movies after it for the next refresh.</summary>
public enum TmdbProblem
{
    /// <summary>No token is set, and a movie needed fetching.</summary>
    NoToken,

    /// <summary>TMDB refused the token.</summary>
    TokenRefused,

    /// <summary>No connection, a request past its time limit, or three server errors in a row.</summary>
    Unreachable,

    /// <summary>TMDB limited requests three times for one movie.</summary>
    RateLimited
}

/// <summary>
/// How a fetch went: the movies it had to fetch, how many it got through, how many it wrote, how many of those changed,
/// how many failed, and the problem that stopped it, if one did.
/// </summary>
public sealed record TmdbFetchResult(int Total, int Processed, int Fetched, int Changed, int Failed, TmdbProblem? Problem);

/// <summary>How saving a TMDB token went.</summary>
public enum TmdbTokenSave
{
    /// <summary>TMDB accepted it, and it's saved.</summary>
    Saved,

    /// <summary>TMDB couldn't check it, and it's saved unchecked.</summary>
    SavedUnchecked,

    /// <summary>TMDB refused it, and the one before is kept.</summary>
    Refused,

    /// <summary>A blank token cleared it.</summary>
    Cleared
}
