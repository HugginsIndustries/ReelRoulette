using Microsoft.Extensions.Logging.Abstractions;
using ReelRoulette.Core.Library;
using ReelRoulette.Core.Storage;
using ReelRoulette.Server.Contracts;
using ReelRoulette.Server.Services;
using Xunit;

namespace ReelRoulette.Core.Tests;

public sealed class LibraryOperationsServiceTests
{
    [Fact]
    public void OpenLibraryCatalog_CreatesACatalogBackup()
    {
        var appDataRoot = CreateTempAppDataRoot();
        try
        {
            SeedCoreSettings(appDataRoot, enabled: true, minimumGapMinutes: 360, numberOfBackups: 8);
            CatalogSeed.Write(appDataRoot);

            _ = CatalogOpen.ServerHost(appDataRoot);

            var backupDir = Path.Combine(appDataRoot, "backups");
            Assert.True(File.Exists(Path.Combine(appDataRoot, "library.db")));
            Assert.NotEmpty(Directory.GetFiles(backupDir, "library.db.backup.*"));
        }
        finally
        {
            LibraryCatalogBackup.WaitForPending();
            if (Directory.Exists(appDataRoot))
            {
                Directory.Delete(appDataRoot, recursive: true);
            }
        }
    }

    [Fact]
    public void Constructor_LeavesTheCatalogBackupToStartup()
    {
        var appDataRoot = CreateTempAppDataRoot();
        try
        {
            SeedCoreSettings(appDataRoot, enabled: true, minimumGapMinutes: 1, numberOfBackups: 8);
            CatalogSeed.Write(appDataRoot, items: [new SeedItem("item-1", @"C:\media\movie.mp4")]);

            var service = new LibraryOperationsService(CatalogOpen.Host(appDataRoot), NullLogger<LibraryOperationsService>.Instance, appDataRoot);
            Assert.True(service.RecordPlayback("item-1").Found);

            Assert.False(Directory.Exists(Path.Combine(appDataRoot, "backups")));
        }
        finally
        {
            if (Directory.Exists(appDataRoot))
            {
                Directory.Delete(appDataRoot, recursive: true);
            }
        }
    }

    [Fact]
    public void RecordPlayback_DoesNotCopyOrTrimOtherBackups()
    {
        var appDataRoot = CreateTempAppDataRoot();
        try
        {
            SeedCoreSettings(appDataRoot, enabled: true, minimumGapMinutes: 1, numberOfBackups: 1);
            CatalogSeed.Write(
                appDataRoot,
                items:
                [
                    new SeedItem("item-1", @"C:\media\movie.mp4")
                    {
                        PlayCount = 1
                    }
                ]);

            var backupDir = Path.Combine(appDataRoot, "backups");
            Directory.CreateDirectory(backupDir);
            var leftover = Path.Combine(backupDir, "other.backup.leftover");
            File.WriteAllText(leftover, "{\"items\":[]}");
            SetBackupTimestampUtc(leftover, DateTime.UtcNow.AddHours(-12));

            var service = new LibraryOperationsService(CatalogOpen.ServerHost(appDataRoot), NullLogger<LibraryOperationsService>.Instance, appDataRoot);
            Assert.True(service.RecordPlayback("item-1").Found);

            var backupFiles = Directory.GetFiles(backupDir, "other.backup.*");
            Assert.Equal(leftover, Assert.Single(backupFiles));
            Assert.Equal("{\"items\":[]}", File.ReadAllText(leftover));
        }
        finally
        {
            LibraryCatalogBackup.WaitForPending();
            if (Directory.Exists(appDataRoot))
            {
                Directory.Delete(appDataRoot, recursive: true);
            }
        }
    }

    [Fact]
    public void RecordPlayback_ShouldIncrementPlayCount_AndSetLastPlayedUtc()
    {
        var appDataRoot = CreateTempAppDataRoot();
        try
        {
            SeedCoreSettings(appDataRoot, enabled: true, minimumGapMinutes: 360, numberOfBackups: 8);
            CatalogSeed.Write(
                appDataRoot,
                items:
                [
                    new SeedItem("item-1", @"C:\media\movie.mp4")
                    {
                        PlayCount = 2
                    }
                ]);

            var service = new LibraryOperationsService(CatalogOpen.Host(appDataRoot), NullLogger<LibraryOperationsService>.Instance, appDataRoot);
            var before = DateTime.UtcNow;
            var result = service.RecordPlayback("item-1");
            var after = DateTime.UtcNow;

            Assert.True(result.Found);
            Assert.Equal(3, result.PlayCount);
            Assert.Null(result.PreviousLastPlayedUtc);
            Assert.NotNull(result.LastPlayedUtc);
            Assert.InRange(result.LastPlayedUtc!.Value, before.AddSeconds(-1), after.AddSeconds(1));

            var item = Assert.Single(LoadLibrary(appDataRoot).Items);
            Assert.Equal(3, item.PlayCount);
            Assert.NotNull(item.LastPlayedUtc);
        }
        finally
        {
            if (Directory.Exists(appDataRoot))
            {
                Directory.Delete(appDataRoot, recursive: true);
            }
        }
    }

    [Fact]
    public void RecordPlayback_ShouldReturnNotFound_WhenItemMissing()
    {
        var appDataRoot = CreateTempAppDataRoot();
        try
        {
            SeedCoreSettings(appDataRoot, enabled: true, minimumGapMinutes: 360, numberOfBackups: 8);
            CatalogSeed.Write(appDataRoot);

            var service = new LibraryOperationsService(CatalogOpen.Host(appDataRoot), NullLogger<LibraryOperationsService>.Instance, appDataRoot);
            var result = service.RecordPlayback("missing");

            Assert.False(result.Found);
            Assert.Equal(0, result.PlayCount);
            Assert.Null(result.LastPlayedUtc);
        }
        finally
        {
            if (Directory.Exists(appDataRoot))
            {
                Directory.Delete(appDataRoot, recursive: true);
            }
        }
    }

    [Fact]
    public void SetFavorite_ShouldPersistAndClearBlacklist_WhenFavorited()
    {
        var appDataRoot = CreateTempAppDataRoot();
        try
        {
            SeedCoreSettings(appDataRoot, enabled: true, minimumGapMinutes: 360, numberOfBackups: 8);
            CatalogSeed.Write(
                appDataRoot,
                items:
                [
                    new SeedItem("item-1", @"C:\media\movie.mp4")
                    {
                        IsBlacklisted = true
                    }
                ]);

            var service = new LibraryOperationsService(CatalogOpen.Host(appDataRoot), NullLogger<LibraryOperationsService>.Instance, appDataRoot);
            var updated = service.SetFavorite("item-1", isFavorite: true);

            Assert.NotNull(updated);
            Assert.True(updated!.IsFavorite);
            Assert.False(updated.IsBlacklisted);

            var item = Assert.Single(LoadLibrary(appDataRoot).Items);
            Assert.True(item.IsFavorite);
            Assert.False(item.IsBlacklisted);
        }
        finally
        {
            if (Directory.Exists(appDataRoot))
            {
                Directory.Delete(appDataRoot, recursive: true);
            }
        }
    }

    [Fact]
    public void SetRating_ReturnsTheItemBeforeAndAfter_SoTheCallerCanTellAChange()
    {
        var appDataRoot = CreateTempAppDataRoot();
        try
        {
            CatalogSeed.Write(appDataRoot, items: [new SeedItem("item-1", "/media/movie.mp4") { RatingHalfStars = 3 }]);
            var service = new LibraryOperationsService(CatalogOpen.Host(appDataRoot), NullLogger<LibraryOperationsService>.Instance, appDataRoot);

            var changed = service.SetRating("item-1", 8);
            Assert.Equal("item-1", changed!.Id);
            Assert.Equal("/media/movie.mp4", changed.FullPath);
            Assert.Equal(8, changed.RatingHalfStars);
            Assert.Equal(3, changed.PreviousRatingHalfStars);
            Assert.True(changed.Changed);

            var same = service.SetRating("item-1", 8);
            Assert.Equal(8, same!.RatingHalfStars);
            Assert.Equal(8, same.PreviousRatingHalfStars);
            Assert.False(same.Changed);

            var cleared = service.SetRating("item-1", null);
            Assert.Null(cleared!.RatingHalfStars);
            Assert.Equal(8, cleared.PreviousRatingHalfStars);

            Assert.Null(service.SetRating("missing", 4));
            Assert.Null(service.SetRating(" ", 4));
        }
        finally
        {
            if (Directory.Exists(appDataRoot))
            {
                Directory.Delete(appDataRoot, recursive: true);
            }
        }
    }

    [Fact]
    public void FavoriteBlacklistAndPlayback_PersistWithoutBuildingTheCatalogDocument()
    {
        var appDataRoot = CreateTempAppDataRoot();
        try
        {
            SeedCoreSettings(appDataRoot, enabled: true, minimumGapMinutes: 360, numberOfBackups: 8);
            CatalogSeed.Write(
                appDataRoot,
                items:
                [
                    new SeedItem("item-1", @"C:\media\movie.mp4")
                    {
                        IsBlacklisted = true,
                        PlayCount = 2
                    },
                    new SeedItem("item-2", @"C:\media\other.mp4")
                    {
                        IsFavorite = true,
                        PlayCount = 5
                    },
                    new SeedItem("item-3", @"C:\media\fresh.mp4")
                ]);

            var host = LibraryCatalogHost.Open(appDataRoot);
            var service = new LibraryOperationsService(host, NullLogger<LibraryOperationsService>.Instance, appDataRoot);
            var revision = host.Session.Revision;

            var favorited = service.SetFavorite("item-1", isFavorite: true);
            Assert.NotNull(favorited);
            Assert.Equal("item-1", favorited!.Id);
            Assert.Equal(@"C:\media\movie.mp4", favorited.FullPath);
            Assert.True(favorited.IsFavorite);
            Assert.False(favorited.IsBlacklisted);
            var unchanged = service.SetFavorite("item-1", isFavorite: true);
            Assert.NotNull(unchanged);
            Assert.True(unchanged!.IsFavorite);
            Assert.False(unchanged.IsBlacklisted);
            Assert.Equal(revision + 1, host.Session.Revision);
            Assert.Null(service.SetFavorite("missing", isFavorite: true));

            var blacklisted = service.SetBlacklist("item-2", isBlacklisted: true);
            Assert.NotNull(blacklisted);
            Assert.Equal("item-2", blacklisted!.Id);
            Assert.Equal(@"C:\media\other.mp4", blacklisted.FullPath);
            Assert.True(blacklisted.IsBlacklisted);
            Assert.False(blacklisted.IsFavorite);

            var before = DateTime.UtcNow;
            var recorded = service.RecordPlayback("item-1");
            var after = DateTime.UtcNow;
            Assert.True(recorded.Found);
            Assert.Equal(3, recorded.PlayCount);
            Assert.NotNull(recorded.LastPlayedUtc);
            Assert.InRange(recorded.LastPlayedUtc!.Value, before.AddSeconds(-1), after.AddSeconds(1));
            Assert.False(service.RecordPlayback("missing").Found);

            var selected = service.ClearPlaybackStats(new ClearPlaybackStatsRequest
            {
                ItemIds = ["item-2", "missing"]
            });
            Assert.Equal(new CatalogPlaybackStatsClear(1, 1), selected);
            Assert.Equal(3, host.Session.ReadItemState("item-1")!.PlayCount);
            Assert.Equal(0, host.Session.ReadItemState("item-2")!.PlayCount);
            Assert.Null(host.Session.ReadItemState("item-2")!.LastPlayedUtc);
            Assert.Equal(0, host.Session.ReadItemState("item-3")!.PlayCount);

            var all = service.ClearPlaybackStats(new ClearPlaybackStatsRequest { AllItems = true });
            Assert.Equal(new CatalogPlaybackStatsClear(3, 1), all);
            Assert.Equal(0, host.Session.ReadItemState("item-1")!.PlayCount);
            Assert.Null(host.Session.ReadItemState("item-1")!.LastPlayedUtc);
            Assert.Equal(0, host.Session.ReadItemState("item-3")!.PlayCount);

            var revisionAfterClear = host.Session.Revision;
            var none = service.ClearPlaybackStats(new ClearPlaybackStatsRequest { ItemIds = [] });
            Assert.Equal(new CatalogPlaybackStatsClear(0, 0), none);
            Assert.Equal(revisionAfterClear, host.Session.Revision);
        }
        finally
        {
            if (Directory.Exists(appDataRoot))
            {
                Directory.Delete(appDataRoot, recursive: true);
            }
        }
    }

