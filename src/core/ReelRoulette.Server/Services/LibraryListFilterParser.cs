using System.Globalization;
using System.Text.Json;
using ReelRoulette.Core.Filtering;
using ReelRoulette.Core.Library;

namespace ReelRoulette.Server.Services;

internal static class LibraryListFilterParser
{
    public static bool TryParse(JsonElement? state, out FilterStateModel? filter, out string? error)
    {
        filter = null;
        error = null;
        if (!state.HasValue || state.Value.ValueKind is JsonValueKind.Undefined or JsonValueKind.Null)
        {
            return true;
        }

        if (state.Value.ValueKind != JsonValueKind.Object)
        {
            error = "filterState must be an object";
            return false;
        }

        var element = state.Value;
        var model = new FilterStateModel
        {
            FavoritesMode = FlagMode(element, "favoritesMode") ?? FlagFilterModeValue.Off,
            BlacklistedMode = FlagMode(element, "blacklistedMode") ?? FlagFilterModeValue.Excluded,
            OnlyNeverPlayed = Bool(element, "onlyNeverPlayed", false),
            OnlyKnownDuration = Bool(element, "onlyKnownDuration", false),
            OnlyKnownLoudness = Bool(element, "onlyKnownLoudness", false),
            OnlyBrowserPlayable = Bool(element, "onlyBrowserPlayable", false),
            OnlyUnrated = Bool(element, "onlyUnrated", false),
            MinRatingHalfStars = MinRating(element, "minRating"),
            AddedRange = DateRange(element, "addedRange"),
            CreatedRange = DateRange(element, "createdRange"),
            YearRange = YearRange(element, "yearRange"),
            GlobalMatchMode = NullableBool(element, "globalMatchMode"),
            MinDuration = Duration(element, "minDuration"),
            MaxDuration = Duration(element, "maxDuration")
        };

        if (Enum.TryParse<AudioFilterModeValue>(Token(element, "audioFilter"), ignoreCase: true, out var audio) ||
            TryEnumNumber(Token(element, "audioFilter"), out audio))
        {
            model.AudioFilter = audio;
        }

        if (Enum.TryParse<MediaTypeFilterValue>(Token(element, "mediaTypeFilter"), ignoreCase: true, out var media) ||
            TryEnumNumber(Token(element, "mediaTypeFilter"), out media))
        {
            model.MediaTypeFilter = media;
        }

        model.SelectedTags.AddRange(Strings(element, "selectedTags"));
        model.ExcludedTags.AddRange(Strings(element, "excludedTags"));
        model.IncludedSourceIds.AddRange(Strings(element, "includedSourceIds"));
        var modes = TokenMap(element, "categoryLocalMatchModes");
        if (modes.Count > 0)
        {
            model.CategoryLocalMatchModes = new Dictionary<string, TagMatchModeValue>(StringComparer.OrdinalIgnoreCase);
            foreach (var pair in modes)
            {
                if (Enum.TryParse<TagMatchModeValue>(pair.Value, ignoreCase: true, out var mode) ||
                    TryEnumNumber(pair.Value, out mode))
                {
                    model.CategoryLocalMatchModes[pair.Key] = mode;
                }
            }
        }

        filter = model;
        return true;
    }

    private static bool Bool(JsonElement element, string name, bool defaultValue)
    {
        return element.TryGetProperty(name, out var property) && property.ValueKind is JsonValueKind.True or JsonValueKind.False
            ? property.GetBoolean()
            : defaultValue;
    }

    private static bool? NullableBool(JsonElement element, string name)
    {
        return element.TryGetProperty(name, out var property) && property.ValueKind is JsonValueKind.True or JsonValueKind.False
            ? property.GetBoolean()
            : null;
    }

    /// <summary>A mode that is not a string, such as null or a number, counts as missing.</summary>
    private static FlagFilterModeValue? FlagMode(JsonElement element, string name)
    {
        return element.TryGetProperty(name, out var property) && property.ValueKind == JsonValueKind.String
            ? FlagFilterModes.Parse(property.GetString())
            : null;
    }

    /// <summary>
    /// A rating in stars, as <see cref="ItemRating"/> reads one, in half stars. Anything else, such as a string or a
    /// number between half stars, counts as missing, which is no minimum. Locked to shared/fixtures/filter-min-rating.json.
    /// </summary>
    private static int? MinRating(JsonElement element, string name)
    {
        return element.TryGetProperty(name, out var property) &&
            property.ValueKind == JsonValueKind.Number &&
            property.TryGetDouble(out var stars) &&
            ItemRating.TryFromStars(stars, out var halfStars)
            ? halfStars
            : null;
    }

    /// <summary>
    /// A date range: a preset's name in any case, or an object whose <c>from</c> and <c>to</c> are dates written
    /// YYYY-MM-DD, with <c>to</c> on or after <c>from</c>. Anything else, such as an unknown preset, a date that isn't
    /// one, or a range that ends before it starts, counts as missing, which is no limit. Locked to
    /// shared/fixtures/filter-date-ranges.json.
    /// </summary>
    private static FilterDateRange? DateRange(JsonElement element, string name)
    {
        if (!element.TryGetProperty(name, out var property))
        {
            return null;
        }

        if (property.ValueKind == JsonValueKind.String)
        {
            return FilterDateRange.TryParsePreset(property.GetString(), out var preset) ? FilterDateRange.Of(preset) : null;
        }

        return property.ValueKind == JsonValueKind.Object && Day(property, "from") is { } from && Day(property, "to") is { } to
            ? FilterDateRange.Custom(from, to)
            : null;
    }

