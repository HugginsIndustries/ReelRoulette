using System.Numerics;

namespace ReelRoulette.Core.Playback;

/// <summary>
/// Reads an MKV or WebM file's facts that ffprobe doesn't give, with a few small reads and seeks from its start: its cued
/// video keyframe times, and whether its first audio track's frames are laced. EBML is RFC 8794
/// (https://www.rfc-editor.org/rfc/rfc8794) and Matroska RFC 9559 (https://www.rfc-editor.org/rfc/rfc9559).
/// </summary>
public static class MatroskaReader
{
    // https://www.rfc-editor.org/rfc/rfc8794#section-8.1
    private const uint EbmlHeaderId = 0x1A45DFA3;

    // Elements that may appear anywhere, skipped like any element this doesn't read:
    // CRC-32 0xBF (https://www.rfc-editor.org/rfc/rfc8794#section-11.3.1) and Void 0xEC (#section-11.3.2).
    private const uint Crc32Id = 0xBF;
    private const uint VoidId = 0xEC;

    // https://www.rfc-editor.org/rfc/rfc9559#section-5.1: the Segment may have an unknown size, as a live file's does.
    private const uint SegmentId = 0x18538067;

    // https://www.rfc-editor.org/rfc/rfc9559#section-5.1.1 and #section-5.1.1.1.2.
    private const uint SeekHeadId = 0x114D9B74;
    private const uint SeekId = 0x4DBB;
    private const uint SeekIdId = 0x53AB;
    private const uint SeekPositionId = 0x53AC;

    // https://www.rfc-editor.org/rfc/rfc9559#section-5.1.2.9: TimestampScale is in nanoseconds, by default 1000000.
    private const uint InfoId = 0x1549A966;
    private const uint TimestampScaleId = 0x2AD7B1;
    private const ulong DefaultTimestampScale = 1_000_000;

    // https://www.rfc-editor.org/rfc/rfc9559#section-5.1.4, #section-5.1.4.1.1, and #section-5.1.4.1.3 (TrackType 1 is video).
    private const uint TracksId = 0x1654AE6B;
    private const uint TrackEntryId = 0xAE;
    private const uint TrackNumberId = 0xD7;
    private const uint TrackTypeId = 0x83;
    private const ulong VideoTrackType = 1;
    private const ulong AudioTrackType = 2;

    // https://www.rfc-editor.org/rfc/rfc9559#section-5.1.5.
    private const uint CuesId = 0x1C53BB6B;
    private const uint CuePointId = 0xBB;
    private const uint CueTimeId = 0xB3;
    private const uint CueTrackPositionsId = 0xB7;
    private const uint CueTrackId = 0xF7;

    // https://www.rfc-editor.org/rfc/rfc9559#section-5.1.3, #section-5.1.3.4, #section-5.1.3.5, and #section-5.1.3.5.1.
    private const uint ClusterId = 0x1F43B675;
    private const uint SimpleBlockId = 0xA3;
    private const uint BlockGroupId = 0xA0;
    private const uint BlockId = 0xA1;

    // A block's flags byte follows its track number and its 16-bit timestamp, and holds its lacing in bits 5 and 6,
    // counting from the most significant bit, which are 0 when its data is one frame
    // (https://www.rfc-editor.org/rfc/rfc9559#section-10.1 and #section-10.3).
    private const int BlockTimestampWidth = 2;
    private const byte LacingBits = 0x06;

    // How far past the first Cluster the lacing read looks for the audio track's first block, far past where it started in
    // every laced MKV measured (the Playback README's Audio lacing section).
    private const long LacingReadLimit = 16L * 1024 * 1024;

    // An element ID takes at most 4 bytes, and a data size at most 8.
    private const int MaxIdWidth = 4;
    private const int MaxSizeWidth = 8;

    // The largest SeekHead, Info, Tracks, or Cues element this reads whole: far beyond any real file's.
    private const long MaxElementSize = 64L * 1024 * 1024;

    private const ulong NanosecondsPerTick = 100;

    internal static bool StartsWithEbmlHeader(ReadOnlySpan<byte> head) =>
        head.Length >= 4 && (uint)(head[0] << 24 | head[1] << 16 | head[2] << 8 | head[3]) == EbmlHeaderId;

