using System.Globalization;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Data.Sqlite;
using ReelRoulette.Core.Filtering;
using ReelRoulette.Core.Playback;
using ReelRoulette.Core.Randomization;
using ReelRoulette.Core.Storage;
using ReelRoulette.Core.Tags;

namespace ReelRoulette.Core.Library;

/// <summary>
/// The catalog's reads and writes. Each call opens a connection of its own, while the session keeps one more open, the
/// keeper, until it is disposed. Closing a catalog's last connection copies the write-ahead log into the database and
/// waits for the disk, so without the keeper every write would.
/// </summary>
public sealed class LibraryCatalogSession : IDisposable
{
    private const int ItemIdChunk = 500;
    private const double DefaultBaselineLoudnessLufs = -18.0;
    private const int ListCountCacheCapacity = 64;

    /// <summary>The condition an item has playback stats to clear under.</summary>
    private const string HasPlaybackStatsSql = "(play_count != 0 OR last_played_utc IS NOT NULL)";

    /// <summary>The condition an item is in an enabled source under, for reads that don't join the sources.</summary>
    private const string InEnabledSourceSql =
        "EXISTS (SELECT 1 FROM sources WHERE sources.is_enabled != 0 AND sources.id = items.source_id COLLATE NOCASE)";

    /// <summary>
    /// The condition an item is in an enabled source of movies under, where TMDB's fetch finds its movies, for reads that
    /// don't join the sources.
    /// </summary>
    private const string InMovieSourceSql =
        $"EXISTS (SELECT 1 FROM sources WHERE sources.is_enabled != 0 AND sources.contents = '{SourceContents.Movies}' AND sources.id = items.source_id COLLATE NOCASE)";

    private readonly string _databasePath;
    private readonly AsyncLocal<WriteScope?> _writeScope = new();
    private readonly object _listCountLock = new();
    private readonly Dictionary<string, int> _listCounts = new(StringComparer.Ordinal);
    private long _listCountRevision = -1;
    private int _listCountQueries;
    private readonly object _keeperLock = new();
    private SqliteConnection? _keeper;
    private bool _disposed;

