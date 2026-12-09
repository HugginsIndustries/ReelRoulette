using System.Diagnostics.CodeAnalysis;
using Microsoft.AspNetCore.Http;
using Microsoft.Data.Sqlite;
using Microsoft.Extensions.Logging.Abstractions;
using ReelRoulette.Core.Library;
using ReelRoulette.Core.Storage;
using ReelRoulette.Server.Contracts;

namespace ReelRoulette.Server.Services;

/// <summary>How a library transfer request ended: its status, and its sentence and code for a refusal.</summary>
public sealed record LibraryTransferOutcome(int StatusCode, string? Error = null, string? Code = null, LibraryImportUploadResponse? Upload = null)
{
    public static LibraryTransferOutcome Done { get; } = new(StatusCodes.Status204NoContent);

    public static LibraryTransferOutcome Uploaded(IReadOnlyList<LibraryCatalogStore.UploadSource> sources) =>
        new(StatusCodes.Status200OK, Upload: new LibraryImportUploadResponse
        {
            Sources = [.. sources.Select(source => new LibraryImportSourceResponse { Name = source.Name, RootPath = source.RootPath })]
        });

    public static LibraryTransferOutcome Refused(int statusCode, string error, string? code = null) => new(statusCode, error, code);
}

/// <summary>
/// Imports a library while the server runs. The upload goes to a file beside the catalog, where it waits for the import
/// to be confirmed. The import then replaces <c>library.db</c> through the catalog store's replace, which keeps the
/// library it replaces aside until the new one is in place and opens: nothing reads the catalog meanwhile, since
/// requests wait at the catalog gate, refreshes are held back, and backups are deferred, and every client then reads the
/// library again.
/// </summary>
public sealed class LibraryCatalogTransferService
{
    /// <summary>
    /// Where an upload waits for its import. Not the store's incoming file: the store's recovery promotes a usable incoming
    /// file when there is no live library, which would make an upload nobody confirmed the library after a restart.
    /// </summary>
    public const string UploadFileName = "library.db.upload";

    /// <summary>
    /// How the export's copy of the catalog is named while it downloads, beside the catalog rather than in the temp
    /// folder, which is held in memory on some machines.
    /// </summary>
    public const string ExportFilePrefix = "library.db.export-";

    /// <summary>The largest file an import takes: about ten times the size of a library of 50,000 files.</summary>
    public const long UploadLimitBytes = 1L << 30;

    public const string NotALibraryCode = "not_a_library";
    public const string LibraryNewerCode = "library_newer";

    internal const string NotALibrary = "The file isn't a ReelRoulette library.";
    internal const string UploadNewer = "The file was saved by a newer version of ReelRoulette.";
    internal const string UploadTooLarge = "The file is larger than the 1 GB an import takes.";
    internal const string UploadNotSaved = "The server couldn't save the file.";
    /// <summary>
    /// Why an upload, an import, or a refresh doesn't start while an import or a restore replaces the catalog, worded for
    /// both, since a restore goes through the import.
    /// </summary>
    internal const string Replacing = "The library is being replaced.";

    internal const string RefreshRunning = "A refresh is running.";
    internal const string LibraryBusy = "The library is busy. Try again in a moment.";
    internal const string NoUpload = "There's no uploaded file to import. Upload it again.";
    internal const string BackupMissing = "That backup is no longer on the server.";
    internal const string LibraryNewer = "The library on the server was saved by a newer version of ReelRoulette, so it can't be replaced.";
    internal const string LibraryUnreadable = "The library on the server can't be read right now, so it can't be replaced. Try again in a moment.";
    internal const string RemapFailed = "The library's source folders couldn't be changed. The library wasn't changed.";
    internal const string BackupFailed = "The current library couldn't be backed up first, so it wasn't replaced.";
    internal const string ReplaceFailed = "The library couldn't be replaced. The library wasn't changed.";

    /// <summary>The reason of the <c>resyncRequired</c> event an import publishes.</summary>
    public const string ResyncReason = "libraryReplaced";

    private readonly object _lock = new();
    private readonly LibraryCatalogHost _catalog;
    private readonly LibraryCatalogGate _gate;
    private readonly RefreshPipelineService _refresh;
    private readonly ServerStateService _state;
    private readonly LibraryPresetService _presets;
    private readonly LibraryProfileService _profiles;
    private readonly CoreSettingsService _coreSettings;
    private readonly ServerLogService _serverLog;
    private readonly ILogger _logger;
    private readonly TimeProvider _clock;

