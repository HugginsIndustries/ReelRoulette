using System.Globalization;
using System.Text.RegularExpressions;

namespace ReelRoulette.Core.Library;

/// <summary>
/// A movie's TMDB id and edition as its path names them, in a source of movies: the id is the <c>{tmdb-N}</c> in its
/// file name, or else in the name of the folder the file is in, and the edition is the <c>{edition-X}</c> in its file
/// name. A folder further up doesn't count, so an extra in a subfolder of a movie's folder isn't the movie. <c>/</c> and
/// <c>\</c> both separate the path's parts, since a Windows path uses <c>\</c>.
/// </summary>
public static class TmdbMoviePath
{
    private static readonly Regex IdTag = new(
        @"\{tmdb-(?<id>[0-9]+)\}",
        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant | RegexOptions.Compiled);

    private static readonly Regex EditionTag = new(
        @"\{edition-(?<edition>[^{}]+)\}",
        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant | RegexOptions.Compiled);

    /// <summary>The movie the path names, or null when it names none.</summary>
    public static TmdbMovieReference? Read(string? path)
    {
        if (string.IsNullOrWhiteSpace(path))
        {
            return null;
        }

        var parts = path.Split(['/', '\\'], StringSplitOptions.RemoveEmptyEntries);
        if (parts.Length == 0)
        {
            return null;
        }

        var fileName = parts[^1];
        var id = ReadId(fileName) ?? (parts.Length > 1 ? ReadId(parts[^2]) : null);
        if (id is not { } movieId)
        {
            return null;
        }

        var edition = EditionTag.Match(fileName);
        return new TmdbMovieReference(movieId, edition.Success ? ItemMetadata.StoredText(edition.Groups["edition"].Value) : null);
    }

    /// <summary>The id of a name's <c>{tmdb-N}</c>, or null without one, or for one that isn't a TMDB id, such as 0.</summary>
    private static int? ReadId(string name)
    {
        var tag = IdTag.Match(name);
        return tag.Success &&
               int.TryParse(tag.Groups["id"].Value, NumberStyles.None, CultureInfo.InvariantCulture, out var id) &&
               id > 0
            ? id
            : null;
    }
}

/// <summary>The TMDB movie a path names, and its edition, or null when the path names none.</summary>
public readonly record struct TmdbMovieReference(int Id, string? Edition);
