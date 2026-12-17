using System.Text.Json;
using System.Text.Json.Serialization;
using ReelRoulette.Core.Library;

namespace ReelRoulette.Server.Contracts;

public sealed class VersionResponse
{
    public string AppVersion { get; set; } = "dev";
    public string AssetsVersion { get; set; } = string.Empty;

    /// <summary>What this caller may do: only Show in File Manager, for a caller its route would accept.</summary>
    public List<string> Capabilities { get; set; } = [];

    /// <summary>Whether the server has a library, as <c>/control/status</c> reports it.</summary>
    public string LibraryState { get; set; } = "ready";
    /// <summary>Why there is no library and what to do about it, or null while it is ready.</summary>
    public string? LibraryMessage { get; set; }
    /// <summary>
    /// Why the server runs with default settings, since it couldn't read its settings file as it started, and how to get
    /// the saved ones back, or null while it runs with its saved settings.
    /// </summary>
    public string? SettingsMessage { get; set; }
}

public sealed class PresetResponse
{
    public string Id { get; set; } = string.Empty;

    /// <summary><c>filter</c>, <c>settings</c>, or <c>randomization</c>.</summary>
    public string Kind { get; set; } = string.Empty;

    public string Name { get; set; } = string.Empty;

    /// <summary>A filter preset's filter, or null for another kind's.</summary>
    public JsonElement? FilterState { get; set; }

    /// <summary>A settings or randomization preset's values, or null for a filter preset.</summary>
    public JsonElement? Values { get; set; }
}

/// <summary>A profile: a named view of the library that shows every source, following newly added ones, or a chosen list.</summary>
public sealed class ProfileResponse
{
    public string Id { get; set; } = string.Empty;
    public string Name { get; set; } = string.Empty;

    /// <summary>The profile's color as <c>#rrggbb</c>.</summary>
    public string Color { get; set; } = string.Empty;

    /// <summary>Whether this is the default profile, which always shows every source and can't be deleted.</summary>
    public bool IsDefault { get; set; }

    public bool FollowsAllSources { get; set; } = true;

    /// <summary>The chosen sources' ids, empty while the profile follows all sources.</summary>
    public List<string> SourceIds { get; set; } = [];

    /// <summary>The profile's default filter as it was saved, or null for the built-in default filter.</summary>
    public JsonElement? DefaultFilter { get; set; }

    /// <summary>The ids of the tags that the profile hides by their own visibility, none for the default profile.</summary>
    public List<string> HiddenTagIds { get; set; } = [];

    /// <summary>The categories the profile hides, whose tags it hides too, none for the default profile.</summary>
    public List<string> HiddenCategoryIds { get; set; } = [];

    /// <summary>The presets the profile hides, none for the default profile.</summary>
    public List<string> HiddenPresetIds { get; set; } = [];

    /// <summary>The playlists the profile hides, none for the default profile.</summary>
    public List<string> HiddenPlaylistIds { get; set; } = [];
}

/// <summary>A saved list of library items in order, as a profile shows it.</summary>
public sealed class PlaylistResponse
{
    public string Id { get; set; } = string.Empty;
    public string Name { get; set; } = string.Empty;

    /// <summary>The filter preset the playlist keeps, or null for Default. The preset may be gone, or hidden in the profile.</summary>
    public string? FilterPresetId { get; set; }

    /// <summary>
    /// The catalog ids of the entries the profile shows, in order, each as often as the playlist holds it: those in sources
    /// the profile shows that are turned on.
    /// </summary>
    public List<string> ItemIds { get; set; } = [];

    /// <summary>How many entries the profile doesn't show, in sources it hides or that are turned off.</summary>
    public int HiddenItemCount { get; set; }
}

/// <summary>Every profile, the default first, and what a profile added later would hide.</summary>
public sealed class ProfileListResponse
{
    public List<ProfileResponse> Profiles { get; set; } = [];
    public NewProfilesResponse NewProfiles { get; set; } = new();
}

/// <summary>What a profile added later would hide: the tags, categories, presets, and playlists new profiles don't show.</summary>
public sealed class NewProfilesResponse
{
    /// <summary>The ids of the tags that new profiles don't show.</summary>
    public List<string> HiddenTagIds { get; set; } = [];

    public List<string> HiddenCategoryIds { get; set; } = [];
    public List<string> HiddenPresetIds { get; set; } = [];
    public List<string> HiddenPlaylistIds { get; set; } = [];
}

public sealed class SourceResponse
{
    public string Id { get; set; } = string.Empty;
    public string RootPath { get; set; } = string.Empty;
    public string? DisplayName { get; set; }
    public bool IsEnabled { get; set; } = true;

    /// <summary>What it takes: "all", "videos", or "photos".</summary>
    public string MediaTypes { get; set; } = SourceMediaTypes.All;

    /// <summary>What it holds: "any" or "movies".</summary>
    public string Contents { get; set; } = SourceContents.Any;
}

public sealed class LibraryStatsResponse
{
    public LibraryGlobalStatsResponse Global { get; set; } = new();
    public List<SourceStatsResponse> Sources { get; set; } = [];
}

public sealed class LibraryGlobalStatsResponse
{
    public int TotalVideos { get; set; }
    public int TotalPhotos { get; set; }
    public int TotalMedia { get; set; }
    public int Favorites { get; set; }
    public int Blacklisted { get; set; }
    public int Rated { get; set; }
    public int UniquePlayedMedia { get; set; }
    public int NeverPlayedMedia { get; set; }
    public int TotalPlays { get; set; }
    public int VideosWithAudio { get; set; }
    public int VideosWithoutAudio { get; set; }
    public double BaselineLoudnessLufs { get; set; } = -18.0;
}

public sealed class LibraryItemReadRequest
{
    public string? Id { get; set; }
}

public sealed class SourceStatsResponse
{
    public string SourceId { get; set; } = string.Empty;
    public string RootPath { get; set; } = string.Empty;
    public string? DisplayName { get; set; }
    public bool IsEnabled { get; set; } = true;
    public string MediaTypes { get; set; } = SourceMediaTypes.All;
    public string Contents { get; set; } = SourceContents.Any;
    public int TotalVideos { get; set; }
    public int TotalPhotos { get; set; }
    public int TotalMedia { get; set; }
    public int VideosWithAudio { get; set; }
    public int VideosWithoutAudio { get; set; }
    public double TotalDurationSeconds { get; set; }
    public double? AverageDurationSeconds { get; set; }
}

public sealed class UpdateSourceEnabledRequest
{
    public bool IsEnabled { get; set; }
}

/// <summary>
/// A folder on the server machine to add as a source, as the user typed it, its name, what it takes, and what it holds.
/// </summary>
public sealed class AddSourceRequest
{
    public string? RootPath { get; set; }

    /// <summary>The source's name; empty or missing names it after its folder.</summary>
    public string? DisplayName { get; set; }

    public string? MediaTypes { get; set; }
    public string? Contents { get; set; }
}

/// <summary>A folder on the server machine, as the user typed it.</summary>
public sealed class SourcePathRequest
{
    public string? RootPath { get; set; }

    /// <summary>Checks only that the folder is a full path to a folder on the server, for an import's source folder.</summary>
    public bool ForImport { get; set; }

    /// <summary>
    /// The source being edited, for a new folder of its own, which the check leaves it out of and looks for its files in.
    /// </summary>
    public string? SourceId { get; set; }
}

/// <summary>An uploaded library, kept for its import: its sources, ordered by name ignoring case.</summary>
public sealed class LibraryImportUploadResponse
{
    public List<LibraryImportSourceResponse> Sources { get; set; } = [];
}

/// <summary>A source of an uploaded library: its name, and its folder on the machine it came from, which a remap names.</summary>
public sealed class LibraryImportSourceResponse
{
    public string Name { get; set; } = string.Empty;
    public string RootPath { get; set; } = string.Empty;
}

/// <summary>
/// An import: of one of the server's backups, by its name, which restores it, or of the uploaded library, with the source
/// folders to point at folders on this server.
/// </summary>
public sealed class LibraryImportRequest
{
    public string? Backup { get; set; }
    public List<SourceRemap>? Remap { get; set; }
}

/// <summary>The backups a restore can open, those taken before an import, a restore, or an upgrade first, then the others, newest first.</summary>
public sealed class LibraryBackupListResponse
{
    public List<LibraryBackupResponse> Backups { get; set; } = [];
}

/// <summary>A backup a restore can open: its file name, when it was made, and what kept it or what it came before.</summary>
public sealed class LibraryBackupResponse
{
    public string Name { get; set; } = string.Empty;
    public DateTimeOffset CreatedAt { get; set; }

    /// <summary>"import", "restore", or "upgrade" for the backup taken before one, left out for any other.</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? TakenBefore { get; set; }

    /// <summary>Kept only by daily retention, beyond the backups kept.</summary>
    public bool Daily { get; set; }
}

