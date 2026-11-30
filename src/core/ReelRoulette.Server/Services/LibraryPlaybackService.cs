using System.Diagnostics;
using System.Text.Json;
using ReelRoulette.Core.Filtering;
using ReelRoulette.Core.Library;
using ReelRoulette.Core.Randomization;
using ReelRoulette.Server.Contracts;

namespace ReelRoulette.Server.Services;

public sealed class LibraryPlaybackService
{
    private readonly LibraryCatalogHost _catalog;
    private readonly ServerMediaTokenStore _tokenStore;
    private readonly ILogger<LibraryPlaybackService> _logger;
    private readonly ServerLogService? _serverLog;
    private readonly Random _random;
    private readonly TimeProvider _time;

    /// <summary>Held while a pick reads a profile's picks and saves its own, so each pick sees the one before it.</summary>
    private readonly object _randomizationLock = new();

    public LibraryPlaybackService(
        ServerMediaTokenStore tokenStore,
        ILogger<LibraryPlaybackService> logger,
        LibraryCatalogHost catalog,
        ServerLogService? serverLog = null,
        Random? random = null,
        TimeProvider? time = null)
    {
        _tokenStore = tokenStore;
        _logger = logger;
        _catalog = catalog;
        _serverLog = serverLog;
        _random = random ?? Random.Shared;
        _time = time ?? TimeProvider.System;
    }

    /// <summary>
    /// Picks one of the eligible items, as <paramref name="profile"/> shows the library (null for everything, as the
    /// default profile), with the request's options, and saves the pick in the profile's random picks. On success the
    /// response holds the item, or null when nothing is eligible, and the cycle numbers after the pick.
    /// </summary>
    public bool TrySelectRandom(
        RandomRequest request,
        IReadOnlyList<StoredPreset> presets,
        out RandomPickResponse? response,
        out int statusCode,
        out string? error,
        LibraryProfileView? profile = null)
    {
        var stopwatch = Stopwatch.StartNew();
        response = null;
        var options = ReadPickOptions(request.Options);
        if (!TryQueryEligible(request, presets, options, profile, out var eligible, out statusCode, out error))
        {
            return false;
        }

        if (eligible is null || eligible.Count == 0)
        {
            if (eligible is not null)
            {
                LogPick(options, 0, stopwatch);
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
            picked = RandomSelectionEngineCore.SelectItem(memory, eligible, options, _time.GetUtcNow().UtcDateTime, _random)!;

            // A refresh can remove the picked item after the eligible query read it, and its pick is then not saved.
            selected = _catalog.Session.ReadPlaybackItem(picked.Item.Id);
            if (selected == null || string.IsNullOrWhiteSpace(selected.FullPath))
            {
                error = "The picked file is no longer in the library.";
                statusCode = StatusCodes.Status404NotFound;
                return false;
            }

            SavePick(profileId, picked.Change);
        }

        response = new RandomPickResponse
        {
            Item = PlaybackResponse(selected),
            Cycle = ApiContractMapper.MapRandomPickCycle(picked.Cycle)
        };
        LogPick(options, eligible.Count, stopwatch);
        return true;
    }

    /// <summary>
    /// The cycle numbers a pick with the same request and profile would start from. Changes nothing.
    /// </summary>
    public bool TryGetRandomCycle(
        RandomRequest request,
        IReadOnlyList<StoredPreset> presets,
        out RandomPickCycleResponse? response,
        out int statusCode,
        out string? error,
        LibraryProfileView? profile = null)
    {
        response = null;
        var options = ReadPickOptions(request.Options);
        if (!TryQueryEligible(request, presets, options, profile, out var eligible, out statusCode, out error))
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
            _serverLog?.Append("warn", $"Random picks were not reset: {ex.Message}");
            return false;
        }

        _serverLog?.Append("info", "Random picks reset.");
        return true;
    }

