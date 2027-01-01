using Microsoft.Data.Sqlite;
using ReelRoulette.Core.Library;
using ReelRoulette.Core.Playback;
using ReelRoulette.Core.Randomization;
using Xunit;

namespace ReelRoulette.Core.Tests;

public sealed class LibraryCatalogSessionTests
{
    [Fact]
    public void ASession_KeepsTheCatalogOpenBetweenCalls_AndDisposingIt_LeavesOnlyTheDatabaseWithEveryWrite()
    {
        using var dir = new TempDirectory();
        var session = CatalogOpen.Open(dir.Path).Session!;
        Assert.True(session.InsertSource("source-1", "/clips", "Clips", true));

        // SQLite deletes the log as the last connection closes, so a log that stays means one is still open.
        var log = new FileInfo(session.DatabasePath + "-wal");
        Assert.True(log.Exists);
        Assert.True(log.Length > 0);

        session.Dispose();

        Assert.Equal(["library.db"], Directory.GetFiles(dir.Path).Select(Path.GetFileName));
        Assert.Equal("source-1", Assert.Single(LibraryCatalogStore.Read(session.DatabasePath).Sources).Id);
    }

    [Fact]
    public void ASessionHeldOpen_KeepsItsLogSmall_OverManyWrites()
    {
        using var dir = new TempDirectory();
        var session = CatalogOpen.Open(dir.Path).Session!;
        Assert.True(session.InsertSource("source-1", "/clips", "Clips", true));

        long written = 0;
        long largest = 0;
        for (var write = 0; write < 1500; write++)
        {
            Assert.True(session.SetSourceEnabled("source-1", write % 2 != 0));
            // Each write adds at least the source's page and the revision's.
            written += 2 * 4096;
            largest = Math.Max(largest, new FileInfo(session.DatabasePath + "-wal").Length);
        }

        // SQLite copies the log into the database every 1,000 pages, about 4 MiB, and then starts it over.
        Assert.InRange(largest, 1, 5L << 20);
        Assert.True(written > 2 * largest);
    }

    [Fact]
    public void HoldingACatalogThatIsGone_Throws_AndCreatesNone()
    {
        using var dir = new TempDirectory();
        var session = CatalogOpen.Open(dir.Path).Session!;
        session.ReleaseDatabase();
        File.Delete(session.DatabasePath);

        Assert.Throws<SqliteException>(session.HoldDatabase);

        Assert.False(File.Exists(session.DatabasePath));
    }

    [Fact]
    public void FavoriteAndProbeUpdates_OnTwoConnections_BothRemain()
    {
        using var dir = new TempDirectory();
        var opened = CatalogOpen.Open(dir.Path);
        var first = opened.Session!;
        Assert.True(first.InsertItem(new LibraryCatalogItem
        {
            Id = "item-1",
            FullPath = "/clips/a.mp4",
            FileName = "a.mp4",
            IsBlacklisted = true
        }));

        var second = CatalogOpen.Session(first.DatabasePath);
        Assert.True(Assert.Single(first.SetItemsFlag(["item-1"], CatalogItemFlag.Favorite, true)).Changed);
        // A first result replaces none.
        Assert.False(second.SetVideoProbe(
            "item-1",
            new VideoProbe { Format = "mov,mp4,m4a,3gp,3g2,mj2", DurationSeconds = 90.5 },
            new FileStamp(1000, new DateTime(2026, 1, 2, 3, 4, 5, DateTimeKind.Utc))));

        var item = Assert.Single(LibraryCatalogStore.Read(first.DatabasePath).Items);
        Assert.True(item.IsFavorite);
        Assert.False(item.IsBlacklisted);
        Assert.Equal(TimeSpan.FromSeconds(90.5).Ticks, item.DurationTicks);
    }

    [Fact]
    public void TagUpdate_SurvivesLaterSourceEnabledUpdate()
    {
        using var dir = new TempDirectory();
        var session = CatalogOpen.Open(dir.Path).Session!;
        Assert.True(session.InsertSource("source-1", "/clips", "Clips", false));
        Assert.True(session.InsertItem(new LibraryCatalogItem
        {
            Id = "item-1",
            SourceId = "source-1",
            FullPath = "/clips/a.mp4",
            FileName = "a.mp4"
        }));
        var cafe = session.TagIds(["Café"]);
        Assert.True(session.ApplyItemTagEdits(["item-1"], cafe, []));

        var other = CatalogOpen.Session(session.DatabasePath);
        Assert.True(other.SetSourceEnabled("source-1", true));

        var catalog = LibraryCatalogStore.Read(session.DatabasePath);
        Assert.Equal(cafe, Assert.Single(catalog.Items).TagIds);
        Assert.True(Assert.Single(catalog.Sources).IsEnabled);
    }

    [Fact]
    public void ToItemJson_UsesIntegerEnumsAndHourDuration_OmitsThumbnails()
    {
        using var dir = new TempDirectory();
        var session = CatalogOpen.Open(dir.Path).Session!;
        Assert.True(session.InsertItem(new LibraryCatalogItem
        {
            Id = "item-1",
            FullPath = "/clips/a.mp4",
            FileName = "a.mp4",
            DurationTicks = TimeSpan.FromSeconds(90.5).Ticks,
            MediaType = 1,
            FingerprintStatus = 2,
            LoudnessError = "decode failed"
        }));

        var stored = Assert.Single(LibraryCatalogStore.Read(session.DatabasePath).Items);
        var item = LibraryCatalogSession.ToItemJson(stored);
        var json = item.ToJsonString();

        Assert.Equal(1, item["mediaType"]!.GetValue<int>());
        Assert.Equal(2, item["fingerprintStatus"]!.GetValue<int>());
        Assert.Equal("00:01:30", item["duration"]!.GetValue<string>());
        Assert.Equal("decode failed", item["loudnessError"]!.GetValue<string>());
        Assert.DoesNotContain("thumbnailWidth", json, StringComparison.Ordinal);
        Assert.DoesNotContain("thumbnailHeight", json, StringComparison.Ordinal);
        Assert.DoesNotContain("hasThumbnail", json, StringComparison.Ordinal);
    }

    [Fact]
    public void InsertItem_KeepsEachTagIdOnce_AndLeavesOutAnIdNoTagHas_SoLaterRemoveMatches()
    {
        using var dir = new TempDirectory();
        var session = CatalogOpen.Open(dir.Path).Session!;
        var tagIds = session.TagIds(["Café", "Night"]);
        Assert.True(session.InsertItem(new LibraryCatalogItem
        {
            Id = "item-1",
            FullPath = "/clips/a.mp4",
            FileName = "a.mp4",
            TagIds = [tagIds[0], "missing", tagIds[0], tagIds[1]]
        }));

        Assert.Equal(tagIds, Assert.Single(LibraryCatalogStore.Read(session.DatabasePath).Items).TagIds);

        Assert.True(session.ApplyItemTagEdits(["item-1"], [], [tagIds[0]]));
        Assert.Equal([tagIds[1]], Assert.Single(LibraryCatalogStore.Read(session.DatabasePath).Items).TagIds);
    }

