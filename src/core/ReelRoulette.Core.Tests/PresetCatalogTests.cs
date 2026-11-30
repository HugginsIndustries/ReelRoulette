using System.Text.Json;
using ReelRoulette.Core.Library;
using ReelRoulette.Server.Contracts;
using ReelRoulette.Server.Services;
using Xunit;

namespace ReelRoulette.Core.Tests;

/// <summary>
/// The server's per-preset writes: each changes only the preset it names, keeps every preset's id, publishes
/// <c>presetCatalogChanged</c>, and lands in the catalog. No preset may hold the default filter, another preset's
/// filter, or another preset's name.
/// </summary>
public sealed class PresetCatalogTests : IDisposable
{
    private const string NightFilter = """{"favoritesMode":"only"}""";
    private const string ClipsFilter = """{"mediaTypeFilter":1,"maxDuration":"00:02:00"}""";
    private const string AnnFilter = """{"selectedTags":["Ann","Bob"]}""";

    private readonly string _tempDir = Path.Combine(Path.GetTempPath(), "reelroulette-preset-catalog-tests", Guid.NewGuid().ToString("N"));
    private readonly ServerStateService _state = new();

    [Fact]
    public void CreatePreset_AddsItLast_WithItsOwnId_AndPublishesTheChange()
    {
        var presets = SeededPresets(out var ids);
        var revision = _state.GetCurrentRevision();

        var created = presets.CreatePreset(LibraryPresetKind.Filter, "  Photos  ", Filter("""{"mediaTypeFilter":2}"""), "client-1");

        Assert.Equal(PresetWriteStatus.Done, created.Status);
        Assert.False(string.IsNullOrEmpty(created.PresetId));
        Assert.DoesNotContain(created.PresetId, ids);
        Assert.Equal(
            Describe([.. ids.Select((id, index) => (id, Names[index], Filters[index])), (created.PresetId!, "Photos", """{"mediaTypeFilter":2}""")]),
            Describe(presets));
        Assert.Equal([(created.PresetId, "client-1")], PresetEvents(revision));
        Assert.Equal(Describe(presets), Describe(Restarted()));
    }

    [Fact]
    public void UpdatePreset_ChangesOnlyThatPresetsFilter()
    {
        var presets = SeededPresets(out var ids);
        var revision = _state.GetCurrentRevision();

        var updated = presets.UpdatePreset(ids[1], Filter("""{"mediaTypeFilter":1}"""), "client-1");

        Assert.Equal(PresetWriteStatus.Done, updated.Status);
        Assert.Equal(
            Describe([(ids[0], "Night", NightFilter), (ids[1], "Clips", """{"mediaTypeFilter":1}"""), (ids[2], "Ann", AnnFilter)]),
            Describe(presets));
        Assert.Equal([(ids[1], "client-1")], PresetEvents(revision));
        Assert.Equal(Describe(presets), Describe(Restarted()));
    }

    [Fact]
    public void UpdatePreset_TakesThePresetsOwnFilter()
    {
        var presets = SeededPresets(out var ids);

        // The same tags in another case and order are the same filter.
        var updated = presets.UpdatePreset(ids[2], Filter("""{"selectedTags":["bob","ann"]}"""), null);

        Assert.Equal(PresetWriteStatus.Done, updated.Status);
    }

    [Fact]
    public void RenamePreset_ChangesOnlyItsName_KeepingItsId()
    {
        var presets = SeededPresets(out var ids);
        var revision = _state.GetCurrentRevision();

        Assert.Equal(PresetWriteStatus.Done, presets.RenamePreset(ids[0], " Late ", "client-1").Status);
        // A preset may take its own name in another case.
        Assert.Equal(PresetWriteStatus.Done, presets.RenamePreset(ids[1], "CLIPS", "client-2").Status);

        Assert.Equal(
            Describe([(ids[0], "Late", NightFilter), (ids[1], "CLIPS", ClipsFilter), (ids[2], "Ann", AnnFilter)]),
            Describe(presets));
        Assert.Equal([(ids[0], "client-1"), (ids[1], "client-2")], PresetEvents(revision));
        Assert.Equal(Describe(presets), Describe(Restarted()));
    }

    [Fact]
    public void ReorderPresets_ChangesOnlyTheOrder()
    {
        var presets = SeededPresets(out var ids);
        var revision = _state.GetCurrentRevision();

        var reordered = presets.ReorderPresets(LibraryPresetKind.Filter, [ids[2], ids[0], ids[1]], "client-1");

        Assert.Equal(PresetWriteStatus.Done, reordered.Status);
        Assert.Equal(
            Describe([(ids[2], "Ann", AnnFilter), (ids[0], "Night", NightFilter), (ids[1], "Clips", ClipsFilter)]),
            Describe(presets));
        Assert.Equal([((string?)null, "client-1")], PresetEvents(revision));
        Assert.Equal(Describe(presets), Describe(Restarted()));
    }

