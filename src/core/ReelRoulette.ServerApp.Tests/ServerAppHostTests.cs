using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Builder;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using ReelRoulette.Core.Tests;
using ReelRoulette.Server.Services;
using ReelRoulette.ServerApp.Hosting;
using Xunit;

namespace ReelRoulette.ServerApp.Tests;

/// <summary>
/// What starting, running, and stopping the server app writes to <c>last.log</c> and the console. Each test builds the
/// whole app, without its tray, with its own <c>appsettings.json</c>, a data folder of its own, and a free port on this
/// machine. It changes the process's environment and its console, so it runs apart from parallel tests.
/// </summary>
[Collection(nameof(ProcessEnvironmentCollection))]
public sealed class ServerAppHostTests : IDisposable
{
    private const string AnyPort = "http://127.0.0.1:0";

    // It only ends a hang, so it's far longer than the wait takes, even on CI's Windows disk.
    private static readonly TimeSpan WaitLimit = TimeSpan.FromMinutes(2);

    private readonly string _directory = Path.Combine(TestIsolation.RootDirectory, "server-app-host-tests", Guid.NewGuid().ToString("N"));

    public ServerAppHostTests()
    {
        Directory.CreateDirectory(_directory);
        Environment.SetEnvironmentVariable(ServerDataPaths.DataDirectoryVariable, _directory);
    }

    private string LogPath => Path.Combine(_directory, "last.log");

    public void Dispose()
    {
        Environment.SetEnvironmentVariable(ServerDataPaths.DataDirectoryVariable, TestIsolation.DataDirectory);
        Directory.Delete(_directory, recursive: true);
    }

    [Fact]
    public async Task AStart_KeepsWhatAnEarlierRunWrote_ThenSaysWhereThisOneStarts()
    {
        new ServerLogService(_directory).Append(ServerLogLevel.Error, "What led up to the restart.");
        var earlier = File.ReadAllText(LogPath);
        File.WriteAllText(LogPath + ".11", "past the tenth");

        await RunAsync();

        Assert.StartsWith(earlier, File.ReadAllText(LogPath), StringComparison.Ordinal);
        Assert.False(File.Exists(LogPath + ".11"));
        var entries = TestLog.Entries(_directory);
        var version = ServerRunningVersion.ResolveFromEntryAssembly();
        AssertLifecycle(entries[1], "Start", $"ReelRoulette {version} is starting on {AnyPort}.");
        Assert.Equal(
            (version, Environment.ProcessId, AnyPort),
            ((string?)entries[1].Data!["version"], (int?)entries[1].Data!["processId"], (string?)entries[1].Data!["listenUrl"]));
        AssertLifecycle(Assert.Single(entries, entry => entry.Op == "Stop"), "Stop", "ReelRoulette is shutting down.");
        var opened = Assert.Single(entries, entry => entry.Msg.StartsWith("Opened", StringComparison.Ordinal));
        Assert.Equal(("Opened the library catalog.", null), (opened.Msg, opened.Data));
    }

    // With the console's levels turned up and down as far as they go, since the log doesn't follow them.
    [Theory]
    [InlineData("info", null)]
    [InlineData("trace", null)]
    [InlineData("trace", "--Logging:LogLevel:Default=Trace,--Logging:LogLevel:Microsoft.AspNetCore=Trace,--Logging:LogLevel:Microsoft.Hosting.Lifetime=Trace")]
    public async Task AStart_AndAnApiRequest_WriteNoFrameworkEntry(string minimum, string? levels)
    {
        SetMinimumLevel(minimum);

        await RunAsync(
            async app =>
            {
                using var client = new HttpClient { BaseAddress = new Uri(app.Urls.Single()) };
                Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/api/version")).StatusCode);
                Assert.Equal(HttpStatusCode.NotFound, (await client.GetAsync("/api/no-such-route")).StatusCode);
            },
            levels?.Split(',') ?? []);

        var entries = TestLog.Entries(_directory);
        Assert.NotEmpty(entries);
        Assert.DoesNotContain(entries, entry => entry.Comp == ServerLogService.FrameworkComp);
    }

