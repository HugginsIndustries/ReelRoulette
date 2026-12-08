using System.Globalization;
using System.Text;
using Microsoft.Data.Sqlite;
using ReelRoulette.Core.Filtering;

namespace ReelRoulette.Core.Library;

public enum LibraryListSort
{
    Name,
    LastPlayed,
    PlayCount,
    Duration,
    DateAdded,

    /// <summary>The file's modified time, which the app calls its date created.</summary>
    DateCreated,
    Rating,
    ReleaseDate
}

public sealed class LibraryListRequest
{
    public string? Search { get; init; }
    public FilterStateModel? Filter { get; init; }

    /// <summary>What the request's profile shows, or null for everything, as the default profile shows.</summary>
    public LibraryProfileView? Profile { get; init; }

    public LibraryListSort Sort { get; init; } = LibraryListSort.Name;
    public bool SortDescending { get; init; }
    public int Offset { get; init; }
    public int Limit { get; init; } = 100;
}

public sealed class LibraryListResult
{
    public IReadOnlyList<LibraryCatalogItem> Items { get; init; } = [];
    public int TotalCount { get; init; }
    public int SearchBaselineCount { get; init; }
}

internal static class LibraryCatalogListSql
{
    public const string CollationName = "ORDINAL_IGNORE_CASE";
    private const int PhotoMediaType = (int)MediaTypeValue.Photo;

    public const string FromClause = """
        FROM items
        INNER JOIN sources ON sources.id = items.source_id AND sources.is_enabled != 0
        """;

    public static void RegisterCollation(SqliteConnection connection)
    {
        connection.CreateCollation(
            CollationName,
            (left, right) => StringComparer.OrdinalIgnoreCase.Compare(left, right));
    }

    /// <summary>
    /// The query's WHERE clause, with the filter's date ranges resolved against <paramref name="clock"/>. The profile's
    /// sources are outside the filter, so the count without the filter keeps to them too, and the filter leaves out its
    /// conditions on the tags the profile hides (see <see cref="ProfileFilterProjection"/>).
    /// </summary>
    public static string BuildWhere(
        LibraryListRequest request,
        bool includeFilter,
        IReadOnlyList<LibraryCatalogTag> catalogTags,
        FilterClock clock,
        SqlArgs args)
    {
        var where = new StringBuilder("WHERE 1 = 1");
        AppendSearch(where, request.Search, args);
        AppendProfileSources(where, request.Profile?.SourceIds, args);
        if (includeFilter && request.Filter != null)
        {
            AppendFilter(where, ProfileFilterProjection.Apply(request.Filter, catalogTags, request.Profile), catalogTags, clock, args);
        }

        return where.ToString();
    }

    /// <summary>
    /// Name order is the stored name sort key, which orders like OrdinalIgnoreCase on the item's title, or else its
    /// file's name. Each sort mode and direction has an index on these expressions in the catalog schema.
    /// </summary>
    public static string BuildOrderBy(LibraryListRequest request)
    {
        var direction = request.SortDescending ? "DESC" : "ASC";
        const string name = "items.name_sort_key";
        var primary = request.Sort switch
        {
            LibraryListSort.LastPlayed => $"COALESCE(items.last_played_utc, 0) {direction}",
            LibraryListSort.PlayCount => $"items.play_count {direction}",
            LibraryListSort.Duration => $"COALESCE(items.duration_ticks, 0) {direction}",
            LibraryListSort.DateAdded => $"COALESCE(items.date_added_utc, 0) {direction}",
            LibraryListSort.DateCreated => $"COALESCE(items.last_write_time_utc, 0) {direction}",
            LibraryListSort.Rating => $"COALESCE(items.rating, 0) {direction}",
            LibraryListSort.ReleaseDate => $"COALESCE(items.release_date, '') {direction}",
            _ => $"{name} {direction}"
        };

        return request.Sort == LibraryListSort.Name
            ? $"ORDER BY {primary}, items.id ASC"
            : $"ORDER BY {primary}, {name} ASC, items.id ASC";
    }

