using System.Buffers.Binary;

namespace ReelRoulette.Core.Playback;

/// <summary>
/// Reads an MP4 or MOV file's video keyframe times from the first video track's sample table in its <c>moov</c> box,
/// found by seeking past each top-level box, without reading <c>mdat</c>. The edit list is left out: it shifts every
/// time alike, and the times are relative to the first keyframe.
/// </summary>
internal static class Mp4SampleTable
{
    // The largest moov this reads whole: far beyond any real file's.
    private const long MaxMovieSize = 128L * 1024 * 1024;

    /// <summary>The video keyframe times as ticks, in sample order, or null when the file has no index this reads.</summary>
    public static async Task<IReadOnlyList<long>?> ReadAsync(Stream stream, CancellationToken cancellationToken) =>
        await Mp4Boxes.ReadTopLevelAsync(stream, "moov", MaxMovieSize, cancellationToken) is { } movie
            ? ReadVideoKeyframeTicks(movie)
            : null;

    /// <summary>The keyframe ticks of the first video track whose time-to-sample table holds samples, or null for none.</summary>
    private static List<long>? ReadVideoKeyframeTicks(byte[] movie)
    {
        foreach (var track in Mp4Boxes.VideoTracks(movie))
        {
            var sampleTable = Mp4Boxes.Child(movie, Mp4Boxes.Child(movie, track.Media, "minf"), "stbl");
            if (ReadTable(movie, Mp4Boxes.Child(movie, sampleTable, "stts"), 8) is not { Count: > 0 } timeToSample)
            {
                continue;
            }

            var syncSamples = ReadTable(movie, Mp4Boxes.Child(movie, sampleTable, "stss"), 4);
            var compositionOffsets = ReadTable(movie, Mp4Boxes.Child(movie, sampleTable, "ctts"), 8);
            if (KeyframeTicks(movie, timeToSample, syncSamples, compositionOffsets, track.TimeScale) is { Count: > 0 } ticks)
            {
                return ticks;
            }
        }

        return null;
    }

    /// <summary>
    /// The table's entries, each <paramref name="entrySize"/> bytes, as the offsets of each in <paramref name="movie"/>, after
    /// its version, flags, and entry count (4 bytes each); or null when there's no table or its entries overrun it.
    /// </summary>
    private static IReadOnlyList<int>? ReadTable(byte[] movie, Mp4Boxes.Box? table, int entrySize)
    {
        if (table is not { Length: >= 8 } box)
        {
            return null;
        }

        var count = BinaryPrimitives.ReadUInt32BigEndian(movie.AsSpan(box.Start + 4));
        if (count > (ulong)(box.Length - 8) / (ulong)entrySize)
        {
            return null;
        }

        var first = box.Start + 8;
        return Enumerable.Range(0, (int)count).Select(index => first + index * entrySize).ToList();
    }

    private static List<long> KeyframeTicks(
        byte[] movie, IReadOnlyList<int> timeToSample, IReadOnlyList<int>? syncSamples, IReadOnlyList<int>? compositionOffsets,
        uint timeScale)
    {
        // stts holds "the number of consecutive samples with the same time delta, and the delta of those samples"
        // (https://developer.apple.com/documentation/quicktime-file-format/time-to-sample_atom), 4 bytes each.
        var sampleCount = timeToSample.Sum(entry => (long)BinaryPrimitives.ReadUInt32BigEndian(movie.AsSpan(entry)));

        // stss holds sample numbers, starting at 1, "arranged in strictly increasing order of sample number", and "If no
        // sync sample atom exists, then all the samples are key frames"
        // (https://developer.apple.com/documentation/quicktime-file-format/sync_sample_atom).
        var keyframes = syncSamples is null
            ? LongRange(sampleCount)
            : syncSamples.Select(entry => (long)BinaryPrimitives.ReadUInt32BigEndian(movie.AsSpan(entry)) - 1);

        var ticks = new List<long>();
        var decode = new RunCursor(movie, timeToSample);
        var composition = new RunCursor(movie, compositionOffsets ?? []);
        foreach (var sample in keyframes)
        {
            if (!decode.MoveTo(sample))
            {
                break;
            }

            // A keyframe's presentation time is its decode time, the sum of the durations of the samples before it, plus its
            // composition offset. ctts holds runs of a sample count and an offset, 4 bytes each, and "The delta expressed in
            // the composition offset table can be positive or negative"
            // (https://developer.apple.com/documentation/quicktime-file-format/composition_offset_atom), so the offset reads
            // as signed in both versions, as ffmpeg reads it.
            var offset = composition.MoveTo(sample) ? (int)composition.Value : 0;
            var decodeTime = decode.Total + (sample - decode.First) * (long)decode.Value;
            ticks.Add((long)((Int128)(decodeTime + offset) * TimeSpan.TicksPerSecond / timeScale));
        }

        return ticks;
    }

    private static IEnumerable<long> LongRange(long count)
    {
        for (var sample = 0L; sample < count; sample++)
        {
            yield return sample;
        }
    }

    /// <summary>
    /// Walks a table of runs, each a 4-byte sample count and a 4-byte value, forward to a sample, keeping the run's first
    /// sample and the sum of count × value over the runs before it.
    /// </summary>
    private sealed class RunCursor(byte[] movie, IReadOnlyList<int> runs)
    {
        private int _index;

        public long First { get; private set; }
        public long Total { get; private set; }
        public uint Value => BinaryPrimitives.ReadUInt32BigEndian(movie.AsSpan(runs[_index] + 4));

        private long Count => BinaryPrimitives.ReadUInt32BigEndian(movie.AsSpan(runs[_index]));

        /// <summary>Moves to the run holding <paramref name="sample"/>, numbered from 0, which must not be before the current run; false past the last.</summary>
        public bool MoveTo(long sample)
        {
            while (_index < runs.Count && sample >= First + Count)
            {
                Total += Count * Value;
                First += Count;
                _index++;
            }

            return _index < runs.Count;
        }
    }
}
