using System.Text.Json;
using Microsoft.AspNetCore.Http;
using Microsoft.Data.Sqlite;
using Microsoft.Extensions.Logging.Abstractions;
using ReelRoulette.Core.Filtering;
using ReelRoulette.Core.Library;
using ReelRoulette.Server.Contracts;
using ReelRoulette.Server.Hosting;
using ReelRoulette.Server.Services;
using Xunit;

namespace ReelRoulette.Core.Tests;

/// <summary>
/// A catalog at an older schema version is upgraded in place when it is opened or imported. Every test that
/// can upgrade is in this class, so the interrupt hook never reaches an upgrade another test runs.
/// </summary>
public sealed class LibraryCatalogMigrationTests
{
    /// <summary>A file's modified time, which an upgrade to schema version 9 makes its date added.</summary>
    private static readonly DateTime Modified = new(2024, 3, 4, 5, 6, 7, DateTimeKind.Utc);

    /// <summary>
    /// Every schema version from the oldest shipped one to the one before current. A schema version bump adds
    /// the version it replaces here, so it fails until the seed has that version's tables and the store has
    /// its upgrade step.
    /// </summary>
    public static IEnumerable<object[]> OlderSchemaVersions() =>
        Enumerable.Range(LibraryCatalogStore.OldestUpgradableSchemaVersion, LibraryCatalogStore.SchemaVersion - LibraryCatalogStore.OldestUpgradableSchemaVersion)
            .Select(version => new object[] { version });

    [Theory]
    [MemberData(nameof(OlderSchemaVersions))]
    public void Open_OlderCatalog_UpgradesToTheCurrentSchemaAndKeepsItsItems(int version)
    {
        using var dir = new TempDirectory();
        CatalogSeed.WriteSchemaVersion(
            dir.Path,
            version,
            sources: [new SeedSource("on", "/media", "On")],
            items:
            [
                // A catalog from version 9 holds its own date added; an older one gets the modified time from the 8 to 9 step.
                new SeedItem("a", "/media/Beta.mp4")
                {
                    SourceId = "on", PlayCount = 2, LastWriteTimeUtc = Modified, DateAddedUtc = Modified, Tags = ["Ann"]
                },
                new SeedItem("b", "/media/alpha.jpg") { SourceId = "on", MediaType = 1 }
            ],
            tags: [new SeedTag("Ann")],
            presets: [NightPreset(version)]);
        var before = CatalogSeed.DescribeItems(Path.Combine(dir.Path, "library.db"));

        var opened = CatalogOpen.Open(dir.Path);

        Assert.Equal(LibraryCatalogOpenStatus.Opened, opened.Status);
        Assert.Equal(version, opened.MigratedFromSchemaVersion);
        Assert.Equal(DescribeNewCatalog(), CatalogSeedTests.DescribeSchema(opened.Session!.DatabasePath));
        Assert.Equal(before, CatalogSeed.DescribeItems(opened.Session.DatabasePath));
        // No video has a probe result until the first refresh after the upgrade probes it, and none has a place. The
        // history is empty, though "a" was played twice, since those plays' times weren't kept.
        Assert.Null(opened.Session.ReadVideoProbe("a"));
        Assert.All(opened.Session.ReadRefreshItems(), item => Assert.Null(item.ProbeStamp));
        Assert.Empty(opened.Session.ReadResumePositions(["a", "b"], DateTime.MinValue));
        Assert.Empty(CatalogSeed.ReadPlaybackHistory(opened.Session.DatabasePath));
        Assert.Equal(2, opened.Session.ReadItemState("a")!.PlayCount);
        Assert.Equal(
            new Dictionary<string, DateTime?> { ["a"] = Modified, ["b"] = null },
            CatalogSeed.ReadDatesAdded(opened.Session.DatabasePath));
        AssertUpgradedNightPreset(Assert.Single(opened.Session.ReadPresets()));
        AssertOnlyTheDefaultProfile(opened.Session);
        AssertSourceOnTheDefaults(opened.Session);
        var visibility = CatalogSeed.ReadVisibility(opened.Session.DatabasePath);
        Assert.Equal(["categories Uncategorized=1", "presets Night=1", "tags Ann=1"], visibility.ShownInNewProfiles);
        Assert.Equal(0, visibility.DifferingRows);
    }

    [Fact]
    public void Open_NewCatalog_HasAnEmptyPlaybackHistory()
    {
        using var dir = new TempDirectory();

        var opened = CatalogOpen.Open(dir.Path);

        Assert.Equal(LibraryCatalogOpenStatus.Opened, opened.Status);
        Assert.Empty(CatalogSeed.ReadPlaybackHistory(opened.Session!.DatabasePath));
    }

    [Theory]
    [MemberData(nameof(OlderSchemaVersions))]
    public void PrepareIncoming_OlderExport_IsUpgradedBeforeItIsPublished(int version)
    {
        using var dir = new TempDirectory();
        using var source = new TempDirectory();
        CatalogSeed.Write(dir.Path, items: [new SeedItem("current", "/clips/current.mp4")]);
        var export = CatalogSeed.WriteAtVersion(
            source.Path,
            version,
            items: [new SeedItem("import", "/clips/Import.mp4") { LastWriteTimeUtc = Modified, DateAddedUtc = Modified }],
            standalone: true,
            presets: [NightPreset(version)],
            sources: [new SeedSource("on", "/media", "On")]);
        Assert.Equal([new LibraryCatalogStore.UploadSource("On", "/media")], LibraryCatalogStore.InspectUpload(export).Sources);

        LibraryCatalogStore.PrepareIncomingFromFile(dir.Path, export);

        var incoming = Path.Combine(dir.Path, LibraryCatalogStore.IncomingFileName);
        Assert.Equal(LibraryCatalogStore.CatalogFileInspection.Usable, LibraryCatalogStore.InspectCatalogFile(incoming));
        Assert.Equal(DescribeNewCatalog(), CatalogSeedTests.DescribeSchema(incoming));
        Assert.Equal(new Dictionary<string, DateTime?> { ["import"] = Modified }, CatalogSeed.ReadDatesAdded(incoming));
        LibraryCatalogStore.PublishIncoming(dir.Path);
        var opened = CatalogOpen.Open(dir.Path);
        Assert.Null(opened.MigratedFromSchemaVersion);
        Assert.Equal("import", Assert.Single(opened.Snapshot()!.Items).Id);
        AssertUpgradedNightPreset(Assert.Single(opened.Session!.ReadPresets()));
        AssertOnlyTheDefaultProfile(opened.Session);
        AssertSourceOnTheDefaults(opened.Session);
        var visibility = CatalogSeed.ReadVisibility(opened.Session.DatabasePath);
        Assert.Equal(["categories Uncategorized=1", "presets Night=1"], visibility.ShownInNewProfiles);
        Assert.Equal(0, visibility.DifferingRows);
    }

