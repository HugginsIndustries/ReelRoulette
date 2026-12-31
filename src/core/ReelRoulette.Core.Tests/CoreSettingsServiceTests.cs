using Microsoft.Extensions.DependencyInjection;
using ReelRoulette.Server.Contracts;
using ReelRoulette.Server.Hosting;
using ReelRoulette.Server.Services;
using System.Text.Json;
using System.Text.Json.Nodes;
using Xunit;

namespace ReelRoulette.Core.Tests;

public sealed class CoreSettingsServiceTests : IDisposable
{
    private readonly string _tempDir = Path.Combine(Path.GetTempPath(), "reelroulette-core-settings-tests", Guid.NewGuid().ToString("N"));

    [Fact]
    public void Constructor_WithoutPersistedFile_ShouldUseRuntimeDefaults()
    {
        Directory.CreateDirectory(_tempDir);

        var service = CreateService();
        var refresh = service.GetRefreshSettings();
        var backup = service.GetBackupSettings();
        var web = service.GetWebRuntimeSettings();
        var control = service.GetControlRuntimeSettings();
        var resume = service.GetResumeSettings();
        var playback = service.GetPlaybackSettings();

        Assert.True(refresh.AutoRefreshEnabled);
        Assert.Equal(15, refresh.AutoRefreshIntervalMinutes);
        Assert.False(refresh.ForceRescanLoudness);
        Assert.False(refresh.ForceReprobeVideos);
        Assert.Equal(4, refresh.FingerprintScanMaxDegreeOfParallelism);
        Assert.True(backup.Enabled);
        Assert.Equal(360, backup.MinimumBackupGapMinutes);
        Assert.Equal(8, backup.NumberOfBackups);
        Assert.Equal(0, backup.DailyBackupDays);
        Assert.Equal(45123, web.Port);
        Assert.False(web.BindOnLan);
        Assert.True(web.MdnsEnabled);
        Assert.Equal("reel", web.LanHostname);
        Assert.Equal("TokenRequired", web.AuthMode);
        Assert.Null(web.SharedToken);
        Assert.Equal("TokenRequired", control.AdminAuthMode);
        Assert.False(string.IsNullOrWhiteSpace(control.AdminSharedToken));
        Assert.False(control.DevChannelEnabled.GetValueOrDefault());
        Assert.True(resume.Enabled);
        Assert.Equal(5, resume.StartWindowPercent);
        Assert.Equal(10, resume.EndWindowPercent);
        Assert.Equal(5, resume.MinimumLengthMinutes);
        Assert.Equal(365, resume.RetentionDays);
        Assert.Equal(2, playback.MaxConcurrentVideoEncodes);
        Assert.Equal(999, playback.MaxQueueSize);
    }

    // A post with every field saves each one as it always has: clamped, with blanks saved as their defaults.
    [Fact]
    public void FullPosts_SaveEveryField_ClampedAndNormalized()
    {
        Directory.CreateDirectory(_tempDir);
        var service = CreateService();

        Post(service, "refresh", """
            {"autoRefreshEnabled":false,"autoRefreshIntervalMinutes":2,"forceRescanLoudness":true,"forceReprobeVideos":true,"fingerprintScanMaxDegreeOfParallelism":40}
            """);
        Post(service, "backup", """{"enabled":false,"minimumBackupGapMinutes":0,"numberOfBackups":500,"dailyBackupDays":400}""");
        Post(service, "webRuntime", """
            {"port":0,"bindOnLan":true,"mdnsEnabled":false,"lanHostname":"  ","authMode":"","sharedToken":"  web-token  "}
            """);
        var controlApply = service.UpdateControlRuntimeSettings(new ReelRoulette.Server.Contracts.ControlRuntimeSettingsSnapshot
        {
            AdminAuthMode = "TokenRequired",
            AdminSharedToken = "admin-token",
            DevChannelEnabled = true
        });
        Assert.True(controlApply.Result.Accepted);
        Post(service, "resume", """{"enabled":false,"startWindowPercent":80,"endWindowPercent":-5,"minimumLengthMinutes":1000,"retentionDays":0}""");
        Post(service, "playback", """{"maxConcurrentVideoEncodes":40,"maxQueueSize":20000}""");

        var reload = CreateService();
        var refresh = reload.GetRefreshSettings();
        var backup = reload.GetBackupSettings();
        var web = reload.GetWebRuntimeSettings();
        var control = reload.GetControlRuntimeSettings();
        var resume = reload.GetResumeSettings();
        var playback = reload.GetPlaybackSettings();

        Assert.False(refresh.AutoRefreshEnabled);
        Assert.Equal(5, refresh.AutoRefreshIntervalMinutes);
        Assert.True(refresh.ForceRescanLoudness);
        Assert.True(refresh.ForceReprobeVideos);
        Assert.Equal(16, refresh.FingerprintScanMaxDegreeOfParallelism);
        Assert.False(backup.Enabled);
        Assert.Equal(1, backup.MinimumBackupGapMinutes);
        Assert.Equal(100, backup.NumberOfBackups);
        Assert.Equal(365, backup.DailyBackupDays);
        Assert.Equal(45123, web.Port);
        Assert.True(web.BindOnLan);
        Assert.False(web.MdnsEnabled);
        Assert.Equal("reel", web.LanHostname);
        Assert.Equal("TokenRequired", web.AuthMode);
        Assert.Equal("web-token", web.SharedToken);
        Assert.Equal("TokenRequired", control.AdminAuthMode);
        Assert.Equal("admin-token", control.AdminSharedToken);
        Assert.True(control.DevChannelEnabled.GetValueOrDefault());
        Assert.False(resume.Enabled);
        Assert.Equal(50, resume.StartWindowPercent);
        Assert.Equal(0, resume.EndWindowPercent);
        Assert.Equal(600, resume.MinimumLengthMinutes);
        Assert.Equal(1, resume.RetentionDays);
        Assert.Equal(16, playback.MaxConcurrentVideoEncodes);
        Assert.Equal(9999, playback.MaxQueueSize);
    }

