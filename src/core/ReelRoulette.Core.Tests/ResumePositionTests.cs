using System.Text.Json;
using ReelRoulette.Core.Library;
using ReelRoulette.Server.Contracts;
using ReelRoulette.Server.Hosting;
using ReelRoulette.Server.Services;
using Xunit;

namespace ReelRoulette.Core.Tests;

/// <summary>Where each video was left, kept in the catalog by the resume settings.</summary>
public sealed class ResumePositionTests : IDisposable
{
    private static readonly TimeSpan Movie = TimeSpan.FromHours(2);
    private static readonly DateTimeOffset Start = new(2026, 12, 9, 20, 0, 0, TimeSpan.Zero);

    private readonly TempDirectory _dir = new();
    private readonly TestClock _clock = new(Start);
    private readonly CoreSettingsService _settings;
    private readonly ResumePositionService _resume;

    public ResumePositionTests()
    {
        CatalogSeed.Write(
            _dir.Path,
            sources: [new SeedSource("films", "/films", "Films"), new SeedSource("clips", "/clips", "Clips")],
            items:
            [
                new SeedItem("movie", "/films/Movie.mkv") { SourceId = "films" },
                new SeedItem("sequel", "/films/Sequel.mkv") { SourceId = "films" },
                new SeedItem("clip", "/clips/Clip.mp4") { SourceId = "clips" },
                new SeedItem("photo", "/clips/Photo.jpg") { SourceId = "clips", MediaType = 1 }
            ]);
        _settings = new CoreSettingsService(new ServerRuntimeOptions(), TestLog.Logger<CoreSettingsService>(_dir.Path), _dir.Path);
        _resume = Open();
    }

    [Fact]
    public void ASavedPlace_IsKeptWithItsDurationAndTime_AcrossARestart()
    {
        Assert.Equal(ResumePositionSaveOutcome.Saved, _resume.Save("movie", TimeSpan.FromMinutes(30), Movie));

        var restarted = Open();

        Assert.Equal(new CatalogResumePosition(TimeSpan.FromMinutes(30), Movie, Start.UtcDateTime), Place(restarted, "movie"));
    }

    [Fact]
    public void ALaterSave_ReplacesThePlace()
    {
        _resume.Save("movie", TimeSpan.FromMinutes(30), Movie);
        _clock.Advance(TimeSpan.FromMinutes(10));

        Assert.Equal(ResumePositionSaveOutcome.Saved, _resume.Save("movie", TimeSpan.FromMinutes(40), Movie));

        Assert.Equal(new CatalogResumePosition(TimeSpan.FromMinutes(40), Movie, _clock.Now.UtcDateTime), Place(_resume, "movie"));
    }

    // The default end window is a movie's last 10%: its last 12 minutes.
    [Fact]
    public void ASaveInTheEndWindow_CountsAsFinished_AndClearsThePlace()
    {
        _resume.Save("movie", TimeSpan.FromMinutes(30), Movie);
        Assert.Equal(ResumePositionSaveOutcome.Saved, _resume.Save("movie", TimeSpan.FromMinutes(107.9), Movie));

        Assert.Equal(ResumePositionSaveOutcome.Cleared, _resume.Save("movie", TimeSpan.FromMinutes(108), Movie));

        Assert.Null(Place(_resume, "movie"));
        Assert.Equal(ResumePositionSaveOutcome.Unchanged, _resume.Save("movie", Movie, Movie));
    }

    // The default start window is a movie's first 5%: its first 6 minutes.
    [Fact]
    public void ASaveInTheStartWindow_ChangesNothing_AndKeepsThePlaceSaved()
    {
        Assert.Equal(ResumePositionSaveOutcome.Unchanged, _resume.Save("sequel", TimeSpan.FromMinutes(5.9), Movie));
        Assert.Null(Place(_resume, "sequel"));
        _resume.Save("movie", TimeSpan.FromMinutes(30), Movie);

        Assert.Equal(ResumePositionSaveOutcome.Unchanged, _resume.Save("movie", TimeSpan.FromMinutes(1), Movie));

        Assert.Equal(TimeSpan.FromMinutes(30), Place(_resume, "movie")!.Position);
        Assert.Equal(ResumePositionSaveOutcome.Saved, _resume.Save("sequel", TimeSpan.FromMinutes(6), Movie));
    }

    // The default minimum length is 5 minutes.
    [Fact]
    public void AVideoShorterThanTheMinimumLength_KeepsNoPlace_UntilTheMinimumAllowsIt()
    {
        Assert.Equal(ResumePositionSaveOutcome.Unchanged, _resume.Save("clip", TimeSpan.FromMinutes(2), TimeSpan.FromMinutes(4.9)));
        Assert.Null(Place(_resume, "clip"));
        Assert.Equal(ResumePositionSaveOutcome.Saved, _resume.Save("clip", TimeSpan.FromMinutes(2), TimeSpan.FromMinutes(5)));

        _settings.UpdateResumeSettings(new ResumeSettingsUpdateRequest { MinimumLengthMinutes = 0 });

        Assert.Equal(ResumePositionSaveOutcome.Saved, _resume.Save("clip", TimeSpan.FromSeconds(20), TimeSpan.FromSeconds(40)));
        Assert.Equal(TimeSpan.FromSeconds(20), Place(_resume, "clip")!.Position);
    }

