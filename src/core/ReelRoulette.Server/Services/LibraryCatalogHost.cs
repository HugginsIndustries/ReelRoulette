using Microsoft.Data.Sqlite;
using ReelRoulette.Core.Library;

namespace ReelRoulette.Server.Services;

/// <summary>
/// The server's catalog. When the catalog cannot be used, because a newer build wrote it, it was
/// refused, only backups are left, or a catalog file could not be read, the server runs without a
/// library and this says why. An import replaces the catalog while the server runs, and this then
/// holds the new one. Disposing it, as the server's shutdown does, closes the catalog.
/// </summary>
public sealed class LibraryCatalogHost : IDisposable
{
    /// <summary>The reason for a write the catalog didn't take, as when another write holds it past its busy timeout.</summary>
    internal const string WriteFailed = "The server couldn't write to the library.";

    /// <summary>The catalog and its state, replaced together, so a reader never sees one without the other.</summary>
    private sealed record State(LibraryCatalogSession? Session, LibraryCatalogOpenStatus Status, string? UnavailableMessage, string? UnavailableDetail, Exception? UnavailableError);

    private volatile State _state;

    private LibraryCatalogHost(string dataDirectory, State state)
    {
        DataDirectory = dataDirectory;
        _state = state;
    }

    /// <summary>The server's data folder, which holds <c>library.db</c>.</summary>
    public string DataDirectory { get; }

    /// <summary>Set when this open migrated the catalog from an older schema version, for <c>last.log</c>.</summary>
    public string? MigrationMessage { get; private init; }

    /// <summary>The open catalog. Without a library this throws with <see cref="UnavailableMessage"/>.</summary>
    public LibraryCatalogSession Session
    {
        get
        {
            var state = _state;
            return state.Session ?? throw new InvalidOperationException(state.UnavailableMessage);
        }
    }

    public LibraryCatalogOpenStatus Status => _state.Status;

    /// <summary>Why there is no library, or null when there is one.</summary>
    public string? UnavailableMessage => _state.UnavailableMessage;

    /// <summary>What failed behind <see cref="UnavailableMessage"/>, when the open caught <see cref="UnavailableError"/>, for <c>last.log</c>.</summary>
    public string? UnavailableDetail => _state.UnavailableDetail;

    /// <summary>The error behind <see cref="UnavailableDetail"/>.</summary>
    public Exception? UnavailableError => _state.UnavailableError;

    public bool HasLibrary => _state.Session != null;

    /// <summary>The library state as the control status reports it.</summary>
    public string StateName => Status switch
    {
        LibraryCatalogOpenStatus.Opened => "ready",
        LibraryCatalogOpenStatus.Newer => "newer",
        LibraryCatalogOpenStatus.Missing => "missing",
        LibraryCatalogOpenStatus.Unreadable => "unreadable",
        _ => "damaged"
    };

    /// <summary>The error code of a library route refused without a library.</summary>
    public string? UnavailableCode => HasLibrary ? null : "library_" + StateName;

    public static string LocalThumbnailDirectory(string? appDataPathOverride = null)
    {
        if (!string.IsNullOrWhiteSpace(appDataPathOverride))
        {
            return Path.Combine(appDataPathOverride, "thumbnails");
        }

        return ServerDataPaths.ThumbnailDirectory();
    }

    /// <summary>Opens the catalog, running <paramref name="backUpBeforeUpgrade"/> before it upgrades an older one.</summary>
    public static LibraryCatalogHost Open(string directory, Action<string>? backUpBeforeUpgrade = null)
    {
        var result = LibraryCatalogStore.Open(directory, backUpBeforeUpgrade);
        return new LibraryCatalogHost(directory, StateOf(result))
        {
            MigrationMessage = result.Status == LibraryCatalogOpenStatus.Opened && result.MigratedFromSchemaVersion is int from
                ? $"Library migrated from schema version {from} to {LibraryCatalogStore.SchemaVersion} in {(long)result.MigrationElapsed.TotalMilliseconds} ms."
                : null
        };
    }

    /// <summary>
    /// Holds a new session on <c>library.db</c> in place of the one before, after an import put a new file there, and
    /// answers it, or answers null when the file there isn't a current catalog, which leaves this as it was. Only an
    /// import calls it, once nothing reads the catalog, and the import keeps the file it replaced until this answers.
    /// </summary>
    internal LibraryCatalogSession? Reopen()
    {
        var databasePath = Path.Combine(DataDirectory, LibraryCatalogStore.DatabaseFileName);
        if (LibraryCatalogStore.InspectCatalogFile(databasePath) != LibraryCatalogStore.CatalogFileInspection.Usable)
        {
            return null;
        }

        LibraryCatalogSession session;
        try
        {
            session = new LibraryCatalogSession(databasePath);
        }
        catch (SqliteException)
        {
            return null;
        }

        var before = _state.Session;
        _state = new State(session, LibraryCatalogOpenStatus.Opened, null, null, null);
        before?.Dispose();
        return session;
    }

    public void Dispose() => _state.Session?.Dispose();

    private static State StateOf(LibraryCatalogOpenResult result)
    {
        return result.Status == LibraryCatalogOpenStatus.Opened && result.Session != null
            ? new State(result.Session, result.Status, null, null, null)
            : new State(null, result.Status, result.Message ?? LibraryCatalogStore.RefusedMessage, result.FailureDetail, result.FailureError);
    }
}