    [Theory]
    [InlineData(0, 1)]
    [InlineData(-3, 1)]
    [InlineData(5, 5)]
    [InlineData(17, 16)]
    public void PlaybackPost_KeepsTheVideoEncodeLimitFromOneTo16(int posted, int saved)
    {
        Directory.CreateDirectory(_tempDir);
        var service = CreateService();

        Post(service, "playback", $$"""{"maxConcurrentVideoEncodes":{{posted}}}""");

        Assert.Equal(saved, CreateService().GetPlaybackSettings().MaxConcurrentVideoEncodes);
    }

    [Theory]
    [InlineData(99, 100)]
    [InlineData(-3, 100)]
    [InlineData(100, 100)]
    [InlineData(2500, 2500)]
    [InlineData(9999, 9999)]
    [InlineData(10000, 9999)]
    public void PlaybackPost_KeepsTheQueueSizeFrom100To9999(int posted, int saved)
    {
        Directory.CreateDirectory(_tempDir);
        var service = CreateService();

        Post(service, "playback", $$"""{"maxQueueSize":{{posted}}}""");

        Assert.Equal(saved, CreateService().GetPlaybackSettings().MaxQueueSize);
    }

    // A file saved before the queue size existed reads its default, and the server writes it in once as it starts.
    [Fact]
    public void Constructor_WithoutTheQueueSize_ReadsItsDefault_AndAddsItOnce()
    {
        Directory.CreateDirectory(_tempDir);
        Post(CreateService(), "playback", """{"maxConcurrentVideoEncodes":4}""");
        var saved = ReadSettingsFile().AsObject();
        saved["playback"]!.AsObject().Remove("maxQueueSize");
        File.WriteAllText(SettingsPath, saved.ToJsonString());

        var started = CreateService();

        Assert.Equal((4, 999), (started.GetPlaybackSettings().MaxConcurrentVideoEncodes, started.GetPlaybackSettings().MaxQueueSize));
        Assert.Equal(999, ReadSettingsFile()["playback"]!["maxQueueSize"]!.GetValue<int>());
    }

    [Fact]
    public void PlaybackPost_TellsWhatChanged_OnlyWhenASettingChanges()
    {
        Directory.CreateDirectory(_tempDir);
        var service = CreateService();
        var told = new List<(int, int)>();
        service.PlaybackSettingsChanged += settings => told.Add((settings.MaxConcurrentVideoEncodes, settings.MaxQueueSize));

        Post(service, "playback", """{"maxConcurrentVideoEncodes":4}""");
        Post(service, "playback", """{"maxConcurrentVideoEncodes":4}""");
        Post(service, "playback", "{}");
        Post(service, "playback", """{"maxConcurrentVideoEncodes":1}""");
        Post(service, "playback", """{"maxQueueSize":500}""");
        Post(service, "playback", """{"maxQueueSize":500}""");

        Assert.Equal([(4, 999), (1, 999), (1, 500)], told);
    }

    // A partial post changes the field it names and nothing else on disk: not the section's other fields, and not the
    // other sections. Every setting starts away from its default, so a field written back at its default shows.
    [Theory]
    [InlineData("refresh", """{"autoRefreshIntervalMinutes":90}""", "autoRefreshIntervalMinutes", "90")]
    [InlineData("refresh", """{"forceRescanLoudness":false}""", "forceRescanLoudness", "false")]
    [InlineData("backup", """{"numberOfBackups":20}""", "numberOfBackups", "20")]
    [InlineData("backup", """{"dailyBackupDays":30}""", "dailyBackupDays", "30")]
    [InlineData("backup", """{"dailyBackupDays":-1}""", "dailyBackupDays", "0")]
    [InlineData("webRuntime", """{"mdnsEnabled":true}""", "mdnsEnabled", "true")]
    [InlineData("webRuntime", """{"port":50000}""", "port", "50000")]
    [InlineData("resume", """{"retentionDays":30}""", "retentionDays", "30")]
    [InlineData("resume", """{"startWindowPercent":5}""", "startWindowPercent", "5")]
    [InlineData("playback", """{"maxConcurrentVideoEncodes":2}""", "maxConcurrentVideoEncodes", "2")]
    [InlineData("playback", """{"maxQueueSize":999}""", "maxQueueSize", "999")]
    public void PartialPost_ChangesOnlyTheFieldItNames_OnDisk(string section, string body, string field, string savedJson)
    {
        var service = CreateServiceWithEverySettingChanged();
        var before = ReadSettingsFile();

        Post(service, section, body);

        var expected = before.DeepClone();
        expected[section]![field] = JsonNode.Parse(savedJson);
        var after = ReadSettingsFile();
        Assert.True(JsonNode.DeepEquals(expected, after), $"Expected {expected.ToJsonString()} but core-settings.json holds {after.ToJsonString()}.");
    }