    [Fact]
    public void ReorderPresets_RefusesAnOrderThatDoesNotNameEveryPresetOnce()
    {
        var presets = SeededPresets(out var ids);
        var before = Describe(presets);
        var revision = _state.GetCurrentRevision();

        foreach (var order in new[] { [ids[1], ids[0]], [ids[0], ids[1], ids[2], "other"], [ids[0], ids[0], ids[1]], new List<string>() })
        {
            Assert.Equal(PresetWriteStatus.OrderMismatch, presets.ReorderPresets(LibraryPresetKind.Filter, order, null).Status);
        }

        Assert.Equal(PresetWriteStatus.OrderMismatch, presets.ReorderPresets(LibraryPresetKind.Filter, null, null).Status);
        AssertUnchanged(presets, before, revision);
    }

    [Fact]
    public void DeletePreset_RemovesOnlyThatPreset()
    {
        var presets = SeededPresets(out var ids);
        var revision = _state.GetCurrentRevision();

        Assert.Equal(PresetWriteStatus.Done, presets.DeletePreset(ids[1], "client-1").Status);

        Assert.Equal(Describe([(ids[0], "Night", NightFilter), (ids[2], "Ann", AnnFilter)]), Describe(presets));
        Assert.Equal([(ids[1], "client-1")], PresetEvents(revision));
        Assert.Equal(Describe(presets), Describe(Restarted()));

        // A preset created after a delete still goes last.
        var created = presets.CreatePreset(LibraryPresetKind.Filter, "Photos", Filter("""{"mediaTypeFilter":2}"""), null);
        Assert.Equal(["Night", "Ann", "Photos"], Restarted().GetPresets(LibraryPresetKind.Filter).Select(preset => preset.Name));
        Assert.Equal(created.PresetId, presets.GetPresets(LibraryPresetKind.Filter)[^1].Id);
    }

    [Fact]
    public void WritesToAPresetThatIsNotThere_AreRefused()
    {
        var presets = SeededPresets(out _);
        var before = Describe(presets);
        var revision = _state.GetCurrentRevision();

        foreach (var id in new[] { "missing", "", null })
        {
            Assert.Equal(PresetWriteStatus.NotFound, presets.UpdatePreset(id, Filter("""{"mediaTypeFilter":2}"""), null).Status);
            Assert.Equal(PresetWriteStatus.NotFound, presets.RenamePreset(id, "Other", null).Status);
            Assert.Equal(PresetWriteStatus.NotFound, presets.DeletePreset(id, null).Status);
        }

        AssertUnchanged(presets, before, revision);
    }

    // The catalog lacks a preset the server holds, as a failed catalog write the server logged and went on from leaves
    // it. A write to that preset changes no catalog row, so it is reported as not saved, warned of in last.log, and
    // changes nothing, rather than being lost at the next restart.
    [Fact]
    public void WritesTheCatalogDoesNotTake_AreNotSaved_AndChangeNothing()
    {
        var log = new ServerLogService(_tempDir);
        var presets = SeededPresets(out var ids, log);
        Assert.True(CatalogOpen.Host(_tempDir).Session.DeletePreset(ids[1]));
        var before = Describe(presets);
        var revision = _state.GetCurrentRevision();

        PresetWriteResult[] results =
        [
            presets.UpdatePreset(ids[1], Filter("""{"mediaTypeFilter":2}"""), null),
            presets.RenamePreset(ids[1], "Other", null),
            presets.ReorderPresets(LibraryPresetKind.Filter, [ids[2], ids[1], ids[0]], null),
            presets.DeletePreset(ids[1], null)
        ];

        Assert.All(results, result => Assert.Equal(PresetWriteStatus.NotSaved, result.Status));
        Assert.Equal(before, Describe(presets));
        Assert.Empty(PresetEvents(revision));
        var warnings = Warnings();
        Assert.Equal(4, warnings.Count);
        Assert.All(warnings, line => Assert.Contains("was not saved", line, StringComparison.Ordinal));
    }

    [Fact]
    public void CreateAndUpdate_RefuseTheDefaultFilter()
    {
        var presets = SeededPresets(out var ids);
        var before = Describe(presets);
        var revision = _state.GetCurrentRevision();

        // A missing filter state and null are the default filter, and so is one whose only entry is a category's AND mode.
        JsonElement?[] defaults =
        [
            null,
            Filter("null"),
            Filter("{}"),
            Filter("""{"favoritesMode":"off","blacklistedMode":"excluded","globalMatchMode":true}"""),
            Filter("""{"categoryLocalMatchModes":{"people":0}}""")
        ];
        foreach (var filter in defaults)
        {
            Assert.Equal(PresetWriteStatus.DefaultFilter, presets.CreatePreset(LibraryPresetKind.Filter, "Everything", filter, null).Status);
            Assert.Equal(PresetWriteStatus.DefaultFilter, presets.UpdatePreset(ids[0], filter, null).Status);
        }

        AssertUnchanged(presets, before, revision);
    }

