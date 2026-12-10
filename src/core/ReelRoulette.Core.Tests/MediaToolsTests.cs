using System.Diagnostics;
using ReelRoulette.Server.Services;
using Xunit;

namespace ReelRoulette.Core.Tests;

/// <summary>
/// Running a tool with a time limit, through a stand-in that writes its process id to a file and sleeps: the shell off
/// Windows, and Windows PowerShell on Windows, which CI runs too.
/// </summary>
public sealed class MediaToolsTests : IDisposable
{
    private readonly TempDirectory _dir = new();
    private readonly string _pidPath;

    public MediaToolsTests()
    {
        _pidPath = Path.Combine(_dir.Path, "sleeper.pid");
    }

    public void Dispose() => _dir.Dispose();

    [Fact]
    public async Task RunAsync_PastItsTimeLimit_AnswersTimedOut_AndStopsTheTool()
    {
        // Windows PowerShell can take seconds to start on a busy machine, so its limit leaves it time to write its id.
        var limit = OperatingSystem.IsWindows() ? TimeSpan.FromSeconds(10) : TimeSpan.FromSeconds(2);
        var (tool, arguments) = Sleeper();

        var run = await MediaTools.RunAsync(tool, arguments, limit, CancellationToken.None).WaitAsync(TestWait.Limit);

        Assert.True(run.TimedOut);
        AssertGone(ReadPid());
    }

    [Fact]
    public async Task RunAsync_Canceled_Throws_AndStopsTheTool()
    {
        var (tool, arguments) = Sleeper();
        using var cancel = new CancellationTokenSource();

        var running = MediaTools.RunAsync(tool, arguments, timeLimit: null, cancel.Token);
        await TestWait.UntilAsync(() => File.Exists(_pidPath) && new FileInfo(_pidPath).Length > 0, "The stand-in never wrote its id.");
        var pid = ReadPid();
        cancel.Cancel();

        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => running.WaitAsync(TestWait.Limit));
        AssertGone(pid);
    }

    /// <summary>A tool that writes its process id to <see cref="_pidPath"/>, then sleeps 30 seconds as that process.</summary>
    private (string Tool, string[] Arguments) Sleeper() =>
        OperatingSystem.IsWindows()
            ? ("powershell.exe",
                ["-NoProfile", "-NonInteractive", "-Command", $"Set-Content -LiteralPath '{_pidPath}' -Value $PID; Start-Sleep -Seconds 30"])
            : ("/bin/sh", ["-c", "echo $$ > \"$0\"; exec sleep 30", _pidPath]);

    private int ReadPid() => int.Parse(File.ReadAllText(_pidPath).Trim(), System.Globalization.CultureInfo.InvariantCulture);

    private static void AssertGone(int pid)
    {
        try
        {
            using var process = Process.GetProcessById(pid);
            Assert.True(process.HasExited, $"The tool, process {pid}, is still running.");
        }
        catch (ArgumentException)
        {
            // No process has that id any more.
        }
    }
}
