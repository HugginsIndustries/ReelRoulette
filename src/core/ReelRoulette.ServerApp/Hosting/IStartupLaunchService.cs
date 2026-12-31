using ReelRoulette.Server.Services;

namespace ReelRoulette.ServerApp.Hosting;

internal interface IStartupLaunchService
{
    Task<StartupLaunchStatus> GetStatusAsync(CancellationToken cancellationToken);
    Task<StartupLaunchResult> SetEnabledAsync(bool enabled, string reason, CancellationToken cancellationToken);
}

internal sealed record StartupLaunchStatus(
    bool Supported,
    bool LaunchServerOnStartup,
    string Message);

internal sealed record StartupLaunchResult(
    bool Accepted,
    bool Supported,
    bool LaunchServerOnStartup,
    string Message);

/// <summary>The entries every platform's startup launch service writes.</summary>
internal static class StartupLaunchLog
{
    // Reading the state is no action of the user's, unlike changing it.
    internal static readonly ServerLogFields ReadFields = new(ServerLogCategory.General, "settings", "ReadStartupLaunch");

    internal static readonly ServerLogFields SetFields = new(ServerLogCategory.Action, "settings", "SetStartupLaunch");

    /// <summary>Refuses a change, and logs why by a short name, since the sentence is for the user.</summary>
    internal static Task<StartupLaunchResult> RefuseAsync(ILogger logger, string reason, string sentence, bool supported = true)
    {
        logger.LogEntry(LogLevel.Warning, SetFields, "Launch Server on Startup change refused reason={Reason}.", reason);
        return Task.FromResult(new StartupLaunchResult(Accepted: false, Supported: supported, LaunchServerOnStartup: false, Message: sentence));
    }
}
