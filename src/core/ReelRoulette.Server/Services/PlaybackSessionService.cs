using ReelRoulette.Core.Library;
using ReelRoulette.Core.Playback;

namespace ReelRoulette.Server.Services;

/// <summary>A playback session: its item, how the item plays, and the URL of the stream it plays from.</summary>
public sealed record PlaybackSession(string Id, string ItemId, PlaybackDecision Decision, string StreamUrl);

/// <summary>
/// Starts playback sessions, each with the server's decision for its item and browser. Each session is a media token in
/// <see cref="ServerMediaTokenStore"/>, its id the token, so it lasts as its stream does and can be read again by its id
/// until then. A session records no play.
/// </summary>
public sealed class PlaybackSessionService(
    ServerMediaTokenStore tokens,
    PlaybackDecisionService decisions,
    PlaybackStreamService streams)
{
    /// <summary>
    /// Starts a session for <paramref name="item"/>, which the caller has found playable. A direct session streams the
    /// file through its own media URL, and a remux or transcode session its HLS stream, <see cref="PlaybackStreamService"/>'s,
    /// through a playlist under that URL.
    /// </summary>
    public async Task<PlaybackSession> StartAsync(
        CatalogPlaybackItem item,
        PlaybackClientHints hints,
        bool directPlaybackFailed,
        CancellationToken cancellationToken)
    {
        var decided = await decisions.DecideAsync(item, hints, directPlaybackFailed, cancellationToken);
        var decision = decided.Decision;
        var direct = decision.Mode == PlaybackMode.Direct;
        var session = tokens.CreateSession(
            direct ? item.FullPath : null,
            id => new PlaybackSession(id, item.Id, decision, direct ? ServerMediaTokenStore.MediaUrl(id) : PlaybackStreamService.PlaylistUrl(id)));
        if (!direct)
        {
            streams.Add(session.Id, item, decided);
        }

        return session;
    }

    /// <summary>
    /// The session with this id, read as a use of it, or null for an id the server never gave, gave before it last
    /// started, or whose session expired.
    /// </summary>
    public PlaybackSession? Find(string playbackSessionId) => tokens.FindSession(playbackSessionId.Trim());
}
