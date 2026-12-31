using System.Globalization;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.StaticFiles;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Primitives;
using Microsoft.Net.Http.Headers;
using ReelRoulette.Core.Library;
using ReelRoulette.Server.Auth;
using ReelRoulette.Server.Contracts;
using ReelRoulette.Server.Services;

namespace ReelRoulette.Server.Hosting;

public static class ServerHostComposition
{
    internal const string ShowInFileManagerCapability = "api.showInFileManager";
    internal const string FileManagerErrorNotLocal = "file_manager_not_local";
    internal const string FileManagerErrorUnavailable = "file_manager_unavailable";
    internal const string FileManagerErrorItemNotFound = "file_manager_item_not_found";
    internal const string FileManagerErrorFileMissing = "file_manager_file_missing";
    internal const string FileManagerErrorFailed = "file_manager_failed";
    internal const string ErrorControlTokenRequired = "control_token_required";

    /// <summary>The reason a route that deletes files gives a caller the <c>/control</c> routes don't accept.</summary>
    internal const string FileDeletionNeedsControlToken = "Deleting files is an admin action, which needs the server's control token.";

    /// <summary>The reason the library export gives a caller the <c>/control</c> routes don't accept.</summary>
    internal const string LibraryExportNeedsControlToken = "Exporting the library is an admin action, which needs the server's control token.";

    /// <summary>The reason a library transfer route gives a caller the <c>/control</c> routes don't accept.</summary>
    internal const string LibraryTransferNeedsControlToken = "Replacing the library is an admin action, which needs the server's control token.";

    /// <summary>The reason a route that changes or checks sources gives a caller the <c>/control</c> routes don't accept.</summary>
    internal const string SourceManagementNeedsControlToken = "Managing sources is an admin action, which needs the server's control token.";
    internal const string BulkFlagFavorite = "favorite";
    internal const string BulkFlagBlacklist = "blacklist";

    /// <summary>The reason an export gives when the server couldn't write its copy of the library.</summary>
    internal const string ExportFailed = "The server couldn't write the library's export.";

    /// <summary>The reason for a 404 about an item id the catalog doesn't hold, as after a refresh removed its file.</summary>
    internal const string ItemNotInLibrary = "The file is no longer in the library.";

    /// <summary>The record-playback refusals of a <c>playedAtUtc</c> (see <see cref="ReadPlayedAt"/>).</summary>
    internal const string PlayedAtNeedsOffset = "The time in playedAtUtc needs Z or an offset, such as +02:00.";
    internal const string PlayedAtNotATime = "The time in playedAtUtc isn't a time such as 2024-05-02T21:00:00Z.";
    internal const string PlayedAtInTheFuture = "The time in playedAtUtc is later than the server's clock.";

    /// <summary>How far ahead of the server's clock a play's time may be, for clocks a few minutes apart.</summary>
    internal static readonly TimeSpan PlayedAtClockAllowance = TimeSpan.FromMinutes(5);

    /// <summary>
    /// The ISO 8601 times <c>playedAtUtc</c> takes, without their offset: a date, then a time to the minute, to the second,
    /// or to a fraction of one, up to seven digits, a tick.
    /// </summary>
    private static readonly string[] PlayedAtLocalFormats = ["yyyy-MM-dd'T'HH:mm", "yyyy-MM-dd'T'HH:mm:ss", "yyyy-MM-dd'T'HH:mm:ss.FFFFFFF"];

    /// <summary>The same times with their offset: <c>Z</c>, which is UTC, or one such as <c>+02:00</c>.</summary>
    private static readonly string[] PlayedAtFormats =
        [.. PlayedAtLocalFormats.Select(format => format + "'Z'"), .. PlayedAtLocalFormats.Select(format => format + "zzz")];

    private static readonly FileExtensionContentTypeProvider ContentTypeProvider = new();

    public static void AddReelRouletteServer(this IServiceCollection services)
    {
        services.AddSingleton(sp => OpenLibraryCatalog(
            ServerDataPaths.DataDirectory(),
            sp.GetRequiredService<CoreSettingsService>(),
            sp.GetRequiredService<ILogger<LibraryCatalogHost>>()));
        services.AddSingleton<ServerStateService>();
        services.AddSingleton<LibraryPresetService>();
        services.AddSingleton<LibraryPlaylistService>();
        // A host that loaded the settings itself, as the server app does to choose its listen URL, registers that
        // instance, and the log it wrote to, first.
        services.TryAddSingleton(_ => new ServerLogService(ServerDataPaths.DataDirectory()));
        services.TryAddSingleton(sp => new CoreSettingsService(
            sp.GetRequiredService<ServerRuntimeOptions>(),
            sp.GetRequiredService<ILogger<CoreSettingsService>>(),
            ServerDataPaths.DataDirectory()));
        services.TryAddSingleton(TimeProvider.System);
        services.AddSingleton<ServerMediaTokenStore>();
        services.AddSingleton<LibraryPlaybackService>();
        services.AddSingleton<ResumePositionService>();
        services.AddSingleton<VideoProbeService>();
        services.AddSingleton<PlaybackDecisionService>();
        services.AddSingleton<PlaybackStreamService>();
        services.AddSingleton<PlaybackSessionService>();
        services.AddSingleton<RefreshPipelineService>();
        services.AddSingleton<LibraryOperationsService>();
        services.AddSingleton<LibraryProfileService>();
        services.AddSingleton<LibrarySourceService>();
        services.AddSingleton<LibraryCatalogGate>();
        services.AddSingleton<LibraryCatalogTransferService>();
        // TMDB's client logs nothing of its own, so no log holds a request's URL.
        services.AddHttpClient(TmdbClient.HttpClientName).RemoveAllLoggers();
        services.AddSingleton<TmdbClient>();
        services.AddSingleton(_ => new MoviePosterStore(LibraryCatalogHost.LocalThumbnailDirectory()));
        services.AddSingleton<TmdbMetadataService>();
        services.AddSingleton<ServerSessionStore>();
        services.AddSingleton<ApiTelemetryService>();
        services.AddSingleton<ConnectedClientTracker>();
        services.AddHostedService(sp => sp.GetRequiredService<RefreshPipelineService>());
        services.AddHostedService(sp => sp.GetRequiredService<PlaybackStreamService>());
    }

