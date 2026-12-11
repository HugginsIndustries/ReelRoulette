using System.Buffers.Binary;
using System.Text;

namespace ReelRoulette.Core.Playback;

/// <summary>
/// Reads the boxes of MP4 and MOV files, and of the fragmented MP4 that HLS streams carry: a top-level box found by
/// seeking past the ones before it, and the boxes within one read whole. The box layouts are Apple's QuickTime File
/// Format pages, which ISO BMFF (MP4) shares.
/// </summary>
internal static class Mp4Boxes
{
    // A box header is a 4-byte big-endian size and a 4-byte type; a size of 1 means a 64-bit size follows the type, and a
    // size of 0 means the box runs to the end of the file
    // (https://developer.apple.com/documentation/quicktime-file-format/movie_atom, and the same in ISO BMFF).
    private const int BoxHeaderSize = 8;
    private const int LargeBoxHeaderSize = 16;

    // The handler's component subtype for a video track
    // (https://developer.apple.com/documentation/quicktime-file-format/handler_reference_atom), at offset 8 after the
    // version, flags, and component type.
    private const string VideoHandler = "vide";
    private const int HandlerSubtypeOffset = 8;

    // The media header's time scale follows the version, flags, creation time, and modification time
    // (https://developer.apple.com/documentation/quicktime-file-format/media_header_atom): at offset 12 in version 0, and
    // at 20 in version 1, whose two times are 8 bytes each.
    private const int TimeScaleOffset = 12;
    private const int LargeTimeScaleOffset = 20;

    public readonly record struct Box(string Type, int Start, int Length);

    /// <summary>A box's type, its header's length, and its size as declared, header included, 0 meaning to the file's end.</summary>
    public readonly record struct Header(string Type, int HeaderSize, long Size);

    /// <summary>A video track's box, its media box, and its media's time scale.</summary>
    public readonly record struct VideoTrack(Box Track, Box Media, uint TimeScale);

    /// <summary>The header of the top-level box at <paramref name="position"/>, or null when the file doesn't hold all of it.</summary>
    public static async Task<Header?> ReadHeaderAsync(Stream stream, long position, CancellationToken cancellationToken)
    {
        var bytes = await SeekableReads.ReadUpToAsync(stream, position, LargeBoxHeaderSize, cancellationToken);
        return ReadBoxHeader(bytes, 0, bytes.Length);
    }

    /// <summary>
    /// The data of the first top-level box of <paramref name="type"/>, found by seeking past each box before it, or null
    /// when there's none, the file's boxes can't be read up to it, or its data is larger than <paramref name="maxSize"/>.
    /// </summary>
    public static async Task<byte[]?> ReadTopLevelAsync(Stream stream, string type, long maxSize, CancellationToken cancellationToken)
    {
        long position = 0;
        while (position < stream.Length)
        {
            if (await ReadHeaderAsync(stream, position, cancellationToken) is not { } header ||
                SizeWithin(header, stream.Length - position) is not { } boxSize)
            {
                return null;
            }

            if (header.Type == type)
            {
                var size = boxSize - header.HeaderSize;
                return size > maxSize ? null : await SeekableReads.ReadAtAsync(stream, position + header.HeaderSize, (int)size, cancellationToken);
            }

            position += boxSize;
        }

        return null;
    }

    /// <summary>The box spanning all of <paramref name="data"/>, read whole as a box's data.</summary>
    public static Box Whole(string type, byte[] data) => new(type, 0, data.Length);

    /// <summary>The boxes within <paramref name="parent"/>'s data, up to the first that can't be read.</summary>
    public static List<Box> Children(byte[] data, Box parent)
    {
        var children = new List<Box>();
        var offset = parent.Start;
        var end = parent.Start + parent.Length;
        while (ReadBoxHeader(data, offset, end - offset) is { } header && SizeWithin(header, end - offset) is { } size)
        {
            children.Add(new Box(header.Type, offset + header.HeaderSize, (int)size - header.HeaderSize));
            offset += (int)size;
        }

        return children;
    }

    /// <summary>The first child box of <paramref name="type"/>, or null when there's none or no parent.</summary>
    public static Box? Child(byte[] data, Box? parent, string type) =>
        parent is { } box ? Children(data, box).Cast<Box?>().FirstOrDefault(child => child!.Value.Type == type) : null;

    /// <summary>The movie's video tracks, those whose handler is video and whose media header has a time scale, in order.</summary>
    public static IEnumerable<VideoTrack> VideoTracks(byte[] movie)
    {
        foreach (var track in Children(movie, Whole("moov", movie)).Where(box => box.Type == "trak"))
        {
            if (Child(movie, track, "mdia") is not { } media ||
                Child(movie, media, "hdlr") is not { Length: >= HandlerSubtypeOffset + 4 } handler ||
                Encoding.Latin1.GetString(movie, handler.Start + HandlerSubtypeOffset, 4) != VideoHandler ||
                ReadTimeScale(movie, Child(movie, media, "mdhd")) is not { } timeScale)
            {
                continue;
            }

            yield return new VideoTrack(track, media, timeScale);
        }
    }

    /// <summary>The 4-byte big-endian number at <paramref name="offset"/> into the box's data, or null past its end.</summary>
    public static uint? ReadUInt32(byte[] data, Box box, int offset) =>
        box.Length >= offset + 4 ? BinaryPrimitives.ReadUInt32BigEndian(data.AsSpan(box.Start + offset)) : null;

    /// <summary>The 8-byte big-endian number at <paramref name="offset"/> into the box's data, or null past its end.</summary>
    public static ulong? ReadUInt64(byte[] data, Box box, int offset) =>
        box.Length >= offset + 8 ? BinaryPrimitives.ReadUInt64BigEndian(data.AsSpan(box.Start + offset)) : null;

    private static uint? ReadTimeScale(byte[] movie, Box? mediaHeader)
    {
        if (mediaHeader is not { Length: > 0 } box)
        {
            return null;
        }

        return ReadUInt32(movie, box, movie[box.Start] == 1 ? LargeTimeScaleOffset : TimeScaleOffset) is > 0 and var scale ? scale : null;
    }

    /// <summary>
    /// The box's size within the <paramref name="remaining"/> bytes from its start: to their end for a size of 0, and no
    /// further for a larger one; or null for a size smaller than its header.
    /// </summary>
    private static long? SizeWithin(Header header, long remaining) =>
        header.Size == 0 ? remaining : header.Size < header.HeaderSize ? null : Math.Min(header.Size, remaining);

    /// <summary>The header of the box at <paramref name="offset"/>, or null when fewer than its header's bytes are available.</summary>
    private static Header? ReadBoxHeader(byte[] data, int offset, int available)
    {
        if (available < BoxHeaderSize)
        {
            return null;
        }

        var size = (long)BinaryPrimitives.ReadUInt32BigEndian(data.AsSpan(offset));
        var type = Encoding.Latin1.GetString(data, offset + 4, 4);
        var headerSize = BoxHeaderSize;
        if (size == 1)
        {
            if (available < LargeBoxHeaderSize)
            {
                return null;
            }

            size = (long)Math.Min(BinaryPrimitives.ReadUInt64BigEndian(data.AsSpan(offset + BoxHeaderSize)), long.MaxValue);
            headerSize = LargeBoxHeaderSize;
        }

        return new Header(type, headerSize, size);
    }
}
