using System.Globalization;
using System.IO.Enumeration;
using System.Threading;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using ReelRoulette.Core.Fingerprints;
using ReelRoulette.Core.Library;
using ReelRoulette.Core.Playback;
using ReelRoulette.Server.Contracts;
using SkiaSharp;

namespace ReelRoulette.Server.Services;

public sealed class RefreshPipelineService : BackgroundService
{
    private const int ThumbnailMaxEdge = 480;
    private static readonly TimeSpan ScanProgressInterval = TimeSpan.FromMilliseconds(500);
    private const int NameSortKeyBatchSize = 1000;
    private const int MoveBatchSize = 1000;

    /// <summary>
    /// How many videos the loudness stage scans at once. Each scan reads its whole video, or ten minutes of a
    /// long one, and on a library over a network share a second scan at once barely adds throughput while it
    /// makes a video starting or seeking there wait longer.
    /// </summary>
    internal const int LoudnessScanConcurrency = 1;

    private static readonly Regex IntegratedLufsRegex = new(
        @"(?:^|\s)I:\s*(?<value>-?\d+(?:\.\d+)?)\s*LUFS\b",
        RegexOptions.Compiled | RegexOptions.IgnoreCase);
    private static readonly Regex PeakDbfsRegex = new(
        @"(?:^|\s)(?:Peak|True peak):\s*(?<value>-?\d+(?:\.\d+)?)\s*dBFS\b",
        RegexOptions.Compiled | RegexOptions.IgnoreCase);

    // The stages' ids, as the status's currentStage names them.
    private const string SourceRefreshStage = "sourceRefresh";
    private const string NameSortKeysStage = "nameSortKeys";
    private const string TmdbMetadataStage = "tmdbMetadata";
    private const string FingerprintScanStage = "fingerprintScan";
    private const string VideoProbeStage = "videoProbe";
    private const string LoudnessScanStage = "loudnessScan";
    private const string ThumbnailGenerationStage = "thumbnailGeneration";

    private const string LogComponent = "refresh.pipeline";

    /// <summary>
    /// How long a source's walk takes before it's a warning: twice the slowest measured, 15 s for the largest source of a
    /// library of 49,100 items on a NAS over SMB, so a slower one means a share that's struggling.
    /// </summary>
    internal static readonly TimeSpan SlowWalk = TimeSpan.FromSeconds(30);

    /// <summary>
    /// How long one file's check takes before it's a warning. The same library's checks average about 5 ms a file, so one
    /// this slow means a share that stopped answering.
    /// </summary>
    internal static readonly TimeSpan SlowFileCheck = TimeSpan.FromSeconds(10);

    /// <summary>The integrated loudness ffmpeg's <c>ebur128</c> reports for digital silence, its floor.</summary>
    private const double DigitalSilenceLufs = -70.0;

    private readonly ServerStateService _state;
    private readonly ILogger<RefreshPipelineService> _logger;
    private readonly FileFingerprintService _fingerprintService = new();
    private readonly object _runLock = new();
    private readonly LibraryCatalogHost _catalog;
    private readonly object _catalogWriteLock = new();
    private Task? _fingerprintWriteHold;
    private Task? _discoveredInsertHold;
    private readonly TaskCompletionSource _discoveredInsertEntered = new(TaskCreationOptions.RunContinuationsAsynchronously);
    private readonly TaskCompletionSource _fingerprintWriteEntered = new(TaskCreationOptions.RunContinuationsAsynchronously);
    private Task? _thumbnailWriteHold;
    private readonly TaskCompletionSource _thumbnailWriteEntered = new(TaskCreationOptions.RunContinuationsAsynchronously);
    private Task? _thumbnailAfterWriteHold;
    private readonly TaskCompletionSource _thumbnailAfterWriteEntered = new(TaskCreationOptions.RunContinuationsAsynchronously);
    private Task? _thumbnailCleanupHold;
    private readonly TaskCompletionSource _thumbnailCleanupEntered = new(TaskCreationOptions.RunContinuationsAsynchronously);
    private readonly string _thumbnailDir;
    private readonly CoreSettingsService _coreSettings;
    private readonly TmdbMetadataService _tmdb;
    private RefreshStatusSnapshot _status = new();
    private DateTimeOffset _nextAutoRunUtc;
    private bool _isRunLoopActive;
    private readonly CancellationTokenSource _shutdown = new();
    // The running run's own cancellation, linked to _shutdown, so a source change can cancel one run alone.
    private CancellationTokenSource? _runCancel;
    // A source change canceled the running run, and a new run starts once it has stopped.
    private bool _restartPending;
    // An import is replacing the catalog, or a source's folder is moving, so no run starts: by hand, automatically, or for
    // a source change. Null while no hold is in place; otherwise the sentence a run started meanwhile is refused with.
    private string? _heldMessage;
    private readonly TaskCompletionSource _toolCheckEntered = new(TaskCreationOptions.RunContinuationsAsynchronously);
    private Task? _toolCheckHold;
    private Func<DateTimeOffset> _progressClock = () => DateTimeOffset.UtcNow;
    private (bool Ffmpeg, bool Ffprobe)? _toolAvailability;
    private Func<string, string, TimeSpan?, CancellationToken, Task<FileLoudnessInfo?>> _analyzeLoudness = AnalyzeLoudnessAsync;
    private readonly VideoProbeService _videoProbes;
    private Func<string, ICollection<string>, IEnumerable<string>> _listMediaFiles = EnumerateMediaFiles;
    private Func<string, FileFingerprintResult> _readCandidate;
    private Func<string, FileCheck?> _checkFile = CheckFile;
    // The clock that times a run, its stages, the walks, and the file checks.
    private TimeProvider _time = TimeProvider.System;
    private long _runStarted;
    // When the stage the run is in started, which its end's entry takes its duration from.
    private (string Stage, long Started)? _timedStage;

    public RefreshPipelineService(
        ServerStateService state,
        ILogger<RefreshPipelineService> logger,
        CoreSettingsService coreSettings,
        LibraryCatalogHost catalog,
        TmdbMetadataService tmdb,
        VideoProbeService videoProbes,
        string? appDataPathOverride = null)
    {
        _state = state;
        _logger = logger;
        _tmdb = tmdb;
        _coreSettings = coreSettings;
        _catalog = catalog;
        _readCandidate = _fingerprintService.ComputeFingerprint;
        _videoProbes = videoProbes;

        _thumbnailDir = LibraryCatalogHost.LocalThumbnailDirectory(appDataPathOverride);
        Directory.CreateDirectory(Path.GetDirectoryName(_thumbnailDir)!);
        var refreshSettings = _coreSettings.GetRefreshSettings();
        _nextAutoRunUtc = DateTimeOffset.UtcNow.AddMinutes(refreshSettings.AutoRefreshIntervalMinutes);
    }

    public RefreshStatusSnapshot GetStatus()
    {
        lock (_runLock)
        {
            return CloneStatus(_status);
        }
    }

    internal DateTimeOffset NextAutoRunUtc
    {
        get
        {
            lock (_runLock)
            {
                return _nextAutoRunUtc;
            }
        }
    }

    public RefreshSettingsSnapshot UpdateSettings(RefreshSettingsUpdateRequest request)
    {
        lock (_runLock)
        {
            var updated = _coreSettings.UpdateRefreshSettings(request);
            ScheduleNextAutoRunFromNowLocked();
            return updated;
        }
    }

    public RefreshStartResponse TryStartManual()
    {
        if (!_catalog.HasLibrary)
        {
            return new RefreshStartResponse
            {
                Accepted = false,
                Message = _catalog.UnavailableMessage
            };
        }

        if (!TryReserveRun("manual", out var runId))
        {
            lock (_runLock)
            {
                return _heldMessage != null
                    ? new RefreshStartResponse { Accepted = false, Message = _heldMessage }
                    : new RefreshStartResponse
                    {
                        Accepted = false,
                        Message = "A refresh is already running.",
                        RunId = _status.RunId
                    };
            }
        }

        _ = Task.Run(RunReservedAsync);
        return new RefreshStartResponse
        {
            Accepted = true,
            Message = "started",
            RunId = runId
        };
    }

    /// <summary>
    /// For an import that replaces the catalog, or a source's folder moving: holds every refresh back until the answer is
    /// disposed, since a run keeps the catalog's items in memory through each stage and writes back by id. A refresh
    /// started meanwhile is refused with <paramref name="heldMessage"/>. Answers null while a refresh runs, with
    /// <paramref name="heldBy"/> null, or while another hold is in place, with <paramref name="heldBy"/> its sentence.
    /// </summary>
    internal IDisposable? TryHoldRuns(string heldMessage, out string? heldBy)
    {
        lock (_runLock)
        {
            heldBy = _heldMessage;
            if (_heldMessage != null || _isRunLoopActive || _status.IsRunning)
            {
                return null;
            }

            _heldMessage = heldMessage;
            return new RunHold(this);
        }
    }

    /// <summary>
    /// For an import that replaced the catalog, while it holds refreshes back: the status of the last run described the
    /// library before it, its counts and its sources included, so the status starts over as no refresh since the server
    /// started, and goes to every client.
    /// </summary>
    internal void ForgetLastRun()
    {
        lock (_runLock)
        {
            _status = new RefreshStatusSnapshot();
            PublishStatusLocked();
        }
    }

    private sealed class RunHold(RefreshPipelineService refresh) : IDisposable
    {
        private int _released;

        public void Dispose()
        {
            if (Interlocked.Exchange(ref _released, 1) == 0)
            {
                lock (refresh._runLock)
                {
                    refresh._heldMessage = null;
                }
            }
        }
    }

