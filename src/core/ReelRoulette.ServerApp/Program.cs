using System.Diagnostics;
using System.Reflection;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.Extensions.FileProviders;
using ReelRoulette.ServerApp;
using ReelRoulette.ServerApp.Hosting;
using ReelRoulette.Server.Auth;
using ReelRoulette.Server.Contracts;
using ReelRoulette.Server.Hosting;
using ReelRoulette.Server.Services;
using Velopack;

// Velopack re-invokes this executable with hook arguments during install, update, and uninstall; run before port binding, disk writes, tray init, or native loads — hook invocations exit the process (ResetServerLastLog and CoreSettingsService must not run on hooks).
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
        // Content root defaults to cwd; XDG autostart and desktop shortcuts often start with $HOME or / as cwd.
        // Pin to the install directory so appsettings.json, wwwroot, and related files resolve for packaged/portable runs.
        var builder = WebApplication.CreateBuilder(new WebApplicationOptions
        {
            Args = args,
            ContentRootPath = AppContext.BaseDirectory
        });
        var runtimeOptions = ServerRuntimeOptions.FromConfiguration(builder.Configuration);
        // last.log starts empty before the settings load, so a warning about a settings file that couldn't be read stays.
        ServerAppRuntimeHelpers.ResetServerLastLog();
        // The only instance: it loads core-settings.json once, and the host serves it.
        var settings = new CoreSettingsService(runtimeOptions);
        var startupWebRuntime = settings.GetWebRuntimeSettings();
        ServerAppRuntimeHelpers.ApplyWebRuntimeSettingsToRuntimeOptions(runtimeOptions, startupWebRuntime);
        var serverAppOptions = ServerAppOptions.FromConfiguration(builder.Configuration);

        builder.WebHost.UseUrls(runtimeOptions.ListenUrl);
        builder.Services.AddSingleton(runtimeOptions);
        builder.Services.AddSingleton(settings);
        builder.Services.AddSingleton(serverAppOptions);
        builder.Services.AddSingleton<RestartCoordinator>();
        builder.Services.AddSingleton<UpdateService>();
        builder.Services.AddSingleton<IServerUpdateChannelCoordinator>(sp => sp.GetRequiredService<UpdateService>());
        builder.Services.AddSingleton<IFileManagerLauncher>(_ => DesktopFileManagerLauncher.Create());
        builder.Services.AddHostedService<UpdateHostedService>();
        builder.Services.AddHostedService<WebUiMdnsService>();
        builder.Services.AddReelRouletteServer();
        builder.Services.Configure<FormOptions>(options =>
        {
            options.MultipartBodyLengthLimit = 512L * 1024 * 1024;
        });

        var app = builder.Build();
        app.MapReelRouletteEndpoints(runtimeOptions);

        var startupLaunchService = CreateStartupLaunchService(app);

        MapRuntimeConfig(app, runtimeOptions, startupWebRuntime);
        app.MapGet("/recovery", RecoveryPage.Serve);
        MapRestartEndpoints(app, serverAppOptions);
        MapUpdateControlEndpoints(app);
        MapStartupLaunchEndpoints(app, startupLaunchService);
        MapWebUiStaticServing(app, serverAppOptions);

        await using var hostUi = CreateHostUi(app, runtimeOptions, serverAppOptions, startupLaunchService);
        app.Lifetime.ApplicationStarted.Register(() =>
        {
            app.Logger.LogInformation("ReelRoulette.ServerApp started on {ListenUrl}", runtimeOptions.ListenUrl);
            hostUi.Start();
            try
            {
                LinuxAppImageRegistrationService.TryRegisterInBackground(app.Logger);
            }
            catch (Exception ex)
            {
                app.Logger.LogDebug(ex, "Linux AppImage menu registration could not be scheduled (non-fatal).");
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
                app.Logger.LogWarning("Host UI stop timed out during shutdown; continuing host teardown.");
            }
            catch (Exception ex)
            {
                app.Logger.LogDebug(ex, "Host UI stop completed with a non-fatal error.");
            }

            app.Logger.LogInformation("ReelRoulette.ServerApp is shutting down.");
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

static IHostUi CreateHostUi(
    WebApplication app,
    ServerRuntimeOptions runtimeOptions,
    ServerAppOptions serverAppOptions,
    IStartupLaunchService startupLaunchService)
{
        var loggerFactory = app.Services.GetRequiredService<ILoggerFactory>();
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
                    var refresh = app.Services.GetRequiredService<RefreshPipelineService>();
                    var result = refresh.TryStartManual();
                    if (!result.Accepted)
                    {
                        var catalog = app.Services.GetRequiredService<LibraryCatalogHost>();
                        throw new InvalidOperationException(catalog.HasLibrary ? "Refresh is already in progress." : result.Message);
                    }

                    return Task.CompletedTask;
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

static IStartupLaunchService CreateStartupLaunchService(WebApplication app)
{
    var loggerFactory = app.Services.GetRequiredService<ILoggerFactory>();
#if WINDOWS
    if (OperatingSystem.IsWindows())
    {
        return new WindowsStartupLaunchService(loggerFactory.CreateLogger<WindowsStartupLaunchService>());
    }
#endif
    if (OperatingSystem.IsLinux())
    {
        return new LinuxXdgStartupLaunchService(loggerFactory.CreateLogger<LinuxXdgStartupLaunchService>());
    }

    return new HeadlessStartupLaunchService();
}

static bool SupportsTrayHostUi()
{
    if (OperatingSystem.IsWindows() || OperatingSystem.IsMacOS())
    {
        return true;
    }

    if (OperatingSystem.IsLinux())
    {
        var display = Environment.GetEnvironmentVariable("DISPLAY");
        var wayland = Environment.GetEnvironmentVariable("WAYLAND_DISPLAY");
        var hasSessionBus = Environment.GetEnvironmentVariable("DBUS_SESSION_BUS_ADDRESS");
        return !string.IsNullOrWhiteSpace(display) ||
               !string.IsNullOrWhiteSpace(wayland) ||
               !string.IsNullOrWhiteSpace(hasSessionBus);
    }

    return false;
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

static void MapRuntimeConfig(
    WebApplication app,
    ServerRuntimeOptions runtimeOptions,
    WebRuntimeSettingsSnapshot startupWebRuntime)
{
    app.MapGet("/runtime-config.json", (HttpContext context, ServerSessionStore sessions) =>
        WebRuntimeConfig.Serve(context, runtimeOptions, startupWebRuntime, sessions));
}

static void MapUpdateControlEndpoints(WebApplication app)
{
    app.MapGet("/control/update/status", (UpdateService updates) => Results.Ok(updates.GetStatus()));

    app.MapPost("/control/update/check", async (UpdateService updates, CancellationToken cancellationToken) =>
    {
        var result = await updates.CheckForUpdatesAsync(cancellationToken).ConfigureAwait(false);
        return Results.Ok(result);
    });

    app.MapPost("/control/update/download", async (UpdateService updates, CancellationToken cancellationToken) =>
    {
        var result = await updates.DownloadAvailableUpdateAsync(cancellationToken).ConfigureAwait(false);
        return Results.Ok(result);
    });

    app.MapPost("/control/update/apply", (UpdateService updates) =>
    {
        var result = updates.ApplyDownloadedUpdate();
        return Results.Ok(result);
    });
}

static void MapRestartEndpoints(WebApplication app, ServerAppOptions options)
{
    app.MapPost("/control/restart", async (HttpContext context, RestartCoordinator restarter) =>
    {
        var result = await restarter.TryRestartAsync("control-requested", options.EnableSelfRestart, context.RequestAborted);
        return result.Accepted
            ? Results.Ok(result)
            : Results.Json(result, statusCode: StatusCodes.Status409Conflict);
    });

    app.MapPost("/control/stop", async (HttpContext context, RestartCoordinator restarter) =>
    {
        var result = await restarter.TryStopAsync("control-requested-stop", context.RequestAborted);
        return result.Accepted
            ? Results.Ok(result)
            : Results.Json(result, statusCode: StatusCodes.Status409Conflict);
    });
}

static void MapStartupLaunchEndpoints(WebApplication app, IStartupLaunchService startupLaunchService)
{
    app.MapGet("/control/startup", async (HttpContext context) =>
    {
        var result = await startupLaunchService.GetStatusAsync(context.RequestAborted);
        return Results.Ok(result);
    });

    app.MapPost("/control/startup", async (HttpContext context, StartupLaunchUpdateRequest request) =>
    {
        var result = await startupLaunchService.SetEnabledAsync(
            request.LaunchServerOnStartup,
            "control-requested",
            context.RequestAborted);
        return result.Accepted
            ? Results.Ok(result)
            : Results.Json(result, statusCode: StatusCodes.Status409Conflict);
    });
}

// The server always serves the WebUI, since the admin section lives there. Without its files, ReelRoulette opens on the
// recovery page, which needs none of them, and last.log says why.
static void MapWebUiStaticServing(WebApplication app, ServerAppOptions options)
{
    var staticRoot = WebUiStaticServing.ExpectedRoot(app.Environment.ContentRootPath, options.WebUiStaticRootPath);
    WebUiStaticServing.WarnIfMissing(staticRoot, app.Services.GetRequiredService<ServerLogService>());

    if (Directory.Exists(staticRoot))
    {
        app.UseDefaultFiles(new DefaultFilesOptions
        {
            FileProvider = new PhysicalFileProvider(staticRoot)
        });

        app.UseStaticFiles(new StaticFileOptions
        {
            FileProvider = new PhysicalFileProvider(staticRoot),
            OnPrepareResponse = ctx =>
            {
                if (ctx.File.Name.Equals("index.html", StringComparison.OrdinalIgnoreCase) ||
                    ctx.File.Name.Equals("sw.js", StringComparison.OrdinalIgnoreCase))
                {
                    ctx.Context.Response.Headers["Cache-Control"] = "no-store";
                }
                else if (ctx.Context.Request.Path.StartsWithSegments("/assets"))
                {
                    ctx.Context.Response.Headers["Cache-Control"] = "public, max-age=31536000, immutable";
                }
            }
        });
    }

    app.MapFallback((HttpContext context) => WebUiStaticServing.Fallback(context, staticRoot));
}

file sealed class ServerAppOptions
{
    public string? WebUiStaticRootPath { get; set; }
    public bool EnableSelfRestart { get; set; } = true;

    public static ServerAppOptions FromConfiguration(IConfiguration configuration)
    {
        var options = new ServerAppOptions();
        configuration.GetSection("ServerApp").Bind(options);
        return options;
    }
}

file sealed class StartupLaunchUpdateRequest
{
    public bool LaunchServerOnStartup { get; set; }
}

file sealed class RestartCoordinator
{
    private readonly ILogger<RestartCoordinator> _logger;
    private readonly ServerLogService _serverLog;
    private readonly IHostApplicationLifetime _lifetime;
    private readonly CoreSettingsService _settings;
    private readonly ServerRuntimeOptions _runtimeOptions;
    private int _restartInProgress;

    public RestartCoordinator(
        ILogger<RestartCoordinator> logger,
        ServerLogService serverLog,
        IHostApplicationLifetime lifetime,
        CoreSettingsService settings,
        ServerRuntimeOptions runtimeOptions)
    {
        _logger = logger;
        _serverLog = serverLog;
        _lifetime = lifetime;
        _settings = settings;
        _runtimeOptions = runtimeOptions;
    }

    public async Task<RestartResult> TryRestartAsync(string reason, bool enableSelfRestart, CancellationToken cancellationToken)
    {
        if (Interlocked.Exchange(ref _restartInProgress, 1) == 1)
        {
            return new RestartResult(false, "Restart already in progress.");
        }

        var accepted = false;
        try
        {
            _logger.LogInformation("Server restart requested ({Reason}).", reason);
            if (enableSelfRestart)
            {
                // Launch the replacement only after we have fully stopped listening, otherwise the
                // replacement process can race and exit with "address already in use" (observed on Linux).
                _lifetime.ApplicationStopped.Register(() =>
                {
                    if (TryLaunchReplacementProcess(out var launchMessage))
                    {
                        _logger.LogInformation("Replacement server process launch succeeded ({Message}).", launchMessage);
                    }
                    else
                    {
                        _logger.LogWarning(
                            "Replacement server process launch failed ({Message}); restart will behave like stop-only.",
                            launchMessage);
                        _serverLog.Append(
                            "warn",
                            $"Replacement server process launch failed ({launchMessage}); restart will behave like stop-only.");
                    }
                });
            }

            _ = Task.Run(async () =>
            {
                try
                {
                    await Task.Delay(TimeSpan.FromMilliseconds(500), cancellationToken);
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
            return new RestartResult(true, "Restart scheduled.");
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Restart request failed before scheduling shutdown.");
            return new RestartResult(false, "Restart failed before scheduling.");
        }
        finally
        {
            if (!accepted)
            {
                Interlocked.Exchange(ref _restartInProgress, 0);
            }
        }
    }

    public async Task<RestartResult> TryStopAsync(string reason, CancellationToken cancellationToken)
    {
        if (Interlocked.Exchange(ref _restartInProgress, 1) == 1)
        {
            return new RestartResult(false, "A lifecycle operation is already in progress.");
        }

        var accepted = false;
        try
        {
            _logger.LogInformation("Server stop requested ({Reason}).", reason);
            _ = Task.Run(async () =>
            {
                try
                {
                    await Task.Delay(TimeSpan.FromMilliseconds(300), cancellationToken);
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
            return new RestartResult(true, "Stop scheduled.");
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Stop request failed before scheduling shutdown.");
            return new RestartResult(false, "Stop failed before scheduling.");
        }
        finally
        {
            if (!accepted)
            {
                Interlocked.Exchange(ref _restartInProgress, 0);
            }
        }
    }

    private bool TryLaunchReplacementProcess(out string message)
    {
        message = "not-started";
        try
        {
            var webRuntime = _settings.GetWebRuntimeSettings();
            var effectiveListenUrl = ServerAppRuntimeHelpers.BuildListenUrlFromWebRuntime(webRuntime, _runtimeOptions.ListenUrl);
            var requireAuth = !string.Equals(webRuntime.AuthMode, "Off", StringComparison.OrdinalIgnoreCase);
            var pairingToken = requireAuth
                ? (string.IsNullOrWhiteSpace(webRuntime.SharedToken) ? _runtimeOptions.PairingToken : webRuntime.SharedToken!.Trim())
                : string.Empty;

            var processPath = Environment.ProcessPath;
            if (string.IsNullOrWhiteSpace(processPath))
            {
                message = "process-path-unavailable";
                return false;
            }

            string fileName;
            string arguments;
            if (IsDotnetHostExecutable(processPath))
            {
                var entryAssemblyPath = Assembly.GetEntryAssembly()?.Location;
                if (string.IsNullOrWhiteSpace(entryAssemblyPath) || !File.Exists(entryAssemblyPath))
                {
                    message = "entry-assembly-path-unavailable";
                    return false;
                }

                // When running via `dotnet ...dll`, Linux can race: we start the replacement before the
                // current process releases its listen port, and the replacement immediately exits.
                // Wait until the listen port is actually free before launching the replacement.
                if (OperatingSystem.IsWindows())
                {
                    fileName = processPath;
                    arguments = $"\"{entryAssemblyPath}\"";
                }
                else
                {
                    var waitHost = "127.0.0.1";
                    var waitPort = 45123;
                    if (Uri.TryCreate(effectiveListenUrl, UriKind.Absolute, out var listenUri))
                    {
                        waitPort = listenUri.Port > 0 ? listenUri.Port : waitPort;
                        waitHost = listenUri.Host is "0.0.0.0" or "::" ? "127.0.0.1" : listenUri.Host;
                    }

                    fileName = "/bin/bash";
                    arguments =
                        "-lc " +
                        $"\"for i in {{1..80}}; do (echo > /dev/tcp/{waitHost}/{waitPort}) >/dev/null 2>&1 && sleep 0.1 || break; done; exec \\\"{processPath}\\\" \\\"{entryAssemblyPath}\\\"\"";
                }
            }
            else
            {
                fileName = processPath;
                arguments = string.Empty;
            }

            Process.Start(new ProcessStartInfo
            {
                FileName = fileName,
                Arguments = arguments,
                WorkingDirectory = Environment.CurrentDirectory,
                UseShellExecute = false,
                CreateNoWindow = true,
                Environment =
                {
                    ["CoreServer__ListenUrl"] = effectiveListenUrl,
                    ["CoreServer__BindOnLan"] = webRuntime.BindOnLan ? "true" : "false",
                    ["CoreServer__RequireAuth"] = requireAuth ? "true" : "false",
                    ["CoreServer__PairingToken"] = pairingToken,
                    ["CoreServer__TrustLocalhost"] = _runtimeOptions.TrustLocalhost ? "true" : "false"
                }
            });

            message = "replacement-process-started";
            return true;
        }
        catch (Exception ex)
        {
            message = ex.Message;
            return false;
        }
    }

    private static bool IsDotnetHostExecutable(string processPath)
    {
        var name = Path.GetFileNameWithoutExtension(processPath);
        return string.Equals(name, "dotnet", StringComparison.OrdinalIgnoreCase);
    }
}

file sealed record RestartResult(bool Accepted, string Message);

file static class ServerAppRuntimeHelpers
{
    public static void ResetServerLastLog()
    {
        try
        {
            var appData = ServerDataPaths.DataDirectory();
            Directory.CreateDirectory(appData);
            var logPath = Path.Combine(appData, "last.log");
            File.WriteAllText(logPath, string.Empty);
        }
        catch
        {
            // Reset failures must not block startup.
        }
    }

    public static void ApplyWebRuntimeSettingsToRuntimeOptions(ServerRuntimeOptions options, WebRuntimeSettingsSnapshot webRuntime)
    {
        if (ShouldApplyPersistedListenUrl(options.ListenUrl))
        {
            options.ListenUrl = BuildListenUrlFromWebRuntime(webRuntime, options.ListenUrl);
            options.BindOnLan = webRuntime.BindOnLan;
        }

        options.RequireAuth = !string.Equals(webRuntime.AuthMode, "Off", StringComparison.OrdinalIgnoreCase);

        if (options.RequireAuth && !string.IsNullOrWhiteSpace(webRuntime.SharedToken))
        {
            options.PairingToken = webRuntime.SharedToken.Trim();
        }
    }

    private static bool ShouldApplyPersistedListenUrl(string configuredListenUrl)
    {
        if (!Uri.TryCreate(configuredListenUrl, UriKind.Absolute, out var uri))
        {
            return true;
        }

        var isDefaultPort = uri.Port == 45123;
        var isDefaultHost =
            uri.Host.Equals("localhost", StringComparison.OrdinalIgnoreCase) ||
            uri.Host.Equals("127.0.0.1", StringComparison.OrdinalIgnoreCase) ||
            uri.Host.Equals("::1", StringComparison.OrdinalIgnoreCase) ||
            uri.Host.Equals("0.0.0.0", StringComparison.OrdinalIgnoreCase);

        return isDefaultPort && isDefaultHost;
    }

    public static string BuildListenUrlFromWebRuntime(WebRuntimeSettingsSnapshot webRuntime, string fallbackListenUrl)
    {
        var scheme = "http";
        var fallbackPort = 45123;
        if (Uri.TryCreate(fallbackListenUrl, UriKind.Absolute, out var fallbackUri))
        {
            scheme = fallbackUri.Scheme;
            fallbackPort = fallbackUri.Port > 0 ? fallbackUri.Port : fallbackPort;
        }

        var host = webRuntime.BindOnLan ? "0.0.0.0" : "localhost";
        var port = webRuntime.Port > 0 ? webRuntime.Port : fallbackPort;
        return $"{scheme}://{host}:{port}";
    }
}