    [Fact]
    public void ApplyItemTags_LeavesAnItemAlone_WhenItsIdIsInAnotherCasing()
    {
        var appDataRoot = CreateTempAppDataRoot();
        try
        {
            SeedCoreSettings(appDataRoot, enabled: true, minimumGapMinutes: 360, numberOfBackups: 8);
            CatalogSeed.Write(
                appDataRoot,
                items:
                [
                    new SeedItem("item-1", @"C:\media\one.mp4")
                    {
                        Tags = ["old"]
                    },
                    new SeedItem("item-2", @"C:\media\two.mp4")
                    {
                        Tags = ["old"]
                    }
                ]);

            var service = new LibraryOperationsService(CatalogOpen.Host(appDataRoot), NullLogger<LibraryOperationsService>.Instance, appDataRoot);
            var changed = service.ApplyItemTags(new ReelRoulette.Server.Contracts.ApplyItemTagsRequest
            {
                ItemIds = ["item-1", "ITEM-2"],
                AddTags = ["newTag"],
                RemoveTags = ["old"]
            }, out _, out var resolvedItemIds);

            // Ids are matched exactly, so an id in another casing names no item.
            Assert.True(changed);
            Assert.Equal(["item-1"], resolvedItemIds);
            var items = LoadLibrary(appDataRoot).Items.ToDictionary(item => item.Id);
            Assert.Equal(["newTag"], items["item-1"].Tags);
            Assert.Equal(["old"], items["item-2"].Tags);
        }
        finally
        {
            if (Directory.Exists(appDataRoot))
            {
                Directory.Delete(appDataRoot, recursive: true);
            }
        }
    }

    [Fact]
    public void ApplyItemTags_ShouldNotDuplicateOrRecategorizeExistingCatalogTag()
    {
        var appDataRoot = CreateTempAppDataRoot();
        try
        {
            SeedCoreSettings(appDataRoot, enabled: true, minimumGapMinutes: 360, numberOfBackups: 8);
            CatalogSeed.Write(
                appDataRoot,
                categories:
                [
                    new SeedCategory("cat-1", "Category 1", 1),
                    new SeedCategory("uncategorized", "Uncategorized", int.MaxValue)
                ],
                tags: [new SeedTag("TagA", "cat-1")],
                items: [new SeedItem("item-1", @"C:\media\one.mp4")]);

            var service = new LibraryOperationsService(CatalogOpen.Host(appDataRoot), NullLogger<LibraryOperationsService>.Instance, appDataRoot);
            var changed = service.ApplyItemTags(new ReelRoulette.Server.Contracts.ApplyItemTagsRequest
            {
                ItemIds = ["item-1"],
                AddTags = ["TagA"],
                RemoveTags = []
            });

            Assert.True(changed);
            var root = LoadLibrary(appDataRoot);
            var tagA = Assert.Single(root.Tags, tag =>
                string.Equals(tag.Name, "TagA", StringComparison.OrdinalIgnoreCase));
            Assert.Equal("cat-1", tagA.CategoryId);

            var item = Assert.Single(root.Items);
            var itemTag = Assert.Single(item.Tags);
            Assert.Equal("TagA", itemTag);
        }
        finally
        {
            if (Directory.Exists(appDataRoot))
            {
                Directory.Delete(appDataRoot, recursive: true);
            }
        }
    }

    [Fact]
    public void ApplyItemTags_ShouldReportCatalogChangedFalse_WhenOnlyItemTagsMutate()
    {
        var appDataRoot = CreateTempAppDataRoot();
        try
        {
            SeedCoreSettings(appDataRoot, enabled: true, minimumGapMinutes: 360, numberOfBackups: 8);
            CatalogSeed.Write(
                appDataRoot,
                categories:
                [
                    new SeedCategory("cat-1", "Category 1", 1),
                    new SeedCategory("uncategorized", "Uncategorized", int.MaxValue)
                ],
                tags: [new SeedTag("TagA", "cat-1")],
                items:
                [
                    new SeedItem("item-1", @"C:\media\one.mp4")
                    {
                        Tags = ["TagA"]
                    }
                ]);

            var service = new LibraryOperationsService(CatalogOpen.Host(appDataRoot), NullLogger<LibraryOperationsService>.Instance, appDataRoot);
            var changed = service.ApplyItemTags(new ReelRoulette.Server.Contracts.ApplyItemTagsRequest
            {
                ItemIds = ["item-1"],
                AddTags = [],
                RemoveTags = ["TagA"]
            }, out var catalogChanged);

            Assert.True(changed);
            Assert.False(catalogChanged);
        }
        finally
        {
            if (Directory.Exists(appDataRoot))
            {
                Directory.Delete(appDataRoot, recursive: true);
            }
        }
    }

    [Fact]
    public void ApplyItemTags_ShouldReportCatalogChangedTrue_WhenApplyAddsNewCatalogTag()
    {
        var appDataRoot = CreateTempAppDataRoot();
        try
        {
            SeedCoreSettings(appDataRoot, enabled: true, minimumGapMinutes: 360, numberOfBackups: 8);
            CatalogSeed.Write(
                appDataRoot,
                categories:
                [
                    new SeedCategory("cat-1", "Category 1", 1),
                    new SeedCategory("uncategorized", "Uncategorized", int.MaxValue)
                ],
                tags: [new SeedTag("TagA", "cat-1")],
                items: [new SeedItem("item-1", @"C:\media\one.mp4")]);

            var service = new LibraryOperationsService(CatalogOpen.Host(appDataRoot), NullLogger<LibraryOperationsService>.Instance, appDataRoot);
            var changed = service.ApplyItemTags(new ReelRoulette.Server.Contracts.ApplyItemTagsRequest
            {
                ItemIds = ["item-1"],
                AddTags = ["TagB"],
                RemoveTags = []
            }, out var catalogChanged);

            Assert.True(changed);
            Assert.True(catalogChanged);
        }
        finally
        {
            if (Directory.Exists(appDataRoot))
            {
                Directory.Delete(appDataRoot, recursive: true);
            }
        }
    }

    [Fact]
    public void TagEditorWrites_PersistWithoutBuildingTheCatalogDocument()
    {
        var appDataRoot = CreateTempAppDataRoot();
        try
        {
            SeedCoreSettings(appDataRoot, enabled: true, minimumGapMinutes: 360, numberOfBackups: 8);
            CatalogSeed.Write(
                appDataRoot,
                categories: [new SeedCategory("people", "People", 1)],
                tags: [new SeedTag("Old", "people")],
                items:
                [
                    new SeedItem("item-1", "/media/one.mp4")
                    {
                        Tags = ["Old"]
                    },
                    new SeedItem("item-2", "/media/two.mp4")
                ]);

            var host = LibraryCatalogHost.Open(appDataRoot);
            var service = new LibraryOperationsService(host, NullLogger<LibraryOperationsService>.Instance, appDataRoot);

            var changed = service.ApplyItemTags(new ApplyItemTagsRequest
            {
                ItemIds = ["item-1", "item-2"],
                AddTags = ["Fresh"],
                RemoveTags = ["Old"]
            }, out var catalogChanged);
            Assert.True(changed);
            Assert.True(catalogChanged);
            Assert.True(service.UpsertCategory(new UpsertCategoryRequest { Id = "places", Name = "Places", SortOrder = 2 }));
            Assert.True(service.UpsertTag(new UpsertTagRequest { Name = "Fresh", CategoryId = "places" }));
            Assert.True(service.RenameTag(new RenameTagRequest { OldName = "Fresh", NewName = "Newer", NewCategoryId = "places" }));
            var applied = service.ApplyAutoTags(new AutoTagApplyRequest
            {
                Assignments = [new AutoTagAssignment { TagName = "Auto", ItemPaths = ["/media/two.mp4"] }]
            });
            var appliedRow = Assert.Single(applied.Applied);
            Assert.Equal("Auto", appliedRow.TagName);
            Assert.Equal(["item-2"], appliedRow.ChangedItemIds);

            var model = service.GetTagEditorModel(new TagEditorModelRequest { ItemIds = ["item-1", "missing"] });
            Assert.Equal(["Newer"], host.Session.ReadListedItem("item-1")!.Tags);
            Assert.Contains(model.Categories, category => category.Id == "places" && category.Name == "Places");
            Assert.Contains(model.Tags, tag => tag.Name == "Newer" && tag.CategoryId == "places");
            Assert.Contains(model.Tags, tag => tag.Name == "Old");
            // The missing id isn't counted.
            Assert.Equal(1, model.ItemCount);

            Assert.True(service.DeleteTag(new DeleteTagRequest { Name = "Newer" }));
            Assert.True(service.DeleteCategory(new DeleteCategoryRequest { CategoryId = "places" }));
            var afterDelete = service.GetTagEditorModel(new TagEditorModelRequest { ItemIds = ["item-1"] });
            Assert.DoesNotContain(afterDelete.Tags, tag => tag.Name == "Newer");
            Assert.DoesNotContain(afterDelete.Categories, category => category.Id == "places");
            Assert.Empty(host.Session.ReadListedItem("item-1")!.Tags);
        }
        finally
        {
            if (Directory.Exists(appDataRoot))
            {
                Directory.Delete(appDataRoot, recursive: true);
            }
        }
    }

    [Fact]
    public void RenameAndDeleteTag_ShouldPersistCatalogAndItemTags()
    {
        var appDataRoot = CreateTempAppDataRoot();
        try
        {
            SeedCoreSettings(appDataRoot, enabled: true, minimumGapMinutes: 360, numberOfBackups: 8);
            CatalogSeed.Write(
                appDataRoot,
                categories: [new SeedCategory("uncategorized", "Uncategorized", int.MaxValue)],
                tags: [new SeedTag("TagA")],
                items:
                [
                    new SeedItem("item-1", @"C:\media\one.mp4")
                    {
                        Tags = ["TagA"]
                    }
                ]);

            var service = new LibraryOperationsService(CatalogOpen.Host(appDataRoot), NullLogger<LibraryOperationsService>.Instance, appDataRoot);
            Assert.True(service.RenameTag(new ReelRoulette.Server.Contracts.RenameTagRequest
            {
                OldName = "TagA",
                NewName = "TagB"
            }));
            Assert.True(service.DeleteTag(new ReelRoulette.Server.Contracts.DeleteTagRequest
            {
                Name = "TagB"
            }));

            var root = LoadLibrary(appDataRoot);
            Assert.DoesNotContain(root.Tags, tag => string.Equals(tag.Name, "TagA", StringComparison.OrdinalIgnoreCase));
            Assert.DoesNotContain(root.Tags, tag => string.Equals(tag.Name, "TagB", StringComparison.OrdinalIgnoreCase));

            var item = Assert.Single(root.Items);
            Assert.DoesNotContain("TagA", item.Tags, StringComparer.OrdinalIgnoreCase);
            Assert.DoesNotContain("TagB", item.Tags, StringComparer.OrdinalIgnoreCase);
        }
        finally
        {
            if (Directory.Exists(appDataRoot))
            {
                Directory.Delete(appDataRoot, recursive: true);
            }
        }
    }

