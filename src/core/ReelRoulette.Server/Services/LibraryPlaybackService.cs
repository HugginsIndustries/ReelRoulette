using System.Diagnostics;
using ReelRoulette.Core.Filtering;
using ReelRoulette.Core.Library;
using ReelRoulette.Core.Randomization;
using ReelRoulette.Server.Contracts;

namespace ReelRoulette.Server.Services;

public sealed class LibraryPlaybackService
{
    private const string LogComponent = "playback";

    private readonly LibraryCatalogHost _catalog;
    private readonly ILogger<LibraryPlaybackService> _logger;
    private readonly Random _random;
    private readonly TimeProvider _time;

    /// <summary>Held while a pick reads a profile's picks and saves its own, so each pick sees the one before it.</summary>
    private readonly object _randomizationLock = new();

    public LibraryPlaybackService(
        ILogger<LibraryPlaybackService> logger,
        LibraryCatalogHost catalog,
        Random? random = null,
        TimeProvider? time = null)
    {
        _logger = logger;
        _catalog = catalog;
        _random = random ?? Random.Shared;
        _time = time ?? TimeProvider.System;
    }

    /// <summary>
    /// Picks one of the eligible items, as <paramref name="profile"/> shows the library (null for everything, as the
    /// default profile), with the request's options, avoiding the device's queued items, and saves the pick in the
    /// profile's random picks. On success the response holds the item, or null when nothing is eligible, and the cycle
    /// numbers after the pick.
    /// </summary>
    public bool TrySelectRandom(
        RandomRequest request,
        out RandomPickResponse? response,
        out int statusCode,
        out string? error,
        LibraryProfileView? profile = null)
    {
        var stopwatch = Stopwatch.StartNew();
        response = null;
        var options = ReadPickOptions(request.Options);
        if (!TryQueryEligible(request, options, profile, out var eligible, out statusCode, out error))
        {
            return false;
        }

        if (eligible is null || eligible.Count == 0)
        {
            if (eligible is not null)
            {
                LogRandom("PickRandom", "Random pick", options, 0, stopwatch);
            }

            response = new RandomPickResponse { Item = null, Cycle = ApiContractMapper.MapRandomPickCycle(default) };
            return true;
        }

        var profileId = ProfileIdOf(profile);
        RandomPickResult picked;
        CatalogPlaybackItem? selected;
        lock (_randomizationLock)
        {
            var memory = _catalog.Session.ReadRandomPicks(profileId);

            // The engine picks nothing only from an empty eligible set, which returned above.
            picked = RandomSelectionEngineCore.SelectItem(
                memory,
                eligible,
                options,
                request.QueueItemIds ?? [],
                _time.GetUtcNow().UtcDateTime,
                _random)!;

            // A refresh can remove the picked item after the eligible query read it, and its pick is then not saved.
            selected = _catalog.Session.ReadPlaybackItem(picked.Item.Id);
            if (selected == null || string.IsNullOrWhiteSpace(selected.FullPath))
            {
                error = "The picked file is no longer in the library.";
                statusCode = StatusCodes.Status404NotFound;
                return false;
            }

            SavePicks(profileId, [picked.Change], "Random pick was not saved.");
        }

        response = new RandomPickResponse
        {
            Item = PlaybackResponse(selected),
            Cycle = ApiContractMapper.MapRandomPickCycle(picked.Cycle)
        };
        LogRandom("PickRandom", "Random pick", options, eligible.Count, stopwatch);
        return true;
    }

    /// <summary>The most files one request picks ahead.</summary>
    public const int MaxPicksAhead = 50;

