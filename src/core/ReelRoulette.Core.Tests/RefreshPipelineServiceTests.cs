using Microsoft.Extensions.Logging.Abstractions;
using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Security.Cryptography;
using System.Reflection;
using ReelRoulette.Core.Library;
using ReelRoulette.Core.Playback;
using ReelRoulette.Server.Contracts;
using ReelRoulette.Server.Hosting;
using ReelRoulette.Server.Services;
using Xunit;

namespace ReelRoulette.Core.Tests;

public sealed partial class RefreshPipelineServiceTests
{
    [Fact]
    public async Task TryStartManual_ShouldRejectOverlapWithConflictSemantics()
    {
        using var scope = new DataFolderScope();
        CatalogSeed.Write(scope.RootPath);

        var state = new ServerStateService();
        var service = CreateService(state, scope.RootPath);

        var first = service.TryStartManual();
        var second = service.TryStartManual();

        Assert.True(first.Accepted);
        Assert.False(second.Accepted);
        Assert.Equal("A refresh is already running.", second.Message);

        await TestWait.ForRefreshToCompleteAsync(service);
    }

    [Fact]
    public async Task ShutdownCancel_ShouldStopManualRunWithoutRecordingAFailure()
    {
        using var scope = new DataFolderScope();
        CatalogSeed.Write(scope.RootPath);

        var service = CreateService(new ServerStateService(), scope.RootPath);
        service.CancelRunsForShutdown();

        var started = service.TryStartManual();
        Assert.True(started.Accepted);

        var final = await TestWait.ForRefreshToStopAsync(service);
        Assert.False(final.IsRunning);
        Assert.False(final.Failed);
        Assert.Null(final.CompletedUtc);
        Assert.False(final.Stages.ThumbnailGeneration.IsComplete);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task ShutdownCancel_DuringAToolCheck_DoesNotRecordTheToolAsMissing(bool ffprobe)
    {
        using var scope = new DataFolderScope();
        var videoPath = Path.Combine(scope.RootPath, "clip.mp4");
        await File.WriteAllBytesAsync(videoPath, [1, 2, 3]);
        // A video with a current probe result has nothing for the probe stage, so the hold lands in the loudness stage's check.
        var clip = new SeedItem("clip", videoPath);
        CatalogSeed.Write(scope.RootPath, items: [ffprobe ? clip : WithCurrentProbe(clip, 3)]);

        var service = CreateService(new ServerStateService(), scope.RootPath);
        var hold = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        service.HoldNextToolCheck(hold.Task);

        var started = service.TryStartManual();
        Assert.True(started.Accepted);
        await service.ToolCheckEntered.WaitAsync(TestWait.Limit);
        service.CancelRunsForShutdown();

        var final = await TestWait.ForRefreshToStopAsync(service);
        Assert.False(final.IsRunning);
        Assert.False(final.Failed);
        Assert.Null(final.CompletedUtc);
        Assert.False(final.FfmpegNotFound);
        Assert.False(final.FfprobeNotFound);
        Assert.False((ffprobe ? final.Stages.VideoProbe : final.Stages.LoudnessScan).IsComplete);
    }

    [Fact]
    public async Task ShutdownCancel_LeavesForcedRescansPending()
    {
        using var scope = new DataFolderScope();
        CatalogSeed.Write(scope.RootPath);

        var service = CreateService(new ServerStateService(), scope.RootPath);
        service.UpdateSettings(new ReelRoulette.Server.Contracts.RefreshSettingsUpdateRequest
        {
            AutoRefreshEnabled = true,
            AutoRefreshIntervalMinutes = 15,
            ForceReprobeVideos = true,
            ForceRescanLoudness = true
        });

        await RunCancelledOneShotAsync(service, "RunProbeStageWithOneShotAsync");
        await RunCancelledOneShotAsync(service, "RunLoudnessStageWithOneShotAsync");
        AssertForcedRescansStillPending(service);

        service.CancelRunsForShutdown();
        Assert.True(service.TryStartManual().Accepted);
        var final = await TestWait.ForRefreshToStopAsync(service);
        Assert.False(final.IsRunning);
        Assert.False(final.Failed);
        Assert.Null(final.CompletedUtc);
        AssertForcedRescansStillPending(service);
    }

    [Fact]
    public async Task SourceChange_DuringARun_CancelsItAndStartsANewRun_KeepingTheRowsItSaved()
    {
        using var scope = new DataFolderScope();
        var sourceDir = await WriteSourceWithAPendingPhotoAsync(scope);
        var state = new ServerStateService();
        var service = CreateService(state, scope.RootPath);
        service.SetMediaToolsAvailable();
        // The fingerprint stage's write is held, after the source stage has added the new photos.
        var hold = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        service.HoldNextFingerprintWrite(hold.Task);

        var canceled = service.TryStartManual();
        Assert.True(canceled.Accepted);
        await service.FingerprintWriteEntered.WaitAsync(TestWait.Limit);
        var databasePath = Path.Combine(scope.RootPath, LibraryCatalogStore.DatabaseFileName);
        var savedRows = CatalogSeed.ReadDatesAdded(databasePath);
        Assert.Equal(3, savedRows.Count);

        service.RestartForSourceChange("a source was added", startWhenIdle: true);
        // A second change while the restart is pending cancels nothing more and starts no second run.
        service.RestartForSourceChange("a source was removed", startWhenIdle: true);
        hold.TrySetResult();

        var final = await TestWait.ForRefreshToCompleteAsync(service);
        Assert.NotEqual(canceled.RunId, final.RunId);
        Assert.False(final.Failed);
        Assert.Equal("manual", final.Trigger);
        // A row the new run added again would have a new id and a later date added.
        Assert.Equal(savedRows, CatalogSeed.ReadDatesAdded(databasePath));
        Assert.Equal(3, LoadCatalog(scope.RootPath).Items.Count(item => item.FullPath.StartsWith(sourceDir, StringComparison.Ordinal)));

        var published = PublishedRefreshStatuses(state);
        Assert.Equal([canceled.RunId, final.RunId], published.Select(status => status.RunId).Distinct());
        var canceledEnd = published.Last(status => status.RunId == canceled.RunId);
        Assert.False(canceledEnd.IsRunning);
        Assert.Null(canceledEnd.CurrentStage);
        Assert.Null(canceledEnd.CompletedUtc);
        Assert.False(canceledEnd.Failed);
        var newRun = published.Where(status => status.RunId == final.RunId).ToList();
        Assert.All(newRun.SkipLast(1), status => Assert.True(status.IsRunning));
        Assert.NotNull(newRun[^1].CompletedUtc);

        var canceledLine = Assert.Single(ReadRefreshRunLogLines(scope.RootPath));
        Assert.Contains("[info]", canceledLine, StringComparison.Ordinal);
        Assert.EndsWith(
            $"Library refresh run={canceled.RunId} canceled: a source was added. A new run starts once it stops.",
            canceledLine,
            StringComparison.Ordinal);
    }

    [Fact]
    public async Task SourceChange_WithNoRun_StartsARunOnlyWhenAskedTo()
    {
        using var scope = new DataFolderScope();
        CatalogSeed.Write(scope.RootPath);
        var state = new ServerStateService();
        var service = CreateService(state, scope.RootPath);

        service.RestartForSourceChange("a source was disabled", startWhenIdle: false);
        Assert.Empty(PublishedRefreshStatuses(state));
        Assert.Null(service.GetStatus().RunId);

        service.RestartForSourceChange("a source was added", startWhenIdle: true);
        var final = await TestWait.ForRefreshToCompleteAsync(service);
        Assert.NotNull(final.RunId);
        Assert.Equal("manual", final.Trigger);
        Assert.False(final.Failed);
        Assert.Empty(ReadRefreshRunLogLines(scope.RootPath));
    }

    [Fact]
    public async Task Shutdown_DuringAPendingRestart_StartsNoNewRun()
    {
        using var scope = new DataFolderScope();
        await WriteSourceWithAPendingPhotoAsync(scope);
        var state = new ServerStateService();
        var service = CreateService(state, scope.RootPath);
        service.SetMediaToolsAvailable();
        var hold = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        service.HoldNextFingerprintWrite(hold.Task);

        var started = service.TryStartManual();
        Assert.True(started.Accepted);
        await service.FingerprintWriteEntered.WaitAsync(TestWait.Limit);
        service.RestartForSourceChange("a source was added", startWhenIdle: false);
        service.CancelRunsForShutdown();
        hold.TrySetResult();

        var final = await TestWait.ForRefreshToStopAsync(service);
        Assert.Equal(started.RunId, final.RunId);
        Assert.False(final.IsRunning);
        Assert.False(final.Failed);
        Assert.Null(final.CompletedUtc);
        Assert.Equal([started.RunId], PublishedRefreshStatuses(state).Select(status => status.RunId).Distinct());
    }

    /// <summary>
    /// A source folder with two photos the library doesn't hold yet and one it holds unhashed, so a refresh adds two
    /// rows in its source stage and then writes a fingerprint in its fingerprint stage. Returns the folder.
    /// </summary>
    private static async Task<string> WriteSourceWithAPendingPhotoAsync(DataFolderScope scope)
    {
        var sourceDir = Path.Combine(scope.RootPath, "source-a");
        var pendingPath = Path.Combine(sourceDir, "pending.png");
        await WriteTinyPngAsync(pendingPath);
        await WriteTinyPngAsync(Path.Combine(sourceDir, "new-a.png"));
        await WriteTinyPngAsync(Path.Combine(sourceDir, "new-b.png"));
        CatalogSeed.Write(
            scope.RootPath,
            sources: [new SeedSource("src-a", sourceDir)],
            items:
            [
                new SeedItem("pending", pendingPath)
                {
                    SourceId = "src-a",
                    RelativePath = "pending.png",
                    FileName = "pending.png",
                    MediaType = 1,
                    FingerprintStatus = 0
                }
            ]);
        return sourceDir;
    }

    [Fact]
    public async Task PipelineRun_ShouldCompleteStagesInDefinedOrder_AndPublishStatusEvents()
    {
        using var scope = new DataFolderScope();
        CatalogSeed.Write(
            scope.RootPath,
            items: [new SeedItem("item-1", "C:\\media\\item-1.mp4")]);

        var state = new ServerStateService();
        var service = CreateService(state, scope.RootPath);

        var response = service.TryStartManual();
        Assert.True(response.Accepted);

        var final = await TestWait.ForRefreshToCompleteAsync(service);
        Assert.False(final.IsRunning);
        Assert.False(final.Failed);
        Assert.Null(final.CurrentStage);
        RefreshStageProgress[] stages =
        [
            final.Stages.SourceRefresh,
            final.Stages.NameSortKeys,
            final.Stages.TmdbMetadata,
            final.Stages.FingerprintScan,
            final.Stages.VideoProbe,
            final.Stages.LoudnessScan,
            final.Stages.ThumbnailGeneration
        ];
        Assert.All(stages, stage => Assert.Equal((true, 100), (stage.IsComplete, stage.Percent)));

        // Each stage becomes the current stage in turn.
        var replay = state.GetReplayAfter(0);
        var stageOrder = replay.Events
            .Select(e => e.Payload)
            .OfType<RefreshStatusChangedPayload>()
            .Select(payload => payload.Snapshot.CurrentStage)
            .OfType<string>()
            .Distinct()
            .ToArray();
        Assert.Equal(
            ["sourceRefresh", "nameSortKeys", "tmdbMetadata", "fingerprintScan", "videoProbe", "loudnessScan", "thumbnailGeneration"],
            stageOrder);
    }

    [Fact]
    public async Task FailedRun_KeepsItsStageAndAPlainError_AndWritesTheExceptionToLastLog()
    {
        using var scope = new DataFolderScope();
        var videoPath = Path.Combine(scope.RootPath, "clip.mp4");
        await File.WriteAllBytesAsync(videoPath, [1, 2, 3]);
        CatalogSeed.Write(scope.RootPath, items: [new SeedItem("clip", videoPath)]);
        var state = new ServerStateService();
        var probes = new VideoProbeService(NullLogger<VideoProbeService>.Instance);
        var service = CreateService(state, scope.RootPath, probes: probes);
        service.SetMediaToolsAvailable();
        probes.SetProbe((_, _) => throw new IOException("Cannot read /media/private/clip.mp4"));

        Assert.True(service.TryStartManual().Accepted);
        var final = await TestWait.ForRefreshToCompleteAsync(service);

        Assert.True(final.Failed);
        Assert.Equal("videoProbe", final.CurrentStage);
        var published = state.GetReplayAfter(0).Events
            .Select(e => e.Payload)
            .OfType<RefreshStatusChangedPayload>()
            .Last()
            .Snapshot;
        Assert.True(published.Failed);
        Assert.Equal("videoProbe", published.CurrentStage);
        Assert.DoesNotContain("/media/private", JsonSerializer.Serialize(published));

        var entry = Assert.Single(TestLog.Entries(scope.RootPath), entry => entry.Lvl == ServerLogLevel.Error);
        Assert.Equal(("EndRefresh", "videoProbe", final.RunId), (entry.Op, (string?)entry.Data!["stage"], (string?)entry.Data["runId"]));
        Assert.Equal("IOException", (string?)entry.Data["error"]!["type"]);
        Assert.DoesNotContain("/media/private", File.ReadAllText(Path.Combine(scope.RootPath, "last.log")));
    }

    [Fact]
    public async Task SourceRefresh_ShouldPersistRemovalOfMissingItem_AndKeepProjectionParity()
    {
        using var scope = new DataFolderScope();
        var sourceDir = Path.Combine(scope.RootPath, "source-a");
        Directory.CreateDirectory(sourceDir);

        var existingPath = Path.Combine(sourceDir, "existing.mp4");
        var missingPath = Path.Combine(sourceDir, "missing.mp4");
        await File.WriteAllTextAsync(existingPath, "existing");

        CatalogSeed.Write(
            scope.RootPath,
            sources: [new SeedSource("src-a", sourceDir)],
            items:
            [
                new SeedItem("item-existing", existingPath)
                {
                    SourceId = "src-a",
                    RelativePath = "existing.mp4",
                    FileName = "existing.mp4"
                },
                new SeedItem("item-missing", missingPath)
                {
                    SourceId = "src-a",
                    RelativePath = "missing.mp4",
                    FileName = "missing.mp4"
                }
            ]);

        var state = new ServerStateService();
        var service = CreateService(state, scope.RootPath);
        Assert.True(service.TryStartManual().Accepted);
        var final = await TestWait.ForRefreshToCompleteAsync(service);

        var itemList = LoadCatalog(scope.RootPath).Items;
        var kept = Assert.Single(itemList);
        Assert.Equal("item-existing", kept.Id);
        Assert.Equal(existingPath, kept.FullPath);
        Assert.DoesNotContain(itemList, item => string.Equals(item.Id, "item-missing", StringComparison.OrdinalIgnoreCase));

        Assert.Equal(
            (1, 1, 0, 1, 0, 0, 0),
            (final.Stages.SourceRefresh.Source, final.Stages.SourceRefresh.SourceCount, final.Stages.SourceRefresh.Added,
                final.Stages.SourceRefresh.Removed, final.Stages.SourceRefresh.Renamed, final.Stages.SourceRefresh.Moved,
                final.Stages.SourceRefresh.Unmatched));
        Assert.Empty(ReadKeptSourceLogLines(scope.RootPath));
        Assert.Empty(final.KeptSources);
    }

    [Fact]
    public async Task SourceRefresh_PublishesOneItemsRemoved_NamingEveryItemItRemoved_AndNoneWhenItRemovesNothing()
    {
        using var scope = new DataFolderScope();
        var sourceDir = Path.Combine(scope.RootPath, "source-a");
        Directory.CreateDirectory(sourceDir);
        var existingPath = Path.Combine(sourceDir, "existing.mp4");
        var photoPath = Path.Combine(sourceDir, "photo.png");
        await File.WriteAllTextAsync(existingPath, "existing");
        await File.WriteAllTextAsync(photoPath, "photo");

        // The source takes only videos, so the photo, whose file is there, leaves, and so does the video whose file is gone.
        CatalogSeed.Write(
            scope.RootPath,
            sources: [new SeedSource("src-a", sourceDir, MediaTypes: SourceMediaTypes.Videos)],
            items:
            [
                new SeedItem("item-existing", existingPath) { SourceId = "src-a", RelativePath = "existing.mp4", FileName = "existing.mp4" },
                new SeedItem("item-missing", Path.Combine(sourceDir, "missing.mp4")) { SourceId = "src-a", RelativePath = "missing.mp4", FileName = "missing.mp4" },
                new SeedItem("item-photo", photoPath) { SourceId = "src-a", RelativePath = "photo.png", FileName = "photo.png", MediaType = 1 }
            ]);

        var state = new ServerStateService();
        var service = CreateService(state, scope.RootPath);
        Assert.True(service.TryStartManual().Accepted);
        await TestWait.ForRefreshToCompleteAsync(service);

        var removed = Assert.Single(state.GetReplayAfter(0).Events, envelope => envelope.EventType == "itemsRemoved");
        var payload = Assert.IsType<ItemsRemovedPayload>(removed.Payload);
        Assert.Equal(["item-missing", "item-photo"], payload.ItemIds.Order(StringComparer.Ordinal));
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(payload), "ItemsRemovedPayload");

        // A refresh that removes nothing publishes none.
        var revision = state.GetCurrentRevision();
        Assert.True(service.TryStartManual().Accepted);
        await TestWait.ForRefreshToCompleteAsync(service);
        Assert.DoesNotContain(state.GetReplayAfter(revision).Events, envelope => envelope.EventType == "itemsRemoved");
    }