    [Fact]
    public void CreateAndUpdate_RefuseAnotherPresetsFilter_NamingThatPreset()
    {
        var presets = SeededPresets(out var ids);
        var before = Describe(presets);
        var revision = _state.GetCurrentRevision();

        // The same tags in another case and order, with a leftover AND mode, are Ann's filter.
        var annAgain = Filter("""{"selectedTags":["bob","ANN"],"categoryLocalMatchModes":{"people":0},"globalMatchMode":null}""");
        var created = presets.CreatePreset(LibraryPresetKind.Filter, "Ann again", annAgain, null);
        var updated = presets.UpdatePreset(ids[0], annAgain, null);

        foreach (var refused in new[] { created, updated })
        {
            Assert.Equal(PresetWriteStatus.FilterTaken, refused.Status);
            Assert.Equal("Preset \"Ann\" already has this filter.", refused.Error);
        }

        AssertUnchanged(presets, before, revision);
    }

    [Fact]
    public void CreateAndRename_RefuseAnotherPresetsName_IgnoringCase()
    {
        var presets = SeededPresets(out var ids);
        var before = Describe(presets);
        var revision = _state.GetCurrentRevision();

        var created = presets.CreatePreset(LibraryPresetKind.Filter, " night ", Filter("""{"mediaTypeFilter":2}"""), null);
        var renamed = presets.RenamePreset(ids[1], "NIGHT", null);
        foreach (var refused in new[] { created, renamed })
        {
            Assert.Equal(PresetWriteStatus.NameTaken, refused.Status);
            Assert.Equal("Another preset is named \"Night\".", refused.Error);
        }

        foreach (var name in new[] { null, "", "   " })
        {
            Assert.Equal(PresetWriteStatus.NameMissing, presets.CreatePreset(LibraryPresetKind.Filter, name, Filter("""{"mediaTypeFilter":2}"""), null).Status);
            Assert.Equal(PresetWriteStatus.NameMissing, presets.RenamePreset(ids[1], name, null).Status);
        }

        AssertUnchanged(presets, before, revision);
    }

    [Fact]
    public void Create_RefusesAFilterStateThatIsNotAnObject()
    {
        var presets = SeededPresets(out _);
        var before = Describe(presets);
        var revision = _state.GetCurrentRevision();

        Assert.Equal(PresetWriteStatus.ContentNotValid, presets.CreatePreset(LibraryPresetKind.Filter, "List", Filter("[1]"), null).Status);

        AssertUnchanged(presets, before, revision);
    }

    // A tag rename onto another tag's name, or a tag delete, can leave presets with one filter, or with the default
    // filter. Neither is refused, and each preset keeps its id. The tag routes publish the tag catalog's change, so
    // these publish no preset change.
    [Fact]
    public void TagRenameAndDelete_LeavingPresetsWithOneFilterOrTheDefaultFilter_StillLand()
    {
        CatalogSeed.Write(
            _tempDir,
            presets: [new SeedPreset("Bob", """{"selectedTags":["Bob"]}"""), new SeedPreset("Robert", """{"selectedTags":["Robert"]}""")]);
        var presets = Restarted();
        var ids = presets.GetPresets(LibraryPresetKind.Filter).Select(preset => preset.Id).ToList();
        var revision = _state.GetCurrentRevision();

        Assert.True(presets.RenameTag("bob", "Robert"));
        Assert.Equal(
            Describe([(ids[0], "Bob", """{"selectedTags":["Robert"]}"""), (ids[1], "Robert", """{"selectedTags":["Robert"]}""")]),
            Describe(presets));
        Assert.Equal(Describe(presets), Describe(Restarted()));

        Assert.True(presets.RemoveTag("robert"));
        Assert.Equal(
            Describe([(ids[0], "Bob", """{"selectedTags":[]}"""), (ids[1], "Robert", """{"selectedTags":[]}""")]),
            Describe(presets));
        Assert.Equal(Describe(presets), Describe(Restarted()));
        Assert.Empty(PresetEvents(revision));
    }