    [Theory]
    [InlineData(null, "info warn error")]
    [InlineData("debug", "debug info warn error")]
    [InlineData("error", "error")]
    public async Task TheMinimumLevel_IsForTheAppsOwnLoggers_AndOthersAlwaysStartAtWarn(string? minimum, string own)
    {
        SetMinimumLevel(minimum);
        string[] outside = ["Microsoft.AspNetCore.Server.Kestrel", "Microsoft.Hosting.Lifetime", "Microsoft.Extensions.Hosting", "Some.Library"];

        await RunAsync(app =>
        {
            var loggers = app.Services.GetRequiredService<ILoggerFactory>();
            foreach (var category in outside.Append(typeof(RestartCoordinator).FullName!).Append(typeof(RefreshPipelineService).FullName!))
            {
                foreach (var level in new[] { LogLevel.Trace, LogLevel.Debug, LogLevel.Information, LogLevel.Warning, LogLevel.Error })
                {
                    // The category is the event's name, which is the entry's op, since an entry from outside the app
                    // keeps only its template as its message.
                    loggers.CreateLogger(category).Log(level, new EventId(1, category), "from {Category}", category);
                }
            }

            return Task.CompletedTask;
        });

        var entries = TestLog.Entries(_directory);
        Assert.Equal(own, LevelsFrom(typeof(RestartCoordinator).FullName!));
        Assert.Equal(own, LevelsFrom(typeof(RefreshPipelineService).FullName!));
        Assert.All(outside, category => Assert.Equal(minimum == "error" ? "error" : "warn error", LevelsFrom(category)));

        string LevelsFrom(string category) =>
            string.Join(' ', entries.Where(entry => entry.Op == category).Select(entry => entry.Lvl.ToString().ToLowerInvariant()));
    }

    [Fact]
    public async Task AListenPortInUse_IsLoggedAsAnError_BeforeTheServerGivesUp()
    {
        using var taken = new TcpListener(IPAddress.Loopback, 0);
        taken.Start();
        var port = ((IPEndPoint)taken.LocalEndpoint).Port;

        await using (var app = Build($"http://127.0.0.1:{port}"))
        {
            await Assert.ThrowsAsync<IOException>(() => app.StartAsync());
        }

        var entry = Assert.Single(TestLog.Entries(_directory), entry => entry.Lvl >= ServerLogLevel.Error);
        Assert.Equal(("framework", "Hosting failed to start"), (entry.Comp, entry.Msg));
        Assert.Equal("""{"error":{"type":"SocketException","code":"AddressAlreadyInUse"}}""", entry.Data!.ToJsonString());
    }

    // As when the settings can't be saved, before there's a host to log it.
    [Fact]
    public void AFailureBeforeTheHostRuns_IsLoggedAsAnError_WithoutItsMessage()
    {
        Directory.CreateDirectory(Path.Combine(_directory, "core-settings.json"));

        var thrown = Record.Exception(() => Build());

        Assert.NotNull(thrown);
        var entry = Assert.Single(TestLog.Entries(_directory));
        Assert.Equal((ServerLogLevel.Error, "lifecycle", "The server couldn't start."), (entry.Lvl, entry.Comp, entry.Msg));
        Assert.Equal("CoreSettingsService.PersistSettings", (string?)entry.Data!["error"]!["fingerprint"]);
        Assert.DoesNotContain("core-settings", File.ReadAllText(LogPath), StringComparison.Ordinal);
    }

