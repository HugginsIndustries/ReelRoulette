using Microsoft.Data.Sqlite;
using ReelRoulette.Core.Filtering;
using ReelRoulette.Core.Library;
using ReelRoulette.Core.Playback;
using ReelRoulette.Server.Services;

namespace ReelRoulette.Core.Tests;

/// <summary>A source, with its media types from schema version 13 and its contents from schema version 14.</summary>
internal sealed record SeedSource(
    string Id,
    string RootPath,
    string? DisplayName = null,
    bool IsEnabled = true,
    string MediaTypes = SourceMediaTypes.All,
    string Contents = SourceContents.Any);

internal sealed record SeedCategory(string Id, string Name, int SortOrder);

/// <summary>A tag, with its id from schema version 14. Without one, the seed gives it a new id.</summary>
internal sealed record SeedTag(string Name, string CategoryId = "uncategorized", string? Id = null);

/// <summary>
/// A preset, with its id from schema version 5. Without one, the seed gives it a new id. Its filter is stored as it is
/// given: from schema version 14 it holds its tags by id, as the API gives them.
/// </summary>
internal sealed record SeedPreset(string Name, string FilterStateJson = "{}", string? Id = null);

internal sealed record SeedItem(string Id, string FullPath)
{
    public string SourceId { get; init; } = string.Empty;
    public string RelativePath { get; init; } = string.Empty;
    public string? FileName { get; init; }
    public TimeSpan? Duration { get; init; }
    public bool? HasAudio { get; init; }
    public double? IntegratedLoudness { get; init; }
    public double? PeakDb { get; init; }
    public string? LoudnessError { get; init; }
    public bool IsFavorite { get; init; }
    public bool IsBlacklisted { get; init; }
    public int PlayCount { get; init; }
    public DateTime? LastPlayedUtc { get; init; }

    /// <summary>0 is video, 1 is photo.</summary>
    public int MediaType { get; init; }

    public string? Fingerprint { get; init; }
    public string FingerprintAlgorithm { get; init; } = "SHA-256";
    public int FingerprintVersion { get; init; } = 1;
    public long? FileSizeBytes { get; init; }
    public DateTime? LastWriteTimeUtc { get; init; }
    public DateTime? FingerprintLastUtc { get; init; }

    /// <summary>0 pending, 1 ready, 2 failed, 3 stale.</summary>
    public int? FingerprintStatus { get; init; }

    public string? ThumbnailRevision { get; init; }
    public int? ThumbnailWidth { get; init; }
    public int? ThumbnailHeight { get; init; }

    /// <summary>
    /// The loudness analysis version the item's loudness was scanned under, the current one unless a test sets
    /// another. Schema versions before 4 have no such column and leave it out.
    /// </summary>
    public int LoudnessAnalysisVersion { get; init; } = LibraryCatalogStore.LoudnessAnalysisVersion;

    /// <summary>The rating in half stars, written from schema version 7.</summary>
    public int? RatingHalfStars { get; init; }

    /// <summary>When the file was added to the catalog, written from schema version 9.</summary>
    public DateTime? DateAddedUtc { get; init; }

    /// <summary>The item's metadata, written from schema version 14, whose name sort key is the title's when it has one.</summary>
    public ItemMetadata Metadata { get; init; } = ItemMetadata.None;

    /// <summary>
    /// The item's tags by name. From schema version 14 each is the seeded tag of its name, ignoring case, or else a new
    /// tag in Uncategorized, as the 13 to 14 step makes one.
    /// </summary>
    public IReadOnlyList<string> Tags { get; init; } = [];

    /// <summary>
    /// The TMDB id, edition, and time its metadata was last fetched for, and the movie's poster path then, written from
    /// schema version 14, all null until it's fetched.
    /// </summary>
    public int? TmdbId { get; init; }

    public string? TmdbEdition { get; init; }
    public DateTime? TmdbFetchedUtc { get; init; }
    public string? TmdbPosterPath { get; init; }

    /// <summary>The video's stored probe result, written from schema version 15, with the stamp of the file it was read from.</summary>
    public VideoProbe? Probe { get; init; }

    public FileStamp ProbeStamp { get; init; }
}

/// <summary>
/// Writes a current-schema <c>library.db</c> with SQL so tests start from a known catalog, or one at an older
/// shipped schema version for upgrade tests. A test checks that the current schema (tables, columns with types,
/// indexes, and user version) matches a catalog the store creates. Each older version's tables are kept as that
/// version shipped them.
/// </summary>
internal static class CatalogSeed
{
    public const string UncategorizedCategoryId = "uncategorized";

    /// <summary>
    /// Creates <c>library.db</c> in <paramref name="directory"/>. It must not exist yet.
    /// An Uncategorized category is added when <paramref name="categories"/> has none, as in every catalog.
    /// </summary>
    public static void Write(
        string directory,
        IEnumerable<SeedSource>? sources = null,
        IEnumerable<SeedItem>? items = null,
        IEnumerable<SeedCategory>? categories = null,
        IEnumerable<SeedTag>? tags = null,
        IEnumerable<SeedPreset>? presets = null)
    {
        WriteSchemaVersion(directory, LibraryCatalogStore.SchemaVersion, sources, items, categories, tags, presets);
    }

    /// <summary>As <see cref="Write"/>, at schema version 2: no name sort key and the old item tag index.</summary>
    public static void WriteSchema2(
        string directory,
        IEnumerable<SeedSource>? sources = null,
        IEnumerable<SeedItem>? items = null,
        IEnumerable<SeedCategory>? categories = null,
        IEnumerable<SeedTag>? tags = null,
        IEnumerable<SeedPreset>? presets = null)
    {
        WriteSchemaVersion(directory, 2, sources, items, categories, tags, presets);
    }