    /// <summary>
    /// Picks <see cref="RandomAheadRequest.Count"/> eligible items ahead of time, as <see cref="TrySelectRandom"/> would
    /// one after another, seeing the request's waiting picks as picked, and saves nothing: a pick ahead counts once it
    /// joins the queue (<see cref="TryRecordPicks"/>). An item a refresh removed meanwhile is left out. On success the
    /// response holds the items, none when nothing is eligible, and the profile's cycle numbers as they stand.
    /// </summary>
    public bool TrySelectAhead(
        RandomAheadRequest request,
        out RandomAheadResponse? response,
        out int statusCode,
        out string? error,
        LibraryProfileView? profile = null)
    {
        var stopwatch = Stopwatch.StartNew();
        response = null;
        var options = ReadPickOptions(request.Options);
        if (!TryQueryEligible(request, options, profile, out var eligible, out statusCode, out error))
        {
            return false;
        }

        var count = Math.Clamp(request.Count, 1, MaxPicksAhead);
        var queued = request.QueueItemIds ?? [];
        var waitingCount = Math.Clamp(request.WaitingPicks, 0, queued.Count);
        var waiting = queued.GetRange(queued.Count - waitingCount, waitingCount);
        var memory = _catalog.Session.ReadRandomPicks(ProfileIdOf(profile));
        var ahead = RandomSelectionEngineCore.SelectAhead(
            memory,
            eligible ?? [],
            options,
            queued,
            waiting,
            count,
            _time.GetUtcNow().UtcDateTime,
            _random);
        var items = new List<PlaybackItemResponse>(ahead.Items.Count);
        foreach (var item in ahead.Items)
        {
            var selected = _catalog.Session.ReadPlaybackItem(item.Id);
            if (selected != null && !string.IsNullOrWhiteSpace(selected.FullPath))
            {
                items.Add(PlaybackResponse(selected));
            }
        }

        response = new RandomAheadResponse { Items = items, Cycle = ApiContractMapper.MapRandomPickCycle(ahead.Cycle) };
        if (eligible is not null)
        {
            LogRandom("PickAhead", "Random picks ahead count={Count} picked={Picked}", options, eligible.Count, stopwatch, count, items.Count);
        }

        return true;
    }

    /// <summary>
    /// Counts the request's items, which joined the device's queue after being picked ahead, in the profile's shuffle
    /// cycle, in order, as a pick counts, and saves them. An id no longer in the library is skipped. On success the
    /// response holds the cycle numbers after them, and <paramref name="recordedIds"/> the ids recorded.
    /// </summary>
    public bool TryRecordPicks(
        RandomRecordRequest request,
        out RandomPickCycleResponse? response,
        out IReadOnlyList<string> recordedIds,
        out int statusCode,
        out string? error,
        LibraryProfileView? profile = null)
    {
        var stopwatch = Stopwatch.StartNew();
        response = null;
        recordedIds = [];
        var options = ReadPickOptions(request.Options);
        if (!TryQueryEligible(request, options, profile, out var eligible, out statusCode, out error))
        {
            return false;
        }

        var joined = new List<JoinedFile>();
        foreach (var id in request.ItemIds ?? [])
        {
            var item = _catalog.Session.ReadPlaybackItem(id);
            if (item != null && !string.IsNullOrWhiteSpace(item.FullPath))
            {
                joined.Add(new JoinedFile(item.Id, item.FullPath));
            }
        }

        var profileId = ProfileIdOf(profile);
        RandomRecordResult recorded;
        lock (_randomizationLock)
        {
            var memory = _catalog.Session.ReadRandomPicks(profileId);
            recorded = RandomSelectionEngineCore.RecordPicks(memory, eligible ?? [], options, joined, _time.GetUtcNow().UtcDateTime);
            SavePicks(profileId, recorded.Changes, "Random picks were not saved.");
        }

        response = ApiContractMapper.MapRandomPickCycle(recorded.Cycle);
        recordedIds = joined.Select(file => file.Id).ToList();
        LogRandom("RecordPicks", "Random picks recorded count={Count}", options, eligible?.Count ?? 0, stopwatch, joined.Count);
        return true;
    }

