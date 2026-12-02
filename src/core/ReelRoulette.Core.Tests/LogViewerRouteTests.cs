using System.Globalization;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.Extensions.DependencyInjection;
using ReelRoulette.Server.Contracts;
using ReelRoulette.Server.Hosting;
using ReelRoulette.Server.Services;
using Xunit;

namespace ReelRoulette.Core.Tests;

/// <summary>
/// <c>GET /control/log-viewer</c>: its filters, its pages back through <c>last.log</c> and its archives, its live polls,
/// and how little of the log each reads.
/// </summary>
public sealed class LogViewerRouteTests : IDisposable
{
    private static readonly DateTimeOffset Start = new(2026, 12, 1, 9, 0, 0, TimeSpan.Zero);

    private readonly string _directory = Path.Combine(TestIsolation.RootDirectory, "log-viewer-tests", Guid.NewGuid().ToString("N"));
    private readonly ServerLogService _logs;

    public LogViewerRouteTests()
    {
        _logs = new ServerLogService(_directory);
    }

    private string LogPath => Path.Combine(_directory, "last.log");

    public void Dispose()
    {
        Directory.Delete(_directory, recursive: true);
    }

    [Fact]
    public void Filters_KeepExactlyTheLevelsCategoriesAndSourcesAsked_AndTheWholeComponent()
    {
        WriteFile(
            LogPath,
            Line(1, "trace", lvl: ServerLogLevel.Trace),
            Line(2, "debug from the player", lvl: ServerLogLevel.Debug, svc: ServerLogOrigin.Webui, comp: "web.player"),
            Line(3, "a job", cat: ServerLogCategory.Job),
            Line(4, "a lifecycle error", lvl: ServerLogLevel.Error, cat: ServerLogCategory.Lifecycle),
            Line(5, "a fatal access", lvl: ServerLogLevel.Fatal, cat: ServerLogCategory.Access, svc: ServerLogOrigin.Webui, comp: "web"),
            Line(6, "a connection", cat: ServerLogCategory.Connection));

        Assert.Equal(["a fatal access", "debug from the player", "trace"], Messages(Read(lvl: ["trace", "DEBUG", "fatal"])));
        Assert.Equal(["a connection", "a lifecycle error", "a job"], Messages(Read(cat: ["job", "Lifecycle", "connection"])));
        Assert.Equal(["a fatal access", "debug from the player"], Messages(Read(svc: ["webui"])));
        Assert.Equal(["debug from the player"], Messages(Read(comp: "Web.Player")));
        Assert.Equal(["a fatal access"], Messages(Read(comp: "web")));
        Assert.Equal(["a fatal access"], Messages(Read(lvl: ["fatal", "debug"], cat: ["access", "job"], svc: ["webui", "server"])));
    }

    [Fact]
    public void Text_SearchesTheWholeEntry_IgnoringCase_SoAnIdOrAnOperationFindsIt()
    {
        WriteFile(LogPath, Line(1, "Refresh finished.", op: "RunRefresh"), Line(2, "Something else."), Line(3, "A third."));
        var id = JsonDocument.Parse(File.ReadLines(LogPath).ElementAt(1)).RootElement.GetProperty("ingestReqId").GetString()!;

        Assert.Equal(["Something else."], Messages(Read(text: id.ToUpperInvariant())));
        Assert.Equal(["Refresh finished."], Messages(Read(text: "runrefresh")));
    }

    [Fact]
    public void Text_FindsAQuoteABackslashAndAnEmoji_AsTyped_ThoughTheLogEscapesThem()
    {
        WriteFile(LogPath, Line(1, "Said \"hi\"."), Line(2, @"Read C:\media\clip.mp4."), Line(3, "Liked 👍."), Line(4, "Plain."));
        Assert.Contains("\\uD83D", File.ReadAllText(LogPath), StringComparison.Ordinal);

        Assert.Equal(["Said \"hi\"."], Messages(Read(text: "\"hi\"")));
        Assert.Equal([@"Read C:\media\clip.mp4."], Messages(Read(text: @"c:\MEDIA")));
        Assert.Equal(["Liked 👍."], Messages(Read(text: "👍")));
    }

