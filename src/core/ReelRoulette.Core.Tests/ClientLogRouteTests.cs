using System.Diagnostics;
using System.Net;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using ReelRoulette.Server.Contracts;
using ReelRoulette.Server.Hosting;
using ReelRoulette.Server.Services;
using Xunit;

namespace ReelRoulette.Core.Tests;

/// <summary><c>POST /api/logs/client</c>: what it writes to <c>last.log</c>, and what it refuses.</summary>
public sealed class ClientLogRouteTests : IDisposable
{
    private const string Valid = """{"lvl":"info","svc":"webui","comp":"web.library","op":"UpdateLibraryPanel","msg":"Library panel updated."}""";

    private readonly string _directory = Path.Combine(TestIsolation.RootDirectory, "client-log-tests", Guid.NewGuid().ToString("N"));
    private readonly ServerLogService _log;

    public ClientLogRouteTests()
    {
        _log = new ServerLogService(_directory);
    }

    public void Dispose()
    {
        Directory.Delete(_directory, recursive: true);
    }

    // Sent through the request's binding, as the route does, with the trace of the request that carries it active.
    [Fact]
    public async Task AValidEntry_IsWrittenAsSent_WithWhatTheServerAdds()
    {
        const string sent = """
            {"clientTs":"2026-12-01T10:00:00.000-05:00","build":"abc123","ver":"0.15.1","sessionId":"s1","clientId":"c1",
             "spanId":"00f067aa0ba902b7","traceId":"4bf92f3577b34da6a3ce929d0e0e4736","clientOpId":"op-7",
             "data":{"totalCount":38833,"ok":true,"none":null,"panel":{"width":1.5,"name":"library"}},
             "msg":"Library panel updated.","evt":"web.library.panel.updated","op":"UpdateLibraryPanel","comp":"web.library",
             "svc":"webui","cat":"action","lvl":"warn"}
            """;
        var services = new ServiceCollection().AddLogging().AddSingleton(_log).BuildServiceProvider();
        var handler = RequestDelegateFactory.Create(ServerHostComposition.WriteClientLog, new RequestDelegateFactoryOptions { ServiceProvider = services });
        var context = Request();
        context.RequestServices = services;
        context.Request.Method = HttpMethods.Post;
        context.Request.ContentType = "application/json";
        context.Request.Body = new MemoryStream(Encoding.UTF8.GetBytes(sent));
        context.Request.ContentLength = context.Request.Body.Length;
        context.Features.Set<IHttpRequestBodyDetectionFeature>(new HasBody());
        context.Response.Body = new MemoryStream();

        using (new Activity("request").SetIdFormat(ActivityIdFormat.W3C).Start())
        {
            await handler.RequestDelegate(context);
        }

        Assert.Equal(StatusCodes.Status200OK, context.Response.StatusCode);
        var written = JsonNode.Parse(Assert.Single(Lines()))!.AsObject();
        Assert.Matches("^[0-9a-f]{32}$", (string?)written["ingestReqId"]);
        Assert.EndsWith("Z", (string?)written["ts"], StringComparison.Ordinal);
        written.Remove("ts");
        written.Remove("ingestReqId");
        var expected = JsonNode.Parse(sent)!.AsObject();
        expected["srcIp"] = "192.168.1.20";
        expected["userAgent"] = "Firefox";
        Assert.True(JsonNode.DeepEquals(expected, written), written.ToJsonString());
    }

    [Fact]
    public void Ex_BecomesDataError_BesideTheOtherData()
    {
        const string error = """{"type":"TypeError","code":"20"}""";

        AssertAccepted(Send(Valid, ("ex", error)));
        AssertAccepted(Send(Valid, ("ex", error), ("data", """{"count":2}""")));

        var written = Lines().Select(line => JsonNode.Parse(line)!.AsObject()).ToList();
        Assert.All(written, entry => Assert.False(entry.ContainsKey("ex")));
        Assert.Equal(
            [$$"""{"error":{{error}}}""", $$"""{"count":2,"error":{{error}}}"""],
            written.Select(entry => entry["data"]!.ToJsonString()));
    }