    /// <summary>
    /// Opens the catalog as the server starts, backing up an older one before upgrading it, whatever the backup
    /// settings, as an import backs up the library it replaces: logs the outcome and, with a library, attaches the
    /// catalog backup, which takes a startup backup and backs up after each catalog write.
    /// </summary>
    internal static LibraryCatalogHost OpenLibraryCatalog(string appDataRoot, CoreSettingsService coreSettings, ILogger logger)
    {
        var fields = new ServerLogFields(ServerLogCategory.Lifecycle, "storage", "OpenCatalog");
        LibraryCatalogTransferService.DiscardStaleFiles(appDataRoot);
        var host = LibraryCatalogHost.Open(
            appDataRoot,
            databasePath => LibraryCatalogBackup.CreateUpgradeBackup(databasePath, appDataRoot, logger, TimeProvider.System));
        if (!host.HasLibrary)
        {
            // No backup is attached, so neither a backup nor rotation runs against these files.
            logger.LogEntry(LogLevel.Warning, fields, "Running without a library: {Reason}", host.UnavailableMessage);
            if (host.UnavailableDetail != null)
            {
                logger.LogEntry(LogLevel.Warning, fields, host.UnavailableError, "{Detail}", host.UnavailableDetail);
            }

            return host;
        }

        logger.LogEntry(LogLevel.Information, fields, "Opened the library catalog.");
        if (host.MigrationMessage != null)
        {
            logger.LogEntry(LogLevel.Information, fields, "{Message}", host.MigrationMessage);

            // The backups taken before an import, a restore, or an upgrade keep to their newest two, even with backups off.
            try
            {
                LibraryCatalogBackup.TrimSafetyBackupsOnly(appDataRoot);
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
            {
                logger.LogEntry(LogLevel.Warning, fields, ex, "Backups weren't rotated after the library's upgrade.");
            }
        }

        LibraryCatalogBackup.Attach(host.Session, appDataRoot, coreSettings, logger);
        return host;
    }

    /// <summary>The logger of the routes' own entries. A static class can't be a logger's type, so it's named by its own name.</summary>
    private static ILogger LoggerFor(HttpContext context) =>
        context.RequestServices?.GetService<ILoggerFactory>()?.CreateLogger(typeof(ServerHostComposition).FullName!) ?? NullLogger.Instance;

    /// <summary>The steps every request passes before its endpoint, in order.</summary>
    internal static void UseRequestPipeline(IApplicationBuilder app, ServerRuntimeOptions options)
    {
        // First, so every later step sees the client's address, scheme, and host from a proxy on this machine.
        var proxyForwarding = new ProxyForwarding(app.ApplicationServices.GetRequiredService<ILogger<ProxyForwarding>>());
        app.Use((context, next) =>
        {
            proxyForwarding.WarnIfUntrusted(context);
            return next(context);
        });
        app.UseForwardedHeaders(ProxyForwarding.CreateOptions());

        // Next, ahead of telemetry, so nothing else answers a device that remote connections refuse.
        app.Use(async (context, next) =>
        {
            var settings = context.RequestServices.GetRequiredService<CoreSettingsService>();
            if (RemoteConnectionsGate.Refuses(context, settings))
            {
                await RemoteConnectionsGate.WriteRefusalAsync(context);
                return;
            }

            await next();
        });

        app.Use(async (context, next) =>
        {
            var path = context.Request.Path.Value ?? string.Empty;
            var isApiRequest = path.StartsWith("/api", StringComparison.OrdinalIgnoreCase);
            var isControlRequest = path.StartsWith("/control", StringComparison.OrdinalIgnoreCase);
            if (isApiRequest || isControlRequest)
            {
                var telemetry = context.RequestServices.GetRequiredService<ApiTelemetryService>();
                telemetry.RecordIncoming(context.Request.Method, path);
                await next();
                telemetry.RecordOutgoing(context.Request.Method, path, context.Response.StatusCode);
                return;
            }

            await next();
        });

        // Installed whether or not API pairing is required: the control plane always needs it.
        app.Use((context, next) =>
        {
            var sessions = context.RequestServices.GetRequiredService<ServerSessionStore>();
            var settings = context.RequestServices.GetRequiredService<CoreSettingsService>();
            var logger = context.RequestServices.GetRequiredService<ILogger<ServerPairingAuthMiddleware>>();
            return new ServerPairingAuthMiddleware(next, options, sessions, settings, logger).InvokeAsync(context);
        });

        // After pairing, so a caller that is not paired still gets 401 rather than the library state. A request that may
        // read or write the catalog enters the catalog gate first, so it waits while an import replaces the catalog and
        // then sees the new one.
        app.Use(async (context, next) =>
        {
            using var entry = LibraryRouteGate.EntersCatalogGate(context.Request.Path)
                ? await context.RequestServices.GetRequiredService<LibraryCatalogGate>().EnterAsync(context.RequestAborted)
                : null;
            var catalog = context.RequestServices.GetRequiredService<LibraryCatalogHost>();
            var refusal = LibraryRouteGate.Refusal(context.Request.Path, catalog);
            if (refusal == null)
            {
                await next();
                return;
            }

            context.Response.StatusCode = StatusCodes.Status503ServiceUnavailable;
            await context.Response.WriteAsJsonAsync(new { error = refusal.Error, code = refusal.Code });
        });
    }

    public static void MapReelRouletteEndpoints(this WebApplication app, ServerRuntimeOptions options)
    {
        UseRequestPipeline(app, options);

        app.MapGet("/health", () => Results.Ok(new { status = "ok" }));

        app.MapGet("/api/pair", (HttpContext context, string? token, ServerSessionStore sessions) =>
        {
            return HandlePairRequest(context, token, options, sessions);
        });

        app.MapPost("/api/pair", (HttpContext context, PairRequest? request, ServerSessionStore sessions) =>
        {
            return HandlePairRequest(context, request?.Token, options, sessions);
        });

        app.MapPost("/control/pair", (HttpContext context, PairRequest? request, ServerSessionStore sessions, CoreSettingsService settings) =>
        {
            return HandleControlPairRequest(context, request?.Token, options, settings, sessions);
        });

        // The /control gate answers 401 to a caller it doesn't accept, so reaching this means the caller may do admin actions.
        app.MapGet("/control/access", GetControlAccess);

        app.MapGet("/api/version", GetVersion);


        app.MapGet("/control/status", GetControlStatus);

        app.MapGet("/control/playback/diagnostics", GetPlaybackDiagnostics);

        app.MapGet("/control/settings", (CoreSettingsService settings) =>
        {
            return Results.Ok(settings.GetControlRuntimeSettings());
        });

        app.MapPost("/control/settings", (HttpContext context, ControlRuntimeSettingsSnapshot snapshot, CoreSettingsService settings, ServerSessionStore sessions) =>
        {
            return UpdateControlSettings(context, snapshot, options, settings, sessions);
        });

        app.MapGet("/control/log-viewer", GetLogViewer);

        app.MapGet("/control/tmdb-settings", GetTmdbSettings);

        app.MapPost("/control/tmdb-settings", SaveTmdbToken);

        app.MapGet("/api/presets", GetPresets);

        app.MapGet("/api/sources", (LibrarySourceService sources) => Results.Ok(sources.GetSources()));

        app.MapPost("/api/sources/check-path", CheckSourcePath);

        app.MapPost("/api/sources/add", AddSource);

        app.MapPost("/api/sources/{sourceId}/update", UpdateSource);

        app.MapPost("/api/sources/{sourceId}/enabled", SetSourceEnabled);

        app.MapPost("/api/sources/{sourceId}/remove", RemoveSource);

        app.MapPost("/api/library/item", ReadLibraryItem);

        app.MapPost("/api/library/items", ReadLibraryItems);

        app.MapPost("/api/library/query", QueryLibrary);

        app.MapPost("/api/library/query-ids", QueryLibraryIds);

        app.MapPost("/api/library/item-summary", SummarizeItems);

        app.MapPost("/api/library/tmdb-fetch", FetchFromTmdb);

        app.MapPost("/api/library/delete-files", DeleteFiles);

        app.MapGet("/api/library/stats", GetLibraryStats);

        app.MapGet("/api/library/catalog-checkpoint", ExportCatalog);

        app.MapPost("/api/library/import/upload", UploadLibrary);

        app.MapPost("/api/library/import", ImportLibrary);

        app.MapPost("/api/library/import/cancel", CancelLibraryImport);

        app.MapGet("/api/library/backups", ListLibraryBackups);

        app.MapPost("/api/presets/add", AddPreset);

        app.MapPost("/api/presets/{presetId}/update", UpdatePreset);

        app.MapPost("/api/presets/{presetId}/rename", RenamePreset);

        app.MapPost("/api/presets/reorder", ReorderPresets);

        app.MapPost("/api/presets/{presetId}/delete", DeletePreset);

        app.MapGet("/api/playlists", GetPlaylists);

        app.MapPost("/api/playlists/add", AddPlaylist);

        app.MapPost("/api/playlists/{playlistId}/update", UpdatePlaylist);

        app.MapPost("/api/playlists/{playlistId}/rename", RenamePlaylist);

        app.MapPost("/api/playlists/reorder", ReorderPlaylists);

        app.MapPost("/api/playlists/{playlistId}/delete", DeletePlaylist);

        app.MapGet("/api/profiles", (LibraryProfileService profiles) => Results.Ok(profiles.GetProfileList()));

        app.MapPost("/api/profiles/add", AddProfile);

        app.MapPost("/api/profiles/{profileId}/update", UpdateProfile);

        app.MapPost("/api/profiles/{profileId}/delete", DeleteProfile);

        app.MapGet("/api/profiles/{profileId}/state", GetProfileState);

        app.MapPost("/api/profiles/{profileId}/values", SaveProfileValues);

        app.MapPost("/api/profiles/{profileId}/filter", SaveProfileFilter);

        app.MapPost("/api/profiles/visibility", SetVisibility);

        app.MapPost("/api/random", SelectRandom);

        app.MapPost("/api/random/ahead", SelectRandomAhead);

        app.MapPost("/api/random/record", RecordRandomPicks);

        app.MapPost("/api/random/cycle", GetRandomCycle);

        app.MapPost("/api/random/reset", ResetRandom);

        app.MapPost("/api/show-in-file-manager/{itemId}", ShowInFileManager);

        app.MapGet("/api/media/{token}", (HttpContext context, string token, ServerMediaTokenStore tokens, IHostApplicationLifetime lifetime) =>
            ServeMedia(context, token, tokens, lifetime.ApplicationStopping));

        // A remux or transcode session's stream, named as PlaybackStreamService names its playlist, init segment, and segments.
        app.MapGet(
            "/api/media/{token}/index.m3u8",
            (HttpContext context, string token, ServerMediaTokenStore tokens, PlaybackStreamService streams, IHostApplicationLifetime lifetime) =>
                ServeStreamPlaylist(context, token, tokens, streams, lifetime.ApplicationStopping));

        app.MapGet(
            "/api/media/{token}/init.mp4",
            (HttpContext context, string token, ServerMediaTokenStore tokens, PlaybackStreamService streams, IHostApplicationLifetime lifetime) =>
                ServeStreamInit(context, token, tokens, streams, lifetime.ApplicationStopping));

        app.MapGet(
            "/api/media/{token}/{index}.m4s",
            (HttpContext context, string token, int index, ServerMediaTokenStore tokens, PlaybackStreamService streams, IHostApplicationLifetime lifetime) =>
                ServeStreamSegment(context, token, index, tokens, streams, lifetime.ApplicationStopping));

        app.MapPost("/api/favorite", SetFavorite);

        app.MapPost("/api/blacklist", SetBlacklist);

        app.MapPost("/api/rating", SetRating);

        app.MapPost("/api/bulk/item-state", SetBulkItemState);

        app.MapPost("/api/bulk/rating", SetBulkRating);

        app.MapPost("/api/metadata", SetMetadata);

        app.MapPost("/api/bulk/metadata", SetBulkMetadata);

        app.MapPost("/api/record-playback", RecordPlayback);

        app.MapPost("/api/resume/save", SaveResumePosition);

        app.MapPost("/api/resume/clear", ClearResumePositions);

        app.MapPost("/api/playback/clear-stats", ClearPlaybackStats);

        app.MapPost("/api/playback/sessions", StartPlaybackSession);

        app.MapGet("/api/playback/sessions/{playbackSessionId}", GetPlaybackSession);

        app.MapGet("/api/playback/settings", GetPlaybackSettings);

        app.MapPost("/api/playback/settings", UpdatePlaybackSettings);

        app.MapPost("/api/tag-editor/model", (TagEditorModelRequest request, LibraryOperationsService operations) =>
        {
            var model = operations.GetTagEditorModel(request);
            return Results.Ok(model);
        });

        app.MapPost("/api/tag-editor/apply-item-tags", ApplyItemTags);

        app.MapPost("/api/tag-editor/upsert-category", UpsertCategory);

        app.MapPost("/api/tag-editor/create-tag", CreateTag);

        app.MapPost("/api/tag-editor/update-tag", UpdateTag);

        app.MapPost("/api/tag-editor/delete-tag", DeleteTag);

        app.MapPost("/api/tag-editor/delete-category", DeleteCategory);

        // It takes no body: a body parameter makes routing pass over a POST without a JSON Content-Type, such as the
        // WebUI's, for the WebUI fallback's 404.
        app.MapPost("/api/refresh/start", (RefreshPipelineService refresh) =>
        {
            var response = refresh.TryStartManual();
            if (!response.Accepted)
            {
                return Results.Json(new { error = response.Message, runId = response.RunId }, statusCode: StatusCodes.Status409Conflict);
            }

            return Results.Ok(response);
        });

        app.MapGet("/api/refresh/status", (RefreshPipelineService refresh) =>
        {
            return Results.Ok(refresh.GetStatus());
        });

        app.MapGet("/api/refresh/settings", (CoreSettingsService settings) =>
        {
            return Results.Ok(settings.GetRefreshSettings());
        });

        app.MapPost("/api/refresh/settings", UpdateRefreshSettings);

        app.MapGet("/api/backup/settings", (CoreSettingsService settings) =>
        {
            return Results.Ok(settings.GetBackupSettings());
        });

        app.MapPost("/api/backup/settings", (BackupSettingsUpdateRequest request, CoreSettingsService settings) =>
        {
            return Results.Ok(settings.UpdateBackupSettings(request));
        });

        app.MapGet("/api/resume/settings", GetResumeSettings);

        app.MapPost("/api/resume/settings", UpdateResumeSettings);

        app.MapPost("/api/duplicates/scan", (DuplicateScanRequest request, LibraryOperationsService operations) =>
        {
            return Results.Ok(operations.ScanDuplicates(request));
        });

        app.MapPost("/api/duplicates/apply", ApplyDuplicates);

        app.MapPost("/api/autotag/scan", ScanAutoTags);

        app.MapPost("/api/autotag/apply", ApplyAutoTags);

        app.MapPost("/api/logs/client", WriteClientLog);

        app.MapGet("/api/web-runtime/settings", (CoreSettingsService settings) =>
        {
            return Results.Ok(settings.GetWebRuntimeSettings());
        });

        app.MapPost("/api/web-runtime/settings", (WebRuntimeSettingsUpdateRequest request, CoreSettingsService settings) =>
        {
            return Results.Ok(settings.UpdateWebRuntimeSettings(request));
        });

        app.MapGet("/api/thumbnail/{itemId}", (HttpContext context, string itemId, RefreshPipelineService refresh) =>
            ServeThumbnail(context, itemId, refresh));

        app.MapGet("/api/poster/{itemId}", (HttpContext context, string itemId, MoviePosterStore posters) =>
            ServePoster(context, itemId, posters));

        app.MapGet("/api/events", (HttpContext context, ServerStateService state, ConnectedClientTracker clients, TimeProvider time, IHostApplicationLifetime lifetime) =>
            StreamEventsAsync(context, state, clients, time, lifetime.ApplicationStopping));
    }

    /// <summary>
    /// The server's status for admin: its clients, its API events, its library state, and when it started.
    /// </summary>
    internal static IResult GetControlStatus(
        ServerRuntimeOptions runtime,
        CoreSettingsService settings,
        ServerSessionStore sessions,
        ApiTelemetryService telemetry,
        ConnectedClientTracker clients,
        LibraryCatalogHost catalog)
    {
        var webSettings = settings.GetWebRuntimeSettings();
        var nowUtc = DateTimeOffset.UtcNow;
        var apiSessions = sessions.GetActiveSessions(ServerSessionStore.ApiScope, nowUtc);
        var controlSessions = sessions.GetActiveSessions(ServerSessionStore.ControlScope, nowUtc);
        var activeSseClients = clients.GetActiveSseClients();
        var connected = new ConnectedClientsSnapshot
        {
            ApiPairedSessions = apiSessions.Count,
            ControlPairedSessions = controlSessions.Count,
            SseSubscribers = activeSseClients.Count,
            ApiSessions = apiSessions.Select(MapSessionSnapshot).ToList(),
            ControlSessions = controlSessions.Select(MapSessionSnapshot).ToList(),
            ActiveSseClients = activeSseClients.ToList()
        };

        return Results.Ok(new ControlStatusResponse
        {
            ServerTimeUtc = nowUtc,
            StartedUtc = ServerStartedUtc,
            IsHealthy = true,
            ListenUrl = runtime.ListenUrl,
            LanExposed = webSettings.BindOnLan,
            ConnectedClients = connected,
            IncomingApiEvents = telemetry.GetIncoming(100),
            OutgoingApiEvents = telemetry.GetOutgoing(100),
            LibraryState = catalog.StateName,
            LibraryMessage = catalog.UnavailableMessage
        });
    }

    /// <summary>
    /// <c>GET /control/log-viewer</c>: a page of the entries in <c>last.log</c> and its archives that match every filter
    /// given, newest first. <c>lvl</c>, <c>cat</c>, and <c>svc</c> each take several values as repeated query keys,
    /// <c>from</c> is an instant with its offset, and <c>before</c> and <c>after</c> are positions an earlier answer gave.
    /// </summary>
    internal static IResult GetLogViewer(
        string[]? lvl,
        string[]? cat,
        string[]? svc,
        string? comp,
        string? text,
        DateTimeOffset? from,
        string? before,
        string? after,
        int? limit,
        ServerLogService logs)
    {
        if (!LogPosition.TryParse(before, out var start) || !LogPosition.TryParse(after, out var stop))
        {
            return Results.BadRequest(new { error = "The log position asked for isn't one this server gives." });
        }

        return Results.Ok(logs.Read(new LogViewerQuery
        {
            Lvl = lvl,
            Cat = cat,
            Svc = svc,
            Comp = comp,
            Text = text,
            From = from,
            Before = start,
            After = stop,
            Limit = limit ?? LogViewerQuery.DefaultLimit
        }));
    }

    /// <summary>
    /// <c>POST /api/logs/client</c>: writes a client's entry to <c>last.log</c>, or refuses it, listing every error. One
    /// below the minimum level is accepted and not written.
    /// </summary>
    internal static IResult WriteClientLog(HttpContext context, JsonElement body, ServerLogService logs)
    {
        var (entry, errors) = ClientLogEntryReader.Read(
            body,
            context.Connection.RemoteIpAddress?.ToString(),
            context.Request.Headers.UserAgent.ToString());
        if (entry is null)
        {
            return Results.BadRequest(new ClientLogRejection { Errors = errors });
        }

        logs.Write(entry);
        return Results.Ok(new { accepted = true });
    }

    /// <summary>
    /// When this server process started, which `/control/status` reports so admin can show how long it has been running.
    /// A restart, including one that applies an update, starts a new process.
    /// </summary>
    internal static readonly DateTimeOffset ServerStartedUtc = ProcessStartedUtc();

    private static DateTimeOffset ProcessStartedUtc()
    {
        try
        {
            return new DateTimeOffset(System.Diagnostics.Process.GetCurrentProcess().StartTime.ToUniversalTime(), TimeSpan.Zero);
        }
        catch (Exception ex) when (ex is InvalidOperationException or NotSupportedException or System.ComponentModel.Win32Exception)
        {
            return DateTimeOffset.UtcNow;
        }
    }

    internal const string PlaybackStreamFailedCode = "playback_stream_failed";

    // RFC 8216 requires a playlist's type, https://www.rfc-editor.org/rfc/rfc8216#section-4, and Apple's HLS authoring
    // specification recommends the segments' (item 10.4,
    // https://developer.apple.com/documentation/http-live-streaming/hls-authoring-specification-for-apple-devices).
    internal const string PlaylistContentType = "application/vnd.apple.mpegurl";
    internal const string InitSegmentContentType = "video/mp4";
    internal const string SegmentContentType = "video/iso.segment";

    /// <summary>A remux or transcode session's playlist, which lists its init segment and segments by name beside it.</summary>
    internal static Task<IResult> ServeStreamPlaylist(
        HttpContext context,
        string token,
        ServerMediaTokenStore tokens,
        PlaybackStreamService streams,
        CancellationToken serverStopping) =>
        ServeStream(
            context,
            token,
            tokens,
            serverStopping,
            PlaylistContentType,
            streams.StartRequest(token, PlaybackStreamPart.Playlist, segment: 0, Range(context)),
            cancellationToken => streams.ReadPlaylistAsync(token, cancellationToken));

    /// <summary>A remux or transcode session's init segment, which starts its run when none has started.</summary>
    internal static Task<IResult> ServeStreamInit(
        HttpContext context,
        string token,
        ServerMediaTokenStore tokens,
        PlaybackStreamService streams,
        CancellationToken serverStopping) =>
        ServeStream(
            context,
            token,
            tokens,
            serverStopping,
            InitSegmentContentType,
            streams.StartRequest(token, PlaybackStreamPart.Init, segment: 0, Range(context)),
            cancellationToken => streams.OpenInitAsync(token, cancellationToken));

    /// <summary>A remux or transcode session's segment, once its run has written it.</summary>
    internal static Task<IResult> ServeStreamSegment(
        HttpContext context,
        string token,
        int index,
        ServerMediaTokenStore tokens,
        PlaybackStreamService streams,
        CancellationToken serverStopping) =>
        ServeStream(
            context,
            token,
            tokens,
            serverStopping,
            SegmentContentType,
            streams.StartRequest(token, PlaybackStreamPart.Segment, index, Range(context)),
            cancellationToken => streams.OpenSegmentAsync(token, index, cancellationToken));

    /// <summary>The request's <c>Range</c> header, or null without one.</summary>
    private static string? Range(HttpContext context) =>
        StringValues.IsNullOrEmpty(context.Request.Headers.Range) ? null : context.Request.Headers.Range.ToString();

    /// <summary>
    /// Answers a request on a session's stream, holding its media token while the response is open, as the media route
    /// does, and logging it through <paramref name="request"/> once the response ends. An unknown token answers as the
    /// media route does, and a stream that failed with its reason. A request the player gives up on before its answer, as
    /// on a seek, gets an empty one.
    /// </summary>
    private static async Task<IResult> ServeStream(
        HttpContext context,
        string token,
        ServerMediaTokenStore tokens,
        CancellationToken serverStopping,
        string contentType,
        PlaybackStreamService.StreamRequest? request,
        Func<CancellationToken, Task<PlaybackStreamAnswer>> read)
    {
        if (!tokens.TryHoldSession(token, out var lease))
        {
            return MediaNotFound();
        }

        HoldForResponse(context, lease, serverStopping);
        FileRangeStream? body = null;
        long playlistBytes = 0;
        if (request is not null)
        {
            context.Response.OnCompleted(() =>
            {
                request.End(body?.BytesRead ?? playlistBytes, context.RequestAborted.IsCancellationRequested);
                return Task.CompletedTask;
            });
        }

        PlaybackStreamAnswer answer;
        try
        {
            answer = await read(context.RequestAborted);
        }
        catch (OperationCanceledException) when (context.RequestAborted.IsCancellationRequested)
        {
            return Results.Empty;
        }

        request?.Answered(answer);
        if (answer.Kind == PlaybackStreamAnswerKind.Failed)
        {
            return Results.Json(
                new { error = answer.Failure, code = PlaybackStreamFailedCode },
                statusCode: StatusCodes.Status503ServiceUnavailable);
        }

        if (answer.Kind != PlaybackStreamAnswerKind.Ready)
        {
            return MediaNotFound();
        }

        if (answer.Playlist is { } playlist)
        {
            playlistBytes = Encoding.UTF8.GetByteCount(playlist);
            return Results.Text(playlist, contentType);
        }

        // The response disposes the stream, letting go of the file the answer opened.
        var range = answer.Range!;
        body = new FileRangeStream(range.File, range.Offset, range.Length);
        return Results.Stream(body, contentType, enableRangeProcessing: true);
    }

    internal const string PlaybackSessionNotFound =
        "This playback session has ended, since it went unused for a while, its page started another, or the server restarted.";
    internal const string PlaybackSessionNotFoundCode = "playback_session_not_found";

    /// <summary>
    /// Starts a playback session for an item that can play, with the server's decision for the browser's hints, ending
    /// the earlier remux and transcode sessions of the page the request names, and answers it with the item and where the
    /// video was left. An item that can't play is refused with its code. It records no play: the WebUI records one through
    /// <c>POST /api/record-playback</c> once enough of the item has been watched, so a skipped file, or one that fails to
    /// load, counts none. It takes
    /// the start's ticket as the request arrives, before checking the item's file, which can be slow on a network share,
    /// so the page's starts keep the order they arrived in.
    /// </summary>
    internal static async Task<IResult> StartPlaybackSession(
        PlaybackSessionCreateRequest request,
        LibraryPlaybackService playback,
        PlaybackSessionService sessions,
        ResumePositionService resume,
        CancellationToken cancellationToken)
    {
        var ticket = sessions.TakeTicket();
        if (!playback.TryReadPlayableItem(request.ItemId, out var item, out var statusCode, out var error, out var errorCode))
        {
            return Results.Json(new { error, code = errorCode }, statusCode: statusCode);
        }

        var session = await sessions.StartAsync(
            item!,
            ApiContractMapper.MapPlaybackHints(request.Hints),
            request.PlaybackFailed,
            request.ClientId,
            request.SessionId,
            ticket,
            cancellationToken);
        var playing = LibraryPlaybackService.PlaybackResponse(item!);
        playing.ResumePosition = resume.ReadPosition(playing.ItemId);
        return Results.Ok(new PlaybackStartResponse { Session = ApiContractMapper.MapPlaybackSession(session), Item = playing });
    }

    internal static IResult GetPlaybackSession(string playbackSessionId, PlaybackSessionService sessions)
    {
        return sessions.Find(playbackSessionId) is { } session
            ? Results.Ok(ApiContractMapper.MapPlaybackSession(session))
            : Results.Json(
                new { error = PlaybackSessionNotFound, code = PlaybackSessionNotFoundCode },
                statusCode: StatusCodes.Status404NotFound);
    }

    /// <summary>The live playback sessions and the encode slots, read without counting as a use of any session.</summary>
    internal static IResult GetPlaybackDiagnostics(PlaybackSessionService sessions) =>
        Results.Ok(ApiContractMapper.MapPlaybackDiagnostics(sessions.Diagnostics()));

    internal static IResult GetPlaybackSettings(CoreSettingsService settings) => Results.Ok(settings.GetPlaybackSettings());

    /// <summary>Saves the playback settings, publishing <c>playbackSettingsChanged</c> when the save changes them.</summary>
    internal static IResult UpdatePlaybackSettings(PlaybackSettingsUpdateRequest request, CoreSettingsService settings, ServerStateService state)
    {
        var (saved, changed) = settings.UpdatePlaybackSettings(request);
        if (changed)
        {
            state.PublishExternal(PlaybackSettingsChangedPayload.EventType, new PlaybackSettingsChangedPayload { Settings = saved });
        }

        return Results.Ok(saved);
    }

    internal static IResult GetPresets(LibraryPresetService presets)
    {
        return Results.Ok(presets.GetPresets().Select(ApiContractMapper.MapPreset).ToList());
    }

    /// <summary>Adds a preset, shown in every profile.</summary>
    internal static IResult AddPreset(AddPresetRequest request, LibraryPresetService presets)
    {
        if (LibraryPresetKinds.Parse(request.Kind) is not { } kind)
        {
            return PresetKindNotValid();
        }

        var result = presets.CreatePreset(
            kind,
            request.Name,
            PresetContent(kind, request.FilterState, request.Values),
            NormalizeOptionalIdentity(request.ClientId));
        return PresetWritten(result, answersWithPreset: true);
    }

    /// <summary>
    /// Replaces what a preset holds, a filter preset keeping its stored conditions on what the request's profile hides.
    /// </summary>
    internal static IResult UpdatePreset(string presetId, UpdatePresetRequest request, LibraryPresetService presets, LibraryProfileService profiles)
    {
        // The write refuses a preset that is gone.
        var kind = presets.KindOf(presetId) ?? LibraryPresetKind.Filter;
        var result = presets.UpdatePreset(
            presetId,
            PresetContent(kind, request.FilterState, request.Values),
            NormalizeOptionalIdentity(request.ClientId),
            profiles.ResolveView(request.ProfileId));
        return PresetWritten(result, answersWithPreset: true);
    }

    internal static IResult RenamePreset(string presetId, RenamePresetRequest request, LibraryPresetService presets)
    {
        var result = presets.RenamePreset(presetId, request.Name, NormalizeOptionalIdentity(request.ClientId));
        return PresetWritten(result, answersWithPreset: true);
    }

    internal static IResult ReorderPresets(ReorderPresetsRequest request, LibraryPresetService presets)
    {
        if (LibraryPresetKinds.Parse(request.Kind) is not { } kind)
        {
            return PresetKindNotValid();
        }

        var result = presets.ReorderPresets(kind, request.PresetIds, NormalizeOptionalIdentity(request.ClientId));
        return PresetWritten(result, answersWithPreset: false);
    }

    /// <summary>Deletes a preset, publishing <c>profilesChanged</c> too when a profile hid it.</summary>
    internal static IResult DeletePreset(string presetId, DeletePresetRequest? body, LibraryPresetService presets, LibraryProfileService profiles)
    {
        var clientId = NormalizeOptionalIdentity(body?.ClientId);
        var result = profiles.WriteTrackingVisibility(() => presets.DeletePreset(presetId, clientId), clientId);
        return PresetWritten(result, answersWithPreset: false);
    }

    /// <summary>
    /// Answers a preset write with the preset as written, or an empty 200 for a reorder or a delete. A refusal or a
    /// write the catalog didn't take answers with the server's reason.
    /// </summary>
    private static IResult PresetWritten(PresetWriteResult result, bool answersWithPreset)
    {
        if (result.Status == PresetWriteStatus.Done)
        {
            return answersWithPreset && result.Preset != null
                ? Results.Ok(ApiContractMapper.MapPreset(result.Preset))
                : Results.Ok();
        }

        var statusCode = result.Status switch
        {
            PresetWriteStatus.NotFound => StatusCodes.Status404NotFound,
            PresetWriteStatus.NameTaken or PresetWriteStatus.FilterTaken or PresetWriteStatus.OrderMismatch => StatusCodes.Status409Conflict,
            PresetWriteStatus.NotSaved => StatusCodes.Status500InternalServerError,
            // No name, a filter or values that aren't an object, or the default filter.
            _ => StatusCodes.Status400BadRequest
        };
        return Results.Json(new { error = result.Error }, statusCode: statusCode);
    }

    /// <summary>What a preset request holds for a preset of this kind.</summary>
    private static JsonElement? PresetContent(LibraryPresetKind kind, JsonElement? filterState, JsonElement? values) =>
        kind == LibraryPresetKind.Filter ? filterState : values;

    private static IResult PresetKindNotValid() => Results.BadRequest(new { error = "kind must be filter, settings, or randomization" });

    /// <summary>Every playlist in order, each as the query's profile shows it.</summary>
    internal static IResult GetPlaylists(string? profileId, LibraryPlaylistService playlists, LibraryProfileService profiles)
    {
        return Results.Ok(playlists.GetPlaylists(profiles.ResolveView(profileId)).Select(ApiContractMapper.MapPlaylist).ToList());
    }

    /// <summary>Adds a playlist, shown in every profile.</summary>
    internal static IResult AddPlaylist(AddPlaylistRequest request, LibraryPlaylistService playlists, LibraryProfileService profiles)
    {
        var result = playlists.CreatePlaylist(
            request.Name,
            request.ItemIds,
            request.FilterPresetId,
            profiles.ResolveView(request.ProfileId),
            NormalizeOptionalIdentity(request.ClientId));
        return PlaylistWritten(result);
    }

    /// <summary>Replaces a playlist's entries, its filter preset, or both.</summary>
    internal static IResult UpdatePlaylist(
        string playlistId,
        UpdatePlaylistRequest request,
        LibraryPlaylistService playlists,
        LibraryProfileService profiles)
    {
        var result = playlists.UpdatePlaylist(
            playlistId,
            request.ItemIds,
            replacesFilterPreset: request.FilterPreset != null,
            request.FilterPreset?.PresetId,
            profiles.ResolveView(request.ProfileId),
            NormalizeOptionalIdentity(request.ClientId));
        return PlaylistWritten(result);
    }

    internal static IResult RenamePlaylist(
        string playlistId,
        RenamePlaylistRequest request,
        LibraryPlaylistService playlists,
        LibraryProfileService profiles)
    {
        var result = playlists.RenamePlaylist(
            playlistId,
            request.Name,
            profiles.ResolveView(request.ProfileId),
            NormalizeOptionalIdentity(request.ClientId));
        return PlaylistWritten(result);
    }

    internal static IResult ReorderPlaylists(ReorderPlaylistsRequest request, LibraryPlaylistService playlists)
    {
        return PlaylistWritten(playlists.ReorderPlaylists(request.PlaylistIds, NormalizeOptionalIdentity(request.ClientId)));
    }

    /// <summary>Deletes a playlist, publishing <c>profilesChanged</c> too when a profile hid it.</summary>
    internal static IResult DeletePlaylist(
        string playlistId,
        DeletePlaylistRequest? body,
        LibraryPlaylistService playlists,
        LibraryProfileService profiles)
    {
        var clientId = NormalizeOptionalIdentity(body?.ClientId);
        return PlaylistWritten(profiles.WriteTrackingVisibility(() => playlists.DeletePlaylist(playlistId, clientId), clientId));
    }

    /// <summary>
    /// Answers a playlist write with the playlist as the request's profile shows it, or an empty 200 for a reorder or a
    /// delete. A refusal or a write the catalog didn't take answers with the server's reason.
    /// </summary>
    private static IResult PlaylistWritten(PlaylistWriteResult result)
    {
        if (result.Status == PlaylistWriteStatus.Done)
        {
            return result.Playlist != null ? Results.Ok(ApiContractMapper.MapPlaylist(result.Playlist)) : Results.Ok();
        }

        var statusCode = result.Status switch
        {
            PlaylistWriteStatus.NotFound => StatusCodes.Status404NotFound,
            PlaylistWriteStatus.NameTaken or PlaylistWriteStatus.OrderMismatch => StatusCodes.Status409Conflict,
            PlaylistWriteStatus.NotSaved => StatusCodes.Status500InternalServerError,
            PlaylistWriteStatus.NameMissing => StatusCodes.Status400BadRequest,
            _ => throw new ArgumentOutOfRangeException(nameof(result), result.Status, "Not a playlist refusal.")
        };
        return Results.Json(new { error = result.Error }, statusCode: statusCode);
    }

    internal static IResult AddProfile(AddProfileRequest request, LibraryProfileService profiles)
    {
        var result = profiles.CreateProfile(
            request.Name,
            request.Color,
            request.FollowsAllSources,
            request.SourceIds,
            NormalizeOptionalIdentity(request.ClientId),
            HiddenLists(request.HiddenTagIds, request.HiddenCategoryIds, request.HiddenPresetIds, request.HiddenPlaylistIds));
        return ProfileWritten(result, answersWithProfile: true);
    }

    internal static IResult UpdateProfile(string profileId, UpdateProfileRequest request, LibraryProfileService profiles)
    {
        var update = new ProfileUpdate
        {
            Name = request.Name,
            Color = request.Color,
            FollowsAllSources = request.FollowsAllSources,
            SourceIds = request.SourceIds,
            DefaultFilter = request.DefaultFilter,
            Hidden = HiddenLists(request.HiddenTagIds, request.HiddenCategoryIds, request.HiddenPresetIds, request.HiddenPlaylistIds)
        };
        return ProfileWritten(profiles.UpdateProfile(profileId, update, NormalizeOptionalIdentity(request.ClientId)), answersWithProfile: true);
    }

    internal static IResult DeleteProfile(string profileId, DeleteProfileRequest? body, LibraryProfileService profiles)
    {
        return ProfileWritten(profiles.DeleteProfile(profileId, NormalizeOptionalIdentity(body?.ClientId)), answersWithProfile: false);
    }

    /// <summary>What a profile keeps for its devices, which a page reads as it loads and as it switches profile.</summary>
    internal static IResult GetProfileState(string profileId, LibraryProfileService profiles)
    {
        return profiles.ReadState(profileId) is { } state ? Results.Ok(ApiContractMapper.MapProfileState(state)) : ProfileGone();
    }

    /// <summary>
    /// Changes some of a profile's settings or randomization options, or with <c>replacesAll</c> replaces every one and
    /// remembers the preset they came from, answering an empty 200.
    /// </summary>
    internal static IResult SaveProfileValues(string profileId, SaveProfileValuesRequest request, LibraryProfileService profiles)
    {
        if (ValuesKind(request.Kind) is not { } kind)
        {
            return ValuesKindNotValid();
        }

        var result = request.ReplacesAll
            ? profiles.ReplaceValues(profileId, kind, request.Values, request.PresetId)
            : profiles.SaveValues(profileId, kind, request.Values);
        return ProfileWritten(result, answersWithProfile: false);
    }

    /// <summary>Saves a profile's current filter, or null for its default filter, answering an empty 200.</summary>
    internal static IResult SaveProfileFilter(string profileId, SaveProfileFilterRequest request, LibraryProfileService profiles) =>
        ProfileWritten(profiles.SaveFilter(profileId, request.Filter), answersWithProfile: false);

    /// <summary>The kind of values a profile keeps that has this name, or null when it isn't one.</summary>
    private static LibraryPresetKind? ValuesKind(string? name) =>
        LibraryPresetKinds.Parse(name) is { } kind and not LibraryPresetKind.Filter ? kind : null;

    private static IResult ValuesKindNotValid() => Results.BadRequest(new { error = "kind must be settings or randomization" });

    private static IResult ProfileGone() => Results.NotFound(new { error = LibraryProfileService.ProfileGone });

    /// <summary>Sets the visibility of the tags, categories, presets, and playlists named, answering an empty 200.</summary>
    internal static IResult SetVisibility(SetVisibilityRequest request, LibraryProfileService profiles)
    {
        if (request.Changes is not { Count: > 0 } changes)
        {
            return Results.BadRequest(new { error = "changes is required" });
        }

        var writes = new List<VisibilityWrite>();
        foreach (var change in changes)
        {
            LibraryCatalogVisibilityKind? kind = change.Kind?.Trim().ToLowerInvariant() switch
            {
                "tag" => LibraryCatalogVisibilityKind.Tag,
                "category" => LibraryCatalogVisibilityKind.Category,
                "preset" => LibraryCatalogVisibilityKind.Preset,
                "playlist" => LibraryCatalogVisibilityKind.Playlist,
                _ => null
            };
            if (kind is not { } known)
            {
                return Results.BadRequest(new { error = "kind must be tag, category, preset, or playlist" });
            }

            writes.Add(new VisibilityWrite(known, change.Id?.Trim() ?? string.Empty, change.ShowsInNewProfiles, change.ProfileIds ?? []));
        }

        return ProfileWritten(profiles.SetVisibility(writes, NormalizeOptionalIdentity(request.ClientId)), answersWithProfile: false);
    }

    /// <summary>A profile write's hidden lists, or null when the request names none, which keeps every kind.</summary>
    private static ProfileHiddenLists? HiddenLists(
        List<string>? tagIds,
        List<string>? categoryIds,
        List<string>? presetIds,
        List<string>? playlistIds) =>
        tagIds == null && categoryIds == null && presetIds == null && playlistIds == null
            ? null
            : new ProfileHiddenLists { TagIds = tagIds, CategoryIds = categoryIds, PresetIds = presetIds, PlaylistIds = playlistIds };

    /// <summary>
    /// Answers a profile write with the profile as written, or an empty 200 for a delete. A refusal or a write the
    /// catalog didn't take answers with the server's reason.
    /// </summary>
    private static IResult ProfileWritten(ProfileWriteResult result, bool answersWithProfile)
    {
        if (result.Status == ProfileWriteStatus.Done)
        {
            return answersWithProfile ? Results.Ok(result.Profile) : Results.Ok();
        }

        var statusCode = result.Status switch
        {
            ProfileWriteStatus.NotFound => StatusCodes.Status404NotFound,
            ProfileWriteStatus.NameTaken => StatusCodes.Status409Conflict,
            ProfileWriteStatus.NotSaved => StatusCodes.Status500InternalServerError,
            // No name, a color, filter, or values that aren't ones, or what the default profile can't do.
            _ => StatusCodes.Status400BadRequest
        };
        return Results.Json(new { error = result.Error }, statusCode: statusCode);
    }

    /// <summary>
    /// The version and capabilities, whether the server has a library, and whether it runs with default settings because
    /// it couldn't read its settings file. The library state comes from the catalog host, since without a library the
    /// state service has no catalog.
    /// </summary>
    internal static IResult GetVersion(
        HttpContext context,
        ServerStateService state,
        LibraryCatalogHost catalog,
        CoreSettingsService settings)
    {
        var version = state.GetVersion();
        // Only a caller the show-in-file-manager route would accept: a direct request from the server machine, while the
        // server has a desktop to open a file manager in.
        if (LocalRequest.IsLocal(context) && context.RequestServices.GetService<IFileManagerLauncher>()?.IsAvailable == true)
        {
            version.Capabilities.Add(ShowInFileManagerCapability);
        }

        version.LibraryState = catalog.StateName;
        version.LibraryMessage = catalog.UnavailableMessage;
        version.SettingsMessage = settings.UnreadableMessage;
        return Results.Ok(version);
    }

    /// <summary>Reads one item by its catalog id, and refuses with 404 an id the catalog doesn't hold.</summary>
    internal static IResult ReadLibraryItem(LibraryItemReadRequest? request, LibraryOperationsService operations)
    {
        if (request == null || string.IsNullOrWhiteSpace(request.Id))
        {
            return Results.BadRequest(new { error = "id is required" });
        }

        var item = operations.ReadLibraryItem(request.Id);
        return item == null ? Results.NotFound(new { error = ItemNotInLibrary }) : Results.Json(item);
    }

    /// <summary>
    /// Opens the server machine's file manager at an item's file, for a browser on the server machine. The item is
    /// looked up by its catalog id; the route never takes a path.
    /// </summary>
    internal static async Task<IResult> ShowInFileManager(HttpContext context, string itemId, LibraryCatalogHost catalog)
    {
        var id = itemId?.Trim() ?? "";
        // The id logged, once the library has it: until then it's whatever text the caller sent.
        string? knownId = null;
        var fields = new ServerLogFields(ServerLogCategory.Action, "api", "ShowInFileManager");
        void Log(string outcome) =>
            LoggerFor(context).LogEntry(LogLevel.Information, fields, "Show in file manager item={ItemId} outcome={Outcome}.", knownId, outcome);

        if (!LocalRequest.IsLocal(context))
        {
            Log("not-local");
            return Results.Json(
                new { error = "Only a browser on the server machine can open its file manager.", code = FileManagerErrorNotLocal },
                statusCode: StatusCodes.Status403Forbidden);
        }

        var launcher = context.RequestServices.GetService<IFileManagerLauncher>();
        if (launcher is not { IsAvailable: true })
        {
            Log("unavailable");
            return Results.Json(
                new { error = "The server has no desktop to open a file manager in.", code = FileManagerErrorUnavailable },
                statusCode: StatusCodes.Status409Conflict);
        }

        var item = id.Length == 0 ? null : catalog.Session.ReadPlaybackItem(id);
        if (item == null || string.IsNullOrWhiteSpace(item.FullPath))
        {
            Log("not-found");
            return Results.Json(new { error = ItemNotInLibrary, code = FileManagerErrorItemNotFound }, statusCode: StatusCodes.Status404NotFound);
        }

        knownId = item.Id;
        if (!File.Exists(item.FullPath))
        {
            Log("file-missing");
            return Results.Json(new { error = "The file isn't on disk.", code = FileManagerErrorFileMissing }, statusCode: StatusCodes.Status404NotFound);
        }

        var result = await launcher.ShowAsync(item.FullPath, context.RequestAborted);
        if (!result.Shown)
        {
            LoggerFor(context).LogEntry(
                LogLevel.Warning,
                fields,
                "Show in file manager item={ItemId} outcome=failed error={ErrorType}.",
                knownId,
                result.ErrorType);
            return Results.Json(
                new { error = "No file manager on the server machine answered.", code = FileManagerErrorFailed },
                statusCode: StatusCodes.Status500InternalServerError);
        }

        Log(result.ShownWith!);
        return Results.NoContent();
    }

    internal static IResult SetFavorite(FavoriteRequest request, ServerStateService state, LibraryOperationsService operations) =>
        SetItemFlag(request.ItemId, itemId => operations.SetFavorite(itemId, request.IsFavorite), state, request.ClientId);

    internal static IResult SetBlacklist(BlacklistRequest request, ServerStateService state, LibraryOperationsService operations) =>
        SetItemFlag(request.ItemId, itemId => operations.SetBlacklist(itemId, request.IsBlacklisted), state, request.ClientId);

    /// <summary>Runs <paramref name="set"/> for the item, refusing a blank id first, and publishes its change.</summary>
    private static IResult SetItemFlag(string itemId, Func<string, CatalogItemFlagChange?> set, ServerStateService state, string? clientId)
    {
        if (string.IsNullOrWhiteSpace(itemId))
        {
            return Results.BadRequest(new { error = "itemId is required" });
        }

        return PublishItemState(state, set(itemId), clientId);
    }

    /// <summary>
    /// Sets an item's rating, in stars, or clears it with null, and publishes <c>itemRatingChanged</c> to every client,
    /// naming the one that made it, only when the rating changed.
    /// </summary>
    internal static IResult SetRating(RatingRequest request, ServerStateService state, LibraryOperationsService operations)
    {
        if (string.IsNullOrWhiteSpace(request.ItemId))
        {
            return Results.BadRequest(new { error = "itemId is required" });
        }

        if (!ItemRating.TryFromStars(request.Rating, out var halfStars))
        {
            return Results.BadRequest(new { error = "rating must be a multiple of 0.5 from 0.5 to 5, or null" });
        }

        var change = operations.SetRating(request.ItemId, halfStars);
        if (change == null)
        {
            return Results.NotFound(new { error = ItemNotInLibrary });
        }

        var rating = ItemRating.ToStars(change.RatingHalfStars);
        var revision = state.GetCurrentRevision();
        if (change.Changed)
        {
            revision = state.PublishExternal("itemRatingChanged", new ItemRatingChangedPayload
            {
                ItemId = change.Id,
                Path = change.FullPath,
                Title = change.Title,
                SourceId = change.SourceId,
                Rating = rating,
                PreviousRating = ItemRating.ToStars(change.PreviousRatingHalfStars),
                ClientId = NormalizeOptionalIdentity(request.ClientId)
            }).Revision;
        }

        return Results.Ok(new ItemRatingResponse { ItemId = change.Id, Rating = rating, Revision = revision });
    }

    /// <summary>
    /// Sets or clears favorite or blacklist on every named item in one write, and publishes one
    /// <c>bulkItemStateChanged</c> for all of them, naming the client that made it, when any is in the library, or
    /// <c>resyncRequired</c> in its place past <see cref="ServerStateService.MaxEventItems"/> changed items.
    /// </summary>
    internal static IResult SetBulkItemState(BulkItemStateRequest request, ServerStateService state, LibraryOperationsService operations)
    {
        if (!NamesAnyItem(request.ItemIds))
        {
            return Results.BadRequest(new { error = "itemIds is required" });
        }

        CatalogItemFlag flag;
        switch (request.Flag)
        {
            case BulkFlagFavorite:
                flag = CatalogItemFlag.Favorite;
                break;
            case BulkFlagBlacklist:
                flag = CatalogItemFlag.Blacklist;
                break;
            default:
                return Results.BadRequest(new { error = "flag must be favorite or blacklist" });
        }

        var changes = operations.SetItemsFlag(request.ItemIds!, flag, request.Value);
        if (changes.Count > 0)
        {
            var changed = changes.Where(change => change.Changed).ToList();
            state.PublishListingItems("bulkItemStateChanged", changed.Count, () => new BulkItemStateChangedPayload
            {
                Flag = request.Flag,
                Value = request.Value,
                Count = changes.Count,
                Items = changed
                    .Select(change => new BulkItemState
                    {
                        ItemId = change.Id,
                        SourceId = change.SourceId,
                        IsFavorite = change.IsFavorite,
                        IsBlacklisted = change.IsBlacklisted,
                        PreviousIsFavorite = change.PreviousIsFavorite,
                        PreviousIsBlacklisted = change.PreviousIsBlacklisted
                    })
                    .ToList(),
                ClientId = NormalizeOptionalIdentity(request.ClientId)
            });
        }

        return Results.Ok(new BulkChangeResponse { Count = changes.Count });
    }

    /// <summary>
    /// Sets or clears one rating, in stars, on every named item in one write, and publishes one
    /// <c>bulkItemRatingChanged</c> for all of them, naming the client that made it, when any is in the library, or
    /// <c>resyncRequired</c> in its place past <see cref="ServerStateService.MaxEventItems"/> changed items.
    /// </summary>
    internal static IResult SetBulkRating(BulkRatingRequest request, ServerStateService state, LibraryOperationsService operations)
    {
        if (!NamesAnyItem(request.ItemIds))
        {
            return Results.BadRequest(new { error = "itemIds is required" });
        }

        if (!ItemRating.TryFromStars(request.Rating, out var halfStars))
        {
            return Results.BadRequest(new { error = "rating must be a multiple of 0.5 from 0.5 to 5, or null" });
        }

        var changes = operations.SetItemsRating(request.ItemIds!, halfStars);
        if (changes.Count > 0)
        {
            var changed = changes.Where(change => change.Changed).ToList();
            state.PublishListingItems("bulkItemRatingChanged", changed.Count, () => new BulkItemRatingChangedPayload
            {
                Rating = ItemRating.ToStars(halfStars),
                Count = changes.Count,
                Items = changed
                    .Select(change => new BulkItemRating
                    {
                        ItemId = change.Id,
                        SourceId = change.SourceId,
                        Rating = ItemRating.ToStars(change.RatingHalfStars),
                        PreviousRating = ItemRating.ToStars(change.PreviousRatingHalfStars)
                    })
                    .ToList(),
                ClientId = NormalizeOptionalIdentity(request.ClientId)
            });
        }

        return Results.Ok(new BulkChangeResponse { Count = changes.Count });
    }

    /// <summary>
    /// Changes an item's metadata, as the request's <c>metadata</c> names its fields, and publishes
    /// <c>itemMetadataChanged</c> to every client, naming the one that made it, only when the metadata changed.
    /// </summary>
    internal static IResult SetMetadata(ItemMetadataRequest request, ServerStateService state, LibraryOperationsService operations)
    {
        if (string.IsNullOrWhiteSpace(request.ItemId))
        {
            return Results.BadRequest(new { error = "itemId is required" });
        }

        if (!ItemMetadataEdit.TryRead(request.Metadata, out var update, out var error))
        {
            return Results.BadRequest(new { error });
        }

        var change = operations.SetMetadata(request.ItemId, update!);
        if (change == null)
        {
            return Results.NotFound(new { error = ItemNotInLibrary });
        }

        var revision = LibraryChangeEvents.PublishMetadataChanges(state, [change], NormalizeOptionalIdentity(request.ClientId)) ?? state.GetCurrentRevision();
        return Results.Ok(new ItemMetadataResponse
        {
            ItemId = change.Id,
            Metadata = ItemMetadataSnapshot.From(change.Metadata),
            Revision = revision
        });
    }

    /// <summary>
    /// Changes the same metadata fields on every named item in one write, as the request's <c>metadata</c> names them,
    /// and publishes one <c>itemMetadataChanged</c> for the items it changed, naming the client that made it, or
    /// <c>resyncRequired</c> in its place past <see cref="ServerStateService.MaxEventItems"/> changed items.
    /// </summary>
    internal static IResult SetBulkMetadata(BulkItemMetadataRequest request, ServerStateService state, LibraryOperationsService operations)
    {
        if (!NamesAnyItem(request.ItemIds))
        {
            return Results.BadRequest(new { error = "itemIds is required" });
        }

        if (!ItemMetadataEdit.TryRead(request.Metadata, out var update, out var error))
        {
            return Results.BadRequest(new { error });
        }

        var changes = operations.SetItemsMetadata(request.ItemIds!, update!);
        LibraryChangeEvents.PublishMetadataChanges(state, changes, NormalizeOptionalIdentity(request.ClientId));
        return Results.Ok(new BulkChangeResponse { Count = changes.Count });
    }

    /// <summary>
    /// Deletes the named items' files from disk and removes those items, for a caller the <c>/control</c> routes
    /// accept, and publishes <c>itemsRemoved</c> with the items it removed.
    /// </summary>
    internal static IResult DeleteFiles(
        HttpContext context,
        DeleteFilesRequest request,
        ServerRuntimeOptions options,
        ServerSessionStore sessions,
        CoreSettingsService settings,
        ServerStateService state,
        LibraryOperationsService operations)
    {
        if (RefuseNonAdmin(context, "Delete files", FileDeletionNeedsControlToken, options, sessions, settings) is { } refused)
        {
            return refused;
        }

        if (!NamesAnyItem(request.ItemIds))
        {
            return Results.BadRequest(new { error = "itemIds is required" });
        }

        var response = operations.DeleteFiles(request.ItemIds!, out var removedItemIds);
        state.PublishItemsRemoved(removedItemIds);
        return Results.Ok(response);
    }

    /// <summary>
    /// Deletes each duplicate group's files but the one it keeps, for a caller the <c>/control</c> routes accept, as
    /// delete files does, and publishes <c>itemsRemoved</c> with the items it removed.
    /// </summary>
    internal static IResult ApplyDuplicates(
        HttpContext context,
        DuplicateApplyRequest request,
        ServerRuntimeOptions options,
        ServerSessionStore sessions,
        CoreSettingsService settings,
        ServerStateService state,
        LibraryOperationsService operations)
    {
        if (RefuseNonAdmin(context, "Duplicate apply", FileDeletionNeedsControlToken, options, sessions, settings) is { } refused)
        {
            return refused;
        }

        var response = operations.ApplyDuplicateSelection(request, out var removedItemIds);
        state.PublishItemsRemoved(removedItemIds);
        return Results.Ok(response);
    }

    /// <summary>
    /// The 403 for an admin action on an <c>/api</c> route, such as deleting files or managing sources, when the caller
    /// isn't one the <c>/control</c> routes accept, with <paramref name="error"/> and a warning in <c>last.log</c>, or
    /// null for a caller they accept. It is 403, not 401, since the client reads every 401 as a device that needs
    /// pairing.
    /// </summary>
    private static IResult? RefuseNonAdmin(
        HttpContext context,
        string action,
        string error,
        ServerRuntimeOptions options,
        ServerSessionStore sessions,
        CoreSettingsService settings)
    {
        if (ServerPairingAuthMiddleware.IsControlRequestAuthorized(context, options, sessions, settings))
        {
            return null;
        }

        var remote = context.Connection.RemoteIpAddress?.ToString() ?? "unknown";
        LoggerFor(context).LogEntry(
            LogLevel.Warning,
            new(ServerLogCategory.Access, "auth", "RefuseAction"),
            "{Action} refused from {Address}: no control session or control token.",
            action,
            remote);
        return Results.Json(
            new { error, code = ErrorControlTokenRequired },
            statusCode: StatusCodes.Status403Forbidden);
    }

    /// <summary>
    /// <c>GET /api/library/catalog-checkpoint</c>: a standalone copy of the live catalog, written while the server has it
    /// open, as a download named by the server's local date, such as <c>library-2026-10-08.db</c>, for an admin caller.
    /// The copy waits beside the catalog while it downloads and goes once the download ends.
    /// </summary>
    internal static async Task<IResult> ExportCatalog(
        HttpContext context,
        ServerRuntimeOptions options,
        ServerSessionStore sessions,
        CoreSettingsService settings,
        LibraryOperationsService operations,
        LibraryCatalogHost catalog,
        LibraryCatalogGate gate,
        TimeProvider clock)
    {
        if (RefuseNonAdmin(context, "Library export", LibraryExportNeedsControlToken, options, sessions, settings) is { } refused)
        {
            return refused;
        }

        var temp = LibraryCatalogTransferService.NewExportPath(catalog.DataDirectory);
        try
        {
            // The checkpoint holds a connection to the catalog only while it writes, so the gate holds it no longer.
            using (await gate.EnterAsync(context.RequestAborted))
            {
                operations.WriteCatalogCheckpoint(temp);
            }

            var stream = new FileStream(temp, FileMode.Open, FileAccess.Read, FileShare.Read, 4096, FileOptions.DeleteOnClose);
            LoggerFor(context).LogEntry(
                LogLevel.Information,
                new(ServerLogCategory.Job, "storage", "ExportLibrary"),
                "Library export written bytes={Bytes}.",
                stream.Length);
            return Results.Stream(stream, "application/octet-stream", ExportFileName(clock.GetLocalNow()));
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            // The checkpoint logged its failure to last.log.
            if (File.Exists(temp))
            {
                File.Delete(temp);
            }

            return Results.Json(new { error = ExportFailed }, statusCode: StatusCodes.Status500InternalServerError);
        }
    }

    /// <summary>The name an export suggests for its download: the library and the date it was exported.</summary>
    internal static string ExportFileName(DateTimeOffset localNow) =>
        "library-" + localNow.ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture) + ".db";

