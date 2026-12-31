using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Logging.Abstractions;
using ReelRoulette.Core.Library;
using ReelRoulette.Server.Contracts;
using ReelRoulette.Server.Hosting;
using ReelRoulette.Server.Services;
using Xunit;

namespace ReelRoulette.Core.Tests;

/// <summary>
/// The items read, which the WebUI's queue reads its entries through: the named items the library lists, once each, in
/// the list query's sort or in the order named, with the list query's thumbnail fields, checked against
/// shared/api/openapi.yaml.
/// </summary>
public sealed class LibraryItemsRouteTests : IDisposable
{
    private readonly string _appData = Path.Combine(Path.GetTempPath(), "reelroulette-library-items-tests", Guid.NewGuid().ToString("N"));

    public LibraryItemsRouteTests()
    {
        Directory.CreateDirectory(_appData);
    }

    public void Dispose()
    {
        if (Directory.Exists(_appData))
        {
            Directory.Delete(_appData, recursive: true);
        }
    }

    [Fact]
    public void Items_AnswerTheNamedItemsTheLibraryLists_OnceEach_InTheOrderFirstNamed_WithTheirThumbnailFields()
    {
        CatalogSeed.Write(
            _appData,
            sources: [new SeedSource("on", "/media"), new SeedSource("off", "/off", IsEnabled: false)],
            items:
            [
                new SeedItem("a", "/media/a.mp4") { SourceId = "on", RelativePath = "a.mp4", ThumbnailRevision = "r", ThumbnailWidth = 320, ThumbnailHeight = 180, Tags = ["Beach"] },
                new SeedItem("b", "/media/b.jpg") { SourceId = "on", RelativePath = "b.jpg", MediaType = 1 },
                new SeedItem("c", "/media/c.mp4") { SourceId = "on", RelativePath = "c.mp4", Duration = TimeSpan.FromSeconds(90) },
                new SeedItem("d", "/off/d.mp4") { SourceId = "off", RelativePath = "d.mp4" }
            ]);
        var thumbnails = Path.Combine(_appData, "thumbnails");
        Directory.CreateDirectory(thumbnails);
        File.WriteAllBytes(Path.Combine(thumbnails, "a.jpg"), [0xFF, 0xD8, 0xFF]);
        var request = new LibraryItemsRequest { ItemIds = ["c", "a", "missing", "c", "d", "A", "b"] };

        var body = Body(Read(request));
        var items = body["items"]!.AsArray().Select(item => item!.AsObject()).ToList();

        // An id no item has, a differently cased one, an item in a source that's off, and a repeat are left out.
        Assert.Equal(["c", "a", "b"], items.Select(Id));
        var a = items[1];
        Assert.True(a["hasThumbnail"]!.GetValue<bool>());
        Assert.Equal(ServedImage.Version(new FileInfo(Path.Combine(thumbnails, "a.jpg"))), a["thumbnailVersion"]!.GetValue<string>());
        Assert.Equal((320, 180), (a["thumbnailWidth"]!.GetValue<int>(), a["thumbnailHeight"]!.GetValue<int>()));
        Assert.Single(a["tagIds"]!.AsArray());
        Assert.Equal(90, items[0]["durationSeconds"]!.GetValue<double>());
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(request), "LibraryItemsRequest");
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(body), "LibraryItemsResponse");

        var line = Assert.Single(TestLog.Lines(_appData), line => line.Contains("Library items", StringComparison.Ordinal));
        Assert.Contains("Library items requested=7 found=3 elapsedMs=", line);
    }

    // The sort is the list query's own, ties included, in either direction, so a selection queues in the order the
    // Library shows it.
    [Fact]
    public void Items_WithASort_ComeInTheListQuerysOrder_ForEverySortAndDirection()
    {
        var day = new DateTime(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc);
        CatalogSeed.Write(
            _appData,
            sources: [new SeedSource("on", "/media")],
            items:
            [
                new SeedItem("i1", "/media/beta.mp4") { SourceId = "on", PlayCount = 2, Duration = TimeSpan.FromSeconds(30), RatingHalfStars = 6, DateAddedUtc = day, LastWriteTimeUtc = day, LastPlayedUtc = day },
                new SeedItem("i2", "/media/Alpha.mp4") { SourceId = "on", PlayCount = 2, RatingHalfStars = 6, DateAddedUtc = day.AddDays(1) },
                new SeedItem("i3", "/media/alpha.mp4") { SourceId = "on", PlayCount = 5, Duration = TimeSpan.FromSeconds(30), LastWriteTimeUtc = day.AddDays(2), LastPlayedUtc = day.AddDays(3) },
                new SeedItem("i4", "/media/gamma.mp4") { SourceId = "on", Metadata = new ItemMetadata { Title = "Alpha", ReleaseDate = new DateOnly(2001, 5, 1) } },
                new SeedItem("i5", "/media/delta.mp4") { SourceId = "on", PlayCount = 2, Metadata = new ItemMetadata { ReleaseDate = new DateOnly(2001, 5, 1) } },
                new SeedItem("i6", "/media/zeta.mp4") { SourceId = "on", PlayCount = 9 }
            ]);
        var operations = Operations();
        string[] named = ["i6", "i5", "i4", "i2", "i3", "i1"];

        foreach (var sort in Enum.GetNames<LibraryListSort>())
        {
            foreach (var descending in new[] { false, true })
            {
                var listed = Body(ServerHostComposition.QueryLibrary(new LibraryQueryRequest { SortMode = sort, SortDescending = descending }, operations, Refresh(), Posters(), Resume(), Profiles()))["items"]!
                    .AsArray()
                    .Select(item => Id(item!.AsObject()))
                    .Where(id => named.Contains(id))
                    .ToList();

                var items = Items(new LibraryItemsRequest { ItemIds = [.. named], SortMode = sort, SortDescending = descending });

                Assert.True(listed.SequenceEqual(items.Select(Id)), $"{sort} descending={descending}: listed {string.Join(",", listed)}, read {string.Join(",", items.Select(Id))}");
            }
        }

        // Name ignores case and breaks ties by the item id, and a title sorts in place of the file's name.
        Assert.Equal(["i4", "i2", "i3", "i1", "i5", "i6"], Items(new LibraryItemsRequest { ItemIds = [.. named], SortMode = "Name" }).Select(Id));
    }

    [Fact]
    public void Items_RefuseAnInvalidSort_AndAnswerNoItemsForNoIds()
    {
        CatalogSeed.Write(_appData, sources: [new SeedSource("on", "/media")], items: [new SeedItem("a", "/media/a.mp4") { SourceId = "on" }]);

        var refused = Read(new LibraryItemsRequest { ItemIds = ["a"], SortMode = "Size" });

        Assert.Equal(StatusCodes.Status400BadRequest, Assert.IsAssignableFrom<IStatusCodeHttpResult>(refused).StatusCode);
        Assert.Contains("sortMode must be Name, LastPlayed", OpenApiSpec.SerializeAsServer(Assert.IsAssignableFrom<IValueHttpResult>(refused).Value).GetRawText());
        Assert.Empty(Items(new LibraryItemsRequest()));
        Assert.Empty(Items(new LibraryItemsRequest { ItemIds = [] }));
        // A blank sort keeps the order named.
        Assert.Equal(["a"], Items(new LibraryItemsRequest { ItemIds = ["a"], SortMode = " " }).Select(Id));
    }

    // A whole-library selection names more items than one statement takes parameters, SQLite's 32,766, and still reads
    // each with its tags.
    [Fact]
    public void Items_ReadMoreItemsThanAStatementTakesParameters_WithTheirTags()
    {
        const int count = 33_000;
        CatalogSeed.Write(
            _appData,
            sources: [new SeedSource("on", "/media")],
            items: Enumerable.Range(0, count)
                .Select(index => new SeedItem($"item-{index:D5}", $"/media/{index:D5}.mp4") { SourceId = "on", Tags = index % 1000 == 0 ? ["Beach"] : [] })
                .ToList());

        var items = Items(new LibraryItemsRequest { ItemIds = [.. Enumerable.Range(0, count).Select(index => $"item-{index:D5}").Reverse()] });

        Assert.Equal(count, items.Count);
        Assert.Equal("item-32999", Id(items[0]));
        Assert.Equal(count / 1000, items.Count(item => item["tagIds"]!.AsArray().Count == 1));
    }

    private List<JsonObject> Items(LibraryItemsRequest request) =>
        Body(Read(request))["items"]!.AsArray().Select(item => item!.AsObject()).ToList();

    private IResult Read(LibraryItemsRequest request) =>
        ServerHostComposition.ReadLibraryItems(request, Operations(), Refresh(), Posters(), Resume());

    private static JsonObject Body(IResult result) =>
        Assert.IsType<JsonObject>(Assert.IsAssignableFrom<IValueHttpResult>(result).Value);

    private static string Id(JsonObject item) => item["id"]!.GetValue<string>();

    private LibraryOperationsService Operations() => new(CatalogOpen.Host(_appData), TestLog.Logger<LibraryOperationsService>(_appData));

    private ResumePositionService Resume() => ResumeTestSupport.Service(CatalogOpen.Host(_appData), _appData);

    private MoviePosterStore Posters() => new(LibraryCatalogHost.LocalThumbnailDirectory(_appData));

    private LibraryProfileService Profiles() => new(CatalogOpen.Host(_appData), new ServerStateService());

    private RefreshPipelineService Refresh()
    {
        var host = CatalogOpen.Host(_appData);
        var state = new ServerStateService();
        var settings = new CoreSettingsService(new ServerRuntimeOptions(), TestLog.Logger<CoreSettingsService>(_appData), _appData);
        return new RefreshPipelineService(
            state,
            TestLog.Logger<RefreshPipelineService>(_appData),
            settings,
            host,
            TmdbTestSupport.Service(host, settings, state, _appData, posters: Posters()),
            new VideoProbeService(NullLogger<VideoProbeService>.Instance),
            _appData);
    }
}
