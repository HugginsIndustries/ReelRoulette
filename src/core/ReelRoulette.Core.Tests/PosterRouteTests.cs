using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using ReelRoulette.Core.Library;
using ReelRoulette.Server.Contracts;
using ReelRoulette.Server.Hosting;
using ReelRoulette.Server.Services;
using Xunit;

namespace ReelRoulette.Core.Tests;

/// <summary>
/// Movies' posters as the API serves them: <c>GET /api/poster/{itemId}</c>, cached by version as a thumbnail is, and a
/// list query's poster fields, each checked against shared/api/openapi.yaml.
/// </summary>
public sealed class PosterRouteTests : IDisposable
{
    private readonly string _appData = Path.Combine(Path.GetTempPath(), "reelroulette-poster-route-tests", Guid.NewGuid().ToString("N"));
    private readonly MoviePosterStore _posters;
    private readonly ResumePositionService _resume;
    private readonly LibraryOperationsService _operations;
    private readonly LibraryProfileService _profiles;
    private readonly RefreshPipelineService _refresh;

    /// <summary>A source of movies holding two movies.</summary>
    public PosterRouteTests()
    {
        CatalogSeed.Write(
            _appData,
            sources: [new SeedSource("movies", "/media/movies", Contents: SourceContents.Movies)],
            items:
            [
                new SeedItem("m1", "/media/movies/One {tmdb-1}/One.mkv") { SourceId = "movies", RelativePath = "One {tmdb-1}/One.mkv" },
                new SeedItem("m2", "/media/movies/Two {tmdb-2}/Two.mkv") { SourceId = "movies", RelativePath = "Two {tmdb-2}/Two.mkv" }
            ]);
        var host = CatalogOpen.Host(_appData);
        var state = new ServerStateService();
        var settings = new CoreSettingsService(new ServerRuntimeOptions(), TestLog.Logger<CoreSettingsService>(_appData), _appData);
        _posters = new MoviePosterStore(LibraryCatalogHost.LocalThumbnailDirectory(_appData));
        _operations = new LibraryOperationsService(host, TestLog.Logger<LibraryOperationsService>(_appData));
        _resume = ResumeTestSupport.Service(host, _appData);
        _profiles = new LibraryProfileService(host, state);
        _refresh = new RefreshPipelineService(
            state,
            TestLog.Logger<RefreshPipelineService>(_appData),
            settings,
            host,
            TmdbTestSupport.Service(host, settings, state, _appData, posters: _posters),
            new VideoProbeService(NullLogger<VideoProbeService>.Instance),
            _appData);
    }

    public void Dispose()
    {
        if (Directory.Exists(_appData))
        {
            Directory.Delete(_appData, recursive: true);
        }
    }

    [Fact]
    public void AListQuerysItems_CarryTheirPostersVersionAndSize_OnlyWhileAPosterIsKept()
    {
        _posters.Save("m1", TestImages.Jpeg(34, 51));

        var items = QueryItems();

        var version = ServedImage.Version(new FileInfo(_posters.PathOf("m1")));
        Assert.Equal((version, 34, 51), PosterFields(items["m1"]));
        Assert.Equal((null, null, null), PosterFields(items["m2"]));
        var properties = OpenApiSpec.ReadSchemaProperties("LibraryProjectionItem");
        Assert.All(items.Values, item => Assert.Subset(properties, item.Select(field => field.Key).ToHashSet()));

        _posters.Remove("m1");

        Assert.Equal((null, null, null), PosterFields(QueryItems()["m1"]));
    }

    [Fact]
    public async Task APosterRequestedAtItsListedVersion_IsCachedUntilItChanges()
    {
        var jpeg = TestImages.Jpeg(34, 51);
        _posters.Save("m1", jpeg);
        var version = PosterFields(QueryItems()["m1"]).Version;

        var response = await SendAsync("m1", version);

        Assert.Equal(StatusCodes.Status200OK, response.StatusCode);
        Assert.Equal("private, max-age=31536000, immutable", response.Headers.CacheControl.ToString());
        Assert.Equal($"\"{version}\"", response.Headers.ETag.ToString());
        Assert.False(string.IsNullOrEmpty(response.Headers.LastModified.ToString()));
        Assert.Equal("image/jpeg", response.ContentType);
        Assert.Equal(jpeg, Body(response));
    }

