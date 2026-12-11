namespace ReelRoulette.Server.Services;

/// <summary>
/// Resolves the server data, thumbnail, and stream folders. Setting <see cref="DataDirectoryVariable"/> moves
/// all of them under one folder, so verification scripts and tests can isolate the server on every OS.
/// </summary>
public static class ServerDataPaths
{
    public const string DataDirectoryVariable = "REELROULETTE_DATA_DIR";

    public static string DataDirectory() => ResolveDataDirectory(ReadOverride());

    public static string ThumbnailDirectory() => ResolveThumbnailDirectory(ReadOverride());

    /// <summary>Where remux and transcode sessions write their segments, beside the thumbnails.</summary>
    public static string StreamDirectory() => ResolveStreamDirectory(ReadOverride());

    internal static string ResolveDataDirectory(string? overrideDirectory)
    {
        if (!string.IsNullOrWhiteSpace(overrideDirectory))
        {
            return Path.GetFullPath(overrideDirectory.Trim());
        }

        return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "ReelRoulette");
    }

    internal static string ResolveThumbnailDirectory(string? overrideDirectory) =>
        ResolveLocalDirectory(overrideDirectory, "thumbnails");

    /// <summary>
    /// Never the system temp folder, which many Linux systems hold in memory, where a movie's stream would fill RAM.
    /// </summary>
    internal static string ResolveStreamDirectory(string? overrideDirectory) =>
        ResolveLocalDirectory(overrideDirectory, "streams");

    /// <summary>A folder of files the server can make again, kept on this machine.</summary>
    private static string ResolveLocalDirectory(string? overrideDirectory, string name)
    {
        if (!string.IsNullOrWhiteSpace(overrideDirectory))
        {
            return Path.Combine(Path.GetFullPath(overrideDirectory.Trim()), name);
        }

        return Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "ReelRoulette",
            name);
    }

    private static string? ReadOverride() => Environment.GetEnvironmentVariable(DataDirectoryVariable);
}
