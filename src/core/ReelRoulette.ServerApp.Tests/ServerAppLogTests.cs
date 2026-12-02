using Microsoft.Extensions.Logging;
using ReelRoulette.Core.Tests;
using ReelRoulette.Server.Services;
using ReelRoulette.ServerApp.Hosting;
using Xunit;

namespace ReelRoulette.ServerApp.Tests;

/// <summary>
/// What the tray and the desktop services log to <c>last.log</c>: each event once, at one level, with no path and none
/// of an error's message.
/// </summary>
[Collection(nameof(ProcessEnvironmentCollection))]
public sealed class ServerAppLogTests : IDisposable
{
    private readonly string _directory = Path.Combine(TestIsolation.RootDirectory, "server-app-log-tests", Guid.NewGuid().ToString("N"));

    public ServerAppLogTests()
    {
        Directory.CreateDirectory(_directory);
    }

    public void Dispose()
    {
        Directory.Delete(_directory, recursive: true);
    }

    [Fact]
    public void ATrayThatFailsToStart_IsOneError()
    {
        Tray(() => throw new InvalidOperationException($"No tray at {_directory}")).RunUiLoop();

        AssertOnlyEntry(ServerLogLevel.Error, "The tray failed. Its icon is gone, and the server keeps running.", nameof(InvalidOperationException));
    }

    // Ending the tray after its setup failed throws too, and the setup's failure is the one that explains it.
    [Fact]
    public void ATraySetupFailure_IsTheOneLogged_WhenAnotherErrorFollows()
    {
        AvaloniaTrayHostUi? tray = null;
        tray = Tray(() =>
        {
            tray!.RecordFailure(new FileNotFoundException($"No icon at {_directory}"));
            throw new InvalidOperationException("Call from invalid thread.");
        });

        tray.RunUiLoop();

        AssertOnlyEntry(ServerLogLevel.Error, "The tray failed. Its icon is gone, and the server keeps running.", nameof(FileNotFoundException));
    }

    // As closing the tray can throw on Linux while the server stops.
    [Fact]
    public void AnErrorAfterARequestedShutdown_IsOnlyADebugEntry()
    {
        AvaloniaTrayHostUi? tray = null;
        tray = Tray(
            () =>
            {
                tray!.RequestUiExit();
                throw new TaskCanceledException();
            },
            minimum: ServerLogLevel.Debug);

        tray.RunUiLoop();

        Assert.DoesNotContain(TestLog.Entries(_directory), entry => entry.Lvl >= ServerLogLevel.Warn);
        var entry = Assert.Single(TestLog.Entries(_directory), entry => entry.Msg == "Tray UI shutdown encountered a non-fatal error.");
        Assert.Equal((ServerLogLevel.Debug, nameof(TaskCanceledException)), (entry.Lvl, (string?)entry.Data!["error"]!["type"]));
    }

    [Fact]
    public void ATrayThatEndsByItself_IsOneWarning()
    {
        Tray(() => { }).RunUiLoop();

        AssertOnlyEntry(ServerLogLevel.Warn, "Tray UI ended without a requested shutdown. Its icon is gone, and the server keeps running.", error: null);
    }

    [Fact]
    public void AMissingTrayIcon_IsLoggedWithoutItsPath()
    {
        Assert.Null(Tray(() => { }, Path.Combine(_directory, "missing.ico")).LoadTrayIcon(_ => throw new InvalidOperationException()));

        AssertOnlyEntry(ServerLogLevel.Warn, "The tray icon's file was not found; using the platform's default tray icon.", error: null);
    }

    [Fact]
    public void ATrayIconThatCantBeRead_IsLoggedWithoutItsPath()
    {
        var icon = Path.Combine(_directory, "broken.ico");
        File.WriteAllText(icon, "not an icon");

        Assert.Null(Tray(() => { }, icon).LoadTrayIcon(path => throw new IOException($"Could not read {path}")));

        AssertOnlyEntry(ServerLogLevel.Warn, "Failed to load the tray icon's file; using the platform's default tray icon.", nameof(IOException));
    }

    [Fact]
    public void ASkippedMenuRegistration_IsLoggedWithoutItsFolder()
    {
        var empty = Directory.CreateDirectory(Path.Combine(_directory, "install")).FullName;

        LinuxAppImageRegistrationService.ReconcileRegistration(
            Path.Combine(empty, "server.AppImage"), empty, _directory, TestLog.Logger<ServerAppLogTests>(_directory, ServerLogLevel.Debug));

        AssertOnlyEntry(ServerLogLevel.Debug, "Skipping Linux menu registration: missing icon-256.png or logo-icon.svg beside the server.", error: null);
    }

    // The autostart entry needs a server that isn't run through dotnet, which the AppImage's own variable stands in for.
    [Fact]
    public async Task EnablingAutostart_IsLoggedWithoutTheServersPath()
    {
        if (!OperatingSystem.IsLinux())
        {
            return;
        }

        var appImage = Path.Combine(_directory, "server.AppImage");
        File.WriteAllText(appImage, "");
        var appImageBefore = Environment.GetEnvironmentVariable("APPIMAGE");
        Environment.SetEnvironmentVariable("APPIMAGE", appImage);
        Environment.SetEnvironmentVariable("XDG_CONFIG_HOME", _directory);
        try
        {
            var autostart = new LinuxXdgStartupLaunchService(TestLog.Logger<LinuxXdgStartupLaunchService>(_directory));
            Assert.True((await autostart.SetEnabledAsync(true, "a test", CancellationToken.None)).Accepted);
        }
        finally
        {
            Environment.SetEnvironmentVariable("APPIMAGE", appImageBefore);
            Environment.SetEnvironmentVariable("XDG_CONFIG_HOME", TestIsolation.XdgConfigHome);
        }

        AssertOnlyEntry(ServerLogLevel.Info, "Launch Server on Startup enabled via XDG autostart (a test).", error: null);
    }

    private AvaloniaTrayHostUi Tray(Action runTray, string iconPath = "", ServerLogLevel minimum = ServerLogLevel.Info) =>
        TrayMenuWindowTests.CreateHost(new ServerLogService(_directory), TestLog.Logger<AvaloniaTrayHostUi>(_directory, minimum), iconPath, runTray);

    private void AssertOnlyEntry(ServerLogLevel level, string message, string? error)
    {
        var entry = Assert.Single(TestLog.Entries(_directory));
        Assert.Equal((level, message, error), (entry.Lvl, entry.Msg, (string?)entry.Data?["error"]?["type"]));
        Assert.DoesNotContain(Path.GetFileName(_directory), entry.Msg + entry.Data?.ToJsonString(), StringComparison.Ordinal);
    }
}
