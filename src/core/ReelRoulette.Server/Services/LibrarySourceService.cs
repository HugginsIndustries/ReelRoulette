using ReelRoulette.Core.Library;
using ReelRoulette.Core.Storage;
using ReelRoulette.Server.Contracts;

namespace ReelRoulette.Server.Services;

/// <summary>
/// The library's sources, kept in the catalog and read from it on every call: lists them, checks a typed folder, and
/// adds, updates, moves, enables or disables, and removes one. Each change publishes its event within one lock, so
/// events follow the order of the changes, and is written to <c>last.log</c>. Adding or removing a source, or changing
/// its media types or its contents, changes what a refresh does, so it cancels a running refresh and starts a new one.
/// Adding and changing the media types or the contents also start one when none runs, since only a refresh brings in a
/// source's files or removes the items it no longer takes. Moving a source's folder is refused while a refresh runs
/// instead, since a run would write the old folder's paths back, and starts one after it.
/// </summary>
public sealed class LibrarySourceService
{
    /// <summary>Why a source's folder doesn't change while a refresh runs.</summary>
    internal const string RefreshRunning = "A refresh is running. Change the folder once it finishes.";

    /// <summary>Why a refresh doesn't start while a source's folder moves.</summary>
    internal const string Moving = "A source's folder is being changed.";

    /// <summary>Why a source's folder doesn't change to one without its files, which the next refresh would remove.</summary>
    internal const string NoFilesThere = "None of this source's files are in that folder.";

    /// <summary>The reason of the <c>resyncRequired</c> event a source's move publishes.</summary>
    public const string MovedResyncReason = "sourceMoved";

    /// <summary>How many of a source's files a new folder is checked for, spread through the source.</summary>
    internal const int FilesCheckSample = 20;

    private const string LogComponent = "storage";

    private const string UnknownMediaTypes = "mediaTypes must be all, videos, or photos";
    private const string UnknownContents = "contents must be any or movies";

    private readonly LibraryCatalogHost _catalog;
    private readonly ServerStateService _state;
    private readonly LibraryProfileService _profiles;
    private readonly RefreshPipelineService _refresh;
    private readonly ILogger<LibrarySourceService> _logger;
    private readonly object _writeLock = new();

    public LibrarySourceService(
        LibraryCatalogHost catalog,
        ServerStateService state,
        LibraryProfileService profiles,
        RefreshPipelineService refresh,
        ILogger<LibrarySourceService> logger)
    {
        _catalog = catalog;
        _state = state;
        _profiles = profiles;
        _refresh = refresh;
        _logger = logger;
    }

    /// <summary>Every source, ordered by name (<see cref="LibrarySourcePath.OrderByName"/>).</summary>
    public IReadOnlyList<SourceResponse> GetSources()
    {
        return LibrarySourcePath.OrderByName(_catalog.Session.ReadSources(), source => source.DisplayName, source => source.RootPath)
            .Select(ApiContractMapper.MapSource)
            .ToList();
    }

    /// <summary>
    /// Why a typed folder can't be added as a source, as a sentence for the user, or null when it can: it must be a full
    /// path to a folder on the server that is not a source already, inside one, or holding one, since a file in both
    /// sources would get two items. For an import's source folder, <paramref name="forImport"/>, only the full path and
    /// the folder count, since the import replaces the sources. For a new folder of the source
    /// <paramref name="sourceId"/> names, why it can't move there, as <see cref="Update"/> checks it.
    /// </summary>
    public string? CheckPath(string? typedPath, bool forImport = false, string? sourceId = null)
    {
        if (forImport || !_catalog.HasLibrary)
        {
            return Check(typedPath, [], out _);
        }

        var sources = _catalog.Session.ReadSources();
        if (sourceId == null)
        {
            return Check(typedPath, sources, out _);
        }

        return Find(sources, sourceId) is { } source
            ? CheckMove(typedPath, source, sources, out _)
            : SourceWriteResult.SourceMissing;
    }

    /// <summary>
    /// The name a source added at a typed folder shows without one of its own
    /// (<see cref="LibrarySourcePath.ResolveDisplayName"/>), or null for a path that isn't a full one.
    /// </summary>
    public static string? DefaultName(string? typedPath)
    {
        return LibrarySourcePath.ResolveTypedRootPath(typedPath) is { } folder
            ? LibrarySourcePath.ResolveDisplayName(null, folder)
            : null;
    }

