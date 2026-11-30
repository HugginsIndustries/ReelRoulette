namespace ReelRoulette.Core.Library;

/// <summary>
/// What a request's profile shows of the library: its sources, and the tags and categories it hides. Reads keep to its
/// sources outside the filter and leave a filter's conditions on its hidden tags out.
/// </summary>
public sealed class LibraryProfileView
{
    private static readonly IReadOnlySet<string> NoFolds = new HashSet<string>(StringComparer.Ordinal);
    private static readonly IReadOnlySet<string> NoCategories = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

    /// <summary>A view of every source, tag, and category, as the default profile shows.</summary>
    public static LibraryProfileView Everything { get; } = new();

    /// <summary>The profile's id, or the default profile's for <see cref="Everything"/>, whose random picks the request uses.</summary>
    public string ProfileId { get; init; } = LibraryCatalogStore.DefaultProfileId;

    /// <summary>The sources the profile shows, or null when it shows every source.</summary>
    public IReadOnlyCollection<string>? SourceIds { get; init; }

    /// <summary>The folded names of the tags the profile hides by their own visibility.</summary>
    public IReadOnlySet<string> HiddenTagFolds { get; init; } = NoFolds;

    /// <summary>The ids of the categories the profile hides, compared ignoring case, as the catalog compares them.</summary>
    public IReadOnlySet<string> HiddenCategoryIds { get; init; } = NoCategories;

    /// <summary>Whether the profile hides any tag, directly or through its category.</summary>
    public bool HidesTags => HiddenTagFolds.Count > 0 || HiddenCategoryIds.Count > 0;

    /// <summary>The view of a profile: its chosen sources, or every source, and what it hides.</summary>
    public static LibraryProfileView Of(LibraryCatalogProfile profile)
    {
        ArgumentNullException.ThrowIfNull(profile);
        return new LibraryProfileView
        {
            ProfileId = profile.Id,
            SourceIds = profile.FollowsAllSources ? null : profile.SourceIds,
            HiddenTagFolds = profile.Hidden.TagNames.Select(LibraryCatalogStore.Fold).ToHashSet(StringComparer.Ordinal),
            HiddenCategoryIds = profile.Hidden.CategoryIds.ToHashSet(StringComparer.OrdinalIgnoreCase)
        };
    }

    /// <summary>Whether the profile hides the tag of this fold, itself or through the category it is in.</summary>
    public bool HidesTag(string fold, string? categoryId) =>
        HiddenTagFolds.Contains(fold) || (categoryId != null && HiddenCategoryIds.Contains(categoryId));

    /// <summary>
    /// The folds of the tags the profile hides, itself or through their category, which is the category of the first
    /// catalog tag of each fold, as the filter groups tags. A tag the catalog doesn't have is hidden only by its own fold.
    /// </summary>
    public HashSet<string> HiddenTagFoldsIn(IReadOnlyList<LibraryCatalogTag> catalogTags)
    {
        ArgumentNullException.ThrowIfNull(catalogTags);
        var hidden = new HashSet<string>(HiddenTagFolds, StringComparer.Ordinal);
        var seen = new HashSet<string>(StringComparer.Ordinal);
        foreach (var tag in catalogTags)
        {
            if (seen.Add(tag.NameFold) && HiddenCategoryIds.Contains(tag.CategoryId))
            {
                hidden.Add(tag.NameFold);
            }
        }

        return hidden;
    }
}
