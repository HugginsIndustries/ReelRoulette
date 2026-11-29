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
        WaitForPendingAsync().GetAwaiter().GetResult();
    }

    /// <summary>Completes once every scheduled backup started so far has finished, however it ended.</summary>
    internal static Task WaitForPendingAsync()
    {
        lock (ScheduleGate)
        {
            return _pending;
        }
    }

    /// <summary>
    /// For tests: the next scheduled backup of <paramref name="databasePath"/> sets <paramref name="entered"/> as its
    /// attempt starts, then waits for <paramref name="hold"/> before it copies the catalog.
    /// </summary>
    internal static void HoldNextAttempt(string databasePath, Task hold, TaskCompletionSource entered)
    {
        lock (ScheduleGate)
        {
            var schedule = Get(databasePath);
            schedule.AttemptHold = hold;
            schedule.AttemptEntered = entered;
        }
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

    /// <summary>What a safety backup came before, which its file name ends with and the restore list labels it by.</summary>
    internal enum TakenBefore
    {
        Import,
        Restore
    }

    private static string NameEnding(TakenBefore takenBefore) => takenBefore == TakenBefore.Import ? ".before-import" : ".before-restore";

    /// <summary>
    /// Backs up the catalog before an import or a restore replaces it, whatever the backup settings and the gap, so a
    /// mistaken replace can be undone from the backups. It doesn't rotate them: the import does with <see cref="Rotate(string, TimeProvider)"/>
    /// once the replace has succeeded, so a failed restore never loses the backup it read. Its name is
    /// a scheduled backup's with what it came before at the end, such as
    /// <c>library.db.backup.2026-11-29_14-32-00_p0100.before-import</c>. Answers its path; a failure throws.
    /// </summary>
    internal static string CreateSafetyBackup(string databasePath, string appDataDirectory, TakenBefore takenBefore, ILogger logger, TimeProvider timeProvider)
    {
        var backupDirectory = Path.Combine(appDataDirectory, LibraryCatalogStore.BackupDirectoryName);
        lock (Gate)
        {
            Directory.CreateDirectory(backupDirectory);
            var backupPath = Path.Combine(
                backupDirectory,
                LibraryCatalogStore.BackupFilePrefix + BackupFileNaming.FormatForBackupSuffix(timeProvider.GetLocalNow()) + NameEnding(takenBefore));
            LibraryCatalogStore.WriteCheckpoint(databasePath, backupPath);
            AppendLog(appDataDirectory, logger, "info", $"Catalog backup before {(takenBefore == TakenBefore.Import ? "an import" : "a restore")} written to {backupPath}.");
            return backupPath;
        }
    }

    /// <summary>Rotates the backups as a scheduled backup does, after an import or a restore has replaced the catalog.</summary>
    internal static void Rotate(string appDataDirectory, TimeProvider timeProvider)
    {
        var backupDirectory = Path.Combine(appDataDirectory, LibraryCatalogStore.BackupDirectoryName);
        lock (Gate)
        {
            if (Directory.Exists(backupDirectory))
            {
                Rotate(backupDirectory, ReadSettings(appDataDirectory), timeProvider);
            }
        }
    }

    /// <summary>
    /// Reads a catalog backup's file name: the instant it records and, for a safety backup, what it came before. False
    /// for a name that isn't a backup's, such as one written by hand.
    /// </summary>
    internal static bool TryParseBackupName(string fileName, out DateTimeOffset when, out TakenBefore? takenBefore)
    {
        when = default;
        takenBefore = null;
        if (!fileName.StartsWith(LibraryCatalogStore.BackupFilePrefix, StringComparison.Ordinal))
        {
            return false;
        }

        var suffix = fileName[LibraryCatalogStore.BackupFilePrefix.Length..];
        foreach (var kind in Enum.GetValues<TakenBefore>())
        {
            if (suffix.EndsWith(NameEnding(kind), StringComparison.Ordinal))
            {
                suffix = suffix[..^NameEnding(kind).Length];
                takenBefore = kind;
                break;
            }
        }

        if (BackupFileNaming.TryParseBackupSuffix(suffix, out when))
        {
            return true;
        }

        takenBefore = null;
        return false;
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
        Task? hold;
        TaskCompletionSource? entered;
        lock (ScheduleGate)
        {
            var schedule = Get(databasePath);
            (hold, entered) = (schedule.AttemptHold, schedule.AttemptEntered);
            (schedule.AttemptHold, schedule.AttemptEntered) = (null, null);
        }

        if (hold != null)
        {
            entered?.TrySetResult();
            hold.GetAwaiter().GetResult();
        }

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
        public Task? AttemptHold { get; set; }
        public TaskCompletionSource? AttemptEntered { get; set; }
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

    /// <summary>How many of the backups taken before an import or a restore are kept, apart from the scheduled ones.</summary>
    internal const int SafetyBackupsKept = 2;

    /// <summary>
    /// Trims the backups after a new one is written. Only valid current-version scheduled backups count toward the
    /// limit, which keeps the newest of them. With daily retention on, the newest current- or older-version scheduled
    /// backup of each date in its window is kept too, and every other current- or older-version scheduled backup goes.
    /// The backups taken before an import or a restore are kept apart: the newest two of them stay, whatever the
    /// count. Newer-version backups, files that are not a catalog, and files that cannot be read are never touched.
    /// Answers the scheduled backups the count kept, oldest first.
    /// </summary>
    private static List<FileInfo> Rotate(string backupDirectory, BackupSettings settings, TimeProvider timeProvider)
    {
        TrimSafetyBackups(backupDirectory);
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

        var backups = Scheduled(RestorableBackups(backupDirectory));
        var current = CurrentVersion(backups);
        var keep = KeptByCount(current, settings);
        keep.UnionWith(KeptByDate(backups, settings, timeProvider));
        foreach (var backup in backups.Where(backup => !keep.Contains(backup.File.FullName)))
        {
            DeleteCheckpoint(backup.File.FullName);
        }

        return current.Where(file => keep.Contains(file.FullName)).ToList();
    }

    /// <summary>Keeps the newest <see cref="SafetyBackupsKept"/> backups taken before an import or a restore, by the instant in their names.</summary>
    private static void TrimSafetyBackups(string backupDirectory)
    {
        var older = RestorableBackups(backupDirectory)
            .Where(backup => IsSafetyBackup(backup.File))
            .OrderByDescending(backup => GetBackupInstant(backup.File))
            .ThenByDescending(backup => backup.File.Name, StringComparer.Ordinal)
            .Skip(SafetyBackupsKept);
        foreach (var backup in older)
        {
            DeleteCheckpoint(backup.File.FullName);
        }
    }

    /// <summary>Whether a backup was taken before an import or a restore, as its name says.</summary>
    private static bool IsSafetyBackup(FileInfo file)
    {
        return TryParseBackupName(file.Name, out _, out var takenBefore) && takenBefore != null;
    }

    /// <summary>The scheduled backups among <paramref name="backups"/>: every one but those taken before an import or a restore.</summary>
    private static List<(FileInfo File, LibraryCatalogStore.CatalogFileInspection Inspection)> Scheduled(
        IEnumerable<(FileInfo File, LibraryCatalogStore.CatalogFileInspection Inspection)> backups)
    {
        return backups.Where(backup => !IsSafetyBackup(backup.File)).ToList();
    }

    /// <summary>The current- and older-version backups, the ones a restore can open and rotation may delete, oldest first.</summary>
    private static List<(FileInfo File, LibraryCatalogStore.CatalogFileInspection Inspection)> RestorableBackups(string backupDirectory)
    {
        return ListBackups(backupDirectory)
            .Where(backup => backup.Inspection is LibraryCatalogStore.CatalogFileInspection.Usable or LibraryCatalogStore.CatalogFileInspection.Older)
            .ToList();
    }

    private static List<FileInfo> CurrentVersion(IEnumerable<(FileInfo File, LibraryCatalogStore.CatalogFileInspection Inspection)> backups)
    {
        return backups
            .Where(backup => backup.Inspection == LibraryCatalogStore.CatalogFileInspection.Usable)
            .Select(backup => backup.File)
            .ToList();
    }

    /// <summary>The newest current-version backups the count keeps, by path, from <paramref name="current"/>, oldest first.</summary>
    private static HashSet<string> KeptByCount(IEnumerable<FileInfo> current, BackupSettings settings)
    {
        return new HashSet<string>(current.TakeLast(Math.Max(1, settings.NumberOfBackups)).Select(file => file.FullName), StringComparer.Ordinal);
    }

    /// <summary>
    /// The backups daily retention keeps, by path: the newest current- or older-version backup of each date in its window,
    /// today included, by the instant in its name in the server's time zone. None while daily retention is off.
    /// </summary>
    private static HashSet<string> KeptByDate(
        IEnumerable<(FileInfo File, LibraryCatalogStore.CatalogFileInspection Inspection)> backups,
        BackupSettings settings,
        TimeProvider timeProvider)
    {
        if (settings.DailyBackupDays <= 0)
        {
            return new HashSet<string>(StringComparer.Ordinal);
        }

        var zone = timeProvider.LocalTimeZone;
        var today = DateOnly.FromDateTime(timeProvider.GetLocalNow().DateTime);
        var firstDay = today.AddDays(-(settings.DailyBackupDays - 1));
        return backups
            .Select(backup => (backup.File, When: GetBackupInstant(backup.File)))
            .GroupBy(backup => DateOnly.FromDateTime(TimeZoneInfo.ConvertTime(backup.When, zone).DateTime))
            .Where(date => date.Key >= firstDay && date.Key <= today)
            .Select(date => date
                .OrderByDescending(backup => backup.When)
                .ThenByDescending(backup => backup.File.Name, StringComparer.Ordinal)
                .First()
                .File.FullName)
            .ToHashSet(StringComparer.Ordinal);
    }

    /// <summary>A backup a restore can open, as the restore list shows it.</summary>
    internal sealed record ListedBackup(string Name, DateTimeOffset CreatedAt, TakenBefore? TakenBefore, bool Daily);

    /// <summary>
    /// The backups a restore can open, the current- and older-version ones: the ones taken before an import or a restore
    /// first, then the others, each newest first. One kept only by daily retention, by the rule rotation keeps it by, is
    /// daily.
    /// </summary>
    internal static IReadOnlyList<ListedBackup> ListRestorable(string appDataDirectory, TimeProvider timeProvider)
    {
        var backupDirectory = Path.Combine(appDataDirectory, LibraryCatalogStore.BackupDirectoryName);
        if (!Directory.Exists(backupDirectory))
        {
            return [];
        }

        var settings = ReadSettings(appDataDirectory);
        List<(FileInfo File, LibraryCatalogStore.CatalogFileInspection Inspection)> backups;
        lock (Gate)
        {
            // Under the gate, so a backup still being written isn't listed.
            backups = RestorableBackups(backupDirectory);
        }

        // Only the scheduled backups are counted and kept by date, as rotation keeps them.
        var scheduled = Scheduled(backups);
        var byCount = KeptByCount(CurrentVersion(scheduled), settings);
        var byDate = KeptByDate(scheduled, settings, timeProvider);
        return backups
            .Select(backup =>
            {
                TryParseBackupName(backup.File.Name, out _, out var takenBefore);
                var path = backup.File.FullName;
                return new ListedBackup(backup.File.Name, GetBackupInstant(backup.File), takenBefore, byDate.Contains(path) && !byCount.Contains(path));
            })
            .OrderBy(backup => backup.TakenBefore == null ? 1 : 0)
            .ThenByDescending(backup => backup.CreatedAt)
            .ThenByDescending(backup => backup.Name, StringComparer.Ordinal)
            .ToList();
    }

    /// <summary>
    /// The path of the backup named <paramref name="name"/>, a file name alone, when a restore can open it, or null when
    /// it is gone, isn't a backup's name, or is at a newer version or not a catalog.
    /// </summary>
    internal static string? RestorablePath(string appDataDirectory, string name)
    {
        if (string.IsNullOrWhiteSpace(name) ||
            Path.GetFileName(name) != name ||
            !name.StartsWith(LibraryCatalogStore.BackupFilePrefix, StringComparison.Ordinal) ||
            IsSidecar(name))
        {
            return null;
        }

        var path = Path.Combine(appDataDirectory, LibraryCatalogStore.BackupDirectoryName, name);
        return LibraryCatalogStore.InspectCatalogFile(path) is LibraryCatalogStore.CatalogFileInspection.Usable or LibraryCatalogStore.CatalogFileInspection.Older
            ? path
            : null;
    }

    /// <summary>
    /// When a backup was written: the instant its name records, which survives copying the backups folder, or its file
    /// time where the name doesn't hold one.
    /// </summary>
    private static DateTimeOffset GetBackupInstant(FileInfo file)
    {
        if (TryParseBackupName(file.Name, out var named, out _))
        {
            return named;
        }

        return new DateTimeOffset(DateTime.SpecifyKind(BackupFileNaming.GetFileOrderingUtcTimestamp(file), DateTimeKind.Utc));
    }

    /// <summary>
    /// Valid current-version scheduled catalog backups, oldest first. Only these count toward the backup limit and
    /// gap, and only these are trimmed by the limit. Backups taken before an import or a restore, backups at another
    /// schema version, files that are not a catalog, and files that cannot be read are left out.
    /// </summary>
    private static List<FileInfo> ListCatalogBackups(string backupDirectory)
    {
        return ListBackups(backupDirectory)
            .Where(backup => backup.Inspection == LibraryCatalogStore.CatalogFileInspection.Usable && !IsSafetyBackup(backup.File))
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
