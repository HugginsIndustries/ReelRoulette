using System.Globalization;
using System.Text.RegularExpressions;
using ReelRoulette.Server.Contracts;

namespace ReelRoulette.Server.Services;

/// <summary>
/// A <c>last.log</c> line split into its parts: when it was written, in the server's local time, its source and level,
/// lowercased, and its message.
/// </summary>
public sealed record ServerLogLine(DateTime Timestamp, string Source, string Level, string Message);

public sealed class ServerLogService
{
    private const string TimestampFormat = "yyyy-MM-dd HH:mm:ss.fff";

    // Today's line format, `[timestamp] [source] [level] message`, which Append writes. The WebUI's Log Viewer splits
    // lines the same way, and both are held to shared/fixtures/log-lines.json.
    private static readonly Regex LineFormat = new(
        @"^\[(?<timestamp>\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d{3})\] \[(?<source>[^\]]*)\] \[(?<level>[^\]]*)\] (?<message>.*)$",
        RegexOptions.Compiled);

    // Every last.log append in the process takes this lock, whichever instance makes it. Without it, appends made at
    // the same moment overwrite each other on Linux and fail to open the file on Windows.
    private static readonly object AppendLock = new();

    private readonly string _logPath;
    private readonly ILogger? _logger;

    public ServerLogService()
        : this(ServerDataPaths.DataDirectory())
    {
    }

    public ServerLogService(string appDataDirectory, ILogger? logger = null)
    {
        Directory.CreateDirectory(appDataDirectory);
        _logPath = Path.Combine(appDataDirectory, "last.log");
        _logger = logger;
    }

    public void Append(string level, string message)
    {
        Append("server", level, message);
    }

    /// <summary>
    /// Appends one line. Line breaks in any part become a literal <c>\n</c>, so a client message cannot add a line.
    /// </summary>
    public void Append(string source, string level, string message)
    {
        var timestamp = DateTime.Now.ToString(TimestampFormat, CultureInfo.InvariantCulture);
        var line = $"[{timestamp}] [{source}] [{level}] {message}".ReplaceLineEndings(@"\n");
        try
        {
            lock (AppendLock)
            {
                File.AppendAllText(_logPath, line + Environment.NewLine);
            }
        }
        catch (Exception ex)
        {
            // Logging must not fail the request that wrote it.
            _logger?.LogWarning(ex, "Failed to append to last.log.");
        }
    }

    /// <summary>
    /// Splits a line written in today's format into its parts, or returns null for a line that isn't in it.
    /// </summary>
    public static ServerLogLine? ParseLine(string line)
    {
        var match = LineFormat.Match(line);
        if (!match.Success
            || !DateTime.TryParseExact(match.Groups["timestamp"].Value, TimestampFormat, CultureInfo.InvariantCulture, DateTimeStyles.AssumeLocal, out var timestamp))
        {
            return null;
        }

        return new ServerLogLine(
            timestamp,
            match.Groups["source"].Value.ToLowerInvariant(),
            match.Groups["level"].Value.ToLowerInvariant(),
            match.Groups["message"].Value);
    }

    /// <summary>
    /// The last <paramref name="tail"/> lines (1–5000, 200 when not given) of those that match every filter given:
    /// <paramref name="contains"/> in the message, ignoring case; a level and a source among <paramref name="levels"/>
    /// and <paramref name="sources"/>, ignoring case; and a time at or after <paramref name="from"/>, the line's time
    /// read as the server's local time. A line that isn't in today's format matches only when no level, source, or
    /// time is asked for, with <paramref name="contains"/> searched in its whole text. The answer gives
    /// <paramref name="from"/> as the lines write their time, so a client can drop the lines it holds from before it.
    /// </summary>
    public ServerLogResponse Read(
        int tail,
        string? contains,
        IReadOnlyCollection<string>? levels = null,
        IReadOnlyCollection<string>? sources = null,
        DateTimeOffset? from = null)
    {
        var fromTimestamp = from?.ToLocalTime().DateTime.ToString(TimestampFormat, CultureInfo.InvariantCulture);
        if (!File.Exists(_logPath))
        {
            return new ServerLogResponse
            {
                SourcePath = _logPath,
                TotalLinesRead = 0,
                Lines = [],
                FromTimestamp = fromTimestamp
            };
        }

        var normalizedTail = Math.Clamp(tail <= 0 ? 200 : tail, 1, 5000);
        var needle = string.IsNullOrWhiteSpace(contains) ? null : contains.Trim();
        var wantedLevels = Wanted(levels);
        var wantedSources = Wanted(sources);
        var needsParts = wantedLevels is not null || wantedSources is not null || from is not null;

        bool Matches(string line)
        {
            var parts = ParseLine(line);
            if (parts is null)
            {
                return !needsParts && (needle is null || line.Contains(needle, StringComparison.OrdinalIgnoreCase));
            }

            return (needle is null || parts.Message.Contains(needle, StringComparison.OrdinalIgnoreCase))
                && (wantedLevels is null || wantedLevels.Contains(parts.Level))
                && (wantedSources is null || wantedSources.Contains(parts.Source))
                && (from is null || new DateTimeOffset(parts.Timestamp) >= from);
        }

        var selected = File.ReadLines(_logPath).Where(Matches).TakeLast(normalizedTail).ToList();
        return new ServerLogResponse
        {
            SourcePath = _logPath,
            TotalLinesRead = selected.Count,
            Lines = selected,
            FromTimestamp = fromTimestamp
        };
    }

    /// <summary>The values asked for, ignoring case and blanks, or null when none are, which asks for every value.</summary>
    private static HashSet<string>? Wanted(IReadOnlyCollection<string>? values)
    {
        var wanted = (values ?? [])
            .Where(value => !string.IsNullOrWhiteSpace(value))
            .Select(value => value.Trim())
            .ToHashSet(StringComparer.OrdinalIgnoreCase);
        return wanted.Count == 0 ? null : wanted;
    }
}
