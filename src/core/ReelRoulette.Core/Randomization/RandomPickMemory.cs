namespace ReelRoulette.Core.Randomization;

/// <summary>
/// One profile's random picks, as the catalog keeps them: each picked file's id and when it was last picked, and the
/// last picks Spread looks at. A pick changes the memory and answers what it changed, for the catalog to save.
/// </summary>
public sealed class RandomPickMemory
{
    /// <summary>Each picked file's id and when it was last picked.</summary>
    internal Dictionary<string, DateTime> Picks { get; } = new(StringComparer.Ordinal);

    /// <summary>The last picks, oldest first, with each one's folder when it was picked. A reset keeps them.</summary>
    internal List<RecentPick> RecentPicks { get; } = [];

    /// <summary>The last pick, which a new cycle's first pick leaves out. Null before the first pick.</summary>
    internal string? LastPickId => RecentPicks.Count > 0 ? RecentPicks[^1].Id : null;

    /// <summary>A copy to pick ahead with, which leaves this memory as it is.</summary>
    internal RandomPickMemory Copy()
    {
        var copy = new RandomPickMemory();
        foreach (var (id, pickedUtc) in Picks)
        {
            copy.Picks[id] = pickedUtc;
        }

        copy.RecentPicks.AddRange(RecentPicks);
        return copy;
    }

    internal void AddRecentPick(string id, string folderKey)
    {
        RecentPicks.Add(new RecentPick(id, folderKey));
        if (RecentPicks.Count > RandomSelectionEngineCore.RecentPickLimit)
        {
            RecentPicks.RemoveAt(0);
        }
    }
}

internal readonly record struct RecentPick(string Id, string FolderKey);
