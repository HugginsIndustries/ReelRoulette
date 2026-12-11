using System.Buffers.Binary;
using System.Globalization;
using System.Text;
using ReelRoulette.Core.Playback;
using Xunit;

namespace ReelRoulette.Core.Tests;

/// <summary>The clips the keyframe index tests share, which ffmpeg makes once.</summary>
public sealed class KeyframeClipsFixture : IDisposable
{
    private const string Video = "testsrc2=size=320x240:rate=25:duration=5";
    private const string Audio = "sine=frequency=440:duration=5";

    // H.264 with B-frames, libx264's default, and keyframes at irregular times. Open GOPs put B-frames shown before a
    // later keyframe after it in decode order, so keyframes' composition offsets differ, and only a reader that adds them
    // gets the times right.
    private static readonly string[] H264 =
    [
        "-c:v", "libx264", "-force_key_frames", "0,1,2.2,2.6,4.4", "-x264-params", "scenecut=0:keyint=600:open_gop=1", "-c:a", "aac"
    ];

    private readonly TempDirectory _dir = new();

    public KeyframeClipsFixture()
    {
        MakeVideo("clip.mkv");
        MakeVideo("audio-first.mkv", "-map", "1:a", "-map", "0:v");
        MakeVideo("live.mkv", "-live", "1");
        MakeVideo("moov-at-end.mp4");
        MakeVideo("faststart.mp4", "-movflags", "+faststart");
        MakeVideo("audio-first.mp4", "-map", "1:a", "-map", "0:v");
        MakeVideo("fragmented.mp4", "-movflags", "frag_keyframe+empty_moov");
        MakeVideo("clip.mov");
        MediaRun.Ffmpeg(
            "-f", "lavfi", "-i", "testsrc2=size=160x120:rate=25:duration=3", "-f", "lavfi", "-i", "sine=frequency=440:duration=3",
            "-c:v", "libvpx-vp9", "-deadline", "realtime", "-cpu-used", "8", "-g", "600", "-force_key_frames", "0,1,2.2",
            "-c:a", "libopus", Path("clip.webm"));
        // Every Motion JPEG frame is a keyframe, so the MOV has no sync sample table.
        MediaRun.Ffmpeg("-f", "lavfi", "-i", "testsrc2=size=160x120:rate=25:duration=2", "-c:v", "mjpeg", Path("all-intra.mov"));
        MediaRun.Ffmpeg("-f", "lavfi", "-i", Video, "-f", "lavfi", "-i", Audio, "-c:v", "mpeg4", "-c:a", "mp2", Path("clip.avi"));
        MediaRun.Ffmpeg("-f", "lavfi", "-i", Audio, "-c:a", "aac", Path("audio.m4a"));
        MediaRun.Ffmpeg("-f", "lavfi", "-i", Audio, "-c:a", "aac", Path("audio.mka"));
    }

    public string Path(string clip) => System.IO.Path.Combine(_dir.Path, clip);

    public void Dispose() => _dir.Dispose();

    private void MakeVideo(string clip, params string[] options) =>
        MediaRun.Ffmpeg(["-f", "lavfi", "-i", Video, "-f", "lavfi", "-i", Audio, .. H264, .. options, Path(clip)]);
}

public sealed class KeyframeIndexTests(KeyframeClipsFixture clips) : IClassFixture<KeyframeClipsFixture>
{
    // Matroska's time unit at the default TimestampScale.
    private const double MatroskaUnitSeconds = 0.001;

    [Theory]
    [InlineData("clip.mkv")]
    [InlineData("audio-first.mkv")]
    [InlineData("clip.webm")]
    public async Task AnMkvOrWebmsCues_GiveItsVideosKeyframeTimes(string clip)
    {
        var path = clips.Path(clip);

        var times = await ReadAsync(path);

        AssertTimes(MediaRun.KeyframeTimes(path), times, MatroskaUnitSeconds);
    }

    [Theory]
    [InlineData("moov-at-end.mp4")]
    [InlineData("faststart.mp4")]
    [InlineData("audio-first.mp4")]
    [InlineData("clip.mov")]
    [InlineData("all-intra.mov")]
    public async Task AnMp4OrMovsSampleTable_GivesItsVideosKeyframeTimes(string clip)
    {
        var path = clips.Path(clip);

        var times = await ReadAsync(path);

        AssertTimes(MediaRun.KeyframeTimes(path), times, VideoTimeUnitSeconds(path));
    }

