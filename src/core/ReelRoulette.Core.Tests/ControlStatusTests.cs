using System.Diagnostics;
using Microsoft.AspNetCore.Http.HttpResults;
using ReelRoulette.Server.Auth;
using ReelRoulette.Server.Contracts;
using ReelRoulette.Server.Hosting;
using ReelRoulette.Server.Services;
using Xunit;

namespace ReelRoulette.Core.Tests;

public sealed class ControlStatusTests : IDisposable
{
    private readonly string _dataDirectory = Path.Combine(Path.GetTempPath(), "rr-control-status-" + Guid.NewGuid().ToString("N"));

    public void Dispose()
    {
        try
        {
            Directory.Delete(_dataDirectory, recursive: true);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            // The catalog a test opened can still hold its file on Windows; the temp folder goes later.
        }
    }

    [Fact]
    public void ServerStartedUtc_IsWhenTheProcessStarted()
    {
        var processStarted = Process.GetCurrentProcess().StartTime.ToUniversalTime();

        Assert.Equal(TimeSpan.Zero, ServerHostComposition.ServerStartedUtc.Offset);
        Assert.Equal(processStarted, ServerHostComposition.ServerStartedUtc.UtcDateTime);
        Assert.True(ServerHostComposition.ServerStartedUtc <= DateTimeOffset.UtcNow);
    }

    [Fact]
    public void StatusRoute_ReportsWhenTheServerStarted()
    {
        Directory.CreateDirectory(_dataDirectory);
        var runtime = new ServerRuntimeOptions();

        var result = ServerHostComposition.GetControlStatus(
            runtime,
            new CoreSettingsService(runtime, TestLog.Logger<CoreSettingsService>(_dataDirectory), _dataDirectory),
            new ServerSessionStore(),
            new ApiTelemetryService(),
            new ConnectedClientTracker(),
            CatalogOpen.Host(_dataDirectory));

        var status = Assert.IsType<Ok<ControlStatusResponse>>(result).Value!;
        Assert.Equal(ServerHostComposition.ServerStartedUtc, status.StartedUtc);
        Assert.True(status.StartedUtc <= status.ServerTimeUtc);
    }
}
