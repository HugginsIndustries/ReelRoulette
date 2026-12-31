using System.Text.Json;
using Microsoft.Extensions.Logging.Abstractions;
using ReelRoulette.Core.Library;
using ReelRoulette.Server.Contracts;
using ReelRoulette.Server.Hosting;
using ReelRoulette.Server.Services;
using Xunit;

namespace ReelRoulette.Core.Tests;

/// <summary>
/// Which profiles show each tag, category, preset, and playlist: kept as whether new profiles show it and which profiles differ,
/// written by a visibility write and a profile's hidden lists, kept through renames and deletes, and published as
/// <c>profilesChanged</c> whenever what a profile hides changes.
/// </summary>
public sealed class LibraryProfileVisibilityTests : IDisposable
{
    private readonly string _tempDir = Path.Combine(Path.GetTempPath(), "reelroulette-profile-visibility-tests", Guid.NewGuid().ToString("N"));
    private readonly LibraryCatalogHost _host;
    private readonly ServerStateService _state = new();
    private readonly LibraryPresetService _presets;
    private readonly LibraryPlaylistService _playlists;
    private readonly LibraryProfileService _profiles;
    private readonly LibraryOperationsService _operations;
    private readonly string _kids;
    private readonly string _travel;
    private readonly string _night;
    private readonly string _clips;
    private readonly string _trips;

    public LibraryProfileVisibilityTests()
    {
        CatalogSeed.Write(
            _tempDir,
            categories: [new SeedCategory("people", "People", 0), new SeedCategory("places", "Places", 1)],
            tags: [new SeedTag("Ann", "people", "ann"), new SeedTag("Bob", "people", "bob"), new SeedTag("Paris", "places", "paris")],
            presets: [new SeedPreset("Night", """{"favoritesMode":"only"}"""), new SeedPreset("Clips", """{"mediaTypeFilter":1}""")]);
        _host = CatalogOpen.Host(_tempDir);
        _presets = new LibraryPresetService(_state, _host);
        _playlists = new LibraryPlaylistService(_state, _host);
        _profiles = new LibraryProfileService(_host, _state);
        _operations = new LibraryOperationsService(_host, TestLog.Logger<LibraryOperationsService>(_tempDir));
        _trips = _playlists.CreatePlaylist("Trips", [], null, LibraryProfileView.Everything, null).Playlist!.Id;
        _kids = _profiles.CreateProfile("Kids", "#3e7bfa", followsAllSources: true, null, null).Profile!.Id;
        _travel = _profiles.CreateProfile("Travel", "#f5c518", followsAllSources: true, null, null).Profile!.Id;
        _night = PresetId("Night");
        _clips = PresetId("Clips");
    }

    [Fact]
    public void Creating_ShowsItInEveryProfile_ThoseAddedLaterIncluded()
    {
        Assert.True(_operations.CreateTag(new CreateTagRequest { Id = "cid", Name = "Cid", CategoryId = "people" }));
        Assert.True(_operations.UpsertCategory(new UpsertCategoryRequest { Id = "pets", Name = "Pets" }));
        Assert.Equal(PresetWriteStatus.Done, _presets.CreatePreset(LibraryPresetKind.Filter, "Everyone", Filter("""{"onlyUnrated":true}"""), null).Status);
        Assert.Equal(PlaylistWriteStatus.Done, _playlists.CreatePlaylist("Road", [], null, LibraryProfileView.Everything, null).Status);

        Assert.Empty(Hides(_kids));
        Assert.Empty(Hides(_travel));
        Assert.Empty(NewProfilesHide());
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
        Assert.Equal(ProfileWriteStatus.Done, SetVisibility(LibraryCatalogVisibilityKind.Tag, "ann", true, [_kids], null).Status);
        Assert.Equal(["preset Night", "tag Ann"], Hides(_travel));
        Assert.Equal(["category places"], NewProfilesHide());
    }

