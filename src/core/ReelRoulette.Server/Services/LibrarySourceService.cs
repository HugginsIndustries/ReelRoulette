using ReelRoulette.Core.Library;
using ReelRoulette.Core.Storage;
using ReelRoulette.Server.Contracts;

namespace ReelRoulette.Server.Services;

/// <summary>
/// The library's sources, kept in the catalog and read from it on every call: lists them, checks a typed folder, and
/// adds, renames, enables or disables, and removes one. Each change publishes its event within one lock, so events
/// follow the order of the changes, and writes one <c>last.log</c> line. Adding or removing a source changes what a
/// refresh walks, so it cancels a running refresh and starts a new one; adding starts one when none runs, which is the
/// only way a new source's files enter the library.
/// </summary>
public sealed class LibrarySourceService
{
    private readonly LibraryCatalogHost _catalog;
    private readonly ServerStateService _state;
    private readonly LibraryProfileService _profiles;
    private readonly RefreshPipelineService _refresh;
    private readonly ServerLogService _serverLog;
    private readonly object _writeLock = new();

    public LibrarySourceService(
        LibraryCatalogHost catalog,
        ServerStateService state,
        LibraryProfileService profiles,
        RefreshPipelineService refresh,
        ServerLogService serverLog)
    {
        _catalog = catalog;
        _state = state;
        _profiles = profiles;
        _refresh = refresh;
        _serverLog = serverLog;
    }

    /// <summary>Every source, ordered by name (<see cref="LibrarySourcePath.OrderByName"/>).</summary>
    public IReadOnlyList<SourceResponse> GetSources()
    {
        return LibrarySourcePath.OrderByName(_catalog.Session.ReadSources(), source => source.DisplayName, source => source.RootPath)
            .Select(Map)
            .ToList();
    }

    /// <summary>
    /// Why a typed folder can't be added as a source, as a sentence for the user, or null when it can: it must be a full
    /// path to a folder on the server that is not a source already, inside one, or holding one, since a refresh compares
    /// a file only with its own source's files and would give a shared file a second item. For an import's source folder,
    /// <paramref name="forImport"/>, only the full path and the folder count, since the import replaces the sources.
    /// </summary>
    public string? CheckPath(string? typedPath, bool forImport = false)
    {
        return Check(typedPath, forImport || !_catalog.HasLibrary ? [] : _catalog.Session.ReadSources(), out _);
    }

    /// <summary>
    /// Adds a typed folder as a source, enabled and named after the folder, and starts a refresh that brings in its files,
    /// canceling one that runs. Refused with <see cref="CheckPath"/>'s sentence for a folder that can't be added.
    /// </summary>
    public SourceWriteResult Add(string? typedPath)
    {
        SourceResponse added;
        lock (_writeLock)
        {
            var problem = Check(typedPath, _catalog.Session.ReadSources(), out var folder);
            if (problem != null)
            {
                return SourceWriteResult.Refused(problem);
            }

            var id = Guid.NewGuid().ToString();
            var name = LibrarySourcePath.GetFolderDisplayName(folder);
            _catalog.Session.InsertSource(id, folder, string.IsNullOrEmpty(name) ? null : name, isEnabled: true);
            added = ApiContractMapper.MapSource(id, folder, name, isEnabled: true);
            _serverLog.Append("info", $"Source added id={id} root={folder} name={added.DisplayName}.");
            _state.PublishExternal("sourceAdded", new SourceAddedPayload { Source = added });
        }

        _refresh.RestartForSourceChange("a source was added", startWhenIdle: true);
        return SourceWriteResult.Done(added);
    }

    /// <summary>
    /// Renames a source. An empty name clears the stored one, so the source shows its folder's name. A name another
    /// source has isn't refused: the admin section's validation keeps it from being sent.
    /// </summary>
    public SourceWriteResult Rename(string sourceId, string? displayName)
    {
        lock (_writeLock)
        {
            var stored = Find(sourceId);
            if (stored == null)
            {
                return SourceWriteResult.NotFound();
            }

            var name = string.IsNullOrWhiteSpace(displayName) ? null : displayName.Trim();
            var renamed = ApiContractMapper.MapSource(stored.Id, stored.RootPath, name, stored.IsEnabled);
            if (string.Equals(name, stored.DisplayName, StringComparison.Ordinal))
            {
                return SourceWriteResult.Done(renamed);
            }

            _catalog.Session.SetSourceDisplayName(stored.Id, name);
            _serverLog.Append("info", $"Source renamed id={stored.Id} name={renamed.DisplayName}.");
            _state.PublishExternal("sourceRenamed", new SourceRenamedPayload { Source = renamed });
            return SourceWriteResult.Done(renamed);
        }
    }

