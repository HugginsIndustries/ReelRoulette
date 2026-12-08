using Microsoft.Data.Sqlite;
using ReelRoulette.Core.Library;
using Xunit;

namespace ReelRoulette.Core.Tests;

public sealed class LibraryCatalogSessionTests
{
    [Fact]
    public void FavoriteAndDurationUpdates_OnTwoConnections_BothRemain()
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

        var second = new LibraryCatalogSession(first.DatabasePath);
        Assert.True(Assert.Single(first.SetItemsFlag(["item-1"], CatalogItemFlag.Favorite, true)).Changed);
        Assert.True(second.SetDuration("item-1", TimeSpan.FromSeconds(90.5).Ticks));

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
        Assert.True(session.ApplyItemTagEdits(["item-1"], ["Café"], [], out _));

        var other = new LibraryCatalogSession(session.DatabasePath);
        Assert.True(other.SetSourceEnabled("source-1", true));

        var catalog = LibraryCatalogStore.Read(session.DatabasePath);
        Assert.Equal(["Café"], Assert.Single(catalog.Items).Tags);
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
    public void InsertItem_TrimsAndDedupesTags_SoLaterRemoveMatches()
    {
        using var dir = new TempDirectory();
        var session = CatalogOpen.Open(dir.Path).Session!;
        Assert.True(session.InsertItem(new LibraryCatalogItem
        {
            Id = "item-1",
            FullPath = "/clips/a.mp4",
            FileName = "a.mp4",
            Tags = [" Café ", "café"]
        }));

        Assert.Equal(["Café"], Assert.Single(LibraryCatalogStore.Read(session.DatabasePath).Items).Tags);

        Assert.True(session.ApplyItemTagEdits(["item-1"], [], ["café"], out _));
        Assert.Empty(Assert.Single(LibraryCatalogStore.Read(session.DatabasePath).Items).Tags);
    }

    [Fact]
    public void RenameTag_OntoExistingName_MergesCatalogAndItemTags()
    {
        using var dir = new TempDirectory();
        var session = CatalogOpen.Open(dir.Path).Session!;
        Assert.True(session.UpsertTag("foo", "alpha"));
        Assert.True(session.UpsertTag("bar", "beta"));
        Assert.True(session.InsertItem(new LibraryCatalogItem
        {
            Id = "only-foo",
            FullPath = "/clips/foo.mp4",
            FileName = "foo.mp4",
            Tags = ["foo"]
        }));
        Assert.True(session.InsertItem(new LibraryCatalogItem
        {
            Id = "only-bar",
            FullPath = "/clips/bar.mp4",
            FileName = "bar.mp4",
            Tags = ["bar"]
        }));
        Assert.True(session.InsertItem(new LibraryCatalogItem
        {
            Id = "both",
            FullPath = "/clips/both.mp4",
            FileName = "both.mp4",
            Tags = ["foo", "bar"]
        }));

        Assert.True(session.RenameTag("foo", "bar", null));

        var catalog = LibraryCatalogStore.Read(session.DatabasePath);
        var tag = Assert.Single(catalog.Tags);
        Assert.Equal("bar", tag.Name);
        Assert.Equal("alpha", tag.CategoryId);
        var items = catalog.Items.ToDictionary(item => item.Id);
        Assert.Equal(["bar"], items["only-foo"].Tags);
        Assert.Equal(["bar"], items["only-bar"].Tags);
        Assert.Equal(["bar"], items["both"].Tags);
    }

    [Fact]
    public void RenameTag_OntoEarlierName_KeepsEarlierCategory()
    {
        using var dir = new TempDirectory();
        var session = CatalogOpen.Open(dir.Path).Session!;
        Assert.True(session.UpsertTag("bar", "beta"));
        Assert.True(session.UpsertTag("foo", "alpha"));

        Assert.True(session.RenameTag("foo", "bar", null));

        var tag = Assert.Single(LibraryCatalogStore.Read(session.DatabasePath).Tags);
        Assert.Equal("bar", tag.Name);
        Assert.Equal("beta", tag.CategoryId);
    }

    [Fact]
    public void RenameTag_UncategorizedLosesToRealCategory_InEitherOrder()
    {
        using var dir = new TempDirectory();
        var session = CatalogOpen.Open(dir.Path).Session!;
        Assert.True(session.UpsertTag("foo", null));
        Assert.True(session.UpsertTag("bar", "beta"));

        Assert.True(session.RenameTag("foo", "bar", null));

        var tag = Assert.Single(LibraryCatalogStore.Read(session.DatabasePath).Tags);
        Assert.Equal("beta", tag.CategoryId);

        using var other = new TempDirectory();
        var later = CatalogOpen.Open(other.Path).Session!;
        Assert.True(later.UpsertTag("bar", null));
        Assert.True(later.UpsertTag("foo", "alpha"));

        Assert.True(later.RenameTag("foo", "bar", null));

        var kept = Assert.Single(LibraryCatalogStore.Read(later.DatabasePath).Tags);
        Assert.Equal("alpha", kept.CategoryId);
    }

