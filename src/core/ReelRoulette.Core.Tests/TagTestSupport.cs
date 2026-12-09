using ReelRoulette.Core.Library;
using ReelRoulette.Server.Services;

namespace ReelRoulette.Core.Tests;

/// <summary>Tests' shorthand for naming tags, which the catalog holds by id.</summary>
internal static class TagTestSupport
{
    /// <summary>The id of the catalog's tag of this name, ignoring case.</summary>
    public static string TagId(this LibraryCatalogSession session, string name) =>
        session.ReadTags().Single(tag => tag.NameFold == LibraryCatalogStore.Fold(name)).Id;

    /// <summary>
    /// The ids of the tags of these names, each tag the catalog lacks created first in <paramref name="categoryId"/>, or
    /// Uncategorized.
    /// </summary>
    public static string[] TagIds(this LibraryCatalogSession session, string[] names, string? categoryId = null)
    {
        foreach (var name in names)
        {
            session.CreateTag(Guid.NewGuid().ToString(), name, categoryId);
        }

        return [.. names.Select(session.TagId)];
    }

    /// <summary>The names of an item's tags in a catalog read, in the item's order.</summary>
    public static List<string> TagNames(this LibraryCatalogSnapshot snapshot, LibraryCatalogItem item)
    {
        var names = snapshot.Tags.ToDictionary(tag => tag.Id, tag => tag.Name, StringComparer.Ordinal);
        return [.. item.TagIds.Select(id => names[id])];
    }

    /// <summary>A stored filter's JSON with its tags by name, as the API gives it, or null for none.</summary>
    public static string? FilterByName(this LibraryCatalogSession session, string? filterJson) =>
        filterJson == null ? null : TagNameAdapter.Read(session).FilterToNames(filterJson);

    /// <summary>The names of the tags of these ids, in their order.</summary>
    public static List<string> TagNames(this LibraryCatalogSession session, IEnumerable<string> tagIds)
    {
        var names = session.ReadTags().ToDictionary(tag => tag.Id, tag => tag.Name, StringComparer.Ordinal);
        return [.. tagIds.Select(id => names[id])];
    }
}