    /// <summary>Set while an upload is saved or an import replaces the library, which refuses another meanwhile.</summary>
    private bool _busy;

    public LibraryCatalogTransferService(
        LibraryCatalogHost catalog,
        LibraryCatalogGate gate,
        RefreshPipelineService refresh,
        ServerStateService state,
        LibraryPresetService presets,
        LibraryProfileService profiles,
        CoreSettingsService coreSettings,
        ServerLogService serverLog,
        TimeProvider clock,
        ILogger<LibraryCatalogTransferService>? logger = null)
    {
        _catalog = catalog;
        _gate = gate;
        _refresh = refresh;
        _state = state;
        _presets = presets;
        _profiles = profiles;
        _coreSettings = coreSettings;
        _serverLog = serverLog;
        _clock = clock;
        _logger = logger ?? (ILogger)NullLogger.Instance;
    }

    /// <summary>How long an import waits for the requests already reading or writing the catalog to finish.</summary>
    internal TimeSpan RequestWait { get; set; } = TimeSpan.FromMinutes(1);

    /// <summary>For tests: stops a replace part way, as a crash would, after the store moves the live catalog aside or after it puts the new one in place.</summary>
    internal LibraryCatalogReplaceOptions? ReplaceStop { get; set; }

    /// <summary>For tests: runs as the catalog gate lets requests in again, once a replace is done with it.</summary>
    internal Action? RequestsLetIn { get; set; }

    private string UploadPath => UploadPathIn(_catalog.DataDirectory);

    private static string UploadPathIn(string dataDirectory) => Path.Combine(dataDirectory, UploadFileName);

    /// <summary>
    /// Deletes an upload and export copies left from before the server started, which no import or download can take
    /// any more.
    /// </summary>
    public static void DiscardStaleFiles(string dataDirectory)
    {
        DeleteUpload(UploadPathIn(dataDirectory));
        if (Directory.Exists(dataDirectory))
        {
            foreach (var export in Directory.EnumerateFiles(dataDirectory, ExportFilePrefix + "*"))
            {
                File.Delete(export);
            }
        }
    }

    /// <summary>Where an export writes its copy of the catalog, beside the catalog, under a name no other export has.</summary>
    public static string NewExportPath(string dataDirectory)
    {
        return Path.Combine(dataDirectory, ExportFilePrefix + Guid.NewGuid().ToString("N") + ".db");
    }

    /// <summary>
    /// Saves an uploaded file beside the catalog, as it streams in, and answers its source folders, or refuses a file
    /// that isn't a library this server can import, deleting it.
    /// </summary>
    public async Task<LibraryTransferOutcome> StageUploadAsync(Stream body, CancellationToken cancellationToken)
    {
        if (!TryBegin())
        {
            return LibraryTransferOutcome.Refused(StatusCodes.Status409Conflict, Replacing);
        }

        var path = UploadPath;
        try
        {
            DeleteUpload(path);
            try
            {
                await using var file = new FileStream(path, FileMode.CreateNew, FileAccess.Write, FileShare.None, 81920, FileOptions.Asynchronous);
                await body.CopyToAsync(file, cancellationToken);
            }
            catch (BadHttpRequestException ex) when (ex.StatusCode == StatusCodes.Status413PayloadTooLarge)
            {
                DeleteUpload(path);
                return LibraryTransferOutcome.Refused(StatusCodes.Status413PayloadTooLarge, UploadTooLarge);
            }
            catch (IOException ex) when (!cancellationToken.IsCancellationRequested)
            {
                DeleteUpload(path);
                _serverLog.Append(ServerLogLevel.Error, "Library import upload was not saved: " + ex.Message);
                return LibraryTransferOutcome.Refused(StatusCodes.Status500InternalServerError, UploadNotSaved);
            }
            catch
            {
                DeleteUpload(path);
                throw;
            }

            LibraryCatalogStore.UploadRead read;
            try
            {
                read = LibraryCatalogStore.InspectUpload(path);
            }
            catch (Exception ex) when (ex is IOException or SqliteException or InvalidDataException or UnauthorizedAccessException)
            {
                DeleteUpload(path);
                _serverLog.Append(ServerLogLevel.Error, "Library import upload couldn't be read: " + ex.Message);
                return LibraryTransferOutcome.Refused(StatusCodes.Status500InternalServerError, UploadNotSaved);
            }

            switch (read.Inspection)
            {
                case LibraryCatalogStore.UploadInspection.Library:
                    _serverLog.Append(ServerLogLevel.Info, $"Library import upload saved: {read.Sources.Count} sources.");
                    return LibraryTransferOutcome.Uploaded(read.Sources);
                case LibraryCatalogStore.UploadInspection.Newer:
                    DeleteUpload(path);
                    return LibraryTransferOutcome.Refused(StatusCodes.Status422UnprocessableEntity, UploadNewer, LibraryNewerCode);
                default:
                    DeleteUpload(path);
                    _serverLog.Append(ServerLogLevel.Info, "Library import upload refused: not a library.");
                    return LibraryTransferOutcome.Refused(StatusCodes.Status422UnprocessableEntity, NotALibrary, NotALibraryCode);
            }
        }
        finally
        {
            End();
        }
    }