    [Fact]
    public async Task SourceRefresh_AddsM4vAndWebmFilesAsVideos()
    {
        using var scope = new DataFolderScope();
        var sourceDir = Path.Combine(scope.RootPath, "source-a");
        Directory.CreateDirectory(sourceDir);

        var existingPath = Path.Combine(sourceDir, "existing.mp4");
        await File.WriteAllTextAsync(existingPath, "existing");
        await File.WriteAllTextAsync(Path.Combine(sourceDir, "phone.m4v"), "phone");
        await File.WriteAllTextAsync(Path.Combine(sourceDir, "web.WEBM"), "web");

        CatalogSeed.Write(
            scope.RootPath,
            sources: [new SeedSource("src-a", sourceDir)],
            items:
            [
                new SeedItem("item-existing", existingPath)
                {
                    SourceId = "src-a",
                    RelativePath = "existing.mp4",
                    FileName = "existing.mp4"
                }
            ]);

        var service = CreateService(new ServerStateService(), scope.RootPath);
        Assert.True(service.TryStartManual().Accepted);
        await TestWait.ForRefreshToCompleteAsync(service);

        var added = LoadCatalog(scope.RootPath).Items
            .Select(item => $"{item.FileName} mediaType={item.MediaType}")
            .Order(StringComparer.Ordinal);
        Assert.Equal(["existing.mp4 mediaType=0", "phone.m4v mediaType=0", "web.WEBM mediaType=0"], added);
    }

    // Every file one refresh adds shares the time its source stage started, so the date added sort orders them by name.
    [Fact]
    public async Task SourceRefresh_GivesTheFilesItAddsItsStartAsTheirDateAdded_AndKeepsTheDateOfAFileItHolds()
    {
        using var scope = new DataFolderScope();
        var sourceDir = Path.Combine(scope.RootPath, "source-a");
        Directory.CreateDirectory(sourceDir);

        var existingPath = Path.Combine(sourceDir, "existing.mp4");
        await File.WriteAllTextAsync(existingPath, "existing");
        await File.WriteAllTextAsync(Path.Combine(sourceDir, "new-a.mp4"), "new a");
        await File.WriteAllTextAsync(Path.Combine(sourceDir, "new-b.mp4"), "new b");
        var existingAdded = new DateTime(2020, 1, 2, 3, 4, 5, DateTimeKind.Utc);

        CatalogSeed.Write(
            scope.RootPath,
            sources: [new SeedSource("src-a", sourceDir)],
            items:
            [
                new SeedItem("item-existing", existingPath)
                {
                    SourceId = "src-a",
                    RelativePath = "existing.mp4",
                    FileName = "existing.mp4",
                    DateAddedUtc = existingAdded
                }
            ]);

        var service = CreateService(new ServerStateService(), scope.RootPath);
        var before = DateTime.UtcNow;
        Assert.True(service.TryStartManual().Accepted);
        await TestWait.ForRefreshToCompleteAsync(service);
        var after = DateTime.UtcNow;

        var dates = CatalogSeed.ReadDatesAdded(Path.Combine(scope.RootPath, LibraryCatalogStore.DatabaseFileName));
        Assert.Equal(existingAdded, dates["item-existing"]);
        var added = LoadCatalog(scope.RootPath).Items
            .Where(item => item.FileName.StartsWith("new-", StringComparison.Ordinal))
            .Select(item => dates[item.Id])
            .ToList();
        Assert.Equal(2, added.Count);
        var addedUtc = Assert.Single(added.Distinct());
        Assert.NotNull(addedUtc);
        Assert.InRange(addedUtc.Value, before, after);
    }

    [Fact]
    public async Task SourceRefresh_KeepsItemsOfARootThatListsNoMediaFiles()
    {
        using var scope = new DataFolderScope();
        var emptyDir = Path.Combine(scope.RootPath, "unmounted");
        var sourceDir = Path.Combine(scope.RootPath, "source-a");
        Directory.CreateDirectory(emptyDir);
        Directory.CreateDirectory(sourceDir);

        var existingPath = Path.Combine(sourceDir, "existing.mp4");
        await File.WriteAllTextAsync(existingPath, "existing");
        var lastPlayed = new DateTime(2026, 10, 1, 12, 0, 0, DateTimeKind.Utc);

        SeedItem KeptItem(string id, string fileName) => new(id, Path.Combine(emptyDir, fileName))
        {
            SourceId = "src-empty",
            RelativePath = fileName,
            FileName = fileName,
            IsFavorite = true,
            PlayCount = 3,
            LastPlayedUtc = lastPlayed,
            Tags = ["Keep"]
        };

        CatalogSeed.Write(
            scope.RootPath,
            sources: [new SeedSource("src-empty", emptyDir), new SeedSource("src-a", sourceDir)],
            items:
            [
                KeptItem("item-kept-1", "one.mp4"),
                KeptItem("item-kept-2", "two.mp4"),
                new SeedItem("item-existing", existingPath)
                {
                    SourceId = "src-a",
                    RelativePath = "existing.mp4",
                    FileName = "existing.mp4"
                },
                new SeedItem("item-missing", Path.Combine(sourceDir, "missing.mp4"))
                {
                    SourceId = "src-a",
                    RelativePath = "missing.mp4",
                    FileName = "missing.mp4"
                }
            ],
            tags: [new SeedTag("Keep")]);

        var state = new ServerStateService();
        var service = CreateService(state, scope.RootPath);
        Assert.True(service.TryStartManual().Accepted);
        var final = await TestWait.ForRefreshToCompleteAsync(service);

        var catalog = LoadCatalog(scope.RootPath);
        var itemList = catalog.Items;
        Assert.Equal(
            ["item-existing", "item-kept-1", "item-kept-2"],
            itemList.Select(item => item.Id).Order(StringComparer.Ordinal));
        foreach (var kept in itemList.Where(item => item.SourceId == "src-empty"))
        {
            Assert.True(kept.IsFavorite);
            Assert.Equal(3, kept.PlayCount);
            Assert.Equal(lastPlayed, kept.LastPlayedUtc);
            Assert.Contains("Keep", catalog.TagNames(kept));
        }

        Assert.Equal(1, final.Stages.SourceRefresh.Removed);

        var warning = Assert.Single(ReadKeptSourceLogLines(scope.RootPath));
        Assert.Contains("[server] [warn]", warning);
        Assert.Contains("id=src-empty ", warning);
        Assert.Contains("2 items", warning);

        // The status and its event list the kept source by id with its item count, and never its folder, since the
        // event goes to every client.
        var keptSource = Assert.Single(final.KeptSources);
        Assert.Equal(("src-empty", 2), (keptSource.SourceId, keptSource.ItemCount));
        var published = state.GetReplayAfter(0).Events
            .Select(envelope => envelope.Payload)
            .OfType<RefreshStatusChangedPayload>()
            .Last();
        Assert.Equal(("src-empty", 2), (Assert.Single(published.Snapshot.KeptSources).SourceId, published.Snapshot.KeptSources[0].ItemCount));
        Assert.DoesNotContain(emptyDir, JsonSerializer.Serialize(published.Snapshot));
        AssertMatchesRefreshStatusSchema(published.Snapshot);

        // The next run starts its own list, so a folder that lists files again is no longer kept.
        await File.WriteAllTextAsync(Path.Combine(emptyDir, "one.mp4"), "one");
        Assert.True(service.TryStartManual().Accepted);
        var next = await TestWait.ForRefreshToCompleteAsync(service);
        Assert.NotEqual(final.RunId, next.RunId);
        Assert.Empty(next.KeptSources);
    }

    [Fact]
    public async Task LoudnessStage_ShouldPreserveExistingValues_AndNotInventMissingValues()
    {
        using var scope = new DataFolderScope();
        CatalogSeed.Write(
            scope.RootPath,
            items:
            [
                new SeedItem("has-loudness", "C:\\media\\has-loudness.mp4")
                {
                    IntegratedLoudness = -14.2,
                    HasAudio = true,
                    PeakDb = -0.5
                },
                new SeedItem("needs-loudness", "C:\\media\\needs-loudness.mp4")
            ]);

        var service = CreateService(new ServerStateService(), scope.RootPath);
        Assert.True(service.TryStartManual().Accepted);
        await TestWait.ForRefreshToCompleteAsync(service);

        var items = LoadCatalog(scope.RootPath).Items;
        var hasLoudness = items.Single(i => i.Id == "has-loudness");
        var needsLoudness = items.Single(i => i.Id == "needs-loudness");

        Assert.Equal(-14.2, hasLoudness.IntegratedLoudness);
        Assert.Equal(-0.5, hasLoudness.PeakDb);
        Assert.Null(needsLoudness.IntegratedLoudness);
        Assert.Null(needsLoudness.PeakDb);
    }

    [Fact]
    public async Task LoudnessStage_StoresTheMeasuredPeak_AndNoPeakWhereNoneWasMeasured()
    {
        using var scope = new DataFolderScope();
        CatalogSeed.Write(
            scope.RootPath,
            items:
            [
                ExistingVideo(scope, "measured") with { HasAudio = true, IntegratedLoudness = -20.0, PeakDb = -5.0, LoudnessAnalysisVersion = 1 },
                ExistingVideo(scope, "no-peak") with { HasAudio = true, IntegratedLoudness = -30.0, PeakDb = -5.0, LoudnessAnalysisVersion = 1 },
                ExistingVideo(scope, "no-audio")
            ]);
        var service = CreateService(new ServerStateService(), scope.RootPath);
        service.SetMediaToolsAvailable();
        service.SetLoudnessAnalyzer((path, _, _) => Path.GetFileNameWithoutExtension(path) switch
        {
            "measured" => Measured(-20.0, -1.5),
            "no-peak" => Measured(-30.0, null),
            _ => Task.FromResult<RefreshPipelineService.FileLoudnessInfo?>(new RefreshPipelineService.FileLoudnessInfo { HasAudio = false })
        });

        await InvokeLoudnessStageAsync(service);

        var measured = RefreshItem(scope.RootPath, "measured");
        Assert.Equal((true, -20.0, -1.5), (measured.HasAudio, measured.IntegratedLoudness, measured.PeakDb));
        var noPeak = RefreshItem(scope.RootPath, "no-peak");
        Assert.Equal((true, -30.0, (double?)null), (noPeak.HasAudio, noPeak.IntegratedLoudness, noPeak.PeakDb));
        var noAudio = RefreshItem(scope.RootPath, "no-audio");
        Assert.Equal((false, (double?)null, (double?)null), (noAudio.HasAudio, noAudio.IntegratedLoudness, noAudio.PeakDb));
        Assert.All(new[] { measured, noPeak, noAudio }, item => Assert.Equal(LibraryCatalogStore.LoudnessAnalysisVersion, item.LoudnessAnalysisVersion));
        // The two changed peaks count as changes, and the first scan of the video without audio doesn't.
        AssertScanCounts(service.GetStatus().Stages.LoudnessScan, processed: 3, total: 3, changed: 2, failed: 0);
    }

    // Counted as audio, the digitally silent track would move the baseline, the 75th percentile, to -30.
    [Fact]
    public async Task LoudnessStage_StoresADigitallySilentTrackAsNoAudio_AndAFaintOneAsAudio_ForEveryReader()
    {
        using var scope = new DataFolderScope();
        CatalogSeed.Write(
            scope.RootPath,
            sources: [new SeedSource("on", scope.RootPath)],
            items: new[] { "silent", "faint", "loud", "quiet" }.Select(id => ExistingVideo(scope, id) with { SourceId = "on" }));
        var service = CreateService(new ServerStateService(), scope.RootPath);
        service.SetMediaToolsAvailable();
        service.SetLoudnessAnalyzer((path, _, _) => Task.FromResult(RefreshPipelineService.ParseLoudnessFromFfmpegOutput(
            Path.GetFileNameWithoutExtension(path) switch
            {
                "silent" => Ebur128Output("-70.0", "    Peak:       -inf dBFS"),
                "faint" => Ebur128Output("-70.0", "    Peak:      -80.3 dBFS"),
                "loud" => Ebur128Output("-20.0", "    Peak:       -1.5 dBFS"),
                _ => Ebur128Output("-30.0", "    Peak:       -9.0 dBFS")
            })));

        await InvokeLoudnessStageAsync(service);

        AssertScanCounts(service.GetStatus().Stages.LoudnessScan, processed: 4, total: 4, changed: 0, failed: 0);
        Assert.Equal(
            [
                "with audio: faint, loud, quiet",
                "without audio: silent",
                "videos with audio=3 without audio=1",
                "baseline=-20",
                "silent hasAudio=false loudness=none peak=none",
                "faint hasAudio=true loudness=-70 peak=-80.3"
            ],
            LibraryListQueryTests.DescribeAudioReads(scope.RootPath, "silent", "faint"));
    }

    [Fact]
    public async Task LoudnessStage_RecordsTheAnalysisVersion_WhenTheResultChangesNothing()
    {
        using var scope = new DataFolderScope();
        CatalogSeed.Write(
            scope.RootPath,
            items: [ExistingVideo(scope, "same") with { HasAudio = true, IntegratedLoudness = -20.0, PeakDb = -1.5, LoudnessAnalysisVersion = 1 }]);
        var service = CreateService(new ServerStateService(), scope.RootPath);
        service.SetMediaToolsAvailable();
        service.SetLoudnessAnalyzer((_, _, _) => Measured(-20.04, -1.46));

        await InvokeLoudnessStageAsync(service);

        var same = RefreshItem(scope.RootPath, "same");
        Assert.Equal((-20.0, -1.5), (same.IntegratedLoudness, same.PeakDb));
        Assert.Equal(LibraryCatalogStore.LoudnessAnalysisVersion, same.LoudnessAnalysisVersion);
        AssertScanCounts(service.GetStatus().Stages.LoudnessScan, processed: 1, total: 1, changed: 0, failed: 0);
    }

