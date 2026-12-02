using System.Globalization;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization;
using ReelRoulette.Server.Contracts;

namespace ReelRoulette.Server.Services;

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

    /// <summary>
    /// Writes an entry from server code that doesn't log through <see cref="ILogger"/>. An exception is written
    /// beside <paramref name="data"/> as its <c>error</c>, only as <see cref="ServerLogError"/> describes it.
    /// </summary>
    public void Append(
        ServerLogLevel level,
        string message,
        ServerLogCategory cat = ServerLogCategory.General,
        string comp = DefaultComp,
        string op = DefaultOp,
        JsonObject? data = null,
        Exception? ex = null)
    {
        if (ex != null)
        {
            // A copy, so the caller's object is left as it was.
            data = data?.DeepClone().AsObject() ?? [];
            data["error"] = ServerLogError.Describe(ex);
        }

        Write(ServerLogEntry.FromServer(level, cat, comp, op, message) with { Data = data });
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
    /// the oldest when there is none. So when <c>last.log</c> can't be moved, as while another program holds it open on
    /// Windows, the next try finds number 1 unused and loses no further archive.
    /// </summary>
    private void Rotate()
    {
        var unused = 1;
        while (unused < MaxArchives && File.Exists(ArchivePath(_logPath, unused)))
        {
            unused++;
        }

        for (var number = unused; number > 1; number--)
        {
            File.Move(ArchivePath(_logPath, number - 1), ArchivePath(_logPath, number), overwrite: true);
        }

        File.Move(_logPath, ArchivePath(_logPath, 1), overwrite: true);
    }

    // Never through ILogger, whose entries come back here.
    private static void ReportFailure(Exception ex) =>
        Console.Error.WriteLine($"Could not write to last.log: {ex.GetType().Name}: {ex.Message}");

    /// <summary>A page of the Log Viewer's entries, read from <c>last.log</c> and its archives.</summary>
    internal LogViewerResponse Read(LogViewerQuery query) => new ServerLogReader(_logPath, query).ReadPage();

    /// <summary>Where the archive numbered <paramref name="number"/> of <paramref name="logPath"/> is kept.</summary>
    internal static string ArchivePath(string logPath, int number) => $"{logPath}.{number}";
}
