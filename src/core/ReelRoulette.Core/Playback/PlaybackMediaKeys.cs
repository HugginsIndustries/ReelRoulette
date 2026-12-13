namespace ReelRoulette.Core.Playback;

/// <summary>
/// The fixed keys a browser's hints name containers and codecs by, and the key of a probed video's container and
/// streams. A container or codec without a key is one no browser is counted on to play, so it's never among the hints.
/// </summary>
public static class PlaybackMediaKeys
{
    /// <summary>MP4 and M4V.</summary>
    public const string Mp4 = "mp4";

    /// <summary>QuickTime's MOV, which the media route serves as <c>video/quicktime</c>.</summary>
    public const string Mov = "mov";

    /// <summary>WebM, by its <c>.webm</c> extension.</summary>
    public const string Webm = "webm";

    /// <summary>
    /// Matroska, such as MKV, which the media route serves untyped, as <c>application/octet-stream</c>, since .NET's type
    /// table has no <c>.mkv</c>, so a browser plays it by sniffing its content.
    /// </summary>
    public const string Matroska = "matroska";

    public const string Avi = "avi";

    /// <summary>WMV and WMA.</summary>
    public const string Asf = "asf";

    /// <summary>MPEG program and transport streams, such as MPG and TS.</summary>
    public const string Mpeg = "mpeg";

    public static IReadOnlyList<string> Containers { get; } = [Mp4, Mov, Webm, Matroska, Avi, Asf, Mpeg];

    /// <summary>The video codec keys, each for 4:2:0 video, 8-bit unless it says 10-bit.</summary>
    public static IReadOnlyList<string> VideoCodecs { get; } =
        ["h264", "h264-10bit", "hevc", "hevc-10bit", "vp8", "vp9", "vp9-10bit", "av1", "av1-10bit"];

    /// <summary>The audio codec keys, which are ffprobe's codec names.</summary>
    public static IReadOnlyList<string> AudioCodecs { get; } = ["aac", "mp3", "opus", "vorbis", "flac", "ac3", "eac3"];

    /// <summary>
    /// The video codecs a remux or transcode copies into its HLS stream's fMP4 segments: each has a sample entry registered
    /// for MP4 (https://mp4ra.org/registered-types/codecs), and ffmpeg's MP4 muxer writes it. VP8's <c>vp08</c> is
    /// registered, but ffmpeg's muxer refuses VP8 (measured 2026-12-10, ffmpeg n9.1 on the developer's desktop), so VP8 is
    /// encoded again.
    /// </summary>
    private static readonly HashSet<string> HlsVideoCodecs = new(StringComparer.Ordinal) { "h264", "hevc", "vp9", "av1" };

    /// <summary>
    /// The audio codecs a remux or transcode copies into its HLS stream: the ones Apple's HLS Authoring Specification
    /// lists for stereo and multichannel audio (sections 2.2 and 2.5,
    /// https://developer.apple.com/documentation/http-live-streaming/hls-authoring-specification-for-apple-devices), since
    /// Safari plays HLS itself, and hls.js plays them in every other browser. Opus and MP3 aren't among them, though a
    /// browser can decode them, and Safari on the iPad loaded nothing of a stream that copied Opus 5.1 or 7.1 AAC, so
    /// they're encoded, as Vorbis is, which MP4 has no registered sample entry for.
    /// </summary>
    private static readonly HashSet<string> HlsAudioCodecs = new(StringComparer.Ordinal) { "aac", "flac", "ac3", "eac3" };

    /// <summary>
    /// The most channels of AAC a remux or transcode copies into its HLS stream: 5.1, the most the specification's surround
    /// table lists for AAC.
    /// </summary>
    private const int HlsAacChannelLimit = 6;

    // The video codecs with a 10-bit key; VP8 has none.
    private static readonly HashSet<string> TenBitVideoCodecs = new(StringComparer.Ordinal) { "h264", "hevc", "vp9", "av1" };

    private static readonly HashSet<string> EightBit420PixelFormats = new(StringComparer.Ordinal) { "yuv420p", "yuvj420p", "nv12" };
    private static readonly HashSet<string> TenBit420PixelFormats = new(StringComparer.Ordinal) { "yuv420p10le", "yuv420p10be", "p010le" };

