using System;
using System.IO;
using ReelRoulette.Core.Library;
using ReelRoulette.Server.Contracts;
using ReelRoulette.Server.Services;
using Xunit;

namespace ReelRoulette.Core.Tests;

public sealed class ServerContractTests
{
    [Fact]
    public void VersionResponse_HasTheAppAndAssetsVersions()
    {
        var response = ApiContractMapper.MapVersion(assetsVersion: "0.15.1-dev.1");

        Assert.False(string.IsNullOrWhiteSpace(response.AppVersion));
        Assert.Equal("0.15.1-dev.1", response.AssetsVersion);
    }

    [Fact]
    public void MapSource_EmptyDisplayName_DerivesLastPathSegment()
    {
        var response = ApiContractMapper.MapSource(new LibraryCatalogSource
        {
            Id = "src-yt",
            RootPath = "/mnt/nas/multimedia/YouTube/",
            DisplayName = "",
            IsEnabled = true
        });

        Assert.Equal("YouTube", response.DisplayName);
        Assert.Equal("/mnt/nas/multimedia/YouTube/", response.RootPath);
    }

    [Fact]
    public void OpenApi_ListsTheVersionAndControlRoutes()
    {
        var openApiPath = Path.GetFullPath(Path.Combine(
            AppContext.BaseDirectory,
            "..",
            "..",
            "..",
            "..",
            "..",
            "..",
            "shared",
            "api",
            "openapi.yaml"));
        var yaml = File.ReadAllText(openApiPath);

        Assert.Contains("VersionResponse:", yaml, StringComparison.Ordinal);
        Assert.Contains("/api/version:", yaml, StringComparison.Ordinal);
        Assert.Contains("/control/restart:", yaml, StringComparison.Ordinal);
        Assert.Contains("/control/stop:", yaml, StringComparison.Ordinal);
        Assert.Contains("/control/status:", yaml, StringComparison.Ordinal);
        Assert.Contains("/control/settings:", yaml, StringComparison.Ordinal);
        Assert.Contains("/control/pair:", yaml, StringComparison.Ordinal);
        Assert.Contains("/control/logs/server:", yaml, StringComparison.Ordinal);
        Assert.Contains("/control/update/status:", yaml, StringComparison.Ordinal);
        Assert.Contains("/control/update/check:", yaml, StringComparison.Ordinal);
        Assert.Contains("/control/update/download:", yaml, StringComparison.Ordinal);
        Assert.Contains("/control/update/apply:", yaml, StringComparison.Ordinal);
        Assert.Contains("- noReleases", yaml, StringComparison.Ordinal);
        Assert.Contains("- checkFailed", yaml, StringComparison.Ordinal);
        Assert.Contains("capabilities:", yaml, StringComparison.Ordinal);
    }

    [Fact]
    public void CreateEnvelope_ShouldProduceMonotonicRevisions()
    {
        var service = new ServerStateService();
        var first = service.CreateEnvelope("testEvent", new { value = 1 });
        var second = service.CreateEnvelope("testEvent", new { value = 2 });

        Assert.True(second.Revision > first.Revision);
        Assert.Equal("testEvent", first.EventType);
        Assert.Equal("testEvent", second.EventType);
    }

    [Fact]
    public void ReplayAfter_ShouldReturnBufferedEventsWithoutGap()
    {
        var service = new ServerStateService();
        service.PublishExternal("itemStateChanged", new ItemStateChangedPayload
        {
            ItemId = "a",
            Path = "a.mp4",
            IsFavorite = true,
            IsBlacklisted = false
        });
        service.PublishExternal("itemStateChanged", new ItemStateChangedPayload
        {
            ItemId = "b",
            Path = "b.mp4",
            IsFavorite = false,
            IsBlacklisted = true
        });

        var replay = service.GetReplayAfter(1);
        Assert.False(replay.GapDetected);
        Assert.Single(replay.Events);
        Assert.True(replay.Events[0].Revision > 1);
    }

    [Fact]
    public void PublishExternal_ShouldIncludeCanonicalItemStatePayload()
    {
        var service = new ServerStateService();
        var envelope = service.PublishExternal("itemStateChanged", new ItemStateChangedPayload
        {
            ItemId = "movie",
            Path = "movie.mp4",
            IsFavorite = false,
            IsBlacklisted = true
        });

        Assert.Equal("itemStateChanged", envelope.EventType);
        var payload = Assert.IsType<ItemStateChangedPayload>(envelope.Payload);
        Assert.Equal("movie.mp4", payload.Path);
        Assert.False(payload.IsFavorite);
        Assert.True(payload.IsBlacklisted);
        Assert.True(envelope.Revision > 0);
    }

    [Fact]
    public void ReleasePackagingWorkflow_AndVersionScript_ShouldExist()
    {
        var repoRoot = Path.GetFullPath(Path.Combine(
            AppContext.BaseDirectory,
            "..",
            "..",
            "..",
            "..",
            "..",
            ".."));

        Assert.True(File.Exists(Path.Combine(repoRoot, ".github", "workflows", "ci.yml")));
        Assert.True(File.Exists(Path.Combine(repoRoot, ".github", "workflows", "release.yml")));
        Assert.True(File.Exists(Path.Combine(repoRoot, "tools", "scripts", "set-release-version.ps1")));
        Assert.True(File.Exists(Path.Combine(repoRoot, "tools", "scripts", "stage-webui-assets.ps1")));
        Assert.True(File.Exists(Path.Combine(repoRoot, "tools", "scripts", "verify-linux-packaged-server-smoke.sh")));
    }
}
