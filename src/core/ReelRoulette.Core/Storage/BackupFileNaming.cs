using System.Globalization;

namespace ReelRoulette.Core.Storage;

/// <summary>
/// Shared backup filename timestamp formatting and parsing for the server's settings and library catalog backups.
/// </summary>
public static class BackupFileNaming
{
    /// <summary>
    /// Builds a filesystem-safe timestamp suffix: local wall-clock time plus UTC offset (no colons).
    /// Examples: <c>2026-03-14_15-10-30_p0900</c> (UTC+9), <c>2026-03-14_06-30-00_m0800</c> (UTC-8).
    /// </summary>
    public static string FormatNowForBackupSuffix()
        => FormatForBackupSuffix(DateTimeOffset.Now);

    public static string FormatForBackupSuffix(DateTimeOffset when)
    {
        var stamp = when.ToString("yyyy-MM-dd_HH-mm-ss", CultureInfo.InvariantCulture);
        var totalMinutes = (int)when.Offset.TotalMinutes;
        var sign = totalMinutes >= 0 ? "p" : "m";
        var abs = Math.Abs(totalMinutes);
        var h = abs / 60;
        var m = abs % 60;
        return $"{stamp}_{sign}{h:D2}{m:D2}";
    }

    /// <summary>
    /// Reads back a suffix <see cref="FormatForBackupSuffix"/> wrote, the instant with its UTC offset. False for any
    /// other text, such as a name written by hand or by an older version.
    /// </summary>
    public static bool TryParseBackupSuffix(string suffix, out DateTimeOffset when)
    {
        when = default;
        const string StampFormat = "yyyy-MM-dd_HH-mm-ss";
        if (suffix.Length != StampFormat.Length + 6 ||
            suffix[StampFormat.Length] != '_' ||
            suffix[StampFormat.Length + 1] is not ('p' or 'm') ||
            !DateTime.TryParseExact(
                suffix.AsSpan(0, StampFormat.Length),
                StampFormat,
                CultureInfo.InvariantCulture,
                DateTimeStyles.None,
                out var stamp) ||
            !int.TryParse(suffix.AsSpan(StampFormat.Length + 2, 2), NumberStyles.None, CultureInfo.InvariantCulture, out var hours) ||
            !int.TryParse(suffix.AsSpan(StampFormat.Length + 4, 2), NumberStyles.None, CultureInfo.InvariantCulture, out var minutes) ||
            minutes >= 60)
        {
            return false;
        }

        var offset = TimeSpan.FromMinutes(hours * 60 + minutes);
        if (suffix[StampFormat.Length + 1] == 'm')
        {
            offset = -offset;
        }

        if (offset.Duration() > TimeSpan.FromHours(14))
        {
            return false;
        }

        try
        {
            when = new DateTimeOffset(stamp, offset);
            return true;
        }
        catch (ArgumentOutOfRangeException)
        {
            return false;
        }
    }

    /// <summary>
    /// Best-effort instant (UTC) for ordering backups and enforcing minimum gap; prefers creation UTC, then last-write UTC.
    /// </summary>
    public static DateTime GetFileOrderingUtcTimestamp(FileInfo file)
    {
        var creationUtc = file.CreationTimeUtc;
        var lastWriteUtc = file.LastWriteTimeUtc;
        if (creationUtc == DateTime.MinValue)
        {
            return lastWriteUtc;
        }

        if (lastWriteUtc == DateTime.MinValue)
        {
            return creationUtc;
        }

        return creationUtc >= lastWriteUtc ? creationUtc : lastWriteUtc;
    }
}
