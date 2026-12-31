using System.Text.Json;
using Microsoft.AspNetCore.Http;
using ReelRoulette.Core.Library;
using ReelRoulette.Server.Contracts;
using ReelRoulette.Server.Hosting;
using ReelRoulette.Server.Services;
using Xunit;

namespace ReelRoulette.Core.Tests;

/// <summary>
/// The playlist routes: each answers a write with the playlist as the request's profile shows it, a refusal with its
/// status and the server's reason, and a write the catalog doesn't take with 500. Their bodies and the playlist event
/// match openapi.yaml.
/// </summary>
public sealed class PlaylistRouteTests : IDisposable
{
    private readonly string _tempDir = Path.Combine(Path.GetTempPath(), "reelroulette-playlist-route-tests", Guid.NewGuid().ToString("N"));
    private readonly ServerStateService _state = new();
    private readonly LibraryPlaylistService _playlists;
    private readonly LibraryProfileService _profiles;
    private readonly string _night;
    private readonly string _kids;

    /// <summary>
    /// a1 and a2 in source A, b1 in source B, off1 in a turned-off source, the preset Night, and the profile Kids, which
    /// shows source A only.
    /// </summary>
    public PlaylistRouteTests()
    {
        CatalogSeed.Write(
            _tempDir,
            sources:
            [
                new SeedSource("src-a", "/media/src-a"),
                new SeedSource("src-b", "/media/src-b"),
                new SeedSource("src-off", "/media/src-off", IsEnabled: false)
            ],
            items: [Item("a1", "src-a"), Item("a2", "src-a"), Item("b1", "src-b"), Item("off1", "src-off")],
            presets: [new SeedPreset("Night", """{"favoritesMode":"only"}""")]);
        var host = CatalogOpen.Host(_tempDir);
        _playlists = new LibraryPlaylistService(_state, host, TestLog.Logger<LibraryPlaylistService>(_tempDir));
        _profiles = new LibraryProfileService(host, _state);
        _night = new LibraryPresetService(_state, host).GetPresets(LibraryPresetKind.Filter).Single().Id;
        _kids = _profiles.CreateProfile("Kids", "#3e7bfa", followsAllSources: false, ["src-a"], null).Profile!.Id;
    }