    /// <summary>
    /// The cued video keyframe times as ticks, in the file's order, or null when the file has no index this reads. They're
    /// read from the Cues element, found through the Segment's SeekHead, without reading any Cluster. Cues may index every
    /// keyframe or "be indexed selectively" (https://www.rfc-editor.org/rfc/rfc9559#section-4.5), so the times are the cued
    /// keyframes, which may be fewer than all.
    /// </summary>
    internal static async Task<IReadOnlyList<long>?> ReadCuedKeyframesAsync(Stream stream, CancellationToken cancellationToken)
    {
        if (await ReadLayoutAsync(stream, cancellationToken) is not { } layout ||
            !layout.Positions.TryGetValue(TracksId, out var tracksPosition) ||
            !layout.Positions.TryGetValue(CuesId, out var cuesPosition) ||
            await ReadElementAsync(stream, tracksPosition, TracksId, cancellationToken) is not { } tracks ||
            ReadTrackNumber(tracks, VideoTrackType) is not { } videoTrack)
        {
            return null;
        }

        var timestampScale = DefaultTimestampScale;
        if (layout.Positions.TryGetValue(InfoId, out var infoPosition))
        {
            if (await ReadElementAsync(stream, infoPosition, InfoId, cancellationToken) is not { } info)
            {
                return null;
            }

            timestampScale = ReadTimestampScale(info);
        }

        return await ReadElementAsync(stream, cuesPosition, CuesId, cancellationToken) is { } cues
            ? ReadCueTicks(cues, videoTrack, timestampScale)
            : null;
    }

    /// <summary>
    /// Whether the first audio track's first block holds several frames, laced, as mkvmerge writes audio by default; or null
    /// when the file isn't Matroska, or has no audio track, or none of its blocks within <see cref="LacingReadLimit"/> past
    /// the first Cluster. It reads each block's track number and steps over other tracks' blocks by their sizes.
    /// <paramref name="stream"/> must be seekable. <see cref="IOException"/> and cancellation propagate.
    /// </summary>
    public static async Task<bool?> ReadFirstAudioLacedAsync(Stream stream, CancellationToken cancellationToken)
    {
        if (await ReadLayoutAsync(stream, cancellationToken) is not { FirstCluster: { } firstCluster } layout ||
            !layout.Positions.TryGetValue(TracksId, out var tracksPosition) ||
            await ReadElementAsync(stream, tracksPosition, TracksId, cancellationToken) is not { } tracks ||
            ReadTrackNumber(tracks, AudioTrackType) is not { } audioTrack)
        {
            return null;
        }

        // Clusters and BlockGroups are entered, since their children follow their headers, and every other element is
        // stepped over by its size, so the walk passes from one Cluster into the next, whether its size is known or not.
        var position = firstCluster;
        var limit = Math.Min(layout.SegmentEnd, firstCluster + LacingReadLimit);
        while (position < limit && await ReadHeaderAsync(stream, position, cancellationToken) is { } header)
        {
            if (header.Id is ClusterId or BlockGroupId)
            {
                position = header.DataStart;
                continue;
            }

            if (header.Size is not { } size)
            {
                return null;
            }

            if (header.Id is SimpleBlockId or BlockId &&
                await ReadBlockHeaderAsync(stream, header.DataStart, size, cancellationToken) is { } block &&
                block.Track == audioTrack)
            {
                return (block.Flags & LacingBits) != 0;
            }

            position = header.DataStart + size;
        }

        return null;
    }

    /// <summary>
    /// Where the Segment's data starts and ends, and where its top-level elements are: those before the first Cluster,
    /// and those its SeekHead points to; or null for a file that isn't EBML with a Segment.
    /// </summary>
    private static async Task<SegmentLayout?> ReadLayoutAsync(Stream stream, CancellationToken cancellationToken)
    {
        if (await ReadHeaderAsync(stream, 0, cancellationToken) is not { Id: EbmlHeaderId, Size: { } ebmlSize } ebml)
        {
            return null;
        }

        var next = await ReadHeaderAsync(stream, ebml.DataStart + ebmlSize, cancellationToken);
        while (next is { Id: Crc32Id or VoidId, Size: { } skipped } skippedHeader)
        {
            next = await ReadHeaderAsync(stream, skippedHeader.DataStart + skipped, cancellationToken);
        }

        if (next is not { Id: SegmentId } segment)
        {
            return null;
        }

        var segmentStart = segment.DataStart;
        var segmentEnd = segment.Size is { } segmentSize ? Math.Min(segmentStart + segmentSize, stream.Length) : stream.Length;

        // The top-level elements before the first Cluster: the SeekHead, and Info, Tracks, and Cues when they come first.
        var positions = new Dictionary<uint, long>();
        long? firstCluster = null;
        var position = segmentStart;
        while (position < segmentEnd && await ReadHeaderAsync(stream, position, cancellationToken) is { } header)
        {
            if (header.Id == ClusterId)
            {
                firstCluster = position;
                break;
            }

            positions.TryAdd(header.Id, position);
            if (header.Size is not { } size)
            {
                break;
            }

            position = header.DataStart + size;
        }

        // A SeekHead may point to another SeekHead, as a file whose index is written at its end can; follow it once.
        // SeekPosition is a Segment Position: "measured in octets, from the beginning of the Element Data section of the
        // containing Segment element" (https://www.rfc-editor.org/rfc/rfc9559#section-16).
        var seekHead = positions.TryGetValue(SeekHeadId, out var firstSeekHead) ? firstSeekHead : (long?)null;
        var followed = false;
        while (seekHead is { } seekHeadPosition)
        {
            seekHead = null;
            if (await ReadElementAsync(stream, seekHeadPosition, SeekHeadId, cancellationToken) is not { } seekHeadData)
            {
                break;
            }

            foreach (var (seekId, seekPosition) in ReadSeeks(seekHeadData))
            {
                if (seekPosition > (ulong)(stream.Length - segmentStart))
                {
                    continue;
                }

                var target = segmentStart + (long)seekPosition;
                if (seekId != SeekHeadId)
                {
                    positions.TryAdd(seekId, target);
                }
                else if (!followed && target != seekHeadPosition)
                {
                    followed = true;
                    seekHead = target;
                }
            }
        }

        return new SegmentLayout(segmentEnd, positions, firstCluster);
    }

