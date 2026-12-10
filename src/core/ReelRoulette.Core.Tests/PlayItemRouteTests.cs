using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Logging.Abstractions;
using ReelRoulette.Core.Library;
using ReelRoulette.Server.Contracts;
using ReelRoulette.Server.Hosting;
using ReelRoulette.Server.Services;
using Xunit;

namespace ReelRoulette.Core.Tests;

/// <summary>The play route, which answers the item to play and records no play.</summary>
public sealed class PlayItemRouteTests : IDisposable
{
    private readonly string _appData = Path.Combine(Path.GetTempPath(), "reelroulette-play-orchestration", Guid.NewGuid().ToString("N"));

    public PlayItemRouteTests()
    {
        Directory.CreateDirectory(_appData);
    }

    // A play counts once its media starts, which the WebUI records through record-playback, so the play itself, for a
    // library play, a history step, or a reload's reopen alike, records nothing.
    [Fact]
    public void PlayItem_AnswersTheItemToPlay_WithoutCountingAPlayOrPublishing()
    {
        var (host, playback) = SeedPlayableItem();

        var result = ServerHostComposition.PlayItem("orch-item", playback, ResumeTestSupport.Service(host, _appData));

        Assert.Equal(StatusCodes.Status200OK, Assert.IsAssignableFrom<IStatusCodeHttpResult>(result).StatusCode);
        var response = Assert.IsType<PlaybackItemResponse>(Assert.IsAssignableFrom<IValueHttpResult>(result).Value);
        Assert.Equal("orch-item", response.ItemId);
        Assert.False(string.IsNullOrEmpty(response.MediaUrl));
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(response), "PlaybackItemResponse");
        Assert.Equal(0, host.Session.ReadItemState("orch-item")!.PlayCount);
        Assert.Null(host.Session.ReadItemState("orch-item")!.LastPlayedUtc);
    }

    public void Dispose()
    {
        if (Directory.Exists(_appData))
        {
            Directory.Delete(_appData, recursive: true);
        }
    }

    private (LibraryCatalogHost Host, LibraryPlaybackService Playback) SeedPlayableItem()
    {
        var mediaPath = Path.Combine(_appData, "clip.mp4");
        File.WriteAllBytes(mediaPath, [0x01]);
        CatalogSeed.Write(
            _appData,
            sources: [new SeedSource("s1", _appData)],
            // A title, so the answer carries every field its schema names.
            items: [new SeedItem("orch-item", mediaPath) { SourceId = "s1", FileName = "clip.mp4", Metadata = new ItemMetadata { Title = "Clip" } }]);
        var host = CatalogOpen.Host(_appData);
        return (host, new LibraryPlaybackService(new ServerMediaTokenStore(), NullLogger<LibraryPlaybackService>.Instance, host));
    }
}
