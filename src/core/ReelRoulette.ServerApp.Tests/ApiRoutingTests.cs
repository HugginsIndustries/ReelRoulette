using System.Net;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;
using ReelRoulette.Core.Tests;
using ReelRoulette.Server.Hosting;
using ReelRoulette.ServerApp.Hosting;
using Xunit;

namespace ReelRoulette.ServerApp.Tests;

/// <summary>
/// Which endpoint the server's own routing picks for a request, with the server's routes and the WebUI fallback mapped
/// as the server app maps them, so a route that routing passes over, which a test of its handler alone can't see, shows
/// as the fallback. Nothing is listened on, and no handler runs.
/// </summary>
public sealed class ApiRoutingTests : IDisposable
{
    private readonly string _webRoot = Path.Combine(TestIsolation.RootDirectory, "api-routing-tests", Guid.NewGuid().ToString("N"));

    public void Dispose()
    {
        if (Directory.Exists(_webRoot))
        {
            Directory.Delete(_webRoot, recursive: true);
        }
    }

    // Admin sends these with no body and no Content-Type, as a browser's fetch does for a POST without a body.
    [Theory]
    [InlineData("/api/refresh/start", "/api/refresh/start")]
    [InlineData("/control/testing/reset", "/control/testing/reset")]
    [InlineData("/api/sources/s1/remove", "/api/sources/{sourceId}/remove")]
    public async Task ABodylessPost_ReachesItsRoute_NotTheFallback(string path, string route)
    {
        var selected = await SelectEndpointAsync("POST", path);

        Assert.Equal(route, (selected as RouteEndpoint)?.RoutePattern.RawText);
    }

    /// <summary>
    /// Builds the server's routes as the server app does, the WebUI fallback after them, and routing first, then sends one
    /// request from the server machine and answers the endpoint routing picked, in place of running it.
    /// </summary>
    private async Task<Endpoint?> SelectEndpointAsync(string method, string path)
    {
        Directory.CreateDirectory(_webRoot);
        var builder = WebApplication.CreateBuilder(new WebApplicationOptions { ContentRootPath = AppContext.BaseDirectory });
        var options = new ServerRuntimeOptions();
        builder.Services.AddSingleton(options);
        builder.Services.AddReelRouletteServer();
        await using var app = builder.Build();
        app.UseRouting();
        app.MapReelRouletteEndpoints(options);
        app.MapFallback((HttpContext context) => WebUiStaticServing.Fallback(context, _webRoot));
        Endpoint? selected = null;
        ((IApplicationBuilder)app).Run(context =>
        {
            selected = context.GetEndpoint();
            return Task.CompletedTask;
        });
        var pipeline = ((IApplicationBuilder)app).Build();

        var context = new DefaultHttpContext { RequestServices = app.Services };
        context.Connection.RemoteIpAddress = IPAddress.Loopback;
        context.Connection.LocalIpAddress = IPAddress.Loopback;
        context.Request.Method = method;
        context.Request.Path = path;
        context.Request.Scheme = "http";
        context.Request.Host = new HostString("127.0.0.1", 45123);
        await pipeline(context);
        return selected;
    }
}
