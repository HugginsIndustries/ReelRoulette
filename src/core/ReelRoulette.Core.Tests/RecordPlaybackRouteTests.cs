using System.Text.Json;
using Microsoft.AspNetCore.Http;
using ReelRoulette.Core.Library;
using ReelRoulette.Server.Contracts;
using ReelRoulette.Server.Hosting;
using ReelRoulette.Server.Services;
using Xunit;

namespace ReelRoulette.Core.Tests;

/// <summary><c>POST /api/record-playback</c> with and without the play's time, <c>playedAtUtc</c>.</summary>
public sealed class RecordPlaybackRouteTests : IDisposable
{
    private static readonly DateTimeOffset Now = new(2026, 12, 13, 12, 0, 0, TimeSpan.Zero);
    private readonly TempDirectory _dir = new();
    private readonly TestClock _clock = new(Now);
    private readonly ServerStateService _state = new();
    private readonly LibraryCatalogHost _host;
    private readonly LibraryOperationsService _operations;

    public RecordPlaybackRouteTests()
    {
        CatalogSeed.Write(
            _dir.Path,
            items:
            [
                new SeedItem("new", Path.Combine(_dir.Path, "new.mp4")),
                new SeedItem("played", Path.Combine(_dir.Path, "played.mp4")) { PlayCount = 3, LastPlayedUtc = new DateTime(2025, 1, 1, 12, 0, 0, DateTimeKind.Utc) }
            ]);
        _host = CatalogOpen.Host(_dir.Path);
        _operations = new LibraryOperationsService(_host, TestLog.Logger<LibraryOperationsService>(_dir.Path));
    }

    public void Dispose() => _dir.Dispose();

    [Theory]
    [InlineData("2024-05-02T21:00:00Z", "2024-05-02T21:00:00.0000000Z")]
    [InlineData("2024-05-02T23:00:00+02:00", "2024-05-02T21:00:00.0000000Z")]
    [InlineData("2024-05-02T16:00-05:00", "2024-05-02T21:00:00.0000000Z")]
    [InlineData("2024-05-02T21:00:00.123456+00:00", "2024-05-02T21:00:00.1234560Z")]
    public void PastPlayedAtUtc_WithZOrAnOffset_RecordsOnePlayAtThatUtcTime(string playedAtUtc, string expectedUtc)
    {
        var expected = DateTime.Parse(expectedUtc, null, System.Globalization.DateTimeStyles.RoundtripKind);
        var request = Send("new", playedAtUtc);

        var response = Assert.IsType<RecordPlaybackResponse>(Value(Record(request)));

        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(request), "RecordPlaybackRequest");
        Assert.Equal(1, response.PlayCount);
        Assert.Equal(expected, response.LastPlayedUtc);
        var payload = PublishedPlay();
        Assert.Equal(expected, payload.LastPlayedUtc);
        Assert.Null(payload.PreviousLastPlayedUtc);
        Assert.Equal([$"new at {expectedUtc}"], CatalogSeed.ReadPlaybackHistory(_host.Session.DatabasePath));
    }

    [Fact]
    public void PlayedAtUtcOlderThanLastPlayed_AnswersAndPublishesTheUnchangedLastPlayed()
    {
        var kept = new DateTime(2025, 1, 1, 12, 0, 0, DateTimeKind.Utc);

        var response = Assert.IsType<RecordPlaybackResponse>(Value(Record(Send("played", "2024-05-02T21:00:00Z"))));

        Assert.Equal(4, response.PlayCount);
        Assert.Equal(kept, response.LastPlayedUtc);
        var payload = PublishedPlay();
        Assert.Equal(4, payload.PlayCount);
        Assert.Equal(kept, payload.LastPlayedUtc);
        Assert.Equal(kept, payload.PreviousLastPlayedUtc);
        Assert.Equal(["played at 2024-05-02T21:00:00.0000000Z"], CatalogSeed.ReadPlaybackHistory(_host.Session.DatabasePath));
    }

    [Fact]
    public void WithoutPlayedAtUtc_RecordsThePlayAtTheServersClock()
    {
        var response = Assert.IsType<RecordPlaybackResponse>(Value(Record(Send("new", playedAtUtc: null))));

        Assert.Equal(1, response.PlayCount);
        Assert.Equal(Now.UtcDateTime, response.LastPlayedUtc);
        Assert.Equal(["new at 2026-12-13T12:00:00.0000000Z"], CatalogSeed.ReadPlaybackHistory(_host.Session.DatabasePath));
    }

    [Fact]
    public void PlayedAtUtc_UpToFiveMinutesAhead_IsRecordedAtThatTime()
    {
        var response = Assert.IsType<RecordPlaybackResponse>(Value(Record(Send("new", "2026-12-13T14:05:00+02:00"))));

        Assert.Equal(Now.AddMinutes(5).UtcDateTime, response.LastPlayedUtc);
    }

    [Theory]
    [InlineData("2024-05-02T21:00:00", ServerHostComposition.PlayedAtNeedsOffset)]
    [InlineData("2024-05-02T21:00", ServerHostComposition.PlayedAtNeedsOffset)]
    [InlineData("2024-05-02", ServerHostComposition.PlayedAtNotATime)]
    [InlineData("2024-05-02 21:00:00Z", ServerHostComposition.PlayedAtNotATime)]
    [InlineData("May 2, 2024 21:00 +02:00", ServerHostComposition.PlayedAtNotATime)]
    [InlineData("", ServerHostComposition.PlayedAtNotATime)]
    [InlineData("2026-12-13T12:05:01Z", ServerHostComposition.PlayedAtInTheFuture)]
    [InlineData("2026-12-13T14:05:01+02:00", ServerHostComposition.PlayedAtInTheFuture)]
    public void PlayedAtUtc_WithNoOffset_ThatDoesNotParse_OrMoreThanFiveMinutesAhead_IsRefused_AndRecordsNothing(string playedAtUtc, string refusal)
    {
        var result = Record(Send("new", playedAtUtc));

        Assert.Equal(StatusCodes.Status400BadRequest, Assert.IsAssignableFrom<IStatusCodeHttpResult>(result).StatusCode);
        Assert.Equal(refusal, JsonSerializer.SerializeToElement(Value(result)).GetProperty("error").GetString());
        Assert.Equal(0, _host.Session.ReadItemState("new")!.PlayCount);
        Assert.Empty(CatalogSeed.ReadPlaybackHistory(_host.Session.DatabasePath));
        Assert.DoesNotContain(_state.GetReplayAfter(0).Events, envelope => envelope.EventType == "playbackRecorded");
    }

    /// <summary>A request as the API sends it, so the field's JSON name is what binds.</summary>
    private static RecordPlaybackRequest Send(string itemId, string? playedAtUtc) =>
        JsonSerializer.Deserialize<RecordPlaybackRequest>(
            JsonSerializer.Serialize(new Dictionary<string, string?> { ["itemId"] = itemId, ["playedAtUtc"] = playedAtUtc }),
            OpenApiSpec.ServerJsonOptions)!;

    private IResult Record(RecordPlaybackRequest request) => ServerHostComposition.RecordPlayback(request, _state, _operations, _clock);

    private PlaybackRecordedPayload PublishedPlay() =>
        Assert.IsType<PlaybackRecordedPayload>(Assert.Single(_state.GetReplayAfter(0).Events, envelope => envelope.EventType == "playbackRecorded").Payload);

    private static object? Value(IResult result) => Assert.IsAssignableFrom<IValueHttpResult>(result).Value;
}
