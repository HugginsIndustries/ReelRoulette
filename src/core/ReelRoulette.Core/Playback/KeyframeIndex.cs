using System.Text;

namespace ReelRoulette.Core.Playback;

/// <summary>
/// Reads a video's keyframe times from its container's own index, with a few small reads and seeks, never the media data
/// itself, since videos can sit on a network share: Matroska's Cues for MKV and WebM, and the first video track's sample
/// table for MP4 and MOV.
/// </summary>
public static class KeyframeIndex
{
    // The box types an MP4 or MOV file can start with, at bytes 4 to 8 after the box's size.
    private static readonly string[] Mp4FirstBoxTypes = ["ftyp", "moov", "mdat", "free", "skip", "wide"];

    /// <summary>
    /// The presentation times of the first video track's keyframes, from the container's own index, relative to the first
    /// keyframe (so the first is <see cref="TimeSpan.Zero"/>), ascending and distinct; or null when the file has no index
    /// this reads, such as an MKV without Cues, a fragmented MP4, or another container. <paramref name="stream"/> must be
    /// seekable. <see cref="IOException"/> and cancellation propagate.
    /// </summary>
    public static async Task<IReadOnlyList<TimeSpan>?> ReadAsync(Stream stream, CancellationToken cancellationToken)
    {
        var head = await SeekableReads.ReadUpToAsync(stream, 0, 8, cancellationToken);
        IReadOnlyList<long>? ticks = null;
        if (head.Length >= 4 && MatroskaReader.StartsWithEbmlHeader(head))
        {
            ticks = await MatroskaReader.ReadCuedKeyframesAsync(stream, cancellationToken);
        }
        else if (head.Length == 8 && Mp4FirstBoxTypes.Contains(Encoding.Latin1.GetString(head, 4, 4)))
        {
            ticks = await Mp4SampleTable.ReadAsync(stream, cancellationToken);
        }

        if (ticks is null || ticks.Count == 0)
        {
            return null;
        }

        var ordered = ticks.Distinct().Order().ToList();
        return ordered.Select(time => TimeSpan.FromTicks(time - ordered[0])).ToList();
    }
}
