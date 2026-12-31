using System.Diagnostics;
using System.Net;
using System.Net.Sockets;
using System.Runtime.CompilerServices;
using System.Text.Json.Nodes;
using Microsoft.Data.Sqlite;
using Microsoft.Extensions.Logging;
using ReelRoulette.Server.Services;
using Xunit;

namespace ReelRoulette.Core.Tests;

/// <summary>What <c>last.log</c> gets from server code that logs through <see cref="ILogger"/>.</summary>
public sealed class ServerLogProviderTests : IDisposable
{
    private const string SecretMessage = "Could not read /home/user/Videos/private.mp4";
    private const string SecretPath = "/home/user/Videos/private.mp4";
    private const string SecretToken = "0123456789abcdef0123456789abcdef";
    private const string SecretUrl = $"http://192.168.1.20:51301/api/media/{SecretToken}?token=pairing-secret";
    private const string SendTemplate = "Could not send {PhysicalPath} for {Url}.";

    // As ASP.NET Core's own entries are defined.
    private static readonly Action<ILogger, string, string, Exception?> SendFailed =
        LoggerMessage.Define<string, string>(LogLevel.Warning, new EventId(3, "SendFailed"), SendTemplate);

    private readonly string _directory = Path.Combine(TestIsolation.RootDirectory, "server-log-provider-tests", Guid.NewGuid().ToString("N"));
    private readonly ServerLogService _log;
    private readonly ILoggerFactory _loggers;

    public ServerLogProviderTests()
    {
        _log = new ServerLogService(_directory);
        _loggers = LoggerFactory.Create(logging => logging.AddServerLog(_log));
    }

    public void Dispose()
    {
        _loggers.Dispose();
        Directory.Delete(_directory, recursive: true);
    }

    [Fact]
    public void AnEntry_GetsItsCompAndOp_FromItsLoggerAndEvent()
    {
        var own = _loggers.CreateLogger("ReelRoulette.Server.Services.RefreshPipelineService");
        own.LogInformation("no event");
        own.LogInformation(new EventId(7, "RefreshStarted"), "Started {Count} stages.", 3);
        own.LogInformation(new EventId(7), "an event without a name");
        _loggers.CreateLogger("ReelRoulette").LogInformation("no class");
        var outside = _loggers.CreateLogger("Microsoft.AspNetCore.Server.Kestrel");
        outside.LogWarning(new EventId(1, "SlowRequest"), "Slow.");
        outside.LogWarning("no event");

        Assert.Equal(
            [
                ("RefreshPipelineService", "Log", "no event"),
                ("RefreshPipelineService", "RefreshStarted", "Started 3 stages."),
                ("RefreshPipelineService", "Log", "an event without a name"),
                ("ReelRoulette", "Log", "no class"),
                ("framework", "SlowRequest", "Slow."),
                ("framework", "Log", "no event")
            ],
            TestLog.Entries(_directory).Select(entry => (entry.Comp, entry.Op, entry.Msg)));
        Assert.All(TestLog.Entries(_directory), entry =>
        {
            Assert.Equal((ServerLogOrigin.Server, ServerLogCategory.General), (entry.Svc, entry.Cat));
            Assert.Matches("^[0-9a-f]{32}$", entry.IngestReqId);
        });
    }

    [Fact]
    public void AnEntry_FromALoggerOutsideTheApp_IsWrittenAsItsTemplate_WithNoneOfItsValues()
    {
        var outside = _loggers.CreateLogger("Microsoft.AspNetCore.StaticFiles.StaticFileMiddleware");
        outside.LogWarning(SendTemplate, SecretPath, SecretUrl);
        SendFailed(outside, SecretPath, SecretUrl, new IOException(SecretMessage));
        // Outside the app by its logger, whatever component a scope gives it.
        using (outside.BeginScope(new ServerLogFields(Comp: "media")))
        {
            outside.LogWarning(SendTemplate, SecretPath, SecretUrl);
        }

        Assert.Equal(
            [
                ("framework", "Log", SendTemplate, null),
                ("framework", "SendFailed", SendTemplate, """{"error":{"type":"IOException","code":"0x80131620"}}"""),
                ("media", "Log", SendTemplate, null)
            ],
            TestLog.Entries(_directory).Select(entry => (entry.Comp, entry.Op, entry.Msg, entry.Data?.ToJsonString())));
        var line = File.ReadAllText(Path.Combine(_directory, "last.log"));
        Assert.DoesNotContain(SecretPath, line, StringComparison.Ordinal);
        Assert.DoesNotContain(SecretMessage, line, StringComparison.Ordinal);
        Assert.DoesNotContain("192.168", line, StringComparison.Ordinal);
        Assert.DoesNotContain(SecretToken, line, StringComparison.Ordinal);
        Assert.DoesNotContain("pairing-secret", line, StringComparison.Ordinal);
    }