    public LibraryCatalogSession(string databasePath)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(databasePath);
        _databasePath = databasePath;
        HoldDatabase();
    }

    /// <summary>
    /// Opens the keeper, unless it is open or the session is disposed. It throws when there is no catalog to open, rather
    /// than creating one.
    /// </summary>
    public void HoldDatabase()
    {
        lock (_keeperLock)
        {
            if (!_disposed)
            {
                _keeper ??= LibraryCatalogStore.OpenKeeper(_databasePath);
            }
        }
    }

    /// <summary>
    /// Closes the keeper, for an import to rename the database's files. With no call running, that leaves only the
    /// database file, with every write in it. Calls still work meanwhile.
    /// </summary>
    public void ReleaseDatabase()
    {
        lock (_keeperLock)
        {
            _keeper?.Dispose();
            _keeper = null;
        }
    }

    /// <summary>Closes the keeper for good, as <see cref="ReleaseDatabase"/> does.</summary>
    public void Dispose()
    {
        lock (_keeperLock)
        {
            _disposed = true;
            ReleaseDatabase();
        }
    }

    public string DatabasePath => _databasePath;

    public Action? AfterSuccessfulWrite { get; set; }

    /// <summary>
    /// The clock and time zone a filter's date ranges resolve against: the server's own, or one a test sets.
    /// </summary>
    internal TimeProvider Time { get; set; } = TimeProvider.System;

    public long Revision
    {
        get
        {
            using var connection = LibraryCatalogStore.OpenWrite(_databasePath);
            return ReadRevision(connection);
        }
    }

    /// <summary>How many count queries <see cref="QueryList"/> has run, so tests can see the cache work.</summary>
    internal int ListCountQueries => Volatile.Read(ref _listCountQueries);

    /// <summary>
    /// One page of the browse query, with the counts after search and after search and filter. The
    /// counts are cached by catalog revision, so later pages of the same query do not count again; every
    /// committed write raises the revision. The page, the counts, and the revision come from one read.
    /// </summary>
    public LibraryListResult QueryList(LibraryListRequest request)
    {
        ArgumentNullException.ThrowIfNull(request);
        using var connection = LibraryCatalogStore.OpenWrite(_databasePath);
        LibraryCatalogListSql.RegisterCollation(connection);
        using var transaction = connection.BeginTransaction(deferred: true);

        var revision = ReadRevision(connection);
        var catalogTags = ReadCatalogTags(connection);

        // One reading of the clock, so the counts and the page keep the same days.
        var clock = FilterClock.From(Time);
        var searchArgs = new LibraryCatalogListSql.SqlArgs();
        var searchWhere = LibraryCatalogListSql.BuildWhere(request, includeFilter: false, catalogTags, clock, searchArgs);
        var searchBaselineCount = CachedListCount(connection, revision, searchWhere, searchArgs);

        var filterArgs = new LibraryCatalogListSql.SqlArgs();
        var filterWhere = LibraryCatalogListSql.BuildWhere(request, includeFilter: true, catalogTags, clock, filterArgs);
        var totalCount = CachedListCount(connection, revision, filterWhere, filterArgs);

        var pageArgs = new LibraryCatalogListSql.SqlArgs();
        var pageWhere = LibraryCatalogListSql.BuildWhere(request, includeFilter: true, catalogTags, clock, pageArgs);
        var orderBy = LibraryCatalogListSql.BuildOrderBy(request);
        var limit = pageArgs.Add(request.Limit);
        var offset = pageArgs.Add(request.Offset);
        using var command = connection.CreateCommand();
        command.CommandText = ListPageSql(pageWhere, orderBy, limit, offset);
        pageArgs.Bind(command);
        var items = new List<LibraryCatalogItem>();
        using (var reader = command.ExecuteReader())
        {
            while (reader.Read())
            {
                items.Add(ReadListedItem(reader));
            }
        }

        AttachTags(connection, transaction, items);
        transaction.Commit();
        return new LibraryListResult
        {
            Items = items,
            TotalCount = totalCount,
            SearchBaselineCount = searchBaselineCount
        };
    }

    /// <summary>
    /// The id of every item the browse query with the same search and filter matches, with no page, no cap, and no
    /// order, from one read.
    /// </summary>
    public List<string> QueryListIds(LibraryListRequest request)
    {
        ArgumentNullException.ThrowIfNull(request);
        using var connection = LibraryCatalogStore.OpenWrite(_databasePath);
        LibraryCatalogListSql.RegisterCollation(connection);
        using var transaction = connection.BeginTransaction(deferred: true);

        var catalogTags = ReadCatalogTags(connection);
        var args = new LibraryCatalogListSql.SqlArgs();
        var where = LibraryCatalogListSql.BuildWhere(request, includeFilter: true, catalogTags, FilterClock.From(Time), args);
        var ids = new List<string>();
        using (var command = connection.CreateCommand())
        {
            command.CommandText = ListIdsSql(where);
            args.Bind(command);
            using var reader = command.ExecuteReader();
            while (reader.Read())
            {
                ids.Add(reader.GetString(0));
            }
        }

        transaction.Commit();
        return ids;
    }

    /// <summary>
    /// The named items the browse query lists, each once, from one read: those in enabled sources, with no profile or
    /// filter, in <paramref name="sort"/> and its direction with the browse query's ties, or without a sort, in the order
    /// each was first named. Ids match exactly, and ids no item has are left out.
    /// </summary>
    public List<LibraryCatalogItem> ReadListedItems(IEnumerable<string>? identifiers, LibraryListSort? sort, bool sortDescending)
    {
        var ids = DistinctIds(identifiers);
        if (ids.Count == 0)
        {
            return [];
        }

        using var connection = LibraryCatalogStore.OpenWrite(_databasePath);
        using var transaction = connection.BeginTransaction(deferred: true);
        var orderBy = sort is { } order
            ? LibraryCatalogListSql.BuildOrderBy(new LibraryListRequest { Sort = order, SortDescending = sortDescending })
            : "ORDER BY named.key";
        var items = new List<LibraryCatalogItem>();
        using (var command = connection.CreateCommand())
        {
            // The ids go as one JSON array, so any number of them is one statement, whose sort spans them all.
            command.CommandText = $"""
                SELECT {ListedItemColumnsSql}
                {LibraryCatalogListSql.FromClause}
                INNER JOIN json_each($ids) AS named ON named.value = items.id
                {orderBy};
                """;
            command.Parameters.AddWithValue("$ids", JsonSerializer.Serialize(ids));
            using var reader = command.ExecuteReader();
            while (reader.Read())
            {
                items.Add(ReadListedItem(reader));
            }
        }

        AttachTags(connection, transaction, items);
        transaction.Commit();
        return items;
    }

    /// <summary>
    /// The columns the browse page and an item's read select, which <see cref="ReadListedItem(SqliteDataReader)"/>
    /// reads by position.
    /// </summary>
    private const string ListedItemColumnsSql = """
        items.id, items.source_id, items.full_path, items.full_path_fold, items.relative_path, items.relative_path_fold,
        items.file_name, items.file_name_fold, items.duration_ticks, items.has_audio, items.integrated_loudness, items.peak_db,
        items.is_favorite, items.is_blacklisted, items.play_count, items.last_played_utc, items.media_type, items.fingerprint,
        items.fingerprint_algorithm, items.fingerprint_version, items.file_size_bytes, items.last_write_time_utc,
        items.fingerprint_last_utc, items.fingerprint_status, items.loudness_error,
        items.thumbnail_revision, items.thumbnail_width, items.thumbnail_height, items.rating, items.date_added_utc,
        items.title, items.release_date
        """;

    /// <summary>The browse page query.</summary>
    internal static string ListPageSql(string where, string orderBy, string limit, string offset) => $"""
        SELECT {ListedItemColumnsSql}
        {LibraryCatalogListSql.FromClause}
        {where}
        {orderBy}
        LIMIT {limit} OFFSET {offset};
        """;

    /// <summary>The browse count query.</summary>
    internal static string ListCountSql(string where) => $"SELECT COUNT(*) {LibraryCatalogListSql.FromClause} {where};";

    /// <summary>The ids query for selecting every match.</summary>
    internal static string ListIdsSql(string where) => $"SELECT items.id {LibraryCatalogListSql.FromClause} {where};";

    /// <summary>The random candidates query.</summary>
    internal static string RandomCandidatesSql(string where) => $"""
        SELECT items.id, items.full_path, items.play_count, items.last_played_utc,
               items.date_added_utc, items.last_write_time_utc, items.rating
        {LibraryCatalogListSql.FromClause}
        {where};
        """;

    private int CachedListCount(SqliteConnection connection, long revision, string where, LibraryCatalogListSql.SqlArgs args)
    {
        var key = where + "\u0000" + args.Describe();
        lock (_listCountLock)
        {
            if (_listCountRevision == revision && _listCounts.TryGetValue(key, out var cached))
            {
                return cached;
            }
        }

        var count = ScalarCount(connection, where, args);
        Interlocked.Increment(ref _listCountQueries);
        lock (_listCountLock)
        {
            if (revision < _listCountRevision)
            {
                return count;
            }

            if (revision != _listCountRevision || _listCounts.Count >= ListCountCacheCapacity)
            {
                _listCounts.Clear();
                _listCountRevision = revision;
            }

            _listCounts[key] = count;
        }

        return count;
    }

    private static long ReadRevision(SqliteConnection connection)
    {
        using var command = connection.CreateCommand();
        command.CommandText = "SELECT value FROM catalog_meta WHERE key = 'revision';";
        var value = command.ExecuteScalar() as string;
        return long.TryParse(value, NumberStyles.Integer, CultureInfo.InvariantCulture, out var revision) ? revision : 0;
    }

    /// <summary>
    /// The items random selection picks from: the list filter over enabled sources and the profile's sources
    /// (<see cref="LibraryListRequest.Profile"/>), plus the media type, with only the columns selection reads, in no set
    /// order. With <paramref name="includeTags"/>, each item also gets the tags the profile shows, each with its category.
    /// Everything comes from one read.
    /// </summary>
    public List<RandomizationItem> QueryRandomCandidates(
        FilterStateModel filter,
        MediaTypeValue? requiredMediaType = null,
        bool includeTags = false,
        LibraryProfileView? profile = null)
    {
        ArgumentNullException.ThrowIfNull(filter);
        using var connection = LibraryCatalogStore.OpenWrite(_databasePath);
        LibraryCatalogListSql.RegisterCollation(connection);
        using var transaction = connection.BeginTransaction(deferred: true);

        var request = new LibraryListRequest { Filter = filter, Profile = profile };
        var catalogTags = ReadCatalogTags(connection);
        var args = new LibraryCatalogListSql.SqlArgs();
        var where = LibraryCatalogListSql.BuildWhere(request, includeFilter: true, catalogTags, FilterClock.From(Time), args);
        if (requiredMediaType.HasValue)
        {
            where += " AND items.media_type = " + ((int)requiredMediaType.Value).ToString(CultureInfo.InvariantCulture);
        }

        var items = new List<RandomizationItem>();
        using (var command = connection.CreateCommand())
        {
            command.CommandText = RandomCandidatesSql(where);
            args.Bind(command);
            using var reader = command.ExecuteReader();
            while (reader.Read())
            {
                items.Add(new RandomizationItem
                {
                    Id = reader.GetString(0),
                    FullPath = reader.GetString(1),
                    PlayCount = reader.GetInt32(2),
                    LastPlayedUtc = LibraryCatalogStore.ReadUtc(reader, 3),
                    DateAddedUtc = LibraryCatalogStore.ReadUtc(reader, 4),
                    DateCreatedUtc = LibraryCatalogStore.ReadUtc(reader, 5),
                    RatingHalfStars = reader.IsDBNull(6) ? null : reader.GetInt32(6)
                });
            }
        }

        if (includeTags)
        {
            AttachRandomizationTags(connection, catalogTags, items, profile);
        }

        transaction.Commit();
        return items;
    }

    /// <summary>
    /// Reads every item's tags once and gives each candidate its own, in their order, each with its category. Tags the
    /// profile hides, itself or through their category, are left out, so tag spread never counts them.
    /// </summary>
    private static void AttachRandomizationTags(
        SqliteConnection connection,
        IReadOnlyList<LibraryCatalogTag> catalogTags,
        List<RandomizationItem> items,
        LibraryProfileView? profile)
    {
        var categoryByTag = catalogTags.ToDictionary(tag => tag.Id, tag => tag.CategoryId, StringComparer.Ordinal);
        var tagsByItem = ReadAllItemTags(connection);
        foreach (var item in items)
        {
            if (!tagsByItem.TryGetValue(item.Id, out var tagIds))
            {
                continue;
            }

            var tags = new List<RandomizationTag>(tagIds.Count);
            foreach (var tagId in tagIds)
            {
                var categoryId = categoryByTag.GetValueOrDefault(tagId, string.Empty);
                if (profile?.HidesTag(tagId, categoryId) != true)
                {
                    tags.Add(new RandomizationTag(tagId, categoryId));
                }
            }

            item.Tags = tags;
        }
    }

    public LibraryCatalogItem? ReadListedItem(string identifier)
    {
        if (string.IsNullOrWhiteSpace(identifier))
        {
            return null;
        }

        using var connection = LibraryCatalogStore.OpenWrite(_databasePath);
        LibraryCatalogItem? item;
        using (var command = connection.CreateCommand())
        {
            command.CommandText = $"""
                SELECT {ListedItemColumnsSql}
                FROM items
                WHERE items.id = $id
                LIMIT 1;
                """;
            command.Parameters.AddWithValue("$id", identifier.Trim());
            using var reader = command.ExecuteReader();
            item = reader.Read() ? ReadListedItem(reader) : null;
        }

        if (item == null)
        {
            return null;
        }

        AttachTags(connection, null, [item]);
        return item;
    }

    public int CountItems()
    {
        using var connection = LibraryCatalogStore.OpenWrite(_databasePath);
        return LibraryCatalogStore.ExecuteScalarInt(connection, "SELECT COUNT(*) FROM items;");
    }

    /// <summary>
    /// How many of the named items are in the library, and how many of them are favorites, are blacklisted, have
    /// playback stats to clear, and are in sources of movies, from one read. Ids match exactly, and each counts once; no
    /// ids counts none.
    /// </summary>
    public CatalogItemSummary SummarizeItems(IReadOnlyCollection<string>? itemIds) => Summarize(itemIds, withDetails: false).Summary;

    /// <summary>
    /// <see cref="SummarizeItems"/>'s counts, and the figures the Info tab shows of the named items together: their plays
    /// and their videos' known durations added up, their latest play, the tags every one has, and for each field it
    /// compares, the value every one shares, or that they differ.
    /// </summary>
    public (CatalogItemSummary Summary, CatalogItemDetails Details) SummarizeItemsWithDetails(IReadOnlyCollection<string>? itemIds)
    {
        var (summary, details) = Summarize(itemIds, withDetails: true);
        return (summary, details ?? CatalogItemDetails.None);
    }

    /// <summary>The figures each chunk of ids reads for <see cref="Summarize"/>, its counts first.</summary>
    private const string ItemCountsSql = $"COUNT(*), COALESCE(SUM(is_favorite != 0), 0), COALESCE(SUM(is_blacklisted != 0), 0), COALESCE(SUM({HasPlaybackStatsSql}), 0), COALESCE(SUM({InMovieSourceSql}), 0)";

    /// <summary>A video, as the Info tab counts one: an item that isn't a photo.</summary>
    private const string IsVideoSql = "media_type != 1";

    private const string ItemDetailsSql = $$"""
        COALESCE(SUM(play_count), 0), MAX(last_played_utc),
        COALESCE(SUM({{IsVideoSql}}), 0), COALESCE(SUM(CASE WHEN {{IsVideoSql}} THEN duration_ticks END), 0),
        MIN(date_added_utc), MAX(date_added_utc), COUNT(date_added_utc),
        MIN(last_write_time_utc), MAX(last_write_time_utc), COUNT(last_write_time_utc),
        MIN(rating), MAX(rating), COUNT(rating),
        MIN(CASE WHEN {{IsVideoSql}} THEN has_audio END), MAX(CASE WHEN {{IsVideoSql}} THEN has_audio END), COUNT(CASE WHEN {{IsVideoSql}} THEN has_audio END),
        MIN(release_date), MAX(release_date), COUNT(release_date),
        MIN(title), MAX(title), COUNT(title)
        """;

    private (CatalogItemSummary Summary, CatalogItemDetails? Details) Summarize(IReadOnlyCollection<string>? itemIds, bool withDetails)
    {
        var requested = DistinctIds(itemIds);
        if (requested.Count == 0)
        {
            return (default, withDetails ? CatalogItemDetails.None : null);
        }

        using var connection = LibraryCatalogStore.OpenWrite(_databasePath);
        using var transaction = connection.BeginTransaction(deferred: true);

        // Ids are distinct, so each chunk reads its own items, and the chunks' figures add up: counts and sums add,
        // the latest play is the latest of theirs, and a field is shared when every chunk holds one value, the same in
        // every chunk, and every item has it.
        var summary = default(CatalogItemSummary);
        var details = withDetails ? new ItemDetailsReader() : null;
        ForEachIdChunk(
            connection,
            transaction,
            requested,
            withDetails ? $"SELECT {ItemCountsSql}, {ItemDetailsSql} FROM items WHERE id IN ({{0}});" : $"SELECT {ItemCountsSql} FROM items WHERE id IN ({{0}});",
            command =>
            {
                using var reader = command.ExecuteReader();
                reader.Read();
                summary = new CatalogItemSummary(
                    summary.Count + reader.GetInt32(0),
                    summary.FavoriteCount + reader.GetInt32(1),
                    summary.BlacklistedCount + reader.GetInt32(2),
                    summary.PlayedCount + reader.GetInt32(3),
                    summary.InMovieSourceCount + reader.GetInt32(4));
                details?.Read(reader, 5);
            });
        if (details != null)
        {
            ForEachIdChunk(
                connection,
                transaction,
                requested,
                "SELECT tag_id, COUNT(*) FROM item_tags WHERE item_id IN ({0}) GROUP BY tag_id;",
                command =>
                {
                    using var reader = command.ExecuteReader();
                    while (reader.Read())
                    {
                        details.ReadTag(reader.GetString(0), reader.GetInt32(1));
                    }
                });
        }

        transaction.Commit();
        return (summary, details?.Details(summary.Count));
    }

    /// <summary>Adds up <see cref="ItemDetailsSql"/>'s figures chunk by chunk, and the tags' counts.</summary>
    private sealed class ItemDetailsReader
    {
        private long _playCount;
        private long? _lastPlayedTicks;
        private int _videoCount;
        private long _durationTicks;
        private readonly SharedField<long> _dateAdded = new();
        private readonly SharedField<long> _dateCreated = new();
        private readonly SharedField<long> _rating = new();
        private readonly SharedField<long> _hasAudio = new();
        private readonly SharedField<string> _releaseDate = new();
        private readonly SharedField<string> _title = new();
        private readonly Dictionary<string, int> _tagCounts = new(StringComparer.Ordinal);

        public void Read(SqliteDataReader reader, int first)
        {
            _playCount += reader.GetInt64(first);
            if (!reader.IsDBNull(first + 1))
            {
                var played = reader.GetInt64(first + 1);
                _lastPlayedTicks = _lastPlayedTicks is { } latest && latest > played ? latest : played;
            }

            _videoCount += reader.GetInt32(first + 2);
            _durationTicks += reader.GetInt64(first + 3);
            var column = first + 4;
            foreach (var field in new[] { _dateAdded, _dateCreated, _rating, _hasAudio })
            {
                field.Read(reader, column, reader.GetInt64);
                column += 3;
            }

            foreach (var field in new[] { _releaseDate, _title })
            {
                field.Read(reader, column, reader.GetString);
                column += 3;
            }
        }

        public void ReadTag(string tagId, int count)
        {
            _tagCounts[tagId] = _tagCounts.GetValueOrDefault(tagId) + count;
        }

        /// <summary>The figures for <paramref name="count"/> items, which every shared field and shared tag is checked against.</summary>
        public CatalogItemDetails Details(int count) => new()
        {
            PlayCount = _playCount,
            LastPlayedUtc = _lastPlayedTicks is { } ticks ? new DateTime(ticks, DateTimeKind.Utc) : null,
            VideoCount = _videoCount,
            DurationTicks = _durationTicks,
            DateAddedUtc = Number(_dateAdded, count),
            DateCreatedUtc = Number(_dateCreated, count),
            RatingHalfStars = Number(_rating, count),
            // Only videos have audio, so the videos are what it's shared among.
            HasAudio = Number(_hasAudio, _videoCount),
            ReleaseDate = Text(_releaseDate, count),
            Title = Text(_title, count),
            SharedTagIds = [.. _tagCounts.Where(tag => tag.Value == count).Select(tag => tag.Key)]
        };
    }

    private static CatalogSharedNumber Number(SharedField<long> field, int total)
    {
        var (mixed, shared, value) = field.Across(total);
        return new CatalogSharedNumber(mixed, shared ? value : null);
    }

    private static CatalogSharedText Text(SharedField<string> field, int total)
    {
        var (mixed, shared, value) = field.Across(total);
        return new CatalogSharedText(mixed, shared ? value : null);
    }

    /// <summary>
    /// Whether one field's values agree across chunks, read three columns at a time: a chunk's smallest and largest value,
    /// in SQLite's order, and how many of its items have one. A chunk whose two differ holds two values, and one whose
    /// value isn't the one kept so far disagrees with an earlier chunk; values are compared exactly, never ordered, so
    /// SQLite's order and .NET's never meet.
    /// </summary>
    private sealed class SharedField<T> where T : notnull
    {
        private T? _value;
        private bool _any;
        private bool _differ;
        private int _count;

        public void Read(SqliteDataReader reader, int column, Func<int, T> read)
        {
            var count = reader.GetInt32(column + 2);
            if (count == 0)
            {
                return;
            }

            var min = read(column);
            var max = read(column + 1);
            if (!EqualityComparer<T>.Default.Equals(min, max) || (_any && !EqualityComparer<T>.Default.Equals(min, _value)))
            {
                _differ = true;
            }

            _value = min;
            _any = true;
            _count += count;
        }

        /// <summary>
        /// Whether <paramref name="total"/> items differ, and the value every one of them has, when none has one, none.
        /// </summary>
        public (bool Mixed, bool Shared, T? Value) Across(int total)
        {
            if (!_any)
            {
                return (false, false, default);
            }

            return !_differ && _count == total ? (false, true, _value) : (true, false, default);
        }
    }

    /// <summary>
    /// Global and per-source figures from one pass over the items, grouped by source id and media type.
    /// An item counts toward the source whose id it holds, and is a photo when its media type is photo
    /// and a video otherwise. The global totals count only enabled sources, as lists and random picks do, and of those
    /// only the profile's (<paramref name="profile"/>, null for every source); each source's own figures count
    /// all its items. The baseline loudness covers every enabled source, whatever the profile, since it is loudness
    /// normalization's target rather than a count. The sources are ordered by name
    /// (<see cref="LibrarySourcePath.OrderByName"/>).
    /// </summary>
    public CatalogLibraryStats ReadLibraryStats(LibraryProfileView? profile = null)
    {
        using var connection = LibraryCatalogStore.OpenWrite(_databasePath);
        using var transaction = connection.BeginTransaction(deferred: true);
        var groups = ReadStatsGroups(connection);
        var sources = BuildSourceStats(connection, groups);
        var counted = sources
            .Where(source => source.IsEnabled)
            .Select(source => source.SourceId)
            .Where(id => profile?.SourceIds == null || profile.SourceIds.Contains(id, StringComparer.OrdinalIgnoreCase))
            .ToHashSet(StringComparer.OrdinalIgnoreCase);
        var stats = new CatalogLibraryStats
        {
            Global = BuildGlobalStats(groups.Where(group => counted.Contains(group.SourceId)).ToList(), ReadBaselineLoudness(connection)),
            Sources = sources
        };
        transaction.Commit();
        return stats;
    }

    /// <summary>The catalog's tags that Auto Tag matches: those the profile shows, itself and through its category.</summary>
    public IReadOnlyList<LibraryCatalogTag> ReadAutoTagTags(LibraryProfileView? profile = null)
    {
        using var connection = LibraryCatalogStore.OpenWrite(_databasePath);
        return ReadCatalogTags(connection)
            .Where(tag => profile?.HidesTag(tag.Id, tag.CategoryId) != true)
            .ToList();
    }

    /// <summary>Every tag in the catalog, in the order they were added.</summary>
    public IReadOnlyList<LibraryCatalogTag> ReadTags()
    {
        using var connection = LibraryCatalogStore.OpenWrite(_databasePath);
        return ReadCatalogTags(connection);
    }

    /// <summary>
    /// The items Auto Tag's scan matches, with their tags: every item, or only those in enabled sources, and of those
    /// only the ones in the profile's sources (<paramref name="profile"/>, null for every source).
    /// </summary>
    public IReadOnlyList<CatalogAutoTagScanItem> ReadAutoTagScanItems(
        CatalogAutoTagScanScope scope,
        LibraryProfileView? profile = null)
    {
        using var connection = LibraryCatalogStore.OpenWrite(_databasePath);
        LibraryCatalogListSql.RegisterCollation(connection);
        using var command = connection.CreateCommand();
        var where = new StringBuilder("WHERE 1 = 1");
        if (scope == CatalogAutoTagScanScope.EnabledSources)
        {
            where.Append(" AND " + InEnabledSourceSql);
        }

        var args = new LibraryCatalogListSql.SqlArgs();
        LibraryCatalogListSql.AppendProfileSources(where, profile?.SourceIds, args);
        command.CommandText = $"""
            SELECT items.id, items.full_path, items.relative_path, items.file_name
            FROM items
            {where}
            ORDER BY items.position
            """;
        args.Bind(command);
        var items = ReadAutoTagItems(command);
        if (items.Count == 0)
        {
            return items;
        }

        var tags = ReadAllItemTags(connection);
        foreach (var item in items)
        {
            if (tags.TryGetValue(item.Id, out var tagIds))
            {
                item.TagIds.AddRange(tagIds);
            }
        }

        return items;
    }

    /// <summary>
    /// The items a duplicate scan compares: every item, those in enabled sources, or those in one source, with each
    /// item's tag ids in the order the item gained them.
    /// </summary>
    public IReadOnlyList<CatalogDuplicateScanItem> ReadDuplicateScanItems(CatalogDuplicateScanScope scope, string? sourceId)
    {
        using var connection = LibraryCatalogStore.OpenWrite(_databasePath);
        using var transaction = connection.BeginTransaction(deferred: true);
        var where = scope switch
        {
            CatalogDuplicateScanScope.EnabledSources => "WHERE " + InEnabledSourceSql,
            CatalogDuplicateScanScope.Source => "WHERE items.source_id = $source COLLATE NOCASE",
            _ => string.Empty
        };

        var items = new List<CatalogDuplicateScanItem>();
        using (var command = connection.CreateCommand())
        {
            BindScope(command);
            command.CommandText = $"""
                SELECT items.id, items.full_path, items.source_id, items.fingerprint, items.fingerprint_status,
                       items.is_favorite, items.is_blacklisted, items.play_count, items.rating,
                       items.last_write_time_utc, items.file_size_bytes
                FROM items
                {where}
                ORDER BY items.position
                """;
            using var reader = command.ExecuteReader();
            while (reader.Read())
            {
                var fingerprint = reader.IsDBNull(3) ? null : reader.GetString(3).Trim();
                items.Add(new CatalogDuplicateScanItem
                {
                    Id = reader.GetString(0),
                    FullPath = reader.GetString(1),
                    SourceId = reader.GetString(2),
                    Fingerprint = string.IsNullOrEmpty(fingerprint) ? null : fingerprint,
                    FingerprintStatus = reader.IsDBNull(4) ? null : reader.GetInt32(4),
                    IsFavorite = reader.GetInt32(5) != 0,
                    IsBlacklisted = reader.GetInt32(6) != 0,
                    PlayCount = reader.GetInt32(7),
                    RatingHalfStars = reader.IsDBNull(8) ? null : reader.GetInt32(8),
                    LastWriteTimeUtc = LibraryCatalogStore.ReadUtc(reader, 9),
                    FileSizeBytes = reader.IsDBNull(10) ? null : reader.GetInt64(10)
                });
            }
        }

        if (items.Count > 0)
        {
            using var command = connection.CreateCommand();
            BindScope(command);
            command.CommandText = $"""
                SELECT item_tags.item_id, item_tags.tag_id
                FROM item_tags
                JOIN items ON items.id = item_tags.item_id
                {where}
                ORDER BY item_tags.item_id, item_tags.position
                """;
            var tags = LibraryCatalogStore.ReadGroups(command);
            foreach (var item in items)
            {
                if (tags.TryGetValue(item.Id, out var tagIds))
                {
                    item.TagIds.AddRange(tagIds);
                }
            }
        }

        transaction.Commit();
        return items;

        void BindScope(SqliteCommand command)
        {
            command.Transaction = transaction;
            if (scope == CatalogDuplicateScanScope.Source)
            {
                command.Parameters.AddWithValue("$source", sourceId ?? string.Empty);
            }
        }
    }

    /// <summary>The id and path of each named item, in catalog order. An id no item has is skipped.</summary>
    public IReadOnlyList<CatalogStoredItem> ReadItemsByIds(IReadOnlyList<string> ids)
    {
        var requested = DistinctIds(ids);
        if (requested.Count == 0)
        {
            return [];
        }

        using var connection = LibraryCatalogStore.OpenWrite(_databasePath);
        var rows = ReadItemRows(connection, transaction: null, requested, "id, full_path, position", reader =>
            (Position: reader.GetInt32(2), Item: new CatalogStoredItem
            {
                Id = reader.GetString(0),
                FullPath = reader.GetString(1)
            }));
        return rows.Values
            .OrderBy(row => row.Position)
            .Select(row => row.Item)
            .ToList();
    }

    public IReadOnlyList<CatalogRefreshSource> ReadRefreshSources()
    {
        using var connection = LibraryCatalogStore.OpenWrite(_databasePath);
        using var command = connection.CreateCommand();
        command.CommandText = "SELECT id, root_path, is_enabled, media_types, contents FROM sources ORDER BY position;";
        using var reader = command.ExecuteReader();
        var sources = new List<CatalogRefreshSource>();
        while (reader.Read())
        {
            sources.Add(new CatalogRefreshSource
            {
                Id = reader.GetString(0),
                RootPath = reader.GetString(1),
                IsEnabled = reader.GetInt32(2) != 0,
                MediaTypes = reader.GetString(3),
                Contents = reader.GetString(4)
            });
        }

        return sources;
    }

    public IReadOnlyList<LibraryCatalogSource> ReadSources()
    {
        using var connection = LibraryCatalogStore.OpenWrite(_databasePath);
        using var command = connection.CreateCommand();
        command.CommandText = "SELECT id, root_path, display_name, is_enabled, media_types, contents FROM sources ORDER BY position;";
        using var reader = command.ExecuteReader();
        var sources = new List<LibraryCatalogSource>();
        while (reader.Read())
        {
            sources.Add(new LibraryCatalogSource
            {
                Id = reader.GetString(0),
                RootPath = reader.GetString(1),
                DisplayName = reader.IsDBNull(2) ? null : reader.GetString(2).Trim(),
                IsEnabled = reader.GetInt32(3) != 0,
                MediaTypes = reader.GetString(4),
                Contents = reader.GetString(5)
            });
        }

        return sources;
    }

    public IReadOnlyList<CatalogRefreshItem> ReadRefreshItems()
    {
        using var connection = LibraryCatalogStore.OpenWrite(_databasePath);
        using var command = connection.CreateCommand();
        command.CommandText = """
            SELECT id, source_id, full_path, media_type,
                   duration_ticks, has_audio, integrated_loudness, peak_db,
                   fingerprint, fingerprint_algorithm, fingerprint_version,
                   file_size_bytes, last_write_time_utc, fingerprint_last_utc,
                   fingerprint_status, loudness_error,
                   thumbnail_revision, thumbnail_width, thumbnail_height,
                   loudness_analysis_version,
                   probe IS NOT NULL, probe_file_size_bytes, probe_last_write_time_utc
            FROM items
            ORDER BY position;
            """;
        using var reader = command.ExecuteReader();
        var items = new List<CatalogRefreshItem>();
        while (reader.Read())
        {
            var fingerprint = reader.IsDBNull(8) ? null : reader.GetString(8).Trim();
            items.Add(new CatalogRefreshItem
            {
                Id = reader.GetString(0),
                SourceId = reader.GetString(1),
                FullPath = reader.GetString(2),
                MediaType = reader.GetInt32(3),
                DurationTicks = reader.IsDBNull(4) ? null : reader.GetInt64(4),
                HasAudio = reader.IsDBNull(5) ? null : reader.GetInt32(5) != 0,
                IntegratedLoudness = reader.IsDBNull(6) ? null : reader.GetDouble(6),
                PeakDb = reader.IsDBNull(7) ? null : reader.GetDouble(7),
                Fingerprint = string.IsNullOrEmpty(fingerprint) ? null : fingerprint,
                FingerprintAlgorithm = reader.IsDBNull(9) ? string.Empty : reader.GetString(9),
                FingerprintVersion = reader.IsDBNull(10) ? 0 : reader.GetInt32(10),
                FileSizeBytes = reader.IsDBNull(11) ? null : reader.GetInt64(11),
                LastWriteTimeUtc = LibraryCatalogStore.ReadUtc(reader, 12),
                FingerprintLastUtc = LibraryCatalogStore.ReadUtc(reader, 13),
                FingerprintStatus = reader.IsDBNull(14) ? null : reader.GetInt32(14),
                LoudnessError = reader.IsDBNull(15) ? null : reader.GetString(15),
                ThumbnailRevision = reader.IsDBNull(16) ? null : reader.GetString(16),
                ThumbnailWidth = reader.IsDBNull(17) ? null : reader.GetInt32(17),
                ThumbnailHeight = reader.IsDBNull(18) ? null : reader.GetInt32(18),
                LoudnessAnalysisVersion = reader.GetInt32(19),
                ProbeStamp = reader.GetInt32(20) != 0 ? ReadProbeStamp(reader, 21) : null
            });
        }

        return items;
    }

    /// <summary>Every preset of every kind, each kind's in its own order.</summary>
    public IReadOnlyList<LibraryCatalogPreset> ReadPresets()
    {
        using var connection = LibraryCatalogStore.OpenWrite(_databasePath);
        using var command = connection.CreateCommand();
        command.CommandText = "SELECT id, name, content, kind FROM presets ORDER BY position;";
        using var reader = command.ExecuteReader();
        var presets = new List<LibraryCatalogPreset>();
        while (reader.Read())
        {
            presets.Add(new LibraryCatalogPreset
            {
                Id = reader.GetString(0),
                Name = reader.GetString(1),
                ContentJson = reader.GetString(2),
                Kind = LibraryPresetKinds.Parse(reader.GetString(3)) ?? LibraryPresetKind.Filter
            });
        }

        return presets;
    }

    /// <summary>Adds a preset after every other one, shown in every profile.</summary>
    public void CreatePreset(LibraryCatalogPreset preset)
    {
        ArgumentNullException.ThrowIfNull(preset);
        Commit((connection, transaction) =>
        {
            var position = LibraryCatalogStore.ExecuteScalarInt(
                connection,
                "SELECT COALESCE(MAX(position) + 1, 0) FROM presets;",
                transaction);
            InsertPreset(connection, transaction, position, preset);
            return true;
        });
    }

    /// <summary>
    /// Replaces what the preset with this id holds, and gives it to the profiles using it unchanged: those that still
    /// have the values they copied from it, or whose current filter is its own. False when there is no such preset.
    /// </summary>
    public bool UpdatePresetContent(string id, string contentJson)
    {
        var content = StoredPresetContent(contentJson);
        return Commit((connection, transaction) =>
        {
            if (ScalarString(connection, transaction, "SELECT content FROM presets WHERE id = $id;", ("$id", id)) is not { } replaced)
            {
                return false;
            }

            LibraryCatalogStore.Execute(
                connection,
                transaction,
                "UPDATE presets SET content = $content WHERE id = $id;",
                ("$id", id),
                ("$content", content));
            UpdateProfilesUsing(connection, transaction, LibraryPresetKind.Settings, id, replaced, content);
            UpdateProfilesUsing(connection, transaction, LibraryPresetKind.Randomization, id, replaced, content);
            LibraryCatalogStore.Execute(
                connection,
                transaction,
                """
                UPDATE profiles
                SET current_filter = $content
                WHERE current_filter_preset_id = $id AND current_filter_unchanged = 1;
                """,
                ("$id", id),
                ("$content", content));
            return true;
        });
    }

    /// <summary>
    /// Gives <paramref name="content"/> to each profile whose <paramref name="kind"/> of values came from the preset and
    /// are still the ones it held, <paramref name="replaced"/>.
    /// </summary>
    private static void UpdateProfilesUsing(
        SqliteConnection connection,
        SqliteTransaction transaction,
        LibraryPresetKind kind,
        string presetId,
        string replaced,
        string content)
    {
        var column = ValuesColumn(kind);
        var unchanged = new List<string>();
        using (var read = connection.CreateCommand())
        {
            read.Transaction = transaction;
            read.CommandText = $"SELECT id, {column} FROM profiles WHERE {column}_preset_id = $preset;";
            read.Parameters.AddWithValue("$preset", presetId);
            using var reader = read.ExecuteReader();
            while (reader.Read())
            {
                if (LibraryProfileValues.Same(reader.GetString(1), replaced))
                {
                    unchanged.Add(reader.GetString(0));
                }
            }
        }

        foreach (var id in unchanged)
        {
            LibraryCatalogStore.Execute(
                connection,
                transaction,
                $"UPDATE profiles SET {column} = $values WHERE id = $id;",
                ("$id", id),
                ("$values", content));
        }
    }

    /// <summary>Renames the preset with this id. False when there is none.</summary>
    public bool RenamePreset(string id, string name)
    {
        return Commit((connection, transaction) =>
            LibraryCatalogStore.Execute(
                connection,
                transaction,
                "UPDATE presets SET name = $name, name_fold = $fold WHERE id = $id;",
                ("$id", id),
                ("$name", name),
                ("$fold", LibraryCatalogStore.Fold(name))) > 0);
    }

    /// <summary>
    /// Puts one kind's presets in the order of <paramref name="ids"/>, changing nothing else. False, changing nothing,
    /// unless it names every preset of that kind once.
    /// </summary>
    public bool ReorderPresets(LibraryPresetKind kind, IReadOnlyList<string> ids)
    {
        ArgumentNullException.ThrowIfNull(ids);
        return Commit((connection, transaction) =>
        {
            var stored = new List<string>();
            var positions = new List<int>();
            using (var read = connection.CreateCommand())
            {
                read.Transaction = transaction;
                read.CommandText = "SELECT id, position FROM presets WHERE kind = $kind ORDER BY position;";
                read.Parameters.AddWithValue("$kind", kind.Name());
                using var reader = read.ExecuteReader();
                while (reader.Read())
                {
                    stored.Add(reader.GetString(0));
                    positions.Add(reader.GetInt32(1));
                }
            }

            if (ids.Count != stored.Count || !ids.ToHashSet(StringComparer.Ordinal).SetEquals(stored))
            {
                return false;
            }

            // Positions are the key across every kind, so the kind's presets keep their positions between them, and each
            // moves out of the way before it takes its new one.
            LibraryCatalogStore.Execute(
                connection,
                transaction,
                "UPDATE presets SET position = -1 - position WHERE kind = $kind;",
                ("$kind", kind.Name()));
            for (var i = 0; i < ids.Count; i++)
            {
                LibraryCatalogStore.Execute(
                    connection,
                    transaction,
                    "UPDATE presets SET position = $position WHERE id = $id;",
                    ("$position", positions[i]),
                    ("$id", ids[i]));
            }

            return true;
        });
    }

    /// <summary>Deletes the preset with this id and its visibility. False when there is none.</summary>
    public bool DeletePreset(string id)
    {
        return Commit((connection, transaction) =>
        {
            DeleteDifferingProfiles(connection, transaction, LibraryCatalogVisibilityKind.Preset, id);
            return LibraryCatalogStore.Execute(connection, transaction, "DELETE FROM presets WHERE id = $id;", ("$id", id)) > 0;
        });
    }

    private static void InsertPreset(SqliteConnection connection, SqliteTransaction transaction, int position, LibraryCatalogPreset preset)
    {
        LibraryCatalogStore.Execute(
            connection,
            transaction,
            """
            INSERT INTO presets (position, name, name_fold, content, id, kind)
            VALUES ($position, $name, $fold, $content, $id, $kind);
            """,
            ("$position", position),
            ("$name", preset.Name),
            ("$fold", LibraryCatalogStore.Fold(preset.Name)),
            ("$content", StoredPresetContent(preset.ContentJson)),
            ("$id", preset.Id),
            ("$kind", preset.Kind.Name()));
    }

    private static string StoredPresetContent(string contentJson)
    {
        return string.IsNullOrWhiteSpace(contentJson) ? "{}" : contentJson;
    }

    /// <summary>
    /// Every playlist in order, each as a profile shows it (<paramref name="profile"/>, null for every source): its
    /// entries whose items are in enabled sources the profile shows, as the library query keeps to them, in order, and a
    /// count of the rest, from one read. With <paramref name="onlyId"/>, that playlist alone, or none.
    /// </summary>
    public IReadOnlyList<LibraryCatalogPlaylist> ReadPlaylists(LibraryProfileView? profile = null, string? onlyId = null)
    {
        using var connection = LibraryCatalogStore.OpenWrite(_databasePath);
        LibraryCatalogListSql.RegisterCollation(connection);
        using var transaction = connection.BeginTransaction(deferred: true);
        var playlists = new List<LibraryCatalogPlaylist>();
        var byId = new Dictionary<string, LibraryCatalogPlaylist>(StringComparer.Ordinal);
        var only = onlyId == null ? string.Empty : "WHERE id = $id";
        using (var command = connection.CreateCommand())
        {
            command.Transaction = transaction;
            command.CommandText = $"SELECT id, name, filter_preset_id FROM playlists {only} ORDER BY position;";
            if (onlyId != null)
            {
                command.Parameters.AddWithValue("$id", onlyId);
            }

            using var reader = command.ExecuteReader();
            while (reader.Read())
            {
                var playlist = new LibraryCatalogPlaylist
                {
                    Id = reader.GetString(0),
                    Name = reader.GetString(1),
                    FilterPresetId = reader.IsDBNull(2) ? null : reader.GetString(2)
                };
                playlists.Add(playlist);
                byId[playlist.Id] = playlist;
            }
        }

        if (playlists.Count > 0)
        {
            // An entry shows when its item's source is on, as the list query's join keeps it, and the profile shows it.
            var shown = new StringBuilder("sources.id IS NOT NULL");
            var args = new LibraryCatalogListSql.SqlArgs();
            LibraryCatalogListSql.AppendProfileSources(shown, profile?.SourceIds, args);
            using var command = connection.CreateCommand();
            command.Transaction = transaction;
            command.CommandText = $"""
                SELECT playlist_items.playlist_id, playlist_items.item_id, CASE WHEN {shown} THEN 1 ELSE 0 END
                FROM playlist_items
                INNER JOIN items ON items.id = playlist_items.item_id
                LEFT JOIN sources ON sources.id = items.source_id AND sources.is_enabled != 0
                {(onlyId == null ? string.Empty : "WHERE playlist_items.playlist_id = $id")}
                ORDER BY playlist_items.playlist_id, playlist_items.position;
                """;
            args.Bind(command);
            if (onlyId != null)
            {
                command.Parameters.AddWithValue("$id", onlyId);
            }

            using var reader = command.ExecuteReader();
            while (reader.Read())
            {
                if (!byId.TryGetValue(reader.GetString(0), out var playlist))
                {
                    continue;
                }

                if (reader.GetInt32(2) != 0)
                {
                    playlist.ItemIds.Add(reader.GetString(1));
                }
                else
                {
                    playlist.HiddenItemCount++;
                }
            }
        }

        transaction.Commit();
        return playlists;
    }

    /// <summary>Whether the catalog has a playlist with this id.</summary>
    public bool HasPlaylist(string id)
    {
        using var connection = LibraryCatalogStore.OpenWrite(_databasePath);
        using var command = connection.CreateCommand();
        command.CommandText = "SELECT 1 FROM playlists WHERE id = $id;";
        command.Parameters.AddWithValue("$id", id);
        return command.ExecuteScalar() != null;
    }

    /// <summary>The name of the playlist named <paramref name="name"/>, ignoring case, other than <paramref name="exceptId"/>, or null.</summary>
    public string? PlaylistNamed(string name, string? exceptId)
    {
        using var connection = LibraryCatalogStore.OpenWrite(_databasePath);
        using var command = connection.CreateCommand();
        command.CommandText = "SELECT name FROM playlists WHERE name_fold = $fold AND id != $except LIMIT 1;";
        command.Parameters.AddWithValue("$fold", LibraryCatalogStore.Fold(name));
        command.Parameters.AddWithValue("$except", exceptId ?? string.Empty);
        return command.ExecuteScalar() as string;
    }

    /// <summary>
    /// Adds a playlist after every other one, shown in every profile, holding the items of <paramref name="itemIds"/> the
    /// library has, in order.
    /// </summary>
    public void CreatePlaylist(string id, string name, string? filterPresetId, IReadOnlyList<string> itemIds)
    {
        ArgumentNullException.ThrowIfNull(itemIds);
        Commit((connection, transaction) =>
        {
            var position = LibraryCatalogStore.ExecuteScalarInt(
                connection,
                "SELECT COALESCE(MAX(position) + 1, 0) FROM playlists;",
                transaction);
            LibraryCatalogStore.Execute(
                connection,
                transaction,
                """
                INSERT INTO playlists (id, position, name, name_fold, filter_preset_id)
                VALUES ($id, $position, $name, $fold, $preset);
                """,
                ("$id", id),
                ("$position", position),
                ("$name", name),
                ("$fold", LibraryCatalogStore.Fold(name)),
                ("$preset", (object?)filterPresetId ?? DBNull.Value));
            WritePlaylistItems(connection, transaction, id, itemIds);
            return true;
        });
    }

    /// <summary>
    /// Replaces the entries of the playlist with this id, when <paramref name="itemIds"/> isn't null, with the items it
    /// names that the library has, in order, and its filter preset, when <paramref name="replacesFilterPreset"/>. False
    /// when there is no such playlist.
    /// </summary>
    public bool UpdatePlaylist(string id, IReadOnlyList<string>? itemIds, bool replacesFilterPreset, string? filterPresetId)
    {
        return Commit((connection, transaction) =>
        {
            if (ScalarString(connection, transaction, "SELECT id FROM playlists WHERE id = $id;", ("$id", id)) == null)
            {
                return false;
            }

            if (replacesFilterPreset)
            {
                LibraryCatalogStore.Execute(
                    connection,
                    transaction,
                    "UPDATE playlists SET filter_preset_id = $preset WHERE id = $id;",
                    ("$id", id),
                    ("$preset", (object?)filterPresetId ?? DBNull.Value));
            }

            if (itemIds != null)
            {
                LibraryCatalogStore.Execute(connection, transaction, "DELETE FROM playlist_items WHERE playlist_id = $id;", ("$id", id));
                WritePlaylistItems(connection, transaction, id, itemIds);
            }

            return true;
        });
    }

    /// <summary>Renames the playlist with this id. False when there is none.</summary>
    public bool RenamePlaylist(string id, string name)
    {
        return Commit((connection, transaction) =>
            LibraryCatalogStore.Execute(
                connection,
                transaction,
                "UPDATE playlists SET name = $name, name_fold = $fold WHERE id = $id;",
                ("$id", id),
                ("$name", name),
                ("$fold", LibraryCatalogStore.Fold(name))) > 0);
    }

    /// <summary>
    /// Puts the playlists in the order of <paramref name="ids"/>, changing nothing else. False, changing nothing, unless
    /// it names every playlist once.
    /// </summary>
    public bool ReorderPlaylists(IReadOnlyList<string> ids)
    {
        ArgumentNullException.ThrowIfNull(ids);
        return Commit((connection, transaction) =>
        {
            var stored = new List<string>();
            using (var read = connection.CreateCommand())
            {
                read.Transaction = transaction;
                read.CommandText = "SELECT id FROM playlists;";
                using var reader = read.ExecuteReader();
                while (reader.Read())
                {
                    stored.Add(reader.GetString(0));
                }
            }

            if (ids.Count != stored.Count || !ids.ToHashSet(StringComparer.Ordinal).SetEquals(stored))
            {
                return false;
            }

            for (var position = 0; position < ids.Count; position++)
            {
                LibraryCatalogStore.Execute(
                    connection,
                    transaction,
                    "UPDATE playlists SET position = $position WHERE id = $id;",
                    ("$position", position),
                    ("$id", ids[position]));
            }

            return true;
        });
    }

    /// <summary>Deletes the playlist with this id, its entries, and its visibility. False when there is none.</summary>
    public bool DeletePlaylist(string id)
    {
        return Commit((connection, transaction) =>
        {
            DeleteDifferingProfiles(connection, transaction, LibraryCatalogVisibilityKind.Playlist, id);
            LibraryCatalogStore.Execute(connection, transaction, "DELETE FROM playlist_items WHERE playlist_id = $id;", ("$id", id));
            return LibraryCatalogStore.Execute(connection, transaction, "DELETE FROM playlists WHERE id = $id;", ("$id", id)) > 0;
        });
    }

    /// <summary>
    /// Writes a playlist's entries: the items of <paramref name="itemIds"/> the library has, matched exactly, in order, an
    /// item as often as it is named.
    /// </summary>
    private static void WritePlaylistItems(
        SqliteConnection connection,
        SqliteTransaction transaction,
        string playlistId,
        IReadOnlyList<string> itemIds)
    {
        var named = itemIds.Where(itemId => !string.IsNullOrEmpty(itemId)).Distinct(StringComparer.Ordinal).ToList();
        var known = new HashSet<string>(StringComparer.Ordinal);
        ForEachIdChunk(connection, transaction, named, "SELECT id FROM items WHERE id IN ({0});", command =>
        {
            using var reader = command.ExecuteReader();
            while (reader.Read())
            {
                known.Add(reader.GetString(0));
            }
        });

        using var insert = connection.CreateCommand();
        insert.Transaction = transaction;
        insert.CommandText = "INSERT INTO playlist_items (playlist_id, position, item_id) VALUES ($playlist, $position, $item);";
        insert.Parameters.AddWithValue("$playlist", playlistId);
        var position = insert.Parameters.Add("$position", SqliteType.Integer);
        var item = insert.Parameters.Add("$item", SqliteType.Text);
        var next = 0;
        foreach (var itemId in itemIds)
        {
            if (itemId != null && known.Contains(itemId))
            {
                position.Value = next++;
                item.Value = itemId;
                insert.ExecuteNonQuery();
            }
        }
    }

    /// <summary>Every profile, in the order they were added, so the default profile comes first.</summary>
    public IReadOnlyList<LibraryCatalogProfile> ReadProfiles()
    {
        using var connection = LibraryCatalogStore.OpenWrite(_databasePath);
        using var transaction = connection.BeginTransaction(deferred: true);
        var profiles = ReadProfileRows(connection, transaction, id: null);
        transaction.Commit();
        return profiles;
    }

    /// <summary>The profile with this id, or null when there is none.</summary>
    public LibraryCatalogProfile? ReadProfile(string id)
    {
        using var connection = LibraryCatalogStore.OpenWrite(_databasePath);
        using var transaction = connection.BeginTransaction(deferred: true);
        var profile = ReadProfileRows(connection, transaction, id).FirstOrDefault();
        transaction.Commit();
        return profile;
    }

    /// <summary>Adds a profile after every other one, hiding what its <see cref="LibraryCatalogProfile.Hidden"/> names.</summary>
    public void CreateProfile(LibraryCatalogProfile profile)
    {
        ArgumentNullException.ThrowIfNull(profile);
        Commit((connection, transaction) =>
        {
            var position = LibraryCatalogStore.ExecuteScalarInt(
                connection,
                "SELECT COALESCE(MAX(position) + 1, 0) FROM profiles;",
                transaction);
            LibraryCatalogStore.Execute(
                connection,
                transaction,
                """
                INSERT INTO profiles (id, position, name, name_fold, color, follows_all_sources, default_filter)
                VALUES ($id, $position, $name, $fold, $color, $all, $filter);
                """,
                ("$id", profile.Id),
                ("$position", position),
                ("$name", profile.Name),
                ("$fold", LibraryCatalogStore.Fold(profile.Name)),
                ("$color", profile.Color),
                ("$all", profile.FollowsAllSources ? 1 : 0),
                ("$filter", (object?)profile.DefaultFilterJson ?? DBNull.Value));
            WriteProfileSources(connection, transaction, profile);
            WriteProfileVisibility(connection, transaction, profile);
            return true;
        });
    }

    /// <summary>
    /// Replaces the profile with this id, its chosen sources and what it hides included, keeping its place. False when
    /// there is none.
    /// </summary>
    public bool UpdateProfile(LibraryCatalogProfile profile)
    {
        ArgumentNullException.ThrowIfNull(profile);
        return Commit((connection, transaction) =>
        {
            var updated = LibraryCatalogStore.Execute(
                connection,
                transaction,
                """
                UPDATE profiles
                SET name = $name, name_fold = $fold, color = $color, follows_all_sources = $all, default_filter = $filter
                WHERE id = $id;
                """,
                ("$id", profile.Id),
                ("$name", profile.Name),
                ("$fold", LibraryCatalogStore.Fold(profile.Name)),
                ("$color", profile.Color),
                ("$all", profile.FollowsAllSources ? 1 : 0),
                ("$filter", (object?)profile.DefaultFilterJson ?? DBNull.Value));
            if (updated == 0)
            {
                return false;
            }

            LibraryCatalogStore.Execute(
                connection,
                transaction,
                "DELETE FROM profile_sources WHERE profile_id = $id;",
                ("$id", profile.Id));
            WriteProfileSources(connection, transaction, profile);
            DeleteProfileVisibility(connection, transaction, profile.Id);
            WriteProfileVisibility(connection, transaction, profile);
            return true;
        });
    }

    /// <summary>
    /// Deletes the profile with this id, with what it keeps, its chosen sources, its visibility, and its random picks.
    /// False when there is none.
    /// </summary>
    public bool DeleteProfile(string id)
    {
        return Commit((connection, transaction) =>
        {
            LibraryCatalogStore.Execute(connection, transaction, "DELETE FROM profile_sources WHERE profile_id = $id;", ("$id", id));
            DeleteProfileVisibility(connection, transaction, id);
            DeletePicks(connection, transaction, id);
            LibraryCatalogStore.Execute(connection, transaction, "DELETE FROM profile_recent_picks WHERE profile_id = $id;", ("$id", id));
            return LibraryCatalogStore.Execute(connection, transaction, "DELETE FROM profiles WHERE id = $id;", ("$id", id)) > 0;
        });
    }

    /// <summary>What the profile with this id keeps for its devices, or null when there is no such profile.</summary>
    public LibraryProfileState? ReadProfileState(string id)
    {
        using var connection = LibraryCatalogStore.OpenWrite(_databasePath);
        using var command = connection.CreateCommand();
        // One read, so whether the values are still the preset's own fits both.
        command.CommandText = """
            SELECT settings, settings_preset_id, own_settings.content,
                   randomization, randomization_preset_id, own_randomization.content,
                   current_filter, current_filter_preset_id, current_filter_unchanged
            FROM profiles
            LEFT JOIN presets own_settings ON own_settings.id = settings_preset_id AND own_settings.kind = 'settings'
            LEFT JOIN presets own_randomization
                ON own_randomization.id = randomization_preset_id AND own_randomization.kind = 'randomization'
            WHERE profiles.id = $id;
            """;
        command.Parameters.AddWithValue("$id", id);
        using var reader = command.ExecuteReader();
        if (!reader.Read())
        {
            return null;
        }

        string? Text(int ordinal) => reader.IsDBNull(ordinal) ? null : reader.GetString(ordinal);
        LibraryProfileValues Values(int ordinal)
        {
            var (json, presetId) = (reader.GetString(ordinal), Text(ordinal + 1));
            var own = presetId == null ? LibraryProfileValues.DefaultJson : Text(ordinal + 2);
            return new LibraryProfileValues(json, presetId, own != null && LibraryProfileValues.Same(json, own));
        }

        return new LibraryProfileState(
            Values(0),
            Values(3),
            Text(6) is { } filter ? new LibraryProfileFilter(filter, Text(7), reader.GetInt32(8) != 0) : null);
    }

    /// <summary>
    /// Changes the values <paramref name="changes"/> names of a profile's settings or randomization options, keeping the
    /// rest (see <see cref="LibraryProfileValues.Merge"/>) and the preset they came from. False when there is no such
    /// profile.
    /// </summary>
    public bool MergeProfileValues(string id, LibraryPresetKind kind, JsonObject changes)
    {
        var column = ValuesColumn(kind);
        return Commit((connection, transaction) =>
        {
            var stored = ScalarString(connection, transaction, $"SELECT {column} FROM profiles WHERE id = $id;", ("$id", id));
            return stored != null && LibraryCatalogStore.Execute(
                connection,
                transaction,
                $"UPDATE profiles SET {column} = $values WHERE id = $id;",
                ("$id", id),
                ("$values", LibraryProfileValues.Merge(stored, changes))) > 0;
        });
    }

    /// <summary>
    /// Replaces every one of a profile's settings or randomization options with <paramref name="valuesJson"/>, and keeps
    /// <paramref name="presetId"/> as the preset they came from, or null for Default, whether or not the library still
    /// has it. False when there is no such profile.
    /// </summary>
    public bool ReplaceProfileValues(string id, LibraryPresetKind kind, string valuesJson, string? presetId)
    {
        var column = ValuesColumn(kind);
        return Commit((connection, transaction) =>
            LibraryCatalogStore.Execute(
                connection,
                transaction,
                $"UPDATE profiles SET {column} = $values, {column}_preset_id = $preset WHERE id = $id;",
                ("$id", id),
                ("$values", valuesJson),
                ("$preset", (object?)presetId ?? DBNull.Value)) > 0);
    }

    /// <summary>
    /// Keeps a profile's current filter with its preset, or for null its default filter, as it is whenever it is read.
    /// One that is its preset's own is kept as the preset has it now, since a page can send it as it was before another
    /// device's update. False when there is no such profile.
    /// </summary>
    public bool SetProfileFilter(string id, LibraryProfileFilter? filter)
    {
        return Commit((connection, transaction) =>
            LibraryCatalogStore.Execute(
                connection,
                transaction,
                """
                UPDATE profiles
                SET current_filter = coalesce(
                        (SELECT content FROM presets WHERE id = $preset AND kind = 'filter' AND $unchanged = 1),
                        $filter),
                    current_filter_preset_id = $preset,
                    current_filter_unchanged = $unchanged
                WHERE id = $id;
                """,
                ("$id", id),
                ("$filter", (object?)filter?.FilterJson ?? DBNull.Value),
                ("$preset", (object?)filter?.PresetId ?? DBNull.Value),
                ("$unchanged", filter is { Unchanged: true } ? 1 : 0)) > 0);
    }

    /// <summary>The <c>profiles</c> column of one kind's values, with the preset they came from in <c>{column}_preset_id</c>.</summary>
    private static string ValuesColumn(LibraryPresetKind kind) => kind switch
    {
        LibraryPresetKind.Settings => "settings",
        LibraryPresetKind.Randomization => "randomization",
        _ => throw new ArgumentOutOfRangeException(nameof(kind), kind, "A filter is not kept as values.")
    };

    /// <summary>A profile's random picks, empty for one without any. Its picks and last picks come from one read.</summary>
    public RandomPickMemory ReadRandomPicks(string profileId)
    {
        using var connection = LibraryCatalogStore.OpenWrite(_databasePath);
        using var transaction = connection.BeginTransaction(deferred: true);
        var memory = new RandomPickMemory();
        using (var command = connection.CreateCommand())
        {
            command.Transaction = transaction;
            command.CommandText = "SELECT item_id, picked_utc FROM profile_picks WHERE profile_id = $profile;";
            command.Parameters.AddWithValue("$profile", profileId);
            using var reader = command.ExecuteReader();
            while (reader.Read())
            {
                memory.Picks[reader.GetString(0)] = new DateTime(reader.GetInt64(1), DateTimeKind.Utc);
            }
        }

        using (var command = connection.CreateCommand())
        {
            command.Transaction = transaction;
            command.CommandText = "SELECT item_id, folder_key FROM profile_recent_picks WHERE profile_id = $profile ORDER BY sequence;";
            command.Parameters.AddWithValue("$profile", profileId);
            using var reader = command.ExecuteReader();
            while (reader.Read())
            {
                memory.AddRecentPick(reader.GetString(0), reader.GetString(1));
            }
        }

        transaction.Commit();
        return memory;
    }

    /// <summary>
    /// Saves what a pick changed in a profile's random picks. False, changing nothing, when the profile is gone, as when
    /// another request deleted it during the pick.
    /// </summary>
    public bool SaveRandomPick(string profileId, RandomPickChange change)
    {
        ArgumentNullException.ThrowIfNull(change);
        return Commit((connection, transaction) =>
        {
            if (!ReadProfileIds(connection, transaction).Contains(profileId, StringComparer.Ordinal))
            {
                return false;
            }

            ForEachIdChunk(
                connection,
                transaction,
                change.DroppedIds,
                "DELETE FROM profile_picks WHERE profile_id = $profile AND item_id IN ({0});",
                command =>
                {
                    command.Parameters.AddWithValue("$profile", profileId);
                    command.ExecuteNonQuery();
                });
            LibraryCatalogStore.Execute(
                connection,
                transaction,
                "INSERT OR REPLACE INTO profile_picks (profile_id, item_id, picked_utc) VALUES ($profile, $item, $picked);",
                ("$profile", profileId),
                ("$item", change.PickedId),
                ("$picked", change.PickedUtc.Ticks));
            LibraryCatalogStore.Execute(
                connection,
                transaction,
                """
                INSERT INTO profile_recent_picks (profile_id, sequence, item_id, folder_key)
                SELECT $profile, COALESCE(MAX(sequence) + 1, 0), $item, $folder FROM profile_recent_picks WHERE profile_id = $profile;
                """,
                ("$profile", profileId),
                ("$item", change.PickedId),
                ("$folder", change.FolderKey));
            LibraryCatalogStore.Execute(
                connection,
                transaction,
                """
                DELETE FROM profile_recent_picks
                WHERE profile_id = $profile
                  AND sequence <= (SELECT MAX(sequence) FROM profile_recent_picks WHERE profile_id = $profile) - $limit;
                """,
                ("$profile", profileId),
                ("$limit", RandomSelectionEngineCore.RecentPickLimit));
            return true;
        });
    }

    /// <summary>
    /// Clears a profile's picks, which starts its shuffle cycle over, and keeps the last picks Spread looks at. False,
    /// changing nothing, when it has none.
    /// </summary>
    public bool ResetRandomPicks(string profileId)
    {
        return Commit((connection, transaction) => DeletePicks(connection, transaction, profileId) > 0);
    }

    private static int DeletePicks(SqliteConnection connection, SqliteTransaction transaction, string profileId) =>
        LibraryCatalogStore.Execute(
            connection,
            transaction,
            "DELETE FROM profile_picks WHERE profile_id = $profile;",
            ("$profile", profileId));

    /// <summary>The chosen sources of a profile that has a chosen list; one that follows all sources has no rows.</summary>
    private static void WriteProfileSources(SqliteConnection connection, SqliteTransaction transaction, LibraryCatalogProfile profile)
    {
        if (profile.FollowsAllSources)
        {
            return;
        }

        foreach (var sourceId in profile.SourceIds.Distinct(StringComparer.Ordinal))
        {
            LibraryCatalogStore.Execute(
                connection,
                transaction,
                "INSERT INTO profile_sources (profile_id, source_id) VALUES ($profile, $source);",
                ("$profile", profile.Id),
                ("$source", sourceId));
        }
    }

    /// <summary>The profile with <paramref name="id"/>, or every profile when it is null, in their order, each with its chosen sources.</summary>
    private static List<LibraryCatalogProfile> ReadProfileRows(SqliteConnection connection, SqliteTransaction transaction, string? id)
    {
        var where = id == null ? string.Empty : "WHERE id = $id";
        var rows = new List<(string Id, string Name, string Color, bool FollowsAll, string? DefaultFilter)>();
        using (var command = connection.CreateCommand())
        {
            command.Transaction = transaction;
            command.CommandText = $"""
                SELECT id, name, color, follows_all_sources, default_filter
                FROM profiles
                {where}
                ORDER BY position;
                """;
            if (id != null)
            {
                command.Parameters.AddWithValue("$id", id);
            }

            using var reader = command.ExecuteReader();
            while (reader.Read())
            {
                rows.Add((
                    reader.GetString(0),
                    reader.GetString(1),
                    reader.GetString(2),
                    reader.GetInt32(3) != 0,
                    reader.IsDBNull(4) ? null : reader.GetString(4)));
            }
        }

        Dictionary<string, List<string>> sourcesByProfile;
        using (var command = connection.CreateCommand())
        {
            command.Transaction = transaction;
            command.CommandText = id == null
                ? "SELECT profile_id, source_id FROM profile_sources ORDER BY profile_id, source_id;"
                : "SELECT profile_id, source_id FROM profile_sources WHERE profile_id = $id ORDER BY source_id;";
            if (id != null)
            {
                command.Parameters.AddWithValue("$id", id);
            }

            sourcesByProfile = LibraryCatalogStore.ReadGroups(command);
        }

        return rows
            .Select(row => new LibraryCatalogProfile
            {
                Id = row.Id,
                Name = row.Name,
                Color = row.Color,
                FollowsAllSources = row.FollowsAll,
                SourceIds = row.FollowsAll ? [] : sourcesByProfile.GetValueOrDefault(row.Id) ?? [],
                DefaultFilterJson = row.DefaultFilter,
                Hidden = IsDefaultProfile(row.Id) ? LibraryCatalogHidden.Nothing : ReadHidden(connection, transaction, row.Id)
            })
            .ToList();
    }

    /// <summary>
    /// What a profile added later would hide: the tags, categories, presets, and playlists new profiles don't show, from
    /// one read.
    /// </summary>
    public LibraryCatalogHidden ReadHiddenInNewProfiles()
    {
        using var connection = LibraryCatalogStore.OpenWrite(_databasePath);
        using var transaction = connection.BeginTransaction(deferred: true);
        var hidden = ReadHidden(connection, transaction, profileId: null);
        transaction.Commit();
        return hidden;
    }

    /// <summary>
    /// Sets whether new profiles show a tag, a category, a preset, or a playlist, by its id, and which other profiles
    /// show it: each profile besides the default whose choice in <paramref name="shownProfileIds"/> differs from new
    /// profiles' gets a row. False, changing nothing, when the catalog doesn't have it.
    /// </summary>
    public bool SetVisibility(
        LibraryCatalogVisibilityKind kind,
        string key,
        bool showsInNewProfiles,
        IReadOnlyCollection<string> shownProfileIds)
    {
        ArgumentNullException.ThrowIfNull(shownProfileIds);
        var table = VisibilityTable.Of(kind);
        var lookup = key.Trim();
        var shown = shownProfileIds.ToHashSet(StringComparer.Ordinal);
        return Commit((connection, transaction) =>
        {
            var stored = ScalarString(
                connection,
                transaction,
                $"SELECT {table.Key} FROM {table.Table} WHERE {table.Key} = $key{table.Collate} LIMIT 1;",
                ("$key", lookup));
            if (stored == null)
            {
                return false;
            }

            LibraryCatalogStore.Execute(
                connection,
                transaction,
                $"UPDATE {table.Table} SET shows_in_new_profiles = $shows WHERE {table.Key} = $key{table.Collate};",
                ("$shows", showsInNewProfiles ? 1 : 0),
                ("$key", stored));
            DeleteDifferingProfiles(connection, transaction, kind, stored);
            foreach (var profileId in ReadProfileIds(connection, transaction).Where(id => !IsDefaultProfile(id)))
            {
                if (shown.Contains(profileId) != showsInNewProfiles)
                {
                    InsertDifferingProfile(connection, transaction, table, stored, profileId);
                }
            }

            return true;
        });
    }

    private static bool IsDefaultProfile(string id) => string.Equals(id, LibraryCatalogStore.DefaultProfileId, StringComparison.Ordinal);

    private static List<string> ReadProfileIds(SqliteConnection connection, SqliteTransaction transaction)
    {
        using var command = connection.CreateCommand();
        command.Transaction = transaction;
        command.CommandText = "SELECT id FROM profiles ORDER BY position;";
        using var reader = command.ExecuteReader();
        var ids = new List<string>();
        while (reader.Read())
        {
            ids.Add(reader.GetString(0));
        }

        return ids;
    }

    /// <summary>
    /// What one profile hides, or with no profile what new profiles hide. A tag, category, preset, or playlist shows in a
    /// profile when whether new profiles show it differs from whether the profile has a row for it, so the profile hides
    /// it when the two agree; a new profile has no rows.
    /// </summary>
    private static LibraryCatalogHidden ReadHidden(SqliteConnection connection, SqliteTransaction transaction, string? profileId)
    {
        List<string> Read(LibraryCatalogVisibilityKind kind)
        {
            var table = VisibilityTable.Of(kind);
            using var command = connection.CreateCommand();
            command.Transaction = transaction;
            var differs = profileId == null
                ? "0"
                : $"EXISTS (SELECT 1 FROM {table.Rows} AS d WHERE d.{table.RowsKey} = {table.Table}.{table.Key}{table.Collate} AND d.profile_id = $profile)";
            command.CommandText = $"SELECT {table.Key} FROM {table.Table} WHERE shows_in_new_profiles = {differs} ORDER BY position;";
            if (profileId != null)
            {
                command.Parameters.AddWithValue("$profile", profileId);
            }

            using var reader = command.ExecuteReader();
            var listed = new List<string>();
            while (reader.Read())
            {
                listed.Add(reader.GetString(0));
            }

            return listed;
        }

        return new LibraryCatalogHidden
        {
            TagIds = Read(LibraryCatalogVisibilityKind.Tag),
            CategoryIds = Read(LibraryCatalogVisibilityKind.Category),
            PresetIds = Read(LibraryCatalogVisibilityKind.Preset),
            PlaylistIds = Read(LibraryCatalogVisibilityKind.Playlist)
        };
    }

    /// <summary>
    /// The rows that make a profile hide what its <see cref="LibraryCatalogProfile.Hidden"/> names, by each one's own
    /// visibility, and show the rest. The default profile shows everything and has none; ids the catalog doesn't have
    /// are ignored.
    /// </summary>
    private static void WriteProfileVisibility(SqliteConnection connection, SqliteTransaction transaction, LibraryCatalogProfile profile)
    {
        if (IsDefaultProfile(profile.Id))
        {
            return;
        }

        WriteKind(LibraryCatalogVisibilityKind.Tag, profile.Hidden.TagIds.ToHashSet(StringComparer.Ordinal));
        WriteKind(LibraryCatalogVisibilityKind.Category, profile.Hidden.CategoryIds.ToHashSet(StringComparer.OrdinalIgnoreCase));
        WriteKind(LibraryCatalogVisibilityKind.Preset, profile.Hidden.PresetIds.ToHashSet(StringComparer.Ordinal));
        WriteKind(LibraryCatalogVisibilityKind.Playlist, profile.Hidden.PlaylistIds.ToHashSet(StringComparer.Ordinal));

        void WriteKind(LibraryCatalogVisibilityKind kind, HashSet<string> hidden)
        {
            var table = VisibilityTable.Of(kind);
            var differing = new List<string>();
            using (var command = connection.CreateCommand())
            {
                command.Transaction = transaction;
                command.CommandText = $"SELECT {table.Key}, shows_in_new_profiles FROM {table.Table};";
                using var reader = command.ExecuteReader();
                while (reader.Read())
                {
                    var key = reader.GetString(0);
                    if (!hidden.Contains(key) != (reader.GetInt32(1) != 0))
                    {
                        differing.Add(key);
                    }
                }
            }

            foreach (var key in differing)
            {
                InsertDifferingProfile(connection, transaction, table, key, profile.Id);
            }
        }
    }

    private static void DeleteProfileVisibility(SqliteConnection connection, SqliteTransaction transaction, string profileId)
    {
        foreach (var kind in Enum.GetValues<LibraryCatalogVisibilityKind>())
        {
            LibraryCatalogStore.Execute(
                connection,
                transaction,
                $"DELETE FROM {VisibilityTable.Of(kind).Rows} WHERE profile_id = $profile;",
                ("$profile", profileId));
        }
    }

    /// <summary>Deletes the rows of the profiles that differ for one tag, category, preset, or playlist.</summary>
    private static void DeleteDifferingProfiles(
        SqliteConnection connection,
        SqliteTransaction transaction,
        LibraryCatalogVisibilityKind kind,
        string key)
    {
        var table = VisibilityTable.Of(kind);
        LibraryCatalogStore.Execute(
            connection,
            transaction,
            $"DELETE FROM {table.Rows} WHERE {table.RowsKey} = $key{table.Collate};",
            ("$key", key));
    }

    private static void InsertDifferingProfile(
        SqliteConnection connection,
        SqliteTransaction transaction,
        VisibilityTable table,
        string key,
        string profileId)
    {
        LibraryCatalogStore.Execute(
            connection,
            transaction,
            $"INSERT OR IGNORE INTO {table.Rows} ({table.RowsKey}, profile_id) VALUES ($key, $profile);",
            ("$key", key),
            ("$profile", profileId));
    }

    /// <summary>
    /// Where one kind's visibility is kept: its table and id, and the table of the rows the profiles that differ have.
    /// Category ids compare ignoring case.
    /// </summary>
    private sealed record VisibilityTable(string Table, string Key, string Rows, string RowsKey, string Collate)
    {
        private static readonly VisibilityTable Tags = new("tags", "id", "tag_differing_profiles", "tag_id", string.Empty);
        private static readonly VisibilityTable Categories = new("categories", "id", "category_differing_profiles", "category_id", " COLLATE NOCASE");
        private static readonly VisibilityTable Presets = new("presets", "id", "preset_differing_profiles", "preset_id", string.Empty);
        private static readonly VisibilityTable Playlists = new("playlists", "id", "playlist_differing_profiles", "playlist_id", string.Empty);

        public static VisibilityTable Of(LibraryCatalogVisibilityKind kind) => kind switch
        {
            LibraryCatalogVisibilityKind.Tag => Tags,
            LibraryCatalogVisibilityKind.Category => Categories,
            LibraryCatalogVisibilityKind.Preset => Presets,
            LibraryCatalogVisibilityKind.Playlist => Playlists,
            _ => throw new ArgumentOutOfRangeException(nameof(kind), kind, "Not a visibility kind.")
        };
    }

    public bool SetThumbnail(string itemId, string? revision, int? width, int? height)
    {
        if (string.IsNullOrWhiteSpace(itemId))
        {
            return false;
        }

        return Commit((connection, transaction) =>
            LibraryCatalogStore.Execute(
                connection,
                transaction,
                """
                UPDATE items
                SET thumbnail_revision = $revision,
                    thumbnail_width = $width,
                    thumbnail_height = $height
                WHERE id = $id;
                """,
                ("$id", itemId),
                ("$revision", (object?)revision ?? DBNull.Value),
                ("$width", width is > 0 ? width.Value : DBNull.Value),
                ("$height", height is > 0 ? height.Value : DBNull.Value)) > 0);
    }

    public static JsonObject ToItemJson(LibraryCatalogItem item) => ToItem(item);

    /// <summary>
    /// The items whose name sort key needs computing, each with the name it sorts by, its title or else its file's name:
    /// every item when the key version stored in the catalog is not <see cref="LibraryCatalogNameSortKey.Version"/>,
    /// otherwise those without a key.
    /// </summary>
    public CatalogNameSortKeyWork ReadNameSortKeyWork()
    {
        using var connection = LibraryCatalogStore.OpenWrite(_databasePath);
        using var transaction = connection.BeginTransaction(deferred: true);
        var stored = ScalarString(
            connection,
            transaction,
            "SELECT value FROM catalog_meta WHERE key = $key;",
            ("$key", LibraryCatalogStore.NameSortKeyVersionKey));
        var versionChanged = !string.Equals(
            stored,
            LibraryCatalogNameSortKey.Version.ToString(CultureInfo.InvariantCulture),
            StringComparison.Ordinal);
        using var command = connection.CreateCommand();
        command.CommandText = versionChanged
            ? "SELECT id, COALESCE(title, file_name) FROM items ORDER BY position;"
            : "SELECT id, COALESCE(title, file_name) FROM items WHERE name_sort_key IS NULL ORDER BY position;";
        var items = new List<CatalogNameSortKeyItem>();
        using (var reader = command.ExecuteReader())
        {
            while (reader.Read())
            {
                items.Add(new CatalogNameSortKeyItem(reader.GetString(0), reader.GetString(1)));
            }
        }

        transaction.Commit();
        return new CatalogNameSortKeyWork { Items = items, VersionChanged = versionChanged };
    }

    /// <summary>
    /// Writes each item's name sort key, skipping an item renamed or retitled since it was read and a key that is
    /// already right. Returns how many keys changed.
    /// </summary>
    public int WriteNameSortKeys(IReadOnlyList<CatalogNameSortKeyItem> items)
    {
        ArgumentNullException.ThrowIfNull(items);
        var written = 0;
        Commit((connection, transaction) =>
        {
            written = 0;
            using var command = connection.CreateCommand();
            command.Transaction = transaction;
            command.CommandText = """
                UPDATE items
                SET name_sort_key = $key
                WHERE id = $id
                  AND COALESCE(title, file_name) = $name
                  AND (name_sort_key IS NULL OR name_sort_key != $key);
                """;
            var key = command.Parameters.Add("$key", SqliteType.Blob);
            var id = command.Parameters.Add("$id", SqliteType.Text);
            var name = command.Parameters.Add("$name", SqliteType.Text);
            foreach (var item in items)
            {
                key.Value = LibraryCatalogNameSortKey.Compute(item.Name);
                id.Value = item.Id;
                name.Value = item.Name;
                written += command.ExecuteNonQuery();
            }

            return written > 0;
        });
        return written;
    }

    /// <summary>Records that every stored name sort key is at <see cref="LibraryCatalogNameSortKey.Version"/>.</summary>
    public bool SetNameSortKeyVersion()
    {
        return Commit((connection, transaction) =>
            LibraryCatalogStore.Execute(
                connection,
                transaction,
                "INSERT OR REPLACE INTO catalog_meta (key, value) VALUES ($key, $value);",
                ("$key", LibraryCatalogStore.NameSortKeyVersionKey),
                ("$value", LibraryCatalogNameSortKey.Version.ToString(CultureInfo.InvariantCulture))) > 0);
    }

    public void RunInTransaction(Action work)
    {
        ArgumentNullException.ThrowIfNull(work);
        if (_writeScope.Value != null)
        {
            work();
            return;
        }

        var committed = false;
        using (var connection = LibraryCatalogStore.OpenWrite(_databasePath))
        using (var transaction = connection.BeginTransaction())
        {
            var scope = new WriteScope(connection, transaction);
            _writeScope.Value = scope;
            try
            {
                work();
                if (!scope.Changed)
                {
                    transaction.Rollback();
                    return;
                }

                LibraryCatalogStore.Execute(
                    connection,
                    transaction,
                    """
                    UPDATE catalog_meta
                    SET value = CAST((CAST(value AS INTEGER) + 1) AS TEXT)
                    WHERE key = 'revision';
                    """);
                transaction.Commit();
                committed = true;
            }
            catch
            {
                transaction.Rollback();
                throw;
            }
            finally
            {
                _writeScope.Value = null;
            }
        }

        if (committed)
        {
            NotifySuccessfulWrite();
        }
    }

    public bool InsertSource(
        string id,
        string rootPath,
        string? displayName,
        bool isEnabled,
        string mediaTypes = SourceMediaTypes.All,
        string contents = SourceContents.Any)
    {
        if (string.IsNullOrWhiteSpace(id) || string.IsNullOrWhiteSpace(rootPath))
        {
            return false;
        }

        return Commit((connection, transaction) =>
        {
            var position = NextPosition(connection, transaction, "sources");
            return LibraryCatalogStore.Execute(
                connection,
                transaction,
                """
                INSERT INTO sources (id, position, root_path, root_path_fold, display_name, is_enabled, media_types, contents)
                VALUES ($id, $position, $root, $fold, $display, $enabled, $mediaTypes, $contents);
                """,
                ("$id", id),
                ("$position", position),
                ("$root", rootPath),
                ("$fold", LibraryCatalogStore.Fold(rootPath)),
                ("$display", (object?)displayName ?? DBNull.Value),
                ("$enabled", isEnabled ? 1 : 0),
                ("$mediaTypes", mediaTypes),
                ("$contents", contents)) > 0;
        });
    }

    /// <summary>Sets a source's stored name, null for none, its media types, and its contents in one write.</summary>
    public bool UpdateSource(string id, string? displayName, string mediaTypes, string contents)
    {
        return Commit((connection, transaction) =>
            LibraryCatalogStore.Execute(
                connection,
                transaction,
                "UPDATE sources SET display_name = $display, media_types = $mediaTypes, contents = $contents WHERE id = $id;",
                ("$id", id),
                ("$display", (object?)displayName ?? DBNull.Value),
                ("$mediaTypes", mediaTypes),
                ("$contents", contents)) > 0);
    }

    /// <summary>
    /// Moves a source to a new folder, its files having moved there: sets its stored name, null for none, its media
    /// types, and its contents, and points it and its items at the folder (<see cref="LibraryCatalogStore.MoveSourceRoot"/>),
    /// in one write. Its items keep their ids and relative paths, and everything held by id. Answers the source's item
    /// count, or null when it's gone.
    /// </summary>
    public int? MoveSource(string id, string newRoot, string? displayName, string mediaTypes, string contents)
    {
        int? moved = null;
        Commit((connection, transaction) =>
        {
            moved = null;
            if (LibraryCatalogStore.Execute(
                connection,
                transaction,
                "UPDATE sources SET display_name = $display, media_types = $mediaTypes, contents = $contents WHERE id = $id;",
                ("$id", id),
                ("$display", (object?)displayName ?? DBNull.Value),
                ("$mediaTypes", mediaTypes),
                ("$contents", contents)) == 0)
            {
                return false;
            }

            moved = LibraryCatalogStore.MoveSourceRoot(connection, transaction, id, newRoot);
            return true;
        });
        return moved;
    }

    /// <summary>
    /// Up to <paramref name="count"/> of a source's items' relative paths, spread evenly through them in path order, so a
    /// sample takes in the source's folders rather than its first one.
    /// </summary>
    public IReadOnlyList<string> ReadSourceSample(string sourceId, int count)
    {
        using var connection = LibraryCatalogStore.OpenWrite(_databasePath);
        using var command = connection.CreateCommand();
        command.CommandText = "SELECT relative_path FROM items WHERE source_id = $source COLLATE NOCASE ORDER BY relative_path_fold;";
        command.Parameters.AddWithValue("$source", sourceId);
        var paths = new List<string>();
        using (var reader = command.ExecuteReader())
        {
            while (reader.Read())
            {
                paths.Add(reader.GetString(0));
            }
        }

        return paths.Count <= count
            ? paths
            : Enumerable.Range(0, count).Select(index => paths[(int)((long)index * paths.Count / count)]).ToList();
    }

    public bool SetSourceEnabled(string id, bool isEnabled)
    {
        return Commit((connection, transaction) =>
            LibraryCatalogStore.Execute(
                connection,
                transaction,
                "UPDATE sources SET is_enabled = $enabled WHERE id = $id;",
                ("$id", id),
                ("$enabled", isEnabled ? 1 : 0)) > 0);
    }

    public bool InsertItem(LibraryCatalogItem item) => InsertItem(item, requireSource: false);

    /// <summary>
    /// Inserts an item a refresh found, only while its source is still in the catalog, checked in the same statement, so
    /// a source removed while the refresh runs gets no item back. False when it inserted nothing.
    /// </summary>
    public bool InsertDiscoveredItem(LibraryCatalogItem item) => InsertItem(item, requireSource: true);

    private bool InsertItem(LibraryCatalogItem item, bool requireSource)
    {
        if (string.IsNullOrWhiteSpace(item.Id) || string.IsNullOrWhiteSpace(item.FullPath))
        {
            return false;
        }

        return Commit((connection, transaction) =>
        {
            var position = NextPosition(connection, transaction, "items");
            var inserted = LibraryCatalogStore.Execute(
                connection,
                transaction,
                """
                INSERT INTO items (
                    id, position, source_id, full_path, full_path_fold, relative_path, relative_path_fold,
                    file_name, file_name_fold, duration_ticks, has_audio, integrated_loudness, peak_db,
                    is_favorite, is_blacklisted, play_count, last_played_utc, media_type, fingerprint,
                    fingerprint_algorithm, fingerprint_version, file_size_bytes, last_write_time_utc,
                    fingerprint_last_utc, fingerprint_status, loudness_error,
                    thumbnail_revision, thumbnail_width, thumbnail_height, name_sort_key, rating, date_added_utc,
                    title, title_fold, release_date)
                """ + (requireSource
                    ? """
                      SELECT
                          $id, $position, $source, $full, $fullFold, $relative, $relativeFold,
                          $file, $fileFold, $duration, $audio, $loudness, $peak,
                          $favorite, $blacklisted, $plays, $played, $media, $fingerprint,
                          $algorithm, $fpVersion, $size, $write, $fpLast, $fpStatus, $loudnessError,
                          $thumbRevision, $thumbWidth, $thumbHeight, $nameKey, $rating, $added,
                          $title, $titleFold, $releaseDate
                      WHERE EXISTS (SELECT 1 FROM sources WHERE id = $source COLLATE NOCASE);
                      """
                    : """
                      VALUES (
                          $id, $position, $source, $full, $fullFold, $relative, $relativeFold,
                          $file, $fileFold, $duration, $audio, $loudness, $peak,
                          $favorite, $blacklisted, $plays, $played, $media, $fingerprint,
                          $algorithm, $fpVersion, $size, $write, $fpLast, $fpStatus, $loudnessError,
                          $thumbRevision, $thumbWidth, $thumbHeight, $nameKey, $rating, $added,
                          $title, $titleFold, $releaseDate);
                      """),
                ("$id", item.Id),
                ("$position", position),
                ("$source", item.SourceId),
                ("$full", item.FullPath),
                ("$fullFold", LibraryCatalogStore.Fold(item.FullPath)),
                ("$relative", item.RelativePath),
                ("$relativeFold", LibraryCatalogStore.Fold(item.RelativePath)),
                ("$file", item.FileName),
                ("$fileFold", LibraryCatalogStore.Fold(item.FileName)),
                ("$duration", (object?)item.DurationTicks ?? DBNull.Value),
                ("$audio", item.HasAudio switch { true => 1, false => 0, _ => DBNull.Value }),
                ("$loudness", (object?)item.IntegratedLoudness ?? DBNull.Value),
                ("$peak", (object?)item.PeakDb ?? DBNull.Value),
                ("$favorite", item.IsFavorite ? 1 : 0),
                ("$blacklisted", item.IsBlacklisted ? 1 : 0),
                ("$plays", item.PlayCount),
                ("$played", item.LastPlayedUtc is null ? DBNull.Value : item.LastPlayedUtc.Value.ToUniversalTime().Ticks),
                ("$media", item.MediaType),
                ("$fingerprint", (object?)item.Fingerprint ?? DBNull.Value),
                ("$algorithm", string.IsNullOrWhiteSpace(item.FingerprintAlgorithm) ? "SHA-256" : item.FingerprintAlgorithm),
                ("$fpVersion", item.FingerprintVersion <= 0 ? 1 : item.FingerprintVersion),
                ("$size", (object?)item.FileSizeBytes ?? DBNull.Value),
                ("$write", item.LastWriteTimeUtc is null ? DBNull.Value : item.LastWriteTimeUtc.Value.ToUniversalTime().Ticks),
                ("$fpLast", item.FingerprintLastUtc is null ? DBNull.Value : item.FingerprintLastUtc.Value.ToUniversalTime().Ticks),
                ("$fpStatus", (object?)item.FingerprintStatus ?? DBNull.Value),
                ("$loudnessError", (object?)item.LoudnessError ?? DBNull.Value),
                ("$thumbRevision", (object?)item.ThumbnailRevision ?? DBNull.Value),
                ("$thumbWidth", (object?)item.ThumbnailWidth ?? DBNull.Value),
                ("$thumbHeight", (object?)item.ThumbnailHeight ?? DBNull.Value),
                ("$nameKey", LibraryCatalogNameSortKey.Compute(ItemMetadata.SortName(item.Metadata.Title, item.FileName))),
                ("$rating", (object?)item.RatingHalfStars ?? DBNull.Value),
                ("$added", item.DateAddedUtc is null ? DBNull.Value : item.DateAddedUtc.Value.ToUniversalTime().Ticks),
                ("$title", (object?)item.Metadata.Title ?? DBNull.Value),
                ("$titleFold", item.Metadata.Title is { } title ? LibraryCatalogStore.Fold(title) : DBNull.Value),
                ("$releaseDate", StoredReleaseDate(item.Metadata.ReleaseDate))) > 0;
            if (!inserted)
            {
                return false;
            }

            WriteItemTags(connection, transaction, item.Id, item.TagIds);
            return true;
        });
    }

    /// <summary>
    /// Points each item at the file a refresh matched it with, in one write: its source, path, and name, and that file's
    /// size and write time. An item with a title keeps its name sort key, which is the title's. Each move is saved only while its new source is still in the catalog, checked in the same
    /// statement, so a source removed while the refresh runs gets no item. Returns the ids of the items it moved.
    /// </summary>
    public IReadOnlySet<string> MoveItems(IReadOnlyList<CatalogItemMove> moves)
    {
        ArgumentNullException.ThrowIfNull(moves);
        var moved = new HashSet<string>(StringComparer.Ordinal);
        Commit((connection, transaction) =>
        {
            moved.Clear();
            foreach (var move in moves)
            {
                if (LibraryCatalogStore.Execute(
                    connection,
                    transaction,
                    """
                    UPDATE items
                    SET source_id = $source, full_path = $full, full_path_fold = $fullFold,
                        relative_path = $relative, relative_path_fold = $relativeFold,
                        file_name = $file, file_name_fold = $fileFold,
                        name_sort_key = CASE WHEN title IS NULL THEN $fileKey ELSE name_sort_key END,
                        file_size_bytes = $size, last_write_time_utc = $write
                    WHERE id = $id AND EXISTS (SELECT 1 FROM sources WHERE id = $source COLLATE NOCASE);
                    """,
                    ("$id", move.ItemId),
                    ("$source", move.SourceId),
                    ("$full", move.FullPath),
                    ("$fullFold", LibraryCatalogStore.Fold(move.FullPath)),
                    ("$relative", move.RelativePath),
                    ("$relativeFold", LibraryCatalogStore.Fold(move.RelativePath)),
                    ("$file", move.FileName),
                    ("$fileFold", LibraryCatalogStore.Fold(move.FileName)),
                    ("$fileKey", LibraryCatalogNameSortKey.Compute(move.FileName)),
                    ("$size", move.FileSizeBytes),
                    ("$write", move.LastWriteTimeUtc.ToUniversalTime().Ticks)) > 0)
                {
                    moved.Add(move.ItemId);
                }
            }

            return moved.Count > 0;
        });
        return moved;
    }

    public bool DeleteItem(string id)
    {
        return DeleteItems([id]).Count > 0;
    }

    /// <summary>
    /// Removes the named items, with what <see cref="DeleteItemRows"/> removes with them, in one write, and returns the ids
    /// of the items it removed. An id no item has is skipped.
    /// </summary>
    public IReadOnlyList<string> DeleteItems(IReadOnlyList<string> ids)
    {
        var requested = DistinctIds(ids);
        if (requested.Count == 0)
        {
            return [];
        }

        var removed = new List<string>();
        Commit((connection, transaction) =>
        {
            removed.Clear();
            var found = ReadItemRows(connection, transaction, requested, "id", reader => reader.GetString(0));
            removed.AddRange(requested.Where(found.ContainsKey));
            if (removed.Count == 0)
            {
                return false;
            }

            DeleteItemRows(connection, transaction, removed);
            return true;
        });
        return removed;
    }

    /// <summary>
    /// Removes the source with this id, its items with what <see cref="DeleteItemRows"/> removes with them, and its place
    /// in every profile's chosen sources, in one write; the files stay on disk. Null when no source has the id.
    /// </summary>
    public CatalogSourceRemoval? RemoveSource(string id)
    {
        CatalogSourceRemoval? removal = null;
        Commit((connection, transaction) =>
        {
            removal = null;
            if (LibraryCatalogStore.Execute(connection, transaction, "DELETE FROM sources WHERE id = $id;", ("$id", id)) == 0)
            {
                return false;
            }

            // Items and chosen lists match a source's id ignoring case, as a profile's sources and the refresh do; ids
            // are ASCII, which NOCASE folds.
            var itemIds = new List<string>();
            using (var command = connection.CreateCommand())
            {
                command.Transaction = transaction;
                command.CommandText = "SELECT id FROM items WHERE source_id = $id COLLATE NOCASE;";
                command.Parameters.AddWithValue("$id", id);
                using var reader = command.ExecuteReader();
                while (reader.Read())
                {
                    itemIds.Add(reader.GetString(0));
                }
            }

            DeleteItemRows(connection, transaction, itemIds);
            int profiles;
            using (var command = connection.CreateCommand())
            {
                command.Transaction = transaction;
                command.CommandText = "SELECT COUNT(DISTINCT profile_id) FROM profile_sources WHERE source_id = $id COLLATE NOCASE;";
                command.Parameters.AddWithValue("$id", id);
                profiles = Convert.ToInt32(command.ExecuteScalar(), CultureInfo.InvariantCulture);
            }

            LibraryCatalogStore.Execute(
                connection,
                transaction,
                "DELETE FROM profile_sources WHERE source_id = $id COLLATE NOCASE;",
                ("$id", id));
            removal = new CatalogSourceRemoval { RemovedItemIds = itemIds, ProfilesChanged = profiles };
            return true;
        });
        return removal;
    }

    /// <summary>
    /// Deletes the items with these ids, which are distinct, with their tags, every profile's picks of them, where each
    /// was left, their plays in the playback history, and their entries in every playlist, whose other entries keep their
    /// order.
    /// </summary>
    private static void DeleteItemRows(SqliteConnection connection, SqliteTransaction transaction, IReadOnlyList<string> ids)
    {
        ForEachIdChunk(connection, transaction, ids, "DELETE FROM item_tags WHERE item_id IN ({0});", command => command.ExecuteNonQuery());
        ForEachIdChunk(connection, transaction, ids, "DELETE FROM resume_positions WHERE item_id IN ({0});", command => command.ExecuteNonQuery());
        ForEachIdChunk(connection, transaction, ids, "DELETE FROM playback_history WHERE item_id IN ({0});", command => command.ExecuteNonQuery());
        ForEachIdChunk(connection, transaction, ids, "DELETE FROM playlist_items WHERE item_id IN ({0});", command => command.ExecuteNonQuery());
        // Naming the profiles too finds the picks by their key.
        ForEachIdChunk(
            connection,
            transaction,
            ids,
            "DELETE FROM profile_picks WHERE profile_id IN (SELECT id FROM profiles) AND item_id IN ({0});",
            command => command.ExecuteNonQuery());
        ForEachIdChunk(connection, transaction, ids, "DELETE FROM items WHERE id IN ({0});", command => command.ExecuteNonQuery());
    }

    /// <summary>
    /// Sets or clears <paramref name="flag"/> on every named item in one write. Setting favorite clears blacklist, and
    /// setting blacklist clears favorite. Returns each named item in the library, in request order, with its favorite
    /// and blacklist before and after. An id no item has is skipped.
    /// </summary>
    public IReadOnlyList<CatalogItemFlagChange> SetItemsFlag(IReadOnlyList<string> identifiers, CatalogItemFlag flag, bool value)
    {
        var ids = DistinctIds(identifiers);
        if (ids.Count == 0)
        {
            return [];
        }

        var changes = new List<CatalogItemFlagChange>();
        Commit((connection, transaction) =>
        {
            changes.Clear();
            var rows = ReadItemRows(connection, transaction, ids, "id, full_path, is_favorite, is_blacklisted, source_id, title", reader =>
                (FullPath: reader.GetString(1), IsFavorite: reader.GetInt32(2) != 0, IsBlacklisted: reader.GetInt32(3) != 0, SourceId: reader.GetString(4),
                    Title: reader.IsDBNull(5) ? null : reader.GetString(5)));
            using var update = connection.CreateCommand();
            update.Transaction = transaction;
            update.CommandText = "UPDATE items SET is_favorite = $favorite, is_blacklisted = $blacklisted WHERE id = $id;";
            var idParameter = update.Parameters.Add("$id", SqliteType.Text);
            var favoriteParameter = update.Parameters.Add("$favorite", SqliteType.Integer);
            var blacklistedParameter = update.Parameters.Add("$blacklisted", SqliteType.Integer);
            var changed = false;
            foreach (var id in ids)
            {
                if (!rows.TryGetValue(id, out var before))
                {
                    continue;
                }

                var isFavorite = flag == CatalogItemFlag.Favorite ? value : before.IsFavorite && !value;
                var isBlacklisted = flag == CatalogItemFlag.Blacklist ? value : before.IsBlacklisted && !value;
                var change = new CatalogItemFlagChange
                {
                    Id = id,
                    FullPath = before.FullPath,
                    SourceId = before.SourceId,
                    Title = before.Title,
                    IsFavorite = isFavorite,
                    IsBlacklisted = isBlacklisted,
                    PreviousIsFavorite = before.IsFavorite,
                    PreviousIsBlacklisted = before.IsBlacklisted
                };
                changes.Add(change);
                if (!change.Changed)
                {
                    continue;
                }

                idParameter.Value = id;
                favoriteParameter.Value = isFavorite ? 1 : 0;
                blacklistedParameter.Value = isBlacklisted ? 1 : 0;
                changed |= update.ExecuteNonQuery() > 0;
            }

            return changed;
        });
        return changes;
    }

    /// <summary>
    /// Sets one rating in half stars on every named item in one write, or clears it with null. A rating is independent
    /// of favorite and blacklist, so neither changes. Returns each named item in the library, in request order, with
    /// its rating before and after. An id no item has is skipped.
    /// </summary>
    public IReadOnlyList<CatalogItemRatingChange> SetItemsRating(IReadOnlyList<string> identifiers, int? halfStars)
    {
        if (halfStars is int stored && !ItemRating.IsStoredValue(stored))
        {
            throw new ArgumentOutOfRangeException(nameof(halfStars), halfStars, "A rating is 1 to 10 half stars, or null for none.");
        }

        var ids = DistinctIds(identifiers);
        if (ids.Count == 0)
        {
            return [];
        }

        var changes = new List<CatalogItemRatingChange>();
        Commit((connection, transaction) =>
        {
            changes.Clear();
            var rows = ReadItemRows(connection, transaction, ids, "id, full_path, rating, source_id, title", reader =>
                (FullPath: reader.GetString(1), RatingHalfStars: reader.IsDBNull(2) ? (int?)null : reader.GetInt32(2), SourceId: reader.GetString(3),
                    Title: reader.IsDBNull(4) ? null : reader.GetString(4)));
            using var update = connection.CreateCommand();
            update.Transaction = transaction;
            update.CommandText = "UPDATE items SET rating = $rating WHERE id = $id;";
            var idParameter = update.Parameters.Add("$id", SqliteType.Text);
            update.Parameters.AddWithValue("$rating", (object?)halfStars ?? DBNull.Value);
            var changed = false;
            foreach (var id in ids)
            {
                if (!rows.TryGetValue(id, out var before))
                {
                    continue;
                }

                var change = new CatalogItemRatingChange
                {
                    Id = id,
                    FullPath = before.FullPath,
                    SourceId = before.SourceId,
                    Title = before.Title,
                    RatingHalfStars = halfStars,
                    PreviousRatingHalfStars = before.RatingHalfStars
                };
                changes.Add(change);
                if (!change.Changed)
                {
                    continue;
                }

                idParameter.Value = id;
                changed |= update.ExecuteNonQuery() > 0;
            }

            return changed;
        });
        return changes;
    }

    /// <summary>
    /// Changes the metadata of every named item in one write, as <paramref name="update"/> says: each field it names is
    /// set, or cleared with null or blank, and every other field keeps its value. A title changes the item's name sort
    /// key to the title's, and clearing it goes back to the file's name. The media files are never touched. Returns each
    /// named item in the library, in request order, with its metadata before and after. An id no item has is skipped.
    /// </summary>
    public IReadOnlyList<CatalogItemMetadataChange> SetItemsMetadata(IReadOnlyList<string> identifiers, ItemMetadataUpdate update)
    {
        ArgumentNullException.ThrowIfNull(update);
        var ids = DistinctIds(identifiers);
        if (ids.Count == 0)
        {
            return [];
        }

        var changes = new List<CatalogItemMetadataChange>();
        Commit((connection, transaction) =>
        {
            changes.Clear();
            var rows = ReadItemRows(
                connection,
                transaction,
                ids,
                "id, full_path, source_id, file_name, title, release_date",
                reader => (FullPath: reader.GetString(1), SourceId: reader.GetString(2), FileName: reader.GetString(3), Metadata: ReadMetadata(reader, 4)));
            using var write = new MetadataRowWriter(connection, transaction);
            var changed = false;
            foreach (var itemId in ids)
            {
                if (!rows.TryGetValue(itemId, out var before))
                {
                    continue;
                }

                var after = update.ApplyTo(before.Metadata);
                var change = new CatalogItemMetadataChange
                {
                    Id = itemId,
                    FullPath = before.FullPath,
                    SourceId = before.SourceId,
                    Metadata = after,
                    PreviousMetadata = before.Metadata
                };
                changes.Add(change);
                if (!change.Changed)
                {
                    continue;
                }

                changed |= write.Write(itemId, after, before.FileName);
            }

            return changed;
        });
        return changes;
    }

    /// <summary>
    /// Writes items' metadata, with the title's fold and the name sort key that follow the title, through one statement
    /// prepared for the write and run with each item's values.
    /// </summary>
    private sealed class MetadataRowWriter : IDisposable
    {
        private readonly SqliteCommand _write;
        private readonly SqliteParameter _id;
        private readonly SqliteParameter _title;
        private readonly SqliteParameter _titleFold;
        private readonly SqliteParameter _releaseDate;
        private readonly SqliteParameter _nameKey;

        public MetadataRowWriter(SqliteConnection connection, SqliteTransaction transaction)
        {
            _write = connection.CreateCommand();
            _write.Transaction = transaction;
            _write.CommandText = """
                UPDATE items
                SET title = $title, title_fold = $titleFold, release_date = $releaseDate, name_sort_key = $nameKey
                WHERE id = $id;
                """;
            _id = _write.Parameters.Add("$id", SqliteType.Text);
            _title = _write.Parameters.Add("$title", SqliteType.Text);
            _titleFold = _write.Parameters.Add("$titleFold", SqliteType.Text);
            _releaseDate = _write.Parameters.Add("$releaseDate", SqliteType.Text);
            _nameKey = _write.Parameters.Add("$nameKey", SqliteType.Blob);
        }

        /// <summary>Sets the item's metadata to <paramref name="metadata"/>, and returns whether the item is in the catalog.</summary>
        public bool Write(string itemId, ItemMetadata metadata, string fileName)
        {
            _id.Value = itemId;
            _title.Value = (object?)metadata.Title ?? DBNull.Value;
            _titleFold.Value = metadata.Title is { } text ? LibraryCatalogStore.Fold(text) : DBNull.Value;
            _releaseDate.Value = StoredReleaseDate(metadata.ReleaseDate);
            _nameKey.Value = LibraryCatalogNameSortKey.Compute(ItemMetadata.SortName(metadata.Title, fileName));
            return _write.ExecuteNonQuery() > 0;
        }

        public void Dispose() => _write.Dispose();
    }

    /// <summary>
    /// Each video in an enabled source of movies, with its full path, what its metadata was last fetched from TMDB for, and
    /// the poster path that fetch found, in the library's order, for TMDB's fetch to tell its movies, which of them to
    /// fetch, and which posters to keep. With <paramref name="itemIds"/>, only those of the named items; an id no item has
    /// is skipped.
    /// </summary>
    public IReadOnlyList<CatalogTmdbItem> ReadTmdbItems(IReadOnlyCollection<string>? itemIds = null)
    {
        const string Columns = "position, id, full_path, tmdb_id, tmdb_edition, tmdb_fetched_utc, tmdb_poster_path";
        const string Where = $"{IsVideoSql} AND {InMovieSourceSql}";
        var rows = new List<(int Position, CatalogTmdbItem Item)>();
        void ReadRows(SqliteCommand command)
        {
            using var reader = command.ExecuteReader();
            while (reader.Read())
            {
                rows.Add((reader.GetInt32(0), new CatalogTmdbItem
                {
                    Id = reader.GetString(1),
                    FullPath = reader.GetString(2),
                    TmdbId = reader.IsDBNull(3) ? null : reader.GetInt32(3),
                    TmdbEdition = reader.IsDBNull(4) ? null : reader.GetString(4),
                    TmdbFetchedUtc = LibraryCatalogStore.ReadUtc(reader, 5),
                    TmdbPosterPath = reader.IsDBNull(6) ? null : reader.GetString(6)
                }));
            }
        }

        using var connection = LibraryCatalogStore.OpenWrite(_databasePath);
        if (itemIds == null)
        {
            using var command = connection.CreateCommand();
            command.CommandText = $"SELECT {Columns} FROM items WHERE {Where};";
            ReadRows(command);
        }
        else
        {
            ForEachIdChunk(connection, null, DistinctIds(itemIds), $"SELECT {Columns} FROM items WHERE id IN ({{0}}) AND {Where};", ReadRows);
        }

        return rows.OrderBy(row => row.Position).Select(row => row.Item).ToList();
    }

    /// <summary>
    /// Writes what TMDB's fetch found for a movie, in one transaction: its metadata, with the title's fold and the name
    /// sort key; its tags in each of the movie's tag categories, which replace the ones it had there, in the order given,
    /// and leave its tags in other categories alone; and what it was fetched for, at <paramref name="fetchedUtc"/>.
    /// <para>
    /// Each category is found by its name, ignoring case, the first in the categories' order when several are, and one
    /// that isn't is added after the other categories, when there's a name to put in it. Each name, given trimmed, is the
    /// tag of that name in its category, ignoring case, or else a new tag there, even when another category has a tag of
    /// that name, so a name given twice is one tag.
    /// What it adds shows in every profile, with an id from <paramref name="newId"/>. Returns what changed, or null,
    /// writing nothing, when the item isn't in the catalog.
    /// </para>
    /// </summary>
    public CatalogTmdbMovieChange? WriteTmdbMovie(string itemId, CatalogTmdbMovie movie, DateTime fetchedUtc, Func<string> newId)
    {
        ArgumentNullException.ThrowIfNull(movie);
        ArgumentNullException.ThrowIfNull(newId);
        CatalogTmdbMovieChange? change = null;
        Commit((connection, transaction) =>
        {
            change = null;
            var rows = ReadItemRows(
                connection,
                transaction,
                [itemId.Trim()],
                "id, full_path, source_id, file_name, title, release_date",
                reader => (Id: reader.GetString(0), FullPath: reader.GetString(1), SourceId: reader.GetString(2), FileName: reader.GetString(3), Metadata: ReadMetadata(reader, 4)));
            if (rows.Count == 0)
            {
                return false;
            }

            var item = rows.Values.Single();
            var created = false;
            var categories = ReadCategoryOrder(connection, transaction);
            var categoryIds = new List<string>();
            var tagIds = new List<string>();
            foreach (var group in movie.Tags)
            {
                var names = group.Names;
                var categoryId = categories.FirstOrDefault(category => TagNameFold.Fold(category.Name) == TagNameFold.Fold(group.Category))?.Id;
                if (categoryId == null)
                {
                    if (names.Count == 0)
                    {
                        continue;
                    }

                    categoryId = newId();
                    InsertCategoryAfterTheOthers(connection, transaction, categoryId, group.Category);
                    categories.Add(new LibraryCatalogCategory { Id = categoryId, Name = group.Category });
                    created = true;
                }

                categoryIds.Add(categoryId);
                foreach (var name in names)
                {
                    var fold = TagNameFold.Fold(name);
                    var tagId = ScalarString(
                        connection,
                        transaction,
                        "SELECT id FROM tags WHERE name_fold = $fold AND category_id = $category COLLATE NOCASE LIMIT 1;",
                        ("$fold", fold),
                        ("$category", categoryId));
                    if (tagId == null)
                    {
                        tagId = newId();
                        InsertTag(connection, transaction, tagId, name, fold, categoryId);
                        created = true;
                    }

                    tagIds.Add(tagId);
                }
            }

            var held = ReadItemTagsIn(connection, transaction, item.Id, categoryIds);
            var removed = held.Where(tagId => !tagIds.Contains(tagId, StringComparer.Ordinal)).ToList();
            var added = new List<string>();
            using (var writer = new ItemTagWriter(connection, transaction))
            {
                foreach (var tagId in removed)
                {
                    writer.RemoveTag(item.Id, tagId);
                }

                foreach (var tagId in tagIds)
                {
                    if (writer.AddTagIfMissing(item.Id, tagId))
                    {
                        added.Add(tagId);
                    }
                }
            }

            var metadata = movie.Metadata;
            if (metadata != item.Metadata)
            {
                using var write = new MetadataRowWriter(connection, transaction);
                write.Write(item.Id, metadata, item.FileName);
            }

            LibraryCatalogStore.Execute(
                connection,
                transaction,
                """
                UPDATE items
                SET tmdb_id = $tmdbId, tmdb_edition = $edition, tmdb_fetched_utc = $fetched, tmdb_poster_path = $poster
                WHERE id = $id;
                """,
                ("$id", item.Id),
                ("$tmdbId", movie.TmdbId),
                ("$edition", (object?)movie.Edition ?? DBNull.Value),
                ("$fetched", fetchedUtc.ToUniversalTime().Ticks),
                ("$poster", (object?)movie.PosterPath ?? DBNull.Value));
            change = new CatalogTmdbMovieChange
            {
                Metadata = new CatalogItemMetadataChange
                {
                    Id = item.Id,
                    FullPath = item.FullPath,
                    SourceId = item.SourceId,
                    Metadata = metadata,
                    PreviousMetadata = item.Metadata
                },
                AddedTagIds = added,
                RemovedTagIds = removed,
                CreatedTagsOrCategories = created
            };
            return true;
        });
        return change;
    }

    /// <summary>Every category, in the categories' order: by sort order, then as they were added.</summary>
    private static List<LibraryCatalogCategory> ReadCategoryOrder(SqliteConnection connection, SqliteTransaction transaction)
    {
        using var command = connection.CreateCommand();
        command.Transaction = transaction;
        command.CommandText = "SELECT id, name, sort_order FROM categories ORDER BY sort_order, position;";
        using var reader = command.ExecuteReader();
        var categories = new List<LibraryCatalogCategory>();
        while (reader.Read())
        {
            categories.Add(new LibraryCatalogCategory { Id = reader.GetString(0), Name = reader.GetString(1), SortOrder = reader.GetInt32(2) });
        }

        return categories;
    }

    /// <summary>Adds a category, shown in every profile, after every other category but Uncategorized, which stays last.</summary>
    private static void InsertCategoryAfterTheOthers(SqliteConnection connection, SqliteTransaction transaction, string id, string name)
    {
        var last = ScalarInt(
            connection,
            transaction,
            "SELECT MAX(sort_order) FROM categories WHERE id != $uncategorized COLLATE NOCASE;",
            ("$uncategorized", LibraryCatalogStore.UncategorizedCategoryId));
        LibraryCatalogStore.Execute(
            connection,
            transaction,
            "INSERT INTO categories (id, position, name, sort_order) VALUES ($id, $position, $name, $sort);",
            ("$id", id),
            ("$position", NextPosition(connection, transaction, "categories")),
            ("$name", name),
            ("$sort", last is { } sortOrder ? sortOrder + 1 : 0));
    }

    /// <summary>The ids of the item's tags in the named categories, as they're held.</summary>
    private static List<string> ReadItemTagsIn(SqliteConnection connection, SqliteTransaction transaction, string itemId, IReadOnlyList<string> categoryIds)
    {
        var tagIds = new List<string>();
        if (categoryIds.Count == 0)
        {
            return tagIds;
        }

        using var command = connection.CreateCommand();
        command.Transaction = transaction;
        var parameters = categoryIds.Select((categoryId, index) =>
        {
            var name = "$c" + index.ToString(CultureInfo.InvariantCulture);
            command.Parameters.AddWithValue(name, categoryId);
            return name;
        }).ToList();
        command.Parameters.AddWithValue("$item", itemId);
        command.CommandText = $"""
            SELECT item_tags.tag_id
            FROM item_tags
            JOIN tags ON tags.id = item_tags.tag_id
            WHERE item_tags.item_id = $item AND tags.category_id COLLATE NOCASE IN ({string.Join(", ", parameters)})
            ORDER BY item_tags.position;
            """;
        using var reader = command.ExecuteReader();
        while (reader.Read())
        {
            tagIds.Add(reader.GetString(0));
        }

        return tagIds;
    }

    /// <summary>
    /// Records one play of the item with this id at <paramref name="playedUtc"/>, a UTC time, in one write: one more play,
    /// saturating at <see cref="int.MaxValue"/>, and its row in the playback history. Last played moves to the play's time
    /// only when that's later than the one kept, so plays brought over from another server can arrive in any order. Null
    /// when no item has the id.
    /// </summary>
    public CatalogItemState? RecordPlayback(string identifier, DateTime playedUtc)
    {
        if (string.IsNullOrWhiteSpace(identifier))
        {
            return null;
        }

        CatalogItemState? recorded = null;
        var committed = Commit((connection, transaction) =>
        {
            var current = ReadItemState(connection, transaction, identifier);
            if (current == null)
            {
                return false;
            }

            var id = current.Id;
            var nextPlayCount = current.PlayCount;
            if (nextPlayCount < int.MaxValue)
            {
                nextPlayCount++;
            }

            var previousLastPlayedUtc = current.LastPlayedUtc;
            var lastPlayedUtc = previousLastPlayedUtc is { } kept && kept > playedUtc ? kept : playedUtc;
            var updated = LibraryCatalogStore.Execute(
                connection,
                transaction,
                "UPDATE items SET play_count = $plays, last_played_utc = $played WHERE id = $id;",
                ("$id", id),
                ("$plays", nextPlayCount),
                ("$played", lastPlayedUtc.Ticks)) > 0;
            if (!updated)
            {
                return false;
            }

            LibraryCatalogStore.Execute(
                connection,
                transaction,
                "INSERT INTO playback_history (item_id, played_utc) VALUES ($id, $played);",
                ("$id", id),
                ("$played", playedUtc.Ticks));
            recorded = new CatalogItemState
            {
                Id = current.Id,
                FullPath = current.FullPath,
                IsFavorite = current.IsFavorite,
                IsBlacklisted = current.IsBlacklisted,
                PlayCount = nextPlayCount,
                LastPlayedUtc = lastPlayedUtc,
                PreviousLastPlayedUtc = previousLastPlayedUtc,
                RatingHalfStars = current.RatingHalfStars
            };
            return true;
        });
        return committed ? recorded : null;
    }

    /// <summary>
    /// Clears the playback stats of the named items only, their plays in the playback history with them, and answers how
    /// many of them are in the library and how many had stats to clear. No ids clears nothing.
    /// </summary>
    public CatalogPlaybackStatsClear ClearPlaybackStats(IReadOnlyCollection<string> itemIds)
    {
        var requested = DistinctIds(itemIds);
        if (requested.Count == 0)
        {
            return default;
        }

        var count = 0;
        var cleared = 0;
        Commit((connection, transaction) =>
        {
            count = CountItems(connection, transaction, requested);
            cleared = 0;
            ForEachIdChunk(
                connection,
                transaction,
                requested,
                $"UPDATE items SET play_count = 0, last_played_utc = NULL WHERE id IN ({{0}}) AND {HasPlaybackStatsSql};",
                command => cleared += command.ExecuteNonQuery());
            // Every recorded play raises its item's count, so an item with no stats to clear has no plays here either.
            ForEachIdChunk(connection, transaction, requested, "DELETE FROM playback_history WHERE item_id IN ({0});", command => command.ExecuteNonQuery());
            return cleared > 0;
        });
        return new CatalogPlaybackStatsClear(count, cleared);
    }

    /// <summary>
    /// Clears every item's playback stats and the whole playback history, and answers how many items there are and how
    /// many had stats to clear.
    /// </summary>
    public CatalogPlaybackStatsClear ClearAllPlaybackStats()
    {
        var count = 0;
        var cleared = 0;
        Commit((connection, transaction) =>
        {
            count = LibraryCatalogStore.ExecuteScalarInt(connection, "SELECT COUNT(*) FROM items;", transaction);
            cleared = LibraryCatalogStore.Execute(
                connection,
                transaction,
                $"UPDATE items SET play_count = 0, last_played_utc = NULL WHERE {HasPlaybackStatsSql};");
            LibraryCatalogStore.Execute(connection, transaction, "DELETE FROM playback_history;");
            return cleared > 0;
        });
        return new CatalogPlaybackStatsClear(count, cleared);
    }

    /// <summary>
    /// Saves where the video with this id was left, replacing the place it had, with the player's duration and when it was
    /// saved. False when no video has the id, as for a photo, which keeps no place.
    /// </summary>
    public bool SaveResumePosition(string itemId, TimeSpan position, TimeSpan duration, DateTime savedUtc)
    {
        if (string.IsNullOrWhiteSpace(itemId))
        {
            return false;
        }

        // The SELECT's WHERE keeps SQLite from reading ON CONFLICT as a join (https://www.sqlite.org/lang_upsert.html).
        return Commit((connection, transaction) => LibraryCatalogStore.Execute(
            connection,
            transaction,
            """
            INSERT INTO resume_positions (item_id, position_ticks, duration_ticks, saved_utc)
            SELECT id, $position, $duration, $saved FROM items WHERE id = $id AND media_type = $video
            ON CONFLICT (item_id) DO UPDATE SET
                position_ticks = excluded.position_ticks,
                duration_ticks = excluded.duration_ticks,
                saved_utc = excluded.saved_utc;
            """,
            ("$id", itemId.Trim()),
            ("$position", position.Ticks),
            ("$duration", duration.Ticks),
            ("$saved", savedUtc.ToUniversalTime().Ticks),
            ("$video", (int)MediaTypeValue.Video)) > 0);
    }

    /// <summary>Clears where the video with this id was left. False when it had no place saved.</summary>
    public bool ClearResumePosition(string itemId)
    {
        if (string.IsNullOrWhiteSpace(itemId))
        {
            return false;
        }

        return Commit((connection, transaction) => LibraryCatalogStore.Execute(
            connection,
            transaction,
            "DELETE FROM resume_positions WHERE item_id = $id;",
            ("$id", itemId.Trim())) > 0);
    }

    /// <summary>
    /// Clears where each of the named videos was left, in one write, and answers how many of them are in the library and
    /// the ids of those that had a place to clear. An id no item has is skipped.
    /// </summary>
    public CatalogResumePositionsClear ClearResumePositions(IReadOnlyCollection<string> itemIds)
    {
        var requested = DistinctIds(itemIds);
        if (requested.Count == 0)
        {
            return new CatalogResumePositionsClear(0, []);
        }

        var count = 0;
        var cleared = new List<string>();
        Commit((connection, transaction) =>
        {
            count = CountItems(connection, transaction, requested);
            cleared.Clear();
            ForEachIdChunk(connection, transaction, requested, "DELETE FROM resume_positions WHERE item_id IN ({0}) RETURNING item_id;", command =>
            {
                using var reader = command.ExecuteReader();
                while (reader.Read())
                {
                    cleared.Add(reader.GetString(0));
                }
            });
            return cleared.Count > 0;
        });
        return new CatalogResumePositionsClear(count, cleared);
    }

    /// <summary>Removes every place saved before <paramref name="cutoffUtc"/>, and answers how many it removed.</summary>
    public int RemoveResumePositionsSavedBefore(DateTime cutoffUtc)
    {
        var removed = 0;
        Commit((connection, transaction) =>
        {
            removed = LibraryCatalogStore.Execute(
                connection,
                transaction,
                "DELETE FROM resume_positions WHERE saved_utc < $cutoff;",
                ("$cutoff", cutoffUtc.ToUniversalTime().Ticks));
            return removed > 0;
        });
        return removed;
    }

    /// <summary>
    /// Where each of the named videos was left, by item id, for those with a place saved at or after
    /// <paramref name="savedSinceUtc"/>.
    /// </summary>
    public IReadOnlyDictionary<string, CatalogResumePosition> ReadResumePositions(IReadOnlyCollection<string> itemIds, DateTime savedSinceUtc)
    {
        var positions = new Dictionary<string, CatalogResumePosition>(StringComparer.Ordinal);
        var requested = DistinctIds(itemIds);
        if (requested.Count == 0)
        {
            return positions;
        }

        using var connection = LibraryCatalogStore.OpenWrite(_databasePath);
        ForEachIdChunk(
            connection,
            transaction: null,
            requested,
            "SELECT item_id, position_ticks, duration_ticks, saved_utc FROM resume_positions WHERE item_id IN ({0}) AND saved_utc >= $since;",
            command =>
            {
                command.Parameters.AddWithValue("$since", savedSinceUtc.ToUniversalTime().Ticks);
                using var reader = command.ExecuteReader();
                while (reader.Read())
                {
                    positions[reader.GetString(0)] = new CatalogResumePosition(
                        TimeSpan.FromTicks(reader.GetInt64(1)),
                        TimeSpan.FromTicks(reader.GetInt64(2)),
                        new DateTime(reader.GetInt64(3), DateTimeKind.Utc));
                }
            });
        return positions;
    }

    public CatalogItemState? ReadItemState(string identifier)
    {
        if (string.IsNullOrWhiteSpace(identifier))
        {
            return null;
        }

        using var connection = LibraryCatalogStore.OpenWrite(_databasePath);
        return ReadItemState(connection, transaction: null, identifier);
    }

    /// <summary>The item with exactly this catalog id, trimmed, and whether its source is enabled, for playing it.</summary>
    public CatalogPlaybackItem? ReadPlaybackItem(string identifier)
    {
        if (string.IsNullOrWhiteSpace(identifier))
        {
            return null;
        }

        using var connection = LibraryCatalogStore.OpenWrite(_databasePath);
        return ReadPlaybackRow(connection, transaction: null, identifier.Trim());
    }

    private static CatalogPlaybackItem? ReadPlaybackRow(SqliteConnection connection, SqliteTransaction? transaction, string id)
    {
        using var command = connection.CreateCommand();
        command.Transaction = transaction;
        command.CommandText = """
            SELECT items.id, items.full_path, items.file_name, items.media_type, items.duration_ticks,
                   items.is_favorite, items.is_blacklisted, sources.is_enabled,
                   items.integrated_loudness, items.peak_db, items.rating, items.title
            FROM items
            LEFT JOIN sources ON sources.id = items.source_id
            WHERE items.id = $id
            LIMIT 1;
            """;
        command.Parameters.AddWithValue("$id", id);
        using var reader = command.ExecuteReader();
        if (!reader.Read())
        {
            return null;
        }

        return new CatalogPlaybackItem
        {
            Id = reader.GetString(0),
            FullPath = reader.GetString(1),
            FileName = reader.GetString(2),
            MediaType = reader.GetInt32(3),
            DurationTicks = reader.IsDBNull(4) ? null : reader.GetInt64(4),
            IsFavorite = reader.GetInt32(5) != 0,
            IsBlacklisted = reader.GetInt32(6) != 0,
            IsSourceEnabled = reader.IsDBNull(7) || reader.GetInt32(7) != 0,
            IntegratedLoudness = reader.IsDBNull(8) ? null : reader.GetDouble(8),
            PeakDb = reader.IsDBNull(9) ? null : reader.GetDouble(9),
            RatingHalfStars = reader.IsDBNull(10) ? null : reader.GetInt32(10),
            Title = reader.IsDBNull(11) ? null : reader.GetString(11)
        };
    }

    public bool SetFingerprint(string id, string? fingerprint, string algorithm, int version, int? status, DateTime? fingerprintLastUtc)
    {
        return Commit((connection, transaction) =>
            LibraryCatalogStore.Execute(
                connection,
                transaction,
                """
                UPDATE items
                SET fingerprint = $fingerprint, fingerprint_algorithm = $algorithm, fingerprint_version = $version,
                    fingerprint_status = $status, fingerprint_last_utc = $last
                WHERE id = $id;
                """,
                ("$id", id),
                ("$fingerprint", (object?)fingerprint ?? DBNull.Value),
                ("$algorithm", string.IsNullOrWhiteSpace(algorithm) ? "SHA-256" : algorithm),
                ("$version", version),
                ("$status", (object?)status ?? DBNull.Value),
                ("$last", fingerprintLastUtc is null ? DBNull.Value : fingerprintLastUtc.Value.ToUniversalTime().Ticks)) > 0);
    }

    /// <summary>
    /// Stores a video's probe result, with the size and write time of the file it was read from, and the duration it read,
    /// in one update, so the duration is always the stored result's. Answers whether it replaced a stored result that
    /// differed, which a first result and the same result read again don't.
    /// </summary>
    public bool SetVideoProbe(string id, VideoProbe probe, FileStamp stamp)
    {
        var json = probe.ToStoredJson();
        var replacedADifferentResult = false;
        Commit((connection, transaction) =>
        {
            using var read = connection.CreateCommand();
            read.Transaction = transaction;
            read.CommandText = "SELECT probe FROM items WHERE id = $id;";
            read.Parameters.AddWithValue("$id", id);
            var prior = read.ExecuteScalar() as string;
            var updated = LibraryCatalogStore.Execute(
                connection,
                transaction,
                """
                UPDATE items
                SET probe = $probe, probe_file_size_bytes = $size, probe_last_write_time_utc = $write, duration_ticks = $duration
                WHERE id = $id;
                """,
                ("$id", id),
                ("$probe", json),
                ("$size", (object?)stamp.SizeBytes ?? DBNull.Value),
                ("$write", stamp.LastWriteTimeUtc is { } write ? write.ToUniversalTime().Ticks : DBNull.Value),
                ("$duration", probe.DurationTicks)) > 0;
            replacedADifferentResult = updated && prior is not null && prior != json;
            return updated;
        });
        return replacedADifferentResult;
    }

    /// <summary>The item's stored probe result with the stamp of the file it was read from, or null when it has none.</summary>
    public StoredVideoProbe? ReadVideoProbe(string id)
    {
        using var connection = LibraryCatalogStore.OpenWrite(_databasePath);
        using var command = connection.CreateCommand();
        command.CommandText = "SELECT probe, probe_file_size_bytes, probe_last_write_time_utc FROM items WHERE id = $id LIMIT 1;";
        command.Parameters.AddWithValue("$id", id);
        using var reader = command.ExecuteReader();
        if (!reader.Read() || reader.IsDBNull(0) || VideoProbe.FromStoredJson(reader.GetString(0)) is not { } probe)
        {
            return null;
        }

        return new StoredVideoProbe(probe, ReadProbeStamp(reader, 1));
    }

    /// <summary>The stamp of the file a stored probe result was read from, in its two columns from <paramref name="ordinal"/>.</summary>
    private static FileStamp ReadProbeStamp(SqliteDataReader reader, int ordinal) =>
        new(reader.IsDBNull(ordinal) ? null : reader.GetInt64(ordinal), LibraryCatalogStore.ReadUtc(reader, ordinal + 1));

    public bool SetLoudness(
        string id,
        bool? hasAudio,
        double? integratedLoudness,
        double? peakDb,
        string? loudnessError,
        int loudnessAnalysisVersion)
    {
        return Commit((connection, transaction) =>
            LibraryCatalogStore.Execute(
                connection,
                transaction,
                """
                UPDATE items
                SET has_audio = $audio, integrated_loudness = $loudness, peak_db = $peak, loudness_error = $error,
                    loudness_analysis_version = $analysisVersion
                WHERE id = $id;
                """,
                ("$id", id),
                ("$audio", hasAudio switch { true => 1, false => 0, _ => DBNull.Value }),
                ("$loudness", (object?)integratedLoudness ?? DBNull.Value),
                ("$peak", (object?)peakDb ?? DBNull.Value),
                ("$error", (object?)loudnessError ?? DBNull.Value),
                ("$analysisVersion", loudnessAnalysisVersion)) > 0);
    }

    public bool SetFileSize(string id, long? fileSizeBytes)
    {
        return Commit((connection, transaction) =>
            LibraryCatalogStore.Execute(
                connection,
                transaction,
                "UPDATE items SET file_size_bytes = $size WHERE id = $id;",
                ("$id", id),
                ("$size", (object?)fileSizeBytes ?? DBNull.Value)) > 0);
    }

    public bool SetLastWriteTime(string id, DateTime? lastWriteTimeUtc)
    {
        return Commit((connection, transaction) =>
            LibraryCatalogStore.Execute(
                connection,
                transaction,
                "UPDATE items SET last_write_time_utc = $write WHERE id = $id;",
                ("$id", id),
                ("$write", lastWriteTimeUtc is null ? DBNull.Value : lastWriteTimeUtc.Value.ToUniversalTime().Ticks)) > 0);
    }

    /// <summary>
    /// Creates a category, shown in every profile, or renames one, and moves it when a sort order is given.
    /// </summary>
    public bool UpsertCategory(string? id, string name, int? sortOrder)
    {
        if (string.IsNullOrWhiteSpace(name))
        {
            return false;
        }

        var categoryId = LibraryCatalogStore.NormalizeCategoryId(id);
        return Commit((connection, transaction) =>
        {
            if (string.Equals(categoryId, LibraryCatalogStore.UncategorizedCategoryId, StringComparison.OrdinalIgnoreCase))
            {
                return EnsureUncategorized(connection, transaction);
            }

            var existing = ScalarString(connection, transaction, "SELECT id FROM categories WHERE id = $id COLLATE NOCASE;", ("$id", categoryId));
            if (existing == null)
            {
                var position = NextPosition(connection, transaction, "categories");
                LibraryCatalogStore.Execute(
                    connection,
                    transaction,
                    "INSERT INTO categories (id, position, name, sort_order) VALUES ($id, $position, $name, $sort);",
                    ("$id", categoryId),
                    ("$position", position),
                    ("$name", name.Trim()),
                    ("$sort", sortOrder ?? position));
                return true;
            }

            if (sortOrder.HasValue)
            {
                return LibraryCatalogStore.Execute(
                    connection,
                    transaction,
                    "UPDATE categories SET name = $name, sort_order = $sort WHERE id = $id;",
                    ("$id", existing),
                    ("$name", name.Trim()),
                    ("$sort", sortOrder.Value)) > 0;
            }

            return LibraryCatalogStore.Execute(
                connection,
                transaction,
                "UPDATE categories SET name = $name WHERE id = $id;",
                ("$id", existing),
                ("$name", name.Trim())) > 0;
        });
    }

    /// <summary>
    /// Creates a tag, shown in every profile, with the id whoever creates it gives it. False, changing nothing, when the
    /// catalog has a tag of that id, or a tag of that name, ignoring case, in the same category, since a name is unique
    /// within its category. A tag of that name in another category doesn't stop it.
    /// </summary>
    public bool CreateTag(string id, string name, string? categoryId)
    {
        if (string.IsNullOrWhiteSpace(id) || string.IsNullOrWhiteSpace(name))
        {
            return false;
        }

        var tagId = id.Trim();
        var trimmed = name.Trim();
        var fold = TagNameFold.Fold(trimmed);
        var category = LibraryCatalogStore.NormalizeCategoryId(categoryId);
        return Commit((connection, transaction) =>
        {
            EnsureUncategorized(connection, transaction);
            if (ScalarString(
                    connection,
                    transaction,
                    "SELECT id FROM tags WHERE id = $id OR (name_fold = $fold AND category_id = $category COLLATE NOCASE) LIMIT 1;",
                    ("$id", tagId),
                    ("$fold", fold),
                    ("$category", category)) != null)
            {
                return false;
            }

            return InsertTag(connection, transaction, tagId, trimmed, fold, category);
        });
    }

    /// <summary>Adds a tag, shown in every profile, after the other tags, and returns whether it did.</summary>
    private static bool InsertTag(SqliteConnection connection, SqliteTransaction transaction, string id, string name, string fold, string categoryId) =>
        LibraryCatalogStore.Execute(
            connection,
            transaction,
            """
            INSERT INTO tags (id, position, name, name_fold, category_id)
            SELECT $id, COALESCE(MAX(position), -1) + 1, $name, $fold, $category FROM tags;
            """,
            ("$id", id),
            ("$name", name),
            ("$fold", fold),
            ("$category", categoryId)) > 0;

    /// <summary>
    /// Renames a tag, moves it to the category named, or both, changing only its own row; with no name it keeps its
    /// own, and with no category named it stays where it is. When another tag in the category it ends in has the name
    /// it ends with, ignoring case, the tag merges into that one, as <see cref="MergeTagRows"/> says, in one
    /// transaction: that tag keeps its id, its category, and its own visibility, and takes the new name when one is
    /// given, or keeps its own on a move. A tag of that name in another category is left alone. False when the catalog
    /// doesn't have the tag. <paramref name="mergedIntoId"/> is the id of the tag it merged into, or null when it didn't
    /// merge.
    /// </summary>
    public bool UpdateTag(string id, string? name, string? categoryId, out string? mergedIntoId)
    {
        mergedIntoId = null;
        if (string.IsNullOrWhiteSpace(id) || (name != null && string.IsNullOrWhiteSpace(name)))
        {
            return false;
        }

        var tagId = id.Trim();
        string? intoId = null;
        var changed = Commit((connection, transaction) =>
        {
            var tags = ReadCatalogTags(connection, transaction);
            var tag = tags.FirstOrDefault(row => row.Id == tagId);
            if (tag == null)
            {
                return false;
            }

            var trimmed = name?.Trim() ?? tag.Name;
            var fold = TagNameFold.Fold(trimmed);
            var category = categoryId != null ? LibraryCatalogStore.NormalizeCategoryId(categoryId) : tag.CategoryId;
            var into = tags.FirstOrDefault(row => row.Id != tagId && row.NameFold == fold && IsInCategory(row, category));
            if (into == null)
            {
                return LibraryCatalogStore.Execute(
                    connection,
                    transaction,
                    "UPDATE tags SET name = $name, name_fold = $fold, category_id = $category WHERE id = $id;",
                    ("$id", tagId),
                    ("$name", trimmed),
                    ("$fold", fold),
                    ("$category", category)) > 0;
            }

            MergeTagRows(connection, transaction, tagId, into.Id);
            if (name != null)
            {
                LibraryCatalogStore.Execute(
                    connection,
                    transaction,
                    "UPDATE tags SET name = $name WHERE id = $into;",
                    ("$into", into.Id),
                    ("$name", trimmed));
            }

            LibraryCatalogStoredValues.Revise(connection, transaction, LibraryCatalogStoredValues.ReplacingTag(tagId, into.Id), reviseRandomization: null);
            intoId = into.Id;
            return true;
        });
        if (changed)
        {
            mergedIntoId = intoId;
        }

        return changed;
    }

    /// <summary>
    /// Deletes a tag from the catalog, every item, visibility, and every stored filter, in one transaction. False when
    /// the catalog doesn't have it.
    /// </summary>
    public bool DeleteTag(string id)
    {
        if (string.IsNullOrWhiteSpace(id))
        {
            return false;
        }

        var tagId = id.Trim();
        return Commit((connection, transaction) =>
        {
            if (LibraryCatalogStore.Execute(connection, transaction, "DELETE FROM tags WHERE id = $id;", ("$id", tagId)) == 0)
            {
                return false;
            }

            LibraryCatalogStore.Execute(connection, transaction, "DELETE FROM item_tags WHERE tag_id = $id;", ("$id", tagId));
            DeleteDifferingProfiles(connection, transaction, LibraryCatalogVisibilityKind.Tag, tagId);
            LibraryCatalogStoredValues.Revise(connection, transaction, LibraryCatalogStoredValues.RemovingTag(tagId), reviseRandomization: null);
            return true;
        });
    }

    /// <summary>
    /// Deletes a category and its visibility, moving its tags, which keep their own, to the category named or
    /// Uncategorized, and removes its id from stored filters' match modes and stored randomization settings' tag spread,
    /// in one transaction. A tag whose name a tag already there has, ignoring case, merges into that tag instead, as a
    /// move onto it does in <see cref="UpdateTag(string, string?, string?, out string?)"/>, in the same transaction.
    /// <paramref name="merges"/> lists each tag merged with the tag it merged into. Uncategorized itself can't be deleted.
    /// </summary>
    public bool DeleteCategory(string categoryId, string? newCategoryId, out IReadOnlyList<(string FromId, string IntoId)> merges)
    {
        merges = [];
        if (string.IsNullOrWhiteSpace(categoryId))
        {
            return false;
        }

        var sourceId = LibraryCatalogStore.NormalizeCategoryId(categoryId);
        if (string.Equals(sourceId, LibraryCatalogStore.UncategorizedCategoryId, StringComparison.OrdinalIgnoreCase))
        {
            return false;
        }

        var targetId = newCategoryId == null
            ? LibraryCatalogStore.UncategorizedCategoryId
            : LibraryCatalogStore.NormalizeCategoryId(newCategoryId);
        var merged = new List<(string FromId, string IntoId)>();
        var deleted = Commit((connection, transaction) =>
        {
            DeleteDifferingProfiles(connection, transaction, LibraryCatalogVisibilityKind.Category, sourceId);
            var changed = LibraryCatalogStore.Execute(connection, transaction, "DELETE FROM categories WHERE id = $id COLLATE NOCASE;", ("$id", sourceId)) > 0;

            var tags = ReadCatalogTags(connection, transaction);
            var intoByFold = new Dictionary<string, LibraryCatalogTag>(StringComparer.Ordinal);
            foreach (var tag in tags.Where(tag => IsInCategory(tag, targetId) && !IsInCategory(tag, sourceId)))
            {
                intoByFold.TryAdd(tag.NameFold, tag);
            }

            foreach (var tag in tags.Where(tag => IsInCategory(tag, sourceId)))
            {
                if (intoByFold.TryGetValue(tag.NameFold, out var into))
                {
                    MergeTagRows(connection, transaction, tag.Id, into.Id);
                    merged.Add((tag.Id, into.Id));
                }
            }

            changed |= merged.Count > 0;
            changed |= LibraryCatalogStore.Execute(
                connection,
                transaction,
                "UPDATE tags SET category_id = $target WHERE category_id = $source COLLATE NOCASE;",
                ("$target", targetId),
                ("$source", sourceId)) > 0;
            if (changed)
            {
                List<Func<JsonObject, bool>> revisions =
                [
                    LibraryCatalogStoredValues.RemovingCategory(sourceId),
                    .. merged.Select(merge => LibraryCatalogStoredValues.ReplacingTag(merge.FromId, merge.IntoId))
                ];
                LibraryCatalogStoredValues.Revise(
                    connection,
                    transaction,
                    filter => revisions.Aggregate(false, (revised, revise) => revise(filter) | revised),
                    LibraryCatalogStoredValues.RemovingSpreadCategory(sourceId));
            }

            return changed;
        });
        if (deleted)
        {
            merges = merged;
        }

        return deleted;
    }

    /// <summary>
    /// Merges tag <paramref name="fromId"/> into tag <paramref name="intoId"/>: every item that held it holds that one
    /// instead, an item holding both keeping one, and the merged tag goes with its visibility rows, so the tag merged
    /// into keeps its own. The caller revises stored filters with <see cref="LibraryCatalogStoredValues.ReplacingTag"/>
    /// in the same transaction.
    /// </summary>
    private static void MergeTagRows(SqliteConnection connection, SqliteTransaction transaction, string fromId, string intoId)
    {
        LibraryCatalogStore.Execute(
            connection,
            transaction,
            """
            DELETE FROM item_tags WHERE tag_id = $from AND item_id IN (SELECT item_id FROM item_tags WHERE tag_id = $into);
            UPDATE item_tags SET tag_id = $into WHERE tag_id = $from;
            DELETE FROM tags WHERE id = $from;
            """,
            ("$from", fromId),
            ("$into", intoId));
        DeleteDifferingProfiles(connection, transaction, LibraryCatalogVisibilityKind.Tag, fromId);
    }

    /// <summary>Whether the tag is in the category, its id compared as the catalog compares category ids, ignoring case.</summary>
    private static bool IsInCategory(LibraryCatalogTag tag, string categoryId) =>
        string.Equals(LibraryCatalogStore.NormalizeCategoryId(tag.CategoryId), LibraryCatalogStore.NormalizeCategoryId(categoryId), StringComparison.OrdinalIgnoreCase);

    /// <summary>
    /// The tag catalog, how many of the named items hold each tag, and how many of them are in the library. No named
    /// items reads the catalog alone, with no counts and an item count of 0.
    /// </summary>
    public CatalogTagEditorRead ReadTagEditor(IReadOnlyList<string>? identifiers)
    {
        using var connection = LibraryCatalogStore.OpenWrite(_databasePath);
        using var transaction = connection.BeginTransaction();
        var categories = new List<LibraryCatalogCategory>();
        using (var command = connection.CreateCommand())
        {
            command.Transaction = transaction;
            command.CommandText = "SELECT id, name, sort_order FROM categories;";
            using var reader = command.ExecuteReader();
            while (reader.Read())
            {
                categories.Add(new LibraryCatalogCategory
                {
                    Id = reader.GetString(0),
                    Name = reader.GetString(1),
                    SortOrder = reader.GetInt32(2)
                });
            }
        }

        var tags = ReadCatalogTags(connection, transaction);
        var (tagCounts, itemCount) = ReadTagItemCounts(connection, transaction, DistinctIds(identifiers));
        transaction.Rollback();
        return new CatalogTagEditorRead
        {
            Categories = categories,
            Tags = tags,
            TagCounts = tagCounts,
            ItemCount = itemCount
        };
    }

    /// <summary>Each tag the named items hold, with how many of them hold it, and how many of the named items are in the library.</summary>
    private static (List<CatalogTagItemCount> TagCounts, int ItemCount) ReadTagItemCounts(
        SqliteConnection connection,
        SqliteTransaction transaction,
        IReadOnlyList<string> ids)
    {
        var itemCount = CountItems(connection, transaction, ids);

        // Ids are distinct, so each chunk counts its own items and the chunks' counts add up.
        var counts = new Dictionary<string, int>(StringComparer.Ordinal);
        ForEachIdChunk(
            connection,
            transaction,
            ids,
            "SELECT tag_id, COUNT(*) FROM item_tags WHERE item_id IN ({0}) GROUP BY tag_id;",
            command =>
            {
                using var reader = command.ExecuteReader();
                while (reader.Read())
                {
                    var tagId = reader.GetString(0);
                    counts[tagId] = counts.GetValueOrDefault(tagId) + reader.GetInt32(1);
                }
            });
        return (counts.Select(entry => new CatalogTagItemCount(entry.Key, entry.Value)).ToList(), itemCount);
    }

    public bool ApplyItemTagEdits(IReadOnlyList<string> identifiers, IReadOnlyList<string> addTagIds, IReadOnlyList<string> removeTagIds)
    {
        return ApplyItemTagEdits(identifiers, addTagIds, removeTagIds, out _, out _);
    }

    /// <summary>
    /// Adds and removes tags, by id, on every named item in one write, leaving out a tag the catalog doesn't have.
    /// <paramref name="resolvedItemIds"/> is the catalog id of each named item that is in the catalog, in request order,
    /// also when nothing changed, so a caller can tell items that already had the tags from items no longer there.
    /// <paramref name="changedItemCount"/> is how many of them gained or lost a tag.
    /// </summary>
    public bool ApplyItemTagEdits(
        IReadOnlyList<string> identifiers,
        IReadOnlyList<string> addTagIds,
        IReadOnlyList<string> removeTagIds,
        out List<string> resolvedItemIds,
        out int changedItemCount)
    {
        resolvedItemIds = [];
        changedItemCount = 0;
        var ids = DistinctIds(identifiers);
        var adds = DistinctIds(addTagIds);
        var removes = DistinctIds(removeTagIds);
        if (ids.Count == 0)
        {
            return false;
        }

        var resolved = new List<string>();
        var changedItems = 0;
        var committed = Commit((connection, transaction) =>
        {
            using var writer = new ItemTagWriter(connection, transaction);
            var known = adds.Where(writer.IsTag).ToList();
            foreach (var itemId in ids)
            {
                if (!writer.IsInCatalog(itemId))
                {
                    continue;
                }

                resolved.Add(itemId);
                var itemChanged = false;
                foreach (var remove in removes)
                {
                    itemChanged |= writer.RemoveTag(itemId, remove);
                }

                foreach (var add in known)
                {
                    itemChanged |= writer.AddTagIfMissing(itemId, add);
                }

                if (itemChanged)
                {
                    changedItems++;
                }
            }

            return changedItems > 0;
        });
        resolvedItemIds = resolved;
        changedItemCount = committed ? changedItems : 0;
        return committed;
    }

    /// <summary>
    /// Adds each assignment's tag to its items that don't have it, in one write, leaving out a tag the catalog doesn't
    /// have and an item id no item has, and answers, for each tag that gained an item, the items that gained it.
    /// </summary>
    public CatalogAutoTagApplyResult ApplyAutoTagAssignments(IReadOnlyList<CatalogAutoTagAssignment> assignments)
    {
        var applied = new List<CatalogAutoTagAppliedAssignment>();
        var committed = Commit((connection, transaction) =>
        {
            using var writer = new ItemTagWriter(connection, transaction);
            foreach (var assignment in assignments)
            {
                var tagId = assignment.TagId.Trim();
                if (tagId.Length == 0 || !writer.IsTag(tagId))
                {
                    continue;
                }

                var changedIds = new List<string>();
                foreach (var itemId in DistinctIds(assignment.ItemIds))
                {
                    if (writer.IsInCatalog(itemId) && writer.AddTagIfMissing(itemId, tagId))
                    {
                        changedIds.Add(itemId);
                    }
                }

                if (changedIds.Count > 0)
                {
                    applied.Add(new CatalogAutoTagAppliedAssignment
                    {
                        TagId = tagId,
                        ChangedItemIds = changedIds
                    });
                }
            }

            return applied.Count > 0;
        });
        return committed ? new CatalogAutoTagApplyResult { Applied = applied } : new CatalogAutoTagApplyResult();
    }

    /// <summary>
    /// The per-item statements of a tag write, each created once for the write and run with each item's values, since
    /// preparing them anew for every item took about half of a write to every item.
    /// </summary>
    private sealed class ItemTagWriter : IDisposable
    {
        private readonly SqliteCommand _findItem;
        private readonly SqliteCommand _findCatalogTag;
        private readonly SqliteCommand _deleteTag;
        private readonly SqliteCommand _findTag;
        private readonly SqliteCommand _lastPosition;
        private readonly SqliteCommand _insertTag;

        public ItemTagWriter(SqliteConnection connection, SqliteTransaction transaction)
        {
            _findItem = Create(connection, transaction, "SELECT id FROM items WHERE id = $item LIMIT 1;", ("$item", SqliteType.Text));
            _findCatalogTag = Create(connection, transaction, "SELECT 1 FROM tags WHERE id = $tag;", ("$tag", SqliteType.Text));
            _deleteTag = Create(
                connection,
                transaction,
                "DELETE FROM item_tags WHERE item_id = $item AND tag_id = $tag;",
                ("$item", SqliteType.Text),
                ("$tag", SqliteType.Text));
            _findTag = Create(
                connection,
                transaction,
                "SELECT 1 FROM item_tags WHERE item_id = $item AND tag_id = $tag;",
                ("$item", SqliteType.Text),
                ("$tag", SqliteType.Text));
            _lastPosition = Create(connection, transaction, "SELECT MAX(position) FROM item_tags WHERE item_id = $item;", ("$item", SqliteType.Text));
            _insertTag = Create(
                connection,
                transaction,
                "INSERT INTO item_tags (item_id, tag_id, position) VALUES ($item, $tag, $position);",
                ("$item", SqliteType.Text),
                ("$tag", SqliteType.Text),
                ("$position", SqliteType.Integer));
        }

        /// <summary>
        /// Whether an item has exactly this catalog id, which the server generates and clients send back as they got
        /// it, so the lookup reads the id's primary key index. Another casing or a full path names no item.
        /// </summary>
        public bool IsInCatalog(string itemId)
        {
            _findItem.Parameters["$item"].Value = itemId.Trim();
            return _findItem.ExecuteScalar() != null;
        }

        /// <summary>Whether the catalog has a tag of exactly this id.</summary>
        public bool IsTag(string tagId)
        {
            _findCatalogTag.Parameters["$tag"].Value = tagId;
            return _findCatalogTag.ExecuteScalar() != null;
        }

        /// <summary>Removes the tag from the item, and returns whether it had it.</summary>
        public bool RemoveTag(string itemId, string tagId)
        {
            _deleteTag.Parameters["$item"].Value = itemId;
            _deleteTag.Parameters["$tag"].Value = tagId;
            return _deleteTag.ExecuteNonQuery() > 0;
        }

        /// <summary>Adds the tag after the item's other tags unless it has it, and returns whether it added it.</summary>
        public bool AddTagIfMissing(string itemId, string tagId)
        {
            _findTag.Parameters["$item"].Value = itemId;
            _findTag.Parameters["$tag"].Value = tagId;
            if (_findTag.ExecuteScalar() != null)
            {
                return false;
            }

            _lastPosition.Parameters["$item"].Value = itemId;
            var last = _lastPosition.ExecuteScalar();
            _insertTag.Parameters["$item"].Value = itemId;
            _insertTag.Parameters["$tag"].Value = tagId;
            _insertTag.Parameters["$position"].Value = last is null or DBNull ? 0 : Convert.ToInt32(last, CultureInfo.InvariantCulture) + 1;
            return _insertTag.ExecuteNonQuery() > 0;
        }

        public void Dispose()
        {
            _findItem.Dispose();
            _findCatalogTag.Dispose();
            _deleteTag.Dispose();
            _findTag.Dispose();
            _lastPosition.Dispose();
            _insertTag.Dispose();
        }

        private static SqliteCommand Create(
            SqliteConnection connection,
            SqliteTransaction transaction,
            string sql,
            params (string Name, SqliteType Type)[] parameters)
        {
            var command = connection.CreateCommand();
            command.Transaction = transaction;
            command.CommandText = sql;
            foreach (var (name, type) in parameters)
            {
                command.Parameters.Add(name, type);
            }

            return command;
        }
    }

    /// <summary>The named ids, trimmed, without blank ones, and each once, in request order.</summary>
    private static List<string> DistinctIds(IEnumerable<string>? identifiers)
    {
        var ids = new List<string>();
        var seen = new HashSet<string>(StringComparer.Ordinal);
        foreach (var identifier in identifiers ?? [])
        {
            if (string.IsNullOrWhiteSpace(identifier))
            {
                continue;
            }

            var id = identifier.Trim();
            if (seen.Add(id))
            {
                ids.Add(id);
            }
        }

        return ids;
    }

    /// <summary>
    /// Runs <paramref name="sql"/> for <paramref name="ids"/>, at most <see cref="ItemIdChunk"/> of them at a time, with
    /// the chunk's id parameters in place of its <c>{0}</c>.
    /// </summary>
    private static void ForEachIdChunk(
        SqliteConnection connection,
        SqliteTransaction? transaction,
        IReadOnlyList<string> ids,
        string sql,
        Action<SqliteCommand> run)
    {
        for (var offset = 0; offset < ids.Count; offset += ItemIdChunk)
        {
            var count = Math.Min(ItemIdChunk, ids.Count - offset);
            using var command = connection.CreateCommand();
            command.Transaction = transaction;
            var parameters = new string[count];
            for (var index = 0; index < count; index++)
            {
                var name = "$p" + index.ToString(CultureInfo.InvariantCulture);
                parameters[index] = name;
                command.Parameters.AddWithValue(name, ids[offset + index]);
            }

            command.CommandText = string.Format(CultureInfo.InvariantCulture, sql, string.Join(", ", parameters));
            run(command);
        }
    }

    /// <summary>How many of <paramref name="ids"/>, which are distinct, name an item.</summary>
    private static int CountItems(SqliteConnection connection, SqliteTransaction? transaction, IReadOnlyList<string> ids)
    {
        var count = 0;
        ForEachIdChunk(connection, transaction, ids, "SELECT COUNT(*) FROM items WHERE id IN ({0});", command =>
            count += Convert.ToInt32(command.ExecuteScalar(), CultureInfo.InvariantCulture));
        return count;
    }

    /// <summary>
    /// Reads <paramref name="columns"/>, the first of which is the id, of each of <paramref name="ids"/> that names an
    /// item, keyed by its id.
    /// </summary>
    private static Dictionary<string, T> ReadItemRows<T>(
        SqliteConnection connection,
        SqliteTransaction? transaction,
        IReadOnlyList<string> ids,
        string columns,
        Func<SqliteDataReader, T> read)
    {
        var rows = new Dictionary<string, T>(StringComparer.Ordinal);
        ForEachIdChunk(connection, transaction, ids, $"SELECT {columns} FROM items WHERE id IN ({{0}});", command =>
        {
            using var reader = command.ExecuteReader();
            while (reader.Read())
            {
                rows[reader.GetString(0)] = read(reader);
            }
        });
        return rows;
    }

    private static CatalogItemState? ReadItemState(SqliteConnection connection, SqliteTransaction? transaction, string identifier)
    {
        using var command = connection.CreateCommand();
        command.Transaction = transaction;
        command.CommandText = """
            SELECT id, full_path, is_favorite, is_blacklisted, play_count, last_played_utc, rating
            FROM items
            WHERE id = $id
            LIMIT 1;
            """;
        command.Parameters.AddWithValue("$id", identifier.Trim());
        using var reader = command.ExecuteReader();
        if (!reader.Read())
        {
            return null;
        }

        return new CatalogItemState
        {
            Id = reader.GetString(0),
            FullPath = reader.GetString(1),
            IsFavorite = reader.GetInt32(2) != 0,
            IsBlacklisted = reader.GetInt32(3) != 0,
            PlayCount = reader.GetInt32(4),
            LastPlayedUtc = LibraryCatalogStore.ReadUtc(reader, 5),
            RatingHalfStars = reader.IsDBNull(6) ? null : reader.GetInt32(6)
        };
    }

    private bool Commit(Func<SqliteConnection, SqliteTransaction, bool> mutate)
    {
        if (_writeScope.Value is { } scope)
        {
            var savepoint = scope.NextSavepoint();
            LibraryCatalogStore.Execute(scope.Connection, scope.Transaction, $"SAVEPOINT {savepoint};");
            if (!mutate(scope.Connection, scope.Transaction))
            {
                LibraryCatalogStore.Execute(scope.Connection, scope.Transaction, $"ROLLBACK TO {savepoint};");
                LibraryCatalogStore.Execute(scope.Connection, scope.Transaction, $"RELEASE {savepoint};");
                return false;
            }

            LibraryCatalogStore.Execute(scope.Connection, scope.Transaction, $"RELEASE {savepoint};");
            scope.Changed = true;
            return true;
        }

        var committed = false;
        using (var connection = LibraryCatalogStore.OpenWrite(_databasePath))
        using (var transaction = connection.BeginTransaction())
        {
            if (!mutate(connection, transaction))
            {
                transaction.Rollback();
                return false;
            }

            LibraryCatalogStore.Execute(
                connection,
                transaction,
                """
                UPDATE catalog_meta
                SET value = CAST((CAST(value AS INTEGER) + 1) AS TEXT)
                WHERE key = 'revision';
                """);
            transaction.Commit();
            committed = true;
        }

        if (committed)
        {
            NotifySuccessfulWrite();
        }

        return true;
    }

    private void NotifySuccessfulWrite()
    {
        var callback = AfterSuccessfulWrite;
        if (callback == null)
        {
            return;
        }

        try
        {
            callback();
        }
        catch (Exception)
        {
            // A catalog commit stays in place when a follow-up such as a backup fails.
        }
    }

    private sealed class WriteScope
    {
        private int _savepoints;

        public WriteScope(SqliteConnection connection, SqliteTransaction transaction)
        {
            Connection = connection;
            Transaction = transaction;
        }

        public SqliteConnection Connection { get; }

        public SqliteTransaction Transaction { get; }

        public bool Changed { get; set; }

        public string NextSavepoint() => "catalog_save_" + _savepoints++;
    }

    /// <summary>Gives a new item its tags, in order, each once, leaving out an id no tag has.</summary>
    private static void WriteItemTags(SqliteConnection connection, SqliteTransaction transaction, string itemId, IReadOnlyList<string> tagIds)
    {
        var position = 0;
        foreach (var tagId in tagIds.Distinct(StringComparer.Ordinal))
        {
            position += LibraryCatalogStore.Execute(
                connection,
                transaction,
                "INSERT INTO item_tags (item_id, tag_id, position) SELECT $item, id, $position FROM tags WHERE id = $tag;",
                ("$item", itemId),
                ("$tag", tagId),
                ("$position", position));
        }
    }

    private static bool EnsureUncategorized(SqliteConnection connection, SqliteTransaction transaction)
    {
        var existing = ScalarString(
            connection,
            transaction,
            "SELECT id FROM categories WHERE id = $id COLLATE NOCASE;",
            ("$id", LibraryCatalogStore.UncategorizedCategoryId));
        if (existing == null)
        {
            var position = NextPosition(connection, transaction, "categories");
            return LibraryCatalogStore.Execute(
                connection,
                transaction,
                "INSERT INTO categories (id, position, name, sort_order) VALUES ($id, $position, $name, $sort);",
                ("$id", LibraryCatalogStore.UncategorizedCategoryId),
                ("$position", position),
                ("$name", LibraryCatalogStore.UncategorizedCategoryName),
                ("$sort", int.MaxValue)) > 0;
        }

        return LibraryCatalogStore.Execute(
            connection,
            transaction,
            "UPDATE categories SET id = $id, name = $name, sort_order = $sort WHERE id = $existing;",
            ("$id", LibraryCatalogStore.UncategorizedCategoryId),
            ("$name", LibraryCatalogStore.UncategorizedCategoryName),
            ("$sort", int.MaxValue),
            ("$existing", existing)) > 0;
    }

    private static int NextPosition(SqliteConnection connection, SqliteTransaction transaction, string table)
    {
        var current = ScalarInt(connection, transaction, $"SELECT MAX(position) FROM {table};");
        return (current ?? -1) + 1;
    }

    private static int? ScalarInt(SqliteConnection connection, SqliteTransaction transaction, string sql, params (string Name, object Value)[] parameters)
    {
        var value = Scalar(connection, transaction, sql, parameters);
        return value switch
        {
            null or DBNull => null,
            long number => (int)number,
            int number => number,
            _ => Convert.ToInt32(value, CultureInfo.InvariantCulture)
        };
    }

    private static string? ScalarString(SqliteConnection connection, SqliteTransaction transaction, string sql, params (string Name, object Value)[] parameters)
    {
        var value = Scalar(connection, transaction, sql, parameters);
        return value as string;
    }

    private static object? Scalar(SqliteConnection connection, SqliteTransaction transaction, string sql, params (string Name, object Value)[] parameters)
    {
        using var command = connection.CreateCommand();
        command.Transaction = transaction;
        command.CommandText = sql;
        foreach (var (name, value) in parameters)
        {
            command.Parameters.AddWithValue(name, value);
        }

        return command.ExecuteScalar();
    }

    private static int ScalarCount(SqliteConnection connection, string where, LibraryCatalogListSql.SqlArgs args)
    {
        using var command = connection.CreateCommand();
        command.CommandText = ListCountSql(where);
        args.Bind(command);
        var value = command.ExecuteScalar();
        return value is long count ? (int)count : Convert.ToInt32(value, CultureInfo.InvariantCulture);
    }

    private static List<CatalogAutoTagScanItem> ReadAutoTagItems(SqliteCommand command)
    {
        using var reader = command.ExecuteReader();
        var items = new List<CatalogAutoTagScanItem>();
        while (reader.Read())
        {
            items.Add(ReadAutoTagItem(reader));
        }

        return items;
    }

    private static CatalogAutoTagScanItem ReadAutoTagItem(SqliteDataReader reader)
    {
        return new CatalogAutoTagScanItem
        {
            Id = reader.GetString(0),
            FullPath = reader.GetString(1),
            RelativePath = reader.GetString(2),
            FileName = reader.GetString(3)
        };
    }

    private static Dictionary<string, List<string>> ReadAllItemTags(SqliteConnection connection)
    {
        using var command = connection.CreateCommand();
        command.CommandText = "SELECT item_id, tag_id FROM item_tags ORDER BY item_id, position;";
        return LibraryCatalogStore.ReadGroups(command);
    }

    /// <summary>
    /// Every tag, in the order they were added, within <paramref name="transaction"/>, or else the connection's pending
    /// one, which a new command takes.
    /// </summary>
    private static List<LibraryCatalogTag> ReadCatalogTags(SqliteConnection connection, SqliteTransaction? transaction = null)
    {
        using var command = connection.CreateCommand();
        if (transaction != null)
        {
            command.Transaction = transaction;
        }

        command.CommandText = LibraryCatalogStore.TagRowsSql;
        return LibraryCatalogStore.ReadTagRows(command);
    }

    /// <summary>The metadata columns from <paramref name="first"/>: title and release date.</summary>
    private static ItemMetadata ReadMetadata(SqliteDataReader reader, int first)
    {
        return new ItemMetadata
        {
            Title = reader.IsDBNull(first) ? null : reader.GetString(first),
            ReleaseDate = reader.IsDBNull(first + 1) ? null : FilterDateRange.ParseDay(reader.GetString(first + 1))
        };
    }

    /// <summary>A release date as the catalog stores it: its YYYY-MM-DD text, or null for none.</summary>
    private static object StoredReleaseDate(DateOnly? releaseDate) =>
        releaseDate is { } day ? FilterDateRange.DayText(day) : DBNull.Value;

    private static LibraryCatalogItem ReadListedItem(SqliteDataReader reader)
    {
        return new LibraryCatalogItem
        {
            Id = reader.GetString(0),
            SourceId = reader.GetString(1),
            FullPath = reader.GetString(2),
            FullPathFold = reader.GetString(3),
            RelativePath = reader.GetString(4),
            RelativePathFold = reader.GetString(5),
            FileName = reader.GetString(6),
            FileNameFold = reader.GetString(7),
            DurationTicks = reader.IsDBNull(8) ? null : reader.GetInt64(8),
            HasAudio = reader.IsDBNull(9) ? null : reader.GetInt32(9) != 0,
            IntegratedLoudness = reader.IsDBNull(10) ? null : reader.GetDouble(10),
            PeakDb = reader.IsDBNull(11) ? null : reader.GetDouble(11),
            IsFavorite = reader.GetInt32(12) != 0,
            IsBlacklisted = reader.GetInt32(13) != 0,
            PlayCount = reader.GetInt32(14),
            LastPlayedUtc = LibraryCatalogStore.ReadUtc(reader, 15),
            MediaType = reader.GetInt32(16),
            Fingerprint = reader.IsDBNull(17) ? null : reader.GetString(17),
            FingerprintAlgorithm = reader.GetString(18),
            FingerprintVersion = reader.GetInt32(19),
            FileSizeBytes = reader.IsDBNull(20) ? null : reader.GetInt64(20),
            LastWriteTimeUtc = LibraryCatalogStore.ReadUtc(reader, 21),
            FingerprintLastUtc = LibraryCatalogStore.ReadUtc(reader, 22),
            FingerprintStatus = reader.IsDBNull(23) ? null : reader.GetInt32(23),
            LoudnessError = reader.IsDBNull(24) ? null : reader.GetString(24),
            ThumbnailRevision = reader.IsDBNull(25) ? null : reader.GetString(25),
            ThumbnailWidth = reader.IsDBNull(26) ? null : reader.GetInt32(26),
            ThumbnailHeight = reader.IsDBNull(27) ? null : reader.GetInt32(27),
            RatingHalfStars = reader.IsDBNull(28) ? null : reader.GetInt32(28),
            DateAddedUtc = LibraryCatalogStore.ReadUtc(reader, 29),
            Metadata = ReadMetadata(reader, 30)
        };
    }

    private static void AttachTags(SqliteConnection connection, SqliteTransaction? transaction, IReadOnlyList<LibraryCatalogItem> items)
    {
        if (items.Count == 0)
        {
            return;
        }

        // In chunks, since the items read can name more items than a statement takes parameters.
        var tagsByItem = new Dictionary<string, List<string>>(StringComparer.Ordinal);
        ForEachIdChunk(
            connection,
            transaction,
            items.Select(item => item.Id).ToList(),
            "SELECT item_id, tag_id FROM item_tags WHERE item_id IN ({0}) ORDER BY item_id, position;",
            command =>
            {
                foreach (var (itemId, tagIds) in LibraryCatalogStore.ReadGroups(command))
                {
                    tagsByItem[itemId] = tagIds;
                }
            });
        foreach (var item in items)
        {
            if (tagsByItem.TryGetValue(item.Id, out var tagIds))
            {
                item.TagIds = tagIds;
            }
        }
    }

    private static JsonObject ToItem(LibraryCatalogItem item)
    {
        var node = new JsonObject
        {
            ["id"] = item.Id,
            ["sourceId"] = item.SourceId,
            ["fullPath"] = item.FullPath,
            ["relativePath"] = item.RelativePath,
            ["fileName"] = item.FileName,
            ["isFavorite"] = item.IsFavorite,
            ["isBlacklisted"] = item.IsBlacklisted,
            ["playCount"] = item.PlayCount,
            ["mediaType"] = item.MediaType,
            ["fingerprintAlgorithm"] = item.FingerprintAlgorithm,
            ["fingerprintVersion"] = item.FingerprintVersion,
            ["tagIds"] = new JsonArray(item.TagIds.Select(tagId => (JsonNode)tagId).ToArray())
        };
        if (item.DurationTicks is long ticks)
        {
            node["duration"] = FormatDuration(ticks);
            node["durationSeconds"] = ticks / (double)TimeSpan.TicksPerSecond;
        }

        if (item.HasAudio is bool hasAudio)
        {
            node["hasAudio"] = hasAudio;
        }

        if (item.IntegratedLoudness is double loudness)
        {
            node["integratedLoudness"] = loudness;
        }

        if (item.PeakDb is double peak)
        {
            node["peakDb"] = peak;
        }

        if (item.RatingHalfStars is int halfStars)
        {
            node["rating"] = ItemRating.ToStars(halfStars);
        }

        if (item.Metadata.Title is string title)
        {
            node["title"] = title;
        }

        if (item.Metadata.ReleaseDate is { } releaseDate)
        {
            node["releaseDate"] = FilterDateRange.DayText(releaseDate);
        }

        if (item.LoudnessError != null)
        {
            node["loudnessError"] = item.LoudnessError;
        }

        if (item.LastPlayedUtc is DateTime played)
        {
            node["lastPlayedUtc"] = FormatUtc(played);
        }

        if (item.Fingerprint != null)
        {
            node["fingerprint"] = item.Fingerprint;
        }

        if (item.FileSizeBytes is long size)
        {
            node["fileSizeBytes"] = size;
        }

        if (item.DateAddedUtc is DateTime added)
        {
            node["dateAddedUtc"] = FormatUtc(added);
        }

        // The date created is the file's modified time.
        if (item.LastWriteTimeUtc is DateTime written)
        {
            node["dateCreatedUtc"] = FormatUtc(written);
        }

        if (item.FingerprintLastUtc is DateTime fingerprinted)
        {
            node["fingerprintLastUtc"] = FormatUtc(fingerprinted);
        }

        if (item.FingerprintStatus is int status)
        {
            node["fingerprintStatus"] = status;
        }

        return node;
    }

    internal static string FormatDuration(long ticks)
    {
        if (ticks < 0)
        {
            ticks = 0;
        }

        var seconds = ticks / TimeSpan.TicksPerSecond;
        var hours = seconds / 3600;
        var minutes = (seconds % 3600) / 60;
        var secs = seconds % 60;
        return string.Format(CultureInfo.InvariantCulture, "{0:00}:{1:00}:{2:00}", hours, minutes, secs);
    }

    private readonly record struct StatsGroup(
        string SourceId,
        bool IsPhoto,
        long Total,
        long Favorites,
        long Blacklisted,
        long Rated,
        long Played,
        long Plays,
        long WithAudio,
        long WithoutAudio,
        long DurationSeconds,
        long DurationCount);

    private static List<StatsGroup> ReadStatsGroups(SqliteConnection connection)
    {
        var ticks = TimeSpan.TicksPerSecond.ToString(CultureInfo.InvariantCulture);
        using var command = connection.CreateCommand();
        command.CommandText = $"""
            SELECT
              source_id,
              media_type,
              COUNT(*),
              SUM(CASE WHEN is_favorite != 0 THEN 1 ELSE 0 END),
              SUM(CASE WHEN is_blacklisted != 0 THEN 1 ELSE 0 END),
              COUNT(rating),
              SUM(CASE WHEN play_count > 0 THEN 1 ELSE 0 END),
              SUM(CASE WHEN play_count > 0 THEN play_count ELSE 0 END),
              SUM(CASE WHEN has_audio IS NOT NULL AND has_audio != 0 THEN 1 ELSE 0 END),
              SUM(CASE WHEN has_audio IS NOT NULL AND has_audio = 0 THEN 1 ELSE 0 END),
              COALESCE(SUM((CASE WHEN duration_ticks < 0 THEN 0 ELSE duration_ticks END) / {ticks}), 0),
              COUNT(duration_ticks)
            FROM items
            GROUP BY source_id, media_type;
            """;
        using var reader = command.ExecuteReader();
        var groups = new List<StatsGroup>();
        while (reader.Read())
        {
            groups.Add(new StatsGroup(
                reader.GetString(0),
                reader.GetInt32(1) == (int)MediaTypeValue.Photo,
                reader.GetInt64(2),
                reader.GetInt64(3),
                reader.GetInt64(4),
                reader.GetInt64(5),
                reader.GetInt64(6),
                reader.GetInt64(7),
                reader.GetInt64(8),
                reader.GetInt64(9),
                reader.GetInt64(10),
                reader.GetInt64(11)));
        }

        return groups;
    }

    private static CatalogGlobalStats BuildGlobalStats(IReadOnlyList<StatsGroup> groups, double baselineLoudness)
    {
        var videos = groups.Where(group => !group.IsPhoto).ToList();
        var photos = groups.Where(group => group.IsPhoto).ToList();
        var totalVideos = ToCount(videos.Sum(group => group.Total));
        var totalPhotos = ToCount(photos.Sum(group => group.Total));
        var uniquePlayedMedia = ToCount(groups.Sum(group => group.Played));
        return new CatalogGlobalStats
        {
            TotalVideos = totalVideos,
            TotalPhotos = totalPhotos,
            TotalMedia = totalVideos + totalPhotos,
            Favorites = ToCount(groups.Sum(group => group.Favorites)),
            Blacklisted = ToCount(groups.Sum(group => group.Blacklisted)),
            Rated = ToCount(groups.Sum(group => group.Rated)),
            UniquePlayedMedia = uniquePlayedMedia,
            NeverPlayedMedia = Math.Max(0, totalVideos + totalPhotos - uniquePlayedMedia),
            TotalPlays = ToCount(groups.Sum(group => group.Plays)),
            VideosWithAudio = ToCount(videos.Sum(group => group.WithAudio)),
            VideosWithoutAudio = ToCount(videos.Sum(group => group.WithoutAudio)),
            BaselineLoudnessLufs = baselineLoudness
        };
    }

    private static double ReadBaselineLoudness(SqliteConnection connection)
    {
        using var command = connection.CreateCommand();
        command.CommandText = $"""
            SELECT integrated_loudness
            FROM items
            WHERE media_type = 0
              AND has_audio = 1
              AND integrated_loudness IS NOT NULL
              AND {InEnabledSourceSql}
            ORDER BY integrated_loudness ASC;
            """;
        var values = new List<double>();
        using (var reader = command.ExecuteReader())
        {
            while (reader.Read())
            {
                values.Add(reader.GetDouble(0));
            }
        }

        if (values.Count == 0)
        {
            return DefaultBaselineLoudnessLufs;
        }

        var index = (int)Math.Ceiling(values.Count * 0.75d) - 1;
        index = Math.Clamp(index, 0, values.Count - 1);
        return values[index];
    }

    private static List<CatalogSourceStats> BuildSourceStats(SqliteConnection connection, IReadOnlyList<StatsGroup> groups)
    {
        using var command = connection.CreateCommand();
        command.CommandText = """
            SELECT id, root_path, display_name, is_enabled, media_types, contents
            FROM sources
            WHERE TRIM(id) != '';
            """;
        using var reader = command.ExecuteReader();
        var sources = new List<CatalogSourceStats>();
        while (reader.Read())
        {
            var sourceId = reader.GetString(0);
            var videos = groups
                .Where(group => !group.IsPhoto && string.Equals(group.SourceId, sourceId, StringComparison.OrdinalIgnoreCase))
                .ToList();
            var photos = groups
                .Where(group => group.IsPhoto && string.Equals(group.SourceId, sourceId, StringComparison.OrdinalIgnoreCase))
                .ToList();
            var totalVideos = ToCount(videos.Sum(group => group.Total));
            var totalPhotos = ToCount(photos.Sum(group => group.Total));
            var durationSeconds = videos.Sum(group => group.DurationSeconds);
            sources.Add(new CatalogSourceStats
            {
                SourceId = sourceId,
                RootPath = reader.GetString(1),
                DisplayName = reader.IsDBNull(2) ? null : reader.GetString(2),
                IsEnabled = reader.GetInt64(3) != 0,
                MediaTypes = reader.GetString(4),
                Contents = reader.GetString(5),
                TotalVideos = totalVideos,
                TotalPhotos = totalPhotos,
                TotalMedia = totalVideos + totalPhotos,
                VideosWithAudio = ToCount(videos.Sum(group => group.WithAudio)),
                VideosWithoutAudio = ToCount(videos.Sum(group => group.WithoutAudio)),
                TotalDurationSeconds = durationSeconds,
                AverageDurationSeconds = AverageDurationSeconds(durationSeconds, videos.Sum(group => group.DurationCount))
            });
        }

        return [.. LibrarySourcePath.OrderByName(sources, source => source.DisplayName, source => source.RootPath)];
    }

    private static double? AverageDurationSeconds(long sumWholeSeconds, long count)
    {
        if (count <= 0)
        {
            return null;
        }

        var averageTicks = (long)(sumWholeSeconds * (double)TimeSpan.TicksPerSecond / count);
        return TimeSpan.FromTicks(averageTicks).TotalSeconds;
    }

    private static int ToCount(long value) => Convert.ToInt32(value, CultureInfo.InvariantCulture);

    private static string FormatUtc(DateTime value)
    {
        var utc = value.Kind == DateTimeKind.Utc ? value : DateTime.SpecifyKind(value, DateTimeKind.Utc);
        return utc.ToString("o", CultureInfo.InvariantCulture);
    }
}

