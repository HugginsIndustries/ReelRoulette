using System.Text.Json;
using Microsoft.Extensions.Logging;
using ReelRoulette.Core.Library;
using ReelRoulette.Core.Storage;

namespace ReelRoulette.Server.Services;

public static class LibraryCatalogBackup
{
    private static readonly object Gate = new();
    private static readonly object ScheduleGate = new();
    private static readonly Dictionary<string, Schedule> Schedules = new(StringComparer.OrdinalIgnoreCase);
    private static Task _pending = Task.CompletedTask;

    public static void Attach(LibraryCatalogSession session, string appDataDirectory, ILogger logger)
    {
        session.AfterSuccessfulWrite = () => Queue(session.DatabasePath, appDataDirectory, logger);
        TryCreate(session.DatabasePath, appDataDirectory, logger);
    }

    internal static IDisposable Defer(string databasePath)
    {
        lock (ScheduleGate)
        {
            Get(databasePath).DeferDepth++;
        }

        return new DeferScope(databasePath);
    }

    internal static void WaitForPending()
    {
        Task pending;
        lock (ScheduleGate)
        {
            pending = _pending;
        }

        pending.GetAwaiter().GetResult();
    }

    private static void Queue(string databasePath, string appDataDirectory, ILogger logger)
    {
        lock (ScheduleGate)
        {
            var schedule = Get(databasePath);
            schedule.AppDataDirectory = appDataDirectory;
            schedule.Logger = logger;
            schedule.Epoch++;
            schedule.Dirty = true;
            ConsiderStart(databasePath, schedule);
        }
    }

    public static void TryCreate(string databasePath, string appDataDirectory, ILogger logger)
    {
        TryCreate(databasePath, appDataDirectory, logger, TimeProvider.System);
    }

    /// <summary>Takes the clock that names the new backup and dates the backups daily retention keeps.</summary>
    internal static void TryCreate(string databasePath, string appDataDirectory, ILogger logger, TimeProvider timeProvider)
    {
        _ = CreateBackup(databasePath, appDataDirectory, logger, timeProvider);
    }

    private static void ConsiderStart(string databasePath, Schedule schedule)
    {
        if (schedule.CopyRunning || schedule.DeferDepth > 0 || !schedule.Dirty)
        {
            return;
        }

        if (string.IsNullOrEmpty(schedule.AppDataDirectory) || schedule.Logger == null)
        {
            return;
        }

        var settings = ReadSettings(schedule.AppDataDirectory);
        if (!settings.Enabled)
        {
            schedule.Dirty = false;
            CancelGapRetry(schedule);
            return;
        }

        if (GapStillBlocks(schedule, settings.MinimumBackupGapMinutes, out var retryAt))
        {
            ArmGapRetry(schedule, databasePath, retryAt);
            return;
        }

        CancelGapRetry(schedule);
        schedule.CopyRunning = true;
        var appDataDirectory = schedule.AppDataDirectory;
        var logger = schedule.Logger;
        var work = Task.Run(() => RunAttempt(databasePath, appDataDirectory, logger));
        _pending = Task.WhenAll(_pending, work).ContinueWith(
            static completed =>
            {
                _ = completed.Exception;
            },
            CancellationToken.None,
            TaskContinuationOptions.ExecuteSynchronously,
            TaskScheduler.Default);
    }

    private static void RunAttempt(string databasePath, string appDataDirectory, ILogger logger)
    {
        var result = CreateBackup(databasePath, appDataDirectory, logger, TimeProvider.System);
        lock (ScheduleGate)
        {
            var schedule = Get(databasePath);
            schedule.CopyRunning = false;
            if (result.Disposition == BackupDisposition.Blocked &&
                result.RetryAtUtc is DateTime retryAt &&
                schedule.Dirty)
            {
                ArmGapRetry(schedule, databasePath, retryAt);
                return;
            }

            if (result.Disposition == BackupDisposition.Failed)
            {
                return;
            }

            ConsiderStart(databasePath, schedule);
        }
    }