    /// <summary>Deletes the upload waiting for its import, if any. One an import is taking stays.</summary>
    public void CancelUpload()
    {
        if (!TryBegin())
        {
            return;
        }

        try
        {
            DeleteUpload(UploadPath);
        }
        finally
        {
            End();
        }
    }

    /// <summary>
    /// Replaces the library: with one of the server's backups, which is how the admin section restores one, when
    /// <paramref name="request"/> names it, and otherwise with the uploaded file, each source folder the request remaps
    /// pointed at its new folder and every other one keeping its path.
    /// </summary>
    public async Task<LibraryTransferOutcome> ImportAsync(LibraryImportRequest? request)
    {
        if (!TryBegin())
        {
            return LibraryTransferOutcome.Refused(StatusCodes.Status409Conflict, Replacing);
        }

        var backup = request?.Backup?.Trim();
        var restoring = !string.IsNullOrEmpty(backup);
        try
        {
            var source = restoring ? LibraryCatalogBackup.RestorablePath(_catalog.DataDirectory, backup!) : UploadPath;
            if (source == null)
            {
                return LibraryTransferOutcome.Refused(StatusCodes.Status400BadRequest, BackupMissing);
            }

            if (!restoring && !File.Exists(source))
            {
                return LibraryTransferOutcome.Refused(StatusCodes.Status400BadRequest, NoUpload);
            }

            using var refreshHold = _refresh.TryHoldRuns(Replacing, out var heldBy);
            if (refreshHold == null)
            {
                return LibraryTransferOutcome.Refused(StatusCodes.Status409Conflict, heldBy ?? RefreshRunning);
            }

            if (Prepare(source) is { } refused)
            {
                return refused;
            }

            // A backup is this server's own, so its source folders are already this server's.
            if (!restoring && Remap(request?.Remap ?? []) is { } remapRefused)
            {
                return remapRefused;
            }

            return restoring
                ? await ReplaceAsync(LibraryCatalogBackup.TakenBefore.Restore, $"the backup {backup}")
                : await ReplaceAsync(LibraryCatalogBackup.TakenBefore.Import, "the uploaded file");
        }
        finally
        {
            // The upload is done with however the import ended: it succeeded, or it failed and the admin section offers
            // no retry, so it is uploaded again.
            if (!restoring)
            {
                DeleteUpload(UploadPath);
            }

            End();
        }
    }

    /// <summary>The backups a restore can open, as the Backups card lists them.</summary>
    public LibraryBackupListResponse ListBackups()
    {
        return new LibraryBackupListResponse
        {
            Backups = LibraryCatalogBackup.ListRestorable(_catalog.DataDirectory, _coreSettings, _clock)
                .Select(backup => new LibraryBackupResponse
                {
                    Name = backup.Name,
                    CreatedAt = backup.CreatedAt,
                    TakenBefore = backup.TakenBefore switch
                    {
                        LibraryCatalogBackup.TakenBefore.Import => "import",
                        LibraryCatalogBackup.TakenBefore.Restore => "restore",
                        LibraryCatalogBackup.TakenBefore.Upgrade => "upgrade",
                        _ => null
                    },
                    Daily = backup.Daily
                })
                .ToList()
        };
    }

    private bool TryBegin()
    {
        lock (_lock)
        {
            if (_busy)
            {
                return false;
            }

            _busy = true;
            return true;
        }
    }

    private void End()
    {
        lock (_lock)
        {
            _busy = false;
        }
    }

