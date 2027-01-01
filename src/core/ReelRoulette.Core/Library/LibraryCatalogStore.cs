using System.Buffers.Binary;
using System.Diagnostics;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Text.Json.Nodes;
using Microsoft.Data.Sqlite;
using ReelRoulette.Core.Filtering;
using ReelRoulette.Core.Storage;

namespace ReelRoulette.Core.Library;

public enum LibraryCatalogOpenStatus
{
    Opened,

    /// <summary>
    /// The live catalog could not be used and was moved aside to <c>library.db.refused</c>, or a refused
    /// file from an earlier open keeps an empty catalog from being created.
    /// </summary>
    Refused,

    /// <summary>
    /// <c>library.db</c>, <c>library.db.previous</c>, or <c>library.db.incoming</c> was written by a newer
    /// build. Nothing was changed.
    /// </summary>
    Newer,

    /// <summary>
    /// There is no <c>library.db</c>, but catalog backups exist, so no empty catalog was created.
    /// </summary>
    Missing,

    /// <summary>
    /// <c>library.db</c>, <c>library.db.previous</c>, or <c>library.db.incoming</c> could not be read to
    /// tell whether a newer build wrote it. Nothing was changed.
    /// </summary>
    Unreadable
}

/// <summary>
/// A catalog file in the data folder was written by a newer build, so it was left unchanged.
/// </summary>
public sealed class LibraryCatalogNewerException : InvalidOperationException
{
    public LibraryCatalogNewerException()
        : base(LibraryCatalogStore.NewerMessage)
    {
    }
}

/// <summary>
/// A catalog file in the data folder could not be read to tell whether a newer build wrote it, so it
/// was left unchanged.
/// </summary>
public sealed class LibraryCatalogUnreadableException : InvalidOperationException
{
    public LibraryCatalogUnreadableException()
        : base(LibraryCatalogStore.UnreadableMessage)
    {
    }
}

public sealed class LibraryCatalogReplaceOptions
{
    public bool StopAfterMovingPrevious { get; init; }

    public bool StopAfterPublishingIncoming { get; init; }

    public bool RetainPrevious { get; init; }
}

public readonly struct LibraryCatalogRemapResult
{
    public bool Success { get; init; }
    public string? ErrorMessage { get; init; }

    public static LibraryCatalogRemapResult Ok() => new() { Success = true };

    public static LibraryCatalogRemapResult Fail(string message) =>
        new() { Success = false, ErrorMessage = message };
}

public sealed class LibraryCatalogOpenResult
{
    public LibraryCatalogOpenStatus Status { get; init; }
    public string? Message { get; init; }

    /// <summary>
    /// What failed behind an unreadable catalog, when the open caught <see cref="FailureError"/>, for <c>last.log</c>.
    /// Users see <see cref="Message"/>.
    /// </summary>
    public string? FailureDetail { get; init; }

    /// <summary>The error behind <see cref="FailureDetail"/>, whose message can name a path.</summary>
    public Exception? FailureError { get; init; }

    public LibraryCatalogSession? Session { get; init; }

    /// <summary>The schema version this open migrated the catalog from, or null when it was current.</summary>
    public int? MigratedFromSchemaVersion { get; init; }

    public TimeSpan MigrationElapsed { get; init; }
}

public sealed class LibraryCatalogSnapshot
{
    public IReadOnlyList<LibraryCatalogSource> Sources { get; init; } = [];
    public IReadOnlyList<LibraryCatalogItem> Items { get; init; } = [];
    public IReadOnlyList<LibraryCatalogCategory> Categories { get; init; } = [];
    public IReadOnlyList<LibraryCatalogTag> Tags { get; init; } = [];
}

public sealed record LibraryCatalogSource
{
    public string Id { get; init; } = string.Empty;
    public string RootPath { get; init; } = string.Empty;
    public string RootPathFold { get; init; } = string.Empty;
    public string? DisplayName { get; init; }
    public bool IsEnabled { get; init; }

    /// <summary>What it takes (see <see cref="SourceMediaTypes"/>).</summary>
    public string MediaTypes { get; init; } = SourceMediaTypes.All;

    /// <summary>What it holds (see <see cref="SourceContents"/>).</summary>
    public string Contents { get; init; } = SourceContents.Any;
}

public sealed class LibraryCatalogCategory
{
    public string Id { get; init; } = string.Empty;
    public string Name { get; init; } = string.Empty;
    public int SortOrder { get; init; }
}

public sealed class LibraryCatalogTag
{
    /// <summary>The tag's own id, which items, visibility, and stored filters hold it by, kept across renames and moves.</summary>
    public string Id { get; init; } = string.Empty;

    public string Name { get; init; } = string.Empty;
    public string NameFold { get; init; } = string.Empty;
    public string CategoryId { get; init; } = string.Empty;
}

public sealed class LibraryCatalogItem
{
    public string Id { get; init; } = string.Empty;
    public string SourceId { get; init; } = string.Empty;
    public string FullPath { get; init; } = string.Empty;
    public string FullPathFold { get; init; } = string.Empty;
    public string RelativePath { get; init; } = string.Empty;
    public string RelativePathFold { get; init; } = string.Empty;
    public string FileName { get; init; } = string.Empty;
    public string FileNameFold { get; init; } = string.Empty;
    public long? DurationTicks { get; init; }
    public bool? HasAudio { get; init; }
    public double? IntegratedLoudness { get; init; }
    public double? PeakDb { get; init; }
    public bool IsFavorite { get; init; }
    public bool IsBlacklisted { get; init; }
    public int PlayCount { get; init; }
    public DateTime? LastPlayedUtc { get; init; }
    public int MediaType { get; init; }
    public string? Fingerprint { get; init; }
    public string FingerprintAlgorithm { get; init; } = string.Empty;
    public int FingerprintVersion { get; init; }
    public long? FileSizeBytes { get; init; }

    /// <summary>The file's modified time, which the app calls its date created.</summary>
    public DateTime? LastWriteTimeUtc { get; init; }

    public DateTime? FingerprintLastUtc { get; init; }
    public int? FingerprintStatus { get; init; }
    public string? LoudnessError { get; init; }
    public string? ThumbnailRevision { get; init; }
    public int? ThumbnailWidth { get; init; }
    public int? ThumbnailHeight { get; init; }

    /// <summary>The rating in half stars, from 1 to 10, or null for none (see <see cref="ItemRating"/>).</summary>
    public int? RatingHalfStars { get; init; }

    /// <summary>
    /// When the file was added to the catalog: the start of the source stage of the refresh that found it, or its
    /// modified time for a file the catalog already held when it moved to schema version 9. Null for none.
    /// </summary>
    public DateTime? DateAddedUtc { get; init; }

    public ItemMetadata Metadata { get; init; } = ItemMetadata.None;

    /// <summary>The ids of the tags the item holds, in the order it gained them.</summary>
    public IReadOnlyList<string> TagIds { get; internal set; } = [];
}

public sealed class LibraryCatalogPreset
{
    /// <summary>The preset's own id, kept across renames.</summary>
    public string Id { get; init; } = string.Empty;

    public LibraryPresetKind Kind { get; init; }
    public string Name { get; init; } = string.Empty;

    /// <summary>What the preset holds, as it was posted: a filter, or the values of its kind's tab.</summary>
    public string ContentJson { get; init; } = "{}";
}

/// <summary>
/// A profile: a named view of the library that shows every source, following newly added ones, or a chosen list.
/// </summary>
public sealed class LibraryCatalogProfile
{
    public string Id { get; init; } = string.Empty;
    public string Name { get; init; } = string.Empty;

    /// <summary>The profile's color as <c>#rrggbb</c>.</summary>
    public string Color { get; init; } = string.Empty;

    public bool FollowsAllSources { get; init; } = true;

    /// <summary>The chosen sources' ids, empty while the profile follows all sources.</summary>
    public IReadOnlyList<string> SourceIds { get; init; } = [];

    /// <summary>The profile's default filter as it was posted, or null for the WebUI's built-in default filter.</summary>
    public string? DefaultFilterJson { get; init; }

    /// <summary>The tags, categories, presets, and playlists the profile hides, nothing for the default profile.</summary>
    public LibraryCatalogHidden Hidden { get; init; } = LibraryCatalogHidden.Nothing;
}

/// <summary>
/// A saved playlist as a profile shows it: its entries whose items are in enabled sources the profile shows, in order, an
/// item as often as the playlist holds it, and how many it holds besides.
/// </summary>
public sealed class LibraryCatalogPlaylist
{
    /// <summary>The playlist's own id, kept across renames.</summary>
    public string Id { get; init; } = string.Empty;

    public string Name { get; init; } = string.Empty;

    /// <summary>The filter preset the playlist keeps, as it was posted, or null for Default. The preset may be gone.</summary>
    public string? FilterPresetId { get; init; }

    /// <summary>The ids of the entries' items the profile shows, in order.</summary>
    public List<string> ItemIds { get; } = [];

    /// <summary>How many entries the profile doesn't show, in sources it hides or that are turned off.</summary>
    public int HiddenItemCount { get; set; }
}

/// <summary>
/// The tags, categories, presets, and playlists a profile hides, or a profile added later would, each by its own
/// visibility: a tag in a hidden category is hidden through it without being listed.
/// </summary>
public sealed class LibraryCatalogHidden
{
    public static LibraryCatalogHidden Nothing { get; } = new();

    public IReadOnlyList<string> TagIds { get; init; } = [];

    public IReadOnlyList<string> CategoryIds { get; init; } = [];
    public IReadOnlyList<string> PresetIds { get; init; } = [];
    public IReadOnlyList<string> PlaylistIds { get; init; } = [];
}

/// <summary>What a tag, category, preset, or playlist's visibility belongs to.</summary>
public enum LibraryCatalogVisibilityKind
{
    Tag,
    Category,
    Preset,
    Playlist
}

public static class LibraryCatalogStore
{
    public const int SchemaVersion = 15;

    /// <summary>The default profile's fixed id. It always shows every source and can't be deleted.</summary>
    public const string DefaultProfileId = "default";

    internal const string DefaultProfileName = "Main";
    internal const string DefaultProfileColor = "#ef7f22";

    /// <summary>
    /// The oldest schema version a release shipped. Open and import upgrade a catalog at it, or at any later
    /// version before the current one, one step per version.
    /// </summary>
    public const int OldestUpgradableSchemaVersion = 2;

    /// <summary>
    /// What the loudness scan measures, stored with each video it scans, so a video with audio scanned
    /// under an older version is scanned again. Version 1 measured integrated loudness; version 2 adds the
    /// true peak.
    /// </summary>
    public const int LoudnessAnalysisVersion = 2;

    public const string DatabaseFileName = "library.db";
    public const string IncomingFileName = "library.db.incoming";
    public const string PreviousFileName = "library.db.previous";
    public const string BackupDirectoryName = "backups";
    public const string BackupFilePrefix = "library.db.backup.";
    public const string RefusedMessage =
        "The library is damaged and was moved aside to library.db.refused. Restore a backup from the backups folder, or, if there are no backups, move the refused file out of the data folder to start with an empty library.";
    public const string NewerMessage =
        "The library was saved by a newer version of ReelRoulette and was left unchanged. Update ReelRoulette to open it.";
    public const string MissingMessage =
        "No library was found, but the backups folder has library backups, so an empty library was not created. Restore a backup, or move the library backups out of the backups folder to start with an empty library.";
    public const string UnreadableMessage =
        "A library file in the data folder could not be read, so the library was left unchanged. Make sure no other program has it open and ReelRoulette can read the data folder, then restart ReelRoulette.";
    public const string UpgradeBackupFailedMessage =
        "The library couldn't be backed up before its upgrade, so it was left unchanged. Make sure ReelRoulette can write to the backups folder in its data folder and the disk has room, then restart ReelRoulette.";

    internal const uint WindowsPublishMoveFlags = 0x8;

    private const int SqliteNotADatabase = 26;
    private const int SqliteCorrupt = 11;
    private const int SqliteHeaderLength = 100;
    private const int SqliteUserVersionOffset = 60;
    private static readonly byte[] SqliteHeaderMagic = "SQLite format 3\0"u8.ToArray();

