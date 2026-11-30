using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Extensions.Logging.Abstractions;
using ReelRoulette.Core.Filtering;
using ReelRoulette.Core.Library;
using ReelRoulette.Server.Contracts;

namespace ReelRoulette.Server.Services;

/// <summary>
/// The library's presets of every kind, held in memory and written to the catalog. Each write changes one preset, or
/// one kind's order, and publishes <c>presetCatalogChanged</c> within one lock, so events follow the order of the
/// writes. Names are unique and presets ordered within their kind. No filter preset can hold the default filter or
/// another's, while the server never reads what a settings or randomization preset holds. Default, which every kind
/// has, is not a preset and has no id here.
/// </summary>
public sealed class LibraryPresetService
{
    /// <summary>The reason for a 404 about a preset the library doesn't have, as after another device deleted it.</summary>
    internal const string PresetGone = "That preset no longer exists.";

    private readonly ServerStateService _state;
    private readonly LibraryCatalogHost? _catalog;
    private readonly ILogger<LibraryPresetService> _logger;
    private readonly ServerLogService? _serverLog;
    private readonly object _lock = new();

    /// <summary>Every kind's presets, each kind's in its own order.</summary>
    private List<StoredPreset> _presets = [];

    /// <summary>Without a catalog, as in tests, presets live only in memory.</summary>
    public LibraryPresetService(
        ServerStateService state,
        LibraryCatalogHost? catalog = null,
        ServerLogService? serverLog = null,
        ILogger<LibraryPresetService>? logger = null)
    {
        _state = state;
        _catalog = catalog;
        _serverLog = serverLog;
        _logger = logger ?? NullLogger<LibraryPresetService>.Instance;
        Reload();
    }

    /// <summary>The preset's kind, or null when there is no preset with this id.</summary>
    public LibraryPresetKind? KindOf(string? id)
    {
        lock (_lock)
        {
            return FindPreset(id)?.Kind;
        }
    }

    /// <summary>One kind's presets, in their order, or every kind's, each kind's in its own order.</summary>
    public IReadOnlyList<StoredPreset> GetPresets(LibraryPresetKind? kind = null)
    {
        lock (_lock)
        {
            return _presets.Where(preset => kind == null || preset.Kind == kind).Select(Clone).ToList();
        }
    }

    /// <summary>
    /// Adds a preset after every other one, with a new id, shown in every profile, or with
    /// <paramref name="onlyProfileId"/> only in that profile and the default one. It is refused for an empty name or
    /// another preset's of its kind, ignoring case, for content that is not an object, and for a filter that is the
    /// default one or another preset's.
    /// </summary>
    public PresetWriteResult CreatePreset(
        LibraryPresetKind kind,
        string? name,
        JsonElement? content,
        string? clientId,
        string? onlyProfileId = null)
    {
        var trimmed = name?.Trim() ?? string.Empty;
        lock (_lock)
        {
            var refused = RefuseName(kind, trimmed, exceptId: null) ?? RefuseContent(kind, content, exceptId: null);
            if (refused != null)
            {
                return refused;
            }

            var preset = new StoredPreset
            {
                Id = Guid.NewGuid().ToString(),
                Kind = kind,
                Name = trimmed,
                Content = content!.Value.Clone()
            };
            var unsaved = WritePresetChange($"create of {preset.Id}", session =>
            {
                session.CreatePreset(
                    new LibraryCatalogPreset { Id = preset.Id, Kind = kind, Name = preset.Name, ContentJson = preset.Content.GetRawText() },
                    onlyProfileId);
                return true;
            });
            if (unsaved != null)
            {
                return unsaved;
            }

            _presets.Add(preset);
            return Changed(preset, clientId);
        }
    }