    /// <summary>Keeps the items whose title, file name, or relative path holds the search text, ignoring case.</summary>
    private static void AppendSearch(StringBuilder where, string? search, SqlArgs args)
    {
        if (string.IsNullOrWhiteSpace(search))
        {
            return;
        }

        var folded = args.Add(LibraryCatalogStore.Fold(search));
        where.Append(
            CultureInfo.InvariantCulture,
            $" AND (instr(items.title_fold, {folded}) > 0 OR instr(items.file_name_fold, {folded}) > 0 OR instr(items.relative_path_fold, {folded}) > 0)");
    }

    private static void AppendFilter(
        StringBuilder where,
        FilterStateModel filter,
        IReadOnlyList<LibraryCatalogTag> catalogTags,
        FilterClock clock,
        SqlArgs args)
    {
        // An empty source list in a filter means every source.
        var included = filter.IncludedSourceIds.Where(id => !string.IsNullOrWhiteSpace(id)).ToList();
        if (included.Count > 0)
        {
            AppendSources(where, included, args);
        }

        AppendFlag(where, "items.is_blacklisted", filter.BlacklistedMode);
        AppendFlag(where, "items.is_favorite", filter.FavoritesMode);

        if (filter.OnlyNeverPlayed)
        {
            where.Append(" AND items.play_count = 0");
        }

        if (filter.AudioFilter == AudioFilterModeValue.WithAudioOnly)
        {
            where.Append(CultureInfo.InvariantCulture, $" AND (items.media_type = {PhotoMediaType} OR items.has_audio = 1)");
        }
        else if (filter.AudioFilter == AudioFilterModeValue.WithoutAudioOnly)
        {
            where.Append(CultureInfo.InvariantCulture, $" AND (items.media_type = {PhotoMediaType} OR items.has_audio = 0)");
        }

        if (filter.MinDuration.HasValue)
        {
            var min = args.Add(filter.MinDuration.Value.Ticks);
            where.Append(CultureInfo.InvariantCulture, $" AND (items.media_type = {PhotoMediaType} OR (items.duration_ticks IS NOT NULL AND items.duration_ticks >= {min}))");
        }

        if (filter.MaxDuration.HasValue)
        {
            var max = args.Add(filter.MaxDuration.Value.Ticks);
            where.Append(CultureInfo.InvariantCulture, $" AND (items.media_type = {PhotoMediaType} OR (items.duration_ticks IS NOT NULL AND items.duration_ticks <= {max}))");
        }

        if (filter.OnlyKnownDuration)
        {
            where.Append(CultureInfo.InvariantCulture, $" AND (items.media_type = {PhotoMediaType} OR items.duration_ticks IS NOT NULL)");
        }

        if (filter.OnlyKnownLoudness)
        {
            where.Append(CultureInfo.InvariantCulture, $" AND (items.media_type = {PhotoMediaType} OR items.integrated_loudness IS NOT NULL)");
        }

        if (filter.OnlyBrowserPlayable)
        {
            where.Append(CultureInfo.InvariantCulture, $" AND (items.media_type = {PhotoMediaType}");
            foreach (var extension in BrowserPlayableContainers.VideoExtensions)
            {
                where.Append(CultureInfo.InvariantCulture, $" OR items.file_name_fold LIKE '%{extension}'");
            }

            where.Append(')');
        }

        if (filter.OnlyUnrated)
        {
            where.Append(" AND items.rating IS NULL");
        }

        // A minimum leaves unrated items out, since their rating is null.
        if (filter.MinRatingHalfStars is int minRating)
        {
            var min = args.Add(minRating);
            where.Append(CultureInfo.InvariantCulture, $" AND items.rating >= {min}");
        }

        AppendDateRange(where, "items.date_added_utc", filter.AddedRange, clock, args);
        AppendDateRange(where, "items.last_write_time_utc", filter.CreatedRange, clock, args);
        AppendReleasedRange(where, filter.ReleasedRange, clock, args);
        AppendSelectedTags(where, filter, catalogTags, args);
        AppendExcludedTags(where, filter, args);

        if (filter.MediaTypeFilter == MediaTypeFilterValue.VideosOnly)
        {
            where.Append(CultureInfo.InvariantCulture, $" AND items.media_type = {(int)MediaTypeValue.Video}");
        }
        else if (filter.MediaTypeFilter == MediaTypeFilterValue.PhotosOnly)
        {
            where.Append(CultureInfo.InvariantCulture, $" AND items.media_type = {PhotoMediaType}");
        }
    }

