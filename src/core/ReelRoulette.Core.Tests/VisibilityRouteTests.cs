using System.Text.Json;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Logging.Abstractions;
using ReelRoulette.Core.Library;
using ReelRoulette.Server.Contracts;
using ReelRoulette.Server.Hosting;
using ReelRoulette.Server.Services;
using Xunit;

namespace ReelRoulette.Core.Tests;

/// <summary>
/// The routes that set which profiles show a tag, category, or preset: the creation choice on the tag, category, and
/// preset creates, the visibility route, a profile write's hidden lists, and the preset update's <c>profileId</c>, each
/// checked against shared/api/openapi.yaml.
/// </summary>
public sealed class VisibilityRouteTests : IDisposable
{
    private readonly string _dataDir = Path.Combine(Path.GetTempPath(), "reelroulette-visibility-route-tests", Guid.NewGuid().ToString("N"));
    private readonly ServerStateService _state = new();
    private readonly LibraryPresetService _presets;
    private readonly LibraryProfileService _profiles;
    private readonly LibraryOperationsService _operations;
    private readonly string _kids;
    private readonly string _travel;

    /// <summary>Ann in People and Paris in Places, the preset Night, and the profiles Kids and Travel.</summary>
    public VisibilityRouteTests()
    {
        CatalogSeed.Write(
            _dataDir,
            categories: [new SeedCategory("people", "People", 0), new SeedCategory("places", "Places", 1)],
            tags: [new SeedTag("Ann", "people"), new SeedTag("Paris", "places")],
            presets: [new SeedPreset("Night", """{"selectedTags":["Ann","Paris"]}""")]);
        var host = CatalogOpen.Host(_dataDir);
        _presets = new LibraryPresetService(_state, host);
        _profiles = new LibraryProfileService(host, _state);
        _operations = new LibraryOperationsService(host, NullLogger<LibraryOperationsService>.Instance, _dataDir);
        _kids = CreatedProfile(new AddProfileRequest { Name = "Kids", Color = "#3e7bfa" });
        _travel = CreatedProfile(new AddProfileRequest { Name = "Travel", Color = "#f5c518" });
    }