public sealed class CatalogTagEditorRead
{
    public List<LibraryCatalogCategory> Categories { get; init; } = [];
    public List<LibraryCatalogTag> Tags { get; init; } = [];

    /// <summary>Each tag the named items hold and how many of them hold it.</summary>
    public List<CatalogTagItemCount> TagCounts { get; init; } = [];

    /// <summary>How many of the named items are in the library.</summary>
    public int ItemCount { get; init; }
}

public readonly record struct CatalogTagItemCount(string TagId, int ItemCount);

public sealed class CatalogLibraryStats
{
    public CatalogGlobalStats Global { get; init; } = new();
    public List<CatalogSourceStats> Sources { get; init; } = [];
}

public sealed class CatalogGlobalStats
{
    public int TotalVideos { get; init; }
    public int TotalPhotos { get; init; }
    public int TotalMedia { get; init; }
    public int Favorites { get; init; }
    public int Blacklisted { get; init; }
    public int Rated { get; init; }
    public int UniquePlayedMedia { get; init; }
    public int NeverPlayedMedia { get; init; }
    public int TotalPlays { get; init; }
    public int VideosWithAudio { get; init; }
    public int VideosWithoutAudio { get; init; }
    public double BaselineLoudnessLufs { get; init; } = -18.0;
}

