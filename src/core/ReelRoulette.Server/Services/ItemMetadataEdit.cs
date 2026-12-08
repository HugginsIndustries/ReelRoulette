using System.Text.Json;
using ReelRoulette.Core.Library;

namespace ReelRoulette.Server.Services;

/// <summary>Reads a metadata write's <c>metadata</c> object into the change it asks for.</summary>
internal static class ItemMetadataEdit
{
    public static readonly string YearRefused =
        $"The year must be a whole number from {ItemMetadata.MinYear} to {ItemMetadata.MaxYear}.";

    private static readonly (string Name, ItemMetadataFields Field)[] TextFields =
    [
        ("title", ItemMetadataFields.Title),
        ("genre", ItemMetadataFields.Genre),
        ("creator", ItemMetadataFields.Creator),
        ("album", ItemMetadataFields.Album),
        ("comment", ItemMetadataFields.Comment)
    ];

    /// <summary>
    /// Each field the object names is set, to text, a year, or null to clear it, and a field it leaves out keeps its
    /// value. A field of the wrong kind, or a year outside the years an item can have, refuses the whole write.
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
        var text = new Dictionary<ItemMetadataFields, string?>();
        foreach (var (name, field) in TextFields)
        {
            if (!edit.TryGetProperty(name, out var property))
            {
                continue;
            }

            if (property.ValueKind is not (JsonValueKind.String or JsonValueKind.Null))
            {
                error = $"metadata.{name} must be text or null";
                return false;
            }

            fields |= field;
            text[field] = property.ValueKind == JsonValueKind.String ? property.GetString() : null;
        }

        int? year = null;
        if (edit.TryGetProperty("year", out var yearProperty))
        {
            if (yearProperty.ValueKind == JsonValueKind.Number && yearProperty.TryGetInt32(out var value) && ItemMetadata.IsYear(value))
            {
                year = value;
            }
            else if (yearProperty.ValueKind != JsonValueKind.Null)
            {
                error = YearRefused;
                return false;
            }

            fields |= ItemMetadataFields.Year;
        }

        update = new ItemMetadataUpdate(fields, new ItemMetadata
        {
            Title = text.GetValueOrDefault(ItemMetadataFields.Title),
            Year = year,
            Genre = text.GetValueOrDefault(ItemMetadataFields.Genre),
            Creator = text.GetValueOrDefault(ItemMetadataFields.Creator),
            Album = text.GetValueOrDefault(ItemMetadataFields.Album),
            Comment = text.GetValueOrDefault(ItemMetadataFields.Comment)
        });
        return true;
    }
}