    /// <summary>
    /// For a source change that changes what a refresh does: cancels a running refresh and starts a new run once the
    /// canceled one has fully stopped, or, with <paramref name="startWhenIdle"/>, starts a run when none runs.
    /// <paramref name="change"/> words the change for last.log, such as "a source was added".
    /// </summary>
    public void RestartForSourceChange(string change, bool startWhenIdle)
    {
        lock (_runLock)
        {
            if (_isRunLoopActive)
            {
                if (_restartPending)
                {
                    // The run is already canceled, and the restart it waits for reads the sources at its start.
                    return;
                }

                _restartPending = true;
                // Cancel would continue the run's canceled awaits on this caller, inside the lock, so they go to the
                // thread pool. The run sees the cancel at once either way.
                _ = _runCancel!.CancelAsync();
                _logger.LogEntry(
                    LogLevel.Information,
                    Fields("RestartRefresh"),
                    "Library refresh run={RunId} canceled: {Change}. A new run starts once it stops.",
                    _status.RunId,
                    change);
                return;
            }
        }

        if (startWhenIdle && !_shutdown.IsCancellationRequested)
        {
            TryStartManual();
        }
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var registration = stoppingToken.Register(static state => ((CancellationTokenSource)state!).Cancel(), _shutdown);
        try
        {
            while (!stoppingToken.IsCancellationRequested)
            {
                bool shouldRun;
                lock (_runLock)
                {
                    // A run reads the catalog first, and an exception that escapes this loop stops the host,
                    // so without a library the run never starts.
                    var refreshSettings = _coreSettings.GetRefreshSettings();
                    shouldRun = _catalog.HasLibrary &&
                                refreshSettings.AutoRefreshEnabled &&
                                !_status.IsRunning &&
                                !_isRunLoopActive &&
                                _heldMessage == null &&
                                DateTimeOffset.UtcNow >= _nextAutoRunUtc;
                }

                if (shouldRun)
                {
                    if (TryReserveRun("auto", out _))
                    {
                        await RunReservedAsync();
                    }
                }

                await Task.Delay(TimeSpan.FromSeconds(2), stoppingToken);
            }
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
        {
        }
    }

    public override async Task StopAsync(CancellationToken cancellationToken)
    {
        _shutdown.Cancel();
        await base.StopAsync(cancellationToken);
    }

    internal void CancelRunsForShutdown()
    {
        _shutdown.Cancel();
    }

    /// <summary>
    /// The next ffmpeg or ffprobe availability check waits on <paramref name="hold"/> inside its try.
    /// A shutdown cancel is then observed by the same catch as a blocked tool process.
    /// </summary>
    internal void HoldNextToolCheck(Task hold)
    {
        _toolCheckHold = hold ?? throw new ArgumentNullException(nameof(hold));
    }

    internal Task ToolCheckEntered => _toolCheckEntered.Task;

    /// <summary>
    /// The clock every stage's progress throttle reads.
    /// </summary>
    internal void SetProgressClock(Func<DateTimeOffset> clock)
    {
        _progressClock = clock ?? throw new ArgumentNullException(nameof(clock));
    }

    /// <summary>The clock that times a run, its stages, the walks, and the file checks.</summary>
    internal void SetTimeProvider(TimeProvider time)
    {
        _time = time ?? throw new ArgumentNullException(nameof(time));
    }

    /// <summary>
    /// Checks each file in the fingerprint stage with <paramref name="check"/>, given the file's path and the check itself,
    /// so a test can make one slow.
    /// </summary>
    internal void SetFileChecker(Func<string, Func<string, FileCheck?>, FileCheck?> check)
    {
        ArgumentNullException.ThrowIfNull(check);
        _checkFile = path => check(path, CheckFile);
    }

    /// <summary>
    /// Answers the ffmpeg and ffprobe availability checks without running either, so the stages that need them run,
    /// or find them missing, whatever the machine has.
    /// </summary>
    internal void SetMediaToolsAvailable(bool ffmpeg = true, bool ffprobe = true)
    {
        _toolAvailability = (ffmpeg, ffprobe);
    }

    /// <summary>
    /// Scans each video in the loudness stage with <paramref name="analyze"/>, given the file's path and its known
    /// duration, in place of running ffmpeg.
    /// </summary>
    internal void SetLoudnessAnalyzer(Func<string, TimeSpan?, CancellationToken, Task<FileLoudnessInfo?>> analyze)
    {
        ArgumentNullException.ThrowIfNull(analyze);
        _analyzeLoudness = (path, _, duration, token) => analyze(path, duration, token);
    }

    /// <summary>
    /// Lists each source's media files in the source stage with <paramref name="list"/>, given the source's folder and
    /// the listing itself, so a test can change files between two listings.
    /// </summary>
    internal void SetMediaFileLister(Func<string, Func<string, IEnumerable<string>>, IEnumerable<string>> list)
    {
        ArgumentNullException.ThrowIfNull(list);
        _listMediaFiles = (root, unreadable) => list(root, folder => EnumerateMediaFiles(folder, unreadable));
    }

    /// <summary>
    /// Reads each file the source stage matches by its fingerprint with <paramref name="read"/>, given the file's path
    /// and the reading itself. The fingerprint stage reads its files as always.
    /// </summary>
    internal void SetCandidateReader(Func<string, Func<string, FileFingerprintResult>, FileFingerprintResult> read)
    {
        ArgumentNullException.ThrowIfNull(read);
        _readCandidate = path => read(path, _fingerprintService.ComputeFingerprint);
    }

    internal void HoldNextFingerprintWrite(Task hold)
    {
        _fingerprintWriteHold = hold ?? throw new ArgumentNullException(nameof(hold));
    }

    internal Task FingerprintWriteEntered => _fingerprintWriteEntered.Task;

    /// <summary>The source stage's next insert of a file it found waits on <paramref name="hold"/>, past its cancel check.</summary>
    internal void HoldNextDiscoveredInsert(Task hold)
    {
        _discoveredInsertHold = hold ?? throw new ArgumentNullException(nameof(hold));
    }

    internal Task DiscoveredInsertEntered => _discoveredInsertEntered.Task;

    internal void HoldNextThumbnailWrite(Task hold)
    {
        _thumbnailWriteHold = hold ?? throw new ArgumentNullException(nameof(hold));
    }

    internal Task ThumbnailWriteEntered => _thumbnailWriteEntered.Task;

    internal void HoldAfterNextThumbnailWrite(Task hold)
    {
        _thumbnailAfterWriteHold = hold ?? throw new ArgumentNullException(nameof(hold));
    }

    internal Task ThumbnailAfterWriteEntered => _thumbnailAfterWriteEntered.Task;

    internal void HoldNextThumbnailCleanup(Task hold)
    {
        _thumbnailCleanupHold = hold ?? throw new ArgumentNullException(nameof(hold));
    }

    internal Task ThumbnailCleanupEntered => _thumbnailCleanupEntered.Task;

    public string GetThumbnailPath(string itemId)
    {
        return Path.Combine(_thumbnailDir, $"{itemId}.jpg");
    }

    public void EnrichListedItems(JsonArray items)
    {
        foreach (var node in items)
        {
            if (node is not JsonObject item)
            {
                continue;
            }

            var itemId = item["id"]?.GetValue<string>()?.Trim();
            if (string.IsNullOrWhiteSpace(itemId))
            {
                item["hasThumbnail"] = false;
                item.Remove("thumbnailVersion");
                item.Remove("thumbnailWidth");
                item.Remove("thumbnailHeight");
                continue;
            }

            var thumbnail = new FileInfo(GetThumbnailPath(itemId));
            item["hasThumbnail"] = thumbnail.Exists;
            if (thumbnail.Exists)
            {
                item["thumbnailVersion"] = ServedImage.Version(thumbnail);
            }
            else
            {
                item.Remove("thumbnailVersion");
            }

            if (!PositiveThumbnailDimension(item["thumbnailWidth"]) || !PositiveThumbnailDimension(item["thumbnailHeight"]))
            {
                item.Remove("thumbnailWidth");
                item.Remove("thumbnailHeight");
            }
        }
    }

    private bool TryReserveRun(string trigger, out string? runId)
    {
        lock (_runLock)
        {
            if (_heldMessage != null || _isRunLoopActive || _status.IsRunning)
            {
                runId = null;
                return false;
            }

            _isRunLoopActive = true;
            runId = StartRunLocked(trigger);
            return true;
        }
    }

    /// <summary>A fresh status and cancellation for a run reserved under <see cref="_runLock"/>.</summary>
    private string StartRunLocked(string trigger)
    {
        _runCancel = CancellationTokenSource.CreateLinkedTokenSource(_shutdown.Token);
        _status = new RefreshStatusSnapshot
        {
            IsRunning = true,
            RunId = Guid.NewGuid().ToString("N"),
            Trigger = trigger,
            StartedUtc = DateTimeOffset.UtcNow
        };
        _runStarted = _time.GetTimestamp();
        _timedStage = null;
        _logger.LogEntry(LogLevel.Information, Fields("StartRefresh"), "Library refresh started run={RunId} trigger={Trigger}.", _status.RunId, trigger);
        PublishStatusLocked();
        return _status.RunId;
    }

    /// <summary>
    /// Runs the reserved run, then each run a source change asked for while it ran, on this one task, so a canceled
    /// run's end never writes over its successor's status and no automatic run slips in between.
    /// </summary>
    private async Task RunReservedAsync()
    {
        var runAgain = true;
        while (runAgain)
        {
            CancellationTokenSource runCancel;
            lock (_runLock)
            {
                runCancel = _runCancel!;
            }

            var ended = false;
            try
            {
                await ExecuteReservedRunAsync(runCancel.Token);
                ended = true;
            }
            finally
            {
                lock (_runLock)
                {
                    _runCancel = null;
                    runCancel.Dispose();
                    runAgain = ended && TryStartRestartLocked();
                    if (!runAgain)
                    {
                        _restartPending = false;
                        ScheduleNextAutoRunFromNowLocked();
                        _isRunLoopActive = false;
                    }
                }
            }
        }
    }

    /// <summary>Starts the run a source change asked for, unless shutdown or a missing library stops it.</summary>
    private bool TryStartRestartLocked()
    {
        if (!_restartPending)
        {
            return false;
        }

        _restartPending = false;
        if (_shutdown.IsCancellationRequested || !_catalog.HasLibrary)
        {
            return false;
        }

        StartRunLocked("manual");
        return true;
    }

    private async Task ExecuteReservedRunAsync(CancellationToken cancellationToken)
    {
        using var deferredCatalogBackup = LibraryCatalogBackup.Defer(_catalog.Session.DatabasePath);
        try
        {
            await RunSourceRefreshAsync(cancellationToken);
            RunNameSortKeyStage(cancellationToken);
            await RunTmdbStageAsync(cancellationToken);
            await RunFingerprintStageAsync(cancellationToken);
            await RunProbeStageWithOneShotAsync(cancellationToken);
            await RunLoudnessStageWithOneShotAsync(cancellationToken);
            await RunThumbnailStageAsync(cancellationToken);

            lock (_runLock)
            {
                _status.IsRunning = false;
                _status.CurrentStage = null;
                _status.CompletedUtc = DateTimeOffset.UtcNow;
                LogRunEnd(LogLevel.Information, error: null, "Library refresh finished run={RunId} keptSources={KeptSources} durationMs={DurationMs}.", _status.KeptSources.Count);
                PublishStatusLocked();
            }
        }
        catch (Exception ex) when (IsPipelineCancellation(ex, cancellationToken))
        {
            lock (_runLock)
            {
                LogRunEnd(LogLevel.Information, error: null, "Library refresh canceled run={RunId} stage={Stage} durationMs={DurationMs}.", _status.CurrentStage);
                _status.IsRunning = false;
                _status.CurrentStage = null;
                // Leave CompletedUtc unset so clients do not treat shutdown as a finished refresh.
                PublishStatusLocked();
            }
        }
        catch (Exception ex)
        {
            lock (_runLock)
            {
                // The status goes to every client, and the error can name a file, so only its entry has the error, written
                // before the failed status goes out, so last.log has why before any client asks.
                LogRunEnd(LogLevel.Error, ex, "Library refresh failed run={RunId} stage={Stage} durationMs={DurationMs}.", _status.CurrentStage);
                // CurrentStage stays the stage the run stopped in, which clients name in their failed line.
                _status.IsRunning = false;
                _status.Failed = true;
                _status.CompletedUtc = DateTimeOffset.UtcNow;
                PublishStatusLocked();
            }
        }
    }

    private static ServerLogFields Fields(string operation) => new(ServerLogCategory.Job, LogComponent, operation);

    /// <summary>
    /// Logs how the run ended, whose message names its id, then <paramref name="detail"/>, then how long it took. Called
    /// under <see cref="_runLock"/>.
    /// </summary>
    private void LogRunEnd(LogLevel level, Exception? error, string message, object? detail) =>
        _logger.LogEntry(level, Fields("EndRefresh"), error, message, _status.RunId, detail, ElapsedMs(_runStarted));

    private long ElapsedMs(long started) => (long)_time.GetElapsedTime(started).TotalMilliseconds;

    private static bool IsPipelineCancellation(Exception exception, CancellationToken cancellationToken)
    {
        if (!cancellationToken.IsCancellationRequested)
        {
            return false;
        }

        if (exception is OperationCanceledException)
        {
            return true;
        }

        return exception is AggregateException aggregate &&
               aggregate.Flatten().InnerExceptions.All(inner => inner is OperationCanceledException);
    }

    private void ScheduleNextAutoRunFromNowLocked()
    {
        _nextAutoRunUtc = DateTimeOffset.UtcNow.AddMinutes(_coreSettings.GetRefreshSettings().AutoRefreshIntervalMinutes);
    }

    /// <summary>
    /// Lists every source, then matches the missing items with the files they moved to, within a source or between
    /// sources, and only then saves the moves, adds new files, and removes missing items and the listed ones of a type
    /// their source doesn't take, whose files stay on disk. So a run that stops before it saves changes nothing, and
    /// neither the sources' order nor which one a file moved to matters. Whenever it can't tell whether a file moved, it
    /// leaves the item and the file as they are for the next refresh.
    /// </summary>
    private Task RunSourceRefreshAsync(CancellationToken cancellationToken)
    {
        StartStage(SourceRefreshStage);

        // Every file this refresh adds shares one date added, so the date added sort orders them by name.
        var addedUtc = DateTime.UtcNow;
        var sources = _catalog.Session.ReadRefreshSources()
            .Where(source => source.IsEnabled && !string.IsNullOrWhiteSpace(source.Id) && !string.IsNullOrWhiteSpace(source.RootPath))
            .ToList();
        var itemsBySource = _catalog.Session.ReadRefreshItems().ToLookup(item => item.SourceId, StringComparer.OrdinalIgnoreCase);

        var listed = ListSources(sources, FirstListing, cancellationToken);
        LogUnreadableFolders(listed);
        var unreadable = new UnreadableFolders(listed);

        // Each present item's path as it was listed. Paths compare ignoring case, so on a case-sensitive disk the item's
        // own spelling may not open the file.
        var presentPaths = new Dictionary<CatalogRefreshItem, string>();
        // The present items of a type their source doesn't take.
        var notTaken = new List<CatalogRefreshItem>();
        var missing = new List<CatalogRefreshItem>();
        foreach (var (source, paths, _) in listed)
        {
            var sourceItems = itemsBySource[source.Id].ToList();

            // A root that lists no media files while the library still holds items from it is far more likely a drive
            // or share that isn't mounted than a source whose every file was deleted, so nothing is removed from it, and
            // none of its items match, since a new file elsewhere may be a copy.
            if (paths.Count == 0 && sourceItems.Count > 0)
            {
                _logger.LogEntry(
                    LogLevel.Warning,
                    Fields("ListSource"),
                    "Source id={SourceId} lists no media files but the library has {Items} items from it; none were removed. Check that its drive or share is mounted.",
                    source.Id,
                    sourceItems.Count);
                RecordKeptSource(source.Id, sourceItems.Count);
                continue;
            }

            foreach (var item in sourceItems)
            {
                cancellationToken.ThrowIfCancellationRequested();
                if (paths.TryGetValue(item.FullPath, out var path))
                {
                    presentPaths[item] = path;
                    if (!SourceMediaTypes.Take(source.MediaTypes, item.MediaType))
                    {
                        notTaken.Add(item);
                    }
                }
                // An item whose file is still there, though it wasn't listed, or that is under a folder that can't be
                // read, stays as it is and never matches.
                else if (!unreadable.Hold(item) && IsGone(item.FullPath))
                {
                    missing.Add(item);
                }
            }
        }

        // Their sizes are read once every source is listed, so a file copied meanwhile has its final size.
        var newFiles = FindNewFiles(listed, itemsBySource);
        ReadInfo(newFiles, cancellationToken);

        var missingBySize = new ItemsBySize(missing);
        var candidates = newFiles.Where(file => !file.IsUnreadable && missingBySize.ThatCouldBe(file).Any()).ToList();
        ReadFingerprints(candidates, cancellationToken);
        var moves = MovedFileMatching.Pair(missingBySize, candidates);

        // A missing item is kept while a new file that isn't matched could be it: one that couldn't be read in full, or
        // one of its type and size with other content, which is no longer new in the next refresh.
        var unmatchedNewFiles = newFiles.Except(moves.Values).ToList();
        var gone = missing.Except(moves.Keys).Except(unmatchedNewFiles.SelectMany(missingBySize.ThatCouldBe)).ToList();
        if (gone.Count > 0)
        {
            // A file that moved while the sources were listed may have been seen in neither place, so they're listed
            // again, and an item that a file which appeared since could be is kept. So are the items of a source whose
            // folder is missing now or lists no media files, since its drive or share may have gone.
            var listedAgain = ListSources(sources, SecondListing, cancellationToken);
            var warned = listed.Where(source => source.UnreadableFolders.Count > 0).Select(source => source.Source.Id).ToHashSet();
            LogUnreadableFolders(listedAgain.Where(source => !warned.Contains(source.Source.Id)));
            var knownPaths = newFiles.Select(file => file.Path).ToHashSet(StringComparer.OrdinalIgnoreCase);
            var appeared = FindNewFiles(listedAgain, itemsBySource).Where(file => !knownPaths.Contains(file.Path)).ToList();
            ReadInfo(appeared, cancellationToken);
            var stillThere = listedAgain
                .Where(source => source.Paths.Count > 0)
                .Select(source => source.Source.Id)
                .ToHashSet(StringComparer.OrdinalIgnoreCase);
            gone = gone
                .Where(item => stillThere.Contains(item.SourceId))
                .Except(appeared.SelectMany(missingBySize.ThatCouldBe))
                .ToList();

            // A folder that can't be read now keeps its items too. One already matched waits, with its file, for the next refresh.
            unreadable = new UnreadableFolders(listed.Concat(listedAgain));
            gone.RemoveAll(unreadable.Hold);
            foreach (var item in moves.Keys.Where(unreadable.Hold).ToList())
            {
                moves.Remove(item);
            }
        }

        // It may also have been seen in both places, so a new file that could be a listed item whose file has gone since
        // waits for the next refresh too, which finds that item missing.
        var presentBySize = new ItemsBySize(presentPaths.Keys);
        var toAdd = new List<FoundFile>();
        foreach (var file in unmatchedNewFiles.Where(file => !file.IsUnreadable))
        {
            cancellationToken.ThrowIfCancellationRequested();
            if (!presentBySize.ThatCouldBe(file).Any(item => !File.Exists(presentPaths[item])))
            {
                toAdd.Add(file);
            }
        }

        var unmatchedItems = missing.Count - moves.Count - gone.Count;
        var unmatchedFiles = newFiles.Count - moves.Count - toAdd.Count;

        // The matched items, and the present ones whose file or folder was renamed only by case.
        var sourcesById = sources.ToLookup(source => source.Id, StringComparer.OrdinalIgnoreCase);
        var toSave = moves
            .Select(move => (Item: move.Key, Move: MoveTo(move.Value, move.Key, move.Value.SizeBytes!.Value, move.Value.LastWriteTimeUtc!.Value)))
            .Concat(presentPaths
                .ExceptBy(notTaken, present => present.Key)
                .Where(present => IsRenamedByCase(present.Key, present.Value, unreadable))
                .Select(present => (Item: present.Key, Move: CaseRename(present.Key, new FoundFile(sourcesById[present.Key.SourceId].First(), present.Value))))
                .Where(rename => rename.Move != null)
                .Select(rename => (rename.Item, Move: rename.Move!)))
            .ToList();
        var renamed = 0;
        var moved = 0;
        foreach (var batch in toSave.Chunk(MoveBatchSize))
        {
            cancellationToken.ThrowIfCancellationRequested();
            var saved = SaveMoves(batch.Select(entry => entry.Move).ToList());
            foreach (var (item, move) in batch.Where(entry => saved.Contains(entry.Item.Id)))
            {
                // A file in the same folder, ignoring case, has another name or another casing.
                if (string.Equals(Path.GetDirectoryName(item.FullPath), Path.GetDirectoryName(move.FullPath), StringComparison.OrdinalIgnoreCase))
                {
                    renamed++;
                }
                else
                {
                    moved++;
                }
            }
        }

        var added = 0;
        foreach (var file in toAdd)
        {
            cancellationToken.ThrowIfCancellationRequested();
            if (InsertDiscoveredItem(file, addedUtc))
            {
                added++;
            }
        }

        // Every device hears of the items removed in one event, even when the refresh is canceled partway, since each
        // removal is already written.
        var removedIds = new List<string>();
        try
        {
            foreach (var item in gone)
            {
                cancellationToken.ThrowIfCancellationRequested();
                if (IsGone(item.FullPath) && DeleteRefreshItem(item))
                {
                    removedIds.Add(item.Id);
                }
            }

            // An item its source doesn't take is removed only while its file is there. A file that's gone since it was
            // listed may have moved, or its drive or share may have gone, so its item waits for the next refresh.
            foreach (var item in notTaken)
            {
                cancellationToken.ThrowIfCancellationRequested();
                if (File.Exists(presentPaths[item]) && DeleteRefreshItem(item))
                {
                    removedIds.Add(item.Id);
                }
            }
        }
        finally
        {
            _state.PublishItemsRemoved(removedIds);
        }

        var removed = removedIds.Count;

        CompleteStage(SourceRefreshStage, status =>
        {
            var stage = status.Stages.SourceRefresh;
            stage.Source = sources.Count;
            stage.SourceCount = sources.Count;
            stage.NewFilesFingerprinted = 0;
            stage.NewFilesToFingerprint = 0;
            stage.Added = added;
            stage.Removed = removed;
            stage.Renamed = renamed;
            stage.Moved = moved;
            stage.Unmatched = unmatchedItems + unmatchedFiles;
        });
        return Task.CompletedTask;
    }

    /// <summary>
    /// The media files in each source whose folder exists, of every type whatever the source takes, since a source that
    /// lists none may be a drive or share that isn't mounted. The stage's percent and source count follow it, from 0
    /// each time the sources are listed. Each source's walk is logged with its time and which <paramref name="listing"/> of
    /// the run it's in, as a warning when it took longer than <see cref="SlowWalk"/> or failed.
    /// </summary>
    private List<ListedSource> ListSources(IReadOnlyList<CatalogRefreshSource> sources, string listing, CancellationToken cancellationToken)
    {
        var listed = new List<ListedSource>();
        for (var index = 0; index < sources.Count; index++)
        {
            cancellationToken.ThrowIfCancellationRequested();
            UpdateStage(SourceRefreshStage, status =>
            {
                var stage = status.Stages.SourceRefresh;
                stage.Source = index + 1;
                stage.SourceCount = sources.Count;
                stage.NewFilesFingerprinted = 0;
                stage.NewFilesToFingerprint = 0;
                stage.Percent = StagePercent(index, sources.Count);
            });
            var source = sources[index];
            var started = _time.GetTimestamp();
            HashSet<string>? paths;
            var unreadable = new List<string>();
            try
            {
                paths = Directory.Exists(source.RootPath)
                    ? _listMediaFiles(source.RootPath, unreadable).ToHashSet(StringComparer.OrdinalIgnoreCase)
                    : null;
            }
            catch (Exception ex)
            {
                // It fails the run, whose own entry doesn't say which source it was or how long its walk had taken.
                _logger.LogEntry(
                    LogLevel.Warning,
                    Fields("ListSource"),
                    ex,
                    "Listing source id={SourceId} failed, listing={Listing} durationMs={DurationMs}.",
                    source.Id,
                    listing,
                    ElapsedMs(started));
                throw;
            }

            LogWalk(source.Id, listing, paths, _time.GetElapsedTime(started));
            if (paths != null)
            {
                listed.Add(new ListedSource(source, paths, unreadable));
            }
        }

        return listed;
    }

    // Which of a run's two listings of the sources a walk is in: the second is made only when items' files are gone.
    private const string FirstListing = "first";
    private const string SecondListing = "second";

    private void LogWalk(string sourceId, string listing, HashSet<string>? paths, TimeSpan elapsed)
    {
        var slow = elapsed > SlowWalk;
        _logger.LogEntry(
            slow || paths == null ? LogLevel.Warning : LogLevel.Information,
            Fields("ListSource"),
            paths == null
                ? "Source id={SourceId} has no folder to list, listing={Listing} files={Files} slow={Slow} durationMs={DurationMs}."
                : "Source listed id={SourceId} listing={Listing} files={Files} slow={Slow} durationMs={DurationMs}.",
            sourceId,
            listing,
            paths?.Count ?? 0,
            slow,
            (long)elapsed.TotalMilliseconds);
    }

    /// <summary>Warns once for each source the walk left folders out of, with how many, never their names.</summary>
    private void LogUnreadableFolders(IEnumerable<ListedSource> listed)
    {
        foreach (var source in listed.Where(source => source.UnreadableFolders.Count > 0))
        {
            _logger.LogEntry(
                LogLevel.Warning,
                Fields("ListSource"),
                "Source id={SourceId} has {UnreadableFolders} folders the server has no permission to read; their items were kept as they are.",
                source.Source.Id,
                source.UnreadableFolders.Count);
        }
    }

    /// <summary>A source whose folder exists, the media files in it, and the folders in it that the server has no permission to read.</summary>
    private sealed record ListedSource(CatalogRefreshSource Source, HashSet<string> Paths, IReadOnlyList<string> UnreadableFolders);

    /// <summary>The folders that couldn't be read, whose items' files can't be told to be there or gone.</summary>
    private sealed class UnreadableFolders(IEnumerable<ListedSource> listed)
    {
        private readonly HashSet<string> _folders = listed
            .SelectMany(source => source.UnreadableFolders)
            .Select(Path.TrimEndingDirectorySeparator)
            .ToHashSet(StringComparer.OrdinalIgnoreCase);

        /// <summary>Whether the item's stored path is anywhere under one of them.</summary>
        public bool Hold(CatalogRefreshItem item)
        {
            if (_folders.Count == 0)
            {
                return false;
            }

            for (var folder = Path.GetDirectoryName(item.FullPath); folder != null; folder = Path.GetDirectoryName(folder))
            {
                if (_folders.Contains(folder))
                {
                    return true;
                }
            }

            return false;
        }
    }

    /// <summary>
    /// Whether the system says no file is at the path. <see cref="File.Exists(string)"/> also answers false when it
    /// can't tell, as in a folder the server may not enter, and an item is never removed or moved for that.
    /// </summary>
    private static bool IsGone(string path)
    {
        if (string.IsNullOrWhiteSpace(path))
        {
            return true;
        }

        try
        {
            return File.GetAttributes(path).HasFlag(FileAttributes.Directory);
        }
        catch (Exception ex) when (ex is FileNotFoundException or DirectoryNotFoundException)
        {
            return true;
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            return false;
        }
    }

    /// <summary>
    /// Whether a present item was listed in another casing than its stored path, which opens nothing. Where the file
    /// system ignores case the stored path still opens the file, and while files of both casings exist it opens its own.
    /// </summary>
    private static bool IsRenamedByCase(CatalogRefreshItem item, string listedPath, UnreadableFolders unreadable) =>
        !string.Equals(item.FullPath, listedPath, StringComparison.Ordinal) && !unreadable.Hold(item) && IsGone(item.FullPath);

    /// <summary>
    /// The save of a file renamed only by case, or null when it's gone again. It keeps the size and write time the item
    /// has, so a file that also changed is still seen to have changed by the fingerprint stage.
    /// </summary>
    private static CatalogItemMove? CaseRename(CatalogRefreshItem item, FoundFile file)
    {
        if ((item.FileSizeBytes == null || item.LastWriteTimeUtc == null) && (!file.ReadInfo() || file.IsUnreadable))
        {
            return null;
        }

        return MoveTo(file, item, item.FileSizeBytes ?? file.SizeBytes!.Value, item.LastWriteTimeUtc ?? file.LastWriteTimeUtc!.Value);
    }

    private static CatalogItemMove MoveTo(FoundFile file, CatalogRefreshItem item, long sizeBytes, DateTime lastWriteTimeUtc) =>
        new(item.Id, file.Source.Id, file.Path, GetRelativePath(file.Source.RootPath, file.Path), file.FileName, sizeBytes, lastWriteTimeUtc);

    /// <summary>The listed files of a type their source takes that it has no item for.</summary>
    private static List<FoundFile> FindNewFiles(IEnumerable<ListedSource> listed, ILookup<string, CatalogRefreshItem> itemsBySource)
    {
        var newFiles = new List<FoundFile>();
        foreach (var (source, paths, _) in listed)
        {
            var itemPaths = itemsBySource[source.Id].Select(item => item.FullPath).ToHashSet(StringComparer.OrdinalIgnoreCase);
            newFiles.AddRange(paths
                .Where(path => !itemPaths.Contains(path))
                .Select(path => new FoundFile(source, path))
                .Where(file => SourceMediaTypes.Take(source.MediaTypes, file.MediaType)));
        }

        return newFiles;
    }

    /// <summary>Reads each file's size and write time, and takes the ones that aren't there out of the list.</summary>
    private static void ReadInfo(List<FoundFile> files, CancellationToken cancellationToken) =>
        files.RemoveAll(file =>
        {
            cancellationToken.ThrowIfCancellationRequested();
            return !file.ReadInfo();
        });

    /// <summary>Reads each file once for its fingerprint. The stage's percent starts again at 0 and follows it.</summary>
    private void ReadFingerprints(IReadOnlyList<FoundFile> files, CancellationToken cancellationToken)
    {
        var read = 0;
        var throttle = new RefreshProgressThrottle(ScanProgressInterval, _progressClock);

        void PublishProgress(bool force)
        {
            if (throttle.TryEnter(force))
            {
                UpdateStage(SourceRefreshStage, status =>
                {
                    var stage = status.Stages.SourceRefresh;
                    stage.NewFilesFingerprinted = read;
                    stage.NewFilesToFingerprint = files.Count;
                    stage.Percent = StagePercent(read, files.Count);
                });
            }
        }

        if (files.Count > 0)
        {
            PublishProgress(force: true);
        }

        foreach (var file in files)
        {
            cancellationToken.ThrowIfCancellationRequested();
            file.ReadFingerprint(_readCandidate);
            read++;
            PublishProgress(force: read == files.Count);
        }
    }

    /// <summary>
    /// Fills name sort keys that are missing, and recomputes every key when the key version changed.
    /// Insert and rename write the key with the row, so this usually finds nothing to do.
    /// </summary>
    internal void RunNameSortKeyStage(CancellationToken cancellationToken)
    {
        StartStage(NameSortKeysStage);
        var work = _catalog.Session.ReadNameSortKeyWork();
        var total = work.Items.Count;
        var processed = 0;
        var progressThrottle = new RefreshProgressThrottle(ScanProgressInterval, _progressClock);
        foreach (var batch in work.Items.Chunk(NameSortKeyBatchSize))
        {
            cancellationToken.ThrowIfCancellationRequested();
            _catalog.Session.WriteNameSortKeys(batch);
            processed += batch.Length;
            if (progressThrottle.TryEnter())
            {
                UpdateStage(NameSortKeysStage, status => SetCount(status.Stages.NameSortKeys, processed, total));
            }
        }

        if (work.VersionChanged)
        {
            _catalog.Session.SetNameSortKeyVersion();
        }

        CompleteStage(NameSortKeysStage, status => SetCount(status.Stages.NameSortKeys, processed, total));
    }

    /// <summary>
    /// Fetches the movies due from TMDB, in sources of movies, as <see cref="TmdbMetadataService.FetchDueMoviesAsync"/>
    /// says, publishing its count of them first and its progress at most once per interval. TMDB failing never fails the
    /// run: a problem completes the stage with it, and the next refresh tries again.
    /// </summary>
    internal async Task RunTmdbStageAsync(CancellationToken cancellationToken)
    {
        StartStage(TmdbMetadataStage);
        var progressThrottle = new RefreshProgressThrottle(ScanProgressInterval, _progressClock);
        var result = await _tmdb.FetchDueMoviesAsync(
            progress =>
            {
                if (progressThrottle.TryEnter(force: progress.Processed == 0))
                {
                    UpdateStage(TmdbMetadataStage, status => SetTmdbCounts(status.Stages.TmdbMetadata, progress));
                }
            },
            cancellationToken);
        CompleteStage(TmdbMetadataStage, status => SetTmdbCounts(status.Stages.TmdbMetadata, result));
    }

    private static void SetTmdbCounts(RefreshTmdbMetadataStage stage, TmdbFetchResult result)
    {
        SetCount(stage, result.Processed, result.Total);
        stage.Changed = result.Changed;
        stage.Failed = result.Failed;
        stage.Problem = result.Problem is { } problem ? TmdbMetadataService.ProblemName(problem) : null;
    }

    /// <summary>A file the fingerprint stage found, with its size and write time, or null for those when they can't be read.</summary>
    internal sealed record FileCheck((long Size, DateTime LastWriteUtc)? Stat);

    /// <summary>Looks at a file on disk, answering null when it isn't there.</summary>
    private static FileCheck? CheckFile(string path)
    {
        if (!File.Exists(path))
        {
            return null;
        }

        try
        {
            var info = new FileInfo(path);
            return new FileCheck((info.Length, info.LastWriteTimeUtc));
        }
        catch
        {
            return new FileCheck(Stat: null);
        }
    }

    internal async Task RunFingerprintStageAsync(CancellationToken cancellationToken)
    {
        var parallelism = Math.Clamp(_coreSettings.GetRefreshSettings().FingerprintScanMaxDegreeOfParallelism, 1, 16);
        var items = _catalog.Session.ReadRefreshItems();
        var itemCount = items.Count;
        var workList = new List<CatalogRefreshItem>();
        // Files the check found changed on disk, which hashing counts apart from new files.
        var changedOnDisk = new HashSet<CatalogRefreshItem>();
        var checkedCount = 0;
        var checkThrottle = new RefreshProgressThrottle(ScanProgressInterval, _progressClock);

        void PublishCheckProgress(bool force)
        {
            if (!checkThrottle.TryEnter(force))
            {
                return;
            }

            UpdateStage(FingerprintScanStage, status => SetCount(status.Stages.FingerprintScan, checkedCount, itemCount));
        }

        // A drive or share that stopped answering can make every check slow, so the first slow one is logged at once and the rest counted.
        var slowChecks = 0;
        var slowest = TimeSpan.Zero;

        FileCheck? TimedCheck(CatalogRefreshItem item)
        {
            var started = _time.GetTimestamp();
            var check = _checkFile(item.FullPath);
            var elapsed = _time.GetElapsedTime(started);
            if (elapsed > SlowFileCheck)
            {
                slowest = elapsed > slowest ? elapsed : slowest;
                if (++slowChecks == 1)
                {
                    _logger.LogEntry(
                        LogLevel.Warning,
                        Fields("CheckFile"),
                        "Checking the file of item {ItemId} in source {SourceId} took durationMs={DurationMs}. Its drive or share may not be answering.",
                        item.Id,
                        item.SourceId,
                        (long)elapsed.TotalMilliseconds);
                }
            }

            return check;
        }

        PublishCheckProgress(force: true);
        try
        {
            foreach (var item in items)
            {
                cancellationToken.ThrowIfCancellationRequested();
                if (string.IsNullOrWhiteSpace(item.FullPath) || TimedCheck(item) is not { } check)
                {
                    checkedCount++;
                    PublishCheckProgress(force: false);
                    continue;
                }

                var defaultsChanged = ApplyFingerprintDefaults(item);
                // A file that's there but can't be read keeps the size and time the item has.
                var haveStat = check.Stat != null;
                long? size = check.Stat?.Size ?? item.FileSizeBytes;
                DateTime? write = check.Stat?.LastWriteUtc ?? item.LastWriteTimeUtc;

                if (haveStat &&
                    !string.IsNullOrWhiteSpace(item.Fingerprint) &&
                    ((item.FileSizeBytes.HasValue && item.FileSizeBytes.Value != size) ||
                     (item.LastWriteTimeUtc.HasValue && !FileStamp.SameTime(item.LastWriteTimeUtc, write))))
                {
                    item.FingerprintStatus = 3;
                    changedOnDisk.Add(item);
                }

                if (!NeedsFingerprintProcessing(item))
                {
                    PersistObservedFingerprint(item, size, write, haveStat, defaultsChanged);
                    checkedCount++;
                    PublishCheckProgress(force: false);
                    continue;
                }

                if (haveStat)
                {
                    item.FileSizeBytes = size;
                    item.LastWriteTimeUtc = write;
                }

                workList.Add(item);
                checkedCount++;
                PublishCheckProgress(force: false);
            }
        }
        finally
        {
            // Also for a run canceled part way, as by a source change or the server stopping.
            if (slowChecks > 1)
            {
                _logger.LogEntry(
                    LogLevel.Warning,
                    Fields("CheckFile"),
                    "Slow file checks count={Count} slowestMs={SlowestMs}.",
                    slowChecks,
                    (long)slowest.TotalMilliseconds);
            }
        }

        PublishCheckProgress(force: true);

        var total = workList.Count;
        if (total == 0)
        {
            CompleteStage(FingerprintScanStage);
            return;
        }

        var processed = 0;
        var changed = 0;
        var failed = 0;
        var progressLock = new object();
        var hashThrottle = new RefreshProgressThrottle(ScanProgressInterval, _progressClock);

        void SetHashCounts(RefreshStatusSnapshot status)
        {
            var stage = status.Stages.FingerprintScan;
            stage.Phase = RefreshFingerprintStage.Hashing;
            SetCount(stage, Volatile.Read(ref processed), total);
            stage.Changed = Volatile.Read(ref changed);
            stage.Failed = Volatile.Read(ref failed);
        }

        void TryPublishFingerprintProgress(bool force)
        {
            lock (progressLock)
            {
                if (hashThrottle.TryEnter(force))
                {
                    UpdateStage(FingerprintScanStage, SetHashCounts);
                }
            }
        }

        TryPublishFingerprintProgress(force: true);

        await Task.Run(() =>
        {
            Parallel.ForEach(
                workList,
                new ParallelOptions
                {
                    MaxDegreeOfParallelism = parallelism,
                    CancellationToken = cancellationToken
                },
                item =>
                {
                    cancellationToken.ThrowIfCancellationRequested();
                    var path = item.FullPath;
                    if (string.IsNullOrWhiteSpace(path) || !File.Exists(path))
                    {
                        PersistHashedFingerprint(item, null, 2, item.FileSizeBytes, item.LastWriteTimeUtc, item.FingerprintLastUtc);
                        Interlocked.Increment(ref failed);
                        Interlocked.Increment(ref processed);
                        TryPublishFingerprintProgress(force: false);
                        return;
                    }

                    FileFingerprintResult? winner = null;
                    for (var attempt = 0; attempt < 2; attempt++)
                    {
                        var result = _fingerprintService.ComputeFingerprint(path);
                        winner = result;
                        if (!string.IsNullOrWhiteSpace(result.Error))
                        {
                            break;
                        }

                        if (result.IsStableRead && !string.IsNullOrWhiteSpace(result.Fingerprint))
                        {
                            break;
                        }

                        if (attempt < 1)
                        {
                            Thread.Sleep(80);
                        }
                    }

                    if (winner != null &&
                        string.IsNullOrWhiteSpace(winner.Error) &&
                        !string.IsNullOrWhiteSpace(winner.Fingerprint) &&
                        winner.IsStableRead)
                    {
                        PersistHashedFingerprint(item, winner.Fingerprint, 1, winner.FileSizeBytes, winner.LastWriteTimeUtc, DateTime.UtcNow);
                        if (changedOnDisk.Contains(item))
                        {
                            Interlocked.Increment(ref changed);
                        }
                    }
                    else
                    {
                        PersistHashedFingerprint(item, null, 2, item.FileSizeBytes, item.LastWriteTimeUtc, item.FingerprintLastUtc);
                        Interlocked.Increment(ref failed);
                    }

                    Interlocked.Increment(ref processed);
                    TryPublishFingerprintProgress(force: false);
                });
        }, cancellationToken);

        CompleteStage(FingerprintScanStage, SetHashCounts);
    }

    private static bool NeedsFingerprintProcessing(CatalogRefreshItem item)
    {
        if (string.IsNullOrWhiteSpace(item.Fingerprint))
        {
            return true;
        }

        // The app always writes a status with a fingerprint; if one is missing, do not rehash unless status is explicit.
        if (item.FingerprintStatus is null)
        {
            return false;
        }

        if (item.FingerprintStatus == 1)
        {
            return false;
        }

        return item.FingerprintStatus is 0 or 2 or 3;
    }

    private async Task RunProbeStageWithOneShotAsync(CancellationToken cancellationToken)
    {
        var settings = _coreSettings.GetRefreshSettings();
        var forceFullRescan = settings.ForceReprobeVideos;
        var stoppedForMissingTool = false;
        try
        {
            cancellationToken.ThrowIfCancellationRequested();
            stoppedForMissingTool = !await RunProbeStageAsync(cancellationToken, forceFullRescan);
        }
        finally
        {
            // A forced rescan that ffprobe wasn't found for stays pending, so it runs once ffprobe is there.
            if (forceFullRescan && !stoppedForMissingTool && !cancellationToken.IsCancellationRequested)
            {
                ConsumeRefreshRescanFlags(clearProbe: true, clearLoudness: false);
            }
        }
    }

    /// <summary>
    /// Probes each video without a current probe result, or every video in a forced rescan, and stores each result with
    /// the duration it read, from one ffprobe call. A result is current while its file has the size and write time it was
    /// read from, which the fingerprint stage has just read from disk, so a refresh probes each new or changed video, and
    /// the first refresh after the catalog upgrade that added probe results probes every video once. Returns false when
    /// it stopped because ffprobe wasn't found.
    /// </summary>
    private async Task<bool> RunProbeStageAsync(CancellationToken cancellationToken, bool forceFullRescan)
    {
        StartStage(VideoProbeStage);
        var videos = DistinctRefreshItemsByPath(_catalog.Session.ReadRefreshItems().Where(item => item.MediaType == 0));
        var filesToScan = forceFullRescan
            ? videos
            : videos.Where(item => !item.HasCurrentProbe).ToList();
        var total = filesToScan.Count;
        var processed = 0;
        var changed = 0;
        var failed = 0;
        var processedLock = new object();
        var progressThrottle = new RefreshProgressThrottle(ScanProgressInterval, _progressClock);

        if (total == 0)
        {
            CompleteStage(VideoProbeStage, status => status.Stages.VideoProbe.Forced = forceFullRescan);
            return true;
        }

        if (!await VerifyFfprobeAsync(MediaTools.ResolveTool("ffprobe"), cancellationToken))
        {
            CompleteStage(VideoProbeStage, status => status.FfprobeNotFound = true, missingTool: "ffprobe");
            return false;
        }

        PublishMediaScanStart(VideoProbeStage, progressThrottle, total, forceFullRescan);

        var scanTasks = filesToScan.Select(async item =>
        {
            if (cancellationToken.IsCancellationRequested)
            {
                return;
            }

            if (File.Exists(item.FullPath))
            {
                var probe = await _videoProbes.ProbeForRefreshAsync(item.FullPath, cancellationToken);
                if (probe is not null)
                {
                    bool replacedADifferentResult;
                    lock (_catalogWriteLock)
                    {
                        replacedADifferentResult = _catalog.Session.SetVideoProbe(item.Id, probe, new FileStamp(item.FileSizeBytes, item.LastWriteTimeUtc));
                    }

                    // A first result isn't a change, and neither is the same result read again.
                    if (replacedADifferentResult)
                    {
                        Interlocked.Increment(ref changed);
                    }
                }
                else
                {
                    // Nothing is stored, so the next refresh probes the video again.
                    Interlocked.Increment(ref failed);
                }
            }

            int currentProcessed;
            lock (processedLock)
            {
                processed++;
                currentProcessed = processed;
            }

            TryUpdateMediaScanProgress(VideoProbeStage, progressThrottle, currentProcessed, total, Volatile.Read(ref changed), Volatile.Read(ref failed));
        });

        await Task.WhenAll(scanTasks);
        CompleteStage(VideoProbeStage, status =>
            SetMediaScanCounts(status, VideoProbeStage, Volatile.Read(ref processed), total, Volatile.Read(ref changed), Volatile.Read(ref failed)));
        return true;
    }

    private async Task RunLoudnessStageWithOneShotAsync(CancellationToken cancellationToken)
    {
        var settings = _coreSettings.GetRefreshSettings();
        var forceFullRescan = settings.ForceRescanLoudness;
        var stoppedForMissingTool = false;
        try
        {
            cancellationToken.ThrowIfCancellationRequested();
            stoppedForMissingTool = !await RunLoudnessStageAsync(cancellationToken, forceFullRescan);
        }
        finally
        {
            // A forced rescan that ffmpeg wasn't found for stays pending, so it runs once ffmpeg is there.
            if (forceFullRescan && !stoppedForMissingTool && !cancellationToken.IsCancellationRequested)
            {
                ConsumeRefreshRescanFlags(clearProbe: false, clearLoudness: true);
            }
        }
    }

    /// <summary>Scans each video's loudness that the stage has to scan. Returns false when it stopped because ffmpeg wasn't found.</summary>
    private async Task<bool> RunLoudnessStageAsync(CancellationToken cancellationToken, bool forceFullRescan)
    {
        StartStage(LoudnessScanStage);
        var videos = DistinctRefreshItemsByPath(_catalog.Session.ReadRefreshItems().Where(item => item.MediaType == 0));
        var filesToScan = forceFullRescan
            ? videos
            : videos.Where(NeedsLoudness).ToList();
        var total = filesToScan.Count;
        var processed = 0;
        var changed = 0;
        var failed = 0;
        var processedLock = new object();
        var progressThrottle = new RefreshProgressThrottle(ScanProgressInterval, _progressClock);

        if (total == 0)
        {
            CompleteStage(LoudnessScanStage, status => status.Stages.LoudnessScan.Forced = forceFullRescan);
            return true;
        }

        var ffmpegPath = MediaTools.ResolveTool("ffmpeg");
        if (!await VerifyFfmpegAsync(ffmpegPath, cancellationToken))
        {
            CompleteStage(LoudnessScanStage, status => status.FfmpegNotFound = true, missingTool: "ffmpeg");
            return false;
        }

        PublishMediaScanStart(LoudnessScanStage, progressThrottle, total, forceFullRescan);

        var limit = new ParallelOptions { MaxDegreeOfParallelism = LoudnessScanConcurrency, CancellationToken = cancellationToken };
        await Parallel.ForEachAsync(filesToScan, limit, async (item, token) =>
        {
            if (File.Exists(item.FullPath))
            {
                var durationForLoudness = item.DurationTicks is long ticks && ticks > 0
                    ? TimeSpan.FromSeconds(ticks / TimeSpan.TicksPerSecond)
                    : (TimeSpan?)null;
                var loudness = await _analyzeLoudness(item.FullPath, ffmpegPath, durationForLoudness, token);
                if (loudness != null)
                {
                    if (PersistLoudness(item, loudness))
                    {
                        Interlocked.Increment(ref changed);
                    }

                    if (loudness.IsError)
                    {
                        Interlocked.Increment(ref failed);
                    }
                }
            }

            int currentProcessed;
            lock (processedLock)
            {
                processed++;
                currentProcessed = processed;
            }

            TryUpdateMediaScanProgress(LoudnessScanStage, progressThrottle, currentProcessed, total, Volatile.Read(ref changed), Volatile.Read(ref failed));
        });

        CompleteStage(LoudnessScanStage, status =>
            SetMediaScanCounts(status, LoudnessScanStage, Volatile.Read(ref processed), total, Volatile.Read(ref changed), Volatile.Read(ref failed)));
        return true;
    }

    internal async Task RunThumbnailStageAsync(CancellationToken cancellationToken)
    {
        StartStage(ThumbnailGenerationStage);
        Directory.CreateDirectory(_thumbnailDir);
        var items = _catalog.Session.ReadRefreshItems();
        var catalogIds = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        int failed = 0;
        int total = items.Count;
        var ffmpegPath = MediaTools.ResolveTool("ffmpeg");
        bool ffmpegChecked = false;
        bool ffmpegAvailable = false;
        var progressThrottle = new RefreshProgressThrottle(ScanProgressInterval, _progressClock);

        void SetGenerateCounts(RefreshStatusSnapshot status, int processed)
        {
            SetCount(status.Stages.ThumbnailGeneration, processed, total);
            status.Stages.ThumbnailGeneration.Failed = failed;
            status.FfmpegNotFound |= ffmpegChecked && !ffmpegAvailable;
        }

        for (int i = 0; i < items.Count; i++)
        {
            cancellationToken.ThrowIfCancellationRequested();
            var item = items[i];
            var itemId = item.Id?.Trim();
            if (string.IsNullOrWhiteSpace(itemId))
            {
                continue;
            }

            catalogIds.Add(itemId);
            var fullPath = item.FullPath ?? string.Empty;
            var computedRevision = StoredThumbnailRevision(item);
            var storedRevision = string.IsNullOrEmpty(item.ThumbnailRevision) ? null : item.ThumbnailRevision;
            var hasDimensions = item.ThumbnailWidth is > 0 && item.ThumbnailHeight is > 0;
            var thumbPath = GetThumbnailPath(itemId);
            var hadThumbnailFile = File.Exists(thumbPath);
            var revisionMatches = computedRevision != null &&
                                  string.Equals(storedRevision, computedRevision, StringComparison.Ordinal);
            if (revisionMatches && hadThumbnailFile)
            {
                if (!hasDimensions &&
                    TryReadImageDimensions(thumbPath, out var width, out var height) &&
                    width > 0 &&
                    height > 0)
                {
                    PersistThumbnail(item, storedRevision, width, height);
                }
            }
            else if (!string.IsNullOrWhiteSpace(fullPath) && File.Exists(fullPath))
            {
                ThumbnailGenerationResult? generatedThumb;
                if (item.MediaType == 0)
                {
                    if (!ffmpegChecked)
                    {
                        ffmpegAvailable = await VerifyFfmpegAsync(ffmpegPath, cancellationToken);
                        ffmpegChecked = true;
                    }

                    // Without ffmpeg no video gets a thumbnail, which the status says once in place of a failure for each.
                    generatedThumb = ffmpegAvailable
                        ? await TryGenerateVideoThumbnailAsync(
                            fullPath,
                            await ThumbnailDurationSecondsAsync(item.DurationTicks, fullPath, cancellationToken),
                            thumbPath,
                            ffmpegPath,
                            cancellationToken)
                        : null;
                    if (generatedThumb is null && ffmpegAvailable)
                    {
                        failed++;
                    }
                }
                else
                {
                    generatedThumb = await TryGeneratePhotoThumbnailAsync(fullPath, thumbPath, cancellationToken);
                    if (generatedThumb is null)
                    {
                        failed++;
                    }
                }

                if (generatedThumb is not null)
                {
                    PersistThumbnail(item, computedRevision, generatedThumb.Width, generatedThumb.Height);
                }
            }

            if (progressThrottle.TryEnter(force: i == items.Count - 1))
            {
                var processed = i + 1;
                UpdateStage(ThumbnailGenerationStage, status => SetGenerateCounts(status, processed));
            }
        }

        RemoveThumbnailsOutsideCatalog(catalogIds, cancellationToken);
        CompleteStage(ThumbnailGenerationStage, status =>
        {
            status.Stages.ThumbnailGeneration.Failed = failed;
            status.FfmpegNotFound |= ffmpegChecked && !ffmpegAvailable;
        }, missingTool: ffmpegChecked && !ffmpegAvailable ? "ffmpeg" : null);
    }

    private void PersistThumbnail(CatalogRefreshItem item, string? revision, int width, int height)
    {
        var pending = Interlocked.Exchange(ref _thumbnailWriteHold, null);
        if (pending != null)
        {
            _thumbnailWriteEntered.TrySetResult();
            pending.GetAwaiter().GetResult();
        }

        var storedWidth = width > 0 ? width : (int?)null;
        var storedHeight = height > 0 ? height : (int?)null;
        var storedRevision = string.IsNullOrEmpty(revision) ? null : revision;
        lock (_catalogWriteLock)
        {
            _catalog.Session.SetThumbnail(item.Id, storedRevision, storedWidth, storedHeight);
        }

        item.ThumbnailRevision = storedRevision;
        item.ThumbnailWidth = storedWidth;
        item.ThumbnailHeight = storedHeight;

        var after = Interlocked.Exchange(ref _thumbnailAfterWriteHold, null);
        if (after != null)
        {
            _thumbnailAfterWriteEntered.TrySetResult();
            after.GetAwaiter().GetResult();
        }
    }

    /// <summary>
    /// Deletes each thumbnail whose item isn't in the catalog. Its progress counts only those thumbnails and goes out
    /// at most once per <see cref="ScanProgressInterval"/>, with the last always sent, so a cleanup of thousands
    /// publishes a few status events rather than one for each.
    /// </summary>
    private void RemoveThumbnailsOutsideCatalog(HashSet<string> catalogIds, CancellationToken cancellationToken)
    {
        if (!Directory.Exists(_thumbnailDir))
        {
            return;
        }

        var files = Directory.EnumerateFiles(_thumbnailDir, "*.jpg")
            .Where(file => !catalogIds.Contains(Path.GetFileNameWithoutExtension(file)))
            .ToList();
        var progressThrottle = new RefreshProgressThrottle(ScanProgressInterval, _progressClock);

        void PublishCleanupProgress(int processed)
        {
            UpdateStage(ThumbnailGenerationStage, status =>
            {
                status.Stages.ThumbnailGeneration.Phase = RefreshThumbnailStage.Cleanup;
                SetCount(status.Stages.ThumbnailGeneration, processed, files.Count);
            });
        }

        for (var i = 0; i < files.Count; i++)
        {
            cancellationToken.ThrowIfCancellationRequested();
            var file = files[i];
            if (progressThrottle.TryEnter(force: i == 0))
            {
                PublishCleanupProgress(i);
            }

            var hold = Interlocked.Exchange(ref _thumbnailCleanupHold, null);
            if (hold != null)
            {
                _thumbnailCleanupEntered.TrySetResult();
                hold.GetAwaiter().GetResult();
            }

            cancellationToken.ThrowIfCancellationRequested();
            try
            {
                File.Delete(file);
            }
            catch
            {
                // best effort stale cleanup
            }
        }

        if (files.Count > 0)
        {
            PublishCleanupProgress(files.Count);
        }
    }

    private static bool PositiveThumbnailDimension(JsonNode? node)
    {
        if (node is not JsonValue value)
        {
            return false;
        }

        return value.TryGetValue<int>(out var number) && number > 0;
    }

    private static List<CatalogRefreshItem> DistinctRefreshItemsByPath(IEnumerable<CatalogRefreshItem> items)
    {
        var list = new List<CatalogRefreshItem>();
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var item in items)
        {
            if (!string.IsNullOrWhiteSpace(item.FullPath) && seen.Add(item.FullPath))
            {
                list.Add(item);
            }
        }

        return list;
    }