    /// <summary>The track number and flags of the block whose data starts at <paramref name="position"/>, or null when it's cut short.</summary>
    private static async Task<(ulong Track, byte Flags)?> ReadBlockHeaderAsync(
        Stream stream, long position, long size, CancellationToken cancellationToken)
    {
        var bytes = await SeekableReads.ReadUpToAsync(stream, position, (int)Math.Min(size, MaxSizeWidth + BlockTimestampWidth + 1), cancellationToken);
        var offset = 0;
        if (!TryReadVint(bytes, ref offset, MaxSizeWidth, keepMarker: false, out var track, out _) ||
            offset + BlockTimestampWidth >= bytes.Length)
        {
            return null;
        }

        return (track, bytes[offset + BlockTimestampWidth]);
    }

    private static IEnumerable<(uint Id, ulong Position)> ReadSeeks(byte[] seekHead)
    {
        foreach (var seek in Children(seekHead, 0, seekHead.Length) ?? [])
        {
            if (seek.Id != SeekId || Children(seekHead, seek.Start, seek.Length) is not { } fields)
            {
                continue;
            }

            // SeekID holds the binary element ID, marker bits included.
            var idField = fields.FirstOrDefault(field => field.Id == SeekIdId);
            var positionField = fields.FirstOrDefault(field => field.Id == SeekPositionId);
            if (idField.Length is > 0 and <= MaxIdWidth && positionField.Length > 0)
            {
                yield return ((uint)ReadUnsigned(seekHead, idField), ReadUnsigned(seekHead, positionField));
            }
        }
    }

    /// <summary>The number of the first track of <paramref name="trackType"/>, or null for a file without one.</summary>
    private static ulong? ReadTrackNumber(byte[] tracks, ulong trackType)
    {
        foreach (var entry in Children(tracks, 0, tracks.Length) ?? [])
        {
            if (entry.Id != TrackEntryId || Children(tracks, entry.Start, entry.Length) is not { } fields)
            {
                continue;
            }

            var type = fields.FirstOrDefault(field => field.Id == TrackTypeId);
            var number = fields.FirstOrDefault(field => field.Id == TrackNumberId);
            if (type.Id == TrackTypeId && ReadUnsigned(tracks, type) == trackType && number.Id == TrackNumberId)
            {
                return ReadUnsigned(tracks, number);
            }
        }

        return null;
    }

    private static ulong ReadTimestampScale(byte[] info)
    {
        var scale = (Children(info, 0, info.Length) ?? []).FirstOrDefault(field => field.Id == TimestampScaleId);
        return scale.Id == TimestampScaleId ? ReadUnsigned(info, scale) : DefaultTimestampScale;
    }

