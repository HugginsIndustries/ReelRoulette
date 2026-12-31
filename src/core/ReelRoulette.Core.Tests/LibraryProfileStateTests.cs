using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Extensions.Logging.Abstractions;
using ReelRoulette.Core.Library;
using ReelRoulette.Server.Contracts;
using ReelRoulette.Server.Hosting;
using ReelRoulette.Server.Services;
using Xunit;

namespace ReelRoulette.Core.Tests;

/// <summary>
/// What each profile keeps for its devices: its settings, randomization options, and current filter. They are kept
/// across a restart, a save changes only what it names, and no write publishes an event, so other pages keep theirs
/// until they load or switch profile.
/// </summary>
public sealed class LibraryProfileStateTests : IDisposable
{
    private readonly string _tempDir = Path.Combine(Path.GetTempPath(), "reelroulette-profile-state-tests", Guid.NewGuid().ToString("N"));
    private readonly ServerStateService _state = new();
    private readonly LibraryCatalogHost _host;
    private readonly LibraryPresetService _presets;
    private readonly LibraryProfileService _profiles;
    private readonly string _kids;

    public LibraryProfileStateTests()
    {
        CatalogSeed.Write(_tempDir);
        _host = CatalogOpen.Host(_tempDir);
        _presets = new LibraryPresetService(_state, _host);
        _profiles = new LibraryProfileService(_host, _state);
        _kids = _profiles.CreateProfile("Kids", "#3e7bfa", followsAllSources: true, null, null).Profile!.Id;
    }

    [Fact]
    public void EachProfile_StartsOnTheDefaults_WithNoFilter()
    {
        foreach (var id in new[] { LibraryCatalogStore.DefaultProfileId, _kids })
        {
            Assert.Equal(Defaults, _profiles.ReadState(id));
        }

        Assert.Null(_profiles.ReadState("gone"));
        Assert.Null(_profiles.ReadState(null));
    }

    [Fact]
    public void SettingsOptionsAndFilter_AreKeptAcrossARestart_ForTheirProfileOnly()
    {
        AssertDone(_profiles.SaveValues(_kids, LibraryPresetKind.Settings, Json("""{"appearance.theme":"dark"}""")));
        AssertDone(_profiles.SaveValues(_kids, LibraryPresetKind.Randomization, Json("""{"shuffle":false,"rememberPlaysForDays":null}""")));
        AssertDone(_profiles.SaveFilter(_kids, Filter(Json("""{"onlyUnrated":true}"""), "preset-1", unchanged: true)));

        Assert.Equal(
            new LibraryProfileState(
                new LibraryProfileValues("""{"appearance.theme":"dark"}""", null, false),
                new LibraryProfileValues("""{"shuffle":false,"rememberPlaysForDays":null}""", null, false),
                new LibraryProfileFilter("""{"onlyUnrated":true}""", "preset-1", true)),
            Restarted().ReadState(_kids));
        Assert.Equal(Defaults, Restarted().ReadState(LibraryCatalogStore.DefaultProfileId));

        // Null puts the profile back on its default filter.
        AssertDone(_profiles.SaveFilter(_kids, null));
        Assert.Null(Restarted().ReadState(_kids)!.Filter);
    }

    // Two pages on one profile change different values, one of them in the same group, and each keeps its change. The
    // last change to one value wins, and null is a value.
    [Fact]
    public void SaveValues_ChangesOnlyWhatItNames_WithinGroupsToo()
    {
        AssertDone(_profiles.SaveValues(_kids, LibraryPresetKind.Settings, Json("""{"theme":"dark","popups":{"seconds":5,"kinds":{"refresh":true,"skips":true}}}""")));
        AssertDone(_profiles.SaveValues(_kids, LibraryPresetKind.Settings, Json("""{"popups":{"kinds":{"skips":false}},"seekStep":10}""")));
        AssertDone(_profiles.SaveValues(_kids, LibraryPresetKind.Settings, Json("""{"theme":"light","seekStep":null}""")));

        Assert.Equal(
            """{"theme":"light","popups":{"seconds":5,"kinds":{"refresh":true,"skips":false}},"seekStep":null}""",
            _profiles.ReadState(_kids)!.Settings.Json);

        // A list is replaced whole.
        AssertDone(_profiles.SaveValues(_kids, LibraryPresetKind.Randomization, Json("""{"spreadCategoryIds":["people","places"]}""")));
        AssertDone(_profiles.SaveValues(_kids, LibraryPresetKind.Randomization, Json("""{"spreadCategoryIds":["places"]}""")));
        Assert.Equal("""{"spreadCategoryIds":["places"]}""", _profiles.ReadState(_kids)!.Randomization.Json);
    }

