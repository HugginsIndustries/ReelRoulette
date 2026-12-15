using System.Diagnostics;
using System.Globalization;
using System.Text.Json.Nodes;
using Microsoft.Extensions.Logging.Abstractions;
using ReelRoulette.Core.Filtering;
using ReelRoulette.Core.Fingerprints;
using ReelRoulette.Core.Library;
using ReelRoulette.Core.Storage;
using ReelRoulette.Core.Tags;
using ReelRoulette.Server.Contracts;

namespace ReelRoulette.Server.Services;

public static class LibraryQueryLimits
{
    public const int DefaultLimit = 100;
    /// <summary>Large enough that a client reloads the window it has loaded in one request.</summary>
    public const int MaxLimit = 10_000;
}

public sealed class LibraryQueryOutcome
{
    public bool Accepted { get; init; }
    public string? Error { get; init; }
    public JsonObject? Body { get; init; }

    public static LibraryQueryOutcome Reject(string error) => new() { Accepted = false, Error = error };

    public static LibraryQueryOutcome Ok(JsonObject body) => new() { Accepted = true, Body = body };
}

/// <summary>
/// What an apply of item tags did: added or removed some, found every item already that way, or was refused for a tag
/// id no tag has.
/// </summary>
public enum ItemTagApplyOutcome
{
    Applied,
    Unchanged,
    TagGone
}

public sealed class LibraryOperationsService
{
    // The reasons duplicate apply gives a file it didn't delete.
    private const string SameFileAsKeptReason = "It is the same file as the one to keep.";
    private const string KeptFileUnavailableReason =
        "The file to keep isn't on disk or can't be read, so this group was left as it is.";
    private const string FileNotOnDiskReason = "The file isn't on disk.";
    private const string FileNotDeletedReason = "The file couldn't be deleted.";

    private readonly object _lock = new();
    private readonly ServerLogService _serverLog;
    private readonly ILogger<LibraryOperationsService> _logger;
    private readonly LibraryCatalogHost _catalog;

    public LibraryOperationsService(
        LibraryCatalogHost catalog,
        ServerLogService serverLog,
        ILogger<LibraryOperationsService>? logger = null)
    {
        _logger = logger ?? NullLogger<LibraryOperationsService>.Instance;
        _serverLog = serverLog;
        _catalog = catalog;
    }

    public void WriteCatalogCheckpoint(string destinationPath)
    {
        try
        {
            LibraryCatalogStore.WriteCheckpoint(_catalog.Session.DatabasePath, destinationPath);
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Catalog checkpoint failed.");
            throw;
        }
    }

    public JsonObject? ReadLibraryItem(string? identifier)
    {
        if (string.IsNullOrWhiteSpace(identifier))
        {
            return null;
        }

        LibraryCatalogItem? item;
        lock (_lock)
        {
            item = _catalog.Session.ReadListedItem(identifier);
        }

        return item == null ? null : LibraryCatalogSession.ToItemJson(item);
    }

    /// <summary>
    /// One browse page, as <paramref name="profile"/> shows the library (null for everything): of its sources, with the
    /// filter's conditions on the tags it hides left out.
    /// <paramref name="enrichItems"/> adds the per-request item fields, such as thumbnails, before the request's one
    /// <c>last.log</c> line, so its elapsed time covers them.
    /// </summary>
    public LibraryQueryOutcome QueryLibrary(
        LibraryQueryRequest? request,
        Action<JsonArray>? enrichItems = null,
        LibraryProfileView? profile = null)
    {
        var stopwatch = Stopwatch.StartNew();
        request ??= new LibraryQueryRequest();
        if (!TryParseSort(request.SortMode, out var sort, out var sortError))
        {
            return LibraryQueryOutcome.Reject(sortError!);
        }

        var offset = request.Offset ?? 0;
        if (offset < 0)
        {
            return LibraryQueryOutcome.Reject("offset must be zero or greater");
        }

        var limit = request.Limit ?? LibraryQueryLimits.DefaultLimit;
        if (limit < 1 || limit > LibraryQueryLimits.MaxLimit)
        {
            return LibraryQueryOutcome.Reject($"limit must be from 1 through {LibraryQueryLimits.MaxLimit}");
        }

        LibraryListResult page;
        lock (_lock)
        {
            if (!LibraryListFilterParser.TryParse(request.FilterState, out var filter, out var filterError))
            {
                return LibraryQueryOutcome.Reject(filterError!);
            }

            page = _catalog.Session.QueryList(new LibraryListRequest
            {
                Search = request.Search,
                Filter = filter,
                Profile = profile,
                Sort = sort,
                SortDescending = request.SortDescending ?? false,
                Offset = offset,
                Limit = limit
            });
        }

        var items = ListedItemsJson(page.Items);
        enrichItems?.Invoke(items);
        _serverLog.Append(
            ServerLogLevel.Info,
            $"Library query offset={offset} limit={limit} sort={sort} descending={request.SortDescending ?? false} total={page.TotalCount} baseline={page.SearchBaselineCount} returned={page.Items.Count} elapsedMs={stopwatch.ElapsedMilliseconds}.");
        return LibraryQueryOutcome.Ok(new JsonObject
        {
            ["items"] = items,
            ["totalCount"] = page.TotalCount,
            ["searchBaselineCount"] = page.SearchBaselineCount
        });
    }