/// <summary>A source folder of an imported library, pointed at a folder on this server.</summary>
public sealed class SourceRemap
{
    public string From { get; set; } = string.Empty;
    public string To { get; set; } = string.Empty;
}

/// <summary>Whether a typed folder can be added as a source.</summary>
public sealed class SourcePathCheckResponse
{
    /// <summary>Why the folder can't be added, as a sentence for the user, or null when it can.</summary>
    public string? Message { get; set; }

    /// <summary>
    /// The name a source added at the folder shows without one of its own, or null for a path that isn't a full one.
    /// </summary>
    public string? DefaultName { get; set; }
}

public sealed class UpdateSourceRequest
{
    /// <summary>The source's folder on the server, as the user typed it; another folder than its own moves the source there.</summary>
    public string? RootPath { get; set; }

    /// <summary>The source's name; empty clears it, so the source shows its folder's name.</summary>
    public string? DisplayName { get; set; }
    public string? MediaTypes { get; set; }
    public string? Contents { get; set; }
}

/// <summary>
/// What a random pick and its Shuffle cycle keep to: the filter, the media types, the options, and the profile. The cycle
/// route's body, which a pick's and a record's extend.
/// </summary>
public class RandomCycleRequest
{
    /// <summary>The filter to pick with, or null for the built-in default filter, whatever the profile's own.</summary>
    public JsonElement? FilterState { get; set; }
    public bool IncludeVideos { get; set; } = true;
    public bool IncludePhotos { get; set; } = true;

    /// <summary>The options the pick combines, or null for every option's default.</summary>
    public RandomPickOptionsRequest? Options { get; set; }

    /// <summary>
    /// The device's active profile, whose sources the request keeps to and whose shuffle cycle it uses, or null for the
    /// default profile.
    /// </summary>
    public string? ProfileId { get; set; }
}

/// <summary>A random pick's body: the cycle's, with the device's queue, which the pick avoids. A pick ahead's extends it.</summary>
public class RandomRequest : RandomCycleRequest
{
    /// <summary>The item ids in the device's queue, in order, played entries and waiting picks included, which a pick avoids.</summary>
    public List<string>? QueueItemIds { get; set; }
}

/// <summary>Random picks made ahead of time, which count only once they join the queue.</summary>
public sealed class RandomAheadRequest : RandomRequest
{
    /// <summary>How many to pick, 1 to 50; any other number reads as the nearer of the two.</summary>
    public int Count { get; set; }

    /// <summary>
    /// How many of <see cref="RandomRequest.QueueItemIds"/>' last entries are waiting picks, made ahead and not yet in
    /// the queue proper. Reads as 0 to their count.
    /// </summary>
    public int WaitingPicks { get; set; }
}

/// <summary>Picks made ahead that joined the device's queue, to count in the profile's shuffle cycle.</summary>
public sealed class RandomRecordRequest : RandomCycleRequest
{
    /// <summary>The item ids of the files that joined, in queue order.</summary>
    public List<string> ItemIds { get; set; } = [];
}

/// <summary>
/// The options a random pick combines, each defaulting when missing. When the pick reads the options, a window other
/// than 1, 7, 30, 90, or null reads as 30, and a null or unknown tag spread as off.
/// </summary>
public sealed class RandomPickOptionsRequest
{
    public bool Shuffle { get; set; } = true;

    /// <summary>1, 7, 30, or 90 days, or null for until everything has played. Any other value reads as 30.</summary>
    public int? RememberPlaysForDays { get; set; } = 30;

    public bool SpreadByFolder { get; set; } = true;

    /// <summary><c>off</c>, <c>allTags</c>, or <c>byCategory</c>, in any case. Any other value reads as off.</summary>
    public string? SpreadByTags { get; set; } = "off";

    /// <summary>The categories whose tags count under <c>byCategory</c>.</summary>
    public List<string>? SpreadCategoryIds { get; set; } = [];

    public bool FavorLessPlayed { get; set; }
    public bool FavorNewlyAdded { get; set; }
    public bool FavorNewlyCreated { get; set; }
    public bool FavorHigherRated { get; set; }
}

/// <summary>A random pick's answer: the picked item, or null when nothing is eligible, and the cycle numbers after it.</summary>
public sealed class RandomPickResponse
{
    public PlaybackItemResponse? Item { get; set; }
    public RandomPickCycleResponse Cycle { get; set; } = new();
}

/// <summary>Random picks made ahead, in order, and the profile's cycle numbers as they stand.</summary>
public sealed class RandomAheadResponse
{
    public List<PlaybackItemResponse> Items { get; set; } = [];
    public RandomPickCycleResponse Cycle { get; set; } = new();
}

/// <summary>A profile's Shuffle cycle: the eligible items picked within the window, the eligible items, and those left.</summary>
public sealed class RandomPickCycleResponse
{
    public int Picked { get; set; }
    public int Eligible { get; set; }
    public int Remaining { get; set; }
}

public sealed class RandomResetRequest
{
    /// <summary>The device's active profile, whose shuffle cycle starts over, or null for the default profile.</summary>
    public string? ProfileId { get; set; }
}

/// <summary>An item to play, as a random pick and a playback session's start give it.</summary>
public sealed class PlaybackItemResponse
{
    /// <summary>Full path of the file, which the WebUI's Info tab shows.</summary>
    public string Id { get; set; } = string.Empty;
    public string ItemId { get; set; } = string.Empty;

    /// <summary>The file's name, which copying it and a message about a file that couldn't play use.</summary>
    public string FileName { get; set; } = string.Empty;

    /// <summary>The item's title, left out while it has none, so the item shows its file's name without the extension.</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Title { get; set; }

    public string MediaType { get; set; } = "video";
    public double? DurationSeconds { get; set; }
    public double? IntegratedLoudness { get; set; }
    public double? PeakDb { get; set; }
    public bool IsFavorite { get; set; }
    public bool IsBlacklisted { get; set; }
    /// <summary>The rating in stars, from 0.5 to 5 in half-star steps, or null for none.</summary>
    public double? Rating { get; set; }

    /// <summary>
    /// Where the video was left, for a play to resume from. Null for a photo, a video without a saved place, and a random
    /// pick, since the session its play starts carries the place.
    /// </summary>
    public ResumePosition? ResumePosition { get; set; }
}

/// <summary>Where a video was left, and the player's duration the place was saved against.</summary>
public sealed class ResumePosition
{
    public double PositionSeconds { get; set; }
    public double DurationSeconds { get; set; }
}

public sealed class ResumePositionSaveRequest
{
    public string? ItemId { get; set; }
    public double PositionSeconds { get; set; }

    /// <summary>The video's duration as the player has it.</summary>
    public double DurationSeconds { get; set; }

    /// <summary>
    /// Whether the place settles, as when the video is paused or left or the page goes, so other devices' Library tiles
    /// follow it. The throttled saves while a video plays don't.
    /// </summary>
    public bool Settles { get; set; }
}

/// <summary>A playback session's start: the item, what the browser plays, and whether it failed to play the item's last session.</summary>
public sealed class PlaybackSessionCreateRequest
{
    public string ItemId { get; set; } = string.Empty;
    public PlaybackHints Hints { get; set; } = new();

    /// <summary>
    /// The browser failed to play the item's last session, so this one transcodes it. Nothing remembers it: the next
    /// session for the item decides afresh.
    /// </summary>
    public bool PlaybackFailed { get; set; }

    /// <summary>The client's installation, as the event stream's <c>clientId</c> names it.</summary>
    public string? ClientId { get; set; }

    /// <summary>
    /// The client's page, the WebUI's per tab, as the event stream's <c>sessionId</c> names it. A session from a page ends
    /// that page's earlier remux and transcode sessions.
    /// </summary>
    public string? SessionId { get; set; }
}

/// <summary>
/// What the browser plays, by the fixed keys the server names containers and codecs by: the containers it plays as one
/// file, and the video and audio codecs it decodes in MP4.
/// </summary>
public sealed class PlaybackHints
{
    public List<string> Containers { get; set; } = [];
    public List<string> VideoCodecs { get; set; } = [];
    public List<string> AudioCodecs { get; set; } = [];

    /// <summary>Whether the browser plays an MKV's or WebM's laced sound whole, which Firefox doesn't through Web Audio.</summary>
    public bool PlaysLacedAudio { get; set; }
}

/// <summary>A playback session: how its item plays, and why, and its stream.</summary>
public sealed class PlaybackSessionResponse
{
    public string PlaybackSessionId { get; set; } = string.Empty;
    public string ItemId { get; set; } = string.Empty;
    public string Mode { get; set; } = string.Empty;
    public string Delivery { get; set; } = string.Empty;
    public string Reason { get; set; } = string.Empty;

    /// <summary>The item's media URL for a direct session, or its HLS playlist's URL for a remux or transcode.</summary>
    public string StreamUrl { get; set; } = string.Empty;

    /// <summary>Whether the session's stream encodes the video, which can keep its first segment waiting.</summary>
    public bool EncodesVideo { get; set; }
}