public sealed class CatalogSourceStats
{
    public string SourceId { get; init; } = string.Empty;
    public string RootPath { get; init; } = string.Empty;
    public string? DisplayName { get; init; }
    public bool IsEnabled { get; init; } = true;
    public string MediaTypes { get; init; } = SourceMediaTypes.All;
    public string Contents { get; init; } = SourceContents.Any;
    public int TotalVideos { get; init; }
    public int TotalPhotos { get; init; }
    public int TotalMedia { get; init; }
    public int VideosWithAudio { get; init; }
    public int VideosWithoutAudio { get; init; }
    public double TotalDurationSeconds { get; init; }
    public double? AverageDurationSeconds { get; init; }
}

public sealed class CatalogItemState
{
    public string Id { get; init; } = string.Empty;
    public string FullPath { get; init; } = string.Empty;
    public bool IsFavorite { get; init; }
    public bool IsBlacklisted { get; init; }
    public int PlayCount { get; init; }
    public DateTime? LastPlayedUtc { get; init; }
    public DateTime? PreviousLastPlayedUtc { get; init; }

    /// <summary>The rating in half stars, or null for none (see <see cref="ItemRating"/>).</summary>
    public int? RatingHalfStars { get; init; }
}

/// <summary>Where a video was left: the place, the player's duration it was saved against, and when it was saved.</summary>
public sealed record CatalogResumePosition(TimeSpan Position, TimeSpan Duration, DateTime SavedUtc);