    /// <summary>
    /// The named items the library lists, each once, in the request's sort or in the order first named, each with what
    /// <paramref name="enrichItems"/> adds, as the list query's items, or the reason the sort is refused. It writes one
    /// <c>last.log</c> line after enriching them.
    /// </summary>
    public LibraryQueryOutcome ReadLibraryItems(LibraryItemsRequest? request, Action<JsonArray>? enrichItems = null)
    {
        var stopwatch = Stopwatch.StartNew();
        request ??= new LibraryItemsRequest();
        LibraryListSort? sort = null;
        // A blank sort keeps the order named, where the list query takes it as Name.
        if (!string.IsNullOrWhiteSpace(request.SortMode))
        {
            if (!TryParseSort(request.SortMode, out var parsed, out var sortError))
            {
                return LibraryQueryOutcome.Reject(sortError!);
            }

            sort = parsed;
        }

        List<LibraryCatalogItem> found;
        lock (_lock)
        {
            found = _catalog.Session.ReadListedItems(request.ItemIds, sort, request.SortDescending ?? false);
        }

        var items = ListedItemsJson(found);
        enrichItems?.Invoke(items);
        _serverLog.Append(
            ServerLogLevel.Info,
            $"Library items requested={request.ItemIds?.Count ?? 0} found={found.Count} elapsedMs={stopwatch.ElapsedMilliseconds}.");
        return LibraryQueryOutcome.Ok(new JsonObject { ["items"] = items });
    }

    /// <summary>Listed items as the list query answers them, with their thumbnails' sizes when both are known.</summary>
    private static JsonArray ListedItemsJson(IEnumerable<LibraryCatalogItem> listed)
    {
        var items = new JsonArray();
        foreach (var item in listed)
        {
            var node = LibraryCatalogSession.ToItemJson(item);
            if (item.ThumbnailWidth is > 0 && item.ThumbnailHeight is > 0)
            {
                node["thumbnailWidth"] = item.ThumbnailWidth.Value;
                node["thumbnailHeight"] = item.ThumbnailHeight.Value;
            }

            items.Add(node);
        }

        return items;
    }

    /// <summary>
    /// The id of every item the browse query with the same filter, search, and profile matches, for selecting
    /// all of them, or only those of the request's <see cref="LibraryIdsQueryRequest.ItemIds"/> that match, for checking
    /// a selection, or the reason the filter is refused.
    /// </summary>
    public LibraryIdsQueryResponse? QueryLibraryIds(
        LibraryIdsQueryRequest? request,
        out string? error,
        LibraryProfileView? profile = null)
    {
        var stopwatch = Stopwatch.StartNew();
        request ??= new LibraryIdsQueryRequest();
        List<string> ids;
        lock (_lock)
        {
            if (!LibraryListFilterParser.TryParse(request.FilterState, out var filter, out error))
            {
                return null;
            }

            ids = _catalog.Session.QueryListIds(new LibraryListRequest
            {
                Search = request.Search,
                Filter = filter,
                Profile = profile
            });
        }

        // One full match costs about the same whatever the selection's size, where looking the ids up a chunk at a time
        // costs more than it from a few thousand ids on.
        var requested = request.ItemIds?.ToHashSet(StringComparer.Ordinal);
        if (requested != null)
        {
            ids = ids.Where(requested.Contains).ToList();
        }

        var requestedText = requested == null ? string.Empty : $" requested={requested.Count}";
        _serverLog.Append(ServerLogLevel.Info, $"Library ids query{requestedText} total={ids.Count} elapsedMs={stopwatch.ElapsedMilliseconds}.");
        return new LibraryIdsQueryResponse { Ids = ids };
    }

    /// <summary>
    /// How many of the named items are in the library, and how many of them are favorites, are blacklisted, have playback
    /// stats to clear, and are in sources of movies, for the library menus, and with
    /// <see cref="LibraryItemSummaryRequest.Details"/> their figures together, for the Info tab. It writes one
    /// <c>last.log</c> line with the counts, whether it read the details, and the elapsed time.
    /// </summary>
    public LibraryItemSummaryResponse SummarizeItems(LibraryItemSummaryRequest? request)
    {
        var stopwatch = Stopwatch.StartNew();
        var itemIds = request?.ItemIds ?? [];
        var withDetails = request?.Details == true;
        CatalogItemSummary summary;
        CatalogItemDetails? details = null;
        lock (_lock)
        {
            if (withDetails)
            {
                (summary, details) = _catalog.Session.SummarizeItemsWithDetails(itemIds);
            }
            else
            {
                summary = _catalog.Session.SummarizeItems(itemIds);
            }
        }

        _serverLog.Append(
            ServerLogLevel.Info,
            $"Library item summary requested={itemIds.Distinct(StringComparer.Ordinal).Count()} count={summary.Count} favorites={summary.FavoriteCount} blacklisted={summary.BlacklistedCount} played={summary.PlayedCount} inMovieSources={summary.InMovieSourceCount} details={(withDetails ? "true" : "false")} elapsedMs={stopwatch.ElapsedMilliseconds}.");
        return new LibraryItemSummaryResponse
        {
            Count = summary.Count,
            FavoriteCount = summary.FavoriteCount,
            BlacklistedCount = summary.BlacklistedCount,
            PlayedCount = summary.PlayedCount,
            InMovieSourceCount = summary.InMovieSourceCount,
            Details = details == null ? null : DetailsResponse(details)
        };
    }