    [Fact]
    public void GetLibraryStats_TotalsLeaveOutDisabledSources_WhileEachSourceCountsItsOwn()
    {
        var appDataRoot = CreateTempAppDataRoot();
        try
        {
            SeedCoreSettings(appDataRoot, enabled: true, minimumGapMinutes: 360, numberOfBackups: 8);
            CatalogSeed.Write(
                appDataRoot,
                sources:
                [
                    new SeedSource("src-a", @"C:\media\a", "A"),
                    new SeedSource("src-b", @"C:\media\b", "B", IsEnabled: false)
                ],
                items:
                [
                    new SeedItem("video-1", @"C:\media\a\v1.mp4")
                    {
                        SourceId = "src-a",
                        HasAudio = true,
                        Duration = TimeSpan.FromSeconds(120),
                        IsFavorite = true,
                        PlayCount = 2
                    },
                    new SeedItem("video-2", @"C:\media\a\v2.mp4")
                    {
                        SourceId = "src-a",
                        HasAudio = false,
                        Duration = TimeSpan.FromSeconds(180),
                        IsBlacklisted = true
                    },
                    new SeedItem("photo-1", @"C:\media\b\p1.jpg")
                    {
                        SourceId = "src-b",
                        MediaType = 1,
                        PlayCount = 1
                    }
                ]);

            var host = LibraryCatalogHost.Open(appDataRoot);
            var service = new LibraryOperationsService(host, NullLogger<LibraryOperationsService>.Instance, appDataRoot);
            var stats = service.GetLibraryStats();

            // The totals leave out the disabled source's photo, as lists and random picks do.
            Assert.Equal(2, stats.Global.TotalVideos);
            Assert.Equal(0, stats.Global.TotalPhotos);
            Assert.Equal(2, stats.Global.TotalMedia);
            Assert.Equal(1, stats.Global.Favorites);
            Assert.Equal(1, stats.Global.Blacklisted);
            Assert.Equal(1, stats.Global.UniquePlayedMedia);
            Assert.Equal(1, stats.Global.NeverPlayedMedia);
            Assert.Equal(2, stats.Global.TotalPlays);
            Assert.Equal(1, stats.Global.VideosWithAudio);
            Assert.Equal(1, stats.Global.VideosWithoutAudio);

            // Each source's own row still counts its items, a disabled one's included.
            var sourceB = Assert.Single(stats.Sources, source => source.SourceId == "src-b");
            Assert.False(sourceB.IsEnabled);
            Assert.Equal(1, sourceB.TotalPhotos);
            Assert.Equal(1, sourceB.TotalMedia);

            var sourceA = Assert.Single(stats.Sources, source => source.SourceId == "src-a");
            Assert.Equal(2, sourceA.TotalVideos);
            Assert.Equal(0, sourceA.TotalPhotos);
            Assert.Equal(2, sourceA.TotalMedia);
            Assert.Equal(1, sourceA.VideosWithAudio);
            Assert.Equal(1, sourceA.VideosWithoutAudio);
            Assert.Equal(300, sourceA.TotalDurationSeconds);
            Assert.Equal(150, sourceA.AverageDurationSeconds);
        }
        finally
        {
            if (Directory.Exists(appDataRoot))
            {
                Directory.Delete(appDataRoot, recursive: true);
            }
        }
    }

    [Fact]
    public void GetLibraryStats_ResponseMatchesSpec()
    {
        var appDataRoot = CreateTempAppDataRoot();
        try
        {
            CatalogSeed.Write(
                appDataRoot,
                sources:
                [
                    new SeedSource("src-a", @"C:\media\a"),
                    new SeedSource("src-empty", @"C:\media\empty", "Empty", IsEnabled: false)
                ],
                items:
                [
                    new SeedItem("video-1", @"C:\media\a\v1.mp4")
                    {
                        SourceId = "src-a",
                        HasAudio = true,
                        Duration = TimeSpan.FromSeconds(120),
                        PlayCount = 1,
                        RatingHalfStars = 9
                    },
                    new SeedItem("video-2", @"C:\media\a\v2.mp4") { SourceId = "src-a" }
                ]);

            var host = LibraryCatalogHost.Open(appDataRoot);
            var service = new LibraryOperationsService(host, NullLogger<LibraryOperationsService>.Instance, appDataRoot);
            var json = OpenApiSpec.SerializeAsServer(service.GetLibraryStats());

            OpenApiSpec.AssertMatchesSchema(json, "LibraryStatsResponse");
            OpenApiSpec.AssertMatchesSchema(json.GetProperty("global"), "LibraryGlobalStatsResponse");
            Assert.Equal(1, json.GetProperty("global").GetProperty("rated").GetInt32());
            var sources = json.GetProperty("sources").EnumerateArray().ToList();
            Assert.Equal(2, sources.Count);
            foreach (var source in sources)
            {
                OpenApiSpec.AssertMatchesSchema(source, "SourceStatsResponse");
            }
        }
        finally
        {
            if (Directory.Exists(appDataRoot))
            {
                Directory.Delete(appDataRoot, recursive: true);
            }
        }
    }

    [Fact]
    public void GetLibraryStats_CountsAnItemByItsSourceIdAndMediaType()
    {
        var appDataRoot = CreateTempAppDataRoot();
        try
        {
            SeedCoreSettings(appDataRoot, enabled: true, minimumGapMinutes: 360, numberOfBackups: 8);
            CatalogSeed.Write(
                appDataRoot,
                sources: [new SeedSource("src-a", @"C:\media\a", "A")],
                items:
                [
                    new SeedItem("video", @"C:\media\a\video.mp4")
                    {
                        SourceId = "SRC-A",
                        PlayCount = 1
                    },
                    new SeedItem("photo", @"C:\media\a\photo.jpg")
                    {
                        SourceId = "src-a",
                        MediaType = 1
                    },
                    new SeedItem("odd-media-type", @"C:\media\a\odd.jpg")
                    {
                        SourceId = "src-a",
                        MediaType = 2
                    },
                    new SeedItem("no-source-id", @"C:\media\a\no-source.mp4")
                ]);

            var host = LibraryCatalogHost.Open(appDataRoot);
            var service = new LibraryOperationsService(host, NullLogger<LibraryOperationsService>.Instance, appDataRoot);
            var stats = service.GetLibraryStats();

            // Media type photo is a photo and any other is a video, whatever the extension. An item
            // counts toward the source whose id it holds, ignoring case, and not by its path, and one
            // in no source counts toward neither.
            Assert.Equal(2, stats.Global.TotalVideos);
            Assert.Equal(1, stats.Global.TotalPhotos);
            Assert.Equal(3, stats.Global.TotalMedia);
            Assert.Equal(1, stats.Global.UniquePlayedMedia);

            var sourceA = Assert.Single(stats.Sources, source => source.SourceId == "src-a");
            Assert.Equal(2, sourceA.TotalVideos);
            Assert.Equal(1, sourceA.TotalPhotos);
            Assert.Equal(3, sourceA.TotalMedia);
        }
        finally
        {
            if (Directory.Exists(appDataRoot))
            {
                Directory.Delete(appDataRoot, recursive: true);
            }
        }
    }

    [Fact]
    public void GetLibraryStats_MatchesCurrentFiguresWithoutBuildingTheCatalogDocument()
    {
        var appDataRoot = CreateTempAppDataRoot();
        try
        {
            SeedCoreSettings(appDataRoot, enabled: true, minimumGapMinutes: 360, numberOfBackups: 8);
            CatalogSeed.Write(
                appDataRoot,
                sources: [new SeedSource("src-a", @"C:\media\a", "A")],
                items:
                [
                    new SeedItem("video-fraction", @"C:\media\a\fraction.mp4")
                    {
                        SourceId = "src-a",
                        Duration = TimeSpan.FromSeconds(120.5),
                        PlayCount = -2
                    },
                    new SeedItem("video-whole", @"C:\media\a\whole.mp4")
                    {
                        SourceId = "src-a",
                        HasAudio = false,
                        Duration = TimeSpan.FromSeconds(60),
                        PlayCount = 4
                    },
                    new SeedItem("photo-odd", @"C:\media\a\odd.jpg")
                    {
                        SourceId = "src-a",
                        MediaType = 1
                    }
                ]);

            var host = LibraryCatalogHost.Open(appDataRoot);
            var service = new LibraryOperationsService(host, NullLogger<LibraryOperationsService>.Instance, appDataRoot);
            var stats = service.GetLibraryStats();

            Assert.Equal(2, stats.Global.TotalVideos);
            Assert.Equal(1, stats.Global.TotalPhotos);
            Assert.Equal(3, stats.Global.TotalMedia);
            Assert.Equal(0, stats.Global.VideosWithAudio);
            Assert.Equal(1, stats.Global.VideosWithoutAudio);
            Assert.Equal(1, stats.Global.UniquePlayedMedia);
            Assert.Equal(4, stats.Global.TotalPlays);
            Assert.Equal(2, stats.Global.NeverPlayedMedia);
            var source = Assert.Single(stats.Sources);
            Assert.Equal(2, source.TotalVideos);
            Assert.Equal(1, source.TotalPhotos);
            Assert.Equal(180, source.TotalDurationSeconds);
            Assert.Equal(90, source.AverageDurationSeconds);

        }
        finally
        {
            if (Directory.Exists(appDataRoot))
            {
                Directory.Delete(appDataRoot, recursive: true);
            }
        }
    }

    [Fact]
    public void RecordPlayback_WhenRecentBackupExistsAtMax_ShouldSkipCreateAndDelete()
    {
        var appDataRoot = CreateTempAppDataRoot();
        try
        {
            SeedCoreSettings(appDataRoot, enabled: true, minimumGapMinutes: 360, numberOfBackups: 3);
            CatalogSeed.Write(
                appDataRoot,
                items:
                [
                    new SeedItem("item-1", @"C:\media\movie.mp4")
                    {
                        PlayCount = 2
                    }
                ]);

            var backupDir = Path.Combine(appDataRoot, "backups");
            Directory.CreateDirectory(backupDir);
            var backupA = Path.Combine(backupDir, "other.backup.a");
            var backupB = Path.Combine(backupDir, "other.backup.b");
            var backupC = Path.Combine(backupDir, "other.backup.c");
            File.WriteAllText(backupA, "{}");
            File.WriteAllText(backupB, "{}");
            File.WriteAllText(backupC, "{}");
            SetBackupTimestampUtc(backupA, DateTime.UtcNow.AddHours(-8));
            SetBackupTimestampUtc(backupB, DateTime.UtcNow.AddHours(-7));
            SetBackupTimestampUtc(backupC, DateTime.UtcNow.AddMinutes(-10));

            var service = new LibraryOperationsService(CatalogOpen.ServerHost(appDataRoot), NullLogger<LibraryOperationsService>.Instance, appDataRoot);
            var before = Directory.GetFiles(backupDir, "other.backup.*").OrderBy(path => path).ToArray();
            _ = service.RecordPlayback("item-1");
            var after = Directory.GetFiles(backupDir, "other.backup.*").OrderBy(path => path).ToArray();

            Assert.Equal(before, after);
        }
        finally
        {
            LibraryCatalogBackup.WaitForPending();
            if (Directory.Exists(appDataRoot))
            {
                Directory.Delete(appDataRoot, recursive: true);
            }
        }
    }

