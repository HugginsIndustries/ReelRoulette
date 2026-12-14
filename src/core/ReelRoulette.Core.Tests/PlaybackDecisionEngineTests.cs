using System.Text.Json;
using ReelRoulette.Core.Filtering;
using ReelRoulette.Core.Playback;
using Xunit;

namespace ReelRoulette.Core.Tests;

public sealed class PlaybackDecisionEngineTests
{
    private static readonly string FixturePath =
        OpenApiSpec.RepoPath("src", "core", "ReelRoulette.Core.Tests", "Fixtures", "playback-decisions.json");

    [Fact]
    public void Decide_DecidesAsTheFixtureSays_AndTheSameEveryTime()
    {
        using var fixture = JsonDocument.Parse(File.ReadAllText(FixturePath));
        var hints = fixture.RootElement.GetProperty("hints").EnumerateObject()
            .ToDictionary(entry => entry.Name, entry => ReadHints(entry.Value));
        var probes = fixture.RootElement.GetProperty("probes").EnumerateObject()
            .ToDictionary(entry => entry.Name, entry => VideoProbe.FromStoredJson(entry.Value.GetRawText())!);
        var cases = fixture.RootElement.GetProperty("cases").EnumerateArray().ToList();
        Assert.NotEmpty(cases);

        // Every case that decides otherwise, so a rule's change shows each case it changes.
        var mismatches = new List<string>();
        foreach (var testCase in cases)
        {
            var name = testCase.GetProperty("name").GetString();
            var mediaType = testCase.GetProperty("mediaType").GetString() == "photo" ? MediaTypeValue.Photo : MediaTypeValue.Video;
            var probe = testCase.GetProperty("probe").GetString() is { } probeName ? probes[probeName] : null;
            var extension = testCase.GetProperty("extension").GetString();
            var clientHints = hints[testCase.GetProperty("hints").GetString()!];
            var playbackFailed = testCase.GetProperty("playbackFailed").GetBoolean();
            var keyframeIndexUnreadable = testCase.TryGetProperty("keyframeIndexUnreadable", out var unreadable) && unreadable.GetBoolean();
            var copies = testCase.TryGetProperty("copies", out var copied)
                ? copied.EnumerateArray().Select(stream => stream.GetString()).ToHashSet()
                : [];
            var expected = (
                testCase.GetProperty("mode").GetString(),
                testCase.GetProperty("delivery").GetString(),
                testCase.GetProperty("reason").GetString(),
                copies.Contains("video"),
                copies.Contains("audio"));

            var first = PlaybackDecisionEngine.Decide(mediaType, probe, extension, clientHints, playbackFailed, keyframeIndexUnreadable);
            var again = PlaybackDecisionEngine.Decide(mediaType, probe, extension, clientHints, playbackFailed, keyframeIndexUnreadable);

            if (expected != Names(first))
            {
                mismatches.Add($"{name}: expected {expected}, got {Names(first)}.");
            }

            Assert.Equal(first, again);
        }

        Assert.True(mismatches.Count == 0, string.Join(Environment.NewLine, mismatches));
    }

    [Fact]
    public void FixtureHints_NameOnlyKeysTheServerHas()
    {
        using var fixture = JsonDocument.Parse(File.ReadAllText(FixturePath));
        foreach (var entry in fixture.RootElement.GetProperty("hints").EnumerateObject())
        {
            var hints = ReadHints(entry.Value);
            Assert.Subset(PlaybackMediaKeys.Containers.ToHashSet(), hints.Containers.ToHashSet());
            Assert.Subset(PlaybackMediaKeys.VideoCodecs.ToHashSet(), hints.VideoCodecs.ToHashSet());
            Assert.Subset(PlaybackMediaKeys.AudioCodecs.ToHashSet(), hints.AudioCodecs.ToHashSet());
        }
    }

    [Theory]
    [InlineData("h264", "yuv420p", "h264")]
    [InlineData("h264", "yuvj420p", "h264")]
    [InlineData("h264", "yuv420p10le", "h264-10bit")]
    [InlineData("h264", "yuv422p", null)]
    [InlineData("hevc", "yuv420p10le", "hevc-10bit")]
    [InlineData("vp8", "yuv420p", "vp8")]
    [InlineData("vp8", "yuv420p10le", null)]
    [InlineData("vp9", "yuv420p10le", "vp9-10bit")]
    [InlineData("av1", "yuv444p", null)]
    [InlineData("mpeg4", "yuv420p", null)]
    [InlineData("h264", null, "h264")]
    public void VideoCodec_KeysTheCodecByItsPixelFormat(string codec, string? pixelFormat, string? expected)
    {
        var stream = new VideoProbeStream { Kind = VideoProbeStreamKind.Video, Codec = codec, PixelFormat = pixelFormat };

        Assert.Equal(expected, PlaybackMediaKeys.VideoCodec(stream));
    }

    [Theory]
    [InlineData("mov,mp4,m4a,3gp,3g2,mj2", ".mp4", "mp4")]
    [InlineData("mov,mp4,m4a,3gp,3g2,mj2", ".m4v", "mp4")]
    [InlineData("mov,mp4,m4a,3gp,3g2,mj2", ".mov", "mov")]
    [InlineData("mov,mp4,m4a,3gp,3g2,mj2", ".Mov", "mov")]
    [InlineData("matroska,webm", ".webm", "webm")]
    [InlineData("matroska,webm", ".mkv", "matroska")]
    [InlineData("avi", ".avi", "avi")]
    [InlineData("asf", ".wmv", "asf")]
    [InlineData("mpeg", ".mpg", "mpeg")]
    [InlineData("mpegts", ".mpeg", "mpeg")]
    [InlineData("flv", ".flv", null)]
    public void Container_KeysTheFormat_ByTheFilesExtension(string format, string extension, string? expected)
    {
        var probe = new VideoProbe { Format = format, DurationSeconds = 1 };

        Assert.Equal(expected, PlaybackMediaKeys.Container(probe, extension));
    }

    [Theory]
    [InlineData("hev1", null)]
    [InlineData("hvc1", "mp4")]
    public void Container_OfAnMp4WithHevc_KeysOnlyHvc1(string tag, string? expected)
    {
        var probe = new VideoProbe
        {
            Format = "mov,mp4,m4a,3gp,3g2,mj2",
            DurationSeconds = 1,
            Streams = [new VideoProbeStream { Kind = VideoProbeStreamKind.Video, Codec = "hevc", Tag = tag, PixelFormat = "yuv420p" }]
        };

        Assert.Equal(expected, PlaybackMediaKeys.Container(probe, ".mp4"));
    }

    private static (string, string, string, bool, bool) Names(PlaybackDecision decision) =>
        (decision.Mode.Name(), decision.Delivery.Name(), decision.Reason.Name(), decision.CopiesVideo, decision.CopiesAudio);

    private static PlaybackClientHints ReadHints(JsonElement element) => new(
        Keys(element, "containers"),
        Keys(element, "videoCodecs"),
        Keys(element, "audioCodecs"),
        element.GetProperty("playsLacedAudio").GetBoolean());

    private static HashSet<string> Keys(JsonElement element, string name) =>
        element.GetProperty(name).EnumerateArray().Select(key => key.GetString()!).ToHashSet(StringComparer.Ordinal);
}
