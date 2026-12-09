using System.Text.Json;
using ReelRoulette.Core.Library;
using ReelRoulette.Server.Contracts;
using ReelRoulette.Server.Services;
using Xunit;

namespace ReelRoulette.Core.Tests;

/// <summary>
/// The settings and randomization presets: each kind is written, named, ordered, and shown by visibility as the filter
/// presets are, apart from the other kinds. <see cref="PresetCatalogTests"/> has the filter presets' own rules.
/// </summary>
public sealed class PresetKindTests : IDisposable
{
    private readonly string _tempDir = Path.Combine(Path.GetTempPath(), "reelroulette-preset-kind-tests", Guid.NewGuid().ToString("N"));
    private readonly ServerStateService _state = new();
    private readonly LibraryCatalogHost _host;
    private readonly LibraryPresetService _presets;
    private readonly LibraryProfileService _profiles;

    /// <summary>A catalog with the filter presets Night and Clips.</summary>
    public PresetKindTests()
    {
        CatalogSeed.Write(
            _tempDir,
            presets: [new SeedPreset("Night", """{"favoritesMode":"only"}"""), new SeedPreset("Clips", """{"mediaTypeFilter":1}""")]);
        _host = CatalogOpen.Host(_tempDir);
        _presets = new LibraryPresetService(_state, _host);
        _profiles = new LibraryProfileService(_host, _state);
    }

    public static TheoryData<LibraryPresetKind> ValueKinds => [LibraryPresetKind.Settings, LibraryPresetKind.Randomization];

    [Theory]
    [MemberData(nameof(ValueKinds))]
    public void Presets_AreAddedUpdatedRenamedReorderedAndDeleted_ApartFromTheOtherKinds_AndKeptAcrossARestart(LibraryPresetKind kind)
    {
        var other = kind == LibraryPresetKind.Settings ? LibraryPresetKind.Randomization : LibraryPresetKind.Settings;
        var untouched = Create(other, "Night", """{"z":1}""");
        var revision = _state.GetCurrentRevision();

        // Another kind's preset can have the name, and the same values can be in two presets.
        var night = Create(kind, " Night ", """{"a":1}""");
        var day = Create(kind, "Day", """{"a":1}""");
        var late = Create(kind, "Late", """{"a":3}""");
        AssertPresets(kind, (night, "Night", """{"a":1}"""), (day, "Day", """{"a":1}"""), (late, "Late", """{"a":3}"""));

        Assert.Equal(PresetWriteStatus.Done, _presets.UpdatePreset(day, Json("""{"b":{"c":null}}"""), "client").Status);
        Assert.Equal(PresetWriteStatus.Done, _presets.RenamePreset(late, "Evening", "client").Status);
        Assert.Equal(PresetWriteStatus.Done, _presets.ReorderPresets(kind, [late, night, day], "client").Status);
        Assert.Equal(PresetWriteStatus.Done, _presets.DeletePreset(night, "client").Status);
        AssertPresets(kind, (late, "Evening", """{"a":3}"""), (day, "Day", """{"b":{"c":null}}"""));

        Assert.Equal([night, day, late, day, late, null, night], PresetEvents(revision));
        AssertPresets(other, (untouched, "Night", """{"z":1}"""));
        Assert.Equal(["Night", "Clips"], _presets.GetPresets(LibraryPresetKind.Filter).Select(preset => preset.Name));
    }

    [Theory]
    [MemberData(nameof(ValueKinds))]
    public void Presets_RefuseAnotherOfTheirKindsName_AnEmptyOne_AndContentThatIsntAnObject(LibraryPresetKind kind)
    {
        var day = Create(kind, "Day", "{}");
        var revision = _state.GetCurrentRevision();

        AssertRefused(PresetWriteStatus.NameTaken, "Another preset is named \"Day\".", _presets.CreatePreset(kind, "DAY", Json("{}"), null));
        AssertRefused(PresetWriteStatus.NameMissing, "A preset needs a name.", _presets.RenamePreset(day, " ", null));
        foreach (var content in new[] { Json("[1]"), Json("null"), (JsonElement?)null })
        {
            const string error = "The preset's values aren't ones the server can read.";
            AssertRefused(PresetWriteStatus.ContentNotValid, error, _presets.CreatePreset(kind, "Other", content, null));
            AssertRefused(PresetWriteStatus.ContentNotValid, error, _presets.UpdatePreset(day, content, null));
        }

        // An order names every preset of its own kind, and no other.
        var filters = _presets.GetPresets(LibraryPresetKind.Filter).Select(preset => preset.Id).ToList();
        foreach (var order in new[] { filters, [day, .. filters], [] })
        {
            AssertRefused(PresetWriteStatus.OrderMismatch, "The presets changed since they were loaded.", _presets.ReorderPresets(kind, order, null));
        }

        AssertPresets(kind, (day, "Day", "{}"));
        Assert.Equal(revision, _state.GetCurrentRevision());
    }