/// <summary>A playback session's start: the session, and the item it plays, with where the video was left.</summary>
public sealed class PlaybackStartResponse
{
    public PlaybackSessionResponse Session { get; set; } = new();
    public PlaybackItemResponse Item { get; set; } = new();
}

/// <summary>The server's live playback sessions and its encode slots, for diagnostics.</summary>
public sealed class PlaybackDiagnosticsResponse
{
    /// <summary>How many runs that encode the video may go at once, the playback settings' limit.</summary>
    public int MaxConcurrentVideoEncodes { get; set; }

    /// <summary>How many runs that encode the video are going now, each holding a slot.</summary>
    public int VideoEncodesRunning { get; set; }

    /// <summary>How many requests wait for a slot, to start a run that encodes the video.</summary>
    public int VideoEncodesWaiting { get; set; }

    /// <summary>The live sessions, the most recently used first.</summary>
    public List<PlaybackSessionDiagnostics> Sessions { get; set; } = [];
}

/// <summary>One live playback session, for diagnostics. It leaves out the session's id, which is its media token.</summary>
public sealed class PlaybackSessionDiagnostics
{
    public string ItemId { get; set; } = string.Empty;

    /// <summary>The item's file name, as the session started.</summary>
    public string FileName { get; set; } = string.Empty;

    /// <summary>The item's title as the session started, or null when it had none, so it shows by its file's name.</summary>
    public string? Title { get; set; }

    public string Mode { get; set; } = string.Empty;
    public string Reason { get; set; } = string.Empty;

    /// <summary>The installation that started the session, when it said.</summary>
    public string? ClientId { get; set; }

    /// <summary>The page that started the session, when it said.</summary>
    public string? SessionId { get; set; }

    public DateTimeOffset LastUsedUtc { get; set; }

    /// <summary>
    /// What the session's stream is doing: <c>none</c>, <c>waiting</c>, <c>running</c>, <c>paused</c>, <c>finished</c>, or
    /// <c>failed</c>.
    /// </summary>
    public string Conversion { get; set; } = string.Empty;

    /// <summary>Whether the session's runs encode the video, so each takes an encode slot.</summary>
    public bool EncodesVideo { get; set; }
}

public sealed class FavoriteRequest
{
    public string ItemId { get; set; } = string.Empty;
    public bool IsFavorite { get; set; }
    public string? ClientId { get; set; }
}

public sealed class BlacklistRequest
{
    public string ItemId { get; set; } = string.Empty;
    public bool IsBlacklisted { get; set; }
    public string? ClientId { get; set; }
}

public sealed class RatingRequest
{
    public string ItemId { get; set; } = string.Empty;
    /// <summary>The rating in stars, a multiple of 0.5 from 0.5 to 5, or null to clear it.</summary>
    public double? Rating { get; set; }
    public string? ClientId { get; set; }
}

public sealed class ItemRatingResponse
{
    public string ItemId { get; set; } = string.Empty;
    /// <summary>The rating in stars, or null for none.</summary>
    public double? Rating { get; set; }
    /// <summary>The revision of the event the change published, or the current revision when nothing changed.</summary>
    public long Revision { get; set; }
}

public sealed class RecordPlaybackRequest
{
    public string? ClientId { get; set; }
    public string? SessionId { get; set; }
    public string ItemId { get; set; } = string.Empty;

    /// <summary>
    /// When the play was, as a time such as <c>2024-05-02T21:00:00Z</c>, with <c>Z</c> or an offset, or null for now.
    /// It's text the route reads, so a time without an offset is refused rather than taken as the server's local time.
    /// </summary>
    public string? PlayedAtUtc { get; set; }
}

/// <summary>Names either every item, with <see cref="AllItems"/>, or the items in <see cref="ItemIds"/>, never both.</summary>
public sealed class ClearPlaybackStatsRequest
{
    public bool AllItems { get; set; }
    public List<string>? ItemIds { get; set; }
}

public sealed class ClearPlaybackStatsResponse
{
    /// <summary>How many of the named items are in the library, whether or not they had stats to clear.</summary>
    public int Count { get; set; }
}

public sealed class RecordPlaybackResponse
{
    public bool Accepted { get; set; } = true;
    public string ItemId { get; set; } = string.Empty;
    public long Revision { get; set; }
    public int PlayCount { get; set; }
    public DateTime? LastPlayedUtc { get; set; }
}

public sealed class RecordPlaybackResult
{
    public bool Found { get; set; }
    public string ItemId { get; set; } = string.Empty;
    public int PlayCount { get; set; }
    /// <summary>The item's last played after a found play, which a dated play older than the one kept leaves as it was.</summary>
    public DateTime LastPlayedUtc { get; set; }
    public DateTime? PreviousLastPlayedUtc { get; set; }
}

public sealed class LibraryStateResponse
{
    public string ItemId { get; set; } = string.Empty;
    public string Path { get; set; } = string.Empty;
    public bool IsFavorite { get; set; }
    public bool IsBlacklisted { get; set; }
    public long Revision { get; set; }
}

public sealed class BulkItemStateRequest
{
    public List<string>? ItemIds { get; set; }

    /// <summary><c>favorite</c> or <c>blacklist</c>.</summary>
    public string? Flag { get; set; }

    /// <summary>True sets the flag, false clears it.</summary>
    public bool Value { get; set; }

    public string? ClientId { get; set; }
}

public sealed class BulkRatingRequest
{
    public List<string>? ItemIds { get; set; }

    /// <summary>The rating in stars, a multiple of 0.5 from 0.5 to 5, or null to clear it.</summary>
    public double? Rating { get; set; }

    public string? ClientId { get; set; }
}

/// <summary>Changes one item's metadata.</summary>
public sealed class ItemMetadataRequest
{
    public string ItemId { get; set; } = string.Empty;

    /// <summary>
    /// The fields to change, as an object: a field it names is set, or cleared with null or blank text, and a field it
    /// leaves out keeps its value.
    /// </summary>
    public JsonElement? Metadata { get; set; }

    public string? ClientId { get; set; }
}

/// <summary><c>GET /control/tmdb-settings</c>'s answer: whether the TMDB token is set, never the token.</summary>
public sealed class TmdbSettingsResponse
{
    public bool TokenSet { get; set; }
}

/// <summary>
/// The TMDB token to save, or null or blank to clear it. It's required, so a body without it is refused rather than read
/// as a clear.
/// </summary>
public sealed class TmdbSettingsRequest
{
    public required string? Token { get; set; }
}

/// <summary><c>POST /control/tmdb-settings</c>'s answer: whether a token is set now, and whether TMDB checked it.</summary>
public sealed class TmdbTokenSaveResponse
{
    public bool TokenSet { get; set; }

    /// <summary>True when TMDB accepted the token; false when it was saved unchecked, or cleared.</summary>
    public bool Checked { get; set; }
}

/// <summary>Fetches the named items' movies from TMDB.</summary>
public sealed class TmdbFetchRequest
{
    public List<string>? ItemIds { get; set; }

    public string? ClientId { get; set; }
}

/// <summary>How a fetch from TMDB went, among the named items' movies.</summary>
public sealed class TmdbFetchResponse
{
    public int Fetched { get; set; }
    public int Changed { get; set; }
    public int Failed { get; set; }

    /// <summary>What stopped the fetch, by its API name, or null when nothing did.</summary>
    public string? Problem { get; set; }
}

/// <summary>Changes the same metadata fields on several items in one write.</summary>
public sealed class BulkItemMetadataRequest
{
    public List<string>? ItemIds { get; set; }

    /// <summary>The fields to change, as <see cref="ItemMetadataRequest.Metadata"/> describes.</summary>
    public JsonElement? Metadata { get; set; }

    public string? ClientId { get; set; }
}

/// <summary>An item's metadata, each field null when it isn't set.</summary>
public sealed class ItemMetadataSnapshot
{
    public string? Title { get; set; }
    public DateOnly? ReleaseDate { get; set; }

    public static ItemMetadataSnapshot From(ItemMetadata metadata) => new()
    {
        Title = metadata.Title,
        ReleaseDate = metadata.ReleaseDate
    };
}

public sealed class ItemMetadataResponse
{
    public string ItemId { get; set; } = string.Empty;
    public ItemMetadataSnapshot Metadata { get; set; } = new();

    /// <summary>The revision of the event the change published, or the current revision when nothing changed.</summary>
    public long Revision { get; set; }
}

public sealed class BulkChangeResponse
{
    /// <summary>How many of the named items are in the library, each of which now has the requested state.</summary>
    public int Count { get; set; }
}

public sealed class DeleteFilesRequest
{
    public List<string>? ItemIds { get; set; }
}

public sealed class DeleteFilesResponse
{
    /// <summary>How many files were deleted, each of whose items was removed from the library.</summary>
    public int DeletedCount { get; set; }

    /// <summary>The items whose file wasn't on disk or couldn't be deleted. They stay in the library.</summary>
    public List<string> FailedItemIds { get; set; } = [];
}

