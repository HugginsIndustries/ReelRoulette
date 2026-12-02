using Avalonia.Logging;
using ReelRoulette.Core.Tests;
using ReelRoulette.Server.Services;
using ReelRoulette.ServerApp.Hosting;
using Xunit;

namespace ReelRoulette.ServerApp.Tests;

public sealed class AvaloniaLastLogSinkTests
{
    private const string SecretPath = "/home/user/Videos/private.mp4";
    private const string SecretUrl = "http://192.168.1.20:51301/api/media/0123456789abcdef0123456789abcdef";

    [Fact]
    public void WarningRepeatedByNewControlsIsWrittenOnce()
    {
        var (sink, directory) = CreateSink();

        // Each tray menu opening builds new controls, so the same warning arrives from a new source each time.
        // Plain objects stand in for the controls: creating a control here would claim Avalonia's UI thread outside
        // the headless session and break the tray tests running alongside.
        for (var i = 0; i < 3; i++)
        {
            sink.Log(LogEventLevel.Warning, LogArea.Binding, new object(), "Could not bind {Property} on {Target}", "Width", i);
        }

        var entry = Assert.Single(TestLog.Entries(directory));
        Assert.Equal(
            (ServerLogLevel.Warn, "framework", "Could not bind {Property} on {Target}", """{"area":"Binding","source":"Object"}"""),
            (entry.Lvl, entry.Comp, entry.Msg, entry.Data?.ToJsonString()));
    }

    [Fact]
    public void ErrorIsWrittenAsErrorAndInformationIsSkipped()
    {
        var (sink, directory) = CreateSink();

        sink.Log(LogEventLevel.Information, LogArea.Layout, null, "Measured");
        sink.Log(LogEventLevel.Error, LogArea.Layout, null, "Layout failed");

        var entry = Assert.Single(TestLog.Entries(directory));
        Assert.Equal(
            (ServerLogLevel.Error, "Layout failed", """{"area":"Layout"}"""),
            (entry.Lvl, entry.Msg, entry.Data?.ToJsonString()));
    }

    [Fact]
    public void WarningIsWrittenAsItsTemplate_WithNoneOfItsValues()
    {
        var (sink, directory) = CreateSink();

        sink.Log(LogEventLevel.Warning, LogArea.Property, new object(), "Could not load {Path} from {Url}", SecretPath, SecretUrl);

        Assert.Equal("Could not load {Path} from {Url}", Assert.Single(TestLog.Entries(directory)).Msg);
        var line = File.ReadAllText(Path.Combine(directory, "last.log"));
        Assert.DoesNotContain(SecretPath, line, StringComparison.Ordinal);
        Assert.DoesNotContain(SecretUrl, line, StringComparison.Ordinal);
        Assert.DoesNotContain("192.168", line, StringComparison.Ordinal);
    }

    [Fact]
    public void AnExceptionAmongTheValues_IsWrittenAsItsError_WithoutItsMessage()
    {
        var (sink, directory) = CreateSink();

        sink.Log(LogEventLevel.Error, LogArea.Visual, new object(), "Could not render {Target}: {Exception}", SecretPath, new IOException($"Could not read {SecretPath}"));

        var entry = Assert.Single(TestLog.Entries(directory));
        Assert.Equal(
            ("Could not render {Target}: {Exception}", """{"area":"Visual","source":"Object","error":{"type":"IOException","code":"0x80131620"}}"""),
            (entry.Msg, entry.Data?.ToJsonString()));
        Assert.DoesNotContain(SecretPath, File.ReadAllText(Path.Combine(directory, "last.log")), StringComparison.Ordinal);
    }

    private static (ILogSink Sink, string Directory) CreateSink()
    {
        var directory = Path.Combine(TestIsolation.RootDirectory, "avalonia-sink-" + Guid.NewGuid().ToString("N"));
        return (new AvaloniaLastLogSink(new ServerLogService(directory)), directory);
    }
}
