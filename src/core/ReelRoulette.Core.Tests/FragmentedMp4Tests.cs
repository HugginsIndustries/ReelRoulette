using ReelRoulette.Core.Playback;
using Xunit;

namespace ReelRoulette.Core.Tests;

/// <summary>Fragmented MP4 files written as the server's runs write them, which ffmpeg makes once.</summary>
public sealed class FragmentedMp4FilesFixture : IDisposable
{
    private readonly TempDirectory _dir = new();

    public FragmentedMp4FilesFixture()
    {
        // Open GOPs give keyframes different composition offsets, so when one shows isn't when it's decoded plus a constant
        // (measured).
        var source = Path.Combine(_dir.Path, "open.mkv");
        MediaRun.Ffmpeg(
            "-f", "lavfi", "-i", "testsrc2=size=160x120:rate=10:duration=10",
            "-f", "lavfi", "-i", "sine=frequency=440:duration=10",
            "-c:v", "libx264", "-force_key_frames", "0,1,2.2,2.6,7.4,8",
            "-x264-params", "keyint=1000:scenecut=0:open_gop=1", "-c:a", "aac", source);
        string[] muxer =
        [
            "-copyts", "-output_ts_offset", "1", "-c", "copy",
            "-f", "mp4", "-movflags", "frag_keyframe+empty_moov+default_base_moof+frag_discont",
            "-use_editlist", "0", "-avoid_negative_ts", "disabled"
        ];
        Video = Path.Combine(_dir.Path, "video.mp4");
        MediaRun.Ffmpeg(["-i", source, "-map", "0:V:0", "-map", "0:a:0", .. muxer, Video]);

        // Audio running 1.5 s past the video's end, as a film's may, which the muxer cuts into fragments of its own.
        ShortFragments = Path.Combine(_dir.Path, "short-fragments.mp4");
        MediaRun.Ffmpeg(
        [
            "-i", source, "-f", "lavfi", "-i", "sine=frequency=440:duration=11.5", "-map", "0:V:0", "-map", "1:a:0",
            .. muxer, "-c:a", "aac", "-frag_duration", "1000000", ShortFragments
        ]);
    }

    /// <summary>A 10-second open-GOP H.264 and AAC video, fragmented at each keyframe.</summary>
    public string Video { get; }

    /// <summary>
    /// The same video with 11.5 seconds of AAC, fragmented at each keyframe and every second within a GOP, as a run that
    /// copies the video writes it.
    /// </summary>
    public string ShortFragments { get; }

    public void Dispose() => _dir.Dispose();
}

public sealed class FragmentedMp4Tests(FragmentedMp4FilesFixture files) : IClassFixture<FragmentedMp4FilesFixture>
{
    [Fact]
    public async Task AFileReadAsItsWritten_IndexesOnlyItsCompleteFragments()
    {
        var bytes = await File.ReadAllBytesAsync(files.Video);
        var boxes = MediaRun.TopLevelBoxes(files.Video);
        var initEnd = boxes.Single(box => box.Type == "moov") is var moov ? moov.Offset + moov.Size : 0;
        var fragmentEnds = boxes.Where(box => box.Type == "mdat").Select(box => box.Offset + box.Size).ToList();
        Assert.True(fragmentEnds.Count >= 4, $"Only {fragmentEnds.Count} fragments.");

        // Every place a write can stop: within and at the end of each box, and one byte short of each end.
        var stops = boxes
            .SelectMany(box => new[] { box.Offset + 4, box.Offset + box.Size / 2, box.Offset + box.Size - 1, box.Offset + box.Size })
            .Order()
            .ToList();
        var index = new FragmentedMp4();
        foreach (var length in stops)
        {
            using var written = new MemoryStream(bytes, 0, (int)length);

            Assert.True(await index.ReadAsync(written, CancellationToken.None));

            Assert.Equal(length >= initEnd ? initEnd : null, index.InitLength);
            Assert.Equal(fragmentEnds.Count(end => end <= length), index.Fragments.Count);
            Assert.All(index.Fragments, fragment => Assert.True(fragment.Offset + fragment.Length <= length));
        }

        // The fragments cover everything between the init segment and the end, in order.
        Assert.Equal(initEnd, index.Fragments[0].Offset);
        Assert.Equal(fragmentEnds, index.Fragments.Select(fragment => fragment.Offset + fragment.Length));
    }

    [Fact]
    public async Task EachFragmentsStart_IsWhenItsKeyframeShows()
    {
        var index = new FragmentedMp4();
        await using (var file = File.OpenRead(files.Video))
        {
            Assert.True(await index.ReadAsync(file, CancellationToken.None));
        }

        var keyframes = MediaRun.KeyframeTimes(files.Video);
        Assert.Equal(keyframes.Count, index.Fragments.Count);
        for (var position = 0; position < keyframes.Count; position++)
        {
            Assert.Equal(keyframes[position], index.Fragments[position].StartSeconds!.Value, precision: 6);
            Assert.True(index.Fragments[position].StartsAtKeyframe);
        }
    }

    [Fact]
    public async Task AFragmentCutWithinAGop_DoesntStartAtAKeyframe_AndOneOfAudioAlone_HasNoStart()
    {
        var index = new FragmentedMp4();
        await using (var file = File.OpenRead(files.ShortFragments))
        {
            Assert.True(await index.ReadAsync(file, CancellationToken.None));
        }

        var keyframes = MediaRun.KeyframeTimes(files.ShortFragments);
        var withVideo = index.Fragments.TakeWhile(fragment => fragment.StartSeconds is not null).ToList();
        Assert.True(withVideo.Count > keyframes.Count, $"{withVideo.Count} fragments with video for {keyframes.Count} keyframes.");
        Assert.All(withVideo, fragment => Assert.Equal(
            keyframes.Any(keyframe => Math.Abs(keyframe - fragment.StartSeconds!.Value) < 0.000001),
            fragment.StartsAtKeyframe));
        Assert.Equal(keyframes.Count, withVideo.Count(fragment => fragment.StartsAtKeyframe));

        // The audio past the video's end is in the last fragments, without video.
        var audioAlone = index.Fragments.Skip(withVideo.Count).ToList();
        Assert.NotEmpty(audioAlone);
        Assert.All(audioAlone, fragment => Assert.Equal((null, false), (fragment.StartSeconds, fragment.StartsAtKeyframe)));
    }
}
