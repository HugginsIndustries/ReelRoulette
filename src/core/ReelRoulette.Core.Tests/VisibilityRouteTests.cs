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
/// The routes that set which profiles show a tag, category, or preset: the tag, category, and preset creates, which show
/// it in every profile, the visibility route, a profile write's hidden lists, and the preset update's <c>profileId</c>,
/// each checked against shared/api/openapi.yaml.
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
            tags: [new SeedTag("Ann", "people", "ann"), new SeedTag("Paris", "places", "paris")],
            presets: [new SeedPreset("Night", """{"includedTagIds":["ann","paris"]}""")]);
        var host = CatalogOpen.Host(_dataDir);
        _presets = new LibraryPresetService(_state, host);
        _profiles = new LibraryProfileService(host, _state);
        _operations = new LibraryOperationsService(host, new ServerLogService(_dataDir));
        _kids = CreatedProfile(new AddProfileRequest { Name = "Kids", Color = "#3e7bfa" });
        _travel = CreatedProfile(new AddProfileRequest { Name = "Travel", Color = "#f5c518" });
    }

    [Fact]
    public void EachCreate_ShowsEverywhere_AndPublishesNoProfilesChanged()
    {
        var revision = _state.GetCurrentRevision();
        var tag = new CreateTagRequest { Id = "cid", Name = "Cid", CategoryId = "people" };
        var category = new UpsertCategoryRequest { Id = "pets", Name = "Pets" };
        var preset = new AddPresetRequest { Kind = "filter", Name = "All", FilterState = Filter("""{"onlyUnrated":true}"""), ClientId = "client-1" };
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(tag), "CreateTagRequest");
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(category), "UpsertCategoryRequest");
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(preset), "AddPresetRequest");

        ServerHostComposition.CreateTag(tag, _state, _operations);
        ServerHostComposition.UpsertCategory(category, _state, _operations);
        ServerHostComposition.AddPreset(preset, _presets);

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
                new VisibilityChange { Kind = "tag", Id = "zed" },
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
        Assert.Equal(["preset Night", "tag ann"], Hides(_travel));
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
            Refused(new VisibilityChange { Kind = "tag", Id = "ann" }, new VisibilityChange { Kind = "source", Id = "src-a" }));
        Assert.Equal((StatusCodes.Status404NotFound, "That tag no longer exists."), Refused(new VisibilityChange { Kind = "tag", Id = "zed" }));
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
            HiddenTagIds = ["ann"],
            HiddenCategoryIds = ["places"],
            HiddenPresetIds = [],
            ClientId = "client-1"
        };
        var update = new UpdateProfileRequest { HiddenTagIds = [], HiddenPresetIds = [PresetId("Night")] };
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(create), "AddProfileRequest");
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(update), "UpdateProfileRequest");

        var pets = CreatedProfile(create);
        Assert.Equal(["category places", "tag ann"], Hides(pets));
        Assert.Equal(StatusCodes.Status200OK, Status(ServerHostComposition.UpdateProfile(pets, update, _profiles)));
        Assert.Equal(["category places", "preset Night"], Hides(pets));

        Assert.Equal(
            (StatusCodes.Status400BadRequest, "The default profile always shows every tag, category, and preset."),
            Refusal(ServerHostComposition.UpdateProfile(LibraryCatalogStore.DefaultProfileId, new UpdateProfileRequest { HiddenTagIds = ["ann"] }, _profiles)));
    }

    [Fact]
    public void TheProfileListAndProfilesChanged_CarryWhatEachProfile_AndAProfileAddedLater_Hides()
    {
        _profiles.SetVisibility([new(LibraryCatalogVisibilityKind.Tag, "ann", false, [_kids])], null);
        var revision = _state.GetCurrentRevision();
        _profiles.SetVisibility([new(LibraryCatalogVisibilityKind.Category, "places", true, [])], null);

        var list = _profiles.GetProfileList();
        Assert.Equal(
            ["Main tags= categories= presets=", "Kids tags= categories=places presets=", "Travel tags=ann categories=places presets="],
            list.Profiles.Select(profile =>
                $"{profile.Name} tags={string.Join(",", profile.HiddenTagIds)} categories={string.Join(",", profile.HiddenCategoryIds)} presets={string.Join(",", profile.HiddenPresetIds)}"));
        Assert.Equal(["ann"], list.NewProfiles.HiddenTagIds);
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
    public void AProfileWrite_AnswersWithWhatTheProfileHides_LeavingOutATagTheCatalogDoesntHave()
    {
        var created = ServerHostComposition.AddProfile(new AddProfileRequest { Name = "Pets", Color = "#30a46c", HiddenTagIds = ["ann", "gone"] }, _profiles);

        var profile = Assert.IsType<ProfileResponse>(Value(created));
        Assert.Equal(["ann"], profile.HiddenTagIds);
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(profile), "ProfileResponse");
    }

    [Fact]
    public void PresetUpdate_WithAProfileId_KeepsTheConditionsOnWhatItHides()
    {
        var night = PresetId("Night");
        _profiles.UpdateProfile(_kids, new ProfileUpdate { Hidden = new ProfileHiddenLists { CategoryIds = ["places"] } }, null);
        var update = new UpdatePresetRequest { FilterState = Filter("""{"includedTagIds":["ann"],"favoritesMode":"only"}"""), ProfileId = _kids };
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(update), "UpdatePresetRequest");

        var kept = Assert.IsType<PresetResponse>(Value(ServerHostComposition.UpdatePreset(night, update, _presets, _profiles)));
        Assert.Equal("""{"includedTagIds":["ann","paris"],"favoritesMode":"only"}""", JsonSerializer.Serialize(kept.FilterState));

        update.ProfileId = null;
        var posted = Assert.IsType<PresetResponse>(Value(ServerHostComposition.UpdatePreset(night, update, _presets, _profiles)));
        Assert.Equal("""{"includedTagIds":["ann"],"favoritesMode":"only"}""", JsonSerializer.Serialize(posted.FilterState));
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

    /// <summary>What a profile hides, as the profile list gives it, as "kind id" lines in order, presets by name.</summary>
    private List<string> Hides(string profileId)
    {
        var profile = _profiles.GetProfileList().Profiles.Single(candidate => candidate.Id == profileId);
        var presetNames = _presets.GetPresets(LibraryPresetKind.Filter).ToDictionary(preset => preset.Id, preset => preset.Name);
        return profile.HiddenTagIds.Select(id => "tag " + id)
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
