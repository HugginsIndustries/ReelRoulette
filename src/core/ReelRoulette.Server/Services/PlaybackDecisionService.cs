using System.Text.Json.Nodes;
using ReelRoulette.Core.Filtering;
using ReelRoulette.Core.Library;
using ReelRoulette.Core.Playback;

namespace ReelRoulette.Server.Services;

/// <summary>
/// A play's decision; the video's probe result it was made from, or null for a photo or a failed probe; and when the
/// decision copies the video, its keyframe times, read from its container's index, which a copied video's segments start
/// at, or else null.
/// </summary>
public sealed record DecidedPlayback(PlaybackDecision Decision, VideoProbe? Probe, IReadOnlyList<TimeSpan>? KeyframeTimes = null);

/// <summary>
/// Decides how an item plays for a browser: from the video's probe result kept in the catalog, probed at once and
/// stored when it has none, or its file changed since, and the browser's hints. A decision that would copy the video
/// reads its keyframe index first, and is made again without copying it when the index can't be read. Each decision is a
/// <c>last.log</c> entry, without file names or paths.
/// </summary>
public sealed class PlaybackDecisionService(
    LibraryCatalogHost catalog,
    VideoProbeService probes,
    ILogger<PlaybackDecisionService> logger)
{
    internal const string LogComponent = "playback.decision";
    internal const string LogOperation = "Decide";

    /// <summary>
    /// How long reading a keyframe index may take before the decision goes without it. An index is a few small reads, even
    /// over a network share.
    /// </summary>
    internal static readonly TimeSpan KeyframeIndexTimeLimit = TimeSpan.FromSeconds(10);

    private Func<string, CancellationToken, Task<IReadOnlyList<TimeSpan>?>> _readKeyframeIndex = ReadKeyframeIndexAsync;

    /// <summary>
    /// Decides for <paramref name="item"/>, which the caller has found playable. Nothing remembers that the browser failed
    /// to play the item: <paramref name="playbackFailed"/> is this request's alone.
    /// </summary>
    public async Task<DecidedPlayback> DecideAsync(
        CatalogPlaybackItem item,
        PlaybackClientHints hints,
        bool playbackFailed,
        CancellationToken cancellationToken)
    {
        var mediaType = (MediaTypeValue)item.MediaType;
        VideoProbe? probe = null;
        var probed = false;
        if (mediaType == MediaTypeValue.Video)
        {
            (probe, probed) = await CurrentProbeAsync(item, cancellationToken);
        }

        var extension = Path.GetExtension(item.FullPath);
        var decision = PlaybackDecisionEngine.Decide(mediaType, probe, extension, hints, playbackFailed);
        IReadOnlyList<TimeSpan>? keyframeTimes = null;
        bool? keyframeIndexRead = null;
        if (decision.CopiesVideo)
        {
            keyframeTimes = await ReadKeyframeIndexWithinLimitAsync(item.FullPath, cancellationToken);
            keyframeIndexRead = keyframeTimes is not null;
            if (keyframeTimes is null)
            {
                decision = PlaybackDecisionEngine.Decide(mediaType, probe, extension, hints, playbackFailed, keyframeIndexUnreadable: true);
            }
        }

        Log(item, decision, probe, playbackFailed, probed, keyframeIndexRead);
        return new DecidedPlayback(decision, probe, keyframeTimes);
    }

    /// <summary>Reads keyframe indexes with <paramref name="read"/>, which answers null for a file without one it reads.</summary>
    internal void SetKeyframeIndexReader(Func<string, CancellationToken, Task<IReadOnlyList<TimeSpan>?>> read) =>
        _readKeyframeIndex = read;

    /// <summary>The file's keyframe times, or null when they can't be read within <see cref="KeyframeIndexTimeLimit"/>.</summary>
    private async Task<IReadOnlyList<TimeSpan>?> ReadKeyframeIndexWithinLimitAsync(string fullPath, CancellationToken cancellationToken)
    {
        using var limit = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        limit.CancelAfter(KeyframeIndexTimeLimit);
        try
        {
            return await _readKeyframeIndex(fullPath, limit.Token);
        }
        catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
        {
            return null;
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            return null;
        }
    }

    private static async Task<IReadOnlyList<TimeSpan>?> ReadKeyframeIndexAsync(string fullPath, CancellationToken cancellationToken)
    {
        await using var stream = new FileStream(
            fullPath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete, bufferSize: 4096, useAsync: true);
        return await KeyframeIndex.ReadAsync(stream, cancellationToken);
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

    /// <param name="keyframeIndexRead">Whether the video's keyframe index was read, or null when it wasn't needed.</param>
    private void Log(
        CatalogPlaybackItem item,
        PlaybackDecision decision,
        VideoProbe? probe,
        bool playbackFailed,
        bool probed,
        bool? keyframeIndexRead)
    {
        var data = new JsonObject
        {
            ["itemId"] = item.Id,
            ["mode"] = decision.Mode.Name(),
            ["delivery"] = decision.Delivery.Name(),
            ["reason"] = decision.Reason.Name(),
            ["copiesVideo"] = decision.CopiesVideo,
            ["copiesAudio"] = decision.CopiesAudio,
            ["playbackFailed"] = playbackFailed,
            ["probed"] = probed
        };
        if (keyframeIndexRead is { } read)
        {
            data["keyframeIndexRead"] = read;
        }

        if (probe is not null)
        {
            data["format"] = probe.Format;
            data["videoCodec"] = probe.FirstVideo?.Codec;
            data["pixelFormat"] = probe.FirstVideo?.PixelFormat;
            data["audioCodec"] = probe.FirstAudio?.Codec;
            // Laced sound converts in a browser that doesn't play it whole, under audioNotCopyable when the sound is encoded.
            data["firstAudioLaced"] = probe.FirstAudioLaced;
        }

        using var scope = logger.BeginScope(new ServerLogFields(ServerLogCategory.Action, LogComponent, LogOperation, data));
        logger.LogInformation(
            "Playback of item {ItemId} decided {Mode} ({Reason}).",
            item.Id,
            decision.Mode.Name(),
            decision.Reason.Name());
    }
}