    private static LibraryItemSummaryDetails DetailsResponse(CatalogItemDetails details) => new()
    {
        PlayCount = details.PlayCount,
        LastPlayedUtc = details.LastPlayedUtc,
        VideoCount = details.VideoCount,
        DurationSeconds = TimeSpan.FromTicks(details.DurationTicks).TotalSeconds,
        DateAddedUtc = Shared(details.DateAddedUtc, ticks => new DateTime(ticks, DateTimeKind.Utc)),
        DateCreatedUtc = Shared(details.DateCreatedUtc, ticks => new DateTime(ticks, DateTimeKind.Utc)),
        Rating = Shared(details.RatingHalfStars, halfStars => ItemRating.ToStars((int)halfStars)),
        HasAudio = Shared(details.HasAudio, hasAudio => hasAudio != 0),
        ReleaseDate = Shared(details.ReleaseDate, FilterDateRange.ParseDay),
        Title = Shared(details.Title),
        TagIds = [.. details.SharedTagIds.Order(StringComparer.Ordinal)]
    };

    /// <summary>A shared number field as the contract carries it, its value converted when there is one.</summary>
    private static SharedValue<T> Shared<T>(CatalogSharedNumber shared, Func<long, T> convert)
        where T : struct => new() { Mixed = shared.Mixed, Value = shared.Value is { } value ? convert(value) : null };

    private static SharedTextValue Shared(CatalogSharedText shared) => new() { Mixed = shared.Mixed, Value = shared.Value };

    /// <summary>A shared text field as the contract carries it, its text converted when there is one.</summary>
    private static SharedValue<T> Shared<T>(CatalogSharedText shared, Func<string, T> convert)
        where T : struct => new() { Mixed = shared.Mixed, Value = shared.Value is { } value ? convert(value) : null };

    /// <summary>
    /// The library's stats: totals over the enabled sources of the profile (<paramref name="profile"/>, null for every
    /// source), the baseline loudness over every enabled source, and each source's own figures.
    /// </summary>
    public LibraryStatsResponse GetLibraryStats(LibraryProfileView? profile = null)
    {
        lock (_lock)
        {
            var stats = _catalog.Session.ReadLibraryStats(profile);
            return new LibraryStatsResponse
            {
                Global = new LibraryGlobalStatsResponse
                {
                    TotalVideos = stats.Global.TotalVideos,
                    TotalPhotos = stats.Global.TotalPhotos,
                    TotalMedia = stats.Global.TotalMedia,
                    Favorites = stats.Global.Favorites,
                    Blacklisted = stats.Global.Blacklisted,
                    Rated = stats.Global.Rated,
                    UniquePlayedMedia = stats.Global.UniquePlayedMedia,
                    NeverPlayedMedia = stats.Global.NeverPlayedMedia,
                    TotalPlays = stats.Global.TotalPlays,
                    VideosWithAudio = stats.Global.VideosWithAudio,
                    VideosWithoutAudio = stats.Global.VideosWithoutAudio,
                    BaselineLoudnessLufs = stats.Global.BaselineLoudnessLufs
                },
                Sources = stats.Sources
                    .Select(source => new SourceStatsResponse
                    {
                        SourceId = source.SourceId,
                        RootPath = source.RootPath,
                        DisplayName = LibrarySourcePath.ResolveDisplayName(source.DisplayName, source.RootPath),
                        IsEnabled = source.IsEnabled,
                        MediaTypes = source.MediaTypes,
                        Contents = source.Contents,
                        TotalVideos = source.TotalVideos,
                        TotalPhotos = source.TotalPhotos,
                        TotalMedia = source.TotalMedia,
                        VideosWithAudio = source.VideosWithAudio,
                        VideosWithoutAudio = source.VideosWithoutAudio,
                        TotalDurationSeconds = source.TotalDurationSeconds,
                        AverageDurationSeconds = source.AverageDurationSeconds
                    })
                    .ToList()
            };
        }
    }

    /// <summary>Sets or clears an item's favorite, returning its favorite and blacklist before and after, or null when it isn't in the library.</summary>
    public CatalogItemFlagChange? SetFavorite(string itemId, bool isFavorite)
    {
        return SetItemFlag(itemId, CatalogItemFlag.Favorite, isFavorite);
    }

    /// <summary>Sets or clears an item's blacklist, returning its favorite and blacklist before and after, or null when it isn't in the library.</summary>
    public CatalogItemFlagChange? SetBlacklist(string itemId, bool isBlacklisted)
    {
        return SetItemFlag(itemId, CatalogItemFlag.Blacklist, isBlacklisted);
    }

    /// <summary>
    /// Sets or clears favorite or blacklist on every named item in one write, for a bulk request, and returns each
    /// named item in the library with its favorite and blacklist before and after. It writes one <c>last.log</c> line
    /// with the counts and the elapsed time.
    /// </summary>
    public IReadOnlyList<CatalogItemFlagChange> SetItemsFlag(IReadOnlyList<string> itemIds, CatalogItemFlag flag, bool value)
    {
        var stopwatch = Stopwatch.StartNew();
        var changes = WriteItemsFlag(itemIds, flag, value);
        var flagName = flag == CatalogItemFlag.Favorite ? "favorite" : "blacklist";
        _serverLog.Append(
            ServerLogLevel.Info,
            $"Bulk item state flag={flagName} value={(value ? "true" : "false")} count={changes.Count} changed={changes.Count(change => change.Changed)} elapsedMs={stopwatch.ElapsedMilliseconds}.");
        return changes;
    }

    private IReadOnlyList<CatalogItemFlagChange> WriteItemsFlag(IReadOnlyList<string> itemIds, CatalogItemFlag flag, bool value)
    {
        lock (_lock)
        {
            return _catalog.Session.SetItemsFlag(itemIds, flag, value);
        }
    }

