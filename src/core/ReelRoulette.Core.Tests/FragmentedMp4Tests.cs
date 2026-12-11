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
    }

    /// <summary>A 10-second open-GOP H.264 and AAC video, fragmented at each keyframe.</summary>
    public string Video { get; }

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
            Assert.Equal(keyframes[position], index.Fragments[position].StartSeconds, precision: 6);
        }
    }
}