    /// <summary>
    /// Replaces what a preset holds. In a profile (<paramref name="profile"/>), a filter preset keeps its stored
    /// conditions on what the profile hides (see <see cref="ProfilePresetUpdate"/>). It is refused, as for a new preset,
    /// for content that is not an object, and for a filter that is, as it would be stored, the default one or another
    /// preset's; the preset's own filter is taken. A profile using a settings or randomization preset unchanged takes
    /// its new values with it, and its pages take them as they next load or switch to it.
    /// </summary>
    public PresetWriteResult UpdatePreset(string? id, JsonElement? content, string? clientId, LibraryProfileView? profile = null)
    {
        lock (_lock)
        {
            var preset = FindPreset(id);
            if (preset == null)
            {
                return PresetNotFound();
            }

            if (preset.Kind == LibraryPresetKind.Filter &&
                profile is { HidesTags: true } or { SourceIds: not null } &&
                content is { ValueKind: JsonValueKind.Object } posted &&
                _catalog is { HasLibrary: true })
            {
                content = ProfilePresetUpdate.KeepHiddenConditions(
                    posted,
                    preset.Content,
                    profile,
                    _catalog.Session.ReadTagEditor(null).Tags,
                    [.. _catalog.Session.ReadSources().Select(source => source.Id)]);
            }

            var refused = RefuseContent(preset.Kind, content, preset.Id);
            if (refused != null)
            {
                return refused;
            }

            var stored = content!.Value.Clone();
            var unsaved = WritePresetChange($"update of {preset.Id}", session => session.UpdatePresetContent(preset.Id, stored.GetRawText()));
            if (unsaved != null)
            {
                return unsaved;
            }

            preset.Content = stored;
            return Changed(preset, clientId);
        }
    }

    /// <summary>Renames a preset. It is refused for an empty name or another preset's of its kind, ignoring case.</summary>
    public PresetWriteResult RenamePreset(string? id, string? name, string? clientId)
    {
        var trimmed = name?.Trim() ?? string.Empty;
        lock (_lock)
        {
            var preset = FindPreset(id);
            if (preset == null)
            {
                return PresetNotFound();
            }

            var refused = RefuseName(preset.Kind, trimmed, preset.Id);
            if (refused != null)
            {
                return refused;
            }

            var unsaved = WritePresetChange($"rename of {preset.Id}", session => session.RenamePreset(preset.Id, trimmed));
            if (unsaved != null)
            {
                return unsaved;
            }

            preset.Name = trimmed;
            return Changed(preset, clientId);
        }
    }

    /// <summary>Puts one kind's presets in the order of <paramref name="ids"/>, which must name every preset of that kind once.</summary>
    public PresetWriteResult ReorderPresets(LibraryPresetKind kind, IReadOnlyList<string>? ids, string? clientId)
    {
        var order = ids ?? [];
        lock (_lock)
        {
            var byId = _presets.Where(preset => preset.Kind == kind).ToDictionary(preset => preset.Id, StringComparer.Ordinal);
            if (order.Count != byId.Count ||
                !order.All(id => id != null && byId.ContainsKey(id)) ||
                order.Distinct(StringComparer.Ordinal).Count() != order.Count)
            {
                return PresetRefused(PresetWriteStatus.OrderMismatch, "The presets changed since they were loaded.");
            }

            var unsaved = WritePresetChange("reorder", session => session.ReorderPresets(kind, order));
            if (unsaved != null)
            {
                return unsaved;
            }

            _presets = [.. _presets.Where(preset => preset.Kind != kind), .. order.Select(id => byId[id])];
            return Changed(preset: null, clientId);
        }
    }

    public PresetWriteResult DeletePreset(string? id, string? clientId)
    {
        lock (_lock)
        {
            var preset = FindPreset(id);
            if (preset == null)
            {
                return PresetNotFound();
            }

            var unsaved = WritePresetChange($"delete of {preset.Id}", session => session.DeletePreset(preset.Id));
            if (unsaved != null)
            {
                return unsaved;
            }

            _presets.Remove(preset);
            return Changed(preset, clientId);
        }
    }

    /// <summary>
    /// Renames the tag in every filter preset's included and excluded tags, publishing nothing. A tag rename is never
    /// refused for the filters it leaves.
    /// </summary>
    public bool RenameTag(string oldName, string newName)
    {
        if (string.IsNullOrWhiteSpace(oldName) || string.IsNullOrWhiteSpace(newName))
        {
            return false;
        }

        return ReviseFilters("tag rename", root => FilterTagRevision.RenameTag(root, oldName, newName));
    }

    /// <summary>
    /// Removes the tag from every filter preset's included and excluded tags, publishing nothing. A tag delete is never
    /// refused for the filters it leaves, even the default filter or another preset's.
    /// </summary>
    public bool RemoveTag(string tagName)
    {
        if (string.IsNullOrWhiteSpace(tagName))
        {
            return false;
        }

        return ReviseFilters("tag delete", root => FilterTagRevision.RemoveTag(root, tagName));
    }