    [Fact]
    public void RecordPlayback_WhenRecentSqliteBackupExists_SkipsCreateAndTrim()
    {
        var appDataRoot = CreateTempAppDataRoot();
        try
        {
            SeedCoreSettings(appDataRoot, enabled: true, minimumGapMinutes: 360, numberOfBackups: 1);
            CatalogSeed.Write(
                appDataRoot,
                items:
                [
                    new SeedItem("item-1", @"C:\media\movie.mp4")
                    {
                        PlayCount = 2
                    }
                ]);

            var service = new LibraryOperationsService(CatalogOpen.ServerHost(appDataRoot), NullLogger<LibraryOperationsService>.Instance, appDataRoot);
            var backupDir = Path.Combine(appDataRoot, "backups");
            var before = Assert.Single(Directory.GetFiles(backupDir, "library.db.backup.*"));
            var bytes = File.ReadAllBytes(before);
            _ = service.RecordPlayback("item-1");
            LibraryCatalogBackup.WaitForPending();
            var after = Assert.Single(Directory.GetFiles(backupDir, "library.db.backup.*"));
            Assert.Equal(before, after);
            Assert.Equal(bytes, File.ReadAllBytes(after));
        }
        finally
        {
            LibraryCatalogBackup.WaitForPending();
            if (Directory.Exists(appDataRoot))
            {
                Directory.Delete(appDataRoot, recursive: true);
            }
        }
    }

    [Fact]
    public void RecordPlayback_WhenBackupGapIsSatisfied_DoesNotTrimOtherBackups()
    {
        var appDataRoot = CreateTempAppDataRoot();
        try
        {
            SeedCoreSettings(appDataRoot, enabled: true, minimumGapMinutes: 60, numberOfBackups: 3);
            CatalogSeed.Write(
                appDataRoot,
                items:
                [
                    new SeedItem("item-1", @"C:\media\movie.mp4")
                    {
                        PlayCount = 2
                    }
                ]);

            var backupDir = Path.Combine(appDataRoot, "backups");
            Directory.CreateDirectory(backupDir);
            var backupA = Path.Combine(backupDir, "other.backup.a");
            var backupB = Path.Combine(backupDir, "other.backup.b");
            var backupC = Path.Combine(backupDir, "other.backup.c");
            File.WriteAllText(backupA, "{}");
            File.WriteAllText(backupB, "{}");
            File.WriteAllText(backupC, "{}");
            SetBackupTimestampUtc(backupA, DateTime.UtcNow.AddHours(-12));
            SetBackupTimestampUtc(backupB, DateTime.UtcNow.AddHours(-8));
            SetBackupTimestampUtc(backupC, DateTime.UtcNow.AddHours(-7));

            var service = new LibraryOperationsService(CatalogOpen.ServerHost(appDataRoot), NullLogger<LibraryOperationsService>.Instance, appDataRoot);
            foreach (var existing in Directory.GetFiles(backupDir, "library.db.backup.*"))
            {
                SetBackupTimestampUtc(existing, DateTime.UtcNow.AddHours(-3));
            }

            _ = service.RecordPlayback("item-1");
            LibraryCatalogBackup.WaitForPending();
            var after = Directory.GetFiles(backupDir, "other.backup.*").OrderBy(path => path).ToArray();

            Assert.Equal([backupA, backupB, backupC], after);
            var checkpoint = Directory.GetFiles(backupDir, "library.db.backup.*")
                .OrderBy(File.GetLastWriteTimeUtc)
                .Last();
            Assert.False(File.Exists(checkpoint + "-wal"));
            var copy = ReelRoulette.Core.Library.LibraryCatalogStore.Read(checkpoint);
            Assert.Equal(3, Assert.Single(copy.Items).PlayCount);
        }
        finally
        {
            LibraryCatalogBackup.WaitForPending();
            if (Directory.Exists(appDataRoot))
            {
                Directory.Delete(appDataRoot, recursive: true);
            }
        }
    }

    [Fact]
    public void RecordPlayback_WhenBackupGapIsShortened_CreatesACheckpoint()
    {
        var appDataRoot = CreateTempAppDataRoot();
        try
        {
            SeedCoreSettings(appDataRoot, enabled: true, minimumGapMinutes: 360, numberOfBackups: 8);
            CatalogSeed.Write(
                appDataRoot,
                items:
                [
                    new SeedItem("item-1", @"C:\media\movie.mp4")
                    {
                        PlayCount = 1
                    }
                ]);

            var service = new LibraryOperationsService(CatalogOpen.ServerHost(appDataRoot), NullLogger<LibraryOperationsService>.Instance, appDataRoot);
            var backupDir = Path.Combine(appDataRoot, "backups");
            foreach (var existing in Directory.GetFiles(backupDir, "library.db.backup.*"))
            {
                SetBackupTimestampUtc(existing, DateTime.UtcNow.AddMinutes(-90));
            }

            _ = service.RecordPlayback("item-1");
            LibraryCatalogBackup.WaitForPending();
            Assert.Single(ListCatalogBackupFiles(backupDir));

            SeedCoreSettings(appDataRoot, enabled: true, minimumGapMinutes: 60, numberOfBackups: 8);
            _ = service.RecordPlayback("item-1");
            LibraryCatalogBackup.WaitForPending();
            var checkpoint = ListCatalogBackupFiles(backupDir)
                .OrderBy(File.GetLastWriteTimeUtc)
                .Last();
            var copy = ReelRoulette.Core.Library.LibraryCatalogStore.Read(checkpoint);
            Assert.Equal(3, Assert.Single(copy.Items).PlayCount);
        }
        finally
        {
            LibraryCatalogBackup.WaitForPending();
            if (Directory.Exists(appDataRoot))
            {
                Directory.Delete(appDataRoot, recursive: true);
            }
        }
    }

    [Fact]
    public void DeferredCatalogWrites_CheckpointTheLatestRowsAfterRelease()
    {
        var appDataRoot = CreateTempAppDataRoot();
        try
        {
            SeedCoreSettings(appDataRoot, enabled: true, minimumGapMinutes: 60, numberOfBackups: 8);
            CatalogSeed.Write(
                appDataRoot,
                items:
                [
                    new SeedItem("item-1", @"C:\media\movie.mp4")
                    {
                        PlayCount = 1
                    }
                ]);

            var service = new LibraryOperationsService(CatalogOpen.ServerHost(appDataRoot), NullLogger<LibraryOperationsService>.Instance, appDataRoot);
            var backupDir = Path.Combine(appDataRoot, "backups");
            foreach (var existing in Directory.GetFiles(backupDir, "library.db.backup.*"))
            {
                SetBackupTimestampUtc(existing, DateTime.UtcNow.AddHours(-3));
            }

            var databasePath = Path.Combine(appDataRoot, "library.db");
            using (LibraryCatalogBackup.Defer(databasePath))
            {
                _ = service.RecordPlayback("item-1");
                LibraryCatalogBackup.WaitForPending();
                _ = service.RecordPlayback("item-1");
                LibraryCatalogBackup.WaitForPending();
                var during = ListCatalogBackupFiles(backupDir)
                    .OrderBy(File.GetLastWriteTimeUtc)
                    .Last();
                var duringCopy = ReelRoulette.Core.Library.LibraryCatalogStore.Read(during);
                Assert.Equal(1, Assert.Single(duringCopy.Items).PlayCount);
            }

            LibraryCatalogBackup.WaitForPending();
            var checkpoint = ListCatalogBackupFiles(backupDir)
                .OrderBy(File.GetLastWriteTimeUtc)
                .Last();
            var copy = ReelRoulette.Core.Library.LibraryCatalogStore.Read(checkpoint);
            Assert.Equal(3, Assert.Single(copy.Items).PlayCount);
        }
        finally
        {
            LibraryCatalogBackup.WaitForPending();
            if (Directory.Exists(appDataRoot))
            {
                Directory.Delete(appDataRoot, recursive: true);
            }
        }
    }

    [Fact]
    public void RecordPlayback_WhenANewerBackupCannotBeOpened_UsesTheHealthyBackupAge()
    {
        var appDataRoot = CreateTempAppDataRoot();
        string? blocked = null;
        try
        {
            SeedCoreSettings(appDataRoot, enabled: true, minimumGapMinutes: 60, numberOfBackups: 8);
            CatalogSeed.Write(
                appDataRoot,
                items:
                [
                    new SeedItem("item-1", @"C:\media\movie.mp4")
                    {
                        PlayCount = 1
                    }
                ]);

            var service = new LibraryOperationsService(CatalogOpen.ServerHost(appDataRoot), NullLogger<LibraryOperationsService>.Instance, appDataRoot);
            var backupDir = Path.Combine(appDataRoot, "backups");
            foreach (var existing in ListCatalogBackupFiles(backupDir))
            {
                SetBackupTimestampUtc(existing, DateTime.UtcNow.AddHours(-3));
            }

            if (!OperatingSystem.IsLinux() && !OperatingSystem.IsMacOS())
            {
                return;
            }

            blocked = Path.Combine(backupDir, "library.db.backup.blocked");
            File.WriteAllText(blocked, "not a database");
            SetBackupTimestampUtc(blocked, DateTime.UtcNow);
            File.SetUnixFileMode(blocked, UnixFileMode.None);

            _ = service.RecordPlayback("item-1");
            LibraryCatalogBackup.WaitForPending();
            Assert.True(File.Exists(blocked));
            var checkpoint = ListCatalogBackupFiles(backupDir)
                .Where(path => !string.Equals(path, blocked, StringComparison.Ordinal))
                .OrderBy(File.GetLastWriteTimeUtc)
                .Last();
            var copy = ReelRoulette.Core.Library.LibraryCatalogStore.Read(checkpoint);
            Assert.Equal(2, Assert.Single(copy.Items).PlayCount);
        }
        finally
        {
            if (blocked != null && File.Exists(blocked) && (OperatingSystem.IsLinux() || OperatingSystem.IsMacOS()))
            {
                File.SetUnixFileMode(blocked, UnixFileMode.UserRead | UnixFileMode.UserWrite);
            }

            LibraryCatalogBackup.WaitForPending();
            if (Directory.Exists(appDataRoot))
            {
                Directory.Delete(appDataRoot, recursive: true);
            }
        }
    }

    [Fact]
    public void TryCreate_KeepsABackupFileItDoesNotRecognize()
    {
        var appDataRoot = CreateTempAppDataRoot();
        try
        {
            SeedCoreSettings(appDataRoot, enabled: true, minimumGapMinutes: 60, numberOfBackups: 8);
            CatalogSeed.Write(
                appDataRoot,
                items:
                [
                    new SeedItem("item-1", @"C:\media\movie.mp4")
                    {
                        PlayCount = 1
                    }
                ]);

            var backupDir = Path.Combine(appDataRoot, "backups");
            Directory.CreateDirectory(backupDir);

            // Written just now, so it would block the copy if it counted toward the gap.
            var partial = Path.Combine(backupDir, "library.db.backup.partial");
            File.WriteAllText(partial, "not a database");
            LibraryCatalogBackup.TryCreate(
                Path.Combine(appDataRoot, "library.db"),
                appDataRoot,
                NullLogger.Instance);

            Assert.Equal("not a database", File.ReadAllText(partial));
            var backup = Assert.Single(
                ListCatalogBackupFiles(backupDir),
                path => !string.Equals(path, partial, StringComparison.Ordinal));
            Assert.Equal(
                ReelRoulette.Core.Library.LibraryCatalogStore.CatalogFileInspection.Usable,
                ReelRoulette.Core.Library.LibraryCatalogStore.InspectCatalogFile(backup));
        }
        finally
        {
            if (Directory.Exists(appDataRoot))
            {
                Directory.Delete(appDataRoot, recursive: true);
            }
        }
    }

