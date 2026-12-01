using ReelRoulette.Core.Fingerprints;
using ReelRoulette.Core.Library;
using ReelRoulette.Core.Randomization;
using ReelRoulette.Server.Contracts;
using ReelRoulette.Server.Services;
using Xunit;

namespace ReelRoulette.Core.Tests;

/// <summary>How the refresh's source stage matches files that moved, within a source and between sources.</summary>
public sealed partial class RefreshPipelineServiceTests
{
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task SourceRefresh_FileMovedToAnotherSource_KeepsItsItemAndEverythingWithIt(bool oldSourceFirst)
    {
        using var scope = new DataFolderScope();
        var library = new MovedFilesLibrary(scope, oldSourceFirst ? ["old", "new"] : ["new", "old"]);
        var played = new DateTime(2026, 10, 1, 12, 0, 0, DateTimeKind.Utc);
        var added = new DateTime(2020, 1, 2, 3, 4, 5, DateTimeKind.Utc);
        var favorite = library.Item("favorite", "old", "trip/beach.mp4", "beach") with
        {
            IsFavorite = true,
            RatingHalfStars = 9,
            PlayCount = 4,
            LastPlayedUtc = played,
            DateAddedUtc = added,
            Duration = TimeSpan.FromSeconds(90),
            HasAudio = true,
            IntegratedLoudness = -18.5,
            PeakDb = -1.5,
            ThumbnailWidth = 480,
            ThumbnailHeight = 270,
            Tags = ["Sea", "Trip"]
        };
        favorite = favorite with { ThumbnailRevision = ThumbnailRevisionOf(favorite) };
        var blacklisted = library.Item("blacklisted", "old", "dull.mp4", "dull one") with { IsBlacklisted = true };
        library.Seed([library.Item("stays", "old", "stays.mp4", "stays"), favorite, blacklisted], [new SeedTag("Sea"), new SeedTag("Trip")]);
        var service = library.CreateService();
        var thumbnail = service.GetThumbnailPath("favorite");
        Directory.CreateDirectory(Path.GetDirectoryName(thumbnail)!);
        await File.WriteAllTextAsync(thumbnail, "thumbnail");
        Assert.True(library.Session.SaveRandomPick(
            LibraryCatalogStore.DefaultProfileId,
            new RandomPickChange([], "favorite", played, "trip")));

        library.Move("old", "trip/beach.mp4", "new", "beach-2026.mp4");
        library.Move("old", "dull.mp4", "new", "dull.mp4");
        var stage = await RefreshSourcesAsync(service);

        Assert.Equal((0, 0, 0, 2, 0), Counts(stage));
        var items = library.Items();
        Assert.Equal(["blacklisted", "favorite", "stays"], items.Keys.Order(StringComparer.Ordinal));
        Assert.True(items["blacklisted"].IsBlacklisted);
        Assert.Equal(("new", library.PathOf("new", "dull.mp4")), (items["blacklisted"].SourceId, items["blacklisted"].FullPath));
        var moved = items["favorite"];
        Assert.Equal(
            ("new", library.PathOf("new", "beach-2026.mp4"), "beach-2026.mp4", "beach-2026.mp4"),
            (moved.SourceId, moved.FullPath, moved.RelativePath, moved.FileName));
        Assert.Equal((true, 4, played), (moved.IsFavorite, moved.PlayCount, moved.LastPlayedUtc));
        Assert.Equal(9, library.Session.ReadPlaybackItem("favorite")!.RatingHalfStars);
        Assert.Equal(added, CatalogSeed.ReadDatesAdded(library.Session.DatabasePath)["favorite"]);
        Assert.Equal(
            (TimeSpan.FromSeconds(90).Ticks, true, -18.5, -1.5),
            (moved.DurationTicks, moved.HasAudio, moved.IntegratedLoudness, moved.PeakDb));
        Assert.Equal(["Sea", "Trip"], moved.Tags);
        Assert.Equal((favorite.ThumbnailRevision, 480, 270), (moved.ThumbnailRevision, moved.ThumbnailWidth, moved.ThumbnailHeight));
        Assert.Equal("thumbnail", await File.ReadAllTextAsync(thumbnail));
        Assert.Equal([new KeyValuePair<string, DateTime>("favorite", played)], library.Session.ReadRandomPicks(LibraryCatalogStore.DefaultProfileId).Picks);
    }