    /// <summary>
    /// As <see cref="Write"/>, at <paramref name="schemaVersion"/>, with that version's tables. It throws for a
    /// version it has no tables for, so a schema version bump fails the upgrade tests until the version it
    /// replaced gets its tables here.
    /// </summary>
    public static void WriteSchemaVersion(
        string directory,
        int schemaVersion,
        IEnumerable<SeedSource>? sources = null,
        IEnumerable<SeedItem>? items = null,
        IEnumerable<SeedCategory>? categories = null,
        IEnumerable<SeedTag>? tags = null,
        IEnumerable<SeedPreset>? presets = null)
    {
        var schema = schemaVersion switch
        {
            2 => Schema2,
            3 => Schema3,
            4 => Schema4,
            5 => Schema5,
            6 => Schema6,
            7 => Schema7,
            8 => Schema8,
            9 => Schema9,
            10 => Schema10,
            11 => Schema11,
            12 => Schema12,
            13 => Schema13,
            14 => Schema14,
            15 => Schema15,
            _ => throw new ArgumentOutOfRangeException(nameof(schemaVersion), schemaVersion, "The seed has no tables for this schema version.")
        };

        Directory.CreateDirectory(directory);
        var databasePath = Path.Combine(directory, "library.db");
        if (File.Exists(databasePath))
        {
            throw new InvalidOperationException($"{databasePath} already exists.");
        }

        var categoryRows = (categories ?? []).ToList();
        if (!categoryRows.Any(category => category.Id == UncategorizedCategoryId))
        {
            categoryRows.Add(new SeedCategory(UncategorizedCategoryId, "Uncategorized", int.MaxValue));
        }

        using (var connection = new SqliteConnection(new SqliteConnectionStringBuilder
        {
            DataSource = databasePath,
            Mode = SqliteOpenMode.ReadWriteCreate,
            Pooling = false
        }.ToString()))
        {
            connection.Open();
            Execute(connection, "PRAGMA journal_mode=WAL;");
            Execute(connection, "BEGIN;");
            Execute(connection, schema);

            foreach (var (source, position) in (sources ?? []).Select((row, index) => (row, index)))
            {
                Execute(
                    connection,
                    "INSERT INTO sources VALUES ($id, $position, $root, $rootFold, $display, $enabled" +
                    (schemaVersion >= 13 ? ", $mediaTypes" : string.Empty) +
                    (schemaVersion >= 14 ? ", $contents);" : ");"),
                    ("$id", source.Id),
                    ("$position", position),
                    ("$root", source.RootPath),
                    ("$rootFold", Fold(source.RootPath)),
                    ("$display", source.DisplayName),
                    ("$enabled", source.IsEnabled ? 1 : 0),
                    ("$mediaTypes", source.MediaTypes),
                    ("$contents", source.Contents));
            }

            foreach (var (category, position) in categoryRows.Select((row, index) => (row, index)))
            {
                Execute(
                    connection,
                    "INSERT INTO categories (id, position, name, sort_order) VALUES ($id, $position, $name, $sort);",
                    ("$id", category.Id),
                    ("$position", position),
                    ("$name", category.Name),
                    ("$sort", category.SortOrder));
            }

            var tagRows = (tags ?? []).ToList();
            if (schemaVersion >= 14)
            {
                // Each item tag name no seeded tag has becomes a tag in Uncategorized, after the seeded ones.
                foreach (var name in (items ?? []).SelectMany(item => item.Tags))
                {
                    if (!tagRows.Any(tag => Fold(tag.Name) == Fold(name)))
                    {
                        tagRows.Add(new SeedTag(name));
                    }
                }
            }

            var tagIdByFold = new Dictionary<string, string>(StringComparer.Ordinal);
            foreach (var (tag, position) in tagRows.Select((row, index) => (row, index)))
            {
                if (schemaVersion >= 14)
                {
                    var id = tag.Id ?? Guid.NewGuid().ToString();
                    tagIdByFold.TryAdd(Fold(tag.Name), id);
                    Execute(
                        connection,
                        "INSERT INTO tags (id, position, name, name_fold, category_id) VALUES ($id, $position, $name, $fold, $category);",
                        ("$id", id),
                        ("$position", position),
                        ("$name", tag.Name),
                        ("$fold", Fold(tag.Name)),
                        ("$category", tag.CategoryId));
                    continue;
                }

                Execute(
                    connection,
                    "INSERT INTO tags (position, name, name_fold, category_id) VALUES ($position, $name, $fold, $category);",
                    ("$position", position),
                    ("$name", tag.Name),
                    ("$fold", Fold(tag.Name)),
                    ("$category", tag.CategoryId));
            }

            foreach (var (item, position) in (items ?? []).Select((row, index) => (row, index)))
            {
                var fileName = item.FileName ?? Path.GetFileName(item.FullPath);
                var laterColumns = (schemaVersion >= 14 ? ", name_sort_key" : schemaVersion >= 3 ? ", file_name_sort_key" : string.Empty) +
                                   (schemaVersion >= 4 ? ", loudness_analysis_version" : string.Empty) +
                                   (schemaVersion >= 7 ? ", rating" : string.Empty) +
                                   (schemaVersion >= 9 ? ", date_added_utc" : string.Empty) +
                                   (schemaVersion >= 14 ? ", title, title_fold, release_date, tmdb_id, tmdb_edition, tmdb_fetched_utc, tmdb_poster_path" : string.Empty) +
                                   (schemaVersion >= 15 ? ", probe, probe_file_size_bytes, probe_last_write_time_utc" : string.Empty);
                var laterValues = (schemaVersion >= 3 ? ", $nameKey" : string.Empty) +
                                  (schemaVersion >= 4 ? ", $loudnessVersion" : string.Empty) +
                                  (schemaVersion >= 7 ? ", $rating" : string.Empty) +
                                  (schemaVersion >= 9 ? ", $added" : string.Empty) +
                                  (schemaVersion >= 14 ? ", $title, $titleFold, $releaseDate, $tmdbId, $tmdbEdition, $tmdbFetched, $tmdbPoster" : string.Empty) +
                                  (schemaVersion >= 15 ? ", $probe, $probeSize, $probeWrite" : string.Empty);
                var title = schemaVersion >= 14 ? item.Metadata.Title : null;
                Execute(
                    connection,
                    $"""
                    INSERT INTO items (
                        id, position, source_id, full_path, full_path_fold, relative_path, relative_path_fold,
                        file_name, file_name_fold, duration_ticks, has_audio, integrated_loudness, peak_db,
                        is_favorite, is_blacklisted, play_count, last_played_utc, media_type, fingerprint,
                        fingerprint_algorithm, fingerprint_version, file_size_bytes, last_write_time_utc,
                        fingerprint_last_utc, fingerprint_status, loudness_error,
                        thumbnail_revision, thumbnail_width, thumbnail_height{laterColumns})
                    VALUES (
                        $id, $position, $source, $full, $fullFold, $relative, $relativeFold,
                        $file, $fileFold, $duration, $audio, $loudness, $peak,
                        $favorite, $blacklisted, $plays, $played, $media, $fingerprint,
                        $algorithm, $fpVersion, $size, $write, $fpLast, $fpStatus, $loudnessError,
                        $thumbRevision, $thumbWidth, $thumbHeight{laterValues});
                    """,
                    ("$id", item.Id),
                    ("$position", position),
                    ("$source", item.SourceId),
                    ("$full", item.FullPath),
                    ("$fullFold", Fold(item.FullPath)),
                    ("$relative", item.RelativePath),
                    ("$relativeFold", Fold(item.RelativePath)),
                    ("$file", fileName),
                    ("$fileFold", Fold(fileName)),
                    ("$duration", item.Duration?.Ticks),
                    ("$audio", item.HasAudio switch { true => 1, false => 0, _ => null }),
                    ("$loudness", item.IntegratedLoudness),
                    ("$peak", item.PeakDb),
                    ("$favorite", item.IsFavorite ? 1 : 0),
                    ("$blacklisted", item.IsBlacklisted ? 1 : 0),
                    ("$plays", item.PlayCount),
                    ("$played", item.LastPlayedUtc?.ToUniversalTime().Ticks),
                    ("$media", item.MediaType),
                    ("$fingerprint", item.Fingerprint),
                    ("$algorithm", item.FingerprintAlgorithm),
                    ("$fpVersion", item.FingerprintVersion),
                    ("$size", item.FileSizeBytes),
                    ("$write", item.LastWriteTimeUtc?.ToUniversalTime().Ticks),
                    ("$fpLast", item.FingerprintLastUtc?.ToUniversalTime().Ticks),
                    ("$fpStatus", item.FingerprintStatus),
                    ("$loudnessError", item.LoudnessError),
                    ("$thumbRevision", item.ThumbnailRevision),
                    ("$thumbWidth", item.ThumbnailWidth),
                    ("$thumbHeight", item.ThumbnailHeight),
                    ("$nameKey", LibraryCatalogNameSortKey.Compute(ItemMetadata.SortName(title, fileName))),
                    ("$loudnessVersion", item.LoudnessAnalysisVersion),
                    ("$rating", item.RatingHalfStars),
                    ("$added", item.DateAddedUtc?.ToUniversalTime().Ticks),
                    ("$title", title),
                    ("$titleFold", title == null ? null : Fold(title)),
                    ("$releaseDate", item.Metadata.ReleaseDate is { } releaseDate ? FilterDateRange.DayText(releaseDate) : null),
                    ("$tmdbId", item.TmdbId),
                    ("$tmdbEdition", item.TmdbEdition),
                    ("$tmdbFetched", item.TmdbFetchedUtc?.ToUniversalTime().Ticks),
                    ("$tmdbPoster", item.TmdbPosterPath),
                    ("$probe", item.Probe?.ToStoredJson()),
                    ("$probeSize", item.Probe is null ? null : item.ProbeStamp.SizeBytes),
                    ("$probeWrite", item.Probe is null ? null : item.ProbeStamp.LastWriteTimeUtc?.ToUniversalTime().Ticks));

                if (schemaVersion >= 14)
                {
                    foreach (var (tagId, tagPosition) in item.Tags.Select(name => tagIdByFold[Fold(name)]).Distinct().Select((row, index) => (row, index)))
                    {
                        Execute(
                            connection,
                            "INSERT INTO item_tags (item_id, tag_id, position) VALUES ($item, $tag, $position);",
                            ("$item", item.Id),
                            ("$tag", tagId),
                            ("$position", tagPosition));
                    }

                    continue;
                }

                foreach (var (name, tagPosition) in item.Tags.Select((row, index) => (row, index)))
                {
                    Execute(
                        connection,
                        "INSERT INTO item_tags VALUES ($item, $position, $name, $fold);",
                        ("$item", item.Id),
                        ("$position", tagPosition),
                        ("$name", name),
                        ("$fold", Fold(name)));
                }
            }

            foreach (var (preset, position) in (presets ?? []).Select((row, index) => (row, index)))
            {
                if (schemaVersion >= 5)
                {
                    var content = schemaVersion >= 12 ? "content" : "filter_state";
                    Execute(
                        connection,
                        $"INSERT INTO presets (position, name, name_fold, {content}, id) VALUES ($position, $name, $fold, $filter, $id);",
                        ("$position", position),
                        ("$name", preset.Name),
                        ("$fold", Fold(preset.Name)),
                        ("$filter", preset.FilterStateJson),
                        ("$id", preset.Id ?? Guid.NewGuid().ToString()));
                    continue;
                }

                Execute(
                    connection,
                    "INSERT INTO presets (position, name, name_fold, filter_state) VALUES ($position, $name, $fold, $filter);",
                    ("$position", position),
                    ("$name", preset.Name),
                    ("$fold", Fold(preset.Name)),
                    ("$filter", preset.FilterStateJson));
            }

            Execute(connection, "INSERT INTO catalog_meta VALUES ('revision', '0');");
            if (schemaVersion >= 3)
            {
                Execute(
                    connection,
                    "INSERT INTO catalog_meta VALUES ('name_sort_key_version', $version);",
                    ("$version", LibraryCatalogNameSortKey.Version.ToString(System.Globalization.CultureInfo.InvariantCulture)));
            }

            Execute(connection, $"PRAGMA user_version = {schemaVersion};");
            Execute(connection, "COMMIT;");
            Execute(connection, "PRAGMA wal_checkpoint(TRUNCATE);");
        }
    }