    // Daily retention left out of the settings, as in a file an older version saved, or set to 0 keeps the count limit's
    // rotation alone.
    [Theory]
    [InlineData(null)]
    [InlineData(0)]
    public void Rotation_KeepsOtherVersionAndUnrecognizedBackups_AndDoesNotCountThem(int? dailyBackupDays)
    {
        var appDataRoot = CreateTempAppDataRoot();
        try
        {
            SeedCoreSettings(appDataRoot, enabled: true, minimumGapMinutes: 60, numberOfBackups: 2, dailyBackupDays);
            CatalogSeed.Write(appDataRoot, items: [new SeedItem("item-1", @"C:\media\movie.mp4")]);
            var backupDir = Path.Combine(appDataRoot, "backups");
            var oldest = SeedBackup(backupDir, "library.db.backup.current-oldest", LibraryCatalogStore.SchemaVersion, DateTime.UtcNow.AddHours(-5));
            var middle = SeedBackup(backupDir, "library.db.backup.current-middle", LibraryCatalogStore.SchemaVersion, DateTime.UtcNow.AddHours(-4));
            var newest = SeedBackup(backupDir, "library.db.backup.current-newest", LibraryCatalogStore.SchemaVersion, DateTime.UtcNow.AddHours(-3));

            // Each is older than every current backup, so rotation would take them first if they counted
            // toward the limit, and one is recent, so it would block the copy if it counted toward the gap.
            var others = SeedOtherBackups(backupDir, DateTime.UtcNow.AddHours(-6), DateTime.UtcNow.AddMinutes(-1));
            var othersBefore = SnapshotFiles(others);

            LibraryCatalogBackup.TryCreate(Path.Combine(appDataRoot, "library.db"), appDataRoot, NullLogger.Instance);

            Assert.Equal(othersBefore, SnapshotFiles(others));
            Assert.False(File.Exists(oldest));
            Assert.False(File.Exists(middle));
            Assert.True(File.Exists(newest));
            var current = ListCatalogBackupFiles(backupDir)
                .Where(path => LibraryCatalogStore.InspectCatalogFile(path) == LibraryCatalogStore.CatalogFileInspection.Usable)
                .ToList();
            Assert.Equal(2, current.Count);
            Assert.Contains(newest, current);
        }
        finally
        {
            if (Directory.Exists(appDataRoot))
            {
                Directory.Delete(appDataRoot, recursive: true);
            }
        }
    }

    // With a count limit of 2 and 3 days, the two newest current-version backups stay, and so does the newest backup of
    // each of the last 3 dates, today included.
    [Fact]
    public void Rotation_WithDailyRetention_KeepsTheCountLimitAndTheNewestBackupOfEachDateInTheWindow()
    {
        var appDataRoot = CreateTempAppDataRoot();
        try
        {
            SeedCoreSettings(appDataRoot, enabled: true, minimumGapMinutes: 60, numberOfBackups: 2, dailyBackupDays: 3);
            CatalogSeed.Write(appDataRoot, items: [new SeedItem("item-1", @"C:\media\movie.mp4")]);
            var backupDir = Path.Combine(appDataRoot, "backups");
            var current = LibraryCatalogStore.SchemaVersion;
            var beforeWindow = SeedNamedBackup(backupDir, current, June(11, 10));
            var dayBeforeWindow = SeedNamedBackup(backupDir, current, June(12, 22));
            var firstDayEarly = SeedNamedBackup(backupDir, current, June(13, 8));
            var firstDayLate = SeedNamedBackup(backupDir, current, June(13, 20));
            var secondDayEarly = SeedNamedBackup(backupDir, current, June(14, 9));
            var secondDayLate = SeedNamedBackup(backupDir, current, June(14, 15));
            var todayEarly = SeedNamedBackup(backupDir, current, June(15, 6));
            var todayLater = SeedNamedBackup(backupDir, current, June(15, 10));

            LibraryCatalogBackup.TryCreate(Path.Combine(appDataRoot, "library.db"), appDataRoot, NullLogger.Instance, RotationClock());

            // The new backup is today's newest, so the next newest stays only for the count limit.
            Assert.Equal(
                new[] { WrittenBackup(backupDir), todayLater, secondDayLate, firstDayLate }.Order(StringComparer.Ordinal),
                ListCatalogBackupFiles(backupDir).Order(StringComparer.Ordinal));
            Assert.All(
                [beforeWindow, dayBeforeWindow, firstDayEarly, secondDayEarly, todayEarly],
                path => Assert.False(File.Exists(path)));
        }
        finally
        {
            Cleanup(appDataRoot);
        }
    }

    // Older-version backups don't count toward the limit, but each is kept while it is its date's newest backup in the
    // window, and goes once its date leaves the window.
    [Fact]
    public void Rotation_WithDailyRetention_AgesOutOlderVersionBackups()
    {
        var appDataRoot = CreateTempAppDataRoot();
        try
        {
            SeedCoreSettings(appDataRoot, enabled: true, minimumGapMinutes: 60, numberOfBackups: 1, dailyBackupDays: 3);
            CatalogSeed.Write(appDataRoot, items: [new SeedItem("item-1", @"C:\media\movie.mp4")]);
            var backupDir = Path.Combine(appDataRoot, "backups");
            var current = LibraryCatalogStore.SchemaVersion;
            var older = LibraryCatalogStore.SchemaVersion - 1;
            var oldest = LibraryCatalogStore.OldestUpgradableSchemaVersion;
            var olderLongAgo = SeedNamedBackup(backupDir, oldest, June(10, 9));
            var olderDayBeforeWindow = SeedNamedBackup(backupDir, older, June(12, 23, 59));
            var currentFirstDay = SeedNamedBackup(backupDir, current, June(13, 8));
            var olderFirstDay = SeedNamedBackup(backupDir, older, June(13, 9));
            var olderSecondDay = SeedNamedBackup(backupDir, oldest, June(14, 8));
            var currentSecondDay = SeedNamedBackup(backupDir, current, June(14, 9));
            Assert.All(
                [olderLongAgo, olderDayBeforeWindow, olderFirstDay, olderSecondDay],
                path => Assert.Equal(LibraryCatalogStore.CatalogFileInspection.Older, LibraryCatalogStore.InspectCatalogFile(path)));

            LibraryCatalogBackup.TryCreate(Path.Combine(appDataRoot, "library.db"), appDataRoot, NullLogger.Instance, RotationClock());

            Assert.Equal(
                new[] { WrittenBackup(backupDir), olderFirstDay, currentSecondDay }.Order(StringComparer.Ordinal),
                ListCatalogBackupFiles(backupDir).Order(StringComparer.Ordinal));
            Assert.All(
                [olderLongAgo, olderDayBeforeWindow, currentFirstDay, olderSecondDay],
                path => Assert.False(File.Exists(path)));
        }
        finally
        {
            Cleanup(appDataRoot);
        }
    }

    // Each is dated before the window, so daily retention would take it if it handled it.
    [Theory]
    [InlineData(0)]
    [InlineData(3)]
    public void Rotation_LeavesNewerVersionUnreadableAndUnrecognizedFilesByteIdentical(int dailyBackupDays)
    {
        var appDataRoot = CreateTempAppDataRoot();
        try
        {
            SeedCoreSettings(appDataRoot, enabled: true, minimumGapMinutes: 60, numberOfBackups: 1, dailyBackupDays);
            CatalogSeed.Write(appDataRoot, items: [new SeedItem("item-1", @"C:\media\movie.mp4")]);
            var backupDir = Path.Combine(appDataRoot, "backups");
            var newer = SeedNamedBackup(backupDir, LibraryCatalogStore.SchemaVersion + 1, June(1, 9));
            var belowOldestUpgradable = SeedNamedBackup(backupDir, LibraryCatalogStore.OldestUpgradableSchemaVersion - 1, June(2, 9));
            var notADatabase = Path.Combine(backupDir, "library.db.backup." + BackupFileNaming.FormatForBackupSuffix(June(3, 9)));
            File.WriteAllText(notADatabase, "not a database");
            SetBackupTimestampUtc(notADatabase, June(3, 9).UtcDateTime);
            var partial = Path.Combine(backupDir, "library.db.backup.partial");
            File.WriteAllText(partial, "not a database");
            SetBackupTimestampUtc(partial, June(3, 10).UtcDateTime);
            var unrelated = Path.Combine(backupDir, "notes.txt");
            File.WriteAllText(unrelated, "kept by hand");
            SetBackupTimestampUtc(unrelated, June(3, 11).UtcDateTime);
            var trimmed = SeedNamedBackup(backupDir, LibraryCatalogStore.SchemaVersion, June(4, 9));
            List<string> untouched = [newer, belowOldestUpgradable, notADatabase, partial, unrelated];
            string? unreadable = null;
            if ((OperatingSystem.IsLinux() || OperatingSystem.IsMacOS()) && !FilePermissions.AreIgnored)
            {
                unreadable = SeedNamedBackup(backupDir, LibraryCatalogStore.SchemaVersion, June(5, 9));
                untouched.Add(unreadable);
            }

            var before = SnapshotFiles(untouched);
            if (unreadable != null && !OperatingSystem.IsWindows())
            {
                File.SetUnixFileMode(unreadable, UnixFileMode.None);
                Assert.Equal(LibraryCatalogStore.CatalogFileInspection.Unavailable, LibraryCatalogStore.InspectCatalogFile(unreadable));
            }

            LibraryCatalogBackup.TryCreate(Path.Combine(appDataRoot, "library.db"), appDataRoot, NullLogger.Instance, RotationClock());

            if (unreadable != null && !OperatingSystem.IsWindows())
            {
                File.SetUnixFileMode(unreadable, UnixFileMode.UserRead | UnixFileMode.UserWrite);
            }

            Assert.Equal(before, SnapshotFiles(untouched));
            Assert.False(File.Exists(trimmed));
            Assert.True(File.Exists(WrittenBackup(backupDir)));
        }
        finally
        {
            Cleanup(appDataRoot);
        }
    }

    // A backup named for 23:30 at UTC-8 on the 14th was written at 07:30 UTC on the 15th, so in a UTC zone it is one of
    // the 15th's backups, behind the one just written, and the 14th's newest is the one named for 20:00 UTC.
    [Fact]
    public void Rotation_WithDailyRetention_DatesABackupByTheInstantItsNameRecords()
    {
        var appDataRoot = CreateTempAppDataRoot();
        try
        {
            SeedCoreSettings(appDataRoot, enabled: true, minimumGapMinutes: 60, numberOfBackups: 1, dailyBackupDays: 2);
            CatalogSeed.Write(appDataRoot, items: [new SeedItem("item-1", @"C:\media\movie.mp4")]);
            var backupDir = Path.Combine(appDataRoot, "backups");
            var current = LibraryCatalogStore.SchemaVersion;

            // Both copied on the 15th, so their file times would put them on the same date.
            var copiedAt = June(15, 8).UtcDateTime;
            var lateEveningAtUtcMinus8 = SeedNamedBackup(
                backupDir,
                current,
                new DateTimeOffset(2025, 6, 14, 23, 30, 0, TimeSpan.FromHours(-8)),
                copiedAt);
            var eveningAtUtc = SeedNamedBackup(backupDir, current, June(14, 20), copiedAt);

            LibraryCatalogBackup.TryCreate(Path.Combine(appDataRoot, "library.db"), appDataRoot, NullLogger.Instance, RotationClock());

            Assert.Equal(
                new[] { WrittenBackup(backupDir), eveningAtUtc }.Order(StringComparer.Ordinal),
                ListCatalogBackupFiles(backupDir).Order(StringComparer.Ordinal));
            Assert.False(File.Exists(lateEveningAtUtcMinus8));
        }
        finally
        {
            Cleanup(appDataRoot);
        }
    }

