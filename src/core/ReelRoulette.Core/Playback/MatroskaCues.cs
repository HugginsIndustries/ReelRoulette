using System.Numerics;

namespace ReelRoulette.Core.Playback;

/// <summary>
/// Reads an MKV or WebM file's cued video keyframe times from its Cues element, found through the Segment's SeekHead,
/// without reading any Cluster. EBML is RFC 8794 (https://www.rfc-editor.org/rfc/rfc8794) and Matroska RFC 9559
/// (https://www.rfc-editor.org/rfc/rfc9559). Cues may index every keyframe or "be indexed selectively"
/// (https://www.rfc-editor.org/rfc/rfc9559#section-4.5), so the times are the cued keyframes, which may be fewer than all.
/// </summary>
internal static class MatroskaCues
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

    // https://www.rfc-editor.org/rfc/rfc9559#section-5.1.5.
    private const uint CuesId = 0x1C53BB6B;
    private const uint CuePointId = 0xBB;
    private const uint CueTimeId = 0xB3;
    private const uint CueTrackPositionsId = 0xB7;
    private const uint CueTrackId = 0xF7;

    private const uint ClusterId = 0x1F43B675;

    // An element ID takes at most 4 bytes, and a data size at most 8.
    private const int MaxIdWidth = 4;
    private const int MaxSizeWidth = 8;

    // The largest SeekHead, Info, Tracks, or Cues element this reads whole: far beyond any real file's.
    private const long MaxElementSize = 64L * 1024 * 1024;

    private const ulong NanosecondsPerTick = 100;

    public static bool StartsWithEbmlHeader(ReadOnlySpan<byte> head) =>
        head.Length >= 4 && (uint)(head[0] << 24 | head[1] << 16 | head[2] << 8 | head[3]) == EbmlHeaderId;

    /// <summary>The cued video keyframe times as ticks, in the file's order, or null when the file has no index this reads.</summary>
    public static async Task<IReadOnlyList<long>?> ReadAsync(Stream stream, CancellationToken cancellationToken)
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
        var position = segmentStart;
        while (position < segmentEnd && await ReadHeaderAsync(stream, position, cancellationToken) is { } header && header.Id != ClusterId)
        {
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

        if (!positions.TryGetValue(TracksId, out var tracksPosition) || !positions.TryGetValue(CuesId, out var cuesPosition) ||
            await ReadElementAsync(stream, tracksPosition, TracksId, cancellationToken) is not { } tracks ||
            ReadVideoTrackNumber(tracks) is not { } videoTrack)
        {
            return null;
        }

        var timestampScale = DefaultTimestampScale;
        if (positions.TryGetValue(InfoId, out var infoPosition))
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

    private static ulong? ReadVideoTrackNumber(byte[] tracks)
    {
        foreach (var entry in Children(tracks, 0, tracks.Length) ?? [])
        {
            if (entry.Id != TrackEntryId || Children(tracks, entry.Start, entry.Length) is not { } fields)
            {
                continue;
            }

            var type = fields.FirstOrDefault(field => field.Id == TrackTypeId);
            var number = fields.FirstOrDefault(field => field.Id == TrackNumberId);
            if (type.Id == TrackTypeId && ReadUnsigned(tracks, type) == VideoTrackType && number.Id == TrackNumberId)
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
