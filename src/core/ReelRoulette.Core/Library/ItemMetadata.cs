namespace ReelRoulette.Core.Library;

/// <summary>
/// An item's metadata, kept in the catalog and never written to its file. Each field is null until it is edited, and
/// text is stored trimmed, with blank stored as null. An item without a title shows, sorts, and searches by its file's
/// name.
/// </summary>
public sealed record ItemMetadata
{
    /// <summary>The oldest year an item can have.</summary>
    public const int MinYear = 1;

    /// <summary>The newest year an item can have.</summary>
    public const int MaxYear = 9999;

    public static ItemMetadata None { get; } = new();

    public string? Title { get; init; }
    public int? Year { get; init; }
    public string? Genre { get; init; }

    /// <summary>The creator or artist.</summary>
    public string? Creator { get; init; }

    /// <summary>The album or series.</summary>
    public string? Album { get; init; }

    public string? Comment { get; init; }

    /// <summary>The name the item sorts by: its title, or else its file's name.</summary>
    public static string SortName(string? title, string fileName) => title ?? fileName;

    /// <summary>Text as the catalog stores it: trimmed, and null when blank.</summary>
    public static string? StoredText(string? value) => string.IsNullOrWhiteSpace(value) ? null : value.Trim();

    public static bool IsYear(int year) => year is >= MinYear and <= MaxYear;
}

/// <summary>The metadata fields a change names.</summary>
[Flags]
public enum ItemMetadataFields
{
    None = 0,
    Title = 1,
    Year = 2,
    Genre = 4,
    Creator = 8,
    Album = 16,
    Comment = 32,
    All = Title | Year | Genre | Creator | Album | Comment
}

/// <summary>
/// A change to items' metadata: each field in <see cref="Fields"/> takes its value from <see cref="Values"/>, where
/// null or blank clears it, and every other field keeps its own.
/// </summary>
public sealed record ItemMetadataUpdate(ItemMetadataFields Fields, ItemMetadata Values)
{
    /// <summary>The metadata after this change, with its text stored as the catalog stores it.</summary>
    public ItemMetadata ApplyTo(ItemMetadata current)
    {
        ArgumentNullException.ThrowIfNull(current);
        return new ItemMetadata
        {
            Title = Names(ItemMetadataFields.Title) ? ItemMetadata.StoredText(Values.Title) : current.Title,
            Year = Names(ItemMetadataFields.Year) ? Values.Year : current.Year,
            Genre = Names(ItemMetadataFields.Genre) ? ItemMetadata.StoredText(Values.Genre) : current.Genre,
            Creator = Names(ItemMetadataFields.Creator) ? ItemMetadata.StoredText(Values.Creator) : current.Creator,
            Album = Names(ItemMetadataFields.Album) ? ItemMetadata.StoredText(Values.Album) : current.Album,
            Comment = Names(ItemMetadataFields.Comment) ? ItemMetadata.StoredText(Values.Comment) : current.Comment
        };
    }

    public bool Names(ItemMetadataFields field) => (Fields & field) == field;
}