    [Fact]
    public void From_KeepsEntriesAtOrAfterTheInstant_AndReadsNoFurther()
    {
        WriteFile(LogPath, Line(1, "before"), Line(5, "at the start"), Line(9, "after"));
        // Reading an archive would fail.
        Directory.CreateDirectory(Archive(1));

        var page = Read(from: Start.AddMinutes(5));

        Assert.Equal(["after", "at the start"], Messages(page));
        Assert.Null(page.Older);
        Assert.Equal(["after", "at the start"], Messages(Read(from: Start.AddMinutes(5).ToOffset(TimeSpan.FromHours(-5)))));
    }

    [Fact]
    public void LinesThatArentEntries_AreSkipped_AndAnEntryComesBackExactlyAsTheLogHoldsIt()
    {
        // The log escapes the emoji, which the answer keeps.
        var entry = Line(1, "an entry 👍", comp: "web.library", op: "UpdateLibraryPanel");
        WriteFile(
            LogPath,
            "[2026-11-29 10:00:00.000] [server] [info] A v0.15.0 line",
            entry,
            "not JSON {",
            "[1, 2]",
            "{\"msg\":\"no time\"}",
            "",
            // Entries a stopped server cut off, part way and before the line break, which the next start's entry runs into.
            Line(2, "cut off")[..40] + Line(3, "the next start"),
            Line(4, "cut off before its line break") + Line(5, "the next start"));

        var page = Read();

        Assert.Equal(entry, Assert.Single(page.Entries));
        Assert.Null(page.Older);
    }

    [Fact]
    public void ManyEntries_ComeBackExactlyOnce_NewestFirst_AcrossTheReadersChunks()
    {
        var lines = Enumerable.Range(0, 3000)
            .Select(index => Line(index, $"Entry {index} {(index % 3 == 0 ? "café, ünïcödé, 日本語, 👍 " : "")}{new string('x', index % 97)}"))
            .ToList();
        WriteFile(LogPath, [.. lines]);
        Assert.True(new FileInfo(LogPath).Length > 4 * 64 * 1024);

        lines.Reverse();
        Assert.Equal(lines, AllPages(before => Read(before: before, limit: 7)));
        // A page of 500, and one that matches a third of them, each read across several of the reader's 64 KB chunks.
        Assert.Equal(lines, AllPages(before => Read(before: before, limit: 500)));
        Assert.Equal([.. lines.Where(line => line.Contains("日本語", StringComparison.Ordinal))], AllPages(before => Read(text: "日本語", before: before, limit: 500)));
    }

    [Fact]
    public void Pages_NeverRepeatOrSkipAnEntry_AcrossPagesAndArchives_AndTheSameAskGivesTheSamePage()
    {
        WriteFile(Archive(2), Line(0, "a0", ServerLogLevel.Warn), Line(1, "a1"), Line(2, "a2", ServerLogLevel.Warn));
        // The warnings' second page ends at this archive's end.
        WriteFile(Archive(1), Line(3, "b0", ServerLogLevel.Warn), Line(4, "b1", ServerLogLevel.Warn));
        WriteFile(LogPath, Line(5, "c0"), Line(6, "c1", ServerLogLevel.Warn), Line(7, "c2", ServerLogLevel.Warn));

        Assert.Equal(["c2", "c1", "b1", "b0", "a2", "a0"], AllPages(before => Read(lvl: ["warn"], before: before, limit: 2)).Select(MessageOf));
        Assert.Equal(["c2", "c1", "c0", "b1", "b0", "a2", "a1", "a0"], AllPages(before => Read(before: before, limit: 3)).Select(MessageOf));

        var first = Read(lvl: ["warn"], limit: 2);
        var second = Read(lvl: ["warn"], before: first.Older, limit: 2);
        Assert.Equal(first.Entries, Read(lvl: ["warn"], limit: 2).Entries);
        Assert.Equal(first.Older, Read(lvl: ["warn"], limit: 2).Older);
        Assert.Equal(second.Entries, Read(lvl: ["warn"], before: first.Older, limit: 2).Entries);
        Assert.Equal(second.Older, Read(lvl: ["warn"], before: first.Older, limit: 2).Older);
    }

