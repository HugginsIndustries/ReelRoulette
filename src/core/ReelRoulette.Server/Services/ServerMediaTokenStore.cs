using System.Diagnostics.CodeAnalysis;
using System.Text.Json.Nodes;
using Microsoft.Extensions.Logging.Abstractions;

namespace ReelRoulette.Server.Services;

/// <summary>
/// The media tokens the server has issued: each names the file <c>GET /api/media/{token}</c> streams, or a playback
/// session, whose id is its token, so a session lasts exactly as long as its stream. A token lasts while a response on
/// it is open and for <see cref="IdleLifetime"/> after its last use, so a playing video never loses its token, and the
/// store keeps at most <see cref="Capacity"/>, tokens from plays and sessions alike. An expired token answers as one never
/// issued, and is removed when the next token is issued or when <see cref="RemoveExpired"/> sweeps, and each session the
/// store removes is named by <see cref="SessionsEnded"/>. Each time the cap drops tokens is a <c>last.log</c> entry, since
/// a device then gets a fresh token for a video whose token went, which no other entry would explain.
/// </summary>
public sealed class ServerMediaTokenStore(TimeProvider? time = null, ILogger<ServerMediaTokenStore>? logger = null)
{
    internal const string LogComponent = "playback.tokens";
    internal const string LogOperation = "Evict";

    /// <summary>How long a token lasts after its last use: a request on it, a response on it ending, or a read of its session.</summary>
    public static readonly TimeSpan IdleLifetime = TimeSpan.FromHours(1);

    /// <summary>
    /// The most tokens the store keeps. Skipping one random pick every 2 seconds issues about 1,800 an hour, so only heavy
    /// skipping reaches it, and then the tokens unused the longest go first.
    /// </summary>
    public const int Capacity = 1000;

    private readonly TimeProvider _time = time ?? TimeProvider.System;
    private readonly ILogger<ServerMediaTokenStore> _logger = logger ?? NullLogger<ServerMediaTokenStore>.Instance;
    private readonly object _lock = new();
    private readonly Dictionary<string, Entry> _entries = new(StringComparer.Ordinal);

    /// <summary>
    /// The ids of sessions the store just removed, expired or dropped by the cap, raised outside its lock, so whatever
    /// a session holds, such as a transcode's worker, ends with it.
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

    /// <summary>Issues a token that streams <paramref name="fullPath"/>.</summary>
    public string CreateToken(string fullPath)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(fullPath);

        var token = NewToken();
        Add(token, new Entry(fullPath, session: null));
        return token;
    }

    /// <summary>
    /// Issues a token for a playback session, which <paramref name="sessionWithId"/> builds with the token as its id. The
    /// token streams <paramref name="streamedPath"/>, or nothing for a session without a stream.
    /// </summary>
    public PlaybackSession CreateSession(string? streamedPath, Func<string, PlaybackSession> sessionWithId)
    {
        var token = NewToken();
        var session = sessionWithId(token);
        Add(token, new Entry(streamedPath, session));
        return session;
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
    /// ends. A token that expired, was never issued, or isn't a session's holds nothing.
    /// </summary>
    public bool TryHoldSession(string token, [NotNullWhen(true)] out IDisposable? lease)
    {
        lock (_lock)
        {
            var now = _time.GetUtcNow();
            lease = Live(token, now) is { Session: not null } entry ? Hold(entry, now) : null;
            return lease is not null;
        }
    }

    /// <summary>The live session whose id is <paramref name="playbackSessionId"/>, read as a use of its token, or null.</summary>
    public PlaybackSession? FindSession(string playbackSessionId)
    {
        lock (_lock)
        {
            var now = _time.GetUtcNow();
            if (Live(playbackSessionId, now) is not { Session: { } session } entry)
            {
                return null;
            }

            entry.LastUse = now;
            return session;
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
    /// Keeps a new token, first removing the expired ones and then, at the cap, the one unused the longest that has no
    /// response open. With every token's response open, which no number of devices reaches, the store goes past the cap.
    /// </summary>
    private void Add(string token, Entry entry)
    {
        var dropped = 0;
        List<string> ended = [];
        lock (_lock)
        {
            var now = _time.GetUtcNow();
            RemoveExpiredEntries(now, ended);

            while (_entries.Count >= Capacity)
            {
                var unused = _entries.Where(kept => kept.Value.Open == 0).ToList();
                if (unused.Count == 0)
                {
                    break;
                }

                var (oldest, oldestEntry) = unused.MinBy(kept => kept.Value.LastUse);
                Remove(oldest, oldestEntry, ended);
                dropped++;
            }

            entry.LastUse = now;
            _entries[token] = entry;
        }

        if (dropped > 0)
        {
            LogDropped(dropped);
        }

        End(ended);
    }

    /// <summary>Removes the expired tokens, adding their sessions' ids to <paramref name="ended"/>. Called under the lock.</summary>
    private void RemoveExpiredEntries(DateTimeOffset now, List<string> ended)
    {
        foreach (var (expired, entry) in _entries.Where(kept => Expired(kept.Value, now)).ToList())
        {
            Remove(expired, entry, ended);
        }
    }

    /// <summary>Removes a token, adding its session's id to <paramref name="ended"/> when it's a session's. Called under the lock.</summary>
    private void Remove(string token, Entry entry, List<string> ended)
    {
        _entries.Remove(token);
        if (entry.Session is not null)
        {
            ended.Add(token);
        }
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

    private sealed class Entry(string? fullPath, PlaybackSession? session)
    {
        public string? FullPath { get; } = fullPath;

        public PlaybackSession? Session { get; } = session;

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