    [Fact]
    public void ApplyItemTagEdits_CreatesMissingCatalogTag_AndLeavesExistingCategoryAndSpelling()
    {
        using var dir = new TempDirectory();
        var session = CatalogOpen.Open(dir.Path).Session!;
        Assert.True(session.UpsertTag("Café", "beta"));
        Assert.True(session.InsertItem(new LibraryCatalogItem
        {
            Id = "item-1",
            FullPath = "/clips/a.mp4",
            FileName = "a.mp4"
        }));

        Assert.True(session.ApplyItemTagEdits(["item-1"], [" café ", "New"], [], out _));

        var catalog = LibraryCatalogStore.Read(session.DatabasePath);
        Assert.Equal(["café", "New"], Assert.Single(catalog.Items).Tags);
        Assert.Equal(2, catalog.Tags.Count);
        var existing = Assert.Single(catalog.Tags, tag => string.Equals(tag.Name, "Café", StringComparison.Ordinal));
        Assert.Equal("beta", existing.CategoryId);
        var created = Assert.Single(catalog.Tags, tag => tag.Name == "New");
        Assert.Equal("uncategorized", created.CategoryId);
    }

    [Fact]
    public void ApplyItemTagEdits_WhenItemAlreadyHasTag_FillsMissingCatalogRow()
    {
        using var dir = new TempDirectory();
        var session = CatalogOpen.Open(dir.Path).Session!;
        Assert.True(session.InsertItem(new LibraryCatalogItem
        {
            Id = "item-1",
            FullPath = "/clips/a.mp4",
            FileName = "a.mp4",
            Tags = ["Café"]
        }));
        var revision = session.Revision;

        Assert.True(session.ApplyItemTagEdits(["item-1"], ["café"], [], out _));

        var catalog = LibraryCatalogStore.Read(session.DatabasePath);
        Assert.Equal(["Café"], Assert.Single(catalog.Items).Tags);
        var tag = Assert.Single(catalog.Tags);
        Assert.Equal("café", tag.Name);
        Assert.Equal("uncategorized", tag.CategoryId);
        Assert.Equal(revision + 1, session.Revision);
    }

    [Fact]
    public void UpsertTag_BlankCategory_KeepsExistingSpellingAndRevision()
    {
        using var dir = new TempDirectory();
        var session = CatalogOpen.Open(dir.Path).Session!;
        Assert.True(session.UpsertTag("Foo", "beta"));
        var revision = session.Revision;

        Assert.False(session.UpsertTag("foo", null));

        var tag = Assert.Single(LibraryCatalogStore.Read(session.DatabasePath).Tags);
        Assert.Equal("Foo", tag.Name);
        Assert.Equal("beta", tag.CategoryId);
        Assert.Equal(revision, session.Revision);
    }

    [Fact]
    public void UpsertTag_SameCategory_DifferentSpelling_ChangesNothing()
    {
        using var dir = new TempDirectory();
        var session = CatalogOpen.Open(dir.Path).Session!;
        Assert.True(session.UpsertTag("Foo", "beta"));
        var revision = session.Revision;

        Assert.False(session.UpsertTag("foo", "beta"));

        var tag = Assert.Single(LibraryCatalogStore.Read(session.DatabasePath).Tags);
        Assert.Equal("Foo", tag.Name);
        Assert.Equal("beta", tag.CategoryId);
        Assert.Equal(revision, session.Revision);
    }

    [Fact]
    public void UpsertTag_DifferentCategory_UpdatesCategoryOnly()
    {
        using var dir = new TempDirectory();
        var session = CatalogOpen.Open(dir.Path).Session!;
        Assert.True(session.UpsertTag("Foo", "beta"));

        Assert.True(session.UpsertTag("foo", "alpha"));

        var tag = Assert.Single(LibraryCatalogStore.Read(session.DatabasePath).Tags);
        Assert.Equal("Foo", tag.Name);
        Assert.Equal("alpha", tag.CategoryId);
    }

