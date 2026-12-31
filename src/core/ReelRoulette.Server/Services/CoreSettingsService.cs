using System.Linq;
using System.Text.Json;
using System.Text.Json.Nodes;
using ReelRoulette.Core.Storage;
using ReelRoulette.Server.Contracts;
using ReelRoulette.Server.Hosting;

namespace ReelRoulette.Server.Services;

public sealed class CoreSettingsService
{
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web)
    {
        WriteIndented = true,
        PropertyNameCaseInsensitive = true
    };

    /// <summary>The only control auth mode: non-localhost control requests always need the control token.</summary>
    public const string ControlAuthMode = "TokenRequired";

    private const string SettingsFileName = "core-settings.json";

    /// <summary>The name a settings file the server couldn't read is kept under, with <c>.1</c>, <c>.2</c>… once taken.</summary>
    public const string UnreadableFileName = SettingsFileName + ".unreadable";

    private readonly object _lock = new();
    private readonly ILogger<CoreSettingsService> _logger;
    private readonly string _dataDirectory;
    private readonly string _settingsPath;
    private readonly string _backupDirectory;
    private readonly Func<string, Stream> _openForWrite;
    private readonly RefreshSettingsSnapshot _refreshSettings;
    private readonly BackupSettingsSnapshot _backupSettings;
    private readonly WebRuntimeSettingsSnapshot _webRuntimeSettings;
    private readonly ControlRuntimeSettingsSnapshot _controlRuntimeSettings;
    private readonly ResumeSettingsSnapshot _resumeSettings;
    private readonly PlaybackSettingsSnapshot _playbackSettings;
    private readonly TmdbSettings _tmdbSettings;
    public event Action<WebRuntimeSettingsSnapshot>? WebRuntimeSettingsChanged;

    /// <summary>Raised outside the lock when a save changes the playback settings.</summary>
    public event Action<PlaybackSettingsSnapshot>? PlaybackSettingsChanged;

    /// <summary>
    /// What the user is told while the server runs with default settings because it couldn't read its settings file as it
    /// started, or null when it read the file or there was none. It lasts for this server run: the next start reads the
    /// defaults saved in its place.
    /// </summary>
    public string? UnreadableMessage { get; private set; }

    /// <summary>The level below which <c>last.log</c> leaves entries out, as the settings file had it at startup.</summary>
    public ServerLogLevel MinimumLogLevel { get; private set; } = ServerLogLevel.Info;

    public CoreSettingsService(
        ServerRuntimeOptions options,
        ILogger<CoreSettingsService> logger,
        string? appDataPathOverride = null)
        : this(options, logger, appDataPathOverride ?? ServerDataPaths.DataDirectory(), OpenForWrite)
    {
    }

    /// <summary>Takes how a file is opened for writing, so a test can interrupt a settings write part way.</summary>
    internal CoreSettingsService(ServerRuntimeOptions options, ILogger<CoreSettingsService> logger, string dataDirectory, Func<string, Stream> openForWrite)
    {
        Directory.CreateDirectory(dataDirectory);
        _logger = logger;
        _dataDirectory = dataDirectory;
        _settingsPath = Path.Combine(dataDirectory, SettingsFileName);
        _backupDirectory = Path.Combine(dataDirectory, "backups");
        _openForWrite = openForWrite;
        var loaded = LoadSettings(options);
        (_refreshSettings, _backupSettings, _webRuntimeSettings, _controlRuntimeSettings, _resumeSettings, _playbackSettings, _tmdbSettings) = loaded.Settings;
        var needsPersist = loaded.NeedsStartupBackfillPersist;
        if (!string.Equals(_controlRuntimeSettings.AdminAuthMode, ControlAuthMode, StringComparison.Ordinal))
        {
            // A saved "Off" from an older version is rewritten so a downgrade stays closed to the LAN too.
            _controlRuntimeSettings.AdminAuthMode = ControlAuthMode;
            needsPersist = true;
        }

        if (string.IsNullOrWhiteSpace(_controlRuntimeSettings.AdminSharedToken))
        {
            _controlRuntimeSettings.AdminSharedToken = Guid.NewGuid().ToString("N");
            needsPersist = true;
        }

        if (needsPersist)
        {
            PersistSettings(createBackup: false);
        }
        CreateBackupIfNeeded();
    }

    public RefreshSettingsSnapshot GetRefreshSettings()
    {
        lock (_lock)
        {
            return new RefreshSettingsSnapshot
            {
                AutoRefreshEnabled = _refreshSettings.AutoRefreshEnabled,
                AutoRefreshIntervalMinutes = _refreshSettings.AutoRefreshIntervalMinutes,
                ForceRescanLoudness = _refreshSettings.ForceRescanLoudness,
                ForceReprobeVideos = _refreshSettings.ForceReprobeVideos,
                FingerprintScanMaxDegreeOfParallelism = _refreshSettings.FingerprintScanMaxDegreeOfParallelism
            };
        }
    }

    /// <summary>Saves the fields the request sends, each one left out or null keeping its stored value.</summary>
    public RefreshSettingsSnapshot UpdateRefreshSettings(RefreshSettingsUpdateRequest request)
    {
        lock (_lock)
        {
            var before = GetRefreshSettings();
            _refreshSettings.AutoRefreshEnabled = request.AutoRefreshEnabled ?? _refreshSettings.AutoRefreshEnabled;
            if (request.AutoRefreshIntervalMinutes is { } interval)
            {
                _refreshSettings.AutoRefreshIntervalMinutes = Math.Clamp(interval, 5, 1440);
            }

            _refreshSettings.ForceRescanLoudness = request.ForceRescanLoudness ?? _refreshSettings.ForceRescanLoudness;
            _refreshSettings.ForceReprobeVideos = request.ForceReprobeVideos ?? _refreshSettings.ForceReprobeVideos;
            if (request.FingerprintScanMaxDegreeOfParallelism is { } parallelism)
            {
                _refreshSettings.FingerprintScanMaxDegreeOfParallelism = Math.Clamp(parallelism, 1, 16);
            }

            PersistChange("refresh", before, GetRefreshSettings());
            return GetRefreshSettings();
        }
    }

    public BackupSettingsSnapshot GetBackupSettings()
    {
        lock (_lock)
        {
            return new BackupSettingsSnapshot
            {
                Enabled = _backupSettings.Enabled,
                MinimumBackupGapMinutes = _backupSettings.MinimumBackupGapMinutes,
                NumberOfBackups = _backupSettings.NumberOfBackups,
                DailyBackupDays = _backupSettings.DailyBackupDays
            };
        }
    }

    /// <summary>Saves the fields the request sends, each one left out or null keeping its stored value.</summary>
    public BackupSettingsSnapshot UpdateBackupSettings(BackupSettingsUpdateRequest request)
    {
        lock (_lock)
        {
            var before = GetBackupSettings();
            _backupSettings.Enabled = request.Enabled ?? _backupSettings.Enabled;
            if (request.MinimumBackupGapMinutes is { } gap)
            {
                _backupSettings.MinimumBackupGapMinutes = Math.Clamp(gap, 1, 10080);
            }

            if (request.NumberOfBackups is { } count)
            {
                _backupSettings.NumberOfBackups = Math.Clamp(count, 1, 100);
            }

            if (request.DailyBackupDays is { } days)
            {
                _backupSettings.DailyBackupDays = Math.Clamp(days, 0, 365);
            }

            PersistChange("backup", before, GetBackupSettings());
            return GetBackupSettings();
        }
    }

    public ResumeSettingsSnapshot GetResumeSettings()
    {
        lock (_lock)
        {
            return new ResumeSettingsSnapshot
            {
                Enabled = _resumeSettings.Enabled,
                StartWindowPercent = _resumeSettings.StartWindowPercent,
                EndWindowPercent = _resumeSettings.EndWindowPercent,
                MinimumLengthMinutes = _resumeSettings.MinimumLengthMinutes,
                RetentionDays = _resumeSettings.RetentionDays
            };
        }
    }

    /// <summary>Saves the fields the request sends, each one left out or null keeping its stored value.</summary>
    public ResumeSettingsSnapshot UpdateResumeSettings(ResumeSettingsUpdateRequest request)
    {
        lock (_lock)
        {
            var before = GetResumeSettings();
            _resumeSettings.Enabled = request.Enabled ?? _resumeSettings.Enabled;
            SetResumeValues(_resumeSettings, request.StartWindowPercent, request.EndWindowPercent, request.MinimumLengthMinutes, request.RetentionDays);
            PersistChange("resume", before, GetResumeSettings());
            return GetResumeSettings();
        }
    }

    /// <summary>
    /// Sets each resume value given, kept within its limits: each window at most half a video, so the start window never
    /// reaches past where the end window starts, a minimum length up to 10 hours, and a retention from a day to 10 years.
    /// </summary>
    private static void SetResumeValues(ResumeSettingsSnapshot settings, int? startWindowPercent, int? endWindowPercent, int? minimumLengthMinutes, int? retentionDays)
    {
        if (startWindowPercent is { } start)
        {
            settings.StartWindowPercent = Math.Clamp(start, 0, 50);
        }

        if (endWindowPercent is { } end)
        {
            settings.EndWindowPercent = Math.Clamp(end, 0, 50);
        }

        if (minimumLengthMinutes is { } length)
        {
            settings.MinimumLengthMinutes = Math.Clamp(length, 0, 600);
        }

        if (retentionDays is { } days)
        {
            settings.RetentionDays = Math.Clamp(days, 1, 3650);
        }
    }

    public PlaybackSettingsSnapshot GetPlaybackSettings()
    {
        lock (_lock)
        {
            return new PlaybackSettingsSnapshot
            {
                MaxConcurrentVideoEncodes = _playbackSettings.MaxConcurrentVideoEncodes,
                MaxQueueSize = _playbackSettings.MaxQueueSize
            };
        }
    }

    /// <summary>
    /// Saves the fields the request sends, each one left out or null keeping its stored value, and gives the settings as
    /// stored and whether the save changed them.
    /// </summary>
    public (PlaybackSettingsSnapshot Settings, bool Changed) UpdatePlaybackSettings(PlaybackSettingsUpdateRequest request)
    {
        PlaybackSettingsSnapshot updated;
        bool changed;
        lock (_lock)
        {
            var before = GetPlaybackSettings();
            SetPlaybackValues(_playbackSettings, request.MaxConcurrentVideoEncodes, request.MaxQueueSize);
            changed = _playbackSettings.MaxConcurrentVideoEncodes != before.MaxConcurrentVideoEncodes
                || _playbackSettings.MaxQueueSize != before.MaxQueueSize;
            PersistChange("playback", before, GetPlaybackSettings());
            updated = GetPlaybackSettings();
        }

        if (changed)
        {
            PlaybackSettingsChanged?.Invoke(updated);
        }

        return (updated, changed);
    }

    /// <summary>
    /// Sets each playback value given, kept within its limits: from 1 to 16 video encodes at once, and a queue of 100 to
    /// 9,999 files.
    /// </summary>
    private static void SetPlaybackValues(PlaybackSettingsSnapshot settings, int? maxConcurrentVideoEncodes, int? maxQueueSize)
    {
        if (maxConcurrentVideoEncodes is { } encodes)
        {
            settings.MaxConcurrentVideoEncodes = Math.Clamp(encodes, 1, 16);
        }

        if (maxQueueSize is { } size)
        {
            settings.MaxQueueSize = Math.Clamp(size, 100, 9999);
        }
    }

    public WebRuntimeSettingsSnapshot GetWebRuntimeSettings()
    {
        lock (_lock)
        {
            return new WebRuntimeSettingsSnapshot
            {
                Port = _webRuntimeSettings.Port,
                BindOnLan = _webRuntimeSettings.BindOnLan,
                MdnsEnabled = _webRuntimeSettings.MdnsEnabled,
                LanHostname = _webRuntimeSettings.LanHostname,
                AuthMode = _webRuntimeSettings.AuthMode,
                SharedToken = _webRuntimeSettings.SharedToken
            };
        }
    }

    /// <summary>
    /// Saves the fields the request sends, each one left out or null keeping its stored value. A port of 0 or less, or a
    /// blank hostname or auth mode, saves the default, and a blank shared token clears it.
    /// </summary>
    public WebRuntimeSettingsSnapshot UpdateWebRuntimeSettings(WebRuntimeSettingsUpdateRequest request)
    {
        WebRuntimeSettingsSnapshot updated;
        var changed = false;
        lock (_lock)
        {
            var before = GetWebRuntimeSettings();
            var current = _webRuntimeSettings;
            var port = request.Port is { } requestedPort ? (requestedPort > 0 ? requestedPort : 45123) : current.Port;
            var bindOnLan = request.BindOnLan ?? current.BindOnLan;
            var mdnsEnabled = request.MdnsEnabled ?? current.MdnsEnabled;
            var lanHostname = request.LanHostname is null
                ? current.LanHostname
                : string.IsNullOrWhiteSpace(request.LanHostname) ? "reel" : request.LanHostname.Trim();
            var authMode = request.AuthMode is null
                ? current.AuthMode
                : string.IsNullOrWhiteSpace(request.AuthMode) ? "TokenRequired" : request.AuthMode.Trim();
            var sharedToken = request.SharedToken is null
                ? current.SharedToken
                : string.IsNullOrWhiteSpace(request.SharedToken) ? null : request.SharedToken.Trim();

            changed = current.Port != port ||
                      current.BindOnLan != bindOnLan ||
                      current.MdnsEnabled != mdnsEnabled ||
                      !string.Equals(current.LanHostname, lanHostname, StringComparison.Ordinal) ||
                      !string.Equals(current.AuthMode, authMode, StringComparison.Ordinal) ||
                      !string.Equals(current.SharedToken, sharedToken, StringComparison.Ordinal);

            current.Port = port;
            current.BindOnLan = bindOnLan;
            current.MdnsEnabled = mdnsEnabled;
            current.LanHostname = lanHostname;
            current.AuthMode = authMode;
            current.SharedToken = sharedToken;
            if (changed)
            {
                PersistChange("webRuntime", before, GetWebRuntimeSettings());
            }

            updated = GetWebRuntimeSettings();
        }

        if (changed)
        {
            WebRuntimeSettingsChanged?.Invoke(updated);
        }

        return updated;
    }

    public ControlRuntimeSettingsSnapshot GetControlRuntimeSettings()
    {
        lock (_lock)
        {
            return new ControlRuntimeSettingsSnapshot
            {
                AdminAuthMode = _controlRuntimeSettings.AdminAuthMode,
                AdminSharedToken = _controlRuntimeSettings.AdminSharedToken,
                DevChannelEnabled = _controlRuntimeSettings.DevChannelEnabled ?? false
            };
        }
    }

    public (ControlRuntimeSettingsSnapshot Settings, ControlApplyResult Result) UpdateControlRuntimeSettings(ControlRuntimeSettingsSnapshot snapshot)
    {
        lock (_lock)
        {
            // adminAuthMode is read-only: the posted value is ignored.
            var normalizedSharedToken = string.IsNullOrWhiteSpace(snapshot.AdminSharedToken) ? null : snapshot.AdminSharedToken.Trim();
            var errors = new List<string>();

            if (string.IsNullOrWhiteSpace(normalizedSharedToken))
            {
                errors.Add("adminSharedToken is required.");
                _logger.LogEntry(
                    LogLevel.Warning,
                    Fields("SaveSettings"),
                    "The {Section} settings were refused reason={Reason}.",
                    "controlRuntime",
                    "missingToken");
            }

            if (errors.Count == 0)
            {
                var before = GetControlRuntimeSettings();
                _controlRuntimeSettings.AdminSharedToken = normalizedSharedToken;
                if (snapshot.DevChannelEnabled.HasValue)
                {
                    _controlRuntimeSettings.DevChannelEnabled = snapshot.DevChannelEnabled.Value;
                }

                PersistChange("controlRuntime", before, GetControlRuntimeSettings());
            }

            return (
                GetControlRuntimeSettings(),
                new ControlApplyResult
                {
                    Accepted = errors.Count == 0,
                    RestartRequired = false,
                    Message = errors.Count == 0 ? "Applied. No restart required." : "Validation failed.",
                    Errors = errors
                });
        }
    }

    /// <summary>Whether the server owner has set a TMDB token.</summary>
    public bool HasTmdbToken
    {
        get
        {
            lock (_lock)
            {
                return _tmdbSettings.ApiReadAccessToken != null;
            }
        }
    }

    /// <summary>
    /// The TMDB token, for TMDB's requests alone: it is never returned by a route or written to a log, so only TMDB's
    /// fetch and its check read it.
    /// </summary>
    internal string? GetTmdbToken()
    {
        lock (_lock)
        {
            return _tmdbSettings.ApiReadAccessToken;
        }
    }

    /// <summary>Saves the TMDB token, trimmed, or clears it for null or blank.</summary>
    public void SetTmdbToken(string? token)
    {
        lock (_lock)
        {
            _tmdbSettings.ApiReadAccessToken = StoredToken(token);
            // The TMDB service logs the change itself, with what TMDB said of the token, so only a failure is logged here.
            PersistChange("tmdb", before: new { }, after: new { });
        }
    }

    private static string? StoredToken(string? token) => string.IsNullOrWhiteSpace(token) ? null : token.Trim();

    private ((RefreshSettingsSnapshot Refresh, BackupSettingsSnapshot Backup, WebRuntimeSettingsSnapshot WebRuntime, ControlRuntimeSettingsSnapshot ControlRuntime, ResumeSettingsSnapshot Resume, PlaybackSettingsSnapshot Playback, TmdbSettings Tmdb) Settings, bool NeedsStartupBackfillPersist) LoadSettings(ServerRuntimeOptions options)
    {
        var refresh = new RefreshSettingsSnapshot
        {
            AutoRefreshEnabled = options.AutoRefreshEnabled,
            AutoRefreshIntervalMinutes = options.AutoRefreshIntervalMinutes,
            ForceRescanLoudness = options.ForceRescanLoudness,
            ForceReprobeVideos = options.ForceReprobeVideos,
            FingerprintScanMaxDegreeOfParallelism = Math.Clamp(options.FingerprintScanMaxDegreeOfParallelism, 1, 16)
        };
        var backup = new BackupSettingsSnapshot
        {
            Enabled = options.BackupEnabled,
            MinimumBackupGapMinutes = Math.Clamp(options.MinimumBackupGapMinutes, 1, 10080),
            NumberOfBackups = Math.Clamp(options.NumberOfBackups, 1, 100),
            DailyBackupDays = Math.Clamp(options.DailyBackupDays, 0, 365)
        };
        var webRuntime = new WebRuntimeSettingsSnapshot();
        var controlRuntime = new ControlRuntimeSettingsSnapshot
        {
            AdminAuthMode = ControlAuthMode,
            AdminSharedToken = string.IsNullOrWhiteSpace(options.ControlAdminSharedToken) ? null : options.ControlAdminSharedToken.Trim()
        };
        var resume = new ResumeSettingsSnapshot();
        var playback = new PlaybackSettingsSnapshot();
        var tmdb = new TmdbSettings();
        var needsStartupBackfillPersist = !File.Exists(_settingsPath);
        if (File.Exists(_settingsPath))
        {
            try
            {
                var text = File.ReadAllText(_settingsPath);
                var parsed = JsonSerializer.Deserialize<CoreSettingsDocument>(text, JsonOptions)
                    ?? throw new JsonException("The file holds no settings.");
                needsStartupBackfillPersist |= HasMissingTopLevelSettingsSectionsOrFields(text);

                if (parsed.Refresh != null)
                {
                    refresh.AutoRefreshEnabled = parsed.Refresh.AutoRefreshEnabled;
                    refresh.AutoRefreshIntervalMinutes = Math.Clamp(parsed.Refresh.AutoRefreshIntervalMinutes, 5, 1440);
                    refresh.ForceRescanLoudness = parsed.Refresh.ForceRescanLoudness;
                    refresh.ForceReprobeVideos = parsed.Refresh.ForceReprobeVideos;
                    refresh.FingerprintScanMaxDegreeOfParallelism = Math.Clamp(
                        parsed.Refresh.FingerprintScanMaxDegreeOfParallelism > 0
                            ? parsed.Refresh.FingerprintScanMaxDegreeOfParallelism
                            : 4,
                        1,
                        16);
                }

                if (parsed.Backup != null)
                {
                    backup.Enabled = parsed.Backup.Enabled;
                    backup.MinimumBackupGapMinutes = Math.Clamp(parsed.Backup.MinimumBackupGapMinutes, 1, 10080);
                    backup.NumberOfBackups = Math.Clamp(parsed.Backup.NumberOfBackups, 1, 100);
                    backup.DailyBackupDays = Math.Clamp(parsed.Backup.DailyBackupDays, 0, 365);
                }

                if (parsed.WebRuntime != null)
                {
                    webRuntime.Port = parsed.WebRuntime.Port > 0 ? parsed.WebRuntime.Port : 45123;
                    webRuntime.BindOnLan = parsed.WebRuntime.BindOnLan;
                    webRuntime.MdnsEnabled = WebRuntimeJsonHasMdnsEnabled(text)
                        ? parsed.WebRuntime.MdnsEnabled
                        : true;
                    webRuntime.LanHostname = string.IsNullOrWhiteSpace(parsed.WebRuntime.LanHostname) ? "reel" : parsed.WebRuntime.LanHostname.Trim();
                    webRuntime.AuthMode = string.IsNullOrWhiteSpace(parsed.WebRuntime.AuthMode) ? "TokenRequired" : parsed.WebRuntime.AuthMode.Trim();
                    webRuntime.SharedToken = string.IsNullOrWhiteSpace(parsed.WebRuntime.SharedToken) ? null : parsed.WebRuntime.SharedToken.Trim();
                }

                if (parsed.ControlRuntime != null)
                {
                    controlRuntime.AdminAuthMode = parsed.ControlRuntime.AdminAuthMode ?? string.Empty;
                    controlRuntime.AdminSharedToken = string.IsNullOrWhiteSpace(parsed.ControlRuntime.AdminSharedToken)
                        ? null
                        : parsed.ControlRuntime.AdminSharedToken.Trim();
                    controlRuntime.DevChannelEnabled = parsed.ControlRuntime.DevChannelEnabled ?? false;
                }

                if (parsed.Resume != null)
                {
                    resume.Enabled = parsed.Resume.Enabled;
                    SetResumeValues(
                        resume,
                        parsed.Resume.StartWindowPercent,
                        parsed.Resume.EndWindowPercent,
                        parsed.Resume.MinimumLengthMinutes,
                        parsed.Resume.RetentionDays);
                }

                if (parsed.Playback != null)
                {
                    SetPlaybackValues(playback, parsed.Playback.MaxConcurrentVideoEncodes, parsed.Playback.MaxQueueSize);
                }

                tmdb.ApiReadAccessToken = StoredToken(parsed.Tmdb?.ApiReadAccessToken);
                MinimumLogLevel = ReadMinimumLogLevel(parsed.Logging?.MinimumLevel);
                return ((refresh, backup, webRuntime, controlRuntime, resume, playback, tmdb), needsStartupBackfillPersist);
            }
            catch (Exception ex) when (ex is JsonException or IOException or UnauthorizedAccessException)
            {
                // Kept aside before anything is written, so the defaults saved next don't replace it.
                KeepUnreadableFileAside(ex);
                needsStartupBackfillPersist = true;
            }
        }

        return ((refresh, backup, webRuntime, controlRuntime, resume, playback, tmdb), needsStartupBackfillPersist);
    }

    /// <summary>The level a setting names, ignoring case, or <c>info</c> without one or, with a warning, for an unknown name.</summary>
    private ServerLogLevel ReadMinimumLogLevel(string? name)
    {
        if (string.IsNullOrWhiteSpace(name))
        {
            return ServerLogLevel.Info;
        }

        var names = ServerLogEntry.ValuesOf<ServerLogLevel>();
        var index = Array.IndexOf(names, name.Trim().ToLowerInvariant());
        if (index >= 0)
        {
            return (ServerLogLevel)index;
        }

        _logger.LogEntry(LogLevel.Warning, LoadFields, "The minimum log level in the settings file isn't one of the known levels, so last.log uses info.");
        return ServerLogLevel.Info;
    }

    private void KeepUnreadableFileAside(Exception error)
    {
        var target = Path.Combine(_dataDirectory, UnreadableFileName);
        for (var suffix = 1; File.Exists(target); suffix++)
        {
            target = Path.Combine(_dataDirectory, $"{UnreadableFileName}.{suffix}");
        }

        File.Move(_settingsPath, target);
        var keptAs = Path.GetFileName(target);
        UnreadableMessage =
            $"The server couldn't read {SettingsFileName}, so it started with default settings and kept the file as {keptAs}. To get your settings back, stop the server, copy the newest {SettingsFileName}.backup file from the backups folder, which also holds the library's backups, over {SettingsFileName}, and start it again.";
        _logger.LogEntry(
            LogLevel.Warning,
            LoadFields,
            error,
            "Couldn't read the settings file, so the server started with default settings and kept the file as {KeptAs}.",
            keptAs);
    }

    private static readonly ServerLogFields LoadFields = new(ServerLogCategory.Lifecycle, "settings", "LoadSettings");

    private static ServerLogFields Fields(string operation, JsonObject? data = null) => new(ServerLogCategory.Action, "settings", operation, data);

    /// <summary>
    /// Saves the settings after a change to one section, and logs the names of the fields that changed, never their
    /// values, which can be a token or a host name. A save that fails is logged and throws.
    /// </summary>
    private void PersistChange(string section, object before, object after)
    {
        var old = JsonSerializer.SerializeToNode(before, before.GetType(), JsonOptions)!.AsObject();
        var changed = JsonSerializer.SerializeToNode(after, after.GetType(), JsonOptions)!.AsObject()
            .Where(field => !JsonNode.DeepEquals(field.Value, old[field.Key]))
            .Select(field => field.Key)
            .ToList();
        var data = new JsonObject { ["section"] = section, ["fields"] = new JsonArray([.. changed.Select(name => (JsonNode)name)]) };
        try
        {
            PersistSettings();
        }
        catch (Exception ex)
        {
            _logger.LogEntry(LogLevel.Error, Fields("SaveSettings", data), ex, "The {Section} settings were not saved.", section);
            throw;
        }

        if (changed.Count > 0)
        {
            _logger.LogEntry(LogLevel.Information, Fields("SaveSettings", data), "The {Section} settings changed.", section);
        }
    }

    /// <summary>
    /// Writes the settings to a temporary file in the same folder and renames it over the settings file, so a crash
    /// part way through a write leaves the previous file or the new one, never a truncated one.
    /// </summary>
    private void PersistSettings(bool createBackup = true)
    {
        Directory.CreateDirectory(_dataDirectory);
        if (createBackup)
        {
            CreateBackupIfNeeded();
        }

        var content = JsonSerializer.SerializeToUtf8Bytes(new CoreSettingsDocument
        {
            Refresh = _refreshSettings,
            Backup = _backupSettings,
            WebRuntime = _webRuntimeSettings,
            ControlRuntime = _controlRuntimeSettings,
            Resume = _resumeSettings,
            Playback = _playbackSettings,
            Tmdb = _tmdbSettings,
            Logging = new LoggingSettings { MinimumLevel = MinimumLogLevel.ToString().ToLowerInvariant() }
        }, JsonOptions);
        var temporaryPath = _settingsPath + ".tmp";
        using (var stream = _openForWrite(temporaryPath))
        {
            stream.Write(content);
            stream.Flush();
        }

        File.Move(temporaryPath, _settingsPath, overwrite: true);
    }

    // Write-through, so the new file is on disk before the rename puts it in place.
    private static Stream OpenForWrite(string path) =>
        new FileStream(path, FileMode.Create, FileAccess.Write, FileShare.None, bufferSize: 4096, FileOptions.WriteThrough);

    private static bool HasMissingTopLevelSettingsSectionsOrFields(string json)
    {
        try
        {
            using var document = JsonDocument.Parse(json);
            if (document.RootElement.ValueKind != JsonValueKind.Object)
            {
                return true;
            }

            var root = document.RootElement;

            if (!root.TryGetProperty("refresh", out var refresh) ||
                refresh.ValueKind != JsonValueKind.Object ||
                !HasObjectProperty(refresh, "autoRefreshEnabled") ||
                !HasObjectProperty(refresh, "autoRefreshIntervalMinutes") ||
                !HasObjectProperty(refresh, "forceRescanLoudness") ||
                !HasObjectProperty(refresh, "forceReprobeVideos") ||
                !HasObjectProperty(refresh, "fingerprintScanMaxDegreeOfParallelism"))
            {
                return true;
            }

            if (!root.TryGetProperty("backup", out var backup) ||
                backup.ValueKind != JsonValueKind.Object ||
                !HasObjectProperty(backup, "enabled") ||
                !HasObjectProperty(backup, "minimumBackupGapMinutes") ||
                !HasObjectProperty(backup, "numberOfBackups") ||
                !HasObjectProperty(backup, "dailyBackupDays"))
            {
                return true;
            }

            if (!root.TryGetProperty("webRuntime", out var webRuntime) ||
                webRuntime.ValueKind != JsonValueKind.Object ||
                !HasObjectProperty(webRuntime, "port") ||
                !HasObjectProperty(webRuntime, "bindOnLan") ||
                !HasObjectProperty(webRuntime, "mdnsEnabled") ||
                !HasObjectProperty(webRuntime, "lanHostname") ||
                !HasObjectProperty(webRuntime, "authMode") ||
                !HasObjectProperty(webRuntime, "sharedToken"))
            {
                return true;
            }

            if (!root.TryGetProperty("controlRuntime", out var controlRuntime) ||
                controlRuntime.ValueKind != JsonValueKind.Object ||
                !HasObjectProperty(controlRuntime, "adminAuthMode") ||
                !HasObjectProperty(controlRuntime, "adminSharedToken"))
            {
                return true;
            }

            if (!root.TryGetProperty("resume", out var resume) ||
                !HasObjectProperty(resume, "enabled") ||
                !HasObjectProperty(resume, "startWindowPercent") ||
                !HasObjectProperty(resume, "endWindowPercent") ||
                !HasObjectProperty(resume, "minimumLengthMinutes") ||
                !HasObjectProperty(resume, "retentionDays"))
            {
                return true;
            }

            if (!root.TryGetProperty("playback", out var playback) ||
                !HasObjectProperty(playback, "maxConcurrentVideoEncodes") ||
                !HasObjectProperty(playback, "maxQueueSize"))
            {
                return true;
            }

            if (!root.TryGetProperty("tmdb", out var tmdb) || !HasObjectProperty(tmdb, "apiReadAccessToken"))
            {
                return true;
            }

            return !root.TryGetProperty("logging", out var logging) || !HasObjectProperty(logging, "minimumLevel");
        }
        catch
        {
            return true;
        }
    }

    private static bool WebRuntimeJsonHasMdnsEnabled(string json)
    {
        try
        {
            using var document = JsonDocument.Parse(json);
            return document.RootElement.TryGetProperty("webRuntime", out var webRuntime) &&
                   HasObjectProperty(webRuntime, "mdnsEnabled");
        }
        catch
        {
            return false;
        }
    }

    private static bool HasObjectProperty(JsonElement element, string propertyName)
    {
        return element.ValueKind == JsonValueKind.Object && element.TryGetProperty(propertyName, out _);
    }

    private void CreateBackupIfNeeded()
    {
        // Not for the rest of a run that started with default settings after an unreadable file: a backup then would copy
        // the defaults in as the newest one and could prune the saved settings' backups, which are how they come back.
        if (UnreadableMessage != null || !_backupSettings.Enabled || !File.Exists(_settingsPath))
        {
            return;
        }

        Directory.CreateDirectory(_backupDirectory);
        var backupFiles = Directory.GetFiles(_backupDirectory, "core-settings.json.backup.*")
            .Select(path => new FileInfo(path))
            .OrderBy(BackupFileNaming.GetFileOrderingUtcTimestamp)
            .ToList();

        var maxBackups = Math.Max(1, _backupSettings.NumberOfBackups);
        var minGapMinutes = Math.Max(1, _backupSettings.MinimumBackupGapMinutes);
        var nowUtc = DateTime.UtcNow;
        var lastBackupTime = backupFiles.Count > 0 ? BackupFileNaming.GetFileOrderingUtcTimestamp(backupFiles[^1]) : DateTime.MinValue;
        var hasLastBackup = backupFiles.Count > 0;
        var timeSinceLastBackup = hasLastBackup ? nowUtc - lastBackupTime : TimeSpan.MaxValue;

        if (hasLastBackup && timeSinceLastBackup.TotalMinutes < minGapMinutes)
        {
            return;
        }

        var timestamp = BackupFileNaming.FormatNowForBackupSuffix();
        var backupPath = Path.Combine(_backupDirectory, $"core-settings.json.backup.{timestamp}");
        File.Copy(_settingsPath, backupPath, true);

        var filesAfterCreate = Directory.GetFiles(_backupDirectory, "core-settings.json.backup.*")
            .Select(path => new FileInfo(path))
            .OrderBy(BackupFileNaming.GetFileOrderingUtcTimestamp)
            .ToList();

        while (filesAfterCreate.Count > maxBackups)
        {
            filesAfterCreate[0].Delete();
            filesAfterCreate.RemoveAt(0);
        }
    }

    private sealed class CoreSettingsDocument
    {
        public RefreshSettingsSnapshot? Refresh { get; set; }
        public BackupSettingsSnapshot? Backup { get; set; }
        public WebRuntimeSettingsSnapshot? WebRuntime { get; set; }
        public ControlRuntimeSettingsSnapshot? ControlRuntime { get; set; }
        public ResumeSettingsSnapshot? Resume { get; set; }
        public PlaybackSettingsSnapshot? Playback { get; set; }
        public TmdbSettings? Tmdb { get; set; }
        public LoggingSettings? Logging { get; set; }
    }

    /// <summary>The server owner's TMDB API Read Access Token, which no settings read returns.</summary>
    private sealed class TmdbSettings
    {
        public string? ApiReadAccessToken { get; set; }
    }

    private sealed class LoggingSettings
    {
        public string? MinimumLevel { get; set; }
    }
}