    [Fact]
    public async Task LoudnessStage_KeepsTheStoredValues_WhenAScanFails_AndScansTheVideoAgainNextRefresh()
    {
        using var scope = new DataFolderScope();
        CatalogSeed.Write(
            scope.RootPath,
            items:
            [
                ExistingVideo(scope, "older") with { HasAudio = true, IntegratedLoudness = -20.0, LoudnessAnalysisVersion = 1 },
                ExistingVideo(scope, "current") with { HasAudio = true, IntegratedLoudness = -18.0, PeakDb = -1.0 }
            ]);
        var service = CreateService(new ServerStateService(), scope.RootPath);
        service.SetMediaToolsAvailable();
        service.SetLoudnessAnalyzer((_, _, _) => Task.FromResult<RefreshPipelineService.FileLoudnessInfo?>(new RefreshPipelineService.FileLoudnessInfo
        {
            HasAudio = true,
            IsError = true,
            ErrorMessage = "Loudness analysis timed out while running ffmpeg."
        }));

        await InvokeLoudnessStageAsync(service, forceFullRescan: true);

        var older = RefreshItem(scope.RootPath, "older");
        Assert.Equal((-20.0, (double?)null, 1), (older.IntegratedLoudness, older.PeakDb, older.LoudnessAnalysisVersion));
        var current = RefreshItem(scope.RootPath, "current");
        Assert.Equal((-18.0, -1.0, LibraryCatalogStore.LoudnessAnalysisVersion), (current.IntegratedLoudness, current.PeakDb, current.LoudnessAnalysisVersion));
        Assert.All(new[] { older, current }, item => Assert.Equal("Loudness analysis timed out while running ffmpeg.", item.LoudnessError));

        var scanned = new List<string>();
        service.SetLoudnessAnalyzer((path, _, _) =>
        {
            lock (scanned)
            {
                scanned.Add(Path.GetFileNameWithoutExtension(path));
            }

            return Measured(-19.0, -1.2);
        });

        await InvokeLoudnessStageAsync(service);

        Assert.Equal(["current", "older"], scanned.Order());
        Assert.All(
            new[] { RefreshItem(scope.RootPath, "older"), RefreshItem(scope.RootPath, "current") },
            item => Assert.Equal((-19.0, -1.2, (string?)null), (item.IntegratedLoudness, item.PeakDb, item.LoudnessError)));
    }

    [Fact]
    public async Task LoudnessStage_ScansVideosWithAudioFromAnOlderAnalysis_AndNoVideoWithoutAudio()
    {
        using var scope = new DataFolderScope();
        CatalogSeed.Write(
            scope.RootPath,
            items:
            [
                ExistingVideo(scope, "older-with-audio") with { HasAudio = true, IntegratedLoudness = -20.0, LoudnessAnalysisVersion = 1 },
                ExistingVideo(scope, "older-without-audio") with { HasAudio = false, LoudnessAnalysisVersion = 1 },
                ExistingVideo(scope, "current-with-audio") with { HasAudio = true, IntegratedLoudness = -18.0, PeakDb = -1.0 },
                ExistingVideo(scope, "photo") with { MediaType = 1, LoudnessAnalysisVersion = 0 },
                ExistingVideo(scope, "never-scanned") with { LoudnessAnalysisVersion = 0 }
            ]);
        var service = CreateService(new ServerStateService(), scope.RootPath);
        service.SetMediaToolsAvailable();
        var scanned = new List<string>();
        service.SetLoudnessAnalyzer((path, _, _) =>
        {
            lock (scanned)
            {
                scanned.Add(Path.GetFileNameWithoutExtension(path));
            }

            return Measured(-20.0, -1.0);
        });

        await InvokeLoudnessStageAsync(service);

        Assert.Equal(["never-scanned", "older-with-audio"], scanned.Order());
    }

    [Fact]
    public async Task LoudnessStage_ScansOneVideoAtATime()
    {
        using var scope = new DataFolderScope();
        CatalogSeed.Write(scope.RootPath, items: Enumerable.Range(0, 6).Select(i => ExistingVideo(scope, $"video-{i}")).ToArray());
        var service = CreateService(new ServerStateService(), scope.RootPath);
        service.SetMediaToolsAvailable();
        var running = 0;
        var mostAtOnce = 0;
        var scans = 0;
        service.SetLoudnessAnalyzer(async (_, _, _) =>
        {
            var now = Interlocked.Increment(ref running);
            InterlockedMax(ref mostAtOnce, now);
            Interlocked.Increment(ref scans);
            await Task.Delay(30);
            Interlocked.Decrement(ref running);
            return await Measured(-20.0, -1.0);
        });

        await InvokeLoudnessStageAsync(service);

        Assert.Equal(6, scans);
        Assert.Equal(1, mostAtOnce);
    }

    [Fact]
    public async Task LoudnessStage_StoresTheTruePeak_FfmpegMeasures()
    {
        using var scope = new DataFolderScope();
        // A 12 kHz tone sampled at 48 kHz, a quarter turn out of step, peaks between its samples: its samples reach
        // 0.9 × 0.707 (-3.9 dBFS), and the true peak is near 0.9 (-0.9 dBTP), which ffmpeg reads as about -0.3.
        var tonePath = Path.Combine(scope.RootPath, "tone.wav");
        MediaRun.Ffmpeg("-f", "lavfi", "-i", "aevalsrc=0.9*sin(2*PI*12000*t+PI/4):s=48000:d=3", "-c:a", "pcm_f32le", tonePath);

        CatalogSeed.Write(scope.RootPath, items: [new SeedItem("tone", tonePath)]);
        var service = CreateService(new ServerStateService(), scope.RootPath);

        await InvokeLoudnessStageAsync(service);

        var tone = RefreshItem(scope.RootPath, "tone");
        Assert.True(tone.HasAudio);
        Assert.NotNull(tone.IntegratedLoudness);
        Assert.InRange(tone.PeakDb!.Value, -2.0, 0.5);
    }

    [Fact]
    public async Task ThumbnailStage_ShouldRegenerateWhenSourceRevisionChanges()
    {
        using var scope = new DataFolderScope();
        var mediaPath = Path.Combine(scope.RootPath, "thumb-source.png");
        await WriteTinyPngAsync(mediaPath);
        CatalogSeed.Write(
            scope.RootPath,
            items:
            [
                new SeedItem("thumb-1", mediaPath)
                {
                    MediaType = 1,
                    Fingerprint = "fp-a"
                }
            ]);

        var service = CreateService(new ServerStateService(), scope.RootPath);
        Assert.True(service.TryStartManual().Accepted);
        await TestWait.ForRefreshToCompleteAsync(service);

        var thumbPath = service.GetThumbnailPath("thumb-1");
        Assert.True(File.Exists(thumbPath));
        Assert.True(new FileInfo(thumbPath).Length > 0);
        var firstWrite = File.GetLastWriteTimeUtc(thumbPath);

        await Task.Delay(20);
        var catalog = CatalogOpen.Open(scope.RootPath);
        Assert.True(catalog.Session!.SetFingerprint("thumb-1", "fp-b", "SHA-256", 1, 1, DateTime.UtcNow));

        Assert.True(service.TryStartManual().Accepted);
        var completed = await TestWait.ForRefreshToCompleteAsync(service);

        var secondWrite = File.GetLastWriteTimeUtc(thumbPath);
        Assert.True(secondWrite > firstWrite);
        Assert.Equal(0, completed.Stages.ThumbnailGeneration.Failed);
    }

    [Fact]
    public async Task ThumbnailStage_ShouldReuseWhenRevisionUnchanged()
    {
        using var scope = new DataFolderScope();
        var mediaPath = Path.Combine(scope.RootPath, "thumb-source-reuse.png");
        await WriteTinyPngAsync(mediaPath);
        CatalogSeed.Write(
            scope.RootPath,
            items:
            [
                new SeedItem("thumb-reuse-1", mediaPath)
                {
                    MediaType = 1,
                    Fingerprint = "fp-reuse-a"
                }
            ]);

        var service = CreateService(new ServerStateService(), scope.RootPath);
        Assert.True(service.TryStartManual().Accepted);
        await TestWait.ForRefreshToCompleteAsync(service);
        var thumbPath = service.GetThumbnailPath("thumb-reuse-1");
        Assert.True(File.Exists(thumbPath));
        var firstWrite = File.GetLastWriteTimeUtc(thumbPath);

        await Task.Delay(20);
        Assert.True(service.TryStartManual().Accepted);
        var completed = await TestWait.ForRefreshToCompleteAsync(service);
        var secondWrite = File.GetLastWriteTimeUtc(thumbPath);
        Assert.Equal(firstWrite, secondWrite);
        Assert.Equal(0, completed.Stages.ThumbnailGeneration.Failed);
    }

    [Fact]
    public void EnrichListedItems_UsesRowDimensionsAndJpegExistence()
    {
        using var scope = new DataFolderScope();
        var thumbsDir = Path.Combine(scope.RootPath, "thumbnails");
        Directory.CreateDirectory(thumbsDir);
        File.WriteAllBytes(Path.Combine(thumbsDir, "item-1.jpg"), TinyPngBytes);

        var service = CreateService(new ServerStateService(), scope.RootPath);
        var items = new JsonArray
        {
            new JsonObject
            {
                ["id"] = "item-1",
                ["fileName"] = "a.mp4",
                ["thumbnailWidth"] = 480,
                ["thumbnailHeight"] = 270
            },
            new JsonObject { ["id"] = "item-2", ["fileName"] = "b.mp4", ["thumbnailWidth"] = 0, ["thumbnailHeight"] = 0 }
        };

        service.EnrichListedItems(items);
        var item1 = items[0]!.AsObject();
        Assert.True(item1["hasThumbnail"]!.GetValue<bool>());
        Assert.Equal(480, item1["thumbnailWidth"]!.GetValue<int>());
        Assert.Equal(270, item1["thumbnailHeight"]!.GetValue<int>());

        var item2 = items[1]!.AsObject();
        Assert.False(item2["hasThumbnail"]!.GetValue<bool>());
        Assert.Null(item2["thumbnailVersion"]);
        Assert.Null(item2["thumbnailWidth"]);
        Assert.Null(item2["thumbnailHeight"]);
    }

    [Fact]
    public async Task ThumbnailStage_ShouldWriteRowMetadata()
    {
        using var scope = new DataFolderScope();
        var mediaPath = Path.Combine(scope.RootPath, "thumb-source-metadata.png");
        await WriteTinyPngAsync(mediaPath);
        CatalogSeed.Write(
            scope.RootPath,
            items:
            [
                new SeedItem("thumb-meta-1", mediaPath)
                {
                    MediaType = 1,
                    Fingerprint = "fp-meta-a"
                }
            ]);

        var host = LibraryCatalogHost.Open(scope.RootPath);
        var service = CreateService(new ServerStateService(), scope.RootPath, host);
        Assert.True(service.TryStartManual().Accepted);
        await TestWait.ForRefreshToCompleteAsync(service);

        var stored = Assert.Single(host.Session.ReadRefreshItems());
        Assert.StartsWith("fp-meta-a|", stored.ThumbnailRevision, StringComparison.Ordinal);
        Assert.True(stored.ThumbnailWidth is > 0);
        Assert.True(stored.ThumbnailHeight is > 0);
        Assert.All(
            Directory.GetFiles(Path.Combine(scope.RootPath, "thumbnails")),
            path => Assert.Equal(".jpg", Path.GetExtension(path)));
    }

    [Fact]
    public async Task ThumbnailStage_ShouldBackfillMissingDimensions()
    {
        using var scope = new DataFolderScope();
        var mediaPath = Path.Combine(scope.RootPath, "thumb-source-backfill.png");
        await WriteTinyPngAsync(mediaPath);
        CatalogSeed.Write(
            scope.RootPath,
            items:
            [
                new SeedItem("thumb-backfill-1", mediaPath)
                {
                    MediaType = 1,
                    Fingerprint = "fp-backfill-a"
                }
            ]);

        var host = LibraryCatalogHost.Open(scope.RootPath);
        var service = CreateService(new ServerStateService(), scope.RootPath, host);
        Assert.True(service.TryStartManual().Accepted);
        await TestWait.ForRefreshToCompleteAsync(service);

        var stored = Assert.Single(host.Session.ReadRefreshItems());
        Assert.True(host.Session.SetThumbnail(stored.Id, stored.ThumbnailRevision, null, null));

        Assert.True(service.TryStartManual().Accepted);
        await TestWait.ForRefreshToCompleteAsync(service);

        var filled = Assert.Single(host.Session.ReadRefreshItems());
        Assert.Equal(stored.ThumbnailRevision, filled.ThumbnailRevision);
        Assert.True(filled.ThumbnailWidth is > 0);
        Assert.True(filled.ThumbnailHeight is > 0);
    }

    [Fact]
    public void UpdateSettings_ShouldClampToAllowedInterval()
    {
        using var scope = new DataFolderScope();
        var service = CreateService(new ServerStateService(), scope.RootPath);

        var updated = service.UpdateSettings(new ReelRoulette.Server.Contracts.RefreshSettingsUpdateRequest
        {
            AutoRefreshEnabled = true,
            AutoRefreshIntervalMinutes = 2
        });

        Assert.Equal(5, updated.AutoRefreshIntervalMinutes);
    }

    [Fact]
    public void RefreshSettingsRoute_SchedulesTheNextRunFromTheNewInterval()
    {
        using var scope = new DataFolderScope();
        var options = new ServerRuntimeOptions { AutoRefreshEnabled = false, AutoRefreshIntervalMinutes = 15 };
        var coreSettings = new CoreSettingsService(options, TestLog.Logger<CoreSettingsService>(scope.RootPath), scope.RootPath);
        var service = NewService(
            new ServerStateService(),
            new Microsoft.Extensions.Logging.Abstractions.NullLogger<RefreshPipelineService>(),
            coreSettings,
            scope.RootPath);

        var before = DateTimeOffset.UtcNow;
        ServerHostComposition.UpdateRefreshSettings(
            new RefreshSettingsUpdateRequest { AutoRefreshEnabled = true, AutoRefreshIntervalMinutes = 120 },
            service);

        Assert.True(coreSettings.GetRefreshSettings().AutoRefreshEnabled);
        Assert.InRange(service.NextAutoRunUtc, before.AddMinutes(120), DateTimeOffset.UtcNow.AddMinutes(120));
    }

    [Fact]
    public async Task ProbeForceRescan_ShouldBeOneShot_AndShowForcedHint()
    {
        using var scope = new DataFolderScope();
        CatalogSeed.Write(
            scope.RootPath,
            items:
            [
                new SeedItem("duration-1", Path.Combine(scope.RootPath, "missing-duration.mp4"))
                {
                    Duration = TimeSpan.FromSeconds(3)
                }
            ]);

        var state = new ServerStateService();
        var logger = new Microsoft.Extensions.Logging.Abstractions.NullLogger<RefreshPipelineService>();
        var options = new ServerRuntimeOptions
        {
            AutoRefreshEnabled = true,
            AutoRefreshIntervalMinutes = 15,
            ForceReprobeVideos = true,
            ForceRescanLoudness = false
        };
        var coreSettings = new CoreSettingsService(options, TestLog.Logger<CoreSettingsService>(scope.RootPath), scope.RootPath);
        var service = NewService(state, logger, coreSettings, scope.RootPath);
        service.SetMediaToolsAvailable();

        Assert.True(service.TryStartManual().Accepted);
        var completed = await TestWait.ForRefreshToCompleteAsync(service);

        // A forced rescan counts the video that has a duration too.
        Assert.True(completed.Stages.VideoProbe.Forced);
        AssertScanCounts(completed.Stages.VideoProbe, processed: 1, total: 1, changed: 0, failed: 0);
        Assert.False(completed.Stages.LoudnessScan.Forced);
        var settingsAfterRun = coreSettings.GetRefreshSettings();
        Assert.False(settingsAfterRun.ForceReprobeVideos);
        Assert.False(settingsAfterRun.ForceRescanLoudness);
    }

    [Theory]
    [InlineData("RunProbeStageAsync", "videoProbe")]
    [InlineData("RunLoudnessStageAsync", "loudnessScan")]
    public async Task ScanStage_PublishesItsStart_OneProgressEventPerInterval_AndItsCompletion(string methodName, string stage)
    {
        using var scope = new DataFolderScope();
        var items = Enumerable.Range(0, 200)
            .Select(i => new SeedItem($"scan-{i}", Path.Combine(scope.RootPath, $"missing-{i}.mp4")))
            .ToArray();
        CatalogSeed.Write(scope.RootPath, items: items);

        var state = new ServerStateService();
        var service = CreateService(state, scope.RootPath);
        var frozen = DateTimeOffset.UtcNow;
        service.SetProgressClock(() => frozen);
        service.SetMediaToolsAvailable();
        using var subscription = new CancellationTokenSource();
        var reader = state.Subscribe(subscription.Token);

        var method = typeof(RefreshPipelineService).GetMethod(methodName, BindingFlags.NonPublic | BindingFlags.Instance);
        Assert.NotNull(method);
        await (Task)method!.Invoke(service, [CancellationToken.None, false])!;

        var stageEvents = new List<RefreshMediaScanStage>();
        while (reader.TryRead(out var envelope))
        {
            if (envelope.EventType == "refreshStatusChanged" &&
                envelope.Payload is RefreshStatusChangedPayload payload)
            {
                stageEvents.Add(Assert.IsType<RefreshMediaScanStage>(StageNamed(payload.Snapshot.Stages, stage)));
            }
        }

        Assert.Equal(3, stageEvents.Count);
        Assert.Equal(0, stageEvents[0].Percent);
        Assert.False(stageEvents[0].IsComplete);
        Assert.False(stageEvents[1].IsComplete);
        Assert.True(stageEvents[2].IsComplete);
        // A video missing on disk is skipped without counting it as failed.
        AssertScanCounts(stageEvents[2], processed: 200, total: 200, changed: 0, failed: 0);
    }