    /// <summary>
    /// Sets the item's rating in half stars, or clears it with null, and returns the item with its rating before and
    /// after, so the caller can tell whether it changed, or null for an item not in the library.
    /// </summary>
    public CatalogItemRatingChange? SetRating(string itemId, int? halfStars)
    {
        return string.IsNullOrWhiteSpace(itemId) ? null : WriteItemsRating([itemId], halfStars).FirstOrDefault();
    }

    /// <summary>
    /// Sets one rating in half stars on every named item in one write, or clears it with null, for a bulk request, and
    /// returns each named item in the library with its rating before and after. It writes one <c>last.log</c> line
    /// with the counts and the elapsed time.
    /// </summary>
    public IReadOnlyList<CatalogItemRatingChange> SetItemsRating(IReadOnlyList<string> itemIds, int? halfStars)
    {
        var stopwatch = Stopwatch.StartNew();
        var changes = WriteItemsRating(itemIds, halfStars);
        var rating = ItemRating.ToStars(halfStars)?.ToString(CultureInfo.InvariantCulture) ?? "none";
        _serverLog.Append(
            ServerLogLevel.Info,
            $"Bulk rating rating={rating} count={changes.Count} changed={changes.Count(change => change.Changed)} elapsedMs={stopwatch.ElapsedMilliseconds}.");
        return changes;
    }

    private IReadOnlyList<CatalogItemRatingChange> WriteItemsRating(IReadOnlyList<string> itemIds, int? halfStars)
    {
        lock (_lock)
        {
            return _catalog.Session.SetItemsRating(itemIds, halfStars);
        }
    }

    /// <summary>
    /// Changes the item's metadata as <paramref name="update"/> says, and returns the item with its metadata before and
    /// after, so the caller can tell whether it changed, or null for an item not in the library.
    /// </summary>
    public CatalogItemMetadataChange? SetMetadata(string itemId, ItemMetadataUpdate update)
    {
        return string.IsNullOrWhiteSpace(itemId) ? null : WriteItemsMetadata([itemId], update).FirstOrDefault();
    }

    /// <summary>
    /// Changes the metadata of every named item as <paramref name="update"/> says, in one write, for a bulk request, and
    /// returns each named item in the library with its metadata before and after. It writes one <c>last.log</c> line with
    /// the fields named, the counts, and the elapsed time, and never the values, which are the user's own text.
    /// </summary>
    public IReadOnlyList<CatalogItemMetadataChange> SetItemsMetadata(IReadOnlyList<string> itemIds, ItemMetadataUpdate update)
    {
        var stopwatch = Stopwatch.StartNew();
        var changes = WriteItemsMetadata(itemIds, update);
        _serverLog.Append(
            ServerLogLevel.Info,
            $"Bulk metadata fields={update.Fields} count={changes.Count} changed={changes.Count(change => change.Changed)} elapsedMs={stopwatch.ElapsedMilliseconds}.");
        return changes;
    }

    private IReadOnlyList<CatalogItemMetadataChange> WriteItemsMetadata(IReadOnlyList<string> itemIds, ItemMetadataUpdate update)
    {
        lock (_lock)
        {
            return _catalog.Session.SetItemsMetadata(itemIds, update);
        }
    }

    /// <summary>
    /// Deletes the file of each named item from disk and removes the items whose files it deleted, with their tags, in
    /// one write. <paramref name="removedItemIds"/> is the ids of the items it removed. An item whose file isn't on
    /// disk, or can't be deleted, stays and is listed in the response's failures; an id no item has is skipped.
    /// </summary>
    public DeleteFilesResponse DeleteFiles(IReadOnlyList<string> itemIds, out IReadOnlyList<string> removedItemIds)
    {
        var stopwatch = Stopwatch.StartNew();
        IReadOnlyList<CatalogStoredItem> items;
        lock (_lock)
        {
            items = _catalog.Session.ReadItemsByIds(itemIds);
        }

        var outcome = DeleteFilesAndItems("Delete files", items, stopwatch);
        removedItemIds = outcome.RemovedItemIds;
        return new DeleteFilesResponse
        {
            DeletedCount = outcome.Deleted.Count,
            FailedItemIds = outcome.Failures.Select(failure => failure.Item.Id).ToList()
        };
    }

    /// <summary>
    /// The tag catalog, how many of the requested items hold each tag, and how many of them are in the library.
    /// </summary>
    public TagEditorModelResponse GetTagEditorModel(TagEditorModelRequest? request)
    {
        lock (_lock)
        {
            var read = _catalog.Session.ReadTagEditor(request?.ItemIds);
            var categories = read.Categories
                .Select(MapCategory)
                .Where(category => !string.IsNullOrWhiteSpace(category.Name))
                .ToList();
            EnsureUncategorizedSnapshot(categories);
            return new TagEditorModelResponse
            {
                Categories = categories
                    .OrderBy(category => category.SortOrder)
                    .ThenBy(category => category.Name, TagNameComparer.Instance)
                    .ToList(),
                Tags = read.Tags
                    .Select(tag => new TagSnapshot
                    {
                        Id = tag.Id,
                        Name = tag.Name,
                        CategoryId = LibraryCatalogStore.NormalizeCategoryId(tag.CategoryId)
                    })
                    .Where(tag => !string.IsNullOrWhiteSpace(tag.Name))
                    .OrderBy(tag => tag.Name, TagNameComparer.Instance)
                    .ToList(),
                TagCounts = read.TagCounts
                    .Select(tag => new TagItemCount { TagId = tag.TagId, ItemCount = tag.ItemCount })
                    .OrderBy(tag => tag.TagId, StringComparer.Ordinal)
                    .ToList(),
                ItemCount = read.ItemCount
            };
        }
    }