    [Fact]
    public void SetVisibility_RefusesOneTheCatalogDoesntHave_AndPublishesNothing()
    {
        var revision = _state.GetCurrentRevision();

        Assert.Equal(
            (ProfileWriteStatus.NotFound, "That tag no longer exists."),
            Refusal(SetVisibility(LibraryCatalogVisibilityKind.Tag, "zed", false, [], null)));
        Assert.Equal(
            (ProfileWriteStatus.NotFound, "That category no longer exists."),
            Refusal(SetVisibility(LibraryCatalogVisibilityKind.Category, "pets", false, [], null)));
        Assert.Equal(
            (ProfileWriteStatus.NotFound, "That preset no longer exists."),
            Refusal(SetVisibility(LibraryCatalogVisibilityKind.Preset, "Night", false, [], null)));
        Assert.Equal(
            (ProfileWriteStatus.NotFound, "That playlist no longer exists."),
            Refusal(SetVisibility(LibraryCatalogVisibilityKind.Playlist, "Trips", false, [], null)));
        Assert.Empty(ProfileEvents(revision));
    }

    [Fact]
    public void SetVisibility_MakesEveryChangeInOneWriteAndOneEvent_SkippingWhatTheCatalogDoesntHave()
    {
        var revision = _state.GetCurrentRevision();
        var catalogRevision = _host.Session.Revision;

        var result = _profiles.SetVisibility(
            [
                new(LibraryCatalogVisibilityKind.Tag, "ann", true, [_kids]),
                new(LibraryCatalogVisibilityKind.Tag, "zed", false, []),
                new(LibraryCatalogVisibilityKind.Tag, "bob", false, [_travel]),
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
            new ProfileHiddenLists { TagIds = ["ann"], CategoryIds = ["Places"] }).Profile!.Id;

        // A kind the new profile's lists leave out follows new profiles, which hide Clips.
        Assert.Equal(["category places", "preset Clips", "tag Ann"], Hides(pets));

        Assert.Equal(ProfileWriteStatus.Done, _profiles.UpdateProfile(pets, new ProfileUpdate { Hidden = new ProfileHiddenLists { PresetIds = [] } }, null).Status);
        Assert.Equal(["category places", "tag Ann"], Hides(pets));
        Assert.Equal(ProfileWriteStatus.Done, _profiles.UpdateProfile(pets, new ProfileUpdate { Name = "Animals" }, null).Status);
        Assert.Equal(["category places", "tag Ann"], Hides(pets));
        Assert.Equal(ProfileWriteStatus.Done, _profiles.UpdateProfile(pets, new ProfileUpdate { Hidden = new ProfileHiddenLists { TagIds = ["bob", "gone"] } }, null).Status);
        Assert.Equal(["category places", "tag Bob"], Hides(pets));
        Assert.Equal(ProfileWriteStatus.Done, _profiles.UpdateProfile(pets, new ProfileUpdate { Hidden = new ProfileHiddenLists { PlaylistIds = [_trips] } }, null).Status);
        Assert.Equal(["category places", "playlist Trips", "tag Bob"], Hides(pets));
    }

    [Fact]
    public void AProfilesHiddenPlaylists_HideThem_AndANewProfileHidesWhatNewProfilesHide()
    {
        var road = _playlists.CreatePlaylist("Road", [], null, LibraryProfileView.Everything, null).Playlist!.Id;
        SetVisibility(LibraryCatalogVisibilityKind.Playlist, road, false, [_kids], null);

        var pets = _profiles.CreateProfile("Pets", "#30a46c", followsAllSources: true, null, null).Profile!.Id;
        var trips = _profiles.CreateProfile(
            "Trips",
            "#8e4ec6",
            followsAllSources: true,
            null,
            null,
            new ProfileHiddenLists { PlaylistIds = [_trips] }).Profile!.Id;

        Assert.Empty(Hides(_kids));
        Assert.Equal(["playlist Road"], Hides(_travel));
        Assert.Equal(["playlist Road"], NewProfilesHide());
        Assert.Equal(["playlist Road"], Hides(pets));
        Assert.Equal(["playlist Trips"], Hides(trips));
        Assert.Equal(ProfileWriteStatus.Done, _profiles.UpdateProfile(trips, new ProfileUpdate { Hidden = new ProfileHiddenLists { PlaylistIds = [road] } }, null).Status);
        Assert.Equal(["playlist Road"], Hides(trips));
    }

    [Fact]
    public void HidingAnAllProfilesTagInOneProfile_LeavesItShownInProfilesAddedLater()
    {
        _profiles.UpdateProfile(_kids, new ProfileUpdate { Hidden = new ProfileHiddenLists { TagIds = ["ann"] } }, null);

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
            (ProfileWriteStatus.DefaultProfile, "The default profile always shows every tag, category, preset, and playlist."),
            Refusal(_profiles.UpdateProfile(
                LibraryCatalogStore.DefaultProfileId,
                new ProfileUpdate { Hidden = new ProfileHiddenLists { PresetIds = [_night] } },
                null)));
        Assert.Equal(
            ProfileWriteStatus.DefaultProfile,
            _profiles.UpdateProfile(
                LibraryCatalogStore.DefaultProfileId,
                new ProfileUpdate { Hidden = new ProfileHiddenLists { PlaylistIds = [_trips] } },
                null).Status);
        Assert.Empty(ProfileEvents(revision));
        Assert.Equal(
            ProfileWriteStatus.Done,
            _profiles.UpdateProfile(LibraryCatalogStore.DefaultProfileId, new ProfileUpdate { Hidden = new ProfileHiddenLists { TagIds = [] } }, null).Status);
        Assert.Empty(Hides(LibraryCatalogStore.DefaultProfileId));
    }

