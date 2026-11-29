using System.Net;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using ReelRoulette.Core.Tests;
using ReelRoulette.Server.Auth;
using ReelRoulette.Server.Contracts;
using ReelRoulette.Server.Hosting;
using ReelRoulette.Server.Services;
using ReelRoulette.ServerApp.Hosting;
using Xunit;

namespace ReelRoulette.ServerApp.Tests;

public sealed class RecoveryPageTests : IDisposable
{
    private static readonly IPAddress LanClient = IPAddress.Parse("192.168.1.90");
    private static readonly IPAddress ServerLanAddress = IPAddress.Parse("192.168.1.10");

    private readonly string _tempDir = Path.Combine(TestIsolation.RootDirectory, "recovery-page-tests", Guid.NewGuid().ToString("N"));

    public void Dispose()
    {
        if (Directory.Exists(_tempDir))
        {
            Directory.Delete(_tempDir, recursive: true);
        }
    }

    [Fact]
    public void Page_IsTitledReelRouletteRecovery()
    {
        Assert.Contains("<title>ReelRoulette Recovery</title>", RecoveryPage.Html);
        Assert.Matches(@"<h1>(<img [^>]*>)?ReelRoulette Recovery</h1>", RecoveryPage.Html);
    }

    [Fact]
    public void Page_NamesItsLogsLogViewer()
    {
        Assert.Contains("<h2>Log Viewer</h2>", RecoveryPage.Html);
    }

    [Fact]
    public async Task Page_IsServedWithoutTheWebUiFiles()
    {
        var context = new DefaultHttpContext
        {
            RequestServices = new ServiceCollection().AddLogging().BuildServiceProvider()
        };
        var body = new MemoryStream();
        context.Response.Body = body;

        await RecoveryPage.Serve(context).ExecuteAsync(context);

        Assert.Equal(StatusCodes.Status200OK, context.Response.StatusCode);
        Assert.StartsWith("text/html", context.Response.ContentType);
        Assert.Equal("no-store", context.Response.Headers.CacheControl.ToString());
        Assert.Equal(RecoveryPage.Html, System.Text.Encoding.UTF8.GetString(body.ToArray()));

        // It loads nothing: its styles, its script, and its icons are in the page, so every address in it is data.
        var addresses = Regex.Matches(RecoveryPage.Html, @"(?:\b(?:src|href)\s*=\s*""|url\(\s*[""']?)([^""')\s]+)")
            .Select(match => match.Groups[1].Value)
            .ToList();
        Assert.NotEmpty(addresses);
        Assert.All(addresses, address => Assert.StartsWith("data:", address));
        Assert.DoesNotMatch(@"<script[^>]*\bsrc\b|<link[^>]*rel=""stylesheet""|@import", RecoveryPage.Html);
        // Its only requests go through its one fetch, and every path its scripts name is a control or API route.
        Assert.Single(Regex.Matches(RecoveryPage.Html, @"\bfetch\("));
        var scripts = string.Concat(Regex.Matches(RecoveryPage.Html, @"<script>(.*?)</script>", RegexOptions.Singleline)
            .Select(match => match.Groups[1].Value));
        var paths = Regex.Matches(scripts, @"[""'](/[^""']*)[""']").Select(match => match.Groups[1].Value).ToList();
        Assert.NotEmpty(paths);
        Assert.All(paths, path => Assert.Matches("^/(control|api)/", path));
    }

    [Fact]
    public void Page_WritesTextAsText_AndAsksInItsOwnDialog()
    {
        // Settings, status, the server's reasons, and log lines go in as text, never as markup.
        foreach (var markupWriter in new[] { "innerHTML", "outerHTML", "insertAdjacentHTML", "document.write" })
        {
            Assert.DoesNotContain(markupWriter, RecoveryPage.Html);
        }

        // It asks in the app's own dialog, never the browser's.
        Assert.DoesNotMatch(@"\b(alert|confirm|prompt)\s*\(", RecoveryPage.Html);
    }