    /// <summary>
    /// Adds a typed folder as a source, enabled, with the name given, trimmed, or else named after the folder, and
    /// starts a refresh that brings in the files it takes, canceling one that runs. A name another source has isn't
    /// refused: the admin section's validation keeps it from being sent. Refused for unknown media types or contents,
    /// and with <see cref="CheckPath"/>'s sentence for a folder that can't be added.
    /// </summary>
    public SourceWriteResult Add(string? typedPath, string? displayName, string? mediaTypes, string? contents)
    {
        if (!SourceMediaTypes.IsKnown(mediaTypes))
        {
            return SourceWriteResult.Refused(UnknownMediaTypes);
        }

        if (!SourceContents.IsKnown(contents))
        {
            return SourceWriteResult.Refused(UnknownContents);
        }

        SourceResponse added;
        lock (_writeLock)
        {
            var problem = Check(typedPath, _catalog.Session.ReadSources(), out var folder);
            if (problem != null)
            {
                return SourceWriteResult.Refused(problem);
            }

            var name = string.IsNullOrWhiteSpace(displayName)
                ? LibrarySourcePath.GetFolderDisplayName(folder)
                : displayName.Trim();
            var source = new LibraryCatalogSource
            {
                Id = Guid.NewGuid().ToString(),
                RootPath = folder,
                DisplayName = string.IsNullOrEmpty(name) ? null : name,
                IsEnabled = true,
                MediaTypes = mediaTypes,
                Contents = contents
            };
            _catalog.Session.InsertSource(source.Id, source.RootPath, source.DisplayName, source.IsEnabled, source.MediaTypes, source.Contents);
            added = ApiContractMapper.MapSource(source);
            LogChange("AddSource", "Source added id={SourceId} mediaTypes={MediaTypes} contents={Contents}.", source.Id, source.MediaTypes, source.Contents);
            _state.PublishExternal("sourceAdded", new SourceAddedPayload { Source = added });
        }

        _refresh.RestartForSourceChange("a source was added", startWhenIdle: true);
        return SourceWriteResult.Done(added);
    }

    /// <summary>
    /// Sets a source's folder, name, media types, and contents in one write, refused for unknown media types or contents.
    /// An empty name clears the stored one, so the source shows its folder's name. A name another source has isn't
    /// refused: the admin section's validation keeps it from being sent.
    /// - The source's own folder, as <see cref="LibrarySourcePath.ResolveTypedRootPath"/> stores a typed one and compared
    ///   exactly, keeps it. A change to the media types or the contents then starts a refresh, canceling one that runs,
    ///   and setting the values it already has publishes nothing.
    /// - Another folder moves the source there, its files having moved: its items keep their ids and everything held by
    ///   them, each at its relative path in the new folder. It's refused with <see cref="CheckMove"/>'s sentence, and while
    ///   a refresh runs, which would write the old folder's paths back. It holds refreshes back while it writes, publishes
    ///   <c>sourceUpdated</c> and then <c>resyncRequired</c>, since every item's full path changed, and starts one refresh.
    /// </summary>
    public SourceWriteResult Update(string sourceId, string? rootPath, string? displayName, string? mediaTypes, string? contents)
    {
        if (!SourceMediaTypes.IsKnown(mediaTypes))
        {
            return SourceWriteResult.Refused(UnknownMediaTypes);
        }

        if (!SourceContents.IsKnown(contents))
        {
            return SourceWriteResult.Refused(UnknownContents);
        }

        SourceResponse updated;
        string? refreshChange;
        lock (_writeLock)
        {
            var sources = _catalog.Session.ReadSources();
            var stored = Find(sources, sourceId);
            if (stored == null)
            {
                return SourceWriteResult.NotFound();
            }

            var source = stored with
            {
                DisplayName = string.IsNullOrWhiteSpace(displayName) ? null : displayName.Trim(),
                MediaTypes = mediaTypes,
                Contents = contents
            };
            if (!IsOwnFolder(rootPath, stored))
            {
                var problem = CheckMove(rootPath, stored, sources, out var folder);
                if (problem != null)
                {
                    return SourceWriteResult.Refused(problem);
                }

                using var hold = _refresh.TryHoldRuns(Moving, out var heldBy);
                if (hold == null)
                {
                    return SourceWriteResult.Busy(heldBy ?? RefreshRunning);
                }

                source = source with { RootPath = folder };
                var items = _catalog.Session.MoveSource(source.Id, source.RootPath, source.DisplayName, source.MediaTypes, source.Contents);
                if (items == null)
                {
                    return SourceWriteResult.NotFound();
                }

                updated = ApiContractMapper.MapSource(source);
                LogValueChanges(stored, source);
                LogChange("MoveSource", "Source moved id={SourceId} items={Items}.", source.Id, items);
                _state.PublishExternal("sourceUpdated", new SourceUpdatedPayload { Source = updated });
                // Every item of the source has a new full path, which views of items, the player's included, hold.
                _state.PublishResyncRequired(MovedResyncReason);
                refreshChange = "a source's folder changed";
            }
            else
            {
                updated = ApiContractMapper.MapSource(source);
                if (source == stored)
                {
                    return SourceWriteResult.Done(updated);
                }

                _catalog.Session.UpdateSource(source.Id, source.DisplayName, source.MediaTypes, source.Contents);
                var (mediaTypesChanged, contentsChanged) = LogValueChanges(stored, source);
                refreshChange = (mediaTypesChanged, contentsChanged) switch
                {
                    (true, true) => "a source's media types and contents changed",
                    (true, false) => "a source's media types changed",
                    (false, true) => "a source's contents changed",
                    _ => null
                };
                _state.PublishExternal("sourceUpdated", new SourceUpdatedPayload { Source = updated });
            }
        }

        if (refreshChange != null)
        {
            _refresh.RestartForSourceChange(refreshChange, startWhenIdle: true);
        }

        return SourceWriteResult.Done(updated);
    }