    [Fact]
    public async Task AnMp4WithA64BitMdatSize_GivesItsKeyframeTimes()
    {
        // ffmpeg writes a free box before mdat, and for a file over 4 GiB turns the two headers into one 64-bit mdat header
        // of the same length, so nothing after them moves.
        var original = clips.Path("moov-at-end.mp4");
        var bytes = await File.ReadAllBytesAsync(original);
        var free = TopLevelBoxes(bytes).Single(box => box.Type == "free");
        var mdat = TopLevelBoxes(bytes).Single(box => box.Type == "mdat");
        Assert.Equal(free.Start + 8, mdat.Start);
        BinaryPrimitives.WriteUInt32BigEndian(bytes.AsSpan(free.Start), 1);
        Encoding.Latin1.GetBytes("mdat").CopyTo(bytes, free.Start + 4);
        BinaryPrimitives.WriteUInt64BigEndian(bytes.AsSpan(free.Start + 8), (ulong)(mdat.Size + 8));
        using var dir = new TempDirectory();
        var path = System.IO.Path.Combine(dir.Path, "large-mdat.mp4");
        await File.WriteAllBytesAsync(path, bytes);
        Assert.Equal(["ftyp", "mdat", "moov"], TopLevelBoxes(bytes).Select(box => box.Type));

        var times = await ReadAsync(path);

        AssertTimes(MediaRun.KeyframeTimes(original), times, VideoTimeUnitSeconds(original));
    }

    [Fact]
    public async Task ASeekHeadThatPointsToAnotherSeekHead_LeadsToTheCues_InASegmentOfUnknownSize()
    {
        // At 0.5 ms a tick, the video track's cue points at 0, 2000, and 5000 ticks; the one at 1000 cues only the audio.
        var info = Element(Ebml.Info, Unsigned(Ebml.TimestampScale, 500_000));
        var voidElement = Element(Ebml.Void, [0, 0, 0]);
        var tracks = Element(
            Ebml.Tracks,
            Element(Ebml.TrackEntry, Unsigned(Ebml.TrackNumber, 1), Unsigned(Ebml.TrackType, 2)),
            Element(Ebml.TrackEntry, Unsigned(Ebml.TrackNumber, 2), Unsigned(Ebml.TrackType, 1)));
        var cluster = Element(Ebml.Cluster);
        var cues = Element(
            Ebml.Cues,
            Element(Ebml.Crc32, [0, 0, 0, 0]),
            CuePoint(0, 2),
            CuePoint(1000, 1),
            CuePoint(2000, 2),
            CuePoint(5000, 1, 2));

        // Seek positions are from the start of the Segment's data, and the first SeekHead's length doesn't depend on them.
        var infoPosition = SeekHead((Ebml.SeekHead, 0)).Length;
        var cuesPosition = infoPosition + info.Length + voidElement.Length + tracks.Length + cluster.Length;
        var secondSeekHeadPosition = cuesPosition + cues.Length;
        byte[] file =
        [
            .. Element(Ebml.Header, Element(Ebml.DocType, "matroska"u8.ToArray())),
            .. Id(Ebml.Segment), 0x01, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF,
            .. SeekHead((Ebml.SeekHead, secondSeekHeadPosition)),
            .. info, .. voidElement, .. tracks, .. cluster, .. cues,
            .. SeekHead((Ebml.Cues, cuesPosition))
        ];

        var times = await KeyframeIndex.ReadAsync(new MemoryStream(file), CancellationToken.None);

        Assert.Equal([TimeSpan.Zero, TimeSpan.FromSeconds(1), TimeSpan.FromSeconds(2.5)], times);
    }

    [Theory]
    [InlineData("live.mkv")]
    [InlineData("fragmented.mp4")]
    [InlineData("clip.avi")]
    [InlineData("audio.m4a")]
    [InlineData("audio.mka")]
    public async Task AFileWithoutAVideoIndexThisReads_HasNoIndex(string clip)
    {
        Assert.Null(await ReadAsync(clips.Path(clip)));
    }

    [Theory]
    [InlineData("clip.mkv")]
    [InlineData("moov-at-end.mp4")]
    public async Task ReadingAnIndex_ReadsOnlyASmallPartOfTheFile(string clip)
    {
        await using var file = File.OpenRead(clips.Path(clip));
        await using var counting = new ReadCountingStream(file);

        Assert.NotNull(await KeyframeIndex.ReadAsync(counting, CancellationToken.None));

        Assert.InRange(counting.BytesRead, 1, file.Length / 10);
    }

    private static async Task<IReadOnlyList<TimeSpan>?> ReadAsync(string path)
    {
        await using var stream = File.OpenRead(path);
        return await KeyframeIndex.ReadAsync(stream, CancellationToken.None);
    }

    /// <summary>
    /// Compares the read times with ffprobe's, made relative to its first, each rounded to the container's time unit, so
    /// they must agree to within half a unit.
    /// </summary>
    private static void AssertTimes(List<double> probed, IReadOnlyList<TimeSpan>? read, double unitSeconds)
    {
        Assert.True(probed.Count >= 3, $"ffprobe found {probed.Count} keyframes");
        Assert.NotNull(read);
        Assert.Equal(
            probed.Select(seconds => Math.Round((seconds - probed[0]) / unitSeconds)),
            read.Select(time => Math.Round(time.TotalSeconds / unitSeconds)));
    }