    [Theory]
    [InlineData("refresh")]
    [InlineData("backup")]
    [InlineData("webRuntime")]
    [InlineData("resume")]
    [InlineData("playback")]
    public void EmptyPost_LeavesEverySettingUnchanged_OnDisk(string section)
    {
        var service = CreateServiceWithEverySettingChanged();
        var before = ReadSettingsFile();

        Post(service, section, "{}");

        var after = ReadSettingsFile();
        Assert.True(JsonNode.DeepEquals(before, after), $"Expected {before.ToJsonString()} but core-settings.json holds {after.ToJsonString()}.");
    }

    // The shared token follows the rule every field does, left out or null keeping it, and a blank value clears it.
    [Theory]
    [InlineData("""{"port":50000}""", "kept-token")]
    [InlineData("""{"sharedToken":null}""", "kept-token")]
    [InlineData("""{"sharedToken":"   "}""", null)]
    [InlineData("""{"sharedToken":" new-token "}""", "new-token")]
    public void WebRuntimePost_ClearsTheSharedTokenOnlyWithABlankValue(string body, string? savedToken)
    {
        Directory.CreateDirectory(_tempDir);
        var service = CreateService();
        Post(service, "webRuntime", """{"sharedToken":"kept-token"}""");

        Post(service, "webRuntime", body);

        Assert.Equal(savedToken, CreateService().GetWebRuntimeSettings().SharedToken);
    }

    // A crash part way through a write leaves the previous file whole: the write goes to a temporary file that only a
    // finished write renames over it.
    [Fact]
    public void InterruptedWrite_LeavesThePreviousFile()
    {
        Directory.CreateDirectory(_tempDir);
        Post(CreateService(), "refresh", """{"autoRefreshIntervalMinutes":45}""");
        var before = File.ReadAllText(SettingsPath);
        var interrupted = new CoreSettingsService(new ServerRuntimeOptions(), TestLog.Logger<CoreSettingsService>(_tempDir), _tempDir, path => new CrashingStream(path, crashAfterBytes: 40));

        Assert.Throws<IOException>(() => Post(interrupted, "refresh", """{"autoRefreshIntervalMinutes":90}"""));

        Assert.Equal(before, File.ReadAllText(SettingsPath));
        Assert.Equal(45, CreateService().GetRefreshSettings().AutoRefreshIntervalMinutes);
    }

    [Fact]
    public void Write_ReplacesTheFileWhole_AndLeavesNoTemporaryFile()
    {
        Directory.CreateDirectory(_tempDir);
        var service = CreateService();

        Post(service, "backup", """{"numberOfBackups":12}""");

        Assert.Equal(12, ReadSettingsFile()["backup"]!["numberOfBackups"]!.GetValue<int>());
        Assert.Equal([SettingsPath], Directory.GetFiles(_tempDir, "core-settings.json*"));
    }

    // The level is only in the file, so the section the service saves has to hold it whatever else is saved. A missing
    // one is added, so the file shows where to set it.
    [Theory]
    [InlineData(null, "info")]
    [InlineData("{}", "info")]
    [InlineData("""{"minimumLevel":"debug"}""", "debug")]
    [InlineData("""{"minimumLevel":" Fatal "}""", "fatal")]
    public void MinimumLogLevel_IsReadIgnoringCase_InfoWithoutOne_AndKeptBySavingOtherSettings(string? logging, string expected)
    {
        WriteLoggingSettings(logging);

        var service = CreateService();
        var afterStart = ReadSettingsFile()["logging"]!["minimumLevel"]!.GetValue<string>();
        Post(service, "refresh", """{"autoRefreshIntervalMinutes":45}""");

        Assert.Equal(expected, service.MinimumLogLevel.ToString().ToLowerInvariant());
        Assert.Equal(expected, afterStart.Trim().ToLowerInvariant());
        Assert.Equal(expected, ReadSettingsFile()["logging"]!["minimumLevel"]!.GetValue<string>());
        Assert.Equal(service.MinimumLogLevel, CreateService().MinimumLogLevel);
        Assert.DoesNotContain(TestLog.Entries(_tempDir), entry => entry.Lvl >= ServerLogLevel.Warn);
    }

    // Numbers would name a level by its place in the list, so they aren't names either.
    [Theory]
    [InlineData("verbose")]
    [InlineData("1")]
    public void AnUnknownMinimumLogLevel_IsInfo_WithAWarning(string level)
    {
        WriteLoggingSettings($$"""{"minimumLevel":"{{level}}"}""");

        Assert.Equal(ServerLogLevel.Info, CreateService().MinimumLogLevel);

        var entry = Assert.Single(TestLog.Entries(_tempDir));
        Assert.Equal((ServerLogLevel.Warn, "settings", "LoadSettings"), (entry.Lvl, entry.Comp, entry.Op));
    }

    private void WriteLoggingSettings(string? logging)
    {
        CreateService();
        var saved = ReadSettingsFile().AsObject();
        saved.Remove("logging");
        if (logging != null)
        {
            saved["logging"] = JsonNode.Parse(logging);
        }

        File.WriteAllText(SettingsPath, saved.ToJsonString());
    }

