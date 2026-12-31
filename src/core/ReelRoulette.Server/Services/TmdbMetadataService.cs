using System.Diagnostics;
using System.Text.Json;
using Microsoft.Data.Sqlite;
using ReelRoulette.Core.Library;

namespace ReelRoulette.Server.Services;

/// <summary>
/// Fetches movies' metadata and posters from TMDB, for a refresh's stage and for Fetch from TMDB, as
/// **Movies take their metadata from TMDB** and **Posters come with each fetch** say. One server has one, so the two send
/// one request at a time between them and never write one movie twice at once, whatever locks their other writes take:
/// each movie's request and write, and each poster's request and save, hold its gate.
/// <para>
/// A movie TMDB doesn't find, or another failure for one movie, counts as failed, and fetching goes on. No token, a token
/// TMDB refuses, TMDB unreachable, or TMDB limiting requests stops fetching, leaving the rest, and the movie it stopped
/// on, for the next refresh; nothing about a failed fetch is stored (**A failed fetch waits for the next refresh**).
/// A poster TMDB doesn't find, or one that isn't a JPEG, fails alone, and the refresh after downloads it if it's missing.
/// </para>
/// <para>
/// Its <c>last.log</c> lines hold counts, status codes, exception types, and elapsed times, never the token, a URL, an
/// item's or a movie's id, a path, a title, or a tag.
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
    /// How old a movie's fetch gets before a refresh fetches it again, and a poster before a refresh removes it, since
    /// TMDB's terms let an app keep its data for six months at most (https://www.themoviedb.org/api-terms-of-use, 1.C).
    /// </summary>
    internal const int KeepMonths = 6;

    private const string LogComponent = "tmdb";

    private static readonly ServerLogFields TokenFields = new(ServerLogCategory.Action, "settings", "ChangeTmdbToken");

    private readonly SemaphoreSlim _gate = new(1, 1);
    private readonly LibraryCatalogHost _catalog;
    private readonly CoreSettingsService _settings;
    private readonly TmdbClient _client;
    private readonly MoviePosterStore _posters;
    private readonly ServerStateService _state;
    private readonly LibraryOperationsService _operations;
    private readonly ILogger<TmdbMetadataService> _logger;
    private readonly TimeProvider _time;

    public TmdbMetadataService(
        LibraryCatalogHost catalog,
        CoreSettingsService settings,
        TmdbClient client,
        MoviePosterStore posters,
        ServerStateService state,
        LibraryOperationsService operations,
        ILogger<TmdbMetadataService> logger,
        TimeProvider time)
    {
        _catalog = catalog;
        _settings = settings;
        _client = client;
        _posters = posters;
        _state = state;
        _operations = operations;
        _logger = logger;
        _time = time;
    }

    /// <summary>How a rate limit's wait is waited out, which a test makes instant.</summary>
    internal Func<TimeSpan, CancellationToken, Task> Delay { get; set; } = (wait, cancellationToken) => Task.Delay(wait, cancellationToken);

    /// <summary>
    /// A refresh's fetch: each movie never fetched, whose path names another TMDB id or edition than it was fetched for,
    /// or fetched more than six months ago (**A movie is fetched when it's new, renamed, or six months old**), each with
    /// its poster. Unless that stopped, it then downloads the posters missing for the other movies, and last, with a token
    /// or without, it removes the posters it no longer keeps. <paramref name="progress"/> gets the movies' counts before
    /// the first movie, and after each one.
    /// </summary>
    public async Task<TmdbFetchResult> FetchDueMoviesAsync(Action<TmdbFetchResult>? progress, CancellationToken cancellationToken)
    {
        var stopwatch = Stopwatch.StartNew();
        var now = _time.GetUtcNow().UtcDateTime;
        var movies = Movies(_catalog.Session.ReadTmdbItems());
        var due = movies.Where(movie => IsDue(movie.Item, movie.Movie, now)).ToList();
        var run = new FetchRun("refresh stage");
        try
        {
            var result = await FetchAsync(due, run, clientId: null, progress, cancellationToken);
            if (result.Problem == null)
            {
                var dueIds = due.Select(movie => movie.Item.Id).ToHashSet(StringComparer.Ordinal);
                var notDue = movies.Select(movie => movie.Item).Where(item => !dueIds.Contains(item.Id));
                result = result with { Problem = await DownloadMissingPostersAsync(notDue, run, cancellationToken) };
            }

            await RemovePostersNotKeptAsync(now, run, cancellationToken);
            _logger.LogEntry(
                LogLevel.Information,
                Fields("FetchMovies"),
                "TMDB refresh stage total={Total} fetched={Fetched} changed={Changed} failed={Failed} elapsedMs={ElapsedMs}.",
                result.Total,
                result.Fetched,
                result.Changed,
                result.Failed,
                stopwatch.ElapsedMilliseconds);
            return result;
        }
        finally
        {
            // A canceled stage still tells every device of the posters it saved or removed.
            EndPosters(run);
        }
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
        var run = new FetchRun("fetch");
        try
        {
            using (LibraryCatalogBackup.Defer(session.DatabasePath))
            {
                result = await FetchAsync(movies, run, clientId, progress: null, cancellationToken);
            }

            _logger.LogEntry(
                LogLevel.Information,
                Fields("FetchMovies"),
                "TMDB fetch count={Count} fetched={Fetched} changed={Changed} failed={Failed} elapsedMs={ElapsedMs}.",
                result.Total,
                result.Fetched,
                result.Changed,
                result.Failed,
                stopwatch.ElapsedMilliseconds);
            return result;
        }
        finally
        {
            // A canceled fetch still tells every device of the posters it saved or removed.
            EndPosters(run);
        }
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
            LogAnswer(LogLevel.Warning, TokenFields, error: null, answer, "TMDB token refused, so it wasn't saved");
            return TmdbTokenSave.Refused;
        }

        _settings.SetTmdbToken(token);
        var checkedByTmdb = answer.Kind == TmdbAnswerKind.Found;
        LogAnswer(LogLevel.Information, TokenFields, answer.Error, answer, "TMDB token saved checked={Checked}", checkedByTmdb);
        return checkedByTmdb ? TmdbTokenSave.Saved : TmdbTokenSave.SavedUnchecked;
    }

    public void ClearToken()
    {
        _settings.SetTmdbToken(null);
        _logger.LogEntry(LogLevel.Information, TokenFields, "TMDB token cleared.");
    }

    /// <summary>Whether a refresh fetches the movie, as <see cref="FetchDueMoviesAsync"/> says.</summary>
    internal static bool IsDue(CatalogTmdbItem item, TmdbMovieReference movie, DateTime nowUtc) =>
        item.TmdbId != movie.Id ||
        !string.Equals(item.TmdbEdition, movie.Edition, StringComparison.Ordinal) ||
        item.TmdbFetchedUtc is not { } fetched ||
        fetched < nowUtc.AddMonths(-KeepMonths);

    /// <summary>The items whose paths name a movie, with the movie.</summary>
    private static List<(CatalogTmdbItem Item, TmdbMovieReference Movie)> Movies(IEnumerable<CatalogTmdbItem> items) =>
        items
            .Select(item => (Item: item, Movie: TmdbMoviePath.Read(item.FullPath)))
            .Where(pair => pair.Movie != null)
            .Select(pair => (pair.Item, pair.Movie!.Value))
            .ToList();

    private async Task<TmdbFetchResult> FetchAsync(
        IReadOnlyList<(CatalogTmdbItem Item, TmdbMovieReference Movie)> movies,
        FetchRun run,
        string? clientId,
        Action<TmdbFetchResult>? progress,
        CancellationToken cancellationToken)
    {
        var result = new TmdbFetchResult(movies.Count, 0, 0, 0, 0, null);
        if (movies.Count > 0)
        {
            progress?.Invoke(result);
        }

        foreach (var (item, movie) in movies)
        {
            cancellationToken.ThrowIfCancellationRequested();
            var fetched = await FetchMovieAsync(item, movie, run, clientId, cancellationToken);
            var outcome = fetched.Outcome;
            TmdbProblem? problem = outcome switch
            {
                MovieOutcome.NoToken => TmdbProblem.NoToken,
                MovieOutcome.Refused => TmdbProblem.TokenRefused,
                MovieOutcome.Unreachable => TmdbProblem.Unreachable,
                MovieOutcome.RateLimited => TmdbProblem.RateLimited,
                MovieOutcome.ServerError when run.ServerErrors + 1 == ServerErrorsInARow => TmdbProblem.Unreachable,
                _ => null
            };
            if (problem is { } stopped)
            {
                LogStopped(run, stopped, fetched.Answer, request: null);
                return result with { Problem = stopped };
            }

            run.ServerErrors = outcome == MovieOutcome.ServerError ? run.ServerErrors + 1 : 0;
            result = result with
            {
                Processed = result.Processed + 1,
                Fetched = result.Fetched + (outcome is MovieOutcome.Written or MovieOutcome.Changed ? 1 : 0),
                Changed = result.Changed + (outcome == MovieOutcome.Changed ? 1 : 0),
                Failed = result.Failed + (outcome is MovieOutcome.Failed or MovieOutcome.ServerError ? 1 : 0)
            };
            progress?.Invoke(result);
            if (fetched.PosterPath is { } posterPath &&
                await DownloadPosterAsync(item.Id, posterPath, run, cancellationToken) is { } posterProblem)
            {
                return result with { Problem = posterProblem };
            }
        }

        return result;
    }

    /// <summary>
    /// Downloads the poster of each movie fetched before whose poster is missing, such as one whose download failed, while
    /// a token is saved, and answers the problem that stopped it, if one did.
    /// </summary>
    private async Task<TmdbProblem?> DownloadMissingPostersAsync(IEnumerable<CatalogTmdbItem> movies, FetchRun run, CancellationToken cancellationToken)
    {
        if (_settings.GetTmdbToken() == null)
        {
            return null;
        }

        foreach (var item in movies.Where(item => item.TmdbPosterPath != null && _posters.Find(item.Id) == null).ToList())
        {
            cancellationToken.ThrowIfCancellationRequested();
            if (await DownloadPosterAsync(item.Id, item.TmdbPosterPath!, run, cancellationToken) is { } problem)
            {
                return problem;
            }
        }

        return null;
    }

    /// <summary>
    /// Removes each poster whose item isn't a movie in an enabled source of movies with a poster path, and each one older
    /// than six months (**A poster is kept six months at most**), holding the gate, so a fetch meanwhile can't save a poster
    /// it would then remove.
    /// </summary>
    private async Task RemovePostersNotKeptAsync(DateTime nowUtc, FetchRun run, CancellationToken cancellationToken)
    {
        var oldest = nowUtc.AddMonths(-KeepMonths);
        await _gate.WaitAsync(cancellationToken);
        try
        {
            var kept = Movies(_catalog.Session.ReadTmdbItems())
                .Where(movie => movie.Item.TmdbPosterPath != null)
                .Select(movie => movie.Item.Id)
                .ToHashSet(StringComparer.Ordinal);
            foreach (var (itemId, poster) in _posters.List())
            {
                if ((!kept.Contains(itemId) || poster.WrittenUtc < oldest) && TryRemovePoster(itemId, run))
                {
                    run.Removed(itemId);
                }
            }
        }
        finally
        {
            _gate.Release();
        }
    }

    /// <summary>
    /// One movie's request and, once TMDB found it, its write and events, holding the gate throughout. A write the
    /// catalog refuses, as when it stays busy past its wait, fails only this movie, which the next refresh fetches again.
    /// The write removes the movie's poster when TMDB has none, or when it was fetched for another TMDB id before, whose
    /// poster it was, and answers the poster path to download.
    /// </summary>
    private async Task<MovieFetched> FetchMovieAsync(
        CatalogTmdbItem item,
        TmdbMovieReference movie,
        FetchRun run,
        string? clientId,
        CancellationToken cancellationToken)
    {
        await _gate.WaitAsync(cancellationToken);
        try
        {
            if (_settings.GetTmdbToken() is not { } token)
            {
                return new MovieFetched(MovieOutcome.NoToken, null);
            }

            var (answer, details) = await RetryRateLimitedAsync(
                () => _client.GetMovieAsync(movie.Id, token, cancellationToken),
                sent => sent.Answer,
                cancellationToken);
            switch (answer.Kind)
            {
                case TmdbAnswerKind.Found:
                    var fetched = TmdbMovieMapping.Map(details!, movie);
                    MovieOutcome outcome;
                    try
                    {
                        outcome = Write(item, fetched, clientId);
                    }
                    catch (SqliteException error)
                    {
                        _logger.LogEntry(LogLevel.Warning, Fields("FetchMovies"), error, "TMDB {Work} couldn't write a movie, which counts as failed.", run.Work);
                        return new MovieFetched(MovieOutcome.Failed, answer);
                    }

                    if (outcome == MovieOutcome.Gone)
                    {
                        return new MovieFetched(outcome, answer);
                    }

                    if ((fetched.PosterPath == null || item.TmdbId != movie.Id) && TryRemovePoster(item.Id, run))
                    {
                        run.Removed(item.Id);
                    }

                    return new MovieFetched(outcome, answer, fetched.PosterPath);
                case TmdbAnswerKind.RateLimited:
                    return new MovieFetched(MovieOutcome.RateLimited, answer);
                case TmdbAnswerKind.Refused:
                    return new MovieFetched(MovieOutcome.Refused, answer);
                case TmdbAnswerKind.Unreachable:
                    return new MovieFetched(MovieOutcome.Unreachable, answer);
                case TmdbAnswerKind.ServerError:
                    return new MovieFetched(MovieOutcome.ServerError, answer);
                default:
                    return new MovieFetched(MovieOutcome.Failed, answer);
            }
        }
        finally
        {
            _gate.Release();
        }
    }

    /// <summary>
    /// Downloads the item's poster and saves it, holding the gate, and answers the problem that stops the fetch, if one
    /// does, as a movie's request would. A poster TMDB doesn't find, one that isn't a JPEG, or any other failure for it
    /// counts as failed, keeping the poster before, and fetching goes on.
    /// </summary>
    private async Task<TmdbProblem?> DownloadPosterAsync(string itemId, string posterPath, FetchRun run, CancellationToken cancellationToken)
    {
        TmdbAnswer answer;
        bool saved;
        Exception? saveError = null;
        await _gate.WaitAsync(cancellationToken);
        try
        {
            if (_settings.GetTmdbToken() == null)
            {
                LogStopped(run, TmdbProblem.NoToken, null, "poster");
                return TmdbProblem.NoToken;
            }

            var sent = await RetryRateLimitedAsync(() => _client.GetPosterAsync(posterPath, cancellationToken), poster => poster.Answer, cancellationToken);
            answer = sent.Answer;
            try
            {
                saved = answer.Kind == TmdbAnswerKind.Found && _posters.Save(itemId, sent.Image!) != null;
            }
            catch (Exception error) when (error is IOException or UnauthorizedAccessException)
            {
                // As on Windows while the poster before is being served.
                saved = false;
                saveError = error;
            }
        }
        finally
        {
            _gate.Release();
        }

        TmdbProblem? problem = answer.Kind switch
        {
            TmdbAnswerKind.Unreachable => TmdbProblem.Unreachable,
            TmdbAnswerKind.RateLimited => TmdbProblem.RateLimited,
            TmdbAnswerKind.ServerError when run.ServerErrors + 1 == ServerErrorsInARow => TmdbProblem.Unreachable,
            _ => null
        };
        if (problem is { } stopped)
        {
            LogStopped(run, stopped, answer, "poster");
            return stopped;
        }

        run.ServerErrors = answer.Kind == TmdbAnswerKind.ServerError ? run.ServerErrors + 1 : 0;
        if (saved)
        {
            run.Saved(itemId);
        }
        else
        {
            run.PostersFailed++;
            if (saveError != null)
            {
                _logger.LogEntry(LogLevel.Warning, Fields("SavePosters"), saveError, "TMDB {Work} couldn't save a poster.", run.Work);
            }
            else if (answer.Kind == TmdbAnswerKind.Found)
            {
                _logger.LogEntry(LogLevel.Warning, Fields("SavePosters"), "TMDB {Work} couldn't keep a poster, which isn't a JPEG.", run.Work);
            }
            else
            {
                LogAnswer(LogLevel.Warning, Fields("SavePosters"), error: null, answer, "TMDB {Work} couldn't download a poster", run.Work);
            }
        }

        return null;
    }

    /// <summary>
    /// Sends a request, and again after <see cref="RateLimitWait"/> while TMDB limits requests, up to
    /// <see cref="RateLimitedTries"/> times, answering the last answer.
    /// </summary>
    private async Task<T> RetryRateLimitedAsync<T>(Func<Task<T>> send, Func<T, TmdbAnswer> answerOf, CancellationToken cancellationToken)
    {
        for (var tries = 1; ; tries++)
        {
            var sent = await send();
            if (answerOf(sent).Kind != TmdbAnswerKind.RateLimited || tries == RateLimitedTries)
            {
                return sent;
            }

            await Delay(RateLimitWait, cancellationToken);
        }
    }

    private void LogStopped(FetchRun run, TmdbProblem problem, TmdbAnswer? answer, string? request)
    {
        if (request == null)
        {
            LogAnswer(
                LogLevel.Warning, Fields("FetchMovies"), answer?.Error, answer, "TMDB {Work} stopped problem={Problem}", run.Work, ProblemName(problem));
        }
        else
        {
            LogAnswer(
                LogLevel.Warning,
                Fields("FetchMovies"),
                answer?.Error,
                answer,
                "TMDB {Work} stopped problem={Problem} request={Request}",
                run.Work,
                ProblemName(problem),
                request);
        }
    }

    private static ServerLogFields Fields(string operation) => new(ServerLogCategory.Job, LogComponent, operation);

    /// <summary>
    /// Logs one entry whose message ends with TMDB's status code, when it answered with one, and with whether the request
    /// timed out, when it did.
    /// </summary>
    private void LogAnswer(LogLevel level, ServerLogFields fields, Exception? error, TmdbAnswer? answer, string message, params object?[] values)
    {
        var all = values.ToList();
        if (answer?.Status is { } status)
        {
            message += " status={Status}";
            all.Add(status);
        }

        if (answer?.TimedOut == true)
        {
            message += " timedOut={TimedOut}";
            all.Add(true);
        }

        _logger.LogEntry(level, fields, error, message + ".", [.. all]);
    }

    /// <summary>
    /// Removes the item's poster, answering whether one was kept, or, when its file can't be deleted, as on Windows while
    /// it's being served, keeps it for a later removal, logging only the error's type, and answers false.
    /// </summary>
    private bool TryRemovePoster(string itemId, FetchRun run)
    {
        try
        {
            return _posters.Remove(itemId);
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException)
        {
            _logger.LogEntry(LogLevel.Warning, Fields("SavePosters"), error, "TMDB {Work} couldn't remove a poster, which a later refresh tries again.", run.Work);
            return false;
        }
    }

    /// <summary>Tells every device of the posters a fetch saved or removed, and logs what it did to posters.</summary>
    private void EndPosters(FetchRun run)
    {
        LibraryChangeEvents.PublishPosters(_state, run.PostersChanged);
        LogPosters(run);
    }

    /// <summary>What a fetch did to posters, once it did anything to one.</summary>
    private void LogPosters(FetchRun run)
    {
        if (run.PostersSaved + run.PostersFailed + run.PostersRemoved > 0)
        {
            _logger.LogEntry(
                LogLevel.Information,
                Fields("SavePosters"),
                "TMDB {Work} posters saved={Saved} failed={Failed} removed={Removed}.",
                run.Work,
                run.PostersSaved,
                run.PostersFailed,
                run.PostersRemoved);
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

    /// <summary>
    /// A fetch's running state: which work it is, as its log lines name it, the server errors in a row across every
    /// request it sends, and what it did to posters, with the items whose posters it saved or removed, in that order.
    /// </summary>
    private sealed class FetchRun(string work)
    {
        private readonly HashSet<string> _changed = new(StringComparer.Ordinal);
        private readonly List<string> _postersChanged = [];

        public string Work { get; } = work;
        public int ServerErrors { get; set; }
        public int PostersSaved { get; private set; }
        public int PostersFailed { get; set; }
        public int PostersRemoved { get; private set; }
        public IReadOnlyList<string> PostersChanged => _postersChanged;

        public void Saved(string itemId)
        {
            PostersSaved++;
            Changed(itemId);
        }

        public void Removed(string itemId)
        {
            PostersRemoved++;
            Changed(itemId);
        }

        private void Changed(string itemId)
        {
            if (_changed.Add(itemId))
            {
                _postersChanged.Add(itemId);
            }
        }
    }

    /// <summary>How a movie's request went, with its poster path to download once it's written with one.</summary>
    private sealed record MovieFetched(MovieOutcome Outcome, TmdbAnswer? Answer, string? PosterPath = null);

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