    [Fact]
    public void AnEntry_FromALoggerOutsideTheApp_WithNoTemplate_IsWrittenWithAFixedMessage()
    {
        _loggers.CreateLogger("Microsoft.AspNetCore.Hosting.Diagnostics")
            .Log(LogLevel.Warning, new EventId(2, "Custom"), SecretMessage, null, (state, _) => state);

        var entry = Assert.Single(TestLog.Entries(_directory));
        Assert.Equal(("framework", "Custom", "No message template."), (entry.Comp, entry.Op, entry.Msg));
        Assert.DoesNotContain(SecretPath, File.ReadAllText(Path.Combine(_directory, "last.log")), StringComparison.Ordinal);
    }

    [Fact]
    public void AScope_GivesTheEntriesInItTheirFields_AndTheInnermostWins()
    {
        var logger = _loggers.CreateLogger<ServerLogProviderTests>();
        using (logger.BeginScope(new ServerLogFields(ServerLogCategory.Job, "refresh.pipeline", "RunRefresh", new JsonObject { ["run"] = 4 })))
        using (logger.BeginScope("a scope of another kind"))
        {
            logger.LogInformation(new EventId(1, "Ignored"), "outer");
            using (logger.BeginScope(new ServerLogFields(Op: "ScanSource")))
            {
                logger.LogInformation("inner");
                logger.LogError(new IOException(SecretMessage), "failed");
            }

            logger.LogInformation("outer again");
        }

        logger.LogInformation("outside");

        Assert.Equal(
            [
                (ServerLogCategory.Job, "refresh.pipeline", "RunRefresh", "outer", """{"run":4}"""),
                (ServerLogCategory.Job, "refresh.pipeline", "ScanSource", "inner", """{"run":4}"""),
                (ServerLogCategory.Job, "refresh.pipeline", "ScanSource", "failed", """{"run":4,"error":{"type":"IOException","code":"0x80131620"}}"""),
                (ServerLogCategory.Job, "refresh.pipeline", "RunRefresh", "outer again", """{"run":4}"""),
                (ServerLogCategory.General, "ServerLogProviderTests", "Log", "outside", null)
            ],
            TestLog.Entries(_directory).Select(entry => (entry.Cat, entry.Comp, entry.Op, entry.Msg, entry.Data?.ToJsonString())));
    }

    [Fact]
    public void EachLevel_IsWrittenAsItsOwn()
    {
        _log.MinimumLevel = ServerLogLevel.Trace;
        using var loggers = LoggerFactory.Create(logging => logging.SetMinimumLevel(LogLevel.Trace).AddServerLog(_log));
        var logger = loggers.CreateLogger("ReelRoulette.Test");
        foreach (var level in Enum.GetValues<LogLevel>())
        {
            logger.Log(level, "{Level}", level);
        }

        Assert.Equal(
            [
                (ServerLogLevel.Trace, "Trace"), (ServerLogLevel.Debug, "Debug"), (ServerLogLevel.Info, "Information"),
                (ServerLogLevel.Warn, "Warning"), (ServerLogLevel.Error, "Error"), (ServerLogLevel.Fatal, "Critical")
            ],
            TestLog.Entries(_directory).Select(entry => (entry.Lvl, entry.Msg)));
    }

    // ASP.NET Core tags a request's activity with its path, which can hold a token.
    [Fact]
    public void AnEntry_TakesOnlyTheTraceAndSpan_OfTheActivityItsLoggedIn()
    {
        using var activity = new Activity("request");
        activity.SetIdFormat(ActivityIdFormat.W3C);
        activity.SetTag("url.path", "/api/media/" + SecretToken);
        activity.SetTag("url.query", "token=pairing-secret");
        activity.AddBaggage("path", SecretPath);
        activity.Start();
        _loggers.CreateLogger("ReelRoulette.Test").LogInformation("inside");
        activity.Stop();
        _loggers.CreateLogger("ReelRoulette.Test").LogInformation("outside");

        var entries = TestLog.Entries(_directory);
        Assert.Equal(
            [(activity.TraceId.ToHexString(), activity.SpanId.ToHexString()), ((string?)null, (string?)null)],
            entries.Select(entry => (entry.TraceId, entry.SpanId)));
        Assert.All(entries, entry => Assert.Null(entry.Data));
        var log = File.ReadAllText(Path.Combine(_directory, "last.log"));
        Assert.DoesNotContain(SecretToken, log, StringComparison.Ordinal);
        Assert.DoesNotContain("pairing-secret", log, StringComparison.Ordinal);
        Assert.DoesNotContain("private", log, StringComparison.Ordinal);
    }