    [Fact]
    public void ClientAndServerEntries_GoToOneLog_InTheOrderTheyCame()
    {
        using var loggers = LoggerFactory.Create(logging => logging.AddServerLog(_log));
        var server = loggers.CreateLogger<ClientLogRouteTests>();

        server.LogInformation("Before.");
        AssertAccepted(Send(Valid));
        server.LogInformation("After.");

        var entries = Lines().Select(line => JsonNode.Parse(line)!).ToList();
        Assert.Equal(
            [("server", "Before."), ("webui", "Library panel updated."), ("server", "After.")],
            entries.Select(entry => ((string?)entry["svc"], (string?)entry["msg"])));
        Assert.Equal(entries.Select(entry => (string?)entry["ts"]).Order(StringComparer.Ordinal), entries.Select(entry => (string?)entry["ts"]));
    }

    // ex is the one way a client sends an error.
    [Fact]
    public void AnErrorInData_IsRefused_AsOneToSendAsEx()
    {
        var error = Assert.Single(Refused(Send(Valid, ("data", """{"count":2,"error":{"type":"TypeError"}}"""))));

        Assert.Equal((ClientLogEntryReader.UnknownField, "data.error", "Send an error as ex."), (error.Code, error.Field, error.Reason));
        Assert.Empty(Lines());
    }

    [Fact]
    public void AnEntryWithoutACategory_IsWrittenAsGeneral()
    {
        AssertAccepted(Send(Valid));
        AssertAccepted(Send(Valid, ("cat", "\"job\"")));

        Assert.Equal(["general", "job"], Lines().Select(line => (string?)JsonNode.Parse(line)!["cat"]));
    }

    public static TheoryData<string, string, string, string> InvalidFields()
    {
        var cases = new TheoryData<string, string, string, string>
        {
            { "lvl", "\"warning\"", ClientLogEntryReader.InvalidValue, "lvl" },
            { "lvl", "\"Info\"", ClientLogEntryReader.InvalidValue, "lvl" },
            { "lvl", "2", ClientLogEntryReader.InvalidValue, "lvl" },
            { "cat", "\"playback\"", ClientLogEntryReader.InvalidValue, "cat" },
            { "svc", "\"desktop\"", ClientLogEntryReader.InvalidValue, "svc" },
            // Only the server writes server entries.
            { "svc", "\"server\"", ClientLogEntryReader.InvalidValue, "svc" },
            { "comp", "\" \"", ClientLogEntryReader.Required, "comp" },
            { "op", "\"\"", ClientLogEntryReader.Required, "op" },
            { "msg", "\"\"", ClientLogEntryReader.Required, "msg" },
            { "msg", "5", ClientLogEntryReader.InvalidType, "msg" },
            { "clientOpId", "null", ClientLogEntryReader.InvalidType, "clientOpId" },
            // What only the server writes, and ex's own field names, aren't taken from a client.
            { "ts", "\"2026-12-01T10:00:00Z\"", ClientLogEntryReader.UnknownField, "ts" },
            { "ingestReqId", "\"1\"", ClientLogEntryReader.UnknownField, "ingestReqId" },
            { "srcIp", "\"10.0.0.1\"", ClientLogEntryReader.UnknownField, "srcIp" },
            { "userAgent", "\"curl\"", ClientLogEntryReader.UnknownField, "userAgent" },
            { "data", "[1]", ClientLogEntryReader.InvalidType, "data" },
            { "data", """{"list":[1]}""", ClientLogEntryReader.InvalidType, "data.list" },
            { "data", """{"a":{"b":{"c":1}}}""", ClientLogEntryReader.InvalidType, "data.a.b" },
            { "data", $$$"""{"a":{"b":"{{{new string('x', ClientLogEntryReader.MaxDataTextLength + 1)}}}"}}""", ClientLogEntryReader.TooLarge, "data.a.b" },
            { "data", TooMuchData(), ClientLogEntryReader.TooLarge, "data" },
            { "ex", "\"TypeError\"", ClientLogEntryReader.InvalidType, "ex" },
            { "ex", """{"code":"E1"}""", ClientLogEntryReader.Required, "ex.type" },
            { "ex", """{"type":"E","message":"/home/user/clip.mp4"}""", ClientLogEntryReader.UnknownField, "ex.message" },
            { "ex", """{"type":"E","stack":"at play (player.ts:12)"}""", ClientLogEntryReader.UnknownField, "ex.stack" },
            { "ex", """{"type":"E","messageSafe":"Not a function."}""", ClientLogEntryReader.UnknownField, "ex.messageSafe" },
            { "ex", """{"type":"E","fingerprint":"play"}""", ClientLogEntryReader.UnknownField, "ex.fingerprint" },
            { "ex", """{"type":"E","code":5}""", ClientLogEntryReader.InvalidType, "ex.code" },
            { "ex", $$"""{"type":"{{new string('x', ClientLogEntryReader.MaxDataTextLength + 1)}}"}""", ClientLogEntryReader.TooLarge, "ex.type" },
        };
        return cases;
    }

