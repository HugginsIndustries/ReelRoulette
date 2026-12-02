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
        using var scope = Scope("Start", new JsonObject
        {
            ["version"] = version,
            ["processId"] = Environment.ProcessId,
            ["listenUrl"] = listenUrl
        });
        logger.LogInformation("ReelRoulette {Version} is starting on {ListenUrl}.", version, listenUrl);
    }

    public void Stopping()
    {
        using var scope = Scope("Stop");
        logger.LogInformation("ReelRoulette is shutting down.");
    }

    public void RestartRequested(string reason)
    {
        using var scope = Scope("Restart");
        logger.LogInformation("Server restart requested ({Reason}).", reason);
    }

    public void ApplyingUpdate(string? targetVersion)
    {
        using var scope = Scope("ApplyUpdate");
        logger.LogInformation("Applying server update {TargetVersion}; shutting down and restarting into it.", targetVersion);
    }

    private IDisposable? Scope(string op, JsonObject? data = null) =>
        logger.BeginScope(new ServerLogFields(ServerLogCategory.Lifecycle, "lifecycle", op, data));
}
