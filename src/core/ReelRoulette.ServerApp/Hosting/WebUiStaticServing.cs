using ReelRoulette.Server.Services;

namespace ReelRoulette.ServerApp.Hosting;

/// <summary>
/// Where the server serves the WebUI's files from, and its answer to a path no route or file took. The server always
/// serves the WebUI.
/// </summary>
internal static class WebUiStaticServing
{
    private static readonly ServerLogFields Fields = new(ServerLogCategory.Lifecycle, "lifecycle", "ServeApp");

    /// <summary>
    /// The folder the WebUI's files should be in: <c>ServerApp:WebUiStaticRootPath</c> when set, otherwise
    /// <c>wwwroot</c> in the server's content root.
    /// </summary>
    internal static string ExpectedRoot(string contentRootPath, string? configuredPath)
    {
        return string.IsNullOrWhiteSpace(configuredPath)
            ? Path.Combine(contentRootPath, "wwwroot")
            : Path.GetFullPath(configuredPath);
    }

    /// <summary>Writes a warning to <c>last.log</c> when the WebUI's folder or its <c>index.html</c> is missing.</summary>
    internal static void WarnIfMissing(string expectedRoot, ILogger logger)
    {
        if (!Directory.Exists(expectedRoot))
        {
            logger.LogEntry(LogLevel.Warning, Fields, "The WebUI's files are missing: their folder isn't there.");
        }
        else if (!File.Exists(Path.Combine(expectedRoot, "index.html")))
        {
            logger.LogEntry(LogLevel.Warning, Fields, "The WebUI's files are missing: their folder has no index.html.");
        }
    }

    /// <summary>
    /// The answer for a path no route or file took: 404 for an API or control path, and for any other the WebUI's
    /// <c>index.html</c>, never cached, or 404 when it is missing.
    /// </summary>
    internal static IResult Fallback(HttpContext context, string root)
    {
        if (context.Request.Path.StartsWithSegments("/api") ||
            context.Request.Path.StartsWithSegments("/control"))
        {
            return Results.NotFound();
        }

        var indexPath = Path.Combine(root, "index.html");
        if (!File.Exists(indexPath))
        {
            return Results.NotFound();
        }

        context.Response.Headers.CacheControl = "no-store";
        return Results.File(indexPath, "text/html");
    }
}
