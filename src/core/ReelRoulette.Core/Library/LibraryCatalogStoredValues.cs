using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Data.Sqlite;
using ReelRoulette.Core.Tags;

namespace ReelRoulette.Core.Library;

/// <summary>
/// The filters, randomization settings, and settings the catalog keeps as JSON, in filter, randomization, and Settings
/// presets and in each profile's default filter, current filter, randomization settings, and settings, and the rewrites
/// a tag or category write or an upgrade step makes to them in its own transaction. A stored value that isn't a JSON
/// object is left as it is.
/// </summary>
internal static class LibraryCatalogStoredValues
{
    /// <summary>A stored filter's included tags, by tag id.</summary>
    public const string IncludedTagIds = "includedTagIds";

    /// <summary>A stored filter's excluded tags, by tag id.</summary>
    public const string ExcludedTagIds = "excludedTagIds";

    /// <summary>A stored filter's match modes, by category id.</summary>
    public const string CategoryLocalMatchModes = "categoryLocalMatchModes";

    /// <summary>A stored randomization setting's categories whose tags count under tag spread by category.</summary>
    public const string SpreadCategoryIds = "spreadCategoryIds";

    /// <summary>A rewritten value's text as it was stored, unescaped, so its other values keep their text.</summary>
    private static readonly JsonSerializerOptions StoredText = new() { Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping };

    /// <summary>
    /// Gives every stored filter <paramref name="reviseFilter"/>, every stored randomization setting
    /// <paramref name="reviseRandomization"/>, and every stored settings <paramref name="reviseSettings"/>, each returning
    /// whether it changed the object, and writes each value that changed. True when any did.
    /// </summary>
    public static bool Revise(
        SqliteConnection connection,
        SqliteTransaction transaction,
        Func<JsonObject, bool>? reviseFilter,
        Func<JsonObject, bool>? reviseRandomization,
        Func<JsonObject, bool>? reviseSettings = null)
    {
        var presets = new List<(long Position, string Kind, string Content)>();
        using (var read = connection.CreateCommand())
        {
            read.Transaction = transaction;
            read.CommandText = "SELECT position, kind, content FROM presets;";
            using var reader = read.ExecuteReader();
            while (reader.Read())
            {
                presets.Add((reader.GetInt64(0), reader.GetString(1), reader.GetString(2)));
            }
        }

        var changed = false;
        foreach (var (position, kind, content) in presets)
        {
            var revise = kind switch
            {
                "filter" => reviseFilter,
                "randomization" => reviseRandomization,
                "settings" => reviseSettings,
                _ => null
            };
            if (Revised(content, revise) is { } json)
            {
                LibraryCatalogStore.Execute(
                    connection,
                    transaction,
                    "UPDATE presets SET content = $content WHERE position = $position;",
                    ("$content", json),
                    ("$position", position));
                changed = true;
            }
        }

        var profiles = new List<(string Id, string? DefaultFilter, string? CurrentFilter, string Randomization, string Settings)>();
        using (var read = connection.CreateCommand())
        {
            read.Transaction = transaction;
            read.CommandText = "SELECT id, default_filter, current_filter, randomization, settings FROM profiles;";
            using var reader = read.ExecuteReader();
            while (reader.Read())
            {
                profiles.Add((
                    reader.GetString(0),
                    reader.IsDBNull(1) ? null : reader.GetString(1),
                    reader.IsDBNull(2) ? null : reader.GetString(2),
                    reader.GetString(3),
                    reader.GetString(4)));
            }
        }

        foreach (var profile in profiles)
        {
            changed |= WriteRevised(connection, transaction, profile.Id, "default_filter", profile.DefaultFilter, reviseFilter);
            changed |= WriteRevised(connection, transaction, profile.Id, "current_filter", profile.CurrentFilter, reviseFilter);
            changed |= WriteRevised(connection, transaction, profile.Id, "randomization", profile.Randomization, reviseRandomization);
            changed |= WriteRevised(connection, transaction, profile.Id, "settings", profile.Settings, reviseSettings);
        }

        return changed;
    }

    /// <summary>A filter revision that removes the tag from the included and excluded tags.</summary>
    public static Func<JsonObject, bool> RemovingTag(string tagId) =>
        filter => RemoveFrom(filter, IncludedTagIds, tagId) | RemoveFrom(filter, ExcludedTagIds, tagId);

    /// <summary>
    /// A filter revision that puts <paramref name="intoId"/> in place of <paramref name="fromId"/> in the included and
    /// excluded tags, each holding the tag once, where the first of the two was.
    /// </summary>
    public static Func<JsonObject, bool> ReplacingTag(string fromId, string intoId) =>
        filter => ReplaceIn(filter, IncludedTagIds, fromId, intoId) | ReplaceIn(filter, ExcludedTagIds, fromId, intoId);

    /// <summary>A filter revision that removes the category's match mode, its id compared ignoring case, as the catalog compares it.</summary>
    public static Func<JsonObject, bool> RemovingCategory(string categoryId) =>
        filter => filter[CategoryLocalMatchModes] is JsonObject modes &&
            RemoveKeys(modes, key => string.Equals(key.Trim(), categoryId, StringComparison.OrdinalIgnoreCase));

