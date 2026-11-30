namespace ReelRoulette.Core.Storage;

/// <summary>
/// Normalizes library source root paths, derives the names sources show, and orders sources by them.
/// <see cref="Path.GetFileName(string?)"/> returns empty for paths that end in a directory separator.
/// </summary>
public static class LibrarySourcePath
{
    public static string NormalizeRootPath(string? path)
    {
        if (string.IsNullOrWhiteSpace(path))
        {
            return string.Empty;
        }

        var trimmed = path.Trim();
        while (EndsWithDirectorySeparator(trimmed) && !IsPreservedRoot(trimmed))
        {
            trimmed = trimmed[..^1];
        }

        return trimmed;
    }

    private static bool EndsWithDirectorySeparator(string path)
    {
        return path.Length > 0 && (path[^1] == '/' || path[^1] == '\\');
    }

    /// <summary>
    /// Unix <c>/</c>, a lone backslash, or a Windows volume root (<c>C:\</c> / <c>C:/</c>).
    /// Stripping the separator from a volume root yields a drive-relative path (<c>C:</c>),
    /// which <see cref="Directory.Exists(string)"/> can treat as the current directory on that drive.
    /// </summary>
    private static bool IsPreservedRoot(string path)
    {
        if (path == "/" || path == "\\")
        {
            return true;
        }

        return path.Length == 3
            && char.IsAsciiLetter(path[0])
            && path[1] == ':'
            && EndsWithDirectorySeparator(path);
    }

    public static string GetFolderDisplayName(string? path)
    {
        var normalized = NormalizeRootPath(path);
        if (string.IsNullOrEmpty(normalized))
        {
            return string.Empty;
        }

        var lastSlash = Math.Max(normalized.LastIndexOf('/'), normalized.LastIndexOf('\\'));
        if (lastSlash < 0)
        {
            return normalized;
        }

        if (lastSlash < normalized.Length - 1)
        {
            return normalized[(lastSlash + 1)..];
        }

        return string.Empty;
    }

    /// <summary>
    /// The name a source shows: the stored one or, without one, its folder's, or the whole path for a root such as
    /// <c>D:\</c>, which has no folder name.
    /// </summary>
    public static string ResolveDisplayName(string? displayName, string? rootPath)
    {
        if (!string.IsNullOrWhiteSpace(displayName))
        {
            return displayName.Trim();
        }

        var folderName = GetFolderDisplayName(rootPath);
        return folderName.Length > 0 ? folderName : NormalizeRootPath(rootPath);
    }

    /// <summary>
    /// Sources in the order every list shows them: by the name each shows (<see cref="ResolveDisplayName"/>), ignoring
    /// case, then, for the same name, by folder.
    /// </summary>
    public static IEnumerable<T> OrderByName<T>(IEnumerable<T> sources, Func<T, string?> displayName, Func<T, string> rootPath)
    {
        return sources
            .OrderBy(source => ResolveDisplayName(displayName(source), rootPath(source)), StringComparer.OrdinalIgnoreCase)
            .ThenBy(rootPath, StringComparer.Ordinal);
    }

    /// <summary>
    /// The folder a typed source path names, as a source stores it: trimmed, with <c>.</c> and <c>..</c> resolved and,
    /// on Windows, one kind of separator, and without trailing separators except at a root. Null for a path that isn't
    /// fully qualified, which would name a folder relative to wherever the server runs.
    /// </summary>
    public static string? ResolveTypedRootPath(string? path)
    {
        var trimmed = path?.Trim();
        if (string.IsNullOrEmpty(trimmed) || !Path.IsPathFullyQualified(trimmed))
        {
            return null;
        }

        return NormalizeRootPath(Path.GetFullPath(trimmed));
    }

    /// <summary>
    /// How <paramref name="folder"/> stands to a source's root: the same folder, inside it, holding it, or apart. Paths
    /// compare ignoring case, as the catalog compares them, and ignoring trailing separators.
    /// </summary>
    public static SourceRootRelation Relate(string folder, string sourceRoot)
    {
        var path = Comparable(folder);
        var root = Comparable(sourceRoot);
        if (string.Equals(path, root, StringComparison.OrdinalIgnoreCase))
        {
            return SourceRootRelation.Same;
        }

        if (IsWithin(path, root))
        {
            return SourceRootRelation.Inside;
        }

        return IsWithin(root, path) ? SourceRootRelation.Holds : SourceRootRelation.Apart;
    }

    private static string Comparable(string path)
    {
        return ResolveTypedRootPath(path) ?? NormalizeRootPath(path);
    }

    private static bool IsWithin(string path, string root)
    {
        var prefix = EndsWithDirectorySeparator(root) ? root : root + Path.DirectorySeparatorChar;
        return path.Length > prefix.Length && path.StartsWith(prefix, StringComparison.OrdinalIgnoreCase);
    }
}

/// <summary>How a folder stands to a source's root folder.</summary>
public enum SourceRootRelation
{
    Apart,
    Same,
    Inside,
    Holds
}