    [Fact]
    public void APageAfterARotation_ContinuesWhereTheLastEnded_AndAPollFindsTheNewFile()
    {
        WriteNearlyFull(Line(1, "one"), Line(2, "two"), Line(3, "three"));
        var first = Read(limit: 2);

        _logs.Append(ServerLogLevel.Info, "newer");

        Assert.True(File.Exists(Archive(1)));
        var second = Read(before: first.Older, limit: 2);
        Assert.Equal(["one"], Messages(second));
        Assert.Null(second.Older);
        Assert.Equal(["newer"], Messages(Read(after: first.Newest)));
    }

    [Fact]
    public void AReadThatARotationInterrupts_LetsTheWriterRotate_AndReadsEachLineOnce()
    {
        WriteFile(Archive(1), Line(0, "in the archive"));
        WriteNearlyFull(Line(1, "first"), Line(2, "second"));
        var reader = new ServerLogReader(LogPath, new LogViewerQuery());
        using var lines = reader.Lines().GetEnumerator();
        Assert.True(lines.MoveNext());
        List<string?> read = [Message(lines.Current)];

        // Rotates last.log while it is open for reading.
        _logs.Append(ServerLogLevel.Info, "after the rotation");
        while (lines.MoveNext())
        {
            read.Add(Message(lines.Current));
        }

        Assert.Equal(["second", "first", "in the archive"], read.OfType<string>());
        Assert.True(File.Exists(Archive(2)));
        Assert.Equal(["after the rotation"], Messages(Read(after: reader.Newest?.ToString())));
    }

    [Fact]
    public void AFullPage_ReadsOnlyAFewChunksOfALargeLog()
    {
        WriteAfterFiller(20 * 1024 * 1024, Line(1, "one"), Line(2, "two"), Line(3, "three"));
        // Reading an archive would fail.
        Directory.CreateDirectory(Archive(1));
        var reader = new ServerLogReader(LogPath, new LogViewerQuery { Limit = 2 });

        var page = reader.ReadPage();

        Assert.Equal(["three", "two"], Messages(page));
        Assert.NotNull(page.Older);
        // Its file's id, where its last line ends, and one of the reader's 64 KB chunks.
        Assert.InRange(reader.BytesRead, 1, 2 * 64 * 1024);
    }

    [Fact]
    public void ALivePoll_ReadsOnlyWhatWasWrittenAfterItsPosition_EvenWhenNothingMatches()
    {
        WriteAfterFiller(20 * 1024 * 1024, Line(1, "newest before the poll"));
        Directory.CreateDirectory(Archive(1));
        LogPosition.TryParse(Read(limit: 1).Newest, out var position);
        _logs.Append(ServerLogLevel.Info, "new one");
        _logs.Append(ServerLogLevel.Warn, "new two");
        var reader = new ServerLogReader(LogPath, new LogViewerQuery { Text = "matches nothing", After = position, Limit = 200 });

        var poll = reader.ReadPage();

        Assert.Empty(poll.Entries);
        Assert.Null(poll.Older);
        // Its file's id, where its last line ends, and the two new lines.
        Assert.InRange(reader.BytesRead, 1, 8 * 1024);
    }

    [Fact]
    public void Newest_IsGivenEvenWhenNothingMatches_AndAPollGetsOnlyTheMatchingEntriesWrittenSince()
    {
        WriteFile(LogPath, Line(1, "an old error", ServerLogLevel.Error));
        var page = Read(lvl: ["error"], from: Start.AddHours(1));
        Assert.Empty(page.Entries);
        Assert.NotNull(page.Newest);

        _logs.Append(ServerLogLevel.Error, "a new error");
        _logs.Append(ServerLogLevel.Info, "a new info");
        var poll = Read(lvl: ["error"], after: page.Newest);

        Assert.Equal(["a new error"], Messages(poll));
        Assert.Null(poll.Older);
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(poll), "LogViewerResponse");
        Assert.Empty(Read(lvl: ["error"], after: poll.Newest).Entries);

