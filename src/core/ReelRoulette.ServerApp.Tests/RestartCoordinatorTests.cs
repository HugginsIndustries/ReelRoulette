using System.ComponentModel;
using System.Diagnostics;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging.Abstractions;
using ReelRoulette.Core.Tests;
using ReelRoulette.Server.Hosting;
using ReelRoulette.Server.Services;
using ReelRoulette.ServerApp.Hosting;
using Xunit;

namespace ReelRoulette.ServerApp.Tests;

/// <summary>How a restart starts the replacement server, and what it logs about it. None of these starts a server.</summary>
public sealed class RestartCoordinatorTests : IDisposable
{
    // It only ends a hang, so it's far longer than the wait takes.
    private static readonly TimeSpan WaitLimit = TimeSpan.FromMinutes(2);

    // A name a shell would read as more than one word, or as commands, if it were part of a script's text.
    private readonly string _directory = Path.Combine(TestIsolation.RootDirectory, "restart-tests", Guid.NewGuid().ToString("N"), "it's a $(folder); \"here\"");

    public RestartCoordinatorTests()
    {
        if (OperatingSystem.IsWindows())
        {
            // Windows doesn't allow quotes in names, and starts the replacement without a shell.
            _directory = Path.Combine(TestIsolation.RootDirectory, "restart-tests", Guid.NewGuid().ToString("N"));
        }

        Directory.CreateDirectory(_directory);
    }

    public void Dispose()
    {
        Directory.Delete(_directory, recursive: true);
    }

    // Runs the replacement's real start settings with a script in the server's place, which writes where its input,
    // output, and errors go, then its arguments. Both ways the server runs: as its own program, and through dotnet.
    [Theory]
    [InlineData("reelroulette-server")]
    [InlineData("dotnet")]
    public async Task OffWindows_TheReplacementHasTheNullDevice_InPlaceOfThisRunsConsole(string server)
    {
        if (!OperatingSystem.IsLinux())
        {
            return;
        }

        var serverPath = Path.Combine(_directory, server);
        var assemblyPath = Path.Combine(_directory, "server app.dll");
        // Each is read before the report is written, which changes where the script's own output goes.
        File.WriteAllText(serverPath, """
            #!/bin/sh
            input=$(readlink /proc/$$/fd/0)
            output=$(readlink /proc/$$/fd/1)
            errors=$(readlink /proc/$$/fd/2)
            printf '%s\n' "$input" "$output" "$errors" "$@" > "${0%/*}/report"
            """.ReplaceLineEndings("\n") + "\n");
        File.SetUnixFileMode(serverPath, UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.UserExecute);

        using var replacement = Process.Start(RestartCoordinator.ReplacementStartInfo(serverPath, assemblyPath, "http://0.0.0.0:1"))!;
        await replacement.WaitForExitAsync().WaitAsync(WaitLimit);

        Assert.Equal(0, replacement.ExitCode);
        string[] arguments = server == "dotnet" ? [assemblyPath] : [];
        Assert.Equal(["/dev/null", "/dev/null", "/dev/null", .. arguments], File.ReadAllLines(Path.Combine(_directory, "report")));
    }

    [Fact]
    public void TheReplacementsSettings_LeaveItNoConsole_AndKeepPathsOutOfTheScript()
    {
        var serverPath = Path.Combine(_directory, "dotnet");
        var assemblyPath = Path.Combine(_directory, "server app.dll");

        var start = RestartCoordinator.ReplacementStartInfo(serverPath, assemblyPath, "http://localhost:45123");

        Assert.False(start.UseShellExecute);
        Assert.True(start.CreateNoWindow);
        Assert.False(start.RedirectStandardInput || start.RedirectStandardOutput || start.RedirectStandardError);
        if (OperatingSystem.IsWindows())
        {
            Assert.Equal((serverPath, assemblyPath), (start.FileName, Assert.Single(start.ArgumentList)));
        }
        else
        {
            Assert.EndsWith("</dev/null >/dev/null 2>&1", start.ArgumentList[1], StringComparison.Ordinal);
            Assert.Equal(["localhost", "45123", serverPath, assemblyPath], start.ArgumentList.Skip(3));
        }
    }

    [Fact]
    public void AReplacementThatCantBeStarted_IsOneWarning_WithoutItsPath()
    {
        Coordinator(_ => throw new Win32Exception(2, $"Could not start {_directory}")).LaunchReplacement();

        var entry = Assert.Single(TestLog.Entries(_directory));
        Assert.Equal(
            (ServerLogLevel.Warn, "lifecycle", "The replacement server couldn't be started, so the restart only stopped this one."),
            (entry.Lvl, entry.Comp, entry.Msg));
        Assert.Equal("Win32Exception", (string?)entry.Data!["error"]!["type"]);
        Assert.DoesNotContain("Could not start", File.ReadAllText(Path.Combine(_directory, "last.log")), StringComparison.Ordinal);
    }