    private static BackupResult CreateBackup(string databasePath, string appDataDirectory, ILogger logger, TimeProvider timeProvider)
    {
        try
        {
            var settings = ReadSettings(appDataDirectory);
            if (!settings.Enabled || !File.Exists(databasePath))
            {
                lock (ScheduleGate)
                {
                    var schedule = Get(databasePath);
                    schedule.Dirty = false;
                    CancelGapRetry(schedule);
                }

                return new BackupResult(BackupDisposition.Skipped, null);
            }

            var backupDirectory = Path.Combine(appDataDirectory, LibraryCatalogStore.BackupDirectoryName);
            long epoch;
            lock (ScheduleGate)
            {
                epoch = Get(databasePath).Epoch;
            }

            DateTime? snapshotNewest = null;
            string snapshotSignature;
            DateTime? retryAt = null;
            var blocked = false;
            lock (Gate)
            {
                Directory.CreateDirectory(backupDirectory);
                var existing = ListCatalogBackups(backupDirectory);
                var gap = TimeSpan.FromMinutes(Math.Max(1, settings.MinimumBackupGapMinutes));
                if (existing.Count > 0)
                {
                    var newestUtc = BackupFileNaming.GetFileOrderingUtcTimestamp(existing[^1]);
                    if (timeProvider.GetUtcNow().UtcDateTime - newestUtc < gap)
                    {
                        blocked = true;
                        snapshotNewest = newestUtc;
                        retryAt = newestUtc + gap;
                    }
                }

                if (!blocked)
                {
                    var backupPath = Path.Combine(
                        backupDirectory,
                        LibraryCatalogStore.BackupFilePrefix + BackupFileNaming.FormatForBackupSuffix(timeProvider.GetLocalNow()));
                    LibraryCatalogStore.WriteCheckpoint(databasePath, backupPath);
                    existing = Rotate(backupDirectory, settings, timeProvider);
                    snapshotNewest = existing.Count == 0
                        ? null
                        : BackupFileNaming.GetFileOrderingUtcTimestamp(existing[^1]);
                    AppendLog(appDataDirectory, logger, "info", $"Catalog backup written to {backupPath}.");
                }

                snapshotSignature = FolderSignature(backupDirectory);
            }

            RememberSnapshot(databasePath, snapshotNewest, snapshotSignature);
            if (blocked)
            {
                return new BackupResult(BackupDisposition.Blocked, retryAt);
            }

            lock (ScheduleGate)
            {
                var schedule = Get(databasePath);
                if (schedule.Epoch == epoch)
                {
                    schedule.Dirty = false;
                }
            }

            return new BackupResult(BackupDisposition.Wrote, null);
        }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "Catalog backup failed for {DatabasePath}.", databasePath);
            AppendLog(appDataDirectory, logger, "error", "Catalog backup failed: " + ex.Message);
            lock (ScheduleGate)
            {
                var schedule = Get(databasePath);
                schedule.Dirty = true;
                CancelGapRetry(schedule);
            }

