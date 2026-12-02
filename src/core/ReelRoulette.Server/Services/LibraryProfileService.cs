using System.Text.Json;
using System.Text.Json.Nodes;
using ReelRoulette.Core.Library;
using ReelRoulette.Server.Contracts;

namespace ReelRoulette.Server.Services;

/// <summary>
/// The library's profiles, kept in the catalog and read from it on every call: lists and writes them, the visibility of
/// tags, categories, and presets, and what each profile keeps for its devices, and resolves a request's profile to what
/// it shows. Each write to a profile or to visibility, and each tag, category, or preset write that changes what a
/// profile hides, publishes <c>profilesChanged</c> with every profile, within one lock, so events follow the order of
/// the writes. A write to what a profile keeps, its settings, randomization options, and current filter, publishes
/// nothing: a page reads those only when it loads and when it switches profile.
/// </summary>
public sealed class LibraryProfileService
{
    /// <summary>The reason for a 404 about a profile the library doesn't have, as after another device deleted it.</summary>
    internal const string ProfileGone = "That profile no longer exists.";

    private readonly LibraryCatalogHost _catalog;
    private readonly ServerStateService _state;
    private readonly ServerLogService? _serverLog;
    private readonly object _writeLock = new();
    private readonly HashSet<string> _loggedUnknownIds = new(StringComparer.Ordinal);

    public LibraryProfileService(LibraryCatalogHost catalog, ServerStateService state, ServerLogService? serverLog = null)
    {
        _catalog = catalog;
        _state = state;
        _serverLog = serverLog;
    }

    /// <summary>Every profile, in the order they were added, so the default profile comes first.</summary>
    public IReadOnlyList<ProfileResponse> GetProfiles()
    {
        return _catalog.Session.ReadProfiles().Select(Map).ToList();
    }

    /// <summary>Every profile, as <see cref="GetProfiles"/> gives them, and what a profile added later would hide.</summary>
    public ProfileListResponse GetProfileList()
    {
        var hidden = _catalog.Session.ReadHiddenInNewProfiles();
        return new ProfileListResponse
        {
            Profiles = [.. GetProfiles()],
            NewProfiles = new NewProfilesResponse
            {
                HiddenTags = [.. hidden.TagNames],
                HiddenCategoryIds = [.. hidden.CategoryIds],
                HiddenPresetIds = [.. hidden.PresetIds]
            }
        };
    }

    /// <summary>
    /// Forgets which unknown profile ids <c>last.log</c> named, after an import replaced the catalog, so an id the new
    /// catalog lacks is named once again.
    /// </summary>
    internal void ForgetUnknownIds()
    {
        lock (_loggedUnknownIds)
        {
            _loggedUnknownIds.Clear();
        }
    }

    /// <summary>
    /// What a request's profile shows: its sources, or every source for a profile that follows all sources, and the tags
    /// and categories it hides. A request that names no profile sees everything, as the default profile does. An id the
    /// catalog doesn't have, such as a profile another device deleted, is read as the default profile, and
    /// <c>last.log</c> gets one line the first time each such id comes.
    /// </summary>
    public LibraryProfileView ResolveView(string? profileId)
    {
        if (string.IsNullOrWhiteSpace(profileId))
        {
            return LibraryProfileView.Everything;
        }

        var profile = _catalog.Session.ReadProfile(profileId);
        if (profile == null)
        {
            bool first;
            lock (_loggedUnknownIds)
            {
                first = _loggedUnknownIds.Add(profileId);
            }

            if (first)
            {
                _serverLog?.Append(ServerLogLevel.Info, $"Profile id={profileId} is not in the library; using the default profile.");
            }

            return LibraryProfileView.Everything;
        }

        return LibraryProfileView.Of(profile);
    }

