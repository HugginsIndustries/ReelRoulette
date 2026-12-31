using Microsoft.Extensions.Hosting.Internal;
using Microsoft.Extensions.Logging.Abstractions;
using ReelRoulette.Core.Tests;
using ReelRoulette.Server.Hosting;
using ReelRoulette.Server.Services;
using ReelRoulette.ServerApp.Hosting;
using Velopack;
using Velopack.Locators;
using Velopack.Logging;
using Velopack.Sources;
using Xunit;

namespace ReelRoulette.ServerApp.Tests;

/// <summary>What a download that doesn't finish leaves behind, with Velopack's own update manager on a stand-in feed.</summary>
public sealed class UpdateServiceTests : IDisposable
{
    private readonly string _directory = Path.Combine(TestIsolation.RootDirectory, "update-tests", Guid.NewGuid().ToString("N"));

    public UpdateServiceTests()
    {
        Directory.CreateDirectory(_directory);
    }

    public void Dispose()
    {
        Directory.Delete(_directory, recursive: true);
    }

    // A device that leaves mid-download cancels its request. A feed that times out throws the same kind of exception.
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task ADownloadCutShort_LeavesTheUpdateAvailable_ToCheckAndDownloadAgain(bool byTheRequest)
    {
        using var request = new CancellationTokenSource();
        var feed = new CutShortFeed(byTheRequest ? request : null);
        var updates = Updates(feed);
        Assert.Equal(ServerUpdatePhases.UpdateAvailable, (await updates.CheckForUpdatesAsync(CancellationToken.None)).Phase);

        var download = await updates.DownloadAvailableUpdateAsync(request.Token);

        Assert.False(download.Accepted);
        Assert.Equal(ServerUpdatePhases.UpdateAvailable, download.Phase);
        Assert.True((await updates.CheckForUpdatesAsync(CancellationToken.None)).Accepted);
        await updates.DownloadAvailableUpdateAsync(CancellationToken.None);
        Assert.Equal(2, feed.Downloads);
    }

    private UpdateService Updates(IUpdateSource feed)
    {
        var settings = new CoreSettingsService(new ServerRuntimeOptions(), new ServerLogService(_directory), _directory);
        var locator = new TestVelopackLocator("ReelRoulette.Tests", "1.0.0", Path.Combine(_directory, "packages"));
        return new UpdateService(
            NullLogger<UpdateService>.Instance,
            settings,
            new ApplicationLifetime(NullLogger<ApplicationLifetime>.Instance),
            new ServerLifecycleLog(NullLogger<ServerLifecycleLog>.Instance))
        {
            CreateManager = _ => new UpdateManager(feed, new UpdateOptions { ExplicitChannel = "tests" }, locator),
        };
    }

    /// <summary>Offers one newer release, and cuts every download of it short, by canceling the request when it's given one.</summary>
    private sealed class CutShortFeed(CancellationTokenSource? request) : IUpdateSource
    {
        public int Downloads { get; private set; }

        public Task<VelopackAssetFeed> GetReleaseFeed(IVelopackLogger logger, string? appId, string channel, Guid? stagingId = null, VelopackAsset? latestLocalRelease = null) =>
            Task.FromResult(new VelopackAssetFeed
            {
                Assets =
                [
                    new VelopackAsset
                    {
                        PackageId = "ReelRoulette.Tests",
                        Version = SemanticVersion.Parse("2.0.0"),
                        Type = VelopackAssetType.Full,
                        FileName = "ReelRoulette.Tests-2.0.0-full.nupkg",
                    },
                ],
            });

        public Task DownloadReleaseEntry(IVelopackLogger logger, VelopackAsset releaseEntry, string localFile, Action<int> progress, CancellationToken cancelToken = default)
        {
            Downloads++;
            request?.Cancel();
            cancelToken.ThrowIfCancellationRequested();
            throw new TaskCanceledException("The feed took too long to answer.");
        }
    }
}
