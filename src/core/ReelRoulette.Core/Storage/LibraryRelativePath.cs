namespace ReelRoulette.Core.Storage;

/// <summary>
/// Computes media paths relative to a library source root using BCL path APIs (not <see cref="Uri.MakeRelativeUri"/>),
/// and joins a relative path to a source's folder, for an import's remap and for moving a source's folder.
/// </summary>
public static class LibraryRelativePath
{
    /// <summary>
    /// Returns <paramref name="fullPath"/> expressed relative to <paramref name="rootPath"/>, or empty when inputs are unusable.
    /// </summary>
    public static string GetRelativePath(string rootPath, string fullPath)
    {
        if (string.IsNullOrWhiteSpace(rootPath) || string.IsNullOrWhiteSpace(fullPath))
        {
            return string.Empty;
        }

        return Path.GetRelativePath(
            Path.GetFullPath(rootPath.Trim()),
            Path.GetFullPath(fullPath.Trim()));
    }

    /// <summary>
    /// Normalizes a stored relative path before joining with a destination library root on the current OS:
    /// maps mixed or foreign separators to <see cref="Path.DirectorySeparatorChar"/>, and strips a stray Windows drive
    /// prefix when running on Unix (common in cross-export <c>relativePath</c> values).
    /// </summary>
    public static string NormalizeRelativeForDestinationRoot(string? relativePath)
    {
        var rel = (relativePath ?? string.Empty).Trim();
        if (string.IsNullOrEmpty(rel))
        {
            return rel;
        }

        if (!OperatingSystem.IsWindows())
        {
            if (rel.Length >= 2 && IsAsciiLetter(rel[0]) && rel[1] == ':')
            {
                rel = rel[2..].TrimStart('/', '\\');
            }
        }

        rel = rel.Replace('\\', Path.DirectorySeparatorChar).Replace('/', Path.DirectorySeparatorChar);

        if (Path.IsPathRooted(rel))
        {
            rel = rel.TrimStart(Path.DirectorySeparatorChar);
            if (OperatingSystem.IsWindows() && rel.Length >= 2 && rel[1] == Path.VolumeSeparatorChar)
            {
                rel = rel[2..].TrimStart(Path.DirectorySeparatorChar);
            }
        }

        return rel;
    }

    public static string CombineRootAndRelative(string newRoot, string relativePath)
    {
        var root = (newRoot ?? string.Empty).Trim();
        if (string.IsNullOrEmpty(root))
        {
            throw new ArgumentException("New root path is empty.", nameof(newRoot));
        }

        var rel = NormalizeRelativeForDestinationRoot(relativePath);
        if (string.IsNullOrEmpty(rel))
        {
            throw new ArgumentException("Relative path is empty.", nameof(relativePath));
        }

        var combined = Path.GetFullPath(Path.Combine(root, rel));
        var rootFull = Path.GetFullPath(root);
        var comparison = OperatingSystem.IsWindows() ? StringComparison.OrdinalIgnoreCase : StringComparison.Ordinal;
        var boundary = rootFull.EndsWith(Path.DirectorySeparatorChar) || rootFull.EndsWith(Path.AltDirectorySeparatorChar)
            ? rootFull
            : rootFull + Path.DirectorySeparatorChar;
        if (!combined.StartsWith(boundary, comparison))
        {
            throw new ArgumentException("Resolved path escapes the destination root.");
        }

        return combined;
    }

    private static bool IsAsciiLetter(char c) =>
        (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z');
}