    [Fact]
    public void TagRenameAndDelete_ChangeTheIncludedAndExcludedTags()
    {
        CatalogSeed.Write(_tempDir, presets: [new SeedPreset("Ann", """{"selectedTags":["Ann"],"excludedTags":["ann","Bob"]}""")]);
        var presets = Restarted();
        var id = Assert.Single(presets.GetPresets(LibraryPresetKind.Filter)).Id;

        Assert.True(presets.RenameTag("ann", "Anne"));
        Assert.Equal(Describe([(id, "Ann", """{"selectedTags":["Anne"],"excludedTags":["Anne","Bob"]}""")]), Describe(Restarted()));

        Assert.True(presets.RemoveTag("Anne"));
        Assert.Equal(Describe([(id, "Ann", """{"selectedTags":[],"excludedTags":["Bob"]}""")]), Describe(Restarted()));
    }

    // Another write holds the catalog past the preset write's busy timeout, so the catalog keeps the presets it had. The
    // server still changes the presets it holds, as the tag rename and delete landed, and last.log says each wasn't saved.
    [Fact]
    public void TagRenameAndDelete_WhosePresetWriteFails_WriteALastLogWarning()
    {
        var log = new ServerLogService(_tempDir);
        var presets = SeededPresets(out var ids, log);
        var before = Describe(presets);

        using (CatalogSeed.HoldWriteLock(Path.Combine(_tempDir, LibraryCatalogStore.DatabaseFileName)))
        {
            Assert.True(presets.RenameTag("ann", "Anne"));
            Assert.True(presets.RemoveTag("Bob"));
        }

        Assert.Equal(
            Describe([(ids[0], "Night", NightFilter), (ids[1], "Clips", ClipsFilter), (ids[2], "Ann", """{"selectedTags":["Anne"]}""")]),
            Describe(presets));
        Assert.Equal(before, Describe(Restarted()));
        var warnings = Warnings();
        Assert.Equal(2, warnings.Count);
        Assert.Contains("Preset filters changed by a tag rename were not saved", warnings[0], StringComparison.Ordinal);
        Assert.Contains("Preset filters changed by a tag delete were not saved", warnings[1], StringComparison.Ordinal);
    }

    public void Dispose()
    {
        if (Directory.Exists(_tempDir))
        {
            Directory.Delete(_tempDir, recursive: true);
        }
    }

    private static readonly string[] Names = ["Night", "Clips", "Ann"];

    private static readonly string[] Filters = [NightFilter, ClipsFilter, AnnFilter];

    /// <summary>A server with a catalog holding Night, Clips, and Ann, in that order, and their ids.</summary>
    private LibraryPresetService SeededPresets(out List<string> ids, ServerLogService? log = null)
    {
        CatalogSeed.Write(_tempDir, presets: Names.Select((name, index) => new SeedPreset(name, Filters[index])));
        var presets = Restarted(log);
        ids = presets.GetPresets(LibraryPresetKind.Filter).Select(preset => preset.Id).ToList();
        Assert.Equal(3, ids.Distinct(StringComparer.Ordinal).Count());
        return presets;
    }

    /// <summary>The presets as a server started again on the same catalog reads them from it.</summary>
    private LibraryPresetService Restarted(ServerLogService? log = null)
    {
        return new LibraryPresetService(_state, CatalogOpen.Host(_tempDir), log);
    }

    private static JsonElement Filter(string json)
    {
        using var document = JsonDocument.Parse(json);
        return document.RootElement.Clone();
    }

    private static List<string> Describe(LibraryPresetService presets)
    {
        return Describe(presets.GetPresets(LibraryPresetKind.Filter).Select(preset => (preset.Id, preset.Name, preset.Content.GetRawText())));
    }

    private static List<string> Describe(IEnumerable<(string Id, string Name, string FilterState)> presets)
    {
        return presets.Select(preset => $"{preset.Id} {preset.Name} {Compact(preset.FilterState)}").ToList();
    }

    private static string Compact(string json)
    {
        using var document = JsonDocument.Parse(json);
        return JsonSerializer.Serialize(document.RootElement);
    }

    private List<(string? PresetId, string? ClientId)> PresetEvents(long afterRevision)
    {
        return _state.GetReplayAfter(afterRevision).Events
            .Where(envelope => envelope.EventType == "presetCatalogChanged")
            .Select(envelope => (PresetCatalogChangedPayload)envelope.Payload)
            .Select(payload => (payload.PresetId, payload.ClientId))
            .ToList();
    }

    private List<string> Warnings()
    {
        return File.ReadLines(Path.Combine(_tempDir, "last.log")).Where(line => line.Contains("[warn]", StringComparison.Ordinal)).ToList();
    }

    private void AssertUnchanged(LibraryPresetService presets, List<string> before, long revision)
    {
        Assert.Equal(before, Describe(presets));
        Assert.Equal(before, Describe(Restarted()));
        Assert.Empty(PresetEvents(revision));
    }
}
