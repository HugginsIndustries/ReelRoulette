namespace ReelRoulette.Core.Playback;

/// <summary>
/// Indexes a fragmented MP4 file that ffmpeg's MP4 muxer may still be writing: its init segment, the <c>ftyp</c> and
/// <c>moov</c> at its start, and each complete fragment, a <c>moof</c> and the <c>mdat</c> after it, with when its first
/// video sample shows and whether that sample is a keyframe. ffmpeg cuts a fragment at each keyframe, and also within a GOP
/// when the muxer is given a fragment duration, so a fragment may start between keyframes, and one may hold only audio, as
/// audio running on past the video's end does. Each read goes on from the last, up to the first box the file doesn't hold
/// all of yet, so a half-written fragment is never indexed. RFC 8216 requires each fragment's track to carry its decode time:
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

    // The track fragment header's track ID follows its version and flags (mov_write_tfhd_tag), and its optional fields
    // follow the ID, each when its flag is set, in this order: the base data offset, 8 bytes, then the sample description
    // index, default sample duration, default sample size, and default sample flags, 4 bytes each (MOV_TFHD_* in isom.h,
    // https://github.com/FFmpeg/FFmpeg/blob/master/libavformat/isom.h).
    private const int FragmentTrackIdOffset = 4;
    private const uint TfhdBaseDataOffset = 0x01;
    private const uint TfhdSampleDescriptionIndex = 0x02;
    private const uint TfhdDefaultDuration = 0x08;
    private const uint TfhdDefaultSize = 0x10;
    private const uint TfhdDefaultFlags = 0x20;

    // The movie's track extends box gives each track's default sample flags, after its version and flags, track ID, sample
    // description index, default duration, and default size, 4 bytes each (mov_write_trex_tag in movenc.c).
    private const int TrexTrackIdOffset = 4;
    private const int TrexDefaultFlagsOffset = 20;

    // A sample is a sync sample, a keyframe a player can start decoding from, when its flags' is-non-sync bit is clear
    // (MOV_FRAG_SAMPLE_FLAG_IS_NON_SYNC in isom.h). A sample's flags are its own in the track run, or else the run's first
    // sample's flags for its first sample, or else the track fragment header's default, or else the track extends box's,
    // the order ffmpeg's MP4 demuxer reads them in (mov_read_tfhd and mov_read_trun,
    // https://github.com/FFmpeg/FFmpeg/blob/master/libavformat/mov.c). ffmpeg's muxer marks a fragment's first sample a
    // keyframe through the run's first sample flags, over a header default that marks every other video sample non-sync
    // (measured 2026-12-11, ffmpeg n9.1).
    private const uint SampleIsNonSync = 0x00010000;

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

    /// <summary>
    /// One fragment: where its <c>moof</c> starts, its and its <c>mdat</c>'s length, when its first video sample shows, and
    /// whether that sample is a keyframe.
    /// </summary>
    /// <param name="StartSeconds">
    /// When its first video sample shows: its decode time plus its composition offset; null for a fragment without video.
    /// </param>
    /// <param name="StartsAtKeyframe">Whether its first video sample is a sync sample, which a player can start decoding from.</param>
    public readonly record struct Fragment(long Offset, long Length, double? StartSeconds, bool StartsAtKeyframe);

    /// <summary>A track's id, its media's time scale, in units per second, and its samples' default flags.</summary>
    private readonly record struct Track(uint Id, uint TimeScale, uint DefaultSampleFlags);

    /// <summary>A fragment's first video sample: when it shows, in its track's time scale, and whether it's a sync sample.</summary>
    private readonly record struct VideoStart(long Time, bool IsSync);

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
                    !TryReadVideoStart(moof, track, out var start))
                {
                    return false;
                }

                _fragments.Add(new Fragment(
                    _position,
                    header.Size + media.Size,
                    start is { } video ? (double)video.Time / track.TimeScale : null,
                    start is { IsSync: true }));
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

    /// <summary>
    /// The first video track of an init segment's <c>moov</c> data, with its samples' default flags from the movie's track
    /// extends box, 0 without one, or null when it has no video track this reads.
    /// </summary>
    private static Track? ReadVideoTrack(byte[] movie)
    {
        foreach (var video in Mp4Boxes.VideoTracks(movie))
        {
            if (Mp4Boxes.Child(movie, video.Track, "tkhd") is { Length: > 0 } header &&
                Mp4Boxes.ReadUInt32(movie, header, movie[header.Start] == 1 ? LargeTrackIdOffset : TrackIdOffset) is { } id)
            {
                var extends = Mp4Boxes.Child(movie, Mp4Boxes.Whole("moov", movie), "mvex");
                var defaults = extends is { } box
                    ? Mp4Boxes.Children(movie, box)
                        .Where(child => child.Type == "trex" && Mp4Boxes.ReadUInt32(movie, child, TrexTrackIdOffset) == id)
                        .Select(child => Mp4Boxes.ReadUInt32(movie, child, TrexDefaultFlagsOffset))
                        .FirstOrDefault()
                    : null;
                return new Track(id, video.TimeScale, defaults ?? 0);
            }
        }

        return null;
    }

    /// <summary>
    /// Reads the fragment's first sample of <paramref name="track"/> into <paramref name="start"/>: when it shows, its decode
    /// time plus its composition offset, and whether it's a sync sample; null when the <c>moof</c> data has no track
    /// fragment of the track. False when it has one this can't read.
    /// </summary>
    private static bool TryReadVideoStart(byte[] moof, Track track, out VideoStart? start)
    {
        start = null;
        foreach (var trackFragment in Mp4Boxes.Children(moof, Mp4Boxes.Whole("moof", moof)).Where(box => box.Type == "traf"))
        {
            if (Mp4Boxes.Child(moof, trackFragment, "tfhd") is not { } header ||
                Mp4Boxes.ReadUInt32(moof, header, FragmentTrackIdOffset) != track.Id)
            {
                continue;
            }

            if (!TryReadDefaultFlags(moof, header, out var defaultFlags) ||
                Mp4Boxes.Child(moof, trackFragment, "tfdt") is not { Length: > 0 } decodeTimeBox ||
                (moof[decodeTimeBox.Start] == 1
                    ? Mp4Boxes.ReadUInt64(moof, decodeTimeBox, DecodeTimeOffset)
                    : Mp4Boxes.ReadUInt32(moof, decodeTimeBox, DecodeTimeOffset)) is not { } decodeTime ||
                Mp4Boxes.Child(moof, trackFragment, "trun") is not { } run ||
                ReadFirstSample(moof, run) is not { } first)
            {
                return false;
            }

            var flags = first.Flags ?? defaultFlags ?? track.DefaultSampleFlags;
            start = new VideoStart((long)decodeTime + first.CompositionOffset, (flags & SampleIsNonSync) == 0);
            return true;
        }

        return true;
    }

    /// <summary>
    /// Reads the track fragment header's default sample flags into <paramref name="flags"/>, null when it gives none. False
    /// when it says it gives them but is too short to hold them.
    /// </summary>
    private static bool TryReadDefaultFlags(byte[] moof, Mp4Boxes.Box header, out uint? flags)
    {
        flags = null;
        if (Mp4Boxes.ReadUInt32(moof, header, 0) is not { } versionAndFlags)
        {
            return false;
        }

        var present = versionAndFlags & 0xFFFFFF;
        if ((present & TfhdDefaultFlags) == 0)
        {
            return true;
        }

        var offset = FragmentTrackIdOffset + 4 + ((present & TfhdBaseDataOffset) != 0 ? 8 : 0);
        foreach (var field in (uint[])[TfhdSampleDescriptionIndex, TfhdDefaultDuration, TfhdDefaultSize])
        {
            offset += (present & field) != 0 ? 4 : 0;
        }

        flags = Mp4Boxes.ReadUInt32(moof, header, offset);
        return flags is not null;
    }

    /// <summary>
    /// The run's first sample's composition offset, 0 when the run gives none, and its own flags, null when the run gives
    /// neither them nor first sample flags; null when the run has no sample this reads.
    /// </summary>
    private static (long CompositionOffset, uint? Flags)? ReadFirstSample(byte[] moof, Mp4Boxes.Box run)
    {
        if (Mp4Boxes.ReadUInt32(moof, run, 0) is not { } versionAndFlags || Mp4Boxes.ReadUInt32(moof, run, 4) is not > 0)
        {
            return null;
        }

        var present = versionAndFlags & 0xFFFFFF;
        var offset = 8 + ((present & TrunDataOffset) != 0 ? 4 : 0);
        uint? flags = null;
        if ((present & TrunFirstSampleFlags) != 0)
        {
            if (Mp4Boxes.ReadUInt32(moof, run, offset) is not { } firstFlags)
            {
                return null;
            }

            flags = firstFlags;
            offset += 4;
        }

        offset += ((present & TrunSampleDuration) != 0 ? 4 : 0) + ((present & TrunSampleSize) != 0 ? 4 : 0);
        if ((present & TrunSampleFlags) != 0)
        {
            if (Mp4Boxes.ReadUInt32(moof, run, offset) is not { } sampleFlags)
            {
                return null;
            }

            flags = sampleFlags;
            offset += 4;
        }

        if ((present & TrunSampleCompositionOffset) == 0)
        {
            return (0, flags);
        }

        if (Mp4Boxes.ReadUInt32(moof, run, offset) is not { } composition)
        {
            return null;
        }

        return (versionAndFlags >> 24 == 1 ? (int)composition : composition, flags);
    }
}