    [Fact]
    public void UpdateTag_OntoAnotherTagsName_MergesIntoThatTag_AndItsItems()
    {
        using var dir = new TempDirectory();
        var session = CatalogOpen.Open(dir.Path).Session!;
        Assert.True(session.CreateTag("foo-id", "foo", "alpha"));
        Assert.True(session.CreateTag("bar-id", "bar", "alpha"));
        Assert.True(session.InsertItem(new LibraryCatalogItem
        {
            Id = "only-foo",
            FullPath = "/clips/foo.mp4",
            FileName = "foo.mp4",
            TagIds = ["foo-id"]
        }));
        Assert.True(session.InsertItem(new LibraryCatalogItem
        {
            Id = "only-bar",
            FullPath = "/clips/bar.mp4",
            FileName = "bar.mp4",
            TagIds = ["bar-id"]
        }));
        Assert.True(session.InsertItem(new LibraryCatalogItem
        {
            Id = "both",
            FullPath = "/clips/both.mp4",
            FileName = "both.mp4",
            TagIds = ["foo-id", "bar-id"]
        }));

        Assert.True(session.UpdateTag("foo-id", "Bar", null, out _));

        // The tag merged into keeps its id and its category, and takes the name as typed.
        var catalog = LibraryCatalogStore.Read(session.DatabasePath);
        var tag = Assert.Single(catalog.Tags);
        Assert.Equal(("bar-id", "Bar", "alpha"), (tag.Id, tag.Name, tag.CategoryId));
        var items = catalog.Items.ToDictionary(item => item.Id);
        Assert.Equal(["bar-id"], items["only-foo"].TagIds);
        Assert.Equal(["bar-id"], items["only-bar"].TagIds);
        Assert.Equal(["bar-id"], items["both"].TagIds);
    }

    [Fact]
    public void ApplyItemTagEdits_LeavesOutAnAddIdNoTagHas_AndCreatesNoTag()
    {
        using var dir = new TempDirectory();
        var session = CatalogOpen.Open(dir.Path).Session!;
        Assert.True(session.CreateTag("cafe-id", "Café", "beta"));
        Assert.True(session.InsertItem(new LibraryCatalogItem
        {
            Id = "item-1",
            FullPath = "/clips/a.mp4",
            FileName = "a.mp4"
        }));

        Assert.True(session.ApplyItemTagEdits(["item-1"], ["missing", "cafe-id"], []));

        var catalog = LibraryCatalogStore.Read(session.DatabasePath);
        Assert.Equal(["cafe-id"], Assert.Single(catalog.Items).TagIds);
        var tag = Assert.Single(catalog.Tags);
        Assert.Equal(("cafe-id", "Café", "beta"), (tag.Id, tag.Name, tag.CategoryId));

        // Only an id no tag has changes nothing, though the item is still found.
        var revision = session.Revision;
        Assert.False(session.ApplyItemTagEdits(["item-1"], ["missing"], [], out var resolved, out var changedCount));
        Assert.Equal(["item-1"], resolved);
        Assert.Equal(0, changedCount);
        Assert.Equal(revision, session.Revision);
        Assert.Single(LibraryCatalogStore.Read(session.DatabasePath).Tags);
    }

    [Fact]
    public void ApplyItemTagEdits_WhenItemAlreadyHasTag_ChangesNothing_AndStillResolvesTheItem()
    {
        using var dir = new TempDirectory();
        var session = CatalogOpen.Open(dir.Path).Session!;
        var cafe = session.TagIds(["Café"]);
        Assert.True(session.InsertItem(new LibraryCatalogItem
        {
            Id = "item-1",
            FullPath = "/clips/a.mp4",
            FileName = "a.mp4",
            TagIds = cafe
        }));
        var revision = session.Revision;

        Assert.False(session.ApplyItemTagEdits(["item-1"], cafe, [], out var resolved, out var changedCount));

        Assert.Equal(["item-1"], resolved);
        Assert.Equal(0, changedCount);
        Assert.Equal(cafe, Assert.Single(LibraryCatalogStore.Read(session.DatabasePath).Items).TagIds);
        Assert.Equal(revision, session.Revision);
    }

    [Fact]
    public void CreateTag_WithAnIdOrANameAnotherTagInItsCategoryHas_IgnoringCase_ChangesNothing()
    {
        using var dir = new TempDirectory();
        var session = CatalogOpen.Open(dir.Path).Session!;
        Assert.True(session.CreateTag("foo-id", "Foo", "beta"));
        var revision = session.Revision;

        Assert.False(session.CreateTag("other-id", "foo", "beta"));
        Assert.False(session.CreateTag("other-id", " FOO ", "BETA"));
        Assert.False(session.CreateTag("foo-id", "Bar", "beta"));

        var tag = Assert.Single(LibraryCatalogStore.Read(session.DatabasePath).Tags);
        Assert.Equal(("foo-id", "Foo", "beta"), (tag.Id, tag.Name, tag.CategoryId));
        Assert.Equal(revision, session.Revision);
    }

    [Fact]
    public void CreateTag_BlankCategory_StoresUncategorized()
    {
        using var dir = new TempDirectory();
        var session = CatalogOpen.Open(dir.Path).Session!;

        Assert.True(session.CreateTag("foo-id", "foo", "  "));
        Assert.True(session.CreateTag("bar-id", "bar", null));

        Assert.All(LibraryCatalogStore.Read(session.DatabasePath).Tags, tag => Assert.Equal("uncategorized", tag.CategoryId));
    }

    [Fact]
    public void InsertItem_MissingFingerprintVersion_StoresOne()
    {
        using var dir = new TempDirectory();
        var session = CatalogOpen.Open(dir.Path).Session!;

        Assert.True(session.InsertItem(new LibraryCatalogItem
        {
            Id = "item-1",
            FullPath = "/clips/a.mp4",
            FileName = "a.mp4"
        }));

        var item = Assert.Single(LibraryCatalogStore.Read(session.DatabasePath).Items);
        Assert.Equal(1, item.FingerprintVersion);
        Assert.Equal(1, LibraryCatalogSession.ToItemJson(item)["fingerprintVersion"]!.GetValue<int>());
    }

    [Fact]
    public void InsertItem_StoresLocalTimestampsAsUtc()
    {
        using var dir = new TempDirectory();
        var session = CatalogOpen.Open(dir.Path).Session!;
        var local = new DateTime(2024, 6, 15, 12, 0, 0, DateTimeKind.Local);
        var expected = local.ToUniversalTime().Ticks;

        Assert.True(session.InsertItem(new LibraryCatalogItem
        {
            Id = "item-1",
            FullPath = "/clips/a.mp4",
            FileName = "a.mp4",
            LastPlayedUtc = local,
            LastWriteTimeUtc = local,
            FingerprintLastUtc = local
        }));

        var item = Assert.Single(LibraryCatalogStore.Read(session.DatabasePath).Items);
        Assert.Equal(expected, item.LastPlayedUtc?.Ticks);
        Assert.Equal(expected, item.LastWriteTimeUtc?.Ticks);
        Assert.Equal(expected, item.FingerprintLastUtc?.Ticks);
    }

    [Fact]
    public void Revision_IncrementsOnlyWhenATransactionCommits()
    {
        using var dir = new TempDirectory();
        var session = CatalogOpen.Open(dir.Path).Session!;
        Assert.Equal(0, session.Revision);

        Assert.Empty(session.SetItemsFlag(["missing"], CatalogItemFlag.Favorite, true));
        Assert.Equal(0, session.Revision);

        Assert.True(session.InsertItem(new LibraryCatalogItem
        {
            Id = "item-1",
            FullPath = "/clips/a.mp4",
            FileName = "a.mp4"
        }));
        Assert.Equal(1, session.Revision);

        Assert.Equal(1, session.Revision);

        Assert.True(session.SetLoudness("item-1", false, null, null, "no audio stream", LibraryCatalogStore.LoudnessAnalysisVersion));
        Assert.Equal(2, session.Revision);
        Assert.Equal("no audio stream", Assert.Single(LibraryCatalogStore.Read(session.DatabasePath).Items).LoudnessError);
    }

