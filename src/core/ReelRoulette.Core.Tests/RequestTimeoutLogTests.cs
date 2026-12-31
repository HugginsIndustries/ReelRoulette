using System.Net;
using System.Net.Sockets;
using System.Text;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Server.Kestrel.Core;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using ReelRoulette.Server.Services;
using Xunit;

namespace ReelRoulette.Core.Tests;

/// <summary>
/// What <c>last.log</c> gets when a request stops arriving, from Kestrel itself on a free port of this machine, with its
/// limits cut to about a second so a stalled request ends soon.
/// </summary>
public sealed class RequestTimeoutLogTests
{
    private const string PrivatePath = "/upload/private-clip.mp4";

    [Theory]
    [InlineData("headers", "POST " + PrivatePath + " HTTP/1.1\r\nHost: localhost\r\n")]
    [InlineData("body", "POST " + PrivatePath + " HTTP/1.1\r\nHost: localhost\r\nContent-Type: application/json\r\nContent-Length: 1000\r\n\r\n{")]
    public async Task ARequestThatStopsArriving_IsOneWarning_OfWhichPartStopped(string part, string sent)
    {
        using var dir = new TempDirectory();
        await using var app = await StartAsync(dir.Path);
        using var client = await ConnectAsync(app);

        await client.SendAsync(Encoding.ASCII.GetBytes(sent));
        await ReadToEndAsync(client);
        await app.StopAsync();

        var entry = Assert.Single(TestLog.Entries(dir.Path));
        Assert.Equal(
            (ServerLogLevel.Warn, ServerLogCategory.General, "api", "ReceiveRequest", part),
            (entry.Lvl, entry.Cat, entry.Comp, entry.Op, (string?)entry.Data!["part"]));
        Assert.DoesNotContain("private", File.ReadAllText(Path.Combine(dir.Path, "last.log")), StringComparison.Ordinal);
    }

    [Fact]
    public async Task ABadRequestThatArrives_WritesNothing()
    {
        using var dir = new TempDirectory();
        await using var app = await StartAsync(dir.Path);
        using var client = await ConnectAsync(app);

        await client.SendAsync("GET /private clip HTTP/9.9\r\n\r\n"u8.ToArray());
        await ReadToEndAsync(client);
        await app.StopAsync();

        Assert.Empty(TestLog.Entries(dir.Path));
    }

    private static async Task<WebApplication> StartAsync(string logDirectory)
    {
        var builder = WebApplication.CreateSlimBuilder();
        builder.Logging.ClearProviders();
        builder.Logging.AddServerLog(new ServerLogService(logDirectory));
        builder.WebHost.ConfigureKestrel(kestrel =>
        {
            kestrel.Listen(IPAddress.Loopback, 0);
            kestrel.Limits.RequestHeadersTimeout = TimeSpan.FromSeconds(1);
            // The grace period has to be longer than the second between Kestrel's own checks.
            kestrel.Limits.MinRequestBodyDataRate = new MinDataRate(bytesPerSecond: 1000, gracePeriod: TimeSpan.FromSeconds(1.5));
        });
        var app = builder.Build();
        // A body bound from JSON, as the app's routes take theirs.
        app.MapPost(PrivatePath, (Dictionary<string, string> body) => Results.Ok(body.Count));
        await app.StartAsync();
        return app;
    }

    private static async Task<Socket> ConnectAsync(WebApplication app)
    {
        var address = new Uri(app.Services.GetRequiredService<IServer>().Features.Get<IServerAddressesFeature>()!.Addresses.Single());
        var socket = new Socket(AddressFamily.InterNetwork, SocketType.Stream, ProtocolType.Tcp);
        await socket.ConnectAsync(IPAddress.Loopback, address.Port);
        return socket;
    }

    /// <summary>Reads until the server closes the connection, as it does once it gives up on the request.</summary>
    private static async Task ReadToEndAsync(Socket socket)
    {
        using var limit = new CancellationTokenSource(TestWait.Limit);
        var buffer = new byte[1024];
        try
        {
            while (await socket.ReceiveAsync(buffer, limit.Token) > 0)
            {
            }
        }
        catch (SocketException)
        {
            // The server reset the connection instead of closing it.
        }
    }
}
