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

    /// <summary>The browser failed to play the item's last session, which probe metadata can't foresee.</summary>
    PlaybackFailed,

    /// <summary>The video couldn't be probed, so the browser tries it as it is.</summary>
    NoProbeResult,

    /// <summary>The browser doesn't decode the video's codec.</summary>
    VideoCodecNotPlayable,

    /// <summary>The browser doesn't decode the video's audio codec.</summary>
    AudioCodecNotPlayable,

    /// <summary>The browser decodes the codecs, but doesn't play their container.</summary>
    ContainerNotPlayable,

    /// <summary>
    /// The browser plays the container and decodes the codecs, but the file has a subtitle track a browser can hang on.
    /// </summary>
    SubtitleTrackNotPlayable,

    /// <summary>
    /// The browser plays the container and decodes the codecs, but the file's sound is laced, and the browser doesn't play
    /// laced sound whole.
    /// </summary>
    LacedAudioNotPlayable,

    /// <summary>
    /// The browser decodes the codecs, but the video plays as a stream, for its container, a subtitle track, or laced
    /// sound, and the stream copies its video but can't copy its audio as it is, so it encodes the audio.
    /// </summary>
    AudioNotCopyable,

    /// <summary>The browser plays the container and decodes the codecs.</summary>
    DirectPlayable
}

/// <summary>
/// A play's mode and delivery, and why, and which of the video's first video and audio streams a remux or transcode
/// copies as they are rather than encoding them again. A remux copies both, and direct playback neither.
/// </summary>
public sealed record PlaybackDecision(
    PlaybackMode Mode,
    PlaybackDelivery Delivery,
    PlaybackDecisionReason Reason,
    bool CopiesVideo = false,
    bool CopiesAudio = false)
{
    /// <summary>Whether the play's stream encodes the video again: a remux or transcode that doesn't copy it.</summary>
    public bool EncodesVideo => Mode != PlaybackMode.Direct && !CopiesVideo;
}

/// <summary>
/// What the browser says it plays, as keys from <see cref="PlaybackMediaKeys"/>: the containers it plays as one file, and
/// the video and audio codecs it decodes in MP4, which is what a remux or transcode delivers; and whether it plays an MKV's
/// or WebM's laced sound whole (<see cref="VideoProbe.FirstAudioLaced"/>).
/// </summary>
public sealed record PlaybackClientHints(
    IReadOnlySet<string> Containers,
    IReadOnlySet<string> VideoCodecs,
    IReadOnlySet<string> AudioCodecs,
    bool PlaysLacedAudio);