    [Fact]
    public void TagEdits_PersistById_WithoutBuildingTheCatalogDocument()
    {
        using var dir = new TempDirectory();
        var session = CatalogOpen.Open(dir.Path).Session!;
        Assert.True(session.InsertItem(new LibraryCatalogItem
        {
            Id = "item-1",
            FullPath = "/clips/one.mp4",
            FileName = "one.mp4"
        }));
        Assert.True(session.InsertItem(new LibraryCatalogItem
        {
            Id = "item-2",
            FullPath = "/clips/two.mp4",
            FileName = "two.mp4"
        }));
        Assert.True(session.UpsertCategory("people", "People", 1));
        Assert.True(session.CreateTag("old-id", "Old", "people"));
        Assert.True(session.CreateTag("new-id", "New", "people"));

        Assert.True(session.ApplyItemTagEdits(["item-1", "ITEM-2"], ["new-id"], ["old-id"]));
        Assert.True(session.UpdateTag("new-id", "Fresh", "people", out _));
        Assert.True(session.DeleteTag("new-id"));
        Assert.True(session.CreateTag("auto-id", "Auto", "people"));
        var applied = session.ApplyAutoTagAssignments(
        [
            new CatalogAutoTagAssignment { TagId = "auto-id", ItemIds = ["item-1"] }
        ]);

        Assert.Equal(["item-1"], Assert.Single(applied.Applied).ChangedItemIds);
        Assert.Equal(["auto-id"], session.ReadListedItem("item-1")!.TagIds);
    }

    [Fact]
    public void UpdateAndDelete_AnswerWhetherTheCatalogHadTheTag_AndAMergeTheIdItMergedInto()
    {
        using var dir = new TempDirectory();
        var session = CatalogOpen.Open(dir.Path).Session!;
        Assert.True(session.CreateTag("night-id", "Night", null));
        Assert.True(session.CreateTag("day-id", "Day", null));
        Assert.True(session.InsertItem(new LibraryCatalogItem
        {
            Id = "kept",
            FullPath = "/clips/kept.mp4",
            FileName = "kept.mp4",
            TagIds = ["night-id"]
        }));
        Assert.True(session.InsertItem(new LibraryCatalogItem
        {
            Id = "other",
            FullPath = "/clips/other.mp4",
            FileName = "other.mp4",
            TagIds = ["day-id"]
        }));

        // A change of case alone renames the tag, which the item still holds.
        Assert.True(session.UpdateTag("night-id", "night", null, out var recased));
        Assert.Null(recased);
        Assert.Equal(["night"], session.TagNames(session.ReadListedItem("kept")!.TagIds));

        Assert.True(session.UpdateTag("night-id", "Late", null, out var renamed));
        Assert.Null(renamed);
        Assert.False(session.UpdateTag("missing", "Nope", null, out var missingUpdate));
        Assert.Null(missingUpdate);

        // Late takes Day's name, so it merges into Day, which the item holds in its place.
        Assert.True(session.UpdateTag("night-id", "day", null, out var merged));
        Assert.Equal("day-id", merged);
        Assert.Equal(["day-id"], session.ReadListedItem("kept")!.TagIds);

        Assert.True(session.DeleteTag("day-id"));
        Assert.Empty(session.ReadListedItem("kept")!.TagIds);
        Assert.False(session.DeleteTag("missing"));
    }

    [Fact]
    public void UpdateTag_MoveOrRename_WritesNoItemTagRow()
    {
        using var dir = new TempDirectory();
        var session = CatalogOpen.Open(dir.Path).Session!;
        Assert.True(session.CreateTag("night-id", "Night", "mood"));
        Assert.True(session.InsertItem(new LibraryCatalogItem
        {
            Id = "kept",
            FullPath = "/clips/kept.mp4",
            FileName = "kept.mp4",
            TagIds = ["night-id"]
        }));
        // Refuses any write to an item's tag rows.
        using (var connection = new SqliteConnection($"Data Source={Path.Combine(dir.Path, LibraryCatalogStore.DatabaseFileName)};Pooling=False"))
        {
            connection.Open();
            using var command = connection.CreateCommand();
            command.CommandText = """
                CREATE TRIGGER no_item_update BEFORE UPDATE ON item_tags BEGIN SELECT RAISE(ABORT, 'an item row was written'); END;
                CREATE TRIGGER no_item_insert BEFORE INSERT ON item_tags BEGIN SELECT RAISE(ABORT, 'an item row was written'); END;
                CREATE TRIGGER no_item_delete BEFORE DELETE ON item_tags BEGIN SELECT RAISE(ABORT, 'an item row was written'); END;
                """;
            command.ExecuteNonQuery();
        }

        Assert.True(session.UpdateTag("night-id", "Night", "places", out _));
        var moved = Assert.Single(session.ReadTagEditor(null).Tags);
        Assert.Equal(("night-id", "Night", "places"), (moved.Id, moved.Name, moved.CategoryId));

        Assert.True(session.UpdateTag("night-id", "Late", null, out _));
        var renamed = Assert.Single(session.ReadTagEditor(null).Tags);
        Assert.Equal(("night-id", "Late", "places"), (renamed.Id, renamed.Name, renamed.CategoryId));
        Assert.Equal(["night-id"], session.ReadListedItem("kept")!.TagIds);
    }

    [Fact]
    public void ApplyAutoTagAssignments_ReportsChangedItemIdsPerTag_AndLeavesOutAnIdNoTagOrItemHas()
    {
        using var dir = new TempDirectory();
        var session = CatalogOpen.Open(dir.Path).Session!;
        Assert.True(session.InsertItem(new LibraryCatalogItem
        {
            Id = "item-1",
            FullPath = "/clips/one.mp4",
            FileName = "one.mp4"
        }));
        Assert.True(session.InsertItem(new LibraryCatalogItem
        {
            Id = "item-2",
            FullPath = "/clips/two.mp4",
            FileName = "two.mp4"
        }));
        Assert.True(session.CreateTag("cat-id", "Cat", null));
        Assert.True(session.CreateTag("dog-id", "Dog", null));
        Assert.True(session.ApplyItemTagEdits(["item-1"], ["cat-id"], []));

        var applied = session.ApplyAutoTagAssignments(
        [
            new CatalogAutoTagAssignment { TagId = "cat-id", ItemIds = ["item-1", "item-2", "gone"] },
            new CatalogAutoTagAssignment { TagId = "dog-id", ItemIds = ["item-2", "item-2"] },
            new CatalogAutoTagAssignment { TagId = "missing", ItemIds = ["item-1"] }
        ]);

        Assert.Equal(2, applied.Applied.Count);
        var cat = Assert.Single(applied.Applied, row => row.TagId == "cat-id");
        Assert.Equal(["item-2"], cat.ChangedItemIds);
        var dog = Assert.Single(applied.Applied, row => row.TagId == "dog-id");
        Assert.Equal(["item-2"], dog.ChangedItemIds);
        Assert.Equal(["cat-id"], session.ReadListedItem("item-1")!.TagIds);
        Assert.Equal(2, session.ReadTags().Count);
    }

