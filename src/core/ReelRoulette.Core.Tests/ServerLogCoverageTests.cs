using System.Net;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using ReelRoulette.Core.Library;
using ReelRoulette.Server.Contracts;
using ReelRoulette.Server.Hosting;
using ReelRoulette.Server.Services;
using Xunit;

namespace ReelRoulette.Core.Tests;

/// <summary>
/// The <c>last.log</c> of one run of the server, on a free port of this machine and a data folder of its own: a library
/// is queried, played, edited, refreshed, exported, and replaced, settings change, an event stream opens and closes, and
/// another device is turned away. Every name, path, and token it's given has the word in <see cref="Private"/> in it.
/// </summary>
public sealed class RecordedServerRun : IAsyncLifetime
{
    /// <summary>In every name, path, and token of the run, and so in no entry.</summary>
    public const string Private = "zqprivate";

    public const string TraceId = "0af7651916cd43dd8448eb211c80319c";

    private readonly string _root = Path.Combine(TestIsolation.RootDirectory, "server-log-coverage-tests", Private + Guid.NewGuid().ToString("N"));

    public IReadOnlyList<ServerLogEntry> Entries { get; private set; } = [];

    public string Text { get; private set; } = string.Empty;

    private string DataDirectory => Path.Combine(_root, "data");

    public async ValueTask InitializeAsync()
    {
        Environment.SetEnvironmentVariable(ServerDataPaths.DataDirectoryVariable, DataDirectory);
        try
        {
            var first = Folder("first", "beach.png", "forest.png");
            CatalogSeed.Write(
                DataDirectory,
                sources: [new SeedSource("src-1", first, Named("Holiday"))],
                items:
                [
                    new SeedItem("beach", Path.Combine(first, Named("beach.png")))
                    {
                        SourceId = "src-1",
                        RelativePath = Named("beach.png"),
                        FileName = Named("beach.png"),
                        MediaType = 1
                    }
                ],
                tags: [new SeedTag(Named("Night"), Id: "night")]);
            await File.WriteAllTextAsync(
                Path.Combine(DataDirectory, "core-settings.json"),
                """{"webRuntime":{"bindOnLan":true,"mdnsEnabled":false}}""");
            await RunAsync();
            Entries = TestLog.Entries(DataDirectory);
            Text = await File.ReadAllTextAsync(Path.Combine(DataDirectory, "last.log"));
        }
        finally
        {
            Environment.SetEnvironmentVariable(ServerDataPaths.DataDirectoryVariable, TestIsolation.DataDirectory);
        }
    }

    public ValueTask DisposeAsync()
    {
        Directory.Delete(_root, recursive: true);
        return ValueTask.CompletedTask;
    }

