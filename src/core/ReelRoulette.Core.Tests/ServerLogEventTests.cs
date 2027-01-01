using Microsoft.Extensions.Logging.Abstractions;
using System.Text;
using Microsoft.AspNetCore.Http;
using Microsoft.Data.Sqlite;
using ReelRoulette.Core.Library;
using ReelRoulette.Server.Contracts;
using ReelRoulette.Server.Hosting;
using ReelRoulette.Server.Services;
using Xunit;

namespace ReelRoulette.Core.Tests;

/// <summary>
/// Events the server logs through its loggers: each is one entry in <c>last.log</c>, at one level, and none holds a
/// path or an error's message. Each event here comes from its own code, so a path put back in its message shows.
/// </summary>
public sealed class ServerLogEventTests : IDisposable
{
    private readonly string _directory = Path.Combine(TestIsolation.RootDirectory, "server-log-event-tests", Guid.NewGuid().ToString("N"));

    public ServerLogEventTests()
    {
        Directory.CreateDirectory(_directory);
    }

    private string DatabasePath => Path.Combine(_directory, "library.db");

    public void Dispose()
    {
        CatalogOpen.DeleteFolder(_directory);
    }

    [Fact]
    public void OpeningTheLibrary_IsLoggedWithoutItsPath()
    {
        CatalogOpen.ServerHost(_directory);

        var entry = Assert.Single(TestLog.Entries(_directory), entry => entry.Op == "OpenCatalog");
        AssertEvent(entry, ServerLogLevel.Info, "Opened the library catalog.", error: null);
    }

    [Fact]
    public void ACatalogBackupFailure_IsOneError_WithoutItsPath()
    {
        var settings = new CoreSettingsService(new ServerRuntimeOptions(), TestLog.Logger<CoreSettingsService>(_directory), _directory);
        CatalogOpen.Host(_directory);
        // A file where the backups folder goes makes the backup fail, with its path in the error's message.
        var backups = Path.Combine(_directory, LibraryCatalogStore.BackupDirectoryName);
        if (Directory.Exists(backups))
        {
            Directory.Delete(backups, recursive: true);
        }

        File.WriteAllText(backups, "");

        LibraryCatalogBackup.TryCreate(DatabasePath, _directory, settings, TestLog.Logger<LibraryCatalogHost>(_directory));

        AssertEvent(Assert.Single(TestLog.Entries(_directory)), ServerLogLevel.Error, "Catalog backup failed.", nameof(IOException));
    }

    [Fact]
    public void ACatalogCheckpointFailure_IsOneError_WithoutItsPath()
    {
        var operations = new LibraryOperationsService(
            CatalogOpen.Host(_directory),
            TestLog.Logger<LibraryOperationsService>(_directory));
        Garble();

        Assert.ThrowsAny<Exception>(() => operations.WriteCatalogCheckpoint(Path.Combine(_directory, "copy.db")));

        AssertEvent(Assert.Single(TestLog.Entries(_directory)), ServerLogLevel.Error, "Catalog checkpoint failed.", nameof(SqliteException));
    }

    [Fact]
    public async Task ACatalogTransferFailure_IsOneError_WithoutItsPath()
    {
        var host = CatalogOpen.Host(_directory);
        var backup = BackupFileName();
        Directory.CreateDirectory(Path.Combine(_directory, LibraryCatalogStore.BackupDirectoryName));
        LibraryCatalogStore.WriteCheckpoint(DatabasePath, Path.Combine(_directory, LibraryCatalogStore.BackupDirectoryName, backup));
        // A folder where the restored library is prepared makes the import fail, with its path in the error's message.
        Directory.CreateDirectory(Path.Combine(_directory, LibraryCatalogStore.IncomingFileName, "in-the-way"));
        var state = new ServerStateService(TestLog.Logger<ServerStateService>(_directory));
        var settings = new CoreSettingsService(new ServerRuntimeOptions(), TestLog.Logger<CoreSettingsService>(_directory), _directory);
        var presets = new LibraryPresetService(state, host, TestLog.Logger<LibraryPresetService>(_directory));
        var profiles = new LibraryProfileService(host, state, TestLog.Logger<LibraryProfileService>(_directory));
        var refresh = new RefreshPipelineService(
            state, TestLog.Logger<RefreshPipelineService>(_directory), settings, host, TmdbTestSupport.Service(host, settings, state, _directory), new VideoProbeService(NullLogger<VideoProbeService>.Instance), _directory);
        var transfer = new LibraryCatalogTransferService(
            host, new LibraryCatalogGate(), refresh, state, presets, profiles, settings, TimeProvider.System, TestLog.Logger<LibraryCatalogTransferService>(_directory));

        var refused = await transfer.ImportAsync(new LibraryImportRequest { Backup = backup });

        Assert.Equal(StatusCodes.Status500InternalServerError, refused.StatusCode);
        var entry = Assert.Single(TestLog.Entries(_directory), entry => entry.Msg.Contains("import failed", StringComparison.Ordinal));
        AssertEvent(entry, ServerLogLevel.Error, "Library import failed preparing the file.", (string?)entry.Data?["error"]?["type"]);
        Assert.NotNull(entry.Data);
    }

    [Theory]
    [InlineData(true, "Could not count the library's items.")]
    [InlineData(false, "Could not query the library's eligible items.")]
    public void APickThatCantReadTheLibrary_IsLoggedWithoutItsPath(bool countFails, string message)
    {
        CatalogSeed.Write(_directory, items: [new SeedItem("one", Path.Combine(_directory, "one.mp4"))]);
        var playback = new LibraryPlaybackService(
            TestLog.Logger<LibraryPlaybackService>(_directory),
            CatalogOpen.Host(_directory));
        if (countFails)
        {
            Garble();
        }
        else
        {
            // The items can still be counted, but not read with what the eligible query needs.
            Execute("ALTER TABLE items RENAME COLUMN play_count TO play_count_gone;");
        }

        Assert.False(playback.TrySelectRandom(new RandomRequest { IncludeVideos = true, IncludePhotos = true }, out _, out var status, out _));

        Assert.Equal(StatusCodes.Status503ServiceUnavailable, status);
        AssertEvent(Assert.Single(TestLog.Entries(_directory)), ServerLogLevel.Warn, message, nameof(SqliteException));
    }

    private void AssertEvent(ServerLogEntry entry, ServerLogLevel level, string message, string? error)
    {
        Assert.Equal((level, message, error), (entry.Lvl, entry.Msg, (string?)entry.Data?["error"]?["type"]));
        // The only fields that can hold text of the error's. JSON writes a Windows path's separators twice.
        var text = entry.Msg + entry.Data?.ToJsonString();
        Assert.DoesNotContain(Path.GetFileName(_directory), text, StringComparison.Ordinal);
        Assert.DoesNotContain("library.db", text, StringComparison.Ordinal);
    }

    private void Garble()
    {
        CatalogOpen.CloseIn(_directory);
        File.WriteAllBytes(DatabasePath, Encoding.ASCII.GetBytes(new string('x', 4096)));
    }

    private void Execute(string sql)
    {
        using var connection = new SqliteConnection(new SqliteConnectionStringBuilder { DataSource = DatabasePath, Pooling = false }.ToString());
        connection.Open();
        using var command = connection.CreateCommand();
        command.CommandText = sql;
        command.ExecuteNonQuery();
    }

    private static string BackupFileName() =>
        LibraryCatalogStore.BackupFilePrefix + ReelRoulette.Core.Storage.BackupFileNaming.FormatForBackupSuffix(DateTimeOffset.Now);
}
