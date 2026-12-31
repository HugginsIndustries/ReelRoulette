using System.Text.Json.Nodes;
using Microsoft.Extensions.Logging.Abstractions;
using ReelRoulette.Core.Library;
using ReelRoulette.Server.Contracts;

namespace ReelRoulette.Server.Services;

/// <summary>
/// The library's saved playlists, kept in the catalog and read from it on every call, so an import or a restore that
/// replaces the catalog needs nothing more. Each write changes one playlist, or their order, and publishes
/// <c>playlistCatalogChanged</c> within one lock, so events follow the order of the writes and a name is checked against
/// the playlists it is written among. Names are unique, ignoring case. Each playlist is answered as a profile shows it
/// (see <see cref="LibraryCatalogSession.ReadPlaylists"/>). These are the user's playlists, not the HLS playlists a
/// remux or transcode stream serves.
/// </summary>
public sealed class LibraryPlaylistService
{
    /// <summary>The reason for a 404 about a playlist the library doesn't have, as after another device deleted it.</summary>
    internal const string PlaylistGone = "That playlist no longer exists.";

    private readonly ServerStateService _state;
    private readonly LibraryCatalogHost _catalog;
    private readonly ILogger<LibraryPlaylistService> _logger;
    private readonly object _lock = new();

    public LibraryPlaylistService(ServerStateService state, LibraryCatalogHost catalog, ILogger<LibraryPlaylistService>? logger = null)
    {
        _state = state;
        _catalog = catalog;
        _logger = logger ?? NullLogger<LibraryPlaylistService>.Instance;
    }

    /// <summary>Every playlist in order, those the profile hides included, each as the profile shows it.</summary>
    public IReadOnlyList<LibraryCatalogPlaylist> GetPlaylists(LibraryProfileView profile)
    {
        return _catalog.Session.ReadPlaylists(profile);
    }

    /// <summary>
    /// Adds a playlist after every other one, with a new id, shown in every profile, holding the items of
    /// <paramref name="itemIds"/> the library has. It is refused for an empty name or another playlist's, ignoring case.
    /// </summary>
    public PlaylistWriteResult CreatePlaylist(
        string? name,
        IReadOnlyList<string>? itemIds,
        string? filterPresetId,
        LibraryProfileView profile,
        string? clientId)
    {
        var trimmed = name?.Trim() ?? string.Empty;
        lock (_lock)
        {
            if (RefuseName(trimmed, exceptId: null) is { } refused)
            {
                return refused;
            }

            var id = Guid.NewGuid().ToString();
            var unsaved = WritePlaylistChange("create", id, itemIds?.Count ?? 0, session =>
            {
                session.CreatePlaylist(id, trimmed, StoredPresetId(filterPresetId), itemIds ?? []);
                return true;
            });
            return unsaved ?? Changed(id, profile, clientId);
        }
    }

    /// <summary>
    /// Replaces a playlist's entries, when <paramref name="itemIds"/> isn't null, every old one, those the profile doesn't
    /// show included, and its filter preset, when <paramref name="replacesFilterPreset"/>. An update that names neither
    /// writes and publishes nothing, and answers with the playlist.
    /// </summary>
    public PlaylistWriteResult UpdatePlaylist(
        string? id,
        IReadOnlyList<string>? itemIds,
        bool replacesFilterPreset,
        string? filterPresetId,
        LibraryProfileView profile,
        string? clientId)
    {
        lock (_lock)
        {
            if (Missing(id) is { } missing)
            {
                return missing;
            }

            if (itemIds == null && !replacesFilterPreset)
            {
                return Answer(id!, profile);
            }

            var unsaved = WritePlaylistChange(
                "update",
                id,
                itemIds?.Count,
                session => session.UpdatePlaylist(id!, itemIds, replacesFilterPreset, StoredPresetId(filterPresetId)));
            return unsaved ?? Changed(id, profile, clientId);
        }
    }

    /// <summary>Renames a playlist. It is refused for an empty name or another playlist's, ignoring case.</summary>
    public PlaylistWriteResult RenamePlaylist(string? id, string? name, LibraryProfileView profile, string? clientId)
    {
        var trimmed = name?.Trim() ?? string.Empty;
        lock (_lock)
        {
            if ((Missing(id) ?? RefuseName(trimmed, id)) is { } refused)
            {
                return refused;
            }

            var unsaved = WritePlaylistChange("rename", id, count: null, session => session.RenamePlaylist(id!, trimmed));
            return unsaved ?? Changed(id, profile, clientId);
        }
    }

    /// <summary>Puts the playlists in the order of <paramref name="ids"/>, which must name every playlist once.</summary>
    public PlaylistWriteResult ReorderPlaylists(IReadOnlyList<string>? ids, string? clientId)
    {
        lock (_lock)
        {
            var unsaved = WritePlaylistChange(
                "reorder",
                id: null,
                ids?.Count ?? 0,
                session => session.ReorderPlaylists(ids ?? []),
                Refused(PlaylistWriteStatus.OrderMismatch, "The playlists changed since they were loaded."));
            return unsaved ?? Changed(id: null, profile: null, clientId);
        }
    }