    /// <summary>
    /// Writes a catalog as <paramref name="fileName"/> in <paramref name="directory"/> and stamps it with
    /// <paramref name="userVersion"/>. A version from the oldest shipped one to the current one has that
    /// version's tables; any other version has the current ones, and above the current version it also gains
    /// one <c>items</c> column, as a later schema would. The file is closed cleanly, so no sidecar files
    /// remain. A live catalog is in WAL mode; <paramref name="standalone"/> writes it in rollback-journal mode,
    /// as backups and replace files are.
    /// </summary>
    public static string WriteAtVersion(
        string directory,
        int userVersion,
        string fileName = "library.db",
        IEnumerable<SeedItem>? items = null,
        bool standalone = false,
        IEnumerable<SeedPreset>? presets = null,
        IEnumerable<SeedSource>? sources = null)
    {
        Directory.CreateDirectory(directory);
        var staging = Path.Combine(Path.GetTempPath(), "rr-seed-" + Guid.NewGuid().ToString("N"));
        try
        {
            if (userVersion is >= LibraryCatalogStore.OldestUpgradableSchemaVersion and <= LibraryCatalogStore.SchemaVersion)
            {
                WriteSchemaVersion(staging, userVersion, sources, items, presets: presets);
            }
            else
            {
                Write(staging, sources, items, presets: presets);
            }

            var staged = Path.Combine(staging, "library.db");
            using (var connection = new SqliteConnection(new SqliteConnectionStringBuilder
            {
                DataSource = staged,
                Mode = SqliteOpenMode.ReadWrite,
                Pooling = false
            }.ToString()))
            {
                connection.Open();
                if (userVersion > LibraryCatalogStore.SchemaVersion)
                {
                    Execute(connection, "ALTER TABLE items ADD COLUMN later_column TEXT NULL;");
                }

                Execute(connection, $"PRAGMA user_version = {userVersion};");
                Execute(connection, "PRAGMA wal_checkpoint(TRUNCATE);");
                if (standalone)
                {
                    Execute(connection, "PRAGMA journal_mode=DELETE;");
                }
            }

            if (File.Exists(staged + "-wal") || File.Exists(staged + "-shm"))
            {
                throw new InvalidOperationException("The seeded catalog kept a sidecar file.");
            }

            var destination = Path.Combine(directory, fileName);
            File.Move(staged, destination);
            return destination;
        }
        finally
        {
            Directory.Delete(staging, recursive: true);
        }
    }