    private static bool ApplyFingerprintDefaults(CatalogRefreshItem item)
    {
        var changed = false;
        if (string.IsNullOrWhiteSpace(item.FingerprintAlgorithm))
        {
            item.FingerprintAlgorithm = "SHA-256";
            changed = true;
        }

        if (item.FingerprintVersion <= 0)
        {
            item.FingerprintVersion = 1;
            changed = true;
        }

        if (string.IsNullOrWhiteSpace(item.Fingerprint) && item.FingerprintStatus != 0)
        {
            item.FingerprintStatus = 0;
            changed = true;
        }

        return changed;
    }

    /// <summary>
    /// Saves where each item moved to, and returns the ids of those it saved, leaving out any whose new source was
    /// removed since the run started. Each one's size and write time are the ones its fingerprint was read with, so the
    /// fingerprint stays ready.
    /// </summary>
    private IReadOnlySet<string> SaveMoves(IReadOnlyList<CatalogItemMove> moves)
    {
        lock (_catalogWriteLock)
        {
            return _catalog.Session.MoveItems(moves);
        }
    }

    /// <summary>Inserts a file the source stage found, answering false when its source was removed since the run started.</summary>
    private bool InsertDiscoveredItem(FoundFile file, DateTime addedUtc)
    {
        var hold = Interlocked.Exchange(ref _discoveredInsertHold, null);
        if (hold != null)
        {
            _discoveredInsertEntered.TrySetResult();
            hold.GetAwaiter().GetResult();
        }

        // The run read its sources at its start, so a source removed since gets no item: the insert checks it still exists.
        lock (_catalogWriteLock)
        {
            return _catalog.Session.InsertDiscoveredItem(new LibraryCatalogItem
            {
                Id = Guid.NewGuid().ToString(),
                SourceId = file.Source.Id,
                FullPath = file.Path,
                RelativePath = GetRelativePath(file.Source.RootPath, file.Path),
                FileName = file.FileName,
                MediaType = file.MediaType,
                Fingerprint = file.Fingerprint,
                FingerprintAlgorithm = "SHA-256",
                FingerprintVersion = 1,
                FingerprintStatus = file.Fingerprint == null ? 0 : 1,
                FileSizeBytes = file.SizeBytes,
                LastWriteTimeUtc = file.LastWriteTimeUtc,
                FingerprintLastUtc = file.Fingerprint == null ? null : DateTime.UtcNow,
                DateAddedUtc = addedUtc
            });
        }
    }

