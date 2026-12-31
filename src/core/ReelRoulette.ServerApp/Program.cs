using ReelRoulette.ServerApp.Hosting;
using ReelRoulette.Server.Hosting;
using ReelRoulette.Server.Services;
using Velopack;

// Velopack re-invokes this executable with hook arguments during install, update, and uninstall; run before port binding, disk writes, tray init, or native loads — hook invocations exit the process (the log and CoreSettingsService must not run on hooks).
VelopackApp.Build().Run();

// Linux/DBus tray teardown can surface TaskCanceledException on a thread-pool continuation; mark as observed so the host does not print an unhandled exception on shutdown.
TaskScheduler.UnobservedTaskException += (_, e) =>
{
    if (IsLinuxTrayShutdownNoiseException(e.Exception))
    {
        e.SetObserved();
    }
};

try
{
    await RunAsync(args);
}
catch (OperationCanceledException ex) when (IsExpectedLinuxShutdownCancellation(ex))
{
    Console.Error.WriteLine($"Ignoring expected Linux shutdown cancellation: {ex.Message}");
}

static async Task RunAsync(string[] args)
{
        var app = ServerAppHost.Build(args);
        await using var hostUi = CreateHostUi(app);
        app.Lifetime.ApplicationStarted.Register(() =>
        {
            hostUi.Start();
            try
            {
                LinuxAppImageRegistrationService.TryRegisterInBackground(app.Logger);
            }
            catch (Exception ex)
            {
                app.Logger.LogEntry(LogLevel.Debug, new(ServerLogCategory.Lifecycle, "lifecycle", "RegisterMenuEntry"), ex, "Linux AppImage menu registration could not be scheduled (non-fatal).");
            }
        });

        app.Lifetime.ApplicationStopping.Register(() =>
        {
            // Complete tray/DBus teardown before the web host finishes stopping. Fire-and-forget StopAsync races
            // Avalonia shutdown and can yield unhandled TaskCanceledException and non-zero exit on Linux.
            try
            {
                using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(45));
                hostUi.StopAsync(cts.Token).GetAwaiter().GetResult();
            }
            catch (OperationCanceledException ex) when (IsExpectedLinuxShutdownCancellation(ex))
            {
            }
            catch (OperationCanceledException)
            {
                app.Logger.LogEntry(LogLevel.Warning, new(ServerLogCategory.Lifecycle, "tray", "StopTray"), "Host UI stop timed out during shutdown; continuing host teardown.");
            }
            catch (Exception ex)
            {
                app.Logger.LogEntry(LogLevel.Debug, new(ServerLogCategory.Lifecycle, "tray", "StopTray"), ex, "Host UI stop completed with a non-fatal error.");
            }
        });

        await app.RunAsync();
}

static bool IsLinuxTrayShutdownNoiseException(Exception exception)
{
    if (exception is AggregateException agg)
    {
        var inners = agg.Flatten().InnerExceptions;
        if (inners.Count == 0)
        {
            return false;
        }

        foreach (var inner in inners)
        {
            if (inner is not OperationCanceledException oce || !IsExpectedLinuxShutdownCancellation(oce))
            {
                return false;
            }
        }

        return true;
    }

    return exception is OperationCanceledException single && IsExpectedLinuxShutdownCancellation(single);
}

static bool IsExpectedLinuxShutdownCancellation(OperationCanceledException ex)
{
    if (!OperatingSystem.IsLinux())
    {
        return false;
    }

    for (Exception? e = ex; e is not null; e = e.InnerException)
    {
        var stack = e.StackTrace ?? string.Empty;
        if (stack.Contains("Tmds.DBus.Protocol", StringComparison.Ordinal) ||
            stack.Contains("Avalonia.Threading", StringComparison.Ordinal))
        {
            return true;
        }
    }

    return false;
}

static IHostUi CreateHostUi(WebApplication app)
{
        var loggerFactory = app.Services.GetRequiredService<ILoggerFactory>();
        var runtimeOptions = app.Services.GetRequiredService<ServerRuntimeOptions>();
        var serverAppOptions = app.Services.GetRequiredService<ServerAppOptions>();
        var startupLaunchService = app.Services.GetRequiredService<IStartupLaunchService>();
        var appUrl = BuildAppUrl(runtimeOptions.ListenUrl);
        var sharedIconPath = ResolveSharedIconPath(app.Environment.ContentRootPath);

        if (SupportsTrayHostUi())
        {
            return new AvaloniaTrayHostUi(
                loggerFactory.CreateLogger<AvaloniaTrayHostUi>(),
                app.Services.GetRequiredService<ServerLogService>(),
                appUrl,
                sharedIconPath,
                onRefreshLibrary: cancellationToken =>
                {
                    var result = app.Services.GetRequiredService<RefreshPipelineService>().TryStartManual();
                    return Task.FromResult((result.Accepted, result.Message ?? ""));
                },
                onRestart: async cancellationToken =>
                {
                    var coordinator = app.Services.GetRequiredService<RestartCoordinator>();
                    var result = await coordinator.TryRestartAsync("tray-menu-restart", serverAppOptions.EnableSelfRestart, cancellationToken);
                    return (result.Accepted, result.Message);
                },
                onStop: async cancellationToken =>
                {
                    var coordinator = app.Services.GetRequiredService<RestartCoordinator>();
                    var result = await coordinator.TryStopAsync("tray-menu-stop", cancellationToken);
                    return (result.Accepted, result.Message);
                },
                getStartupLaunchStatus: cancellationToken =>
                {
                    return startupLaunchService.GetStatusAsync(cancellationToken);
                },
                setStartupLaunchEnabled: (enabled, cancellationToken) =>
                {
                    return startupLaunchService.SetEnabledAsync(enabled, "tray-menu-toggle", cancellationToken);
                });
        }

        return new HeadlessHostUi();
}

static bool SupportsTrayHostUi()
{
    return OperatingSystem.IsWindows() ||
           OperatingSystem.IsMacOS() ||
           (OperatingSystem.IsLinux() && LinuxDesktop.IsPresent(Environment.GetEnvironmentVariable));
}

// The address the tray's Open ReelRoulette opens: ReelRoulette's main page on this machine.
static string BuildAppUrl(string listenUrl)
{
        if (!Uri.TryCreate(listenUrl, UriKind.Absolute, out var uri))
        {
            return "http://localhost:45123/";
        }

        var host = uri.Host is "0.0.0.0" or "::" ? "localhost" : uri.Host;
        return new UriBuilder(uri.Scheme, host, uri.Port) { Path = "/" }.Uri.ToString();
}

static string ResolveSharedIconPath(string contentRootPath)
{
        var localPath = Path.Combine(AppContext.BaseDirectory, "app.ico");
        if (File.Exists(localPath))
        {
            return localPath;
        }

        return Path.GetFullPath(Path.Combine(contentRootPath, "..", "..", "..", "assets", "logo", "app.ico"));
}