    /// <summary>
    /// Holds <paramref name="path"/> open so that .NET cannot open it for reading until the handle is
    /// disposed: Windows refuses the share, and on Linux the advisory lock .NET takes blocks other .NET
    /// opens. SQLite on Linux does not use that lock and can still read the file.
    /// </summary>
    public static FileStream HoldUnreadable(string path) =>
        new(path, FileMode.Open, FileAccess.Read, FileShare.None);

    /// <summary>
    /// Holds an exclusive SQLite lock on a rollback-journal catalog (one written with <c>standalone</c>),
    /// so another connection that reads it fails with SQLITE_BUSY until the handle is disposed. Its
    /// header can still be read, and disposing it changes nothing.
    /// </summary>
    public static SqliteConnection HoldBusy(string databasePath)
    {
        var connection = new SqliteConnection(new SqliteConnectionStringBuilder
        {
            DataSource = databasePath,
            Mode = SqliteOpenMode.ReadWrite,
            Pooling = false
        }.ToString());
        connection.Open();
        Execute(connection, "BEGIN EXCLUSIVE;");
        return connection;
    }

    /// <summary>
    /// Holds the write lock on a catalog the server has opened, which it keeps in WAL mode, so a write on another
    /// connection fails once its busy timeout passes, while reads go on. Disposing it changes nothing.
    /// </summary>
    public static SqliteConnection HoldWriteLock(string databasePath)
    {
        var connection = new SqliteConnection(new SqliteConnectionStringBuilder
        {
            DataSource = databasePath,
            Mode = SqliteOpenMode.ReadWrite,
            Pooling = false
        }.ToString());
        connection.Open();
        Execute(connection, "BEGIN IMMEDIATE;");
        return connection;
    }

    /// <summary>
    /// Overwrites the <c>catalog_meta</c> table page of a standalone catalog, so the schema check and
    /// the other tables still read, but reading the revision row fails as corrupt.
    /// </summary>
    public static void CorruptRevisionRow(string databasePath)
    {
        int rootPage;
        using (var connection = new SqliteConnection(new SqliteConnectionStringBuilder
        {
            DataSource = databasePath,
            Mode = SqliteOpenMode.ReadOnly,
            Pooling = false
        }.ToString()))
        {
            connection.Open();
            using var command = connection.CreateCommand();
            command.CommandText = "SELECT rootpage FROM sqlite_master WHERE type = 'table' AND name = 'catalog_meta';";
            rootPage = Convert.ToInt32(command.ExecuteScalar());
        }

        var bytes = File.ReadAllBytes(databasePath);
        var pageSize = (bytes[16] << 8) | bytes[17];
        if (pageSize == 1)
        {
            pageSize = 65536;
        }

        bytes.AsSpan((rootPage - 1) * pageSize, pageSize).Fill(0xFF);
        File.WriteAllBytes(databasePath, bytes);
    }

