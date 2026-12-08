using System.Text.Json;
using ReelRoulette.Core.Library;

namespace ReelRoulette.Server.Services;

/// <summary>Reads a metadata write's <c>metadata</c> object into the change it asks for.</summary>
internal static class ItemMetadataEdit
{
    public const string ReleaseDateRefused = "The release date must be a day written YYYY-MM-DD, such as 1977-05-25.";

    /// <summary>
    /// Each field the object names is set, to text, a release date, or null to clear it, and a field it leaves out keeps
    /// its value. A field of the wrong kind, or release date text that isn't a day (see
    /// <see cref="ItemMetadata.TryReadReleaseDate"/>), refuses the whole write.
    /// </summary>
    public static bool TryRead(JsonElement? metadata, out ItemMetadataUpdate? update, out string? error)
    {
        update = null;
        error = null;
        if (metadata is not { ValueKind: JsonValueKind.Object } edit)
        {
            error = "metadata must be an object";
            return false;
        }

        var fields = ItemMetadataFields.None;
        string? title = null;
        if (edit.TryGetProperty("title", out var titleProperty))
        {
            if (titleProperty.ValueKind is not (JsonValueKind.String or JsonValueKind.Null))
            {
                error = "metadata.title must be text or null";
                return false;
            }

            title = titleProperty.ValueKind == JsonValueKind.String ? titleProperty.GetString() : null;
            fields |= ItemMetadataFields.Title;
        }

        DateOnly? releaseDate = null;
        if (edit.TryGetProperty("releaseDate", out var releaseDateProperty))
        {
            var text = releaseDateProperty.ValueKind == JsonValueKind.String ? releaseDateProperty.GetString() : null;
            if (releaseDateProperty.ValueKind is not (JsonValueKind.String or JsonValueKind.Null) || !ItemMetadata.TryReadReleaseDate(text, out releaseDate))
            {
                error = ReleaseDateRefused;
                return false;
            }

            fields |= ItemMetadataFields.ReleaseDate;
        }

        update = new ItemMetadataUpdate(fields, new ItemMetadata
        {
            Title = title,
            ReleaseDate = releaseDate
        });
        return true;
    }
}
