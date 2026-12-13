using ReelRoulette.Core.Playback;
using ReelRoulette.Server.Services;

namespace ReelRoulette.Core.Tests;

internal static class DirectSessions
{
    /// <summary>
    /// Issues a direct playback session's token, which streams <paramref name="fullPath"/> through
    /// <c>GET /api/media/{token}</c>, as a session start does for a file the browser plays as it is. Returns its id.
    /// </summary>
    public static string StartDirectSession(this ServerMediaTokenStore tokens, string fullPath) =>
        tokens.CreateSession(
            fullPath,
            id => new PlaybackSession(
                id,
                "video",
                Path.GetFileName(fullPath),
                null,
                new PlaybackDecision(PlaybackMode.Direct, PlaybackDelivery.Progressive, PlaybackDecisionReason.DirectPlayable),
                ServerMediaTokenStore.MediaUrl(id)),
            tokens.TakeTicket()).Session.Id;
}
