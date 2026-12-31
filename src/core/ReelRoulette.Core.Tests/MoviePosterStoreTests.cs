using ReelRoulette.Server.Services;
using Xunit;

namespace ReelRoulette.Core.Tests;

/// <summary>The posters' folder: what it keeps, the size and version it answers, and the index it reads from the folder.</summary>
public sealed class MoviePosterStoreTests : IDisposable
{
    private readonly string _thumbnails = Path.Combine(Path.GetTempPath(), "reelroulette-poster-store-tests", Guid.NewGuid().ToString("N"), "thumbnails");

    public void Dispose()
    {
        try
        {
            Directory.Delete(Path.GetDirectoryName(_thumbnails)!, recursive: true);
        }
        catch (IOException)
        {
        }
    }

    [Fact]
    public void Save_KeepsAJpegAsSent_InTheThumbnailsMoviePostersFolder_WithItsSizeAndVersion()
    {
        var store = new MoviePosterStore(_thumbnails);
        var jpeg = TestImages.Jpeg(34, 51);

        var poster = store.Save("item-1", jpeg);

        var path = Path.Combine(_thumbnails, "movie-posters", "item-1.jpg");
        Assert.Equal(path, store.PathOf("item-1"));
        Assert.Equal(jpeg, File.ReadAllBytes(path));
        var file = new FileInfo(path);
        Assert.Equal(new MoviePoster(ServedImage.Version(file), 34, 51, file.LastWriteTimeUtc), poster);
        Assert.Equal(poster, store.Find("item-1"));
        Assert.Equal(["item-1.jpg"], Directory.GetFiles(store.Folder).Select(Path.GetFileName));
    }

    [Fact]
    public void Save_ReplacesThePosterBefore()
    {
        var store = new MoviePosterStore(_thumbnails);
        store.Save("item-1", TestImages.Jpeg(34, 51));
        var replacement = TestImages.Jpeg(30, 45, shade: 20);

        var poster = store.Save("item-1", replacement);

        Assert.Equal((30, 45), (poster!.Width, poster.Height));
        Assert.Equal(replacement, File.ReadAllBytes(store.PathOf("item-1")));
        Assert.Equal(poster, store.Find("item-1"));
    }

    [Fact]
    public void Save_RefusesAnImageThatIsntAJpeg_OrAJpegCutShort_KeepingThePosterBefore()
    {
        var store = new MoviePosterStore(_thumbnails);
        var kept = store.Save("item-1", TestImages.Jpeg(34, 51));
        // At a poster's size, half of it still reads as a JPEG of that size, and only decoding it finds it cut short.
        // That holds for a baseline JPEG, as this one is: a progressive one cut short can still pass.
        var jpeg = TestImages.Jpeg(342, 513, shade: 20);

        Assert.Null(store.Save("item-1", TestImages.Png(30, 45)));
        Assert.Null(store.Save("item-1", jpeg[..(jpeg.Length / 2)]));
        Assert.Null(store.Save("item-1", "<html>Not found</html>"u8.ToArray()));
        Assert.Null(store.Save("item-2", TestImages.Png(30, 45)));

        Assert.Equal(kept, store.Find("item-1"));
        Assert.Null(store.Find("item-2"));
        Assert.Equal(["item-1.jpg"], Directory.GetFiles(store.Folder).Select(Path.GetFileName));
    }

    [Fact]
    public void Remove_DeletesThePoster_AndAnswersWhetherOneWasKept()
    {
        var store = new MoviePosterStore(_thumbnails);
        store.Save("item-1", TestImages.Jpeg(34, 51));

        Assert.True(store.Remove("item-1"));
        Assert.False(store.Remove("item-1"));
        Assert.False(store.Remove("item-2"));

        Assert.Null(store.Find("item-1"));
        Assert.Empty(Directory.GetFiles(store.Folder));
    }

    [Fact]
    public void ANewStore_ReadsThePostersInTheFolder_LeavingOutFilesThatArentJpegs()
    {
        new MoviePosterStore(_thumbnails).Save("item-1", TestImages.Jpeg(34, 51));
        var folder = Path.Combine(_thumbnails, "movie-posters");
        File.WriteAllBytes(Path.Combine(folder, "item-2.jpg"), TestImages.Png(20, 30));
        File.WriteAllBytes(Path.Combine(folder, "item-3.jpg.tmp"), TestImages.Jpeg(20, 30));
        File.SetLastWriteTimeUtc(Path.Combine(folder, "item-1.jpg"), DateTime.UtcNow.AddMonths(-7));

        var store = new MoviePosterStore(_thumbnails);

        var file = new FileInfo(Path.Combine(folder, "item-1.jpg"));
        var poster = new MoviePoster(ServedImage.Version(file), 34, 51, file.LastWriteTimeUtc);
        Assert.Equal(poster, store.Find("item-1"));
        Assert.Equal([new KeyValuePair<string, MoviePoster>("item-1", poster)], store.List());
    }

    [Fact]
    public void AStoreWithoutAFolder_KeepsNoPoster_UntilOneIsSaved()
    {
        var store = new MoviePosterStore(_thumbnails);

        Assert.Empty(store.List());
        Assert.Null(store.Find("item-1"));
        Assert.False(store.Remove("item-1"));
        Assert.False(Directory.Exists(store.Folder));
    }
}
