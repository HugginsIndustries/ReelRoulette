using System.Net;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Http;
using Microsoft.Data.Sqlite;
using Microsoft.Extensions.Logging.Abstractions;
using ReelRoulette.Core.Library;
using ReelRoulette.Core.Randomization;
using ReelRoulette.Server.Auth;
using ReelRoulette.Server.Contracts;
using ReelRoulette.Server.Hosting;
using ReelRoulette.Server.Services;
using Xunit;

namespace ReelRoulette.Core.Tests;

/// <summary>
/// Importing a library while the server runs: the upload, its refusal when it isn't a library, the replace with its
/// source folder remap and the backup it takes first, recovery from a replace stopped part way, and how it keeps apart
/// from refreshes and from the requests that read the catalog.
/// </summary>
public sealed class LibraryImportTests : IDisposable
{
    private readonly string _root = Path.Combine(Path.GetTempPath(), "rr-library-import-tests", Guid.NewGuid().ToString("N"));
    private readonly string _serverDir;
    private readonly string _otherDir;
    private readonly string _videos;
    private readonly TestClock _clock = new(new DateTimeOffset(2026, 11, 29, 14, 32, 0, TimeSpan.Zero));

    public LibraryImportTests()
    {
        _serverDir = Path.Combine(_root, "server");
        _otherDir = Path.Combine(_root, "other");
        _videos = Path.Combine(_root, "media", "videos");
        Directory.CreateDirectory(_serverDir);
        Directory.CreateDirectory(_otherDir);
        Directory.CreateDirectory(_videos);
    }

    public void Dispose()
    {
        try
        {
            CatalogOpen.DeleteFolder(_root);
        }
        catch (IOException)
        {
        }
    }

    [Fact]
    public async Task Import_ReplacesTheRunningServersLibrary_AndLeavesSettingsBackupsAndThumbnailsAlone()
    {
        SeedServerLibrary();
        var settingsFile = Path.Combine(_serverDir, "core-settings.json");
        File.WriteAllText(settingsFile, """{"backup":{"enabled":true,"minimumBackupGapMinutes":360}}""");
        var thumbnail = Path.Combine(_serverDir, "thumbnails", "x1.jpg");
        Directory.CreateDirectory(Path.GetDirectoryName(thumbnail)!);
        File.WriteAllBytes(thumbnail, [0xFF, 0xD8, 0xFF]);
        var server = Server();
        var backupsBefore = BackupNames();
        Assert.Single(backupsBefore);
        Pick(server.Playback);
        Assert.Equal(["x1"], PickedItems(server, LibraryCatalogStore.DefaultProfileId));
        Assert.Equal(PlaylistWriteStatus.Done, server.Playlists.CreatePlaylist("Old", ["x1"], null, LibraryProfileView.Everything, null).Status);
        Assert.Equal(["Old x1"], Playlists(server));
        var revision = server.State.GetCurrentRevision();
        var settingsBefore = File.ReadAllBytes(settingsFile);

        var uploaded = await UploadAsync(server.Transfer, ExportOtherLibrary());

        Assert.Equal(StatusCodes.Status200OK, uploaded.StatusCode);
        // Each source by its name, the stored one or its folder's, with its folder, ordered by name ignoring case: not by
        // folder, which would put cats first, nor by case, which would put Beach first. The two named cats are ordered by
        // folder, not as they were added.
        Assert.Equal(
            [("archive", "/old/videos"), ("Beach", "/old/phone"), ("cats", "/backup/cats"), ("cats", "/old/cats")],
            uploaded.Upload!.Sources.Select(source => (source.Name, source.RootPath)).ToList());
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(uploaded.Upload), "LibraryImportUploadResponse");
        Assert.True(File.Exists(Path.Combine(_serverDir, LibraryCatalogTransferService.UploadFileName)));

        // The typed folder is stored resolved, as adding a source stores one, so a refresh compares paths with it.
        var typed = " " + Path.Combine(_root, "media", "other", "..", "videos") + Path.DirectorySeparatorChar + " ";
        var imported = await server.Transfer.ImportAsync(new LibraryImportRequest { Remap = [new SourceRemap { From = "/old/videos", To = typed }] });

        Assert.Equal(StatusCodes.Status204NoContent, imported.StatusCode);
        var session = server.Host.Session;
        Assert.Equal(
            [("src-cats", "/old/cats"), ("src-cats-backup", "/backup/cats"), ("src-phone", "/old/phone"), ("src-videos", _videos)],
            session.ReadSources().Select(source => (source.Id, source.RootPath)).OrderBy(source => source.Id).ToList());
        var item = session.ReadListedItem("y1")!;
        Assert.Equal(Path.Combine(_videos, "clip.mp4"), item.FullPath);
        Assert.Equal(("r1", 320, 180), (item.ThumbnailRevision, item.ThumbnailWidth, item.ThumbnailHeight));
        // Kids' last pick of y1 keeps its new folder, so Spread by folder still leaves it out.
        var pick = Assert.Single(session.ReadRandomPicks("kids").RecentPicks);
        Assert.Equal(("y1", _videos.ToLowerInvariant()), (pick.Id, pick.FolderKey));
        Assert.Empty(session.ReadItemsByIds(["x1"]));
        Assert.Equal(["New"], server.Presets.GetPresets(LibraryPresetKind.Filter).Select(preset => preset.Name));
        Assert.Contains(server.Profiles.GetProfileList().Profiles, profile => profile.Name == "Kids");
        Assert.Equal(["Trips y1"], Playlists(server));

        // Settings, backups, and thumbnails stay where they are, and the backup before the import holds the old library.
        Assert.Equal(settingsBefore, File.ReadAllBytes(settingsFile));
        Assert.True(File.Exists(thumbnail));
        var backups = BackupNames();
        Assert.Contains(backupsBefore[0], backups);
        var safety = Assert.Single(backups, name => name.EndsWith(".before-import", StringComparison.Ordinal));
        Assert.Equal("library.db.backup.2026-11-29_14-32-00_p0000.before-import", safety);
        Assert.Equal(["x1"], LibraryCatalogStore.Read(Path.Combine(_serverDir, "backups", safety)).Items.Select(row => row.Id));

