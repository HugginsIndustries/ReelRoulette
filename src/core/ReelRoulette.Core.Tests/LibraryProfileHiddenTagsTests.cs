using System.Text.Json;
using Microsoft.Extensions.Logging.Abstractions;
using ReelRoulette.Core.Filtering;
using ReelRoulette.Core.Library;
using ReelRoulette.Core.Randomization;
using ReelRoulette.Server.Contracts;
using ReelRoulette.Server.Services;
using Xunit;

namespace ReelRoulette.Core.Tests;

/// <summary>
/// The tags a profile hides, itself or through their category, in every read that lists, counts, or picks items: the
/// library query's page and both counts, the ids-only query, random picks, their cycle numbers, and the tags tag spread
/// counts, and Auto Tag's scan. A preset updated in a profile keeps its stored conditions on what the profile hides.
/// </summary>
public sealed class LibraryProfileHiddenTagsTests : IDisposable
{
    private const string MixFilter =
        """{"includedTagIds":["tag-ann","tag-bob","tag-paris"],"excludedTagIds":["tag-rome"],"categoryLocalMatchModes":{"people":1,"places":1}}""";

    private readonly string _tempDir = Path.Combine(Path.GetTempPath(), "reelroulette-profile-hidden-tags-tests", Guid.NewGuid().ToString("N"));
    private readonly LibraryCatalogHost _host;
    private readonly ServerStateService _state = new();
    private readonly LibraryPresetService _presets;
    private readonly LibraryProfileService _profiles;
    private readonly LibraryOperationsService _operations;
    private readonly LibraryPlaybackService _playback;
    private readonly string _kids;
    private readonly string _trip;

    /// <summary>
    /// Ann and Bob in People, Paris and Rome in Places, on four files of source A, one each but Rome, and one with no
    /// tag; sources B and C hold nothing. Kids hides Bob and Places and shows every source; Trip hides the same and
    /// shows only A and C.
    /// </summary>
    public LibraryProfileHiddenTagsTests()
    {
        CatalogSeed.Write(
            _tempDir,
            sources: [new SeedSource("src-a", "/media/a"), new SeedSource("src-b", "/media/b"), new SeedSource("src-c", "/media/c")],
            categories: [new SeedCategory("people", "People", 0), new SeedCategory("places", "Places", 1)],
            tags:
            [
                new SeedTag("Ann", "people", "tag-ann"),
                new SeedTag("Bob", "people", "tag-bob"),
                new SeedTag("Paris", "places", "tag-paris"),
                new SeedTag("Rome", "places", "tag-rome")
            ],
            items:
            [
                new SeedItem("ann", "/media/a/ann.mp4") { SourceId = "src-a", RelativePath = "ann.mp4", Tags = ["Ann"] },
                new SeedItem("bob", "/media/a/bob.mp4") { SourceId = "src-a", RelativePath = "bob.mp4", Tags = ["Bob"] },
                new SeedItem("paris", "/media/a/paris.mp4") { SourceId = "src-a", RelativePath = "paris.mp4", Tags = ["Paris"] },
                new SeedItem("plain", "/media/a/plain.mp4") { SourceId = "src-a", RelativePath = "plain.mp4" }
            ],
            presets: [new SeedPreset("Mix", MixFilter)]);
        _host = CatalogOpen.Host(_tempDir);
        _presets = new LibraryPresetService(_state, _host);
        _profiles = new LibraryProfileService(_host, _state);
        _operations = new LibraryOperationsService(_host, new ServerLogService(_tempDir));
        _playback = new LibraryPlaybackService(new ServerMediaTokenStore(), NullLogger<LibraryPlaybackService>.Instance, _host, random: new Random(1));
        var hidden = new ProfileHiddenLists { TagIds = ["tag-bob"], CategoryIds = ["places"] };
        _kids = _profiles.CreateProfile("Kids", "#3e7bfa", followsAllSources: true, null, null, hidden).Profile!.Id;
        _trip = _profiles.CreateProfile("Trip", "#f5c518", followsAllSources: false, ["src-a", "src-c"], null, hidden).Profile!.Id;
    }

    [Fact]
    public void LibraryQuery_IgnoresConditionsOnHiddenTags_InItsPageAndBothCounts()
    {
        var kids = _profiles.ResolveView(_kids);
        const string everything = "ann,bob,paris,plain";

        Assert.Equal((everything, 4, 4), Query(kids, """{"includedTagIds":["tag-bob"]}"""));
        Assert.Equal((everything, 4, 4), Query(kids, """{"excludedTagIds":["tag-bob"]}"""));
        // Paris is hidden through its category.
        Assert.Equal((everything, 4, 4), Query(kids, """{"includedTagIds":["tag-paris"]}"""));
        Assert.Equal(("ann", 1, 4), Query(kids, """{"includedTagIds":["tag-ann","tag-bob"]}"""));
        Assert.Equal(("bob,paris,plain", 3, 4), Query(kids, """{"excludedTagIds":["tag-ann","tag-paris"]}"""));
    }