/// <summary>A clear of places: how many of the named items are in the library, and the ids of those whose place it cleared.</summary>
public sealed record CatalogResumePositionsClear(int Count, IReadOnlyList<string> ClearedItemIds);

/// <summary>
/// A playback stats clear: how many of the named items, or with every item, how many items, are in the library, and how
/// many of them had stats to clear.
/// </summary>
public readonly record struct CatalogPlaybackStatsClear(int Count, int Changed);

/// <summary>
/// How many of the named items are in the library, and how many of them are favorites, are blacklisted, have playback
/// stats to clear, and are in enabled sources of movies, which TMDB's fetch reads.
/// </summary>
public readonly record struct CatalogItemSummary(int Count, int FavoriteCount, int BlacklistedCount, int PlayedCount, int InMovieSourceCount);

/// <summary>
/// A number field across several items: the value every one of them has, null when none has one, or, with
/// <see cref="Mixed"/>, null because they differ, some having one and some not included.
/// </summary>
public readonly record struct CatalogSharedNumber(bool Mixed, long? Value);

/// <summary>A text field across several items, as <see cref="CatalogSharedNumber"/> is a number field.</summary>
public readonly record struct CatalogSharedText(bool Mixed, string? Value);

/// <summary>
/// The figures the Info tab shows of several items together. Times are UTC ticks as the catalog stores them, the
/// rating is in half stars, has audio is 1 or 0 among the videos, and the release date is its YYYY-MM-DD text.
/// </summary>
public sealed class CatalogItemDetails
{
    public static CatalogItemDetails None { get; } = new();

