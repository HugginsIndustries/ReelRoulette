using ReelRoulette.Core.Library;
using Xunit;

namespace ReelRoulette.Core.Tests;

/// <summary>Writing items' metadata, and how a title changes the name sort and search.</summary>
public sealed class ItemMetadataTests : IDisposable
{
    private readonly string _tempDir = Path.Combine(Path.GetTempPath(), "reelroulette-item-metadata-tests", Guid.NewGuid().ToString("N"));

    [Fact]
    public void SetItemsMetadata_ChangesOnlyTheNamedFields_TrimsText_AndClearsANullOrBlankField()
    {
        var session = Seed("a", "b");
        var all = new ItemMetadata { Title = "  Night Drive ", Year = 1986, Genre = "Synth", Creator = "Kai", Album = "Roads", Comment = "Live take" };

        var set = Assert.Single(session.SetItemsMetadata(["a"], new ItemMetadataUpdate(ItemMetadataFields.All, all)));

        Assert.True(set.Changed);
        Assert.Equal(ItemMetadata.None, set.PreviousMetadata);
        var stored = all with { Title = "Night Drive" };
        Assert.Equal(stored, set.Metadata);
        Assert.Equal(stored, Read(session, "a"));

        var cleared = Assert.Single(session.SetItemsMetadata(
            ["a"],
            new ItemMetadataUpdate(ItemMetadataFields.Genre | ItemMetadataFields.Comment | ItemMetadataFields.Year, new ItemMetadata { Genre = "   ", Comment = null })));

        Assert.Equal(stored with { Genre = null, Comment = null, Year = null }, cleared.Metadata);
        Assert.Equal(stored with { Genre = null, Comment = null, Year = null }, Read(session, "a"));
        Assert.Equal(ItemMetadata.None, Read(session, "b"));
    }

    [Fact]
    public void SetItemsMetadata_SetsTheSameFieldsOnSeveralItems_KeepingEachOnesOthers_AndSkipsAnUnknownId()
    {
        var session = Seed("a", "b", "c");
        session.SetItemsMetadata(["a"], new ItemMetadataUpdate(ItemMetadataFields.Title, new ItemMetadata { Title = "Alpha" }));
        session.SetItemsMetadata(["b"], new ItemMetadataUpdate(ItemMetadataFields.Genre, new ItemMetadata { Genre = "Jazz" }));
        var revision = session.Revision;

        var changes = session.SetItemsMetadata(["b", "missing", "a"], new ItemMetadataUpdate(ItemMetadataFields.Genre | ItemMetadataFields.Year, new ItemMetadata { Genre = "Jazz", Year = 1959 }));

        Assert.Equal(["b", "a"], changes.Select(change => change.Id));
        Assert.All(changes, change => Assert.True(change.Changed));
        Assert.Equal(new ItemMetadata { Title = "Alpha", Genre = "Jazz", Year = 1959 }, Read(session, "a"));
        Assert.Equal(new ItemMetadata { Genre = "Jazz", Year = 1959 }, Read(session, "b"));
        Assert.Equal(ItemMetadata.None, Read(session, "c"));
        Assert.Equal(revision + 1, session.Revision);

        var again = session.SetItemsMetadata(["a", "b"], new ItemMetadataUpdate(ItemMetadataFields.Genre, new ItemMetadata { Genre = " Jazz" }));

        Assert.All(again, change => Assert.False(change.Changed));
        Assert.Equal(revision + 1, session.Revision);
    }

    [Theory]
    [InlineData(0)]
    [InlineData(10000)]
    public void SetItemsMetadata_RefusesAYearOutsideTheRange(int year)
    {
        var session = Seed("a");

        Assert.Throws<ArgumentOutOfRangeException>(() =>
            session.SetItemsMetadata(["a"], new ItemMetadataUpdate(ItemMetadataFields.Year, new ItemMetadata { Year = year })));
        Assert.Equal(ItemMetadata.None, Read(session, "a"));
    }

    [Fact]
    public void SetItemsMetadata_LeavesTheMediaFilesAsTheyWere()
    {
        var session = Seed("a", "b");
        var paths = new[] { "a", "b" }.Select(id => Path.Combine(_tempDir, id + ".mp4")).ToArray();
        var before = paths.Select(path => (Bytes: File.ReadAllBytes(path), Written: File.GetLastWriteTimeUtc(path))).ToArray();

        session.SetItemsMetadata(["a"], new ItemMetadataUpdate(ItemMetadataFields.All, new ItemMetadata { Title = "One", Year = 2001, Comment = "Note" }));
        session.SetItemsMetadata(["a", "b"], new ItemMetadataUpdate(ItemMetadataFields.Genre, new ItemMetadata { Genre = "Drama" }));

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
        session.SetItemsMetadata(["clip-2"], new ItemMetadataUpdate(ItemMetadataFields.Genre, new ItemMetadata { Genre = "Sunrise" }));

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
