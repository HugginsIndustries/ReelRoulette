using ReelRoulette.Core.Library;
using ReelRoulette.Server.Contracts;

namespace ReelRoulette.Server.Services;

/// <summary>
/// The events that tell every device a library change: items' metadata, items' tags, the tag catalog, and movies'
/// posters, as the routes that change them and TMDB's fetch publish them.
/// </summary>
internal static class LibraryChangeEvents
{
    /// <summary>
    /// Publishes one <c>itemMetadataChanged</c> for the changes that changed an item, naming the client that made them,
    /// or <c>resyncRequired</c> in its place past <see cref="ServerStateService.MaxEventItems"/> of them, and returns its
    /// revision, or null when no item changed.
    /// </summary>
    public static long? PublishMetadataChanges(ServerStateService state, IReadOnlyList<CatalogItemMetadataChange> changes, string? clientId)
    {
        var changed = changes.Where(change => change.Changed).ToList();
        if (changed.Count == 0)
        {
            return null;
        }

        return state.PublishListingItems("itemMetadataChanged", changed.Count, () => new ItemMetadataChangedPayload
        {
            Items = changed
                .Select(change => new ItemMetadataChangedItem
                {
                    ItemId = change.Id,
                    SourceId = change.SourceId,
                    Metadata = ItemMetadataSnapshot.From(change.Metadata)
                })
                .ToList(),
            ClientId = clientId
        }).Revision;
    }

    /// <summary>
    /// Publishes <c>itemTagsChanged</c>: every one of the items gained or already had <paramref name="addedTagIds"/>, and
    /// holds none of <paramref name="removedTagIds"/>, or <c>resyncRequired</c> in its place past
    /// <see cref="ServerStateService.MaxEventItems"/> items.
    /// </summary>
    public static void PublishItemTags(
        ServerStateService state,
        List<string> itemIds,
        List<string> addedTagIds,
        List<string> removedTagIds)
    {
        state.PublishListingItems("itemTagsChanged", itemIds.Count, () => new ItemTagsChangedPayload
        {
            ResolvedItemIds = itemIds,
            AddedTagIds = addedTagIds,
            RemovedTagIds = removedTagIds
        });
    }

    /// <summary>
    /// Publishes <c>itemPostersChanged</c> for the items whose posters a fetch saved or removed, when there are any, or
    /// <c>resyncRequired</c> in its place past <see cref="ServerStateService.MaxEventItems"/> of them.
    /// </summary>
    public static void PublishPosters(ServerStateService state, IReadOnlyCollection<string> itemIds)
    {
        if (itemIds.Count > 0)
        {
            state.PublishListingItems("itemPostersChanged", itemIds.Count, () => new ItemPostersChangedPayload { ItemIds = [.. itemIds] });
        }
    }

    /// <summary>
    /// Publishes the tag catalog after a change named by <paramref name="reason"/>, with the tags it merged into another.
    /// It reads the catalog through <paramref name="operations"/>, so it runs after the change's transaction has ended.
    /// </summary>
    public static void PublishTagCatalog(
        ServerStateService state,
        LibraryOperationsService operations,
        string reason,
        List<TagMerge>? merges = null)
    {
        var model = operations.GetTagEditorModel(new TagEditorModelRequest());
        state.PublishExternal("tagCatalogChanged", new TagCatalogChangedPayload
        {
            Reason = reason,
            Categories = model.Categories,
            Tags = model.Tags,
            Merges = merges ?? []
        });
    }
}