    private async Task RunAsync()
    {
        var options = new ServerRuntimeOptions { RequireAuth = true, PairingToken = Named("pairing-token"), TrustLocalhost = true };
        var log = new ServerLogService(DataDirectory);
        var builder = WebApplication.CreateSlimBuilder();
        builder.Logging.ClearProviders();
        builder.Logging.AddServerLog(log);
        builder.WebHost.UseUrls("http://127.0.0.1:0");
        builder.Services.AddSingleton(options);
        builder.Services.AddSingleton(log);
        builder.Services.AddReelRouletteServer();
        await using var app = builder.Build();
        app.MapReelRouletteEndpoints(options);
        var refresh = app.Services.GetRequiredService<RefreshPipelineService>();
        refresh.SetMediaToolsAvailable(ffmpeg: false, ffprobe: false);
        await app.StartAsync();
        using var client = new HttpClient { BaseAddress = new Uri(app.Urls.Single()), Timeout = TestWait.Limit };

        using (var traced = new HttpRequestMessage(HttpMethod.Post, "/api/library/query") { Content = JsonContent.Create(new { search = Named("beach") }) })
        {
            traced.Headers.Add("traceparent", $"00-{TraceId}-b7ad6b7169203331-01");
            Assert.Equal(HttpStatusCode.OK, (await client.SendAsync(traced)).StatusCode);
        }

        await PostAsync(client, "/api/random", new { includeVideos = true, includePhotos = true });
        await PostAsync(client, "/api/favorite", new { itemId = "beach", isFavorite = true });
        await PostAsync(client, "/api/rating", new { itemId = "beach", rating = 4.5 });
        await PostAsync(client, "/api/metadata", new { itemId = "beach", metadata = new { title = Named("title") } });
        await PostAsync(client, "/api/tag-editor/upsert-category", new { id = "people", name = Named("People") });
        await PostAsync(client, "/api/tag-editor/create-tag", new { id = "ann", name = Named("Ann"), categoryId = "people" });
        await PostAsync(client, "/api/tag-editor/apply-item-tags", new { itemIds = new[] { "beach" }, addTagIds = new[] { "ann" } });
        await PostAsync(client, "/api/tag-editor/delete-tag", new { id = "night" });
        await PostAsync(client, "/api/presets/add", new { kind = "filter", name = Named("Preset"), filterState = new { onlyUnrated = true } });
        await PostAsync(client, "/api/playlists/add", new { name = Named("Playlist"), itemIds = new[] { "beach" } });
        await PostAsync(client, "/api/profiles/add", new { name = Named("Profile"), color = "#3e7bfa", followsAllSources = true });
        await PostAsync(client, "/api/web-runtime/settings", new { lanHostname = Named("host") });

        // Adding a source starts a refresh, which also finds the first source's second file.
        await PostAsync(
            client,
            "/api/sources/add",
            new { rootPath = Folder("second", "lake.png"), displayName = Named("Second"), mediaTypes = SourceMediaTypes.All, contents = SourceContents.Any });
        await TestWait.ForRefreshToCompleteAsync(refresh);

        using (var stream = await client.GetAsync($"/api/events?clientId=device-1&deviceName={Named("phone")}", HttpCompletionOption.ResponseHeadersRead))
        {
            Assert.Equal(HttpStatusCode.OK, stream.StatusCode);
        }

        await TestWait.UntilAsync(() => TestLog.Entries(DataDirectory).Any(entry => entry.Op == "CloseStream"), "The event stream never closed.");

        // Another device, as a proxy on this machine passes its requests on.
        await RefusedAsync(client, $"/control/status?token={Named("query-token")}");
        await RefusedAsync(client, $"/api/media/{Named("media-token")}?token={Named("query-token")}");

        Assert.Equal(HttpStatusCode.BadRequest, (await client.PostAsJsonAsync("/api/library/import", new { })).StatusCode);
        var export = await client.GetByteArrayAsync("/api/library/catalog-checkpoint");
        using (var upload = await client.PostAsync("/api/library/import/upload", new ByteArrayContent(export)))
        {
            Assert.Equal(HttpStatusCode.OK, upload.StatusCode);
        }

        await PostAsync(client, "/api/library/import", new { });
        await app.StopAsync();
    }

    private static async Task PostAsync(HttpClient client, string route, object body)
    {
        using var response = await client.PostAsJsonAsync(route, body);
        Assert.True(response.IsSuccessStatusCode, $"{route} answered {response.StatusCode}: {await response.Content.ReadAsStringAsync()}");
    }

    private static async Task RefusedAsync(HttpClient client, string url)
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, url);
        request.Headers.Add("X-Forwarded-For", "192.168.1.90");
        Assert.Equal(HttpStatusCode.Unauthorized, (await client.SendAsync(request)).StatusCode);
    }

    private static string Named(string name) => Private + name;

    private string Folder(string name, params string[] files)
    {
        var folder = Directory.CreateDirectory(Path.Combine(_root, Named(name))).FullName;
        foreach (var file in files)
        {
            // Files of different sizes, so none is a copy of another.
            File.WriteAllBytes(Path.Combine(folder, Named(file)), TestImages.Png(20 + file.Length, 20));
        }

        return folder;
    }
}

/// <summary>The run changes the process's environment, so it's apart from parallel tests.</summary>
[Collection(nameof(ProcessEnvironmentCollection))]
public sealed class ServerLogCoverageTests(RecordedServerRun run) : IClassFixture<RecordedServerRun>
{
    [Theory]
    [InlineData("lifecycle", "storage", "OpenCatalog", "info")]
    [InlineData("job", "storage", "BackUpCatalog", "info info")]
    [InlineData("job", "storage", "UploadLibrary", "info")]
    [InlineData("job", "storage", "ImportLibrary", "warn info")]
    [InlineData("action", "storage", "AddSource", "info")]
    [InlineData("action", "api", "QueryLibrary", "info")]
    [InlineData("action", "playback", "PickRandom", "info")]
    [InlineData("action", "api", "SetItemState", "info")]
    [InlineData("action", "api", "RateItems", "info")]
    [InlineData("action", "api", "EditMetadata", "info")]
    [InlineData("action", "api", "SaveCategory", "info")]
    [InlineData("action", "api", "CreateTag", "info")]
    [InlineData("action", "api", "ApplyTags", "info")]
    [InlineData("action", "api", "DeleteTag", "info")]
    [InlineData("action", "api", "SavePreset", "info")]
    [InlineData("action", "api", "SavePlaylist", "info")]
    [InlineData("action", "api", "SaveProfile", "info")]
    [InlineData("action", "settings", "SaveSettings", "info")]
    [InlineData("job", "refresh.pipeline", "StartRefresh", "info")]
    [InlineData("job", "refresh.pipeline", "EndRefresh", "info")]
    [InlineData("connection", "sse", "OpenStream", "info")]
    [InlineData("connection", "sse", "CloseStream", "info")]
    [InlineData("access", "auth", "RejectRequest", "warn warn")]
    public void EachArea_WritesItsEntries(string cat, string comp, string op, string levels)
    {
        var entries = run.Entries.Where(entry => entry.Op == op).ToList();

        Assert.Equal(levels, string.Join(' ', entries.Select(entry => entry.Lvl.ToString().ToLowerInvariant())));
        Assert.All(entries, entry => Assert.Equal((cat, comp), (entry.Cat.ToString().ToLowerInvariant(), entry.Comp)));
    }