    /// <summary>
    /// Each item's date added by id, read with SQL, since <see cref="LibraryCatalogStore.Read"/> reads only schema
    /// 2's columns.
    /// </summary>
    public static Dictionary<string, DateTime?> ReadDatesAdded(string databasePath)
    {
        using var connection = new SqliteConnection(new SqliteConnectionStringBuilder
        {
            DataSource = databasePath,
            Mode = SqliteOpenMode.ReadOnly,
            Pooling = false
        }.ToString());
        connection.Open();
        using var command = connection.CreateCommand();
        command.CommandText = "SELECT id, date_added_utc FROM items;";
        using var reader = command.ExecuteReader();
        var dates = new Dictionary<string, DateTime?>(StringComparer.Ordinal);
        while (reader.Read())
        {
            dates[reader.GetString(0)] = reader.IsDBNull(1) ? null : new DateTime(reader.GetInt64(1), DateTimeKind.Utc);
        }

        return dates;
    }

    /// <summary>
    /// The playback history's rows, as "item id at played time" in the round-trip format, sorted, read with SQL, since no
    /// route reads the history.
    /// </summary>
    public static List<string> ReadPlaybackHistory(string databasePath)
    {
        using var connection = new SqliteConnection(new SqliteConnectionStringBuilder
        {
            DataSource = databasePath,
            Mode = SqliteOpenMode.ReadOnly,
            Pooling = false
        }.ToString());
        connection.Open();
        using var command = connection.CreateCommand();
        command.CommandText = "SELECT item_id, played_utc FROM playback_history;";
        using var reader = command.ExecuteReader();
        var rows = new List<string>();
        while (reader.Read())
        {
            rows.Add($"{reader.GetString(0)} at {new DateTime(reader.GetInt64(1), DateTimeKind.Utc):O}");
        }

        rows.Sort(StringComparer.Ordinal);
        return rows;
    }

    /// <summary>
    /// Each playlist's stored entries as "playlist id: item id,item id" in order, by playlist id, read with SQL, since a
    /// playlist read leaves out entries whose item the catalog lacks.
    /// </summary>
    public static List<string> ReadPlaylistEntries(string databasePath)
    {
        using var connection = new SqliteConnection(new SqliteConnectionStringBuilder
        {
            DataSource = databasePath,
            Mode = SqliteOpenMode.ReadOnly,
            Pooling = false
        }.ToString());
        connection.Open();
        using var command = connection.CreateCommand();
        command.CommandText = """
            SELECT playlists.id, playlist_items.item_id
            FROM playlists LEFT JOIN playlist_items ON playlist_items.playlist_id = playlists.id
            ORDER BY playlists.id, playlist_items.position;
            """;
        using var reader = command.ExecuteReader();
        var entries = new List<(string PlaylistId, string? ItemId)>();
        while (reader.Read())
        {
            entries.Add((reader.GetString(0), reader.IsDBNull(1) ? null : reader.GetString(1)));
        }

        return entries
            .GroupBy(entry => entry.PlaylistId)
            .Select(playlist => $"{playlist.Key}: {string.Join(",", playlist.Where(entry => entry.ItemId != null).Select(entry => entry.ItemId))}")
            .ToList();
    }

    /// <summary>
    /// How many playlist entries the catalog stores, whatever playlist each names, read with SQL, so entries a delete left
    /// behind count, though no playlist read finds them.
    /// </summary>
    public static int CountPlaylistEntries(string databasePath)
    {
        using var connection = new SqliteConnection(new SqliteConnectionStringBuilder
        {
            DataSource = databasePath,
            Mode = SqliteOpenMode.ReadOnly,
            Pooling = false
        }.ToString());
        connection.Open();
        using var command = connection.CreateCommand();
        command.CommandText = "SELECT COUNT(*) FROM playlist_items;";
        return Convert.ToInt32(command.ExecuteScalar());
    }

    /// <summary>
    /// Each tag, category, preset, and playlist by name with whether new profiles show it, as "table name=1" in order, and
    /// how many rows the visibility tables hold, read with SQL.
    /// </summary>
    public static (List<string> ShownInNewProfiles, int DifferingRows) ReadVisibility(string databasePath)
    {
        using var connection = new SqliteConnection(new SqliteConnectionStringBuilder
        {
            DataSource = databasePath,
            Mode = SqliteOpenMode.ReadOnly,
            Pooling = false
        }.ToString());
        connection.Open();
        var shown = new List<string>();
        foreach (var table in new[] { "categories", "playlists", "presets", "tags" })
        {
            using var command = connection.CreateCommand();
            command.CommandText = $"SELECT name, shows_in_new_profiles FROM {table} ORDER BY position;";
            using var reader = command.ExecuteReader();
            while (reader.Read())
            {
                shown.Add($"{table} {reader.GetString(0)}={reader.GetInt32(1)}");
            }
        }

        using var count = connection.CreateCommand();
        count.CommandText = """
            SELECT (SELECT COUNT(*) FROM tag_differing_profiles) + (SELECT COUNT(*) FROM category_differing_profiles)
                + (SELECT COUNT(*) FROM preset_differing_profiles) + (SELECT COUNT(*) FROM playlist_differing_profiles);
            """;
        return (shown, Convert.ToInt32(count.ExecuteScalar(), System.Globalization.CultureInfo.InvariantCulture));
    }

    /// <summary>
    /// Each item as "id file name media type play count tag|tag", its tags by name in its order, in catalog order, read
    /// with SQL from a catalog at any shipped schema version: before version 14 an item tag held its own name, and from
    /// it, its tag's id.
    /// </summary>
    public static List<string> DescribeItems(string databasePath)
    {
        using var connection = new SqliteConnection(new SqliteConnectionStringBuilder
        {
            DataSource = databasePath,
            Mode = SqliteOpenMode.ReadOnly,
            Pooling = false
        }.ToString());
        connection.Open();
        var tags = new Dictionary<string, List<string>>(StringComparer.Ordinal);
        using (var command = connection.CreateCommand())
        {
            command.CommandText = "SELECT 1 FROM pragma_table_info('item_tags') WHERE name = 'tag_id';";
            var byId = command.ExecuteScalar() != null;
            command.CommandText = byId
                ? "SELECT item_tags.item_id, tags.name FROM item_tags JOIN tags ON tags.id = item_tags.tag_id ORDER BY item_tags.item_id, item_tags.position;"
                : "SELECT item_id, name FROM item_tags ORDER BY item_id, position;";
            using var reader = command.ExecuteReader();
            while (reader.Read())
            {
                var itemId = reader.GetString(0);
                if (!tags.TryGetValue(itemId, out var names))
                {
                    names = [];
                    tags[itemId] = names;
                }

                names.Add(reader.GetString(1));
            }
        }

        using var items = connection.CreateCommand();
        items.CommandText = "SELECT id, file_name, media_type, play_count FROM items ORDER BY position;";
        using var rows = items.ExecuteReader();
        var described = new List<string>();
        while (rows.Read())
        {
            var id = rows.GetString(0);
            described.Add($"{id} {rows.GetString(1)} {rows.GetInt32(2)} {rows.GetInt32(3)} {string.Join("|", tags.GetValueOrDefault(id) ?? [])}");
        }

        return described;
    }

