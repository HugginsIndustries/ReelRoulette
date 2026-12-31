using System.Net;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using ReelRoulette.Core.Library;
using ReelRoulette.Server.Auth;
using ReelRoulette.Server.Contracts;
using ReelRoulette.Server.Hosting;
using ReelRoulette.Server.Services;
using Xunit;

namespace ReelRoulette.Core.Tests;

/// <summary>
/// The source routes: listing, the typed folder check, add, update, enable and disable, and remove, each an admin
/// action with its event, checked against shared/api/openapi.yaml.
/// </summary>
public sealed class SourceRouteTests : IDisposable
{
    private const string AdminOnly = "Managing sources is an admin action, which needs the server's control token.";
    private static readonly IPAddress LanClient = IPAddress.Parse("192.168.1.90");
    private static readonly IPAddress ServerLanAddress = IPAddress.Parse("192.168.1.10");

    private readonly string _tempDir = Path.Combine(Path.GetTempPath(), "rr-source-route-tests", Guid.NewGuid().ToString("N"));
    private readonly string _dataDir;
    private readonly string _mediaDir;
    private readonly ServerRuntimeOptions _options = new();
    private readonly ServerSessionStore _sessions = new();
    private readonly CoreSettingsService _settings;
    private readonly ServerStateService _state = new();

    public SourceRouteTests()
    {
        _dataDir = Path.Combine(_tempDir, "data");
        _mediaDir = Path.Combine(_tempDir, "media");
        Directory.CreateDirectory(_dataDir);
        Directory.CreateDirectory(_mediaDir);
        _settings = new CoreSettingsService(_options, TestLog.Logger<CoreSettingsService>(_dataDir), _dataDir);
    }

    public void Dispose()
    {
        try
        {
            Directory.Delete(_tempDir, recursive: true);
        }
        catch (IOException)
        {
        }
    }