    [Theory]
    [InlineData(LibraryPresetKind.Settings)]
    [InlineData(LibraryPresetKind.Randomization)]
    public void ReplaceValues_ReplacesEveryValue_AndRemembersItsPreset_AndDefaultPutsEveryValueBack(LibraryPresetKind kind)
    {
        var preset = _presets.CreatePreset(kind, "Night", Json("""{"a":1,"b":{"c":2}}"""), null).PresetId!;
        AssertDone(_profiles.SaveValues(_kids, kind, Json("""{"b":{"d":3},"e":4}""")));

        AssertDone(_profiles.ReplaceValues(_kids, kind, Json("""{"a":1,"b":{"c":2}}"""), preset));
        Assert.Equal(new LibraryProfileValues("""{"a":1,"b":{"c":2}}""", preset, true), Values(kind));
        Assert.Equal(new LibraryProfileValues("{}", null, true), Values(Other(kind)));

        // A change keeps the preset it was made from, and doesn't reach the preset.
        AssertDone(_profiles.SaveValues(_kids, kind, Json("""{"a":5}""")));
        Assert.Equal(new LibraryProfileValues("""{"a":5,"b":{"c":2}}""", preset, false), Values(kind));
        Assert.Equal("""{"a":1,"b":{"c":2}}""", Assert.Single(_presets.GetPresets(kind)).Content.GetRawText());

        // Default, with a change made since it was loaded, then without one.
        AssertDone(_profiles.ReplaceValues(_kids, kind, Json("""{"e":6}"""), null));
        Assert.Equal(new LibraryProfileValues("""{"e":6}""", null, false), Values(kind));
        AssertDone(_profiles.ReplaceValues(_kids, kind, Json("{}"), null));
        Assert.Equal(new LibraryProfileValues("{}", null, true), Restarted().ReadState(_kids) is { } state
            ? kind == LibraryPresetKind.Settings ? state.Settings : state.Randomization
            : null);
    }

    // The values compare in any order, with what the preset holds as they are read.
    [Theory]
    [InlineData(LibraryPresetKind.Settings)]
    [InlineData(LibraryPresetKind.Randomization)]
    public void ReadState_SaysWhetherTheValuesAreStillThePresetsOwn(LibraryPresetKind kind)
    {
        var preset = _presets.CreatePreset(kind, "Night", Json("""{ "a": 1, "b": { "c": 2, "d": null } }"""), null).PresetId!;
        AssertDone(_profiles.ReplaceValues(_kids, kind, Json("""{"b":{"d":null,"c":2},"a":1}"""), preset));
        Assert.True(Values(kind).Unchanged);

        AssertDone(_profiles.SaveValues(_kids, kind, Json("""{"b":{"c":9}}""")));
        Assert.False(Values(kind).Unchanged);
        AssertDone(_profiles.SaveValues(_kids, kind, Json("""{"b":{"c":2}}""")));
        Assert.True(Values(kind).Unchanged);

        // The same values with a preset of the other kind, one that is gone, or Default.
        var other = _presets.CreatePreset(Other(kind), "Night", Json("""{"a":1,"b":{"c":2,"d":null}}"""), null).PresetId!;
        foreach (var id in new[] { other, "gone", null })
        {
            AssertDone(_profiles.ReplaceValues(_kids, kind, Json("""{"a":1,"b":{"c":2,"d":null}}"""), id));
            Assert.Equal((id, false), (Values(kind).PresetId, Values(kind).Unchanged));
        }

        // A profile that changed a value still says so once the preset is updated, and once the preset is gone.
        AssertDone(_profiles.ReplaceValues(_kids, kind, Json("""{"a":5}"""), preset));
        Assert.Equal(PresetWriteStatus.Done, _presets.UpdatePreset(preset, Json("""{"a":7}"""), null).Status);
        Assert.Equal(new LibraryProfileValues("""{"a":5}""", preset, false), Values(kind));
        Assert.Equal(PresetWriteStatus.Done, _presets.DeletePreset(preset, null).Status);
        Assert.Equal(new LibraryProfileValues("""{"a":5}""", preset, false), Values(kind));
    }

