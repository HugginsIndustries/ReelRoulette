using Xunit;

namespace ReelRoulette.Core.Tests;

public sealed class TestClockTests
{
    private static readonly DateTimeOffset Start = new(2026, 12, 10, 12, 0, 0, TimeSpan.Zero);

    [Fact]
    public void ADelayEndsOnlyOnceTheClockReachesIt()
    {
        var clock = new TestClock(Start);
        var delay = Task.Delay(TimeSpan.FromSeconds(20), clock);
        Assert.Equal(1, clock.ArmedTimers);

        clock.Advance(TimeSpan.FromSeconds(20) - TimeSpan.FromTicks(1));
        Assert.False(delay.IsCompleted);

        clock.Advance(TimeSpan.FromTicks(1));
        Assert.True(delay.IsCompletedSuccessfully);
        Assert.Equal(0, clock.ArmedTimers);
    }

    [Fact]
    public void TimersFireInDueOrder_EachAtItsOwnTime()
    {
        var clock = new TestClock(Start);
        var fired = new List<(string Name, DateTimeOffset At)>();
        using var later = clock.CreateTimer(_ => fired.Add(("later", clock.Now)), null, TimeSpan.FromSeconds(30), Timeout.InfiniteTimeSpan);
        using var sooner = clock.CreateTimer(_ => fired.Add(("sooner", clock.Now)), null, TimeSpan.FromSeconds(10), Timeout.InfiniteTimeSpan);

        clock.Advance(TimeSpan.FromMinutes(1));

        Assert.Equal([("sooner", Start.AddSeconds(10)), ("later", Start.AddSeconds(30))], fired);
        Assert.Equal(Start.AddMinutes(1), clock.Now);
    }

    [Fact]
    public void APeriodicTimerFiresOnceForEachPeriodPassed()
    {
        var clock = new TestClock(Start);
        var fired = 0;
        using var timer = clock.CreateTimer(_ => fired++, null, TimeSpan.FromSeconds(5), TimeSpan.FromSeconds(5));

        clock.Advance(TimeSpan.FromSeconds(22));

        Assert.Equal(4, fired);
        Assert.Equal(1, clock.ArmedTimers);
    }

    [Fact]
    public async Task ACancelledDelayLeavesNoTimerWaiting()
    {
        var clock = new TestClock(Start);
        using var cancel = new CancellationTokenSource();
        var delay = Task.Delay(TimeSpan.FromSeconds(20), clock, cancel.Token);
        Assert.Equal(1, clock.ArmedTimers);

        cancel.Cancel();

        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => delay);
        Assert.Equal(0, clock.ArmedTimers);
    }
}