    /// <summary>
    /// The cycle numbers a pick with the same request and profile would start from. Changes nothing.
    /// </summary>
    public bool TryGetRandomCycle(
        RandomCycleRequest request,
        out RandomPickCycleResponse? response,
        out int statusCode,
        out string? error,
        LibraryProfileView? profile = null)
    {
        response = null;
        var options = ReadPickOptions(request.Options);
        if (!TryQueryEligible(request, options, profile, out var eligible, out statusCode, out error))
        {
            return false;
        }

        var memory = _catalog.Session.ReadRandomPicks(ProfileIdOf(profile));
        response = ApiContractMapper.MapRandomPickCycle(
            RandomSelectionEngineCore.GetCycle(memory, eligible ?? [], options, _time.GetUtcNow().UtcDateTime));
        return true;
    }

    /// <summary>
    /// Starts the profile's shuffle cycle over, as <paramref name="profile"/> names it (null for the default profile),
    /// and keeps the last picks Spread looks at. False, with a <c>last.log</c> warning, for a write the catalog doesn't
    /// take.
    /// </summary>
    public bool TryResetRandom(LibraryProfileView? profile = null)
    {
        try
        {
            lock (_randomizationLock)
            {
                _catalog.Session.ResetRandomPicks(ProfileIdOf(profile));
            }
        }
        catch (Exception ex)
        {
            _logger.LogEntry(LogLevel.Warning, Fields("ResetPicks"), ex, "Random picks were not reset.");
            return false;
        }

        _logger.LogEntry(LogLevel.Information, Fields("ResetPicks"), "Random picks reset.");
        return true;
    }

    /// <summary>
    /// Saves a pick, or a record's picks, in the profile's random picks, in one commit. Picks the catalog doesn't take, as
    /// when another write holds it past its busy timeout, are none of them remembered, though a pick still plays, and
    /// <c>last.log</c> gets one warning, <paramref name="failure"/>.
    /// </summary>
    private void SavePicks(string profileId, IReadOnlyList<RandomPickChange> changes, string failure)
    {
        try
        {
            _catalog.Session.RunInTransaction(() =>
            {
                foreach (var change in changes)
                {
                    _catalog.Session.SaveRandomPick(profileId, change);
                }
            });
        }
        catch (Exception ex)
        {
            _logger.LogEntry(LogLevel.Warning, Fields("SavePicks"), ex, failure);
        }
    }

    private static string ProfileIdOf(LibraryProfileView? profile) => (profile ?? LibraryProfileView.Everything).ProfileId;

    /// <summary>
    /// The pick options a request's options stand for. A missing option, an unknown window, and an unknown tag spread
    /// read as the default, and blank category ids are left out.
    /// </summary>
    internal static RandomPickOptions ReadPickOptions(RandomPickOptionsRequest? options)
    {
        if (options is null)
        {
            return RandomPickOptions.Default;
        }

        return new RandomPickOptions
        {
            Shuffle = options.Shuffle,
            RememberPlaysForDays = options.RememberPlaysForDays switch
            {
                null => null,
                1 or 7 or 30 or 90 => options.RememberPlaysForDays,
                _ => RandomPickOptions.Default.RememberPlaysForDays
            },
            SpreadByFolder = options.SpreadByFolder,
            SpreadByTags = ReadTagSpread(options.SpreadByTags),
            SpreadCategoryIds = (options.SpreadCategoryIds ?? [])
                .Where(id => !string.IsNullOrWhiteSpace(id))
                .Select(id => id.Trim())
                .ToList(),
            FavorLessPlayed = options.FavorLessPlayed,
            FavorNewlyAdded = options.FavorNewlyAdded,
            FavorNewlyCreated = options.FavorNewlyCreated,
            FavorHigherRated = options.FavorHigherRated
        };
    }

    private static TagSpreadValue ReadTagSpread(string? value)
    {
        if (string.Equals(value, "allTags", StringComparison.OrdinalIgnoreCase))
        {
            return TagSpreadValue.AllTags;
        }

        return string.Equals(value, "byCategory", StringComparison.OrdinalIgnoreCase)
            ? TagSpreadValue.ByCategory
            : TagSpreadValue.Off;
    }