        // The upload, and the files the replace used, are gone, and every client reads the library again.
        Assert.False(File.Exists(Path.Combine(_serverDir, LibraryCatalogTransferService.UploadFileName)));
        Assert.False(File.Exists(Path.Combine(_serverDir, LibraryCatalogStore.IncomingFileName)));
        Assert.False(File.Exists(Path.Combine(_serverDir, LibraryCatalogStore.PreviousFileName)));
        var resync = Assert.Single(server.State.GetReplayAfter(revision).Events, envelope => envelope.EventType == "resyncRequired");
        Assert.Equal("libraryReplaced", ((ResyncRequiredPayload)resync.Payload).Reason);
        AssertHasTheOtherLibrarysProfiles(server);
    }

    [Fact]
    public async Task Upload_ThatIsntALibrary_IsRefusedAndDeleted_AndTheLibraryStays()
    {
        SeedServerLibrary();
        var server = Server();
        var notes = Path.Combine(_root, "notes.db");
        File.WriteAllBytes(notes, Encoding.ASCII.GetBytes(new string('x', 40_000)));
        var otherDatabase = Path.Combine(_root, "other.db");
        using (var connection = new SqliteConnection($"Data Source={otherDatabase};Pooling=False"))
        {
            connection.Open();
            using var command = connection.CreateCommand();
            command.CommandText = "CREATE TABLE notes (id INTEGER PRIMARY KEY, text TEXT);";
            command.ExecuteNonQuery();
        }

        foreach (var file in new[] { notes, otherDatabase })
        {
            var refused = await UploadAsync(server.Transfer, file);

            Assert.Equal((StatusCodes.Status422UnprocessableEntity, "The file isn't a ReelRoulette library.", "not_a_library"), (refused.StatusCode, refused.Error, refused.Code));
            Assert.False(File.Exists(Path.Combine(_serverDir, LibraryCatalogTransferService.UploadFileName)));
        }

        var import = await server.Transfer.ImportAsync(null);
        Assert.Equal((StatusCodes.Status400BadRequest, "There's no uploaded file to import. Upload it again."), (import.StatusCode, import.Error));
        Assert.Equal(["x1"], server.Host.Session.ReadItemsByIds(["x1"]).Select(item => item.Id));
    }

    [Fact]
    public async Task Upload_ANewerVersionSaved_IsRefused()
    {
        SeedServerLibrary();
        var server = Server();
        var newer = ExportOtherLibrary();
        SetSchemaVersion(newer, LibraryCatalogStore.SchemaVersion + 1);

        var refused = await UploadAsync(server.Transfer, newer);

        Assert.Equal((StatusCodes.Status422UnprocessableEntity, "library_newer"), (refused.StatusCode, refused.Code));
    }

    [Theory]
    [InlineData(true, "x1")]
    [InlineData(false, "y1")]
    public async Task Import_StoppedPartWay_LeavesThePreviousLibraryOrTheNewOne_NeverAPartialOne(bool afterMovingPrevious, string expectedItem)
    {
        SeedServerLibrary();
        var server = Server();
        await UploadAsync(server.Transfer, ExportOtherLibrary());
        server.Transfer.ReplaceStop = afterMovingPrevious
            ? new LibraryCatalogReplaceOptions { StopAfterMovingPrevious = true }
            : new LibraryCatalogReplaceOptions { StopAfterPublishingIncoming = true };

        await server.Transfer.ImportAsync(null);

        // As the server starts again after a crash at that point.
        var reopened = CatalogOpen.Open(_serverDir);
        Assert.Equal(LibraryCatalogOpenStatus.Opened, reopened.Status);
        Assert.Equal([expectedItem], reopened.Snapshot()!.Items.Select(item => item.Id));
        Assert.False(File.Exists(Path.Combine(_serverDir, LibraryCatalogStore.IncomingFileName)));
        Assert.False(File.Exists(Path.Combine(_serverDir, LibraryCatalogStore.PreviousFileName)));
    }

    // Windows renames no open file, so the connection the library is kept open with closes before the files are renamed.
    // One still open would leave its log beside the library moved aside.
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Replace_ClosesTheLibraryBeforeItsFilesAreRenamed_AndKeepsTheNewOneOpenAfterwards(bool restore)
    {
        SeedServerLibrary();
        var export = ExportOtherLibrary();
        var backup = Path.GetFileName(PlaceBackup(export, _clock.Now.AddHours(-1), ".before-import"));
        var server = Server();
        AssertKeptOpen(server);
        server.Transfer.ReplaceStop = new LibraryCatalogReplaceOptions { StopAfterMovingPrevious = true };

        Assert.Equal(StatusCodes.Status500InternalServerError, (await ReplaceAsync()).StatusCode);

        Assert.Equal(["library.db.previous"], Directory.GetFiles(_serverDir, "library.db.previous*").Select(Path.GetFileName));

        File.Move(Path.Combine(_serverDir, LibraryCatalogStore.PreviousFileName), Path.Combine(_serverDir, LibraryCatalogStore.DatabaseFileName));
        server.Transfer.ReplaceStop = null;

        Assert.Equal(StatusCodes.Status204NoContent, (await ReplaceAsync()).StatusCode);

        Assert.Equal(["y1"], server.Host.Session.ReadItemsByIds(["x1", "y1"]).Select(item => item.Id));
        AssertKeptOpen(server);

        async Task<LibraryTransferOutcome> ReplaceAsync()
        {
            if (restore)
            {
                return await server.Transfer.ImportAsync(new LibraryImportRequest { Backup = backup });
            }

            await UploadAsync(server.Transfer, export);
            return await server.Transfer.ImportAsync(null);
        }
    }

    [Fact]
    public async Task Import_ThatCantMoveTheLibraryAside_KeepsTheLibraryBeforeItOpen()
    {
        SeedServerLibrary();
        var server = Server();
        await UploadAsync(server.Transfer, ExportOtherLibrary());
        // A folder where the library would be moved aside makes the rename fail.
        Directory.CreateDirectory(Path.Combine(_serverDir, LibraryCatalogStore.PreviousFileName));

        var failed = await server.Transfer.ImportAsync(null);

        Assert.Equal(StatusCodes.Status500InternalServerError, failed.StatusCode);
        Assert.Equal(["x1"], server.Host.Session.ReadItemsByIds(["x1", "y1"]).Select(item => item.Id));
        AssertKeptOpen(server);
    }

    /// <summary>The log stays after a call only while another connection holds the library open.</summary>
    private void AssertKeptOpen(ServerParts server)
    {
        Assert.True(server.Host.Session.CountItems() > 0);
        Assert.True(File.Exists(Path.Combine(_serverDir, LibraryCatalogStore.DatabaseFileName + "-wal")));
    }

    [Fact]
    public async Task Import_BacksUpTheCurrentLibraryFirst_EvenWithBackupsOffAndInsideTheGap()
    {
        File.WriteAllText(Path.Combine(_serverDir, "core-settings.json"), """{"backup":{"enabled":false,"minimumBackupGapMinutes":10080}}""");
        SeedServerLibrary();
        // A backup made a minute ago, well inside the week's gap.
        var recent = Path.GetFileName(PlaceBackup(ExportOtherLibrary(), _clock.Now.AddMinutes(-1)));
        var server = Server();
        Assert.Equal([recent], BackupNames());

        await UploadAsync(server.Transfer, ExportOtherLibrary());
        var imported = await server.Transfer.ImportAsync(null);

        Assert.Equal(StatusCodes.Status204NoContent, imported.StatusCode);
        Assert.Contains(recent, BackupNames());
        var safety = Assert.Single(BackupNames(), name => name != recent);
        Assert.EndsWith(".before-import", safety, StringComparison.Ordinal);
        Assert.Equal(["x1"], LibraryCatalogStore.Read(Path.Combine(_serverDir, "backups", safety)).Items.Select(item => item.Id));
    }

    [Fact]
    public async Task Import_DuringARefresh_IsRefusedAndTheLibraryStays_AndNoRefreshStartsDuringAnImport()
    {
        SeedServerLibrary();
        var server = Server();
        await UploadAsync(server.Transfer, ExportOtherLibrary());
        var hold = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        server.Refresh.HoldNextToolCheck(hold.Task);
        Assert.True(server.Refresh.TryStartManual().Accepted);
        await server.Refresh.ToolCheckEntered.WaitAsync(TestWait.Limit);

        var refused = await server.Transfer.ImportAsync(null);

        Assert.Equal((StatusCodes.Status409Conflict, "A refresh is running."), (refused.StatusCode, refused.Error));
        Assert.Equal(["x1"], server.Host.Session.ReadItemsByIds(["x1"]).Select(item => item.Id));
        Assert.False(File.Exists(Path.Combine(_serverDir, LibraryCatalogStore.IncomingFileName)));
        // The admin section offers no retry, so the upload goes.
        Assert.False(File.Exists(Path.Combine(_serverDir, LibraryCatalogTransferService.UploadFileName)));
        server.Refresh.CancelRunsForShutdown();
        hold.SetResult();

        // A hold refuses a refresh started by hand with its own sentence, the import's fitting a restore too, and another
        // hold meanwhile with it as well, so a source's move during an import says why.
        var server2 = Server();
        using (var importHold = server2.Refresh.TryHoldRuns(LibraryCatalogTransferService.Replacing, out var heldBy))
        {
            Assert.NotNull(importHold);
            Assert.Null(heldBy);
            var start = server2.Refresh.TryStartManual();
            Assert.Equal((false, "The library is being replaced."), (start.Accepted, start.Message));
            Assert.Null(server2.Refresh.TryHoldRuns(LibrarySourceService.Moving, out var otherHeldBy));
            Assert.Equal("The library is being replaced.", otherHeldBy);
        }

        Assert.True(server2.Refresh.TryStartManual().Accepted);
        server2.Refresh.CancelRunsForShutdown();
    }

    [Fact]
    public async Task Import_WaitsForABackupInFlight_ThenBacksUpTheLibraryAndReplacesIt()
    {
        File.WriteAllText(Path.Combine(_serverDir, "core-settings.json"), """{"backup":{"enabled":true,"minimumBackupGapMinutes":60}}""");
        SeedServerLibrary();
        var server = Server();
        // The startup backup is made two hours old, by its name and its file times, so the next catalog write starts a
        // scheduled backup at once.
        var twoHoursAgo = DateTimeOffset.Now.AddHours(-2);
        var startupPath = PlaceBackup(Path.Combine(_serverDir, "backups", Assert.Single(BackupNames())), twoHoursAgo);
        File.Delete(Path.Combine(_serverDir, "backups", BackupNames().Single(name => Path.Combine(_serverDir, "backups", name) != startupPath)));
        var startup = Path.GetFileName(startupPath);
        await UploadAsync(server.Transfer, ExportOtherLibrary());
        var hold = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var entered = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        LibraryCatalogBackup.HoldNextAttempt(server.Host.Session.DatabasePath, hold.Task, entered);
        server.Host.Session.SetItemsFlag(["x1"], CatalogItemFlag.Favorite, true);
        await entered.Task.WaitAsync(TestWait.Limit);

        var import = Task.Run(() => server.Transfer.ImportAsync(null));
        await Task.Delay(150);
        Assert.False(import.IsCompleted);
        Assert.Equal(["x1"], server.Host.Session.ReadItemsByIds(["x1"]).Select(item => item.Id));
        Assert.DoesNotContain(BackupNames(), name => name.EndsWith(".before-import", StringComparison.Ordinal));

        hold.SetResult();
        Assert.Equal(StatusCodes.Status204NoContent, (await import.WaitAsync(TestWait.Limit)).StatusCode);

        // The scheduled backup copied the library it was started for, the favorite included, before the import replaced it.
        var scheduled = Assert.Single(BackupNames(), name => name != startup && !name.EndsWith(".before-import", StringComparison.Ordinal));
        var copied = Assert.Single(LibraryCatalogStore.Read(Path.Combine(_serverDir, "backups", scheduled)).Items);
        Assert.Equal(("x1", true), (copied.Id, copied.IsFavorite));
        var safety = Assert.Single(BackupNames(), name => name.EndsWith(".before-import", StringComparison.Ordinal));
        Assert.Equal(["x1"], LibraryCatalogStore.Read(Path.Combine(_serverDir, "backups", safety)).Items.Select(item => item.Id));
        Assert.Equal(["y1"], server.Host.Session.ReadItemsByIds(["y1"]).Select(item => item.Id));
    }

    [Fact]
    public async Task SafetyBackups_StayOutOfTheBackupsKept_AndTheNewestTwoOfThemStay()
    {
        // Eight scheduled backups, the default count, all inside a week's gap, so no new one is taken.
        File.WriteAllText(Path.Combine(_serverDir, "core-settings.json"), """{"backup":{"enabled":true,"minimumBackupGapMinutes":10080,"numberOfBackups":8}}""");
        SeedServerLibrary();
        var export = ExportOtherLibrary();
        var scheduled = Enumerable.Range(1, 8).Select(hours => Path.GetFileName(PlaceBackup(export, DateTimeOffset.Now.AddHours(-hours)))).ToList();
        var olderSafety = Path.GetFileName(PlaceBackup(export, _clock.Now.AddHours(-2), ".before-import"));
        var newerSafety = Path.GetFileName(PlaceBackup(export, _clock.Now.AddHours(-1), ".before-restore"));
        var server = Server();

        // Restoring the oldest scheduled backup keeps it and the other seven, and the third safety backup drops the oldest.
        var restored = await server.Transfer.ImportAsync(new LibraryImportRequest { Backup = scheduled[^1] });

        Assert.Equal(StatusCodes.Status204NoContent, restored.StatusCode);
        Assert.Equal(
            [.. scheduled, newerSafety, "library.db.backup.2026-11-29_14-32-00_p0000.before-restore"],
            BackupNames().OrderBy(name => name.Contains(".before-", StringComparison.Ordinal) ? 1 : 0).ThenBy(name => scheduled.IndexOf(name)).ThenBy(name => name, StringComparer.Ordinal).ToList());
        Assert.DoesNotContain(olderSafety, BackupNames());
    }

    [Fact]
    public async Task Restore_OfTheOlderSafetyBackup_ThatFails_KeepsThatBackup()
    {
        SeedServerLibrary();
        var export = ExportOtherLibrary();
        var older = Path.GetFileName(PlaceBackup(export, _clock.Now.AddHours(-2), ".before-import"));
        var newer = Path.GetFileName(PlaceBackup(export, _clock.Now.AddHours(-1), ".before-restore"));
        var server = Server();
        server.Transfer.ReplaceStop = new LibraryCatalogReplaceOptions { StopAfterMovingPrevious = true };

        var failed = await server.Transfer.ImportAsync(new LibraryImportRequest { Backup = older });

        // The backups are rotated only once a replace has succeeded, so the backup a failed restore read stays.
        Assert.Equal(StatusCodes.Status500InternalServerError, failed.StatusCode);
        Assert.Contains(older, BackupNames());
        Assert.Contains(newer, BackupNames());
    }

    // Only rotation trims the scheduled backups, which the count and daily retention would here, and never while backups
    // are off, so the replace keeps only the backups taken before an import, a restore, or an upgrade to their newest two.
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Replace_WithBackupsOff_LeavesTheScheduledBackups_ThoughDailyRetentionIsOn_AndKeepsTheNewestTwoSafetyBackups(bool restore)
    {
        File.WriteAllText(Path.Combine(_serverDir, "core-settings.json"), """{"backup":{"enabled":false,"numberOfBackups":1,"dailyBackupDays":7}}""");
        SeedServerLibrary();
        var placed = PlaceBackupsToRotate();
        var server = Server();

        var replaced = await ReplaceAsync(server, restore, placed.KeptDaily);

        Assert.Equal(StatusCodes.Status204NoContent, replaced.StatusCode);
        Assert.Equal([.. placed.Scheduled, placed.NewerSafety, SafetyBackupTakenNow(restore)], BackupNames());
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Replace_WithBackupsOn_RotatesTheBackups_AsAScheduledBackupDoes(bool restore)
    {
        // A backup an hour ago by the server's own clock, inside the week's gap, so the server takes no scheduled backup
        // as it starts or after the replace, and only the replace rotates.
        File.WriteAllText(Path.Combine(_serverDir, "core-settings.json"), """{"backup":{"enabled":true,"minimumBackupGapMinutes":10080,"numberOfBackups":1,"dailyBackupDays":7}}""");
        SeedServerLibrary();
        var placed = PlaceBackupsToRotate();
        var recent = Path.GetFileName(PlaceBackup(ExportOtherLibrary(), DateTimeOffset.Now.AddHours(-1)));
        var server = Server();

        var replaced = await ReplaceAsync(server, restore, placed.KeptDaily);

        // The count keeps the newest current-version backup, the recent one, and daily retention the newest of 11-28.
        Assert.Equal(StatusCodes.Status204NoContent, replaced.StatusCode);
        Assert.Equal(
            new[] { recent, placed.KeptDaily, placed.NewerSafety, SafetyBackupTakenNow(restore) }.Order(StringComparer.Ordinal),
            BackupNames());
    }

    [Fact]
    public async Task Import_WithTheReplacedLibraryLeftAsideByAnEarlierOne_StillReplacesTheLibrary()
    {
        SeedServerLibrary();
        var server = Server();
        // As when deleting the file an earlier import moved aside failed, as a virus scan holding it briefly can make it.
        File.Copy(ExportOtherLibrary(), Path.Combine(_serverDir, LibraryCatalogStore.PreviousFileName));
        await UploadAsync(server.Transfer, ExportOtherLibrary());

        var imported = await server.Transfer.ImportAsync(null);

        Assert.Equal(StatusCodes.Status204NoContent, imported.StatusCode);
        Assert.Equal(["y1"], server.Host.Session.ReadItemsByIds(["y1"]).Select(item => item.Id));
        Assert.False(File.Exists(Path.Combine(_serverDir, LibraryCatalogStore.PreviousFileName)));
    }

    [Fact]
    public async Task Import_AttachesBackupsToTheNewLibrary_BeforeRequestsWaitingAtTheGateGoIn()
    {
        SeedServerLibrary();
        var server = Server();
        await UploadAsync(server.Transfer, ExportOtherLibrary());
        bool? attachedAsRequestsGoIn = null;
        server.Transfer.RequestsLetIn = () => attachedAsRequestsGoIn = server.Host.Session.AfterSuccessfulWrite != null;

        Assert.Equal(StatusCodes.Status204NoContent, (await server.Transfer.ImportAsync(null)).StatusCode);

        // A write that waited at the gate commits on the new library, so its backup follows it.
        Assert.True(attachedAsRequestsGoIn);
    }

    [Fact]
    public void ScheduledBackup_IsntHeldBackByARecentSafetyBackup()
    {
        File.WriteAllText(Path.Combine(_serverDir, "core-settings.json"), """{"backup":{"enabled":true,"minimumBackupGapMinutes":60}}""");
        SeedServerLibrary();
        var export = ExportOtherLibrary();
        PlaceBackup(export, _clock.Now.AddHours(-3));
        PlaceBackup(export, _clock.Now.AddMinutes(-5), ".before-import");

        var coreSettings = new CoreSettingsService(new ServerRuntimeOptions(), TestLog.Logger<CoreSettingsService>(_serverDir), _serverDir);
        LibraryCatalogBackup.TryCreate(Path.Combine(_serverDir, "library.db"), _serverDir, coreSettings, TestLog.Logger<LibraryCatalogHost>(_serverDir), _clock);

        Assert.Contains("library.db.backup.2026-11-29_14-32-00_p0000", BackupNames());
    }

    [Fact]
    public async Task Import_StartsTheRefreshStatusOver_SinceTheLastRunDescribedTheLibraryBefore()
    {
        SeedServerLibrary();
        var server = Server();
        Assert.True(server.Refresh.TryStartManual().Accepted);
        await TestWait.ForRefreshToCompleteAsync(server.Refresh);
        await UploadAsync(server.Transfer, ExportOtherLibrary());
        var revision = server.State.GetCurrentRevision();

        Assert.Equal(StatusCodes.Status204NoContent, (await server.Transfer.ImportAsync(null)).StatusCode);

        var status = server.Refresh.GetStatus();
        Assert.Equal((false, (string?)null, (DateTimeOffset?)null), (status.IsRunning, status.RunId, status.CompletedUtc));
        Assert.Contains(server.State.GetReplayAfter(revision).Events, envelope => envelope.EventType == "refreshStatusChanged");
    }

    [Fact]
    public void CatalogGate_IsEnteredByCatalogRoutes_AndNotByTheStreamsTheExportOrTheImport()
    {
        foreach (var path in new[] { "/api/events", "/api/media/token-1", "/api/thumbnail/item-1", "/api/poster/item-1", "/api/library/catalog-checkpoint", "/api/library/import", "/api/library/import/upload", "/api/library/import/cancel" })
        {
            Assert.False(LibraryRouteGate.EntersCatalogGate(new PathString(path)), path);
        }

        foreach (var path in new[] { "/api/library/query", "/api/random", "/api/presets", "/api/library/backups" })
        {
            Assert.True(LibraryRouteGate.EntersCatalogGate(new PathString(path)), path);
        }

        Assert.False(LibraryRouteGate.EntersCatalogGate(new PathString("/control/status")));
    }

    [Fact]
    public async Task Import_WaitsForTheRequestsInFlight_AndHoldsNewOnesUntilTheNewLibraryOpens()
    {
        SeedServerLibrary();
        var server = Server();
        await UploadAsync(server.Transfer, ExportOtherLibrary());
        var inFlight = await server.Gate.EnterAsync(CancellationToken.None);

        var import = server.Transfer.ImportAsync(null);
        await Task.Delay(100);
        Assert.False(import.IsCompleted);
        var arriving = server.Gate.EnterAsync(CancellationToken.None).AsTask();
        await Task.Delay(50);
        Assert.False(arriving.IsCompleted);
        Assert.Equal(["x1"], server.Host.Session.ReadItemsByIds(["x1"]).Select(item => item.Id));

        inFlight.Dispose();
        Assert.Equal(StatusCodes.Status204NoContent, (await import.WaitAsync(TestWait.Limit)).StatusCode);
        using (await arriving.WaitAsync(TestWait.Limit))
        {
            Assert.Equal(["y1"], server.Host.Session.ReadItemsByIds(["y1"]).Select(item => item.Id));
        }
    }

    [Fact]
    public async Task Import_ThatRequestsInFlightKeepWaiting_IsRefusedAndTheLibraryStays()
    {
        SeedServerLibrary();
        var server = Server();
        server.Transfer.RequestWait = TimeSpan.FromMilliseconds(50);
        await UploadAsync(server.Transfer, ExportOtherLibrary());

        using (await server.Gate.EnterAsync(CancellationToken.None))
        {
            var refused = await server.Transfer.ImportAsync(null);
            Assert.Equal((StatusCodes.Status409Conflict, "The library is busy. Try again in a moment."), (refused.StatusCode, refused.Error));
        }

        Assert.Equal(["x1"], server.Host.Session.ReadItemsByIds(["x1"]).Select(item => item.Id));
        Assert.False(File.Exists(Path.Combine(_serverDir, LibraryCatalogStore.IncomingFileName)));
        Assert.False(File.Exists(Path.Combine(_serverDir, LibraryCatalogTransferService.UploadFileName)));
        // A request that comes after goes straight in.
        using var entry = await server.Gate.EnterAsync(CancellationToken.None).AsTask().WaitAsync(TestWait.Limit);
    }

    [Fact]
    public async Task Import_IntoAServerWithoutALibrary_OpensTheImportedOne()
    {
        // Only backups are left, so the server runs without a library.
        Directory.CreateDirectory(Path.Combine(_serverDir, "backups"));
        File.Copy(ExportOtherLibrary(), Path.Combine(_serverDir, "backups", "library.db.backup.2026-11-28_06-00-00_p0000"));
        var server = Server();
        Assert.False(server.Host.HasLibrary);

        await UploadAsync(server.Transfer, ExportOtherLibrary());
        var imported = await server.Transfer.ImportAsync(null);

        Assert.Equal(StatusCodes.Status204NoContent, imported.StatusCode);
        Assert.Equal(("ready", true), (server.Host.StateName, server.Host.HasLibrary));
        Assert.Equal(["y1"], server.Host.Session.ReadItemsByIds(["y1"]).Select(item => item.Id));
        Assert.Equal(["New"], server.Presets.GetPresets(LibraryPresetKind.Filter).Select(preset => preset.Name));
        Assert.DoesNotContain(BackupNames(), name => name.EndsWith(".before-import", StringComparison.Ordinal));
        Assert.Null(LibraryRouteGate.Refusal(new PathString("/api/library/query"), server.Host));
    }

    [Fact]
    public void ImportRoutes_FromAnotherMachine_NeedAControlSessionOrTheControlToken()
    {
        SeedServerLibrary();
        var server = Server();
        var options = new ServerRuntimeOptions();
        var settings = new CoreSettingsService(options, TestLog.Logger<CoreSettingsService>(_serverDir), _serverDir);

        var refused = ServerHostComposition.CancelLibraryImport(Lan(), options, new ServerSessionStore(), settings, server.Transfer);

        Assert.Equal(StatusCodes.Status403Forbidden, ((IStatusCodeHttpResult)refused).StatusCode);
        var body = OpenApiSpec.SerializeAsServer(((IValueHttpResult)refused).Value);
        Assert.Equal("Replacing the library is an admin action, which needs the server's control token.", body.GetProperty("error").GetString());
        Assert.Equal("control_token_required", body.GetProperty("code").GetString());
    }

    [Fact]
    public void SourcePathCheck_ForAnImport_ChecksOnlyThatTheFolderIsOnTheServer_WithOrWithoutALibrary()
    {
        CatalogSeed.Write(_serverDir, sources: [new SeedSource("src-videos", _videos, "Videos")]);
        var server = Server();

        Assert.Equal("That folder is already a source.", server.Sources.CheckPath(_videos));
        Assert.Null(server.Sources.CheckPath(_videos, forImport: true));
        Assert.Equal("No folder on the server has that path.", server.Sources.CheckPath(Path.Combine(_root, "missing"), forImport: true));
        Assert.StartsWith("Use a full path on the server", server.Sources.CheckPath("videos", forImport: true));

        CatalogOpen.DeleteFolder(_serverDir);
        Directory.CreateDirectory(Path.Combine(_serverDir, "backups"));
        File.WriteAllBytes(Path.Combine(_serverDir, "backups", "library.db.backup.2026-11-28_06-00-00_p0000"), [1]);
        var withoutLibrary = Server();
        Assert.False(withoutLibrary.Host.HasLibrary);
        Assert.Null(withoutLibrary.Sources.CheckPath(_videos, forImport: true));
    }

    [Fact]
    public void BackupList_PutsTheBackupsTakenBeforeAReplaceOrAnUpgradeFirst_ThenTheOthersNewestFirst_AndMarksTheOnesKeptOnlyDaily()
    {
        // Backups off, so the server takes no startup backup; the list doesn't depend on it.
        File.WriteAllText(Path.Combine(_serverDir, "core-settings.json"), """{"backup":{"enabled":false,"numberOfBackups":2,"dailyBackupDays":7}}""");
        SeedServerLibrary();
        var export = ExportOtherLibrary();
        PlaceBackup(export, At(25, 6));
        PlaceBackup(export, At(28, 18));
        PlaceBackup(export, At(29, 5), ".before-import");
        PlaceBackup(export, At(29, 6));
        PlaceBackup(export, At(27, 18), ".before-upgrade");
        var newer = PlaceBackup(export, At(27, 6));
        SetSchemaVersion(newer, LibraryCatalogStore.SchemaVersion + 1);
        File.WriteAllText(Path.Combine(_serverDir, "backups", "library.db.backup.notes"), "not a catalog");
        File.WriteAllText(Path.Combine(_serverDir, "backups", "core-settings.json.backup.2026-11-29_06-00-00_p0000"), "{}");
        var server = Server();

        var list = server.Transfer.ListBackups();

        // The ones before the import and the upgrade come first, though a scheduled backup came after each. They are kept
        // apart from the count, which keeps the two newest scheduled backups, and daily retention keeps 11-25 beyond them.
        Assert.Equal(
            [
                ("library.db.backup.2026-11-29_05-00-00_p0000.before-import", At(29, 5), "import", false),
                ("library.db.backup.2026-11-27_18-00-00_p0000.before-upgrade", At(27, 18), "upgrade", false),
                ("library.db.backup.2026-11-29_06-00-00_p0000", At(29, 6), null, false),
                ("library.db.backup.2026-11-28_18-00-00_p0000", At(28, 18), null, false),
                ("library.db.backup.2026-11-25_06-00-00_p0000", At(25, 6), null, true)
            ],
            list.Backups.Select(backup => (backup.Name, backup.CreatedAt, backup.TakenBefore, backup.Daily)).ToList());
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(list), "LibraryBackupListResponse");
    }

    [Fact]
    public async Task Restore_ReplacesTheLibraryWithTheBackup_AfterBackingUpTheCurrentOne_EvenWithBackupsOff()
    {
        File.WriteAllText(Path.Combine(_serverDir, "core-settings.json"), """{"backup":{"enabled":false}}""");
        SeedServerLibrary();
        var server = Server();
        Pick(server.Playback);
        Assert.Equal(PlaylistWriteStatus.Done, server.Playlists.CreatePlaylist("Old", ["x1"], null, LibraryProfileView.Everything, null).Status);
        Assert.Equal(["Old x1"], Playlists(server));
        var backup = Path.GetFileName(PlaceBackup(ExportOtherLibrary(), At(28, 6)));
        var revision = server.State.GetCurrentRevision();

        var restored = await server.Transfer.ImportAsync(new LibraryImportRequest { Backup = backup, Remap = [new SourceRemap { From = "/old/videos", To = _videos }] });

        Assert.Equal(StatusCodes.Status204NoContent, restored.StatusCode);
        Assert.Equal(["y1"], server.Host.Session.ReadItemsByIds(["y1"]).Select(item => item.Id));
        Assert.Equal(["Trips y1"], Playlists(server));
        AssertHasTheOtherLibrarysProfiles(server);
        // A backup is the server's own, so its source folders keep their paths.
        Assert.Contains(server.Host.Session.ReadSources(), source => source.RootPath == "/old/videos");
        var list = server.Transfer.ListBackups().Backups;
        Assert.Equal(("library.db.backup.2026-11-29_14-32-00_p0000.before-restore", "restore"), (list[0].Name, list[0].TakenBefore));
        Assert.Equal(["x1"], LibraryCatalogStore.Read(Path.Combine(_serverDir, "backups", list[0].Name)).Items.Select(item => item.Id));
        Assert.Contains(list, entry => entry.Name == backup);
        Assert.Contains(server.State.GetReplayAfter(revision).Events, envelope => envelope.EventType == "resyncRequired");
    }

    [Theory]
    [InlineData("library.db.backup.2026-11-01_06-00-00_p0000")]
    [InlineData("../library.db")]
    [InlineData("core-settings.json.backup.2026-11-29_06-00-00_p0000")]
    public async Task Restore_OfABackupARestoreCantOpen_IsRefusedAndTheLibraryStays(string name)
    {
        SeedServerLibrary();
        var server = Server();
        Directory.CreateDirectory(Path.Combine(_serverDir, "backups"));
        File.WriteAllText(Path.Combine(_serverDir, "backups", "core-settings.json.backup.2026-11-29_06-00-00_p0000"), "{}");

        var refused = await server.Transfer.ImportAsync(new LibraryImportRequest { Backup = name });

        Assert.Equal((StatusCodes.Status400BadRequest, "That backup is no longer on the server."), (refused.StatusCode, refused.Error));
        Assert.Equal(["x1"], server.Host.Session.ReadItemsByIds(["x1"]).Select(item => item.Id));
    }

    /// <summary>The server's library: one source and one item, x1, with the preset Old.</summary>
    private void SeedServerLibrary()
    {
        CatalogSeed.Write(
            _serverDir,
            sources: [new SeedSource("src-a", "/media/a")],
            items: [new SeedItem("x1", "/media/a/x1.mp4") { SourceId = "src-a", RelativePath = "x1.mp4" }],
            presets: [new SeedPreset("Old", """{"favoritesMode":"only"}""")]);
    }

    /// <summary>
    /// Another machine's library, exported: four sources, two of them named and the other two in folders of the same name,
    /// an item y1 with its thumbnail revision and size, the preset New, the playlist Trips, holding y1, and the profile
    /// Kids, which has a dark theme, shuffle off, a filter, and a pick of y1.
    /// </summary>
    private string ExportOtherLibrary()
    {
        var directory = Path.Combine(_otherDir, Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(directory);
        CatalogSeed.Write(
            directory,
            sources:
            [
                new SeedSource("src-videos", "/old/videos", "archive"),
                new SeedSource("src-phone", "/old/phone", "Beach"),
                new SeedSource("src-cats", "/old/cats"),
                new SeedSource("src-cats-backup", "/backup/cats")
            ],
            items: [new SeedItem("y1", "/old/videos/clip.mp4") { SourceId = "src-videos", RelativePath = "clip.mp4", ThumbnailRevision = "r1", ThumbnailWidth = 320, ThumbnailHeight = 180 }],
            presets: [new SeedPreset("New", """{"blacklistedMode":"only"}""")]);
        var session = CatalogOpen.Open(directory).Session!;
        session.CreatePlaylist("trips", "Trips", null, ["y1"]);
        session.CreateProfile(new LibraryCatalogProfile { Id = "kids", Name = "Kids", Color = "#3e7bfa" });
        Assert.True(session.MergeProfileValues("kids", LibraryPresetKind.Settings, new JsonObject { ["appearance.theme"] = "dark" }));
        Assert.True(session.MergeProfileValues("kids", LibraryPresetKind.Randomization, new JsonObject { ["shuffle"] = false }));
        Assert.True(session.SetProfileFilter("kids", KidsFilter));
        Assert.True(session.SaveRandomPick("kids", new RandomPickChange([], "y1", At(28, 12).UtcDateTime, "/old/videos")));
        var export = Path.Combine(directory, "export.db");
        LibraryCatalogStore.WriteCheckpoint(session.DatabasePath, export);
        return export;
    }

    private static readonly LibraryProfileFilter KidsFilter = new("""{"onlyUnrated":true}""", null, false);

    /// <summary>Checks that the server's profiles keep what the exported library's do, and nothing the replaced one had.</summary>
    private static void AssertHasTheOtherLibrarysProfiles(ServerParts server)
    {
        Assert.Equal(
            new LibraryProfileState(
                new LibraryProfileValues("""{"appearance.theme":"dark"}""", null, false),
                new LibraryProfileValues("""{"shuffle":false}""", null, false),
                KidsFilter),
            server.Profiles.ReadState("kids"));
        Assert.Equal(["y1"], PickedItems(server, "kids"));
        Assert.Empty(PickedItems(server, LibraryCatalogStore.DefaultProfileId));
    }

    private static IEnumerable<string> PickedItems(ServerParts server, string profileId) =>
        server.Host.Session.ReadRandomPicks(profileId).Picks.Keys;

    /// <summary>The server's playlists, as "name item,item" in order.</summary>
    private static IEnumerable<string> Playlists(ServerParts server) =>
        server.Playlists.GetPlaylists(LibraryProfileView.Everything).Select(playlist => $"{playlist.Name} {string.Join(",", playlist.ItemIds)}");

    private static DateTimeOffset At(int day, int hour) => new(2026, 11, day, hour, 0, 0, TimeSpan.Zero);

    /// <summary>Copies <paramref name="catalog"/> into the server's backups, named and dated as a backup made <paramref name="when"/>.</summary>
    private string PlaceBackup(string catalog, DateTimeOffset when, string nameEnding = "")
    {
        var directory = Path.Combine(_serverDir, "backups");
        Directory.CreateDirectory(directory);
        var path = Path.Combine(directory, "library.db.backup." + ReelRoulette.Core.Storage.BackupFileNaming.FormatForBackupSuffix(when) + nameEnding);
        File.Copy(catalog, path);
        File.SetCreationTimeUtc(path, when.UtcDateTime);
        File.SetLastWriteTimeUtc(path, when.UtcDateTime);
        return path;
    }

    /// <summary>
    /// Backups for rotation to trim, with the clock's 11-29 as today, the count at one, and daily retention of seven days:
    /// current-version scheduled backups from 11-10, outside the window, and from 11-28 at 06:00 and 18:00, of which daily
    /// retention keeps the later; an older-version one from 11-05, outside the window; and the backups taken before an
    /// import and a restore at 05:00 and 06:00 today.
    /// </summary>
    private PlacedBackups PlaceBackupsToRotate()
    {
        var export = ExportOtherLibrary();
        var outsideTheWindow = Path.GetFileName(PlaceBackup(export, At(10, 6)));
        var earlierThatDay = Path.GetFileName(PlaceBackup(export, At(28, 6)));
        var keptDaily = Path.GetFileName(PlaceBackup(export, At(28, 18)));
        var olderVersion = "library.db.backup." + ReelRoulette.Core.Storage.BackupFileNaming.FormatForBackupSuffix(At(5, 6));
        CatalogSeed.WriteAtVersion(Path.Combine(_serverDir, "backups"), LibraryCatalogStore.SchemaVersion - 1, olderVersion, standalone: true);
        PlaceBackup(export, At(29, 5), ".before-import");
        var newerSafety = Path.GetFileName(PlaceBackup(export, At(29, 6), ".before-restore"));
        Assert.Equal(LibraryCatalogStore.CatalogFileInspection.Older, LibraryCatalogStore.InspectCatalogFile(Path.Combine(_serverDir, "backups", olderVersion)));
        return new PlacedBackups([olderVersion, outsideTheWindow, earlierThatDay, keptDaily], keptDaily, newerSafety);
    }

    /// <summary>
    /// The scheduled backups <see cref="PlaceBackupsToRotate"/> placed, ordered by name, the one daily retention keeps, and
    /// the newer of the two backups taken before an import or a restore.
    /// </summary>
    private sealed record PlacedBackups(string[] Scheduled, string KeptDaily, string NewerSafety);

    /// <summary>The name of the backup an import, or a restore, takes of the library it replaces, at the clock's time.</summary>
    private static string SafetyBackupTakenNow(bool restore) =>
        "library.db.backup.2026-11-29_14-32-00_p0000" + (restore ? ".before-restore" : ".before-import");

    /// <summary>Replaces the server's library with the other machine's, by an import of its export or a restore of <paramref name="backup"/>.</summary>
    private async Task<LibraryTransferOutcome> ReplaceAsync(ServerParts server, bool restore, string backup)
    {
        if (restore)
        {
            return await server.Transfer.ImportAsync(new LibraryImportRequest { Backup = backup });
        }

        await UploadAsync(server.Transfer, ExportOtherLibrary());
        return await server.Transfer.ImportAsync(null);
    }

    private static void SetSchemaVersion(string path, int version)
    {
        using var connection = new SqliteConnection($"Data Source={path};Pooling=False");
        connection.Open();
        using var command = connection.CreateCommand();
        command.CommandText = $"PRAGMA user_version = {version};";
        command.ExecuteNonQuery();
    }

    private static async Task<LibraryTransferOutcome> UploadAsync(LibraryCatalogTransferService transfer, string file)
    {
        await using var body = File.OpenRead(file);
        return await transfer.StageUploadAsync(body, CancellationToken.None);
    }

    private string[] BackupNames()
    {
        var directory = Path.Combine(_serverDir, "backups");
        return Directory.Exists(directory)
            ? [.. Directory.GetFiles(directory, "library.db.backup.*").Select(path => Path.GetFileName(path)!).Order(StringComparer.Ordinal)]
            : [];
    }

    private static void Pick(LibraryPlaybackService playback)
    {
        var request = JsonSerializer.Deserialize<RandomRequest>("""{"filterState":{}}""", new JsonSerializerOptions(JsonSerializerDefaults.Web))!;
        Assert.True(playback.TrySelectRandom(request, out _, out var statusCode, out var error), $"{statusCode} {error}");
    }

    [Fact]
    public async Task CancelingAnImport_IsLogged_OnlyWhenAnUploadWaits()
    {
        SeedServerLibrary();
        var server = Server();
        server.Transfer.CancelUpload();
        Assert.DoesNotContain(TestLog.Entries(_serverDir), entry => entry.Op == "CancelImport");

        Assert.Null((await UploadAsync(server.Transfer, ExportOtherLibrary())).Error);
        server.Transfer.CancelUpload();

        var entry = Assert.Single(TestLog.Entries(_serverDir), entry => entry.Op == "CancelImport");
        Assert.Equal((ServerLogLevel.Info, ServerLogCategory.Job, "storage"), (entry.Lvl, entry.Cat, entry.Comp));
    }

    [Fact]
    public async Task AnUploadWhoseHeadersSayItsTooLarge_IsRefusedUnread_AndLogged()
    {
        var server = Server();
        var context = new DefaultHttpContext();
        context.Connection.RemoteIpAddress = IPAddress.Loopback;
        context.Connection.LocalIpAddress = IPAddress.Loopback;
        context.Request.ContentLength = LibraryCatalogTransferService.UploadLimitBytes + 1;

        var result = await ServerHostComposition.UploadLibrary(
            context,
            new ServerRuntimeOptions(),
            new ServerSessionStore(),
            new CoreSettingsService(new ServerRuntimeOptions(), TestLog.Logger<CoreSettingsService>(_serverDir), _serverDir),
            server.Transfer);

        Assert.Equal(StatusCodes.Status413PayloadTooLarge, Assert.IsAssignableFrom<IStatusCodeHttpResult>(result).StatusCode);
        var entry = Assert.Single(TestLog.Entries(_serverDir), entry => entry.Op == "UploadLibrary");
        Assert.Equal((ServerLogLevel.Warn, "tooLarge"), (entry.Lvl, (string?)entry.Data!["reason"]));
    }

    private static DefaultHttpContext Lan()
    {
        var context = new DefaultHttpContext();
        context.Request.Method = HttpMethods.Post;
        context.Request.Path = "/api/library/import/cancel";
        context.Connection.RemoteIpAddress = IPAddress.Parse("192.168.1.90");
        context.Connection.LocalIpAddress = IPAddress.Parse("192.168.1.10");
        return context;
    }

    private sealed record ServerParts(
        LibraryCatalogHost Host,
        ServerStateService State,
        LibraryPresetService Presets,
        LibraryPlaylistService Playlists,
        LibraryPlaybackService Playback,
        LibraryProfileService Profiles,
        RefreshPipelineService Refresh,
        LibrarySourceService Sources,
        LibraryCatalogGate Gate,
        LibraryCatalogTransferService Transfer);

    /// <summary>
    /// The server's catalog and the services an import resets, as the server starts with them, with the playlists, which
    /// read the catalog on every call.
    /// </summary>
    private ServerParts Server()
    {
        var coreSettings = new CoreSettingsService(new ServerRuntimeOptions(), TestLog.Logger<CoreSettingsService>(_serverDir), _serverDir);
        var host = CatalogOpen.ServerHost(_serverDir, coreSettings);
        var state = new ServerStateService(TestLog.Logger<ServerStateService>(_serverDir));
        var presets = new LibraryPresetService(state, host, TestLog.Logger<LibraryPresetService>(_serverDir));
        var playlists = new LibraryPlaylistService(state, host, TestLog.Logger<LibraryPlaylistService>(_serverDir));
        var playback = new LibraryPlaybackService(TestLog.Logger<LibraryPlaybackService>(_serverDir), host, new Random(1));
        var profiles = new LibraryProfileService(host, state, TestLog.Logger<LibraryProfileService>(_serverDir));
        var refresh = new RefreshPipelineService(
            state, TestLog.Logger<RefreshPipelineService>(_serverDir), coreSettings, host, TmdbTestSupport.Service(host, coreSettings, state, _serverDir), new VideoProbeService(NullLogger<VideoProbeService>.Instance), _serverDir);
        refresh.SetMediaToolsAvailable(ffmpeg: false, ffprobe: false);
        var sources = new LibrarySourceService(host, state, profiles, refresh, TestLog.Logger<LibrarySourceService>(_serverDir));
        var gate = new LibraryCatalogGate();
        var transfer = new LibraryCatalogTransferService(host, gate, refresh, state, presets, profiles, coreSettings, _clock, TestLog.Logger<LibraryCatalogTransferService>(_serverDir));
        return new ServerParts(host, state, presets, playlists, playback, profiles, refresh, sources, gate, transfer);
    }
}