    [Fact]
    public void UpsertTag_BlankCategory_KeepsExistingCategoryAndLeavesRevision()
    {
        using var dir = new TempDirectory();
        var session = CatalogOpen.Open(dir.Path).Session!;
        Assert.True(session.UpsertTag("foo", "beta"));
        var revision = session.Revision;

        Assert.False(session.UpsertTag("foo", null));

        var tag = Assert.Single(LibraryCatalogStore.Read(session.DatabasePath).Tags);
        Assert.Equal("foo", tag.Name);
        Assert.Equal("beta", tag.CategoryId);
        Assert.Equal(revision, session.Revision);
    }

    [Fact]
    public void UpsertTag_BlankCategory_OnNewTag_StoresUncategorized()
    {
        using var dir = new TempDirectory();
        var session = CatalogOpen.Open(dir.Path).Session!;

        Assert.True(session.UpsertTag("foo", "  "));

        var tag = Assert.Single(LibraryCatalogStore.Read(session.DatabasePath).Tags);
        Assert.Equal("uncategorized", tag.CategoryId);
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
        Assert.True(session.UpsertTag("Old", "people"));

        Assert.True(session.ApplyItemTagEdits(["item-1", "ITEM-2"], ["New"], ["Old"], out var catalogChanged));
        Assert.True(catalogChanged);
        Assert.True(session.RenameTag("New", "Fresh", "people"));
        Assert.True(session.DeleteTag("Fresh"));
        Assert.True(session.UpsertTag("Auto", "people"));
        var applied = session.ApplyAutoTagAssignments(
        [
            new CatalogAutoTagAssignment { TagName = "Auto", ItemPaths = ["/clips/one.mp4"] }
        ]);

        Assert.Equal(["item-1"], Assert.Single(applied.Applied).ChangedItemIds);
        Assert.Equal(["Auto"], session.ReadListedItem("item-1")!.Tags);
    }

    [Fact]
    public void RenameAndDelete_ReturnTheItemIdsThatHadTheTag_WithoutBuildingTheCatalogDocument()
    {
        using var dir = new TempDirectory();
        var session = CatalogOpen.Open(dir.Path).Session!;
        Assert.True(session.UpsertTag("Night", null));
        Assert.True(session.UpsertTag("Day", null));
        Assert.True(session.InsertItem(new LibraryCatalogItem
        {
            Id = "kept",
            FullPath = "/clips/kept.mp4",
            FileName = "kept.mp4",
            Tags = ["Night"]
        }));
        Assert.True(session.InsertItem(new LibraryCatalogItem
        {
            Id = "other",
            FullPath = "/clips/other.mp4",
            FileName = "other.mp4",
            Tags = ["Day"]
        }));

        // A change of case alone is written to the item's row too.
        Assert.True(session.RenameTag("Night", "night", null, out var recased));
        Assert.Equal(["kept"], recased);
        Assert.Equal(["night"], session.ReadListedItem("kept")!.Tags);

        Assert.True(session.RenameTag("night", "Late", null, out var renamed));
        Assert.Equal(["kept"], renamed);
        Assert.False(session.RenameTag("Missing", "Nope", null, out var missingRename));
        Assert.Empty(missingRename);

        Assert.True(session.DeleteTag("Late", out var deleted));
        Assert.Equal(["kept"], deleted);
        Assert.False(session.DeleteTag("Missing", out var missingDelete));
        Assert.Empty(missingDelete);
    }

    [Fact]
    public void RenameTag_ToTheSameNameInAnotherCategory_MovesTheTag_WritingNoItemTagRow()
    {
        using var dir = new TempDirectory();
        var session = CatalogOpen.Open(dir.Path).Session!;
        Assert.True(session.UpsertTag("Night", "mood"));
        Assert.True(session.InsertItem(new LibraryCatalogItem
        {
            Id = "kept",
            FullPath = "/clips/kept.mp4",
            FileName = "kept.mp4",
            Tags = ["Night"]
        }));
        // Refuses any write to an item's row.
        using (var connection = new SqliteConnection($"Data Source={Path.Combine(dir.Path, LibraryCatalogStore.DatabaseFileName)};Pooling=False"))
        {
            connection.Open();
            using var command = connection.CreateCommand();
            command.CommandText = "CREATE TRIGGER no_item_write BEFORE UPDATE ON item_tags BEGIN SELECT RAISE(ABORT, 'an item row was written'); END;";
            command.ExecuteNonQuery();
        }

        Assert.True(session.RenameTag("Night", "Night", "places"));

        Assert.Equal("places", Assert.Single(session.ReadTagEditor(null).Tags).CategoryId);
        Assert.Equal(["Night"], session.ReadListedItem("kept")!.Tags);
    }