    /// <summary>Deletes the item from the catalog, and says whether it was there to delete.</summary>
    private bool DeleteRefreshItem(CatalogRefreshItem item)
    {
        lock (_catalogWriteLock)
        {
            return _catalog.Session.DeleteItem(item.Id);
        }
    }

    private void PersistObservedFingerprint(CatalogRefreshItem item, long? size, DateTime? write, bool haveStat, bool defaultsChanged)
    {
        var sizeChanged = haveStat && item.FileSizeBytes != size;
        var writeChanged = haveStat && !FileStamp.SameTime(item.LastWriteTimeUtc, write);
        if (!defaultsChanged && !sizeChanged && !writeChanged)
        {
            return;
        }

        lock (_catalogWriteLock)
        {
            if (defaultsChanged)
            {
                _catalog.Session.SetFingerprint(
                    item.Id,
                    item.Fingerprint,
                    item.FingerprintAlgorithm,
                    item.FingerprintVersion,
                    item.FingerprintStatus,
                    item.FingerprintLastUtc);
            }

            if (sizeChanged)
            {
                _catalog.Session.SetFileSize(item.Id, size);
            }

            if (writeChanged)
            {
                _catalog.Session.SetLastWriteTime(item.Id, write);
            }
        }
    }

    private void PersistHashedFingerprint(
        CatalogRefreshItem item,
        string? fingerprint,
        int status,
        long? size,
        DateTime? write,
        DateTime? fingerprintLast)
    {
        WaitForNextFingerprintWriteHold();
        var algorithm = string.IsNullOrWhiteSpace(item.FingerprintAlgorithm) ? "SHA-256" : item.FingerprintAlgorithm;
        var version = item.FingerprintVersion <= 0 ? 1 : item.FingerprintVersion;
        lock (_catalogWriteLock)
        {
            _catalog.Session.SetFingerprint(item.Id, fingerprint, algorithm, version, status, fingerprintLast);
            _catalog.Session.SetFileSize(item.Id, size);
            _catalog.Session.SetLastWriteTime(item.Id, write);
        }
    }

