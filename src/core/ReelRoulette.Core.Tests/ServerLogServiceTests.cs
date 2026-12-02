using System.Diagnostics;
using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Extensions.Logging;
using ReelRoulette.Server.Services;
using Xunit;

namespace ReelRoulette.Core.Tests;

public sealed class ServerLogServiceTests : IDisposable
{
    private readonly string _directory = Path.Combine(TestIsolation.RootDirectory, "server-log-tests", Guid.NewGuid().ToString("N"));
    private readonly ServerLogService _log;

    public ServerLogServiceTests()
    {
        _log = new ServerLogService(_directory);
    }

    private string LogPath => Path.Combine(_directory, "last.log");

    public void Dispose()
    {
        Directory.Delete(_directory, recursive: true);
    }

    [Fact]
    public void AnEntry_IsWrittenWithEveryFieldItHas_InTheSchemasOrder()
    {
        _log.Write(new ServerLogEntry
        {
            UserAgent = "Firefox",
            SrcIp = "192.168.1.20",
            ClientTs = "2026-12-01T10:00:00.000Z",
            Build = "abc123",
            Ver = "0.15.1",
            SessionId = "session",
            ClientId = "client",
            SpanId = "span",
            TraceId = "trace",
            ClientOpId = "op-7",
            Data = new JsonObject { ["totalCount"] = 38833 },
            Msg = "Library panel updated.",
            Evt = "web.library.panel.updated",
            Op = "UpdateLibraryPanel",
            Comp = "web.library",
            Svc = ServerLogOrigin.Webui,
            Cat = ServerLogCategory.Action,
            Lvl = ServerLogLevel.Info
        });
        _log.Append(ServerLogLevel.Warn, "Only what's required.");

        var lines = ReadObjects(LogPath);
        Assert.Equal(
            [
                "ts", "lvl", "cat", "svc", "comp", "op", "evt", "msg", "data", "ingestReqId", "clientOpId", "traceId", "spanId",
                "clientId", "sessionId", "ver", "build", "clientTs", "srcIp", "userAgent"
            ],
            lines[0].Select(field => field.Key));
        Assert.Equal(["ts", "lvl", "cat", "svc", "comp", "op", "msg", "ingestReqId"], lines[1].Select(field => field.Key));
        Assert.Equal(
            """{"lvl":"info","cat":"action","svc":"webui","comp":"web.library","op":"UpdateLibraryPanel","evt":"web.library.panel.updated","msg":"Library panel updated.","data":{"totalCount":38833},"clientOpId":"op-7","traceId":"trace","spanId":"span","clientId":"client","sessionId":"session","ver":"0.15.1","build":"abc123","clientTs":"2026-12-01T10:00:00.000Z","srcIp":"192.168.1.20","userAgent":"Firefox"}""",
            WithoutWriterFields(lines[0]));
    }

    [Fact]
    public void LevelsCategoriesAndOrigins_AreWrittenByTheirFixedNames()
    {
        _log.MinimumLevel = ServerLogLevel.Trace;
        foreach (var level in Enum.GetValues<ServerLogLevel>())
        {
            _log.Append(level, "level");
        }

        foreach (var cat in Enum.GetValues<ServerLogCategory>())
        {
            _log.Append(ServerLogLevel.Info, "category", cat);
        }

        foreach (var origin in Enum.GetValues<ServerLogOrigin>())
        {
            _log.Write(new ServerLogEntry { Lvl = ServerLogLevel.Info, Svc = origin, Comp = "c", Op = "o", Msg = "origin" });
        }

        var lines = ReadObjects(LogPath);
        Assert.Equal(["trace", "debug", "info", "warn", "error", "fatal"], Values("level", "lvl"));
        Assert.Equal(["general", "action", "access", "job", "lifecycle", "connection"], Values("category", "cat"));
        Assert.Equal(["server", "webui"], Values("origin", "svc"));
        // None of these entries gave a category.
        Assert.All(lines.Where(line => (string?)line["msg"] != "category"), line => Assert.Equal("general", (string?)line["cat"]));

        IEnumerable<string?> Values(string message, string field) =>
            lines.Where(line => (string?)line["msg"] == message).Select(line => (string?)line[field]);
    }

    [Fact]
    public void Append_WithoutACompAndOp_UsesTheDefaults_AndKeepsTheOnesItGets()
    {
        _log.Append(ServerLogLevel.Info, "default");
        _log.Append(ServerLogLevel.Info, "own", ServerLogCategory.Job, "refresh.pipeline", "RunRefresh");

        Assert.Equal(
            [
                (ServerLogCategory.General, "server", "Log", "default"),
                (ServerLogCategory.Job, "refresh.pipeline", "RunRefresh", "own")
            ],
            TestLog.Entries(_directory).Select(entry => (entry.Cat, entry.Comp, entry.Op, entry.Msg)));
    }

