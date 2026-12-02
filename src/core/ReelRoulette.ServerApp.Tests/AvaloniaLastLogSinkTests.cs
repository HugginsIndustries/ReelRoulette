using Avalonia.Logging;
using ReelRoulette.Core.Tests;
using ReelRoulette.Server.Services;
using ReelRoulette.ServerApp.Hosting;
using Xunit;

namespace ReelRoulette.ServerApp.Tests;

public sealed class AvaloniaLastLogSinkTests
{
    [Fact]
    public void WarningRepeatedByNewControlsIsWrittenOnce()
    {
        var (sink, readEntries) = CreateSink();

        // Each tray menu opening builds new controls, so the same warning arrives from a new source each time.
        // Plain objects stand in for the controls: creating a control here would claim Avalonia's UI thread outside
        // the headless session and break the tray tests running alongside.
        for (var i = 0; i < 3; i++)
        {
            sink.Log(LogEventLevel.Warning, LogArea.Binding, new object(), "Could not bind {Property} on {Target}", "Width", i);
        }

        var entry = Assert.Single(readEntries());
        Assert.Equal(
            (ServerLogLevel.Warn, "framework", "Tray UI (Avalonia) [Binding]: Could not bind 'Width' on '0' (Object)."),
            (entry.Lvl, entry.Comp, entry.Msg));
    }

    [Fact]
    public void ErrorIsWrittenAsErrorAndInformationIsSkipped()
    {
        var (sink, readEntries) = CreateSink();

        sink.Log(LogEventLevel.Information, LogArea.Layout, null, "Measured");
        sink.Log(LogEventLevel.Error, LogArea.Layout, null, "Layout failed");

        var entry = Assert.Single(readEntries());
        Assert.Equal((ServerLogLevel.Error, "Tray UI (Avalonia) [Layout]: Layout failed."), (entry.Lvl, entry.Msg));
    }

    private static (ILogSink Sink, Func<List<ServerLogEntry>> ReadEntries) CreateSink()
    {
        var directory = Path.Combine(TestIsolation.RootDirectory, "avalonia-sink-" + Guid.NewGuid().ToString("N"));
        var sink = new AvaloniaLastLogSink(new ServerLogService(directory));
        return (sink, () => TestLog.Entries(directory));
    }
}