public sealed class PairRequest
{
    public string? Token { get; set; }
}

public sealed class AddPresetRequest
{
    /// <summary><c>filter</c>, <c>settings</c>, or <c>randomization</c>.</summary>
    public string? Kind { get; set; }

    public string? Name { get; set; }

    /// <summary>A filter preset's filter, read for that kind alone.</summary>
    public JsonElement? FilterState { get; set; }

    /// <summary>A settings or randomization preset's values, read for those kinds alone.</summary>
    public JsonElement? Values { get; set; }

    public string? ClientId { get; set; }
}

public sealed class UpdatePresetRequest
{
    /// <summary>A filter preset's new filter, read for that kind alone.</summary>
    public JsonElement? FilterState { get; set; }

    /// <summary>A settings or randomization preset's new values, read for those kinds alone.</summary>
    public JsonElement? Values { get; set; }

    /// <summary>
    /// The profile a filter preset's update is made in: the preset keeps its stored conditions on what the profile hides.
    /// </summary>
    public string? ProfileId { get; set; }

    public string? ClientId { get; set; }
}

public sealed class RenamePresetRequest
{
    public string? Name { get; set; }
    public string? ClientId { get; set; }
}

public sealed class ReorderPresetsRequest
{
    /// <summary><c>filter</c>, <c>settings</c>, or <c>randomization</c>.</summary>
    public string? Kind { get; set; }

    /// <summary>The id of every preset of the kind, once each, in the new order.</summary>
    public List<string>? PresetIds { get; set; }
    public string? ClientId { get; set; }
}

public sealed class DeletePresetRequest
{
    public string? ClientId { get; set; }
}

public sealed class AddPlaylistRequest
{
    public string? Name { get; set; }

    /// <summary>The entries' catalog ids, in order; ids the library doesn't have are left out.</summary>
    public List<string>? ItemIds { get; set; }

    /// <summary>The filter preset the playlist keeps, stored as posted; null or blank is Default.</summary>
    public string? FilterPresetId { get; set; }

    /// <summary>The device's active profile, which the answer shows the playlist as.</summary>
    public string? ProfileId { get; set; }

    public string? ClientId { get; set; }
}

/// <summary>A playlist update: each field left out or null keeps the playlist's own.</summary>
public sealed class UpdatePlaylistRequest
{
    /// <summary>The entries' catalog ids, in order, in place of every old entry, those the profile doesn't show included.</summary>
    public List<string>? ItemIds { get; set; }

    /// <summary>The filter preset the playlist keeps from now on, wrapped so that Default differs from no change.</summary>
    public PlaylistFilterPreset? FilterPreset { get; set; }

    /// <summary>The device's active profile, which the answer shows the playlist as.</summary>
    public string? ProfileId { get; set; }

    public string? ClientId { get; set; }
}

/// <summary>A playlist's filter preset in an update.</summary>
public sealed class PlaylistFilterPreset
{
    /// <summary>The filter preset, stored as posted, or null or blank for Default.</summary>
    public string? PresetId { get; set; }
}

public sealed class RenamePlaylistRequest
{
    public string? Name { get; set; }

    /// <summary>The device's active profile, which the answer shows the playlist as.</summary>
    public string? ProfileId { get; set; }

    public string? ClientId { get; set; }
}

public sealed class ReorderPlaylistsRequest
{
    /// <summary>The id of every playlist, once each, in the new order.</summary>
    public List<string>? PlaylistIds { get; set; }
    public string? ClientId { get; set; }
}

public sealed class DeletePlaylistRequest
{
    public string? ClientId { get; set; }
}

public sealed class AddProfileRequest
{
    public string? Name { get; set; }

    /// <summary>The profile's color as <c>#rrggbb</c>.</summary>
    public string? Color { get; set; }

    /// <summary>True for all sources, following newly added ones, false for the chosen list in <see cref="SourceIds"/>.</summary>
    public bool FollowsAllSources { get; set; } = true;

    public List<string>? SourceIds { get; set; }

    /// <summary>The ids of the tags that the profile hides by their own visibility; null for what new profiles hide.</summary>
    public List<string>? HiddenTagIds { get; set; }

    /// <summary>The categories the profile hides; null for what new profiles hide.</summary>
    public List<string>? HiddenCategoryIds { get; set; }

    /// <summary>The presets the profile hides; null for what new profiles hide.</summary>
    public List<string>? HiddenPresetIds { get; set; }

    /// <summary>The playlists the profile hides; null for what new profiles hide.</summary>
    public List<string>? HiddenPlaylistIds { get; set; }

    public string? ClientId { get; set; }
}

/// <summary>A profile update: each field left out or null keeps the profile's own.</summary>
public sealed class UpdateProfileRequest
{
    public string? Name { get; set; }
    public string? Color { get; set; }

    /// <summary>True for all sources, following newly added ones, false for a chosen list.</summary>
    public bool? FollowsAllSources { get; set; }

    /// <summary>The chosen sources, read whenever the profile has a chosen list after the update.</summary>
    public List<string>? SourceIds { get; set; }

    /// <summary>The profile's new default filter, a filter state object.</summary>
    public JsonElement? DefaultFilter { get; set; }

    /// <summary>The ids of the tags that the profile hides by their own visibility from now on.</summary>
    public List<string>? HiddenTagIds { get; set; }

    /// <summary>The categories the profile hides from now on.</summary>
    public List<string>? HiddenCategoryIds { get; set; }

    /// <summary>The presets the profile hides from now on.</summary>
    public List<string>? HiddenPresetIds { get; set; }

    /// <summary>The playlists the profile hides from now on.</summary>
    public List<string>? HiddenPlaylistIds { get; set; }

    public string? ClientId { get; set; }
}

/// <summary>Sets the visibility of tags, categories, presets, and playlists, in one write.</summary>
public sealed class SetVisibilityRequest
{
    public List<VisibilityChange>? Changes { get; set; }

    public string? ClientId { get; set; }
}

/// <summary>
/// A tag's, category's, preset's, or playlist's new visibility: whether new profiles show it, and which profiles besides
/// the default show it; every other profile hides it.
/// </summary>
public sealed class VisibilityChange
{
    /// <summary><c>tag</c>, <c>category</c>, <c>preset</c>, or <c>playlist</c>.</summary>
    public string? Kind { get; set; }

    /// <summary>The tag's, category's, preset's, or playlist's id.</summary>
    public string? Id { get; set; }

    public bool ShowsInNewProfiles { get; set; }

    /// <summary>The profiles besides the default that show it.</summary>
    public List<string>? ProfileIds { get; set; }
}

public sealed class DeleteProfileRequest
{
    public string? ClientId { get; set; }
}

/// <summary>What a profile keeps for the devices that use it.</summary>
public sealed class ProfileStateResponse
{
    public ProfileValuesResponse Settings { get; set; } = new();
    public ProfileValuesResponse Randomization { get; set; } = new();

    /// <summary>The profile's current filter, or null for its default filter.</summary>
    public ProfileFilter? Filter { get; set; }
}

/// <summary>A profile's settings or randomization options.</summary>
public sealed class ProfileValuesResponse
{
    /// <summary>The preset the values came from, or null for Default. It may be gone.</summary>
    public string? PresetId { get; set; }

    /// <summary>The values by the WebUI's names, where a missing one is at its default.</summary>
    public JsonElement Values { get; set; }

    /// <summary>
    /// Whether the values are still exactly what the preset holds now, or for Default, none, so an update of the preset
    /// changes them too.
    /// </summary>
    public bool Unchanged { get; set; }
}

/// <summary>A profile's current filter.</summary>
public sealed class ProfileFilter
{
    public JsonElement? FilterState { get; set; }

    /// <summary>The preset the filter came from, or null for none.</summary>
    public string? PresetId { get; set; }

    /// <summary>
    /// Whether the filter was the preset's own, unchanged, when it was saved, so an update of the preset changes it too.
    /// </summary>
    public bool Unchanged { get; set; }
}

/// <summary>
/// Changes some of a profile's settings or randomization options, keeping the rest, or replaces every one, as after a
/// page loads a preset.
/// </summary>
public sealed class SaveProfileValuesRequest
{
    /// <summary><c>settings</c> or <c>randomization</c>.</summary>
    public string? Kind { get; set; }

    /// <summary>
    /// The changed values, where one that is an object changes only what it names within the stored one, or with
    /// <see cref="ReplacesAll"/>, every value, where a missing one is at its default.
    /// </summary>
    public JsonElement? Values { get; set; }

    /// <summary>Whether <see cref="Values"/> replace every stored value, in place of changing only the ones named.</summary>
    public bool ReplacesAll { get; set; }

    /// <summary>
    /// With <see cref="ReplacesAll"/>, the preset the values came from, which the profile remembers, or null for
    /// Default. Otherwise the profile keeps the one it remembers.
    /// </summary>
    public string? PresetId { get; set; }
}

