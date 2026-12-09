using System.Diagnostics;
using ReelRoulette.Server.Contracts;
using ReelRoulette.Server.Services;
using Xunit;

namespace ReelRoulette.Core.Tests;

/// <summary>Waits for something a test expects to happen.</summary>
internal static class TestWait
{
    /// <summary>
    /// How long a test waits before it fails. It only ends a hang, so it's far longer than any wait takes, even on CI's
    /// Windows disk, which can stall for seconds at a time.
    /// </summary>
    public static readonly TimeSpan Limit = TimeSpan.FromMinutes(2);

    public static async Task UntilAsync(Func<bool> condition, string failure)
    {
        var waited = Stopwatch.StartNew();
        while (!condition())
        {
            if (waited.Elapsed > Limit)
            {
                throw new TimeoutException(failure);
            }

            await Task.Delay(50);
        }
    }

    /// <summary>
    /// Waits until a started refresh, and any restart it has pending, has stopped, whether it completed or was canceled.
    /// That comes after its last status, and only then can an import, which holds refreshes as this does, or another
    /// refresh start.
    /// </summary>
    public static async Task<RefreshStatusSnapshot> ForRefreshToStopAsync(RefreshPipelineService refresh)
    {
        await UntilAsync(
            () =>
            {
                using var hold = refresh.TryHoldRuns("The test waits for the refresh to stop.", out _);
                return hold != null;
            },
            "The refresh didn't stop.");
        return refresh.GetStatus();
    }

    /// <summary>As <see cref="ForRefreshToStopAsync"/>, for a refresh that must complete, even if it fails.</summary>
    public static async Task<RefreshStatusSnapshot> ForRefreshToCompleteAsync(RefreshPipelineService refresh)
    {
        var status = await ForRefreshToStopAsync(refresh);
        Assert.NotNull(status.CompletedUtc);
        return status;
    }
}