    private enum Outcome
    {
        TimedOut
    }

    [Fact]
    public void AnEntrysData_IsWhatItsMessageNames_UnlessItsFieldsGiveSome_AndNeverForALoggerOutsideTheApp()
    {
        var fields = new ServerLogFields(ServerLogCategory.Action, "api", "Test");
        var own = _loggers.CreateLogger("ReelRoulette.Test");
        own.LogEntry(LogLevel.Information, fields, "Read {ItemCount} of {Source} in {ElapsedMs}, {Slow}, {Outcome}, {Missing}.", 3, "src-1", 12L, true, Outcome.TimedOut, null);
        own.LogEntry(LogLevel.Information, fields with { Data = new JsonObject { ["given"] = 1 } }, "Read {ItemCount}.", 3);
        own.LogEntry(LogLevel.Information, fields, "Nothing named.");
        _loggers.CreateLogger("Some.Library").LogEntry(LogLevel.Warning, fields, "Read {ItemCount}.", 3);

        Assert.Equal(
            [
                """{"itemCount":3,"source":"src-1","elapsedMs":12,"slow":true,"outcome":"timedOut","missing":null}""",
                """{"given":1}""",
                null,
                null
            ],
            TestLog.Entries(_directory).Select(entry => entry.Data?.ToJsonString()));
    }

    public static TheoryData<Exception, string, string> Causes() => new()
    {
        { new IOException(SecretMessage), "IOException", "0x80131620" },
        { new FileNotFoundException(SecretMessage), "FileNotFoundException", "0x80070002" },
        { new InvalidOperationException(SecretMessage, new SqliteException(SecretMessage, 10, 778)), "SqliteException", "778" },
        { new IOException(SecretMessage, new SocketException((int)SocketError.AddressAlreadyInUse)), "SocketException", "AddressAlreadyInUse" },
        { new HttpRequestException(SecretMessage, null, HttpStatusCode.NotFound), "HttpRequestException", "404" },
        { new AggregateException(SecretMessage, new TimeoutException(SecretMessage)), "TimeoutException", "0x80131505" }
    };

    [Theory]
    [MemberData(nameof(Causes))]
    public void AnException_IsWrittenAsItsCausesTypeAndCode(Exception exception, string type, string code)
    {
        _loggers.CreateLogger("ReelRoulette.Test").LogError(exception, "It failed.");

        var entry = Assert.Single(TestLog.Entries(_directory));
        Assert.Equal("It failed.", entry.Msg);
        // It was never thrown, so it has no frame in the app's code.
        Assert.Equal($$$"""{"error":{"type":"{{{type}}}","code":"{{{code}}}"}}""", entry.Data!.ToJsonString());
    }

    public static TheoryData<string, Func<Task>> Throwers() => new()
    {
        { "Thrower.Method", () => Run(new Thrower().Method) },
        { "Thrower.MethodAsync", new Thrower().MethodAsync },
        { "Thrower.Lambda", () => Run(new Thrower().Lambda()) },
        { "Thrower.LambdaWithState", () => Run(new Thrower().LambdaWithState(SecretMessage)) },
        { "Thrower.LambdaAsync", new Thrower().LambdaAsync() },
        { "Thrower.LocalFunction", () => Run(new Thrower().LocalFunction()) },
        { "Thrower.Iterator", () => Run(() => new Thrower().Iterator().Count()) },
        { "Thrower.Generic", () => Run(() => new Thrower().Generic(SecretMessage)) },
        { "Thrower.GenericLambda", () => Run(new Thrower().GenericLambda(SecretMessage)) },
        { "GenericThrower.Method", () => Run(new GenericThrower<string>().Method) },
        { "Thrower.InDotNet", () => Run(new Thrower().InDotNet) },
        { "Thrower..ctor", () => Run(() => _ = new Thrower(SecretMessage)) }
    };