        _logs.Append(ServerLogLevel.Error, "one");
        _logs.Append(ServerLogLevel.Error, "two");
        _logs.Append(ServerLogLevel.Error, "three");
        var many = Read(lvl: ["error"], after: poll.Newest, limit: 2);
        Assert.Equal(["three", "two"], Messages(many));
        Assert.NotNull(many.Older);
    }

    [Fact]
    public void ALineStillBeingWritten_WaitsForTheNextPoll()
    {
        var partial = Line(2, "being written");
        File.WriteAllText(LogPath, Line(1, "written") + "\n" + partial[..20]);

        var page = Read();
        Assert.Equal(["written"], Messages(page));

        File.AppendAllText(LogPath, partial[20..] + "\n");
        Assert.Equal(["being written"], Messages(Read(after: page.Newest)));
    }

    [Theory]
    [InlineData("before", "not a position")]
    [InlineData("after", "2.0123456789abcdef.0")]
    public void APositionThisServerDoesntGive_IsRefused(string key, string position)
    {
        var result = key == "before"
            ? ServerHostComposition.GetLogViewer(null, null, null, null, null, null, position, null, null, _logs)
            : ServerHostComposition.GetLogViewer(null, null, null, null, null, null, null, position, null, _logs);

        Assert.Equal(StatusCodes.Status400BadRequest, Assert.IsAssignableFrom<IStatusCodeHttpResult>(result).StatusCode);
    }

    [Fact]
    public async Task TheRoute_BindsEachKey_AndAnswersWithItsEntriesAndPositions()
    {
        // Each entry but the two kept is left out by one filter alone.
        WriteFile(
            LogPath,
            Line(1, "kept too early", ServerLogLevel.Warn, ServerLogCategory.Job, ServerLogOrigin.Webui, "Refresh"),
            Line(2, "kept", ServerLogLevel.Warn, ServerLogCategory.Job, ServerLogOrigin.Webui, "Refresh"),
            Line(3, "also kept", ServerLogLevel.Error, ServerLogCategory.Access, ServerLogOrigin.Webui, "refresh"),
            Line(4, "unrelated", ServerLogLevel.Warn, ServerLogCategory.Job, ServerLogOrigin.Webui, "Refresh"),
            Line(5, "kept by another component", ServerLogLevel.Warn, ServerLogCategory.Job, ServerLogOrigin.Webui, "Other"),
            Line(6, "kept by the server", ServerLogLevel.Warn, ServerLogCategory.Job, ServerLogOrigin.Server, "Refresh"),
            Line(7, "kept in another category", ServerLogLevel.Warn, ServerLogCategory.General, ServerLogOrigin.Webui, "Refresh"),
            Line(8, "kept at another level", ServerLogLevel.Info, ServerLogCategory.Job, ServerLogOrigin.Webui, "Refresh"));
        KeyValuePair<string, string?>[] filters =
        [
            new("lvl", "warn"),
            new("lvl", "error"),
            new("cat", "job"),
            new("cat", "access"),
            new("svc", "webui"),
            new("comp", "refresh"),
            new("text", "kept"),
            new("from", Start.AddMinutes(2).ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", CultureInfo.InvariantCulture))
        ];

        using var first = await Ask([.. filters, new("limit", "1")]);
        using var second = await Ask([.. filters, new("limit", "2"), new("before", first.RootElement.GetProperty("older").GetString())]);
        using var poll = await Ask([.. filters, new("after", first.RootElement.GetProperty("newest").GetString())]);

        Assert.Equal(["also kept"], Messages(first.RootElement));
        Assert.Equal(["kept"], Messages(second.RootElement));
        Assert.Equal(JsonValueKind.Null, second.RootElement.GetProperty("older").ValueKind);
        Assert.Equal([], Messages(poll.RootElement));
    }

    /// <summary>The route's answer to a request with this query, through the same binding <c>MapGet</c> gives it.</summary>
    private async Task<JsonDocument> Ask(KeyValuePair<string, string?>[] query)
    {
        var services = new ServiceCollection().AddLogging().AddSingleton(_logs).BuildServiceProvider();
        // MapGet binds a GET's arrays from the query rather than a body, which the options say here as it does.
        var handler = RequestDelegateFactory.Create(
            ServerHostComposition.GetLogViewer,
            new RequestDelegateFactoryOptions { ServiceProvider = services, DisableInferBodyFromParameters = true });
        var context = new DefaultHttpContext { RequestServices = services };
        context.Request.Method = HttpMethods.Get;
        context.Request.QueryString = QueryString.Create(query);
        context.Response.Body = new MemoryStream();

        await handler.RequestDelegate(context);

        Assert.Equal(StatusCodes.Status200OK, context.Response.StatusCode);
        context.Response.Body.Position = 0;
        return await JsonDocument.ParseAsync(context.Response.Body);
    }

    private static List<string> Messages(JsonElement answer) =>
        [.. answer.GetProperty("entries").EnumerateArray().Select(entry => MessageOf(entry.GetString()!))];

    private LogViewerResponse Read(
        string[]? lvl = null,
        string[]? cat = null,
        string[]? svc = null,
        string? comp = null,
        string? text = null,
        DateTimeOffset? from = null,
        string? before = null,
        string? after = null,
        int? limit = null)
    {
        var result = ServerHostComposition.GetLogViewer(lvl, cat, svc, comp, text, from, before, after, limit, _logs);
        return Assert.IsType<Ok<LogViewerResponse>>(result).Value!;
    }

    /// <summary>The entries of every page, each asked for with the previous page's cursor, until one has none.</summary>
    private static List<string> AllPages(Func<string?, LogViewerResponse> ask)
    {
        List<string> entries = [];
        string? before = null;
        do
        {
            var page = ask(before);
            entries.AddRange(page.Entries);
            before = page.Older;
        }
        while (before is not null);

        return entries;
    }

    private static List<string> Messages(LogViewerResponse page) => [.. page.Entries.Select(MessageOf)];

    private static string MessageOf(string line) => JsonDocument.Parse(line).RootElement.GetProperty("msg").GetString()!;

    /// <summary>The line's message, or null for a line that isn't an entry.</summary>
    private static string? Message(LogLine line)
    {
        try
        {
            return JsonDocument.Parse(line.Bytes).RootElement.TryGetProperty("msg", out var message) ? message.GetString() : null;
        }
        catch (JsonException)
        {
            return null;
        }
    }

    private string Archive(int number) => ServerLogService.ArchivePath(LogPath, number);

    /// <summary>An entry's line as the writer writes it, <paramref name="minute"/> minutes after <see cref="Start"/>.</summary>
    private static string Line(
        int minute,
        string message,
        ServerLogLevel lvl = ServerLogLevel.Info,
        ServerLogCategory cat = ServerLogCategory.General,
        ServerLogOrigin svc = ServerLogOrigin.Server,
        string comp = "server",
        string op = "Log")
    {
        var at = Start.AddMinutes(minute);
        var entry = new ServerLogEntry
        {
            Ts = at.UtcDateTime.ToString("O", CultureInfo.InvariantCulture),
            Lvl = lvl,
            Cat = cat,
            Svc = svc,
            Comp = comp,
            Op = op,
            Msg = message,
            IngestReqId = Guid.CreateVersion7(at).ToString("N")
        };
        return JsonSerializer.Serialize(entry, ServerLogService.EntryJson);
    }

    private static void WriteFile(string path, params string[] lines)
    {
        File.WriteAllText(path, string.Concat(lines.Select(line => line + "\n")));
    }

    /// <summary>Writes the lines into <c>last.log</c> after lines that aren't entries, so the writer's next entry rotates it.</summary>
    private void WriteNearlyFull(params string[] lines)
    {
        WriteAfterFiller(ServerLogService.MaxFileBytes - 10 - lines.Sum(line => Encoding.UTF8.GetByteCount(line) + 1), lines);
    }

    /// <summary>
    /// Writes <c>last.log</c> as <paramref name="fillerBytes"/> of lines that aren't entries, about 4 KB each, as a large log's
    /// older part, then the lines given.
    /// </summary>
    private void WriteAfterFiller(long fillerBytes, params string[] lines)
    {
        // A line of `length` bytes, its line break included.
        static byte[] Filler(long length) => Encoding.UTF8.GetBytes("{\"filler\":\"" + new string('x', (int)length - 14) + "\"}\n");

        using var file = File.Create(LogPath);
        var left = fillerBytes;
        for (var line = Filler(4096); left >= 2 * 4096; left -= line.Length)
        {
            file.Write(line);
        }

        file.Write(Filler(left));
        file.Write(Encoding.UTF8.GetBytes(string.Concat(lines.Select(line => line + "\n"))));
    }
}
