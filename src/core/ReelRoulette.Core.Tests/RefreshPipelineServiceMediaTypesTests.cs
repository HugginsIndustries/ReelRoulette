using ReelRoulette.Core.Library;
using Xunit;

namespace ReelRoulette.Core.Tests;

/// <summary>How the refresh's source stage treats the files and items of a type their source doesn't take.</summary>
public sealed partial class RefreshPipelineServiceTests
{
    [Theory]
    [InlineData(SourceMediaTypes.Videos, ".mp4", ".jpg")]
    [InlineData(SourceMediaTypes.Photos, ".jpg", ".mp4")]
    public async Task SourceRefresh_SourceThatTakesOneType_AddsAndKeepsOnlyThatType_AndLeavesEveryFileOnDisk(string mediaTypes, string taken, string other)
    {
        using var scope = new DataFolderScope();
        var library = new MovedFilesLibrary(scope, ["one", "all"], mediaTypes: new() { ["one"] = mediaTypes });
        library.Seed(
            [
                library.Item("kept", "one", "kept" + taken, "kept") with { IsFavorite = true, Tags = ["Sea"] },
                library.Item("removed", "one", "folder/removed" + other, "removed") with { IsFavorite = true, Tags = ["Sea"] },
                library.Item("in-all", "all", "in-all" + other, "in a source that takes both")
            ],
            [new SeedTag("Sea")]);
        library.Write("one", "new" + taken, "a new file");
        library.Write("one", "new" + other, "another new file");
        var service = library.CreateService();

        Assert.Equal((1, 1, 0, 0, 0), Counts(await RefreshSourcesAsync(service)));

        var items = library.Items();
        Assert.Equal(
            new[] { "in-all" + other, "kept" + taken, "new" + taken }.Order(StringComparer.Ordinal),
            items.Values.Select(item => item.FileName).Order(StringComparer.Ordinal));
        Assert.True(items["kept"].IsFavorite);
        Assert.Equal(["Sea"], library.Session.TagNames(items["kept"].TagIds));
        Assert.True(File.Exists(library.PathOf("one", "folder/removed" + other)));
        Assert.True(File.Exists(library.PathOf("one", "new" + other)));
        Assert.Equal((0, 0, 0, 0, 0), Counts(await RefreshSourcesAsync(service)));
    }

    [Fact]
    public async Task SourceRefresh_LeavesOutACameraRawPhoto()
    {
        using var scope = new DataFolderScope();
        var library = new MovedFilesLibrary(scope, ["photos"]);
        library.Seed([]);
        library.Write("photos", "photo.jpg", "a photo");
        library.Write("photos", "photo.CR2", "the same photo as the camera's raw file");

        Assert.Equal((1, 0, 0, 0, 0), Counts(await RefreshSourcesAsync(library.CreateService())));

        Assert.Equal(["photo.jpg"], library.Items().Values.Select(item => item.FileName));
    }