    [Fact]
    public async Task Restore_OfABackupFromBeforeMediaTypes_BringsItsSourceBackOnAll()
    {
        using var dir = new TempDirectory();
        File.WriteAllText(Path.Combine(dir.Path, "core-settings.json"), """{"backup":{"enabled":false}}""");
        CatalogSeed.Write(dir.Path, sources: [new SeedSource("on", "/media", "On", MediaTypes: SourceMediaTypes.Videos)]);
        const string backup = "library.db.backup.2026-10-01_10-00-00";
        CatalogSeed.WriteAtVersion(
            Path.Combine(dir.Path, "backups"),
            12,
            backup,
            items: [new SeedItem("a", "/media/a.jpg") { SourceId = "on", MediaType = 1 }],
            standalone: true,
            sources: [new SeedSource("on", "/media", "On")]);
        var host = CatalogOpen.Host(dir.Path);
        var state = new ServerStateService(TestLog.Logger<ServerStateService>(dir.Path));
        var coreSettings = new CoreSettingsService(new ServerRuntimeOptions(), TestLog.Logger<CoreSettingsService>(dir.Path), dir.Path);
        var refresh = new RefreshPipelineService(
            state, TestLog.Logger<RefreshPipelineService>(dir.Path), coreSettings, host, TmdbTestSupport.Service(host, coreSettings, state, dir.Path), new VideoProbeService(NullLogger<VideoProbeService>.Instance), dir.Path);
        var transfer = new LibraryCatalogTransferService(
            host, new LibraryCatalogGate(), refresh, state, new LibraryPresetService(state, host, TestLog.Logger<LibraryPresetService>(dir.Path)), new LibraryProfileService(host, state, TestLog.Logger<LibraryProfileService>(dir.Path)), coreSettings, TimeProvider.System, TestLog.Logger<LibraryCatalogTransferService>(dir.Path));

        var restored = await transfer.ImportAsync(new LibraryImportRequest { Backup = backup });

        Assert.Equal(StatusCodes.Status204NoContent, restored.StatusCode);
        Assert.Equal("a", Assert.Single(host.Session.ReadItemsByIds(["a"])).Id);
        AssertSourceOnTheDefaults(host.Session);
    }

    [Fact]
    public void Open_Schema11Catalog_KeepsItsItemsPresetsAndProfiles_AndStartsEachProfileOnTheDefaults()
    {
        using var dir = new TempDirectory();
        CatalogSeed.WriteSchemaVersion(
            dir.Path,
            11,
            items: [new SeedItem("a", "/media/a.mp4")],
            presets: [new SeedPreset("Clips", """{"mediaTypeFilter":1}""", "clips"), new SeedPreset("Night", """{"favoritesMode":"only"}""", "night")]);
        using (var connection = new SqliteConnection($"Data Source={Path.Combine(dir.Path, "library.db")};Pooling=False"))
        {
            connection.Open();
            using var command = connection.CreateCommand();
            command.CommandText = """
                INSERT INTO profiles VALUES ('kids', 1, 'Kids', 'kids', '#3e7bfa', 0, '{"onlyUnrated":true}');
                INSERT INTO profile_sources VALUES ('kids', 'src-a');
                INSERT INTO preset_differing_profiles VALUES ('night', 'kids');
                """;
            command.ExecuteNonQuery();
        }

        var session = CatalogOpen.Open(dir.Path).Session!;

        Assert.Equal("a", Assert.Single(session.ReadItemsByIds(["a"])).Id);
        Assert.Equal(
            [
                ("clips", LibraryPresetKind.Filter, "Clips", """{"mediaTypeFilter":1}"""),
                ("night", LibraryPresetKind.Filter, "Night", """{"favoritesMode":"only"}""")
            ],
            session.ReadPresets().Select(preset => (preset.Id, preset.Kind, preset.Name, preset.ContentJson)));
        var profiles = session.ReadProfiles();
        Assert.Equal([LibraryCatalogStore.DefaultProfileId, "kids"], profiles.Select(profile => profile.Id));
        Assert.Equal(("Kids", """{"onlyUnrated":true}""", "src-a", "night"), (profiles[1].Name, profiles[1].DefaultFilterJson, profiles[1].SourceIds.Single(), profiles[1].Hidden.PresetIds.Single()));
        foreach (var profile in profiles)
        {
            Assert.Equal(new LibraryProfileState(new LibraryProfileValues("{}", null, true), new LibraryProfileValues("{}", null, true), null), session.ReadProfileState(profile.Id));
            var picks = session.ReadRandomPicks(profile.Id);
            Assert.Empty(picks.Picks);
            Assert.Empty(picks.RecentPicks);
        }
    }

    // Full filter states in the shapes presets were saved in before the flag modes, with no mode fields, one with modes
    // in mixed case, and one saved as null, which the step leaves as it is.
    [Fact]
    public void Open_Schema4Catalog_GivesEachPresetItsOwnId_AndWritesItsModesInPlaceOfTheOldFields()
    {
        using var dir = new TempDirectory();
        CatalogSeed.WriteSchemaVersion(
            dir.Path,
            4,
            categories: [new SeedCategory("people", "People", 0)],
            tags: [new SeedTag("Ann", "people"), new SeedTag("Bob", "people")],
            presets:
            [
                new SeedPreset("Old favorites", """{"favoritesOnly":true,"excludeBlacklisted":false,"onlyNeverPlayed":true,"audioFilter":1,"minDuration":"00:01:30","maxDuration":null,"selectedTags":["Ann"],"excludedTags":["Bob"],"categoryLocalMatchModes":{"people":1},"globalMatchMode":null,"tagMatchMode":0,"onlyKnownDuration":true,"onlyKnownLoudness":false,"mediaTypeFilter":1,"includedSourceIds":["s1"]}"""),
                new SeedPreset("Old plain", """{"favoritesOnly":false,"excludeBlacklisted":true,"onlyNeverPlayed":true,"onlyKnownDuration":true,"onlyKnownLoudness":false,"audioFilter":1,"mediaTypeFilter":1,"globalMatchMode":null,"selectedTags":["Ann"],"excludedTags":["Bob"],"includedSourceIds":["s1"],"categoryLocalMatchModes":{"people":1},"minDuration":"00:01:30"}"""),
                new SeedPreset("Modes", """{"favoritesMode":"Excluded","blacklistedMode":"only","favoritesOnly":true}"""),
                new SeedPreset("Null", "null")
            ]);

        var opened = CatalogOpen.Open(dir.Path);

        Assert.Equal(LibraryCatalogOpenStatus.Opened, opened.Status);
        var presets = opened.Session!.ReadPresets();
        Assert.Equal(["Old favorites", "Old plain", "Modes", "Null"], presets.Select(preset => preset.Name));
        Assert.All(presets, preset => Assert.False(string.IsNullOrEmpty(preset.Id)));
        Assert.Equal(presets.Count, presets.Select(preset => preset.Id).Distinct(StringComparer.Ordinal).Count());
        AssertFiltersAsBefore(opened.Session, presets[0].ContentJson, FlagFilterModeValue.Only, FlagFilterModeValue.Off);
        AssertFiltersAsBefore(opened.Session, presets[1].ContentJson, FlagFilterModeValue.Off, FlagFilterModeValue.Excluded);
        Assert.Equal("""{"favoritesMode":"excluded","blacklistedMode":"only"}""", presets[2].ContentJson);
        Assert.Equal("null", presets[3].ContentJson);
    }

