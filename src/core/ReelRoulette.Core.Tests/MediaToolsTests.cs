using ReelRoulette.Server.Services;
using Xunit;

namespace ReelRoulette.Core.Tests;

/// <summary>Running a tool with a time limit, through a <see cref="StandInTool"/> that writes its process id and sleeps.</summary>
public sealed class MediaToolsTests : IDisposable
{
    private readonly TempDirectory _dir = new();
    private readonly StandInTool _standIn;

    public MediaToolsTests()
    {
        _standIn = new StandInTool(_dir.Path);
    }

    public void Dispose() => _dir.Dispose();

    [Fact]
    public async Task RunAsync_PastItsTimeLimit_AnswersTimedOut_AndStopsTheTool()
    {
        // Windows PowerShell can take seconds to start on a busy machine, so its limit leaves it time to write its id.
        var limit = OperatingSystem.IsWindows() ? TimeSpan.FromSeconds(10) : TimeSpan.FromSeconds(2);

        var run = await MediaTools.RunAsync(_standIn.Tool, _standIn.Arguments, limit, CancellationToken.None).WaitAsync(TestWait.Limit);

        Assert.True(run.TimedOut);
        StandInTool.AssertGone(await _standIn.ProcessIdAsync());
    }

    [Fact]
    public async Task RunAsync_Canceled_Throws_AndStopsTheTool()
    {
        using var cancel = new CancellationTokenSource();

        var running = MediaTools.RunAsync(_standIn.Tool, _standIn.Arguments, timeLimit: null, cancel.Token);
        var pid = await _standIn.ProcessIdAsync();
        cancel.Cancel();

        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => running.WaitAsync(TestWait.Limit));
        StandInTool.AssertGone(pid);
    }
}
