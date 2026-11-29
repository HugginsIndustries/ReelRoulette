using System.Text;
using System.Text.RegularExpressions;

namespace ReelRoulette.ServerApp.Hosting;

/// <summary>
/// The server's built-in recovery page, for when the WebUI's files are missing or broken: restart, stop, the newest
/// lines of <c>last.log</c>, and updates. It is built into the server, so it loads none of the WebUI's files. The
/// server builds the WebUI's stylesheet and the logo into it, so it uses the WebUI's own control classes and theme.
/// It loads for every caller, as the WebUI's files do, and its <c>/control</c> requests ask for the control token from
/// another machine.
/// </summary>
internal static partial class RecoveryPage
{
    private const string ResourcePrefix = "ReelRoulette.ServerApp.Recovery.";

    private static readonly Lazy<string> Page = new(Build);

    /// <summary>The page, as the server serves it.</summary>
    internal static string Html => Page.Value;

    /// <summary><c>GET /recovery</c>: the page, never cached, so an update's page replaces the old one.</summary>
    internal static IResult Serve(HttpContext context)
    {
        context.Response.Headers.CacheControl = "no-store";
        return Results.Content(Html, "text/html; charset=utf-8");
    }

    private static string Build()
    {
        var logo = Convert.ToBase64String(Encoding.UTF8.GetBytes(ReadResource("logo-icon.svg")));
        // The icon font is one of the WebUI's files, which the page draws its one icon without.
        var styles = FontFace().Replace(ReadResource("webui-styles.css"), string.Empty);
        return ReadResource("RecoveryPage.html")
            .Replace("/*@WEBUI_STYLES@*/", styles, StringComparison.Ordinal)
            .Replace("@LOGO_ICON@", "data:image/svg+xml;base64," + logo, StringComparison.Ordinal);
    }

    [GeneratedRegex(@"@font-face\s*\{[^}]*\}")]
    private static partial Regex FontFace();

    private static string ReadResource(string name)
    {
        using var stream = typeof(RecoveryPage).Assembly.GetManifestResourceStream(ResourcePrefix + name)
            ?? throw new InvalidOperationException($"The recovery page's {name} is not built into the server.");
        using var reader = new StreamReader(stream, Encoding.UTF8);
        return reader.ReadToEnd();
    }
}