    // Counted as audio, the digitally silent track would put the baseline, the 75th percentile, at -70. The video
    // scanned before the peak keeps its values until the next refresh scans it again.
    [Fact]
    public void Open_Schema5Catalog_StoresADigitallySilentVideoAsNoAudio_AndKeepsAFaintOneAsAudio()
    {
        using var dir = new TempDirectory();
        CatalogSeed.WriteSchemaVersion(
            dir.Path,
            5,
            sources: [new SeedSource("on", "/media", "On")],
            items:
            [
                new SeedItem("silent", "/media/silent.mp4") { SourceId = "on", HasAudio = true, IntegratedLoudness = -70.0, LoudnessAnalysisVersion = 2 },
                new SeedItem("faint", "/media/faint.mp4") { SourceId = "on", HasAudio = true, IntegratedLoudness = -70.0, PeakDb = -80.3, LoudnessAnalysisVersion = 2 },
                new SeedItem("before-peak", "/media/before-peak.mp4") { SourceId = "on", HasAudio = true, IntegratedLoudness = -70.0, LoudnessAnalysisVersion = 1 },
                new SeedItem("loud", "/media/loud.mp4") { SourceId = "on", HasAudio = true, IntegratedLoudness = -20.0, PeakDb = -1.5, LoudnessAnalysisVersion = 2 },
                new SeedItem("without-audio", "/media/without-audio.mp4") { SourceId = "on", HasAudio = false, LoudnessAnalysisVersion = 2 },
                new SeedItem("photo", "/media/photo.jpg") { SourceId = "on", MediaType = 1, LoudnessAnalysisVersion = 0 }
            ]);

        var opened = CatalogOpen.Open(dir.Path);

        Assert.Equal(LibraryCatalogOpenStatus.Opened, opened.Status);
        var rows = ReadRows(
            opened.Session!.DatabasePath,
            "SELECT id, has_audio, integrated_loudness, peak_db, loudness_analysis_version FROM items ORDER BY id;");
        Assert.Equal(
            [
                "before-peak audio=1 loudness=-70 peak=none version=1",
                "faint audio=1 loudness=-70 peak=-80.3 version=2",
                "loud audio=1 loudness=-20 peak=-1.5 version=2",
                "photo audio=none loudness=none peak=none version=0",
                "silent audio=0 loudness=none peak=none version=2",
                "without-audio audio=0 loudness=none peak=none version=2"
            ],
            rows.Select(row => $"{row[0]} audio={row[1] ?? "none"} loudness={row[2] ?? "none"} peak={row[3] ?? "none"} version={row[4]}"));
        Assert.Equal(
            [
                "with audio: before-peak, faint, loud, photo",
                "without audio: photo, silent, without-audio",
                "videos with audio=3 without audio=2",
                "baseline=-20",
                "silent hasAudio=false loudness=none peak=none",
                "faint hasAudio=true loudness=-70 peak=-80.3"
            ],
            LibraryListQueryTests.DescribeAudioReads(dir.Path, "silent", "faint"));
    }

    [Fact]
    public void Open_Schema3Catalog_ClearsEveryPeak_AndMarksVideosAsScannedBeforeThePeak()
    {
        using var dir = new TempDirectory();
        CatalogSeed.WriteSchemaVersion(
            dir.Path,
            3,
            items:
            [
                new SeedItem("with-audio", "/media/with-audio.mp4") { HasAudio = true, IntegratedLoudness = -20.5, PeakDb = -5.0 },
                new SeedItem("without-audio", "/media/without-audio.mp4") { HasAudio = false },
                new SeedItem("not-scanned", "/media/not-scanned.mp4"),
                new SeedItem("photo", "/media/photo.jpg") { MediaType = 1, PeakDb = -5.0 }
            ]);

        var opened = CatalogOpen.Open(dir.Path);

        Assert.Equal(LibraryCatalogOpenStatus.Opened, opened.Status);
        var rows = ReadRows(
            opened.Session!.DatabasePath,
            "SELECT id, peak_db, integrated_loudness, loudness_analysis_version FROM items ORDER BY id;");
        Assert.Equal(
            [
                "not-scanned peak=none loudness=none version=1",
                "photo peak=none loudness=none version=0",
                "with-audio peak=none loudness=-20.5 version=1",
                "without-audio peak=none loudness=none version=1"
            ],
            rows.Select(row => $"{row[0]} peak={row[1] ?? "none"} loudness={row[2] ?? "none"} version={row[3]}"));
    }

    // The 13 to 14 step renames the name sort key, so every stored key stays as it was and name order with it.
    [Fact]
    public void Open_Schema13Catalog_KeepsEveryNameKey_UnderItsNewName()
    {
        using var dir = new TempDirectory();
        CatalogSeed.WriteSchemaVersion(
            dir.Path,
            13,
            sources: [new SeedSource("on", "/media", "On")],
            items:
            [
                new SeedItem("a", "/media/Beta.mp4") { SourceId = "on" },
                new SeedItem("b", "/media/ſigma.mp4") { SourceId = "on" }
            ]);

        var opened = CatalogOpen.Open(dir.Path);

        Assert.Equal(13, opened.MigratedFromSchemaVersion);
        Assert.Equal(
            [("Beta.mp4", Hex("Beta.mp4")), ("ſigma.mp4", Hex("ſigma.mp4"))],
            ReadKeys(opened.Session!.DatabasePath).Select(row => (row.FileName, row.Key == null ? null : Convert.ToHexString(row.Key))));
        Assert.Empty(opened.Session.ReadNameSortKeyWork().Items);
        Assert.All(opened.Snapshot()!.Items, item => Assert.Equal(ItemMetadata.None, opened.Session.ReadListedItem(item.Id)!.Metadata));
    }