    /// <summary>
    /// Adds a profile after every other one, with a new id and the default profile's default filter, hiding what
    /// <paramref name="hidden"/> names and, for a kind it leaves null, what new profiles hide. It is refused for an
    /// empty name or another profile's, ignoring case, and for a color that isn't <c>#rrggbb</c>.
    /// </summary>
    public ProfileWriteResult CreateProfile(
        string? name,
        string? color,
        bool followsAllSources,
        IReadOnlyList<string>? sourceIds,
        string? clientId,
        ProfileHiddenLists? hidden = null)
    {
        var trimmed = name?.Trim() ?? string.Empty;
        lock (_writeLock)
        {
            var profiles = _catalog.Session.ReadProfiles();
            var storedColor = NormalizeColor(color);
            var refused = RefuseName(profiles, trimmed, exceptId: null) ?? (storedColor == null ? ColorNotValid() : null);
            if (refused != null)
            {
                return refused;
            }

            var profile = new LibraryCatalogProfile
            {
                Id = Guid.NewGuid().ToString(),
                Name = trimmed,
                Color = storedColor!,
                FollowsAllSources = followsAllSources,
                SourceIds = followsAllSources ? [] : ChosenSources(sourceIds),
                DefaultFilterJson = profiles.FirstOrDefault(IsDefault)?.DefaultFilterJson,
                Hidden = Hiding(hidden, _catalog.Session.ReadHiddenInNewProfiles())
            };
            var unsaved = WriteProfileChange($"create of {profile.Id}", session =>
            {
                session.CreateProfile(profile);
                return true;
            });
            return unsaved ?? Changed(profile, clientId);
        }
    }

    /// <summary>
    /// Changes what <paramref name="update"/> names of a profile, keeping the rest. It is refused, as for a new profile,
    /// for an empty name or another profile's and for a color that isn't <c>#rrggbb</c>, for a default filter that isn't
    /// an object, and for a chosen list of sources or anything hidden on the default profile.
    /// </summary>
    public ProfileWriteResult UpdateProfile(string? id, ProfileUpdate update, string? clientId)
    {
        ArgumentNullException.ThrowIfNull(update);
        lock (_writeLock)
        {
            var profiles = _catalog.Session.ReadProfiles();
            var stored = profiles.FirstOrDefault(profile => profile.Id == id);
            if (stored == null)
            {
                return ProfileNotFound();
            }

            var name = update.Name?.Trim() ?? stored.Name;
            var color = update.Color == null ? stored.Color : NormalizeColor(update.Color);
            var refused = RefuseName(profiles, name, stored.Id) ?? (color == null ? ColorNotValid() : null);
            if (refused != null)
            {
                return refused;
            }

            if (update.FollowsAllSources == false && IsDefault(stored))
            {
                return ProfileRefused(ProfileWriteStatus.DefaultProfile, "The default profile always shows every source.");
            }

            if (update.Hidden is { HidesAny: true } && IsDefault(stored))
            {
                return ProfileRefused(ProfileWriteStatus.DefaultProfile, "The default profile always shows every tag, category, and preset.");
            }

            var defaultFilter = stored.DefaultFilterJson;
            if (update.DefaultFilter is { ValueKind: not (JsonValueKind.Undefined or JsonValueKind.Null) } filter)
            {
                if (filter.ValueKind != JsonValueKind.Object)
                {
                    return ProfileRefused(ProfileWriteStatus.FilterNotValid, "The default filter isn't a filter the server can read.");
                }

                defaultFilter = filter.GetRawText();
            }

            var followsAll = update.FollowsAllSources ?? stored.FollowsAllSources;
            var profile = new LibraryCatalogProfile
            {
                Id = stored.Id,
                Name = name,
                Color = color!,
                FollowsAllSources = followsAll,
                SourceIds = followsAll ? [] : update.SourceIds == null ? stored.SourceIds : ChosenSources(update.SourceIds),
                DefaultFilterJson = defaultFilter,
                Hidden = IsDefault(stored) ? LibraryCatalogHidden.Nothing : Hiding(update.Hidden, stored.Hidden)
            };
            var unsaved = WriteProfileChange($"update of {profile.Id}", session => session.UpdateProfile(profile));
            return unsaved ?? Changed(profile, clientId);
        }
    }