    public bool ApplyItemTags(ApplyItemTagsRequest request)
    {
        return ApplyItemTags(request, out _) == ItemTagApplyOutcome.Applied;
    }

    /// <summary>
    /// Adds and removes tags, by id, on every named item in one write, creating none. It is refused, changing nothing,
    /// when a tag id is no tag's, as after another device deleted the tag. <paramref name="resolvedItemIds"/> is each
    /// named item in the library, also when nothing changed. It writes one <c>last.log</c> line with the counts and the
    /// elapsed time.
    /// </summary>
    public ItemTagApplyOutcome ApplyItemTags(ApplyItemTagsRequest request, out List<string> resolvedItemIds)
    {
        var stopwatch = Stopwatch.StartNew();
        var outcome = ItemTagApplyOutcome.Unchanged;
        List<string> resolved = [];
        var changedItemCount = 0;
        if (request.ItemIds.Any(id => !string.IsNullOrWhiteSpace(id)))
        {
            lock (_lock)
            {
                var session = _catalog.Session;
                if (!AreTags(session, request.AddTagIds.Concat(request.RemoveTagIds)))
                {
                    outcome = ItemTagApplyOutcome.TagGone;
                }
                else if (session.ApplyItemTagEdits(request.ItemIds, request.AddTagIds, request.RemoveTagIds, out resolved, out changedItemCount))
                {
                    outcome = ItemTagApplyOutcome.Applied;
                }
            }
        }

        resolvedItemIds = resolved;
        _serverLog.Append(
            ServerLogLevel.Info,
            $"Apply item tags adds={request.AddTagIds.Count} removes={request.RemoveTagIds.Count} count={resolvedItemIds.Count} changed={changedItemCount} elapsedMs={stopwatch.ElapsedMilliseconds}.");
        return outcome;
    }

    /// <summary>Whether every non-blank one of <paramref name="tagIds"/> is a tag's id.</summary>
    private static bool AreTags(LibraryCatalogSession session, IEnumerable<string> tagIds)
    {
        var known = session.ReadTags().Select(tag => tag.Id).ToHashSet(StringComparer.Ordinal);
        return tagIds.Where(id => !string.IsNullOrWhiteSpace(id)).All(id => known.Contains(id.Trim()));
    }

    /// <summary>Creates or renames a category. A new one shows in every profile.</summary>
    public bool UpsertCategory(UpsertCategoryRequest request)
    {
        if (string.IsNullOrWhiteSpace(request.Name))
        {
            return false;
        }

        lock (_lock)
        {
            return _catalog.Session.UpsertCategory(request.Id, request.Name, request.SortOrder);
        }
    }

    /// <summary>
    /// Creates a tag, shown in every profile, with the id the request gives it. False, changing nothing, when another
    /// tag in its category has its name, ignoring case, or a tag has its id. A tag in another category may have its name.
    /// </summary>
    public bool CreateTag(CreateTagRequest request)
    {
        if (string.IsNullOrWhiteSpace(request.Id) || string.IsNullOrWhiteSpace(request.Name))
        {
            return false;
        }

        lock (_lock)
        {
            return _catalog.Session.CreateTag(request.Id, request.Name, request.CategoryId);
        }
    }

    /// <summary>
    /// The name of the category of this id, as the tag editor shows it, Uncategorized for none, or the id itself when the
    /// catalog has no such category.
    /// </summary>
    public string CategoryName(string? categoryId)
    {
        var id = LibraryCatalogStore.NormalizeCategoryId(categoryId);
        var category = GetTagEditorModel(new TagEditorModelRequest()).Categories
            .FirstOrDefault(category => string.Equals(category.Id, id, StringComparison.OrdinalIgnoreCase));
        return category?.Name ?? id;
    }

    /// <summary>
    /// Renames a tag, moves it, or both, merging it into another tag in the category it ends in that has the name it
    /// ends with, whose id <paramref name="mergedIntoId"/> is then; a null name keeps its own. False when the catalog
    /// doesn't have the tag.
    /// </summary>
    public bool UpdateTag(UpdateTagRequest request, out string? mergedIntoId)
    {
        mergedIntoId = null;
        if (string.IsNullOrWhiteSpace(request.Id) || (request.Name != null && string.IsNullOrWhiteSpace(request.Name)))
        {
            return false;
        }

        lock (_lock)
        {
            return _catalog.Session.UpdateTag(request.Id, request.Name, request.CategoryId, out mergedIntoId);
        }
    }

    /// <summary>Deletes a tag everywhere, in one write. False when the catalog doesn't have it.</summary>
    public bool DeleteTag(DeleteTagRequest request)
    {
        if (string.IsNullOrWhiteSpace(request.Id))
        {
            return false;
        }

        lock (_lock)
        {
            return _catalog.Session.DeleteTag(request.Id);
        }
    }

    /// <summary>
    /// Deletes a category, moving its tags to the category named or Uncategorized, and merging each whose name a tag
    /// there has into that tag, as <paramref name="merges"/> lists, in one write. False when the catalog doesn't have
    /// the category, or it is Uncategorized.
    /// </summary>
    public bool DeleteCategory(DeleteCategoryRequest request, out IReadOnlyList<(string FromId, string IntoId)> merges)
    {
        merges = [];
        if (string.IsNullOrWhiteSpace(request.CategoryId))
        {
            return false;
        }

        lock (_lock)
        {
            return _catalog.Session.DeleteCategory(request.CategoryId, request.NewCategoryId, out merges);
        }
    }

