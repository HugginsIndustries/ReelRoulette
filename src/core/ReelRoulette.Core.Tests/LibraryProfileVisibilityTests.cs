using System.Text.Json;
using Microsoft.Extensions.Logging.Abstractions;
using ReelRoulette.Core.Library;
using ReelRoulette.Server.Contracts;
using ReelRoulette.Server.Hosting;
using ReelRoulette.Server.Services;
using Xunit;

namespace ReelRoulette.Core.Tests;

/// <summary>
/// Which profiles show each tag, category, and preset: kept as whether new profiles show it and which profiles differ,
/// written by the creation choice, a visibility write, and a profile's hidden lists, kept through renames and deletes,
/// and published as <c>profilesChanged</c> whenever what a profile hides changes.
/// </summary>
public sealed class LibraryProfileVisibilityTests : IDisposable
{
    private readonly string _tempDir = Path.Combine(Path.GetTempPath(), "reelroulette-profile-visibility-tests", Guid.NewGuid().ToString("N"));
    private readonly LibraryCatalogHost _host;
    private readonly ServerStateService _state = new();
    private readonly LibraryPresetService _presets;
    private readonly LibraryProfileService _profiles;
    private readonly LibraryOperationsService _operations;
    private readonly string _kids;
    private readonly string _travel;
    private readonly string _night;
    private readonly string _clips;

    public LibraryProfileVisibilityTests()
    {
        CatalogSeed.Write(
            _tempDir,
            categories: [new SeedCategory("people", "People", 0), new SeedCategory("places", "Places", 1)],
            tags: [new SeedTag("Ann", "people"), new SeedTag("Bob", "people"), new SeedTag("Paris", "places")],
            presets: [new SeedPreset("Night", """{"favoritesMode":"only"}"""), new SeedPreset("Clips", """{"mediaTypeFilter":1}""")]);
        _host = CatalogOpen.Host(_tempDir);
        _presets = new LibraryPresetService(_state, _host);
        _profiles = new LibraryProfileService(_host, _state);
        _operations = new LibraryOperationsService(_host, NullLogger<LibraryOperationsService>.Instance, _tempDir);
        _kids = _profiles.CreateProfile("Kids", "#3e7bfa", followsAllSources: true, null, null).Profile!.Id;
        _travel = _profiles.CreateProfile("Travel", "#f5c518", followsAllSources: true, null, null).Profile!.Id;
        _night = PresetId("Night");
        _clips = PresetId("Clips");
    }

    [Fact]
    public void Creating_OnlyInThisProfile_ShowsItThereAndInTheDefaultProfile()
    {
        Assert.True(_operations.UpsertTag(new UpsertTagRequest { Name = "Cid", CategoryId = "people", OnlyProfileId = _kids }));
        Assert.True(_operations.UpsertCategory(new UpsertCategoryRequest { Id = "pets", Name = "Pets", OnlyProfileId = _kids }));
        Assert.Equal(PresetWriteStatus.Done, _presets.CreatePreset(LibraryPresetKind.Filter, "Kids only", Filter("""{"onlyUnrated":true}"""), null, _kids).Status);

        Assert.Empty(Hides(_kids));
        Assert.Equal(["category pets", "preset Kids only", "tag Cid"], Hides(_travel));
        Assert.Equal(["category pets", "preset Kids only", "tag Cid"], NewProfilesHide());
        Assert.Empty(Hides(LibraryCatalogStore.DefaultProfileId));
    }

    [Fact]
    public void Creating_OnlyInTheDefaultProfile_OrAnUnknownOne_ShowsItOnlyInTheDefaultProfile_AndWithoutOneEverywhere()
    {
        Assert.True(_operations.UpsertTag(new UpsertTagRequest { Name = "Cid", OnlyProfileId = LibraryCatalogStore.DefaultProfileId }));
        Assert.True(_operations.UpsertTag(new UpsertTagRequest { Name = "Dee", OnlyProfileId = "gone" }));
        Assert.True(_operations.UpsertTag(new UpsertTagRequest { Name = "Eve" }));

        Assert.Equal(["tag Cid", "tag Dee"], Hides(_kids));
        Assert.Equal(["tag Cid", "tag Dee"], Hides(_travel));
        Assert.Empty(Hides(LibraryCatalogStore.DefaultProfileId));
    }

