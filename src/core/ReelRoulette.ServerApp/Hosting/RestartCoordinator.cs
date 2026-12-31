using System.Diagnostics;
using System.Reflection;
using ReelRoulette.Server.Hosting;
using ReelRoulette.Server.Services;

namespace ReelRoulette.ServerApp.Hosting;

/// <summary>Stops the server, or restarts it by starting a new one once it has stopped.</summary>
internal sealed class RestartCoordinator
{
    private readonly ILogger<RestartCoordinator> _logger;
    private readonly ServerLifecycleLog _lifecycleLog;
    private readonly IHostApplicationLifetime _lifetime;
    private readonly CoreSettingsService _settings;
    private readonly ServerRuntimeOptions _runtimeOptions;
    private int _restartInProgress;

    public RestartCoordinator(
        ILogger<RestartCoordinator> logger,
        ServerLifecycleLog lifecycleLog,
        IHostApplicationLifetime lifetime,
        CoreSettingsService settings,
        ServerRuntimeOptions runtimeOptions)
    {
        _logger = logger;
        _lifecycleLog = lifecycleLog;
        _lifetime = lifetime;
        _settings = settings;
        _runtimeOptions = runtimeOptions;
    }

    /// <summary>Starts the replacement. Tests replace it, so none starts a server.</summary>
    internal Func<ProcessStartInfo, Process?> StartProcess { get; init; } = Process.Start;

    public Task<RestartResult> TryRestartAsync(string reason, bool enableSelfRestart, CancellationToken cancellationToken) =>
        Task.FromResult(TryScheduleStop("Restart", "Restart already in progress.", TimeSpan.FromMilliseconds(500), cancellationToken, () =>
        {
            _lifecycleLog.RestartRequested(reason);
            if (enableSelfRestart)
            {
                // Launch the replacement only after we have fully stopped listening, otherwise the
                // replacement process can race and exit with "address already in use" (observed on Linux).
                _lifetime.ApplicationStopped.Register(LaunchReplacement);
            }
        }));

    public Task<RestartResult> TryStopAsync(string reason, CancellationToken cancellationToken) =>
        Task.FromResult(TryScheduleStop(
            "Stop",
            "A lifecycle operation is already in progress.",
            TimeSpan.FromMilliseconds(300),
            cancellationToken,
            () => _logger.LogEntry(LogLevel.Information, Fields("Stop"), "Server stop requested ({Reason}).", reason)));

    /// <summary>
    /// Stops the server <paramref name="delay"/> after <paramref name="request"/> logs the request, unless a restart
    /// or stop is already under way, and answers for <paramref name="action"/>, a restart or a stop.
    /// </summary>
    private RestartResult TryScheduleStop(string action, string busy, TimeSpan delay, CancellationToken cancellationToken, Action request)
    {
        if (Interlocked.Exchange(ref _restartInProgress, 1) == 1)
        {
            return new RestartResult(false, busy);
        }

        var accepted = false;
        try
        {
            request();
            _ = Task.Run(async () =>
            {
                try
                {
                    await Task.Delay(delay, cancellationToken);
                }
                catch (OperationCanceledException)
                {
                }
                finally
                {
                    _lifetime.StopApplication();
                }
            }, CancellationToken.None);

            accepted = true;
            return new RestartResult(true, $"{action} scheduled.");
        }
        catch (Exception ex)
        {
            _logger.LogEntry(LogLevel.Warning, Fields("ScheduleStop"), ex, "{Action} request failed before scheduling shutdown.", action);
            return new RestartResult(false, $"{action} failed before scheduling.");
        }
        finally
        {
            if (!accepted)
            {
                Interlocked.Exchange(ref _restartInProgress, 0);
            }
        }
    }

    private static ServerLogFields Fields(string operation) => new(ServerLogCategory.Lifecycle, "lifecycle", operation);