    /// <summary>Deletes a profile with all it keeps. The default profile can't be deleted.</summary>
    public ProfileWriteResult DeleteProfile(string? id, string? clientId)
    {
        lock (_writeLock)
        {
            var stored = _catalog.Session.ReadProfiles().FirstOrDefault(profile => profile.Id == id);
            if (stored == null)
            {
                return ProfileNotFound();
            }

            if (IsDefault(stored))
            {
                return ProfileRefused(ProfileWriteStatus.DefaultProfile, "The default profile can't be deleted.");
            }

            var unsaved = WriteProfileChange($"delete of {stored.Id}", session => session.DeleteProfile(stored.Id));
            return unsaved ?? Changed(stored, clientId);
        }
    }

    /// <summary>
    /// Makes every one of <paramref name="changes"/> in one write and publishes once, skipping a tag, category, or
    /// preset the catalog doesn't have. It is refused, as its first change, when the catalog has none of them.
    /// </summary>
    public ProfileWriteResult SetVisibility(IReadOnlyList<VisibilityWrite> changes, string? clientId)
    {
        lock (_writeLock)
        {
            var session = _catalog.Session;
            var anyFound = false;
            try
            {
                session.RunInTransaction(() =>
                {
                    foreach (var change in changes)
                    {
                        anyFound |= session.SetVisibility(change.Kind, change.Id, change.ShowsInNewProfiles, change.ProfileIds);
                    }
                });
            }
            catch (Exception ex)
            {
                var described = string.Join(", ", changes.Select(change => $"{change.Kind.ToString().ToLowerInvariant()} {change.Id}"));
                _serverLog?.Append(ServerLogLevel.Warn, $"Visibility of {described} was not saved: {ex.Message}");
                return ProfileRefused(ProfileWriteStatus.NotSaved, LibraryCatalogHost.WriteFailed);
            }

            if (!anyFound)
            {
                return VisibilityTargetMissing(changes[0].Kind);
            }

            PublishProfiles(clientId);
            return new ProfileWriteResult { Status = ProfileWriteStatus.Done };
        }
    }

    /// <summary>What a profile keeps for its devices, or null when the library doesn't have the profile.</summary>
    public LibraryProfileState? ReadState(string? id) => string.IsNullOrWhiteSpace(id) ? null : _catalog.Session.ReadProfileState(id);

    /// <summary>
    /// Changes the values <paramref name="changes"/> names of a profile's settings or randomization options, keeping the
    /// rest and the preset they came from. It is refused for changes that aren't an object.
    /// </summary>
    public ProfileWriteResult SaveValues(string? id, LibraryPresetKind kind, JsonElement? changes) =>
        changes is { ValueKind: JsonValueKind.Object } values
            ? WriteState(id, $"{kind.Name()} change", session => session.MergeProfileValues(id!, kind, JsonObject.Create(values)!))
            : ValuesNotValid();

    /// <summary>
    /// Replaces every one of a profile's settings or randomization options, as after a page loads a preset, and
    /// remembers <paramref name="presetId"/> as the preset they came from, or null for Default, whether or not the
    /// library still has it. It is refused for values that aren't an object.
    /// </summary>
    public ProfileWriteResult ReplaceValues(string? id, LibraryPresetKind kind, JsonElement? values, string? presetId) =>
        values is { ValueKind: JsonValueKind.Object } replacement
            ? WriteState(id, $"{kind.Name()} replacement", session => session.ReplaceProfileValues(id!, kind, replacement.GetRawText(), presetId))
            : ValuesNotValid();

    private static ProfileWriteResult ValuesNotValid() =>
        ProfileRefused(ProfileWriteStatus.ValuesNotValid, "The changes aren't ones the server can read.");

    /// <summary>
    /// Keeps a profile's current filter, with the preset it came from and whether it is that preset's own, which is then
    /// kept as the preset has it now, or for null its default filter, as it is whenever it is read. It is refused for a
    /// filter whose state isn't an object.
    /// </summary>
    public ProfileWriteResult SaveFilter(string? id, ProfileFilter? filter)
    {
        if (filter is { FilterState: not { ValueKind: JsonValueKind.Object } })
        {
            return ProfileRefused(ProfileWriteStatus.FilterNotValid, "The filter isn't one the server can read.");
        }

        var kept = filter == null ? null : new LibraryProfileFilter(filter.FilterState!.Value.GetRawText(), filter.PresetId, filter.Unchanged);
        return WriteState(id, "filter", session => session.SetProfileFilter(id!, kept));
    }