    [Fact]
    public async Task SourceRefresh_FolderMovedIntoASourceAddedEmpty_KeepsItsItems()
    {
        using var scope = new DataFolderScope();
        var library = new MovedFilesLibrary(scope, ["old", "new"]);
        library.Seed(
        [
            library.Item("stays", "old", "stays.mp4", "stays"),
            library.Item("a", "old", "trip/a.mp4", "a content"),
            library.Item("b", "old", "trip/day 2/b.mp4", "b's content"),
            library.Item("c", "old", "trip/day 2/c.jpg", "c content")
        ]);
        var service = library.CreateService();
        Assert.Equal((0, 0, 0, 0, 0), Counts(await RefreshSourcesAsync(service)));

        Directory.Move(library.PathOf("old", "trip"), library.PathOf("new", "trip"));

        Assert.Equal((0, 0, 0, 3, 0), Counts(await RefreshSourcesAsync(service)));
        Assert.Equal(
            [
                ("a", library.PathOf("new", "trip/a.mp4")),
                ("b", library.PathOf("new", "trip/day 2/b.mp4")),
                ("c", library.PathOf("new", "trip/day 2/c.jpg")),
                ("stays", library.PathOf("old", "stays.mp4"))
            ],
            library.Paths());
    }

    [Fact]
    public async Task SourceRefresh_MatchesWithinASourceBeforeAnother_EvenForAFileOfTheSameName()
    {
        using var scope = new DataFolderScope();
        var library = new MovedFilesLibrary(scope, ["other", "own"]);
        library.Seed([library.Item("stays", "own", "stays.mp4", "stays"), library.Item("clip", "own", "folder/clip.mp4", "same content")]);
        library.Write("other", "folder/clip.mp4", "same content");
        library.Move("own", "folder/clip.mp4", "own", "renamed.mp4");

        var stage = await RefreshSourcesAsync(library.CreateService());

        Assert.Equal((1, 0, 0, 1, 0), Counts(stage));
        Assert.Equal(library.PathOf("own", "renamed.mp4"), library.Items()["clip"].FullPath);
    }

    [Fact]
    public async Task SourceRefresh_CopyInAnotherSource_IsAdded_AndTheFirstItemStaysAsItWas()
    {
        using var scope = new DataFolderScope();
        var library = new MovedFilesLibrary(scope, ["copies", "originals"]);
        library.Seed([library.Item("original", "originals", "clip.mp4", "content") with { IsFavorite = true }]);
        library.Write("copies", "clip.mp4", "content");

        var stage = await RefreshSourcesAsync(library.CreateService());

        Assert.Equal((1, 0, 0, 0, 0), Counts(stage));
        var items = library.Items();
        Assert.Equal((library.PathOf("originals", "clip.mp4"), true), (items["original"].FullPath, items["original"].IsFavorite));
        var copy = Assert.Single(items.Values, item => item.Id != "original");
        Assert.Equal((library.PathOf("copies", "clip.mp4"), false), (copy.FullPath, copy.IsFavorite));
    }

    [Theory]
    [InlineData("disabled")]
    [InlineData("missing folder")]
    [InlineData("no media files")]
    public async Task SourceRefresh_ItemsOfASourceThatMayBeOffline_StayAndNeverMatch(string state)
    {
        using var scope = new DataFolderScope();
        var library = new MovedFilesLibrary(
            scope,
            ["offline", "online"],
            disabled: state == "disabled" ? "offline" : null,
            mediaTypes: new() { ["offline"] = SourceMediaTypes.Videos });
        library.Seed(
        [
            library.Item("kept", "offline", "clip.mp4", "content") with { IsFavorite = true },
            library.Item("not-taken", "offline", "poster.jpg", "poster")
        ]);
        library.Move("offline", "clip.mp4", "online", "clip.mp4");
        if (state != "disabled")
        {
            // Left in the disabled source, it keeps the folder from listing no media files, which would keep the items too.
            File.Delete(library.PathOf("offline", "poster.jpg"));
        }

        if (state == "missing folder")
        {
            Directory.Delete(library.Root("offline"));
        }

        var stage = await RefreshSourcesAsync(library.CreateService());

        Assert.Equal((1, 0, 0, 0, 0), Counts(stage));
        var kept = library.Items()["kept"];
        Assert.Equal(("offline", library.PathOf("offline", "clip.mp4"), true), (kept.SourceId, kept.FullPath, kept.IsFavorite));
        Assert.Contains("not-taken", library.Items().Keys);
    }