    [Fact]
    public async Task TheConsole_ShowsTheLifecycleWarningsAndErrors_AndNoOtherInfo()
    {
        var console = Console.Out;
        using var captured = new StringWriter();
        Console.SetOut(captured);
        string url;
        try
        {
            // Disposed before its output is read, which writes out what the console logger still holds.
            await using var app = Build();
            await app.StartAsync();
            url = app.Urls.Single();
            using (var client = new HttpClient { BaseAddress = new Uri(url) })
            {
                await client.GetAsync("/api/version");
            }

            // Per-request entries, with a file in the library to pick.
            var media = Directory.CreateDirectory(Path.Combine(_directory, "media")).FullName;
            File.WriteAllText(Path.Combine(media, "photo.png"), "");
            using (var client = new HttpClient { BaseAddress = new Uri(url) })
            {
                var source = new JsonObject { ["rootPath"] = media, ["mediaTypes"] = "all", ["contents"] = "any" };
                Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/api/sources/add", JsonBody(source.ToJsonString()))).StatusCode);
                using var waited = new CancellationTokenSource(WaitLimit);
                while ((await client.PostAsync("/api/random", JsonBody("""{"includeVideos":true,"includePhotos":true}"""), waited.Token)).StatusCode != HttpStatusCode.OK)
                {
                    // The refresh the new source started hasn't added the file yet.
                    await Task.Delay(50, waited.Token);
                }

                Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/api/library/query", JsonBody("{}"))).StatusCode);
                Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/api/library/query-ids", JsonBody("{}"))).StatusCode);
            }

            app.Services.GetRequiredService<ILogger<UpdateService>>().LogInformation("an update check");
            app.Services.GetRequiredService<ILogger<AvaloniaTrayHostUi>>().LogInformation("a tray action");
            app.Services.GetRequiredService<ILogger<RefreshPipelineService>>().LogWarning("a warning of the app's");
            app.Services.GetRequiredService<ILogger<RefreshPipelineService>>().LogError("an error of the app's");
            app.Services.GetRequiredService<ILoggerFactory>().CreateLogger("Some.Library").LogWarning("a library's warning");
            app.Services.GetRequiredService<ServerLifecycleLog>().ApplyingUpdate("9.9.9");
            // Without a replacement, this only stops the server.
            await app.Services.GetRequiredService<RestartCoordinator>().TryRestartAsync("a test", enableSelfRestart: false, CancellationToken.None);
            await app.WaitForShutdownAsync().WaitAsync(WaitLimit);
        }
        finally
        {
            Console.SetOut(console);
        }

        var shown = captured.ToString();
        Assert.All(
            new[]
            {
                $"is starting on {AnyPort}.",
                $"Now listening on: {url}",
                "Application started.",
                "Server restart requested (a test).",
                "Applying server update 9.9.9; shutting down and restarting into it.",
                "Application is shutting down...",
                "ReelRoulette is shutting down.",
                "a warning of the app's",
                "an error of the app's",
                "a library's warning"
            },
            text => Assert.Contains(text, shown, StringComparison.Ordinal));
        Assert.All(
            new[] { "an update check", "a tray action", "Opened the library catalog.", "/api/version", "Request starting", "Library query", "Library ids query", "Random pick options" },
            text => Assert.DoesNotContain(text, shown, StringComparison.Ordinal));
        // Those all reach last.log, except the request, which nothing of the app's logs.
        Assert.Contains(TestLog.Entries(_directory), entry => entry.Msg == "an update check");
        Assert.Contains(TestLog.Entries(_directory), entry => entry.Msg == "a tray action");
        Assert.All(
            new[] { "QueryLibrary", "QueryItemIds", "PickRandom" },
            op => Assert.Contains(TestLog.Entries(_directory), entry => entry.Op == op && entry.Lvl == ServerLogLevel.Info));
    }

    private static StringContent JsonBody(string json) => new(json, Encoding.UTF8, "application/json");

    [Fact]
    public async Task TheTmdbClient_HasNoLoggingHandler_SoNoLogHoldsARequestsUrl()
    {
        await using var app = Build();

        var chain = new List<HttpMessageHandler>();
        for (HttpMessageHandler? handler = app.Services.GetRequiredService<IHttpMessageHandlerFactory>().CreateHandler(TmdbClient.HttpClientName);
             handler != null;
             handler = (handler as DelegatingHandler)?.InnerHandler)
        {
            chain.Add(handler);
        }

        Assert.NotEmpty(chain);
        Assert.DoesNotContain(chain, handler => handler.GetType().Namespace == "Microsoft.Extensions.Http.Logging");
    }

    [Fact]
    public async Task TheTmdbTokenRoute_RefusesABodyWithoutAToken_AndClearsForANullOne()
    {
        await RunAsync(async app =>
        {
            using var client = new HttpClient { BaseAddress = new Uri(app.Urls.Single()) };
            Task<HttpResponseMessage> Post(string body) =>
                client.PostAsync("/control/tmdb-settings", new StringContent(body, Encoding.UTF8, "application/json"));

            Assert.Equal(HttpStatusCode.BadRequest, (await Post("")).StatusCode);
            Assert.Equal(HttpStatusCode.BadRequest, (await Post("{}")).StatusCode);
            var cleared = await Post("""{"token":null}""");
            Assert.Equal(HttpStatusCode.OK, cleared.StatusCode);
            Assert.Equal("""{"tokenSet":false,"checked":false}""", await cleared.Content.ReadAsStringAsync());
        });
    }

    private static WebApplication Build(string listenUrl = AnyPort, params string[] args) =>
        ServerAppHost.Build([$"--CoreServer:ListenUrl={listenUrl}", .. args]);

    /// <summary>Starts the app, runs <paramref name="run"/>, and stops it.</summary>
    private static async Task RunAsync(Func<WebApplication, Task>? run = null, params string[] args)
    {
        await using var app = Build(AnyPort, args);
        await app.StartAsync();
        if (run != null)
        {
            await run(app);
        }

        await app.StopAsync();
    }

    private void SetMinimumLevel(string? minimum)
    {
        if (minimum != null)
        {
            File.WriteAllText(Path.Combine(_directory, "core-settings.json"), $$$"""{"logging":{"minimumLevel":"{{{minimum}}}"}}""");
        }
    }

    private static void AssertLifecycle(ServerLogEntry entry, string op, string message) =>
        Assert.Equal(
            (ServerLogLevel.Info, ServerLogCategory.Lifecycle, "lifecycle", op, message),
            (entry.Lvl, entry.Cat, entry.Comp, entry.Op, entry.Msg));
}