    [Theory]
    [InlineData(null, "info,warn,error,fatal")]
    [InlineData(ServerLogLevel.Trace, "trace,debug,info,warn,error,fatal")]
    [InlineData(ServerLogLevel.Debug, "debug,info,warn,error,fatal")]
    [InlineData(ServerLogLevel.Error, "error,fatal")]
    public void EntriesBelowTheMinimumLevel_AreLeftOut(ServerLogLevel? minimum, string written)
    {
        _log.MinimumLevel = minimum ?? _log.MinimumLevel;

        foreach (var level in Enum.GetValues<ServerLogLevel>())
        {
            _log.Append(level, level.ToString());
        }

        Assert.Equal(written, string.Join(',', TestLog.Entries(_directory).Select(entry => entry.Msg.ToLowerInvariant())));
    }

    [Fact]
    public void Ts_IsTheUtcWriteTime_AndEachEntryHasItsOwnId()
    {
        var before = DateTime.UtcNow;
        for (var i = 0; i < 20; i++)
        {
            _log.Append(ServerLogLevel.Info, "entry");
        }

        var after = DateTime.UtcNow;
        var entries = TestLog.Entries(_directory);
        Assert.All(entries, entry =>
        {
            Assert.Matches(@"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{7}Z$", entry.Ts);
            Assert.InRange(DateTime.Parse(entry.Ts!, CultureInfo.InvariantCulture, DateTimeStyles.AdjustToUniversal), before, after);
            Assert.Matches("^[0-9a-f]{32}$", entry.IngestReqId);
        });
        Assert.Equal(20, entries.Select(entry => entry.IngestReqId).Distinct().Count());
    }

    [Fact]
    public void AServerEntry_InATrace_CarriesItsIds_AndOneOutsideLeavesThemOut()
    {
        using (var request = new Activity("request").SetIdFormat(ActivityIdFormat.W3C).Start())
        {
            _log.Append(ServerLogLevel.Info, "inside");

            var inside = TestLog.Entries(_directory).Single();
            Assert.Equal((request.TraceId.ToHexString(), request.SpanId.ToHexString()), (inside.TraceId, inside.SpanId));
        }

        Activity.Current = null;
        _log.Append(ServerLogLevel.Info, "outside");

        var outside = TestLog.Entries(_directory).Last();
        Assert.Equal((null, null), (outside.TraceId, outside.SpanId));
    }

    [Fact]
    public void TextThatCouldEndALine_StaysInsideItsEntry()
    {
        const string forged = "{\"ts\":\"2026-01-01T00:00:00Z\",\"lvl\":\"info\",\"msg\":\"forged\"}";
        var message = $"first\n{forged}\r\n{forged}\r{forged}\u0085{forged}\u2028{forged}\u2029\u0000\u001b[31m\u007f end";

        _log.Append(ServerLogLevel.Info, message);

        var text = File.ReadAllText(LogPath);
        Assert.EndsWith("\n", text, StringComparison.Ordinal);
        Assert.DoesNotContain(text[..^1], character => char.IsControl(character) || character is '\u2028' or '\u2029');
        Assert.Equal(message, TestLog.Entries(_directory).Single().Msg);
    }

    // Each kind of character takes a different number of bytes in the line, so the cut holds whatever the text is.
    [Theory]
    [InlineData("x")]
    [InlineData("é")]
    [InlineData("\u0001")]
    [InlineData("😀")]
    public void AnEntryThatIsTooLong_HasItsMessageCutToFit(string text)
    {
        var message = string.Concat(Enumerable.Repeat(text, ServerLogService.MaxEntryBytes));
        _log.Append(ServerLogLevel.Error, message, ServerLogCategory.Job, "comp", "Op");

        Assert.InRange(new FileInfo(LogPath).Length, ServerLogService.MaxEntryBytes / 2, ServerLogService.MaxEntryBytes);
        var entry = TestLog.Entries(_directory).Single();
        Assert.Equal((ServerLogLevel.Error, ServerLogCategory.Job, "comp", "Op"), (entry.Lvl, entry.Cat, entry.Comp, entry.Op));
        Assert.EndsWith("…", entry.Msg, StringComparison.Ordinal);
        Assert.StartsWith(entry.Msg[..^3], message, StringComparison.Ordinal);
    }