    [Fact]
    public async Task SourceRefresh_ItemWhoseFileIsStillThere_NeverMatches()
    {
        using var scope = new DataFolderScope();
        var library = new MovedFilesLibrary(scope, ["old", "new"]);
        library.Seed([library.Item("stays", "old", "stays.mp4", "stays"), library.Item("unlisted", "old", "clip.mp4", "content")]);
        library.Write("new", "clip.mp4", "content");
        var service = library.CreateService();
        service.SetMediaFileLister((root, list) => list(root).Where(path => path != library.PathOf("old", "clip.mp4")));

        Assert.Equal((1, 0, 0, 0, 0), Counts(await RefreshSourcesAsync(service)));
        Assert.Equal(library.PathOf("old", "clip.mp4"), library.Items()["unlisted"].FullPath);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task SourceRefresh_ItemsWithTheSameContent_TakeTheFilesOfTheirOwnNamesAndFolders(bool listedBackwards)
    {
        using var scope = new DataFolderScope();
        var library = new MovedFilesLibrary(scope, ["old", "new"]);
        // The one that's renamed takes the file that no other item does.
        (string From, string To)[] files =
        [
            ("trip/one/cover.jpg", "one/cover.jpg"),
            ("trip/two/cover.jpg", "two/cover.jpg"),
            ("trip/one/extra.jpg", "one/renamed.jpg"),
            ("trip/two/last.jpg", "two/last.jpg")
        ];
        library.Seed([library.Item("stays", "old", "stays.mp4", "stays"), .. files.Select(file => library.Item(file.From, "old", file.From, "same content"))]);
        foreach (var (from, to) in files)
        {
            library.Move("old", from, "new", to);
        }

        var service = library.CreateService();
        service.SetMediaFileLister((root, list) =>
            listedBackwards ? list(root).OrderDescending(StringComparer.Ordinal) : list(root).Order(StringComparer.Ordinal));

        Assert.Equal((0, 0, 0, 4, 0), Counts(await RefreshSourcesAsync(service)));
        Assert.All(files, file => Assert.Equal(library.PathOf("new", file.To), library.Items()[file.From].FullPath));
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task SourceRefresh_CandidateInAnotherSourceThatCannotBeReadInFull_KeepsItsItem_UntilTheNextRefreshMatchesThem(bool changesWhileRead)
    {
        using var scope = new DataFolderScope();
        var library = new MovedFilesLibrary(scope, ["old", "new"]);
        library.Seed([library.Item("stays", "old", "stays.mp4", "stays"), library.Item("clip", "old", "clip.mp4", "content") with { IsFavorite = true }]);
        library.Move("old", "clip.mp4", "new", "clip.mp4");
        var service = library.CreateService();
        var readable = false;
        service.SetCandidateReader((path, read) =>
        {
            var result = read(path);
            if (!readable)
            {
                result.IsStableRead = !changesWhileRead;
                result.Error = changesWhileRead ? null : "The file can't be read.";
            }

            return result;
        });

        Assert.Equal((0, 0, 0, 0, 2), Counts(await RefreshSourcesAsync(service)));
        Assert.Equal([("clip", library.PathOf("old", "clip.mp4")), ("stays", library.PathOf("old", "stays.mp4"))], library.Paths());

        readable = true;
        Assert.Equal((0, 0, 0, 1, 0), Counts(await RefreshSourcesAsync(service)));
        Assert.Equal([("clip", library.PathOf("new", "clip.mp4")), ("stays", library.PathOf("old", "stays.mp4"))], library.Paths());
        Assert.True(library.Items()["clip"].IsFavorite);
    }

    [Fact]
    public async Task SourceRefresh_MoveIntoASourceRemovedWhileItMatches_IsNotSaved_AndItsItemStays()
    {
        using var scope = new DataFolderScope();
        var library = new MovedFilesLibrary(scope, ["old", "removed", "new"]);
        library.Seed(
        [
            library.Item("stays", "old", "stays.mp4", "stays"),
            library.Item("to-removed", "old", "a.mp4", "a content"),
            library.Item("to-new", "old", "b.mp4", "b's content")
        ]);
        library.Move("old", "a.mp4", "removed", "a.mp4");
        library.Move("old", "b.mp4", "new", "b.mp4");
        var service = library.CreateService();
        service.SetCandidateReader((path, read) =>
        {
            library.Session.RemoveSource("removed");
            return read(path);
        });

        Assert.Equal((0, 0, 0, 1, 0), Counts(await RefreshSourcesAsync(service)));
        Assert.Equal(
            [("stays", library.PathOf("old", "stays.mp4")), ("to-new", library.PathOf("new", "b.mp4")), ("to-removed", library.PathOf("old", "a.mp4"))],
            library.Paths());
        Assert.Equal("old", library.Items()["to-removed"].SourceId);
    }

    [Fact]
    public async Task SourceRefresh_StoppedWhileItMatches_ChangesNothing_AndTheNextOneMatches()
    {
        using var scope = new DataFolderScope();
        var library = new MovedFilesLibrary(scope, ["old", "new", "movies"], mediaTypes: new() { ["movies"] = SourceMediaTypes.Videos });
        library.Seed(
        [
            library.Item("stays", "old", "stays.mp4", "stays"),
            library.Item("renamed", "old", "name.mp4", "renamed content"),
            library.Item("moved", "old", "clip.mp4", "content"),
            library.Item("deleted", "old", "deleted.mp4", "this one is deleted"),
            library.Item("not-taken", "movies", "poster.jpg", "poster")
        ]);
        library.Move("old", "name.mp4", "old", "new name.mp4");
        library.Move("old", "clip.mp4", "new", "clip.mp4");
        File.Delete(library.PathOf("old", "deleted.mp4"));
        library.Write("new", "added.mp4", "an added file's content");
        var before = library.Paths();
        var service = library.CreateService();
        var reads = 0;
        service.SetCandidateReader((path, read) =>
        {
            reads++;
            service.CancelRunsForShutdown();
            return read(path);
        });

        Assert.True(service.TryStartManual().Accepted);
        var stopped = await WaitForStopAsync(service, TimeSpan.FromSeconds(30));

        Assert.Null(stopped.CompletedUtc);
        Assert.Equal(1, reads);
        Assert.Equal(before, library.Paths());

        Assert.Equal((1, 2, 1, 1, 0), Counts(await RefreshSourcesAsync(library.CreateService())));
        var items = library.Items();
        Assert.Equal(library.PathOf("old", "new name.mp4"), items["renamed"].FullPath);
        Assert.Equal(library.PathOf("new", "clip.mp4"), items["moved"].FullPath);
        Assert.False(items.ContainsKey("deleted"));
        Assert.False(items.ContainsKey("not-taken"));
    }

    [Theory]
    [InlineData("new")]
    [InlineData("old")]
    public async Task SourceRefresh_FileMovedWhileSourcesAreListed_SeenInNeitherPlace_KeepsItsItem_UntilTheNextRefreshMatchesThem(string target)
    {
        using var scope = new DataFolderScope();
        // The file's new source is listed before it moves there, and its old one after.
        var library = new MovedFilesLibrary(scope, ["new", "old"]);
        library.Seed([library.Item("stays", "old", "stays.mp4", "stays"), library.Item("clip", "old", "clip.mp4", "content") with { IsFavorite = true }]);
        var service = library.CreateService();
        var moved = false;
        service.SetMediaFileLister((root, list) =>
        {
            var listed = list(root).ToList();
            if (!moved && root == library.Root(target))
            {
                moved = true;
                library.Move("old", "clip.mp4", target, "moved/clip.mp4");
                // Within a source, its old folder is listed after the move and its new one before it.
                listed.Remove(library.PathOf("old", "clip.mp4"));
            }

            return listed;
        });

        Assert.Equal((0, 0, 0, 0, 1), Counts(await RefreshSourcesAsync(service)));
        Assert.Equal([("clip", library.PathOf("old", "clip.mp4")), ("stays", library.PathOf("old", "stays.mp4"))], library.Paths());

        Assert.Equal((0, 0, 0, 1, 0), Counts(await RefreshSourcesAsync(service)));
        Assert.Equal((library.PathOf(target, "moved/clip.mp4"), true), (library.Items()["clip"].FullPath, library.Items()["clip"].IsFavorite));
    }

    [Theory]
    [InlineData("new")]
    [InlineData("old")]
    public async Task SourceRefresh_FileMovedWhileSourcesAreListed_SeenInBothPlaces_IsNotAdded_UntilTheNextRefreshMatchesThem(string target)
    {
        using var scope = new DataFolderScope();
        // The file's old source is listed before it moves, and its new one after.
        var library = new MovedFilesLibrary(scope, ["old", "new"]);
        library.Seed([library.Item("stays", "old", "stays.mp4", "stays"), library.Item("clip", "old", "clip.mp4", "content") with { IsFavorite = true }]);
        var service = library.CreateService();
        var moved = false;
        service.SetMediaFileLister((root, list) =>
        {
            var listed = list(root).ToList();
            if (!moved && root == library.Root("old"))
            {
                moved = true;
                library.Move("old", "clip.mp4", target, "moved/clip.mp4");
                if (target == "old")
                {
                    // Within a source, its new folder is listed after the move and its old one before it.
                    listed.Add(library.PathOf("old", "moved/clip.mp4"));
                }
            }

            return listed;
        });

        Assert.Equal((0, 0, 0, 0, 1), Counts(await RefreshSourcesAsync(service)));
        Assert.Equal([("clip", library.PathOf("old", "clip.mp4")), ("stays", library.PathOf("old", "stays.mp4"))], library.Paths());

        Assert.Equal((0, 0, 0, 1, 0), Counts(await RefreshSourcesAsync(service)));
        Assert.Equal((library.PathOf(target, "moved/clip.mp4"), true), (library.Items()["clip"].FullPath, library.Items()["clip"].IsFavorite));
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task SourceRefresh_SourceThatGoesOfflineBeforeItIsListedAgain_KeepsItsItems(bool folderMissing)
    {
        using var scope = new DataFolderScope();
        var library = new MovedFilesLibrary(scope, ["old"], mediaTypes: new() { ["old"] = SourceMediaTypes.Videos });
        library.Seed(
        [
            library.Item("stays", "old", "stays.mp4", "stays"),
            library.Item("clip", "old", "clip.mp4", "content"),
            library.Item("not-taken", "old", "poster.jpg", "poster")
        ]);
        File.Delete(library.PathOf("old", "clip.mp4"));
        var service = library.CreateService();
        var listings = 0;
        service.SetMediaFileLister((root, list) =>
        {
            var listed = list(root).ToList();
            if (++listings == 1)
            {
                // As a drive goes: with its folder, or leaving the empty one it was mounted on.
                Directory.Delete(root, recursive: true);
                if (!folderMissing)
                {
                    Directory.CreateDirectory(root);
                }
            }

            return listed;
        });

        Assert.Equal((0, 0, 0, 0, 1), Counts(await RefreshSourcesAsync(service)));
        Assert.Equal(["clip", "not-taken", "stays"], library.Items().Keys.Order(StringComparer.Ordinal));
    }

    [Fact]
    public async Task SourceRefresh_ReadsOnlyNewFilesThatCouldBeAMissingItem_EachOnce()
    {
        using var scope = new DataFolderScope();
        var library = new MovedFilesLibrary(scope, ["old", "new"]);
        // Two missing items share a type and size, so the same new files could be either.
        library.Seed(
        [
            library.Item("stays", "old", "stays.mp4", "stays"),
            library.Item("a", "old", "a.mp4", "content a"),
            library.Item("b", "old", "b.mp4", "content b"),
            library.Item("unhashed", "old", "unhashed.mp4", "not hashed yet") with { Fingerprint = null, FingerprintStatus = 0 }
        ]);
        library.Move("old", "a.mp4", "new", "a.mp4");
        library.Move("old", "b.mp4", "old", "b moved.mp4");
        library.Move("old", "unhashed.mp4", "new", "unhashed.mp4");
        library.Write("new", "other size.mp4", "another size");
        library.Write("new", "other type.jpg", "content c");
        var service = library.CreateService();
        var reads = new List<string>();
        service.SetCandidateReader((path, read) =>
        {
            reads.Add(path);
            return read(path);
        });

        await RefreshSourcesAsync(service);

        Assert.Equal(
            new[] { library.PathOf("new", "a.mp4"), library.PathOf("old", "b moved.mp4") }.Order(StringComparer.Ordinal),
            reads.Order(StringComparer.Ordinal));
        Assert.Equal(library.PathOf("new", "a.mp4"), library.Items()["a"].FullPath);
        Assert.Equal(library.PathOf("old", "b moved.mp4"), library.Items()["b"].FullPath);
    }

    [Fact]
    public async Task SourceRefresh_MovedFileWithANewWriteTime_StoresIt_WithoutReadingTheFileAgain()
    {
        using var scope = new DataFolderScope();
        var library = new MovedFilesLibrary(scope, ["old", "new"]);
        var hashed = new DateTime(2026, 1, 2, 3, 4, 5, DateTimeKind.Utc);
        library.Seed([library.Item("stays", "old", "stays.mp4", "stays"), library.Item("clip", "old", "clip.mp4", "content") with { FingerprintLastUtc = hashed }]);
        library.Move("old", "clip.mp4", "new", "clip.mp4");
        var written = new DateTime(2026, 5, 6, 7, 8, 9, DateTimeKind.Utc);
        File.SetLastWriteTimeUtc(library.PathOf("new", "clip.mp4"), written);

        await RefreshSourcesAsync(library.CreateService());

        // The fingerprint stage, which would read it again, sets when it was last hashed.
        var clip = library.Items()["clip"];
        Assert.Equal((written, 1, hashed), (clip.LastWriteTimeUtc, clip.FingerprintStatus, clip.FingerprintLastUtc));
    }

    [Fact]
    public async Task SourceRefresh_WithNothingToRemove_ListsEachSourceOnce()
    {
        using var scope = new DataFolderScope();
        var library = new MovedFilesLibrary(scope, ["old", "new"]);
        library.Seed(
        [
            library.Item("stays", "old", "stays.mp4", "stays"),
            library.Item("a", "old", "a.mp4", "a content"),
            library.Item("b", "old", "b.mp4", "b's content")
        ]);
        library.Move("old", "a.mp4", "new", "a.mp4");
        library.Move("old", "b.mp4", "old", "folder/b.mp4");
        library.Write("new", "added.mp4", "added");
        var service = library.CreateService();
        var listings = new List<string>();
        service.SetMediaFileLister((root, list) =>
        {
            listings.Add(root);
            return list(root);
        });

        Assert.Equal((1, 0, 0, 2, 0), Counts(await RefreshSourcesAsync(service)));
        Assert.Equal([library.Root("old"), library.Root("new")], listings);
    }

    [Fact]
    public async Task SourceRefresh_FileThatVanishesOnceItIsListed_IsNotAdded_AndHoldsNothingBack()
    {
        using var scope = new DataFolderScope();
        var library = new MovedFilesLibrary(scope, ["old", "new"]);
        library.Seed([library.Item("stays", "old", "stays.mp4", "stays"), library.Item("clip", "old", "clip.mp4", "content")]);
        File.Delete(library.PathOf("old", "clip.mp4"));
        var service = library.CreateService();
        service.SetMediaFileLister((root, list) => root == library.Root("new") ? [library.PathOf("new", "vanished.mp4")] : list(root));

        Assert.Equal((0, 1, 0, 0, 0), Counts(await RefreshSourcesAsync(service)));
        Assert.Equal(["stays"], library.Items().Keys);
    }

    [Fact]
    public async Task SourceRefresh_BrokenLink_IsNotAdded_AndHoldsNothingBack()
    {
        // Creating a link on Windows needs a privilege.
        if (OperatingSystem.IsWindows())
        {
            return;
        }

        using var scope = new DataFolderScope();
        var library = new MovedFilesLibrary(scope, ["old", "new"]);
        var target = library.PathOf("new", "no such file.mp4");
        var workingTarget = Path.Combine(scope.RootPath, "target.mp4");
        await File.WriteAllTextAsync(workingTarget, "a link's target");
        // Read as a file, a link's size is the length of its target's path, so the missing item could be the broken one.
        library.Seed(
        [
            library.Item("stays", "old", "stays.mp4", "stays"),
            library.Item("clip", "old", "clip.mp4", "content") with { FileSizeBytes = target.Length }
        ]);
        File.Delete(library.PathOf("old", "clip.mp4"));
        File.CreateSymbolicLink(library.PathOf("new", "broken.mp4"), target);
        File.CreateSymbolicLink(library.PathOf("new", "working.mp4"), workingTarget);

        Assert.Equal((1, 1, 0, 0, 0), Counts(await RefreshSourcesAsync(library.CreateService())));
        Assert.Equal(
            [library.PathOf("new", "working.mp4"), library.PathOf("old", "stays.mp4")],
            library.Paths().Select(item => item.Path).Order(StringComparer.Ordinal));
    }

    [Fact]
    public async Task SourceRefresh_NewFileOfAnItemsSize_IsAdded_WhenOnlyTheCaseOfThatItemsNameChanged()
    {
        using var scope = new DataFolderScope();
        var library = new MovedFilesLibrary(scope, ["media"]);
        library.Seed([library.Item("renamed", "media", "Clip.mp4", "content")]);
        library.Move("media", "Clip.mp4", "media", "clip.mp4");
        if (File.Exists(library.PathOf("media", "Clip.mp4")))
        {
            // The file system ignores case, so both names open the file.
            return;
        }

        library.Write("media", "added.mp4", "CONTENT");

        Assert.Equal((1, 0, 0, 0, 0), Counts(await RefreshSourcesAsync(library.CreateService())));
    }

    [Fact]
    public async Task SourceRefresh_NewFileWhoseSizeCannotBeRead_IsLeftOut_AndKeepsOnlyTheItemsOfItsType()
    {
        if (OperatingSystem.IsWindows() || FilePermissions.AreIgnored)
        {
            return;
        }

        using var scope = new DataFolderScope();
        var library = new MovedFilesLibrary(scope, ["old", "new"]);
        library.Seed(
        [
            library.Item("stays", "old", "stays.mp4", "stays"),
            library.Item("video", "old", "clip.mp4", "content"),
            library.Item("photo", "old", "photo.jpg", "photo content")
        ]);
        File.Delete(library.PathOf("old", "clip.mp4"));
        File.Delete(library.PathOf("old", "photo.jpg"));
        library.Write("new", "closed/unreadable.mp4", "some other file's content");
        var service = library.CreateService();
        service.SetMediaFileLister((root, list) => root == library.Root("new") ? [library.PathOf("new", "closed/unreadable.mp4")] : list(root));
        service.SetCandidateReader((path, _) => throw new InvalidOperationException($"{path} can't be read."));

        // Its files are listed but can't be opened.
        File.SetUnixFileMode(library.PathOf("new", "closed"), UnixFileMode.UserRead);
        try
        {
            Assert.Equal((0, 1, 0, 0, 2), Counts(await RefreshSourcesAsync(service)));
        }
        finally
        {
            File.SetUnixFileMode(library.PathOf("new", "closed"), UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.UserExecute);
        }

        Assert.Equal(["stays", "video"], library.Items().Keys.Order(StringComparer.Ordinal));
    }

    [Fact]
    public async Task SourceRefresh_TwoMoves_RaiseTheCatalogsRevisionOnce()
    {
        using var scope = new DataFolderScope();
        var library = new MovedFilesLibrary(scope, ["old", "new"]);
        library.Seed(
        [
            library.Item("stays", "old", "stays.mp4", "stays"),
            library.Item("a", "old", "a.mp4", "a content"),
            library.Item("b", "old", "b.mp4", "b's content")
        ]);
        var service = library.CreateService();
        // Fills what a seeded library lacks, so the next refresh only saves the moves.
        await RefreshSourcesAsync(service);
        library.Move("old", "a.mp4", "new", "a.mp4");
        library.Move("old", "b.mp4", "old", "folder/b.mp4");
        var revision = library.Session.Revision;

        Assert.Equal((0, 0, 0, 2, 0), Counts(await RefreshSourcesAsync(service)));
        Assert.Equal(revision + 1, library.Session.Revision);
    }

    [Fact]
    public async Task SourceRefresh_PublishesItsProgress_WhileItReadsForLongerThanTheInterval()
    {
        using var scope = new DataFolderScope();
        var library = new MovedFilesLibrary(scope, ["old", "new"]);
        library.Seed(
        [
            library.Item("stays", "old", "stays.mp4", "stays"),
            library.Item("a", "old", "a.mp4", "content a"),
            library.Item("b", "old", "b.mp4", "content b"),
            library.Item("c", "old", "c.mp4", "content c")
        ]);
        foreach (var name in new[] { "a.mp4", "b.mp4", "c.mp4" })
        {
            library.Move("old", name, "new", name);
        }

        var state = new ServerStateService();
        var service = library.CreateService(state);
        var now = DateTimeOffset.UtcNow;
        service.SetProgressClock(() => now);
        service.SetCandidateReader((path, read) =>
        {
            now += TimeSpan.FromSeconds(1);
            return read(path);
        });

        Assert.Equal((0, 0, 0, 3, 0), Counts(await RefreshSourcesAsync(service)));
        Assert.Equal(
            [(0, 3, 0), (1, 3, 33), (2, 3, 67), (3, 3, 100)],
            PublishedRefreshStatuses(state)
                .Where(status => status.CurrentStage == "sourceRefresh" && !status.Stages.SourceRefresh.IsComplete)
                .Select(status => status.Stages.SourceRefresh)
                .Where(stage => stage.NewFilesToFingerprint > 0)
                .Select(stage => (stage.NewFilesFingerprinted, stage.NewFilesToFingerprint, stage.Percent)));
    }

    [Fact]
    public async Task SourceRefresh_ItemWithoutAStoredSize_MatchesAMovedFileOfAnySize()
    {
        using var scope = new DataFolderScope();
        var library = new MovedFilesLibrary(scope, ["old", "new"]);
        library.Seed([library.Item("stays", "old", "stays.mp4", "stays"), library.Item("clip", "old", "clip.mp4", "content") with { FileSizeBytes = null }]);
        library.Move("old", "clip.mp4", "new", "clip.mp4");

        Assert.Equal((0, 0, 0, 1, 0), Counts(await RefreshSourcesAsync(library.CreateService())));
        Assert.Equal(library.PathOf("new", "clip.mp4"), library.Items()["clip"].FullPath);
    }

    private static (int Added, int Removed, int Renamed, int Moved, int Unmatched) Counts(RefreshSourceStage stage) =>
        (stage.Added, stage.Removed, stage.Renamed, stage.Moved, stage.Unmatched);

    /// <summary>Runs a refresh without ffmpeg or ffprobe, and returns its source stage.</summary>
    private static async Task<RefreshSourceStage> RefreshSourcesAsync(RefreshPipelineService service)
    {
        service.SetMediaToolsAvailable(ffmpeg: false, ffprobe: false);
        Assert.True(service.TryStartManual().Accepted);
        var final = await WaitForCompletionAsync(service, TimeSpan.FromSeconds(30));
        await WaitForRunLoopIdleAsync(service, TimeSpan.FromSeconds(10));
        Assert.False(final.Failed);
        return final.Stages.SourceRefresh;
    }

    private static string ThumbnailRevisionOf(SeedItem item) =>
        FormattableString.Invariant($"{item.Fingerprint}|{item.FileSizeBytes}|{item.LastWriteTimeUtc:O}");

    /// <summary>
    /// A library with a source folder for each id, in that order. Its files are named by their source and their path in
    /// it, with forward slashes.
    /// </summary>
    private sealed class MovedFilesLibrary
    {
        private readonly DataFolderScope _scope;
        private readonly string[] _sourceIds;
        private readonly string? _disabled;
        private readonly Dictionary<string, string> _mediaTypes;

        public MovedFilesLibrary(
            DataFolderScope scope,
            string[] sourceIds,
            string? disabled = null,
            Dictionary<string, string>? mediaTypes = null)
        {
            _scope = scope;
            _sourceIds = sourceIds;
            _disabled = disabled;
            _mediaTypes = mediaTypes ?? [];
            foreach (var id in sourceIds)
            {
                Directory.CreateDirectory(Root(id));
            }
        }

        public LibraryCatalogSession Session { get; private set; } = null!;

        private LibraryCatalogHost Host { get; set; } = null!;

        public string Root(string sourceId) => Path.Combine(_scope.RootPath, "media", sourceId);

        public string PathOf(string sourceId, string relativePath) => Path.Combine([Root(sourceId), .. relativePath.Split('/')]);

        public void Write(string sourceId, string relativePath, string content)
        {
            var path = PathOf(sourceId, relativePath);
            Directory.CreateDirectory(Path.GetDirectoryName(path)!);
            File.WriteAllText(path, content);
        }

        public void Move(string sourceId, string relativePath, string newSourceId, string newRelativePath)
        {
            var path = PathOf(newSourceId, newRelativePath);
            Directory.CreateDirectory(Path.GetDirectoryName(path)!);
            File.Move(PathOf(sourceId, relativePath), path);
        }

        /// <summary>Writes a file, and returns its item as a refresh that hashed it leaves it.</summary>
        public SeedItem Item(string id, string sourceId, string relativePath, string content)
        {
            Write(sourceId, relativePath, content);
            var path = PathOf(sourceId, relativePath);
            var info = new FileInfo(path);
            return new SeedItem(id, path)
            {
                SourceId = sourceId,
                RelativePath = Path.GetRelativePath(Root(sourceId), path),
                FileName = Path.GetFileName(path),
                MediaType = relativePath.EndsWith(".jpg", StringComparison.Ordinal) ? 1 : 0,
                Fingerprint = ComputeSha256(path),
                FingerprintStatus = 1,
                FileSizeBytes = info.Length,
                LastWriteTimeUtc = info.LastWriteTimeUtc
            };
        }

        public void Seed(IEnumerable<SeedItem> items, IEnumerable<SeedTag>? tags = null)
        {
            CatalogSeed.Write(
                _scope.RootPath,
                sources: _sourceIds.Select(id => new SeedSource(
                    id,
                    Root(id),
                    IsEnabled: id != _disabled,
                    MediaTypes: _mediaTypes.GetValueOrDefault(id, SourceMediaTypes.All))),
                items: items,
                tags: tags);
            Host = CatalogOpen.Host(_scope.RootPath);
            Session = Host.Session;
        }

        public RefreshPipelineService CreateService(ServerStateService? state = null) =>
            RefreshPipelineServiceTests.CreateService(state ?? new ServerStateService(), _scope.RootPath, Host);

        public Dictionary<string, LibraryCatalogItem> Items() =>
            LibraryCatalogStore.Read(Session.DatabasePath).Items.ToDictionary(item => item.Id);

        /// <summary>Each item's id and path, by id.</summary>
        public List<(string Id, string Path)> Paths() =>
            Items().Values.Select(item => (item.Id, item.FullPath)).OrderBy(item => item.Id, StringComparer.Ordinal).ToList();
    }
}