    [Fact]
    public async Task EveryControlRouteThePageUses_NeedsTheControlTokenFromAnotherMachine()
    {
        var controlRoutes = PageRoutes().Where(route => route.StartsWith("/control/", StringComparison.Ordinal)).ToList();
        Assert.Contains("/control/restart", controlRoutes);
        Assert.Contains("/control/logs/server", controlRoutes);

        foreach (var route in controlRoutes)
        {
            var refused = LanRequest(route);
            var refusedAllowed = await ThroughPairingAsync(refused, new ServerSessionStore());

            var sessions = new ServerSessionStore();
            var paired = LanRequest(route);
            WithControlSession(paired, sessions);
            var pairedAllowed = await ThroughPairingAsync(paired, sessions);

            if (route == "/control/pair")
            {
                // Where the page sends the token, so it is open to every caller.
                Assert.True(refusedAllowed);
                continue;
            }

            Assert.False(refusedAllowed, $"{route} let another machine in without the control token.");
            Assert.Equal(StatusCodes.Status401Unauthorized, refused.Response.StatusCode);
            Assert.True(pairedAllowed, $"{route} refused another machine with a control session.");
        }
    }

    [Fact]
    public async Task EveryApiRouteThePageUses_AcceptsTheControlSession()
    {
        var apiRoutes = PageRoutes().Where(route => route.StartsWith("/api/", StringComparison.Ordinal)).ToList();
        Assert.Contains("/api/library/stats", apiRoutes);
        var options = new ServerRuntimeOptions { RequireAuth = true, PairingToken = "pairing-token", TrustLocalhost = true };

        foreach (var route in apiRoutes)
        {
            var refused = LanRequest(route);
            Assert.False(await ThroughPairingAsync(refused, new ServerSessionStore(), options));

            var sessions = new ServerSessionStore();
            var paired = LanRequest(route);
            WithControlSession(paired, sessions);
            Assert.True(await ThroughPairingAsync(paired, sessions, options), $"{route} refused the control session.");
        }
    }

    /// <summary>The server routes the page's script requests, read from the page.</summary>
    private static List<string> PageRoutes()
    {
        return Regex.Matches(RecoveryPage.Html, @"""(/(?:control|api)/[^""?]*)")
            .Select(match => match.Groups[1].Value)
            .Distinct(StringComparer.Ordinal)
            .ToList();
    }

    private static DefaultHttpContext LanRequest(string path)
    {
        var context = new DefaultHttpContext();
        context.Request.Method = HttpMethods.Get;
        context.Request.Scheme = "http";
        context.Request.Host = new HostString("192.168.1.10:45123");
        context.Request.Path = path;
        context.Connection.RemoteIpAddress = LanClient;
        context.Connection.LocalIpAddress = ServerLanAddress;
        return context;
    }

    private static void WithControlSession(DefaultHttpContext context, ServerSessionStore sessions)
    {
        var sessionId = sessions.CreateSession(ServerSessionStore.ControlScope, DateTimeOffset.UtcNow, TimeSpan.FromHours(1));
        context.Request.Headers.Cookie = $"{new ServerRuntimeOptions().ControlAdminCookieName}={sessionId}";
    }

    private async Task<bool> ThroughPairingAsync(DefaultHttpContext context, ServerSessionStore sessions, ServerRuntimeOptions? options = null)
    {
        var settings = new CoreSettingsService(new ServerRuntimeOptions(), Path.Combine(_tempDir, Guid.NewGuid().ToString("N")));
        settings.UpdateWebRuntimeSettings(new WebRuntimeSettingsUpdateRequest { BindOnLan = true });
        var allowed = false;
        var middleware = new ServerPairingAuthMiddleware(
            _ =>
            {
                allowed = true;
                return Task.CompletedTask;
            },
            options ?? new ServerRuntimeOptions(),
            sessions,
            settings);
        await middleware.InvokeAsync(context);
        return allowed;
    }
}