    /// <summary>
    /// Keeps the items in a profile's sources: every item for null, a profile that shows every source, and none for a
    /// chosen list that names no source.
    /// </summary>
    public static void AppendProfileSources(StringBuilder where, IReadOnlyCollection<string>? sourceIds, SqlArgs args)
    {
        if (sourceIds == null)
        {
            return;
        }

        if (sourceIds.Count == 0)
        {
            where.Append(" AND 0 = 1");
            return;
        }

        AppendSources(where, sourceIds, args);
    }

    /// <summary>Keeps the items in any of the sources, matching their ids ignoring case.</summary>
    private static void AppendSources(StringBuilder where, IEnumerable<string> sourceIds, SqlArgs args)
    {
        where.Append(" AND (");
        var first = true;
        foreach (var sourceId in sourceIds)
        {
            if (!first)
            {
                where.Append(" OR ");
            }

            first = false;
            var name = args.Add(sourceId);
            where.Append(CultureInfo.InvariantCulture, $"items.source_id = {name} COLLATE {CollationName}");
        }

        where.Append(')');
    }

    private static void AppendFlag(StringBuilder where, string column, FlagFilterModeValue mode)
    {
        if (mode == FlagFilterModeValue.Only)
        {
            where.Append(CultureInfo.InvariantCulture, $" AND {column} != 0");
        }
        else if (mode == FlagFilterModeValue.Excluded)
        {
            where.Append(CultureInfo.InvariantCulture, $" AND {column} = 0");
        }
    }

    /// <summary>
    /// Keeps the files whose date falls in the range. The condition is written on the date sorts' index expression,
    /// so it reads an index, and a missing date reads as 0, which is outside every range.
    /// </summary>
    private static void AppendDateRange(StringBuilder where, string column, FilterDateRange? range, FilterClock clock, SqlArgs args)
    {
        if (range is null)
        {
            return;
        }

        var (fromTicks, toTicks) = range.Resolve(clock);
        var from = args.Add(fromTicks);
        var to = args.Add(toTicks);
        where.Append(CultureInfo.InvariantCulture, $" AND COALESCE({column}, 0) >= {from} AND COALESCE({column}, 0) < {to}");
    }

    /// <summary>
    /// Keeps the items whose release date falls in the range's days, which the clock's time zone gives as it does for
    /// the other date filters. The condition compares the YYYY-MM-DD text on the release date sort's index expression,
    /// so it reads an index, and a missing release date reads as '', which is before every day.
    /// </summary>
    private static void AppendReleasedRange(StringBuilder where, FilterDateRange? range, FilterClock clock, SqlArgs args)
    {
        if (range is null)
        {
            return;
        }

        var (first, last) = range.Days(clock);
        var from = args.Add(FilterDateRange.DayText(first));
        var to = args.Add(FilterDateRange.DayText(last));
        where.Append(CultureInfo.InvariantCulture, $" AND COALESCE(items.release_date, '') >= {from} AND COALESCE(items.release_date, '') <= {to}");
    }