    // The 13 to 14 step adds each source's contents, any files for every one, keeping its media types, and each item's
    // last TMDB fetch, none for every item.
    [Fact]
    public void Open_Schema13Catalog_HoldsAnyFilesInEverySource_AndFetchedNoItemFromTmdb()
    {
        using var dir = new TempDirectory();
        CatalogSeed.WriteSchemaVersion(
            dir.Path,
            13,
            sources: [new SeedSource("films", "/films", "Films", MediaTypes: SourceMediaTypes.Videos), new SeedSource("on", "/media", "On")],
            items:
            [
                new SeedItem("a", "/films/Alien (1979) {tmdb-348}/Alien (1979).mkv") { SourceId = "films" },
                new SeedItem("b", "/media/b.jpg") { SourceId = "on", MediaType = 1 }
            ]);

        var opened = CatalogOpen.Open(dir.Path);

        Assert.Equal(13, opened.MigratedFromSchemaVersion);
        Assert.Equal(
            [("films", SourceMediaTypes.Videos, SourceContents.Any), ("on", SourceMediaTypes.All, SourceContents.Any)],
            opened.Session!.ReadSources().Select(source => (source.Id, source.MediaTypes, source.Contents)));
        Assert.Equal(
            2L,
            Scalar(
                opened.Session.DatabasePath,
                """
                SELECT COUNT(*) FROM items
                WHERE tmdb_id IS NULL AND tmdb_edition IS NULL AND tmdb_fetched_utc IS NULL AND tmdb_poster_path IS NULL;
                """));
    }

    // The 13 to 14 step keys tags by id. An item tag no tag has becomes a tag in Uncategorized, and a visibility row of no
    // tag goes. Stored filters hold their tags by id, by the catalog's fold, a name no tag has dropped, and they and
    // stored randomization settings lose the ids of categories the catalog doesn't have; a value that isn't an object stays.
    [Fact]
    public void Open_Schema13Catalog_KeysTagsById_InItemsVisibilityAndStoredFilters()
    {
        using var dir = new TempDirectory();
        CatalogSeed.WriteSchemaVersion(
            dir.Path,
            13,
            sources: [new SeedSource("on", "/media", "On")],
            categories: [new SeedCategory("people", "People", 0)],
            tags: [new SeedTag("Ann", "people"), new SeedTag("Bob")],
            items:
            [
                new SeedItem("a", "/media/a.mp4") { SourceId = "on", Tags = ["ann", "Orphan"] },
                new SeedItem("b", "/media/b.mp4") { SourceId = "on", Tags = ["BOB"] }
            ],
            presets:
            [
                new SeedPreset("Night", """{"selectedTags":["ann","Gone"],"excludedTags":["BOB"],"categoryLocalMatchModes":{"people":1,"deleted":1}}""", "night"),
                new SeedPreset("Null", "null", "null")
            ]);
        using (var connection = new SqliteConnection($"Data Source={Path.Combine(dir.Path, "library.db")};Pooling=False"))
        {
            connection.Open();
            using var command = connection.CreateCommand();
            command.CommandText = """
                INSERT INTO presets (position, name, name_fold, content, id, kind)
                VALUES (2, 'Spread', 'spread', '{"spreadByTags":true,"tagSpread":"byCategory","spreadCategoryIds":["people","deleted"]}', 'spread', 'randomization');
                INSERT INTO profiles (id, position, name, name_fold, color, follows_all_sources, default_filter, current_filter, randomization)
                VALUES ('kids', 1, 'Kids', 'kids', '#3e7bfa', 1, '{"selectedTags":["Bob"]}', '{"excludedTags":["Ann"],"categoryLocalMatchModes":{"deleted":0}}', '{"spreadCategoryIds":["deleted"]}');
                INSERT INTO tag_differing_profiles VALUES ('ann', 'kids'), ('ghost', 'kids');
                """;
            command.ExecuteNonQuery();
        }

        var opened = CatalogOpen.Open(dir.Path);

        Assert.True(opened.Status == LibraryCatalogOpenStatus.Opened, opened.FailureError?.ToString());
        Assert.Equal(13, opened.MigratedFromSchemaVersion);
        var session = opened.Session!;
        var tags = session.ReadTags();
        Assert.Equal(
            [("Ann", "people"), ("Bob", "uncategorized"), ("Orphan", "uncategorized")],
            tags.Select(tag => (tag.Name, tag.CategoryId)));
        Assert.All(tags, tag => Assert.True(Guid.TryParse(tag.Id, out _), tag.Id));
        Assert.Equal(3, tags.Select(tag => tag.Id).Distinct().Count());
        var (ann, bob) = (session.TagId("Ann"), session.TagId("Bob"));
        Assert.Equal(["a a.mp4 0 0 Ann|Orphan", "b b.mp4 0 0 Bob"], CatalogSeed.DescribeItems(session.DatabasePath));
        Assert.Equal([ann], session.ReadProfile("kids")!.Hidden.TagIds);
        Assert.Equal(1L, Scalar(session.DatabasePath, "SELECT COUNT(*) FROM tag_differing_profiles;"));

        var presets = session.ReadPresets().ToDictionary(preset => preset.Id, preset => preset.ContentJson);
        AssertJson($$"""{"categoryLocalMatchModes":{"people":1},"includedTagIds":["{{ann}}"],"excludedTagIds":["{{bob}}"]}""", presets["night"]);
        Assert.Equal("null", presets["null"]);
        AssertJson("""{"spreadByTags":true,"tagSpread":"byCategory","spreadCategoryIds":["people"]}""", presets["spread"]);
        var kids = session.ReadProfile("kids")!;
        AssertJson($$"""{"includedTagIds":["{{bob}}"]}""", kids.DefaultFilterJson!);
        var state = session.ReadProfileState("kids")!;
        AssertJson($$"""{"categoryLocalMatchModes":{},"excludedTagIds":["{{ann}}"]}""", state.Filter!.FilterJson);
        AssertJson("""{"spreadCategoryIds":[]}""", state.Randomization.Json);
    }

    // The 14 to 15 step renames Loop stops autoplay to Repeat one stops autoplay in each profile's settings and each
    // Settings preset, keeping its value a JSON boolean and every other value as it was.
    [Fact]
    public void Open_Schema14Catalog_RenamesLoopStopsAutoplay_InProfilesAndSettingsPresets()
    {
        using var dir = new TempDirectory();
        CatalogSeed.WriteSchemaVersion(dir.Path, 14, sources: [new SeedSource("on", "/media", "On")]);
        using (var connection = new SqliteConnection($"Data Source={Path.Combine(dir.Path, "library.db")};Pooling=False"))
        {
            connection.Open();
            using var command = connection.CreateCommand();
            command.CommandText = """
                INSERT INTO presets (position, name, name_fold, content, id, kind) VALUES
                    (0, 'Quiet', 'quiet', '{"playback.loopStopsAutoplay":false,"playback.advanceAfter":30}', 'quiet', 'settings'),
                    (1, 'Plain', 'plain', '{"playback.advanceAfter":20}', 'plain', 'settings'),
                    (2, 'Night', 'night', '{"playback.loopStopsAutoplay":true}', 'night', 'filter');
                INSERT INTO profiles (id, position, name, name_fold, color, follows_all_sources, settings, settings_preset_id)
                VALUES ('kids', 1, 'Kids', 'kids', '#3e7bfa', 1, '{"audio.enhanced":false,"playback.loopStopsAutoplay":true}', NULL);
                UPDATE profiles SET settings = '{"playback.loopStopsAutoplay":false,"playback.advanceAfter":30}', settings_preset_id = 'quiet'
                WHERE id = 'default';
                """;
            command.ExecuteNonQuery();
        }

        var opened = CatalogOpen.Open(dir.Path);

        Assert.True(opened.Status == LibraryCatalogOpenStatus.Opened, opened.FailureError?.ToString());
        Assert.Equal(14, opened.MigratedFromSchemaVersion);
        var session = opened.Session!;
        var presets = session.ReadPresets().ToDictionary(preset => preset.Id, preset => preset.ContentJson);
        AssertJson("""{"playback.repeatOneStopsAutoplay":false,"playback.advanceAfter":30}""", presets["quiet"]);
        Assert.Equal("""{"playback.advanceAfter":20}""", presets["plain"]);
        Assert.Equal("""{"playback.loopStopsAutoplay":true}""", presets["night"]);
        AssertJson("""{"audio.enhanced":false,"playback.repeatOneStopsAutoplay":true}""", session.ReadProfileState("kids")!.Settings.Json);
        var main = session.ReadProfileState("default")!.Settings;
        AssertJson("""{"playback.repeatOneStopsAutoplay":false,"playback.advanceAfter":30}""", main.Json);
        Assert.Equal(("quiet", true), (main.PresetId, main.Unchanged));
        Assert.Equal(
            [JsonValueKind.False, JsonValueKind.True],
            new[] { presets["quiet"], session.ReadProfileState("kids")!.Settings.Json }
                .Select(json => JsonDocument.Parse(json).RootElement.GetProperty("playback.repeatOneStopsAutoplay").ValueKind));
    }