    [Fact]
    public async Task SourceStage_CountsEachEnabledSource_ItsRenamesAndUnmatchedFiles_AndTheNewFilesItFingerprints()
    {
        using var scope = new DataFolderScope();
        var rootA = Path.Combine(scope.RootPath, "a");
        var rootB = Path.Combine(scope.RootPath, "b");
        var rootOff = Path.Combine(scope.RootPath, "off");
        Directory.CreateDirectory(rootA);
        Directory.CreateDirectory(rootB);
        Directory.CreateDirectory(rootOff);

        // In a, a file renamed on disk; in b, a missing file whose same-sized new neighbor has other content, and a
        // missing file that no new file could be.
        var oldName = Path.Combine(rootA, "clip.mp4");
        await File.WriteAllTextAsync(oldName, "renamed-content");
        var renamedFingerprint = ComputeSha256(oldName);
        File.Move(oldName, Path.Combine(rootA, "renamed.mp4"));
        var gonePath = Path.Combine(rootB, "gone.mp4");
        await File.WriteAllTextAsync(gonePath, "gone-content");
        var goneFingerprint = ComputeSha256(gonePath);
        File.Delete(gonePath);
        await File.WriteAllTextAsync(Path.Combine(rootB, "other.mp4"), "othr-content");

        CatalogSeed.Write(
            scope.RootPath,
            sources: [new SeedSource("src-a", rootA), new SeedSource("src-b", rootB), new SeedSource("src-off", rootOff, IsEnabled: false)],
            items:
            [
                new SeedItem("renamed", oldName)
                {
                    SourceId = "src-a", RelativePath = "clip.mp4", FileName = "clip.mp4",
                    Fingerprint = renamedFingerprint, FingerprintStatus = 1, FileSizeBytes = "renamed-content".Length
                },
                new SeedItem("gone", gonePath)
                {
                    SourceId = "src-b", RelativePath = "gone.mp4", FileName = "gone.mp4",
                    Fingerprint = goneFingerprint, FingerprintStatus = 1, FileSizeBytes = "gone-content".Length
                },
                new SeedItem("deleted", Path.Combine(rootB, "deleted.mp4"))
                {
                    SourceId = "src-b", RelativePath = "deleted.mp4", FileName = "deleted.mp4",
                    Fingerprint = new string('0', 64), FingerprintStatus = 1, FileSizeBytes = 1
                }
            ]);

        var state = new ServerStateService();
        var service = CreateService(state, scope.RootPath);
        var now = DateTimeOffset.UtcNow;
        service.SetProgressClock(() => now);
        Assert.True(service.TryStartManual().Accepted);
        var final = await TestWait.ForRefreshToCompleteAsync(service);

        var source = final.Stages.SourceRefresh;
        Assert.Equal(
            (2, 2, 1, 1, 1, 0, 1, 0, 0),
            (source.Source, source.SourceCount, source.Added, source.Removed, source.Renamed, source.Moved, source.Unmatched,
                source.NewFilesFingerprinted, source.NewFilesToFingerprint));

        // Each source it lists starts at the share of sources before it. Then come every source's new files that could
        // be a missing item, starting again at 0, and the sources again before it removes missing items.
        var progress = state.GetReplayAfter(0).Events
            .Select(e => e.Payload)
            .OfType<RefreshStatusChangedPayload>()
            .Where(payload => payload.Snapshot.CurrentStage == "sourceRefresh" && !payload.Snapshot.Stages.SourceRefresh.IsComplete)
            .Select(payload => payload.Snapshot.Stages.SourceRefresh)
            .Select(stage => (stage.Source, stage.NewFilesFingerprinted, stage.NewFilesToFingerprint, stage.Percent))
            .ToList();
        Assert.Equal(
            [(0, 0, 0, 0), (1, 0, 0, 0), (2, 0, 0, 50), (2, 0, 2, 0), (2, 2, 2, 100), (1, 0, 0, 0), (2, 0, 0, 50)],
            progress);
    }