    /// <summary>Enables or disables a source. Setting the state it already has publishes nothing.</summary>
    public SourceWriteResult SetEnabled(string sourceId, bool isEnabled)
    {
        lock (_writeLock)
        {
            var stored = Find(sourceId);
            if (stored == null)
            {
                return SourceWriteResult.NotFound();
            }

            var updated = ApiContractMapper.MapSource(stored.Id, stored.RootPath, stored.DisplayName, isEnabled);
            if (stored.IsEnabled == isEnabled)
            {
                return SourceWriteResult.Done(updated);
            }

            _catalog.Session.SetSourceEnabled(stored.Id, isEnabled);
            _serverLog.Append("info", $"Source {(isEnabled ? "enabled" : "disabled")} id={stored.Id}.");
            _state.PublishExternal("sourceStateChanged", new SourceStateChangedPayload { SourceId = stored.Id, IsEnabled = isEnabled });
            return SourceWriteResult.Done(updated);
        }
    }

    /// <summary>
    /// Removes a source and its items, which leave the library while their files stay on disk, and takes it out of every
    /// profile's chosen sources, in one write. Publishes <c>itemsRemoved</c> (or <c>resyncRequired</c> in its place),
    /// <c>sourceRemoved</c>, and <c>profilesChanged</c> when a chosen list named it, then restarts a running refresh,
    /// which would otherwise walk the removed folder and add its files back.
    /// </summary>
    public SourceWriteResult Remove(string sourceId)
    {
        lock (_writeLock)
        {
            var stored = Find(sourceId);
            if (stored == null)
            {
                return SourceWriteResult.NotFound();
            }

            var removal = _profiles.WriteTrackingVisibility(() =>
            {
                var removed = _catalog.Session.RemoveSource(stored.Id);
                if (removed != null)
                {
                    _state.PublishItemsRemoved(removed.RemovedItemIds);
                    _state.PublishExternal("sourceRemoved", new SourceRemovedPayload { SourceId = stored.Id });
                }

                return removed;
            }, clientId: null);
            if (removal == null)
            {
                return SourceWriteResult.NotFound();
            }

            _serverLog.Append(
                "info",
                $"Source removed id={stored.Id} root={stored.RootPath} items={removal.RemovedItemIds.Count} profiles={removal.ProfilesChanged}.");
        }

        _refresh.RestartForSourceChange("a source was removed", startWhenIdle: false);
        return SourceWriteResult.Done(null);
    }

    private static string? Check(string? typedPath, IReadOnlyList<LibraryCatalogSource> sources, out string folder)
    {
        var resolved = LibrarySourcePath.ResolveTypedRootPath(typedPath);
        folder = resolved ?? string.Empty;
        if (resolved == null)
        {
            return OperatingSystem.IsWindows()
                ? @"Use a full path on the server, starting with a drive letter, such as D:\."
                : "Use a full path on the server, starting with /.";
        }

        var relations = sources.Select(source => (Source: source, Relation: LibrarySourcePath.Relate(resolved, source.RootPath))).ToList();
        if (relations.Any(entry => entry.Relation == SourceRootRelation.Same))
        {
            return "That folder is already a source.";
        }

        if (relations.FirstOrDefault(entry => entry.Relation == SourceRootRelation.Inside).Source is { } outer)
        {
            return $"That folder is inside the source \"{Map(outer).DisplayName}\".";
        }

        if (relations.FirstOrDefault(entry => entry.Relation == SourceRootRelation.Holds).Source is { } inner)
        {
            return $"That folder contains the source \"{Map(inner).DisplayName}\".";
        }

        // A source whose folder is missing, such as an unmounted share, is still named as a source above.
        return Directory.Exists(resolved) ? null : "No folder on the server has that path.";
    }

    private LibraryCatalogSource? Find(string sourceId)
    {
        var id = sourceId.Trim();
        return _catalog.Session.ReadSources()
            .FirstOrDefault(source => string.Equals(source.Id.Trim(), id, StringComparison.OrdinalIgnoreCase));
    }

    private static SourceResponse Map(LibraryCatalogSource source) =>
        ApiContractMapper.MapSource(source.Id, source.RootPath, source.DisplayName, source.IsEnabled);
}

public enum SourceWriteStatus
{
    Done,
    Refused,
    NotFound
}

/// <summary>A source change's outcome: the source as it is now, or, refused, the sentence for the user.</summary>
public sealed class SourceWriteResult
{
    public const string SourceMissing = "That source is no longer in the library.";

    public SourceWriteStatus Status { get; private init; }
    public SourceResponse? Source { get; private init; }
    public string? Error { get; private init; }

    public static SourceWriteResult Done(SourceResponse? source) => new() { Status = SourceWriteStatus.Done, Source = source };

    public static SourceWriteResult Refused(string error) => new() { Status = SourceWriteStatus.Refused, Error = error };

    public static SourceWriteResult NotFound() => new() { Status = SourceWriteStatus.NotFound, Error = SourceMissing };
}
