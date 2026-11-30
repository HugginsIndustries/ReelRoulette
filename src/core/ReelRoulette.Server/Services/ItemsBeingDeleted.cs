namespace ReelRoulette.Server.Services;

/// <summary>
/// The items whose files the app is deleting, from before it deletes the first file until it has removed their rows. A
/// refresh leaves them alone, so it never gives a kept copy's place to an item that's about to be removed.
/// </summary>
public sealed class ItemsBeingDeleted
{
    private readonly object _lock = new();
    private readonly List<Deletion> _deletions = [];

    /// <summary>Registers the items with these ids until the answer is disposed. Two deletions can name the same item.</summary>
    public IDisposable Add(IEnumerable<string> itemIds)
    {
        var deletion = new Deletion(this, itemIds.ToHashSet(StringComparer.Ordinal));
        lock (_lock)
        {
            _deletions.Add(deletion);
        }

        return deletion;
    }

    public bool Contains(string itemId)
    {
        lock (_lock)
        {
            return _deletions.Exists(deletion => deletion.ItemIds.Contains(itemId));
        }
    }

    private sealed class Deletion(ItemsBeingDeleted owner, IReadOnlySet<string> itemIds) : IDisposable
    {
        public IReadOnlySet<string> ItemIds { get; } = itemIds;

        public void Dispose()
        {
            lock (owner._lock)
            {
                owner._deletions.Remove(this);
            }
        }
    }
}