    private const string CreatingFileName = "library.db.creating";
    private const string RefusedFileName = "library.db.refused";
    public const string UncategorizedCategoryId = "uncategorized";
    public const string UncategorizedCategoryName = "Uncategorized";
    internal const string NameSortKeyVersionKey = "name_sort_key_version";

    /// <summary>
    /// The sort indexes a new catalog gets: one index per sort mode and direction, each followed by the name key
    /// tie-break, so no sort reads the whole library. The item id tie-break is left out to keep the indexes small: SQLite
    /// sorts only rows whose name ties exactly. The expressions must match the list query's ORDER BY. Each upgrade step
    /// that changes the sort indexes runs its own copy of its SQL, as that version shipped it, so a change here also needs
    /// a step that makes the same change.
    /// </summary>
    private const string SortIndexesSql = """
        CREATE INDEX idx_items_name_sort ON items(name_sort_key);
        CREATE INDEX idx_items_last_played_asc ON items(COALESCE(last_played_utc, 0), name_sort_key);
        CREATE INDEX idx_items_last_played_desc ON items(COALESCE(last_played_utc, 0) DESC, name_sort_key);
        CREATE INDEX idx_items_play_count_asc ON items(play_count, name_sort_key);
        CREATE INDEX idx_items_play_count_desc ON items(play_count DESC, name_sort_key);
        CREATE INDEX idx_items_duration_asc ON items(COALESCE(duration_ticks, 0), name_sort_key);
        CREATE INDEX idx_items_duration_desc ON items(COALESCE(duration_ticks, 0) DESC, name_sort_key);
        CREATE INDEX idx_items_rating_asc ON items(COALESCE(rating, 0), name_sort_key);
        CREATE INDEX idx_items_rating_desc ON items(COALESCE(rating, 0) DESC, name_sort_key);
        CREATE INDEX idx_items_date_created_asc ON items(COALESCE(last_write_time_utc, 0), name_sort_key);
        CREATE INDEX idx_items_date_created_desc ON items(COALESCE(last_write_time_utc, 0) DESC, name_sort_key);
        CREATE INDEX idx_items_date_added_asc ON items(COALESCE(date_added_utc, 0), name_sort_key);
        CREATE INDEX idx_items_date_added_desc ON items(COALESCE(date_added_utc, 0) DESC, name_sort_key);
        CREATE INDEX idx_items_release_date_asc ON items(COALESCE(release_date, ''), name_sort_key);
        CREATE INDEX idx_items_release_date_desc ON items(COALESCE(release_date, '') DESC, name_sort_key);
        """;

    /// <summary>
    /// The sort indexes the 2 to 3 step creates, as v0.14.1 shipped them. Like every step's SQL, they are history and
    /// never change, even when <see cref="SortIndexesSql"/> does: a later index could name a column a schema 3 catalog
    /// doesn't have yet.
    /// </summary>
    private const string Schema3SortIndexesSql = """
        CREATE INDEX idx_items_name_sort ON items(file_name_sort_key);
        CREATE INDEX idx_items_last_played_asc ON items(COALESCE(last_played_utc, 0), file_name_sort_key);
        CREATE INDEX idx_items_last_played_desc ON items(COALESCE(last_played_utc, 0) DESC, file_name_sort_key);
        CREATE INDEX idx_items_play_count_asc ON items(play_count, file_name_sort_key);
        CREATE INDEX idx_items_play_count_desc ON items(play_count DESC, file_name_sort_key);
        CREATE INDEX idx_items_duration_asc ON items(COALESCE(duration_ticks, 0), file_name_sort_key);
        CREATE INDEX idx_items_duration_desc ON items(COALESCE(duration_ticks, 0) DESC, file_name_sort_key);
        CREATE INDEX idx_items_date_added_asc ON items(COALESCE(last_write_time_utc, 0), file_name_sort_key);
        CREATE INDEX idx_items_date_added_desc ON items(COALESCE(last_write_time_utc, 0) DESC, file_name_sort_key);
        """;

    /// <summary>The rating sort's indexes, one per direction, as the 7 to 8 step adds them.</summary>
    private const string Schema8RatingSortIndexesSql = """
        CREATE INDEX idx_items_rating_asc ON items(COALESCE(rating, 0), file_name_sort_key);
        CREATE INDEX idx_items_rating_desc ON items(COALESCE(rating, 0) DESC, file_name_sort_key);
        """;

    /// <summary>
    /// The date sorts' indexes, one per direction, as the 8 to 9 step adds them: the date created, which is the file's
    /// modified time, and the date added.
    /// </summary>
    private const string Schema9DateSortIndexesSql = """
        CREATE INDEX idx_items_date_created_asc ON items(COALESCE(last_write_time_utc, 0), file_name_sort_key);
        CREATE INDEX idx_items_date_created_desc ON items(COALESCE(last_write_time_utc, 0) DESC, file_name_sort_key);
        CREATE INDEX idx_items_date_added_asc ON items(COALESCE(date_added_utc, 0), file_name_sort_key);
        CREATE INDEX idx_items_date_added_desc ON items(COALESCE(date_added_utc, 0) DESC, file_name_sort_key);
        """;

    /// <summary>
    /// The metadata columns, a title with its folded form and a release date, and the release date sort's indexes, one
    /// per direction, as the 13 to 14 step adds them, after it renames the name key.
    /// </summary>
    private const string Schema14MetadataSql = """
        ALTER TABLE items ADD COLUMN title TEXT NULL;
        ALTER TABLE items ADD COLUMN title_fold TEXT NULL;
        ALTER TABLE items ADD COLUMN release_date TEXT NULL;
        CREATE INDEX idx_items_release_date_asc ON items(COALESCE(release_date, ''), name_sort_key);
        CREATE INDEX idx_items_release_date_desc ON items(COALESCE(release_date, '') DESC, name_sort_key);
        """;

    /// <summary>
    /// What movies need, as the 13 to 14 step adds it, after it keys tags by id: each source's contents (see
    /// <see cref="SourceContents"/>), any files for every one, and each item's last TMDB fetch, none for every item: the
    /// TMDB id and the edition its path named then, when it was, in ticks, and the movie's poster path. Adding a column
    /// rewrites no rows (https://www.sqlite.org/lang_altertable.html#alter_table_add_column).
    /// </summary>
    private const string Schema14MoviesSql = """
        ALTER TABLE sources ADD COLUMN contents TEXT NOT NULL DEFAULT 'any';
        ALTER TABLE items ADD COLUMN tmdb_id INTEGER NULL;
        ALTER TABLE items ADD COLUMN tmdb_edition TEXT NULL;
        ALTER TABLE items ADD COLUMN tmdb_fetched_utc INTEGER NULL;
        ALTER TABLE items ADD COLUMN tmdb_poster_path TEXT NULL;
        """;

    /// <summary>The probe result's columns, as the 14 to 15 step adds them. Adding a column rewrites no rows.</summary>
    private const string Schema15ProbeSql = """
        ALTER TABLE items ADD COLUMN probe TEXT NULL;
        ALTER TABLE items ADD COLUMN probe_file_size_bytes INTEGER NULL;
        ALTER TABLE items ADD COLUMN probe_last_write_time_utc INTEGER NULL;
        """;

    /// <summary>
    /// The profile tables, which a new catalog gets and the 9 to 10 step adds, with the default profile. A later change
    /// to them needs a step and SQL of its own.
    /// </summary>
    private const string ProfileTablesSql = $"""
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
        INSERT INTO profiles (id, position, name, name_fold, color, follows_all_sources, default_filter)
        VALUES ('{DefaultProfileId}', 0, '{DefaultProfileName}', 'main', '{DefaultProfileColor}', 1, NULL);
        """;

    /// <summary>
    /// The visibility tables, which the 10 to 11 step adds: the profiles that differ from each tag's, category's, and
    /// preset's choice for new profiles, kept as <c>shows_in_new_profiles</c> beside each. The 13 to 14 step keys the tag
    /// table by tag id (see <see cref="TagTablesSql"/>), and a new catalog takes the other two from here. A later change to
    /// them needs a step and SQL of its own.
    /// </summary>
    private const string VisibilityTablesSql = """
        CREATE TABLE tag_differing_profiles (
            name_fold TEXT NOT NULL,
            profile_id TEXT NOT NULL,
            PRIMARY KEY (name_fold, profile_id)
        );
        """ + CategoryAndPresetVisibilityTablesSql;

    private const string CategoryAndPresetVisibilityTablesSql = """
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

    /// <summary>
    /// The tag tables keyed by tag id, which a new catalog gets and the 13 to 14 step builds in place of the tables that
    /// named a tag by its folded name: the tags, each item's tags in the order the item gained them, and each tag's
    /// differing profiles. A tag's name is unique within its category, ignoring case. <paramref name="suffix"/> names the
    /// tables the step copies into before it renames them. A later change to them needs a step and SQL of its own.
    /// </summary>
    private static string TagTablesSql(string suffix = "") => $"""
        CREATE TABLE tags{suffix} (
            id TEXT PRIMARY KEY,
            position INTEGER NOT NULL,
            name TEXT NOT NULL,
            name_fold TEXT NOT NULL,
            category_id TEXT NOT NULL,
            shows_in_new_profiles INTEGER NOT NULL DEFAULT 1
        );
        CREATE TABLE item_tags{suffix} (
            item_id TEXT NOT NULL,
            tag_id TEXT NOT NULL,
            position INTEGER NOT NULL,
            PRIMARY KEY (item_id, tag_id)
        ) WITHOUT ROWID;
        CREATE TABLE tag_differing_profiles{suffix} (
            tag_id TEXT NOT NULL,
            profile_id TEXT NOT NULL,
            PRIMARY KEY (tag_id, profile_id)
        );
        """;

    /// <summary>The indexes of <see cref="TagTablesSql"/>'s tables, created once they have their names.</summary>
    private const string TagIndexesSql = """
        CREATE UNIQUE INDEX idx_tags_category_name_fold ON tags(category_id, name_fold);
        CREATE INDEX idx_item_tags_tag_id ON item_tags(tag_id);
        """;

    /// <summary>
    /// What each profile keeps, which a new catalog gets and the 11 to 12 step adds: its settings, randomization
    /// options, and current filter (see <see cref="LibraryProfileState"/>), and its random picks, the picked items with
    /// when each was picked, and the last picks, oldest first, with their folders. A later change to them needs a step
    /// and SQL of its own.
    /// </summary>
    private const string ProfileStateSql = $$"""
        ALTER TABLE profiles ADD COLUMN settings TEXT NOT NULL DEFAULT '{{LibraryProfileValues.DefaultJson}}';
        ALTER TABLE profiles ADD COLUMN settings_preset_id TEXT NULL;
        ALTER TABLE profiles ADD COLUMN randomization TEXT NOT NULL DEFAULT '{{LibraryProfileValues.DefaultJson}}';
        ALTER TABLE profiles ADD COLUMN randomization_preset_id TEXT NULL;
        ALTER TABLE profiles ADD COLUMN current_filter TEXT NULL;
        ALTER TABLE profiles ADD COLUMN current_filter_preset_id TEXT NULL;
        ALTER TABLE profiles ADD COLUMN current_filter_unchanged INTEGER NOT NULL DEFAULT 0;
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

    /// <summary>
    /// Where each video was left, which a new catalog gets and the 14 to 15 step adds: the place, the player's duration it
    /// was saved against, and when it was saved, in ticks, one row per video, which the server's
    /// <c>ResumePositionService</c> keeps by the resume settings. A later change to it needs a step and SQL of its own.
    /// </summary>
    private const string ResumePositionsSql = """
        CREATE TABLE resume_positions (
            item_id TEXT PRIMARY KEY,
            position_ticks INTEGER NOT NULL,
            duration_ticks INTEGER NOT NULL,
            saved_utc INTEGER NOT NULL
        ) WITHOUT ROWID;
        """;