    [Fact]
    public void SetVisibility_ShowsItInTheProfilesNamed_AndPublishesEveryProfile()
    {
        var revision = _state.GetCurrentRevision();

        Assert.Equal(ProfileWriteStatus.Done, SetVisibility(LibraryCatalogVisibilityKind.Tag, "ann", false, [_kids], "client-1").Status);
        Assert.Equal(ProfileWriteStatus.Done, SetVisibility(LibraryCatalogVisibilityKind.Category, "PLACES", false, [_travel], null).Status);
        Assert.Equal(ProfileWriteStatus.Done, SetVisibility(LibraryCatalogVisibilityKind.Preset, _night, true, [_kids], null).Status);

        Assert.Equal(["category places"], Hides(_kids));
        Assert.Equal(["preset Night", "tag Ann"], Hides(_travel));
        Assert.Equal(["category places", "tag Ann"], NewProfilesHide());
        Assert.Equal(["client-1", null, null], ProfileEvents(revision).Select(payload => payload.ClientId));

        // Shown in new profiles, a profile it doesn't name differs, and hides it.
        Assert.Equal(ProfileWriteStatus.Done, SetVisibility(LibraryCatalogVisibilityKind.Tag, "Ann", true, [_kids], null).Status);
        Assert.Equal(["preset Night", "tag Ann"], Hides(_travel));
        Assert.Equal(["category places"], NewProfilesHide());
    }

    [Fact]
    public void SetVisibility_RefusesOneTheCatalogDoesntHave_AndPublishesNothing()
    {
        var revision = _state.GetCurrentRevision();

        Assert.Equal(
            (ProfileWriteStatus.NotFound, "That tag no longer exists."),
            Refusal(SetVisibility(LibraryCatalogVisibilityKind.Tag, "Zed", false, [], null)));
        Assert.Equal(
            (ProfileWriteStatus.NotFound, "That category no longer exists."),
            Refusal(SetVisibility(LibraryCatalogVisibilityKind.Category, "pets", false, [], null)));
        Assert.Equal(
            (ProfileWriteStatus.NotFound, "That preset no longer exists."),
            Refusal(SetVisibility(LibraryCatalogVisibilityKind.Preset, "Night", false, [], null)));
        Assert.Empty(ProfileEvents(revision));
    }

    [Fact]
    public void SetVisibility_MakesEveryChangeInOneWriteAndOneEvent_SkippingWhatTheCatalogDoesntHave()
    {
        var revision = _state.GetCurrentRevision();
        var catalogRevision = _host.Session.Revision;

        var result = _profiles.SetVisibility(
            [
                new(LibraryCatalogVisibilityKind.Tag, "Ann", true, [_kids]),
                new(LibraryCatalogVisibilityKind.Tag, "Zed", false, []),
                new(LibraryCatalogVisibilityKind.Tag, "Bob", false, [_travel]),
                new(LibraryCatalogVisibilityKind.Category, "places", true, [_travel]),
                new(LibraryCatalogVisibilityKind.Preset, _night, false, [_kids])
            ],
            "client-1");

        Assert.Equal(ProfileWriteStatus.Done, result.Status);
        Assert.Equal(["category places", "tag Bob"], Hides(_kids));
        Assert.Equal(["preset Night", "tag Ann"], Hides(_travel));
        Assert.Equal(["preset Night", "tag Bob"], NewProfilesHide());
        Assert.Equal(catalogRevision + 1, _host.Session.Revision);
        Assert.Equal("client-1", Assert.Single(ProfileEvents(revision)).ClientId);
    }

