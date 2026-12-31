using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Data.Sqlite;
using ReelRoulette.Core.Library;
using ReelRoulette.Server.Contracts;
using ReelRoulette.Server.Hosting;
using ReelRoulette.Server.Services;
using Xunit;

namespace ReelRoulette.Core.Tests;

/// <summary>
/// The catalog holds tags by id, so a rename or a move changes only the tag, while a delete and a merge change what
/// holds the tag (items, visibility, and stored filters) in one transaction, and a category's delete clears its id from
/// stored filters and randomization settings. A name is unique within its category, so a tag merges only into one of
/// its name in the category it ends in, as a category delete's tags do.
/// </summary>
public sealed class TagIdWriteTests : IDisposable
{
    private readonly string _tempDir = Path.Combine(Path.GetTempPath(), "reelroulette-tag-id-write-tests", Guid.NewGuid().ToString("N"));
    private readonly ServerStateService _state = new();
    private readonly LibraryCatalogHost _host;
    private readonly LibraryOperationsService _operations;
    private readonly LibraryProfileService _profiles;
    private readonly LibraryPresetService _presets;
    private readonly string _kids;

    /// <summary>
    /// A catalog with Ann and Anna in People and Paris in Places; items x (Ann), y (Ann, Anna), and z (Anna); and a profile
    /// Kids that hides Ann, while new profiles hide Anna.
    /// </summary>
    public TagIdWriteTests()
    {
        Directory.CreateDirectory(_tempDir);
        CatalogSeed.Write(
            _tempDir,
            categories: [new SeedCategory("people", "People", 0), new SeedCategory("places", "Places", 1)],
            tags: [new SeedTag("Ann", "people", "ann"), new SeedTag("Anna", "people", "anna"), new SeedTag("Paris", "places", "paris")],
            items:
            [
                new SeedItem("x", Path.Combine(_tempDir, "x.mp4")) { Tags = ["Ann"] },
                new SeedItem("y", Path.Combine(_tempDir, "y.mp4")) { Tags = ["Ann", "Anna"] },
                new SeedItem("z", Path.Combine(_tempDir, "z.mp4")) { Tags = ["Anna"] }
            ]);
        _host = CatalogOpen.Host(_tempDir);
        _operations = new LibraryOperationsService(_host, TestLog.Logger<LibraryOperationsService>(_tempDir));
        _profiles = new LibraryProfileService(_host, _state);
        _presets = new LibraryPresetService(_state, _host);
        _kids = _profiles.CreateProfile("Kids", "#3e7bfa", true, null, null).Profile!.Id;
        Assert.Equal(ProfileWriteStatus.Done, _profiles.SetVisibility(
            [
                new VisibilityWrite(LibraryCatalogVisibilityKind.Tag, "ann", true, []),
                new VisibilityWrite(LibraryCatalogVisibilityKind.Tag, "anna", false, [_kids])
            ],
            null).Status);
    }

    private LibraryCatalogSession Session => _host.Session;

    [Fact]
    public void RenameAndMove_ChangeOnlyTheTagsOwnRow()
    {
        SaveFilters("""{"includedTagIds":["ann"]}""");
        var before = DescribeHolders();

        Assert.True(Session.UpdateTag("ann", "Anne", "places", out var mergedIntoId));

        Assert.Null(mergedIntoId);
        Assert.Equal(before, DescribeHolders());
        var tag = Assert.Single(Session.ReadTags(), tag => tag.Id == "ann");
        Assert.Equal(("Anne", "anne", "places"), (tag.Name, tag.NameFold, tag.CategoryId));
    }

    // A move held on another device sends no name, so it keeps a rename made meanwhile, and merges into nothing.
    [Fact]
    public void AMoveWithNoName_KeepsTheTagsNameAsItIsNow()
    {
        Assert.True(Session.UpdateTag("ann", "Annie", categoryId: null, out _));

        Assert.True(Session.UpdateTag("ann", name: null, "places", out var mergedIntoId));

        Assert.Null(mergedIntoId);
        var tag = Assert.Single(Session.ReadTags(), tag => tag.Id == "ann");
        Assert.Equal(("Annie", "places"), (tag.Name, tag.CategoryId));
    }

