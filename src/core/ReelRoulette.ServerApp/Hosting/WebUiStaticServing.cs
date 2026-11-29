using ReelRoulette.Server.Services;

namespace ReelRoulette.ServerApp.Hosting;

/// <summary>
/// Where the server serves the WebUI's files from, and its answer to a path no route or file took. The server always
/// serves the WebUI; without its files, ReelRoulette opens on the recovery page, which needs none of them.
/// </summary>
internal static class WebUiStaticServing
{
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

    /// <summary>
    /// Writes a warning to <c>last.log</c> when the WebUI's folder or its <c>index.html</c> is missing, so the recovery
    /// page's Log Viewer says why it shows. True when the files are there.
    /// </summary>
    internal static bool WarnIfMissing(string expectedRoot, ServerLogService logs)
    {
        if (!Directory.Exists(expectedRoot))
        {
            logs.Append("warn", $"The WebUI's files are missing: there is no folder at {expectedRoot}. ReelRoulette opens on the recovery page.");
            return false;
        }

        if (!File.Exists(Path.Combine(expectedRoot, "index.html")))
        {
            logs.Append("warn", $"The WebUI's files are missing: there is no index.html in {expectedRoot}. ReelRoulette opens on the recovery page.");
            return false;
        }

        return true;
    }

    /// <summary>
    /// The answer for a path no route or file took: 404 for an API or control path, the WebUI's <c>index.html</c> for
    /// any other, never cached, or a redirect to the recovery page when it is missing.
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
            return Results.Redirect("/recovery");
        }

        context.Response.Headers.CacheControl = "no-store";
        return Results.File(indexPath, "text/html");
    }
}