    /// <summary>
    /// The playback history, which a new catalog gets and the 14 to 15 step adds, empty: one row per recorded play, the
    /// item's id and the play's time in ticks. It keeps rowids, since an imported history can hold two plays of one item
    /// at the same time. A later change to it needs a step and SQL of its own.
    /// </summary>
    private const string PlaybackHistorySql = """
        CREATE TABLE playback_history (
            item_id TEXT NOT NULL,
            played_utc INTEGER NOT NULL
        );
        CREATE INDEX idx_playback_history_item_id ON playback_history(item_id);
        """;

    /// <summary>
    /// The playlists, which a new catalog gets and the 14 to 15 step adds, empty: each playlist in order, keyed by its id
    /// as tags are, with its name, unique ignoring case, and the filter preset it keeps, none for Default; each playlist's
    /// entries in order, an item as often as the playlist holds it, indexed by item so an item's removal finds them; and
    /// each playlist's differing profiles, as presets keep theirs. A later change to them needs a step and SQL of its own.
    /// </summary>
    private const string PlaylistTablesSql = """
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

    private static readonly string[] Schema2Tables =
    [
        "sources",
        "items",
        "categories",
        "tags",
        "item_tags",
        "presets",
        "catalog_meta"
    ];

    private static readonly string[] Schema10Tables = [.. Schema2Tables, "profiles", "profile_sources"];

    private static readonly string[] Schema11Tables =
        [.. Schema10Tables, "tag_differing_profiles", "category_differing_profiles", "preset_differing_profiles"];

    private static readonly string[] Schema12Tables = [.. Schema11Tables, "profile_picks", "profile_recent_picks"];

    private static readonly string[] Schema15Tables =
    [
        .. Schema12Tables,
        "resume_positions",
        "playback_history",
        "playlists",
        "playlist_items",
        "playlist_differing_profiles"
    ];

    private static readonly string[] Schema2ItemColumns =
    [
        "loudness_error",
        "thumbnail_revision",
        "thumbnail_width",
        "thumbnail_height"
    ];

    private static readonly string[] Schema3ItemColumns = [.. Schema2ItemColumns, "file_name_sort_key"];

    private static readonly string[] Schema4ItemColumns = [.. Schema3ItemColumns, "loudness_analysis_version"];

    private static readonly string[] Schema7ItemColumns = [.. Schema4ItemColumns, "rating"];

    private static readonly string[] Schema9ItemColumns = [.. Schema7ItemColumns, "date_added_utc"];

    private static readonly string[] Schema14ItemColumns =
    [
        .. Schema9ItemColumns.Where(column => column != "file_name_sort_key"),
        "name_sort_key",
        "title",
        "title_fold",
        "release_date",
        "tmdb_id",
        "tmdb_edition",
        "tmdb_fetched_utc",
        "tmdb_poster_path"
    ];

    private static readonly string[] Schema15ItemColumns =
        [.. Schema14ItemColumns, "probe", "probe_file_size_bytes", "probe_last_write_time_utc"];

    /// <summary>The tables and <c>items</c> columns a catalog at one schema version must have.</summary>
    private sealed record SchemaRequirements(string[] Tables, string[] ItemColumns);

    /// <summary>What each usable schema version must have, from the oldest shipped one to the current one.</summary>
    private static readonly Dictionary<int, SchemaRequirements> RequirementsBySchemaVersion = new()
    {
        [2] = new(Schema2Tables, Schema2ItemColumns),
        [3] = new(Schema2Tables, Schema3ItemColumns),
        [4] = new(Schema2Tables, Schema4ItemColumns),
        [5] = new(Schema2Tables, Schema4ItemColumns),
        [6] = new(Schema2Tables, Schema4ItemColumns),
        [7] = new(Schema2Tables, Schema7ItemColumns),
        [8] = new(Schema2Tables, Schema7ItemColumns),
        [9] = new(Schema2Tables, Schema9ItemColumns),
        [10] = new(Schema10Tables, Schema9ItemColumns),
        [11] = new(Schema11Tables, Schema9ItemColumns),
        [12] = new(Schema12Tables, Schema9ItemColumns),
        [13] = new(Schema12Tables, Schema9ItemColumns),
        [14] = new(Schema12Tables, Schema14ItemColumns),
        [15] = new(Schema15Tables, Schema15ItemColumns)
    };

    /// <summary>
    /// The upgrade step from each schema version to the next. A step changes the catalog within the upgrade's
    /// transaction, and the upgrade then stamps the next version. Steps are history: once a version ships,
    /// its step never changes.
    /// </summary>
    private static readonly Dictionary<int, Action<SqliteConnection, SqliteTransaction>> UpgradeSteps = new()
    {
        [2] = UpgradeSchema2To3,
        [3] = UpgradeSchema3To4,
        [4] = UpgradeSchema4To5,
        [5] = UpgradeSchema5To6,
        [6] = UpgradeSchema6To7,
        [7] = UpgradeSchema7To8,
        [8] = UpgradeSchema8To9,
        [9] = UpgradeSchema9To10,
        [10] = UpgradeSchema10To11,
        [11] = UpgradeSchema11To12,
        [12] = UpgradeSchema12To13,
        [13] = UpgradeSchema13To14,
        [14] = UpgradeSchema14To15
    };

    /// <summary>
    /// Runs inside the migration transaction after every change and before it commits, with the path of
    /// the database being migrated. Tests use it to interrupt a migration.
    /// </summary>
    internal static Action<string>? BeforeMigrationCommit { get; set; }

    /// <summary>
    /// Opens the catalog in <paramref name="directory"/>. Before an older catalog is upgraded in place,
    /// <paramref name="backUpBeforeUpgrade"/> runs with its path; when it throws, the catalog stays as it was and is
    /// reported unreadable with <see cref="UpgradeBackupFailedMessage"/>.
    /// </summary>
    public static LibraryCatalogOpenResult Open(string directory, Action<string>? backUpBeforeUpgrade = null)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(directory);
        Directory.CreateDirectory(directory);
        switch (RecoverReplace(directory))
        {
            case CatalogFilesCheck.Newer:
                return Unavailable(LibraryCatalogOpenStatus.Newer, NewerMessage);
            case CatalogFilesCheck.Unreadable:
                return Unavailable(LibraryCatalogOpenStatus.Unreadable, UnreadableMessage);
        }

        var databasePath = Path.Combine(directory, DatabaseFileName);
        if (File.Exists(databasePath))
        {
            switch (CheckCatalogFile(databasePath))
            {
                case CatalogFileState.Usable:
                    return OpenUsable(databasePath, backUpBeforeUpgrade);
                case CatalogFileState.Unreadable:
                    return Unavailable(LibraryCatalogOpenStatus.Unreadable, UnreadableMessage);
            }

            Quarantine(databasePath);
            return Unavailable(LibraryCatalogOpenStatus.Refused, RefusedMessage);
        }

        // An empty catalog is only for a fresh install. A refused file or a backup means there was a
        // library here, and an empty one would let the next completed refresh delete its thumbnails.
        if (Directory.EnumerateFiles(directory, RefusedFileName + "*").Any())
        {
            return Unavailable(LibraryCatalogOpenStatus.Refused, RefusedMessage);
        }

        var backupDirectory = Path.Combine(directory, BackupDirectoryName);
        if (Directory.Exists(backupDirectory) && Directory.EnumerateFiles(backupDirectory, BackupFilePrefix + "*").Any())
        {
            return Unavailable(LibraryCatalogOpenStatus.Missing, MissingMessage);
        }

        CreateEmpty(directory, databasePath);
        return Opened(databasePath);
    }

    /// <summary>
    /// Opens a usable catalog, upgrading an older schema in place first. The upgrade is one SQLite
    /// transaction, so an interrupted one leaves the older catalog as it was, and no replace file is
    /// ever written beside it. One that cannot run leaves the catalog unchanged and reports it unreadable. The
    /// backup before it runs first, and one that fails leaves the catalog unchanged too.
    /// </summary>
    private static LibraryCatalogOpenResult OpenUsable(string databasePath, Action<string>? backUpBeforeUpgrade)
    {
        int? version = null;
        var stopwatch = Stopwatch.StartNew();
        try
        {
            version = ReadSchemaVersion(databasePath);
            if (version == SchemaVersion)
            {
                return Opened(databasePath);
            }

            if (BackUpBeforeUpgrade(databasePath, version, backUpBeforeUpgrade) is { } refused)
            {
                return refused;
            }

            // The upgrade's own time, without the backup's.
            stopwatch.Restart();
            MigrateToCurrentSchema(databasePath);
            var elapsed = stopwatch.Elapsed;
            return new LibraryCatalogOpenResult
            {
                Status = LibraryCatalogOpenStatus.Opened,
                Session = new LibraryCatalogSession(databasePath),
                MigratedFromSchemaVersion = version,
                MigrationElapsed = elapsed
            };
        }
        catch (Exception ex) when (ex is SqliteException or IOException or UnauthorizedAccessException)
        {
            return new LibraryCatalogOpenResult
            {
                Status = LibraryCatalogOpenStatus.Unreadable,
                Message = UnreadableMessage,
                FailureDetail = version is int from
                    ? $"Library upgrade from schema version {from} failed."
                    : "Library schema version could not be read.",
                FailureError = ex
            };
        }
    }

    /// <summary>
    /// Runs the caller's backup of an older catalog before its upgrade. Answers null when it ran or there is none, or
    /// else the unreadable result that leaves the catalog unchanged, whatever the backup threw.
    /// </summary>
    private static LibraryCatalogOpenResult? BackUpBeforeUpgrade(string databasePath, int? version, Action<string>? backUpBeforeUpgrade)
    {
        try
        {
            backUpBeforeUpgrade?.Invoke(databasePath);
            return null;
        }
        catch (Exception ex)
        {
            return new LibraryCatalogOpenResult
            {
                Status = LibraryCatalogOpenStatus.Unreadable,
                Message = UpgradeBackupFailedMessage,
                FailureDetail = $"Library backup before the upgrade from schema version {version} failed.",
                FailureError = ex
            };
        }
    }

    /// <summary>
    /// Moves an older catalog to the current schema by running the upgrade step from its version, then each
    /// later one in order, in one transaction. Each step is followed by the version it moves to.
    /// </summary>
    private static void MigrateToCurrentSchema(string databasePath)
    {
        using var connection = OpenWrite(databasePath);
        using (var transaction = connection.BeginTransaction())
        {
            var version = ExecuteScalarInt(connection, "PRAGMA user_version;", transaction);
            for (; version < SchemaVersion; version++)
            {
                if (!UpgradeSteps.TryGetValue(version, out var step))
                {
                    throw new InvalidOperationException($"No catalog upgrade step from schema version {version}.");
                }

                step(connection, transaction);
                Execute(connection, transaction, $"PRAGMA user_version = {version + 1};");
            }

            BeforeMigrationCommit?.Invoke(databasePath);
            transaction.Commit();
        }

        // Filling every key, or clearing every peak, rewrites most item pages into the WAL.
        Execute(connection, "PRAGMA wal_checkpoint(TRUNCATE);");
    }

    /// <summary>
    /// Schema version 2 to 3: adds the name sort key column and fills every key, adds the sort indexes, and
    /// drops the item tag index that duplicates the primary key and the file name fold index, which no query
    /// uses since search matches with <c>instr</c>.
    /// </summary>
    private static void UpgradeSchema2To3(SqliteConnection connection, SqliteTransaction transaction)
    {
        Execute(connection, transaction, "ALTER TABLE items ADD COLUMN file_name_sort_key BLOB NULL;");
        var names = new List<(string Id, string FileName)>();
        using (var read = connection.CreateCommand())
        {
            read.Transaction = transaction;
            read.CommandText = "SELECT id, file_name FROM items;";
            using var reader = read.ExecuteReader();
            while (reader.Read())
            {
                names.Add((reader.GetString(0), reader.GetString(1)));
            }
        }

        using (var update = connection.CreateCommand())
        {
            update.Transaction = transaction;
            update.CommandText = "UPDATE items SET file_name_sort_key = $key WHERE id = $id;";
            var key = update.Parameters.Add("$key", SqliteType.Blob);
            var id = update.Parameters.Add("$id", SqliteType.Text);
            foreach (var (itemId, fileName) in names)
            {
                key.Value = LibraryCatalogNameSortKey.Compute(fileName);
                id.Value = itemId;
                update.ExecuteNonQuery();
            }
        }

        Execute(connection, transaction, "DROP INDEX IF EXISTS idx_item_tags_item_id;");
        Execute(connection, transaction, "DROP INDEX IF EXISTS idx_items_file_name_fold;");
        Execute(connection, transaction, Schema3SortIndexesSql);
        Execute(
            connection,
            transaction,
            "INSERT OR REPLACE INTO catalog_meta (key, value) VALUES ($key, $value);",
            ("$key", NameSortKeyVersionKey),
            ("$value", LibraryCatalogNameSortKey.Version.ToString(CultureInfo.InvariantCulture)));
    }

    /// <summary>
    /// Schema version 3 to 4: adds the loudness analysis version. Every stored peak is cleared, since the
    /// scan before it measured none and stored a stand-in, and every video is marked as scanned under
    /// loudness analysis version 1, so the next refresh scans the videos with audio again.
    /// </summary>
    private static void UpgradeSchema3To4(SqliteConnection connection, SqliteTransaction transaction)
    {
        Execute(connection, transaction, "ALTER TABLE items ADD COLUMN loudness_analysis_version INTEGER NOT NULL DEFAULT 0;");
        Execute(
            connection,
            transaction,
            "UPDATE items SET peak_db = NULL, loudness_analysis_version = CASE WHEN media_type = 0 THEN 1 ELSE 0 END;");
    }

    /// <summary>
    /// Schema version 4 to 5: gives each preset an id of its own, kept across renames, and writes each stored
    /// filter state's Favorites and Blacklisted modes in place of the older <c>favoritesOnly</c> and
    /// <c>excludeBlacklisted</c>, so every stored preset filters as it did and has one shape. A filter state that is
    /// not an object, such as a preset saved with a null one, stays as it is.
    /// </summary>
    private static void UpgradeSchema4To5(SqliteConnection connection, SqliteTransaction transaction)
    {
        Execute(connection, transaction, "ALTER TABLE presets ADD COLUMN id TEXT NOT NULL DEFAULT '';");
        var presets = new List<(long Position, string FilterState)>();
        using (var read = connection.CreateCommand())
        {
            read.Transaction = transaction;
            read.CommandText = "SELECT position, filter_state FROM presets;";
            using var reader = read.ExecuteReader();
            while (reader.Read())
            {
                presets.Add((reader.GetInt64(0), reader.GetString(1)));
            }
        }

        foreach (var (position, filterState) in presets)
        {
            Execute(
                connection,
                transaction,
                "UPDATE presets SET id = $id, filter_state = $filter WHERE position = $position;",
                ("$id", Guid.NewGuid().ToString()),
                ("$filter", WithFlagModesWritten(filterState)),
                ("$position", position));
        }
    }

    /// <summary>
    /// Schema version 5 to 6: a video whose loudness scan measured digital silence, at the -70 LUFS floor with
    /// no peak, counts as no audio, as a file without an audio track does, so it is stored without audio or
    /// loudness. Only videos scanned under loudness analysis version 2, which measures the peak, are changed:
    /// version 1's peaks were cleared, and those videos are scanned again anyway.
    /// </summary>
    private static void UpgradeSchema5To6(SqliteConnection connection, SqliteTransaction transaction)
    {
        Execute(
            connection,
            transaction,
            """
            UPDATE items SET has_audio = 0, integrated_loudness = NULL
            WHERE media_type = 0 AND has_audio = 1 AND integrated_loudness <= -70.0 AND peak_db IS NULL
              AND loudness_analysis_version >= 2;
            """);
    }

    /// <summary>Schema version 6 to 7: adds each item's rating, none until one is set (see <see cref="ItemRating"/>).</summary>
    private static void UpgradeSchema6To7(SqliteConnection connection, SqliteTransaction transaction)
    {
        Execute(connection, transaction, "ALTER TABLE items ADD COLUMN rating INTEGER NULL;");
    }

    /// <summary>Schema version 7 to 8: adds the rating sort's indexes (see <see cref="Schema8RatingSortIndexesSql"/>).</summary>
    private static void UpgradeSchema7To8(SqliteConnection connection, SqliteTransaction transaction)
    {
        Execute(connection, transaction, Schema8RatingSortIndexesSql);
    }

    /// <summary>
    /// Schema version 8 to 9: adds each item's date added, set to its modified time, the closest date the catalog
    /// has for a file it already holds, and the date sorts' indexes (see <see cref="Schema9DateSortIndexesSql"/>) in place
    /// of the modified-time indexes that had the date added's names.
    /// </summary>
    private static void UpgradeSchema8To9(SqliteConnection connection, SqliteTransaction transaction)
    {
        Execute(connection, transaction, "ALTER TABLE items ADD COLUMN date_added_utc INTEGER NULL;");
        Execute(connection, transaction, "UPDATE items SET date_added_utc = last_write_time_utc;");
        Execute(connection, transaction, "DROP INDEX IF EXISTS idx_items_date_added_asc;");
        Execute(connection, transaction, "DROP INDEX IF EXISTS idx_items_date_added_desc;");
        Execute(connection, transaction, Schema9DateSortIndexesSql);
    }

    /// <summary>
    /// Schema version 9 to 10: adds the profile tables with the default profile (see <see cref="ProfileTablesSql"/>).
    /// </summary>
    private static void UpgradeSchema9To10(SqliteConnection connection, SqliteTransaction transaction)
    {
        Execute(connection, transaction, ProfileTablesSql);
    }

    /// <summary>
    /// Schema version 10 to 11: adds whether new profiles show each tag, category, and preset, on for every one, so each
    /// shows in every profile as before, and the visibility tables (see <see cref="VisibilityTablesSql"/>), empty.
    /// </summary>
    private static void UpgradeSchema10To11(SqliteConnection connection, SqliteTransaction transaction)
    {
        Execute(connection, transaction, "ALTER TABLE tags ADD COLUMN shows_in_new_profiles INTEGER NOT NULL DEFAULT 1;");
        Execute(connection, transaction, "ALTER TABLE categories ADD COLUMN shows_in_new_profiles INTEGER NOT NULL DEFAULT 1;");
        Execute(connection, transaction, "ALTER TABLE presets ADD COLUMN shows_in_new_profiles INTEGER NOT NULL DEFAULT 1;");
        Execute(connection, transaction, VisibilityTablesSql);
    }

    /// <summary>
    /// Schema version 11 to 12: adds what each profile keeps (see <see cref="ProfileStateSql"/>), every value at its
    /// default with no filter and no picks, and each preset's kind, a filter preset for every one, whose filter becomes
    /// its content, since a preset can hold more than a filter.
    /// </summary>
    private static void UpgradeSchema11To12(SqliteConnection connection, SqliteTransaction transaction)
    {
        Execute(connection, transaction, ProfileStateSql);
        Execute(connection, transaction, "ALTER TABLE presets RENAME COLUMN filter_state TO content;");
        Execute(connection, transaction, "ALTER TABLE presets ADD COLUMN kind TEXT NOT NULL DEFAULT 'filter';");
    }

    /// <summary>Schema version 12 to 13: adds each source's media types (see <see cref="SourceMediaTypes"/>), all for every one.</summary>
    private static void UpgradeSchema12To13(SqliteConnection connection, SqliteTransaction transaction)
    {
        Execute(connection, transaction, "ALTER TABLE sources ADD COLUMN media_types TEXT NOT NULL DEFAULT 'all';");
    }

    /// <summary>
    /// Schema version 13 to 14: renames the name sort key to <c>name_sort_key</c>, since it now holds the key of the
    /// item's title, or else its file's name, and adds each item's metadata, a title and a release date (see
    /// <see cref="ItemMetadata"/>), none for every item, with the release date sort's indexes (see
    /// <see cref="Schema14MetadataSql"/>). With no title yet, every stored key is already the file name's, and the rename
    /// carries the indexes on it along: SQLite renames a column within every index that names it
    /// (https://www.sqlite.org/lang_altertable.html#alter_table_rename_column). Then it keys tags by id (see
    /// <see cref="KeyTagsById"/>), and adds each source's contents and each item's last TMDB fetch (see
    /// <see cref="Schema14MoviesSql"/>).
    /// </summary>
    private static void UpgradeSchema13To14(SqliteConnection connection, SqliteTransaction transaction)
    {
        Execute(connection, transaction, "ALTER TABLE items RENAME COLUMN file_name_sort_key TO name_sort_key;");
        Execute(connection, transaction, Schema14MetadataSql);
        KeyTagsById(connection, transaction);
        Execute(connection, transaction, Schema14MoviesSql);
    }

    /// <summary>
    /// Schema version 14 to 15, v0.17.0's step: adds each video's probe result, none for every item, since the first
    /// refresh after the upgrade probes every video (see <see cref="Playback.VideoProbe"/>): the result as compact JSON,
    /// and the size and write time, in ticks, of the file it was read from. Then it adds where each video was left (see
    /// <see cref="ResumePositionsSql"/>), none for every video, the playback history (see
    /// <see cref="PlaybackHistorySql"/>), empty, since plays counted before it have no time kept, and the playlists (see
    /// <see cref="PlaylistTablesSql"/>), none. Last, the setting Loop stops autoplay becomes Repeat one stops autoplay
    /// in each profile's settings and each Settings preset, keeping its value, so a profile still matches its preset.
    /// </summary>
    private static void UpgradeSchema14To15(SqliteConnection connection, SqliteTransaction transaction)
    {
        Execute(connection, transaction, Schema15ProbeSql);
        Execute(connection, transaction, ResumePositionsSql);
        Execute(connection, transaction, PlaybackHistorySql);
        Execute(connection, transaction, PlaylistTablesSql);
        LibraryCatalogStoredValues.Revise(
            connection,
            transaction,
            reviseFilter: null,
            reviseRandomization: null,
            LibraryCatalogStoredValues.RenamingKey("playback.loopStopsAutoplay", "playback.repeatOneStopsAutoplay"));
    }

    /// <summary>
    /// Part of the 13 to 14 step: gives every tag a new id and builds <see cref="TagTablesSql"/>'s tables from the ones
    /// that named a tag by its folded name, since a key can't be changed in place
    /// (https://www.sqlite.org/lang_altertable.html#otheralter). An item tag no tag has first becomes a tag in
    /// Uncategorized, where the catalog put a tag it lacked, so every item keeps its tags, and visibility rows of no tag
    /// go. Stored filters then hold their tags by id (see <see cref="LibraryCatalogStoredValues.NamingTagsById"/>), and
    /// stored filters and randomization settings lose the ids of categories the catalog doesn't have.
    /// </summary>
    private static void KeyTagsById(SqliteConnection connection, SqliteTransaction transaction)
    {
        var missing = new List<(string Fold, string Name)>();
        using (var read = connection.CreateCommand())
        {
            read.Transaction = transaction;
            read.CommandText = """
                SELECT name_fold, MIN(name) FROM item_tags
                WHERE name_fold NOT IN (SELECT name_fold FROM tags)
                GROUP BY name_fold;
                """;
            using var reader = read.ExecuteReader();
            while (reader.Read())
            {
                missing.Add((reader.GetString(0), reader.GetString(1)));
            }
        }

        // Every catalog has Uncategorized, which can't be deleted.
        foreach (var (fold, name) in missing)
        {
            Execute(
                connection,
                transaction,
                """
                INSERT INTO tags (position, name, name_fold, category_id)
                SELECT COALESCE(MAX(position), -1) + 1, $name, $fold, $category FROM tags;
                """,
                ("$name", name),
                ("$fold", fold),
                ("$category", UncategorizedCategoryId));
        }

        Execute(connection, transaction, TagTablesSql("_new"));
        var positions = new List<long>();
        using (var read = connection.CreateCommand())
        {
            read.Transaction = transaction;
            read.CommandText = "SELECT position FROM tags;";
            using var reader = read.ExecuteReader();
            while (reader.Read())
            {
                positions.Add(reader.GetInt64(0));
            }
        }

        foreach (var position in positions)
        {
            Execute(
                connection,
                transaction,
                """
                INSERT INTO tags_new (id, position, name, name_fold, category_id, shows_in_new_profiles)
                SELECT $id, position, name, name_fold, category_id, shows_in_new_profiles FROM tags WHERE position = $position;
                """,
                ("$id", Guid.NewGuid().ToString()),
                ("$position", position));
        }

        Execute(connection, transaction, """
            INSERT INTO item_tags_new (item_id, tag_id, position)
            SELECT item_tags.item_id, tags_new.id, MIN(item_tags.position)
            FROM item_tags JOIN tags_new ON tags_new.name_fold = item_tags.name_fold
            GROUP BY item_tags.item_id, tags_new.id;
            INSERT INTO tag_differing_profiles_new (tag_id, profile_id)
            SELECT DISTINCT tags_new.id, tag_differing_profiles.profile_id
            FROM tag_differing_profiles JOIN tags_new ON tags_new.name_fold = tag_differing_profiles.name_fold;
            DROP TABLE item_tags;
            DROP TABLE tag_differing_profiles;
            DROP TABLE tags;
            ALTER TABLE tags_new RENAME TO tags;
            ALTER TABLE item_tags_new RENAME TO item_tags;
            ALTER TABLE tag_differing_profiles_new RENAME TO tag_differing_profiles;
            """);
        Execute(connection, transaction, TagIndexesSql);

        var idByFold = new Dictionary<string, string>(StringComparer.Ordinal);
        using (var read = connection.CreateCommand())
        {
            read.Transaction = transaction;
            read.CommandText = "SELECT name_fold, id FROM tags ORDER BY position;";
            using var reader = read.ExecuteReader();
            while (reader.Read())
            {
                idByFold.TryAdd(reader.GetString(0), reader.GetString(1));
            }
        }

        var categoryIds = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        using (var read = connection.CreateCommand())
        {
            read.Transaction = transaction;
            read.CommandText = "SELECT id FROM categories;";
            using var reader = read.ExecuteReader();
            while (reader.Read())
            {
                categoryIds.Add(reader.GetString(0));
            }
        }

        LibraryCatalogStoredValues.Revise(
            connection,
            transaction,
            LibraryCatalogStoredValues.NamingTagsById(idByFold, categoryIds),
            LibraryCatalogStoredValues.KeepingSpreadCategories(categoryIds));
    }

    private static string WithFlagModesWritten(string filterStateJson)
    {
        if (JsonNode.Parse(filterStateJson) is not JsonObject filterState)
        {
            return filterStateJson;
        }

        FlagFilterModes.WriteModes(filterState);
        return filterState.ToJsonString();
    }

    /// <summary>
    /// Whether a newer build wrote the live catalog or a replace file beside it. A newer build may
    /// still need them, so this build changes none of them, and none of them either when one cannot
    /// be read to tell.
    /// </summary>
    private static CatalogFilesCheck CheckNewerCatalog(string directory)
    {
        return CheckNewerFiles(
            Path.Combine(directory, DatabaseFileName),
            Path.Combine(directory, PreviousFileName),
            Path.Combine(directory, IncomingFileName));
    }

    public static void WriteCheckpoint(string sourceDatabasePath, string destinationPath, Action? afterCopyStarted = null)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(sourceDatabasePath);
        ArgumentException.ThrowIfNullOrWhiteSpace(destinationPath);
        var destinationDirectory = Path.GetDirectoryName(destinationPath);
        if (!string.IsNullOrEmpty(destinationDirectory))
        {
            Directory.CreateDirectory(destinationDirectory);
        }

        DeleteSidecars(destinationPath);
        try
        {
            using (var source = new SqliteConnection(ConnectionString(sourceDatabasePath, readOnly: false)))
            using (var destination = new SqliteConnection(ConnectionString(destinationPath, readOnly: false)))
            {
                source.Open();
                source.DefaultTimeout = 5;
                Execute(source, "PRAGMA busy_timeout=5000;");
                destination.Open();
                afterCopyStarted?.Invoke();
                source.BackupDatabase(destination);
            }

            CheckpointStandalone(destinationPath);
            if (!IsHealthyFile(destinationPath))
            {
                throw new InvalidDataException("Catalog checkpoint is not a usable database.");
            }
        }
        catch
        {
            DeleteSidecars(destinationPath);
            throw;
        }
    }

    public static IReadOnlyList<string> ReadSourceRootPaths(string databasePath)
    {
        using var connection = OpenReadOnly(databasePath);
        using var command = connection.CreateCommand();
        command.CommandText = "SELECT root_path FROM sources ORDER BY position;";
        var roots = new HashSet<string>(StringComparer.Ordinal);
        using var reader = command.ExecuteReader();
        while (reader.Read())
        {
            if (reader.IsDBNull(0))
            {
                continue;
            }

            var root = reader.GetString(0).Trim();
            if (!string.IsNullOrEmpty(root))
            {
                roots.Add(root);
            }
        }

        var list = roots.ToList();
        list.Sort(StringComparer.Ordinal);
        return list;
    }

    public enum DatabaseContentRead
    {
        HasContent,
        Empty,
        Unreadable
    }

    public static DatabaseContentRead ReadDatabaseContent(string databasePath)
    {
        if (string.IsNullOrWhiteSpace(databasePath) || !File.Exists(databasePath))
        {
            return DatabaseContentRead.Unreadable;
        }

        if (InspectCatalogFile(databasePath) is not (CatalogFileInspection.Usable or CatalogFileInspection.Older))
        {
            return DatabaseContentRead.Unreadable;
        }

        try
        {
            using var connection = OpenReadOnly(databasePath);
            connection.DefaultTimeout = 1;
            var sources = ExecuteScalarInt(connection, "SELECT COUNT(*) FROM sources;");
            var items = ExecuteScalarInt(connection, "SELECT COUNT(*) FROM items;");
            return sources > 0 || items > 0 ? DatabaseContentRead.HasContent : DatabaseContentRead.Empty;
        }
        catch (Exception ex) when (ex is SqliteException or IOException or InvalidDataException)
        {
            return DatabaseContentRead.Unreadable;
        }
    }

    public static void PrepareIncomingFromFile(string directory, string checkpointPath)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(directory);
        ArgumentException.ThrowIfNullOrWhiteSpace(checkpointPath);
        Directory.CreateDirectory(directory);
        ThrowIfLeftUnchanged(RecoverReplace(directory));
        var incoming = Path.Combine(directory, IncomingFileName);
        DeleteSidecars(incoming);
        File.Copy(checkpointPath, incoming, overwrite: true);
        CheckpointStandalone(incoming);
        if (!IsHealthyFile(incoming))
        {
            DeleteSidecars(incoming);
            throw new InvalidDataException("Incoming catalog is not a usable database.");
        }

        // An export from an older build is migrated here, so the published catalog is always current.
        if (ReadSchemaVersion(incoming) < SchemaVersion)
        {
            try
            {
                MigrateToCurrentSchema(incoming);
                CheckpointStandalone(incoming);
            }
            catch
            {
                DeleteSidecars(incoming);
                throw;
            }
        }

        SyncFile(incoming);
        SyncDirectory(directory);
    }

    public static void DiscardIncoming(string directory)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(directory);
        DeleteSidecars(Path.Combine(directory, IncomingFileName));
    }

    public static void DiscardPrevious(string directory)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(directory);
        DeleteSidecars(Path.Combine(directory, PreviousFileName));
        if (Directory.Exists(directory))
        {
            SyncDirectory(directory);
        }
    }

    public static bool RecoverAndHasLiveDatabase(string directory)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(directory);
        if (!Directory.Exists(directory))
        {
            return false;
        }

        RecoverReplace(directory);
        var live = Path.Combine(directory, DatabaseFileName);
        return File.Exists(live) || Sidecars(live).Any(File.Exists);
    }

    public static bool RestorePrevious(string directory)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(directory);
        var previous = Path.Combine(directory, PreviousFileName);
        if (!File.Exists(previous) && !Sidecars(previous).Any(File.Exists))
        {
            return false;
        }

        RestorePreviousOverLive(directory);
        if (Directory.Exists(directory))
        {
            SyncDirectory(directory);
        }

        return true;
    }

    public static void DeleteLiveDatabase(string directory)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(directory);
        DeleteSidecars(Path.Combine(directory, DatabaseFileName));
        if (Directory.Exists(directory))
        {
            SyncDirectory(directory);
        }
    }

    public static void PublishIncoming(string directory, LibraryCatalogReplaceOptions? options = null)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(directory);
        Directory.CreateDirectory(directory);
        var live = Path.Combine(directory, DatabaseFileName);
        var incoming = Path.Combine(directory, IncomingFileName);
        var previous = Path.Combine(directory, PreviousFileName);
        ThrowIfLeftUnchanged(CheckNewerFiles(live, previous));
        if (!IsHealthyFile(incoming))
        {
            throw new InvalidDataException("Incoming catalog is not a usable database.");
        }

        CheckpointStandalone(incoming);
        if (File.Exists(previous) || Sidecars(previous).Any(File.Exists))
        {
            throw new IOException("A previous catalog file is still aside.");
        }

        if (File.Exists(live) || Sidecars(live).Any(File.Exists))
        {
            MoveDatabase(live, previous);
        }

        if (options?.StopAfterMovingPrevious == true)
        {
            return;
        }

        try
        {
            MoveDatabase(incoming, live);
            SyncDirectory(directory);
        }
        catch
        {
            RestorePreviousOverLive(directory);
            throw;
        }

        if (!IsHealthyFile(live))
        {
            RestorePreviousOverLive(directory);
            throw new InvalidDataException("Published catalog is not a usable database.");
        }

        if (options?.StopAfterPublishingIncoming == true || options?.RetainPrevious == true)
        {
            return;
        }

        DeleteSidecars(previous);
        SyncDirectory(directory);
    }

    /// <summary>
    /// For an import, on its incoming catalog before it's swapped in: points each source whose folder
    /// <paramref name="remapByOldRoot"/> names at its new folder, as <see cref="MoveSourceRoot"/> does, and keeps each
    /// one <paramref name="skippedRoots"/> names, in one transaction, then checkpoints the file on its own. Fails,
    /// changing nothing, when a source is neither, or an item's relative path leaves its new folder.
    /// </summary>
    public static LibraryCatalogRemapResult RemapSources(
        string databasePath,
        IReadOnlyDictionary<string, string> remapByOldRoot,
        IReadOnlySet<string> skippedRoots)
    {
        using (var connection = OpenWrite(databasePath))
        using (var transaction = connection.BeginTransaction())
        {
            var moves = new List<(string SourceId, string NewRoot)>();
            using (var command = connection.CreateCommand())
            {
                command.Transaction = transaction;
                command.CommandText = "SELECT id, root_path FROM sources;";
                using var reader = command.ExecuteReader();
                while (reader.Read())
                {
                    var sourceId = reader.GetString(0);
                    var oldRoot = reader.GetString(1).Trim();
                    if (skippedRoots.Contains(oldRoot))
                    {
                        continue;
                    }

                    if (!remapByOldRoot.TryGetValue(oldRoot, out var newRoot))
                    {
                        return LibraryCatalogRemapResult.Fail(
                            $"Source root path is neither skipped nor remapped: '{oldRoot}' (source id '{sourceId}').");
                    }

                    moves.Add((sourceId, newRoot));
                }
            }

            try
            {
                foreach (var (sourceId, newRoot) in moves)
                {
                    MoveSourceRoot(connection, transaction, sourceId, newRoot);
                }
            }
            catch (ArgumentException ex)
            {
                return LibraryCatalogRemapResult.Fail(ex.Message);
            }

            transaction.Commit();
        }

        CheckpointStandalone(databasePath);
        return LibraryCatalogRemapResult.Ok();
    }

    /// <summary>
    /// Points a source at a new folder, in the given transaction: its root and its fold, each of its items' full path,
    /// which is its relative path, kept, inside the new folder, with its fold, and the folder each profile's last picks
    /// of its items keep (<see cref="Randomization.RandomSelectionEngineCore.GetFolderKey"/>), computed from the new
    /// full path. An import's remap and moving a source's folder both write it here. Throws
    /// <see cref="ArgumentException"/> for a relative path that leaves the new folder. Answers the source's item count.
    /// </summary>
    internal static int MoveSourceRoot(SqliteConnection connection, SqliteTransaction transaction, string sourceId, string newRoot)
    {
        Execute(
            connection,
            transaction,
            "UPDATE sources SET root_path = $root, root_path_fold = $fold WHERE id = $id;",
            ("$root", newRoot),
            ("$fold", Fold(newRoot)),
            ("$id", sourceId));

        // Items match their source's id ignoring case, as the session's reads do; ids are ASCII, which NOCASE folds.
        var fullPaths = new Dictionary<string, string>(StringComparer.Ordinal);
        using (var command = connection.CreateCommand())
        {
            command.Transaction = transaction;
            command.CommandText = "SELECT id, relative_path FROM items WHERE source_id = $source COLLATE NOCASE;";
            command.Parameters.AddWithValue("$source", sourceId);
            using var reader = command.ExecuteReader();
            while (reader.Read())
            {
                fullPaths[reader.GetString(0)] = LibraryRelativePath.CombineRootAndRelative(newRoot, reader.GetString(1));
            }
        }

        using (var update = connection.CreateCommand())
        {
            update.Transaction = transaction;
            update.CommandText = "UPDATE items SET full_path = $full, full_path_fold = $fold WHERE id = $id;";
            var id = update.Parameters.Add("$id", SqliteType.Text);
            var full = update.Parameters.Add("$full", SqliteType.Text);
            var fold = update.Parameters.Add("$fold", SqliteType.Text);
            update.Prepare();
            foreach (var (itemId, fullPath) in fullPaths)
            {
                id.Value = itemId;
                full.Value = fullPath;
                fold.Value = Fold(fullPath);
                update.ExecuteNonQuery();
            }
        }

        var picked = new List<string>();
        using (var command = connection.CreateCommand())
        {
            command.Transaction = transaction;
            command.CommandText = """
                SELECT DISTINCT picks.item_id FROM profile_recent_picks AS picks
                JOIN items ON items.id = picks.item_id
                WHERE items.source_id = $source COLLATE NOCASE;
                """;
            command.Parameters.AddWithValue("$source", sourceId);
            using var reader = command.ExecuteReader();
            while (reader.Read())
            {
                picked.Add(reader.GetString(0));
            }
        }

        foreach (var itemId in picked)
        {
            Execute(
                connection,
                transaction,
                "UPDATE profile_recent_picks SET folder_key = $folder WHERE item_id = $id;",
                ("$folder", Randomization.RandomSelectionEngineCore.GetFolderKey(fullPaths[itemId])),
                ("$id", itemId));
        }

        return fullPaths.Count;
    }

    /// <summary>Reads only schema version 2's columns, so it also reads a catalog that hasn't been upgraded.</summary>
    public static LibraryCatalogSnapshot Read(string databasePath)
    {
        using var connection = OpenReadOnly(databasePath);
        return ReadSnapshot(connection);
    }

    private static LibraryCatalogOpenResult Opened(string databasePath)
    {
        return new LibraryCatalogOpenResult
        {
            Status = LibraryCatalogOpenStatus.Opened,
            Session = new LibraryCatalogSession(databasePath)
        };
    }

    private static LibraryCatalogOpenResult Unavailable(LibraryCatalogOpenStatus status, string message)
    {
        return new LibraryCatalogOpenResult
        {
            Status = status,
            Message = message
        };
    }

    private static void CreateEmpty(string directory, string databasePath)
    {
        var tempPath = Path.Combine(directory, CreatingFileName);
        DeleteSidecars(tempPath);
        var published = false;
        try
        {
            WriteEmptyDatabase(tempPath);
            SyncFile(tempPath);
            PublishDatabase(tempPath, databasePath);
            published = true;
            SyncDirectory(directory);
        }
        finally
        {
            if (!published)
            {
                DeleteSidecars(tempPath);
            }
        }
    }

    private static void WriteEmptyDatabase(string tempPath)
    {
        using var connection = new SqliteConnection(ConnectionString(tempPath, readOnly: false));
        connection.Open();
        Execute(connection, "PRAGMA journal_mode=WAL;");
        Execute(connection, "PRAGMA synchronous=NORMAL;");

        using var transaction = connection.BeginTransaction();
        Execute(connection, """
            CREATE TABLE sources (
                id TEXT PRIMARY KEY,
                position INTEGER NOT NULL,
                root_path TEXT NOT NULL,
                root_path_fold TEXT NOT NULL,
                display_name TEXT NULL,
                is_enabled INTEGER NOT NULL,
                media_types TEXT NOT NULL DEFAULT 'all',
                contents TEXT NOT NULL DEFAULT 'any'
            );
            CREATE TABLE items (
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
                thumbnail_height INTEGER NULL,
                name_sort_key BLOB NULL,
                loudness_analysis_version INTEGER NOT NULL DEFAULT 0,
                rating INTEGER NULL,
                date_added_utc INTEGER NULL,
                title TEXT NULL,
                title_fold TEXT NULL,
                release_date TEXT NULL,
                tmdb_id INTEGER NULL,
                tmdb_edition TEXT NULL,
                tmdb_fetched_utc INTEGER NULL,
                tmdb_poster_path TEXT NULL,
                probe TEXT NULL,
                probe_file_size_bytes INTEGER NULL,
                probe_last_write_time_utc INTEGER NULL
            );
            CREATE TABLE categories (
                id TEXT PRIMARY KEY,
                position INTEGER NOT NULL,
                name TEXT NOT NULL,
                sort_order INTEGER NOT NULL,
                shows_in_new_profiles INTEGER NOT NULL DEFAULT 1
            );
            CREATE TABLE presets (
                position INTEGER PRIMARY KEY,
                name TEXT NOT NULL,
                name_fold TEXT NOT NULL,
                content TEXT NOT NULL,
                id TEXT NOT NULL DEFAULT '',
                shows_in_new_profiles INTEGER NOT NULL DEFAULT 1,
                kind TEXT NOT NULL DEFAULT 'filter'
            );
            CREATE TABLE catalog_meta (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );
            CREATE INDEX idx_sources_root_path_fold ON sources(root_path_fold);
            CREATE INDEX idx_items_full_path_fold ON items(full_path_fold);
            CREATE INDEX idx_items_relative_path_fold ON items(relative_path_fold);
            """);
        Execute(connection, SortIndexesSql);
        Execute(connection, transaction, TagTablesSql());
        Execute(connection, transaction, TagIndexesSql);
        Execute(connection, transaction, ProfileTablesSql);
        Execute(connection, transaction, CategoryAndPresetVisibilityTablesSql);
        Execute(connection, transaction, ProfileStateSql);
        Execute(connection, transaction, ResumePositionsSql);
        Execute(connection, transaction, PlaybackHistorySql);
        Execute(connection, transaction, PlaylistTablesSql);

        Execute(
            connection,
            transaction,
            "INSERT INTO categories (id, position, name, sort_order) VALUES ($id, 0, $name, $sort);",
            ("$id", UncategorizedCategoryId),
            ("$name", UncategorizedCategoryName),
            ("$sort", int.MaxValue));
        Execute(connection, transaction, "INSERT INTO catalog_meta (key, value) VALUES ('revision', '0');");
        Execute(
            connection,
            transaction,
            "INSERT INTO catalog_meta (key, value) VALUES ($key, $value);",
            ("$key", NameSortKeyVersionKey),
            ("$value", LibraryCatalogNameSortKey.Version.ToString(CultureInfo.InvariantCulture)));
        Execute(connection, transaction, $"PRAGMA user_version = {SchemaVersion};");
        transaction.Commit();
        Execute(connection, "PRAGMA wal_checkpoint(TRUNCATE);");
        connection.Close();
        DeleteIfExists(tempPath + "-wal");
        DeleteIfExists(tempPath + "-shm");
    }

    /// <summary>
    /// The schema check reads only the header and the first page, so a database whose row pages are
    /// corrupt passes it. Reading one row from a later page makes that corruption surface here, where
    /// the usability check counts the file as damaged, instead of at the first query. It reads only the revision row so
    /// startup stays quick on a large catalog; corruption confined to item pages can still pass.
    /// </summary>
    private static void ReadRevisionRow(string databasePath)
    {
        using var connection = OpenReadOnly(databasePath);
        connection.DefaultTimeout = 1;
        using var command = connection.CreateCommand();
        command.CommandText = "SELECT value FROM catalog_meta WHERE key = 'revision';";
        command.ExecuteScalar();
    }

    public enum CatalogFileInspection
    {
        Usable,
        NotADatabase,
        Unavailable,

        /// <summary>A newer build wrote this file.</summary>
        Newer,

        /// <summary>A usable catalog at an older schema version that open and import upgrade.</summary>
        Older
    }

    public static CatalogFileInspection InspectCatalogFile(string databasePath)
    {
        if (!File.Exists(databasePath))
        {
            return CatalogFileInspection.Unavailable;
        }

        try
        {
            var version = ReadSchemaVersion(databasePath);
            if (version > SchemaVersion)
            {
                return CatalogFileInspection.Newer;
            }

            if (version is not int known || !RequirementsBySchemaVersion.ContainsKey(known))
            {
                return CatalogFileInspection.NotADatabase;
            }

            using var connection = OpenReadOnly(databasePath);
            connection.DefaultTimeout = 1;
            if (!HasRequiredCatalogSchema(connection))
            {
                return CatalogFileInspection.NotADatabase;
            }

            return version == SchemaVersion ? CatalogFileInspection.Usable : CatalogFileInspection.Older;
        }
        catch (SqliteException ex) when (ex.SqliteErrorCode == SqliteNotADatabase)
        {
            return CatalogFileInspection.NotADatabase;
        }
        catch (Exception ex) when (ex is SqliteException or IOException or InvalidDataException or UnauthorizedAccessException)
        {
            return CatalogFileInspection.Unavailable;
        }
    }

    /// <summary>What an uploaded file is to an import.</summary>
    public enum UploadInspection
    {
        /// <summary>A catalog at this build's schema version or an older one the import upgrades.</summary>
        Library,
        NotALibrary,

        /// <summary>A catalog a newer build wrote.</summary>
        Newer
    }

    /// <summary>A source of an uploaded library: its name, as the admin section names sources, and its folder on the machine it came from.</summary>
    public sealed record UploadSource(string Name, string RootPath);

    /// <summary>An uploaded file as an import reads it: what it is, and a library's sources.</summary>
    public sealed class UploadRead
    {
        public UploadInspection Inspection { get; init; }

        /// <summary>A library's sources, one per folder, ordered by name, as the sources list is.</summary>
        public IReadOnlyList<UploadSource> Sources { get; init; } = [];
    }

    /// <summary>
    /// Reads a file uploaded for an import. A database is made standalone first, as exports and backups are, so one
    /// copied with its write-ahead log folded in reads the same; anything that isn't a catalog is not a library.
    /// </summary>
    public static UploadRead InspectUpload(string path)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(path);
        try
        {
            CheckpointStandalone(path);
        }
        catch (SqliteException)
        {
            return new UploadRead { Inspection = UploadInspection.NotALibrary };
        }

        switch (InspectCatalogFile(path))
        {
            case CatalogFileInspection.Usable or CatalogFileInspection.Older:
                return new UploadRead { Inspection = UploadInspection.Library, Sources = ReadUploadSources(path) };
            case CatalogFileInspection.Newer:
                return new UploadRead { Inspection = UploadInspection.Newer };
            default:
                return new UploadRead { Inspection = UploadInspection.NotALibrary };
        }
    }

    /// <summary>
    /// An uploaded library's sources, each folder once, with the name it shows
    /// (<see cref="LibrarySourcePath.ResolveDisplayName"/>), ordered by name
    /// (<see cref="LibrarySourcePath.OrderByName"/>).
    /// </summary>
    private static IReadOnlyList<UploadSource> ReadUploadSources(string databasePath)
    {
        using var connection = OpenReadOnly(databasePath);
        using var command = connection.CreateCommand();
        command.CommandText = "SELECT root_path, display_name FROM sources ORDER BY position;";
        var seen = new HashSet<string>(StringComparer.Ordinal);
        var sources = new List<UploadSource>();
        using (var reader = command.ExecuteReader())
        {
            while (reader.Read())
            {
                var root = reader.IsDBNull(0) ? string.Empty : reader.GetString(0).Trim();
                if (root.Length == 0 || !seen.Add(root))
                {
                    continue;
                }

                sources.Add(new UploadSource(LibrarySourcePath.ResolveDisplayName(reader.IsDBNull(1) ? null : reader.GetString(1), root), root));
            }
        }

        return [.. LibrarySourcePath.OrderByName(sources, source => source.Name, source => source.RootPath)];
    }

    /// <summary>Whether this build may change the catalog files, and if not, why.</summary>
    private enum CatalogFilesCheck
    {
        Clear,
        Newer,

        /// <summary>A file could not be read to tell what it is, so it is treated like a newer one and left unchanged.</summary>
        Unreadable
    }

    /// <summary>What SQLite makes of one catalog file.</summary>
    private enum CatalogFileState
    {
        Missing,
        Usable,

        /// <summary>Not a database, corrupt, or without this build's catalog schema.</summary>
        Damaged,

        /// <summary>SQLite could not open or read it at the moment, for example because it is busy or locked, so it may be fine.</summary>
        Unreadable
    }

    /// <summary>
    /// The one usability rule for open, replace recovery, imports, and checkpoints. Only a file that is
    /// not a database, is corrupt, or lacks the catalog schema is damaged, and the revision row is read
    /// too; see <see cref="ReadRevisionRow"/>. One that SQLite cannot open or read at the moment is
    /// unreadable.
    /// </summary>
    private static CatalogFileState CheckCatalogFile(string databasePath)
    {
        if (!File.Exists(databasePath))
        {
            return CatalogFileState.Missing;
        }

        try
        {
            using (var connection = OpenReadOnly(databasePath))
            {
                // This provider treats a timeout of 0 as wait-forever. One second is its shortest finite busy wait.
                connection.DefaultTimeout = 1;
                if (!HasRequiredCatalogSchema(connection))
                {
                    return CatalogFileState.Damaged;
                }
            }

            ReadRevisionRow(databasePath);
            return CatalogFileState.Usable;
        }
        catch (SqliteException ex) when (ex.SqliteErrorCode is SqliteNotADatabase or SqliteCorrupt)
        {
            return CatalogFileState.Damaged;
        }
        catch (Exception ex) when (ex is SqliteException or IOException or UnauthorizedAccessException)
        {
            return CatalogFileState.Unreadable;
        }
    }

    /// <summary>Newer when any file is newer, otherwise unreadable when any file cannot be read.</summary>
    private static CatalogFilesCheck CheckNewerFiles(params string[] databasePaths)
    {
        var result = CatalogFilesCheck.Clear;
        foreach (var databasePath in databasePaths)
        {
            var check = CheckNewerFile(databasePath);
            if (check == CatalogFilesCheck.Newer)
            {
                return CatalogFilesCheck.Newer;
            }

            if (check == CatalogFilesCheck.Unreadable)
            {
                result = CatalogFilesCheck.Unreadable;
            }
        }

        return result;
    }

    private static CatalogFilesCheck CheckNewerFile(string databasePath)
    {
        if (!File.Exists(databasePath))
        {
            return CatalogFilesCheck.Clear;
        }

        try
        {
            return ReadSchemaVersion(databasePath) > SchemaVersion ? CatalogFilesCheck.Newer : CatalogFilesCheck.Clear;
        }
        catch (Exception ex) when (ex is SqliteException or IOException or UnauthorizedAccessException)
        {
            return CatalogFilesCheck.Unreadable;
        }
    }

    private static void ThrowIfLeftUnchanged(CatalogFilesCheck check)
    {
        switch (check)
        {
            case CatalogFilesCheck.Newer:
                throw new LibraryCatalogNewerException();
            case CatalogFilesCheck.Unreadable:
                throw new LibraryCatalogUnreadableException();
        }
    }

    /// <summary>
    /// The file's <c>user_version</c>, or null when it is not a SQLite database. It reads the header
    /// directly, because a read-only SQLite open of a WAL database creates <c>-wal</c> and <c>-shm</c>
    /// files beside it. Only when a <c>-wal</c> file with content is already there, where a newer
    /// header may be waiting to be checkpointed, does it read through SQLite.
    /// </summary>
    private static int? ReadSchemaVersion(string databasePath)
    {
        var wal = new FileInfo(databasePath + "-wal");
        if (wal.Exists && wal.Length > 0)
        {
            try
            {
                using var connection = OpenReadOnly(databasePath);
                connection.DefaultTimeout = 1;
                return ExecuteScalarInt(connection, "PRAGMA user_version;");
            }
            catch (SqliteException ex) when (ex.SqliteErrorCode is SqliteNotADatabase or SqliteCorrupt)
            {
                return null;
            }
        }

        var header = new byte[SqliteHeaderLength];
        using (var stream = new FileStream(databasePath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
        {
            if (stream.ReadAtLeast(header, header.Length, throwOnEndOfStream: false) < header.Length)
            {
                return null;
            }
        }

        if (!header.AsSpan(0, SqliteHeaderMagic.Length).SequenceEqual(SqliteHeaderMagic))
        {
            return null;
        }

        return BinaryPrimitives.ReadInt32BigEndian(header.AsSpan(SqliteUserVersionOffset, 4));
    }

    /// <summary>
    /// The current schema, or an older one that open upgrades. Any other version is not a catalog this
    /// build can use; a newer one is caught before this by the header check.
    /// </summary>
    private static bool HasRequiredCatalogSchema(SqliteConnection connection)
    {
        if (!RequirementsBySchemaVersion.TryGetValue(ExecuteScalarInt(connection, "PRAGMA user_version;"), out var required))
        {
            return false;
        }

        if (!HasTables(connection, required.Tables) || HasTables(connection, ["available_tags"]))
        {
            return false;
        }

        return required.ItemColumns.All(column => HasItemColumn(connection, column));
    }

    private static LibraryCatalogSnapshot ReadSnapshot(SqliteConnection connection)
    {
        return new LibraryCatalogSnapshot
        {
            Sources = ReadSourceRows(connection),
            Items = ReadItemRows(connection),
            Categories = ReadCategoryRows(connection),
            Tags = ReadTagRows(connection)
        };
    }

    private static List<LibraryCatalogSource> ReadSourceRows(SqliteConnection connection)
    {
        using var command = connection.CreateCommand();
        command.CommandText = "SELECT id, root_path, root_path_fold, display_name, is_enabled FROM sources ORDER BY position;";
        using var reader = command.ExecuteReader();
        var rows = new List<LibraryCatalogSource>();
        while (reader.Read())
        {
            rows.Add(new LibraryCatalogSource
            {
                Id = reader.GetString(0),
                RootPath = reader.GetString(1),
                RootPathFold = reader.GetString(2),
                DisplayName = reader.IsDBNull(3) ? null : reader.GetString(3),
                IsEnabled = reader.GetInt32(4) != 0
            });
        }

        return rows;
    }

    private static List<LibraryCatalogCategory> ReadCategoryRows(SqliteConnection connection)
    {
        using var command = connection.CreateCommand();
        command.CommandText = "SELECT id, name, sort_order FROM categories ORDER BY position;";
        using var reader = command.ExecuteReader();
        var rows = new List<LibraryCatalogCategory>();
        while (reader.Read())
        {
            rows.Add(new LibraryCatalogCategory
            {
                Id = reader.GetString(0),
                Name = reader.GetString(1),
                SortOrder = reader.GetInt32(2)
            });
        }

        return rows;
    }

    private static List<LibraryCatalogTag> ReadTagRows(SqliteConnection connection)
    {
        using var command = connection.CreateCommand();
        command.CommandText = TagRowsSql;
        return ReadTagRows(command);
    }

    /// <summary>Every tag with its id, name, fold, and category, in the order they were added.</summary>
    internal const string TagRowsSql = "SELECT id, name, name_fold, category_id FROM tags ORDER BY position;";

    /// <summary>The tags <see cref="TagRowsSql"/> reads.</summary>
    internal static List<LibraryCatalogTag> ReadTagRows(SqliteCommand command)
    {
        using var reader = command.ExecuteReader();
        var rows = new List<LibraryCatalogTag>();
        while (reader.Read())
        {
            rows.Add(new LibraryCatalogTag
            {
                Id = reader.GetString(0),
                Name = reader.GetString(1),
                NameFold = reader.GetString(2),
                CategoryId = reader.GetString(3)
            });
        }

        return rows;
    }

    private static List<LibraryCatalogItem> ReadItemRows(SqliteConnection connection)
    {
        Dictionary<string, List<string>> tagsByItem;
        using (var tagCommand = connection.CreateCommand())
        {
            tagCommand.CommandText = "SELECT item_id, tag_id FROM item_tags ORDER BY item_id, position;";
            tagsByItem = ReadGroups(tagCommand);
        }

        using var command = connection.CreateCommand();
        command.CommandText = """
            SELECT id, source_id, full_path, full_path_fold, relative_path, relative_path_fold,
                   file_name, file_name_fold, duration_ticks, has_audio, integrated_loudness, peak_db,
                   is_favorite, is_blacklisted, play_count, last_played_utc, media_type, fingerprint,
                   fingerprint_algorithm, fingerprint_version, file_size_bytes, last_write_time_utc,
                   fingerprint_last_utc, fingerprint_status, loudness_error,
                   thumbnail_revision, thumbnail_width, thumbnail_height
            FROM items
            ORDER BY position;
            """;
        using var reader = command.ExecuteReader();
        var rows = new List<LibraryCatalogItem>();
        while (reader.Read())
        {
            var id = reader.GetString(0);
            rows.Add(new LibraryCatalogItem
            {
                Id = id,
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
                LastPlayedUtc = ReadUtc(reader, 15),
                MediaType = reader.GetInt32(16),
                Fingerprint = reader.IsDBNull(17) ? null : reader.GetString(17),
                FingerprintAlgorithm = reader.GetString(18),
                FingerprintVersion = reader.GetInt32(19),
                FileSizeBytes = reader.IsDBNull(20) ? null : reader.GetInt64(20),
                LastWriteTimeUtc = ReadUtc(reader, 21),
                FingerprintLastUtc = ReadUtc(reader, 22),
                FingerprintStatus = reader.IsDBNull(23) ? null : reader.GetInt32(23),
                LoudnessError = reader.IsDBNull(24) ? null : reader.GetString(24),
                ThumbnailRevision = !reader.IsDBNull(25) ? reader.GetString(25) : null,
                ThumbnailWidth = !reader.IsDBNull(26) ? reader.GetInt32(26) : null,
                ThumbnailHeight = !reader.IsDBNull(27) ? reader.GetInt32(27) : null,
                TagIds = tagsByItem.TryGetValue(id, out var tagIds) ? tagIds : []
            });
        }

        return rows;
    }

    /// <summary>
    /// Groups the rows of a two-column read, such as an <c>item_tags</c> read by item, by the first column, each key
    /// keeping the second column's values in the order read.
    /// </summary>
    internal static Dictionary<string, List<string>> ReadGroups(SqliteCommand command)
    {
        var groups = new Dictionary<string, List<string>>(StringComparer.Ordinal);
        using var reader = command.ExecuteReader();
        while (reader.Read())
        {
            var key = reader.GetString(0);
            if (!groups.TryGetValue(key, out var values))
            {
                values = [];
                groups[key] = values;
            }

            values.Add(reader.GetString(1));
        }

        return groups;
    }

    public static string NormalizeCategoryId(string? categoryId)
    {
        return string.IsNullOrWhiteSpace(categoryId) ? UncategorizedCategoryId : categoryId.Trim();
    }

    internal static DateTime? ReadUtc(SqliteDataReader reader, int ordinal)
    {
        if (reader.IsDBNull(ordinal))
        {
            return null;
        }

        return new DateTime(reader.GetInt64(ordinal), DateTimeKind.Utc);
    }

    /// <summary>
    /// A path, file name, title, or preset's or profile's name as the catalog compares it. A tag's <c>name_fold</c> is
    /// <see cref="Tags.TagNameFold"/>'s.
    /// </summary>
    public static string Fold(string value) => value.ToLowerInvariant();

    private static string ConnectionString(string databasePath, bool readOnly) =>
        ConnectionString(databasePath, readOnly ? SqliteOpenMode.ReadOnly : SqliteOpenMode.ReadWriteCreate);

    private static string ConnectionString(string databasePath, SqliteOpenMode mode)
    {
        var builder = new SqliteConnectionStringBuilder
        {
            DataSource = databasePath,
            Mode = mode,
            Pooling = false
        };
        return builder.ToString();
    }

    internal static SqliteConnection OpenWrite(string databasePath) => OpenWrite(databasePath, SqliteOpenMode.ReadWriteCreate);

    /// <summary>
    /// The connection a session keeps open between its calls. It never creates a missing database. It reads the database
    /// once its journal mode is set: SQLite opens a file only when it is read, and a catalog an import put in place only
    /// switches to the write-ahead log here.
    /// </summary>
    internal static SqliteConnection OpenKeeper(string databasePath)
    {
        var connection = OpenWrite(databasePath, SqliteOpenMode.ReadWrite);
        try
        {
            ExecuteScalarInt(connection, "SELECT COUNT(*) FROM sqlite_schema;");
            return connection;
        }
        catch
        {
            connection.Dispose();
            throw;
        }
    }

    private static SqliteConnection OpenWrite(string databasePath, SqliteOpenMode mode)
    {
        var connection = new SqliteConnection(ConnectionString(databasePath, mode));
        try
        {
            connection.Open();
            connection.DefaultTimeout = 1;
            Execute(connection, "PRAGMA journal_mode=WAL;");
            Execute(connection, "PRAGMA synchronous=NORMAL;");
            Execute(connection, "PRAGMA busy_timeout=1000;");
            return connection;
        }
        catch
        {
            connection.Dispose();
            throw;
        }
    }

    internal static int Execute(SqliteConnection connection, SqliteTransaction transaction, string sql, params (string Name, object Value)[] parameters)
    {
        using var command = connection.CreateCommand();
        command.Transaction = transaction;
        command.CommandText = sql;
        foreach (var (name, value) in parameters)
        {
            command.Parameters.AddWithValue(name, value);
        }

        return command.ExecuteNonQuery();
    }

    private static SqliteConnection OpenReadOnly(string databasePath)
    {
        var connection = new SqliteConnection(ConnectionString(databasePath, readOnly: true));
        connection.Open();
        return connection;
    }

    private static void Execute(SqliteConnection connection, string sql, params (string Name, object Value)[] parameters)
    {
        using var command = connection.CreateCommand();
        command.CommandText = sql;
        foreach (var (name, value) in parameters)
        {
            command.Parameters.AddWithValue(name, value);
        }

        command.ExecuteNonQuery();
    }

    internal static int ExecuteScalarInt(SqliteConnection connection, string sql, SqliteTransaction? transaction = null)
    {
        using var command = connection.CreateCommand();
        command.Transaction = transaction;
        command.CommandText = sql;
        var value = command.ExecuteScalar();
        return value is long number ? (int)number : Convert.ToInt32(value, CultureInfo.InvariantCulture);
    }

    /// <summary>
    /// Finishes or rolls back a replace that stopped part way. When a newer build wrote one of the
    /// files, or a file it needs to judge could not be read to tell what it is, it changes nothing and
    /// says why. It judges each file with the same check as open, so a file open would refuse never
    /// takes the place of a usable one, and a damaged library.db it replaces is kept as a refused file.
    /// </summary>
    private static CatalogFilesCheck RecoverReplace(string directory)
    {
        var newer = CheckNewerCatalog(directory);
        if (newer != CatalogFilesCheck.Clear)
        {
            return newer;
        }

        var live = Path.Combine(directory, DatabaseFileName);
        var incoming = Path.Combine(directory, IncomingFileName);
        var previous = Path.Combine(directory, PreviousFileName);
        var liveState = CheckCatalogFile(live);
        if (liveState == CatalogFileState.Unreadable)
        {
            return CatalogFilesCheck.Unreadable;
        }

        if (liveState == CatalogFileState.Usable)
        {
            DeleteSidecars(incoming);
            DeleteSidecars(previous);
            return CatalogFilesCheck.Clear;
        }

        var previousState = CheckCatalogFile(previous);
        if (previousState == CatalogFileState.Unreadable)
        {
            return CatalogFilesCheck.Unreadable;
        }

        if (previousState == CatalogFileState.Usable)
        {
            // A damaged library.db is kept as a refused file, as open keeps one.
            if (liveState == CatalogFileState.Damaged)
            {
                Quarantine(live);
            }
            else
            {
                DeleteSidecars(live);
            }

            MoveDatabase(previous, live);
            DeleteSidecars(incoming);
            SyncDirectory(directory);
            return CatalogFilesCheck.Clear;
        }

        if (liveState == CatalogFileState.Missing)
        {
            var incomingState = CheckCatalogFile(incoming);
            if (incomingState == CatalogFileState.Unreadable)
            {
                return CatalogFilesCheck.Unreadable;
            }

            if (incomingState == CatalogFileState.Usable)
            {
                MoveDatabase(incoming, live);
                SyncDirectory(directory);
                return CatalogFilesCheck.Clear;
            }
        }

        DeleteSidecars(incoming);
        return CatalogFilesCheck.Clear;
    }

    private static bool IsHealthyFile(string databasePath)
    {
        return CheckCatalogFile(databasePath) == CatalogFileState.Usable;
    }

    private static void CheckpointStandalone(string databasePath)
    {
        using (var connection = new SqliteConnection(ConnectionString(databasePath, readOnly: false)))
        {
            connection.Open();
            connection.DefaultTimeout = 5;
            Execute(connection, "PRAGMA busy_timeout=5000;");
            Execute(connection, "PRAGMA wal_checkpoint(TRUNCATE);");
            Execute(connection, "PRAGMA journal_mode=DELETE;");
        }

        DeleteIfExists(databasePath + "-wal");
        DeleteIfExists(databasePath + "-shm");
        DeleteIfExists(databasePath + "-journal");
        SyncFile(databasePath);
    }

    private static void RestorePreviousOverLive(string directory)
    {
        var live = Path.Combine(directory, DatabaseFileName);
        var previous = Path.Combine(directory, PreviousFileName);
        if (!File.Exists(previous) && !Sidecars(previous).Any(File.Exists))
        {
            return;
        }

        DeleteSidecars(live);
        MoveDatabase(previous, live);
    }

    private static void MoveDatabase(string source, string destination)
    {
        if (File.Exists(destination) || Sidecars(destination).Any(File.Exists))
        {
            throw new IOException($"Cannot move '{source}' onto '{destination}'.");
        }

        if (File.Exists(source))
        {
            File.Move(source, destination);
        }

        foreach (var suffix in new[] { "-wal", "-shm", "-journal" })
        {
            var from = source + suffix;
            if (File.Exists(from))
            {
                File.Move(from, destination + suffix);
            }
        }
    }

    private static void Quarantine(string databasePath)
    {
        var directory = Path.GetDirectoryName(databasePath)!;
        var target = Path.Combine(directory, RefusedFileName);
        var suffix = 1;
        while (File.Exists(target) || Sidecars(target).Any(File.Exists))
        {
            target = Path.Combine(directory, RefusedFileName + "." + suffix);
            suffix++;
        }

        MoveIfExists(databasePath, target);
        foreach (var sidecar in Sidecars(databasePath))
        {
            MoveIfExists(sidecar, Path.Combine(directory, Path.GetFileName(target) + sidecar[databasePath.Length..]));
        }
    }

    private static void DeleteSidecars(string databasePath)
    {
        DeleteIfExists(databasePath);
        foreach (var sidecar in Sidecars(databasePath))
        {
            DeleteIfExists(sidecar);
        }
    }

    private static IEnumerable<string> Sidecars(string databasePath)
    {
        yield return databasePath + "-wal";
        yield return databasePath + "-shm";
        yield return databasePath + "-journal";
    }

    private static void MoveIfExists(string source, string destination)
    {
        if (File.Exists(source))
        {
            File.Move(source, destination);
        }
    }

    private static void DeleteIfExists(string path)
    {
        if (File.Exists(path))
        {
            File.Delete(path);
        }
    }

    internal static void SyncFile(string path)
    {
        using var stream = new FileStream(path, FileMode.Open, FileAccess.ReadWrite, FileShare.ReadWrite);
        stream.Flush(true);
    }

    private static void PublishDatabase(string tempPath, string databasePath)
    {
        if (OperatingSystem.IsWindows())
        {
            if (!MoveFileExW(tempPath, databasePath, WindowsPublishMoveFlags))
            {
                var error = Marshal.GetLastWin32Error();
                throw new IOException($"Could not publish '{databasePath}'. Error {error}.");
            }

            return;
        }

        File.Move(tempPath, databasePath);
    }

    /// <summary>Makes the names of the files just written or moved in <paramref name="directory"/> durable on disk.</summary>
    public static void SyncDirectory(string directory)
    {
        if (OperatingSystem.IsWindows())
        {
            // The publish rename uses MOVEFILE_WRITE_THROUGH, so the new name is already on disk.
            return;
        }

        if (OperatingSystem.IsLinux() || OperatingSystem.IsMacOS())
        {
            SyncDirectoryUnix(directory);
            return;
        }

        throw new PlatformNotSupportedException($"Cannot sync '{directory}' on this operating system.");
    }

    private static void SyncDirectoryUnix(string directory)
    {
        var fd = open(directory, 0);
        if (fd < 0)
        {
            throw new IOException($"Could not open '{directory}' to sync it. Error {Marshal.GetLastWin32Error()}.");
        }

        try
        {
            if (fsync(fd) != 0)
            {
                var error = Marshal.GetLastWin32Error();
                throw new IOException($"Could not sync '{directory}'. Error {error}.");
            }
        }
        finally
        {
            _ = close(fd);
        }
    }

    [DllImport("kernel32.dll", EntryPoint = "MoveFileExW", SetLastError = true, CharSet = CharSet.Unicode)]
    private static extern bool MoveFileExW(string lpExistingFileName, string lpNewFileName, uint dwFlags);

    [DllImport("libc", EntryPoint = "open", SetLastError = true)]
    private static extern int open(string pathname, int flags);

    [DllImport("libc", SetLastError = true)]
    private static extern int fsync(int fd);

    [DllImport("libc", SetLastError = true)]
    private static extern int close(int fd);

    private static bool HasTables(SqliteConnection connection, IReadOnlyList<string> required)
    {
        using var command = connection.CreateCommand();
        command.CommandText = "SELECT name FROM sqlite_master WHERE type = 'table';";
        using var reader = command.ExecuteReader();
        var names = new HashSet<string>(StringComparer.Ordinal);
        while (reader.Read())
        {
            names.Add(reader.GetString(0));
        }

        return required.All(names.Contains);
    }

    private static bool HasItemColumn(SqliteConnection connection, string column)
    {
        using var command = connection.CreateCommand();
        command.CommandText = "SELECT 1 FROM pragma_table_info('items') WHERE name = $name LIMIT 1;";
        command.Parameters.AddWithValue("$name", column);
        var value = command.ExecuteScalar();
        return value != null && value != DBNull.Value;
    }
}
