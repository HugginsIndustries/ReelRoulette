using System.Diagnostics.CodeAnalysis;

namespace ReelRoulette.Core.Library;

/// <summary>What a source holds, by the names the catalog stores and the API uses: any files, or movies.</summary>
public static class SourceContents
{
    public const string Any = "any";
    public const string Movies = "movies";

    public static bool IsKnown([NotNullWhen(true)] string? contents) => contents is Any or Movies;
}