    /// <summary>
    /// Clears the playback stats of the named items, or of every item with <c>allItems</c>, and returns how many of
    /// them are in the library and how many had stats to clear. It writes one <c>last.log</c> line with the counts and
    /// the elapsed time.
    /// </summary>
    public CatalogPlaybackStatsClear ClearPlaybackStats(ClearPlaybackStatsRequest request)
    {
        var stopwatch = Stopwatch.StartNew();
        CatalogPlaybackStatsClear cleared;
        lock (_lock)
        {
            cleared = request.AllItems
                ? _catalog.Session.ClearAllPlaybackStats()
                : _catalog.Session.ClearPlaybackStats(request.ItemIds ?? []);
        }

        _serverLog.Append(
            ServerLogLevel.Info,
            $"Clear playback stats allItems={(request.AllItems ? "true" : "false")} count={cleared.Count} changed={cleared.Changed} elapsedMs={stopwatch.ElapsedMilliseconds}.");
        return cleared;
    }

    /// <summary>
    /// Records one play of the item at <paramref name="playedUtc"/>, a UTC time, as the catalog's
    /// <see cref="LibraryCatalogSession.RecordPlayback"/> describes.
    /// </summary>
    public RecordPlaybackResult RecordPlayback(string itemId, DateTime playedUtc)
    {
        if (string.IsNullOrWhiteSpace(itemId))
        {
            return new RecordPlaybackResult { Found = false };
        }

        lock (_lock)
        {
            var recorded = _catalog.Session.RecordPlayback(itemId, playedUtc);
            if (recorded == null)
            {
                return new RecordPlaybackResult { Found = false };
            }

            return new RecordPlaybackResult
            {
                Found = true,
                ItemId = recorded.Id,
                PlayCount = recorded.PlayCount,
                // A recorded play always leaves the item with a last played.
                LastPlayedUtc = recorded.LastPlayedUtc!.Value,
                PreviousLastPlayedUtc = recorded.PreviousLastPlayedUtc
            };
        }
    }

    public DuplicateScanResponse ScanDuplicates(DuplicateScanRequest request)
    {
        lock (_lock)
        {
            CatalogDuplicateScanScope scope;
            string? sourceId = null;
            if (request.Scope == "CurrentSource" && !string.IsNullOrWhiteSpace(request.SourceId))
            {
                scope = CatalogDuplicateScanScope.Source;
                sourceId = request.SourceId;
            }
            else if (request.Scope == "AllEnabledSources")
            {
                scope = CatalogDuplicateScanScope.EnabledSources;
            }
            else
            {
                scope = CatalogDuplicateScanScope.All;
            }

            var list = _catalog.Session.ReadDuplicateScanItems(scope, sourceId);
            var readyItems = list.Where(IsReadyFingerprint).ToList();
            var readyById = readyItems.ToDictionary(item => item.Id, StringComparer.Ordinal);
            var groups = FingerprintDuplicateHelper.BuildExactDuplicateGroups(readyItems.Select(item => new FingerprintDuplicateItem
            {
                ItemId = item.Id,
                Fingerprint = item.Fingerprint ?? string.Empty,
                IsReady = true
            }));

            var responseGroups = groups.Select(group =>
            {
                var responseGroup = new DuplicateGroupResponse
                {
                    Fingerprint = group.Fingerprint
                };

                foreach (var itemId in group.ItemIds)
                {
                    if (!readyById.TryGetValue(itemId, out var item))
                    {
                        continue;
                    }

                    responseGroup.Items.Add(new DuplicateGroupItemResponse
                    {
                        ItemId = item.Id,
                        FullPath = item.FullPath,
                        SourceId = item.SourceId,
                        IsFavorite = item.IsFavorite,
                        IsBlacklisted = item.IsBlacklisted,
                        PlayCount = item.PlayCount,
                        TagIds = [.. item.TagIds],
                        Rating = ItemRating.ToStars(item.RatingHalfStars),
                        DateCreatedUtc = item.LastWriteTimeUtc,
                        FileSizeBytes = item.FileSizeBytes
                    });
                }

                return responseGroup;
            }).ToList();

            return new DuplicateScanResponse
            {
                Groups = responseGroups,
                ExcludedPending = list.Count(item => item.FingerprintStatus == 0),
                ExcludedFailed = list.Count(item => item.FingerprintStatus == 2),
                ExcludedStale = list.Count(item => item.FingerprintStatus == 3)
            };
        }
    }