    /// <summary>
    /// Writes one change to what a profile keeps, publishing nothing. It is refused for a profile the library doesn't
    /// have, as after another device deleted it.
    /// </summary>
    private ProfileWriteResult WriteState(string? id, string change, Func<LibraryCatalogSession, bool> write) =>
        ReadState(id) == null
            ? ProfileNotFound()
            : WriteProfileChange($"{change} in {id}", write) ?? new ProfileWriteResult { Status = ProfileWriteStatus.Done };

    /// <summary>
    /// Runs a tag, category, preset, or source write, such as a rename or a delete, and publishes <c>profilesChanged</c>
    /// once when it changed what a profile, or a profile added later, hides, a profile's chosen sources, as removing a
    /// source does, or a profile's default filter, as <see cref="ReviseFilters"/> run within it changes them. The
    /// write runs within the profile lock, so the event follows the order of the writes.
    /// </summary>
    public T WriteTrackingVisibility<T>(Func<T> write, string? clientId)
    {
        ArgumentNullException.ThrowIfNull(write);
        lock (_writeLock)
        {
            var before = DescribeProfiles();
            var result = write();
            if (!string.Equals(before, DescribeProfiles(), StringComparison.Ordinal))
            {
                PublishProfiles(clientId);
            }

            return result;
        }
    }

    /// <summary>
    /// Gives each profile's default and current filters a tag catalog change's rewrite, <paramref name="revise"/>, as
    /// presets get it, and writes the ones it changed. Run within <see cref="WriteTrackingVisibility"/>, which publishes
    /// a default filter's change; a current filter's publishes nothing, since pages take it from the tag's own event. A
    /// write the catalog doesn't take is logged and leaves the filters as they were.
    /// </summary>
    public void ReviseFilters(string change, Func<JsonObject, bool> revise)
    {
        ArgumentNullException.ThrowIfNull(revise);
        lock (_writeLock)
        {
            var revised = new List<LibraryCatalogProfile>();
            foreach (var profile in _catalog.Session.ReadProfiles())
            {
                if (profile.DefaultFilterJson != null && FilterTagRevision.Revise(profile.DefaultFilterJson, revise) is { } root)
                {
                    revised.Add(new LibraryCatalogProfile
                    {
                        Id = profile.Id,
                        Name = profile.Name,
                        Color = profile.Color,
                        FollowsAllSources = profile.FollowsAllSources,
                        SourceIds = profile.SourceIds,
                        DefaultFilterJson = root.ToJsonString(),
                        Hidden = profile.Hidden
                    });
                }
            }

            _ = WriteProfileChange($"{change} in filters", session =>
            {
                session.RunInTransaction(() =>
                {
                    revised.ForEach(profile => session.UpdateProfile(profile));
                    session.ReviseProfileFilters(filter => FilterTagRevision.Revise(filter, revise)?.ToJsonString());
                });
                return true;
            });
        }
    }

    /// <summary>
    /// What every profile, and a profile added later, hides, each profile's chosen sources, and its default filter, as
    /// text that differs whenever any of it does.
    /// </summary>
    private string DescribeProfiles()
    {
        var profiles = _catalog.Session.ReadProfiles()
            .Select(profile => new { Owner = profile.Id, profile.Hidden.TagNames, profile.Hidden.CategoryIds, profile.Hidden.PresetIds, profile.SourceIds, profile.DefaultFilterJson });
        var hiddenInNew = _catalog.Session.ReadHiddenInNewProfiles();
        return JsonSerializer.Serialize(new { profiles, hiddenInNew.TagNames, hiddenInNew.CategoryIds, hiddenInNew.PresetIds });
    }

