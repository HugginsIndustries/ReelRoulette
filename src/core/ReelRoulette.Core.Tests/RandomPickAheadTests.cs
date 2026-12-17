using ReelRoulette.Core.Randomization;
using Xunit;
using static ReelRoulette.Core.Tests.RandomPickTest;

namespace ReelRoulette.Core.Tests;

/// <summary>Picks made ahead, which change nothing, and the record of those that joined the queue, which counts them.</summary>
public sealed class RandomPickAheadTests
{
    private static readonly RandomizationItem[] Four =
    [
        Item("a", "/m/a.mp4"),
        Item("b", "/m/b.mp4"),
        Item("c", "/m/c.mp4"),
        Item("d", "/m/d.mp4")
    ];

    private static readonly RandomizationItem[] Three = Four[..3];

    // With every option off, each roll of 0.1 takes the first file left: the queue holds a, so b, c, and d follow, and
    // with every file queued or picked, the fourth repeats a.
    [Fact]
    public void SelectAhead_PicksInOrder_EachAvoidingTheQueueAndThePicksBeforeIt_AndChangesNothing()
    {
        var memory = new RandomPickMemory();
        PickId(memory, Four, AllOff, "a");
        var picks = new Dictionary<string, DateTime>(memory.Picks);
        var recent = memory.RecentPicks.ToList();

        var ahead = RandomSelectionEngineCore.SelectAhead(memory, Four, AllOff, ["a"], [], 4, Now.AddMinutes(1), new ScriptedRandom(0.1, 0.1, 0.1, 0.1));

        Assert.Equal(["b", "c", "d", "a"], ahead.Items.Select(item => item.Id));
        Assert.Equal(new RandomPickCycle(1, 4), ahead.Cycle);
        Assert.Equal(picks, memory.Picks);
        Assert.Equal(recent, memory.RecentPicks);
    }

    // Under Shuffle the cycle numbers stay those of the memory as it was passed in, though the picks fill the cycle.
    [Fact]
    public void SelectAhead_AnswersTheCycleAsItStands()
    {
        var memory = new RandomPickMemory();
        PickIds(memory, Four, ShuffleOnly, "a", "b");

        var ahead = RandomSelectionEngineCore.SelectAhead(memory, Four, ShuffleOnly, [], [], 2, Now, new ScriptedRandom(0.1, 0.1));

        Assert.Equal(["c", "d"], ahead.Items.Select(item => item.Id));
        Assert.Equal(new RandomPickCycle(2, 4), ahead.Cycle);
        Assert.Equal(ahead.Cycle, RandomSelectionEngineCore.GetCycle(memory, Four, ShuffleOnly, Now));
    }

    // Three folders, so Spread by folder skips the last pick's. The waiting pick a1 puts folder one out of the first
    // pick, which takes b, and b puts folder two out of the second, which takes a2. A waiting file no longer eligible
    // counts for nothing, where as the last pick it would skip no folder.
    [Fact]
    public void SelectAhead_SpreadsSeeTheWaitingPicks_AndThePicksBeforeEach()
    {
        RandomizationItem[] items =
        [
            Item("a1", "/one/a1.mp4"),
            Item("a2", "/one/a2.mp4"),
            Item("b", "/two/b.mp4"),
            Item("c", "/three/c.mp4")
        ];
        var memory = new RandomPickMemory();

        var ahead = RandomSelectionEngineCore.SelectAhead(
            memory, items, FolderSpreadOnly, ["a1", "gone"], ["a1", "gone"], 2, Now, new ScriptedRandom(0.1, 0.1));

        Assert.Equal(["b", "a2"], ahead.Items.Select(item => item.Id));
        Assert.Empty(memory.RecentPicks);
    }

    [Fact]
    public void SelectAhead_WithNothingEligible_PicksNothing()
    {
        var ahead = RandomSelectionEngineCore.SelectAhead(new RandomPickMemory(), [], ShuffleOnly, [], [], 3, Now, new ScriptedRandom());

        Assert.Empty(ahead.Items);
        Assert.Equal(new RandomPickCycle(0, 0), ahead.Cycle);
    }