    [Fact]
    public void Merge_KeepsTheTagMergedIntoWithItsVisibility_AndMovesTheMergedIdInItemsAndStoredFilters()
    {
        var (ann, anna, paris) = ("ann", "anna", "paris");
        SaveFilters("""{"includedTagIds":["ann","paris","anna"],"excludedTagIds":["ann"]}""");
        Assert.Equal([anna], Session.ReadHiddenInNewProfiles().TagIds);
        Assert.Equal([ann], Session.ReadProfile(_kids)!.Hidden.TagIds);

        Assert.True(Session.UpdateTag(ann, "ANNA", categoryId: null, out var mergedIntoId));

        Assert.Equal(anna, mergedIntoId);
        Assert.Equal([(anna, "ANNA", "people"), (paris, "Paris", "places")], Session.ReadTags().Select(tag => (tag.Id, tag.Name, tag.CategoryId)));
        Assert.Equal(["x anna", "y anna", "z anna"], DescribeItemTags());
        Assert.Equal(0, CountRows("tag_differing_profiles", "tag_id", ann));
        // Anna keeps its own Show in: new profiles hide it, and Kids shows it, as before Ann merged into it.
        Assert.Equal([anna], Session.ReadHiddenInNewProfiles().TagIds);
        Assert.Empty(Session.ReadProfile(_kids)!.Hidden.TagIds);
        var merged = new JsonObject { ["includedTagIds"] = new JsonArray(anna, paris), ["excludedTagIds"] = new JsonArray(anna) };
        Assert.All(StoredFilters(), filter => AssertTags(merged, filter));
    }

    // A name is unique within its category, ignoring case and padding, while another category may have it.
    [Fact]
    public void Create_IsRefusedForANameItsCategoryHas_AndTakenForOneOnlyAnotherCategoryHas()
    {
        var tags = DescribeTags();

        Assert.False(Session.CreateTag("new", " ANN ", "people"));
        Assert.Equal(tags, DescribeTags());

        Assert.True(Session.CreateTag("new", " ANN ", "places"));
        Assert.Equal([.. tags, "new ANN places 1"], DescribeTags());
    }

    [Fact]
    public void Rename_OntoANameOnlyAnotherCategoryHas_ChangesOnlyTheTagsOwnRow()
    {
        SaveFilters("""{"includedTagIds":["paris","ann"]}""");
        var before = DescribeHolders();

        Assert.True(Session.UpdateTag("paris", "ANN", categoryId: null, out var mergedIntoId));

        Assert.Null(mergedIntoId);
        Assert.Equal(before, DescribeHolders());
        Assert.Equal(
            [("ann", "Ann", "people"), ("anna", "Anna", "people"), ("paris", "ANN", "places")],
            Session.ReadTags().Select(tag => (tag.Id, tag.Name, tag.CategoryId)));
    }

    // The name is checked in the category the tag moves to, not the one it leaves.
    [Fact]
    public void RenameAndMove_OntoANameTheTargetCategoryHas_Merges_TheTagMergedIntoTakingTheNameTyped()
    {
        Assert.True(Session.UpdateTag("paris", " anna ", "people", out var mergedIntoId));

        Assert.Equal("anna", mergedIntoId);
        Assert.Equal([("ann", "Ann", "people"), ("anna", "anna", "people")], Session.ReadTags().Select(tag => (tag.Id, tag.Name, tag.CategoryId)));
    }