    [Fact]
    public void EachCreate_WithAProfile_ShowsOnlyThereAndInTheDefaultProfile_AndPublishesProfilesChanged()
    {
        var tag = new UpsertTagRequest { Name = "Cid", CategoryId = "people", OnlyProfileId = _kids };
        var category = new UpsertCategoryRequest { Id = "pets", Name = "Pets", OnlyProfileId = _kids };
        var preset = new AddPresetRequest { Kind = "filter", Name = "Kids only", FilterState = Filter("""{"onlyUnrated":true}"""), OnlyProfileId = _kids, ClientId = "client-1" };
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(tag), "UpsertTagRequest");
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(category), "UpsertCategoryRequest");
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(preset), "AddPresetRequest");

        // Each create publishes its own profilesChanged, in which Travel already hides what it created.
        var tagEvent = PublishedBy(() => ServerHostComposition.UpsertTag(tag, _state, _operations, _profiles));
        Assert.Null(tagEvent.ClientId);
        Assert.Equal(["Cid"], tagEvent.Profiles.Single(profile => profile.Id == _travel).HiddenTags);
        var categoryEvent = PublishedBy(() => ServerHostComposition.UpsertCategory(category, _state, _operations, _profiles));
        Assert.Null(categoryEvent.ClientId);
        Assert.Equal(["pets"], categoryEvent.Profiles.Single(profile => profile.Id == _travel).HiddenCategoryIds);
        var presetEvent = PublishedBy(() => ServerHostComposition.AddPreset(preset, _presets, _profiles));
        Assert.Equal("client-1", presetEvent.ClientId);
        Assert.Equal([PresetId("Kids only")], presetEvent.Profiles.Single(profile => profile.Id == _travel).HiddenPresetIds);

        Assert.Empty(Hides(_kids));
        Assert.Equal(["category pets", "preset Kids only", "tag Cid"], Hides(_travel));
        Assert.Empty(Hides(LibraryCatalogStore.DefaultProfileId));
    }

    [Fact]
    public void EachCreate_WithoutAProfile_ShowsEverywhere_AndPublishesNoProfilesChanged()
    {
        var revision = _state.GetCurrentRevision();

        ServerHostComposition.UpsertTag(new UpsertTagRequest { Name = "Cid", CategoryId = "people", OnlyProfileId = " " }, _state, _operations, _profiles);
        ServerHostComposition.UpsertCategory(new UpsertCategoryRequest { Id = "pets", Name = "Pets" }, _state, _operations, _profiles);
        ServerHostComposition.AddPreset(new AddPresetRequest { Kind = "filter", Name = "All", FilterState = Filter("""{"onlyUnrated":true}""") }, _presets, _profiles);

        Assert.Empty(Hides(_kids));
        Assert.Empty(Hides(_travel));
        Assert.Empty(ProfileEvents(revision));
    }

    [Fact]
    public void VisibilityRoute_SetsWhichProfilesShowIt_AndAnswersAsItsSchemaSays()
    {
        var request = new SetVisibilityRequest
        {
            Changes =
            [
                new VisibilityChange { Kind = "Tag", Id = " ann ", ShowsInNewProfiles = false, ProfileIds = [_kids] },
                new VisibilityChange { Kind = "tag", Id = "Zed" },
                new VisibilityChange { Kind = "category", Id = "places", ShowsInNewProfiles = true, ProfileIds = [_travel] },
                new VisibilityChange { Kind = "preset", Id = PresetId("Night"), ShowsInNewProfiles = true }
            ],
            ClientId = " client-2 "
        };
        var json = OpenApiSpec.SerializeAsServer(request);
        OpenApiSpec.AssertMatchesSchema(json, "SetVisibilityRequest");
        OpenApiSpec.AssertMatchesSchema(json.GetProperty("changes")[0], "VisibilityChange");

        IResult? result = null;
        var published = PublishedBy(() => result = ServerHostComposition.SetVisibility(request, _profiles));
        Assert.IsNotAssignableFrom<IValueHttpResult>(result);
        Assert.Equal("client-2", published.ClientId);
        Assert.Equal(["category places", "preset Night"], Hides(_kids));
        Assert.Equal(["preset Night", "tag Ann"], Hides(_travel));
    }

    [Fact]
    public void VisibilityRoute_AnswersARefusalWithItsStatusAndTheServersReason()
    {
        (int? Status, string? Error) Refused(params VisibilityChange[] changes) =>
            Refusal(ServerHostComposition.SetVisibility(new SetVisibilityRequest { Changes = [.. changes] }, _profiles));
        var revision = _state.GetCurrentRevision();

        Assert.Equal((StatusCodes.Status400BadRequest, "changes is required"), Refused());
        // A kind that isn't one refuses the whole request.
        Assert.Equal(
            (StatusCodes.Status400BadRequest, "kind must be tag, category, or preset"),
            Refused(new VisibilityChange { Kind = "tag", Id = "Ann" }, new VisibilityChange { Kind = "source", Id = "src-a" }));
        Assert.Equal((StatusCodes.Status404NotFound, "That tag no longer exists."), Refused(new VisibilityChange { Kind = "tag", Id = "Zed" }));
        Assert.Equal((StatusCodes.Status404NotFound, "That preset no longer exists."), Refused(new VisibilityChange { Kind = "preset", Id = "Night" }));
        Assert.Empty(Hides(_kids));
        Assert.Empty(ProfileEvents(revision));
    }

    [Fact]
    public void ProfileWrites_TakeWhatTheProfileHides()
    {
        var create = new AddProfileRequest
        {
            Name = "Pets",
            Color = "#30a46c",
            HiddenTags = ["Ann"],
            HiddenCategoryIds = ["places"],
            HiddenPresetIds = [],
            ClientId = "client-1"
        };
        var update = new UpdateProfileRequest { HiddenTags = [], HiddenPresetIds = [PresetId("Night")] };
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(create), "AddProfileRequest");
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(update), "UpdateProfileRequest");

        var pets = CreatedProfile(create);
        Assert.Equal(["category places", "tag Ann"], Hides(pets));
        Assert.Equal(StatusCodes.Status200OK, Status(ServerHostComposition.UpdateProfile(pets, update, _profiles)));
        Assert.Equal(["category places", "preset Night"], Hides(pets));

        Assert.Equal(
            (StatusCodes.Status400BadRequest, "The default profile always shows every tag, category, and preset."),
            Refusal(ServerHostComposition.UpdateProfile(LibraryCatalogStore.DefaultProfileId, new UpdateProfileRequest { HiddenTags = ["Ann"] }, _profiles)));
    }

    [Fact]
    public void TheProfileListAndProfilesChanged_CarryWhatEachProfile_AndAProfileAddedLater_Hides()
    {
        _profiles.SetVisibility([new(LibraryCatalogVisibilityKind.Tag, "Ann", false, [_kids])], null);
        var revision = _state.GetCurrentRevision();
        _profiles.SetVisibility([new(LibraryCatalogVisibilityKind.Category, "places", true, [])], null);

        var list = _profiles.GetProfileList();
        Assert.Equal(
            ["Main tags= categories= presets=", "Kids tags= categories=places presets=", "Travel tags=Ann categories=places presets="],
            list.Profiles.Select(profile =>
                $"{profile.Name} tags={string.Join(",", profile.HiddenTags)} categories={string.Join(",", profile.HiddenCategoryIds)} presets={string.Join(",", profile.HiddenPresetIds)}"));
        Assert.Equal(["Ann"], list.NewProfiles.HiddenTags);
        Assert.Empty(list.NewProfiles.HiddenCategoryIds);
        Assert.Empty(list.NewProfiles.HiddenPresetIds);
        var json = OpenApiSpec.SerializeAsServer(list);
        OpenApiSpec.AssertMatchesSchema(json, "ProfileListResponse");
        OpenApiSpec.AssertMatchesSchema(json.GetProperty("profiles")[2], "ProfileResponse");
        OpenApiSpec.AssertMatchesSchema(json.GetProperty("newProfiles"), "NewProfilesResponse");

        var published = Assert.Single(ProfileEvents(revision));
        Assert.Equal(JsonSerializer.Serialize(list.NewProfiles), JsonSerializer.Serialize(published.NewProfiles));
        Assert.Equal(JsonSerializer.Serialize(list.Profiles), JsonSerializer.Serialize(published.Profiles));
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(published), "ProfilesChangedPayload");
    }

    [Fact]
    public void AProfileWrite_AnswersWithWhatTheProfileHides_AsTheCatalogNamesIt()
    {
        var created = ServerHostComposition.AddProfile(new AddProfileRequest { Name = "Pets", Color = "#30a46c", HiddenTags = ["ann", "Gone"] }, _profiles);

        Assert.Equal(["Ann"], Assert.IsType<ProfileResponse>(Value(created)).HiddenTags);
    }

    [Fact]
    public void PresetUpdate_WithAProfileId_KeepsTheConditionsOnWhatItHides()
    {
        var night = PresetId("Night");
        _profiles.UpdateProfile(_kids, new ProfileUpdate { Hidden = new ProfileHiddenLists { CategoryIds = ["places"] } }, null);
        var update = new UpdatePresetRequest { FilterState = Filter("""{"selectedTags":["Ann"],"favoritesMode":"only"}"""), ProfileId = _kids };
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(update), "UpdatePresetRequest");

        var kept = Assert.IsType<PresetResponse>(Value(ServerHostComposition.UpdatePreset(night, update, _presets, _profiles)));
        Assert.Equal("""{"selectedTags":["Ann","Paris"],"favoritesMode":"only"}""", JsonSerializer.Serialize(kept.FilterState));

        update.ProfileId = null;
        var posted = Assert.IsType<PresetResponse>(Value(ServerHostComposition.UpdatePreset(night, update, _presets, _profiles)));
        Assert.Equal("""{"selectedTags":["Ann"],"favoritesMode":"only"}""", JsonSerializer.Serialize(posted.FilterState));
    }

    public void Dispose()
    {
        if (Directory.Exists(_dataDir))
        {
            Directory.Delete(_dataDir, recursive: true);
        }
    }

    /// <summary>The one <c>profilesChanged</c> a write that answers 200 publishes.</summary>
    private ProfilesChangedPayload PublishedBy(Func<IResult> write)
    {
        var revision = _state.GetCurrentRevision();
        Assert.Equal(StatusCodes.Status200OK, Status(write()));
        return Assert.Single(ProfileEvents(revision));
    }

    private string CreatedProfile(AddProfileRequest request) =>
        Assert.IsType<ProfileResponse>(Value(ServerHostComposition.AddProfile(request, _profiles))).Id;

    private string PresetId(string name) => _presets.GetPresets(LibraryPresetKind.Filter).Single(preset => preset.Name == name).Id;

    /// <summary>What a profile hides, as the profile list gives it, as "kind name" lines in order, presets by name.</summary>
    private List<string> Hides(string profileId)
    {
        var profile = _profiles.GetProfileList().Profiles.Single(candidate => candidate.Id == profileId);
        var presetNames = _presets.GetPresets(LibraryPresetKind.Filter).ToDictionary(preset => preset.Id, preset => preset.Name);
        return profile.HiddenTags.Select(name => "tag " + name)
            .Concat(profile.HiddenCategoryIds.Select(id => "category " + id))
            .Concat(profile.HiddenPresetIds.Select(id => "preset " + presetNames.GetValueOrDefault(id, id)))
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

    private static (int? Status, string? Error) Refusal(IResult result) => (Status(result), OpenApiSpec.ErrorReason(result));

    private static object? Value(IResult result) => Assert.IsAssignableFrom<IValueHttpResult>(result).Value;

    private static int? Status(IResult result) => Assert.IsAssignableFrom<IStatusCodeHttpResult>(result).StatusCode ?? StatusCodes.Status200OK;

    private static JsonElement Filter(string json)
    {
        using var document = JsonDocument.Parse(json);
        return document.RootElement.Clone();
    }
}