    /// <summary>
    /// <c>POST /api/library/import/upload</c>: saves the uploaded file beside the catalog as it streams in, up to the
    /// import's own limit, and answers its source folders, for an admin caller.
    /// </summary>
    internal static async Task<IResult> UploadLibrary(
        HttpContext context,
        ServerRuntimeOptions options,
        ServerSessionStore sessions,
        CoreSettingsService settings,
        LibraryCatalogTransferService transfer)
    {
        if (RefuseNonAdmin(context, "Library import", LibraryTransferNeedsControlToken, options, sessions, settings) is { } refused)
        {
            return refused;
        }

        // Kestrel's own limit, about 30 MB, would refuse a library of a few thousand files.
        if (context.Features.Get<Microsoft.AspNetCore.Http.Features.IHttpMaxRequestBodySizeFeature>() is { IsReadOnly: false } limit)
        {
            limit.MaxRequestBodySize = LibraryCatalogTransferService.UploadLimitBytes;
        }

        if (context.Request.ContentLength > LibraryCatalogTransferService.UploadLimitBytes)
        {
            return TransferResult(transfer.RefuseTooLarge());
        }

        return TransferResult(await transfer.StageUploadAsync(context.Request.Body, context.RequestAborted));
    }

    /// <summary>
    /// <c>POST /api/library/import</c>: replaces the library while the server runs with the uploaded one, or with one of
    /// the server's backups, which restores it, for an admin caller.
    /// </summary>
    internal static async Task<IResult> ImportLibrary(
        HttpContext context,
        LibraryImportRequest? request,
        ServerRuntimeOptions options,
        ServerSessionStore sessions,
        CoreSettingsService settings,
        LibraryCatalogTransferService transfer)
    {
        if (RefuseNonAdmin(context, "Library import", LibraryTransferNeedsControlToken, options, sessions, settings) is { } refused)
        {
            return refused;
        }

        return TransferResult(await transfer.ImportAsync(request));
    }