    // Kids has changed nothing since it took the preset's values, Family a value and then back, Travel a value, Guests
    // everything, with Default's, and Main is on another preset that holds the same values.
    [Theory]
    [InlineData(LibraryPresetKind.Settings)]
    [InlineData(LibraryPresetKind.Randomization)]
    public void UpdatingAPreset_GivesItsNewValuesToTheProfilesUsingItUnchanged_AndOnlyToThem(LibraryPresetKind kind)
    {
        const string held = """{ "a": 1, "b": { "c": 2, "d": null } }""";
        const string updated = """{"a":6,"b":{"c":2}}""";
        var preset = _presets.CreatePreset(kind, "Night", Json(held), null).PresetId!;
        var twin = _presets.CreatePreset(kind, "Twin", Json(held), null).PresetId!;
        var (family, travel, guests) = (AddProfile("Family"), AddProfile("Travel"), AddProfile("Guests"));
        foreach (var id in new[] { _kids, family, travel, guests })
        {
            AssertDone(_profiles.ReplaceValues(id, kind, Json(held), preset));
        }

        AssertDone(_profiles.ReplaceValues(LibraryCatalogStore.DefaultProfileId, kind, Json(held), twin));
        AssertDone(_profiles.SaveValues(family, kind, Json("""{"b":{"c":9}}""")));
        AssertDone(_profiles.SaveValues(family, kind, Json("""{"b":{"c":2}}""")));
        AssertDone(_profiles.SaveValues(travel, kind, Json("""{"a":5}""")));
        AssertDone(_profiles.ReplaceValues(guests, kind, Json("{}"), null));
        var revision = _state.GetCurrentRevision();

        Assert.Equal(PresetWriteStatus.Done, _presets.UpdatePreset(preset, Json(updated), "client-1").Status);

        Assert.Equal(new LibraryProfileValues(updated, preset, true), Values(kind));
        Assert.Equal(new LibraryProfileValues(updated, preset, true), Values(kind, family));
        Assert.Equal(new LibraryProfileValues("""{"a":5,"b":{"c":2,"d":null}}""", preset, false), Values(kind, travel));
        Assert.Equal(new LibraryProfileValues("{}", null, true), Values(kind, guests));
        Assert.Equal(new LibraryProfileValues(held, twin, true), Values(kind, LibraryCatalogStore.DefaultProfileId));
        Assert.Equal(new LibraryProfileValues("{}", null, true), Values(Other(kind)));

        // The preset's own event is the only one.
        var published = Assert.Single(_state.GetReplayAfter(revision).Events);
        Assert.Equal("presetCatalogChanged", published.EventType);
        Assert.Equal((preset, "client-1"), (((PresetCatalogChangedPayload)published.Payload).PresetId, ((PresetCatalogChangedPayload)published.Payload).ClientId));

        // A page that still has the old values saves only what changes on it, so it puts none of them back.
        AssertDone(_profiles.SaveValues(_kids, kind, Json("""{"e":7}""")));
        Assert.Equal(new LibraryProfileValues("""{"a":6,"b":{"c":2},"e":7}""", preset, false), Values(kind));

        // It has changed since, so it keeps its own values from now on, and Family still follows.
        Assert.Equal(PresetWriteStatus.Done, _presets.UpdatePreset(preset, Json(held), null).Status);
        Assert.Equal(new LibraryProfileValues("""{"a":6,"b":{"c":2},"e":7}""", preset, false), Values(kind));
        Assert.Equal(new LibraryProfileValues(held, preset, true), Values(kind, family));
    }