/// <summary>Saves a profile's current filter.</summary>
public sealed class SaveProfileFilterRequest
{
    /// <summary>The filter, or null for the profile's default filter, as it is whenever a page reads it.</summary>
    public ProfileFilter? Filter { get; set; }
}

public sealed class TagCategorySnapshot
{
    public string Id { get; set; } = string.Empty;
    public string Name { get; set; } = string.Empty;
    public int SortOrder { get; set; }
}

public sealed class TagSnapshot
{
    /// <summary>The tag's id, which never changes, as items, filters, presets, and profiles hold it.</summary>
    public string Id { get; set; } = string.Empty;

    public string Name { get; set; } = string.Empty;
    public string CategoryId { get; set; } = string.Empty;
}

public sealed class TagEditorModelRequest
{
    /// <summary>The items to count tags across; none reads the tag catalog alone.</summary>
    public List<string> ItemIds { get; set; } = [];
}

public sealed class TagEditorModelResponse
{
    public List<TagCategorySnapshot> Categories { get; set; } = [];
    public List<TagSnapshot> Tags { get; set; } = [];

    /// <summary>Each tag the requested items hold and how many of them hold it.</summary>
    public List<TagItemCount> TagCounts { get; set; } = [];

    /// <summary>How many of the requested items are in the library.</summary>
    public int ItemCount { get; set; }
}

public sealed class TagItemCount
{
    /// <summary>The tag's id.</summary>
    public string TagId { get; set; } = string.Empty;

    /// <summary>How many of the requested items hold the tag.</summary>
    public int ItemCount { get; set; }
}

public sealed class ApplyItemTagsRequest
{
    public List<string> ItemIds { get; set; } = [];
    public List<string> AddTagIds { get; set; } = [];
    public List<string> RemoveTagIds { get; set; } = [];
}

public sealed class UpsertCategoryRequest
{
    public string Id { get; set; } = string.Empty;
    public string Name { get; set; } = string.Empty;
    public int? SortOrder { get; set; }
}

/// <summary>A new tag, with the id its client made for it, in a category or, with none, Uncategorized.</summary>
public sealed class CreateTagRequest
{
    public string Id { get; set; } = string.Empty;
    public string Name { get; set; } = string.Empty;
    public string? CategoryId { get; set; }
}

/// <summary>A tag's name and category from now on; a null name or category keeps its own.</summary>
public sealed class UpdateTagRequest
{
    public string Id { get; set; } = string.Empty;
    public string? Name { get; set; }
    public string? CategoryId { get; set; }
}

public sealed class DeleteTagRequest
{
    public string Id { get; set; } = string.Empty;
}

public sealed class DeleteCategoryRequest
{
    public string CategoryId { get; set; } = string.Empty;
    public string? NewCategoryId { get; set; }
}

public sealed class RefreshStartResponse
{
    public bool Accepted { get; set; }
    public string? Message { get; set; }
    public string? RunId { get; set; }
}

public sealed class RefreshSettingsSnapshot
{
    public bool AutoRefreshEnabled { get; set; } = true;
    public int AutoRefreshIntervalMinutes { get; set; } = 15;
    public bool ForceRescanLoudness { get; set; }
    public bool ForceReprobeVideos { get; set; }

    /// <summary>
    /// Max parallel fingerprint hash operations during refresh (clamped server-side).
    /// </summary>
    public int FingerprintScanMaxDegreeOfParallelism { get; set; } = 4;
}

/// <summary>A refresh settings save: each field left out or null keeps its stored value.</summary>
public sealed class RefreshSettingsUpdateRequest
{
    public bool? AutoRefreshEnabled { get; set; }
    public int? AutoRefreshIntervalMinutes { get; set; }
    public bool? ForceRescanLoudness { get; set; }
    public bool? ForceReprobeVideos { get; set; }
    public int? FingerprintScanMaxDegreeOfParallelism { get; set; }
}

public sealed class BackupSettingsSnapshot
{
    public bool Enabled { get; set; } = true;
    public int MinimumBackupGapMinutes { get; set; } = 360;
    public int NumberOfBackups { get; set; } = 8;

    /// <summary>The days of daily catalog backups kept, one per date, on top of the count limit; 0 turns this off.</summary>
    public int DailyBackupDays { get; set; }
}

/// <summary>A backup settings save: each field left out or null keeps its stored value.</summary>
public sealed class BackupSettingsUpdateRequest
{
    public bool? Enabled { get; set; }
    public int? MinimumBackupGapMinutes { get; set; }
    public int? NumberOfBackups { get; set; }
    public int? DailyBackupDays { get; set; }
}

/// <summary>
/// How the server keeps where each video was left. The windows and the minimum length default to Jellyfin's
/// <c>MinResumePct</c> 5, <c>MaxResumePct</c> 90, and <c>MinResumeDurationSeconds</c> 300
/// (https://raw.githubusercontent.com/jellyfin/jellyfin/master/MediaBrowser.Model/Configuration/ServerConfiguration.cs).
/// </summary>
public sealed class ResumeSettingsSnapshot
{
    public bool Enabled { get; set; } = true;

    /// <summary>The share of a video at its start, in percent, where a save changes nothing.</summary>
    public int StartWindowPercent { get; set; } = 5;

    /// <summary>The share of a video at its end, in percent, where a save counts the video as finished and clears its place.</summary>
    public int EndWindowPercent { get; set; } = 10;

    /// <summary>The length below which a video keeps no place, in minutes; 0 keeps one for every video.</summary>
    public int MinimumLengthMinutes { get; set; } = 5;

    /// <summary>How long a place is kept after it was last saved, in days.</summary>
    public int RetentionDays { get; set; } = 365;
}

/// <summary>A resume settings save: each field left out or null keeps its stored value.</summary>
public sealed class ResumeSettingsUpdateRequest
{
    public bool? Enabled { get; set; }
    public int? StartWindowPercent { get; set; }
    public int? EndWindowPercent { get; set; }
    public int? MinimumLengthMinutes { get; set; }
    public int? RetentionDays { get; set; }
}

/// <summary>How the server converts the videos it streams.</summary>
public sealed class PlaybackSettingsSnapshot
{
    /// <summary>
    /// The most stream runs that encode the video at once, from 1 to 16. A run past it waits its turn, and a run that only
    /// copies the video isn't counted. The default, 2, lets two devices play videos that need encoding at once, while a
    /// server whose CPU can't keep two encodes up with playing can lower it.
    /// </summary>
    public int MaxConcurrentVideoEncodes { get; set; } = 2;

    /// <summary>
    /// The most files each device's queue holds, from 100 to 9,999, 999 by default. The server keeps no queue, so it refuses
    /// nothing for it: each client keeps its own within it. A settings file saved before it existed reads the default.
    /// </summary>
    public int MaxQueueSize { get; set; } = 999;
}

/// <summary>A playback settings save: each field left out or null keeps its stored value.</summary>
public sealed class PlaybackSettingsUpdateRequest
{
    public int? MaxConcurrentVideoEncodes { get; set; }

    public int? MaxQueueSize { get; set; }
}

/// <summary>A save changed the playback settings, which every device follows the queue's limit from.</summary>
public sealed class PlaybackSettingsChangedPayload
{
    public const string EventType = "playbackSettingsChanged";

    /// <summary>The playback settings after the change.</summary>
    public PlaybackSettingsSnapshot Settings { get; set; } = new();
}

public sealed class WebRuntimeSettingsSnapshot
{
    public int Port { get; set; } = 45123;
    public bool BindOnLan { get; set; }
    public bool MdnsEnabled { get; set; } = true;
    public string LanHostname { get; set; } = "reel";
    public string AuthMode { get; set; } = "TokenRequired";
    public string? SharedToken { get; set; }
}

/// <summary>A web runtime settings save: each field left out or null keeps its stored value.</summary>
public sealed class WebRuntimeSettingsUpdateRequest
{
    public int? Port { get; set; }
    public bool? BindOnLan { get; set; }
    public bool? MdnsEnabled { get; set; }
    public string? LanHostname { get; set; }
    public string? AuthMode { get; set; }

    /// <summary>A blank value clears the token.</summary>
    public string? SharedToken { get; set; }
}

public sealed class ControlRuntimeSettingsSnapshot
{
    /// <summary>Read-only: always <c>TokenRequired</c>. A posted value is ignored.</summary>
    public string AdminAuthMode { get; set; } = "TokenRequired";
    public string? AdminSharedToken { get; set; }
    public bool? DevChannelEnabled { get; set; }
}

public sealed class ControlApplyResult
{
    public bool Accepted { get; set; } = true;
    public bool RestartRequired { get; set; }
    public string Message { get; set; } = "Applied";
    public List<string> Errors { get; set; } = [];
}

public sealed class ApiEventTelemetryEntry
{
    public DateTimeOffset TimestampUtc { get; set; }
    public string Direction { get; set; } = "incoming";
    public string Method { get; set; } = string.Empty;
    public string Path { get; set; } = string.Empty;
    public int? StatusCode { get; set; }
    public string? EventType { get; set; }
}

