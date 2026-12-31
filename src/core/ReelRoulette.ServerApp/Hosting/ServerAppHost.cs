using Microsoft.Extensions.FileProviders;
using ReelRoulette.Server.Auth;
using ReelRoulette.Server.Contracts;
using ReelRoulette.Server.Hosting;
using ReelRoulette.Server.Services;

namespace ReelRoulette.ServerApp.Hosting;

/// <summary>Builds the server app, with everything but its tray, so it can run without one.</summary>
internal static class ServerAppHost
{
    /// <summary>
    /// Builds the server app, ready to run: its log, settings, services, and routes, with its library open. Once it
    /// runs, the .NET host logs a failure to start, such as a listen port already in use. This logs an earlier one.
    /// </summary>
    internal static WebApplication Build(string[] args)
    {
        // The only instances: everything that logs shares the log, and core-settings.json loads once, for here and the host.
        var serverLog = new ServerLogService(ServerDataPaths.DataDirectory());
        serverLog.EnforceRetention();
        try
        {
            return Build(args, serverLog);
        }
        catch (Exception ex)
        {
            using var logging = LoggingBeforeHost(serverLog);
            logging.CreateLogger(typeof(ServerAppHost).FullName!)
                .LogEntry(LogLevel.Error, new(ServerLogCategory.Lifecycle, "lifecycle", "Start"), ex, "The server couldn't start.");
            throw;
        }
    }

    private static WebApplication Build(string[] args, ServerLogService serverLog)
    {
        // Content root defaults to cwd; XDG autostart and desktop shortcuts often start with $HOME or / as cwd.
        // Pin to the install directory so appsettings.json, wwwroot, and related files resolve for packaged runs.
        var builder = WebApplication.CreateBuilder(new WebApplicationOptions
        {
            Args = args,
            ContentRootPath = AppContext.BaseDirectory
        });
        var runtimeOptions = ServerRuntimeOptions.FromConfiguration(builder.Configuration);
        // The settings load before the host has any logging, since they set its minimum level.
        var settings = new CoreSettingsService(runtimeOptions, LoggingBeforeHost(serverLog).CreateLogger<CoreSettingsService>());
        serverLog.MinimumLevel = settings.MinimumLogLevel;
        var startupWebRuntime = settings.GetWebRuntimeSettings();
        ApplyWebRuntimeSettingsToRuntimeOptions(runtimeOptions, startupWebRuntime);
        var serverAppOptions = ServerAppOptions.FromConfiguration(builder.Configuration);

        builder.Logging.AddServerLog(serverLog);
        builder.WebHost.UseUrls(runtimeOptions.ListenUrl);
        builder.Services.AddSingleton(runtimeOptions);
        builder.Services.AddSingleton(serverLog);
        builder.Services.AddSingleton(settings);
        builder.Services.AddSingleton(serverAppOptions);
        builder.Services.AddSingleton<ServerLifecycleLog>();
        builder.Services.AddSingleton<RestartCoordinator>();
        builder.Services.AddSingleton<UpdateService>();
        builder.Services.AddSingleton<IServerUpdateChannelCoordinator>(sp => sp.GetRequiredService<UpdateService>());
        builder.Services.AddSingleton<IFileManagerLauncher>(_ => DesktopFileManagerLauncher.Create());
        builder.Services.AddSingleton(sp => CreateStartupLaunchService(sp.GetRequiredService<ILoggerFactory>()));
        builder.Services.AddHostedService<UpdateHostedService>();
        builder.Services.AddHostedService<WebUiMdnsService>();
        builder.Services.AddReelRouletteServer();

        var app = builder.Build();
        // Before anything else logs, such as opening the library, so the kept log shows where each run starts.
        var lifecycleLog = app.Services.GetRequiredService<ServerLifecycleLog>();
        lifecycleLog.Starting(runtimeOptions.ListenUrl);

        app.MapReelRouletteEndpoints(runtimeOptions);
        MapRuntimeConfig(app, runtimeOptions, startupWebRuntime);
        MapRestartEndpoints(app, serverAppOptions);
        MapUpdateControlEndpoints(app);
        MapStartupLaunchEndpoints(app, app.Services.GetRequiredService<IStartupLaunchService>());
        MapWebUiStaticServing(app, serverAppOptions);
        app.Lifetime.ApplicationStopping.Register(lifecycleLog.Stopping);
        return app;
    }

    /// <summary>
    /// Logging to <c>last.log</c> alone, for what runs before the host's logging or without it. It passes every level on,
    /// and the log leaves out those below its minimum.
    /// </summary>
    private static LoggerFactory LoggingBeforeHost(ServerLogService serverLog) => new([new ServerLogProvider(serverLog)]);

    private static IStartupLaunchService CreateStartupLaunchService(ILoggerFactory loggerFactory)
    {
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

        return new HeadlessStartupLaunchService(loggerFactory.CreateLogger<HeadlessStartupLaunchService>());
    }

    private static void MapRuntimeConfig(
        WebApplication app,
        ServerRuntimeOptions runtimeOptions,
        WebRuntimeSettingsSnapshot startupWebRuntime)
    {
        app.MapGet("/runtime-config.json", (HttpContext context, ServerSessionStore sessions) =>
            WebRuntimeConfig.Serve(context, runtimeOptions, startupWebRuntime, sessions));
    }

    private static void MapUpdateControlEndpoints(WebApplication app)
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

    private static void MapRestartEndpoints(WebApplication app, ServerAppOptions options)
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

    private static void MapStartupLaunchEndpoints(WebApplication app, IStartupLaunchService startupLaunchService)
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

    // The server always serves the WebUI, since the admin section lives there. Without its files, last.log says what's
    // missing.
    private static void MapWebUiStaticServing(WebApplication app, ServerAppOptions options)
    {
        var staticRoot = WebUiStaticServing.ExpectedRoot(app.Environment.ContentRootPath, options.WebUiStaticRootPath);
        WebUiStaticServing.WarnIfMissing(staticRoot, app.Logger);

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

    private static void ApplyWebRuntimeSettingsToRuntimeOptions(ServerRuntimeOptions options, WebRuntimeSettingsSnapshot webRuntime)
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

    internal static string BuildListenUrlFromWebRuntime(WebRuntimeSettingsSnapshot webRuntime, string fallbackListenUrl)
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

internal sealed class ServerAppOptions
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

internal sealed class StartupLaunchUpdateRequest
{
    public bool LaunchServerOnStartup { get; set; }
}