    // Kids uses the preset unchanged, Family changed its filter since, Travel's is unchanged from another preset, and
    // Main is on its default filter.
    [Fact]
    public void UpdatingAFilterPreset_GivesItsNewFilterToTheProfilesUsingItUnchanged_AndOnlyToThem()
    {
        var held = Json("""{"onlyNeverPlayed":true}""");
        var changed = Json("""{"onlyNeverPlayed":true,"onlyUnrated":true}""");
        var updated = Json("""{"onlyUnrated":true}""");
        var preset = _presets.CreatePreset(LibraryPresetKind.Filter, "Night", held, null).PresetId!;
        var other = _presets.CreatePreset(LibraryPresetKind.Filter, "Day", changed, null).PresetId!;
        var (family, travel) = (AddProfile("Family"), AddProfile("Travel"));
        AssertDone(_profiles.SaveFilter(_kids, Filter(held, preset, unchanged: true)));
        AssertDone(_profiles.SaveFilter(family, Filter(changed, preset)));
        AssertDone(_profiles.SaveFilter(travel, Filter(changed, other, unchanged: true)));

        Assert.Equal(PresetWriteStatus.Done, _presets.UpdatePreset(preset, updated, "client-1").Status);

        Assert.Equal(new LibraryProfileFilter(updated.GetRawText(), preset, true), _profiles.ReadState(_kids)!.Filter);
        Assert.Equal(new LibraryProfileFilter(changed.GetRawText(), preset, false), _profiles.ReadState(family)!.Filter);
        Assert.Equal(new LibraryProfileFilter(changed.GetRawText(), other, true), _profiles.ReadState(travel)!.Filter);
        Assert.Null(_profiles.ReadState(LibraryCatalogStore.DefaultProfileId)!.Filter);
    }

    // Compared both ways round, and the merged values as text, whatever their order. The WebUI reads the same fixture.
    [Fact]
    public void MergeAndSame_AgreeWithEveryCaseOfTheSharedFixture()
    {
        using var fixture = JsonDocument.Parse(File.ReadAllText(OpenApiSpec.RepoPath("shared", "fixtures", "profile-values.json")));
        string Text(JsonElement testCase, string name) => testCase.GetProperty(name).GetRawText();

        var merges = fixture.RootElement.GetProperty("merge").EnumerateArray().ToList();
        var comparisons = fixture.RootElement.GetProperty("same").EnumerateArray().ToList();
        Assert.NotEmpty(merges);
        Assert.NotEmpty(comparisons);
        foreach (var testCase in merges)
        {
            var merged = LibraryProfileValues.Merge(Text(testCase, "stored"), JsonNode.Parse(Text(testCase, "changes"))!.AsObject());
            Assert.True(Sorted(merged) == Sorted(Text(testCase, "merged")), $"{testCase.GetProperty("name")}: got {merged}.");
        }

        foreach (var testCase in comparisons)
        {
            var (name, left, right) = (testCase.GetProperty("name"), Text(testCase, "left"), Text(testCase, "right"));
            var same = testCase.GetProperty("same").GetBoolean();
            Assert.True(same == LibraryProfileValues.Same(left, right), $"{name}: expected same={same}.");
            Assert.True(same == LibraryProfileValues.Same(right, left), $"{name}, the other way round: expected same={same}.");
        }
    }

