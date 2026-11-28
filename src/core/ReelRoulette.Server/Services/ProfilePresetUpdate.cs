using System.Text.Json;
using System.Text.Json.Nodes;
using ReelRoulette.Core.Library;

namespace ReelRoulette.Server.Services;

/// <summary>
/// A preset updated in a profile: the posted filter state, with the stored preset's conditions on what the profile
/// hides kept, decided one tag, category, and source at a time, since the profile showed none of them to change.
/// </summary>
internal static class ProfilePresetUpdate
{
    private const string SelectedTags = "selectedTags";
    private const string ExcludedTags = "excludedTags";
    private const string CategoryModes = "categoryLocalMatchModes";
    private const string Sources = "includedSourceIds";

    /// <summary>
    /// <paramref name="posted"/>, an object, with the stored conditions on each tag the profile hides, itself or through
    /// its category, on each hidden category's match mode, and on each source of the catalog the profile hides. An empty
    /// source list, stored or posted, means every source, and a result that names every source of the catalog is
    /// written as an empty list. Sources are left as posted when the profile hides none.
    /// </summary>
    public static JsonElement KeepHiddenConditions(
        JsonElement posted,
        JsonElement stored,
        LibraryProfileView profile,
        IReadOnlyList<LibraryCatalogTag> catalogTags,
        IReadOnlyList<string> catalogSourceIds)
    {
        var root = (JsonObject)JsonNode.Parse(posted.GetRawText())!;
        var kept = stored.ValueKind == JsonValueKind.Object ? stored : JsonSerializer.SerializeToElement(new { });
        if (profile.HidesTags)
        {
            var hidden = profile.HiddenTagFoldsIn(catalogTags);
            KeepTags(root, posted, kept, SelectedTags, hidden);
            KeepTags(root, posted, kept, ExcludedTags, hidden);
            KeepModes(root, kept, profile.HiddenCategoryIds);
        }

        var hiddenSources = profile.SourceIds == null
            ? []
            : catalogSourceIds.Where(id => !profile.SourceIds.Contains(id, StringComparer.OrdinalIgnoreCase)).ToHashSet(StringComparer.OrdinalIgnoreCase);
        if (hiddenSources.Count > 0)
        {
            KeepSources(root, posted, kept, catalogSourceIds, hiddenSources);
        }

        return JsonSerializer.SerializeToElement(root);
    }

    /// <summary>The posted tags the profile shows, then the stored ones it hides.</summary>
    private static void KeepTags(JsonObject root, JsonElement posted, JsonElement stored, string name, HashSet<string> hiddenFolds)
    {
        bool Hidden(string tag) => hiddenFolds.Contains(LibraryCatalogStore.Fold(tag));
        var tags = LibraryListFilterParser.Strings(posted, name).Where(tag => !Hidden(tag))
            .Concat(LibraryListFilterParser.Strings(stored, name).Where(Hidden))
            .ToList();
        if (tags.Count > 0 || root.ContainsKey(name))
        {
            root[name] = new JsonArray([.. tags.Select(tag => JsonValue.Create(tag))]);
        }
    }

    /// <summary>The posted match modes of the categories the profile shows, then the stored ones of those it hides.</summary>
    private static void KeepModes(JsonObject root, JsonElement stored, IReadOnlySet<string> hiddenCategoryIds)
    {
        var modes = new JsonObject();
        if (root[CategoryModes] is JsonObject postedModes)
        {
            foreach (var (categoryId, mode) in postedModes.Where(pair => !hiddenCategoryIds.Contains(pair.Key.Trim())))
            {
                modes[categoryId] = mode?.DeepClone();
            }
        }

        if (stored.TryGetProperty(CategoryModes, out var storedModes) && storedModes.ValueKind == JsonValueKind.Object)
        {
            foreach (var pair in storedModes.EnumerateObject().Where(pair => hiddenCategoryIds.Contains(pair.Name.Trim())))
            {
                modes[pair.Name] = JsonNode.Parse(pair.Value.GetRawText());
            }
        }

        if (modes.Count > 0 || root.ContainsKey(CategoryModes))
        {
            root[CategoryModes] = modes;
        }
    }

    /// <summary>Each source of the catalog as the stored list has it when the profile hides it, and as posted otherwise.</summary>
    private static void KeepSources(
        JsonObject root,
        JsonElement posted,
        JsonElement stored,
        IReadOnlyList<string> catalogSourceIds,
        HashSet<string> hiddenSources)
    {
        var postedSources = LibraryListFilterParser.Strings(posted, Sources);
        var storedSources = LibraryListFilterParser.Strings(stored, Sources);
        static bool Includes(List<string> list, string sourceId) =>
            list.Count == 0 || list.Contains(sourceId, StringComparer.OrdinalIgnoreCase);
        var included = catalogSourceIds
            .Where(sourceId => Includes(hiddenSources.Contains(sourceId) ? storedSources : postedSources, sourceId))
            .ToList();
        root[Sources] = new JsonArray(included.Count == catalogSourceIds.Count ? [] : [.. included.Select(id => JsonValue.Create(id))]);
    }
}