    [Fact]
    public void ASaveThatFails_IsOneError_NamingTheFieldsAndNotTheirValues()
    {
        var service = CreateService();
        // A folder in the file's place, which a file can't replace.
        File.Delete(SettingsPath);
        Directory.CreateDirectory(SettingsPath);

        Assert.ThrowsAny<Exception>(() => service.UpdateWebRuntimeSettings(new WebRuntimeSettingsUpdateRequest { LanHostname = "private-host" }));

        var entry = Assert.Single(TestLog.Entries(_tempDir), entry => entry.Op == "SaveSettings");
        Assert.Equal((ServerLogLevel.Error, ServerLogCategory.Action, "settings"), (entry.Lvl, entry.Cat, entry.Comp));
        Assert.Equal("""["lanHostname"]""", entry.Data!["fields"]!.ToJsonString());
        Assert.NotNull(entry.Data["error"]!["type"]);
        Assert.DoesNotContain("private-host", File.ReadAllText(Path.Combine(_tempDir, "last.log")), StringComparison.Ordinal);
    }

    // A settings file the server can't read is moved aside before anything is written, so the defaults saved in its
    // place don't replace it, and last.log says so.
    [Theory]
    [InlineData("{ \"refresh\": { \"autoRefreshEnabled\": fal", "JsonReaderException")]
    [InlineData("", "JsonReaderException")]
    [InlineData("null", "JsonException")]
    [InlineData("""{"webRuntime":{"port":"high"}}""", "FormatException")]
    public void UnreadableFile_IsKeptAside_Logged_AndReplacedWithDefaults(string content, string error)
    {
        Directory.CreateDirectory(_tempDir);
        File.WriteAllText(SettingsPath, content);

        var service = CreateService();

        Assert.Equal(content, File.ReadAllText(Path.Combine(_tempDir, CoreSettingsService.UnreadableFileName)));
        Assert.Equal(45123, service.GetWebRuntimeSettings().Port);
        Assert.Equal(45123, ReadSettingsFile()["webRuntime"]!["port"]!.GetValue<int>());
        var warning = Assert.Single(TestLog.Entries(_tempDir), entry => entry.Lvl == ServerLogLevel.Warn);
        Assert.Equal(
            (ServerLogCategory.Lifecycle, "settings", "LoadSettings", error, CoreSettingsService.UnreadableFileName),
            (warning.Cat, warning.Comp, warning.Op, (string?)warning.Data?["error"]?["type"], (string?)warning.Data?["keptAs"]));
        Assert.Equal(
            "The server couldn't read core-settings.json, so it started with default settings and kept the file as core-settings.json.unreadable. To get your settings back, stop the server, copy the newest core-settings.json.backup file from the backups folder, which also holds the library's backups, over core-settings.json, and start it again.",
            service.UnreadableMessage);
    }

    // The backups of the settings that were saved are how they come back, so a run that started with default settings
    // after an unreadable file neither adds a copy of the defaults as the newest backup nor prunes those, as it starts
    // or as it saves, though the gap since the last backup has passed and the defaults keep only three.
    [Fact]
    public void UnreadableFile_LeavesTheSettingsBackupsAsTheyWere_ForTheWholeRun()
    {
        Directory.CreateDirectory(_tempDir);
        var backupDir = Path.Combine(_tempDir, "backups");
        Directory.CreateDirectory(backupDir);
        string[] saved = ["a", "b", "c"];
        for (var i = 0; i < saved.Length; i++)
        {
            var backup = Path.Combine(backupDir, $"core-settings.json.backup.{saved[i]}");
            File.WriteAllText(backup, $"saved {saved[i]}");
            SetBackupTimestampUtc(backup, DateTime.UtcNow.AddHours(-12 + i));
        }

        File.WriteAllText(SettingsPath, "{ \"refresh\": ");

        var service = CreateService(minimumBackupGapMinutes: 60, numberOfBackups: 3);
        Post(service, "refresh", """{"autoRefreshIntervalMinutes":45}""");

        var after = Directory.GetFiles(backupDir).Select(Path.GetFileName).Order(StringComparer.Ordinal).ToArray();
        Assert.Equal(saved.Select(name => $"core-settings.json.backup.{name}").ToArray(), after);
        Assert.All(saved, name => Assert.Equal($"saved {name}", File.ReadAllText(Path.Combine(backupDir, $"core-settings.json.backup.{name}"))));
    }

    [Fact]
    public void ReadableOrMissingFile_LeavesNoUnreadableMessage()
    {
        Directory.CreateDirectory(_tempDir);
        Assert.Null(CreateService().UnreadableMessage);

        // The next start reads the file the first one saved.
        Assert.Null(CreateService().UnreadableMessage);
    }

    [Fact]
    public void UnreadableFile_KeepsOneKeptAsideBefore()
    {
        Directory.CreateDirectory(_tempDir);
        File.WriteAllText(Path.Combine(_tempDir, CoreSettingsService.UnreadableFileName), "first");
        File.WriteAllText(SettingsPath, "second");

        var service = CreateService();

        Assert.Equal("first", File.ReadAllText(Path.Combine(_tempDir, CoreSettingsService.UnreadableFileName)));
        Assert.Equal("second", File.ReadAllText(Path.Combine(_tempDir, CoreSettingsService.UnreadableFileName + ".1")));
        Assert.Contains("kept the file as core-settings.json.unreadable.1.", service.UnreadableMessage, StringComparison.Ordinal);
    }