public sealed class ConnectedClientsSnapshot
{
    public int ApiPairedSessions { get; set; }
    public int ControlPairedSessions { get; set; }
    public int SseSubscribers { get; set; }
    public List<SessionInfoSnapshot> ApiSessions { get; set; } = [];
    public List<SessionInfoSnapshot> ControlSessions { get; set; } = [];
    public List<SseClientInfoSnapshot> ActiveSseClients { get; set; } = [];
}

public sealed class ControlStatusResponse
{
    public DateTimeOffset ServerTimeUtc { get; set; } = DateTimeOffset.UtcNow;
    public DateTimeOffset StartedUtc { get; set; }
    public bool IsHealthy { get; set; } = true;
    public string ListenUrl { get; set; } = string.Empty;
    public bool LanExposed { get; set; }
    public ConnectedClientsSnapshot ConnectedClients { get; set; } = new();
    public List<ApiEventTelemetryEntry> IncomingApiEvents { get; set; } = [];
    public List<ApiEventTelemetryEntry> OutgoingApiEvents { get; set; } = [];
    public string LibraryState { get; set; } = "ready";
    public string? LibraryMessage { get; set; }
}

public sealed class SessionInfoSnapshot
{
    public string SessionId { get; set; } = string.Empty;
    public DateTimeOffset CreatedUtc { get; set; }
    public DateTimeOffset LastSeenUtc { get; set; }
    public DateTimeOffset ExpiresUtc { get; set; }
}

public sealed class SseClientInfoSnapshot
{
    public string ConnectionId { get; set; } = string.Empty;
    public string? ClientId { get; set; }
    public string? SessionId { get; set; }
    public string? ClientType { get; set; }
    public string? DeviceName { get; set; }
    public string? UserAgent { get; set; }
    public DateTimeOffset ConnectedUtc { get; set; }
    public string? RemoteAddress { get; set; }
}

/// <summary><c>GET /control/log-viewer</c>'s answer: a page of <c>last.log</c>'s entries and where to read on from.</summary>
public sealed class LogViewerResponse
{
    /// <summary>The entries that match, newest first, each the line exactly as <c>last.log</c> holds it.</summary>
    public List<string> Entries { get; set; } = [];

    /// <summary>The cursor for the next, older page, or null when no older entry can match.</summary>
    public string? Older { get; set; }

    /// <summary>Where <c>last.log</c> ended as it was read, for a live poll to ask for what comes after; null without one.</summary>
    public string? Newest { get; set; }
}

public sealed class RefreshStatusSnapshot
{
    public bool IsRunning { get; set; }
    public string? RunId { get; set; }
    public string Trigger { get; set; } = "manual";
    public DateTimeOffset? StartedUtc { get; set; }
    public DateTimeOffset? CompletedUtc { get; set; }
    /// <summary>The stage the run is in, by its id, such as <c>sourceRefresh</c>. A failed run keeps the stage it stopped in.</summary>
    public string? CurrentStage { get; set; }
    /// <summary>Whether the run failed. The status leaves its error out, since it can name a file, and the server logs it instead.</summary>
    public bool Failed { get; set; }
    /// <summary>Whether the run had videos to scan for loudness or to make thumbnails of while ffmpeg wasn't found.</summary>
    public bool FfmpegNotFound { get; set; }
    /// <summary>Whether the run had videos to probe for their duration while ffprobe wasn't found.</summary>
    public bool FfprobeNotFound { get; set; }
    public RefreshStages Stages { get; set; } = new();
    /// <summary>
    /// The sources this run kept because their folder listed no media files, in the source stage's first listing, while
    /// the library held items from them. The items kept after the second one count as unmatched.
    /// </summary>
    public List<RefreshKeptSource> KeptSources { get; set; } = [];
}

/// <summary>Each refresh stage's progress and counts, as plain numbers the WebUI words.</summary>
public sealed class RefreshStages
{
    public RefreshSourceStage SourceRefresh { get; set; } = new();
    public RefreshNameSortKeysStage NameSortKeys { get; set; } = new();
    public RefreshTmdbMetadataStage TmdbMetadata { get; set; } = new();
    public RefreshFingerprintStage FingerprintScan { get; set; } = new();
    public RefreshMediaScanStage VideoProbe { get; set; } = new();
    public RefreshMediaScanStage LoudnessScan { get; set; } = new();
    public RefreshThumbnailStage ThumbnailGeneration { get; set; } = new();
}

/// <summary>
/// A refresh stage's percent and whether it finished. The stages are records, so a status is copied with <c>with { }</c>,
/// every field included.
/// </summary>
public abstract record RefreshStageProgress
{
    public int Percent { get; set; }
    public bool IsComplete { get; set; }
}

/// <summary>A stage that counts its work: <see cref="Processed"/> of <see cref="Total"/>, in the phase it's in.</summary>
public abstract record RefreshCountedStageProgress : RefreshStageProgress
{
    public int Processed { get; set; }
    public int Total { get; set; }
}

public sealed record RefreshSourceStage : RefreshStageProgress
{
    /// <summary>The enabled source the stage is listing, or the last one once it has listed them all, from 1, or 0 before the first.</summary>
    public int Source { get; set; }
    public int SourceCount { get; set; }
    /// <summary>
    /// Every source's new files fingerprinted so far, of <see cref="NewFilesToFingerprint"/>, the ones that could be
    /// missing files moved or renamed. Both stay at the last count until the sources are listed again or the stage ends.
    /// </summary>
    public int NewFilesFingerprinted { get; set; }
    public int NewFilesToFingerprint { get; set; }
    public int Added { get; set; }
    public int Removed { get; set; }
    public int Renamed { get; set; }
    public int Moved { get; set; }
    /// <summary>
    /// Files left for the next refresh. They are missing files kept because an unmatched new file could be them by type
    /// and size, even one with other content, which is added, or because, when the sources were listed again, a file that
    /// could be them had appeared, or their source's folder was missing or listed no media files. They are also new files
    /// left out because they couldn't be read or might be files that were just moved.
    /// </summary>
    public int Unmatched { get; set; }
}

public sealed record RefreshNameSortKeysStage : RefreshCountedStageProgress;

/// <summary>The TMDB stage, which counts the movies it fetches, and the problem that stopped it, if one did.</summary>
public sealed record RefreshTmdbMetadataStage : RefreshCountedStageProgress
{
    /// <summary>Movies whose title, release date, or tags in Genre, Director, Collection, or Edition the fetch changed.</summary>
    public int Changed { get; set; }

    /// <summary>Movies TMDB didn't find, or whose fetch failed otherwise.</summary>
    public int Failed { get; set; }

    /// <summary>What stopped the stage, by its API name, such as <c>tokenRefused</c>, or null when nothing did.</summary>
    public string? Problem { get; set; }
}

public sealed record RefreshFingerprintStage : RefreshCountedStageProgress
{
    public const string Checking = "checking";
    public const string Hashing = "hashing";

    public string Phase { get; set; } = Checking;
    /// <summary>Files hashed again because their size or write time changed, apart from new files.</summary>
    public int Changed { get; set; }
    public int Failed { get; set; }
}

/// <summary>The duration or loudness stage, which counts only the videos it scans, or every video in a forced rescan.</summary>
public sealed record RefreshMediaScanStage : RefreshCountedStageProgress
{
    /// <summary>Videos whose stored value the scan changed, apart from a first measurement.</summary>
    public int Changed { get; set; }
    public int Failed { get; set; }
    public bool Forced { get; set; }
}

public sealed record RefreshThumbnailStage : RefreshCountedStageProgress
{
    public const string Generating = "generating";
    public const string Cleanup = "cleanup";

    public string Phase { get; set; } = Generating;
    /// <summary>Files whose thumbnail couldn't be made, not counting videos while ffmpeg isn't found.</summary>
    public int Failed { get; set; }
}

/// <summary>A source whose items a refresh kept because its folder listed no media files, such as a share that isn't mounted.</summary>
public sealed class RefreshKeptSource
{
    public string SourceId { get; set; } = string.Empty;
    /// <summary>How many of the library's items from the source were kept.</summary>
    public int ItemCount { get; set; }
}

public sealed class ServerEventEnvelope
{
    public long Revision { get; set; }
    public string EventType { get; set; } = string.Empty;
    public DateTimeOffset Timestamp { get; set; } = DateTimeOffset.UtcNow;
    public object Payload { get; set; } = new { };
}

public sealed class ItemStateChangedPayload
{
    public string ItemId { get; set; } = string.Empty;
    public string Path { get; set; } = string.Empty;

    /// <summary>The item's title, left out while it has none, so a client names the item as it shows it.</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Title { get; set; }

