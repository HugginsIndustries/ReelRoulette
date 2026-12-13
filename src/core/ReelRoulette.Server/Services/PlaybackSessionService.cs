using ReelRoulette.Core.Library;
using ReelRoulette.Core.Playback;

namespace ReelRoulette.Server.Services;

/// <summary>
/// A playback session: its item, with the item's file name and title as the session started, how the item plays, the URL
/// of the stream it plays from, and the client that started it, if it said: <paramref name="ClientId"/>, its
/// installation, and <paramref name="ClientSessionId"/>, its page, which the WebUI keeps per tab, <c>sessionId</c> in the
/// API.
/// </summary>
public sealed record PlaybackSession(
    string Id,
    string ItemId,
    string FileName,
    string? Title,
    PlaybackDecision Decision,
    string StreamUrl,
    string? ClientId = null,
    string? ClientSessionId = null);

/// <summary>A live playback session, when it was last used, and what its stream is doing.</summary>
public sealed record PlaybackSessionActivity(PlaybackSession Session, DateTimeOffset LastUse, PlaybackStreamActivity Stream);

/// <summary>
/// The live playback sessions, the most recently used first, and the encode slots: how many runs that encode the video
/// may go at once, how many hold a slot, and how many requests wait for one.
/// </summary>
public sealed record PlaybackDiagnostics(
    int MaxConcurrentVideoEncodes,
    int VideoEncodesRunning,
    int VideoEncodesWaiting,
    IReadOnlyList<PlaybackSessionActivity> Sessions);

/// <summary>
/// Starts playback sessions, each with the server's decision for its item and browser. Each session is a media token in
/// <see cref="ServerMediaTokenStore"/>, its id the token, so it lasts as its stream does and can be read again by its id
/// until then. A page plays one video at a time, so a session ends the remux and transcode sessions its page started
/// before it, stopping their runs, in the order the starts arrived: a start whose decision is slow, such as one that
/// probes its video first, ends as it starts once a newer start from its page has finished. A session records no play.
/// </summary>
public sealed class PlaybackSessionService(
    ServerMediaTokenStore tokens,
    PlaybackDecisionService decisions,
    PlaybackStreamService streams)
{
    /// <summary>
    /// A ticket for a session start, which the route takes as the request arrives, before it checks the item's file and
    /// the server decides how it plays, either of which can be slow, as on a network share, so a page's starts keep the
    /// order they arrived in.
    /// </summary>
    public long TakeTicket() => tokens.TakeTicket();

    /// <summary>
    /// Starts a session for <paramref name="item"/>, which the caller has found playable. A direct session streams the
    /// file through its own media URL, and a remux or transcode session its HLS stream, <see cref="PlaybackStreamService"/>'s,
    /// through a playlist under that URL. A session from page <paramref name="clientSessionId"/> ends that page's remux and
    /// transcode sessions from starts that arrived before it, by <paramref name="ticket"/>, whatever its own mode, and
    /// leaves its direct ones, which hold nothing but a token; a start that arrived before one of its page's sessions ends
    /// at once, its stream never made.
    /// </summary>
    /// <param name="ticket">The start's ticket, from <see cref="TakeTicket"/> as its request arrived.</param>
    public async Task<PlaybackSession> StartAsync(
        CatalogPlaybackItem item,
        PlaybackClientHints hints,
        bool playbackFailed,
        string? clientId,
        string? clientSessionId,
        long ticket,
        CancellationToken cancellationToken)
    {
        var decided = await decisions.DecideAsync(item, hints, playbackFailed, cancellationToken);
        var decision = decided.Decision;
        var direct = decision.Mode == PlaybackMode.Direct;
        var page = string.IsNullOrWhiteSpace(clientSessionId) ? null : clientSessionId.Trim();
        var (session, kept) = tokens.CreateSession(
            direct ? item.FullPath : null,
            id => new PlaybackSession(
                id,
                item.Id,
                item.FileName,
                item.Title,
                decision,
                direct ? ServerMediaTokenStore.MediaUrl(id) : PlaybackStreamService.PlaylistUrl(id),
                string.IsNullOrWhiteSpace(clientId) ? null : clientId.Trim(),
                page),
            ticket,
            replaces: earlier => earlier.Decision.Mode != PlaybackMode.Direct);
        if (kept && !direct)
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

    /// <summary>The live sessions and the encode slots, for diagnostics, without reading any session as a use.</summary>
    public PlaybackDiagnostics Diagnostics()
    {
        var (running, waiting) = streams.EncodeSlotsInUse();
        return new PlaybackDiagnostics(
            streams.EncodeLimit,
            running,
            waiting,
            tokens.ListSessions()
                .Select(listed => new PlaybackSessionActivity(listed.Session, listed.LastUse, streams.Activity(listed.Session.Id)))
                .ToList());
    }
}