    public long PlayCount { get; init; }
    public DateTime? LastPlayedUtc { get; init; }
    public int VideoCount { get; init; }

    /// <summary>The videos' known durations added up.</summary>
    public long DurationTicks { get; init; }

    public CatalogSharedNumber DateAddedUtc { get; init; }
    public CatalogSharedNumber DateCreatedUtc { get; init; }
    public CatalogSharedNumber RatingHalfStars { get; init; }
    public CatalogSharedNumber HasAudio { get; init; }
    public CatalogSharedText ReleaseDate { get; init; }
    public CatalogSharedText Title { get; init; }

    /// <summary>The ids of the tags every one of the items has.</summary>
    public IReadOnlyList<string> SharedTagIds { get; init; } = [];
}

/// <summary>The flag a bulk change sets or clears.</summary>
public enum CatalogItemFlag
{
    Favorite,
    Blacklist
}

/// <summary>One item's favorite and blacklist before and after a favorite or blacklist change.</summary>
public sealed class CatalogItemFlagChange
{
    public string Id { get; init; } = string.Empty;
    public string FullPath { get; init; } = string.Empty;

    /// <summary>The item's title, or null without one, so the change can name the item as the app does.</summary>
    public string? Title { get; init; }

    /// <summary>The source the item is in, so a profile that hides it can leave the change out.</summary>
    public string SourceId { get; init; } = string.Empty;

