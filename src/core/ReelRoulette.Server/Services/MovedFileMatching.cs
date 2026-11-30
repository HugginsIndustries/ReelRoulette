using ReelRoulette.Core.Fingerprints;
using ReelRoulette.Core.Library;

namespace ReelRoulette.Server.Services;

/// <summary>A media file a refresh found in a source, with what it has read of it so far.</summary>
internal sealed class FoundFile(CatalogRefreshSource source, string path)
{
    public CatalogRefreshSource Source { get; } = source;
    public string Path { get; } = path;
    public string FileName { get; } = System.IO.Path.GetFileName(path);
    public int MediaType { get; } = SupportedMediaExtensions.IsVideoExtension(System.IO.Path.GetExtension(path)) ? 0 : 1;

    /// <summary>Null until it's read, and when it can't be.</summary>
    public long? SizeBytes { get; private set; }

    public DateTime? LastWriteTimeUtc { get; private set; }
    public string? Fingerprint { get; private set; }

    /// <summary>
    /// Whether its size couldn't be read, it couldn't be read in full, or it changed while it was read, so it can't be
    /// told whether it's a missing item's file. The next refresh tries it again.
    /// </summary>
    public bool IsUnreadable { get; private set; }

    /// <summary>
    /// Reads its size and write time. False when the file isn't there: it vanished once it was listed, or it's a broken
    /// link.
    /// </summary>
    public bool ReadInfo()
    {
        try
        {
            var info = new FileInfo(Path);
            SizeBytes = info.Length;
            LastWriteTimeUtc = info.LastWriteTimeUtc;

            // .NET reads a link itself, which is there even when its target isn't.
            return info.ResolveLinkTarget(returnFinalTarget: true) is not { Exists: false };
        }
        catch (Exception ex) when (ex is FileNotFoundException or DirectoryNotFoundException)
        {
            return false;
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            IsUnreadable = true;
            return true;
        }
    }

    /// <summary>Reads the whole file, whose size and write time then are the ones its fingerprint belongs to.</summary>
    public void ReadFingerprint(Func<string, FileFingerprintResult> read)
    {
        var result = read(Path);
        if (!string.IsNullOrWhiteSpace(result.Error) || !result.IsStableRead || string.IsNullOrWhiteSpace(result.Fingerprint))
        {
            IsUnreadable = true;
            return;
        }

        Fingerprint = result.Fingerprint;
        SizeBytes = result.FileSizeBytes;
        LastWriteTimeUtc = result.LastWriteTimeUtc;
    }
}

/// <summary>
/// The items with a ready fingerprint, by media type and size, and the one rule that says which of them a file could be:
/// those of its type and size, where a size that isn't known could be any.
/// </summary>
internal sealed class ItemsBySize(IEnumerable<CatalogRefreshItem> items)
{
    private readonly ILookup<(int MediaType, long? SizeBytes), CatalogRefreshItem> _items =
        items.Where(item => item.HasReadyFingerprint).ToLookup(item => (item.MediaType, item.FileSizeBytes));

    public IEnumerable<CatalogRefreshItem> ThatCouldBe(FoundFile file) =>
        file.SizeBytes is null
            ? _items.Where(sameSize => sameSize.Key.MediaType == file.MediaType).SelectMany(sameSize => sameSize)
            : _items[(file.MediaType, file.SizeBytes)].Concat(_items[(file.MediaType, null)]);
}

/// <summary>The one rule that matches a refresh's missing items with the files they moved to.</summary>
internal static class MovedFileMatching
{
    /// <summary>
    /// Pairs missing items with files of the same type, size, and fingerprint of the whole file, each item and each file
    /// at most once. A file in the item's own source comes first, whatever its name, and then the file whose path ends
    /// most like the item's. So items with the same content that moved with their folders take the files from them.
    /// </summary>
    public static Dictionary<CatalogRefreshItem, FoundFile> Pair(ItemsBySize missing, IEnumerable<FoundFile> files)
    {
        var closestFirst = files
            .SelectMany(missing.ThatCouldBe, (file, item) => (Item: item, File: file))
            .Where(pair => string.Equals(pair.Item.Fingerprint, pair.File.Fingerprint, StringComparison.OrdinalIgnoreCase))
            .OrderByDescending(pair => string.Equals(pair.Item.SourceId, pair.File.Source.Id, StringComparison.OrdinalIgnoreCase))
            .ThenByDescending(pair => SharedPathEnd(pair.Item.FullPath, pair.File.Path));
        var pairs = new Dictionary<CatalogRefreshItem, FoundFile>();
        var taken = new HashSet<FoundFile>();
        foreach (var (item, file) in closestFirst)
        {
            if (!pairs.ContainsKey(item) && taken.Add(file))
            {
                pairs.Add(item, file);
            }
        }

        return pairs;
    }

    /// <summary>How many names two paths share from their end: the file name, the folder it's in, and so on up.</summary>
    private static int SharedPathEnd(string left, string right)
    {
        return Names(left).Zip(Names(right)).TakeWhile(pair => string.Equals(pair.First, pair.Second, StringComparison.OrdinalIgnoreCase)).Count();

        static IEnumerable<string> Names(string path) =>
            Enumerable.Reverse(path.Split(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar));
    }
}