/// <summary>
/// Chooses how a play reaches the browser, from the item's probe result, its file's extension, the browser's hints, and
/// whether its keyframe index is readable, alone, so the same inputs always give the same decision.
/// </summary>
public static class PlaybackDecisionEngine
{
    /// <param name="fileExtension">The file's extension, such as <c>.mov</c>, which tells containers ffprobe names alike apart.</param>
    /// <param name="keyframeIndexUnreadable">
    /// Whether the file's keyframe index was read and couldn't be, as for an MKV without Cues. A copied video's segments are
    /// listed from that index, so a decision that would copy the video is made again with this set when the index is unreadable.
    /// </param>
    public static PlaybackDecision Decide(
        MediaTypeValue mediaType,
        VideoProbe? probe,
        string? fileExtension,
        PlaybackClientHints hints,
        bool playbackFailed,
        bool keyframeIndexUnreadable = false)
    {
        if (mediaType == MediaTypeValue.Photo)
        {
            return Direct(PlaybackDecisionReason.Photo);
        }

        // A file the browser rejected can have a container and codecs like one it plays, so only encoding both streams again
        // is sure to play.
        if (playbackFailed)
        {
            return Transcode(PlaybackDecisionReason.PlaybackFailed, copiesVideo: false, copiesAudio: false);
        }

        if (probe is null)
        {
            return Direct(PlaybackDecisionReason.NoProbeResult);
        }

        var videoPlayable = probe.FirstVideo is not { } video || Contains(hints.VideoCodecs, PlaybackMediaKeys.VideoCodec(video));
        var audioPlayable = probe.FirstAudio is not { } audio || Contains(hints.AudioCodecs, PlaybackMediaKeys.AudioCodec(audio));

        // A copied video can be cut only at its keyframes, so its segments are listed from the container's keyframe index.
        var videoCopyable = videoPlayable && probe.FirstVideo is { } copiedVideo && PlaybackMediaKeys.CopiesIntoHls(copiedVideo) &&
                            !keyframeIndexUnreadable && PlaybackMediaKeys.KeepsKeyframeIndex(probe);
        var audioCopyable = audioPlayable && (probe.FirstAudio is not { } copiedAudio || PlaybackMediaKeys.CopiesIntoHls(copiedAudio));
        if (!videoPlayable)
        {
            return Transcode(PlaybackDecisionReason.VideoCodecNotPlayable, copiesVideo: false, audioCopyable);
        }

        if (!audioPlayable)
        {
            return Transcode(PlaybackDecisionReason.AudioCodecNotPlayable, videoCopyable, copiesAudio: false);
        }

        if (!Contains(hints.Containers, PlaybackMediaKeys.Container(probe, fileExtension)))
        {
            return Converted(PlaybackDecisionReason.ContainerNotPlayable);
        }

        // Safari hung on MP4s with a VobSub track, loading nothing and reporting no error, so a file with one plays as a
        // stream, which leaves its subtitles out.
        if (probe.Streams.Any(stream => stream is { Kind: VideoProbeStreamKind.Subtitle, Codec: VobSubCodec }))
        {
            return Converted(PlaybackDecisionReason.SubtitleTrackNotPlayable);
        }

        // Firefox gives every frame of a laced block the block's time, and the path its sound takes into Web Audio, as
        // Enhanced audio's does, keeps only the first, so a stream, whose fragmented MP4 times each frame, plays it whole.
        if (probe.FirstAudioLaced && !hints.PlaysLacedAudio)
        {
            return Converted(PlaybackDecisionReason.LacedAudioNotPlayable);
        }

        return Direct(PlaybackDecisionReason.DirectPlayable);

        // A stream copies both when it can, since a remux costs far less than encoding. When only the audio keeps it from
        // copying both, the audio is the reason it transcodes.
        PlaybackDecision Converted(PlaybackDecisionReason reason) => (videoCopyable, audioCopyable) switch
        {
            (true, true) => new PlaybackDecision(PlaybackMode.Remux, PlaybackDelivery.HlsFmp4, reason, CopiesVideo: true, CopiesAudio: true),
            (true, false) => Transcode(PlaybackDecisionReason.AudioNotCopyable, copiesVideo: true, copiesAudio: false),
            _ => Transcode(reason, copiesVideo: false, audioCopyable)
        };
    }

    /// <summary>ffprobe's name for DVD bitmap subtitles, VobSub.</summary>
    private const string VobSubCodec = "dvd_subtitle";

    private static PlaybackDecision Direct(PlaybackDecisionReason reason) =>
        new(PlaybackMode.Direct, PlaybackDelivery.Progressive, reason);

    private static PlaybackDecision Transcode(PlaybackDecisionReason reason, bool copiesVideo, bool copiesAudio) =>
        new(PlaybackMode.Transcode, PlaybackDelivery.HlsFmp4, reason, copiesVideo, copiesAudio);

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
        PlaybackDecisionReason.PlaybackFailed => "playbackFailed",
        PlaybackDecisionReason.NoProbeResult => "noProbeResult",
        PlaybackDecisionReason.VideoCodecNotPlayable => "videoCodecNotPlayable",
        PlaybackDecisionReason.AudioCodecNotPlayable => "audioCodecNotPlayable",
        PlaybackDecisionReason.ContainerNotPlayable => "containerNotPlayable",
        PlaybackDecisionReason.SubtitleTrackNotPlayable => "subtitleTrackNotPlayable",
        PlaybackDecisionReason.LacedAudioNotPlayable => "lacedAudioNotPlayable",
        PlaybackDecisionReason.AudioNotCopyable => "audioNotCopyable",
        PlaybackDecisionReason.DirectPlayable => "directPlayable",
        _ => throw new ArgumentOutOfRangeException(nameof(reason), reason, null)
    };
}