    public bool IsFavorite { get; init; }
    public bool IsBlacklisted { get; init; }
    public bool PreviousIsFavorite { get; init; }
    public bool PreviousIsBlacklisted { get; init; }

    public bool Changed => IsFavorite != PreviousIsFavorite || IsBlacklisted != PreviousIsBlacklisted;
}

/// <summary>One item's metadata before and after a metadata change.</summary>
public sealed class CatalogItemMetadataChange
{
    public string Id { get; init; } = string.Empty;
    public string FullPath { get; init; } = string.Empty;

    /// <summary>The source the item is in, so a profile that hides it can leave the change out.</summary>
    public string SourceId { get; init; } = string.Empty;

    public ItemMetadata Metadata { get; init; } = ItemMetadata.None;
    public ItemMetadata PreviousMetadata { get; init; } = ItemMetadata.None;

    public bool Changed => Metadata != PreviousMetadata;
}

/// <summary>A video in an enabled source of movies, with what its metadata was last fetched from TMDB for.</summary>
public sealed class CatalogTmdbItem
{
    public string Id { get; init; } = string.Empty;
    public string FullPath { get; init; } = string.Empty;

    /// <summary>The TMDB id its metadata was last fetched for, or null until it's fetched.</summary>
    public int? TmdbId { get; init; }

