using System.Diagnostics;
using System.Globalization;
using System.Text.Json;
using Xunit;

namespace ReelRoulette.Core.Tests;

/// <summary>Runs ffmpeg and ffprobe for tests, which make their media with ffmpeg, since no media files are tracked.</summary>
internal static class MediaRun
{
    public static void Ffmpeg(params string[] arguments) =>
        Run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-nostdin", "-y", .. arguments]);

    /// <summary>
    /// Each stream's fields, by ffprobe's names for them, for the streams <paramref name="streams"/> picks, an ffprobe stream
    /// specifier such as <c>V:0</c>, or for every stream when it's null.
    /// </summary>
    public static List<Dictionary<string, string>> StreamFields(string path, string? streams = null)
    {
        string[] selection = streams is null ? [] : ["-select_streams", streams];
        return FfprobeJson("streams", [.. selection, "-show_streams", path]);
    }

    /// <summary>
    /// The <paramref name="fields"/> of each packet of the streams <paramref name="streams"/> picks, an ffprobe stream specifier
    /// such as <c>V:0</c>, in the file's order, within ffprobe's <paramref name="readIntervals"/> when they're given.
    /// </summary>
    public static List<Dictionary<string, string>> PacketFields(
        string path, string streams, IEnumerable<string> fields, string? readIntervals = null)
    {
        string[] intervals = readIntervals is null ? [] : ["-read_intervals", readIntervals];
        return FfprobeJson("packets", ["-select_streams", streams, .. intervals, "-show_entries", "packet=" + string.Join(',', fields), path]);
    }

    /// <summary>Each stream as <c>{kind} {codec} {profile} {pixel format} {size}</c> for video and <c>{kind} {codec} {profile} {channels}</c> for audio.</summary>
    public static List<string> ProbeStreams(string path) =>
        StreamFields(path)
            .Select(stream => stream["codec_type"] == "video"
                ? $"video {stream["codec_name"]} {stream["profile"]} {stream["pix_fmt"]} {stream["width"]}x{stream["height"]}"
                : $"audio {stream["codec_name"]} {stream["profile"]} {stream["channels"]}")
            .ToList();

    /// <summary>The presentation times of the first video stream's keyframes, in seconds, as ffprobe reads them, in time order.</summary>
    public static List<double> KeyframeTimes(string path) =>
        PacketFields(path, "V:0", ["pts_time", "flags"])
            .Where(packet => packet["flags"].Contains('K'))
            .Select(packet => double.Parse(packet["pts_time"], CultureInfo.InvariantCulture))
            .Order()
            .ToList();

    /// <summary>An MP4 file's top-level boxes, each as its type, where it starts, and its size, header included.</summary>
    public static List<(string Type, long Offset, long Size)> TopLevelBoxes(string path)
    {
        var bytes = File.ReadAllBytes(path);
        var boxes = new List<(string, long, long)>();
        for (long offset = 0; offset + 8 <= bytes.Length;)
        {
            var size = System.Buffers.Binary.BinaryPrimitives.ReadUInt32BigEndian(bytes.AsSpan((int)offset));
            boxes.Add((System.Text.Encoding.Latin1.GetString(bytes, (int)offset + 4, 4), offset, size));
            offset += size;
        }

        return boxes;
    }

    /// <summary>The presentation time of the file's first video packet, in seconds.</summary>
    public static double FirstVideoTime(string path) =>
        double.Parse(PacketFields(path, "V:0", ["pts_time"], readIntervals: "%+#1")[0]["pts_time"], CultureInfo.InvariantCulture);

    /// <summary>
    /// The top-level fields of each entry in the <paramref name="section"/> array of ffprobe's JSON output for
    /// <paramref name="arguments"/>, leaving out nested sections such as tags and side data.
    /// </summary>
    /// <remarks>
    /// JSON, since ffprobe's CSV writer in 8.0 and 9.0 writes a separator where a nested section starts, even one with no
    /// field to print, so an AC-3 stream's side data leaves a trailing comma: see compact_print_section_header in
    /// https://raw.githubusercontent.com/FFmpeg/FFmpeg/n9.0/fftools/textformat/tf_compact.c.
    /// </remarks>
    private static List<Dictionary<string, string>> FfprobeJson(string section, string[] arguments)
    {
        using var output = JsonDocument.Parse(Run("ffprobe", ["-v", "error", "-of", "json", .. arguments]));
        return output.RootElement.GetProperty(section).EnumerateArray()
            .Select(entry => entry.EnumerateObject()
                .Where(field => field.Value.ValueKind is JsonValueKind.String or JsonValueKind.Number)
                .ToDictionary(field => field.Name, field => field.Value.ToString()))
            .ToList();
    }

    private static string Run(string tool, IEnumerable<string> arguments)
    {
        var startInfo = new ProcessStartInfo
        {
            FileName = tool,
            UseShellExecute = false,
            RedirectStandardOutput = true,
            RedirectStandardError = true
        };
        foreach (var argument in arguments)
        {
            startInfo.ArgumentList.Add(argument);
        }

        using var process = Process.Start(startInfo)!;
        var output = process.StandardOutput.ReadToEndAsync();
        var error = process.StandardError.ReadToEnd();
        process.WaitForExit();
        Assert.True(process.ExitCode == 0, $"{tool} failed: {error}");
        return output.Result;
    }
}