    // A move sends no name, so Anna keeps its own, as it keeps its id and its own Show in, while Places' ANNA's items,
    // visibility rows, and stored filters follow it into Anna.
    [Fact]
    public void Move_IntoACategoryWithATagOfItsName_Merges_TheTagMergedIntoKeepingItsNameIdAndVisibility()
    {
        Assert.True(Session.CreateTag("places-anna", "ANNA", "places"));
        Assert.True(Session.ApplyItemTagEdits(["x", "y"], ["places-anna"], []));
        Assert.Equal(ProfileWriteStatus.Done, _profiles.SetVisibility([new VisibilityWrite(LibraryCatalogVisibilityKind.Tag, "places-anna", true, [])], null).Status);
        Assert.Equal(["ann", "places-anna"], Session.ReadProfile(_kids)!.Hidden.TagIds.Order(StringComparer.Ordinal));
        SaveFilters("""{"includedTagIds":["places-anna","paris","anna"],"excludedTagIds":["places-anna"]}""");

        Assert.True(Session.UpdateTag("places-anna", name: null, "people", out var mergedIntoId));

        Assert.Equal("anna", mergedIntoId);
        Assert.Equal(
            [("ann", "Ann", "people"), ("anna", "Anna", "people"), ("paris", "Paris", "places")],
            Session.ReadTags().Select(tag => (tag.Id, tag.Name, tag.CategoryId)));
        Assert.Equal(["x ann", "x anna", "y ann", "y anna", "z anna"], DescribeItemTagIds());
        Assert.Equal(0, CountRows("tag_differing_profiles", "tag_id", "places-anna"));
        Assert.Equal(["anna"], Session.ReadHiddenInNewProfiles().TagIds);
        Assert.Equal(["ann"], Session.ReadProfile(_kids)!.Hidden.TagIds);
        var merged = new JsonObject { ["includedTagIds"] = new JsonArray("anna", "paris"), ["excludedTagIds"] = new JsonArray("anna") };
        Assert.All(StoredFilters(), filter => AssertTags(merged, filter));
    }

    // Places' Paris merges into Uncategorized's PARIS, which keeps its own name and Show in, while Places' Rome moves
    // there as it is; y, which holds both Parises, keeps one.
    [Fact]
    public void DeleteCategory_MergesATagWhoseNameTheTargetHas_AndMovesItsOtherTagsPlainly()
    {
        Assert.True(Session.CreateTag("loose-paris", "PARIS", null));
        Assert.True(Session.CreateTag("rome", "Rome", "places"));
        Assert.True(Session.ApplyItemTagEdits(["y"], ["paris", "loose-paris"], []));
        Assert.True(Session.ApplyItemTagEdits(["z"], ["paris", "rome"], []));
        Assert.Equal(ProfileWriteStatus.Done, _profiles.SetVisibility([new VisibilityWrite(LibraryCatalogVisibilityKind.Tag, "paris", true, [])], null).Status);
        Assert.Equal(["ann", "paris"], Session.ReadProfile(_kids)!.Hidden.TagIds.Order(StringComparer.Ordinal));
        SaveFilters("""{"includedTagIds":["rome","paris","loose-paris"],"excludedTagIds":["paris"],"categoryLocalMatchModes":{"places":1,"people":1}}""");

        Assert.True(Session.DeleteCategory("places", newCategoryId: null, out var merges));

        Assert.Equal([("paris", "loose-paris")], merges);
        Assert.Equal(
            [("ann", "Ann", "people"), ("anna", "Anna", "people"), ("loose-paris", "PARIS", "uncategorized"), ("rome", "Rome", "uncategorized")],
            Session.ReadTags().Select(tag => (tag.Id, tag.Name, tag.CategoryId)));
        Assert.Equal(["x ann", "y ann", "y anna", "y loose-paris", "z anna", "z loose-paris", "z rome"], DescribeItemTagIds());
        Assert.Equal(0, CountRows("tag_differing_profiles", "tag_id", "paris"));
        Assert.Equal(["anna"], Session.ReadHiddenInNewProfiles().TagIds);
        Assert.Equal(["ann"], Session.ReadProfile(_kids)!.Hidden.TagIds);
        var merged = new JsonObject { ["includedTagIds"] = new JsonArray("rome", "loose-paris"), ["excludedTagIds"] = new JsonArray("loose-paris") };
        Assert.All(StoredFilters(), filter => AssertTags(merged, filter));
        var modes = new JsonObject { ["people"] = 1 };
        Assert.All(StoredFilters(), filter => Assert.True(JsonNode.DeepEquals(modes, filter["categoryLocalMatchModes"]), filter.ToJsonString()));
    }

