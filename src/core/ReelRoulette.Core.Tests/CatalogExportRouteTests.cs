using System.Net;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using ReelRoulette.Server.Auth;
using ReelRoulette.Server.Hosting;
using ReelRoulette.Server.Services;
using Xunit;

namespace ReelRoulette.Core.Tests;

/// <summary>
/// The library export: an admin action, a standalone copy of the live catalog written beside it and downloaded under a
/// name dated by the server's local date, and a sentence for the user when the server can't write it.
/// </summary>
public sealed class CatalogExportRouteTests : IDisposable
{
    private readonly string _dataDir = Path.Combine(Path.GetTempPath(), "rr-catalog-export-tests", Guid.NewGuid().ToString("N"));
    private readonly LibraryCatalogHost _catalog;
    private readonly LibraryOperationsService _operations;

    public CatalogExportRouteTests()
    {
        Directory.CreateDirectory(_dataDir);
        CatalogSeed.Write(_dataDir, items: [new SeedItem("one", Path.Combine(_dataDir, "media", "one.mp4"))]);
        _catalog = CatalogOpen.Host(_dataDir);
        _operations = new LibraryOperationsService(_catalog, TestLog.Logger<LibraryOperationsService>(_dataDir));
    }

    public void Dispose()
    {
        try
        {
            CatalogOpen.DeleteFolder(_dataDir);
        }
        catch (IOException)
        {
        }
    }

    [Fact]
    public async Task Export_DownloadsTheCatalogNamedByTheServersLocalDate()
    {
        // 04:30 UTC on the 9th is still the evening of the 8th five hours behind UTC.
        var clock = new TestClock(new DateTimeOffset(2026, 10, 9, 4, 30, 0, TimeSpan.Zero), TestClock.FiveHoursBehindUtc);

        var context = Local();
        context.RequestServices = new ServiceCollection().AddTestLog(_dataDir).BuildServiceProvider();
        var result = await ExportAsync(clock, context);
        // The copy waits beside the catalog, not in the temp folder, while it downloads, and goes once it has.
        Assert.Single(ExportCopies());
        var response = await ExecuteAsync(result);

        Assert.Equal(StatusCodes.Status200OK, response.StatusCode);
        Assert.Contains("filename=library-2026-10-08.db", response.Headers.ContentDisposition.ToString());
        var body = ((MemoryStream)response.Body).ToArray();
        Assert.Equal("SQLite format 3\0", Encoding.ASCII.GetString(body, 0, 16));
        Assert.Empty(ExportCopies());
        var entry = Assert.Single(TestLog.Entries(_dataDir), entry => entry.Op == "ExportLibrary");
        Assert.Equal((ServerLogLevel.Info, ServerLogCategory.Job, "storage", (long)body.Length), (entry.Lvl, entry.Cat, entry.Comp, (long)entry.Data!["bytes"]!));
    }

    [Fact]
    public async Task Export_FromAnotherMachine_NeedsAControlSessionOrTheControlToken()
    {
        var lan = Local();
        lan.Connection.RemoteIpAddress = IPAddress.Parse("192.168.1.90");
        lan.Connection.LocalIpAddress = IPAddress.Parse("192.168.1.10");

        var response = await ExecuteAsync(await ExportAsync(TimeProvider.System, lan));

        Assert.Equal(StatusCodes.Status403Forbidden, response.StatusCode);
        response.Body.Position = 0;
        using var document = await JsonDocument.ParseAsync(response.Body);
        Assert.Equal("Exporting the library is an admin action, which needs the server's control token.", document.RootElement.GetProperty("error").GetString());
        Assert.Equal("control_token_required", document.RootElement.GetProperty("code").GetString());
        Assert.Empty(ExportCopies());
    }

    [Fact]
    public void ServerStart_DeletesAnExportCopyLeftBehind()
    {
        var stale = Path.Combine(_dataDir, "library.db.export-0123456789abcdef.db");
        File.WriteAllBytes(stale, [1, 2, 3]);

        CatalogOpen.ServerHost(_dataDir);

        Assert.False(File.Exists(stale));
    }

    [Fact]
    public async Task Export_ThatCantWriteItsCopy_AnswersWithASentenceForTheUser()
    {
        CatalogOpen.CloseIn(_dataDir);
        File.WriteAllBytes(Path.Combine(_dataDir, "library.db"), Encoding.ASCII.GetBytes(new string('x', 4096)));

        var response = await ExecuteAsync(await ExportAsync(TimeProvider.System, Local()));

        Assert.Equal(StatusCodes.Status500InternalServerError, response.StatusCode);
        Assert.Empty(ExportCopies());
        response.Body.Position = 0;
        using var document = await JsonDocument.ParseAsync(response.Body);
        Assert.Equal("The server couldn't write the library's export.", document.RootElement.GetProperty("error").GetString());
        var entry = Assert.Single(TestLog.Entries(_dataDir));
        Assert.Equal((ServerLogLevel.Error, "Catalog checkpoint failed."), (entry.Lvl, entry.Msg));
        Assert.Equal("SqliteException", (string?)entry.Data!["error"]!["type"]);
    }

    private string[] ExportCopies() => Directory.GetFiles(_dataDir, "library.db.export-*");

    /// <summary>A request from the server machine, which the admin routes accept.</summary>
    private static DefaultHttpContext Local()
    {
        var context = new DefaultHttpContext
        {
            RequestServices = new ServiceCollection().AddLogging().BuildServiceProvider()
        };
        context.Request.Method = HttpMethods.Get;
        context.Request.Path = "/api/library/catalog-checkpoint";
        context.Connection.RemoteIpAddress = IPAddress.Loopback;
        context.Connection.LocalIpAddress = IPAddress.Loopback;
        context.Response.Body = new MemoryStream();
        return context;
    }

    /// <summary>The export's result for <paramref name="context"/>, not yet sent.</summary>
    private async Task<(IResult Result, DefaultHttpContext Context)> ExportAsync(TimeProvider clock, DefaultHttpContext context)
    {
        var options = new ServerRuntimeOptions();
        var result = await ServerHostComposition.ExportCatalog(
            context,
            options,
            new ServerSessionStore(),
            new CoreSettingsService(options, TestLog.Logger<CoreSettingsService>(_dataDir), _dataDir),
            _operations,
            _catalog,
            new LibraryCatalogGate(),
            clock);
        return (result, context);
    }

    /// <summary>Sends an export's result, answering its response, the body in a memory stream.</summary>
    private static async Task<HttpResponse> ExecuteAsync((IResult Result, DefaultHttpContext Context) export)
    {
        await export.Result.ExecuteAsync(export.Context);
        return export.Context.Response;
    }
}