    // The server app loads the settings before its host to choose its listen URL, and the host serves that instance, so
    // the file is read once and what that read found stays known.
    [Fact]
    public void AddReelRouletteServer_KeepsTheSettingsTheHostLoaded()
    {
        Directory.CreateDirectory(_tempDir);
        var loaded = CreateService();
        var services = new ServiceCollection();
        services.AddSingleton(loaded);

        services.AddReelRouletteServer();

        using var provider = services.BuildServiceProvider();
        Assert.Same(loaded, provider.GetRequiredService<CoreSettingsService>());
    }

    [Fact]
    public void Constructor_WithLegacyControlRuntimeWithoutDevChannel_ShouldDefaultDevChannelToFalse()
    {
        Directory.CreateDirectory(_tempDir);
        var settingsPath = Path.Combine(_tempDir, "core-settings.json");
        File.WriteAllText(settingsPath, """
{
  "refresh": {
    "autoRefreshEnabled": true,
    "autoRefreshIntervalMinutes": 15,
    "forceRescanLoudness": false,
    "forceReprobeVideos": false,
    "fingerprintScanMaxDegreeOfParallelism": 4
  },
  "backup": {
    "enabled": true,
    "minimumBackupGapMinutes": 360,
    "numberOfBackups": 8
  },
  "webRuntime": {
    "port": 45123,
    "bindOnLan": false,
    "lanHostname": "reel",
    "authMode": "TokenRequired",
    "sharedToken": null
  },
  "controlRuntime": {
    "adminAuthMode": "Off",
    "adminSharedToken": null
  }
}
""");

        var service = CreateService();
        Assert.False(service.GetControlRuntimeSettings().DevChannelEnabled.GetValueOrDefault());
    }

    [Fact]
    public void Constructor_WithLegacyWebRuntimeWithoutMdnsEnabled_ShouldDefaultMdnsEnabledToTrue()
    {
        Directory.CreateDirectory(_tempDir);
        var settingsPath = Path.Combine(_tempDir, "core-settings.json");
        File.WriteAllText(settingsPath, """
{
  "refresh": {
    "autoRefreshEnabled": true,
    "autoRefreshIntervalMinutes": 15,
    "forceRescanLoudness": false,
    "forceReprobeVideos": false,
    "fingerprintScanMaxDegreeOfParallelism": 4
  },
  "backup": {
    "enabled": true,
    "minimumBackupGapMinutes": 360,
    "numberOfBackups": 8
  },
  "webRuntime": {
    "port": 45123,
    "bindOnLan": false,
    "lanHostname": "reel",
    "authMode": "TokenRequired",
    "sharedToken": null
  },
  "controlRuntime": {
    "adminAuthMode": "Off",
    "adminSharedToken": null
  }
}
""");

        var service = CreateService();
        Assert.True(service.GetWebRuntimeSettings().MdnsEnabled);
    }

    [Fact]
    public void UpdateControlRuntimeSettings_DevChannelToggleAlone_ShouldNotRequireRestart()
    {
        Directory.CreateDirectory(_tempDir);
        var service = CreateService();

        var result = service.UpdateControlRuntimeSettings(new ReelRoulette.Server.Contracts.ControlRuntimeSettingsSnapshot
        {
            AdminAuthMode = "TokenRequired",
            AdminSharedToken = service.GetControlRuntimeSettings().AdminSharedToken,
            DevChannelEnabled = true
        });

        Assert.True(result.Result.Accepted);
        Assert.False(result.Result.RestartRequired);
    }

    [Fact]
    public void UpdateControlRuntimeSettings_WhenDevChannelOmitted_ShouldLeavePersistedValueUnchanged()
    {
        Directory.CreateDirectory(_tempDir);
        var service = CreateService();

        service.UpdateControlRuntimeSettings(new ReelRoulette.Server.Contracts.ControlRuntimeSettingsSnapshot
        {
            AdminAuthMode = "TokenRequired",
            AdminSharedToken = service.GetControlRuntimeSettings().AdminSharedToken,
            DevChannelEnabled = true
        });

        var result = service.UpdateControlRuntimeSettings(new ReelRoulette.Server.Contracts.ControlRuntimeSettingsSnapshot
        {
            AdminAuthMode = "TokenRequired",
            AdminSharedToken = service.GetControlRuntimeSettings().AdminSharedToken,
            DevChannelEnabled = null
        });

        Assert.True(result.Result.Accepted);
        Assert.True(service.GetControlRuntimeSettings().DevChannelEnabled.GetValueOrDefault());

        var reload = CreateService();
        Assert.True(reload.GetControlRuntimeSettings().DevChannelEnabled.GetValueOrDefault());
    }

    [Fact]
    public void UpdateRefreshSettings_AfterDevChannelEnabled_ShouldPreserveDevChannelOnDisk()
    {
        Directory.CreateDirectory(_tempDir);
        var service = CreateService();

        service.UpdateControlRuntimeSettings(new ReelRoulette.Server.Contracts.ControlRuntimeSettingsSnapshot
        {
            AdminAuthMode = "TokenRequired",
            AdminSharedToken = service.GetControlRuntimeSettings().AdminSharedToken,
            DevChannelEnabled = true
        });

        service.UpdateRefreshSettings(new ReelRoulette.Server.Contracts.RefreshSettingsUpdateRequest
        {
            AutoRefreshEnabled = true,
            AutoRefreshIntervalMinutes = 22,
            ForceRescanLoudness = false,
            ForceReprobeVideos = false,
            FingerprintScanMaxDegreeOfParallelism = 4
        });

        Assert.True(service.GetControlRuntimeSettings().DevChannelEnabled.GetValueOrDefault());

        var reload = CreateService();
        Assert.True(reload.GetControlRuntimeSettings().DevChannelEnabled.GetValueOrDefault());
    }