    private void WaitForNextFingerprintWriteHold()
    {
        var hold = Interlocked.Exchange(ref _fingerprintWriteHold, null);
        if (hold == null)
        {
            return;
        }

        _fingerprintWriteEntered.TrySetResult();
        hold.GetAwaiter().GetResult();
    }

    private static bool NeedsLoudness(CatalogRefreshItem item)
    {
        if (!item.HasAudio.HasValue)
        {
            return true;
        }

        if (item.HasAudio.Value)
        {
            // A failed scan keeps the values it couldn't replace, so its recorded error has the video scanned again.
            return !item.IntegratedLoudness.HasValue ||
                   item.LoudnessAnalysisVersion < LibraryCatalogStore.LoudnessAnalysisVersion ||
                   !string.IsNullOrWhiteSpace(item.LoudnessError);
        }

        return item.IntegratedLoudness.HasValue;
    }

    /// <summary>
    /// Stores a scan result and the loudness analysis version it was scanned under, also when nothing else
    /// changed. A failed scan keeps the stored loudness, peak, and analysis version and records its error.
    /// Returns whether the scan changed a value measured before, so neither a first measurement nor a failed scan
    /// counts as a change.
    /// </summary>
    private bool PersistLoudness(CatalogRefreshItem item, FileLoudnessInfo info)
    {
        var hasAudio = info.HasAudio;
        var error = item.LoudnessError;
        var changed = item.HasAudio != hasAudio;

        // A failed scan measured nothing, so the stored values stay. Otherwise a file without audio keeps no
        // loudness or peak, a measured value within 0.1 of the stored one keeps the stored one, and a value the
        // scan didn't measure is stored as none.
        var integrated = item.IntegratedLoudness;
        var peak = item.PeakDb;
        var analysisVersion = item.LoudnessAnalysisVersion;
        if (!info.IsError)
        {
            integrated = Measured(item.IntegratedLoudness, info.HasAudio ? info.IntegratedLoudness : null);
            peak = Measured(item.PeakDb, info.HasAudio ? info.PeakDb : null);
            analysisVersion = LibraryCatalogStore.LoudnessAnalysisVersion;
        }

        changed |= integrated != item.IntegratedLoudness || peak != item.PeakDb;

        // A video without audio, or with its loudness stored, was measured before. A failed scan keeps a video as
        // having audio without measuring it.
        var measuredBefore = item.HasAudio == false || item.IntegratedLoudness.HasValue;
        var valueChanged = !info.IsError &&
                           measuredBefore &&
                           (item.HasAudio != hasAudio ||
                            integrated != item.IntegratedLoudness ||
                            (item.PeakDb.HasValue && peak != item.PeakDb));

        if (info.IsError)
        {
            var message = string.IsNullOrWhiteSpace(info.ErrorMessage) ? "Loudness analysis failed." : info.ErrorMessage;
            if (!string.Equals(error, message, StringComparison.Ordinal))
            {
                error = message;
                changed = true;
            }
        }
        else if (!string.IsNullOrWhiteSpace(error))
        {
            error = null;
            changed = true;
        }

        if (!changed && analysisVersion == item.LoudnessAnalysisVersion)
        {
            return false;
        }

        lock (_catalogWriteLock)
        {
            _catalog.Session.SetLoudness(item.Id, hasAudio, integrated, peak, error, analysisVersion);
        }

        return valueChanged;
    }

