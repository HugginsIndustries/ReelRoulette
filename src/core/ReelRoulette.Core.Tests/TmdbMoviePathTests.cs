using ReelRoulette.Core.Library;
using Xunit;

namespace ReelRoulette.Core.Tests;

public sealed class TmdbMoviePathTests
{
    [Theory]
    [InlineData("/media/Movies/Arrival (2016) {tmdb-329865}/Arrival (2016) {edition-Theatrical}.mkv")]
    [InlineData(@"D:\Movies\Arrival (2016) {tmdb-329865}\Arrival (2016) {edition-Theatrical}.mkv")]
    [InlineData("/media/Movies/Arrival (2016) {edition-Theatrical} {tmdb-329865}.mkv")]
    [InlineData(@"D:\Movies\Arrival (2016) {tmdb-329865} {edition-Theatrical}.mkv")]
    public void Read_FindsTheIdInTheFileNameOrItsOwnFolder_AndTheEditionInTheFileName(string path)
    {
        Assert.Equal(new TmdbMovieReference(329865, "Theatrical"), TmdbMoviePath.Read(path));
    }

    [Fact]
    public void Read_TakesTheFileNamesIdOverItsFolders()
    {
        Assert.Equal(329865, TmdbMoviePath.Read("/media/Movies/Old {tmdb-11}/Arrival {tmdb-329865}.mkv")?.Id);
    }

    [Theory]
    [InlineData("/media/Movies/Arrival (2016) {tmdb-329865}/Extras/Making of.mkv")]
    [InlineData(@"D:\Movies\Arrival (2016) {tmdb-329865}\Extras\Making of {edition-Theatrical}.mkv")]
    [InlineData("/media/Movies/{tmdb-329865}/Arrival/Arrival.mkv")]
    public void Read_IgnoresAFolderAboveTheFilesOwn(string path)
    {
        Assert.Null(TmdbMoviePath.Read(path));
    }

    [Theory]
    [InlineData("/media/Movies/Arrival (2016)/Arrival (2016).mkv")]
    [InlineData("/media/Movies/Arrival {tmdb-}/Arrival.mkv")]
    [InlineData("/media/Movies/Arrival {tmdb-abc}/Arrival.mkv")]
    [InlineData("/media/Movies/Arrival {tmdb-0}/Arrival.mkv")]
    [InlineData("/media/Movies/Arrival {tmdb-99999999999}/Arrival.mkv")]
    [InlineData("/media/Movies/Arrival {tmdb 329865}/Arrival.mkv")]
    [InlineData("")]
    [InlineData(null)]
    public void Read_NamesNoMovie_WithoutAWholeTmdbId(string? path)
    {
        Assert.Null(TmdbMoviePath.Read(path));
    }

    [Theory]
    [InlineData("/media/Movies/Arrival {tmdb-329865}/Arrival.mkv", null)]
    [InlineData("/media/Movies/Arrival {tmdb-329865} {edition-Director's Cut}/Arrival.mkv", null)]
    [InlineData("/media/Movies/Arrival {tmdb-329865}/Arrival {edition- Director's Cut }.mkv", "Director's Cut")]
    [InlineData("/media/Movies/Arrival {tmdb-329865}/Arrival {edition- }.mkv", null)]
    [InlineData("/media/Movies/Arrival {TMDB-329865}/Arrival {EDITION-Extended}.mkv", "Extended")]
    public void Read_TakesTheEditionOnlyFromTheFileName_Trimmed(string path, string? edition)
    {
        Assert.Equal(new TmdbMovieReference(329865, edition), TmdbMoviePath.Read(path));
    }
}