    [Fact]
    public void AStartedReplacement_GetsThisServersSettings()
    {
        ProcessStartInfo? started = null;

        Coordinator(start =>
        {
            started = start;
            return null;
        }).LaunchReplacement();

        Assert.Equal("http://localhost:45123", started!.Environment["CoreServer__ListenUrl"]);
        Assert.Equal("false", started.Environment["CoreServer__BindOnLan"]);
        Assert.Equal("true", started.Environment["CoreServer__RequireAuth"]);
        Assert.Equal("The replacement server was started.", Assert.Single(TestLog.Entries(_directory)).Msg);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task ARestart_StopsTheServer_ThenStartsTheReplacementOnlyWhenSelfRestartIsOn(bool selfRestart)
    {
        var lifetime = new RecordingLifetime();
        var started = 0;
        var coordinator = Coordinator(_ => { started++; return null; }, lifetime);

        var scheduled = Stopwatch.StartNew();
        Assert.Equal(new RestartResult(true, "Restart scheduled."), await coordinator.TryRestartAsync("a test", selfRestart, CancellationToken.None));
        Assert.Equal(new RestartResult(false, "Restart already in progress."), await coordinator.TryRestartAsync("again", selfRestart, CancellationToken.None));
        Assert.Equal(new RestartResult(false, "A lifecycle operation is already in progress."), await coordinator.TryStopAsync("again", CancellationToken.None));
        await lifetime.StopRequested.WaitAsync(WaitLimit);

        Assert.InRange(scheduled.ElapsedMilliseconds, 450, long.MaxValue);
        Assert.Equal(0, started);
        lifetime.Stop();
        Assert.Equal(selfRestart ? 1 : 0, started);
    }

    [Fact]
    public async Task AStop_StopsTheServer_WithoutAReplacement()
    {
        var lifetime = new RecordingLifetime();
        var started = 0;
        var coordinator = Coordinator(_ => { started++; return null; }, lifetime);

        var scheduled = Stopwatch.StartNew();
        Assert.Equal(new RestartResult(true, "Stop scheduled."), await coordinator.TryStopAsync("a test", CancellationToken.None));
        Assert.Equal(new RestartResult(false, "A lifecycle operation is already in progress."), await coordinator.TryStopAsync("again", CancellationToken.None));
        Assert.Equal(new RestartResult(false, "Restart already in progress."), await coordinator.TryRestartAsync("again", true, CancellationToken.None));
        await lifetime.StopRequested.WaitAsync(WaitLimit);
        lifetime.Stop();

        Assert.InRange(scheduled.ElapsedMilliseconds, 250, long.MaxValue);
        Assert.Equal(0, started);
        Assert.Equal(
            [(ServerLogLevel.Info, "Server stop requested (a test).")],
            TestLog.Entries(_directory).Select(entry => (entry.Lvl, entry.Msg)));
    }

    // A restart that fails before the server stops leaves it able to restart or stop.
    [Fact]
    public async Task ARestartThatFailsBeforeStopping_IsAWarning_AndTheNextRequestIsTaken()
    {
        var lifetime = new RecordingLifetime { FailToRegister = true };
        var coordinator = Coordinator(_ => null, lifetime);

        Assert.Equal(new RestartResult(false, "Restart failed before scheduling."), await coordinator.TryRestartAsync("a test", true, CancellationToken.None));
        Assert.Equal(new RestartResult(true, "Stop scheduled."), await coordinator.TryStopAsync("a test", CancellationToken.None));

        var failed = Assert.Single(TestLog.Entries(_directory), entry => entry.Lvl == ServerLogLevel.Warn);
        Assert.Equal("Restart request failed before scheduling shutdown.", failed.Msg);
        await lifetime.StopRequested.WaitAsync(WaitLimit);
    }

    private RestartCoordinator Coordinator(Func<ProcessStartInfo, Process?> start, IHostApplicationLifetime? lifetime = null)
    {
        var options = new ServerRuntimeOptions();
        return new RestartCoordinator(
            TestLog.Logger<RestartCoordinator>(_directory),
            new ServerLifecycleLog(NullLogger<ServerLifecycleLog>.Instance),
            lifetime ?? new NoLifetime(),
            new CoreSettingsService(options, TestLog.Logger<CoreSettingsService>(_directory), _directory),
            options)
        {
            StartProcess = start
        };
    }

    /// <summary>Records the server being asked to stop, and lets the test say when it has stopped.</summary>
    private sealed class RecordingLifetime : IHostApplicationLifetime
    {
        private readonly CancellationTokenSource _stopped = new();
        private readonly TaskCompletionSource _stopRequested = new(TaskCreationOptions.RunContinuationsAsynchronously);

        public bool FailToRegister { get; init; }

        public Task StopRequested => _stopRequested.Task;

        public CancellationToken ApplicationStarted => CancellationToken.None;

        public CancellationToken ApplicationStopping => CancellationToken.None;

        public CancellationToken ApplicationStopped =>
            FailToRegister ? throw new ObjectDisposedException("lifetime") : _stopped.Token;

        public void StopApplication() => _stopRequested.TrySetResult();

        public void Stop() => _stopped.Cancel();
    }

    private sealed class NoLifetime : IHostApplicationLifetime
    {
        public CancellationToken ApplicationStarted => CancellationToken.None;

        public CancellationToken ApplicationStopping => CancellationToken.None;

        public CancellationToken ApplicationStopped => CancellationToken.None;

        public void StopApplication()
        {
        }
    }
}