    [Fact]
    public void LibraryQuery_WithoutAProfile_OrWithTheDefaultOrAnUnknownOne_KeepsEveryTagCondition()
    {
        foreach (var profileId in new[] { null, LibraryCatalogStore.DefaultProfileId, "gone" })
        {
            var view = _profiles.ResolveView(profileId);
            Assert.Equal(("bob", 1, 4), Query(view, """{"includedTagIds":["tag-bob"]}"""));
            Assert.Equal(("ann,plain", 2, 4), Query(view, """{"excludedTagIds":["tag-bob","tag-paris"]}"""));
            Assert.Equal(("", 0, 4), Query(view, """{"includedTagIds":["tag-ann","tag-bob"]}"""));
        }
    }

    [Fact]
    public void IdsQuery_IgnoresConditionsOnHiddenTags()
    {
        var request = new LibraryIdsQueryRequest { FilterState = Filter("""{"includedTagIds":["tag-bob"]}""") };

        Assert.Equal(["ann", "bob", "paris", "plain"], _operations.QueryLibraryIds(request, out _, _profiles.ResolveView(_kids))!.Ids.Order(StringComparer.Ordinal));
        Assert.Equal(["bob"], _operations.QueryLibraryIds(request, out _, LibraryProfileView.Everything)!.Ids);
    }

    [Fact]
    public void RandomPicksAndTheirCycle_IgnoreConditionsOnHiddenTags()
    {
        var kids = _profiles.ResolveView(_kids);
        var request = new RandomRequest { FilterState = Filter("""{"includedTagIds":["tag-paris"]}""") };

        Assert.True(_playback.TrySelectRandom(request, out var picked, out var statusCode, out var error, kids), $"{statusCode} {error}");
        Assert.Equal(4, picked!.Cycle.Eligible);
        Assert.True(_playback.TryGetRandomCycle(request, out var cycle, out _, out _, kids));
        Assert.Equal(4, cycle!.Eligible);
        Assert.True(_playback.TryGetRandomCycle(request, out var everything, out _, out _));
        Assert.Equal(1, everything!.Eligible);
    }

    // Tag spread counts only the candidates' tags, so a profile's candidates carry only the tags it shows, and a file
    // whose tags are all hidden counts as having none.
    [Fact]
    public void RandomCandidates_CarryOnlyTheTagsTheProfileShows()
    {
        var names = _host.Session.ReadTags().ToDictionary(tag => tag.Id, tag => tag.Name);
        List<string> Tags(IEnumerable<RandomizationItem> items) =>
            items.OrderBy(item => item.Id, StringComparer.Ordinal).Select(item => $"{item.Id}:{string.Join("|", item.Tags.Select(tag => $"{LibraryCatalogStore.Fold(names[tag.TagId])}@{tag.CategoryId}"))}").ToList();

        var kids = _host.Session.QueryRandomCandidates(new FilterStateModel(), includeTags: true, profile: _profiles.ResolveView(_kids));
        var everything = _host.Session.QueryRandomCandidates(new FilterStateModel(), includeTags: true);

        Assert.Equal(["ann:ann@people", "bob:", "paris:", "plain:"], Tags(kids));
        Assert.Equal(["ann:ann@people", "bob:bob@people", "paris:paris@places", "plain:"], Tags(everything));
    }

    [Fact]
    public void AutoTagScan_MatchesOnlyTheTagsTheProfileShows()
    {
        static List<string> Matched(AutoTagScanResponse scan) => scan.Rows.Select(row => row.TagId).Order(StringComparer.Ordinal).ToList();
        var request = new AutoTagScanRequest { ScanFullLibrary = true };

        Assert.Equal(["tag-ann"], Matched(_operations.ScanAutoTags(request, _profiles.ResolveView(_kids))));
        Assert.Equal(["tag-ann", "tag-bob", "tag-paris"], Matched(_operations.ScanAutoTags(request, LibraryProfileView.Everything)));
    }

    [Fact]
    public void PresetUpdateInAProfile_KeepsTheStoredConditionsOnWhatItHides()
    {
        var mix = MixId();

        var updated = _presets.UpdatePreset(
            mix,
            Filter("""{"includedTagIds":["tag-ann"],"categoryLocalMatchModes":{"people":0},"includedSourceIds":["src-a"],"favoritesMode":"only"}"""),
            null,
            _profiles.ResolveView(_trip));

        Assert.Equal(PresetWriteStatus.Done, updated.Status);
        // Bob is hidden itself, and Paris, Rome, and Places' match mode through Places. B is hidden and the stored list
        // had every source, so B stays in; C shows, and the posted list leaves it out.
        Assert.Equal(
            """{"includedTagIds":["tag-ann","tag-bob","tag-paris"],"categoryLocalMatchModes":{"people":0,"places":1},"includedSourceIds":["src-a","src-b"],"favoritesMode":"only","excludedTagIds":["tag-rome"]}""",
            Stored(mix));
    }

