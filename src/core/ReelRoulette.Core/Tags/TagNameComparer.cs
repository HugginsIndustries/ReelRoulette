namespace ReelRoulette.Core.Tags;

/// <summary>
/// Display order for tag and category names on the server, mirrored by the WebUI.
/// </summary>
public sealed class TagNameComparer : IComparer<string>
{
    public static readonly TagNameComparer Instance = new();

    private TagNameComparer()
    {
    }

    public int Compare(string? x, string? y)
    {
        // Fold before comparing codes so '_' and other ASCII punctuation between 'Z' and 'a' sort before letters. The
        // WebUI folds with the same rule, locked to the same fixture, so both sides order names alike.
        var left = x ?? string.Empty;
        var right = y ?? string.Empty;
        var folded = string.CompareOrdinal(TagNameFold.Fold(left), TagNameFold.Fold(right));
        return folded != 0 ? folded : string.CompareOrdinal(left, right);
    }
}