    /// <summary>A randomization revision that removes the category from the categories tag spread counts.</summary>
    public static Func<JsonObject, bool> RemovingSpreadCategory(string categoryId) =>
        values => values[SpreadCategoryIds] is JsonArray ids &&
            ids.RemoveAll(id => Text(id) is { } text && string.Equals(text.Trim(), categoryId, StringComparison.OrdinalIgnoreCase)) > 0;

    /// <summary>
    /// The 13 to 14 step's filter revision: the included and excluded tags' names, <c>selectedTags</c> and
    /// <c>excludedTags</c>, become the ids of the tags of their folds, <paramref name="idByFold"/>, under
    /// <see cref="IncludedTagIds"/> and <see cref="ExcludedTagIds"/>, each once, a name that's no tag dropped; and the
    /// match modes of categories the catalog lacks go.
    /// </summary>
    public static Func<JsonObject, bool> NamingTagsById(
        IReadOnlyDictionary<string, string> idByFold,
        IReadOnlySet<string> categoryIds) =>
        filter => MoveNamesToIds(filter, "selectedTags", IncludedTagIds, idByFold) |
            MoveNamesToIds(filter, "excludedTags", ExcludedTagIds, idByFold) |
            (filter[CategoryLocalMatchModes] is JsonObject modes && RemoveKeys(modes, key => !categoryIds.Contains(key.Trim())));

    /// <summary>The 13 to 14 step's randomization revision: the categories the catalog lacks leave tag spread's.</summary>
    public static Func<JsonObject, bool> KeepingSpreadCategories(IReadOnlySet<string> categoryIds) =>
        values => values[SpreadCategoryIds] is JsonArray ids &&
            ids.RemoveAll(id => Text(id) is not { } text || !categoryIds.Contains(text.Trim())) > 0;

    /// <summary>
    /// A revision that moves the value under <paramref name="fromKey"/> to <paramref name="toKey"/>, keeping it as it was
    /// stored, such as a JSON boolean, as the 14 to 15 step renames a setting.
    /// </summary>
    public static Func<JsonObject, bool> RenamingKey(string fromKey, string toKey) =>
        values =>
        {
            if (!values.TryGetPropertyValue(fromKey, out var value))
            {
                return false;
            }

            values.Remove(fromKey);
            values[toKey] = value;
            return true;
        };

    private static bool WriteRevised(
        SqliteConnection connection,
        SqliteTransaction transaction,
        string profileId,
        string column,
        string? json,
        Func<JsonObject, bool>? revise)
    {
        if (Revised(json, revise) is not { } revised)
        {
            return false;
        }

        LibraryCatalogStore.Execute(
            connection,
            transaction,
            $"UPDATE profiles SET {column} = $value WHERE id = $id;",
            ("$value", revised),
            ("$id", profileId));
        return true;
    }

    /// <summary>The stored value as <paramref name="revise"/> changed it, or null when it didn't or the value isn't an object.</summary>
    private static string? Revised(string? json, Func<JsonObject, bool>? revise)
    {
        if (revise == null || string.IsNullOrWhiteSpace(json))
        {
            return null;
        }

        JsonObject root;
        try
        {
            if (JsonNode.Parse(json) is not JsonObject parsed)
            {
                return null;
            }

            root = parsed;
        }
        catch (JsonException)
        {
            return null;
        }

        return revise(root) ? root.ToJsonString(StoredText) : null;
    }

    private static bool MoveNamesToIds(JsonObject filter, string namesKey, string idsKey, IReadOnlyDictionary<string, string> idByFold)
    {
        if (!filter.ContainsKey(namesKey))
        {
            return false;
        }

        var ids = new List<string>();
        if (filter[namesKey] is JsonArray names)
        {
            foreach (var name in names)
            {
                if (Text(name) is { } text &&
                    idByFold.TryGetValue(TagNameFold.Fold(text), out var id) &&
                    !ids.Contains(id, StringComparer.Ordinal))
                {
                    ids.Add(id);
                }
            }
        }

        filter.Remove(namesKey);
        filter[idsKey] = new JsonArray([.. ids.Select(id => JsonValue.Create(id))]);
        return true;
    }

    private static bool RemoveFrom(JsonObject filter, string key, string tagId) =>
        filter[key] is JsonArray ids && ids.RemoveAll(id => Text(id) == tagId) > 0;

    private static bool ReplaceIn(JsonObject filter, string key, string fromId, string intoId)
    {
        if (filter[key] is not JsonArray ids || !ids.Any(id => Text(id) == fromId))
        {
            return false;
        }

        bool EitherTag(JsonNode? id) => Text(id) is { } text && (text == fromId || text == intoId);
        var first = ids.TakeWhile(id => !EitherTag(id)).Count();
        ids.RemoveAll(EitherTag);
        ids.Insert(first, intoId);
        return true;
    }

    private static bool RemoveKeys(JsonObject values, Func<string, bool> remove)
    {
        var keys = values.Select(pair => pair.Key).Where(remove).ToList();
        keys.ForEach(key => values.Remove(key));
        return keys.Count > 0;
    }

    private static string? Text(JsonNode? node) =>
        node is JsonValue value && value.TryGetValue<string>(out var text) ? text : null;
}
