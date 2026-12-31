using Microsoft.AspNetCore.Http;
using ReelRoulette.Core.Library;
using ReelRoulette.Server.Contracts;
using ReelRoulette.Server.Hosting;
using ReelRoulette.Server.Services;
using Xunit;

namespace ReelRoulette.Core.Tests;

/// <summary>
/// The tag editor routes refuse a change the catalog doesn't take with 409, or 404 for an apply to files no longer in
/// the library, and a reason the WebUI shows after the step that failed, and publish nothing. The five catalog routes
/// answer a change they made with an empty 200.
/// </summary>
public sealed class TagEditorRouteTests : IDisposable
{
    private readonly string _tempDir = Path.Combine(Path.GetTempPath(), "reelroulette-tag-editor-route-tests", Guid.NewGuid().ToString("N"));
    private readonly ServerStateService _state = new();
    private readonly LibraryCatalogHost _host;
    private readonly LibraryOperationsService _operations;
    private readonly LibraryProfileService _profiles;

    /// <summary>Ann and Bob in People, and one item that holds Bob.</summary>
    public TagEditorRouteTests()
    {
        Directory.CreateDirectory(_tempDir);
        CatalogSeed.Write(
            _tempDir,
            categories: [new SeedCategory("people", "People", 0)],
            tags: [new SeedTag("Ann", "people", "ann"), new SeedTag("Bob", "people", "bob")],
            items: [new SeedItem("item-1", Path.Combine(_tempDir, "clip.mp4")) { Tags = ["Bob"] }]);
        _host = CatalogOpen.Host(_tempDir);
        _operations = new LibraryOperationsService(_host, TestLog.Logger<LibraryOperationsService>(_tempDir));
        _profiles = new LibraryProfileService(_host, _state);
    }

    // People and Uncategorized each have a Bob, so the refusal names the category the new tag was to go in.
    [Theory]
    [InlineData("people", "People")]
    [InlineData(null, "Uncategorized")]
    public void CreateTag_RefusesANameAnotherTagInItsCategoryHas_NamingTheCategory(string? categoryId, string categoryName)
    {
        Assert.True(_host.Session.CreateTag("loose-bob", "Bob", null));
        var tags = DescribeTags();

        var result = ServerHostComposition.CreateTag(new CreateTagRequest { Id = "new", Name = " BOB ", CategoryId = categoryId }, _state, _operations);

        AssertRefused(result, ServerHostComposition.TagNameTaken(categoryName, "BOB"));
        Assert.Equal(tags, DescribeTags());
    }

    // Places' ANN moves to People, which has an Ann, so it merges into that Ann, which keeps its own name.
    [Fact]
    public void UpdateTag_AMoveOntoANameTheTargetCategoryHas_PublishesTheMerge()
    {
        Assert.True(_host.Session.UpsertCategory("places", "Places", 1));
        Assert.True(_host.Session.CreateTag("places-ann", "ANN", "places"));

        var result = ServerHostComposition.UpdateTag(
            new UpdateTagRequest { Id = "places-ann", CategoryId = "people" },
            _state,
            new LibraryPresetService(_state),
            _operations,
            _profiles);

        Assert.Equal(StatusCodes.Status200OK, Assert.IsAssignableFrom<IStatusCodeHttpResult>(result).StatusCode);
        Assert.Equal([[("places-ann", "ann")]], PublishedMerges());
        Assert.Equal(["ann Ann people", "bob Bob people"], DescribeTags());
    }

    // Places' Bob merges into People's, and its Cid moves there plainly.
    [Fact]
    public void DeleteCategory_PublishesTheTagsItMergedIntoTheTargetCategorysTags()
    {
        Assert.True(_host.Session.UpsertCategory("places", "Places", 1));
        Assert.True(_host.Session.CreateTag("places-bob", "bob", "places"));
        Assert.True(_host.Session.CreateTag("cid", "Cid", "places"));

        var result = ServerHostComposition.DeleteCategory(
            new DeleteCategoryRequest { CategoryId = "places", NewCategoryId = "people" },
            _state,
            new LibraryPresetService(_state),
            _operations,
            _profiles);

        Assert.Equal(StatusCodes.Status200OK, Assert.IsAssignableFrom<IStatusCodeHttpResult>(result).StatusCode);
        Assert.Equal([[("places-bob", "bob")]], PublishedMerges());
        Assert.Equal(["ann Ann people", "bob Bob people", "cid Cid people"], DescribeTags());
    }

    [Fact]
    public void UpdateTag_RefusesAnIdNoTagHas_AsOneAnotherDeviceDeleted()
    {
        var tags = DescribeTags();

        var result = ServerHostComposition.UpdateTag(new UpdateTagRequest { Id = "gone", Name = "Ann" }, _state, new LibraryPresetService(_state), _operations, _profiles);

        AssertRefused(result, "That tag no longer exists.");
        Assert.Equal(tags, DescribeTags());
    }

    [Fact]
    public void DeleteTag_RefusesAnIdNoTagHas_AsOneAnotherDeviceDeleted()
    {
        var tags = DescribeTags();

        var result = ServerHostComposition.DeleteTag(new DeleteTagRequest { Id = "gone" }, _state, new LibraryPresetService(_state), _operations, _profiles);

        AssertRefused(result, "That tag no longer exists.");
        Assert.Equal(tags, DescribeTags());
    }

    [Fact]
    public void DeleteCategory_RefusesACategoryTheCatalogDoesntHave()
    {
        var result = ServerHostComposition.DeleteCategory(new DeleteCategoryRequest { CategoryId = "places" }, _state, new LibraryPresetService(_state), _operations, _profiles);

        AssertRefused(result, "That category doesn't exist.");
    }

