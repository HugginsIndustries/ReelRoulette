using ReelRoulette.Core.Filtering;

namespace ReelRoulette.Core.Playback;

/// <summary>How a play reaches the browser.</summary>
public enum PlaybackMode
{
    /// <summary>The file as it is.</summary>
    Direct,

    /// <summary>The file's streams, copied into a container the browser plays.</summary>
    Remux,

    /// <summary>The file's streams, encoded again into codecs the browser plays.</summary>
    Transcode
}

/// <summary>How a play's stream is delivered.</summary>
public enum PlaybackDelivery
{
    /// <summary>One file, read with range requests.</summary>
    Progressive,

    /// <summary>An HLS playlist of fragmented MP4 segments.</summary>
    HlsFmp4
}

/// <summary>Why a decision chose its mode, for troubleshooting.</summary>
public enum PlaybackDecisionReason
{
    /// <summary>A photo always shows as it is.</summary>
    Photo,

    /// <summary>The browser failed to play the file directly, which probe metadata can't foresee.</summary>
    DirectPlaybackFailed,

    /// <summary>The video couldn't be probed, so the browser tries it as it is.</summary>
    NoProbeResult,

    /// <summary>The browser doesn't decode the video's codec.</summary>
    VideoCodecNotPlayable,

    /// <summary>The browser doesn't decode the video's audio codec.</summary>
    AudioCodecNotPlayable,

    /// <summary>The browser decodes the codecs, but doesn't play their container.</summary>
    ContainerNotPlayable,

    /// <summary>The browser plays the container and decodes the codecs.</summary>
    DirectPlayable
}

/// <summary>A play's mode and delivery, and why.</summary>
public sealed record PlaybackDecision(PlaybackMode Mode, PlaybackDelivery Delivery, PlaybackDecisionReason Reason);

/// <summary>
/// What the browser says it plays, as keys from <see cref="PlaybackMediaKeys"/>: the containers it plays as one file, and
/// the video and audio codecs it decodes in MP4, which is what a remux or transcode delivers.
/// </summary>
public sealed record PlaybackClientHints(
    IReadOnlySet<string> Containers,
    IReadOnlySet<string> VideoCodecs,
    IReadOnlySet<string> AudioCodecs);

/// <summary>
/// Chooses how a play reaches the browser, from the item's probe result, its file's extension, and the browser's hints
/// alone, so the same inputs always give the same decision.
/// </summary>
public static class PlaybackDecisionEngine
{
    /// <param name="fileExtension">The file's extension, such as <c>.mov</c>, which tells containers ffprobe names alike apart.</param>
    public static PlaybackDecision Decide(
        MediaTypeValue mediaType,
        VideoProbe? probe,
        string? fileExtension,
        PlaybackClientHints hints,
        bool directPlaybackFailed)
    {
        if (mediaType == MediaTypeValue.Photo)
        {
            return Direct(PlaybackDecisionReason.Photo);
        }

        // A file the browser rejected can have a container and codecs like one it plays, so only a transcode is sure to play.
        if (directPlaybackFailed)
        {
            return Streamed(PlaybackMode.Transcode, PlaybackDecisionReason.DirectPlaybackFailed);
        }

        if (probe is null)
        {
            return Direct(PlaybackDecisionReason.NoProbeResult);
        }

        if (probe.FirstVideo is { } video && !Contains(hints.VideoCodecs, PlaybackMediaKeys.VideoCodec(video)))
        {
            return Streamed(PlaybackMode.Transcode, PlaybackDecisionReason.VideoCodecNotPlayable);
        }

        if (probe.FirstAudio is { } audio && !Contains(hints.AudioCodecs, PlaybackMediaKeys.AudioCodec(audio)))
        {
            return Streamed(PlaybackMode.Transcode, PlaybackDecisionReason.AudioCodecNotPlayable);
        }

        if (!Contains(hints.Containers, PlaybackMediaKeys.Container(probe, fileExtension)))
        {
            return Streamed(PlaybackMode.Remux, PlaybackDecisionReason.ContainerNotPlayable);
        }

        return Direct(PlaybackDecisionReason.DirectPlayable);
    }

    private static PlaybackDecision Direct(PlaybackDecisionReason reason) =>
        new(PlaybackMode.Direct, PlaybackDelivery.Progressive, reason);

    private static PlaybackDecision Streamed(PlaybackMode mode, PlaybackDecisionReason reason) =>
        new(mode, PlaybackDelivery.HlsFmp4, reason);

    private static bool Contains(IReadOnlySet<string> keys, string? key) => key is not null && keys.Contains(key);
}

/// <summary>The names a decision's mode, delivery, and reason go by in the API and in <c>last.log</c>.</summary>
public static class PlaybackDecisionNames
{
    public static string Name(this PlaybackMode mode) => mode switch
    {
        PlaybackMode.Direct => "direct",
        PlaybackMode.Remux => "remux",
        PlaybackMode.Transcode => "transcode",
        _ => throw new ArgumentOutOfRangeException(nameof(mode), mode, null)
    };

    public static string Name(this PlaybackDelivery delivery) => delivery switch
    {
        PlaybackDelivery.Progressive => "progressive",
        PlaybackDelivery.HlsFmp4 => "hls-fmp4",
        _ => throw new ArgumentOutOfRangeException(nameof(delivery), delivery, null)
    };

    public static string Name(this PlaybackDecisionReason reason) => reason switch
    {
        PlaybackDecisionReason.Photo => "photo",
        PlaybackDecisionReason.DirectPlaybackFailed => "directPlaybackFailed",
        PlaybackDecisionReason.NoProbeResult => "noProbeResult",
        PlaybackDecisionReason.VideoCodecNotPlayable => "videoCodecNotPlayable",
        PlaybackDecisionReason.AudioCodecNotPlayable => "audioCodecNotPlayable",
        PlaybackDecisionReason.ContainerNotPlayable => "containerNotPlayable",
        PlaybackDecisionReason.DirectPlayable => "directPlayable",
        _ => throw new ArgumentOutOfRangeException(nameof(reason), reason, null)
    };
}