    /// <summary><c>POST /api/library/import/cancel</c>: deletes the upload waiting for its import, for an admin caller.</summary>
    internal static IResult CancelLibraryImport(
        HttpContext context,
        ServerRuntimeOptions options,
        ServerSessionStore sessions,
        CoreSettingsService settings,
        LibraryCatalogTransferService transfer)
    {
        if (RefuseNonAdmin(context, "Library import cancel", LibraryTransferNeedsControlToken, options, sessions, settings) is { } refused)
        {
            return refused;
        }

        transfer.CancelUpload();
        return Results.NoContent();
    }

    /// <summary><c>GET /api/library/backups</c>: the backups a restore can open, for an admin caller.</summary>
    internal static IResult ListLibraryBackups(
        HttpContext context,
        ServerRuntimeOptions options,
        ServerSessionStore sessions,
        CoreSettingsService settings,
        LibraryCatalogTransferService transfer)
    {
        return RefuseNonAdmin(context, "Backup list", LibraryTransferNeedsControlToken, options, sessions, settings)
            ?? Results.Ok(transfer.ListBackups());
    }

    private static IResult TransferResult(LibraryTransferOutcome outcome)
    {
        if (outcome.Upload != null)
        {
            return Results.Ok(outcome.Upload);
        }

        return outcome.Error == null
            ? Results.StatusCode(outcome.StatusCode)
            : Results.Json(new { error = outcome.Error, code = outcome.Code }, statusCode: outcome.StatusCode);
    }

