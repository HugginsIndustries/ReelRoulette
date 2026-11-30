using System.Text.Json;
using Microsoft.AspNetCore.Http;
using ReelRoulette.Core.Library;
using ReelRoulette.Server.Contracts;
using ReelRoulette.Server.Hosting;
using ReelRoulette.Server.Services;
using Xunit;

namespace ReelRoulette.Core.Tests;

/// <summary>
/// The per-preset routes: each answers a write with the preset as written, a refusal with its status and the server's
/// reason, and a write the catalog doesn't take with 500. Their bodies and the preset event match openapi.yaml.
/// </summary>
public sealed class PresetRouteTests : IDisposable
{
    private const string AnnFilter = """{"selectedTags":["Ann","Bob"]}""";

    private readonly string _tempDir = Path.Combine(Path.GetTempPath(), "reelroulette-preset-route-tests", Guid.NewGuid().ToString("N"));
    private readonly ServerStateService _state = new();

    [Fact]
    public void PresetRoutes_AnswerWithThePresetAsWritten_AndTheirBodiesAndEventsMatchTheSpec()
    {
        var presets = SeededPresets(out var ids);
        var revision = _state.GetCurrentRevision();
        var create = Request<AddPresetRequest>("""{"kind":"filter","name":" Photos ","filterState":{"mediaTypeFilter":2},"clientId":"client-1"}""");
        var update = Request<UpdatePresetRequest>("""{"filterState":{"mediaTypeFilter":1},"clientId":"client-1"}""");
        var rename = Request<RenamePresetRequest>("""{"name":"Late","clientId":"client-1"}""");
        var delete = Request<DeletePresetRequest>("""{"clientId":"client-1"}""");
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(create), "AddPresetRequest");
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(update), "UpdatePresetRequest");
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(rename), "RenamePresetRequest");
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(delete), "DeletePresetRequest");

        var created = Written(ServerHostComposition.AddPreset(create, presets, Profiles()));
        Assert.DoesNotContain(created.Id, ids);
        Assert.Equal(("Photos", """{"mediaTypeFilter":2}"""), (created.Name, Compact(created.FilterState)));
        var updated = Written(ServerHostComposition.UpdatePreset(ids[1], update, presets, Profiles()));
        Assert.Equal((ids[1], "Clips", """{"mediaTypeFilter":1}"""), (updated.Id, updated.Name, Compact(updated.FilterState)));
        var renamed = Written(ServerHostComposition.RenamePreset(ids[0], rename, presets));
        Assert.Equal((ids[0], "Late", """{"favoritesMode":"only"}"""), (renamed.Id, renamed.Name, Compact(renamed.FilterState)));

        var reorder = Request<ReorderPresetsRequest>(
            JsonSerializer.Serialize(new { kind = "filter", presetIds = new[] { created.Id, ids[2], ids[1], ids[0] }, clientId = "client-2" }));
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(reorder), "ReorderPresetsRequest");
        Assert.Equal(StatusCodes.Status200OK, Status(ServerHostComposition.ReorderPresets(reorder, presets)));
        Assert.Equal(StatusCodes.Status200OK, Status(ServerHostComposition.DeletePreset(ids[2], delete, presets, Profiles())));
        // A delete may send no body, and names no client.
        Assert.Equal(StatusCodes.Status200OK, Status(ServerHostComposition.DeletePreset(created.Id, null, presets, Profiles())));

        Assert.Equal([ids[1], ids[0]], presets.GetPresets(LibraryPresetKind.Filter).Select(preset => preset.Id));
        var events = PresetEvents(revision);
        Assert.Equal(
            [(created.Id, "client-1"), (ids[1], "client-1"), (ids[0], "client-1"), (null, "client-2"), (ids[2], "client-1"), (created.Id, null)],
            events.Select(payload => (payload.PresetId, payload.ClientId)));
        Assert.All(events, payload => OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(payload), "PresetCatalogChangedPayload"));
    }

    [Theory]
    [InlineData("settings")]
    [InlineData("randomization")]
    public void PresetRoutes_TakeSettingsAndRandomizationPresets_WhichHoldValuesAndNoFilter(string kind)
    {
        var presets = SeededPresets(out var filterIds);
        AddPresetRequest Add(string name, string values) => Request<AddPresetRequest>(
            $$$"""{"kind":"{{{kind}}}","name":"{{{name}}}","values":{{{values}}},"filterState":{"onlyUnrated":true}}""");
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(Add("Night", "{}")), "AddPresetRequest");

        var night = Written(ServerHostComposition.AddPreset(Add("Night", """{"a":1}"""), presets, Profiles()));
        var day = Written(ServerHostComposition.AddPreset(Add("Day", """{"a":2}"""), presets, Profiles()));
        var updated = Written(ServerHostComposition.UpdatePreset(
            day.Id,
            Request<UpdatePresetRequest>("""{"values":{"b":3},"filterState":{"onlyUnrated":true},"profileId":"gone"}"""),
            presets,
            Profiles()));
        Assert.Equal((kind, "Day", "null", """{"b":3}"""), (updated.Kind, updated.Name, Compact(updated.FilterState), Compact(updated.Values)));
        Assert.Equal((400, "The preset's values aren't ones the server can read."), Refusal(Update(presets, day.Id, """{"onlyUnrated":true}""")));
        var reorder = Request<ReorderPresetsRequest>(JsonSerializer.Serialize(new { kind, presetIds = new[] { day.Id, night.Id } }));
        Assert.Equal(StatusCodes.Status200OK, Status(ServerHostComposition.ReorderPresets(reorder, presets)));

        // The list has every kind's, each kind's in its own order, and a filter preset has no values.
        var listed = Assert.IsType<List<PresetResponse>>(Assert.IsAssignableFrom<IValueHttpResult>(ServerHostComposition.GetPresets(presets)).Value);
        Assert.Equal([day.Id, night.Id], listed.Where(preset => preset.Kind == kind).Select(preset => preset.Id));
        var filters = listed.Where(preset => preset.Kind == "filter").ToList();
        Assert.Equal(filterIds, filters.Select(preset => preset.Id));
        Assert.Equal(("null", AnnFilter), (Compact(filters[^1].Values), Compact(filters[^1].FilterState)));
        Assert.Equal(5, listed.Count);
    }

    [Theory]
    [InlineData("\"tags\"")]
    [InlineData("\"Filter\"")]
    [InlineData("null")]
    public void AddAndReorder_RefuseAKindThatIsntOne(string kind)
    {
        var presets = SeededPresets(out var ids);
        var add = Request<AddPresetRequest>($$$"""{"kind":{{{kind}}},"name":"Other","filterState":{"onlyUnrated":true},"values":{}}""");
        var reorder = Request<ReorderPresetsRequest>($$"""{"kind":{{kind}},"presetIds":{{JsonSerializer.Serialize(ids)}}}""");

        Assert.Equal((400, "kind must be filter, settings, or randomization"), Refusal(ServerHostComposition.AddPreset(add, presets, Profiles())));
        Assert.Equal((400, "kind must be filter, settings, or randomization"), Refusal(ServerHostComposition.ReorderPresets(reorder, presets)));
        Assert.Equal(3, presets.GetPresets().Count);
    }

    // The spec's kinds are the server's, so the generated WebUI types offer no other.
    [Fact]
    public void PresetKinds_InTheSpec_AreTheServers()
    {
        Assert.Equal(Enum.GetValues<LibraryPresetKind>().Select(kind => kind.Name()), OpenApiSpec.ReadSchemaEnum("PresetKind"));
        Assert.Equal(["settings", "randomization"], OpenApiSpec.ReadSchemaEnum("ProfileValuesKind"));
        Assert.All(Enum.GetValues<LibraryPresetKind>(), kind => Assert.Equal(kind, LibraryPresetKinds.Parse(kind.Name())));
    }

    [Fact]
    public void PresetRoutes_AnswerARefusalWithItsStatusAndTheServersReason()
    {
        var presets = SeededPresets(out var ids);
        var before = Describe(presets);
        var revision = _state.GetCurrentRevision();

        // The default filter is 400, and another preset's filter 409, naming that preset.
        Assert.Equal((400, "A preset can't hold the default filter."), Refusal(Create(presets, "Everything", "{}")));
        Assert.Equal((400, "A preset can't hold the default filter."), Refusal(Update(presets, ids[0], "{}")));
        Assert.Equal((409, "Preset \"Ann\" already has this filter."), Refusal(Create(presets, "Ann again", AnnFilter)));
        Assert.Equal((409, "Preset \"Ann\" already has this filter."), Refusal(Update(presets, ids[0], AnnFilter)));

        // Another preset's name, ignoring case, is 409, and an empty name 400.
        Assert.Equal((409, "Another preset is named \"Night\"."), Refusal(Create(presets, "night", """{"mediaTypeFilter":2}""")));
        Assert.Equal((409, "Another preset is named \"Night\"."), Refusal(Rename(presets, ids[1], "NIGHT")));
        Assert.Equal((400, "A preset needs a name."), Refusal(Create(presets, " ", """{"mediaTypeFilter":2}""")));
        Assert.Equal((400, "A preset needs a name."), Refusal(Rename(presets, ids[1], " ")));

        // A filter state that isn't an object is 400.
        Assert.Equal((400, "filterState must be an object"), Refusal(Create(presets, "List", "[1]")));

        // An id no preset has is 404, and a preset's name is not its id.
        IResult[] unknown =
        [
            Update(presets, "Night", """{"mediaTypeFilter":2}"""),
            Rename(presets, "Night", "Other"),
            ServerHostComposition.DeletePreset("Night", null, presets, Profiles())
        ];
        Assert.All(unknown, result => Assert.Equal((404, "That preset no longer exists."), Refusal(result)));

        // An order that doesn't name every preset once is 409.
        Assert.Equal((409, "The presets changed since they were loaded."), Refusal(Reorder(presets, ids[0], ids[1])));
        Assert.Equal((409, "The presets changed since they were loaded."), Refusal(Reorder(presets, ids[0], ids[1], ids[1])));

        Assert.Equal(before, Describe(presets));
        Assert.Empty(PresetEvents(revision));
    }

    // The catalog lacks a preset the server holds, as a failed catalog write the server logged and went on from leaves
    // it, so a write to that preset changes no catalog row.
    [Fact]
    public void UpdateRenameReorderAndDelete_Answer500WithTheServersReason_ForAWriteTheCatalogDoesNotTake()
    {
        var log = new ServerLogService(_tempDir);
        var presets = SeededPresets(out var ids, log);
        Assert.True(CatalogOpen.Host(_tempDir).Session.DeletePreset(ids[1]));
        var before = Describe(presets);
        var revision = _state.GetCurrentRevision();

        IResult[] results =
        [
            Update(presets, ids[1], """{"mediaTypeFilter":2}"""),
            Rename(presets, ids[1], "Other"),
            Reorder(presets, ids[2], ids[1], ids[0]),
            ServerHostComposition.DeletePreset(ids[1], null, presets, Profiles())
        ];

        Assert.All(results, result => Assert.Equal((500, "The server couldn't write to the library."), Refusal(result)));
        Assert.Equal(before, Describe(presets));
        Assert.Empty(PresetEvents(revision));
        Assert.Equal(4, Warnings().Count);
    }

    // Another write holds the catalog past the preset write's busy timeout, so the write throws. Create goes through the
    // same path as the other writes, so it and one of them stand for all five.
    [Fact]
    public void CreateAndUpdate_Answer500WithTheServersReason_WhenTheCatalogWriteThrows()
    {
        var log = new ServerLogService(_tempDir);
        var presets = SeededPresets(out var ids, log);
        var before = Describe(presets);
        var revision = _state.GetCurrentRevision();

        IResult[] results;
        using (CatalogSeed.HoldWriteLock(Path.Combine(_tempDir, LibraryCatalogStore.DatabaseFileName)))
        {
            results =
            [
                Create(presets, "Photos", """{"mediaTypeFilter":2}"""),
                Update(presets, ids[1], """{"mediaTypeFilter":2}""")
            ];
        }

        Assert.All(results, result => Assert.Equal((500, "The server couldn't write to the library."), Refusal(result)));
        Assert.Equal(before, Describe(presets));
        Assert.Equal(before, Describe(Restarted()));
        Assert.Empty(PresetEvents(revision));
        var warnings = Warnings();
        Assert.Equal(2, warnings.Count);
        Assert.All(warnings, line => Assert.Contains("was not saved: SQLite Error 5", line, StringComparison.Ordinal));
    }

    public void Dispose()
    {
        if (Directory.Exists(_tempDir))
        {
            Directory.Delete(_tempDir, recursive: true);
        }
    }

    /// <summary>A server with a catalog holding Night, Clips, and Ann, in that order, and their ids.</summary>
    private LibraryPresetService SeededPresets(out List<string> ids, ServerLogService? log = null)
    {
        CatalogSeed.Write(
            _tempDir,
            presets:
            [
                new SeedPreset("Night", """{"favoritesMode":"only"}"""),
                new SeedPreset("Clips", """{"mediaTypeFilter":1,"maxDuration":"00:02:00"}"""),
                new SeedPreset("Ann", AnnFilter)
            ]);
        var presets = Restarted(log);
        ids = presets.GetPresets(LibraryPresetKind.Filter).Select(preset => preset.Id).ToList();
        return presets;
    }

    private LibraryPresetService Restarted(ServerLogService? log = null)
    {
        return new LibraryPresetService(_state, CatalogOpen.Host(_tempDir), log);
    }

    private LibraryProfileService Profiles() => new(CatalogOpen.Host(_tempDir), _state);

    private IResult Create(LibraryPresetService presets, string name, string filterState)
    {
        return ServerHostComposition.AddPreset(
            Request<AddPresetRequest>(JsonSerializer.Serialize(new { kind = "filter", name, filterState = JsonSerializer.Deserialize<JsonElement>(filterState) })),
            presets,
            Profiles());
    }

    private IResult Update(LibraryPresetService presets, string presetId, string filterState)
    {
        return ServerHostComposition.UpdatePreset(
            presetId,
            Request<UpdatePresetRequest>(JsonSerializer.Serialize(new { filterState = JsonSerializer.Deserialize<JsonElement>(filterState) })),
            presets,
            Profiles());
    }

    private static IResult Rename(LibraryPresetService presets, string presetId, string name)
    {
        return ServerHostComposition.RenamePreset(presetId, new RenamePresetRequest { Name = name }, presets);
    }

    private static IResult Reorder(LibraryPresetService presets, params string[] presetIds)
    {
        return ServerHostComposition.ReorderPresets(new ReorderPresetsRequest { Kind = "filter", PresetIds = [.. presetIds] }, presets);
    }

    /// <summary>The preset a write answered with, checked against the spec's PresetResponse.</summary>
    private static PresetResponse Written(IResult result)
    {
        Assert.Equal(StatusCodes.Status200OK, Status(result));
        var preset = Assert.IsType<PresetResponse>(Assert.IsAssignableFrom<IValueHttpResult>(result).Value);
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(preset), "PresetResponse");
        return preset;
    }

    private static int? Status(IResult result)
    {
        return Assert.IsAssignableFrom<IStatusCodeHttpResult>(result).StatusCode;
    }

    private static (int? Status, string? Error) Refusal(IResult result)
    {
        return (Status(result), OpenApiSpec.ErrorReason(result));
    }

    private static T Request<T>(string json)
    {
        return JsonSerializer.Deserialize<T>(json, OpenApiSpec.ServerJsonOptions)!;
    }

    private static string Compact(JsonElement? json)
    {
        return json == null ? "null" : JsonSerializer.Serialize(json.Value);
    }

    private static List<string> Describe(LibraryPresetService presets)
    {
        return presets.GetPresets(LibraryPresetKind.Filter).Select(preset => $"{preset.Id} {preset.Name} {Compact(preset.Content)}").ToList();
    }

    private List<PresetCatalogChangedPayload> PresetEvents(long afterRevision)
    {
        return _state.GetReplayAfter(afterRevision).Events
            .Where(envelope => envelope.EventType == "presetCatalogChanged")
            .Select(envelope => (PresetCatalogChangedPayload)envelope.Payload)
            .ToList();
    }

    private List<string> Warnings()
    {
        return File.ReadLines(Path.Combine(_tempDir, "last.log")).Where(line => line.Contains("[warn]", StringComparison.Ordinal)).ToList();
    }
}