    [Fact]
    public void AnEntryThatJustFits_IsWrittenWhole()
    {
        var message = new string('x', ServerLogService.MaxEntryBytes - EmptyLineLength());
        _log.Append(ServerLogLevel.Info, message);

        Assert.Equal(ServerLogService.MaxEntryBytes, new FileInfo(LogPath).Length);
        Assert.Equal(message, TestLog.Entries(_directory).Single().Msg);
    }

    [Fact]
    public void AnEntryThatWouldPassTheSizeLimit_StartsANewFile()
    {
        var length = EmptyLineLength();
        SetLength(LogPath, ServerLogService.MaxFileBytes - length);

        _log.Append(ServerLogLevel.Info, "");
        Assert.False(File.Exists(Archive(1)));
        Assert.Equal(ServerLogService.MaxFileBytes, new FileInfo(LogPath).Length);

        _log.Append(ServerLogLevel.Info, "");
        Assert.Equal(ServerLogService.MaxFileBytes, new FileInfo(Archive(1)).Length);
        Assert.Equal(length, new FileInfo(LogPath).Length);
        Assert.Single(TestLog.Entries(_directory));
    }

    [Fact]
    public void Rotation_KeepsTenArchives_WithTheNewestFirst()
    {
        for (var number = 1; number <= ServerLogService.MaxArchives; number++)
        {
            File.WriteAllText(Archive(number), $"was {number}");
        }

        SetLength(LogPath, ServerLogService.MaxFileBytes);

        _log.Append(ServerLogLevel.Info, "new");

        Assert.Equal("new", TestLog.Entries(_directory).Single().Msg);
        Assert.Equal(ServerLogService.MaxFileBytes, new FileInfo(Archive(1)).Length);
        for (var number = 2; number <= ServerLogService.MaxArchives; number++)
        {
            Assert.Equal($"was {number - 1}", File.ReadAllText(Archive(number)));
        }

        Assert.Equal(ServerLogService.MaxArchives + 1, Directory.GetFiles(_directory).Length);
    }

    // So a rotation that can't move last.log after making room for it doesn't drop another archive each time it retries.
    [Fact]
    public void Rotation_MovesArchivesOnlyAsFarAsTheFirstUnusedNumber()
    {
        File.WriteAllText(Archive(1), "was 1");
        File.WriteAllText(Archive(2), "was 2");
        File.WriteAllText(Archive(4), "was 4");
        SetLength(LogPath, ServerLogService.MaxFileBytes);

        _log.Append(ServerLogLevel.Info, "new");

        Assert.Equal(ServerLogService.MaxFileBytes, new FileInfo(Archive(1)).Length);
        Assert.Equal(("was 1", "was 2", "was 4"), (File.ReadAllText(Archive(2)), File.ReadAllText(Archive(3)), File.ReadAllText(Archive(4))));
        Assert.False(File.Exists(Archive(5)));
    }

    [Fact]
    public void EnforceRetention_DeletesOnlyTheArchivesPastTheTenth()
    {
        _log.Append(ServerLogLevel.Info, "kept");
        foreach (var name in new[] { "last.log.1", "last.log.10", "last.log.11", "last.log.250", "last.log.old" })
        {
            File.WriteAllText(Path.Combine(_directory, name), name);
        }

        _log.EnforceRetention();

        Assert.Equal(
            ["last.log", "last.log.1", "last.log.10", "last.log.old"],
            Directory.GetFiles(_directory).Select(Path.GetFileName).Order(StringComparer.Ordinal));
    }