    /// <summary>
    /// Why a typed folder can't be added as a source, or no message when it can, and the name a source added there
    /// shows without one of its own, for an admin caller.
    /// </summary>
    internal static IResult CheckSourcePath(
        HttpContext context,
        SourcePathRequest? request,
        ServerRuntimeOptions options,
        ServerSessionStore sessions,
        CoreSettingsService settings,
        LibrarySourceService sources)
    {
        return RefuseSourceManagement(context, "Source path check", options, sessions, settings)
            ?? Results.Ok(
                new SourcePathCheckResponse
                {
                    Message = sources.CheckPath(request?.RootPath, request?.ForImport == true, request?.SourceId),
                    DefaultName = LibrarySourceService.DefaultName(request?.RootPath)
                });
    }

    /// <summary>Adds a folder on the server as a source and starts a refresh, for an admin caller.</summary>
    internal static IResult AddSource(
        HttpContext context,
        AddSourceRequest? request,
        ServerRuntimeOptions options,
        ServerSessionStore sessions,
        CoreSettingsService settings,
        LibrarySourceService sources)
    {
        return RefuseSourceManagement(context, "Source add", options, sessions, settings)
            ?? SourceWritten(sources.Add(request?.RootPath, request?.DisplayName, request?.MediaTypes, request?.Contents));
    }

    /// <summary>Sets a source's folder, which moves it, name, media types, and contents, for an admin caller.</summary>
    internal static IResult UpdateSource(
        HttpContext context,
        string sourceId,
        UpdateSourceRequest? request,
        ServerRuntimeOptions options,
        ServerSessionStore sessions,
        CoreSettingsService settings,
        LibrarySourceService sources)
    {
        return RefuseSourceManagement(context, "Source update", options, sessions, settings)
            ?? SourceWritten(sources.Update(sourceId, request?.RootPath, request?.DisplayName, request?.MediaTypes, request?.Contents));
    }

    /// <summary>Enables or disables a source, for an admin caller.</summary>
    internal static IResult SetSourceEnabled(
        HttpContext context,
        string sourceId,
        UpdateSourceEnabledRequest request,
        ServerRuntimeOptions options,
        ServerSessionStore sessions,
        CoreSettingsService settings,
        LibrarySourceService sources)
    {
        return RefuseSourceManagement(context, "Source enable", options, sessions, settings)
            ?? SourceWritten(sources.SetEnabled(sourceId, request.IsEnabled));
    }

    /// <summary>Removes a source and its items, whose files stay on disk, for an admin caller.</summary>
    internal static IResult RemoveSource(
        HttpContext context,
        string sourceId,
        ServerRuntimeOptions options,
        ServerSessionStore sessions,
        CoreSettingsService settings,
        LibrarySourceService sources)
    {
        return RefuseSourceManagement(context, "Source remove", options, sessions, settings)
            ?? SourceWritten(sources.Remove(sourceId));
    }

    private static IResult? RefuseSourceManagement(
        HttpContext context,
        string action,
        ServerRuntimeOptions options,
        ServerSessionStore sessions,
        CoreSettingsService settings) =>
        RefuseNonAdmin(context, action, SourceManagementNeedsControlToken, options, sessions, settings);

    private static IResult SourceWritten(SourceWriteResult result)
    {
        return result.Status switch
        {
            SourceWriteStatus.Done => result.Source == null ? Results.Ok() : Results.Ok(result.Source),
            SourceWriteStatus.NotFound => Results.NotFound(new { error = result.Error }),
            SourceWriteStatus.Busy => Results.Conflict(new { error = result.Error }),
            _ => Results.BadRequest(new { error = result.Error })
        };
    }

