namespace ReelRoulette.Core.Library;

/// <summary>
/// A file's size and write time, as a refresh reads them, which tell a file changed in place, such as a video replaced
/// at the same path, from the one the catalog knew. A probe result keeps the stamp of the file it was read from.
/// </summary>
public readonly record struct FileStamp(long? SizeBytes, DateTime? LastWriteTimeUtc)
{
    /// <summary>Whether a file of <paramref name="sizeBytes"/> written at <paramref name="lastWriteTimeUtc"/> is the one stamped.</summary>
    public bool Matches(long? sizeBytes, DateTime? lastWriteTimeUtc) =>
        SizeBytes == sizeBytes && SameTime(LastWriteTimeUtc, lastWriteTimeUtc);

    /// <summary>Whether two write times are the same instant, to the tick, or both unknown.</summary>
    public static bool SameTime(DateTime? left, DateTime? right) => UtcTicks(left) == UtcTicks(right);

    private static long? UtcTicks(DateTime? time) =>
        time is { } value ? (value.Kind == DateTimeKind.Utc ? value : value.ToUniversalTime()).Ticks : null;
}
