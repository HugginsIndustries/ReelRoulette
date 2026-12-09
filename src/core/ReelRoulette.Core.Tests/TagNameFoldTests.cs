using System.Text.Json;
using ReelRoulette.Core.Tags;
using Xunit;

namespace ReelRoulette.Core.Tests;

public class TagNameFoldTests
{
    // The WebUI's tagNameFold reads the same fixture, so both sides take two names as the same name alike.
    [Fact]
    public void Fold_AgreesWithEveryCaseOfTheSharedFixture()
    {
        using var fixture = JsonDocument.Parse(File.ReadAllText(OpenApiSpec.RepoPath("shared", "fixtures", "tag-name-fold.json")));
        var cases = fixture.RootElement.EnumerateArray().ToList();
        Assert.NotEmpty(cases);
        foreach (var testCase in cases)
        {
            var name = testCase.GetProperty("name").GetString();
            var fold = TagNameFold.Fold(testCase.GetProperty("text").GetString()!);

            Assert.True(fold == testCase.GetProperty("fold").GetString(), $"{name}: the fold is \"{fold}\".");
        }
    }
}