    /// <summary>
    /// A year range: an object whose <c>from</c> and <c>to</c> are each a whole number or null, or left out, with
    /// <c>to</c> on or after <c>from</c>. Anything else, such as an end that isn't a whole number, a range with neither
    /// end, or one that ends before it starts, counts as missing, which is no limit. Locked to
    /// shared/fixtures/filter-year-range.json.
    /// </summary>
    private static FilterYearRange? YearRange(JsonElement element, string name)
    {
        if (!element.TryGetProperty(name, out var property) || property.ValueKind != JsonValueKind.Object)
        {
            return null;
        }

        return YearEnd(property, "from", out var from) && YearEnd(property, "to", out var to) ? FilterYearRange.Of(from, to) : null;
    }

    /// <summary>Reads one end of a year range: false when it is there but not a whole number or null.</summary>
    private static bool YearEnd(JsonElement range, string name, out int? year)
    {
        year = null;
        if (!range.TryGetProperty(name, out var property) || property.ValueKind == JsonValueKind.Null)
        {
            return true;
        }

        if (property.ValueKind == JsonValueKind.Number && property.TryGetInt32(out var value))
        {
            year = value;
            return true;
        }

        return false;
    }

    private static DateOnly? Day(JsonElement range, string name)
    {
        return range.TryGetProperty(name, out var property) &&
            property.ValueKind == JsonValueKind.String &&
            FilterDateRange.TryParseDay(property.GetString(), out var day)
            ? day
            : null;
    }

    private static string? Token(JsonElement element, string name)
    {
        if (!element.TryGetProperty(name, out var property))
        {
            return null;
        }

        if (property.ValueKind == JsonValueKind.String)
        {
            var value = property.GetString();
            return string.IsNullOrWhiteSpace(value) ? null : value.Trim();
        }

        if (property.ValueKind == JsonValueKind.Number && property.TryGetInt32(out var asInt))
        {
            return asInt.ToString(CultureInfo.InvariantCulture);
        }

        return null;
    }

    private static TimeSpan? Duration(JsonElement element, string name)
    {
        if (!element.TryGetProperty(name, out var property))
        {
            return null;
        }

        if (property.ValueKind == JsonValueKind.String)
        {
            var raw = property.GetString();
            if (string.IsNullOrWhiteSpace(raw))
            {
                return null;
            }

            if (TimeSpan.TryParse(raw.Trim(), CultureInfo.InvariantCulture, out var span))
            {
                return span;
            }

            if (double.TryParse(raw.Trim(), NumberStyles.Float, CultureInfo.InvariantCulture, out var numeric))
            {
                return TimeSpan.FromSeconds(numeric);
            }
        }
        else if (property.ValueKind == JsonValueKind.Number && property.TryGetDouble(out var asDouble))
        {
            return TimeSpan.FromSeconds(asDouble);
        }

        return null;
    }

    /// <summary>The non-blank strings of the array named <paramref name="name"/>, as a filter state's lists are read.</summary>
    internal static List<string> Strings(JsonElement element, string name)
    {
        var values = new List<string>();
        if (!element.TryGetProperty(name, out var property) || property.ValueKind != JsonValueKind.Array)
        {
            return values;
        }

        foreach (var child in property.EnumerateArray())
        {
            if (child.ValueKind == JsonValueKind.String)
            {
                var value = child.GetString();
                if (!string.IsNullOrWhiteSpace(value))
                {
                    values.Add(value);
                }
            }
        }

        return values;
    }

    private static Dictionary<string, string> TokenMap(JsonElement element, string name)
    {
        var result = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        if (!element.TryGetProperty(name, out var property) || property.ValueKind != JsonValueKind.Object)
        {
            return result;
        }

        foreach (var child in property.EnumerateObject())
        {
            var key = child.Name.Trim();
            if (string.IsNullOrWhiteSpace(key))
            {
                continue;
            }

            var token = child.Value.ValueKind switch
            {
                JsonValueKind.String => child.Value.GetString()?.Trim(),
                JsonValueKind.Number when child.Value.TryGetInt32(out var asInt) => asInt.ToString(CultureInfo.InvariantCulture),
                _ => null
            };
            if (!string.IsNullOrWhiteSpace(token))
            {
                result[key] = token;
            }
        }

        return result;
    }

    private static bool TryEnumNumber<TEnum>(string? token, out TEnum value)
        where TEnum : struct, Enum
    {
        value = default;
        if (!int.TryParse(token, NumberStyles.Integer, CultureInfo.InvariantCulture, out var code) ||
            !Enum.IsDefined(typeof(TEnum), code))
        {
            return false;
        }

        value = (TEnum)Enum.ToObject(typeof(TEnum), code);
        return true;
    }
}
