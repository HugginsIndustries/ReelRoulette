using ReelRoulette.Core.Library;

namespace ReelRoulette.Core.Filtering;

/// <summary>
/// A filter as a profile reads it: a filter or preset applied in a profile leaves out its conditions on the tags the
/// profile hides. Locked to shared/fixtures/profile-filter-projection.json.
/// </summary>
public static class ProfileFilterProjection
{
    /// <summary>
    /// The filter without its selected and excluded tags that the profile hides, itself or through their category, and
    /// without the match modes of the categories it hides. A tag the catalog doesn't have stays, and so do the global
    /// match mode and the sources: dropping a hidden source's id would turn a list of only hidden sources into every
    /// source. A profile that hides no tag reads the filter as it is.
    /// </summary>
    public static FilterStateModel Apply(
        FilterStateModel filter,
        IReadOnlyList<LibraryCatalogTag> catalogTags,
        LibraryProfileView? profile)
    {
        ArgumentNullException.ThrowIfNull(filter);
        if (profile is not { HidesTags: true })
        {
            return filter;
        }

        var hidden = profile.HiddenTagFoldsIn(catalogTags);
        var projected = filter.ShallowCopy();
        projected.SelectedTags = filter.SelectedTags.Where(tag => !IsHidden(tag, hidden)).ToList();
        projected.ExcludedTags = filter.ExcludedTags.Where(tag => !IsHidden(tag, hidden)).ToList();
        projected.CategoryLocalMatchModes = filter.CategoryLocalMatchModes?
            .Where(pair => !profile.HiddenCategoryIds.Contains(pair.Key))
            .ToDictionary(pair => pair.Key, pair => pair.Value, StringComparer.OrdinalIgnoreCase);
        return projected;
    }

    private static bool IsHidden(string tag, HashSet<string> hiddenFolds) =>
        !string.IsNullOrWhiteSpace(tag) && hiddenFolds.Contains(LibraryCatalogStore.Fold(tag));
}
