using ReelRoulette.Server.Services;

namespace ReelRoulette.Server.Hosting;

public sealed record LibraryUnavailableResponse(string Error, string Code);

/// <summary>
/// Without a library, every <c>/api</c> route answers 503 with the reason, except the ones that work
/// without one. Events, sources, and presets are refused too: without a catalog they would answer
/// with empty data and keep preset edits only in memory. The library import, the backup list a restore
/// picks from, and the source path check an import's folders use work without one, since an import or a
/// restore is how a library comes back.
/// </summary>
public static class LibraryRouteGate
{
    private static readonly PathString[] RoutesWithoutLibrary =
    [
        "/api/version",
        "/api/pair",
        "/api/web-runtime/settings",
        "/api/backup/settings",
        "/api/refresh/settings",
        "/api/resume/settings",
        "/api/playback/settings",
        "/api/logs/client",
        "/api/library/import",
        "/api/library/backups",
        "/api/sources/check-path"
    ];

    /// <summary>
    /// The <c>/api</c> routes that don't enter the catalog gate: the long streams, which never read the catalog, images
    /// among them, so a device loading thumbnails or posters slowly never holds up an import; the export,
    /// which enters only while it writes its copy, not while it downloads; and the import, which holds the gate itself
    /// while it replaces the catalog, and whose upload streams for as long as the file takes.
    /// </summary>
    private static readonly PathString[] RoutesOutsideCatalogGate =
    [
        "/api/events",
        "/api/media",
        "/api/thumbnail",
        "/api/poster",
        "/api/library/catalog-checkpoint",
        "/api/library/import"
    ];

    /// <summary>Whether a request enters the catalog gate: every <c>/api</c> request but the ones above.</summary>
    public static bool EntersCatalogGate(PathString path)
    {
        return path.StartsWithSegments("/api") && !RoutesOutsideCatalogGate.Any(route => path.StartsWithSegments(route));
    }

    public static LibraryUnavailableResponse? Refusal(PathString path, LibraryCatalogHost catalog)
    {
        if (catalog.HasLibrary || !path.StartsWithSegments("/api"))
        {
            return null;
        }

        foreach (var route in RoutesWithoutLibrary)
        {
            if (path.StartsWithSegments(route))
            {
                return null;
            }
        }

        return new LibraryUnavailableResponse(catalog.UnavailableMessage!, catalog.UnavailableCode!);
    }
}