    [Fact]
    public void AProfilesHiddenLists_HideExactlyWhatTheyName_AndAKindLeftOutKeepsItsVisibility()
    {
        SetVisibility(LibraryCatalogVisibilityKind.Preset, _clips, false, [], null);

        var pets = _profiles.CreateProfile(
            "Pets",
            "#30a46c",
            followsAllSources: true,
            null,
            null,
            new ProfileHiddenLists { TagNames = ["ann"], CategoryIds = ["Places"] }).Profile!.Id;

        // A kind the new profile's lists leave out follows new profiles, which hide Clips.
        Assert.Equal(["category places", "preset Clips", "tag Ann"], Hides(pets));

        Assert.Equal(ProfileWriteStatus.Done, _profiles.UpdateProfile(pets, new ProfileUpdate { Hidden = new ProfileHiddenLists { PresetIds = [] } }, null).Status);
        Assert.Equal(["category places", "tag Ann"], Hides(pets));
        Assert.Equal(ProfileWriteStatus.Done, _profiles.UpdateProfile(pets, new ProfileUpdate { Name = "Animals" }, null).Status);
        Assert.Equal(["category places", "tag Ann"], Hides(pets));
        Assert.Equal(ProfileWriteStatus.Done, _profiles.UpdateProfile(pets, new ProfileUpdate { Hidden = new ProfileHiddenLists { TagNames = ["Bob", "Gone"] } }, null).Status);
        Assert.Equal(["category places", "tag Bob"], Hides(pets));
    }

    [Fact]
    public void HidingAnAllProfilesTagInOneProfile_LeavesItShownInProfilesAddedLater()
    {
        _profiles.UpdateProfile(_kids, new ProfileUpdate { Hidden = new ProfileHiddenLists { TagNames = ["Ann"] } }, null);

        var later = _profiles.CreateProfile("Later", "#8e4ec6", followsAllSources: true, null, null).Profile!.Id;

        Assert.Equal(["tag Ann"], Hides(_kids));
        Assert.Empty(NewProfilesHide());
        Assert.Empty(Hides(later));
    }

    [Fact]
    public void TheDefaultProfile_RefusesAnythingHidden()
    {
        var revision = _state.GetCurrentRevision();

        Assert.Equal(
            (ProfileWriteStatus.DefaultProfile, "The default profile always shows every tag, category, and preset."),
            Refusal(_profiles.UpdateProfile(
                LibraryCatalogStore.DefaultProfileId,
                new ProfileUpdate { Hidden = new ProfileHiddenLists { PresetIds = [_night] } },
                null)));
        Assert.Empty(ProfileEvents(revision));
        Assert.Equal(
            ProfileWriteStatus.Done,
            _profiles.UpdateProfile(LibraryCatalogStore.DefaultProfileId, new ProfileUpdate { Hidden = new ProfileHiddenLists { TagNames = [] } }, null).Status);
        Assert.Empty(Hides(LibraryCatalogStore.DefaultProfileId));
    }

    [Fact]
    public void RenamingATag_KeepsItsVisibility_AndAMergeShowsTheResultEverywhere()
    {
        SetVisibility(LibraryCatalogVisibilityKind.Tag, "Ann", false, [_kids], null);

        Assert.True(_operations.RenameTag(new RenameTagRequest { OldName = "Ann", NewName = "Anna" }));
        Assert.Empty(Hides(_kids));
        Assert.Equal(["tag Anna"], Hides(_travel));
        Assert.Equal(["tag Anna"], NewProfilesHide());

        SetVisibility(LibraryCatalogVisibilityKind.Tag, "Bob", true, [_travel], null);
        Assert.Equal(["tag Bob"], Hides(_kids));

        // Anna, which new profiles don't show, keeps its row and takes Bob's name.
        Assert.True(_operations.RenameTag(new RenameTagRequest { OldName = "Anna", NewName = "bob" }));
        Assert.Empty(Hides(_kids));
        Assert.Empty(Hides(_travel));
        Assert.Empty(NewProfilesHide());
        Assert.Equal(0, CatalogSeed.ReadVisibility(DatabasePath).DifferingRows);
    }

