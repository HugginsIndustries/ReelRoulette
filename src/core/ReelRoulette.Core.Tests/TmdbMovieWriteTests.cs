using Microsoft.Data.Sqlite;
using ReelRoulette.Core.Library;
using ReelRoulette.Server.Services;
using Xunit;

namespace ReelRoulette.Core.Tests;

/// <summary>
/// A fetched movie's write, in one transaction: its metadata, its tags in Genre, Director, Collection, and Edition, each
/// category and tag found by its name within its own category or added, and what it was fetched for. And the reads that
/// find a source of movies' videos and count the items in one.
/// </summary>
public sealed class TmdbMovieWriteTests : IDisposable
{
    private static readonly DateTime FetchedUtc = new(2026, 12, 8, 12, 0, 0, DateTimeKind.Utc);
    private readonly string _dir = Path.Combine(Path.GetTempPath(), "reelroulette-tmdb-write-tests", Guid.NewGuid().ToString("N"));
    private int _ids;

    public TmdbMovieWriteTests()
    {
        Directory.CreateDirectory(_dir);
    }

    public void Dispose()
    {
        try
        {
            Directory.Delete(_dir, recursive: true);
        }
        catch (IOException)
        {
        }
    }

    [Fact]
    public void Write_FindsACategoryByItsNameWhateverItsCase_AndAddsAMissingOneAfterTheOthers_OnlyWithANameForIt()
    {
        var session = Seed(
            categories: [new SeedCategory("people", "People", 0), new SeedCategory("genre", "gENRE", 1), new SeedCategory("places", "Places", 5)]);

        var change = Write(session, Movie(genres: ["Drama"], directors: ["Denis Villeneuve"], edition: "Theatrical"));

        var snapshot = Read();
        Assert.Equal(
            [("People", 0), ("gENRE", 1), ("Places", 5), ("Director", 6), ("Edition", 7), ("Uncategorized", int.MaxValue)],
            snapshot.Categories.OrderBy(category => category.SortOrder).Select(category => (category.Name, category.SortOrder)));
        Assert.Equal("genre", snapshot.Tags.Single(tag => tag.Name == "Drama").CategoryId);
        // Collection has no name to hold, so it isn't added.
        Assert.DoesNotContain(snapshot.Categories, category => category.Name == "Collection");
        // The ids are the server's own, one for each category and tag it added, in the order it added them.
        Assert.Equal(
            [("Director", "id-2"), ("Edition", "id-4")],
            snapshot.Categories.Where(category => category.Name is "Director" or "Edition").Select(category => (category.Name, category.Id)).OrderBy(pair => pair.Id));
        Assert.Equal(["id-1", "id-3", "id-5"], change.AddedTagIds);
        Assert.True(change.CreatedTagsOrCategories);
    }

    [Fact]
    public void Write_TakesTheTagOfTheNameInItsOwnCategoryWhateverItsCase_AndMakesItsOwnWhenOnlyAnotherCategoryHasTheName()
    {
        var session = Seed(
            categories: [new SeedCategory("people", "People", 0), new SeedCategory("genre", "Genre", 1), new SeedCategory("director", "Director", 2)],
            tags: [new SeedTag("science fiction", "genre", "scifi"), new SeedTag("Denis Villeneuve", "people", "denis-person"), new SeedTag("Drama", "people", "drama-person")]);

        var change = Write(session, Movie(genres: ["Science Fiction", "Drama"], directors: ["Denis Villeneuve"]));

        var snapshot = Read();
        var tags = snapshot.Tags.ToDictionary(tag => tag.Id);
        Assert.Equal("science fiction", tags["scifi"].Name);
        Assert.Contains("scifi", change.AddedTagIds);
        var drama = Assert.Single(snapshot.Tags, tag => tag.Name == "Drama" && tag.CategoryId == "genre");
        var director = Assert.Single(snapshot.Tags, tag => tag.Name == "Denis Villeneuve" && tag.CategoryId == "director");
        // People's tags of those names stay as they were, and the movie doesn't gain them.
        Assert.Equal(("Denis Villeneuve", "people"), (tags["denis-person"].Name, tags["denis-person"].CategoryId));
        Assert.Equal(("Drama", "people"), (tags["drama-person"].Name, tags["drama-person"].CategoryId));
        Assert.Equal(["scifi", drama.Id, director.Id], Movie1(snapshot).TagIds);
        Assert.True(change.CreatedTagsOrCategories);
    }