    /// <summary>Copies <paramref name="source"/> to the store's incoming file, upgrading an older catalog, or refuses.</summary>
    private LibraryTransferOutcome? Prepare(string source)
    {
        try
        {
            LibraryCatalogStore.PrepareIncomingFromFile(_catalog.DataDirectory, source);
            return null;
        }
        catch (LibraryCatalogNewerException)
        {
            return LibraryTransferOutcome.Refused(StatusCodes.Status422UnprocessableEntity, LibraryNewer);
        }
        catch (LibraryCatalogUnreadableException)
        {
            return LibraryTransferOutcome.Refused(StatusCodes.Status422UnprocessableEntity, LibraryUnreadable);
        }
        catch (Exception ex) when (ex is IOException or SqliteException or InvalidDataException or UnauthorizedAccessException or InvalidOperationException)
        {
            LibraryCatalogStore.DiscardIncoming(_catalog.DataDirectory);
            return Failed("Library import failed preparing the file", ex, ReplaceFailed);
        }
    }

    /// <summary>Points the incoming catalog's remapped source folders at their new folders, the others keeping their paths.</summary>
    private LibraryTransferOutcome? Remap(IReadOnlyList<SourceRemap> remap)
    {
        var incoming = Path.Combine(_catalog.DataDirectory, LibraryCatalogStore.IncomingFileName);
        var newRoots = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var entry in remap)
        {
            // A typed folder is stored as adding a source stores it, so a refresh compares its files' paths with it.
            var from = entry.From?.Trim() ?? string.Empty;
            var to = LibrarySourcePath.ResolveTypedRootPath(entry.To);
            if (from.Length > 0 && to != null)
            {
                newRoots[from] = to;
            }
        }

        if (newRoots.Count == 0)
        {
            return null;
        }