    [Fact]
    public void ApplyItemTags_RefusesAChangeTheItemsAlreadyHave()
    {
        var result = ServerHostComposition.ApplyItemTags(
            new ApplyItemTagsRequest { ItemIds = ["item-1"], AddTagIds = ["bob"], RemoveTagIds = ["ann"] },
            _state,
            _operations);

        AssertRefused(result, "The tags were already that way.");
    }

    [Fact]
    public void ApplyItemTags_RefusesFilesNoLongerInTheLibrary_AsOneARefreshRemoved()
    {
        var result = ServerHostComposition.ApplyItemTags(
            new ApplyItemTagsRequest { ItemIds = ["gone"], AddTagIds = ["bob"] },
            _state,
            _operations);

        AssertRefused(result, "The file is no longer in the library.", StatusCodes.Status404NotFound);
    }

    // The other tag ids would change the item, so only the one no tag has stops the whole apply.
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void ApplyItemTags_RefusesATagIdNoTagHas_AndChangesNothing(bool added)
    {
        var tags = DescribeTags();
        var request = new ApplyItemTagsRequest
        {
            ItemIds = ["item-1"],
            AddTagIds = added ? ["ann", "gone"] : ["ann"],
            RemoveTagIds = added ? ["bob"] : ["bob", "gone"]
        };

        var result = ServerHostComposition.ApplyItemTags(request, _state, _operations);

        AssertRefused(result, "One of the tags no longer exists.");
        Assert.Equal(["bob"], _host.Session.ReadListedItem("item-1")!.TagIds);
        Assert.Equal(tags, DescribeTags());
    }

    [Fact]
    public void TheCatalogRoutes_AnswerAChangeWithAnEmptyOk_AsTheirSchemaSays()
    {
        var presets = new LibraryPresetService(_state);

        AssertEmptyOk(
            ServerHostComposition.UpsertCategory(new UpsertCategoryRequest { Id = "places", Name = "Places" }, _state, _operations),
            "upsert-category");
        AssertEmptyOk(
            ServerHostComposition.CreateTag(new CreateTagRequest { Id = "paris", Name = "Paris", CategoryId = "places" }, _state, _operations),
            "create-tag");
        AssertEmptyOk(
            ServerHostComposition.UpdateTag(new UpdateTagRequest { Id = "paris", Name = "Paris, France" }, _state, presets, _operations, _profiles),
            "update-tag");
        AssertEmptyOk(
            ServerHostComposition.DeleteTag(new DeleteTagRequest { Id = "paris" }, _state, presets, _operations, _profiles),
            "delete-tag");
        AssertEmptyOk(
            ServerHostComposition.DeleteCategory(new DeleteCategoryRequest { CategoryId = "places" }, _state, presets, _operations, _profiles),
            "delete-category");
        Assert.Equal(["ann", "bob"], _host.Session.ReadTags().Select(tag => tag.Id).Order(StringComparer.Ordinal));
    }

    [Fact]
    public void TagRequests_MatchTheirSchemas()
    {
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(new CreateTagRequest { Id = "paris", Name = "Paris", CategoryId = "places" }), "CreateTagRequest");
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(new UpdateTagRequest { Id = "paris", Name = "Paris", CategoryId = "places" }), "UpdateTagRequest");
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(new DeleteTagRequest { Id = "paris" }), "DeleteTagRequest");
        OpenApiSpec.AssertMatchesSchema(
            OpenApiSpec.SerializeAsServer(new ApplyItemTagsRequest { ItemIds = ["item-1"], AddTagIds = ["ann"], RemoveTagIds = ["bob"] }),
            "ApplyItemTagsRequest");
    }

    public void Dispose()
    {
        if (Directory.Exists(_tempDir))
        {
            Directory.Delete(_tempDir, recursive: true);
        }
    }

    /// <summary>The merges each published <c>tagCatalogChanged</c> lists, in the order they were published.</summary>
    private List<List<(string FromId, string IntoId)>> PublishedMerges() =>
        [.. _state.GetReplayAfter(0).Events
            .Where(envelope => envelope.EventType == "tagCatalogChanged")
            .Select(envelope => Assert.IsType<TagCatalogChangedPayload>(envelope.Payload).Merges.Select(merge => (merge.FromId, merge.IntoId)).ToList())];

    /// <summary>Each tag as "id name category" lines, in the catalog's order.</summary>
    private List<string> DescribeTags() =>
        [.. _host.Session.ReadTags().Select(tag => $"{tag.Id} {tag.Name} {tag.CategoryId}")];

    private void AssertRefused(IResult result, string reason, int status = StatusCodes.Status409Conflict)
    {
        Assert.Equal(status, Assert.IsAssignableFrom<IStatusCodeHttpResult>(result).StatusCode);
        Assert.Equal(reason, OpenApiSpec.ErrorReason(result));
        Assert.Empty(_state.GetReplayAfter(0).Events);
    }

    /// <summary>The route answered 200 with no body, which the spec declares for its 200 too.</summary>
    private static void AssertEmptyOk(IResult result, string route)
    {
        Assert.Equal(StatusCodes.Status200OK, Assert.IsAssignableFrom<IStatusCodeHttpResult>(result).StatusCode);
        Assert.IsNotAssignableFrom<IValueHttpResult>(result);
        var operation = OpenApiSpec.ReadOperationText($"POST /api/tag-editor/{route}");
        var ok = operation[operation.IndexOf("\"200\":", StringComparison.Ordinal)..operation.IndexOf("\"400\":", StringComparison.Ordinal)];
        Assert.DoesNotContain("content:", ok);
    }
}
