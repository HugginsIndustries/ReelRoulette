using System.Text.Json;
using System.Text.Json.Nodes;
using ReelRoulette.Core.Library;
using ReelRoulette.Server.Services;
using Xunit;

namespace ReelRoulette.Core.Tests;

/// <summary>
/// The API names tags while the catalog holds them by id, so the adapter maps a name to the id of its tag, ignoring case,
/// and an id to its tag's name, both ways in filters, keeping each key where it was. A name or id no tag has passes
/// through as itself.
/// </summary>
public sealed class TagNameAdapterTests
{
    private static readonly TagNameAdapter Tags = new(
    [
        new LibraryCatalogTag { Id = "ann-id", Name = "Ann", NameFold = "ann", CategoryId = "people" },
        new LibraryCatalogTag { Id = "bob-id", Name = "Bob", NameFold = "bob", CategoryId = "people" }
    ]);

    [Fact]
    public void NamesAndIds_MapToEachOther_AndPassThroughWhenNoTagHasThem()
    {
        Assert.Equal(["ann-id", "bob-id", "Gone"], Tags.Ids([" ANN ", "bob", "Gone"]));
        Assert.Equal(["Ann", "Bob", "lost-id"], Tags.Names(["ann-id", "bob-id", "lost-id"]));
        Assert.Null(Tags.IdOf("Gone"));
    }

    [Fact]
    public void Filter_TakesItsTagsById_UnderTheCatalogsKeys_InPlace_AndGivesThemBackByName()
    {
        const string named = """{"favoritesMode":"only","selectedTags":["ann","Gone"],"excludedTags":["BOB"],"globalMatchMode":false}""";

        var stored = Tags.FilterToIds(named);

        Assert.Equal("""{"favoritesMode":"only","includedTagIds":["ann-id","Gone"],"excludedTagIds":["bob-id"],"globalMatchMode":false}""", stored);
        Assert.Equal("""{"favoritesMode":"only","selectedTags":["Ann","Gone"],"excludedTags":["Bob"],"globalMatchMode":false}""", Tags.FilterToNames(stored));
    }

    [Theory]
    [InlineData("""{"favoritesMode":"only"}""")]
    [InlineData("""{"selectedTags":null}""")]
    [InlineData("null")]
    [InlineData("[1]")]
    public void Filter_WithoutTagLists_OrThatIsntAnObject_KeepsItsValues(string filter)
    {
        var stored = Tags.FilterToIds(filter);

        Assert.True(JsonNode.DeepEquals(JsonNode.Parse(filter.Replace("selectedTags", "includedTagIds")), JsonNode.Parse(stored)), stored);
        Assert.True(JsonNode.DeepEquals(JsonNode.Parse(filter), JsonNode.Parse(Tags.FilterToNames(stored))));
    }

    [Fact]
    public void FilterElement_IsMappedAsTheJsonIs()
    {
        using var document = JsonDocument.Parse("""{"selectedTags":["Ann"]}""");

        Assert.Equal("""{"includedTagIds":["ann-id"]}""", Tags.FilterToIds(document.RootElement)!.Value.GetRawText());
        Assert.Null(Tags.FilterToIds((JsonElement?)null));
    }

    [Fact]
    public void Item_GivesItsTagIdsAsTagNames_WhereTheyWere()
    {
        var item = new JsonObject { ["id"] = "x", ["tagIds"] = new JsonArray("bob-id", "ann-id"), ["isFavorite"] = true };

        Assert.Equal("""{"id":"x","tags":["Bob","Ann"],"isFavorite":true}""", Tags.ItemToNames(item).ToJsonString());
    }
}