    // A page can save a filter as its preset's own before it hears that another device updated the preset, or without the
    // conditions its profile hides.
    [Fact]
    public void AFilterSavedAsItsPresetsOwn_IsStoredAsThePresetHasItNow_AndAnyOtherAsItWasSent()
    {
        var held = Json("""{"onlyNeverPlayed":true}""");
        var updated = Json("""{"onlyUnrated":true}""");
        var preset = _presets.CreatePreset(LibraryPresetKind.Filter, "Night", held, null).PresetId!;
        var settings = _presets.CreatePreset(LibraryPresetKind.Settings, "Night", Json("""{"a":1}"""), null).PresetId!;
        Assert.Equal(PresetWriteStatus.Done, _presets.UpdatePreset(preset, updated, null).Status);

        void Saves(ProfileFilter sent, JsonElement stored)
        {
            AssertDone(_profiles.SaveFilter(_kids, sent));
            Assert.Equal(new LibraryProfileFilter(stored.GetRawText(), sent.PresetId, sent.Unchanged), _profiles.ReadState(_kids)!.Filter);
        }

        Saves(Filter(held, preset, unchanged: true), updated);
        Saves(Filter(held, preset), held);
        Saves(Filter(held, "gone", unchanged: true), held);
        Saves(Filter(held, settings, unchanged: true), held);
        Saves(Filter(held), held);
        AssertDone(_profiles.SaveFilter(_kids, null));
        Assert.Null(_profiles.ReadState(_kids)!.Filter);
    }

    [Fact]
    public void Writes_PublishNothing()
    {
        var preset = _presets.CreatePreset(LibraryPresetKind.Settings, "Night", Json("""{"a":1}"""), null).PresetId;
        var revision = _state.GetCurrentRevision();

        AssertDone(_profiles.SaveValues(_kids, LibraryPresetKind.Settings, Json("""{"a":2}""")));
        AssertDone(_profiles.ReplaceValues(_kids, LibraryPresetKind.Settings, Json("""{"a":1}"""), preset));
        AssertDone(_profiles.SaveFilter(_kids, Filter(Json("""{"onlyUnrated":true}"""))));

        Assert.Equal(revision, _state.GetCurrentRevision());
    }

    [Fact]
    public void Writes_AreRefused_ForAProfileThatIsGone_AndForWhatIsntAnObject()
    {
        foreach (var id in new[] { "gone", null })
        {
            AssertRefused(ProfileWriteStatus.NotFound, "That profile no longer exists.", _profiles.SaveValues(id, LibraryPresetKind.Settings, Json("{}")));
            AssertRefused(ProfileWriteStatus.NotFound, "That profile no longer exists.", _profiles.ReplaceValues(id, LibraryPresetKind.Settings, Json("{}"), null));
            AssertRefused(ProfileWriteStatus.NotFound, "That profile no longer exists.", _profiles.SaveFilter(id, Filter(Json("{}"))));
        }

        foreach (var values in new[] { Json("[1]"), Json("null"), (JsonElement?)null })
        {
            AssertRefused(ProfileWriteStatus.ValuesNotValid, "The changes aren't ones the server can read.", _profiles.SaveValues(_kids, LibraryPresetKind.Settings, values));
            AssertRefused(ProfileWriteStatus.ValuesNotValid, "The changes aren't ones the server can read.", _profiles.ReplaceValues(_kids, LibraryPresetKind.Settings, values, null));
        }

        foreach (var filter in new[] { Json("[1]"), Json("null"), (JsonElement?)null })
        {
            AssertRefused(ProfileWriteStatus.FilterNotValid, "The filter isn't one the server can read.", _profiles.SaveFilter(_kids, Filter(filter)));
        }

        Assert.Equal(Defaults, _profiles.ReadState(_kids));
    }

    // Another write holds the catalog past the write's busy timeout.
    [Fact]
    public void AWriteTheCatalogDoesNotTake_IsNotSaved_WithALastLogWarning()
    {
        var profiles = new LibraryProfileService(_host, _state, TestLog.Logger<LibraryProfileService>(_tempDir));
        ProfileWriteResult[] results;
        using (CatalogSeed.HoldWriteLock(_host.Session.DatabasePath))
        {
            results =
            [
                profiles.SaveValues(_kids, LibraryPresetKind.Settings, Json("""{"a":1}""")),
                profiles.ReplaceValues(_kids, LibraryPresetKind.Randomization, Json("{}"), null)
            ];
        }

        Assert.All(results, result => AssertRefused(ProfileWriteStatus.NotSaved, "The server couldn't write to the library.", result));
        Assert.Equal(Defaults, _profiles.ReadState(_kids));
        var warnings = TestLog.Entries(_tempDir).Where(entry => entry.Lvl == ServerLogLevel.Warn).ToList();
        Assert.Equal(
            [("settings change", _kids, "SqliteException"), ("randomization replacement", _kids, "SqliteException")],
            warnings.Select(entry => ((string?)entry.Data!["change"], (string?)entry.Data["profileId"], (string?)entry.Data["error"]!["type"])));
    }

