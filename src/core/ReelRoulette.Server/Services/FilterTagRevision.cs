using System.Text.Json.Nodes;

namespace ReelRoulette.Server.Services;

/// <summary>
/// A tag catalog change's rewrite of a stored filter's JSON, which filter presets and each profile's default and
/// current filters take alike: a renamed tag takes its new name in the included and excluded tags, and a deleted tag
/// leaves them.
/// </summary>
internal static class FilterTagRevision
{
    /// <summary>
    /// Parses <paramref name="json"/> as a filter object and runs <paramref name="revise"/> on it, answering the object
    /// when it changed, or null when it didn't or the JSON isn't an object.
    /// </summary>
    public static JsonObject? Revise(string json, Func<JsonObject, bool> revise)
    {
        JsonObject root;
        try
        {
            root = JsonNode.Parse(json) as JsonObject ?? new JsonObject();
        }
        catch
        {
            return null;
        }

        return revise(root) ? root : null;
    }

    /// <summary>Renames the tag, ignoring case, in the included and excluded tags, and says whether it was in either.</summary>
    public static bool RenameTag(JsonObject root, string oldName, string newName) =>
        RenameIn(root, "selectedTags", oldName, newName) | RenameIn(root, "excludedTags", oldName, newName);

    /// <summary>Removes the tag, ignoring case, from the included and excluded tags, and says whether it was in either.</summary>
    public static bool RemoveTag(JsonObject root, string name) =>
        RemoveFrom(root, "selectedTags", name) | RemoveFrom(root, "excludedTags", name);

    private static bool RenameIn(JsonObject root, string arrayName, string oldName, string newName)
    {
        if (root[arrayName] is not JsonArray array)
        {
            return false;
        }

        var changed = false;
        for (var i = 0; i < array.Count; i++)
        {
            // A value that already is the new name changes nothing, as a move to another category renames to the same
            // name; a rename that only changes the case still rewrites.
            var value = array[i]?.GetValue<string>();
            if (!string.Equals(value, oldName, StringComparison.OrdinalIgnoreCase) || string.Equals(value, newName, StringComparison.Ordinal))
            {
                continue;
            }

            array[i] = newName;
            changed = true;
        }

        return changed;
    }

    private static bool RemoveFrom(JsonObject root, string arrayName, string name)
    {
        if (root[arrayName] is not JsonArray array)
        {
            return false;
        }

        var changed = false;
        for (var i = array.Count - 1; i >= 0; i--)
        {
            var value = array[i]?.GetValue<string>();
            if (!string.Equals(value, name, StringComparison.OrdinalIgnoreCase))
            {
                continue;
            }

            array.RemoveAt(i);
            changed = true;
        }

        return changed;
    }
}