    /// <summary>
    /// One page of the library query, in the sources of the request's profile, each item with its thumbnail's and its
    /// poster's fields.
    /// </summary>
    internal static IResult QueryLibrary(
        LibraryQueryRequest? request,
        LibraryOperationsService operations,
        RefreshPipelineService refresh,
        MoviePosterStore posters,
        ResumePositionService resume,
        LibraryProfileService profiles)
    {
        var outcome = operations.QueryLibrary(request, items => EnrichListedItems(items, refresh, posters, resume), profiles.ResolveView(request?.ProfileId));
        if (!outcome.Accepted || outcome.Body == null)
        {
            return Results.BadRequest(new { error = outcome.Error ?? "Invalid library query" });
        }

        return Results.Json(outcome.Body);
    }

    /// <summary>
    /// The named items the library lists, in the Library's sort or the order named, each with its thumbnail's, its
    /// poster's, and its resume fields, as the library query's.
    /// </summary>
    internal static IResult ReadLibraryItems(
        LibraryItemsRequest? request,
        LibraryOperationsService operations,
        RefreshPipelineService refresh,
        MoviePosterStore posters,
        ResumePositionService resume)
    {
        var outcome = operations.ReadLibraryItems(request, items => EnrichListedItems(items, refresh, posters, resume));
        return !outcome.Accepted || outcome.Body == null
            ? Results.BadRequest(new { error = outcome.Error ?? "Invalid library items read" })
            : Results.Json(outcome.Body);
    }

    /// <summary>Adds the thumbnail's, the poster's, and the resume fields to listed items, as the library's reads answer them.</summary>
    private static void EnrichListedItems(JsonArray items, RefreshPipelineService refresh, MoviePosterStore posters, ResumePositionService resume)
    {
        refresh.EnrichListedItems(items);
        posters.EnrichListedItems(items);
        resume.EnrichListedItems(items);
    }

    /// <summary>The library's stats, with totals over the sources of the profile the query names.</summary>
    internal static IResult GetLibraryStats(string? profileId, LibraryOperationsService operations, LibraryProfileService profiles)
    {
        return Results.Ok(operations.GetLibraryStats(profiles.ResolveView(profileId)));
    }

    /// <summary>
    /// A random pick from the sources of the request's profile, in that profile's shuffle cycle, avoiding the device's
    /// queued items. A pick publishes <c>randomCycleChanged</c>.
    /// </summary>
    internal static IResult SelectRandom(
        RandomRequest request,
        ServerStateService state,
        LibraryPlaybackService playback,
        LibraryProfileService profiles)
    {
        var profile = profiles.ResolveView(request.ProfileId);
        if (!playback.TrySelectRandom(request, out var response, out var statusCode, out var error, profile))
        {
            return Results.Json(new { error }, statusCode: statusCode);
        }

        if (response?.Item != null)
        {
            PublishRandomCycle(state, profile, [response.Item.ItemId]);
        }

        return Results.Ok(response);
    }

    /// <summary>
    /// Random picks made ahead of time from the sources of the request's profile, which change nothing and publish
    /// nothing: each counts in the profile's shuffle cycle once it joins the queue, through <c>POST /api/random/record</c>.
    /// </summary>
    internal static IResult SelectRandomAhead(RandomAheadRequest request, LibraryPlaybackService playback, LibraryProfileService profiles)
    {
        return playback.TrySelectAhead(
            request,
            out var response,
            out var statusCode,
            out var error,
            profiles.ResolveView(request.ProfileId))
            ? Results.Ok(response)
            : Results.Json(new { error }, statusCode: statusCode);
    }

    /// <summary>
    /// Counts the picks made ahead that joined the device's queue in the shuffle cycle of the request's profile, and
    /// publishes <c>randomCycleChanged</c> once with the ids it counted, when it counted any.
    /// </summary>
    internal static IResult RecordRandomPicks(
        RandomRecordRequest request,
        ServerStateService state,
        LibraryPlaybackService playback,
        LibraryProfileService profiles)
    {
        var profile = profiles.ResolveView(request.ProfileId);
        if (!playback.TryRecordPicks(request, out var response, out var recordedIds, out var statusCode, out var error, profile))
        {
            return Results.Json(new { error }, statusCode: statusCode);
        }

        if (recordedIds.Count > 0)
        {
            PublishRandomCycle(state, profile, recordedIds);
        }

        return Results.Ok(response);
    }

    /// <summary>
    /// Starts the shuffle cycle of the request's profile over, keeping the last picks Spread looks at, and publishes
    /// <c>randomCycleChanged</c>.
    /// </summary>
    internal static IResult ResetRandom(
        RandomResetRequest? request,
        ServerStateService state,
        LibraryPlaybackService playback,
        LibraryProfileService profiles)
    {
        var profile = profiles.ResolveView(request?.ProfileId);
        if (!playback.TryResetRandom(profile))
        {
            return Results.Json(new { error = LibraryCatalogHost.WriteFailed }, statusCode: StatusCodes.Status500InternalServerError);
        }

        PublishRandomCycle(state, profile, []);
        return Results.NoContent();
    }

    private static void PublishRandomCycle(ServerStateService state, LibraryProfileView profile, IReadOnlyList<string> itemIds) =>
        state.PublishExternal(
            RandomCycleChangedPayload.EventType,
            new RandomCycleChangedPayload { ProfileId = profile.ProfileId, ItemIds = [.. itemIds] });

    /// <summary>The Shuffle cycle numbers a pick with the same request, in the sources of its profile, would start from.</summary>
    internal static IResult GetRandomCycle(RandomCycleRequest request, LibraryPlaybackService playback, LibraryProfileService profiles)
    {
        return playback.TryGetRandomCycle(
            request,
            out var response,
            out var statusCode,
            out var error,
            profiles.ResolveView(request.ProfileId))
            ? Results.Ok(response)
            : Results.Json(new { error }, statusCode: statusCode);
    }

    /// <summary>Auto Tag's scan of the items in the sources of the request's profile.</summary>
    internal static IResult ScanAutoTags(AutoTagScanRequest request, LibraryOperationsService operations, LibraryProfileService profiles)
    {
        return Results.Ok(operations.ScanAutoTags(request, profiles.ResolveView(request.ProfileId)));
    }

    /// <summary>
    /// The ids of every item the library query with the same filter, search, and profile matches, or only those of the
    /// named <see cref="LibraryIdsQueryRequest.ItemIds"/> that match.
    /// </summary>
    internal static IResult QueryLibraryIds(LibraryIdsQueryRequest? request, LibraryOperationsService operations, LibraryProfileService profiles)
    {
        var response = operations.QueryLibraryIds(request, out var error, profiles.ResolveView(request?.ProfileId));
        return response == null
            ? Results.BadRequest(new { error = error ?? "Invalid library query" })
            : Results.Ok(response);
    }

    /// <summary>
    /// How many of the named items are in the library, and how many of them are favorites, are blacklisted, have playback
    /// stats to clear, are in sources of movies, and have a resume point to clear, for the library menus.
    /// </summary>
    internal static IResult SummarizeItems(LibraryItemSummaryRequest? request, LibraryOperationsService operations, ResumePositionService resume)
    {
        var summary = operations.SummarizeItems(request);
        summary.ResumeCount = resume.Count(request?.ItemIds ?? []);
        return Results.Ok(summary);
    }

    /// <summary>Whether the TMDB token is set. The token itself is never returned.</summary>
    internal static IResult GetTmdbSettings(CoreSettingsService settings) =>
        Results.Ok(new TmdbSettingsResponse { TokenSet = settings.HasTmdbToken });

    /// <summary>The reason a TMDB token TMDB refused wasn't saved.</summary>
    internal const string TmdbTokenRefused =
        "TMDB refused that token. Use the API Read Access Token from the API page of your TMDB account's settings.";

    /// <summary>
    /// Saves the TMDB token once TMDB accepts it, or unchecked when TMDB can't check it, refuses one TMDB refuses with 400,
    /// keeping the one before, and clears it for a null or blank one. It never answers with the token.
    /// </summary>
    internal static async Task<IResult> SaveTmdbToken(TmdbSettingsRequest request, TmdbMetadataService tmdb, CancellationToken cancellationToken)
    {
        var saved = await tmdb.SaveTokenAsync(request.Token, cancellationToken);
        return saved == TmdbTokenSave.Refused
            ? Results.BadRequest(new { error = TmdbTokenRefused })
            : Results.Ok(new TmdbTokenSaveResponse { TokenSet = saved != TmdbTokenSave.Cleared, Checked = saved == TmdbTokenSave.Saved });
    }

    /// <summary>
    /// Fetches the named items' movies from TMDB, whatever their fetch state, and answers how it went once every movie is
    /// done; its events name the client that asked.
    /// </summary>
    internal static async Task<IResult> FetchFromTmdb(TmdbFetchRequest request, TmdbMetadataService tmdb, CancellationToken cancellationToken)
    {
        if (!NamesAnyItem(request.ItemIds))
        {
            return Results.BadRequest(new { error = "itemIds is required" });
        }

        var result = await tmdb.FetchItemsAsync(request.ItemIds!, NormalizeOptionalIdentity(request.ClientId), cancellationToken);
        return Results.Ok(new TmdbFetchResponse
        {
            Fetched = result.Fetched,
            Changed = result.Changed,
            Failed = result.Failed,
            Problem = result.Problem is { } problem ? TmdbMetadataService.ProblemName(problem) : null
        });
    }

    private static bool NamesAnyItem(IReadOnlyList<string>? itemIds) =>
        itemIds?.Any(id => !string.IsNullOrWhiteSpace(id)) == true;

    /// <summary>
    /// Publishes the change to every client, the one that made it too, naming that client so it can tell its own change
    /// from another device's.
    /// </summary>
    private static IResult PublishItemState(ServerStateService state, CatalogItemFlagChange? change, string? clientId)
    {
        if (change == null)
        {
            return Results.NotFound(new { error = ItemNotInLibrary });
        }

        var envelope = state.PublishExternal("itemStateChanged", new ItemStateChangedPayload
        {
            ItemId = change.Id,
            Path = change.FullPath,
            Title = change.Title,
            SourceId = change.SourceId,
            IsFavorite = change.IsFavorite,
            IsBlacklisted = change.IsBlacklisted,
            PreviousIsFavorite = change.PreviousIsFavorite,
            PreviousIsBlacklisted = change.PreviousIsBlacklisted,
            ClientId = NormalizeOptionalIdentity(clientId)
        });
        return Results.Ok(new LibraryStateResponse
        {
            ItemId = change.Id,
            Path = change.FullPath,
            IsFavorite = change.IsFavorite,
            IsBlacklisted = change.IsBlacklisted,
            Revision = envelope.Revision
        });
    }

    /// <summary>
    /// Clears every item's playback stats only when the request says <c>allItems</c>, so a request that names no
    /// items, such as one with a field this server doesn't read, clears nothing. It answers how many of the named items
    /// are in the library, and publishes <c>resyncRequired</c> when it cleared any item's stats.
    /// </summary>
    internal static IResult ClearPlaybackStats(ClearPlaybackStatsRequest request, LibraryOperationsService operations, ServerStateService state)
    {
        var namesItems = NamesAnyItem(request.ItemIds);
        if (request.AllItems && namesItems)
        {
            return Results.BadRequest(new { error = "Send allItems or itemIds, not both" });
        }

        if (!request.AllItems && !namesItems)
        {
            return Results.BadRequest(new { error = "itemIds is required, or allItems to clear every item" });
        }

        var cleared = operations.ClearPlaybackStats(request);
        if (cleared.Changed > 0)
        {
            state.PublishResyncRequired(ResyncRequiredPayload.PlaybackStatsCleared);
        }

        return Results.Ok(new ClearPlaybackStatsResponse { Count = cleared.Count });
    }

    /// <summary>
    /// Records one play of the item, at <c>playedAtUtc</c> when the request gives one, for bringing another server's watch
    /// history over, or else now by <paramref name="time"/>, the clock <see cref="ReadPlayedAt"/> checks against, and
    /// publishes <c>playbackRecorded</c>. A <c>playedAtUtc</c> it refuses is answered 400, recording nothing.
    /// </summary>
    internal static IResult RecordPlayback(RecordPlaybackRequest request, ServerStateService state, LibraryOperationsService operations, TimeProvider time)
    {
        if (string.IsNullOrWhiteSpace(request.ItemId))
        {
            return Results.BadRequest(new { error = "itemId is required" });
        }

        var playedUtc = time.GetUtcNow().UtcDateTime;
        if (request.PlayedAtUtc != null)
        {
            var (played, refusal) = ReadPlayedAt(request.PlayedAtUtc, time);
            if (refusal != null)
            {
                return Results.BadRequest(new { error = refusal });
            }

            playedUtc = played;
        }

        request.ClientId = NormalizeOptionalIdentity(request.ClientId);
        request.SessionId = NormalizeOptionalIdentity(request.SessionId);
        var recorded = operations.RecordPlayback(request.ItemId, playedUtc);
        if (!recorded.Found)
        {
            return Results.NotFound(new { error = ItemNotInLibrary });
        }

        var envelope = PublishPlaybackRecorded(state, recorded, request.ClientId, request.SessionId);
        return Results.Ok(new RecordPlaybackResponse
        {
            ItemId = recorded.ItemId,
            Revision = envelope.Revision,
            PlayCount = recorded.PlayCount,
            LastPlayedUtc = recorded.LastPlayedUtc
        });
    }

    /// <summary>
    /// Reads a play's time as UTC: one of <see cref="PlayedAtFormats"/>, converted by its offset, no more than
    /// <see cref="PlayedAtClockAllowance"/> ahead of the server's clock. Otherwise the refusal says whether it has no
    /// offset, isn't one of those times, or is later. Other ISO 8601 forms, such as more fraction digits, an offset of
    /// hours alone, or the basic format, aren't taken.
    /// </summary>
    private static (DateTime Utc, string? Refusal) ReadPlayedAt(string text, TimeProvider time)
    {
        if (!DateTimeOffset.TryParseExact(text, PlayedAtFormats, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var played))
        {
            return (default, DateTime.TryParseExact(text, PlayedAtLocalFormats, CultureInfo.InvariantCulture, DateTimeStyles.None, out _)
                ? PlayedAtNeedsOffset
                : PlayedAtNotATime);
        }

        return played > time.GetUtcNow() + PlayedAtClockAllowance
            ? (default, PlayedAtInTheFuture)
            : (played.UtcDateTime, null);
    }

