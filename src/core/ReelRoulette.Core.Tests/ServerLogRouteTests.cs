using System.Globalization;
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
/// <c>GET /control/logs/server</c>'s filters: several levels, several sources, a time window, and text in the message,
/// all applied before the route takes the last lines.
/// </summary>
public sealed class ServerLogRouteTests : IDisposable
{
    private readonly string _dataDir = Path.Combine(Path.GetTempPath(), "rr-log-route-" + Guid.NewGuid().ToString("N"));
    private readonly ServerLogService _logs;

    public ServerLogRouteTests()
    {
        Directory.CreateDirectory(_dataDir);
        _logs = new ServerLogService(_dataDir);
    }

    public void Dispose()
    {
        if (Directory.Exists(_dataDir))
        {
            Directory.Delete(_dataDir, recursive: true);
        }
    }

    [Fact]
    public void SeveralLevels_KeepExactlyThoseLevels()
    {
        WriteLog(
            Line(9, "server", "info", "started"),
            Line(10, "server", "warn", "slow"),
            Line(11, "webui", "error", "failed"),
            Line(12, "webui", "info", "message mentions [warn] and [error]"));

        var lines = Read(level: ["warn", "ERROR"]);

        Assert.Equal([Line(10, "server", "warn", "slow"), Line(11, "webui", "error", "failed")], lines);
    }

    [Fact]
    public void OneLevel_StillFilters_AsBefore()
    {
        WriteLog(Line(9, "server", "info", "started"), Line(10, "server", "warn", "slow"));

        Assert.Equal([Line(10, "server", "warn", "slow")], Read(level: ["warn"]));
    }

    [Fact]
    public void SeveralSources_KeepExactlyThoseSources()
    {
        WriteLog(
            Line(9, "server", "info", "started"),
            Line(10, "webui", "info", "status=Ready"),
            Line(11, "tray", "info", "clicked"));

        Assert.Equal([Line(9, "server", "info", "started"), Line(10, "webui", "info", "status=Ready")], Read(source: ["server", "webui"]));
        Assert.Equal([Line(11, "tray", "info", "clicked")], Read(source: ["Tray"]));
    }

    [Fact]
    public void From_KeepsLinesAtOrAfterTheInstant_ReadingEachLineInTheServersLocalTime()
    {
        WriteLog(
            Line(9, "server", "info", "nine"),
            Line(10, "server", "info", "ten"),
            Line(11, "server", "info", "eleven"));
        var ten = new DateTimeOffset(Local(10));

        Assert.Equal([Line(10, "server", "info", "ten"), Line(11, "server", "info", "eleven")], Read(from: ten));
        // The same instant written in UTC keeps the same lines.
        Assert.Equal([Line(10, "server", "info", "ten"), Line(11, "server", "info", "eleven")], Read(from: ten.ToUniversalTime()));
        Assert.Equal([Line(11, "server", "info", "eleven")], Read(from: ten.AddMilliseconds(1)));
    }

    [Fact]
    public void TheAnswer_GivesTheWindowsStart_AsTheLinesWriteTheirTime()
    {
        WriteLog(Line(9, "server", "info", "nine"));
        var ten = new DateTimeOffset(Local(10, 30));

        Assert.Equal("2026-11-29 10:30:00.000", Answer(from: ten).FromTimestamp);
        Assert.Equal("2026-11-29 10:30:00.000", Answer(from: ten.ToUniversalTime()).FromTimestamp);
        Assert.Null(Answer().FromTimestamp);
    }

    [Fact]
    public void Filters_ApplyBeforeTheLastLinesAreTaken()
    {
        var lines = Enumerable.Range(0, 60)
            .Select(minute => Line(10, minute % 3 == 0 ? "webui" : "server", minute % 2 == 0 ? "warn" : "info", $"line {minute}", minute))
            .ToArray();
        WriteLog(lines);

        var kept = Read(tail: 3, level: ["warn"], source: ["webui"], from: new DateTimeOffset(Local(10, 6)));

        // Warn webui lines are every sixth minute; the last three of those from 10:06 on.
        Assert.Equal([Line(10, "webui", "warn", "line 42", 42), Line(10, "webui", "warn", "line 48", 48), Line(10, "webui", "warn", "line 54", 54)], kept);
    }

    [Fact]
    public void Contains_SearchesTheMessage_NotTheTimeSourceOrLevel()
    {
        WriteLog(
            Line(9, "webui", "warn", "playback=failed reason=format"),
            Line(10, "server", "info", "Webui client connected"));

        Assert.Equal([Line(10, "server", "info", "Webui client connected")], Read(contains: "WEBUI"));
        Assert.Equal([Line(9, "webui", "warn", "playback=failed reason=format")], Read(contains: "failed"));
        Assert.Empty(Read(contains: "warn"));
    }

    [Fact]
    public void ALineNotInTodaysFormat_IsKeptOnlyWithoutLevelSourceOrTimeFilters()
    {
        const string loose = "Unformatted line from a crash";
        WriteLog(Line(9, "server", "info", "started"), loose);

        Assert.Equal([Line(9, "server", "info", "started"), loose], Read());
        Assert.Equal([loose], Read(contains: "crash"));
        Assert.Equal([Line(9, "server", "info", "started")], Read(level: ["info"]));
        Assert.Equal([Line(9, "server", "info", "started")], Read(source: ["server"]));
        Assert.Equal([Line(9, "server", "info", "started")], Read(from: new DateTimeOffset(Local(8))));
    }