    /// <summary>Writes a source's changed name, media types, and contents to <c>last.log</c>, and answers which changed.</summary>
    private (bool MediaTypesChanged, bool ContentsChanged) LogValueChanges(LibraryCatalogSource stored, LibraryCatalogSource source)
    {
        if (source.DisplayName != stored.DisplayName)
        {
            LogChange("RenameSource", "Source renamed id={SourceId}.", source.Id);
        }

        var mediaTypesChanged = source.MediaTypes != stored.MediaTypes;
        if (mediaTypesChanged)
        {
            LogChange("ChangeSource", "Source media types changed id={SourceId} mediaTypes={MediaTypes}.", source.Id, source.MediaTypes);
        }

        var contentsChanged = source.Contents != stored.Contents;
        if (contentsChanged)
        {
            LogChange("ChangeSource", "Source contents changed id={SourceId} contents={Contents}.", source.Id, source.Contents);
        }

        return (mediaTypesChanged, contentsChanged);
    }

    /// <summary>Writes a change to a source to <c>last.log</c>, which names the source by its id alone.</summary>
    private void LogChange(string operation, string message, params object?[] values) =>
        _logger.LogEntry(LogLevel.Information, new(ServerLogCategory.Action, LogComponent, operation), message, values);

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

            var updated = ApiContractMapper.MapSource(stored with { IsEnabled = isEnabled });
            if (stored.IsEnabled == isEnabled)
            {
                return SourceWriteResult.Done(updated);
            }

            _catalog.Session.SetSourceEnabled(stored.Id, isEnabled);
            LogChange("ChangeSource", "Source {State} id={SourceId}.", isEnabled ? "enabled" : "disabled", stored.Id);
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

            LogChange(
                "RemoveSource",
                "Source removed id={SourceId} items={Items} profiles={Profiles}.",
                stored.Id,
                removal.RemovedItemIds.Count,
                removal.ProfilesChanged);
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
            return $"That folder is inside the source \"{ApiContractMapper.MapSource(outer).DisplayName}\".";
        }

        if (relations.FirstOrDefault(entry => entry.Relation == SourceRootRelation.Holds).Source is { } inner)
        {
            return $"That folder contains the source \"{ApiContractMapper.MapSource(inner).DisplayName}\".";
        }

        // A source whose folder is missing, such as an unmounted share, is still named as a source above.
        return Directory.Exists(resolved) ? null : "No folder on the server has that path.";
    }

    /// <summary>
    /// Whether a typed folder is the source's own, as adding would store it, compared exactly, so a trailing separator is
    /// no change while a case-only rename on Linux is one.
    /// </summary>
    private static bool IsOwnFolder(string? typedPath, LibraryCatalogSource source)
    {
        return string.Equals(LibrarySourcePath.ResolveTypedRootPath(typedPath), source.RootPath, StringComparison.Ordinal);
    }

    /// <summary>
    /// Why a source can't move to a typed folder, or null when it can, with the folder as a source stores it: as adding
    /// refuses one, with the source itself left out, so a folder inside or holding it is a move, and when the folder
    /// holds none of up to <see cref="FilesCheckSample"/> of its items' files, spread through it, at their places in it,
    /// since the next refresh would remove every item it can't find. A source without items skips that check, and its
    /// own folder is no move, so nothing is wrong with it.
    /// </summary>
    private string? CheckMove(string? typedPath, LibraryCatalogSource source, IReadOnlyList<LibraryCatalogSource> sources, out string folder)
    {
        if (IsOwnFolder(typedPath, source))
        {
            folder = source.RootPath;
            return null;
        }

        var problem = Check(typedPath, sources.Where(other => other.Id != source.Id).ToList(), out folder);
        if (problem != null)
        {
            return problem;
        }

        var sample = _catalog.Session.ReadSourceSample(source.Id, FilesCheckSample);
        var newFolder = folder;
        return sample.Count == 0 || sample.Any(relative => File.Exists(LibraryRelativePath.CombineRootAndRelative(newFolder, relative)))
            ? null
            : NoFilesThere;
    }

    private LibraryCatalogSource? Find(string sourceId) => Find(_catalog.Session.ReadSources(), sourceId);

    private static LibraryCatalogSource? Find(IReadOnlyList<LibraryCatalogSource> sources, string sourceId)
    {
        var id = sourceId.Trim();
        return sources.FirstOrDefault(source => string.Equals(source.Id.Trim(), id, StringComparison.OrdinalIgnoreCase));
    }
}

public enum SourceWriteStatus
{
    Done,
    Refused,
    NotFound,

    /// <summary>Refused for now, while a refresh runs or the library is being replaced.</summary>
    Busy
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

    public static SourceWriteResult Busy(string error) => new() { Status = SourceWriteStatus.Busy, Error = error };
}