    [Fact]
    public void FavoriteBlacklistAndPlayback_PersistById_WithoutBuildingTheCatalogDocument()
    {
        using var dir = new TempDirectory();
        var session = CatalogOpen.Open(dir.Path).Session!;
        var playedAt = new DateTime(2024, 1, 2, 3, 4, 5, DateTimeKind.Utc);
        Assert.True(session.InsertItem(new LibraryCatalogItem
        {
            Id = "item-a",
            FullPath = "/clips/a.mp4",
            FileName = "a.mp4",
            IsBlacklisted = true
        }));
        Assert.True(session.InsertItem(new LibraryCatalogItem
        {
            Id = "item-b",
            FullPath = "/clips/b.mp4",
            FileName = "b.mp4",
            IsFavorite = true,
            PlayCount = 4,
            LastPlayedUtc = playedAt
        }));
        Assert.True(session.InsertItem(new LibraryCatalogItem
        {
            Id = "item-max",
            FullPath = "/clips/max.mp4",
            FileName = "max.mp4",
            PlayCount = int.MaxValue
        }));
        Assert.True(session.InsertItem(new LibraryCatalogItem
        {
            Id = "item-time",
            FullPath = "/clips/time.mp4",
            FileName = "time.mp4",
            LastPlayedUtc = playedAt
        }));
        Assert.True(session.InsertItem(new LibraryCatalogItem
        {
            Id = "item-clean",
            FullPath = "/clips/clean.mp4",
            FileName = "clean.mp4"
        }));
        var revision = session.Revision;

        Assert.True(Assert.Single(session.SetItemsFlag(["item-a"], CatalogItemFlag.Favorite, true)).Changed);
        var favorited = session.ReadItemState("item-a");
        Assert.NotNull(favorited);
        Assert.True(favorited!.IsFavorite);
        Assert.False(favorited.IsBlacklisted);
        Assert.Equal(revision + 1, session.Revision);
        Assert.Empty(session.SetItemsFlag(["ITEM-A"], CatalogItemFlag.Favorite, true));
        Assert.Empty(session.SetItemsFlag(["missing"], CatalogItemFlag.Favorite, true));
        Assert.Equal(revision + 1, session.Revision);

        Assert.Empty(session.SetItemsFlag(["ITEM-B"], CatalogItemFlag.Blacklist, true));
        Assert.Equal(revision + 1, session.Revision);
        Assert.True(Assert.Single(session.SetItemsFlag(["item-b"], CatalogItemFlag.Blacklist, true)).Changed);
        var blacklisted = session.ReadItemState("item-b");
        Assert.NotNull(blacklisted);
        Assert.True(blacklisted!.IsBlacklisted);
        Assert.False(blacklisted.IsFavorite);
        Assert.Equal(4, blacklisted.PlayCount);
        Assert.True(Assert.Single(session.SetItemsFlag(["item-b"], CatalogItemFlag.Blacklist, false)).Changed);
        var blacklistCleared = session.ReadItemState("item-b");
        Assert.False(blacklistCleared!.IsBlacklisted);
        Assert.False(blacklistCleared.IsFavorite);
        Assert.False(Assert.Single(session.SetItemsFlag(["item-a"], CatalogItemFlag.Blacklist, false)).Changed);
        Assert.True(session.ReadItemState("item-a")!.IsFavorite);

        var neverPlayed = session.RecordPlayback("item-a", DateTime.UtcNow);
        Assert.NotNull(neverPlayed);
        Assert.Null(neverPlayed!.PreviousLastPlayedUtc);
        Assert.Equal(1, neverPlayed.PlayCount);
        var beforePlay = DateTime.UtcNow;
        var firstPlay = session.RecordPlayback("item-b", DateTime.UtcNow);
        var afterPlay = DateTime.UtcNow;
        Assert.NotNull(firstPlay);
        Assert.Equal("item-b", firstPlay!.Id);
        Assert.Equal("/clips/b.mp4", firstPlay.FullPath);
        Assert.Equal(5, firstPlay.PlayCount);
        Assert.Equal(playedAt, firstPlay.PreviousLastPlayedUtc);
        Assert.NotNull(firstPlay.LastPlayedUtc);
        Assert.InRange(firstPlay.LastPlayedUtc!.Value, beforePlay.AddSeconds(-1), afterPlay.AddSeconds(1));
        var secondPlay = session.RecordPlayback("item-b", DateTime.UtcNow);
        Assert.Equal(6, secondPlay!.PlayCount);
        Assert.Equal(firstPlay.LastPlayedUtc, secondPlay.PreviousLastPlayedUtc);
        Assert.Null(session.RecordPlayback("ITEM-MAX", DateTime.UtcNow));
        var saturated = session.RecordPlayback("item-max", DateTime.UtcNow);
        Assert.NotNull(saturated);
        Assert.Equal(int.MaxValue, saturated!.PlayCount);
        Assert.NotNull(saturated.LastPlayedUtc);
        Assert.Null(session.RecordPlayback("missing", DateTime.UtcNow));

        var revisionBeforeClear = session.Revision;
        Assert.Equal(new CatalogPlaybackStatsClear(0, 0), session.ClearPlaybackStats(["missing"]));
        Assert.Equal(revisionBeforeClear, session.Revision);
        Assert.Equal(6, session.ReadItemState("item-b")!.PlayCount);
        Assert.NotNull(session.ReadItemState("item-time")!.LastPlayedUtc);

        Assert.Equal(new CatalogPlaybackStatsClear(1, 1), session.ClearPlaybackStats(["ITEM-B", "item-b", "missing"]));
        var clearedB = session.ReadItemState("item-b");
        Assert.Equal(0, clearedB!.PlayCount);
        Assert.Null(clearedB.LastPlayedUtc);
        Assert.Equal(int.MaxValue, session.ReadItemState("item-max")!.PlayCount);
        Assert.NotNull(session.ReadItemState("item-time")!.LastPlayedUtc);
        Assert.Equal(0, session.ReadItemState("item-clean")!.PlayCount);

        // No ids clears nothing, even while items have stats; only the explicit call clears them all.
        var revisionBeforeClearAll = session.Revision;
        Assert.Equal(default, session.ClearPlaybackStats([]));
        Assert.Equal(default, session.ClearPlaybackStats(["  "]));
        Assert.Equal(revisionBeforeClearAll, session.Revision);
        Assert.Equal(int.MaxValue, session.ReadItemState("item-max")!.PlayCount);

        // Every item counts, and the three with stats change.
        Assert.Equal(new CatalogPlaybackStatsClear(5, 3), session.ClearAllPlaybackStats());
        Assert.Equal(0, session.ReadItemState("item-max")!.PlayCount);
        Assert.Null(session.ReadItemState("item-max")!.LastPlayedUtc);
        Assert.Equal(0, session.ReadItemState("item-time")!.PlayCount);
        Assert.Null(session.ReadItemState("item-time")!.LastPlayedUtc);
        Assert.True(session.ReadItemState("item-a")!.IsFavorite);
        Assert.Equal(0, session.ReadItemState("item-clean")!.PlayCount);

        var revisionAfterClear = session.Revision;
        Assert.Equal(new CatalogPlaybackStatsClear(5, 0), session.ClearAllPlaybackStats());
        Assert.Equal(revisionAfterClear, session.Revision);
    }

    [Fact]
    public void ClearPlaybackStats_PastOneChunkOfIds_ClearsEveryChunk_ThoughTheLastHasNothingToClear()
    {
        using var dir = new TempDirectory();
        // The first 500 ids, one chunk, have stats; the 501st, in a chunk of its own, has none.
        var ids = Enumerable.Range(0, 501).Select(index => $"item-{index:D3}").ToList();
        CatalogSeed.Write(
            dir.Path,
            items: ids.Select((id, index) => new SeedItem(id, $"/media/{id}.mp4") { PlayCount = index < 500 ? 1 : 0 }));
        var session = CatalogOpen.Open(dir.Path).Session!;

        Assert.Equal(new CatalogPlaybackStatsClear(501, 500), session.ClearPlaybackStats(ids));
        Assert.All(ids, id => Assert.Equal(0, session.ReadItemState(id)!.PlayCount));
    }