    // In a zone five hours behind UTC, a backup named for 03:00 UTC on the 15th was written late on the 14th there.
    [Fact]
    public void Rotation_WithDailyRetention_DatesABackupInTheServersTimeZone()
    {
        var appDataRoot = CreateTempAppDataRoot();
        try
        {
            SeedCoreSettings(appDataRoot, enabled: true, minimumGapMinutes: 60, numberOfBackups: 1, dailyBackupDays: 2);
            CatalogSeed.Write(appDataRoot, items: [new SeedItem("item-1", @"C:\media\movie.mp4")]);
            var backupDir = Path.Combine(appDataRoot, "backups");
            var current = LibraryCatalogStore.SchemaVersion;
            var fiveHoursBehind = TimeSpan.FromHours(-5);
            var copiedAt = June(15, 8).UtcDateTime;
            var earlyUtcOnThe15th = SeedNamedBackup(backupDir, current, June(15, 3), copiedAt);
            var eveningLocalOnThe14th = SeedNamedBackup(backupDir, current, new DateTimeOffset(2025, 6, 14, 20, 0, 0, fiveHoursBehind), copiedAt);
            var clock = new TestClock(new DateTimeOffset(2025, 6, 15, 12, 0, 0, fiveHoursBehind), TestClock.FiveHoursBehindUtc);

            LibraryCatalogBackup.TryCreate(Path.Combine(appDataRoot, "library.db"), appDataRoot, NullLogger.Instance, clock);

            var written = Path.Combine(backupDir, "library.db.backup.2025-06-15_12-00-00_m0500");
            Assert.Equal(
                new[] { written, earlyUtcOnThe15th }.Order(StringComparer.Ordinal),
                ListCatalogBackupFiles(backupDir).Order(StringComparer.Ordinal));
            Assert.False(File.Exists(eveningLocalOnThe14th));
        }
        finally
        {
            Cleanup(appDataRoot);
        }
    }

    [Fact]
    public void Rotation_WithDailyRetention_DatesABackupWithoutATimeInItsNameByItsFileTime()
    {
        var appDataRoot = CreateTempAppDataRoot();
        try
        {
            SeedCoreSettings(appDataRoot, enabled: true, minimumGapMinutes: 60, numberOfBackups: 1, dailyBackupDays: 2);
            CatalogSeed.Write(appDataRoot, items: [new SeedItem("item-1", @"C:\media\movie.mp4")]);
            var backupDir = Path.Combine(appDataRoot, "backups");
            var current = LibraryCatalogStore.SchemaVersion;
            var yesterday = SeedBackup(backupDir, "library.db.backup.copied-yesterday", current, June(14, 10).UtcDateTime);
            var beforeWindow = SeedBackup(backupDir, "library.db.backup.copied-earlier", current, June(13, 10).UtcDateTime);

            LibraryCatalogBackup.TryCreate(Path.Combine(appDataRoot, "library.db"), appDataRoot, NullLogger.Instance, RotationClock());

            Assert.Equal(
                new[] { WrittenBackup(backupDir), yesterday }.Order(StringComparer.Ordinal),
                ListCatalogBackupFiles(backupDir).Order(StringComparer.Ordinal));
            Assert.False(File.Exists(beforeWindow));
        }
        finally
        {
            Cleanup(appDataRoot);
        }
    }

    [Theory]
    [InlineData(null, 0)]
    [InlineData(7, 7)]
    [InlineData(400, 365)]
    [InlineData(-1, 0)]
    public void ReadSettings_ReadsTheDailyBackupDays_ClampedAndZeroWhenMissing(int? saved, int expected)
    {
        var appDataRoot = CreateTempAppDataRoot();
        try
        {
            SeedCoreSettings(appDataRoot, enabled: true, minimumGapMinutes: 60, numberOfBackups: 3, saved);

            var settings = LibraryCatalogBackup.ReadSettings(appDataRoot);

            Assert.Equal(expected, settings.DailyBackupDays);
            Assert.Equal(3, settings.NumberOfBackups);
        }
        finally
        {
            Cleanup(appDataRoot);
        }
    }

    [Fact]
    public void ReadSettings_TurnsDailyRetentionOff_WhenTheFileCannotBeParsed()
    {
        var appDataRoot = CreateTempAppDataRoot();
        try
        {
            File.WriteAllText(Path.Combine(appDataRoot, "core-settings.json"), """{"backup": {"dailyBackupDays": 30""");

            Assert.Equal(0, LibraryCatalogBackup.ReadSettings(appDataRoot).DailyBackupDays);
        }
        finally
        {
            Cleanup(appDataRoot);
        }
    }

    [Fact]
    public void Rotation_WhenTheGapBlocksACopy_KeepsOtherVersionAndUnrecognizedBackups()
    {
        var appDataRoot = CreateTempAppDataRoot();
        try
        {
            SeedCoreSettings(appDataRoot, enabled: true, minimumGapMinutes: 60, numberOfBackups: 1);
            CatalogSeed.Write(appDataRoot, items: [new SeedItem("item-1", @"C:\media\movie.mp4")]);
            var backupDir = Path.Combine(appDataRoot, "backups");
            var recent = SeedBackup(backupDir, "library.db.backup.current-recent", LibraryCatalogStore.SchemaVersion, DateTime.UtcNow.AddMinutes(-5));
            var others = SeedOtherBackups(backupDir, DateTime.UtcNow.AddHours(-6), DateTime.UtcNow.AddHours(-5));
            string[] seeded = [.. others, recent];
            var before = SnapshotFiles(seeded);

            LibraryCatalogBackup.TryCreate(Path.Combine(appDataRoot, "library.db"), appDataRoot, NullLogger.Instance);

            Assert.Equal(before, SnapshotFiles(seeded));
            Assert.Equal(
                seeded.Order(StringComparer.Ordinal).ToArray(),
                ListCatalogBackupFiles(backupDir).Order(StringComparer.Ordinal).ToArray());
        }
        finally
        {
            if (Directory.Exists(appDataRoot))
            {
                Directory.Delete(appDataRoot, recursive: true);
            }
        }
    }

    [Fact]
    public void TryCreate_LeavesABackupThatCannotBeOpened()
    {
        var appDataRoot = CreateTempAppDataRoot();
        string? blocked = null;
        try
        {
            SeedCoreSettings(appDataRoot, enabled: true, minimumGapMinutes: 60, numberOfBackups: 8);
            CatalogSeed.Write(appDataRoot);

            LibraryCatalogBackup.TryCreate(
                Path.Combine(appDataRoot, "library.db"),
                appDataRoot,
                NullLogger.Instance);
            var backupDir = Path.Combine(appDataRoot, "backups");
            blocked = Assert.Single(
                Directory.GetFiles(backupDir, "library.db.backup.*"),
                path => !path.EndsWith("-wal", StringComparison.Ordinal) &&
                        !path.EndsWith("-shm", StringComparison.Ordinal) &&
                        !path.EndsWith("-journal", StringComparison.Ordinal));
            if ((!OperatingSystem.IsLinux() && !OperatingSystem.IsMacOS()) || FilePermissions.AreIgnored)
            {
                return;
            }

            File.SetUnixFileMode(blocked, UnixFileMode.None);
            Assert.Equal(
                ReelRoulette.Core.Library.LibraryCatalogStore.CatalogFileInspection.Unavailable,
                ReelRoulette.Core.Library.LibraryCatalogStore.InspectCatalogFile(blocked));
            LibraryCatalogBackup.TryCreate(
                Path.Combine(appDataRoot, "library.db"),
                appDataRoot,
                NullLogger.Instance);
            Assert.True(File.Exists(blocked));
        }
        finally
        {
            if (blocked != null && File.Exists(blocked) && (OperatingSystem.IsLinux() || OperatingSystem.IsMacOS()))
            {
                File.SetUnixFileMode(blocked, UnixFileMode.UserRead | UnixFileMode.UserWrite);
            }

            if (Directory.Exists(appDataRoot))
            {
                Directory.Delete(appDataRoot, recursive: true);
            }
        }
    }

    [Fact]
    public void ApplyDuplicateSelection_ShouldPersistRemovedItems_AndKeepProjectionParity()
    {
        var appDataRoot = CreateTempAppDataRoot();
        try
        {
            SeedCoreSettings(appDataRoot, enabled: true, minimumGapMinutes: 360, numberOfBackups: 8);
            var mediaDir = Path.Combine(appDataRoot, "media");
            Directory.CreateDirectory(mediaDir);
            var keepPath = Path.Combine(mediaDir, "keep.mp4");
            var removePath = Path.Combine(mediaDir, "remove.mp4");
            var missingPath = Path.Combine(mediaDir, "missing.mp4");
            File.WriteAllText(keepPath, "keep");
            File.WriteAllText(removePath, "remove");

            CatalogSeed.Write(
                appDataRoot,
                items:
                [
                    new SeedItem("keep-1", keepPath)
                    {
                        IsFavorite = true
                    },
                    new SeedItem("remove-1", removePath),
                    new SeedItem("missing-1", missingPath)
                ]);

            var host = LibraryCatalogHost.Open(appDataRoot);
            var service = new LibraryOperationsService(host, NullLogger<LibraryOperationsService>.Instance, appDataRoot);
            var skipped = service.ApplyDuplicateSelection(new ReelRoulette.Server.Contracts.DuplicateApplyRequest
            {
                Selections =
                [
                    new ReelRoulette.Server.Contracts.DuplicateApplySelection
                    {
                        KeepItemId = "missing-keep",
                        ItemIds = ["keep-1", "remove-1"]
                    }
                ]
            }, out var skippedRemoved);
            Assert.Equal(0, skipped.RemovedFromLibrary);
            Assert.Empty(skippedRemoved);
            Assert.True(File.Exists(removePath));

            var response = service.ApplyDuplicateSelection(new ReelRoulette.Server.Contracts.DuplicateApplyRequest
            {
                Selections =
                [
                    new ReelRoulette.Server.Contracts.DuplicateApplySelection
                    {
                        KeepItemId = "keep-1",
                        ItemIds = ["keep-1", "remove-1", "missing-1"]
                    }
                ]
            }, out var removedItemIds);

            Assert.Equal(1, response.DeletedOnDisk);
            Assert.Equal(["remove-1"], removedItemIds);
            Assert.Equal(1, response.RemovedFromLibrary);
            var failure = Assert.Single(response.Failures);
            Assert.Equal(missingPath, failure.FullPath);
            Assert.Equal("The file isn't on disk.", failure.Reason);
            Assert.False(File.Exists(removePath));
            Assert.True(File.Exists(keepPath));

            var items = LoadLibrary(appDataRoot).Items;
            Assert.Equal(["keep-1", "missing-1"], items.Select(item => item.Id).ToArray());

            var keptState = host.Session.ReadItemState("keep-1")!;
            Assert.Equal(keepPath, keptState.FullPath);
            Assert.True(keptState.IsFavorite);
            Assert.False(keptState.IsBlacklisted);
            Assert.Null(host.Session.ReadItemState("remove-1"));
        }
        finally
        {
            if (Directory.Exists(appDataRoot))
            {
                Directory.Delete(appDataRoot, recursive: true);
            }
        }
    }

    [Fact]
    public void GetLibraryStats_EmptyDisplayNameWithTrailingSlashRoot_DerivesFolderNameWithoutPersisting()
    {
        var appDataRoot = CreateTempAppDataRoot();
        const string storedRoot = "/mnt/nas/multimedia/YouTube/";
        try
        {
            SeedCoreSettings(appDataRoot, enabled: true, minimumGapMinutes: 360, numberOfBackups: 8);
            CatalogSeed.Write(
                appDataRoot,
                sources: [new SeedSource("src-yt", storedRoot)]);

            var host = LibraryCatalogHost.Open(appDataRoot);
            var service = new LibraryOperationsService(host, NullLogger<LibraryOperationsService>.Instance, appDataRoot);
            var stats = service.GetLibraryStats();
            var source = Assert.Single(stats.Sources);
            Assert.Equal("YouTube", source.DisplayName);
            Assert.Equal(storedRoot, source.RootPath);

            var stored = Assert.Single(LoadLibrary(appDataRoot).Sources);
            Assert.Null(stored.DisplayName);
            Assert.Equal(storedRoot, stored.RootPath);
        }
        finally
        {
            if (Directory.Exists(appDataRoot))
            {
                Directory.Delete(appDataRoot, recursive: true);
            }
        }
    }