    /// <summary>The source the item is in, so a profile that hides it can leave the change out.</summary>
    public string SourceId { get; set; } = string.Empty;
    public bool IsFavorite { get; set; }
    public bool IsBlacklisted { get; set; }
    public bool PreviousIsFavorite { get; set; }
    public bool PreviousIsBlacklisted { get; set; }
    /// <summary>The client that made the change, when its request named one.</summary>
    public string? ClientId { get; set; }
}

public sealed class BulkItemStateChangedPayload
{
    /// <summary><c>favorite</c> or <c>blacklist</c>, the flag the request set or cleared.</summary>
    public string Flag { get; set; } = string.Empty;

    /// <summary>True when the request set the flag, false when it cleared it.</summary>
    public bool Value { get; set; }

    /// <summary>How many of the named items are in the library, each of which now has the requested state.</summary>
    public int Count { get; set; }

    /// <summary>The items whose favorite or blacklist this change changed.</summary>
    public List<BulkItemState> Items { get; set; } = [];

    /// <summary>The client that made the change, when its request named one.</summary>
    public string? ClientId { get; set; }
}

public sealed class BulkItemState
{
    public string ItemId { get; set; } = string.Empty;

    /// <summary>The source the item is in, so a profile that hides it can leave the change out.</summary>
    public string SourceId { get; set; } = string.Empty;
    public bool IsFavorite { get; set; }
    public bool IsBlacklisted { get; set; }
    public bool PreviousIsFavorite { get; set; }
    public bool PreviousIsBlacklisted { get; set; }
}

public sealed class BulkItemRatingChangedPayload
{
    /// <summary>The rating the request set, in stars, or null when it cleared the rating.</summary>
    public double? Rating { get; set; }

    /// <summary>How many of the named items are in the library, each of which now has the requested rating.</summary>
    public int Count { get; set; }

    /// <summary>The items whose rating this change changed.</summary>
    public List<BulkItemRating> Items { get; set; } = [];

    /// <summary>The client that made the change, when its request named one.</summary>
    public string? ClientId { get; set; }
}

public sealed class BulkItemRating
{
    public string ItemId { get; set; } = string.Empty;

    /// <summary>The source the item is in, so a profile that hides it can leave the change out.</summary>
    public string SourceId { get; set; } = string.Empty;

    /// <summary>The rating in stars, or null for none.</summary>
    public double? Rating { get; set; }

    /// <summary>The rating before this change, in stars, or null for none.</summary>
    public double? PreviousRating { get; set; }
}

/// <summary>The items a metadata write changed, each with its metadata after the change.</summary>
public sealed class ItemMetadataChangedPayload
{
    public List<ItemMetadataChangedItem> Items { get; set; } = [];

    /// <summary>The client that made the change, when its request named one.</summary>
    public string? ClientId { get; set; }
}

public sealed class ItemMetadataChangedItem
{
    public string ItemId { get; set; } = string.Empty;

    /// <summary>The source the item is in, so a profile that hides it can leave the change out.</summary>
    public string SourceId { get; set; } = string.Empty;

    public ItemMetadataSnapshot Metadata { get; set; } = new();
}

public sealed class ItemsRemovedPayload
{
    public List<string> ItemIds { get; set; } = [];
}

public sealed class ItemRatingChangedPayload
{
    public string ItemId { get; set; } = string.Empty;
    public string Path { get; set; } = string.Empty;

    /// <summary>The item's title, left out while it has none, so a client names the item as it shows it.</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Title { get; set; }

    /// <summary>The source the item is in, so a profile that hides it can leave the change out.</summary>
    public string SourceId { get; set; } = string.Empty;
    /// <summary>The rating in stars, or null for none.</summary>
    public double? Rating { get; set; }
    /// <summary>The rating before this change, in stars, or null for none.</summary>
    public double? PreviousRating { get; set; }
    /// <summary>The client that made the change, when its request named one.</summary>
    public string? ClientId { get; set; }
}

public sealed class PlaybackRecordedPayload
{
    public string ItemId { get; set; } = string.Empty;
    public string? ClientId { get; set; }
    public string? SessionId { get; set; }
    public int PlayCount { get; set; }
    public DateTime LastPlayedUtc { get; set; }
    public DateTime? PreviousLastPlayedUtc { get; set; }
}

/// <summary>Clear resume points…: the items whose saved places to clear.</summary>
public sealed class ResumeClearRequest
{
    public List<string>? ItemIds { get; set; }
}

/// <summary>A clear of saved places: how many of the named items are in the library, whether or not they had one.</summary>
public sealed class ResumeClearResponse
{
    public int Count { get; set; }
}

/// <summary>The items whose saved places Clear resume points… cleared.</summary>
public sealed class ResumePositionsClearedPayload
{
    public List<string> ItemIds { get; set; } = [];
}

/// <summary>Where a video was left, after a settling save saved it, or none after a save cleared it.</summary>
public sealed class ResumePositionChangedPayload
{
    public string ItemId { get; set; } = string.Empty;

    /// <summary>The place now saved, or null once it was cleared.</summary>
    public ResumePosition? Position { get; set; }
}

/// <summary>The items whose posters a TMDB fetch saved or removed.</summary>
public sealed class ItemPostersChangedPayload
{
    public List<string> ItemIds { get; set; } = [];
}

public sealed class ItemTagsChangedPayload
{
    public List<string> ResolvedItemIds { get; set; } = [];
    public List<string> AddedTagIds { get; set; } = [];
    public List<string> RemovedTagIds { get; set; } = [];
}

public sealed class SourceStateChangedPayload
{
    public string SourceId { get; set; } = string.Empty;
    public bool IsEnabled { get; set; }
}

/// <summary>A source was added, as the source list now shows it; a refresh brings in its files.</summary>
public sealed class SourceAddedPayload
{
    public SourceResponse Source { get; set; } = new();
}

/// <summary>
/// A source's folder, its name, its media types, its contents, or more than one changed, as the source list now shows it.
/// </summary>
public sealed class SourceUpdatedPayload
{
    public SourceResponse Source { get; set; } = new();
}

/// <summary>A source was removed, with its items; <c>itemsRemoved</c> names the items.</summary>
public sealed class SourceRemovedPayload
{
    public string SourceId { get; set; } = string.Empty;
}

/// <summary>
/// The tag catalog after a change, from which each device drops the tag and category ids it lacks, and the tags the
/// change merged into another, whose ids each device moves to the tag they merged into.
/// </summary>
public sealed class TagCatalogChangedPayload
{
    public string Reason { get; set; } = string.Empty;
    public List<TagCategorySnapshot> Categories { get; set; } = [];
    public List<TagSnapshot> Tags { get; set; } = [];
    public List<TagMerge> Merges { get; set; } = [];
}

/// <summary>A tag merged into another, whose id items, filters, presets, and profiles now hold in its place.</summary>
public sealed class TagMerge
{
    public string FromId { get; set; } = string.Empty;
    public string IntoId { get; set; } = string.Empty;
}

public sealed class PresetCatalogChangedPayload
{
    /// <summary>The preset created, updated, renamed, or deleted, or null when the presets were reordered.</summary>
    public string? PresetId { get; set; }

    /// <summary>The client whose request changed the presets, so it can tell its own change from another device's.</summary>
    public string? ClientId { get; set; }
}

/// <summary>A playlist's create, update, rename, or delete, or the playlists' reorder.</summary>
public sealed class PlaylistCatalogChangedPayload
{
    public const string EventType = "playlistCatalogChanged";

    /// <summary>The playlist created, updated, renamed, or deleted, or null when the playlists were reordered.</summary>
    public string? PlaylistId { get; set; }

    /// <summary>The client whose request changed the playlists, so it can tell its own change from another device's.</summary>
    public string? ClientId { get; set; }
}

/// <summary>
/// A profile's shuffle cycle changed, by a pick, a record, or a reset. It has no cycle numbers, since they depend on each
/// page's own filter and options, so a page on the profile reads its own again.
/// </summary>
public sealed class RandomCycleChangedPayload
{
    public const string EventType = "randomCycleChanged";

    public string ProfileId { get; set; } = string.Empty;

    /// <summary>The item ids the pick or the record counted, in order; empty for a reset.</summary>
    public List<string> ItemIds { get; set; } = [];
}

public sealed class ProfilesChangedPayload
{
    /// <summary>Every profile after the change, in the order the profile list gives them.</summary>
    public List<ProfileResponse> Profiles { get; set; } = [];

    /// <summary>What a profile added later would hide after the change.</summary>
    public NewProfilesResponse NewProfiles { get; set; } = new();

    /// <summary>The client whose request changed the profiles, so it can tell its own change from another device's.</summary>
    public string? ClientId { get; set; }
}

public sealed class RefreshStatusChangedPayload
{
    public RefreshStatusSnapshot Snapshot { get; set; } = new();
}

public sealed class StreamOpenedPayload
{
    public long CurrentRevision { get; set; }
}

/// <summary>Tells a client to read its state again, after a revision gap or in place of events it wasn't sent.</summary>
public sealed class ResyncRequiredPayload
{
    public const string EventType = "resyncRequired";
    public const string RevisionGap = "revisionGap";
    public const string PlaybackStatsCleared = "playbackStatsCleared";