    /// <summary>The catalog store's case fold; a test keeps the two in step.</summary>
    public static string Fold(string value) => value.ToLowerInvariant();

    private static void Execute(SqliteConnection connection, string sql, params (string Name, object? Value)[] parameters)
    {
        using var command = connection.CreateCommand();
        command.CommandText = sql;
        foreach (var (name, value) in parameters)
        {
            command.Parameters.AddWithValue(name, value ?? DBNull.Value);
        }

        command.ExecuteNonQuery();
    }

    private const string SharedTables = """
        CREATE TABLE sources (
            id TEXT PRIMARY KEY,
            position INTEGER NOT NULL,
            root_path TEXT NOT NULL,
            root_path_fold TEXT NOT NULL,
            display_name TEXT NULL,
            is_enabled INTEGER NOT NULL
        );
        CREATE TABLE categories (
            id TEXT PRIMARY KEY,
            position INTEGER NOT NULL,
            name TEXT NOT NULL,
            sort_order INTEGER NOT NULL
        );
        CREATE TABLE tags (
            position INTEGER PRIMARY KEY,
            name TEXT NOT NULL,
            name_fold TEXT NOT NULL,
            category_id TEXT NOT NULL
        );
        CREATE TABLE item_tags (
            item_id TEXT NOT NULL,
            position INTEGER NOT NULL,
            name TEXT NOT NULL,
            name_fold TEXT NOT NULL,
            PRIMARY KEY (item_id, position)
        );
        CREATE TABLE catalog_meta (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );
        CREATE INDEX idx_sources_root_path_fold ON sources(root_path_fold);
        CREATE INDEX idx_items_full_path_fold ON items(full_path_fold);
        CREATE INDEX idx_items_relative_path_fold ON items(relative_path_fold);
        CREATE INDEX idx_tags_name_fold ON tags(name_fold);
        CREATE INDEX idx_item_tags_name_fold ON item_tags(name_fold);
        """;

    private const string Schema2Presets = """
        CREATE TABLE presets (
            position INTEGER PRIMARY KEY,
            name TEXT NOT NULL,
            name_fold TEXT NOT NULL,
            filter_state TEXT NOT NULL
        );

        """;

    private const string Schema5Presets = """
        CREATE TABLE presets (
            position INTEGER PRIMARY KEY,
            name TEXT NOT NULL,
            name_fold TEXT NOT NULL,
            filter_state TEXT NOT NULL,
            id TEXT NOT NULL DEFAULT ''
        );

        """;

    private const string Schema2ItemColumns = """
            id TEXT PRIMARY KEY,
            position INTEGER NOT NULL,
            source_id TEXT NOT NULL,
            full_path TEXT NOT NULL,
            full_path_fold TEXT NOT NULL,
            relative_path TEXT NOT NULL,
            relative_path_fold TEXT NOT NULL,
            file_name TEXT NOT NULL,
            file_name_fold TEXT NOT NULL,
            duration_ticks INTEGER NULL,
            has_audio INTEGER NULL,
            integrated_loudness REAL NULL,
            peak_db REAL NULL,
            is_favorite INTEGER NOT NULL,
            is_blacklisted INTEGER NOT NULL,
            play_count INTEGER NOT NULL,
            last_played_utc INTEGER NULL,
            media_type INTEGER NOT NULL,
            fingerprint TEXT NULL,
            fingerprint_algorithm TEXT NOT NULL,
            fingerprint_version INTEGER NOT NULL,
            file_size_bytes INTEGER NULL,
            last_write_time_utc INTEGER NULL,
            fingerprint_last_utc INTEGER NULL,
            fingerprint_status INTEGER NULL,
            loudness_error TEXT NULL,
            thumbnail_revision TEXT NULL,
            thumbnail_width INTEGER NULL,
            thumbnail_height INTEGER NULL
        """;

    private const string Schema2 =
        "CREATE TABLE items (\n" + Schema2ItemColumns + "\n);\n" +
        SharedTables + Schema2Presets +
        "CREATE INDEX idx_items_file_name_fold ON items(file_name_fold);\n" +
        "CREATE INDEX idx_item_tags_item_id ON item_tags(item_id);\n";

    private const string Schema3ItemColumns = Schema2ItemColumns + ",\n    file_name_sort_key BLOB NULL";

    private const string Schema4ItemColumns = Schema3ItemColumns + ",\n    loudness_analysis_version INTEGER NOT NULL DEFAULT 0";

    private const string Schema7ItemColumns = Schema4ItemColumns + ",\n    rating INTEGER NULL";

    private const string Schema9ItemColumns = Schema7ItemColumns + ",\n    date_added_utc INTEGER NULL";

    /// <summary>The sort indexes versions 3 to 8 had: every later version's, and the date added's by modified time.</summary>
    private const string Schema3SortIndexes = SortIndexes + "\n" + ModifiedTimeDateAddedIndexes;

    private const string Schema3 = "CREATE TABLE items (\n" + Schema3ItemColumns + "\n);\n" + SharedTables + Schema2Presets + Schema3SortIndexes;

