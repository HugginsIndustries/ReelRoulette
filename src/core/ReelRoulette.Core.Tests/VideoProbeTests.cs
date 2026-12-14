using ReelRoulette.Core.Filtering;
using ReelRoulette.Core.Playback;
using Xunit;

namespace ReelRoulette.Core.Tests;

/// <summary>
/// Reading ffprobe's output for one-second clips made with ffmpeg n9.1: an MP4 and an MKV with cover art, a 10-bit HEVC
/// MP4, an MPEG-4 Part 2 AVI, a VP9 WebM, and an MP4 with chapters, whose output has a VobSub track's entry added as
/// ffprobe n9.1 gave it for a film, since ffmpeg can't make bitmap subtitles from text.
/// </summary>
public sealed class VideoProbeTests
{
    [Fact]
    public void FromFfprobeOutput_KeepsTheFieldsADecisionNeeds_AndLeavesOutCoverArt()
    {
        var probe = Parse("h264-aac-cover.mp4");

        Assert.Equal(
            """{"format":"mov,mp4,m4a,3gp,3g2,mj2","bitRate":418040,"durationSeconds":1,"streams":[""" +
            """{"kind":"video","codec":"h264","tag":"avc1","profile":"High","level":13,"pixelFormat":"yuv420p","width":320,"height":240},""" +
            """{"kind":"audio","codec":"aac","tag":"mp4a","profile":"LC","channels":1,"sampleRate":44100}]}""",
            probe.ToStoredJson());
    }

    [Fact]
    public void FromFfprobeOutput_LeavesOutAnAttachedImage_AndEveryTag()
    {
        var probe = Parse("h264-aac-cover-attachment.mkv");

        Assert.Equal(["h264", "aac"], probe.Streams.Select(stream => stream.Codec));
        // Matroska gives no four-character codes, and the attached image's tags name its file.
        Assert.All(probe.Streams, stream => Assert.Null(stream.Tag));
        Assert.DoesNotContain("cover", probe.ToStoredJson());
    }

    [Fact]
    public void FromFfprobeOutput_KeepsSubtitleAndDataStreams_ByTheirCodecAndTag()
    {
        var probe = Parse("h264-aac-vobsub-chapters.mp4");

        Assert.Equal(
            [
                (VideoProbeStreamKind.Video, "h264"), (VideoProbeStreamKind.Audio, "aac"),
                (VideoProbeStreamKind.Subtitle, "dvd_subtitle"), (VideoProbeStreamKind.Data, "bin_data")
            ],
            probe.Streams.Select(stream => (stream.Kind, stream.Codec)));
        Assert.EndsWith(
            """{"kind":"subtitle","codec":"dvd_subtitle","tag":"mp4s"},{"kind":"data","codec":"bin_data","tag":"text"}]}""",
            probe.ToStoredJson());
        Assert.Equal(probe.Streams, VideoProbe.FromStoredJson(probe.ToStoredJson())!.Streams);
    }

    [Fact]
    public void FromFfprobeOutput_KeepsOnlyAPrintableCodecTag()
    {
        var probe = Parse("mpeg4-mp3.avi");

        Assert.Equal("FMP4", probe.FirstVideo!.Tag);
        Assert.Null(probe.FirstAudio!.Tag);
    }

    [Fact]
    public void FromFfprobeOutput_ReadsTenBitHevc_FromItsPixelFormat()
    {
        var probe = Parse("hevc-hev1-main10-hdr-aac.mp4");

        Assert.Equal("hev1", probe.FirstVideo!.Tag);
        Assert.Equal("hevc-10bit", PlaybackMediaKeys.VideoCodec(probe.FirstVideo));
    }

    [Fact]
    public void FromFfprobeOutput_OfAWebmFile_KeysAsWebmByItsExtension_AndAsMatroskaInAnMkv()
    {
        var probe = Parse("vp9-opus.webm");

        Assert.Equal("matroska,webm", probe.Format);
        Assert.Equal(PlaybackMediaKeys.Webm, PlaybackMediaKeys.Container(probe, ".webm"));
        Assert.Equal(PlaybackMediaKeys.Matroska, PlaybackMediaKeys.Container(probe, ".mkv"));
    }