    [Fact]
    public void Write_TakesEachNameOnceIgnoringCase_KeepingItsFirstSpelling()
    {
        var session = Seed();

        Write(session, Movie(genres: ["Drama", "drama", "DRAMA"], directors: ["Ann Lee", "ann lee"]));

        var snapshot = Read();
        Assert.Equal("Drama", Assert.Single(snapshot.Tags, tag => tag.NameFold == "drama").Name);
        Assert.Equal("Ann Lee", Assert.Single(snapshot.Tags, tag => tag.NameFold == "ann lee").Name);
    }

    [Fact]
    public void Write_ReplacesTheMoviesTagsInTheFourCategories_AndKeepsItsOtherTags()
    {
        var session = Seed(
            categories:
            [
                new SeedCategory("people", "People", 0),
                new SeedCategory("genre", "Genre", 1),
                new SeedCategory("director", "Director", 2),
                new SeedCategory("collection", "Collection", 3),
                new SeedCategory("edition", "Edition", 4)
            ],
            tags:
            [
                new SeedTag("Amy Adams", "people", "amy"),
                new SeedTag("Comedy", "genre", "comedy"),
                new SeedTag("Drama", "genre", "drama"),
                new SeedTag("Someone", "director", "someone"),
                new SeedTag("Old Collection", "collection", "old-collection"),
                new SeedTag("Extended", "edition", "extended"),
                new SeedTag("Favourite", "uncategorized", "favourite")
            ],
            tagsOfMovie: ["Amy Adams", "Comedy", "Drama", "Someone", "Old Collection", "Extended", "Favourite"]);

        var change = Write(session, Movie(genres: ["Drama", "Science Fiction"], directors: ["Denis Villeneuve"], collection: null, edition: "Theatrical"));

        var snapshot = Read();
        Assert.Equal(
            ["Amy Adams", "Drama", "Favourite", "Science Fiction", "Denis Villeneuve", "Theatrical"],
            snapshot.TagNames(Movie1(snapshot)));
        Assert.Equal(["comedy", "extended", "old-collection", "someone"], change.RemovedTagIds.Order(StringComparer.Ordinal));
        Assert.Equal(3, change.AddedTagIds.Count);
        Assert.True(change.TagsChanged);
        // The tags it no longer holds stay in the catalog.
        Assert.Contains(snapshot.Tags, tag => tag.Id == "comedy");
    }

    [Fact]
    public void Write_OfTheSameValuesAgain_ChangesNothingButWhenItWasFetched()
    {
        var session = Seed();
        var first = Write(session, Movie(genres: ["Drama"], directors: ["Denis Villeneuve"], collection: "Dune Collection"));
        var later = FetchedUtc.AddMonths(7);

        var again = session.WriteTmdbMovie("movie-1", Movie(genres: ["Drama"], directors: ["Denis Villeneuve"], collection: "Dune Collection"), later, NewId);

        Assert.True(first.Changed);
        Assert.NotNull(again);
        Assert.False(again.Changed);
        Assert.False(again.CreatedTagsOrCategories);
        Assert.Empty(again.AddedTagIds);
        Assert.Empty(again.RemovedTagIds);
        Assert.Equal(later.Ticks, ReadColumns("movie-1").FetchedTicks);
    }

    [Fact]
    public void Write_SetsTheTitleWithItsFoldAndNameSortKey_TheReleaseDate_AndWhatItWasFetchedFor()
    {
        var session = Seed();

        var change = Write(session, Movie(title: "Arrival", releaseDate: new DateOnly(2016, 11, 10), edition: "Theatrical", posterPath: "/poster.jpg"));

        Assert.Equal(new ItemMetadata { Title = "Arrival", ReleaseDate = new DateOnly(2016, 11, 10) }, change.Metadata.Metadata);
        Assert.Equal(ItemMetadata.None, change.Metadata.PreviousMetadata);
        Assert.Equal("src", change.Metadata.SourceId);
        var columns = ReadColumns("movie-1");
        Assert.Equal("arrival", columns.TitleFold);
        Assert.Equal(LibraryCatalogNameSortKey.Compute("Arrival"), columns.NameSortKey);
        Assert.Equal((329865L, "Theatrical", FetchedUtc.Ticks, "/poster.jpg"), (columns.TmdbId, columns.Edition, columns.FetchedTicks, columns.PosterPath));
    }