    /// <summary>
    /// Reads the presets from the catalog, as the service is created, when the presets are first needed, and after an
    /// import replaces the catalog. Without a library the presets stay as they are.
    /// </summary>
    internal void Reload()
    {
        try
        {
            if (_catalog is { HasLibrary: true })
            {
                var stored = _catalog.Session.ReadPresets()
                    .Where(preset => !string.IsNullOrWhiteSpace(preset.Name))
                    .GroupBy(preset => (preset.Kind, Name: preset.Name.Trim().ToUpperInvariant()))
                    .Select(group => group.First())
                    .Select(preset => new StoredPreset
                    {
                        Id = preset.Id,
                        Kind = preset.Kind,
                        Name = preset.Name.Trim(),
                        Content = ParseContent(preset.ContentJson)
                    })
                    .ToList();
                lock (_lock)
                {
                    _presets = stored;
                }
            }
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Failed to read the presets from the catalog.");
        }
    }

    private static JsonElement ParseContent(string json)
    {
        try
        {
            using var document = JsonDocument.Parse(string.IsNullOrWhiteSpace(json) ? "{}" : json);
            return document.RootElement.Clone();
        }
        catch (JsonException)
        {
            return JsonSerializer.SerializeToElement(new { });
        }
    }

    private static StoredPreset Clone(StoredPreset preset)
    {
        return new StoredPreset { Id = preset.Id, Kind = preset.Kind, Name = preset.Name, Content = preset.Content };
    }

    private StoredPreset? FindPreset(string? id)
    {
        return string.IsNullOrWhiteSpace(id)
            ? null
            : _presets.FirstOrDefault(preset => string.Equals(preset.Id, id, StringComparison.Ordinal));
    }

    /// <summary>Why a preset can't take <paramref name="name"/>: it is empty, or another preset's of its kind, ignoring case.</summary>
    private PresetWriteResult? RefuseName(LibraryPresetKind kind, string name, string? exceptId)
    {
        if (name.Length == 0)
        {
            return PresetRefused(PresetWriteStatus.NameMissing, "A preset needs a name.");
        }

        var holder = _presets.FirstOrDefault(preset =>
            preset.Kind == kind && preset.Id != exceptId && string.Equals(preset.Name, name, StringComparison.OrdinalIgnoreCase));
        return holder == null ? null : PresetRefused(PresetWriteStatus.NameTaken, $"Another preset is named \"{holder.Name}\".");
    }

    /// <summary>Why a preset of this kind can't hold <paramref name="content"/>.</summary>
    private PresetWriteResult? RefuseContent(LibraryPresetKind kind, JsonElement? content, string? exceptId)
    {
        if (kind == LibraryPresetKind.Filter)
        {
            return RefuseFilter(content, exceptId);
        }

        return content is { ValueKind: JsonValueKind.Object }
            ? null
            : PresetRefused(PresetWriteStatus.ContentNotValid, "The preset's values aren't ones the server can read.");
    }

    /// <summary>
    /// Why a preset can't hold <paramref name="filterState"/>: it is not an object, or it is the default filter or
    /// another preset's, as presets compare filters. A missing filter state is the default filter.
    /// </summary>
    private PresetWriteResult? RefuseFilter(JsonElement? filterState, string? exceptId)
    {
        if (!LibraryListFilterParser.TryParse(filterState, out var filter, out var error))
        {
            return PresetRefused(PresetWriteStatus.ContentNotValid, error ?? "filterState is not valid");
        }

        filter ??= new FilterStateModel();
        if (FilterStateComparison.IsDefault(filter))
        {
            return PresetRefused(PresetWriteStatus.DefaultFilter, "A preset can't hold the default filter.");
        }

        var holder = _presets.FirstOrDefault(preset =>
            preset.Kind == LibraryPresetKind.Filter && preset.Id != exceptId && HoldsFilter(preset, filter));
        return holder == null ? null : PresetRefused(PresetWriteStatus.FilterTaken, $"Preset \"{holder.Name}\" already has this filter.");
    }

    private static bool HoldsFilter(StoredPreset preset, FilterStateModel filter)
    {
        return LibraryListFilterParser.TryParse(preset.Content, out var held, out _) &&
            FilterStateComparison.SameFilter(held ?? new FilterStateModel(), filter);
    }