    /// <summary>Deletes a playlist with its entries and its visibility.</summary>
    public PlaylistWriteResult DeletePlaylist(string? id, string? clientId)
    {
        lock (_lock)
        {
            if (Missing(id) is { } missing)
            {
                return missing;
            }

            var unsaved = WritePlaylistChange("delete", id, count: null, session => session.DeletePlaylist(id!));
            return unsaved ?? Changed(id, profile: null, clientId);
        }
    }

    /// <summary>The refusal for an id the catalog has no playlist with, or null when it has one.</summary>
    private PlaylistWriteResult? Missing(string? id)
    {
        return string.IsNullOrWhiteSpace(id) || !_catalog.Session.HasPlaylist(id) ? NotFound() : null;
    }

    /// <summary>Why a playlist can't take <paramref name="name"/>: it is empty, or another playlist's, ignoring case.</summary>
    private PlaylistWriteResult? RefuseName(string name, string? exceptId)
    {
        if (name.Length == 0)
        {
            return Refused(PlaylistWriteStatus.NameMissing, "A playlist needs a name.");
        }

        return _catalog.Session.PlaylistNamed(name, exceptId) is { } holder
            ? Refused(PlaylistWriteStatus.NameTaken, $"Another playlist is named \"{holder}\".")
            : null;
    }

    /// <summary>A filter preset id as a playlist keeps it: as posted, or null, Default, for a blank one.</summary>
    private static string? StoredPresetId(string? presetId) => string.IsNullOrWhiteSpace(presetId) ? null : presetId;

    /// <summary>
    /// Publishes the change to the playlist with <paramref name="id"/>, or to the order when it is null, within the
    /// playlist lock so events follow the order of the writes, and answers with the playlist as the profile shows it.
    /// </summary>
    private PlaylistWriteResult Changed(string? id, LibraryProfileView? profile, string? clientId)
    {
        _state.PublishExternal(PlaylistCatalogChangedPayload.EventType, new PlaylistCatalogChangedPayload { PlaylistId = id, ClientId = clientId });
        return id == null || profile == null ? new PlaylistWriteResult { Status = PlaylistWriteStatus.Done } : Answer(id, profile);
    }

    private PlaylistWriteResult Answer(string id, LibraryProfileView profile)
    {
        return new PlaylistWriteResult
        {
            Status = PlaylistWriteStatus.Done,
            Playlist = _catalog.Session.ReadPlaylists(profile, id).SingleOrDefault()
        };
    }

    private static PlaylistWriteResult NotFound() => Refused(PlaylistWriteStatus.NotFound, PlaylistGone);

    private static PlaylistWriteResult Refused(PlaylistWriteStatus status, string error) => new() { Status = status, Error = error };

    /// <summary>
    /// Writes one playlist change to the catalog and logs it by the playlist's id, with how many items a create or an
    /// update gives it or how many playlists a reorder names. A write that throws, as when another write holds the catalog past its
    /// busy timeout, is not saved: last.log gets a warning, and the caller changes nothing and publishes nothing. One
    /// that changes no row answers <paramref name="unchanged"/>, or by default that the playlist is gone, as after
    /// another device deleted it. Null when the change was saved.
    /// </summary>
    private PlaylistWriteResult? WritePlaylistChange(
        string change,
        string? id,
        int? count,
        Func<LibraryCatalogSession, bool> write,
        PlaylistWriteResult? unchanged = null)
    {
        var data = new JsonObject { ["change"] = change };
        if (id != null)
        {
            data["playlistId"] = id;
        }

        if (count != null)
        {
            data["count"] = count;
        }

        var fields = new ServerLogFields(ServerLogCategory.Action, "api", "SavePlaylist", data);
        try
        {
            if (!write(_catalog.Session))
            {
                return unchanged ?? NotFound();
            }

            _logger.LogEntry(LogLevel.Information, fields, "Playlist {Change} saved.", change);
            return null;
        }
        catch (Exception ex)
        {
            _logger.LogEntry(LogLevel.Warning, fields, ex, "Playlist {Change} was not saved.", change);
            return Refused(PlaylistWriteStatus.NotSaved, LibraryCatalogHost.WriteFailed);
        }
    }
}

public enum PlaylistWriteStatus
{
    Done,
    NotFound,
    NameMissing,
    NameTaken,
    OrderMismatch,
    NotSaved
}

/// <summary>A playlist write's outcome: the playlist as the profile shows it after the write, or why it was refused.</summary>
public sealed class PlaylistWriteResult
{
    public PlaylistWriteStatus Status { get; init; }

    /// <summary>The playlist written, or null for a reorder, a delete, or a refusal.</summary>
    public LibraryCatalogPlaylist? Playlist { get; init; }

    public string? Error { get; init; }
}
