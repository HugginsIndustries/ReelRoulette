using ReelRoulette.Core.Library;
using ReelRoulette.Server.Hosting;
using ReelRoulette.Server.Services;

namespace ReelRoulette.Core.Tests;

/// <summary>
/// Opens catalogs for tests. An open catalog keeps a connection, and Windows deletes no open file, so each one opened here
/// is closed by <see cref="DeleteFolder"/>, which also deletes the folder it is in, or by <see cref="CloseIn"/>.
/// </summary>
internal static class CatalogOpen
{
    private static readonly List<(string Directory, IDisposable Catalog)> Opened = [];

    public static LibraryCatalogOpenResult Open(string directory)
    {
        var result = LibraryCatalogStore.Open(directory);
        if (result.Session != null)
        {
            Track(directory, result.Session);
        }

        return result;
    }

    /// <summary>A session of its own on a catalog, as a second opener has.</summary>
    public static LibraryCatalogSession Session(string databasePath) =>
        Track(Path.GetDirectoryName(databasePath)!, new LibraryCatalogSession(databasePath));

    /// <summary>Closes every catalog opened in <paramref name="directory"/> or a folder in it, as a server that stopped leaves them.</summary>
    public static void CloseIn(string directory)
    {
        var folder = Path.TrimEndingDirectorySeparator(Path.GetFullPath(directory));
        List<IDisposable> closing;
        lock (Opened)
        {
            bool IsInside((string Directory, IDisposable Catalog) opened) =>
                opened.Directory == folder || opened.Directory.StartsWith(folder + Path.DirectorySeparatorChar, StringComparison.Ordinal);
            closing = [.. Opened.Where(IsInside).Select(opened => opened.Catalog)];
            Opened.RemoveAll(IsInside);
        }

        closing.ForEach(catalog => catalog.Dispose());
    }

    /// <summary>Deletes a test's folder with what it holds, closing the catalogs opened in it first.</summary>
    public static void DeleteFolder(string directory)
    {
        CloseIn(directory);
        Directory.Delete(directory, recursive: true);
    }

    private static T Track<T>(string directory, T catalog) where T : IDisposable
    {
        lock (Opened)
        {
            Opened.Add((Path.TrimEndingDirectorySeparator(Path.GetFullPath(directory)), catalog));
        }

        return catalog;
    }

    /// <summary>
    /// Opens the catalog in a server data folder, without the catalog backup the server attaches at startup.
    /// </summary>
    public static LibraryCatalogHost Host(string directory)
    {
        return Track(directory, LibraryCatalogHost.Open(directory));
    }

    /// <summary>
    /// Opens the catalog in a server data folder the way the server does at startup, with the catalog backup
    /// attached, which follows <paramref name="coreSettings"/>, or else the settings saved in the folder.
    /// </summary>
    public static LibraryCatalogHost ServerHost(string directory, CoreSettingsService? coreSettings = null)
    {
        return Track(directory, ServerHostComposition.OpenLibraryCatalog(
            directory,
            coreSettings ?? new CoreSettingsService(new ServerRuntimeOptions(), TestLog.Logger<CoreSettingsService>(directory), directory),
            TestLog.Logger<LibraryCatalogHost>(directory)));
    }

    /// <summary>
    /// Reads the opened catalog, or null when the open was refused.
    /// </summary>
    public static LibraryCatalogSnapshot? Snapshot(this LibraryCatalogOpenResult result)
    {
        return result.Session == null ? null : LibraryCatalogStore.Read(result.Session.DatabasePath);
    }
}
