using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.StaticFiles;
using Microsoft.Extensions.DependencyInjection.Extensions;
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
    private static readonly FileExtensionContentTypeProvider ContentTypeProvider = new();

    public static void AddReelRouletteServer(this IServiceCollection services)
    {
        services.AddSingleton(sp => OpenLibraryCatalog(
            ServerDataPaths.DataDirectory(),
            sp.GetRequiredService<ILogger<LibraryCatalogHost>>()));
        services.AddSingleton<ServerStateService>();
        services.AddSingleton<LibraryPresetService>();
        // A host that loaded the settings itself, as the server app does to choose its listen URL, registers that instance first.
        services.TryAddSingleton(sp => new CoreSettingsService(sp.GetRequiredService<ServerRuntimeOptions>(), ServerDataPaths.DataDirectory()));
        services.TryAddSingleton(TimeProvider.System);
        services.AddSingleton<ServerMediaTokenStore>();
        services.AddSingleton<LibraryPlaybackService>();
        services.AddSingleton<RefreshPipelineService>();
        services.AddSingleton<LibraryOperationsService>();
        services.AddSingleton<LibraryProfileService>();
        services.AddSingleton<LibrarySourceService>();
        services.AddSingleton<LibraryCatalogGate>();
        services.AddSingleton<LibraryCatalogTransferService>();
        services.AddSingleton<ServerSessionStore>();
        services.AddSingleton<ApiTelemetryService>();
        services.AddSingleton<ConnectedClientTracker>();
        services.AddSingleton<OperatorTestingService>();
        services.AddSingleton(_ => new ServerLogService());
        services.AddHostedService(sp => sp.GetRequiredService<RefreshPipelineService>());
    }

    /// <summary>
    /// Opens the catalog as the server starts: logs the outcome and, with a library, attaches the catalog
    /// backup, which takes a startup backup and backs up after each catalog write.
    /// </summary>
    internal static LibraryCatalogHost OpenLibraryCatalog(string appDataRoot, ILogger logger)
    {
        LibraryCatalogTransferService.DiscardStaleFiles(appDataRoot);
        var host = LibraryCatalogHost.Open(appDataRoot);
        if (!host.HasLibrary)
        {
            // No backup is attached, so neither a backup nor rotation runs against these files.
            logger.LogWarning("Running without a library: {Reason}", host.UnavailableMessage);
            var log = new ServerLogService(appDataRoot, logger);
            log.Append("warn", host.UnavailableMessage!);
            if (host.UnavailableDetail != null)
            {
                logger.LogWarning("{Detail}", host.UnavailableDetail);
                log.Append("warn", host.UnavailableDetail);
            }

            return host;
        }

        logger.LogInformation(
            "Opened library catalog {DatabasePath}.",
            host.Session.DatabasePath);
        if (host.MigrationMessage != null)
        {
            logger.LogInformation("{Message}", host.MigrationMessage);
            new ServerLogService(appDataRoot, logger).Append("info", host.MigrationMessage);
        }

        LibraryCatalogBackup.Attach(host.Session, appDataRoot, logger);
        return host;
    }

    /// <summary>The steps every request passes before its endpoint, in order.</summary>
    internal static void UseRequestPipeline(IApplicationBuilder app, ServerRuntimeOptions options)
    {
        // First, so every later step sees the client's address, scheme, and host from a proxy on this machine.
        var proxyForwarding = new ProxyForwarding(app.ApplicationServices.GetRequiredService<ServerLogService>());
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

        app.Use(async (context, next) =>
        {
            var path = context.Request.Path.Value ?? string.Empty;
            var isApiRequest = path.StartsWith("/api", StringComparison.OrdinalIgnoreCase);
            if (!isApiRequest)
            {
                await next();
                return;
            }

            if (path.StartsWith("/api/version", StringComparison.OrdinalIgnoreCase) ||
                path.StartsWith("/api/capabilities", StringComparison.OrdinalIgnoreCase) ||
                path.StartsWith("/api/pair", StringComparison.OrdinalIgnoreCase))
            {
                await next();
                return;
            }

            var testing = context.RequestServices.GetRequiredService<OperatorTestingService>().GetSnapshot();
            if (testing.TestingModeEnabled && testing.ForceApiUnavailable)
            {
                context.Response.StatusCode = StatusCodes.Status503ServiceUnavailable;
                await context.Response.WriteAsJsonAsync(new { error = "Testing mode: API unavailable simulation active." });
                return;
            }

            await next();
        });

        // Installed whether or not API pairing is required: the control plane always needs it.
        app.Use((context, next) =>
        {
            var sessions = context.RequestServices.GetRequiredService<ServerSessionStore>();
            var settings = context.RequestServices.GetRequiredService<CoreSettingsService>();
            return new ServerPairingAuthMiddleware(next, options, sessions, settings).InvokeAsync(context);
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

        app.MapPost("/control/pair", (HttpContext context, PairRequest? request, ServerSessionStore sessions, CoreSettingsService settings, ServerLogService logs) =>
        {
            return HandleControlPairRequest(context, request?.Token, options, settings, sessions, logs);
        });

        // The /control gate answers 401 to a caller it doesn't accept, so reaching this means the caller may do admin actions.
        app.MapGet("/control/access", GetControlAccess);

        app.MapGet("/api/version", GetVersion);

        app.MapGet("/api/capabilities", GetCapabilities);

        app.MapGet("/control/status", GetControlStatus);

        app.MapGet("/control/settings", (CoreSettingsService settings) =>
        {
            return Results.Ok(settings.GetControlRuntimeSettings());
        });

        app.MapPost("/control/settings", (HttpContext context, ControlRuntimeSettingsSnapshot snapshot, CoreSettingsService settings, ServerSessionStore sessions) =>
        {
            return UpdateControlSettings(context, snapshot, options, settings, sessions);
        });

        app.MapGet("/control/logs/server", GetServerLogs);

        app.MapGet("/control/testing", (OperatorTestingService testingService) =>
        {
            return Results.Ok(testingService.GetSnapshot());
        });

        app.MapPost("/control/testing/update", UpdateTesting);

        app.MapPost("/control/testing/reset", ResetTesting);

        app.MapGet("/api/presets", GetPresets);

        app.MapGet("/api/sources", (LibrarySourceService sources) => Results.Ok(sources.GetSources()));

        app.MapPost("/api/sources/check-path", CheckSourcePath);

        app.MapPost("/api/sources/add", AddSource);

        app.MapPost("/api/sources/{sourceId}/rename", RenameSource);

        app.MapPost("/api/sources/{sourceId}/enabled", SetSourceEnabled);

        app.MapPost("/api/sources/{sourceId}/remove", RemoveSource);

        app.MapPost("/api/library/item", ReadLibraryItem);

        app.MapPost("/api/library/query", QueryLibrary);

        app.MapPost("/api/library/query-ids", QueryLibraryIds);

        app.MapPost("/api/library/item-summary", SummarizeItems);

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

        app.MapGet("/api/profiles", (LibraryProfileService profiles) => Results.Ok(profiles.GetProfileList()));

        app.MapPost("/api/profiles/add", AddProfile);

        app.MapPost("/api/profiles/{profileId}/update", UpdateProfile);

        app.MapPost("/api/profiles/{profileId}/delete", DeleteProfile);

        app.MapGet("/api/profiles/{profileId}/state", GetProfileState);

        app.MapPost("/api/profiles/{profileId}/values", SaveProfileValues);

        app.MapPost("/api/profiles/{profileId}/filter", SaveProfileFilter);

        app.MapPost("/api/profiles/visibility", SetVisibility);

        app.MapPost("/api/random", SelectRandom);

        app.MapPost("/api/random/cycle", GetRandomCycle);

        app.MapPost("/api/random/reset", ResetRandom);

        app.MapPost("/api/play/{itemId}", PlayItem);

        app.MapPost("/api/show-in-file-manager/{itemId}", ShowInFileManager);

        app.MapGet("/api/media/{token}", (HttpContext context, string token, LibraryPlaybackService playback, OperatorTestingService testingService, IHostApplicationLifetime lifetime) =>
            ServeMedia(context, token, playback, testingService, lifetime.ApplicationStopping));

        app.MapPost("/api/favorite", SetFavorite);

        app.MapPost("/api/blacklist", SetBlacklist);

        app.MapPost("/api/rating", SetRating);

        app.MapPost("/api/bulk/item-state", SetBulkItemState);

        app.MapPost("/api/bulk/rating", SetBulkRating);

        app.MapPost("/api/record-playback", RecordPlayback);

        app.MapPost("/api/playback/clear-stats", ClearPlaybackStats);

        app.MapPost("/api/tag-editor/model", (TagEditorModelRequest request, LibraryOperationsService operations) =>
        {
            var model = operations.GetTagEditorModel(request);
            return Results.Ok(model);
        });

        app.MapPost("/api/tag-editor/apply-item-tags", ApplyItemTags);

        app.MapPost("/api/tag-editor/upsert-category", UpsertCategory);

        app.MapPost("/api/tag-editor/upsert-tag", UpsertTag);

        app.MapPost("/api/tag-editor/rename-tag", RenameTag);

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

        app.MapPost("/api/duplicates/scan", (DuplicateScanRequest request, LibraryOperationsService operations) =>
        {
            return Results.Ok(operations.ScanDuplicates(request));
        });

        app.MapPost("/api/duplicates/apply", ApplyDuplicates);

        app.MapPost("/api/autotag/scan", ScanAutoTags);

        app.MapPost("/api/autotag/apply", ApplyAutoTags);

        app.MapPost("/api/logs/client", (ClientLogRequest request, LibraryOperationsService operations) =>
        {
            operations.AppendClientLog(request);
            return Results.Ok(new { accepted = true });
        });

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

        app.MapGet("/api/events", (HttpContext context, ServerStateService state, ConnectedClientTracker clients, OperatorTestingService testingService, IHostApplicationLifetime lifetime) =>
            StreamEventsAsync(context, state, clients, testingService, lifetime.ApplicationStopping));
    }

    /// <summary>
    /// The server's status for admin and the recovery page: its clients, its API events, its testing state, its library
    /// state, and when it started.
    /// </summary>
    internal static IResult GetControlStatus(
        ServerRuntimeOptions runtime,
        CoreSettingsService settings,
        ServerSessionStore sessions,
        ApiTelemetryService telemetry,
        ConnectedClientTracker clients,
        OperatorTestingService testingService,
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
            Testing = testingService.GetSnapshot(),
            LibraryState = catalog.StateName,
            LibraryMessage = catalog.UnavailableMessage
        });
    }

    /// <summary>
    /// <c>GET /control/logs/server</c>: the newest lines of <c>last.log</c> that match its filters. <c>level</c> and
    /// <c>source</c> each take several values as repeated query keys, and <c>from</c> is an instant with its offset.
    /// </summary>
    internal static IResult GetServerLogs(int? tail, string? contains, string[]? level, string[]? source, DateTimeOffset? from, ServerLogService logs)
    {
        return Results.Ok(logs.Read(tail ?? 200, contains, level, source, from));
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

    internal static IResult PlayItem(
        string itemId,
        PlayItemRequest? body,
        LibraryPlaybackService playback,
        LibraryOperationsService operations,
        ServerStateService state,
        OperatorTestingService testingService)
    {
        var testing = testingService.GetSnapshot();
        var forceMediaMissing = testing.TestingModeEnabled && testing.ForceMediaMissing;
        body ??= new PlayItemRequest();
        body.ClientId = NormalizeOptionalIdentity(body.ClientId);
        body.SessionId = NormalizeOptionalIdentity(body.SessionId);

        if (!playback.TryPlayItem(itemId, forceMediaMissing, out var playResponse, out var statusCode, out var error, out var errorCode))
        {
            return Results.Json(new { error, code = errorCode }, statusCode: statusCode);
        }

        // A fresh media URL for an item already playing counts no second play, and nothing counts while Don't record
        // plays is on.
        if (!body.RecordPlayback)
        {
            return Results.Ok(playResponse);
        }

        // A refresh can remove the item after the play read it, so the play answers as for an item no longer there.
        var recorded = operations.RecordPlayback(playResponse!.ItemId);
        if (!recorded.Found)
        {
            return Results.Json(
                new { error = ItemNotInLibrary, code = LibraryPlaybackService.PlayItemErrorNotFound },
                statusCode: StatusCodes.Status404NotFound);
        }

        state.PublishExternal("playbackRecorded", new PlaybackRecordedPayload
        {
            ItemId = recorded.ItemId,
            ClientId = body.ClientId,
            SessionId = body.SessionId,
            PlayCount = recorded.PlayCount,
            LastPlayedUtc = recorded.LastPlayedUtc,
            PreviousLastPlayedUtc = recorded.PreviousLastPlayedUtc
        });
        return Results.Ok(playResponse);
    }

    internal static IResult GetPresets(LibraryPresetService presets)
    {
        return Results.Ok(presets.GetPresets().Select(ApiContractMapper.MapPreset).ToList());
    }

    /// <summary>Adds a preset, publishing <c>profilesChanged</c> too when it shows only in some profiles.</summary>
    internal static IResult AddPreset(AddPresetRequest request, LibraryPresetService presets, LibraryProfileService profiles)
    {
        if (LibraryPresetKinds.Parse(request.Kind) is not { } kind)
        {
            return PresetKindNotValid();
        }

        var clientId = NormalizeOptionalIdentity(request.ClientId);
        var result = profiles.WriteTrackingVisibility(
            () => presets.CreatePreset(
                kind,
                request.Name,
                PresetContent(kind, request.FilterState, request.Values),
                clientId,
                NormalizeOptionalIdentity(request.OnlyProfileId)),
            clientId);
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

    internal static IResult AddProfile(AddProfileRequest request, LibraryProfileService profiles)
    {
        var result = profiles.CreateProfile(
            request.Name,
            request.Color,
            request.FollowsAllSources,
            request.SourceIds,
            NormalizeOptionalIdentity(request.ClientId),
            HiddenLists(request.HiddenTags, request.HiddenCategoryIds, request.HiddenPresetIds));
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
            Hidden = HiddenLists(request.HiddenTags, request.HiddenCategoryIds, request.HiddenPresetIds)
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

    /// <summary>Sets a tag's, category's, or preset's visibility, answering an empty 200.</summary>
    internal static IResult SetVisibility(SetVisibilityRequest request, LibraryProfileService profiles)
    {
        LibraryCatalogVisibilityKind? kind = request.Kind?.Trim().ToLowerInvariant() switch
        {
            "tag" => LibraryCatalogVisibilityKind.Tag,
            "category" => LibraryCatalogVisibilityKind.Category,
            "preset" => LibraryCatalogVisibilityKind.Preset,
            _ => null
        };
        if (kind is not { } known)
        {
            return Results.BadRequest(new { error = "kind must be tag, category, or preset" });
        }

        var result = profiles.SetVisibility(known, request.Id, request.ShowsInNewProfiles, request.ProfileIds, NormalizeOptionalIdentity(request.ClientId));
        return ProfileWritten(result, answersWithProfile: false);
    }

    /// <summary>A profile write's hidden lists, or null when the request names none, which keeps every kind.</summary>
    private static ProfileHiddenLists? HiddenLists(List<string>? tags, List<string>? categoryIds, List<string>? presetIds) =>
        tags == null && categoryIds == null && presetIds == null
            ? null
            : new ProfileHiddenLists { TagNames = tags, CategoryIds = categoryIds, PresetIds = presetIds };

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
        OperatorTestingService testingService,
        LibraryCatalogHost catalog,
        CoreSettingsService settings)
    {
        var version = state.GetVersion();
        AddCallerCapabilities(context, version.Capabilities);
        version.LibraryState = catalog.StateName;
        version.LibraryMessage = catalog.UnavailableMessage;
        version.SettingsMessage = settings.UnreadableMessage;
        var testing = testingService.GetSnapshot();
        if (testing.TestingModeEnabled && testing.ForceApiVersionMismatch)
        {
            version.ApiVersion = "99";
            version.SupportedApiVersions = ["99"];
        }

        if (testing.TestingModeEnabled && testing.ForceCapabilityMismatch)
        {
            version.Capabilities = version.Capabilities
                .Where(capability => !string.Equals(capability, "identity.sessionId", StringComparison.Ordinal))
                .ToList();
        }

        return Results.Ok(version);
    }

    /// <summary>The same capabilities as <see cref="GetVersion"/>, including the ones that depend on the caller.</summary>
    internal static IResult GetCapabilities(HttpContext context, ServerStateService state, OperatorTestingService testingService)
    {
        var capabilities = state.GetVersion().Capabilities;
        AddCallerCapabilities(context, capabilities);
        var testing = testingService.GetSnapshot();
        if (testing.TestingModeEnabled && testing.ForceCapabilityMismatch)
        {
            capabilities = capabilities
                .Where(capability => !string.Equals(capability, "identity.sessionId", StringComparison.Ordinal))
                .ToList();
        }

        return Results.Ok(new
        {
            capabilities
        });
    }

    /// <summary>
    /// Lists the file manager capability only for a caller the show-in-file-manager route would accept: a direct
    /// request from the server machine, while the server has a desktop to open a file manager in.
    /// </summary>
    private static void AddCallerCapabilities(HttpContext context, List<string> capabilities)
    {
        if (LocalRequest.IsLocal(context) && context.RequestServices.GetService<IFileManagerLauncher>()?.IsAvailable == true)
        {
            capabilities.Add(ShowInFileManagerCapability);
        }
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
        var logs = context.RequestServices.GetService<ServerLogService>();
        var id = itemId?.Trim() ?? "";
        void Log(string outcome, string level = "info") =>
            logs?.Append(level, $"Show in file manager item={id} outcome={outcome}.");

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

        if (!File.Exists(item.FullPath))
        {
            Log("file-missing");
            return Results.Json(new { error = "The file isn't on disk.", code = FileManagerErrorFileMissing }, statusCode: StatusCodes.Status404NotFound);
        }

        var result = await launcher.ShowAsync(item.FullPath, context.RequestAborted);
        if (!result.Shown)
        {
            Log($"failed error={result.ErrorType}", "warn");
            return Results.Json(
                new { error = "No file manager on the server machine answered.", code = FileManagerErrorFailed },
                statusCode: StatusCodes.Status500InternalServerError);
        }

        Log(result.ShownWith!);
        return Results.NoContent();
    }

    internal static IResult SetFavorite(FavoriteRequest request, ServerStateService state, LibraryOperationsService operations)
    {
        if (string.IsNullOrWhiteSpace(request.ItemId))
        {
            return Results.BadRequest(new { error = "itemId is required" });
        }

        return PublishItemState(state, operations.SetFavorite(request.ItemId, request.IsFavorite), request.ClientId);
    }

    internal static IResult SetBlacklist(BlacklistRequest request, ServerStateService state, LibraryOperationsService operations)
    {
        if (string.IsNullOrWhiteSpace(request.ItemId))
        {
            return Results.BadRequest(new { error = "itemId is required" });
        }

        return PublishItemState(state, operations.SetBlacklist(request.ItemId, request.IsBlacklisted), request.ClientId);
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
    /// Deletes the named items' files from disk and removes those items, for a caller the <c>/control</c> routes
    /// accept, and publishes <c>itemsRemoved</c> with the items it removed.
    /// </summary>
    internal static IResult DeleteFiles(
        HttpContext context,
        DeleteFilesRequest request,
        ServerRuntimeOptions options,
        ServerSessionStore sessions,
        CoreSettingsService settings,
        ServerLogService logs,
        ServerStateService state,
        LibraryOperationsService operations)
    {
        if (RefuseNonAdmin(context, "Delete files", FileDeletionNeedsControlToken, options, sessions, settings, logs) is { } refused)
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
        ServerLogService logs,
        ServerStateService state,
        LibraryOperationsService operations)
    {
        if (RefuseNonAdmin(context, "Duplicate apply", FileDeletionNeedsControlToken, options, sessions, settings, logs) is { } refused)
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
        CoreSettingsService settings,
        ServerLogService logs)
    {
        if (ServerPairingAuthMiddleware.IsControlRequestAuthorized(context, options, sessions, settings))
        {
            return null;
        }

        var remote = context.Connection.RemoteIpAddress?.ToString() ?? "unknown";
        logs.Append("warn", $"{action} refused from {remote}: no control session or control token.");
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
        ServerLogService logs,
        LibraryOperationsService operations,
        LibraryCatalogHost catalog,
        LibraryCatalogGate gate,
        TimeProvider clock)
    {
        if (RefuseNonAdmin(context, "Library export", LibraryExportNeedsControlToken, options, sessions, settings, logs) is { } refused)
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
        ServerLogService logs,
        LibraryCatalogTransferService transfer)
    {
        if (RefuseNonAdmin(context, "Library import", LibraryTransferNeedsControlToken, options, sessions, settings, logs) is { } refused)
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
            return TransferResult(LibraryTransferOutcome.Refused(StatusCodes.Status413PayloadTooLarge, LibraryCatalogTransferService.UploadTooLarge));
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
        ServerLogService logs,
        LibraryCatalogTransferService transfer)
    {
        if (RefuseNonAdmin(context, "Library import", LibraryTransferNeedsControlToken, options, sessions, settings, logs) is { } refused)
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
        ServerLogService logs,
        LibraryCatalogTransferService transfer)
    {
        if (RefuseNonAdmin(context, "Library import cancel", LibraryTransferNeedsControlToken, options, sessions, settings, logs) is { } refused)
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
        ServerLogService logs,
        LibraryCatalogTransferService transfer)
    {
        return RefuseNonAdmin(context, "Backup list", LibraryTransferNeedsControlToken, options, sessions, settings, logs)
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

    /// <summary>Why a typed folder can't be added as a source, or no message when it can, for an admin caller.</summary>
    internal static IResult CheckSourcePath(
        HttpContext context,
        SourcePathRequest? request,
        ServerRuntimeOptions options,
        ServerSessionStore sessions,
        CoreSettingsService settings,
        ServerLogService logs,
        LibrarySourceService sources)
    {
        return RefuseSourceManagement(context, "Source path check", options, sessions, settings, logs)
            ?? Results.Ok(new SourcePathCheckResponse { Message = sources.CheckPath(request?.RootPath, request?.ForImport == true) });
    }

    /// <summary>Adds a folder on the server as a source and starts a refresh, for an admin caller.</summary>
    internal static IResult AddSource(
        HttpContext context,
        SourcePathRequest? request,
        ServerRuntimeOptions options,
        ServerSessionStore sessions,
        CoreSettingsService settings,
        ServerLogService logs,
        LibrarySourceService sources)
    {
        return RefuseSourceManagement(context, "Source add", options, sessions, settings, logs)
            ?? SourceWritten(sources.Add(request?.RootPath));
    }

    /// <summary>Renames a source, for an admin caller.</summary>
    internal static IResult RenameSource(
        HttpContext context,
        string sourceId,
        RenameSourceRequest? request,
        ServerRuntimeOptions options,
        ServerSessionStore sessions,
        CoreSettingsService settings,
        ServerLogService logs,
        LibrarySourceService sources)
    {
        return RefuseSourceManagement(context, "Source rename", options, sessions, settings, logs)
            ?? SourceWritten(sources.Rename(sourceId, request?.DisplayName));
    }

    /// <summary>Enables or disables a source, for an admin caller.</summary>
    internal static IResult SetSourceEnabled(
        HttpContext context,
        string sourceId,
        UpdateSourceEnabledRequest request,
        ServerRuntimeOptions options,
        ServerSessionStore sessions,
        CoreSettingsService settings,
        ServerLogService logs,
        LibrarySourceService sources)
    {
        return RefuseSourceManagement(context, "Source enable", options, sessions, settings, logs)
            ?? SourceWritten(sources.SetEnabled(sourceId, request.IsEnabled));
    }

    /// <summary>Removes a source and its items, whose files stay on disk, for an admin caller.</summary>
    internal static IResult RemoveSource(
        HttpContext context,
        string sourceId,
        ServerRuntimeOptions options,
        ServerSessionStore sessions,
        CoreSettingsService settings,
        ServerLogService logs,
        LibrarySourceService sources)
    {
        return RefuseSourceManagement(context, "Source remove", options, sessions, settings, logs)
            ?? SourceWritten(sources.Remove(sourceId));
    }

    private static IResult? RefuseSourceManagement(
        HttpContext context,
        string action,
        ServerRuntimeOptions options,
        ServerSessionStore sessions,
        CoreSettingsService settings,
        ServerLogService logs) =>
        RefuseNonAdmin(context, action, SourceManagementNeedsControlToken, options, sessions, settings, logs);

    private static IResult SourceWritten(SourceWriteResult result)
    {
        return result.Status switch
        {
            SourceWriteStatus.Done => result.Source == null ? Results.Ok() : Results.Ok(result.Source),
            SourceWriteStatus.NotFound => Results.NotFound(new { error = result.Error }),
            _ => Results.BadRequest(new { error = result.Error })
        };
    }

    /// <summary>One page of the library query, in the sources of the request's profile.</summary>
    internal static IResult QueryLibrary(
        LibraryQueryRequest? request,
        LibraryOperationsService operations,
        RefreshPipelineService refresh,
        LibraryProfileService profiles)
    {
        var outcome = operations.QueryLibrary(request, refresh.EnrichListedItems, profiles.ResolveView(request?.ProfileId));
        if (!outcome.Accepted || outcome.Body == null)
        {
            return Results.BadRequest(new { error = outcome.Error ?? "Invalid library query" });
        }

        return Results.Json(outcome.Body);
    }

    /// <summary>The library's stats, with totals over the sources of the profile the query names.</summary>
    internal static IResult GetLibraryStats(string? profileId, LibraryOperationsService operations, LibraryProfileService profiles)
    {
        return Results.Ok(operations.GetLibraryStats(profiles.ResolveView(profileId)));
    }

    /// <summary>
    /// A random pick from the sources of the request's profile, in that profile's shuffle cycle. A pick publishes
    /// <c>randomCycleChanged</c>.
    /// </summary>
    internal static IResult SelectRandom(
        RandomRequest request,
        ServerStateService state,
        LibraryPresetService presets,
        LibraryPlaybackService playback,
        LibraryProfileService profiles)
    {
        var profile = profiles.ResolveView(request.ProfileId);
        if (!playback.TrySelectRandom(
            request,
            presets.GetPresets(LibraryPresetKind.Filter),
            out var response,
            out var statusCode,
            out var error,
            profile))
        {
            return Results.Json(new { error }, statusCode: statusCode);
        }

        if (response?.Item != null)
        {
            PublishRandomCycle(state, profile);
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

        PublishRandomCycle(state, profile);
        return Results.NoContent();
    }

    private static void PublishRandomCycle(ServerStateService state, LibraryProfileView profile) =>
        state.PublishExternal(RandomCycleChangedPayload.EventType, new RandomCycleChangedPayload { ProfileId = profile.ProfileId });

    /// <summary>The Shuffle cycle numbers a pick with the same request, in the sources of its profile, would start from.</summary>
    internal static IResult GetRandomCycle(RandomRequest request, LibraryPresetService presets, LibraryPlaybackService playback, LibraryProfileService profiles)
    {
        return playback.TryGetRandomCycle(
            request,
            presets.GetPresets(LibraryPresetKind.Filter),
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
    /// How many of the named items are in the library, and how many of them are favorites, are blacklisted, and have
    /// playback stats to clear.
    /// </summary>
    internal static IResult SummarizeItems(LibraryItemSummaryRequest? request, LibraryOperationsService operations)
    {
        return Results.Ok(operations.SummarizeItems(request));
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

    internal static IResult RecordPlayback(RecordPlaybackRequest request, ServerStateService state, LibraryOperationsService operations)
    {
        if (string.IsNullOrWhiteSpace(request.ItemId))
        {
            return Results.BadRequest(new { error = "itemId is required" });
        }

        request.ClientId = NormalizeOptionalIdentity(request.ClientId);
        request.SessionId = NormalizeOptionalIdentity(request.SessionId);
        var recorded = operations.RecordPlayback(request.ItemId);
        if (!recorded.Found)
        {
            return Results.NotFound(new { error = ItemNotInLibrary });
        }

        var envelope = state.PublishExternal("playbackRecorded", new PlaybackRecordedPayload
        {
            ItemId = recorded.ItemId,
            ClientId = request.ClientId,
            SessionId = request.SessionId,
            PlayCount = recorded.PlayCount,
            LastPlayedUtc = recorded.LastPlayedUtc,
            PreviousLastPlayedUtc = recorded.PreviousLastPlayedUtc
        });
        return Results.Ok(new RecordPlaybackResponse
        {
            ItemId = recorded.ItemId,
            Revision = envelope.Revision,
            PlayCount = recorded.PlayCount,
            LastPlayedUtc = recorded.LastPlayedUtc
        });
    }

    /// <summary>
    /// Saves a category, publishing <c>profilesChanged</c> too when a new one shows only in some profiles. Its only
    /// refusal, a blank name, is answered 400 before the catalog sees it.
    /// </summary>
    internal static IResult UpsertCategory(
        UpsertCategoryRequest request,
        ServerStateService state,
        LibraryOperationsService operations,
        LibraryProfileService profiles)
    {
        if (string.IsNullOrWhiteSpace(request.Id) || string.IsNullOrWhiteSpace(request.Name))
        {
            return Results.BadRequest(new { error = "id and name are required" });
        }

        _ = profiles.WriteTrackingVisibility(() => operations.UpsertCategory(request), clientId: null);
        return ReplyWithTagCatalog(state, operations, "upsertCategory");
    }

    /// <summary>
    /// Creates a tag, or moves one to another category, and refuses one already in the category it names. It publishes
    /// <c>profilesChanged</c> too when a new tag shows only in some profiles.
    /// </summary>
    internal static IResult UpsertTag(
        UpsertTagRequest request,
        ServerStateService state,
        LibraryOperationsService operations,
        LibraryProfileService profiles)
    {
        if (string.IsNullOrWhiteSpace(request.Name))
        {
            return Results.BadRequest(new { error = "name is required" });
        }

        return profiles.WriteTrackingVisibility(() => operations.UpsertTag(request), clientId: null)
            ? ReplyWithTagCatalog(state, operations, "upsertTag")
            : TagChangeRefused($"A tag named \"{request.Name.Trim()}\" already exists.");
    }

    /// <summary>
    /// Renames a tag, merging it into one that has the new name, in presets and profiles' filters too, and refuses a tag
    /// the catalog doesn't have. It publishes <c>profilesChanged</c> too when a profile hid either tag or a default
    /// filter named the old one.
    /// </summary>
    internal static IResult RenameTag(
        RenameTagRequest request,
        ServerStateService state,
        LibraryPresetService presets,
        LibraryOperationsService operations,
        LibraryProfileService profiles)
    {
        if (string.IsNullOrWhiteSpace(request.OldName) || string.IsNullOrWhiteSpace(request.NewName))
        {
            return Results.BadRequest(new { error = "oldName and newName are required" });
        }

        var oldName = request.OldName.Trim();
        List<string> changedItemIds = [];
        // Each profile's filters take the new name, as presets do, within the one profilesChanged.
        var renamed = profiles.WriteTrackingVisibility(
            () =>
            {
                if (!operations.RenameTag(request, out changedItemIds))
                {
                    return false;
                }

                profiles.ReviseFilters("tag rename", root => FilterTagRevision.RenameTag(root, request.OldName, request.NewName));
                return true;
            },
            clientId: null);
        if (!renamed)
        {
            return TagChangeRefused($"There's no tag named \"{oldName}\".");
        }

        _ = presets.RenameTag(request.OldName, request.NewName);
        var newName = request.NewName.Trim();
        if (changedItemIds.Count > 0 && !string.Equals(oldName, newName, StringComparison.Ordinal))
        {
            // Every item, past the event cap too, since other devices retarget their filters from this event.
            state.PublishExternal("itemTagsChanged", new ItemTagsChangedPayload
            {
                ResolvedItemIds = changedItemIds,
                AddedTags = [newName],
                RemovedTags = [oldName],
                CatalogReplacedTag = oldName,
                CatalogReplacementTag = newName
            });
        }

        return ReplyWithTagCatalog(state, operations, "renameTag");
    }

    /// <summary>
    /// Deletes a tag from the catalog, every item, presets, and profiles' filters, and refuses one that neither the
    /// catalog nor an item has. It publishes <c>profilesChanged</c> too when a profile hid the tag or a default
    /// filter named it.
    /// </summary>
    internal static IResult DeleteTag(
        DeleteTagRequest request,
        ServerStateService state,
        LibraryPresetService presets,
        LibraryOperationsService operations,
        LibraryProfileService profiles)
    {
        if (string.IsNullOrWhiteSpace(request.Name))
        {
            return Results.BadRequest(new { error = "name is required" });
        }

        var name = request.Name.Trim();
        List<string> changedItemIds = [];
        // Each profile's filters lose the tag, as presets do, within the one profilesChanged.
        var deleted = profiles.WriteTrackingVisibility(
            () =>
            {
                if (!operations.DeleteTag(request, out changedItemIds))
                {
                    return false;
                }

                profiles.ReviseFilters("tag delete", root => FilterTagRevision.RemoveTag(root, request.Name));
                return true;
            },
            clientId: null);
        if (!deleted)
        {
            return TagChangeRefused($"There's no tag named \"{name}\".");
        }

        _ = presets.RemoveTag(request.Name);
        if (changedItemIds.Count > 0)
        {
            // Every item, past the event cap too, since other devices retarget their filters from this event.
            state.PublishExternal("itemTagsChanged", new ItemTagsChangedPayload
            {
                ResolvedItemIds = changedItemIds,
                AddedTags = [],
                RemovedTags = [name],
                CatalogReplacedTag = name
            });
        }

        return ReplyWithTagCatalog(state, operations, "deleteTag");
    }

    /// <summary>
    /// Deletes a category, moving its tags to Uncategorized, and refuses one the catalog doesn't have. It publishes
    /// <c>profilesChanged</c> too when a profile hid the category.
    /// </summary>
    internal static IResult DeleteCategory(
        DeleteCategoryRequest request,
        ServerStateService state,
        LibraryOperationsService operations,
        LibraryProfileService profiles)
    {
        if (string.IsNullOrWhiteSpace(request.CategoryId))
        {
            return Results.BadRequest(new { error = "categoryId is required" });
        }

        return profiles.WriteTrackingVisibility(() => operations.DeleteCategory(request), clientId: null)
            ? ReplyWithTagCatalog(state, operations, "deleteCategory")
            : TagChangeRefused("That category doesn't exist.");
    }

    /// <summary>The 409 for a tag editor change the catalog didn't take, with its reason for the user.</summary>
    private static IResult TagChangeRefused(string reason) =>
        Results.Json(new { error = reason }, statusCode: StatusCodes.Status409Conflict);

    /// <summary>Publishes the tag catalog after a change, named by <paramref name="reason"/>, and answers with it.</summary>
    private static IResult ReplyWithTagCatalog(ServerStateService state, LibraryOperationsService operations, string reason)
    {
        var model = operations.GetTagEditorModel(new TagEditorModelRequest());
        var envelope = PublishTagCatalog(state, model, reason);
        return Results.Ok(new
        {
            accepted = true,
            revision = envelope.Revision,
            categories = model.Categories,
            tags = model.Tags
        });
    }

    /// <summary>Publishes <paramref name="model"/> as the tag catalog after a change named by <paramref name="reason"/>.</summary>
    private static ServerEventEnvelope PublishTagCatalog(ServerStateService state, TagEditorModelResponse model, string reason) =>
        state.PublishExternal("tagCatalogChanged", new TagCatalogChangedPayload
        {
            Reason = reason,
            Categories = model.Categories,
            Tags = model.Tags
        });

    /// <summary>
    /// Adds and removes tags on every named item in one write, answers how many of them are in the library, and
    /// publishes <c>itemTagsChanged</c> listing them, or <c>resyncRequired</c> in its place past
    /// <see cref="ServerStateService.MaxEventItems"/> of them, and <c>tagCatalogChanged</c> when an added tag is new.
    /// </summary>
    internal static IResult ApplyItemTags(ApplyItemTagsRequest request, ServerStateService state, LibraryOperationsService operations)
    {
        if (request.ItemIds.Count == 0)
        {
            return Results.BadRequest(new { error = "itemIds must contain at least one id" });
        }

        var accepted = operations.ApplyItemTags(request, out var catalogChanged, out var resolvedItemIds);
        if (!accepted)
        {
            // No named file is in the catalog, as after a refresh removed the playing file, or each already had the tags.
            return resolvedItemIds.Count == 0
                ? Results.NotFound(new { error = ItemNotInLibrary })
                : TagChangeRefused("The tags were already that way.");
        }

        state.PublishListingItems("itemTagsChanged", resolvedItemIds.Count, () => new ItemTagsChangedPayload
        {
            ResolvedItemIds = resolvedItemIds,
            AddedTags = request.AddTags,
            RemovedTags = request.RemoveTags
        });
        if (catalogChanged)
        {
            PublishTagCatalog(state, operations.GetTagEditorModel(new TagEditorModelRequest()), "applyItemTags");
        }

        return Results.Ok(new BulkChangeResponse { Count = resolvedItemIds.Count });
    }

    /// <summary>
    /// Applies Auto Tag's assignments and publishes, for each tag that gained a file, <c>itemTagsChanged</c> listing the
    /// files that gained it, with one <c>resyncRequired</c> in place of every tag's past
    /// <see cref="ServerStateService.MaxEventItems"/> files, then the tag catalog.
    /// </summary>
    internal static IResult ApplyAutoTags(AutoTagApplyRequest request, LibraryOperationsService operations, ServerStateService state)
    {
        var response = operations.ApplyAutoTags(request, out var applied);
        // Each applied entry is a tag that gained at least one file.
        if (applied.Count > 0)
        {
            state.PublishEachListingItems(
                "itemTagsChanged",
                applied
                    .Select(assignment => (assignment.ChangedItemIds.Count, (Func<object>)(() => new ItemTagsChangedPayload
                    {
                        ResolvedItemIds = assignment.ChangedItemIds,
                        AddedTags = [assignment.TagName],
                        RemovedTags = []
                    })))
                    .ToList());
            PublishTagCatalog(state, operations.GetTagEditorModel(new TagEditorModelRequest()), "autotagApply");
        }

        return Results.Ok(response);
    }

    internal static IResult ServeThumbnail(HttpContext context, string itemId, RefreshPipelineService refresh)
    {
        if (string.IsNullOrWhiteSpace(itemId))
        {
            return Results.BadRequest(new { error = "itemId is required" });
        }

        // The id becomes a file name in the thumbnails folder, so an id holding a separator or a drive, such as a
        // decoded `\` on Windows, could reach a file outside that folder.
        if (itemId.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0)
        {
            return Results.NotFound();
        }

        var file = new FileInfo(refresh.GetThumbnailPath(itemId));
        if (!file.Exists)
        {
            return Results.NotFound();
        }

        // A URL carrying the current version never changes content, so the browser keeps it.
        // Any other request revalidates against the ETag.
        var version = RefreshPipelineService.ThumbnailVersion(file);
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
        LibraryPlaybackService playback,
        OperatorTestingService testingService,
        CancellationToken serverStopping)
    {
        var testing = testingService.GetSnapshot();
        if (testing.TestingModeEnabled && testing.ForceMediaMissing)
        {
            return Results.NotFound(new { error = "Media not found" });
        }

        if (!playback.TryResolveMediaPath(token, out var fullPath))
        {
            return Results.NotFound(new { error = "Media not found" });
        }

        var fileState = MediaFileProbe.Probe(fullPath, out var readError);
        if (fileState == MediaFileState.Missing)
        {
            return Results.NotFound(new { error = "Media not found" });
        }

        if (fileState == MediaFileState.Unreadable)
        {
            context.RequestServices.GetService<ServerLogService>()?.Append(
                "warn",
                $"Media read failed error={readError?.GetType().Name}.");
            return Results.Json(new { error = "Media can't be read" }, statusCode: StatusCodes.Status503ServiceUnavailable);
        }

        // A player with a full buffer stops reading, and stopping the server waits for every open response.
        // Cut this one when the server starts stopping so stop and restart do not wait on the player.
        context.Response.RegisterForDispose(serverStopping.Register(context.Abort));

        var contentType = ContentTypeProvider.TryGetContentType(fullPath, out var resolvedType)
            ? resolvedType
            : "application/octet-stream";
        return Results.File(fullPath, contentType, enableRangeProcessing: true);
    }

    internal static async Task StreamEventsAsync(
        HttpContext context,
        ServerStateService state,
        ConnectedClientTracker clients,
        OperatorTestingService testingService,
        CancellationToken serverStopping)
    {
        var testing = testingService.GetSnapshot();
        if (testing.TestingModeEnabled && testing.ForceSseDisconnect)
        {
            context.Response.StatusCode = StatusCodes.Status503ServiceUnavailable;
            await context.Response.WriteAsJsonAsync(new { error = "Testing mode: SSE disconnect simulation active." }, context.RequestAborted);
            return;
        }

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

        try
        {
            await context.Response.WriteAsync("retry: 1000\n\n", cancellationToken);
            await context.Response.Body.FlushAsync(cancellationToken);

            var reader = state.Subscribe(cancellationToken);
            if (!hasLastEvent)
            {
                // Sent before anything else so a client that receives no other event can still resume after a reconnect.
                // It does not move lastDeliveredRevision: an event already queued for this stream is still sent.
                await WriteSseEnvelopeAsync(context, state.CreateStreamOpenedEnvelope(), serializerOptions, cancellationToken);
            }
            else
            {
                var replay = state.GetReplayAfter(lastEventRevision);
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

            while (await reader.WaitToReadAsync(cancellationToken))
            {
                while (reader.TryRead(out var envelope))
                {
                    if (envelope.Revision <= lastDeliveredRevision)
                    {
                        continue;
                    }

                    await WriteSseEnvelopeAsync(context, envelope, serializerOptions, cancellationToken);
                    lastDeliveredRevision = envelope.Revision;
                }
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
            return Results.Json(new { error = "The pairing token is wrong." }, statusCode: StatusCodes.Status401Unauthorized);
        }

        var sessionId = sessions.CreateSession(
            DateTimeOffset.UtcNow,
            TimeSpan.FromHours(options.PairingSessionDurationHours));

        context.Response.Cookies.Append(
            options.PairingCookieName,
            sessionId,
            PairingCookiePolicy.BuildCookieOptions(options, context.Request.IsHttps));

        return Results.Ok(new { paired = true, message = "Paired successfully" });
    }

    internal static IResult GetControlAccess() => Results.NoContent();

    internal static IResult HandleControlPairRequest(
        HttpContext context,
        string? token,
        ServerRuntimeOptions options,
        CoreSettingsService settings,
        ServerSessionStore sessions,
        ServerLogService logs)
    {
        var control = settings.GetControlRuntimeSettings();
        if (string.IsNullOrWhiteSpace(control.AdminSharedToken) ||
            string.IsNullOrWhiteSpace(token) ||
            !string.Equals(control.AdminSharedToken, token, StringComparison.Ordinal))
        {
            var remote = context.Connection.RemoteIpAddress?.ToString() ?? "unknown";
            logs.Append("warn", $"Control pairing failed from {remote}: wrong or missing control token.");
            return Results.Json(new { error = "The control token is wrong." }, statusCode: StatusCodes.Status401Unauthorized);
        }

        IssueControlSession(context, options, sessions);
        return Results.Ok(new { paired = true, message = "Control paired successfully" });
    }

    private static void IssueControlSession(HttpContext context, ServerRuntimeOptions options, ServerSessionStore sessions)
    {
        var sessionId = sessions.CreateSession(
            ServerSessionStore.ControlScope,
            DateTimeOffset.UtcNow,
            TimeSpan.FromHours(options.PairingSessionDurationHours));

        context.Response.Cookies.Append(
            options.ControlAdminCookieName,
            sessionId,
            PairingCookiePolicy.BuildCookieOptions(options, context.Request.IsHttps));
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
                context.RequestServices.GetService<ServerLogService>()?.Append(
                    "info",
                    $"Control token changed; ended {ended} control session(s).");

                // A non-local caller gets a fresh session so the rest of its save still goes through.
                if (!LocalRequest.IsLocal(context))
                {
                    IssueControlSession(context, options, sessions);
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

    internal static IResult UpdateTesting(OperatorTestingUpdateRequest request, OperatorTestingService testingService)
    {
        var current = testingService.GetSnapshot();
        var mutatesFaultFlags =
            request.ForceApiVersionMismatch.HasValue ||
            request.ForceCapabilityMismatch.HasValue ||
            request.ForceApiUnavailable.HasValue ||
            request.ForceMediaMissing.HasValue ||
            request.ForceSseDisconnect.HasValue;
        var enablingTestingMode = request.TestingModeEnabled == true;
        if (mutatesFaultFlags && !current.TestingModeEnabled && !enablingTestingMode)
        {
            return Results.Json(new { error = "Testing mode is required before enabling scenario/fault flags." }, statusCode: StatusCodes.Status409Conflict);
        }

        var updated = testingService.Apply(request);
        return Results.Ok(new OperatorTestingActionResponse
        {
            Accepted = true,
            Message = "Testing state updated.",
            State = updated
        });
    }

    internal static IResult ResetTesting(OperatorTestingService testingService)
    {
        var updated = testingService.Reset();
        return Results.Ok(new OperatorTestingActionResponse
        {
            Accepted = true,
            Message = "Testing scenario flags reset.",
            State = updated
        });
    }

    internal static IResult UpdateRefreshSettings(RefreshSettingsUpdateRequest request, RefreshPipelineService refresh)
    {
        return Results.Ok(refresh.UpdateSettings(request));
    }
}