    [Fact]
    public async Task SourceRefresh_MissingPhoto_MatchesOnlyAFileInASourceThatTakesPhotos()
    {
        using var scope = new DataFolderScope();
        var library = new MovedFilesLibrary(
            scope,
            ["movies", "clips", "photos"],
            mediaTypes: new() { ["movies"] = SourceMediaTypes.Videos, ["clips"] = SourceMediaTypes.Videos });
        library.Seed(
        [
            library.Item("movie", "movies", "movie.mp4", "movie"),
            library.Item("to-photos", "movies", "a.jpg", "moved to photos") with { IsFavorite = true },
            library.Item("to-clips", "movies", "b.jpg", "moved to clips"),
            library.Item("within-movies", "movies", "c.jpg", "renamed"),
            library.Item("deleted", "movies", "d.jpg", "deleted"),
            library.Item("photo", "photos", "photo.jpg", "photo"),
            library.Item("to-movies", "photos", "e.jpg", "moved to movies") with { IsFavorite = true }
        ]);
        library.Move("movies", "a.jpg", "photos", "a.jpg");
        library.Move("movies", "b.jpg", "clips", "b.jpg");
        library.Move("movies", "c.jpg", "movies", "posters/c.jpg");
        File.Delete(library.PathOf("movies", "d.jpg"));
        library.Move("photos", "e.jpg", "movies", "e.jpg");

        Assert.Equal((0, 4, 0, 1, 0), Counts(await RefreshSourcesAsync(library.CreateService())));
        Assert.Equal(
            [
                ("movie", library.PathOf("movies", "movie.mp4")),
                ("photo", library.PathOf("photos", "photo.jpg")),
                ("to-photos", library.PathOf("photos", "a.jpg"))
            ],
            library.Paths());
        Assert.True(library.Items()["to-photos"].IsFavorite);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task SourceRefresh_FileItsSourceDoesNotTake_KeepsNoMissingItem(bool appearsBeforeTheyAreListedAgain)
    {
        using var scope = new DataFolderScope();
        var library = new MovedFilesLibrary(scope, ["photos", "movies"], mediaTypes: new() { ["movies"] = SourceMediaTypes.Videos });
        library.Seed([library.Item("stays", "photos", "stays.jpg", "stays"), library.Item("deleted", "photos", "deleted.jpg", "content")]);
        File.Delete(library.PathOf("photos", "deleted.jpg"));
        var service = library.CreateService();
        var listings = 0;
        service.SetMediaFileLister((root, list) =>
        {
            listings++;
            if (listings == (appearsBeforeTheyAreListedAgain ? 3 : 1))
            {
                // Of the missing item's type and size, so in a source that takes photos it would keep the item.
                library.Write("movies", "poster.jpg", "another");
            }

            return list(root);
        });

        Assert.Equal((0, 1, 0, 0, 0), Counts(await RefreshSourcesAsync(service)));
        Assert.Equal(["stays"], library.Items().Keys);
        Assert.Equal(4, listings);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task SourceRefresh_ListedItemItsSourceDoesNotTake_WhoseFileThenMoves_Stays_UntilTheNextRefreshMatchesThem(bool seenInBothPlaces)
    {
        using var scope = new DataFolderScope();
        var library = new MovedFilesLibrary(
            scope,
            seenInBothPlaces ? ["movies", "photos"] : ["photos", "movies"],
            mediaTypes: new() { ["movies"] = SourceMediaTypes.Videos });
        library.Seed([library.Item("movie", "movies", "movie.mp4", "movie"), library.Item("poster", "movies", "poster.jpg", "poster") with { IsFavorite = true }]);
        var service = library.CreateService();
        var moved = false;
        service.SetMediaFileLister((root, list) =>
        {
            var listed = list(root).ToList();
            if (!moved && root == library.Root("movies"))
            {
                moved = true;
                library.Move("movies", "poster.jpg", "photos", "poster.jpg");
            }

            return listed;
        });

        Assert.Equal((0, 0, 0, 0, seenInBothPlaces ? 1 : 0), Counts(await RefreshSourcesAsync(service)));
        Assert.Equal([("movie", library.PathOf("movies", "movie.mp4")), ("poster", library.PathOf("movies", "poster.jpg"))], library.Paths());

        Assert.Equal((0, 0, 0, 1, 0), Counts(await RefreshSourcesAsync(service)));
        Assert.Equal((library.PathOf("photos", "poster.jpg"), true), (library.Items()["poster"].FullPath, library.Items()["poster"].IsFavorite));
    }

    [Fact]
    public async Task SourceRefresh_SourceWithOnlyFilesItDoesNotTake_IsNotKeptAsIfItListedNone()
    {
        using var scope = new DataFolderScope();
        var library = new MovedFilesLibrary(scope, ["movies"], mediaTypes: new() { ["movies"] = SourceMediaTypes.Videos });
        library.Seed([library.Item("poster", "movies", "poster.jpg", "poster"), library.Item("deleted", "movies", "deleted.mp4", "deleted movie")]);
        File.Delete(library.PathOf("movies", "deleted.mp4"));
        var service = library.CreateService();

        Assert.Equal((0, 2, 0, 0, 0), Counts(await RefreshSourcesAsync(service)));
        Assert.Empty(library.Items());
        Assert.True(File.Exists(library.PathOf("movies", "poster.jpg")));
        Assert.Empty(service.GetStatus().KeptSources);
        Assert.Empty(ReadKeptSourceLogLines(scope.RootPath));
    }
}
