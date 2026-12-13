using System.Diagnostics.CodeAnalysis;
using System.Text.Json.Nodes;
using Microsoft.Extensions.Logging.Abstractions;

namespace ReelRoulette.Server.Services;

/// <summary>
/// The media tokens the server has issued, one for each playback session, whose id is its token, so a session lasts
/// exactly as long as its stream. A direct session's token names the file <c>GET /api/media/{token}</c> streams; a remux
/// or transcode session's streams nothing there, since its stream is served beneath it. A token lasts while a response on
/// it is open and for <see cref="IdleLifetime"/> after its last use, so a playing video never loses its token, and the
/// store keeps at most <see cref="Capacity"/>. An expired token answers as one never issued, and is removed when the next
/// token is issued or when <see cref="RemoveExpired"/> sweeps. A new session may replace earlier ones, which go at once,
/// open responses or not, and starts are ordered by ticket, so a slow start that finishes after a newer one from its page
/// replaces nothing and is kept by none. Each session the store removes is named by <see cref="SessionsEnded"/>. Each
/// time the cap drops tokens, each time a session replaces others, and each start a newer one overtook is a
/// <c>last.log</c> entry, since a device then needs a fresh session for a video whose token went, or a stream ends, which
/// no other entry would explain.
/// </summary>
public sealed class ServerMediaTokenStore(TimeProvider? time = null, ILogger<ServerMediaTokenStore>? logger = null)
{
    internal const string LogComponent = "playback.tokens";
    internal const string LogOperation = "Evict";
    internal const string ReplaceLogOperation = "Replace";
    internal const string OvertakenLogOperation = "Overtaken";

    /// <summary>How long a token lasts after its last use: a request on it, a response on it ending, or a read of its session.</summary>
    public static readonly TimeSpan IdleLifetime = TimeSpan.FromHours(1);

    /// <summary>
    /// The most tokens the store keeps. A random pick issues none, and each play's session start one, so skipping a video
    /// every 2 seconds issues about 1,800 an hour: only heavy skipping reaches it, and then the tokens unused the longest
    /// go first.
    /// </summary>
    public const int Capacity = 1000;

    private readonly TimeProvider _time = time ?? TimeProvider.System;
    private readonly ILogger<ServerMediaTokenStore> _logger = logger ?? NullLogger<ServerMediaTokenStore>.Instance;
    private readonly object _lock = new();
    private readonly Dictionary<string, Entry> _entries = new(StringComparer.Ordinal);
    private long _tickets;

    /// <summary>
    /// The ids of sessions the store just removed, expired, dropped by the cap, or replaced, raised outside its lock, so
    /// whatever a session holds, such as a transcode's worker, ends with it.
    /// </summary>
    public event Action<IReadOnlyList<string>>? SessionsEnded;

    /// <summary>The URL that streams a token's file.</summary>
    public static string MediaUrl(string token) => $"/api/media/{token}";

    /// <summary>The tokens kept now, expired ones included until the next token is issued or a sweep.</summary>
    internal int Count
    {
        get
        {
            lock (_lock)
            {
                return _entries.Count;
            }
        }
    }

    /// <summary>
    /// A ticket for a session start, taken as its request arrives, before the server checks the item and decides how it
    /// plays, so the starts from one page keep the order they arrived in, however long each takes. Each is higher than
    /// every one before.
    /// </summary>
    public long TakeTicket() => Interlocked.Increment(ref _tickets);

    /// <summary>
    /// Issues a token for a playback session, which <paramref name="sessionWithId"/> builds with the token as its id, for
    /// the start that took <paramref name="ticket"/>, and removes, in the same step, the live sessions of its page, its
    /// <see cref="PlaybackSession.ClientSessionId"/>, that <paramref name="replaces"/> picks and that took lower tickets.
    /// When its page already has a session from a higher ticket, a newer start that finished first, the store keeps none,
    /// so the session ends at once, and answers false. The token streams <paramref name="streamedPath"/>, a direct
    /// session's file, or nothing for a remux or transcode session, whose stream is served beneath it.
    /// </summary>
    public (PlaybackSession Session, bool Kept) CreateSession(
        string? streamedPath,
        Func<string, PlaybackSession> sessionWithId,
        long ticket,
        Func<PlaybackSession, bool>? replaces = null)
    {
        var token = NewToken();
        var session = sessionWithId(token);
        var kept = Add(token, new Entry(streamedPath, session, ticket), replaces);
        return (session, kept);
    }