    [Fact]
    public void ParseLine_MatchesTheSharedFixture()
    {
        var path = OpenApiSpec.RepoPath("shared", "fixtures", "log-lines.json");
        var cases = JsonSerializer.Deserialize<List<FixtureCase>>(File.ReadAllText(path), new JsonSerializerOptions(JsonSerializerDefaults.Web))!;
        Assert.NotEmpty(cases);
        foreach (var fixture in cases)
        {
            var parts = ServerLogService.ParseLine(fixture.Line);
            if (fixture.Parts is null)
            {
                Assert.Null(parts);
                continue;
            }

            Assert.NotNull(parts);
            Assert.Equal(fixture.Parts.Timestamp, parts.Timestamp.ToString("yyyy-MM-dd HH:mm:ss.fff", CultureInfo.InvariantCulture));
            Assert.Equal(fixture.Parts.Source, parts.Source);
            Assert.Equal(fixture.Parts.Level, parts.Level);
            Assert.Equal(fixture.Parts.Message, parts.Message);
        }
    }

    [Fact]
    public void Append_WritesALineInTodaysFormat()
    {
        _logs.Append("webui", "warn", "playback=failed");

        var parts = ServerLogService.ParseLine(File.ReadAllLines(Path.Combine(_dataDir, "last.log")).Single());

        Assert.NotNull(parts);
        Assert.Equal(("webui", "warn", "playback=failed"), (parts.Source, parts.Level, parts.Message));
        Assert.InRange(DateTime.Now - parts.Timestamp, TimeSpan.Zero, TimeSpan.FromMinutes(1));
    }

    [Fact]
    public async Task TheRoute_BindsRepeatedLevelAndSourceKeys_AndAnInstantWithItsOffset()
    {
        WriteLog(
            Line(9, "webui", "warn", "too early"),
            Line(10, "server", "info", "an info line"),
            Line(11, "server", "warn", "kept"),
            Line(12, "webui", "error", "also kept"),
            Line(13, "tray", "error", "another source"));
        var services = new ServiceCollection().AddLogging().AddSingleton(_logs).BuildServiceProvider();
        // MapGet binds a GET's arrays from the query rather than a body, which the options say here as it does.
        var handler = RequestDelegateFactory.Create(
            ServerHostComposition.GetServerLogs,
            new RequestDelegateFactoryOptions { ServiceProvider = services, DisableInferBodyFromParameters = true });
        var context = new DefaultHttpContext { RequestServices = services };
        context.Request.Method = HttpMethods.Get;
        context.Request.QueryString = QueryString.Create(
        [
            new KeyValuePair<string, string?>("tail", "10"),
            new KeyValuePair<string, string?>("level", "warn"),
            new KeyValuePair<string, string?>("level", "error"),
            new KeyValuePair<string, string?>("source", "server"),
            new KeyValuePair<string, string?>("source", "webui"),
            new KeyValuePair<string, string?>("from", new DateTimeOffset(Local(10)).ToUniversalTime().ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", CultureInfo.InvariantCulture))
        ]);
        context.Response.Body = new MemoryStream();

        await handler.RequestDelegate(context);

        Assert.Equal(StatusCodes.Status200OK, context.Response.StatusCode);
        context.Response.Body.Position = 0;
        var response = await JsonSerializer.DeserializeAsync<ServerLogResponse>(context.Response.Body, new JsonSerializerOptions(JsonSerializerDefaults.Web));
        Assert.Equal([Line(11, "server", "warn", "kept"), Line(12, "webui", "error", "also kept")], response!.Lines);
    }

    private List<string> Read(int? tail = null, string? contains = null, string[]? level = null, string[]? source = null, DateTimeOffset? from = null)
    {
        return Answer(tail, contains, level, source, from).Lines;
    }

    private ServerLogResponse Answer(int? tail = null, string? contains = null, string[]? level = null, string[]? source = null, DateTimeOffset? from = null)
    {
        var result = ServerHostComposition.GetServerLogs(tail, contains, level, source, from, _logs);
        return Assert.IsType<Ok<ServerLogResponse>>(result).Value!;
    }

    private void WriteLog(params string[] lines)
    {
        File.WriteAllLines(Path.Combine(_dataDir, "last.log"), lines);
    }

    private static DateTime Local(int hour, int minute = 0)
    {
        return new DateTime(2026, 11, 29, hour, minute, 0, DateTimeKind.Local);
    }

    private static string Line(int hour, string source, string level, string message, int minute = 0)
    {
        return $"[{Local(hour, minute).ToString("yyyy-MM-dd HH:mm:ss.fff", CultureInfo.InvariantCulture)}] [{source}] [{level}] {message}";
    }

    private sealed record FixtureCase(string Line, FixtureParts? Parts);

    private sealed record FixtureParts(string Timestamp, string Source, string Level, string Message);
}