    [Fact]
    public void Open_Schema2Catalog_MigratesInPlaceWithEveryKeyFilled()
    {
        using var dir = new TempDirectory();
        SeedSchema2(dir.Path);
        var before = CatalogSeed.DescribeItems(Path.Combine(dir.Path, "library.db"));

        var opened = CatalogOpen.Open(dir.Path);

        Assert.Equal(LibraryCatalogOpenStatus.Opened, opened.Status);
        Assert.Equal(LibraryCatalogStore.OldestUpgradableSchemaVersion, opened.MigratedFromSchemaVersion);
        var databasePath = opened.Session!.DatabasePath;
        Assert.Equal(LibraryCatalogStore.SchemaVersion, ReadUserVersion(databasePath));
        Assert.Equal(LibraryCatalogStore.CatalogFileInspection.Usable, LibraryCatalogStore.InspectCatalogFile(databasePath));
        foreach (var (fileName, key) in ReadKeys(databasePath))
        {
            Assert.Equal(LibraryCatalogNameSortKey.Compute(fileName), key);
        }

        Assert.Equal("1", ReadMeta(databasePath, "name_sort_key_version"));
        Assert.Equal(0, opened.Session.Revision);
        Assert.Equal(DescribeNewCatalog(), CatalogSeedTests.DescribeSchema(databasePath));
        Assert.Equal(before, CatalogSeed.DescribeItems(databasePath));
        AssertUpgradedNightPreset(Assert.Single(opened.Session.ReadPresets()));
        Assert.DoesNotContain(Directory.GetFiles(dir.Path).Select(Path.GetFileName), name => name!.StartsWith("library.db.", StringComparison.Ordinal));

        var reopened = CatalogOpen.Open(dir.Path);
        Assert.Equal(LibraryCatalogOpenStatus.Opened, reopened.Status);
        Assert.Null(reopened.MigratedFromSchemaVersion);
    }

    [Fact]
    public void Open_InterruptedMigration_LeavesTheSchema2CatalogAndNeverWritesAPreviousFile()
    {
        using var dir = new TempDirectory();
        SeedSchema2(dir.Path);
        var databasePath = Path.Combine(dir.Path, "library.db");
        string[]? filesDuringMigration = null;
        LibraryCatalogStore.BeforeMigrationCommit = path =>
        {
            if (path == databasePath)
            {
                filesDuringMigration = Directory.GetFiles(dir.Path).Select(file => Path.GetFileName(file)!).ToArray();
                throw new IOException("Interrupted before commit.");
            }
        };
        LibraryCatalogOpenResult interrupted;
        try
        {
            interrupted = CatalogOpen.Open(dir.Path);
        }
        finally
        {
            LibraryCatalogStore.BeforeMigrationCommit = null;
        }

        Assert.Equal(LibraryCatalogOpenStatus.Unreadable, interrupted.Status);
        Assert.Equal(LibraryCatalogStore.UnreadableMessage, interrupted.Message);
        Assert.NotNull(filesDuringMigration);
        Assert.DoesNotContain(filesDuringMigration!, name => name.StartsWith("library.db.", StringComparison.Ordinal));
        Assert.DoesNotContain(Directory.GetFiles(dir.Path).Select(Path.GetFileName), name => name!.StartsWith("library.db.", StringComparison.Ordinal));
        Assert.Equal(LibraryCatalogStore.OldestUpgradableSchemaVersion, ReadUserVersion(databasePath));
        Assert.Equal(LibraryCatalogStore.CatalogFileInspection.Older, LibraryCatalogStore.InspectCatalogFile(databasePath));
        Assert.DoesNotContain("file_name_sort_key", ReadItemColumns(databasePath));
        Assert.Contains("idx_item_tags_item_id", ReadIndexNames(databasePath));
        Assert.Contains("idx_items_file_name_fold", ReadIndexNames(databasePath));
        Assert.Equal(3, CatalogSeed.DescribeItems(databasePath).Count);

        var opened = CatalogOpen.Open(dir.Path);

        Assert.Equal(LibraryCatalogOpenStatus.Opened, opened.Status);
        Assert.Equal(LibraryCatalogStore.OldestUpgradableSchemaVersion, opened.MigratedFromSchemaVersion);
        Assert.Equal(LibraryCatalogStore.SchemaVersion, ReadUserVersion(databasePath));
    }

    [Fact]
    public void ServerStart_FailedMigration_WritesTheReason_AndItsErrorWithoutItsMessage_ToLastLog()
    {
        using var dir = new TempDirectory();
        SeedSchema2(dir.Path);
        var databasePath = Path.Combine(dir.Path, "library.db");
        LibraryCatalogStore.BeforeMigrationCommit = path =>
        {
            if (path == databasePath)
            {
                throw new IOException($"Could not write {path}");
            }
        };
        LibraryCatalogHost host;
        try
        {
            host = CatalogOpen.ServerHost(dir.Path);
        }
        finally
        {
            LibraryCatalogStore.BeforeMigrationCommit = null;
        }

        Assert.False(host.HasLibrary);
        Assert.Equal(LibraryCatalogStore.UnreadableMessage, host.UnavailableMessage);
        var backup = Assert.Single(BackupPaths(dir.Path));
        Assert.Equal(
            [
                UpgradeBackupLine(backup),
                $"[server] [warn] Running without a library: {LibraryCatalogStore.UnreadableMessage}",
                $"[server] [warn] Library upgrade from schema version {LibraryCatalogStore.OldestUpgradableSchemaVersion} failed."
            ],
            TestLog.Lines(dir.Path));
        // The error itself is only its type, its code, and where it was thrown, since its message can name a path.
        var error = TestLog.Entries(dir.Path)[2].Data!["error"]!;
        Assert.Equal("IOException", (string?)error["type"]);
        Assert.StartsWith("LibraryCatalogMigrationTests.", (string?)error["fingerprint"], StringComparison.Ordinal);
        Assert.DoesNotContain("Could not write", File.ReadAllText(Path.Combine(dir.Path, "last.log")), StringComparison.Ordinal);
    }

