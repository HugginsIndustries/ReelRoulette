using System.Text.Json;
using ReelRoulette.Core.Filtering;
using ReelRoulette.Core.Library;
using Xunit;

namespace ReelRoulette.Core.Tests;

/// <summary>Reading a release date, writing items' metadata, and how a title changes the name sort and search.</summary>
public sealed class ItemMetadataTests : IDisposable
{
    private readonly string _tempDir = Path.Combine(Path.GetTempPath(), "reelroulette-item-metadata-tests", Guid.NewGuid().ToString("N"));

    [Fact]
    public void SetItemsMetadata_ChangesOnlyTheNamedFields_TrimsText_AndClearsANullOrBlankField()
    {
        var session = Seed("a", "b");
        var all = new ItemMetadata { Title = "  Night Drive ", ReleaseDate = new DateOnly(1986, 3, 7) };

        var set = Assert.Single(session.SetItemsMetadata(["a"], new ItemMetadataUpdate(ItemMetadataFields.All, all)));

        Assert.True(set.Changed);
        Assert.Equal(ItemMetadata.None, set.PreviousMetadata);
        var stored = all with { Title = "Night Drive" };
        Assert.Equal(stored, set.Metadata);
        Assert.Equal(stored, Read(session, "a"));

        var cleared = Assert.Single(session.SetItemsMetadata(
            ["a"],
            new ItemMetadataUpdate(ItemMetadataFields.ReleaseDate, new ItemMetadata { Title = "Not named", ReleaseDate = null })));

        Assert.Equal(stored with { ReleaseDate = null }, cleared.Metadata);
        Assert.Equal(stored with { ReleaseDate = null }, Read(session, "a"));

        var blank = Assert.Single(session.SetItemsMetadata(["a"], new ItemMetadataUpdate(ItemMetadataFields.Title, new ItemMetadata { Title = "   " })));

        Assert.Equal(ItemMetadata.None, blank.Metadata);
        Assert.Equal(ItemMetadata.None, Read(session, "a"));
        Assert.Equal(ItemMetadata.None, Read(session, "b"));
    }

    [Fact]
    public void SetItemsMetadata_SetsTheSameFieldsOnSeveralItems_KeepingEachOnesOthers_AndSkipsAnUnknownId()
    {
        var session = Seed("a", "b", "c");
        session.SetItemsMetadata(["a"], new ItemMetadataUpdate(ItemMetadataFields.ReleaseDate, new ItemMetadata { ReleaseDate = new DateOnly(1, 1, 1) }));
        session.SetItemsMetadata(["b"], new ItemMetadataUpdate(ItemMetadataFields.Title, new ItemMetadata { Title = "Beta" }));
        var revision = session.Revision;

        var changes = session.SetItemsMetadata(["b", "missing", "a"], new ItemMetadataUpdate(ItemMetadataFields.Title, new ItemMetadata { Title = "Jazz" }));

        Assert.Equal(["b", "a"], changes.Select(change => change.Id));
        Assert.All(changes, change => Assert.True(change.Changed));
        Assert.Equal(new ItemMetadata { Title = "Jazz", ReleaseDate = new DateOnly(1, 1, 1) }, Read(session, "a"));
        Assert.Equal(new ItemMetadata { Title = "Jazz" }, Read(session, "b"));
        Assert.Equal(ItemMetadata.None, Read(session, "c"));
        Assert.Equal(revision + 1, session.Revision);

        var again = session.SetItemsMetadata(["a", "b"], new ItemMetadataUpdate(ItemMetadataFields.Title, new ItemMetadata { Title = " Jazz" }));

        Assert.All(again, change => Assert.False(change.Changed));
        Assert.Equal(revision + 1, session.Revision);
    }

    [Fact]
    public void TryReadReleaseDate_ReadsText_AsTheSharedFixtureSays()
    {
        using var fixture = JsonDocument.Parse(File.ReadAllText(OpenApiSpec.RepoPath("shared", "fixtures", "release-date-text.json")));
        var cases = fixture.RootElement.EnumerateArray().ToList();
        Assert.NotEmpty(cases);
        foreach (var testCase in cases)
        {
            var name = testCase.GetProperty("name").GetString();
            var read = ItemMetadata.TryReadReleaseDate(testCase.GetProperty("text").GetString(), out var releaseDate)
                ? releaseDate is { } day ? FilterDateRange.DayText(day) : null
                : "invalid";
            Assert.True(testCase.GetProperty("releaseDate").GetString() == read, $"{name}: read {read ?? "none"}.");
        }
    }