    [Fact]
    public void RenamingATag_KeepsItsVisibility_AndAMergeKeepsTheVisibilityOfTheTagMergedInto()
    {
        SetVisibility(LibraryCatalogVisibilityKind.Tag, "ann", false, [_kids], null);

        Assert.True(_operations.UpdateTag(new UpdateTagRequest { Id = "ann", Name = "Anna" }, out _));
        Assert.Empty(Hides(_kids));
        Assert.Equal(["tag Anna"], Hides(_travel));
        Assert.Equal(["tag Anna"], NewProfilesHide());

        SetVisibility(LibraryCatalogVisibilityKind.Tag, "bob", true, [_travel], null);
        Assert.Equal(["tag Bob"], Hides(_kids));

        // Anna, which new profiles don't show, merges into Bob, which keeps its own visibility and takes the name typed.
        Assert.True(_operations.UpdateTag(new UpdateTagRequest { Id = "ann", Name = "bob" }, out _));
        Assert.Equal(["tag bob"], Hides(_kids));
        Assert.Empty(Hides(_travel));
        Assert.Empty(NewProfilesHide());
        Assert.Equal(1, CatalogSeed.ReadVisibility(DatabasePath).DifferingRows);
    }

    [Fact]
    public void DeletingATagCategoryPresetPlaylistOrProfile_RemovesItsVisibility_AndACategorysTagsKeepTheirOwn()
    {
        SetVisibility(LibraryCatalogVisibilityKind.Tag, "ann", true, [_kids], null);
        SetVisibility(LibraryCatalogVisibilityKind.Tag, "paris", true, [_travel], null);
        SetVisibility(LibraryCatalogVisibilityKind.Category, "places", true, [_kids], null);
        SetVisibility(LibraryCatalogVisibilityKind.Preset, _night, true, [_kids], null);
        SetVisibility(LibraryCatalogVisibilityKind.Preset, _clips, true, [_travel], null);
        SetVisibility(LibraryCatalogVisibilityKind.Playlist, _trips, true, [_kids], null);
        Assert.Equal(PlaylistWriteStatus.Done, _playlists.DeletePlaylist(_trips, null).Status);

        Assert.True(_operations.DeleteTag(new DeleteTagRequest { Id = "ann" }));
        Assert.True(_operations.CreateTag(new CreateTagRequest { Id = "ann-again", Name = "Ann", CategoryId = "people" }));
        Assert.Equal(["category places", "preset Night"], Hides(_travel));

        Assert.True(_operations.DeleteCategory(new DeleteCategoryRequest { CategoryId = "places" }, out _));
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
    public void TagCategoryPresetAndPlaylistWrites_PublishProfilesChanged_WhenTheyChangeWhatAProfileHides()
    {
        var road = _playlists.CreatePlaylist("Road", [], null, LibraryProfileView.Everything, null).Playlist!.Id;
        SetVisibility(LibraryCatalogVisibilityKind.Tag, "ann", true, [_kids], null);
        SetVisibility(LibraryCatalogVisibilityKind.Category, "places", true, [_kids], null);
        SetVisibility(LibraryCatalogVisibilityKind.Preset, _night, true, [_kids], null);
        SetVisibility(LibraryCatalogVisibilityKind.Playlist, _trips, true, [_kids], null);
        var revision = _state.GetCurrentRevision();
        int Published() => ProfileEvents(revision).Count;

        // Profiles hold tags by id, so a rename changes none, even of a tag a profile hides.
        ServerHostComposition.UpdateTag(new UpdateTagRequest { Id = "bob", Name = "Bobby" }, _state, _presets, _operations, _profiles);
        Assert.Equal(0, Published());
        ServerHostComposition.UpdateTag(new UpdateTagRequest { Id = "ann", Name = "Anna" }, _state, _presets, _operations, _profiles);
        Assert.Equal(0, Published());
        ServerHostComposition.DeleteTag(new DeleteTagRequest { Id = "bob" }, _state, _presets, _operations, _profiles);
        Assert.Equal(0, Published());
        ServerHostComposition.DeleteTag(new DeleteTagRequest { Id = "ann" }, _state, _presets, _operations, _profiles);
        Assert.Equal(1, Published());
        ServerHostComposition.DeleteCategory(new DeleteCategoryRequest { CategoryId = "places" }, _state, _presets, _operations, _profiles);
        Assert.Equal(2, Published());
        ServerHostComposition.DeletePreset(_clips, null, _presets, _profiles);
        Assert.Equal(2, Published());
        ServerHostComposition.DeletePreset(_night, new DeletePresetRequest { ClientId = "client-2" }, _presets, _profiles);
        Assert.Equal(3, Published());
        Assert.Equal("client-2", ProfileEvents(revision)[^1].ClientId);
        ServerHostComposition.DeletePlaylist(road, null, _playlists, _profiles);
        Assert.Equal(3, Published());
        ServerHostComposition.DeletePlaylist(_trips, new DeletePlaylistRequest { ClientId = "client-3" }, _playlists, _profiles);
        Assert.Equal(4, Published());
        Assert.Equal("client-3", ProfileEvents(revision)[^1].ClientId);
    }

    [Fact]
    public void TagMergesAndDeletes_RewriteProfilesDefaultFilters_AsTheyRewritePresets_InOneProfilesChanged()
    {
        var filter = Filter("""{"includedTagIds":["paris"],"excludedTagIds":["bob"]}""");
        Assert.Equal(ProfileWriteStatus.Done, _profiles.UpdateProfile(_kids, new ProfileUpdate { DefaultFilter = filter }, null).Status);
        // Travel hides Bob, so its merge changes a hidden tag and a default filter, which publish once together.
        Assert.Equal(ProfileWriteStatus.Done, SetVisibility(LibraryCatalogVisibilityKind.Tag, "bob", true, [_kids], null).Status);
        Assert.Equal(["tag Bob"], Hides(_travel));
        var revision = _state.GetCurrentRevision();

        ServerHostComposition.UpdateTag(new UpdateTagRequest { Id = "bob", Name = "Ann" }, _state, _presets, _operations, _profiles);
        Assert.Equal("""{"includedTagIds":["paris"],"excludedTagIds":["ann"]}""", DefaultFilterOf(_kids));
        Assert.Empty(Hides(_travel));
        var merged = Assert.Single(ProfileEvents(revision));
        Assert.Equal("ann", merged.Profiles.Single(profile => profile.Id == _kids).DefaultFilter!.Value.GetProperty("excludedTagIds")[0].GetString());

        ServerHostComposition.DeleteTag(new DeleteTagRequest { Id = "paris" }, _state, _presets, _operations, _profiles);
        Assert.Equal("""{"includedTagIds":[],"excludedTagIds":["ann"]}""", DefaultFilterOf(_kids));
        Assert.Equal(2, ProfileEvents(revision).Count);

        // A rename changes no default filter, which holds the tag by id, and publishes nothing.
        ServerHostComposition.UpdateTag(new UpdateTagRequest { Id = "ann", Name = "Anna" }, _state, _presets, _operations, _profiles);
        Assert.Equal(2, ProfileEvents(revision).Count);
        Assert.Equal("""{"includedTagIds":[],"excludedTagIds":["ann"]}""", DefaultFilterOf(_kids));
        Assert.Null(DefaultFilterOf(_travel));
    }

    [Fact]
    public void ATagsMoveToAnotherCategory_LeavesDefaultFiltersAsStored_AndPublishesNoProfilesChanged()
    {
        // Text the server would write back escaped, so a needless rewrite would change it.
        const string stored = """{"includedTagIds":["paris"],"note":"café & co"}""";
        Assert.Equal(ProfileWriteStatus.Done, _profiles.UpdateProfile(_kids, new ProfileUpdate { DefaultFilter = Filter(stored) }, null).Status);
        var revision = _state.GetCurrentRevision();

        ServerHostComposition.UpdateTag(new UpdateTagRequest { Id = "paris", Name = "Paris", CategoryId = "people" }, _state, _presets, _operations, _profiles);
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

    /// <summary>Sets one tag's, category's, preset's, or playlist's visibility.</summary>
    private ProfileWriteResult SetVisibility(LibraryCatalogVisibilityKind kind, string id, bool showsInNewProfiles, string[] profileIds, string? clientId) =>
        _profiles.SetVisibility([new(kind, id, showsInNewProfiles, profileIds)], clientId);

    /// <summary>A profile's default filter as the catalog keeps it, or null for the built-in one.</summary>
    private string? DefaultFilterOf(string profileId) => _host.Session.ReadProfile(profileId)!.DefaultFilterJson;

    /// <summary>What a profile hides, as "kind name" lines in order, presets and playlists by name.</summary>
    private List<string> Hides(string profileId) => Describe(_host.Session.ReadProfile(profileId)!.Hidden);

    private List<string> NewProfilesHide() => Describe(_host.Session.ReadHiddenInNewProfiles());

    private List<string> Describe(LibraryCatalogHidden hidden)
    {
        var presetNames = _presets.GetPresets(LibraryPresetKind.Filter).ToDictionary(preset => preset.Id, preset => preset.Name);
        var playlistNames = _host.Session.ReadPlaylists().ToDictionary(playlist => playlist.Id, playlist => playlist.Name);
        return _host.Session.TagNames(hidden.TagIds).Select(name => "tag " + name)
            .Concat(hidden.CategoryIds.Select(id => "category " + id))
            .Concat(hidden.PresetIds.Select(id => "preset " + presetNames.GetValueOrDefault(id, id)))
            .Concat(hidden.PlaylistIds.Select(id => "playlist " + playlistNames.GetValueOrDefault(id, id)))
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
