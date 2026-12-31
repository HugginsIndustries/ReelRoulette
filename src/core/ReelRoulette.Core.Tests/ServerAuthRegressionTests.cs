using System;
using System.IO;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Logging.Abstractions;
using ReelRoulette.Server.Auth;
using ReelRoulette.Server.Contracts;
using ReelRoulette.Server.Hosting;
using ReelRoulette.Server.Services;
using Xunit;

namespace ReelRoulette.Core.Tests;

public sealed class ServerAuthRegressionTests
{
    [Theory]
    [InlineData("/api/version")]
    [InlineData("/control/status")]
    public async Task Middleware_ShouldRejectUnauthedOptionsRequest_FromAnotherDevice(string path)
    {
        var options = new ServerRuntimeOptions
        {
            RequireAuth = true,
            PairingToken = "token",
            TrustLocalhost = false
        };
        var settings = CreateSettingsService(options);
        settings.UpdateControlRuntimeSettings(new ControlRuntimeSettingsSnapshot
        {
            AdminAuthMode = "TokenRequired",
            AdminSharedToken = "control-token"
        });
        var sessions = new ServerSessionStore();
        var nextCalled = false;
        var middleware = new ServerPairingAuthMiddleware(
            _ =>
            {
                nextCalled = true;
                return Task.CompletedTask;
            },
            options,
            sessions,
            settings,
            NullLogger<ServerPairingAuthMiddleware>.Instance);

        var context = new DefaultHttpContext();
        context.Request.Method = HttpMethods.Options;
        context.Request.Path = path;
        context.Connection.RemoteIpAddress = System.Net.IPAddress.Parse("192.168.1.90");
        context.Connection.LocalIpAddress = System.Net.IPAddress.Parse("192.168.1.10");

        await middleware.InvokeAsync(context);
        Assert.False(nextCalled);
        Assert.Equal(StatusCodes.Status401Unauthorized, context.Response.StatusCode);
    }

    [Fact]
    public async Task Middleware_ShouldAuthorizeValidSessionCookie()
    {
        var options = new ServerRuntimeOptions
        {
            RequireAuth = true,
            PairingToken = "token",
            TrustLocalhost = false,
            PairingCookieName = "rr_paired"
        };
        var sessions = new ServerSessionStore();
        var sessionId = sessions.CreateSession(ServerSessionStore.ApiScope, DateTimeOffset.UtcNow, TimeSpan.FromHours(1));
        var nextCalled = false;
        var middleware = new ServerPairingAuthMiddleware(
            _ =>
            {
                nextCalled = true;
                return Task.CompletedTask;
            },
            options,
            sessions,
            CreateSettingsService(options),
            NullLogger<ServerPairingAuthMiddleware>.Instance);

        var context = new DefaultHttpContext();
        context.Request.Path = "/api/version";
        context.Request.Headers.Cookie = $"{options.PairingCookieName}={sessionId}";
        context.Connection.RemoteIpAddress = System.Net.IPAddress.Parse("192.168.1.90");

        await middleware.InvokeAsync(context);
        Assert.True(nextCalled);
    }

    [Fact]
    public async Task Middleware_ShouldRejectControlPath_WhenControlAuthEnabled_AndRemoteUnauthed()
    {
        var options = new ServerRuntimeOptions
        {
            RequireAuth = false,
            PairingToken = null,
            TrustLocalhost = false
        };

        var settings = CreateSettingsService(options);
        settings.UpdateControlRuntimeSettings(new ControlRuntimeSettingsSnapshot
        {
            AdminAuthMode = "TokenRequired",
            AdminSharedToken = "control-token"
        });

        var sessions = new ServerSessionStore();
        var nextCalled = false;
        var middleware = new ServerPairingAuthMiddleware(
            _ =>
            {
                nextCalled = true;
                return Task.CompletedTask;
            },
            options,
            sessions,
            settings,
            NullLogger<ServerPairingAuthMiddleware>.Instance);

        var context = new DefaultHttpContext();
        context.Request.Method = HttpMethods.Get;
        context.Request.Path = "/control/status";
        context.Connection.RemoteIpAddress = System.Net.IPAddress.Parse("192.168.1.90");
        context.Connection.LocalIpAddress = System.Net.IPAddress.Parse("192.168.1.10");

        await middleware.InvokeAsync(context);
        Assert.False(nextCalled);
        Assert.Equal(StatusCodes.Status401Unauthorized, context.Response.StatusCode);
    }

    private static CoreSettingsService CreateSettingsService(ServerRuntimeOptions options)
    {
        var tempDir = Path.Combine(TestIsolation.RootDirectory, "server-auth-tests", Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(tempDir);
        return new CoreSettingsService(options, TestLog.Logger<CoreSettingsService>(tempDir), tempDir);
    }
}