    [Fact]
    public void ScanAutoTags_ScopeFollowsFullLibraryFlag()
    {
        var appDataRoot = CreateTempAppDataRoot();
        try
        {
            CatalogSeed.Write(
                appDataRoot,
                sources:
                [
                    new SeedSource("on", "/media/on"),
                    new SeedSource("off", "/media/off", IsEnabled: false)
                ],
                tags: [new SeedTag("Holiday")],
                items:
                [
                    new SeedItem("a", "/media/on/Holiday-a.mp4")
                    {
                        SourceId = "on"
                    },
                    new SeedItem("kept", "/media/on/Holiday-kept.mp4")
                    {
                        SourceId = "on",
                        Tags = ["Holiday"]
                    },
                    new SeedItem("plain", "/media/on/plain.mp4")
                    {
                        SourceId = "on",
                        RelativePath = "clips/Holiday/plain.mp4"
                    },
                    new SeedItem("b", "/media/off/Holiday-b.mp4")
                    {
                        SourceId = "off"
                    },
                    new SeedItem("orphan", "/media/missing/Holiday-c.mp4")
                    {
                        SourceId = "missing"
                    }
                ]);

            var host = LibraryCatalogHost.Open(appDataRoot);
            var service = new LibraryOperationsService(host, NullLogger<LibraryOperationsService>.Instance, appDataRoot);
            var enabledOnly = service.ScanAutoTags(new AutoTagScanRequest { ScanFullLibrary = false });
            var enabledFiles = Assert.Single(enabledOnly.Rows).Files;
            Assert.Equal(
                ["/media/on/Holiday-a.mp4", "/media/on/Holiday-kept.mp4", "/media/on/plain.mp4"],
                enabledFiles.Select(file => file.FullPath).ToArray());
            Assert.Equal([true, false, true], enabledFiles.Select(file => file.NeedsChange).ToArray());
            Assert.Equal("clips/Holiday/plain.mp4", enabledFiles[2].DisplayPath);
            var enabledRow = Assert.Single(enabledOnly.Rows);
            Assert.Equal(3, enabledRow.TotalMatchedCount);
            Assert.Equal(2, enabledRow.WouldChangeCount);

            var full = service.ScanAutoTags(new AutoTagScanRequest { ScanFullLibrary = true });
            var fullPaths = full.Rows.SelectMany(row => row.Files).Select(file => file.FullPath).ToList();
            Assert.Equal(
                [
                    "/media/on/Holiday-a.mp4",
                    "/media/on/Holiday-kept.mp4",
                    "/media/on/plain.mp4",
                    "/media/off/Holiday-b.mp4",
                    "/media/missing/Holiday-c.mp4"
                ],
                fullPaths);
        }
        finally
        {
            if (Directory.Exists(appDataRoot))
            {
                Directory.Delete(appDataRoot, recursive: true);
            }
        }
    }

    [Fact]
    public void ScanAutoTags_WhenNoEnabledSources_ScansNothing()
    {
        var appDataRoot = CreateTempAppDataRoot();
        try
        {
            CatalogSeed.Write(
                appDataRoot,
                sources: [new SeedSource("off", "/media/off", IsEnabled: false)],
                tags: [new SeedTag("Holiday")],
                items:
                [
                    new SeedItem("b", "/media/off/Holiday-b.mp4")
                    {
                        SourceId = "off"
                    }
                ]);

            var host = LibraryCatalogHost.Open(appDataRoot);
            var service = new LibraryOperationsService(host, NullLogger<LibraryOperationsService>.Instance, appDataRoot);
            var response = service.ScanAutoTags(new AutoTagScanRequest { ScanFullLibrary = false });
            Assert.Empty(response.Rows);
        }
        finally
        {
            if (Directory.Exists(appDataRoot))
            {
                Directory.Delete(appDataRoot, recursive: true);
            }
        }
    }

    // A tag named after the source's own folder, or one above it, would otherwise match every file in the source.
    [Fact]
    public void ScanAutoTags_MatchesTheFileNameAndThePathInsideTheSource_NotTheSourceFolder()
    {
        var appDataRoot = CreateTempAppDataRoot();
        try
        {
            CatalogSeed.Write(
                appDataRoot,
                sources: [new SeedSource("videos", "/nas/media/Videos")],
                tags: [new SeedTag("media"), new SeedTag("Videos"), new SeedTag("Holiday"), new SeedTag("beach")],
                items:
                [
                    new SeedItem("plain", "/nas/media/Videos/plain.mp4")
                    {
                        SourceId = "videos",
                        RelativePath = "plain.mp4"
                    },
                    new SeedItem("nested", "/nas/media/Videos/Holiday/beach.mp4")
                    {
                        SourceId = "videos",
                        RelativePath = "Holiday/beach.mp4"
                    }
                ]);

            var host = LibraryCatalogHost.Open(appDataRoot);
            var service = new LibraryOperationsService(host, NullLogger<LibraryOperationsService>.Instance, appDataRoot);
            var response = service.ScanAutoTags(new AutoTagScanRequest { ScanFullLibrary = false });

            Assert.Equal(
                ["beach: nested", "Holiday: nested"],
                response.Rows.SelectMany(row => row.Files.Select(file => $"{row.TagName}: {file.ItemId}")).ToArray());
        }
        finally
        {
            if (Directory.Exists(appDataRoot))
            {
                Directory.Delete(appDataRoot, recursive: true);
            }
        }
    }

    [Fact]
    public void ApplyDuplicateSelection_NeverDeletesTheKeptFilesPath()
    {
        var appDataRoot = CreateTempAppDataRoot();
        try
        {
            var mediaDir = Path.Combine(appDataRoot, "media");
            Directory.CreateDirectory(mediaDir);
            var keepPath = Path.Combine(mediaDir, "clip.mp4");
            var copyPath = Path.Combine(mediaDir, "copy.mp4");
            File.WriteAllText(keepPath, "keep");
            File.WriteAllText(copyPath, "copy");

            // Overlapping sources give one file two rows; a path differing only in case is the same file where the
            // file system ignores case.
            CatalogSeed.Write(
                appDataRoot,
                items:
                [
                    new SeedItem("keep", keepPath),
                    new SeedItem("same", keepPath),
                    new SeedItem("upper", Path.Combine(mediaDir, "CLIP.MP4")),
                    new SeedItem("copy", copyPath)
                ]);

            var host = LibraryCatalogHost.Open(appDataRoot);
            var service = new LibraryOperationsService(host, NullLogger<LibraryOperationsService>.Instance, appDataRoot);
            var response = service.ApplyDuplicateSelection(new DuplicateApplyRequest
            {
                Selections = [new DuplicateApplySelection { KeepItemId = "keep", ItemIds = ["keep", "same", "upper", "copy"] }]
            }, out var removedItemIds);

            Assert.True(File.Exists(keepPath));
            Assert.False(File.Exists(copyPath));
            Assert.Equal(["copy"], removedItemIds);
            Assert.Equal((1, 1), (response.DeletedOnDisk, response.RemovedFromLibrary));
            Assert.Equal(["same", "upper"], response.Failures.Select(failure => failure.ItemId).Order(StringComparer.Ordinal).ToArray());
            Assert.All(response.Failures, failure => Assert.Equal("It is the same file as the one to keep.", failure.Reason));
            Assert.NotNull(host.Session.ReadItemState("same"));
            Assert.NotNull(host.Session.ReadItemState("upper"));
        }
        finally
        {
            Cleanup(appDataRoot);
        }
    }

    [Fact]
    public void ApplyDuplicateSelection_DeletesNothingInAGroupWhoseKeptFileIsGone()
    {
        var appDataRoot = CreateTempAppDataRoot();
        try
        {
            var mediaDir = Path.Combine(appDataRoot, "media");
            Directory.CreateDirectory(mediaDir);
            var copyA = Path.Combine(mediaDir, "copy-a.mp4");
            var copyB = Path.Combine(mediaDir, "copy-b.mp4");
            var otherKeep = Path.Combine(mediaDir, "other-keep.mp4");
            var otherCopy = Path.Combine(mediaDir, "other-copy.mp4");
            foreach (var path in new[] { copyA, copyB, otherKeep, otherCopy })
            {
                File.WriteAllText(path, Path.GetFileName(path));
            }

            CatalogSeed.Write(
                appDataRoot,
                items:
                [
                    new SeedItem("gone-keep", Path.Combine(mediaDir, "moved-away.mp4")),
                    new SeedItem("copy-a", copyA),
                    new SeedItem("copy-b", copyB),
                    new SeedItem("other-keep", otherKeep),
                    new SeedItem("other-copy", otherCopy)
                ]);

            var host = LibraryCatalogHost.Open(appDataRoot);
            var service = new LibraryOperationsService(host, NullLogger<LibraryOperationsService>.Instance, appDataRoot);
            var response = service.ApplyDuplicateSelection(new DuplicateApplyRequest
            {
                Selections =
                [
                    new DuplicateApplySelection { KeepItemId = "gone-keep", ItemIds = ["gone-keep", "copy-a", "copy-b"] },
                    new DuplicateApplySelection { KeepItemId = "other-keep", ItemIds = ["other-keep", "other-copy"] }
                ]
            }, out var removedItemIds);

            Assert.True(File.Exists(copyA));
            Assert.True(File.Exists(copyB));
            Assert.Equal(["other-copy"], removedItemIds);
            Assert.False(File.Exists(otherCopy));
            Assert.Equal(["copy-a", "copy-b"], response.Failures.Select(failure => failure.ItemId).Order(StringComparer.Ordinal).ToArray());
            Assert.All(
                response.Failures,
                failure => Assert.Equal("The file to keep isn't on disk or can't be read, so this group was left as it is.", failure.Reason));
            Assert.NotNull(host.Session.ReadItemState("copy-a"));
            Assert.NotNull(host.Session.ReadItemState("copy-b"));
        }
        finally
        {
            Cleanup(appDataRoot);
        }
    }

    [Fact]
    public void ScanDuplicates_SendsEachFilesRatingDateCreatedSizeAndTags()
    {
        var appDataRoot = CreateTempAppDataRoot();
        try
        {
            var written = new DateTime(2026, 3, 4, 5, 6, 7, DateTimeKind.Utc);
            CatalogSeed.Write(
                appDataRoot,
                items:
                [
                    Item("rated", "/media/rated.mp4", "fp-same", 1) with
                    {
                        RatingHalfStars = 7,
                        LastWriteTimeUtc = written,
                        FileSizeBytes = 5_000_000_000,
                        Tags = ["beta", "Gamma", "alpha"]
                    },
                    Item("plain", "/media/plain.mp4", "fp-same", 1)
                ]);

            var host = LibraryCatalogHost.Open(appDataRoot);
            var service = new LibraryOperationsService(host, NullLogger<LibraryOperationsService>.Instance, appDataRoot);
            var response = service.ScanDuplicates(new DuplicateScanRequest());

            var group = Assert.Single(response.Groups);
            var rated = Assert.Single(group.Items, item => item.ItemId == "rated");
            Assert.Equal(3.5, rated.Rating);
            Assert.Equal(written, rated.DateCreatedUtc);
            Assert.Equal(5_000_000_000, rated.FileSizeBytes);
            Assert.Equal(["alpha", "beta", "Gamma"], rated.Tags);
            var plain = Assert.Single(group.Items, item => item.ItemId == "plain");
            Assert.Empty(plain.Tags);

            var json = OpenApiSpec.SerializeAsServer(response).GetProperty("groups")[0].GetProperty("items");
            var ratedJson = json.EnumerateArray().Single(item => item.GetProperty("itemId").GetString() == "rated");
            Assert.Equal(3.5, ratedJson.GetProperty("rating").GetDouble());
            Assert.Equal(written, ratedJson.GetProperty("dateCreatedUtc").GetDateTime().ToUniversalTime());
            Assert.Equal(5_000_000_000, ratedJson.GetProperty("fileSizeBytes").GetInt64());
            var plainJson = json.EnumerateArray().Single(item => item.GetProperty("itemId").GetString() == "plain");
            Assert.False(plainJson.TryGetProperty("rating", out _));
            Assert.False(plainJson.TryGetProperty("dateCreatedUtc", out _));
            Assert.False(plainJson.TryGetProperty("fileSizeBytes", out _));
            Assert.Equal(0, plainJson.GetProperty("tags").GetArrayLength());
        }
        finally
        {
            Cleanup(appDataRoot);
        }
    }

