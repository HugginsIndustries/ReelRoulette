using System.Diagnostics.CodeAnalysis;
using ReelRoulette.Core.Filtering;

namespace ReelRoulette.Core.Library;

/// <summary>Which media files a source takes into the library, by the names the catalog stores and the API uses.</summary>
public static class SourceMediaTypes
{
    public const string All = "all";
    public const string Videos = "videos";
    public const string Photos = "photos";

    public static bool IsKnown([NotNullWhen(true)] string? mediaTypes) => mediaTypes is All or Videos or Photos;

    /// <summary>
    /// Whether a source with these media types takes a file or an item of <paramref name="mediaType"/>, a
    /// <see cref="MediaTypeValue"/>.
    /// </summary>
    public static bool Take(string mediaTypes, int mediaType) => mediaTypes switch
    {
        Videos => mediaType == (int)MediaTypeValue.Video,
        Photos => mediaType == (int)MediaTypeValue.Photo,
        _ => true
    };
}