    private static double? Measured(double? stored, double? measured)
    {
        return stored.HasValue && measured.HasValue && Math.Abs(stored.Value - measured.Value) <= 0.1 ? stored : measured;
    }

    private static string? StoredThumbnailRevision(CatalogRefreshItem item)
    {
        if (item.FileSizeBytes is not long size || item.LastWriteTimeUtc is not DateTime write)
        {
            return null;
        }

        var utc = write.Kind == DateTimeKind.Utc ? write : write.ToUniversalTime();
        return $"{item.Fingerprint ?? string.Empty}|{size}|{utc.ToString("O", CultureInfo.InvariantCulture)}";
    }

    // Folders a NAS or a desktop keeps its recycle bin, media index, or snapshots in, whose files are deleted ones or copies.
    private static readonly HashSet<string> SystemFolders = new(
        ["@Recycle", "@Recently-Snapshot", "#recycle", "@eaDir", "$RECYCLE.BIN", "System Volume Information"],
        StringComparer.OrdinalIgnoreCase);

    // Everything is listed, and nothing skipped unseen: the walk itself decides what to leave out.
    private static readonly EnumerationOptions ListEverything = new() { AttributesToSkip = 0, IgnoreInaccessible = false };

    /// <summary>
    /// The media files anywhere in a source's folder, leaving out hidden files and folders and <see cref="SystemFolders"/>,
    /// though never the source's own folder. It goes folder by folder, so a folder the server has no permission to read
    /// is added to <paramref name="unreadable"/> and the rest still listed, while any other error ends the walk. What it
    /// needs comes with each folder's listing, so it asks a network share nothing more for a file.
    /// </summary>
    private static IEnumerable<string> EnumerateMediaFiles(string rootPath, ICollection<string> unreadable)
    {
        var folders = new Queue<string>([rootPath]);
        while (folders.TryDequeue(out var folder))
        {
            var files = new List<string>();
            try
            {
                var entries = new FileSystemEnumerable<(string Path, bool IsFolder)>(
                    folder,
                    (ref FileSystemEntry entry) => (entry.ToSpecifiedFullPath(), entry.IsDirectory),
                    ListEverything)
                {
                    ShouldIncludePredicate = IsListed
                };
                foreach (var (path, isFolder) in entries)
                {
                    if (isFolder)
                    {
                        folders.Enqueue(path);
                    }
                    else
                    {
                        files.Add(path);
                    }
                }
            }
            catch (UnauthorizedAccessException)
            {
                unreadable.Add(folder);
            }
            catch (DirectoryNotFoundException) when (folder != rootPath)
            {
                // It went away after its own folder was listed.
            }

            foreach (var file in files)
            {
                yield return file;
            }
        }
    }