    /// <summary>The edition its path named at that fetch, or null for none.</summary>
    public string? TmdbEdition { get; init; }

    public DateTime? TmdbFetchedUtc { get; init; }

    /// <summary>TMDB's path of the movie's poster at that fetch, or null for none.</summary>
    public string? TmdbPosterPath { get; init; }
}

/// <summary>What TMDB's fetch found for a movie, as <see cref="LibraryCatalogSession.WriteTmdbMovie"/> writes it.</summary>
public sealed class CatalogTmdbMovie
{
    /// <summary>The TMDB id it was fetched for.</summary>
    public int TmdbId { get; init; }

    /// <summary>The edition its path named, or null for none.</summary>
    public string? Edition { get; init; }

    /// <summary>TMDB's path of its poster, or null for none.</summary>
    public string? PosterPath { get; init; }

    /// <summary>Its title, stored as given, and release date, each null to clear it.</summary>
    public ItemMetadata Metadata { get; init; } = ItemMetadata.None;

    /// <summary>
    /// Its tags in each of the categories the fetch fills, by the category's name, each name trimmed and not blank: every
    /// category whose tags the fetch replaces, with no names to take the movie's tags there away.
    /// </summary>
    public IReadOnlyList<CatalogTmdbTagNames> Tags { get; init; } = [];
}

/// <summary>A category's name, and the names of the movie's tags in it, in order.</summary>
public sealed record CatalogTmdbTagNames(string Category, IReadOnlyList<string> Names);

/// <summary>What writing a fetched movie changed.</summary>
public sealed class CatalogTmdbMovieChange
{
    /// <summary>The movie's metadata before and after.</summary>
    public CatalogItemMetadataChange Metadata { get; init; } = new();

    /// <summary>The ids of the tags the movie gained.</summary>
    public IReadOnlyList<string> AddedTagIds { get; init; } = [];

    /// <summary>The ids of the tags the movie lost.</summary>
    public IReadOnlyList<string> RemovedTagIds { get; init; } = [];

    /// <summary>Whether the write added a tag or a category to the catalog.</summary>
    public bool CreatedTagsOrCategories { get; init; }

    public bool TagsChanged => AddedTagIds.Count > 0 || RemovedTagIds.Count > 0;

    /// <summary>Whether the movie's metadata or tags changed, apart from what it was fetched for.</summary>
    public bool Changed => Metadata.Changed || TagsChanged;
}

/// <summary>One item's rating, in half stars or null for none, before and after a rating change.</summary>
public sealed class CatalogItemRatingChange
{
    public string Id { get; init; } = string.Empty;
    public string FullPath { get; init; } = string.Empty;

    /// <summary>The item's title, or null without one, so the change can name the item as the app does.</summary>
    public string? Title { get; init; }

    /// <summary>The source the item is in, so a profile that hides it can leave the change out.</summary>
    public string SourceId { get; init; } = string.Empty;

    public int? RatingHalfStars { get; init; }
    public int? PreviousRatingHalfStars { get; init; }

    public bool Changed => RatingHalfStars != PreviousRatingHalfStars;
}

public sealed class CatalogPlaybackItem
{
    public string Id { get; init; } = string.Empty;
    public string FullPath { get; init; } = string.Empty;
    public string FileName { get; init; } = string.Empty;
    public int MediaType { get; init; }
    public long? DurationTicks { get; init; }
    public bool IsFavorite { get; init; }
    public bool IsBlacklisted { get; init; }
    public bool IsSourceEnabled { get; init; }
    public double? IntegratedLoudness { get; init; }
    public double? PeakDb { get; init; }
    public int? RatingHalfStars { get; init; }

    /// <summary>The item's title, or null without one.</summary>
    public string? Title { get; init; }
}

public enum CatalogAutoTagScanScope
{
    All,
    EnabledSources
}

public enum CatalogDuplicateScanScope
{
    All,
    EnabledSources,
    Source
}

public sealed class CatalogAutoTagScanItem
{
    public string Id { get; init; } = string.Empty;
    public string FullPath { get; init; } = string.Empty;
    public string RelativePath { get; init; } = string.Empty;
    public string FileName { get; init; } = string.Empty;
    public List<string> TagIds { get; init; } = [];
}

public sealed class CatalogDuplicateScanItem
{
    public string Id { get; init; } = string.Empty;
    public string FullPath { get; init; } = string.Empty;
    public string SourceId { get; init; } = string.Empty;
    public string? Fingerprint { get; init; }
    public int? FingerprintStatus { get; init; }
    public bool IsFavorite { get; init; }
    public bool IsBlacklisted { get; init; }
    public int PlayCount { get; init; }
    public int? RatingHalfStars { get; init; }
    public DateTime? LastWriteTimeUtc { get; init; }
    public long? FileSizeBytes { get; init; }
    public List<string> TagIds { get; init; } = [];
}

public sealed class CatalogNameSortKeyWork
{
    public IReadOnlyList<CatalogNameSortKeyItem> Items { get; init; } = [];

    /// <summary>The stored key version differs, so every item is listed and the version is written after.</summary>
    public bool VersionChanged { get; init; }
}

/// <summary>An item whose name sort key needs computing, with the name it sorts by: its title, or else its file's name.</summary>
public readonly record struct CatalogNameSortKeyItem(string Id, string Name);

public sealed class CatalogStoredItem
{
    public string Id { get; init; } = string.Empty;
    public string FullPath { get; init; } = string.Empty;
}

public sealed class CatalogRefreshSource
{
    public string Id { get; init; } = string.Empty;
    public string RootPath { get; init; } = string.Empty;
    public bool IsEnabled { get; init; }
    public string MediaTypes { get; init; } = SourceMediaTypes.All;
    public string Contents { get; init; } = SourceContents.Any;
}

public sealed class CatalogRefreshItem
{
    public string Id { get; set; } = string.Empty;
    public string SourceId { get; set; } = string.Empty;
    public string FullPath { get; set; } = string.Empty;
    public int MediaType { get; set; }
    public long? DurationTicks { get; set; }
    public bool? HasAudio { get; set; }
    public double? IntegratedLoudness { get; set; }
    public double? PeakDb { get; set; }
    public string? Fingerprint { get; set; }
    public string FingerprintAlgorithm { get; set; } = string.Empty;
    public int FingerprintVersion { get; set; } = 1;
    public long? FileSizeBytes { get; set; }
    public DateTime? LastWriteTimeUtc { get; set; }
    public DateTime? FingerprintLastUtc { get; set; }
    public int? FingerprintStatus { get; set; }
    public string? LoudnessError { get; set; }
    public string? ThumbnailRevision { get; set; }
    public int? ThumbnailWidth { get; set; }
    public int? ThumbnailHeight { get; set; }

    /// <summary>The loudness analysis version the stored loudness and peak were scanned under, or 0 before any scan recorded one.</summary>
    public int LoudnessAnalysisVersion { get; set; }

    /// <summary>Whether its fingerprint is known to be its file's, so that a file elsewhere can be matched with it.</summary>
    public bool HasReadyFingerprint => FingerprintStatus == 1 && !string.IsNullOrWhiteSpace(Fingerprint);

    /// <summary>The stamp of the file its stored probe result was read from, or null when it has no result.</summary>
    public FileStamp? ProbeStamp { get; set; }

    /// <summary>
    /// Whether its stored probe result was read from its file as the catalog last saw it, by its size and write time,
    /// which the refresh's fingerprint stage reads from disk.
    /// </summary>
    public bool HasCurrentProbe => ProbeStamp is { } stamp && stamp.Matches(FileSizeBytes, LastWriteTimeUtc);
}

/// <summary>An item's stored probe result, and the stamp of the file it was read from.</summary>
public sealed record StoredVideoProbe(VideoProbe Probe, FileStamp Stamp);

/// <summary>An item a refresh matched with a file, and what its row takes from that file.</summary>
public sealed record CatalogItemMove(
    string ItemId,
    string SourceId,
    string FullPath,
    string RelativePath,
    string FileName,
    long FileSizeBytes,
    DateTime LastWriteTimeUtc);

public sealed class CatalogAutoTagAssignment
{
    public string TagId { get; init; } = string.Empty;
    public IReadOnlyList<string> ItemIds { get; init; } = [];
}

public sealed class CatalogAutoTagAppliedAssignment
{
    public string TagId { get; init; } = string.Empty;
    public List<string> ChangedItemIds { get; init; } = [];
}

public sealed class CatalogAutoTagApplyResult
{
    public List<CatalogAutoTagAppliedAssignment> Applied { get; init; } = [];
}

/// <summary>What removing a source removed: the ids of its items, and how many profiles' chosen sources named it.</summary>
public sealed class CatalogSourceRemoval
{
    public IReadOnlyList<string> RemovedItemIds { get; init; } = [];
    public int ProfilesChanged { get; init; }
}

