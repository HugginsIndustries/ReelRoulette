using System.Text.Json.Nodes;
using ReelRoulette.Server.Services;
using Xunit;

namespace ReelRoulette.Core.Tests;

public sealed class FilterTagRevisionTests
{
    [Fact]
    public void RenameTagAndRemoveTag_ReviseBothTagLists_AsTheSharedFixtureSays()
    {
        var cases = JsonNode.Parse(File.ReadAllText(OpenApiSpec.RepoPath("shared", "fixtures", "filter-tag-retarget.json")))!.AsArray();
        Assert.NotEmpty(cases);
        foreach (var testCase in cases.Select(testCase => testCase!.AsObject()))
        {
            var name = (string)testCase["name"]!;
            var tags = testCase["tags"]!;
            var expected = testCase["expected"]!;
            var filter = new JsonObject { ["selectedTags"] = tags.DeepClone(), ["excludedTags"] = tags.DeepClone() };

            var changed = testCase["rename"] is { } rename
                ? FilterTagRevision.RenameTag(filter, (string)rename["oldName"]!, (string)rename["newName"]!)
                : FilterTagRevision.RemoveTag(filter, (string)testCase["delete"]!);

            foreach (var list in new[] { "selectedTags", "excludedTags" })
            {
                Assert.True(JsonNode.DeepEquals(expected, filter[list]), $"{name}: {list} is {filter[list]!.ToJsonString()}.");
            }

            Assert.True(changed == !JsonNode.DeepEquals(tags, expected), $"{name}: changed is {changed}.");
        }
    }
}
