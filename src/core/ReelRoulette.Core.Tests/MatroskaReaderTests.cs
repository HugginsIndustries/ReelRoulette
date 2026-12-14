using ReelRoulette.Core.Playback;
using Xunit;
using static ReelRoulette.Core.Tests.MatroskaBytes;

namespace ReelRoulette.Core.Tests;

public sealed class MatroskaReaderTests
{
    private const ulong VideoTrack = 1;
    private const ulong AudioTrack = 2;

    private static readonly byte[] VideoAndAudioTracks =
        Element(Ebml.Tracks, Track(VideoTrack, VideoTrackType), Track(AudioTrack, AudioTrackType));

    [Theory]
    [InlineData(XiphLacing)]
    [InlineData(FixedSizeLacing)]
    [InlineData(EbmlLacing)]
    public async Task AFirstAudioBlockOfLacedFrames_AfterAVideoBlock_IsLaced(byte lacing)
    {
        var file = File(
            VideoAndAudioTracks,
            Element(Ebml.Cluster, Unsigned(Ebml.Timestamp, 0), SimpleBlock(VideoTrack, KeyframeFlag, 1, 2, 3), SimpleBlock(AudioTrack, (byte)(KeyframeFlag | lacing), 1, 4, 4)));

        Assert.True(await ReadAsync(file));
    }

    [Fact]
    public async Task AFirstAudioBlockOfOneFrame_IsNotLaced_ThoughALaterOneIs()
    {
        var file = File(
            VideoAndAudioTracks,
            Element(
                Ebml.Cluster,
                SimpleBlock(AudioTrack, KeyframeFlag, 4, 4),
                SimpleBlock(AudioTrack, KeyframeFlag | FixedSizeLacing, 1, 4, 4)));

        Assert.False(await ReadAsync(file));
    }

    [Fact]
    public async Task AFirstAudioBlockInABlockGroup_IsRead()
    {
        var file = File(
            VideoAndAudioTracks,
            Element(Ebml.Cluster, BlockGroup(VideoTrack, 0, 1, 2, 3), BlockGroup(AudioTrack, XiphLacing, 1, 2, 4, 4)));

        Assert.True(await ReadAsync(file));
    }

    [Fact]
    public async Task AFirstAudioBlockInALaterCluster_OfUnknownSize_InASegmentOfUnknownSize_IsRead()
    {
        byte[] file =
        [
            .. Header(),
            .. UnknownSizeHeader(Ebml.Segment),
            .. VideoAndAudioTracks,
            .. UnknownSizeHeader(Ebml.Cluster), .. Unsigned(Ebml.Timestamp, 0), .. SimpleBlock(VideoTrack, KeyframeFlag, 1, 2, 3),
            .. UnknownSizeHeader(Ebml.Cluster), .. Unsigned(Ebml.Timestamp, 40), .. SimpleBlock(AudioTrack, KeyframeFlag | EbmlLacing, 1, 4, 4)
        ];

        Assert.True(await ReadAsync(file));
    }

    [Fact]
    public async Task OnlyTheFirstAudioTrack_Counts()
    {
        var file = File(
            Element(Ebml.Tracks, Track(VideoTrack, VideoTrackType), Track(AudioTrack, AudioTrackType), Track(3, AudioTrackType)),
            Element(Ebml.Cluster, SimpleBlock(3, KeyframeFlag | FixedSizeLacing, 1, 4, 4), SimpleBlock(AudioTrack, KeyframeFlag, 4, 4)));

        Assert.False(await ReadAsync(file));
    }

    [Fact]
    public async Task AFileWithoutAnAudioTrack_OrItsBlocks_HasNoAnswer()
    {
        var noAudioTrack = File(Element(Ebml.Tracks, Track(VideoTrack, VideoTrackType)), Element(Ebml.Cluster, SimpleBlock(VideoTrack, KeyframeFlag, 1)));
        var noAudioBlock = File(VideoAndAudioTracks, Element(Ebml.Cluster, SimpleBlock(VideoTrack, KeyframeFlag, 1)));

        Assert.Null(await ReadAsync(noAudioTrack));
        Assert.Null(await ReadAsync(noAudioBlock));
        Assert.Null(await ReadAsync([1, 2, 3, 4, 5, 6, 7, 8]));
    }

    private static byte[] File(params byte[][] segmentChildren) => [.. Header(), .. Element(Ebml.Segment, segmentChildren)];

    private static Task<bool?> ReadAsync(byte[] file) => MatroskaReader.ReadFirstAudioLacedAsync(new MemoryStream(file), CancellationToken.None);
}