    /// <summary>
    /// Whether the probed video's container keeps a keyframe index the server reads: an MP4 or MOV's sample table, or a
    /// Matroska or WebM file's Cues, read by <see cref="KeyframeIndex"/>.
    /// </summary>
    public static bool KeepsKeyframeIndex(VideoProbe probe)
    {
        var names = probe.Format.Split(',', StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries);
        return names.Contains("mp4") || names.Contains("mov") || names.Contains("matroska") || names.Contains("webm");
    }

    /// <summary>
    /// The probed video's container key, from ffprobe's format and the file's extension, such as <c>.mov</c>, or null for
    /// a container without one. ffprobe names MP4 and MOV alike, and Matroska and WebM alike, while the media route types
    /// each file by its extension, such as a <c>.mov</c> as <c>video/quicktime</c>, and an <c>.mkv</c> not at all, so the
    /// extension tells them apart.
    /// </summary>
    public static string? Container(VideoProbe probe, string? fileExtension)
    {
        var names = probe.Format.Split(',', StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries);
        var extension = fileExtension?.TrimStart('.').ToLowerInvariant();
        if (names.Contains("mp4") || names.Contains("mov"))
        {
            return HasHevcParameterSetsInItsSamples(probe) ? null : extension == "mov" ? Mov : Mp4;
        }

        if (names.Contains("matroska") || names.Contains("webm"))
        {
            return extension == "webm" ? Webm : Matroska;
        }

        if (names.Contains("avi"))
        {
            return Avi;
        }

        if (names.Contains("asf"))
        {
            return Asf;
        }

        return names.Contains("mpeg") || names.Contains("mpegts") ? Mpeg : null;
    }

    /// <summary>
    /// Whether an MP4's HEVC is tagged <c>hev1</c>, which keeps its parameter sets in the samples, as libx265 writes it
    /// unless told otherwise (measured 2026-12-09, on the developer's desktop). Apple's HLS authoring specification asks for <c>hvc1</c>, which keeps
    /// them in the sample description, and marks <c>hev1</c> "Use not recommended" (item 1.10 and the CODECS appendix,
    /// https://developer.apple.com/documentation/http-live-streaming/hls-authoring-specification-for-apple-devices, read
    /// 2026-12-09). Safari plays HEVC in MP4 only tagged <c>hvc1</c> (inferred), and a remux only retags the stream, so
    /// such a file has no container key and remuxes for a browser that decodes HEVC.
    /// </summary>
    private static bool HasHevcParameterSetsInItsSamples(VideoProbe probe) =>
        probe.FirstVideo is { Codec: "hevc", Tag: "hev1" };

    /// <summary>
    /// A video stream's codec key, from its codec and its pixel format, or null for a codec, bit depth, or chroma
    /// subsampling without one. The bit depth is read from the pixel format, since ffprobe gives one only for H.264, and a
    /// stream without a pixel format is read as 8-bit 4:2:0, the usual one.
    /// </summary>
    public static string? VideoCodec(VideoProbeStream stream)
    {
        var key = stream.Codec switch
        {
            "h264" or "hevc" or "vp8" or "vp9" or "av1" => stream.Codec,
            _ => null
        };
        if (key is null || stream.PixelFormat is null || EightBit420PixelFormats.Contains(stream.PixelFormat))
        {
            return key;
        }

        return TenBit420PixelFormats.Contains(stream.PixelFormat) && TenBitVideoCodecs.Contains(key) ? key + "-10bit" : null;
    }

    /// <summary>
    /// Whether a remux or transcode copies a video's video or audio stream into its HLS stream as it is, rather than
    /// encoding it, which is the same for every browser.
    /// </summary>
    public static bool CopiesIntoHls(VideoProbeStream stream) => stream.Kind == VideoProbeStreamKind.Video
        ? HlsVideoCodecs.Contains(stream.Codec)
        : HlsAudioCodecs.Contains(stream.Codec) && (stream.Codec != "aac" || stream.Channels <= HlsAacChannelLimit);

    /// <summary>An audio stream's codec key, or null for a codec without one.</summary>
    public static string? AudioCodec(VideoProbeStream stream) =>
        AudioCodecs.Contains(stream.Codec, StringComparer.Ordinal) ? stream.Codec : null;
}
