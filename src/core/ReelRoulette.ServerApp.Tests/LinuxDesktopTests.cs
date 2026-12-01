using ReelRoulette.ServerApp.Hosting;
using Xunit;

namespace ReelRoulette.ServerApp.Tests;

public sealed class LinuxDesktopTests
{
    [Theory]
    [InlineData("DISPLAY", true)]
    [InlineData("WAYLAND_DISPLAY", true)]
    [InlineData("DBUS_SESSION_BUS_ADDRESS", false)]
    public void IsPresent_NeedsADisplay_NotASessionBusAlone(string onlySet, bool expected)
    {
        Assert.Equal(expected, LinuxDesktop.IsPresent(name => name == onlySet ? "set" : null));
    }
}