    [Fact]
    public void Write_ClearsATitleAndReleaseDate_TheFetchLeavesOut_GoingBackToTheFilesName()
    {
        var session = Seed(movieMetadata: new ItemMetadata { Title = "Typed Title", ReleaseDate = new DateOnly(2001, 1, 1) });

        var change = Write(session, Movie(title: null, releaseDate: null));

        Assert.Equal(ItemMetadata.None, change.Metadata.Metadata);
        var columns = ReadColumns("movie-1");
        Assert.Null(columns.TitleFold);
        Assert.Equal(LibraryCatalogNameSortKey.Compute("Arrival {edition-Theatrical}.mkv"), columns.NameSortKey);
    }

    [Fact]
    public void Write_ShowsTheCategoriesAndTagsItAddsInEveryProfile()
    {
        var session = Seed(categories: [new SeedCategory("genre", "Genre", 0)]);
        session.CreateProfile(new LibraryCatalogProfile { Id = "kids", Name = "Kids", Color = "#3e7bfa" });
        var (_, differingBefore) = CatalogSeed.ReadVisibility(session.DatabasePath);

        Write(session, Movie(genres: ["Drama"], directors: ["Denis Villeneuve"], collection: "Dune Collection", edition: "Theatrical"));

        var (shown, differing) = CatalogSeed.ReadVisibility(session.DatabasePath);
        Assert.All(shown, row => Assert.EndsWith("=1", row));
        Assert.Equal(differingBefore, differing);
        Assert.Empty(session.ReadProfile("kids")!.Hidden.TagIds);
        Assert.Empty(session.ReadProfile("kids")!.Hidden.CategoryIds);
        Assert.Empty(session.ReadHiddenInNewProfiles().TagIds);
    }

    [Fact]
    public void Write_OfAnItemNoLongerInTheCatalog_WritesNothing()
    {
        var session = Seed();
        var revision = session.Revision;

        Assert.Null(session.WriteTmdbMovie("gone", Movie(genres: ["Drama"]), FetchedUtc, NewId));

        Assert.Equal(revision, session.Revision);
        Assert.DoesNotContain(Read().Categories, category => category.Name == "Genre");
    }

    [Fact]
    public void ReadTmdbItems_ReadsTheVideosOfEnabledSourcesOfMovies_WithWhatTheyWereFetchedFor_AndOnlyTheNamedOnes()
    {
        CatalogSeed.Write(
            _dir,
            sources:
            [
                new SeedSource("movies", Path.Combine(_dir, "Movies"), Contents: SourceContents.Movies),
                new SeedSource("off", Path.Combine(_dir, "Off"), IsEnabled: false, Contents: SourceContents.Movies),
                new SeedSource("any", Path.Combine(_dir, "Any"))
            ],
            items:
            [
                new SeedItem("fetched", "/m/A {tmdb-1}/A.mkv") { SourceId = "MOVIES", TmdbId = 1, TmdbEdition = "Theatrical", TmdbFetchedUtc = FetchedUtc },
                new SeedItem("new", "/m/B {tmdb-2}/B.mkv") { SourceId = "movies" },
                new SeedItem("poster", "/m/B {tmdb-2}/poster.jpg") { SourceId = "movies", MediaType = 1 },
                new SeedItem("disabled", "/o/C {tmdb-3}/C.mkv") { SourceId = "off" },
                new SeedItem("other", "/a/D {tmdb-4}/D.mkv") { SourceId = "any" }
            ]);
        var session = CatalogOpen.Host(_dir).Session;

        var all = session.ReadTmdbItems();
        var named = session.ReadTmdbItems(["new", "other", "missing", "poster"]);

        Assert.Equal(["fetched", "new"], all.Select(item => item.Id));
        var fetched = all[0];
        Assert.Equal(("/m/A {tmdb-1}/A.mkv", 1, "Theatrical", FetchedUtc), (fetched.FullPath, fetched.TmdbId, fetched.TmdbEdition, fetched.TmdbFetchedUtc));
        Assert.Equal((null, null, null), (all[1].TmdbId, all[1].TmdbEdition, all[1].TmdbFetchedUtc));
        Assert.Equal(["new"], named.Select(item => item.Id));
        Assert.Equal(new CatalogItemSummary(5, 0, 0, 0, 3), session.SummarizeItems(["fetched", "new", "poster", "disabled", "other"]));
    }