    // The server backs up the library it's about to upgrade, even with backups off, so the release before can open the
    // backup.
    [Fact]
    public void ServerStart_OlderCatalog_IsBackedUpAtItsOwnVersion_BeforeItIsUpgraded()
    {
        using var dir = new TempDirectory();
        File.WriteAllText(Path.Combine(dir.Path, "core-settings.json"), """{"backup":{"enabled":false}}""");
        SeedSchema13(dir.Path);
        var databasePath = Path.Combine(dir.Path, "library.db");
        var before = CatalogSeed.DescribeItems(databasePath);

        var host = CatalogOpen.ServerHost(dir.Path);

        Assert.True(host.HasLibrary, host.UnavailableDetail);
        Assert.Equal(LibraryCatalogStore.SchemaVersion, ReadUserVersion(databasePath));
        var backup = Assert.Single(BackupPaths(dir.Path));
        Assert.True(LibraryCatalogBackup.TryParseBackupName(Path.GetFileName(backup), out _, out var takenBefore));
        Assert.Equal(LibraryCatalogBackup.TakenBefore.Upgrade, takenBefore);
        Assert.EndsWith(".before-upgrade", backup, StringComparison.Ordinal);
        Assert.Equal(LibraryCatalogStore.CatalogFileInspection.Older, LibraryCatalogStore.InspectCatalogFile(backup));
        Assert.Equal(13, ReadUserVersion(backup));
        Assert.Equal(before, CatalogSeed.DescribeItems(backup));
        Assert.Contains(UpgradeBackupLine(backup), TestLog.Lines(dir.Path));
    }

    private static string UpgradeBackupLine(string backup) =>
        $"[server] [info] Catalog backup written before=Upgrade bytes={new FileInfo(backup).Length}.";

    [Fact]
    public void ServerStart_UpgradeBackupThatFails_LeavesTheOlderCatalogUnchanged_AndRunsWithoutALibrary()
    {
        using var dir = new TempDirectory();
        SeedSchema13(dir.Path);
        var databasePath = Path.Combine(dir.Path, "library.db");
        var before = CatalogSeed.DescribeItems(databasePath);
        // The settings load first, as at a server start, and back themselves up in the backups folder. Then a file where
        // that folder goes keeps the library's backup from being written.
        var settings = new CoreSettingsService(new ServerRuntimeOptions(), TestLog.Logger<CoreSettingsService>(dir.Path), dir.Path);
        Directory.Delete(Path.Combine(dir.Path, "backups"), recursive: true);
        File.WriteAllText(Path.Combine(dir.Path, "backups"), string.Empty);

        var host = CatalogOpen.ServerHost(dir.Path, settings);

        Assert.False(host.HasLibrary);
        Assert.Equal(("unreadable", LibraryCatalogStore.UpgradeBackupFailedMessage), (host.StateName, host.UnavailableMessage));
        Assert.Equal(13, ReadUserVersion(databasePath));
        Assert.Equal(before, CatalogSeed.DescribeItems(databasePath));
        Assert.Equal(
            [
                $"[server] [warn] Running without a library: {LibraryCatalogStore.UpgradeBackupFailedMessage}",
                "[server] [warn] Library backup before the upgrade from schema version 13 failed."
            ],
            TestLog.Lines(dir.Path));
        Assert.Equal("IOException", (string?)TestLog.Entries(dir.Path)[1].Data!["error"]!["type"]);
    }

    [Fact]
    public void ServerStart_CurrentCatalog_TakesNoUpgradeBackup()
    {
        using var dir = new TempDirectory();
        File.WriteAllText(Path.Combine(dir.Path, "core-settings.json"), """{"backup":{"enabled":false}}""");
        CatalogSeed.Write(dir.Path, sources: [new SeedSource("on", "/media", "On")], items: [new SeedItem("a", "/media/a.mp4") { SourceId = "on" }]);

        var host = CatalogOpen.ServerHost(dir.Path);

        Assert.True(host.HasLibrary, host.UnavailableDetail);
        Assert.Empty(BackupPaths(dir.Path));
    }

    // As an import does once it has replaced the library, even with backups off.
    [Fact]
    public void ServerStart_Upgrade_KeepsTheNewestTwoBackupsTakenBeforeAReplaceOrAnUpgrade()
    {
        using var dir = new TempDirectory();
        File.WriteAllText(Path.Combine(dir.Path, "core-settings.json"), """{"backup":{"enabled":false}}""");
        SeedSchema13(dir.Path);
        var backups = Path.Combine(dir.Path, "backups");
        const string older = "library.db.backup.2026-11-01_10-00-00_p0000.before-import";
        const string newer = "library.db.backup.2026-11-02_10-00-00_p0000.before-restore";
        CatalogSeed.WriteAtVersion(backups, 13, older, standalone: true);
        CatalogSeed.WriteAtVersion(backups, 13, newer, standalone: true);

        var host = CatalogOpen.ServerHost(dir.Path);

        Assert.True(host.HasLibrary, host.UnavailableDetail);
        var names = BackupPaths(dir.Path).Select(path => Path.GetFileName(path)!).ToList();
        Assert.Equal(2, names.Count);
        Assert.Contains(newer, names);
        Assert.Single(names, name => name.EndsWith(".before-upgrade", StringComparison.Ordinal));
    }

    // Only a scheduled backup's rotation trims the scheduled backups, which daily retention would here, and never while
    // backups are off.
    [Fact]
    public void ServerStart_Upgrade_WithBackupsOff_LeavesTheScheduledBackups_ThoughDailyRetentionIsOn()
    {
        using var dir = new TempDirectory();
        File.WriteAllText(Path.Combine(dir.Path, "core-settings.json"), """{"backup":{"enabled":false,"dailyBackupDays":7}}""");
        SeedSchema13(dir.Path);
        var backups = Path.Combine(dir.Path, "backups");
        const string first = "library.db.backup.2026-01-01_10-00-00_p0000";
        const string second = "library.db.backup.2026-01-02_10-00-00_p0000";
        CatalogSeed.WriteAtVersion(backups, 13, first, standalone: true);
        CatalogSeed.WriteAtVersion(backups, 13, second, standalone: true);

        var host = CatalogOpen.ServerHost(dir.Path);

        Assert.True(host.HasLibrary, host.UnavailableDetail);
        var names = BackupPaths(dir.Path).Select(path => Path.GetFileName(path)!).ToList();
        Assert.Contains(first, names);
        Assert.Contains(second, names);
        Assert.Single(names, name => name.EndsWith(".before-upgrade", StringComparison.Ordinal));
    }