            return new BackupResult(BackupDisposition.Failed, null);
        }
    }

    private static bool GapStillBlocks(Schedule schedule, int minimumBackupGapMinutes, out DateTime retryAt)
    {
        retryAt = DateTime.MaxValue;
        if (schedule.FolderSignature == null ||
            schedule.NewestHealthyUtc == null ||
            schedule.FolderSignature != FolderSignature(Path.Combine(schedule.AppDataDirectory, LibraryCatalogStore.BackupDirectoryName)))
        {
            return false;
        }

        var gap = TimeSpan.FromMinutes(Math.Max(1, minimumBackupGapMinutes));
        if (DateTime.UtcNow - schedule.NewestHealthyUtc.Value >= gap)
        {
            return false;
        }

        retryAt = schedule.NewestHealthyUtc.Value + gap;
        return true;
    }

    private static void ArmGapRetry(Schedule schedule, string databasePath, DateTime eligibleUtc)
    {
        if (schedule.GapRetry != null && schedule.RetryAtUtc is DateTime existing && existing <= eligibleUtc)
        {
            return;
        }

        CancelGapRetry(schedule);
        var cts = new CancellationTokenSource();
        schedule.GapRetry = cts;
        schedule.RetryAtUtc = eligibleUtc;
        var delay = eligibleUtc - DateTime.UtcNow;
        if (delay < TimeSpan.Zero)
        {
            delay = TimeSpan.Zero;
        }

        _ = Task.Delay(delay, cts.Token).ContinueWith(
            completed =>
            {
                if (completed.IsCanceled)
                {
                    return;
                }

                lock (ScheduleGate)
                {
                    if (!ReferenceEquals(schedule.GapRetry, cts))
                    {
                        return;
                    }

                    schedule.GapRetry = null;
                    schedule.RetryAtUtc = null;
                    ConsiderStart(databasePath, schedule);
                }
            },
            CancellationToken.None,
            TaskContinuationOptions.None,
            TaskScheduler.Default);
    }

    private static void CancelGapRetry(Schedule schedule)
    {
        var retry = schedule.GapRetry;
        schedule.GapRetry = null;
        schedule.RetryAtUtc = null;
        if (retry == null)
        {
            return;
        }

        try
        {
            retry.Cancel();
        }
        catch (ObjectDisposedException)
        {
        }
    }

    private static void RememberSnapshot(string databasePath, DateTime? newestHealthyUtc, string signature)
    {
        lock (ScheduleGate)
        {
            var schedule = Get(databasePath);
            schedule.NewestHealthyUtc = newestHealthyUtc;
            schedule.FolderSignature = signature;
        }
    }

    private static Schedule Get(string databasePath)
    {
        if (!Schedules.TryGetValue(databasePath, out var schedule))
        {
            schedule = new Schedule();
            Schedules[databasePath] = schedule;
        }

        return schedule;
    }

    private static string FolderSignature(string backupDirectory)
    {
        if (!Directory.Exists(backupDirectory))
        {
            return string.Empty;
        }

        var parts = new List<string>();
        foreach (var path in Directory.GetFiles(backupDirectory, LibraryCatalogStore.BackupFilePrefix + "*"))
        {
            if (IsSidecar(path))
            {
                continue;
            }

            var stamp = BackupFileNaming.GetFileOrderingUtcTimestamp(new FileInfo(path)).Ticks;
            parts.Add(Path.GetFileName(path) + ":" + stamp.ToString(System.Globalization.CultureInfo.InvariantCulture));
        }

        parts.Sort(StringComparer.Ordinal);
        return string.Join("|", parts);
    }

    private static bool IsSidecar(string path)
    {
        return path.EndsWith("-wal", StringComparison.Ordinal) ||
               path.EndsWith("-shm", StringComparison.Ordinal) ||
               path.EndsWith("-journal", StringComparison.Ordinal);
    }

    private enum BackupDisposition
    {
        Wrote,
        Blocked,
        Skipped,
        Failed
    }

    private readonly record struct BackupResult(BackupDisposition Disposition, DateTime? RetryAtUtc);

    private sealed class Schedule
    {
        public string AppDataDirectory { get; set; } = string.Empty;
        public ILogger? Logger { get; set; }
        public long Epoch { get; set; }
        public bool Dirty { get; set; }
        public bool CopyRunning { get; set; }
        public int DeferDepth { get; set; }
        public DateTime? NewestHealthyUtc { get; set; }
        public string? FolderSignature { get; set; }
        public CancellationTokenSource? GapRetry { get; set; }
        public DateTime? RetryAtUtc { get; set; }
    }

    private sealed class DeferScope : IDisposable
    {
        private readonly string _databasePath;
        private int _disposed;

        public DeferScope(string databasePath)
        {
            _databasePath = databasePath;
        }

        public void Dispose()
        {
            if (Interlocked.Exchange(ref _disposed, 1) != 0)
            {
                return;
            }

            lock (ScheduleGate)
            {
                var schedule = Get(_databasePath);
                if (schedule.DeferDepth > 0)
                {
                    schedule.DeferDepth--;
                }

                if (schedule.DeferDepth == 0)
                {
                    ConsiderStart(_databasePath, schedule);
                }
            }
        }
    }

    internal readonly record struct BackupSettings(bool Enabled, int MinimumBackupGapMinutes, int NumberOfBackups, int DailyBackupDays);

    private static readonly BackupSettings DefaultSettings = new(Enabled: true, MinimumBackupGapMinutes: 360, NumberOfBackups: 8, DailyBackupDays: 0);

    /// <summary>The backup settings saved in core-settings.json, each one missing or unreadable taking its default.</summary>
    internal static BackupSettings ReadSettings(string appDataDirectory)
    {
        var settings = DefaultSettings;
        var path = Path.Combine(appDataDirectory, "core-settings.json");
        if (!File.Exists(path))
        {
            return settings;
        }

        try
        {
            using var document = JsonDocument.Parse(File.ReadAllText(path));
            if (!document.RootElement.TryGetProperty("backup", out var backup) ||
                backup.ValueKind != JsonValueKind.Object)
            {
                return settings;
            }

            if (backup.TryGetProperty("enabled", out var enabledValue) &&
                enabledValue.ValueKind is JsonValueKind.True or JsonValueKind.False)
            {
                settings = settings with { Enabled = enabledValue.GetBoolean() };
            }

            if (TryReadInt(backup, "minimumBackupGapMinutes", out var gapMinutes))
            {
                settings = settings with { MinimumBackupGapMinutes = Math.Clamp(gapMinutes, 1, 10080) };
            }

            if (TryReadInt(backup, "numberOfBackups", out var backups))
            {
                settings = settings with { NumberOfBackups = Math.Clamp(backups, 1, 100) };
            }

            if (TryReadInt(backup, "dailyBackupDays", out var days))
            {
                settings = settings with { DailyBackupDays = Math.Clamp(days, 0, 365) };
            }
        }
        catch (JsonException)
        {
            return DefaultSettings;
        }

        return settings;
    }

    private static bool TryReadInt(JsonElement section, string name, out int value)
    {
        value = 0;
        return section.TryGetProperty(name, out var element) &&
               element.ValueKind == JsonValueKind.Number &&
               element.TryGetInt32(out value);
    }

    /// <summary>
    /// Trims the backups after a new one is written. Only valid current-version backups count toward the limit, which
    /// keeps the newest of them. With daily retention on, the newest current- or older-version backup of each date in
    /// its window is kept too, and every other current- or older-version backup goes. Newer-version backups, files that
    /// are not a catalog, and files that cannot be read are never touched.
    /// </summary>
    private static List<FileInfo> Rotate(string backupDirectory, BackupSettings settings, TimeProvider timeProvider)
    {
        var limit = Math.Max(1, settings.NumberOfBackups);
        if (settings.DailyBackupDays <= 0)
        {
            var existing = ListCatalogBackups(backupDirectory);
            while (existing.Count > limit)
            {
                var oldest = existing[0];
                existing.RemoveAt(0);
                DeleteCheckpoint(oldest.FullName);
            }

            return existing;
        }

        var backups = ListBackups(backupDirectory)
            .Where(backup => backup.Inspection is LibraryCatalogStore.CatalogFileInspection.Usable or LibraryCatalogStore.CatalogFileInspection.Older)
            .ToList();
        var current = backups
            .Where(backup => backup.Inspection == LibraryCatalogStore.CatalogFileInspection.Usable)
            .Select(backup => backup.File)
            .ToList();
        var keep = new HashSet<string>(current.TakeLast(limit).Select(file => file.FullName), StringComparer.Ordinal);

        var zone = timeProvider.LocalTimeZone;
        var today = DateOnly.FromDateTime(timeProvider.GetLocalNow().DateTime);
        var firstDay = today.AddDays(-(settings.DailyBackupDays - 1));
        var newestOfEachDate = backups
            .Select(backup => (backup.File, When: GetBackupInstant(backup.File)))
            .GroupBy(backup => DateOnly.FromDateTime(TimeZoneInfo.ConvertTime(backup.When, zone).DateTime))
            .Where(date => date.Key >= firstDay && date.Key <= today)
            .Select(date => date
                .OrderByDescending(backup => backup.When)
                .ThenByDescending(backup => backup.File.Name, StringComparer.Ordinal)
                .First()
                .File);
        foreach (var file in newestOfEachDate)
        {
            keep.Add(file.FullName);
        }

        foreach (var backup in backups.Where(backup => !keep.Contains(backup.File.FullName)))
        {
            DeleteCheckpoint(backup.File.FullName);
        }

        return current.Where(file => keep.Contains(file.FullName)).ToList();
    }

    /// <summary>
    /// When a backup was written: the instant its name records, which survives copying the backups folder, or its file
    /// time where the name doesn't hold one.
    /// </summary>
    private static DateTimeOffset GetBackupInstant(FileInfo file)
    {
        if (file.Name.StartsWith(LibraryCatalogStore.BackupFilePrefix, StringComparison.Ordinal) &&
            BackupFileNaming.TryParseBackupSuffix(file.Name[LibraryCatalogStore.BackupFilePrefix.Length..], out var named))
        {
            return named;
        }

        return new DateTimeOffset(DateTime.SpecifyKind(BackupFileNaming.GetFileOrderingUtcTimestamp(file), DateTimeKind.Utc));
    }

    /// <summary>
    /// Valid current-version catalog backups, oldest first. Only these count toward the backup limit
    /// and gap, and only these are trimmed by the limit. Backups at another schema version, files that are not a
    /// catalog, and files that cannot be read stay where they are.
    /// </summary>
    private static List<FileInfo> ListCatalogBackups(string backupDirectory)
    {
        return ListBackups(backupDirectory)
            .Where(backup => backup.Inspection == LibraryCatalogStore.CatalogFileInspection.Usable)
            .Select(backup => backup.File)
            .ToList();
    }

    /// <summary>Every file named as a catalog backup, sidecars aside, with what it holds, oldest first.</summary>
    private static List<(FileInfo File, LibraryCatalogStore.CatalogFileInspection Inspection)> ListBackups(string backupDirectory)
    {
        var backups = new List<(FileInfo File, LibraryCatalogStore.CatalogFileInspection Inspection)>();
        foreach (var path in Directory.GetFiles(backupDirectory, LibraryCatalogStore.BackupFilePrefix + "*"))
        {
            if (IsSidecar(path))
            {
                continue;
            }

            backups.Add((new FileInfo(path), LibraryCatalogStore.InspectCatalogFile(path)));
        }

        return backups
            .OrderBy(backup => BackupFileNaming.GetFileOrderingUtcTimestamp(backup.File))
            .ToList();
    }

    private static void DeleteCheckpoint(string path)
    {
        DeleteIfExists(path);
        DeleteIfExists(path + "-wal");
        DeleteIfExists(path + "-shm");
        DeleteIfExists(path + "-journal");
    }

    private static void DeleteIfExists(string path)
    {
        if (File.Exists(path))
        {
            File.Delete(path);
        }
    }

    private static void AppendLog(string appDataDirectory, ILogger logger, string level, string message)
    {
        new ServerLogService(appDataDirectory, logger).Append(level, message);
    }
}