    private const string Schema4 = "CREATE TABLE items (\n" + Schema4ItemColumns + "\n);\n" + SharedTables + Schema2Presets + Schema3SortIndexes;

    private const string Schema5 = "CREATE TABLE items (\n" + Schema4ItemColumns + "\n);\n" + SharedTables + Schema5Presets + Schema3SortIndexes;

    /// <summary>Schema version 6 changed stored values only, so its tables are version 5's.</summary>
    private const string Schema6 = Schema5;

    private const string Schema7 = "CREATE TABLE items (\n" + Schema7ItemColumns + "\n);\n" + SharedTables + Schema5Presets + Schema3SortIndexes;

    /// <summary>Schema version 8 added the rating sort's indexes, so its tables are version 7's.</summary>
    private const string Schema8 = Schema7 + RatingSortIndexes;

    private const string Schema9 =
        "CREATE TABLE items (\n" + Schema9ItemColumns + "\n);\n" + SharedTables + Schema5Presets +
        SortIndexes + "\n" + RatingSortIndexes + "\n" + DateSortIndexes;

    /// <summary>Schema version 10 added the profile tables, with the default profile.</summary>
    private const string Schema10 = Schema9 + "\n" + ProfileTables;

    /// <summary>
    /// Schema version 11 added whether new profiles show each tag, category, and preset, as the last column of each
    /// table, and the visibility tables.
    /// </summary>
    private const string Schema11 = Schema10 + "\n" + VisibilitySchema;

    /// <summary>
    /// Schema version 12 added what each profile keeps, as the last columns of its row and its random picks' tables, and
    /// each preset's kind, as its last column, with its filter renamed to its content.
    /// </summary>
    private const string Schema12 = Schema11 + "\n" + ProfileStateSchema;

    /// <summary>Schema version 13 added each source's media types, as its last column.</summary>
    private const string Schema13 = Schema12 + "\nALTER TABLE sources ADD COLUMN media_types TEXT NOT NULL DEFAULT 'all';";

    /// <summary>
    /// Schema version 14 renamed the name sort key, which every sort index names, and added each item's metadata, as the
    /// last columns of its row, and the release date sort's indexes, and keyed the tag tables by tag id, each tag's name
    /// unique within its category. Then it added each source's contents, as its last column, and each item's last TMDB
    /// fetch, as the last columns of its row.
    /// </summary>
    private const string Schema14 = Schema13 + "\n" +
        """
        ALTER TABLE items RENAME COLUMN file_name_sort_key TO name_sort_key;
        ALTER TABLE items ADD COLUMN title TEXT NULL;
        ALTER TABLE items ADD COLUMN title_fold TEXT NULL;
        ALTER TABLE items ADD COLUMN release_date TEXT NULL;
        CREATE INDEX idx_items_release_date_asc ON items(COALESCE(release_date, ''), name_sort_key);
        CREATE INDEX idx_items_release_date_desc ON items(COALESCE(release_date, '') DESC, name_sort_key);
        DROP TABLE item_tags;
        DROP TABLE tag_differing_profiles;
        DROP TABLE tags;
        CREATE TABLE tags (
            id TEXT PRIMARY KEY,
            position INTEGER NOT NULL,
            name TEXT NOT NULL,
            name_fold TEXT NOT NULL,
            category_id TEXT NOT NULL,
            shows_in_new_profiles INTEGER NOT NULL DEFAULT 1
        );
        CREATE TABLE item_tags (
            item_id TEXT NOT NULL,
            tag_id TEXT NOT NULL,
            position INTEGER NOT NULL,
            PRIMARY KEY (item_id, tag_id)
        ) WITHOUT ROWID;
        CREATE TABLE tag_differing_profiles (
            tag_id TEXT NOT NULL,
            profile_id TEXT NOT NULL,
            PRIMARY KEY (tag_id, profile_id)
        );
        CREATE UNIQUE INDEX idx_tags_category_name_fold ON tags(category_id, name_fold);
        CREATE INDEX idx_item_tags_tag_id ON item_tags(tag_id);
        ALTER TABLE sources ADD COLUMN contents TEXT NOT NULL DEFAULT 'any';
        ALTER TABLE items ADD COLUMN tmdb_id INTEGER NULL;
        ALTER TABLE items ADD COLUMN tmdb_edition TEXT NULL;
        ALTER TABLE items ADD COLUMN tmdb_fetched_utc INTEGER NULL;
        ALTER TABLE items ADD COLUMN tmdb_poster_path TEXT NULL;
        """;

    /// <summary>
    /// Schema version 15 added each video's probe result, as the last columns of its row, where each video was left, the
    /// playback history, and the playlists.
    /// </summary>
    private const string Schema15 = Schema14 + "\n" +
        """
        ALTER TABLE items ADD COLUMN probe TEXT NULL;
        ALTER TABLE items ADD COLUMN probe_file_size_bytes INTEGER NULL;
        ALTER TABLE items ADD COLUMN probe_last_write_time_utc INTEGER NULL;
        CREATE TABLE resume_positions (
            item_id TEXT PRIMARY KEY,
            position_ticks INTEGER NOT NULL,
            duration_ticks INTEGER NOT NULL,
            saved_utc INTEGER NOT NULL
        ) WITHOUT ROWID;
        CREATE TABLE playback_history (
            item_id TEXT NOT NULL,
            played_utc INTEGER NOT NULL
        );
        CREATE INDEX idx_playback_history_item_id ON playback_history(item_id);
        CREATE TABLE playlists (
            id TEXT PRIMARY KEY,
            position INTEGER NOT NULL,
            name TEXT NOT NULL,
            name_fold TEXT NOT NULL,
            filter_preset_id TEXT NULL,
            shows_in_new_profiles INTEGER NOT NULL DEFAULT 1
        );
        CREATE UNIQUE INDEX idx_playlists_name_fold ON playlists(name_fold);
        CREATE TABLE playlist_items (
            playlist_id TEXT NOT NULL,
            position INTEGER NOT NULL,
            item_id TEXT NOT NULL,
            PRIMARY KEY (playlist_id, position)
        ) WITHOUT ROWID;
        CREATE INDEX idx_playlist_items_item_id ON playlist_items(item_id);
        CREATE TABLE playlist_differing_profiles (
            playlist_id TEXT NOT NULL,
            profile_id TEXT NOT NULL,
            PRIMARY KEY (playlist_id, profile_id)
        );
        """;