    [Fact]
    public void Constructor_WithMissingSections_ShouldBackfillCoreSettingsOnStartup_AndCreateBackupWhenNoRecentBackupExists()
    {
        Directory.CreateDirectory(_tempDir);
        var settingsPath = Path.Combine(_tempDir, "core-settings.json");
        File.WriteAllText(settingsPath, """
{
  "refresh": {
    "autoRefreshEnabled": true,
    "autoRefreshIntervalMinutes": 15
  }
}
""");

        _ = CreateService();

        Assert.True(File.Exists(settingsPath));
        var saved = JsonDocument.Parse(File.ReadAllText(settingsPath)).RootElement;
        Assert.True(saved.TryGetProperty("refresh", out _));
        Assert.True(saved.TryGetProperty("backup", out _));
        Assert.True(saved.TryGetProperty("webRuntime", out _));
        Assert.True(saved.TryGetProperty("controlRuntime", out _));

        var backupDir = Path.Combine(_tempDir, "backups");
        var backupFiles = Directory.Exists(backupDir)
            ? Directory.GetFiles(backupDir, "core-settings.json.backup.*")
            : [];
        Assert.Single(backupFiles);
    }

    // A file an older version saved has no days of daily backups, so the server adds the field, at 0, when it starts.
    [Fact]
    public void Constructor_WithoutDailyBackupDays_AddsItAtZeroOnStartup()
    {
        Directory.CreateDirectory(_tempDir);
        var service = CreateServiceWithEverySettingChanged();
        Post(service, "backup", """{"dailyBackupDays":0}""");
        var saved = ReadSettingsFile();
        saved["backup"]!.AsObject().Remove("dailyBackupDays");
        File.WriteAllText(SettingsPath, saved.ToJsonString());

        var reload = CreateService();

        Assert.Equal(0, reload.GetBackupSettings().DailyBackupDays);
        Assert.Equal(3, reload.GetBackupSettings().NumberOfBackups);
        Assert.Equal(0, ReadSettingsFile()["backup"]!["dailyBackupDays"]!.GetValue<int>());
    }

    [Fact]
    public void TmdbToken_IsSavedTrimmedInItsOwnSection_KeptAcrossARestart_AndClearedByABlankOne()
    {
        Directory.CreateDirectory(_tempDir);
        var service = CreateService();
        Assert.False(service.HasTmdbToken);

        service.SetTmdbToken("  read-token  ");

        Assert.Equal("read-token", ReadSettingsFile()["tmdb"]!["apiReadAccessToken"]!.GetValue<string>());
        var reload = CreateService();
        Assert.True(reload.HasTmdbToken);
        Assert.Equal("read-token", reload.GetTmdbToken());

        reload.SetTmdbToken("  ");

        Assert.False(reload.HasTmdbToken);
        Assert.True(ReadSettingsFile()["tmdb"]!.AsObject().ContainsKey("apiReadAccessToken"));
        Assert.Null(ReadSettingsFile()["tmdb"]!["apiReadAccessToken"]);
        Assert.False(CreateService().HasTmdbToken);
    }

    // A file an older version saved has no tmdb section, so the server adds it, without a token, once, when it starts.
    [Fact]
    public void Constructor_WithoutTheTmdbSection_AddsItOnceOnStartup()
    {
        Directory.CreateDirectory(_tempDir);
        _ = CreateService();
        var saved = ReadSettingsFile().AsObject();
        saved.Remove("tmdb");
        File.WriteAllText(SettingsPath, saved.ToJsonString());
        var writes = 0;
        CoreSettingsService Start() => new(new ServerRuntimeOptions(), TestLog.Logger<CoreSettingsService>(_tempDir), _tempDir, path =>
        {
            writes++;
            return new FileStream(path, FileMode.Create, FileAccess.Write);
        });

        Assert.False(Start().HasTmdbToken);
        Assert.Equal(1, writes);
        Assert.Null(ReadSettingsFile()["tmdb"]!["apiReadAccessToken"]);

        _ = Start();
        Assert.Equal(1, writes);
    }

    // A file an older version saved has no resume or playback section, so the server adds it, at its defaults, once, when
    // it starts.
    [Theory]
    [InlineData("resume", "retentionDays", 365)]
    [InlineData("playback", "maxConcurrentVideoEncodes", 2)]
    public void Constructor_WithoutASection_AddsItOnceOnStartup(string section, string field, int defaultValue)
    {
        Directory.CreateDirectory(_tempDir);
        _ = CreateService();
        var saved = ReadSettingsFile().AsObject();
        saved.Remove(section);
        File.WriteAllText(SettingsPath, saved.ToJsonString());
        var writes = 0;
        CoreSettingsService Start() => new(new ServerRuntimeOptions(), TestLog.Logger<CoreSettingsService>(_tempDir), _tempDir, path =>
        {
            writes++;
            return new FileStream(path, FileMode.Create, FileAccess.Write);
        });

        var started = Start();
        Assert.Equal(365, started.GetResumeSettings().RetentionDays);
        Assert.Equal(2, started.GetPlaybackSettings().MaxConcurrentVideoEncodes);
        Assert.Equal(1, writes);
        Assert.Equal(defaultValue, ReadSettingsFile()[section]![field]!.GetValue<int>());

        _ = Start();
        Assert.Equal(1, writes);
    }

