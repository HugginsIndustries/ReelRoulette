using System.Text.Json.Nodes;
using SkiaSharp;

namespace ReelRoulette.Server.Services;

/// <summary>
/// Movies' posters, as **Posters come with each fetch** keeps them: one JPEG for each movie, named by its item's id, in
/// the thumbnails folder's <c>movie-posters</c> folder, as TMDB sent it. The files are the posters' only record, so each
/// one's version and size are read from its file, into an index of the folder built on first use and kept as posters are
/// saved and removed, so listing items reads no poster's file. Only the server writes the folder.
/// </summary>
public sealed class MoviePosterStore
{
    /// <summary>The posters' folder, inside the thumbnails folder.</summary>
    public const string FolderName = "movie-posters";

    private const string Extension = ".jpg";

    private readonly object _lock = new();

    /// <summary>Each poster by its item's id, once built.</summary>
    private Dictionary<string, MoviePoster>? _index;

    public MoviePosterStore(string thumbnailDirectory)
    {
        Folder = Path.Combine(thumbnailDirectory, FolderName);
    }

    public string Folder { get; }

    /// <summary>Where the item's poster is kept.</summary>
    public string PathOf(string itemId) => Path.Combine(Folder, itemId + Extension);

    /// <summary>The item's poster, or null when none is kept.</summary>
    public MoviePoster? Find(string itemId)
    {
        lock (_lock)
        {
            return Index().GetValueOrDefault(itemId);
        }
    }

    /// <summary>Every poster kept, with its item's id.</summary>
    public IReadOnlyList<KeyValuePair<string, MoviePoster>> List()
    {
        lock (_lock)
        {
            return [.. Index()];
        }
    }

    /// <summary>
    /// Keeps <paramref name="image"/> as the item's poster, replacing the one before in one move, when it decodes as a
    /// JPEG; anything else is refused, keeping the one before, and answers null. A file that can't be written, as on
    /// Windows while the one before is being served, throws, and keeps the one before.
    /// </summary>
    public MoviePoster? Save(string itemId, byte[] image)
    {
        if (ReadJpegSize(image) is not { } size)
        {
            return null;
        }

        lock (_lock)
        {
            var index = Index();
            Directory.CreateDirectory(Folder);
            var path = PathOf(itemId);
            var temp = path + ".tmp";
            try
            {
                File.WriteAllBytes(temp, image);
                File.Move(temp, path, overwrite: true);
            }
            finally
            {
                File.Delete(temp);
            }

            var poster = Describe(new FileInfo(path), size.Width, size.Height);
            index[itemId] = poster;
            return poster;
        }
    }

    /// <summary>
    /// Removes the item's poster, and answers whether one was kept. A file that can't be deleted, as on Windows while it's
    /// being served, throws, and leaves the poster kept.
    /// </summary>
    public bool Remove(string itemId)
    {
        lock (_lock)
        {
            var index = Index();
            if (!index.ContainsKey(itemId))
            {
                return false;
            }

            File.Delete(PathOf(itemId));
            index.Remove(itemId);
            return true;
        }
    }

    /// <summary>
    /// Adds each listed item's poster fields, its <c>posterVersion</c>, <c>posterWidth</c>, and <c>posterHeight</c>,
    /// while its poster is kept, and leaves them out otherwise, as a list query serves its items.
    /// </summary>
    public void EnrichListedItems(JsonArray items)
    {
        foreach (var item in items.OfType<JsonObject>())
        {
            if (item["id"]?.GetValue<string>() is { } itemId && Find(itemId) is { } poster)
            {
                item["posterVersion"] = poster.Version;
                item["posterWidth"] = poster.Width;
                item["posterHeight"] = poster.Height;
            }
            else
            {
                item.Remove("posterVersion");
                item.Remove("posterWidth");
                item.Remove("posterHeight");
            }
        }
    }

    /// <summary>The index, built from the folder's JPEGs on first use, leaving out a file that doesn't read as one.</summary>
    private Dictionary<string, MoviePoster> Index()
    {
        if (_index != null)
        {
            return _index;
        }

        var index = new Dictionary<string, MoviePoster>(StringComparer.Ordinal);
        if (Directory.Exists(Folder))
        {
            foreach (var path in Directory.EnumerateFiles(Folder, "*" + Extension))
            {
                if (!string.Equals(Path.GetExtension(path), Extension, StringComparison.OrdinalIgnoreCase))
                {
                    continue;
                }

                using var codec = SKCodec.Create(path);
                if (codec is { EncodedFormat: SKEncodedImageFormat.Jpeg, Info: { Width: > 0, Height: > 0 } info })
                {
                    index[Path.GetFileNameWithoutExtension(path)] = Describe(new FileInfo(path), info.Width, info.Height);
                }
            }
        }

        _index = index;
        return index;
    }

    private static MoviePoster Describe(FileInfo file, int width, int height) =>
        new(ServedImage.Version(file), width, height, file.LastWriteTimeUtc);

    /// <summary>
    /// The image's size when it decodes as a JPEG, or null. One cut short is refused when it's a baseline JPEG, but a
    /// progressive one can still pass, since SkiaSharp fills in what's missing.
    /// </summary>
    private static (int Width, int Height)? ReadJpegSize(byte[] image)
    {
        using var data = SKData.CreateCopy(image);
        using var codec = SKCodec.Create(data);
        if (codec is not { EncodedFormat: SKEncodedImageFormat.Jpeg, Info: { Width: > 0, Height: > 0 } info })
        {
            return null;
        }

        using var bitmap = new SKBitmap(info);
        return codec.GetPixels(info, bitmap.GetPixels()) == SKCodecResult.Success ? (info.Width, info.Height) : null;
    }
}

/// <summary>A poster kept: its version for its URL, its size in pixels, and when it was written.</summary>
public sealed record MoviePoster(string Version, int Width, int Height, DateTime WrittenUtc);
