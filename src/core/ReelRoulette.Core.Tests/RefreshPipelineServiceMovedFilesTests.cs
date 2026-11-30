using System.Reflection;
using System.Text.Json;
using Microsoft.Data.Sqlite;
using Microsoft.Extensions.Logging.Abstractions;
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
        var library = new MovedFilesLibrary(scope, ["offline", "online"], disabled: state == "disabled" ? "offline" : null);
        SeedItem[] items = [library.Item("kept", "offline", "clip.mp4", "content") with { IsFavorite = true }];
        if (state == "disabled")
        {
            // Another file keeps its folder from listing no media files, which would keep the item too.
            items = [.. items, library.Item("stays", "offline", "stays.mp4", "stays")];
        }

        library.Seed(items);
        library.Move("offline", "clip.mp4", "online", "clip.mp4");
        if (state == "missing folder")
        {
            Directory.Delete(library.Root("offline"));
        }

        var stage = await RefreshSourcesAsync(library.CreateService());

        Assert.Equal((1, 0, 0, 0, 0), Counts(stage));
        var kept = library.Items()["kept"];
        Assert.Equal(("offline", library.PathOf("offline", "clip.mp4"), true), (kept.SourceId, kept.FullPath, kept.IsFavorite));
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
        string[] files = ["trip/one/cover.jpg", "trip/two/cover.jpg", "trip/one/extra.jpg", "trip/two/last.jpg"];
        library.Seed([library.Item("stays", "old", "stays.mp4", "stays"), .. files.Select(file => library.Item(file, "old", file, "same content"))]);
        foreach (var file in files)
        {
            library.Move("old", file, "new", file["trip/".Length..]);
        }

        var service = library.CreateService();
        service.SetMediaFileLister((root, list) =>
            listedBackwards ? list(root).OrderDescending(StringComparer.Ordinal) : list(root).Order(StringComparer.Ordinal));

        Assert.Equal((0, 0, 0, 4, 0), Counts(await RefreshSourcesAsync(service)));
        Assert.All(files, file => Assert.Equal(library.PathOf("new", file["trip/".Length..]), library.Items()[file].FullPath));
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
        var library = new MovedFilesLibrary(scope, ["old", "new"]);
        library.Seed(
        [
            library.Item("stays", "old", "stays.mp4", "stays"),
            library.Item("renamed", "old", "name.mp4", "renamed content"),
            library.Item("moved", "old", "clip.mp4", "content"),
            library.Item("deleted", "old", "deleted.mp4", "this one is deleted")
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

        Assert.Equal((1, 1, 1, 1, 0), Counts(await RefreshSourcesAsync(library.CreateService())));
        var items = library.Items();
        Assert.Equal(library.PathOf("old", "new name.mp4"), items["renamed"].FullPath);
        Assert.Equal(library.PathOf("new", "clip.mp4"), items["moved"].FullPath);
        Assert.False(items.ContainsKey("deleted"));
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

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task SourceRefresh_FileCopiedThenRemoved_KeepsItsItem_InPlaceOfTheCopyARefreshAdded(bool oldSourceFirst)
    {
        using var scope = new DataFolderScope();
        var library = new MovedFilesLibrary(scope, oldSourceFirst ? ["old", "new"] : ["new", "old"]);
        var added = new DateTime(2020, 1, 2, 3, 4, 5, DateTimeKind.Utc);
        library.Seed(
            [
                library.Item("stays", "old", "stays.mp4", "stays"),
                library.Item("original", "old", "trip/clip.mp4", "content") with
                {
                    IsFavorite = true,
                    RatingHalfStars = 7,
                    PlayCount = 2,
                    LastPlayedUtc = new DateTime(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc),
                    DateAddedUtc = added,
                    Tags = ["Trip"]
                }
            ],
            [new SeedTag("Trip")]);
        var service = library.CreateService();
        library.Write("new", "trip/clip.mp4", "content");

        // While the original is still there, its copy is an item of its own, which plays like any other.
        Assert.Equal((1, 0, 0, 0, 0), Counts(await RefreshSourcesAsync(service)));
        var copy = Assert.Single(library.Items().Values, item => item.Id is not ("stays" or "original"));
        Assert.NotNull(library.Session.RecordPlayback(copy.Id));
        var copyPlayed = library.Items()[copy.Id].LastPlayedUtc;
        Assert.Equal((true, 2), (library.Items()["original"].IsFavorite, library.Items()["original"].PlayCount));

        File.Delete(library.PathOf("old", "trip/clip.mp4"));
        service.SetCandidateReader((path, _) => throw new InvalidOperationException($"{path} was already fingerprinted."));

        Assert.Equal((0, 0, 0, 1, 0), Counts(await RefreshSourcesAsync(service)));
        Assert.Equal([("original", library.PathOf("new", "trip/clip.mp4")), ("stays", library.PathOf("old", "stays.mp4"))], library.Paths());
        var moved = library.Items()["original"];
        Assert.Equal(("new", true, 3, copyPlayed), (moved.SourceId, moved.IsFavorite, moved.PlayCount, moved.LastPlayedUtc));
        Assert.Equal(["Trip"], moved.Tags);
        Assert.Equal(7, library.Session.ReadPlaybackItem("original")!.RatingHalfStars);
        Assert.Equal(added, CatalogSeed.ReadDatesAdded(library.Session.DatabasePath)["original"]);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task SourceRefresh_CopyFirstFoundHalfCopied_IsReadAgain_AndItsOriginalTakesItsPlace(bool sizeSetFirst)
    {
        using var scope = new DataFolderScope();
        var library = new MovedFilesLibrary(scope, ["old", "new"]);
        library.Seed([library.Item("stays", "old", "stays.mp4", "stays"), library.Item("original", "old", "clip.mp4", "content") with { IsFavorite = true }]);
        var service = library.CreateService();
        // Copying can set the file's size first and then fill it in, or let it grow.
        library.Write("new", "clip.mp4", sizeSetFirst ? "con...." : "con");
        File.SetLastWriteTimeUtc(library.PathOf("new", "clip.mp4"), new DateTime(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc));
        Assert.Equal((1, 0, 0, 0, 0), Counts(await RefreshSourcesAsync(service)));
        if (!sizeSetFirst)
        {
            // It changed while the fingerprint stage read it, so it has no fingerprint.
            var copy = Assert.Single(library.Items().Values, item => item.Id is not ("stays" or "original"));
            Assert.True(library.Session.SetFingerprint(copy.Id, null, "SHA-256", 1, 2, null));
        }

        library.Write("new", "clip.mp4", "content");
        File.Delete(library.PathOf("old", "clip.mp4"));

        Assert.Equal((0, 0, 0, 1, 0), Counts(await RefreshSourcesAsync(service)));
        Assert.Equal([("original", library.PathOf("new", "clip.mp4")), ("stays", library.PathOf("old", "stays.mp4"))], library.Paths());
        Assert.True(library.Items()["original"].IsFavorite);
    }

    [Theory]
    [InlineData("tag")]
    [InlineData("favorite")]
    [InlineData("blacklist")]
    [InlineData("rating")]
    public async Task SourceRefresh_CopyTheUserMarked_StaysItsOwnItem(string mark)
    {
        using var scope = new DataFolderScope();
        var library = new MovedFilesLibrary(scope, ["old", "new"]);
        library.Seed(
            [
                library.Item("stays", "old", "stays.mp4", "stays"),
                library.Item("original", "old", "clip.mp4", "content") with { PlayCount = 2 },
                library.Item("copy", "new", "clip.mp4", "content") with
                {
                    Tags = mark == "tag" ? ["Mine"] : [],
                    IsFavorite = mark == "favorite",
                    IsBlacklisted = mark == "blacklist",
                    RatingHalfStars = mark == "rating" ? 1 : null
                }
            ],
            [new SeedTag("Mine")]);
        File.Delete(library.PathOf("old", "clip.mp4"));

        Assert.Equal((0, 1, 0, 0, 0), Counts(await RefreshSourcesAsync(library.CreateService())));
        Assert.Equal([("copy", library.PathOf("new", "clip.mp4")), ("stays", library.PathOf("old", "stays.mp4"))], library.Paths());
        Assert.Equal(0, library.Items()["copy"].PlayCount);
    }

    [Theory]
    [InlineData("disabled")]
    [InlineData("missing folder")]
    [InlineData("no media files")]
    public async Task SourceRefresh_CopyInASourceThatMayBeOffline_IsNeverUsed(string state)
    {
        using var scope = new DataFolderScope();
        var library = new MovedFilesLibrary(scope, ["offline", "online"], disabled: state == "disabled" ? "offline" : null);
        library.Seed(
        [
            library.Item("stays", "online", "stays.mp4", "stays"),
            library.Item("deleted", "online", "clip.mp4", "content") with { IsFavorite = true, PlayCount = 2 },
            library.Item("copy", "offline", "clip.mp4", "content") with { PlayCount = 1 }
        ]);
        var copy = JsonSerializer.Serialize(library.Items()["copy"]);
        File.Delete(library.PathOf("online", "clip.mp4"));
        if (state != "disabled")
        {
            File.Delete(library.PathOf("offline", "clip.mp4"));
        }

        if (state == "missing folder")
        {
            Directory.Delete(library.Root("offline"));
        }

        Assert.Equal((0, 1, 0, 0, 0), Counts(await RefreshSourcesAsync(library.CreateService())));
        Assert.Equal(["copy", "stays"], library.Items().Keys.Order(StringComparer.Ordinal));
        Assert.Equal(copy, JsonSerializer.Serialize(library.Items()["copy"]));
    }

    [Fact]
    public async Task SourceRefresh_CopyMarkedWhileTheRefreshMatches_StaysItsOwnItem_AndTheOriginalIsNotRemovedInThatRefresh()
    {
        using var scope = new DataFolderScope();
        var library = new MovedFilesLibrary(scope, ["old", "new"]);
        library.Seed(
        [
            library.Item("stays", "old", "stays.mp4", "stays"),
            library.Item("original", "old", "clip.mp4", "content"),
            library.Item("copy", "new", "clip.mp4", "content") with { Fingerprint = null, FingerprintStatus = 0 }
        ]);
        File.Delete(library.PathOf("old", "clip.mp4"));
        var service = library.CreateService();
        service.SetCandidateReader((path, read) =>
        {
            library.Session.SetItemsFlag(["copy"], CatalogItemFlag.Favorite, true);
            return read(path);
        });

        Assert.Equal((0, 0, 0, 0, 0), Counts(await RefreshSourcesAsync(service)));
        Assert.Equal(
            [("copy", library.PathOf("new", "clip.mp4")), ("original", library.PathOf("old", "clip.mp4")), ("stays", library.PathOf("old", "stays.mp4"))],
            library.Paths());
        Assert.True(library.Items()["copy"].IsFavorite);
    }

    [Fact]
    public async Task SourceRefresh_CopyThatCannotBeReadInFull_KeepsTheOriginalsItem_UntilTheNextRefreshMatchesThem()
    {
        using var scope = new DataFolderScope();
        var library = new MovedFilesLibrary(scope, ["old", "new"]);
        library.Seed(
        [
            library.Item("stays", "old", "stays.mp4", "stays"),
            library.Item("original", "old", "clip.mp4", "content"),
            library.Item("copy", "new", "clip.mp4", "content") with { Fingerprint = null, FingerprintStatus = 0 }
        ]);
        File.Delete(library.PathOf("old", "clip.mp4"));
        var service = library.CreateService();
        service.SetCandidateReader((_, _) => new FileFingerprintResult { Error = "The file can't be read." });

        Assert.Equal((0, 0, 0, 0, 1), Counts(await RefreshSourcesAsync(service)));
        Assert.Equal(["copy", "original", "stays"], library.Items().Keys.Order(StringComparer.Ordinal));

        service.SetCandidateReader((path, read) => read(path));
        Assert.Equal((0, 0, 0, 1, 0), Counts(await RefreshSourcesAsync(service)));
        Assert.Equal([("original", library.PathOf("new", "clip.mp4")), ("stays", library.PathOf("old", "stays.mp4"))], library.Paths());
    }

    [Fact]
    public async Task SourceRefresh_ItemOfTheSameSizeWithOtherContent_IsNoCopy_AndKeepsNothing()
    {
        using var scope = new DataFolderScope();
        var library = new MovedFilesLibrary(scope, ["old", "new"]);
        library.Seed(
        [
            library.Item("stays", "old", "stays.mp4", "stays"),
            library.Item("deleted", "old", "clip.mp4", "content"),
            library.Item("other", "new", "clip.mp4", "CONTENT")
        ]);
        File.Delete(library.PathOf("old", "clip.mp4"));

        Assert.Equal((0, 1, 0, 0, 0), Counts(await RefreshSourcesAsync(library.CreateService())));
        Assert.Equal([("other", library.PathOf("new", "clip.mp4")), ("stays", library.PathOf("old", "stays.mp4"))], library.Paths());
    }

    [Fact]
    public async Task SourceRefresh_MovedFile_IsMatchedBeforeACopy()
    {
        using var scope = new DataFolderScope();
        var library = new MovedFilesLibrary(scope, ["old", "new"]);
        library.Seed(
        [
            library.Item("stays", "old", "stays.mp4", "stays"),
            library.Item("moved", "old", "clip.mp4", "content"),
            library.Item("copy", "old", "copy/clip.mp4", "content")
        ]);
        library.Move("old", "clip.mp4", "new", "renamed.mp4");

        Assert.Equal((0, 0, 0, 1, 0), Counts(await RefreshSourcesAsync(library.CreateService())));
        Assert.Equal(
            [("copy", library.PathOf("old", "copy/clip.mp4")), ("moved", library.PathOf("new", "renamed.mp4")), ("stays", library.PathOf("old", "stays.mp4"))],
            library.Paths());
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task SourceRefresh_WhileTheAppDeletesAFile_LeavesItsItemAlone_SoTheKeptFileKeepsItsData(bool duplicateApply)
    {
        using var scope = new DataFolderScope();
        var library = new MovedFilesLibrary(scope, ["media"]);
        library.Seed(
        [
            library.Item("stays", "media", "stays.mp4", "stays"),
            library.Item("deleted", "media", "deleted.mp4", "content") with { IsFavorite = true, PlayCount = 2 },
            library.Item("kept", "media", "kept.mp4", "content") with { PlayCount = 5 }
        ]);
        var kept = JsonSerializer.Serialize(library.Items()["kept"]);
        var operations = new LibraryOperationsService(library.Host, NullLogger<LibraryOperationsService>.Instance, scope.RootPath);
        var hold = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        operations.HoldNextItemRemoval(hold.Task);
        var deletion = Task.Run(() => duplicateApply
            ? operations.ApplyDuplicateSelection(
                new DuplicateApplyRequest { Selections = [new DuplicateApplySelection { KeepItemId = "kept", ItemIds = ["kept", "deleted"] }] },
                out _).RemovedFromLibrary
            : operations.DeleteFiles(["deleted"], out _).DeletedCount);
        try
        {
            await operations.ItemRemovalEntered.WaitAsync(TimeSpan.FromSeconds(15));
            Assert.False(File.Exists(library.PathOf("media", "deleted.mp4")));

            Assert.Equal((0, 0, 0, 0, 0), Counts(await RefreshSourcesAsync(library.CreateService())));
            Assert.Equal(["deleted", "kept", "stays"], library.Items().Keys.Order(StringComparer.Ordinal));
        }
        finally
        {
            hold.TrySetResult();
        }

        Assert.Equal(1, await deletion);
        Assert.Equal(["kept", "stays"], library.Items().Keys.Order(StringComparer.Ordinal));
        Assert.Equal(kept, JsonSerializer.Serialize(library.Items()["kept"]));
        Assert.False(library.Host.ItemsBeingDeleted.Contains("deleted"));
    }

    [Fact]
    public void DeleteFiles_ThatCannotRemoveItsItems_NoLongerCountsThemAsBeingDeleted()
    {
        using var scope = new DataFolderScope();
        var library = new MovedFilesLibrary(scope, ["media"]);
        library.Seed([library.Item("deleted", "media", "deleted.mp4", "content")]);
        using (var connection = new SqliteConnection($"Data Source={library.Session.DatabasePath};Pooling=False"))
        {
            connection.Open();
            using var command = connection.CreateCommand();
            command.CommandText = "CREATE TRIGGER blocked BEFORE DELETE ON items BEGIN SELECT RAISE(ABORT, 'blocked'); END;";
            command.ExecuteNonQuery();
        }

        var operations = new LibraryOperationsService(library.Host, NullLogger<LibraryOperationsService>.Instance, scope.RootPath);
        Assert.Throws<SqliteException>(() => operations.DeleteFiles(["deleted"], out _));

        Assert.False(File.Exists(library.PathOf("media", "deleted.mp4")));
        Assert.False(library.Host.ItemsBeingDeleted.Contains("deleted"));
    }

    [Fact]
    public void ItemsBeingDeleted_KeepsAnItemUntilEveryDeletionOfItEnds()
    {
        var deleting = new ItemsBeingDeleted();
        var first = deleting.Add(["a", "b"]);
        using (deleting.Add(["a"]))
        {
            first.Dispose();
            Assert.True(deleting.Contains("a"));
            Assert.False(deleting.Contains("b"));
        }

        Assert.False(deleting.Contains("a"));
    }

    [Theory]
    [InlineData("renamed")]
    [InlineData("moved to a third source")]
    [InlineData("gone, with another copy left")]
    public async Task SourceRefresh_OriginalAndItsCopyBothMissing_KeepsTheOriginal_UntilItTakesTheCopysPlace(string copyState)
    {
        using var scope = new DataFolderScope();
        var library = new MovedFilesLibrary(scope, ["old", "new", "third"]);
        library.Seed(
        [
            library.Item("stays", "old", "stays.mp4", "stays"),
            library.Item("new-stays", "new", "stays.mp4", "new stays"),
            library.Item("original", "old", "clip.mp4", "content") with { IsFavorite = true, PlayCount = 2 },
            library.Item("copy", "new", "trip/clip.mp4", "content") with { PlayCount = 1 },
            .. copyState == "gone, with another copy left" ? [library.Item("other", "new", "other/clip.mp4", "content") with { PlayCount = 4 }] : Array.Empty<SeedItem>()
        ]);
        File.Delete(library.PathOf("old", "clip.mp4"));
        string newPath;
        switch (copyState)
        {
            case "renamed":
                library.Move("new", "trip/clip.mp4", "new", "trip/renamed.mp4");
                newPath = library.PathOf("new", "trip/renamed.mp4");
                break;
            case "moved to a third source":
                library.Move("new", "trip/clip.mp4", "third", "trip/clip.mp4");
                newPath = library.PathOf("third", "trip/clip.mp4");
                break;
            default:
                File.Delete(library.PathOf("new", "trip/clip.mp4"));
                newPath = library.PathOf("new", "other/clip.mp4");
                break;
        }

        // The copy's own source or path is closer, so the copy gets the one file left, and the original has none.
        var first = Counts(await RefreshSourcesAsync(library.CreateService()));
        Assert.Equal((0, 0, 1, 1), (first.Added, first.Removed, first.Renamed + first.Moved, first.Unmatched));
        Assert.Equal(newPath, library.Items()["copy"].FullPath);
        Assert.Equal(library.PathOf("old", "clip.mp4"), library.Items()["original"].FullPath);

        Assert.Equal((0, 0, 0, 1, 0), Counts(await RefreshSourcesAsync(library.CreateService())));
        var items = library.Items();
        Assert.Equal(["new-stays", "original", "stays"], items.Keys.Order(StringComparer.Ordinal));
        Assert.Equal(
            (newPath, true, copyState == "gone, with another copy left" ? 7 : 3),
            (items["original"].FullPath, items["original"].IsFavorite, items["original"].PlayCount));
    }

    [Fact]
    public async Task SourceRefresh_OriginalKeptForItsMarkedCopy_IsRemovedByTheNextRefresh()
    {
        using var scope = new DataFolderScope();
        var library = new MovedFilesLibrary(scope, ["old", "new"]);
        library.Seed(
        [
            library.Item("stays", "old", "stays.mp4", "stays"),
            library.Item("original", "old", "clip.mp4", "content"),
            library.Item("copy", "new", "clip.mp4", "content") with { IsFavorite = true }
        ]);
        File.Delete(library.PathOf("old", "clip.mp4"));
        library.Move("new", "clip.mp4", "new", "renamed.mp4");
        library.Write("new", "stays too.mp4", "stays too");

        Assert.Equal((1, 0, 1, 0, 1), Counts(await RefreshSourcesAsync(library.CreateService())));
        Assert.Equal((0, 1, 0, 0, 0), Counts(await RefreshSourcesAsync(library.CreateService())));
        Assert.False(library.Items().ContainsKey("original"));
    }

    [Fact]
    public async Task SourceRefresh_MissingItemOfATakenFilesSizeWithOtherContent_IsRemoved()
    {
        using var scope = new DataFolderScope();
        var library = new MovedFilesLibrary(scope, ["old", "new"]);
        library.Seed(
        [
            library.Item("stays", "old", "stays.mp4", "stays"),
            library.Item("moved", "old", "moved.mp4", "content a"),
            library.Item("deleted", "old", "deleted.mp4", "content b")
        ]);
        library.Move("old", "moved.mp4", "new", "moved.mp4");
        File.Delete(library.PathOf("old", "deleted.mp4"));

        Assert.Equal((0, 1, 0, 1, 0), Counts(await RefreshSourcesAsync(library.CreateService())));
        Assert.Equal(["moved", "stays"], library.Items().Keys.Order(StringComparer.Ordinal));
    }

    [Fact]
    public async Task SourceRefresh_FileThatAppearsAtAnotherMissingItemsPath_KeepsTheItemItCouldBe()
    {
        using var scope = new DataFolderScope();
        var library = new MovedFilesLibrary(scope, ["media"]);
        library.Seed(
        [
            library.Item("stays", "media", "stays.mp4", "stays"),
            library.Item("clip", "media", "clip.mp4", "content"),
            library.Item("other", "media", "other.mp4", "another file's content")
        ]);
        File.Delete(library.PathOf("media", "clip.mp4"));
        File.Delete(library.PathOf("media", "other.mp4"));
        var service = library.CreateService();
        var listings = 0;
        service.SetMediaFileLister((root, list) =>
        {
            if (++listings == 2)
            {
                library.Write("media", "other.mp4", "content");
            }

            return list(root);
        });

        Assert.Equal((0, 0, 0, 0, 2), Counts(await RefreshSourcesAsync(service)));
        Assert.Equal(["clip", "other", "stays"], library.Items().Keys.Order(StringComparer.Ordinal));
    }

    [Theory]
    [InlineData("a copy in another source")]
    [InlineData("a copy in its own source")]
    [InlineData("a new file in another source")]
    public async Task SourceRefresh_FileMovedWhileSourcesAreListed_SeenInNeitherPlace_TakesNothingElseInItsPlace(string other)
    {
        using var scope = new DataFolderScope();
        // The file's new source is listed before it moves there, and its old one after.
        var library = new MovedFilesLibrary(scope, ["target", "old", "other"]);
        SeedItem[] copies = other switch
        {
            "a copy in another source" => [library.Item("copy", "other", "elsewhere.mp4", "content")],
            "a copy in its own source" => [library.Item("copy", "old", "elsewhere.mp4", "content")],
            _ => []
        };
        library.Seed([library.Item("stays", "old", "stays.mp4", "stays"), library.Item("clip", "old", "clip.mp4", "content") with { IsFavorite = true }, .. copies]);
        if (copies.Length == 0)
        {
            library.Write("other", "elsewhere.mp4", "content");
        }

        var before = library.Paths();
        var service = library.CreateService();
        var moved = false;
        service.SetMediaFileLister((root, list) =>
        {
            var listed = list(root).ToList();
            if (!moved && root == library.Root("target"))
            {
                moved = true;
                library.Move("old", "clip.mp4", "target", "moved/clip.mp4");
            }

            return listed;
        });

        Assert.Equal((0, 0, 0, 0, copies.Length == 0 ? 2 : 1), Counts(await RefreshSourcesAsync(service)));
        Assert.Equal(before, library.Paths());

        Assert.Equal((copies.Length == 0 ? 1 : 0, 0, 0, 1, 0), Counts(await RefreshSourcesAsync(service)));
        Assert.Equal((library.PathOf("target", "moved/clip.mp4"), true), (library.Items()["clip"].FullPath, library.Items()["clip"].IsFavorite));
        Assert.All(copies, copy => Assert.Equal(copy.FullPath, library.Items()["copy"].FullPath));
    }

    [Theory]
    [InlineData("move")]
    [InlineData("copy")]
    [InlineData("removal")]
    public async Task SourceRefresh_ItemWhosePathIsListedAgain_StaysAsItWas(string waitingFor)
    {
        using var scope = new DataFolderScope();
        var library = new MovedFilesLibrary(scope, ["old", "other"]);
        SeedItem[] copies = waitingFor == "copy" ? [library.Item("copy", "other", "copy.mp4", "content")] : [];
        library.Seed([library.Item("stays", "old", "stays.mp4", "stays"), library.Item("clip", "old", "clip.mp4", "content"), .. copies]);
        File.Delete(library.PathOf("old", "clip.mp4"));
        if (waitingFor == "move")
        {
            library.Write("other", "new.mp4", "content");
        }

        var before = library.Paths();
        var service = library.CreateService();
        var listings = 0;
        service.SetMediaFileLister((root, list) =>
        {
            if (root == library.Root("old") && ++listings == 2)
            {
                // Other content, so only its path can tell that it's back.
                library.Write("old", "clip.mp4", "changed content");
            }

            return list(root);
        });

        Assert.Equal((0, 0, 0, 0, waitingFor == "move" ? 2 : 1), Counts(await RefreshSourcesAsync(service)));
        Assert.Equal(2, listings);
        Assert.Equal(before, library.Paths());
    }

    [Theory]
    [InlineData("missing folder")]
    [InlineData("missing folder, empty before")]
    [InlineData("no media files")]
    [InlineData("IOException")]
    [InlineData("UnauthorizedAccessException")]
    public async Task SourceRefresh_SourceThatDropsOutBeforeItIsListedAgain_HoldsEveryMoveBetweenSourcesCopyAndRemoval(string problem)
    {
        using var scope = new DataFolderScope();
        var library = new MovedFilesLibrary(scope, ["old", "new", "drops"]);
        var emptyBefore = problem == "missing folder, empty before";
        library.Seed(
        [
            library.Item("stays", "old", "stays.mp4", "stays"),
            library.Item("moved", "old", "moved.mp4", "moved content"),
            library.Item("renamed", "old", "renamed.mp4", "renamed content 1"),
            library.Item("deleted", "old", "deleted.mp4", "this file is deleted"),
            library.Item("original", "old", "original.mp4", "the copied file's content"),
            library.Item("copy", "new", "copy.mp4", "the copied file's content"),
            .. emptyBefore ? Array.Empty<SeedItem>() : [library.Item("drops", "drops", "drops.mp4", "in the source that drops out")]
        ]);
        library.Move("old", "moved.mp4", "new", "moved.mp4");
        library.Move("old", "renamed.mp4", "old", "new name.mp4");
        File.Delete(library.PathOf("old", "deleted.mp4"));
        File.Delete(library.PathOf("old", "original.mp4"));
        library.Write("new", "added.mp4", "added");
        var service = library.CreateService();
        var listings = 0;
        service.SetMediaFileLister((root, list) =>
        {
            if (root != library.Root("drops"))
            {
                return list(root);
            }

            listings++;
            var listed = list(root).ToList();
            if (listings == 1 && problem.StartsWith("missing folder", StringComparison.Ordinal))
            {
                Directory.Delete(root, recursive: true);
            }

            return (listings, problem) switch
            {
                (2, "no media files") => [],
                (2, "IOException") => PartialListing(listed, new IOException("The share stopped answering.")),
                (2, "UnauthorizedAccessException") => PartialListing(listed, new UnauthorizedAccessException()),
                _ => listed
            };
        });

        // Only the rename within its source and the added file are saved. What's held is three items, and the new file
        // that one of them waits for.
        var run = await RefreshSourcesAsync(service);
        Assert.Equal((1, 0, 1, 0, 4), Counts(run));
        var items = library.Items();
        Assert.Equal(library.PathOf("old", "moved.mp4"), items["moved"].FullPath);
        Assert.Equal(library.PathOf("old", "new name.mp4"), items["renamed"].FullPath);
        Assert.Equal(library.PathOf("old", "original.mp4"), items["original"].FullPath);
        Assert.Equal(library.PathOf("new", "copy.mp4"), items["copy"].FullPath);
        Assert.True(items.ContainsKey("deleted"));
        Assert.DoesNotContain(items.Values, item => item.FullPath == library.PathOf("new", "moved.mp4"));
        var warning = Assert.Single(ReadSourceRefreshLogLines(scope.RootPath));
        Assert.Contains("[warn]", warning, StringComparison.Ordinal);
        Assert.Contains($"root={library.Root("drops")} dropped out", warning, StringComparison.Ordinal);
        Assert.Empty(service.GetStatus().KeptSources);

        // Once it's back, they're saved.
        Directory.CreateDirectory(library.Root("drops"));
        if (!emptyBefore)
        {
            library.Write("drops", "drops.mp4", "in the source that drops out");
        }

        Assert.Equal((0, 1, 0, 2, 0), Counts(await RefreshSourcesAsync(service)));
        Assert.Equal(library.PathOf("new", "moved.mp4"), library.Items()["moved"].FullPath);
        Assert.Equal(library.PathOf("new", "copy.mp4"), library.Items()["original"].FullPath);

        static IEnumerable<string> PartialListing(List<string> listed, Exception problem)
        {
            foreach (var path in listed)
            {
                yield return path;
            }

            throw problem;
        }
    }

    [Fact]
    public async Task SourceRefresh_StoppedWhileSourcesAreListedAgain_IsCanceled_AndChangesNothing()
    {
        using var scope = new DataFolderScope();
        var library = new MovedFilesLibrary(scope, ["old", "new"]);
        library.Seed([library.Item("stays", "old", "stays.mp4", "stays"), library.Item("clip", "old", "clip.mp4", "content")]);
        library.Move("old", "clip.mp4", "new", "clip.mp4");
        var before = library.Paths();
        var service = library.CreateService();
        service.SetMediaToolsAvailable(ffmpeg: false, ffprobe: false);
        var listings = 0;
        service.SetMediaFileLister((root, list) =>
        {
            if (++listings <= 2)
            {
                return list(root);
            }

            service.CancelRunsForShutdown();
            throw new OperationCanceledException();
        });

        Assert.True(service.TryStartManual().Accepted);
        var stopped = await WaitForStopAsync(service, TimeSpan.FromSeconds(30));

        Assert.False(stopped.Failed);
        Assert.Null(stopped.CompletedUtc);
        Assert.Equal(3, listings);
        Assert.Equal(before, library.Paths());
        Assert.Empty(ReadSourceRefreshLogLines(scope.RootPath));
    }

    [Fact]
    public async Task SourceRefresh_MoveWithinASource_ListsTheSourcesOnce()
    {
        using var scope = new DataFolderScope();
        var library = new MovedFilesLibrary(scope, ["media"]);
        library.Seed([library.Item("stays", "media", "stays.mp4", "stays"), library.Item("clip", "media", "clip.mp4", "content")]);
        library.Move("media", "clip.mp4", "media", "folder/clip.mp4");
        library.Write("media", "added.mp4", "added");
        var service = library.CreateService();
        var listings = 0;
        service.SetMediaFileLister((root, list) =>
        {
            listings++;
            return list(root);
        });

        Assert.Equal((1, 0, 0, 1, 0), Counts(await RefreshSourcesAsync(service)));
        Assert.Equal(1, listings);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task SourceRefresh_ItemAnUnreadableNewFileCouldBe_TakesNoCopysPlace(bool sizeCanBeRead)
    {
        if (!sizeCanBeRead && (OperatingSystem.IsWindows() || FilePermissions.AreIgnored))
        {
            return;
        }

        using var scope = new DataFolderScope();
        var library = new MovedFilesLibrary(scope, ["old", "new", "copies"]);
        library.Seed(
        [
            library.Item("stays", "old", "stays.mp4", "stays"),
            library.Item("clip", "old", "clip.mp4", "content") with { IsFavorite = true },
            library.Item("copy", "copies", "clip.mp4", "content")
        ]);
        library.Move("old", "clip.mp4", "new", "folder/clip.mp4");
        var copy = JsonSerializer.Serialize(library.Items()["copy"]);
        var service = library.CreateService();
        var readable = false;
        service.SetMediaFileLister((root, list) => root == library.Root("new") ? [library.PathOf("new", "folder/clip.mp4")] : list(root));
        service.SetCandidateReader((path, read) =>
            readable ? read(path) : new FileFingerprintResult { Error = "The file can't be read." });

        using (sizeCanBeRead ? null : new ClosedFolder(library.PathOf("new", "folder")))
        {
            Assert.Equal((0, 0, 0, 0, 2), Counts(await RefreshSourcesAsync(service)));
        }

        Assert.Equal(library.PathOf("old", "clip.mp4"), library.Items()["clip"].FullPath);
        Assert.Equal(copy, JsonSerializer.Serialize(library.Items()["copy"]));

        readable = true;
        Assert.Equal((0, 0, 0, 1, 0), Counts(await RefreshSourcesAsync(service)));
        Assert.Equal((library.PathOf("new", "folder/clip.mp4"), true), (library.Items()["clip"].FullPath, library.Items()["clip"].IsFavorite));
        Assert.Equal(copy, JsonSerializer.Serialize(library.Items()["copy"]));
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
        Assert.Empty(ReadSourceRefreshLogLines(scope.RootPath));
    }

    [Fact]
    public async Task SourceRefresh_FileThatVanishedOnceItWasListed_AndIsThereWhenItIsListedAgain_KeepsTheItemItCouldBe()
    {
        using var scope = new DataFolderScope();
        var library = new MovedFilesLibrary(scope, ["old", "new"]);
        library.Seed([library.Item("stays", "old", "stays.mp4", "stays"), library.Item("clip", "old", "clip.mp4", "content")]);
        File.Delete(library.PathOf("old", "clip.mp4"));
        var service = library.CreateService();
        var listings = 0;
        service.SetMediaFileLister((root, list) =>
        {
            if (root != library.Root("new"))
            {
                return list(root);
            }

            if (++listings == 2)
            {
                library.Write("new", "clip.mp4", "content");
            }

            return [library.PathOf("new", "clip.mp4")];
        });

        Assert.Equal((0, 0, 0, 0, 1), Counts(await RefreshSourcesAsync(service)));
        Assert.Equal((0, 0, 0, 1, 0), Counts(await RefreshSourcesAsync(service)));
        Assert.Equal(library.PathOf("new", "clip.mp4"), library.Items()["clip"].FullPath);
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
        Assert.Empty(ReadSourceRefreshLogLines(scope.RootPath));
        Assert.Equal((0, 0, 0, 0, 0), Counts(await RefreshSourcesAsync(library.CreateService())));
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

        using (new ClosedFolder(library.PathOf("new", "closed")))
        {
            Assert.Equal((0, 1, 0, 0, 2), Counts(await RefreshSourcesAsync(service)));
        }

        Assert.Equal(["stays", "video"], library.Items().Keys.Order(StringComparer.Ordinal));
    }

    [Fact]
    public async Task SourceRefresh_HashedCopyWhoseSizeCannotBeRead_KeepsOnlyTheItemsOfItsStoredSize()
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
            library.Item("same size", "old", "same.mp4", "content"),
            library.Item("other size", "old", "other.mp4", "a longer file's content"),
            library.Item("copy", "new", "closed/copy.mp4", "content")
        ]);
        File.Delete(library.PathOf("old", "same.mp4"));
        File.Delete(library.PathOf("old", "other.mp4"));
        var service = library.CreateService();
        service.SetMediaFileLister((root, list) => root == library.Root("new") ? [library.PathOf("new", "closed/copy.mp4")] : list(root));

        using (new ClosedFolder(library.PathOf("new", "closed")))
        {
            Assert.Equal((0, 1, 0, 0, 1), Counts(await RefreshSourcesAsync(service)));
        }

        Assert.Equal(["copy", "same size", "stays"], library.Items().Keys.Order(StringComparer.Ordinal));
    }

    [Fact]
    public async Task SourceRefresh_FilesThatCannotBeRead_GetOneWarning_WithTheirCountAndAnExample()
    {
        using var scope = new DataFolderScope();
        var library = new MovedFilesLibrary(scope, ["old", "new"]);
        library.Seed(
        [
            library.Item("stays", "old", "stays.mp4", "stays"),
            library.Item("a", "old", "a.mp4", "a content"),
            library.Item("b", "old", "b.mp4", "b's content"),
            library.Item("copied", "old", "c.mp4", "the copied file's content"),
            library.Item("copy", "new", "c.mp4", "the copied file's content") with { Fingerprint = null, FingerprintStatus = 0 }
        ]);
        library.Move("old", "a.mp4", "new", "a.mp4");
        library.Move("old", "b.mp4", "new", "b.mp4");
        File.Delete(library.PathOf("old", "c.mp4"));
        var service = library.CreateService();
        service.SetCandidateReader((_, _) => new FileFingerprintResult { Error = "The file can't be read." });

        Assert.Equal((0, 0, 0, 0, 5), Counts(await RefreshSourcesAsync(service)));

        var warning = Assert.Single(ReadSourceRefreshLogLines(scope.RootPath));
        Assert.Contains("[warn]", warning, StringComparison.Ordinal);
        Assert.Contains("count=3 ", warning, StringComparison.Ordinal);
        Assert.Contains(
            new[] { "a.mp4", "b.mp4", "c.mp4" },
            name => warning.Contains($"example={library.PathOf("new", name)}.", StringComparison.Ordinal));
    }

    [Theory]
    [InlineData("a new file of its size")]
    [InlineData("its unhashed file is a copy")]
    [InlineData("its unhashed file is no copy")]
    public async Task SourceRefresh_FileWhoseNameOnlyChangedCase_IsOpenedByItsListedName(string use)
    {
        using var scope = new DataFolderScope();
        var library = new MovedFilesLibrary(scope, ["old", "new"]);
        library.Write("new", "case.mp4", "case");
        if (File.Exists(library.PathOf("new", "CASE.mp4")))
        {
            // The file system ignores case, so both names open the file.
            return;
        }

        File.Delete(library.PathOf("new", "case.mp4"));
        var isCopy = use == "its unhashed file is a copy";
        library.Seed(
        [
            library.Item("stays", "old", "stays.mp4", "stays"),
            library.Item("missing", "old", "missing.mp4", "missing content") with { IsFavorite = true },
            use == "a new file of its size"
                ? library.Item("renamed", "new", "Clip.mp4", "content")
                : library.Item("renamed", "new", "Clip.mp4", isCopy ? "missing content" : "content") with { Fingerprint = null, FingerprintStatus = 0 }
        ]);
        File.Move(library.PathOf("new", "Clip.mp4"), library.PathOf("new", "clip.mp4"));
        File.Delete(library.PathOf("old", "missing.mp4"));
        if (use == "a new file of its size")
        {
            library.Write("new", "added.mp4", "CONTENT");
        }

        var stage = Counts(await RefreshSourcesAsync(library.CreateService()));

        Assert.Equal((use == "a new file of its size" ? 1 : 0, isCopy ? 0 : 1, 0, isCopy ? 1 : 0, 0), stage);
        if (isCopy)
        {
            Assert.Equal((library.PathOf("new", "clip.mp4"), true), (library.Items()["missing"].FullPath, library.Items()["missing"].IsFavorite));
        }
        else
        {
            // The new spelling isn't saved here.
            Assert.Equal(library.PathOf("new", "Clip.mp4"), library.Items()["renamed"].FullPath);
        }
    }

    [Theory]
    [InlineData(2, 20, 0, null, 2, 20)]
    [InlineData(2, 20, 3, 10, 5, 20)]
    [InlineData(2, 10, 3, 20, 5, 20)]
    [InlineData(0, null, 3, 10, 3, 10)]
    [InlineData(0, null, 0, null, 0, null)]
    public async Task SourceRefresh_ItemThatTakesACopysPlace_AddsItsPlays_AndKeepsTheLaterLastPlayedTime(
        int plays, int? playedDay, int copyPlays, int? copyPlayedDay, int expectedPlays, int? expectedDay)
    {
        static DateTime? Day(int? day) => day is { } value ? new DateTime(2026, 1, value, 0, 0, 0, DateTimeKind.Utc) : null;
        using var scope = new DataFolderScope();
        var library = new MovedFilesLibrary(scope, ["old", "new"]);
        library.Seed(
        [
            library.Item("stays", "old", "stays.mp4", "stays"),
            library.Item("original", "old", "clip.mp4", "content") with { PlayCount = plays, LastPlayedUtc = Day(playedDay) },
            library.Item("copy", "new", "clip.mp4", "content") with { PlayCount = copyPlays, LastPlayedUtc = Day(copyPlayedDay) }
        ]);
        File.Delete(library.PathOf("old", "clip.mp4"));

        Assert.Equal((0, 0, 0, 1, 0), Counts(await RefreshSourcesAsync(library.CreateService())));
        var original = library.Items()["original"];
        Assert.Equal((expectedPlays, Day(expectedDay)), (original.PlayCount, original.LastPlayedUtc));
    }

    [Theory]
    [InlineData("its source's folder was missing")]
    [InlineData("its source listed no media files")]
    [InlineData("its folder was skipped")]
    [InlineData("its file was listed but not found")]
    public async Task SourceRefresh_CopyThatOnlyTheSecondListingHas_KeepsItsOriginal_UntilItTakesTheCopysPlace(string missed)
    {
        using var scope = new DataFolderScope();
        var library = new MovedFilesLibrary(scope, ["copies", "old"]);
        library.Seed(
        [
            library.Item("stays", "old", "stays.mp4", "stays"),
            library.Item("original", "old", "clip.mp4", "content") with { IsFavorite = true },
            library.Item("copy", "copies", "folder/clip.mp4", "content"),
            library.Item("other", "copies", "other.mp4", "another file's content")
        ]);
        File.Delete(library.PathOf("old", "clip.mp4"));
        var copyPath = library.PathOf("copies", "folder/clip.mp4");
        var away = Path.Combine(scope.RootPath, "away");
        if (missed == "its source's folder was missing")
        {
            Directory.Move(library.Root("copies"), away);
        }
        else if (missed == "its file was listed but not found")
        {
            File.Move(copyPath, away);
        }

        var before = library.Paths();
        var service = library.CreateService();
        var oldListings = 0;
        var copyListings = 0;
        service.SetMediaFileLister((root, list) =>
        {
            if (root == library.Root("old"))
            {
                // The copies' source was listed before this one, so it's back for the second listing.
                if (++oldListings == 1 && missed == "its source's folder was missing")
                {
                    Directory.Move(away, library.Root("copies"));
                }

                return list(root);
            }

            copyListings++;
            if (copyListings == 2 && missed == "its file was listed but not found")
            {
                File.Move(away, copyPath);
            }

            return (copyListings, missed) switch
            {
                (1, "its source listed no media files") => [],
                (1, "its folder was skipped") => list(root).Where(path => path != copyPath),
                (1, "its file was listed but not found") => list(root).Append(copyPath),
                _ => list(root)
            };
        });

        Assert.Equal((0, 0, 0, 0, 1), Counts(await RefreshSourcesAsync(service)));
        Assert.Equal(before, library.Paths());

        Assert.Equal((0, 0, 0, 1, 0), Counts(await RefreshSourcesAsync(service)));
        Assert.Equal(["original", "other", "stays"], library.Items().Keys.Order(StringComparer.Ordinal));
        Assert.Equal((copyPath, true), (library.Items()["original"].FullPath, library.Items()["original"].IsFavorite));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task SourceRefresh_FileThatAppearsAndIsGoneWhenItIsRead_HoldsTheItemsOfItsType_ForOneRefresh(bool brokenLink)
    {
        if (brokenLink && OperatingSystem.IsWindows())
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
        var service = library.CreateService();
        var listings = 0;
        service.SetMediaFileLister((root, list) =>
        {
            if (root != library.Root("new") || ++listings != 2)
            {
                return list(root);
            }

            if (brokenLink)
            {
                File.CreateSymbolicLink(library.PathOf("new", "moved on.mp4"), library.PathOf("new", "no such file.mp4"));
            }

            return [library.PathOf("new", "moved on.mp4")];
        });

        Assert.Equal((0, 1, 0, 0, 1), Counts(await RefreshSourcesAsync(service)));
        Assert.Equal(["stays", "video"], library.Items().Keys.Order(StringComparer.Ordinal));
        Assert.Equal((0, 1, 0, 0, 0), Counts(await RefreshSourcesAsync(service)));
    }

    [Fact]
    public async Task SourceRefresh_CopyWhoseFileBecameABrokenLink_HoldsNothingBack()
    {
        if (OperatingSystem.IsWindows())
        {
            return;
        }

        using var scope = new DataFolderScope();
        var library = new MovedFilesLibrary(scope, ["old", "new"]);
        library.Seed(
        [
            library.Item("stays", "old", "stays.mp4", "stays"),
            library.Item("original", "old", "clip.mp4", "content"),
            library.Item("copy", "new", "clip.mp4", "content")
        ]);
        File.Delete(library.PathOf("old", "clip.mp4"));
        File.Delete(library.PathOf("new", "clip.mp4"));
        File.CreateSymbolicLink(library.PathOf("new", "clip.mp4"), library.PathOf("new", "no such file.mp4"));

        Assert.Equal((0, 1, 0, 0, 0), Counts(await RefreshSourcesAsync(library.CreateService())));
        Assert.Equal(["copy", "stays"], library.Items().Keys.Order(StringComparer.Ordinal));
    }

    [Theory]
    [InlineData(1, 2, 1)]
    [InlineData(2, 1, 1)]
    [InlineData(1, null, 1)]
    [InlineData(null, 1, 1)]
    [InlineData(null, null, null)]
    public async Task SourceRefresh_ItemThatTakesACopysPlace_KeepsTheEarlierDateAdded(int? day, int? copyDay, int? expected)
    {
        using var scope = new DataFolderScope();
        var library = CopyTakenLibrary(
            scope,
            item => item with { DateAddedUtc = JanuaryDay(day) },
            copy => copy with { DateAddedUtc = JanuaryDay(copyDay) });

        Assert.Equal((0, 0, 0, 1, 0), Counts(await RefreshSourcesAsync(library.CreateService())));
        Assert.Equal(JanuaryDay(expected), CatalogSeed.ReadDatesAdded(library.Session.DatabasePath)["item"]);
    }

    [Theory]
    [InlineData(true, 1, 5, null, 3)]
    [InlineData(false, 1, 5, null, 3)]
    [InlineData(true, 7, 5, 2, null)]
    [InlineData(false, 7, 5, 2, null)]
    [InlineData(true, null, 4, null, 6)]
    [InlineData(false, null, 4, null, 6)]
    [InlineData(true, null, null, null, null)]
    [InlineData(false, null, null, null, null)]
    public async Task SourceRefresh_ItemThatTakesACopysPlace_HasBothItemsPicksInEachProfile_WithTheLaterTime(
        bool olderMissing, int? picked, int? copyPicked, int? kidsPicked, int? copyKidsPicked)
    {
        using var scope = new DataFolderScope();
        var library = CopyTakenLibrary(scope, olderMissing);
        library.Session.CreateProfile(new LibraryCatalogProfile { Id = "kids", Name = "Kids", Color = "#3e7bfa" });
        string[] profiles = [LibraryCatalogStore.DefaultProfileId, "kids"];
        foreach (var (profile, id, day) in new[]
                 {
                     (profiles[0], "item", picked), (profiles[0], "copy", copyPicked), (profiles[1], "item", kidsPicked), (profiles[1], "copy", copyKidsPicked)
                 })
        {
            if (JanuaryDay(day) is { } at)
            {
                Assert.True(library.Session.SaveRandomPick(profile, new RandomPickChange([], id, at, "folder")));
            }
        }

        var recent = profiles.Select(profile => library.Session.ReadRandomPicks(profile).RecentPicks.ToList()).ToList();

        Assert.Equal((0, 0, 0, 1, 0), Counts(await RefreshSourcesAsync(library.CreateService())));
        foreach (var (profile, days) in new[] { (profiles[0], (picked, copyPicked)), (profiles[1], (kidsPicked, copyKidsPicked)) })
        {
            var latest = new[] { JanuaryDay(days.Item1), JanuaryDay(days.Item2) }.Max();
            var picks = library.Session.ReadRandomPicks(profile).Picks;
            Assert.Equal(latest is { } at ? [new KeyValuePair<string, DateTime>("item", at)] : Array.Empty<KeyValuePair<string, DateTime>>(), picks);
        }

        // The last picks stay as deleting an item leaves them.
        Assert.Equal(recent, profiles.Select(profile => library.Session.ReadRandomPicks(profile).RecentPicks.ToList()));
    }

    [Theory]
    [InlineData(null, 90, 90)]
    [InlineData(0, 90, 90)]
    [InlineData(90, null, 90)]
    [InlineData(90, 0, 90)]
    [InlineData(90, 60, 90)]
    [InlineData(0, null, 0)]
    [InlineData(null, null, null)]
    public async Task SourceRefresh_ItemThatTakesACopysPlace_TakesItsDurationOnlyWithoutOne(int? seconds, int? copySeconds, int? expected)
    {
        foreach (var olderMissing in new[] { true, false })
        {
            using var scope = new DataFolderScope();
            var library = CopyTakenLibrary(
                scope,
                olderMissing,
                item => item with { Duration = Seconds(seconds) },
                copy => copy with { Duration = Seconds(copySeconds) });

            Assert.Equal((0, 0, 0, 1, 0), Counts(await RefreshSourcesAsync(library.CreateService())));
            Assert.Equal(Seconds(expected)?.Ticks, library.Items()["item"].DurationTicks);
        }

        static TimeSpan? Seconds(int? value) => value is { } seconds ? TimeSpan.FromSeconds(seconds) : null;
    }

    /// <summary>
    /// The item's and the copy's loudness results (see <see cref="WithLoudness"/>), and whether the copy's is kept.
    /// </summary>
    public static TheoryData<string, string, bool> LoudnessResults => new()
    {
        { "none", "none", false },
        { "none", "finished", true },
        { "none", "no audio", true },
        { "none", "older", true },
        { "none", "failed", true },
        { "failed", "finished", true },
        { "failed", "no audio", true },
        { "failed", "older", true },
        { "failed", "failed", false },
        { "older", "finished", true },
        { "older", "older", false },
        { "older", "failed", false },
        { "older", "failed over older", false },
        { "failed over older", "finished", true },
        { "failed over older", "older", false },
        { "finished", "none", false },
        { "finished", "finished", false },
        { "finished", "older", false },
        { "finished", "failed", false },
        { "no audio", "finished", false },
        { "no audio", "failed", false }
    };

    [Theory]
    [MemberData(nameof(LoudnessResults))]
    public async Task SourceRefresh_ItemThatTakesACopysPlace_KeepsOneWholeLoudnessResult_AndTheBetterOne(string result, string copyResult, bool copysKept)
    {
        foreach (var olderMissing in new[] { true, false })
        {
            using var scope = new DataFolderScope();
            var library = CopyTakenLibrary(
                scope,
                olderMissing,
                item => WithLoudness(item, result, -10),
                copy => WithLoudness(copy, copyResult, -20));
            var stored = library.Session.ReadRefreshItems().ToDictionary(item => item.Id, Loudness);

            Assert.Equal((0, 0, 0, 1, 0), Counts(await RefreshSourcesAsync(library.CreateService())));
            Assert.Equal(stored[copysKept ? "copy" : "item"], Loudness(library.Session.ReadRefreshItems().Single(item => item.Id == "item")));
        }

        static (bool?, double?, double?, string?, int) Loudness(CatalogRefreshItem item) =>
            (item.HasAudio, item.IntegratedLoudness, item.PeakDb, item.LoudnessError, item.LoudnessAnalysisVersion);
    }

    [Theory]
    [InlineData(true, true)]
    [InlineData(true, false)]
    [InlineData(false, true)]
    [InlineData(false, false)]
    public async Task SourceRefresh_ItemThatTakesACopysPlace_IsNotScannedAgain_WhicheverHadTheScans(bool olderMissing, bool copyHasThem)
    {
        using var scope = new DataFolderScope();
        var library = CopyTakenLibrary(scope, olderMissing, item => copyHasThem ? item : Scanned(item), copy => copyHasThem ? Scanned(copy) : copy);
        var service = library.CreateService();
        Assert.Equal((0, 0, 0, 1, 0), Counts(await RefreshSourcesAsync(service)));

        var scanned = new List<string>();
        service.SetMediaToolsAvailable();
        service.SetDurationProbe((path, _) =>
        {
            scanned.Add("duration " + Path.GetFileName(path));
            return Task.FromResult<TimeSpan?>(TimeSpan.FromSeconds(1));
        });
        service.SetLoudnessAnalyzer((path, _, _) =>
        {
            scanned.Add("loudness " + Path.GetFileName(path));
            return Measured(-14, -1);
        });
        var durationStage = typeof(RefreshPipelineService).GetMethod("RunDurationStageAsync", BindingFlags.NonPublic | BindingFlags.Instance);
        Assert.NotNull(durationStage);
        await (Task)durationStage.Invoke(service, [CancellationToken.None, false])!;
        await InvokeLoudnessStageAsync(service);

        // Only the video that nothing has scanned.
        Assert.Equal(["duration stays.mp4", "loudness stays.mp4"], scanned);

        static SeedItem Scanned(SeedItem item) => WithLoudness(item, "finished", -10) with { Duration = TimeSpan.FromSeconds(90) };
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task SourceRefresh_ItemThatTakesACopysPlace_DoesNotTakeItsThumbnail(bool olderMissing)
    {
        using var scope = new DataFolderScope();
        var library = CopyTakenLibrary(
            scope,
            olderMissing,
            copy: copy => copy with { ThumbnailRevision = ThumbnailRevisionOf(copy), ThumbnailWidth = 480, ThumbnailHeight = 270 });
        var service = library.CreateService();
        Directory.CreateDirectory(Path.GetDirectoryName(service.GetThumbnailPath("copy"))!);
        await File.WriteAllTextAsync(service.GetThumbnailPath("copy"), "thumbnail");

        Assert.Equal((0, 0, 0, 1, 0), Counts(await RefreshSourcesAsync(service)));
        var item = library.Items()["item"];
        Assert.Equal((null, null, null), (item.ThumbnailRevision, item.ThumbnailWidth, item.ThumbnailHeight));
        Assert.False(File.Exists(service.GetThumbnailPath("item")));
        Assert.False(File.Exists(service.GetThumbnailPath("copy")));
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

        var moved = library.Session.MoveItems(
            library.Items().Values
                .Where(item => item.Id is "a" or "b")
                .Select(item => new CatalogItemMove(item.Id, "new", item.FullPath, item.RelativePath, item.FileName, 1, DateTime.UnixEpoch))
                .ToList());
        Assert.Equal(["a", "b"], moved.Order(StringComparer.Ordinal));
        Assert.Equal(revision + 2, library.Session.Revision);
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

    private static DateTime? JanuaryDay(int? day) =>
        day is { } value ? new DateTime(2026, 1, value, 0, 0, 0, DateTimeKind.Utc) : null;

    /// <summary>
    /// A library whose missing item "item" takes the place of its copy "copy" in another source, changed by
    /// <paramref name="item"/> and <paramref name="copy"/>.
    /// </summary>
    private static MovedFilesLibrary CopyTakenLibrary(DataFolderScope scope, Func<SeedItem, SeedItem>? item = null, Func<SeedItem, SeedItem>? copy = null)
    {
        var library = new MovedFilesLibrary(scope, ["old", "new"]);
        var missing = library.Item("item", "old", "clip.mp4", "content");
        var kept = library.Item("copy", "new", "clip.mp4", "content");
        library.Seed([library.Item("stays", "old", "stays.mp4", "stays"), item?.Invoke(missing) ?? missing, copy?.Invoke(kept) ?? kept]);
        File.Delete(library.PathOf("old", "clip.mp4"));
        return library;
    }

    /// <summary>As above, where the item that's missing was added before its copy, or after it.</summary>
    private static MovedFilesLibrary CopyTakenLibrary(
        DataFolderScope scope,
        bool olderMissing,
        Func<SeedItem, SeedItem>? item = null,
        Func<SeedItem, SeedItem>? copy = null)
    {
        return CopyTakenLibrary(
            scope,
            missing => Added(item, missing, olderMissing ? 1 : 2),
            kept => Added(copy, kept, olderMissing ? 2 : 1));

        static SeedItem Added(Func<SeedItem, SeedItem>? change, SeedItem seed, int day) =>
            (change?.Invoke(seed) ?? seed) with { DateAddedUtc = JanuaryDay(day) };
    }

    /// <summary>
    /// An item with a loudness result: none, a finished one, one without audio, one from an older analysis, a failed scan
    /// without any values, or one that failed over older values. <paramref name="lufs"/> tells two items' values apart.
    /// </summary>
    private static SeedItem WithLoudness(SeedItem item, string result, double lufs)
    {
        const int Current = LibraryCatalogStore.LoudnessAnalysisVersion;
        return result switch
        {
            "none" => item with { LoudnessAnalysisVersion = 0 },
            "finished" => item with { HasAudio = true, IntegratedLoudness = lufs, PeakDb = lufs / 10, LoudnessAnalysisVersion = Current },
            "no audio" => item with { HasAudio = false, LoudnessAnalysisVersion = Current },
            "older" => item with { HasAudio = true, IntegratedLoudness = lufs, LoudnessAnalysisVersion = Current - 1 },
            "failed" => item with { HasAudio = true, LoudnessError = $"failed {lufs}", LoudnessAnalysisVersion = 0 },
            "failed over older" => item with
            {
                HasAudio = true,
                IntegratedLoudness = lufs,
                PeakDb = lufs / 10,
                LoudnessError = $"failed {lufs}",
                LoudnessAnalysisVersion = Current - 1
            },
            _ => throw new ArgumentOutOfRangeException(nameof(result), result, "Not a loudness result.")
        };
    }

    private static string ThumbnailRevisionOf(SeedItem item) =>
        FormattableString.Invariant($"{item.Fingerprint}|{item.FileSizeBytes}|{item.LastWriteTimeUtc:O}");

    /// <summary>
    /// Makes a folder one whose files are listed but can't be opened, until it's disposed. It works only where
    /// permissions apply, so not on Windows or as root (see <see cref="FilePermissions.AreIgnored"/>).
    /// </summary>
    private sealed class ClosedFolder : IDisposable
    {
        private readonly string _path;

        public ClosedFolder(string path)
        {
            _path = path;
            SetMode(UnixFileMode.UserRead);
        }

        public void Dispose() => SetMode(UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.UserExecute);

        private void SetMode(UnixFileMode mode)
        {
            if (!OperatingSystem.IsWindows())
            {
                File.SetUnixFileMode(_path, mode);
            }
        }
    }

    /// <summary>
    /// A library with a source folder for each id, in that order. Its files are named by their source and their path in
    /// it, with forward slashes.
    /// </summary>
    private sealed class MovedFilesLibrary
    {
        private readonly DataFolderScope _scope;
        private readonly string[] _sourceIds;
        private readonly string? _disabled;

        public MovedFilesLibrary(DataFolderScope scope, string[] sourceIds, string? disabled = null)
        {
            _scope = scope;
            _sourceIds = sourceIds;
            _disabled = disabled;
            foreach (var id in sourceIds)
            {
                Directory.CreateDirectory(Root(id));
            }
        }

        public LibraryCatalogSession Session { get; private set; } = null!;

        public LibraryCatalogHost Host { get; private set; } = null!;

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
                sources: _sourceIds.Select(id => new SeedSource(id, Root(id), IsEnabled: id != _disabled)),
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