    /// <summary>
    /// Whether the walk takes an entry. A name that starts with a dot is hidden on every system, since an AppleDouble file
    /// written to a Windows share isn't marked hidden.
    /// </summary>
    private static bool IsListed(ref FileSystemEntry entry)
    {
        if (entry.FileName.StartsWith('.') || entry.IsHidden)
        {
            return false;
        }

        return entry.IsDirectory
            ? !SystemFolders.Contains(entry.FileName.ToString())
            : SupportedMediaExtensions.IsSupportedExtension(Path.GetExtension(entry.FileName).ToString());
    }

    private static string GetRelativePath(string rootPath, string fullPath) =>
        ReelRoulette.Core.Storage.LibraryRelativePath.GetRelativePath(rootPath, fullPath);


    private static bool TryReadImageDimensions(string path, out int width, out int height)
    {
        width = 0;
        height = 0;
        try
        {
            using var stream = File.OpenRead(path);
            using var codec = SKCodec.Create(stream);
            if (codec == null)
            {
                return false;
            }

            width = codec.Info.Width;
            height = codec.Info.Height;
            return width > 0 && height > 0;
        }
        catch
        {
            return false;
        }
    }

    /// <summary>
    /// The length a video's thumbnail frames are picked from: the duration the probe stage stored, so the
    /// video isn't probed again, or a fresh probe when none is stored, such as after that stage's probe failed.
    /// </summary>
    private async Task<double> ThumbnailDurationSecondsAsync(
        long? storedDurationTicks,
        string sourcePath,
        CancellationToken cancellationToken)
    {
        if (storedDurationTicks is long ticks && ticks > 0)
        {
            return TimeSpan.FromTicks(ticks).TotalSeconds;
        }

        var probe = await _videoProbes.ProbeForRefreshAsync(sourcePath, cancellationToken);
        return probe?.DurationSeconds ?? 0;
    }

    private static async Task<ThumbnailGenerationResult?> TryGenerateVideoThumbnailAsync(
        string sourcePath,
        double durationSeconds,
        string thumbPath,
        string ffmpegPath,
        CancellationToken cancellationToken)
    {
        var attempts = BuildVideoThumbnailOffsets(durationSeconds);

        foreach (var offset in attempts)
        {
            var generated = await TryExtractVideoFrameAtOffsetAsync(sourcePath, thumbPath, ffmpegPath, offset, cancellationToken);
            if (generated is not null)
            {
                return generated;
            }
        }

        return null;
    }

    private static double[] BuildVideoThumbnailOffsets(double durationSeconds)
    {
        if (durationSeconds <= 0.5)
        {
            return [0];
        }

        var midpoint = durationSeconds * 0.5;
        var adjacent = Math.Max(1, durationSeconds * 0.08);
        var nearStart = Math.Min(durationSeconds * 0.15, 5);
        return
        [
            midpoint,
            Math.Max(0, midpoint - adjacent),
            Math.Min(durationSeconds, midpoint + adjacent),
            durationSeconds * 0.33,
            durationSeconds * 0.66,
            nearStart
        ];
    }

    private static async Task<ThumbnailGenerationResult?> TryExtractVideoFrameAtOffsetAsync(
        string sourcePath,
        string thumbPath,
        string ffmpegPath,
        double offsetSeconds,
        CancellationToken cancellationToken)
    {
        var tempPath = thumbPath + ".tmp.jpg";
        try
        {
            var run = await MediaTools.RunAsync(
                ffmpegPath,
                [
                    "-hide_banner", "-loglevel", "error", "-y",
                    "-ss", offsetSeconds.ToString("0.###", CultureInfo.InvariantCulture),
                    "-i", sourcePath,
                    "-frames:v", "1", "-f", "image2", "-vcodec", "mjpeg",
                    "-vf", $"scale={ThumbnailMaxEdge}:{ThumbnailMaxEdge}:force_original_aspect_ratio=decrease:flags=lanczos",
                    "-q:v", "2",
                    tempPath
                ],
                TimeSpan.FromSeconds(30),
                cancellationToken);
            if (run.TimedOut || run.ExitCode != 0 || !File.Exists(tempPath) || new FileInfo(tempPath).Length <= 0)
            {
                return null;
            }

            Directory.CreateDirectory(Path.GetDirectoryName(thumbPath)!);
            File.Move(tempPath, thumbPath, overwrite: true);
            if (!TryReadImageDimensions(thumbPath, out var width, out var height))
            {
                return null;
            }

            return new ThumbnailGenerationResult
            {
                Width = width,
                Height = height
            };
        }
        catch (OperationCanceledException)
        {
            throw;
        }
        catch
        {
            return null;
        }
        finally
        {
            try
            {
                if (File.Exists(tempPath))
                {
                    File.Delete(tempPath);
                }
            }
            catch
            {
                // best effort temporary cleanup
            }
        }
    }

    private static Task<ThumbnailGenerationResult?> TryGeneratePhotoThumbnailAsync(string sourcePath, string thumbPath, CancellationToken cancellationToken)
    {
        return Task.Run(() =>
        {
            var tempPath = thumbPath + ".tmp.jpg";
            try
            {
                using var data = SKData.Create(sourcePath);
                if (data == null || data.Size <= 0)
                {
                    return null;
                }

                using var image = SKImage.FromEncodedData(data);
                if (image == null || image.Width <= 0 || image.Height <= 0)
                {
                    return null;
                }

                var scale = Math.Min(
                    ThumbnailMaxEdge / (float)image.Width,
                    ThumbnailMaxEdge / (float)image.Height);
                scale = Math.Min(scale, 1f);
                var targetWidth = Math.Max(1, (int)Math.Round(image.Width * scale));
                var targetHeight = Math.Max(1, (int)Math.Round(image.Height * scale));

                var outputInfo = new SKImageInfo(targetWidth, targetHeight, SKColorType.Rgba8888, SKAlphaType.Premul);
                using var surface = SKSurface.Create(outputInfo);
                if (surface == null)
                {
                    return null;
                }

                var canvas = surface.Canvas;
                canvas.Clear(SKColors.Transparent);
                using var paint = new SKPaint { IsAntialias = true };
                canvas.DrawImage(
                    image,
                    new SKRect(0, 0, targetWidth, targetHeight),
                    new SKSamplingOptions(SKFilterMode.Linear, SKMipmapMode.Linear),
                    paint);
                canvas.Flush();

                using var snapshot = surface.Snapshot();
                using var encoded = snapshot.Encode(SKEncodedImageFormat.Jpeg, 85);
                if (encoded == null || encoded.Size <= 0)
                {
                    return null;
                }

                Directory.CreateDirectory(Path.GetDirectoryName(thumbPath)!);
                using (var fs = File.Open(tempPath, FileMode.Create, FileAccess.Write, FileShare.None))
                {
                    encoded.SaveTo(fs);
                }
                File.Move(tempPath, thumbPath, overwrite: true);
                return new ThumbnailGenerationResult
                {
                    Width = targetWidth,
                    Height = targetHeight
                };
            }
            catch
            {
                return null;
            }
            finally
            {
                try
                {
                    if (File.Exists(tempPath))
                    {
                        File.Delete(tempPath);
                    }
                }
                catch
                {
                    // best effort temporary cleanup
                }
            }
        }, cancellationToken);
    }


    /// <summary>
    /// A stage's percent: <paramref name="done"/> of <paramref name="total"/>, rounded, or 0 while it has counted no work.
    /// </summary>
    internal static int StagePercent(int done, int total) =>
        total <= 0 ? 0 : Math.Clamp((int)Math.Round((double)done / total * 100.0), 0, 100);

    /// <summary>Sets a counted stage's <paramref name="processed"/> and <paramref name="total"/>, and its percent from them.</summary>
    private static void SetCount(RefreshCountedStageProgress stage, int processed, int total)
    {
        stage.Processed = processed;
        stage.Total = total;
        stage.Percent = StagePercent(processed, total);
    }

    private static RefreshStageProgress StageOf(RefreshStages stages, string stage) => stage switch
    {
        SourceRefreshStage => stages.SourceRefresh,
        NameSortKeysStage => stages.NameSortKeys,
        TmdbMetadataStage => stages.TmdbMetadata,
        FingerprintScanStage => stages.FingerprintScan,
        VideoProbeStage => stages.VideoProbe,
        LoudnessScanStage => stages.LoudnessScan,
        ThumbnailGenerationStage => stages.ThumbnailGeneration,
        _ => throw new ArgumentOutOfRangeException(nameof(stage), stage, "Not a refresh stage.")
    };

    /// <summary>
    /// Publishes <paramref name="stage"/> as the run's current stage before its first progress, so clients show the
    /// stage the run is in, and a failure on its first file names it.
    /// </summary>
    private void StartStage(string stage, Action<RefreshStatusSnapshot>? update = null) => UpdateStage(stage, update ?? (_ => { }));

    /// <summary>Makes <paramref name="stage"/> the run's current stage, applies <paramref name="update"/> to the status, and publishes it.</summary>
    private void UpdateStage(string stage, Action<RefreshStatusSnapshot> update)
    {
        lock (_runLock)
        {
            _status.CurrentStage = stage;
            if (_timedStage?.Stage != stage)
            {
                _timedStage = (stage, _time.GetTimestamp());
                _logger.LogEntry(LogLevel.Information, Fields("StartStage"), "Refresh stage {Stage} started run={RunId}.", stage, _status.RunId);
            }

            update(_status);
            PublishStatusLocked();
        }
    }

    /// <summary>
    /// Lists a source whose items this run kept because its folder listed no media files, by its id, since the status
    /// goes to every client and clients look up the folder in the source list they may see.
    /// </summary>
    private void RecordKeptSource(string sourceId, int itemCount)
    {
        lock (_runLock)
        {
            _status.KeptSources.Add(new RefreshKeptSource { SourceId = sourceId, ItemCount = itemCount });
            PublishStatusLocked();
        }
    }

    /// <summary>
    /// Applies the stage's last counts in <paramref name="update"/>, marks it complete at 100%, and publishes the status.
    /// <paramref name="missingTool"/> is a tool this stage needed and didn't find.
    /// </summary>
    private void CompleteStage(string stage, Action<RefreshStatusSnapshot>? update = null, string? missingTool = null)
    {
        UpdateStage(stage, status =>
        {
            update?.Invoke(status);
            var progress = StageOf(status.Stages, stage);
            progress.IsComplete = true;
            progress.Percent = 100;
            LogStageEnd(status, stage, progress, missingTool);
        });
    }