    [Fact]
    public void PlaylistRoutes_AnswerWithThePlaylistAsWritten_AndTheirBodiesAndEventsMatchTheSpec()
    {
        var revision = _state.GetCurrentRevision();
        var create = Request<AddPlaylistRequest>(
            JsonSerializer.Serialize(new { name = " Road ", itemIds = new[] { "a1", "b1", "a1", "gone" }, filterPresetId = _night, clientId = "client-1" }));
        var entries = Request<UpdatePlaylistRequest>("""{"itemIds":["b1","a2"],"clientId":"client-1"}""");
        var toDefault = Request<UpdatePlaylistRequest>("""{"filterPreset":{"presetId":null}}""");
        var rename = Request<RenamePlaylistRequest>("""{"name":"Trip","clientId":"client-1"}""");
        var delete = Request<DeletePlaylistRequest>("""{"clientId":"client-1"}""");
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(create), "AddPlaylistRequest");
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(entries), "UpdatePlaylistRequest");
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(toDefault), "UpdatePlaylistRequest");
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(toDefault).GetProperty("filterPreset"), "PlaylistFilterPreset");
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(rename), "RenamePlaylistRequest");
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(delete), "DeletePlaylistRequest");

        // Repeats are kept, and an id the library doesn't have is left out.
        var road = Written(ServerHostComposition.AddPlaylist(create, _playlists, _profiles));
        Assert.Equal(("Road", _night, "a1,b1,a1", 0), Describe(road));
        Assert.Equal(("Road", _night, "b1,a2", 0), Describe(Written(Update(road.Id, entries))));
        Assert.Equal(("Road", null, "b1,a2", 0), Describe(Written(Update(road.Id, toDefault))));
        // An update that names neither its entries nor its preset answers with the playlist, and writes nothing.
        Assert.Equal(("Road", null, "b1,a2", 0), Describe(Written(Update(road.Id, new UpdatePlaylistRequest { ClientId = "client-9" }))));
        Assert.Equal(("Trip", null, "b1,a2", 0), Describe(Written(ServerHostComposition.RenamePlaylist(road.Id, rename, _playlists, _profiles))));
        var empty = Written(Add("Empty"));

        var reorder = Request<ReorderPlaylistsRequest>(JsonSerializer.Serialize(new { playlistIds = new[] { empty.Id, road.Id }, clientId = "client-2" }));
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(reorder), "ReorderPlaylistsRequest");
        Assert.Equal(StatusCodes.Status200OK, Status(ServerHostComposition.ReorderPlaylists(reorder, _playlists)));
        Assert.Equal(["Empty", "Trip"], Listed(null).Select(playlist => playlist.Name));
        Assert.Equal(2, CatalogSeed.CountPlaylistEntries(Path.Combine(_tempDir, "library.db")));
        Assert.Equal(StatusCodes.Status200OK, Status(ServerHostComposition.DeletePlaylist(road.Id, delete, _playlists, _profiles)));
        // Its entries go with it.
        Assert.Equal(0, CatalogSeed.CountPlaylistEntries(Path.Combine(_tempDir, "library.db")));
        // A delete may send no body, and names no client.
        Assert.Equal(StatusCodes.Status200OK, Status(ServerHostComposition.DeletePlaylist(empty.Id, null, _playlists, _profiles)));

        Assert.Empty(Listed(null));
        var events = PlaylistEvents(revision);
        Assert.Equal(
            [
                (road.Id, "client-1"),
                (road.Id, "client-1"),
                (road.Id, null),
                (road.Id, "client-1"),
                (empty.Id, null),
                (null, "client-2"),
                (road.Id, "client-1"),
                (empty.Id, null)
            ],
            events.Select(payload => (payload.PlaylistId, payload.ClientId)));
        Assert.All(events, payload => OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(payload), "PlaylistCatalogChangedPayload"));
    }

    [Fact]
    public void PlaylistRoutes_ShowEachPlaylistAsTheRequestsProfileShowsIt()
    {
        var create = Request<AddPlaylistRequest>(
            JsonSerializer.Serialize(new { name = "Mixed", itemIds = new[] { "a1", "b1", "off1", "a2", "off1" }, profileId = _kids }));
        var rename = new RenamePlaylistRequest { Name = "Mix", ProfileId = _kids };
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(rename), "RenamePlaylistRequest");

        // Kids shows source A only, and no profile shows a turned-off source.
        var mixed = Written(ServerHostComposition.AddPlaylist(create, _playlists, _profiles));
        Assert.Equal(("Mixed", null, "a1,a2", 3), Describe(mixed));
        Assert.Equal(("Mix", null, "a1,a2", 3), Describe(Written(ServerHostComposition.RenamePlaylist(mixed.Id, rename, _playlists, _profiles))));
        Assert.Equal([("Mix", null, "a1,b1,a2", 2)], Listed(null).Select(Describe));
        Assert.Equal([("Mix", null, "a1,a2", 3)], Listed(_kids).Select(Describe));
        // A profile the library doesn't have reads as the default one.
        Assert.Equal([("Mix", null, "a1,b1,a2", 2)], Listed("gone").Select(Describe));

        // An update replaces every entry, those the profile doesn't show included.
        var update = new UpdatePlaylistRequest { ItemIds = ["a2"], ProfileId = _kids };
        Assert.Equal(("Mix", null, "a2", 0), Describe(Written(Update(mixed.Id, update))));
        Assert.Equal([("Mix", null, "a2", 0)], Listed(null).Select(Describe));
    }

    [Fact]
    public void PlaylistRoutes_AnswerARefusalWithItsStatusAndTheServersReason()
    {
        var road = Written(Add("Road"));
        var trip = Written(Add("Trip"));
        var before = Listed(null).Select(Describe).ToList();
        var revision = _state.GetCurrentRevision();

        // Another playlist's name, ignoring case, is 409, and an empty name 400.
        Assert.Equal((409, "Another playlist is named \"Road\"."), Refusal(Add("ROAD")));
        Assert.Equal((409, "Another playlist is named \"Road\"."), Refusal(Rename(trip.Id, " road ")));
        Assert.Equal((400, "A playlist needs a name."), Refusal(Add(" ")));
        Assert.Equal((400, "A playlist needs a name."), Refusal(Rename(trip.Id, "")));

        // An id no playlist has is 404, and a playlist's name is not its id.
        IResult[] unknown =
        [
            Update("Road", new UpdatePlaylistRequest { ItemIds = ["a1"] }),
            Rename("Road", "Other"),
            ServerHostComposition.DeletePlaylist("Road", null, _playlists, _profiles)
        ];
        Assert.All(unknown, result => Assert.Equal((404, "That playlist no longer exists."), Refusal(result)));

        // An order that doesn't name every playlist once is 409.
        Assert.Equal((409, "The playlists changed since they were loaded."), Refusal(Reorder(road.Id)));
        Assert.Equal((409, "The playlists changed since they were loaded."), Refusal(Reorder(road.Id, trip.Id, trip.Id)));
        Assert.Equal((409, "The playlists changed since they were loaded."), Refusal(Reorder(road.Id, "gone")));

        Assert.Equal(before, Listed(null).Select(Describe));
        Assert.Empty(PlaylistEvents(revision));

        // A playlist may take its own name in another case.
        Assert.Equal("ROAD", Written(Rename(road.Id, "ROAD")).Name);
    }

    // Another write holds the catalog past the playlist write's busy timeout, so the write throws. Every write goes
    // through the same path, so create and update stand for all five.
    [Fact]
    public void CreateAndUpdate_Answer500WithTheServersReason_WhenTheCatalogWriteThrows()
    {
        var road = Written(Add("Road"));
        var before = Listed(null).Select(Describe).ToList();
        var revision = _state.GetCurrentRevision();

        IResult[] results;
        using (CatalogSeed.HoldWriteLock(Path.Combine(_tempDir, LibraryCatalogStore.DatabaseFileName)))
        {
            results = [Add("Trip"), Update(road.Id, new UpdatePlaylistRequest { ItemIds = ["a1"] })];
        }

        Assert.All(results, result => Assert.Equal((500, "The server couldn't write to the library."), Refusal(result)));
        Assert.Equal(before, Listed(null).Select(Describe));
        Assert.Empty(PlaylistEvents(revision));
        var warnings = TestLog.Lines(_tempDir).Where(line => line.Contains("[warn]", StringComparison.Ordinal)).ToList();
        Assert.Equal(2, warnings.Count);
        Assert.All(warnings, line => Assert.Contains("was not saved.", line, StringComparison.Ordinal));
    }

    public void Dispose()
    {
        if (Directory.Exists(_tempDir))
        {
            Directory.Delete(_tempDir, recursive: true);
        }
    }

    private static SeedItem Item(string id, string sourceId) =>
        new(id, $"/media/{sourceId}/{id}.mp4") { SourceId = sourceId, RelativePath = id + ".mp4" };

    private IResult Add(string name) =>
        ServerHostComposition.AddPlaylist(new AddPlaylistRequest { Name = name, ItemIds = [] }, _playlists, _profiles);

    private IResult Update(string playlistId, UpdatePlaylistRequest request) =>
        ServerHostComposition.UpdatePlaylist(playlistId, request, _playlists, _profiles);

    private IResult Rename(string playlistId, string name) =>
        ServerHostComposition.RenamePlaylist(playlistId, new RenamePlaylistRequest { Name = name }, _playlists, _profiles);

    private IResult Reorder(params string[] playlistIds) =>
        ServerHostComposition.ReorderPlaylists(new ReorderPlaylistsRequest { PlaylistIds = [.. playlistIds] }, _playlists);

    /// <summary>The playlist list as the profile shows it, each checked against the spec's PlaylistResponse.</summary>
    private List<PlaylistResponse> Listed(string? profileId)
    {
        var result = ServerHostComposition.GetPlaylists(profileId, _playlists, _profiles);
        var playlists = Assert.IsType<List<PlaylistResponse>>(Assert.IsAssignableFrom<IValueHttpResult>(result).Value);
        Assert.All(playlists, playlist => OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(playlist), "PlaylistResponse"));
        return playlists;
    }

    /// <summary>The playlist a write answered with, checked against the spec's PlaylistResponse.</summary>
    private static PlaylistResponse Written(IResult result)
    {
        Assert.Equal(StatusCodes.Status200OK, Status(result));
        var playlist = Assert.IsType<PlaylistResponse>(Assert.IsAssignableFrom<IValueHttpResult>(result).Value);
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(playlist), "PlaylistResponse");
        return playlist;
    }

    private static (string Name, string? FilterPresetId, string ItemIds, int HiddenItemCount) Describe(PlaylistResponse playlist) =>
        (playlist.Name, playlist.FilterPresetId, string.Join(",", playlist.ItemIds), playlist.HiddenItemCount);

    private static int? Status(IResult result) => Assert.IsAssignableFrom<IStatusCodeHttpResult>(result).StatusCode;

    private static (int? Status, string? Error) Refusal(IResult result) => (Status(result), OpenApiSpec.ErrorReason(result));

    private static T Request<T>(string json) => JsonSerializer.Deserialize<T>(json, OpenApiSpec.ServerJsonOptions)!;

    private List<PlaylistCatalogChangedPayload> PlaylistEvents(long afterRevision)
    {
        return _state.GetReplayAfter(afterRevision).Events
            .Where(envelope => envelope.EventType == PlaylistCatalogChangedPayload.EventType)
            .Select(envelope => (PlaylistCatalogChangedPayload)envelope.Payload)
            .ToList();
    }
}
