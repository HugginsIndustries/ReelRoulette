namespace ReelRoulette.Core.Playback;

/// <summary>
/// Indexes a fragmented MP4 file that ffmpeg's MP4 muxer may still be writing, one fragment per keyframe: its init segment,
/// the <c>ftyp</c> and <c>moov</c> at its start, and each complete fragment, a <c>moof</c> and the <c>mdat</c> after it,
/// with when its first video sample shows. Each read goes on from the last, up to the first box the file doesn't hold all
/// of yet, so a half-written fragment is never indexed. RFC 8216 requires each fragment's track to carry its decode time:
/// "In an fMP4 Segment, every Track Fragment Box MUST contain a Track Fragment Decode Time Box ('tfdt')" (section 3.3,
/// https://www.rfc-editor.org/rfc/rfc8216#section-3.3). The layouts below are those ffmpeg's MP4 muxer writes
/// (https://github.com/FFmpeg/FFmpeg/blob/master/libavformat/movenc.c), checked against its output (measured 2026-12-11,
/// ffmpeg n9.1).
/// </summary>
public sealed class FragmentedMp4
{
    // The largest moov or moof this reads whole: far beyond any that ffmpeg writes.
    private const long MaxBoxSize = 16L * 1024 * 1024;

    // The track header's track ID follows the version, flags, creation time, and modification time: 4 bytes each in
    // version 0 (https://developer.apple.com/documentation/quicktime-file-format/track_header_atom), and the two times 8
    // bytes each in version 1, as mov_write_tkhd_tag writes them.
    private const int TrackIdOffset = 12;
    private const int LargeTrackIdOffset = 20;

    // The track fragment header's track ID follows its version and flags (mov_write_tfhd_tag).
    private const int FragmentTrackIdOffset = 4;

    // The track fragment's decode time follows its version and flags: 4 bytes in version 0, and 8 in version 1, which
    // mov_write_tfdt_tag always writes.
    private const int DecodeTimeOffset = 4;

    // The track run's flags (https://github.com/FFmpeg/FFmpeg/blob/master/libavformat/isom.h, MOV_TRUN_*): which of the
    // fields after its version, flags, and sample count it holds, the data offset and first sample's flags first, then for
    // each sample its duration, size, flags, and composition offset, 4 bytes each (mov_write_trun_tag). Version 1's
    // composition offsets are signed.
    private const uint TrunDataOffset = 0x01;
    private const uint TrunFirstSampleFlags = 0x04;
    private const uint TrunSampleDuration = 0x100;
    private const uint TrunSampleSize = 0x200;
    private const uint TrunSampleFlags = 0x400;
    private const uint TrunSampleCompositionOffset = 0x800;

    private readonly List<Fragment> _fragments = [];
    private long _position;
    private Track? _videoTrack;

    /// <summary>One fragment: where its <c>moof</c> starts, its and its <c>mdat</c>'s length, and its start time.</summary>
    /// <param name="StartSeconds">When its first video sample shows: its decode time plus its composition offset.</param>
    public readonly record struct Fragment(long Offset, long Length, double StartSeconds);

    /// <summary>A track's id and its media's time scale, in units per second.</summary>
    private readonly record struct Track(uint Id, uint TimeScale);

    /// <summary>The length of the file's init segment, its <c>ftyp</c> and <c>moov</c>, or null before both are written.</summary>
    public long? InitLength { get; private set; }

    /// <summary>The complete fragments, in the file's order.</summary>
    public IReadOnlyList<Fragment> Fragments => _fragments;