    /// <summary>
    /// Logs a completed stage's duration and its counts, as the status gives them, with the tool it needed
    /// and didn't find, if any. Called under <see cref="_runLock"/>.
    /// </summary>
    private void LogStageEnd(RefreshStatusSnapshot status, string stage, RefreshStageProgress progress, string? missingTool)
    {
        var durationMs = ElapsedMs(_timedStage!.Value.Started);
        _timedStage = null;
        var counts = JsonSerializer.SerializeToNode(progress, progress.GetType(), JsonSerializerOptions.Web)!.AsObject();
        counts.Remove("percent");
        counts.Remove("isComplete");
        var data = new JsonObject { ["runId"] = status.RunId, ["stage"] = stage, ["durationMs"] = durationMs, ["counts"] = counts };
        if (missingTool != null)
        {
            data["missingTool"] = missingTool;
        }

        _logger.LogEntry(
            missingTool != null ? LogLevel.Warning : LogLevel.Information,
            Fields("EndStage") with { Data = data },
            "Refresh stage {Stage} finished durationMs={DurationMs}.",
            stage,
            durationMs);
    }

    private void PublishStatusLocked()
    {
        _state.PublishExternal("refreshStatusChanged", new RefreshStatusChangedPayload
        {
            Snapshot = CloneStatus(_status)
        });
    }

    private static RefreshStatusSnapshot CloneStatus(RefreshStatusSnapshot source)
    {
        return new RefreshStatusSnapshot
        {
            IsRunning = source.IsRunning,
            RunId = source.RunId,
            Trigger = source.Trigger,
            StartedUtc = source.StartedUtc,
            CompletedUtc = source.CompletedUtc,
            CurrentStage = source.CurrentStage,
            Failed = source.Failed,
            FfmpegNotFound = source.FfmpegNotFound,
            FfprobeNotFound = source.FfprobeNotFound,
            Stages = new RefreshStages
            {
                SourceRefresh = source.Stages.SourceRefresh with { },
                NameSortKeys = source.Stages.NameSortKeys with { },
                TmdbMetadata = source.Stages.TmdbMetadata with { },
                FingerprintScan = source.Stages.FingerprintScan with { },
                VideoProbe = source.Stages.VideoProbe with { },
                LoudnessScan = source.Stages.LoudnessScan with { },
                ThumbnailGeneration = source.Stages.ThumbnailGeneration with { }
            },
            KeptSources = source.KeptSources.Select(s => new RefreshKeptSource
            {
                SourceId = s.SourceId,
                ItemCount = s.ItemCount
            }).ToList()
        };
    }

    /// <summary>Publishes a probe or loudness scan's progress and counts, at most once per interval.</summary>
    private void TryUpdateMediaScanProgress(
        string stage,
        RefreshProgressThrottle throttle,
        int processed,
        int total,
        int changed,
        int failed)
    {
        if (!throttle.TryEnter())
        {
            return;
        }

        UpdateStage(stage, status => SetMediaScanCounts(status, stage, processed, total, changed, failed));
    }

    /// <summary>
    /// Publishes a probe or loudness scan's start once its tool is found: 0 of the videos it scans, and whether the
    /// rescan is forced, so a slow first video doesn't leave the stage without its count. It starts the throttle's interval.
    /// </summary>
    private void PublishMediaScanStart(string stage, RefreshProgressThrottle throttle, int total, bool forced)
    {
        throttle.TryEnter(force: true);
        UpdateStage(stage, status =>
        {
            SetMediaScanCounts(status, stage, 0, total, 0, 0);
            MediaScanOf(status, stage).Forced = forced;
        });
    }

    private static void SetMediaScanCounts(RefreshStatusSnapshot status, string stage, int processed, int total, int changed, int failed)
    {
        var scan = MediaScanOf(status, stage);
        SetCount(scan, processed, total);
        scan.Changed = changed;
        scan.Failed = failed;
    }

    private static RefreshMediaScanStage MediaScanOf(RefreshStatusSnapshot status, string stage) =>
        stage == VideoProbeStage ? status.Stages.VideoProbe : status.Stages.LoudnessScan;

    private void ConsumeRefreshRescanFlags(bool clearProbe, bool clearLoudness)
    {
        try
        {
            // Only the cleared flags are sent, so every other setting stays as saved, a save made since included.
            _coreSettings.UpdateRefreshSettings(new RefreshSettingsUpdateRequest
            {
                ForceReprobeVideos = clearProbe ? false : null,
                ForceRescanLoudness = clearLoudness ? false : null
            });
        }
        catch (Exception ex)
        {
            _logger.LogEntry(LogLevel.Warning, Fields("ClearRescanFlags"), ex, "Failed to clear one-shot refresh rescan flags.");
        }
    }

    private Task<bool> VerifyFfmpegAsync(string ffmpegPath, CancellationToken cancellationToken) =>
        VerifyToolAsync(ffmpegPath, _toolAvailability?.Ffmpeg, cancellationToken);

    private Task<bool> VerifyFfprobeAsync(string ffprobePath, CancellationToken cancellationToken) =>
        VerifyToolAsync(ffprobePath, _toolAvailability?.Ffprobe, cancellationToken);

    /// <summary>Whether the tool at <paramref name="toolPath"/> runs, by its <c>-version</c>, or the answer tests set.</summary>
    private async Task<bool> VerifyToolAsync(string toolPath, bool? testAnswer, CancellationToken cancellationToken)
    {
        try
        {
            var hold = _toolCheckHold;
            if (hold != null)
            {
                _toolCheckHold = null;
                _toolCheckEntered.TrySetResult();
                await hold.WaitAsync(cancellationToken);
            }

            if (testAnswer is bool answer)
            {
                return answer;
            }

            var run = await MediaTools.RunAsync(toolPath, ["-version"], timeLimit: null, cancellationToken);
            return run.ExitCode == 0;
        }
        catch (OperationCanceledException)
        {
            throw;
        }
        catch
        {
            return false;
        }
    }

    private static async Task<FileLoudnessInfo?> AnalyzeLoudnessAsync(
        string filePath,
        string ffmpegPath,
        TimeSpan? knownDuration,
        CancellationToken cancellationToken)
    {
        var arguments = new List<string> { "-hide_banner", "-nostats", "-vn", "-sn" };
        if (knownDuration.HasValue && knownDuration.Value >= TimeSpan.FromMinutes(60))
        {
            var seekSeconds = knownDuration.Value.TotalSeconds * 0.2;
            arguments.AddRange(["-ss", seekSeconds.ToString("0.###", CultureInfo.InvariantCulture), "-t", "600"]);
        }

        arguments.AddRange(["-i", filePath, "-filter:a", "ebur128=framelog=verbose:peak=true", "-f", "null", "-"]);

        ToolRun run;
        try
        {
            run = await MediaTools.RunAsync(ffmpegPath, arguments, TimeSpan.FromMinutes(5), cancellationToken);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            return new FileLoudnessInfo
            {
                HasAudio = true,
                IsError = true,
                ErrorMessage = "Loudness analysis failed while running ffmpeg."
            };
        }

        if (run.TimedOut)
        {
            return new FileLoudnessInfo
            {
                HasAudio = true,
                IsError = true,
                ErrorMessage = "Loudness analysis timed out while running ffmpeg."
            };
        }

        var parsed = ParseLoudnessFromFfmpegOutput(run.StandardError, run.ExitCode);
        if (parsed != null)
        {
            return parsed;
        }

        return new FileLoudnessInfo
        {
            HasAudio = true,
            IsError = true,
            ErrorMessage = "Loudness analysis failed. Item kept as has-audio for safety."
        };
    }

    /// <summary>
    /// Reads ffmpeg's <c>ebur128</c> summary: the integrated loudness from its <c>I:</c> line and the true
    /// peak from its <c>Peak:</c> line. A silent track's peak reads <c>-inf</c>, which no number matches, so
    /// it has none. A digitally silent track, at the -70 LUFS floor with no peak, counts as no audio, the
    /// same as a file without an audio track; a track at the floor with a real peak, such as faint hiss,
    /// keeps counting as audio. Null when the file has audio but the summary has no loudness.
    /// </summary>
    internal static FileLoudnessInfo? ParseLoudnessFromFfmpegOutput(string output, int exitCode = 0)
    {
        double? integratedLoudness = null;
        double? peakDb = null;
        var lines = output.Split(['\r', '\n'], StringSplitOptions.RemoveEmptyEntries);

        var fileOpenedSuccessfully = output.Contains("Input #0", StringComparison.OrdinalIgnoreCase);
        var hasVideoStream = output.Contains("Stream #0:", StringComparison.Ordinal) && output.Contains("Video:", StringComparison.OrdinalIgnoreCase);
        var hasAudioStream = output.Contains("Stream #0:", StringComparison.Ordinal) && output.Contains("Audio:", StringComparison.OrdinalIgnoreCase);
        var hasExplicitNoAudioMessage =
            output.Contains("does not contain any audio stream", StringComparison.OrdinalIgnoreCase) ||
            output.Contains("matches no streams", StringComparison.OrdinalIgnoreCase) ||
            output.Contains("no audio stream", StringComparison.OrdinalIgnoreCase) ||
            output.Contains("Stream map '0:a' matches no streams", StringComparison.OrdinalIgnoreCase) ||
            output.Contains("no audio streams found", StringComparison.OrdinalIgnoreCase);
        var hasNoStreamOutputError = output.Contains("Output file does not contain any stream", StringComparison.OrdinalIgnoreCase) ||
                                     (output.Contains("Error opening output file", StringComparison.OrdinalIgnoreCase) &&
                                      output.Contains("Invalid argument", StringComparison.OrdinalIgnoreCase));
        var hasFatalError =
            (!fileOpenedSuccessfully && output.Length > 0 && exitCode != 0) ||
            output.Contains("Invalid data found", StringComparison.OrdinalIgnoreCase) ||
            (output.Contains("Error opening", StringComparison.OrdinalIgnoreCase) &&
             !hasNoStreamOutputError &&
             !output.Contains("output file", StringComparison.OrdinalIgnoreCase)) ||
            output.Contains("Permission denied", StringComparison.OrdinalIgnoreCase) ||
            output.Contains("No such file", StringComparison.OrdinalIgnoreCase) ||
            output.Contains("cannot open", StringComparison.OrdinalIgnoreCase) ||
            output.Contains("does not exist", StringComparison.OrdinalIgnoreCase) ||
            output.Contains("No space left", StringComparison.OrdinalIgnoreCase);

        if (hasExplicitNoAudioMessage ||
            (fileOpenedSuccessfully && hasVideoStream && !hasAudioStream) ||
            (fileOpenedSuccessfully && hasNoStreamOutputError && !hasFatalError))
        {
            return new FileLoudnessInfo { HasAudio = false };
        }

        foreach (var line in lines)
        {
            var integratedMatch = IntegratedLufsRegex.Match(line);
            if (integratedMatch.Success &&
                double.TryParse(integratedMatch.Groups["value"].Value, NumberStyles.Float, CultureInfo.InvariantCulture, out var loudness))
            {
                integratedLoudness = loudness;
            }

            var peakMatch = PeakDbfsRegex.Match(line);
            if (peakMatch.Success &&
                double.TryParse(peakMatch.Groups["value"].Value, NumberStyles.Float, CultureInfo.InvariantCulture, out var peak))
            {
                peakDb = peak;
            }
        }

        if (!integratedLoudness.HasValue)
        {
            return null;
        }

        if (integratedLoudness.Value <= DigitalSilenceLufs && !peakDb.HasValue)
        {
            return new FileLoudnessInfo { HasAudio = false };
        }

        return new FileLoudnessInfo
        {
            HasAudio = true,
            IntegratedLoudness = integratedLoudness,
            PeakDb = peakDb
        };
    }

    /// <summary>What one loudness scan found.</summary>
    internal sealed class FileLoudnessInfo
    {
        public bool HasAudio { get; init; }

        /// <summary>Integrated loudness in LUFS, or null when the scan measured none.</summary>
        public double? IntegratedLoudness { get; init; }

        /// <summary>True peak in dBTP, or null when the scan measured none, as for a file without audio.</summary>
        public double? PeakDb { get; init; }

        public bool IsError { get; init; }
        public string? ErrorMessage { get; init; }
    }

    private sealed class ThumbnailGenerationResult
    {
        public int Width { get; init; }
        public int Height { get; init; }
    }
}