    [Theory]
    [MemberData(nameof(InvalidFields))]
    public void AnInvalidField_IsRefused_AndNothingIsWritten(string field, string value, string code, string errorField)
    {
        var error = Assert.Single(Refused(Send(Valid, (field, value))));

        Assert.Equal((code, errorField), (error.Code, error.Field));
        Assert.NotEmpty(error.Reason);
        Assert.Empty(Lines());
    }

    [Fact]
    public void AMissingRequiredField_IsRefused()
    {
        Assert.All(ClientLogEntryReader.RequiredFields, field =>
        {
            var entry = JsonNode.Parse(Valid)!.AsObject();
            entry.Remove(field);

            var error = Assert.Single(Refused(Send(entry.ToJsonString())));

            Assert.Equal((ClientLogEntryReader.Required, field), (error.Code, error.Field));
        });
        Assert.Empty(Lines());
    }

    [Fact]
    public void EveryErrorIsListed()
    {
        var errors = Refused(Send("""{"lvl":"loud","svc":"webui","op":"Play","msg":"","extra":1,"data":{"error":{"type":"E"},"list":[]},"ex":{"stack":"s"}}"""));

        Assert.Equal(
            [
                (ClientLogEntryReader.InvalidType, "data.list"),
                (ClientLogEntryReader.InvalidValue, "lvl"),
                (ClientLogEntryReader.Required, "comp"),
                (ClientLogEntryReader.Required, "ex.type"),
                (ClientLogEntryReader.Required, "msg"),
                (ClientLogEntryReader.UnknownField, "data.error"),
                (ClientLogEntryReader.UnknownField, "ex.stack"),
                (ClientLogEntryReader.UnknownField, "extra")
            ],
            errors.Select(error => (error.Code, error.Field)).OrderBy(error => error.Code, StringComparer.Ordinal).ThenBy(error => error.Field, StringComparer.Ordinal));
        Assert.Empty(Lines());
    }

    [Theory]
    [InlineData("[]")]
    [InlineData("null")]
    [InlineData("\"text\"")]
    public void ABodyThatIsntAnObject_IsRefused(string body)
    {
        var error = Assert.Single(Refused(Send(body)));

        Assert.Equal((ClientLogEntryReader.InvalidType, ""), (error.Code, error.Field));
    }

    // ex goes into data, so the two share data's limit.
    [Fact]
    public void ExCountsTowardTheDataLimit()
    {
        const string error = """{"type":"E"}""";
        var justFits = DataOf(ClientLogEntryReader.MaxDataBytes - error.Length);

        AssertAccepted(Send(Valid, ("data", justFits), ("ex", error)));
        var tooLarge = Assert.Single(Refused(Send(Valid, ("data", justFits), ("ex", """{"type":"EE"}"""))));

        Assert.Equal((ClientLogEntryReader.TooLarge, "data"), (tooLarge.Code, tooLarge.Field));
    }