    /// <summary>
    /// Indexes the boxes <paramref name="file"/> holds all of since the last read. False when they aren't fragmented MP4
    /// with a video track, or a fragment's video start can't be read.
    /// </summary>
    public async Task<bool> ReadAsync(Stream file, CancellationToken cancellationToken)
    {
        var length = file.Length;
        while (await Mp4Boxes.ReadHeaderAsync(file, _position, cancellationToken) is { } header)
        {
            // ffmpeg writes every box's size, so a size of 0, running to the end of a file still being written, isn't one.
            if (header.Size < header.HeaderSize)
            {
                return false;
            }

            var end = _position + header.Size;
            if (end > length)
            {
                return true;
            }

            if (header.Type == "moov")
            {
                if (await ReadDataAsync(file, _position, header) is not { } movie || ReadVideoTrack(movie) is not { } track)
                {
                    return false;
                }

                _videoTrack = track;
                InitLength = end;
            }
            else if (header.Type == "moof")
            {
                if (await Mp4Boxes.ReadHeaderAsync(file, end, cancellationToken) is not { Type: "mdat" } media ||
                    end + media.Size > length)
                {
                    return true;
                }

                if (_videoTrack is not { } track ||
                    await ReadDataAsync(file, _position, header) is not { } moof ||
                    ReadStartTime(moof, track) is not { } start)
                {
                    return false;
                }

                _fragments.Add(new Fragment(_position, header.Size + media.Size, (double)start / track.TimeScale));
                end += media.Size;
            }

            _position = end;
        }

        return true;

        async Task<byte[]?> ReadDataAsync(Stream stream, long position, Mp4Boxes.Header box) =>
            box.Size - box.HeaderSize > MaxBoxSize
                ? null
                : await SeekableReads.ReadAtAsync(stream, position + box.HeaderSize, (int)(box.Size - box.HeaderSize), cancellationToken);
    }

    /// <summary>The first video track of an init segment's <c>moov</c> data, or null when it has none this reads.</summary>
    private static Track? ReadVideoTrack(byte[] movie)
    {
        foreach (var video in Mp4Boxes.VideoTracks(movie))
        {
            if (Mp4Boxes.Child(movie, video.Track, "tkhd") is { Length: > 0 } header &&
                Mp4Boxes.ReadUInt32(movie, header, movie[header.Start] == 1 ? LargeTrackIdOffset : TrackIdOffset) is { } id)
            {
                return new Track(id, video.TimeScale);
            }
        }

        return null;
    }

    /// <summary>
    /// When the fragment's first sample of <paramref name="track"/> shows: its decode time plus its composition offset, in
    /// the track's time scale. Null when the <c>moof</c> data has no such sample this reads.
    /// </summary>
    private static long? ReadStartTime(byte[] moof, Track track)
    {
        foreach (var trackFragment in Mp4Boxes.Children(moof, Mp4Boxes.Whole("moof", moof)).Where(box => box.Type == "traf"))
        {
            if (Mp4Boxes.Child(moof, trackFragment, "tfhd") is not { } header ||
                Mp4Boxes.ReadUInt32(moof, header, FragmentTrackIdOffset) != track.Id)
            {
                continue;
            }

            if (Mp4Boxes.Child(moof, trackFragment, "tfdt") is not { Length: > 0 } decodeTimeBox ||
                (moof[decodeTimeBox.Start] == 1
                    ? Mp4Boxes.ReadUInt64(moof, decodeTimeBox, DecodeTimeOffset)
                    : Mp4Boxes.ReadUInt32(moof, decodeTimeBox, DecodeTimeOffset)) is not { } decodeTime ||
                Mp4Boxes.Child(moof, trackFragment, "trun") is not { } run ||
                FirstCompositionOffset(moof, run) is not { } offset)
            {
                return null;
            }

            return (long)decodeTime + offset;
        }

        return null;
    }

    /// <summary>The run's first sample's composition offset, 0 when the run gives none, or null when it has no sample.</summary>
    private static long? FirstCompositionOffset(byte[] moof, Mp4Boxes.Box run)
    {
        if (Mp4Boxes.ReadUInt32(moof, run, 0) is not { } versionAndFlags || Mp4Boxes.ReadUInt32(moof, run, 4) is not > 0)
        {
            return null;
        }

        var flags = versionAndFlags & 0xFFFFFF;
        if ((flags & TrunSampleCompositionOffset) == 0)
        {
            return 0;
        }

        var offset = 8;
        foreach (var field in (uint[])[TrunDataOffset, TrunFirstSampleFlags, TrunSampleDuration, TrunSampleSize, TrunSampleFlags])
        {
            offset += (flags & field) != 0 ? 4 : 0;
        }

        if (Mp4Boxes.ReadUInt32(moof, run, offset) is not { } composition)
        {
            return null;
        }

        return versionAndFlags >> 24 == 1 ? (int)composition : composition;
    }
}