    [Fact]
    public void ParallelAppends_KeepEveryEntryWhole_InTheOrderOfTheirTimes_AcrossARotation()
    {
        const int writers = 16;
        const int perWriter = 100;
        // Room for some of the entries below, so last.log fills up and rotates while they're written. The line break
        // ends what fills it.
        const long filled = ServerLogService.MaxFileBytes - 100_000;
        SetLength(LogPath, filled - 1);
        File.AppendAllText(LogPath, "\n");
        // The server has one log, and other instances on the same folder must not break its appends either.
        var logs = new[] { _log, new ServerLogService(_directory) };

        // One thread per writer, released together, so every writer is appending at the same moment.
        using var start = new Barrier(writers);
        var threads = Enumerable.Range(0, writers).Select(writer => new Thread(() =>
        {
            start.SignalAndWait();
            for (var index = 0; index < perWriter; index++)
            {
                // Lengths vary so a shorter line written over a longer one would leave a fragment behind.
                logs[writer % 2].Append(ServerLogLevel.Info, $"w{writer:D2}-{index:D4} {new string('x', (writer * 7 + index) % 90)} END");
            }
        })).ToArray();
        foreach (var thread in threads)
        {
            thread.Start();
        }

        foreach (var thread in threads)
        {
            thread.Join();
        }

        var rotated = ReadObjects(Archive(1), filled);
        var current = ReadObjects(LogPath);
        Assert.NotEmpty(rotated);
        Assert.NotEmpty(current);
        Assert.False(File.Exists(Archive(2)));
        List<JsonObject> entries = [.. rotated, .. current];
        Assert.All(entries, entry => Assert.Matches(@"^w\d\d-\d{4} x* END$", (string?)entry["msg"]));
        Assert.Equal(
            Enumerable.Range(0, writers).SelectMany(writer => Enumerable.Range(0, perWriter).Select(index => $"w{writer:D2}-{index:D4}")),
            entries.Select(entry => ((string)entry["msg"]!)[..8]).Order(StringComparer.Ordinal));
        var times = entries.Select(entry => (string)entry["ts"]!).ToList();
        Assert.Equal(times.Order(StringComparer.Ordinal), times);
    }

    private string Archive(int number) => $"{LogPath}.{number}";

    /// <summary>How long an appended entry's line is with a blank message. Its time and id always take the same room.</summary>
    private int EmptyLineLength()
    {
        var directory = Path.Combine(_directory, "measure");
        new ServerLogService(directory).Append(ServerLogLevel.Info, "");
        var length = (int)new FileInfo(Path.Combine(directory, "last.log")).Length;
        Directory.Delete(directory, recursive: true);
        return length;
    }

    private static void SetLength(string path, long length)
    {
        using var file = File.Create(path);
        file.SetLength(length);
    }

    private static List<JsonObject> ReadObjects(string path, long from = 0)
    {
        using var file = File.OpenRead(path);
        file.Position = from;
        using var reader = new StreamReader(file);
        var entries = new List<JsonObject>();
        while (reader.ReadLine() is { } line)
        {
            entries.Add(JsonNode.Parse(line)!.AsObject());
        }

        return entries;
    }

    private static string WithoutWriterFields(JsonObject entry)
    {
        entry.Remove("ts");
        entry.Remove("ingestReqId");
        return entry.ToJsonString();
    }
}

/// <summary>Replaces standard error for the whole process, so it runs apart from parallel tests.</summary>
[Collection(nameof(ProcessEnvironmentCollection))]
public sealed class ServerLogFailureTests : IDisposable
{
    private readonly string _directory = Path.Combine(TestIsolation.RootDirectory, "server-log-failure-tests", Guid.NewGuid().ToString("N"));
    private readonly TextWriter _standardError = Console.Error;
    private readonly StringWriter _captured = new();

    public ServerLogFailureTests()
    {
        // A folder in the log's place makes every write to it fail.
        Directory.CreateDirectory(Path.Combine(_directory, "last.log"));
        Console.SetError(_captured);
    }

    public void Dispose()
    {
        Console.SetError(_standardError);
        Directory.Delete(_directory, recursive: true);
    }

    // Other providers get what's logged through ILogger, so one shows whether a failed write logged anything there.
    [Fact]
    public void AFailedWrite_IsReportedOnStandardError_AndLogsNothingThroughILogger()
    {
        var log = new ServerLogService(_directory);
        var logged = new CapturingProvider();
        using var loggers = LoggerFactory.Create(logging => logging.AddServerLog(log).AddProvider(logged));

        log.Append(ServerLogLevel.Warn, "Control pairing failed.");
        loggers.CreateLogger("ReelRoulette.Test").LogError("Catalog backup failed.");

        Assert.Equal(["Catalog backup failed."], logged.Messages);
        var lines = _captured.ToString().Split('\n', StringSplitOptions.RemoveEmptyEntries);
        Assert.Equal(2, lines.Length);
        Assert.All(lines, line => Assert.StartsWith("Could not write to last.log: ", line, StringComparison.Ordinal));
    }

    private sealed class CapturingProvider : ILoggerProvider, ILogger
    {
        public List<string> Messages { get; } = [];

        public ILogger CreateLogger(string categoryName) => this;

        public IDisposable? BeginScope<TState>(TState state)
            where TState : notnull => null;

        public bool IsEnabled(LogLevel logLevel) => true;

        public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception, Func<TState, Exception?, string> formatter) =>
            Messages.Add(formatter(state, exception));

        public void Dispose()
        {
        }
    }
}