    /// <summary>
    /// Deletes the files of each selection's items but the one it keeps, and removes those items, as delete files
    /// does. <paramref name="removedItemIds"/> is the ids of the items it removed. A selection whose kept item isn't in
    /// the library is skipped. An item whose path is the kept item's, ignoring case, is never deleted, and a selection
    /// whose kept file isn't on disk or can't be read deletes nothing, so a selection never deletes the kept file or
    /// every copy; each such item is a failure with its reason.
    /// </summary>
    public DuplicateApplyResponse ApplyDuplicateSelection(DuplicateApplyRequest request, out IReadOnlyList<string> removedItemIds)
    {
        var stopwatch = Stopwatch.StartNew();
        removedItemIds = [];
        var response = new DuplicateApplyResponse();
        if (request.Selections.Count == 0)
        {
            return response;
        }

        var selections = new List<(CatalogStoredItem Kept, List<CatalogStoredItem> Others)>();
        lock (_lock)
        {
            foreach (var selection in request.Selections)
            {
                if (string.IsNullOrWhiteSpace(selection.KeepItemId) || selection.ItemIds.Count == 0)
                {
                    continue;
                }

                var keepItemId = selection.KeepItemId.Trim();
                var matched = _catalog.Session.ReadItemsByIds(selection.ItemIds);
                var kept = matched.FirstOrDefault(item => item.Id == keepItemId);
                if (kept != null)
                {
                    selections.Add((kept, matched.Where(item => item.Id != keepItemId).ToList()));
                }
            }
        }

        // The kept files are probed outside the lock, as the deletes run, since a share can be slow.
        var toDelete = new List<CatalogStoredItem>();
        var skipped = new List<DuplicateApplyFailure>();
        var keptFileUnavailable = 0;
        foreach (var (kept, others) in selections)
        {
            if (others.Count == 0)
            {
                continue;
            }

            if (MediaFileProbe.Probe(kept.FullPath, out _) != MediaFileState.Readable)
            {
                keptFileUnavailable += others.Count;
                skipped.AddRange(others.Select(item => DuplicateFailure(item, KeptFileUnavailableReason)));
                continue;
            }

            foreach (var item in others)
            {
                if (string.Equals(item.FullPath, kept.FullPath, StringComparison.OrdinalIgnoreCase))
                {
                    skipped.Add(DuplicateFailure(item, SameFileAsKeptReason));
                }
                else
                {
                    toDelete.Add(item);
                }
            }
        }

        if (skipped.Count > 0)
        {
            _serverLog.Append(
                ServerLogLevel.Warn,
                $"Duplicate apply skipped {skipped.Count} items: sameFile={skipped.Count - keptFileUnavailable} keptFileUnavailable={keptFileUnavailable}.");
        }

        var outcome = DeleteFilesAndItems("Duplicate apply", toDelete, stopwatch);
        removedItemIds = outcome.RemovedItemIds;
        response.DeletedOnDisk = outcome.Deleted.Count;
        response.RemovedFromLibrary = outcome.RemovedItemIds.Count;
        response.Failures = skipped
            .Concat(outcome.Failures.Select(failure => DuplicateFailure(
                failure.Item,
                failure.Error == null ? FileNotOnDiskReason : FileNotDeletedReason)))
            .ToList();
        return response;
    }

    private static DuplicateApplyFailure DuplicateFailure(CatalogStoredItem item, string reason) => new()
    {
        ItemId = item.Id,
        FullPath = item.FullPath,
        Reason = reason
    };

    /// <summary>
    /// Deletes each item's file from disk outside the operations lock, since a share can be slow, and then removes the
    /// items whose files it deleted in one write. A file that isn't on disk, or whose delete throws, is a failure
    /// with that exception, or none for a missing file, and its item stays. It writes one <c>last.log</c> line, named
    /// <paramref name="action"/>, with the counts and the time since <paramref name="stopwatch"/> started, and when
    /// some files stay, a warning with how many were missing and the errors' types, both without paths.
    /// </summary>
    private FileDeletionOutcome DeleteFilesAndItems(string action, IReadOnlyList<CatalogStoredItem> items, Stopwatch stopwatch)
    {
        var deleted = new List<CatalogStoredItem>();
        var failures = new List<(CatalogStoredItem Item, Exception? Error)>();
        foreach (var item in items)
        {
            try
            {
                if (!File.Exists(item.FullPath))
                {
                    failures.Add((item, null));
                    continue;
                }

                File.Delete(item.FullPath);
                deleted.Add(item);
            }
            catch (Exception ex)
            {
                failures.Add((item, ex));
            }
        }

        IReadOnlyList<string> removed = [];
        if (deleted.Count > 0)
        {
            lock (_lock)
            {
                removed = _catalog.Session.DeleteItems(deleted.Select(item => item.Id).ToList());
            }
        }

        _serverLog.Append(
            ServerLogLevel.Info,
            $"{action} found={items.Count} deleted={deleted.Count} removed={removed.Count} failed={failures.Count} elapsedMs={stopwatch.ElapsedMilliseconds}.");
        if (failures.Count > 0)
        {
            var missing = failures.Count(failure => failure.Error == null);
            var errors = failures
                .Where(failure => failure.Error != null)
                .Select(failure => failure.Error!.GetType().Name)
                .Distinct(StringComparer.Ordinal)
                .ToList();
            _serverLog.Append(
                ServerLogLevel.Warn,
                $"{action} kept {failures.Count} items: missing={missing} errors=[{string.Join(", ", errors)}].");
        }

        return new FileDeletionOutcome(deleted, removed, failures);
    }

    private sealed record FileDeletionOutcome(
        IReadOnlyList<CatalogStoredItem> Deleted,
        IReadOnlyList<string> RemovedItemIds,
        IReadOnlyList<(CatalogStoredItem Item, Exception? Error)> Failures);