    [Fact]
    public void Delete_RemovesTheTagFromItemsVisibilityAndEveryStoredFilter()
    {
        var (ann, paris) = ("ann", "paris");
        SaveFilters("""{"includedTagIds":["ann","paris"],"excludedTagIds":["ann"]}""");

        Assert.True(Session.DeleteTag(ann));

        Assert.DoesNotContain(Session.ReadTags(), tag => tag.Id == ann);
        Assert.Equal(["y anna", "z anna"], DescribeItemTags());
        Assert.Equal(0, CountRows("tag_differing_profiles", "tag_id", ann));
        var kept = new JsonObject { ["includedTagIds"] = new JsonArray(paris), ["excludedTagIds"] = new JsonArray() };
        Assert.All(StoredFilters(), filter => AssertTags(kept, filter));
    }

    // A trigger refuses the stored filters' rewrite, the delete's last write, so the delete's other writes must not land.
    [Fact]
    public void DeleteRoute_WhoseWriteFails_LeavesTheTagItsItemsVisibilityAndStoredFiltersAsTheyWere()
    {
        SaveFilters("""{"includedTagIds":["ann"]}""");
        var (tagCount, itemTags, holders) = (Session.ReadTags().Count, DescribeItemTags(), DescribeHolders());
        Execute("CREATE TRIGGER refuse_filter_rewrite BEFORE UPDATE OF content ON presets BEGIN SELECT RAISE(ABORT, 'refused'); END;");

        Assert.Throws<SqliteException>(() =>
            ServerHostComposition.DeleteTag(new DeleteTagRequest { Id = "ann" }, _state, _presets, _operations, _profiles));

        Assert.Equal(tagCount, Session.ReadTags().Count);
        Assert.Equal(itemTags, DescribeItemTags());
        Assert.Equal(holders, DescribeHolders());
        Assert.Equal(["ann"], PresetTags());
    }

    // The same trigger refuses a merge's rewrite of stored filters, its last write, so its other writes must not land.
    [Fact]
    public void MergeRoute_WhoseWriteFails_LeavesBothTagsTheirItemsVisibilityAndStoredFiltersAsTheyWere()
    {
        SaveFilters("""{"includedTagIds":["ann","anna"]}""");
        var (tags, itemTags, holders) = (DescribeTags(), DescribeItemTags(), DescribeHolders());
        Execute("CREATE TRIGGER refuse_filter_rewrite BEFORE UPDATE OF content ON presets BEGIN SELECT RAISE(ABORT, 'refused'); END;");

        Assert.Throws<SqliteException>(() =>
            ServerHostComposition.UpdateTag(new UpdateTagRequest { Id = "ann", Name = "Anna" }, _state, _presets, _operations, _profiles));

        Assert.Equal(tags, DescribeTags());
        Assert.Equal(itemTags, DescribeItemTags());
        Assert.Equal(holders, DescribeHolders());
        Assert.Equal(["ann", "anna"], PresetTags());
    }

