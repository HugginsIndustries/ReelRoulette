using System.Globalization;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace ReelRoulette.Core.Playback;

/// <summary>What a stream of a video is.</summary>
public enum VideoProbeStreamKind
{
    Video,
    Audio,
    Subtitle,
    Data
}

/// <summary>
/// One stream of a probed video: the fields a playback decision reads, and no stream's tags, which can hold file names,
/// such as an attached picture's. A subtitle or data stream has only its kind, codec, and tag.
/// </summary>
public sealed record VideoProbeStream
{
    public required VideoProbeStreamKind Kind { get; init; }

    /// <summary>ffprobe's codec name, such as <c>h264</c> or <c>aac</c>.</summary>
    public required string Codec { get; init; }

    /// <summary>The container's four-character code for the codec, such as <c>hvc1</c> or <c>hev1</c>, or null when it has none.</summary>
    public string? Tag { get; init; }

    public string? Profile { get; init; }
    public int? Level { get; init; }

    /// <summary>The video's pixel format, such as <c>yuv420p10le</c>, which gives its bit depth and chroma subsampling.</summary>
    public string? PixelFormat { get; init; }

    public int? Width { get; init; }
    public int? Height { get; init; }

    /// <summary>The video's transfer characteristics, such as <c>smpte2084</c> for HDR10, when the stream gives them.</summary>
    public string? Transfer { get; init; }

    public int? Channels { get; init; }
    public int? SampleRate { get; init; }
}

/// <summary>
/// The fields of a video's ffprobe output a playback decision needs, as the catalog keeps them, as compact JSON, with
/// each item: the container's format, its bit rate and duration, and each video, audio, subtitle, and data stream in the
/// file's order. ffprobe's whole output averaged about 7 KB a video, and these fields a median of 386 bytes and at most
/// 586, over 62 videos of a 20,319-video library (measured 2026-12-09, ffprobe n9.1 on a Ryzen 9 7950X running CachyOS).
/// Subtitle and data streams added nothing to 25 other videos, and to 25 films a median of 37 bytes and at most 703
/// (measured 2026-12-11, the same way).
/// </summary>
public sealed record VideoProbe
{
    /// <summary>ffprobe's format name, such as <c>mov,mp4,m4a,3gp,3g2,mj2</c> or <c>matroska,webm</c>.</summary>
    public required string Format { get; init; }

    public long? BitRate { get; init; }

    /// <summary>The video's length: the container's, or else its first video stream's.</summary>
    public required double DurationSeconds { get; init; }

    public IReadOnlyList<VideoProbeStream> Streams { get; init; } = [];

    /// <summary>
    /// Whether the first audio stream's frames are laced, several to a block, as mkvmerge writes audio by default, which
    /// ffprobe doesn't report, so it's read from the file itself (<see cref="MatroskaReader"/>). Only a Matroska or WebM
    /// file's sound is laced, and the result keeps it only when true.
    /// </summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public bool FirstAudioLaced { get; init; }