    /// <summary>
    /// What a written profile hides: each kind <paramref name="hidden"/> names, and for each it leaves null,
    /// <paramref name="kept"/>, which is what the profile hid before or, for a new profile, what new profiles hide.
    /// </summary>
    private static LibraryCatalogHidden Hiding(ProfileHiddenLists? hidden, LibraryCatalogHidden kept)
    {
        return new LibraryCatalogHidden
        {
            TagNames = NamedOnce(hidden?.TagNames) ?? kept.TagNames,
            CategoryIds = NamedOnce(hidden?.CategoryIds) ?? kept.CategoryIds,
            PresetIds = NamedOnce(hidden?.PresetIds) ?? kept.PresetIds
        };
    }

    private static ProfileWriteResult VisibilityTargetMissing(LibraryCatalogVisibilityKind kind) => ProfileRefused(
        ProfileWriteStatus.NotFound,
        kind switch
        {
            LibraryCatalogVisibilityKind.Tag => "That tag no longer exists.",
            LibraryCatalogVisibilityKind.Category => "That category no longer exists.",
            _ => LibraryPresetService.PresetGone
        });

    private static bool IsDefault(LibraryCatalogProfile profile) =>
        string.Equals(profile.Id, LibraryCatalogStore.DefaultProfileId, StringComparison.Ordinal);

    private static ProfileResponse Map(LibraryCatalogProfile profile)
    {
        return new ProfileResponse
        {
            Id = profile.Id,
            Name = profile.Name,
            Color = profile.Color,
            IsDefault = IsDefault(profile),
            FollowsAllSources = profile.FollowsAllSources,
            SourceIds = [.. profile.SourceIds],
            DefaultFilter = profile.DefaultFilterJson == null ? null : ParseDefaultFilter(profile.DefaultFilterJson),
            HiddenTags = [.. profile.Hidden.TagNames],
            HiddenCategoryIds = [.. profile.Hidden.CategoryIds],
            HiddenPresetIds = [.. profile.Hidden.PresetIds]
        };
    }

    private static JsonElement? ParseDefaultFilter(string json)
    {
        try
        {
            using var document = JsonDocument.Parse(json);
            return document.RootElement.Clone();
        }
        catch (JsonException)
        {
            return null;
        }
    }

    /// <summary>The chosen sources a request names, each once, blanks left out.</summary>
    private static List<string> ChosenSources(IReadOnlyList<string>? sourceIds)
    {
        return NamedOnce(sourceIds) ?? [];
    }

    /// <summary>The ids or names a request lists, each once, blanks left out, or null when it lists none.</summary>
    private static List<string>? NamedOnce(IReadOnlyList<string>? values)
    {
        return values?
            .Where(value => !string.IsNullOrWhiteSpace(value))
            .Distinct(StringComparer.Ordinal)
            .ToList();
    }

    /// <summary>The color as <c>#rrggbb</c> in lower case, or null when it isn't one.</summary>
    private static string? NormalizeColor(string? color)
    {
        var value = color?.Trim() ?? string.Empty;
        return value.Length == 7 && value[0] == '#' && value.Skip(1).All(char.IsAsciiHexDigit)
            ? value.ToLowerInvariant()
            : null;
    }

    /// <summary>Why a profile can't take <paramref name="name"/>: it is empty, or another profile's, ignoring case.</summary>
    private static ProfileWriteResult? RefuseName(IReadOnlyList<LibraryCatalogProfile> profiles, string name, string? exceptId)
    {
        if (name.Length == 0)
        {
            return ProfileRefused(ProfileWriteStatus.NameMissing, "A profile needs a name.");
        }

        var holder = profiles.FirstOrDefault(profile =>
            profile.Id != exceptId && string.Equals(profile.Name, name, StringComparison.OrdinalIgnoreCase));
        return holder == null ? null : ProfileRefused(ProfileWriteStatus.NameTaken, $"Another profile is named \"{holder.Name}\".");
    }

    private static ProfileWriteResult ColorNotValid() =>
        ProfileRefused(ProfileWriteStatus.ColorNotValid, "A profile's color must be a hex color, such as #ef7f22.");

    private static ProfileWriteResult ProfileNotFound() => ProfileRefused(ProfileWriteStatus.NotFound, ProfileGone);

    private static ProfileWriteResult ProfileRefused(ProfileWriteStatus status, string error) => new() { Status = status, Error = error };