    [Fact]
    public void ScanDuplicates_HonorsIntegerFingerprintStatus()
    {
        var appDataRoot = CreateTempAppDataRoot();
        try
        {
            var readyA = Item("ready-a", "/media/ready-a.mp4", "fp-ready", 1) with
            {
                IsFavorite = true,
                PlayCount = 4,
                Tags = ["One", "Two"]
            };
            CatalogSeed.Write(
                appDataRoot,
                items:
                [
                    readyA,
                    Item("ready-b", "/media/ready-b.mp4", "fp-ready", 1),
                    Item("pending-1", "/media/pending.mp4", "fp-pending", 0),
                    Item("stale-1", "/media/stale.mp4", "fp-stale", 3),
                    Item("failed-1", "/media/failed.mp4", null, 2),
                    Item("unset-a", "/media/unset-a.mp4", "fp-unset", null),
                    Item("unset-b", "/media/unset-b.mp4", "fp-unset", null)
                ]);

            var host = LibraryCatalogHost.Open(appDataRoot);
            var service = new LibraryOperationsService(host, NullLogger<LibraryOperationsService>.Instance, appDataRoot);
            var response = service.ScanDuplicates(new DuplicateScanRequest());

            Assert.Equal(1, response.ExcludedPending);
            Assert.Equal(1, response.ExcludedFailed);
            Assert.Equal(1, response.ExcludedStale);
            var group = Assert.Single(response.Groups);
            Assert.Equal(["ready-a", "ready-b"], group.Items.Select(item => item.ItemId).ToArray());
            var ready = group.Items[0];
            Assert.True(ready.IsFavorite);
            Assert.Equal(4, ready.PlayCount);
            Assert.Equal(["One", "Two"], ready.Tags);
        }
        finally
        {
            if (Directory.Exists(appDataRoot))
            {
                Directory.Delete(appDataRoot, recursive: true);
            }
        }
    }

    [Fact]
    public void ScanDuplicates_ScopeFollowsCurrentSourceAndEnabledSources()
    {
        var appDataRoot = CreateTempAppDataRoot();
        try
        {
            CatalogSeed.Write(
                appDataRoot,
                sources:
                [
                    new SeedSource("src-on", "/media/on"),
                    new SeedSource("src-off", "/media/off", IsEnabled: false)
                ],
                items:
                [
                    Item("on-a", "/media/on/a.mp4", "fp-on", 1, "src-on"),
                    Item("on-b", "/media/on/b.mp4", "fp-on", 1, "src-on"),
                    Item("on-pending", "/media/on/pending.mp4", "fp-pending", 0, "src-on"),
                    Item("off-a", "/media/off/a.mp4", "fp-off", 1, "src-off"),
                    Item("off-b", "/media/off/b.mp4", "fp-off", 1, "src-off"),
                    Item("off-stale", "/media/off/stale.mp4", "fp-stale", 3, "src-off")
                ]);

            var host = LibraryCatalogHost.Open(appDataRoot);
            var service = new LibraryOperationsService(host, NullLogger<LibraryOperationsService>.Instance, appDataRoot);

            var current = service.ScanDuplicates(new DuplicateScanRequest { Scope = "CurrentSource", SourceId = "SRC-ON" });
            var currentGroup = Assert.Single(current.Groups);
            Assert.Equal(["on-a", "on-b"], currentGroup.Items.Select(item => item.ItemId).ToArray());
            Assert.Equal(1, current.ExcludedPending);
            Assert.Equal(0, current.ExcludedStale);

            var enabled = service.ScanDuplicates(new DuplicateScanRequest { Scope = "AllEnabledSources" });
            var enabledGroup = Assert.Single(enabled.Groups);
            Assert.Equal(["on-a", "on-b"], enabledGroup.Items.Select(item => item.ItemId).ToArray());
            Assert.Equal(1, enabled.ExcludedPending);
            Assert.Equal(0, enabled.ExcludedStale);

            var all = service.ScanDuplicates(new DuplicateScanRequest { Scope = "AllSources" });
            Assert.Equal(2, all.Groups.Count);
            Assert.Equal(1, all.ExcludedPending);
            Assert.Equal(1, all.ExcludedStale);
        }
        finally
        {
            if (Directory.Exists(appDataRoot))
            {
                Directory.Delete(appDataRoot, recursive: true);
            }
        }
    }

    private static SeedItem Item(string id, string fullPath, string? fingerprint, int? fingerprintStatus, string? sourceId = null)
    {
        return new SeedItem(id, fullPath)
        {
            SourceId = sourceId ?? string.Empty,
            Fingerprint = fingerprint,
            FingerprintStatus = fingerprintStatus
        };
    }

    [Fact]
    public void EveryCatalogWritePath_KeepsUncategorized()
    {
        var appDataRoot = CreateTempAppDataRoot();
        try
        {
            var (host, service) = OpenOperations(appDataRoot);
            AssertHasUncategorized(host);

            Assert.True(service.UpsertCategory(new UpsertCategoryRequest { Id = "people", Name = "People", SortOrder = 1 }));
            AssertHasUncategorized(host);

            Assert.False(service.DeleteCategory(new DeleteCategoryRequest { CategoryId = "uncategorized" }));
            Assert.False(service.DeleteCategory(new DeleteCategoryRequest { CategoryId = "UNCATEGORIZED", NewCategoryId = "people" }));
            AssertHasUncategorized(host);
        }
        finally
        {
            Cleanup(appDataRoot);
        }

        static void AssertHasUncategorized(LibraryCatalogHost host)
        {
            Assert.Contains(
                LibraryCatalogStore.Read(host.Session.DatabasePath).Categories,
                category => category.Id == "uncategorized");
        }
    }

    private static (LibraryCatalogHost Host, LibraryOperationsService Service) OpenOperations(string appDataRoot)
    {
        var host = LibraryCatalogHost.Open(appDataRoot);
        var service = new LibraryOperationsService(host, NullLogger<LibraryOperationsService>.Instance, appDataRoot);
        return (host, service);
    }

    private static void Cleanup(string appDataRoot)
    {
        if (Directory.Exists(appDataRoot))
        {
            Directory.Delete(appDataRoot, recursive: true);
        }
    }

    private static string CreateTempAppDataRoot()
    {
        var root = Path.Combine(Path.GetTempPath(), "reelroulette-library-ops-tests", Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        return root;
    }

    private static LibraryCatalogSnapshot LoadLibrary(string appDataRoot)
    {
        var opened = CatalogOpen.Open(appDataRoot);
        Assert.NotNull(opened.Session);
        return LibraryCatalogStore.Read(opened.Session.DatabasePath);
    }

    /// <summary>Saves backup settings, with the days of daily backups only when <paramref name="dailyBackupDays"/> is set.</summary>
    private static void SeedCoreSettings(string appDataRoot, bool enabled, int minimumGapMinutes, int numberOfBackups, int? dailyBackupDays = null)
    {
        var coreSettingsPath = Path.Combine(appDataRoot, "core-settings.json");
        var days = dailyBackupDays is { } value ? $",\n    \"dailyBackupDays\": {value}" : string.Empty;
        File.WriteAllText(coreSettingsPath, $$"""
{
  "backup": {
    "enabled": {{enabled.ToString().ToLowerInvariant()}},
    "minimumBackupGapMinutes": {{minimumGapMinutes}},
    "numberOfBackups": {{numberOfBackups}}{{days}}
  }
}
""");
    }

    private static string[] ListCatalogBackupFiles(string backupDir)
    {
        return Directory.GetFiles(backupDir, "library.db.backup.*")
            .Where(path => !path.EndsWith("-wal", StringComparison.Ordinal) &&
                           !path.EndsWith("-shm", StringComparison.Ordinal) &&
                           !path.EndsWith("-journal", StringComparison.Ordinal))
            .ToArray();
    }

    private static string SeedBackup(string backupDir, string fileName, int userVersion, DateTime timestampUtc)
    {
        var path = CatalogSeed.WriteAtVersion(backupDir, userVersion, fileName, standalone: true);
        SetBackupTimestampUtc(path, timestampUtc);
        return path;
    }

    /// <summary>
    /// A newer-version backup, a schema version 2 backup that open would migrate, an older-version
    /// backup, and a file that is not a database, the first three stamped <paramref name="olderUtc"/>
    /// and the last <paramref name="recentUtc"/>.
    /// </summary>
    private static string[] SeedOtherBackups(string backupDir, DateTime olderUtc, DateTime recentUtc)
    {
        var newer = SeedBackup(backupDir, "library.db.backup.newer-version", LibraryCatalogStore.SchemaVersion + 1, olderUtc);
        var schema2 = SeedBackup(backupDir, "library.db.backup.schema-2", LibraryCatalogStore.OldestUpgradableSchemaVersion, olderUtc);
        var older = SeedBackup(backupDir, "library.db.backup.older-version", 1, olderUtc);
        var junk = Path.Combine(backupDir, "library.db.backup.not-a-database");
        File.WriteAllText(junk, "not a database");
        SetBackupTimestampUtc(junk, recentUtc);
        return [newer, schema2, older, junk];
    }

    /// <summary>A moment on a June day in UTC, for naming backups around <see cref="RotationClock"/>.</summary>
    private static DateTimeOffset June(int day, int hour, int minute = 0)
    {
        return new DateTimeOffset(2025, 6, day, hour, minute, 0, TimeSpan.Zero);
    }

    /// <summary>Noon UTC on June 15, in a UTC zone, so the window of daily backups ends on the 15th.</summary>
    private static TestClock RotationClock()
    {
        return new TestClock(June(15, 12));
    }

    /// <summary>The backup a copy at <see cref="RotationClock"/>'s time writes.</summary>
    private static string WrittenBackup(string backupDir)
    {
        return Path.Combine(backupDir, "library.db.backup.2025-06-15_12-00-00_p0000");
    }

    /// <summary>
    /// A backup named as the server names one written at <paramref name="named"/>, with that file time unless
    /// <paramref name="fileTimeUtc"/> gives another, as copying the backups folder would.
    /// </summary>
    private static string SeedNamedBackup(string backupDir, int userVersion, DateTimeOffset named, DateTime? fileTimeUtc = null)
    {
        return SeedBackup(
            backupDir,
            "library.db.backup." + BackupFileNaming.FormatForBackupSuffix(named),
            userVersion,
            fileTimeUtc ?? named.UtcDateTime);
    }

    private static Dictionary<string, string> SnapshotFiles(IEnumerable<string> paths)
    {
        return paths.ToDictionary(
            path => path,
            path => Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(File.ReadAllBytes(path))),
            StringComparer.Ordinal);
    }

    private static void SetBackupTimestampUtc(string path, DateTime timestampUtc)
    {
        File.SetCreationTimeUtc(path, timestampUtc);
        File.SetLastWriteTimeUtc(path, timestampUtc);
    }
}
