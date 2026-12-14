using System.Buffers.Binary;
using System.Text;

namespace ReelRoulette.Core.Tests;

/// <summary>Builds Matroska files in bytes, element by element, for tests that need a structure ffmpeg doesn't write.</summary>
internal static class MatroskaBytes
{
    // The EBML and Matroska element IDs the synthetic files use (RFC 8794, https://www.rfc-editor.org/rfc/rfc8794, and
    // RFC 9559, https://www.rfc-editor.org/rfc/rfc9559).
    public static class Ebml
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
        public const uint Duration = 0x4489;
        public const uint Tracks = 0x1654AE6B;
        public const uint TrackEntry = 0xAE;
        public const uint TrackNumber = 0xD7;
        public const uint TrackUid = 0x73C5;
        public const uint TrackType = 0x83;
        public const uint CodecId = 0x86;
        public const uint Audio = 0xE1;
        public const uint SamplingFrequency = 0xB5;
        public const uint Channels = 0x9F;
        public const uint BitDepth = 0x6264;
        public const uint Cluster = 0x1F43B675;
        public const uint Timestamp = 0xE7;
        public const uint SimpleBlock = 0xA3;
        public const uint BlockGroup = 0xA0;
        public const uint Block = 0xA1;
        public const uint Cues = 0x1C53BB6B;
        public const uint CuePoint = 0xBB;
        public const uint CueTime = 0xB3;
        public const uint CueTrackPositions = 0xB7;
        public const uint CueTrack = 0xF7;
    }

    public const ulong VideoTrackType = 1;
    public const ulong AudioTrackType = 2;

    // A block's flags: a keyframe, and the lacing bits of Xiph, fixed-size, and EBML lacing
    // (https://www.rfc-editor.org/rfc/rfc9559#section-10.2 and #section-10.3).
    public const byte KeyframeFlag = 0x80;
    public const byte XiphLacing = 0x02;
    public const byte FixedSizeLacing = 0x04;
    public const byte EbmlLacing = 0x06;

    /// <summary>An element's ID bytes, which keep its marker bit, so its width is its value's.</summary>
    public static byte[] Id(uint id)
    {
        var bytes = new byte[4];
        BinaryPrimitives.WriteUInt32BigEndian(bytes, id);
        return bytes.SkipWhile(octet => octet == 0).ToArray();
    }

    /// <summary>An element with its data size as an 8-byte variable-size integer.</summary>
    public static byte[] Element(uint id, params byte[][] children)
    {
        var data = children.SelectMany(child => child).ToArray();
        var size = new byte[8];
        BinaryPrimitives.WriteUInt64BigEndian(size, (ulong)data.Length);
        size[0] = 0x01;
        return [.. Id(id), .. size, .. data];
    }

    /// <summary>The header of an element of unknown size, as a live file writes its Segment and Clusters, whose children follow.</summary>
    public static byte[] UnknownSizeHeader(uint id) => [.. Id(id), 0x01, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF];

    public static byte[] Unsigned(uint id, ulong value)
    {
        var data = new byte[8];
        BinaryPrimitives.WriteUInt64BigEndian(data, value);
        return Element(id, data);
    }

    public static byte[] Float(uint id, double value)
    {
        var data = new byte[8];
        BinaryPrimitives.WriteDoubleBigEndian(data, value);
        return Element(id, data);
    }

    public static byte[] Text(uint id, string text) => Element(id, Encoding.ASCII.GetBytes(text));

    public static byte[] Header() => Element(Ebml.Header, Text(Ebml.DocType, "matroska"));

    public static byte[] Track(ulong number, ulong type, params byte[][] fields) =>
        Element(Ebml.TrackEntry, [Unsigned(Ebml.TrackNumber, number), Unsigned(Ebml.TrackUid, number), Unsigned(Ebml.TrackType, type), .. fields]);

    /// <summary>
    /// A SimpleBlock of <paramref name="track"/>'s at timestamp 0, with <paramref name="flags"/> and
    /// <paramref name="payload"/>, its frame or its lacing and frames.
    /// </summary>
    public static byte[] SimpleBlock(ulong track, byte flags, params byte[] payload) => Element(Ebml.SimpleBlock, BlockData(track, flags, payload));

    /// <summary>A BlockGroup holding a Block, as <see cref="SimpleBlock"/> describes it, whose flags hold only its lacing.</summary>
    public static byte[] BlockGroup(ulong track, byte flags, params byte[] payload) =>
        Element(Ebml.BlockGroup, Element(Ebml.Block, BlockData(track, flags, payload)));

    /// <summary>The payload of a block of equal-size frames laced together, with its count of frames less one.</summary>
    public static byte[] FixedSizeLaced(params byte[][] frames) => [(byte)(frames.Length - 1), .. frames.SelectMany(frame => frame)];

    public static byte[] SeekHead(params (uint Id, long Position)[] seeks) =>
        Element(
            Ebml.SeekHead,
            seeks.Select(seek => Element(Ebml.Seek, Element(Ebml.SeekId, Id(seek.Id)), Unsigned(Ebml.SeekPosition, (ulong)seek.Position)))
                .ToArray());

    // A track number below 127 takes one byte as a variable-size integer, its marker bit set.
    private static byte[] BlockData(ulong track, byte flags, byte[] payload) => [(byte)(0x80 | track), 0, 0, flags, .. payload];
}