    // A merge or a delete can leave presets with the same filter, or with the default filter. Neither is refused, each
    // preset keeps its id, and no preset change is published, since pages take it from the tag routes' own events.
    [Fact]
    public void MergeAndDeleteRoutes_LeavingPresetsWithOneFilterOrTheDefaultFilter_StillLand()
    {
        var anns = _presets.CreatePreset(LibraryPresetKind.Filter, "Ann's", Json("""{"includedTagIds":["ann"]}"""), null).PresetId!;
        var annas = _presets.CreatePreset(LibraryPresetKind.Filter, "Anna's", Json("""{"includedTagIds":["anna"]}"""), null).PresetId!;
        var revision = _state.GetCurrentRevision();

        ServerHostComposition.UpdateTag(new UpdateTagRequest { Id = "ann", Name = "Anna" }, _state, _presets, _operations, _profiles);

        Assert.Equal([(anns, """{"includedTagIds":["anna"]}"""), (annas, """{"includedTagIds":["anna"]}""")], DescribePresets(_presets));
        Assert.Equal(DescribePresets(_presets), DescribePresets(new LibraryPresetService(_state, _host)));

        ServerHostComposition.DeleteTag(new DeleteTagRequest { Id = "anna" }, _state, _presets, _operations, _profiles);

        Assert.Equal([(anns, """{"includedTagIds":[]}"""), (annas, """{"includedTagIds":[]}""")], DescribePresets(_presets));
        Assert.Equal(DescribePresets(_presets), DescribePresets(new LibraryPresetService(_state, _host)));
        Assert.DoesNotContain(_state.GetReplayAfter(revision).Events, envelope => envelope.EventType == "presetCatalogChanged");
    }

    [Fact]
    public void DeleteCategoryRoute_ClearsItsIdFromStoredFiltersAndRandomizationSettings()
    {
        SaveFilters("""{"categoryLocalMatchModes":{"Places":1,"people":1}}""");
        _presets.CreatePreset(LibraryPresetKind.Randomization, "Spread", Json("""{"spreadCategoryIds":["places","people"]}"""), null);
        _profiles.SaveValues(_kids, LibraryPresetKind.Randomization, Json("""{"spreadCategoryIds":["PLACES","people"]}"""));
        var revision = _state.GetCurrentRevision();

        ServerHostComposition.DeleteCategory(new DeleteCategoryRequest { CategoryId = "places" }, _state, _presets, _operations, _profiles);

        // Kids' default filter lost a match mode, so profiles change; presets and a profile's kept values publish nothing.
        Assert.Equal(["profilesChanged", "tagCatalogChanged"], _state.GetReplayAfter(revision).Events.Select(envelope => envelope.EventType));

        var modes = new JsonObject { ["people"] = 1 };
        Assert.All(StoredFilters(), filter => Assert.True(JsonNode.DeepEquals(modes, filter["categoryLocalMatchModes"]), filter.ToJsonString()));
        var spread = new JsonArray("people");
        var presetSpread = Assert.Single(_presets.GetPresets(LibraryPresetKind.Randomization)).Content.GetProperty("spreadCategoryIds");
        Assert.True(JsonNode.DeepEquals(spread, JsonNode.Parse(presetSpread.GetRawText())));
        var profileSpread = JsonNode.Parse(Session.ReadProfileState(_kids)!.Randomization.Json)!["spreadCategoryIds"];
        Assert.True(JsonNode.DeepEquals(spread, profileSpread), profileSpread?.ToJsonString());
    }

    public void Dispose()
    {
        SqliteConnection.ClearAllPools();
        if (Directory.Exists(_tempDir))
        {
            Directory.Delete(_tempDir, recursive: true);
        }
    }

    private static JsonElement Json(string json)
    {
        using var document = JsonDocument.Parse(json);
        return document.RootElement.Clone();
    }

    /// <summary>Saves <paramref name="filter"/> as a filter preset, Kids' default filter, and Kids' current filter.</summary>
    private void SaveFilters(string filter)
    {
        Assert.Equal(PresetWriteStatus.Done, _presets.CreatePreset(LibraryPresetKind.Filter, "Saved", Json(filter), null).Status);
        Assert.Equal(ProfileWriteStatus.Done, _profiles.UpdateProfile(_kids, new ProfileUpdate { DefaultFilter = Json(filter) }, null).Status);
        Assert.Equal(ProfileWriteStatus.Done, _profiles.SaveFilter(_kids, new ProfileFilter { FilterState = Json(filter) }).Status);
    }