    [Fact]
    public async Task FingerprintStage_CountsAFileChangedOnDiskApartFromANewOne_AndStartsAgainAt0WhenHashing()
    {
        using var scope = new DataFolderScope();
        var changedPath = Path.Combine(scope.RootPath, "changed.png");
        var newPath = Path.Combine(scope.RootPath, "new.png");
        await File.WriteAllTextAsync(changedPath, "edited content");
        await File.WriteAllTextAsync(newPath, "new content");
        CatalogSeed.Write(
            scope.RootPath,
            items:
            [
                new SeedItem("changed", changedPath) { MediaType = 1, Fingerprint = "old", FingerprintStatus = 1, FileSizeBytes = 3 },
                new SeedItem("new", newPath) { MediaType = 1, FingerprintStatus = 0 }
            ]);
        var state = new ServerStateService();
        var service = CreateService(state, scope.RootPath);
        var frozen = DateTimeOffset.UtcNow;
        service.SetProgressClock(() => frozen);
        using var subscription = new CancellationTokenSource();
        var reader = state.Subscribe(subscription.Token);

        await service.RunFingerprintStageAsync(CancellationToken.None);

        var stage = service.GetStatus().Stages.FingerprintScan;
        Assert.Equal((RefreshFingerprintStage.Hashing, 2, 2, 1, 0), (stage.Phase, stage.Processed, stage.Total, stage.Changed, stage.Failed));
        var progress = new List<(string Phase, int Processed, int Total, int Percent)>();
        while (reader.TryRead(out var envelope))
        {
            var fingerprint = Assert.IsType<RefreshStatusChangedPayload>(envelope.Payload).Snapshot.Stages.FingerprintScan;
            if (!fingerprint.IsComplete)
            {
                progress.Add((fingerprint.Phase, fingerprint.Processed, fingerprint.Total, fingerprint.Percent));
            }
        }

        Assert.Equal(
            [
                (RefreshFingerprintStage.Checking, 0, 2, 0),
                (RefreshFingerprintStage.Checking, 2, 2, 100),
                (RefreshFingerprintStage.Hashing, 0, 2, 0)
            ],
            progress);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task ProbeStage_ProbesEachVideoWithoutACurrentResultOnce_AndStoresItWithItsDuration(bool forced)
    {
        using var scope = new DataFolderScope();
        // A changed video's result was read from its file before the file was replaced; the fingerprint stage has since
        // read the new file's size and write time.
        var changed = WithCurrentProbe(ExistingVideo(scope, "changed"), 3);
        File.WriteAllBytes(changed.FullPath, [1, 2, 3, 4]);
        var replaced = new FileInfo(changed.FullPath);
        CatalogSeed.Write(
            scope.RootPath,
            items:
            [
                WithCurrentProbe(ExistingVideo(scope, "current"), 3),
                ExistingVideo(scope, "new"),
                // A video from before the catalog kept probe results, as every video is after the upgrade.
                ExistingVideo(scope, "unprobed") with { Duration = TimeSpan.FromSeconds(3) },
                changed with { FileSizeBytes = replaced.Length, LastWriteTimeUtc = replaced.LastWriteTimeUtc }
            ]);
        var probes = new VideoProbeService(NullLogger<VideoProbeService>.Instance);
        var service = CreateService(new ServerStateService(), scope.RootPath, probes: probes);
        service.SetMediaToolsAvailable();
        var probed = new List<string>();
        probes.SetProbe((path, _) =>
        {
            lock (probed)
            {
                probed.Add(Path.GetFileNameWithoutExtension(path));
            }

            return Task.FromResult<VideoProbe?>(ProbeOf(7));
        });

        var method = typeof(RefreshPipelineService).GetMethod("RunProbeStageAsync", BindingFlags.NonPublic | BindingFlags.Instance);
        await (Task)method!.Invoke(service, [CancellationToken.None, forced])!;

        Assert.Equal(forced ? ["changed", "current", "new", "unprobed"] : ["changed", "new", "unprobed"], probed.Order());
        var session = CatalogOpen.Host(scope.RootPath).Session;
        foreach (var id in probed)
        {
            var item = session.ReadRefreshItems().Single(item => item.Id == id);
            Assert.True(item.HasCurrentProbe, id);
            Assert.Equal(TimeSpan.FromSeconds(7).Ticks, item.DurationTicks);
            Assert.Equal(ProbeOf(7).ToStoredJson(), session.ReadVideoProbe(id)!.Probe.ToStoredJson());
        }

        if (!forced)
        {
            Assert.Equal(TimeSpan.FromSeconds(3).Ticks, session.ReadRefreshItems().Single(item => item.Id == "current").DurationTicks);
        }
    }

    [Fact]
    public async Task ProbeStage_CountsAVideoWhoseResultChanged_ButNotAFirstResultOrTheSameOneAgain()
    {
        using var scope = new DataFolderScope();
        CatalogSeed.Write(
            scope.RootPath,
            items:
            [
                WithCurrentProbe(ExistingVideo(scope, "same"), 3),
                WithCurrentProbe(ExistingVideo(scope, "longer"), 3),
                WithCurrentProbe(ExistingVideo(scope, "reencoded"), 3),
                ExistingVideo(scope, "first") with { Duration = TimeSpan.FromSeconds(3) }
            ]);
        var probes = new VideoProbeService(NullLogger<VideoProbeService>.Instance);
        var service = CreateService(new ServerStateService(), scope.RootPath, probes: probes);
        service.SetMediaToolsAvailable();
        probes.SetProbe((path, _) => Task.FromResult<VideoProbe?>(Path.GetFileNameWithoutExtension(path) switch
        {
            "longer" => ProbeOf(4),
            // The same length, in another codec.
            "reencoded" => ProbeOf(3) with
            {
                Streams = [new VideoProbeStream { Kind = VideoProbeStreamKind.Video, Codec = "hevc" }]
            },
            _ => ProbeOf(3)
        }));

        var method = typeof(RefreshPipelineService).GetMethod("RunProbeStageAsync", BindingFlags.NonPublic | BindingFlags.Instance);
        await (Task)method!.Invoke(service, [CancellationToken.None, true])!;

        AssertScanCounts(service.GetStatus().Stages.VideoProbe, processed: 4, total: 4, changed: 2, failed: 0);
    }

    [Fact]
    public async Task Refresh_GivesAVideoReplacedAtTheSamePath_ItsNewDuration()
    {
        using var scope = new DataFolderScope();
        var video = WithCurrentProbe(ExistingVideo(scope, "clip"), 3) with
        {
            Fingerprint = "old-fingerprint",
            FingerprintStatus = 1
        };
        CatalogSeed.Write(scope.RootPath, items: [video]);
        File.WriteAllBytes(video.FullPath, [1, 2, 3, 4, 5]);
        var probes = new VideoProbeService(NullLogger<VideoProbeService>.Instance);
        var service = CreateService(new ServerStateService(), scope.RootPath, probes: probes);
        service.SetMediaToolsAvailable(ffmpeg: false);
        probes.SetProbe((_, _) => Task.FromResult<VideoProbe?>(ProbeOf(7)));

        Assert.True(service.TryStartManual().Accepted);
        var final = await TestWait.ForRefreshToCompleteAsync(service);

        Assert.Equal(1, final.Stages.FingerprintScan.Changed);
        Assert.Equal(1, final.Stages.VideoProbe.Changed);
        var item = CatalogOpen.Host(scope.RootPath).Session.ReadRefreshItems().Single();
        Assert.Equal(TimeSpan.FromSeconds(7).Ticks, item.DurationTicks);
        Assert.True(item.HasCurrentProbe);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task ProbeStage_CountsOnlyTheVideosItScans_AFailedProbe_AndAChangedDurationApartFromAFirstOne(bool forced)
    {
        using var scope = new DataFolderScope();
        CatalogSeed.Write(
            scope.RootPath,
            items:
            [
                WithCurrentProbe(ExistingVideo(scope, "has"), 3),
                ExistingVideo(scope, "new"),
                ExistingVideo(scope, "bad"),
                new SeedItem("photo", Path.Combine(scope.RootPath, "photo.png")) { MediaType = 1 }
            ]);
        var state = new ServerStateService();
        var probes = new VideoProbeService(NullLogger<VideoProbeService>.Instance);
        var service = CreateService(state, scope.RootPath, probes: probes);
        // Each probe moves the clock on a second, so each video's progress is published.
        var now = DateTimeOffset.UtcNow;
        service.SetProgressClock(() => now);
        service.SetMediaToolsAvailable();
        probes.SetProbe((path, _) =>
        {
            now = now.AddSeconds(1);
            return Task.FromResult(Path.GetFileNameWithoutExtension(path) switch
            {
                "has" => ProbeOf(5),
                "new" => ProbeOf(2),
                _ => null
            });
        });
        using var subscription = new CancellationTokenSource();
        var reader = state.Subscribe(subscription.Token);

        var method = typeof(RefreshPipelineService).GetMethod("RunProbeStageAsync", BindingFlags.NonPublic | BindingFlags.Instance);
        await (Task)method!.Invoke(service, [CancellationToken.None, forced])!;

        var scan = service.GetStatus().Stages.VideoProbe;
        Assert.Equal(forced, scan.Forced);
        if (forced)
        {
            AssertScanCounts(scan, processed: 3, total: 3, changed: 1, failed: 1);
            Assert.Equal(TimeSpan.FromSeconds(5).Ticks, RefreshItem(scope.RootPath, "has").DurationTicks);
        }
        else
        {
            AssertScanCounts(scan, processed: 2, total: 2, changed: 0, failed: 1);
        }

        // After the start, the stage publishes 0 of the videos it scans before its first probe, and its percent follows
        // that count.
        var progress = new List<(int Processed, int Total, int Percent)>();
        while (reader.TryRead(out var envelope))
        {
            var duration = Assert.IsType<RefreshStatusChangedPayload>(envelope.Payload).Snapshot.Stages.VideoProbe;
            if (!duration.IsComplete)
            {
                progress.Add((duration.Processed, duration.Total, duration.Percent));
            }
        }

        var total = forced ? 3 : 2;
        Assert.Equal(
            Enumerable.Range(0, total + 1).Select(done => (done, total, RefreshPipelineService.StagePercent(done, total))).Prepend((0, 0, 0)),
            progress);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task LoudnessStage_CountsAFailedScan_AndAChangedValueApartFromAFirstOne_AndEveryVideoInAForcedRescan(bool forced)
    {
        using var scope = new DataFolderScope();
        CatalogSeed.Write(
            scope.RootPath,
            items:
            [
                ExistingVideo(scope, "same") with
                {
                    HasAudio = true, IntegratedLoudness = -20.0, PeakDb = -1.5, LoudnessAnalysisVersion = LibraryCatalogStore.LoudnessAnalysisVersion
                },
                ExistingVideo(scope, "new"),
                ExistingVideo(scope, "error")
            ]);
        var service = CreateService(new ServerStateService(), scope.RootPath);
        service.SetMediaToolsAvailable();
        service.SetLoudnessAnalyzer((path, _, _) => Path.GetFileNameWithoutExtension(path) switch
        {
            "same" => Measured(-14.0, -1.0),
            "new" => Measured(-20.0, -1.0),
            _ => Task.FromResult<RefreshPipelineService.FileLoudnessInfo?>(new RefreshPipelineService.FileLoudnessInfo
            {
                HasAudio = true,
                IsError = true,
                ErrorMessage = "Loudness analysis failed while running ffmpeg."
            })
        });

        await InvokeLoudnessStageAsync(service, forced);

        var scan = service.GetStatus().Stages.LoudnessScan;
        Assert.Equal(forced, scan.Forced);
        if (forced)
        {
            AssertScanCounts(scan, processed: 3, total: 3, changed: 1, failed: 1);
        }
        else
        {
            AssertScanCounts(scan, processed: 2, total: 2, changed: 0, failed: 1);
        }
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task MissingTools_AreReportedOnce_WithNoFailuresCountedForThem(bool forced)
    {
        using var scope = new DataFolderScope();
        CatalogSeed.Write(
            scope.RootPath,
            items: [ExistingVideo(scope, "clip") with { Duration = TimeSpan.FromSeconds(1) }, ExistingVideo(scope, "other")]);
        var probes = new VideoProbeService(NullLogger<VideoProbeService>.Instance);
        var service = CreateService(new ServerStateService(), scope.RootPath, probes: probes);
        service.UpdateSettings(new RefreshSettingsUpdateRequest
        {
            AutoRefreshEnabled = true,
            AutoRefreshIntervalMinutes = 15,
            ForceReprobeVideos = forced,
            ForceRescanLoudness = forced
        });
        service.SetMediaToolsAvailable(ffmpeg: false, ffprobe: false);

        Assert.True(service.TryStartManual().Accepted);
        var final = await TestWait.ForRefreshToCompleteAsync(service);

        Assert.False(final.Failed);
        Assert.True(final.FfmpegNotFound);
        Assert.True(final.FfprobeNotFound);
        AssertScanCounts(final.Stages.VideoProbe, processed: 0, total: 0, changed: 0, failed: 0);
        AssertScanCounts(final.Stages.LoudnessScan, processed: 0, total: 0, changed: 0, failed: 0);
        Assert.Equal(0, final.Stages.ThumbnailGeneration.Failed);
        Assert.All(new[] { final.Stages.VideoProbe, final.Stages.LoudnessScan }, scan => Assert.True(scan.IsComplete));
        if (!forced)
        {
            return;
        }

        // A forced rescan its tool wasn't found for didn't run, so it isn't reported and stays pending.
        Assert.All(new[] { final.Stages.VideoProbe, final.Stages.LoudnessScan }, scan => Assert.False(scan.Forced));
        AssertForcedRescansStillPending(service);

        // Once the tools are there, the next refresh runs the rescans and clears them.
        service.SetMediaToolsAvailable();
        probes.SetProbe((_, _) => Task.FromResult<VideoProbe?>(ProbeOf(1)));
        service.SetLoudnessAnalyzer((_, _, _) => Measured(-20.0, -1.0));
        Assert.True(service.TryStartManual().Accepted);
        var next = await TestWait.ForRefreshToCompleteAsync(service);

        Assert.True(next.Stages.VideoProbe.Forced);
        Assert.True(next.Stages.LoudnessScan.Forced);
        AssertScanCounts(next.Stages.VideoProbe, processed: 2, total: 2, changed: 0, failed: 0);
        var settings = ReadRefreshSettings(service);
        Assert.False(settings.ForceReprobeVideos);
        Assert.False(settings.ForceRescanLoudness);
    }

    [Fact]
    public async Task ThumbnailStage_ReportsAMissingFfmpeg_WithoutCountingTheVideoAsFailed()
    {
        using var scope = new DataFolderScope();
        CatalogSeed.Write(scope.RootPath, items: [ExistingVideo(scope, "clip")]);
        var service = CreateService(new ServerStateService(), scope.RootPath);
        service.SetMediaToolsAvailable(ffmpeg: false);

        await service.RunThumbnailStageAsync(CancellationToken.None);

        var status = service.GetStatus();
        Assert.True(status.FfmpegNotFound);
        Assert.False(status.FfprobeNotFound);
        Assert.Equal((1, 1, 0), (status.Stages.ThumbnailGeneration.Processed, status.Stages.ThumbnailGeneration.Total, status.Stages.ThumbnailGeneration.Failed));
        Assert.False(File.Exists(service.GetThumbnailPath("clip")));
    }

    [Fact]
    public async Task MissingTools_AreNotReported_WhenNoStageNeedsThem()
    {
        using var scope = new DataFolderScope();
        var photoPath = Path.Combine(scope.RootPath, "photo.png");
        await WriteTinyPngAsync(photoPath);
        CatalogSeed.Write(scope.RootPath, items: [new SeedItem("photo", photoPath) { MediaType = 1 }]);
        var service = CreateService(new ServerStateService(), scope.RootPath);
        service.SetMediaToolsAvailable(ffmpeg: false, ffprobe: false);

        Assert.True(service.TryStartManual().Accepted);
        var final = await TestWait.ForRefreshToCompleteAsync(service);

        Assert.False(final.FfmpegNotFound);
        Assert.False(final.FfprobeNotFound);
        Assert.True(File.Exists(service.GetThumbnailPath("photo")));
        Assert.Equal(0, final.Stages.ThumbnailGeneration.Failed);
    }

    [Fact]
    public void NameSortKeyStage_PublishesItsStartFirst_FillsMissingKeys_AndRecomputesEveryKeyAfterAKeyVersionChange()
    {
        using var scope = new DataFolderScope();
        CatalogSeed.Write(
            scope.RootPath,
            items:
            [
                new SeedItem("a", Path.Combine(scope.RootPath, "Alpha.mp4")),
                new SeedItem("b", Path.Combine(scope.RootPath, "beta.mp4")),
                new SeedItem("c", Path.Combine(scope.RootPath, "\u017Figma.mp4"))
            ]);
        var databasePath = Path.Combine(scope.RootPath, "library.db");
        ExecuteSql(databasePath, "UPDATE items SET name_sort_key = NULL WHERE id = 'b';");
        var state = new ServerStateService();
        var service = CreateService(state, scope.RootPath);
        using var subscription = new CancellationTokenSource();
        var reader = state.Subscribe(subscription.Token);

        service.RunNameSortKeyStage(CancellationToken.None);

        AssertFirstStatusStarts(reader, "nameSortKeys");
        Assert.Equal((1, 1), (service.GetStatus().Stages.NameSortKeys.Processed, service.GetStatus().Stages.NameSortKeys.Total));
        Assert.Equal(LibraryCatalogNameSortKey.Compute("beta.mp4"), ReadSortKey(databasePath, "b"));

        ExecuteSql(databasePath, "UPDATE items SET name_sort_key = x'00' WHERE id IN ('a', 'c');");
        ExecuteSql(databasePath, "UPDATE catalog_meta SET value = '0' WHERE key = 'name_sort_key_version';");

        service.RunNameSortKeyStage(CancellationToken.None);

        Assert.Equal((3, 3), (service.GetStatus().Stages.NameSortKeys.Processed, service.GetStatus().Stages.NameSortKeys.Total));
        Assert.Equal(LibraryCatalogNameSortKey.Compute("Alpha.mp4"), ReadSortKey(databasePath, "a"));
        Assert.Equal(LibraryCatalogNameSortKey.Compute("\u017Figma.mp4"), ReadSortKey(databasePath, "c"));
        Assert.Empty(CatalogOpen.Host(scope.RootPath).Session.ReadNameSortKeyWork().Items);
    }

    /// <summary>
    /// Reads the first status <paramref name="reader"/> got, which must make <paramref name="stage"/> the current stage
    /// at 0% before any progress of it.
    /// </summary>
    private static void AssertFirstStatusStarts(System.Threading.Channels.ChannelReader<ServerEventEnvelope> reader, string stage)
    {
        Assert.True(reader.TryRead(out var envelope));
        var snapshot = Assert.IsType<RefreshStatusChangedPayload>(envelope!.Payload).Snapshot;
        Assert.Equal(stage, snapshot.CurrentStage);
        var started = StageNamed(snapshot.Stages, stage);
        Assert.Equal(0, started.Percent);
        Assert.False(started.IsComplete);
    }

    private static RefreshStageProgress StageNamed(RefreshStages stages, string stage) => stage switch
    {
        "sourceRefresh" => stages.SourceRefresh,
        "nameSortKeys" => stages.NameSortKeys,
        "tmdbMetadata" => stages.TmdbMetadata,
        "fingerprintScan" => stages.FingerprintScan,
        "videoProbe" => stages.VideoProbe,
        "loudnessScan" => stages.LoudnessScan,
        "thumbnailGeneration" => stages.ThumbnailGeneration,
        _ => throw new ArgumentOutOfRangeException(nameof(stage), stage, null)
    };

    private static void AssertScanCounts(RefreshMediaScanStage scan, int processed, int total, int changed, int failed)
    {
        Assert.Equal((processed, total, changed, failed), (scan.Processed, scan.Total, scan.Changed, scan.Failed));
    }

    /// <summary>Checks the status and each of its stages against their OpenAPI schemas, as the server writes them.</summary>
    private static void AssertMatchesRefreshStatusSchema(RefreshStatusSnapshot snapshot)
    {
        var json = OpenApiSpec.SerializeAsServer(snapshot);
        OpenApiSpec.AssertMatchesSchema(json, "RefreshStatusSnapshot");
        var stages = json.GetProperty("stages");
        OpenApiSpec.AssertMatchesSchema(stages, "RefreshStages");
        OpenApiSpec.AssertMatchesSchema(stages.GetProperty("sourceRefresh"), "RefreshSourceStage");
        OpenApiSpec.AssertMatchesSchema(stages.GetProperty("nameSortKeys"), "RefreshNameSortKeysStage");
        OpenApiSpec.AssertMatchesSchema(stages.GetProperty("tmdbMetadata"), "RefreshTmdbMetadataStage");
        OpenApiSpec.AssertMatchesSchema(stages.GetProperty("fingerprintScan"), "RefreshFingerprintStage");
        OpenApiSpec.AssertMatchesSchema(stages.GetProperty("videoProbe"), "RefreshMediaScanStage");
        OpenApiSpec.AssertMatchesSchema(stages.GetProperty("loudnessScan"), "RefreshMediaScanStage");
        OpenApiSpec.AssertMatchesSchema(stages.GetProperty("thumbnailGeneration"), "RefreshThumbnailStage");
    }

    private static void ExecuteSql(string databasePath, string sql)
    {
        using var connection = new Microsoft.Data.Sqlite.SqliteConnection($"Data Source={databasePath};Pooling=False");
        connection.Open();
        using var command = connection.CreateCommand();
        command.CommandText = sql;
        command.ExecuteNonQuery();
    }

    private static byte[]? ReadSortKey(string databasePath, string id)
    {
        using var connection = new Microsoft.Data.Sqlite.SqliteConnection($"Data Source={databasePath};Mode=ReadOnly;Pooling=False");
        connection.Open();
        using var command = connection.CreateCommand();
        command.CommandText = "SELECT name_sort_key FROM items WHERE id = $id;";
        command.Parameters.AddWithValue("$id", id);
        return command.ExecuteScalar() as byte[];
    }

    [Fact]
    public void ProgressThrottle_LetsOneUpdateThroughPerInterval_AndAForcedOneStartsItAgain()
    {
        var now = DateTimeOffset.UtcNow;
        var throttle = new RefreshProgressThrottle(TimeSpan.FromMilliseconds(500), () => now);

        Assert.True(throttle.TryEnter());
        Assert.False(throttle.TryEnter());
        now = now.AddMilliseconds(499);
        Assert.False(throttle.TryEnter());
        now = now.AddMilliseconds(1);
        Assert.True(throttle.TryEnter());
        Assert.False(throttle.TryEnter());

        now = now.AddMilliseconds(300);
        Assert.True(throttle.TryEnter(force: true));
        now = now.AddMilliseconds(300);
        Assert.False(throttle.TryEnter());
        now = now.AddMilliseconds(200);
        Assert.True(throttle.TryEnter());
    }

    [Theory]
    [InlineData(true, false)]
    [InlineData(false, true)]
    public async Task ForceRescan_ClearingItsFlag_KeepsFingerprintParallelism(bool forceProbe, bool forceLoudness)
    {
        using var scope = new DataFolderScope();
        CatalogSeed.Write(scope.RootPath);
        var options = new ServerRuntimeOptions
        {
            AutoRefreshEnabled = false,
            AutoRefreshIntervalMinutes = 45,
            ForceReprobeVideos = forceProbe,
            ForceRescanLoudness = forceLoudness,
            FingerprintScanMaxDegreeOfParallelism = 8
        };
        var coreSettings = new CoreSettingsService(options, TestLog.Logger<CoreSettingsService>(scope.RootPath), scope.RootPath);
        var service = NewService(
            new ServerStateService(),
            new Microsoft.Extensions.Logging.Abstractions.NullLogger<RefreshPipelineService>(),
            coreSettings,
            scope.RootPath);

        Assert.True(service.TryStartManual().Accepted);
        await TestWait.ForRefreshToCompleteAsync(service);

        var after = coreSettings.GetRefreshSettings();
        Assert.False(after.ForceReprobeVideos);
        Assert.False(after.ForceRescanLoudness);
        Assert.Equal(8, after.FingerprintScanMaxDegreeOfParallelism);
        Assert.False(after.AutoRefreshEnabled);
        Assert.Equal(45, after.AutoRefreshIntervalMinutes);
    }

    [Fact]
    public async Task LoudnessFailure_ShouldMarkHasAudioTrue_KeepStoredValues_AndSetLoudnessError()
    {
        using var scope = new DataFolderScope();
        var brokenMediaPath = Path.Combine(scope.RootPath, "broken-audio.mkv");
        await File.WriteAllTextAsync(brokenMediaPath, "not-a-valid-media-file");
        CatalogSeed.Write(
            scope.RootPath,
            items:
            [
                new SeedItem("broken-1", brokenMediaPath)
                {
                    HasAudio = false,
                    IntegratedLoudness = -20.0,
                    PeakDb = -2.0
                }
            ]);

        var service = CreateService(new ServerStateService(), scope.RootPath);
        Assert.True(service.TryStartManual().Accepted);
        await TestWait.ForRefreshToCompleteAsync(service);

        var item = Assert.Single(LoadCatalog(scope.RootPath).Items);
        Assert.True(item.HasAudio);
        Assert.Equal(-20.0, item.IntegratedLoudness);
        Assert.Equal(-2.0, item.PeakDb);
        Assert.False(string.IsNullOrWhiteSpace(item.LoudnessError));
    }

    [Fact]
    public async Task ManualRun_ShouldScheduleNextAutoRun_FromCompletionTime()
    {
        using var scope = new DataFolderScope();
        CatalogSeed.Write(scope.RootPath);

        var state = new ServerStateService();
        var logger = new Microsoft.Extensions.Logging.Abstractions.NullLogger<RefreshPipelineService>();
        var options = new ServerRuntimeOptions
        {
            AutoRefreshEnabled = true,
            AutoRefreshIntervalMinutes = 5
        };
        var coreSettings = new CoreSettingsService(options, TestLog.Logger<CoreSettingsService>(scope.RootPath), scope.RootPath);
        var service = NewService(state, logger, coreSettings, scope.RootPath);

        Assert.True(service.TryStartManual().Accepted);
        var final = await TestWait.ForRefreshToCompleteAsync(service);
        var nextAutoRunUtc = GetNextAutoRunUtc(service);
        Assert.NotNull(final.CompletedUtc);
        Assert.True(nextAutoRunUtc >= final.CompletedUtc.Value.AddMinutes(4));
    }

    [Fact]
    public async Task SourceRefresh_ShouldReconcileMovedFile_ByFingerprintWithoutAddRemove()
    {
        using var scope = new DataFolderScope();
        var sourceRoot = Path.Combine(scope.RootPath, "sourceA");
        var oldDir = Path.Combine(sourceRoot, "old");
        var newDir = Path.Combine(sourceRoot, "new");
        Directory.CreateDirectory(oldDir);
        Directory.CreateDirectory(newDir);

        var oldPath = Path.Combine(oldDir, "clip.mp4");
        await File.WriteAllTextAsync(oldPath, "same-content");
        var fingerprint = ComputeSha256(oldPath);
        var fileInfo = new FileInfo(oldPath);
        var oldRelative = Path.GetRelativePath(sourceRoot, oldPath);
        var dateAdded = new DateTime(2020, 1, 2, 3, 4, 5, DateTimeKind.Utc);

        var sourceId = "source-1";
        CatalogSeed.Write(
            scope.RootPath,
            sources: [new SeedSource(sourceId, sourceRoot)],
            items:
            [
                new SeedItem("item-1", oldPath)
                {
                    SourceId = sourceId,
                    RelativePath = oldRelative,
                    FileName = "clip.mp4",
                    Fingerprint = fingerprint,
                    FingerprintStatus = 1,
                    FileSizeBytes = fileInfo.Length,
                    LastWriteTimeUtc = fileInfo.LastWriteTimeUtc,
                    DateAddedUtc = dateAdded
                }
            ]);

        var newPath = Path.Combine(newDir, "clip.mp4");
        File.Move(oldPath, newPath);

        var state = new ServerStateService();
        var service = CreateService(state, scope.RootPath);
        Assert.True(service.TryStartManual().Accepted);
        var final = await TestWait.ForRefreshToCompleteAsync(service);

        var only = Assert.Single(LoadCatalog(scope.RootPath).Items);
        Assert.Equal("item-1", only.Id);
        Assert.Equal(newPath, only.FullPath);
        Assert.Equal(dateAdded, CatalogSeed.ReadDatesAdded(Path.Combine(scope.RootPath, LibraryCatalogStore.DatabaseFileName))["item-1"]);

        Assert.Equal(
            (0, 0, 0, 1),
            (final.Stages.SourceRefresh.Added, final.Stages.SourceRefresh.Removed, final.Stages.SourceRefresh.Renamed,
                final.Stages.SourceRefresh.Moved));
    }

    [Fact]
    public void ParseLoudness_ShouldReturnNoAudio_ForExplicitNoAudioOutput()
    {
        var output = """
                     Input #0, mov, from 'sample.mp4':
                       Stream #0:0: Video: h264
                     Stream map '0:a' matches no streams.
                     To ignore this, add a trailing '?' to the map.
                     """;

        var parsed = RefreshPipelineService.ParseLoudnessFromFfmpegOutput(output, exitCode: 1);
        Assert.NotNull(parsed);
        Assert.False(parsed!.HasAudio);
        Assert.Null(parsed.IntegratedLoudness);
        Assert.Null(parsed.PeakDb);
    }

    [Fact]
    public void ParseLoudness_ReadsTheLoudnessAndTruePeak_FromTheEbur128Summary()
    {
        var parsed = RefreshPipelineService.ParseLoudnessFromFfmpegOutput(Ebur128Output("-25.6", "    Peak:      -14.8 dBFS"), exitCode: 0);

        Assert.NotNull(parsed);
        Assert.True(parsed!.HasAudio);
        Assert.Equal(-25.6, parsed.IntegratedLoudness);
        Assert.Equal(-14.8, parsed.PeakDb);
    }

    [Fact]
    public void ParseLoudness_ReadsADigitallySilentTrack_AsNoAudio()
    {
        var parsed = RefreshPipelineService.ParseLoudnessFromFfmpegOutput(Ebur128Output("-70.0", "    Peak:       -inf dBFS"), exitCode: 0);

        Assert.NotNull(parsed);
        Assert.False(parsed!.HasAudio);
        Assert.Null(parsed.IntegratedLoudness);
        Assert.Null(parsed.PeakDb);
    }

    [Fact]
    public void ParseLoudness_ReadsATrackAtTheFloorWithAPeak_AsAudio()
    {
        var parsed = RefreshPipelineService.ParseLoudnessFromFfmpegOutput(Ebur128Output("-70.0", "    Peak:      -80.3 dBFS"), exitCode: 0);

        Assert.NotNull(parsed);
        Assert.True(parsed!.HasAudio);
        Assert.Equal(-70.0, parsed.IntegratedLoudness);
        Assert.Equal(-80.3, parsed.PeakDb);
    }

    [Fact]
    public void ParseLoudness_HasNoPeak_WithoutAPeakLine()
    {
        var parsed = RefreshPipelineService.ParseLoudnessFromFfmpegOutput(Ebur128Output("-25.6", peakLine: null), exitCode: 0);

        Assert.NotNull(parsed);
        Assert.True(parsed!.HasAudio);
        Assert.Equal(-25.6, parsed.IntegratedLoudness);
        Assert.Null(parsed.PeakDb);
    }

    [Fact]
    public void ParseLoudness_ShouldNotInferNoAudio_WhenAudioStreamExistsWithoutSummary()
    {
        var output = """
                     Input #0, matroska,webm, from 'sample.mkv':
                       Stream #0:0: Video: h264
                       Stream #0:1: Audio: aac
                     Error while filtering: Invalid data found when processing input
                     """;

        var parsed = RefreshPipelineService.ParseLoudnessFromFfmpegOutput(output, exitCode: 1);
        Assert.Null(parsed);
    }

    [Fact]
    public async Task FingerprintStage_ShouldHashPendingItem_WhenFileExists()
    {
        using var scope = new DataFolderScope();
        var mediaPath = Path.Combine(scope.RootPath, "fingerprint-pending.png");
        await WriteTinyPngAsync(mediaPath);
        CatalogSeed.Write(
            scope.RootPath,
            items:
            [
                new SeedItem("fp-pending-1", mediaPath)
                {
                    MediaType = 1,
                    FingerprintStatus = 0
                }
            ]);

        var service = CreateService(new ServerStateService(), scope.RootPath);
        await service.RunFingerprintStageAsync(CancellationToken.None);

        var item = Assert.Single(LoadCatalog(scope.RootPath).Items);
        Assert.Equal(1, item.FingerprintStatus);
        Assert.False(string.IsNullOrWhiteSpace(item.Fingerprint));
        Assert.Equal(ComputeSha256(mediaPath), item.Fingerprint, StringComparer.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task Refresh_PersistsStageColumnsWithoutBuildingTheCatalogDocument()
    {
        using var scope = new DataFolderScope();
        var sourceDir = Path.Combine(scope.RootPath, "media");
        Directory.CreateDirectory(sourceDir);
        var keptPath = Path.Combine(sourceDir, "kept.mp4");
        var addedPath = Path.Combine(sourceDir, "added.mp4");
        var missingPath = Path.Combine(sourceDir, "missing.mp4");
        GenerateTinyVideo(keptPath);
        GenerateTinyVideo(addedPath);

        CatalogSeed.Write(
            scope.RootPath,
            sources: [new SeedSource("src-media", sourceDir)],
            items:
            [
                new SeedItem("kept-1", keptPath)
                {
                    SourceId = "src-media",
                    RelativePath = "kept.mp4",
                    FileName = "kept.mp4",
                    IsFavorite = true,
                    FingerprintStatus = 0,
                    Tags = ["Keep"]
                },
                new SeedItem("missing-1", missingPath)
                {
                    SourceId = "src-media",
                    RelativePath = "missing.mp4",
                    FileName = "missing.mp4"
                }
            ]);

        var host = LibraryCatalogHost.Open(scope.RootPath);
        var service = CreateService(new ServerStateService(), scope.RootPath, host);
        Assert.True(service.TryStartManual().Accepted);
        var completed = await TestWait.ForRefreshToCompleteAsync(service);
        Assert.False(completed.Failed);

        var items = LibraryCatalogStore.Read(host.Session.DatabasePath).Items;
        Assert.Equal(2, items.Count);
        Assert.DoesNotContain(items, item => item.Id == "missing-1");
        var kept = Assert.Single(items, item => item.Id == "kept-1");
        var added = Assert.Single(items, item => item.FullPath == addedPath);
        Assert.True(kept.IsFavorite);
        Assert.Contains("Keep", host.Session.TagNames(kept.TagIds));
        AssertStoredMediaColumns(kept);
        AssertStoredMediaColumns(added);
        Assert.Equal((1, 1), (completed.Stages.SourceRefresh.Added, completed.Stages.SourceRefresh.Removed));
    }

    [Fact]
    public async Task FingerprintStage_PublishesCheckProgressBeforeHashing()
    {
        using var scope = new DataFolderScope();
        var mediaPath = Path.Combine(scope.RootPath, "ready.png");
        await WriteTinyPngAsync(mediaPath);
        CatalogSeed.Write(
            scope.RootPath,
            items:
            [
                new SeedItem("ready-1", mediaPath)
                {
                    MediaType = 1,
                    Fingerprint = "abc",
                    FingerprintStatus = 1
                },
                new SeedItem("missing-1", Path.Combine(scope.RootPath, "missing.png"))
                {
                    MediaType = 1,
                    FingerprintStatus = 0
                }
            ]);

        var state = new ServerStateService();
        var service = CreateService(state, scope.RootPath);
        var frozen = DateTimeOffset.UtcNow;
        service.SetProgressClock(() => frozen);
        await service.RunFingerprintStageAsync(CancellationToken.None);

        var stage = service.GetStatus().Stages.FingerprintScan;
        Assert.Equal((RefreshFingerprintStage.Checking, 2, 2, 0, 0), (stage.Phase, stage.Processed, stage.Total, stage.Changed, stage.Failed));
        Assert.Equal(100, stage.Percent);
        Assert.True(stage.IsComplete);

        var checking = state.GetReplayAfter(0).Events
            .Select(evt => evt.Payload)
            .OfType<RefreshStatusChangedPayload>()
            .Select(payload => payload.Snapshot.Stages.FingerprintScan)
            .Where(item => !item.IsComplete)
            .Select(item => (item.Phase, item.Processed, item.Total, item.Percent))
            .ToList();
        Assert.Equal([(RefreshFingerprintStage.Checking, 0, 2, 0), (RefreshFingerprintStage.Checking, 2, 2, 100)], checking);
    }

    [Fact]
    public async Task FingerprintStage_PreservesFavoriteAndTagCommittedDuringTheWrite()
    {
        using var scope = new DataFolderScope();
        var mediaPath = Path.Combine(scope.RootPath, "hold.png");
        await WriteTinyPngAsync(mediaPath);
        CatalogSeed.Write(
            scope.RootPath,
            items:
            [
                new SeedItem("hold-1", mediaPath)
                {
                    MediaType = 1,
                    FingerprintStatus = 0
                }
            ]);

        var host = LibraryCatalogHost.Open(scope.RootPath);
        var service = CreateService(new ServerStateService(), scope.RootPath, host);
        var hold = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        service.HoldNextFingerprintWrite(hold.Task);
        Assert.True(service.TryStartManual().Accepted);
        await service.FingerprintWriteEntered.WaitAsync(TestWait.Limit);
        Assert.True(Assert.Single(host.Session.SetItemsFlag(["hold-1"], CatalogItemFlag.Favorite, true)).Changed);
        Assert.True(host.Session.ApplyItemTagEdits(["hold-1"], host.Session.TagIds(["Night"]), []));
        hold.TrySetResult();

        await TestWait.ForRefreshToCompleteAsync(service);
        var state = host.Session.ReadItemState("hold-1");
        Assert.NotNull(state);
        Assert.True(state!.IsFavorite);
        var item = Assert.Single(LibraryCatalogStore.Read(host.Session.DatabasePath).Items);
        Assert.Equal(1, item.FingerprintStatus);
        Assert.False(string.IsNullOrWhiteSpace(item.Fingerprint));
        Assert.Contains("Night", host.Session.TagNames(item.TagIds));
    }

    [Fact]
    public async Task ThumbnailStage_ReusesMatchingRevisionWithoutTheSourceFile()
    {
        using var scope = new DataFolderScope();
        var missingSource = Path.Combine(scope.RootPath, "gone.png");
        CatalogSeed.Write(
            scope.RootPath,
            items:
            [
                new SeedItem("thumb-match", missingSource)
                {
                    MediaType = 1,
                    Fingerprint = "fp-match",
                    FileSizeBytes = 42,
                    LastWriteTimeUtc = DateTimeOffset.Parse("2024-05-06T07:08:09.0000000Z", System.Globalization.CultureInfo.InvariantCulture).UtcDateTime
                }
            ]);

        var host = LibraryCatalogHost.Open(scope.RootPath);
        var stored = Assert.Single(host.Session.ReadRefreshItems());
        Assert.NotNull(stored.FileSizeBytes);
        Assert.NotNull(stored.LastWriteTimeUtc);
        var revision = $"{stored.Fingerprint}|{stored.FileSizeBytes}|{stored.LastWriteTimeUtc.Value.ToString("O", CultureInfo.InvariantCulture)}";
        var service = CreateService(new ServerStateService(), scope.RootPath, host);
        var thumbPath = service.GetThumbnailPath("thumb-match");
        Directory.CreateDirectory(Path.GetDirectoryName(thumbPath)!);
        await File.WriteAllBytesAsync(thumbPath, TinyPngBytes);
        Assert.True(host.Session.SetThumbnail("thumb-match", revision, 1, 1));
        var before = File.GetLastWriteTimeUtc(thumbPath);
        await service.RunThumbnailStageAsync(CancellationToken.None);

        Assert.False(File.Exists(missingSource));
        Assert.Equal(before, File.GetLastWriteTimeUtc(thumbPath));
        Assert.Equal(0, service.GetStatus().Stages.ThumbnailGeneration.Failed);
    }

    [Fact]
    public async Task ThumbnailStage_GeneratesWhenJpegIsMissing()
    {
        using var scope = new DataFolderScope();
        var mediaPath = Path.Combine(scope.RootPath, "thumb-missing-jpeg.png");
        await WriteTinyPngAsync(mediaPath);
        CatalogSeed.Write(
            scope.RootPath,
            items:
            [
                new SeedItem("thumb-missing-jpeg", mediaPath)
                {
                    MediaType = 1,
                    Fingerprint = "fp-jpeg",
                    FileSizeBytes = 42,
                    LastWriteTimeUtc = DateTimeOffset.Parse("2024-05-06T07:08:09.0000000Z", System.Globalization.CultureInfo.InvariantCulture).UtcDateTime
                }
            ]);

        var host = LibraryCatalogHost.Open(scope.RootPath);
        var stored = Assert.Single(host.Session.ReadRefreshItems());
        var revision = $"{stored.Fingerprint}|{stored.FileSizeBytes}|{stored.LastWriteTimeUtc!.Value.ToString("O", CultureInfo.InvariantCulture)}";
        var service = CreateService(new ServerStateService(), scope.RootPath, host);
        Directory.CreateDirectory(Path.Combine(scope.RootPath, "thumbnails"));
        Assert.True(host.Session.SetThumbnail("thumb-missing-jpeg", revision, 1, 1));
        await service.RunThumbnailStageAsync(CancellationToken.None);

        Assert.True(File.Exists(service.GetThumbnailPath("thumb-missing-jpeg")));
        Assert.Equal(0, service.GetStatus().Stages.ThumbnailGeneration.Failed);
    }

    [Fact]
    public async Task ThumbnailStage_UsesTheStoredDuration_WithoutProbingTheVideoAgain()
    {
        using var scope = new DataFolderScope();
        var mediaPath = Path.Combine(scope.RootPath, "stored-duration.mp4");
        GenerateTinyVideo(mediaPath);
        CatalogSeed.Write(
            scope.RootPath,
            items: [new SeedItem("stored-duration", mediaPath) { Duration = TimeSpan.FromSeconds(1) }]);

        var probes = new VideoProbeService(NullLogger<VideoProbeService>.Instance);
        var service = CreateService(new ServerStateService(), scope.RootPath, probes: probes);
        var probeCount = 0;
        probes.SetProbe((_, _) =>
        {
            Interlocked.Increment(ref probeCount);
            return Task.FromResult<VideoProbe?>(ProbeOf(1));
        });
        await service.RunThumbnailStageAsync(CancellationToken.None);

        Assert.Equal(0, Volatile.Read(ref probeCount));
        Assert.True(File.Exists(service.GetThumbnailPath("stored-duration")));
        Assert.Equal(0, service.GetStatus().Stages.ThumbnailGeneration.Failed);
    }

    [Fact]
    public async Task ThumbnailStage_ProbesAVideoWithoutAStoredDuration()
    {
        using var scope = new DataFolderScope();
        var mediaPath = Path.Combine(scope.RootPath, "no-duration.mp4");
        GenerateTinyVideo(mediaPath);
        CatalogSeed.Write(scope.RootPath, items: [new SeedItem("no-duration", mediaPath)]);

        var probes = new VideoProbeService(NullLogger<VideoProbeService>.Instance);
        var service = CreateService(new ServerStateService(), scope.RootPath, probes: probes);
        var probedPaths = new List<string>();
        probes.SetProbe((path, _) =>
        {
            lock (probedPaths)
            {
                probedPaths.Add(path);
            }

            return Task.FromResult<VideoProbe?>(ProbeOf(1));
        });
        await service.RunThumbnailStageAsync(CancellationToken.None);

        Assert.Equal([mediaPath], probedPaths);
        Assert.True(File.Exists(service.GetThumbnailPath("no-duration")));
    }

    [Fact]
    public async Task ThumbnailStage_RemovesDeletedItemThumbnail_AndKeepsLibraryThumbnails()
    {
        using var scope = new DataFolderScope();
        var sourceDir = Path.Combine(scope.RootPath, "thumbs");
        Directory.CreateDirectory(sourceDir);
        var keptPath = Path.Combine(sourceDir, "kept.png");
        var missingPath = Path.Combine(sourceDir, "missing.png");
        await WriteTinyPngAsync(keptPath);
        CatalogSeed.Write(
            scope.RootPath,
            sources: [new SeedSource("src-thumbs", sourceDir)],
            items:
            [
                new SeedItem("kept-thumb", keptPath)
                {
                    SourceId = "src-thumbs",
                    RelativePath = "kept.png",
                    FileName = "kept.png",
                    MediaType = 1,
                    Fingerprint = "fp-kept",
                    FingerprintStatus = 1
                },
                new SeedItem("gone-thumb", missingPath)
                {
                    SourceId = "src-thumbs",
                    RelativePath = "missing.png",
                    FileName = "missing.png",
                    MediaType = 1
                }
            ]);

        var host = LibraryCatalogHost.Open(scope.RootPath);
        var service = CreateService(new ServerStateService(), scope.RootPath, host);
        var keptThumb = service.GetThumbnailPath("kept-thumb");
        var goneThumb = service.GetThumbnailPath("gone-thumb");
        Directory.CreateDirectory(Path.GetDirectoryName(keptThumb)!);
        await File.WriteAllBytesAsync(keptThumb, TinyPngBytes);
        await File.WriteAllBytesAsync(goneThumb, TinyPngBytes);
        var orphanThumb = service.GetThumbnailPath("never-in-catalog");
        await File.WriteAllBytesAsync(orphanThumb, TinyPngBytes);
        Assert.True(service.TryStartManual().Accepted);
        var completed = await TestWait.ForRefreshToCompleteAsync(service);

        Assert.False(completed.Failed);
        var items = LibraryCatalogStore.Read(host.Session.DatabasePath).Items;
        Assert.Equal("kept-thumb", Assert.Single(items).Id);
        Assert.True(File.Exists(keptThumb));
        Assert.False(File.Exists(goneThumb));
        Assert.False(File.Exists(orphanThumb));
        var stage = completed.Stages.ThumbnailGeneration;
        Assert.Equal((RefreshThumbnailStage.Cleanup, 2, 2, 0), (stage.Phase, stage.Processed, stage.Total, stage.Failed));
    }

    [Fact]
    public async Task ThumbnailStage_LeavesTheMoviePostersFolderAlone_WhileItRemovesAThumbnailOutsideTheCatalog()
    {
        using var scope = new DataFolderScope();
        CatalogSeed.Write(scope.RootPath, sources: [], items: []);
        var host = LibraryCatalogHost.Open(scope.RootPath);
        var service = CreateService(new ServerStateService(), scope.RootPath, host);
        var orphanThumb = service.GetThumbnailPath("never-in-catalog");
        var poster = new MoviePosterStore(Path.GetDirectoryName(orphanThumb)!).PathOf("never-in-catalog");
        Directory.CreateDirectory(Path.GetDirectoryName(poster)!);
        await File.WriteAllBytesAsync(orphanThumb, TinyPngBytes);
        await File.WriteAllBytesAsync(poster, TinyPngBytes);

        await service.RunThumbnailStageAsync(CancellationToken.None);

        Assert.False(File.Exists(orphanThumb));
        Assert.True(File.Exists(poster));
    }

    [Fact]
    public async Task ThumbnailStage_PreservesFavoriteTagBlacklistAndPlaybackDuringTheWrite()
    {
        using var scope = new DataFolderScope();
        var firstPath = Path.Combine(scope.RootPath, "hold-a.png");
        var secondPath = Path.Combine(scope.RootPath, "hold-b.png");
        await WriteTinyPngAsync(firstPath);
        await WriteTinyPngAsync(secondPath);
        CatalogSeed.Write(
            scope.RootPath,
            items:
            [
                new SeedItem("hold-a", firstPath)
                {
                    MediaType = 1
                },
                new SeedItem("hold-b", secondPath)
                {
                    MediaType = 1
                }
            ]);

        var host = LibraryCatalogHost.Open(scope.RootPath);
        var service = CreateService(new ServerStateService(), scope.RootPath, host);
        var hold = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        service.HoldNextThumbnailWrite(hold.Task);
        // On another thread, since the hold blocks the thread the stage runs on, which is this one while nothing it awaits has to wait.
        var run = Task.Run(() => service.RunThumbnailStageAsync(CancellationToken.None));
        await service.ThumbnailWriteEntered.WaitAsync(TestWait.Limit);
        Assert.True(Assert.Single(host.Session.SetItemsFlag(["hold-a"], CatalogItemFlag.Favorite, true)).Changed);
        Assert.True(host.Session.ApplyItemTagEdits(["hold-a"], host.Session.TagIds(["Night"]), []));
        Assert.NotNull(host.Session.RecordPlayback("hold-a", DateTime.UtcNow));
        Assert.True(Assert.Single(host.Session.SetItemsFlag(["hold-b"], CatalogItemFlag.Blacklist, true)).Changed);
        hold.TrySetResult();
        await run.WaitAsync(TestWait.Limit);

        var first = host.Session.ReadItemState("hold-a");
        Assert.NotNull(first);
        Assert.True(first!.IsFavorite);
        Assert.False(first.IsBlacklisted);
        Assert.Equal(1, first.PlayCount);
        var holdA = Assert.Single(LibraryCatalogStore.Read(host.Session.DatabasePath).Items, item => item.Id == "hold-a");
        Assert.Contains("Night", host.Session.TagNames(holdA.TagIds));
        var second = host.Session.ReadItemState("hold-b");
        Assert.NotNull(second);
        Assert.True(second!.IsBlacklisted);
        Assert.All(host.Session.ReadRefreshItems(), item => Assert.True(item.ThumbnailWidth is > 0));
    }

    [Fact]
    public async Task ThumbnailStage_CancelKeepsColumnsAlreadyWritten_AndLeavesRemainingCleanup()
    {
        using var scope = new DataFolderScope();
        var firstPath = Path.Combine(scope.RootPath, "cancel-a.png");
        var secondPath = Path.Combine(scope.RootPath, "cancel-b.png");
        await WriteTinyPngAsync(firstPath);
        await WriteTinyPngAsync(secondPath);
        CatalogSeed.Write(
            scope.RootPath,
            items:
            [
                new SeedItem("cancel-a", firstPath)
                {
                    MediaType = 1
                },
                new SeedItem("cancel-b", secondPath)
                {
                    MediaType = 1
                }
            ]);

        var host = LibraryCatalogHost.Open(scope.RootPath);
        var service = CreateService(new ServerStateService(), scope.RootPath, host);
        var orphan = service.GetThumbnailPath("orphan-cancel");
        Directory.CreateDirectory(Path.GetDirectoryName(orphan)!);
        await File.WriteAllBytesAsync(orphan, TinyPngBytes);
        var afterWrite = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        service.HoldAfterNextThumbnailWrite(afterWrite.Task);
        using var writeCancel = new CancellationTokenSource();
        var writeRun = Task.Run(() => service.RunThumbnailStageAsync(writeCancel.Token));
        await service.ThumbnailAfterWriteEntered.WaitAsync(TestWait.Limit);
        writeCancel.Cancel();
        afterWrite.TrySetResult();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => writeRun);

        var written = host.Session.ReadRefreshItems().Single(item => item.ThumbnailWidth is > 0);
        Assert.Equal("cancel-a", written.Id);
        var pending = host.Session.ReadRefreshItems().Single(item => item.Id == "cancel-b");
        Assert.Null(pending.ThumbnailWidth);
        Assert.True(File.Exists(orphan));

        var cleanupHold = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        service.HoldNextThumbnailCleanup(cleanupHold.Task);
        using var cleanupCancel = new CancellationTokenSource();
        var cleanupRun = Task.Run(() => service.RunThumbnailStageAsync(cleanupCancel.Token));
        await service.ThumbnailCleanupEntered.WaitAsync(TestWait.Limit);
        Assert.Equal(RefreshThumbnailStage.Cleanup, service.GetStatus().Stages.ThumbnailGeneration.Phase);
        Assert.True(File.Exists(orphan));
        cleanupCancel.Cancel();
        cleanupHold.TrySetResult();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => cleanupRun);
        Assert.True(File.Exists(orphan));

        await service.RunThumbnailStageAsync(CancellationToken.None);
        Assert.False(File.Exists(orphan));
    }

    [Fact]
    public async Task ThumbnailStage_PublishesItsStartFirst_AndItsCleanupCountsOnlyTheThumbnailsItRemoves_WithItsFirstAndLastWithinOneInterval()
    {
        using var scope = new DataFolderScope();
        CatalogSeed.Write(
            scope.RootPath,
            items:
            [
                new SeedItem("kept-a", Path.Combine(scope.RootPath, "kept-a.png")) { MediaType = 1 },
                new SeedItem("kept-b", Path.Combine(scope.RootPath, "kept-b.png")) { MediaType = 1 }
            ]);
        var state = new ServerStateService();
        var service = CreateService(state, scope.RootPath);
        var kept = new[] { service.GetThumbnailPath("kept-a"), service.GetThumbnailPath("kept-b") };
        var orphans = Enumerable.Range(0, 200).Select(i => service.GetThumbnailPath($"orphan-{i}")).ToArray();
        Directory.CreateDirectory(Path.GetDirectoryName(kept[0])!);
        foreach (var path in kept.Concat(orphans))
        {
            await File.WriteAllBytesAsync(path, TinyPngBytes);
        }

        var frozen = DateTimeOffset.UtcNow;
        service.SetProgressClock(() => frozen);
        using var subscription = new CancellationTokenSource();
        var reader = state.Subscribe(subscription.Token);

        await service.RunThumbnailStageAsync(CancellationToken.None);

        AssertFirstStatusStarts(reader, "thumbnailGeneration");
        var progress = new List<(string Phase, int Processed, int Total, int Percent)>();
        while (reader.TryRead(out var envelope))
        {
            if (envelope.Payload is RefreshStatusChangedPayload payload && !payload.Snapshot.Stages.ThumbnailGeneration.IsComplete)
            {
                var stage = payload.Snapshot.Stages.ThumbnailGeneration;
                progress.Add((stage.Phase, stage.Processed, stage.Total, stage.Percent));
            }
        }

        // The cleanup counts only the thumbnails it removes, starting again at 0%.
        Assert.Equal(
            [
                (RefreshThumbnailStage.Generating, 1, 2, 50),
                (RefreshThumbnailStage.Generating, 2, 2, 100),
                (RefreshThumbnailStage.Cleanup, 0, 200, 0),
                (RefreshThumbnailStage.Cleanup, 200, 200, 100)
            ],
            progress);
        Assert.All(orphans, path => Assert.False(File.Exists(path)));
        Assert.All(kept, path => Assert.True(File.Exists(path)));
    }

    private static void AssertStoredMediaColumns(LibraryCatalogItem item)
    {
        Assert.Equal(1, item.FingerprintStatus);
        Assert.False(string.IsNullOrWhiteSpace(item.Fingerprint));
        Assert.True(item.DurationTicks is > 0);
        Assert.True(item.HasAudio == true || !string.IsNullOrWhiteSpace(item.LoudnessError));
    }

    private static void GenerateTinyVideo(string path) =>
        MediaRun.Ffmpeg(
            "-f", "lavfi", "-i", "color=c=black:s=16x16:d=1",
            "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=8000",
            "-shortest", "-t", "1", path);

    private static async Task RunCancelledOneShotAsync(RefreshPipelineService service, string methodName)
    {
        var method = typeof(RefreshPipelineService).GetMethod(methodName, BindingFlags.NonPublic | BindingFlags.Instance);
        Assert.NotNull(method);
        using var cts = new CancellationTokenSource();
        cts.Cancel();
        var task = (Task)method!.Invoke(service, [cts.Token])!;
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => task);
    }

    private static void AssertForcedRescansStillPending(RefreshPipelineService service)
    {
        var settings = ReadRefreshSettings(service);
        Assert.True(settings.ForceReprobeVideos);
        Assert.True(settings.ForceRescanLoudness);
    }

    private static RefreshSettingsSnapshot ReadRefreshSettings(RefreshPipelineService service)
    {
        var field = typeof(RefreshPipelineService).GetField("_coreSettings", BindingFlags.NonPublic | BindingFlags.Instance);
        Assert.NotNull(field);
        return ((CoreSettingsService)field!.GetValue(service)!).GetRefreshSettings();
    }

    /// <summary>
    /// A refresh over the catalog in <paramref name="appDataPathOverride"/>, or <paramref name="catalog"/>, whose probes
    /// run through <paramref name="probes"/>, or ffprobe when it's null.
    /// </summary>
    private static RefreshPipelineService CreateService(
        ServerStateService state,
        string appDataPathOverride,
        LibraryCatalogHost? catalog = null,
        VideoProbeService? probes = null)
    {
        var logger = TestLog.Logger<RefreshPipelineService>(appDataPathOverride);
        var options = new ServerRuntimeOptions
        {
            AutoRefreshEnabled = true,
            AutoRefreshIntervalMinutes = 15
        };
        var coreSettings = new CoreSettingsService(options, TestLog.Logger<CoreSettingsService>(appDataPathOverride), appDataPathOverride);
        return NewService(state, logger, coreSettings, appDataPathOverride, catalog, probes);
    }

    /// <summary>A refresh over the catalog in <paramref name="directory"/>, or <paramref name="catalog"/>, whose TMDB stage expects no request.</summary>
    private static RefreshPipelineService NewService(
        ServerStateService state,
        Microsoft.Extensions.Logging.ILogger<RefreshPipelineService> logger,
        CoreSettingsService coreSettings,
        string directory,
        LibraryCatalogHost? catalog = null,
        VideoProbeService? probes = null)
    {
        var host = catalog ?? CatalogOpen.Host(directory);
        return new RefreshPipelineService(
            state, logger, coreSettings, host, TmdbTestSupport.Service(host, coreSettings, state, directory), probes ?? new VideoProbeService(NullLogger<VideoProbeService>.Instance), directory);
    }

    /// <summary>
    /// What ffmpeg n9.0.2 writes to stderr for the loudness scan of a video with audio, with its metadata lines
    /// left out: the <c>ebur128</c> summary with <paramref name="integrated"/> and, unless null,
    /// <paramref name="peakLine"/> in a true peak block.
    /// </summary>
    private static string Ebur128Output(string integrated, string? peakLine)
    {
        var peakBlock = peakLine == null ? string.Empty : $"\n\n  True peak:\n{peakLine}";
        return $"""
            Input #0, mov,mp4,m4a,3gp,3g2,mj2, from 'sample.mp4':
              Duration: 00:10:00.00, start: 0.000000, bitrate: 913 kb/s
              Stream #0:0[0x1](und): Video: h264 (Constrained Baseline) (avc1 / 0x31637661), yuv420p(progressive), 640x360 [SAR 1:1 DAR 16:9], 748 kb/s, 25 fps, 25 tbr, 12800 tbn (default)
              Stream #0:1[0x2](und): Audio: aac (LC) (mp4a / 0x6134706D), 48000 Hz, stereo, fltp, 160 kb/s (default)
            Stream mapping:
              Stream #0:1 -> #0:0 (aac (native) -> pcm_s16le (native))
            Press [q] to stop, [?] for help
            Output #0, null, to 'pipe:':
              Stream #0:0(und): Audio: pcm_s16le, 48000 Hz, stereo, s16, 1536 kb/s (default)
            [Parsed_ebur128_0 @ 0x55d0c0] Summary:

              Integrated loudness:
                I:         {integrated} LUFS
                Threshold: -35.6 LUFS

              Loudness range:
                LRA:         0.2 LU
                Threshold: -45.6 LUFS
                LRA low:   -25.6 LUFS
                LRA high:  -25.5 LUFS{peakBlock}
            [out#0/null @ 0x55d0c0] video:0KiB audio:1875KiB subtitle:0KiB other streams:0KiB global headers:0KiB muxing overhead: unknown
            size=N/A time=00:10:00.00 bitrate=N/A speed= 463x elapsed=0:00:01.30
            """;
    }

    private static Task InvokeLoudnessStageAsync(RefreshPipelineService service, bool forceFullRescan = false)
    {
        var method = typeof(RefreshPipelineService).GetMethod("RunLoudnessStageAsync", BindingFlags.NonPublic | BindingFlags.Instance);
        Assert.NotNull(method);
        return (Task)method!.Invoke(service, [CancellationToken.None, forceFullRescan])!;
    }

    private static CatalogRefreshItem RefreshItem(string directory, string id)
    {
        var opened = CatalogOpen.Open(directory);
        Assert.NotNull(opened.Session);
        return opened.Session.ReadRefreshItems().Single(item => item.Id == id);
    }

    /// <summary>A seeded video whose file exists, so the loudness stage scans it.</summary>
    private static SeedItem ExistingVideo(DataFolderScope scope, string id)
    {
        var path = Path.Combine(scope.RootPath, id + ".mp4");
        File.WriteAllBytes(path, [0x01]);
        return new SeedItem(id, path);
    }

    /// <summary>A probe result for an MP4 video of <paramref name="seconds"/>, with no streams.</summary>
    private static VideoProbe ProbeOf(double seconds) => new() { Format = "mov,mp4,m4a,3gp,3g2,mj2", DurationSeconds = seconds };

    /// <summary>
    /// <paramref name="item"/>, whose file exists, with its size and write time as the catalog would have read them, and a
    /// probe result read from that file, of <paramref name="seconds"/>, with the duration it read.
    /// </summary>
    private static SeedItem WithCurrentProbe(SeedItem item, double seconds)
    {
        var file = new FileInfo(item.FullPath);
        var stamp = new FileStamp(file.Length, file.LastWriteTimeUtc);
        return item with
        {
            FileSizeBytes = stamp.SizeBytes,
            LastWriteTimeUtc = stamp.LastWriteTimeUtc,
            Duration = TimeSpan.FromSeconds(seconds),
            Probe = ProbeOf(seconds),
            ProbeStamp = stamp
        };
    }

    private static Task<RefreshPipelineService.FileLoudnessInfo?> Measured(double integrated, double? peak) =>
        Task.FromResult<RefreshPipelineService.FileLoudnessInfo?>(new RefreshPipelineService.FileLoudnessInfo
        {
            HasAudio = true,
            IntegratedLoudness = integrated,
            PeakDb = peak
        });

    private static DateTimeOffset GetNextAutoRunUtc(RefreshPipelineService service)
    {
        var field = typeof(RefreshPipelineService).GetField("_nextAutoRunUtc", BindingFlags.NonPublic | BindingFlags.Instance);
        Assert.NotNull(field);
        return (DateTimeOffset)(field!.GetValue(service) ?? DateTimeOffset.MinValue);
    }

    // The clock moves on only while the source is listed and its files are checked, so each duration is exact. An item
    // whose file is gone has the source listed a second time.
    [Fact]
    public async Task ARun_LogsItsStagesAndWalksWithTheirDurations_AndWarnsOfASlowWalkAndSlowFileChecks()
    {
        using var scope = new DataFolderScope();
        var sourceDir = Path.Combine(scope.RootPath, "private-source");
        Directory.CreateDirectory(sourceDir);
        SeedItem Item(string id, string fileName) => new(id, Path.Combine(sourceDir, fileName))
        {
            SourceId = "src-a",
            RelativePath = fileName,
            FileName = fileName,
            MediaType = 1
        };
        await WriteTinyPngAsync(Path.Combine(sourceDir, "one.png"));
        await WriteTinyPngAsync(Path.Combine(sourceDir, "two.png"));
        CatalogSeed.Write(
            scope.RootPath,
            sources: [new SeedSource("src-a", sourceDir)],
            items: [Item("one", "one.png"), Item("two", "two.png"), Item("gone", "gone.png")]);
        var clock = new TestClock(new DateTimeOffset(2026, 12, 31, 12, 0, 0, TimeSpan.Zero));
        var service = CreateService(new ServerStateService(), scope.RootPath);
        service.SetMediaToolsAvailable(ffmpeg: false, ffprobe: false);
        service.SetTimeProvider(clock);
        var walks = new Queue<TimeSpan>([RefreshPipelineService.SlowWalk + TimeSpan.FromSeconds(1), TimeSpan.FromSeconds(2)]);
        service.SetMediaFileLister((root, list) =>
        {
            clock.Advance(walks.Dequeue());
            return list(root);
        });
        var checks = new Queue<TimeSpan>([RefreshPipelineService.SlowFileCheck + TimeSpan.FromSeconds(1), RefreshPipelineService.SlowFileCheck + TimeSpan.FromSeconds(5)]);
        service.SetFileChecker((path, check) =>
        {
            clock.Advance(checks.Dequeue());
            return check(path);
        });

        Assert.True(service.TryStartManual().Accepted);
        var final = await TestWait.ForRefreshToCompleteAsync(service);

        Assert.False(final.Failed);
        var entries = TestLog.Entries(scope.RootPath).Where(entry => entry.Comp == "refresh.pipeline").ToList();
        Assert.All(entries, entry => Assert.Equal(ServerLogCategory.Job, entry.Cat));
        Assert.Equal(
            [
                (ServerLogLevel.Warn, "src-a", "first", 2, true, 31_000L),
                (ServerLogLevel.Info, "src-a", "second", 2, false, 2_000L)
            ],
            entries.Where(entry => entry.Op == "ListSource").Select(entry => (
                entry.Lvl,
                (string)entry.Data!["sourceId"]!,
                (string)entry.Data["listing"]!,
                (int)entry.Data["files"]!,
                (bool)entry.Data["slow"]!,
                (long)entry.Data["durationMs"]!)));

        // The first slow file is named by its item, and the rest are only counted.
        var slowChecks = entries.Where(entry => entry.Op == "CheckFile").ToList();
        Assert.Equal(2, slowChecks.Count);
        Assert.All(slowChecks, entry => Assert.Equal(ServerLogLevel.Warn, entry.Lvl));
        Assert.Equal(("src-a", 11_000L), ((string)slowChecks[0].Data!["sourceId"]!, (long)slowChecks[0].Data!["durationMs"]!));
        Assert.Contains((string)slowChecks[0].Data!["itemId"]!, new[] { "one", "two" });
        Assert.Equal((2, 15_000L), ((int)slowChecks[1].Data!["count"]!, (long)slowChecks[1].Data!["slowestMs"]!));

        Assert.Equal(
            [
                ("sourceRefresh", 33_000L), ("nameSortKeys", 0L), ("tmdbMetadata", 0L), ("fingerprintScan", 26_000L),
                ("videoProbe", 0L), ("loudnessScan", 0L), ("thumbnailGeneration", 0L)
            ],
            entries.Where(entry => entry.Op == "EndStage").Select(entry => ((string)entry.Data!["stage"]!, (long)entry.Data["durationMs"]!)));
        Assert.All(
            entries.Where(entry => entry.Op == "EndStage"),
            entry => Assert.Equal((final.RunId, ServerLogLevel.Info), ((string?)entry.Data!["runId"], entry.Lvl)));
        var end = Assert.Single(entries, entry => entry.Op == "EndRefresh");
        Assert.Equal((final.RunId, 59_000L), ((string?)end.Data!["runId"], (long)end.Data["durationMs"]!));
        Assert.DoesNotContain("private-source", File.ReadAllText(Path.Combine(scope.RootPath, "last.log")), StringComparison.Ordinal);
    }

    [Fact]
    public async Task AWalkThatFails_IsAWarning_OfItsSourceAndHowLongItTook()
    {
        using var scope = new DataFolderScope();
        var sourceDir = Directory.CreateDirectory(Path.Combine(scope.RootPath, "private-source")).FullName;
        CatalogSeed.Write(scope.RootPath, sources: [new SeedSource("src-a", sourceDir)]);
        var clock = new TestClock(new DateTimeOffset(2026, 12, 31, 12, 0, 0, TimeSpan.Zero));
        var service = CreateService(new ServerStateService(), scope.RootPath);
        service.SetTimeProvider(clock);
        service.SetMediaFileLister((root, _) =>
        {
            clock.Advance(TimeSpan.FromSeconds(7));
            throw new IOException($"The share at {root} went away.");
        });

        Assert.True(service.TryStartManual().Accepted);
        await TestWait.UntilAsync(() => service.GetStatus().Failed, "The run never failed.");

        var walk = Assert.Single(TestLog.Entries(scope.RootPath), entry => entry.Op == "ListSource");
        Assert.Equal(
            (ServerLogLevel.Warn, "src-a", "first", 7_000L, nameof(IOException)),
            (walk.Lvl, (string?)walk.Data!["sourceId"], (string?)walk.Data["listing"], (long)walk.Data["durationMs"]!, (string?)walk.Data["error"]!["type"]));
        Assert.DoesNotContain("private-source", File.ReadAllText(Path.Combine(scope.RootPath, "last.log")), StringComparison.Ordinal);
    }

    [Fact]
    public async Task SlowFileChecks_AreCounted_WhenTheRunIsCanceledPartWay()
    {
        using var scope = new DataFolderScope();
        var items = new List<SeedItem>();
        foreach (var id in new[] { "one", "two", "three" })
        {
            var path = Path.Combine(scope.RootPath, id + ".png");
            await WriteTinyPngAsync(path);
            items.Add(new SeedItem(id, path) { MediaType = 1 });
        }

        CatalogSeed.Write(scope.RootPath, items: items);
        var clock = new TestClock(new DateTimeOffset(2026, 12, 31, 12, 0, 0, TimeSpan.Zero));
        var service = CreateService(new ServerStateService(), scope.RootPath);
        service.SetTimeProvider(clock);
        using var cancel = new CancellationTokenSource();
        var checkedFiles = 0;
        service.SetFileChecker((path, check) =>
        {
            clock.Advance(RefreshPipelineService.SlowFileCheck + TimeSpan.FromSeconds(1));
            if (++checkedFiles == 2)
            {
                cancel.Cancel();
            }

            return check(path);
        });

        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => service.RunFingerprintStageAsync(cancel.Token));

        var slowChecks = TestLog.Entries(scope.RootPath).Where(entry => entry.Op == "CheckFile").ToList();
        Assert.Equal(2, slowChecks.Count);
        Assert.Equal(2, (int)slowChecks[1].Data!["count"]!);
    }

    // ffmpeg is missing for the loudness stage, and with only photos left to draw, the thumbnail stage never needs it.
    [Fact]
    public async Task AMissingTool_IsNamedOnlyByTheStagesThatNeededIt()
    {
        using var scope = new DataFolderScope();
        var videoPath = Path.Combine(scope.RootPath, "clip.mp4");
        await File.WriteAllBytesAsync(videoPath, [1, 2, 3]);
        CatalogSeed.Write(scope.RootPath, items: [new SeedItem("clip", videoPath)]);
        var service = CreateService(new ServerStateService(), scope.RootPath);
        service.SetMediaToolsAvailable(ffmpeg: false, ffprobe: true);
        await InvokeLoudnessStageAsync(service);
        File.Delete(videoPath);
        await service.RunThumbnailStageAsync(CancellationToken.None);

        Assert.Equal(
            [("loudnessScan", ServerLogLevel.Warn, "ffmpeg"), ("thumbnailGeneration", ServerLogLevel.Info, null)],
            TestLog.Entries(scope.RootPath)
                .Where(entry => entry.Op == "EndStage")
                .Select(entry => ((string)entry.Data!["stage"]!, entry.Lvl, (string?)entry.Data["missingTool"])));
    }

    [Fact]
    public async Task AStageWhoseToolIsMissing_EndsWithAWarningThatNamesIt()
    {
        using var scope = new DataFolderScope();
        var videoPath = Path.Combine(scope.RootPath, "clip.mp4");
        await File.WriteAllBytesAsync(videoPath, [1, 2, 3]);
        CatalogSeed.Write(scope.RootPath, items: [new SeedItem("clip", videoPath)]);
        var service = CreateService(new ServerStateService(), scope.RootPath);
        service.SetMediaToolsAvailable(ffmpeg: false, ffprobe: false);

        Assert.True(service.TryStartManual().Accepted);
        await TestWait.ForRefreshToCompleteAsync(service);

        var end = Assert.Single(TestLog.Entries(scope.RootPath), entry => entry.Op == "EndStage" && (string?)entry.Data!["stage"] == "videoProbe");
        Assert.Equal((ServerLogLevel.Warn, "ffprobe"), (end.Lvl, (string?)end.Data!["missingTool"]));
    }

    private static List<RefreshStatusSnapshot> PublishedRefreshStatuses(ServerStateService state) =>
        state.GetReplayAfter(0).Events
            .Select(e => e.Payload)
            .OfType<RefreshStatusChangedPayload>()
            .Select(payload => payload.Snapshot)
            .ToList();

    private static string[] ReadRefreshRunLogLines(string appDataDirectory)
    {
        return TestLog.Lines(appDataDirectory).Where(line => line.Contains("Library refresh run=", StringComparison.Ordinal)).ToArray();
    }

    private static string[] ReadKeptSourceLogLines(string appDataDirectory)
    {
        return TestLog.Lines(appDataDirectory).Where(line => line.Contains("lists no media files", StringComparison.Ordinal)).ToArray();
    }

    private static void InterlockedMax(ref int target, int value)
    {
        var seen = Volatile.Read(ref target);
        while (value > seen)
        {
            var previous = Interlocked.CompareExchange(ref target, value, seen);
            if (previous == seen)
            {
                return;
            }

            seen = previous;
        }
    }

    private static LibraryCatalogSnapshot LoadCatalog(string directory)
    {
        var opened = CatalogOpen.Open(directory);
        Assert.NotNull(opened.Session);
        return LibraryCatalogStore.Read(opened.Session.DatabasePath);
    }

    private static string ComputeSha256(string path)
    {
        using var stream = File.OpenRead(path);
        using var sha = SHA256.Create();
        return Convert.ToHexString(sha.ComputeHash(stream)).ToLowerInvariant();
    }

    private static readonly byte[] TinyPngBytes =
    [
        0x89,0x50,0x4E,0x47,0x0D,0x0A,0x1A,0x0A,0x00,0x00,0x00,0x0D,0x49,0x48,0x44,0x52,
        0x00,0x00,0x00,0x01,0x00,0x00,0x00,0x01,0x08,0x06,0x00,0x00,0x00,0x1F,0x15,0xC4,
        0x89,0x00,0x00,0x00,0x0D,0x49,0x44,0x41,0x54,0x78,0x9C,0x63,0xF8,0xCF,0xC0,0xF0,
        0x1F,0x00,0x05,0x00,0x01,0xFF,0x89,0x99,0x3D,0x1D,0x00,0x00,0x00,0x00,0x49,0x45,
        0x4E,0x44,0xAE,0x42,0x60,0x82
    ];

    private static Task WriteTinyPngAsync(string path)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        return File.WriteAllBytesAsync(path, TinyPngBytes);
    }

    private sealed class DataFolderScope : IDisposable
    {
        public string RootPath { get; }

        public DataFolderScope()
        {
            RootPath = Path.Combine(Path.GetTempPath(), "ReelRoulette.Tests", Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(RootPath);
        }

        public void Dispose()
        {
            try
            {
                if (Directory.Exists(RootPath))
                {
                    Directory.Delete(RootPath, recursive: true);
                }
            }
            catch
            {
                // best-effort cleanup only
            }
        }
    }

}