    /// <summary>The first video stream's time base, one tick of its track's time scale, in seconds.</summary>
    private static double VideoTimeUnitSeconds(string path)
    {
        var timeBase = MediaRun.Ffprobe("-select_streams", "V:0", "-show_entries", "stream=time_base", "-of", "csv=p=0", path)
            .Trim().Split('/');
        return double.Parse(timeBase[0], CultureInfo.InvariantCulture) / double.Parse(timeBase[1], CultureInfo.InvariantCulture);
    }

    private static List<(string Type, int Start, long Size)> TopLevelBoxes(byte[] bytes)
    {
        var boxes = new List<(string, int, long)>();
        for (var position = 0; position < bytes.Length;)
        {
            long size = BinaryPrimitives.ReadUInt32BigEndian(bytes.AsSpan(position));
            if (size == 1)
            {
                size = (long)BinaryPrimitives.ReadUInt64BigEndian(bytes.AsSpan(position + 8));
            }

            boxes.Add((Encoding.Latin1.GetString(bytes, position + 4, 4), position, size));
            position += (int)size;
        }

        return boxes;
    }

    // The EBML and Matroska element IDs the synthetic file uses (RFC 8794 and RFC 9559).
    private static class Ebml
    {
        public const uint Header = 0x1A45DFA3;
        public const uint DocType = 0x4282;
        public const uint Crc32 = 0xBF;
        public const uint Void = 0xEC;
        public const uint Segment = 0x18538067;
        public const uint SeekHead = 0x114D9B74;
        public const uint Seek = 0x4DBB;
        public const uint SeekId = 0x53AB;
        public const uint SeekPosition = 0x53AC;
        public const uint Info = 0x1549A966;
        public const uint TimestampScale = 0x2AD7B1;
        public const uint Tracks = 0x1654AE6B;
        public const uint TrackEntry = 0xAE;
        public const uint TrackNumber = 0xD7;
        public const uint TrackType = 0x83;
        public const uint Cluster = 0x1F43B675;
        public const uint Cues = 0x1C53BB6B;
        public const uint CuePoint = 0xBB;
        public const uint CueTime = 0xB3;
        public const uint CueTrackPositions = 0xB7;
        public const uint CueTrack = 0xF7;
    }

    /// <summary>An element's ID bytes, which keep its marker bit, so its width is its value's.</summary>
    private static byte[] Id(uint id)
    {
        var bytes = new byte[4];
        BinaryPrimitives.WriteUInt32BigEndian(bytes, id);
        return bytes.SkipWhile(octet => octet == 0).ToArray();
    }

    /// <summary>An element with its data size as an 8-byte variable-size integer.</summary>
    private static byte[] Element(uint id, params byte[][] children)
    {
        var data = children.SelectMany(child => child).ToArray();
        var size = new byte[8];
        BinaryPrimitives.WriteUInt64BigEndian(size, (ulong)data.Length);
        size[0] = 0x01;
        return [.. Id(id), .. size, .. data];
    }

    private static byte[] Unsigned(uint id, ulong value)
    {
        var data = new byte[8];
        BinaryPrimitives.WriteUInt64BigEndian(data, value);
        return Element(id, data);
    }

    private static byte[] SeekHead(params (uint Id, long Position)[] seeks) =>
        Element(
            Ebml.SeekHead,
            seeks.Select(seek => Element(Ebml.Seek, Element(Ebml.SeekId, Id(seek.Id)), Unsigned(Ebml.SeekPosition, (ulong)seek.Position)))
                .ToArray());

    private static byte[] CuePoint(ulong time, params ulong[] tracks) =>
        Element(
            Ebml.CuePoint,
            [Unsigned(Ebml.CueTime, time), .. tracks.Select(track => Element(Ebml.CueTrackPositions, Unsigned(Ebml.CueTrack, track)))]);

    /// <summary>A read-only view of a stream that counts the bytes read through it.</summary>
    private sealed class ReadCountingStream(Stream inner) : Stream
    {
        public long BytesRead { get; private set; }

        public override bool CanRead => true;
        public override bool CanSeek => true;
        public override bool CanWrite => false;
        public override long Length => inner.Length;

        public override long Position
        {
            get => inner.Position;
            set => inner.Position = value;
        }

        public override int Read(byte[] buffer, int offset, int count) => Count(inner.Read(buffer, offset, count));

        public override async ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken cancellationToken = default) =>
            Count(await inner.ReadAsync(buffer, cancellationToken));

        public override Task<int> ReadAsync(byte[] buffer, int offset, int count, CancellationToken cancellationToken) =>
            ReadAsync(buffer.AsMemory(offset, count), cancellationToken).AsTask();

        public override long Seek(long offset, SeekOrigin origin) => inner.Seek(offset, origin);
        public override void Flush() { }
        public override void SetLength(long value) => throw new NotSupportedException();
        public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();

        private int Count(int read)
        {
            BytesRead += read;
            return read;
        }
    }
}