    [Fact]
    public void RecordPlayback_AddsOneHistoryRowPerPlay_AtItsTime()
    {
        using var dir = new TempDirectory();
        CatalogSeed.Write(dir.Path, items: [new SeedItem("a", "/media/a.mp4"), new SeedItem("b", "/media/b.mp4")]);
        var session = CatalogOpen.Open(dir.Path).Session!;
        var firstUtc = new DateTime(2026, 12, 13, 20, 0, 0, DateTimeKind.Utc);
        var secondUtc = firstUtc.AddHours(1);

        var first = session.RecordPlayback("a", firstUtc)!;
        var second = session.RecordPlayback("a", secondUtc)!;
        session.RecordPlayback("b", secondUtc);

        Assert.Equal(2, second.PlayCount);
        Assert.Equal(firstUtc, first.LastPlayedUtc);
        Assert.Equal(firstUtc, second.PreviousLastPlayedUtc);
        Assert.Equal(secondUtc, second.LastPlayedUtc);
        Assert.Equal(
            ["a at 2026-12-13T20:00:00.0000000Z", "a at 2026-12-13T21:00:00.0000000Z", "b at 2026-12-13T21:00:00.0000000Z"],
            CatalogSeed.ReadPlaybackHistory(session.DatabasePath));
    }

    [Fact]
    public void RecordPlayback_WithAPastTime_CountsOnePlay_AndWritesItsRowAtThatTime()
    {
        using var dir = new TempDirectory();
        CatalogSeed.Write(dir.Path, items: [new SeedItem("a", "/media/a.mp4")]);
        var session = CatalogOpen.Open(dir.Path).Session!;
        var playedUtc = new DateTime(2024, 5, 2, 21, 0, 0, DateTimeKind.Utc);
        var revision = session.Revision;

        var played = session.RecordPlayback("a", playedUtc)!;

        Assert.Equal(1, played.PlayCount);
        Assert.Equal(playedUtc, played.LastPlayedUtc);
        Assert.Null(played.PreviousLastPlayedUtc);
        Assert.Equal(revision + 1, session.Revision);
        Assert.Equal(playedUtc, session.ReadItemState("a")!.LastPlayedUtc);
        Assert.Equal(["a at 2024-05-02T21:00:00.0000000Z"], CatalogSeed.ReadPlaybackHistory(session.DatabasePath));
    }

    [Fact]
    public void RecordPlayback_WithATimeOlderThanLastPlayed_KeepsLastPlayed_AndALaterOneMovesIt()
    {
        using var dir = new TempDirectory();
        var kept = new DateTime(2025, 1, 1, 12, 0, 0, DateTimeKind.Utc);
        CatalogSeed.Write(dir.Path, items: [new SeedItem("a", "/media/a.mp4") { PlayCount = 3, LastPlayedUtc = kept }]);
        var session = CatalogOpen.Open(dir.Path).Session!;
        var older = new DateTime(2024, 5, 2, 21, 0, 0, DateTimeKind.Utc);
        var later = new DateTime(2025, 6, 1, 8, 30, 0, DateTimeKind.Utc);

        var olderPlay = session.RecordPlayback("a", older)!;

        Assert.Equal(4, olderPlay.PlayCount);
        Assert.Equal(kept, olderPlay.LastPlayedUtc);
        Assert.Equal(kept, olderPlay.PreviousLastPlayedUtc);
        Assert.Equal(kept, session.ReadItemState("a")!.LastPlayedUtc);

        var laterPlay = session.RecordPlayback("a", later)!;

        Assert.Equal(5, laterPlay.PlayCount);
        Assert.Equal(later, laterPlay.LastPlayedUtc);
        Assert.Equal(kept, laterPlay.PreviousLastPlayedUtc);
        Assert.Equal(later, session.ReadItemState("a")!.LastPlayedUtc);
        // The plays counted before the history was kept have no rows.
        Assert.Equal(
            ["a at 2024-05-02T21:00:00.0000000Z", "a at 2025-06-01T08:30:00.0000000Z"],
            CatalogSeed.ReadPlaybackHistory(session.DatabasePath));
    }

    [Fact]
    public void ClearPlaybackStats_DeletesTheNamedItemsHistory_AndClearingEveryItemsDeletesEveryRow()
    {
        using var dir = new TempDirectory();
        CatalogSeed.Write(dir.Path, items: [new SeedItem("a", "/media/a.mp4"), new SeedItem("b", "/media/b.mp4"), new SeedItem("c", "/media/c.mp4")]);
        var session = CatalogOpen.Open(dir.Path).Session!;
        var playedUtc = new DateTime(2024, 5, 2, 21, 0, 0, DateTimeKind.Utc);
        foreach (var id in new[] { "a", "a", "b", "c" })
        {
            session.RecordPlayback(id, playedUtc);
        }

        Assert.Equal(new CatalogPlaybackStatsClear(1, 1), session.ClearPlaybackStats(["a"]));

        Assert.Equal(
            ["b at 2024-05-02T21:00:00.0000000Z", "c at 2024-05-02T21:00:00.0000000Z"],
            CatalogSeed.ReadPlaybackHistory(session.DatabasePath));

        Assert.Equal(new CatalogPlaybackStatsClear(3, 2), session.ClearAllPlaybackStats());

        Assert.Empty(CatalogSeed.ReadPlaybackHistory(session.DatabasePath));
    }

    [Fact]
    public void DeleteItemsAndRemoveSource_DeleteTheItemsHistory_AndKeepTheRest()
    {
        using var dir = new TempDirectory();
        CatalogSeed.Write(
            dir.Path,
            sources: [new SeedSource("gone", "/gone"), new SeedSource("kept", "/kept")],
            items:
            [
                new SeedItem("deleted", "/kept/deleted.mp4") { SourceId = "kept" },
                new SeedItem("kept-1", "/kept/kept.mp4") { SourceId = "kept" },
                new SeedItem("gone-1", "/gone/gone.mp4") { SourceId = "gone" }
            ]);
        var session = CatalogOpen.Open(dir.Path).Session!;
        var playedUtc = new DateTime(2024, 5, 2, 21, 0, 0, DateTimeKind.Utc);
        foreach (var id in new[] { "deleted", "kept-1", "gone-1" })
        {
            session.RecordPlayback(id, playedUtc);
        }

        Assert.Equal(["deleted"], session.DeleteItems(["deleted"]));
        Assert.NotNull(session.RemoveSource("gone"));

        Assert.Equal(["kept-1 at 2024-05-02T21:00:00.0000000Z"], CatalogSeed.ReadPlaybackHistory(session.DatabasePath));
    }