    [Fact]
    public void EveryEntry_SaysWhatItIs_AndHasItsIngestId_AndNoClientOperation()
    {
        Assert.All(run.Entries, entry =>
        {
            Assert.Equal(ServerLogOrigin.Server, entry.Svc);
            Assert.NotEqual(ServerLogService.DefaultOp, entry.Op);
            Assert.Equal(entry.Comp.ToLowerInvariant(), entry.Comp);
            Assert.Matches("^[0-9a-f]{32}$", entry.IngestReqId);
            Assert.Null(entry.ClientOpId);
        });
        Assert.Equal(run.Entries.Count, run.Entries.Select(entry => entry.IngestReqId).Distinct().Count());
    }

    [Fact]
    public void ARequestsEntries_CarryItsTrace_WhichIsTheClientsWhenItSendsOne()
    {
        var traced = Assert.Single(run.Entries, entry => entry.Op == "QueryLibrary");
        Assert.Equal(RecordedServerRun.TraceId, traced.TraceId);
        Assert.Matches("^[0-9a-f]{16}$", traced.SpanId);

        var rated = Assert.Single(run.Entries, entry => entry.Op == "RateItems");
        Assert.Matches("^[0-9a-f]{32}$", rated.TraceId);
        Assert.NotEqual(RecordedServerRun.TraceId, rated.TraceId);
        // Nothing asked for the library to open.
        Assert.Null(Assert.Single(run.Entries, entry => entry.Op == "OpenCatalog").TraceId);
    }

    // The whole file, so both what an entry says and its data.
    [Fact]
    public void NoEntry_HoldsAName_APath_OrAToken()
    {
        Assert.DoesNotContain(RecordedServerRun.Private, run.Text, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("library.db", run.Text, StringComparison.Ordinal);
        Assert.DoesNotContain(".png", run.Text, StringComparison.Ordinal);
        Assert.DoesNotContain("http://", run.Text, StringComparison.Ordinal);
    }

    [Fact]
    public void ARejectedRequest_IsLoggedByItsMethodAndRoute()
    {
        Assert.Equal(
            [
                ("GET", "/control/status", "192.168.1.90", "control"),
                ("GET", "/api/media/{token}", "192.168.1.90", "pairing")
            ],
            run.Entries.Where(entry => entry.Op == "RejectRequest").Select(entry => (
                (string)entry.Data!["method"]!,
                (string)entry.Data["route"]!,
                (string)entry.Data["address"]!,
                (string)entry.Data["needs"]!)));
    }

    [Fact]
    public void ASettingsChange_IsLoggedByItsSectionAndFields_WithoutTheirValues()
    {
        var entry = Assert.Single(run.Entries, entry => entry.Op == "SaveSettings");

        Assert.Equal("""{"section":"webRuntime","fields":["lanHostname"]}""", entry.Data!.ToJsonString());
    }

    [Fact]
    public void AnImport_IsLogged_AndSoIsOneRefusedForWantOfAnUpload()
    {
        var entries = run.Entries.Where(entry => entry.Op == "ImportLibrary").ToList();

        Assert.Equal("noUpload", (string?)entries[0].Data!["reason"]);
        Assert.Equal(
            ("upload", 3, true),
            ((string?)entries[1].Data!["from"], (int)entries[1].Data!["items"]!, (bool)entries[1].Data!["backedUp"]!));
    }

    [Fact]
    public void ASave_IsLoggedByIdAndKindOfChange()
    {
        Assert.Equal(("create", true), Change("SavePreset", "presetId"));
        Assert.Equal(("create", true), Change("SavePlaylist", "playlistId"));
        Assert.Equal(("create", true), Change("SaveProfile", "profileId"));

        (string? Change, bool HasId) Change(string op, string id)
        {
            var data = Assert.Single(run.Entries, entry => entry.Op == op).Data!;
            return ((string?)data["change"], !string.IsNullOrEmpty((string?)data[id]));
        }
    }
}