    [Fact]
    public void GetSources_ListsTheCatalogsSourcesByName_WithTheFolderNameForOneWithoutAName()
    {
        CatalogSeed.Write(
            _dataDir,
            sources:
            [
                new SeedSource("src-z", Folder("Zoo"), "Zoo"),
                new SeedSource("src-a", Folder("Archive") + Path.DirectorySeparatorChar, IsEnabled: false),
                new SeedSource("src-m", Folder("Media"), "media")
            ]);

        var listed = Create().Sources.GetSources();

        Assert.Equal(["src-a", "src-m", "src-z"], listed.Select(source => source.Id));
        Assert.Equal(("Archive", false), (listed[0].DisplayName, listed[0].IsEnabled));
        Assert.Equal(Folder("Zoo"), listed[2].RootPath);
        foreach (var source in listed)
        {
            OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(source), "SourceResponse");
        }
    }

    [Fact]
    public void TheSourceListAndTheLibraryStats_OrderTheSourcesAlike_ByTheNameShownIgnoringCase_ThenByFolder()
    {
        // The order added, and the orders by id, by folder, by stored name, and by case all differ from the one expected.
        CatalogSeed.Write(
            _dataDir,
            sources:
            [
                new SeedSource("zoo", Folder("1"), "Zoo"),
                new SeedSource("clips-high", Folder("9"), "Clips"),
                new SeedSource("media", Folder("2"), "media"),
                new SeedSource("drive", @"D:\"),
                new SeedSource("clips-low", Folder("4"), "Clips"),
                new SeedSource("unnamed", Folder("Beach") + Path.DirectorySeparatorChar),
                new SeedSource("archive", Folder("8"), "archive")
            ]);
        var (sources, _, _, host) = Create();

        var listed = sources.GetSources();
        var stats = new LibraryOperationsService(host, TestLog.Logger<LibraryOperationsService>(_dataDir)).GetLibraryStats().Sources;

        Assert.Equal(["archive", "unnamed", "clips-low", "clips-high", "drive", "media", "zoo"], listed.Select(source => source.Id));
        Assert.Equal(["archive", "Beach", "Clips", "Clips", @"D:\", "media", "Zoo"], listed.Select(source => source.DisplayName));
        Assert.Equal(
            listed.Select(source => (source.Id, source.DisplayName)),
            stats.Select(source => (source.SourceId, source.DisplayName)));
    }

    [Fact]
    public void CheckPath_FlagsEachFolderThatCantBeAdded_AndPassesOneThatCan()
    {
        var videos = Folder("Videos", create: true);
        Folder(Path.Combine("Videos", "Clips"), create: true);
        var photos = Folder("Photos", create: true);
        // A source whose folder is missing, as on a share that isn't mounted, is still a source.
        CatalogSeed.Write(
            _dataDir,
            sources: [new SeedSource("videos", videos, "Videos"), new SeedSource("unmounted", Folder("Unmounted"), "Share")]);
        var sources = Create().Sources;
        var notFullPath = OperatingSystem.IsWindows()
            ? @"Use a full path on the server, starting with a drive letter, such as D:\."
            : "Use a full path on the server, starting with /.";

        Assert.Equal(notFullPath, Checked(sources, "media/Photos"));
        Assert.Equal(notFullPath, Checked(sources, "   "));
        Assert.Equal("No folder on the server has that path.", Checked(sources, Folder("Missing")));
        Assert.Equal("That folder is already a source.", Checked(sources, videos + Path.DirectorySeparatorChar));
        Assert.Equal("That folder is already a source.", Checked(sources, Folder("UNMOUNTED")));
        Assert.Equal("That folder is inside the source \"Videos\".", Checked(sources, Path.Combine(videos, "Clips")));
        Assert.Equal("That folder is inside the source \"Share\".", Checked(sources, Path.Combine(Folder("Unmounted"), "Deeper")));
        Assert.Equal("That folder contains the source \"Videos\".", Checked(sources, _mediaDir));
        Assert.Null(Checked(sources, photos));
        Assert.Null(Checked(sources, Path.Combine(videos, "..", "Photos")));

        Assert.Empty(_state.GetReplayAfter(0).Events);
        Assert.Equal(2, sources.GetSources().Count);
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(new SourcePathRequest { RootPath = photos }), "SourcePathRequest");
    }

    [Fact]
    public void CheckPath_AnswersTheNameASourceAddedThereShowsWithoutItsOwn_ForAFullPath()
    {
        var videos = Folder("Videos", create: true);
        CatalogSeed.Write(_dataDir, sources: [new SeedSource("videos", videos, "Videos")]);
        var sources = Create().Sources;

        Assert.Equal("Photos", DefaultNameChecked(sources, Folder("Photos", create: true) + Path.DirectorySeparatorChar));
        Assert.Equal("Photos", DefaultNameChecked(sources, Path.Combine(videos, "..", "Photos")));
        // A folder that can't be added still has the name it would show.
        Assert.Equal("Videos", DefaultNameChecked(sources, videos));
        Assert.Equal("Missing", DefaultNameChecked(sources, Folder("Missing")));
        Assert.Null(DefaultNameChecked(sources, "media/Photos"));
        Assert.Null(DefaultNameChecked(sources, "   "));
    }

    [Fact]
    public void Add_AddsTheFolderEnabledNamedAfterItAndWithItsMediaTypes_PublishesSourceAdded_AndInsertsNoFilesItself()
    {
        var photos = Folder("Photos", create: true);
        File.WriteAllText(Path.Combine(photos, "beach.mp4"), "x");
        CatalogSeed.Write(_dataDir);
        // With refresh runs stopped, only the add itself could bring the folder's files in.
        var (sources, refresh, _, host) = Create();
        refresh.CancelRunsForShutdown();

        var result = AddSource(sources, photos + Path.DirectorySeparatorChar, mediaTypes: SourceMediaTypes.Photos);

        var added = Assert.IsType<SourceResponse>(Value(result));
        Assert.Equal((photos, "Photos", true, "photos"), (added.RootPath, added.DisplayName, added.IsEnabled, added.MediaTypes));
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(added), "SourceResponse");
        OpenApiSpec.AssertMatchesSchema(
            OpenApiSpec.SerializeAsServer(new AddSourceRequest { RootPath = photos, MediaTypes = SourceMediaTypes.Photos, Contents = SourceContents.Any }),
            "AddSourceRequest");
        var listed = Assert.Single(sources.GetSources());
        Assert.Equal((added.Id, "photos"), (listed.Id, listed.MediaTypes));
        Assert.Empty(LibraryCatalogStore.Read(host.Session.DatabasePath).Items);
        Assert.Null(refresh.GetStatus().RunId);

        var envelope = Assert.Single(_state.GetReplayAfter(0).Events);
        Assert.Equal("sourceAdded", envelope.EventType);
        var payload = Assert.IsType<SourceAddedPayload>(envelope.Payload);
        Assert.Equal((added.Id, photos, "Photos"), (payload.Source.Id, payload.Source.RootPath, payload.Source.DisplayName));
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(payload), "SourceAddedPayload");
        Assert.Contains(LogLines(), line => line.EndsWith($"Source added id={added.Id} mediaTypes={added.MediaTypes} contents={added.Contents}.", StringComparison.Ordinal));
    }

    [Fact]
    public async Task Add_StartsARefreshThatBringsInTheFolderFiles_AndTheSourceJoinsOnlyProfilesThatFollowAllSources()
    {
        var kept = Folder("Kept", create: true);
        var photos = Folder("Photos", create: true);
        File.WriteAllText(Path.Combine(photos, "beach.mp4"), "x");
        File.WriteAllText(Path.Combine(photos, "dunes.jpg"), "x");
        File.WriteAllText(Path.Combine(photos, "notes.txt"), "x");
        CatalogSeed.Write(_dataDir, sources: [new SeedSource("kept", kept, "Kept")]);
        var (sources, refresh, profiles, host) = Create();
        var all = profiles.CreateProfile("Travel", "#f5c518", followsAllSources: true, null, null).Profile!.Id;
        var chosen = profiles.CreateProfile("Kids", "#3e7bfa", followsAllSources: false, ["kept"], null).Profile!.Id;

        var added = Assert.IsType<SourceResponse>(Value(AddSource(sources, photos)));

        var status = await TestWait.ForRefreshToCompleteAsync(refresh);
        Assert.False(status.Failed);
        Assert.Equal("manual", status.Trigger);
        var items = LibraryCatalogStore.Read(host.Session.DatabasePath).Items;
        Assert.Equal(["beach.mp4", "dunes.jpg"], items.Select(item => item.FileName).Order(StringComparer.Ordinal));
        Assert.All(items, item => Assert.Equal(added.Id, item.SourceId));
        Assert.Null(profiles.ResolveView(all).SourceIds);
        Assert.Equal(["kept"], profiles.ResolveView(chosen).SourceIds!);
    }

    [Fact]
    public void Add_RefusesAFolderThatCantBeAdded_WithTheCheckSentence()
    {
        var videos = Folder("Videos", create: true);
        CatalogSeed.Write(_dataDir, sources: [new SeedSource("videos", videos, "Videos")]);
        var sources = Create().Sources;

        foreach (var (path, error) in new[]
        {
            (videos.ToUpperInvariant(), "That folder is already a source."),
            (Path.Combine(videos, "Clips"), "That folder is inside the source \"Videos\"."),
            (Folder("Missing"), "No folder on the server has that path.")
        })
        {
            var refused = AddSource(sources, path);
            Assert.Equal(StatusCodes.Status400BadRequest, Status(refused));
            Assert.Equal(error, Error(refused));
        }

        Assert.Single(sources.GetSources());
        Assert.Empty(_state.GetReplayAfter(0).Events);
    }

    [Fact]
    public void Update_OfTheName_RenamesTheSourceWithoutARefresh_AndAnEmptyNameShowsTheFolderName()
    {
        var videos = Folder("Videos", create: true);
        CatalogSeed.Write(_dataDir, sources: [new SeedSource("src-1", videos, "Clips")]);
        var (sources, refresh, _, host) = Create();

        var renamed = Assert.IsType<SourceResponse>(Value(UpdateSource(sources, "src-1", "  Holiday  ")));

        Assert.Equal(("src-1", "Holiday"), (renamed.Id, renamed.DisplayName));
        Assert.Equal("Holiday", Assert.Single(sources.GetSources()).DisplayName);
        var envelope = Assert.Single(_state.GetReplayAfter(0).Events);
        Assert.Equal("sourceUpdated", envelope.EventType);
        var payload = Assert.IsType<SourceUpdatedPayload>(envelope.Payload);
        Assert.Equal(("src-1", "Holiday"), (payload.Source.Id, payload.Source.DisplayName));
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(payload), "SourceUpdatedPayload");
        OpenApiSpec.AssertMatchesSchema(
            OpenApiSpec.SerializeAsServer(new UpdateSourceRequest { DisplayName = "Holiday", MediaTypes = SourceMediaTypes.All, Contents = SourceContents.Any }),
            "UpdateSourceRequest");

        // The values it already has neither write nor publish.
        var revision = _state.GetCurrentRevision();
        var catalogRevision = host.Session.Revision;
        Assert.Equal("Holiday", Assert.IsType<SourceResponse>(Value(UpdateSource(sources, "src-1", "Holiday"))).DisplayName);
        Assert.Equal(catalogRevision, host.Session.Revision);
        Assert.Empty(_state.GetReplayAfter(revision).Events);

        Assert.Equal("Videos", Assert.IsType<SourceResponse>(Value(UpdateSource(sources, "src-1", " "))).DisplayName);
        Assert.Equal("Videos", Assert.Single(sources.GetSources()).DisplayName);
        Assert.Equal("sourceUpdated", Assert.Single(_state.GetReplayAfter(revision).Events).EventType);
        Assert.Null(refresh.GetStatus().RunId);

        var missing = UpdateSource(sources, "missing", "Other");
        Assert.Equal(StatusCodes.Status404NotFound, Status(missing));
        Assert.Equal("That source is no longer in the library.", Error(missing));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Update_OfTheMediaTypes_PublishesOneEvent_AndStartsARefreshThatFollowsThem_CancelingOneThatRuns(bool refreshRuns)
    {
        var movies = Folder("Movies", create: true);
        var (movie, poster) = (Path.Combine(movies, "movie.mp4"), Path.Combine(movies, "poster.jpg"));
        File.WriteAllText(movie, "x");
        File.WriteAllText(poster, "x");
        // The unhashed movie gives the fingerprint stage a write to hold, after the source stage.
        CatalogSeed.Write(
            _dataDir,
            sources: [new SeedSource("src-1", movies, "Movies")],
            items:
            [
                new SeedItem("movie", movie) { SourceId = "src-1", RelativePath = "movie.mp4", FingerprintStatus = 0 },
                new SeedItem("poster", poster) { SourceId = "src-1", RelativePath = "poster.jpg", MediaType = 1 }
            ]);
        var (sources, refresh, _, host) = Create();
        var hold = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        string? canceled = null;
        if (refreshRuns)
        {
            refresh.HoldNextFingerprintWrite(hold.Task);
            canceled = refresh.TryStartManual().RunId;
            await refresh.FingerprintWriteEntered.WaitAsync(TestWait.Limit);
        }

        var revision = _state.GetCurrentRevision();
        var updated = Assert.IsType<SourceResponse>(Value(UpdateSource(sources, "src-1", "Films", SourceMediaTypes.Videos)));
        hold.TrySetResult();

        Assert.Equal(("Films", "videos"), (updated.DisplayName, updated.MediaTypes));
        var status = await TestWait.ForRefreshToCompleteAsync(refresh);
        Assert.NotEqual(canceled, status.RunId);
        Assert.Equal((false, 1), (status.Failed, status.Stages.SourceRefresh.Removed));
        Assert.Equal(["movie"], LibraryCatalogStore.Read(host.Session.DatabasePath).Items.Select(item => item.Id));
        Assert.True(File.Exists(poster));
        var listed = Assert.Single(sources.GetSources());
        Assert.Equal(("Films", "videos"), (listed.DisplayName, listed.MediaTypes));
        var stats = new LibraryOperationsService(host, TestLog.Logger<LibraryOperationsService>(_dataDir)).GetLibraryStats();
        Assert.Equal("videos", Assert.Single(stats.Sources).MediaTypes);
        var envelope = Assert.Single(_state.GetReplayAfter(revision).Events, envelope => envelope.EventType == "sourceUpdated");
        var source = Assert.IsType<SourceUpdatedPayload>(envelope.Payload).Source;
        Assert.Equal(("Films", "videos"), (source.DisplayName, source.MediaTypes));
        Assert.Contains(LogLines(), line => line.EndsWith("Source media types changed id=src-1 mediaTypes=videos.", StringComparison.Ordinal));
        Assert.Equal(
            refreshRuns,
            LogLines().Any(line => line.EndsWith($"run={canceled} canceled: a source's media types changed. A new run starts once it stops.", StringComparison.Ordinal)));
    }

    [Fact]
    public async Task Update_BackToAllDuringARefresh_StopsItBeforeItRemovesWhatTheSourceTakesAgain()
    {
        var movies = Folder("Movies", create: true);
        var poster = Path.Combine(movies, "poster.jpg");
        File.WriteAllText(poster, "x");
        File.WriteAllText(Path.Combine(movies, "new.mp4"), "a new movie");
        CatalogSeed.Write(
            _dataDir,
            sources: [new SeedSource("src-1", movies, "Movies", MediaTypes: SourceMediaTypes.Videos)],
            items: [new SeedItem("poster", poster) { SourceId = "src-1", RelativePath = "poster.jpg", MediaType = 1, IsFavorite = true }]);
        var (sources, refresh, _, host) = Create();
        var hold = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        refresh.HoldNextDiscoveredInsert(hold.Task);
        var first = refresh.TryStartManual();
        // It holds at its only insert, so it next checks for a cancel just before it removes the poster's item.
        await refresh.DiscoveredInsertEntered.WaitAsync(TestWait.Limit);

        Assert.Equal(StatusCodes.Status200OK, Status(UpdateSource(sources, "src-1", "Movies", SourceMediaTypes.All)));
        hold.TrySetResult();

        Assert.NotEqual(first.RunId, (await TestWait.ForRefreshToCompleteAsync(refresh)).RunId);
        // Had the old run removed it, the new one would have added its file as another item.
        var kept = Assert.Single(LibraryCatalogStore.Read(host.Session.DatabasePath).Items, item => item.FullPath == poster);
        Assert.Equal(("poster", true), (kept.Id, kept.IsFavorite));
    }

    [Theory]
    [InlineData(null)]
    [InlineData("Videos")]
    [InlineData("music")]
    public void AddAndUpdate_RefuseMissingOrUnknownMediaTypes_AndChangeNothing(string? mediaTypes)
    {
        CatalogSeed.Write(_dataDir, sources: [new SeedSource("src-1", Folder("Videos"), "Videos")]);
        var sources = Create().Sources;

        IResult[] refusals =
        [
            AddSource(sources, Folder("Photos", create: true), mediaTypes: mediaTypes),
            UpdateSource(sources, "src-1", "Other", mediaTypes)
        ];
        foreach (var refused in refusals)
        {
            Assert.Equal(StatusCodes.Status400BadRequest, Status(refused));
            Assert.Equal("mediaTypes must be all, videos, or photos", Error(refused));
        }

        var source = Assert.Single(sources.GetSources());
        Assert.Equal(("Videos", "all"), (source.DisplayName, source.MediaTypes));
        Assert.Empty(_state.GetReplayAfter(0).Events);
    }

    [Fact]
    public void Add_KeepsTheContents()
    {
        var films = Folder("Films", create: true);
        CatalogSeed.Write(_dataDir);
        var (sources, refresh, _, host) = Create();
        refresh.CancelRunsForShutdown();

        var added = Assert.IsType<SourceResponse>(Value(AddSource(sources, films, mediaTypes: SourceMediaTypes.Videos, contents: SourceContents.Movies)));

        Assert.Equal((SourceMediaTypes.Videos, SourceContents.Movies), (added.MediaTypes, added.Contents));
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(added), "SourceResponse");
        OpenApiSpec.AssertMatchesSchema(
            OpenApiSpec.SerializeAsServer(new AddSourceRequest { RootPath = films, MediaTypes = SourceMediaTypes.Videos, Contents = SourceContents.Movies }),
            "AddSourceRequest");
        Assert.Equal(SourceContents.Movies, Assert.Single(sources.GetSources()).Contents);
        var payload = Assert.IsType<SourceAddedPayload>(Assert.Single(_state.GetReplayAfter(0).Events).Payload);
        Assert.Equal(SourceContents.Movies, payload.Source.Contents);
        var stored = Assert.Single(host.Session.ReadSources());
        Assert.Equal((SourceMediaTypes.Videos, SourceContents.Movies), (stored.MediaTypes, stored.Contents));
    }

    [Fact]
    public void Add_WithAName_KeepsItTrimmed_AndABlankOrMissingOneNamesTheSourceAfterItsFolder()
    {
        var films = Folder("Films", create: true);
        var clips = Folder("Clips", create: true);
        var shows = Folder("Shows", create: true);
        CatalogSeed.Write(_dataDir);
        var (sources, refresh, _, host) = Create();
        refresh.CancelRunsForShutdown();

        var named = Assert.IsType<SourceResponse>(Value(AddSource(sources, films, name: "  Cinema  ")));
        var blank = Assert.IsType<SourceResponse>(Value(AddSource(sources, clips, name: "   ")));
        var missing = Assert.IsType<SourceResponse>(Value(AddSource(sources, shows)));

        Assert.Equal(["Cinema", "Clips", "Shows"], new[] { named, blank, missing }.Select(source => source.DisplayName));
        Assert.Equal(
            [("Cinema", films), ("Clips", clips), ("Shows", shows)],
            host.Session.ReadSources().Select(source => (source.DisplayName, source.RootPath)).Order());
        Assert.Contains(LogLines(), line => line.EndsWith($"Source added id={named.Id} mediaTypes={named.MediaTypes} contents={named.Contents}.", StringComparison.Ordinal));
        OpenApiSpec.AssertMatchesSchema(
            OpenApiSpec.SerializeAsServer(new AddSourceRequest { RootPath = films, DisplayName = "Cinema", MediaTypes = SourceMediaTypes.All, Contents = SourceContents.Any }),
            "AddSourceRequest");
    }

    [Theory]
    [InlineData(false, false)]
    [InlineData(true, false)]
    [InlineData(true, true)]
    public async Task Update_OfTheContents_KeepsThem_LogsTheChange_AndStartsARefresh_CancelingOneThatRuns(bool refreshRuns, bool mediaTypesToo)
    {
        var films = Folder("Films", create: true);
        var film = Path.Combine(films, "film.mp4");
        File.WriteAllText(film, "x");
        // The unhashed film gives the fingerprint stage a write to hold, after the source stage.
        CatalogSeed.Write(
            _dataDir,
            sources: [new SeedSource("src-1", films, "Films")],
            items: [new SeedItem("film", film) { SourceId = "src-1", RelativePath = "film.mp4", FingerprintStatus = 0 }]);
        var (sources, refresh, _, host) = Create();
        var hold = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        string? canceled = null;
        if (refreshRuns)
        {
            refresh.HoldNextFingerprintWrite(hold.Task);
            canceled = refresh.TryStartManual().RunId;
            await refresh.FingerprintWriteEntered.WaitAsync(TestWait.Limit);
        }

        var revision = _state.GetCurrentRevision();
        var mediaTypes = mediaTypesToo ? SourceMediaTypes.Videos : SourceMediaTypes.All;
        var updated = Assert.IsType<SourceResponse>(Value(UpdateSource(sources, "src-1", "Films", mediaTypes, contents: SourceContents.Movies)));
        hold.TrySetResult();

        Assert.Equal((mediaTypes, SourceContents.Movies), (updated.MediaTypes, updated.Contents));
        OpenApiSpec.AssertMatchesSchema(
            OpenApiSpec.SerializeAsServer(new UpdateSourceRequest { DisplayName = "Films", MediaTypes = mediaTypes, Contents = SourceContents.Movies }),
            "UpdateSourceRequest");
        var status = await TestWait.ForRefreshToCompleteAsync(refresh);
        Assert.NotNull(status.RunId);
        Assert.NotEqual(canceled, status.RunId);
        Assert.False(status.Failed);
        Assert.Equal(SourceContents.Movies, Assert.Single(sources.GetSources()).Contents);
        Assert.Equal(SourceContents.Movies, Assert.Single(host.Session.ReadRefreshSources()).Contents);
        var stats = Assert.Single(new LibraryOperationsService(host, TestLog.Logger<LibraryOperationsService>(_dataDir)).GetLibraryStats().Sources);
        Assert.Equal(SourceContents.Movies, stats.Contents);
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(stats), "SourceStatsResponse");
        var envelope = Assert.Single(_state.GetReplayAfter(revision).Events, envelope => envelope.EventType == "sourceUpdated");
        Assert.Equal(SourceContents.Movies, Assert.IsType<SourceUpdatedPayload>(envelope.Payload).Source.Contents);
        Assert.Contains(LogLines(), line => line.EndsWith("Source contents changed id=src-1 contents=movies.", StringComparison.Ordinal));
        var change = mediaTypesToo ? "a source's media types and contents changed" : "a source's contents changed";
        Assert.Equal(
            refreshRuns,
            LogLines().Any(line => line.EndsWith($"run={canceled} canceled: {change}. A new run starts once it stops.", StringComparison.Ordinal)));

        // The values it already has neither write nor publish.
        revision = _state.GetCurrentRevision();
        var catalogRevision = host.Session.Revision;
        Assert.Equal(StatusCodes.Status200OK, Status(UpdateSource(sources, "src-1", "Films", mediaTypes, contents: SourceContents.Movies)));
        Assert.Equal(catalogRevision, host.Session.Revision);
        Assert.Empty(_state.GetReplayAfter(revision).Events);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("Movies")]
    [InlineData("shows")]
    public void AddAndUpdate_RefuseMissingOrUnknownContents_AndChangeNothing(string? contents)
    {
        CatalogSeed.Write(_dataDir, sources: [new SeedSource("src-1", Folder("Videos"), "Videos")]);
        var sources = Create().Sources;

        IResult[] refusals =
        [
            AddSource(sources, Folder("Films", create: true), contents: contents),
            UpdateSource(sources, "src-1", "Other", SourceMediaTypes.Videos, contents: contents)
        ];
        foreach (var refused in refusals)
        {
            Assert.Equal(StatusCodes.Status400BadRequest, Status(refused));
            Assert.Equal("contents must be any or movies", Error(refused));
        }

        var source = Assert.Single(sources.GetSources());
        Assert.Equal(("Videos", SourceMediaTypes.All, SourceContents.Any), (source.DisplayName, source.MediaTypes, source.Contents));
        Assert.Empty(_state.GetReplayAfter(0).Events);
    }

    [Fact]
    public async Task Update_ToAnotherFolder_MovesTheSourceKeepingItsItems_PublishesSourceUpdatedThenAResync_AndTheRefreshAfterFindsNoChange()
    {
        var old = Folder("Old");
        var moved = Folder("New Drive", create: true);
        CatalogSeed.Write(
            _dataDir,
            sources: [new SeedSource("src-1", old, "Videos")],
            items:
            [
                Hashed("clip", old, moved, "clip.mp4") with { PlayCount = 2, Tags = ["Beach"] },
                Hashed("trip", old, moved, Path.Combine("Trips", "dunes.mp4"))
            ]);
        var (sources, refresh, _, host) = Create();
        var revision = _state.GetCurrentRevision();

        var source = Moved(Move(sources, "src-1", moved + Path.DirectorySeparatorChar, name: "Trips", contents: SourceContents.Movies));

        Assert.Equal((moved, "Trips", SourceContents.Movies), (source.RootPath, source.DisplayName, source.Contents));
        OpenApiSpec.AssertMatchesSchema(
            OpenApiSpec.SerializeAsServer(new UpdateSourceRequest { RootPath = moved, DisplayName = "Trips", MediaTypes = SourceMediaTypes.All, Contents = SourceContents.Movies }),
            "UpdateSourceRequest");
        var events = _state.GetReplayAfter(revision).Events;
        Assert.Equal(["sourceUpdated", "resyncRequired"], events.Select(envelope => envelope.EventType).Take(2));
        Assert.Equal(moved, Assert.IsType<SourceUpdatedPayload>(events[0].Payload).Source.RootPath);
        Assert.Equal("sourceMoved", Assert.IsType<ResyncRequiredPayload>(events[1].Payload).Reason);
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(events[0].Payload), "SourceUpdatedPayload");
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(events[1].Payload), "ResyncRequiredPayload");
        Assert.Contains(LogLines(), line => line.EndsWith("Source moved id=src-1 items=2.", StringComparison.Ordinal));
        Assert.Contains(LogLines(), line => line.EndsWith("Source renamed id=src-1.", StringComparison.Ordinal));
        var clip = host.Session.ReadListedItem("clip")!;
        Assert.Equal((Path.Combine(moved, "clip.mp4"), 2, 1), (clip.FullPath, clip.PlayCount, clip.TagIds.Count));

        // The refresh the move starts finds every file at its item: nothing added, removed, or hashed again.
        var status = await TestWait.ForRefreshToCompleteAsync(refresh);
        Assert.False(status.Failed);
        var stage = status.Stages.SourceRefresh;
        Assert.Equal((0, 0, 0, 0, 0), (stage.Added, stage.Removed, stage.Renamed, stage.Moved, stage.Unmatched));
        Assert.Equal(0, status.Stages.FingerprintScan.Changed);
        Assert.Equal(
            [("clip", Path.Combine(moved, "clip.mp4")), ("trip", Path.Combine(moved, "Trips", "dunes.mp4"))],
            LibraryCatalogStore.Read(host.Session.DatabasePath).Items.Select(item => (item.Id, item.FullPath)).OrderBy(item => item.Id));
    }

    [Fact]
    public void Update_ToAFolderTheSourceCantMoveTo_IsRefusedWithItsSentence_AndChangesNothing()
    {
        var videos = Folder("Videos");
        var clips = Folder("Clips", create: true);
        Folder("Empty", create: true);
        CatalogSeed.Write(
            _dataDir,
            sources: [new SeedSource("src-1", videos, "Videos"), new SeedSource("clips", clips, "Clips")],
            items: [new SeedItem("clip", Path.Combine(videos, "clip.mp4")) { SourceId = "src-1", RelativePath = "clip.mp4" }]);
        // The other source's own file is at the place the source's item would be, which is no reason to allow it.
        File.WriteAllText(Path.Combine(clips, "clip.mp4"), "x");
        var (sources, refresh, _, _) = Create();
        refresh.CancelRunsForShutdown();
        var notFullPath = OperatingSystem.IsWindows()
            ? @"Use a full path on the server, starting with a drive letter, such as D:\."
            : "Use a full path on the server, starting with /.";

        foreach (var (path, error) in new[]
        {
            ("media/Videos", notFullPath),
            ("   ", notFullPath),
            (clips, "That folder is already a source."),
            (Path.Combine(clips, "Inner"), "That folder is inside the source \"Clips\"."),
            (_mediaDir, "That folder contains the source \"Clips\"."),
            (Folder("Missing"), "No folder on the server has that path."),
            (Folder("Empty"), "None of this source's files are in that folder.")
        })
        {
            var refused = Move(sources, "src-1", path);
            Assert.Equal((StatusCodes.Status400BadRequest, error), (Status(refused), Error(refused)));
            Assert.Equal(error, CheckedFor(sources, path, "src-1"));
        }

        Assert.Equal(videos, Assert.Single(sources.GetSources(), source => source.Id == "src-1").RootPath);
        Assert.Empty(_state.GetReplayAfter(0).Events);
    }

    [Fact]
    public void Update_ToAFolderHoldingOnlyTheLastOfItsFolders_MovesIt_SinceTheFilesCheckSamplesTheWholeSource()
    {
        var videos = Folder("Videos");
        var moved = Folder("Moved", create: true);
        // 30 items in three folders, of which the sample of 20 takes every two of three in path order, so it reaches
        // the last folder, Trips, whose files alone are in the new folder.
        var items = new List<SeedItem>();
        foreach (var folder in new[] { "Beach", "Snow", "Trips" })
        {
            for (var i = 0; i < 10; i++)
            {
                var relative = Path.Combine(folder, $"{i:D2}.mp4");
                items.Add(new SeedItem($"{folder}-{i}", Path.Combine(videos, relative)) { SourceId = "src-1", RelativePath = relative });
            }
        }

        Directory.CreateDirectory(Path.Combine(moved, "Trips"));
        foreach (var item in items.Where(item => item.RelativePath.StartsWith("Trips", StringComparison.Ordinal)))
        {
            File.WriteAllText(Path.Combine(moved, item.RelativePath), "x");
        }

        CatalogSeed.Write(_dataDir, sources: [new SeedSource("src-1", videos, "Videos")], items: items);
        var (sources, refresh, _, host) = Create();
        refresh.CancelRunsForShutdown();

        Assert.Equal(LibrarySourceService.FilesCheckSample, host.Session.ReadSourceSample("src-1", LibrarySourceService.FilesCheckSample).Count);
        Assert.Null(CheckedFor(sources, moved, "src-1"));
        Assert.Equal(moved, Moved(Move(sources, "src-1", moved)).RootPath);
    }

    [Fact]
    public void Update_ToItsOwnFolderWithATrailingSeparator_KeepsIt_WhileACaseOnlyRenameAndItsOwnSubfolderMoveIt()
    {
        var media = Folder("Media");
        var renamed = Folder("media", create: true);
        var inner = Path.Combine(renamed, "Inner");
        File.WriteAllText(Path.Combine(renamed, "a.mp4"), "x");
        Directory.CreateDirectory(inner);
        File.WriteAllText(Path.Combine(inner, "a.mp4"), "x");
        CatalogSeed.Write(
            _dataDir,
            sources: [new SeedSource("src-1", media, "Media")],
            items: [new SeedItem("a", Path.Combine(media, "a.mp4")) { SourceId = "src-1", RelativePath = "a.mp4" }]);
        var (sources, refresh, _, host) = Create();
        refresh.CancelRunsForShutdown();

        // The source's own folder is no change, and nothing checks it, so it needn't exist.
        Assert.Null(CheckedFor(sources, media + Path.DirectorySeparatorChar, "src-1"));
        Assert.Equal(media, Moved(Move(sources, "src-1", media + Path.DirectorySeparatorChar, name: "Media")).RootPath);
        Assert.Empty(_state.GetReplayAfter(0).Events);

        // A case-only rename is a move, as Linux tells the two folders apart; on Windows they're one folder.
        var revision = _state.GetCurrentRevision();
        Assert.Null(CheckedFor(sources, renamed, "src-1"));
        Assert.Equal(renamed, Moved(Move(sources, "src-1", renamed, name: "Media")).RootPath);
        Assert.Contains(_state.GetReplayAfter(revision).Events, envelope => envelope.EventType == "resyncRequired");
        Assert.Equal(Path.Combine(renamed, "a.mp4"), host.Session.ReadListedItem("a")!.FullPath);

        // So is its own subfolder, which adding would refuse as inside the source.
        Assert.Null(CheckedFor(sources, inner, "src-1"));
        Assert.Equal(inner, Moved(Move(sources, "src-1", inner, name: "Media")).RootPath);
        Assert.Equal(Path.Combine(inner, "a.mp4"), host.Session.ReadListedItem("a")!.FullPath);
    }

    [Fact]
    public void Update_OfASourceWithoutItems_MovesItToAFolderWithoutFiles()
    {
        var empty = Folder("Empty", create: true);
        CatalogSeed.Write(_dataDir, sources: [new SeedSource("src-1", Folder("Videos"), "Videos")]);
        var (sources, refresh, _, _) = Create();
        refresh.CancelRunsForShutdown();

        Assert.Null(CheckedFor(sources, empty, "src-1"));
        Assert.Equal(empty, Moved(Move(sources, "src-1", empty)).RootPath);
        Assert.Contains(LogLines(), line => line.EndsWith("Source moved id=src-1 items=0.", StringComparison.Ordinal));
    }

    [Fact]
    public async Task Update_ToAnotherFolderWhileARefreshRunsOrTheLibraryIsReplaced_IsRefused_AndChangesNothing()
    {
        var videos = Folder("Videos");
        var moved = Folder("Moved", create: true);
        File.WriteAllText(Path.Combine(moved, "a.mp4"), "x");
        CatalogSeed.Write(
            _dataDir,
            sources: [new SeedSource("src-1", videos, "Videos")],
            items: [new SeedItem("a", Path.Combine(videos, "a.mp4")) { SourceId = "src-1", RelativePath = "a.mp4" }]);
        var (sources, refresh, _, host) = Create();
        var hold = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        refresh.HoldNextToolCheck(hold.Task);
        Assert.True(refresh.TryStartManual().Accepted);
        await refresh.ToolCheckEntered.WaitAsync(TestWait.Limit);
        var revision = _state.GetCurrentRevision();

        var refused = Move(sources, "src-1", moved, name: "Moved");

        Assert.Equal((StatusCodes.Status409Conflict, "A refresh is running. Change the folder once it finishes."), (Status(refused), Error(refused)));
        refresh.CancelRunsForShutdown();
        hold.SetResult();
        await TestWait.ForRefreshToStopAsync(refresh);

        using (refresh.TryHoldRuns(LibraryCatalogTransferService.Replacing, out _))
        {
            refused = Move(sources, "src-1", moved, name: "Moved");
            Assert.Equal((StatusCodes.Status409Conflict, "The library is being replaced."), (Status(refused), Error(refused)));
        }

        // A refresh started while a move writes says why it waits.
        using (refresh.TryHoldRuns(LibrarySourceService.Moving, out _))
        {
            var start = refresh.TryStartManual();
            Assert.Equal((false, "A source's folder is being changed."), (start.Accepted, start.Message));
        }

        var source = Assert.Single(sources.GetSources());
        Assert.Equal((videos, "Videos"), (source.RootPath, source.DisplayName));
        Assert.Equal(Path.Combine(videos, "a.mp4"), host.Session.ReadListedItem("a")!.FullPath);
        Assert.DoesNotContain(_state.GetReplayAfter(revision).Events, envelope => envelope.EventType is "sourceUpdated" or "resyncRequired");
    }

    [Fact]
    public void CheckPath_ForASourceNoLongerInTheLibrary_SaysSo()
    {
        CatalogSeed.Write(_dataDir, sources: [new SeedSource("src-1", Folder("Videos"), "Videos")]);
        var sources = Create().Sources;

        Assert.Equal("That source is no longer in the library.", CheckedFor(sources, Folder("Photos", create: true), "gone"));
    }

    [Fact]
    public void SetEnabled_TogglesTheSource_AndSettingTheStateItHasPublishesNothing()
    {
        CatalogSeed.Write(_dataDir, sources: [new SeedSource("src-1", Folder("Videos"), "Videos")]);
        var (sources, _, _, host) = Create();

        Assert.False(Assert.IsType<SourceResponse>(Value(SetEnabled(sources, "src-1", false))).IsEnabled);
        Assert.False(Assert.Single(sources.GetSources()).IsEnabled);
        Assert.True(Assert.IsType<SourceResponse>(Value(SetEnabled(sources, "SRC-1", true))).IsEnabled);
        var events = _state.GetReplayAfter(0).Events;
        Assert.Equal(["sourceStateChanged", "sourceStateChanged"], events.Select(envelope => envelope.EventType));
        Assert.Equal(
            [("src-1", false), ("src-1", true)],
            events.Select(envelope => Assert.IsType<SourceStateChangedPayload>(envelope.Payload)).Select(payload => (payload.SourceId, payload.IsEnabled)));

        var revision = _state.GetCurrentRevision();
        var catalogRevision = host.Session.Revision;
        Assert.True(Assert.IsType<SourceResponse>(Value(SetEnabled(sources, "src-1", true))).IsEnabled);
        Assert.Equal(catalogRevision, host.Session.Revision);
        Assert.Empty(_state.GetReplayAfter(revision).Events);

        var missing = SetEnabled(sources, "missing", false);
        Assert.Equal(StatusCodes.Status404NotFound, Status(missing));
        Assert.Equal("That source is no longer in the library.", Error(missing));
    }

    [Fact]
    public void Remove_RemovesItsItemsAndKeepsTheirFiles_AndLeavesEveryChosenListThatNamedIt()
    {
        var gone = Folder("Gone", create: true);
        var kept = Folder("Kept", create: true);
        var goneFiles = new[] { Path.Combine(gone, "a.mp4"), Path.Combine(gone, "b.mp4") };
        foreach (var file in goneFiles)
        {
            File.WriteAllText(file, "x");
        }

        CatalogSeed.Write(
            _dataDir,
            sources: [new SeedSource("src-gone", gone, "Gone"), new SeedSource("src-kept", kept, "Kept")],
            tags: [new SeedTag("Night")],
            items:
            [
                new SeedItem("gone-a", goneFiles[0]) { SourceId = "src-gone", RelativePath = "a.mp4", Tags = ["Night"] },
                new SeedItem("gone-b", goneFiles[1]) { SourceId = "src-gone", RelativePath = "b.mp4" },
                new SeedItem("kept-a", Path.Combine(kept, "a.mp4")) { SourceId = "src-kept", RelativePath = "a.mp4", Tags = ["Night"] }
            ]);
        var (sources, _, profiles, host) = Create();
        var both = profiles.CreateProfile("Both", "#3e7bfa", followsAllSources: false, ["src-gone", "src-kept"], null).Profile!.Id;
        var onlyGone = profiles.CreateProfile("Only gone", "#30a46c", followsAllSources: false, ["SRC-GONE"], null).Profile!.Id;
        var all = profiles.CreateProfile("All", "#e5484d", followsAllSources: true, null, null).Profile!.Id;
        var revision = _state.GetCurrentRevision();

        var result = RemoveSource(sources, "src-gone");

        Assert.Equal(StatusCodes.Status200OK, Status(result));
        Assert.All(goneFiles, file => Assert.True(File.Exists(file)));
        Assert.Equal("src-kept", Assert.Single(sources.GetSources()).Id);
        var item = Assert.Single(LibraryCatalogStore.Read(host.Session.DatabasePath).Items);
        Assert.Equal("kept-a", item.Id);
        Assert.Equal(["Night"], host.Session.TagNames(item.TagIds));
        var chosen = profiles.GetProfiles().ToDictionary(profile => profile.Id);
        Assert.Equal(["src-kept"], chosen[both].SourceIds);
        Assert.Empty(chosen[onlyGone].SourceIds);
        Assert.True(chosen[all].FollowsAllSources);

        var events = _state.GetReplayAfter(revision).Events;
        Assert.Equal(["itemsRemoved", "sourceRemoved", "profilesChanged"], events.Select(envelope => envelope.EventType));
        Assert.Equal(["gone-a", "gone-b"], Assert.IsType<ItemsRemovedPayload>(events[0].Payload).ItemIds.Order(StringComparer.Ordinal));
        var removed = Assert.IsType<SourceRemovedPayload>(events[1].Payload);
        Assert.Equal("src-gone", removed.SourceId);
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(removed), "SourceRemovedPayload");
        var changed = Assert.IsType<ProfilesChangedPayload>(events[2].Payload);
        Assert.Empty(changed.Profiles.Single(profile => profile.Id == onlyGone).SourceIds);
        Assert.Contains(LogLines(), line => line.EndsWith("Source removed id=src-gone items=2 profiles=2.", StringComparison.Ordinal));

        var again = RemoveSource(sources, "src-gone");
        Assert.Equal(StatusCodes.Status404NotFound, Status(again));
        Assert.Equal("That source is no longer in the library.", Error(again));
    }

    [Fact]
    public async Task Remove_DuringARefresh_CancelsItAndStartsANewRunWithoutTheSource()
    {
        var kept = Folder("Kept", create: true);
        var gone = Folder("Gone", create: true);
        var pending = Path.Combine(kept, "pending.mp4");
        var goneFile = Path.Combine(gone, "a.mp4");
        File.WriteAllText(pending, "x");
        File.WriteAllText(goneFile, "x");
        // The kept source's unhashed item gives the fingerprint stage a write to hold, after the source stage has walked
        // both folders.
        CatalogSeed.Write(
            _dataDir,
            sources: [new SeedSource("src-kept", kept, "Kept"), new SeedSource("src-gone", gone, "Gone")],
            items: [new SeedItem("pending", pending) { SourceId = "src-kept", RelativePath = "pending.mp4", FingerprintStatus = 0 }]);
        var (sources, refresh, _, host) = Create();
        var hold = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        refresh.HoldNextFingerprintWrite(hold.Task);
        var first = refresh.TryStartManual();
        await refresh.FingerprintWriteEntered.WaitAsync(TestWait.Limit);

        Assert.Equal(StatusCodes.Status200OK, Status(RemoveSource(sources, "src-gone")));
        hold.TrySetResult();

        var final = await TestWait.ForRefreshToCompleteAsync(refresh);
        Assert.NotEqual(first.RunId, final.RunId);
        Assert.False(final.Failed);
        var items = LibraryCatalogStore.Read(host.Session.DatabasePath).Items;
        Assert.Equal(["pending"], items.Select(item => item.Id));
        Assert.True(File.Exists(goneFile));
        Assert.Contains(LogLines(), line => line.EndsWith($"Library refresh run={first.RunId} canceled: a source was removed. A new run starts once it stops.", StringComparison.Ordinal));
    }

    [Fact]
    public async Task Remove_WhileTheSourceStageInsertsItsFiles_LeavesNoItemWithoutASource()
    {
        // A folder just added, as when the wrong one was added and is removed while it loads.
        var added = Folder("Added", create: true);
        foreach (var name in new[] { "a.mp4", "b.mp4", "c.mp4" })
        {
            File.WriteAllText(Path.Combine(added, name), "x");
        }

        CatalogSeed.Write(_dataDir, sources: [new SeedSource("src-added", added, "Added")]);
        var (sources, refresh, _, host) = Create();
        var hold = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        refresh.HoldNextDiscoveredInsert(hold.Task);
        var first = refresh.TryStartManual();
        // The source stage holds inside its insert loop, past its cancel check, with the source's files found.
        await refresh.DiscoveredInsertEntered.WaitAsync(TestWait.Limit);

        Assert.Equal(StatusCodes.Status200OK, Status(RemoveSource(sources, "src-added")));
        hold.TrySetResult();

        var final = await TestWait.ForRefreshToCompleteAsync(refresh);
        Assert.NotEqual(first.RunId, final.RunId);
        var catalog = LibraryCatalogStore.Read(host.Session.DatabasePath);
        Assert.Empty(catalog.Sources);
        Assert.Empty(catalog.Items);
    }

    [Fact]
    public void Remove_OfASourceNoChosenListNamesAndWithoutItems_PublishesOnlySourceRemoved()
    {
        CatalogSeed.Write(_dataDir, sources: [new SeedSource("src-empty", Folder("Empty"), "Empty"), new SeedSource("src-kept", Folder("Kept"), "Kept")]);
        var (sources, _, profiles, _) = Create();
        profiles.CreateProfile("Kept only", "#3e7bfa", followsAllSources: false, ["src-kept"], null);
        var revision = _state.GetCurrentRevision();

        Assert.Equal(StatusCodes.Status200OK, Status(RemoveSource(sources, "src-empty")));

        Assert.Equal("sourceRemoved", Assert.Single(_state.GetReplayAfter(revision).Events).EventType);
    }

    [Fact]
    public void EachSourceChange_PublishesItsEvent()
    {
        var photos = Folder("Photos", create: true);
        CatalogSeed.Write(_dataDir);
        var (sources, refresh, _, _) = Create();
        refresh.CancelRunsForShutdown();

        var id = Assert.IsType<SourceResponse>(Value(AddSource(sources, photos))).Id;
        UpdateSource(sources, id, "Beach");
        SetEnabled(sources, id, false);
        SetEnabled(sources, id, true);
        RemoveSource(sources, id);

        Assert.Equal(
            ["sourceAdded", "sourceUpdated", "sourceStateChanged", "sourceStateChanged", "sourceRemoved"],
            _state.GetReplayAfter(0).Events.Select(envelope => envelope.EventType));
    }

    [Fact]
    public void SourceRoutes_FromAnotherMachine_NeedAControlSessionOrTheControlToken()
    {
        var videos = Folder("Videos", create: true);
        var photos = Folder("Photos", create: true);
        CatalogSeed.Write(_dataDir, sources: [new SeedSource("src-1", videos, "Videos")]);
        var (sources, refresh, _, _) = Create();
        refresh.CancelRunsForShutdown();

        var refusals = new (string Action, IResult Result)[]
        {
            ("Source path check", CheckPath(sources, photos, Lan())),
            ("Source add", AddSource(sources, photos, Lan())),
            ("Source update", UpdateSource(sources, "src-1", "Other", context: Lan())),
            ("Source enable", SetEnabled(sources, "src-1", false, Lan())),
            ("Source remove", RemoveSource(sources, "src-1", Lan()))
        };

        foreach (var (action, refused) in refusals)
        {
            Assert.Equal(StatusCodes.Status403Forbidden, Status(refused));
            var body = OpenApiSpec.SerializeAsServer(Value(refused));
            Assert.Equal(AdminOnly, body.GetProperty("error").GetString());
            Assert.Equal("control_token_required", body.GetProperty("code").GetString());
            Assert.Single(LogLines(), line => line.Contains($"[warn] {action} refused from 192.168.1.90: no control session or control token.", StringComparison.Ordinal));
        }

        var source = Assert.Single(sources.GetSources());
        Assert.Equal(("Videos", true), (source.DisplayName, source.IsEnabled));
        Assert.Empty(_state.GetReplayAfter(0).Events);

        var withToken = Lan();
        withToken.Request.Headers.Authorization = $"Bearer {_settings.GetControlRuntimeSettings().AdminSharedToken}";
        Assert.Equal("Other", Assert.IsType<SourceResponse>(Value(UpdateSource(sources, "src-1", "Other", context: withToken))).DisplayName);

        var withSession = Lan();
        var sessionId = _sessions.CreateSession(ServerSessionStore.ControlScope, DateTimeOffset.UtcNow, TimeSpan.FromHours(1));
        withSession.Request.Headers.Cookie = $"{_options.ControlAdminCookieName}={sessionId}";
        Assert.Null(Assert.IsType<SourcePathCheckResponse>(Value(CheckPath(sources, photos, withSession))).Message);
    }

    private (LibrarySourceService Sources, RefreshPipelineService Refresh, LibraryProfileService Profiles, LibraryCatalogHost Host) Create()
    {
        var host = CatalogOpen.Host(_dataDir);
        var profiles = new LibraryProfileService(host, _state);
        var settings = new CoreSettingsService(new ServerRuntimeOptions(), TestLog.Logger<CoreSettingsService>(_dataDir), _dataDir);
        var refresh = new RefreshPipelineService(
            _state,
            TestLog.Logger<RefreshPipelineService>(_dataDir),
            settings,
            host,
            TmdbTestSupport.Service(host, settings, _state, _dataDir),
            new VideoProbeService(NullLogger<VideoProbeService>.Instance),
            _dataDir);
        // The refresh skips the work that needs ffmpeg and ffprobe, whatever the machine has.
        refresh.SetMediaToolsAvailable(ffmpeg: false, ffprobe: false);
        return (new LibrarySourceService(host, _state, profiles, refresh, TestLog.Logger<LibrarySourceService>(_dataDir)), refresh, profiles, host);
    }

    /// <summary>A folder in the test's media folder, created when asked, with this OS's separators.</summary>
    private string Folder(string name, bool create = false)
    {
        var path = Path.Combine(_mediaDir, name);
        if (create)
        {
            Directory.CreateDirectory(path);
        }

        return path;
    }

    private string? Checked(LibrarySourceService sources, string path) => CheckedResponse(sources, path).Message;

    /// <summary>Why the source <paramref name="sourceId"/> names can't move to a typed folder, as Edit Source checks it.</summary>
    private string? CheckedFor(LibrarySourceService sources, string path, string sourceId)
    {
        var request = new SourcePathRequest { RootPath = path, SourceId = sourceId };
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(request), "SourcePathRequest");
        var response = Assert.IsType<SourcePathCheckResponse>(
            Value(ServerHostComposition.CheckSourcePath(Local(), request, _options, _sessions, _settings, sources)));
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(response), "SourcePathCheckResponse");
        return response.Message;
    }

    /// <summary>Saves a source with a typed folder, as Edit Source does, with the source's other values.</summary>
    private IResult Move(
        LibrarySourceService sources,
        string id,
        string path,
        string? name = "Videos",
        string? mediaTypes = SourceMediaTypes.All,
        string? contents = SourceContents.Any) =>
        UpdateSource(sources, id, name, mediaTypes, contents: contents, rootPath: path);

    /// <summary>A move's answer, checked against the update route's schema for it.</summary>
    private static SourceResponse Moved(IResult result)
    {
        Assert.Equal(StatusCodes.Status200OK, Status(result));
        var source = Assert.IsType<SourceResponse>(Value(result));
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(source), "SourceResponse");
        return source;
    }

    /// <summary>
    /// A file written at <paramref name="relativePath"/> in <paramref name="filesFolder"/>, and its item as a refresh that
    /// hashed it there leaves it, but at that relative path in <paramref name="itemFolder"/>, where it was before it moved.
    /// </summary>
    private static SeedItem Hashed(string id, string itemFolder, string filesFolder, string relativePath)
    {
        var file = Path.Combine(filesFolder, relativePath);
        Directory.CreateDirectory(Path.GetDirectoryName(file)!);
        File.WriteAllText(file, id);
        var info = new FileInfo(file);
        return new SeedItem(id, Path.Combine(itemFolder, relativePath))
        {
            SourceId = "src-1",
            RelativePath = relativePath,
            FileName = Path.GetFileName(file),
            Fingerprint = "hash-" + id,
            FingerprintStatus = 1,
            FileSizeBytes = info.Length,
            LastWriteTimeUtc = info.LastWriteTimeUtc
        };
    }

    private string? DefaultNameChecked(LibrarySourceService sources, string path) => CheckedResponse(sources, path).DefaultName;

    private SourcePathCheckResponse CheckedResponse(LibrarySourceService sources, string path)
    {
        var response = Assert.IsType<SourcePathCheckResponse>(Value(CheckPath(sources, path)));
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(response), "SourcePathCheckResponse");
        return response;
    }

    private IResult CheckPath(LibrarySourceService sources, string? path, HttpContext? context = null) =>
        ServerHostComposition.CheckSourcePath(context ?? Local(), new SourcePathRequest { RootPath = path }, _options, _sessions, _settings, sources);

    private IResult AddSource(
        LibrarySourceService sources,
        string? path,
        HttpContext? context = null,
        string? mediaTypes = SourceMediaTypes.All,
        string? contents = SourceContents.Any,
        string? name = null) =>
        ServerHostComposition.AddSource(
            context ?? Local(),
            new AddSourceRequest { RootPath = path, DisplayName = name, MediaTypes = mediaTypes, Contents = contents },
            _options,
            _sessions,
            _settings,
            sources);

    /// <summary>
    /// Saves a source as Edit Source does: with <paramref name="rootPath"/>, or else the source's own folder, which keeps
    /// it, as the dialog sends it while Path is unchanged.
    /// </summary>
    private IResult UpdateSource(
        LibrarySourceService sources,
        string id,
        string? name,
        string? mediaTypes = SourceMediaTypes.All,
        HttpContext? context = null,
        string? contents = SourceContents.Any,
        string? rootPath = null) =>
        ServerHostComposition.UpdateSource(
            context ?? Local(),
            id,
            new UpdateSourceRequest
            {
                RootPath = rootPath ?? sources.GetSources().FirstOrDefault(source => source.Id == id)?.RootPath,
                DisplayName = name,
                MediaTypes = mediaTypes,
                Contents = contents
            },
            _options,
            _sessions,
            _settings,
            sources);

    private IResult SetEnabled(LibrarySourceService sources, string id, bool isEnabled, HttpContext? context = null) =>
        ServerHostComposition.SetSourceEnabled(context ?? Local(), id, new UpdateSourceEnabledRequest { IsEnabled = isEnabled }, _options, _sessions, _settings, sources);

    private IResult RemoveSource(LibrarySourceService sources, string id, HttpContext? context = null) =>
        ServerHostComposition.RemoveSource(context ?? Local(), id, _options, _sessions, _settings, sources);

    private DefaultHttpContext Local() => Request(IPAddress.Loopback, IPAddress.Loopback);

    private DefaultHttpContext Lan() => Request(LanClient, ServerLanAddress);

    private DefaultHttpContext Request(IPAddress remote, IPAddress local)
    {
        var context = new DefaultHttpContext();
        context.Request.Method = HttpMethods.Post;
        context.Request.Path = "/api/sources/add";
        context.RequestServices = new ServiceCollection().AddTestLog(_dataDir).BuildServiceProvider();
        context.Connection.RemoteIpAddress = remote;
        context.Connection.LocalIpAddress = local;
        return context;
    }

    private string[] LogLines() => TestLog.Lines(_dataDir);

    private static string? Error(IResult result) => OpenApiSpec.SerializeAsServer(Value(result)).GetProperty("error").GetString();

    private static object? Value(IResult result) => Assert.IsAssignableFrom<IValueHttpResult>(result).Value;

    private static int? Status(IResult result) => Assert.IsAssignableFrom<IStatusCodeHttpResult>(result).StatusCode;
}
