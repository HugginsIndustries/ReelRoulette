using System.Globalization;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using ReelRoulette.Server.Contracts;

namespace ReelRoulette.Server.Services;

/// <summary>
/// A line of v0.15.0's <c>last.log</c> format split into its parts: when it was written, in the server's local time,
/// its source and level, lowercased, and its message.
/// </summary>
public sealed record ServerLogLine(DateTime Timestamp, string Source, string Level, string Message);

/// <summary>
/// Writes every <c>last.log</c> entry, from server code and from clients, as one JSON object per line, and keeps the
/// file and its archives to a fixed size. The server has one, which everything that logs shares.
/// </summary>
public sealed class ServerLogService
{
    /// <summary>The component of a server entry that doesn't give one.</summary>
    internal const string DefaultComp = "server";

    /// <summary>The component of an entry from a logger outside the app, such as ASP.NET Core's or Avalonia's.</summary>
    public const string FrameworkComp = "framework";

    /// <summary>The operation of a server entry that doesn't give one.</summary>
    internal const string DefaultOp = "Log";

    /// <summary>The most bytes one entry's line takes, its line break included.</summary>
    internal const int MaxEntryBytes = 16 * 1024;

    /// <summary>The size <c>last.log</c> never goes past: the entry that would take it there starts a new file.</summary>
    internal const long MaxFileBytes = 25 * 1024 * 1024;

    /// <summary>How many full files are kept, as <c>last.log.1</c>, the newest, and so on.</summary>
    internal const int MaxArchives = 10;

    private const string TimestampFormat = "yyyy-MM-dd HH:mm:ss.fff";

    // Ends a message that was cut to fit its line.
    private const string CutMark = "…";

    /// <summary>
    /// How an entry is written. It escapes quotes, control characters, and line separators, so text can't start
    /// another line, and leaves other text readable.
    /// </summary>
    internal static readonly JsonSerializerOptions EntryJson = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
        Converters = { new JsonStringEnumConverter(JsonNamingPolicy.CamelCase) }
    };

    // v0.15.0's line format, `[timestamp] [source] [level] message`. The WebUI's Log Viewer splits lines the same way,
    // and both are held to shared/fixtures/log-lines.json.
    private static readonly Regex LineFormat = new(
        @"^\[(?<timestamp>\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d{3})\] \[(?<source>[^\]]*)\] \[(?<level>[^\]]*)\] (?<message>.*)$",
        RegexOptions.Compiled);

    // Held from an entry's time to its append, so the file's order is the order of its times and no append meets a
    // rotation part way. Every instance takes the same one, since two can write to one folder.
    private static readonly object WriteLock = new();

    private readonly string _directory;
    private readonly string _logPath;

    public ServerLogService(string dataDirectory)
    {
        Directory.CreateDirectory(dataDirectory);
        _directory = dataDirectory;
        _logPath = Path.Combine(dataDirectory, "last.log");
    }

    /// <summary>Entries below this level aren't written. The server sets it once, when its settings load.</summary>
    public ServerLogLevel MinimumLevel { get; set; } = ServerLogLevel.Info;

    /// <summary>Writes an entry from server code that doesn't log through <see cref="ILogger"/>.</summary>
    public void Append(
        ServerLogLevel level,
        string message,
        ServerLogCategory cat = ServerLogCategory.General,
        string comp = DefaultComp,
        string op = DefaultOp)
    {
        Write(ServerLogEntry.FromServer(level, cat, comp, op, message));
    }

    /// <summary>
    /// Writes an entry at or above <see cref="MinimumLevel"/>, with its time and id. A message too long for
    /// <see cref="MaxEntryBytes"/> is cut. A failed write is reported on standard error and dropped.
    /// </summary>
    public void Write(ServerLogEntry entry)
    {
        if (entry.Lvl < MinimumLevel)
        {
            return;
        }

        try
        {
            lock (WriteLock)
            {
                var line = ToCutLine(Stamp(entry));
                var current = new FileInfo(_logPath);
                if (current.Exists && current.Length + line.Length > MaxFileBytes)
                {
                    Rotate();
                }

                File.AppendAllBytes(_logPath, line);
            }
        }
        catch (Exception ex)
        {
            ReportFailure(ex);
        }
    }

    /// <summary>Whether the entry's line, with what the writer adds, is within <see cref="MaxEntryBytes"/>.</summary>
    internal static bool Fits(ServerLogEntry entry) => ToLine(Stamp(entry)).Length <= MaxEntryBytes;

    /// <summary>Deletes archives past the number kept. The server does this as it starts, before its first entry.</summary>
    public void EnforceRetention()
    {
        try
        {
            foreach (var path in Directory.EnumerateFiles(_directory, Path.GetFileName(_logPath) + ".*"))
            {
                var suffix = path[(path.LastIndexOf('.') + 1)..];
                if (int.TryParse(suffix, NumberStyles.None, CultureInfo.InvariantCulture, out var number) && number > MaxArchives)
                {
                    File.Delete(path);
                }
            }
        }
        catch (Exception ex)
        {
            ReportFailure(ex);
        }
    }

    private static ServerLogEntry Stamp(ServerLogEntry entry)
    {
        var now = DateTimeOffset.UtcNow;
        return entry with
        {
            Ts = now.UtcDateTime.ToString("O", CultureInfo.InvariantCulture),
            IngestReqId = Guid.CreateVersion7(now).ToString("N")
        };
    }

    /// <summary>The entry's line, with its message cut when the line would be over <see cref="MaxEntryBytes"/>.</summary>
    private static byte[] ToCutLine(ServerLogEntry entry)
    {
        var line = ToLine(entry);
        var message = entry.Msg;
        while (line.Length > MaxEntryBytes && message.Length > 0)
        {
            // In proportion to the line's length and a little more, since characters take different numbers of bytes.
            message = message[..(int)((long)message.Length * MaxEntryBytes / line.Length * 9 / 10)];
            line = ToLine(entry with { Msg = message + CutMark });
        }

        return line;
    }

    private static byte[] ToLine(ServerLogEntry entry) => [.. JsonSerializer.SerializeToUtf8Bytes(entry, EntryJson), (byte)'\n'];

    /// <summary>
    /// Makes <c>last.log</c> the newest archive. The older ones move up only as far as the first unused number, or over
    /// the oldest when there is none. So when <c>last.log</c> can't be moved, as while something reads it on Windows,
    /// the next try finds number 1 unused and loses no further archive.
    /// </summary>
    private void Rotate()
    {
        var unused = 1;
        while (unused < MaxArchives && File.Exists(ArchivePath(unused)))
        {
            unused++;
        }

        for (var number = unused; number > 1; number--)
        {
            File.Move(ArchivePath(number - 1), ArchivePath(number), overwrite: true);
        }

        File.Move(_logPath, ArchivePath(1), overwrite: true);
    }

    private string ArchivePath(int number) => $"{_logPath}.{number}";

    // Never through ILogger, whose entries come back here.
    private static void ReportFailure(Exception ex) =>
        Console.Error.WriteLine($"Could not write to last.log: {ex.GetType().Name}: {ex.Message}");

    /// <summary>
    /// Splits a line of v0.15.0's format into its parts, or returns null for a line that isn't in it.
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
    /// read as the server's local time. A line that isn't in v0.15.0's format, such as an entry, matches only when no
    /// level, source, or time is asked for, with <paramref name="contains"/> searched in its whole text. The answer
    /// gives <paramref name="from"/> as the lines write their time, so a client can drop the lines it holds from before
    /// it.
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
