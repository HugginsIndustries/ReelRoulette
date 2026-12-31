using System.Text.Json.Nodes;
using ReelRoulette.Server.Services;

namespace ReelRoulette.ServerApp.Hosting;

/// <summary>
/// The entries for the server's own lifecycle. They have a logger category of their own, this class's name, which
/// <c>appsettings.json</c> has the console show, unlike the server's other <c>info</c> entries.
/// </summary>
public sealed class ServerLifecycleLog(ILogger<ServerLifecycleLog> logger)
{
    public void Starting(string listenUrl)
    {
        var version = ServerRunningVersion.ResolveFromEntryAssembly();
        var data = new JsonObject
        {
            ["version"] = version,
            ["processId"] = Environment.ProcessId,
            ["listenUrl"] = listenUrl
        };
        logger.LogEntry(LogLevel.Information, Fields("Start", data), "ReelRoulette {Version} is starting on {ListenUrl}.", version, listenUrl);
    }

    public void Stopping() => logger.LogEntry(LogLevel.Information, Fields("Stop"), "ReelRoulette is shutting down.");

    public void RestartRequested(string reason) =>
        logger.LogEntry(LogLevel.Information, Fields("Restart"), "Server restart requested ({Reason}).", reason);

    public void ApplyingUpdate(string? targetVersion) =>
        logger.LogEntry(
            LogLevel.Information,
            UpdateService.Fields("ApplyUpdate"),
            "Applying server update {TargetVersion}; shutting down and restarting into it.",
            targetVersion);

    private static ServerLogFields Fields(string op, JsonObject? data = null) => new(ServerLogCategory.Lifecycle, "lifecycle", op, data);
}
