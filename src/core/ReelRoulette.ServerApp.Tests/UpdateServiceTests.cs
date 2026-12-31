using System.Security.Cryptography;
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

/// <summary>What a download leaves behind, and what each request logs, with Velopack's own update manager on a stand-in feed.</summary>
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

    [Fact]
    public async Task ADownloadThatFinishes_IsLogged()
    {
        var updates = Updates(new WholeFeed());
        await updates.CheckForUpdatesAsync(CancellationToken.None);

        var download = await updates.DownloadAvailableUpdateAsync(CancellationToken.None);

        Assert.Equal((true, ServerUpdatePhases.UpdateReady), (download.Accepted, download.Phase));
        var entries = TestLog.Entries(_directory).Where(entry => entry.Op == "DownloadUpdate").ToList();
        Assert.Equal(["Downloading server update 2.0.0.", "Downloaded server update 2.0.0."], entries.Select(entry => entry.Msg));
        Assert.All(entries, entry => Assert.Equal((ServerLogLevel.Info, "update"), (entry.Lvl, entry.Comp)));
    }

    [Fact]
    public async Task ARefusedRequest_IsAWarning_WithItsReason()
    {
        var feed = new HeldFeed();
        var updates = Updates(feed);
        Assert.False((await updates.DownloadAvailableUpdateAsync(CancellationToken.None)).Accepted);
        Assert.False(updates.ApplyDownloadedUpdate().Accepted);
        await updates.CheckForUpdatesAsync(CancellationToken.None);
        var download = updates.DownloadAvailableUpdateAsync(CancellationToken.None);
        Assert.False((await updates.CheckForUpdatesAsync(CancellationToken.None)).Accepted);
        feed.Release();
        await download;

        Assert.Equal(
            [("DownloadUpdate", "noUpdate"), ("ApplyUpdate", "notDownloaded"), ("CheckForUpdate", "downloading")],
            TestLog.Entries(_directory)
                .Where(entry => entry.Data?["reason"] != null)
                .Select(entry =>
                {
                    Assert.Equal((ServerLogLevel.Warn, "update"), (entry.Lvl, entry.Comp));
                    return (entry.Op, (string)entry.Data!["reason"]!);
                }));
    }

    [Fact]
    public void ApplyingAnUpdate_IsLoggedAsTheUpdatersOwn()
    {
        new ServerLifecycleLog(TestLog.Logger<ServerLifecycleLog>(_directory)).ApplyingUpdate("2.0.0");

        var entry = Assert.Single(TestLog.Entries(_directory));
        Assert.Equal((ServerLogCategory.Lifecycle, "update", "ApplyUpdate"), (entry.Cat, entry.Comp, entry.Op));
    }

    private UpdateService Updates(IUpdateSource feed)
    {
        var settings = new CoreSettingsService(new ServerRuntimeOptions(), NullLogger<CoreSettingsService>.Instance, _directory);
        var locator = new TestVelopackLocator("ReelRoulette.Tests", "1.0.0", Path.Combine(_directory, "packages"));
        return new UpdateService(
            TestLog.Logger<UpdateService>(_directory),
            settings,
            new ApplicationLifetime(NullLogger<ApplicationLifetime>.Instance),
            new ServerLifecycleLog(TestLog.Logger<ServerLifecycleLog>(_directory)))
        {
            CreateManager = _ => new UpdateManager(feed, new UpdateOptions { ExplicitChannel = "tests" }, locator),
        };
    }

    private static readonly byte[] Package = [1, 2, 3, 4];

    /// <summary>Offers one newer release, whose download <paramref name="download"/> answers.</summary>
    private class OneReleaseFeed(Func<string, CancellationToken, Task> download) : IUpdateSource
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
                        Size = Package.Length,
                        SHA1 = Convert.ToHexString(SHA1.HashData(Package)),
                        SHA256 = Convert.ToHexString(SHA256.HashData(Package)),
                    },
                ],
            });

        public Task DownloadReleaseEntry(IVelopackLogger logger, VelopackAsset releaseEntry, string localFile, Action<int> progress, CancellationToken cancelToken = default)
        {
            Downloads++;
            return download(localFile, cancelToken);
        }
    }

    /// <summary>Cuts every download short, by canceling the request when it's given one.</summary>
    private sealed class CutShortFeed(CancellationTokenSource? request) : OneReleaseFeed((_, cancelToken) =>
    {
        request?.Cancel();
        cancelToken.ThrowIfCancellationRequested();
        throw new TaskCanceledException("The feed took too long to answer.");
    });

    /// <summary>Downloads the release whole.</summary>
    private sealed class WholeFeed() : OneReleaseFeed((file, cancelToken) => File.WriteAllBytesAsync(file, Package, cancelToken));

    /// <summary>Holds the download until it's released, then fails it.</summary>
    private sealed class HeldFeed(TaskCompletionSource hold) : OneReleaseFeed((_, _) => hold.Task)
    {
        public HeldFeed()
            : this(new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously))
        {
        }

        public void Release() => hold.TrySetException(new IOException("The feed went away."));
    }
}