    private static List<long> ReadCueTicks(byte[] cues, ulong videoTrack, ulong timestampScale)
    {
        var ticks = new List<long>();
        foreach (var point in Children(cues, 0, cues.Length) ?? [])
        {
            if (point.Id != CuePointId || Children(cues, point.Start, point.Length) is not { } fields)
            {
                continue;
            }

            var time = fields.FirstOrDefault(field => field.Id == CueTimeId);
            var cuesVideo = fields
                .Where(field => field.Id == CueTrackPositionsId)
                .Select(field => Children(cues, field.Start, field.Length) ?? [])
                .Any(positionFields => positionFields.Any(track => track.Id == CueTrackId && ReadUnsigned(cues, track) == videoTrack));
            if (time.Id != CueTimeId || !cuesVideo)
            {
                continue;
            }

            // CueTime is in Segment Ticks, TimestampScale nanoseconds each (https://www.rfc-editor.org/rfc/rfc9559#section-11.1.2),
            // multiplied in 128 bits so a large time can't overflow.
            var value = (UInt128)ReadUnsigned(cues, time) * timestampScale / NanosecondsPerTick;
            if (value <= long.MaxValue)
            {
                ticks.Add((long)value);
            }
        }

        return ticks;
    }

    private readonly record struct ElementHeader(uint Id, long DataStart, long? Size);

    private sealed record SegmentLayout(long SegmentEnd, Dictionary<uint, long> Positions, long? FirstCluster);

    private readonly record struct Element(uint Id, int Start, int Length);

    /// <summary>The header of the element at <paramref name="position"/>, or null when the file ends or holds no valid header there.</summary>
    private static async Task<ElementHeader?> ReadHeaderAsync(Stream stream, long position, CancellationToken cancellationToken)
    {
        var bytes = await SeekableReads.ReadUpToAsync(stream, position, MaxIdWidth + MaxSizeWidth, cancellationToken);
        var offset = 0;
        if (!TryReadVint(bytes, ref offset, MaxIdWidth, keepMarker: true, out var id, out _) ||
            !TryReadVint(bytes, ref offset, MaxSizeWidth, keepMarker: false, out var size, out var unknownSize))
        {
            return null;
        }

        return new ElementHeader((uint)id, position + offset, unknownSize ? null : (long)size);
    }

    /// <summary>
    /// The data of the element at <paramref name="position"/>, or null when it isn't an <paramref name="expectedId"/> of a
    /// known size within the cap, or the file ends first.
    /// </summary>
    private static async Task<byte[]?> ReadElementAsync(Stream stream, long position, uint expectedId, CancellationToken cancellationToken)
    {
        if (await ReadHeaderAsync(stream, position, cancellationToken) is not { Size: { } size } header ||
            header.Id != expectedId || size > MaxElementSize)
        {
            return null;
        }

        return await SeekableReads.ReadAtAsync(stream, header.DataStart, (int)size, cancellationToken);
    }

    /// <summary>The child elements in <paramref name="data"/>'s range, or null when one has an unknown size or overruns the range.</summary>
    private static List<Element>? Children(byte[] data, int start, int length)
    {
        var children = new List<Element>();
        var span = data.AsSpan(start, length);
        var offset = 0;
        while (offset < span.Length)
        {
            if (!TryReadVint(span, ref offset, MaxIdWidth, keepMarker: true, out var id, out _) ||
                !TryReadVint(span, ref offset, MaxSizeWidth, keepMarker: false, out var size, out var unknownSize) ||
                unknownSize || size > (ulong)(span.Length - offset))
            {
                return null;
            }

            children.Add(new Element((uint)id, start + offset, (int)size));
            offset += (int)size;
        }

        return children;
    }

    /// <summary>An unsigned integer element's big-endian value, 0 to 8 bytes long.</summary>
    private static ulong ReadUnsigned(byte[] data, Element element)
    {
        ulong value = 0;
        foreach (var octet in data.AsSpan(element.Start, Math.Min(element.Length, 8)))
        {
            value = value << 8 | octet;
        }

        return value;
    }

    /// <summary>
    /// Reads a variable-size integer at <paramref name="offset"/>, whose width is one more than the count of zero bits before
    /// its first 1, the marker bit (https://www.rfc-editor.org/rfc/rfc8794#section-4.1). An element ID keeps its marker bit
    /// (#section-5), and a data size drops it (#section-6.1); a data size whose value bits are all 1 is unknown (#section-6.2).
    /// </summary>
    private static bool TryReadVint(ReadOnlySpan<byte> data, ref int offset, int maxWidth, bool keepMarker, out ulong value, out bool unknown)
    {
        value = 0;
        unknown = false;
        if (offset >= data.Length || data[offset] == 0)
        {
            return false;
        }

        var width = BitOperations.LeadingZeroCount((uint)data[offset]) - 24 + 1;
        if (width > maxWidth || offset + width > data.Length)
        {
            return false;
        }

        value = keepMarker ? data[offset] : (ulong)(data[offset] & (0xFF >> width));
        for (var index = 1; index < width; index++)
        {
            value = value << 8 | data[offset + index];
        }

        unknown = !keepMarker && value == (1UL << (7 * width)) - 1;
        offset += width;
        return true;
    }
}