    // The location is the app's nearest frame, even when .NET's own code threw, by the name it has in the source.
    [Theory]
    [MemberData(nameof(Throwers))]
    public async Task AnException_IsWrittenWithTheClassAndMethodThatThrewIt_AndNothingElseOfIt(string location, Func<Task> run)
    {
        var exception = await Record.ExceptionAsync(run);
        // Wrapped, as by code that reports a failure in its own words: the location is still the cause's.
        _loggers.CreateLogger("ReelRoulette.Test").LogError(new InvalidOperationException(SecretMessage, exception), "It failed.");

        var error = Assert.Single(TestLog.Entries(_directory)).Data!["error"]!.AsObject();
        Assert.Equal(location, (string?)error["fingerprint"]);
        Assert.Equal(["type", "code", "fingerprint"], error.Select(field => field.Key));
        var line = File.ReadAllText(Path.Combine(_directory, "last.log"));
        Assert.DoesNotContain("private", line, StringComparison.Ordinal);
        Assert.DoesNotContain(".cs", line, StringComparison.Ordinal);
        Assert.DoesNotContain("String", line, StringComparison.Ordinal);
    }

    [Fact]
    public void AnException_WithNoFrameInTheAppsCode_HasNoLocation()
    {
        // .NET's own method is the task's whole body, so no test method is on its stack. Awaiting the task would add one.
        var task = Task.Run(new Func<int>(Enumerable.Empty<int>().First));
        Assert.True(SpinWait.SpinUntil(() => task.IsCompleted, TestWait.Limit));
        var exception = task.Exception!.InnerException!;
        Assert.NotNull(exception.StackTrace);

        _loggers.CreateLogger("ReelRoulette.Test").LogError(exception, "It failed.");

        Assert.Equal(
            """{"error":{"type":"InvalidOperationException","code":"0x80131509"}}""",
            Assert.Single(TestLog.Entries(_directory)).Data!.ToJsonString());
    }

    [Fact]
    public void ALongLocation_IsCut()
    {
        var exception = Record.Exception(new Thrower().AVeryLongMethodNameThatGoesOnAndOnSoTheLocationItGivesWouldTakeMoreRoomThanAnEntryGivesOneAndHasToBeCutShortToFitTheLimit);

        _loggers.CreateLogger("ReelRoulette.Test").LogError(exception, "It failed.");

        var location = (string)Assert.Single(TestLog.Entries(_directory)).Data!["error"]!["fingerprint"]!;
        Assert.Equal(128, location.Length);
        Assert.StartsWith("Thrower.AVeryLongMethodName", location, StringComparison.Ordinal);
    }

    private static Task Run(Action action)
    {
        action();
        return Task.CompletedTask;
    }

    private sealed class Thrower
    {
        public Thrower()
        {
        }

        [MethodImpl(MethodImplOptions.NoInlining)]
        public Thrower(string message) => throw new IOException(message);

        [MethodImpl(MethodImplOptions.NoInlining)]
        public void Method() => throw new IOException(SecretMessage);

        public async Task MethodAsync()
        {
            await Task.Yield();
            throw new IOException(SecretMessage);
        }

        // These return what throws, so the method it's in isn't on the stack to give its name by itself.
        public Action Lambda() => () => throw new IOException(SecretMessage);

        public Action LambdaWithState(string message) => () => throw new IOException(message);

        public Func<Task> LambdaAsync() => async () =>
        {
            await Task.Yield();
            throw new IOException(SecretMessage);
        };

        // What it captures goes in a class of the compiler's, which is generic like the method.
        public Action GenericLambda<T>(T value) => () => throw new IOException(value!.ToString());

        public Action LocalFunction()
        {
            return Inner;

            static void Inner() => throw new IOException(SecretMessage);
        }

        public IEnumerable<int> Iterator()
        {
            yield return 1;
            throw new IOException(SecretMessage);
        }

        [MethodImpl(MethodImplOptions.NoInlining)]
        public void Generic<T>(T value) => throw new IOException(value!.ToString());

        [MethodImpl(MethodImplOptions.NoInlining)]
        public void InDotNet() => File.ReadAllText(Path.Combine(TestIsolation.RootDirectory, "no-such-folder", "private.mp4"));

        [MethodImpl(MethodImplOptions.NoInlining)]
        public void AVeryLongMethodNameThatGoesOnAndOnSoTheLocationItGivesWouldTakeMoreRoomThanAnEntryGivesOneAndHasToBeCutShortToFitTheLimit() =>
            throw new IOException(SecretMessage);
    }

    private sealed class GenericThrower<T>
    {
        [MethodImpl(MethodImplOptions.NoInlining)]
        public void Method() => throw new IOException(typeof(T) + SecretMessage);
    }
}
