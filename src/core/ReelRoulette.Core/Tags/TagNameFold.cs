namespace ReelRoulette.Core.Tags;

/// <summary>
/// A tag's name as names are compared: trimmed and lower-cased with <see cref="string.ToLowerInvariant()"/>. Two names
/// are the same name when their folds are equal. The WebUI's <c>tagNameFold</c> (<c>tags/tagNameFold.ts</c>) mirrors it,
/// and both are locked to <c>shared/fixtures/tag-name-fold.json</c>.
/// </summary>
public static class TagNameFold
{
    public static string Fold(string name) => name.Trim().ToLowerInvariant();
}