        try
        {
            var kept = LibraryCatalogStore.ReadSourceRootPaths(incoming).Where(root => !newRoots.ContainsKey(root)).ToHashSet(StringComparer.Ordinal);
            var result = LibraryCatalogStore.RemapSources(incoming, newRoots, kept);
            if (result.Success)
            {
                return null;
            }

            LibraryCatalogStore.DiscardIncoming(_catalog.DataDirectory);
            _serverLog.Append(ServerLogLevel.Error, "Library import failed changing its source folders: " + result.ErrorMessage);
            return LibraryTransferOutcome.Refused(StatusCodes.Status500InternalServerError, RemapFailed);
        }
        catch (Exception ex) when (ex is IOException or SqliteException or InvalidDataException or UnauthorizedAccessException)
        {
            LibraryCatalogStore.DiscardIncoming(_catalog.DataDirectory);
            return Failed("Library import failed changing its source folders", ex, RemapFailed);
        }
    }

    /// <summary>
    /// Puts the incoming catalog in place of the live one. Backups are deferred and the one in flight finishes; requests
    /// already reading or writing the catalog finish and new ones wait until the swap is done; then every client reads
    /// the library again, and the file the swap replaced is deleted.
    /// </summary>
    private async Task<LibraryTransferOutcome> ReplaceAsync(LibraryCatalogBackup.TakenBefore takenBefore, string source)
    {
        var directory = _catalog.DataDirectory;
        LibraryCatalogSession? opened;
        string? safetyBackup;
        using (LibraryCatalogBackup.Defer(Path.Combine(directory, LibraryCatalogStore.DatabaseFileName)))
        {
            await LibraryCatalogBackup.WaitForPendingAsync();
            var hold = await _gate.TryHoldForReplaceAsync(RequestWait);
            if (hold == null)
            {
                LibraryCatalogStore.DiscardIncoming(directory);
                return LibraryTransferOutcome.Refused(StatusCodes.Status409Conflict, LibraryBusy);
            }

            try
            {
                if (!TrySwap(takenBefore, out opened, out safetyBackup, out var refused))
                {
                    return refused;
                }
            }
            finally
            {
                hold.Dispose();
                RequestsLetIn?.Invoke();
            }
        }

        _state.PublishResyncRequired(ResyncReason);
        try
        {
            LibraryCatalogStore.DiscardPrevious(directory);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            // The next import's preparation, or the next start's recovery, deletes it, since library.db is usable.
            _serverLog.Append(ServerLogLevel.Warn, "The library an import replaced couldn't be deleted yet: " + ex.Message);
        }

        _serverLog.Append(
            ServerLogLevel.Info,
            $"Library replaced with {source}: {opened.CountItems()} items." + (safetyBackup == null ? string.Empty : $" The library before it is backed up as {Path.GetFileName(safetyBackup)}."));
        return LibraryTransferOutcome.Done;
    }

    /// <summary>
    /// The part of a replace that runs while requests wait at the gate: the live catalog, when there is one, is backed up
    /// first; the store renames the files; and once the new catalog opens, the backups rotate, everything that held the
    /// old catalog follows the new one, and backups attach to it, so a write that waited at the gate gets its backup.
    /// False with the refusal of a replace that didn't happen, which leaves the library as it was.
    /// </summary>
    private bool TrySwap(
        LibraryCatalogBackup.TakenBefore takenBefore,
        [NotNullWhen(true)] out LibraryCatalogSession? opened,
        out string? safetyBackup,
        [NotNullWhen(false)] out LibraryTransferOutcome? refused)
    {
        var directory = _catalog.DataDirectory;
        opened = null;
        safetyBackup = null;
        refused = null;
        if (_catalog.HasLibrary)
        {
            try
            {
                safetyBackup = LibraryCatalogBackup.CreateSafetyBackup(Path.Combine(directory, LibraryCatalogStore.DatabaseFileName), directory, takenBefore, _serverLog, _clock);
            }
            catch (Exception ex)
            {
                LibraryCatalogStore.DiscardIncoming(directory);
                refused = Failed("Library import failed backing up the current library", ex, BackupFailed);
                return false;
            }
        }

        try
        {
            LibraryCatalogStore.PublishIncoming(directory, ReplaceStop ?? new LibraryCatalogReplaceOptions { RetainPrevious = true });
        }
        catch (LibraryCatalogNewerException)
        {
            LibraryCatalogStore.DiscardIncoming(directory);
            refused = LibraryTransferOutcome.Refused(StatusCodes.Status422UnprocessableEntity, LibraryNewer);
            return false;
        }
        catch (LibraryCatalogUnreadableException)
        {
            LibraryCatalogStore.DiscardIncoming(directory);
            refused = LibraryTransferOutcome.Refused(StatusCodes.Status422UnprocessableEntity, LibraryUnreadable);
            return false;
        }
        catch (Exception ex)
        {
            // The store put the live catalog back if it had moved it, so the library is as it was.
            LibraryCatalogStore.DiscardIncoming(directory);
            refused = Failed("Library import failed replacing the library", ex, ReplaceFailed);
            return false;
        }

        if (ReplaceStop != null)
        {
            // A test stopped the replace part way, as a crash would, and the files stay as the stop left them.
            refused = LibraryTransferOutcome.Refused(StatusCodes.Status500InternalServerError, ReplaceFailed);
            return false;
        }

        opened = _catalog.Reopen();
        if (opened == null)
        {
            // The host still holds its session on library.db, which is the library before the import again.
            LibraryCatalogStore.RestorePrevious(directory);
            _serverLog.Append(ServerLogLevel.Error, "Library import failed: the new library didn't open, so the library before it is back.");
            refused = LibraryTransferOutcome.Refused(StatusCodes.Status500InternalServerError, ReplaceFailed);
            return false;
        }

        // Only now that the replace has succeeded, so a failed one never loses a backup a restore read, such as the older
        // of two backups taken before an import, a restore, or an upgrade.
        try
        {
            LibraryCatalogBackup.RotateAfterReplace(directory, _coreSettings, _clock);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            _serverLog.Append(ServerLogLevel.Warn, "Backups weren't rotated after an import: " + ex.Message);
        }

        _presets.Reload();
        _profiles.ForgetUnknownIds();
        _refresh.ForgetLastRun();
        LibraryCatalogBackup.Attach(opened, directory, _coreSettings, _serverLog, _logger);
        return true;
    }

    private LibraryTransferOutcome Failed(string what, Exception ex, string sentence)
    {
        _logger.LogError(ex, "{What}.", what);
        return LibraryTransferOutcome.Refused(StatusCodes.Status500InternalServerError, sentence);
    }

    private static void DeleteUpload(string path)
    {
        foreach (var file in new[] { path, path + "-wal", path + "-shm", path + "-journal" })
        {
            if (File.Exists(file))
            {
                File.Delete(file);
            }
        }
    }
}
