using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Nodes;
using ReelRoulette.Core.Library;

namespace ReelRoulette.Server.Services;

/// <summary>
/// An interim translation between the API contract, which names tags, and the catalog, which holds them by id, so every
/// route and event reads as it did while the contract still carries names; it goes once the contract carries tag ids.
/// It is exact while tag names are unique across the library, ignoring case: a name is the tag of its fold, and an id is
/// its tag's name. A name no tag has passes through as itself, and an id no tag has goes back out as itself, so a filter
/// naming a tag the catalog lacks matches nothing under AND, and keeps it, as one that named the tag did.
/// </summary>
internal sealed class TagNameAdapter
{
    /// <summary>A filter's tag lists: the contract's key, by name, and the catalog's, by id.</summary>
    internal static readonly (string Contract, string Stored)[] FilterTagKeys =
    [
        ("selectedTags", "includedTagIds"),
        ("excludedTags", "excludedTagIds")
    ];

    /// <summary>JSON as it was posted, its text unescaped, so a filter's other values keep their text.</summary>
    private static readonly JsonSerializerOptions PostedText = new() { Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping };

    private readonly Dictionary<string, string> _idByFold = new(StringComparer.Ordinal);
    private readonly Dictionary<string, string> _nameById = new(StringComparer.Ordinal);

    public TagNameAdapter(IReadOnlyList<LibraryCatalogTag> tags)
    {
        ArgumentNullException.ThrowIfNull(tags);
        Tags = tags;
        foreach (var tag in tags)
        {
            _idByFold.TryAdd(tag.NameFold, tag.Id);
            _nameById.TryAdd(tag.Id, tag.Name);
        }
    }

    /// <summary>The catalog's tags, as the adapter was made from them.</summary>
    public IReadOnlyList<LibraryCatalogTag> Tags { get; }

    /// <summary>An adapter for the catalog's tags as they are now.</summary>
    public static TagNameAdapter Read(LibraryCatalogSession session) => new(session.ReadTags());

    /// <summary>The id of the tag of this name, ignoring case and surrounding spaces, or null when no tag has it.</summary>
    public string? IdOf(string name) =>
        _idByFold.TryGetValue(LibraryCatalogStore.Fold(name.Trim()), out var id) ? id : null;

    /// <summary>The id of the tag of this name, or the name itself when no tag has it.</summary>
    public string IdOrName(string name) => IdOf(name) ?? name;

    /// <summary>The name of the tag of this id, or the id itself when no tag has it.</summary>
    public string NameOrId(string id) => _nameById.TryGetValue(id, out var name) ? name : id;

    public List<string> Ids(IEnumerable<string> names) => [.. names.Select(IdOrName)];

    public List<string> Names(IEnumerable<string> ids) => [.. ids.Select(NameOrId)];

    /// <summary>A contract filter, its tag names as the catalog's ids, under the catalog's keys.</summary>
    public JsonElement? FilterToIds(JsonElement? filter) => ToIds(filter) ?? filter;

    /// <summary>A stored filter, its tag ids as names, under the contract's keys.</summary>
    public JsonElement? FilterToNames(JsonElement? filter) => ToNames(filter) ?? filter;

    /// <inheritdoc cref="FilterToIds(JsonElement?)"/>
    public string FilterToIds(string filterJson) => Rekeyed(filterJson, ToIds);

    /// <inheritdoc cref="FilterToNames(JsonElement?)"/>
    public string FilterToNames(string filterJson) => Rekeyed(filterJson, ToNames);

    /// <summary>An item's JSON with its <c>tagIds</c> as the contract's <c>tags</c>, names in their place.</summary>
    public JsonObject ItemToNames(JsonObject item)
    {
        Rename(item, "tagIds", "tags", NameOrId);
        return item;
    }

    private JsonElement? ToIds(JsonElement? filter) =>
        Rekeyed(filter, [.. FilterTagKeys.Select(key => (key.Contract, key.Stored))], IdOrName);

    private JsonElement? ToNames(JsonElement? filter) =>
        Rekeyed(filter, [.. FilterTagKeys.Select(key => (key.Stored, key.Contract))], NameOrId);

    private static string Rekeyed(string json, Func<JsonElement?, JsonElement?> rekey)
    {
        try
        {
            using var document = JsonDocument.Parse(json);
            return rekey(document.RootElement)?.GetRawText() ?? json;
        }
        catch (JsonException)
        {
            return json;
        }
    }

    /// <summary>
    /// The filter with each key of <paramref name="keys"/> it has renamed in place, its strings mapped, or null when it
    /// has none of them or isn't an object.
    /// </summary>
    private static JsonElement? Rekeyed(JsonElement? filter, (string From, string To)[] keys, Func<string, string> map)
    {
        if (filter is not { ValueKind: JsonValueKind.Object } element ||
            !keys.Any(key => element.TryGetProperty(key.From, out _)))
        {
            return null;
        }

        var root = JsonNode.Parse(element.GetRawText())!.AsObject();
        foreach (var (from, to) in keys)
        {
            Rename(root, from, to, map);
        }

        using var document = JsonDocument.Parse(root.ToJsonString(PostedText));
        return document.RootElement.Clone();
    }

    /// <summary>Renames <paramref name="from"/> to <paramref name="to"/> where it is, mapping each string in its array.</summary>
    private static void Rename(JsonObject root, string from, string to, Func<string, string> map)
    {
        var index = root.IndexOf(from);
        if (index < 0)
        {
            return;
        }

        var value = root[from];
        root.RemoveAt(index);
        root.Remove(to);
        if (value is JsonArray array)
        {
            value = new JsonArray([.. array.Select(entry =>
                entry is JsonValue text && text.TryGetValue<string>(out var s) ? JsonValue.Create(map(s)) : entry?.DeepClone())]);
        }
        else
        {
            value = value?.DeepClone();
        }

        root.Insert(Math.Min(index, root.Count), to, value);
    }
}