    private LibraryCatalogSession Seed(
        IEnumerable<SeedCategory>? categories = null,
        IEnumerable<SeedTag>? tags = null,
        IReadOnlyList<string>? tagsOfMovie = null,
        ItemMetadata? movieMetadata = null)
    {
        CatalogSeed.Write(
            _dir,
            sources: [new SeedSource("src", Path.Combine(_dir, "Movies"), Contents: SourceContents.Movies)],
            categories: categories,
            tags: tags,
            items:
            [
                new SeedItem("movie-1", Path.Combine(_dir, "Movies", "Arrival {tmdb-329865}", "Arrival {edition-Theatrical}.mkv"))
                {
                    SourceId = "src",
                    Tags = tagsOfMovie ?? [],
                    Metadata = movieMetadata ?? ItemMetadata.None
                }
            ]);
        return CatalogOpen.Host(_dir).Session;
    }

    /// <summary>Ids in the order a write asks for them, so a test can name what it added.</summary>
    private string NewId() => "id-" + ++_ids;

    private CatalogTmdbMovieChange Write(LibraryCatalogSession session, CatalogTmdbMovie movie)
    {
        var change = session.WriteTmdbMovie("movie-1", movie, FetchedUtc, NewId);
        Assert.NotNull(change);
        return change;
    }

    private static CatalogTmdbMovie Movie(
        string? title = "Arrival",
        DateOnly? releaseDate = null,
        string[]? genres = null,
        string[]? directors = null,
        string? collection = null,
        string? edition = null,
        string? posterPath = null) => new()
    {
        TmdbId = 329865,
        Edition = edition,
        PosterPath = posterPath,
        Metadata = new ItemMetadata { Title = title, ReleaseDate = releaseDate },
        Tags =
        [
            new CatalogTmdbTagNames(TmdbMovieMapping.GenreCategory, genres ?? []),
            new CatalogTmdbTagNames(TmdbMovieMapping.DirectorCategory, directors ?? []),
            new CatalogTmdbTagNames(TmdbMovieMapping.CollectionCategory, collection == null ? [] : [collection]),
            new CatalogTmdbTagNames(TmdbMovieMapping.EditionCategory, edition == null ? [] : [edition])
        ]
    };

    private LibraryCatalogSnapshot Read() => LibraryCatalogStore.Read(Path.Combine(_dir, "library.db"));

    private static LibraryCatalogItem Movie1(LibraryCatalogSnapshot snapshot) => snapshot.Items.Single(item => item.Id == "movie-1");

    private (string? TitleFold, byte[]? NameSortKey, long? TmdbId, string? Edition, long? FetchedTicks, string? PosterPath) ReadColumns(string itemId)
    {
        using var connection = new SqliteConnection($"Data Source={Path.Combine(_dir, "library.db")};Mode=ReadOnly;Pooling=False");
        connection.Open();
        using var command = connection.CreateCommand();
        command.CommandText = "SELECT title_fold, name_sort_key, tmdb_id, tmdb_edition, tmdb_fetched_utc, tmdb_poster_path FROM items WHERE id = $id;";
        command.Parameters.AddWithValue("$id", itemId);
        using var reader = command.ExecuteReader();
        Assert.True(reader.Read());
        return (
            reader.IsDBNull(0) ? null : reader.GetString(0),
            reader.IsDBNull(1) ? null : (byte[])reader.GetValue(1),
            reader.IsDBNull(2) ? null : reader.GetInt64(2),
            reader.IsDBNull(3) ? null : reader.GetString(3),
            reader.IsDBNull(4) ? null : reader.GetInt64(4),
            reader.IsDBNull(5) ? null : reader.GetString(5));
    }
}
