using System.Text.Json.Nodes;
using ReelRoulette.Core.Library;

namespace ReelRoulette.Server.Services;

/// <summary>
/// A tag catalog change's rewrite of a stored filter's JSON, which filter presets and each profile's default and
/// current filters take alike: a renamed tag takes its new name in the included and excluded tags, and a deleted tag
/// leaves them. It takes trimmed names and compares entries trimmed and folded, as the catalog does. Its counterpart is
/// the WebUI's retargetTagFilter, and both are locked to shared/fixtures/filter-tag-retarget.json.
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

    /// <summary>
    /// Renames the tag in the included and excluded tags and says whether it changed either. Each that held it keeps one
    /// entry for the new name, where the first entry with either name was. A rename to the same name, as a move to
    /// another category sends, changes nothing, while one that only changes the case rewrites the entry.
    /// </summary>
    public static bool RenameTag(JsonObject root, string oldName, string newName) =>
        RenameIn(root, "selectedTags", oldName, newName) | RenameIn(root, "excludedTags", oldName, newName);

    /// <summary>Removes the tag from the included and excluded tags, and says whether it was in either.</summary>
    public static bool RemoveTag(JsonObject root, string name) =>
        RemoveFrom(root, "selectedTags", name) | RemoveFrom(root, "excludedTags", name);

    private static bool RenameIn(JsonObject root, string arrayName, string oldName, string newName)
    {
        if (oldName == newName ||
            root[arrayName] is not JsonArray array ||
            !array.Any(entry => IsNamed(entry, oldName) && entry!.GetValue<string>() != newName))
        {
            return false;
        }

        bool HasEitherName(JsonNode? entry) => IsNamed(entry, oldName) || IsNamed(entry, newName);
        var first = array.TakeWhile(entry => !HasEitherName(entry)).Count();
        array.RemoveAll(HasEitherName);
        array.Insert(first, newName);
        return true;
    }

    private static bool RemoveFrom(JsonObject root, string arrayName, string name) =>
        root[arrayName] is JsonArray array && array.RemoveAll(entry => IsNamed(entry, name)) > 0;

    private static bool IsNamed(JsonNode? entry, string name) =>
        entry != null && LibraryCatalogStore.Fold(entry.GetValue<string>().Trim()) == LibraryCatalogStore.Fold(name);
}
