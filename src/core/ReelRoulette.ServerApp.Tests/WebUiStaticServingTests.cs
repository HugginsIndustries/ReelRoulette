using System.Text;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using ReelRoulette.Core.Tests;
using ReelRoulette.Server.Services;
using ReelRoulette.ServerApp.Hosting;
using Xunit;

namespace ReelRoulette.ServerApp.Tests;

public sealed class WebUiStaticServingTests : IDisposable
{
    private const string IndexHtml = "<!doctype html><title>ReelRoulette</title><div id=\"app\"></div>";

    private readonly string _tempDir = Path.Combine(TestIsolation.RootDirectory, "webui-static-serving-tests", Guid.NewGuid().ToString("N"));

    public void Dispose()
    {
        if (Directory.Exists(_tempDir))
        {
            Directory.Delete(_tempDir, recursive: true);
        }
    }

    [Fact]
    public async Task WithTheWebUiFiles_APageServesIndexHtml()
    {
        var root = Directory.CreateDirectory(Path.Combine(_tempDir, "wwwroot")).FullName;
        File.WriteAllText(Path.Combine(root, "index.html"), IndexHtml);

        var (context, body) = await FallbackAsync("/library", root);

        Assert.Equal(StatusCodes.Status200OK, context.Response.StatusCode);
        Assert.StartsWith("text/html", context.Response.ContentType);
        Assert.Equal("no-store", context.Response.Headers.CacheControl.ToString());
        Assert.Equal(IndexHtml, body);
    }

    [Theory]
    [InlineData("without-index")]
    [InlineData("missing")]
    public async Task WithoutIndexHtml_OpeningTheApp_IsNotFound(string folder)
    {
        Directory.CreateDirectory(Path.Combine(_tempDir, "without-index"));

        var (context, body) = await FallbackAsync("/", Path.Combine(_tempDir, folder));

        Assert.Equal(StatusCodes.Status404NotFound, context.Response.StatusCode);
        Assert.Empty(body);
    }

    [Fact]
    public async Task AnApiPath_WithIndexHtmlMissing_IsNotFound()
    {
        var root = Directory.CreateDirectory(Path.Combine(_tempDir, "wwwroot")).FullName;

        var (context, _) = await FallbackAsync("/api/x", root);

        Assert.Equal(StatusCodes.Status404NotFound, context.Response.StatusCode);
    }

    [Fact]
    public void MissingWebUiFiles_WriteOneWarningToLastLog_SayingWhy()
    {
        var withFiles = Directory.CreateDirectory(Path.Combine(_tempDir, "with-files")).FullName;
        File.WriteAllText(Path.Combine(withFiles, "index.html"), IndexHtml);
        var withoutIndex = Directory.CreateDirectory(Path.Combine(_tempDir, "without-index")).FullName;
        var missing = Path.Combine(_tempDir, "missing");

        Assert.Empty(WarningsFor(withFiles));
        Assert.Equal(
            [$"[server] [warn] The WebUI's files are missing: there is no index.html in {withoutIndex}."],
            WarningsFor(withoutIndex));
        Assert.Equal(
            [$"[server] [warn] The WebUI's files are missing: there is no folder at {missing}."],
            WarningsFor(missing));
    }

    /// <summary>What <c>last.log</c> holds after the server checks <paramref name="root"/> at its start, each line without its time.</summary>
    private List<string> WarningsFor(string root)
    {
        var logDirectory = Directory.CreateDirectory(Path.Combine(_tempDir, "logs", Guid.NewGuid().ToString("N"))).FullName;
        WebUiStaticServing.WarnIfMissing(root, new ServerLogService(logDirectory));
        var logPath = Path.Combine(logDirectory, "last.log");
        return File.Exists(logPath)
            ? File.ReadAllLines(logPath).Select(line => line[(line.IndexOf("] ", StringComparison.Ordinal) + 2)..]).ToList()
            : [];
    }

    private static async Task<(DefaultHttpContext Context, string Body)> FallbackAsync(string path, string root)
    {
        var context = new DefaultHttpContext
        {
            RequestServices = new ServiceCollection().AddLogging().BuildServiceProvider()
        };
        context.Request.Method = HttpMethods.Get;
        context.Request.Path = path;
        var body = new MemoryStream();
        context.Response.Body = body;

        await WebUiStaticServing.Fallback(context, root).ExecuteAsync(context);

        return (context, Encoding.UTF8.GetString(body.ToArray()));
    }
}