    [Fact]
    public void FromFfprobeOutput_OfHevcTaggedHev1_HasNoContainerKey()
    {
        // libx265 tags HEVC hev1 unless told otherwise, as it did for this clip.
        Assert.Null(PlaybackMediaKeys.Container(Parse("hevc-hev1-main10-hdr-aac.mp4"), ".mp4"));
    }

    [Fact]
    public void CoverArt_DoesNotDecide_TheVideoDoes()
    {
        var probe = Parse("h264-aac-cover.mp4");
        var hints = new PlaybackClientHints(
            new HashSet<string> { PlaybackMediaKeys.Mp4 },
            new HashSet<string> { "h264" },
            new HashSet<string> { "aac" },
            PlaysLacedAudio: true);

        var decision = PlaybackDecisionEngine.Decide(MediaTypeValue.Video, probe, ".mp4", hints, playbackFailed: false);

        Assert.Equal(PlaybackDecisionReason.DirectPlayable, decision.Reason);
    }

    [Fact]
    public void FromFfprobeOutput_WithoutTheContainersDuration_TakesTheFirstVideoStreams()
    {
        var probe = VideoProbe.FromFfprobeOutput(
            """
            {"streams": [
              {"codec_type": "audio", "codec_name": "aac", "duration": "9.0"},
              {"codec_type": "video", "codec_name": "mjpeg", "duration": "8.0", "disposition": {"attached_pic": 1}},
              {"codec_type": "video", "codec_name": "h264", "duration": "4.5"},
              {"codec_type": "video", "codec_name": "h264", "duration": "7.0"}
            ], "format": {"format_name": "matroska,webm"}}
            """);

        Assert.Equal(4.5, probe!.DurationSeconds);
    }

    [Theory]
    [InlineData("""{"streams": [{"codec_type": "video", "codec_name": "h264"}], "format": {"format_name": "avi"}}""")]
    [InlineData("""{"streams": [], "format": {"format_name": "avi", "duration": "0.000000"}}""")]
    [InlineData("""{"streams": []}""")]
    [InlineData("not ffprobe's output")]
    [InlineData("")]
    public void FromFfprobeOutput_WithoutADuration_IsAFailedProbe(string output)
    {
        Assert.Null(VideoProbe.FromFfprobeOutput(output));
    }

    [Fact]
    public void StoredJson_ReadsBackAsTheSameResult()
    {
        var probe = Parse("hevc-hev1-main10-hdr-aac.mp4");

        var stored = probe.ToStoredJson();

        Assert.Equal(stored, VideoProbe.FromStoredJson(stored)!.ToStoredJson());
        Assert.Null(VideoProbe.FromStoredJson(null));
    }

    [Fact]
    public void StoredJson_KeepsLacedSound_AndLeavesItOutWhenUnlaced()
    {
        var probe = Parse("hevc-hev1-main10-hdr-aac.mp4");

        var laced = (probe with { FirstAudioLaced = true }).ToStoredJson();

        Assert.True(VideoProbe.FromStoredJson(laced)!.FirstAudioLaced);
        Assert.DoesNotContain("firstAudioLaced", probe.ToStoredJson(), StringComparison.Ordinal);
        Assert.False(VideoProbe.FromStoredJson(probe.ToStoredJson())!.FirstAudioLaced);
    }

    private static VideoProbe Parse(string clip)
    {
        var output = File.ReadAllText(
            OpenApiSpec.RepoPath("src", "core", "ReelRoulette.Core.Tests", "Fixtures", "ffprobe", clip + ".json"));
        return VideoProbe.FromFfprobeOutput(output) ?? throw new InvalidOperationException($"{clip} read as a failed probe.");
    }
}