    [Fact]
    public void PlaylistEntries_HoldOnlyItemsTheLibraryHas_AndDeletingItemsOrASourceTakesThemOutOfEveryPlaylist()
    {
        using var dir = new TempDirectory();
        CatalogSeed.Write(
            dir.Path,
            sources: [new SeedSource("gone", "/gone"), new SeedSource("kept", "/kept")],
            items:
            [
                new SeedItem("deleted", "/kept/deleted.mp4") { SourceId = "kept" },
                new SeedItem("deleted-too", "/kept/deleted-too.mp4") { SourceId = "kept" },
                new SeedItem("kept-1", "/kept/kept-1.mp4") { SourceId = "kept" },
                new SeedItem("kept-2", "/kept/kept-2.mp4") { SourceId = "kept" },
                new SeedItem("gone-1", "/gone/gone.mp4") { SourceId = "gone" }
            ]);
        var session = CatalogOpen.Open(dir.Path).Session!;
        session.CreatePlaylist("road", "Road", null, ["kept-2", "deleted", "gone-1", "unknown", "kept-1", "deleted-too", "KEPT-2", "kept-2"]);
        session.CreatePlaylist("trip", "Trip", null, ["deleted", "gone-1"]);
        Assert.Equal(["road: kept-2,deleted,gone-1,kept-1,deleted-too,kept-2", "trip: deleted,gone-1"], CatalogSeed.ReadPlaylistEntries(session.DatabasePath));

        Assert.True(session.DeleteItem("deleted"));
        Assert.Equal(["deleted-too"], session.DeleteItems(["deleted-too"]));
        Assert.NotNull(session.RemoveSource("gone"));

        Assert.Equal(["road: kept-2,kept-1,kept-2", "trip: "], CatalogSeed.ReadPlaylistEntries(session.DatabasePath));
        Assert.Equal(["Road kept-2,kept-1,kept-2", "Trip "], session.ReadPlaylists().Select(playlist => $"{playlist.Name} {string.Join(",", playlist.ItemIds)}"));
    }

    [Fact]
    public void SummarizeItems_PastOneChunkOfIds_CountsTheNamedItemsInEachState_EachOnce()
    {
        using var dir = new TempDirectory();
        var lastPlayed = new DateTime(2026, 1, 2, 3, 4, 5, DateTimeKind.Utc);

        // 501 ids, so the 501st, a favorite, blacklisted, and played, is in a chunk of its own. Every 7th has a play
        // count alone and every 11th a last played time alone.
        var items = Enumerable.Range(0, 501)
            .Select(index => new SeedItem($"item-{index:D3}", $"/media/item-{index:D3}.mp4")
            {
                IsFavorite = index % 2 == 0,
                IsBlacklisted = index % 5 == 0,
                PlayCount = index % 7 == 0 || index == 500 ? 3 : 0,
                LastPlayedUtc = index % 11 == 0 ? lastPlayed : null
            })
            .ToList();
        items.Add(new SeedItem("not-named", "/media/not-named.mp4") { IsFavorite = true, IsBlacklisted = true, PlayCount = 1 });
        CatalogSeed.Write(dir.Path, items: items);
        var session = CatalogOpen.Open(dir.Path).Session!;

        // A repeated id counts once, and an id in other casing or one no item has isn't counted.
        var named = Enumerable.Range(0, 501).Select(index => $"item-{index:D3}");
        Assert.Equal(
            new CatalogItemSummary(501, 251, 101, 112, 0),
            session.SummarizeItems([.. named, "item-000", "ITEM-001", "missing"]));

        Assert.Equal(new CatalogItemSummary(1, 0, 0, 1, 0), session.SummarizeItems(["item-007"]));
        Assert.Equal(new CatalogItemSummary(1, 0, 0, 1, 0), session.SummarizeItems(["item-011"]));
        Assert.Equal(new CatalogItemSummary(1, 1, 1, 1, 0), session.SummarizeItems(["item-500"]));
        Assert.Equal(new CatalogItemSummary(1, 0, 0, 0, 0), session.SummarizeItems(["item-001"]));
        Assert.Equal(default, session.SummarizeItems(["ITEM-001", "missing"]));
        Assert.Equal(default, session.SummarizeItems([]));
        Assert.Equal(default, session.SummarizeItems(null));
    }

    [Fact]
    public void SummarizeItemsWithDetails_AddsUpTotals_AndSharesEachFieldOnlyWhenEveryItemHasOneValue_AcrossChunks()
    {
        using var dir = new TempDirectory();
        var added = new DateTime(2026, 3, 1, 0, 0, 0, DateTimeKind.Utc);
        var latestPlay = new DateTime(2026, 5, 6, 7, 8, 9, DateTimeKind.Utc);

        // 501 videos, so the last is in a chunk of its own with a photo, which has no duration or audio. They share an
        // added date and a tag. The second chunk's release date and title, which both its items have, differ from the
        // first chunk's, which every item there shares, the title only in letter case, so only comparing each chunk's
        // value exactly finds they differ. Only some have a rating.
        var items = Enumerable.Range(0, 501)
            .Select(index => new SeedItem($"item-{index:D3}", $"/media/item-{index:D3}.mp4")
            {
                Duration = TimeSpan.FromSeconds(10),
                HasAudio = true,
                PlayCount = index == 500 ? 4 : 1,
                LastPlayedUtc = index == 500 ? latestPlay : added,
                DateAddedUtc = added,
                RatingHalfStars = index < 10 ? 7 : null,
                Tags = index % 2 == 0 ? ["Beach", "Sunset"] : ["Beach"],
                Metadata = new ItemMetadata
                {
                    ReleaseDate = index == 500 ? new DateOnly(2020, 6, 1) : new DateOnly(2019, 6, 1),
                    Title = index == 500 ? "rock" : "Rock"
                }
            })
            .ToList();
        items.Add(new SeedItem("photo", "/media/photo.jpg")
        {
            MediaType = 1,
            DateAddedUtc = added,
            Tags = ["Beach"],
            Metadata = new ItemMetadata { ReleaseDate = new DateOnly(2020, 6, 1), Title = "rock" }
        });
        CatalogSeed.Write(dir.Path, items: items);
        var session = CatalogOpen.Open(dir.Path).Session!;
        var named = Enumerable.Range(0, 501).Select(index => $"item-{index:D3}").Append("photo").Append("missing").ToList();

        var (summary, details) = session.SummarizeItemsWithDetails(named);

        Assert.Equal(new CatalogItemSummary(502, 0, 0, 501, 0), summary);
        Assert.Equal((504L, latestPlay, 501, TimeSpan.FromSeconds(5010).Ticks), (details.PlayCount, details.LastPlayedUtc, details.VideoCount, details.DurationTicks));
        Assert.Equal(new CatalogSharedNumber(false, added.Ticks), details.DateAddedUtc);
        // Has audio is shared among the videos; the photo has none.
        Assert.Equal(new CatalogSharedNumber(false, 1), details.HasAudio);
        // The chunks' release dates and titles differ, only some have a rating, and none has a date created.
        Assert.Equal(new CatalogSharedText(true, null), details.ReleaseDate);
        Assert.Equal(new CatalogSharedText(true, null), details.Title);
        Assert.Equal(new CatalogSharedNumber(true, null), details.RatingHalfStars);
        Assert.Equal(new CatalogSharedNumber(false, null), details.DateCreatedUtc);
        // Every item has Beach; Sunset only the even ones.
        Assert.Equal(["Beach"], session.TagNames(details.SharedTagIds));

        var (one, itsDetails) = session.SummarizeItemsWithDetails(["item-500"]);
        Assert.Equal(1, one.Count);
        Assert.Equal((new CatalogSharedText(false, "2020-06-01"), new CatalogSharedText(false, "rock")), (itsDetails.ReleaseDate, itsDetails.Title));
        Assert.Equal(["Beach", "Sunset"], session.TagNames(itsDetails.SharedTagIds).Order(StringComparer.Ordinal));

        var (none, noDetails) = session.SummarizeItemsWithDetails([]);
        Assert.Equal(default, none);
        Assert.Same(CatalogItemDetails.None, noDetails);
    }

