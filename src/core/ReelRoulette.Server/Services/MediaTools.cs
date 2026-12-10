using System.Diagnostics;
using System.Runtime.InteropServices;

namespace ReelRoulette.Server.Services;

/// <summary>What a run of a tool gave: whether its time limit stopped it, and otherwise its exit code and its outputs.</summary>
public sealed record ToolRun(bool TimedOut, int ExitCode, string StandardOutput, string StandardError);

/// <summary>Finding the ffmpeg and ffprobe the server runs, and running either with a time limit.</summary>
public static class MediaTools
{
    /// <summary>
    /// The path of the bundled tool, <c>ffmpeg</c> or <c>ffprobe</c>, or its name alone, which finds it on the PATH, when
    /// none is bundled. Only the Windows release bundles them; on Linux the server runs the system's.
    /// </summary>
    public static string ResolveTool(string name)
    {
        var exeName = RuntimeInformation.IsOSPlatform(OSPlatform.Windows) ? name + ".exe" : name;
        var rid = RuntimeIdentifier();
        if (!string.IsNullOrWhiteSpace(rid))
        {
            var bundled = Path.Combine(AppContext.BaseDirectory, "runtimes", rid, "native", exeName);
            if (File.Exists(bundled))
            {
                return bundled;
            }
        }

        return exeName;
    }

    /// <summary>
    /// Runs the tool at <paramref name="toolPath"/> with <paramref name="arguments"/>, reading both its outputs, for at most
    /// <paramref name="timeLimit"/>, or with no limit when it's null. A run past its limit is stopped and answers
    /// <see cref="ToolRun.TimedOut"/>; a canceled one is stopped and throws. A tool that can't start throws as
    /// <see cref="Process.Start()"/> does.
    /// </summary>
    public static async Task<ToolRun> RunAsync(
        string toolPath,
        IEnumerable<string> arguments,
        TimeSpan? timeLimit,
        CancellationToken cancellationToken)
    {
        var startInfo = new ProcessStartInfo
        {
            FileName = toolPath,
            UseShellExecute = false,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            CreateNoWindow = true
        };
        foreach (var argument in arguments)
        {
            startInfo.ArgumentList.Add(argument);
        }

        using var process = new Process { StartInfo = startInfo };
        using var timeout = timeLimit is { } limit ? new CancellationTokenSource(limit) : new CancellationTokenSource();
        using var linked = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken, timeout.Token);
        try
        {
            process.Start();
            var standardOutput = process.StandardOutput.ReadToEndAsync(linked.Token);
            var standardError = process.StandardError.ReadToEndAsync(linked.Token);
            await process.WaitForExitAsync(linked.Token);
            return new ToolRun(false, process.ExitCode, await standardOutput, await standardError);
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            await TryTerminateProcessAsync(process);
            throw;
        }
        catch (OperationCanceledException) when (timeout.IsCancellationRequested)
        {
            await TryTerminateProcessAsync(process);
            return new ToolRun(true, -1, string.Empty, string.Empty);
        }
        catch
        {
            await TryTerminateProcessAsync(process);
            throw;
        }
    }

    /// <summary>Kills a run that timed out or was canceled, with any children, and waits for it to end, as far as it can.</summary>
    private static async Task TryTerminateProcessAsync(Process process)
    {
        try
        {
            if (!process.HasExited)
            {
                process.Kill(entireProcessTree: true);
            }
        }
        catch
        {
            // best effort cleanup for timed-out/canceled ffmpeg children
        }

        try
        {
            if (!process.HasExited)
            {
                await process.WaitForExitAsync(CancellationToken.None);
            }
        }
        catch
        {
            // best effort cleanup for timed-out/canceled ffmpeg children
        }
    }

    private static string RuntimeIdentifier()
    {
        return RuntimeInformation.ProcessArchitecture switch
        {
            Architecture.X64 => RuntimeInformation.IsOSPlatform(OSPlatform.Windows) ? "win-x64" :
                RuntimeInformation.IsOSPlatform(OSPlatform.Linux) ? "linux-x64" :
                RuntimeInformation.IsOSPlatform(OSPlatform.OSX) ? "osx-x64" : string.Empty,
            Architecture.Arm64 => RuntimeInformation.IsOSPlatform(OSPlatform.OSX) ? "osx-arm64" : string.Empty,
            _ => string.Empty
        };
    }
}