    // Only current filters name the tags, and no profile hides them, so there is no profilesChanged. A default filter
    // that names them publishes one.
    [Fact]
    public void TagMergesAndDeletes_RewriteEachProfilesCurrentFilter_WithoutAProfilesChanged()
    {
        var operations = new LibraryOperationsService(_host, TestLog.Logger<LibraryOperationsService>(_tempDir));
        Assert.True(operations.CreateTag(new CreateTagRequest { Id = "ann", Name = "Ann" }));
        Assert.True(operations.CreateTag(new CreateTagRequest { Id = "bob", Name = "Bob" }));
        Assert.True(operations.CreateTag(new CreateTagRequest { Id = "cid", Name = "Cid" }));
        AssertDone(_profiles.SaveFilter(_kids, Filter(Json("""{"includedTagIds":["ann"],"excludedTagIds":["bob"]}"""), "preset-1", unchanged: true)));
        AssertDone(_profiles.SaveFilter(LibraryCatalogStore.DefaultProfileId, Filter(Json("""{"onlyUnrated":true}"""))));
        var revision = _state.GetCurrentRevision();

        // A rename changes no filter, which holds the tag by id.
        ServerHostComposition.UpdateTag(new UpdateTagRequest { Id = "ann", Name = "Anne" }, _state, _presets, operations, _profiles);
        Assert.Equal(
            new LibraryProfileFilter("""{"includedTagIds":["ann"],"excludedTagIds":["bob"]}""", "preset-1", true),
            _profiles.ReadState(_kids)!.Filter);

        ServerHostComposition.UpdateTag(new UpdateTagRequest { Id = "ann", Name = "Cid" }, _state, _presets, operations, _profiles);
        Assert.Equal(
            new LibraryProfileFilter("""{"includedTagIds":["cid"],"excludedTagIds":["bob"]}""", "preset-1", true),
            _profiles.ReadState(_kids)!.Filter);

        ServerHostComposition.DeleteTag(new DeleteTagRequest { Id = "bob" }, _state, _presets, operations, _profiles);
        Assert.Equal("""{"includedTagIds":["cid"],"excludedTagIds":[]}""", _profiles.ReadState(_kids)!.Filter!.FilterJson);
        Assert.Equal("""{"onlyUnrated":true}""", _profiles.ReadState(LibraryCatalogStore.DefaultProfileId)!.Filter!.FilterJson);
        Assert.Equal(["tagCatalogChanged", "tagCatalogChanged", "tagCatalogChanged"], _state.GetReplayAfter(revision).Events.Select(envelope => envelope.EventType));
    }

    // The id comes with spaces around it, as a request may send it, and one preset has only one of the two.
    [Fact]
    public void ATagMerge_LeavesTheSurvivingIdOnce_InPresetsAndInEachProfilesFilters()
    {
        const string both = """{"includedTagIds":["ann","bob","robert"],"excludedTagIds":["robert","bob"]}""";
        const string merged = """{"includedTagIds":["ann","robert"],"excludedTagIds":["robert"]}""";
        var operations = new LibraryOperationsService(_host, TestLog.Logger<LibraryOperationsService>(_tempDir));
        Assert.True(operations.CreateTag(new CreateTagRequest { Id = "ann", Name = "Ann" }));
        Assert.True(operations.CreateTag(new CreateTagRequest { Id = "bob", Name = "Bob" }));
        Assert.True(operations.CreateTag(new CreateTagRequest { Id = "robert", Name = "Robert" }));
        Assert.Equal(PresetWriteStatus.Done, _presets.CreatePreset(LibraryPresetKind.Filter, "Both", Json(both), null).Status);
        Assert.Equal(PresetWriteStatus.Done, _presets.CreatePreset(LibraryPresetKind.Filter, "Robert", Json("""{"includedTagIds":["robert"],"excludedTagIds":["bob"]}"""), null).Status);
        AssertDone(_profiles.UpdateProfile(_kids, new ProfileUpdate { DefaultFilter = Json(both) }, null));
        AssertDone(_profiles.SaveFilter(_kids, Filter(Json(both))));

        ServerHostComposition.UpdateTag(new UpdateTagRequest { Id = " bob ", Name = " Robert " }, _state, _presets, operations, _profiles);

        var restarted = new LibraryPresetService(_state, _host).GetPresets(LibraryPresetKind.Filter);
        Assert.Equal(
            [merged, """{"includedTagIds":["robert"],"excludedTagIds":["robert"]}"""],
            restarted.Select(preset => preset.Content.GetRawText()));
        Assert.Equal(merged, _host.Session.ReadProfiles().Single(profile => profile.Id == _kids).DefaultFilterJson);
        Assert.Equal(merged, _profiles.ReadState(_kids)!.Filter!.FilterJson);
    }

