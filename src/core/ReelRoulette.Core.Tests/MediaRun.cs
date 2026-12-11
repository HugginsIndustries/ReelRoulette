using System.Diagnostics;
using System.Globalization;
using Xunit;

namespace ReelRoulette.Core.Tests;

/// <summary>Runs ffmpeg and ffprobe for tests, which make their media with ffmpeg, since no media files are tracked.</summary>
internal static class MediaRun
{
    public static void Ffmpeg(params string[] arguments) =>
        Run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-nostdin", "-y", .. arguments]);

    /// <summary>ffprobe's output for <paramref name="arguments"/>, after <c>-v error</c>.</summary>
    public static string Ffprobe(params string[] arguments) => Run("ffprobe", ["-v", "error", .. arguments]);

    /// <summary>Each stream as <c>{kind} {codec} {profile} {pixel format} {size}</c> for video and <c>{kind} {codec} {profile} {channels}</c> for audio.</summary>
    public static List<string> ProbeStreams(string path)
    {
        var output = Ffprobe(
            "-show_entries", "stream=codec_type,codec_name,profile,pix_fmt,width,height,channels", "-of", "csv=p=0:nk=0", path);
        return output.Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .Select(line => line.Split(',').Select(field => field.Split('=', 2)).ToDictionary(pair => pair[0], pair => pair[1]))
            .Select(stream => stream["codec_type"] == "video"
                ? $"video {stream["codec_name"]} {stream["profile"]} {stream["pix_fmt"]} {stream["width"]}x{stream["height"]}"
                : $"audio {stream["codec_name"]} {stream["profile"]} {stream["channels"]}")
            .ToList();
    }

    /// <summary>The presentation times of the first video stream's keyframes, in seconds, as ffprobe reads them, in time order.</summary>
    public static List<double> KeyframeTimes(string path) =>
        Ffprobe("-select_streams", "V:0", "-show_entries", "packet=pts_time,flags", "-of", "csv=p=0", path)
            .Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .Select(line => line.Split(','))
            .Where(fields => fields.Length >= 2 && fields[1].Contains('K'))
            .Select(fields => double.Parse(fields[0], CultureInfo.InvariantCulture))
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
    public static double FirstVideoTime(string path)
    {
        var output = Ffprobe("-select_streams", "V:0", "-show_entries", "packet=pts_time", "-read_intervals", "%+#1", "-of", "csv=p=0", path);
        return double.Parse(output.Split('\n', StringSplitOptions.RemoveEmptyEntries)[0].Trim().TrimEnd(','), CultureInfo.InvariantCulture);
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
