using System.Text.Json.Nodes;

namespace ReelRoulette.Core.Library;

/// <summary>
/// What a profile keeps for the devices that use it: its settings, its randomization options, and its current filter.
/// </summary>
public sealed record LibraryProfileState(LibraryProfileValues Settings, LibraryProfileValues Randomization, LibraryProfileFilter? Filter);

/// <summary>
/// A profile's settings or randomization options, a JSON object by the WebUI's own names where a missing value is at its
/// default, the preset they came from, or null for Default, and whether they are still exactly what that preset holds
/// now, or for Default, none, so they take the preset's later updates. <see cref="Merge"/> and <see cref="Same"/> match
/// the WebUI's mergeValues and sameValues, locked to shared/fixtures/profile-values.json.
/// </summary>
public sealed record LibraryProfileValues(string Json, string? PresetId, bool Unchanged)
{
    /// <summary>Every value at its default, as a new profile starts and as Default holds.</summary>
    public const string DefaultJson = "{}";

    /// <summary>
    /// The stored values with each value <paramref name="changes"/> names in place of the stored one. A value that is an
    /// object in both is changed the same way, so it keeps what the change doesn't name.
    /// </summary>
    public static string Merge(string storedJson, JsonObject changes)
    {
        ArgumentNullException.ThrowIfNull(changes);
        var stored = JsonNode.Parse(storedJson) as JsonObject ?? [];
        MergeInto(stored, changes);
        return stored.ToJsonString();
    }

    /// <summary>Whether two values' JSON holds the same values, in any order.</summary>
    public static bool Same(string json, string otherJson) => JsonNode.DeepEquals(JsonNode.Parse(json), JsonNode.Parse(otherJson));

    private static void MergeInto(JsonObject stored, JsonObject changes)
    {
        foreach (var (name, value) in changes)
        {
            if (value is JsonObject changedWithin && stored[name] is JsonObject storedWithin)
            {
                MergeInto(storedWithin, changedWithin);
            }
            else
            {
                stored[name] = value?.DeepClone();
            }
        }
    }
}

/// <summary>
/// A profile's current filter, the preset it came from, or null for none, and whether it was the preset's own filter,
/// unchanged, when it was saved, so it takes that preset's later updates.
/// </summary>
public sealed record LibraryProfileFilter(string FilterJson, string? PresetId, bool Unchanged);