    // Default holds the default values without being stored, so it is in no list and no write can name it. Applying it is
    // in LibraryProfileStateTests.
    [Theory]
    [MemberData(nameof(ValueKinds))]
    public void Default_IsNotAPreset_SoItCantBeUpdatedRenamedOrDeleted(LibraryPresetKind kind)
    {
        Assert.Empty(_presets.GetPresets(kind));
        foreach (var id in new[] { null, "", "default", "Default" })
        {
            AssertRefused(PresetWriteStatus.NotFound, "That preset no longer exists.", _presets.UpdatePreset(id, Json("{}"), null));
            AssertRefused(PresetWriteStatus.NotFound, "That preset no longer exists.", _presets.RenamePreset(id, "Mine", null));
            AssertRefused(PresetWriteStatus.NotFound, "That preset no longer exists.", _presets.DeletePreset(id, null));
        }
    }

    [Theory]
    [MemberData(nameof(ValueKinds))]
    public void Visibility_HidesAndShowsThem_AsItDoesFilterPresets(LibraryPresetKind kind)
    {
        var kids = AddProfile("Kids");
        var travel = AddProfile("Travel");
        var everywhere = Create(kind, "Everywhere", "{}");
        var kidsOnly = Create(kind, "Kids only", "{}");
        Assert.Equal(ProfileWriteStatus.Done, _profiles.SetVisibility([new(LibraryCatalogVisibilityKind.Preset, kidsOnly, false, [kids])], null).Status);
        Assert.Empty(Hidden(kids));
        Assert.Equal([kidsOnly], Hidden(travel));

        // A profile added later shows what new profiles do.
        var later = AddProfile("Later");
        Assert.Equal([kidsOnly], Hidden(later));

        Assert.Equal(ProfileWriteStatus.Done, _profiles.SetVisibility([new(LibraryCatalogVisibilityKind.Preset, kidsOnly, true, [travel])], null).Status);
        Assert.Equal([kidsOnly], Hidden(kids));
        Assert.Empty(Hidden(travel));
        Assert.Equal([kidsOnly], Hidden(later));

        var update = new ProfileUpdate { Hidden = new ProfileHiddenLists { PresetIds = [everywhere] } };
        Assert.Equal(ProfileWriteStatus.Done, _profiles.UpdateProfile(kids, update, null).Status);
        Assert.Equal([everywhere], Hidden(kids));

        Assert.Equal(PresetWriteStatus.Done, _presets.DeletePreset(everywhere, null).Status);
        Assert.Empty(Hidden(kids));
    }

    // A tag's merge or delete rewrites only filters, so values that happen to look like one stay as they are.
    [Theory]
    [MemberData(nameof(ValueKinds))]
    public void TagMergesAndDeletes_LeaveTheirValuesAlone(LibraryPresetKind kind)
    {
        var session = _host.Session;
        var tagIds = session.TagIds(["Ann", "Bob"]);
        var values = $$"""{"includedTagIds":["{{tagIds[0]}}"],"excludedTagIds":["{{tagIds[1]}}"]}""";
        var preset = Create(kind, "Night", values);

        Assert.True(session.UpdateTag(tagIds[0], "Bob", categoryId: null, out _));
        Assert.True(session.DeleteTag(tagIds[1]));

        Assert.Equal(values, session.ReadPresets().Single(stored => stored.Id == preset).ContentJson);
    }

    public void Dispose()
    {
        if (Directory.Exists(_tempDir))
        {
            Directory.Delete(_tempDir, recursive: true);
        }
    }

    private string Create(LibraryPresetKind kind, string name, string content)
    {
        var created = _presets.CreatePreset(kind, name, Json(content), "client");
        Assert.Equal((PresetWriteStatus.Done, kind), (created.Status, created.Preset!.Kind));
        return created.PresetId!;
    }

    private string AddProfile(string name) => _profiles.CreateProfile(name, "#3e7bfa", followsAllSources: true, null, null).Profile!.Id;

    private List<string> Hidden(string profileId) => _profiles.GetProfiles().Single(profile => profile.Id == profileId).HiddenPresetIds;

    /// <summary>Checks one kind's presets, in order, here and as a server started again on the same catalog reads them.</summary>
    private void AssertPresets(LibraryPresetKind kind, params (string Id, string Name, string Content)[] expected)
    {
        foreach (var presets in new[] { _presets, new LibraryPresetService(new ServerStateService(), CatalogOpen.Host(_tempDir)) })
        {
            Assert.Equal(expected, presets.GetPresets(kind).Select(preset => (preset.Id, preset.Name, preset.Content.GetRawText())));
        }
    }

    private static void AssertRefused(PresetWriteStatus status, string error, PresetWriteResult result) =>
        Assert.Equal((status, error), (result.Status, result.Error));

    private List<string?> PresetEvents(long afterRevision)
    {
        return _state.GetReplayAfter(afterRevision).Events
            .Where(envelope => envelope.EventType == "presetCatalogChanged")
            .Select(envelope => ((PresetCatalogChangedPayload)envelope.Payload).PresetId)
            .ToList();
    }

    private static JsonElement Json(string json)
    {
        using var document = JsonDocument.Parse(json);
        return document.RootElement.Clone();
    }
}