    /// <summary>
    /// <see cref="RevisionGap"/>, <see cref="PlaybackStatsCleared"/>, an import's <c>libraryReplaced</c>, a source move's
    /// <c>sourceMoved</c>, or the type of the event it replaces.
    /// </summary>
    public string Reason { get; set; } = string.Empty;

    /// <summary>For a revision gap, the client's last event ID; when published, the revision before this event's.</summary>
    public long LastEventId { get; set; }

    /// <summary>For a revision gap, the server's revision when the gap was found; when published, this event's revision.</summary>
    public long CurrentRevision { get; set; }
}

public sealed class DuplicateScanRequest
{
    public string Scope { get; set; } = "CurrentSource";
    public string? SourceId { get; set; }
}

public sealed class DuplicateScanResponse
{
    public List<DuplicateGroupResponse> Groups { get; set; } = [];
    public int ExcludedPending { get; set; }
    public int ExcludedFailed { get; set; }
    public int ExcludedStale { get; set; }
}

public sealed class DuplicateGroupResponse
{
    public string Fingerprint { get; set; } = string.Empty;
    public List<DuplicateGroupItemResponse> Items { get; set; } = [];
}

public sealed class DuplicateGroupItemResponse
{
    public string ItemId { get; set; } = string.Empty;
    public string FullPath { get; set; } = string.Empty;
    public string SourceId { get; set; } = string.Empty;
    public bool IsFavorite { get; set; }
    public bool IsBlacklisted { get; set; }
    public int PlayCount { get; set; }

    /// <summary>The ids of the item's tags.</summary>
    public List<string> TagIds { get; set; } = [];

    /// <summary>The rating in stars, left out for an unrated item.</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public double? Rating { get; set; }

    /// <summary>The file's modified time, which the app calls its date created, left out when the catalog has none.</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public DateTime? DateCreatedUtc { get; set; }

    /// <summary>The file's size in bytes, left out when the catalog has none.</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public long? FileSizeBytes { get; set; }
}

public sealed class DuplicateApplyRequest
{
    public List<DuplicateApplySelection> Selections { get; set; } = [];
}

public sealed class DuplicateApplySelection
{
    public string KeepItemId { get; set; } = string.Empty;
    public List<string> ItemIds { get; set; } = [];
}

public sealed class DuplicateApplyResponse
{
    public int DeletedOnDisk { get; set; }
    public int RemovedFromLibrary { get; set; }
    public List<DuplicateApplyFailure> Failures { get; set; } = [];
}

public sealed class DuplicateApplyFailure
{
    public string ItemId { get; set; } = string.Empty;
    public string FullPath { get; set; } = string.Empty;
    public string Reason { get; set; } = string.Empty;
}

public sealed class AutoTagScanRequest
{
    public bool ScanFullLibrary { get; set; } = true;

    /// <summary>The device's active profile, whose sources the request keeps to, or null for the default profile.</summary>
    public string? ProfileId { get; set; }
}

public sealed class AutoTagScanResponse
{
    public List<AutoTagMatchRowResponse> Rows { get; set; } = [];
}

public sealed class AutoTagMatchRowResponse
{
    public string TagId { get; set; } = string.Empty;
    public int TotalMatchedCount { get; set; }
    public int WouldChangeCount { get; set; }
    public List<AutoTagMatchedFileResponse> Files { get; set; } = [];
}

public sealed class AutoTagMatchedFileResponse
{
    public string ItemId { get; set; } = string.Empty;
    public string FullPath { get; set; } = string.Empty;
    public string DisplayPath { get; set; } = string.Empty;
    public bool NeedsChange { get; set; }
}

public sealed class AutoTagApplyRequest
{
    public List<AutoTagAssignment> Assignments { get; set; } = [];
}

public sealed class AutoTagAssignment
{
    public string TagId { get; set; } = string.Empty;

    /// <summary>The catalog ids of the items to add the tag to.</summary>
    public List<string> ItemIds { get; set; } = [];
}

public sealed class AutoTagAppliedAssignment
{
    public string TagId { get; set; } = string.Empty;
    public List<string> ChangedItemIds { get; set; } = [];
}

public sealed class AutoTagApplyResponse
{
    public List<AutoTagAppliedAssignment> Applied { get; set; } = [];
}

/// <summary>Why a client's log entry was refused, with every error found.</summary>
public sealed class ClientLogRejection
{
    public List<ClientLogError> Errors { get; set; } = [];
}

/// <summary>
/// One thing wrong with a client's log entry: the kind of error, the field as a dotted path, such as
/// <c>data.error.code</c>, or blank for the whole entry, and what's wrong with it.
/// </summary>
public sealed record ClientLogError(string Code, string Field, string Reason);

public sealed class LibraryQueryRequest
{
    public JsonElement? FilterState { get; set; }
    public string? Search { get; set; }
    public string? SortMode { get; set; }
    public bool? SortDescending { get; set; }
    public int? Offset { get; set; }
    public int? Limit { get; set; }

    /// <summary>The device's active profile, whose sources the request keeps to, or null for the default profile.</summary>
    public string? ProfileId { get; set; }
}

public sealed class LibraryIdsQueryRequest
{
    public JsonElement? FilterState { get; set; }
    public string? Search { get; set; }

    /// <summary>When set, only these ids are answered, those that match, as when checking a selection.</summary>
    public List<string>? ItemIds { get; set; }

    /// <summary>The device's active profile, whose sources the request keeps to, or null for the default profile.</summary>
    public string? ProfileId { get; set; }
}

public sealed class LibraryIdsQueryResponse
{
    /// <summary>The catalog id of every item the query matches.</summary>
    public List<string> Ids { get; set; } = [];
}

/// <summary>The items to read, each once, in the library's sort or in the order first named.</summary>
public sealed class LibraryItemsRequest
{
    public List<string>? ItemIds { get; set; }

    /// <summary>A sort as the list query takes it, or null to keep the order each item was first named in.</summary>
    public string? SortMode { get; set; }

    public bool? SortDescending { get; set; }
}

public sealed class LibraryItemSummaryRequest
{
    public List<string>? ItemIds { get; set; }

    /// <summary>Also answer <see cref="LibraryItemSummaryResponse.Details"/>, as the Info tab's Selected files needs.</summary>
    public bool Details { get; set; }
}

/// <summary>How many of the named items are in the library, and how many of those are in each state.</summary>
public sealed class LibraryItemSummaryResponse
{
    public int Count { get; set; }
    public int FavoriteCount { get; set; }
    public int BlacklistedCount { get; set; }

    /// <summary>How many have playback stats to clear: a play count or a last played time.</summary>
    public int PlayedCount { get; set; }

    /// <summary>How many are in enabled sources of movies, where Fetch from TMDB finds its movies.</summary>
    public int InMovieSourceCount { get; set; }

    /// <summary>How many have a resume point to clear: a saved place, while resume is on.</summary>
    public int ResumeCount { get; set; }

    /// <summary>The items' figures together, when the request asked for them, or null.</summary>
    public LibraryItemSummaryDetails? Details { get; set; }
}

/// <summary>
/// The named items' figures together, as the Info tab shows a selection: totals, the latest play, the tags every one
/// has, and each compared field's shared value.
/// </summary>
public sealed class LibraryItemSummaryDetails
{
    /// <summary>Their plays added up.</summary>
    public long PlayCount { get; set; }

    /// <summary>The latest play among them, or null when none has been played.</summary>
    public DateTime? LastPlayedUtc { get; set; }

    /// <summary>How many of them are videos, which Duration and Has audio count.</summary>
    public int VideoCount { get; set; }

    /// <summary>The videos' known durations added up.</summary>
    public double DurationSeconds { get; set; }

    public SharedValue<DateTime> DateAddedUtc { get; set; } = new();
    public SharedValue<DateTime> DateCreatedUtc { get; set; } = new();

    /// <summary>The rating in stars.</summary>
    public SharedValue<double> Rating { get; set; } = new();

    /// <summary>Among the videos only.</summary>
    public SharedValue<bool> HasAudio { get; set; } = new();

    public SharedValue<DateOnly> ReleaseDate { get; set; } = new();
    public SharedTextValue Title { get; set; } = new();

    /// <summary>The ids of the tags every one of them has.</summary>
    public List<string> TagIds { get; set; } = [];
}

/// <summary>
/// A field across several items: its <see cref="Value"/> when every one has the same, null when none has one, and
/// <see cref="Mixed"/> with a null value when they differ, some having one and some not included.
/// </summary>
public sealed class SharedValue<T> where T : struct
{
    public bool Mixed { get; set; }
    public T? Value { get; set; }
}

/// <summary>A text field across several items, as <see cref="SharedValue{T}"/> is.</summary>
public sealed class SharedTextValue
{
    public bool Mixed { get; set; }
    public string? Value { get; set; }
}