    [Fact]
    public void Open_Schema2CatalogWithASchema2Previous_RemovesThePreviousBeforeMigrating()
    {
        using var dir = new TempDirectory();
        SeedSchema2(dir.Path);
        CatalogSeed.WriteAtVersion(dir.Path, LibraryCatalogStore.OldestUpgradableSchemaVersion, "library.db.previous", items: [new SeedItem("previous", "/previous.mp4")], standalone: true);

        var opened = CatalogOpen.Open(dir.Path);

        Assert.Equal(LibraryCatalogOpenStatus.Opened, opened.Status);
        Assert.Equal(LibraryCatalogStore.SchemaVersion, ReadUserVersion(opened.Session!.DatabasePath));
        Assert.False(File.Exists(Path.Combine(dir.Path, "library.db.previous")));
        Assert.Equal(3, opened.Snapshot()!.Items.Count);
    }

    [Fact]
    public void Open_DamagedCatalogWithASchema2Previous_PutsThePreviousBackAndMigratesIt()
    {
        using var dir = new TempDirectory();
        File.WriteAllText(Path.Combine(dir.Path, "library.db"), "not a database");
        CatalogSeed.WriteAtVersion(dir.Path, LibraryCatalogStore.OldestUpgradableSchemaVersion, "library.db.previous", items: [new SeedItem("previous", "/previous.mp4")], standalone: true);

        var opened = CatalogOpen.Open(dir.Path);

        Assert.Equal(LibraryCatalogOpenStatus.Opened, opened.Status);
        Assert.Equal(LibraryCatalogStore.OldestUpgradableSchemaVersion, opened.MigratedFromSchemaVersion);
        Assert.False(File.Exists(Path.Combine(dir.Path, "library.db.previous")));
        Assert.Equal("not a database", File.ReadAllText(Path.Combine(dir.Path, "library.db.refused")));
        Assert.Equal("previous", Assert.Single(opened.Snapshot()!.Items).Id);
    }

    [Fact]
    public void Schema2File_IsAnOlderCatalogWithContent()
    {
        using var dir = new TempDirectory();
        var databasePath = CatalogSeed.WriteAtVersion(dir.Path, LibraryCatalogStore.OldestUpgradableSchemaVersion, "library.db.backup.2026-10-01_10-00-00", items: [new SeedItem("a", "/a.mp4")], standalone: true);
        var before = FolderSnapshot.Take(dir.Path);

        Assert.Equal(LibraryCatalogStore.CatalogFileInspection.Older, LibraryCatalogStore.InspectCatalogFile(databasePath));
        Assert.Equal(LibraryCatalogStore.DatabaseContentRead.HasContent, LibraryCatalogStore.ReadDatabaseContent(databasePath));
        Assert.Equal(before, FolderSnapshot.Take(dir.Path));
    }

    [Fact]
    public void PrepareIncoming_Schema2Export_IsMigratedBeforeItIsPublished()
    {
        using var dir = new TempDirectory();
        using var source = new TempDirectory();
        CatalogSeed.Write(dir.Path, items: [new SeedItem("current", "/clips/current.mp4")]);
        var export = CatalogSeed.WriteAtVersion(source.Path, LibraryCatalogStore.OldestUpgradableSchemaVersion, items: [new SeedItem("import", "/clips/Import.mp4")], standalone: true);
        var exportBytes = File.ReadAllBytes(export);

        LibraryCatalogStore.PrepareIncomingFromFile(dir.Path, export);

        var incoming = Path.Combine(dir.Path, LibraryCatalogStore.IncomingFileName);
        Assert.Equal(exportBytes, File.ReadAllBytes(export));
        Assert.Equal(LibraryCatalogStore.CatalogFileInspection.Usable, LibraryCatalogStore.InspectCatalogFile(incoming));
        Assert.Equal(LibraryCatalogNameSortKey.Compute("Import.mp4"), Assert.Single(ReadKeys(incoming)).Key);
        Assert.False(File.Exists(incoming + "-wal"));

        LibraryCatalogStore.PublishIncoming(dir.Path);
        var opened = CatalogOpen.Open(dir.Path);

        Assert.Equal(LibraryCatalogOpenStatus.Opened, opened.Status);
        Assert.Null(opened.MigratedFromSchemaVersion);
        Assert.Equal("import", Assert.Single(opened.Snapshot()!.Items).Id);
    }

    private static void SeedSchema2(string directory)
    {
        CatalogSeed.WriteSchema2(
            directory,
            sources: [new SeedSource("on", "/media", "On")],
            items:
            [
                new SeedItem("a", "/media/Beta.mp4") { SourceId = "on", PlayCount = 2, Tags = ["Ann"] },
                new SeedItem("b", "/media/alpha.mp4") { SourceId = "on" },
                new SeedItem("c", "/media/ſigma.mp4") { SourceId = "on", Tags = ["Ann", "Bo"] }
            ],
            tags: [new SeedTag("Ann"), new SeedTag("Bo")],
            presets: [new SeedPreset("Night", """{"favoritesOnly":true}""")]);
    }

    /// <summary>
    /// A Favorites only preset as <paramref name="schemaVersion"/> stored it: before version 5 with the older
    /// <c>favoritesOnly</c>, and from it with the Favorites and Blacklisted modes.
    /// </summary>
    private static SeedPreset NightPreset(int schemaVersion) => schemaVersion < 5
        ? new SeedPreset("Night", """{"favoritesOnly":true}""")
        : new SeedPreset("Night", """{"favoritesMode":"only","blacklistedMode":"excluded"}""");

    /// <summary>An upgraded catalog has the default profile, Main in the brand orange, which shows every source.</summary>
    private static void AssertOnlyTheDefaultProfile(LibraryCatalogSession session)
    {
        var profile = Assert.Single(session.ReadProfiles());
        Assert.Equal(
            (LibraryCatalogStore.DefaultProfileId, "Main", "#ef7f22", true, (string?)null),
            (profile.Id, profile.Name, profile.Color, profile.FollowsAllSources, profile.DefaultFilterJson));
        Assert.Empty(profile.SourceIds);
    }

    /// <summary>An upgraded catalog keeps its source, which takes videos and photos as before.</summary>
    /// <summary>The seeded source "on", taking every media type and holding any files.</summary>
    private static void AssertSourceOnTheDefaults(LibraryCatalogSession session) =>
        Assert.Equal(
            [
                new LibraryCatalogSource
                {
                    Id = "on", RootPath = "/media", DisplayName = "On", IsEnabled = true, MediaTypes = SourceMediaTypes.All, Contents = SourceContents.Any
                }
            ],
            session.ReadSources());