    /// <summary>
    /// Saves where a video was left, by the resume settings, publishing <c>resumePositionChanged</c> for a save that cleared
    /// the place, and for a settling save that saved it, so every device's tiles follow, while the throttled saves as a
    /// video plays publish nothing, so they don't crowd the replay history.
    /// </summary>
    internal static IResult SaveResumePosition(ResumePositionSaveRequest request, ResumePositionService resume, ServerStateService state)
    {
        if (string.IsNullOrWhiteSpace(request.ItemId))
        {
            return Results.BadRequest(new { error = "itemId is required" });
        }

        var itemId = request.ItemId.Trim();
        var outcome = resume.Save(itemId, TimeSpan.FromSeconds(request.PositionSeconds), TimeSpan.FromSeconds(request.DurationSeconds));
        if (outcome == ResumePositionSaveOutcome.Cleared || (outcome == ResumePositionSaveOutcome.Saved && request.Settles))
        {
            state.PublishExternal("resumePositionChanged", new ResumePositionChangedPayload
            {
                ItemId = itemId,
                Position = outcome == ResumePositionSaveOutcome.Saved
                    ? new ResumePosition { PositionSeconds = request.PositionSeconds, DurationSeconds = request.DurationSeconds }
                    : null
            });
        }

        return Results.NoContent();
    }

    /// <summary>
    /// Clear resume points…: clears the named items' saved places, apart from their playback stats, answering how many of
    /// them are in the library, and publishes <c>resumePositionsCleared</c> for those it cleared, or <c>resyncRequired</c>
    /// in its place for more than the events list.
    /// </summary>
    internal static IResult ClearResumePositions(ResumeClearRequest request, ResumePositionService resume, ServerStateService state)
    {
        if (!NamesAnyItem(request.ItemIds))
        {
            return Results.BadRequest(new { error = "itemIds is required" });
        }

        var cleared = resume.Clear(request.ItemIds!);
        if (cleared.ClearedItemIds.Count > 0)
        {
            state.PublishListingItems(
                "resumePositionsCleared",
                cleared.ClearedItemIds.Count,
                () => new ResumePositionsClearedPayload { ItemIds = [.. cleared.ClearedItemIds] });
        }

        return Results.Ok(new ResumeClearResponse { Count = cleared.Count });
    }

    internal static IResult GetResumeSettings(CoreSettingsService settings) => Results.Ok(settings.GetResumeSettings());

    /// <summary>Saves the resume settings, publishing nothing, so another device's Library follows them on its next load.</summary>
    internal static IResult UpdateResumeSettings(ResumeSettingsUpdateRequest request, CoreSettingsService settings) =>
        Results.Ok(settings.UpdateResumeSettings(request));

    /// <summary>Publishes a recorded play to every client, naming the client and session that played it.</summary>
    private static ServerEventEnvelope PublishPlaybackRecorded(ServerStateService state, RecordPlaybackResult recorded, string? clientId, string? sessionId) =>
        state.PublishExternal("playbackRecorded", new PlaybackRecordedPayload
        {
            ItemId = recorded.ItemId,
            ClientId = clientId,
            SessionId = sessionId,
            PlayCount = recorded.PlayCount,
            LastPlayedUtc = recorded.LastPlayedUtc,
            PreviousLastPlayedUtc = recorded.PreviousLastPlayedUtc
        });

    /// <summary>
    /// Saves a category, a new one shown in every profile. Its only refusal, a blank name, is answered 400 before the
    /// catalog sees it.
    /// </summary>
    internal static IResult UpsertCategory(UpsertCategoryRequest request, ServerStateService state, LibraryOperationsService operations)
    {
        if (string.IsNullOrWhiteSpace(request.Id) || string.IsNullOrWhiteSpace(request.Name))
        {
            return Results.BadRequest(new { error = "id and name are required" });
        }

        _ = operations.UpsertCategory(request);
        LibraryChangeEvents.PublishTagCatalog(state, operations, "upsertCategory");
        return Results.Ok();
    }

    /// <summary>
    /// Creates a tag, shown in every profile, with the id the request gives it, and refuses one whose name another tag in
    /// its category has, ignoring case, or whose id is already a tag's, naming the category. A tag in another category
    /// may have its name.
    /// </summary>
    internal static IResult CreateTag(CreateTagRequest request, ServerStateService state, LibraryOperationsService operations)
    {
        if (string.IsNullOrWhiteSpace(request.Id) || string.IsNullOrWhiteSpace(request.Name))
        {
            return Results.BadRequest(new { error = "id and name are required" });
        }

        if (!operations.CreateTag(request))
        {
            return TagChangeRefused(TagNameTaken(operations.CategoryName(request.CategoryId), request.Name.Trim()));
        }

        LibraryChangeEvents.PublishTagCatalog(state, operations, "createTag");
        return Results.Ok();
    }

    /// <summary>
    /// Renames a tag, moves it, or both, merging it into another tag in the category it ends in that has the name it
    /// ends with, in presets and profiles' filters too, in one write, and refuses a tag the catalog doesn't have. It
    /// publishes <c>tagCatalogChanged</c>, which lists a merge, and <c>profilesChanged</c> too when a merge changed what a
    /// profile hides or a default filter.
    /// </summary>
    internal static IResult UpdateTag(
        UpdateTagRequest request,
        ServerStateService state,
        LibraryPresetService presets,
        LibraryOperationsService operations,
        LibraryProfileService profiles)
    {
        if (string.IsNullOrWhiteSpace(request.Id) || (request.Name != null && string.IsNullOrWhiteSpace(request.Name)))
        {
            return Results.BadRequest(new { error = "id is required, and a name, when given, can't be blank" });
        }

        string? mergedIntoId = null;
        var updated = profiles.WriteTrackingVisibility(
            () => presets.WriteChangingFilters(() => operations.UpdateTag(request, out mergedIntoId)),
            clientId: null);
        if (!updated)
        {
            return TagChangeRefused(TagGone);
        }

        LibraryChangeEvents.PublishTagCatalog(
            state,
            operations,
            "updateTag",
            mergedIntoId == null ? [] : [new TagMerge { FromId = request.Id.Trim(), IntoId = mergedIntoId }]);
        return Results.Ok();
    }

    /// <summary>
    /// Deletes a tag from the catalog, every item, presets, and profiles' filters, in one write, and refuses one the
    /// catalog doesn't have. It publishes <c>tagCatalogChanged</c>, from which devices drop the id, and
    /// <c>profilesChanged</c> too when a profile hid the tag or a default filter named it.
    /// </summary>
    internal static IResult DeleteTag(
        DeleteTagRequest request,
        ServerStateService state,
        LibraryPresetService presets,
        LibraryOperationsService operations,
        LibraryProfileService profiles)
    {
        if (string.IsNullOrWhiteSpace(request.Id))
        {
            return Results.BadRequest(new { error = "id is required" });
        }

        if (!profiles.WriteTrackingVisibility(() => presets.WriteChangingFilters(() => operations.DeleteTag(request)), clientId: null))
        {
            return TagChangeRefused(TagGone);
        }

        LibraryChangeEvents.PublishTagCatalog(state, operations, "deleteTag");
        return Results.Ok();
    }

    /// <summary>
    /// Deletes a category, moving its tags to the category named or Uncategorized, merging each whose name a tag there has
    /// into that tag, in presets and profiles' filters too, and removing its id from stored filters and randomization
    /// settings, in one write, and refuses one the catalog doesn't have. It publishes <c>tagCatalogChanged</c>, from which
    /// devices drop the id, which lists the merges, and <c>profilesChanged</c> too when a profile hid the category or a
    /// merged tag, or a default filter had its match mode or named a merged tag.
    /// </summary>
    internal static IResult DeleteCategory(
        DeleteCategoryRequest request,
        ServerStateService state,
        LibraryPresetService presets,
        LibraryOperationsService operations,
        LibraryProfileService profiles)
    {
        if (string.IsNullOrWhiteSpace(request.CategoryId))
        {
            return Results.BadRequest(new { error = "categoryId is required" });
        }

        IReadOnlyList<(string FromId, string IntoId)> merges = [];
        var deleted = profiles.WriteTrackingVisibility(
            () => presets.WriteChangingFilters(() => operations.DeleteCategory(request, out merges)),
            clientId: null);
        if (!deleted)
        {
            return TagChangeRefused("That category doesn't exist.");
        }

        LibraryChangeEvents.PublishTagCatalog(
            state,
            operations,
            "deleteCategory",
            [.. merges.Select(merge => new TagMerge { FromId = merge.FromId, IntoId = merge.IntoId })]);
        return Results.Ok();
    }

    /// <summary>The reason for a 409 about a tag the catalog no longer has, as after another device deleted it.</summary>
    private const string TagGone = "That tag no longer exists.";

    /// <summary>The reason for a 409 about tags of which one the catalog no longer has.</summary>
    private const string OneTagGone = "One of the tags no longer exists.";

    /// <summary>
    /// The reason for a 409 about a new tag whose name a tag in its category already has, naming the category, since
    /// another category may have the name.
    /// </summary>
    internal static string TagNameTaken(string categoryName, string tagName) =>
        $"{categoryName} already has a tag named \"{tagName}\".";

    /// <summary>The 409 for a tag editor change the catalog didn't take, with its reason for the user.</summary>
    private static IResult TagChangeRefused(string reason) =>
        Results.Json(new { error = reason }, statusCode: StatusCodes.Status409Conflict);

    /// <summary>
    /// Adds and removes tags on every named item in one write, answers how many of them are in the library, and
    /// publishes <c>itemTagsChanged</c> listing them, or <c>resyncRequired</c> in its place past
    /// <see cref="ServerStateService.MaxEventItems"/> of them. It refuses a tag id the catalog doesn't have.
    /// </summary>
    internal static IResult ApplyItemTags(ApplyItemTagsRequest request, ServerStateService state, LibraryOperationsService operations)
    {
        if (request.ItemIds.Count == 0)
        {
            return Results.BadRequest(new { error = "itemIds must contain at least one id" });
        }

        var outcome = operations.ApplyItemTags(request, out var resolvedItemIds);
        if (outcome == ItemTagApplyOutcome.TagGone)
        {
            return TagChangeRefused(OneTagGone);
        }

        if (outcome != ItemTagApplyOutcome.Applied)
        {
            // No named file is in the catalog, as after a refresh removed the playing file, or each already had the tags.
            return resolvedItemIds.Count == 0
                ? Results.NotFound(new { error = ItemNotInLibrary })
                : TagChangeRefused("The tags were already that way.");
        }

        LibraryChangeEvents.PublishItemTags(state, resolvedItemIds, request.AddTagIds, request.RemoveTagIds);
        return Results.Ok(new BulkChangeResponse { Count = resolvedItemIds.Count });
    }

    /// <summary>
    /// Applies Auto Tag's assignments and publishes, for each tag that gained a file, <c>itemTagsChanged</c> listing the
    /// files that gained it, with one <c>resyncRequired</c> in place of every tag's past
    /// <see cref="ServerStateService.MaxEventItems"/> files. It refuses, applying nothing, an assignment whose tag the
    /// catalog no longer has.
    /// </summary>
    internal static IResult ApplyAutoTags(AutoTagApplyRequest request, LibraryOperationsService operations, ServerStateService state)
    {
        if (operations.ApplyAutoTags(request) is not { } response)
        {
            return TagChangeRefused(OneTagGone);
        }

        var applied = response.Applied;
        // Each applied entry is a tag that gained at least one file.
        if (applied.Count > 0)
        {
            state.PublishEachListingItems(
                "itemTagsChanged",
                applied
                    .Select(assignment => (assignment.ChangedItemIds.Count, (Func<object>)(() => new ItemTagsChangedPayload
                    {
                        ResolvedItemIds = assignment.ChangedItemIds,
                        AddedTagIds = [assignment.TagId],
                        RemovedTagIds = []
                    })))
                    .ToList());
        }

        return Results.Ok(response);
    }

    internal static IResult ServeThumbnail(HttpContext context, string itemId, RefreshPipelineService refresh) =>
        ServeItemImage(context, itemId, refresh.GetThumbnailPath);

    internal static IResult ServePoster(HttpContext context, string itemId, MoviePosterStore posters) =>
        ServeItemImage(context, itemId, posters.PathOf);

    /// <summary>An item's thumbnail or poster, the JPEG at <paramref name="pathOf"/> the item's id.</summary>
    private static IResult ServeItemImage(HttpContext context, string itemId, Func<string, string> pathOf)
    {
        if (string.IsNullOrWhiteSpace(itemId))
        {
            return Results.BadRequest(new { error = "itemId is required" });
        }

        // The id becomes a file name in the thumbnails folder or its posters' folder, so an id holding a separator or a
        // drive, such as a decoded `\` on Windows, could reach a file outside that folder.
        if (itemId.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0)
        {
            return Results.NotFound();
        }

        var file = new FileInfo(pathOf(itemId));
        if (!file.Exists)
        {
            return Results.NotFound();
        }

        // A URL carrying the current version never changes content, so the browser keeps it.
        // Any other request revalidates against the ETag.
        var version = ServedImage.Version(file);
        context.Response.Headers.CacheControl = string.Equals(context.Request.Query["v"].ToString(), version, StringComparison.Ordinal)
            ? "private, max-age=31536000, immutable"
            : "no-cache";
        return Results.File(
            file.FullName,
            "image/jpeg",
            lastModified: file.LastWriteTimeUtc,
            entityTag: new EntityTagHeaderValue($"\"{version}\""));
    }

    internal static IResult ServeMedia(
        HttpContext context,
        string token,
        ServerMediaTokenStore tokens,
        CancellationToken serverStopping)
    {
        if (!tokens.TryOpen(token, out var fullPath, out var lease))
        {
            return MediaNotFound();
        }

        HoldForResponse(context, lease, serverStopping);
        var fileState = MediaFileProbe.Probe(fullPath, out var readError);
        if (fileState == MediaFileState.Missing)
        {
            return MediaNotFound();
        }

        if (fileState == MediaFileState.Unreadable)
        {
            LoggerFor(context).LogEntry(
                LogLevel.Warning,
                new(ServerLogCategory.Action, "playback", "ReadMedia"),
                readError,
                "Media read failed.");
            return Results.Json(new { error = "Media can't be read" }, statusCode: StatusCodes.Status503ServiceUnavailable);
        }

        var contentType = ContentTypeProvider.TryGetContentType(fullPath, out var resolvedType)
            ? resolvedType
            : "application/octet-stream";
        return Results.File(fullPath, contentType, enableRangeProcessing: true);
    }

    /// <summary>The answer for a media token, file, or segment the server doesn't have.</summary>
    private static IResult MediaNotFound() => Results.NotFound(new { error = "Media not found" });