    [Theory]
    [InlineData(0, 0, -1, 1, 1, 0)]
    [InlineData(20000, 500, 400, 10080, 100, 365)]
    public void Constructor_KeepsTheSavedBackupSettingsWithinTheirLimits(int gap, int count, int days, int expectedGap, int expectedCount, int expectedDays)
    {
        Directory.CreateDirectory(_tempDir);
        File.WriteAllText(
            SettingsPath,
            $$$"""{"backup":{"enabled":true,"minimumBackupGapMinutes":{{{gap}}},"numberOfBackups":{{{count}}},"dailyBackupDays":{{{days}}}}}""");

        var backup = CreateService().GetBackupSettings();

        Assert.Equal(
            (expectedGap, expectedCount, expectedDays),
            (backup.MinimumBackupGapMinutes, backup.NumberOfBackups, backup.DailyBackupDays));
    }

    [Fact]
    public void Constructor_WithRecentCoreBackup_ShouldSkipStartupBackup()
    {
        Directory.CreateDirectory(_tempDir);
        SeedCoreSettingsFile();
        var backupDir = Path.Combine(_tempDir, "backups");
        Directory.CreateDirectory(backupDir);
        var recentBackup = Path.Combine(backupDir, "core-settings.json.backup.recent");
        File.WriteAllText(recentBackup, "{}");
        SetBackupTimestampUtc(recentBackup, DateTime.UtcNow.AddMinutes(-5));

        _ = CreateService(minimumBackupGapMinutes: 360);

        var backupFiles = Directory.GetFiles(backupDir, "core-settings.json.backup.*");
        Assert.Single(backupFiles);
        Assert.Equal(recentBackup, backupFiles[0]);
    }

    [Fact]
    public void UpdateRefreshSettings_WhenRecentCoreBackupExistsAtMax_ShouldSkipCreateAndDelete()
    {
        Directory.CreateDirectory(_tempDir);
        SeedCoreSettingsFile(minimumBackupGapMinutes: 360, numberOfBackups: 3);
        var backupDir = Path.Combine(_tempDir, "backups");
        Directory.CreateDirectory(backupDir);
        var backupA = Path.Combine(backupDir, "core-settings.json.backup.a");
        var backupB = Path.Combine(backupDir, "core-settings.json.backup.b");
        var backupC = Path.Combine(backupDir, "core-settings.json.backup.c");
        File.WriteAllText(backupA, "{}");
        File.WriteAllText(backupB, "{}");
        File.WriteAllText(backupC, "{}");
        SetBackupTimestampUtc(backupA, DateTime.UtcNow.AddHours(-8));
        SetBackupTimestampUtc(backupB, DateTime.UtcNow.AddHours(-7));
        SetBackupTimestampUtc(backupC, DateTime.UtcNow.AddMinutes(-10));

        var service = CreateService(minimumBackupGapMinutes: 360, numberOfBackups: 3);
        var before = Directory.GetFiles(backupDir, "core-settings.json.backup.*").OrderBy(path => path).ToArray();

        service.UpdateRefreshSettings(new ReelRoulette.Server.Contracts.RefreshSettingsUpdateRequest
        {
            AutoRefreshEnabled = true,
            AutoRefreshIntervalMinutes = 23,
            ForceRescanLoudness = false,
            ForceReprobeVideos = false
        });

        var after = Directory.GetFiles(backupDir, "core-settings.json.backup.*").OrderBy(path => path).ToArray();
        Assert.Equal(before, after);
    }

    [Fact]
    public void UpdateRefreshSettings_WhenGapSatisfiedAtMax_ShouldCreateBackupAndTrimOldest()
    {
        Directory.CreateDirectory(_tempDir);
        SeedCoreSettingsFile(minimumBackupGapMinutes: 60, numberOfBackups: 3);
        var backupDir = Path.Combine(_tempDir, "backups");
        Directory.CreateDirectory(backupDir);
        var backupA = Path.Combine(backupDir, "core-settings.json.backup.a");
        var backupB = Path.Combine(backupDir, "core-settings.json.backup.b");
        var backupC = Path.Combine(backupDir, "core-settings.json.backup.c");
        File.WriteAllText(backupA, "{}");
        File.WriteAllText(backupB, "{}");
        File.WriteAllText(backupC, "{}");
        SetBackupTimestampUtc(backupA, DateTime.UtcNow.AddHours(-12));
        SetBackupTimestampUtc(backupB, DateTime.UtcNow.AddHours(-8));
        SetBackupTimestampUtc(backupC, DateTime.UtcNow.AddHours(-7));

        var service = CreateService(minimumBackupGapMinutes: 60, numberOfBackups: 3);
        service.UpdateRefreshSettings(new ReelRoulette.Server.Contracts.RefreshSettingsUpdateRequest
        {
            AutoRefreshEnabled = true,
            AutoRefreshIntervalMinutes = 29,
            ForceRescanLoudness = false,
            ForceReprobeVideos = false
        });

        var after = Directory.GetFiles(backupDir, "core-settings.json.backup.*").OrderBy(path => path).ToArray();
        Assert.Equal(3, after.Length);
        Assert.DoesNotContain(backupA, after);
    }

