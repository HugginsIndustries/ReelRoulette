namespace ReelRoulette.ServerApp.Hosting;

/// <summary>Whether a Linux server runs in a desktop session, which the tray and Show in File Manager need.</summary>
internal static class LinuxDesktop
{
    // A session bus alone doesn't mean a desktop: an SSH login has one too.
    public static bool IsPresent(Func<string, string?> getEnvironmentVariable) =>
        !string.IsNullOrWhiteSpace(getEnvironmentVariable("DISPLAY")) ||
        !string.IsNullOrWhiteSpace(getEnvironmentVariable("WAYLAND_DISPLAY"));
}
