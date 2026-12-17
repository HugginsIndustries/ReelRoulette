using ReelRoulette.Core.Randomization;
using Xunit;
using static ReelRoulette.Core.Tests.RandomPickTest;

namespace ReelRoulette.Core.Tests;

/// <summary>A pick's avoidance of the files in the device's queue, and its fallbacks when nothing else is left.</summary>
public sealed class RandomPickQueueTests
{
    private static readonly RandomizationItem[] Four =
    [
        Item("a", "/m/a.mp4"),
        Item("b", "/m/b.mp4"),
        Item("c", "/m/c.mp4"),
        Item("d", "/m/d.mp4")
    ];

    private static IReadOnlySet<string> Queue(params string[] ids) => new HashSet<string>(ids, StringComparer.Ordinal);

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void QueuedFiles_AreLeftOut_WhateverShuffleSays(bool shuffle)
    {
        var options = shuffle ? ShuffleOnly : AllOff;
        var memory = new RandomPickMemory();

        AssertOdds(Odds(memory, Four, options, queued: Queue("a", "b")), ("a", 0), ("b", 0), ("c", 0.5), ("d", 0.5));
    }

    // Under Shuffle, c and d are picked and a and b queued, so nothing is left: the pick takes the files not queued.
    [Fact]
    public void WithNothingElseLeft_UnderShuffle_ThePickTakesTheFilesNotQueued_SettingShuffleAside()
    {
        var memory = new RandomPickMemory();
        PickIds(memory, Four, ShuffleOnly, "c", "d");

        AssertOdds(Odds(memory, Four, ShuffleOnly, queued: Queue("a", "b")), ("a", 0), ("b", 0), ("c", 0.5), ("d", 0.5));
    }

    // Once every file is picked, a new cycle under Shuffle leaves out the last pick, d, and the queue leaves out a.
    [Fact]
    public void InANewCycle_ThePickLeavesOutTheLastPick_AndTheQueuedFiles()
    {
        var memory = new RandomPickMemory();
        PickIds(memory, Four, ShuffleOnly, "a", "b", "c", "d");

        AssertOdds(Odds(memory, Four, ShuffleOnly, queued: Queue("a")), ("a", 0), ("b", 0.5), ("c", 0.5), ("d", 0));
    }

    // Under Shuffle, Shuffle's own candidates are a and b, the files not yet picked.
    [Theory]
    [InlineData(false, 0.25, 0.25)]
    [InlineData(true, 0.5, 0)]
    public void WithEveryFileQueued_ThePickRepeatsOne_AsWithoutTheQueue(bool shuffle, double unpicked, double picked)
    {
        var options = shuffle ? ShuffleOnly : AllOff;
        var memory = new RandomPickMemory();
        PickIds(memory, Four, options, "c", "d");

        AssertOdds(
            Odds(memory, Four, options, queued: Queue("a", "b", "c", "d")),
            ("a", unpicked), ("b", unpicked), ("c", picked), ("d", picked));
    }

    [Fact]
    public void TheQueue_LeavesTheCycleNumbersAlone()
    {
        var memory = new RandomPickMemory();
        PickIds(memory, Four, ShuffleOnly, "a");

        var result = RandomSelectionEngineCore.SelectItem(memory, Four, ShuffleOnly, ["b", "c"], Now, new ScriptedRandom(0.5));

        Assert.Equal("d", result!.Item.Id);
        Assert.Equal(new RandomPickCycle(2, 4), result.Cycle);
        Assert.Equal(result.Cycle, RandomSelectionEngineCore.GetCycle(memory, Four, ShuffleOnly, Now));
    }
}