    [Fact]
    public void DeletingATagCategoryPresetOrProfile_RemovesItsVisibility_AndACategorysTagsKeepTheirOwn()
    {
        SetVisibility(LibraryCatalogVisibilityKind.Tag, "Ann", true, [_kids], null);
        SetVisibility(LibraryCatalogVisibilityKind.Tag, "Paris", true, [_travel], null);
        SetVisibility(LibraryCatalogVisibilityKind.Category, "places", true, [_kids], null);
        SetVisibility(LibraryCatalogVisibilityKind.Preset, _night, true, [_kids], null);
        SetVisibility(LibraryCatalogVisibilityKind.Preset, _clips, true, [_travel], null);

        Assert.True(_operations.DeleteTag(new DeleteTagRequest { Name = "Ann" }));
        Assert.True(_operations.UpsertTag(new UpsertTagRequest { Name = "Ann", CategoryId = "people" }));
        Assert.Equal(["category places", "preset Night"], Hides(_travel));

        Assert.True(_operations.DeleteCategory(new DeleteCategoryRequest { CategoryId = "places" }));
        Assert.True(_operations.UpsertCategory(new UpsertCategoryRequest { Id = "places", Name = "Places" }));
        Assert.Equal(["preset Night"], Hides(_travel));
        Assert.Equal(["preset Clips", "tag Paris"], Hides(_kids));

        Assert.Equal(PresetWriteStatus.Done, _presets.DeletePreset(_night, null).Status);
        Assert.Empty(Hides(_travel));
        Assert.Equal(2, CatalogSeed.ReadVisibility(DatabasePath).DifferingRows);

        Assert.Equal(ProfileWriteStatus.Done, _profiles.DeleteProfile(_kids, null).Status);
        Assert.Equal(0, CatalogSeed.ReadVisibility(DatabasePath).DifferingRows);
    }

    [Fact]
    public void TagCategoryAndPresetWrites_PublishProfilesChanged_WhenTheyChangeWhatAProfileHides()
    {
        SetVisibility(LibraryCatalogVisibilityKind.Tag, "Ann", true, [_kids], null);
        SetVisibility(LibraryCatalogVisibilityKind.Category, "places", true, [_kids], null);
        SetVisibility(LibraryCatalogVisibilityKind.Preset, _night, true, [_kids], null);
        var revision = _state.GetCurrentRevision();
        int Published() => ProfileEvents(revision).Count;

        ServerHostComposition.RenameTag(new RenameTagRequest { OldName = "Bob", NewName = "Bobby" }, _state, _presets, _operations, _profiles);
        Assert.Equal(0, Published());
        ServerHostComposition.RenameTag(new RenameTagRequest { OldName = "Ann", NewName = "Anna" }, _state, _presets, _operations, _profiles);
        Assert.Equal(1, Published());
        ServerHostComposition.DeleteTag(new DeleteTagRequest { Name = "Bobby" }, _state, _presets, _operations, _profiles);
        Assert.Equal(1, Published());
        ServerHostComposition.DeleteTag(new DeleteTagRequest { Name = "Anna" }, _state, _presets, _operations, _profiles);
        Assert.Equal(2, Published());
        ServerHostComposition.DeleteCategory(new DeleteCategoryRequest { CategoryId = "places" }, _state, _operations, _profiles);
        Assert.Equal(3, Published());
        ServerHostComposition.DeletePreset(_clips, null, _presets, _profiles);
        Assert.Equal(3, Published());
        ServerHostComposition.DeletePreset(_night, new DeletePresetRequest { ClientId = "client-2" }, _presets, _profiles);
        Assert.Equal(4, Published());
        Assert.Equal("client-2", ProfileEvents(revision)[^1].ClientId);
    }

    [Fact]
    public void TagRenamesAndDeletes_RewriteProfilesDefaultFilters_AsTheyRewritePresets_InOneProfilesChanged()
    {
        var filter = Filter("""{"selectedTags":["Paris"],"excludedTags":["bob"]}""");
        Assert.Equal(ProfileWriteStatus.Done, _profiles.UpdateProfile(_kids, new ProfileUpdate { DefaultFilter = filter }, null).Status);
        // Travel hides Bob, so the rename changes a hidden tag and a default filter, which publish once together.
        Assert.Equal(ProfileWriteStatus.Done, SetVisibility(LibraryCatalogVisibilityKind.Tag, "Bob", true, [_kids], null).Status);
        Assert.Equal(["tag Bob"], Hides(_travel));
        var revision = _state.GetCurrentRevision();

        ServerHostComposition.RenameTag(new RenameTagRequest { OldName = "Bob", NewName = "Bobby" }, _state, _presets, _operations, _profiles);
        Assert.Equal("""{"selectedTags":["Paris"],"excludedTags":["Bobby"]}""", DefaultFilterOf(_kids));
        Assert.Equal(["tag Bobby"], Hides(_travel));
        var renamed = Assert.Single(ProfileEvents(revision));
        Assert.Equal("Bobby", renamed.Profiles.Single(profile => profile.Id == _kids).DefaultFilter!.Value.GetProperty("excludedTags")[0].GetString());

        ServerHostComposition.DeleteTag(new DeleteTagRequest { Name = "Paris" }, _state, _presets, _operations, _profiles);
        Assert.Equal("""{"selectedTags":[],"excludedTags":["Bobby"]}""", DefaultFilterOf(_kids));
        Assert.Equal(2, ProfileEvents(revision).Count);

        // A tag no default filter names, and no profile hides, changes none and publishes nothing.
        ServerHostComposition.RenameTag(new RenameTagRequest { OldName = "Ann", NewName = "Anna" }, _state, _presets, _operations, _profiles);
        Assert.Equal(2, ProfileEvents(revision).Count);
        Assert.Null(DefaultFilterOf(_travel));
    }