    /// <summary>
    /// Holds a media token through <paramref name="lease"/> while the response is open, so a player reading a long video
    /// through one response never loses it, and its lifetime runs again from the response's end. A player with a full
    /// buffer stops reading, and stopping the server waits for every open response, so the response is cut when the
    /// server starts stopping, and stop and restart don't wait on the player.
    /// </summary>
    private static void HoldForResponse(HttpContext context, IDisposable lease, CancellationToken serverStopping)
    {
        context.Response.RegisterForDispose(lease);
        context.Response.RegisterForDispose(serverStopping.Register(context.Abort));
    }

    /// <summary>
    /// How long an event stream goes with nothing written before it gets a ping, so a stream whose device went away
    /// without closing it fails a write and ends, and a device that hears nothing for longer knows its stream died.
    /// A write to a half-open socket succeeds into the kernel's send buffer, so the write fails only once TCP stops
    /// retransmitting: at least 924.6 seconds with Linux's default <c>tcp_retries2</c> of 15
    /// (https://docs.kernel.org/networking/ip-sysctl.html).
    /// </summary>
    internal static readonly TimeSpan EventStreamPingInterval = TimeSpan.FromSeconds(20);

    internal static async Task StreamEventsAsync(
        HttpContext context,
        ServerStateService state,
        ConnectedClientTracker clients,
        TimeProvider time,
        CancellationToken serverStopping)
    {
        context.Response.Headers.Append("Content-Type", "text/event-stream");
        context.Response.Headers.Append("Cache-Control", "no-cache");
        context.Response.Headers.Append("Connection", "keep-alive");
        // nginx buffers proxied responses by default, which would hold events back.
        context.Response.Headers.Append("X-Accel-Buffering", "no");

        // Stopping the server waits for every open response, so the stream also ends when the server starts stopping.
        using var streamEnd = CancellationTokenSource.CreateLinkedTokenSource(context.RequestAborted, serverStopping);
        var cancellationToken = streamEnd.Token;
        var serializerOptions = new JsonSerializerOptions(JsonSerializerDefaults.Web);
        var lastEventHeader = context.Request.Headers["Last-Event-ID"].ToString();
        var lastEventQuery = context.Request.Query["lastEventId"].ToString();
        var clientId = NormalizeOptionalIdentity(context.Request.Query["clientId"].ToString());
        var sessionId = NormalizeOptionalIdentity(context.Request.Query["sessionId"].ToString());
        var clientType = NormalizeOptionalIdentity(context.Request.Query["clientType"].ToString());
        var deviceName = NormalizeOptionalIdentity(context.Request.Query["deviceName"].ToString());
        var userAgent = context.Request.Headers["User-Agent"].ToString();
        var connectionId = clients.RegisterSseClient(
            clientId,
            sessionId,
            clientType,
            deviceName,
            userAgent,
            context.Connection.RemoteIpAddress?.ToString());
        var hasLastEvent = long.TryParse(lastEventHeader, out var lastEventRevision) ||
                           long.TryParse(lastEventQuery, out lastEventRevision);
        long lastDeliveredRevision = 0;
        var logger = LoggerFor(context);
        var opened = time.GetTimestamp();
        var openingLogged = false;
        void LogOpened(bool resumed, bool gap, int replayed)
        {
            openingLogged = true;
            logger.LogEntry(
                LogLevel.Information,
                new(ServerLogCategory.Connection, "sse", "OpenStream"),
                "Event stream opened connection={ConnectionId} client={ClientId} session={SessionId} resumed={Resumed} gap={Gap} replayed={Replayed}.",
                connectionId,
                clientId,
                sessionId,
                resumed,
                gap,
                replayed);
        }

        try
        {
            await context.Response.WriteAsync("retry: 1000\n\n", cancellationToken);
            await context.Response.Body.FlushAsync(cancellationToken);

            var reader = state.Subscribe(cancellationToken);
            if (!hasLastEvent)
            {
                LogOpened(resumed: false, gap: false, replayed: 0);
                // Sent before anything else so a client that receives no other event can still resume after a reconnect.
                // It does not move lastDeliveredRevision: an event already queued for this stream is still sent.
                await WriteSseEnvelopeAsync(context, state.CreateStreamOpenedEnvelope(), serializerOptions, cancellationToken);
            }
            else
            {
                var replay = state.GetReplayAfter(lastEventRevision);
                LogOpened(resumed: true, replay.GapDetected, replay.Events.Count);
                if (replay.GapDetected)
                {
                    var resyncEnvelope = state.CreateEnvelope(
                        ResyncRequiredPayload.EventType,
                        new ResyncRequiredPayload
                        {
                            Reason = ResyncRequiredPayload.RevisionGap,
                            LastEventId = lastEventRevision,
                            CurrentRevision = replay.CurrentRevision
                        });
                    await WriteSseEnvelopeAsync(context, resyncEnvelope, serializerOptions, cancellationToken);
                    lastDeliveredRevision = resyncEnvelope.Revision;
                }

                foreach (var missedEvent in replay.Events)
                {
                    await WriteSseEnvelopeAsync(context, missedEvent, serializerOptions, cancellationToken);
                    lastDeliveredRevision = Math.Max(lastDeliveredRevision, missedEvent.Revision);
                }
            }

            // One wait for the next event lasts across pings, since a channel's reader takes one waiter at a time.
            var eventArrival = reader.WaitToReadAsync(cancellationToken).AsTask();
            while (true)
            {
                if (!await WaitForEventOrPingAsync(eventArrival, time, cancellationToken))
                {
                    await WriteSsePingAsync(context, cancellationToken);
                    continue;
                }

                if (!await eventArrival)
                {
                    break;
                }

                while (reader.TryRead(out var envelope))
                {
                    if (envelope.Revision <= lastDeliveredRevision)
                    {
                        continue;
                    }

                    await WriteSseEnvelopeAsync(context, envelope, serializerOptions, cancellationToken);
                    lastDeliveredRevision = envelope.Revision;
                }

                eventArrival = reader.WaitToReadAsync(cancellationToken).AsTask();
            }
        }
        catch (OperationCanceledException) when (serverStopping.IsCancellationRequested && !context.RequestAborted.IsCancellationRequested)
        {
            // The server is stopping: end the response normally, and the client reconnects as after any dropped stream.
        }
        finally
        {
            // Disposing the linked source would detach it without cancelling, so the subscription would never end.
            streamEnd.Cancel();
            clients.UnregisterSseClient(connectionId);
            if (openingLogged)
            {
                logger.LogEntry(
                    LogLevel.Information,
                    new(ServerLogCategory.Connection, "sse", "CloseStream"),
                    "Event stream closed connection={ConnectionId} client={ClientId} session={SessionId} reason={Reason} durationMs={DurationMs}.",
                    connectionId,
                    clientId,
                    sessionId,
                    context.RequestAborted.IsCancellationRequested ? "clientGone" : serverStopping.IsCancellationRequested ? "serverStopping" : "failed",
                    (long)time.GetElapsedTime(opened).TotalMilliseconds);
            }
        }
    }

    internal static IResult HandlePairRequest(
        HttpContext context,
        string? token,
        ServerRuntimeOptions options,
        ServerSessionStore sessions)
    {
        if (!options.RequireAuth || string.IsNullOrEmpty(options.PairingToken))
        {
            return Results.Ok(new { paired = true, message = "Auth disabled" });
        }

        var effectiveToken = token ?? context.Request.Query["token"].ToString();
        if (string.IsNullOrEmpty(effectiveToken) ||
            !string.Equals(effectiveToken, options.PairingToken, StringComparison.Ordinal))
        {
            LoggerFor(context).LogEntry(
                LogLevel.Warning,
                new(ServerLogCategory.Access, "auth", "Pair"),
                "Pairing failed from {Address}: wrong or missing pairing token.",
                context.Connection.RemoteIpAddress?.ToString() ?? "unknown");
            return Results.Json(new { error = "The pairing token is wrong." }, statusCode: StatusCodes.Status401Unauthorized);
        }

        IssueSession(context, options, sessions, ServerSessionStore.ApiScope, options.PairingCookieName);
        return Results.Ok(new { paired = true, message = "Paired successfully" });
    }

    internal static IResult GetControlAccess() => Results.NoContent();

    internal static IResult HandleControlPairRequest(
        HttpContext context,
        string? token,
        ServerRuntimeOptions options,
        CoreSettingsService settings,
        ServerSessionStore sessions)
    {
        var control = settings.GetControlRuntimeSettings();
        if (string.IsNullOrWhiteSpace(control.AdminSharedToken) ||
            string.IsNullOrWhiteSpace(token) ||
            !string.Equals(control.AdminSharedToken, token, StringComparison.Ordinal))
        {
            var remote = context.Connection.RemoteIpAddress?.ToString() ?? "unknown";
            LoggerFor(context).LogEntry(
                LogLevel.Warning,
                new(ServerLogCategory.Access, "auth", "PairControl"),
                "Control pairing failed from {Address}: wrong or missing control token.",
                remote);
            return Results.Json(new { error = "The control token is wrong." }, statusCode: StatusCodes.Status401Unauthorized);
        }

        IssueSession(context, options, sessions, ServerSessionStore.ControlScope, options.ControlAdminCookieName);
        return Results.Ok(new { paired = true, message = "Control paired successfully" });
    }

    /// <summary>Starts a session in <paramref name="scope"/> and gives it to the client in the cookie.</summary>
    private static void IssueSession(HttpContext context, ServerRuntimeOptions options, ServerSessionStore sessions, string scope, string cookieName)
    {
        var sessionId = sessions.CreateSession(
            scope,
            DateTimeOffset.UtcNow,
            TimeSpan.FromHours(options.PairingSessionDurationHours));

        context.Response.Cookies.Append(
            cookieName,
            sessionId,
            PairingCookiePolicy.BuildCookieOptions(options, context.Request.IsHttps));
    }

    /// <summary>
    /// Waits for <paramref name="eventArrival"/>, or for <see cref="EventStreamPingInterval"/> on <paramref name="time"/>,
    /// whichever comes first, and says whether the event came first. The ping's wait ends either way, so no timer is
    /// left behind for each event. Throws once the stream ends.
    /// </summary>
    private static async Task<bool> WaitForEventOrPingAsync(Task<bool> eventArrival, TimeProvider time, CancellationToken cancellationToken)
    {
        using var pingWait = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        var ping = Task.Delay(EventStreamPingInterval, time, pingWait.Token);
        var first = await Task.WhenAny(eventArrival, ping);
        pingWait.Cancel();
        if (first == ping)
        {
            // A wait the stream's end cancelled throws here.
            await ping;
            return false;
        }

        return true;
    }

    /// <summary>
    /// A ping is a named event outside the envelope, with no <c>id</c>, so it takes no revision, moves no client's last
    /// event ID, stays out of the replay history, and isn't recorded in admin's API events, which a ping from each device
    /// would soon fill. It isn't an SSE comment, since <c>EventSource</c> passes none to the page, and it has a
    /// <c>data:</c> line, since a browser dispatches no event without one
    /// (https://html.spec.whatwg.org/multipage/server-sent-events.html#dispatchMessage).
    /// </summary>
    private static async Task WriteSsePingAsync(HttpContext context, CancellationToken cancellationToken)
    {
        await context.Response.WriteAsync("event: ping\ndata: {}\n\n", cancellationToken);
        await context.Response.Body.FlushAsync(cancellationToken);
    }

    private static async Task WriteSseEnvelopeAsync(
        HttpContext context,
        ServerEventEnvelope envelope,
        JsonSerializerOptions serializerOptions,
        CancellationToken cancellationToken)
    {
        var json = JsonSerializer.Serialize(envelope, serializerOptions);
        var telemetry = context.RequestServices.GetRequiredService<ApiTelemetryService>();
        telemetry.RecordOutgoingServerEvent(envelope.EventType);
        await context.Response.WriteAsync($"id: {envelope.Revision}\n", cancellationToken);
        await context.Response.WriteAsync($"event: {envelope.EventType}\n", cancellationToken);
        await context.Response.WriteAsync($"data: {json}\n\n", cancellationToken);
        await context.Response.Body.FlushAsync(cancellationToken);
    }

    private static string? NormalizeOptionalIdentity(string? value)
    {
        if (string.IsNullOrWhiteSpace(value))
        {
            return null;
        }

        return value.Trim();
    }

    private static SessionInfoSnapshot MapSessionSnapshot(SessionSnapshot snapshot)
    {
        return new SessionInfoSnapshot
        {
            SessionId = snapshot.SessionId,
            CreatedUtc = snapshot.CreatedUtc,
            LastSeenUtc = snapshot.LastSeenUtc,
            ExpiresUtc = snapshot.ExpiresUtc
        };
    }

    internal static IResult UpdateControlSettings(
        HttpContext context,
        ControlRuntimeSettingsSnapshot snapshot,
        ServerRuntimeOptions options,
        CoreSettingsService settings,
        ServerSessionStore sessions)
    {
        var before = settings.GetControlRuntimeSettings();
        var (appliedSettings, applyResult) = settings.UpdateControlRuntimeSettings(snapshot);
        if (applyResult.Accepted)
        {
            if (!string.Equals(before.AdminSharedToken, appliedSettings.AdminSharedToken, StringComparison.Ordinal))
            {
                // A new control token ends every control session, so a leaked token stops working everywhere.
                var ended = sessions.EndSessions(ServerSessionStore.ControlScope);
                LoggerFor(context).LogEntry(
                    LogLevel.Information,
                    new(ServerLogCategory.Access, "auth", "ChangeControlToken"),
                    "Control token changed; ended {Ended} control session(s).",
                    ended);

                // A non-local caller gets a fresh session so the rest of its save still goes through.
                if (!LocalRequest.IsLocal(context))
                {
                    IssueSession(context, options, sessions, ServerSessionStore.ControlScope, options.ControlAdminCookieName);
                }
            }

            if (before.DevChannelEnabled != appliedSettings.DevChannelEnabled)
            {
                context.RequestServices.GetService<IServerUpdateChannelCoordinator>()?.NotifyDevChannelChanged();
            }
        }

        return Results.Ok(new
        {
            settings = appliedSettings,
            result = applyResult
        });
    }

    internal static IResult UpdateRefreshSettings(RefreshSettingsUpdateRequest request, RefreshPipelineService refresh)
    {
        return Results.Ok(refresh.UpdateSettings(request));
    }
}