    /// <summary>
    /// The library's eligible items for a pick or a cycle read: the request's filter's, or the built-in default filter's
    /// without one, as the profile reads it, in the profile's sources, of the media types asked for, with the tags the
    /// profile shows only under tag spread. Null when the request asks for neither media type.
    /// </summary>
    private bool TryQueryEligible(
        RandomCycleRequest request,
        RandomPickOptions options,
        LibraryProfileView? profile,
        out List<RandomizationItem>? eligible,
        out int statusCode,
        out string? error)
    {
        eligible = null;
        error = null;
        statusCode = StatusCodes.Status200OK;

        int itemCount;
        try
        {
            itemCount = _catalog.Session.CountItems();
        }
        catch (Exception ex)
        {
            _logger.LogEntry(LogLevel.Warning, Fields("PickRandom"), ex, "Could not count the library's items.");
            error = "The server couldn't read the library.";
            statusCode = StatusCodes.Status503ServiceUnavailable;
            return false;
        }

        if (itemCount == 0)
        {
            error = "The library is empty.";
            statusCode = StatusCodes.Status503ServiceUnavailable;
            return false;
        }

        if (!LibraryListFilterParser.TryParse(request.FilterState, out var filter, out error))
        {
            statusCode = StatusCodes.Status400BadRequest;
            return false;
        }

        if (!request.IncludeVideos && !request.IncludePhotos)
        {
            return true;
        }

        MediaTypeValue? requiredMediaType = null;
        if (!request.IncludeVideos)
        {
            requiredMediaType = MediaTypeValue.Photo;
        }
        else if (!request.IncludePhotos)
        {
            requiredMediaType = MediaTypeValue.Video;
        }

        try
        {
            eligible = _catalog.Session.QueryRandomCandidates(
                filter ?? new FilterStateModel(),
                requiredMediaType,
                includeTags: options.SpreadByTags != TagSpreadValue.Off,
                profile);
        }
        catch (Exception ex)
        {
            _logger.LogEntry(LogLevel.Warning, Fields("PickRandom"), ex, "Could not query the library's eligible items.");
            error = "The server couldn't read the library.";
            statusCode = StatusCodes.Status503ServiceUnavailable;
            return false;
        }

        return true;
    }

    private static ServerLogFields Fields(string operation) => new(ServerLogCategory.Action, LogComponent, operation);

    /// <summary>
    /// A request's one <c>last.log</c> line: what it did, with the counts <paramref name="what"/> names, then its options,
    /// window, eligible count, and time.
    /// </summary>
    private void LogRandom(string operation, string what, RandomPickOptions options, int eligibleCount, Stopwatch stopwatch, params object?[] counts)
    {
        var remember = options.RememberPlaysForDays is int days ? $"{days}d" : "all";
        _logger.LogEntry(
            LogLevel.Information,
            Fields(operation),
            what + " options={Options} remember={Remember} eligible={Eligible} elapsedMs={ElapsedMs}.",
            [.. counts, DescribeOptions(options), remember, eligibleCount, stopwatch.ElapsedMilliseconds]);
    }

    /// <summary>The options that are on, such as <c>shuffle,spreadByFolder</c>, or <c>none</c>.</summary>
    private static string DescribeOptions(RandomPickOptions options)
    {
        var on = new List<string>();
        if (options.Shuffle)
        {
            on.Add("shuffle");
        }

        if (options.SpreadByFolder)
        {
            on.Add("spreadByFolder");
        }

        if (options.SpreadByTags == TagSpreadValue.AllTags)
        {
            on.Add("spreadByTags:allTags");
        }
        else if (options.SpreadByTags == TagSpreadValue.ByCategory)
        {
            on.Add("spreadByTags:byCategory");
        }

        if (options.FavorLessPlayed)
        {
            on.Add("favorLessPlayed");
        }

        if (options.FavorNewlyAdded)
        {
            on.Add("favorNewlyAdded");
        }

        if (options.FavorNewlyCreated)
        {
            on.Add("favorNewlyCreated");
        }

        if (options.FavorHigherRated)
        {
            on.Add("favorHigherRated");
        }

        return on.Count == 0 ? "none" : string.Join(',', on);
    }