    [Fact]
    public void SetRating_StoresChangesAndClearsIt_AndReportsOnlyARealChange()
    {
        using var dir = new TempDirectory();
        var session = CatalogOpen.Open(dir.Path).Session!;
        Assert.True(session.InsertItem(new LibraryCatalogItem
        {
            Id = "item-a",
            FullPath = "/clips/a.mp4",
            FileName = "a.mp4",
            IsFavorite = true
        }));
        Assert.True(session.InsertItem(new LibraryCatalogItem
        {
            Id = "item-rated",
            FullPath = "/clips/rated.mp4",
            FileName = "rated.mp4",
            RatingHalfStars = 4
        }));
        var revision = session.Revision;

        Assert.Equal(4, session.ReadItemState("item-rated")!.RatingHalfStars);
        Assert.True(Assert.Single(session.SetItemsRating(["item-a"], 7)).Changed);
        Assert.Equal(7, session.ReadItemState("item-a")!.RatingHalfStars);
        Assert.Equal(revision + 1, session.Revision);
        Assert.Empty(session.SetItemsRating(["ITEM-A"], 7));
        Assert.Equal(revision + 1, session.Revision);
        Assert.True(Assert.Single(session.SetItemsRating(["item-a"], 10)).Changed);
        Assert.Equal(10, session.ReadListedItem("item-a")!.RatingHalfStars);
        Assert.True(Assert.Single(session.SetItemsRating(["item-a"], null)).Changed);
        Assert.Null(session.ReadItemState("item-a")!.RatingHalfStars);
        Assert.False(Assert.Single(session.SetItemsRating(["item-a"], null)).Changed);
        Assert.Empty(session.SetItemsRating(["missing"], 3));
        Assert.Empty(session.SetItemsRating(["/clips/a.mp4"], 3));

        // A rating is independent of favorite and blacklist.
        Assert.True(Assert.Single(session.SetItemsRating(["item-a"], 1)).Changed);
        var rated = session.ReadItemState("item-a")!;
        Assert.True(rated.IsFavorite);
        Assert.False(rated.IsBlacklisted);
        Assert.True(Assert.Single(session.SetItemsFlag(["item-a"], CatalogItemFlag.Blacklist, true)).Changed);
        Assert.Equal(1, session.ReadItemState("item-a")!.RatingHalfStars);
    }

    [Theory]
    [InlineData(0)]
    [InlineData(11)]
    [InlineData(-2)]
    public void SetItemsRating_RefusesAValueOutsideOneToTenHalfStars(int halfStars)
    {
        using var dir = new TempDirectory();
        var session = CatalogOpen.Open(dir.Path).Session!;
        Assert.True(session.InsertItem(new LibraryCatalogItem
        {
            Id = "item-a",
            FullPath = "/clips/a.mp4",
            FileName = "a.mp4",
            RatingHalfStars = 6
        }));

        Assert.Throws<ArgumentOutOfRangeException>(() => session.SetItemsRating(["item-a"], halfStars));
        Assert.Equal(6, session.ReadItemState("item-a")!.RatingHalfStars);
    }

    [Fact]
    public void ReadLibraryStats_CountsTheRatedItems()
    {
        using var dir = new TempDirectory();
        CatalogSeed.Write(
            dir.Path,
            sources: [new SeedSource("s1", "/media")],
            items:
            [
                new SeedItem("video", "/media/video.mp4") { SourceId = "s1", RatingHalfStars = 9 },
                new SeedItem("photo", "/media/photo.jpg") { SourceId = "s1", MediaType = 1, RatingHalfStars = 1 },
                new SeedItem("unrated", "/media/unrated.mp4") { SourceId = "s1" }
            ]);
        var session = CatalogOpen.Open(dir.Path).Session!;

        Assert.Equal(2, session.ReadLibraryStats().Global.Rated);
        Assert.True(Assert.Single(session.SetItemsRating(["unrated"], 5)).Changed);
        Assert.Equal(3, session.ReadLibraryStats().Global.Rated);
        Assert.True(Assert.Single(session.SetItemsRating(["video"], null)).Changed);
        Assert.Equal(2, session.ReadLibraryStats().Global.Rated);
    }

    [Fact]
    public void ItemLookups_FindNoItemByItsFullPath()
    {
        using var dir = new TempDirectory();
        var session = CatalogOpen.Open(dir.Path).Session!;
        const string path = "/clips/one.mp4";
        var night = session.TagIds(["Night"]);
        Assert.True(session.InsertItem(new LibraryCatalogItem
        {
            Id = "item-1",
            FullPath = path,
            FileName = "one.mp4",
            PlayCount = 2,
            TagIds = night
        }));
        var revision = session.Revision;

        Assert.Null(session.ReadListedItem(path));
        Assert.Null(session.ReadItemState(path));
        Assert.Null(session.ReadPlaybackItem(path));
        var tagRead = session.ReadTagEditor([path]);
        Assert.Equal(0, tagRead.ItemCount);
        Assert.Empty(tagRead.TagCounts);
        Assert.Empty(session.SetItemsFlag([path], CatalogItemFlag.Favorite, true));
        Assert.Empty(session.SetItemsFlag([path], CatalogItemFlag.Blacklist, true));
        Assert.Null(session.RecordPlayback(path, DateTime.UtcNow));
        Assert.Equal(new CatalogPlaybackStatsClear(0, 0), session.ClearPlaybackStats([path]));
        Assert.False(session.ApplyItemTagEdits([path], [], night, out var resolved, out _));
        Assert.Empty(resolved);

        Assert.Equal(revision, session.Revision);
        var item = session.ReadListedItem("item-1")!;
        Assert.Equal((false, false, 2), (item.IsFavorite, item.IsBlacklisted, item.PlayCount));
        Assert.Equal(night, item.TagIds);
    }

    [Fact]
    public void RemoveSource_RemovesItsItemsTagsAndChosenListPlaces_InOneWrite_AndKeepsTheRest()
    {
        using var dir = new TempDirectory();
        var session = CatalogOpen.Open(dir.Path).Session!;
        Assert.True(session.InsertSource("gone", "/gone", "Gone", true));
        Assert.True(session.InsertSource("kept", "/kept", "Kept", true));
        var night = session.TagIds(["Night"]);
        foreach (var (id, source) in new[] { ("gone-1", "gone"), ("gone-2", "GONE"), ("kept-1", "kept") })
        {
            Assert.True(session.InsertItem(new LibraryCatalogItem
            {
                Id = id,
                SourceId = source,
                FullPath = $"/{source}/{id}.mp4",
                FileName = $"{id}.mp4",
                TagIds = night
            }));
        }

        // A chosen list can name a source in other casing, as a client sent it.
        session.CreateProfile(new LibraryCatalogProfile { Id = "both", Name = "Both", Color = "#3e7bfa", FollowsAllSources = false, SourceIds = ["GONE", "kept"] });
        session.CreateProfile(new LibraryCatalogProfile { Id = "only-gone", Name = "Only gone", Color = "#30a46c", FollowsAllSources = false, SourceIds = ["gone"] });
        session.CreateProfile(new LibraryCatalogProfile { Id = "only-kept", Name = "Only kept", Color = "#e5484d", FollowsAllSources = false, SourceIds = ["kept"] });
        var revision = session.Revision;

        var removal = session.RemoveSource("gone");

        Assert.NotNull(removal);
        Assert.Equal(["gone-1", "gone-2"], removal.RemovedItemIds.Order(StringComparer.Ordinal));
        Assert.Equal(2, removal.ProfilesChanged);
        Assert.Equal(revision + 1, session.Revision);
        var catalog = LibraryCatalogStore.Read(session.DatabasePath);
        Assert.Equal("kept", Assert.Single(catalog.Sources).Id);
        var item = Assert.Single(catalog.Items);
        Assert.Equal("kept-1", item.Id);
        Assert.Equal(night, item.TagIds);
        var profiles = session.ReadProfiles().ToDictionary(profile => profile.Id, profile => profile.SourceIds);
        Assert.Equal(["kept"], profiles["both"]);
        Assert.Empty(profiles["only-gone"]);
        Assert.Equal(["kept"], profiles["only-kept"]);
    }

