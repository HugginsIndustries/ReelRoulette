using ReelRoulette.Core.Filtering;

namespace ReelRoulette.Core.Library;

/// <summary>
/// An item's metadata, kept in the catalog and never written to its file. Each field is null until it is edited, and
/// text is stored trimmed, with blank stored as null. An item without a title shows, sorts, and searches by its file's
/// name. A release date is a whole day, stored and sent as YYYY-MM-DD text (see <see cref="FilterDateRange.DayText"/>).
/// </summary>
public sealed record ItemMetadata
{
    public static ItemMetadata None { get; } = new();

    public string? Title { get; init; }
    public DateOnly? ReleaseDate { get; init; }

    /// <summary>The name the item sorts by: its title, or else its file's name.</summary>
    public static string SortName(string? title, string fileName) => title ?? fileName;

    /// <summary>Text as the catalog stores it: trimmed, and null when blank.</summary>
    public static string? StoredText(string? value) => string.IsNullOrWhiteSpace(value) ? null : value.Trim();

    /// <summary>
    /// Reads typed release date text: trimmed, blank or null is none, and anything else must be a day written YYYY-MM-DD
    /// (see <see cref="FilterDateRange.TryParseDay"/>), or it isn't a release date and this returns false. The WebUI
    /// reads it by the same rule, and both are locked to shared/fixtures/release-date-text.json.
    /// </summary>
    public static bool TryReadReleaseDate(string? text, out DateOnly? releaseDate)
    {
        releaseDate = null;
        if (string.IsNullOrWhiteSpace(text))
        {
            return true;
        }

        if (!FilterDateRange.TryParseDay(text.Trim(), out var day))
        {
            return false;
        }

        releaseDate = day;
        return true;
    }
}

/// <summary>The metadata fields a change names.</summary>
[Flags]
public enum ItemMetadataFields
{
    None = 0,
    Title = 1,
    ReleaseDate = 2,
    All = Title | ReleaseDate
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
            ReleaseDate = Names(ItemMetadataFields.ReleaseDate) ? Values.ReleaseDate : current.ReleaseDate
        };
    }

    public bool Names(ItemMetadataFields field) => (Fields & field) == field;
}