    [Fact]
    public void TheWindows_FollowTheResumeSettings()
    {
        _settings.UpdateResumeSettings(new ResumeSettingsUpdateRequest { StartWindowPercent = 0, EndWindowPercent = 25 });

        Assert.Equal(ResumePositionSaveOutcome.Saved, _resume.Save("movie", TimeSpan.FromSeconds(1), Movie));
        Assert.Equal(ResumePositionSaveOutcome.Cleared, _resume.Save("movie", TimeSpan.FromMinutes(90), Movie));
    }

    [Fact]
    public void APlaceOlderThanTheRetention_IsSkipped_AndTheNextSaveRemovesIt()
    {
        _resume.Save("movie", TimeSpan.FromMinutes(30), Movie);
        _clock.Advance(TimeSpan.FromDays(365));
        Assert.NotNull(Place(_resume, "movie"));

        _clock.Advance(TimeSpan.FromMinutes(1));

        Assert.Null(Place(_resume, "movie"));
        _resume.Save("sequel", TimeSpan.FromMinutes(30), Movie);
        _settings.UpdateResumeSettings(new ResumeSettingsUpdateRequest { RetentionDays = 3650 });
        Assert.Null(Place(_resume, "movie"));
        Assert.NotNull(Place(_resume, "sequel"));
    }

    [Fact]
    public void WhileResumeIsOff_ASaveChangesNothing_AndNoPlaceIsRead_UntilItIsBackOn()
    {
        _resume.Save("movie", TimeSpan.FromMinutes(30), Movie);
        _settings.UpdateResumeSettings(new ResumeSettingsUpdateRequest { Enabled = false });

        Assert.Equal(ResumePositionSaveOutcome.Unchanged, _resume.Save("movie", TimeSpan.FromMinutes(60), Movie));
        Assert.Equal(ResumePositionSaveOutcome.Unchanged, _resume.Save("movie", Movie, Movie));
        Assert.Null(Place(_resume, "movie"));

        _settings.UpdateResumeSettings(new ResumeSettingsUpdateRequest { Enabled = true });

        Assert.Equal(TimeSpan.FromMinutes(30), Place(_resume, "movie")!.Position);
    }

    [Theory]
    [InlineData("photo")]
    [InlineData("gone")]
    public void APhotoOrAnIdNoItemHas_KeepsNoPlace(string id)
    {
        Assert.Equal(ResumePositionSaveOutcome.Unchanged, _resume.Save(id, TimeSpan.FromMinutes(30), Movie));

        Assert.Null(Place(_resume, id));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void RemovingAVideo_OrItsSource_RemovesItsPlace(bool removeSource)
    {
        _resume.Save("movie", TimeSpan.FromMinutes(30), Movie);
        _resume.Save("clip", TimeSpan.FromMinutes(3), TimeSpan.FromMinutes(10));
        var session = CatalogOpen.Host(_dir.Path).Session;

        if (removeSource)
        {
            Assert.NotNull(session.RemoveSource("films"));
        }
        else
        {
            Assert.Equal(["movie"], session.DeleteItems(["movie"]));
        }

        Assert.Equal(["clip"], _resume.Read(["movie", "clip"]).Keys);
    }

    // The WebUI's inEndWindow reads the same fixture, so a play counts where a saved place counts the video as finished.
    [Fact]
    public void InEndWindow_AgreesWithEveryCaseOfTheSharedFixture()
    {
        using var fixture = JsonDocument.Parse(File.ReadAllText(OpenApiSpec.RepoPath("shared", "fixtures", "resume-end-window.json")));
        var cases = fixture.RootElement.EnumerateArray().ToList();
        Assert.NotEmpty(cases);
        foreach (var testCase in cases)
        {
            var name = testCase.GetProperty("name").GetString();
            var inEndWindow = ResumePositionService.InEndWindow(
                TimeSpan.FromSeconds(testCase.GetProperty("positionSeconds").GetDouble()),
                TimeSpan.FromSeconds(testCase.GetProperty("durationSeconds").GetDouble()),
                testCase.GetProperty("endWindowPercent").GetInt32());

            Assert.True(inEndWindow == testCase.GetProperty("inEndWindow").GetBoolean(), $"{name}: in the end window is {inEndWindow}.");
        }
    }

    private ResumePositionService Open() =>
        new(CatalogOpen.Host(_dir.Path), _settings, _clock, TestLog.Logger<ResumePositionService>(_dir.Path));

    private static CatalogResumePosition? Place(ResumePositionService resume, string id) =>
        resume.Read([id]).TryGetValue(id, out var place) ? place : null;

    public void Dispose() => _dir.Dispose();
}