    /// <summary>
    /// Writes one profile change to the catalog. A write that throws, as when another write holds the catalog past its
    /// busy timeout, or that changes no row, as when another request deleted the profile meanwhile, is not saved:
    /// last.log gets a warning, and the caller publishes nothing. Null when the change was saved.
    /// </summary>
    private ProfileWriteResult? WriteProfileChange(string change, Func<LibraryCatalogSession, bool> write)
    {
        string reason;
        try
        {
            if (write(_catalog.Session))
            {
                return null;
            }

            reason = "the profile is no longer in the library.";
        }
        catch (Exception ex)
        {
            reason = ex.Message;
        }

        _serverLog?.Append(ServerLogLevel.Warn, $"Profile {change} was not saved: {reason}");
        return ProfileRefused(ProfileWriteStatus.NotSaved, LibraryCatalogHost.WriteFailed);
    }

    /// <summary>
    /// Publishes every profile after a write to <paramref name="profile"/>, naming the client that made it, and answers
    /// with the profile as the catalog now has it, or as it was before a delete.
    /// </summary>
    private ProfileWriteResult Changed(LibraryCatalogProfile profile, string? clientId)
    {
        PublishProfiles(clientId);
        return new ProfileWriteResult { Status = ProfileWriteStatus.Done, Profile = Map(_catalog.Session.ReadProfile(profile.Id) ?? profile) };
    }

    /// <summary>Publishes every profile and what a profile added later would hide, naming the client whose write changed them.</summary>
    private void PublishProfiles(string? clientId)
    {
        var list = GetProfileList();
        _state.PublishExternal("profilesChanged", new ProfilesChangedPayload { Profiles = list.Profiles, NewProfiles = list.NewProfiles, ClientId = clientId });
    }
}

/// <summary>
/// A visibility to set: whether new profiles show the tag named <paramref name="Id"/>, or the category or preset with
/// that id, and which profiles besides the default show it, <paramref name="ProfileIds"/>; any other profile hides it.
/// </summary>
public sealed record VisibilityWrite(
    LibraryCatalogVisibilityKind Kind,
    string Id,
    bool ShowsInNewProfiles,
    IReadOnlyCollection<string> ProfileIds);

/// <summary>What a profile update changes: each field left null keeps the profile's own.</summary>
public sealed class ProfileUpdate
{
    public string? Name { get; init; }
    public string? Color { get; init; }

    /// <summary>True for all sources, following newly added ones, false for a chosen list.</summary>
    public bool? FollowsAllSources { get; init; }

    /// <summary>The chosen sources, read whenever the profile has a chosen list after the update.</summary>
    public IReadOnlyList<string>? SourceIds { get; init; }

    /// <summary>The profile's new default filter, an object, or null to keep it.</summary>
    public JsonElement? DefaultFilter { get; init; }

    /// <summary>What the profile hides from now on, or null to keep it.</summary>
    public ProfileHiddenLists? Hidden { get; init; }
}

/// <summary>
/// The tags (by name), categories, and presets a profile hides, each by its own visibility. A list left null keeps that
/// kind as it is: for a new profile, as new profiles have it.
/// </summary>
public sealed class ProfileHiddenLists
{
    public IReadOnlyList<string>? TagNames { get; init; }
    public IReadOnlyList<string>? CategoryIds { get; init; }
    public IReadOnlyList<string>? PresetIds { get; init; }

    /// <summary>Whether any list names something to hide.</summary>
    public bool HidesAny => TagNames is { Count: > 0 } || CategoryIds is { Count: > 0 } || PresetIds is { Count: > 0 };
}

public enum ProfileWriteStatus
{
    Done,
    NotFound,
    NameMissing,
    NameTaken,
    ColorNotValid,
    FilterNotValid,
    ValuesNotValid,
    DefaultProfile,
    NotSaved
}

/// <summary>A profile write's outcome: the profile written, or why it was refused.</summary>
public sealed class ProfileWriteResult
{
    public ProfileWriteStatus Status { get; init; }

    /// <summary>The profile as written, or as it was before a delete. Null for a refusal.</summary>
    public ProfileResponse? Profile { get; init; }

    public string? Error { get; init; }
}