    [Fact]
    public void ATagsMoveToAnotherCategory_LeavesDefaultFiltersAsStored_AndPublishesNoProfilesChanged()
    {
        // Text the server would write back escaped, so a needless rewrite would change it.
        const string stored = """{"selectedTags":["Paris"],"note":"café & co"}""";
        Assert.Equal(ProfileWriteStatus.Done, _profiles.UpdateProfile(_kids, new ProfileUpdate { DefaultFilter = Filter(stored) }, null).Status);
        var revision = _state.GetCurrentRevision();

        // The WebUI sends a move to another category as a rename to the same name.
        ServerHostComposition.RenameTag(new RenameTagRequest { OldName = "Paris", NewName = "Paris", NewCategoryId = "people" }, _state, _presets, _operations, _profiles);
        Assert.Equal("people", _host.Session.ReadTagEditor(null).Tags.Single(tag => tag.Name == "Paris").CategoryId);
        Assert.Equal(stored, DefaultFilterOf(_kids));
        Assert.Empty(ProfileEvents(revision));
    }

    public void Dispose()
    {
        if (Directory.Exists(_tempDir))
        {
            Directory.Delete(_tempDir, recursive: true);
        }
    }

    private string DatabasePath => Path.Combine(_tempDir, LibraryCatalogStore.DatabaseFileName);

    private string PresetId(string name) => _presets.GetPresets(LibraryPresetKind.Filter).Single(preset => preset.Name == name).Id;

    /// <summary>Sets one tag's, category's, or preset's visibility.</summary>
    private ProfileWriteResult SetVisibility(LibraryCatalogVisibilityKind kind, string id, bool showsInNewProfiles, string[] profileIds, string? clientId) =>
        _profiles.SetVisibility([new(kind, id, showsInNewProfiles, profileIds)], clientId);

    /// <summary>A profile's default filter as the catalog keeps it, or null for the built-in one.</summary>
    private string? DefaultFilterOf(string profileId) => _host.Session.ReadProfile(profileId)!.DefaultFilterJson;

    /// <summary>What a profile hides, as "kind name" lines in order, presets by name.</summary>
    private List<string> Hides(string profileId) => Describe(_host.Session.ReadProfile(profileId)!.Hidden);

    private List<string> NewProfilesHide() => Describe(_host.Session.ReadHiddenInNewProfiles());

    private List<string> Describe(LibraryCatalogHidden hidden)
    {
        var presetNames = _presets.GetPresets(LibraryPresetKind.Filter).ToDictionary(preset => preset.Id, preset => preset.Name);
        return hidden.TagNames.Select(name => "tag " + name)
            .Concat(hidden.CategoryIds.Select(id => "category " + id))
            .Concat(hidden.PresetIds.Select(id => "preset " + presetNames.GetValueOrDefault(id, id)))
            .Order(StringComparer.Ordinal)
            .ToList();
    }

    private List<ProfilesChangedPayload> ProfileEvents(long afterRevision)
    {
        return _state.GetReplayAfter(afterRevision).Events
            .Where(envelope => envelope.EventType == "profilesChanged")
            .Select(envelope => (ProfilesChangedPayload)envelope.Payload)
            .ToList();
    }

    private static (ProfileWriteStatus Status, string? Error) Refusal(ProfileWriteResult result) => (result.Status, result.Error);

    private static JsonElement Filter(string json)
    {
        using var document = JsonDocument.Parse(json);
        return document.RootElement.Clone();
    }
}