    [Fact]
    public void RemoveSource_ForAnIdNoSourceHas_RemovesNothing()
    {
        using var dir = new TempDirectory();
        var session = CatalogOpen.Open(dir.Path).Session!;
        Assert.True(session.InsertSource("kept", "/kept", "Kept", true));
        Assert.True(session.InsertItem(new LibraryCatalogItem { Id = "kept-1", SourceId = "kept", FullPath = "/kept/a.mp4", FileName = "a.mp4" }));
        var revision = session.Revision;

        Assert.Null(session.RemoveSource("missing"));

        Assert.Equal(revision, session.Revision);
        var catalog = LibraryCatalogStore.Read(session.DatabasePath);
        Assert.Single(catalog.Sources);
        Assert.Single(catalog.Items);
    }

    [Fact]
    public void InsertItem_WritesThumbnailFieldsAndTags_ListAndSingleReadsAgree()
    {
        using var dir = new TempDirectory();
        var session = CatalogOpen.Open(dir.Path).Session!;
        Assert.True(session.InsertSource("source-1", "/clips", "Clips", true));
        var night = session.TagIds(["Night"]);
        foreach (var (id, tags) in new[] { ("tagged", night), ("plain", Array.Empty<string>()) })
        {
            Assert.True(session.InsertItem(new LibraryCatalogItem
            {
                Id = id,
                SourceId = "source-1",
                FullPath = $"/clips/{id}.mp4",
                FileName = $"{id}.mp4",
                ThumbnailRevision = $"rev-{id}",
                ThumbnailWidth = 320,
                ThumbnailHeight = 180,
                TagIds = tags
            }));
        }

        var listed = session.QueryList(new LibraryListRequest()).Items.ToDictionary(item => item.Id);
        foreach (var id in new[] { "tagged", "plain" })
        {
            var single = session.ReadListedItem(id)!;
            foreach (var item in new[] { listed[id], single })
            {
                Assert.Equal($"rev-{id}", item.ThumbnailRevision);
                Assert.Equal(320, item.ThumbnailWidth);
                Assert.Equal(180, item.ThumbnailHeight);
            }

            Assert.Equal(listed[id].TagIds, single.TagIds);
        }

        Assert.Equal(night, listed["tagged"].TagIds);
        Assert.Empty(listed["plain"].TagIds);
    }

    [Fact]
    public void MoveSource_PointsItAndItsItemsAtTheNewFolder_KeepingEverythingElse_AndLeavesOtherSourcesAlone()
    {
        using var dir = new TempDirectory();
        var oldRoot = Path.Combine(dir.Path, "old", "Films");
        var newRoot = Path.Combine(dir.Path, "New Drive", "Films");
        var other = Path.Combine(dir.Path, "old", "Clips");
        // .NET folds É, while SQLite's lower() folds ASCII only, so the fold must come from the catalog's own rule.
        CatalogSeed.Write(
            dir.Path,
            sources: [new SeedSource("films", oldRoot, "Films"), new SeedSource("clips", other, "Clips")],
            items:
            [
                new SeedItem("film", Path.Combine(oldRoot, "Drama", "Émile.mp4"))
                {
                    SourceId = "films",
                    RelativePath = Path.Combine("Drama", "Émile.mp4"),
                    Fingerprint = "hash-film",
                    FingerprintStatus = 1,
                    PlayCount = 3,
                    IsFavorite = true,
                    RatingHalfStars = 7,
                    Tags = ["Drama"]
                },
                new SeedItem("short", Path.Combine(oldRoot, "short.mp4")) { SourceId = "FILMS", RelativePath = "short.mp4" },
                new SeedItem("clip", Path.Combine(other, "clip.mp4")) { SourceId = "clips", RelativePath = "clip.mp4", PlayCount = 1 }
            ]);
        var session = CatalogOpen.Open(dir.Path).Session!;
        var profile = LibraryCatalogStore.DefaultProfileId;
        var when = new DateTime(2026, 12, 8, 12, 0, 0, DateTimeKind.Utc);
        foreach (var (itemId, folder) in new[] { ("film", Path.Combine(oldRoot, "Drama")), ("clip", other), ("film", Path.Combine(oldRoot, "Drama")) })
        {
            Assert.True(session.SaveRandomPick(profile, new RandomPickChange([], itemId, when, folder.ToLowerInvariant())));
        }

        string Json(string id) => LibraryCatalogSession.ToItemJson(session.ReadListedItem(id)!).ToJsonString();
        var before = new[] { "film", "short", "clip" }.ToDictionary(id => id, Json);
        var revision = session.Revision;

        Assert.Equal(2, session.MoveSource("films", newRoot, "Movies", SourceMediaTypes.Videos, SourceContents.Movies));

        Assert.Equal(revision + 1, session.Revision);
        var snapshot = LibraryCatalogStore.Read(session.DatabasePath);
        var films = Assert.Single(snapshot.Sources, source => source.Id == "films");
        Assert.Equal((newRoot, newRoot.ToLowerInvariant(), "Movies"), (films.RootPath, films.RootPathFold, films.DisplayName));
        var moved = Assert.Single(session.ReadSources(), source => source.Id == "films");
        Assert.Equal((SourceMediaTypes.Videos, SourceContents.Movies), (moved.MediaTypes, moved.Contents));
        Assert.Equal(other, Assert.Single(snapshot.Sources, source => source.Id == "clips").RootPath);

        var film = Assert.Single(snapshot.Items, item => item.Id == "film");
        var filmPath = Path.Combine(newRoot, "Drama", "Émile.mp4");
        Assert.Equal((filmPath, filmPath.ToLowerInvariant()), (film.FullPath, film.FullPathFold));
        Assert.Equal("hash-film", film.Fingerprint);
        Assert.Equal(Path.Combine(newRoot, "short.mp4"), Assert.Single(snapshot.Items, item => item.Id == "short").FullPath);
        // Only the full path changed: ids, relative paths, tags, plays, favorites, and ratings stay, and the other source's
        // items stay as they were.
        Assert.Equal(before["film"].Replace(Escaped(Path.Combine(oldRoot, "Drama")), Escaped(Path.Combine(newRoot, "Drama"))), Json("film"));
        Assert.Equal(before["short"].Replace(Escaped(oldRoot), Escaped(newRoot)), Json("short"));
        Assert.Equal(before["clip"], Json("clip"));

        // Each last pick of a moved item keeps its new folder, as a pick would, and the other source's stays.
        Assert.Equal(
            [
                ("film", Path.Combine(newRoot, "Drama").ToLowerInvariant()),
                ("clip", other.ToLowerInvariant()),
                ("film", Path.Combine(newRoot, "Drama").ToLowerInvariant())
            ],
            session.ReadRandomPicks(profile).RecentPicks.Select(pick => (pick.Id, pick.FolderKey)));

        // A source no longer in the catalog changes nothing.
        Assert.Null(session.MoveSource("gone", newRoot, null, SourceMediaTypes.All, SourceContents.Any));
        Assert.Equal(revision + 1, session.Revision);
    }

    /// <summary>A path as the item JSON writes it, with its backslashes escaped on Windows.</summary>
    private static string Escaped(string path) => System.Text.Json.JsonSerializer.Serialize(path)[1..^1];
}
