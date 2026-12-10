using System.Text.Json.Nodes;
using ReelRoulette.Core.Filtering;
using ReelRoulette.Core.Library;
using ReelRoulette.Core.Playback;

namespace ReelRoulette.Server.Services;

/// <summary>
/// Decides how an item plays for a browser: from the video's probe result kept in the catalog, probed at once and
/// stored when it has none, or its file changed since, and the browser's hints. Each decision is a <c>last.log</c>
/// entry, without file names or paths.
/// </summary>
public sealed class PlaybackDecisionService(
    LibraryCatalogHost catalog,
    VideoProbeService probes,
    ILogger<PlaybackDecisionService> logger)
{
    internal const string LogComponent = "playback.decision";
    internal const string LogOperation = "Decide";

    /// <summary>
    /// Decides for <paramref name="item"/>, which the caller has found playable. Nothing remembers that direct playback
    /// failed: <paramref name="directPlaybackFailed"/> is this request's alone.
    /// </summary>
    public async Task<PlaybackDecision> DecideAsync(
        CatalogPlaybackItem item,
        PlaybackClientHints hints,
        bool directPlaybackFailed,
        CancellationToken cancellationToken)
    {
        var mediaType = (MediaTypeValue)item.MediaType;
        VideoProbe? probe = null;
        var probed = false;
        if (mediaType == MediaTypeValue.Video)
        {
            (probe, probed) = await CurrentProbeAsync(item, cancellationToken);
        }

        var decision = PlaybackDecisionEngine.Decide(mediaType, probe, Path.GetExtension(item.FullPath), hints, directPlaybackFailed);
        Log(item, decision, probe, directPlaybackFailed, probed);
        return decision;
    }

    /// <summary>
    /// The video's stored probe result while its file has the size and write time it was read from; otherwise a probe
    /// now, stored with its duration, or null when that probe fails.
    /// </summary>
    private async Task<(VideoProbe? Probe, bool Probed)> CurrentProbeAsync(CatalogPlaybackItem item, CancellationToken cancellationToken)
    {
        var stamp = ReadStamp(item.FullPath);
        var stored = catalog.Session.ReadVideoProbe(item.Id);
        if (stored is not null && stamp is { } current && stored.Stamp.Matches(current.SizeBytes, current.LastWriteTimeUtc))
        {
            return (stored.Probe, false);
        }

        var probe = await probes.ProbeForPlayAsync(item.FullPath, cancellationToken);
        if (probe is not null && stamp is { } read)
        {
            catalog.Session.SetVideoProbe(item.Id, probe, read);
        }

        return (probe, true);
    }

    /// <summary>The file's size and write time now, or null when they can't be read.</summary>
    private static FileStamp? ReadStamp(string fullPath)
    {
        try
        {
            var info = new FileInfo(fullPath);
            return info.Exists ? new FileStamp(info.Length, info.LastWriteTimeUtc) : null;
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            return null;
        }
    }

    private void Log(CatalogPlaybackItem item, PlaybackDecision decision, VideoProbe? probe, bool directPlaybackFailed, bool probed)
    {
        var data = new JsonObject
        {
            ["itemId"] = item.Id,
            ["mode"] = decision.Mode.Name(),
            ["delivery"] = decision.Delivery.Name(),
            ["reason"] = decision.Reason.Name(),
            ["directPlaybackFailed"] = directPlaybackFailed,
            ["probed"] = probed
        };
        if (probe is not null)
        {
            data["format"] = probe.Format;
            data["videoCodec"] = probe.FirstVideo?.Codec;
            data["pixelFormat"] = probe.FirstVideo?.PixelFormat;
            data["audioCodec"] = probe.FirstAudio?.Codec;
        }

        using var scope = logger.BeginScope(new ServerLogFields(ServerLogCategory.Action, LogComponent, LogOperation, data));
        logger.LogInformation(
            "Playback of item {ItemId} decided {Mode} ({Reason}).",
            item.Id,
            decision.Mode.Name(),
            decision.Reason.Name());
    }
}
