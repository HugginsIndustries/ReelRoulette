using System.Diagnostics;
using System.Globalization;
using Xunit;

namespace ReelRoulette.Core.Tests;

/// <summary>
/// A stand-in for a media tool, which writes its process id to a file and then sleeps as that process, ignoring any
/// arguments after its own: the shell off Windows, and a Windows PowerShell script on Windows, which CI runs too.
/// </summary>
internal sealed class StandInTool
{
    private const int SleepSeconds = 60;

    public StandInTool(string directory)
    {
        PidPath = Path.Combine(directory, "stand-in.pid");
        if (OperatingSystem.IsWindows())
        {
            // -File passes the arguments after the script to it as they are, and a script without parameters ignores them.
            var script = Path.Combine(directory, "stand-in.ps1");
            File.WriteAllText(script, $"Set-Content -LiteralPath '{PidPath}' -Value $PID; Start-Sleep -Seconds {SleepSeconds}");
            Tool = "powershell.exe";
            Arguments = ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", script];
        }
        else
        {
            Tool = "/bin/sh";
            Arguments = ["-c", $"echo $$ > \"$0\"; exec sleep {SleepSeconds}", PidPath];
        }
    }

    public string Tool { get; }

    public string[] Arguments { get; }

    public string PidPath { get; }

    /// <summary>The process id the stand-in wrote, once it has.</summary>
    public async Task<int> ProcessIdAsync()
    {
        await TestWait.UntilAsync(() => File.Exists(PidPath) && new FileInfo(PidPath).Length > 0, "The stand-in never wrote its id.");
        return int.Parse(File.ReadAllText(PidPath).Trim(), CultureInfo.InvariantCulture);
    }

    /// <summary>
    /// Asserts that process <paramref name="processId"/> has already ended: a check that waited could pass on a stand-in
    /// that was never stopped and only finished its sleep.
    /// </summary>
    public static void AssertGone(int processId)
    {
        try
        {
            using var process = Process.GetProcessById(processId);
            Assert.True(process.HasExited, $"Process {processId} is still running.");
        }
        catch (ArgumentException)
        {
            // No process has that id any more.
        }
    }
}