    private static void AssertUpgradedNightPreset(LibraryCatalogPreset preset)
    {
        Assert.Equal("Night", preset.Name);
        Assert.False(string.IsNullOrEmpty(preset.Id));
        Assert.Equal("""{"favoritesMode":"only","blacklistedMode":"excluded"}""", preset.ContentJson);
    }

    /// <summary>The filter the old-shape presets above held, with its modes written, its tags by id, and the old fields gone.</summary>
    private static void AssertFiltersAsBefore(LibraryCatalogSession session, string filterStateJson, FlagFilterModeValue favorites, FlagFilterModeValue blacklisted)
    {
        Assert.DoesNotContain("favoritesOnly", filterStateJson, StringComparison.Ordinal);
        Assert.DoesNotContain("excludeBlacklisted", filterStateJson, StringComparison.Ordinal);
        using var document = JsonDocument.Parse(filterStateJson);
        Assert.True(LibraryListFilterParser.TryParse(document.RootElement, out var filter, out var error), error);
        Assert.Equal((favorites, blacklisted), (filter!.FavoritesMode, filter.BlacklistedMode));
        Assert.True(filter.OnlyNeverPlayed);
        Assert.Equal(AudioFilterModeValue.WithAudioOnly, filter.AudioFilter);
        Assert.Equal(TimeSpan.FromSeconds(90), filter.MinDuration);
        Assert.Null(filter.MaxDuration);
        Assert.Equal([session.TagId("Ann")], filter.IncludedTagIds);
        Assert.Equal([session.TagId("Bob")], filter.ExcludedTagIds);
        Assert.Equal(TagMatchModeValue.Or, Assert.Single(filter.CategoryLocalMatchModes!, pair => pair.Key == "people").Value);
        Assert.Null(filter.GlobalMatchMode);
        Assert.True(filter.OnlyKnownDuration);
        Assert.False(filter.OnlyKnownLoudness);
        Assert.Equal(MediaTypeFilterValue.VideosOnly, filter.MediaTypeFilter);
        Assert.Equal(["s1"], filter.IncludedSourceIds);
    }

    private static List<string> DescribeNewCatalog()
    {
        using var created = new TempDirectory();
        var opened = CatalogOpen.Open(created.Path);
        return CatalogSeedTests.DescribeSchema(opened.Session!.DatabasePath);
    }

    /// <summary>A schema version 13 catalog with a source and a tagged, played item.</summary>
    private static void SeedSchema13(string directory) =>
        CatalogSeed.WriteSchemaVersion(
            directory,
            13,
            sources: [new SeedSource("on", "/media", "On")],
            items: [new SeedItem("a", "/media/a.mp4") { SourceId = "on", PlayCount = 2, Tags = ["Ann"] }],
            tags: [new SeedTag("Ann")]);

    /// <summary>The library's backups in the data folder's backups folder, or none when it has no such folder.</summary>
    private static string[] BackupPaths(string directory)
    {
        var backups = Path.Combine(directory, "backups");
        return Directory.Exists(backups) ? Directory.GetFiles(backups, LibraryCatalogStore.BackupFilePrefix + "*") : [];
    }

    private static int ReadUserVersion(string databasePath) =>
        Convert.ToInt32(Scalar(databasePath, "PRAGMA user_version;"));

    private static string? ReadMeta(string databasePath, string key) =>
        Scalar(databasePath, $"SELECT value FROM catalog_meta WHERE key = '{key}';") as string;

    private static List<string> ReadItemColumns(string databasePath) =>
        ReadStrings(databasePath, "SELECT name FROM pragma_table_info('items');");

    private static List<string> ReadIndexNames(string databasePath) =>
        ReadStrings(databasePath, "SELECT name FROM sqlite_master WHERE type = 'index';");

    private static string Hex(string name) => Convert.ToHexString(LibraryCatalogNameSortKey.Compute(name));

    private static List<(string FileName, byte[]? Key)> ReadKeys(string databasePath)
    {
        using var connection = OpenReadOnly(databasePath);
        using var command = connection.CreateCommand();
        command.CommandText = "SELECT file_name, name_sort_key FROM items ORDER BY position;";
        using var reader = command.ExecuteReader();
        var keys = new List<(string, byte[]?)>();
        while (reader.Read())
        {
            keys.Add((reader.GetString(0), reader.IsDBNull(1) ? null : (byte[])reader.GetValue(1)));
        }

        return keys;
    }

    private static List<object?[]> ReadRows(string databasePath, string sql)
    {
        using var connection = OpenReadOnly(databasePath);
        using var command = connection.CreateCommand();
        command.CommandText = sql;
        using var reader = command.ExecuteReader();
        var rows = new List<object?[]>();
        while (reader.Read())
        {
            var row = new object?[reader.FieldCount];
            for (var i = 0; i < reader.FieldCount; i++)
            {
                row[i] = reader.IsDBNull(i) ? null : Convert.ToString(reader.GetValue(i), System.Globalization.CultureInfo.InvariantCulture);
            }

            rows.Add(row);
        }

        return rows;
    }

    private static List<string> ReadStrings(string databasePath, string sql)
    {
        using var connection = OpenReadOnly(databasePath);
        using var command = connection.CreateCommand();
        command.CommandText = sql;
        using var reader = command.ExecuteReader();
        var values = new List<string>();
        while (reader.Read())
        {
            values.Add(reader.GetString(0));
        }

        return values;
    }

    /// <summary>That the JSON holds the same values as <paramref name="expected"/>, whatever the order of its keys.</summary>
    private static void AssertJson(string expected, string actual) =>
        Assert.True(System.Text.Json.Nodes.JsonNode.DeepEquals(Sorted(expected), Sorted(actual)), actual);

    private static System.Text.Json.Nodes.JsonNode? Sorted(string json)
    {
        static System.Text.Json.Nodes.JsonNode? Sort(System.Text.Json.Nodes.JsonNode? node) => node switch
        {
            System.Text.Json.Nodes.JsonObject value => new System.Text.Json.Nodes.JsonObject(
                value.OrderBy(pair => pair.Key, StringComparer.Ordinal).Select(pair => KeyValuePair.Create(pair.Key, Sort(pair.Value)))),
            System.Text.Json.Nodes.JsonArray array => new System.Text.Json.Nodes.JsonArray([.. array.Select(Sort)]),
            _ => node?.DeepClone()
        };

        return Sort(System.Text.Json.Nodes.JsonNode.Parse(json));
    }

    private static object? Scalar(string databasePath, string sql)
    {
        using var connection = OpenReadOnly(databasePath);
        using var command = connection.CreateCommand();
        command.CommandText = sql;
        return command.ExecuteScalar();
    }

    private static SqliteConnection OpenReadOnly(string databasePath)
    {
        var connection = new SqliteConnection(new SqliteConnectionStringBuilder
        {
            DataSource = databasePath,
            Mode = SqliteOpenMode.ReadOnly,
            Pooling = false
        }.ToString());
        connection.Open();
        return connection;
    }
}