    /// <summary>
    /// Matches every catalog tag the profile shows against the items in its sources (<paramref name="profile"/>, null
    /// for everything): all of them for a full-library scan, and otherwise those in enabled sources. Each tag that
    /// matches gets its own row, so two tags of one name in different categories each get one, matching the same items.
    /// </summary>
    public AutoTagScanResponse ScanAutoTags(AutoTagScanRequest request, LibraryProfileView? profile = null)
    {
        lock (_lock)
        {
            var tags = _catalog.Session.ReadAutoTagTags(profile)
                .Select(tag => (tag.Id, tag.Name, Fold: TagNameFold.Fold(tag.Name)))
                .Where(tag => tag.Fold.Length > 0)
                .OrderBy(tag => tag.Name, TagNameComparer.Instance)
                .ToList();

            var scanItems = _catalog.Session.ReadAutoTagScanItems(
                    request.ScanFullLibrary ? CatalogAutoTagScanScope.All : CatalogAutoTagScanScope.EnabledSources,
                    profile)
                .Select(item => (Item: item, Texts: AutoTagTexts(item)))
                .ToList();

            var response = new AutoTagScanResponse();
            foreach (var (tagId, _, tagFold) in tags)
            {
                var matches = scanItems
                    .Where(scan => scan.Texts.Any(text => text.Contains(tagFold, StringComparison.Ordinal)))
                    .Select(scan => scan.Item)
                    .ToList();
                if (matches.Count == 0)
                {
                    continue;
                }

                var row = new AutoTagMatchRowResponse
                {
                    TagId = tagId,
                    TotalMatchedCount = matches.Count,
                    WouldChangeCount = matches.Count(item => !item.TagIds.Contains(tagId))
                };

                foreach (var item in matches)
                {
                    if (string.IsNullOrWhiteSpace(item.FullPath))
                    {
                        continue;
                    }

                    row.Files.Add(new AutoTagMatchedFileResponse
                    {
                        ItemId = item.Id,
                        FullPath = item.FullPath,
                        DisplayPath = item.RelativePath,
                        NeedsChange = !item.TagIds.Contains(tagId)
                    });
                }

                if (row.Files.Count > 0)
                {
                    response.Rows.Add(row);
                }
            }

            return response;
        }
    }

    /// <summary>
    /// Adds each assignment's tag to its items, by id, in one write, and answers, for each tag that gained an item, the
    /// items that gained it, or null, changing nothing, when an assignment's tag id is no tag's, as after another device
    /// deleted the tag.
    /// </summary>
    public AutoTagApplyResponse? ApplyAutoTags(AutoTagApplyRequest request)
    {
        var response = new AutoTagApplyResponse();
        if (request.Assignments.Count == 0)
        {
            return response;
        }

        lock (_lock)
        {
            var session = _catalog.Session;
            if (!AreTags(session, request.Assignments.Select(assignment => assignment.TagId)))
            {
                return null;
            }

            var result = session.ApplyAutoTagAssignments([.. request.Assignments.Select(assignment =>
                new CatalogAutoTagAssignment { TagId = assignment.TagId, ItemIds = assignment.ItemIds })]);
            response.Applied = result.Applied
                .Select(row => new AutoTagAppliedAssignment { TagId = row.TagId, ChangedItemIds = row.ChangedItemIds })
                .ToList();
        }

        return response;
    }

    private static bool TryParseSort(string? sortMode, out LibraryListSort sort, out string? error)
    {
        if (string.IsNullOrWhiteSpace(sortMode))
        {
            sort = LibraryListSort.Name;
            error = null;
            return true;
        }

        var names = Enum.GetNames<LibraryListSort>();
        foreach (var name in names)
        {
            if (string.Equals(name, sortMode.Trim(), StringComparison.OrdinalIgnoreCase))
            {
                sort = Enum.Parse<LibraryListSort>(name);
                error = null;
                return true;
            }
        }

        sort = LibraryListSort.Name;
        error = $"sortMode must be {string.Join(", ", names[..^1])}, or {names[^1]}";
        return false;
    }

    private static bool IsReadyFingerprint(CatalogDuplicateScanItem item) =>
        item.FingerprintStatus == 1 && !string.IsNullOrWhiteSpace(item.Fingerprint);

    /// <summary>
    /// The texts of an item that Auto Tag matches a tag's name in, each folded as tag names are, so a tag matches where
    /// its fold is part of one: the file name without its extension, and the path inside the source, with
    /// <c>/</c> between folders. Folding trims the texts, which loses no match, since a tag's fold doesn't start or end
    /// with whitespace.
    /// </summary>
    private static string[] AutoTagTexts(CatalogAutoTagScanItem item)
    {
        var fileName = string.IsNullOrWhiteSpace(item.FileName) ? Path.GetFileName(item.FullPath) : item.FileName;

        // The path inside the source only: the source's own folder would match every file in it.
        return
        [
            TagNameFold.Fold(Path.GetFileNameWithoutExtension(fileName)),
            TagNameFold.Fold(item.RelativePath.Replace('\\', '/'))
        ];
    }

    /// <summary>Sets or clears one item's flag, and returns the item's flag change, or null when the item isn't in the library.</summary>
    private CatalogItemFlagChange? SetItemFlag(string itemId, CatalogItemFlag flag, bool value)
    {
        return string.IsNullOrWhiteSpace(itemId) ? null : WriteItemsFlag([itemId], flag, value).FirstOrDefault();
    }

    private static TagCategorySnapshot MapCategory(LibraryCatalogCategory category)
    {
        var id = LibraryCatalogStore.NormalizeCategoryId(category.Id);
        if (string.Equals(id, LibraryCatalogStore.UncategorizedCategoryId, StringComparison.OrdinalIgnoreCase))
        {
            return new TagCategorySnapshot
            {
                Id = LibraryCatalogStore.UncategorizedCategoryId,
                Name = LibraryCatalogStore.UncategorizedCategoryName,
                SortOrder = int.MaxValue
            };
        }

        return new TagCategorySnapshot
        {
            Id = id,
            Name = category.Name,
            SortOrder = category.SortOrder
        };
    }

    private static void EnsureUncategorizedSnapshot(List<TagCategorySnapshot> categories)
    {
        if (categories.Any(category => string.Equals(category.Id, LibraryCatalogStore.UncategorizedCategoryId, StringComparison.OrdinalIgnoreCase)))
        {
            return;
        }

        categories.Add(new TagCategorySnapshot
        {
            Id = LibraryCatalogStore.UncategorizedCategoryId,
            Name = LibraryCatalogStore.UncategorizedCategoryName,
            SortOrder = int.MaxValue
        });
    }
}