    /// <summary>
    /// Saves a pick in the profile's random picks. One the catalog doesn't take, as when another write holds it past its
    /// busy timeout, still plays but isn't remembered, and <c>last.log</c> gets a warning.
    /// </summary>
    private void SavePick(string profileId, RandomPickChange change)
    {
        try
        {
            _catalog.Session.SaveRandomPick(profileId, change);
        }
        catch (Exception ex)
        {
            _serverLog?.Append("warn", $"Random pick was not saved: {ex.Message}");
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
    /// The library's eligible items for a pick or a cycle read: the filter's, as the profile reads it, in the profile's
    /// sources, of the media types asked for, with the tags the profile shows only under tag spread. Null when the
    /// request asks for neither media type.
    /// </summary>
    private bool TryQueryEligible(
        RandomRequest request,
        IReadOnlyList<StoredPreset> presets,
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
            _logger.LogWarning(ex, "Could not count library items in '{DatabasePath}'.", _catalog.Session.DatabasePath);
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

        if (!TryResolveFilter(request, presets, out var filter, out statusCode, out error) || filter is null)
        {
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
                filter,
                requiredMediaType,
                includeTags: options.SpreadByTags != TagSpreadValue.Off,
                profile);
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Could not query eligible library items in '{DatabasePath}'.", _catalog.Session.DatabasePath);
            error = "The server couldn't read the library.";
            statusCode = StatusCodes.Status503ServiceUnavailable;
            return false;
        }

        return true;
    }

    private void LogPick(RandomPickOptions options, int eligibleCount, Stopwatch stopwatch)
    {
        var remember = options.RememberPlaysForDays is int days ? $"{days}d" : "all";
        _serverLog?.Append(
            "info",
            $"Random pick options={DescribeOptions(options)} remember={remember} eligible={eligibleCount} elapsedMs={stopwatch.ElapsedMilliseconds}.");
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

    public const string PlayItemErrorInvalidId = "play_item_id_invalid";
    public const string PlayItemErrorNotFound = "play_item_not_found";
    public const string PlayItemErrorMediaMissing = "play_media_missing";
    public const string PlayItemErrorSourceDisabled = "play_source_disabled";
    public const string PlayItemErrorUnsupportedMedia = "play_unsupported_media";
    public const string PlayItemErrorMediaUnreadable = "play_media_unreadable";

    public bool TryPlayItem(
        string itemId,
        bool forceMediaMissing,
        out PlaybackItemResponse? response,
        out int statusCode,
        out string? error,
        out string? errorCode)
    {
        response = null;
        error = null;
        errorCode = null;
        statusCode = StatusCodes.Status200OK;

        if (string.IsNullOrWhiteSpace(itemId))
        {
            statusCode = StatusCodes.Status400BadRequest;
            error = "itemId is required";
            errorCode = PlayItemErrorInvalidId;
            return false;
        }

        var trimmedId = itemId.Trim();
        var match = _catalog.Session.ReadPlaybackItem(trimmedId);
        if (match == null || string.IsNullOrWhiteSpace(match.FullPath))
        {
            statusCode = StatusCodes.Status404NotFound;
            error = "Item not found";
            errorCode = PlayItemErrorNotFound;
            return false;
        }

        if (!match.IsSourceEnabled)
        {
            statusCode = StatusCodes.Status409Conflict;
            error = "Source is disabled for this item";
            errorCode = PlayItemErrorSourceDisabled;
            return false;
        }

        Exception? readError = null;
        var fileState = forceMediaMissing ? MediaFileState.Missing : MediaFileProbe.Probe(match.FullPath, out readError);
        if (fileState == MediaFileState.Missing)
        {
            statusCode = StatusCodes.Status404NotFound;
            error = "Media file not found";
            errorCode = PlayItemErrorMediaMissing;
            return false;
        }

        if (fileState == MediaFileState.Unreadable)
        {
            _serverLog?.Append("warn", $"Play media read failed item={match.Id} error={readError?.GetType().Name}.");
            statusCode = StatusCodes.Status503ServiceUnavailable;
            error = "Media file can't be read";
            errorCode = PlayItemErrorMediaUnreadable;
            return false;
        }

        if (!SupportedMediaExtensions.IsSupportedFilePath(match.FullPath))
        {
            statusCode = StatusCodes.Status415UnsupportedMediaType;
            error = "Unsupported media type";
            errorCode = PlayItemErrorUnsupportedMedia;
            return false;
        }

        response = PlaybackResponse(match);
        return true;
    }

    /// <summary>The file a token from the random or play route names. An item id or a full path is not a token.</summary>
    public bool TryResolveMediaPath(string token, out string fullPath)
    {
        return _tokenStore.TryResolve(token, out fullPath);
    }

    /// <summary>The filter preset whose id is <paramref name="presetId"/>, exactly. A preset's name finds nothing.</summary>
    private static StoredPreset? ResolvePreset(IReadOnlyList<StoredPreset> presets, string presetId)
    {
        if (string.IsNullOrWhiteSpace(presetId))
        {
            return null;
        }

        return (presets ?? [])
            .FirstOrDefault(p => string.Equals(p.Id, presetId, StringComparison.Ordinal));
    }

    private static bool TryResolveFilter(
        RandomRequest request,
        IReadOnlyList<StoredPreset> presets,
        out FilterStateModel? filter,
        out int statusCode,
        out string? error)
    {
        statusCode = StatusCodes.Status200OK;
        error = null;
        filter = null;

        JsonElement? element = null;
        if (request.FilterState.HasValue &&
            request.FilterState.Value.ValueKind is not JsonValueKind.Null and not JsonValueKind.Undefined)
        {
            element = request.FilterState.Value;
        }
        else
        {
            var preset = ResolvePreset(presets, request.PresetId);
            var isAllMedia = string.Equals(request.PresetId, "all-media", StringComparison.OrdinalIgnoreCase);
            if (preset is null && !isAllMedia)
            {
                statusCode = string.IsNullOrWhiteSpace(request.PresetId)
                    ? StatusCodes.Status400BadRequest
                    : StatusCodes.Status404NotFound;
                error = string.IsNullOrWhiteSpace(request.PresetId)
                    ? "Either filterState or presetId is required."
                    : $"Preset '{request.PresetId}' not found.";
                return false;
            }

            if (preset != null &&
                preset.Content.ValueKind is not JsonValueKind.Null and not JsonValueKind.Undefined)
            {
                element = preset.Content;
            }
        }

        if (!LibraryListFilterParser.TryParse(element, out filter, out error))
        {
            statusCode = StatusCodes.Status400BadRequest;
            return false;
        }

        filter ??= new FilterStateModel();
        return true;
    }

    /// <summary>A random pick's or a direct play's answer: the item, with a media token for its file.</summary>
    private PlaybackItemResponse PlaybackResponse(CatalogPlaybackItem item)
    {
        var token = _tokenStore.CreateToken(item.FullPath);
        return ApiContractMapper.MapPlaybackItem(
            id: item.FullPath,
            itemId: item.Id,
            displayName: string.IsNullOrWhiteSpace(item.FileName) ? Path.GetFileName(item.FullPath) : item.FileName,
            mediaType: MediaTypeName(item.MediaType),
            durationSeconds: DurationSeconds(item.DurationTicks),
            integratedLoudness: item.IntegratedLoudness,
            peakDb: item.PeakDb,
            mediaUrl: $"/api/media/{token}",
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