    /// <summary>Starts the server again, once this one has stopped.</summary>
    internal void LaunchReplacement()
    {
        try
        {
            var webRuntime = _settings.GetWebRuntimeSettings();
            var listenUrl = ServerAppHost.BuildListenUrlFromWebRuntime(webRuntime, _runtimeOptions.ListenUrl);
            var requireAuth = !string.Equals(webRuntime.AuthMode, "Off", StringComparison.OrdinalIgnoreCase);
            var start = ReplacementStartInfo(
                Environment.ProcessPath ?? throw new InvalidOperationException("The server's own path isn't known."),
                Assembly.GetEntryAssembly()?.Location,
                listenUrl);
            start.Environment["CoreServer__ListenUrl"] = listenUrl;
            start.Environment["CoreServer__BindOnLan"] = webRuntime.BindOnLan ? "true" : "false";
            start.Environment["CoreServer__RequireAuth"] = requireAuth ? "true" : "false";
            start.Environment["CoreServer__PairingToken"] = !requireAuth
                ? string.Empty
                : string.IsNullOrWhiteSpace(webRuntime.SharedToken) ? _runtimeOptions.PairingToken : webRuntime.SharedToken.Trim();
            start.Environment["CoreServer__TrustLocalhost"] = _runtimeOptions.TrustLocalhost ? "true" : "false";

            using var replacement = StartProcess(start);
            _logger.LogEntry(LogLevel.Information, Fields("LaunchReplacement"), "The replacement server was started.");
        }
        catch (Exception ex)
        {
            _logger.LogEntry(LogLevel.Warning, Fields("LaunchReplacement"), ex, "The replacement server couldn't be started, so the restart only stopped this one.");
        }
    }

    /// <summary>
    /// How the replacement is started, without this run's console. Its entries go to <c>last.log</c>.
    /// </summary>
    internal static ProcessStartInfo ReplacementStartInfo(string processPath, string? entryAssemblyPath, string listenUrl)
    {
        string[] command = IsDotnetHostExecutable(processPath)
            ? [processPath, string.IsNullOrWhiteSpace(entryAssemblyPath) ? throw new InvalidOperationException("The server's own assembly isn't known.") : entryAssemblyPath]
            : [processPath];

        // Pipes wouldn't do off Windows: they close when this run ends, so whatever the replacement starts without
        // its own redirects, such as a browser or a file manager, would fail to write to them, and until then a full
        // pipe would stop the replacement. The null device takes everything. On Windows, CreateNoWindow is enough.
        // Each argument is a word of its own after the script, never part of its text.
        const string detached = "exec \"$@\" </dev/null >/dev/null 2>&1";
        ProcessStartInfo start;
        if (OperatingSystem.IsWindows())
        {
            start = new ProcessStartInfo(command[0], command[1..]);
        }
        else if (command.Length == 1)
        {
            start = new ProcessStartInfo("/bin/sh", ["-c", detached, "sh", .. command]);
        }
        else
        {
            // When running via `dotnet ...dll`, Linux can race: we start the replacement before the
            // current process releases its listen port, and the replacement immediately exits.
            // Wait until the listen port is actually free before launching the replacement.
            var listenUri = new Uri(listenUrl);
            var host = listenUri.Host is "0.0.0.0" or "::" ? "127.0.0.1" : listenUri.Host;
            const string waitForPort = "for i in {1..80}; do (echo > \"/dev/tcp/$1/$2\") >/dev/null 2>&1 && sleep 0.1 || break; done; shift 2; ";
            start = new ProcessStartInfo("/bin/bash", ["-c", waitForPort + detached, "bash", host, $"{listenUri.Port}", .. command]);
        }

        start.WorkingDirectory = Environment.CurrentDirectory;
        start.UseShellExecute = false;
        start.CreateNoWindow = true;
        return start;
    }

    private static bool IsDotnetHostExecutable(string processPath)
    {
        var name = Path.GetFileNameWithoutExtension(processPath);
        return string.Equals(name, "dotnet", StringComparison.OrdinalIgnoreCase);
    }
}

internal sealed record RestartResult(bool Accepted, string Message);
