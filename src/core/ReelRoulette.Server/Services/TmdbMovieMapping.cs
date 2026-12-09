using ReelRoulette.Core.Library;

namespace ReelRoulette.Server.Services;

/// <summary>
/// What a movie takes from TMDB's answer and its path, as **Movies take their metadata from TMDB** says: its title, its
/// release date when it reads as a day, and as tags its genres in Genre, its directors in Director, its collection in
/// Collection, each name whole, and its path's edition in Edition. A value TMDB leaves null, missing, blank, or
/// unreadable is cleared, since **TMDB's values win**.
/// </summary>
internal static class TmdbMovieMapping
{
    public const string GenreCategory = "Genre";
    public const string DirectorCategory = "Director";
    public const string CollectionCategory = "Collection";
    public const string EditionCategory = "Edition";

    /// <summary>The crew job a director has.</summary>
    private const string DirectorJob = "Director";

    public static CatalogTmdbMovie Map(TmdbMovieDetails details, TmdbMovieReference movie) => new()
    {
        TmdbId = movie.Id,
        Edition = movie.Edition,
        PosterPath = ItemMetadata.StoredText(details.PosterPath),
        Metadata = new ItemMetadata
        {
            Title = ItemMetadata.StoredText(details.Title),
            ReleaseDate = ItemMetadata.TryReadReleaseDate(details.ReleaseDate, out var releaseDate) ? releaseDate : null
        },
        Tags =
        [
            new CatalogTmdbTagNames(GenreCategory, Names(details.Genres?.Select(genre => genre?.Name))),
            new CatalogTmdbTagNames(
                DirectorCategory,
                Names(details.Credits?.Crew?.Where(member => member?.Job == DirectorJob).Select(member => member?.Name))),
            new CatalogTmdbTagNames(CollectionCategory, Names([details.BelongsToCollection?.Name])),
            new CatalogTmdbTagNames(EditionCategory, Names([movie.Edition]))
        ]
    };

    /// <summary>
    /// The names TMDB gives, in its order, trimmed, without blank ones. The catalog's write takes each once, ignoring case.
    /// </summary>
    private static List<string> Names(IEnumerable<string?>? names) =>
        (names ?? []).Select(ItemMetadata.StoredText).OfType<string>().ToList();
}