    private CoreSettingsService CreateService(
        int minimumBackupGapMinutes = 360,
        int numberOfBackups = 8,
        bool backupEnabled = true)
    {
        var options = new ServerRuntimeOptions
        {
            AutoRefreshEnabled = true,
            AutoRefreshIntervalMinutes = 15,
            BackupEnabled = backupEnabled,
            MinimumBackupGapMinutes = minimumBackupGapMinutes,
            NumberOfBackups = numberOfBackups
        };
        return new CoreSettingsService(options, TestLog.Logger<CoreSettingsService>(_tempDir), _tempDir);
    }

    /// <summary>A service whose every refresh, backup, web runtime, resume, and playback setting is away from its default.</summary>
    private CoreSettingsService CreateServiceWithEverySettingChanged()
    {
        Directory.CreateDirectory(_tempDir);
        var service = CreateService();
        Post(service, "refresh", """
            {"autoRefreshEnabled":false,"autoRefreshIntervalMinutes":45,"forceRescanLoudness":true,"forceReprobeVideos":true,"fingerprintScanMaxDegreeOfParallelism":2}
            """);
        Post(service, "backup", """{"enabled":false,"minimumBackupGapMinutes":120,"numberOfBackups":3,"dailyBackupDays":7}""");
        Post(service, "webRuntime", """
            {"port":46000,"bindOnLan":true,"mdnsEnabled":false,"lanHostname":"den","authMode":"Off","sharedToken":"web-token"}
            """);
        Post(service, "resume", """{"enabled":false,"startWindowPercent":2,"endWindowPercent":4,"minimumLengthMinutes":20,"retentionDays":90}""");
        Post(service, "playback", """{"maxConcurrentVideoEncodes":5,"maxQueueSize":1500}""");
        return service;
    }

    /// <summary>Posts a JSON body to a settings section as its route does: read with the server's JSON options.</summary>
    private static void Post(CoreSettingsService service, string section, string body)
    {
        var options = OpenApiSpec.ServerJsonOptions;
        switch (section)
        {
            case "refresh":
                service.UpdateRefreshSettings(JsonSerializer.Deserialize<RefreshSettingsUpdateRequest>(body, options)!);
                break;
            case "backup":
                service.UpdateBackupSettings(JsonSerializer.Deserialize<BackupSettingsUpdateRequest>(body, options)!);
                break;
            case "webRuntime":
                service.UpdateWebRuntimeSettings(JsonSerializer.Deserialize<WebRuntimeSettingsUpdateRequest>(body, options)!);
                break;
            case "resume":
                service.UpdateResumeSettings(JsonSerializer.Deserialize<ResumeSettingsUpdateRequest>(body, options)!);
                break;
            case "playback":
                service.UpdatePlaybackSettings(JsonSerializer.Deserialize<PlaybackSettingsUpdateRequest>(body, options)!);
                break;
            default:
                throw new ArgumentOutOfRangeException(nameof(section), section, null);
        }
    }

    private string SettingsPath => Path.Combine(_tempDir, "core-settings.json");

    private JsonNode ReadSettingsFile()
    {
        return JsonNode.Parse(File.ReadAllText(SettingsPath))!;
    }

    /// <summary>A file stream that writes its first bytes and then fails, as a write the server was killed during.</summary>
    private sealed class CrashingStream(string path, int crashAfterBytes) : FileStream(path, FileMode.Create, FileAccess.Write)
    {
        public override void Write(ReadOnlySpan<byte> buffer)
        {
            base.Write(buffer[..Math.Min(crashAfterBytes, buffer.Length)]);
            base.Flush();
            throw new IOException("The write was interrupted.");
        }
    }

    private void SeedCoreSettingsFile(int minimumBackupGapMinutes = 360, int numberOfBackups = 8)
    {
        var settingsPath = Path.Combine(_tempDir, "core-settings.json");
        File.WriteAllText(settingsPath, $$"""
{
  "refresh": {
    "autoRefreshEnabled": true,
    "autoRefreshIntervalMinutes": 15,
    "forceRescanLoudness": false,
    "forceReprobeVideos": false,
    "fingerprintScanMaxDegreeOfParallelism": 4
  },
  "backup": {
    "enabled": true,
    "minimumBackupGapMinutes": {{minimumBackupGapMinutes}},
    "numberOfBackups": {{numberOfBackups}}
  },
  "webRuntime": {
    "port": 45123,
    "bindOnLan": false,
    "lanHostname": "reel",
    "authMode": "TokenRequired",
    "sharedToken": null
  },
  "controlRuntime": {
    "adminAuthMode": "Off",
    "adminSharedToken": null
  }
}
""");
    }

    private static void SetBackupTimestampUtc(string path, DateTime timestampUtc)
    {
        File.SetCreationTimeUtc(path, timestampUtc);
        File.SetLastWriteTimeUtc(path, timestampUtc);
    }

    public void Dispose()
    {
        if (Directory.Exists(_tempDir))
        {
            Directory.Delete(_tempDir, recursive: true);
        }
    }
}