    /// <summary>
    /// The file a live token streams, with a lease that holds the token until it's disposed, as a response on it ends. A
    /// token that expired, was never issued, or streams nothing, and an item id or a full path, open nothing.
    /// </summary>
    public bool TryOpen(string token, out string fullPath, [NotNullWhen(true)] out IDisposable? lease)
    {
        lock (_lock)
        {
            var now = _time.GetUtcNow();
            if (Live(token, now) is not { FullPath: { } path } entry)
            {
                fullPath = string.Empty;
                lease = null;
                return false;
            }

            fullPath = path;
            lease = Hold(entry, now);
            return true;
        }
    }

    /// <summary>
    /// A lease that holds a live playback session's token until it's disposed, as a response on the session's stream
    /// ends. A token that expired or was never issued holds nothing.
    /// </summary>
    public bool TryHoldSession(string token, [NotNullWhen(true)] out IDisposable? lease)
    {
        lock (_lock)
        {
            var now = _time.GetUtcNow();
            lease = Live(token, now) is { } entry ? Hold(entry, now) : null;
            return lease is not null;
        }
    }

    /// <summary>The live session whose id is <paramref name="playbackSessionId"/>, read as a use of its token, or null.</summary>
    public PlaybackSession? FindSession(string playbackSessionId)
    {
        lock (_lock)
        {
            var now = _time.GetUtcNow();
            if (Live(playbackSessionId, now) is not { } entry)
            {
                return null;
            }

            entry.LastUse = now;
            return entry.Session;
        }
    }

    /// <summary>The live sessions, the most recently used first, each with when it was last used. Listing isn't a use.</summary>
    public IReadOnlyList<(PlaybackSession Session, DateTimeOffset LastUse)> ListSessions()
    {
        lock (_lock)
        {
            var now = _time.GetUtcNow();
            return _entries.Values
                .Where(entry => !Expired(entry, now))
                .OrderByDescending(entry => entry.LastUse)
                .Select(entry => (entry.Session, entry.LastUse))
                .ToList();
        }
    }

    /// <summary>Removes the expired tokens, as a sweep does, so their sessions end as they expire.</summary>
    public void RemoveExpired()
    {
        List<string> ended = [];
        lock (_lock)
        {
            RemoveExpiredEntries(_time.GetUtcNow(), ended);
        }

        End(ended);
    }

    private static string NewToken() => Guid.NewGuid().ToString("N");

    /// <summary>
    /// Keeps a new token, first removing the expired ones and the sessions of its page from lower tickets that
    /// <paramref name="replaces"/> picks, and then, at the cap, the one unused the longest that has no response open. With
    /// every token's response open, which no number of devices reaches, the store goes past the cap. A token whose page
    /// already has a session from a higher ticket isn't kept, and answers false.
    /// </summary>
    private bool Add(string token, Entry entry, Func<PlaybackSession, bool>? replaces = null)
    {
        var dropped = 0;
        var overtaken = false;
        List<string> ended = [];
        List<PlaybackSession> replaced = [];
        var page = entry.Session.ClientSessionId;
        lock (_lock)
        {
            var now = _time.GetUtcNow();
            RemoveExpiredEntries(now, ended);
            overtaken = page is not null && _entries.Values.Any(kept => kept.Session.ClientSessionId == page && kept.Ticket > entry.Ticket);
            if (!overtaken)
            {
                if (replaces is not null && page is not null)
                {
                    foreach (var (earlier, earlierEntry) in _entries
                        .Where(kept => kept.Value.Session.ClientSessionId == page && kept.Value.Ticket < entry.Ticket && replaces(kept.Value.Session))
                        .ToList())
                    {
                        Remove(earlier, ended);
                        replaced.Add(earlierEntry.Session);
                    }
                }

                while (_entries.Count >= Capacity)
                {
                    var unused = _entries.Where(kept => kept.Value.Open == 0).ToList();
                    if (unused.Count == 0)
                    {
                        break;
                    }

                    var oldest = unused.MinBy(kept => kept.Value.LastUse).Key;
                    Remove(oldest, ended);
                    dropped++;
                }

                entry.LastUse = now;
                _entries[token] = entry;
            }
        }

        if (dropped > 0)
        {
            LogDropped(dropped);
        }

        if (replaced.Count > 0)
        {
            LogReplaced(entry.Session, replaced);
        }

        if (overtaken)
        {
            LogOvertaken(entry.Session);
        }

        End(ended);
        return !overtaken;
    }