    private static readonly JsonSerializerOptions StoredJsonOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
        Converters = { new JsonStringEnumConverter(JsonNamingPolicy.CamelCase) }
    };

    /// <summary>The first video stream, or null for a file with none.</summary>
    [JsonIgnore]
    public VideoProbeStream? FirstVideo => Streams.FirstOrDefault(stream => stream.Kind == VideoProbeStreamKind.Video);

    /// <summary>The first audio stream, the one a browser plays, or null for a file with none.</summary>
    [JsonIgnore]
    public VideoProbeStream? FirstAudio => Streams.FirstOrDefault(stream => stream.Kind == VideoProbeStreamKind.Audio);

    /// <summary>Whether ffprobe names the container Matroska or WebM, which it names alike.</summary>
    [JsonIgnore]
    public bool IsMatroska => FormatNames.Contains("matroska") || FormatNames.Contains("webm");

    /// <summary>ffprobe's format name split into the names it gives the container, such as <c>mov</c> and <c>mp4</c>.</summary>
    [JsonIgnore]
    public IReadOnlyList<string> FormatNames => Format.Split(',', StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries);

    /// <summary>The video's length as ticks, as the catalog keeps an item's duration.</summary>
    [JsonIgnore]
    public long DurationTicks => TimeSpan.FromSeconds(DurationSeconds).Ticks;

    /// <summary>The result as the catalog keeps it: compact JSON, without the fields the file doesn't give.</summary>
    public string ToStoredJson() => JsonSerializer.Serialize(this, StoredJsonOptions);

    /// <summary>A result the catalog kept, or null for none.</summary>
    public static VideoProbe? FromStoredJson(string? json) =>
        string.IsNullOrWhiteSpace(json) ? null : JsonSerializer.Deserialize<VideoProbe>(json, StoredJsonOptions);

    /// <summary>
    /// The result in ffprobe's <c>-show_format -show_streams -of json</c> output, or null when it holds none: output that
    /// isn't ffprobe's, or a video without a positive duration, which counts as a failed probe, so the next refresh
    /// probes it again. Attached pictures, such as cover art, are left out: ffprobe lists them as video streams.
    /// </summary>
    public static VideoProbe? FromFfprobeOutput(string? output)
    {
        if (string.IsNullOrWhiteSpace(output))
        {
            return null;
        }

        try
        {
            using var document = JsonDocument.Parse(output);
            var root = document.RootElement;
            if (!root.TryGetProperty("format", out var format) || format.ValueKind != JsonValueKind.Object ||
                ReadString(format, "format_name") is not { } formatName)
            {
                return null;
            }

            var streams = new List<VideoProbeStream>();
            double? firstVideoDuration = null;
            if (root.TryGetProperty("streams", out var streamElements) && streamElements.ValueKind == JsonValueKind.Array)
            {
                foreach (var element in streamElements.EnumerateArray())
                {
                    if (ReadStream(element) is not { } stream)
                    {
                        continue;
                    }

                    if (stream.Kind == VideoProbeStreamKind.Video && !streams.Any(kept => kept.Kind == VideoProbeStreamKind.Video))
                    {
                        firstVideoDuration = ReadPositiveDouble(element, "duration");
                    }

                    streams.Add(stream);
                }
            }

            var duration = ReadPositiveDouble(format, "duration") ?? firstVideoDuration;
            if (duration is not > 0)
            {
                return null;
            }

            return new VideoProbe
            {
                Format = formatName,
                BitRate = ReadLong(format, "bit_rate"),
                DurationSeconds = duration.Value,
                Streams = streams
            };
        }
        catch (JsonException)
        {
            return null;
        }
    }

    /// <summary>
    /// A video, audio, subtitle, or data stream ffprobe names a codec for, or null for any other stream, such as a font
    /// attached to an MKV, and for a video stream that is an attached picture.
    /// </summary>
    private static VideoProbeStream? ReadStream(JsonElement element)
    {
        var kind = ReadString(element, "codec_type") switch
        {
            "video" => VideoProbeStreamKind.Video,
            "audio" => VideoProbeStreamKind.Audio,
            "subtitle" => VideoProbeStreamKind.Subtitle,
            "data" => VideoProbeStreamKind.Data,
            _ => (VideoProbeStreamKind?)null
        };
        if (kind is null || ReadString(element, "codec_name") is not { } codec || IsAttachedPicture(element))
        {
            return null;
        }

        if (kind is VideoProbeStreamKind.Subtitle or VideoProbeStreamKind.Data)
        {
            return new VideoProbeStream { Kind = kind.Value, Codec = codec, Tag = ReadTag(element) };
        }

        var video = kind == VideoProbeStreamKind.Video;
        return new VideoProbeStream
        {
            Kind = kind.Value,
            Codec = codec,
            Tag = ReadTag(element),
            Profile = ReadString(element, "profile"),
            Level = ReadLevel(element),
            PixelFormat = video ? ReadString(element, "pix_fmt") : null,
            Width = video ? ReadInt(element, "width") : null,
            Height = video ? ReadInt(element, "height") : null,
            Transfer = video ? ReadString(element, "color_transfer") : null,
            Channels = video ? null : ReadInt(element, "channels"),
            SampleRate = video ? null : ReadInt(element, "sample_rate")
        };
    }

    private static bool IsAttachedPicture(JsonElement element) =>
        element.TryGetProperty("disposition", out var disposition) &&
        disposition.ValueKind == JsonValueKind.Object &&
        disposition.TryGetProperty("attached_pic", out var attached) &&
        attached.ValueKind == JsonValueKind.Number &&
        attached.GetInt32() != 0;

    /// <summary>
    /// The codec's four-character code, or null when the container has none: ffprobe writes a byte that isn't printable as
    /// <c>[n]</c>, such as Matroska's <c>[0][0][0][0]</c>, or a WAVE format tag in AVI such as <c>U[0][0][0]</c>.
    /// </summary>
    private static string? ReadTag(JsonElement element) =>
        ReadString(element, "codec_tag_string") is { } tag && !tag.Contains('[', StringComparison.Ordinal) ? tag : null;

    /// <summary>The codec's level, or null when ffprobe gives none, which it writes as -99.</summary>
    private static int? ReadLevel(JsonElement element) => ReadInt(element, "level") is int level and >= 0 ? level : null;

    private static string? ReadString(JsonElement element, string name) =>
        element.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String &&
        value.GetString() is { Length: > 0 } text && text != "unknown"
            ? text
            : null;

    /// <summary>A whole number, which ffprobe writes as a number or, for some fields, as text.</summary>
    private static long? ReadLong(JsonElement element, string name)
    {
        if (!element.TryGetProperty(name, out var value))
        {
            return null;
        }

        return value.ValueKind switch
        {
            JsonValueKind.Number when value.TryGetInt64(out var number) => number,
            JsonValueKind.String when long.TryParse(value.GetString(), NumberStyles.Integer, CultureInfo.InvariantCulture, out var parsed) => parsed,
            _ => null
        };
    }

    private static int? ReadInt(JsonElement element, string name) =>
        ReadLong(element, name) is long value and >= int.MinValue and <= int.MaxValue ? (int)value : null;

    /// <summary>A positive number of seconds, which ffprobe writes as text.</summary>
    private static double? ReadPositiveDouble(JsonElement element, string name) =>
        element.TryGetProperty(name, out var value) &&
        value.ValueKind == JsonValueKind.String &&
        double.TryParse(value.GetString(), NumberStyles.Float, CultureInfo.InvariantCulture, out var seconds) &&
        seconds > 0
            ? seconds
            : null;
}