    [Fact]
    public void ApplyAutoTagAssignments_ReportsChangedItemIdsPerTag()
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
        Assert.True(session.ApplyItemTagEdits(["item-1"], ["Cat"], [], out _));

        var applied = session.ApplyAutoTagAssignments(
        [
            new CatalogAutoTagAssignment { TagName = "Cat", ItemPaths = ["/clips/one.mp4", "/clips/two.mp4"] },
            new CatalogAutoTagAssignment { TagName = "Dog", ItemPaths = ["/clips/two.mp4"] }
        ]);

        Assert.Equal(2, applied.Applied.Count);
        var cat = Assert.Single(applied.Applied, row => row.TagName == "Cat");
        Assert.Equal(["item-2"], cat.ChangedItemIds);
        var dog = Assert.Single(applied.Applied, row => row.TagName == "Dog");
        Assert.Equal(["item-2"], dog.ChangedItemIds);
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

        var neverPlayed = session.RecordPlayback("item-a");
        Assert.NotNull(neverPlayed);
        Assert.Null(neverPlayed!.PreviousLastPlayedUtc);
        Assert.Equal(1, neverPlayed.PlayCount);
        var beforePlay = DateTime.UtcNow;
        var firstPlay = session.RecordPlayback("item-b");
        var afterPlay = DateTime.UtcNow;
        Assert.NotNull(firstPlay);
        Assert.Equal("item-b", firstPlay!.Id);
        Assert.Equal("/clips/b.mp4", firstPlay.FullPath);
        Assert.Equal(5, firstPlay.PlayCount);
        Assert.Equal(playedAt, firstPlay.PreviousLastPlayedUtc);
        Assert.NotNull(firstPlay.LastPlayedUtc);
        Assert.InRange(firstPlay.LastPlayedUtc!.Value, beforePlay.AddSeconds(-1), afterPlay.AddSeconds(1));
        var secondPlay = session.RecordPlayback("item-b");
        Assert.Equal(6, secondPlay!.PlayCount);
        Assert.Equal(firstPlay.LastPlayedUtc, secondPlay.PreviousLastPlayedUtc);
        Assert.Null(session.RecordPlayback("ITEM-MAX"));
        var saturated = session.RecordPlayback("item-max");
        Assert.NotNull(saturated);
        Assert.Equal(int.MaxValue, saturated!.PlayCount);
        Assert.NotNull(saturated.LastPlayedUtc);
        Assert.Null(session.RecordPlayback("missing"));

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
            new CatalogItemSummary(501, 251, 101, 112),
            session.SummarizeItems([.. named, "item-000", "ITEM-001", "missing"]));

        Assert.Equal(new CatalogItemSummary(1, 0, 0, 1), session.SummarizeItems(["item-007"]));
        Assert.Equal(new CatalogItemSummary(1, 0, 0, 1), session.SummarizeItems(["item-011"]));
        Assert.Equal(new CatalogItemSummary(1, 1, 1, 1), session.SummarizeItems(["item-500"]));
        Assert.Equal(new CatalogItemSummary(1, 0, 0, 0), session.SummarizeItems(["item-001"]));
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

        // 501 videos, so the last is in a chunk of its own with a photo, which has no duration or audio. They share a
        // genre, an added date, and a tag. The second chunk's year, which both its items have, differs from the first's,
        // and its album, "Punk", sorts between the first chunk's "Rock" and "pop" in one order and outside them in
        // SQLite's, so only comparing each chunk's values exactly finds they differ. Only some have a title.
        var items = Enumerable.Range(0, 501)
            .Select(index => new SeedItem($"item-{index:D3}", $"/media/item-{index:D3}.mp4")
            {
                Duration = TimeSpan.FromSeconds(10),
                HasAudio = true,
                PlayCount = index == 500 ? 4 : 1,
                LastPlayedUtc = index == 500 ? latestPlay : added,
                DateAddedUtc = added,
                RatingHalfStars = 7,
                Tags = index % 2 == 0 ? ["Beach", "Sunset"] : ["beach"],
                Metadata = new ItemMetadata
                {
                    Genre = "Travel",
                    Year = index == 500 ? 2020 : 2019,
                    Title = index < 10 ? "Rooftop" : null,
                    Album = index == 500 ? "Punk" : index % 2 == 0 ? "Rock" : "pop",
                    Comment = "Same note"
                }
            })
            .ToList();
        items.Add(new SeedItem("photo", "/media/photo.jpg")
        {
            MediaType = 1,
            DateAddedUtc = added,
            RatingHalfStars = 7,
            Tags = ["Beach"],
            Metadata = new ItemMetadata { Genre = "Travel", Year = 2020, Album = "Punk", Comment = "Same note" }
        });
        CatalogSeed.Write(dir.Path, items: items);
        var session = CatalogOpen.Open(dir.Path).Session!;
        var named = Enumerable.Range(0, 501).Select(index => $"item-{index:D3}").Append("photo").Append("missing").ToList();

        var (summary, details) = session.SummarizeItemsWithDetails(named);

        Assert.Equal(new CatalogItemSummary(502, 0, 0, 501), summary);
        Assert.Equal((504L, latestPlay, 501, TimeSpan.FromSeconds(5010).Ticks), (details.PlayCount, details.LastPlayedUtc, details.VideoCount, details.DurationTicks));
        Assert.Equal(new CatalogSharedNumber(false, added.Ticks), details.DateAddedUtc);
        Assert.Equal(new CatalogSharedNumber(false, 7), details.RatingHalfStars);
        // Has audio is shared among the videos; the photo has none.
        Assert.Equal(new CatalogSharedNumber(false, 1), details.HasAudio);
        Assert.Equal(new CatalogSharedText(false, "Travel"), details.Genre);
        Assert.Equal(new CatalogSharedText(false, "Same note"), details.Comment);
        // The chunks' years and albums differ, only some have a title, and none has a creator or a date created.
        Assert.Equal(new CatalogSharedNumber(true, null), details.Year);
        Assert.Equal(new CatalogSharedText(true, null), details.Album);
        Assert.Equal(new CatalogSharedText(true, null), details.Title);
        Assert.Equal(new CatalogSharedText(false, null), details.Creator);
        Assert.Equal(new CatalogSharedNumber(false, null), details.DateCreatedUtc);
        // A tag in any casing is one tag, which every item has; Sunset only the even ones.
        Assert.Equal(["Beach"], details.SharedTags);

        var (one, itsDetails) = session.SummarizeItemsWithDetails(["item-500"]);
        Assert.Equal(1, one.Count);
        Assert.Equal((new CatalogSharedNumber(false, 2020), new CatalogSharedText(false, null)), (itsDetails.Year, itsDetails.Title));
        Assert.Equal(["Beach", "Sunset"], itsDetails.SharedTags);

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
        Assert.True(session.InsertItem(new LibraryCatalogItem
        {
            Id = "item-1",
            FullPath = path,
            FileName = "one.mp4",
            PlayCount = 2,
            Tags = ["Night"]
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
        Assert.Null(session.RecordPlayback(path));
        Assert.Equal(new CatalogPlaybackStatsClear(0, 0), session.ClearPlaybackStats([path]));
        Assert.False(session.ApplyItemTagEdits([path], [], ["Night"], out _, out var resolved, out _));
        Assert.Empty(resolved);

        Assert.Equal(revision, session.Revision);
        var item = session.ReadListedItem("item-1")!;
        Assert.Equal((false, false, 2), (item.IsFavorite, item.IsBlacklisted, item.PlayCount));
        Assert.Equal(["Night"], item.Tags);
    }

    [Fact]
    public void RemoveSource_RemovesItsItemsTagsAndChosenListPlaces_InOneWrite_AndKeepsTheRest()
    {
        using var dir = new TempDirectory();
        var session = CatalogOpen.Open(dir.Path).Session!;
        Assert.True(session.InsertSource("gone", "/gone", "Gone", true));
        Assert.True(session.InsertSource("kept", "/kept", "Kept", true));
        foreach (var (id, source) in new[] { ("gone-1", "gone"), ("gone-2", "GONE"), ("kept-1", "kept") })
        {
            Assert.True(session.InsertItem(new LibraryCatalogItem
            {
                Id = id,
                SourceId = source,
                FullPath = $"/{source}/{id}.mp4",
                FileName = $"{id}.mp4",
                Tags = ["Night"]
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
        Assert.Equal(["Night"], item.Tags);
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
        foreach (var (id, tags) in new[] { ("tagged", new[] { "Night" }), ("plain", Array.Empty<string>()) })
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
                Tags = tags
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

            Assert.Equal(listed[id].Tags, single.Tags);
        }

        Assert.Equal(["Night"], listed["tagged"].Tags);
        Assert.Empty(listed["plain"].Tags);
    }

    private sealed class TempDirectory : IDisposable
    {
        public TempDirectory()
        {
            Path = System.IO.Path.Combine(System.IO.Path.GetTempPath(), "rr-catalog-session-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(Path);
        }

        public string Path { get; }

        public void Dispose()
        {
            try
            {
                Directory.Delete(Path, recursive: true);
            }
            catch (IOException)
            {
            }
        }
    }
}