    /// <summary>Removes the expired tokens, adding their sessions' ids to <paramref name="ended"/>. Called under the lock.</summary>
    private void RemoveExpiredEntries(DateTimeOffset now, List<string> ended)
    {
        foreach (var expired in _entries.Where(kept => Expired(kept.Value, now)).Select(kept => kept.Key).ToList())
        {
            Remove(expired, ended);
        }
    }

    /// <summary>Removes a token, adding its session's id to <paramref name="ended"/>. Called under the lock.</summary>
    private void Remove(string token, List<string> ended)
    {
        _entries.Remove(token);
        ended.Add(token);
    }

    /// <summary>Names the sessions just removed. Called outside the lock.</summary>
    private void End(List<string> ended)
    {
        if (ended.Count > 0)
        {
            SessionsEnded?.Invoke(ended);
        }
    }

    /// <summary>Logs the tokens the cap dropped, by their count alone.</summary>
    private void LogDropped(int dropped)
    {
        var data = new JsonObject { ["dropped"] = dropped, ["capacity"] = Capacity };
        using var scope = _logger.BeginScope(new ServerLogFields(ServerLogCategory.Action, LogComponent, LogOperation, data));
        _logger.LogInformation(
            "Media tokens at the cap of {Capacity}: dropped {Dropped} unused the longest.",
            Capacity,
            dropped);
    }

    /// <summary>Logs the sessions a new one replaced, by their items' ids, which name no file.</summary>
    private void LogReplaced(PlaybackSession session, List<PlaybackSession> replaced)
    {
        var data = new JsonObject
        {
            ["itemId"] = session.ItemId,
            ["replacedItemIds"] = new JsonArray([.. replaced.Select(earlier => JsonValue.Create(earlier.ItemId))])
        };
        using var scope = _logger.BeginScope(new ServerLogFields(ServerLogCategory.Action, LogComponent, ReplaceLogOperation, data));
        _logger.LogInformation(
            "A playback session of item {ItemId} ended {Replaced} earlier sessions from its page.",
            session.ItemId,
            replaced.Count);
    }

    /// <summary>Logs a session no page keeps, since a newer start from its page finished first, by its item's id.</summary>
    private void LogOvertaken(PlaybackSession session)
    {
        var data = new JsonObject { ["itemId"] = session.ItemId };
        using var scope = _logger.BeginScope(new ServerLogFields(ServerLogCategory.Action, LogComponent, OvertakenLogOperation, data));
        _logger.LogInformation(
            "A playback session of item {ItemId} ended as it started, since a newer one from its page started first.",
            session.ItemId);
    }

    /// <summary>Counts a response opened on the token, which holds it until the lease is disposed. Called under the lock.</summary>
    private Lease Hold(Entry entry, DateTimeOffset now)
    {
        entry.Open++;
        entry.LastUse = now;
        return new Lease(this, entry);
    }

    /// <summary>The token's entry while it lasts. Called under the lock.</summary>
    private Entry? Live(string token, DateTimeOffset now)
    {
        return !string.IsNullOrWhiteSpace(token) && _entries.TryGetValue(token, out var entry) && !Expired(entry, now)
            ? entry
            : null;
    }

    private static bool Expired(Entry entry, DateTimeOffset now) => entry.Open == 0 && now - entry.LastUse >= IdleLifetime;

    private void Release(Entry entry)
    {
        lock (_lock)
        {
            entry.Open--;
            entry.LastUse = _time.GetUtcNow();
        }
    }

    private sealed class Entry(string? fullPath, PlaybackSession session, long ticket)
    {
        public string? FullPath { get; } = fullPath;

        public PlaybackSession Session { get; } = session;

        /// <summary>The ticket its start took as its request arrived, which orders the sessions of one page.</summary>
        public long Ticket { get; } = ticket;

        public DateTimeOffset LastUse { get; set; }

        /// <summary>The responses open on the token, which hold it however long they last.</summary>
        public int Open { get; set; }
    }

    /// <summary>Holds a token while its response is open, and counts the response's end as a use.</summary>
    private sealed class Lease(ServerMediaTokenStore store, Entry entry) : IDisposable
    {
        private int _released;

        public void Dispose()
        {
            if (Interlocked.Exchange(ref _released, 1) == 0)
            {
                store.Release(entry);
            }
        }
    }
}