    [Fact]
    public void AProfileUpdate_KeepsItsState_AndADeleteTakesItAway()
    {
        AssertDone(_profiles.SaveValues(_kids, LibraryPresetKind.Settings, Json("""{"a":1}""")));
        AssertDone(_profiles.SaveFilter(_kids, Filter(Json("""{"onlyUnrated":true}"""))));
        var kept = _profiles.ReadState(_kids);

        AssertDone(_profiles.UpdateProfile(_kids, new ProfileUpdate { Name = "Family" }, null));
        Assert.Equal(kept, _profiles.ReadState(_kids));

        AssertDone(_profiles.DeleteProfile(_kids, null));
        Assert.Null(_profiles.ReadState(_kids));
    }

    public void Dispose()
    {
        if (Directory.Exists(_tempDir))
        {
            Directory.Delete(_tempDir, recursive: true);
        }
    }

    private static LibraryProfileState Defaults => new(new LibraryProfileValues("{}", null, true), new LibraryProfileValues("{}", null, true), null);

    /// <summary>The profiles as a server started again on the same catalog reads them.</summary>
    private LibraryProfileService Restarted() => new(CatalogOpen.Host(_tempDir), new ServerStateService());

    private string AddProfile(string name) => _profiles.CreateProfile(name, "#3e7bfa", followsAllSources: true, null, null).Profile!.Id;

    private LibraryProfileValues Values(LibraryPresetKind kind, string? profileId = null)
    {
        var state = _profiles.ReadState(profileId ?? _kids)!;
        return kind == LibraryPresetKind.Settings ? state.Settings : state.Randomization;
    }

    private static LibraryPresetKind Other(LibraryPresetKind kind) =>
        kind == LibraryPresetKind.Settings ? LibraryPresetKind.Randomization : LibraryPresetKind.Settings;

    private static void AssertDone(ProfileWriteResult result) => Assert.Equal((ProfileWriteStatus.Done, (string?)null), (result.Status, result.Error));

    private static void AssertRefused(ProfileWriteStatus status, string error, ProfileWriteResult result) =>
        Assert.Equal((status, error), (result.Status, result.Error));

    private static ProfileFilter Filter(JsonElement? state, string? presetId = null, bool unchanged = false) =>
        new() { FilterState = state, PresetId = presetId, Unchanged = unchanged };

    /// <summary>The JSON's text with each object's values in the order of their names.</summary>
    private static string Sorted(string json)
    {
        static JsonNode? Sort(JsonNode? node) => node switch
        {
            JsonObject values => new JsonObject(values.OrderBy(value => value.Key, StringComparer.Ordinal).Select(value => KeyValuePair.Create(value.Key, Sort(value.Value)))),
            JsonArray items => new JsonArray([.. items.Select(Sort)]),
            _ => node?.DeepClone()
        };
        return Sort(JsonNode.Parse(json))!.ToJsonString();
    }

    private static JsonElement Json(string json)
    {
        using var document = JsonDocument.Parse(json);
        return document.RootElement.Clone();
    }
}