    // The codes a playback session's start answers for an item that can't play.
    public const string PlaybackStartErrorInvalidId = "play_item_id_invalid";
    public const string PlaybackStartErrorNotFound = "play_item_not_found";
    public const string PlaybackStartErrorMediaMissing = "play_media_missing";
    public const string PlaybackStartErrorSourceDisabled = "play_source_disabled";
    public const string PlaybackStartErrorUnsupportedMedia = "play_unsupported_media";
    public const string PlaybackStartErrorMediaUnreadable = "play_media_unreadable";

    /// <summary>
    /// The item with this catalog id when it can play: in the library, in an enabled source, with its file there and
    /// readable, and of a type the server supports. Otherwise the refusal's status, reason, and code, which a playback
    /// session's start answers with.
    /// </summary>
    public bool TryReadPlayableItem(
        string itemId,
        out CatalogPlaybackItem? item,
        out int statusCode,
        out string? error,
        out string? errorCode)
    {
        item = null;
        error = null;
        errorCode = null;
        statusCode = StatusCodes.Status200OK;

        if (string.IsNullOrWhiteSpace(itemId))
        {
            statusCode = StatusCodes.Status400BadRequest;
            error = "itemId is required";
            errorCode = PlaybackStartErrorInvalidId;
            return false;
        }

        var trimmedId = itemId.Trim();
        var match = _catalog.Session.ReadPlaybackItem(trimmedId);
        if (match == null || string.IsNullOrWhiteSpace(match.FullPath))
        {
            statusCode = StatusCodes.Status404NotFound;
            error = "Item not found";
            errorCode = PlaybackStartErrorNotFound;
            return false;
        }

        if (!match.IsSourceEnabled)
        {
            statusCode = StatusCodes.Status409Conflict;
            error = "Source is disabled for this item";
            errorCode = PlaybackStartErrorSourceDisabled;
            return false;
        }

        var fileState = MediaFileProbe.Probe(match.FullPath, out var readError);
        if (fileState == MediaFileState.Missing)
        {
            statusCode = StatusCodes.Status404NotFound;
            error = "Media file not found";
            errorCode = PlaybackStartErrorMediaMissing;
            return false;
        }

        if (fileState == MediaFileState.Unreadable)
        {
            _logger.LogEntry(LogLevel.Warning, Fields("ReadMedia"), readError, "Play media read failed item={ItemId}.", match.Id);
            statusCode = StatusCodes.Status503ServiceUnavailable;
            error = "Media file can't be read";
            errorCode = PlaybackStartErrorMediaUnreadable;
            return false;
        }

        if (!SupportedMediaExtensions.IsSupportedFilePath(match.FullPath))
        {
            statusCode = StatusCodes.Status415UnsupportedMediaType;
            error = "Unsupported media type";
            errorCode = PlaybackStartErrorUnsupportedMedia;
            return false;
        }

        item = match;
        return true;
    }

    /// <summary>The item as a random pick and a playback session's start answer it.</summary>
    internal static PlaybackItemResponse PlaybackResponse(CatalogPlaybackItem item)
    {
        return ApiContractMapper.MapPlaybackItem(
            id: item.FullPath,
            itemId: item.Id,
            fileName: string.IsNullOrWhiteSpace(item.FileName) ? Path.GetFileName(item.FullPath) : item.FileName,
            title: item.Title,
            mediaType: MediaTypeName(item.MediaType),
            durationSeconds: DurationSeconds(item.DurationTicks),
            integratedLoudness: item.IntegratedLoudness,
            peakDb: item.PeakDb,
            isFavorite: item.IsFavorite,
            isBlacklisted: item.IsBlacklisted,
            ratingHalfStars: item.RatingHalfStars);
    }

    private static string MediaTypeName(int mediaType)
    {
        return mediaType == (int)MediaTypeValue.Photo ? "photo" : "video";
    }

    private static double? DurationSeconds(long? ticks)
    {
        return ticks is long value ? value / (double)TimeSpan.TicksPerSecond : null;
    }
}