    [Fact]
    public void AnEntryTooLongForOneLine_IsRefused_AndOneThatJustFitsIsWrittenWhole()
    {
        AssertAccepted(Send(Valid, ("msg", "\"\\u0001\"")));
        var room = ServerLogService.MaxEntryBytes - (Encoding.UTF8.GetByteCount(Lines()[0]) + 1) + 6;

        AssertAccepted(Send(Valid, ("msg", $"\"{new string('x', room)}\"")));
        var error = Assert.Single(Refused(Send(Valid, ("msg", $"\"{new string('x', room + 1)}\""))));

        Assert.Equal((ClientLogEntryReader.TooLarge, ""), (error.Code, error.Field));
        Assert.Equal([1, room], TestLog.Entries(_directory).Select(entry => entry.Msg.Length));
    }

    [Fact]
    public void ALongUserAgent_IsCut()
    {
        AssertAccepted(Send(Valid, Request(userAgent: new string('x', 5000))));
        AssertAccepted(Send(Valid, Request(userAgent: "")));

        Assert.Equal([new string('x', 256), null], TestLog.Entries(_directory).Select(entry => entry.UserAgent));
    }

    [Fact]
    public void AnEntryBelowTheMinimumLevel_IsAccepted_AndNotWritten()
    {
        AssertAccepted(Send(Valid, ("lvl", "\"debug\"")));
        Assert.Empty(Lines());

        _log.MinimumLevel = ServerLogLevel.Debug;
        AssertAccepted(Send(Valid, ("lvl", "\"debug\"")));
        AssertAccepted(Send(Valid, ("lvl", "\"trace\"")));
        Assert.Equal(ServerLogLevel.Debug, Assert.Single(TestLog.Entries(_directory)).Lvl);
    }

    [Fact]
    public void TextThatCouldEndALine_StaysInsideItsEntry()
    {
        var message = $"first\n{Valid}\r\n{Valid}\u2028\u0085\u0000 end";

        AssertAccepted(Send(Valid, ("msg", JsonSerializer.Serialize(message)), ("comp", JsonSerializer.Serialize("a\nb"))));

        Assert.Single(Lines());
        var entry = Assert.Single(TestLog.Entries(_directory));
        Assert.Equal((message, "a\nb"), (entry.Msg, entry.Comp));
    }

    private IResult Send(string json, params (string Field, string Json)[] fields)
    {
        if (fields.Length > 0)
        {
            var entry = JsonNode.Parse(json)!.AsObject();
            foreach (var (field, value) in fields)
            {
                entry[field] = JsonNode.Parse(value);
            }

            json = entry.ToJsonString();
        }

        return Send(json, Request());
    }

    private IResult Send(string json, HttpContext context) =>
        ServerHostComposition.WriteClientLog(context, JsonDocument.Parse(json).RootElement, _log);

    private string[] Lines()
    {
        var path = Path.Combine(_directory, "last.log");
        return File.Exists(path) ? File.ReadAllLines(path) : [];
    }

    private static DefaultHttpContext Request(string userAgent = "Firefox")
    {
        var context = new DefaultHttpContext();
        context.Connection.RemoteIpAddress = IPAddress.Parse("192.168.1.20");
        context.Request.Headers.UserAgent = userAgent;
        return context;
    }

    private static void AssertAccepted(IResult result) =>
        Assert.Equal(StatusCodes.Status200OK, Assert.IsAssignableFrom<IStatusCodeHttpResult>(result).StatusCode);

    private static List<ClientLogError> Refused(IResult result) =>
        Assert.IsType<BadRequest<ClientLogRejection>>(result).Value!.Errors;

    private sealed class HasBody : IHttpRequestBodyDetectionFeature
    {
        public bool CanHaveBody => true;
    }

    private static string TooMuchData() => DataOf(ClientLogEntryReader.MaxDataBytes + 1);

    /// <summary>A valid <c>data</c> object that takes <paramref name="bytes"/> bytes of JSON.</summary>
    private static string DataOf(int bytes)
    {
        var data = new StringBuilder("{");
        for (var key = 100; data.Length + 220 < bytes; key++)
        {
            data.Append($"\"{key}\":\"{new string('x', 200)}\",");
        }

        data.Append("\"last\":\"");
        data.Append('x', bytes - data.Length - 2);
        return data.Append("\"}").ToString();
    }
}
