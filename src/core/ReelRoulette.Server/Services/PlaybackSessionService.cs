using System.Collections.Concurrent;
using ReelRoulette.Core.Library;
using ReelRoulette.Core.Playback;

namespace ReelRoulette.Server.Services;

/// <summary>A playback session: its item, how the item plays, and the stream it plays from, or null when there's none yet.</summary>
public sealed record PlaybackSession(string Id, string ItemId, PlaybackDecision Decision, string? StreamUrl);

/// <summary>
/// Starts playback sessions, each with the server's decision for its item and browser, and keeps them in memory, so a
/// session can be read again by its id until the server stops. A session records no play.
/// </summary>
public sealed class PlaybackSessionService(LibraryPlaybackService playback, PlaybackDecisionService decisions)
{
    private readonly ConcurrentDictionary<string, PlaybackSession> _sessions = new(StringComparer.Ordinal);

    /// <summary>
    /// Starts a session for <paramref name="item"/>, which the caller has found playable. A direct session streams the
    /// file through a media URL; a remux or transcode session has no stream, since the server can't stream one yet.
    /// </summary>
    public async Task<PlaybackSession> StartAsync(
        CatalogPlaybackItem item,
        PlaybackClientHints hints,
        bool directPlaybackFailed,
        CancellationToken cancellationToken)
    {
        var decision = await decisions.DecideAsync(item, hints, directPlaybackFailed, cancellationToken);
        var streamUrl = decision.Mode == PlaybackMode.Direct ? playback.CreateMediaUrl(item.FullPath) : null;
        var session = new PlaybackSession(Guid.NewGuid().ToString("N"), item.Id, decision, streamUrl);
        _sessions[session.Id] = session;
        return session;
    }

    /// <summary>The session with this id, or null for an id the server never gave or gave before it last started.</summary>
    public PlaybackSession? Find(string playbackSessionId) =>
        _sessions.TryGetValue(playbackSessionId.Trim(), out var session) ? session : null;
}