    /// <summary>
    /// Selected tags become one set of item ids for the whole filter. Each category group is the items that
    /// hold any (local OR) or all (local AND) of its tags, and the groups intersect (global AND) or unite
    /// (global OR). Each item is checked against the set once, so the cost does not grow with the number of
    /// tags. The unary plus keeps SQLite from starting the query from the set, so a page can still walk the
    /// sort index. Tags match by name fold, as the catalog identifies them.
    /// </summary>
    private static void AppendSelectedTags(
        StringBuilder where,
        FilterStateModel filter,
        IReadOnlyList<LibraryCatalogTag> catalogTags,
        SqlArgs args)
    {
        var selected = filter.SelectedTags.Where(tag => !string.IsNullOrWhiteSpace(tag)).ToList();
        if (selected.Count == 0)
        {
            return;
        }

        var foldsByCategory = new Dictionary<string, List<string>>(StringComparer.OrdinalIgnoreCase);
        foreach (var selectedTag in selected)
        {
            var fold = LibraryCatalogStore.Fold(selectedTag);
            var tag = catalogTags.FirstOrDefault(candidate => string.Equals(candidate.NameFold, fold, StringComparison.Ordinal));
            var categoryId = tag == null ? string.Empty : tag.CategoryId;
            if (!foldsByCategory.TryGetValue(categoryId, out var group))
            {
                group = [];
                foldsByCategory[categoryId] = group;
            }

            if (!group.Contains(fold, StringComparer.Ordinal))
            {
                group.Add(fold);
            }
        }

        var sets = new List<string>();
        foreach (var pair in foldsByCategory)
        {
            var localOr = filter.CategoryLocalMatchModes != null &&
                          filter.CategoryLocalMatchModes.TryGetValue(pair.Key, out var mode) &&
                          mode == TagMatchModeValue.Or;
            sets.Add(localOr ? ItemsWithAnyTag(pair.Value, args) : ItemsWithAllTags(pair.Value, args));
        }

        var combine = filter.GlobalMatchMode == false ? " UNION " : " INTERSECT ";
        where.Append(" AND +items.id IN (");
        where.Append(string.Join(combine, sets));
        where.Append(')');
    }

    private static void AppendExcludedTags(StringBuilder where, FilterStateModel filter, SqlArgs args)
    {
        var excluded = filter.ExcludedTags
            .Where(tag => !string.IsNullOrWhiteSpace(tag))
            .Select(LibraryCatalogStore.Fold)
            .Distinct(StringComparer.Ordinal)
            .ToList();
        if (excluded.Count == 0)
        {
            return;
        }

        where.Append(" AND +items.id NOT IN (");
        where.Append(ItemsWithAnyTag(excluded, args));
        where.Append(')');
    }

    private static string ItemsWithAnyTag(IReadOnlyList<string> folds, SqlArgs args)
    {
        var names = string.Join(", ", folds.Select(fold => args.Add(fold)));
        return $"SELECT item_id FROM item_tags WHERE name_fold IN ({names})";
    }

    /// <summary>The items that hold every one of the folds: those whose matching tags cover as many distinct folds.</summary>
    private static string ItemsWithAllTags(IReadOnlyList<string> folds, SqlArgs args)
    {
        return ItemsWithAnyTag(folds, args) +
               string.Create(CultureInfo.InvariantCulture, $" GROUP BY item_id HAVING COUNT(DISTINCT name_fold) = {folds.Count}");
    }

    internal sealed class SqlArgs
    {
        private readonly List<(string Name, object Value)> _values = [];

        public string Add(object value)
        {
            var name = "$p" + _values.Count.ToString(CultureInfo.InvariantCulture);
            _values.Add((name, value));
            return name;
        }

        public void Bind(SqliteCommand command)
        {
            foreach (var (name, value) in _values)
            {
                command.Parameters.AddWithValue(name, value);
            }
        }

        /// <summary>The bound values as text that differs whenever a value or its type does.</summary>
        public string Describe()
        {
            var builder = new StringBuilder();
            foreach (var (name, value) in _values)
            {
                var text = Convert.ToString(value, CultureInfo.InvariantCulture) ?? string.Empty;
                builder.Append(CultureInfo.InvariantCulture, $"{name}={value.GetType().Name}:{text.Length}:{text};");
            }

            return builder.ToString();
        }
    }
}