    private const string ProfileStateSchema =
        """
        ALTER TABLE profiles ADD COLUMN settings TEXT NOT NULL DEFAULT '{}';
        ALTER TABLE profiles ADD COLUMN settings_preset_id TEXT NULL;
        ALTER TABLE profiles ADD COLUMN randomization TEXT NOT NULL DEFAULT '{}';
        ALTER TABLE profiles ADD COLUMN randomization_preset_id TEXT NULL;
        ALTER TABLE profiles ADD COLUMN current_filter TEXT NULL;
        ALTER TABLE profiles ADD COLUMN current_filter_preset_id TEXT NULL;
        ALTER TABLE profiles ADD COLUMN current_filter_unchanged INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE presets RENAME COLUMN filter_state TO content;
        ALTER TABLE presets ADD COLUMN kind TEXT NOT NULL DEFAULT 'filter';
        CREATE TABLE profile_picks (
            profile_id TEXT NOT NULL,
            item_id TEXT NOT NULL,
            picked_utc INTEGER NOT NULL,
            PRIMARY KEY (profile_id, item_id)
        ) WITHOUT ROWID;
        CREATE TABLE profile_recent_picks (
            profile_id TEXT NOT NULL,
            sequence INTEGER NOT NULL,
            item_id TEXT NOT NULL,
            folder_key TEXT NOT NULL,
            PRIMARY KEY (profile_id, sequence)
        ) WITHOUT ROWID;
        """;

    /// <summary>The visibility columns and tables from version 11.</summary>
    private const string VisibilitySchema =
        """
        ALTER TABLE tags ADD COLUMN shows_in_new_profiles INTEGER NOT NULL DEFAULT 1;
        ALTER TABLE categories ADD COLUMN shows_in_new_profiles INTEGER NOT NULL DEFAULT 1;
        ALTER TABLE presets ADD COLUMN shows_in_new_profiles INTEGER NOT NULL DEFAULT 1;
        CREATE TABLE tag_differing_profiles (
            name_fold TEXT NOT NULL,
            profile_id TEXT NOT NULL,
            PRIMARY KEY (name_fold, profile_id)
        );
        CREATE TABLE category_differing_profiles (
            category_id TEXT NOT NULL,
            profile_id TEXT NOT NULL,
            PRIMARY KEY (category_id, profile_id)
        );
        CREATE TABLE preset_differing_profiles (
            preset_id TEXT NOT NULL,
            profile_id TEXT NOT NULL,
            PRIMARY KEY (preset_id, profile_id)
        );
        """;

    /// <summary>The profile tables from version 10, with the default profile the catalog seeds.</summary>
    private const string ProfileTables =
        """
        CREATE TABLE profiles (
            id TEXT PRIMARY KEY,
            position INTEGER NOT NULL,
            name TEXT NOT NULL,
            name_fold TEXT NOT NULL,
            color TEXT NOT NULL,
            follows_all_sources INTEGER NOT NULL,
            default_filter TEXT NULL
        );
        CREATE TABLE profile_sources (
            profile_id TEXT NOT NULL,
            source_id TEXT NOT NULL,
            PRIMARY KEY (profile_id, source_id)
        );
        INSERT INTO profiles VALUES ('default', 0, 'Main', 'main', '#ef7f22', 1, NULL);
        """;

    /// <summary>The sort indexes every version from 3 has.</summary>
    private const string SortIndexes =
        """
        CREATE INDEX idx_items_name_sort ON items(file_name_sort_key);
        CREATE INDEX idx_items_last_played_asc ON items(COALESCE(last_played_utc, 0), file_name_sort_key);
        CREATE INDEX idx_items_last_played_desc ON items(COALESCE(last_played_utc, 0) DESC, file_name_sort_key);
        CREATE INDEX idx_items_play_count_asc ON items(play_count, file_name_sort_key);
        CREATE INDEX idx_items_play_count_desc ON items(play_count DESC, file_name_sort_key);
        CREATE INDEX idx_items_duration_asc ON items(COALESCE(duration_ticks, 0), file_name_sort_key);
        CREATE INDEX idx_items_duration_desc ON items(COALESCE(duration_ticks, 0) DESC, file_name_sort_key);
        """;

    /// <summary>Versions 3 to 8 sorted the date added by the modified time, under the date added's index names.</summary>
    private const string ModifiedTimeDateAddedIndexes =
        """
        CREATE INDEX idx_items_date_added_asc ON items(COALESCE(last_write_time_utc, 0), file_name_sort_key);
        CREATE INDEX idx_items_date_added_desc ON items(COALESCE(last_write_time_utc, 0) DESC, file_name_sort_key);
        """;

    private const string RatingSortIndexes =
        """
        CREATE INDEX idx_items_rating_asc ON items(COALESCE(rating, 0), file_name_sort_key);
        CREATE INDEX idx_items_rating_desc ON items(COALESCE(rating, 0) DESC, file_name_sort_key);
        """;

    /// <summary>The date created's indexes, on the modified time, and the date added's, from version 9.</summary>
    private const string DateSortIndexes =
        """
        CREATE INDEX idx_items_date_created_asc ON items(COALESCE(last_write_time_utc, 0), file_name_sort_key);
        CREATE INDEX idx_items_date_created_desc ON items(COALESCE(last_write_time_utc, 0) DESC, file_name_sort_key);
        CREATE INDEX idx_items_date_added_asc ON items(COALESCE(date_added_utc, 0), file_name_sort_key);
        CREATE INDEX idx_items_date_added_desc ON items(COALESCE(date_added_utc, 0) DESC, file_name_sort_key);
        """;
}