    private static PresetWriteResult PresetNotFound() => PresetRefused(PresetWriteStatus.NotFound, PresetGone);

    private static PresetWriteResult PresetRefused(PresetWriteStatus status, string error) => new() { Status = status, Error = error };

    /// <summary>
    /// Publishes the change to <paramref name="preset"/>, or to the order when it is null, within the preset lock so
    /// events follow the order of the writes.
    /// </summary>
    private PresetWriteResult Changed(StoredPreset? preset, string? clientId)
    {
        _state.PublishExternal("presetCatalogChanged", new PresetCatalogChangedPayload { PresetId = preset?.Id, ClientId = clientId });
        return new PresetWriteResult
        {
            Status = PresetWriteStatus.Done,
            PresetId = preset?.Id,
            Preset = preset == null ? null : Clone(preset)
        };
    }

    /// <summary>
    /// Writes one preset change to the catalog, when the server has a library. A write that throws, as when another
    /// write holds the catalog past its busy timeout, or that changes no row, as when the catalog lacks a preset the
    /// server holds after a failed write it logged, is not saved: last.log gets a warning, and the caller changes nothing
    /// and publishes nothing. Null when the change was saved.
    /// </summary>
    private PresetWriteResult? WritePresetChange(string change, Func<LibraryCatalogSession, bool> write)
    {
        if (_catalog is not { HasLibrary: true })
        {
            return null;
        }

        string reason;
        try
        {
            if (write(_catalog.Session))
            {
                return null;
            }

            reason = "the catalog's presets differ from the server's.";
        }
        catch (Exception ex)
        {
            reason = ex.Message;
        }

        _serverLog?.Append("warn", $"Preset {change} was not saved: {reason}");
        return PresetRefused(PresetWriteStatus.NotSaved, LibraryCatalogHost.WriteFailed);
    }

    /// <summary>
    /// Changes each filter preset that <paramref name="revise"/> changes, in one catalog write, keeping its id. A failed
    /// write gets a last.log warning naming <paramref name="change"/>, and the presets still change.
    /// </summary>
    private bool ReviseFilters(string change, Func<JsonObject, bool> revise)
    {
        lock (_lock)
        {
            var revised = new List<(StoredPreset Preset, JsonElement Filter)>();
            foreach (var preset in _presets.Where(preset => preset.Kind == LibraryPresetKind.Filter))
            {
                if (FilterTagRevision.Revise(preset.Content.GetRawText(), revise) is { } root)
                {
                    revised.Add((preset, JsonSerializer.SerializeToElement(root)));
                }
            }

            if (revised.Count == 0)
            {
                return false;
            }

            try
            {
                if (_catalog is { HasLibrary: true })
                {
                    var session = _catalog.Session;
                    session.RunInTransaction(() =>
                    {
                        foreach (var (preset, filter) in revised)
                        {
                            session.UpdatePresetContent(preset.Id, filter.GetRawText());
                        }
                    });
                }
            }
            catch (Exception ex)
            {
                _serverLog?.Append("warn", $"Preset filters changed by a {change} were not saved: {ex.Message}");
            }

            foreach (var (preset, filter) in revised)
            {
                preset.Content = filter;
            }

            return true;
        }
    }
}

/// <summary>A preset as the server holds it: its own id, kept across renames, its kind, its name, and what it holds, as posted.</summary>
public sealed class StoredPreset
{
    public string Id { get; set; } = string.Empty;
    public LibraryPresetKind Kind { get; set; }
    public string Name { get; set; } = string.Empty;

    /// <summary>A filter preset's filter state, or a settings or randomization preset's values.</summary>
    public JsonElement Content { get; set; }
}

public enum PresetWriteStatus
{
    Done,
    NotFound,
    NameMissing,
    NameTaken,
    ContentNotValid,
    DefaultFilter,
    FilterTaken,
    OrderMismatch,
    NotSaved
}

/// <summary>A preset write's outcome: the preset written, or why it was refused.</summary>
public sealed class PresetWriteResult
{
    public PresetWriteStatus Status { get; init; }

    /// <summary>The preset written, or null for a reorder or a refusal.</summary>
    public string? PresetId { get; init; }

    /// <summary>The preset as written, or as it was before a delete. Null for a reorder or a refusal.</summary>
    public StoredPreset? Preset { get; init; }

    public string? Error { get; init; }
}