    /// <summary>The stored filters <see cref="SaveFilters"/> wrote, as the catalog holds them.</summary>
    private List<JsonObject> StoredFilters()
    {
        var preset = Assert.Single(Session.ReadPresets(), preset => preset.Name == "Saved");
        var profile = Session.ReadProfile(_kids)!;
        return [.. new[] { preset.ContentJson, profile.DefaultFilterJson!, Session.ReadProfileState(_kids)!.Filter!.FilterJson }
            .Select(json => JsonNode.Parse(json)!.AsObject())];
    }

    private static void AssertTags(JsonObject expected, JsonObject filter)
    {
        foreach (var key in new[] { "includedTagIds", "excludedTagIds" })
        {
            Assert.True(JsonNode.DeepEquals(expected[key], filter[key]), $"{key}: {filter.ToJsonString()}");
        }
    }

    /// <summary>The saved preset's included tags, as the preset service gives them.</summary>
    private List<string> PresetTags() =>
        [.. Assert.Single(_presets.GetPresets(LibraryPresetKind.Filter), preset => preset.Name == "Saved").Content.GetProperty("includedTagIds")
            .EnumerateArray().Select(tag => tag.GetString()!)];

    /// <summary>Everything that holds a tag, as the catalog stores it: item tags, visibility rows, and stored filters.</summary>
    private List<string> DescribeHolders() =>
        [
            .. Rows("SELECT item_id || ' ' || tag_id || ' ' || position FROM item_tags ORDER BY item_id, tag_id;"),
            .. Rows("SELECT tag_id || ' ' || profile_id FROM tag_differing_profiles ORDER BY tag_id, profile_id;"),
            .. StoredFilters().Select(filter => filter.ToJsonString())
        ];

    /// <summary>Each tag's row as "id name category shown-in-new-profiles" lines.</summary>
    private List<string> DescribeTags() =>
        Rows("SELECT id || ' ' || name || ' ' || category_id || ' ' || shows_in_new_profiles FROM tags ORDER BY position;");

    /// <summary>Each item's tags by folded name, as "item tag" lines.</summary>
    private List<string> DescribeItemTags() =>
        Rows("SELECT item_tags.item_id || ' ' || tags.name_fold FROM item_tags JOIN tags ON tags.id = item_tags.tag_id ORDER BY item_tags.item_id, item_tags.position;");

    /// <summary>Each item's tags by id, as "item tag" lines.</summary>
    private List<string> DescribeItemTagIds() =>
        Rows("SELECT item_id || ' ' || tag_id FROM item_tags ORDER BY item_id, position;");

    private static List<(string Id, string Content)> DescribePresets(LibraryPresetService presets) =>
        [.. presets.GetPresets(LibraryPresetKind.Filter).Select(preset => (preset.Id, preset.Content.GetRawText()))];

    private int CountRows(string table, string column, string value) =>
        Rows($"SELECT COUNT(*) FROM {table} WHERE {column} = '{value}';").Select(int.Parse).Single();

    private List<string> Rows(string sql)
    {
        using var connection = new SqliteConnection($"Data Source={Session.DatabasePath};Pooling=False");
        connection.Open();
        using var command = connection.CreateCommand();
        command.CommandText = sql;
        using var reader = command.ExecuteReader();
        var rows = new List<string>();
        while (reader.Read())
        {
            rows.Add(Convert.ToString(reader.GetValue(0), System.Globalization.CultureInfo.InvariantCulture)!);
        }

        return rows;
    }

    private void Execute(string sql)
    {
        using var connection = new SqliteConnection($"Data Source={Session.DatabasePath};Pooling=False");
        connection.Open();
        using var command = connection.CreateCommand();
        command.CommandText = sql;
        command.ExecuteNonQuery();
    }
}