    [Fact]
    public void SetItemsMetadata_LeavesTheMediaFilesAsTheyWere()
    {
        var session = Seed("a", "b");
        var paths = new[] { "a", "b" }.Select(id => Path.Combine(_tempDir, id + ".mp4")).ToArray();
        var before = paths.Select(path => (Bytes: File.ReadAllBytes(path), Written: File.GetLastWriteTimeUtc(path))).ToArray();

        session.SetItemsMetadata(["a"], new ItemMetadataUpdate(ItemMetadataFields.All, new ItemMetadata { Title = "One", ReleaseDate = new DateOnly(2001, 9, 1) }));
        session.SetItemsMetadata(["a", "b"], new ItemMetadataUpdate(ItemMetadataFields.Title, new ItemMetadata { Title = "Drama" }));

        for (var i = 0; i < paths.Length; i++)
        {
            Assert.Equal(before[i].Bytes, File.ReadAllBytes(paths[i]));
            Assert.Equal(before[i].Written, File.GetLastWriteTimeUtc(paths[i]));
        }
    }

    // An item without a title sorts by its file's name and one with a title by the title, in both directions, and
    // clearing the title takes it back to the file's name.
    [Fact]
    public void NameSort_UsesTheTitle_OrElseTheFilesName_AndClearingTheTitleGoesBackToTheName()
    {
        var session = Seed("b", "d", "z");
        Assert.Equal(["b", "d", "z"], NameOrder(session, descending: false));

        session.SetItemsMetadata(["z"], new ItemMetadataUpdate(ItemMetadataFields.Title, new ItemMetadata { Title = "a title" }));
        session.SetItemsMetadata(["b"], new ItemMetadataUpdate(ItemMetadataFields.Title, new ItemMetadata { Title = "C TITLE" }));

        Assert.Equal(["z", "b", "d"], NameOrder(session, descending: false));
        Assert.Equal(["d", "b", "z"], NameOrder(session, descending: true));

        session.SetItemsMetadata(["z", "b"], new ItemMetadataUpdate(ItemMetadataFields.Title, new ItemMetadata { Title = "" }));

        Assert.Equal(["b", "d", "z"], NameOrder(session, descending: false));
    }

    [Fact]
    public void Search_MatchesTheTitle_AsWellAsTheFilesNameAndPath_IgnoringCase()
    {
        var session = Seed("clip-1", "clip-2", "sunset");
        session.SetItemsMetadata(["clip-1"], new ItemMetadataUpdate(ItemMetadataFields.Title, new ItemMetadata { Title = "Sunrise over the Bay" }));

        Assert.Equal(["clip-1"], Search(session, "SUNRISE"));
        Assert.Equal(["clip-1", "sunset"], Search(session, "sun"));
        Assert.Equal(["clip-1", "clip-2"], Search(session, "clip"));
    }

    public void Dispose()
    {
        if (Directory.Exists(_tempDir))
        {
            Directory.Delete(_tempDir, recursive: true);
        }
    }

    /// <summary>A catalog with one video per id, named after it, each a real file in the temp folder.</summary>
    private LibraryCatalogSession Seed(params string[] ids)
    {
        Directory.CreateDirectory(_tempDir);
        var items = new List<SeedItem>();
        foreach (var id in ids)
        {
            var path = Path.Combine(_tempDir, id + ".mp4");
            File.WriteAllBytes(path, [0x01, 0x02, 0x03]);
            items.Add(new SeedItem(id, path) { FileName = id + ".mp4", RelativePath = id + ".mp4", SourceId = "s1" });
        }

        CatalogSeed.Write(_tempDir, sources: [new SeedSource("s1", _tempDir)], items: items);
        return CatalogOpen.Open(_tempDir).Session!;
    }

    private static ItemMetadata Read(LibraryCatalogSession session, string id) => session.ReadListedItem(id)!.Metadata;

    private static string[] NameOrder(LibraryCatalogSession session, bool descending) =>
        session.QueryList(new LibraryListRequest { Sort = LibraryListSort.Name, SortDescending = descending, Limit = 50 })
            .Items.Select(item => item.Id).ToArray();

    private static string[] Search(LibraryCatalogSession session, string search) =>
        session.QueryList(new LibraryListRequest { Search = search, Limit = 50 })
            .Items.Select(item => item.Id).Order(StringComparer.Ordinal).ToArray();
}