    [Fact]
    public async Task APosterRequestedWithoutItsVersion_OrAnOldOne_IsCheckedWithTheServerBeforeReuse()
    {
        _posters.Save("m1", TestImages.Jpeg(34, 51));
        var oldVersion = PosterFields(QueryItems()["m1"]).Version;
        var replacement = TestImages.Jpeg(30, 45, shade: 20);
        _posters.Save("m1", replacement);
        var newVersion = PosterFields(QueryItems()["m1"]).Version;
        Assert.NotEqual(oldVersion, newVersion);

        foreach (var version in new[] { null, oldVersion })
        {
            var response = await SendAsync("m1", version);

            Assert.Equal(StatusCodes.Status200OK, response.StatusCode);
            Assert.Equal("no-cache", response.Headers.CacheControl.ToString());
            Assert.Equal($"\"{newVersion}\"", response.Headers.ETag.ToString());
            Assert.Equal(replacement, Body(response));
        }
    }

    [Fact]
    public async Task AnUnchangedPosterTheClientAlreadyHas_IsNotSentAgain()
    {
        _posters.Save("m1", TestImages.Jpeg(34, 51));
        var version = PosterFields(QueryItems()["m1"]).Version;

        var response = await SendAsync("m1", version: null, ifNoneMatch: $"\"{version}\"");

        Assert.Equal(StatusCodes.Status304NotModified, response.StatusCode);
        Assert.Empty(Body(response));
    }

    [Fact]
    public async Task AnItemWithoutAPoster_IsNotFound()
    {
        var response = await SendAsync("m2", version: null);

        Assert.Equal(StatusCodes.Status404NotFound, response.StatusCode);
    }

    // On Windows the route decodes %5C to a backslash, so an id can climb out of the posters' folder or name a drive.
    [Fact]
    public async Task AnIdThatNamesAFileOutsideThePostersFolder_IsNotFound()
    {
        var outside = Path.Combine(_appData, "thumbnails", "outside");
        Directory.CreateDirectory(Path.GetDirectoryName(outside)!);
        File.WriteAllBytes(outside + ".jpg", TestImages.Jpeg(34, 51));

        foreach (var itemId in new[] { "../outside", "..\\outside", outside })
        {
            var response = await SendAsync(itemId, version: null);

            Assert.True(response.StatusCode == StatusCodes.Status404NotFound, $"{itemId} answered {response.StatusCode}");
            Assert.Empty(Body(response));
        }
    }

    /// <summary>The first page of the library query, each item by its id.</summary>
    private Dictionary<string, JsonObject> QueryItems()
    {
        var result = ServerHostComposition.QueryLibrary(new LibraryQueryRequest(), _operations, _refresh, _posters, _resume, _profiles);
        var body = Assert.IsType<JsonObject>(Assert.IsAssignableFrom<IValueHttpResult>(result).Value);
        return body["items"]!.AsArray().Cast<JsonObject>().ToDictionary(item => item["id"]!.GetValue<string>());
    }

    private static (string? Version, int? Width, int? Height) PosterFields(JsonObject item) =>
        (item["posterVersion"]?.GetValue<string>(), item["posterWidth"]?.GetValue<int>(), item["posterHeight"]?.GetValue<int>());

    private async Task<HttpResponse> SendAsync(string itemId, string? version, string? ifNoneMatch = null)
    {
        var context = new DefaultHttpContext
        {
            RequestServices = new ServiceCollection().AddLogging().BuildServiceProvider()
        };
        context.Request.Method = HttpMethods.Get;
        if (version != null)
        {
            context.Request.QueryString = QueryString.Create("v", version);
        }

        if (ifNoneMatch != null)
        {
            context.Request.Headers.IfNoneMatch = ifNoneMatch;
        }

        context.Response.Body = new MemoryStream();
        var result = ServerHostComposition.ServePoster(context, itemId, _posters);
        await result.ExecuteAsync(context);
        return context.Response;
    }

    private static byte[] Body(HttpResponse response) => ((MemoryStream)response.Body).ToArray();
}