    // The folder key comes from the platform's paths, so the expected one is made the same way: \m on Windows.
    [Fact]
    public void RecordPicks_CountsEachFileInOrder_WithItsRecentPickAndFolder()
    {
        var memory = new RandomPickMemory();
        var folder = RandomSelectionEngineCore.GetFolderKey("/m/b.mp4");

        var recorded = RandomSelectionEngineCore.RecordPicks(
            memory, Three, ShuffleOnly, [new JoinedFile("b", "/m/b.mp4"), new JoinedFile("a", "/m/a.mp4")], Now);

        Assert.Equal(
            [("b", Now, folder, 0), ("a", Now, folder, 0)],
            recorded.Changes.Select(change => (change.PickedId, change.PickedUtc, change.FolderKey, change.DroppedIds.Count)));
        Assert.Equal(new RandomPickCycle(2, 3), recorded.Cycle);
        Assert.Equal(["a", "b"], memory.Picks.Keys.Order(StringComparer.Ordinal));
        Assert.Equal([new RecentPick("b", folder), new RecentPick("a", folder)], memory.RecentPicks);
    }

    // a and b are picked, so c completes the cycle, and a, after it, starts a new one, dropping every eligible pick.
    [Fact]
    public void RecordPicks_StartsANewCycle_OnceEveryEligibleFileIsPicked_AsAPickDoes()
    {
        var memory = new RandomPickMemory();
        PickIds(memory, Three, ShuffleOnly, "a", "b");

        var recorded = RandomSelectionEngineCore.RecordPicks(
            memory, Three, ShuffleOnly, [new JoinedFile("c", "/m/c.mp4"), new JoinedFile("a", "/m/a.mp4")], Now);

        Assert.Empty(recorded.Changes[0].DroppedIds);
        Assert.Equal(["a", "b", "c"], recorded.Changes[1].DroppedIds.Order(StringComparer.Ordinal));
        Assert.Equal(new RandomPickCycle(1, 3), recorded.Cycle);
        Assert.Equal(recorded.Cycle, RandomSelectionEngineCore.GetCycle(memory, Three, ShuffleOnly, Now));
        Assert.Equal(["a"], memory.Picks.Keys);
        Assert.Equal(["a", "b", "c", "a"], memory.RecentPicks.Select(pick => pick.Id));
    }

    // x is outside the eligible files, so it counts as a pick and a recent pick, and leaves the cycle numbers alone.
    [Fact]
    public void RecordPicks_CountsAFileOutsideTheEligibleFiles_OutsideTheCycle()
    {
        var memory = new RandomPickMemory();
        PickIds(memory, Three, ShuffleOnly, "a");

        var recorded = RandomSelectionEngineCore.RecordPicks(memory, Three, ShuffleOnly, [new JoinedFile("x", "/other/x.mp4")], Now);

        Assert.Equal(new RandomPickCycle(1, 3), recorded.Cycle);
        Assert.True(memory.Picks.ContainsKey("x"));
        Assert.Equal(new RecentPick("x", RandomSelectionEngineCore.GetFolderKey("/other/x.mp4")), memory.RecentPicks[^1]);
    }

    // Every eligible file is picked, so an eligible one would start a new cycle, but x, outside them, starts none.
    [Fact]
    public void RecordPicks_StartsNoNewCycle_ForAFileOutsideTheEligibleFiles()
    {
        var memory = new RandomPickMemory();
        PickIds(memory, Three, ShuffleOnly, "a", "b", "c");

        var recorded = RandomSelectionEngineCore.RecordPicks(memory, Three, ShuffleOnly, [new JoinedFile("x", "/other/x.mp4")], Now);

        Assert.Empty(recorded.Changes[0].DroppedIds);
        Assert.Equal(new RandomPickCycle(3, 3), recorded.Cycle);
        Assert.Equal(recorded.Cycle, RandomSelectionEngineCore.GetCycle(memory, Three, ShuffleOnly, Now));
        Assert.Equal(["a", "b", "c", "x"], memory.Picks.Keys.Order(StringComparer.Ordinal));
    }

    // a is picked already, and b joins twice, so each counts once.
    [Fact]
    public void RecordPicks_CountsAFileOnce_PickedWithinTheWindowAlready_OrJoiningTwice()
    {
        var memory = new RandomPickMemory();
        PickIds(memory, Three, ShuffleOnly, "a");

        var recorded = RandomSelectionEngineCore.RecordPicks(
            memory, Three, ShuffleOnly, [new JoinedFile("a", "/m/a.mp4"), new JoinedFile("b", "/m/b.mp4"), new JoinedFile("b", "/m/b.mp4")], Now);

        Assert.Equal(new RandomPickCycle(2, 3), recorded.Cycle);
        Assert.Equal(recorded.Cycle, RandomSelectionEngineCore.GetCycle(memory, Three, ShuffleOnly, Now));
        Assert.Equal(["a", "a", "b", "b"], memory.RecentPicks.Select(pick => pick.Id));
    }
}