    [Fact]
    public void PresetUpdateInAProfile_WritesEverySourceAsAnEmptyList_AndKeepsAHiddenSourceLeftOut()
    {
        var mix = MixId();
        var trip = _profiles.ResolveView(_trip);

        // Every source, B as the stored list had it, written as an empty list.
        Assert.Equal(PresetWriteStatus.Done, _presets.UpdatePreset(mix, Filter("""{"includedTagIds":["tag-ann"]}"""), null, trip).Status);
        Assert.Equal([], Sources(mix));

        Assert.Equal(PresetWriteStatus.Done, _presets.UpdatePreset(mix, Filter("""{"includedTagIds":["tag-ann"],"includedSourceIds":["src-a"]}"""), null, LibraryProfileView.Everything).Status);
        // B, left out by the stored list, stays out; A and C show, and the posted empty list means every source.
        Assert.Equal(PresetWriteStatus.Done, _presets.UpdatePreset(mix, Filter("""{"includedTagIds":["tag-ann"],"includedSourceIds":[]}"""), null, trip).Status);
        Assert.Equal(["src-a", "src-c"], Sources(mix));
    }

    [Fact]
    public void PresetUpdate_WithoutAProfile_OrInOneThatHidesNothing_StoresTheFilterAsPosted()
    {
        var mix = MixId();
        const string posted = """{"includedTagIds":["tag-ann"],"includedSourceIds":["src-a","src-b","src-c"]}""";

        Assert.Equal(PresetWriteStatus.Done, _presets.UpdatePreset(mix, Filter(posted), null).Status);
        Assert.Equal(posted, Stored(mix));
        var all = _profiles.CreateProfile("All", "#30a46c", followsAllSources: true, null, null).Profile!.Id;
        Assert.Equal(PresetWriteStatus.Done, _presets.UpdatePreset(mix, Filter("""{"includedTagIds":["tag-bob"]}"""), null, _profiles.ResolveView(all)).Status);
        Assert.Equal("""{"includedTagIds":["tag-bob"]}""", Stored(mix));
    }

    // The checks a preset's filter must pass apply to the filter as it is stored.
    [Fact]
    public void PresetUpdateInAProfile_ChecksTheFilterAsItWouldBeStored()
    {
        var mix = MixId();

        Assert.Equal(PresetWriteStatus.Done, _presets.UpdatePreset(mix, Filter("{}"), null, _profiles.ResolveView(_kids)).Status);
        Assert.Equal("""{"includedTagIds":["tag-bob","tag-paris"],"excludedTagIds":["tag-rome"],"categoryLocalMatchModes":{"places":1}}""", Stored(mix));
        Assert.Equal(PresetWriteStatus.DefaultFilter, _presets.UpdatePreset(mix, Filter("{}"), null).Status);
    }

    public void Dispose()
    {
        if (Directory.Exists(_tempDir))
        {
            Directory.Delete(_tempDir, recursive: true);
        }
    }

    /// <summary>The page's ids in name order, the total after the filter, and the count before it.</summary>
    private (string Ids, int Total, int Baseline) Query(LibraryProfileView? profile, string filter)
    {
        var outcome = _operations.QueryLibrary(new LibraryQueryRequest { FilterState = Filter(filter) }, profile: profile);
        Assert.True(outcome.Accepted, outcome.Error);
        var body = outcome.Body!;
        return (
            string.Join(",", body["items"]!.AsArray().Select(item => item!["id"]!.GetValue<string>())),
            body["totalCount"]!.GetValue<int>(),
            body["searchBaselineCount"]!.GetValue<int>());
    }

    private string MixId() => Assert.Single(_presets.GetPresets(LibraryPresetKind.Filter)).Id;

    /// <summary>The preset's filter state as the catalog stores it, compact.</summary>
    private string Stored(string presetId) =>
        JsonSerializer.Serialize(JsonDocument.Parse(_host.Session.ReadPresets().Single(preset => preset.Id == presetId).ContentJson).RootElement);

    private List<string> Sources(string presetId)
    {
        using var stored = JsonDocument.Parse(_host.Session.ReadPresets().Single(preset => preset.Id == presetId).ContentJson);
        return stored.RootElement.GetProperty("includedSourceIds").EnumerateArray().Select(id => id.GetString()!).ToList();
    }

    private static JsonElement Filter(string json)
    {
        using var document = JsonDocument.Parse(json);
        return document.RootElement.Clone();
    }
}
